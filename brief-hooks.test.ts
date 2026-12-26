import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";

const PI_PACKAGES = [
	process.env.PI_PACKAGES_DIR,
	join(homedir(), ".bun/install/global/node_modules/@earendil-works"),
	"/opt/homebrew/lib/node_modules/@earendil-works/pi-coding-agent/node_modules/@earendil-works",
	"/usr/local/lib/node_modules/@earendil-works/pi-coding-agent/node_modules/@earendil-works",
].find((dir): dir is string => Boolean(dir && existsSync(join(dir, "pi-tui/dist/index.js"))))!;

registerHooks({
	resolve: (specifier, context, next) =>
		next(specifier.startsWith("@earendil-works/") ? pathToFileURL(`${PI_PACKAGES}/${specifier.slice(16)}/dist/index.js`).href : specifier, context),
});
const { default: extension } = await import("./index.ts");

// Same setup as progress.test.ts's withFakeHelper: the helper is fixtures/fake-pi.mjs, which replies once the gate exists.
async function withFakeHelper(
	body: (setup: {
		dir: string;
		session: string;
		gate: string;
		helperArgs: () => string[];
		helperEnv: () => { PI_BETTER_HELPER: string | null; HC_TERMINAL_ID: string | null; HERDR_PANE_ID: string | null };
	}) => Promise<void>,
): Promise<void> {
	const dir = mkdtempSync(join(tmpdir(), "pb-brief-"));
	const session = join(dir, "session.jsonl");
	writeFileSync(session, "{}\n");
	const script = process.argv[1];
	const temp = process.env.TMPDIR;
	process.argv[1] = fileURLToPath(new URL("./fixtures/fake-pi.mjs", import.meta.url));
	process.env.PI_BETTER_TEST_GATE = join(dir, "gate");
	process.env.PI_BETTER_TEST_ARGS = join(dir, "helper-args.json");
	process.env.PI_BETTER_TEST_ENV = join(dir, "helper-env.json");
	process.env.TMPDIR = dir;
	try {
		await body({
			dir,
			session,
			gate: process.env.PI_BETTER_TEST_GATE,
			helperArgs: () => JSON.parse(readFileSync(join(dir, "helper-args.json"), "utf8")),
			helperEnv: () => JSON.parse(readFileSync(join(dir, "helper-env.json"), "utf8")),
		});
	} finally {
		process.argv[1] = script;
		delete process.env.PI_BETTER_TEST_GATE;
		delete process.env.PI_BETTER_TEST_ARGS;
		delete process.env.PI_BETTER_TEST_ENV;
		if (temp === undefined) delete process.env.TMPDIR;
		else process.env.TMPDIR = temp;
		rmSync(dir, { recursive: true, force: true });
	}
}

function load(
	activeTools: string[] = ["read", "bash", "fabric_exec"],
	slashCommands: Array<{ name: string; source: string; description?: string; sourceInfo?: { path?: string } }> = [],
	settings: Record<string, unknown> = {},
) {
	const handlers: Record<string, (event: unknown, ctx: unknown) => unknown> = {};
	const commands: Record<string, (args: string, ctx: unknown) => Promise<void>> = {};
	const commandDefs: Record<string, any> = {};
	const sentMessages: unknown[] = [];
	const sentUserMessages: Array<{ content: unknown; opts: unknown }> = [];
	const entries: unknown[] = [];
	const emittedEvents: Array<{ channel: string; data: unknown }> = [];
	const eventListeners = new Map<string, Set<(data: unknown) => void>>();
	extension({
		registerCommand: (name: string, cmd: any) => {
			commands[name] = cmd.handler;
			commandDefs[name] = cmd;
		},
		on: (name: string, handler: any) => (handlers[name] = handler),
		events: {
			emit: (channel: string, data: unknown) => {
				emittedEvents.push({ channel, data });
				for (const listener of [...(eventListeners.get(channel) ?? [])]) listener(data);
			},
			on: (channel: string, listener: (data: unknown) => void) => {
				let set = eventListeners.get(channel);
				if (!set) {
					set = new Set();
					eventListeners.set(channel, set);
				}
				set.add(listener);
				return () => {
					set?.delete(listener);
				};
			},
		},
		getSettings: () => settings,
		getActiveTools: () => activeTools,
		getCommands: () => slashCommands,
		appendEntry: (type: string, data: unknown) => entries.push({ type, data }),
		sendMessage: (msg: unknown, opts: unknown) => sentMessages.push({ msg, opts }),
		sendUserMessage: (content: unknown, opts: unknown) => sentUserMessages.push({ content, opts }),
	} as any);
	return {
		toolCall: (toolName: string, input: unknown, ctx: unknown) => handlers.tool_call?.({ type: "tool_call", toolName, toolCallId: "c1", input }, ctx),
		input: (text: string, ctx: unknown, source = "interactive") => handlers.input?.({ type: "input", text, source }, ctx),
		emitEvent: (channel: string, data: unknown) => {
			for (const listener of [...(eventListeners.get(channel) ?? [])]) listener(data);
		},
		eventListeners,
		handlers,
		commands,
		commandDefs,
		sentMessages,
		sentUserMessages,
		entries,
		emittedEvents,
	};
}

const context = (dir: string, session: string, signal = new AbortController().signal) =>
	({ cwd: dir, model: { provider: "p", id: "m" }, thinkingLevel: "low", signal, sessionManager: { getSessionFile: () => session }, ui: { setStatus() {} } });

test("fabric_exec payloads marked /better are checked as delegated briefs (object or JSON string) while unmarked payloads stay untouched", { timeout: 10_000 }, () =>
	withFakeHelper(async ({ dir, session, gate, helperArgs }) => {
		const { toolCall } = load();
		writeFileSync(gate, "");

		const objInput = {
			code: "await agents.spawn({ name: 'actor-1', task: π.brief })",
			payloads: { brief: "/better add a name flag", keep: "plain payload" },
		};
		assert.equal(await toolCall("fabric_exec", objInput, context(dir, session)), undefined);
		assert.equal(objInput.payloads.brief, "Add --name to run.sh and prove it with ./run.sh --name Ann.");
		assert.equal(objInput.payloads.keep, "plain payload");
		const task = helperArgs().at(-1)!;
		assert.match(task, /^The brief below is for a delegated agent/);
		assert.match(task, /## Brief to check\n\nadd a name flag\n/);

		const jsonInput = {
			code: "await agents.enqueue({ name: 'job-1', task: π.brief })",
			payloads: JSON.stringify({ brief: "/better add a name flag" }),
		};
		assert.equal(await toolCall("fabric_exec", jsonInput, context(dir, session)), undefined);
		assert.deepEqual(JSON.parse(jsonInput.payloads), { brief: "Add --name to run.sh and prove it with ./run.sh --name Ann." });
	}),
);

test("bash hc run commands (local, --json, remote --on vps and Reflex lane) with /better briefs are checked and safely re-quoted", { timeout: 10_000 }, () =>
	withFakeHelper(async ({ dir, session, gate }) => {
		const { toolCall } = load();
		writeFileSync(gate, "");

		const localInput = { command: `hc --json run --bg --name w --cwd ${dir} builder "/better add a name flag"` };
		assert.equal(await toolCall("bash", localInput, context(dir, session)), undefined);
		assert.equal(localInput.command, `hc --json run --bg --name w --cwd ${dir} builder 'Add --name to run.sh and prove it with ./run.sh --name Ann.'`);

		// Remote --on vps / --on lane-* with a remote --cwd that does not exist locally must still check against local ctx.cwd.
		const remoteInput = { command: `hc run --on lane-alg-a --cwd /nonexistent/remote/lane --bg builder "/better add a name flag"` };
		assert.equal(await toolCall("bash", remoteInput, context(dir, session)), undefined);
		assert.equal(
			remoteInput.command,
			`hc run --on lane-alg-a --cwd /nonexistent/remote/lane --bg builder 'Add --name to run.sh and prove it with ./run.sh --name Ann.'`,
		);
	}),
);

test("Esc during a delegated brief check stops the launch and deletes the chat copy", { timeout: 10_000 }, () =>
	withFakeHelper(async ({ dir, session }) => {
		const { toolCall } = load();
		const turn = new AbortController();
		const input = {
			code: "await agents.spawn({ name: 'actor-1', task: π.brief })",
			payloads: { brief: "/better add a name flag" },
		};
		const start = Promise.resolve(toolCall("fabric_exec", input, context(dir, session, turn.signal)));
		const copies = () => readdirSync(dir).filter((name) => name.startsWith("pi-better-"));
		assert.equal(copies().length, 1, "the helper works on a copy of the chat");
		turn.abort();
		await assert.rejects(start, /cancelled, so the delegated run didn't start/);
		assert.deepEqual(copies(), []);
		assert.equal(input.payloads.brief, "/better add a name flag", "no actor got a rewrite");
	}),
);

test("askHelper strips HC_TERMINAL_ID and HERDR_PANE_ID so reflex-gate.ts and Herdr pane status stay isolated from helpers", { timeout: 10_000 }, () =>
	withFakeHelper(async ({ dir, session, gate, helperEnv }) => {
		const prevHc = process.env.HC_TERMINAL_ID;
		const prevPane = process.env.HERDR_PANE_ID;
		process.env.HC_TERMINAL_ID = "t507";
		process.env.HERDR_PANE_ID = "t507";
		try {
			const { toolCall } = load();
			writeFileSync(gate, "");
			const input = { command: `hc run --bg builder "/better add a name flag"` };
			assert.equal(await toolCall("bash", input, context(dir, session)), undefined);
			assert.deepEqual(helperEnv(), {
				PI_BETTER_HELPER: "1",
				HC_TERMINAL_ID: null,
				HERDR_PANE_ID: null,
			});
		} finally {
			if (prevHc === undefined) delete process.env.HC_TERMINAL_ID;
			else process.env.HC_TERMINAL_ID = prevHc;
			if (prevPane === undefined) delete process.env.HERDR_PANE_ID;
			else process.env.HERDR_PANE_ID = prevPane;
		}
	}),
);

test("/better-boomerang arms helperToolBlock only after the first waitForIdle() and always clears it in finally", async () => {
	const { toolCall, commands } = load(["read", "bash", "edit", "fabric_exec"]);
	const deferred = () => {
		let resolve!: () => void;
		let reject!: (err: Error) => void;
		const promise = new Promise<void>((res, rej) => {
			resolve = res;
			reject = rej;
		});
		return { promise, resolve, reject };
	};

	const wait1 = deferred();
	const wait2 = deferred();
	let waitCalls = 0;
	let editorText = "";
	const branch: any[] = [{ id: "e1", type: "custom", customType: "marker" }];
	const ctx = {
		hasUI: true,
		mode: "tui",
		cwd: process.cwd(),
		waitForIdle: () => (++waitCalls === 1 ? wait1.promise : wait2.promise),
		navigateTree: async () => ({ cancelled: false }),
		sessionManager: {
			getBranch: () => branch,
			getLeafEntry: () => branch.at(-1),
			getLeafId: () => branch.at(-1).id,
		},
		ui: {
			notify() {},
			getEditorText: () => editorText,
			setEditorText: (t: string) => (editorText = t),
		},
	};

	const run = commands["better-boomerang"]("check auth", ctx);
	await new Promise((r) => setImmediate(r));

	// Before the first waitForIdle() finishes, an in-flight turn must NOT be disrupted.
	assert.equal(await toolCall("edit", { path: "a.ts" }, ctx), undefined);
	assert.equal(await toolCall("fabric_exec", { code: `await state.transition({ event: "x" })` }, ctx), undefined);

	// Finish the prior turn; boomerang now sends its turn and arms the read-only guard.
	wait1.resolve();
	await new Promise((r) => setImmediate(r));

	assert.equal((await toolCall("edit", { path: "a.ts" }, ctx) as any)?.block, true);
	assert.equal((await toolCall("fabric_exec", { code: `await state.transition({ event: "x" })` }, ctx) as any)?.block, true);
	assert.equal((await toolCall("fabric_exec", { code: `await pi.bash({ cmd: "hc --json file write /tmp/x" })` }, ctx) as any)?.block, true);
	assert.equal((await toolCall("bash", { command: `reflex post "hi" --kind review` }, ctx) as any)?.block, true);
	assert.equal((await toolCall("bash", { command: `reflex feed` }, ctx) as any)?.block, true);
	assert.equal(await toolCall("bash", { command: `reflex gate deferred --json && reflex feed --peek` }, ctx), undefined);
	assert.equal(await toolCall("fabric_exec", { code: `await pi.read("README.md")` }, ctx), undefined);

	// Complete the boomerang turn with a valid marked reply and verify guard clears afterwards.
	branch.push({
		id: "e2",
		type: "message",
		message: { role: "assistant", content: [{ type: "text", text: "(1) ok\n<improved-prompt>\nCheck auth carefully.\n</improved-prompt>" }] },
	});
	wait2.resolve();
	await run;
	assert.equal(editorText, "Check auth carefully.");
	assert.equal(await toolCall("edit", { path: "a.ts" }, ctx), undefined);
	assert.equal(await toolCall("fabric_exec", { code: `await state.transition({ event: "x" })` }, ctx), undefined);

	// Error path: if waitForIdle() rejects during the boomerang turn, finally still disarms the guard.
	waitCalls = 0;
	const errWait1 = deferred();
	const errWait2 = deferred();
	ctx.waitForIdle = () => (++waitCalls === 1 ? errWait1.promise : errWait2.promise);
	const errRun = commands["better-boomerang"]("check auth", ctx);
	await new Promise((r) => setImmediate(r));
	errWait1.resolve();
	await new Promise((r) => setImmediate(r));
	assert.equal((await toolCall("edit", { path: "a.ts" }, ctx) as any)?.block, true);
	errWait2.reject(new Error("turn aborted"));
	await assert.rejects(errRun, /turn aborted/);
	assert.equal(await toolCall("edit", { path: "a.ts" }, ctx), undefined);
});

test("/better and /better-boomerang expand leading /template args and autocomplete prompt templates", { timeout: 10_000 }, () =>
	withFakeHelper(async ({ dir, session, gate, helperArgs }) => {
		const tplPath = join(dir, "pr-ship.md");
		writeFileSync(tplPath, `---\ndescription: Ship PR\n---\nShip against \${1:-main} focusing on \${2:-regressions}.`);
		const slashCommands = [
			{ name: "pr-ship", source: "prompt", description: "Ship PR", sourceInfo: { path: tplPath } },
			{ name: "sharpen", source: "prompt", description: "Sharpen prompt", sourceInfo: { path: tplPath } },
			{ name: "better", source: "extension", description: "Deepen" },
		];
		const { commands, commandDefs, sentMessages } = load(["read", "bash", "fabric_exec"], slashCommands);

		// Autocomplete offers loaded prompt templates when prefix starts with /, including names containing 's'
		const comps = commandDefs.better.getArgumentCompletions("/pr");
		assert.deepEqual(comps, [{ value: "/pr-ship ", label: "/pr-ship", description: "Ship PR" }]);
		const sComps = commandDefs.better.getArgumentCompletions("/sh");
		assert.deepEqual(sComps, [{ value: "/sharpen ", label: "/sharpen", description: "Sharpen prompt" }]);

		// 1) /better /pr-ship develop security expands pr-ship.md before calling the helper
		writeFileSync(gate, "");
		let notified = "";
		await commands.better("/pr-ship develop security", {
			...context(dir, session),
			hasUI: false,
			mode: "print",
			ui: { setStatus() {}, setWidget() {}, notify: (m: string) => (notified = m) },
		});
		assert.equal(notified, "");
		const helperTask = helperArgs().at(-1)!;
		assert.match(helperTask, /## Prompt to deepen\n\nShip against develop focusing on security\./);

		// 2) /better-boomerang /pr-ship expands pr-ship.md in boomerang mode with default args
		let editorText = "";
		const branch: any[] = [{ id: "e1", type: "custom", customType: "marker" }];
		let waitCount = 0;
		const bCtx = {
			hasUI: true,
			mode: "tui",
			cwd: dir,
			waitForIdle: async () => {
				if (++waitCount === 2) {
					branch.push({
						id: "e2",
						type: "message",
						message: { role: "assistant", content: [{ type: "text", text: "(1) ok\n<improved-prompt>\nSharpened PR plan.\n</improved-prompt>" }] },
					});
				}
			},
			navigateTree: async () => ({ cancelled: false }),
			sessionManager: {
				getBranch: () => branch,
				getLeafEntry: () => branch.at(-1),
				getLeafId: () => branch.at(-1).id,
			},
			ui: {
				notify() {},
				getEditorText: () => editorText,
				setEditorText: (t: string) => (editorText = t),
			},
		};
		await commands["better-boomerang"]("/pr-ship", bCtx);
		const sentBoomerang = sentMessages.find((m: any) => m.msg?.customType === "better-boomerang") as any;
		assert.ok(sentBoomerang);
		assert.match(sentBoomerang.msg.content, /## Prompt to deepen\n\nShip against main focusing on regressions\./);
		assert.equal(editorText, "Sharpened PR plan.");
	}),
);

test("input hook auto-triggers better: boomerang and better: background frontmatter templates without looping", { timeout: 10_000 }, () =>
	withFakeHelper(async ({ dir, session, gate, helperArgs }) => {
		const boomPath = join(dir, "zen-ship.md");
		const bgPath = join(dir, "factory-job.md");
		const directPath = join(dir, "raw-audit.md");
		writeFileSync(boomPath, `---\ndescription: Zen ship\nbetter: boomerang\n---\nShip in zen-mode: \${@:-task}`);
		writeFileSync(bgPath, `---\ndescription: Factory job\nbetter: background\n---\nPrepare lane job: \$1`);
		writeFileSync(directPath, `---\ndescription: Direct audit\n---\nDirect: \$1`);

		const slashCommands = [
			{ name: "zen-ship", source: "prompt", sourceInfo: { path: boomPath } },
			{ name: "factory-job", source: "prompt", sourceInfo: { path: bgPath } },
			{ name: "raw-audit", source: "prompt", sourceInfo: { path: directPath } },
		];
		const { input, sentUserMessages } = load(["read", "bash", "fabric_exec"], slashCommands);

		// 1) Direct template without better: frontmatter passes through untouched
		assert.deepEqual(await input("/raw-audit src", { ...context(dir, session), hasUI: true }), { action: "continue" });

		// 2) Extension-originated input never recurses
		assert.deepEqual(await input("/zen-ship fix auth", { ...context(dir, session), hasUI: true }, "extension"), { action: "continue" });

		// 3) Interactive better: boomerang template returns handled immediately and defers sendUserMessage by a macrotask
		assert.deepEqual(await input("/zen-ship fix auth", { ...context(dir, session), hasUI: true }, "interactive"), { action: "handled" });
		assert.equal(sentUserMessages.length, 0, "must defer past _promptPreflightCount decrement");
		await new Promise((r) => setTimeout(r, 15));
		assert.equal(sentUserMessages.length, 1);
		assert.equal(sentUserMessages[0].content, "/better-boomerang Ship in zen-mode: fix auth");
		assert.deepEqual(sentUserMessages[0].opts, { expandPromptTemplates: true });

		// 4) better: background template runs the background helper with expanded content
		writeFileSync(gate, "");
		assert.deepEqual(
			await input("/factory-job lane", { ...context(dir, session), hasUI: false, mode: "print", ui: { setStatus() {}, setWidget() {}, notify() {} } }, "interactive"),
			{ action: "handled" },
		);
		assert.match(helperArgs().at(-1)!, /## Prompt to deepen\n\nPrepare lane job: lane/);
	}),
);

test("askHelper resolves and terminates the child cleanly if an extension hangs after agent_settled", { timeout: 10_000 }, () =>
	withFakeHelper(async ({ dir, session, gate }) => {
		const prev = process.env.PI_BETTER_TEST_HANG_AFTER_SETTLE;
		process.env.PI_BETTER_TEST_HANG_AFTER_SETTLE = "1";
		try {
			const { commands, sentMessages } = load();
			writeFileSync(gate, "");
			let notified = "";
			await commands.better("fix bug", {
				...context(dir, session),
				hasUI: false,
				mode: "print",
				ui: { setStatus() {}, setWidget() {}, notify: (m: string) => (notified = m) },
			});
			assert.equal(notified, "");
			const msg = sentMessages.at(-1) as any;
			assert.equal(msg?.msg?.customType, "better");
			assert.match(msg?.msg?.content ?? "", /Add --name to run\.sh/);
		} finally {
			if (prev === undefined) delete process.env.PI_BETTER_TEST_HANG_AFTER_SETTLE;
			else process.env.PI_BETTER_TEST_HANG_AFTER_SETTLE = prev;
		}
	}),
);

test("fabric_exec and codemode inline actor task and nested hc run briefs marked /better are checked in place", { timeout: 10_000 }, () =>
	withFakeHelper(async ({ dir, session, gate }) => {
		const { toolCall } = load();
		writeFileSync(gate, "");

		const inlineTask = {
			code: `await pi.grep("/better keep", "index.ts"); await agents.spawn({ name: "actor-1", task: "/better add a name flag" });`,
		};
		assert.equal(await toolCall("fabric_exec", inlineTask, context(dir, session)), undefined);
		assert.match(inlineTask.code, /pi\.grep\("\/better keep", "index\.ts"\)/);
		assert.match(inlineTask.code, /task: "Add --name to run\.sh and prove it with \.\/run\.sh --name Ann\."/);

		const inlineHc = {
			code: `await pi.bash({ cmd: "hc --json run --bg --cwd ${dir} builder '/better add a name flag'" });`,
		};
		assert.equal(await toolCall("codemode", inlineHc, context(dir, session)), undefined);
		assert.match(inlineHc.code, /hc --json run --bg --cwd .* builder 'Add --name to run\.sh and prove it with \.\/run\.sh --name Ann\.'/);
	}),
);

test("helper subprocess emits one-shot pi-fabric:host-policy:v1 while main session never seals host policy", () => {
	const prev = process.env.PI_BETTER_HELPER;
	try {
		// Main session never emits host-policy (which Pi Fabric seals permanently).
		delete process.env.PI_BETTER_HELPER;
		const mainLoaded = load(["read", "bash", "edit", "write", "fabric_exec"]);
		assert.equal(mainLoaded.emittedEvents.filter((e) => e.channel === "pi-fabric:host-policy:v1").length, 0);

		// Helper subprocess emits { policy, reply } and stops re-emitting once accepted.
		process.env.PI_BETTER_HELPER = "1";
		const helperLoaded = load(["read", "bash", "edit", "write", "fabric_exec", "custom_mutator"]);
		const policyEvents = () => helperLoaded.emittedEvents.filter((e) => e.channel === "pi-fabric:host-policy:v1");
		assert.equal(policyEvents().length, 1);
		const req = policyEvents()[0].data as { policy: { owner: string; deniedTools: string[]; allowedRefs: string[] }; reply: (r: { version: 1; accepted: true; digest: string; enforced: string[] }) => void };
		assert.equal(req.policy.owner, "pi-better");
		assert.ok(req.policy.deniedTools.includes("edit"));
		assert.ok(req.policy.deniedTools.includes("custom_mutator"));
		assert.ok(req.policy.allowedRefs.length <= 256);
		assert.ok(req.policy.allowedRefs.includes("better.verify"));
		assert.ok(req.policy.allowedRefs.includes("better.audit_request"));
		assert.equal(req.policy.allowedRefs.includes("better.check_brief"), false);
		assert.equal(req.policy.allowedRefs.includes("better.deepen"), false);
		assert.ok(!req.policy.allowedRefs.some((r) => r.startsWith("pi.") || r.startsWith("extensions.")));
		req.reply({ version: 1, accepted: true, digest: "d1", enforced: ["deniedTools", "allowedRefs"] });

		// Once accepted, session_start / before_agent_start do not re-emit.
		helperLoaded.handlers.session_start?.({}, {});
		helperLoaded.handlers.before_agent_start?.({}, {});
		assert.equal(policyEvents().length, 1);

		// Helper subprocess never registers the better provider, action-policy hook, discover listener, or withdrawal.
		assert.equal(helperLoaded.emittedEvents.filter((e) => e.channel === "pi-fabric:provider:register:v1").length, 0);
		assert.equal(helperLoaded.emittedEvents.filter((e) => e.channel === "pi-fabric:action-policy:register:v1").length, 0);
		assert.equal(helperLoaded.eventListeners.get("pi-fabric:provider:discover:v1")?.size ?? 0, 0);
		helperLoaded.handlers.session_shutdown?.({}, { ui: { setWidget() {} } });
		assert.equal(helperLoaded.emittedEvents.filter((e) => e.channel === "pi-fabric:provider:withdraw:v1").length, 0);
	} finally {
		if (prev === undefined) delete process.env.PI_BETTER_HELPER;
		else process.env.PI_BETTER_HELPER = prev;
	}
});

test("main session registers better provider + action-policy hook across load orders, runs check_brief through askHelper, and cleans up on shutdown", { timeout: 10_000 }, () =>
	withFakeHelper(async ({ dir, session, gate }) => {
		writeFileSync(join(dir, "run.sh"), "#!/bin/sh\n");
		const loaded = load(["read", "bash", "fabric_exec"], [], { better: { gateActorBriefs: true } });

		const providerRegs = loaded.emittedEvents.filter((e) => e.channel === "pi-fabric:provider:register:v1");
		assert.equal(providerRegs.length, 1);
		const providerReg = providerRegs[0].data as { version: number; overwrite: boolean; provider: any };
		assert.equal(providerReg.version, 1);
		assert.equal(providerReg.overwrite, true);
		assert.equal(providerReg.provider.name, "better");

		// Action-policy registration emits at init, on session_start when not yet acknowledged, and on discover.
		const policyRegs = () => loaded.emittedEvents.filter((e) => e.channel === "pi-fabric:action-policy:register:v1");
		assert.equal(policyRegs().length, 1);
		loaded.handlers.session_start?.({}, { cwd: dir });
		assert.equal(policyRegs().length, 2);

		let unregistered = 0;
		const policyRegData = policyRegs().at(-1)!.data as { version: number; name: string; hook: any; respond: (r: any) => void };
		assert.equal(policyRegData.version, 1);
		assert.equal(policyRegData.name, "pi-better");
		policyRegData.respond({ ok: true, unregister: () => { unregistered += 1; } });

		// Hook uses session_start cwd and denies broken brief.
		const denied = policyRegData.hook({
			version: 1,
			action: { ref: "agents.spawn" },
			args: { task: "Fix `missing.ts`." },
			context: { caller: "program" },
			signal: new AbortController().signal,
		});
		assert.equal(denied?.decision, "deny");
		assert.match(denied?.reason ?? "", /better\.check_brief/);

		// Late Pi Fabric discovery registers the provider with overwrite: true and re-emits action-policy registration.
		const discovered: Array<{ provider: any; options: any }> = [];
		loaded.emitEvent("pi-fabric:provider:discover:v1", {
			version: 1,
			register: (provider: any, options: any) => discovered.push({ provider, options }),
		});
		assert.equal(discovered.length, 1);
		assert.equal(discovered[0].provider.name, "better");
		assert.deepEqual(discovered[0].options, { overwrite: true });
		assert.equal(policyRegs().length, 3);
		(policyRegs().at(-1)!.data as any).respond({ ok: true, unregister: () => { unregistered += 1; } });

		// Drive better.check_brief through real askHelper + fake-pi.
		writeFileSync(gate, "");
		const settlements: any[] = [];
		const activity: any[] = [];
		const res = await providerReg.provider.invoke(
			"check_brief",
			{ brief: "add a name flag" },
			{
				cwd: dir,
				signal: undefined,
				extensionContext: context(dir, session),
				update() {},
				activity: (u: any) => activity.push(u),
				participants: {
					register: (spec: any) => ({
						ref: `provider:better:${spec.id}`,
						update() {},
						settle: (s: any) => settlements.push(s),
						dispose() {},
					}),
				},
			},
		);
		assert.equal(res.improved, "Add --name to run.sh and prove it with ./run.sh --name Ann.");
		assert.equal(settlements.at(-1)?.status, "completed");
		assert.ok(loaded.entries.some((e: any) => e.type === "better" && e.data?.fabricProvider === "check_brief"));

		// session_shutdown withdraws provider, unsubscribes discover, unregisters policy hook, and aborts active helper runs.
		loaded.handlers.session_shutdown?.({}, { ui: { setWidget() {} } });
		const withdraws = loaded.emittedEvents.filter((e) => e.channel === "pi-fabric:provider:withdraw:v1");
		assert.equal(withdraws.length, 1);
		assert.deepEqual(withdraws[0].data, { name: "better" });
		assert.equal(loaded.eventListeners.get("pi-fabric:provider:discover:v1")?.size ?? 0, 0);
		assert.equal(unregistered, 1);

		// Verify pure better.audit_request works directly through the registered provider.
		const auditRes = (await providerReg.provider.invoke(
			"audit_request",
			{ action: "agents.handoff", args: { model: "m", worktree: true } },
			{ cwd: dir, signal: undefined, update() {} },
		)) as { ok: boolean; findings: Array<{ code: string }> };
		assert.equal(auditRes.ok, false);
		assert.ok(auditRes.findings.some((f) => f.code === "handoff_unsupported_worktree"));
	}),
);

test("gateActorBriefs warns when Pi Fabric declines or leaves action-policy registration unclaimed", () => {
	const dir = mkdtempSync(join(tmpdir(), "pi-better-policy-warn-"));
	try {
		// Case 1: Fabric explicitly declines registration (e.g. approvals.policyHooks disabled).
		const declinedLoaded = load(["read", "bash", "fabric_exec"], [], { better: { gateActorBriefs: true } });
		const declinedReg = declinedLoaded.emittedEvents.find((e) => e.channel === "pi-fabric:action-policy:register:v1")!.data as {
			respond: (r: { ok: false; error: string }) => void;
		};
		declinedReg.respond({ ok: false, error: "policyHooks disabled" });
		const declinedNotifications: Array<{ msg: string; level: string }> = [];
		declinedLoaded.handlers.session_start?.(
			{},
			{
				cwd: dir,
				hasUI: true,
				ui: { notify: (msg: string, level: string) => declinedNotifications.push({ msg, level }) },
			},
		);
		// Second session_start does not spam duplicate warnings.
		declinedLoaded.handlers.session_start?.(
			{},
			{
				cwd: dir,
				hasUI: true,
				ui: { notify: (msg: string, level: string) => declinedNotifications.push({ msg, level }) },
			},
		);
		assert.equal(declinedNotifications.length, 1);
		assert.equal(declinedNotifications[0].level, "warning");
		assert.match(declinedNotifications[0].msg, /policyHooks disabled/);
		assert.match(declinedNotifications[0].msg, /approvals\.policyHooks/);
		assert.ok(
			declinedLoaded.entries.some(
				(e: any) => e.type === "better" && e.data?.actionPolicyStatus === "declined" && e.data?.actionPolicyError === "policyHooks disabled",
			),
		);

		// Case 2: No Pi Fabric listener claims registration while gateActorBriefs is enabled.
		const unclaimedLoaded = load(["read", "bash", "fabric_exec"], [], { better: { gateActorBriefs: true } });
		const unclaimedNotifications: Array<{ msg: string; level: string }> = [];
		unclaimedLoaded.handlers.session_start?.(
			{},
			{
				cwd: dir,
				hasUI: true,
				ui: { notify: (msg: string, level: string) => unclaimedNotifications.push({ msg, level }) },
			},
		);
		assert.equal(unclaimedNotifications.length, 1);
		assert.match(unclaimedNotifications[0].msg, /did not claim/);

		// Case 3: When gateActorBriefs is false/unset, declined registration stays silent.
		const silentLoaded = load(["read", "bash", "fabric_exec"], [], { better: { gateActorBriefs: false } });
		const silentReg = silentLoaded.emittedEvents.find((e) => e.channel === "pi-fabric:action-policy:register:v1")!.data as {
			respond: (r: { ok: false; error: string }) => void;
		};
		silentReg.respond({ ok: false, error: "policyHooks disabled" });
		const silentNotifications: Array<{ msg: string; level: string }> = [];
		silentLoaded.handlers.session_start?.(
			{},
			{
				cwd: dir,
				hasUI: true,
				ui: { notify: (msg: string, level: string) => silentNotifications.push({ msg, level }) },
			},
		);
		assert.equal(silentNotifications.length, 0);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("only exact PI_BETTER_HELPER=1 enters helper mode and emits host policy; shutdown stays consistent", () => {
	const prev = process.env.PI_BETTER_HELPER;
	try {
		for (const value of [undefined, "", "0", "false"]) {
			if (value === undefined) delete process.env.PI_BETTER_HELPER;
			else process.env.PI_BETTER_HELPER = value;
			const loaded = load(["read", "bash", "fabric_exec"]);
			assert.equal(
				loaded.emittedEvents.filter((e) => e.channel === "pi-fabric:host-policy:v1").length,
				0,
				`value ${JSON.stringify(value)} must not emit host policy`,
			);
			assert.equal(
				loaded.emittedEvents.filter((e) => e.channel === "pi-fabric:provider:register:v1").length,
				1,
				`value ${JSON.stringify(value)} must register better provider`,
			);
			loaded.handlers.session_shutdown?.({}, { ui: { setWidget() {} } });
			assert.equal(
				loaded.emittedEvents.filter((e) => e.channel === "pi-fabric:provider:withdraw:v1").length,
				1,
				`value ${JSON.stringify(value)} must withdraw better provider on shutdown`,
			);
		}

		process.env.PI_BETTER_HELPER = "1";
		const helperLoaded = load(["read", "bash", "fabric_exec"]);
		assert.equal(helperLoaded.emittedEvents.filter((e) => e.channel === "pi-fabric:host-policy:v1").length, 1);
		assert.equal(helperLoaded.emittedEvents.filter((e) => e.channel === "pi-fabric:provider:register:v1").length, 0);
		// Even if PI_BETTER_HELPER is mutated after load, shutdown must honor the captured helper mode.
		delete process.env.PI_BETTER_HELPER;
		helperLoaded.handlers.session_shutdown?.({}, { ui: { setWidget() {} } });
		assert.equal(helperLoaded.emittedEvents.filter((e) => e.channel === "pi-fabric:provider:withdraw:v1").length, 0);
	} finally {
		if (prev === undefined) delete process.env.PI_BETTER_HELPER;
		else process.env.PI_BETTER_HELPER = prev;
	}
});

test("helper subprocess logs hostPolicyTruncated entry when deniedTools exceed MAX_HOST_POLICY_NAMES without altering v1 wire shape", () => {
	const prev = process.env.PI_BETTER_HELPER;
	try {
		process.env.PI_BETTER_HELPER = "1";
		const extraTools = Array.from({ length: 270 }, (_, i) => `custom_tool_${i}`);
		const helperLoaded = load(["read", "bash", ...extraTools]);
		const policyEvent = helperLoaded.emittedEvents.find((e) => e.channel === "pi-fabric:host-policy:v1")!.data as {
			policy: Record<string, unknown>;
		};
		assert.deepEqual(Object.keys(policyEvent.policy).sort(), ["allowedRefs", "deniedTools", "owner", "reason"]);
		assert.equal((policyEvent.policy.deniedTools as string[]).length, 256);
		const truncEntry = helperLoaded.entries.find((e: any) => e.type === "better" && e.data?.hostPolicyTruncated) as any;
		assert.ok(truncEntry);
		assert.ok(truncEntry.data.hostPolicyTruncated.deniedTools > 0);
	} finally {
		if (prev === undefined) delete process.env.PI_BETTER_HELPER;
		else process.env.PI_BETTER_HELPER = prev;
	}
});

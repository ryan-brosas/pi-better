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
async function withFakeHelper(body: (setup: { dir: string; session: string; gate: string; helperArgs: () => string[] }) => Promise<void>): Promise<void> {
	const dir = mkdtempSync(join(tmpdir(), "pb-brief-"));
	const session = join(dir, "session.jsonl");
	writeFileSync(session, "{}\n");
	const script = process.argv[1];
	const temp = process.env.TMPDIR;
	process.argv[1] = fileURLToPath(new URL("./fixtures/fake-pi.mjs", import.meta.url));
	process.env.PI_BETTER_TEST_GATE = join(dir, "gate");
	process.env.PI_BETTER_TEST_ARGS = join(dir, "helper-args.json");
	process.env.TMPDIR = dir;
	try {
		await body({ dir, session, gate: process.env.PI_BETTER_TEST_GATE, helperArgs: () => JSON.parse(readFileSync(join(dir, "helper-args.json"), "utf8")) });
	} finally {
		process.argv[1] = script;
		delete process.env.PI_BETTER_TEST_GATE;
		delete process.env.PI_BETTER_TEST_ARGS;
		if (temp === undefined) delete process.env.TMPDIR;
		else process.env.TMPDIR = temp;
		rmSync(dir, { recursive: true, force: true });
	}
}

// pi-subagents calls `subagent` for a single child and offers every workflow child as its own `subagent_launch` call.
function load(activeTools: string[] = ["read", "bash", "fabric_exec"]) {
	const handlers: Record<string, (event: unknown, ctx: unknown) => unknown> = {};
	const commands: Record<string, (args: string, ctx: unknown) => Promise<void>> = {};
	const sentMessages: unknown[] = [];
	const entries: unknown[] = [];
	extension({
		registerCommand: (name: string, cmd: any) => (commands[name] = cmd.handler),
		on: (name: string, handler: any) => (handlers[name] = handler),
		getSettings: () => ({}),
		getActiveTools: () => activeTools,
		appendEntry: (type: string, data: unknown) => entries.push({ type, data }),
		sendMessage: (msg: unknown, opts: unknown) => sentMessages.push({ msg, opts }),
	} as any);
	return {
		toolCall: (toolName: string, input: unknown, ctx: unknown) => handlers.tool_call?.({ type: "tool_call", toolName, toolCallId: "c1", input }, ctx),
		commands,
		sentMessages,
		entries,
	};
}

const context = (dir: string, session: string, signal = new AbortController().signal) =>
	({ cwd: dir, model: { provider: "p", id: "m" }, thinkingLevel: "low", signal, sessionManager: { getSessionFile: () => session }, ui: { setStatus() {} } });

test("a subagent brief marked /better is checked as a brief, not deepened, and the subagent gets the checked brief", { timeout: 10_000 }, () =>
	withFakeHelper(async ({ dir, session, gate, helperArgs }) => {
		const { toolCall } = load();
		writeFileSync(gate, "");
		for (const toolName of ["subagent", "subagent_launch"]) {
			const input = { agent: "worker", task: "/better add a name flag", key: "fix" };
			assert.equal(await toolCall(toolName, input, context(dir, session)), undefined, "the start goes ahead");
			assert.equal(input.task, "Add --name to run.sh and prove it with ./run.sh --name Ann.");
			const task = helperArgs().at(-1)!;
			assert.match(task, /^The brief below is for a subagent that starts with none of this conversation/);
			assert.match(task, /## Brief to check\n\nadd a name flag\n/);
		}
		const unmarked = { agent: "reviewer", task: "review the diff" };
		await toolCall("subagent_launch", unmarked, context(dir, session));
		assert.equal(unmarked.task, "review the diff");
	}),
);

test("fabric_exec payloads marked /better are checked in place (object or JSON string) while unmarked payloads stay untouched", { timeout: 10_000 }, () =>
	withFakeHelper(async ({ dir, session, gate }) => {
		const { toolCall } = load();
		writeFileSync(gate, "");

		const objInput = {
			code: "await agents.spawn({ name: 'w', task: π.brief })",
			payloads: { brief: "/better add a name flag", keep: "plain payload" },
		};
		assert.equal(await toolCall("fabric_exec", objInput, context(dir, session)), undefined);
		assert.equal(objInput.payloads.brief, "Add --name to run.sh and prove it with ./run.sh --name Ann.");
		assert.equal(objInput.payloads.keep, "plain payload");

		const jsonInput = {
			code: "await agents.spawn({ name: 'w', task: π.brief })",
			payloads: JSON.stringify({ brief: "/better add a name flag" }),
		};
		assert.equal(await toolCall("fabric_exec", jsonInput, context(dir, session)), undefined);
		assert.deepEqual(JSON.parse(jsonInput.payloads), { brief: "Add --name to run.sh and prove it with ./run.sh --name Ann." });
	}),
);

test("bash hc run commands (with or without leading --json) with a /better-prefixed brief are checked and safely re-quoted", { timeout: 10_000 }, () =>
	withFakeHelper(async ({ dir, session, gate }) => {
		const { toolCall } = load();
		writeFileSync(gate, "");
		const input = { command: `hc --json run --bg --name w --cwd ${dir} builder "/better add a name flag"` };
		assert.equal(await toolCall("bash", input, context(dir, session)), undefined);
		assert.equal(input.command, `hc --json run --bg --name w --cwd ${dir} builder 'Add --name to run.sh and prove it with ./run.sh --name Ann.'`);
	}),
);

test("Esc during the check stops the subagent from starting and deletes the chat copy", { timeout: 10_000 }, () =>
	withFakeHelper(async ({ dir, session }) => {
		const { toolCall } = load();
		const turn = new AbortController();
		const input = { workflowRunId: "w1", key: "fix", agent: "worker", task: "/better add a name flag" };
		const start = Promise.resolve(toolCall("subagent_launch", input, context(dir, session, turn.signal)));
		const copies = () => readdirSync(dir).filter((name) => name.startsWith("pi-better-"));
		assert.equal(copies().length, 1, "the helper works on a copy of the chat");
		turn.abort();
		await assert.rejects(start, /cancelled, so the subagent didn't start/);
		assert.deepEqual(copies(), []);
		assert.equal(input.task, "/better add a name flag", "no subagent got a rewrite");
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
	const branch: any[] = [
		{ id: "e1", type: "custom", customType: "marker" },
	];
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

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
	BETTER_ACTION_POLICY_NAME,
	BETTER_PROVIDER_NAME,
	createBetterActionPolicyHook,
	createBetterProvider,
	DELEGATION_ACTIONS,
	FABRIC_ACTION_POLICY_REGISTER_EVENT,
	FABRIC_PROVIDER_DISCOVER_EVENT,
	FABRIC_PROVIDER_REGISTER_EVENT,
	FABRIC_PROVIDER_WITHDRAW_EVENT,
	parseHelperReply,
	type BetterProviderDeps,
	type FabricActionPolicyInputV1,
	type FabricInvocationActivityUpdate,
	type FabricInvocationContext,
	type FabricParticipantHandle,
	type FabricParticipantProgress,
	type FabricParticipantSettlement,
	type FabricParticipantSpec,
	type RunBetterHelperRequest,
	type RunBetterHelperResponse,
} from "./fabric-provider.ts";

function makeTemp(): string {
	return mkdtempSync(join(tmpdir(), "pi-better-fabric-provider-"));
}

function context(overrides: Partial<FabricInvocationContext> = {}): FabricInvocationContext {
	return {
		cwd: process.cwd(),
		signal: undefined,
		update() {},
		...overrides,
	};
}

function markedReply(preamble: string, improved: string): string {
	return (preamble ? preamble + "\n\n" : "") + "<improved-prompt>\n" + improved + "\n</improved-prompt>";
}

function policyInput(ref: string, args: unknown): FabricActionPolicyInputV1 {
	return {
		version: 1,
		action: { ref },
		args: args as Record<string, unknown>,
		context: { caller: "program" },
		signal: new AbortController().signal,
	};
}

test("protocol constants match Pi Fabric contracts", () => {
	assert.equal(FABRIC_PROVIDER_REGISTER_EVENT, "pi-fabric:provider:register:v1");
	assert.equal(FABRIC_PROVIDER_DISCOVER_EVENT, "pi-fabric:provider:discover:v1");
	assert.equal(FABRIC_PROVIDER_WITHDRAW_EVENT, "pi-fabric:provider:withdraw:v1");
	assert.equal(FABRIC_ACTION_POLICY_REGISTER_EVENT, "pi-fabric:action-policy:register:v1");
	assert.equal(BETTER_PROVIDER_NAME, "better");
	assert.equal(BETTER_ACTION_POLICY_NAME, "pi-better");
});

test("parseHelperReply extracts prompt and brief sections and rejects missing improved blocks", () => {
	const promptReply = markedReply(
		"(1) Missing context\n(2) Raw material\n(3) Methods\n(4) Proof: npm test",
		"Fix `src/a.ts` and run `npm test`.",
	);
	const parsed = parseHelperReply(promptReply, "prompt");
	assert.equal(parsed.improved, "Fix `src/a.ts` and run `npm test`.");
	assert.deepEqual(parsed.sections, {
		missing: "Missing context",
		rawMaterial: "Raw material",
		methods: "Methods",
		proof: "Proof: npm test",
	});

	const briefReply = markedReply(
		"(1) Missing cwd\n(2) Verified fact\n(3) Done check",
		"Check `src/a.ts` and run `npm test`.",
	);
	const parsedBrief = parseHelperReply(briefReply, "brief");
	assert.equal(parsedBrief.improved, "Check `src/a.ts` and run `npm test`.");
	assert.deepEqual(parsedBrief.sections, {
		missingContext: "Missing cwd",
		verifiedFacts: "Verified fact",
		doneCheck: "Done check",
	});

	const variants = markedReply(
		"### (1) Missing cwd\n**2)** Raw material: index.ts\n3. Methods: read guard.ts\n- **(4)** Proof: node --test",
		"Improved.",
	);
	const parsedVariants = parseHelperReply(variants, "prompt");
	assert.deepEqual(parsedVariants.sections, {
		missing: "Missing cwd",
		rawMaterial: "Raw material: index.ts",
		methods: "Methods: read guard.ts",
		proof: "Proof: node --test",
	});

	const prose = parseHelperReply(markedReply("Just some prose without numbering.", "Improved."), "brief");
	assert.deepEqual(prose.sections, {});

	const multiline = parseHelperReply(
		markedReply("(1) First line\ncontinued line\n(2) Second", "Improved."),
		"prompt",
	);
	assert.deepEqual(multiline.sections, { missing: "First line continued line", rawMaterial: "Second" });

	assert.throws(() => parseHelperReply("no tags here", "prompt"), /no <improved-prompt>/);
	assert.throws(() => parseHelperReply(markedReply("", "   "), "prompt"), /block is empty/);
});

test("createBetterProvider exposes closed read-only schemas, truthful metadata, and query filtering", async () => {
	const provider = createBetterProvider({
		async runHelper() {
			throw new Error("not called");
		},
	});
	assert.equal(provider.name, "better");
	assert.ok(provider.description.length > 0);
	const descriptors = await provider.list({}, context());
	assert.deepEqual(
		descriptors.map((descriptor) => descriptor.name),
		["verify", "audit_request", "check_brief", "deepen"],
	);
	for (const descriptor of descriptors) {
		assert.equal(descriptor.risk, "read");
		assert.equal(descriptor.inputSchema.type, "object");
		assert.equal(descriptor.inputSchema.additionalProperties, false);
		assert.equal(descriptor.outputSchema?.type, "object");
		assert.equal(descriptor.outputSchema?.additionalProperties, false);
		assert.deepEqual(descriptor.effect, { kind: "none", ordering: "commutative" });
		assert.equal(descriptor.annotations?.readOnlyHint, true);
		assert.equal(descriptor.annotations?.destructiveHint, false);
		assert.equal(descriptor.annotations?.openWorldHint, false);
		const expectedIdempotent = descriptor.name === "verify" || descriptor.name === "audit_request";
		assert.equal(descriptor.annotations?.idempotentHint, expectedIdempotent);
	}
	const verify = await provider.describe("verify", context());
	assert.deepEqual(verify?.inputSchema.required, ["original", "rewritten", "kind"]);
	const auditReq = await provider.describe("audit_request", context());
	assert.deepEqual(auditReq?.inputSchema.required, ["action", "args"]);
	const auditProps = auditReq?.inputSchema.properties as Record<string, { enum?: string[] }>;
	assert.deepEqual(auditProps.action.enum, [...DELEGATION_ACTIONS]);
	const checkBrief = await provider.describe("check_brief", context());
	assert.deepEqual(checkBrief?.inputSchema.required, ["brief"]);
	const checkProps = checkBrief?.inputSchema.properties as Record<string, { enum?: string[]; additionalProperties?: boolean }>;
	assert.deepEqual(checkProps.thinking.enum, ["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
	assert.equal(checkProps.request.additionalProperties, false);
	const deepen = await provider.describe("deepen", context());
	assert.equal(deepen?.inputSchema.required, undefined);
	assert.equal(await provider.describe("missing", context()), undefined);

	const deepenOnly = await provider.list({ query: "DEEPEN" }, context());
	assert.deepEqual(deepenOnly.map((descriptor) => descriptor.name), ["deepen"]);
	const zeroLlm = await provider.list({ query: "zero llm" }, context());
	assert.deepEqual(zeroLlm.map((descriptor) => descriptor.name), ["verify", "audit_request"]);
	assert.equal((await provider.list({ query: "no-such-action" }, context())).length, 0);
	assert.equal((await provider.list({ limit: 1 }, context())).length, 1);
});

test("better.audit_request audits delegation requests with cwd, repo rules, and strict arg validation", async () => {
	const dir = makeTemp();
	try {
		mkdirSync(join(dir, "src"), { recursive: true });
		writeFileSync(join(dir, "src", "a.ts"), "export const a = 1;\n");
		mkdirSync(join(dir, "sub"), { recursive: true });
		writeFileSync(join(dir, "sub", "only.ts"), "export const only = 1;\n");
		const rule = "Always keep the prompt prefix byte-identical across every helper request.";
		writeFileSync(join(dir, "AGENTS.md"), rule + "\n");

		const provider = createBetterProvider({
			async runHelper() {
				throw new Error("no helper");
			},
		});

		const clean = (await provider.invoke(
			"audit_request",
			{
				action: "agents.spawn",
				args: { task: "Read-only audit of `src/a.ts`. Verify findings.", readOnly: true },
			},
			context({ cwd: dir }),
		)) as Record<string, any>;
		assert.equal(clean.ok, true);
		assert.equal(clean.actionClass, "one_shot");
		assert.deepEqual(clean.findings, []);

		const drift = (await provider.invoke(
			"audit_request",
			{
				action: "agents.spawn",
				args: { task: "Read-only audit of `only.ts`. Verify findings. " + rule, cwd: "sub" },
			},
			context({ cwd: dir }),
		)) as Record<string, any>;
		assert.equal(drift.ok, false);
		assert.ok(drift.findings.some((f: { code: string }) => f.code === "readonly_prose_missing_flag"));
		assert.deepEqual(drift.suggestedPatch, { readOnly: true });

		const handoffBad = (await provider.invoke(
			"audit_request",
			{
				action: "agents.handoff",
				args: { model: "openai-codex/gpt-5", worktree: true },
			},
			context({ cwd: dir }),
		)) as Record<string, any>;
		assert.equal(handoffBad.ok, false);
		assert.equal(handoffBad.actionClass, "handoff");
		assert.ok(handoffBad.findings.some((f: { code: string }) => f.code === "handoff_unsupported_worktree"));

		await assert.rejects(
			provider.invoke("audit_request", { action: "agents.wait", args: {} }, context({ cwd: dir })),
			/action/,
		);
		await assert.rejects(
			provider.invoke("audit_request", { action: "agents.spawn", args: [] }, context({ cwd: dir })),
			/args/,
		);
		await assert.rejects(
			provider.invoke("audit_request", { action: "agents.spawn", args: {}, extra: true }, context({ cwd: dir })),
			/Unknown argument/,
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("better.check_brief with optional request returns contractAudit and suggestedPatch without mutating caller args", async () => {
	const dir = makeTemp();
	try {
		mkdirSync(join(dir, "src"), { recursive: true });
		writeFileSync(join(dir, "src", "a.ts"), "export const a = 1;\n");
		let helperCalls = 0;
		let nextImproved = "Read-only audit of `src/a.ts`. Verify findings.";
		const provider = createBetterProvider({
			async runHelper() {
				helperCalls += 1;
				return { reply: markedReply("(1) ok\n(2) ok\n(3) ok", nextImproved) };
			},
		});

		const frozenArgs = Object.freeze({ task: "old brief", name: "auditor" });
		const res = (await provider.invoke(
			"check_brief",
			{ brief: "audit a.ts", request: { action: "agents.spawn", args: frozenArgs } },
			context({ cwd: dir }),
		)) as Record<string, any>;
		assert.equal(helperCalls, 1);
		assert.equal(frozenArgs.task, "old brief");
		assert.equal(res.contractAudit.ok, false);
		assert.ok(res.contractAudit.findings.some((f: { code: string }) => f.code === "readonly_prose_missing_flag"));
		assert.deepEqual(res.suggestedPatch, { readOnly: true });
		assert.deepEqual(res.contractAudit.suggestedPatch, { readOnly: true });

		// failOnWarnings rejects blocking contractAudit errors even when rewrite verification warnings are empty.
		await assert.rejects(
			provider.invoke(
				"check_brief",
				{ brief: "audit a.ts", failOnWarnings: true, request: { action: "agents.spawn", args: {} } },
				context({ cwd: dir }),
			),
			/readonly_prose_missing_flag/,
		);

		// Finding 7: failOnWarnings must still fail when request.args.cwd lacks a path that exists in helper cwd.
		mkdirSync(join(dir, "other-pkg"), { recursive: true });
		nextImproved = "Fix `src/a.ts` and run `npm test`.";
		await assert.rejects(
			provider.invoke(
				"check_brief",
				{
					brief: "fix a.ts",
					failOnWarnings: true,
					request: { action: "agents.spawn", args: { cwd: "other-pkg" } },
				},
				context({ cwd: dir }),
			),
			/missing_paths:.*src\/a\.ts/,
		);

		// Nested payload args for agents.enqueue are cloned rather than mutated, and payload beats top-level.
		nextImproved = "Only edit `src/a.ts` and run `npm test`.";
		const spawnRes = (await provider.invoke(
			"check_brief",
			{ brief: "edit a.ts", request: { action: "agents.spawn", args: { task: "old" } } },
			context({ cwd: dir }),
		)) as Record<string, any>;
		assert.equal(spawnRes.contractAudit.ok, true);
		assert.deepEqual(spawnRes.suggestedPatch, { writableRoots: ["src"] });

		const frozenPayload = Object.freeze({ prompt: "old" });
		const frozenJob = Object.freeze({ payload: frozenPayload });
		const jobRes = (await provider.invoke(
			"check_brief",
			{ brief: "edit a.ts", failOnWarnings: true, request: { action: "agents.enqueue", args: frozenJob } },
			context({ cwd: dir }),
		)) as Record<string, any>;
		assert.equal(frozenPayload.prompt, "old");
		assert.equal(jobRes.contractAudit.ok, true);
		assert.equal(jobRes.contractAudit.briefField, "payload.prompt");
		assert.equal(jobRes.suggestedPatch, undefined);

		const conflictingPayload = Object.freeze({ task: "unchecked payload brief" });
		const conflictingJob = Object.freeze({ task: "Top brief with `npm test`.", payload: conflictingPayload });
		const conflictRes = (await provider.invoke(
			"check_brief",
			{ brief: "edit a.ts", request: { action: "agents.enqueue", args: conflictingJob } },
			context({ cwd: dir }),
		)) as Record<string, any>;
		assert.equal(conflictingPayload.task, "unchecked payload brief");
		assert.equal(conflictRes.contractAudit.ok, true);
		assert.equal(conflictRes.contractAudit.briefField, "payload.task");

		// Non-string payload.task shadows top-level task so rewriter updates payload.prompt, matching Fabric.
		const nullTaskPayload = Object.freeze({ task: null, prompt: "Continue." });
		const nullTaskJob = Object.freeze({ task: "ignored", payload: nullTaskPayload });
		const nullTaskRes = (await provider.invoke(
			"check_brief",
			{ brief: "Continue.", failOnWarnings: true, request: { action: "agents.enqueue", args: nullTaskJob } },
			context({ cwd: dir }),
		)) as Record<string, any>;
		assert.equal(nullTaskPayload.prompt, "Continue.");
		assert.equal(nullTaskRes.contractAudit.ok, true);
		assert.equal(nullTaskRes.contractAudit.briefField, "payload.prompt");

		// Invalid request fails fast before invoking the helper.
		const before = helperCalls;
		await assert.rejects(
			provider.invoke(
				"check_brief",
				{ brief: "fix", request: { action: "agents.wait" } },
				context({ cwd: dir }),
			),
			/request\.action/,
		);
		await assert.rejects(
			provider.invoke(
				"check_brief",
				{ brief: "fix", request: { unknown: 1 } },
				context({ cwd: dir }),
			),
			/request\.unknown/,
		);
		assert.equal(helperCalls, before);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("better.verify runs static verifyRewrite with cwd resolution and repo rules", async () => {
	const dir = makeTemp();
	try {
		mkdirSync(join(dir, "src"), { recursive: true });
		writeFileSync(join(dir, "src", "a.ts"), "export const a = 1;\n");
		mkdirSync(join(dir, "sub"), { recursive: true });
		writeFileSync(join(dir, "sub", "only.ts"), "export const only = 1;\n");
		const rule = "Always format the final response neatly before handing off any change.";
		writeFileSync(join(dir, "AGENTS.md"), rule + "\n");
		let readCwd: string | undefined;
		const provider = createBetterProvider({
			async runHelper() {
				throw new Error("no helper");
			},
			readRepoRuleText(cwd) {
				readCwd = cwd;
				return rule;
			},
		});
		const verification = (await provider.invoke(
			"verify",
			{
				original: "Do not touch main. Run npm test.",
				rewritten: "Do not touch main. Read `src/a.ts` and `src/ghost.ts`. " + rule,
				kind: "prompt",
			},
			context({ cwd: dir }),
		)) as Record<string, unknown>;
		assert.equal(readCwd, dir);
		assert.deepEqual(verification.missingPaths, ["src/ghost.ts"]);
		assert.deepEqual(verification.duplicatedRuleLines, [rule]);
		assert.equal(verification.missingDoneCheck, true);

		const subVerification = (await provider.invoke(
			"verify",
			{
				original: "x",
				rewritten: "Read `only.ts` and run `npm test`.",
				kind: "brief",
				cwd: "sub",
			},
			context({ cwd: dir }),
		)) as Record<string, unknown>;
		assert.equal(readCwd, join(dir, "sub"));
		assert.deepEqual(subVerification.missingPaths, []);

		const defaultProvider = createBetterProvider({
			async runHelper() {
				throw new Error("no helper");
			},
		});
		const withRule = (await defaultProvider.invoke(
			"verify",
			{
				original: "x",
				rewritten: "Read `src/a.ts` and run `npm test`. " + rule,
				kind: "prompt",
			},
			context({ cwd: dir }),
		)) as Record<string, unknown>;
		assert.deepEqual(withRule.duplicatedRuleLines, [rule]);

		await assert.rejects(
			provider.invoke("verify", { original: "x", rewritten: "", kind: "prompt" }, context({ cwd: dir })),
			/rewritten/,
		);
		await assert.rejects(
			provider.invoke("verify", { original: "x", rewritten: "y", kind: "other" }, context({ cwd: dir })),
			/kind/,
		);
		await assert.rejects(
			provider.invoke("verify", { original: "x", rewritten: "y", kind: "prompt", extra: 1 }, context({ cwd: dir })),
			/Unknown argument/,
		);
		await assert.rejects(
			provider.invoke("verify", { rewritten: "y", kind: "prompt" }, context({ cwd: dir })),
			/original/,
		);
		await assert.rejects(provider.invoke("nope", {}, context({ cwd: dir })), /Unknown better action/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
test("better.check_brief and better.deepen run the helper, parse sections, verify, and record completion", async () => {
	const dir = makeTemp();
	try {
		mkdirSync(join(dir, "src"), { recursive: true });
		writeFileSync(join(dir, "src", "a.ts"), "export const a = 1;\n");
		const requests: RunBetterHelperRequest[] = [];
		const completed: Array<{ action: string; kind: string; improved: string }> = [];
		let nextResponse: RunBetterHelperResponse = {
			reply: markedReply(
				"(1) Missing cwd\n(2) src/a.ts exists\n(3) Run npm test",
				"Fix `src/a.ts` and run `npm test`.",
			),
			usage: { input: 100, output: 20, cacheRead: 50, cacheWrite: 10 },
		};
		const deps: BetterProviderDeps = {
			async runHelper(request) {
				requests.push(request);
				request.onProgress?.({ phase: "reading", message: "Checking files", tokens: 5, toolCalls: 2 });
				return nextResponse;
			},
			onCompleted(record) {
				completed.push(record);
			},
		};
		const provider = createBetterProvider(deps);
		const brief = "Fix auth bug";
		const result = (await provider.invoke(
			"check_brief",
			{ brief, model: "p/m", thinking: "high" },
			context({ cwd: dir }),
		)) as Record<string, any>;
		assert.equal(requests.length, 1);
		assert.equal(requests[0].kind, "brief");
		assert.equal(requests[0].text, brief);
		assert.equal(requests[0].cwd, dir);
		assert.equal(requests[0].model, "p/m");
		assert.equal(requests[0].thinking, "high");
		assert.ok(requests[0].signal instanceof AbortSignal);
		assert.equal(result.improved, "Fix `src/a.ts` and run `npm test`.");
		assert.deepEqual(result.sections, {
			missingContext: "Missing cwd",
			verifiedFacts: "src/a.ts exists",
			doneCheck: "Run npm test",
		});
		assert.deepEqual(result.verification.missingPaths, []);
		assert.equal(result.usage.input, 100);
		assert.equal(result.usage.totalInput, 160);
		assert.equal(result.cacheWarning, undefined);
		assert.equal(completed.length, 1);
		assert.equal(completed[0].action, "check_brief");
		assert.equal(completed[0].kind, "brief");
		assert.equal(completed[0].improved, result.improved);

		nextResponse = {
			reply: markedReply("", "Fix `src/a.ts` and run `npm test`."),
			usage: { input: 3000, output: 10, cacheRead: 0, cacheWrite: 0 },
			forked: true,
		};
		const warned = (await provider.invoke("check_brief", { brief }, context({ cwd: dir }))) as Record<string, any>;
		assert.match(warned.cacheWarning, /missed the prompt cache/);

		nextResponse = {
			reply: markedReply("(1) a\n(2) b\n(3) c\n(4) d", "Do the thing and run `npm test`."),
			usage: { input: 1, output: 1, cacheRead: 1, cacheWrite: 0 },
		};
		const deepened = (await provider.invoke("deepen", { prompt: "   fix bug   " }, context({ cwd: dir }))) as Record<string, any>;
		assert.equal(requests[requests.length - 1].kind, "prompt");
		assert.equal(requests[requests.length - 1].text, "fix bug");
		assert.deepEqual(deepened.sections, { missing: "a", rawMaterial: "b", methods: "c", proof: "d" });
		const deepenedEmpty = (await provider.invoke("deepen", {}, context({ cwd: dir }))) as Record<string, any>;
		assert.equal(requests[requests.length - 1].text, "");
		assert.equal(deepenedEmpty.improved, "Do the thing and run `npm test`.");

		const beforeCompleted = completed.length;
		nextResponse = { reply: markedReply("", "Inspect `src/ghost.ts`.") };
		await assert.rejects(
			provider.invoke("check_brief", { brief, failOnWarnings: true }, context({ cwd: dir })),
			/Brief check failed:.*Unverified paths not found on disk: src\/ghost\.ts/,
		);
		assert.equal(completed.length, beforeCompleted + 1);
		const withoutFail = (await provider.invoke(
			"check_brief",
			{ brief, failOnWarnings: false },
			context({ cwd: dir }),
		)) as Record<string, any>;
		assert.ok(withoutFail.verification.warnings.length > 0);

		await assert.rejects(provider.invoke("check_brief", {}, context({ cwd: dir })), /brief/);
		await assert.rejects(provider.invoke("check_brief", { brief: "   " }, context({ cwd: dir })), /brief/);
		await assert.rejects(
			provider.invoke("check_brief", { brief, thinking: "turbo" }, context({ cwd: dir })),
			/thinking/,
		);
		await assert.rejects(
			provider.invoke("check_brief", { brief, failOnWarnings: "yes" }, context({ cwd: dir })),
			/failOnWarnings/,
		);
		await assert.rejects(provider.invoke("check_brief", { brief, cwd: "" }, context({ cwd: dir })), /cwd/);
		await assert.rejects(provider.invoke("check_brief", { brief, model: "" }, context({ cwd: dir })), /model/);
		await assert.rejects(
			provider.invoke("check_brief", { brief, extra: true }, context({ cwd: dir })),
			/Unknown argument/,
		);
		await assert.rejects(provider.invoke("deepen", { prompt: 42 }, context({ cwd: dir })), /prompt/);
		await assert.rejects(provider.invoke("deepen", { nope: true }, context({ cwd: dir })), /Unknown argument/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("helper actions register unique participants, stream bounded progress, settle, and dispose", async () => {
	const dir = makeTemp();
	try {
		mkdirSync(join(dir, "src"), { recursive: true });
		writeFileSync(join(dir, "src", "a.ts"), "export const a = 1;\n");
		const specs: FabricParticipantSpec[] = [];
		const updates: FabricParticipantProgress[] = [];
		const settlements: FabricParticipantSettlement[] = [];
		const disposed: string[] = [];
		const activity: FabricInvocationActivityUpdate[] = [];
		const ctxUpdates: string[] = [];
		const provider = createBetterProvider({
			async runHelper(request) {
				await Promise.resolve();
				request.onProgress?.({
					phase: "p".repeat(100),
					message: "m".repeat(700),
					usage: { input: 10, output: 20, cacheRead: 30, cacheWrite: 40, totalInput: 100, cacheHitRatio: 0.3, cost: 5 } as Record<string, number>,
					tokens: 12,
					toolCalls: 3,
				});
				return {
					reply: markedReply("", "x".repeat(5000)),
					usage: { input: 10, output: 20, cacheRead: 30, cacheWrite: 40 },
				};
			},
		});
		const ctx = context({
			cwd: dir,
			update(message) {
				ctxUpdates.push(message);
			},
			activity(update) {
				activity.push(update);
			},
			participants: {
				register(spec) {
					specs.push(spec);
					const handle: FabricParticipantHandle = {
						ref: "provider:better:" + spec.id,
						update(progress) {
							updates.push(progress);
						},
						settle(result) {
							settlements.push(result);
						},
						dispose() {
							disposed.push(spec.id);
						},
					};
					return handle;
				},
			},
		});
		await Promise.all([
			provider.invoke("check_brief", { brief: "a".repeat(500) }, ctx),
			provider.invoke("deepen", { prompt: "b".repeat(500) }, ctx),
		]);
		assert.equal(specs.length, 2);
		const ids = specs.map((spec) => spec.id);
		assert.equal(new Set(ids).size, 2);
		for (const spec of specs) {
			assert.match(spec.id, /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/);
			assert.equal(spec.kind, "delegate");
			assert.ok(spec.label.length <= 120);
			assert.equal(/[\r\n]/.test(spec.label), false);
			assert.equal(typeof spec.stop, "function");
		}
		assert.equal(updates.length, 2);
		for (const update of updates) {
			assert.ok((update.phase ?? "").length <= 64);
			assert.ok((update.message ?? "").length <= 500);
			assert.deepEqual(Object.keys(update.usage ?? {}).sort(), ["cacheRead", "cacheWrite", "input", "output"]);
			assert.deepEqual(update.usage, { input: 10, output: 20, cacheRead: 30, cacheWrite: 40 });
		}
		assert.equal(activity.filter((entry) => entry.type === "progress").length, 2);
		assert.equal(activity.filter((entry) => entry.type === "metrics").length, 2);
		assert.deepEqual(activity.find((entry) => entry.type === "metrics"), { type: "metrics", tokens: 12, toolCalls: 3 });
		assert.equal(ctxUpdates.length, 2);
		assert.ok(ctxUpdates.every((message) => message.length <= 500));
		assert.equal(settlements.length, 2);
		assert.ok(settlements.every((settlement) => settlement.status === "completed"));
		assert.ok(settlements.every((settlement) => (settlement.summary ?? "").length <= 2000));
		assert.deepEqual([...disposed].sort(), [...ids].sort());
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("helper participants stop, abort, fail, and tolerate throwing observers", async () => {
	const dir = makeTemp();
	try {
		const specs: FabricParticipantSpec[] = [];
		const settlements: FabricParticipantSettlement[] = [];
		let disposed = 0;
		let capturedSignal: AbortSignal | undefined;
		const provider = createBetterProvider({
			runHelper(request) {
				capturedSignal = request.signal;
				return new Promise<RunBetterHelperResponse>((_, reject) => {
					if (request.signal.aborted) reject(new Error("aborted"));
					else request.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
				});
			},
		});
		const ctx = context({
			cwd: dir,
			participants: {
				register(spec) {
					specs.push(spec);
					return {
						ref: "provider:better:" + spec.id,
						update() {},
						settle(result) {
							settlements.push(result);
						},
						dispose() {
							disposed += 1;
						},
					};
				},
			},
		});
		const pending = provider.invoke("check_brief", { brief: "Fix it and run `npm test`." }, ctx);
		await new Promise((resolve) => setTimeout(resolve, 0));
		assert.equal(specs.length, 1);
		const stopped = await specs[0].stop("cancel");
		assert.deepEqual(stopped, { confirmed: true });
		await assert.rejects(pending, /aborted/);
		assert.equal(capturedSignal?.aborted, true);
		assert.equal(settlements[0].status, "stopped");
		assert.equal(disposed, 1);

		const pre = new AbortController();
		pre.abort("already");
		let sawAborted = false;
		const preProvider = createBetterProvider({
			async runHelper(request) {
				sawAborted = request.signal.aborted;
				throw new Error("aborted");
			},
		});
		const preSettlements: FabricParticipantSettlement[] = [];
		const preCtx = context({
			cwd: dir,
			signal: pre.signal,
			participants: {
				register() {
					return {
						ref: "r",
						update() {},
						settle(result) {
							preSettlements.push(result);
						},
						dispose() {},
					};
				},
			},
		});
		await assert.rejects(preProvider.invoke("deepen", {}, preCtx), /aborted/);
		assert.equal(sawAborted, true);
		assert.equal(preSettlements[0].status, "stopped");

		const failSettlements: FabricParticipantSettlement[] = [];
		let failDisposed = 0;
		const failProvider = createBetterProvider({
			async runHelper() {
				throw new Error("helper exploded");
			},
		});
		const failCtx = context({
			cwd: dir,
			participants: {
				register() {
					return {
						ref: "r",
						update() {},
						settle(result) {
							failSettlements.push(result);
						},
						dispose() {
							failDisposed += 1;
						},
					};
				},
			},
		});
		await assert.rejects(
			failProvider.invoke("check_brief", { brief: "Fix it and run `npm test`." }, failCtx),
			/helper exploded/,
		);
		assert.equal(failSettlements[0].status, "failed");
		assert.equal(failSettlements[0].summary, "helper exploded");
		assert.equal(failDisposed, 1);

		const resilient = createBetterProvider({
			async runHelper(request) {
				request.onProgress?.({ phase: "x", message: "y", usage: { input: 1 }, tokens: 1 });
				return { reply: markedReply("", "Done and run `npm test`.") };
			},
		});
		const throwingCtx = context({
			cwd: dir,
			update() {
				throw new Error("update boom");
			},
			activity() {
				throw new Error("activity boom");
			},
			participants: {
				register() {
					return {
						ref: "r",
						update() {
							throw new Error("update boom");
						},
						settle() {
							throw new Error("settle boom");
						},
						dispose() {
							throw new Error("dispose boom");
						},
					};
				},
			},
		});
		const result = (await resilient.invoke(
			"check_brief",
			{ brief: "Fix it and run `npm test`." },
			throwingCtx,
		)) as Record<string, any>;
		assert.equal(result.improved, "Done and run `npm test`.");

		const registerThrowProvider = createBetterProvider({
			async runHelper() {
				return { reply: markedReply("", "Done and run `npm test`.") };
			},
		});
		const registerThrowCtx = context({
			cwd: dir,
			participants: {
				register() {
					throw new Error("register boom");
				},
			},
		});
		const second = (await registerThrowProvider.invoke("deepen", {}, registerThrowCtx)) as Record<string, any>;
		assert.equal(second.improved, "Done and run `npm test`.");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
test("better action policy hook gates actor briefs across all 10 actions only when gateActorBriefs is true", () => {
	const dir = makeTemp();
	const gitDir = makeTemp();
	try {
		mkdirSync(join(dir, "src"), { recursive: true });
		writeFileSync(join(dir, "src", "a.ts"), "export const a = 1;\n");
		writeFileSync(join(dir, "src", "a.test.ts"), "export const t = 1;\n");
		mkdirSync(join(dir, "sub"), { recursive: true });
		writeFileSync(join(dir, "sub", "only.ts"), "export const only = 1;\n");
		mkdirSync(join(dir, "pkg"), { recursive: true });
		writeFileSync(join(dir, "pkg", "package.json"), JSON.stringify({ scripts: { test: "node --test" } }));
		writeFileSync(join(dir, "pkg", "a.ts"), "export const a = 1;\n");

		for (const settings of [undefined, null, [], { gateActorBriefs: false }, { gateActorBriefs: "yes" }]) {
			const hook = createBetterActionPolicyHook({ getSettings: () => settings, getDefaultCwd: () => dir });
			assert.equal(hook(policyInput("agents.spawn", { task: "/better fix auth" })), undefined);
		}

		const hook = createBetterActionPolicyHook({
			getSettings: () => ({ gateActorBriefs: true }),
			getDefaultCwd: () => dir,
		});
		const deny = (ref: string, args: unknown, expectedTool = /better\.(?:check_brief|audit_request)/): string => {
			const decision = hook(policyInput(ref, args)) as { decision?: string; reason?: string } | undefined;
			assert.ok(decision && decision.decision === "deny", "expected deny for " + ref);
			const reason = decision.reason ?? "";
			assert.ok(reason.length <= 480);
			assert.equal(/[\r\n\t]/.test(reason), false);
			assert.equal(/\p{Cc}/u.test(reason), false);
			assert.match(reason, expectedTool);
			return reason;
		};

		// Unchecked /better markers are denied across all 10 actions.
		deny("agents.spawn", { task: "/better fix auth" }, /better\.check_brief/);
		deny("agents.run", { task: "/better fix auth" }, /better\.check_brief/);
		deny("agents.handoff", { model: "openai-codex/gpt-5", task: "/better continue" }, /better\.check_brief/);
		deny("agents.create", { instructions: "/better" }, /better\.check_brief/);
		deny("agents.setInstructions", { actor: "w1", instructions: "/better review" }, /better\.check_brief/);
		deny("agents.enqueue", { task: "/better fix auth" }, /better\.check_brief/);
		deny(
			"agents.schedule",
			{ name: "nightly", kind: "cron", cronExpr: "0 2 * * *", jobKind: "actor_turn", payload: { actorId: "w1", message: "/better fix auth" } },
			/better\.check_brief/,
		);
		deny("agents.enqueue", { payload: { prompt: "/better fix auth" } }, /better\.check_brief/);
		deny(
			"agents.enqueue",
			{ task: "Fix `src/a.ts` and run `npm test`.", payload: { task: "Fix `src/a.ts`." } },
			/better\.check_brief/,
		);
		deny("agents.schedule", { payload: { task: "\n/better fix auth" } }, /better\.check_brief/);
		deny("agents.steer", { actor: "w1", message: "/better adjust" }, /better\.check_brief/);
		deny("agents.ask", { actor: "w1", prompt: "/better check" }, /better\.check_brief/);
		deny("agents.tell", { actor: "w1", message: "/better note" }, /better\.check_brief/);

		const missingPath = deny("agents.spawn", { task: "Fix `src/ghost.ts` and run `npm test`." }, /better\.check_brief/);
		assert.match(missingPath, /src\/ghost\.ts/);
		const missingDone = deny("agents.spawn", { task: "Fix `src/a.ts`." }, /better\.check_brief/);
		assert.match(missingDone, /done check/);

		// Valid calls across all 10 actions pass, including personas without one-shot done checks,
		// handoffs without cold-start ceremony, actor-turn jobs, and plain actor messages.
		assert.equal(hook(policyInput("agents.spawn", { task: "Fix `src/a.ts` and run `npm test`." })), undefined);
		assert.equal(hook(policyInput("agents.run", { task: "Fix `src/a.ts` and run `npm test`." })), undefined);
		assert.equal(hook(policyInput("agents.handoff", { model: "openai-codex/gpt-5", task: "Continue fixing `src/a.ts`." })), undefined);
		assert.equal(hook(policyInput("agents.create", { instructions: "You are a reviewer focused on `src/a.ts`." })), undefined);
		assert.equal(hook(policyInput("agents.setInstructions", { actor: "w1", instructions: "Focus on `src/a.ts`." })), undefined);
		assert.equal(hook(policyInput("agents.enqueue", { prompt: "Fix `src/a.ts` and run `npm test`." })), undefined);
		assert.equal(hook(policyInput("agents.enqueue", { kind: "actor_turn", actorId: "w1", message: "Reply about `src/a.ts`." })), undefined);
		assert.equal(hook(policyInput("agents.enqueue", { actorId: "w1", message: "Reply about `src/a.ts`." })), undefined);
		assert.equal(
			hook(
				policyInput("agents.schedule", {
					name: "nightly",
					kind: "cron",
					cronExpr: "0 2 * * *",
					jobKind: "actor_turn",
					payload: { actorId: "w1", message: "Check `src/a.ts`." },
				}),
			),
			undefined,
		);
		assert.equal(
			hook(
				policyInput("agents.schedule", {
					name: "nightly",
					kind: "cron",
					cronExpr: "0 2 * * *",
					payload: { prompt: "Fix `src/a.ts` and run `npm test`." },
				}),
			),
			undefined,
		);
		assert.equal(hook(policyInput("agents.steer", { actor: "w1", message: "Inspect `src/a.ts` next." })), undefined);
		assert.equal(hook(policyInput("agents.ask", { actor: "w1", prompt: "Summarize `src/a.ts`." })), undefined);
		assert.equal(hook(policyInput("agents.tell", { actor: "w1", message: "Using `src/a.ts`." })), undefined);

		// Missing paths on personas, handoffs, and messages are still caught.
		assert.match(deny("agents.create", { instructions: "Review `src/ghost.ts`." }), /src\/ghost\.ts/);
		assert.match(deny("agents.setInstructions", { actor: "w1", instructions: "Review `src/ghost.ts`." }), /src\/ghost\.ts/);
		assert.match(deny("agents.handoff", { model: "m", task: "Continue `src/ghost.ts`." }), /src\/ghost\.ts/);
		assert.match(deny("agents.steer", { actor: "w1", message: "Check `src/ghost.ts`." }), /src\/ghost\.ts/);
		assert.match(deny("agents.ask", { actor: "w1", prompt: "Check `src/ghost.ts`." }), /src\/ghost\.ts/);
		assert.match(deny("agents.tell", { actor: "w1", message: "Check `src/ghost.ts`." }), /src\/ghost\.ts/);

		// Handoff does not support worktree: true even without a task.
		assert.match(deny("agents.handoff", { model: "m", worktree: true }, /better\.audit_request/), /handoff_unsupported_worktree/);

		// verify symmetry: verify: true / verify: {} pass when inferable (pkg/), deny when uninferable (dir/).
		assert.equal(hook(policyInput("agents.spawn", { task: "Fix `a.ts`.", cwd: "pkg", verify: true })), undefined);
		assert.equal(hook(policyInput("agents.spawn", { task: "Fix `a.ts`.", cwd: "pkg", verify: {} })), undefined);
		assert.match(deny("agents.spawn", { task: "Fix `src/a.ts`.", verify: true }), /uninferable_verify/);
		assert.match(deny("agents.spawn", { task: "Fix `src/a.ts`.", verify: {} }), /uninferable_verify/);
		assert.equal(hook(policyInput("agents.run", { task: "Fix `src/a.ts`.", verify: "npm test" })), undefined);
		assert.equal(
			hook(policyInput("agents.enqueue", { task: "Fix `src/a.ts`.", verify: { command: "npm test" } })),
			undefined,
		);
		assert.equal(
			hook(policyInput("agents.schedule", { payload: { prompt: "Fix `src/a.ts`.", verify: "npm test" } })),
			undefined,
		);
		deny("agents.spawn", { task: "Fix `src/a.ts`.", verify: { command: "  " } });

		// Explicit nonexistent cwd is denied as invalid_cwd instead of silently falling back to parent dir.
		const onlyBrief = "Read `only.ts` and run `npm test`.";
		assert.equal(hook(policyInput("agents.spawn", { task: onlyBrief, cwd: "sub" })), undefined);
		assert.match(deny("agents.spawn", { task: onlyBrief }), /only\.ts/);
		assert.match(deny("agents.spawn", { task: onlyBrief, cwd: "missing-dir" }, /better\.audit_request/), /invalid_cwd/);
		assert.equal(hook(policyInput("agents.enqueue", { cwd: "sub", payload: { task: onlyBrief } })), undefined);
		assert.match(deny("agents.enqueue", { payload: { task: onlyBrief, cwd: "sub" } }), /only.ts/);
		assert.equal(hook(policyInput("agents.enqueue", { payload: { task: "Read `src/a.ts` and run `npm test`.", cwd: "sub" } })), undefined);

		// Structural contradictions (readOnly, oracle-tamper, autoCommit) are denied; warn-only findings pass.
		assert.match(
			deny("agents.spawn", { task: "Read-only audit of `src/a.ts`. Verify findings." }, /better\.audit_request/),
			/readonly_prose_missing_flag/,
		);
		assert.match(
			deny("agents.spawn", { task: "Update `src/a.test.ts`.", verify: "node --test" }, /better\.audit_request/),
			/oracle_tamper_test_edit_conflict/,
		);
		assert.equal(
			hook(policyInput("agents.spawn", { task: "Update `src/a.test.ts`.", verify: { command: "node --test", protectTests: false } })),
			undefined,
		);
		assert.match(
			deny("agents.spawn", { task: "Fix `src/a.ts` and run `npm test`. Do not commit.", autoCommit: true }, /better\.audit_request/),
			/autocommit_prose_conflict/,
		);
		// Warn-only findings (scoped_edit_missing_writable_roots / schema_prose_conflict) do not deny dispatch.
		assert.equal(
			hook(policyInput("agents.spawn", { task: "Only edit `src/a.ts` and write a markdown report. Verify with `npm test`.", schema: { type: "object" } })),
			undefined,
		);

		// Dirty-parent vs HEAD worktree trap is denied at dispatch time.
		execFileSync("git", ["init", "-q"], { cwd: gitDir });
		execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: gitDir });
		execFileSync("git", ["config", "user.name", "Test"], { cwd: gitDir });
		writeFileSync(join(gitDir, "tracked.ts"), "export const x = 1;\n");
		execFileSync("git", ["add", "tracked.ts"], { cwd: gitDir });
		execFileSync("git", ["commit", "-qm", "init"], { cwd: gitDir });
		writeFileSync(join(gitDir, "untracked.ts"), "export const y = 2;\n");
		const gitHook = createBetterActionPolicyHook({
			getSettings: () => ({ gateActorBriefs: true }),
			getDefaultCwd: () => gitDir,
		});
		assert.equal(
			gitHook(policyInput("agents.spawn", { task: "Inspect `tracked.ts` and verify.", worktree: true })),
			undefined,
		);
		const wtDecision = gitHook(policyInput("agents.spawn", { task: "Inspect `untracked.ts` and verify.", worktree: true })) as {
			decision?: string;
			reason?: string;
		};
		assert.equal(wtDecision?.decision, "deny");
		assert.match(wtDecision?.reason ?? "", /worktree_missing_head_paths/);

		// Payload-only and implicit git-repo job worktrees are denied at dispatch time too.
		for (const [ref, args] of [
			["agents.enqueue", { payload: { task: "Inspect `untracked.ts` and verify.", worktree: true } }],
			["agents.enqueue", { payload: { task: "Inspect `untracked.ts` and verify." } }],
			[
				"agents.schedule",
				{
					name: "nightly",
					kind: "cron",
					cronExpr: "0 2 * * *",
					payload: { prompt: "Inspect `untracked.ts` and verify.", worktree: true },
				},
			],
		] as const) {
			const jobWtDecision = gitHook(policyInput(ref, args)) as { decision?: string; reason?: string } | undefined;
			assert.equal(jobWtDecision?.decision, "deny", `expected deny for ${ref}`);
			assert.match(jobWtDecision?.reason ?? "", /worktree_missing_head_paths/);
		}
		assert.equal(
			gitHook(policyInput("agents.enqueue", { payload: { task: "Inspect `untracked.ts` and verify.", worktree: false } })),
			undefined,
		);
		const jobRoDecision = gitHook(
			policyInput("agents.enqueue", { payload: { task: "Read-only audit of `tracked.ts`. Verify.", readOnly: true } }),
		) as { decision?: string; reason?: string } | undefined;
		assert.equal(jobRoDecision?.decision, "deny");
		assert.match(jobRoDecision?.reason ?? "", /job_unsupported_authority_flag/);

		for (const ref of ["better.verify", "better.audit_request", "pi.read", "agents.wait", "tools.call", "extensions.fovea_focus"]) {
			assert.equal(hook(policyInput(ref, { task: "/better fix", instructions: "/better", message: "/better" })), undefined);
		}

		// Malformed inputs safely abstain (return undefined).
		assert.equal(hook(null as unknown as FabricActionPolicyInputV1), undefined);
		assert.equal(hook({} as unknown as FabricActionPolicyInputV1), undefined);
		assert.equal(
			hook({
				version: 1,
				action: { ref: "agents.spawn" },
				args: null as unknown as Record<string, unknown>,
				context: { caller: "program" },
				signal: new AbortController().signal,
			}),
			undefined,
		);
		assert.equal(hook(policyInput("agents.spawn", { task: 42 })), undefined);
		assert.equal(hook(policyInput("agents.spawn", { task: "" })), undefined);
		assert.equal(hook(policyInput("agents.enqueue", { payload: [] })), undefined);

		const throwingSettings = createBetterActionPolicyHook({
			getSettings() {
				throw new Error("boom");
			},
			getDefaultCwd: () => dir,
		});
		assert.equal(throwingSettings(policyInput("agents.spawn", { task: "/better fix" })), undefined);
		const throwingCwd = createBetterActionPolicyHook({
			getSettings: () => ({ gateActorBriefs: true }),
			getDefaultCwd() {
				throw new Error("boom");
			},
		});
		assert.equal(throwingCwd(policyInput("agents.spawn", { task: "Fix `src/a.ts`." })), undefined);
		const throwingArgs: Record<string, unknown> = {};
		Object.defineProperty(throwingArgs, "task", {
			get() {
				throw new Error("boom");
			},
			enumerable: true,
		});
		assert.equal(hook(policyInput("agents.spawn", throwingArgs)), undefined);
		const throwingInput = {
			get action() {
				throw new Error("boom");
			},
		} as unknown as FabricActionPolicyInputV1;
		assert.equal(hook(throwingInput), undefined);

		// Narrowed catch: internal auditor failures propagate instead of silently abstaining.
		const buggyHook = createBetterActionPolicyHook({
			getSettings: () => ({ gateActorBriefs: true }),
			getDefaultCwd: () => dir,
			audit() {
				throw new Error("internal auditor bug");
			},
		});
		assert.throws(
			() => buggyHook(policyInput("agents.spawn", { task: "Fix `src/a.ts` and run `npm test`." })),
			/internal auditor bug/,
		);

		const manyPaths = Array.from({ length: 60 }, (_, i) => "`src/missing-" + i + ".ts`").join(" ");
		const longReason = deny("agents.spawn", { task: "Read " + manyPaths + " and run `npm test`." });
		assert.equal(longReason.length <= 480, true);

		// Fast path without worktree stays comfortably under budget.
		const started = performance.now();
		for (let i = 0; i < 20; i += 1) {
			hook(policyInput("agents.spawn", { task: "Fix `src/a.ts` and run `npm test`." }));
		}
		assert.ok(performance.now() - started < 100);
	} finally {
		rmSync(dir, { recursive: true, force: true });
		rmSync(gitDir, { recursive: true, force: true });
	}
});

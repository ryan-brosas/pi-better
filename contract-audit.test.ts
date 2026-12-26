import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import test from "node:test";
import {
	auditDelegationRequest,
	classifyDelegationAction,
	DELEGATION_ACTIONS,
	type DelegationAuditInput,
	type DelegationAuditResult,
	inferFabricVerifyCommand,
	isDelegationAction,
} from "./contract-audit.ts";

function withDirectory(run: (cwd: string) => void): void {
	const cwd = mkdtempSync(join(tmpdir(), "pi-better-contract-"));
	try {
		run(cwd);
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}
}

function audit(cwd: string, args: Record<string, unknown>, options: Partial<DelegationAuditInput> = {}): DelegationAuditResult {
	return auditDelegationRequest({ action: "agents.spawn", cwd, args, ...options });
}

function codes(result: DelegationAuditResult): string[] {
	assert.equal(result.ok, !result.findings.some((finding) => finding.severity === "error"));
	return result.findings.map((finding) => finding.code);
}

function finding(result: DelegationAuditResult, code: string, severity = "error"): void {
	assert.ok(codes(result).includes(code), `Expected ${code}: ${JSON.stringify(result)}`);
	assert.equal(result.findings.find((item) => item.code === code)?.severity, severity);
}

const CLASSIFICATIONS = [
	["agents.spawn", "one_shot"],
	["agents.run", "one_shot"],
	["agents.handoff", "handoff"],
	["agents.create", "persona"],
	["agents.setInstructions", "persona"],
	["agents.enqueue", "job"],
	["agents.schedule", "job"],
	["agents.steer", "message"],
	["agents.ask", "message"],
	["agents.tell", "message"],
] as const;

for (const [action, actionClass] of CLASSIFICATIONS) {
	test(`classifies ${action} as ${actionClass}`, () => {
		assert.ok(isDelegationAction(action));
		assert.equal(classifyDelegationAction(action), actionClass);
	});
}

test("recognizes exactly ten actions and throws for unsupported dispatch", () => {
	assert.deepEqual(DELEGATION_ACTIONS, CLASSIFICATIONS.map(([action]) => action));
	for (const action of ["agents.stop", "actor.spawn", "toString", "__proto__", ""]) {
		assert.equal(isDelegationAction(action), false);
		assert.throws(() => audit(".", {}, { action }), /Unsupported delegation action/);
	}
});

for (const action of ["agents.spawn", "agents.run"]) {
	test(`${action} extracts task and requires a done-check`, () => withDirectory((cwd) => {
		const result = audit(cwd, { task: "Implement the feature.", instructions: "Ignore this." }, { action });
		assert.equal(result.briefField, "task");
		finding(result, "missing_done_check");
		assert.equal(audit(cwd, { task: "Implement the feature.", verify: "node --version" }, { action }).ok, true);
	}));
}

for (const action of ["agents.create", "agents.setInstructions"]) {
	test(`${action} allows a persistent read-only persona without cold-start ceremony`, () => withDirectory((cwd) => {
		const result = audit(cwd, { instructions: "You are a read-only reviewer." }, { action });
		assert.equal(result.actionClass, "persona");
		assert.equal(result.briefField, "instructions");
		assert.deepEqual(codes(result), []);
		assert.equal(result.verification?.missingDoneCheck, true);
		assert.equal(result.suggestedPatch, undefined);
	}));
}

test("handoff task is optional and does not need a done-check", () => withDirectory((cwd) => {
	for (const args of [{}, { task: "Continue where I left off." }]) {
		assert.deepEqual(codes(audit(cwd, args, { action: "agents.handoff" })), []);
	}
	const result = audit(cwd, { worktree: true }, { action: "agents.handoff" });
	finding(result, "handoff_unsupported_worktree");
	assert.equal(result.findings[0].field, "worktree");
}));

for (const action of ["agents.steer", "agents.ask", "agents.tell"]) {
	test(`${action} checks only markers and paths, not cold-start or structural ceremony`, () => withDirectory((cwd) => {
		const result = audit(cwd, { message: "Continue read-only. Do not commit.", autoCommit: true, worktree: true, readOnly: false }, { action });
		assert.deepEqual(codes(result), []);
		assert.equal(result.briefField, "message");
		const marker = audit(cwd, { prompt: " /better Continue." }, { action });
		finding(marker, "unchecked_better_marker");
		assert.equal(marker.findings[0].field, "prompt");
		assert.equal(marker.findings[0].fix, "Run better.check_brief({ brief }) before dispatching.");
		assert.deepEqual(codes(marker), ["unchecked_better_marker"]);
		const missing = audit(cwd, { task: "Read `missing.ts`." }, { action });
		assert.deepEqual(codes(missing), ["missing_paths"]);
		assert.equal(missing.briefField, "task");
	}));
}

test("agents.enqueue normalizes Fabric actor_turn jobs and inferred defaults", () => withDirectory((cwd) => {
	// Explicit agent/prompt and omitted kind without actorId all default to requiring a done check.
	for (const args of [
		{ kind: "agent", task: "Continue the feature." },
		{ kind: "prompt", prompt: "Continue the feature." },
		{ prompt: "Continue the feature." },
		{ kind: "agent", actorId: "w1", task: "Continue the feature." },
		{ kind: "actor-turn", actorId: "w1", task: "Wrong hyphenated kind." },
	]) {
		finding(audit(cwd, args, { action: "agents.enqueue" }), "missing_done_check");
	}
	// Hyphenated actor-turn is not recognized as actor_turn, so message is not selected as its brief.
	assert.equal(audit(cwd, { kind: "actor-turn", actorId: "w1", message: "Wrong hyphenated kind." }, { action: "agents.enqueue" }).briefField, undefined);
	// Schema-valid explicit kind: "actor_turn" and Fabric's actorId-inferred actor_turn skip one-shot done checks.
	const explicit = audit(cwd, { kind: "actor_turn", actorId: "w1", message: "Continue the feature." }, { action: "agents.enqueue" });
	assert.deepEqual(codes(explicit), []);
	assert.equal(explicit.briefField, "message");
	const inferred = audit(cwd, { actorId: "w1", message: "Continue the feature." }, { action: "agents.enqueue" });
	assert.deepEqual(codes(inferred), []);
	assert.equal(inferred.briefField, "message");
}));

test("agents.schedule uses jobKind (not schedule trigger kind) for actor_turn vs prompt/agent jobs", () => withDirectory((cwd) => {
	for (const args of [
		{ name: "nightly", kind: "cron", cronExpr: "0 2 * * *", payload: { prompt: "Continue the feature." } },
		{ name: "nightly", kind: "interval", intervalMs: 60_000, jobKind: "prompt", payload: { prompt: "Continue." } },
		{ name: "nightly", kind: "once", runAt: 1_800_000_000_000, jobKind: "agent", payload: { task: "Continue." } },
		{ name: "nightly", kind: "cron", cronExpr: "0 2 * * *", jobKind: "actor-turn", payload: { actorId: "w1", prompt: "Wrong hyphen." } },
	]) {
		finding(audit(cwd, args, { action: "agents.schedule" }), "missing_done_check");
	}
	assert.equal(
		audit(
			cwd,
			{ name: "nightly", kind: "cron", cronExpr: "0 2 * * *", jobKind: "actor-turn", payload: { actorId: "w1", message: "Wrong hyphen." } },
			{ action: "agents.schedule" },
		).briefField,
		undefined,
	);
	const actorTurn = audit(
		cwd,
		{ name: "nightly", kind: "cron", cronExpr: "0 2 * * *", jobKind: "actor_turn", payload: { actorId: "w1", message: "Continue the feature." } },
		{ action: "agents.schedule" },
	);
	assert.deepEqual(codes(actorTurn), []);
	assert.equal(actorTurn.briefField, "payload.message");
}));

test("job extraction matches Fabric payload-first precedence, top-level cwd, and durable authority contracts", () => withDirectory((cwd) => {
	mkdirSync(join(cwd, "nested"));
	writeFileSync(join(cwd, "nested", "present.ts"), "");
	writeFileSync(join(cwd, "root.ts"), "");

	// Fabric normalizePayload preserves payload fields over top-level params, while cwd is top-level only.
	const payloadWins = audit(
		cwd,
		{
			cwd: "nested",
			task: "Read `present.ts` and run `npm test`.",
			payload: { task: "Read `present.ts`." },
		},
		{ action: "agents.enqueue" },
	);
	assert.equal(payloadWins.briefField, "payload.task");
	assert.equal(payloadWins.effectiveCwd, join(cwd, "nested"));
	finding(payloadWins, "missing_done_check");

	// payload.cwd is ignored by Fabric and emits an advisory warning without shifting workspace checks.
	const ignoredPayloadCwd = audit(
		cwd,
		{
			payload: { cwd: "nested", task: "Read `root.ts` and run `npm test`." },
		},
		{ action: "agents.enqueue" },
	);
	assert.equal(ignoredPayloadCwd.ok, true);
	assert.equal(ignoredPayloadCwd.effectiveCwd, cwd);
	finding(ignoredPayloadCwd, "job_unsupported_payload_cwd", "warn");

	const payloadMarker = audit(
		cwd,
		{
			cwd: "nested",
			prompt: "Read `present.ts` and run `npm test`.",
			payload: { verify: "node --version", task: "/better fix it" },
		},
		{ action: "agents.enqueue" },
	);
	assert.equal(payloadMarker.briefField, "payload.task");
	finding(payloadMarker, "unchecked_better_marker");

	// Non-string payload.task shadows top-level task and falls through to payload.prompt (matches normalizePayload).
	const nullTaskFallback = audit(
		cwd,
		{
			task: "Read `root.ts` and run `npm test`.",
			payload: { task: null, prompt: "Read `root.ts`." },
		},
		{ action: "agents.enqueue" },
	);
	assert.equal(nullTaskFallback.briefField, "payload.prompt");
	finding(nullTaskFallback, "missing_done_check");

	// Effective payload.verify overrides top-level verify in both directions.
	const payloadDisablesVerify = audit(
		cwd,
		{ task: "Continue.", verify: "node --version", payload: { verify: false } },
		{ action: "agents.enqueue" },
	);
	finding(payloadDisablesVerify, "missing_done_check");
	const payloadEnablesVerify = audit(
		cwd,
		{ task: "Continue.", verify: false, payload: { verify: "node --version" } },
		{ action: "agents.enqueue" },
	);
	assert.deepEqual(codes(payloadEnablesVerify), []);

	// Fabric daemon jobs do not propagate readOnly, writableRoots, deniedReadRoots, or shell.
	const unsupportedJobReadOnly = audit(
		cwd,
		{ task: "Read-only inspection. Verify the result.", payload: { readOnly: true } },
		{ action: "agents.enqueue" },
	);
	finding(unsupportedJobReadOnly, "job_unsupported_authority_flag");
	finding(unsupportedJobReadOnly, "readonly_prose_missing_flag");
	assert.equal(unsupportedJobReadOnly.suggestedPatch, undefined);

	for (const key of ["readOnly", "writableRoots", "deniedReadRoots", "shell"] as const) {
		const val = key === "readOnly" ? true : key === "shell" ? "deny" : ["nested"];
		finding(
			audit(cwd, { task: "Inspect `root.ts`. Verify the result.", payload: { [key]: val } }, { action: "agents.enqueue" }),
			"job_unsupported_authority_flag",
		);
		finding(
			audit(
				cwd,
				{ name: "nightly", kind: "cron", cronExpr: "0 2 * * *", [key]: val, payload: { prompt: "Inspect `root.ts`. Verify the result." } },
				{ action: "agents.schedule" },
			),
			"job_unsupported_authority_flag",
		);
	}
	const jobReadOnlyProseOnly = audit(
		cwd,
		{ task: "Read-only inspection. Verify the result." },
		{ action: "agents.enqueue" },
	);
	finding(jobReadOnlyProseOnly, "readonly_prose_missing_flag");
	assert.equal(jobReadOnlyProseOnly.suggestedPatch, undefined);

	// actor_turn reads payload.message over args.message and ignores task/prompt.
	const actorTurnOverride = audit(
		cwd,
		{ kind: "actor_turn", actorId: "w1", task: "/better ignored", message: "Top message.", payload: { message: "/better payload msg" } },
		{ action: "agents.enqueue" },
	);
	assert.equal(actorTurnOverride.briefField, "payload.message");
	finding(actorTurnOverride, "unchecked_better_marker");

	// Blank string task does not fall through to prompt (matches Fabric factory-store.ts).
	assert.equal(audit(cwd, { task: " ", prompt: "Read `root.ts`." }, { action: "agents.enqueue" }).briefField, undefined);

	// agents.schedule dispatches payload only, ignoring stray top-level task/prompt/message.
	const schedulePayloadOnly = audit(
		cwd,
		{
			cwd: "nested",
			name: "nightly",
			kind: "cron",
			cronExpr: "0 2 * * *",
			task: "Read `present.ts` and run `npm test`.",
			payload: { prompt: "Read `present.ts`." },
		},
		{ action: "agents.schedule" },
	);
	assert.equal(schedulePayloadOnly.briefField, "payload.prompt");
	finding(schedulePayloadOnly, "missing_done_check");

	// Schedule update by id without explicit jobKind flags ambiguity and still inspects payload.message.
	const ambiguousUpdate = audit(
		cwd,
		{ id: "sched-1", payload: { message: "Inspect `missing.ts`." } },
		{ action: "agents.schedule" },
	);
	finding(ambiguousUpdate, "schedule_update_ambiguous_job_kind");
	finding(ambiguousUpdate, "missing_paths");
	assert.equal(codes(ambiguousUpdate).includes("missing_done_check"), false);
	const explicitUpdate = audit(
		cwd,
		{ id: "sched-1", jobKind: "actor_turn", payload: { actorId: "w1", message: "Inspect `root.ts`." } },
		{ action: "agents.schedule" },
	);
	assert.deepEqual(codes(explicitUpdate), []);

	for (const payload of [null, [], "not an object"]) {
		assert.equal(audit(cwd, { payload }, { action: "agents.enqueue" }).briefField, undefined);
	}
}));

for (const explicitCwd of ["not-here", "", "  ", 42, false, null, {}, []]) {
	test(`invalid cwd fails instead of falling back: ${JSON.stringify(explicitCwd)}`, () => withDirectory((cwd) => {
		writeFileSync(join(cwd, "present.ts"), "");
		const result = audit(cwd, { cwd: explicitCwd, task: "Read `present.ts` and `missing.ts`.", worktree: true, verify: true });
		finding(result, "invalid_cwd");
		assert.equal(result.verification, undefined);
		assert.ok(!codes(result).includes("missing_paths"));
		assert.ok(!codes(result).includes("worktree_missing_head_paths"));
		if (explicitCwd === "not-here") assert.equal(result.effectiveCwd, join(cwd, "not-here"));
	}));
}

test("cwd must be a directory and a valid explicit cwd is resolved relative to the parent", () => withDirectory((cwd) => {
	writeFileSync(join(cwd, "file.ts"), "");
	finding(audit(cwd, { cwd: "file.ts", task: "Verify the result." }), "invalid_cwd");
	mkdirSync(join(cwd, "nested"));
	assert.equal(audit(cwd, { cwd: "nested", task: "Verify the result." }).effectiveCwd, resolve(cwd, "nested"));
	finding(audit(cwd, { cwd: 17, payload: { task: "Verify the result." } }, { action: "agents.schedule" }), "invalid_cwd");
	const ignoredPayloadCwdType = audit(cwd, { payload: { cwd: 17, task: "Verify the result." } }, { action: "agents.schedule" });
	assert.equal(ignoredPayloadCwdType.ok, true);
	finding(ignoredPayloadCwdType, "job_unsupported_payload_cwd", "warn");
}));

test("worktree checks HEAD, untracked citations, command operands, and nested cwd", () => withDirectory((cwd) => {
	const git = (...args: string[]): void => {
		execFileSync("git", args, { cwd, stdio: "ignore", timeout: 5000 });
	};
	git("init");
	mkdirSync(join(cwd, "src"));
	writeFileSync(join(cwd, "src", "tracked.ts"), "export {};\n");
	git("add", "src/tracked.ts");
	git("-c", "user.name=Contract Test", "-c", "user.email=contract@example.invalid", "-c", "commit.gpgsign=false", "commit", "-m", "Fixture");
	assert.deepEqual(codes(audit(cwd, { task: "Inspect `src/tracked.ts`; verify the result.", worktree: true })), []);
	writeFileSync(join(cwd, "src", "untracked.ts"), "");
	const missing = audit(cwd, { task: "Inspect `src/untracked.ts`; verify the result.", worktree: true });
	finding(missing, "worktree_missing_head_paths");
	assert.match(missing.findings[0].message, /src\/untracked\.ts/);
	assert.match(missing.findings[0].fix ?? "", /worktreeSetup/);
	writeFileSync(join(cwd, "untracked.test.ts"), "");
	finding(audit(cwd, { task: "Implement the feature.", worktree: true, verify: { command: "node --test untracked.test.ts" } }), "worktree_missing_head_paths");
	finding(audit(cwd, { task: "Implement the feature.", worktree: true, verify: "node --test 'untracked.test.ts'" }), "worktree_missing_head_paths");
	finding(audit(cwd, { cwd: "src", task: "Inspect `untracked.ts`; verify the result.", worktree: true }), "worktree_missing_head_paths");
	assert.deepEqual(codes(audit(cwd, { task: "Inspect `src/untracked.ts`; verify the result.", worktree: true }, { checkGitHead: false })), []);
	assert.deepEqual(codes(audit(cwd, { task: "Create `src/untracked.ts`; verify the result.", worktree: true })), []);
	assert.deepEqual(codes(audit(cwd, { task: "Inspect `src/untracked.ts`; verify the result.", worktree: false })), []);
	// Durable jobs in a git repo enable worktree and autoCommit by default unless explicitly disabled.
	finding(
		audit(cwd, { payload: { task: "Inspect `src/untracked.ts`; verify the result.", worktree: true } }, { action: "agents.enqueue" }),
		"worktree_missing_head_paths",
	);
	finding(
		audit(cwd, { payload: { task: "Inspect `src/untracked.ts`; verify the result." } }, { action: "agents.enqueue" }),
		"worktree_missing_head_paths",
	);
	assert.deepEqual(
		codes(audit(cwd, { payload: { task: "Inspect `src/untracked.ts`; verify the result.", worktree: false } }, { action: "agents.enqueue" })),
		[],
	);
	finding(
		audit(cwd, { payload: { task: "Inspect `src/tracked.ts`. Do not commit. Verify the result." } }, { action: "agents.enqueue" }),
		"autocommit_prose_conflict",
	);
	assert.deepEqual(
		codes(
			audit(
				cwd,
				{ payload: { task: "Inspect `src/tracked.ts`. Do not commit. Verify the result.", autoCommit: false } },
				{ action: "agents.enqueue" },
			),
		),
		[],
	);
	assert.deepEqual(
		codes(
			audit(
				cwd,
				{ payload: { task: "Inspect `src/tracked.ts`. Do not commit. Verify the result.", worktree: false } },
				{ action: "agents.enqueue" },
			),
		),
		[],
	);
}));

test("worktree checks are harmless outside git and ignore commands, globs, and URLs", () => withDirectory((cwd) => {
	writeFileSync(join(cwd, "present.ts"), "");
	const result = audit(cwd, { task: "Inspect `present.ts`, `https://example.invalid/a.ts`, and `src/*.ts`; verify the result.", worktree: true });
	assert.deepEqual(codes(result), []);
}));

for (const verify of [true, {}]) {
	test(`verify ${JSON.stringify(verify)} resolves a package script symmetrically`, () => withDirectory((cwd) => {
		writeFileSync(join(cwd, "package.json"), JSON.stringify({ scripts: { test: "node --test" } }));
		assert.deepEqual(codes(audit(cwd, { task: "Implement the feature.", verify })), []);
	}));
	test(`verify ${JSON.stringify(verify)} fails when no command can be inferred`, () => withDirectory((cwd) => {
		const result = audit(cwd, { task: "Implement the feature.", verify });
		finding(result, "uninferable_verify");
		finding(result, "missing_done_check");
		assert.equal(result.suggestedPatch, undefined);
		assert.deepEqual(codes(audit(cwd, { task: "Implement the feature.", verify }, { defaultVerifyCommand: "node --version" })), []);
	}));
}

test("explicit commands pass, empty object commands fail, and done prose can replace verification", () => withDirectory((cwd) => {
	for (const verify of ["node --version", { command: "node --version" }]) {
		assert.deepEqual(codes(audit(cwd, { task: "Implement the feature.", verify })), []);
	}
	for (const command of ["", "  "]) {
		finding(audit(cwd, { task: "Verify the result.", verify: { command } }), "invalid_verify_command");
	}
	assert.deepEqual(codes(audit(cwd, { task: "Implement feature; done when the expected output matches." })), []);
	writeFileSync(join(cwd, "package.json"), JSON.stringify({ scripts: { typecheck: "tsc" } }));
	const result = audit(cwd, { task: "Implement the feature." });
	finding(result, "missing_done_check");
	assert.deepEqual(result.suggestedPatch, { verify: { command: "npm run typecheck" } });
}));

test("inference follows package script priority, string validity, and Bun lockfiles", () => withDirectory((cwd) => {
	const pkg = (scripts: Record<string, unknown>): void => writeFileSync(join(cwd, "package.json"), JSON.stringify({ scripts }));
	pkg({ typecheck: "tsc", "test:changed": "changed", test: "test" });
	assert.equal(inferFabricVerifyCommand(cwd), "npm run typecheck");
	pkg({ typecheck: " ", "test:changed": "changed", test: "test" });
	assert.equal(inferFabricVerifyCommand(cwd), "npm run test:changed");
	pkg({ typecheck: 42, "test:changed": false, test: "test" });
	assert.equal(inferFabricVerifyCommand(cwd), "npm run test");
	for (const lock of ["bun.lock", "bun.lockb"]) {
		writeFileSync(join(cwd, lock), "");
		assert.equal(inferFabricVerifyCommand(cwd), "bun run test");
		rmSync(join(cwd, lock));
	}
	pkg({ test: " " });
	assert.equal(inferFabricVerifyCommand(cwd), undefined);
	writeFileSync(join(cwd, "package.json"), "malformed");
	assert.equal(inferFabricVerifyCommand(cwd), undefined);
}));

for (const [marker, command] of [["Cargo.toml", "cargo check"], ["go.mod", "go test ./..."], ["pyproject.toml", "pytest"], ["pytest.ini", "pytest"]]) {
	test(`infers ${command} from ${marker}`, () => withDirectory((cwd) => {
		assert.equal(inferFabricVerifyCommand(cwd), undefined);
		writeFileSync(join(cwd, marker), "");
		assert.equal(inferFabricVerifyCommand(cwd), command);
	}));
}

test("read-only prose requires a flag, but negation and writable roots are respected", () => withDirectory((cwd) => {
	for (const phrase of ["Read-only inspection", "Do not edit any files", "Don't edit files", "Never edit", "Do not modify files", "No file edits", "Inspection-only"]) {
		const result = audit(cwd, { task: `${phrase}. Verify the result.` });
		finding(result, "readonly_prose_missing_flag");
		assert.deepEqual(result.suggestedPatch, { readOnly: true });
	}
	for (const args of [{ readOnly: true }, { writableRoots: [] }]) {
		assert.deepEqual(codes(audit(cwd, { task: "Read-only inspection. Verify the result.", ...args })), []);
	}
	// Non-empty writableRoots still grants write access, so it must NOT satisfy read-only prose.
	const nonEmptyRoots = audit(cwd, { task: "Read-only inspection. Verify the result.", writableRoots: ["src"] });
	finding(nonEmptyRoots, "readonly_prose_missing_flag");
	assert.deepEqual(nonEmptyRoots.suggestedPatch, { readOnly: true });
	assert.deepEqual(codes(audit(cwd, { task: "This is not read-only. Implement the feature; verify the result." })), []);
	finding(audit(cwd, { task: "Read-only inspection. Verify the result." }, { action: "agents.enqueue" }), "readonly_prose_missing_flag");
}));

test("readOnly flag conflicts with positive file edits, not explicit prohibitions", () => withDirectory((cwd) => {
	finding(audit(cwd, { task: "Implement the new feature; verify the result.", readOnly: true }), "readonly_flag_edit_conflict");
	assert.deepEqual(codes(audit(cwd, { task: "Do not edit files. Inspect code; verify the result.", readOnly: true })), []);
	assert.deepEqual(codes(audit(cwd, { task: "Do not implement code. Inspect the design; verify the result.", readOnly: true })), []);
	assert.deepEqual(codes(audit(cwd, { task: "Write a narrative. Verify the result.", readOnly: true })), []);
}));

test("scoped edits advise unique parent writable roots, including root-level files", () => withDirectory((cwd) => {
	mkdirSync(join(cwd, "src"));
	for (const file of ["src/a.ts", "src/b.ts", "root.ts"]) writeFileSync(join(cwd, file), "");
	const task = "Only edit `src/a.ts`, `src/b.ts`, and `root.ts`. Verify the result.";
	const result = audit(cwd, { task });
	finding(result, "scoped_edit_missing_writable_roots", "warn");
	assert.equal(result.ok, true);
	assert.deepEqual(result.suggestedPatch, { writableRoots: ["src", "."] });
	assert.equal(audit(cwd, { task, writableRoots: ["src", "."] }).suggestedPatch, undefined);
	assert.equal(audit(cwd, { instructions: task }, { action: "agents.create" }).suggestedPatch, undefined);
}));

test("denied read roots use normalized boundaries instead of string prefixes", () => withDirectory((cwd) => {
	mkdirSync(join(cwd, "secret"));
	mkdirSync(join(cwd, "secrets-public"));
	writeFileSync(join(cwd, "secret", "key.ts"), "");
	writeFileSync(join(cwd, "secrets-public", "key.ts"), "");
	finding(audit(cwd, { task: "Inspect `secret/key.ts`; verify the result.", deniedReadRoots: ["./secret", "", null] }), "denied_read_overlap");
	finding(audit(cwd, { task: "Inspect `secrets-public/../secret/key.ts`; verify the result.", deniedReadRoots: [join(cwd, "secret")] }), "denied_read_overlap");
	assert.deepEqual(codes(audit(cwd, { task: "Inspect `secrets-public/key.ts`; verify the result.", deniedReadRoots: ["secret"] })), []);
}));

for (const restriction of [{ readOnly: true }, { writableRoots: ["src"] }]) {
	test(`shell verification policy under ${JSON.stringify(restriction)}`, () => withDirectory((cwd) => {
		const args = { task: "Inspect code. Run `npm test`.", ...restriction };
		finding(audit(cwd, { ...args, shell: "deny" }), "shell_denied_for_verification");
		const warning = audit(cwd, args);
		finding(warning, "shell_denied_for_verification", "warn");
		assert.equal(warning.ok, true);
		assert.deepEqual(codes(audit(cwd, { ...args, shell: "unconfined" })), []);
		assert.deepEqual(codes(audit(cwd, { ...args, shell: "deny", verify: { command: "npm test" } })), []);
		assert.deepEqual(codes(audit(cwd, { task: "Do not run `npm test`; verify by inspection.", ...restriction, shell: "deny" })), []);
	}));
}

test("oracle guard rejects existing test edits by default but can be disabled", () => withDirectory((cwd) => {
	writeFileSync(join(cwd, "existing.test.ts"), "");
	for (const verify of ["node --test existing.test.ts", { command: "node --test" }, { command: "node --test", protectTests: true }, { command: "node --test", protectTests: "existing" }]) {
		finding(audit(cwd, { task: "Update tests in `existing.test.ts`.", verify }), "oracle_tamper_test_edit_conflict");
	}
	assert.deepEqual(codes(audit(cwd, { task: "Update tests in `existing.test.ts`.", verify: { command: "node --test", protectTests: false } })), []);
	finding(audit(cwd, { task: "Update existing tests.", verify: "node --test" }), "oracle_tamper_test_edit_conflict");
	assert.deepEqual(codes(audit(cwd, { task: "Inspect `existing.test.ts`. Run tests.", verify: "node --test" })), []);
}));

test("new test files pass default existing protection but fail strict protection", () => withDirectory((cwd) => {
	const task = "Create tests in `brand-new.test.ts`.";
	assert.deepEqual(codes(audit(cwd, { task, verify: { command: "node --test" } })), []);
	const result = audit(cwd, { task, verify: { command: "node --test", protectTests: "strict" } });
	finding(result, "oracle_tamper_test_edit_conflict");
	assert.match(result.findings[0].message, /both existing and new/);
	assert.deepEqual(codes(audit(cwd, { task, verify: { command: "node --test", protectTests: false } })), []);
}));

test("oracle guard recognizes spec, __tests__, and evals paths", () => withDirectory((cwd) => {
	mkdirSync(join(cwd, "__tests__"));
	mkdirSync(join(cwd, "evals"));
	for (const path of ["unit.spec.ts", "unit.test.jsx", "__tests__/oracle.ts", "evals/run.ts"]) {
		writeFileSync(join(cwd, path), "");
		finding(audit(cwd, { task: `Edit ${String.fromCharCode(96)}${path}${String.fromCharCode(96)}.`, verify: "node --test" }), "oracle_tamper_test_edit_conflict");
	}
}));

test("commit and merge prohibitions conflict with structural automation", () => withDirectory((cwd) => {
	for (const phrase of ["Do not commit", "Don't commit", "Never commit", "Leave uncommitted", "No git commit", "No commits"]) {
		finding(audit(cwd, { task: `${phrase}. Verify the result.`, autoCommit: true }), "autocommit_prose_conflict");
		finding(audit(cwd, { task: `${phrase}. Verify the result.`, autoMerge: "main" }), "autocommit_prose_conflict");
	}
	for (const phrase of ["Do not merge", "Don't merge", "Never merge", "Keep branch", "Review-only"]) {
		finding(audit(cwd, { task: `${phrase}. Verify the result.`, autoMerge: true }), "automerge_prose_conflict");
	}
	assert.deepEqual(codes(audit(cwd, { task: "Do not commit or merge. Verify the result.", autoCommit: false, autoMerge: false })), []);
}));

test("schema narrative mismatch is advisory and explicit JSON removes ambiguity", () => withDirectory((cwd) => {
	for (const phrase of ["Markdown report", "Prose summary", "Write a narrative"]) {
		const result = audit(cwd, { task: `${phrase}. Verify the result.`, schema: { type: "object" } });
		finding(result, "schema_prose_conflict", "warn");
		assert.equal(result.ok, true);
		assert.equal(result.suggestedPatch, undefined);
	}
	assert.deepEqual(codes(audit(cwd, { task: "Return a markdown report inside JSON structured output. Verify the result.", schema: {} })), []);
}));

test("audit preserves arguments, forwards repo rules, and omits empty advisory patches", () => withDirectory((cwd) => {
	const rule = "Always preserve the existing public interface and avoid adding external runtime dependencies.";
	const args = Object.freeze({ task: `${rule} Verify the result.`, verify: Object.freeze({ command: "node --version" }) });
	const result = audit(cwd, args, { repoRuleText: rule });
	assert.deepEqual(codes(result), []);
	assert.deepEqual(result.verification?.duplicatedRuleLines, [rule]);
	assert.equal(Object.hasOwn(result, "suggestedPatch"), false);
}));

test("single request preflight is comfortably below the 50 ms budget", () => withDirectory((cwd) => {
	writeFileSync(join(cwd, "present.ts"), "");
	const start = performance.now();
	const result = audit(cwd, { task: "Inspect `present.ts`; verify the result.", readOnly: true });
	const elapsed = performance.now() - start;
	assert.deepEqual(codes(result), []);
	assert.ok(elapsed < 50, `Audit took ${elapsed.toFixed(2)} ms`);
}));

test("operation targets do not confuse source edits, test inspection, and narrative output", () => withDirectory((cwd) => {
	writeFileSync(join(cwd, "source.ts"), "");
	writeFileSync(join(cwd, "existing.test.ts"), "");
	for (const task of [
		"Update `source.ts`. Inspect `existing.test.ts` and run tests.",
		"Update source and run tests in `existing.test.ts`.",
		"Implement the feature. Read `existing.test.ts` as an example.",
	]) {
		assert.deepEqual(codes(audit(cwd, { task, verify: "node --test" })), []);
	}
	assert.deepEqual(codes(audit(cwd, { task: "Review code and write a narrative. Verify the result.", readOnly: true })), []);
	finding(audit(cwd, { task: "Update existing tests and create `new.test.ts`.", verify: "node --test" }), "oracle_tamper_test_edit_conflict");
}));

test("existing bare directory citations participate in denied roots and git HEAD checks", () => withDirectory((cwd) => {
	execFileSync("git", ["init"], { cwd, stdio: "ignore", timeout: 5000 });
	mkdirSync(join(cwd, "private"));
	const task = "Inspect `private`; verify the result.";
	finding(audit(cwd, { task, deniedReadRoots: ["private"] }), "denied_read_overlap");
	finding(audit(cwd, { task, worktree: true }), "worktree_missing_head_paths");
}));

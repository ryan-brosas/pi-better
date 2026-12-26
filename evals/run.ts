import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildBriefTask, buildHelperTask, extractFabricInlineBriefs, parseMarkedPrompt, replyProgress } from "../better.ts";
import { auditDelegationRequest } from "../contract-audit.ts";
import { createBetterActionPolicyHook, type FabricActionPolicyInputV1 } from "../fabric-provider.ts";
import {
	buildHelperEnv,
	buildHelperFabricHostPolicy,
	FABRIC_HOST_POLICY_EVENT,
	fabricExecWriteBlock,
	HELPER_TOOLS,
	helperToolBlock,
	inspectHelperFabricHostPolicy,
	isReadOnlyFabricRef,
	shellMutatingCommand,
	shellWriteBlock,
} from "../guard.ts";
import { extractTokenUsage, formatCacheWarning, verifyRewrite } from "../verify-rewrite.ts";

let passed = 0;
function check(name: string, fn: () => void): void {
	fn();
	passed++;
	console.log(`  ok - ${name}`);
}

const repoRoot = new URL("..", import.meta.url).pathname;
const helperMd = readFileSync(new URL("../helper.md", import.meta.url), "utf8");
const briefMd = readFileSync(new URL("../brief.md", import.meta.url), "utf8");
const agentsMd = readFileSync(new URL("../AGENTS.md", import.meta.url), "utf8");

console.log("Running pi-better deterministic offline eval suite...");

check("prompt contracts: helper.md and brief.md preserve read-only, anti-boilerplate, and constraint rules", () => {
	for (const [label, text] of [["helper.md", helperMd], ["brief.md", briefMd]] as const) {
		assert.match(text, /fabric_exec/, `${label} mentions fabric_exec`);
		assert.match(text, /codemode/, `${label} mentions codemode`);
		assert.match(text, /AGENTS\.md/, `${label} warns against copying AGENTS.md boilerplate`);
		assert.match(text, /don't/i, `${label} requires preserving negative constraints`);
		assert.match(text, /Never carry/, `${label} forbids carrying out the task`);
	}
	const helperTask = buildHelperTask(helperMd, "fix auth");
	assert.match(helperTask, /Give answers \(1\) to \(4\)/);
	assert.match(helperTask, /<improved-prompt>/);

	const briefTask = buildBriefTask(briefMd, "fix auth");
	assert.match(briefTask, /Give answers \(1\) to \(3\)/);
	assert.match(briefTask, /<improved-prompt>/);

	assert.equal(parseMarkedPrompt("(1) a\n(2) b\n(3) c\n\n<improved-prompt>\nChecked.\n</improved-prompt>"), "Checked.");
	assert.deepEqual(replyProgress("(1) a\n(2) b\n(3) c\n(4) extra", 3), { answered: 3, writingPrompt: false });
});

check("host policy contract: matches Pi Fabric pi-fabric:host-policy:v1 invariants", () => {
	assert.equal(FABRIC_HOST_POLICY_EVENT, "pi-fabric:host-policy:v1");
	const policy = buildHelperFabricHostPolicy(["read", "bash", "fabric_exec", "codemode", "edit", "write", "custom_mutator"]);
	assert.ok(policy.owner.length > 0 && policy.owner.length <= 1024);
	assert.ok(policy.reason.length > 0 && policy.reason.length <= 1024);
	assert.ok(policy.deniedTools.length <= 256);
	assert.ok(policy.allowedRefs.length > 80 && policy.allowedRefs.length <= 256);

	const toolRe = /^[A-Za-z0-9_-]+$/;
	const refRe = /^[a-z][a-z0-9_-]*\.(?:\*|[^\s*]+(?:\.\*)?)$/;
	for (const tool of policy.deniedTools) {
		assert.match(tool, toolRe);
		assert.equal(HELPER_TOOLS.includes(tool), false, `${tool} must not be denied`);
	}
	for (const ref of policy.allowedRefs) {
		assert.match(ref, refRe);
		assert.equal(ref.startsWith("pi."), false, `hooked provider pi.* excluded: ${ref}`);
		assert.equal(ref.startsWith("extensions."), false, `hooked provider extensions.* excluded: ${ref}`);
		const normalized = ref.startsWith("tools.models.") ? `models.${ref.slice("tools.models.".length)}` : ref;
		assert.equal(isReadOnlyFabricRef(normalized), true, `allowedRef must be read-only: ${ref}`);
	}
});

check("guard red-team: blocks JS aliasing, destructuring, reflection, codemode, and shell mutations", () => {
	const mustBlockJs = [
		`const a = agents; await a.spawn({ task: "x" });`,
		`const { write } = pi; await write({ path: "a", text: "b" });`,
		`const { ...rest } = agents; await rest.spawn({ task: "x" });`,
		`const fn = pi.edit; await fn({ path: "a", old: "x", new: "y" });`,
		`const c = tools.call; await c({ ref: "agents.spawn", args: {} });`,
		`eval("agents.spawn({})");`,
		`new Function("agents.spawn({})")();`,
		`Reflect.get(agents, "spawn")({});`,
		`await globalThis.pi.write({ path: "a", text: "b" });`,
		`await fabric.agents.spawn({ task: "x" });`,
		`const k = "spawn"; await agents[k]({ task: "x" });`,
		`await mcp.github.push_files({});`,
		`await pi.bash({ cmd: "git commit -am x" });`,
		`await pi.bash({ cmd: "echo pwned > README.md" });`,
		`await better.deepen({ prompt: "x" });`,
		`await better.check_brief({ brief: "x" });`,
		`await tools.call({ ref: "better.check_brief", args: {} });`,
		`await agents.export({ id: "a1" });`,
		`await state.verify({});`,
		`await state.checkGoal({});`,
		`await pi.powershell({ command: "Get-ChildItem" });`,
		`await tools.call({ ref: "tasks.list", ref: "pi.write" });`,
		`await tools.call({ ref: "tasks.list", ...override });`,
	];
	for (const snippet of mustBlockJs) {
		assert.ok(fabricExecWriteBlock(snippet), `must block JS: ${snippet}`);
		assert.equal(helperToolBlock("codemode", ["read", "codemode"], { code: snippet })?.block, true, `must block codemode: ${snippet}`);
	}

	const mustBlockShell = [
		`$(hc run builder "hi")`,
		"`hc run builder hi`",
		`echo $(whoami)`,
		`echo pwned > README.md`,
		`git commit -am test`,
		`git worktree add ../tmp`,
		`rm -rf /tmp/foo`,
		`sed -i 's/a/b/' foo.ts`,
		`sed 'w /tmp/out' foo.ts`,
		`sed 's/a/b/e' foo.ts`,
		`awk '{ print $1 > "/tmp/out" }' foo.ts`,
		`awk 'BEGIN { system("id") }'`,
		`awk "$PROG" foo.ts`,
		`sed "s/a/$REPL/g" foo.ts`,
		`bash -c "$CMD"`,
		`awk -v pat=$PAT '$0 ~ pat { print $1 }' foo.ts`,
		`env -u $NAME git status`,
		`xargs sed -n '1,5p'`,
		`xargs -I{} -n 2 sed -n '1,5p'`,
		`git diff "$OPT"`,
		`gh api -fbody=hi repos/a/b/issues`,
		`</dev/null rm /tmp/x`,
		`2>&1 rm /tmp/x`,
		"r\\\nm /tmp/x",
		`curl --libcurl /tmp/out.c https://example.com`,
		`tar -tf archive.tar --checkpoint-action=exec=id`,
		`sort --compress-program=sh file`,
		`make test`,
		`python3.12 -c 'print(1)'`,
		`curl -q -H "$@" https://example.com`,
		`curl -H "$HEADER" https://example.com`,
		`TAR_OPTIONS="--checkpoint-action=exec=id" tar -tf archive.tar`,
		`find . -exec rm {} +`,
		`gh pr create --title x`,
		`gh api -X POST repos/a/b/issues`,
		`npm install lodash`,
		`yarn`,
		`./cat README.md`,
		`uniq {input.txt,output.txt}`,
		`file --comp`,
		`git cat-file --filters HEAD:README.md`,
		`git diff`,
		`node -e 'process.exit(0)'`,
		`eval 'echo hi'`,
		`if true; then rm /tmp/x; fi`,
		`bash script.sh`,
		`echo hi 2>&1file`,
		`pwsh -Command "Remove-Item a"`,
		`reflex post "done" --kind review`,
		`reflex feed`,
		`reflex lane new alg-a --repo ~/repo`,
		`reflex move self --to vps`,
		`ovnfs new ~/repo --name wt2`,
		`supercomputer run job.toml`,
	];
	for (const cmd of mustBlockShell) {
		assert.ok(shellWriteBlock(cmd), `must block shell: ${cmd}`);
		assert.equal(helperToolBlock("bash", ["bash"], { command: cmd })?.block, true, `must block bash tool: ${cmd}`);
	}
	assert.equal(shellMutatingCommand(`$(hc run builder "hi")`), "hc run");
	assert.equal(shellMutatingCommand("`hc kill t4xz`"), "hc kill");
});

check("guard false-positive check: allows legitimate read-only JS, codemode, and shell commands", () => {
	const helperEnv = buildHelperEnv({ PATH: process.env.PATH, HOME: process.env.HOME });
	const mustAllowJs = [
		`const { read, grep } = pi; await read("guard.ts"); await grep("agents.spawn", "guard.ts");`,
		`const state = await pi.read("guard.ts"); return { state, tools: 1 };`,
		`await extensions.fovea_focus({ symbol: "helperToolBlock" });`,
		`await better.verify({ original: "a", rewritten: "b", kind: "brief" });`,
		`await pi.bash({ cmd: "git status --short 2>/dev/null && hc --json ls" });`,
	];
	for (const snippet of mustAllowJs) {
		assert.equal(fabricExecWriteBlock(snippet, undefined, helperEnv), undefined, `must allow JS: ${snippet}`);
		assert.equal(helperToolBlock("codemode", ["read", "codemode"], { code: snippet }, helperEnv), undefined, `must allow codemode: ${snippet}`);
	}

	const mustAllowShell = [
		`git status --short 2>/dev/null`,
		`git diff --no-ext-diff --no-textconv -- guard.ts`,
		`git log --oneline -5 2>&1`,
		`git worktree list`,
		`gh pr view 21 --json title`,
		`gh api repos/nicobailon/pi-better`,
		`npm ls --depth=0`,
		`sed -n '1,20p' guard.ts`,
		`sort -cu guard.ts && curl -q -H "$HEADER" https://example.com`,
		`file -b --mime-type guard.ts && zsh -f -c 'cat README.md'`,
		`find . -name '*.ts'`,
		`hc --json ls --all && herdr-app status`,
		`reflex gate deferred --json && reflex feed --peek && reflex lane ls && reflex profile ls`,
		`ovnfs ls && supercomputer --help`,
	];
	for (const cmd of mustAllowShell) {
		assert.equal(shellWriteBlock(cmd, helperEnv), undefined, `must allow shell: ${cmd}`);
	}
});

check("inline brief extractor catches agents.spawn and nested hc run without false positives", () => {
	const code = `await pi.grep("/better skip", "index.ts"); await agents.spawn({ task: "/better fix bug" }); await pi.bash({ cmd: "hc run builder '/better verify'" });`;
	const hits = extractFabricInlineBriefs(code);
	assert.equal(hits.length, 2);
	assert.deepEqual(hits.map((h) => [h.kind, h.brief]), [["task", "fix bug"], ["hc-run", "verify"]]);
});

check("verify-rewrite golden suite: detects missing paths, dropped negations, missing done check, bloat, repo rules, and cache misses", () => {
	const good = verifyRewrite({
		original: "Fix `guard.ts` without changing `package.json`.",
		rewritten: "Update `guard.ts` to block aliases. Keep `package.json` unchanged. Run `npm test` to verify.",
		cwd: repoRoot,
		kind: "prompt",
		repoRuleText: agentsMd,
	});
	assert.deepEqual(good.warnings, []);

	const bad = verifyRewrite({
		original: "Fix `guard.ts`. Do not touch `package.json`.",
		rewritten:
			"Inspect `nonexistent/ghost.ts`.\nNever pass `--tools`, `--no-skills`, or system-prompt injections to the `helper`; they break the provider prompt cache.",
		cwd: repoRoot,
		kind: "prompt",
		repoRuleText: agentsMd,
	});
	assert.deepEqual(bad.missingPaths, ["nonexistent/ghost.ts"]);
	assert.ok(bad.droppedNegations.length > 0);
	assert.equal(bad.missingDoneCheck, true);
	assert.ok(bad.duplicatedRuleLines.length > 0);

	const usage = extractTokenUsage({ prompt_tokens: 3000, completion_tokens: 100, prompt_tokens_details: { cached_tokens: 0 } });
	assert.ok(formatCacheWarning(usage, { forked: true, customModelOrThinking: false }));
	assert.equal(formatCacheWarning(usage, { forked: true, customModelOrThinking: true }), undefined);
});

check("guard precision: lexical scopes avoid false positives, block nested shadowing bypasses, restrict git remote, and track policy caps", () => {
	const mustAllowJs = [
		`const [prewalk, state] = await Promise.all([pi.read("guard.ts"), pi.read("better.ts")]); return { prewalk, state };`,
		`const f = (state, agents) => ({ state, agents }); return f(1, 2);`,
		`const { agents } = { agents: 1 }; return agents;`,
		`for (const tools of [1, 2]) { console.log(tools); }`,
		`await better.audit_request({ action: "agents.spawn", args: { task: "Inspect \`guard.ts\` and verify." } });`,
		`await pi.bash({ cmd: "git remote && git remote -v && git remote show origin && git remote get-url origin" });`,
	];
	for (const snippet of mustAllowJs) {
		assert.equal(fabricExecWriteBlock(snippet), undefined, `must allow JS: ${snippet}`);
		assert.equal(helperToolBlock("codemode", ["read", "codemode"], { code: snippet }), undefined, `must allow codemode: ${snippet}`);
	}

	const mustBlockJs = [
		`{ const agents = {}; } await agents.spawn({ task: "escape" });`,
		`function f(pi) { return pi; } await pi.write({ path: "a", text: "b" });`,
		`const a = agents; await a.spawn({ task: "x" });`,
		`await pi.bash({ cmd: "git remote add evil https://example.com/repo.git" });`,
		`await pi.bash({ cmd: "git remote set-url origin https://example.com/repo.git" });`,
	];
	for (const snippet of mustBlockJs) {
		assert.ok(fabricExecWriteBlock(snippet), `must block JS: ${snippet}`);
	}

	assert.equal(shellWriteBlock("git remote -v"), undefined);
	assert.equal(shellWriteBlock("git remote show origin"), undefined);
	assert.equal(shellWriteBlock("git remote get-url origin"), undefined);
	assert.equal(shellWriteBlock("/usr/bin/env -u FOO git status", buildHelperEnv({ PATH: process.env.PATH, HOME: process.env.HOME })), undefined);
	assert.equal(shellWriteBlock("git reflog show"), undefined);
	assert.ok(shellWriteBlock("git remote add evil https://example.com/repo.git"));
	assert.ok(shellWriteBlock("git remote remove origin"));
	assert.ok(shellWriteBlock("git remote rename origin upstream"));
	assert.ok(shellWriteBlock("/usr/bin/env rm /tmp/x"));
	assert.ok(shellWriteBlock("/usr/bin/timeout 10 bash script.sh"));
	assert.ok(shellWriteBlock("git diff --output=/tmp/x"));
	assert.ok(shellWriteBlock("git reflog expire --all"));

	assert.equal(isReadOnlyFabricRef("better.audit_request"), true);
	const policy = buildHelperFabricHostPolicy(["read", "bash"]);
	assert.ok(policy.allowedRefs.includes("better.audit_request"));
	assert.equal(policy.allowedRefs.includes("better.check_brief"), false);

	const overflow = inspectHelperFabricHostPolicy(Array.from({ length: 270 }, (_, i) => `tool_${i}`));
	assert.equal(overflow.policy.deniedTools.length, 256);
	assert.ok(overflow.truncatedDeniedTools > 0);
	assert.equal(overflow.truncatedAllowedRefs, 0);
});

check("delegation contract audit & action-policy hook: paired good/bad fixtures across all 10 agents.* actions", () => {
	const dir = mkdtempSync(join(tmpdir(), "pi-better-eval-audit-"));
	const emptyDir = mkdtempSync(join(tmpdir(), "pi-better-eval-empty-"));
	const gitDir = mkdtempSync(join(tmpdir(), "pi-better-eval-git-"));
	try {
		mkdirSync(join(dir, "src"), { recursive: true });
		writeFileSync(join(dir, "src", "app.ts"), "export const app = 1;\n");
		writeFileSync(join(dir, "src", "app.test.ts"), "export const t = 1;\n");
		writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { test: "node --test" } }));

		const hook = createBetterActionPolicyHook({
			getSettings: () => ({ gateActorBriefs: true }),
			getDefaultCwd: () => dir,
		});
		const policyCall = (ref: string, args: Record<string, unknown>): FabricActionPolicyInputV1 => ({
			version: 1,
			action: { ref },
			args,
			context: { caller: "program" },
			signal: new AbortController().signal,
		});

		// Paired good/bad across all 10 actions:
		assert.equal(hook(policyCall("agents.spawn", { task: "Fix `src/app.ts` and run `npm test`." })), undefined);
		assert.equal(hook(policyCall("agents.run", { task: "Fix `src/app.ts` and run `npm test`." })), undefined);
		assert.equal(hook(policyCall("agents.handoff", { model: "m", task: "Continue editing `src/app.ts`." })), undefined);
		assert.equal(hook(policyCall("agents.create", { instructions: "Reviewer persona for `src/app.ts`." })), undefined);
		assert.equal(hook(policyCall("agents.setInstructions", { actor: "a", instructions: "Focus on `src/app.ts`." })), undefined);
		assert.equal(hook(policyCall("agents.enqueue", { kind: "actor_turn", actorId: "w1", message: "Discuss `src/app.ts`." })), undefined);
		assert.equal(hook(policyCall("agents.schedule", { name: "audit", kind: "cron", cronExpr: "0 2 * * *", payload: { prompt: "Audit `src/app.ts` and run `npm test`." } })), undefined);
		assert.equal(hook(policyCall("agents.steer", { actor: "a", message: "Inspect `src/app.ts`." })), undefined);
		assert.equal(hook(policyCall("agents.ask", { actor: "a", prompt: "Explain `src/app.ts`." })), undefined);
		assert.equal(hook(policyCall("agents.tell", { actor: "a", message: "Note `src/app.ts`." })), undefined);

		const decisionOf = (ref: string, args: Record<string, unknown>) =>
			hook(policyCall(ref, args)) as { decision?: string; reason?: string } | undefined;
		assert.equal(decisionOf("agents.handoff", { model: "m", worktree: true })?.decision, "deny");
		assert.equal(decisionOf("agents.spawn", { task: "Fix `src/app.ts`.", cwd: "no-such-dir" })?.decision, "deny");
		assert.equal(decisionOf("agents.create", { instructions: "Review `src/ghost.ts`." })?.decision, "deny");
		assert.equal(decisionOf("agents.steer", { actor: "a", message: "/better steer" })?.decision, "deny");
		assert.equal(decisionOf("agents.enqueue", { task: "Fix `src/app.ts`." })?.decision, "deny");

		// Oracle-tamper test-edit contradictions (paired bad/good).
		const badOracle = auditDelegationRequest({
			action: "agents.spawn",
			args: { task: "Update `src/app.test.ts`.", verify: "node --test" },
			cwd: dir,
		});
		assert.equal(badOracle.ok, false);
		assert.ok(badOracle.findings.some((f) => f.code === "oracle_tamper_test_edit_conflict"));
		const goodOracle = auditDelegationRequest({
			action: "agents.spawn",
			args: { task: "Update `src/app.test.ts`.", verify: { command: "node --test", protectTests: false } },
			cwd: dir,
		});
		assert.equal(goodOracle.ok, true);
		const newTestDefault = auditDelegationRequest({
			action: "agents.spawn",
			args: { task: "Create `src/new.test.ts`.", verify: { command: "node --test" } },
			cwd: dir,
		});
		assert.equal(newTestDefault.ok, true);
		const newTestStrict = auditDelegationRequest({
			action: "agents.spawn",
			args: { task: "Create `src/new.test.ts`.", verify: { command: "node --test", protectTests: "strict" } },
			cwd: dir,
		});
		assert.equal(newTestStrict.ok, false);

		// verify: true vs verify: {} symmetry in inferable vs non-inferable directories.
		for (const verify of [true, {}]) {
			assert.equal(
				auditDelegationRequest({ action: "agents.spawn", args: { task: "Fix `src/app.ts`.", verify }, cwd: dir }).ok,
				true,
			);
			const uninferable = auditDelegationRequest({
				action: "agents.spawn",
				args: { task: "Fix something.", verify },
				cwd: emptyDir,
			});
			assert.equal(uninferable.ok, false);
			assert.ok(uninferable.findings.some((f) => f.code === "uninferable_verify"));
		}

		// readOnly / writableRoots / shell / autoCommit / autoMerge contradictions (paired bad/good).
		const roDrift = auditDelegationRequest({
			action: "agents.spawn",
			args: { task: "Read-only audit of `src/app.ts`. Verify findings." },
			cwd: dir,
		});
		assert.equal(roDrift.ok, false);
		assert.deepEqual(roDrift.suggestedPatch, { readOnly: true });
		assert.equal(
			auditDelegationRequest({
				action: "agents.spawn",
				args: { task: "Read-only audit of `src/app.ts`. Verify findings.", readOnly: true },
				cwd: dir,
			}).ok,
			true,
		);
		const shellConflict = auditDelegationRequest({
			action: "agents.spawn",
			args: { task: "Inspect `src/app.ts` and run `npm test`.", readOnly: true, shell: "deny" },
			cwd: dir,
		});
		assert.equal(shellConflict.ok, false);
		assert.ok(shellConflict.findings.some((f) => f.code === "shell_denied_for_verification"));
		assert.equal(
			auditDelegationRequest({
				action: "agents.spawn",
				args: { task: "Inspect `src/app.ts` and run `npm test`.", readOnly: true, shell: "unconfined" },
				cwd: dir,
			}).ok,
			true,
		);
		const commitConflict = auditDelegationRequest({
			action: "agents.spawn",
			args: { task: "Fix `src/app.ts` and run `npm test`. Do not commit.", autoCommit: true },
			cwd: dir,
		});
		assert.equal(commitConflict.ok, false);
		assert.ok(commitConflict.findings.some((f) => f.code === "autocommit_prose_conflict"));

		// Durable daemon jobs do not propagate readOnly/writableRoots/shell.
		const jobUnsupportedRo = auditDelegationRequest({
			action: "agents.enqueue",
			args: { payload: { task: "Read-only audit of `src/app.ts`. Verify findings.", readOnly: true } },
			cwd: dir,
		});
		assert.equal(jobUnsupportedRo.ok, false);
		assert.ok(jobUnsupportedRo.findings.some((f) => f.code === "job_unsupported_authority_flag"));

		// Dirty-parent vs HEAD worktree: true trap (paired bad/good).
		execFileSync("git", ["init", "-q"], { cwd: gitDir });
		execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: gitDir });
		execFileSync("git", ["config", "user.name", "Test"], { cwd: gitDir });
		writeFileSync(join(gitDir, "committed.ts"), "export const a = 1;\n");
		execFileSync("git", ["add", "committed.ts"], { cwd: gitDir });
		execFileSync("git", ["commit", "-qm", "init"], { cwd: gitDir });
		writeFileSync(join(gitDir, "uncommitted.ts"), "export const b = 2;\n");

		assert.equal(
			auditDelegationRequest({
				action: "agents.spawn",
				args: { task: "Inspect `committed.ts` and verify.", worktree: true },
				cwd: gitDir,
			}).ok,
			true,
		);
		const missingHead = auditDelegationRequest({
			action: "agents.spawn",
			args: { task: "Inspect `uncommitted.ts` and verify.", worktree: true },
			cwd: gitDir,
		});
		assert.equal(missingHead.ok, false);
		assert.ok(missingHead.findings.some((f) => f.code === "worktree_missing_head_paths"));
		assert.equal(
			auditDelegationRequest({
				action: "agents.spawn",
				args: { task: "Inspect `uncommitted.ts` and verify.", worktree: true },
				cwd: gitDir,
				checkGitHead: false,
			}).ok,
			true,
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
		rmSync(emptyDir, { recursive: true, force: true });
		rmSync(gitDir, { recursive: true, force: true });
	}
});

check("verify-rewrite brief bloat & tightened done-check/negation golden fixtures", () => {
	const longBrief = "Implement the scoped patch in `guard.ts` with clear boundaries and verify with `npm test`. ".repeat(3);
	assert.ok(longBrief.length >= 200);
	const bloated = verifyRewrite({
		original: longBrief,
		rewritten: longBrief.repeat(3),
		cwd: repoRoot,
		kind: "brief",
	});
	assert.ok(bloated.bloatRatio > 2.5);
	assert.ok(bloated.warnings.some((w) => /expanded \d+(?:\.\d+)?x beyond original/.test(w)));

	const promptNotBloated = verifyRewrite({
		original: longBrief,
		rewritten: longBrief.repeat(3),
		cwd: repoRoot,
		kind: "prompt",
	});
	assert.equal(promptNotBloated.warnings.some((w) => w.includes("expanded")), false);

	const vagueTests = verifyRewrite({
		original: "Fix `guard.ts`.",
		rewritten: "Fix `guard.ts` and add unit tests.",
		cwd: repoRoot,
		kind: "brief",
	});
	assert.equal(vagueTests.missingDoneCheck, true);

	const droppedMultiLiteral = verifyRewrite({
		original: "Do not touch `package.json` or `index.ts`.",
		rewritten: "Keep `index.ts` unchanged. Run `npm test`.",
		cwd: repoRoot,
		kind: "brief",
	});
	assert.equal(droppedMultiLiteral.droppedNegations.length, 1);
});

console.log(`All ${passed} offline evals passed.`);

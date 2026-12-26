import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { extractTokenUsage, formatCacheWarning, verifyRewrite } from "./verify-rewrite.ts";

function withTempDir(fn: (dir: string) => void): void {
	const dir = mkdtempSync(join(tmpdir(), "verify-rewrite-"));
	try {
		fn(dir);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

test("verifyRewrite flags missing repo paths but ignores existing, created, URL, glob, and command citations", () => {
	withTempDir((dir) => {
		mkdirSync(join(dir, "src"), { recursive: true });
		mkdirSync(join(dir, "docs"), { recursive: true });
		writeFileSync(join(dir, "src/exists.ts"), "export {};\n");
		writeFileSync(join(dir, "docs/how-it-works.md"), "# How it works\n");

		const result = verifyRewrite({
			original: "Check src/exists.ts and make the plan concrete.",
			rewritten: [
				"Read `src/exists.ts`, `src/exists.ts:12`, and `./docs/how-it-works.md#section`.",
				"Also inspect `src/missing.ts`, `docs/ghost.md#part`, and `src/auth.ts:42:7`.",
				"Create `src/new.ts` and add `src/another-new.ts`.",
				"Do not flag `https://example.com/missing.ts`, `src/*.ts`, `${ROOT}/x.ts`, `/tmp/fixed.ts`, `~/home.ts`, `npm test`, or `src/missing.ts:3` twice.",
				"Run `npm run typecheck` before finishing.",
			].join("\n"),
			cwd: dir,
			kind: "prompt",
		});

		assert.deepEqual(result.missingPaths, ["docs/ghost.md", "src/auth.ts", "src/missing.ts"]);
		assert.ok(result.warnings.some((warning) => warning.includes("Unverified paths not found on disk: docs/ghost.md, src/auth.ts, src/missing.ts")));
	});
});

test("verifyRewrite catches dropped negative constraints and accepts natural paraphrases that preserve them", () => {
	const original = "Do not touch main. Never add dependencies. Without refactoring index.ts. Never push to origin.";
	const omitted = verifyRewrite({
		original,
		rewritten: "Rewrite the prompt in a clearer way, then run `npm run verify`.",
		cwd: process.cwd(),
		kind: "prompt",
	});
	assert.equal(omitted.droppedNegations.length, 4);
	assert.ok(omitted.droppedNegations.some((clause) => clause.includes("touch main")));
	assert.ok(omitted.droppedNegations.some((clause) => clause.includes("add dependencies")));
	assert.ok(omitted.droppedNegations.some((clause) => clause.includes("refactoring index.ts")));
	assert.ok(omitted.droppedNegations.some((clause) => clause.includes("push")));
	assert.ok(omitted.warnings.some((warning) => warning.startsWith("Possible dropped negative constraint(s):")));

	const preserved = verifyRewrite({
		original,
		rewritten: "Don't touch `main`. Avoid adding new dependencies. Keep `index.ts` unchanged. Do not push to origin. Then run `npm run verify`.",
		cwd: process.cwd(),
		kind: "prompt",
	});
	assert.deepEqual(preserved.droppedNegations, []);

	// An unrelated negative sentence mentioning a generic verb ("changing") must not mask a dropped target ("package.json").
	const unrelatedNegative = verifyRewrite({
		original: "Fix `guard.ts`. Do not touch `package.json`.",
		rewritten: "Update `guard.ts`. Never pass extra flags; changing them breaks the cache. Run `npm test`.",
		cwd: process.cwd(),
		kind: "prompt",
	});
	assert.equal(unrelatedNegative.droppedNegations.length, 1);

	// Multi-target literal and phrase constraints must not pass when only one target or word survives.
	const droppedSecondPath = verifyRewrite({
		original: "Do not touch `package.json` or `index.ts`.",
		rewritten: "Keep `index.ts` unchanged. Run `npm test`.",
		cwd: process.cwd(),
		kind: "brief",
	});
	assert.equal(droppedSecondPath.droppedNegations.length, 1);

	const keptBothSplit = verifyRewrite({
		original: "Do not touch `package.json` or `index.ts`.",
		rewritten: "Keep `index.ts` unchanged. Never edit `package.json`. Run `npm test`.",
		cwd: process.cwd(),
		kind: "brief",
	});
	assert.deepEqual(keptBothSplit.droppedNegations, []);

	const driftedPhrase = verifyRewrite({
		original: "Do not break the prompt cache prefix.",
		rewritten: "Do not break the prompt wording. Run `npm test`.",
		cwd: process.cwd(),
		kind: "prompt",
	});
	assert.equal(driftedPhrase.droppedNegations.length, 1);

	const preservedPhrase = verifyRewrite({
		original: "Do not break the prompt cache prefix.",
		rewritten: "Never break the prompt cache. Run `npm test`.",
		cwd: process.cwd(),
		kind: "prompt",
	});
	assert.deepEqual(preservedPhrase.droppedNegations, []);
});

test("verifyRewrite detects a missing done check and accepts command or acceptance phrasing", () => {
	const missing = verifyRewrite({
		original: "Make the prompt better.",
		rewritten: "Plan the change carefully and make it clear.",
		cwd: process.cwd(),
		kind: "brief",
	});
	assert.equal(missing.missingDoneCheck, true);
	assert.ok(missing.warnings.includes("No explicit verification or done-check found in rewrite"));

	// Passing flags/args ("pass --tools") must not falsely satisfy a missing done check.
	const passFlag = verifyRewrite({
		original: "Fix flags.",
		rewritten: "Never pass extra flags to the helper process.",
		cwd: process.cwd(),
		kind: "prompt",
	});
	assert.equal(passFlag.missingDoneCheck, true);

	const command = verifyRewrite({
		original: "Make the prompt better.",
		rewritten: "Run `node --test verify-rewrite.test.ts` before finishing.",
		cwd: process.cwd(),
		kind: "prompt",
	});
	assert.equal(command.missingDoneCheck, false);

	const phrasing = verifyRewrite({
		original: "Make the prompt better.",
		rewritten: "Done when the rendered output matches the expected output.",
		cwd: process.cwd(),
		kind: "brief",
	});
	assert.equal(phrasing.missingDoneCheck, false);
	assert.equal(phrasing.warnings.some((warning) => warning.includes("done-check")), false);

	// Bare mentions of "test"/"tests" without running or passing them do not prove a done check.
	for (const vague of ["Fix the broken test in guard.ts.", "Update guard.ts and add unit tests."]) {
		const res = verifyRewrite({ original: vague, rewritten: vague, cwd: process.cwd(), kind: "brief" });
		assert.equal(res.missingDoneCheck, true, `expected missingDoneCheck for: ${vague}`);
	}
	for (const concrete of ["Fix guard.ts and run the unit tests.", "Fix guard.ts until all tests pass."]) {
		const res = verifyRewrite({ original: concrete, rewritten: concrete, cwd: process.cwd(), kind: "brief" });
		assert.equal(res.missingDoneCheck, false, `expected done check satisfied for: ${concrete}`);
	}
});

test("verifyRewrite warns on bloated briefs only above the ratio and length thresholds", () => {
	const longBrief = "Implement the requested change carefully with clear constraints and tests. ".repeat(5);
	const bloated = verifyRewrite({
		original: longBrief,
		rewritten: longBrief.repeat(3),
		cwd: process.cwd(),
		kind: "brief",
	});
	assert.ok(bloated.bloatRatio > 2.5);
	assert.ok(bloated.warnings.some((warning) => /expanded \d+(?:\.\d+)?x beyond original/.test(warning)));

	const prompt = verifyRewrite({
		original: longBrief,
		rewritten: longBrief.repeat(3),
		cwd: process.cwd(),
		kind: "prompt",
	});
	assert.equal(prompt.bloatRatio, bloated.bloatRatio);
	assert.equal(prompt.warnings.some((warning) => warning.includes("expanded")), false);

	const shortBrief = verifyRewrite({
		original: "Fix the bug in src/a.ts.",
		rewritten: "Fix the bug in src/a.ts, check the logs, trace the call path, add a regression test, and run \`npm test\` after reviewing the diff carefully.",
		cwd: process.cwd(),
		kind: "brief",
	});
	assert.ok(shortBrief.bloatRatio > 2.5);
	assert.equal(shortBrief.warnings.some((warning) => warning.includes("expanded")), false);
});

test("verifyRewrite detects rule lines copied from repository instructions", () => {
	const rule = "Always keep the prompt prefix byte-identical across every helper request.";
	const shortRule = "Use tabs.";
	const repoRuleText = [
		"# Rules",
		"",
		`- ${rule}`,
		`- ${shortRule}`,
		"1. Never pass extra system prompt flags to the helper process.",
		"| Rule | Meaning |",
		"| --- | --- |",
		"| Always keep the prompt prefix byte-identical across every helper request. | cache |",
		"```",
		"Inside a code fence this line is ignored even though it is quite long.",
		"```",
	].join("\n");

	const copied = verifyRewrite({
		original: "Rewrite the prompt.",
		rewritten: `Keep this rule: ${rule} Run \`npm test\` to verify.`,
		cwd: process.cwd(),
		kind: "prompt",
		repoRuleText,
	});
	assert.deepEqual(copied.duplicatedRuleLines, [rule]);
	assert.ok(copied.warnings.includes("Rewrite repeats 1 rule line(s) already in repository instructions"));

	const clean = verifyRewrite({
		original: "Rewrite the prompt.",
		rewritten: "Use the current repository constraints and run `npm test`.",
		cwd: process.cwd(),
		kind: "prompt",
		repoRuleText,
	});
	assert.deepEqual(clean.duplicatedRuleLines, []);
});

test("extractTokenUsage reads Pi, Anthropic, and OpenAI usage shapes", () => {
	assert.deepEqual(extractTokenUsage({ input: 1000, output: 200, cacheRead: 3000, cacheWrite: 500, totalTokens: 4700 }), {
		input: 1000,
		output: 200,
		cacheRead: 3000,
		cacheWrite: 500,
		totalInput: 4500,
		cacheHitRatio: 0.667,
	});
	assert.deepEqual(extractTokenUsage({ input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 900, cache_creation_input_tokens: 0 }), {
		input: 100,
		output: 50,
		cacheRead: 900,
		cacheWrite: 0,
		totalInput: 1000,
		cacheHitRatio: 0.9,
	});
	assert.deepEqual(extractTokenUsage({ prompt_tokens: 1200, completion_tokens: 300, total_tokens: 1500 }), {
		input: 1200,
		output: 300,
		cacheRead: 0,
		cacheWrite: 0,
		totalInput: 1200,
		cacheHitRatio: 0,
	});
	assert.deepEqual(extractTokenUsage({ prompt_tokens: 900, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 750 } }), {
		input: 900,
		output: 50,
		cacheRead: 750,
		cacheWrite: 0,
		totalInput: 1650,
		cacheHitRatio: 0.455,
	});
	assert.equal(extractTokenUsage(null), undefined);
	assert.equal(extractTokenUsage("usage"), undefined);
	assert.equal(extractTokenUsage([]), undefined);
	assert.equal(extractTokenUsage({}), undefined);
	assert.equal(extractTokenUsage({ input: -1, output: "5", cacheRead: Number.NaN }), undefined);
	assert.deepEqual(extractTokenUsage({ input: -1, output: 5 }), {
		input: 0,
		output: 5,
		cacheRead: 0,
		cacheWrite: 0,
		totalInput: 0,
		cacheHitRatio: 0,
	});
});

test("formatCacheWarning warns only for a forked default-model helper that misses the cache", () => {
	const missed = { input: 4200, output: 100, cacheRead: 0, cacheWrite: 0, totalInput: 4200, cacheHitRatio: 0 };
	assert.equal(
		formatCacheWarning(missed, { forked: true, customModelOrThinking: false }),
		"Helper missed the prompt cache (0 cached of 4200 input tokens); check launch flags or extensions.",
	);
	assert.match(formatCacheWarning({ ...missed, totalInput: 2000 }, { forked: true, customModelOrThinking: false }) ?? "", /0 cached of 2000/);
	assert.equal(formatCacheWarning({ ...missed, totalInput: 1999 }, { forked: true, customModelOrThinking: false }), undefined);
	assert.equal(formatCacheWarning({ ...missed, cacheRead: 10 }, { forked: true, customModelOrThinking: false }), undefined);
	assert.equal(formatCacheWarning(missed, { forked: false, customModelOrThinking: false }), undefined);
	assert.equal(formatCacheWarning(missed, { forked: true, customModelOrThinking: true }), undefined);
	assert.equal(formatCacheWarning(undefined, { forked: true, customModelOrThinking: false }), undefined);
});

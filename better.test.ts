import assert from "node:assert/strict";
import { test } from "node:test";
import {
	buildBriefTask,
	buildHelperTask,
	extractHcRunBrief,
	fabricExecWriteBlock,
	helperExitError,
	helperModelArgs,
	helperToolBlock,
	parseMarkedPrompt,
	replaceHcRunBrief,
	shellMutatingCommand,
} from "./better.ts";

test("buildHelperTask names the given prompt, or the current task when none is given", () => {
	const given = buildHelperTask("METHOD", "make hover nicer");
	assert.ok(given.startsWith("METHOD"));
	assert.match(given, /## Prompt to deepen\n\nmake hover nicer/);

	assert.match(buildHelperTask("METHOD", ""), /deepen the task in progress/);
});

test("buildBriefTask formats a subagent brief check with 3 questions", () => {
	const task = buildBriefTask("CHECK", "fix src/a.ts");
	assert.ok(task.startsWith("CHECK"));
	assert.match(task, /## Brief to check\n\nfix src\/a\.ts/);
	assert.match(task, /answers \(1\) to \(3\)/);
});

test("a task's reply gives back the prompt in its last marked block", () => {
	assert.match(buildHelperTask("METHOD", "say hi"), /<improved-prompt>\n[\s\S]*\n<\/improved-prompt>/);
	const reply = "(1) I'll end with <improved-prompt>x</improved-prompt>.\n\n<improved-prompt>\nReply with exactly hi.\n</improved-prompt>\n";
	assert.equal(parseMarkedPrompt(reply), "Reply with exactly hi.");
	const mentionsTag = "<improved-prompt>\nKeep the reply when there's no `<improved-prompt>` block.\n</improved-prompt>";
	assert.equal(parseMarkedPrompt(mentionsTag), "Keep the reply when there's no `<improved-prompt>` block.");
	assert.throws(() => parseMarkedPrompt("(1) Read the code. No block."), /no <improved-prompt>/);
	assert.throws(() => parseMarkedPrompt("<improved-prompt>\n \n</improved-prompt>"), /empty/);
});

test("helperExitError names the signal or code, and never ends on a bare colon", () => {
	assert.equal(helperExitError(null, "SIGKILL", ""), "The helper was stopped by SIGKILL without printing an error");
	assert.equal(helperExitError(143, null, "  \n"), "The helper exited with code 143 without printing an error");
	assert.equal(helperExitError(1, null, "a\nb\nc\nError: unknown model\n"), "The helper exited with code 1: b c Error: unknown model");
});

test("the helper runs on the chat's model and thinking level unless settings pin them", () => {
	assert.deepEqual(helperModelArgs(undefined, "pi-claude/claude-opus-5-5", "medium"), ["--model", "pi-claude/claude-opus-5-5", "--thinking", "medium"]);
	assert.deepEqual(helperModelArgs({ model: "anthropic/claude-opus-4-5", thinking: "high" }, "openai/gpt-5", "low"), ["--model", "anthropic/claude-opus-4-5", "--thinking", "high"]);
	assert.deepEqual(helperModelArgs({ thinking: "high" }, "openai/gpt-5", "low"), ["--model", "openai/gpt-5", "--thinking", "high"]);
	assert.deepEqual(helperModelArgs(undefined, "openai/gpt-5", undefined), ["--model", "openai/gpt-5"]);
	assert.throws(() => helperModelArgs(undefined, undefined, undefined), /pick one with \/model/);
	assert.throws(() => helperModelArgs({ model: 5 }, "openai/gpt-5", "low"), /"better.model" in settings.json must be a string/);
	assert.throws(() => helperModelArgs("opus", "openai/gpt-5", "low"), /"better" in settings.json must be an object/);
	assert.throws(() => helperModelArgs(["x/y"], "openai/gpt-5", "low"), /"better" in settings.json must be an object/);
	assert.throws(() => helperModelArgs({ thinking: "hihg" }, "openai/gpt-5", "low"), /"better.thinking" in settings.json must be one of off, minimal/);
});

test("the helper may only call read-only tools, including fabric_exec, fovea, contour and web search", () => {
	for (const tool of [
		"read",
		"grep",
		"find",
		"ls",
		"bash",
		"powershell",
		"fabric_exec",
		"fovea_sketch",
		"fovea_focus",
		"fovea_dwell",
		"fovea_impact",
		"contour_review",
		"web_search",
		"web_fetch",
		"openai_websearch",
	]) {
		assert.equal(helperToolBlock(tool, ["read", "bash", "fabric_exec"]), undefined);
	}
	assert.match(helperToolBlock("edit", ["read", "bash", "edit", "write"])!.reason, /edit is off\. Use read, bash\.$/);
	assert.equal(helperToolBlock("subagent", ["read", "bash"])?.block, true);
});

test("fabric_exec guard allows read-only calls and string mentions, and blocks writes, spawns, and mutating hc commands", () => {
	// Allowed read-only fabric_exec programs (including mentioning blocked names in grep/comments/strings)
	assert.equal(
		fabricExecWriteBlock(`
			// Check where pi.edit and agents.spawn are used
			const a = await pi.read("/home/utopia/.pi/agent/fabric.json");
			const b = await pi.grep("pi.edit", "src");
			const c = await pi.bash({ cmd: "rg 'hc run' agent/ && hc ls --all && herdr-app ls" });
			const d = await extensions.fovea_focus({ symbol: "HerdrCoreTransport" });
			return { a, b, c, d };
		`),
		undefined,
	);

	// Blocked direct mutating Fabric APIs
	assert.match(fabricExecWriteBlock(`await pi.edit({ path: "a.ts", old: "x", new: "y" })`)!, /pi\.edit/);
	assert.match(fabricExecWriteBlock(`await pi.write({ path: "a.ts", text: "hi" })`)!, /pi\.write/);
	assert.match(fabricExecWriteBlock(`await agents.spawn({ name: "w", task: "do x" })`)!, /agents\.spawn/);
	assert.match(fabricExecWriteBlock(`await agents.create({ name: "a", instructions: "hi" })`)!, /agents\.create/);
	assert.match(fabricExecWriteBlock(`await agents.enqueue({ prompt: "hi" })`)!, /agents\.enqueue/);
	assert.match(fabricExecWriteBlock(`await mesh.put({ key: "k", value: 1 })`)!, /mesh\.put/);
	assert.match(fabricExecWriteBlock("const x = `${await pi.write({ path: 'a', text: 'b' })}`;")!, /pi\.write/);

	// Blocked computed tools.call to mutating ref
	assert.match(fabricExecWriteBlock(`await tools.call({ ref: "agents.spawn", args: {} })`)!, /tools\.call\(agents\.spawn\)/);
	assert.equal(fabricExecWriteBlock(`await tools.call({ ref: "tasks.list", args: {} })`), undefined);

	// Blocked mutating hc / herdr-app commands inside pi.bash or payloads
	assert.match(fabricExecWriteBlock(`await pi.bash({ cmd: "timeout 10 hc run --bg investigator 'hi'" })`)!, /hc run/);
	assert.match(fabricExecWriteBlock(`await pi.bash({ cmd: "hc kill t4xz" })`)!, /hc kill/);
	assert.match(fabricExecWriteBlock(`await pi.bash({ cmd: "herdr-app do tab.new --name x" })`)!, /herdr-app do/);
	assert.match(fabricExecWriteBlock(`await pi.bash({ cmd: π.cmd })`, { cmd: "hc send t4xz hi" })!, /hc send/);

	// Wired through helperToolBlock for both fabric_exec and bash
	assert.equal(helperToolBlock("fabric_exec", ["fabric_exec"], { code: `await pi.edit({ path: "x", old: "a", new: "b" })` })?.block, true);
	assert.equal(helperToolBlock("bash", ["bash"], { command: "hc run --bg investigator 'hi'" })?.block, true);
	assert.equal(helperToolBlock("bash", ["bash"], { command: "rg 'hc run' README.md && hc ls --all" }), undefined);
});

test("shellMutatingCommand distinguishes command positions from quoted arguments", () => {
	assert.equal(shellMutatingCommand("hc ls --all && hc get t4xz && hc read --lines 20 t4xz"), undefined);
	assert.equal(shellMutatingCommand("herdr-app ls | jq '.spaces'"), undefined);
	assert.equal(shellMutatingCommand("grep -n 'hc run' agent/AGENTS.md"), undefined);
	assert.equal(shellMutatingCommand("timeout 30 hc run --bg --name w investigator 'hi'"), "hc run");
	assert.equal(shellMutatingCommand("cd /tmp && env FOO=1 hc rm t4z1"), "hc rm");
	assert.equal(shellMutatingCommand("herdr-app do space.new --name x"), "herdr-app do");
});

test("extractHcRunBrief and replaceHcRunBrief handle /better-prefixed hc run briefs safely", () => {
	const cmd = `timeout 30 hc run --bg --name fix-a --cwd /tmp/repo builder "/better fix the add() bug in src/math.ts"`;
	const hit = extractHcRunBrief(cmd);
	assert.ok(hit);
	assert.equal(hit.brief, "fix the add() bug in src/math.ts");
	assert.equal(hit.cwd, "/tmp/repo");
	const replaced = replaceHcRunBrief(cmd, hit, `Fix add() in src/math.ts and run 'bun test'`);
	assert.equal(
		replaced,
		"timeout 30 hc run --bg --name fix-a --cwd /tmp/repo builder 'Fix add() in src/math.ts and run '\\''bun test'\\'''",
	);

	// Unmarked hc run commands are untouched
	assert.equal(extractHcRunBrief(`hc run --bg investigator "check src/math.ts"`), undefined);
	assert.equal(extractHcRunBrief(`rg 'hc run' agent/AGENTS.md`), undefined);
});

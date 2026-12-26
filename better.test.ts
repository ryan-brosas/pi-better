import assert from "node:assert/strict";
import { test } from "node:test";
import {
	buildBriefTask,
	buildHelperTask,
	expandPromptCommand,
	extractFabricInlineBriefs,
	extractHcRunBrief,
	replaceFabricInlineBriefs,
	replyProgress,
	fabricExecWriteBlock,
	helperExitError,
	helperModelArgs,
	helperToolBlock,
	isReadOnlyFabricRef,
	parseBetterMode,
	parseMarkedPrompt,
	parseTemplateArgs,
	parseTemplateFrontmatter,
	replaceHcRunBrief,
	shellMutatingCommand,
	shouldGateActorBriefs,
	substituteTemplateArgs,
} from "./better.ts";

test("buildHelperTask names the given prompt, or the current task when none is given", () => {
	const given = buildHelperTask("METHOD", "make hover nicer");
	assert.ok(given.startsWith("METHOD"));
	assert.match(given, /## Prompt to deepen\n\nmake hover nicer/);

	assert.match(buildHelperTask("METHOD", ""), /deepen the task in progress/);
});

test("buildBriefTask formats a delegated brief check with 3 questions", () => {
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
	assert.deepEqual(helperModelArgs({ gateActorBriefs: true }, "openai/gpt-5", "low"), ["--model", "openai/gpt-5", "--thinking", "low"]);
	assert.deepEqual(helperModelArgs({ gateActorBriefs: false, thinking: "high" }, "openai/gpt-5", "low"), ["--model", "openai/gpt-5", "--thinking", "high"]);
	assert.throws(() => helperModelArgs({ gateActorBriefs: "yes" }, "openai/gpt-5", "low"), /"better\.gateActorBriefs" in settings\.json must be a boolean/);

	assert.equal(shouldGateActorBriefs({ gateActorBriefs: true }), true);
	assert.equal(shouldGateActorBriefs({ gateActorBriefs: false }), false);
	assert.equal(shouldGateActorBriefs({ gateActorBriefs: "yes" }), false);
	assert.equal(shouldGateActorBriefs(undefined), false);
	assert.equal(shouldGateActorBriefs(null), false);
	assert.equal(shouldGateActorBriefs([]), false);
});

test("the helper may only call read-only tools, including fabric_exec, fovea, contour and web search", () => {
	for (const tool of [
		"read",
		"grep",
		"find",
		"ls",
		"bash",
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
	assert.equal(helperToolBlock("powershell", ["read", "bash", "powershell"], { command: "Get-ChildItem" })?.block, true);
	assert.equal(helperToolBlock("custom_mutator", ["read", "bash"])?.block, true);
	assert.equal(helperToolBlock("openai_image", ["read", "fabric_exec"])?.block, true);
});

test("isReadOnlyFabricRef default-denies mutating or unknown refs across all 19 Fabric providers and MCP", () => {
	const allowed = [
		"pi.read",
		"pi.grep",
		"pi.find",
		"pi.ls",
		"pi.bash",
		"extensions.fovea_focus",
		"extensions.contour_review",
		"extensions.web_search",
		"extensions.mcp__gdp_wired__prove",
		"agents.list",
		"agents.peers",
		"agents.status",
		"agents.jobs",
		"mesh.get",
		"mesh.list",
		"state.get",
		"state.history",
		"tasks.list",
		"tasks.read",
		"sessions.list",
		"sessions.read",
		"jev.status",
		"jev.models",
		"programs.list",
		"programs.get",
		"schema.status",
		"components.list",
		"components.plan",
		"decisions.list",
		"compact.status",
		"memory.recall",
		"memory.observations",
		"cache.status",
		"thinking.status",
		"native.getAvailableOfType",
		"models.classify",
		"tools.models.getAvailableOfType",
		"prewalk.status",
		"tools.list",
		"tools.providers",
		"mcp.$servers",
		"mcp.$search",
		"mcp.openviking.find",
		"mcp.sourcebot.grep",
		"mcp.sb-direct.get_blame",
		"mcp.context7.query-docs",
		"mcp.exa.web_search_exa",
		"mcp.github.get_file_contents",
	];
	for (const ref of allowed) {
		assert.equal(isReadOnlyFabricRef(ref), true, `expected ${ref} to be allowed`);
	}

	const denied = [
		"pi.edit",
		"pi.write",
		"extensions.openai_image",
		"extensions.codemode",
		"extensions.unknown_ext",
		"agents.spawn",
		"agents.run",
		"agents.create",
		"agents.handoff",
		"agents.merge",
		"agents.tell",
		"agents.steer",
		"agents.enqueue",
		"agents.schedule",
		"agents.setModel",
		"agents.observe",
		"mesh.put",
		"mesh.publish",
		"mesh.grant",
		"mesh.revoke",
		"state.transition",
		"state.goal",
		"tasks.stop",
		"tasks.adopt",
		"tasks.observe",
		"sessions.open",
		"sessions.write",
		"sessions.closeInput",
		"sessions.stop",
		"jev.run",
		"jev.spawn",
		"jev.stop",
		"jev.advise",
		"jev.decide",
		"jev.evaluate",
		"programs.save",
		"programs.run",
		"schema.hypothesize",
		"schema.verify",
		"schema.commit",
		"schema.abort",
		"components.apply",
		"components.reconcile",
		"components.reload",
		"decisions.raise",
		"decisions.answer",
		"compact.fold",
		"compact.request",
		"memory.observe",
		"cache.hold",
		"cache.lease",
		"thinking.set",
		"thinking.reset",
		"native.generateImages",
		"native.store",
		"models.generateImages",
		"tools.models.generateImages",
		"mcp.$call",
		"mcp.$register",
		"mcp.$reload",
		"mcp.github.push_files",
		"mcp.github.create_pull_request",
		"mcp.openviking.write",
		"mcp.openviking.remember",
		"mcp.openviking.invoke_mcp_tool",
		"mcp.sourcebot.create_skill",
		"mcp.sb-direct.update_skill",
		"mcp.unknown_server.anything",
		"unknown.method",
	];
	for (const ref of denied) {
		assert.equal(isReadOnlyFabricRef(ref), false, `expected ${ref} to be denied`);
	}
});

test("fabric_exec guard allows read-only calls, regexes, and string mentions, and default-denies mutating Fabric/MCP/tools.call/hc calls", () => {
	// Allowed read-only fabric_exec program (mentions mutators in comments/grep/strings, uses regex with quotes, calls pi.grep + pi.bash)
	assert.equal(
		fabricExecWriteBlock(`
			// Check where pi.edit, state.transition, and hc run are used
			const re = /['"]hc run['"]/;
			const a = await pi.read("~/.pi/agent/fabric.json");
			const b = await pi.grep("hc run", "src");
			const c = await pi.bash({ cmd: "rg 'hc run' agent/ && hc --json ls --all && hc file read README.md && hc server status && hc machine ls && herdr-app status", timeout: 10 });
			const d = await extensions.fovea_focus({ symbol: "HerdrCoreTransport" });
			const e = await state.get();
			const f = await memory.recall({ query: "pi-better" });
			const g = await mcp.context7["query-docs"]({ libraryId: "/x", query: "y" });
			const h = await tools.call({ args: { limit: 5 }, ref: "tasks.list" });
			const obj = { state: { transition: () => 1 } };
			obj.state.transition();
			return { a, b, c, d, e, f, g, h, ok: re.test(b) };
		`),
		undefined,
	);

	// Blocked direct, bracket, optional-chained, and bound calls across all mutating Fabric & MCP providers
	const blockedSnippets: [string, RegExp][] = [
		[`await pi.edit({ path: "a.ts", old: "x", new: "y" })`, /pi\.edit/],
		[`await pi["write"]({ path: "a.ts", text: "hi" })`, /pi\.write/],
		[`await pi?.write?.({ path: "a.ts", text: "hi" })`, /pi\.write/],
		[`pi.write.bind(pi)({ path: "a.ts", text: "hi" })`, /pi\.write/],
		[`await globalThis.pi.edit({ path: "a.ts", old: "x", new: "y" })`, /pi\.edit/],
		[`const op = "write"; await pi[op]({ path: "a.ts", text: "hi" })`, /dynamic pi/],
		[`await agents.spawn({ name: "w", task: "do x" })`, /agents\.spawn/],
		[`await agents.handoff({ target: "x" })`, /agents\.handoff/],
		[`await mesh.grant({ topic: "x" })`, /mesh\.grant/],
		[`await state.transition({ event: "x" })`, /state\.transition/],
		[`await state.goal({ name: "x" })`, /state\.goal/],
		[`await tasks.stop({ id: "t1" })`, /tasks\.stop/],
		[`await sessions.open({ cmd: "bash" })`, /sessions\.open/],
		[`await sessions.write({ id: "s1", data: "hi" })`, /sessions\.write/],
		[`await jev.run({ code: "1" })`, /jev\.run/],
		[`await jev.spawn({ code: "1" })`, /jev\.spawn/],
		[`await programs.run({ id: "p1" })`, /programs\.run/],
		[`await programs.save({ name: "p1", code: "1" })`, /programs\.save/],
		[`await schema.commit({})`, /schema\.commit/],
		[`await components.apply({})`, /components\.apply/],
		[`await decisions.raise({})`, /decisions\.raise/],
		[`await compact.fold({})`, /compact\.fold/],
		[`await memory.observe({ text: "x" })`, /memory\.observe/],
		[`await cache.hold({})`, /cache\.hold/],
		[`await thinking.set({ level: "high" })`, /thinking\.set/],
		[`await native.generateImages({})`, /native\.generateImages/],
		[`await models.generateImages({})`, /models\.generateImages/],
		[`await tools.models.generateImages({})`, /tools\.models\.generateImages/],
		[`await extensions.openai_image({ prompt: "cat" })`, /extensions\.openai_image/],
		[`await extensions.codemode({ code: "1" })`, /extensions\.codemode/],
		[`await mcp.$call({ server: "github", tool: "push_files" })`, /mcp\.\$call/],
		[`await mcp.github.push_files({})`, /mcp\.github\.push_files/],
		[`await mcp.openviking.write({})`, /mcp\.openviking\.write/],
		[`await mcp["sb-direct"].create_skill({})`, /mcp\.sb-direct\.create_skill/],
		["const x = `${await pi.write({ path: 'a', text: 'b' })}`;", /pi\.write/],
	];
	for (const [code, re] of blockedSnippets) {
		assert.match(fabricExecWriteBlock(code) ?? "", re, `expected block for: ${code}`);
	}

	// tools.call: long args before ref, mutating refs, dynamic refs, and pi.bash shell scanning
	const longPadding = "x".repeat(300);
	assert.match(
		fabricExecWriteBlock(`await tools.call({ args: { note: "${longPadding}" }, ref: "state.transition" })`) ?? "",
		/tools\.call\(state\.transition\)/,
	);
	assert.match(
		fabricExecWriteBlock(`await tools.call({ args: { note: "${longPadding}" }, ref: "mcp.github.push_files" })`) ?? "",
		/tools\.call\(mcp\.github\.push_files\)/,
	);
	assert.match(fabricExecWriteBlock(`const r = "pi.write"; await tools.call({ ref: r, args: {} })`) ?? "", /dynamic ref/);
	assert.match(fabricExecWriteBlock("await tools.call({ ref: `agents.${op}`, args: {} })") ?? "", /dynamic ref/);
	assert.match(fabricExecWriteBlock(`await tools.call(req)`) ?? "", /dynamic ref/);
	assert.match(
		fabricExecWriteBlock(`await tools.call({ ref: "pi.bash", args: { cmd: "hc --json file write /tmp/x" } })`) ?? "",
		/hc file write/,
	);
	assert.equal(
		fabricExecWriteBlock(`await tools.call({ args: { note: "${longPadding}" }, ref: "tasks.list" })`),
		undefined,
	);
	assert.equal(
		fabricExecWriteBlock(`await tools.call({ ref: "pi.bash", args: { cmd: "hc --json ls && herdr-app status" } })`),
		undefined,
	);

	// Blocked mutating hc / herdr-app commands via direct pi.bash, dynamic var, or Unicode π payloads
	assert.match(fabricExecWriteBlock(`await pi.bash({ cmd: "timeout 10 hc --json run --bg investigator 'hi'" })`) ?? "", /hc run/);
	assert.match(fabricExecWriteBlock(`await pi.bash({ cmd: "hc keys t4xz enter" })`) ?? "", /hc keys/);
	assert.match(fabricExecWriteBlock(`await pi.bash({ cmd: "hc --json file write /tmp/x" })`) ?? "", /hc file write/);
	assert.match(fabricExecWriteBlock(`await pi.bash({ cmd: "herdr-app shot /tmp/out.png" })`) ?? "", /herdr-app shot/);
	assert.match(fabricExecWriteBlock(`await pi.bash({ cmd: π.cmd })`, { cmd: "hc send t4xz hi" }) ?? "", /hc send/);
	assert.match(fabricExecWriteBlock(`await pi.bash({ cmd: π["cmd"] })`, { cmd: "hc interrupt t4xz" }) ?? "", /hc interrupt/);

	// Wired through helperToolBlock for both fabric_exec and bash
	assert.equal(helperToolBlock("fabric_exec", ["fabric_exec"], { code: `await state.transition({ event: "x" })` })?.block, true);
	assert.equal(helperToolBlock("bash", ["bash"], { command: "hc --json file write /tmp/x" })?.block, true);
	assert.equal(helperToolBlock("bash", ["bash"], { command: "rg 'hc run' README.md && hc --json ls --all" }), undefined);
});

test("shellMutatingCommand default-denies mutating hc and herdr-app commands and allows read-only ones", () => {
	const allowed = [
		"hc --help",
		"hc -h",
		"hc -V",
		"hc --version",
		"hc --skill",
		"hc --licenses",
		"hc help",
		"hc run --help",
		"hc file --help",
		"hc file write --help",
		"hc ls --all && hc --json get t4xz && hc read --lines 20 t4xz",
		"hc wait t4xz && hc templates && hc events && hc schema",
		"hc file read README.md && hc --json file read src/a.ts",
		"hc server status && hc --json server status",
		"hc machine ls && hc --json machine ls",
		"herdr-app ls | jq '.spaces'",
		"herdr-app status && herdr-app commands && herdr-app check ./mod && herdr-app --help && herdr-app --version && herdr-app --skill",
		"grep -n 'hc run' agent/AGENTS.md",
	];
	for (const cmd of allowed) {
		assert.equal(shellMutatingCommand(cmd), undefined, `expected read-only command allowed: ${cmd}`);
	}

	const blocked: [string, string][] = [
		["hc", "hc"],
		["hc --json", "hc"],
		["timeout 30 hc run --bg --name w investigator 'hi'", "hc run"],
		["hc --json run --bg builder 'hi'", "hc run"],
		["/usr/local/bin/hc run builder 'hi'", "hc run"],
		["hc keys t4xz enter", "hc keys"],
		["hc interrupt t4xz", "hc interrupt"],
		["hc put t4xz /tmp/file", "hc put"],
		["hc keep t4xz", "hc keep"],
		["hc exec 'rm -rf /tmp/x'", "hc exec"],
		["hc attach t4xz", "hc attach"],
		["hc connect", "hc connect"],
		["hc update", "hc update"],
		["hc send t4xz hi", "hc send"],
		["hc kill t4xz", "hc kill"],
		["cd /tmp && env FOO=1 hc rm t4z1", "hc rm"],
		["hc label t4xz a=b", "hc label"],
		["hc file write /tmp/x", "hc file write"],
		["hc --json file write /tmp/x", "hc file write"],
		["hc file edit /tmp/x --old a --new b", "hc file edit"],
		["hc file", "hc file"],
		["hc server start", "hc server start"],
		["hc server stop", "hc server stop"],
		["hc server restart", "hc server restart"],
		["hc machine add vps", "hc machine add"],
		["hc machine login vps", "hc machine login"],
		["hc machine update vps", "hc machine update"],
		["hc machine rename vps prod", "hc machine rename"],
		["hc machine rm vps", "hc machine rm"],
		["herdr-app", "herdr-app"],
		["herdr-app do space.new --name x", "herdr-app do"],
		["herdr-app feedback 'hello'", "herdr-app feedback"],
		["herdr-app shot /tmp/out.png", "herdr-app shot"],
		["sh -c 'hc --json file write /tmp/x'", "hc file write"],
	];
	for (const [cmd, expected] of blocked) {
		assert.equal(shellMutatingCommand(cmd), expected, `expected ${expected} blocked for: ${cmd}`);
	}
});

test("extractHcRunBrief and replaceHcRunBrief handle /better-prefixed hc run briefs with optional global flags", () => {
	const cmd = `timeout 30 hc --json run --bg --name fix-a --cwd=/tmp/repo builder "/better fix the add() bug in src/math.ts"`;
	const hit = extractHcRunBrief(cmd);
	assert.ok(hit);
	assert.equal(hit.brief, "fix the add() bug in src/math.ts");
	assert.equal(hit.cwd, "/tmp/repo");
	assert.equal(hit.remote, false);
	const replaced = replaceHcRunBrief(cmd, hit, `Fix add() in src/math.ts and run 'bun test'`);
	assert.equal(
		replaced,
		"timeout 30 hc --json run --bg --name fix-a --cwd=/tmp/repo builder 'Fix add() in src/math.ts and run '\\''bun test'\\'''",
	);

	// Remote --on spawns (VPS or Reflex lanes) omit remote --cwd so the local helper stays in the local repo.
	const vpsHit = extractHcRunBrief(`hc run --on vps --cwd ~/remote/app --bg builder "/better check auth"`);
	assert.ok(vpsHit);
	assert.equal(vpsHit.remote, true);
	assert.equal(vpsHit.cwd, undefined);
	assert.equal(vpsHit.brief, "check auth");

	const laneHit = extractHcRunBrief(`hc run --on=lane-alg-a --cwd ~/VCS/app-alg-a builder '/better check perf'`);
	assert.ok(laneHit);
	assert.equal(laneHit.remote, true);
	assert.equal(laneHit.cwd, undefined);
	assert.equal(laneHit.brief, "check perf");

	// Unmarked hc run commands are untouched
	assert.equal(extractHcRunBrief(`hc run --bg investigator "check src/math.ts"`), undefined);
	assert.equal(extractHcRunBrief(`rg 'hc run' agent/AGENTS.md`), undefined);
});

test("prompt template frontmatter, quoting, substitution, and command expansion match Pi rules", () => {
	const raw = `---
description: Ship work
better: boomerang
---
Base: \${1:-main} | Rest: \${@:2} | All: \$@`;
	const parsed = parseTemplateFrontmatter(raw);
	assert.equal(parsed.frontmatter.description, "Ship work");
	assert.equal(parsed.frontmatter.better, "boomerang");
	assert.equal(parseBetterMode(parsed.frontmatter.better), "better-boomerang");
	assert.equal(parseBetterMode("background"), "better");
	assert.equal(parseBetterMode("true"), "better");
	assert.equal(parseBetterMode("brief"), "better-brief");
	assert.equal(parseBetterMode("false"), undefined);

	assert.deepEqual(parseTemplateArgs(`"release branch" doesn't "say \\"hi\\""`), ["release branch", "doesn't", 'say "hi"']);
	// Non-recursive substitution: $1 inside arg value must stay literal
	assert.equal(substituteTemplateArgs("A=$1 B=$2 C=${3:-def} S=${@:2:1}", ["$2", "two"]), "A=$2 B=two C=def S=two");

	const cmds = [
		{ name: "zen-ship", source: "prompt", sourceInfo: { path: "/tmp/zen-ship.md" } },
		{ name: "better", source: "extension", sourceInfo: { path: "/tmp/better.ts" } },
	];
	const files: Record<string, string> = { "/tmp/zen-ship.md": raw };
	const hit = expandPromptCommand('/zen-ship develop "fix auth"', cmds, (p) => files[p]);
	assert.deepEqual(hit, {
		templateName: "zen-ship",
		expanded: "Base: develop | Rest: fix auth | All: develop fix auth",
		betterMode: "better-boomerang",
	});
	// Extension commands and unknown /names are not expanded as prompt templates
	assert.equal(expandPromptCommand("/better hi", cmds, (p) => files[p]), undefined);
	assert.equal(expandPromptCommand("/unknown hi", cmds, (p) => files[p]), undefined);
});

test("extractFabricInlineBriefs and replaceFabricInlineBriefs handle inline task/message briefs and nested hc run calls", () => {
	const code = [
		"// task: '/better ignored comment'",
		`await pi.grep("/better ignored grep", "index.ts");`,
		`await agents.spawn({ name: "w1", task: "/better fix guard.ts" });`,
		`await pi.bash({ cmd: "hc --json run --bg --cwd /tmp/proj builder '/better check auth'" });`,
	].join("\n");
	const matches = extractFabricInlineBriefs(code);
	assert.equal(matches.length, 2);
	assert.equal(matches[0].kind, "task");
	assert.equal(matches[0].brief, "fix guard.ts");
	assert.equal(matches[1].kind, "hc-run");
	assert.equal(matches[1].brief, "check auth");
	assert.equal(matches[1].cwd, "/tmp/proj");

	const rewritten = replaceFabricInlineBriefs(code, matches, ["Fix guard.ts with test.", "Check auth in src/auth.ts."]);
	assert.match(rewritten, /await pi\.grep\("\/better ignored grep", "index\.ts"\);/);
	assert.match(rewritten, /task: "Fix guard\.ts with test\."/);
	assert.match(rewritten, /hc --json run --bg --cwd \/tmp\/proj builder 'Check auth in src\/auth\.ts\.'/);
});

test("replyProgress respects maxQuestions for both /better (4) and /better-brief (3)", () => {
	assert.deepEqual(replyProgress("(1) a\n(2) b\n(3) c\n(4) stray"), { answered: 4, writingPrompt: false });
	assert.deepEqual(replyProgress("(1) a\n(2) b\n(3) c\n(4) stray", 3), { answered: 3, writingPrompt: false });
	assert.deepEqual(replyProgress("(1) a\n(2) b\n(3) c\n\n<improved-prompt>\nok", 3), { answered: 3, writingPrompt: true });
});

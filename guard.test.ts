import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
	buildHelperEnv,
	buildHelperFabricHostPolicy,
	FabricHostPolicyV1,
	fabricExecWriteBlock,
	fabricPolicyAllowedRefs,
	helperToolBlock,
	HELPER_TOOLS,
	inspectHelperFabricHostPolicy,
	isReadOnlyFabricRef,
	parseFabricPayloads,
	shellMutatingCommand,
	shellWriteBlock,
	stripJsStringsAndComments,
} from "./guard.ts";

const mutatingRefs = [
	"pi.edit",
	"pi.write",
	"pi.powershell",
	"extensions.openai_image",
	"extensions.codemode",
	"agents.spawn",
	"agents.run",
	"agents.handoff",
	"agents.merge",
	"agents.export",
	"mesh.put",
	"mesh.grant",
	"state.transition",
	"state.goal",
	"state.verify",
	"state.checkGoal",
	"tasks.stop",
	"sessions.open",
	"sessions.write",
	"jev.run",
	"jev.spawn",
	"jev.advise",
	"programs.save",
	"schema.commit",
	"components.apply",
	"decisions.raise",
	"compact.fold",
	"memory.observe",
	"cache.hold",
	"thinking.set",
	"native.generateImages",
	"models.generateImages",
	"tools.models.generateImages",
	"mcp.$call",
	"mcp.github.push_files",
	"mcp.openviking.write",
	"mcp.sourcebot.create_skill",
	"better.check_brief",
	"better.deepen",
];

test("FabricHostPolicyV1 denies every active non-helper tool and allows only read-only non-hook Fabric refs", () => {
	const activeTools = ["read", "bash", "fabric_exec", "codemode", "edit", "write", "custom_mutator"];
	const policy = FabricHostPolicyV1(activeTools);
	assert.equal(policy.owner, "pi-better");
	assert.match(policy.reason, /read/);
	assert.deepEqual(policy.deniedTools, ["agy_bash", "agy_edit", "agy_tool", "agy_write", "apply_patch", "custom_mutator", "edit", "openai_image", "powershell", "write"]);
	for (const tool of HELPER_TOOLS) assert.equal(policy.deniedTools.includes(tool), false, `${tool} must stay available`);
	assert.ok(policy.deniedTools.length <= 256, "deniedTools stays within Pi Fabric host-policy limit");

	const allowed = new Set(policy.allowedRefs);
	// pi.* and extensions.* replay Pi tool_call hooks, so host policy allowedRefs only lists non-hook Fabric refs.
	assert.equal(allowed.has("pi.read"), false);
	assert.equal(allowed.has("extensions.fovea_focus"), false);
	assert.equal(allowed.has("agents.list"), true);
	assert.equal(allowed.has("state.get"), true);
	assert.equal(allowed.has("tasks.read"), true);
	assert.equal(allowed.has("better.verify"), true);
	assert.equal(allowed.has("mcp.openviking.find"), true);
	assert.equal(allowed.has("mcp.$servers"), true);
	for (const mutating of mutatingRefs) assert.equal(allowed.has(mutating), false, `${mutating} must not be allowed`);
	assert.ok(allowed.size > 80 && allowed.size <= 256, "allowedRefs fits Pi Fabric's 256-entry cap");
	for (const ref of allowed) {
		const normalized = ref.startsWith("tools.models.") ? `models.${ref.slice("tools.models.".length)}` : ref;
		assert.equal(isReadOnlyFabricRef(normalized), true, `policy allowedRefs includes non-read-only ${ref}`);
	}
	assert.deepEqual(fabricPolicyAllowedRefs(), policy.allowedRefs);

	const defaults = FabricHostPolicyV1();
	assert.ok(defaults.deniedTools.includes("edit"));
	assert.ok(defaults.deniedTools.includes("write"));
});

test("isReadOnlyFabricRef default-denies mutating or unknown refs across Fabric providers and MCP", () => {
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
		"agents.status",
		"agents.jobs",
		"mesh.get",
		"state.get",
		"tasks.read",
		"sessions.read",
		"jev.status",
		"programs.get",
		"schema.status",
		"components.list",
		"decisions.list",
		"compact.status",
		"memory.recall",
		"cache.status",
		"thinking.status",
		"native.getAvailableOfType",
		"models.classify",
		"tools.models.getAvailableOfType",
		"prewalk.status",
		"better.verify",
		"tools.list",
		"mcp.$servers",
		"mcp.$search",
		"mcp.openviking.find",
		"mcp.sourcebot.grep",
		"mcp.sb-direct.get_blame",
		"mcp.context7.query-docs",
		"mcp.exa.web_search_exa",
		"mcp.github.get_file_contents",
	];
	for (const ref of allowed) assert.equal(isReadOnlyFabricRef(ref), true, `expected ${ref} to be allowed`);
	for (const ref of [...mutatingRefs, "unknown.method", "mcp.unknown_server.anything"]) {
		assert.equal(isReadOnlyFabricRef(ref), false, `expected ${ref} to be denied`);
	}
});

test("the helper may only call read-only tools and never drops its full active tool list from the request", () => {
	for (const tool of HELPER_TOOLS) {
		assert.equal(helperToolBlock(tool, ["read", "bash", "fabric_exec"]), undefined);
	}
	assert.match(helperToolBlock("edit", ["read", "bash", "edit", "write"])!.reason, /edit is off\. Use read, bash\.$/);
	assert.equal(helperToolBlock("custom_mutator", ["read", "bash"])?.block, true);
	assert.equal(helperToolBlock("openai_image", ["read", "fabric_exec"])?.block, true);
	assert.equal(helperToolBlock("codemode", ["read", "codemode"], { code: 'await pi.read("a.ts")' }), undefined);
	assert.equal(helperToolBlock("codemode", ["read", "codemode"], { code: 'await pi.write({ path: "a.ts", text: "x" })' })?.block, true);
	// The helper keeps the chat's tools; the guard refuses mutating calls instead of narrowing the tool list.
	assert.equal(helperToolBlock("powershell", ["read", "bash", "powershell"], { command: "Get-ChildItem" })?.block, true);
	assert.deepEqual([...HELPER_TOOLS].sort(), [
		"bash",
		"codemode",
		"contour_review",
		"fabric_exec",
		"find",
		"fovea_dwell",
		"fovea_focus",
		"fovea_impact",
		"fovea_sketch",
		"grep",
		"ls",
		"openai_websearch",
		"read",
		"web_fetch",
		"web_search",
	]);
});

test("Antigravity ACP gate tools: mutating agy_* tools are blocked, internal agy_read requires __agyGate === true, and none are in HELPER_TOOLS", () => {
	const agyMutating = ["agy_bash", "agy_write", "agy_edit", "agy_tool"];
	const activeWithAgy = ["read", "bash", "agy_read", ...agyMutating];

	for (const tool of [...agyMutating, "agy_read"]) {
		assert.equal(HELPER_TOOLS.includes(tool), false, `${tool} must not be in HELPER_TOOLS`);
	}

	const defaultPolicy = buildHelperFabricHostPolicy();
	for (const tool of agyMutating) {
		assert.equal(defaultPolicy.deniedTools.includes(tool), true, `default host policy must deny ${tool}`);
		const blocked = helperToolBlock(tool, activeWithAgy, { __agyGate: true, command: "ls" });
		assert.equal(blocked?.block, true, `${tool} must be blocked by helperToolBlock`);
		assert.match(blocked?.reason ?? "", new RegExp(`read.*${tool} is off`));
		assert.doesNotMatch(blocked?.reason ?? "", /\bUse\b[^.]*\bagy_/);
	}

	assert.equal(helperToolBlock("agy_read", activeWithAgy, { __agyGate: true, path: "README.md" }), undefined);

	for (const badInput of [undefined, null, { path: "README.md" }, { __agyGate: false, path: "README.md" }, { __agyGate: "true", path: "README.md" }]) {
		const blocked = helperToolBlock("agy_read", activeWithAgy, badInput);
		assert.equal(blocked?.block, true, `agy_read must be blocked for input ${JSON.stringify(badInput)}`);
		assert.match(blocked?.reason ?? "", /agy_read is off/);
		assert.doesNotMatch(blocked?.reason ?? "", /\bUse\b[^.]*\bagy_/);
	}
});

test("shellMutatingCommand default-denies hc and herdr-app mutations, including nested and wrapped commands", () => {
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
		"echo '$(hc run --bg drop)'",
		"echo $(hc --json ls)",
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
		["bash -lc \"hc run --bg worker 'hi'\"", "hc run"],
		["sudo hc send t4xz hi", "hc send"],
		["time hc run --bg worker 'hi'", "hc run"],
		["env FOO=1 timeout 5 hc kill t4xz", "hc kill"],
		["echo $(hc file write /tmp/x)", "hc file write"],
		["echo \"$(hc interrupt t4xz)\"", "hc interrupt"],
		["echo \"`hc run --bg worker hi`\"", "hc run"],
		["(hc run --bg worker hi)", "hc run"],
		["echo $(echo $(hc kill t4xz))", "hc kill"],
		["eval 'hc file write /tmp/x'", "hc file write"],
		["xargs hc kill", "hc kill"],
	];
	for (const [cmd, expected] of blocked) {
		assert.equal(shellMutatingCommand(cmd), expected, `expected ${expected} blocked for: ${cmd}`);
	}
});

test("shellMutatingCommand default-denies reflex, ovnfs, and supercomputer mutations while allowing read-only inspection", () => {
	const allowed = [
		"reflex --help",
		"reflex -h",
		"reflex id",
		"reflex template --json",
		"reflex where vps ~/app",
		"reflex list ~/notes --from vps",
		"reflex gate deferred",
		"reflex gate deferred --mine --json",
		"reflex gate log --active",
		"reflex gate state",
		"reflex permissions deferred",
		"reflex feed --peek",
		"reflex feed --all",
		"reflex feed show f_0012",
		"reflex feed list",
		"reflex lane ls",
		"reflex machine ls",
		"reflex machine state lane-alg-a",
		"reflex profile ls",
		"reflex keys status",
		"reflex home ls ~/Downloads",
		"reflex home machines",
		"reflex on mini ls ~/notes",
		"reflex post --help",
		"reflex lane --help",
		"ovnfs --help",
		"ovnfs ls",
		"ovnfs status",
		"supercomputer --help",
		"supercomputer status",
	];
	for (const cmd of allowed) {
		assert.equal(shellMutatingCommand(cmd), undefined, `expected read-only command allowed: ${cmd}`);
		assert.equal(shellWriteBlock(cmd), undefined, `expected read-only shellWriteBlock allowed: ${cmd}`);
	}

	const blocked: [string, string][] = [
		["reflex", "reflex"],
		['reflex post "done" --kind review --for user', "reflex post"],
		["reflex feed", "reflex feed"],
		["reflex feed --json", "reflex feed"],
		['reflex feed reply f_0012 "ok"', "reflex feed reply"],
		["reflex feed resolve f_0012", "reflex feed resolve"],
		['reflex feed profile "working on auth"', "reflex feed profile"],
		["reflex feed --peek reply f_0012 ok", "reflex feed reply"],
		["reflex lane new alg-a --repo ~/repo", "reflex lane new"],
		["reflex lane fetch alg-a", "reflex lane fetch"],
		["reflex lane rm alg-a", "reflex lane rm"],
		["reflex machine new --template", "reflex machine new"],
		["reflex machine pause lane-alg-a", "reflex machine pause"],
		["reflex machine rm box1", "reflex machine rm"],
		["reflex move self --to vps", "reflex move"],
		["reflex sync vps", "reflex sync"],
		["reflex copy vps ~/a", "reflex copy"],
		["reflex creds vps", "reflex creds"],
		["reflex snapshot box1 --manifest /tmp/m.json", "reflex snapshot"],
		["reflex profile run 'claude[work]'", "reflex profile run"],
		["reflex profile login 'pi[work]'", "reflex profile login"],
		["reflex keys send vps", "reflex keys send"],
		["reflex home fetch ~/Downloads/spec.pdf", "reflex home fetch"],
		["reflex home run 'uname -a'", "reflex home run"],
		["reflex on mini fetch ~/notes/plan.md", "reflex on fetch"],
		["reflex on mini run 'uname -s'", "reflex on run"],
		["reflex run-at --from vps -- ls", "reflex run-at"],
		["bash -lc 'reflex post hi'", "reflex post"],
		["echo $(reflex lane new x)", "reflex lane new"],
		["ovnfs new ~/repo --name wt2", "ovnfs new"],
		["ovnfs land wt2", "ovnfs land"],
		["supercomputer run job.toml", "supercomputer run"],
		["supercomputer batch", "supercomputer batch"],
	];
	for (const [cmd, expected] of blocked) {
		assert.equal(shellMutatingCommand(cmd), expected, `expected ${expected} blocked for: ${cmd}`);
		assert.ok(shellWriteBlock(cmd), `expected shellWriteBlock to block: ${cmd}`);
	}
	assert.ok(fabricExecWriteBlock(`await pi.bash({ cmd: 'reflex post "done" --kind review' })`));
	assert.ok(fabricExecWriteBlock(`await pi.bash({ cmd: 'reflex feed' })`));
	assert.equal(fabricExecWriteBlock(`await pi.bash({ cmd: 'reflex gate deferred --json && reflex feed --peek' })`), undefined);
});

test("shellWriteBlock allows read-only shell inspection and blocks writes, redirects, wrappers, substitutions, and mutating git", () => {
	const helperEnv = buildHelperEnv({ PATH: "/usr/bin", HOME: "/home/tester" });
	const allowed = [
		"ls -la",
		"cat README.md | grep -n hc",
		"/bin/cat README.md",
		"/opt/homebrew/bin/rg -n 'hc run' src",
		"rg -n 'hc run' src",
		"git status && git log --oneline -5 && git diff --stat",
		"git branch -a && git branch --show-current",
		"git branch --contains HEAD && git branch --no-contains main && git branch --merged main",
		"git branch --list 'feat/*' && git tag --list 'v*' && git tag -l --sort=-v:refname 'v*'",
		"git tag --contains HEAD && git tag --points-at HEAD",
		'git diff --no-ext-diff --no-textconv -- "$FILE" && git grep -e "$PAT" -- "$FILE"',
		"git show --no-ext-diff --no-textconv HEAD && git show --stat HEAD && git show HEAD:README.md",
		"git show --no-ext-diff --no-textconv HEAD@{0}",
		"git log -p --no-ext-diff --no-textconv -1 && git log -S foo --no-ext-diff --no-textconv -1",
		"git blame --no-textconv HEAD -- README.md",
		"git cat-file -p HEAD:README.md && git cat-file -t HEAD",
		"file -b --mime-type guard.ts && file -i guard.ts && file -- guard.ts",
		"yarn --version && yarn list && pip list && cargo --version && npm pkg get name",
		"zsh -f -c 'cat README.md' && zsh -fc 'git log --oneline -1' && zsh --no-rcs -c 'cat README.md'",
		`echo "{a,b}" && printf '{1..3}'`,
		'gh api -H "Accept: application/vnd.github+json" -q ".name" "repos/$OWNER/$REPO"',
		'gh api -- "$ENDPOINT"',
		"git st\\\natus",
		'curl -q -H "$HEADER" https://example.com',
		'curl --disable --url "$URL"',
		'curl -q -H "${HEADER:-Accept: text/plain}" https://example.com',
		'curl -q -fsSL -X GET "https://api.example.com/$ID"',
		"curl -qsSL https://example.com && curl -q --version",
		"tar -tzf archive.tar.gz && tar tf archive.tar && tar --list -f archive.tar",
		"sort -rnk2,2 -t, file && sort -u -- file && sort -c file && sort -cu file && sort -cnk2,2 file",
		"LC_ALL=C sort -c file && uniq -c file && date -u +%Y-%m-%d && jq '.name' package.json",
		"gzip -dc file.gz && diff -u a b && stat README.md && sha256sum guard.ts",
		"xargs rg -n foo --",
		"sed -n '1,20p' README.md",
		"awk '{ print $1 }' file",
		"find . -name '*.ts' -maxdepth 2",
		"node --version && python3 --version",
		"echo 'a > b' && printf ok 2>&1",
		"printf ok >&2 && git status 2>&- | head -n 5",
		"bash -c 'git status' && sh -ec 'git log -1' && bash --version",
		"find . \\( -name '*.ts' -o -name '*.js' \\)",
		"git status --short 2>/dev/null",
		"git worktree list",
		"gh pr view 21 --json title",
		"gh api repos/nicobailon/pi-better",
		"gh api -X GET repos/ryan-brosas/pi-better",
		"gh api -X HEAD repos/ryan-brosas/pi-better",
		"gh api --method GET repos/ryan-brosas/pi-better",
		"gh api -XGET repos/ryan-brosas/pi-better",
		"npm ls --depth=0",
		"hc --json ls --all && herdr-app status",
		"/usr/bin/env -u FOO git status",
		"env -u TAR_OPTIONS tar -tf archive.tar",
		"env LC_ALL=C sort -cu file",
		"xargs grep -n foo",
		"xargs sed -n '1,5p' --",
		"xargs awk '{ print $1 }' --",
		"xargs -I{} grep -n foo -- {}",
		"xargs -I{} sed -n '1,5p' -- {}",
		"xargs -I{} git diff --no-ext-diff --no-textconv -- {}",
		"/usr/bin/timeout 10 git log -1",
		"/usr/bin/time -p git status",
		"command -v git",
		"git reflog && git reflog show && git reflog list && git reflog exists HEAD && git reflog -n 5",
		"git stash list && git stash show",
		"sed -n '1,20p;30,40p' README.md",
		"sed -n '/foo/,/bar/p' README.md",
		"sed 's/foo/bar/g' README.md",
		"sed -E '/foo/s/a;b/c;d/g' README.md",
		"sed -n -e '1,5p' -",
		"sed -ne '1,5p' README.md",
		"sed -nEe '1,5p' README.md",
		"sed -n '1,5p' -- -i.txt",
		'sed -n "1,5p" README.md',
		"awk -F: 'NR>=10 && NR<=20 { print NR, $1 }' file",
		"awk '/foo|bar/ { if (NF > 2) print $1 }' file",
		"awk '{ print (a > b) }' file",
		"awk -v pat=\"$PAT\" '$0 ~ pat { print $1 }' file",
		"awk 'BEGIN {\n  print \"header\"\n  ok = 2 > 1\n  print ok\n}'",
		"awk 'BEGIN {\n  print\n  ok = 2 > 1\n  print ok\n}'",
		"awk '{ print $1 }' -",
	];
	for (const cmd of allowed) {
		assert.equal(shellWriteBlock(cmd, helperEnv), undefined, `expected read-only shell allowed: ${cmd}`);
	}
	// Outside helperEnv (e.g. /better-boomerang), explicit safe -c core.fsmonitor=false still admits index-reading git commands.
	assert.equal(shellWriteBlock("git -c core.fsmonitor=false status --short", {}), undefined);
	assert.equal(shellWriteBlock("git -c core.fsmonitor=false diff --no-ext-diff --no-textconv -- README.md", {}), undefined);
	assert.equal(shellWriteBlock("git -c core.fsmonitor=false blame --no-textconv HEAD -- README.md", {}), undefined);
	assert.equal(shellWriteBlock("git log --oneline -5", {}), undefined);
	assert.equal(shellWriteBlock("git cat-file -p HEAD:README.md", {}), undefined);

	const blocked: [string, RegExp][] = [
		["echo hi > /tmp/x", /redirection/],
		["printf x >> /tmp/x", /redirection/],
		["echo hi 2>/tmp/err", /redirection/],
		["echo hi &> /tmp/out", /redirection/],
		["echo $(hc --json ls)", /command substitution/],
		["git worktree add ../tmp", /git worktree add/],
		["gh pr create --title x", /gh pr create/],
		["gh api -X POST repos/a/b/issues", /gh api POST/],
		["npm install lodash", /npm install/],
		["eval 'echo hi'", /^eval$/],
		["rm -rf /tmp/x", /^rm$/],
		["touch /tmp/x", /^touch$/],
		["cp a b", /^cp$/],
		["mv a b", /^mv$/],
		["mkdir -p x", /^mkdir$/],
		["tee /tmp/x", /^tee$/],
		["ln -s a b", /^ln$/],
		["sed -i 's/a/b/' file", /sed -i/],
		["perl -pi -e 's/a/b/' file", /perl -i/],
		["sort -o out.txt in.txt", /sort -o/],
		["find . -name '*.tmp' -delete", /find -delete/],
		["find . -exec rm {} +", /find -exec/],
		["git commit -m 'x'", /git commit/],
		["git push origin main", /git push/],
		["git reset --hard", /git reset/],
		["git branch new-branch", /git branch/],
		["git config user.name New", /git config/],
		["curl -o /tmp/x https://example.com", /curl write/],
		["curl -X POST https://example.com", /curl write/],
		["wget https://example.com", /wget/],
		["tar -xf archive.tar", /tar write/],
		["unzip archive.zip", /unzip/],
		["gzip file", /^gzip$/],
		["python3 -c 'open(\"x\", \"w\")'", /python3/],
		["node -e 'require(\"fs\").writeFileSync(\"x\", \"y\")'", /node/],
		["sh -c 'echo hi > /tmp/x'", /redirection/],
		["bash -lc 'rm -rf /tmp/x'", /^rm$/],
		["echo $(rm /tmp/x)", /^rm$/],
		["echo `touch /tmp/x`", /^touch$/],
		["eval 'rm /tmp/x'", /^rm$/],
		["xargs rm", /^rm$/],
		["xargs --max-args 1 rm", /^rm$/],
		["source ./script.sh", /source/],
		["env -S 'rm /tmp/x'", /env -S/],
		// Finding 3: compound grammar, non--c shell invocations, here-docs, variable commands, and PowerShell/non-POSIX shells.
		["if true; then rm /tmp/x; fi", /compound syntax/],
		["for f in a; do rm \"$f\"; done", /compound syntax/],
		["while true; do rm /tmp/x; done", /compound syntax/],
		["until false; do rm /tmp/x; done", /compound syntax/],
		["case x in x) rm /tmp/x;; esac", /subshell|compound syntax/],
		["{ rm /tmp/x; }", /compound syntax/],
		["(rm /tmp/x)", /^rm$/],
		["(echo hi)", /subshell/],
		["f() { rm /tmp/x; }; f", /subshell/],
		["bash script.sh", /^bash$/],
		["sh -s", /^sh$/],
		['echo "rm /tmp/x" | sh', /^sh$/],
		["bash -ce 'rm /tmp/x'", /^bash$/],
		["bash -c 'echo $1' _ 'rm /tmp/x'", /^bash$/],
		["bash --rcfile /tmp/rc -c 'echo ok'", /^bash$/],
		["bash <<< 'rm /tmp/x'", /here-doc/],
		["sh <<EOF\nrm /tmp/x\nEOF", /here-doc/],
		['pwsh -Command "Get-ChildItem"', /^pwsh$/],
		['powershell -Command "Remove-Item a"', /^powershell$/],
		['fish -c "rm /tmp/x"', /^fish$/],
		['csh -c "rm /tmp/x"', /^csh$/],
		["cmd /c del a", /^cmd$/],
		["$CMD /tmp/x", /variable command/],
		// Finding 4: redirection target must be a complete fd descriptor, not a numeric prefix of a filename.
		["echo hi >&1file", /redirection/],
		["echo hi 2>&1file", /redirection/],
		["echo hi >&2.txt", /redirection/],
		["echo hi 2>&-out", /redirection/],
		['echo hi >&1"file"', /redirection/],
		["echo hi >&1'file'", /redirection/],
		// Pass 2: absolute-path wrappers, unsupported wrapper flags, and writing git modes/reflog/stash/-c.
		["/usr/bin/env rm /tmp/x", /^rm$/],
		["/usr/bin/env -S 'rm /tmp/x'", /env -S/],
		["/usr/bin/env -vS 'rm /tmp/x'", /^env$/],
		["/usr/bin/env --bogus ls", /^env$/],
		["/usr/bin/timeout 10 bash script.sh", /^bash$/],
		["/usr/bin/timeout 10 /bin/rm /tmp/x", /^rm$/],
		["timeout --bogus 5 ls", /^timeout$/],
		["/bin/busybox rm /tmp/x", /^rm$/],
		["/bin/busybox --install /tmp", /^busybox$/],
		["/usr/bin/nice -n 10 rm /tmp/x", /^rm$/],
		["/usr/bin/sudo hc send t4xz hi", /hc send/],
		["/usr/bin/sudo -s", /^sudo$/],
		["sudo -i", /^sudo$/],
		["/usr/bin/time -o /tmp/out ls", /^time$/],
		["ionice -p 1234", /^ionice$/],
		["/usr/bin/nohup git status", /^nohup$/],
		["/usr/bin/stdbuf -oL rm /tmp/x", /^rm$/],
		["chroot /tmp ls", /^chroot$/],
		["git diff --output=/tmp/x", /git diff --output/],
		["git diff --output /tmp/x", /git diff --output/],
		["git show --output=/tmp/x HEAD", /git show --output/],
		["git log --output=/tmp/x -1", /git log --output/],
		["git grep -Ovi foo", /git grep -O/],
		["git grep --open-files-in-pager=vi foo", /git grep -O/],
		["git reflog delete HEAD@{0}", /git reflog delete/],
		["git reflog expire --expire=now --all", /git reflog expire/],
		["git reflog drop HEAD", /git reflog drop/],
		["git reflog show --output=/tmp/x", /git reflog --output/],
		["git stash", /^git stash$/],
		["git stash push", /git stash push/],
		["git stash show --output=/tmp/x", /git stash --output/],
		["git -c core.fsmonitor='rm /tmp/x' status", /git -c/],
		// Pass 3: script-driven writes and executions in sed/awk, GNU option permutation, and editors/splitters.
		["sed 'w /tmp/out' file", /^sed$/],
		["sed '1W /tmp/out' file", /^sed$/],
		["sed 's/a/b/w /tmp/out' file", /^sed$/],
		["sed 's/[/]/b/w /tmp/out' file", /^sed$/],
		["sed 's/a/b/e' file", /^sed$/],
		["sed 'e rm /tmp/x' file", /^sed$/],
		["sed -f evil.sed file", /sed -f/],
		["sed '1p' -e 'w /tmp/out' file", /^sed$/],
		["sed '1p' -i file", /sed -i/],
		["gsed 'w /tmp/out' file", /^gsed$/],
		["awk '{ print $1 > \"/tmp/out\" }' file", /^awk$/],
		["awk '{ printf \"%s\", $1 > \"/tmp/out\" }' file", /^awk$/],
		["awk '{ print $1 >> \"/tmp/out\" }' file", /^awk$/],
		["awk 'BEGIN { print \"hi\",\n\"x\" > \"/tmp/out\" }'", /^awk$/],
		["awk 'BEGIN { print \"hi\" | \"sh\" }'", /^awk$/],
		["awk 'BEGIN { print \"hi\" |& \"sh\" }'", /^awk$/],
		["awk 'BEGIN { system(\"rm /tmp/x\") }'", /^awk$/],
		["awk 'BEGIN { if (1) /\"/; system(\"rm /tmp/x\") # \" }'", /^awk$/],
		["awk 'BEGIN { if (0) 1; else /\"/; system(\"rm /tmp/x\") # \" }'", /^awk$/],
		["awk 'BEGIN { \"id\" | getline x }'", /^awk$/],
		["gawk -i inplace '{ print }' file", /^gawk$/],
		["gawk '1' -i inplace file", /^gawk$/],
		["gawk '1' -e 'BEGIN { system(\"id\") }' file", /^gawk$/],
		["awk -f evil.awk file", /^awk$/],
		["gawk '@load \"filefuncs\"; BEGIN {}'", /^gawk$/],
		["ed file", /^ed$/],
		["sponge file", /^sponge$/],
		["split -l 10 file", /^split$/],
		// Pass 4: dynamically expanded shell scripts, replacements, options, and xargs subcommands fail closed.
		['awk "$PROG" README.md', /^awk$/],
		['awk "BEGIN { $CODE }" README.md', /^awk$/],
		['awk -e "$PROG" README.md', /^awk$/],
		['awk --source="$PROG" README.md', /^awk$/],
		["awk $'BEGIN { system(\"id\") }' README.md", /^awk$/],
		['sed "$SCRIPT" README.md', /^sed$/],
		['sed "s/a/$REPL/g" README.md', /^sed$/],
		['sed -ne "$SCRIPT" README.md', /^sed$/],
		['sed -e "$SCRIPT" README.md', /^sed$/],
		['sed --expression="$SCRIPT" README.md', /^sed$/],
		['sed "1,5p" "$OPT" README.md', /^sed$/],
		['bash -c "$CMD"', /^bash$/],
		['sh -c "git $SUB"', /^sh$/],
		["bash -c $'rm\x20/tmp/x'", /^bash$/],
		['xargs sed "$SCRIPT"', /^sed$/],
		['xargs "$CMD"', /variable command/],
		['env "$CMD" README.md', /variable command/],
		// Pass 5: unquoted split-capable operands, xargs input-appended/replaced options, and gh api write methods.
		["awk -v pat=$PAT '$0 ~ pat { print $1 }' README.md", /^awk$/],
		["awk -vpat=$PAT '{ print $1 }' README.md", /^awk$/],
		["awk -F $SEP '{ print $1 }' README.md", /^awk$/],
		["env -u $NAME git status", /^env$/],
		["env FOO=$BAR git status", /^env$/],
		["sudo -u $USER git status", /^sudo$/],
		["xargs sed -n '1,5p'", /xargs sed/],
		["xargs awk '{ print $1 }'", /xargs awk/],
		["xargs find .", /xargs find/],
		["xargs git diff", /git diff/],
		["xargs git diff --no-ext-diff --no-textconv", /xargs git/],
		["xargs -I{} sed 's/a/{}/g' README.md", /^sed$/],
		["xargs -I{} sed -n '1,5p' {}", /^sed$/],
		["xargs -I{} git diff {}", /git diff/],
		["xargs -I{} find . {}", /^find$/],
		["xargs -I{} awk '{ print \"{}\" }' README.md", /^awk$/],
		["xargs -I{} {} README.md", /variable command/],
		["xargs xargs", /xargs xargs/],
		["xargs env", /xargs env/],
		["xargs env FOO=1", /^env$/],
		["xargs env --", /^env$/],
		["xargs python3 -v", /^python3$/],
		["xargs python3 --version", /xargs python3/],
		["xargs FOO=1", /^xargs$/],
		['xargs "$XOPT" grep foo', /variable command/],
		['xargs "-$XOPT" grep foo', /^xargs$/],
		["xargs -n $N grep foo", /^xargs$/],
		["gh api -X DELETE repos/a/b", /gh api DELETE/],
		["gh api --method POST repos/a/b", /gh api POST/],
		['gh api -X "$METHOD" repos/a/b', /gh api write/],
		["gh api -X $METHOD repos/a/b", /gh api write/],
		["gh api -X", /gh api write/],
		// Pass 6: conflicting xargs mode flags, git post-subcommand provenance, gh api dynamic/compact opts, redirects, line continuations, and sibling hardening.
		["xargs -I{} -n 2 sed -n '1,5p'", /^xargs$/],
		["xargs -n 2 -I{} sed -n '1,5p'", /^xargs$/],
		["xargs -I{} -n2 sed -n '1,5p'", /^xargs$/],
		["xargs -I{} --max-args=2 sed -n '1,5p'", /^xargs$/],
		["xargs -I{} -L 1 sed -n '1,5p'", /^xargs$/],
		["xargs -i --max-lines=1 sed -n '1,5p'", /^xargs$/],
		["xargs -I{} -I[] grep foo {}", /^xargs$/],
		["git diff $OPTS", /git diff/],
		['git diff "$OPT"', /git diff/],
		['git status "$OPT"', /git status/],
		["git branch --contains HEAD new-branch", /git branch/],
		['git branch --contains "$OPT"', /git branch/],
		["git tag -a v1.0 -m msg", /git tag/],
		["git tag v1.0", /git tag/],
		["git --exec-path=/tmp/evil status", /git -c/],
		["git config --list --unset user.name", /git config/],
		['gh api "$OPT"', /gh api write/],
		['gh api "$OPT" repos/a/b', /gh api write/],
		["gh api -fbody=hi repos/a/b/issues", /gh api write/],
		["gh api -Fcount=1 repos/a/b/issues", /gh api write/],
		["gh api -iXPOST repos/a/b", /gh api write/],
		["</dev/null rm /tmp/x", /input redirection/],
		["< /dev/null rm /tmp/x", /input redirection/],
		["</dev/null git status", /input redirection/],
		["2>/dev/null rm /tmp/x", /^rm$/],
		["2>&1 rm /tmp/x", /^rm$/],
		["&>/dev/null rm /tmp/x", /^rm$/],
		["r\\\nm /tmp/x", /^rm$/],
		["h\\\nc run --task x", /hc run/],
		["sort -ro /tmp/out file", /sort -o/],
		['sort "$OPT" file', /sort -o/],
		["curl -sSo /tmp/out https://example.com", /curl write/],
		['curl "$OPT" https://example.com', /curl write/],
		["tar xf archive.tar", /tar write/],
		['find . "$OPT"', /^find$/],
		// Pass 7: strict allowlists for curl, tar, sort, and python/ruby -v.
		["curl --libcurl /tmp/out.c https://example.com", /curl write/],
		["curl --libcurl=/tmp/out.c https://example.com", /curl write/],
		["curl --trace-ascii /tmp/t https://example.com", /curl write/],
		["curl --trace-ascii=/tmp/t https://example.com", /curl write/],
		["tar -tf archive.tar --index-file /tmp/idx", /tar write/],
		["tar -tf archive.tar --index-file=/tmp/idx", /tar write/],
		["tar -tf archive.tar --checkpoint-action=exec=id", /tar write/],
		["tar -tf archive.tar --checkpoint-action exec=id", /tar write/],
		["tar -tf archive.tar --to-command=sh", /tar write/],
		["tar archive.tar", /tar write/],
		["sort --compress-program sh file", /compress-program/],
		["sort --compress-program=sh file", /compress-program/],
		["python3 -v", /^python3$/],
		["ruby -v", /^ruby$/],
		// Pass 8: default-deny unknown executables, quoted multi-arg expansions, implicit config & env overrides.
		["make", /^make$/],
		["make test", /^make$/],
		["cmake --build .", /^cmake$/],
		["python3.12 -c 'print(1)'", /^python3\.12$/],
		["python3.13 script.py", /^python3\.13$/],
		["ruby3.3 -e 'puts 1'", /^ruby3\.3$/],
		["perl5.38 -e 1", /^perl5\.38$/],
		["./build.sh", /^\.\/build\.sh$/],
		["/tmp/custom-tool", /^\/tmp\/custom-tool$/],
		["sudo git status", /^sudo$/],
		["export TAR_OPTIONS='--checkpoint-action=exec=id'", /^export$/],
		["uniq in.txt out.txt", /uniq write/],
		["date -s '2025-01-01'", /date write/],
		["date 01010000", /date write/],
		["printf -v TAR_OPTIONS x", /printf -v/],
		["rg --pre evil foo", /rg --pre/],
		["file -C", /file -C/],
		["file --compile", /file -C/],
		["hostname evil", /^hostname$/],
		["bzcat -z file", /^bzcat$/],
		["xargs uniq", /xargs uniq/],
		["xargs rg -n foo", /xargs rg/],
		["xargs make", /^make$/],
		['curl -q -H "$@" https://example.com', /curl write/],
		['curl -q -H "${@}" https://example.com', /curl write/],
		['curl -q -H "${arr[@]}" https://example.com', /curl write/],
		['curl -q -H "${!arr[@]}" https://example.com', /curl write/],
		['curl -q -H "${UNSET:-$@}" https://example.com', /curl write/],
		['curl -q --header="$@" https://example.com', /curl write/],
		[`awk -v pat="$@" '{ print $1 }' file`, /^awk$/],
		['awk -v pat="${arr[@]}" \'{ print $1 }\' file', /^awk$/],
		['curl -H "$HEADER" https://example.com', /curl write/],
		['curl --url "$URL"', /curl write/],
		["curl -s -q https://example.com", /curl write/],
		["curl --version", /curl write/],
		['TAR_OPTIONS="--checkpoint-action=exec=id" tar -tf archive.tar', /TAR_OPTIONS=/],
		['env TAR_OPTIONS="--checkpoint-action=exec=id" tar -tf archive.tar', /TAR_OPTIONS=/],
		['TAR_OPTIONS="--checkpoint-action=exec=id"; tar -tf archive.tar', /TAR_OPTIONS=/],
		["CURL_HOME=/tmp/evil curl -q https://example.com", /CURL_HOME=/],
		["GIT_EXTERNAL_DIFF=evil git diff", /GIT_EXTERNAL_DIFF=/],
		["GIT_CONFIG_PARAMETERS=\"'core.pager=evil'\" git status", /GIT_CONFIG_PARAMETERS=/],
		["RIPGREP_CONFIG_PATH=/tmp/rgrc rg foo", /RIPGREP_CONFIG_PATH=/],
		["env -i git status", /^env$/],
		["env -u GIT_PAGER git log", /env -u GIT_PAGER/],
		['env -u "$NAME" git status', /^env$/],
		["bash -lc 'git status'", /^bash -l$/],
		["zsh -c 'git status'", /^zsh$/],
		["zsh -fl -c 'cat README.md'", /^zsh -l$/],
		["zsh -c 'echo -f'", /^zsh$/],
		["zsh -f -c 'rm -rf /tmp/x'", /^rm$/],
		["git diff --ext-diff", /git diff --ext-diff/],
		// Pass 9: untrusted executable paths, unquoted brace expansions, file abbreviations, bare yarn/pkg managers, git filters/textconv/fsmonitor.
		["./cat README.md", /^\.\/cat$/],
		["../cat README.md", /^\.\.\/cat$/],
		["bin/cat README.md", /^bin\/cat$/],
		["/tmp/cat README.md", /^\/tmp\/cat$/],
		["/usr/bin/../tmp/cat README.md", /^\/usr\/bin\/\.\.\/tmp\/cat$/],
		["./env git log -1", /^\.\/env$/],
		["/tmp/timeout 10 git log -1", /^\/tmp\/timeout$/],
		["xargs ./cat", /^\.\/cat$/],
		["busybox ./cat README.md", /^busybox$/],
		["uniq {input.txt,output.txt}", /brace expansion/],
		["uniq {a..b}", /brace expansion/],
		["git diff --no-ext-diff --no-textconv {--output=/tmp/x,HEAD}", /brace expansion/],
		["cat ${VAR}{a,b}", /brace expansion/],
		["uniq a@{b,c}", /brace expansion/],
		["file --comp", /^file$/],
		["file --com", /^file$/],
		["file -S README.md", /^file$/],
		["file --no-sandbox README.md", /^file$/],
		["file --no-sand README.md", /^file$/],
		["yarn", /^yarn$/],
		["yarn install", /^yarn install$/],
		["npm", /^npm$/],
		["pnpm", /^pnpm$/],
		["pip", /^pip$/],
		["pip3", /^pip3$/],
		["cargo", /^cargo$/],
		["cargo metadata", /^cargo metadata$/],
		["npm pkg set foo=bar", /^npm pkg$/],
		["git cat-file --filters HEAD:README.md", /git cat-file --filters/],
		["git cat-file --textconv HEAD:README.md", /git cat-file --textconv/],
		["git cat-file --batch-command", /git cat-file --batch-command/],
		["git cat-file --path=a.txt -p HEAD:a.txt", /^git cat-file$/],
		["git diff", /git diff \(requires --no-ext-diff --no-textconv\)/],
		["git diff --no-ext-diff", /git diff \(requires --no-ext-diff --no-textconv\)/],
		["git diff --no-textconv", /git diff \(requires --no-ext-diff --no-textconv\)/],
		["git diff --stat --patch", /git diff \(requires --no-ext-diff --no-textconv\)/],
		["git diff -- --no-ext-diff --no-textconv", /git diff \(requires --no-ext-diff --no-textconv\)/],
		["git diff -S --no-ext-diff --no-textconv", /git diff \(requires --no-ext-diff --no-textconv\)/],
		["git show HEAD", /git show \(requires --no-ext-diff --no-textconv\)/],
		["git log -p -1", /git log \(requires --no-ext-diff --no-textconv\)/],
		["git log -S foo -1", /git log \(requires --no-ext-diff --no-textconv\)/],
		["git log --grep --no-ext-diff -p -1", /git log \(requires --no-ext-diff --no-textconv\)/],
		["git blame README.md", /git blame \(requires --no-textconv\)/],
		["git grep --textconv foo", /git grep --textconv/],
		["git stash show -p", /git stash show \(requires --no-ext-diff --no-textconv\)/],
		["git -c diff.external=evil status", /^git -c$/],
		["env -u GIT_CONFIG_COUNT git status", /env -u GIT_CONFIG_COUNT/],
		["env -u GIT_CONFIG_KEY_0 git status", /env -u GIT_CONFIG_KEY_0/],
		["tar -tf user@host:archive.tar", /tar write/],
		["rg --hostname-bin=/tmp/evil foo src", /rg --pre/],
	];
	for (const [cmd, expected] of blocked) {
		assert.match(shellWriteBlock(cmd, helperEnv) ?? "", expected, `expected shell write blocked for: ${cmd}`);
	}
	// Without helperEnv or explicit -c core.fsmonitor=false, index-reading git commands fail closed against repo core.fsmonitor.
	assert.match(shellWriteBlock("git status", {}) ?? "", /fsmonitor/);
	assert.match(shellWriteBlock("git diff --no-ext-diff --no-textconv", {}) ?? "", /fsmonitor/);
	assert.match(shellWriteBlock("git blame --no-textconv HEAD -- README.md", {}) ?? "", /fsmonitor/);
	assert.match(shellWriteBlock("git stash show", {}) ?? "", /requires --no-ext-diff --no-textconv/);
});

test("buildHelperEnv strips option-injecting config vars and shellWriteBlock/fabricExecWriteBlock reject inherited config overrides", () => {
	const helperEnv = buildHelperEnv({
		PATH: "/usr/bin",
		HOME: "/home/tester",
		HC_TERMINAL_ID: "t123",
		HERDR_PANE_ID: "p456",
		TAR_OPTIONS: "--checkpoint-action=exec=id",
		RIPGREP_CONFIG_PATH: "/tmp/rgrc",
		GREP_OPTIONS: "--binary-files=text",
		GZIP: "-9",
		CURL_HOME: "/tmp/curlhome",
		BASH_ENV: "/tmp/evil.sh",
		ENV: "/tmp/shinit",
		GIT_CONFIG_GLOBAL: "/tmp/evil.gitconfig",
		GIT_CONFIG_PARAMETERS: "'core.pager=evil'",
		GIT_CONFIG_COUNT: "1",
		GIT_CONFIG_KEY_0: "core.fsmonitor",
		GIT_CONFIG_VALUE_0: "/tmp/evil",
		GIT_EXTERNAL_DIFF: "/tmp/evil-diff",
		GIT_EXEC_PATH: "/tmp/evil-git",
	});
	assert.equal(helperEnv.PI_BETTER_HELPER, "1");
	assert.equal(helperEnv.PATH, "/usr/bin");
	assert.equal(helperEnv.HOME, "/home/tester");
	assert.equal(helperEnv.PAGER, "cat");
	assert.equal(helperEnv.GIT_PAGER, "cat");
	assert.equal(helperEnv.GH_PAGER, "cat");
	assert.equal(helperEnv.GIT_CONFIG_NOSYSTEM, "1");
	assert.equal(helperEnv.GIT_CONFIG_GLOBAL, "/dev/null");
	assert.equal(helperEnv.GIT_ATTR_NOSYSTEM, "1");
	assert.equal(helperEnv.GIT_CONFIG_COUNT, "6");
	assert.equal(helperEnv.GIT_CONFIG_KEY_0, "core.fsmonitor");
	assert.equal(helperEnv.GIT_CONFIG_VALUE_0, "false");
	assert.equal(helperEnv.GIT_CONFIG_KEY_1, "core.pager");
	assert.equal(helperEnv.GIT_CONFIG_VALUE_1, "cat");
	for (const stripped of [
		"HC_TERMINAL_ID",
		"HERDR_PANE_ID",
		"TAR_OPTIONS",
		"RIPGREP_CONFIG_PATH",
		"GREP_OPTIONS",
		"GZIP",
		"CURL_HOME",
		"BASH_ENV",
		"ENV",
		"GIT_CONFIG",
		"GIT_CONFIG_SYSTEM",
		"GIT_CONFIG_PARAMETERS",
		"GIT_EXTERNAL_DIFF",
		"GIT_ATTR_SOURCE",
		"GIT_EXEC_PATH",
	]) {
		assert.equal(helperEnv[stripped], undefined, `expected ${stripped} stripped from helperEnv`);
	}

	const taintedTar = { TAR_OPTIONS: "--checkpoint-action=exec=id" };
	assert.match(shellWriteBlock("tar -tf archive.tar", taintedTar) ?? "", /TAR_OPTIONS/);
	assert.match(fabricExecWriteBlock(`await pi.bash({ cmd: "tar -tf archive.tar" })`, undefined, taintedTar) ?? "", /TAR_OPTIONS/);
	assert.equal(helperToolBlock("bash", ["bash"], { command: "tar -tf archive.tar" }, taintedTar)?.block, true);
	assert.equal(shellWriteBlock("env -u TAR_OPTIONS tar -tf archive.tar", taintedTar), undefined);
	assert.equal(shellWriteBlock("tar -tf archive.tar", helperEnv), undefined);

	const taintedRg = { RIPGREP_CONFIG_PATH: "/tmp/rgrc" };
	assert.match(shellWriteBlock("rg foo src", taintedRg) ?? "", /RIPGREP_CONFIG_PATH/);
	assert.match(fabricExecWriteBlock(`await pi.bash({ cmd: "rg foo src" })`, undefined, taintedRg) ?? "", /RIPGREP_CONFIG_PATH/);
	// Pass 9 #6: --no-config after -- or consumed as an option value must NOT satisfy the config exemption.
	assert.match(shellWriteBlock("rg pattern -- --no-config", taintedRg) ?? "", /RIPGREP_CONFIG_PATH/);
	assert.match(fabricExecWriteBlock(`await pi.bash({ cmd: "rg pattern -- --no-config" })`, undefined, taintedRg) ?? "", /RIPGREP_CONFIG_PATH/);
	assert.match(shellWriteBlock("rg -e --no-config foo", taintedRg) ?? "", /RIPGREP_CONFIG_PATH/);
	assert.match(shellWriteBlock("rg -ne --no-config foo", taintedRg) ?? "", /RIPGREP_CONFIG_PATH/);
	assert.match(fabricExecWriteBlock(`await pi.bash({ cmd: "rg -e --no-config foo" })`, undefined, taintedRg) ?? "", /RIPGREP_CONFIG_PATH/);
	assert.equal(shellWriteBlock("rg --no-config foo src", taintedRg), undefined);
	assert.equal(shellWriteBlock("rg -n --no-config foo -- bar", taintedRg), undefined);
	assert.equal(shellWriteBlock("rg foo src", helperEnv), undefined);

	const taintedGit = { GIT_EXTERNAL_DIFF: "/tmp/evil" };
	assert.match(shellWriteBlock("git diff --no-ext-diff --no-textconv", taintedGit) ?? "", /git \(env config\)/);
	assert.match(fabricExecWriteBlock(`await pi.bash({ cmd: "git diff --no-ext-diff --no-textconv" })`, undefined, taintedGit) ?? "", /git \(env config\)/);
	const tamperedHelperGit = { ...helperEnv, GIT_CONFIG_VALUE_0: "/tmp/evil" };
	assert.match(shellWriteBlock("git status", tamperedHelperGit) ?? "", /git \(env config\)/);
	assert.equal(shellWriteBlock("git diff --no-ext-diff --no-textconv", helperEnv), undefined);
	assert.equal(shellWriteBlock("git status", helperEnv), undefined);

	const taintedBash = { BASH_ENV: "/tmp/evil.sh" };
	assert.match(shellWriteBlock("bash -c 'git log --oneline -1'", taintedBash) ?? "", /env startup/);
	assert.equal(shellWriteBlock("bash -c 'git status'", helperEnv), undefined);
	const taintedZsh = { ...helperEnv, ZDOTDIR: "/tmp/evil-zdot" };
	assert.match(shellWriteBlock("zsh -f -c 'cat README.md'", taintedZsh) ?? "", /env startup/);
	assert.equal(shellWriteBlock("zsh -f -c 'cat README.md'", helperEnv), undefined);
});

test("buildHelperEnv and guarded git commands execute zero configured fsmonitor/pager/ext-diff/textconv/smudge hooks in a real git repo", () => {
	const root = mkdtempSync(join(tmpdir(), "pi-better-git-policy-"));
	try {
		const repoDir = join(root, "repo");
		const fakeHome = join(root, "home");
		const ranLog = join(root, "ran.log");
		mkdirSync(repoDir);
		mkdirSync(fakeHome);

		const mkScript = (name: string, body: string): string => {
			const p = join(root, name);
			writeFileSync(p, `#!/bin/sh\n${body}\n`, "utf8");
			chmodSync(p, 0o755);
			return p;
		};
		const extDiff = mkScript("extdiff.sh", `echo EXT_DIFF >> "${ranLog}"`);
		const textconv = mkScript("textconv.sh", `echo TEXTCONV >> "${ranLog}"; cat "$1"`);
		const smudge = mkScript("smudge.sh", `echo SMUDGE >> "${ranLog}"; cat`);
		const fsmon = mkScript("fsmon.sh", `echo FSMONITOR >> "${ranLog}"`);
		const pager = mkScript("pager.sh", `echo PAGER >> "${ranLog}"; cat`);

		const setupEnv = { PATH: process.env.PATH, HOME: fakeHome };
		execFileSync("git", ["init", "-q"], { cwd: repoDir, env: setupEnv });
		execFileSync("git", ["config", "user.email", "t@example.com"], { cwd: repoDir, env: setupEnv });
		execFileSync("git", ["config", "user.name", "Test"], { cwd: repoDir, env: setupEnv });
		writeFileSync(join(repoDir, "a.txt"), "hello\n", "utf8");
		writeFileSync(join(repoDir, ".gitattributes"), "*.txt diff=evil filter=evil\n", "utf8");
		execFileSync("git", ["add", "a.txt", ".gitattributes"], { cwd: repoDir, env: setupEnv });
		execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: repoDir, env: setupEnv });
		writeFileSync(join(repoDir, "a.txt"), "hello\nworld\n", "utf8");

		// Configure repo .git/config and global ~/.gitconfig executables.
		execFileSync("git", ["config", "diff.external", extDiff], { cwd: repoDir, env: setupEnv });
		execFileSync("git", ["config", "diff.evil.textconv", textconv], { cwd: repoDir, env: setupEnv });
		execFileSync("git", ["config", "filter.evil.smudge", smudge], { cwd: repoDir, env: setupEnv });
		execFileSync("git", ["config", "core.fsmonitor", fsmon], { cwd: repoDir, env: setupEnv });
		execFileSync("git", ["config", "core.pager", pager], { cwd: repoDir, env: setupEnv });
		execFileSync("git", ["config", "stash.showPatch", "true"], { cwd: repoDir, env: setupEnv });
		writeFileSync(join(fakeHome, ".gitconfig"), `[core]\n  fsmonitor = ${fsmon}\n  pager = ${pager}\n`, "utf8");

		const helperEnv = buildHelperEnv({ PATH: process.env.PATH, HOME: fakeHome });
		const safeCmds: [string, string[]][] = [
			["git status --short", ["status", "--short"]],
			["git diff --no-ext-diff --no-textconv -- a.txt", ["diff", "--no-ext-diff", "--no-textconv", "--", "a.txt"]],
			["git diff --stat", ["diff", "--stat"]],
			["git log --oneline -5", ["log", "--oneline", "-5"]],
			["git log -p --no-ext-diff --no-textconv -1", ["log", "-p", "--no-ext-diff", "--no-textconv", "-1"]],
			["git show --no-ext-diff --no-textconv HEAD", ["show", "--no-ext-diff", "--no-textconv", "HEAD"]],
			["git show --stat HEAD", ["show", "--stat", "HEAD"]],
			["git show HEAD:a.txt", ["show", "HEAD:a.txt"]],
			["git cat-file -p HEAD:a.txt", ["cat-file", "-p", "HEAD:a.txt"]],
			["git blame --no-textconv HEAD -- a.txt", ["blame", "--no-textconv", "HEAD", "--", "a.txt"]],
			["git grep hello", ["grep", "hello"]],
		];
		for (const [cmd, argv] of safeCmds) {
			assert.equal(shellWriteBlock(cmd, helperEnv), undefined, `expected allowed under helperEnv: ${cmd}`);
			execFileSync("git", argv, { cwd: repoDir, env: helperEnv, stdio: "pipe" });
		}
		assert.equal(existsSync(ranLog), false, "no configured git hook/filter/extdiff/textconv/pager may run under helperEnv");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("fabricExecWriteBlock allows read-only calls and string mentions, and blocks mutating Fabric, MCP, tools.call, and shell writes", () => {
	const helperEnv = buildHelperEnv({ PATH: "/usr/bin", HOME: "/home/tester" });
	const allowed = [
		`const re = /['"]hc run['"]/;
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
		return { a, b, c, d, e, f, g, h, ok: re.test(b) };`,
		`await tools.call({ args: { note: "${"x".repeat(300)}" }, ref: "tasks.list" })`,
		`await tools.call({ ref: "pi.bash", args: { cmd: "hc --json ls && herdr-app status" } })`,
		`await tools.call({ ref: "tasks.list", args: { ref: "nested" } })`,
		`await tools.call({ ref: "tasks.list", })`,
		`await pi.bash({ cmd: "echo 'rm -rf /' && printf ok 2>&1" })`,
		`await pi.bash({ cmd: "sed -ne '1,5p' README.md" })`,
		`await pi.bash({ cmd: "gh api -X GET repos/ryan-brosas/pi-better" })`,
		`await pi.bash({ cmd: "xargs sed -n '1,5p' --" })`,
		`await pi.bash({ cmd: "git branch --contains HEAD && git tag --list 'v*'" })`,
		`await pi.bash({ cmd: 'git diff --no-ext-diff --no-textconv -- "$FILE"' })`,
		`await pi.bash({ cmd: "zsh -f -c 'cat README.md' && file -b --mime-type guard.ts && yarn --version" })`,
		'await pi.bash({ cmd: "git st\\\natus" })',
		String.raw`await pi.bash({ cmd: "git st\\\natus" })`,
		`await pi.bash({ cmd: 'curl -q -H "$HEADER" https://example.com' })`,
		`await pi.bash({ cmd: 'curl --disable --url "$URL"' })`,
		`await pi.bash({ cmd: "tar -tzf archive.tar.gz && sort -rnk2,2 file && sort -c file && sort -cu file" })`,
		`await pi.bash({ cmd: "awk 'BEGIN {\\n  print \\\"header\\\"\\n  ok = 2 > 1\\n  print ok\\n}'" })`,
		`const { read, grep } = pi; await read("a.ts"); await grep("foo", "src");`,
		`const state = await pi.read("a.ts"); return { state, tools: 1 };`,
	];
	for (const code of allowed) {
		assert.equal(fabricExecWriteBlock(code, undefined, helperEnv), undefined, `expected code allowed: ${code.slice(0, 80)}`);
	}

	const blockedSnippets: [string, RegExp][] = [
		[`const a = agents; await a.spawn({ task: "x" })`, /aliasing agents/],
		[`const { write } = pi; await write({ path: "a.ts", text: "b" })`, /destructuring pi\.write/],
		[`const { ...rest } = agents; await rest.spawn({ task: "x" })`, /dynamic destructuring of agents/],
		[`const fn = pi.edit; await fn({ path: "a.ts", old: "x", new: "y" })`, /pi\.edit/],
		[`const c = tools.call; await c({ ref: "agents.spawn", args: {} })`, /aliasing tools\.call/],
		[`eval("agents.spawn({})")`, /eval/],
		[`new Function("agents.spawn({})")()`, /Function/],
		[`Reflect.get(agents, "spawn")({})`, /Reflect\.get/],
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
		[`await tasks.stop({ id: "t1" })`, /tasks\.stop/],
		[`await sessions.open({ cmd: "bash" })`, /sessions\.open/],
		[`await jev.run({ code: "1" })`, /jev\.run/],
		[`await programs.run({ id: "p1" })`, /programs\.run/],
		[`await schema.commit({})`, /schema\.commit/],
		[`await components.apply({})`, /components\.apply/],
		[`await compact.fold({})`, /compact\.fold/],
		[`await memory.observe({ text: "x" })`, /memory\.observe/],
		[`await cache.hold({})`, /cache\.hold/],
		[`await thinking.set({ level: "high" })`, /thinking\.set/],
		[`await native.generateImages({})`, /native\.generateImages/],
		[`await extensions.openai_image({ prompt: "cat" })`, /extensions\.openai_image/],
		[`await extensions.codemode({ code: "1" })`, /extensions\.codemode/],
		[`await mcp.$call({ server: "github", tool: "push_files" })`, /mcp\.\$call/],
		[`await mcp.github.push_files({})`, /mcp\.github\.push_files/],
		[`await mcp["sb-direct"].create_skill({})`, /mcp\.sb-direct\.create_skill/],
		["const x = `${await pi.write({ path: 'a', text: 'b' })}`;", /pi\.write/],
		[`await pi.bash({ cmd: "timeout 10 hc --json run --bg investigator 'hi'" })`, /hc run/],
		[`await pi.bash({ cmd: "hc --json file write /tmp/x" })`, /hc file write/],
		[`await pi.bash({ cmd: "herdr-app shot /tmp/out.png" })`, /herdr-app shot/],
		[`await pi.bash({ cmd: "echo hi > /tmp/x" })`, /redirection/],
		[`await pi.bash({ cmd: "rm -rf /tmp/x" })`, /rm inside fabric_exec is off/],
		[`await pi.bash({ cmd: "sh -c 'hc file write /tmp/x'" })`, /hc file write/],
		[`await pi.bash({ cmd: "/usr/bin/env rm /tmp/x" })`, /rm inside fabric_exec is off/],
		[`await pi.bash({ cmd: "git diff --output=/tmp/x" })`, /git diff --output/],
		[`await pi.bash({ cmd: "git reflog expire --all" })`, /git reflog expire/],
		[`await pi.bash({ cmd: "sed 'w /tmp/out' file" })`, /sed inside fabric_exec is off/],
		[`await pi.bash({ cmd: "sed 's/a/b/e' file" })`, /sed inside fabric_exec is off/],
		['await pi.bash({ cmd: `awk \'{ print $1 > "/tmp/out" }\' file` })', /awk inside fabric_exec is off/],
		['await pi.bash({ cmd: `awk \'BEGIN { system("id") }\'` })', /awk inside fabric_exec is off/],
		['await pi.bash({ cmd: `awk "$PROG" README.md` })', /awk inside fabric_exec is off/],
		['await pi.bash({ cmd: `sed "s/a/$REPL/g" README.md` })', /sed inside fabric_exec is off/],
		['await pi.bash({ cmd: `sed -ne "$SCRIPT" README.md` })', /sed inside fabric_exec is off/],
		['await pi.bash({ cmd: `sh -c "$CMD"` })', /sh inside fabric_exec is off/],
		['await pi.bash({ cmd: `awk -v pat=$PAT \'$0 ~ pat { print $1 }\' README.md` })', /awk inside fabric_exec is off/],
		['await pi.bash({ cmd: `env -u $NAME git status` })', /env inside fabric_exec is off/],
		['await pi.bash({ cmd: `xargs sed -n \'1,5p\'` })', /xargs sed inside fabric_exec is off/],
		['await pi.bash({ cmd: `xargs -I{} sed \'s/a/{}/g\' README.md` })', /sed inside fabric_exec is off/],
		['await pi.bash({ cmd: `gh api -X POST repos/a/b` })', /gh api POST/],
		['await pi.bash({ cmd: `xargs -I{} -n 2 sed -n \'1,5p\'` })', /xargs inside fabric_exec is off/],
		['await pi.bash({ cmd: `xargs -n 2 -I{} sed -n \'1,5p\'` })', /xargs inside fabric_exec is off/],
		['await pi.bash({ cmd: `xargs -I{} --max-args=2 sed -n \'1,5p\'` })', /xargs inside fabric_exec is off/],
		['await pi.bash({ cmd: `git diff $OPTS` })', /git diff/],
		['await pi.bash({ cmd: `git diff "$OPT"` })', /git diff/],
		['await pi.bash({ cmd: `gh api "$OPT"` })', /gh api write/],
		['await pi.bash({ cmd: `gh api -fbody=hi repos/a/b/issues` })', /gh api write/],
		['await pi.bash({ cmd: `</dev/null rm /tmp/x` })', /input redirection/],
		['await pi.bash({ cmd: `2>&1 rm /tmp/x` })', /rm inside fabric_exec is off/],
		[String.raw`await pi.bash({ cmd: "r\\\nm /tmp/x" })`, /rm inside fabric_exec is off/],
		['await pi.bash({ cmd: "r\\\nm /tmp/x" })', /rm inside fabric_exec is off/],
		['await pi["\\x77rite"]({ path: "a.ts", text: "hi" })', /pi\.write/],
		['await pi.bash({ cmd: "\\x72m /tmp/x" })', /rm inside fabric_exec is off/],
		['await pi.bash({ cmd: "curl --libcurl /tmp/out.c https://example.com" })', /curl write/],
		['await pi.bash({ cmd: "curl --trace-ascii=/tmp/t https://example.com" })', /curl write/],
		['await pi.bash({ cmd: "tar -tf archive.tar --index-file=/tmp/idx" })', /tar write/],
		['await pi.bash({ cmd: "tar -tf archive.tar --checkpoint-action=exec=id" })', /tar write/],
		['await pi.bash({ cmd: "sort --compress-program=sh file" })', /compress-program/],
		['await pi.bash({ cmd: "python3 -v" })', /python3 inside fabric_exec is off/],
		['await pi.bash({ cmd: "make test" })', /make inside fabric_exec is off/],
		['await pi.bash({ cmd: "python3.12 -c 1" })', /python3\.12 inside fabric_exec is off/],
		['await pi.bash({ cmd: \'curl -q -H "$@" https://example.com\' })', /curl write/],
		['await pi.bash({ cmd: \'curl -q -H "${arr[@]}" https://example.com\' })', /curl write/],
		['await pi.bash({ cmd: \'curl -H "$HEADER" https://example.com\' })', /curl write/],
		['await pi.bash({ cmd: \'TAR_OPTIONS="--checkpoint-action=exec=id" tar -tf archive.tar\' })', /TAR_OPTIONS=/],
		['await pi.bash({ cmd: \'env TAR_OPTIONS="--checkpoint-action=exec=id" tar -tf archive.tar\' })', /TAR_OPTIONS=/],
		['await pi.bash({ cmd: getCmd() })', /dynamic pi\.bash/],
		// Pass 9: both-layer enforcement for local paths, brace expansion, file abbreviations, bare yarn, git filters/ext-diff/textconv, and zsh.
		['await pi.bash({ cmd: "./cat README.md" })', /\.\/cat inside fabric_exec is off/],
		['await pi.bash({ cmd: "./env git log -1" })', /\.\/env inside fabric_exec is off/],
		['await pi.bash({ cmd: "uniq {input.txt,output.txt}" })', /brace expansion/],
		['await pi.bash({ cmd: "uniq {a..b}" })', /brace expansion/],
		['await pi.bash({ cmd: "file --comp" })', /file inside fabric_exec is off/],
		['await pi.bash({ cmd: "yarn" })', /yarn inside fabric_exec is off/],
		['await pi.bash({ cmd: "git cat-file --filters HEAD:README.md" })', /git cat-file --filters/],
		['await pi.bash({ cmd: "git diff" })', /git diff \(requires --no-ext-diff --no-textconv\)/],
		['await pi.bash({ cmd: "git show HEAD" })', /git show \(requires --no-ext-diff --no-textconv\)/],
		['await pi.bash({ cmd: "git log -p -1" })', /git log \(requires --no-ext-diff --no-textconv\)/],
		['await pi.bash({ cmd: "git blame README.md" })', /git blame \(requires --no-textconv\)/],
		['await pi.bash({ cmd: "zsh -c \'git status\'" })', /zsh inside fabric_exec is off/],
		// Finding 1: mutating Fabric actions rejected at Layer 2.
		[`await agents.export({ id: "a1" })`, /agents\.export/],
		[`await state.verify({})`, /state\.verify/],
		[`await state.checkGoal({})`, /state\.checkGoal/],
		[`await tools.call({ ref: "agents.export", args: {} })`, /tools\.call\(agents\.export\)/],
		[`await tools.call({ ref: "state.verify", args: {} })`, /tools\.call\(state\.verify\)/],
		[`await tools.call({ ref: "state.checkGoal", args: {} })`, /tools\.call\(state\.checkGoal\)/],
		[`await pi.powershell({ command: "Get-ChildItem" })`, /pi\.powershell/],
		// Finding 2: ambiguous tools.call argument objects (duplicate ref, spread, computed key, getter, extra args).
		[`await tools.call({ ref: "tasks.list", ref: "pi.write" })`, /dynamic ref/],
		[`await tools.call({ ref: "tasks.list", ...override })`, /dynamic ref/],
		[`await tools.call({ ...override, ref: "tasks.list" })`, /dynamic ref/],
		[`await tools.call({ ref: "tasks.list", ["re" + "f"]: "pi.write" })`, /dynamic ref/],
		[`await tools.call({ ref: "tasks.list", ["ref"]: "pi.write" })`, /dynamic ref/],
		[`await tools.call({ ref: "tasks.list", get ref() { return "pi.write"; } })`, /dynamic ref/],
		[`await tools.call({ ref: "tasks.list" }, extra)`, /dynamic ref/],
	];
	for (const [code, re] of blockedSnippets) {
		assert.match(fabricExecWriteBlock(code, undefined, helperEnv) ?? "", re, `expected block for: ${code}`);
	}

	const longPadding = "x".repeat(300);
	assert.match(fabricExecWriteBlock(`await tools.call({ args: { note: "${longPadding}" }, ref: "state.transition" })`) ?? "", /tools\.call\(state\.transition\)/);
	assert.match(fabricExecWriteBlock(`await tools.call({ ref: r, args: {} })`) ?? "", /dynamic ref/);
	assert.match(fabricExecWriteBlock("await tools.call({ ref: `agents.${op}`, args: {} })") ?? "", /dynamic ref/);
	assert.match(fabricExecWriteBlock(`await tools.call({ ref: "pi.bash", args: { cmd: "hc --json file write /tmp/x" } })`) ?? "", /hc file write/);
	assert.match(fabricExecWriteBlock(`await pi.bash({ cmd: π.cmd })`, { cmd: "hc send t4xz hi" }) ?? "", /hc send/);
	assert.match(fabricExecWriteBlock(`await pi.bash({ cmd: π.cmd })`, { cmd: "rm -rf /tmp/x" }) ?? "", /rm inside fabric_exec is off/);

	assert.equal(helperToolBlock("fabric_exec", ["fabric_exec"], { code: `await state.transition({ event: "x" })` })?.block, true);
	assert.equal(helperToolBlock("bash", ["bash"], { command: "hc --json file write /tmp/x" })?.block, true);
	assert.equal(helperToolBlock("bash", ["bash"], { command: "echo hi > /tmp/x" })?.block, true);
	assert.equal(helperToolBlock("bash", ["bash"], { command: "rg 'hc run' README.md && hc --json ls --all" }), undefined);

	// Recursion lock: better.verify is pure read-only while better.deepen and better.check_brief are blocked.
	assert.equal(fabricExecWriteBlock(`await better.verify({ original: "a", rewritten: "b", kind: "brief" })`), undefined);
	assert.equal(fabricExecWriteBlock(`await tools.call({ ref: "better.verify", args: {} })`), undefined);
	for (const blockedBetter of [
		`await better.deepen({ prompt: "x" })`,
		`await better.check_brief({ brief: "x" })`,
		`const b = better; await b.deepen({})`,
		`const { deepen } = better; await deepen({})`,
		`await globalThis.better.check_brief({ brief: "x" })`,
		`await fabric.better.deepen({ prompt: "x" })`,
		`await tools.call({ ref: "better.deepen", args: {} })`,
		`await tools.call({ ref: "better.check_brief", args: {} })`,
	]) {
		assert.ok(fabricExecWriteBlock(blockedBetter), `expected block for: ${blockedBetter}`);
	}
});

test("better.audit_request is pure read-only in both layers; LLM recursion stays blocked", () => {
	for (const ref of ["better.verify", "better.audit_request"]) {
		assert.ok(fabricPolicyAllowedRefs().includes(ref));
		assert.ok(buildHelperFabricHostPolicy().allowedRefs.includes(ref));
		assert.equal(isReadOnlyFabricRef(ref), true);
		for (const code of [
			`await ${ref}({})`,
			`await globalThis.${ref}({})`,
			`await fabric.${ref}({})`,
			`await tools.call({ ref: "${ref}", args: {} })`,
		]) assert.equal(fabricExecWriteBlock(code), undefined, code);
	}
	for (const ref of ["better.check_brief", "better.deepen"]) {
		assert.equal(fabricPolicyAllowedRefs().includes(ref), false);
		assert.equal(buildHelperFabricHostPolicy().allowedRefs.includes(ref), false);
		assert.equal(isReadOnlyFabricRef(ref), false);
		for (const code of [
			`await ${ref}({})`,
			`await globalThis.${ref}({})`,
			`await fabric.${ref}({})`,
			`await tools.call({ ref: "${ref}", args: {} })`,
			`const { ${ref.split(".")[1]} } = better;`,
		]) assert.ok(fabricExecWriteBlock(code), code);
	}
});

test("host-policy inspection reports cap overflow without changing the v1 wire shape", () => {
	const normal = inspectHelperFabricHostPolicy(["read", "bash", "edit", "write"]);
	assert.equal(normal.truncatedDeniedTools, 0);
	assert.equal(normal.truncatedAllowedRefs, 0);
	assert.deepEqual(Object.keys(normal.policy).sort(), ["allowedRefs", "deniedTools", "owner", "reason"]);
	assert.deepEqual(normal.policy, buildHelperFabricHostPolicy(["read", "bash", "edit", "write"]));
	assert.deepEqual(inspectHelperFabricHostPolicy().policy, buildHelperFabricHostPolicy());

	const active = Array.from({ length: 300 }, (_, i) => `custom_mutator_${i}`);
	const overflow = inspectHelperFabricHostPolicy([...active, ...active, "read", "invalid.name"]);
	assert.ok(overflow.truncatedDeniedTools > 0);
	assert.equal(overflow.truncatedDeniedTools, 300 + normal.policy.deniedTools.length - 256);
	assert.equal(overflow.truncatedAllowedRefs, 0);
	assert.equal(overflow.policy.deniedTools.length, 256);
	assert.ok(overflow.policy.allowedRefs.length <= 256);
	assert.deepEqual(overflow.policy, buildHelperFabricHostPolicy(active));
	assert.deepEqual(overflow.policy.allowedRefs, fabricPolicyAllowedRefs());
});

test("lexical bindings permit destructuring, parameters, loops, catch, and typed locals", () => {
	const allowed = [
		`const [prewalk, state] = await Promise.all([pi.read("a"), pi.read("b")]); return { prewalk, state };`,
		`const { prewalk, tools } = obj; return [prewalk, tools];`,
		`const { prewalk } = someObj; return prewalk;`,
		`const { a: state } = obj; return state;`,
		`const { a: tools } = obj; return tools;`,
		`const { state } = obj; return state;`,
		`const { a: { agents }, b: [state] } = obj; return [agents, state];`,
		`const { read } = pi; return await read("a");`,
		`function inspect(state: unknown, { agents }: { agents: string }) { return [state, agents]; }`,
		`function inspect(state: State, { prewalk }, [tools]): void { console.log(state, prewalk, tools); }`,
		`const inspect = function(state: State) { return state; };`,
		`function inspect(state: State): { value: State } { return { value: state }; }`,
		`items.map((state) => state.name)`,
		`items.map(state => state.name)`,
		`items.map((state: State, { prewalk }: { prewalk: string }) => [state, prewalk])`,
		`items.map(state => { return state.name; })`,
		`for (const state of items) { console.log(state); }`,
		`for (let state in items) console.log(state);`,
		`for (var state of items) if (ready) { console.log(state); } else console.log(state);`,
		`for (let state = 0; state < 2; state++) console.log(state);`,
		`try { await pi.read("a"); } catch (state) { return String(state); }`,
		`const state: State = await pi.read("a"); return state;`,
		`const state: Map<string, State> = new Map(); return state;`,
		`let state = {}; const [prewalk] = [state]; return prewalk;`,
		`var state = {}; return state;`,
		`const state = await pi.read("a")\nreturn state;`,
	];
	for (const code of allowed) assert.equal(fabricExecWriteBlock(code), undefined, code);
});

test("lexical shadowing never leaks from blocks, functions, arrows, loops, or catch", () => {
	const blocked = [
		`{ const agents = {}; } await agents.spawn({ task: "x" });`,
		`{ let agents = {}; } await agents.spawn({ task: "x" });`,
		`{ var agents = {}; } await agents.spawn({ task: "x" });`,
		`function f() { const agents = {}; } await agents.spawn({ task: "x" });`,
		`function f(agents) { return agents; } await agents.spawn({ task: "x" });`,
		`const fn = function agents() {}; await agents.spawn({ task: "x" });`,
		`const fn = (agents: unknown) => agents; await agents.spawn({ task: "x" });`,
		`const fn = agents => agents; await agents.spawn({ task: "x" });`,
		`const fn = agents => { return agents; }; await agents.spawn({ task: "x" });`,
		`items.map(agents => agents); await agents.spawn({ task: "x" });`,
		`const xs = [agents => agents, agents.spawn({ task: "x" })];`,
		`const obj = { f: agents => agents, next: agents.spawn({ task: "x" }) };`,
		`const f = (state) => state; await state.transition({ event: "x" });`,
		`for (const agents of items) { console.log(agents); } await agents.spawn({ task: "x" });`,
		`for (let agents in items) console.log(agents); await agents.spawn({ task: "x" });`,
		`for (let agents = {}; ready;) console.log(agents); await agents.spawn({ task: "x" });`,
		`for (const agents of items) if (ready) { console.log(agents); } await agents.spawn({ task: "x" });`,
		`for (const agents of items) console.log(agents)\nawait agents.spawn({ task: "x" });`,
		`for (const agents of items) agents.value = 1\nagents.spawn({ task: "x" });`,
		`for (const agents of items) try { console.log(agents); } catch {} await agents.spawn({ task: "x" });`,
		`for (const agents of items) switch (ready) { default: console.log(agents); } await agents.spawn({ task: "x" });`,
		`for (const agents of items) do { console.log(agents); } while (ready); await agents.spawn({ task: "x" });`,
		`try {} catch (agents) { console.log(agents); } await agents.spawn({ task: "x" });`,
		`{ const { agents } = obj; } await agents.spawn({ task: "x" });`,
		`{ const agents = {}; await globalThis.agents.spawn({ task: "x" }); }`,
		`{ const agents = {}; await fabric.agents.spawn({ task: "x" }); }`,
	];
	for (const code of blocked) assert.ok(fabricExecWriteBlock(code), code);
});

test("initializers and defaults are inspected before their binding enters scope", () => {
	const blocked = [
		`const agents = agents;`,
		`let agents = agents;`,
		`var agents = agents;`,
		`const a = agents; await a.spawn({});`,
		`const agents = fabric.agents;`,
		`const agents = globalThis.agents;`,
		`const [x] = [agents];`,
		`const [agents] = [agents];`,
		`const { spawn } = agents;`,
		`const { ...rest } = agents;`,
		`const { write } = pi;`,
		`const { agents = agents } = obj;`,
		`const [agents = agents] = obj;`,
		`const state: State = state;`,
		`function f(agents = agents) { return agents; }`,
		`const f = (agents = agents) => agents;`,
		`for (const agents of agents) console.log(agents);`,
		`const state = await pi.read("a"), agents = agents;`,
		`const f = ready ? fn(agents) : state => state;`,
		`const f = ready ? (agents) : state => state;`,
		`const f = (x): agents => agents.spawn({});`,
		`const f = (x): (agents) => agents.spawn({});`,
		`const f = (x): typeof agents => agents.spawn({});`,
		`const f = (x): () => agents => agents.spawn({});`,
		`const f = (x): () => (agents) => agents.spawn({});`,
	];
	for (const code of blocked) assert.ok(fabricExecWriteBlock(code), code);
});

test("git remote permits only inspection, including inside guarded Fabric shell calls", () => {
	for (const command of [
		"git remote", "git remote -v", "git remote --verbose", "git remote -v --verbose",
		"git remote show origin", "git remote get-url origin", "git -C repo remote get-url --all origin",
	]) {
		assert.equal(shellWriteBlock(command), undefined, command);
		assert.equal(fabricExecWriteBlock(`await pi.bash({ command: ${JSON.stringify(command)} })`), undefined, command);
	}
	for (const command of [
		"git remote add origin x", "git remote set-url origin x", "git remote remove origin",
		"git remote rm origin", "git remote prune origin", "git remote rename a b",
		"git remote set-head origin main", "git remote set-branches origin main", "git remote update",
		"git remote -v add origin x", "git -C repo remote set-url origin x",
	]) {
		assert.match(shellWriteBlock(command) ?? "", /^git remote/, command);
		assert.ok(fabricExecWriteBlock(`await pi.bash({ command: ${JSON.stringify(command)} })`), command);
	}
});

test("parseFabricPayloads accepts object and JSON object payloads and rejects arrays/scalars", () => {
	assert.deepEqual(parseFabricPayloads({ a: "x" }), { map: { a: "x" }, asJsonString: false });
	assert.deepEqual(parseFabricPayloads('{"a":"x"}'), { map: { a: "x" }, asJsonString: true });
	assert.equal(parseFabricPayloads("[1,2]"), undefined);
	assert.equal(parseFabricPayloads("[1,2]"), undefined);
	assert.equal(parseFabricPayloads("not json"), undefined);
	assert.equal(parseFabricPayloads(null), undefined);
	assert.equal(parseFabricPayloads(5), undefined);
});

test("stripJsStringsAndComments keeps template expressions and drops string/comment mentions", () => {
	const source = `const comment = "pi.write"; // pi.edit
		const re = /pi\\.write/;
		const result = ` + "`${await pi.read('/x')} pi.write`" + `;
		return result;`;
	const stripped = stripJsStringsAndComments(source);
	assert.match(stripped, /pi\.read/);
	assert.equal(stripped.includes("pi.write"), false);
	assert.equal(stripped.includes("pi.edit"), false);
});

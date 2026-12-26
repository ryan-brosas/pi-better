export const HELPER_ENV = "PI_BETTER_HELPER";

const HELPER_STRIPPED_ENV_VARS = [
	"HC_TERMINAL_ID",
	"HERDR_PANE_ID",
	"TAR_OPTIONS",
	"RIPGREP_CONFIG_PATH",
	"GREP_OPTIONS",
	"GZIP",
	"BZIP",
	"BZIP2",
	"XZ_OPT",
	"XZ_DEFAULTS",
	"CURL_HOME",
	"AWKPATH",
	"AWKLIBPATH",
	"BASH_ENV",
	"ENV",
	"ZDOTDIR",
	"CDPATH",
	"LESSOPEN",
	"LESSCLOSE",
	"GIT_CONFIG",
	"GIT_CONFIG_GLOBAL",
	"GIT_CONFIG_SYSTEM",
	"GIT_CONFIG_NOSYSTEM",
	"GIT_CONFIG_PARAMETERS",
	"GIT_CONFIG_COUNT",
	"GIT_EXTERNAL_DIFF",
	"GIT_ATTR_SOURCE",
	"GIT_ATTR_NOSYSTEM",
	"GIT_EXEC_PATH",
	"GIT_SSH_COMMAND",
	"GIT_SSH",
	"GIT_ASKPASS",
	"GIT_EDITOR",
	"GIT_SEQUENCE_EDITOR",
] as const;

const TRUSTED_HELPER_GIT_CONFIG = [
	["core.fsmonitor", "false"],
	["core.pager", "cat"],
	["core.sshCommand", "false"],
	["gpg.program", "false"],
	["core.attributesFile", "/dev/null"],
	["stash.showPatch", "false"],
] as const;

const SAFE_GIT_CLI_CONFIGS = new Set<string>(TRUSTED_HELPER_GIT_CONFIG.map(([k, v]) => `${k}=${v}`));

/** Builds the controlled subprocess environment for disposable /better helpers. */
export function buildHelperEnv(baseEnv: Readonly<Record<string, string | undefined>> = process.env): Record<string, string | undefined> {
	const helperEnv: Record<string, string | undefined> = { ...baseEnv, [HELPER_ENV]: "1" };
	for (const key of HELPER_STRIPPED_ENV_VARS) delete helperEnv[key];
	for (const key of Object.keys(helperEnv)) {
		if (/^GIT_CONFIG_(?:KEY|VALUE)_\d+$/.test(key)) delete helperEnv[key];
	}
	helperEnv.PAGER = "cat";
	helperEnv.GIT_PAGER = "cat";
	helperEnv.GH_PAGER = "cat";
	helperEnv.GIT_CONFIG_NOSYSTEM = "1";
	helperEnv.GIT_CONFIG_GLOBAL = "/dev/null";
	helperEnv.GIT_ATTR_NOSYSTEM = "1";
	helperEnv.GIT_CONFIG_COUNT = String(TRUSTED_HELPER_GIT_CONFIG.length);
	for (let i = 0; i < TRUSTED_HELPER_GIT_CONFIG.length; i++) {
		helperEnv[`GIT_CONFIG_KEY_${i}`] = TRUSTED_HELPER_GIT_CONFIG[i][0];
		helperEnv[`GIT_CONFIG_VALUE_${i}`] = TRUSTED_HELPER_GIT_CONFIG[i][1];
	}
	return helperEnv;
}
// Read-only core tools, Pi Fabric full-code mode (guarded by fabricExecWriteBlock), and read-only navigation/research
// extensions stay enabled so the helper can read real code and runtime state without changing files or spawning actors or Herdr sessions.
export const HELPER_TOOLS = [
	"read",
	"grep",
	"find",
	"ls",
	"bash",
	"fabric_exec",
	"codemode",
	"fovea_sketch",
	"fovea_focus",
	"fovea_dwell",
	"fovea_impact",
	"contour_review",
	"web_search",
	"web_fetch",
	"openai_websearch",
];
export const FABRIC_HOST_POLICY_EVENT = "pi-fabric:host-policy:v1";
const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

// Default-deny read-only allowlists grounded in live `tools.list()` across all 19 Pi Fabric providers.
const FABRIC_READONLY_METHODS: Readonly<Record<string, ReadonlySet<string>>> = {
	pi: new Set(["read", "grep", "find", "ls", "bash"]),
	extensions: new Set([
		"fovea_sketch",
		"fovea_focus",
		"fovea_dwell",
		"fovea_impact",
		"contour_review",
		"web_search",
		"web_fetch",
		"openai_websearch",
		"tool_search",
		"list_mcp_resources",
		"list_mcp_resource_templates",
		"read_mcp_resource",
		"mcp__gdp_wired__check_change",
		"mcp__gdp_wired__prove",
		"mcp__gdp_wired__status",
		"mcp__gdp_wired__suggest",
		"mcp__gdp_wired__why_not",
	]),
	agents: new Set([
		"wait",
		"join",
		"status",
		"list",
		"members",
		"self",
		"main",
		"sessions",
		"departed",
		"definitions",
		"peers",
		"subscriptions",
		"models",
		"diff",
		"actorStatus",
		"actors",
		"messages",
		"log",
		"jobs",
		"job",
		"schedules",
	]),
	mesh: new Set(["self", "scheduled", "grants", "read", "members", "get", "list"]),
	state: new Set(["get", "history", "complexity"]),
	tasks: new Set(["list", "get", "wait", "read", "watch", "external"]),
	sessions: new Set(["read", "status", "wait", "events", "list"]),
	jev: new Set(["decisionProviders", "models", "status", "wait", "join"]),
	programs: new Set(["list", "get"]),
	schema: new Set(["status"]),
	components: new Set(["list", "status", "graph", "describe", "plan"]),
	decisions: new Set(["list", "wait"]),
	compact: new Set(["status", "pressure"]),
	memory: new Set(["recall", "expand", "outline", "sessions", "observations"]),
	cache: new Set(["status"]),
	thinking: new Set(["status"]),
	native: new Set(["getModelsOfType", "getAvailableOfType", "getModelOfType", "classify", "load"]),
	models: new Set(["getModelsOfType", "getAvailableOfType", "getModelOfType", "classify", "load"]),
	prewalk: new Set(["status"]),
	factory: new Set(["jobs", "job", "list", "status", "schedules"]),
	better: new Set(["verify", "audit_request"]),
	tools: new Set(["providers", "catalog", "list", "search", "describe", "models"]),
};

const FABRIC_PROVIDERS = new Set([...Object.keys(FABRIC_READONLY_METHODS), "mcp"]);
const MCP_META_READONLY = new Set(["$servers", "$search"]);

const SOURCEBOT_READONLY = new Set([
	"grep",
	"glob",
	"get_diff",
	"list_commits",
	"get_commit",
	"get_blame",
	"get_line_history",
	"get_commit_pull_requests",
	"get_pull_request",
	"list_branches",
	"list_repos",
	"read_file",
	"list_tree",
	"find_symbol_definitions",
	"find_symbol_references",
	"list_skills",
	"list_language_models",
	"list_language_model_modes",
	"ask_codebase",
]);

const MCP_READONLY_TOOLS: Readonly<Record<string, ReadonlySet<string>>> = {
	openviking: new Set([
		"list_users",
		"list_groups",
		"get_acl",
		"privacy_tree",
		"privacy_resolve",
		"find_mcp_tools",
		"find",
		"search",
		"rule_search",
		"read",
		"download",
		"list",
		"tree",
		"list_watches",
		"grep",
		"glob",
		"health",
	]),
	sourcebot: SOURCEBOT_READONLY,
	"sb-direct": SOURCEBOT_READONLY,
	sb_direct: SOURCEBOT_READONLY,
	context7: new Set(["resolve-library-id", "resolve_library_id", "query-docs", "query_docs"]),
	exa: new Set(["web_search_exa", "web_fetch_exa"]),
	github: new Set([
		"search_repositories",
		"get_file_contents",
		"list_commits",
		"list_issues",
		"search_code",
		"search_issues",
		"search_users",
		"get_issue",
		"get_pull_request",
		"list_pull_requests",
		"get_pull_request_files",
		"get_pull_request_status",
		"get_pull_request_comments",
		"get_pull_request_reviews",
	]),
};

// Default-deny read-only allowlists grounded in live `hc --help`, `hc {file,server,machine} --help`, and `herdr-app --help`.
const HC_READONLY_FLAGS = new Set(["-h", "--help", "-V", "--version", "--skill", "--licenses"]);
const HC_GLOBAL_BOOL_FLAGS = new Set(["--json"]);
const HC_READONLY_SUBCOMMANDS = new Set(["ls", "get", "read", "wait", "templates", "events", "schema", "help"]);
const HC_NESTED_READONLY: Readonly<Record<string, ReadonlySet<string>>> = {
	file: new Set(["read", "help", "-h", "--help"]),
	server: new Set(["status", "help", "-h", "--help"]),
	machine: new Set(["ls", "help", "-h", "--help"]),
};
const HERDR_APP_READONLY = new Set(["ls", "status", "commands", "check", "help", "-h", "--help", "-V", "--version", "--skill"]);

// Default-deny read-only allowlists grounded in live `reflex --help`, `ovnfs`, and `supercomputer`.
const REFLEX_READONLY_FLAGS = new Set(["-h", "--help", "-V", "--version"]);
const REFLEX_READONLY_SUBCOMMANDS = new Set(["id", "template", "where", "list", "permissions", "help"]);
const REFLEX_NESTED_READONLY: Readonly<Record<string, ReadonlySet<string>>> = {
	gate: new Set(["log", "deferred", "state", "help", "-h", "--help"]),
	machine: new Set(["ls", "state", "help", "-h", "--help"]),
	lane: new Set(["ls", "help", "-h", "--help"]),
	profile: new Set(["ls", "help", "-h", "--help"]),
	keys: new Set(["status", "help", "-h", "--help"]),
	home: new Set(["ls", "machines", "help", "-h", "--help"]),
};
const OVNFS_READONLY = new Set(["-h", "--help", "-V", "--version", "ls", "list", "status", "info", "path", "help"]);
const SUPERCOMPUTER_READONLY = new Set(["-h", "--help", "-V", "--version", "ls", "list", "status", "ps", "logs", "help"]);

export function isReadOnlyFabricRef(ref: string): boolean {
	const parts = ref.split(".");
	if (parts.length === 2) {
		const [provider, method] = parts;
		if (provider === "mcp") return MCP_META_READONLY.has(method);
		return Boolean(FABRIC_READONLY_METHODS[provider]?.has(method));
	}
	if (parts.length === 3) {
		const [root, mid, leaf] = parts;
		if (root === "mcp") return Boolean(MCP_READONLY_TOOLS[mid]?.has(leaf));
		if (root === "tools" && mid === "models") return Boolean(FABRIC_READONLY_METHODS.models.has(leaf));
	}
	return false;
}

const AGY_MUTATING_TOOLS = new Set(["agy_bash", "agy_write", "agy_edit", "agy_tool"]);
const DEFAULT_NON_HELPER_TOOLS = [
	"edit",
	"write",
	"powershell",
	"codemode",
	"openai_image",
	"apply_patch",
	...AGY_MUTATING_TOOLS,
];

const HOST_POLICY_TOOL_RE = /^[A-Za-z0-9_-]+$/;
const HOST_POLICY_REF_RE = /^[a-z][a-z0-9_-]*\.(?:\*|[^\s*]+(?:\.\*)?)$/;
const MAX_HOST_POLICY_NAMES = 256;
// pi.* and extensions.* replay Pi tool_call hooks, so Fabric host policy only needs allowedRefs outside them.
const HOOKED_FABRIC_PROVIDERS = new Set(["pi", "extensions"]);

/** Every non-hook Fabric provider action the helper may reach, matching the read-only allowlists above. */
function allFabricPolicyAllowedRefs(): string[] {
	const refs = new Set<string>();
	for (const [provider, methods] of Object.entries(FABRIC_READONLY_METHODS)) {
		if (HOOKED_FABRIC_PROVIDERS.has(provider)) continue;
		for (const method of methods) refs.add(`${provider}.${method}`);
	}
	for (const method of FABRIC_READONLY_METHODS.models) refs.add(`tools.models.${method}`);
	for (const method of MCP_META_READONLY) refs.add(`mcp.${method}`);
	for (const [server, tools] of Object.entries(MCP_READONLY_TOOLS)) {
		for (const tool of tools) refs.add(`mcp.${server}.${tool}`);
	}
	return [...refs].filter((ref) => HOST_POLICY_REF_RE.test(ref)).sort();
}

export function fabricPolicyAllowedRefs(): string[] {
	return allFabricPolicyAllowedRefs().slice(0, MAX_HOST_POLICY_NAMES);
}

export interface FabricHostPolicyV1 {
	owner: string;
	reason: string;
	deniedTools: string[];
	allowedRefs: string[];
}

/**
 * Layer 1 read-only boundary for Pi Fabric: default-deny outside the helper's read-only allowlists.
 * Pass the chat's active tool names so every non-helper tool is denied in `pi.*` and `extensions.*`.
 */
export function buildHelperFabricHostPolicy(activeTools: readonly string[] = []): FabricHostPolicyV1 {
	return inspectHelperFabricHostPolicy(activeTools).policy;
}

/** Inspect cap overflow without adding fields to Pi Fabric's sealed v1 wire shape. */
export function inspectHelperFabricHostPolicy(activeTools: readonly string[] = []): {
	policy: FabricHostPolicyV1;
	truncatedDeniedTools: number;
	truncatedAllowedRefs: number;
} {
	const deniedTools = [...new Set([...DEFAULT_NON_HELPER_TOOLS, ...activeTools])]
		.filter((tool) => !HELPER_TOOLS.includes(tool) && HOST_POLICY_TOOL_RE.test(tool))
		.sort();
	const allowedRefs = allFabricPolicyAllowedRefs();
	return {
		policy: {
			owner: "pi-better",
			reason: "the helper only reads files and runs read-only commands",
			deniedTools: deniedTools.slice(0, MAX_HOST_POLICY_NAMES),
			allowedRefs: allowedRefs.slice(0, MAX_HOST_POLICY_NAMES),
		},
		truncatedDeniedTools: Math.max(0, deniedTools.length - MAX_HOST_POLICY_NAMES),
		truncatedAllowedRefs: Math.max(0, allowedRefs.length - MAX_HOST_POLICY_NAMES),
	};
}

export const FabricHostPolicyV1 = buildHelperFabricHostPolicy;

type JsTokenKind = "ident" | "string" | "template" | "punct" | "other";
interface JsToken {
	kind: JsTokenKind;
	value: string;
	lineBreakBefore?: boolean;
}

const REGEX_PREV_KEYWORDS = new Set(["return", "typeof", "in", "of", "case", "throw", "new", "void", "delete", "await", "yield"]);
const REGEX_PREV_PUNCTS = new Set(["(", "[", "{", ",", ";", ":", "=", "!", "?", "&", "|", "^", "+", "-", "*", "%", "<", ">", "~", "=>"]);

function canStartRegex(prev: JsToken | undefined): boolean {
	if (!prev) return true;
	if (prev.kind === "ident") return REGEX_PREV_KEYWORDS.has(prev.value);
	if (prev.kind === "punct") return REGEX_PREV_PUNCTS.has(prev.value);
	return false;
}

function decodeJsEscape(code: string, i: number): { text: string; next: number } {
	const esc = code[i + 1];
	if (esc === undefined) return { text: "", next: i + 1 };
	if (esc === "\n" || esc === "\u2028" || esc === "\u2029") return { text: "", next: i + 2 };
	if (esc === "\r") return { text: "", next: code[i + 2] === "\n" ? i + 3 : i + 2 };
	if (esc === "n") return { text: "\n", next: i + 2 };
	if (esc === "t") return { text: "\t", next: i + 2 };
	if (esc === "r") return { text: "\r", next: i + 2 };
	if (esc === "b") return { text: "\b", next: i + 2 };
	if (esc === "f") return { text: "\f", next: i + 2 };
	if (esc === "v") return { text: "\v", next: i + 2 };
	if (esc === "0" && !/[0-9]/.test(code[i + 2] ?? "")) return { text: "\0", next: i + 2 };
	if (esc === "x" && /^[0-9a-fA-F]{2}/.test(code.slice(i + 2, i + 4))) {
		return { text: String.fromCharCode(parseInt(code.slice(i + 2, i + 4), 16)), next: i + 4 };
	}
	if (esc === "u") {
		if (code[i + 2] === "{") {
			const end = code.indexOf("}", i + 3);
			const hex = end > i + 3 ? code.slice(i + 3, end) : "";
			if (/^[0-9a-fA-F]+$/.test(hex)) {
				const cp = parseInt(hex, 16);
				if (cp <= 0x10ffff) return { text: String.fromCodePoint(cp), next: end + 1 };
			}
		} else if (/^[0-9a-fA-F]{4}/.test(code.slice(i + 2, i + 6))) {
			return { text: String.fromCharCode(parseInt(code.slice(i + 2, i + 6), 16)), next: i + 6 };
		}
	}
	return { text: esc, next: i + 2 };
}

function readJsString(code: string, start: number, quote: "'" | '"'): { value: string; next: number } {
	let i = start + 1;
	let value = "";
	while (i < code.length) {
		const ch = code[i];
		if (ch === "\\") {
			const decoded = decodeJsEscape(code, i);
			value += decoded.text;
			i = decoded.next;
			continue;
		}
		if (ch === quote) return { value, next: i + 1 };
		value += ch;
		i++;
	}
	return { value, next: i };
}

function readJsTemplateChunk(code: string, start: number): { value: string; next: number; hasExpr: boolean } {
	let i = start;
	let value = "";
	while (i < code.length) {
		const ch = code[i];
		if (ch === "\\") {
			const decoded = decodeJsEscape(code, i);
			value += decoded.text;
			i = decoded.next;
			continue;
		}
		if (ch === "$" && code[i + 1] === "{") return { value, next: i + 2, hasExpr: true };
		if (ch === "`") return { value, next: i + 1, hasExpr: false };
		value += ch;
		i++;
	}
	return { value, next: i, hasExpr: false };
}

function readJsRegexEnd(code: string, start: number): number {
	let i = start + 1;
	let inClass = false;
	while (i < code.length) {
		const ch = code[i];
		if (ch === "\\") {
			i += 2;
			continue;
		}
		if (ch === "[") inClass = true;
		else if (ch === "]") inClass = false;
		else if (ch === "/" && !inClass) {
			i++;
			while (i < code.length && /[a-z]/i.test(code[i])) i++;
			return i;
		}
		if (ch === "\n") return i;
		i++;
	}
	return i;
}

function tokenizeJs(code: string): { tokens: JsToken[]; strings: string[]; stripped: string } {
	const tokens: JsToken[] = [];
	const strings: string[] = [];
	let stripped = "";
	const templateDepths: number[] = [];
	let lineBreakBefore = false;
	const push = (token: JsToken): void => {
		tokens.push({ ...token, lineBreakBefore });
		lineBreakBefore = false;
	};
	let i = 0;
	const n = code.length;

	while (i < n) {
		const ch = code[i];
		const next = code[i + 1];

		if (/\s/.test(ch)) {
			if (ch === "\n" || ch === "\r") lineBreakBefore = true;
			stripped += ch;
			i++;
			continue;
		}
		if (ch === "/" && next === "/") {
			i += 2;
			while (i < n && code[i] !== "\n") i++;
			continue;
		}
		if (ch === "/" && next === "*") {
			i += 2;
			while (i < n && !(code[i] === "*" && code[i + 1] === "/")) {
				if (code[i] === "\n" || code[i] === "\r") lineBreakBefore = true;
				i++;
			}
			i += 2;
			stripped += " ";
			continue;
		}
		if (ch === "/" && canStartRegex(tokens.at(-1))) {
			i = readJsRegexEnd(code, i);
			push({ kind: "other", value: "/regex/" });
			stripped += " /regex/ ";
			continue;
		}
		if (ch === "'" || ch === '"') {
			const res = readJsString(code, i, ch);
			strings.push(res.value);
			push({ kind: "string", value: res.value });
			stripped += '""';
			i = res.next;
			continue;
		}
		if (ch === "`") {
			const chunk = readJsTemplateChunk(code, i + 1);
			if (chunk.value) strings.push(chunk.value);
			if (chunk.hasExpr) {
				templateDepths.push(1);
				push({ kind: "template", value: chunk.value });
				push({ kind: "punct", value: "(" });
				stripped += " ( ";
			} else {
				push({ kind: "string", value: chunk.value });
				stripped += '""';
			}
			i = chunk.next;
			continue;
		}
		if (templateDepths.length > 0 && (ch === "{" || ch === "}")) {
			if (ch === "{") {
				templateDepths[templateDepths.length - 1]++;
				push({ kind: "punct", value: "{" });
				stripped += "{";
				i++;
				continue;
			}
			templateDepths[templateDepths.length - 1]--;
			if (templateDepths[templateDepths.length - 1] === 0) {
				templateDepths.pop();
				push({ kind: "punct", value: ")" });
				stripped += " ) ";
				const chunk = readJsTemplateChunk(code, i + 1);
				if (chunk.value) strings.push(chunk.value);
				if (chunk.hasExpr) {
					templateDepths.push(1);
					push({ kind: "template", value: chunk.value });
					push({ kind: "punct", value: "(" });
					stripped += " ( ";
				}
				i = chunk.next;
				continue;
			}
		}
		if (/[\p{ID_Start}$_]/u.test(ch)) {
			let end = i + 1;
			while (end < n && /[\p{ID_Continue}$_]/u.test(code[end])) end++;
			const ident = code.slice(i, end);
			push({ kind: "ident", value: ident });
			stripped += ident;
			i = end;
			continue;
		}
		if (ch === "?" && next === "." && !/\d/.test(code[i + 2] ?? "")) {
			push({ kind: "punct", value: "?." });
			stripped += "?.";
			i += 2;
			continue;
		}
		if (ch === "=" && next === ">") {
			push({ kind: "punct", value: "=>" });
			stripped += "=>";
			i += 2;
			continue;
		}
		push({ kind: "punct", value: ch });
		stripped += ch;
		i++;
	}

	return { tokens, strings, stripped };
}

/**
 * Strips comments and string literal contents from JS/TS source while keeping template literal `${...}` expressions
 * intact, so static checks catch real API calls without false-positiving on grep/search strings.
 */
export function stripJsStringsAndComments(code: string): string {
	return tokenizeJs(code).stripped;
}

function findMatchingClose(tokens: readonly JsToken[], openIdx: number, openChar: string, closeChar: string): number {
	let depth = 0;
	for (let i = openIdx; i < tokens.length; i++) {
		if (tokens[i].kind === "punct" && tokens[i].value === openChar) depth++;
		else if (tokens[i].kind === "punct" && tokens[i].value === closeChar) {
			depth--;
			if (depth === 0) return i;
		}
	}
	return -1;
}

function readMemberStep(tokens: readonly JsToken[], idx: number): { name?: string; dynamic?: boolean; next: number } | undefined {
	const tok = tokens[idx];
	if (!tok || tok.kind !== "punct") return undefined;
	if (tok.value === "." || tok.value === "?.") {
		const member = tokens[idx + 1];
		if (member?.kind === "ident") return { name: member.value, next: idx + 2 };
		if (tok.value === "?." && member?.kind === "punct" && member.value === "[") {
			const close = findMatchingClose(tokens, idx + 1, "[", "]");
			if (close < 0) return { dynamic: true, next: tokens.length };
			if (close === idx + 3 && tokens[idx + 2].kind === "string") return { name: tokens[idx + 2].value, next: close + 1 };
			return { dynamic: true, next: close + 1 };
		}
		return undefined;
	}
	if (tok.value === "[") {
		const close = findMatchingClose(tokens, idx, "[", "]");
		if (close < 0) return { dynamic: true, next: tokens.length };
		if (close === idx + 2 && tokens[idx + 1].kind === "string") return { name: tokens[idx + 1].value, next: close + 1 };
		return { dynamic: true, next: close + 1 };
	}
	return undefined;
}

function inspectToolsCallArgs(argTokens: readonly JsToken[]): { ref?: string; dynamic?: boolean } {
	if (argTokens.length === 0) return { dynamic: true };
	if (argTokens[0].kind !== "punct" || argTokens[0].value !== "{") return { dynamic: true };
	const close = findMatchingClose(argTokens, 0, "{", "}");
	if (close < 0) return { dynamic: true };
	const trailing = argTokens.slice(close + 1);
	if (trailing.length > 1 || (trailing.length === 1 && (trailing[0].kind !== "punct" || trailing[0].value !== ","))) {
		return { dynamic: true };
	}

	let depth = 0;
	let expectProp = true;
	let foundRef: string | undefined;
	for (let i = 1; i < close; i++) {
		const t = argTokens[i];
		if (depth === 0 && expectProp) {
			// Spread (`...`), computed keys (`[expr]`), and getters/setters can override `ref` dynamically.
			if (t.kind === "punct" && (t.value === "." || t.value === "[")) return { dynamic: true };
			if (t.kind === "ident" && (t.value === "get" || t.value === "set")) {
				const next = argTokens[i + 1];
				if (next && !(next.kind === "punct" && (next.value === ":" || next.value === ","))) return { dynamic: true };
			}
			expectProp = false;
			if ((t.kind === "ident" || t.kind === "string") && t.value === "ref") {
				if (foundRef !== undefined) return { dynamic: true };
				const colon = argTokens[i + 1];
				if (colon?.kind !== "punct" || colon.value !== ":") return { dynamic: true };
				const val = argTokens[i + 2];
				const afterVal = argTokens[i + 3];
				const endsCleanly = i + 3 === close || (afterVal?.kind === "punct" && afterVal.value === ",");
				if (val?.kind !== "string" || !endsCleanly) return { dynamic: true };
				foundRef = val.value;
				i += 2;
				continue;
			}
		}
		if (t.kind === "punct" && (t.value === "{" || t.value === "[" || t.value === "(")) {
			depth++;
			continue;
		}
		if (t.kind === "punct" && (t.value === "}" || t.value === "]" || t.value === ")")) {
			depth--;
			continue;
		}
		if (depth === 0 && t.kind === "punct" && t.value === ",") {
			expectProp = true;
		}
	}
	return foundRef !== undefined ? { ref: foundRef } : { dynamic: true };
}

function extractObjectPropValue(objTokens: readonly JsToken[], targetNames: ReadonlySet<string>): { values: JsToken[][]; hasDynamic: boolean } {
	if (objTokens.length < 2 || objTokens[0].kind !== "punct" || objTokens[0].value !== "{") {
		return { values: [], hasDynamic: true };
	}
	const close = findMatchingClose(objTokens, 0, "{", "}");
	if (close < 0 || close !== objTokens.length - 1) return { values: [], hasDynamic: true };
	const values: JsToken[][] = [];
	let hasDynamic = false;
	let i = 1;
	while (i < close) {
		const t = objTokens[i];
		if (t.kind === "punct" && t.value === ",") {
			i++;
			continue;
		}
		// Spread, computed key, or getter/setter can supply cmd/args dynamically.
		if (t.kind === "punct" && (t.value === "." || t.value === "[")) {
			hasDynamic = true;
		} else if (t.kind === "ident" && (t.value === "get" || t.value === "set")) {
			const next = objTokens[i + 1];
			if (next && !(next.kind === "punct" && (next.value === ":" || next.value === ","))) hasDynamic = true;
		}
		const keyName = t.kind === "ident" || t.kind === "string" ? t.value : undefined;
		const colon = objTokens[i + 1];
		const valStart = colon?.kind === "punct" && colon.value === ":" ? i + 2 : i;
		let depth = 0;
		let end = valStart;
		while (end < close) {
			const cur = objTokens[end];
			if (cur.kind === "punct" && (cur.value === "{" || cur.value === "[" || cur.value === "(")) depth++;
			else if (cur.kind === "punct" && (cur.value === "}" || cur.value === "]" || cur.value === ")")) depth--;
			else if (depth === 0 && cur.kind === "punct" && cur.value === ",") break;
			end++;
		}
		if (keyName && targetNames.has(keyName)) {
			if (valStart === i) {
				// Shorthand property like `{ cmd }` is dynamic.
				hasDynamic = true;
			} else {
				values.push(objTokens.slice(valStart, end));
			}
		}
		i = end + 1;
	}
	return { values, hasDynamic };
}

function extractInlineShellArgs(argTokens: readonly JsToken[], isToolsCall = false): { literals: string[]; hasDynamic: boolean } {
	const literals: string[] = [];
	if (argTokens.length === 0) return { literals, hasDynamic: false };
	if (isToolsCall) {
		const extracted = extractObjectPropValue(argTokens, new Set(["args"]));
		let hasDynamic = extracted.hasDynamic || extracted.values.length !== 1;
		for (const val of extracted.values) {
			const inner = extractInlineShellArgs(val, false);
			literals.push(...inner.literals);
			if (inner.hasDynamic) hasDynamic = true;
		}
		return { literals, hasDynamic };
	}
	if (argTokens.length === 1 && argTokens[0].kind === "string") {
		literals.push(argTokens[0].value);
		return { literals, hasDynamic: false };
	}
	const extracted = extractObjectPropValue(argTokens, new Set(["cmd", "command"]));
	let hasDynamic = extracted.hasDynamic || extracted.values.length === 0;
	for (const val of extracted.values) {
		if (val.length === 1 && val[0].kind === "string") {
			literals.push(val[0].value);
		} else {
			hasDynamic = true;
		}
	}
	return { literals, hasDynamic };
}

function normalizeShellLineContinuations(command: string): string {
	let out = "";
	let quote: "'" | '"' | null = null;
	for (let i = 0; i < command.length; i++) {
		const ch = command[i];
		if (quote === "'") {
			out += ch;
			if (ch === "'") quote = null;
			continue;
		}
		if (ch === "\\") {
			if (command[i + 1] === "\n") {
				i++;
				continue;
			}
			if (command[i + 1] === "\r" && command[i + 2] === "\n") {
				i += 2;
				continue;
			}
			if (i + 1 < command.length) {
				out += ch + command[i + 1];
				i++;
				continue;
			}
		}
		if (quote === '"') {
			out += ch;
			if (ch === '"') quote = null;
			continue;
		}
		if (ch === "'" || ch === '"') {
			quote = ch;
			out += ch;
			continue;
		}
		out += ch;
	}
	return out;
}

function stripSafeOutputRedirections(command: string): string {
	let out = "";
	let quote: "'" | '"' | null = null;
	for (let i = 0; i < command.length; i++) {
		const ch = command[i];
		if (quote === "'") {
			out += ch;
			if (ch === "'") quote = null;
			continue;
		}
		if (ch === "\\" && i + 1 < command.length) {
			out += ch + command[i + 1];
			i++;
			continue;
		}
		if (quote === '"') {
			out += ch;
			if (ch === '"') quote = null;
			continue;
		}
		if (ch === "'" || ch === '"') {
			quote = ch;
			out += ch;
			continue;
		}
		if (ch === "&" && command[i + 1] === ">" && (out.length === 0 || /[\s;|&]$/.test(out))) {
			const m = command.slice(i).match(/^&(?:>>|>\||>)\s*\/dev\/null(?=$|[\s;|&)])/);
			if (m) {
				out += " ";
				i += m[0].length - 1;
				continue;
			}
		}
		if (ch === ">") {
			const m =
				command.slice(i).match(/^>&(?:[0-9]+|-)(?=$|[\s;|&)])/) ??
				command.slice(i).match(/^(?:>>|>\||>)\s*\/dev\/null(?=$|[\s;|&)])/);
			if (m) {
				out = out.replace(/(?:^|(?<=[\s;|&]))[0-9]+$/, "");
				out += " ";
				i += m[0].length - 1;
				continue;
			}
		}
		out += ch;
	}
	return out;
}

function splitShellSegments(command: string): string[] {
	const cleaned = stripSafeOutputRedirections(normalizeShellLineContinuations(command));
	const segments: string[] = [];
	let cur = "";
	let quote: "'" | '"' | null = null;
	for (let i = 0; i < cleaned.length; i++) {
		const ch = cleaned[i];
		if (quote === "'") {
			if (ch === "'") quote = null;
			cur += ch;
			continue;
		}
		if (quote === '"') {
			if (ch === "\\" && i + 1 < cleaned.length) {
				cur += ch + cleaned[i + 1];
				i++;
				continue;
			}
			if (ch === '"') quote = null;
			cur += ch;
			continue;
		}
		if (ch === "\\" && i + 1 < cleaned.length) {
			cur += ch + cleaned[i + 1];
			i++;
			continue;
		}
		if (ch === "'" || ch === '"') {
			quote = ch;
			cur += ch;
			continue;
		}
		if (ch === "\n" || ch === ";" || ch === "|" || ch === "&") {
			if (cur.trim()) segments.push(cur.trim());
			cur = "";
			continue;
		}
		cur += ch;
	}
	if (cur.trim()) segments.push(cur.trim());
	return segments;
}

type ShellToken = { value: string; dynamic: boolean; splitCapable: boolean };
type ShellInvocation = {
	bin: string;
	binDynamic: boolean;
	args: string[];
	argDynamic: boolean[];
	argSplitCapable: boolean[];
	unsafeEnv?: string;
	unsetEnv: ReadonlySet<string>;
};

const SAFE_SHELL_ENV_VARS = new Set([
	"LC_ALL",
	"LC_COLLATE",
	"LC_CTYPE",
	"LC_NUMERIC",
	"LC_TIME",
	"LC_MESSAGES",
	"LANG",
	"TZ",
	"NO_COLOR",
	"CLICOLOR",
	"FORCE_COLOR",
	"COLORTERM",
	"TERM",
	"COLUMNS",
	"LINES",
]);

const PROTECTIVE_ENV_VARS = new Set([
	"PAGER",
	"GIT_PAGER",
	"GH_PAGER",
	"HOME",
	"PATH",
	"GIT_CONFIG_NOSYSTEM",
	"GIT_CONFIG_GLOBAL",
	"GIT_CONFIG_COUNT",
	"GIT_ATTR_NOSYSTEM",
]);

function isProtectiveEnvVar(name: string): boolean {
	return PROTECTIVE_ENV_VARS.has(name) || /^GIT_CONFIG_(?:KEY|VALUE)_\d+$/.test(name);
}

const GIT_UNSAFE_ENV_VARS = [
	"GIT_CONFIG",
	"GIT_CONFIG_GLOBAL",
	"GIT_CONFIG_SYSTEM",
	"GIT_CONFIG_PARAMETERS",
	"GIT_CONFIG_COUNT",
	"GIT_EXTERNAL_DIFF",
	"GIT_ATTR_SOURCE",
] as const;

function isTrustedHelperGitEnv(
	env: Readonly<Record<string, string | undefined>>,
	unsetEnv: ReadonlySet<string>,
): boolean {
	const get = (k: string): string | undefined => (unsetEnv.has(k) ? undefined : env[k]);
	if (get("GIT_CONFIG_NOSYSTEM") !== "1") return false;
	if (get("GIT_CONFIG_GLOBAL") !== "/dev/null") return false;
	if (get("GIT_CONFIG_COUNT") !== String(TRUSTED_HELPER_GIT_CONFIG.length)) return false;
	for (const forbidden of ["GIT_CONFIG", "GIT_CONFIG_SYSTEM", "GIT_CONFIG_PARAMETERS", "GIT_EXTERNAL_DIFF", "GIT_ATTR_SOURCE"]) {
		if (get(forbidden)) return false;
	}
	for (let i = 0; i < TRUSTED_HELPER_GIT_CONFIG.length; i++) {
		if (get(`GIT_CONFIG_KEY_${i}`) !== TRUSTED_HELPER_GIT_CONFIG[i][0]) return false;
		if (get(`GIT_CONFIG_VALUE_${i}`) !== TRUSTED_HELPER_GIT_CONFIG[i][1]) return false;
	}
	for (const key of Object.keys(env)) {
		if (unsetEnv.has(key) || !env[key]) continue;
		const m = /^GIT_CONFIG_(?:KEY|VALUE)_(\d+)$/.exec(key);
		if (m && Number(m[1]) >= TRUSTED_HELPER_GIT_CONFIG.length) return false;
	}
	return true;
}

function hasUntrustedGitEnv(
	env: Readonly<Record<string, string | undefined>>,
	unsetEnv: ReadonlySet<string>,
): boolean {
	if (isTrustedHelperGitEnv(env, unsetEnv)) return false;
	const get = (k: string): string | undefined => (unsetEnv.has(k) ? undefined : env[k]);
	if (GIT_UNSAFE_ENV_VARS.some((name) => Boolean(get(name)))) return true;
	for (const key of Object.keys(env)) {
		if (!unsetEnv.has(key) && env[key] && /^GIT_CONFIG_(?:KEY|VALUE)_\d+$/.test(key)) return true;
	}
	return false;
}

/** Returns true only when a double-quoted ${...} expansion is guaranteed to produce a single argument. */
function isSingleWordBraceExpansion(segment: string, start: number): boolean {
	let closeIdx = -1;
	for (let k = start; k < segment.length; k++) {
		const c = segment[k];
		if (c === "\\" && k + 1 < segment.length) {
			k++;
			continue;
		}
		if (c === "}") {
			closeIdx = k;
			break;
		}
		if (c === "$" && (segment[k + 1] === "{" || segment[k + 1] === "(")) return false;
		if (c === "`") return false;
	}
	if (closeIdx <= start) return false;
	const body = segment.slice(start, closeIdx);
	if (body.includes("$@") || body.includes("[@]") || body.includes("${") || body.includes("$(") || body.includes("`")) {
		return false;
	}
	return /^(?:#?(?:[A-Za-z_][A-Za-z0-9_]*|[0-9]+|[#*?$!-])|(?:[A-Za-z_][A-Za-z0-9_]*|[0-9]+)(?::[-=?+]|[-=?+#%/^,]).*)$/.test(body);
}

function unsafeEnvAssignment(tok: ShellToken): string | undefined {
	const match = tok.value.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
	if (!match) return tok.value;
	const [, name, value] = match;
	if (tok.splitCapable) return `${name}=`;
	if (SAFE_SHELL_ENV_VARS.has(name)) return undefined;
	if ((name === "PAGER" || name === "GIT_PAGER" || name === "GH_PAGER") && !tok.dynamic && (value === "" || value === "cat")) {
		return undefined;
	}
	return `${name}=`;
}

function tokenizeSegment(segment: string): ShellToken[] {
	const tokens: ShellToken[] = [];
	let cur = "";
	let curDynamic = false;
	let curSplitCapable = false;
	let hasToken = false;
	let quote: "'" | '"' | null = null;
	for (let i = 0; i < segment.length; i++) {
		const ch = segment[i];
		if (quote === "'") {
			if (ch === "'") quote = null;
			else cur += ch;
			continue;
		}
		if (quote === '"') {
			if (ch === "\\" && i + 1 < segment.length) {
				const next = segment[i + 1];
				if (next === "\n") {
					i++;
					continue;
				}
				if (next === "\r" && segment[i + 2] === "\n") {
					i += 2;
					continue;
				}
				cur += /[$"`\\]/.test(next) ? next : `\\${next}`;
				i++;
				continue;
			}
			if (ch === '"') {
				quote = null;
				continue;
			}
			if (ch === "$" && i + 1 < segment.length) {
				const next = segment[i + 1];
				if (next === "@") {
					curDynamic = true;
					curSplitCapable = true;
				} else if (next === "{") {
					curDynamic = true;
					if (!isSingleWordBraceExpansion(segment, i + 2)) {
						curSplitCapable = true;
					}
				} else if (next === "(") {
					curDynamic = true;
					curSplitCapable = true;
				} else if (/[A-Za-z_0-9#*?$!-]/.test(next)) {
					curDynamic = true;
				}
			}
			cur += ch;
			continue;
		}
		if (ch === "\\" && i + 1 < segment.length) {
			if (segment[i + 1] === "\n") {
				i++;
				continue;
			}
			if (segment[i + 1] === "\r" && segment[i + 2] === "\n") {
				i += 2;
				continue;
			}
			hasToken = true;
			cur += segment[i + 1];
			i++;
			continue;
		}
		if (ch === "'" || ch === '"') {
			hasToken = true;
			quote = ch;
			continue;
		}
		if (/\s/.test(ch)) {
			if (hasToken) {
				tokens.push({ value: cur, dynamic: curDynamic, splitCapable: curSplitCapable });
				cur = "";
				curDynamic = false;
				curSplitCapable = false;
				hasToken = false;
			}
			continue;
		}
		hasToken = true;
		if (ch === "$" && i + 1 < segment.length && /[A-Za-z_0-9{*@#?$!('"-]/.test(segment[i + 1])) {
			curDynamic = true;
			curSplitCapable = true;
		} else if (ch === "*" || ch === "?" || ch === "[") {
			curSplitCapable = true;
		} else if (ch === "{" && segment[i + 1] !== "}" && segment[i - 1] !== "$") {
			curSplitCapable = true;
		}
		cur += ch;
	}
	if (hasToken) tokens.push({ value: cur, dynamic: curDynamic, splitCapable: curSplitCapable });
	return tokens;
}

function unwrapEnvArgs(
	tokens: readonly ShellToken[],
	start: number,
	unsetEnv: Set<string>,
	onUnsafeEnv: (reason: string) => void,
): number | undefined {
	let j = start;
	const pendingUnsets: string[] = [];
	const pendingUnsafe: string[] = [];
	const commit = (nextIdx: number): number => {
		for (const name of pendingUnsets) unsetEnv.add(name);
		for (const reason of pendingUnsafe) onUnsafeEnv(reason);
		return nextIdx;
	};
	while (j < tokens.length) {
		const tok = tokens[j];
		const arg = tok.value;
		if (arg === "--") return tok.dynamic || tok.splitCapable || j + 1 >= tokens.length ? undefined : commit(j + 1);
		if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(arg)) {
			if (tok.splitCapable) return undefined;
			const unsafe = unsafeEnvAssignment(tok);
			if (unsafe) pendingUnsafe.push(unsafe);
			j++;
			continue;
		}
		if (!arg.startsWith("-")) return commit(j);
		if (tok.splitCapable) return undefined;
		if (["-0", "--null", "-v", "--debug"].includes(arg)) {
			if (tok.dynamic) return undefined;
			j++;
			continue;
		}
		if (arg === "-u" || arg === "--unset") {
			if (tok.dynamic || j + 1 >= tokens.length || tokens[j + 1].dynamic || tokens[j + 1].splitCapable) return undefined;
			const name = tokens[j + 1].value;
			if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return undefined;
			if (isProtectiveEnvVar(name)) pendingUnsafe.push(`env -u ${name}`);
			else pendingUnsets.push(name);
			j += 2;
			continue;
		}
		if (arg.startsWith("--unset=")) {
			if (tok.dynamic) return undefined;
			const name = arg.slice("--unset=".length);
			if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return undefined;
			if (isProtectiveEnvVar(name)) pendingUnsafe.push(`env -u ${name}`);
			else pendingUnsets.push(name);
			j++;
			continue;
		}
		if (arg === "-C" || arg === "--chdir") {
			if (tok.dynamic || j + 1 >= tokens.length || tokens[j + 1].splitCapable) return undefined;
			j += 2;
			continue;
		}
		if (arg.startsWith("--chdir=")) {
			j++;
			continue;
		}
		return undefined;
	}
	return j < tokens.length ? commit(j) : undefined;
}

function unwrapTimeoutArgs(tokens: readonly ShellToken[], start: number): number | undefined {
	let j = start;
	while (j < tokens.length && tokens[j].value.startsWith("-")) {
		const tok = tokens[j];
		const arg = tok.value;
		if (arg === "--") {
			if (tok.dynamic || tok.splitCapable) return undefined;
			j++;
			break;
		}
		if (tok.splitCapable) return undefined;
		if (["--preserve-status", "--foreground", "-v", "--verbose"].includes(arg)) {
			if (tok.dynamic) return undefined;
			j++;
			continue;
		}
		if (["-k", "--kill-after", "-s", "--signal"].includes(arg)) {
			if (tok.dynamic || j + 1 >= tokens.length || tokens[j + 1].splitCapable) return undefined;
			j += 2;
			continue;
		}
		if (/^-[ks].+/.test(arg) || arg.startsWith("--kill-after=") || arg.startsWith("--signal=")) {
			j++;
			continue;
		}
		return undefined;
	}
	if (j >= tokens.length || tokens[j].dynamic || tokens[j].splitCapable || !/^[0-9]+(?:\.[0-9]+)?[smhd]?$/.test(tokens[j].value)) {
		return undefined;
	}
	j++;
	return j < tokens.length ? j : undefined;
}

function unwrapFlaggedWrapper(
	tokens: readonly ShellToken[],
	start: number,
	boolFlags: readonly string[],
	valueFlags: readonly string[],
	inlineFlag?: (arg: string) => boolean,
): number | undefined {
	let j = start;
	while (j < tokens.length && tokens[j].value.startsWith("-")) {
		const tok = tokens[j];
		const arg = tok.value;
		if (arg === "--") {
			if (tok.dynamic || tok.splitCapable) return undefined;
			j++;
			break;
		}
		if (tok.splitCapable) return undefined;
		if (boolFlags.includes(arg)) {
			if (tok.dynamic) return undefined;
			j++;
			continue;
		}
		if (valueFlags.includes(arg)) {
			if (tok.dynamic || j + 1 >= tokens.length || tokens[j + 1].splitCapable) return undefined;
			j += 2;
			continue;
		}
		if (inlineFlag?.(arg)) {
			j++;
			continue;
		}
		return undefined;
	}
	return j < tokens.length ? j : undefined;
}

function unwrapWrapperCommand(
	cmd: string,
	tokens: readonly ShellToken[],
	start: number,
	unsetEnv: Set<string>,
	onUnsafeEnv: (reason: string) => void,
): number | undefined {
	if (cmd === "env") return unwrapEnvArgs(tokens, start, unsetEnv, onUnsafeEnv);
	if (cmd === "timeout") return unwrapTimeoutArgs(tokens, start);
	if (cmd === "time") return unwrapFlaggedWrapper(tokens, start, ["-p", "-v", "--verbose", "--portability", "-q", "--quiet"], []);
	if (cmd === "command") return unwrapFlaggedWrapper(tokens, start, ["-p"], []);
	if (cmd === "exec" || cmd === "builtin") return unwrapFlaggedWrapper(tokens, start, [], []);
	if (cmd === "unbuffer") return unwrapFlaggedWrapper(tokens, start, ["-p"], []);
	if (cmd === "sudo") {
		const nextIdx = unwrapFlaggedWrapper(
			tokens,
			start,
			["-n", "-E", "--non-interactive", "--preserve-env"],
			["-u", "-g", "-D", "--user", "--group", "--chdir"],
			(arg) => arg.startsWith("--user=") || arg.startsWith("--group=") || arg.startsWith("--chdir="),
		);
		if (nextIdx !== undefined) onUnsafeEnv("sudo");
		return nextIdx;
	}
	if (cmd === "nice") {
		return unwrapFlaggedWrapper(
			tokens,
			start,
			[],
			["-n", "--adjustment"],
			(arg) => /^-(?:n)?[0-9]+$/.test(arg) || arg.startsWith("--adjustment="),
		);
	}
	if (cmd === "ionice") {
		return unwrapFlaggedWrapper(
			tokens,
			start,
			["-t", "--ignore"],
			["-c", "-n", "--class", "--classdata"],
			(arg) => /^-c[0-3]$/.test(arg) || /^-n[0-7]$/.test(arg) || arg.startsWith("--class=") || arg.startsWith("--classdata="),
		);
	}
	if (cmd === "stdbuf") {
		return unwrapFlaggedWrapper(
			tokens,
			start,
			[],
			["-i", "-o", "-e", "--input", "--output", "--error"],
			(arg) => /^-[ioe].+/.test(arg) || arg.startsWith("--input=") || arg.startsWith("--output=") || arg.startsWith("--error="),
		);
	}
	if (cmd === "busybox") {
		return start < tokens.length && !tokens[start].value.startsWith("-") && !tokens[start].value.includes("/") ? start : undefined;
	}
	return undefined;
}

const TRUSTED_BIN_PATH_RE = /^(?:\/(?:usr\/(?:local\/)?)?bin|\/opt\/homebrew\/bin)\/[A-Za-z0-9._+-]+$/;

function resolveTrustedCommandName(raw: string): string {
	if (!raw.includes("/")) return raw;
	if (TRUSTED_BIN_PATH_RE.test(raw)) {
		const base = raw.slice(raw.lastIndexOf("/") + 1);
		if (base !== "." && base !== "..") return base;
	}
	return raw;
}

function invocationFromTokens(tokens: readonly ShellToken[]): ShellInvocation | undefined {
	let idx = 0;
	let sawAssignment = false;
	let unsafeEnv: string | undefined;
	const unsetEnv = new Set<string>();
	const recordUnsafe = (reason: string) => {
		if (!unsafeEnv) unsafeEnv = reason;
	};
	while (idx < tokens.length) {
		const tok = tokens[idx];
		if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok.value)) {
			sawAssignment = true;
			const unsafe = unsafeEnvAssignment(tok);
			if (unsafe) recordUnsafe(unsafe);
			idx++;
			continue;
		}
		if (tok.value === "!" && !tok.dynamic && !tok.splitCapable && idx + 1 < tokens.length) {
			idx++;
			continue;
		}
		if (!tok.dynamic && !tok.splitCapable) {
			const cmd = resolveTrustedCommandName(tok.value);
			const nextIdx = unwrapWrapperCommand(cmd, tokens, idx + 1, unsetEnv, recordUnsafe);
			if (nextIdx !== undefined) {
				idx = nextIdx;
				continue;
			}
		}
		break;
	}
	const rawBin = tokens[idx];
	if (!rawBin) {
		if (!sawAssignment) return undefined;
		return {
			bin: "",
			binDynamic: false,
			args: [],
			argDynamic: [],
			argSplitCapable: [],
			unsafeEnv: unsafeEnv ?? "shell variable assignment",
			unsetEnv,
		};
	}
	const bin = resolveTrustedCommandName(rawBin.value);
	const rest = tokens.slice(idx + 1);
	return {
		bin,
		binDynamic: rawBin.dynamic || rawBin.splitCapable,
		args: rest.map((t) => t.value),
		argDynamic: rest.map((t) => t.dynamic),
		argSplitCapable: rest.map((t) => t.splitCapable),
		...(unsafeEnv ? { unsafeEnv } : {}),
		unsetEnv,
	};
}

function parseShellInvocation(segment: string): ShellInvocation | undefined {
	return invocationFromTokens(tokenizeSegment(segment));
}

function checkHcInvocation(args: readonly string[]): string | undefined {
	let idx = 0;
	while (idx < args.length && HC_GLOBAL_BOOL_FLAGS.has(args[idx])) idx++;
	const sub = args[idx];
	if (!sub) return "hc";
	if (HC_READONLY_FLAGS.has(sub) || HC_READONLY_SUBCOMMANDS.has(sub)) return undefined;
	const rest = args.slice(idx + 1);
	if (rest.length === 1 && (rest[0] === "-h" || rest[0] === "--help")) return undefined;

	const nestedAllowed = HC_NESTED_READONLY[sub];
	if (nestedAllowed) {
		let nestedIdx = 0;
		while (nestedIdx < rest.length && HC_GLOBAL_BOOL_FLAGS.has(rest[nestedIdx])) nestedIdx++;
		const nested = rest[nestedIdx];
		if (!nested) return `hc ${sub}`;
		if (nestedAllowed.has(nested)) return undefined;
		if (rest.length === nestedIdx + 2 && (rest[nestedIdx + 1] === "-h" || rest[nestedIdx + 1] === "--help")) return undefined;
		return `hc ${sub} ${nested}`;
	}
	return `hc ${sub}`;
}

function checkHerdrAppInvocation(args: readonly string[]): string | undefined {
	const sub = args[0];
	if (!sub) return "herdr-app";
	if (HERDR_APP_READONLY.has(sub)) return undefined;
	return `herdr-app ${sub}`;
}

function checkReflexInvocation(args: readonly string[]): string | undefined {
	const sub = args[0];
	if (!sub) return "reflex";
	if (REFLEX_READONLY_FLAGS.has(sub) || REFLEX_READONLY_SUBCOMMANDS.has(sub)) return undefined;
	const rest = args.slice(1);
	if (rest.length === 1 && (rest[0] === "-h" || rest[0] === "--help")) return undefined;

	if (sub === "feed") {
		const first = rest[0];
		if (first === "show" || first === "list" || first === "-h" || first === "--help") return undefined;
		const positional = rest.find((arg) => !arg.startsWith("-"));
		if (positional) return `reflex feed ${positional}`;
		// Bare `reflex feed` pops unread items on read; require --peek or --all.
		if (rest.includes("--peek") || rest.includes("--all")) return undefined;
		return "reflex feed";
	}

	if (sub === "on") {
		const target = rest[0];
		const action = rest[1];
		if (!target) return "reflex on";
		if (target === "-h" || target === "--help") return undefined;
		if (!action) return "reflex on";
		if (action === "ls" || action === "-h" || action === "--help") return undefined;
		return `reflex on ${action}`;
	}

	const nestedAllowed = REFLEX_NESTED_READONLY[sub];
	if (nestedAllowed) {
		const nested = rest[0];
		if (!nested) return `reflex ${sub}`;
		if (nestedAllowed.has(nested)) return undefined;
		if (rest.length === 2 && (rest[1] === "-h" || rest[1] === "--help")) return undefined;
		return `reflex ${sub} ${nested}`;
	}

	return `reflex ${sub}`;
}

function checkOvnfsInvocation(args: readonly string[]): string | undefined {
	const sub = args[0];
	if (!sub) return "ovnfs";
	if (OVNFS_READONLY.has(sub)) return undefined;
	if (args.length === 2 && (args[1] === "-h" || args[1] === "--help")) return undefined;
	return `ovnfs ${sub}`;
}

function checkSupercomputerInvocation(args: readonly string[]): string | undefined {
	const sub = args[0];
	if (!sub) return "supercomputer";
	if (SUPERCOMPUTER_READONLY.has(sub)) return undefined;
	if (args.length === 2 && (args[1] === "-h" || args[1] === "--help")) return undefined;
	return `supercomputer ${sub}`;
}

/** Extracts command strings nested in `$(...)`, backticks, process substitutions, and subshell groups. */
function nestedShellCommands(command: string): string[] {
	const nested: string[] = [];
	const scanBalanced = (openIdx: number, open: string, close: string): { inner: string; end: number } => {
		let depth = 0;
		let quote: "'" | '"' | null = null;
		for (let i = openIdx; i < command.length; i++) {
			const ch = command[i];
			if (quote === "'") {
				if (ch === "'") quote = null;
				continue;
			}
			if (ch === "\\" && i + 1 < command.length) {
				i++;
				continue;
			}
			if (quote === '"') {
				if (ch === '"') quote = null;
				continue;
			}
			if (ch === "'" || ch === '"') {
				quote = ch;
				continue;
			}
			if (ch === open) depth++;
			else if (ch === close) {
				depth--;
				if (depth === 0) return { inner: command.slice(openIdx + 1, i), end: i };
			}
		}
		return { inner: command.slice(openIdx + 1), end: command.length - 1 };
	};

	for (let i = 0; i < command.length; i++) {
		const ch = command[i];
		if (ch === "\\" && i + 1 < command.length) {
			i++;
			continue;
		}
		if (ch === "'") {
			const end = command.indexOf("'", i + 1);
			if (end < 0) break;
			i = end;
			continue;
		}
		if (ch === "`") {
			let j = i + 1;
			let inner = "";
			while (j < command.length) {
				if (command[j] === "\\" && j + 1 < command.length) {
					inner += command[j + 1];
					j += 2;
					continue;
				}
				if (command[j] === "`") break;
				inner += command[j];
				j++;
			}
			if (inner.trim()) nested.push(inner);
			i = j;
			continue;
		}
		if (ch === "$" && command[i + 1] === "(") {
			if (command[i + 2] === "(") continue; // arithmetic expansion
			const { inner, end } = scanBalanced(i + 1, "(", ")");
			if (inner.trim()) nested.push(inner);
			i = end;
			continue;
		}
		if (ch === "(" && (i === 0 || /[\s;|&(<>]/.test(command[i - 1]))) {
			const { inner, end } = scanBalanced(i, "(", ")");
			if (inner.trim()) nested.push(inner);
			i = end;
		}
	}
	return nested;
}

const POSIX_SHELL_BINS = new Set(["sh", "bash", "zsh", "dash", "ksh"]);
const BLOCKED_SHELL_BINS = new Set(["ash", "mksh", "csh", "tcsh", "fish", "pwsh", "powershell", "powershell.exe", "cmd.exe"]);
const SHELL_COMPOUND_KEYWORDS = new Set([
	"if",
	"then",
	"elif",
	"else",
	"fi",
	"for",
	"select",
	"while",
	"until",
	"do",
	"done",
	"case",
	"esac",
	"in",
	"function",
	"coproc",
	"{",
	"}",
	"[[",
	"]]",
	"((",
]);
const XARGS_VALUE_FLAGS = new Set([
	"-I",
	"-n",
	"-P",
	"-L",
	"-s",
	"-d",
	"-a",
	"-E",
	"--replace",
	"--max-args",
	"--max-procs",
	"--max-lines",
	"--max-chars",
	"--delimiter",
	"--arg-file",
	"--eof",
]);

function extractPosixShellScript(
	bin: string,
	args: readonly string[],
	argDynamic?: readonly boolean[],
	argSplitCapable?: readonly boolean[],
): string | undefined {
	const standaloneRe = bin === "zsh" ? /^-[euxlpf]+$/ : /^-[euxlp]+$/;
	const withCRe = bin === "zsh" ? /^-[euxlpf]*c$/ : /^-[euxlp]*c$/;
	let i = 0;
	while (i < args.length) {
		if (argDynamic?.[i] || argSplitCapable?.[i]) return undefined;
		const arg = args[i];
		if (
			standaloneRe.test(arg) ||
			(bin === "zsh" && (arg === "--no-rcs" || arg === "--norcs")) ||
			(bin === "bash" && (arg === "--norc" || arg === "--noprofile"))
		) {
			i++;
			continue;
		}
		if (withCRe.test(arg)) {
			if (i + 1 === args.length - 1 && args[i + 1].length > 0 && !argDynamic?.[i + 1] && !argSplitCapable?.[i + 1]) {
				return args[i + 1];
			}
			return undefined;
		}
		return undefined;
	}
	return undefined;
}

function isVersionOrHelpOnly(args: readonly string[]): boolean {
	return args.length > 0 && args.every((arg) => arg === "--version" || arg === "--help" || arg === "-h");
}

function shellControlInvocation(inv: ShellInvocation): string | undefined {
	if (inv.bin === "hc") return checkHcInvocation(inv.args);
	if (inv.bin === "herdr-app") return checkHerdrAppInvocation(inv.args);
	if (inv.bin === "reflex") return checkReflexInvocation(inv.args);
	if (inv.bin === "ovnfs") return checkOvnfsInvocation(inv.args);
	if (inv.bin === "supercomputer") return checkSupercomputerInvocation(inv.args);
	if (POSIX_SHELL_BINS.has(inv.bin)) {
		const script = extractPosixShellScript(inv.bin, inv.args, inv.argDynamic, inv.argSplitCapable);
		if (script) return shellMutatingCommand(script);
	}
	if (inv.bin === "eval" && inv.args.length > 0) return shellMutatingCommand(inv.args.join(" "));
	if (inv.bin === "xargs") {
		let idx = 0;
		while (idx < inv.args.length && inv.args[idx].startsWith("-")) {
			if (inv.args[idx] === "--") {
				idx++;
				break;
			}
			idx += XARGS_VALUE_FLAGS.has(inv.args[idx]) ? 2 : 1;
		}
		if (idx < inv.args.length) return shellMutatingCommand(inv.args.slice(idx).join(" "));
	}
	return undefined;
}

/** Returns the blocked command label (e.g. "hc run", "hc file write", "herdr-app do") when invoked in command position. */
export function shellMutatingCommand(command: string): string | undefined {
	const normalized = normalizeShellLineContinuations(command);
	for (const nested of nestedShellCommands(normalized)) {
		const blocked = shellMutatingCommand(nested);
		if (blocked) return blocked;
	}
	for (const segment of splitShellSegments(normalized)) {
		const inv = parseShellInvocation(segment);
		if (!inv) continue;
		const blocked = shellControlInvocation(inv);
		if (blocked) return blocked;
	}
	return undefined;
}

const SHELL_WRITE_COMMANDS = new Set([
	"rm",
	"rmdir",
	"mv",
	"cp",
	"touch",
	"mkdir",
	"ln",
	"chmod",
	"chown",
	"chgrp",
	"tee",
	"truncate",
	"dd",
	"install",
	"patch",
	"rsync",
	"scp",
	"shred",
	"unlink",
	"mkfifo",
	"mknod",
	"mount",
	"umount",
	"kill",
	"pkill",
	"reboot",
	"shutdown",
	"chroot",
	"su",
	"doas",
	"runuser",
	"script",
	"setsid",
	"ed",
	"ex",
	"vi",
	"vim",
	"nvim",
	"nano",
	"split",
	"csplit",
	"sponge",
]);

function shellWriteRedirect(command: string): string | undefined {
	let quote: "'" | '"' | null = null;
	for (let i = 0; i < command.length; i++) {
		const ch = command[i];
		if (quote === "'") {
			if (ch === "'") quote = null;
			continue;
		}
		if (ch === "\\" && i + 1 < command.length) {
			i++;
			continue;
		}
		if (quote === '"') {
			if (ch === '"') quote = null;
			continue;
		}
		if (ch === "'" || ch === '"') {
			quote = ch;
			continue;
		}
		if (ch !== ">") continue;
		const next = command[i + 1];
		// fd duplication/close like 2>&1, >&2, or 2>&- does not touch a file; reject filename suffixes like 2>&1file.
		if (next === "&" && /^(?:[0-9]+|-)(?=$|[\s;|&)])/.test(command.slice(i + 2))) continue;
		// Discarding output to /dev/null (e.g. 2>/dev/null, >/dev/null, &>/dev/null) is read-only.
		const targetOffset = next === ">" || next === "|" ? 2 : 1;
		if (/^\s*\/dev\/null(?=$|[\s;|&)])/.test(command.slice(i + targetOffset))) continue;
		return next === ">" || next === "|" ? `shell redirection >${next}` : "shell redirection >";
	}
	return undefined;
}

const SED_SIMPLE_ADDR = "(?:[0-9]+|\\$|\\/(?:\\\\.|[^/\\\\])+\\/)";
const SED_ADDR_RANGE = `(?:${SED_SIMPLE_ADDR}(?:\\s*,\\s*(?:${SED_SIMPLE_ADDR}|\\+[0-9]+)|~[0-9]+)?\\s*!?)?`;
const SED_ADDR_ONLY_RE = new RegExp(`^\\s*${SED_ADDR_RANGE}\\s*$`);
const SED_READONLY_CMD_RE = new RegExp(`^\\s*${SED_ADDR_RANGE}\\s*(?:[pPdDl=nN]|[qQ](?:\\s*[0-9]+)?)\\s*$`);
const SED_SUBST_PREFIX_RE = new RegExp(`^${SED_ADDR_RANGE}\\s*([sy])([\\s\\S]+)$`);

function isReadOnlySedSubcommand(cmd: string): boolean {
	const trimmed = cmd.trim();
	if (!trimmed || trimmed.startsWith("#")) return true;
	if (SED_READONLY_CMD_RE.test(trimmed)) return true;
	const match = trimmed.match(SED_SUBST_PREFIX_RE);
	if (!match) return false;
	const op = match[1];
	const rest = match[2];
	const delim = rest[0];
	if (!delim || /[A-Za-z0-9\s\\]/.test(delim)) return false;
	let parts = 0;
	let inBracket = false;
	let i = 1;
	while (i < rest.length && parts < 2) {
		const ch = rest[i];
		if (ch === "\\") {
			if (i + 1 >= rest.length) return false;
			i += 2;
			continue;
		}
		if (parts === 0 && op === "s") {
			if (!inBracket && ch === "[") {
				inBracket = true;
				i++;
				continue;
			}
			if (inBracket) {
				if (ch === "]") inBracket = false;
				i++;
				continue;
			}
		}
		if (ch === delim) parts++;
		i++;
	}
	if (parts !== 2 || inBracket) return false;
	const tail = rest.slice(i).trim();
	return op === "y" ? tail === "" : /^[gpiI0-9]*$/.test(tail);
}

function isReadOnlySedScript(script: string): boolean {
	if (!script.trim() || /[\r\n]/.test(script)) return false;
	const parts: string[] = [];
	let cur = "";
	let inDelim: string | null = null;
	let delimRemaining = 0;
	let inRegexPart = false;
	let inBracket = false;
	for (let i = 0; i < script.length; i++) {
		const ch = script[i];
		if (inDelim) {
			cur += ch;
			if (ch === "\\" && i + 1 < script.length) {
				cur += script[i + 1];
				i++;
				continue;
			}
			if (inRegexPart) {
				if (!inBracket && ch === "[") {
					inBracket = true;
					continue;
				}
				if (inBracket) {
					if (ch === "]") inBracket = false;
					continue;
				}
			}
			if (ch === inDelim) {
				delimRemaining--;
				inRegexPart = false;
				if (delimRemaining <= 0) inDelim = null;
			}
			continue;
		}
		if (ch === ";") {
			parts.push(cur);
			cur = "";
			continue;
		}
		if (ch === "/" && (cur.trim() === "" || /[,\s!]$/.test(cur))) {
			inDelim = "/";
			delimRemaining = 1;
			inRegexPart = true;
			cur += ch;
			continue;
		}
		if ((ch === "s" || ch === "y") && i + 1 < script.length && SED_ADDR_ONLY_RE.test(cur)) {
			const delim = script[i + 1];
			if (delim && !/[A-Za-z0-9\s\\]/.test(delim)) {
				inDelim = delim;
				delimRemaining = 2;
				inRegexPart = ch === "s";
				cur += ch + delim;
				i++;
				continue;
			}
		}
		cur += ch;
	}
	if (inDelim || inBracket) return false;
	parts.push(cur);
	return parts.every(isReadOnlySedSubcommand);
}

function checkSedInvocation(
	bin: string,
	args: readonly string[],
	argDynamic: readonly boolean[],
	argSplitCapable: readonly boolean[],
): string | undefined {
	if (isVersionOrHelpOnly(args) && argDynamic.every((d) => !d) && argSplitCapable.every((s) => !s)) return undefined;
	const ddIdx = args.indexOf("--");
	const preDash = ddIdx === -1 ? args : args.slice(0, ddIdx);
	if (preDash.some((arg) => arg === "-i" || arg.startsWith("-i") || arg.startsWith("--in-place"))) return `${bin} -i`;
	const scripts: string[] = [];
	let sawDoubleDash = false;
	let i = 0;
	while (i < args.length && args[i].startsWith("-")) {
		const arg = args[i];
		if (arg === "--") {
			if (argDynamic[i] || argSplitCapable[i]) return bin;
			sawDoubleDash = true;
			i++;
			break;
		}
		if (arg === "-") break;
		if (arg === "-f" || arg === "--file" || arg.startsWith("--file=") || /^-[nEru]*f/.test(arg)) return `${bin} -f`;
		if (argDynamic[i] || argSplitCapable[i]) return bin;
		if (["-n", "--quiet", "--silent", "-E", "-r", "--regexp-extended", "-u", "--unbuffered"].includes(arg) || /^-[nEru]+$/.test(arg)) {
			i++;
			continue;
		}
		if (arg === "-e" || arg === "--expression" || /^-[nEru]+e$/.test(arg)) {
			if (i + 1 >= args.length || argDynamic[i + 1] || argSplitCapable[i + 1]) return bin;
			scripts.push(args[i + 1]);
			i += 2;
			continue;
		}
		if (arg.startsWith("--expression=")) {
			scripts.push(arg.slice("--expression=".length));
			i++;
			continue;
		}
		const shortExpr = arg.match(/^-[nEru]*e(.+)$/);
		if (shortExpr) {
			scripts.push(shortExpr[1]);
			i++;
			continue;
		}
		return bin;
	}
	if (scripts.length === 0) {
		if (i >= args.length || argDynamic[i] || argSplitCapable[i]) return bin;
		scripts.push(args[i]);
		i++;
	}
	if (!sawDoubleDash) {
		for (let j = i; j < args.length; j++) {
			if (args[j] === "--" && !argDynamic[j] && !argSplitCapable[j]) break;
			if (args[j].length > 1 && args[j].startsWith("-")) return bin;
			if (argDynamic[j] && (args[j].startsWith("$") || args[j].startsWith("-") || argSplitCapable[j])) return bin;
			if (argSplitCapable[j] && /^[?*[]/.test(args[j])) return bin;
		}
	}
	return scripts.every(isReadOnlySedScript) ? undefined : bin;
}

const AWK_COND_KEYWORDS = new Set(["if", "while", "for"]);
const AWK_REGEX_FOLLOW_KEYWORDS = new Set(["return", "if", "while", "for", "in", "else", "do", "delete", "exit", "next", "nextfile", "case"]);

function isReadOnlyAwkProgram(prog: string): boolean {
	if (!prog.trim()) return false;
	let inPrint = false;
	let continuesLine = false;
	let parenDepth = 0;
	let pendingCondKeyword = false;
	const condParenStack: boolean[] = [];
	let expectRegex = true;
	let i = 0;
	while (i < prog.length) {
		const ch = prog[i];
		if (ch === "\\" && (prog[i + 1] === "\n" || (prog[i + 1] === "\r" && prog[i + 2] === "\n"))) {
			i += prog[i + 1] === "\r" ? 3 : 2;
			continue;
		}
		if (/\s/.test(ch)) {
			if (ch === "\n") {
				if (!continuesLine && parenDepth === 0) inPrint = false;
				expectRegex = true;
			}
			i++;
			continue;
		}
		if (ch === "#") {
			while (i < prog.length && prog[i] !== "\n") i++;
			continue;
		}
		if (ch === '"') {
			pendingCondKeyword = false;
			continuesLine = false;
			i++;
			let closed = false;
			while (i < prog.length) {
				if (prog[i] === "\\") {
					i += 2;
					continue;
				}
				if (prog[i] === '"') {
					closed = true;
					i++;
					break;
				}
				i++;
			}
			if (!closed) return false;
			expectRegex = false;
			continue;
		}
		if (ch === "/" && expectRegex) {
			pendingCondKeyword = false;
			continuesLine = false;
			i++;
			let closed = false;
			let inClass = false;
			while (i < prog.length) {
				const rc = prog[i];
				if (rc === "\\") {
					i += 2;
					continue;
				}
				if (rc === "[") inClass = true;
				else if (rc === "]" && inClass) inClass = false;
				else if (rc === "/" && !inClass) {
					closed = true;
					i++;
					break;
				}
				i++;
			}
			if (!closed) return false;
			expectRegex = false;
			continue;
		}
		if (ch === "@") return false;
		if (ch === "|") {
			pendingCondKeyword = false;
			if (prog[i + 1] === "|") {
				i += 2;
				continuesLine = true;
				expectRegex = true;
				continue;
			}
			return false;
		}
		if (ch === ">") {
			pendingCondKeyword = false;
			if (prog[i + 1] === ">") return false;
			if (inPrint && parenDepth === 0) return false;
			i += prog[i + 1] === "=" ? 2 : 1;
			continuesLine = true;
			expectRegex = true;
			continue;
		}
		if (ch === ";" || ch === "{" || ch === "}") {
			pendingCondKeyword = false;
			inPrint = false;
			continuesLine = false;
			expectRegex = true;
			i++;
			continue;
		}
		if (ch === "(") {
			parenDepth++;
			condParenStack.push(pendingCondKeyword);
			pendingCondKeyword = false;
			continuesLine = true;
			expectRegex = true;
			i++;
			continue;
		}
		if (ch === ")") {
			pendingCondKeyword = false;
			parenDepth--;
			if (parenDepth < 0) return false;
			const wasCond = condParenStack.pop() ?? false;
			continuesLine = wasCond;
			expectRegex = wasCond;
			i++;
			continue;
		}
		if (/[A-Za-z_]/.test(ch)) {
			let j = i + 1;
			while (j < prog.length && /[A-Za-z0-9_]/.test(prog[j])) j++;
			const word = prog.slice(i, j);
			if (word === "system" || word === "getline" || word === "close" || word === "fflush") return false;
			pendingCondKeyword = AWK_COND_KEYWORDS.has(word);
			if (word === "print" || word === "printf") {
				inPrint = true;
				continuesLine = false;
				expectRegex = true;
			} else {
				continuesLine = word === "in" || word === "else" || word === "do";
				expectRegex = AWK_REGEX_FOLLOW_KEYWORDS.has(word);
			}
			i = j;
			continue;
		}
		pendingCondKeyword = false;
		if (/[0-9]/.test(ch)) {
			while (i < prog.length && /[0-9.]/.test(prog[i])) i++;
			continuesLine = false;
			expectRegex = false;
			continue;
		}
		if (ch === "$" || ch === "]" || (ch === "+" && prog[i + 1] === "+") || (ch === "-" && prog[i + 1] === "-")) {
			continuesLine = ch === "$";
			expectRegex = false;
			i += ch === "+" || ch === "-" ? 2 : 1;
			continue;
		}
		if (
			(ch === "&" && prog[i + 1] === "&") ||
			(ch === "!" && prog[i + 1] === "~") ||
			(ch === "=" && prog[i + 1] === "=") ||
			(ch === "!" && prog[i + 1] === "=") ||
			(ch === "<" && prog[i + 1] === "=")
		) {
			i += 2;
		} else {
			i++;
		}
		continuesLine = true;
		expectRegex = true;
	}
	return parenDepth === 0;
}

function checkAwkInvocation(
	bin: string,
	args: readonly string[],
	argDynamic: readonly boolean[],
	argSplitCapable: readonly boolean[],
): string | undefined {
	if (isVersionOrHelpOnly(args) && argDynamic.every((d) => !d) && argSplitCapable.every((s) => !s)) return undefined;
	const programs: string[] = [];
	let sawDoubleDash = false;
	let i = 0;
	while (i < args.length && args[i].startsWith("-")) {
		const arg = args[i];
		if (arg === "--") {
			if (argDynamic[i] || argSplitCapable[i]) return bin;
			sawDoubleDash = true;
			i++;
			break;
		}
		if (arg === "-") break;
		if (["-F", "--field-separator", "-v", "--assign"].includes(arg)) {
			if (argDynamic[i] || argSplitCapable[i] || i + 1 >= args.length || argSplitCapable[i + 1]) return bin;
			i += 2;
			continue;
		}
		if (/^-[Fv].+/.test(arg) || arg.startsWith("--field-separator=") || arg.startsWith("--assign=")) {
			if (argSplitCapable[i]) return bin;
			i++;
			continue;
		}
		if (arg === "-e" || arg === "--source") {
			if (argDynamic[i] || argSplitCapable[i] || i + 1 >= args.length || argDynamic[i + 1] || argSplitCapable[i + 1]) return bin;
			programs.push(args[i + 1]);
			i += 2;
			continue;
		}
		if (arg.startsWith("--source=")) {
			if (argDynamic[i] || argSplitCapable[i]) return bin;
			programs.push(arg.slice("--source=".length));
			i++;
			continue;
		}
		if (/^-e.+$/.test(arg)) {
			if (argDynamic[i] || argSplitCapable[i]) return bin;
			programs.push(arg.slice(2));
			i++;
			continue;
		}
		return bin;
	}
	if (programs.length === 0) {
		if (i >= args.length || argDynamic[i] || argSplitCapable[i]) return bin;
		programs.push(args[i]);
		i++;
	}
	if (!sawDoubleDash) {
		for (let j = i; j < args.length; j++) {
			if (args[j] === "--" && !argDynamic[j] && !argSplitCapable[j]) break;
			if (args[j].length > 1 && args[j].startsWith("-")) return bin;
			if (argDynamic[j] && (args[j].startsWith("$") || args[j].startsWith("-") || argSplitCapable[j])) return bin;
			if (argSplitCapable[j] && /^[?*[]/.test(args[j])) return bin;
		}
	}
	return programs.every(isReadOnlyAwkProgram) ? undefined : bin;
}

const SHELL_READONLY_COMMANDS = new Set([
	"cat",
	"tac",
	"nl",
	"head",
	"tail",
	"wc",
	"cut",
	"tr",
	"rev",
	"paste",
	"comm",
	"join",
	"fold",
	"fmt",
	"expand",
	"unexpand",
	"column",
	"strings",
	"od",
	"hexdump",
	"cmp",
	"diff",
	"ls",
	"dir",
	"vdir",
	"stat",
	"readlink",
	"realpath",
	"basename",
	"dirname",
	"pwd",
	"du",
	"df",
	"md5sum",
	"sha1sum",
	"sha256sum",
	"sha512sum",
	"shasum",
	"cksum",
	"b2sum",
	"echo",
	"true",
	"false",
	"test",
	"[",
	"cd",
	"which",
	"type",
	"whereis",
	"uname",
	"id",
	"whoami",
	"uptime",
	"nproc",
	"arch",
	"printenv",
	"getconf",
	"locale",
	"ps",
	"pgrep",
	"jq",
]);

function checkShellWriteInvocation(
	inv: ShellInvocation,
	env: Readonly<Record<string, string | undefined>>,
): string | undefined {
	const { bin, args, argDynamic, argSplitCapable } = inv;
	const effectiveEnv = (name: string): string | undefined => (inv.unsetEnv.has(name) ? undefined : env[name]);
	if (SHELL_WRITE_COMMANDS.has(bin)) return bin;
	if (bin === "hc" || bin === "herdr-app" || bin === "reflex" || bin === "ovnfs" || bin === "supercomputer") {
		return shellControlInvocation(inv);
	}
	if (SHELL_READONLY_COMMANDS.has(bin)) return undefined;
	if (bin === "grep" || bin === "egrep" || bin === "fgrep") {
		if (effectiveEnv("GREP_OPTIONS")) return `${bin} (GREP_OPTIONS)`;
		return undefined;
	}
	if (bin === "rg") {
		const rgValFlags = new Set([
			"-e", "--regexp", "-g", "--glob", "--iglob", "-t", "--type", "-T", "--type-not",
			"-f", "--file", "-m", "--max-count", "-A", "-B", "-C",
			"--after-context", "--before-context", "--context", "--color", "--colors",
			"-r", "--replace", "-E", "--encoding", "-j", "--threads",
			"--max-depth", "-d", "--max-filesize", "--type-add", "--type-clear",
			"--engine", "--sort", "--sortr", "--context-separator",
			"--field-context-separator", "--field-match-separator", "--path-separator",
			"--ignore-file",
		]);
		let hasNoConfig = false;
		for (let i = 0; i < args.length; i++) {
			const arg = args[i];
			if (arg === "--" && !argDynamic[i] && !argSplitCapable[i]) break;
			if (
				arg === "--pre" || arg.startsWith("--pre=") ||
				arg === "--pre-glob" || arg.startsWith("--pre-glob=") ||
				arg === "--hostname-bin" || arg.startsWith("--hostname-bin=")
			) {
				return "rg --pre";
			}
			if (argSplitCapable[i] && (argDynamic[i] || /^[?*[]/.test(arg))) return "rg";
			if (!argDynamic[i] && !argSplitCapable[i] && arg === "--no-config") {
				hasNoConfig = true;
				continue;
			}
			const takesNextShortVal =
				arg.length >= 2 &&
				/^-[a-zA-Z0-9]+$/.test(arg) &&
				/^-[^egftTmABCrdEj-]*[egftTmABCrdEj]$/.test(arg);
			if (!argDynamic[i] && !argSplitCapable[i] && (rgValFlags.has(arg) || takesNextShortVal)) {
				if (i + 1 >= args.length || argSplitCapable[i + 1]) return "rg";
				i++;
				continue;
			}
			if (argDynamic[i] && (arg.startsWith("$") || arg.startsWith("-"))) return "rg";
		}
		if (effectiveEnv("RIPGREP_CONFIG_PATH") && !hasNoConfig) return "rg (RIPGREP_CONFIG_PATH)";
		return undefined;
	}
	if (bin === "uniq") {
		const boolFlags = new Set(["--count", "--repeated", "--all-repeated", "--ignore-case", "--unique", "--zero-terminated", "--group", "--version", "--help"]);
		const valueFlags = new Set(["-f", "--skip-fields", "-s", "--skip-chars", "-w", "--check-chars"]);
		const inlineValRe = /^(?:-[cdDiuz]*[fsw].+|--(?:skip-fields|skip-chars|check-chars|all-repeated|group)=)/;
		let positionals = 0;
		let sawDoubleDash = false;
		for (let i = 0; i < args.length; i++) {
			const arg = args[i];
			if (sawDoubleDash) {
				if (argSplitCapable[i]) return "uniq write";
				positionals++;
				if (positionals > 1) return "uniq write";
				continue;
			}
			if (arg === "--") {
				if (argDynamic[i] || argSplitCapable[i]) return "uniq write";
				sawDoubleDash = true;
				continue;
			}
			if (arg === "-") {
				positionals++;
				if (positionals > 1) return "uniq write";
				continue;
			}
			if (argSplitCapable[i]) return "uniq write";
			if (arg.startsWith("-")) {
				if (!argDynamic[i] && (boolFlags.has(arg) || /^-[cdDiuz]+$/.test(arg))) continue;
				if (!argDynamic[i] && (valueFlags.has(arg) || /^-[cdDiuz]*[fsw]$/.test(arg))) {
					if (i + 1 >= args.length || argSplitCapable[i + 1]) return "uniq write";
					i++;
					continue;
				}
				if (inlineValRe.test(arg)) continue;
				return "uniq write";
			}
			if (argDynamic[i] && arg.startsWith("$")) return "uniq write";
			positionals++;
			if (positionals > 1) return "uniq write";
		}
		return undefined;
	}
	if (bin === "date") {
		const boolFlags = new Set(["-u", "--utc", "--universal", "-R", "--rfc-email", "--rfc-2822", "-I", "--iso-8601", "--resolution", "--debug", "--version", "--help"]);
		const valueFlags = new Set(["-d", "--date", "-f", "--file", "-r", "--reference"]);
		const inlineValRe = /^(?:-[uR]*[dfr].+|-I.+|--(?:date|file|reference|iso-8601|rfc-3339)=)/;
		let sawDoubleDash = false;
		for (let i = 0; i < args.length; i++) {
			const arg = args[i];
			if (sawDoubleDash) {
				if (argSplitCapable[i] || !arg.startsWith("+")) return "date write";
				continue;
			}
			if (arg === "--") {
				if (argDynamic[i] || argSplitCapable[i]) return "date write";
				sawDoubleDash = true;
				continue;
			}
			if (argSplitCapable[i]) return "date write";
			if (arg.startsWith("-")) {
				if (!argDynamic[i] && (boolFlags.has(arg) || /^-[uR]+$/.test(arg))) continue;
				if (!argDynamic[i] && (valueFlags.has(arg) || /^-[uR]*[dfr]$/.test(arg))) {
					if (i + 1 >= args.length || argSplitCapable[i + 1]) return "date write";
					i++;
					continue;
				}
				if (inlineValRe.test(arg)) continue;
				return "date write";
			}
			if (!arg.startsWith("+")) return "date write";
		}
		return undefined;
	}
	if (bin === "printf") {
		if (args.length > 0 && args[0] !== "--") {
			if (argSplitCapable[0]) return "printf";
			if (args[0] === "-v" || args[0].startsWith("-v")) return "printf -v";
			if (argDynamic[0] && (args[0].startsWith("$") || args[0].startsWith("-"))) return "printf";
		}
		return undefined;
	}
	if (bin === "file") {
		const boolFlags = new Set([
			"-b", "--brief",
			"-c", "--checking-printout",
			"-d", "--debug",
			"-E",
			"-h", "--no-dereference",
			"-i", "--mime",
			"--apple",
			"--extension",
			"--mime-type",
			"--mime-encoding",
			"-k", "--keep-going",
			"-l", "--list",
			"-L", "--dereference",
			"-n", "--no-buffer",
			"-N", "--no-pad",
			"-0", "--print0",
			"-p", "--preserve-date",
			"-r", "--raw",
			"-s", "--special-files",
			"-v", "--version",
			"-z", "--uncompress",
			"-Z", "--uncompress-noreport",
			"--help",
		]);
		const valueFlags = new Set([
			"-e", "--exclude",
			"--exclude-quiet",
			"-f", "--files-from",
			"-F", "--separator",
			"-m", "--magic-file",
			"-P", "--parameter",
		]);
		const shortBoolRe = /^-[bcdEhiklLnN0prsvzZ]+$/;
		const shortValOnlyRe = /^-[bcdEhiklLnN0prsvzZ]*[efFmP]$/;
		const inlineValRe = /^(?:-[bcdEhiklLnN0prsvzZ]*[efFmP].+|--(?:exclude|exclude-quiet|files-from|separator|magic-file|parameter)=)/;
		let usesUncompress = false;
		let sawDoubleDash = false;
		for (let i = 0; i < args.length; i++) {
			const arg = args[i];
			if (sawDoubleDash) {
				if (argSplitCapable[i] && argDynamic[i]) return "file";
				continue;
			}
			if (arg === "--") {
				if (argDynamic[i] || argSplitCapable[i]) return "file";
				sawDoubleDash = true;
				continue;
			}
			if (arg === "-") continue;
			if (arg === "-C" || arg === "--compile" || /^-[a-zA-Z]*C/.test(arg)) return "file -C";
			if (argSplitCapable[i] && (argDynamic[i] || /^[?*[]/.test(arg))) return "file";
			if (arg.startsWith("-")) {
				if (!argDynamic[i] && !argSplitCapable[i] && (boolFlags.has(arg) || shortBoolRe.test(arg))) {
					if (arg === "--uncompress" || arg === "--uncompress-noreport" || (shortBoolRe.test(arg) && /[zZ]/.test(arg))) {
						usesUncompress = true;
					}
					continue;
				}
				if (!argDynamic[i] && !argSplitCapable[i] && (valueFlags.has(arg) || shortValOnlyRe.test(arg))) {
					if (shortValOnlyRe.test(arg) && /[zZ]/.test(arg)) usesUncompress = true;
					if (i + 1 >= args.length || argSplitCapable[i + 1]) return "file";
					i++;
					continue;
				}
				if (!argSplitCapable[i] && inlineValRe.test(arg)) {
					if (!arg.startsWith("--") && /^-[bcdEhiklLnN0prsvzZ]*[zZ][bcdEhiklLnN0prsvzZ]*[efFmP]/.test(arg)) usesUncompress = true;
					continue;
				}
				return "file";
			}
			if (argDynamic[i] && arg.startsWith("$")) return "file";
		}
		if (
			usesUncompress &&
			(effectiveEnv("GZIP") || effectiveEnv("BZIP") || effectiveEnv("BZIP2") || effectiveEnv("XZ_OPT") || effectiveEnv("XZ_DEFAULTS"))
		) {
			return "file (compressor env)";
		}
		return undefined;
	}
	if (bin === "sed" || bin === "gsed") return checkSedInvocation(bin, args, argDynamic, argSplitCapable);
	if (bin === "awk" || bin === "gawk" || bin === "mawk" || bin === "nawk") return checkAwkInvocation(bin, args, argDynamic, argSplitCapable);
	if ((bin === "perl" || bin === "ruby") && args.some((arg) => /^-[a-zA-Z]*i/.test(arg))) return `${bin} -i`;
	if (bin === "find") {
		const safeValFlags = new Set([
			"-name",
			"-iname",
			"-path",
			"-ipath",
			"-wholename",
			"-iwholename",
			"-regex",
			"-iregex",
			"-type",
			"-maxdepth",
			"-mindepth",
			"-size",
			"-mtime",
			"-mmin",
			"-newer",
			"-user",
			"-group",
			"-perm",
			"-samefile",
			"-inum",
			"-links",
		]);
		for (let i = 0; i < args.length; i++) {
			const arg = args[i];
			if (["-delete", "-exec", "-execdir", "-ok", "-okdir", "-fprint", "-fprint0", "-fprintf", "-fwrite", "-fls"].includes(arg)) {
				return `find ${arg}`;
			}
			if (argSplitCapable[i] && argDynamic[i]) return "find";
			if (!argDynamic[i] && !argSplitCapable[i] && safeValFlags.has(arg)) {
				if (i + 1 >= args.length || (argSplitCapable[i + 1] && argDynamic[i + 1])) return "find";
				i++;
				continue;
			}
			if (argDynamic[i] && (arg.startsWith("$") || arg.startsWith("-"))) return "find";
		}
		return undefined;
	}
	if (bin === "sort") {
		const boolFlags = new Set([
			"--ignore-leading-blanks",
			"--dictionary-order",
			"--ignore-case",
			"--general-numeric-sort",
			"--ignore-nonprinting",
			"--month-sort",
			"--human-numeric-sort",
			"--numeric-sort",
			"--random-sort",
			"--reverse",
			"--version-sort",
			"--unique",
			"--zero-terminated",
			"--check",
			"--check=diagnose-first",
			"--check=quiet",
			"--check=silent",
			"--merge",
			"--stable",
			"--debug",
			"--version",
			"--help",
		]);
		const valueFlags = new Set([
			"-t",
			"--field-separator",
			"-k",
			"--key",
			"-S",
			"--buffer-size",
			"-T",
			"--temporary-directory",
			"--parallel",
			"--batch-size",
			"--sort",
			"--random-source",
			"--files0-from",
		]);
		const inlineValRe =
			/^(?:-[bdfgiMhnRrVuzcCms]*[tkST].+|--(?:field-separator|key|buffer-size|temporary-directory|parallel|batch-size|sort|random-source|files0-from)=)/;
		for (let i = 0; i < args.length; i++) {
			const arg = args[i];
			if (arg === "--" && !argDynamic[i] && !argSplitCapable[i]) break;
			if (arg === "-") continue;
			if (arg === "-o" || /^-[a-zA-Z]*o/.test(arg) || arg === "--output" || arg.startsWith("--output=")) return "sort -o";
			if (arg === "--compress-program" || arg.startsWith("--compress-program=")) return "sort --compress-program";
			if (argSplitCapable[i] && (argDynamic[i] || /^[?*[]/.test(arg))) return "sort -o";
			if (arg.startsWith("-")) {
				if (!argDynamic[i] && !argSplitCapable[i] && (boolFlags.has(arg) || /^-[bdfgiMhnRrVuzcCms]+$/.test(arg))) continue;
				if (!argDynamic[i] && !argSplitCapable[i] && (valueFlags.has(arg) || /^-[bdfgiMhnRrVuzcCms]*[tkST]$/.test(arg))) {
					if (i + 1 >= args.length || argSplitCapable[i + 1]) return "sort -o";
					i++;
					continue;
				}
				if (!argSplitCapable[i] && inlineValRe.test(arg)) continue;
				return "sort";
			}
			if (argDynamic[i] && arg.startsWith("$")) return "sort -o";
		}
		return undefined;
	}
	if (bin === "git") {
		if (hasUntrustedGitEnv(env, inv.unsetEnv)) return "git (env config)";
		const trustedHelperGitEnv = isTrustedHelperGitEnv(env, inv.unsetEnv);
		const globalBoolFlags = new Set([
			"-v", "--version", "-h", "--help",
			"--no-optional-locks", "--no-replace-objects", "--no-lazy-fetch", "--no-advice",
			"--bare", "--literal-pathspecs", "--glob-pathspecs", "--noglob-pathspecs", "--icase-pathspecs",
		]);
		const globalValFlags = new Set(["-C", "--git-dir", "--work-tree", "--namespace", "--super-prefix"]);
		const globalInlineValRe = /^(?:-C.+|--(?:git-dir|work-tree|namespace|super-prefix)=.+)$/;
		let cliFsmonitorDisabled = false;
		let cliPagerDisabled = false;
		let cliGpgDisabled = false;
		let cliStashNoPatch = false;
		let sawPaginate = false;
		const recordSafeCliConfig = (kv: string): boolean => {
			if (!SAFE_GIT_CLI_CONFIGS.has(kv)) return false;
			if (kv === "core.fsmonitor=false") cliFsmonitorDisabled = true;
			if (kv === "core.pager=cat") cliPagerDisabled = true;
			if (kv === "gpg.program=false") cliGpgDisabled = true;
			if (kv === "stash.showPatch=false") cliStashNoPatch = true;
			return true;
		};
		let idx = 0;
		while (idx < args.length && args[idx].startsWith("-")) {
			const flag = args[idx];
			if (argDynamic[idx] || argSplitCapable[idx]) return "git";
			if (flag === "-c") {
				if (idx + 1 >= args.length || argDynamic[idx + 1] || argSplitCapable[idx + 1] || !recordSafeCliConfig(args[idx + 1])) {
					return "git -c";
				}
				idx += 2;
				continue;
			}
			if (flag.startsWith("-c")) {
				if (!recordSafeCliConfig(flag.slice(2))) return "git -c";
				idx++;
				continue;
			}
			if (
				flag === "--config-env" ||
				flag.startsWith("--config-env=") ||
				flag === "--exec-path" ||
				flag.startsWith("--exec-path=") ||
				flag === "--attr-source" ||
				flag.startsWith("--attr-source=")
			) {
				return "git -c";
			}
			if (flag === "-P" || flag === "--no-pager") {
				cliPagerDisabled = true;
				idx++;
				continue;
			}
			if (flag === "-p" || flag === "--paginate") {
				sawPaginate = true;
				idx++;
				continue;
			}
			if (globalBoolFlags.has(flag)) {
				idx++;
				continue;
			}
			if (globalValFlags.has(flag)) {
				if (idx + 1 >= args.length || argSplitCapable[idx + 1]) return "git";
				idx += 2;
				continue;
			}
			if (globalInlineValRe.test(flag)) {
				idx++;
				continue;
			}
			return "git";
		}
		const hasSafeFsmonitor = trustedHelperGitEnv || cliFsmonitorDisabled;
		const hasSafePager = trustedHelperGitEnv || cliPagerDisabled || effectiveEnv("GIT_PAGER") === "cat";
		const hasSafeGpg = trustedHelperGitEnv || cliGpgDisabled;
		const hasSafeStashNoPatch = trustedHelperGitEnv || cliStashNoPatch;
		if (sawPaginate && !hasSafePager) return "git -p";
		const sub = args[idx];
		if (!sub) return undefined;
		if (argDynamic[idx] || argSplitCapable[idx]) return "git";
		const rest = args.slice(idx + 1);
		const restDynamic = argDynamic.slice(idx + 1);
		const restSplit = argSplitCapable.slice(idx + 1);
		const ddIdx = rest.findIndex((arg, k) => arg === "--" && !restDynamic[k] && !restSplit[k]);
		const preDashLen = ddIdx === -1 ? rest.length : ddIdx;
		const preDash = rest.slice(0, preDashLen);
		const gitReadValFlags = new Set([
			"-n",
			"--max-count",
			"-S",
			"-G",
			"-L",
			...(sub === "grep" ? ["-e", "-f"] : []),
			"--grep",
			"--author",
			"--committer",
			"--since",
			"--after",
			"--until",
			"--before",
			"--skip",
			"--date",
		]);
		const nonPatchSummaryRe = /^(?:--stat(?:=.*)?|--numstat|--shortstat|--summary|--name-only|--name-status|--raw|--check|--dirstat(?:=.*)?|--no-patch|-s)$/;
		const patchFlagRe = /^(?:-p|-u|-U.*|--patch|--patch-with-raw|--patch-with-stat|-c|--cc|--unified(?:=.*)?|--word-diff(?:=.*)?|--word-diff-regex(?:=.*)?|-S.*|-G.*|-L.*|--pickaxe-all|--pickaxe-regex|-[a-zA-Z]*[puSGL][a-zA-Z0-9]*)$/;
		const scanGitPreDash = (
			startOffset: number,
			safeValFlags?: ReadonlySet<string>,
		): {
			unresolved: boolean;
			forbidden?: string;
			hasNoExtDiff: boolean;
			hasNoTextconv: boolean;
			hasNonPatchSummary: boolean;
			hasPatchFlag: boolean;
			positionals: string[];
		} => {
			let unresolved = false;
			let forbidden: string | undefined;
			let hasNoExtDiff = false;
			let hasNoTextconv = false;
			let hasNonPatchSummary = false;
			let hasPatchFlag = false;
			const positionals: string[] = [];
			for (let k = startOffset; k < preDashLen; k++) {
				const arg = rest[k];
				if (arg === "--output" || arg.startsWith("--output=")) {
					forbidden ??= `git ${sub} --output`;
					continue;
				}
				if (arg === "--ext-diff") {
					forbidden ??= `git ${sub} --ext-diff`;
					continue;
				}
				if (arg === "--textconv") {
					forbidden ??= `git ${sub} --textconv`;
					continue;
				}
				if (arg === "--filters") {
					forbidden ??= `git ${sub} --filters`;
					continue;
				}
				if (arg === "--batch-command") {
					forbidden ??= `git ${sub} --batch-command`;
					continue;
				}
				if (arg === "-O" || arg.startsWith("-O") || arg === "--open-files-in-pager" || arg.startsWith("--open-files-in-pager=")) {
					forbidden ??= `git ${sub} -O`;
					continue;
				}
				if (!hasSafeGpg && (arg === "--show-signature" || /^--(?:pretty|format)=.*%G/.test(arg))) {
					forbidden ??= `git ${sub} --show-signature`;
					continue;
				}
				if (restSplit[k] && (restDynamic[k] || /^[?*[]/.test(arg))) {
					unresolved = true;
					continue;
				}
				if (!restDynamic[k] && !restSplit[k]) {
					if (arg === "--no-ext-diff") {
						hasNoExtDiff = true;
						continue;
					}
					if (arg === "--no-textconv") {
						hasNoTextconv = true;
						continue;
					}
					if (nonPatchSummaryRe.test(arg)) hasNonPatchSummary = true;
					if (patchFlagRe.test(arg)) hasPatchFlag = true;
					if (safeValFlags?.has(arg)) {
						if (k + 1 >= preDashLen || restSplit[k + 1]) {
							unresolved = true;
							continue;
						}
						k++;
						continue;
					}
				}
				if (restDynamic[k] && (arg.startsWith("$") || arg.startsWith("-"))) {
					unresolved = true;
					continue;
				}
				if (!arg.startsWith("-")) positionals.push(arg);
			}
			return { unresolved, forbidden, hasNoExtDiff, hasNoTextconv, hasNonPatchSummary, hasPatchFlag, positionals };
		};
		const hasUnresolvedPreDashOption = (safeValFlags?: ReadonlySet<string>): boolean =>
			scanGitPreDash(0, safeValFlags).unresolved;
		if (sub === "cat-file") {
			const catFileBoolFlags = new Set([
				"-t", "-s", "-e", "-p",
				"--batch", "--batch-check", "--batch-all-objects",
				"--buffer", "--unordered", "--allow-unknown-type", "--follow-symlinks",
				"-z", "-Z", "--mailmap", "--no-mailmap", "--use-mailmap", "--no-use-mailmap",
				"-h", "--help",
			]);
			const catFileInlineRe = /^--(?:batch|batch-check)=/;
			for (let k = 0; k < preDashLen; k++) {
				const arg = rest[k];
				if (arg === "--filters" || arg === "--textconv" || arg === "--batch-command") return `git cat-file ${arg}`;
				if (restSplit[k] && (restDynamic[k] || /^[?*[]/.test(arg))) return "git cat-file";
				if (arg.startsWith("-")) {
					if (!restDynamic[k] && !restSplit[k] && (catFileBoolFlags.has(arg) || catFileInlineRe.test(arg))) continue;
					return "git cat-file";
				}
				if (restDynamic[k] && arg.startsWith("$")) return "git cat-file";
			}
			return undefined;
		}
		const fsmonitorSubs = new Set(["status", "diff", "blame", "grep", "ls-files"]);
		const readSubs = new Set(["status", "log", "diff", "show", "rev-parse", "ls-files", "blame", "grep", "describe", "name-rev", "merge-base", "shortlog", "for-each-ref"]);
		if (readSubs.has(sub)) {
			const scan = scanGitPreDash(0, gitReadValFlags);
			if (scan.forbidden) return scan.forbidden;
			if (scan.unresolved) return `git ${sub}`;
			if (fsmonitorSubs.has(sub) && !hasSafeFsmonitor) return `git ${sub} (fsmonitor)`;
			if (sub === "diff") {
				if ((scan.hasPatchFlag || !scan.hasNonPatchSummary) && !(scan.hasNoExtDiff && scan.hasNoTextconv)) {
					return "git diff (requires --no-ext-diff --no-textconv)";
				}
			} else if (sub === "show") {
				const pureBlobSpecs =
					!scan.hasPatchFlag &&
					!scan.hasNonPatchSummary &&
					ddIdx === -1 &&
					scan.positionals.length > 0 &&
					scan.positionals.every((p) => p.includes(":"));
				if (!pureBlobSpecs && (scan.hasPatchFlag || !scan.hasNonPatchSummary) && !(scan.hasNoExtDiff && scan.hasNoTextconv)) {
					return "git show (requires --no-ext-diff --no-textconv)";
				}
			} else if (sub === "log") {
				if (scan.hasPatchFlag && !(scan.hasNoExtDiff && scan.hasNoTextconv)) {
					return "git log (requires --no-ext-diff --no-textconv)";
				}
			} else if (sub === "blame") {
				if (!scan.hasNoTextconv) return "git blame (requires --no-textconv)";
			}
			return undefined;
		}
		if (sub === "reflog") {
			const scan = scanGitPreDash(0, gitReadValFlags);
			if (scan.forbidden) return scan.forbidden;
			if (scan.unresolved) return "git reflog";
			if (scan.hasPatchFlag && !(scan.hasNoExtDiff && scan.hasNoTextconv)) {
				return "git reflog (requires --no-ext-diff --no-textconv)";
			}
			if (rest.length === 0) return undefined;
			if (!restDynamic[0] && !restSplit[0] && (rest[0] === "show" || rest[0] === "list" || rest[0] === "exists")) return undefined;
			if (rest[0].startsWith("-") && !preDash.some((arg) => ["expire", "delete", "drop", "write"].includes(arg))) return undefined;
			return `git reflog ${rest[0]}`;
		}
		if (sub === "remote") {
			if (hasUnresolvedPreDashOption()) return "git remote";
			if (rest.length === 0 || rest.every((arg, k) => !restDynamic[k] && !restSplit[k] && (arg === "-v" || arg === "--verbose"))) return undefined;
			if (!restDynamic[0] && !restSplit[0] && (rest[0] === "show" || rest[0] === "get-url")) return undefined;
			return `git remote ${rest[0]}`;
		}
		if (sub === "branch" || sub === "tag") {
			if (rest.length === 0) return undefined;
			const boolFlags =
				sub === "branch"
					? new Set(["-a", "--all", "-r", "--remotes", "-v", "-vv", "--verbose", "-q", "--quiet", "-i", "--ignore-case", "--show-current", "--abbrev", "--no-abbrev", "--color", "--no-color", "--column", "--no-column", "--omit-empty"])
					: new Set(["-v", "--verify", "-n", "-i", "--ignore-case", "--color", "--no-color", "--column", "--no-column", "--omit-empty"]);
			const optCommitFlags = new Set(["--contains", "--no-contains", "--merged", "--no-merged", "--points-at"]);
			const reqValFlags = new Set(["--sort", "--format"]);
			const inlineValRe = sub === "tag" ? /^(?:--(?:contains|no-contains|merged|no-merged|points-at|sort|format|color|column|abbrev)=|-n[0-9]+$)/ : /^--(?:contains|no-contains|merged|no-merged|points-at|sort|format|color|column|abbrev)=/;
			let sawList = false;
			let sawDoubleDash = false;
			let ok = true;
			for (let k = 0; k < rest.length; k++) {
				const arg = rest[k];
				if (sawDoubleDash) {
					if (!sawList || (restSplit[k] && restDynamic[k])) {
						ok = false;
						break;
					}
					continue;
				}
				if (arg === "--") {
					if (restDynamic[k] || restSplit[k] || !sawList) {
						ok = false;
						break;
					}
					sawDoubleDash = true;
					continue;
				}
				if (restSplit[k] && (restDynamic[k] || /^[?*[]/.test(arg))) {
					ok = false;
					break;
				}
				if (!restDynamic[k] && (arg === "-l" || arg === "--list")) {
					sawList = true;
					continue;
				}
				if (!restDynamic[k] && boolFlags.has(arg)) continue;
				if (!restDynamic[k] && optCommitFlags.has(arg)) {
					if (k + 1 < rest.length && !rest[k + 1].startsWith("-")) {
						if (restSplit[k + 1] || (restDynamic[k + 1] && rest[k + 1].startsWith("$"))) {
							ok = false;
							break;
						}
						k++;
					}
					continue;
				}
				if (!restDynamic[k] && reqValFlags.has(arg)) {
					if (k + 1 >= rest.length || restSplit[k + 1] || (restDynamic[k + 1] && rest[k + 1].startsWith("$"))) {
						ok = false;
						break;
					}
					k++;
					continue;
				}
				if (inlineValRe.test(arg) && !restSplit[k]) continue;
				if (arg.startsWith("-") || !sawList || (restDynamic[k] && arg.startsWith("$"))) {
					ok = false;
					break;
				}
			}
			if (ok) return undefined;
			return `git ${sub}`;
		}
		if (sub === "stash") {
			if (rest.length === 0 || restDynamic[0] || restSplit[0]) return "git stash";
			if (rest[0] === "list") {
				const scan = scanGitPreDash(1, gitReadValFlags);
				if (scan.forbidden) return scan.forbidden;
				if (scan.unresolved) return "git stash";
				if (scan.hasPatchFlag && !(scan.hasNoExtDiff && scan.hasNoTextconv)) {
					return "git stash (requires --no-ext-diff --no-textconv)";
				}
				return undefined;
			}
			if (rest[0] === "show") {
				const scan = scanGitPreDash(1, gitReadValFlags);
				if (scan.forbidden) return scan.forbidden;
				if (scan.unresolved) return "git stash";
				if ((scan.hasPatchFlag || (!hasSafeStashNoPatch && !scan.hasNonPatchSummary)) && !(scan.hasNoExtDiff && scan.hasNoTextconv)) {
					return "git stash show (requires --no-ext-diff --no-textconv)";
				}
				return undefined;
			}
			return `git stash ${rest[0]}`;
		}
		if (sub === "config") {
			if (hasUnresolvedPreDashOption()) return "git config";
			if (preDash.some((arg) => ["--add", "--unset", "--unset-all", "--replace-all", "--rename-section", "--remove-section", "-e", "--edit", "--set", "--set-all"].includes(arg))) return "git config";
			if (preDash.some((arg, k) => !restDynamic[k] && !restSplit[k] && (arg === "--get" || arg === "--list" || arg === "-l" || arg === "--get-all" || arg === "--get-regexp"))) return undefined;
			return "git config";
		}
		if (sub === "worktree") {
			if (hasUnresolvedPreDashOption()) return "git worktree";
			if (rest.length === 0 || (!restDynamic[0] && !restSplit[0] && rest[0] === "list")) return undefined;
			return `git worktree ${rest[0]}`;
		}
		return `git ${sub}`;
	}
	if (bin === "gh") {
		const sub = args[0];
		if (!sub) return undefined;
		if (argDynamic[0] || argSplitCapable[0]) return "gh";
		if (["--version", "-v", "--help", "-h", "help", "status", "search"].includes(sub)) return undefined;
		if (sub === "api") {
			const boolFlags = new Set(["-i", "--include", "--paginate", "--slurp", "--silent", "--verbose", "-h", "--help"]);
			const valueFlags = new Set(["-H", "--header", "-q", "--jq", "-t", "--template", "--cache", "--hostname", "-p", "--preview"]);
			const inlineValRe = /^(?:-[Hqtp].+|--(?:header|jq|template|cache|hostname|preview)=)/;
			let sawDoubleDash = false;
			for (let i = 1; i < args.length; i++) {
				const arg = args[i];
				if (sawDoubleDash) {
					if (argSplitCapable[i]) return "gh api write";
					continue;
				}
				if (arg === "--") {
					if (argDynamic[i] || argSplitCapable[i]) return "gh api write";
					sawDoubleDash = true;
					continue;
				}
				if (argSplitCapable[i]) return "gh api write";
				if (arg === "-X" || arg === "--method") {
					if (argDynamic[i] || i + 1 >= args.length || argDynamic[i + 1] || argSplitCapable[i + 1]) return "gh api write";
					const method = args[i + 1].toUpperCase();
					if (method !== "GET" && method !== "HEAD") return `gh api ${method || "write"}`;
					i++;
					continue;
				}
				if (arg.startsWith("-X") || arg.startsWith("--method=")) {
					if (argDynamic[i]) return "gh api write";
					const method = (arg.startsWith("-X") ? arg.slice(2) : arg.slice("--method=".length)).toUpperCase();
					if (method !== "GET" && method !== "HEAD") return `gh api ${method || "write"}`;
					continue;
				}
				if (arg.startsWith("-")) {
					if (!argDynamic[i] && boolFlags.has(arg)) continue;
					if (!argDynamic[i] && valueFlags.has(arg)) {
						if (i + 1 >= args.length || argSplitCapable[i + 1]) return "gh api write";
						i++;
						continue;
					}
					if (inlineValRe.test(arg)) continue;
					return "gh api write";
				}
				if (argDynamic[i] && arg.startsWith("$")) return "gh api write";
			}
			return undefined;
		}
		if (argDynamic[1] || argSplitCapable[1]) return `gh ${sub}`;
		const action = args[1];
		if (action && ["view", "list", "status", "diff", "checks", "help", "-h", "--help"].includes(action)) return undefined;
		return `gh ${sub}${action ? ` ${action}` : ""}`;
	}
	if (["npm", "pnpm", "yarn", "pip", "pip3", "cargo"].includes(bin)) {
		const sub = args[0];
		if (!sub || argDynamic[0] || argSplitCapable[0]) return bin;
		for (let i = 1; i < args.length; i++) {
			if (argSplitCapable[i] && (argDynamic[i] || /^[?*[]/.test(args[i]))) return bin;
			if (argDynamic[i] && (args[i].startsWith("$") || args[i].startsWith("-"))) return bin;
		}
		const pkgAllowed: Record<string, ReadonlySet<string>> = {
			npm: new Set(["--version", "-v", "--help", "-h", "ls", "list", "view", "info", "show", "outdated", "why", "explain", "root", "prefix"]),
			pnpm: new Set(["--version", "-v", "--help", "-h", "ls", "list", "view", "info", "show", "outdated", "why", "root"]),
			yarn: new Set(["--version", "-v", "--help", "-h", "info", "list", "why", "outdated"]),
			pip: new Set(["--version", "-V", "--help", "-h", "list", "show", "check", "freeze"]),
			pip3: new Set(["--version", "-V", "--help", "-h", "list", "show", "check", "freeze"]),
			cargo: new Set(["--version", "-V", "--help", "-h", "locate-project", "read-manifest"]),
		};
		if (pkgAllowed[bin]?.has(sub)) return undefined;
		if (bin === "npm" && sub === "pkg" && !argDynamic[1] && !argSplitCapable[1] && args[1] === "get") return undefined;
		return `${bin} ${sub}`;
	}
	if (bin === "curl") {
		const boolFlags = new Set([
			"-q",
			"--disable",
			"--silent",
			"--show-error",
			"--location",
			"--head",
			"--include",
			"--verbose",
			"--fail",
			"--fail-with-body",
			"--insecure",
			"--get",
			"--http1.1",
			"--http2",
			"--ipv4",
			"--ipv6",
			"--compressed",
			"--no-buffer",
			"--globoff",
			"--no-progress-meter",
			"--version",
			"--help",
			"-V",
			"-h",
		]);
		const valueFlags = new Set([
			"-H",
			"--header",
			"-A",
			"--user-agent",
			"-e",
			"--referer",
			"-m",
			"--max-time",
			"--connect-timeout",
			"--retry",
			"--retry-delay",
			"--retry-max-time",
			"-r",
			"--range",
			"-b",
			"--cookie",
			"-u",
			"--user",
			"--url",
			"--resolve",
		]);
		const inlineValRe =
			/^(?:-[qsSLIivfkG046#]*[HAemrbu].+|--(?:header|user-agent|referer|max-time|connect-timeout|retry|retry-delay|retry-max-time|range|cookie|user|url|resolve)=)/;
		// Even `curl --version` parses ~/.curlrc unless -q/--disable is the very first option.
		const first = args[0];
		const disablesConfig =
			Boolean(first) &&
			!argDynamic[0] &&
			!argSplitCapable[0] &&
			(first === "-q" || first === "--disable" || /^-q[sSLIivfkG046#]+$/.test(first));
		if (!disablesConfig) return "curl write";
		for (let i = 0; i < args.length; i++) {
			const arg = args[i];
			if (arg === "--" && !argDynamic[i] && !argSplitCapable[i]) break;
			if (argSplitCapable[i] && (argDynamic[i] || /^[?*[]/.test(arg))) return "curl write";
			if (arg === "-X" || arg === "--request") {
				if (argDynamic[i] || argSplitCapable[i] || i + 1 >= args.length || argDynamic[i + 1] || argSplitCapable[i + 1]) return "curl write";
				const method = args[i + 1].toUpperCase();
				if (method !== "GET" && method !== "HEAD") return "curl write";
				i++;
				continue;
			}
			if (arg.startsWith("-X") || arg.startsWith("--request=")) {
				if (argDynamic[i] || argSplitCapable[i]) return "curl write";
				const method = (arg.startsWith("-X") ? arg.slice(2) : arg.slice("--request=".length)).toUpperCase();
				if (method !== "GET" && method !== "HEAD") return "curl write";
				continue;
			}
			if (arg.startsWith("-")) {
				if (!argDynamic[i] && !argSplitCapable[i] && (boolFlags.has(arg) || /^-[qsSLIivfkG046#]+$/.test(arg))) continue;
				if (!argDynamic[i] && !argSplitCapable[i] && (valueFlags.has(arg) || /^-[qsSLIivfkG046#]*[HAemrbu]$/.test(arg))) {
					if (i + 1 >= args.length || argSplitCapable[i + 1]) return "curl write";
					i++;
					continue;
				}
				if (!argSplitCapable[i] && inlineValRe.test(arg)) continue;
				return "curl write";
			}
			if (argDynamic[i] && arg.startsWith("$")) return "curl write";
		}
		return undefined;
	}
	if (bin === "wget") return "wget";
	if (bin === "tar") {
		if (effectiveEnv("TAR_OPTIONS")) return "tar (TAR_OPTIONS)";
		if (isVersionOrHelpOnly(args) && argDynamic.every((d) => !d) && argSplitCapable.every((s) => !s)) return undefined;
		const boolFlags = new Set([
			"--list",
			"--verbose",
			"--gzip",
			"--gunzip",
			"--bzip2",
			"--xz",
			"--auto-compress",
			"--zstd",
			"--numeric-owner",
			"--utc",
			"--full-time",
			"--force-local",
		]);
		const valueFlags = new Set(["-f", "--file", "--exclude", "-C", "--directory"]);
		const inlineValRe = /^(?:-[tvzjJa]*f.+|--(?:file|exclude|directory)=)/;
		let sawList = false;
		let forceLocal = false;
		let usesDecompress = false;
		let sawRemoteArchive = false;
		const isRemoteArchiveSpec = (spec: string): boolean => {
			const colon = spec.indexOf(":");
			if (colon === -1) return false;
			const slash = spec.indexOf("/");
			return slash === -1 || colon < slash;
		};
		for (let i = 0; i < args.length; i++) {
			const arg = args[i];
			if (arg === "--" && !argDynamic[i] && !argSplitCapable[i]) break;
			if (argSplitCapable[i] && (argDynamic[i] || /^[?*[]/.test(arg))) return "tar write";
			if (i === 0 && !arg.startsWith("-")) {
				if (argDynamic[0] || argSplitCapable[0] || !/^[tvzjJa]*t[tvzjJa]*f?$/.test(arg)) return "tar write";
				sawList = true;
				if (/[zjJa]/.test(arg)) usesDecompress = true;
				if (arg.endsWith("f")) {
					if (i + 1 >= args.length || argSplitCapable[i + 1]) return "tar write";
					if (argDynamic[i + 1] || isRemoteArchiveSpec(args[i + 1])) sawRemoteArchive = true;
					i++;
				}
				continue;
			}
			if (arg.startsWith("-")) {
				if (!argDynamic[i] && !argSplitCapable[i] && boolFlags.has(arg)) {
					if (arg === "--list") sawList = true;
					if (arg === "--force-local") forceLocal = true;
					if (["--gzip", "--gunzip", "--bzip2", "--xz", "--auto-compress"].includes(arg)) usesDecompress = true;
					continue;
				}
				if (!argDynamic[i] && !argSplitCapable[i] && /^-[tvzjJa]+$/.test(arg)) {
					if (arg.includes("t")) sawList = true;
					if (/[zjJa]/.test(arg)) usesDecompress = true;
					continue;
				}
				if (!argDynamic[i] && !argSplitCapable[i] && (valueFlags.has(arg) || /^-[tvzjJa]+f$/.test(arg))) {
					if (arg.includes("t")) sawList = true;
					if (/[zjJa]/.test(arg) && !arg.startsWith("--")) usesDecompress = true;
					if (i + 1 >= args.length || argSplitCapable[i + 1]) return "tar write";
					if (arg === "-f" || arg === "--file" || /^-[tvzjJa]+f$/.test(arg)) {
						if (argDynamic[i + 1] || isRemoteArchiveSpec(args[i + 1])) sawRemoteArchive = true;
					}
					i++;
					continue;
				}
				if (!argSplitCapable[i] && inlineValRe.test(arg)) {
					if (/^-[tvzjJa]*t[tvzjJa]*f.+/.test(arg)) sawList = true;
					if (/^-[tvzjJa]*[zjJa][tvzjJa]*f.+/.test(arg)) usesDecompress = true;
					if (arg.startsWith("--file=")) {
						const spec = arg.slice("--file=".length);
						if (argDynamic[i] || isRemoteArchiveSpec(spec)) sawRemoteArchive = true;
					} else if (/^-[tvzjJa]*f.+/.test(arg)) {
						const spec = arg.slice(arg.indexOf("f") + 1);
						if (argDynamic[i] || isRemoteArchiveSpec(spec)) sawRemoteArchive = true;
					}
					continue;
				}
				return "tar write";
			}
			if (argDynamic[i] && arg.startsWith("$")) return "tar write";
		}
		if (!sawList || (sawRemoteArchive && !forceLocal)) return "tar write";
		if (
			usesDecompress &&
			(effectiveEnv("GZIP") || effectiveEnv("BZIP") || effectiveEnv("BZIP2") || effectiveEnv("XZ_OPT") || effectiveEnv("XZ_DEFAULTS"))
		) {
			return "tar (compressor env)";
		}
		return undefined;
	}
	if (["unzip", "gunzip", "bzip2", "bunzip2", "xz", "unxz"].includes(bin)) return bin;
	if (bin === "gzip") {
		if (effectiveEnv("GZIP")) return "gzip (GZIP)";
		const boolFlags = new Set(["--stdout", "--to-stdout", "--decompress", "--uncompress", "--list", "--test", "--quiet", "--verbose", "--version", "--help", "--fast", "--best"]);
		let sawReadOnlyMode = false;
		for (let i = 0; i < args.length; i++) {
			const arg = args[i];
			if (arg === "--" && !argDynamic[i] && !argSplitCapable[i]) break;
			if (arg === "-") continue;
			if (argSplitCapable[i] && (argDynamic[i] || /^[?*[]/.test(arg))) return "gzip";
			if (arg.startsWith("-")) {
				if (argDynamic[i] || argSplitCapable[i]) return "gzip";
				if (boolFlags.has(arg)) {
					if (["--stdout", "--to-stdout", "--list", "--test", "--version", "--help"].includes(arg)) sawReadOnlyMode = true;
					continue;
				}
				if (/^-[cdltqvVh1-9]+$/.test(arg)) {
					if (/[cltVh]/.test(arg)) sawReadOnlyMode = true;
					continue;
				}
				return "gzip";
			}
			if (argDynamic[i] && arg.startsWith("$")) return "gzip";
		}
		return sawReadOnlyMode ? undefined : "gzip";
	}
	if (["node", "bun", "deno", "python", "python3", "ruby", "php", "perl", "lua", "osascript"].includes(bin)) {
		const allowLowerV = bin === "node" || bin === "bun" || bin === "deno" || bin === "php" || bin === "perl";
		if (
			args.length > 0 &&
			args.every((arg, i) => !argDynamic[i] && !argSplitCapable[i] && (["--version", "-V", "--help", "-h"].includes(arg) || (allowLowerV && arg === "-v")))
		) {
			return undefined;
		}
		return bin;
	}
	if (bin === "env") {
		if (args.length === 0 || (isVersionOrHelpOnly(args) && argDynamic.every((d) => !d) && argSplitCapable.every((s) => !s))) return undefined;
		if (args.some((arg) => arg === "-S" || arg.startsWith("-S") || arg === "--split-string" || arg.startsWith("--split-string="))) {
			return "env -S";
		}
		return "env";
	}
	if (bin === "command") {
		if (isVersionOrHelpOnly(args) && argDynamic.every((d) => !d) && argSplitCapable.every((s) => !s)) return undefined;
		if (
			args.length >= 2 &&
			!argDynamic[0] &&
			!argSplitCapable[0] &&
			(args[0] === "-v" || args[0] === "-V" || args[0] === "-pv" || args[0] === "-pV") &&
			argSplitCapable.slice(1).every((s) => !s)
		) {
			return undefined;
		}
		return "command";
	}
	if (["timeout", "time", "nohup", "exec", "builtin", "sudo", "nice", "ionice", "stdbuf", "busybox", "unbuffer"].includes(bin)) {
		if (isVersionOrHelpOnly(args) && argDynamic.every((d) => !d) && argSplitCapable.every((s) => !s)) return undefined;
		return bin;
	}
	if (bin === "source" || bin === ".") return bin;
	// Default-deny unrecognized executables (e.g. make, cmake, versioned interpreters, local scripts).
	return bin;
}

function shellUnsupportedGrammar(command: string): string | undefined {
	let quote: "'" | '"' | null = null;
	for (let i = 0; i < command.length; i++) {
		const ch = command[i];
		if (quote === "'") {
			if (ch === "'") quote = null;
			continue;
		}
		if (ch === "\\" && i + 1 < command.length) {
			i++;
			continue;
		}
		if (quote === '"') {
			if (ch === '"') quote = null;
			continue;
		}
		if (ch === "'" || ch === '"') {
			quote = ch;
			continue;
		}
		if (ch === "(" || ch === ")") return "shell subshell/group";
		if (ch === "<") return command[i + 1] === "<" ? "shell here-doc/string <<" : "shell input redirection <";
		if (ch === "$" && command[i + 1] === "{") {
			// Skip balanced parameter expansion ${...} so adjacent brace expansions like ${VAR}{a,b} are still inspected.
			let depth = 1;
			let k = i + 2;
			let innerQuote: "'" | '"' | null = null;
			while (k < command.length && depth > 0) {
				const c = command[k];
				if (innerQuote === "'") {
					if (c === "'") innerQuote = null;
					k++;
					continue;
				}
				if (c === "\\" && k + 1 < command.length) {
					k += 2;
					continue;
				}
				if (innerQuote === '"') {
					if (c === '"') innerQuote = null;
					k++;
					continue;
				}
				if (c === "'" || c === '"') {
					innerQuote = c;
					k++;
					continue;
				}
				if (c === "{") depth++;
				else if (c === "}") depth--;
				k++;
			}
			i = k - 1;
			continue;
		}
		if (ch === "{") {
			// Allow literal empty braces {} (e.g. xargs -I{} ... -- {}).
			if (command[i + 1] === "}") {
				i++;
				continue;
			}
			// Allow plain git reflog selectors like HEAD@{0} or stash@{0} (no comma or '..').
			if (command[i - 1] === "@") {
				const closeIdx = command.indexOf("}", i + 1);
				if (closeIdx > i + 1) {
					const inner = command.slice(i + 1, closeIdx);
					if (/^[A-Za-z0-9._:/+-]+$/.test(inner) && !inner.includes("..")) {
						i = closeIdx;
						continue;
					}
				}
			}
			const isStandaloneGroup =
				(i === 0 || /[\s;|&]/.test(command[i - 1])) &&
				(i + 1 >= command.length || /[\s;]/.test(command[i + 1]));
			return isStandaloneGroup ? "shell compound syntax {" : "shell brace expansion";
		}
	}
	return undefined;
}

function shellDynamicExpansion(command: string): string | undefined {
	let quote: "'" | '"' | null = null;
	for (let i = 0; i < command.length; i++) {
		const ch = command[i];
		if (quote === "'") {
			if (ch === "'") quote = null;
			continue;
		}
		if (ch === "\\" && i + 1 < command.length) {
			i++;
			continue;
		}
		if (quote === '"') {
			if (ch === '"') quote = null;
			else if (ch === "$" && command[i + 1] === "(") return "command substitution $(...)";
			else if (ch === "`") return "backtick command substitution";
			continue;
		}
		if (ch === "'" || ch === '"') {
			quote = ch;
			continue;
		}
		if (ch === "$" && command[i + 1] === "(") return "command substitution $(...)";
		if (ch === "`") return "backtick command substitution";
		if ((ch === "<" || ch === ">") && command[i + 1] === "(") return `process substitution ${ch}(...)`;
	}
	return undefined;
}

/** Returns a refusal label when a shell command may mutate files, processes, repos, or state; undefined for read-only commands. */
export function shellWriteBlock(
	command: string,
	env: Readonly<Record<string, string | undefined>> = process.env,
): string | undefined {
	const normalized = normalizeShellLineContinuations(command);
	const mutating = shellMutatingCommand(normalized);
	if (mutating) return mutating;
	for (const nested of nestedShellCommands(normalized)) {
		const blocked = shellWriteBlock(nested, env);
		if (blocked) return blocked;
	}
	const expansion = shellDynamicExpansion(normalized);
	if (expansion) return expansion;
	const grammar = shellUnsupportedGrammar(normalized);
	if (grammar) return grammar;
	const redirect = shellWriteRedirect(normalized);
	if (redirect) return redirect;
	const checkInvocation = (inv: ShellInvocation): string | undefined => {
		if (inv.unsafeEnv) return inv.unsafeEnv;
		if (!inv.bin) return "shell variable assignment";
		if (SHELL_COMPOUND_KEYWORDS.has(inv.bin)) return `shell compound syntax ${inv.bin}`;
		if (inv.binDynamic || inv.bin.startsWith("$")) return `shell variable command ${inv.bin}`;
		const effectiveEnv = (name: string): string | undefined => (inv.unsetEnv.has(name) ? undefined : env[name]);
		if (inv.bin === "eval") {
			if (inv.args.length > 0) {
				const blocked = shellWriteBlock(inv.args.join(" "), env);
				if (blocked) return blocked;
			}
			return "eval";
		}
		if (POSIX_SHELL_BINS.has(inv.bin)) {
			if (isVersionOrHelpOnly(inv.args) && inv.argDynamic.every((d) => !d) && inv.argSplitCapable.every((s) => !s)) return undefined;
			const script = extractPosixShellScript(inv.bin, inv.args, inv.argDynamic, inv.argSplitCapable);
			if (!script) return inv.bin;
			const blocked = shellWriteBlock(script, env);
			if (blocked) return blocked;
			const preScriptArgs = inv.args.slice(0, -1);
			if (preScriptArgs.some((a) => /^-[a-zA-Z]*l/.test(a))) return `${inv.bin} -l`;
			if (inv.bin === "zsh" && !preScriptArgs.some((a) => a === "-f" || a === "--no-rcs" || a === "--norcs" || /^-[a-zA-Z]*f/.test(a))) return "zsh";
			if (effectiveEnv("BASH_ENV") || effectiveEnv("ENV") || (inv.bin === "zsh" && effectiveEnv("ZDOTDIR"))) {
				return `${inv.bin} (env startup)`;
			}
			return undefined;
		}
		if (BLOCKED_SHELL_BINS.has(inv.bin) || (inv.bin === "cmd" && inv.args.length > 0)) return inv.bin;
		if (inv.bin === "xargs") {
			let idx = 0;
			let replaceStr: string | undefined;
			let sawGrouping = false;
			const xargsBoolFlags = new Set(["-0", "--null", "-r", "--no-run-if-empty", "-t", "--verbose", "-x", "--exit", "-p", "--interactive"]);
			while (idx < inv.args.length && inv.args[idx].startsWith("-")) {
				const flag = inv.args[idx];
				if (inv.argDynamic[idx] || inv.argSplitCapable[idx]) return "xargs";
				if (flag === "--") {
					idx++;
					break;
				}
				if (xargsBoolFlags.has(flag)) {
					idx++;
					continue;
				}
				if (flag === "-i" || flag === "--replace") {
					if (replaceStr !== undefined) return "xargs";
					replaceStr = "{}";
					idx++;
					continue;
				}
				if (flag === "-I") {
					if (replaceStr !== undefined || idx + 1 >= inv.args.length || inv.argDynamic[idx + 1] || inv.argSplitCapable[idx + 1] || !inv.args[idx + 1]) return "xargs";
					replaceStr = inv.args[idx + 1];
					idx += 2;
					continue;
				}
				if (flag.startsWith("-I") && flag.length > 2) {
					if (replaceStr !== undefined) return "xargs";
					replaceStr = flag.slice(2);
					idx++;
					continue;
				}
				if (flag.startsWith("--replace=")) {
					if (replaceStr !== undefined) return "xargs";
					replaceStr = flag.slice("--replace=".length) || "{}";
					idx++;
					continue;
				}
				if (XARGS_VALUE_FLAGS.has(flag)) {
					if (idx + 1 >= inv.args.length || inv.argSplitCapable[idx + 1]) return "xargs";
					if (flag === "-n" || flag === "-L" || flag === "--max-args" || flag === "--max-lines") sawGrouping = true;
					idx += 2;
					continue;
				}
				if (/^-(?:n|P|L|s|d|a|E).+/.test(flag) || /^--(?:max-args|max-procs|max-lines|max-chars|delimiter|arg-file|eof)=/.test(flag)) {
					if (/^-(?:n|L)/.test(flag) || flag.startsWith("--max-args=") || flag.startsWith("--max-lines=")) sawGrouping = true;
					idx++;
					continue;
				}
				return "xargs";
			}
			if (replaceStr !== undefined && sawGrouping) return "xargs";
			if (idx < inv.args.length) {
				const subTokens: ShellToken[] = inv.args.slice(idx).map((value, k) => {
					const replaced = replaceStr !== undefined && value.includes(replaceStr);
					return {
						value,
						dynamic: inv.argDynamic[idx + k] || replaced,
						splitCapable: inv.argSplitCapable[idx + k] || replaced,
					};
				});
				const rawSubInv = invocationFromTokens(subTokens);
				if (!rawSubInv || !rawSubInv.bin) return "xargs";
				const mergedUnset = new Set([...inv.unsetEnv, ...rawSubInv.unsetEnv]);
				const subInv: ShellInvocation = { ...rawSubInv, unsetEnv: mergedUnset };
				{
					const control = shellControlInvocation(subInv);
					if (control) return control;
					const blocked = checkInvocation(subInv);
					if (blocked) return blocked;
					const xargsAlwaysBlockInput = new Set([
						...POSIX_SHELL_BINS,
						"xargs",
						"eval",
						"source",
						".",
						"env",
						"command",
						"timeout",
						"time",
						"nohup",
						"exec",
						"builtin",
						"sudo",
						"nice",
						"ionice",
						"stdbuf",
						"busybox",
						"unbuffer",
						"node",
						"deno",
						"python",
						"python3",
						"ruby",
						"php",
						"perl",
						"lua",
						"osascript",
						"find",
						"gh",
						"hc",
						"herdr-app",
						"reflex",
						"ovnfs",
						"supercomputer",
						"npm",
						"pnpm",
						"yarn",
						"bun",
						"pip",
						"pip3",
						"cargo",
						"tar",
						"gzip",
						"uniq",
						"date",
						"printf",
					]);
					const xargsNeedDoubleDash = new Set(["sed", "gsed", "awk", "gawk", "mawk", "nawk", "sort", "curl", "git", "rg", "file"]);
					const firstReplaced = replaceStr === undefined ? -1 : subInv.args.findIndex((arg) => arg.includes(replaceStr));
					if (replaceStr === undefined || firstReplaced !== -1) {
						if (xargsAlwaysBlockInput.has(subInv.bin)) return `xargs ${subInv.bin}`;
						if (xargsNeedDoubleDash.has(subInv.bin)) {
							const ddPos = subInv.args.indexOf("--");
							if (ddPos === -1 || subInv.argDynamic[ddPos] || subInv.argSplitCapable[ddPos]) return `xargs ${subInv.bin}`;
							if (subInv.bin === "git" && ddPos === 0) return "xargs git";
							if (firstReplaced !== -1 && firstReplaced < ddPos) return `xargs ${subInv.bin}`;
						}
					}
				}
			}
			return undefined;
		}
		return checkShellWriteInvocation(inv, env);
	};
	for (const segment of splitShellSegments(normalized)) {
		const inv = parseShellInvocation(segment);
		if (!inv) continue;
		const blocked = checkInvocation(inv);
		if (blocked) return blocked;
	}
	return undefined;
}

export function parseFabricPayloads(raw: unknown): { map: Record<string, string>; asJsonString: boolean } | undefined {
	if (raw && typeof raw === "object" && !Array.isArray(raw)) {
		return { map: raw as Record<string, string>, asJsonString: false };
	}
	if (typeof raw === "string") {
		try {
			const parsed = JSON.parse(raw);
			if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
				return { map: parsed as Record<string, string>, asJsonString: true };
			}
		} catch {}
	}
	return undefined;
}

function findMatchingOpen(tokens: readonly JsToken[], closeIdx: number, openChar: string, closeChar: string): number {
	let depth = 0;
	for (let i = closeIdx; i >= 0; i--) {
		if (tokens[i].kind === "punct" && tokens[i].value === closeChar) depth++;
		else if (tokens[i].kind === "punct" && tokens[i].value === openChar) {
			depth--;
			if (depth === 0) return i;
		}
	}
	return -1;
}

/**
 * Lexical binding ranges, not a file-wide name set. All braces bound a scope (including
 * object literals); treating var as block-scoped is deliberately conservative here.
 * Binding/type syntax is skipped, but initializers/defaults remain fully inspected.
 */
function collectLocalScopes(tokens: readonly JsToken[]): {
	isSyntax: (idx: number) => boolean;
	isLocal: (name: string, idx: number) => boolean;
} {
	const syntax = new Set<number>();
	const ranges = new Map<string, { start: number; end: number }[]>();
	const pairs = new Map<number, number>();
	const stack: number[] = [];
	const value = (i: number): string => tokens[i]?.kind === "ident" || tokens[i]?.kind === "punct" ? tokens[i].value : "";
	for (let i = 0; i < tokens.length; i++) {
		if (["(", "[", "{"].includes(value(i))) stack.push(i);
		else if ([")", "]", "}"].includes(value(i))) {
			const open = stack.pop();
			if (open !== undefined) { pairs.set(open, i); pairs.set(i, open); }
		}
	}
	const scopeEnds: number[] = [];
	for (let i = 0; i < tokens.length; i++) {
		if (value(i) === "}") stack.pop();
		scopeEnds[i] = stack.at(-1) ?? tokens.length;
		if (value(i) === "{") stack.push(pairs.get(i) ?? i);
	}
	const mark = (start: number, end: number): void => {
		for (let i = start; i < end; i++) syntax.add(i);
	};
	const bind = (names: number[], start: number, end: number): void => {
		for (const idx of names) {
			syntax.add(idx);
			const name = tokens[idx].value;
			const list = ranges.get(name) ?? [];
			list.push({ start, end });
			ranges.set(name, list);
		}
	};
	// Only recognize unambiguous ASI boundaries; never turn a continued RHS into a binding.
	const continues = new Set(["await", "return", "throw", "new", "typeof", "void", "delete", "yield", "in", "of", "instanceof", "as", "satisfies"]);
	const asi = (i: number): boolean => Boolean(tokens[i]?.lineBreakBefore && tokens[i]?.kind === "ident"
		&& !["in", "of", "instanceof", "as", "satisfies"].includes(value(i)) && !continues.has(value(i - 1))
		&& (tokens[i - 1]?.kind === "ident" || tokens[i - 1]?.kind === "string" || [")", "]", "}"].includes(value(i - 1))));
	const boundary = (start: number, end: number, stops: readonly string[], types = false, endingScope = false): number => {
		let angles = 0;
		for (let i = start; i < end; i++) {
			const v = value(i);
			const stop = stops.includes(v) && !(types && v === "{" && (i === start || ["|", "&", "=>"].includes(value(i - 1))));
			if (angles === 0 && (stop || (!types && i > start && (asi(i)
				|| (endingScope && tokens[i].lineBreakBefore && tokens[i].kind === "ident"))))) return i;
			if (types && v === "<") angles++;
			if (types && v === ">" && angles > 0) angles--;
			const close = pairs.get(i);
			if (close !== undefined && close > i) i = close;
		}
		return end;
	};
	const typeEnd = (start: number, end: number, stops: readonly string[]): number => {
		const stop = boundary(start, end, stops, true);
		mark(start, stop);
		return stop;
	};
	// Parse binding targets only: property keys, type names, and default RHSs are not bindings.
	const pattern = (start: number, end: number, names: number[]): number => {
		let i = start;
		while (value(i) === ".") i++;
		const v = value(i);
		if (v === "{" || v === "[") {
			const close = pairs.get(i);
			if (close === undefined || close >= end) return end;
			i++;
			while (i < close) {
				if (value(i) === ",") { i++; continue; }
				if (v === "{" && value(i) === "[") {
					i = (pairs.get(i) ?? close) + 1; // computed key: still inspect its expression
					if (value(i) === ":") i++;
				} else if (v === "{" && value(i + 1) === ":") {
					syntax.add(i); // non-computed property key
					i += 2;
				}
				const next = pattern(i, close, names);
				if (next <= i) break;
				i = value(next) === "=" ? boundary(next + 1, close, [","]) : next;
			}
			i = close + 1;
		} else if (tokens[i]?.kind === "ident") {
			names.push(i++);
		} else return i;
		if (value(i) === "?" || value(i) === "!") i++;
		if (value(i) === ":") i = typeEnd(i + 1, end, ["=", ",", ";", "of", "in"]);
		return i;
	};
	const parameters = (start: number, end: number, body: number, bodyEnd: number): void => {
		const names: number[] = [];
		let i = start;
		while (i < end) {
			if (value(i) === ",") { i++; continue; }
			const next = pattern(i, end, names);
			if (next <= i) break;
			i = value(next) === "=" ? boundary(next + 1, end, [","]) : next;
		}
		bind(names, body, bodyEnd);
	};
	const expressionEnd = (start: number, end: number): number => boundary(start, end, [",", ";", ")", "]", "}"], false, true);
	const statementEnd = (start: number, end: number): number => {
		if (value(start) === "{") return (pairs.get(start) ?? start) + 1;
		if (["if", "for", "while", "with", "switch"].includes(value(start))) {
			const open = value(start + 1) === "await" ? start + 2 : start + 1;
			const close = pairs.get(open);
			if (value(open) === "(" && close !== undefined) {
				const stop = statementEnd(close + 1, end);
				return value(start) === "if" && value(stop) === "else" ? statementEnd(stop + 1, end) : stop;
			}
		}
		if (value(start) === "try") {
			let stop = statementEnd(start + 1, end);
			if (value(stop) === "catch") {
				const body = value(stop + 1) === "(" ? (pairs.get(stop + 1) ?? stop) + 1 : stop + 1;
				stop = statementEnd(body, end);
			}
			return value(stop) === "finally" ? statementEnd(stop + 1, end) : stop;
		}
		if (value(start) === "do") {
			const stop = statementEnd(start + 1, end);
			const close = value(stop) === "while" ? pairs.get(stop + 1) : undefined;
			return close === undefined ? stop : close + (value(close + 1) === ";" ? 2 : 1);
		}
		if (tokens[start]?.kind === "ident" && value(start + 1) === ":") return statementEnd(start + 2, end);
		const stop = boundary(start, end, [";", "}"], false, true);
		return value(stop) === ";" ? stop + 1 : stop;
	};
	const loops = new Map<number, { body: number; end: number; close: number }>();
	for (let i = 0; i < tokens.length; i++) {
		if (value(i) !== "for") continue;
		const open = value(i + 1) === "await" ? i + 2 : i + 1;
		const close = pairs.get(open);
		if (value(open) !== "(" || close === undefined) continue;
		const body = close + 1;
		loops.set(open + 1, { body, close, end: statementEnd(body, scopeEnds[i]) });
	}
	for (let i = 0; i < tokens.length; i++) {
		if (syntax.has(i) || [".", "?."].includes(value(i - 1)) || isObjectPropertyKey(tokens, i)) continue;
		const v = value(i);
		if (["const", "let", "var"].includes(v)) {
			const loop = loops.get(i);
			const end = loop?.close ?? scopeEnds[i];
			let cursor = i + 1;
			while (cursor < end) {
				const names: number[] = [];
				const next = pattern(cursor, end, names);
				if (next <= cursor) break;
				const stop = value(next) === "=" ? boundary(next + 1, end, [",", ";", "of", "in"]) : next;
				const start = ["of", "in"].includes(value(stop)) ? (loop?.body ?? end) : stop;
				bind(names, start, loop?.end ?? scopeEnds[i]);
				if (value(stop) !== ",") break;
				cursor = stop + 1;
			}
		} else if (v === "function" || v === "catch") {
			let open = i + 1;
			if (value(open) === "*") open++;
			const name = tokens[open]?.kind === "ident" ? open++ : undefined;
			const close = pairs.get(open);
			if (value(open) !== "(" || close === undefined) continue;
			let body = close + 1;
			if (value(body) === ":") body = typeEnd(body + 1, scopeEnds[i], ["{"]);
			if (value(body) !== "{") continue;
			const bodyEnd = pairs.get(body) ?? body;
			parameters(open + 1, close, body + 1, bodyEnd);
			if (name !== undefined) {
				const before = value(value(i - 1) === "async" ? i - 2 : i - 1);
				const declaration = ["", ";", "{", "}"].includes(before);
				bind([name], declaration ? i : body + 1, declaration ? scopeEnds[i] : bodyEnd);
			}
		} else if (v === "=>") {
			const body = i + 1;
			const block = value(body) === "{";
			const end = block ? pairs.get(body) ?? body : expressionEnd(body, scopeEnds[i]);
			if (value(i - 1) === ")") {
				const open = pairs.get(i - 1);
				if (open !== undefined && ["", "=", "(", "[", "{", ",", ";", "?", "return", "async"].includes(value(open - 1))) {
					parameters(open + 1, i - 1, block ? body + 1 : body, end);
				}
			} else if (tokens[i - 1]?.kind === "ident"
				&& ["", "=", "(", "[", "{", ",", ";", "?", "return", "async"].includes(value(i - 2))) {
				// Ambiguous return-type positions fail closed, never declaring a global local.
				bind([i - 1], block ? body + 1 : body, end);
			}
		}
	}
	return {
		isSyntax: (idx) => syntax.has(idx),
		isLocal: (name, idx) => Boolean(ranges.get(name)?.some(({ start, end }) => start <= idx && idx < end)),
	};
}

function inspectProviderDestructuring(tokens: readonly JsToken[], openBraceIdx: number, closeBraceIdx: number, provider: string): string | undefined {
	let i = openBraceIdx + 1;
	while (i < closeBraceIdx) {
		const t = tokens[i];
		if (t.kind === "punct" && t.value === ",") {
			i++;
			continue;
		}
		// Spread/rest or computed keys expose arbitrary mutating methods from the provider.
		if (t.kind === "punct" && (t.value === "." || t.value === "[")) {
			return `/better's helper only reads and rewrites, so dynamic destructuring of ${provider} inside fabric_exec is off.`;
		}
		if (t.kind !== "ident" && t.kind !== "string") {
			return `/better's helper only reads and rewrites, so dynamic destructuring of ${provider} inside fabric_exec is off.`;
		}
		const prop = t.value;
		const ref = `${provider}.${prop}`;
		if (!isReadOnlyFabricRef(ref)) {
			return `/better's helper only reads and rewrites, so destructuring ${ref} inside fabric_exec is off.`;
		}
		i++;
		// Skip optional `: alias` or `= default` until top-level comma or close brace.
		let depth = 0;
		while (i < closeBraceIdx) {
			const cur = tokens[i];
			if (cur.kind === "punct" && (cur.value === "{" || cur.value === "[" || cur.value === "(")) depth++;
			else if (cur.kind === "punct" && (cur.value === "}" || cur.value === "]" || cur.value === ")")) depth--;
			else if (depth === 0 && cur.kind === "punct" && cur.value === ",") {
				i++;
				break;
			}
			i++;
		}
	}
	return undefined;
}

function isObjectPropertyKey(tokens: readonly JsToken[], idx: number): boolean {
	const next = tokens[idx + 1];
	if (next?.kind !== "punct" || next.value !== ":") return false;
	const prev = tokens[idx - 1];
	return prev?.kind === "punct" && (prev.value === "{" || prev.value === ",");
}

/** Returns a refusal reason if a fabric_exec call attempts any non-read-only Fabric, MCP, or Herdr command. */
export function fabricExecWriteBlock(
	code: string,
	payloads?: unknown,
	env: Readonly<Record<string, string | undefined>> = process.env,
): string | undefined {
	const { tokens, strings } = tokenizeJs(code);
	const locals = collectLocalScopes(tokens);
	let scanAllShellStrings = false;
	const directShellStrings: string[] = [];

	for (let i = 0; i < tokens.length; i++) {
		const tok = tokens[i];
		if (tok.kind !== "ident" || locals.isSyntax(i)) continue;

		const prev = tokens[i - 1];
		if (prev?.kind === "punct" && (prev.value === "." || prev.value === "?.")) continue;
		if (isObjectPropertyKey(tokens, i)) continue;

		// Block dynamic code execution and reflection escapes.
		if (tok.value === "eval" || tok.value === "Function") {
			const next = tokens[i + 1];
			if (next?.kind === "punct" && (next.value === "(" || next.value === ".")) {
				return `/better's helper only reads and rewrites, so ${tok.value} inside fabric_exec is off.`;
			}
		}
		if (tok.value === "Reflect") {
			const step = readMemberStep(tokens, i + 1);
			if (step?.name && ["apply", "construct", "get", "set"].includes(step.name)) {
				return `/better's helper only reads and rewrites, so Reflect.${step.name} inside fabric_exec is off.`;
			}
		}

		let cur = i;
		let root = tok.value;
		const wrappedGlobal = root === "globalThis" || root === "fabric";
		if (wrappedGlobal) {
			const step = readMemberStep(tokens, cur + 1);
			if (!step?.name || !FABRIC_PROVIDERS.has(step.name)) {
				if (step?.dynamic) return `/better's helper only reads and rewrites, so dynamic ${root}[...] inside fabric_exec is off.`;
				continue;
			}
			root = step.name;
			cur = step.next - 1;
		} else if (!FABRIC_PROVIDERS.has(root)) {
			continue;
		} else if (locals.isLocal(root, i)) {
			// Skip locally bound variables (e.g. `const state = ...; return { state };`) unless accessed via globalThis/fabric.
			continue;
		}

		const parts = [root];
		let cursor = cur + 1;
		let dynamicMember = false;
		while (parts.length < 3) {
			const step = readMemberStep(tokens, cursor);
			if (!step) break;
			if (step.dynamic || !step.name) {
				dynamicMember = true;
				cursor = step.next;
				break;
			}
			parts.push(step.name);
			cursor = step.next;
			if (parts.length === 2 && root !== "mcp" && !(root === "tools" && parts[1] === "models")) break;
		}

		if (dynamicMember) {
			return `/better's helper only reads and rewrites, so dynamic ${parts.join(".")}[...] inside fabric_exec is off.`;
		}

		if (parts.length === 1) {
			// Allow destructuring of a provider only when every destructured key is read-only.
			if (prev?.kind === "punct" && prev.value === "=" && tokens[i - 2]?.kind === "punct" && tokens[i - 2].value === "}") {
				const openBrace = findMatchingOpen(tokens, i - 2, "{", "}");
				if (openBrace >= 0) {
					const destructureBlock = inspectProviderDestructuring(tokens, openBrace, i - 2, root);
					if (destructureBlock) return destructureBlock;
					const slice = tokens.slice(openBrace + 1, i - 2);
					if (root === "pi" && slice.some((t) => (t.kind === "ident" || t.kind === "string") && t.value === "bash")) {
						scanAllShellStrings = true;
					}
					continue;
				}
			}
			return `/better's helper only reads and rewrites, so aliasing ${root} inside fabric_exec is off.`;
		}

		let callIdx = cursor;
		const indirect = readMemberStep(tokens, callIdx);
		if (indirect?.name && (indirect.name === "bind" || indirect.name === "call" || indirect.name === "apply")) {
			callIdx = indirect.next;
		}
		if (tokens[callIdx]?.kind === "punct" && tokens[callIdx].value === "?.") callIdx++;
		const isDirectCall = tokens[callIdx]?.kind === "punct" && tokens[callIdx].value === "(";

		if (parts.length === 2 && parts[0] === "tools" && parts[1] === "call") {
			if (!isDirectCall) {
				return `/better's helper only reads and rewrites, so aliasing tools.call inside fabric_exec is off.`;
			}
			const closeIdx = findMatchingClose(tokens, callIdx, "(", ")");
			const argTokens = closeIdx > callIdx ? tokens.slice(callIdx + 1, closeIdx) : [];
			const inspected = inspectToolsCallArgs(argTokens);
			if (inspected.dynamic || !inspected.ref) {
				return `/better's helper only reads and rewrites, so tools.call with a dynamic ref inside fabric_exec is off.`;
			}
			if (!isReadOnlyFabricRef(inspected.ref)) {
				return `/better's helper only reads and rewrites, so tools.call(${inspected.ref}) inside fabric_exec is off.`;
			}
			if (inspected.ref === "pi.bash") {
				const shellArgs = extractInlineShellArgs(argTokens, true);
				directShellStrings.push(...shellArgs.literals);
				if (shellArgs.hasDynamic) scanAllShellStrings = true;
			}
			continue;
		}

		const ref = parts.join(".");
		if (!isReadOnlyFabricRef(ref)) {
			return `/better's helper only reads and rewrites, so ${ref} inside fabric_exec is off.`;
		}
		if (ref === "pi.bash") {
			if (isDirectCall) {
				const closeIdx = findMatchingClose(tokens, callIdx, "(", ")");
				const argTokens = closeIdx > callIdx ? tokens.slice(callIdx + 1, closeIdx) : [];
				const shellArgs = extractInlineShellArgs(argTokens);
				directShellStrings.push(...shellArgs.literals);
				if (shellArgs.hasDynamic) scanAllShellStrings = true;
			} else {
				scanAllShellStrings = true;
			}
		}
	}

	for (const literal of directShellStrings) {
		const blocked = shellWriteBlock(literal, env);
		if (blocked) return `/better's helper only reads and rewrites, so ${blocked} inside fabric_exec is off.`;
	}
	if (scanAllShellStrings) {
		let checkedAnyDynamic = false;
		const parsedPayloads = parseFabricPayloads(payloads);
		if (parsedPayloads) {
			for (const value of Object.values(parsedPayloads.map)) {
				if (typeof value !== "string") continue;
				checkedAnyDynamic = true;
				const blocked = shellWriteBlock(value, env);
				if (blocked) return `/better's helper only reads and rewrites, so ${blocked} inside fabric_exec is off.`;
			}
		}
		for (const literal of strings) {
			checkedAnyDynamic = true;
			const blocked = shellWriteBlock(literal, env);
			if (blocked) return `/better's helper only reads and rewrites, so ${blocked} inside fabric_exec is off.`;
		}
		if (!checkedAnyDynamic) {
			return "/better's helper only reads and rewrites, so dynamic pi.bash inside fabric_exec is off.";
		}
	}
	return undefined;
}

// The helper keeps the chat's whole tool list, so its request starts the same as the chat's and reads from the
// provider's prompt cache; it's held to reading by refusing mutating tools and mutating fabric_exec / hc calls.
export function helperToolBlock(
	toolName: string,
	activeTools: string[],
	input?: unknown,
	env: Readonly<Record<string, string | undefined>> = process.env,
): { block: true; reason: string } | undefined {
	const record = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : undefined;
	if (toolName === "agy_read") {
		if (record?.__agyGate === true) return undefined;
		const usable = HELPER_TOOLS.filter((tool) => activeTools.includes(tool)).join(", ");
		return {
			block: true,
			reason: `/better's helper only reads and rewrites, so direct agy_read is off.${usable ? ` Use ${usable}.` : ""}`,
		};
	}
	if (AGY_MUTATING_TOOLS.has(toolName)) {
		const usable = HELPER_TOOLS.filter((tool) => activeTools.includes(tool)).join(", ");
		return { block: true, reason: `/better's helper only reads and rewrites, so ${toolName} is off.${usable ? ` Use ${usable}.` : ""}` };
	}
	if (!HELPER_TOOLS.includes(toolName)) {
		const usable = HELPER_TOOLS.filter((tool) => activeTools.includes(tool)).join(", ");
		return { block: true, reason: `/better's helper only reads and rewrites, so ${toolName} is off.${usable ? ` Use ${usable}.` : ""}` };
	}
	if ((toolName === "fabric_exec" || toolName === "codemode") && typeof record?.code === "string") {
		const reason = fabricExecWriteBlock(record.code, record.payloads, env);
		if (reason) return { block: true, reason };
	}
	if (toolName === "bash" && typeof record?.command === "string") {
		const blocked = shellWriteBlock(record.command, env);
		if (blocked) return { block: true, reason: `/better's helper only reads and rewrites, so ${blocked} is off.` };
	}
	return undefined;
}

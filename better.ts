const OPEN = "<improved-prompt>";
const CLOSE = "</improved-prompt>";
// The opening tag counts only on a line of its own; the prompt itself may mention the tag inline.
const OPEN_LINE = `\n${OPEN}\n`;

const returnSection = (last: number, what: string) => `## Return

Give answers (1) to (${last}) in your reply, each starting a new line with its number, like "(1)". Then end it with the ${what}, complete, between these two lines and nothing after them:

${OPEN}
the ${what}
${CLOSE}`;

export const HELPER_ENV = "PI_BETTER_HELPER";
// Read-only core tools, Pi Fabric full-code mode (guarded by fabricExecWriteBlock), and read-only navigation/research
// extensions stay enabled so the helper can read real code and runtime state without changing files or spawning workers.
const HELPER_TOOLS = [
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
];
const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

// Default-deny read-only allowlists grounded in live `tools.list()` across all 19 Pi Fabric providers.
const FABRIC_READONLY_METHODS: Readonly<Record<string, ReadonlySet<string>>> = {
	pi: new Set(["read", "grep", "find", "ls", "bash", "powershell"]),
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
		"export",
		"log",
		"jobs",
		"job",
		"schedules",
	]),
	mesh: new Set(["self", "scheduled", "grants", "read", "members", "get", "list"]),
	state: new Set(["get", "history", "complexity", "verify", "checkGoal"]),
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

type JsTokenKind = "ident" | "string" | "template" | "punct" | "other";
interface JsToken {
	kind: JsTokenKind;
	value: string;
}

const REGEX_PREV_KEYWORDS = new Set(["return", "typeof", "in", "of", "case", "throw", "new", "void", "delete", "await", "yield"]);
const REGEX_PREV_PUNCTS = new Set(["(", "[", "{", ",", ";", ":", "=", "!", "?", "&", "|", "^", "+", "-", "*", "%", "<", ">", "~", "=>"]);

function canStartRegex(prev: JsToken | undefined): boolean {
	if (!prev) return true;
	if (prev.kind === "ident") return REGEX_PREV_KEYWORDS.has(prev.value);
	if (prev.kind === "punct") return REGEX_PREV_PUNCTS.has(prev.value);
	return false;
}

function readJsString(code: string, start: number, quote: "'" | '"'): { value: string; next: number } {
	let i = start + 1;
	let value = "";
	while (i < code.length) {
		const ch = code[i];
		if (ch === "\\") {
			const esc = code[i + 1];
			value += esc === "n" ? "\n" : esc === "t" ? "\t" : esc === "r" ? "\r" : (esc ?? "");
			i += 2;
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
			const esc = code[i + 1];
			value += esc === "n" ? "\n" : esc === "t" ? "\t" : esc === "r" ? "\r" : (esc ?? "");
			i += 2;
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
	let i = 0;
	const n = code.length;

	while (i < n) {
		const ch = code[i];
		const next = code[i + 1];

		if (/\s/.test(ch)) {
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
			while (i < n && !(code[i] === "*" && code[i + 1] === "/")) i++;
			i += 2;
			stripped += " ";
			continue;
		}
		if (ch === "/" && canStartRegex(tokens.at(-1))) {
			i = readJsRegexEnd(code, i);
			tokens.push({ kind: "other", value: "/regex/" });
			stripped += " /regex/ ";
			continue;
		}
		if (ch === "'" || ch === '"') {
			const res = readJsString(code, i, ch);
			strings.push(res.value);
			tokens.push({ kind: "string", value: res.value });
			stripped += '""';
			i = res.next;
			continue;
		}
		if (ch === "`") {
			const chunk = readJsTemplateChunk(code, i + 1);
			if (chunk.value) strings.push(chunk.value);
			if (chunk.hasExpr) {
				templateDepths.push(1);
				tokens.push({ kind: "template", value: chunk.value });
				tokens.push({ kind: "punct", value: "(" });
				stripped += " ( ";
			} else {
				tokens.push({ kind: "string", value: chunk.value });
				stripped += '""';
			}
			i = chunk.next;
			continue;
		}
		if (templateDepths.length > 0 && (ch === "{" || ch === "}")) {
			if (ch === "{") {
				templateDepths[templateDepths.length - 1]++;
				tokens.push({ kind: "punct", value: "{" });
				stripped += "{";
				i++;
				continue;
			}
			templateDepths[templateDepths.length - 1]--;
			if (templateDepths[templateDepths.length - 1] === 0) {
				templateDepths.pop();
				tokens.push({ kind: "punct", value: ")" });
				stripped += " ) ";
				const chunk = readJsTemplateChunk(code, i + 1);
				if (chunk.value) strings.push(chunk.value);
				if (chunk.hasExpr) {
					templateDepths.push(1);
					tokens.push({ kind: "template", value: chunk.value });
					tokens.push({ kind: "punct", value: "(" });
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
			tokens.push({ kind: "ident", value: ident });
			stripped += ident;
			i = end;
			continue;
		}
		if (ch === "?" && next === "." && !/\d/.test(code[i + 2] ?? "")) {
			tokens.push({ kind: "punct", value: "?." });
			stripped += "?.";
			i += 2;
			continue;
		}
		if (ch === "=" && next === ">") {
			tokens.push({ kind: "punct", value: "=>" });
			stripped += "=>";
			i += 2;
			continue;
		}
		tokens.push({ kind: "punct", value: ch });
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

	let depth = 0;
	for (let i = 1; i < close; i++) {
		const t = argTokens[i];
		if (t.kind === "punct" && (t.value === "{" || t.value === "[" || t.value === "(")) {
			depth++;
			continue;
		}
		if (t.kind === "punct" && (t.value === "}" || t.value === "]" || t.value === ")")) {
			depth--;
			continue;
		}
		if (depth !== 0) continue;
		const isRefKey = (t.kind === "ident" || t.kind === "string") && t.value === "ref";
		const prev = argTokens[i - 1];
		const atPropStart = i === 1 || (prev.kind === "punct" && prev.value === ",");
		if (!isRefKey || !atPropStart) continue;

		const colon = argTokens[i + 1];
		if (colon?.kind !== "punct" || colon.value !== ":") return { dynamic: true }; // shorthand `{ ref }` is dynamic
		const val = argTokens[i + 2];
		const afterVal = argTokens[i + 3];
		const endsCleanly = !afterVal || (afterVal.kind === "punct" && (afterVal.value === "," || afterVal.value === "}"));
		if (val?.kind === "string" && endsCleanly) return { ref: val.value };
		return { dynamic: true };
	}
	return { dynamic: true };
}

function extractInlineShellArgs(argTokens: readonly JsToken[]): { literals: string[]; hasDynamic: boolean } {
	const literals: string[] = [];
	if (argTokens.length === 0) return { literals, hasDynamic: false };
	if (argTokens.length === 1 && argTokens[0].kind === "string") {
		literals.push(argTokens[0].value);
		return { literals, hasDynamic: false };
	}
	let hasDynamic = false;
	for (let i = 0; i < argTokens.length; i++) {
		const t = argTokens[i];
		if (t.kind === "string") literals.push(t.value);
		else if (t.kind === "template") hasDynamic = true;
		else if (t.kind === "ident") {
			const next = argTokens[i + 1];
			const isKey = next?.kind === "punct" && next.value === ":";
			const isLiteralWord = t.value === "true" || t.value === "false" || t.value === "null" || t.value === "undefined";
			if (!isKey && !isLiteralWord) hasDynamic = true;
		}
	}
	return { literals, hasDynamic };
}

function splitShellSegments(command: string): string[] {
	const segments: string[] = [];
	let cur = "";
	let quote: "'" | '"' | null = null;
	for (let i = 0; i < command.length; i++) {
		const ch = command[i];
		if (quote === "'") {
			if (ch === "'") quote = null;
			cur += ch;
			continue;
		}
		if (quote === '"') {
			if (ch === "\\" && i + 1 < command.length) {
				cur += ch + command[i + 1];
				i++;
				continue;
			}
			if (ch === '"') quote = null;
			cur += ch;
			continue;
		}
		if (ch === "\\" && i + 1 < command.length) {
			cur += ch + command[i + 1];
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

function tokenizeSegment(segment: string): string[] {
	const tokens: string[] = [];
	let cur = "";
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
				cur += segment[i + 1];
				i++;
				continue;
			}
			if (ch === '"') quote = null;
			else cur += ch;
			continue;
		}
		if (ch === "\\" && i + 1 < segment.length) {
			cur += segment[i + 1];
			i++;
			continue;
		}
		if (ch === "'" || ch === '"') {
			quote = ch;
			continue;
		}
		if (/\s/.test(ch)) {
			if (cur) {
				tokens.push(cur);
				cur = "";
			}
			continue;
		}
		cur += ch;
	}
	if (cur) tokens.push(cur);
	return tokens;
}

function parseShellInvocation(segment: string): { bin: string; args: string[] } | undefined {
	const tokens = tokenizeSegment(segment);
	let idx = 0;
	while (idx < tokens.length) {
		const tok = tokens[idx];
		if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) {
			idx++;
			continue;
		}
		if (tok === "env") {
			idx++;
			while (idx < tokens.length && (tokens[idx].startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[idx]))) {
				idx += (tokens[idx] === "-u" || tokens[idx] === "-C") && idx + 1 < tokens.length ? 2 : 1;
			}
			continue;
		}
		if (tok === "timeout") {
			idx++;
			while (idx < tokens.length && tokens[idx].startsWith("-")) {
				idx += (tokens[idx] === "-k" || tokens[idx] === "-s") && idx + 1 < tokens.length ? 2 : 1;
			}
			if (idx < tokens.length) idx++; // duration
			continue;
		}
		if (tok === "nohup" || tok === "command" || tok === "exec") {
			idx++;
			continue;
		}
		break;
	}
	const rawBin = tokens[idx];
	if (!rawBin) return undefined;
	const bin = rawBin.split("/").pop() ?? rawBin;
	return { bin, args: tokens.slice(idx + 1) };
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

/** Returns the blocked command label (e.g. "hc run", "hc file write", "herdr-app do") when invoked in command position. */
export function shellMutatingCommand(command: string): string | undefined {
	for (const segment of splitShellSegments(command)) {
		const inv = parseShellInvocation(segment);
		if (!inv) continue;
		if (inv.bin === "hc") {
			const blocked = checkHcInvocation(inv.args);
			if (blocked) return blocked;
		} else if (inv.bin === "herdr-app") {
			const blocked = checkHerdrAppInvocation(inv.args);
			if (blocked) return blocked;
		} else if (inv.bin === "sh" || inv.bin === "bash" || inv.bin === "zsh" || inv.bin === "dash") {
			const cIdx = inv.args.findIndex((arg) => /^-[a-zA-Z]*c$/.test(arg));
			if (cIdx >= 0 && inv.args[cIdx + 1]) {
				const nested = shellMutatingCommand(inv.args[cIdx + 1]);
				if (nested) return nested;
			}
		}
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

/** Returns a refusal reason if a fabric_exec call attempts any non-read-only Fabric, MCP, or Herdr command. */
export function fabricExecWriteBlock(code: string, payloads?: unknown): string | undefined {
	const { tokens, strings } = tokenizeJs(code);
	let scanAllShellStrings = false;
	const directShellStrings: string[] = [];

	for (let i = 0; i < tokens.length; i++) {
		const tok = tokens[i];
		if (tok.kind !== "ident") continue;

		const prev = tokens[i - 1];
		if (prev?.kind === "punct" && (prev.value === "." || prev.value === "?.")) continue;

		let cur = i;
		let root = tok.value;
		if (root === "globalThis" || root === "fabric") {
			const step = readMemberStep(tokens, cur + 1);
			if (!step?.name || !FABRIC_PROVIDERS.has(step.name)) continue;
			root = step.name;
			cur = step.next - 1;
		} else if (!FABRIC_PROVIDERS.has(root)) {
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

		let callIdx = cursor;
		const indirect = readMemberStep(tokens, callIdx);
		if (indirect?.name && (indirect.name === "bind" || indirect.name === "call" || indirect.name === "apply")) {
			callIdx = indirect.next;
		}
		if (tokens[callIdx]?.kind === "punct" && tokens[callIdx].value === "?.") callIdx++;
		if (tokens[callIdx]?.kind !== "punct" || tokens[callIdx].value !== "(") continue;

		if (dynamicMember) {
			return `/better's helper only reads and rewrites, so dynamic ${parts.join(".")}[...] inside fabric_exec is off.`;
		}

		const closeIdx = findMatchingClose(tokens, callIdx, "(", ")");
		const argTokens = closeIdx > callIdx ? tokens.slice(callIdx + 1, closeIdx) : [];

		if (parts.length === 2 && parts[0] === "tools" && parts[1] === "call") {
			const inspected = inspectToolsCallArgs(argTokens);
			if (inspected.dynamic || !inspected.ref) {
				return `/better's helper only reads and rewrites, so tools.call with a dynamic ref inside fabric_exec is off.`;
			}
			if (!isReadOnlyFabricRef(inspected.ref)) {
				return `/better's helper only reads and rewrites, so tools.call(${inspected.ref}) inside fabric_exec is off.`;
			}
			if (inspected.ref === "pi.bash" || inspected.ref === "pi.powershell") {
				const shellArgs = extractInlineShellArgs(argTokens);
				directShellStrings.push(...shellArgs.literals);
				if (shellArgs.hasDynamic) scanAllShellStrings = true;
			}
			continue;
		}

		if (parts.length === 1) continue;
		const ref = parts.join(".");
		if (!isReadOnlyFabricRef(ref)) {
			return `/better's helper only reads and rewrites, so ${ref} inside fabric_exec is off.`;
		}
		if (ref === "pi.bash" || ref === "pi.powershell") {
			const shellArgs = extractInlineShellArgs(argTokens);
			directShellStrings.push(...shellArgs.literals);
			if (shellArgs.hasDynamic) scanAllShellStrings = true;
		}
	}

	const shellCandidates = scanAllShellStrings ? strings : directShellStrings;
	for (const literal of shellCandidates) {
		const blocked = shellMutatingCommand(literal);
		if (blocked) return `/better's helper only reads and rewrites, so ${blocked} inside fabric_exec is off.`;
	}
	if (scanAllShellStrings) {
		const parsedPayloads = parseFabricPayloads(payloads);
		if (parsedPayloads) {
			for (const value of Object.values(parsedPayloads.map)) {
				if (typeof value !== "string") continue;
				const blocked = shellMutatingCommand(value);
				if (blocked) return `/better's helper only reads and rewrites, so ${blocked} inside fabric_exec is off.`;
			}
		}
	}
	return undefined;
}

// The helper keeps the chat's whole tool list, so its request starts the same as the chat's and reads from the
// provider's prompt cache; it's held to reading by refusing mutating tools and mutating fabric_exec / hc calls.
export function helperToolBlock(toolName: string, activeTools: string[], input?: unknown): { block: true; reason: string } | undefined {
	if (!HELPER_TOOLS.includes(toolName)) {
		const usable = HELPER_TOOLS.filter((tool) => activeTools.includes(tool)).join(", ");
		return { block: true, reason: `/better's helper only reads and rewrites, so ${toolName} is off.${usable ? ` Use ${usable}.` : ""}` };
	}
	const record = input && typeof input === "object" ? (input as Record<string, unknown>) : undefined;
	if (toolName === "fabric_exec" && typeof record?.code === "string") {
		const reason = fabricExecWriteBlock(record.code, record.payloads);
		if (reason) return { block: true, reason };
	}
	if ((toolName === "bash" || toolName === "powershell") && typeof record?.command === "string") {
		const blocked = shellMutatingCommand(record.command);
		if (blocked) return { block: true, reason: `/better's helper only reads and rewrites, so ${blocked} is off.` };
	}
	return undefined;
}

// By default the helper runs on the chat's model and thinking level, which the prompt cache needs. settings.json's
// "better": { "model": "provider/id", "thinking": "high" } pins either one instead.
export function helperModelArgs(setting: unknown, chatModel: string | undefined, chatThinking: string | undefined): string[] {
	if (setting !== undefined && (typeof setting !== "object" || setting === null || Array.isArray(setting))) {
		throw new Error(`"better" in settings.json must be an object like { "model": "anthropic/claude-opus-4-5", "thinking": "high" }.`);
	}
	const { model = chatModel, thinking = chatThinking } = (setting ?? {}) as { model?: unknown; thinking?: unknown };
	if (typeof model !== "string" || model === "") {
		throw new Error(model === undefined ? "No model is selected; pick one with /model." : `"better.model" in settings.json must be a string like "anthropic/claude-opus-4-5".`);
	}
	// Pi only warns about an unknown --thinking level, on the helper's stderr where nobody sees it.
	if (thinking !== undefined && (typeof thinking !== "string" || !THINKING_LEVELS.includes(thinking))) {
		throw new Error(`"better.thinking" in settings.json must be one of ${THINKING_LEVELS.join(", ")}.`);
	}
	return ["--model", model, ...(typeof thinking === "string" ? ["--thinking", thinking] : [])];
}

export function buildHelperTask(helper: string, prompt: string): string {
	return [
		helper.trim(),
		`## Prompt to deepen\n\n${prompt || "None given: deepen the task in progress in the conversation so far, including any feedback I gave on work already done."}`,
		returnSection(4, "rewritten prompt"),
	].join("\n\n");
}

// A subagent brief marked "/better" gets brief.md's check instead of Depth: an agent's brief is long and its scope
// is decided, so what it lacks is what the subagent can't see, not depth.
export const BRIEF_MARK = /^\/better(?=\s|$)/;

export function buildBriefTask(check: string, brief: string): string {
	return [
		check.trim(),
		`## Brief to check\n\n${brief}`,
		returnSection(3, "brief"),
	].join("\n\n");
}

export interface HcRunBriefMatch {
	start: number;
	end: number;
	brief: string;
	cwd?: string;
}

/** Finds a quoted `/better ...` brief argument in a single `hc [global flags] run ...` shell command. */
export function extractHcRunBrief(command: string): HcRunBriefMatch | undefined {
	if (shellMutatingCommand(command) !== "hc run") return undefined;
	const cwdMatch = command.match(/--cwd(?:\s+|=)(?:'([^']+)'|"([^"]+)"|(\S+))/);
	const cwd = cwdMatch?.[1] ?? cwdMatch?.[2] ?? cwdMatch?.[3];
	const quotedRe = /(['"])((?:\\[\s\S]|(?!\1)[\s\S])*)\1/g;
	let last: HcRunBriefMatch | undefined;
	for (const match of command.matchAll(quotedRe)) {
		const raw = match[2];
		const unescaped = match[1] === '"' ? raw.replace(/\\(["\\$`])/g, "$1") : raw;
		if (!BRIEF_MARK.test(unescaped)) continue;
		const start = match.index!;
		last = {
			start,
			end: start + match[0].length,
			brief: unescaped.replace(BRIEF_MARK, "").trim(),
			cwd,
		};
	}
	return last;
}

export function replaceHcRunBrief(command: string, match: HcRunBriefMatch, checkedBrief: string): string {
	const quoted = `'${checkedBrief.replace(/'/g, "'\\''")}'`;
	return `${command.slice(0, match.start)}${quoted}${command.slice(match.end)}`;
}

export function parseMarkedPrompt(reply: string): string {
	const end = reply.lastIndexOf(CLOSE);
	const before = `\n${reply.slice(0, Math.max(end, 0))}`;
	const start = before.lastIndexOf(OPEN_LINE);
	if (end < 0 || start < 0) throw new Error(`The reply has no ${OPEN} … ${CLOSE} block.`);
	const prompt = before.slice(start + OPEN_LINE.length).trim();
	if (!prompt) throw new Error(`The reply's ${OPEN} block is empty.`);
	return prompt;
}

export function replyProgress(text: string): { answered: number; writingPrompt: boolean } {
	let answered = 0;
	for (const [, n] of text.matchAll(/^\W*\(([1-4])\)/gm)) answered = Math.max(answered, Number(n));
	return { answered, writingPrompt: `\n${text}`.includes(OPEN_LINE) };
}

export function helperExitError(code: number | null, signal: string | null, stderr: string): string {
	const how = code === null ? `was stopped by ${signal}` : `exited with code ${code}`;
	const tail = stderr.trim().split("\n").slice(-3).join(" ");
	return tail ? `The helper ${how}: ${tail}` : `The helper ${how} without printing an error`;
}

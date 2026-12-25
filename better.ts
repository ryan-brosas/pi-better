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

const FABRIC_MUTATING_CALLS: readonly { pattern: RegExp; label: string }[] = [
	{ pattern: /\bpi\s*\.\s*(edit|write)\s*\(/, label: "pi.$1" },
	{
		pattern: /\bagents\s*\.\s*(spawn|run|create|ask|steer|stop|remove|delete|enqueue|schedule|unschedule|retryJob|cancelJob|cleanup)\s*\(/,
		label: "agents.$1",
	},
	{ pattern: /\bmesh\s*\.\s*(put|set|delete|remove|publish|clear)\s*\(/, label: "mesh.$1" },
	{ pattern: /\bstate\s*\.\s*(put|set|delete|remove|clear)\s*\(/, label: "state.$1" },
];

const TOOLS_CALL_MUTATING_REF =
	/\btools\s*\.\s*call\s*\([\s\S]{0,160}?\bref\s*:\s*['"`]((?:pi\.(?:edit|write)|agents\.(?:spawn|run|create|ask|steer|stop|remove|delete|enqueue|schedule|unschedule|retryJob|cancelJob|cleanup)|mesh\.(?:put|set|delete|remove|publish|clear)|state\.(?:put|set|delete|remove|clear)))['"`]/;

const HC_MUTATING_SUBCOMMANDS = new Set(["run", "send", "kill", "rm", "label", "stop"]);

/**
 * Strips comments and string literal contents from JS/TS source while keeping template literal `${...}` expressions
 * intact, so static checks catch real API calls without false-positiving on grep/search strings.
 */
export function stripJsStringsAndComments(code: string): string {
	let out = "";
	let i = 0;
	const n = code.length;
	const templateDepths: number[] = [];

	while (i < n) {
		const ch = code[i];
		const next = code[i + 1];

		if (ch === "/" && next === "/") {
			i += 2;
			while (i < n && code[i] !== "\n") i++;
			continue;
		}
		if (ch === "/" && next === "*") {
			i += 2;
			while (i < n && !(code[i] === "*" && code[i + 1] === "/")) i++;
			i += 2;
			out += " ";
			continue;
		}
		if (ch === "'" || ch === '"') {
			const quote = ch;
			i++;
			while (i < n) {
				if (code[i] === "\\") {
					i += 2;
					continue;
				}
				if (code[i] === quote) {
					i++;
					break;
				}
				i++;
			}
			out += '""';
			continue;
		}
		if (ch === "`") {
			i++;
			out += " ";
			while (i < n) {
				if (code[i] === "\\") {
					i += 2;
					continue;
				}
				if (code[i] === "$" && code[i + 1] === "{") {
					i += 2;
					templateDepths.push(1);
					out += " ( ";
					break;
				}
				if (code[i] === "`") {
					i++;
					break;
				}
				i++;
			}
			continue;
		}
		if (templateDepths.length > 0) {
			if (ch === "{") {
				templateDepths[templateDepths.length - 1]++;
			} else if (ch === "}") {
				templateDepths[templateDepths.length - 1]--;
				if (templateDepths[templateDepths.length - 1] === 0) {
					templateDepths.pop();
					i++;
					out += " ) ";
					// Resume scanning the enclosing template literal until next `${` or closing backtick.
					while (i < n) {
						if (code[i] === "\\") {
							i += 2;
							continue;
						}
						if (code[i] === "$" && code[i + 1] === "{") {
							i += 2;
							templateDepths.push(1);
							out += " ( ";
							break;
						}
						if (code[i] === "`") {
							i++;
							break;
						}
						i++;
					}
					continue;
				}
			}
		}
		out += ch;
		i++;
	}
	return out;
}

function extractStringLiterals(code: string): string[] {
	const strings: string[] = [];
	let i = 0;
	const n = code.length;
	while (i < n) {
		const ch = code[i];
		const next = code[i + 1];
		if (ch === "/" && next === "/") {
			i += 2;
			while (i < n && code[i] !== "\n") i++;
			continue;
		}
		if (ch === "/" && next === "*") {
			i += 2;
			while (i < n && !(code[i] === "*" && code[i + 1] === "/")) i++;
			i += 2;
			continue;
		}
		if (ch === "'" || ch === '"' || ch === "`") {
			const quote = ch;
			i++;
			let buf = "";
			while (i < n) {
				if (code[i] === "\\") {
					const esc = code[i + 1];
					if (esc === "n") buf += "\n";
					else if (esc === "t") buf += "\t";
					else if (esc !== undefined) buf += esc;
					i += 2;
					continue;
				}
				if (code[i] === quote) {
					i++;
					break;
				}
				buf += code[i];
				i++;
			}
			strings.push(buf);
			continue;
		}
		i++;
	}
	return strings;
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

/** Returns the blocked mutating command label (e.g. "hc run", "herdr-app do") when invoked in command position. */
export function shellMutatingCommand(command: string): string | undefined {
	for (const segment of splitShellSegments(command)) {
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
					if ((tokens[idx] === "-u" || tokens[idx] === "-C") && idx + 1 < tokens.length) idx += 2;
					else idx++;
				}
				continue;
			}
			if (tok === "timeout") {
				idx++;
				while (idx < tokens.length && tokens[idx].startsWith("-")) {
					if ((tokens[idx] === "-k" || tokens[idx] === "-s") && idx + 1 < tokens.length) idx += 2;
					else idx++;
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
		const bin = tokens[idx];
		const sub = tokens[idx + 1];
		if (bin === "hc" && sub && HC_MUTATING_SUBCOMMANDS.has(sub)) return `hc ${sub}`;
		if (bin === "herdr-app" && sub === "do") return "herdr-app do";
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

/** Returns a refusal reason if a fabric_exec call attempts a write, worker spawn, or mutating Herdr command. */
export function fabricExecWriteBlock(code: string, payloads?: unknown): string | undefined {
	const stripped = stripJsStringsAndComments(code);
	for (const { pattern, label } of FABRIC_MUTATING_CALLS) {
		const match = stripped.match(pattern);
		if (match) {
			const name = label.replace("$1", match[1] ?? "");
			return `/better's helper only reads and rewrites, so ${name} inside fabric_exec is off.`;
		}
	}
	const dyn = code.match(TOOLS_CALL_MUTATING_REF);
	if (dyn) {
		return `/better's helper only reads and rewrites, so tools.call(${dyn[1]}) inside fabric_exec is off.`;
	}
	if (/\bpi\s*\.\s*(bash|powershell)\s*\(/.test(stripped)) {
		for (const literal of extractStringLiterals(code)) {
			const blocked = shellMutatingCommand(literal);
			if (blocked) return `/better's helper only reads and rewrites, so ${blocked} inside fabric_exec is off.`;
		}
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

/** Finds a quoted `/better ...` brief argument in a single `hc run ...` shell command. */
export function extractHcRunBrief(command: string): HcRunBriefMatch | undefined {
	if (shellMutatingCommand(command) !== "hc run") return undefined;
	const cwdMatch = command.match(/--cwd\s+(?:'([^']+)'|"([^"]+)"|(\S+))/);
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

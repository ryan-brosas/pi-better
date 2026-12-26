import {
	buildHelperEnv,
	buildHelperFabricHostPolicy,
	FABRIC_HOST_POLICY_EVENT,
	fabricExecWriteBlock,
	fabricPolicyAllowedRefs,
	type FabricHostPolicyV1,
	HELPER_TOOLS,
	helperToolBlock,
	inspectHelperFabricHostPolicy,
	isReadOnlyFabricRef,
	parseFabricPayloads,
	shellMutatingCommand,
	shellWriteBlock,
	stripJsStringsAndComments,
} from "./guard.ts";

export {
	buildHelperEnv,
	buildHelperFabricHostPolicy,
	FABRIC_HOST_POLICY_EVENT,
	fabricExecWriteBlock,
	fabricPolicyAllowedRefs,
	type FabricHostPolicyV1,
	HELPER_TOOLS,
	helperToolBlock,
	inspectHelperFabricHostPolicy,
	isReadOnlyFabricRef,
	parseFabricPayloads,
	shellMutatingCommand,
	shellWriteBlock,
	stripJsStringsAndComments,
};

export {
	extractTokenUsage,
	formatCacheWarning,
	type HelperTokenUsage,
	type RewriteVerification,
	type RewriteVerificationInput,
	verifyRewrite,
} from "./verify-rewrite.ts";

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
const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

// By default the helper runs on the chat's model and thinking level, which the prompt cache needs. settings.json's
// "better": { "model": "provider/id", "thinking": "high" } pins either one instead.
export function shouldGateActorBriefs(setting: unknown): boolean {
	if (typeof setting !== "object" || setting === null || Array.isArray(setting)) return false;
	return (setting as { gateActorBriefs?: unknown }).gateActorBriefs === true;
}

export function helperModelArgs(setting: unknown, chatModel: string | undefined, chatThinking: string | undefined): string[] {
	if (setting !== undefined && (typeof setting !== "object" || setting === null || Array.isArray(setting))) {
		throw new Error(`"better" in settings.json must be an object like { "model": "anthropic/claude-opus-4-5", "thinking": "high" }.`);
	}
	const { model = chatModel, thinking = chatThinking, gateActorBriefs } = (setting ?? {}) as {
		model?: unknown;
		thinking?: unknown;
		gateActorBriefs?: unknown;
	};
	if (typeof model !== "string" || model === "") {
		throw new Error(model === undefined ? "No model is selected; pick one with /model." : `"better.model" in settings.json must be a string like "anthropic/claude-opus-4-5".`);
	}
	// Pi only warns about an unknown --thinking level, on the helper's stderr where nobody sees it.
	if (thinking !== undefined && (typeof thinking !== "string" || !THINKING_LEVELS.includes(thinking))) {
		throw new Error(`"better.thinking" in settings.json must be one of ${THINKING_LEVELS.join(", ")}.`);
	}
	if (gateActorBriefs !== undefined && typeof gateActorBriefs !== "boolean") {
		throw new Error(`"better.gateActorBriefs" in settings.json must be a boolean.`);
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

// A delegated brief marked "/better" gets brief.md's check instead of Depth: an actor or Herdr spawn brief is long
// and its scope is decided, so what it lacks is what the delegated agent can't see, not depth.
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
	remote?: boolean;
}

/** Finds a quoted `/better ...` brief argument in a single `hc [global flags] run ...` shell command. */
export function extractHcRunBrief(command: string): HcRunBriefMatch | undefined {
	if (shellMutatingCommand(command) !== "hc run") return undefined;
	const remote = /(?:^|\s)--on(?:\s+|=)\S+/.test(command);
	const cwdMatch = remote ? undefined : command.match(/--cwd(?:\s+|=)(?:'([^']+)'|"([^"]+)"|(\S+))/);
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
			remote,
		};
	}
	return last;
}

export function replaceHcRunBrief(command: string, match: HcRunBriefMatch, checkedBrief: string): string {
	const quoted = `'${checkedBrief.replace(/'/g, "'\\''")}'`;
	return `${command.slice(0, match.start)}${quoted}${command.slice(match.end)}`;
}

export interface FabricInlineBriefMatch {
	start: number;
	end: number;
	kind: "task" | "hc-run";
	brief: string;
	cwd?: string;
	decoded: string;
	hcMatch?: HcRunBriefMatch;
}

function decodeJsLiteral(raw: string): string {
	let out = "";
	for (let i = 0; i < raw.length; i++) {
		const ch = raw[i];
		if (ch === "\\" && i + 1 < raw.length) {
			const esc = raw[i + 1];
			out += esc === "n" ? "\n" : esc === "t" ? "\t" : esc === "r" ? "\r" : esc;
			i++;
			continue;
		}
		out += ch;
	}
	return out;
}

interface ScannedJsLiteral {
	end: number;
	raw: string;
	closed: boolean;
	hasInterpolation: boolean;
}

function scanJsStringLiteral(code: string, start: number): ScannedJsLiteral {
	const quote = code[start];
	const n = code.length;
	let j = start + 1;
	let hasInterpolation = false;
	while (j < n) {
		const c = code[j];
		if (c === "\\") {
			j += 2;
			continue;
		}
		if (quote === "`" && c === "$" && code[j + 1] === "{") hasInterpolation = true;
		if (c === quote) return { end: j + 1, raw: code.slice(start + 1, j), closed: true, hasInterpolation };
		j++;
	}
	return { end: j + 1, raw: "", closed: false, hasInterpolation };
}

function matchInlineBriefLiteral(code: string, start: number, end: number, raw: string): FabricInlineBriefMatch | undefined {
	const decoded = decodeJsLiteral(raw);
	const before = code.slice(Math.max(0, start - 64), start);
	if (BRIEF_MARK.test(decoded) && /(?:^|[{,\s])(?:["']?(?:task|prompt|message)["']?)\s*:\s*$/.test(before)) {
		return { start, end, kind: "task", brief: decoded.replace(BRIEF_MARK, "").trim(), decoded };
	}
	const hcMatch = extractHcRunBrief(decoded);
	if (hcMatch) {
		return { start, end, kind: "hc-run", brief: hcMatch.brief, cwd: hcMatch.cwd, decoded, hcMatch };
	}
	return undefined;
}

/**
 * Finds inline `/better ...` briefs inside `fabric_exec` / `codemode` JS/TS code:
 * 1) `task` / `prompt` / `message` string literal values (e.g. `agents.spawn({ task: "/better ..." })`),
 * 2) inline shell strings invoking `hc run ... '/better ...'` (e.g. `pi.bash({ cmd: "hc run ... '/better ...'" })`).
 */
export function extractFabricInlineBriefs(code: string): FabricInlineBriefMatch[] {
	const matches: FabricInlineBriefMatch[] = [];
	const n = code.length;
	let i = 0;

	while (i < n) {
		const ch = code[i];
		const next = code[i + 1];
		if (ch === "/" && next === "/") {
			const nl = code.indexOf("\n", i + 2);
			i = nl === -1 ? n : nl + 1;
			continue;
		}
		if (ch === "/" && next === "*") {
			const close = code.indexOf("*/", i + 2);
			i = close === -1 ? n : close + 2;
			continue;
		}
		if (ch === "'" || ch === '"' || ch === "`") {
			const scanned = scanJsStringLiteral(code, i);
			if (scanned.closed && !scanned.hasInterpolation) {
				const match = matchInlineBriefLiteral(code, i, scanned.end, scanned.raw);
				if (match) matches.push(match);
			}
			i = scanned.end;
			continue;
		}
		i++;
	}

	return matches;
}

export function replaceFabricInlineBriefs(code: string, matches: readonly FabricInlineBriefMatch[], checkedBriefs: readonly string[]): string {
	let out = code;
	for (let i = matches.length - 1; i >= 0; i--) {
		const match = matches[i];
		const checked = checkedBriefs[i];
		const replacement =
			match.kind === "hc-run" && match.hcMatch
				? JSON.stringify(replaceHcRunBrief(match.decoded, match.hcMatch, checked))
				: JSON.stringify(checked);
		out = `${out.slice(0, match.start)}${replacement}${out.slice(match.end)}`;
	}
	return out;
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

export function replyProgress(text: string, maxQuestions = 4): { answered: number; writingPrompt: boolean } {
	let answered = 0;
	for (const [, n] of text.matchAll(/^\W*\((\d+)\)/gm)) {
		const num = Number(n);
		if (num >= 1 && num <= maxQuestions) answered = Math.max(answered, num);
	}
	return { answered, writingPrompt: `\n${text}`.includes(OPEN_LINE) };
}

export function helperExitError(code: number | null, signal: string | null, stderr: string): string {
	const how = code === null ? `was stopped by ${signal}` : `exited with code ${code}`;
	const tail = stderr.trim().split("\n").slice(-3).join(" ");
	return tail ? `The helper ${how}: ${tail}` : `The helper ${how} without printing an error`;
}

export type BetterMode = "better" | "better-boomerang" | "better-brief";

export interface PromptCommandInfo {
	name: string;
	source: string;
	description?: string;
	sourceInfo?: { path?: string };
}

export interface ExpandedPromptTemplate {
	templateName: string;
	expanded: string;
	betterMode?: BetterMode;
}

export function parseTemplateFrontmatter(raw: string): { frontmatter: Record<string, string>; body: string } {
	const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
	if (!match) return { frontmatter: {}, body: raw };
	const frontmatter: Record<string, string> = {};
	for (const line of match[1].split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith("#")) continue;
		const colon = trimmed.indexOf(":");
		if (colon <= 0) continue;
		const key = trimmed.slice(0, colon).trim();
		let val = trimmed.slice(colon + 1).trim();
		if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
			val = val.slice(1, -1);
		}
		frontmatter[key] = val;
	}
	return { frontmatter, body: raw.slice(match[0].length) };
}

const BETTER_MODES: Readonly<Record<string, BetterMode>> = {
	boomerang: "better-boomerang",
	"better-boomerang": "better-boomerang",
	background: "better",
	better: "better",
	true: "better",
	yes: "better",
	on: "better",
	brief: "better-brief",
	"better-brief": "better-brief",
};

export function parseBetterMode(value: string | undefined): BetterMode | undefined {
	return value ? BETTER_MODES[value.trim().toLowerCase()] : undefined;
}

export function parseTemplateArgs(argsString: string): string[] {
	const args: string[] = [];
	let current = "";
	let hasToken = false;
	let inQuote: '"' | "'" | null = null;
	let quoteStart = 0;

	for (let i = 0; i < argsString.length; i++) {
		const ch = argsString[i];
		if (inQuote) {
			if (ch === "\\" && argsString[i + 1] === inQuote) {
				current += inQuote;
				i++;
			} else if (ch === inQuote) {
				inQuote = null;
			} else {
				current += ch;
			}
		} else if ((ch === '"' || ch === "'") && !hasToken) {
			inQuote = ch;
			quoteStart = i;
			hasToken = true;
		} else if (/\s/.test(ch)) {
			if (hasToken) {
				args.push(current);
				current = "";
				hasToken = false;
			}
		} else {
			current += ch;
			hasToken = true;
		}
		if (inQuote && i === argsString.length - 1) {
			inQuote = null;
			current = argsString[quoteStart];
			i = quoteStart;
		}
	}
	if (hasToken) args.push(current);
	return args;
}

export function substituteTemplateArgs(content: string, args: readonly string[]): string {
	const allArgs = args.join(" ");
	return content.replace(
		/\$\{(\d+|ARGUMENTS|@):-([^}]*)\}|\$\{@:(\d+)(?::(\d+))?\}|\$(ARGUMENTS|@|\d+)/g,
		(_match, defaultTarget: string | undefined, defaultValue: string | undefined, sliceStart: string | undefined, sliceLength: string | undefined, simple: string | undefined) => {
			if (defaultTarget) {
				const value = defaultTarget === "@" || defaultTarget === "ARGUMENTS" ? allArgs : args[parseInt(defaultTarget, 10) - 1];
				return value ? value : (defaultValue ?? "");
			}
			if (sliceStart) {
				const start = Math.max(0, parseInt(sliceStart, 10) - 1);
				if (sliceLength) return args.slice(start, start + parseInt(sliceLength, 10)).join(" ");
				return args.slice(start).join(" ");
			}
			if (simple === "ARGUMENTS" || simple === "@") return allArgs;
			return args[parseInt(simple ?? "0", 10) - 1] ?? "";
		},
	);
}

export function expandPromptCommand(
	text: string,
	commands: readonly PromptCommandInfo[],
	readFile: (path: string) => string,
): ExpandedPromptTemplate | undefined {
	const trimmed = text.trim();
	if (!trimmed.startsWith("/")) return undefined;
	const match = trimmed.match(/^\/([^\s]+)(?:\s+([\s\S]*))?$/);
	if (!match) return undefined;
	const templateName = match[1];
	const argsString = match[2] ?? "";
	const cmd = commands.find((c) => c.source === "prompt" && c.name === templateName && typeof c.sourceInfo?.path === "string");
	const filePath = cmd?.sourceInfo?.path;
	if (!filePath) return undefined;

	let raw: string;
	try {
		raw = readFile(filePath);
	} catch {
		return undefined;
	}
	const { frontmatter, body } = parseTemplateFrontmatter(raw);
	const expanded = substituteTemplateArgs(body, parseTemplateArgs(argsString)).trim();
	return {
		templateName,
		expanded,
		betterMode: parseBetterMode(frontmatter.better),
	};
}

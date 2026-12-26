import { existsSync } from "node:fs";
import { resolve } from "node:path";

export interface RewriteVerificationInput {
	original: string;
	rewritten: string;
	cwd: string;
	kind: "prompt" | "brief";
	repoRuleText?: string;
}

export interface RewriteVerification {
	missingPaths: string[];
	droppedNegations: string[];
	missingDoneCheck: boolean;
	bloatRatio: number;
	duplicatedRuleLines: string[];
	warnings: string[];
}

export interface HelperTokenUsage {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	totalInput: number;
	cacheHitRatio: number;
}

const COMMON_EXTENSIONS = /\.(?:ts|tsx|js|mjs|cjs|json|md|yml|yaml|sh|py|rs|go|sql|css|html|toml)$/i;
const CREATION_CONTEXT = /\b(?:creat(?:e|ing)|add(?:ing)?|new|writ(?:e|ing)|scaffold(?:ing)?|introduc(?:e|ing)|output to|save to)\b/i;

// Words that carry no target meaning in a negative constraint.
const STOPWORDS = new Set([
	"the", "and", "for", "that", "this", "with", "from", "into", "any", "all", "only", "just",
	"make", "use", "file", "files", "code", "do", "does", "did", "not", "never", "without",
	"avoid", "must", "keep", "leave", "unchanged", "untouched", "cannot", "forbid", "refuse",
	"please", "when", "then", "than", "are", "is", "be", "to", "of", "in", "on", "at", "it",
	"its", "as", "by", "or", "an", "a", "we", "you", "i", "they", "them", "their", "should",
	"would", "could", "can", "will", "still", "also", "new", "more", "most", "very", "really",
	"so", "if", "but", "while", "where", "what", "which", "who", "how", "why", "before", "after",
	"over", "under", "about", "against", "between", "through", "during", "within", "across",
	"per", "via", "etc", "don", "t", "s",
]);

const NEGATIVE_MARKER = /\b(?:not|don['’]t|do not|never|without|avoid|no|skip|preserve|unchanged|untouched|forbid|refuse|cannot|must not|keep)\b/i;

const CHECK_COMMANDS = [
	"npm ", "node ", "tsc", "pytest", "cargo ", "go test", "vitest", "jest", "bun test",
	"git diff", "git status", "contour", "./",
];

const DONE_CHECK_PHRASING = /\b(?:prove|proof|verify|verification|acceptance|done when|done check|(?:tests?|checks?|suite|build|typecheck|lint)\s+pass(?:es|ing)?|pass(?:es|ed|ing)\s+(?:all|the|cleanly)|(?:run|execute|pass)\s+(?:the\s+|all\s+)?(?:unit\s+|integration\s+)?tests?|assert(?:s|ed|ion|ions)?|expected output|compar(?:e|ed|ison|ing))\b/i;

function normalizeWhitespace(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}

function pathCandidates(rewritten: string): string[] {
	const found: string[] = [];
	for (const match of rewritten.matchAll(/`([^`\n]+)`/g)) {
		const start = match.index ?? 0;
		let candidate = match[1].trim();
		if (!candidate || /\s/.test(candidate)) continue;
		if (/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) continue;
		if (candidate.startsWith("/") || candidate.startsWith("~/")) continue;
		if (/[*?\[\]<>]|\$\{/.test(candidate)) continue;

		candidate = candidate.replace(/#.*$/, "").replace(/:\d+(?::\d+)?$/, "").replace(/^\.\//, "");
		if (!candidate) continue;
		if (!candidate.includes("/") && !COMMON_EXTENSIONS.test(candidate)) continue;

		const lineStart = rewritten.lastIndexOf("\n", start) + 1;
		const before = rewritten.slice(lineStart, start).slice(-45).split(/[.;!?]\s+/).pop() ?? "";
		if (CREATION_CONTEXT.test(before)) continue;

		found.push(candidate);
	}
	return [...new Set(found)].sort();
}

function constraintClauses(original: string): string[] {
	const clauses: string[] = [];
	const patterns = [
		/\b(?:do not|don['’]t|never|without|avoid|must not|cannot|forbid|refuse to)\b[^,;!\n]{1,120}/gi,
		/\b(?:keep|leave)\b[^,;!\n]{0,100}\b(?:unchanged|untouched|as[- ]is)\b/gi,
	];
	for (const sentence of original.split(/\n+|(?<=[.!?])\s+/)) {
		for (const pattern of patterns) {
			for (const match of sentence.matchAll(pattern)) {
				const clause = normalizeWhitespace(match[0]).toLowerCase().replace(/[\s,;:.-]+$/, "");
				if (clause) clauses.push(clause);
			}
		}
	}
	return [...new Set(clauses)];
}

function stem(token: string): string {
	let t = token.toLowerCase();
	if (t === "dependencies" || t === "dependency") return "dependency";
	if (t.endsWith("ies") && t.length > 4) return `${t.slice(0, -3)}y`;
	if (t.endsWith("ing") && t.length > 5) t = t.slice(0, -3);
	else if (t.endsWith("ed") && t.length > 4) t = t.slice(0, -2);
	else if (t.endsWith("es") && t.length > 4) t = t.slice(0, -2);
	else if (t.endsWith("s") && !t.endsWith("ss") && t.length > 4) t = t.slice(0, -1);
	if (/^(?:edit|modif|chang|touch|alter|refactor|rewrit)/.test(t)) return "modify";
	return t;
}

function meaningfulTokens(text: string): string[] {
	return (text.toLowerCase().match(/[a-z0-9]+/g) ?? [])
		.filter((token) => token.length >= 3 && !STOPWORDS.has(token) && !/^\d+$/.test(token))
		.map(stem);
}

function sentenceTokens(sentence: string): Set<string> {
	return new Set(meaningfulTokens(sentence));
}

function tokensMatch(target: string, available: Set<string>): boolean {
	if (available.has(target)) return true;
	for (const token of available) {
		if (target.length >= 4 && token.length >= 4 && (target.startsWith(token) || token.startsWith(target))) return true;
	}
	return false;
}

const GENERIC_CONSTRAINT_VERBS = new Set([
	"not", "never", "avoid", "without", "skip", "keep", "leave", "unchang", "untouch", "forbid",
	"refus", "must", "cannot", "modify", "add", "remov", "delet", "run", "use", "mak", "break",
]);

const NEGATIVE_LITERAL_TARGET = /(?:`([^`\n]+)`|\b([a-z0-9._/-]+\.(?:ts|tsx|js|mjs|cjs|json|md|yml|yaml|sh|py|rs|go|sql|css|html|toml))\b)/gi;

function clauseLiteralTargets(clause: string): string[] {
	const literals: string[] = [];
	for (const match of clause.matchAll(NEGATIVE_LITERAL_TARGET)) {
		const raw = (match[1] ?? match[2] ?? "").trim();
		if (!raw || /\s/.test(raw)) continue;
		literals.push(raw.replace(/^\.\//, "").replace(/#.*$/, "").replace(/:\d+(?::\d+)?$/, ""));
	}
	return [...new Set(literals)];
}

function droppedNegations(original: string, rewritten: string): string[] {
	const sentences = rewritten.split(/\n+|(?<=[.!?])\s+/).filter(Boolean);
	const sentenceSets = sentences.map((sentence) => ({
		sentence,
		lower: sentence.toLowerCase(),
		tokens: sentenceTokens(sentence),
		negative: NEGATIVE_MARKER.test(sentence),
	}));
	const negativeSentences = sentenceSets.filter((entry) => entry.negative);
	const dropped: string[] = [];
	for (const clause of constraintClauses(original)) {
		const literals = clauseLiteralTargets(clause);
		const keys = meaningfulTokens(clause);
		if (keys.length === 0 && literals.length === 0) continue;
		let preserved: boolean;
		if (literals.length > 0) {
			preserved = literals.every((literal) => {
				const litTokens = meaningfulTokens(literal).filter((token) => !GENERIC_CONSTRAINT_VERBS.has(token));
				if (litTokens.length === 0) {
					const needle = literal.toLowerCase();
					return negativeSentences.some(({ lower }) => lower.includes(needle));
				}
				return negativeSentences.some(({ tokens }) => litTokens.some((token) => tokensMatch(token, tokens)));
			});
		} else {
			const targets = keys.filter((key) => !GENERIC_CONSTRAINT_VERBS.has(key));
			const required = [...new Set(targets.length > 0 ? targets : keys)];
			const minMatches = required.length >= 3 ? 2 : 1;
			preserved = negativeSentences.some(({ tokens }) => {
				let matched = 0;
				for (const key of required) {
					if (tokensMatch(key, tokens)) matched += 1;
					if (matched >= minMatches) return true;
				}
				return false;
			});
		}
		if (!preserved) dropped.push(clause);
	}
	return dropped;
}

function missingDoneCheck(rewritten: string): boolean {
	for (const match of rewritten.matchAll(/`([^`\n]+)`/g)) {
		const command = match[1].toLowerCase();
		if (CHECK_COMMANDS.some((signal) => command.includes(signal))) return false;
	}
	return !DONE_CHECK_PHRASING.test(rewritten);
}

function repoRuleLines(repoRuleText: string): string[] {
	const lines: string[] = [];
	let inFence = false;
	for (const raw of repoRuleText.split(/\r?\n/)) {
		const trimmed = raw.trim();
		if (/^(```|~~~)/.test(trimmed)) {
			inFence = !inFence;
			continue;
		}
		if (inFence || !trimmed) continue;
		if (trimmed.startsWith("#") || trimmed.startsWith("|") || trimmed.includes("|")) continue;
		const cleaned = normalizeWhitespace(trimmed.replace(/^(?:[-*+]|\d+[.)])\s+/, ""));
		if (cleaned.length >= 45) lines.push(cleaned);
	}
	return lines;
}

function duplicatedRules(repoRuleText: string | undefined, rewritten: string): string[] {
	if (!repoRuleText) return [];
	const haystack = rewritten.toLowerCase().replace(/\s+/g, " ");
	const seen = new Set<string>();
	const duplicated: string[] = [];
	for (const line of repoRuleLines(repoRuleText)) {
		const needle = line.toLowerCase();
		if (seen.has(needle)) continue;
		seen.add(needle);
		if (haystack.includes(needle)) duplicated.push(line);
	}
	return duplicated;
}

export function verifyRewrite(input: RewriteVerificationInput): RewriteVerification {
	const missingPaths = pathCandidates(input.rewritten).filter((path) => !existsSync(resolve(input.cwd, path)));
	const dropped = droppedNegations(input.original, input.rewritten);
	const noDoneCheck = missingDoneCheck(input.rewritten);
	const bloatRatio = Number((input.rewritten.trim().length / Math.max(input.original.trim().length, 1)).toFixed(2));
	const duplicatedRuleLines = duplicatedRules(input.repoRuleText, input.rewritten);

	const warnings: string[] = [];
	if (missingPaths.length) warnings.push(`Unverified paths not found on disk: ${missingPaths.join(", ")}`);
	if (dropped.length) warnings.push(`Possible dropped negative constraint(s): ${dropped.join(", ")}`);
	if (noDoneCheck) warnings.push("No explicit verification or done-check found in rewrite");
	if (input.kind === "brief" && input.original.trim().length >= 200 && bloatRatio > 2.5) {
		warnings.push(`Checked brief expanded ${bloatRatio}x beyond original (brief.md aims to keep length close)`);
	}
	if (duplicatedRuleLines.length) {
		warnings.push(`Rewrite repeats ${duplicatedRuleLines.length} rule line(s) already in repository instructions`);
	}

	return { missingPaths, droppedNegations: dropped, missingDoneCheck: noDoneCheck, bloatRatio, duplicatedRuleLines, warnings };
}

function numericField(record: Record<string, unknown>, keys: readonly string[]): number | undefined {
	for (const key of keys) {
		const value = record[key];
		if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
	}
	return undefined;
}

export function extractTokenUsage(usage: unknown): HelperTokenUsage | undefined {
	if (!usage || typeof usage !== "object" || Array.isArray(usage)) return undefined;
	const record = usage as Record<string, unknown>;
	const input = numericField(record, ["input", "inputTokens", "input_tokens", "promptTokens", "prompt_tokens"]);
	const output = numericField(record, ["output", "outputTokens", "output_tokens", "completionTokens", "completion_tokens"]);
	const promptDetails =
		record.prompt_tokens_details && typeof record.prompt_tokens_details === "object"
			? (record.prompt_tokens_details as Record<string, unknown>)
			: undefined;
	const cacheRead =
		numericField(record, ["cacheRead", "cacheReadTokens", "cache_read_input_tokens", "cached_tokens", "cachedTokens"]) ??
		(promptDetails ? numericField(promptDetails, ["cached_tokens", "cachedTokens"]) : undefined);
	const cacheWrite = numericField(record, ["cacheWrite", "cacheWriteTokens", "cache_creation_input_tokens"]);
	if (input === undefined && output === undefined && cacheRead === undefined && cacheWrite === undefined) return undefined;

	const resolvedInput = input ?? 0;
	const resolvedCacheRead = cacheRead ?? 0;
	const resolvedCacheWrite = cacheWrite ?? 0;
	const totalInput = resolvedInput + resolvedCacheRead + resolvedCacheWrite;
	return {
		input: resolvedInput,
		output: output ?? 0,
		cacheRead: resolvedCacheRead,
		cacheWrite: resolvedCacheWrite,
		totalInput,
		cacheHitRatio: totalInput > 0 ? Number((resolvedCacheRead / totalInput).toFixed(3)) : 0,
	};
}

export function formatCacheWarning(
	usage: HelperTokenUsage | undefined,
	opts: { forked: boolean; customModelOrThinking: boolean },
): string | undefined {
	if (!opts.forked || opts.customModelOrThinking || !usage) return undefined;
	if (usage.totalInput < 2000 || usage.cacheRead !== 0) return undefined;
	return `Helper missed the prompt cache (0 cached of ${usage.totalInput} input tokens); check launch flags or extensions.`;
}

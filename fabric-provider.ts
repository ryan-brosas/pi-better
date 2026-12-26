import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { parseMarkedPrompt, shouldGateActorBriefs } from "./better.ts";
import {
	auditDelegationRequest,
	DELEGATION_ACTIONS,
	isDelegationAction,
	resolveJobKind,
	type DelegationAction,
	type DelegationActionClass,
	type DelegationAuditInput,
	type DelegationAuditResult,
	type DelegationFinding,
	type DelegationFindingSeverity,
} from "./contract-audit.ts";
import {
	extractTokenUsage,
	formatCacheWarning,
	verifyRewrite,
	type HelperTokenUsage,
	type RewriteVerification,
} from "./verify-rewrite.ts";

export {
	auditDelegationRequest,
	DELEGATION_ACTIONS,
	isDelegationAction,
	type DelegationAction,
	type DelegationActionClass,
	type DelegationAuditInput,
	type DelegationAuditResult,
	type DelegationFinding,
	type DelegationFindingSeverity,
};

export const FABRIC_PROVIDER_REGISTER_EVENT = "pi-fabric:provider:register:v1";
export const FABRIC_PROVIDER_DISCOVER_EVENT = "pi-fabric:provider:discover:v1";
export const FABRIC_PROVIDER_WITHDRAW_EVENT = "pi-fabric:provider:withdraw:v1";
export const FABRIC_ACTION_POLICY_REGISTER_EVENT = "pi-fabric:action-policy:register:v1";
export const BETTER_PROVIDER_NAME = "better";
export const BETTER_ACTION_POLICY_NAME = "pi-better";

export type FabricRisk = "read" | "write" | "execute" | "network" | "agent";

export interface FabricActionDescriptor {
	name: string;
	description: string;
	inputSchema: Record<string, unknown>;
	outputSchema?: Record<string, unknown>;
	risk: FabricRisk;
	namespace?: string;
	effect?: { kind: "none" | "scoped" | "transactional" | "emission"; resources?: string[]; ordering?: "commutative" | "ordered" | "unknown" };
	annotations?: {
		readOnlyHint?: boolean;
		idempotentHint?: boolean;
		destructiveHint?: boolean;
		openWorldHint?: boolean;
	};
}

export interface FabricProviderListRequest {
	namespace?: string;
	query?: string;
	limit?: number;
}

export type FabricInvocationActivityUpdate =
	| { type: "progress"; message: string }
	| {
			type: "entity";
			id: string;
			kind: "agent" | "actor" | "tool" | "extension" | "mcp" | "mesh" | "task" | "custom";
			name?: string;
	  }
	| { type: "metrics"; tokens?: number; toolCalls?: number; cost?: number };

export interface FabricParticipantSpec {
	id: string;
	label: string;
	kind?: string;
	detached?: boolean;
	stop(reason: string): Promise<{ confirmed: boolean }>;
	steer?(message: string): Promise<void>;
	followUp?(message: string): Promise<void>;
}

export interface FabricParticipantProgress {
	phase?: string;
	message?: string;
	usage?: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number; cost?: number };
}

export interface FabricParticipantSettlement {
	status: "completed" | "failed" | "stopped";
	summary?: string;
}

export interface FabricParticipantHandle {
	readonly ref: string;
	update(progress: FabricParticipantProgress): void;
	settle(result: FabricParticipantSettlement): void;
	dispose(): void;
}

export interface FabricInvocationParticipants {
	register(spec: FabricParticipantSpec): FabricParticipantHandle;
}

export interface FabricInvocationContext {
	cwd: string;
	signal: AbortSignal | undefined;
	update(message: string): void;
	activity?(update: FabricInvocationActivityUpdate): void;
	participants?: FabricInvocationParticipants;
	parentToolCallId?: string;
	nestedToolCallId?: string;
	extensionContext?: unknown;
}

export interface FabricProvider {
	name: string;
	description: string;
	list(request: FabricProviderListRequest, context: FabricInvocationContext): Promise<FabricActionDescriptor[]>;
	describe(actionName: string, context: FabricInvocationContext): Promise<FabricActionDescriptor | undefined>;
	invoke(actionName: string, args: Record<string, unknown>, context: FabricInvocationContext): Promise<unknown>;
}

export interface FabricProviderRegistration {
	version: 1;
	provider: FabricProvider;
	overwrite?: boolean;
}

export interface FabricProviderDiscovery {
	version: 1;
	register(provider: FabricProvider, options?: { overwrite?: boolean }): void;
}

export interface FabricProviderWithdrawalV1 {
	name: string;
	generation?: number | string;
}

export type FabricActionPolicyCallerV1 = "direct" | "program" | "jev";

export interface FabricActionPolicyContextV1 {
	caller: FabricActionPolicyCallerV1;
	parentToolCallId?: string;
}

export interface FabricActionPolicyInputV1 {
	version: 1;
	action: { ref: string; [key: string]: unknown };
	args: Record<string, unknown>;
	context: FabricActionPolicyContextV1;
	signal: AbortSignal;
}

export type FabricActionPolicyDecisionV1 =
	| { decision: "allow" }
	| { decision: "deny"; reason: string }
	| { decision: "hold"; reason: string }
	| undefined;

export type FabricActionPolicyHookV1 = (
	input: FabricActionPolicyInputV1,
) => FabricActionPolicyDecisionV1 | Promise<FabricActionPolicyDecisionV1>;

export interface FabricActionPolicyRegistrationV1 {
	version: 1;
	name: string;
	hook: FabricActionPolicyHookV1;
	respond?: (result: { ok: true; unregister: () => void } | { ok: false; error: string }) => void;
}

export interface PromptSections {
	missing?: string;
	rawMaterial?: string;
	methods?: string;
	proof?: string;
}

export interface BriefSections {
	missingContext?: string;
	verifiedFacts?: string;
	doneCheck?: string;
}

export type ParsedHelperReply<K extends "prompt" | "brief" = "prompt" | "brief"> = {
	improved: string;
	sections: K extends "prompt" ? PromptSections : BriefSections;
};

export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export interface BetterCheckBriefRequest {
	action?: DelegationAction;
	args?: Record<string, unknown>;
	checkGitHead?: boolean;
	defaultVerifyCommand?: string;
}

export interface BetterRewriteResult {
	improved: string;
	sections: PromptSections | BriefSections;
	verification: RewriteVerification;
	usage?: HelperTokenUsage;
	cacheWarning?: string;
	contractAudit?: DelegationAuditResult;
	suggestedPatch?: Record<string, unknown>;
}

export interface HelperRunProgress {
	phase?: string;
	message?: string;
	usage?: {
		input?: number;
		output?: number;
		cacheRead?: number;
		cacheWrite?: number;
	};
	tokens?: number;
	toolCalls?: number;
}

export interface RunBetterHelperRequest {
	kind: "prompt" | "brief";
	text: string;
	cwd: string;
	model?: string;
	thinking?: ThinkingLevel;
	signal: AbortSignal;
	extensionContext?: unknown;
	onProgress?: (progress: HelperRunProgress) => void;
}

export interface RunBetterHelperResponse {
	reply: string;
	usage?: unknown;
	forked?: boolean;
	customModelOrThinking?: boolean;
}

export interface BetterCompletionRecord extends BetterRewriteResult {
	action: "check_brief" | "deepen";
	kind: "prompt" | "brief";
	original: string;
	reply: string;
	cwd: string;
}

export interface BetterProviderDeps {
	runHelper(request: RunBetterHelperRequest): Promise<RunBetterHelperResponse>;
	readRepoRuleText?(cwd: string): string;
	onCompleted?(record: BetterCompletionRecord): void;
}

export interface BetterActionPolicyOptions {
	getSettings: () => unknown;
	getDefaultCwd: () => string;
	readRepoRuleText?: (cwd: string) => string;
	audit?: (input: DelegationAuditInput) => DelegationAuditResult;
}

const THINKING_LEVELS: readonly ThinkingLevel[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
const OPEN_TAG_LINE = "\n<improved-prompt>\n";
const CLOSE_TAG = "</improved-prompt>";

const PROMPT_SECTION_KEYS = ["missing", "rawMaterial", "methods", "proof"] as const;
const BRIEF_SECTION_KEYS = ["missingContext", "verifiedFacts", "doneCheck"] as const;

const NUMBERED_LINE =
	/^\s*(?:#{1,6}\s*)?(?:[-*+]\s*)?(?:\*\*\s*)?(?:\((\d+)\)|(\d+)[.)])(?=\s|$|\*\*|[.:-])\s*(?:\*\*)?[.:-]?\s*(.*)$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function preambleOf(reply: string): string {
	const end = reply.lastIndexOf(CLOSE_TAG);
	const before = `\n${reply.slice(0, Math.max(end, 0))}`;
	const start = before.lastIndexOf(OPEN_TAG_LINE);
	return start < 0 ? "" : before.slice(0, start);
}

function parseNumberedSections(
	preamble: string,
	keys: readonly string[],
): Record<string, string> {
	const sections: Record<string, string> = {};
	let current: string | undefined;
	for (const line of preamble.split(/\r?\n/)) {
		const match = NUMBERED_LINE.exec(line);
		if (match) {
			const number = Number(match[1] ?? match[2]);
			const key = Number.isInteger(number) && number >= 1 && number <= keys.length ? keys[number - 1] : undefined;
			current = key;
			if (key) {
				const text = (match[3] ?? "").trim();
				if (text) sections[key] = text;
				else delete sections[key];
			}
			continue;
		}
		if (current && line.trim()) {
			const existing = sections[current];
			sections[current] = existing ? `${existing} ${line.trim()}` : line.trim();
		}
	}
	return sections;
}

export function parseHelperReply<K extends "prompt" | "brief">(
	reply: string,
	kind: K,
): ParsedHelperReply<K> {
	const improved = parseMarkedPrompt(reply);
	const preamble = preambleOf(reply);
	const keys = kind === "prompt" ? PROMPT_SECTION_KEYS : BRIEF_SECTION_KEYS;
	const sections = parseNumberedSections(preamble, keys);
	return { improved, sections } as ParsedHelperReply<K>;
}

function defaultReadRepoRuleText(cwd: string): string {
	const chunks: string[] = [];
	for (const name of ["AGENTS.md", "CLAUDE.md"]) {
		const path = resolve(cwd, name);
		try {
			if (existsSync(path)) chunks.push(readFileSync(path, "utf8").slice(0, 32_768));
		} catch {}
	}
	return chunks.join("\n");
}

function readRepoRules(deps: BetterProviderDeps, cwd: string): string {
	if (typeof deps.readRepoRuleText === "function") return deps.readRepoRuleText(cwd);
	return defaultReadRepoRuleText(cwd);
}

const VERIFY_INPUT_SCHEMA: Record<string, unknown> = {
	type: "object",
	properties: {
		original: { type: "string" },
		rewritten: { type: "string", minLength: 1 },
		kind: { type: "string", enum: ["prompt", "brief"] },
		cwd: { type: "string", minLength: 1 },
	},
	required: ["original", "rewritten", "kind"],
	additionalProperties: false,
};

const VERIFY_OUTPUT_SCHEMA: Record<string, unknown> = {
	type: "object",
	properties: {
		missingPaths: { type: "array", items: { type: "string" } },
		droppedNegations: { type: "array", items: { type: "string" } },
		missingDoneCheck: { type: "boolean" },
		bloatRatio: { type: "number" },
		duplicatedRuleLines: { type: "array", items: { type: "string" } },
		warnings: { type: "array", items: { type: "string" } },
	},
	required: [
		"missingPaths",
		"droppedNegations",
		"missingDoneCheck",
		"bloatRatio",
		"duplicatedRuleLines",
		"warnings",
	],
	additionalProperties: false,
};

const DELEGATION_FINDING_SCHEMA: Record<string, unknown> = {
	type: "object",
	properties: {
		code: { type: "string" },
		severity: { type: "string", enum: ["error", "warn"] },
		field: { type: "string" },
		message: { type: "string" },
		fix: { type: "string" },
	},
	required: ["code", "severity", "field", "message"],
	additionalProperties: false,
};

const AUDIT_REQUEST_INPUT_SCHEMA: Record<string, unknown> = {
	type: "object",
	properties: {
		action: { type: "string", enum: [...DELEGATION_ACTIONS] },
		args: { type: "object", additionalProperties: true },
		cwd: { type: "string", minLength: 1 },
		checkGitHead: { type: "boolean" },
		defaultVerifyCommand: { type: "string", minLength: 1 },
	},
	required: ["action", "args"],
	additionalProperties: false,
};

const AUDIT_REQUEST_OUTPUT_SCHEMA: Record<string, unknown> = {
	type: "object",
	properties: {
		ok: { type: "boolean" },
		action: { type: "string", enum: [...DELEGATION_ACTIONS] },
		actionClass: { type: "string", enum: ["one_shot", "handoff", "persona", "job", "message"] },
		effectiveCwd: { type: "string" },
		briefField: { type: "string" },
		findings: { type: "array", items: DELEGATION_FINDING_SCHEMA },
		verification: VERIFY_OUTPUT_SCHEMA,
		suggestedPatch: { type: "object", additionalProperties: true },
	},
	required: ["ok", "action", "actionClass", "effectiveCwd", "findings"],
	additionalProperties: false,
};

const CHECK_BRIEF_REQUEST_SCHEMA: Record<string, unknown> = {
	type: "object",
	properties: {
		action: { type: "string", enum: [...DELEGATION_ACTIONS] },
		args: { type: "object", additionalProperties: true },
		checkGitHead: { type: "boolean" },
		defaultVerifyCommand: { type: "string", minLength: 1 },
	},
	additionalProperties: false,
};

const CHECK_BRIEF_INPUT_SCHEMA: Record<string, unknown> = {
	type: "object",
	properties: {
		brief: { type: "string", minLength: 1 },
		cwd: { type: "string", minLength: 1 },
		model: { type: "string", minLength: 1 },
		thinking: { type: "string", enum: [...THINKING_LEVELS] },
		failOnWarnings: { type: "boolean" },
		request: CHECK_BRIEF_REQUEST_SCHEMA,
	},
	required: ["brief"],
	additionalProperties: false,
};

const HELPER_USAGE_OUTPUT_SCHEMA: Record<string, unknown> = {
	type: "object",
	properties: {
		input: { type: "number" },
		output: { type: "number" },
		cacheRead: { type: "number" },
		cacheWrite: { type: "number" },
		totalInput: { type: "number" },
		cacheHitRatio: { type: "number" },
	},
	required: ["input", "output", "cacheRead", "cacheWrite", "totalInput", "cacheHitRatio"],
	additionalProperties: false,
};

const CHECK_BRIEF_OUTPUT_SCHEMA: Record<string, unknown> = {
	type: "object",
	properties: {
		improved: { type: "string" },
		sections: {
			type: "object",
			properties: {
				missingContext: { type: "string" },
				verifiedFacts: { type: "string" },
				doneCheck: { type: "string" },
			},
			additionalProperties: false,
		},
		verification: VERIFY_OUTPUT_SCHEMA,
		usage: HELPER_USAGE_OUTPUT_SCHEMA,
		cacheWarning: { type: "string" },
		contractAudit: AUDIT_REQUEST_OUTPUT_SCHEMA,
		suggestedPatch: { type: "object", additionalProperties: true },
	},
	required: ["improved", "sections", "verification"],
	additionalProperties: false,
};

const DEEPEN_INPUT_SCHEMA: Record<string, unknown> = {
	type: "object",
	properties: {
		prompt: { type: "string" },
		cwd: { type: "string", minLength: 1 },
		model: { type: "string", minLength: 1 },
		thinking: { type: "string", enum: [...THINKING_LEVELS] },
	},
	additionalProperties: false,
};

const DEEPEN_OUTPUT_SCHEMA: Record<string, unknown> = {
	type: "object",
	properties: {
		improved: { type: "string" },
		sections: {
			type: "object",
			properties: {
				missing: { type: "string" },
				rawMaterial: { type: "string" },
				methods: { type: "string" },
				proof: { type: "string" },
			},
			additionalProperties: false,
		},
		verification: VERIFY_OUTPUT_SCHEMA,
		usage: HELPER_USAGE_OUTPUT_SCHEMA,
		cacheWarning: { type: "string" },
	},
	required: ["improved", "sections", "verification"],
	additionalProperties: false,
};

const PURE_READ_ANNOTATIONS = {
	readOnlyHint: true,
	idempotentHint: true,
	destructiveHint: false,
	openWorldHint: false,
} as const;

const HELPER_READ_ANNOTATIONS = {
	readOnlyHint: true,
	idempotentHint: false,
	destructiveHint: false,
	openWorldHint: false,
} as const;

const COMMUTATIVE_NO_EFFECT = {
	kind: "none",
	ordering: "commutative",
} as const;

const DESCRIPTORS: readonly FabricActionDescriptor[] = [
	{
		name: "verify",
		description:
			"Statically verify a prompt or brief rewrite: missing repo paths, dropped negative constraints, missing done check, brief bloat, and copied repo rules. Zero LLM.",
		inputSchema: VERIFY_INPUT_SCHEMA,
		outputSchema: VERIFY_OUTPUT_SCHEMA,
		risk: "read",
		effect: COMMUTATIVE_NO_EFFECT,
		annotations: PURE_READ_ANNOTATIONS,
	},
	{
		name: "audit_request",
		description:
			"Statically audit a Pi Fabric agents.* delegation request against live structural contracts (action class, cwd, worktree HEAD paths, readOnly/writableRoots/shell, verify/protectTests, autoCommit/autoMerge, schema). Zero LLM.",
		inputSchema: AUDIT_REQUEST_INPUT_SCHEMA,
		outputSchema: AUDIT_REQUEST_OUTPUT_SCHEMA,
		risk: "read",
		effect: COMMUTATIVE_NO_EFFECT,
		annotations: PURE_READ_ANNOTATIONS,
	},
	{
		name: "check_brief",
		description:
			"Check and rewrite a delegated brief with the read-only helper, returning improved brief, parsed sections, verification, usage, cache warning, and optional delegation contractAudit + suggestedPatch.",
		inputSchema: CHECK_BRIEF_INPUT_SCHEMA,
		outputSchema: CHECK_BRIEF_OUTPUT_SCHEMA,
		risk: "read",
		effect: COMMUTATIVE_NO_EFFECT,
		annotations: HELPER_READ_ANNOTATIONS,
	},
	{
		name: "deepen",
		description:
			"Deepen a prompt or the current task with the read-only helper, returning the improved prompt, parsed sections, verification, usage, and any cache warning.",
		inputSchema: DEEPEN_INPUT_SCHEMA,
		outputSchema: DEEPEN_OUTPUT_SCHEMA,
		risk: "read",
		effect: COMMUTATIVE_NO_EFFECT,
		annotations: HELPER_READ_ANNOTATIONS,
	},
];

function validateArgs(
	action: string,
	args: unknown,
	allowed: readonly string[],
): Record<string, unknown> {
	if (!isPlainObject(args)) throw new Error(`better.${action} arguments must be an object.`);
	for (const key of Object.keys(args)) {
		if (!allowed.includes(key)) throw new Error(`Unknown argument "${key}" for better.${action}.`);
	}
	return args;
}

function requireString(action: string, args: Record<string, unknown>, key: string, allowEmpty = false): string {
	const value = args[key];
	if (typeof value !== "string" || (!allowEmpty && value.trim().length === 0)) {
		throw new Error(`better.${action} requires a non-empty "${key}" string.`);
	}
	return value;
}

function optionalString(action: string, args: Record<string, unknown>, key: string): string | undefined {
	const value = args[key];
	if (value === undefined) return undefined;
	if (typeof value !== "string" || value.trim().length === 0) {
		throw new Error(`better.${action} "${key}" must be a non-empty string when provided.`);
	}
	return value;
}

function optionalThinking(action: string, args: Record<string, unknown>): ThinkingLevel | undefined {
	const value = args.thinking;
	if (value === undefined) return undefined;
	if (typeof value !== "string" || !THINKING_LEVELS.includes(value as ThinkingLevel)) {
		throw new Error(`better.${action} "thinking" must be one of ${THINKING_LEVELS.join(", ")}.`);
	}
	return value as ThinkingLevel;
}

function optionalBoolean(action: string, args: Record<string, unknown>, key: string): boolean | undefined {
	const value = args[key];
	if (value === undefined) return undefined;
	if (typeof value !== "boolean") throw new Error(`better.${action} "${key}" must be a boolean when provided.`);
	return value;
}

let participantSeq = 0;

function makeParticipantId(kind: "prompt" | "brief"): string {
	participantSeq += 1;
	const suffix = randomUUID().replace(/-/g, "").slice(0, 8);
	return `better-${kind}-${participantSeq}-${suffix}`;
}

function makeLabel(action: string, text: string): string {
	const raw = text.trim() ? `${action}: ${text}` : action;
	const oneLine = raw.replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim();
	if (!oneLine) return action;
	if (oneLine.length <= 120) return oneLine;
	return `${oneLine.slice(0, 117)}...`;
}

function clampText(value: unknown, max: number): string | undefined {
	if (typeof value !== "string") return undefined;
	const cleaned = value.replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim();
	return cleaned ? cleaned.slice(0, max) : undefined;
}

function projectUsage(raw: unknown): FabricParticipantProgress["usage"] | undefined {
	if (!isPlainObject(raw)) return undefined;
	const projected: NonNullable<FabricParticipantProgress["usage"]> = {};
	for (const key of ["input", "output", "cacheRead", "cacheWrite"] as const) {
		const value = raw[key];
		if (typeof value === "number" && Number.isFinite(value) && value >= 0) projected[key] = value;
	}
	return Object.keys(projected).length > 0 ? projected : undefined;
}

function nonNegativeNumber(value: unknown): number | undefined {
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined;
	return value;
}

function boundedReason(raw: string): string {
	const singleLine = raw.replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim();
	return singleLine.length <= 480 ? singleLine : singleLine.slice(0, 480);
}

function runSafely(fn: () => void): void {
	try {
		fn();
	} catch {}
}

interface ParticipantBridge {
	controller: AbortController;
	onProgress: (progress: HelperRunProgress) => void;
	finish: (succeeded: boolean, summary: string) => void;
}

function createProgressReporter(
	getHandle: () => FabricParticipantHandle | undefined,
	context: FabricInvocationContext,
): (progress: HelperRunProgress) => void {
	return (progress: HelperRunProgress) => {
		if (!isPlainObject(progress)) return;
		const phase = clampText(progress.phase, 64);
		const message = clampText(progress.message, 500);
		const usage = projectUsage(progress.usage);
		const update: FabricParticipantProgress = {
			...(phase !== undefined ? { phase } : {}),
			...(message !== undefined ? { message } : {}),
			...(usage ? { usage } : {}),
		};
		if (Object.keys(update).length > 0) runSafely(() => getHandle()?.update(update));
		if (message !== undefined) {
			runSafely(() => context?.activity?.({ type: "progress", message }));
			runSafely(() => context?.update?.(message));
		}
		const tokens = nonNegativeNumber(progress.tokens);
		const toolCalls = nonNegativeNumber(progress.toolCalls);
		if (tokens !== undefined || toolCalls !== undefined) {
			runSafely(() =>
				context?.activity?.({
					type: "metrics",
					...(tokens !== undefined ? { tokens } : {}),
					...(toolCalls !== undefined ? { toolCalls } : {}),
				}),
			);
		}
	};
}

function createParticipantBridge(
	action: "check_brief" | "deepen",
	kind: "brief" | "prompt",
	text: string,
	context: FabricInvocationContext,
): ParticipantBridge {
	const controller = new AbortController();
	const parentSignal = context?.signal;
	let abortListener: (() => void) | undefined;
	if (parentSignal) {
		if (parentSignal.aborted) {
			controller.abort(parentSignal.reason);
		} else {
			abortListener = () => controller.abort(parentSignal.reason);
			runSafely(() => parentSignal.addEventListener("abort", abortListener!, { once: true }));
		}
	}

	let handle: FabricParticipantHandle | undefined;
	runSafely(() => {
		handle = context?.participants?.register({
			id: makeParticipantId(kind),
			label: makeLabel(action, text),
			kind: "delegate",
			stop: async (reason: string) => {
				controller.abort(reason);
				return { confirmed: true };
			},
		});
	});

	const onProgress = createProgressReporter(() => handle, context);
	const finish = (succeeded: boolean, summary: string) => {
		runSafely(() => {
			handle?.settle({
				status: succeeded ? "completed" : controller.signal.aborted ? "stopped" : "failed",
				summary: summary || (controller.signal.aborted ? "Stopped" : "Failed"),
			});
		});
		runSafely(() => handle?.dispose());
		if (parentSignal && abortListener) {
			runSafely(() => parentSignal.removeEventListener("abort", abortListener!));
		}
	};
	return { controller, onProgress, finish };
}

function collectBriefFailureReasons(
	verification: RewriteVerification,
	contractAudit: DelegationAuditResult | undefined,
): string[] {
	const failureReasons = [...verification.warnings];
	if (!contractAudit) return failureReasons;
	const seen = new Set(failureReasons);
	for (const finding of contractAudit.findings) {
		if (finding.severity !== "error") continue;
		const reason = `${finding.code}: ${finding.message}`;
		if (seen.has(reason)) continue;
		seen.add(reason);
		failureReasons.push(reason);
	}
	return failureReasons;
}

export function createBetterProvider(deps: BetterProviderDeps): FabricProvider {
	if (!deps || typeof deps.runHelper !== "function") {
		throw new Error("createBetterProvider requires a runHelper function.");
	}

	const buildRewriteResult = (
		kind: "brief" | "prompt",
		text: string,
		targetCwd: string,
		response: RunBetterHelperResponse,
		customOverride: boolean,
		checkBriefRequest: ReturnType<typeof parseCheckBriefRequest>,
	): { reply: string; result: BetterRewriteResult } => {
		const reply = typeof response?.reply === "string" ? response.reply : "";
		const parsed = parseHelperReply(reply, kind);
		const improved = parsed.improved;
		const usage = extractTokenUsage(response?.usage);
		const verification = verifyRewrite({
			original: text,
			rewritten: improved,
			cwd: targetCwd,
			kind,
			repoRuleText: readRepoRules(deps, targetCwd),
		});
		const contractAudit = checkBriefRequest
			? auditDelegationRequest({
					action: checkBriefRequest.action,
					args: withRewrittenBrief(checkBriefRequest.action, checkBriefRequest.args, improved),
					cwd: targetCwd,
					repoRuleText: readAuditRepoRules(deps, targetCwd, checkBriefRequest.action, checkBriefRequest.args),
					...(checkBriefRequest.checkGitHead !== undefined ? { checkGitHead: checkBriefRequest.checkGitHead } : {}),
					...(checkBriefRequest.defaultVerifyCommand !== undefined
						? { defaultVerifyCommand: checkBriefRequest.defaultVerifyCommand }
						: {}),
			  })
			: undefined;
		const cacheWarning = formatCacheWarning(usage, {
			forked: response?.forked === true,
			customModelOrThinking: response?.customModelOrThinking === true || customOverride,
		});
		const result: BetterRewriteResult = {
			improved,
			sections: parsed.sections,
			verification,
			...(usage ? { usage } : {}),
			...(cacheWarning ? { cacheWarning } : {}),
			...(contractAudit ? { contractAudit } : {}),
			...(contractAudit?.suggestedPatch ? { suggestedPatch: contractAudit.suggestedPatch } : {}),
		};
		return { reply, result };
	};

	const runHelperAction = async (
		action: "check_brief" | "deepen",
		kind: "brief" | "prompt",
		text: string,
		args: Record<string, unknown>,
		context: FabricInvocationContext,
	): Promise<BetterRewriteResult> => {
		const baseCwd = typeof context?.cwd === "string" && context.cwd ? context.cwd : process.cwd();
		const requestedCwd = optionalString(action, args, "cwd");
		const targetCwd = requestedCwd ? resolve(baseCwd, requestedCwd) : baseCwd;
		const model = optionalString(action, args, "model");
		const thinking = optionalThinking(action, args);
		const failOnWarnings = action === "check_brief" ? optionalBoolean(action, args, "failOnWarnings") : undefined;
		const checkBriefRequest = action === "check_brief" ? parseCheckBriefRequest(args.request) : undefined;
		const bridge = createParticipantBridge(action, kind, text, context);

		let succeeded = false;
		let summary = "";
		try {
			const response = await deps.runHelper({
				kind,
				text,
				cwd: targetCwd,
				...(model !== undefined ? { model } : {}),
				...(thinking !== undefined ? { thinking } : {}),
				signal: bridge.controller.signal,
				extensionContext: context?.extensionContext,
				onProgress: bridge.onProgress,
			});
			const { reply, result } = buildRewriteResult(
				kind,
				text,
				targetCwd,
				response,
				model !== undefined || thinking !== undefined,
				checkBriefRequest,
			);
			if (typeof deps.onCompleted === "function") {
				runSafely(() => deps.onCompleted?.({ action, kind, original: text, reply, cwd: targetCwd, ...result }));
			}
			if (action === "check_brief" && failOnWarnings === true) {
				const failureReasons = collectBriefFailureReasons(result.verification, result.contractAudit);
				if (failureReasons.length > 0) throw new Error(`Brief check failed: ${failureReasons.join("; ")}`);
			}
			summary = clampText(result.improved, 2000) ?? "Completed";
			succeeded = true;
			return result;
		} catch (error) {
			summary = clampText(error instanceof Error ? error.message : String(error), 2000) ?? "Failed";
			throw error;
		} finally {
			bridge.finish(succeeded, summary);
		}
	};

	const verifyAction = (
		args: Record<string, unknown>,
		context: FabricInvocationContext,
	): RewriteVerification => {
		const validated = validateArgs("verify", args, ["original", "rewritten", "kind", "cwd"]);
		const original = requireString("verify", validated, "original", true);
		const rewritten = requireString("verify", validated, "rewritten");
		const kindValue = validated.kind;
		if (kindValue !== "prompt" && kindValue !== "brief") {
			throw new Error(`better.verify "kind" must be "prompt" or "brief".`);
		}
		const baseCwd = typeof context?.cwd === "string" && context.cwd ? context.cwd : process.cwd();
		const requestedCwd = optionalString("verify", validated, "cwd");
		const targetCwd = requestedCwd ? resolve(baseCwd, requestedCwd) : baseCwd;
		return verifyRewrite({
			original,
			rewritten,
			cwd: targetCwd,
			kind: kindValue,
			repoRuleText: readRepoRules(deps, targetCwd),
		});
	};

	const auditRequestAction = (
		args: Record<string, unknown>,
		context: FabricInvocationContext,
	): DelegationAuditResult => {
		const validated = validateArgs("audit_request", args, [
			"action",
			"args",
			"cwd",
			"checkGitHead",
			"defaultVerifyCommand",
		]);
		const action = requireString("audit_request", validated, "action");
		if (!isDelegationAction(action)) {
			throw new Error(`better.audit_request "action" must be one of ${DELEGATION_ACTIONS.join(", ")}.`);
		}
		if (!isPlainObject(validated.args)) {
			throw new Error(`better.audit_request requires an "args" object.`);
		}
		const baseCwd = typeof context?.cwd === "string" && context.cwd ? context.cwd : process.cwd();
		const requestedCwd = optionalString("audit_request", validated, "cwd");
		const targetCwd = requestedCwd ? resolve(baseCwd, requestedCwd) : baseCwd;
		const checkGitHead = optionalBoolean("audit_request", validated, "checkGitHead");
		const defaultVerifyCommand = optionalString("audit_request", validated, "defaultVerifyCommand");
		return auditDelegationRequest({
			action,
			args: validated.args,
			cwd: targetCwd,
			repoRuleText: readAuditRepoRules(deps, targetCwd, action, validated.args),
			...(checkGitHead !== undefined ? { checkGitHead } : {}),
			...(defaultVerifyCommand !== undefined ? { defaultVerifyCommand } : {}),
		});
	};

	return {
		name: BETTER_PROVIDER_NAME,
		description:
			"Static prompt, brief, and delegation-contract verification plus read-only helper checks (verify, audit_request, check_brief, deepen).",
		async list(request: FabricProviderListRequest): Promise<FabricActionDescriptor[]> {
			const query = typeof request?.query === "string" ? request.query.trim().toLowerCase() : "";
			let matches = query
				? DESCRIPTORS.filter(
						(descriptor) =>
							descriptor.name.toLowerCase().includes(query) ||
							descriptor.description.toLowerCase().includes(query),
					)
				: [...DESCRIPTORS];
			if (typeof request?.limit === "number" && Number.isFinite(request.limit) && request.limit >= 0) {
				matches = matches.slice(0, Math.floor(request.limit));
			}
			return matches.map((descriptor) => ({ ...descriptor }));
		},
		async describe(actionName: string): Promise<FabricActionDescriptor | undefined> {
			const descriptor = DESCRIPTORS.find((entry) => entry.name === actionName);
			return descriptor ? { ...descriptor } : undefined;
		},
		async invoke(
			actionName: string,
			args: Record<string, unknown>,
			context: FabricInvocationContext,
		): Promise<unknown> {
			if (actionName === "verify") return verifyAction(args, context);
			if (actionName === "audit_request") return auditRequestAction(args, context);
			if (actionName === "check_brief") {
				const validated = validateArgs("check_brief", args, [
					"brief",
					"cwd",
					"model",
					"thinking",
					"failOnWarnings",
					"request",
				]);
				const brief = requireString("check_brief", validated, "brief");
				return runHelperAction("check_brief", "brief", brief, validated, context);
			}
			if (actionName === "deepen") {
				const validated = validateArgs("deepen", args, ["prompt", "cwd", "model", "thinking"]);
				const rawPrompt = validated.prompt;
				if (rawPrompt !== undefined && typeof rawPrompt !== "string") {
					throw new Error(`better.deepen "prompt" must be a string when provided.`);
				}
				const text = (typeof rawPrompt === "string" ? rawPrompt : "").trim();
				return runHelperAction("deepen", "prompt", text, validated, context);
			}
			throw new Error(`Unknown better action: ${actionName}`);
		},
	};
}

interface ParsedCheckBriefRequest {
	action: DelegationAction;
	args: Record<string, unknown>;
	checkGitHead?: boolean;
	defaultVerifyCommand?: string;
}

function parseCheckBriefRequest(raw: unknown): ParsedCheckBriefRequest | undefined {
	if (raw === undefined) return undefined;
	if (!isPlainObject(raw)) {
		throw new Error(`better.check_brief "request" must be an object when provided.`);
	}
	for (const key of Object.keys(raw)) {
		if (!["action", "args", "checkGitHead", "defaultVerifyCommand"].includes(key)) {
			throw new Error(`Unknown argument "request.${key}" for better.check_brief.`);
		}
	}
	const actionRaw = raw.action === undefined ? "agents.spawn" : raw.action;
	if (typeof actionRaw !== "string" || !isDelegationAction(actionRaw)) {
		throw new Error(`better.check_brief "request.action" must be one of ${DELEGATION_ACTIONS.join(", ")}.`);
	}
	const argsRaw = raw.args === undefined ? {} : raw.args;
	if (!isPlainObject(argsRaw)) {
		throw new Error(`better.check_brief "request.args" must be an object when provided.`);
	}
	const checkGitHead = optionalBoolean("check_brief", raw, "checkGitHead");
	const defaultVerifyCommand = optionalString("check_brief", raw, "defaultVerifyCommand");
	return {
		action: actionRaw,
		args: argsRaw,
		...(checkGitHead !== undefined ? { checkGitHead } : {}),
		...(defaultVerifyCommand !== undefined ? { defaultVerifyCommand } : {}),
	};
}

function withRewrittenJobBrief(
	action: "agents.enqueue" | "agents.schedule",
	cloned: Record<string, unknown>,
	rawArgs: Record<string, unknown>,
	improved: string,
): Record<string, unknown> {
	const keys = resolveJobKind(action, rawArgs) === "actor_turn" ? (["message"] as const) : (["task", "prompt"] as const);
	const payload = isPlainObject(rawArgs.payload) ? rawArgs.payload : undefined;
	if (action === "agents.schedule") {
		const payloadCopy: Record<string, unknown> = payload ? { ...payload } : {};
		const targetKey = keys.find((key) => typeof payloadCopy[key] === "string") ?? keys[0];
		payloadCopy[targetKey] = improved;
		cloned.payload = payloadCopy;
		return cloned;
	}
	for (const key of keys) {
		if (payload && typeof payload[key] === "string") {
			cloned.payload = { ...payload, [key]: improved };
			return cloned;
		}
		if (typeof cloned[key] === "string") {
			cloned[key] = improved;
			return cloned;
		}
	}
	if (payload) cloned.payload = { ...payload, [keys[0]]: improved };
	else cloned[keys[0]] = improved;
	return cloned;
}

function hasNonEmptyString(value: unknown): boolean {
	return typeof value === "string" && value.trim().length > 0;
}

function withRewrittenBrief(
	action: DelegationAction,
	rawArgs: Record<string, unknown>,
	improved: string,
): Record<string, unknown> {
	const cloned: Record<string, unknown> = { ...rawArgs };
	if (action === "agents.spawn" || action === "agents.run" || action === "agents.handoff") {
		cloned.task = improved;
		return cloned;
	}
	if (action === "agents.create" || action === "agents.setInstructions") {
		cloned.instructions = improved;
		return cloned;
	}
	if (action === "agents.enqueue" || action === "agents.schedule") {
		return withRewrittenJobBrief(action, cloned, rawArgs, improved);
	}
	for (const key of ["message", "prompt", "task"] as const) {
		if (hasNonEmptyString(cloned[key])) {
			cloned[key] = improved;
			return cloned;
		}
	}
	cloned.message = improved;
	return cloned;
}

function readAuditRepoRules(
	deps: BetterProviderDeps,
	baseCwd: string,
	action: DelegationAction,
	args: Record<string, unknown>,
): string {
	const payload = (action === "agents.enqueue" || action === "agents.schedule") && isPlainObject(args.payload)
		? args.payload
		: undefined;
	const explicitCwd =
		action === "agents.steer" || action === "agents.ask" || action === "agents.tell"
			? undefined
			: args.cwd ?? payload?.cwd;
	if (typeof explicitCwd === "string" && explicitCwd.trim().length > 0) {
		const candidate = resolve(baseCwd, explicitCwd);
		try {
			if (statSync(candidate).isDirectory()) return readRepoRules(deps, candidate);
		} catch {}
	}
	return readRepoRules(deps, baseCwd);
}

const BRIEF_ERROR_CODES = new Set(["unchecked_better_marker", "missing_paths", "missing_done_check"]);

function extractSafePolicyCall(
	input: FabricActionPolicyInputV1,
): { ref: DelegationAction; args: Record<string, unknown> } | undefined {
	try {
		if (!input || typeof input !== "object") return undefined;
		const action = input.action;
		if (!action || typeof action !== "object") return undefined;
		const ref = action.ref;
		if (typeof ref !== "string" || !isDelegationAction(ref)) return undefined;
		const rawArgs = input.args;
		if (!isPlainObject(rawArgs)) return undefined;
		const snapshot: Record<string, unknown> = {};
		for (const key of Object.keys(rawArgs)) {
			snapshot[key] = rawArgs[key];
		}
		if (isPlainObject(snapshot.payload)) {
			const payloadSnapshot: Record<string, unknown> = {};
			for (const key of Object.keys(snapshot.payload)) {
				payloadSnapshot[key] = snapshot.payload[key];
			}
			snapshot.payload = payloadSnapshot;
		}
		return { ref, args: snapshot };
	} catch {
		return undefined;
	}
}

function safeReadSettings(options: BetterActionPolicyOptions): unknown {
	try {
		return options.getSettings();
	} catch {
		return undefined;
	}
}

function safeReadDefaultCwd(options: BetterActionPolicyOptions): string | undefined {
	try {
		const cwd = options.getDefaultCwd();
		return typeof cwd === "string" && cwd.length > 0 ? cwd : undefined;
	} catch {
		return undefined;
	}
}

function formatPolicyFinding(finding: DelegationFinding): string {
	if (finding.code === "missing_paths") {
		return finding.message.replace(/^Paths not found on disk:/, "missing path(s):");
	}
	if (finding.code === "missing_done_check") {
		return "no explicit verification or done check";
	}
	return `${finding.code}: ${finding.message}`;
}

export function createBetterActionPolicyHook(options: BetterActionPolicyOptions): FabricActionPolicyHookV1 {
	return (input) => {
		if (!options || typeof options.getSettings !== "function" || typeof options.getDefaultCwd !== "function") {
			return undefined;
		}
		if (!shouldGateActorBriefs(safeReadSettings(options))) return undefined;
		const call = extractSafePolicyCall(input);
		if (!call) return undefined;
		const defaultCwd = safeReadDefaultCwd(options);
		if (!defaultCwd) return undefined;

		const runAudit = options.audit ?? auditDelegationRequest;
		const audit = runAudit({
			action: call.ref,
			args: call.args,
			cwd: defaultCwd,
			...(typeof options.readRepoRuleText === "function" ? { repoRuleText: options.readRepoRuleText(defaultCwd) } : {}),
			checkGitHead: call.args.worktree === true,
		});
		const errors = audit.findings.filter((finding) => finding.severity === "error");
		if (errors.length === 0) return undefined;

		if (errors.length === 1 && errors[0].code === "unchecked_better_marker") {
			return {
				decision: "deny",
				reason: boundedReason(
					"Brief starts with an unchecked /better marker. Run better.check_brief({ brief }) to verify it before dispatching.",
				),
			};
		}

		const hasBriefError = errors.some((finding) => BRIEF_ERROR_CODES.has(finding.code));
		const hasStructuralError = errors.some((finding) => !BRIEF_ERROR_CODES.has(finding.code));
		const guidance =
			hasBriefError && hasStructuralError
				? "Run better.check_brief / better.audit_request to fix before dispatching"
				: hasBriefError
					? "Run better.check_brief({ brief }) to fix these before dispatching"
					: "Run better.audit_request({ action, args }) to fix before dispatching";
		const details = errors.map(formatPolicyFinding).join("; ");
		return {
			decision: "deny",
			reason: boundedReason(`${guidance}: ${details}.`),
		};
	};
}

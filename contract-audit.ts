import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { BRIEF_MARK } from "./better.ts";
import { type RewriteVerification, verifyRewrite } from "./verify-rewrite.ts";

export const DELEGATION_ACTIONS = [
	"agents.spawn",
	"agents.run",
	"agents.handoff",
	"agents.create",
	"agents.setInstructions",
	"agents.enqueue",
	"agents.schedule",
	"agents.steer",
	"agents.ask",
	"agents.tell",
] as const;

export type DelegationAction = (typeof DELEGATION_ACTIONS)[number];
export type DelegationActionClass = "one_shot" | "handoff" | "persona" | "job" | "message";
export type DelegationFindingSeverity = "error" | "warn";

export interface DelegationFinding {
	code: string;
	severity: DelegationFindingSeverity;
	field: string;
	message: string;
	fix?: string;
}

export interface DelegationAuditInput {
	action: string;
	args: Record<string, unknown>;
	cwd: string;
	repoRuleText?: string;
	/** When true (default true), check whether existing paths cited under `worktree: true` exist in git HEAD. */
	checkGitHead?: boolean;
	defaultVerifyCommand?: string;
}

export interface DelegationAuditResult {
	ok: boolean;
	action: string;
	actionClass: DelegationActionClass;
	effectiveCwd: string;
	briefField?: string;
	findings: DelegationFinding[];
	verification?: RewriteVerification;
	suggestedPatch?: Record<string, unknown>;
}

interface ActionSpec {
	actionClass: DelegationActionClass;
	briefFields: readonly string[];
}

const ONE_SHOT: ActionSpec = { actionClass: "one_shot", briefFields: ["task"] };
const HANDOFF: ActionSpec = { actionClass: "handoff", briefFields: ["task"] };
const PERSONA: ActionSpec = { actionClass: "persona", briefFields: ["instructions"] };
const JOB: ActionSpec = { actionClass: "job", briefFields: ["task", "prompt", "message", "payload.task", "payload.prompt", "payload.message"] };
const MESSAGE: ActionSpec = { actionClass: "message", briefFields: ["message", "prompt", "task"] };
const ACTION_SPECS: Record<DelegationAction, ActionSpec> = {
	"agents.spawn": ONE_SHOT,
	"agents.run": ONE_SHOT,
	"agents.handoff": HANDOFF,
	"agents.create": PERSONA,
	"agents.setInstructions": PERSONA,
	"agents.enqueue": JOB,
	"agents.schedule": JOB,
	"agents.steer": MESSAGE,
	"agents.ask": MESSAGE,
	"agents.tell": MESSAGE,
};

export function isDelegationAction(ref: string): ref is DelegationAction {
	return Object.hasOwn(ACTION_SPECS, ref);
}

export function classifyDelegationAction(action: DelegationAction): DelegationActionClass {
	return ACTION_SPECS[action].actionClass;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
	const prototype: unknown = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
}

function firstString(...values: unknown[]): string | undefined {
	return values.find((value): value is string => typeof value === "string" && value.trim().length > 0);
}

/** Keep the runner and script precedence in sync with Fabric's coding-pipeline inference. */
export function inferFabricVerifyCommand(cwd: string): string | undefined {
	const packagePath = resolve(cwd, "package.json");
	if (existsSync(packagePath)) {
		try {
			const pkg: unknown = JSON.parse(readFileSync(packagePath, "utf8"));
			const scripts = isPlainObject(pkg) && isPlainObject(pkg.scripts) ? pkg.scripts : undefined;
			const runner = existsSync(resolve(cwd, "bun.lock")) || existsSync(resolve(cwd, "bun.lockb")) ? "bun run" : "npm run";
			for (const name of ["typecheck", "test:changed", "test"]) {
				if (firstString(scripts?.[name])) return `${runner} ${name}`;
			}
		} catch {
			// A malformed manifest has no inferable package script; other project markers may still apply.
		}
	}
	if (existsSync(resolve(cwd, "Cargo.toml"))) return "cargo check";
	if (existsSync(resolve(cwd, "go.mod"))) return "go test ./...";
	if (existsSync(resolve(cwd, "pyproject.toml")) || existsSync(resolve(cwd, "pytest.ini"))) return "pytest";
	return undefined;
}

interface CitedPath {
	path: string;
	creation: boolean;
}

const COMMON_EXTENSION = /\.(?:ts|tsx|js|mjs|cjs|json|md|yml|yaml|sh|py|rs|go|sql|css|html|toml)$/i;
const TEST_PATH = /(?:^|\/)(?:[^/]+\.(?:test|spec)\.[a-z0-9]+|__tests__\/|evals\/)/i;
const CREATION_CONTEXT = /\b(?:creat(?:e|ing)|add(?:ing)?|new|writ(?:e|ing)|scaffold(?:ing)?|introduc(?:e|ing)|output to|save to)\b/i;

// Follow the verifier's literal-path convention, also recognizing existing bare directories.
// Commands, URLs and globs are not paths.
function citedPaths(brief: string, cwd?: string): CitedPath[] {
	const paths: CitedPath[] = [];
	for (const match of brief.matchAll(/`([^`\n]+)`/g)) {
		let path = match[1].trim();
		if (!path || /\s|[*?\[\]<>]|\$\{/.test(path) || isAbsolute(path) || path.startsWith("~/") || /^[a-z][a-z0-9+.-]*:\/\//i.test(path)) continue;
		path = path.replace(/#.*$/, "").replace(/:\d+(?::\d+)?$/, "").replace(/^\.\//, "");
		if (!path || (!path.includes("/") && !COMMON_EXTENSION.test(path) && !TEST_PATH.test(path) && !(cwd && existsSync(resolve(cwd, path))))) continue;
		const start = match.index;
		const before = brief.slice(brief.lastIndexOf("\n", start) + 1, start).slice(-45).split(/[.;!?]\s+/).pop() ?? "";
		paths.push({ path, creation: CREATION_CONTEXT.test(before) });
	}
	return paths;
}

function inside(root: string, path: string): boolean {
	const rel = relative(root, path);
	return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`));
}

// This is token extraction, not shell execution or expansion. Only literal existing file operands count.
function commandFiles(command: string, cwd: string): string[] {
	const paths: string[] = [];
	for (const match of command.matchAll(/"([^"]*)"|'([^']*)'|([^\s;&|<>]+)/g)) {
		const token = match[1] ?? match[2] ?? match[3];
		if (!token || token.startsWith("-") || isAbsolute(token) || /[*?$`{}]/.test(token)) continue;
		try {
			if (statSync(resolve(cwd, token)).isFile()) paths.push(token);
		} catch {
			// Missing operands are the verifier's concern, not a clone-first mismatch.
		}
	}
	return paths;
}

function missingHeadPaths(cwd: string, paths: string[]): string[] {
	let repoRoot: string;
	try {
		repoRoot = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000 }).trim();
	} catch {
		return [];
	}
	const missing: string[] = [];
	const candidates = new Set(paths.map((path) => resolve(cwd, path)));
	for (const path of candidates) {
		if (!inside(repoRoot, path) || !existsSync(path)) continue;
		const rel = relative(repoRoot, path).split(sep).join("/");
		if (!rel) continue;
		try {
			execFileSync("git", ["cat-file", "-e", `HEAD:${rel}`], { cwd: repoRoot, stdio: "ignore", timeout: 2000 });
		} catch {
			missing.push(rel);
		}
	}
	return missing.sort();
}

const READ_ONLY = /\b(?:read[- ]only|do not edit(?: any)? files?|don['’]t edit(?: any)? files?|never edit|do not modify(?: any)? files?|no file edits|inspection[- ]only)\b/i;
function explicitlyReadOnly(brief: string): boolean {
	return READ_ONLY.test(brief.replace(/\b(?:not|isn't|is not|no longer)\s+(?:(?:a|strictly)\s+)?(?:read[- ]only|inspection[- ]only)\b/gi, ""));
}

function positiveEditText(brief: string): string {
	return brief.replace(/\b(?:do not|don['’]t|never|must not|avoid|no)\s+(?:edit|modify|update|write|create|add|implement|change|touch)\b[^.;\n]*/gi, "");
}

interface EditRequest {
	verb: string;
	target: string;
}

// Associate edit verbs with their own targets, not a later inspection or test-running instruction.
function editRequests(brief: string): EditRequest[] {
	const requests: EditRequest[] = [];
	for (const match of brief.matchAll(/`[^`\n]*`|\b(implement|edit|modify|update|write|create|add|change|touch|refactor|extend)\b/gi)) {
		if (!match[1]) continue;
		let target = brief.slice(match.index + match[0].length, match.index + match[0].length + 160);
		for (const boundary of target.matchAll(/`[^`\n]*`|\n|;|[.!?]\s|\b(?:then|run|execute|inspect|review|verify|read|compare|report|explain|summari[sz]e|check)\b/gi)) {
			if (boundary[0].startsWith("`")) continue;
			target = target.slice(0, boundary.index);
			break;
		}
		requests.push({ verb: match[1].toLowerCase(), target });
	}
	return requests;
}

const FILE_TARGET = /^\s+(?:(?:a|an|the|new|existing|any|some|additional|unit|integration|regression|source|following|only|these|those)\s+){0,4}(?:files?|code|tests?|modules?|implementation)\b/i;
const TEST_TARGET = /^\s+(?:(?:a|an|the|new|existing|any|some|additional|unit|integration|regression|following|only|these|those)\s+){0,4}tests?\b/i;

type AddFinding = (code: string, severity: DelegationFindingSeverity, field: string, message: string, fix?: string) => void;

interface ResolvedAuditTarget {
	actionClass: DelegationActionClass;
	effectiveArgs: Record<string, unknown>;
	effectiveWorktree: boolean;
	brief: string | undefined;
	briefField: string | undefined;
	verify: unknown;
	requiresDoneCheck: boolean;
	effectiveCwd: string;
	invalidCwd: boolean;
	verification: RewriteVerification | undefined;
}

export interface JobBriefTarget {
	field: "task" | "prompt" | "message";
	inPayload: boolean;
	value: string;
}

function isInsideGitRepo(dir: string): boolean {
	let cur = resolve(dir);
	while (true) {
		if (existsSync(resolve(cur, ".git"))) return true;
		const parent = dirname(cur);
		if (parent === cur) return false;
		cur = parent;
	}
}

function mergeJobArgs(
	action: string,
	args: Record<string, unknown>,
	payload: Record<string, unknown> | undefined,
): Record<string, unknown> {
	if (action === "agents.schedule") return payload ? { ...payload } : {};
	if (!payload) return args;
	const merged: Record<string, unknown> = { ...args };
	for (const [key, value] of Object.entries(payload)) {
		if (value !== undefined) merged[key] = value;
	}
	return merged;
}

export function resolveJobBriefTarget(
	action: string,
	args: Record<string, unknown>,
	payload: Record<string, unknown> | undefined,
): JobBriefTarget | undefined {
	const jobKind = resolveJobKind(action, args);
	const keys = jobKind === "actor_turn" ? (["message"] as const) : (["task", "prompt"] as const);
	for (const key of keys) {
		if (payload && payload[key] !== undefined) {
			if (typeof payload[key] === "string") return { field: key, inPayload: true, value: payload[key] };
			continue;
		}
		if (action === "agents.enqueue" && args[key] !== undefined) {
			if (typeof args[key] === "string") return { field: key, inPayload: false, value: args[key] };
		}
	}
	return undefined;
}

function resolveJobBriefField(
	action: string,
	args: Record<string, unknown>,
	payload: Record<string, unknown> | undefined,
	ambiguousScheduleUpdate: boolean,
): { brief?: string; briefField?: string } {
	const target = resolveJobBriefTarget(action, args, payload);
	if (target) {
		return target.value.trim().length > 0
			? { brief: target.value, briefField: target.inPayload ? `payload.${target.field}` : target.field }
			: {};
	}
	if (ambiguousScheduleUpdate && typeof payload?.message === "string" && payload.message.trim().length > 0) {
		return { brief: payload.message, briefField: "payload.message" };
	}
	return {};
}

function resolveBriefField(
	spec: ActionSpec,
	args: Record<string, unknown>,
): { brief?: string; briefField?: string } {
	for (const field of spec.briefFields) {
		const value = args[field];
		if (firstString(value) !== undefined) return { brief: value as string, briefField: field };
	}
	return {};
}

function resolveEffectiveCwd(
	baseCwd: string,
	explicitCwd: unknown,
	add: AddFinding,
): { effectiveCwd: string; invalidCwd: boolean } {
	let effectiveCwd = resolve(baseCwd);
	if (explicitCwd === undefined) return { effectiveCwd, invalidCwd: false };
	let invalidCwd = false;
	if (typeof explicitCwd !== "string" || !explicitCwd.trim()) {
		invalidCwd = true;
	} else {
		effectiveCwd = resolve(baseCwd, explicitCwd);
		try {
			invalidCwd = !statSync(effectiveCwd).isDirectory();
		} catch {
			invalidCwd = true;
		}
	}
	if (invalidCwd) {
		add("invalid_cwd", "error", "cwd", "Explicit cwd must name an existing directory; the parent cwd is not a fallback.");
	}
	return { effectiveCwd, invalidCwd };
}

export function resolveJobKind(action: string, args: Record<string, unknown>): string | undefined {
	if (action === "agents.enqueue") {
		return firstString(args.kind) ?? (firstString(args.actorId) ? "actor_turn" : "prompt");
	}
	if (action === "agents.schedule") {
		return firstString(args.jobKind) ?? "prompt";
	}
	return undefined;
}

function resolveJobAuditMeta(
	action: string,
	args: Record<string, unknown>,
	add: AddFinding,
): {
	effectiveArgs: Record<string, unknown>;
	brief?: string;
	briefField?: string;
	jobKind?: string;
	ambiguousScheduleUpdate: boolean;
} {
	const payload = isPlainObject(args.payload) ? args.payload : undefined;
	const ambiguousScheduleUpdate =
		action === "agents.schedule" && firstString(args.id) !== undefined && firstString(args.jobKind) === undefined;
	if (ambiguousScheduleUpdate) {
		add(
			"schedule_update_ambiguous_job_kind",
			"error",
			"jobKind",
			"Updating a schedule by id without explicit jobKind inherits the stored schedule's jobKind, which cannot be statically audited.",
			'Pass explicit jobKind ("prompt", "agent", or "actor_turn") on schedule updates.',
		);
	}
	if (payload && payload.cwd !== undefined) {
		add(
			"job_unsupported_payload_cwd",
			"warn",
			"payload.cwd",
			"Fabric resolves job cwd from top-level args.cwd and ignores payload.cwd.",
			"Move cwd to top-level args.cwd.",
		);
	}
	const jobKind = resolveJobKind(action, args);
	const effectiveArgs = mergeJobArgs(action, args, payload);
	const { brief, briefField } = resolveJobBriefField(action, args, payload, ambiguousScheduleUpdate);
	return { effectiveArgs, brief, briefField, jobKind, ambiguousScheduleUpdate };
}

function isJobEffectiveWorktree(
	effectiveArgs: Record<string, unknown>,
	jobKind: string | undefined,
	ambiguousScheduleUpdate: boolean,
	effectiveCwd: string,
	invalidCwd: boolean,
): boolean {
	if (jobKind === "actor_turn" || ambiguousScheduleUpdate) return false;
	return effectiveArgs.worktree === true || (effectiveArgs.worktree !== false && !invalidCwd && isInsideGitRepo(effectiveCwd));
}

function resolveAuditTarget(input: DelegationAuditInput, add: AddFinding): ResolvedAuditTarget {
	const args = input.args;
	const spec = ACTION_SPECS[input.action as DelegationAction];
	const actionClass = spec.actionClass;
	const jobMeta = actionClass === "job" ? resolveJobAuditMeta(input.action, args, add) : undefined;
	const effectiveArgs = jobMeta ? jobMeta.effectiveArgs : args;
	const { brief, briefField } = jobMeta ?? resolveBriefField(spec, args);
	const explicitCwd = actionClass === "message" ? undefined : args.cwd;
	const verify = actionClass === "one_shot" || actionClass === "job" ? effectiveArgs.verify : undefined;
	const requiresDoneCheck =
		actionClass === "one_shot" ||
		(Boolean(jobMeta) && jobMeta!.jobKind !== "actor_turn" && !(jobMeta!.ambiguousScheduleUpdate && briefField === "payload.message"));
	const { effectiveCwd, invalidCwd } = resolveEffectiveCwd(input.cwd, explicitCwd, add);
	const effectiveWorktree = jobMeta
		? isJobEffectiveWorktree(effectiveArgs, jobMeta.jobKind, jobMeta.ambiguousScheduleUpdate, effectiveCwd, invalidCwd)
		: effectiveArgs.worktree === true;

	let verification: RewriteVerification | undefined;
	if (brief !== undefined) {
		if (BRIEF_MARK.test(brief.trim())) {
			add("unchecked_better_marker", "error", briefField!, "Brief starts with an unchecked /better marker.", "Run better.check_brief({ brief }) before dispatching.");
		}
		if (!invalidCwd) {
			verification = verifyRewrite({ original: brief, rewritten: brief, cwd: effectiveCwd, kind: "brief", repoRuleText: input.repoRuleText });
			if (verification.missingPaths.length) {
				add("missing_paths", "error", briefField!, `Paths not found on disk: ${verification.missingPaths.join(", ")}`);
			}
		}
	}
	return { actionClass, effectiveArgs, effectiveWorktree, brief, briefField, verify, requiresDoneCheck, effectiveCwd, invalidCwd, verification };
}

function auditVerificationContract(
	target: ResolvedAuditTarget,
	defaultVerifyCommand: string | undefined,
	add: AddFinding,
	suggestedPatch: Record<string, unknown>,
): string | undefined {
	let inferred: string | undefined;
	let inferredChecked = false;
	const infer = (): string | undefined => {
		if (!inferredChecked) {
			inferred = target.invalidCwd ? undefined : inferFabricVerifyCommand(target.effectiveCwd);
			inferredChecked = true;
		}
		return inferred;
	};
	const verify = target.verify;
	let verifyCommand = firstString(typeof verify === "string" ? verify : isPlainObject(verify) ? verify.command : undefined);
	if (verify === true || (isPlainObject(verify) && verify.command === undefined)) {
		verifyCommand = firstString(defaultVerifyCommand) ?? infer();
		if (!verifyCommand && target.requiresDoneCheck && !target.invalidCwd) {
			add("uninferable_verify", "error", "verify", "Verification is enabled but no default command can be inferred.", 'Pass verify: { command: "<test/typecheck command>" }.');
		}
	} else if (isPlainObject(verify) && typeof verify.command === "string" && !verify.command.trim() && target.requiresDoneCheck) {
		add("invalid_verify_command", "error", "verify", "verify.command must be a non-empty command.");
	}
	if (target.requiresDoneCheck && !verifyCommand && target.verification?.missingDoneCheck) {
		add("missing_done_check", "error", target.briefField ?? "verify", "No explicit verification command or done-check is provided.");
		if (infer()) suggestedPatch.verify = { command: infer() };
	}
	return verifyCommand;
}

function auditWorktreeContract(
	target: ResolvedAuditTarget,
	args: Record<string, unknown>,
	checkGitHead: boolean | undefined,
	paths: readonly CitedPath[],
	verifyCommand: string | undefined,
	add: AddFinding,
): void {
	if (target.actionClass === "handoff" && args.worktree === true) {
		add("handoff_unsupported_worktree", "error", "worktree", "agents.handoff stays in the shared workspace; worktree is unavailable.");
	}
	if (!target.effectiveWorktree || checkGitHead === false || target.invalidCwd) return;
	const missing = missingHeadPaths(target.effectiveCwd, [
		...paths.filter((path) => !path.creation).map((path) => path.path),
		...(verifyCommand ? commandFiles(verifyCommand, target.effectiveCwd) : []),
	]);
	if (missing.length) {
		add(
			"worktree_missing_head_paths",
			"error",
			"worktree",
			`Paths exist on disk but not in git HEAD: ${missing.join(", ")}. Fabric's clone-first worktree resets tracked edits and cleans untracked files from HEAD.`,
			"Commit/checkpoint first, pass worktreeSetup, or dispatch without worktree: true.",
		);
	}
}

function collectScopedEditRoots(positiveText: string, effectiveCwd: string, invalidCwd: boolean): string[] {
	const scopedPaths: string[] = [];
	const scopePattern = /\b(?:only (?:edit|modify|touch|change|write)|edit only|modify only|touch only|confine (?:edits|writes) to)\b/gi;
	for (const match of positiveText.matchAll(scopePattern)) {
		const scope = positiveText.slice(match.index, match.index + match[0].length + 120).split(/\n|[.!?]\s/)[0];
		for (const path of citedPaths(scope, invalidCwd ? undefined : effectiveCwd)) {
			scopedPaths.push(relative(effectiveCwd, resolve(effectiveCwd, path.path)));
		}
	}
	return [...new Set(scopedPaths.map((path) => dirname(path)))];
}

function briefAsksForShell(brief: string): boolean {
	for (const match of brief.matchAll(/`([^`\n]+)`/g)) {
		if (!/^(?:npm\s|node\s|tsc(?:\s|$)|pytest(?:\s|$)|cargo\s|go test(?:\s|$)|git\s|hc\s|rg\s|bash\s)/.test(match[1].trim())) continue;
		const before = brief.slice(0, match.index).replace(/`[^`]*`/g, "").split(/\n|[.!?]\s/).pop() ?? "";
		const asks = /\b(?:run|execute|invoke|check|verify|verification|validate|validation|test|use|finish with)\b/i.test(before);
		const negated = /\b(?:do not|don['’]t|never|no need to)\s+(?:run|execute|invoke|use)\b/i.test(before);
		if (asks && !negated) return true;
	}
	return false;
}

function auditReadAndShellAccess(
	target: ResolvedAuditTarget,
	args: Record<string, unknown>,
	brief: string,
	paths: readonly CitedPath[],
	verifyCommand: string | undefined,
	add: AddFinding,
): void {
	if (Array.isArray(args.deniedReadRoots)) {
		const roots = args.deniedReadRoots.filter((root): root is string => typeof root === "string" && !!root.trim());
		const overlap = paths.filter((path) => roots.some((root) => inside(resolve(target.effectiveCwd, root), resolve(target.effectiveCwd, path.path))));
		if (overlap.length) {
			add("denied_read_overlap", "error", "deniedReadRoots", `Brief cites paths inside denied read roots: ${[...new Set(overlap.map((path) => path.path))].join(", ")}`);
		}
	}
	const shellRestricted = args.readOnly === true || (Array.isArray(args.writableRoots) && args.writableRoots.length > 0);
	// Payload verification is not the top-level escape hatch for the child's shell policy.
	const topVerify = !!verifyCommand && (args.verify === true || typeof args.verify === "string" || isPlainObject(args.verify));
	if (shellRestricted && (args.shell === "deny" || args.shell === undefined) && !topVerify && briefAsksForShell(brief)) {
		add("shell_denied_for_verification", args.shell === "deny" ? "error" : "warn", "shell", 'Fabric refuses bash under readOnly/writableRoots unless shell: "unconfined" or verification moves to top-level verify.');
	}
}

const JOB_UNSUPPORTED_AUTHORITY_KEYS = ["readOnly", "writableRoots", "deniedReadRoots", "shell"] as const;

function auditJobUnsupportedAuthorityFlags(
	effectiveArgs: Record<string, unknown>,
	rawArgs: Record<string, unknown>,
	add: AddFinding,
): void {
	const unsupported = JOB_UNSUPPORTED_AUTHORITY_KEYS.filter(
		(key) => effectiveArgs[key] !== undefined || rawArgs[key] !== undefined,
	);
	if (unsupported.length > 0) {
		add(
			"job_unsupported_authority_flag",
			"error",
			unsupported[0],
			`Fabric daemon jobs do not propagate ${unsupported.join(", ")}.`,
			"Use agents.spawn or agents.run for structural readOnly, writableRoots, deniedReadRoots, or shell enforcement.",
		);
	}
}

function auditAuthorityContract(
	target: ResolvedAuditTarget,
	args: Record<string, unknown>,
	brief: string,
	positiveText: string,
	edits: readonly EditRequest[],
	paths: readonly CitedPath[],
	verifyCommand: string | undefined,
	add: AddFinding,
	suggestedPatch: Record<string, unknown>,
): void {
	const readOnlyProse = explicitlyReadOnly(brief);
	if (target.actionClass === "job") {
		if (readOnlyProse) {
			add(
				"readonly_prose_missing_flag",
				"error",
				"readOnly",
				"Brief mandates read-only work, but Fabric daemon jobs do not enforce readOnly or writableRoots restrictions.",
				"Use agents.spawn or agents.run with readOnly: true for structurally read-only work.",
			);
		}
		return;
	}
	const isOneShot = target.actionClass === "one_shot";
	const hasReadOnlyRestriction =
		args.readOnly === true || (Array.isArray(args.writableRoots) && args.writableRoots.length === 0);
	if (isOneShot && readOnlyProse && !hasReadOnlyRestriction) {
		add("readonly_prose_missing_flag", "error", "readOnly", "Brief mandates read-only work, but no structural readOnly or empty writableRoots restriction is set.");
		suggestedPatch.readOnly = true;
	}
	const hasFileEdit = edits.some(
		(edit) => edit.verb === "implement" || FILE_TARGET.test(edit.target) || citedPaths(edit.target, target.invalidCwd ? undefined : target.effectiveCwd).length > 0,
	);
	if (args.readOnly === true && !readOnlyProse && hasFileEdit) {
		add("readonly_flag_edit_conflict", "error", "readOnly", "readOnly: true conflicts with a request to implement or edit files.");
	}
	if (isOneShot && args.readOnly !== true && args.writableRoots === undefined) {
		const roots = collectScopedEditRoots(positiveText, target.effectiveCwd, target.invalidCwd);
		if (roots.length) {
			add("scoped_edit_missing_writable_roots", "warn", "writableRoots", "Brief scopes edits to named paths without a structural writableRoots restriction.");
			suggestedPatch.writableRoots = roots;
		}
	}
	auditReadAndShellAccess(target, args, brief, paths, verifyCommand, add);
}

function auditOracleAndOutputContract(
	target: ResolvedAuditTarget,
	args: Record<string, unknown>,
	brief: string,
	edits: readonly EditRequest[],
	verifyCommand: string | undefined,
	add: AddFinding,
): void {
	if (verifyCommand) {
		const testEdits = edits.filter((edit) => TEST_TARGET.test(edit.target) || (edit.verb !== "implement" && citedPaths(edit.target).some((path) => TEST_PATH.test(path.path))));
		const testPaths = testEdits.flatMap((edit) => citedPaths(edit.target).filter((path) => TEST_PATH.test(path.path)));
		const protectTests = isPlainObject(target.verify) ? target.verify.protectTests : undefined;
		const existing = !target.invalidCwd && testPaths.some((path) => existsSync(resolve(target.effectiveCwd, path.path)));
		const unnamedExisting = testEdits.some(
			(edit) => /^(?:edit|modify|update|change|extend)$/.test(edit.verb) && TEST_TARGET.test(edit.target) && (/\bexisting\s+tests?\b/i.test(edit.target) || testPaths.length === 0),
		);
		if (testEdits.length > 0 && (protectTests === "strict" || (protectTests !== false && (existing || unnamedExisting)))) {
			add(
				"oracle_tamper_test_edit_conflict",
				"error",
				"verify",
				protectTests === "strict" ? 'Pi Fabric protectTests: "strict" rejects edits to both existing and new test files.' : `Pi Fabric's default "existing" oracle tamper guard rejects edits to existing test files.`,
				"Run test verification outside the coding-pipeline oracle guard or configure protectTests: false in defaults/verify.",
			);
		}
	}
	const implicitJobAutoCommit = target.actionClass === "job" && target.effectiveWorktree && args.autoCommit !== false;
	if (
		/\b(?:do not commit|don['’]t commit|never commit|leave uncommitted|no git commit|no commits)\b/i.test(brief) &&
		(args.autoCommit === true || Boolean(args.autoMerge) || implicitJobAutoCommit)
	) {
		add(
			"autocommit_prose_conflict",
			"error",
			"autoCommit",
			implicitJobAutoCommit
				? "Brief forbids committing, but Fabric worktree daemon jobs auto-commit unless autoCommit: false is set."
				: "Brief forbids committing, but autoCommit or autoMerge enables it.",
			implicitJobAutoCommit ? "Pass autoCommit: false or worktree: false." : undefined,
		);
	}
	if (/\b(?:do not merge|don['’]t merge|never merge|keep branch|review[- ]only)\b/i.test(brief) && Boolean(args.autoMerge)) {
		add("automerge_prose_conflict", "error", "autoMerge", "Brief forbids merging, but autoMerge is enabled.");
	}
	if (isPlainObject(args.schema) && /\b(?:markdown report|prose summary|write a narrative)\b/i.test(brief) && !/\b(?:json|structured(?:\s+output)?)\b/i.test(brief)) {
		add("schema_prose_conflict", "warn", "schema", "A structured output schema conflicts with the requested markdown/prose narrative format.");
	}
}

/** Deterministic, read-only preflight. Patches are advice only; no dispatch arguments are mutated. */
export function auditDelegationRequest(input: DelegationAuditInput): DelegationAuditResult {
	if (!isDelegationAction(input.action)) throw new Error(`Unsupported delegation action: ${input.action}`);
	const findings: DelegationFinding[] = [];
	const suggestedPatch: Record<string, unknown> = {};
	const add: AddFinding = (code, severity, field, message, fix) => {
		findings.push({ code, severity, field, message, ...(fix ? { fix } : {}) });
	};
	const target = resolveAuditTarget(input, add);

	// Messages deliberately have no cold-start, structural, or coding-pipeline ceremony.
	if (target.actionClass !== "message") {
		const verifyCommand = auditVerificationContract(target, input.defaultVerifyCommand, add, suggestedPatch);
		if (target.actionClass === "job") {
			auditJobUnsupportedAuthorityFlags(target.effectiveArgs, isPlainObject(input.args) ? input.args : {}, add);
		}
		const paths = target.brief === undefined ? [] : citedPaths(target.brief, target.invalidCwd ? undefined : target.effectiveCwd);
		auditWorktreeContract(target, target.effectiveArgs, input.checkGitHead, paths, verifyCommand, add);
		if (target.brief !== undefined) {
			const positiveText = positiveEditText(target.brief);
			const edits = editRequests(positiveText);
			auditAuthorityContract(target, target.effectiveArgs, target.brief, positiveText, edits, paths, verifyCommand, add, suggestedPatch);
			auditOracleAndOutputContract(target, target.effectiveArgs, target.brief, edits, verifyCommand, add);
		}
	}
	return {
		ok: !findings.some((finding) => finding.severity === "error"),
		action: input.action,
		actionClass: target.actionClass,
		effectiveCwd: target.effectiveCwd,
		...(target.briefField ? { briefField: target.briefField } : {}),
		findings,
		...(target.verification ? { verification: target.verification } : {}),
		...(Object.keys(suggestedPatch).length ? { suggestedPatch } : {}),
	};
}

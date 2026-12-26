import { type ChildProcessByStdio, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import type { Readable } from "node:stream";
import type { ExtensionAPI, ExtensionContext, JsonAgentSessionEvent, SessionEntry, SessionHeader, Theme } from "@earendil-works/pi-coding-agent";
import { getKeybindings, isKeyRelease, Loader, type TUI, type TuiAltScreen, type TuiMainScreen, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import {
	BRIEF_MARK,
	buildBriefTask,
	buildHelperTask,
	expandPromptCommand,
	extractFabricInlineBriefs,
	extractHcRunBrief,
	extractTokenUsage,
	FABRIC_HOST_POLICY_EVENT,
	formatCacheWarning,
	HELPER_ENV,
	helperExitError,
	helperModelArgs,
	type HelperTokenUsage,
	helperToolBlock,
	inspectHelperFabricHostPolicy,
	parseFabricPayloads,
	parseMarkedPrompt,
	replaceFabricInlineBriefs,
	replaceHcRunBrief,
	replyProgress,
	shouldGateActorBriefs,
	verifyRewrite,
} from "./better.ts";
import {
	BETTER_ACTION_POLICY_NAME,
	BETTER_PROVIDER_NAME,
	createBetterActionPolicyHook,
	createBetterProvider,
	FABRIC_ACTION_POLICY_REGISTER_EVENT,
	FABRIC_PROVIDER_DISCOVER_EVENT,
	FABRIC_PROVIDER_REGISTER_EVENT,
	FABRIC_PROVIDER_WITHDRAW_EVENT,
	type FabricProviderDiscovery,
} from "./fabric-provider.ts";

const HELPER_TIMEOUT_MS = 20 * 60 * 1000;
const SETTLED_EXIT_GRACE_MS = 1_500;
const WIDGET = "better";
const BRIEF_STATUS = "better-briefs";
const SHUTDOWN = "session shutdown";

class Cancelled extends Error {}

type HelperEvent = JsonAgentSessionEvent | SessionHeader;

interface HelperResult {
	reply: string;
	usage?: HelperTokenUsage;
}

function askHelper(cwd: string, sessionFile: string | undefined, modelArgs: string[], task: string, signal: AbortSignal, onEvent: (event: HelperEvent) => void): Promise<HelperResult> {
	// The fork goes to a temp dir so it never shows up in /resume.
	const sessionDir = sessionFile && mkdtempSync(join(tmpdir(), "pi-better-"));
	const cleanUp = () => sessionDir && rmSync(sessionDir, { recursive: true, force: true });
	const args = [
		"--mode", "json", "-p",
		...(sessionDir ? ["--fork", sessionFile, "--session-dir", sessionDir] : ["--no-session"]),
		// No --tools, --no-skills or extra system prompt: any of them can change the request's start and miss the cache.
		...modelArgs,
		task,
	];
	// Matches Pi's CLI invocation (getPiInvocation). A Bun-compiled pi runs from /$bunfs/root/ and is its own executable.
	const script = process.argv[1];
	const [command, ...prefix] =
		script && !script.startsWith("/$bunfs/root/") && existsSync(script) ? [process.execPath, script]
		: /^(node|bun)(\.exe)?$/.test(basename(process.execPath).toLowerCase()) ? ["pi"]
		: [process.execPath];
	// Strip Reflex/Herdr pane identifiers so reflex-gate.ts stays inert and pi-fabric does not collide with the parent pane.
	const helperEnv: NodeJS.ProcessEnv = { ...process.env, [HELPER_ENV]: "1" };
	delete helperEnv.HC_TERMINAL_ID;
	delete helperEnv.HERDR_PANE_ID;
	let child: ChildProcessByStdio<null, Readable, Readable>;
	try {
		child = spawn(command, [...prefix, ...args], { cwd, stdio: ["ignore", "pipe", "pipe"], env: helperEnv });
	} catch (error) {
		cleanUp();
		throw error;
	}
	return new Promise((resolve, reject) => {
		let reply = "";
		let usage: HelperTokenUsage | undefined;
		let modelError: string | undefined;
		let stderr = "";
		let buffered = "";
		let timedOut = false;
		let settledAfterAgent = false;
		let settled = false;
		let settledTimer: ReturnType<typeof setTimeout> | undefined;
		let forceKillTimer: ReturnType<typeof setTimeout> | undefined;
		const timer = setTimeout(() => {
			timedOut = true;
			child.kill();
		}, HELPER_TIMEOUT_MS);
		// Clean up now rather than on "close": when Pi quits mid-run, it exits before the child's close event.
		const onAbort = () => {
			child.kill();
			// The helper may still be writing as it exits; if this delete fails, settle() deletes the folder again once it has.
			try {
				cleanUp();
			} catch {}
		};
		signal.addEventListener("abort", onAbort, { once: true });
		child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
			const lines = (buffered + chunk).split("\n");
			buffered = lines.pop()!;
			for (const line of lines) {
				let event: HelperEvent;
				try {
					event = JSON.parse(line);
				} catch {
					continue; // an extension in the helper may print plain text
				}
				onEvent(event);
				const type = (event as { type?: string }).type;
				if (type === "agent_start" || type === "turn_start") {
					if (settledTimer) {
						clearTimeout(settledTimer);
						settledTimer = undefined;
					}
					settledAfterAgent = false;
				} else if (type === "agent_settled") {
					// Some loaded extensions leave ref'd timers/handles open after agent_settled; give normal exit a short grace window, then terminate cleanly.
					if (settledTimer) clearTimeout(settledTimer);
					settledTimer = setTimeout(() => {
						settledAfterAgent = true;
						child.kill("SIGTERM");
						forceKillTimer = setTimeout(() => child.kill("SIGKILL"), 2_000);
						forceKillTimer.unref?.();
					}, SETTLED_EXIT_GRACE_MS);
				}
				if (event.type === "message_end" && event.message.role === "assistant") {
					// --mode json exits 0 even when the model call failed, so the failure is read from the message.
					const failedTurn = event.message.stopReason === "error" || event.message.stopReason === "aborted";
					modelError = failedTurn ? event.message.errorMessage || `request ${event.message.stopReason}` : undefined;
					const text = event.message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
					if (text.trim()) reply = text;
					const parsedUsage = extractTokenUsage((event.message as { usage?: unknown }).usage);
					if (parsedUsage) usage = parsedUsage;
				}
			}
		});
		child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
		const settle = (error?: Error) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			if (settledTimer) clearTimeout(settledTimer);
			if (forceKillTimer) clearTimeout(forceKillTimer);
			signal.removeEventListener("abort", onAbort);
			cleanUp();
			if (error) reject(error);
			else resolve({ reply, usage });
		};
		child.on("error", (error) => settle(new Error(`Couldn't start pi for the helper: ${error.message}`)));
		child.on("close", (code, exitSignal) => {
			if (signal.aborted) return settle(new Cancelled());
			if (timedOut) return settle(new Error(`The helper timed out after ${HELPER_TIMEOUT_MS / 60_000} minutes`));
			if (code !== 0 && !settledAfterAgent) return settle(new Error(helperExitError(code, exitSignal, stderr)));
			if (modelError) return settle(new Error(`The helper's model call failed: ${modelError}`));
			if (!reply.trim()) return settle(new Error("The helper finished without replying"));
			settle();
		});
	});
}

function shortPath(path: string, projectDirs: readonly string[]): string {
	for (const dir of projectDirs) {
		if (path === dir) return ".";
		if (path.startsWith(`${dir}/`)) return path.slice(dir.length + 1);
	}
	const home = homedir();
	if (path === home || path.startsWith(`${home}/`)) return `~${path.slice(home.length)}`;
	return path.startsWith("/") ? basename(path) : path;
}

function fabricExecLabel(args: any, fallback = "fabric_exec"): string {
	const display = args?.display;
	if (typeof display === "string" && display.trim()) return display.trim();
	if (display && typeof display === "object" && typeof display.name === "string" && display.name.trim()) return display.name.trim();
	if (typeof args?.code === "string") {
		const call = args.code.match(/\b(pi|extensions|agents|mesh|tools)\s*\.\s*([a-zA-Z0-9_]+)\s*\(/);
		if (call) return `${call[1]}.${call[2]}`;
	}
	return fallback;
}

function toolLabel(name: string, args: any, projectDirs: readonly string[]): string {
	let label = name;
	if (name === "fabric_exec" || name === "codemode") {
		label = fabricExecLabel(args, name);
	} else if (name === "bash" && typeof args?.command === "string") {
		const parts: string[] = (args.command.match(/(?:'[^']*'|"[^"]*"|(?<!&)&(?!&)|[^'"|;&\n])+/g) ?? []).map((part: string) => part.trim().replace(/^(\w+=\S*\s+)+/, ""));
		const first = parts.find((part) => part && !/^(cd\s|\w+=\S*$)/.test(part)) ?? "";
		label = first.replace(/(?<![\w.~$>:/])\/(?!dev\/)[\w.@+-]+(?:\/[\w.@+-]*)*/g, (path) => shortPath(path, projectDirs));
	} else if (name.startsWith("fovea_")) {
		const target =
			typeof args?.symbol === "string" && args.symbol.trim() ? args.symbol.trim()
			: typeof args?.path === "string" ? shortPath(args.path, projectDirs)
			: typeof args?.root === "string" ? shortPath(args.root, projectDirs)
			: undefined;
		if (target) label = `${name} ${target}`;
	} else if (name === "contour_review") {
		const root = typeof args?.root === "string" ? shortPath(args.root, projectDirs) : ".";
		label = `${name} ${root}`;
	} else if (name === "web_search" || name === "openai_websearch") {
		if (typeof args?.query === "string" && args.query.trim()) label = `${name} ${args.query.trim()}`;
	} else if (name === "web_fetch") {
		if (typeof args?.url === "string" && args.url.trim()) label = `${name} ${args.url.trim()}`;
	} else {
		const path = typeof args?.path === "string" ? shortPath(args.path, projectDirs) : ".";
		const target = path === "." ? args?.pattern : path;
		if (typeof target === "string") label = `${name} ${target}`;
	}
	// One row: a newline or tab in a command or pattern would make the widget taller.
	return label.replace(/[\s\x00-\x1f\x7f]+/g, " ").trim() || name;
}

export type HelperProgressMode = "better" | "better-brief";

// One per question, in helper.md's and brief.md's order.
const ANSWERING_BY_MODE: Readonly<Record<HelperProgressMode, readonly string[]>> = {
	better: ["Working out what a pro would do", "Finding the rawest material", "Picking the methods and tools", "Deciding what would prove it right"],
	"better-brief": ["Finding missing context", "Checking paths, symbols, and commands", "Finding the real done check"],
};

const WRITING_BY_MODE: Readonly<Record<HelperProgressMode, readonly [string, string]>> = {
	better: ["Writing your improved prompt", "Writing prompt"],
	"better-brief": ["Writing your checked brief", "Writing brief"],
};

// Loader's timer, which pulses the meter's current cell, also repaints the clock.
export class HelperProgress extends Loader {
	private readonly theme: Theme;
	private readonly projectDirs: readonly string[];
	private readonly startedAt: number;
	private readonly mode: HelperProgressMode;
	private readonly tools: { id: string; label: string; state: "running" | "ok" | "failed" }[] = [];
	private reply = "";

	constructor(tui: TUI, theme: Theme, projectDirs: readonly string[], startedAt: number, mode: HelperProgressMode = "better") {
		super(tui, (cell) => cell, (message) => message, "", { frames: ["▰", "▱"], intervalMs: 400 });
		this.theme = theme;
		this.projectDirs = projectDirs;
		this.startedAt = startedAt;
		this.mode = mode;
	}

	apply(event: HelperEvent): void {
		if (event.type === "tool_execution_start") {
			this.tools.push({ id: event.toolCallId, label: toolLabel(event.toolName, event.args, this.projectDirs), state: "running" });
		} else if (event.type === "tool_execution_end") {
			const tool = this.tools.find((candidate) => candidate.id === event.toolCallId);
			if (tool) tool.state = event.isError ? "failed" : "ok";
		} else if (event.type === "message_start" && event.message.role === "assistant") {
			this.reply = "";
		} else if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
			this.reply += event.assistantMessageEvent.delta;
		}
	}

	override render(width: number): string[] {
		const { theme } = this;
		const questions = ANSWERING_BY_MODE[this.mode];
		const totalQuestions = questions.length;
		const { answered, writingPrompt } = replyProgress(this.reply, totalQuestions);
		const stage = writingPrompt ? totalQuestions + 1 : answered;
		const totalCells = totalQuestions + 2;
		const cells = Array.from({ length: totalCells }, (_, i) =>
			i < stage ? theme.fg("accent", "▰") : i === stage ? theme.fg("accent", this.getRenderedIndicator()) : theme.fg("dim", "▱"),
		);
		const meter = ` ${cells.join("")}  `;
		const [writingFull, writingShort] = WRITING_BY_MODE[this.mode];
		const [full, short] =
			writingPrompt ? [theme.fg("accent", writingFull), theme.fg("accent", writingShort)]
			: answered ? [theme.fg("accent", questions[answered - 1]) + theme.fg("muted", ` (${answered} of ${totalQuestions})`), theme.fg("accent", "Thinking")]
			: [theme.fg("accent", "Reading your code and files"), theme.fg("accent", "Reading files")];
		const seconds = Math.floor((Date.now() - this.startedAt) / 1000);
		const clock = seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
		// Fixed width, so the clock and the cancel hint never shift.
		const key = getKeybindings().getKeys("app.interrupt").join("/");
		const cancel = key ? `${key} cancels` : "/better-cancel";
		const pad = " ".repeat(Math.max(0, "/better-cancel".length - cancel.length));
		const right = `${pad}${theme.fg("muted", clock.padStart(7))}${theme.fg("dim", ` · ${cancel}`)} `;
		const room = width - visibleWidth(right) - 1;
		const left = visibleWidth(meter + full) <= room ? meter + full : truncateToWidth(meter + short, room, "…");
		const top = left + " ".repeat(Math.max(1, room + 1 - visibleWidth(left))) + right;

		const failed = this.tools.filter((tool) => tool.state === "failed").length;
		const count = `${this.tools.length} tool${this.tools.length === 1 ? "" : "s"}${failed ? ` · ${failed} failed` : ""}`;
		const chip = ({ label, state }: (typeof this.tools)[number]) => {
			const text = truncateToWidth(label, 28, "…");
			if (state === "running") return `${theme.fg("muted", "•")} ${text}`;
			return `${state === "ok" ? theme.fg("success", "✓") : theme.fg("error", "✗")} ${theme.fg("muted", text)}`;
		};
		let bottom = `   ${theme.fg("dim", "no tools yet")}`;
		if (this.tools.length) {
			const space = width - 3 - count.length - 3;
			const shown: string[] = [];
			for (let i = this.tools.length - 1; i >= 0; i--) {
				const next = chip(this.tools[i]);
				if (visibleWidth([next, ...shown].join("  ")) > space) break;
				shown.unshift(next);
			}
			const trail = shown.length ? shown.join("  ") : truncateToWidth(chip(this.tools.at(-1)!), Math.max(space, 0), "…");
			bottom = `   ${trail}${" ".repeat(Math.max(1, space + 2 - visibleWidth(trail)))}${theme.fg("dim", count)} `;
		}
		return [truncateToWidth(top, width, "…"), truncateToWidth(bottom, width, "…")];
	}

	dispose(): void {
		this.stop();
	}
}

function templateCompletions(pi: ExtensionAPI, prefix: string, fallback: { value: string; label: string; description: string }) {
	const trimmed = prefix.trim();
	if (!trimmed) return [fallback];
	if (!trimmed.startsWith("/") || /\s/.test(trimmed)) return null;
	const needle = trimmed.slice(1).toLowerCase();
	const items = (pi.getCommands?.() ?? [])
		.filter((cmd) => cmd.source === "prompt" && cmd.name.toLowerCase().startsWith(needle))
		.map((cmd) => ({ value: `/${cmd.name} `, label: `/${cmd.name}`, description: cmd.description || "Expand and deepen prompt template" }));
	return items.length ? items : null;
}

function lastAssistantText(entries: readonly SessionEntry[]): string {
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		if (entry.type !== "message" || entry.message.role !== "assistant") continue;
		const text = entry.message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n").trim();
		if (text) return text;
	}
	return "";
}

function lastAssistantUsage(entries: readonly SessionEntry[]): HelperTokenUsage | undefined {
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		if (entry.type !== "message" || entry.message.role !== "assistant") continue;
		const usage = extractTokenUsage((entry.message as { usage?: unknown }).usage);
		if (usage) return usage;
	}
	return undefined;
}

function readRepoRuleText(cwd: string): string {
	const chunks: string[] = [];
	for (const name of ["AGENTS.md", "CLAUDE.md"]) {
		const path = join(cwd, name);
		try {
			if (existsSync(path)) chunks.push(readFileSync(path, "utf8").slice(0, 32_768));
		} catch {}
	}
	return chunks.join("\n");
}

function hasCustomModelOrThinking(setting: unknown): boolean {
	if (!setting || typeof setting !== "object" || Array.isArray(setting)) return false;
	const record = setting as { model?: unknown; thinking?: unknown };
	return record.model !== undefined || record.thinking !== undefined;
}

function notifyVerification(ctx: ExtensionContext, warnings: readonly string[], cacheWarning?: string): void {
	if (!ctx.hasUI) return;
	if (warnings.length > 0) {
		ctx.ui.notify(`/better check: ${warnings.join("; ")}`, "warning");
	}
	if (cacheWarning) {
		ctx.ui.notify(cacheWarning, "warning");
	}
}

function failed(ctx: ExtensionContext, command: string, error: unknown): void {
	const message = `/${command} failed: ${error instanceof Error ? error.message : String(error)}`;
	if (!ctx.hasUI) throw new Error(message, { cause: error });
	ctx.ui.notify(message, "error");
}

// Print and JSON mode have no editor, and RPC's getEditorText is always empty, so a draft there would be lost.
function handOver(pi: ExtensionAPI, ctx: ExtensionContext, prompt: string, posted = prompt): void {
	if (ctx.mode !== "tui") {
		pi.sendMessage({ customType: "better", content: posted, display: true });
		return;
	}
	const draft = ctx.ui.getEditorText().trim();
	ctx.ui.setEditorText(draft ? `${prompt}\n\n${draft}` : prompt);
	// setEditorText doesn't repaint on its own; the notice does, so the prompt shows right away.
	ctx.ui.notify(`The improved prompt is in your input box${draft ? ", above the draft you'd typed" : ""}. Edit it, then press Enter to send.`, "info");
}

export default function (pi: ExtensionAPI) {
	const isHelperProcess = process.env[HELPER_ENV] === "1";
	const helper = () => readFileSync(new URL("./helper.md", import.meta.url), "utf8");
	const briefCheck = () => readFileSync(new URL("./brief.md", import.meta.url), "utf8");
	const resolvePromptTemplate = (raw: string) =>
		expandPromptCommand(raw, pi.getCommands?.() ?? [], (filePath) => readFileSync(filePath, "utf8"));
	let helperRun: AbortController | undefined;
	// Aborted on session_shutdown: Pi exits or loads a fresh copy of this extension after it, and a helper still
	// checking a brief or provider call would outlive the session.
	const briefRuns = new AbortController();
	const providerRuns = new AbortController();
	let sessionCwd = process.cwd();
	let briefsChecking = 0;
	let boomerangRunning = false;
	let boomerangGuarding = false;
	let fabricShutDown = false;
	let unsubscribeDiscover: (() => void) | undefined;
	let unregisterActionPolicy: (() => void) | undefined;
	let lastSessionCtx: ExtensionContext | undefined;

	const localBriefCwd = (baseCwd: string, targetCwd?: string): string => {
		if (!targetCwd) return baseCwd;
		const resolved = resolve(baseCwd, targetCwd);
		return existsSync(resolved) ? resolved : baseCwd;
	};

	const checkDelegatedBrief = async (ctx: ExtensionContext, brief: string, targetCwd: string, meta?: Record<string, unknown>): Promise<string> => {
		if (!brief) throw new Error("A /better brief needs the brief after /better.");
		const signal = ctx.signal ? AbortSignal.any([ctx.signal, briefRuns.signal]) : briefRuns.signal;
		const sessionFile = ctx.sessionManager.getSessionFile();
		const fork = sessionFile !== undefined && existsSync(sessionFile) ? sessionFile : undefined;
		const showCount = () => ctx.ui.setStatus(BRIEF_STATUS, briefsChecking ? `/better is checking ${briefsChecking} brief${briefsChecking === 1 ? "" : "s"}` : undefined);
		briefsChecking++;
		showCount();
		try {
			const modelArgs = helperModelArgs((pi.getSettings() as { better?: unknown }).better, ctx.model && `${ctx.model.provider}/${ctx.model.id}`, ctx.thinkingLevel);
			const { reply, usage } = await askHelper(targetCwd, fork, modelArgs, buildBriefTask(briefCheck(), brief), signal, () => {});
			const checked = parseMarkedPrompt(reply);
			const verification = verifyRewrite({
				original: brief,
				rewritten: checked,
				cwd: targetCwd,
				kind: "brief",
				repoRuleText: readRepoRuleText(targetCwd),
			});
			pi.appendEntry("better", { prompt: brief, improved: checked, reply, brief: true, usage, verification, ...meta });
			return checked;
		} catch (error) {
			if (error instanceof Cancelled) throw new Error("/better was cancelled, so the delegated run didn't start.");
			throw new Error(`/better couldn't check this brief, so the delegated run didn't start: ${error instanceof Error ? error.message : String(error)}`);
		} finally {
			briefsChecking--;
			if (briefRuns.signal.reason !== SHUTDOWN) showCount();
		}
	};

	if (isHelperProcess) {
		// Layer 1 (Pi Fabric host policy, one-shot sealed on the short-lived helper subprocess) + Layer 2 (tool_call guard).
		let hostPolicySealed = false;
		let truncationRecorded = false;
		const emitHelperHostPolicy = () => {
			if (hostPolicySealed) return;
			const events = (pi as { events?: { emit?: (channel: string, data: unknown) => void } }).events;
			if (!events?.emit) return;
			const inspected = inspectHelperFabricHostPolicy(pi.getActiveTools?.() ?? []);
			if (!truncationRecorded && (inspected.truncatedDeniedTools > 0 || inspected.truncatedAllowedRefs > 0)) {
				truncationRecorded = true;
				pi.appendEntry("better", {
					hostPolicyTruncated: {
						deniedTools: inspected.truncatedDeniedTools,
						allowedRefs: inspected.truncatedAllowedRefs,
					},
				});
			}
			events.emit(FABRIC_HOST_POLICY_EVENT, {
				policy: inspected.policy,
				reply: (reply: { accepted?: boolean }) => {
					if (reply?.accepted) hostPolicySealed = true;
				},
			});
		};
		emitHelperHostPolicy();
		pi.on("session_start", emitHelperHostPolicy);
		pi.on("before_agent_start", emitHelperHostPolicy);
		pi.on("tool_call", (event) => helperToolBlock(event.toolName, pi.getActiveTools(), event.input));
	} else {
		const events = (pi as {
			events?: {
				emit?: (channel: string, data: unknown) => void;
				on?: (channel: string, listener: (data: unknown) => void) => (() => void) | void;
			};
		}).events;

		const safeRealpath = (dir: string): string => {
			try {
				return realpathSync(dir);
			} catch {
				return dir;
			}
		};

		const resolveProviderModelArgs = (
			rawBetter: unknown,
			modelOverride: string | undefined,
			thinkingOverride: string | undefined,
			extCtx: ExtensionContext | undefined,
		): { modelArgs: string[]; hasOverride: boolean } => {
			const hasOverride = modelOverride !== undefined || thinkingOverride !== undefined;
			const isObj = rawBetter !== null && typeof rawBetter === "object" && !Array.isArray(rawBetter);
			const effectiveSetting =
				hasOverride && (rawBetter === undefined || isObj)
					? {
							...((rawBetter as Record<string, unknown> | undefined) ?? {}),
							...(modelOverride !== undefined ? { model: modelOverride } : {}),
							...(thinkingOverride !== undefined ? { thinking: thinkingOverride } : {}),
					  }
					: rawBetter;
			const chatModel = extCtx?.model ? `${extCtx.model.provider}/${extCtx.model.id}` : undefined;
			return { modelArgs: helperModelArgs(effectiveSetting, chatModel, extCtx?.thinkingLevel), hasOverride };
		};

		const createProviderEventReporter = (
			onProgress: ((progress: { phase?: string; message?: string; usage?: HelperTokenUsage; tokens?: number; toolCalls?: number }) => void) | undefined,
			mode: HelperProgressMode,
			projectDirs: string[],
		) => {
			const questions = ANSWERING_BY_MODE[mode];
			const totalQuestions = questions.length;
			let toolCalls = 0;
			let replyBuf = "";
			let lastStage = -1;
			return (event: HelperEvent) => {
				if (event.type === "tool_execution_start") {
					toolCalls += 1;
					onProgress?.({ phase: "reading", message: `Reading: ${toolLabel(event.toolName, event.args, projectDirs)}`, toolCalls });
					return;
				}
				if (event.type === "message_start" && event.message.role === "assistant") {
					replyBuf = "";
					return;
				}
				if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
					replyBuf += event.assistantMessageEvent.delta;
					const { answered, writingPrompt } = replyProgress(replyBuf, totalQuestions);
					const stage = writingPrompt ? totalQuestions + 1 : answered;
					if (stage <= lastStage) return;
					lastStage = stage;
					onProgress?.({
						phase: writingPrompt ? "writing" : `q${answered}`,
						message: writingPrompt ? WRITING_BY_MODE[mode][0] : questions[answered - 1],
						toolCalls,
					});
					return;
				}
				if (event.type === "message_end" && event.message.role === "assistant") {
					const tokenUsage = extractTokenUsage((event.message as { usage?: unknown }).usage);
					if (tokenUsage) onProgress?.({ usage: tokenUsage, tokens: tokenUsage.input + tokenUsage.output, toolCalls });
				}
			};
		};

		const betterProvider = createBetterProvider({
			readRepoRuleText,
			onCompleted(record) {
				pi.appendEntry("better", {
					prompt: record.original,
					improved: record.improved,
					reply: record.reply,
					brief: record.kind === "brief" || undefined,
					usage: record.usage,
					verification: record.verification,
					fabricProvider: record.action,
				});
			},
			async runHelper(request) {
				if (!existsSync(request.cwd)) {
					throw new Error(`Directory does not exist: ${request.cwd}`);
				}
				const extCtx = request.extensionContext as ExtensionContext | undefined;
				const sessionFile = extCtx?.sessionManager?.getSessionFile?.();
				const fork = sessionFile !== undefined && existsSync(sessionFile) ? sessionFile : undefined;
				if (request.kind === "prompt" && !request.text && !fork) {
					throw new Error("better.deepen needs a prompt when there is no saved session to fork.");
				}
				const rawBetter = (pi.getSettings() as { better?: unknown }).better;
				const { modelArgs, hasOverride } = resolveProviderModelArgs(rawBetter, request.model, request.thinking, extCtx);
				const task = request.kind === "brief" ? buildBriefTask(briefCheck(), request.text) : buildHelperTask(helper(), request.text);
				const signal = AbortSignal.any([request.signal, providerRuns.signal]);
				const projectDirs = [request.cwd, safeRealpath(request.cwd)];
				const mode: HelperProgressMode = request.kind === "brief" ? "better-brief" : "better";
				const onEvent = createProviderEventReporter(request.onProgress, mode, projectDirs);
				const { reply, usage } = await askHelper(request.cwd, fork, modelArgs, task, signal, onEvent);
				return {
					reply,
					usage,
					forked: Boolean(fork),
					customModelOrThinking: hasCustomModelOrThinking(rawBetter) || hasOverride,
				};
			},
		});

		const actionPolicyHook = createBetterActionPolicyHook({
			getSettings: () => (pi.getSettings() as { better?: unknown }).better,
			getDefaultCwd: () => sessionCwd,
		});

		type ActionPolicyState = "unclaimed" | "registered" | "declined";
		let actionPolicyState: ActionPolicyState = "unclaimed";
		let actionPolicyError: string | undefined;
		let actionPolicyUiNotified = false;
		let actionPolicyEntryLogged = false;

		const warnIfActionPolicyInactive = (ctx: ExtensionContext | undefined) => {
			if (fabricShutDown || actionPolicyState === "registered") return;
			const rawBetter = (pi.getSettings() as { better?: unknown }).better;
			if (!shouldGateActorBriefs(rawBetter)) return;
			const message =
				actionPolicyState === "declined"
					? `pi-better: better.gateActorBriefs is enabled, but Pi Fabric declined action-policy registration (${actionPolicyError ?? "registration declined"}). Enable approvals.policyHooks in ~/.pi/agent/fabric.json to activate the gate.`
					: "pi-better: better.gateActorBriefs is enabled, but Pi Fabric did not claim action-policy registration. Ensure pi-fabric is loaded with approvals.policyHooks enabled.";
			if (ctx?.hasUI && !actionPolicyUiNotified) {
				actionPolicyUiNotified = true;
				ctx.ui.notify(message, "warning");
			}
			if (!actionPolicyEntryLogged) {
				actionPolicyEntryLogged = true;
				pi.appendEntry("better", {
					actionPolicyStatus: actionPolicyState,
					...(actionPolicyError ? { actionPolicyError } : {}),
					warning: message,
				});
			}
		};

		const registerActionPolicy = () => {
			if (fabricShutDown || !events?.emit) return;
			events.emit(FABRIC_ACTION_POLICY_REGISTER_EVENT, {
				version: 1,
				name: BETTER_ACTION_POLICY_NAME,
				hook: actionPolicyHook,
				respond: (result: { ok: true; unregister: () => void } | { ok: false; error: string }) => {
					if (result?.ok && typeof result.unregister === "function") {
						if (fabricShutDown) {
							result.unregister();
							return;
						}
						unregisterActionPolicy = result.unregister;
						actionPolicyState = "registered";
						actionPolicyError = undefined;
						actionPolicyUiNotified = false;
						actionPolicyEntryLogged = false;
						return;
					}
					if (result && result.ok === false) {
						actionPolicyState = "declined";
						actionPolicyError =
							typeof result.error === "string" && result.error.trim()
								? result.error.trim()
								: "registration declined";
						warnIfActionPolicyInactive(lastSessionCtx);
					}
				},
			});
		};

		const registerBetterProvider = () => {
			if (fabricShutDown || !events?.emit) return;
			events.emit(FABRIC_PROVIDER_REGISTER_EVENT, {
				version: 1,
				provider: betterProvider,
				overwrite: true,
			});
		};

		registerBetterProvider();
		registerActionPolicy();

		const maybeUnsub = events?.on?.(FABRIC_PROVIDER_DISCOVER_EVENT, (payload) => {
			if (fabricShutDown) return;
			const discovery = payload as Partial<FabricProviderDiscovery> | null | undefined;
			if (discovery?.version === 1 && typeof discovery.register === "function") {
				discovery.register(betterProvider, { overwrite: true });
			}
			registerActionPolicy();
		});
		if (typeof maybeUnsub === "function") unsubscribeDiscover = maybeUnsub;

		pi.on("session_start", (_event, ctx) => {
			lastSessionCtx = ctx;
			if (ctx?.cwd) sessionCwd = ctx.cwd;
			if (!unregisterActionPolicy) registerActionPolicy();
			warnIfActionPolicyInactive(ctx);
		});

		// Check `/better`-prefixed briefs before launch for:
		// 1) Pi Fabric `fabric_exec` / `codemode` payloads (`payloads.<key>: "/better ..."`) and inline actor / nested `hc run` briefs,
		// 2) direct `bash` `hc run` commands whose quoted task argument starts with `/better `.
		pi.on("tool_call", async (event, ctx) => {
			if (ctx?.cwd) sessionCwd = ctx.cwd;
			if (boomerangGuarding) return helperToolBlock(event.toolName, pi.getActiveTools(), event.input);
			const input = event.input as Record<string, unknown>;

			if (event.toolName === "fabric_exec" || event.toolName === "codemode") {
				const parsed = parseFabricPayloads(input.payloads);
				if (parsed) {
					const keys = Object.keys(parsed.map).filter((key) => typeof parsed.map[key] === "string" && BRIEF_MARK.test(parsed.map[key]));
					for (const key of keys) {
						const brief = parsed.map[key].replace(BRIEF_MARK, "").trim();
						parsed.map[key] = await checkDelegatedBrief(ctx, brief, ctx.cwd, { payloadKey: key });
					}
					if (keys.length > 0 && parsed.asJsonString) input.payloads = JSON.stringify(parsed.map);
				}
				if (typeof input.code === "string") {
					const inlineMatches = extractFabricInlineBriefs(input.code);
					if (inlineMatches.length > 0) {
						const checkedBriefs: string[] = [];
						for (const match of inlineMatches) {
							const cwd = localBriefCwd(ctx.cwd, match.cwd);
							checkedBriefs.push(await checkDelegatedBrief(ctx, match.brief, cwd, { inlineCode: true, kind: match.kind }));
						}
						input.code = replaceFabricInlineBriefs(input.code, inlineMatches, checkedBriefs);
					}
				}
				return;
			}

			if (event.toolName === "bash" && typeof input.command === "string") {
				const hit = extractHcRunBrief(input.command);
				if (!hit) return;
				const cwd = hit.remote ? ctx.cwd : localBriefCwd(ctx.cwd, hit.cwd);
				const checked = await checkDelegatedBrief(ctx, hit.brief, cwd, { herdrRun: true, ...(hit.remote ? { remote: true } : {}) });
				input.command = replaceHcRunBrief(input.command, hit, checked);
			}
		});
	}

	pi.on("session_shutdown", (_event, ctx) => {
		fabricShutDown = true;
		lastSessionCtx = undefined;
		briefRuns.abort(SHUTDOWN);
		providerRuns.abort(SHUTDOWN);
		if (!isHelperProcess) {
			const events = (pi as { events?: { emit?: (channel: string, data: unknown) => void } }).events;
			events?.emit?.(FABRIC_PROVIDER_WITHDRAW_EVENT, { name: BETTER_PROVIDER_NAME });
			unsubscribeDiscover?.();
			unsubscribeDiscover = undefined;
			unregisterActionPolicy?.();
			unregisterActionPolicy = undefined;
		}
		if (!helperRun) return;
		// After this the old ctx is stale, so the cancelled run must not touch it (see the SHUTDOWN checks).
		helperRun.abort(SHUTDOWN);
		ctx.ui.setWidget(WIDGET, undefined);
	});

	const runBackgroundHelper = async (command: "better" | "better-brief", args: string, ctx: ExtensionContext): Promise<void> => {
		const rawPrompt = args.trim();
		const expandedTemplate = resolvePromptTemplate(rawPrompt);
		const prompt = expandedTemplate ? expandedTemplate.expanded : rawPrompt;
		const sessionFile = ctx.sessionManager.getSessionFile();
		const fork = sessionFile !== undefined && existsSync(sessionFile) ? sessionFile : undefined;
		if (command === "better-brief" && !prompt) {
			ctx.ui.notify("/better-brief needs a brief to check: /better-brief <brief>", "error");
			return;
		}
		if (!prompt && !fork) {
			ctx.ui.notify("/better has no task to deepen yet; give it a prompt: /better <prompt>", "error");
			return;
		}
		if (helperRun) {
			const key = ctx.mode === "tui" && getKeybindings().getKeys("app.interrupt")[0];
			ctx.ui.notify(`/better is already running; ${key || "/better-cancel"} stops it.`, "error");
			return;
		}
		let modelArgs: string[];
		try {
			const chatModel = ctx.model && `${ctx.model.provider}/${ctx.model.id}`;
			modelArgs = helperModelArgs((pi.getSettings() as { better?: unknown }).better, chatModel, ctx.thinkingLevel);
		} catch (error) {
			return failed(ctx, command, error);
		}
		// The helper reports the project by its real path (/private/tmp on macOS for /tmp). Resolved before the run
		// is registered, so a deleted working folder fails here instead of leaving /better stuck "already running".
		const projectDirs = [ctx.cwd, realpathSync(ctx.cwd)];
		const run = new AbortController();
		helperRun = run;
		let widget: HelperProgress | undefined;
		let stopListening: (() => void) | undefined;
		if (ctx.mode === "tui") {
			const startedAt = Date.now();
			// Pi's two screens, which both track focus; the TUI interface widgets get doesn't expose it.
			let tui: TuiMainScreen | TuiAltScreen | undefined;
			ctx.ui.setWidget(WIDGET, (ui, theme) => {
				tui = ui as TuiMainScreen | TuiAltScreen;
				return (widget = new HelperProgress(ui, theme, projectDirs, startedAt, command));
			});
			// The first Esc Pi's input box passes on cancels /better; after that, Esc is Pi's again (stopping the agent,
			// clearing a "!" line, and so on).
			let swapped = false;
			stopListening = ctx.ui.onTerminalInput((data): undefined => {
				// Kitty terminals also report Esc's release, which Pi drops before the editor. A release, or a second Esc
				// in the same chunk, arrives before the microtask restore below, so it must not swap again.
				if (swapped || run.signal.aborted || isKeyRelease(data) || !getKeybindings().matches(data, "app.interrupt")) return;
				const editor = tui?.getFocusedComponent() as { onEscape?: () => void } | null | undefined;
				// Pi's editors have actionHandlers; a picker or dialog in focus keeps its own Esc.
				if (!editor || !("actionHandlers" in editor)) return;
				// The key still reaches the editor, which keeps Esc for itself when autocomplete or a vim mode needs it.
				// Only the Esc it passes on to Pi goes to /better, and only for this key press.
				swapped = true;
				const piEscape = editor.onEscape;
				const restore = () => {
					if (swapped) editor.onEscape = piEscape;
					swapped = false;
				};
				// Restoring right away lets a second Esc in the same chunk reach Pi.
				editor.onEscape = () => {
					restore();
					run.abort();
				};
				queueMicrotask(restore);
			});
		}
		const task = command === "better-brief" ? buildBriefTask(briefCheck(), prompt) : buildHelperTask(helper(), prompt);
		const customModelOrThinking = hasCustomModelOrThinking((pi.getSettings() as { better?: unknown }).better);
		const finished = (async () => {
			try {
				const { reply, usage } = await askHelper(ctx.cwd, fork, modelArgs, task, run.signal, (event) => widget?.apply(event));
				let improved: string;
				try {
					improved = parseMarkedPrompt(reply);
				} catch (error) {
					// Keep the reply, so the user can see what the helper said instead of the marked prompt.
					pi.appendEntry("better", { prompt, reply, usage, brief: command === "better-brief" || undefined });
					const file = join(tmpdir(), `pi-better-reply-${Date.now()}.md`);
					writeFileSync(file, reply);
					throw new Error(`${(error as Error).message} The helper's whole reply is in ${file}`);
				}
				const verification = verifyRewrite({
					original: prompt,
					rewritten: improved,
					cwd: ctx.cwd,
					kind: command === "better-brief" ? "brief" : "prompt",
					repoRuleText: readRepoRuleText(ctx.cwd),
				});
				const cacheWarning = formatCacheWarning(usage, { forked: Boolean(fork), customModelOrThinking });
				pi.appendEntry("better", { prompt, improved, reply, usage, verification, brief: command === "better-brief" || undefined });
				handOver(pi, ctx, improved, reply);
				notifyVerification(ctx, verification.warnings, cacheWarning);
			} catch (error) {
				if (run.signal.reason === SHUTDOWN) return;
				if (error instanceof Cancelled) ctx.ui.notify(`/${command} cancelled; nothing was sent`, "info");
				else failed(ctx, command, error);
			} finally {
				helperRun = undefined;
				stopListening?.();
				if (run.signal.reason !== SHUTDOWN) ctx.ui.setWidget(WIDGET, undefined);
			}
		})();
		// Print and JSON mode exit once the command returns, so only the TUI and RPC run in the background.
		if (!ctx.hasUI) await finished;
	};

	const promptCompletions = (prefix: string) =>
		templateCompletions(pi, prefix, { value: "", label: "<prompt | /template>", description: "Prompt or /template to deepen. Leave out for the current task." });
	const briefCompletions = (prefix: string) =>
		templateCompletions(pi, prefix, { value: "", label: "<brief | /template>", description: "Brief for a Fabric actor or Herdr spawn, or /template, to verify against the repo." });

	if (!isHelperProcess) {
		// Opt-in auto-trigger for prompt templates carrying `better: boomerang | background | true | brief` in frontmatter.
		pi.on("input", async (event, ctx) => {
			if (event.source === "extension") return { action: "continue" };
			const tpl = resolvePromptTemplate(event.text);
			if (!tpl?.betterMode) return { action: "continue" };
			if (tpl.betterMode === "better-boomerang") {
				if (ctx.hasUI) {
					// Defer one macrotask so AgentSession decrements _promptPreflightCount before navigateTree runs.
					setTimeout(() => pi.sendUserMessage(`/better-boomerang ${tpl.expanded}`, { expandPromptTemplates: true }), 0);
				} else {
					await runBackgroundHelper("better", tpl.expanded, ctx);
				}
				return { action: "handled" };
			}
			await runBackgroundHelper(tpl.betterMode, tpl.expanded, ctx);
			return { action: "handled" };
		});
	}

	pi.registerCommand("better", {
		description: "Deepen a prompt or /template (or the current task) with a read-only helper in the background, then put the improved prompt in your input box",
		getArgumentCompletions: promptCompletions,
		handler: (args, ctx) => runBackgroundHelper("better", args, ctx),
	});

	pi.registerCommand("better-brief", {
		description: "Verify a Fabric actor or Herdr spawn brief (or /template) against the repo in the background (brief.md) and put the checked brief in your input box",
		getArgumentCompletions: briefCompletions,
		handler: (args, ctx) => runBackgroundHelper("better-brief", args, ctx),
	});

	pi.registerCommand("better-cancel", {
		description: "Stop the /better helper that's running",
		handler: async (_args, ctx) => {
			if (!helperRun) {
				ctx.ui.notify("No /better is running.", "info");
				return;
			}
			helperRun.abort();
		},
	});

	pi.registerCommand("better-boomerang", {
		description: "Deepen a prompt or /template (or the current task) in this chat, then jump back and put the improved prompt in your input box",
		getArgumentCompletions: promptCompletions,
		handler: async (args, ctx) => {
			const rawPrompt = args.trim();
			const expandedTemplate = resolvePromptTemplate(rawPrompt);
			const prompt = expandedTemplate ? expandedTemplate.expanded : rawPrompt;
			if (!prompt && ctx.sessionManager.getBranch().length === 0) {
				ctx.ui.notify("/better-boomerang has no task to deepen yet; give it a prompt: /better-boomerang <prompt>", "error");
				return;
			}
			if (boomerangRunning) {
				ctx.ui.notify("/better-boomerang is already running; wait for it to finish.", "error");
				return;
			}
			boomerangRunning = true;
			try {
				await ctx.waitForIdle();
				// navigateTree to a user or custom message moves to its parent and refills the input box with its text,
				// so the branch point must be another kind of entry; add an invisible one when the leaf isn't.
				const leaf = ctx.sessionManager.getLeafEntry();
				if (!leaf || (leaf.type === "message" && leaf.message.role === "user") || leaf.type === "custom_message") {
					pi.appendEntry("better-boomerang-start", { prompt });
				}
				const branchPoint = ctx.sessionManager.getLeafId()!;

				// Arm the read-only guard only after any prior in-flight turn finishes.
				boomerangGuarding = true;
				// triggerTurn starts the turn right away, so waitForIdle waits for it.
				pi.sendMessage({ customType: "better-boomerang", content: buildHelperTask(helper(), prompt), display: false }, { triggerTurn: true });
				await ctx.waitForIdle();
				boomerangGuarding = false;

				const branch = ctx.sessionManager.getBranch();
				const start = branch.findIndex((entry) => entry.id === branchPoint);
				if (start < 0) return failed(ctx, "better-boomerang", new Error("the rewrite's branch point is gone from the session"));
				let improved: string;
				try {
					improved = parseMarkedPrompt(lastAssistantText(branch.slice(start + 1)));
				} catch (error) {
					// The rewrite stays on the branch so the user can see what went wrong.
					return failed(ctx, "better-boomerang", error);
				}

				const usage = lastAssistantUsage(branch.slice(start + 1));
				const verification = verifyRewrite({
					original: prompt,
					rewritten: improved,
					cwd: ctx.cwd,
					kind: "prompt",
					repoRuleText: readRepoRuleText(ctx.cwd),
				});

				// The rewrite leaves the active context and stays reachable in /tree.
				const navigated = await ctx.navigateTree(branchPoint, { summarize: false });
				if (navigated.cancelled) {
					return failed(ctx, "better-boomerang", new Error("another extension cancelled the jump back to where the rewrite started"));
				}
				pi.appendEntry("better", { prompt, inline: true, improved, usage, verification });
				// navigateTree keeps the same session, so this ctx and pi stay valid.
				handOver(pi, ctx, improved);
				notifyVerification(ctx, verification.warnings);
			} finally {
				boomerangGuarding = false;
				boomerangRunning = false;
			}
		},
	});
}

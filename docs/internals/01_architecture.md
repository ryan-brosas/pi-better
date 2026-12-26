# Architecture

Use canonical terms from [GLOSSARY.md](../../GLOSSARY.md). Hard-to-reverse trade-offs live in [0001](../adr/0001-full-tool-list-and-prompt-cache-prefix.md), [0002](../adr/0002-helper-only-fabric-host-policy.md), and [0003](../adr/0003-zero-runtime-dependencies-in-core-modules.md).

## Fork posture

`origin` (`ryan-brosas/pi-better`) tracks `upstream` (`nicobailon/pi-better`). Fork changes live on feature branches off `main`. `.npmrc` (`save-exact=true`), tracked `package-lock.json`, `.github/workflows/ci.yml`, and `.githooks/pre-commit` keep local and CI checks aligned.

## Ownership boundaries

- **`index.ts`.** Thin Pi extension shell. It owns slash-command registration, the TUI `HelperProgress` widget, Esc interception and restore, `tool_call` and `input` hooks, `helper` `host policy` emission, Pi Fabric provider and action-policy registration lifecycle (`register`, `discover`, `withdraw`, `session_shutdown`), and the `askHelper` process runner. `askHelper` strips `HC_TERMINAL_ID` and `HERDR_PANE_ID` so Reflex Permission Guard (`reflex-gate.ts`) and Herdr pane status stay isolated from disposable helpers. Keep extension wiring here; policy and validation live in `guard.ts`, rewrite checks live in `verify-rewrite.ts`, and Fabric provider logic lives in `fabric-provider.ts`.
- **`guard.ts`.** Single source of truth for read-only tool allowlists, `FabricHostPolicyV1` generation and cap inspection (`inspectHelperFabricHostPolicy`), ParseGap-hardened shell validation (`shellWriteBlock`, `shellMutatingCommand`, read-only `git remote`), and defense-in-depth `fabricExecWriteBlock` with lexical-scope binding tracking. Covers Pi core, Pi Fabric providers and `tools.call`, MCP servers, Herdr Core (`hc` and `herdr-app`), Reflex (`reflex`), `ovnfs`, `supercomputer`, and shell write checks. Allowlist changes belong here, not in command handlers or prompt text.
- **`verify-rewrite.ts`.** Pure post-rewrite verification for existing paths, negation preservation, done-check detection, brief bloat, and repo rule deduplication. It also exposes `extractTokenUsage` and cache-miss warnings. Keep it pure so unit tests and evals exercise the same checks.
- **`contract-audit.ts`.** Pure zero-dependency delegation-contract auditor (`auditDelegationRequest`, `inferFabricVerifyCommand`) covering all 10 Pi Fabric `agents.*` dispatch actions partitioned by action class (`one_shot`, `handoff`, `persona`, `job`, `message`). Checks prose-vs-args authority drift, `verify` inferability and `protectTests` oracle-tamper traps, dirty-parent vs `HEAD` `worktree: true` paths, explicit `cwd`, `autoCommit`/`autoMerge`, and `schema` conflicts without mutating arguments (ADR 0003).
- **`fabric-provider.ts`.** Pure zero-dependency Pi Fabric capability provider (`better.verify`, `better.audit_request`, `better.check_brief`, `better.deepen`) with truthful `outputSchema`, `effect`, and `annotations`, reply section parser (`parseHelperReply`), participant and activity streaming bridge, and opt-in zero-LLM action-aware `pi-fabric:action-policy:register:v1` `brief` gate (`better.gateActorBriefs: true`). Uses structural protocol types with zero imports from `pi-fabric` (ADR 0003).
- **`skills/better-delegation/SKILL.md`.** On-demand Pi skill (registered via `pi.skills` in `package.json`) documenting canonical `better.*` names and delegation-audit workflow without mutating the `helper` prompt-cache prefix (ADR 0001).
- **`better.ts`.** `helper task` builders (`buildHelperTask`, `buildBriefTask`), `<improved-prompt>` extraction (`parseMarkedPrompt`), mode-aware `replyProgress`, `prompt template` expansion, and inline Fabric and Herdr `brief` extractors (`extractFabricInlineBriefs`, `replaceFabricInlineBriefs`, `extractHcRunBrief`, `replaceHcRunBrief`). It also compatibility re-exports from `guard.ts` and `verify-rewrite.ts`; new callers import guards from `guard.ts`.
- **`helper.md` and `brief.md`.** Model-facing instructions for deepening prompts and verifying delegated briefs cold. They are runtime inputs, not comments, and changes follow the eval gate.
- **`evals/run.ts`.** Deterministic eval suite importing the live prompts and guards. It fails on prompt and guard regressions without network access.

### Module rules

- `index.ts` wires commands, hooks, and TUI state; it does not duplicate read-only predicates.
- `guard.ts` owns allowlists, policy generation, and validators; every other module consumes or re-exports it.
- `verify-rewrite.ts` stays side-effect free and returns verification findings and token usage data.
- `contract-audit.ts` and `fabric-provider.ts` stay free of external runtime dependencies (ADR 0003); `contract-audit.ts` owns action-class structural auditing and never mutates dispatch arguments.
- `better.ts` owns model-facing builders and inline brief extractors; compatibility re-exports must not become a second source of guard logic.
- Read prompts and tests from their source files rather than copying prompt text into implementation code.

## Prompt-cache prefix invariant

Providers cache a request's opening in order: tools, then system prompt, then messages. The helper keeps the chat's full tool list and system prompt so its opening request matches the chat and reads from the cache.

- Never pass `--tools`, `--no-skills`, or extra system prompt flags to the helper `pi` process. `askHelper` passes only `--mode json -p`, session fork flags when a session file exists, and model and thinking flags.
- `helperModelArgs` defaults to the chat's model and thinking level. `better.model` and `better.thinking` settings can pin either one, at the cost of the cache.
- `pi-fabric:host-policy:v1` is safe because Fabric enforces it in `ActionRegistry` without altering the `before_agent_start` system prompt text. The policy seals dispatch and blocks native executors while the opening prompt stays byte-identical to the chat's.
- Delegated brief hooks must not inject instructions into the system prompt. They rewrite payloads, tool arguments, and commands in place; instructions for agents belong in `AGENTS.md` or a skill.
- The helper process runs with `PI_BETTER_HELPER=1`, so its extension instance installs only the helper `host policy` and `tool_call guard`. It never registers the `better` Fabric provider or the `pi-better` action-policy hook, preventing recursive helper launches. `askHelper` strips `HC_TERMINAL_ID` and `HERDR_PANE_ID`, so Reflex Permission Guard and Herdr pane status do not attach to the helper.
- Forked session copies live in a temporary directory and are removed on completion, cancel, or shutdown; they must never appear in `/resume`.

## Defense-in-depth read-only boundary

1. **Pi Fabric host policy (helper subprocess only).** `pi-fabric:host-policy:v1`, built by `buildHelperFabricHostPolicy` in `guard.ts` and emitted by `index.ts` only when `PI_BETTER_HELPER=1`, seals dispatch and blocks native executors inside the short-lived helper subprocess. Never emit this event in the main session (including `/better-boomerang`), because Pi Fabric seals host policy permanently on first call.
2. **Pi `tool_call` interception.** `helperToolBlock`, `fabricExecWriteBlock`, and `shellWriteBlock` reject mutating tools and commands before execution. This path also guards `/better-boomerang`, `codemode`, and hosts without `pi-fabric`.

Both layers read the same allowlists from `guard.ts`. A new read-only provider, shell pattern, or `fabric_exec` call shape needs an allowlist update and tests for both layers.

- Layer 1 enforces policy at Fabric dispatch, sealing mutating actions and blocking native executors even if a tool call bypasses Pi interception.
- Layer 2 returns a block reason during `tool_call` before any tool executes; keep both layers enabled.
- `fabricExecWriteBlock` inspects tokenized JavaScript for provider calls, blocks dynamic refs, and validates shell strings and payloads.
- `shellMutatingCommand` and `shellWriteBlock` validate shell segments, nested `-c` commands, `hc`, `herdr-app`, `reflex`, `ovnfs`, and `supercomputer` before allowing execution. Read-only `reflex` inspection allows `gate`, `permissions`, `feed --peek`, `feed --all`, `feed show`, `lane ls`, `machine ls`, and `profile ls`. It blocks `post`, bare pop-on-read `feed`, `lane new`, `move`, and other mutations.
- `/better-boomerang` arms the `tool_call` guard only after the prior turn is idle and clears it in `finally`.
- Delegated brief hooks rewrite Fabric `actor` briefs, `fabric_exec` payloads, inline `task`, `prompt`, and `message` strings, and `hc run` `herdr spawn` briefs in place without touching the system prompt.
- Both Layer 1 (`host policy`) and Layer 2 (`tool_call guard`) allow pure read-only `better.verify` and `better.audit_request`, and block helper-spawning `better.check_brief` and `better.deepen`.

## Verification map

| Invariant | Enforcing test |
| --- | --- |
| Prompt-cache prefix: helper flags, model and thinking defaults, full tool list, and no system prompt mutation | `guard.test.ts`, `better.test.ts`, `progress.test.ts` |
| Read-only allowlists, `FabricHostPolicyV1` generation, shell validation, Reflex isolation and read-only guards, and `fabric_exec` write blocking | `guard.test.ts`, `better.test.ts`, `brief-hooks.test.ts` |
| Post-rewrite checks: existing paths, negation preservation, done checks, brief bloat, rule deduplication, and `extractTokenUsage` cache-miss warnings | `verify-rewrite.test.ts`, `evals/run.ts` |
| Prompt and brief builders, `<improved-prompt>` extraction, mode-aware `replyProgress`, template expansion, and inline brief extractors | `better.test.ts`, `progress.test.ts` |
| Delegated brief hooks, `askHelper` Reflex and Herdr environment isolation, and `/better-boomerang` guard lifecycle | `brief-hooks.test.ts`, `guard.test.ts` |
| Delegation-contract auditor across all 10 `agents.*` actions (authority drift, `worktree` HEAD paths, `verify`/`protectTests`, `cwd`, `autoCommit`/`autoMerge`, `schema`) | `contract-audit.test.ts`, `fabric-provider.test.ts`, `evals/run.ts` |
| Pi Fabric `better.*` provider schemas, metadata, participants, action-policy brief gate + registration warning, and `PI_BETTER_HELPER=1` recursion lock | `fabric-provider.test.ts`, `guard.test.ts`, `brief-hooks.test.ts` |
| Model-facing prompts, guard precision, and delegation failure-mode evals | `evals/run.ts` |

### Test scope

- Standalone pure-module tests: `node --test better.test.ts guard.test.ts verify-rewrite.test.ts contract-audit.test.ts fabric-provider.test.ts`.
- Host-dependent checks: `progress.test.ts`, `brief-hooks.test.ts`, and `npm run typecheck` need `@earendil-works/pi-coding-agent` and `@earendil-works/pi-tui` installed on the host.
- Run `npm run eval` before changing `helper.md`, `brief.md`, or `guard.ts`.

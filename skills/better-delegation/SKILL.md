---
name: better-delegation
description: "Use before delegating to Pi Fabric actors (`agents.spawn`, `agents.run`, `agents.handoff`, `agents.create`, `agents.setInstructions`, `agents.enqueue`, `agents.schedule`, `agents.steer`, `agents.ask`, `agents.tell`) to audit or sharpen briefs with `better.audit_request`, `better.check_brief`, `better.verify`, and `better.deepen`."
---

# Better Delegation for Pi Fabric

Use the exact `better.*` provider actions below inside `fabric_exec` or `codemode` programs before dispatching an actor. Do not call `better.check` (Fabric's repair heuristic maps `check` to `verify`, not `check_brief`).

## Canonical Actions

- `better.audit_request({ action, args, cwd?, checkGitHead?, defaultVerifyCommand? })`: zero-LLM deterministic preflight for any of the 10 `agents.*` dispatch actions. Checks missing repo paths, unchecked `/better ` prefixes, invalid explicit `cwd`, missing done checks, `worktree: true` files absent from `HEAD`, `readOnly`/`writableRoots`/`shell` contradictions, `verify.protectTests` oracle-tamper conflicts, `autoCommit`/`autoMerge` prose conflicts, and `schema` narrative conflicts. Returns `{ ok, action, actionClass, effectiveCwd, briefField?, findings, verification?, suggestedPatch? }`.
- `better.check_brief({ brief, cwd?, model?, thinking?, failOnWarnings?, request? })`: launches the read-only helper to verify paths, symbols, commands, and done checks against the repo and return a sharper brief. Pass optional `request: { action?, args?, checkGitHead?, defaultVerifyCommand? }` to also run `better.audit_request` on the rewritten brief and receive `contractAudit` plus advisory `suggestedPatch` (never mutates caller arguments automatically).
- `better.verify({ original, rewritten, kind, cwd? })`: zero-LLM static verifier for prompt or brief rewrites (missing paths, dropped negative constraints, missing done check, brief bloat, copied repo rules).
- `better.deepen({ prompt?, cwd?, model?, thinking? })`: launches the read-only helper to deepen a prompt or the current task.

## Workflow

1. For already-drafted actor calls, run `better.audit_request({ action, args })` first:
   ```ts
   const audit = await better.audit_request({ action: "agents.spawn", args });
   if (!audit.ok) {
     // Inspect audit.findings and optionally apply audit.suggestedPatch explicitly.
   }
   ```
2. For rough briefs that need codebase grounding, call `better.check_brief({ brief, request: { action: "agents.spawn", args } })`, inspect `result.improved`, `result.verification.warnings`, and `result.contractAudit.findings`, then merge any wanted fields from `result.suggestedPatch` into your dispatch args explicitly.
3. Match structural arguments to the action class:
   - `agents.spawn` / `agents.run` (one-shot): include a runnable verification command in the brief or pass `verify` (`string`, `{ command }`, or `true`/`{}` in a repo with an inferable command). When editing existing tests with `verify`, set `verify.protectTests: false` or run test verification outside the coding pipeline.
   - `agents.handoff`: stays in the shared workspace; never pass `worktree: true`.
   - `agents.create` / `agents.setInstructions` (persistent persona): does not require a one-shot done check.
   - `agents.enqueue` / `agents.schedule` (durable job): requires a done check unless the job kind is `"actor_turn"` (`kind: "actor_turn"` or inferred from `actorId` on `enqueue`; `jobKind: "actor_turn"` on `schedule`).
   - `agents.steer` / `agents.ask` / `agents.tell` (actor message): checked only for `/better ` markers and missing repo paths.

## Optional Automatic Gate

Automatic dispatch-time gating requires a double opt-in:
1. `"better": { "gateActorBriefs": true }` in `~/.pi/agent/settings.json`.
2. `approvals.policyHooks` enabled in `~/.pi/agent/fabric.json`.

When both are enabled, `pi-better`'s action-policy hook runs `auditDelegationRequest` at dispatch time and denies only high-confidence `severity: "error"` findings. If `gateActorBriefs` is true while Fabric declines policy-hook registration, `pi-better` emits a warning instead of failing silently.

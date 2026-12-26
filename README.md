# pi-better

Put `/better` in front of a prompt and pi-better rewrites it into the version a top professional would ask for, with facts from your own code and files in it. The new prompt lands in your input box, so you read it before anything runs.

Your agent can use it too when it hands work to another agent. Prefix a `brief` with `/better ` inside Pi Fabric `fabric_exec` or `codemode` `payloads` and inline `task`, `prompt`, or `message` strings for `agents.spawn`, `agents.create`, `agents.enqueue`, or `agents.steer`, and inside Herdr Core `herdr spawn` commands (`hc run`, local PTY, `--on vps`, or `--on lane-*` Reflex lanes). The launched `actor` or `herdr spawn` starts with a brief checked against your repo first. You can also run `/better-brief <brief>` directly.

https://github.com/user-attachments/assets/3479699e-8ee3-4fd9-b850-d496f80f5a63

It's built on the "Depth" prompt from Felix Rieseberg's [How to be more ambitious: A tutorial for humans with models](https://felixrieseberg.com/how-to-be-more-ambitious-a-tutorial-for-humans-with-models/#depth). In his words:

```text
I want a deeper version of this task, not a bigger one. Before rewriting it: (1) say what a top
professional in this field would do here that I'm not asking for; (2) name the rawest material they
would start from instead of what has already been digested for me; (3) name the specific methods
and tools they would use; (4) say what, other than you or me, would show the result is right. Then
rewrite my prompt to ask for exactly that.
```

pi-better sends this prompt with two changes: it opens with "First, without asking me anything, find and read the code, files, docs and logs this touches, so your answers rest on them.", and "this task" becomes "this task/plan request". It adds instructions to keep searches quick and never to start the work itself ([helper.md](helper.md)).

## Why this exists

Ask a model to "make this better" and it usually changes its vocabulary, not its methods. It works from whatever summary is already in the chat, does a bigger version of the same task, and then judges its own result. Felix's four questions fix each of those: what a professional would do that you didn't ask for, the raw material instead of the digest, the actual methods and tools, and a check that doesn't come from you or the model.

The prompt only works as well as the answers to those questions, and good answers need the real material. pi-better runs the prompt with a read-only helper that opens your code, files and logs and runs searches before it answers, so the rewrite names the files, commands and checks that exist in your project. The helper works in the background while you keep chatting, and the result goes into your input box, so you decide what gets sent.

## Example

A real run on this repo, pi-better itself. You type:

```text
/better make the error messages clearer
```

44 seconds later the helper had read `index.ts`, `better.ts`, the tests and the README, and wrote this prompt for your input box:

```text
Make pi-better's error messages tell me what happened, the likely cause, and what to do next. Base
that on the text each failure really produces, not on how the template strings in the code read.

Start with the raw material. List every path in `index.ts` and `better.ts` that shows an error: the
usage notices (index.ts:171, 175, 215, 226, 230), the `askHelper` failures (spawn failure at :95,
the 20-minute timeout at :98, non-zero exit with the last 3 stderr lines at :99, model error from
`message_end` at :100), `parseMarkedPrompt`'s missing-block and empty-block errors (better.ts:25,
27), and the boomerang "another extension cancelled" error (:260). They all go through `failed()` at
:128. Then cause each one for real with the installed `pi`, and copy down the exact text I'd see:
- `--model` set to a model that doesn't exist
- a PATH with no `pi` on it
- `kill -9` on the helper child, so the exit code is `null`
- a helper that exits non-zero with empty stderr
- an auth or rate-limit failure, if you can trigger one safely
- a reply with no `<improved-prompt>` block
- a timeout shortened for the test, then put back

Before you change anything, show me a table: trigger → current message → what I should do next.

Then fix what the table shows. I already know about these:
- "exited with code null:" when the child is killed by a signal
- a message ending in a bare colon when stderr is empty
- `/better` throwing away the helper's reply when the block is missing. `appendEntry` only runs on
  success, so "run /better again" leaves me no way to see what went wrong. Keep the reply somewhere
  I can read it (the `/better-boomerang` path already leaves it on the branch), and have the message
  say where it is.

Every message should give the next step as a command or setting. Follow the NN/g error-message
guidelines: say what happened, say how to fix it, no blame, no internal names I'd have to know. Keep
the existing `/<command> failed:` prefix. Don't add recovery or retries; this is about wording and
keeping the evidence.

Proof it's right:
- Run the same real failures again and show me the new text for each, next to the old.
- Update the README Troubleshooting section so every entry matches a real string word for word, and
  add entries for the paths it doesn't cover yet.
- Add black-box `node:test` cases in `better.test.ts` only where behavior changed (for example, the
  parse errors), and check that they fail on the old code.
- `npm test` and `npm run typecheck` pass.
- Last check: someone who has never used pi-better should be able to read each message cold and know
  what to do without opening the README.
```

It listed every error path with its line number, said to cause each failure for real before changing anything, and found three problems nobody had asked about, all fixed since: a killed helper reported "exited with code null", an empty error output left the message ending in a colon, and a reply with no marked prompt was thrown away. It also says what proves the result right: the real failures rerun, the README matching the real messages word for word, and a cold read by someone new.

## Three ways to run the prompt

| | Type Felix's prompt yourself | `/better` | `/better-boomerang` |
|---|---|---|---|
| Where it runs | in this chat | a separate read-only `pi` process with a copy of this chat | in this chat |
| Keep chatting meanwhile | no | yes, and you can run it while the agent is busy, when a normal message would wait in the queue | no, but you can type your next message |
| Watch it work | yes | no; two rows show its step, its latest tools and the time | yes |
| Your context afterwards | holds the four answers, the research and the rewrite | unchanged | rewinds to where it was before you ran it; the rewrite stays in `/tree` |
| Model | this chat's | this chat's, reusing its prompt cache, or one you set | this chat's |
| The improved prompt | in a reply, for you to copy | in your input box | in your input box |
| Your agent can check a delegated brief before launch | no | yes, via `/better-brief` or `/better `-prefixed Fabric and Herdr launches | no |

Use `/better-boomerang` when you want to watch the agent research and write the prompt live, then have the chat rewind as if it never happened.

## Install

```bash
pi install npm:pi-better
```

Then run `/reload` (or restart Pi) and the commands are there. To work on pi-better itself, clone it into `~/.pi/agent/extensions/pi-better` instead; Pi loads extensions from that folder on its own.

`/better`'s helper runs on the chat's model and thinking level, with the chat's tools and system prompt, so its copy of your conversation is read from the provider's prompt cache instead of being processed again. To use a different model or thinking level for it, add either key to `settings.json` (`~/.pi/agent/settings.json` or the project's `.pi/settings.json`); the cache won't carry over then:

```json
"better": { "model": "anthropic/claude-opus-4-5", "thinking": "high", "gateActorBriefs": true }
```

### Pi Fabric `better.*` provider, skill, and optional brief gate

When Pi Fabric is loaded, pi-better registers a typed `better` capability provider automatically (no `fabric.json` edit needed) with four read-only actions callable inside `fabric_exec`, plus an on-demand Pi skill (`skills/better-delegation/SKILL.md`) that adds zero system-prompt bloat:

- `better.verify({ original, rewritten, kind, cwd? })`: pure static check in under 2 ms (zero LLM) for missing repo paths, dropped negative constraints, missing done checks, brief bloat, and copied repo rules.
- `better.audit_request({ action, args, cwd?, checkGitHead?, defaultVerifyCommand? })`: pure zero-LLM delegation-contract preflight for all 10 `agents.*` dispatch actions (`spawn`, `run`, `handoff`, `create`, `setInstructions`, `enqueue`, `schedule`, `steer`, `ask`, `tell`). Checks action-class rules, explicit `cwd`, `worktree: true` paths missing from `HEAD`, `readOnly`/`writableRoots`/`shell` drift, `verify` inferability and `protectTests` oracle-tamper traps, `autoCommit`/`autoMerge`, and `schema` conflicts, returning findings plus an advisory `suggestedPatch`.
- `better.check_brief({ brief, cwd?, model?, thinking?, failOnWarnings?, request? })`: runs the read-only `helper` with `brief.md` on any dynamic or computed `brief` (supports `Promise.all` across parallel `actor` slices) and returns `{ improved, sections, verification, usage, cacheWarning }`. Pass optional `request: { action?, args? }` to also return `contractAudit` and an advisory `suggestedPatch` without mutating caller arguments.
- `better.deepen({ prompt?, cwd?, model?, thinking? })`: runs the read-only `helper` with `helper.md` and returns `{ improved, sections, verification, usage, cacheWarning }`.

Set `"better": { "gateActorBriefs": true }` in `settings.json` alongside `approvals.policyHooks` in `~/.pi/agent/fabric.json` to enable the zero-LLM action-policy gate across all 10 `agents.*` actions. It enforces high-confidence `error` findings per action class (personas on `agents.create`/`setInstructions` and messages on `agents.steer`/`ask`/`tell` do not require one-shot done checks) and warns once on `session_start` if `gateActorBriefs` is true while Pi Fabric declined or did not claim hook registration.

## What you'll see

While `/better` works, two rows above your input box say what the helper is doing and show its latest tools with ✓ or ✗. A six-cell meter fills as it goes: reading your code and files, working through the four questions, then writing your improved prompt. The current cell pulses. Three moments from a real run at 80 columns:

```text
 ▰▱▱▱▱▱  Reading your code and files                        8s · escape cancels
   ✓ read docs/how-it-works.md  ✓ cat package.json better.ts …          5 tools

 ▰▰▰▰▱▱  Picking the methods and tools (3 of 4)         1m 27s · escape cancels
   ✓ grep -m6 "wasAborted=true" …                           15 tools · 1 failed

 ▰▰▰▰▰▰  Writing your improved prompt                   1m 30s · escape cancels
   ✓ grep -m6 "wasAborted=true" …                           15 tools · 1 failed
```

Esc stops the helper, even while the agent is busy. Press Esc again to stop the agent.

When it's done, the improved prompt is in your input box with this notice:

```text
The improved prompt is in your input box. Edit it, then press Enter to send.
```

Anything you'd typed meanwhile stays in the box, below the prompt, and the notice says so. Nothing is sent until you press Enter. `/better`, `/better-boomerang`, and the delegated brief hooks enforce a read-only boundary. The allowed tools are `read`, `grep`, `find`, `ls`, `bash`, `fabric_exec`, `codemode`, `fovea_*`, `contour_review`, and web search/fetch (`powershell` is denied because `guard.ts` only validates POSIX shell commands). Mutating tools, writes, spawns, and mutating shell or Herdr commands are refused. Inside `fabric_exec`, `codemode`, and shell commands, `guard.ts` enforces default-deny read-only allowlists across Pi core, Pi Fabric providers, MCP servers, Herdr (`hc` and `herdr-app`), Reflex (`reflex`), `ovnfs`, and `supercomputer`. It also emits Pi Fabric's one-shot `pi-fabric:host-policy:v1` inside the helper subprocess. Read-only `reflex` inspection allows `gate`, `permissions`, `feed --peek`, `feed --all`, `feed show`, `lane ls`, `machine ls`, and `profile ls`. It blocks `post`, bare pop-on-read `feed`, `lane new`, `move`, and other mutations. The helper strips `HC_TERMINAL_ID` and `HERDR_PANE_ID` so Reflex Permission Guard (`reflex-gate.ts`) never defers or injects feed hints into read-only helpers. After rewriting, pi-better runs lightweight post-rewrite checks for missing cited paths, dropped negative constraints, missing done checks, brief bloat, copied repo rules, and prompt-cache misses. It surfaces any warning without discarding your prompt. `/better` stops after 20 minutes.

## Common tasks

| Want | Do |
|---|---|
| Deepen a prompt | `/better <prompt>` |
| Deepen the task you're working on now, including your feedback so far | `/better` with no prompt |
| Stop the helper | Esc (press it again to stop the agent) |
| Watch the rewrite happen in the chat | `/better-boomerang <prompt>` (or no prompt, for the task in progress) |
| Check a `brief` directly | `/better-brief <brief>` |
| Deepen a Pi prompt template | `/better /<template> [args]` or `/better-boomerang /<template> [args]` |
| Auto-run `/better` whenever a prompt template is invoked | Add `better: boomerang` (or `better: background` / `better: brief`) to its YAML frontmatter |
| Have a delegated brief checked against the repo before it starts, for anything the actor or `herdr spawn` can't see | prefix a Fabric `fabric_exec` or `codemode` payload or inline string, or a `hc run` brief, with `/better` ([how](docs/how-it-works.md#delegated-briefs)), or call `await better.check_brief({ brief })` inside `fabric_exec` |
| Statically lint a `prompt` or `brief` inside `fabric_exec` with zero LLM cost | `await better.verify({ original, rewritten, kind: "brief" })` |
| Audit a Pi Fabric `agents.*` delegation call before dispatch with zero LLM cost | `await better.audit_request({ action: "agents.spawn", args })` |

[How it works](docs/how-it-works.md) covers the helper process, the copy of your chat, print and RPC mode, the prompt cache, every error message and the limitations.

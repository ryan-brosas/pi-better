# How pi-better works

Both commands send the same task: [helper.md](../helper.md) (Felix Rieseberg's "Depth" prompt, opened with an instruction to read the code and files first without asking, plus how to keep searches quick), then the prompt to deepen, then a request to end the reply with the rewritten prompt between `<improved-prompt>` and `</improved-prompt>`. They differ in who answers it.

```text
/better <prompt>                                 /better-boomerang <prompt>
      │                                                │
      ▼                                                ▼
separate `pi -p` process, in the background      this chat answers, as a hidden message
 · copy of this chat as of /better               (you watch it read and write)
 · read-only: tools other than reading are refused     │
 · the chat's model and thinking, 20-minute limit      ▼
      │                                          the chat jumps back to where it was
      ▼                                          before; the rewrite stays in /tree
      └──────────────┬─────────────────────────────────┘
                     ▼
     the prompt in the last <improved-prompt> block goes into your input box,
     above anything you'd typed; nothing is sent until you press Enter
```

## `/better`

**The helper is its own Pi process.** pi-better runs `pi --mode json -p` with the chat's `--model` and `--thinking` level. It loads your usual extensions, skills and settings, and `--fork` brings back the chat's tool list, so it sends the same tools and system prompt as the chat (unless the chat was started with flags that change them; see Limitations). It uses the Pi CLI launch path: the CLI script of the Pi you're running, the Pi binary itself when Pi is a compiled binary, or `pi` from your PATH.

**It reuses the chat's prompt cache.** Providers cache a request's opening (tools, then system prompt, then messages) and match it exactly, so the helper changes nothing before its own task message. Measured on `pi-claude/claude-opus-5-5`, same thinking level, run back to back:

| Input tokens | read from cache | written to cache |
|---|---|---|
| the chat's turn | 21,247 | 16,030 |
| helper with its own tool list and system prompt (before) | 1,651 | 17,135 |
| helper with the chat's (now) | 36,860 | 1,352 |

`"better": { "model": "…", "thinking": "…" }` in `settings.json` pins either one for the helper instead, at the cost of the cache.

**It can only read.** Narrowing the helper's tool list can change the start of its request (for most models Pi puts tool changes into the opening system prompt), so it keeps every tool and pi-better enforces a two-layer read-only boundary instead:
1. Inside the short-lived helper subprocess (`PI_BETTER_HELPER=1`), pi-better emits Pi Fabric's one-shot `pi-fabric:host-policy:v1` request (`deniedTools` plus non-hook read-only `allowedRefs`), sealing Fabric dispatch and disabling native executors without touching the opening system prompt. This policy is never emitted in the main chat session, so `/better-boomerang` remains reversible.
2. At `tool_call`, pi-better blocks any tool outside its read-only allowlist (`read`, `grep`, `find`, `ls`, `bash`, `fabric_exec`, `codemode`, `fovea_*`, `contour_review`, `web_search`, `web_fetch`, `openai_websearch`). `powershell` is denied until a native PowerShell validator exists. Inside `fabric_exec`, `codemode`, and shell commands, `guard.ts` enforces default-deny allowlists across Pi core, Pi Fabric providers (blocking aliasing, destructuring, `eval`/`Function`/`Reflect`, and dynamic refs), `tools.call`, MCP servers, mutating shell commands, redirections, and substitutions, Herdr Core (`hc` and `herdr-app`), Reflex (`reflex`), `ovnfs`, and `supercomputer`. Read-only `reflex` inspection allows `gate`, `permissions`, `feed --peek`, `feed --all`, `feed show`, `lane ls`, `machine ls`, and `profile ls`. It blocks `post`, bare pop-on-read `feed`, `lane new`, `move`, and other mutations.

**It is isolated from Reflex and Herdr terminals.** `askHelper` strips `HC_TERMINAL_ID` and `HERDR_PANE_ID` from the helper's environment. Reflex Permission Guard (`reflex-gate.ts`) and Herdr pane status therefore stay isolated from the parent terminal and never defer or inject feed hints into the read-only helper.

**It gets a copy of your chat, as it was when you ran `/better`.** If the session has been saved (it has once there's a message in it), the helper starts with `--fork` of the session file. The copy goes into a temporary folder that's deleted when the helper finishes, or right away when `/better` is cancelled or you quit Pi, so it never shows up in `/resume` or stays on disk. Messages you send while it works don't reach it. In a new session with nothing saved yet, it starts fresh, so `/better` needs a prompt there.

**It runs in the background.** `/better` returns right away and you keep chatting. The two progress rows come from the helper's JSON event stream. Tool start and end events fill the second row: each tool shows as its first real command or its path, inside the project, under `~`, or as a bare file name, with ✓ or ✗, newest last, oldest dropped when the row is full. The reply's text sets the first row, a six-cell meter and what the helper is doing: "Reading your code and files" until the reply starts a line with "(n)", then what it is working out for that question, like "Picking the methods and tools (3 of 4)", then "Writing your improved prompt" once the `<improved-prompt>` line opens. Each step fills one more cell. Both rows stay the same height and are cut to the terminal's width; when the full wording doesn't fit, a short form shows ("Reading files", "Thinking", "Writing prompt"). The meter's timer pulses the current cell and also repaints the clock.

When the helper exits, pi-better takes the text of its last reply, reads the prompt out of the last `<improved-prompt>` block, saves the whole reply as a `better` session entry that the model never sees, and puts the prompt in your input box.

**It works while the agent is busy.** Pi runs a slash command from an extension as soon as you press Enter, even while the agent is writing a reply, running a tool or compacting; a normal message sent then waits in the queue. So `/better` starts its helper right away, and the improved prompt lands in your input box while the agent keeps working. The copy holds every message saved so far. Pi saves a message when it finishes, so a reply still being written isn't in it, and a tool call still running has no result yet; Pi fills in a "No result provided" result when it sends the copy to the model. In a new session, Pi saves the file as soon as your first message starts the turn, so `/better` with no prompt works during that first turn too.

**One at a time.** A second `/better` while one is running is refused. Esc stops the helper, and so does starting or switching sessions (`/new`, `/resume`, `/reload`); after a session switch, the stopped run doesn't touch the old session.

**The first Esc stops it.** While `/better` runs, the first Esc goes to `/better`, even while the agent is busy, and the next Esc does what it always does in Pi: stops the agent's run or a `!` command, or clears a `!` line. Pi reserves Esc, so an extension can't register it as a shortcut. Instead pi-better watches keys as they come in, and for one Esc it points the input box's app-level Esc handler at `/better`. The input box still gets the key first, so Esc that closes autocomplete, or leaves insert mode in a vim-style editor, does that and nothing else, and a picker or dialog in focus keeps its Esc. Two Esc presses that reach Pi together still split this way: the first stops `/better`, the second the agent.

`/better-cancel` also stops the helper. It's there for RPC mode, which has no Esc key.

## `/better-boomerang`

The agent in this chat answers the same task, as a hidden message that starts a turn. After any prior in-flight turn finishes (`waitForIdle`), pi-better arms the same read-only `tool_call` guard used by `/better` for the duration of the boomerang turn and clears it in `finally`. When the turn ends, pi-better reads the prompt from the reply, jumps the chat back to the entry before the rewrite with Pi's tree navigation (no summary), and puts the prompt in your input box. The rewrite turn leaves the chat's context but stays in `/tree`.

If the chat's last entry is a message (yours or one an extension added), pi-better first adds an invisible marker entry to jump back to, because jumping to a message would put its text back into your input box.

## Delegated briefs

An agent can use `/better` the way you do. Start a `brief` with `/better ` in either of two places, and pi-better checks the brief before the delegated launch starts. You can also invoke `/better-brief <brief>` directly.

- **Pi Fabric `fabric_exec` and `codemode`.** pi-better checks `/better `-prefixed strings in `payloads` entries, inline `task`, `prompt`, and `message` strings for `agents.spawn`, `agents.create`, `agents.enqueue`, and `agents.steer`, plus nested `hc run` strings inside Fabric code.
- **Direct `bash` `hc run` commands.** pi-better checks a quoted `/better ...` task argument in an `hc run` command, including remote `--on vps` and `--on lane-*` spawns. For a remote launch, `--cwd` falls back to the local `ctx.cwd` for the `helper`, so brief checking runs against the local repo checkout.

A brief gets a different prompt from yours, [brief.md](../brief.md). An actor's or `herdr spawn` brief is usually long and its scope is decided. Instead of deepening it, the same kind of helper reads it as the launched agent will, with none of the chat. It lists what the launched agent can't resolve on its own, checks every path, name, and command against the repo, finds how the launched agent will know it is done, and fixes only those gaps. A brief that needs nothing comes back unchanged. The helper runs in the target folder, and the status bar counts the briefs being checked. Esc, an error, or the 20-minute limit stops the delegated run from starting.

pi-better doesn't inject instructions into the system prompt, so its prompt cache stays the same. Say it where your agent reads instructions, such as `AGENTS.md` or a skill.

## Pi Fabric `better.*` provider and optional brief gate

When Pi Fabric is active, `index.ts` registers a read-only `better` capability provider (`fabric-provider.ts`) and responds to `pi-fabric:provider:discover:v1` so load order does not matter. On `session_shutdown`, `index.ts` withdraws the provider, unregisters the action-policy hook, and aborts any in-flight provider helper runs. Under `PI_BETTER_HELPER=1`, neither the provider nor the action-policy hook registers, and both Layer 1 (`host policy`) and Layer 2 (`tool_call guard`) allow `better.verify` and `better.audit_request` while blocking `better.check_brief` and `better.deepen` to prevent recursive helpers.

The `better` provider exposes four read-only actions:

- `better.verify({ original, rewritten, kind, cwd? })`: runs `verifyRewrite` in `verify-rewrite.ts` with zero LLM calls and checks missing paths, dropped negative constraints, missing done checks, brief bloat, and copied repo rules.
- `better.audit_request({ action, args, cwd?, checkGitHead?, defaultVerifyCommand? })`: runs `auditDelegationRequest` in `contract-audit.ts` with zero LLM calls across all 10 `agents.*` dispatch actions (`spawn`, `run`, `handoff`, `create`, `setInstructions`, `enqueue`, `schedule`, `steer`, `ask`, `tell`). It partitions checks by action class (`one_shot`, `handoff`, `persona`, `job`, `message`) and audits explicit `cwd`, `worktree: true` paths missing from `HEAD`, `readOnly`, `writableRoots`, and `shell` drift, `verify` command inference and `protectTests` oracle-tamper traps, `autoCommit` and `autoMerge` conflicts, and `schema` conflicts. It returns findings and an advisory `suggestedPatch` without mutating caller arguments.
- `better.check_brief({ brief, cwd?, model?, thinking?, failOnWarnings?, request? })`: runs the read-only `helper` with `brief.md`, streams bounded progress and usage to Pi Fabric `context.participants` and `context.activity`, and optionally audits `request` against the rewritten `brief`.
- `better.deepen({ prompt?, cwd?, model?, thinking? })`: runs the read-only `helper` with `helper.md` and returns `{ improved, sections, verification, usage, cacheWarning }`.

The package also ships `skills/better-delegation/SKILL.md` (declared under `pi.skills` in `package.json`), an on-demand Pi skill that documents the canonical `better.*` names and workflow without adding text to the opening system prompt.

To enforce high-confidence delegation errors before Pi Fabric dispatches an `agents.*` action, set `"better": { "gateActorBriefs": true }` in `settings.json` and enable `approvals.policyHooks` in `~/.pi/agent/fabric.json`. `createBetterActionPolicyHook` routes all 10 `agents.*` actions through `auditDelegationRequest`, denies only `error` findings for each action class (so persistent personas on `agents.create` or `agents.setInstructions` and messages on `agents.steer`, `agents.ask`, or `agents.tell` do not need one-shot done checks), and warns once on `session_start` if `gateActorBriefs` is enabled while Pi Fabric declined or did not claim registration.

## Outside the interactive terminal

Print and JSON mode have no input box, and in RPC mode pi-better can't read what's already in the box, so a draft would be lost. In those modes `/better` posts the helper's whole reply as a message and `/better-boomerang` posts the prompt. In print and JSON mode `/better` waits for the helper before the command returns, since Pi would exit otherwise.

## The prompt cache

Neither command changes earlier history, and your conversation only gains the message you send, so the prompt cache stays warm. `/better-boomerang` costs one extra turn on top of the cached history. `/better`'s helper sends the same opening as the chat, so it reads the chat's cached history too (see [`/better`](#better)), unless `settings.json` gives it a different model or thinking level.

## Error messages

| Message | What it means |
|---|---|
| `/better has no task to deepen yet; give it a prompt: /better <prompt>` | nothing has been saved in this session yet, so there's no task to deepen |
| `/better is already running; escape stops it.` | one helper runs at a time (in RPC mode it names `/better-cancel`) |
| `/better failed: No model is selected; pick one with /model.` | the chat has no model yet, so the helper has none to use |
| `/better failed: "better" in settings.json must be an object like …` | `better` in `settings.json` isn't `{ "model": …, "thinking": … }` |
| `/better failed: "better.model" in settings.json must be a string like …` | `better.model` is empty or not a string |
| `/better failed: "better.thinking" in settings.json must be one of …` | `better.thinking` isn't one of Pi's thinking levels |
| `/better failed: "better.gateActorBriefs" in settings.json must be a boolean.` | `better.gateActorBriefs` isn't `true` or `false` |
| `/better cancelled; nothing was sent` | you pressed Esc or ran `/better-cancel` |
| `No /better is running.` | `/better-cancel` had nothing to stop |
| `/better failed: Couldn't start pi for the helper: …` | the `pi` command couldn't be launched |
| `/better failed: The helper timed out after 20 minutes` | the helper hit its limit; try a narrower prompt |
| `/better failed: The helper exited with code …` | the text after it is the end of the helper's error output, for example an unknown model |
| `/better failed: The helper exited with code … without printing an error` | the helper stopped with no error output; code 143 means something sent it SIGTERM |
| `/better failed: The helper was stopped by …` | something outside pi-better killed the helper with that signal, for example `SIGKILL` |
| `/better failed: The helper finished without replying` | the helper exited normally but wrote no reply text; run the command again |
| `/better failed: The helper's model call failed: …` | the model returned an error, for example a rate limit or a sign-in problem |
| `/better failed: The reply has no <improved-prompt> … </improved-prompt> block. The helper's whole reply is in …` | the reply ended without the marked prompt; open the file named at the end to see what the helper wrote, then run the command again |
| `/better failed: The reply's <improved-prompt> block is empty. The helper's whole reply is in …` | same, with an empty block |
| `/better-boomerang is already running; wait for it to finish.` | one boomerang at a time |
| `/better-boomerang has no task to deepen yet; give it a prompt: /better-boomerang <prompt>` | this chat has no entries yet, so there's no task to deepen |
| `/better-boomerang failed: another extension cancelled the jump back to where the rewrite started` | another extension blocked the tree navigation; the rewrite is still in the chat |
| `/better-boomerang failed: the rewrite's branch point is gone from the session` | the chat moved off the rewrite's branch during the turn; the rewrite is still in the session |
| `/better was cancelled, so the delegated run didn't start.` | Esc, quitting, or a cancelled launch stopped a brief check before the actor or `herdr spawn` started |
| `/better couldn't check this brief, so the delegated run didn't start: …` | the helper failed on a brief. The text after it is one of the `/better failed:` reasons above |
| `A /better brief needs the brief after /better.` | the task was `/better` with nothing after it |

`/better` also saves that reply as a `better` session entry. `/better-boomerang` reports a missing or empty block without the file part, and leaves the rewrite in the chat so you can see what happened.

## Limitations

- The helper can't ask you questions while it works, so it decides from what it can read.
- The helper keeps `bash` so it can run read-only searches and quick checks (`powershell`, unsupported compound shell grammar, and non-`-c` shell interpreter invocations are denied). `guard.ts` blocks common write commands, redirections, command substitutions, mutating `git`, `gh`, and package-manager invocations, and mutating `hc`, `herdr-app`, `reflex`, `ovnfs`, and `supercomputer` calls. Static shell parsing cannot replace an OS sandbox against every possible local binary.
- A helper cannot open Reflex lanes, move between them, or post to the shared board. Read-only Reflex inspection stays limited to the allowlisted subcommands.
- The refusal comes from pi-better's copy inside the helper, so it needs pi-better installed where Pi finds it on its own (`~/.pi/agent/extensions` or `pi install`). Loaded only with `-e` for one chat, the helper won't have it, and only helper.md keeps it from editing.
- The helper gets your settings, not the flags the chat was started with. A chat started with `--append-system-prompt`, `-e`, `--no-context-files` or similar flags sends a different opening, so the helper's request misses the cache.
- The helper loads your usual extensions, so any extension that does something at session start does it once per helper too.
- Remote `--on vps` and `--on lane-*` spawns check briefs against the local repo checkout rather than SSHing into the remote host. Remote-only paths or commands can therefore stay unverified.
- `hc run` brief extraction requires a quoted `/better ...` task argument. Unquoted task text and other shell forms pass through unchecked.
- Fabric inline brief extraction reads quoted string literals for `task`, `prompt`, and `message`, plus nested `hc run` strings. Computed strings, template interpolation, and variables stay unchecked.

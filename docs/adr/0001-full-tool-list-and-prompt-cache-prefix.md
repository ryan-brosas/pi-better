# 0001. Keep the full tool list and untouched system prompt in the helper

- Status: Accepted
- Context: Providers match prompt caches from the opening prefix (tools, then system prompt, then messages). Restricting tools via `--tools` or injecting delegated-brief instructions into the system prompt invalidates the chat's cached prefix on every `helper` run.
- Decision: Launch the `helper` with the chat's full tool list, model, thinking level, and system prompt, and enforce read-only execution by refusing mutating calls at runtime. Keep brief-check instructions in user `AGENTS.md` or skills rather than injecting them into the system prompt.
- Considered Options: Passing `--tools read,grep,find,ls` to `pi -p` was rejected because it breaks the prompt cache prefix. Injecting system-prompt rules for `/better ` briefs was rejected for the same cache break.
- Consequences: Every read-only restriction must be enforced in `guard.ts` and `index.ts` rather than via CLI tool filtering. Users who pin `better.model` or `better.thinking` opt out of cache reuse.

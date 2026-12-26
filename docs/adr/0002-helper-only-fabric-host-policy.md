# 0002. Emit Pi Fabric host policy only in helper subprocesses

- Status: Accepted
- Context: Pi Fabric enforces `pi-fabric:host-policy:v1` at `ActionRegistry` dispatch without changing the opening system prompt, and seals the policy permanently on the first call.
- Decision: Emit `pi-fabric:host-policy:v1` only inside short-lived `helper` subprocesses (`PI_BETTER_HELPER=1`). Never emit `host policy` in the main chat during `boomerang`. Rely on the reversible `tool_call guard` there instead.
- Considered Options: Emitting `host policy` in `boomerang` and clearing it in `finally` was rejected because Pi Fabric has no clear operation and permanent sealing would block writes for the rest of the user's session. Omitting `host policy` everywhere was rejected because `helper` subprocesses benefit from Layer 1 dispatch sealing and native-executor refusal.
- Consequences: `helper` runs enjoy two-layer protection (Layer 1 `host policy` plus Layer 2 `tool_call guard`), while `boomerang` stays safely reversible via Layer 2 alone.

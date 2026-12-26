# Working on pi-better

`/better`, `/better-boomerang`, `/better-brief`, and delegated brief hooks for Fabric `actor` and `herdr spawn` launches must stay strictly read-only and preserve the chat prompt cache prefix.

## Map

- [GLOSSARY.md](GLOSSARY.md) for canonical terms (`helper`, `actor`, `herdr spawn`, `reflex`, `brief`, `host policy`).
- [docs/adr/](docs/adr/) for hard-to-reverse decisions (`0001` cache prefix, `0002` helper-only host policy, `0003` zero runtime deps).
- [docs/internals/01_architecture.md](docs/internals/01_architecture.md) for module boundaries, fork posture, and verification map.

## Fatal traps

- Never pass `--tools`, `--no-skills`, or system-prompt injections to the `helper`; they break the provider prompt cache.
- Never emit `pi-fabric:host-policy:v1` outside `PI_BETTER_HELPER=1`; Pi Fabric seals it permanently on first call.
- Always strip `HC_TERMINAL_ID` and `HERDR_PANE_ID` in `askHelper` so `reflex-gate.ts` and Herdr pane status stay isolated from disposable helpers.
- Keep `better.ts`, `guard.ts`, and `verify-rewrite.ts` free of external runtime dependencies.
- Run `npm run verify` before handoff (`git config core.hooksPath .githooks` enables the staged pre-commit gate).

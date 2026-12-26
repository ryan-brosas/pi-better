# 0003. Keep core modules free of external runtime dependencies

- Status: Accepted
- Context: Pi loads extension TypeScript directly at runtime and supplies `@earendil-works/*` from the host. Standalone CI and local checks must verify guard, prompt, and rewrite logic on bare Node without installing Pi peer packages or bundling.
- Decision: Keep `better.ts`, `guard.ts`, and `verify-rewrite.ts` pure Node/TypeScript with zero third-party runtime dependencies, including hand-written JavaScript and shell lexers plus the Reflex, Herdr Core, `ovnfs`, and `supercomputer` command validators in `guard.ts`.
- Considered Options: Adding parser packages such as `acorn` or a shell AST library was rejected because they add install and bundle requirements plus runtime coupling. Requiring a build step before Pi loads the extension was rejected because direct TS loading keeps installs and edits fast.
- Consequences: Syntax edge cases in JavaScript and shell guards require explicit regression tests in `guard.test.ts` and `evals/run.ts`, and `package.json` ships raw `.ts` source files directly.

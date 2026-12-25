# ADR 0012: Insertion-only source instrumentation

- Status: Accepted (owner approval to proceed, 2026-12-23). Supersedes the deferral.

## Decision
`module.registerHooks()` + acorn + insertion-only rewriting + `AsyncLocalStorage`.
Minimum Node 22.15 (the first 22.x release with `registerHooks`); only 22.24.0 has been tested.

## Alternatives
| Option | Trade-off |
|---|---|
| Babel parse and regenerate | Handles more syntax; needs source maps even for line numbers; more dependencies |
| `module.register()` plus a CommonJS hook | Two code paths; not prototyped |
| Inspector Protocol | No rewriting; pausing perturbs the program; not prototyped |


Source maps are chained with `@jridgewell/remapping`.

# ADR 0008: Runtime instrumentation mechanism deferred

- Status: Accepted (decision deferred)
- Date: 2026-12-22

## Context
Darrow needs source-correlated function/control-flow events and async context. Node offers several possible mechanisms, but module hooks have version/stability caveats and source transforms risk semantic changes.

## Decision
The feasibility spike must compare source transformation and runtime hooks. No single mechanism is frozen yet.

Potential ingredients:
- AST transform for application source.
- Node `--import`/`--require` bootstrap.
- `module.registerHooks()` where supported and validated.
- AsyncLocalStorage for context propagation.
- Inspector Protocol only for capabilities that cannot be obtained safely otherwise.

## Consequences
- CommonJS and ESM must be tested independently.
- Semantic preservation is a release gate.
- A fallback/degraded mode must be defined.
- Do not build the full product around an unverified hook.

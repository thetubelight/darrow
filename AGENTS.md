# Instructions for coding agents

These instructions apply to every automated or human contributor.

## 1. Read before changing code

Read, in this order:
1. `README.md`
2. `docs/PRODUCT_SPEC.md`
3. `docs/ARCHITECTURE.md`
4. The relevant subsystem specification
5. Relevant ADRs in `docs/adr/`

Do not begin implementation based only on a task prompt if the relevant specification exists.

## 2. Product boundaries

Darrow is an execution investigation tool, not an everything-observability platform.

The MVP must focus on:
- Application function execution and nesting.
- Source-correlated branch/loop decisions.
- Common async/await and Promise execution relationships.
- Carefully bounded arguments, returns and selected state snapshots.
- Exception origin and propagation.
- Useful framework lifecycle and dependency operation events.
- A coherent VS Code investigation workspace.

Do not independently add:
- CPU/memory profiling suites or flamegraphs.
- Distributed tracing across remote services.
- Arbitrary time-travel debugging.
- Full heap snapshots or every-variable capture.
- AI-generated root-cause claims.
- Cloud accounts, hosted storage, telemetry, subscriptions or paid services.
- Browser React instrumentation.
- A standalone desktop app in MVP.

## 3. No unilateral architecture changes

Do not change a settled architectural decision without:
1. Explaining the concrete problem.
2. Providing alternatives and trade-offs.
3. Showing evidence or a reproducible experiment.
4. Writing or updating an ADR.
5. Getting project-owner approval.

Do not introduce a new framework, database, transport, runtime hook, dependency or abstraction merely because it is familiar.

## 4. Evidence and correctness

- Never display an inferred value as an observed value.
- Never fabricate parent/child or async causal relationships.
- Represent missing, truncated, redacted, unsupported and unobserved data distinctly.
- Preserve original application semantics. If an instrumentation transform changes behaviour, it is a correctness bug.
- Do not swallow or replace application exceptions.
- Avoid instrumentation of dependency internals.
- Keep recording overhead measurable and visible.
- Tests must include negative cases and failure paths, not just happy paths.

## 5. Privacy and safety

- Redact sensitive data before it reaches persistent trace storage.
- Do not capture credentials, tokens, passwords, cookies or authorization headers by default.
- Do not log trace payloads to the extension output channel or terminal.
- No network transmission of source code or traces.
- Recording is explicit and visibly active.
- Add bounded limits for snapshots, strings, arrays, objects, event count and trace size.
- Treat project source and runtime values as untrusted input.

## 6. Engineering style

- Prefer simple, explicit designs over speculative frameworks.
- Keep core logic independent of VS Code APIs.
- Keep UI independent of VS Code APIs; use a typed host bridge.
- Keep adapters thin and version-scoped.
- Avoid circular dependencies.
- Document public types and non-obvious invariants.
- Add tests alongside behaviour.
- Do not commit generated bundles, local trace files, secrets, or machine-specific paths.
- Use deterministic fixtures for tests.
- Do not claim a capability is supported until its acceptance tests pass.

## 7. Required completion report

For each implementation task, report:
- What changed and why.
- Files changed.
- Tests added and commands run.
- Results, including failures.
- Known limitations and unsupported cases.
- Documentation/ADR updates.
- Any deviation from specification and its approval status.

If requirements conflict or the specification is insufficient, stop and ask rather than guessing.

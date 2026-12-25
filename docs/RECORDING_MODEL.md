# Recording model and capture policy

## 1. Principle

Darrow records a **useful, bounded history**, not a complete copy of the runtime.

The default capture profile should provide enough evidence to navigate function execution, important control-flow decisions, common async operations and failures, while keeping overhead and sensitive-data exposure controlled.

## 2. Recording lifecycle

States:
- `idle`
- `starting`
- `recording`
- `stopping`
- `finalizing`
- `completed`
- `failed`
- `partial`

A recording is user-initiated and visibly active. It ends when the user stops it, the target process exits, or a configured safety limit is reached.

A crash may leave a partial trace. Do not label it completed.

## 3. Capture levels

### Default / practical capture
- Function entry and exit for supported application code.
- Function arguments subject to privacy and size limits.
- Return/throw outcome.
- Supported branch outcomes.
- Compact loop iteration summaries.
- Common async suspend/resume and promise outcomes.
- Exceptions and propagation.
- Framework/library operation boundaries for installed supported adapters.
- Selected safe metadata.

### Deeper capture (opt-in)
- Selected local-variable snapshots at configured points.
- More detailed branch/loop events.
- Deeper object snapshots within strict bounds.
- Per-function capture rules.

Never default to every variable at every line.

## 4. Event timestamps and ordering

- Use a monotonic clock for duration and ordering within a process.
- Store wall-clock start metadata separately for human display.
- Store a monotonically increasing sequence number.
- Timestamps are not proof of causality.
- Cross-context ordering may be ambiguous; preserve uncertainty.

## 5. Snapshot semantics

A captured value is a snapshot of what Darrow observed at a specific event.

Requirements:
- Snapshot at capture time; do not serialize a mutable object later and call it historical.
- Primitive values may be captured directly subject to policy.
- Strings, arrays, maps, sets, and objects must have size/depth limits.
- Handle cycles and repeated references.
- Avoid invoking getters or user-defined `toJSON()` by default; these may have side effects.
- Do not inspect proxies in ways that trigger traps unless explicitly supported and documented.
- Record truncation and omitted fields.
- Represent unsupported values (functions, symbols, native handles, weak collections, etc.) with safe descriptors, not fake values.
- Never retain arbitrary live object references indefinitely.

## 6. Value status vocabulary

Every value field should be one of:
- `captured`
- `redacted`
- `omitted_by_policy`
- `truncated`
- `unsupported`
- `unavailable`
- `not_observed`
- `capture_failed`

Do not collapse these into `null`.

## 7. Budgets and backpressure

Configurable hard limits should include:
- Maximum event count per recording.
- Maximum trace bytes.
- Maximum snapshot depth.
- Maximum string length.
- Maximum array/object entries.
- Maximum number of snapshots per function/event.
- Maximum in-memory buffer.
- Maximum recording duration (optional).

When a budget is reached:
- Apply a documented deterministic drop/degrade policy.
- Preserve high-value failure and lifecycle events where possible.
- Increment counters by event category and reason.
- Surface a visible incomplete-capture warning.
- Never silently discard data.

## 8. Event categories

- `run`: recording metadata and lifecycle.
- `function`: entry, exit, return, throw.
- `control`: branch and loop decisions.
- `async`: await/promise lifecycle and context links.
- `operation`: framework/library/external operation boundaries.
- `exception`: observed throw/catch/propagation events.
- `snapshot`: bounded value snapshot references.
- `diagnostic`: instrumentation gaps, dropped events, unsupported constructs.

## 9. Capture exclusions

Default exclusions:
- `node_modules` internals, except explicit adapter boundaries.
- Node.js internals and native bindings.
- Generated output where original-source mapping is unavailable.
- Test runner internals unless needed to identify the target test.
- Secret-like fields and headers.
- Files outside the workspace unless user explicitly opts in.

The exclusion policy must be visible and configurable.

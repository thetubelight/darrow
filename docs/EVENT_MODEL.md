# Canonical event model

Status: conceptual contract. Exact serialized schema is to be frozen after the instrumentation spike.

## 1. Design requirements

- Append-oriented, versioned and serializable.
- Events are immutable after persistence.
- Every event has a stable ID within its trace.
- Every event has a monotonic sequence number.
- Explicit event kind and outcome.
- Explicit source location when known.
- Explicit parent/context links when observed.
- No raw live objects.
- Bounded payloads.
- Missing/unknown states represented explicitly.

## 2. Common envelope

Illustrative TypeScript shape:

```ts
type TraceEvent = {
  schemaVersion: number;
  traceId: string;
  eventId: string;
  sequence: number;
  monotonicTimeNs: string; // serialized integer string
  wallTimeMs?: number;

  category:
    | "run"
    | "function"
    | "control"
    | "async"
    | "operation"
    | "exception"
    | "snapshot"
    | "diagnostic";

  kind: string;
  executionContextId?: string;
  parentEventId?: string;
  causalLinks?: CausalLink[];
  source?: SourceLocation;
  payload: Record<string, unknown>;
  quality?: EventQuality;
};
```

The final implementation may normalize payloads into typed unions and relational tables. Do not treat this illustrative snippet as the final database schema.

## 3. Source location

```ts
type SourceLocation = {
  sourceId: string;
  displayPath: string;
  originalLine?: number;
  originalColumn?: number;
  generatedLine?: number;
  generatedColumn?: number;
  mappingStatus: "mapped" | "generated_only" | "unmapped" | "unknown";
};
```

Paths should be workspace-relative where possible. Avoid leaking absolute home-directory paths in exported traces unless the user explicitly chooses to include them.

## 4. Causal links

```ts
type CausalLink = {
  targetEventId: string;
  relation:
    | "calls"
    | "returns_to"
    | "awaits"
    | "resumes_from"
    | "spawned"
    | "operation_for"
    | "propagates_to"
    | "same_async_context";
  confidence: "observed" | "derived_from_instrumentation" | "ambiguous";
};
```

Do not create a link merely because two events are close in time. A relationship must be supported by instrumentation/context evidence. `ambiguous` should be used only when a candidate relation is useful but not proven, and the UI must visually distinguish it.

## 5. Function events

Kinds:
- `function.enter`
- `function.exit`
- `function.return`
- `function.throw`

Payload may include:
- function identity/name;
- invocation ID;
- parent invocation ID;
- argument snapshot references;
- return snapshot reference;
- exception reference;
- completion outcome.

Entry and exit must be paired where possible. Incomplete invocations are valid for crashes/abrupt termination and must be represented as incomplete.

## 6. Control events

Kinds:
- `control.branch`
- `control.loop.enter`
- `control.loop.iteration`
- `control.loop.exit`
- `control.loop.summary`

Payload:
- stable source construct ID;
- branch outcome (`true`/`false`, selected case, or unknown);
- loop iteration index/count when captured;
- compact summary for high-iteration loops.

Do not emit unbounded per-iteration payloads by default.

## 7. Async events

Kinds:
- `async.suspend`
- `async.resume`
- `async.promise.fulfilled`
- `async.promise.rejected`
- `async.context.start`
- `async.context.end`
- `async.link.unknown`

Payload must distinguish operation lifecycle from language-level await lifecycle. One `await` can involve an opaque thenable or library operation; do not conflate them.

## 8. Operation events

Kinds:
- `operation.start`
- `operation.complete`
- `operation.fail`
- `operation.timeout`
- `operation.cancel`

Payload:
- integration ID and version;
- operation name;
- safe status;
- duration;
- application callsite;
- bounded safe metadata;
- error descriptor;
- request/context association when observed.

Do not capture raw credentials, complete documents, tokens or arbitrary payloads.

## 9. Exception events

Kinds:
- `exception.throw`
- `exception.catch`
- `exception.propagate`
- `exception.unhandled`

Keep origin, catch site and propagation as distinct observations. Do not imply that the first visible stack frame is necessarily the true semantic root cause.

## 10. Diagnostics and trace quality

Kinds:
- `diagnostic.instrumentation_gap`
- `diagnostic.unsupported_construct`
- `diagnostic.event_dropped`
- `diagnostic.snapshot_truncated`
- `diagnostic.source_map_failed`
- `diagnostic.adapter_unavailable`
- `diagnostic.recorder_error`

Trace summary should include:
- completion status;
- event counts by category;
- dropped counts/reasons;
- unsupported files/constructs;
- source-map coverage;
- snapshot truncation/redaction counts;
- active capture profile;
- runtime and Darrow versions.

## 11. Schema evolution

- Every persisted trace has a schema version.
- Readers must reject unsupported major versions with a clear message.
- Additive optional fields may be backward-compatible.
- Breaking changes require a migration or version bump.
- Keep fixture traces for every supported schema version.
- Never silently reinterpret old fields.

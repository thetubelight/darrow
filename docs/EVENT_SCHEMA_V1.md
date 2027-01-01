# Trace schema, version 1

The exact types are in `src/core/events.ts` and `values.ts`; `validate.ts` enforces them on every read.

## In plain words
A recording is a numbered list of facts in the order they happened.

- **Execution**: one thing your program did, such as handling `GET /orders/7`. Recordings are browsed by these.
- **Invocation**: one call of one function. It names the call that made it, which gives the call tree.
- **Site**: a place in your source (a function, `if`, `await`, `throw`), stored once and referred to by number.
- **Operation**: something asked of a library, such as a Redis command, with its outcome.
- **Value**: a size-limited copy taken at that moment, always with a status saying whether it is complete,
  cut, hidden as a secret, or could not be read.

## On disk
JSON lines. The first line of each segment is a header with the schema version and trace id; each later line
is one event: `seq`, `t` (monotonic nanoseconds), `exec`, `kind`, `data`, plus `inv` and `site` inside functions.
An event is identified by `traceId` and `seq`, and the category is the part of `kind` before the first dot.

Causal links are not stored: the query layer derives them from `parent`, await sites and error ids (Phase 3).

## Compatibility
A reader refuses a different major version with a message. Additive optional fields do not change the version.
Unknown event kinds are skipped, and the reader says how many. Committed example traces are in `test/fixtures/`.

## Added in Phase 4

`state.locals` (`inv`, `site` of kind `assign`): `{ values: [name, Value][] }`, local variables right after a
declaration, an assignment, `++`/`--`, or at the start of a `for-of`/`for-in` pass. Additive, so the schema
version stays 1; an older reader counts the event as unknown.

`exception.throw` with `observedAs: first_seen` may carry `at: { sourceId, line, column }`: the first line of your
code named in the error's own stack. `run.start` may carry `projectId`, a digest of the recorded folder's path,
used to list a project's own recordings.

## Added in Phase 5

All additive; the schema version stays 1.

| Event or field | Content |
|---|---|
| `request.step` | `stepId`, `integration`, `framework`, `role` (`middleware`, `handler`, `error_handler`), `name`, `route?` |
| `request.step.end` | `stepId`, `outcome` (`passed_on`, `responded`, `failed`), `durationNs`, `errorId?`, `error?` |
| `request.response` | `status`, `stepId?` (the step that was running when the response was sent) |
| `function.enter.step` | the `stepId` this call is the body of |
| `operation.complete.detail`, `.warn` | a short safe outcome such as `nothing found`; `warn` marks one worth a look |

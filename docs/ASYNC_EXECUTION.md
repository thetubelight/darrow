# Async execution and correlation

## 1. Why this is core

Node.js backend execution is not a simple synchronous call stack. A request can suspend at `await`, start several operations, resume later, and fail in an asynchronous continuation. A call tree alone is insufficient.

Darrow must present async execution as a readable connected history while acknowledging that JavaScript's runtime abstractions can make exact causality difficult.

## 2. Required MVP behaviour

For supported patterns:
- Identify an async function invocation.
- Record suspension at an instrumented `await`.
- Record resumption.
- Record observed promise fulfilment/rejection where instrumentation can reliably attach.
- Link a library operation to its application callsite.
- Preserve request/execution context across common asynchronous boundaries.
- Show failure propagation across async boundaries when observed.

## 3. Context propagation

`AsyncLocalStorage` is the leading primitive for propagating Darrow execution/request context across supported async callbacks and promise chains. It is stable in Node.js and is specifically designed for asynchronous context propagation.

Do not implement a competing general-purpose async context system using raw `async_hooks` unless a measured requirement cannot be met by `AsyncLocalStorage`.

`AsyncResource` may be relevant for explicitly supported custom callback/resource integrations, but support must be tested.

## 4. Async graph model

Represent relationships as a graph, not as a forced single parent tree.

Possible nodes:
- application function invocation;
- await suspension/resumption;
- promise settlement;
- framework request;
- library operation;
- timer/callback/task where supported.

Possible edges:
- calls;
- awaits;
- resumes from;
- initiated operation;
- operation completion;
- spawned task;
- failure propagation.

The call hierarchy remains the primary navigation structure. Async relationships supplement it. Do not turn the main interface into an unreadable graph by default.

## 5. Confidence and unknowns

Every relationship must be one of:
- observed;
- derived from a deterministic instrumentation relationship;
- ambiguous;
- unavailable.

Timestamp proximity alone is not a causal link. If an operation cannot be associated with a request, show it as uncorrelated.

## 6. Explicit MVP limits

Not guaranteed in MVP:
- perfect correlation across all callback APIs;
- worker threads and child processes;
- arbitrary third-party thenables;
- all event emitter patterns;
- native asynchronous operations without adapters;
- distributed services;
- exact scheduling causality for concurrent operations.

These may be expanded only with tests and clear UI semantics.

## 7. Technical risks to validate

- Does instrumentation preserve Promise identity/behaviour?
- Does wrapping async functions change stack traces or rejection timing?
- Does capture itself create excessive async resources?
- Does AsyncLocalStorage context leak across unrelated requests?
- Can concurrent requests be distinguished under load?
- Can event ordering be reconstructed without assuming timestamps imply causality?
- How do unhandled rejections and caught/rethrown errors appear?
- What happens when a custom thenable is returned?
- Does an adapter preserve the original return value and `this` binding?

## 8. Acceptance tests

Create deterministic fixtures for:
- nested `await` calls;
- sequential awaits;
- concurrent `Promise.all`;
- `Promise.allSettled`;
- `Promise.race`;
- caught and rethrown rejection;
- timer callback;
- event emitter callback;
- two overlapping HTTP requests;
- operation timeout/rejection;
- an unsupported custom thenable.

Tests must verify both captured relationships and unchanged application output/side effects.

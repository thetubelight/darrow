# ADR 0019: The path of a request, and how Phase 5 libraries are observed

- Status: Proposed

## Decision
- A framework step (Express middleware, handler, error handler) is its own event pair, `request.step` and
  `request.step.end`, and `request.response` says where the response was sent from. A function the framework
  calls is its own top-level entry: it is not shown as a child of the middleware that called `next()`.
- A request's `data`, `end` and other events are emitted inside that request's context, so work continued from
  them stays with its request.
- Libraries are observed by wrapping public functions after they load. Where a library freezes its export table
  (zod), the file hands out a copy with four functions replaced. Where an ES module can only be changed from
  inside (bcryptjs), a line appended after the file's last one exposes getters and setters.
- To learn how a promise ended, it is replaced by one that settles the same way, so an unhandled rejection is
  still unhandled.
- A way of using a library that cannot be observed is written into the recording as a gap.

## Evidence
`test/integrations.test.ts` compares output and exit status with and without Darrow for each library, and checks
the stored events for canary secrets. With Express 4.17 the events of a request body are emitted outside the
request, and every step after the JSON parser was lost until the second rule above was added
(`test/record.test.ts`).

## Alternatives
A control-flow graph was considered and not built: it would repeat the marked source view, and showing paths
not taken needs static analysis the recording does not have. The path of the request and the timeline answer
"what ran, in what order, and where did the time go" from recorded events only.

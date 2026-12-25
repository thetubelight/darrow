# ADR 0015: What counts as one execution

- Status: Accepted (agreed by the owner)

- Each HTTP request is one execution, with everything its async context leads to.
- The main run is one execution, including the timers, promises and I/O it starts. This follows real async
  context (`AsyncLocalStorage`), not timing.
- Each tick of a repeating timer (`setInterval`) is its own execution, so one failing tick stands out.
- A function reached from a callback with no such context is its own execution.

Known limit: a long-lived non-HTTP source opened by the main run (for example a queue consumer) is grouped into
the main run. Adapters for such libraries are later work.

# Phase 0 findings

Tested on Linux (2-core cloud VM) with Node 22.15.0, 22.24.0 and 24.
**Not yet run on Windows (the priority OS) or macOS.**

## Status

The engineering work of Phase 0 is done apart from the items only the owner can close (end of this file).
Under the roadmap's exit rule ("gates pass or scope is reduced with approval") the phase is **not yet closed**.

| Gate | Result |
|---|---|
| A: semantics | No failure in the supported fixtures or library stress run. Differences listed below need acceptance. |
| B: source correlation | Passed for JavaScript, including files with their own source map. One column exception below. |
| C: async context | Passed for tested patterns. |
| D: privacy | Recognised secrets are redacted before writing. Unmarked secrets are stored. |
| E: overhead | **Target missed.** |

## Approach

- `module.registerHooks()` preloaded with `--require` covers CommonJS, ESM and dynamic import.
- acorn for parsing; insertion-only rewriting that adds no lines; a source map for columns, chained onto
  any existing map with `@jridgewell/remapping`. Both dependencies are MIT.
- `AsyncLocalStorage` for request identity; a current-frame pointer updated at each `await` for call parents.
- Not prototyped: `module.register()` loaders, the Inspector Protocol, SQLite (traces are JSON lines).

## What is recorded

Function entry and exit with all arguments and return values (size-bounded), values produced by `await`,
what a returned native promise settled to (async functions only), `if`, ternary and `switch` paths, loop
totals per call, throw, catch and propagation, HTTP request context. Stopped or crashed runs are marked partial.

## Evidence

- 30 automated tests. Semantics tests compare output and exit status with a plain run.
- Stress run: about 390 third-party files still compile with no added lines, and the Express fixture behaves
  identically with every dependency instrumented (about 126,000 calls).
- Adversarial pass by the author, which found and led to fixes for: a Proxy trap triggered while naming a class,
  and calls made inside `process.on('exit')` listeners being lost.
  **An independent review was attempted and did not run (usage limit).**

## Differences from a plain run

- Recursion limit about 40% lower (9,661 frames plain, 5,733 recorded). Deep recursion may overflow only when recorded.
- Libraries reading V8 call sites directly (custom `Error.prepareStackTrace`, some loggers) get right lines, shifted columns.
- Nameless stack frames are shown as `<anonymous>`.
- Node's source excerpt above an uncaught error is omitted for some lines, because it would point at Darrow's
  re-raise. The stack trace is correct. This relies on an undocumented Node marker, covered by a test.
- Source map support is switched on for the whole process.
- `Function.prototype.toString` and `process.emit` are wrapped.
- Two `darrow:` status lines are written to stderr.

## Not recorded

Top-level module code, `&&` `||` `??`, `eval`/`new Function`, worker threads, child processes, generators,
`for await`, `using`, local variables, and framework or library operation events (no adapters yet).
Returned thenables that are not native promises are never called, so their result is unavailable.
"deep" only raises size limits and is not yet the specification's deeper capture.

## Other limits

- Request id means "same asynchronous context", not proof of cause (shared queues or pools can mislead). Untested.
- A call's parent is the nearest recorded caller.
- The trace stops at 50 MB or 200,000 events and **drops the newest events** (counted). For debugging a long
  session, keeping the most recent would likely be better. To decide in Phase 1.
- After Ctrl+C, up to 100 ms of events (more if the program was blocking) may be missing.

## Overhead with all values captured

| Workload (Node 22.24) | Plain | Recorded | Overhead |
|---|---|---|---|
| Request-style, short run (8,407 events) | 132 ms | 164 ms | 24% (24-31% across runs) |
| Request-style, 10x longer (83,647 events) | 1,308 ms | 1,514 ms | 16% (13-19% across runs and Node 22/24) |
| Tiny functions in a tight loop (126,047 events) | 4 ms | 263 ms | about 70x, roughly 2 µs per event |

Trace size is about 200 bytes per event. Timings come from a small cloud VM and are noisy.
Most remaining cost is building and serialising values. Optimising names, primitives and the event envelope
helped only a few points. Reaching under 10% with all values is unlikely without a different design; untested
options are writing in a worker thread and selective instrumentation of hot files.

## Deviations from the specification

- Trace format is JSON lines, not yet the `EVENT_MODEL.md` envelope.
- The fixture mocks the database and has no separate Mongoose, Axios or Cloudinary mock.
- Traces are not yet deletable or expired from within the tool.

## Needed from the owner to close Phase 0

1. Run `npm run check` on Windows and share `check-report.txt`.
2. Approve a revised overhead target. Proposed: under 20% on sustained request-style work, with the cost in
   tight loops documented.
3. Accept the differences from a plain run, chiefly the lower recursion limit.
4. Approve `proposed-adr/0008`.

## Addendum, 2026-12-23: Windows run and phase closure

The owner ran `npm run check` on Windows 10.0.26300 x64, Node 24.12.0, 16 CPUs: 28 tests passed, 0 failed,
2 skipped (symlinked folder, SIGINT stop). Stress run: 391 files compile, identical behaviour.

| Windows workload | Plain | Recorded |
|---|---|---|
| Request-style (8,407 events) | 544 ms | 629 ms (+16%); CPU 47 to 156 ms |
| Tiny functions in a tight loop (126,047 events) | 2 ms | 244 ms, about 1.9 µs per event |

The request-style percentage is flattered by Windows timer granularity, which lengthens the waits.

**Still untested on Windows: stopping a server with Ctrl+C.** It cannot be simulated by the test suite and
must be checked by hand before Phase 2 is called complete.

The owner accepted higher overhead where performance stays practical, and said to go ahead. This is recorded
as approval to close Phase 0, including the listed differences from a plain run.

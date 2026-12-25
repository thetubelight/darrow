# Execution reconstruction (Phase 3)

`src/analysis/` turns the recorded events of one execution into the picture that the terminal shows now and the
VS Code workspace will show later. It has no file access and no editor types.

## What it produces

| Part | Content | Basis |
|---|---|---|
| Call hierarchy | each call, its caller, arguments, how it ended, time taken | recorded |
| Steps | decisions, switch cases, loop counts, awaits, throws, catches, library operations, in order | recorded |
| Source location | file, line, column and the source line as recorded | recorded |
| Error trails | where first recorded, calls passed through, where caught, unhandled | recorded; errors are matched by object identity |
| `during` | work that started while earlier work at the same level had not finished | derived from start and end order |
| Issues | what is missing from this execution's picture | derived |

Recording-wide gaps (stopped run, size limit, unsupported files, unavailable integrations) stay in the
recording summary.

## Rules

- A call's caller is the function that was running when it started. A callback that runs later has no caller.
- Two errors are one trail only if they are the same object. A new error thrown from a `catch` block gets its own
  trail; no "caused by" link is drawn.
- `first_seen` and library errors say where Darrow first saw them, not where they began.
- When only the function is known, not the line, the location is marked `precision: 'function'`.
- A missing record leaves a hole and an issue. It is never filled by guessing.
- A call listed late because of an error, or with no recorded end, does not mark other work as `during` it.
- The model is flat and built without recursion, so deep recursion can be walked and sent to a view.

- A request's path is its framework steps in order. A function run as a step has no caller.
- The response is attributed to the step that was running when it was sent; if none was, no step is named.
- The timeline uses recorded start times and durations. Where a duration is not recorded, no bar length is made up.

## Not covered yet

- Loop counts appear after the calls made inside the loop; which iteration a call belongs to is not recorded.
- Which lines ran between recorded points is not recorded, so a view must not highlight them as executed.
- The whole execution is built in memory. Paging for very large ones is part of the view work in Phase 4.

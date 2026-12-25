# Phase 3 report: execution reconstruction

Exit criterion (ROADMAP): fixture traces reconstruct correctly and expose gaps. Covered by `test/analysis.test.ts`.

## Changed

- New `src/analysis/` (see `docs/RECONSTRUCTION.md`). The terminal view and `TraceReader.calls()` now use it.
- Terminal detail view: repeats are counted; concurrent work is marked; awaits show how long they took; a
  section lists what is missing from the execution.
- Fixed: a crash before any of your functions ran was recorded but not shown.
- Fixed: the viewer's "did anything fail inside" check was recursive and could overflow on very deep calls.
- ADR 0015 (what counts as one execution) is Accepted.

On a 144 MB recording, one detail view went from over 400 lines ending in "9602 more lines" to 12 lines.

## Limits

See "Not covered yet" in `docs/RECONSTRUCTION.md`. Windows and macOS were not run.

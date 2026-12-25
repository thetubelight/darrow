# ADR 0014: Recordings are stored as chunked JSON-lines files

- Status: Accepted by the owner (2026-12-23), on condition that it does not hinder visualisation

## Measured
300,000 events, 30 per execution, Linux, Node 22:

| | write | remove 20% of executions | size |
|---|---|---|---|
| chunked files | 96 ms | 277 ms (rewrite) | 61 MB |
| `node:sqlite` | 393 ms | 42 ms | 51 MB |

`node:sqlite` also prints an ExperimentalWarning on Node 22, which would appear in the user's program output.

## Decision
One folder per recording: `meta.jsonl` (run information, source tables, diagnostics) and numbered
`events-NNNNNN.jsonl` segments. Writing happens inside the user's program, so write cost matters most.
Storage stays behind `TraceStore` / `TraceReader`.

## Consequences
Reading a whole recording for every view took 2.1 s at 144 MB, too slow for an interface. So a derived
`index.json` (execution summaries and where each one's events lie) is written after the run and rebuilt when it
does not match the segments. Measured with 5,000 requests, 144 MB: 0.08 s per view; index 1 MB.
The shape of the data (parent calls, await sites, error and operation ids), not the storage, is what trees and
graphs are drawn from. A single very large execution is still read whole.

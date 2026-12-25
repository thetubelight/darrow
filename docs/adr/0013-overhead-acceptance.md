# ADR 0013: Overhead acceptance (amends validation Gate E)

- Status: Accepted in principle by the owner (2026-12-23); the figure below is a proposed measure of it

## Decision
Higher overhead than the original 10% is acceptable if recorded programs stay practical and smooth to use.

## Proposed measure
Under 20% wall time on sustained request-style work, and no more than 3 µs added per recorded event.
Tight loops over tiny functions remain much slower.

## Measured in Phase 2 (Linux, Node 22)
Sustained request-style work: 24% slower (short run 30%). About 3.3 µs per event in the tight loop.
Both are slightly above the proposed measure. Cause: schema v1 describes each value more fully than the
prototype did (285 bytes per event, was 206).

## Measured after local variables were recorded (Phase 4, Linux, Node 22)
Locals are part of the MVP and the owner asked for all values. Same machine, side by side:

| Benchmark | Before | After |
|---|---|---|
| Request-style work, short run | 179 ms (31% slower than unrecorded) | 209 ms (51% slower) |
| Tight loop that assigns every iteration (worst case) | 370 ms | 632 ms |
| Events in the request run | 8,409 | 13,332 |

This is above the proposed measure; the owner has been told. The cost per event is unchanged.

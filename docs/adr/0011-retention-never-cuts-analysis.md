# ADR 0011: A full trace never stops recording and never cuts an execution in half

- Status: Proposed (follows the owner's requirement that analysis must not stop midway)

## Problem
The Phase 0 prototype stopped writing at its limit, losing the newest events: usually the failure.

## Decision
The unit of retention is an execution (one request, script run or callback tree).
1. New events are always accepted.
2. Finished executions are removed whole, successful before failed, oldest first.
3. A running execution that alone is too large loses values first, then repeated calls are counted.
   Calls on the way to an error are listed anyway, marked as reconstructed.
   It also cannot take the space kept for finished executions (half of the budget).
   The main run and the newest finished execution are never removed.
4. Every removal or reduction is recorded as `diagnostic.event_dropped` and shown to the user.

Default budget: 500 MB per recording (was 50 MB). At about 200 bytes per event that is about 2.5 million events.
The rule is implemented in `src/core/retention.ts` and applied while recording. The limit is soft: protected
executions can take a recording somewhat past it.

## Consequences
Storage must be able to remove one execution cheaply, which the Phase 2 storage comparison (ADR 0006) must cover.

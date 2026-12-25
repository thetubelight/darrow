# ADR 0009: Default capture records all values

- Status: Accepted by the project owner (2026-12-23)

## Decision
Default capture records the values of every call: arguments, returns and await results.
Correctness and usefulness to someone debugging come first. Size limits and redaction still apply.

## Alternatives rejected
A per-function limit (about 14% overhead in the spike) can lose the values of the failing call.
Values off by default (about 13%) needs a second run to see them.

## Consequences
Higher overhead than the specification's 10% target, and any secret with no telling name or pattern is stored.

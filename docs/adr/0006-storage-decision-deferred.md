# ADR 0006: Trace storage implementation deferred

- Status: Accepted (decision deferred)
- Date: 2026-12-22

## Context
Darrow needs append-friendly local event persistence and fast queries for call hierarchy, timeline and event details. SQLite is a plausible fit, but trace volume, query patterns and write contention are not yet measured.

## Decision
Do not freeze the storage engine before the recorder prototype. Compare SQLite with append-only chunked event files using representative traces.

SQLite is the leading candidate. If selected, evaluate transactions, indexes, WAL behaviour, crash recovery and sidecar-file handling.

## Consequences
- The recorder must depend on a storage interface.
- The trace schema must not expose database-specific details.
- The storage benchmark is part of the early implementation phase.

# ADR 0003: Evidence-first bounded recording

- Status: Accepted
- Date: 2026-12-22

## Context
Exhaustive tracing and full heap snapshots are expensive, noisy and privacy-invasive. The product must help developers understand execution without pretending to observe everything.

## Decision
Use explicit recording and practical selective capture. Record function flow, supported control-flow outcomes, common async relationships, exceptions, operation boundaries and bounded selected values. Deep capture is opt-in.

Every event/value must preserve its observation status. Never infer a value or causal link and present it as observed.

## Consequences
- Capture budgets and data-quality indicators are first-class.
- Missing/unsupported/unobserved values must be visible.
- Full time-travel debugging and exhaustive snapshots are out of scope.
- Correctness and clarity outrank event volume.

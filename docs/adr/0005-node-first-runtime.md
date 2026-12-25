# ADR 0005: Node.js-first runtime

- Status: Accepted direction; technical approach pending feasibility spike
- Date: 2026-12-22

## Context
The product opportunity is strongest around backend execution and async control flow in JavaScript/Node.js.

## Decision
Start with Node.js and JavaScript. Expand TypeScript after source transformation and source-map correctness are proven. Browser React runtime is a separate future concern.

## Consequences
- CommonJS and ESM need independent validation.
- Async context is a core capability.
- Node runtime hooks must be selected based on tested compatibility and stability.
- No claim of universal Node.js compatibility before a support matrix exists.

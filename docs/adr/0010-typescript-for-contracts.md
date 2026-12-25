# ADR 0010: Darrow's own code is written in TypeScript

- Status: Proposed

## Context
The specification already expects a TypeScript UI, and the contracts are shared by recorder, store and UI.

## Decision
Write Darrow in strict TypeScript, compiled by `tsc` to CommonJS. `typescript` and `@types/node` are
development dependencies only (free, open source). This does not change the recorded language: JavaScript.

## Alternative
JavaScript with JSDoc types: no build step, but weaker guarantees at the boundaries between parts.

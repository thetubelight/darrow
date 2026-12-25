# ADR 0004: Application instrumentation plus boundary integrations

- Status: Accepted
- Date: 2026-12-22

## Context
Backend developers use many frameworks and dependencies. Deeply instrumenting every dependency would create a huge, fragile scope.

## Decision
Instrument application code deeply. Add framework lifecycle and library operation adapters at meaningful public boundaries. Do not trace dependency internals.

Initial representative ecosystem includes Express, Mongoose/MongoDB, JWT, bcrypt, validation, fetch/Axios and Cloudinary. These are priority targets, not the exclusive future ecosystem.

## Consequences
- One canonical operation event model is needed.
- Adapters must be version-scoped and independently disableable.
- Unsupported versions must be reported.
- Generic app instrumentation gives basic context even without a named adapter.

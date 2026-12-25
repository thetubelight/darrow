# ADR 0016: One boundary for library integrations; Redis first

- Status: Accepted direction from the owner (2026-12-23): build for other technologies; add Redis now

## Decision
- An integration (`src/integrations/types.ts`) observes a library's public operations and reports them as
  `operation.start` / `operation.complete` / `operation.fail`. The events name a `system`, an `operation` and
  a safe `target`, not anything Redis-specific, so databases, search and queues use the same events, views and
  storage. An OpenTelemetry export could map these to spans later; nothing of it is built.
- Integrations never change arguments, results, errors or promise behaviour, and can each be switched off.
- Order of preference for observing: the library's own diagnostics channel, provided subscribing changes no
  behaviour; otherwise wrapping one public method after the library has loaded. Dependency code is never rewritten.
- Redis moves from "later" into the MVP at the owner's request.

## Evidence
Subscribing to `ioredis`'s channel marks a failed command as handled: a program that crashed without Darrow
survived with a subscriber (ioredis 5.11.1). So `ioredis` is observed by wrapping `sendCommand`.
`redis` 5.12 keeps the crash, so its channel is used. Tests cover both.

## Phase 5 (2026-12)
Express, MongoDB/Mongoose, JWT, bcrypt, Zod, Joi, fetch, Axios and Cloudinary use the same operation events,
with an optional short outcome (`detail`) and a `warn` flag. Request steps have their own events (ADR 0019).

## Not yet proven
BullMQ jobs (work that starts far from where it was requested) will need causal links between executions, which
do not exist yet.

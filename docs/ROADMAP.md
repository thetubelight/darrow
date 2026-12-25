# Roadmap and implementation phases

This roadmap is milestone-based, not calendar-based. A phase is complete only when its exit criteria pass.

## Phase 0 — Feasibility spike
- Build disposable Node.js instrumentation prototype.
- Validate source transformation and source maps.
- Validate CJS/ESM separately.
- Validate function/branch/loop capture.
- Validate snapshots and redaction.
- Validate AsyncLocalStorage and common async patterns.
- Measure overhead.
- Write findings and ADRs.

Exit: all validation gates pass or MVP scope is reduced with approval.

## Phase 1 — Core contracts
- Finalize event schema/versioning.
- Define runtime/recorder/query interfaces.
- Define trace lifecycle and partial-trace handling.
- Define typed host bridge messages.
- Set up test fixtures and deterministic trace fixtures.

Exit: interfaces are documented and tested independently of VS Code.

## Phase 2 — Minimal recorder and CLI harness
- Start/stop local recording.
- Launch Node process with bootstrap.
- Collect core function events.
- Persist trace locally.
- Finalize normal and partial traces.
- Provide minimal CLI inspection/debug output for developers.

Exit: reproducible traces can be created and queried without UI.

## Phase 3 — Execution reconstruction
- Call hierarchy.
- Source location resolution.
- Branch and loop representation.
- Exception origin/propagation.
- Async relationship representation.
- Diagnostics and trace quality.

Exit: fixture traces reconstruct correctly and expose gaps.

## Phase 4 — VS Code integration and UX
- Extension activation/commands.
- Runtime launch management.
- Custom webview workspace.
- Left execution navigation, centre investigation view, right context inspector.
- Source navigation.
- State persistence/restoration.
- Theme and accessibility support.

Exit: developer can investigate a fixture failure entirely inside VS Code.

## Phase 5 — Backend integration MVP
- Express lifecycle.
- Mongoose/MongoDB operation boundary.
- JWT and bcrypt boundaries.
- Validation adapter.
- fetch/Axios operation boundary.
- Cloudinary-style storage operation boundary.
- Privacy and compatibility tests for each adapter.

Exit: representative backend fixture gives a coherent end-to-end execution history.

## Phase 6 — Hardening and free distribution
- Windows/macOS/Linux packaging checks.
- Offline use verification.
- Dependency/licence review.
- Security review.
- Performance profiling.
- Trace corruption/partial recovery tests.
- Documentation, sample project and release process.
- Publish source and free extension release using free distribution channels.

Exit: no paid service is required to install, build, record or inspect.

## Later, not MVP
- Fastify/NestJS, Prisma/PostgreSQL, Redis, S3, Socket.IO, BullMQ.
- TypeScript support expansion.
- Worker-thread support.
- CLI-first standalone use.
- Additional IDE hosts.
- Standalone desktop host if demand justifies it.
- Optional import/export standards.

## Phase discipline

Do not skip Phase 0 to start polishing UI. Do not build all integrations before the event model and adapter contract work. Do not add future features to MVP without revisiting scope.

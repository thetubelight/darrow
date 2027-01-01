# Decision register

| Topic | Decision | Status |
|---|---|---|
| Product name | Darrow | Accepted |
| Product identity | Execution understanding and investigation | Accepted |
| Initial runtime | Node.js | Accepted direction |
| Initial language | JavaScript; TypeScript later after source-map validation | Accepted direction |
| Host | VS Code extension | Accepted |
| Main UI | Custom webview investigation workspace | Accepted |
| Standalone app | Not MVP; architecture should permit future host | Accepted |
| Capture model | Explicit, selective, bounded | Accepted |
| Async execution | Core MVP capability | Accepted |
| Integrations | App code + framework lifecycle + library operation boundaries | Accepted |
| Dependency internals | Out of scope | Accepted |
| Privacy | Local-first, no uploads/telemetry by default | Accepted |
| Mandatory spend | None | Accepted |
| Trace storage | Chunked JSON-lines files plus derived index (ADR 0014) | Accepted |
| Request path and Phase 5 library boundaries | Request-step events; wrap public functions (ADR 0019) | Proposed |
| Library integrations | One operation-event boundary; Redis first (ADR 0016) | Accepted direction |
| User-defined secret names | `.darrowhide` (ADR 0017) | Accepted |
| UI framework | TypeScript; React candidate | Provisional |
| Instrumentation mechanism | `module.registerHooks()` with insertion-only rewriting (ADR 0012) | Implemented |
| Exact Node minimum | 22.15 | Implemented |
| Exact event schema | Version 1 (EVENT_SCHEMA_V1.md) | Implemented |
| Licence | MIT | Implemented |

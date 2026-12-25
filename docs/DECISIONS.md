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
| Instrumentation mechanism | AST/hooks comparison required | Deferred |
| Exact Node minimum | Choose after spike | Deferred |
| Exact event schema | Freeze after spike | Deferred |
| Licence | Choose before public release after project-owner approval | Deferred |

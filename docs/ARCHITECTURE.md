# System architecture

Status: **Approved direction; implementation choices marked provisional remain subject to the feasibility spike.**

## 1. Architectural goals

1. Keep runtime capture independent of VS Code.
2. Keep the UI independent of VS Code APIs.
3. Use one canonical event model for core instrumentation and integrations.
4. Preserve source and runtime semantics.
5. Make async correlation explicit and evidence-based.
6. Keep all trace data local.
7. Allow a future host (including a standalone UI) without rewriting the recorder or trace model.
8. Keep MVP implementation understandable; avoid premature distributed services or plugin frameworks.

## 2. Logical components

### A. VS Code extension host
Responsibilities:
- Register Darrow commands and activation.
- Discover the selected workspace and project runtime.
- Start/stop a recording through the local runtime launcher.
- Manage process lifecycle and cancellation.
- Provide workspace/source navigation.
- Host a typed message bridge to the webview.
- Persist extension-level preferences and panel restoration state.
- Never parse or reconstruct large traces on the UI thread.

Must not contain:
- Instrumentation algorithms.
- Trace reconstruction business logic.
- UI state logic beyond host coordination.
- Secret or trace upload functionality.

### B. Darrow webview UI
Responsibilities:
- Render execution navigation and investigation workspace.
- Query trace summaries and event details through a typed API.
- Coordinate selected execution/event across views.
- Provide filters, progressive disclosure and source navigation requests.
- Display data-quality markers (redacted, truncated, unknown, unsupported).

Must not:
- Read arbitrary workspace files directly.
- Access Node APIs.
- reconstruct trace semantics independently.
- Persist the only copy of investigation state.
- assume all event relationships are complete.

Proposed implementation: TypeScript frontend. React is a reasonable candidate, but the final UI framework choice is provisional until the first UI prototype. Use VS Code theme tokens and accessible controls. Avoid `retainContextWhenHidden` as a default; persist state and restore it.

### C. Local runtime launcher / CLI
Responsibilities:
- Launch the target Node.js process with Darrow's bootstrap/instrumentation.
- Pass recording configuration and output destination.
- Capture stdout/stderr without altering application output semantics.
- Manage start/stop lifecycle and exit status.
- Support direct CLI invocation later if justified.

Transport from extension to local process is not frozen. Prefer a simple local child process and structured IPC/stdin/stdout protocol initially. Do not introduce a daemon or network server without evidence.

### D. Runtime instrumentation
Responsibilities:
- Register supported instrumentation before user application modules load.
- Transform or wrap supported application code.
- Emit function, branch, loop, state, exception and async events.
- Integrate with selected framework/library boundaries.
- Enforce capture budgets and redaction before persistence.
- Avoid instrumenting dependency internals by default.

Potential mechanisms:
- AST-based transformation using a parser/traversal/generator toolchain.
- Node module customization hooks where supported and proven.
- `--import`/`--require` bootstrap mechanisms.
- `AsyncLocalStorage` for async context propagation.
- Inspector Protocol only where a demonstrated capability requires it; avoid relying on debugger pauses as the default recording mechanism.

No one mechanism is assumed to cover every module format or runtime edge case. The spike must establish the actual strategy.

### E. Event pipeline and recorder
Responsibilities:
- Assign event IDs and monotonic sequence numbers.
- Attach run/execution/context IDs.
- Apply privacy filters and bounded snapshotting.
- Buffer and persist events safely.
- Apply backpressure and drop policy explicitly.
- Record dropped-event counts and reasons.
- Finalize trace metadata on process exit or graceful stop.

### F. Trace store
Local-only persistence. SQLite is the leading candidate for indexed metadata and event retrieval; append-only chunked files are also possible. Decide after measuring write volume, query patterns, portability and implementation cost.

Do not require a database server. If SQLite is selected:
- use transactions for batches;
- evaluate WAL mode for concurrent read/write;
- handle WAL sidecar files correctly;
- define retention and cleanup;
- benchmark indexes against realistic traces.

### G. Trace analysis/query layer
Responsibilities:
- Build call hierarchy from observed entry/exit and parent links.
- Produce timeline projections.
- Resolve branch/loop paths.
- Build async relationship graph with confidence/quality metadata.
- Build failure propagation view.
- Query bounded value snapshots.
- Report gaps and unsupported events.
- Keep UI-facing query types stable.

The analysis layer must not infer certainty from timestamps alone.

## 3. Data flow

1. User invokes “Start Recording” in VS Code.
2. Extension validates project/runtime and presents recording configuration.
3. Extension launches target process with Darrow bootstrap.
4. Bootstrap initializes recorder and instrumentation before application entry.
5. Application runs normally under the selected capture profile.
6. Instrumentation emits normalized events.
7. Redaction and capture budgets apply before persistent writes.
8. Recorder batches events to local trace storage.
9. On stop/exit, trace is finalized with status, counters and gaps.
10. Analysis layer serves summary, hierarchy, timeline and event details.
11. Webview renders the investigation; source navigation is delegated to extension host.

## 4. Process and trust boundaries

- Target application is untrusted and may crash, hang or behave unexpectedly.
- Instrumentation must not allow target code to issue arbitrary extension commands.
- Webview messages must be schema-validated and allowlisted.
- Trace files are untrusted input; parser must defend against malformed/oversized payloads.
- The extension host should not expose arbitrary filesystem or process APIs to the webview.
- No loopback HTTP listener is required for MVP. If later introduced, bind to loopback, use an unguessable session token, and validate origin/requests.

## 5. Stable interfaces

Define explicit interfaces between:
- extension host ↔ runtime launcher;
- runtime bootstrap ↔ recorder;
- instrumentation ↔ event sink;
- recorder ↔ trace store;
- analysis service ↔ UI;
- webview ↔ extension host.

Use versioned, typed messages. Avoid passing raw runtime objects across boundaries. Convert values into bounded, serializable snapshots.

## 6. Error handling

- Instrumentation failure should fail closed: application can run without Darrow if safe fallback is configured, but UI must report that capture is incomplete.
- A recorder failure must not silently alter business logic.
- Trace finalization should be attempted on normal exit and best-effort on crash.
- Corrupt or partial traces should be marked partial, not presented as complete.
- Unsupported syntax/module types should be reported with file/reason.
- Never hide application errors behind Darrow errors.

## 7. Future expansion boundaries

Possible later:
- CLI-first workflows.
- Additional IDE hosts.
- Standalone desktop host.
- Browser runtime capture.
- Worker-thread capture.
- More integrations.
- Optional OpenTelemetry import/export.

These are not MVP commitments.

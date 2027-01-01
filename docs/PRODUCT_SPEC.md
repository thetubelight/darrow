# Product specification

Status: **Product direction approved; MVP implemented (see CHANGELOG.md). This document records the intended scope.**

## 1. Product definition

Darrow is a local-first visual program execution understanding and investigation platform, initially for Node.js backend applications.

It records a selected program execution and presents a navigable history of what happened inside the application. Its purpose is to help a developer understand an execution path, investigate unexpected behaviour, and find where and how a failure originated.

A conventional debugger is powerful when the developer already knows where to pause. Darrow is intended to help when the developer does not know where to start investigating.

## 2. Primary user and problem

Primary user: a developer building or maintaining a Node.js backend who can reproduce a behaviour or failure but cannot easily reconstruct the execution path from logs and terminal output.

Typical questions:
1. What executed?
2. Why did this execution path happen?
3. What values were observed along the way?
4. Where did the failure originate, and how did it propagate?
5. Which asynchronous operation was pending, and what happened when it completed?

Darrow must answer through navigable evidence, not unsupported AI interpretation.

## 3. Product principles

- **Evidence before explanation:** show recorded events, source locations and captured values.
- **Progressive disclosure:** start with a readable overview; reveal detail when selected.
- **One execution, connected views:** call hierarchy, timeline and source context are projections of the same trace.
- **Honest incompleteness:** explicitly show what was not recorded, redacted, truncated or unsupported.
- **Local-first privacy:** traces and source stay on the user's machine.
- **Useful defaults:** capture a practical subset automatically; allow opt-in deeper capture.
- **Developer workflow fit:** live inside VS Code for MVP.
- **Low clutter:** no dashboard of redundant charts or vanity metrics.

## 4. MVP capabilities

### 4.1 Execution flow
- Function entry and exit.
- Parent/child call relationships where instrumented and observable.
- Return and thrown outcome.
- Source file and line correlation.
- Navigation from a selected event to original source.

### 4.2 Control flow
- Record supported conditional branch outcomes.
- Record loop iteration/entry/exit information in a compact representation.
- Make the executed path distinguishable from untaken alternatives where the transform can prove the distinction.
- Avoid unbounded event explosions for large loops.

### 4.3 Async execution
- Common async function and `await` suspension/resumption.
- Promise fulfilment and rejection for supported patterns.
- Correlation of async work to its originating request/execution when context propagation is reliable.
- Operation events from supported integrations.
- Explicit unknown/unlinked state where causal relationships cannot be established.

### 4.4 State context
- Function arguments and return values subject to capture policy.
- Selected local-variable snapshots at meaningful events where technically reliable.
- Bounded snapshots, not complete heap snapshots.
- Historical value must represent the time it was captured, not a later mutation.
- Object identity/reference handling may be used to avoid misleading duplicated structures.
- Redacted, omitted, unavailable, truncated and unobserved states must be distinguishable.

### 4.5 Failure investigation
- Exception type/name and safe message.
- Source location where throw/origin was observed.
- Propagation through instrumented application calls.
- Caught versus uncaught outcome where observable.
- Relevant preceding events and values.
- Related failed library operation, if integration data supports the link.

### 4.6 Backend ecosystem operations
Initial representative stack targets:
- Express request lifecycle.
- Mongoose/MongoDB operations.
- JWT sign/verify operation boundaries.
- bcrypt hash/compare operation boundaries.
- Zod or Joi validation.
- native `fetch` and Axios.
- Cloudinary upload operation.

These are priority targets, not claims of current support. Integrations capture operation boundaries and safe metadata, not dependency internals.

## 5. Explicit non-goals for MVP

- CPU profiler, memory profiler, flamegraphs or benchmarking suite.
- Distributed tracing across machines/services.
- Browser-side React component/runtime tracing.
- Full heap snapshots, every variable, or exhaustive line-by-line recording.
- Arbitrary rewind/re-execution/time-travel debugger.
- AI-generated root cause or code fixes.
- Production always-on monitoring.
- Hosted dashboards, accounts, collaboration or team management.
- Cloud trace storage or remote ingestion.
- Standalone desktop application.
- Guaranteed support for every Node.js library, framework or language feature.

## 6. Target environment

- Initial runtime: Node.js.
- Initial source language: JavaScript.
- TypeScript support follows once source mapping and runtime transformation are proven.
- Initial developer interface: VS Code extension with custom webview investigation workspace.
- Initial target: local development and reproducible debugging sessions, not production fleet monitoring.
- Module systems: CommonJS and ESM are both goals, but support must be validated independently.
- Windows is a required development/test platform for the project owner; cross-platform support should be designed in.

Exact Node.js and VS Code minimum versions must be selected after the feasibility spike and pinned in compatibility documentation. Do not assume a recent experimental Node hook is universally available.

## 7. Product success criteria

A developer can:
- Start and stop a recording explicitly.
- Reproduce a backend request or run.
- Open the resulting execution in VS Code.
- Navigate from request/entry point through nested application calls.
- Understand recorded branch outcomes and common async suspension/resumption.
- Inspect safe, time-correct values.
- Identify a failure origin and follow its observed propagation.
- Jump to original source.
- Understand which parts of the execution were not captured.

Quality matters more than raw feature count. A smaller reliable capture is preferable to a broad but misleading trace.

## 8. Non-functional requirements

- No mandatory internet connection after installation.
- No paid infrastructure or paid dependency.
- No telemetry or upload by default.
- Explicit user-controlled recording.
- Bounded CPU, memory, event and storage overhead.
- Trace format versioning and corruption recovery.
- Safe handling of malformed or hostile trace files.
- Accessible, keyboard-navigable UI.
- Source mapping that identifies original code or clearly states mapping failure.
- No semantic changes to the target application under supported instrumentation.

## 9. Product language

Use:
- recording / execution
- event
- observed value
- captured snapshot
- call hierarchy
- async relationship
- operation
- failure origin
- propagation
- unavailable / redacted / truncated / not observed

Avoid:
- “complete replay” unless actual replay is implemented and proven.
- “every variable” or “every line”.
- “root cause detected” when only a failure location is shown.
- “zero overhead”.
- “supports all Node.js apps”.
- “most private” or absolute privacy claims.

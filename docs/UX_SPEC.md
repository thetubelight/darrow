# UX and visual design specification

## 1. Product experience

Darrow should feel like a natural part of the developer's VS Code workflow, not a separate monitoring dashboard or a miniature IDE.

The main interaction is an **execution investigation workspace** opened as an editor tab. Native VS Code APIs provide commands, source navigation and workspace integration. A custom webview provides the rich visual interface.

## 2. Information architecture

Three persistent areas:

### A. Execution navigation (left)
- Recent recordings for the current workspace.
- Recording status and completion state.
- Request/run list when a recording contains multiple executions.
- Call hierarchy.
- Search/filter for functions, events and failures.

### B. Main investigation area (centre)
- Source view with executed path and relevant branch outcomes.
- Timeline or event sequence.
- Selected event navigation.
- Async suspension/resumption markers.
- Failure origin and propagation path.

### C. Context inspector (right)
- Function arguments.
- Return/throw outcome.
- Selected snapshots.
- Operation details.
- Exception details.
- Data-quality indicators.

The three areas are synchronized projections of one selected execution and event. They must not become independent dashboards.

## 3. Default investigation flow

1. User opens a recording.
2. Darrow shows a compact execution summary and any failures.
3. User selects a request/execution.
4. Call hierarchy shows nested application execution.
5. Selecting a function updates source and context inspector.
6. Selecting a branch shows its observed outcome and relevant source.
7. Selecting an async operation shows initiation, pending/resume/completion and related application callsite when known.
8. Selecting a failure shows origin, propagation, preceding context and captured values.
9. “Open Source” navigates to the original file/line in VS Code.

## 4. Visual hierarchy

- Failure state should be noticeable but not alarmist.
- The selected event must be obvious.
- Function hierarchy is the primary navigation anchor.
- Timeline is secondary and should not dominate the screen.
- Use restrained color; avoid rainbow event categories.
- Use VS Code theme tokens and respect light/dark themes.
- Prefer readable labels and whitespace over dense icon-only controls.
- No decorative charts, KPI cards or empty dashboard widgets.

## 5. Interaction rules

- Selecting an event updates all relevant panes.
- Call hierarchy and timeline selection stay synchronized.
- Keyboard navigation is supported.
- Source navigation uses the extension host.
- Filters must never mutate the underlying trace.
- Long values are collapsed and expandable.
- Large event sets use virtualization or pagination.
- Empty states explain what the user can do next.
- Incomplete capture is always visible but not obstructive.

## 6. Data quality UI

Every displayed value/event may carry a quality label:
- Observed
- Derived from instrumentation
- Ambiguous
- Redacted
- Truncated
- Unsupported
- Unavailable
- Not observed

Do not rely on color alone; include text or accessible labels.

## 7. Webview implementation constraints

- Use a custom TypeScript UI. React is a candidate, not an irrevocable decision.
- Communicate with the extension host through a typed, versioned message protocol.
- Treat all webview messages as untrusted.
- Apply a restrictive Content Security Policy.
- Use local bundled resources only; no remote scripts/fonts/CDNs.
- Theme through VS Code CSS variables.
- Persist minimal UI state with the webview state API and extension storage.
- Avoid `retainContextWhenHidden` by default because of memory cost.
- Use accessible labels, keyboard interactions, focus states and reduced-motion support.
- Keep large trace parsing/querying out of the webview main thread.

## 8. Layout adaptation

The workspace must remain useful at narrow widths:
- panes can collapse or resize;
- context inspector can become a drawer;
- timeline can collapse to a compact strip;
- no essential information may be available only through hover.

## 9. Out of scope

- A full source editor replacement.
- A general-purpose dashboard builder.
- A separate application shell in MVP.
- AI chat panel.
- Collaboration/presence.
- Extensive theming system beyond VS Code theme integration.

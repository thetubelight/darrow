# ADR 0001: VS Code-first product host

- Status: Accepted
- Date: 2026-12-22

## Context
The product requires a rich execution investigation workspace, but developers benefit from using it inside the IDE. A native-only extension UI would be too constrained for the planned call hierarchy, timeline, source correlation and context inspector.

## Decision
Ship Darrow initially as a VS Code extension. Use a custom webview for the main investigation workspace and native extension APIs for commands, workspace integration and source navigation.

The frontend must communicate through a typed host interface and must not depend directly on VS Code APIs. Runtime, trace format, analysis and storage remain host-independent.

## Consequences
Positive:
- Integrated developer workflow.
- Custom UI freedom inside VS Code.
- Future alternate hosts remain possible.

Negative:
- Webview lifecycle, security, messaging and performance must be handled carefully.
- VS Code extension packaging and compatibility become MVP responsibilities.

## Not decided
A standalone desktop app is not an MVP target. It may be considered later if there is demonstrated demand.

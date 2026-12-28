# Contributing

## Setup

Refer to (SETUP.md)[docs/SETUP.md].

MongoDB tests need `mongod` on your `PATH`, or its location set in `DARROW_TEST_MONGOD`.

To try the extension, press F5 in VS Code. This opens a development window.

## Core rules

- Recording must not change how the recorded program behaves.
- Never show an inferred value as an observed one.
- Redact sensitive values before saving them, not when displaying them.
- No paid dependency or service may be required.

## Before you start

- Read `AGENTS.md` and the relevant docs.
- Find the milestone your change belongs to and its acceptance criteria.
- Check the existing decision records in `docs/adr/`.
- Stay within the agreed scope.

## While you work

- Keep changes focused.
- Keep the core independent of VS Code.
- Keep the UI independent of its host.
- Test success, failure and unsupported cases.
- Add diagnostics when capture is incomplete.
- Update the docs when behaviour changes.
- Record architectural decisions in `docs/adr/`.

## Adding a dependency

Before adding one, write down:

- why it is needed
- what alternatives you considered
- whether the standard library would be enough
- whether it is a runtime or development dependency
- its licence
- how well it is maintained
- what it costs in bundle size and runtime

## Pull request checklist

- [ ] The change matches the approved milestone.
- [ ] Tests are added or updated, and they pass.
- [ ] The recorded program behaves the same as before.
- [ ] Sensitive values are redacted before they are saved.
- [ ] Event and trace version compatibility has been considered.
- [ ] Performance impact has been measured, where relevant.
- [ ] Accessibility and keyboard use have been considered for UI changes.
- [ ] Documentation is updated.
- [ ] An ADR is added or updated for any architectural change.
- [ ] No secrets, traces, generated output or machine-specific paths are committed.
# Contributing and engineering workflow

## Before coding
- Read `AGENTS.md` and relevant docs.
- Identify the relevant milestone and acceptance criteria.
- Check existing ADRs.
- Do not broaden scope.

## During coding
- Keep changes focused.
- Add tests for success, failure and unsupported cases.
- Keep core independent of VS Code.
- Keep UI host-agnostic.
- Add diagnostics for incomplete capture.
- Update docs when implementation behaviour changes.

## Dependencies
Before adding a dependency, document:
- why it is needed;
- alternatives considered;
- runtime vs development dependency;
- licence;
- maintenance health;
- bundle/runtime cost;
- whether a standard library option is sufficient.

No paid dependency or service may be required.

## Pull request checklist
- [ ] Scope matches approved milestone.
- [ ] Tests added/updated and pass.
- [ ] Application semantics preserved.
- [ ] Sensitive values redacted before persistence.
- [ ] Event/trace version compatibility considered.
- [ ] Performance impact measured where relevant.
- [ ] Accessibility and keyboard interaction considered for UI.
- [ ] Documentation updated.
- [ ] ADR added/updated for architectural change.
- [ ] No secrets, traces, generated output or machine-specific paths committed.

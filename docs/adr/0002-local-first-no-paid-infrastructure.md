# ADR 0002: Local-first and zero mandatory spend

- Status: Accepted
- Date: 2026-12-22

## Context
The project owner will not spend money to build, distribute or use Darrow.

## Decision
Darrow must not require paid APIs, hosted infrastructure, cloud databases, accounts, paid CI, paid developer tools or subscription services.

Core recording, storage, analysis and UI run locally. No source or trace upload, telemetry or remote listener by default.

Use free/open-source dependencies with compatible licences. Use free distribution channels and local test fixtures/mocks.

## Consequences
- Offline-capable after installation.
- Local storage and local process orchestration are required.
- Hosted collaboration and cloud dashboards are out of MVP.
- Optional integrations must not create mandatory paid accounts.
- “Free to use” does not remove the need to review licences and distribution terms.

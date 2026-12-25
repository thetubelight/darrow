# ADR 0007: Webview UI framework remains provisional

- Status: Proposed; not accepted
- Date: 2026-12-22

## Context
The investigation workspace is a complex interactive UI. A TypeScript frontend is appropriate, and React is a candidate.

## Proposal
Build a custom TypeScript webview UI. Evaluate React against a lighter framework or vanilla TypeScript based on:
- component complexity;
- rendering performance for large traces;
- accessibility;
- bundle size;
- developer ergonomics;
- maintenance and free/open-source licence.

## Decision required
Choose after a small UI prototype. Do not treat React as a settled requirement merely because it is familiar.

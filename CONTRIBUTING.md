# Contributing

```
npm ci
npm test          # build and test; MongoDB tests need mongod on PATH or in DARROW_TEST_MONGOD
npm run check     # also runs the stress test and benchmark
```

Press F5 in VS Code to try the extension in a development window.

- Recording must not change how the recorded program behaves.
- Never show an inferred value as an observed one.
- Redact before saving, not at display time.
- Add tests for success and failure. Record architectural decisions in `docs/adr/`.

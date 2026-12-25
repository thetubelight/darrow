# Technical references

These are primary references to consult during implementation. They are not proof that Darrow's proposed design already works. Re-check API status and compatibility when choosing release versions.

## VS Code extension and webview

1. Webview API — custom views, messaging, lifecycle, persistence and security:
   https://code.visualstudio.com/api/extension-guides/webview
2. Webview UX guidelines — when to use webviews, themeability, accessibility:
   https://code.visualstudio.com/api/ux-guidelines/webviews
3. VS Code API reference — webview APIs and panel options:
   https://code.visualstudio.com/api/references/vscode-api

Design implication: use a webview for the custom investigation workspace, but keep it stateless/recoverable, secure and theme-aware. Delegate filesystem/source operations to the extension host.

## Node.js instrumentation and async context

4. Node.js asynchronous context tracking:
   https://nodejs.org/api/async_context.html
5. Node.js module API / customization hooks:
   https://nodejs.org/api/module.html
6. Node.js Inspector API:
   https://nodejs.org/api/inspector.html
7. Chrome DevTools Protocol:
   https://chromedevtools.github.io/devtools-protocol/

Design implication: prefer AsyncLocalStorage for async context propagation. Treat module customization hooks and Inspector as mechanisms requiring version-specific experiments, not assumptions. Inspector-based pauses may perturb execution and should not become the default capture model without evidence.

## Storage

8. SQLite transactions:
   https://www.sqlite.org/lang_transaction.html
9. SQLite Write-Ahead Logging:
   https://www.sqlite.org/wal.html

Design implication: SQLite is a local-storage candidate, not a final decision. WAL permits concurrent readers and a writer on the same host, but requires correct handling of the WAL sidecar and is unsuitable for network filesystems.

## Source transformation and source maps

10. ECMA-426 Source Map specification:
    https://tc39.es/ecma426/
11. TypeScript compiler API:
    https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API
12. Babel parser/traverse/generator documentation:
    https://babeljs.io/docs/

Design implication: choose one AST pipeline after a comparative spike. Source-map correctness and semantic preservation are release gates.

## Security

13. VS Code webview security guidance:
    https://code.visualstudio.com/api/extension-guides/webview#security
14. Node.js security best practices:
    https://nodejs.org/en/learn/getting-started/security-best-practices

## Reference maintenance

- Prefer official primary documentation.
- Record the version/date used when relying on a version-specific behaviour.
- If an API is experimental, release-candidate or deprecated, label it in the relevant ADR.
- Do not copy tutorial code into production without checking current API behaviour and security guidance.

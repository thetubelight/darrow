# Compatibility and support policy

## 1. General rule

Compatibility is declared from tested combinations, not assumed from package names.

Maintain a support matrix with:
- Darrow version;
- Node.js version;
- VS Code version;
- OS;
- module system;
- source language;
- framework/library versions;
- supported capture features;
- known limitations.

## 2. Runtime and Node.js

Node.js is the first runtime. Exact minimum and tested versions are a Phase 0 decision.

Do not make `module.registerHooks()` a hard requirement until its Node version availability, stability level and behaviour across CJS/ESM are validated. Node's module customization hooks have version/stability caveats. Keep a fallback/prototype comparison.

Prefer stable Node APIs. `AsyncLocalStorage` is the preferred context propagation primitive, but verify the exact minimum Node version selected for release.

## 3. Language and source formats

Initial target:
- JavaScript.
- CommonJS and ESM, validated independently.

TypeScript:
- planned after JavaScript source transform and source-map handling are proven.
- must map generated/transpiled positions to original `.ts` locations.
- do not claim full TS support merely because Node can strip types or a transpiler is installed.

Potential later formats:
- JSX/TSX, decorators, experimental syntax and bundler-generated code only after explicit tests.

## 4. VS Code

Use documented extension and webview APIs. The webview is a custom UI surface, not a separate process with unrestricted Node access.

Respect webview lifecycle: hidden webview content may be destroyed. Persist UI state and restore it; do not rely on `retainContextWhenHidden` by default.

## 5. Operating systems

Windows is a required project-owner development platform. Design process launch, path handling, file locking and cleanup portably. Validate Windows first, then Linux and macOS before release.

Avoid shell-specific command construction. Use argument arrays and platform-aware path APIs.

## 6. Adapter support

Each adapter declares:
- exact tested package versions;
- supported Node versions;
- CJS/ESM status;
- supported operation types;
- known limitations.

Unknown versions should degrade gracefully and display a compatibility warning. Do not silently install or modify application dependencies.

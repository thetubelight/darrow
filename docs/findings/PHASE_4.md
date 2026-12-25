# Phase 4 report: VS Code extension

Exit criterion (ROADMAP): a developer can investigate a fixture failure entirely inside VS Code. Met on the
test shop (`examples/shop`): record, send requests, stop, open the failed request, see the line and the missing
value, open the file.

## Added
- `src/extension/`, `src/webview/`, `media/view.css`; commands "Darrow: Open", "Record Program", "Stop Recording".
- Local variable recording (`state.locals`); the line an engine error was raised on; a project digest so a
  folder lists its own recordings.
- `examples/shop`: a test project with three deliberate bugs.

## Checked
Automated: `test/view.test.ts` for what the screen is told. By hand (scripted browser, screenshots) in
code-server 4.151.0 (VS Code 1.151) on Linux: record and stop, dark and light themes, a narrow window,
search, keyboard selection, open in editor.

## Not checked
- Desktop VS Code, Windows and macOS. In particular Stop (Ctrl+C) on Windows.
- A screen reader; high-contrast themes.
- The extension host code has no automated test.

## Limits
- The source view has no syntax colouring ("Open in editor" shows the coloured file).
- Operations have no source line. Lines between recorded points are not marked as run.
- Opening a very large run takes a few seconds (1.6 s for a 145 MB recording).

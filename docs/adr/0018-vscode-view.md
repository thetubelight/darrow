# ADR 0018: How the VS Code view is built (settles ADR 0007)

- Status: Proposed

## Decision
- The webview is plain TypeScript and DOM calls, with no UI framework and no new runtime dependency.
  All recorded text is added as text, never as markup.
- Recordings are read in a worker thread of the extension, so a large one does not freeze the editor.
- The host sends results that are ready to show and paged. The webview works out nothing about a trace.
  This replaces the Phase 1 bridge messages (version 1 had not been released).
- A program is recorded as a VS Code task, so its output and input stay in a terminal. Stop sends Ctrl+C.
- The source view reads the file in the open folder (program files only) and says when it no longer matches.

- A run opens on an Overview (errors, path of the request, timeline); the Code tab shows one function.

## Alternatives
React: more to install and maintain than three panes need. Highlighting in the real editor instead of a
source view: useful later, but it cannot show a recording of a file that has since changed.

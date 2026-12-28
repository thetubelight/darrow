// The VS Code side, run against a small stand-in for the editor. A hidden tab has no page to receive messages.
import assert from 'node:assert/strict';
import Module from 'node:module';
import path from 'node:path';
import { test } from 'node:test';

type Sent = Record<string, any>;

function editor() {
  let endTask: (e: unknown) => void = () => {};
  let openCommand: () => Promise<void> = async () => {};
  const panels: { visible: boolean; sent: Sent[]; receive: (m: unknown) => Promise<void> }[] = [];
  const none = { dispose() {} };
  const vscode = {
    StatusBarAlignment: { Left: 1 }, ViewColumn: { Active: -1, Beside: -2 }, ThemeColor: class {},
    Uri: { joinPath: (...parts: string[]) => parts.join('/') },
    window: {
      createStatusBarItem: () => ({ show() {} }),
      registerWebviewPanelSerializer: () => none,
      showInformationMessage: async () => undefined,
      createWebviewPanel: () => {
        const panel = {
          visible: true, sent: [] as Sent[], receive: async (_: unknown) => {},
          reveal() { panel.visible = true; },
          onDidDispose: () => none,
          webview: {
            options: {}, html: '', cspSource: '', asWebviewUri: (u: string) => u,
            // As in VS Code: nothing arrives while the tab is hidden.
            postMessage: async (m: Sent) => { if (panel.visible) panel.sent.push(m); return panel.visible; },
            onDidReceiveMessage: (run: (m: unknown) => Promise<void>) => { panel.receive = run; return none; },
          },
        };
        panels.push(panel);
        return panel;
      },
    },
    workspace: { workspaceFolders: [], onDidChangeWorkspaceFolders: () => none },
    tasks: { onDidEndTask: (run: (e: unknown) => void) => { endTask = run; return none; } },
    commands: { registerCommand: (name: string, run: () => Promise<void>) => { if (name === 'darrow.open') openCommand = run; return none; } },
  };
  const loader = Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown };
  const load = loader._load;
  loader._load = function (this: unknown, request, ...rest) { return request === 'vscode' ? vscode : load.call(this, request, ...rest); };
  const file = path.join(__dirname, '..', 'src', 'extension', 'extension.js');
  delete require.cache[file];
  try { (require(file) as { activate(c: unknown): void }).activate({ subscriptions: [], extensionUri: 'ext' }); }
  finally { loader._load = load; }
  let id = 0;
  return {
    panels,
    open: () => openCommand(),
    finishRecording: () => endTask({ execution: { task: { definition: { type: 'darrow' } } } }),
    async ask(method: string, params: object = {}): Promise<any> {
      const panel = panels[0]!;
      const mine = ++id;
      await panel.receive({ v: 1, id: mine, method, params });
      return panel.sent.find((m) => m['id'] === mine)?.['result'];
    },
  };
}

test('a tab in the background is told about a new recording when its page loads again', async () => {
  const e = editor();
  await e.open();
  e.panels[0]!.visible = false;
  e.finishRecording();
  e.panels[0]!.visible = true;
  assert.equal((await e.ask('state.get')).latest, true);
  assert.equal((await e.ask('state.get')).latest, undefined, 'only once');
});

test('a visible tab is told at once', async () => {
  const e = editor();
  await e.open();
  e.finishRecording();
  assert.ok(e.panels[0]!.sent.some((m) => m['event'] === 'recordings.latest'));
  assert.equal((await e.ask('state.get')).latest, undefined);
});

test('a place to show is kept for a hidden tab', async () => {
  const e = editor();
  await e.open();
  e.panels[0]!.visible = false;
  // The request comes from the story tab; its reply is not what is being checked.
  await e.ask('recording.reveal', { traceId: 'abc', exec: 2, inv: 3 });
  assert.equal(e.panels[0]!.visible, true);
  assert.deepEqual((await e.ask('state.get')).show, { traceId: 'abc', exec: 2, inv: 3 });
});

// The VS Code side: commands, running the program, opening source, and passing messages to the view.
// It holds no knowledge of what a recording means; that is the worker's job.
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import * as vscode from 'vscode';
import { parseRequest, type Notification, type Request, type Response, type Target } from '../core/bridge';
import type { Done, Job } from './worker';

const VIEW = 'darrow.investigation';
const STORY = 'darrow.story';
const TASK = 'Darrow recording';

class Reader {
  private worker: Worker | undefined;
  private next = 0;
  private readonly waiting = new Map<number, (done: Done) => void>();

  constructor(private readonly folders: () => string[]) {}

  ask(job: { request: Request } | { locate: [string, number, number, number] }): Promise<Done> {
    const id = ++this.next;
    const worker = this.start();
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      worker.postMessage({ ...job, id } satisfies Job);
    });
  }
  private start(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(path.join(__dirname, 'worker.js'), { workerData: { folders: this.folders() } });
    worker.on('message', (done: Done) => { this.waiting.get(done.id)?.(done); this.waiting.delete(done.id); });
    // A recording too large for memory ends the worker, not the editor; the next request starts a new one.
    const lost = (reason: string) => {
      if (this.worker !== worker) return;
      this.worker = undefined;
      for (const [id, resolve] of this.waiting) resolve({ id, ok: false, error: reason });
      this.waiting.clear();
    };
    worker.on('error', (error) => lost(`the recording could not be read (${error.message})`));
    worker.on('exit', () => lost('reading the recording stopped unexpectedly'));
    return (this.worker = worker);
  }
  stop(): void { void this.worker?.terminate(); this.worker = undefined; }
}

export function activate(context: vscode.ExtensionContext): void {
  const folders = () => (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === 'file').map((f) => f.uri.fsPath);
  const reader = new Reader(folders);
  let panel: vscode.WebviewPanel | undefined;
  let running: vscode.TaskExecution | undefined;
  let storyPanel: vscode.WebviewPanel | undefined;
  // A hidden tab has no page, and messages sent to it are lost. What it should show waits here until the page asks.
  let pendingShow: Target | undefined;
  let pendingLatest = false;

  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  context.subscriptions.push(status, { dispose: () => reader.stop() });
  const notify = (message: Notification) => { void panel?.webview.postMessage(message); };
  const showState = () => {
    status.text = running ? '$(record) Darrow is recording — Stop' : '$(record) Record with Darrow';
    status.tooltip = running ? 'Stop the program and save the recording' : 'Run your program and record what it does';
    status.command = running ? 'darrow.stop' : 'darrow.record';
    status.backgroundColor = running ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
    status.show();
    notify({ v: 1, event: 'recording.state', recording: !!running });
  };

  /** The script to record: the setting, the file in the editor, or one the user picks. Remembered per workspace. */
  async function pickScript(folder: vscode.WorkspaceFolder): Promise<string | undefined> {
    const inside = (file: string) => !path.relative(folder.uri.fsPath, file).startsWith('..');
    const configured = vscode.workspace.getConfiguration('darrow', folder.uri).get<string>('script')?.trim();
    if (configured) return path.resolve(folder.uri.fsPath, configured);
    const active = vscode.window.activeTextEditor?.document.uri;
    const candidates: string[] = [];
    const last = context.workspaceState.get<string>('script');
    if (last && fs.existsSync(last)) candidates.push(last);
    if (active?.scheme === 'file' && /\.(c|m)?js$/i.test(active.fsPath) && inside(active.fsPath) && !candidates.includes(active.fsPath)) candidates.push(active.fsPath);
    type Choice = vscode.QuickPickItem & { file?: string };
    const choices: Choice[] = candidates.map((file) => ({ label: path.relative(folder.uri.fsPath, file), ...(file === last && { description: 'recorded last time' }), file }));
    choices.push({ label: 'Choose another file…' });
    const chosen = await vscode.window.showQuickPick(choices, { title: 'Which script starts your program?' });
    if (!chosen) return undefined;
    if (chosen.file) return chosen.file;
    const files = await vscode.window.showOpenDialog({ defaultUri: folder.uri, canSelectMany: false, filters: { JavaScript: ['js', 'cjs', 'mjs'] }, openLabel: 'Record this file' });
    return files?.[0]?.fsPath;
  }

  async function record(): Promise<void> {
    if (running) return;
    if (!vscode.workspace.isTrusted) throw new Error('Recording runs your program, so it needs a trusted workspace.');
    const editor = vscode.window.activeTextEditor?.document.uri;
    const folder = (editor && vscode.workspace.getWorkspaceFolder(editor)) ?? vscode.workspace.workspaceFolders?.[0];
    if (!folder || folder.uri.scheme !== 'file') throw new Error('Open your project folder first, then record.');
    const script = await pickScript(folder);
    if (!script) return;
    await context.workspaceState.update('script', script);
    const settings = vscode.workspace.getConfiguration('darrow', folder.uri);
    const node = settings.get<string>('nodePath')?.trim() || 'node';
    const version = await new Promise<string>((resolve) => execFile(node, ['--version'], { timeout: 10_000 }, (error, stdout) => resolve(error ? '' : stdout.trim())));
    const [major = 0, minor = 0] = version.replace(/^v/, '').split('.').map(Number);
    if (!version) throw new Error(`Node.js was not found ("${node}"). Set "darrow.nodePath" to your node program.`);
    if (major < 22 || (major === 22 && minor < 15)) throw new Error(`Darrow needs Node.js 22.15 or newer; "${node}" is ${version}.`);
    await vscode.workspace.saveAll(false);
    const cli = path.join(__dirname, '..', 'cli', 'main.js');
    const args = [cli, 'run', '--root', folder.uri.fsPath, script, ...(settings.get<string[]>('args') ?? [])];
    const task = new vscode.Task({ type: 'darrow' }, folder, TASK, 'Darrow', new vscode.ProcessExecution(node, args, { cwd: folder.uri.fsPath, env: { DARROW_HOST: 'vscode' } }), []);
    task.presentationOptions = { reveal: vscode.TaskRevealKind.Always, clear: true, focus: false, showReuseMessage: false };
    running = await vscode.tasks.executeTask(task);
    showState();
  }

  /** Ctrl+C first, so the program can shut down as it would in your terminal. */
  function stop(): void {
    const execution = running;
    if (!execution) return;
    const terminal = vscode.window.terminals.find((t) => t.name.includes(TASK));
    if (terminal) terminal.sendText('\u0003', false);
    else execution.terminate();
    setTimeout(() => { if (running === execution) execution.terminate(); }, 5000);
  }

  context.subscriptions.push(vscode.tasks.onDidEndTask((event) => {
    if (event.execution.task.definition.type !== 'darrow') return;
    running = undefined;
    showState();
    if (panel?.visible) notify({ v: 1, event: 'recordings.latest' });
    else {
      pendingLatest = !!panel;
      void vscode.window.showInformationMessage('Darrow saved the recording.', 'Open it').then((choice) => { if (choice) show(); });
    }
  }));

  async function answer(request: Request): Promise<Response> {
    const ok = (result: unknown): Response => ({ v: 1, id: request.id, ok: true, result: result as never });
    const failed = (error: string): Response => ({ v: 1, id: request.id, ok: false, error });
    switch (request.method) {
      case 'state.get': {
        const show = pendingShow;
        const latest = pendingLatest;
        pendingShow = undefined;
        pendingLatest = false;
        return ok({ recording: !!running, hasWorkspace: folders().length > 0, ...(show && { show }), ...(latest && { latest }) });
      }
      case 'story.show': showStory(request.params); return ok(null);
      case 'recording.reveal': {
        if (panel?.visible) notify({ v: 1, event: 'recordings.show', target: request.params });
        else pendingShow = request.params;
        show();
        return ok(null);
      }
      case 'recording.start': await record(); return ok(null);
      case 'recording.stop': stop(); return ok(null);
      case 'source.open': {
        const { traceId, exec, inv, line } = request.params;
        const done = await reader.ask({ locate: [traceId, exec, inv, line] });
        if (!done.ok) return failed(done.error);
        const { file, line: at } = done.result as { file: string; line: number };
        const position = new vscode.Position(at - 1, 0);
        await vscode.window.showTextDocument(vscode.Uri.file(file), { selection: new vscode.Range(position, position), viewColumn: vscode.ViewColumn.Beside, preview: true });
        return ok(null);
      }
      case 'recording.delete': {
        const choice = await vscode.window.showWarningMessage('Delete this recording? This cannot be undone.', { modal: true }, 'Delete');
        if (choice !== 'Delete') return failed('');
        break;
      }
      default: break;
    }
    const done = await reader.ask({ request });
    return done.ok ? ok(done.result) : failed(done.error);
  }

  function render(view: vscode.WebviewPanel, entry: string, styles: readonly string[], data = ''): void {
    const media = vscode.Uri.joinPath(context.extensionUri, 'media');
    const code = vscode.Uri.joinPath(context.extensionUri, 'dist', 'web');
    view.webview.options = { enableScripts: true, localResourceRoots: [media, code] };
    const nonce = randomBytes(16).toString('base64');
    const links = styles.map((name) => `<link rel="stylesheet" href="${view.webview.asWebviewUri(vscode.Uri.joinPath(media, name))}">`).join('');
    const script = view.webview.asWebviewUri(vscode.Uri.joinPath(code, 'webview', entry));
    view.webview.html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${view.webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">${links}<title>Darrow</title></head>
<body><div id="app"${data}></div><script type="module" nonce="${nonce}" src="${script}"></script></body></html>`;
  }

  function listen(view: vscode.WebviewPanel): void {
    view.webview.onDidReceiveMessage(async (message: unknown) => {
      const request = parseRequest(message);
      if (!request) return;
      let response: Response;
      try { response = await answer(request); } catch (error) {
        const text = (error as Error).message;
        if (request.method === 'recording.start') void vscode.window.showErrorMessage(`Darrow: ${text}`);
        response = { v: 1, id: request.id, ok: false, error: text };
      }
      void view.webview.postMessage(response);
    });
  }

  function attach(view: vscode.WebviewPanel): void {
    panel = view;
    render(view, 'main.js', ['view.css']);
    listen(view);
    view.onDidDispose(() => {
      if (panel !== view) return;
      panel = undefined;
      pendingShow = undefined;
      pendingLatest = false;
    });
  }

  /** Without a run (a tab restored after a restart), the page remembers its own. */
  function attachStory(view: vscode.WebviewPanel, run?: Target): void {
    if (storyPanel !== view) {
      storyPanel = view;
      listen(view);
      view.onDidDispose(() => { if (storyPanel === view) storyPanel = undefined; });
    }
    // Both values passed the bridge's checks: an id of letters, digits, _ or -, and a number.
    render(view, 'story.js', ['view.css', 'story.css'], run ? ` data-trace="${run.traceId}" data-exec="${run.exec}"` : '');
  }
  function showStory(run: Target): void {
    const view = storyPanel ?? vscode.window.createWebviewPanel(STORY, 'Darrow: what happened', vscode.ViewColumn.Active);
    attachStory(view, run);
    view.reveal();
  }

  function show(): void {
    if (panel) { panel.reveal(); return; }
    attach(vscode.window.createWebviewPanel(VIEW, 'Darrow', vscode.ViewColumn.Active));
  }

  const command = (name: string, run: () => unknown) => context.subscriptions.push(vscode.commands.registerCommand(name, async () => {
    try { await run(); } catch (error) { void vscode.window.showErrorMessage(`Darrow: ${(error as Error).message}`); }
  }));
  command('darrow.open', show);
  command('darrow.record', record);
  command('darrow.stop', stop);
  context.subscriptions.push(vscode.window.registerWebviewPanelSerializer(STORY, { deserializeWebviewPanel: async (view) => attachStory(view) }));
  context.subscriptions.push(vscode.window.registerWebviewPanelSerializer(VIEW, { deserializeWebviewPanel: async (view) => attach(view) }));
  context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(() => { reader.stop(); notify({ v: 1, event: 'recordings.changed' }); }));
  showState();
}

export function deactivate(): void {}

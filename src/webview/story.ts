// The "failure story" tab. It only lays out what the host sends; all recorded text is placed as text.
import type { Method, Requests, Response, StoryStep } from '../core/bridge';

interface Saved { traceId: string; exec: number; open?: number[] }
declare function acquireVsCodeApi(): { postMessage(m: unknown): void; getState(): Saved | undefined; setState(s: Saved): void };
const vscode = acquireVsCodeApi();

let nextId = 0;
const waiting = new Map<number, { resolve(value: never): void; reject(error: Error): void }>();
function ask<M extends Method>(method: M, params: Requests[M]['params']): Promise<Requests[M]['result']> {
  const id = ++nextId;
  vscode.postMessage({ v: 1, id, method, params });
  return new Promise((resolve, reject) => waiting.set(id, { resolve, reject }));
}
window.addEventListener('message', (event: MessageEvent) => {
  const message = event.data as Response;
  const pending = waiting.get(message.id);
  waiting.delete(message.id);
  if (message.ok) pending?.resolve(message.result as never);
  else pending?.reject(new Error(message.error));
});

function h<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, ...children: (Node | string | false | undefined)[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.append(...children.filter((c): c is Node | string => !!c));
  return element;
}
function button(text: string, className: string, click: () => void): HTMLButtonElement {
  const b = h('button', className, text);
  b.type = 'button';
  b.addEventListener('click', click);
  return b;
}

const app = document.getElementById('app')!;
const fromPage = app.dataset['trace'] ? { traceId: app.dataset['trace'], exec: Number(app.dataset['exec']) } : undefined;
const target = fromPage ?? vscode.getState();
const problem = h('p', 'problem');
problem.setAttribute('role', 'alert');
const report = (error: Error) => { problem.textContent = error.message; };

const SHAPES = { normal: 'M4.5 8.3l2.4 2.4 4.6-5', bad: 'M5.3 5.3l5.4 5.4M10.7 5.3l-5.4 5.4', muted: 'M5 8h6' };
/** The round status mark at the start of a block. */
function mark(tone: StoryStep['tone']): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', `mark ${tone}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', tone === 'bad' ? 'went wrong' : tone === 'muted' ? 'note' : 'done');
  const circle = document.createElementNS(ns, 'circle');
  for (const [k, v] of [['cx', '8'], ['cy', '8'], ['r', '7']] as const) circle.setAttribute(k, v);
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', SHAPES[tone]);
  svg.append(circle, path);
  return svg;
}

/** One step as a block that folds, in the manner of a build log. */
function block(step: StoryStep, run: Saved): HTMLDetailsElement {
  const actions = h('div', 'actions',
    step.inv !== undefined && step.line !== undefined && button(`Open ${step.where}`, 'link', () => void ask('source.open', { ...run, inv: step.inv!, line: step.line! }).catch(report)),
    step.inv !== undefined && button('Show in recording', 'link', () => void ask('recording.reveal', { ...run, inv: step.inv! }).catch(report)));
  const took = step.facts.find(([k]) => k === 'Took')?.[1];
  const facts = step.facts.filter(([k]) => k !== 'Took');
  const code = step.code !== undefined && h('div', 'code-line',
    step.line !== undefined && h('span', 'number', String(step.line)), h('code', '', step.code.trim()));
  return h('details', `step ${step.tone}`,
    h('summary', '', mark(step.tone), h('h2', '', step.title), took !== undefined && h('span', 'elapsed', took)),
    h('div', 'body',
      h('p', '', step.text), code,
      facts.length > 0 && h('details', 'facts', h('summary', '', 'Recorded details'), h('dl', '', ...facts.flatMap(([k, v]) => [h('dt', '', k), h('dd', '', v)]))),
      actions));
}

async function load(run: Saved): Promise<void> {
  const before = vscode.getState();
  const kept = before && before.traceId === run.traceId && before.exec === run.exec ? before.open : undefined;
  const view = await ask('story.open', run);
  const blocks = view.steps.map((s) => block(s, run));
  // Only what needs reading starts open. What the reader opens stays open when the tab is left and come back to.
  view.steps.forEach((s, i) => { blocks[i]!.open = kept ? kept.includes(i) : s.tone === 'bad' || s.open === true; });
  const all = button('', 'link', () => {
    const open = blocks.some((b) => !b.open);
    for (const b of blocks) b.open = open;
  });
  const remember = () => {
    all.textContent = blocks.every((b) => b.open) ? 'Collapse all' : 'Expand all';
    vscode.setState({ traceId: run.traceId, exec: run.exec, open: blocks.flatMap((b, i) => (b.open ? [i] : [])) });
  };
  for (const b of blocks) b.addEventListener('toggle', remember);
  remember();
  // The first step marked as going wrong that points at a line is where to look.
  const at = view.steps.findIndex((s) => s.tone === 'bad' && s.where !== undefined);
  const failed = view.steps.some((s) => s.tone === 'bad');
  app.replaceChildren(
    h('div', 'top', mark(failed ? 'bad' : 'normal'), h('div', '', h('h1', '', view.title), h('p', 'summary', view.summary))),
    h('div', 'tools',
      h('span', 'count', `${blocks.length} step${blocks.length === 1 ? '' : 's'}`),
      at >= 0 && button(`Go to the error: ${view.steps[at]!.where}`, 'link', () => { blocks[at]!.open = true; blocks[at]!.scrollIntoView({ block: 'center' }); }),
      all),
    problem,
    h('div', 'blocks', ...blocks),
    button('Show full recording', 'primary', () => void ask('recording.reveal', run).catch(report)),
    h('footer', '', ...view.notes.map((n) => h('p', '', n))));
}
if (target) void load(target).catch((error: Error) => { app.replaceChildren(problem); report(error); });

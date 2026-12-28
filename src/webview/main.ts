// The investigation screen. It arranges what the host sends and works out nothing about the recording itself.
// All recorded text is put on the page as text, never as markup.
import type {
  CallDetail, CallRow, ErrorView, ExecutionRow, ExecutionView, LineMark, Method, Page, PlaceRow, RecordingRow, Requests, Response, StepItem,
  Notification, StageRow, Target, TimelineRow, TreeItem,
} from '../core/bridge';
import type { Value } from '../core/values';

interface Saved { traceId?: string; exec?: number; inv?: number }
declare function acquireVsCodeApi(): { postMessage(m: unknown): void; getState(): Saved | undefined; setState(s: Saved): void };
const vscode = acquireVsCodeApi();

// ---- talking to the host ----
let nextId = 0;
const waiting = new Map<number, { resolve(value: never): void; reject(error: Error): void }>();
function ask<M extends Method>(method: M, params: Requests[M]['params']): Promise<Requests[M]['result']> {
  const id = ++nextId;
  vscode.postMessage({ v: 1, id, method, params });
  return new Promise((resolve, reject) => waiting.set(id, { resolve, reject }));
}
window.addEventListener('message', (event: MessageEvent) => {
  const message = event.data as Response | Notification;
  if ('event' in message) { void notified(message); return; }
  const pending = waiting.get(message.id);
  waiting.delete(message.id);
  if (!pending) return;
  if (message.ok) pending.resolve(message.result as never);
  else pending.reject(new Error(message.error));
});

// ---- building elements ----
type Child = Node | string | false | undefined | null;
interface Attrs { class?: string; title?: string; click?: (e: MouseEvent) => void; [name: string]: unknown }
function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === undefined || value === false) continue;
    if (name === 'class') element.className = String(value);
    else if (name === 'click') element.addEventListener('click', value as EventListener);
    else element.setAttribute(name, value === true ? '' : String(value));
  }
  element.append(...children.filter((c): c is Node | string => !!c || c === ''));
  return element;
}
const button = (text: string, click: () => void, attrs: Attrs = {}) => h('button', { type: 'button', ...attrs, click: () => click() }, text);
const fill = (element: Element, ...children: Child[]) => element.replaceChildren(...children.filter((c): c is Node | string => !!c));

// ---- what is on screen ----
let recordings: readonly RecordingRow[] = [];
let traceId: string | undefined;
let exec: number | undefined;
let inv: number | undefined;
/** The centre shows either the whole run or one function's code. */
let mode: 'overview' | 'code' = 'overview';
let execution: ExecutionView | undefined;
let gaps: readonly string[] = [];
let recording = false;
let showAll = false;
let failedRunsOnly = false;
/** Guards against a slow answer overwriting a newer choice. */
let generation = 0;

const recordingSelect = h('select', { 'aria-label': 'Recording' });
const allProjects = h('input', { type: 'checkbox' });
const recordButton = button('Record', () => { void ask(recording ? 'recording.stop' : 'recording.start', {}).catch(report); }, { class: 'primary' });
const deleteButton = button('Delete', () => void remove(), { class: 'quiet', title: 'Delete this recording' });
const banner = h('div', { class: 'banner', role: 'alert', hidden: true });
const runs = h('div', { class: 'runs', role: 'listbox', 'aria-label': 'Requests and runs' });
const runsFailed = h('input', { type: 'checkbox' });
const searchBox = h('input', { type: 'search', placeholder: 'Find a function', 'aria-label': 'Find a function' });
const searchFailed = h('input', { type: 'checkbox' });
const tree = h('div', { class: 'tree', role: 'tree', 'aria-label': 'Calls' });
const found = h('div', { class: 'found', hidden: true });
const centre = h('main', {});
const inspector = h('aside', { 'aria-label': 'Details' });

fill(document.getElementById('app')!,
  h('header', {},
    recordingSelect,
    button('Refresh', () => void load(traceId), { class: 'quiet', title: 'Look for new recordings' }),
    deleteButton,
    h('label', { class: 'check' }, allProjects, 'All projects'),
    h('span', { class: 'space' }),
    recordButton),
  banner,
  h('div', { class: 'columns' },
    h('nav', { 'aria-label': 'Recording' },
      h('div', { class: 'title' }, h('h2', {}, 'Requests and runs'), h('label', { class: 'check' }, runsFailed, 'Failed only')),
      runs,
      h('div', { class: 'title' }, h('h2', {}, 'Calls')),
      h('div', { class: 'find' }, searchBox, h('label', { class: 'check' }, searchFailed, 'Failures')),
      found, tree),
    centre, inspector));

function report(error: unknown): void {
  const text = error instanceof Error ? error.message : String(error);
  if (!text) return; // the user cancelled
  fill(banner, h('span', {}, text), button('Dismiss', () => { banner.hidden = true; }, { class: 'quiet' }));
  banner.hidden = false;
}
const remember = () => vscode.setState({ ...(traceId !== undefined && { traceId }), ...(exec !== undefined && { exec }), ...(inv !== undefined && { inv }) });

// ---- recordings ----
async function load(wanted?: string): Promise<void> {
  try {
    recordings = await ask('recordings.list', { all: allProjects.checked });
    fill(recordingSelect, ...recordings.map((r) => h('option', { value: r.traceId },
      `${r.entry} · ${new Date(r.startedAtMs).toLocaleString()}${r.failedExecutions ? ` · ${r.failedExecutions} failed` : ''}`)));
    const chosen = recordings.find((r) => r.traceId === wanted) ?? recordings[0];
    recordingSelect.disabled = deleteButton.disabled = !chosen;
    document.body.classList.toggle('none', !chosen);
    if (!chosen) return empty();
    recordingSelect.value = chosen.traceId;
    await openRecording(chosen.traceId, chosen.traceId === traceId ? exec : undefined, chosen.traceId === traceId ? inv : undefined);
  } catch (error) { report(error); }
}
function empty(): void {
  traceId = exec = inv = undefined;
  execution = undefined;
  fill(runs); fill(tree); fill(inspector);
  fill(centre, h('div', { class: 'empty' },
    h('h1', {}, 'No recordings yet'),
    h('p', {}, 'Press Record, use your program the way that shows the problem, then press Stop.'),
    button('Record', () => { void ask('recording.start', {}).catch(report); }, { class: 'primary' })));
}
async function openRecording(id: string, wantedExec?: number, wantedInv?: number): Promise<void> {
  const mine = ++generation;
  const opened = await ask('recording.open', { traceId: id });
  if (mine !== generation) return;
  traceId = id;
  gaps = opened.gaps;
  failedRunsOnly = runsFailed.checked = false;
  const rows = opened.executions.items;
  const target = rows.find((r) => r.exec === wantedExec) ?? rows.find((r) => r.failed) ?? rows.find((r) => r.trigger === 'http_request') ?? rows[0];
  drawRuns(opened.executions, false);
  // A wanted run may be beyond the first page of the list.
  const open = wantedExec ?? target?.exec;
  if (open !== undefined) await openExecution(open, open === wantedExec ? wantedInv : undefined);
  else {
    execution = undefined; exec = inv = undefined;
    fill(tree); fill(inspector, about());
    fill(centre, h('div', { class: 'empty' },
      h('h1', {}, 'Nothing was recorded'),
      h('p', {}, 'Darrow did not see any of your functions run.'),
      gaps.length > 0 && h('ul', {}, ...gaps.map((g) => h('li', {}, g))),
      h('p', { class: 'hint' }, 'Record the JavaScript file that runs your code. Code started by another tool, such as npm or nodemon, is not recorded.')));
  }
}
async function remove(): Promise<void> {
  if (!traceId) return;
  try { await ask('recording.delete', { traceId }); traceId = undefined; await load(); } catch (error) { report(error); }
}

// ---- requests and runs ----
function drawRuns(page: Page<ExecutionRow>, append: boolean): void {
  const rows = page.items.map((r) => {
    const status = r.failed ? (r.httpStatus ? `${r.httpStatus} failed` : 'failed') : r.finished ? (r.httpStatus ? String(r.httpStatus) : 'ok') : r.trigger === 'main' ? 'still running' : 'did not finish';
    const label = r.trigger === 'main' ? `${r.label} (main run)` : r.trigger === 'callback' ? `${r.label} (timer or event)` : r.label;
    return h('button', {
      type: 'button', role: 'option', class: `row run${r.failed ? ' failed' : ''}`, 'data-exec': r.exec, 'aria-selected': String(r.exec === exec),
      title: `${label}\n${status} · ${r.calls} calls · ${r.time}`, click: () => void openExecution(r.exec).catch(report),
    }, h('span', { class: 'name' }, label), h('span', { class: 'status' }, status), h('span', { class: 'meta' }, r.time));
  });
  const next = page.next;
  const more = next !== undefined && button('Show more', () => {
    void ask('executions.page', { traceId: traceId!, failedOnly: failedRunsOnly, cursor: next }).then((p) => { (more as HTMLElement).remove(); drawRuns(p, true); }, report);
  }, { class: 'more' });
  if (!append) fill(runs, !rows.length && h('p', { class: 'hint' }, 'Nothing here.'));
  runs.append(...rows, ...(more ? [more] : []));
}
runsFailed.addEventListener('change', () => {
  failedRunsOnly = runsFailed.checked;
  void ask('executions.page', { traceId: traceId!, failedOnly: failedRunsOnly }).then((p) => drawRuns(p, false), report);
});

async function openExecution(wanted: number, wantedInv?: number): Promise<void> {
  const mine = ++generation;
  const view = await ask('execution.open', { traceId: traceId!, exec: wanted });
  if (mine !== generation) return;
  execution = view;
  exec = wanted;
  inv = undefined;
  for (const row of runs.querySelectorAll<HTMLElement>('.run')) row.setAttribute('aria-selected', String(Number(row.dataset['exec']) === wanted));
  searchBox.value = ''; searchFailed.checked = false; found.hidden = true; tree.hidden = false;
  fill(tree, ...treeNodes(view.roots, null, 1));
  if (!view.roots.items.length) fill(tree, h('p', { class: 'hint' }, 'None of your functions ran.'));
  // The whole run first; one function's code is one click away.
  if (wantedInv !== undefined) await openCall(wantedInv);
  else {
    drawOverview();
    await unfold(tree, 1, { left: 12 });
  }
}
/** Opens the first two levels, and below them only the calls that lead to a failure. */
async function unfold(within: Element, level: number, budget: { left: number }): Promise<void> {
  const mine = generation;
  for (const row of within.querySelectorAll<Toggling>(':scope > .node > .call, :scope > [role=group] > .node > .call')) {
    if (mine !== generation || budget.left <= 0) return;
    if (level > 2 && !row.classList.contains('bad') && !row.classList.contains('failed')) continue;
    if (!row.hasAttribute('aria-expanded')) continue;
    budget.left--;
    await row.toggle?.(true);
    await unfold(row.nextElementSibling!, level + 1, budget);
  }
}

// ---- the whole run ----
function tabs(): HTMLElement {
  const tab = (name: typeof mode, text: string, act: () => void) =>
    h('button', { type: 'button', role: 'tab', class: 'tab', 'aria-selected': String(mode === name), click: act }, text);
  return h('div', { class: 'tabs', role: 'tablist' },
    tab('overview', 'Overview', () => { generation++; drawOverview(); }),
    tab('code', 'Code', () => {
      // Back to the function last looked at, otherwise to where the trouble started.
      const target = inv ?? execution!.errors.find((e) => e.origin?.inv !== undefined)?.origin?.inv ?? execution!.timeline.rows.find((r) => r.inv !== undefined)?.inv;
      if (target !== undefined) void openCall(target).catch(report);
    }));
}
function drawOverview(): void {
  mode = 'overview';
  inv = undefined;
  remember();
  for (const row of tree.querySelectorAll('[aria-selected]')) row.setAttribute('aria-selected', 'false');
  const view = execution!;
  const { row, response } = view;
  const selected = h('section', { hidden: true });
  fill(centre,
    tabs(),
    h('div', { class: 'heading' },
      h('h1', {}, row.label, h('span', { class: `outcome ${row.failed ? 'bad' : ''}` }, row.httpStatus ? String(row.httpStatus) : row.failed ? 'failed' : row.finished ? 'ok' : row.trigger === 'main' ? 'still running' : 'did not finish')),
      h('p', { class: 'hint' }, [view.route && `Route ${view.route}`, `took ${row.time}`, `${row.calls} function call${row.calls === 1 ? '' : 's'}`].filter(Boolean).join(' · '))),
    ...failureCards(view),
    view.stages.length > 0 && h('section', {}, h('h2', {}, 'Path of the request'), requestPath(view.stages, response)),
    h('section', {}, h('h2', {}, 'Timeline'),
      view.timeline.rows.length
        ? quietTimeline(view.timeline.rows, (item) => {
          fill(selected, h('h2', {}, 'Selected'), h('p', {}, item.label), h('p', { class: item.tone }, item.outcome), item.time !== undefined && h('p', { class: 'hint' }, `Took ${item.time}`));
          selected.hidden = false;
        })
        : h('p', { class: 'hint' }, 'None of your functions ran.'),
      view.timeline.cut && h('p', { class: 'hint' }, 'Only the first part is drawn. Use the call list on the left for the rest.'),
      view.timeline.rows.length > 0 && h('p', { class: 'hint' }, `Each bar starts when the work started and is as long as it ran, out of ${view.timeline.total}. Bars that overlap ran at the same time.`)));
  fill(inspector,
    response && h('section', {}, h('h2', {}, 'Response'), h('p', { class: response.status >= 400 ? 'bad' : '' }, `Status ${response.status}`),
      response.by && h('p', { class: 'hint' }, 'Sent by ', link(response.inv, response.by))),
    selected,
    h('section', {}, h('p', { class: 'hint' }, 'Choose a function to see its code, inputs and what it returned.')),
    about());
  centre.scrollTop = 0;
}
/** The error cards, with the way to the plain-language story on the first of them. */
function failureCards(view: ExecutionView): HTMLElement[] {
  const cards = errorCards(view.errors);
  const story = explain(view);
  if (!story) return cards;
  if (!cards.length) return [h('div', { class: 'alone' }, story)];
  cards[0]!.append(h('div', { class: 'actions' }, story));
  return cards;
}
/** Offered only where something went wrong. */
function explain(view: ExecutionView): HTMLElement | false {
  if (!view.row.failed && !view.errors.length && (view.row.httpStatus ?? 0) < 400) return false;
  return button('Explain what happened', () => { void ask('story.show', { traceId: traceId!, exec: exec! }).catch(report); }, { class: 'primary' });
}
/** The stages of a request, left to right, ending with the response. */
function requestPath(stages: readonly StageRow[], response: ExecutionView['response']): HTMLElement {
  return h('ol', { class: 'stages' },
    ...stages.map((s) => h('li', { class: `${s.tone}${s.yours ? '' : ' library'}` },
      h(s.inv === undefined ? 'div' : 'button', { class: 'stage', title: s.outcome, ...(s.inv !== undefined && { type: 'button', click: () => void openCall(s.inv!).catch(report) }) },
        h('span', { class: 'name' }, s.name),
        h('span', { class: 'meta' }, `${s.yours ? '' : 'library '}${s.role}`),
        s.tone !== 'normal' && h('span', { class: `why ${s.tone}` }, s.outcome)))),
    !!response && h('li', { class: response.status >= 400 ? 'bad' : '' }, h('div', { class: 'stage' }, h('span', { class: 'name' }, `Response ${response.status}`))));
}
/** The unnamed callbacks of `new Promise` say nothing by themselves, so they are left out until asked for. */
function quietTimeline(rows: readonly TimelineRow[], choose: (row: TimelineRow) => void): HTMLElement {
  const noise = (r: TimelineRow, i: number) => r.label === 'Promise callback' && r.tone === 'normal' && !r.open && !(rows[i + 1] && rows[i + 1]!.depth > r.depth);
  const kept = rows.filter((r, i) => !noise(r, i));
  const hidden = rows.length - kept.length;
  if (!hidden) return timelineView(rows, choose);
  const box = h('div', {});
  const draw = (all: boolean) => fill(box, timelineView(all ? rows : kept, choose),
    button(all ? 'Hide short Promise callbacks' : `Show ${hidden} short Promise callback${hidden === 1 ? '' : 's'}`, () => draw(!all), { class: 'link below' }));
  draw(false);
  return box;
}
function timelineView(rows: readonly TimelineRow[], choose: (row: TimelineRow) => void): HTMLElement {
  return h('div', { class: 'timeline', role: 'list' }, ...rows.map((r) => {
    if (r.kind === 'more') {
      const more = h('p', { class: 'folded' }, r.label);
      more.style.paddingLeft = `${8 + Math.min(r.depth, 12) * 14}px`;
      return more;
    }
    const bar = h('span', { class: `bar ${r.kind} ${r.tone}${r.open ? ' open' : ''}` });
    if (r.start !== undefined) { bar.style.left = `${r.start * 100}%`; bar.style.width = `${r.width! * 100}%`; } else bar.hidden = true;
    const name = h('span', { class: 'what' },
      h('span', { class: 'name' }, r.label),
      r.tag !== undefined && h('span', { class: 'tag' }, r.tag),
      // A function's result is in its code view; what a library answered is the point of its row.
      r.kind !== 'call' && h('span', { class: `meta ${r.tone}` }, r.kind === 'stage' && r.tone === 'normal' ? r.tag : r.outcome));
    name.style.paddingLeft = `${Math.min(r.depth, 12) * 14}px`;
    return h('button', {
      type: 'button', role: 'listitem', class: `entry ${r.kind} ${r.tone}`, title: `${r.label}\n${r.outcome}${r.time === undefined ? '' : `\n${r.time}`}`,
      click: () => { if (r.inv !== undefined) void openCall(r.inv).catch(report); else choose(r); },
    }, name, h('span', { class: 'track' }, bar), h('span', { class: 'took' }, r.time ?? ''));
  }));
}

// ---- the call tree ----
function treeNodes(page: Page<TreeItem>, parent: number | null, level: number): HTMLElement[] {
  const nodes = page.items.map((item): HTMLElement => {
    if (item.kind === 'more') return h('p', { class: 'folded' }, item.words);
    if (item.kind === 'operation') {
      return h('div', { class: `row operation ${item.tone}`, role: 'treeitem', tabindex: -1, 'aria-level': level, title: `${item.text}\n${item.outcome}` },
        h('span', { class: 'twist' }), h('span', { class: 'name' }, item.text), h('span', { class: 'meta' }, item.outcome));
    }
    return callNode(item.call, level);
  });
  const next = page.next;
  if (next !== undefined) {
    const more = button('Show more', () => {
      void ask('tree.page', { traceId: traceId!, exec: exec!, inv: parent, all: showAll, cursor: next }).then((p) => more.replaceWith(...treeNodes(p, parent, level)), report);
    }, { class: 'more' });
    nodes.push(more);
  }
  return nodes;
}
function callNode(call: CallRow, level: number): HTMLElement {
  const children = h('div', { role: 'group', hidden: true });
  const twist = h('span', { class: 'twist', 'aria-hidden': 'true' }, call.children ? '▸' : '');
  const row = h('div', {
    class: `row call ${call.tone}${call.failed ? ' failed' : ''}`, role: 'treeitem', tabindex: -1, 'aria-level': level, 'data-inv': call.inv,
    'aria-selected': String(call.inv === inv), ...(call.children && { 'aria-expanded': 'false' }),
    title: `${call.name}(${call.args})\n${call.outcome}${call.during ? `\nstarted while ${call.during} was still running` : ''}`,
  }, twist, h('span', { class: 'name' }, call.name), h('span', { class: 'meta' }, call.tone === 'bad' ? '✗ failed' : call.outcome));
  let loaded = false;
  const toggle = async (open = children.hidden): Promise<void> => {
    if (!call.children) return;
    if (open && !loaded) {
      loaded = true;
      try { fill(children, ...treeNodes(await ask('tree.page', { traceId: traceId!, exec: exec!, inv: call.inv, all: showAll }), call.inv, level + 1)); }
      catch (error) { loaded = false; report(error); return; }
    }
    children.hidden = !open;
    twist.textContent = open ? '▾' : '▸';
    row.setAttribute('aria-expanded', String(open));
  };
  Object.assign(row, { toggle });
  row.addEventListener('click', (event) => {
    if (event.target === twist) { void toggle(); return; }
    void toggle(true);
    void openCall(call.inv).catch(report);
  });
  return h('div', { class: 'node' }, row, children);
}
type Toggling = HTMLElement & { toggle?: (open?: boolean) => Promise<void> };
tree.addEventListener('keydown', (event) => {
  const rows = [...tree.querySelectorAll<Toggling>('[role=treeitem]')].filter((r) => r.offsetParent !== null);
  const at = rows.indexOf(document.activeElement as Toggling);
  const row = rows[at];
  if (!row) return;
  const move = (to: Toggling | undefined) => { if (!to) return; for (const r of rows) r.tabIndex = -1; to.tabIndex = 0; to.focus(); };
  if (event.key === 'ArrowDown') move(rows[at + 1]);
  else if (event.key === 'ArrowUp') move(rows[at - 1]);
  else if (event.key === 'ArrowRight') { if (row.getAttribute('aria-expanded') === 'false') void row.toggle?.(true); else move(rows[at + 1]); }
  else if (event.key === 'ArrowLeft') {
    if (row.getAttribute('aria-expanded') === 'true') void row.toggle?.(false);
    else move(row.closest('[role=group]')?.previousElementSibling as Toggling | undefined);
  } else if (event.key === 'Enter' || event.key === ' ') row.click();
  else return;
  event.preventDefault();
});
/** Opens the branches leading to a call and marks it, as far as they are listed. */
async function reveal(detail: CallDetail): Promise<void> {
  const rowOf = (id: number) => tree.querySelector<Toggling>(`.call[data-inv="${id}"]`);
  for (const step of detail.path) await rowOf(step.inv)?.toggle?.(true);
  for (const row of tree.querySelectorAll('[aria-selected]')) row.setAttribute('aria-selected', 'false');
  for (const row of tree.querySelectorAll<HTMLElement>('[role=treeitem]')) row.tabIndex = -1;
  const row = rowOf(detail.call.inv);
  const target = row ?? tree.querySelector<HTMLElement>('[role=treeitem]');
  if (target) target.tabIndex = 0;
  row?.setAttribute('aria-selected', 'true');
  // What the selected call itself called is the next thing to look at.
  await row?.toggle?.(true);
  row?.scrollIntoView({ block: 'nearest' });
}

// ---- search ----
let searching: ReturnType<typeof setTimeout> | undefined;
function search(): void {
  clearTimeout(searching);
  searching = setTimeout(() => {
    const query = searchBox.value.trim();
    const active = !!query || searchFailed.checked;
    found.hidden = !active;
    tree.hidden = active;
    if (!active || exec === undefined) return;
    void ask('search', { traceId: traceId!, exec, query, failedOnly: searchFailed.checked }).then(({ matches, total }) => {
      fill(found,
        h('p', { class: 'hint' }, total ? `${total} call${total === 1 ? '' : 's'}${total > matches.length ? `, first ${matches.length} listed` : ''}` : 'Nothing found in this request or run.'),
        ...matches.map((c) => h('button', { type: 'button', class: `row call ${c.tone}`, title: `${c.name}(${c.args})\n${c.outcome}\n${c.where}`, click: () => void openCall(c.inv).catch(report) },
          h('span', { class: 'name' }, c.name), h('span', { class: 'meta' }, c.args))));
    }, report);
  }, 200);
}
searchBox.addEventListener('input', search);
searchFailed.addEventListener('change', search);

// ---- one call ----
async function openCall(wanted: number): Promise<void> {
  const mine = ++generation;
  const detail = await ask('call.open', { traceId: traceId!, exec: exec!, inv: wanted });
  if (mine !== generation) return;
  inv = wanted;
  mode = 'code';
  remember();
  drawCall(detail);
  await reveal(detail);
  // In a narrow window the parts are stacked, and the code would otherwise be out of sight.
  if (getComputedStyle(centre.parentElement!).display === 'block') centre.scrollIntoView();
}
const openSource = (of: number, line: number) => void ask('source.open', { traceId: traceId!, exec: exec!, inv: of, line }).catch(report);
const link = (of: number | undefined, text: string) =>
  of === undefined ? h('span', {}, text) : button(text, () => void openCall(of).catch(report), { class: 'link' });
const placeRow = (words: string, p: PlaceRow) => h('div', { class: 'trail' }, h('span', { class: 'label' }, words), link(p.inv, p.name || 'outside your functions'), h('span', { class: 'meta' }, p.where));

function errorCards(errors: readonly ErrorView[]): HTMLElement[] {
  if (!errors.length) {
    return execution?.row.failed
      ? [h('section', { class: 'error' }, h('h2', {}, execution.row.httpStatus ? `Answered with status ${execution.row.httpStatus}` : 'This failed'),
        h('p', {}, 'No error was raised in your code.', ...(execution.response?.by ? [' The response was sent by ', link(execution.response.inv, execution.response.by), '.'] : [])))]
      : [];
  }
  return errors.map((e) => h('section', { class: 'error' },
    h('h2', {}, e.message),
    e.origin ? placeRow(e.origin.words, e.origin) : h('p', { class: 'hint' }, 'Not seen inside any of your functions (top-level code is not recorded).'),
    e.passedThrough.length > 1 && h('div', { class: 'trail' }, h('span', { class: 'label' }, 'Passed up'),
      h('span', {}, ...e.passedThrough.flatMap((p, i) => [i ? ' → ' : '', link(p.inv, p.name)]))),
    ...e.caught.map((c) => placeRow('Caught in', c)),
    e.handler && placeRow('Handled by', e.handler),
    h('div', { class: 'hint' }, e.unhandled ? 'Not caught: this stopped the program.' : e.caught.length || e.handler ? '' : 'No catch block in your code is linked to it.')));
}

function drawCall(detail: CallDetail): void {
  const { call, source } = detail;
  const code = source ? sourceView(source, detail.marks, call.inv) : h('p', { class: 'hint' }, 'The source for this call is not available.');
  const show = (line: number | undefined) => {
    for (const row of code.querySelectorAll('.current')) row.classList.remove('current');
    const row = line === undefined ? null : code.querySelector(`[data-line="${line}"]`);
    row?.classList.add('current');
    row?.scrollIntoView({ block: 'center' });
  };
  const selected = h('section', { hidden: true });
  const steps = h('ol', { class: 'steps' });
  const addSteps = (page: Page<StepItem>) => {
    for (const item of page.items) {
      if (item.kind === 'more') {
        steps.append(h('li', { class: 'folded' }, item.words, button('Show all', () => { showAll = true; void openCall(call.inv).catch(report); }, { class: 'link' })));
        continue;
      }
      const line = item.line;
      const body = item.kind === 'call'
        ? [h('span', { class: 'label' }, 'call'), link(item.call.inv, item.call.name), h('span', { class: `meta ${item.call.tone}` }, item.call.outcome)]
        : [h('span', { class: 'label' }, line === undefined ? '' : `line ${line}`), h('span', { class: item.tone }, item.outcome)];
      const row = h('li', item.kind === 'step' ? {
        class: 'step', tabindex: 0,
        click: () => {
          for (const other of steps.querySelectorAll('.current')) other.classList.remove('current');
          row.classList.add('current');
          show(line);
          fill(selected, h('h2', {}, line === undefined ? 'Selected step' : `Selected: line ${line}`), h('p', { class: item.tone }, item.outcome), ...(item.values ?? []).map(([k, v]) => valueView(k, v)));
          selected.hidden = false;
        },
      } : {}, ...body);
      row.addEventListener('keydown', (e) => { if (e.key === 'Enter') row.click(); });
      steps.append(row);
    }
    const next = page.next;
    if (next !== undefined) {
      const more = h('li', {}, button('Show more steps', () => {
        void ask('steps.page', { traceId: traceId!, exec: exec!, inv: call.inv, all: showAll, cursor: next }).then((p) => { more.remove(); addSteps(p); }, report);
      }, { class: 'more' }));
      steps.append(more);
    }
  };
  addSteps(detail.steps);
  // "Show all" was chosen for the previous view of this call.
  if (showAll && detail.steps.items.some((i) => i.kind === 'more')) {
    fill(steps);
    void ask('steps.page', { traceId: traceId!, exec: exec!, inv: call.inv, all: true }).then(addSteps, report);
  }

  fill(centre,
    tabs(),
    h('div', { class: 'heading' },
      h('div', { class: 'path' }, ...detail.path.flatMap((p) => [link(p.inv, p.name), h('span', { class: 'meta' }, '›')])),
      h('h1', {}, call.name, call.role !== undefined && h('span', { class: 'tag' }, call.role), h('span', { class: `outcome ${call.tone}` }, call.outcome)),
      source && button(`${source.path}:${source.functionLine} · Open in editor`, () => openSource(call.inv, source.functionLine), { class: 'link' })),
    ...failureCards(execution!),
    source?.changed && h('p', { class: 'warning' }, 'This file has changed since it was recorded, so line notes may not match the code shown.'),
    source?.from === 'recorded' && h('p', { class: 'warning' }, 'The file could not be opened, so only the lines kept in the recording are shown.'),
    code,
    h('p', { class: 'hint' }, 'A bar marks lines where something was recorded. Other lines may or may not have run.'),
    h('h2', {}, 'What happened, in order'),
    detail.steps.items.length ? steps : h('p', { class: 'hint' }, 'No steps were recorded inside this call.'));

  fill(inspector,
    h('section', {}, h('h2', {}, 'Inputs'), ...(detail.args.length ? detail.args.map(([k, v]) => valueView(k, v)) : [h('p', { class: 'hint' }, 'No inputs.')])),
    h('section', {}, h('h2', {}, detail.error ? 'Error' : 'Result'),
      detail.error ? valueView('error', detail.error) : detail.result ? valueView('returned', detail.result) : h('p', { class: 'hint' }, call.outcome),
      detail.time !== undefined && h('p', { class: 'hint' }, `Took ${detail.time}`)),
    selected,
    detail.notes.length > 0 && h('section', {}, ...detail.notes.map((n) => h('p', { class: 'hint' }, n))),
    about());
  centre.scrollTop = 0;
  // Bring the function, or the line where it failed, into view inside the code box.
  const bad = detail.marks.find((m) => m.notes.some((n) => n.tone === 'bad'))?.line ?? source?.functionLine;
  const row = bad === undefined ? null : code.querySelector<HTMLElement>(`[data-line="${bad}"]`);
  if (row) code.scrollTop = Math.max(0, row.offsetTop - code.clientHeight / 2);
}

function sourceView(source: NonNullable<CallDetail['source']>, marks: readonly LineMark[], of: number): HTMLElement {
  const byLine = new Map(marks.map((m) => [m.line, m.notes]));
  return h('div', { class: 'code', tabindex: 0, 'aria-label': `Source of ${source.path}` }, ...source.lines.map((text, i) => {
    const line = source.firstLine + i;
    const notes = byLine.get(line);
    return h('div', { class: `line${notes ? ' marked' : ''}${notes?.some((n) => n.tone === 'bad') ? ' bad-line' : ''}${line === source.functionLine ? ' start' : ''}`, 'data-line': line },
      button(String(line), () => openSource(of, line), { class: 'number', title: 'Open this line in the editor' }),
      h('div', { class: 'text' }, h('code', {}, text), notes && h('span', { class: 'notes' }, ...notes.map((n) => h('span', { class: `note ${n.tone}` }, n.text)))));
  }));
}

// ---- values ----
const LABELS: Partial<Record<Value['status'], string>> = {
  redacted: 'Hidden (secret)', truncated: 'Cut short', omitted_by_policy: 'Not kept', unsupported: 'Cannot be shown',
  unavailable: 'Unavailable', not_observed: 'Not recorded', capture_failed: 'Could not be read',
};
const inline = (v: Value): string => {
  if (v.status !== 'captured' && v.status !== 'truncated') return v.className ?? v.type ?? '';
  switch (v.type) {
    case 'string': return JSON.stringify(v.scalar);
    case 'null': case 'undefined': return v.type;
    case 'bigint': return `${v.scalar}n`;
    case 'array': case 'set': return `${v.type === 'set' ? 'Set' : 'Array'}(${v.size ?? v.entries?.length ?? 0})`;
    case 'map': return `Map(${v.size ?? v.entries?.length ?? 0})`;
    case 'object': return v.className ?? (v.entries ? `{ ${v.entries.slice(0, 4).map(([k]) => k).join(', ')}${v.entries.length > 4 || v.status === 'truncated' ? ', …' : ''} }` : '{}');
    case 'reference': return 'the same object again';
    case 'error': return `${v.className ?? 'Error'}: ${v.entries?.find(([k]) => k === 'message')?.[1].scalar ?? ''}`;
    default: return String(v.scalar ?? v.type ?? '');
  }
};
function valueView(name: string, v: Value, depth = 0): HTMLElement {
  const label = LABELS[v.status];
  const head = [h('span', { class: 'key' }, name), h('span', { class: 'value' }, inline(v)), label && h('span', { class: 'tag' }, label)];
  // An error's message is already in its line; only anything more is worth opening.
  if (!v.entries?.length || (v.type === 'error' && v.entries.length === 1)) return h('div', { class: 'leaf' }, ...head);
  const details = h('details', {}, h('summary', {}, ...head));
  // Children are built when first opened: a large value costs nothing until then.
  let built = false;
  const build = () => {
    if (built || !details.open) return;
    built = true;
    details.append(h('div', { class: 'entries' }, ...v.entries!.map(([k, x]) => valueView(k, x, depth + 1)),
      v.size !== undefined && v.size > v.entries!.length && h('p', { class: 'hint' }, `${v.size - v.entries!.length} more were not kept`)));
  };
  details.addEventListener('toggle', build);
  if (depth === 0 && v.entries.length <= 8) { details.open = true; build(); }
  return details;
}

function about(): HTMLElement | false {
  const items = [...(execution?.issues ?? []), ...gaps];
  return items.length > 0 && h('details', { class: 'about' }, h('summary', {}, `About this recording: ${items.length} thing${items.length === 1 ? '' : 's'} not captured`),
    h('ul', {}, ...items.map((i) => h('li', {}, i))));
}

// ---- host notices ----
function setRecording(on: boolean): void {
  recording = on;
  recordButton.textContent = on ? 'Stop recording' : 'Record';
  recordButton.classList.toggle('on', on);
}
async function go(target: Target): Promise<void> {
  // It may belong to another folder than the one open. A new page has no list yet, so ask for it.
  const here = await ask('recordings.list', { all: allProjects.checked });
  if (!here.some((r) => r.traceId === target.traceId)) allProjects.checked = true;
  ({ traceId, exec, inv } = target);
  await load(target.traceId);
}
async function notified(message: Notification): Promise<void> {
  if (message.event === 'recording.state') setRecording(message.recording);
  else if (message.event === 'recordings.show') await go(message.target);
  else await load(message.event === 'recordings.latest' ? undefined : traceId);
}
recordingSelect.addEventListener('change', () => void openRecording(recordingSelect.value).catch(report));
allProjects.addEventListener('change', () => void load(traceId));

const saved = vscode.getState();
traceId = saved?.traceId; exec = saved?.exec; inv = saved?.inv;
void ask('state.get', {}).then(async (s) => {
  setRecording(s.recording);
  if (s.show) await go(s.show);
  else await load(s.latest ? undefined : saved?.traceId);
}).catch(report);

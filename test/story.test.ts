// The plain-language story says only what was recorded.
import test from 'node:test';
import assert from 'node:assert';
import { BRIDGE_VERSION, parseRequest, type StoryView } from '../src/core/bridge';
import { Service } from '../src/extension/service';
import { explainError, story } from '../src/extension/story';
import { project, record, temp } from './support/helpers';

function tell(source: string): StoryView {
  const dir = project({ 'app.js': source });
  const t = record('app.js', dir);
  const service = new Service({ folders: [dir], root: t.home });
  const request = parseRequest({ v: BRIDGE_VERSION, id: 1, method: 'recordings.list', params: { all: false } })!;
  const [recording] = service.handle(request) as unknown as { traceId: string }[];
  return service.handle(parseRequest({ v: BRIDGE_VERSION, id: 2, method: 'story.open', params: { traceId: recording!.traceId, exec: 1 } })!) as StoryView;
}
const all = (view: StoryView) => [view.title, view.summary, ...view.steps.flatMap((s) => [s.title, s.text, s.code ?? '', ...s.facts.flat()])].join('\n');

test('a failure is told from the first function to the line that raised it', () => {
  const view = tell(`
    function find(id) { return id === 1 ? { price: 5 } : null; }
    function lineTotal(item) {
      return item.price;
    }
    function order(ids) { return ids.map((id) => lineTotal(find(id))); }
    order([1, 2]);`);
  assert.match(view.summary, /tried to read “price” on something that was null/);
  const titles = view.steps.map((s) => s.title);
  assert.ok(titles.indexOf('order started') < titles.indexOf('lineTotal hit an error'), titles.join());
  const failed = view.steps.find((s) => s.title === 'lineTotal hit an error')!;
  assert.match(failed.code!, /return item\.price/);
  assert.match(failed.where!, /^app\.js:\d+$/);
  assert.match(all(view), /Nothing handled it/);
});

test('a caught error is reported as caught', () => {
  const view = tell(`
    function parse(text) { return JSON.parse(text); }
    function load() { try { return parse('{'); } catch { return null; } }
    load();`);
  assert.ok(view.steps.some((s) => s.title === 'A catch block ran' && /load/.test(s.text)), all(view));
});

test('a run with no failure does not invent one', () => {
  const view = tell(`function add(a, b) { return a + b; } add(1, 2);`);
  assert.match(view.title, /without a recorded error/);
  assert.ok(view.steps.every((s) => s.tone !== 'bad'));
});

test('secrets stay hidden in the story', () => {
  const view = tell(`
    function login(password) { const token = 'tok-' + password; throw new Error('denied'); }
    login('hunter2-very-secret');`);
  assert.ok(!all(view).includes('hunter2-very-secret'), all(view));
});

test('the new requests are checked like the others, and unusual errors are quoted', () => {
  const request = (method: string, params: object) => parseRequest({ v: BRIDGE_VERSION, id: 1, method, params });
  assert.ok(request('recording.reveal', { traceId: 'abc', exec: 1 }));
  assert.ok(!request('story.show', { traceId: '"><script>', exec: 1 }));
  assert.ok(!request('story.open', { traceId: 'abc', exec: 1, file: '/etc/passwd' }));
  assert.match(explainError('RangeError: too deep'), /RangeError: too deep/);
});

test('a call that gave back the missing value is named', () => {
  const at = { path: 'a.js', line: 1 };
  const base = { parent: null, isAsync: false, args: [], status: 'returned' as const, listedForError: false, failureInside: false, seq: 1, location: at };
  const calls = new Map<number, any>([
    [1, { ...base, inv: 1, name: 'checkout', status: 'threw', failureInside: true, steps: [{ type: 'call', inv: 2 }] }],
    [2, { ...base, inv: 2, parent: 1, name: 'findProduct', result: { status: 'captured', type: 'undefined' }, steps: [] }],
  ]);
  const value = { status: 'captured' as const, type: 'error', className: 'TypeError', entries: [['message', { status: 'captured' as const, type: 'string', scalar: "Cannot read properties of undefined (reading 'price')" }] as const] };
  const x: any = { exec: 1, finished: true, roots: [], calls, errors: [{ errorId: 1, value, origin: { inv: 1, name: 'checkout' }, passedThrough: [], caught: [], unhandled: true }], issues: [], path: [] };
  const view = story({ x, label: 'order', failed: true, finished: true, line: () => undefined });
  assert.match(view.steps.map((s) => s.text).join('\n'), /findProduct returned undefined\./);
});

test('an error handler that received the error is named', () => {
  const at = { path: 'a.js', line: 1 };
  const base = { parent: null, isAsync: false, args: [], listedForError: false, seq: 1, location: at, steps: [] };
  const calls = new Map<number, any>([
    [1, { ...base, inv: 1, name: 'placeOrder', status: 'threw', failureInside: true }],
    [2, { ...base, inv: 2, name: 'handleError', status: 'returned', failureInside: false }],
  ]);
  const value = { status: 'captured' as const, type: 'error', className: 'Error', entries: [] };
  const path = [
    { stepId: 1, role: 'handler', name: 'placeOrder', inv: 1, outcome: 'failed', errorId: 7 },
    { stepId: 2, role: 'error_handler', name: 'handleError', inv: 2, outcome: 'responded' },
  ];
  const x: any = { exec: 1, finished: true, roots: [], calls, errors: [{ errorId: 7, value, origin: { inv: 1, name: 'placeOrder' }, passedThrough: [], caught: [], unhandled: false }], issues: [], path };
  const said = story({ x, label: 'POST /orders', status: 500, failed: true, finished: true, line: () => undefined }).steps.map((s) => s.text).join('\n');
  assert.match(said, /passed it to the error handler handleError\./);
  assert.doesNotMatch(said, /did not link/);
});

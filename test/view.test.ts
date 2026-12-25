// What the VS Code screen is told, checked without VS Code.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { BRIDGE_VERSION, parseRequest, type Method, type Requests } from '../src/core/bridge';
import { Service } from '../src/extension/service';
import { project, record, temp } from './support/helpers';

function ask<M extends Method>(service: Service, method: M, params: Requests[M]['params']): Requests[M]['result'] {
  const request = parseRequest({ v: BRIDGE_VERSION, id: 1, method, params });
  assert.ok(request, `${method} is a valid request`);
  return service.handle(request) as Requests[M]['result'];
}
const SHOP = `
  function find(id) { return id === 2 ? undefined : { price: 5 }; }
  function total(ids) {
    let sum = 0;
    for (const id of ids) {
      sum += find(id).price;
    }
    return sum;
  }
  try { total([1, 2]); } catch {}
  for (let i = 0; i < 500; i++) find(1);`;

test('a failed call arrives with its source line, values and callers', () => {
  const dir = project({ 'shop.js': SHOP });
  const t = record('shop.js', dir);
  const service = new Service({ folders: [dir], root: t.home });
  const [recording] = ask(service, 'recordings.list', { all: false });
  const traceId = recording!.traceId;
  const view = ask(service, 'execution.open', { traceId, exec: 1 });
  const [error] = view.errors;
  assert.deepStrictEqual([error!.origin?.name, error!.origin?.words, error!.origin?.where], ['total', 'Raised in', 'shop.js:6']);
  const detail = ask(service, 'call.open', { traceId, exec: 1, inv: error!.origin!.inv! });
  assert.deepStrictEqual([detail.source?.from, detail.source?.changed], ['file', false]);
  const line = (n: number) => detail.marks.find((m) => m.line === n)!.notes.map((note) => note.text).join(' | ');
  assert.match(line(6), /sum = 5.*throws TypeError/);
  assert.match(line(4), /sum = 0/);
  // Repeats are counted, the rest of a long list is paged.
  assert.ok(view.roots.items.some((i) => i.kind === 'more' && /more calls to find/.test(i.words)));
  const all = ask(service, 'tree.page', { traceId, exec: 1, inv: null, all: true });
  assert.deepStrictEqual([all.items.length, all.next], [200, '200']);
  assert.strictEqual(ask(service, 'search', { traceId, exec: 1, query: 'find', failedOnly: false }).total, 502);
});

test('recordings of other folders are listed only when asked, and a changed file is said to be changed', () => {
  const dir = project({ 'shop.js': SHOP });
  const t = record('shop.js', dir);
  assert.strictEqual(ask(new Service({ folders: [temp()], root: t.home }), 'recordings.list', { all: false }).length, 0);
  assert.strictEqual(ask(new Service({ folders: [temp()], root: t.home }), 'recordings.list', { all: true }).length, 1);
  fs.writeFileSync(path.join(dir, 'shop.js'), '// a new first line\n' + SHOP);
  const service = new Service({ folders: [dir], root: t.home });
  const traceId = ask(service, 'recordings.list', { all: false })[0]!.traceId;
  const inv = ask(service, 'search', { traceId, exec: 1, query: 'total', failedOnly: false }).matches[0]!.inv;
  assert.strictEqual(ask(service, 'call.open', { traceId, exec: 1, inv }).source?.changed, true);
});

test('a tampered recording cannot make the screen read other files', () => {
  const dir = project({ 'shop.js': SHOP, '.env': 'CANARY=outside-program-files' });
  const t = record('shop.js', dir);
  const meta = path.join(t.dir, 'meta.jsonl');
  for (const target of ['.env', '../../etc/passwd']) {
    const original = fs.readFileSync(meta, 'utf8');
    fs.writeFileSync(meta, original.replaceAll('"displayPath":"shop.js"', `"displayPath":"${target}"`));
    fs.rmSync(path.join(t.dir, 'index.json'), { force: true });
    const service = new Service({ folders: [dir], root: t.home });
    const traceId = ask(service, 'recordings.list', { all: true })[0]!.traceId;
    const found = ask(service, 'search', { traceId, exec: 1, query: 'total', failedOnly: false }).matches[0];
    if (found) {
      const detail = ask(service, 'call.open', { traceId, exec: 1, inv: found.inv });
      assert.doesNotMatch(JSON.stringify(detail), /CANARY|root:x:/);
      assert.throws(() => service.locate(traceId, 1, found.inv, 1));
    }
    fs.writeFileSync(meta, original);
  }
});

test('a web request arrives with its path, who answered it and a timeline', () => {
  const dir = project({ 'app.js': `
    const express = require('express');
    const app = express();
    app.use(express.json());
    function guard(req, res, next) { next(); }
    async function lookup() { await null; return undefined; }
    app.get('/things/:id', guard, async function show(req, res) { const thing = await lookup(); res.json({ name: thing.name }); });
    app.use(function onError(error, req, res, next) { res.status(500).end(); });
    const server = app.listen(0, async () => {
      await (await fetch('http://127.0.0.1:' + server.address().port + '/things/4', { headers: { connection: 'close' } })).text();
      server.close();
    });` });
  const t = record('app.js', dir);
  const service = new Service({ folders: [dir], root: t.home });
  const traceId = ask(service, 'recordings.list', { all: false })[0]!.traceId;
  const exec = t.executions.find((e) => e.label === 'GET /things/4')!.exec;
  const view = ask(service, 'execution.open', { traceId, exec });
  assert.strictEqual(view.route, 'GET /things/:id');
  assert.deepStrictEqual(view.stages.map((s) => [s.name, s.role, s.yours, s.tone]), [
    ['jsonParser', 'middleware', false, 'normal'], ['guard', 'middleware', true, 'normal'],
    ['show', 'handler', true, 'bad'], ['onError', 'error handler', true, 'normal'],
  ]);
  assert.deepStrictEqual([view.response?.status, view.response?.by], [500, 'onError']);
  // Each step of the request is its own entry in the call list; what it called is inside it.
  assert.deepStrictEqual(view.roots.items.map((i) => (i.kind === 'call' ? i.call.name : i.kind)), ['guard', 'show', 'onError']);
  assert.deepStrictEqual(view.timeline.rows.map((r) => [r.depth, r.kind, r.label]), [
    [0, 'stage', 'jsonParser'], [0, 'call', 'guard'], [0, 'call', 'show'], [1, 'call', 'lookup'], [0, 'call', 'onError'],
  ]);
  for (const row of view.timeline.rows) {
    assert.ok(row.start! >= 0 && row.width! >= 0 && row.start! + row.width! <= 1 + 1e-9, row.label);
  }
});

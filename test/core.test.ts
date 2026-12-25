import test from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseEvent, parseHeader, isValue, MAX_LINE_BYTES } from '../src/core/validate';
import { canTransition, finalStatus } from '../src/core/lifecycle';
import { planRetention, type ExecutionUsage } from '../src/core/retention';
import { parseRequest } from '../src/core/bridge';
import { TRACES, serialise } from './traces';

const fixtures = path.resolve(__dirname, '..', '..', 'test', 'fixtures');
const lines = (name: string) => readFileSync(path.join(fixtures, `${name}.jsonl`), 'utf8').split(/\r?\n/).filter(Boolean);

test('committed fixtures match their generator and every line validates', () => {
  for (const name of Object.keys(TRACES)) {
    const [header, ...events] = lines(name);
    assert.deepStrictEqual([header, ...events], serialise(name).trim().split('\n'));
    assert.ok(parseHeader(header!).ok);
    for (const line of events) {
      const parsed = parseEvent(line);
      assert.ok(parsed.ok, parsed.ok ? '' : `${parsed.reason}: ${line}`);
    }
  }
});
test('interleaved requests stay separable and a stopped run has no end marker', () => {
  const both = TRACES['two-requests-one-fails']!;
  for (const exec of [1, 2]) assert.strictEqual(new Set(both.filter((e) => e.exec === exec && 'inv' in e).map((e) => (e as { inv: number }).inv)).size, 1);
  assert.ok(!TRACES['stopped-mid-request']!.some((e) => e.kind === 'run.end' || e.kind === 'function.exit'));
});
test('damaged, hostile and future-version input is rejected with a reason', () => {
  const good = JSON.parse(lines('two-requests-one-fails')[1]!);
  const rejects = (line: string) => assert.strictEqual(parseEvent(line).ok, false, line.slice(0, 80));
  rejects('{"kind":');
  rejects('x'.repeat(MAX_LINE_BYTES + 1));
  rejects(JSON.stringify({ ...good, kind: '__proto__' }));
  rejects(JSON.stringify({ ...good, kind: 'function.teleport' }));
  rejects(JSON.stringify({ ...good, seq: -1 }));
  rejects(JSON.stringify({ kind: 'function.enter', seq: 1, t: '1', exec: 1, data: { parent: null, args: [] } }));
  for (const displayPath of ['../../secrets', 'C:\\Users\\a\\x.js', '/etc/passwd', 'src\\..\\..\\x']) {
    rejects(JSON.stringify({ kind: 'run.source', seq: 1, t: '1', exec: 0, data: { source: { sourceId: 1, displayPath }, sites: [] } }));
  }
  const future = parseHeader('{"darrowTrace":true,"schemaVersion":2,"traceId":"a","segment":1}');
  assert.ok(!future.ok && /version 2/.test(future.reason));
});
test('a value cannot collapse into null or nest without bound', () => {
  assert.ok(!isValue(null));
  assert.ok(!isValue({ type: 'string', scalar: 'no status' }));
  let deep: unknown = { status: 'captured' };
  for (let i = 0; i < 20; i++) deep = { status: 'captured', entries: [['k', deep]] };
  assert.ok(!isValue(deep));
});
test('a recording is completed only if the recorder finished', () => {
  const base = { launched: true, eventCount: 5, recorderFinished: true, stoppedByUser: false };
  assert.strictEqual(finalStatus(base), 'completed');
  assert.strictEqual(finalStatus({ ...base, recorderFinished: false }), 'partial');
  assert.strictEqual(finalStatus({ ...base, stoppedByUser: true }), 'partial');
  assert.strictEqual(finalStatus({ ...base, eventCount: 0 }), 'failed');
  assert.ok(!canTransition('partial', 'completed'));
  assert.ok(!canTransition('recording', 'completed'), 'must pass through finalizing');
});

const run = (exec: number, bytes: number, finished = true, failed = false): ExecutionUsage => ({ exec, bytes, finished, failed });
const budget = { maxBytes: 100, runningShare: 0.5 };
test('retention removes whole successful executions first, oldest first, and keeps failures', () => {
  const plan = planRetention([run(0, 5), run(1, 30, true, true), run(2, 30), run(3, 30), run(4, 20)], budget);
  assert.deepStrictEqual(plan.evict, [2, 3]);
  assert.strictEqual(plan.degrade.size, 0);
  assert.deepStrictEqual(planRetention([run(1, 100)], budget).evict, []);
});
test('running executions are never removed; they lose detail instead', () => {
  assert.deepStrictEqual([...planRetention([run(1, 200, false)], budget).degrade], [[1, 'summarised']]);
  assert.deepStrictEqual([...planRetention([run(1, 60, false), run(2, 45, false)], budget).degrade], [[1, 'no_values']]);
  const many = planRetention([run(1, 40, false), run(2, 40, false), run(3, 40, false)], budget);
  assert.deepStrictEqual(many.evict, []);
  assert.deepStrictEqual([...many.degrade.values()], ['no_values', 'no_values', 'no_values']);
});
test('retention holds the budget over a long server session without cutting any execution', () => {
  let kept: ExecutionUsage[] = [];
  for (let exec = 1; exec <= 500; exec++) {
    kept.push(run(exec, 7, true, exec % 100 === 0));
    const plan = planRetention(kept, budget);
    kept = kept.filter((u) => !plan.evict.includes(u.exec));
    assert.ok(kept.reduce((s, u) => s + u.bytes, 0) <= budget.maxBytes);
    assert.ok(kept.some((u) => u.exec === exec), 'the newest execution is always kept');
  }
  assert.deepStrictEqual(kept.filter((u) => u.failed).map((u) => u.exec), [100, 200, 300, 400, 500]);
});
test('the webview can only send allowlisted, well-formed requests', () => {
  const ok = { v: 1, id: 1, method: 'tree.page', params: { traceId: 'abc', exec: 1, inv: null, all: false } };
  assert.ok(parseRequest(ok));
  for (const hostile of [
    null, 'x', { ...ok, v: 2 }, { ...ok, method: 'shell.exec' }, { ...ok, method: 'toString' },
    { ...ok, params: { ...ok.params, extra: 1 } }, { ...ok, params: { ...ok.params, traceId: '../../x' } },
    { v: 1, id: 1, method: 'source.open', params: { traceId: 'a', exec: 1, inv: 1, line: 1, path: '/etc/passwd' } },
    { v: 1, id: 1, method: 'recording.start', params: { entryFile: 'x.js' } },
  ]) assert.strictEqual(parseRequest(hostile), null, JSON.stringify(hostile));
});

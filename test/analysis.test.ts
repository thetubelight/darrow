// Phase 3: recorded events are arranged correctly, and whatever is missing is said, not filled in.
import test from 'node:test';
import assert from 'node:assert';
import type { StoredEvent } from '../src/core/events';
import type { Call, Execution } from '../src/analysis/model';
import { fileNames, reconstruct, siteLookup } from '../src/analysis/reconstruct';
import { cli, node, project, record, type Recorded } from './support/helpers';
import { TRACES } from './traces';

function build(events: readonly StoredEvent[], exec: number): Execution {
  const tables = events.flatMap((e) => (e.kind === 'run.source' ? [e.data] : []));
  return reconstruct(exec, events.filter((e) => e.exec === exec), siteLookup(tables));
}
const shape = (x: Execution) => x.roots.flatMap((s) => (s.type === 'call' ? [x.calls.get(s.inv)!] : []));
const types = (call: Call) => call.steps.map((s) => s.type);
const of = (t: Recorded, exec: number) => reconstruct(exec, t.reader.executionEvents(exec), siteLookup(t.reader.sourceTables()), fileNames(t.reader.sourceTables()));
const named = (x: Execution, name: string) => [...x.calls.values()].filter((c) => c.name === name);

test('interleaved requests are rebuilt separately, with their decisions, waits and error', () => {
  const events = TRACES['two-requests-one-fails']!;
  const ok = build(events, 1);
  const bad = build(events, 2);
  assert.deepStrictEqual(shape(ok).map((c) => [c.name, c.status, types(c)]), [['getOrder', 'returned', ['wait', 'branch']]]);
  assert.deepStrictEqual(ok.errors, []);
  assert.deepStrictEqual(shape(bad).map((c) => [c.name, c.status, types(c), c.failureInside]), [['getOrder', 'threw', ['wait', 'branch', 'throw'], true]]);
  const [error] = bad.errors;
  assert.deepStrictEqual(
    [error!.origin?.kind, error!.origin?.location?.line, error!.origin?.precision, error!.passedThrough.map((p) => p.name), error!.caught, error!.unhandled],
    ['thrown', 5, 'line', ['getOrder'], [], false],
  );
  assert.deepStrictEqual([ok.issues, bad.issues, ok.finished, bad.finished], [[], [], true, true]);
});

test('a recording stopped mid-request shows what was still waiting', () => {
  const x = build(TRACES['stopped-mid-request']!, 1);
  const [call] = shape(x);
  const wait = call!.steps.find((s) => s.type === 'wait');
  assert.deepStrictEqual([x.finished, call!.status, wait?.type === 'wait' && wait.outcome, call!.result], [false, 'waiting', 'pending', undefined]);
});

test('missing records are reported and nothing is invented to fill them', () => {
  const all = TRACES['two-requests-one-fails']!;
  // The function's entry is lost: its other records cannot be attached to anything.
  const lost = build(all.filter((e) => e.kind !== 'function.enter'), 2);
  assert.strictEqual(lost.calls.size, 0);
  assert.match(lost.issues.join('\n'), /not in the recording/);
  // The source table is lost: no names or lines are guessed.
  const unnamed = build(all.filter((e) => e.kind !== 'run.source'), 2);
  assert.deepStrictEqual(shape(unnamed).map((c) => [c.name, c.location]), [['(unknown)', undefined]]);
  assert.match(unnamed.issues.join('\n'), /could not be identified/);
  // The caller is lost: the call is listed on its own, not given to another caller.
  const child = all.map((e) => (e.kind === 'function.enter' ? { ...e, data: { ...e.data, parent: 999 } } : e));
  const orphaned = build(child, 1);
  assert.deepStrictEqual(shape(orphaned).map((c) => c.parent), [null]);
  assert.match(orphaned.issues.join('\n'), /caller's record is missing/);
  // The end of a call is lost.
  const open = build(all.filter((e) => e.kind !== 'function.exit'), 1);
  assert.deepStrictEqual(shape(open).map((c) => [c.status, c.result, c.durationNs]), [['unfinished', undefined, undefined]]);
});

test('work that ran at the same time is marked, work done one after another is not', () => {
  const t = record('a.js', project({ 'a.js': `
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    async function slow() { await wait(30); return 1; }
    async function quick() { await wait(5); return 2; }
    async function together() { return Promise.all([slow(), quick()]); }
    async function inTurn() { await slow(); await quick(); }
    async function main() { await together(); await inTurn(); }
    main();` }));
  const x = of(t, 1);
  assert.deepStrictEqual(named(x, 'slow').map((c) => c.during), [undefined, undefined]);
  assert.deepStrictEqual(named(x, 'quick').map((c) => c.during), ['slow', undefined]);
});

test('a real failure chain keeps the two errors apart and marks the failed path', () => {
  const t = record('a.js', project({ 'a.js': `
    function load() { throw new Error('disk'); }
    function read() { return load(); }
    function app() {
      try { read(); } catch (e) { throw new Error('could not start'); }
    }
    function fine() { return 1; }
    fine();
    app();` }));
  const x = of(t, 1);
  assert.deepStrictEqual(x.errors.map((e) => [e.origin?.name, e.passedThrough.map((p) => p.name), e.caught.map((p) => p.name), e.unhandled]), [
    ['load', ['load', 'read'], ['app'], false],
    ['app', ['app'], [], true],
  ]);
  assert.deepStrictEqual([named(x, 'fine')[0]!.failureInside, named(x, 'app')[0]!.failureInside], [false, true]);
});

test('a crash outside every function is still shown', () => {
  const t = record('a.js', project({ 'a.js': `throw new Error('boom at start');` }));
  assert.deepStrictEqual(t.executions.map((e) => [e.trigger, e.failed]), [['main', true]]);
  const [error] = of(t, 1).errors;
  assert.deepStrictEqual([error?.unhandled, error?.origin], [true, undefined]);
});

test('very deep recursion is rebuilt without overflowing', () => {
  const t = record('a.js', project({ 'a.js': `
    function down(n) { if (n === 0) throw new Error('bottom'); return down(n - 1); }
    try { down(4000); } catch {}
    function after() {} after();` }));
  const x = of(t, 1);
  const calls = named(x, 'down');
  assert.strictEqual(calls.length, 4001);
  assert.ok(calls.every((c) => c.failureInside && c.status === 'threw'));
});

test('repeats in a loop are counted, and the one that differs stays visible', () => {
  const t = record('a.js', project({ 'a.js': `
    function a(i) { return i; }
    function b(i) { return i; }
    async function main() {
      for (let i = 0; i < 100; i++) {
        if (i === 77) { a(-1); }
        a(i); b(i); await null;
      }
    }
    main();` }));
  const shown = node([cli, 'show'], t.home, { DARROW_HOME: t.home }).stdout;
  assert.match(shown, /95 more times: line 6 → no/);
  assert.match(shown, /if \(i === 77\).*→ yes/);
  assert.match(shown, /97 more calls to a like these/);
  assert.match(shown, /96 more calls to b like these/);
  assert.match(shown, /96 more times: waited on line 7/);
  assert.ok(shown.split('\n').length < 40, shown);
});

test('an error raised by the engine points at its line, not only its function', () => {
  const t = record('a.js', project({ 'a.js': `
    function read(order) {
      const x = 1;
      return order.price;
    }
    try { read(undefined); } catch {}` }));
  const x = of(t, 1);
  const [error] = x.errors;
  assert.deepStrictEqual([error!.origin?.kind, error!.origin?.location?.line, error!.origin?.precision], ['first_seen', 4, 'line']);
});

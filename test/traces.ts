/** Deterministic example traces: fixed clock, fixed ids. `test/fixtures/*.jsonl` is generated from these. */
import type { StoredEvent } from '../src/core/events';
import type { Value } from '../src/core/values';

const num = (n: number): Value => ({ status: 'captured', type: 'number', scalar: n });
const text = (s: string): Value => ({ status: 'captured', type: 'string', scalar: s });
type Draft = StoredEvent extends infer E ? (E extends StoredEvent ? Omit<E, 'seq' | 't'> : never) : never;

function number(drafts: Draft[]): StoredEvent[] {
  return drafts.map((d, i) => ({ ...d, seq: i + 1, t: String(1000 * (i + 1)) }) as StoredEvent);
}
const start: Draft = { kind: 'run.start', exec: 0, data: { entry: 'src/server.js', nodeVersion: 'v24.12.0', darrowVersion: '0.1.0', platform: 'win32', profile: 'default', wallTimeMs: 1_798_000_000_000, notRecorded: ['worker threads'] } };
const sources: Draft = {
  kind: 'run.source', exec: 0, data: {
    source: { sourceId: 1, displayPath: 'src/orders.js' },
    sites: [
      { siteId: 1, sourceId: 1, kind: 'function', line: 3, column: 1, name: 'getOrder', isAsync: true },
      { siteId: 2, sourceId: 1, kind: 'await', line: 4, column: 17, name: 'order' },
      { siteId: 3, sourceId: 1, kind: 'branch', line: 5, column: 3 },
      { siteId: 4, sourceId: 1, kind: 'throw', line: 5, column: 16 },
    ],
  },
};
function request(exec: number, inv: number, id: number, found: boolean): Draft[] {
  const error: Value = { status: 'captured', type: 'error', className: 'Error', entries: [['message', text('order not found')]] };
  const common = { exec, inv };
  return [
    { kind: 'execution.start', exec, data: { trigger: 'http_request', label: `GET /orders/${id}` } },
    { ...common, kind: 'function.enter', site: 1, data: { parent: null, args: [['id', num(id)]] } },
    { ...common, kind: 'async.suspend', site: 2, data: { awaiting: 'promise' } },
    { ...common, kind: 'async.resume', site: 2, data: { outcome: 'fulfilled', value: found ? { status: 'captured', type: 'object', entries: [['id', num(id)], ['paymentToken', { status: 'redacted' }]] } : { status: 'captured', type: 'undefined' } } },
    { ...common, kind: 'control.branch', site: 3, data: { taken: !found } },
    ...(found
      ? [{ ...common, kind: 'function.exit', data: { outcome: 'return', value: num(id) } } as Draft]
      : [
        { ...common, kind: 'exception.throw', site: 4, data: { errorId: exec, observedAs: 'throw_statement', value: error } } as Draft,
        { ...common, kind: 'exception.propagate', data: { errorId: exec } } as Draft,
        { ...common, kind: 'function.exit', data: { outcome: 'throw', errorId: exec } } as Draft,
      ]),
    { kind: 'execution.end', exec, data: { failed: !found, httpStatus: found ? 200 : 404 } },
  ];
}
const end: Draft = { kind: 'run.end', exec: 0, data: { status: 'completed', exitCode: 0, signal: null } };

/** Two requests whose events interleave; the second fails. */
function interleaved(): Draft[] {
  const a = request(1, 1, 7, true);
  const b = request(2, 2, 99, false);
  const out: Draft[] = [start, sources];
  for (let i = 0; i < Math.max(a.length, b.length); i++) for (const list of [a, b]) if (list[i]) out.push(list[i]!);
  return [...out, end];
}
export const TRACES: Record<string, StoredEvent[]> = {
  'two-requests-one-fails': number(interleaved()),
  // The process was stopped while the request was still waiting: no exit, no run.end.
  'stopped-mid-request': number([start, sources, ...request(1, 1, 7, true).slice(0, 3)]),
};
export const serialise = (name: string): string =>
  [{ darrowTrace: true, schemaVersion: 1, traceId: name, segment: 1 }, ...TRACES[name]!].map((e) => JSON.stringify(e)).join('\n') + '\n';

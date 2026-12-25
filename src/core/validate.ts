/** Trace files are untrusted input. Everything read from disk passes through here. */
import { SCHEMA_VERSION, type SegmentHeader, type StoredEvent } from './events';
import { VALUE_STATUSES, VALUE_TYPES, type Value } from './values';

export const MAX_LINE_BYTES = 4 * 1024 * 1024;
const MAX_VALUE_DEPTH = 12;
const MAX_ENTRIES = 1000;

export type Parsed<T> = { ok: true; value: T } | { ok: false; reason: string };
const bad = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });

type Check = (v: unknown) => boolean;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str: Check = (v) => typeof v === 'string';
const bool: Check = (v) => typeof v === 'boolean';
const int: Check = (v) => Number.isSafeInteger(v) && (v as number) >= 0;
const nullable = (c: Check): Check => (v) => v === null || c(v);
const optional = (c: Check): Check => (v) => v === undefined || c(v);
const oneOf = (...options: readonly string[]): Check => (v) => typeof v === 'string' && options.includes(v);
const list = (c: Check, max = 100_000): Check => (v) => Array.isArray(v) && v.length <= max && v.every(c);
const shape = (fields: Record<string, Check>): Check => (v) =>
  isObject(v) && Object.entries(fields).every(([key, check]) => check(v[key]));

export function isValue(v: unknown, depth = 0): v is Value {
  if (depth > MAX_VALUE_DEPTH || !isObject(v)) return false;
  return oneOf(...VALUE_STATUSES)(v['status'])
    && optional(oneOf(...VALUE_TYPES))(v['type'])
    && (v['scalar'] === undefined || ['string', 'number', 'boolean'].includes(typeof v['scalar']))
    && optional(int)(v['size']) && optional(str)(v['className']) && optional(int)(v['ref'])
    && optional(list((e) => Array.isArray(e) && e.length === 2 && str(e[0]) && isValue(e[1], depth + 1), MAX_ENTRIES))(v['entries']);
}
const value: Check = (v) => isValue(v);
const site = shape({
  siteId: int, sourceId: int, kind: oneOf('function', 'branch', 'case', 'loop', 'await', 'throw', 'catch', 'assign'),
  line: int, column: int, name: optional(str), isAsync: optional(bool), text: optional(str),
});
const source = shape({
  sourceId: int,
  // A display path is shown and resolved inside the workspace, so it may not leave it.
  displayPath: (v) => typeof v === 'string' && !/^([/\\]|[A-Za-z]:)|(^|[/\\])\.\.([/\\]|$)/.test(v),
});

const DATA: Record<StoredEvent['kind'], Check> = {
  'run.start': shape({ entry: str, nodeVersion: str, darrowVersion: str, platform: str, profile: str, wallTimeMs: int, notRecorded: list(str), projectId: optional(str) }),
  'run.source': shape({ source, sites: list(site) }),
  'run.end': shape({ status: oneOf('completed', 'partial', 'failed'), exitCode: nullable(Number.isSafeInteger), signal: nullable(str) }),
  'execution.start': shape({ trigger: oneOf('http_request', 'main', 'callback'), label: str }),
  'execution.end': shape({ failed: bool, httpStatus: optional(int) }),
  'function.enter': shape({ parent: nullable(int), args: list((a) => Array.isArray(a) && a.length === 2 && str(a[0]) && isValue(a[1]), MAX_ENTRIES), reconstructed: optional(bool) }),
  'function.exit': shape({ outcome: oneOf('return', 'throw'), value: optional(value), errorId: optional(int) }),
  'control.branch': shape({ taken: bool }),
  'control.case': shape({ isDefault: bool }),
  'control.loop.summary': shape({ iterations: int }),
  'state.locals': shape({ values: list((a) => Array.isArray(a) && a.length === 2 && str(a[0]) && isValue(a[1]), MAX_ENTRIES) }),
  'async.suspend': shape({ awaiting: oneOf('promise', 'object', 'value') }),
  'async.resume': shape({ outcome: oneOf('fulfilled', 'rejected'), value: optional(value) }),
  'async.promise.fulfilled': shape({ value }),
  'async.promise.rejected': shape({ errorId: int, value }),
  'operation.start': shape({ opId: int, integration: str, system: str, operation: str, target: optional(list(str, 100)) }),
  'operation.complete': shape({ opId: int, durationNs: str, detail: optional(str), warn: optional(bool) }),
  'request.step': shape({ stepId: int, integration: str, framework: str, role: oneOf('middleware', 'handler', 'error_handler'), name: str, route: optional(str) }),
  'request.step.end': shape({ stepId: int, outcome: oneOf('passed_on', 'responded', 'failed'), durationNs: str, errorId: optional(int), error: optional(value) }),
  'request.response': shape({ status: int, stepId: optional(int) }),
  'operation.fail': shape({ opId: int, durationNs: str, errorId: int, error: value }),
  'diagnostic.adapter_unavailable': shape({ integration: str, reason: str }),
  'exception.throw': shape({ errorId: int, observedAs: oneOf('throw_statement', 'first_seen'), value, at: optional(shape({ sourceId: int, line: int, column: int })) }),
  'exception.propagate': shape({ errorId: int }),
  'exception.catch': shape({ errorId: optional(int) }),
  'exception.unhandled': shape({ errorId: int, value }),
  'diagnostic.unsupported_construct': shape({ sourceId: int, line: nullable(int), reason: str }),
  'diagnostic.instrumentation_gap': shape({ reason: str }),
  'diagnostic.event_dropped': shape({ reason: oneOf('evicted_execution', 'values_omitted', 'calls_summarised'), count: int, executions: optional(list(int)) }),
  'diagnostic.recorder_error': shape({ message: str }),
  'diagnostic.privacy_rules': shape({ total: int, unused: list(str, 1000) }),
};
const NEEDS_INVOCATION = /^(function|control|async|state)\.|^exception\.(throw|propagate|catch)$/;

function json(line: string): unknown {
  if (Buffer.byteLength(line) > MAX_LINE_BYTES) return undefined;
  try { return JSON.parse(line); } catch { return undefined; }
}

export function parseHeader(line: string): Parsed<SegmentHeader> {
  const v = json(line);
  if (!isObject(v) || v['darrowTrace'] !== true) return bad('not a Darrow trace');
  if (v['schemaVersion'] !== SCHEMA_VERSION) {
    return bad(`unsupported trace schema version ${String(v['schemaVersion'])}; this Darrow reads version ${SCHEMA_VERSION}`);
  }
  if (!str(v['traceId']) || !int(v['segment'])) return bad('damaged trace header');
  return { ok: true, value: v as unknown as SegmentHeader };
}

export function parseEvent(line: string): Parsed<StoredEvent> {
  const v = json(line);
  if (!isObject(v)) return bad('unreadable or oversized line');
  const kind = v['kind'];
  if (typeof kind !== 'string' || !Object.hasOwn(DATA, kind)) return bad('unknown event kind');
  if (!int(v['seq']) || !int(v['exec']) || !(typeof v['t'] === 'string' && /^\d+$/.test(v['t']))) return bad(`${kind}: bad envelope`);
  if (NEEDS_INVOCATION.test(kind) && !int(v['inv'])) return bad(`${kind}: missing invocation id`);
  if (!optional(int)(v['inv'])) return bad(`${kind}: bad invocation id`);
  if (!optional(int)(v['site'])) return bad(`${kind}: bad site id`);
  if (!DATA[kind as StoredEvent['kind']](v['data'])) return bad(`${kind}: bad data`);
  return { ok: true, value: v as unknown as StoredEvent };
}

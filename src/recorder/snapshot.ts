// Bounded, side-effect-avoiding, redacting value snapshots. Runs inside the recorded program.
import { types } from 'node:util';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import type { Value, ValueType } from '../core/values';
import type { HideRules } from './rules';

export const SENSITIVE_KEY = /pass(word|wd|phrase)?$|password|passwd|^pwd$|^pw$|secret|token|jwt|authorization|cookie|api[-_]?key|private[-_]?key|credential|connection[-_]?string|signature|signed[-_]?url|session[-_]?id|^otp$|^pin$|^ssn$|(^|[a-z_])hash$/i;
/**
 * `maxTokens` or `token_count` is how much, not a secret, so a number or yes/no under such a name is kept.
 * Text is still hidden, and so is a name that is sensitive without the word "token".
 */
const COUNT_WORD = /^(max|min|num|total|count|limit|length|budget|usage|used|remaining|index)$/;
const WORD_BREAK = /[_\-.$\s]+|(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/;
function countsTokens(name: string): boolean {
  if (SENSITIVE_KEY.test(name.replace(/tokens?/gi, ''))) return false;
  const words = name.split(WORD_BREAK).map((word) => word.toLowerCase());
  return words.some((w) => w === 'tokens' || w === 'maxtokens') || (words.includes('token') && words.some((w) => COUNT_WORD.test(w)));
}
const OMITTED_KEY = /^(headers|rawheaders|env)$/i;
const SECRET_VALUE = [
  /eyJ[\w-]{4,}\.[\w-]{4,}\.[\w-]*/,
  /\bBearer\s+[\w.~+/-]{8,}/i,
  /\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}/,
  /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^/\s:@]{0,100}:[^/\s@]{1,200}@/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /[?&](token|key|secret|signature|sig|password|x-amz-signature)=[^&\s]+/i,
  /\b(sk|pk|rk)_(live|test)_[A-Za-z0-9]{8,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
];
export type Profile = 'default' | 'deep';
const PROFILES = {
  default: { depth: 3, entries: 20, string: 200, nodes: 100 },
  deep: { depth: 5, entries: 50, string: 1000, nodes: 500 },
};
type Limits = (typeof PROFILES)[Profile];
interface State { seen: Map<object, number>; nodes: number }

// Taken at load time, before application code can replace them.
const mapEntries = Map.prototype.entries;
const setValues = Set.prototype.values;
const toISO = Date.prototype.toISOString;
const getTime = Date.prototype.getTime;
const getOwn = Object.getOwnPropertyDescriptor;
const Timeout = (() => { const t = setTimeout(() => {}, 0); clearTimeout(t); return t.constructor as { prototype: object }; })();

const captured = (type: ValueType, scalar?: string | number | boolean): Value =>
  (scalar === undefined ? { status: 'captured', type } : { status: 'captured', type, scalar });

let userRules: HideRules | null = null;
export function setHideRules(rules: HideRules): void { userRules = rules; nameCache.clear(); }
/** 'user' names come from .darrowhide and hide every kind of value. */
type Sensitivity = 'no' | 'built_in' | 'token_count' | 'user';
// Property and parameter names repeat constantly, so each one is classified once.
const nameCache = new Map<string, Sensitivity>();
export function sensitivity(name: string): Sensitivity {
  let known = nameCache.get(name);
  if (known === undefined) {
    known = userRules?.matches(name) ? 'user' : !SENSITIVE_KEY.test(name) ? 'no' : countsTokens(name) ? 'token_count' : 'built_in';
    if (nameCache.size < 5000) nameCache.set(name, known);
  }
  return known;
}
/** Whether a value stored under this name must be hidden. */
export function hides(level: Sensitivity, value: unknown): boolean {
  if (level === 'no' || value === null || value === undefined) return false;
  // A yes/no answer such as `hasPassword` is not itself a secret, unless the user says so.
  if (level === 'user') return true;
  if (level === 'token_count' && (typeof value === 'number' || typeof value === 'bigint')) return false;
  return typeof value !== 'boolean';
}

/**
 * Values already hidden once. The same text turning up under an ordinary name, for example inside an
 * error message or a cache key, is hidden too.
 */
const secrets = new Set<string>();
function remember(text: string): void {
  if (text.length < 6 || text.length > 4000) return;
  secrets.add(text);
  if (secrets.size > 300) secrets.delete(secrets.values().next().value!);
}
export function hide(value: unknown): Value {
  try {
    if (typeof value === 'string') remember(value);
    else if (value !== null && typeof value === 'object' && !types.isProxy(value)) {
      for (const key of Object.keys(value).slice(0, 20)) {
        const d = getOwn(value, key);
        if (d && 'value' in d && typeof d.value === 'string') remember(d.value);
      }
    }
  } catch { /* hiding this one value still works */ }
  return { status: 'redacted' };
}
function isKnownSecret(text: string): boolean {
  for (const secret of secrets) if (text === secret || (secret.length >= 8 && text.includes(secret))) return true;
  return false;
}
export function redactString(text: string, limit: number): Value {
  const scanned = text.length > 10000 ? text.slice(0, 10000) : text;
  // No pattern can match fewer than six characters.
  if (scanned.length >= 6 && (SECRET_VALUE.some((re) => re.test(scanned)) || isKnownSecret(scanned))) return { status: 'redacted' };
  return text.length > limit
    ? { status: 'truncated', type: 'string', scalar: text.slice(0, limit), size: text.length }
    : captured('string', text);
}
/** Data property lookup along the prototype chain without running getters or proxy traps. */
function dataProp(object: object, name: string): unknown {
  for (let o: object | null = object, i = 0; o && i < 5 && !types.isProxy(o); o = Object.getPrototypeOf(o), i++) {
    const d = getOwn(o, name);
    if (d) return 'value' in d ? d.value : undefined;
  }
  return undefined;
}
/** An object's class, read without running its getters. Some libraries compute an error's `name` that way. */
function className(object: object): string | undefined {
  const proto = Object.getPrototypeOf(object) as object | null;
  const ctor = proto ? (getOwn(proto, 'constructor')?.value as unknown) : undefined;
  // The constructor itself may be a Proxy; reading its name would then run a user trap.
  if (typeof ctor !== 'function' || types.isProxy(ctor)) return undefined;
  const name = getOwn(ctor, 'name')?.value as unknown;
  return typeof name === 'string' && name ? name : undefined;
}
function walk(value: unknown, lim: Limits, state: State | null, depth: number): Value {
  if (value === null) return captured('null');
  switch (typeof value) {
    case 'string': return redactString(value, lim.string);
    case 'number': return captured('number', Object.is(value, -0) ? '-0' : Number.isFinite(value) ? value : String(value));
    case 'boolean': return captured('boolean', value);
    case 'bigint': return captured('bigint', String(value).slice(0, lim.string));
    case 'undefined': return captured('undefined');
    case 'symbol': return { status: 'unsupported', type: 'symbol' };
  }
  const object = value as object;
  if (types.isProxy(object)) return { status: 'unsupported', type: 'other', className: 'Proxy' };
  if (typeof object === 'function') return { status: 'unsupported', type: 'function' };
  if (types.isPromise(object)) return { status: 'unavailable', type: 'promise' };
  if (types.isDate(object)) return captured('date', Number.isNaN(getTime.call(object)) ? 'Invalid Date' : toISO.call(object));
  if (types.isRegExp(object)) return { status: 'unsupported', type: 'other', className: 'RegExp' };
  if (types.isArrayBufferView(object) || types.isAnyArrayBuffer(object)) return { status: 'omitted_by_policy', type: 'binary' };
  if (types.isWeakMap(object) || types.isWeakSet(object)) return { status: 'unsupported', type: 'other', className: 'weak collection' };
  // instanceof walks the prototype chain, which would trigger a Proxy's trap.
  for (let p = Object.getPrototypeOf(object), i = 0; p && i < 20; p = Object.getPrototypeOf(p), i++) {
    if (types.isProxy(p)) return { status: 'unsupported', type: 'other', className: 'Proxy prototype' };
  }
  // Requests: method and path only. Headers and bodies are never walked.
  if (object instanceof http.IncomingMessage) {
    const url = String(dataProp(object, 'url') ?? '').split('?')[0]!;
    return { status: 'captured', type: 'http_request', entries: [['method', captured('string', String(dataProp(object, 'method')))], ['path', redactString(url, lim.string)]] };
  }
  if (object instanceof http.ServerResponse) return { status: 'omitted_by_policy', type: 'other', className: 'HTTP response' };
  // Runtime machinery is named, not walked.
  if (object instanceof EventEmitter) return { status: 'omitted_by_policy', type: 'other', className: 'event emitter' };
  if (Object.getPrototypeOf(object) === Timeout.prototype) return { status: 'omitted_by_policy', type: 'other', className: 'timer' };

  const seen = state!;
  const known = seen.seen.get(object);
  if (known !== undefined) return { status: 'captured', type: 'reference', ref: known };
  if (depth >= lim.depth || seen.nodes >= lim.nodes) return { status: 'truncated', type: 'object' };
  const ref = ++seen.nodes;
  seen.seen.set(object, ref);

  const field = (key: string, v: unknown): Value =>
    hides(sensitivity(key), v) ? hide(v)
      : OMITTED_KEY.test(key) ? { status: 'omitted_by_policy' } : walk(v, lim, seen, depth + 1);
  const bounded = (type: ValueType, entries: [string, Value][], size: number, extra: { className?: string } = {}): Value =>
    (size > lim.entries ? { status: 'truncated', type, ref, entries, size, ...extra } : { status: 'captured', type, ref, entries, ...extra });

  if (types.isNativeError(object)) {
    return {
      status: 'captured', type: 'error', ref, className: String(dataProp(object, 'name') ?? className(object) ?? 'Error'),
      entries: [['message', redactString(String(dataProp(object, 'message') ?? ''), lim.string)]],
    };
  }
  if (Array.isArray(object)) {
    const items: [string, Value][] = [];
    for (let i = 0; i < Math.min(object.length, lim.entries); i++) {
      const d = getOwn(object, i);
      items.push([String(i), !d ? { status: 'unavailable' } : 'value' in d ? walk(d.value, lim, seen, depth + 1) : { status: 'unsupported' }]);
    }
    return bounded('array', items, object.length);
  }
  if (types.isMap(object) || types.isSet(object)) {
    const isMap = types.isMap(object);
    const items: [string, Value][] = [];
    let total = 0;
    for (const e of (isMap ? mapEntries : setValues).call(object as never) as Iterable<unknown>) {
      if (total++ >= lim.entries) break;
      if (isMap) {
        const [key, v] = e as [unknown, unknown];
        const label = typeof key === 'object' || typeof key === 'function' ? '(object key)' : String(redactString(String(key), 100).scalar ?? '(redacted key)');
        items.push([label, typeof key === 'string' ? field(key, v) : walk(v, lim, seen, depth + 1)]);
      } else items.push([String(total - 1), walk(e, lim, seen, depth + 1)]);
    }
    const size = (object as unknown as { size: number }).size;
    return bounded(isMap ? 'map' : 'set', items, typeof size === 'number' ? size : total);
  }
  const name = className(object) ?? '';
  const keys = Object.keys(object);
  const props: [string, Value][] = [];
  for (const key of keys.slice(0, lim.entries)) {
    const d = getOwn(object, key);
    const shown = String(redactString(key, 100).scalar ?? '(redacted key)');
    props.push([shown, !d || !('value' in d) ? { status: 'unsupported' } : field(key, d.value)]);
  }
  return bounded('object', props, keys.length, name && name !== 'Object' ? { className: name } : {});
}
export function snapshot(value: unknown, profile: Profile, name?: string, key?: string): Value {
  try {
    if (name !== undefined && (hides(sensitivity(name), value) || (key !== undefined && hides(sensitivity(key), value)))) return hide(value);
    const state = value !== null && typeof value === 'object' ? { seen: new Map<object, number>(), nodes: 0 } : null;
    return walk(value, PROFILES[profile], state, 0);
  } catch { return { status: 'capture_failed' }; }
}

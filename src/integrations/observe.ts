// Shared ways of watching a call without changing what the program sees.
import { types } from 'node:util';
import { redactString, sensitivity } from '../recorder/snapshot';
import type { OperationHandle, Outcome } from './types';

type Any = (...args: any[]) => any;
export type Describe = (result: any) => Outcome | undefined;

export function settle(handle: OperationHandle, describe: Describe | undefined, value: unknown): void {
  let outcome: Outcome | undefined;
  try { outcome = describe?.(value); } catch { /* the outcome is still known */ }
  handle.complete(outcome);
}

/**
 * Calls `run` and reports how it ended: a return value, a throw, or a promise that settles later.
 *
 * A promise is replaced by one that settles the same way. It is not merely listened to, because listening
 * would mark a failure as handled and a program that should crash would carry on.
 */
export function observed(handle: OperationHandle | null, run: () => any, describe?: Describe): any {
  if (!handle) return run();
  let result: any;
  try { result = run(); } catch (error) { handle.fail(error); throw error; }
  if (!types.isPromise(result)) { settle(handle, describe, result); return result; }
  return result.then(
    (value: unknown) => { settle(handle, describe, value); return value; },
    (error: unknown) => { handle.fail(error); throw error; },
  );
}

/** For `(…, callback(error, value))` APIs: wraps a trailing callback. Returns null when there is none. */
export function withCallback(args: unknown[], handle: OperationHandle | null, describe?: Describe): unknown[] | null {
  const callback = args[args.length - 1];
  if (typeof callback !== 'function') return null;
  if (!handle) return args;
  const wrapped = function (this: unknown, ...result: unknown[]) {
    if (result[0]) handle.fail(result[0]); else settle(handle, describe, result[1]);
    return Reflect.apply(callback as Any, this, result);
  };
  return [...args.slice(0, -1), wrapped];
}

/** Replaces `target[name]` with `wrapper(original)`, once. Returns false if there is no such function. */
const wrapped = new WeakSet<Function>();
export function wrap(target: any, name: string, wrapper: (original: Any) => Any): boolean {
  const original = target?.[name];
  if (typeof original !== 'function') return false;
  if (wrapped.has(original)) return true;
  const replacement = wrapper(original as Any);
  // Libraries hang things on their functions and read `length` to tell callback styles apart.
  for (const key of Reflect.ownKeys(original)) {
    if (key === 'prototype') continue;
    const descriptor = Object.getOwnPropertyDescriptor(original, key)!;
    try { Object.defineProperty(replacement, key, descriptor); } catch { /* not writable on a plain function */ }
  }
  wrapped.add(replacement);
  target[name] = replacement;
  return target[name] === replacement;
}

/**
 * Whether the call to `below` came from inside the named package: a library calling itself, or one integration's
 * library using another's. Such calls are not yours and the outer operation is already listed.
 */
export function calledFrom(packageName: string, below: Function): boolean {
  const holder: { stack?: string } = {};
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 1;
  Error.captureStackTrace(holder, below);
  Error.stackTraceLimit = limit;
  return new RegExp(`[\\\\/]node_modules[\\\\/]${packageName}[\\\\/]`).test(holder.stack ?? '');
}

/** After a part of a name like these, the rest is usually the secret itself: `session:9f8a…`, `/reset/9f8a…`. */
const SECRET_PART = /^(session|sessions|sess|token|tokens|auth|otp|reset|secret|password|apikey|api_key|cookie|refresh|jwt|verify|invite|magic)$/i;
const PLAIN_WORD = /^(?=.{1,24}$)[a-z]+([-_][a-z]+)*$/;
/** Long random-looking text in a web address is treated as a secret. Ids of 24 or 36 characters are kept. */
const RANDOM_PART = /^(?=.*[a-z])(?=.*\d)[A-Za-z0-9_.-]{40,}$/i;

export function safeParts(text: string, separator: string, address = false): string {
  const parts = text.split(separator);
  // In an address, `/auth/login` is a page; only something that looks like a value is hidden after such a word.
  const at = parts.findIndex((p, i) => (SECRET_PART.test(p) || sensitivity(p) === 'user') && !(address && PLAIN_WORD.test(parts[i + 1] ?? '')));
  let kept = at >= 0 && at < parts.length - 1 ? [...parts.slice(0, at + 1), '<hidden>'] : parts;
  if (address) kept = kept.map((p) => (RANDOM_PART.test(p) ? '<hidden>' : p));
  const shown = redactString(kept.join(separator), 120);
  return shown.status === 'redacted' ? '<hidden>' : String(shown.scalar) + (shown.status === 'truncated' ? '…' : '');
}

/** Where a web request goes: never the user name, password, query string or fragment. */
export function safeUrl(raw: unknown, base?: unknown): string {
  try {
    const url = new URL(String(raw), typeof base === 'string' && base ? base : undefined);
    // axios joins a base path and a relative path; URL would drop the base path.
    const joined = typeof base === 'string' && base && !/^[a-z][\w+.-]*:\/\//i.test(String(raw))
      ? new URL(`${base.replace(/\/+$/, '')}/${String(raw).replace(/^\/+/, '')}`) : url;
    if (joined.protocol !== 'http:' && joined.protocol !== 'https:') return `${joined.protocol}…`;
    return `${joined.protocol}//${joined.host}${safeParts(joined.pathname, '/', true)}`;
  } catch {
    const path = String(raw).split(/[?#]/)[0]!;
    return /\/\/[^/]*@/.test(path) ? '<hidden>' : safeParts(path, '/', true);
  }
}

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

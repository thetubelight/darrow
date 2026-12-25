// Redis commands, through `ioredis` and `redis` (node-redis). Command and key names only: never stored values.
import diagnostics from 'node:diagnostics_channel';
import { safeParts } from './observe';
import type { AdapterContext, IntegrationAdapter, OperationHandle } from './types';

/** Commands whose first argument is a key. For anything not listed, only the command name is recorded. */
const ONE_KEY = new Set(('GET SET SETEX PSETEX SETNX GETSET GETDEL GETEX INCR DECR INCRBY DECRBY INCRBYFLOAT APPEND STRLEN GETRANGE SETRANGE ' +
  'EXPIRE PEXPIRE EXPIREAT TTL PTTL PERSIST TYPE HGETALL HKEYS HVALS HLEN HSET HMSET HMGET LPUSH RPUSH LPOP RPOP LLEN LRANGE LTRIM ' +
  'SADD SREM SMEMBERS SISMEMBER SCARD ZADD ZREM ZRANGE ZREVRANGE ZRANGEBYSCORE ZSCORE ZRANK ZCARD ZINCRBY XADD XLEN XRANGE PUBLISH').split(' '));
/** Commands whose second argument is a field name, safe to show with the key. */
const KEY_AND_FIELD = new Set(['HGET', 'HDEL', 'HEXISTS', 'HINCRBY', 'HSETNX']);
const ALL_KEYS = new Set(['DEL', 'UNLINK', 'EXISTS', 'MGET', 'TOUCH']);
const MAX_KEYS = 10;

export const safeKey = (raw: unknown): string => (typeof raw !== 'string' && typeof raw !== 'number' ? '<binary>' : safeParts(String(raw), ':'));

export function redisTarget(command: string, args: readonly unknown[]): string[] {
  const name = command.toUpperCase();
  // "?" is how node-redis marks an argument it withholds itself.
  const known = (a: unknown) => a !== undefined && a !== '?';
  let keys: unknown[] = [];
  if (ONE_KEY.has(name)) keys = args.slice(0, 1);
  else if (KEY_AND_FIELD.has(name)) keys = args.slice(0, 2);
  else if (ALL_KEYS.has(name)) keys = args.flat();
  else if (name === 'MSET' || name === 'MSETNX') keys = args.filter((_, i) => i % 2 === 0);
  const shown = keys.filter(known).slice(0, MAX_KEYS).map(safeKey);
  if (keys.length > MAX_KEYS) shown.push(`and ${keys.length - MAX_KEYS} more`);
  return shown;
}

const start = (context: AdapterContext, integration: string, command: string, args: readonly unknown[]): OperationHandle | null => {
  const target = redisTarget(command, args);
  return context.start({ integration, system: 'redis', operation: command.toUpperCase(), ...(target.length && { target }) });
};

/** Whether a single-key read found anything: the usual question when a cache misbehaves. Never the value. */
const READS = new Set(['GET', 'HGET', 'GETDEL', 'GETEX']);
const found = (command: string, reply: unknown) => (READS.has(command.toUpperCase()) ? { detail: reply === null || reply === undefined ? 'nothing stored' : 'value found' } : undefined);

interface Command { name: string; args: unknown[]; resolve: (...a: unknown[]) => unknown; reject: (...a: unknown[]) => unknown }
/**
 * ioredis publishes diagnostics channels, but listening to them marks a failed command as handled, so a program
 * that should crash would carry on. Observing the command's own resolve and reject changes nothing.
 */
export const ioredisAdapter: IntegrationAdapter = {
  id: 'ioredis', system: 'redis', packageName: 'ioredis', supported: { from: [5, 0], major: 5 },
  hooks: [{
    file: 'ioredis/built/Redis.js',
    install(target, context) {
      const exports = (target as NodeJS.Module).exports;
      const prototype = ((exports as { default?: unknown }).default ?? exports) as { prototype?: Record<string, unknown> };
      const original = prototype.prototype?.['sendCommand'];
      if (typeof original !== 'function') throw new Error('this version of ioredis has no sendCommand');
      // A command queued while connecting is sent again later; it is still one command.
      const seen = new WeakSet<object>();
      prototype.prototype!['sendCommand'] = function sendCommand(this: unknown, command: Command, ...rest: unknown[]) {
        try {
          if (command && typeof command.name === 'string' && !seen.has(command)) {
            seen.add(command);
            const handle = start(context, 'ioredis', command.name, command.args);
            if (handle) {
              const { resolve, reject } = command;
              command.resolve = function (this: unknown, ...a: unknown[]) { handle.complete(found(command.name, a[0])); return Reflect.apply(resolve, this, a); };
              command.reject = function (this: unknown, ...a: unknown[]) { handle.fail(a[0]); return Reflect.apply(reject, this, a); };
            }
          }
        } catch { /* the command is sent whatever happens here */ }
        return Reflect.apply(original, this, [command, ...rest]) as unknown;
      };
    },
  }],
};

interface Traced { command: string; args: string[]; error?: unknown; result?: unknown; [handle: symbol]: OperationHandle | null }
export const nodeRedisAdapter: IntegrationAdapter = {
  id: 'node-redis', system: 'redis', packageName: '@redis/client', supported: { from: [5, 12], major: 5 },
  start(context) {
    const handle = Symbol('darrow');
    diagnostics.tracingChannel('node-redis:command').subscribe({
      start(message) {
        const traced = message as Traced;
        try { traced[handle] = start(context, 'node-redis', String(traced.command), (traced.args ?? []).slice(1)); } catch { /* not recorded */ }
      },
      end() {},
      asyncStart() {},
      asyncEnd(message) { const traced = message as Traced; traced[handle]?.complete(found(String(traced.command), traced.result)); },
      error(message) { const traced = message as Traced; traced[handle]?.fail(traced.error); },
    });
    // A transaction is announced only as a whole, with its size. Pipelines also announce each command, above.
    diagnostics.tracingChannel('node-redis:batch').subscribe({
      start(message) {
        const traced = message as Traced & { batchMode?: string; batchSize?: number };
        try {
          if (traced.batchMode === 'MULTI') {
            traced[handle] = context.start({ integration: 'node-redis', system: 'redis', operation: 'MULTI', target: [`${Number(traced.batchSize)} commands`] });
          }
        } catch { /* not recorded */ }
      },
      end() {},
      asyncStart() {},
      asyncEnd(message) { (message as Traced)[handle]?.complete(); },
      error(message) { const traced = message as Traced; traced[handle]?.fail(traced.error); },
    });
  },
};

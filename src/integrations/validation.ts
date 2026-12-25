// Validation with Zod or Joi: whether the input passed, and which fields did not. Never the input.
import { redactString, sensitivity } from '../recorder/snapshot';
import { plural, observed, wrap } from './observe';
import type { AdapterContext, IntegrationAdapter, Outcome } from './types';

const SHOWN = 5;
interface Issue { path?: unknown; message?: unknown; code?: unknown; type?: unknown }

/**
 * "2 problems: email (invalid_format), age (too_small)". Zod's messages describe the rule and are kept; Joi's
 * often quote the value that was refused, so only the field and the rule are.
 */
export function problems(issues: unknown, withMessages: boolean): string {
  const list = Array.isArray(issues) ? (issues as Issue[]) : [];
  const shown = list.slice(0, SHOWN).map((issue) => {
    const path = Array.isArray(issue.path) ? issue.path.map(String).join('.') : '';
    const secret = Array.isArray(issue.path) && issue.path.some((p) => sensitivity(String(p)) !== 'no');
    const rule = String(issue.code ?? issue.type ?? 'invalid');
    const message = withMessages && !secret && typeof issue.message === 'string' ? redactString(issue.message, 80) : null;
    const why = message && message.status !== 'redacted' ? String(message.scalar) : rule;
    return `${path || '(the whole value)'}: ${why}`;
  });
  return `${plural(list.length, 'problem')}: ${shown.join('; ')}${list.length > SHOWN ? '; …' : ''}`.slice(0, 400);
}

const zodResult = (result: unknown): Outcome => {
  const r = result as { success?: boolean; error?: { issues?: unknown } };
  return r && r.success === false ? { detail: problems(r.error?.issues, true), warn: true } : { detail: 'passed' };
};

export const zodAdapter: IntegrationAdapter = {
  id: 'zod', system: 'validation', packageName: 'zod', supported: { from: [4, 0], major: 4 },
  unobservable: [
    { file: 'zod/v4/classic/parse.js', reason: 'zod loaded with `import` cannot be observed, so its checks are not recorded (`require` can be)' },
    { file: 'zod/v4/mini/schemas.js', reason: 'zod/mini cannot be observed, so its checks are not recorded' },
    { file: 'zod/v4/mini/schemas.cjs', reason: 'zod/mini cannot be observed, so its checks are not recorded' },
  ],
  hooks: [{
    file: 'zod/v4/classic/parse.cjs',
    install(target, context) {
      // Zod's export table cannot be changed, so the file hands out a copy of it with these four observed.
      const module = target as { exports: Record<string, unknown> };
      const exports: Record<string, unknown> = {};
      for (const key of Reflect.ownKeys(module.exports)) {
        const { enumerable, get, value } = Object.getOwnPropertyDescriptor(module.exports, key)!;
        Object.defineProperty(exports, key, get ? { enumerable: !!enumerable, configurable: true, get } : { enumerable: !!enumerable, configurable: true, writable: true, value });
      }
      for (const name of ['parse', 'parseAsync', 'safeParse', 'safeParseAsync']) {
        const safe = name.startsWith('safe');
        if (!wrap(exports, name, (original) => function (this: unknown, ...args: unknown[]) {
          let handle = null;
          try { handle = context.start({ integration: 'zod', system: 'validation', operation: name }); } catch { /* not recorded */ }
          return observed(handle, () => Reflect.apply(original, this, args), safe ? zodResult : () => ({ detail: 'passed' })) as unknown;
        })) throw new Error(`zod's ${name} cannot be observed in this version`);
      }
      module.exports = exports;
    },
  }],
};

const joiResult = (result: unknown): Outcome => {
  const error = (result as { error?: { details?: unknown } } | undefined)?.error;
  return error ? { detail: problems(error.details, false), warn: true } : { detail: 'passed' };
};

export const joiAdapter: IntegrationAdapter = {
  id: 'joi', system: 'validation', packageName: 'joi', supported: { from: [17, 0], major: 18 },
  hooks: [{
    file: 'joi/lib/base.js',
    install(target, context: AdapterContext) {
      // The file exports one schema of the base kind; every other schema inherits from the same prototype.
      const prototype = Object.getPrototypeOf((target as { exports: object }).exports) as Record<string, unknown>;
      for (const name of ['validate', 'validateAsync']) {
        if (!wrap(prototype, name, (original) => function (this: { type?: string }, ...args: unknown[]) {
          let handle = null;
          try { handle = context.start({ integration: 'joi', system: 'validation', operation: name }); } catch { /* not recorded */ }
          return observed(handle, () => Reflect.apply(original, this, args), name === 'validate' ? joiResult : () => ({ detail: 'passed' })) as unknown;
        })) throw new Error(`Joi's ${name} cannot be observed in this version`);
      }
    },
  }],
};

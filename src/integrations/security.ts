// Passwords and tokens. Only the operation and how it ended: never a password, hash, token, secret or claim.
import { calledFrom, observed, withCallback, wrap, type Describe } from './observe';
import type { AdapterContext, IntegrationAdapter } from './types';

function operations(holders: readonly Record<string, unknown>[], integration: string, system: string, names: readonly string[],
  describe: (name: string, args: unknown[]) => { target?: string[]; result?: Describe }, context: AdapterContext): void {
  const replaced = new Map<string, unknown>();
  let any = false;
  for (const holder of holders) {
    for (const name of names) {
      const shared = replaced.get(name);
      if (shared) { if (typeof holder[name] === 'function') holder[name] = shared; continue; }
      if (!wrap(holder, name, (original) => function replacement(this: unknown, ...args: unknown[]) {
        // As an ES module, bcryptjs calls its own replaced functions.
        if (calledFrom(integration, replacement)) return Reflect.apply(original, this, args) as unknown;
        let handle = null;
        let result: Describe | undefined;
        try {
          const about = describe(name, args);
          result = about.result;
          handle = context.start({ integration, system, operation: name.replace(/Sync$/, ''), ...(about.target && { target: about.target }) });
        } catch { /* not recorded */ }
        const withDone = withCallback(args, handle, result);
        if (withDone) {
          try { return Reflect.apply(original, this, withDone) as unknown; } catch (error) { handle?.fail(error); throw error; }
        }
        return observed(handle, () => Reflect.apply(original, this, args), result) as unknown;
      })) continue;
      any = true;
      replaced.set(name, holder[name]);
    }
  }
  if (!any) throw new Error(`the expected functions (${names.join(', ')}) were not found`);
}

const BCRYPT = ['hash', 'compare', 'hashSync', 'compareSync'];
function bcrypt(name: string, args: unknown[]) {
  if (name.startsWith('compare')) {
    return { result: ((matched) => ({ detail: matched ? 'password matched' : 'password did not match', warn: !matched })) as Describe };
  }
  // A number is the cost; a string here would be a salt.
  return { ...(typeof args[1] === 'number' && { target: [`cost ${args[1]}`] }) };
}
const password = (integration: string) => (target: unknown, context: AdapterContext) => {
  const exports = (target as { exports: Record<string, unknown> }).exports;
  const inner = exports['default'];
  operations([exports, ...(inner && typeof inner === 'object' ? [inner as Record<string, unknown>] : [])], integration, 'bcrypt', BCRYPT, bcrypt, context);
};

export const bcryptAdapter: IntegrationAdapter = {
  id: 'bcrypt', system: 'bcrypt', packageName: 'bcrypt', supported: { from: [5, 0], major: 6 },
  hooks: [{ file: 'bcrypt/bcrypt.js', install: password('bcrypt') }],
};

/** bcryptjs as an ES module: its functions can only be replaced from inside the file. */
const ESM = `{ get hash() { return hash; }, set hash(v) { hash = v; }, get compare() { return compare; }, set compare(v) { compare = v; }, get hashSync() { return hashSync; }, set hashSync(v) { hashSync = v; }, get compareSync() { return compareSync; }, set compareSync(v) { compareSync = v; }, self: __darrowSelf }`;

export const bcryptjsAdapter: IntegrationAdapter = {
  id: 'bcryptjs', system: 'bcrypt', packageName: 'bcryptjs', supported: { from: [2, 4], major: 3 },
  hooks: [
    { file: 'bcryptjs/umd/index.js', install: password('bcryptjs') },
    { file: 'bcryptjs/dist/bcrypt.js', install: password('bcryptjs') },
    {
      file: 'bcryptjs/index.js', expose: ESM,
      install(target, context) {
        const exports = target as Record<string, unknown> & { self?: Record<string, unknown> };
        // bcryptjs 2 has a CommonJS file of the same name, which only passes on dist/bcrypt.js.
        if ('exports' in exports) return;
        operations([exports, ...(exports.self ? [exports.self] : [])], 'bcryptjs', 'bcrypt', BCRYPT, bcrypt, context);
      },
    },
  ],
};

export const jsonwebtokenAdapter: IntegrationAdapter = {
  id: 'jsonwebtoken', system: 'jwt', packageName: 'jsonwebtoken', supported: { from: [8, 0], major: 9 },
  hooks: [{
    file: 'jsonwebtoken/index.js',
    install(target, context) {
      operations([(target as { exports: Record<string, unknown> }).exports], 'jsonwebtoken', 'jwt', ['sign', 'verify'], () => ({}), context);
    },
  }],
};

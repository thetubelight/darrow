// The list of integrations, and how they are switched on. Each can be turned off and each fails on its own.
import fs from 'node:fs';
import path from 'node:path';
import { mongodbAdapter, mongooseAdapter } from './database';
import { expressAdapter } from './express';
import { ioredisAdapter, nodeRedisAdapter } from './redis';
import { bcryptAdapter, bcryptjsAdapter, jsonwebtokenAdapter } from './security';
import { joiAdapter, zodAdapter } from './validation';
import { axiosAdapter, cloudinaryAdapter, fetchAdapter } from './web';
import type { AdapterContext, IntegrationAdapter } from './types';

export const ADAPTERS: readonly IntegrationAdapter[] = [
  expressAdapter, mongooseAdapter, mongodbAdapter, ioredisAdapter, nodeRedisAdapter,
  jsonwebtokenAdapter, bcryptAdapter, bcryptjsAdapter, zodAdapter, joiAdapter,
  fetchAdapter, axiosAdapter, cloudinaryAdapter,
];
/** Where wrapped libraries hand over their exports. */
const HOOK = Symbol.for('darrow.hook');

/**
 * Returns a function for the module loader: given a file inside node_modules, it may return new source.
 * Libraries themselves are never rewritten; one line is added after their last to hand over their exports.
 */
export function installIntegrations(context: AdapterContext, without: ReadonlySet<string>, unavailable: (integration: string, reason: string) => void) {
  const active = ADAPTERS.filter((a) => !without.has(a.id) && !without.has(a.system));
  const hooks = new Map<string, { expose: string; install(target: unknown): void }>();
  Object.defineProperty(globalThis, HOOK, {
    value: (file: string, target: unknown) => hooks.get(file)?.install(target), enumerable: false,
  });
  for (const adapter of active) {
    const failed = (error: unknown) => unavailable(adapter.id, `${adapter.packageName ?? adapter.id} could not be observed: ${(error as Error).message}`);
    try {
      adapter.start?.(context);
      for (const hook of adapter.hooks ?? []) {
        hooks.set(hook.file, {
          expose: hook.expose ?? 'module',
          install: (target) => { try { hook.install(target, context); } catch (error) { failed(error); } },
        });
      }
    } catch (error) { failed(error); }
  }

  const checked = new Set<string>();
  /** Says so when an installed version is one the integration cannot observe, instead of staying silent. */
  function checkVersion(file: string): void {
    for (const adapter of active) {
      if (!adapter.packageName || !adapter.supported) continue;
      // `redis` before version 4 does not use @redis/client, so it is looked for under its own name too.
      for (const name of adapter.id === 'node-redis' ? [adapter.packageName, 'redis'] : [adapter.packageName]) {
        const marker = `/node_modules/${name}/`;
        const at = file.lastIndexOf(marker);
        if (at < 0) continue;
        const directory = file.slice(0, at + marker.length);
        if (checked.has(directory)) continue;
        checked.add(directory);
        const { version } = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8')) as { version: string };
        const [major = 0, minor = 0] = version.split('.').map(Number);
        const { from, major: newest } = adapter.supported;
        const tooOld = name === 'redis' ? major < 4 : major < from[0] || (major === from[0] && minor < from[1]);
        if (tooOld) unavailable(adapter.id, `${name} ${version} is older than ${from.join('.')}, so it is not recorded`);
        else if (name !== 'redis' && major > newest) unavailable(adapter.id, `${name} ${version} is newer than Darrow has been tested with; some operations may be missing`);
      }
    }
  }

  return function wrapLibrary(file: string, source: () => string): string | null {
    const normal = file.split(path.sep).join('/');
    try { checkVersion(normal); } catch { /* the version stays unknown */ }
    for (const adapter of active) {
      for (const blind of adapter.unobservable ?? []) {
        if (normal.endsWith(`/node_modules/${blind.file}`)) unavailable(adapter.id, blind.reason);
      }
    }
    for (const [name, hook] of hooks) {
      if (!normal.endsWith(`/node_modules/${name}`)) continue;
      // Nothing already in the file moves: the lines go after its last one.
      const original = source();
      // An ES module file that needs its own default export imports itself.
      const self = hook.expose.includes('__darrowSelf') && /^export\b/m.test(original)
        ? `\nimport __darrowSelf from ${JSON.stringify(`./${path.basename(file)}`)};` : '';
      const expose = self || !hook.expose.includes('__darrowSelf') ? hook.expose : 'module';
      return `${original}${self}\n;globalThis[Symbol.for('darrow.hook')]?.(${JSON.stringify(name)}, ${expose});\n`;
    }
    return null;
  };
}

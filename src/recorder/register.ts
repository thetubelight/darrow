// Preloaded with --require so the hooks exist before any application module loads.
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import { isMainThread } from 'node:worker_threads';
import { projectId } from '../core/project';
import { DEFAULT_BUDGET } from '../core/retention';
import { installIntegrations } from '../integrations';
import { createRecorder } from './recorder';
import { loadHideRules } from './rules';
import { sensitivity } from './snapshot';
import { transform } from './transform';

const { DARROW_TRACE_DIR: dir, DARROW_TRACE_ID: traceId, DARROW_ROOT: givenRoot, DARROW_ENTRY: entry, DARROW_PROFILE: profile, DARROW_MAX_MB: maxMb, DARROW_VERSION: version, DARROW_WITHOUT: without } = process.env;
// Child processes must not write into this recording.
for (const name of ['DARROW_HOST', 'DARROW_TRACE_DIR', 'DARROW_TRACE_ID', 'DARROW_ROOT', 'DARROW_ENTRY', 'DARROW_PROFILE', 'DARROW_MAX_MB', 'DARROW_VERSION', 'DARROW_WITHOUT']) delete process.env[name];
// Nor should they, or workers, see the flags Darrow added: programs often pass execArgv on.
for (let i = process.execArgv.length - 1; i >= 0; i--) {
  if (process.execArgv[i] === __filename && process.execArgv[i - 1] === '--require') { process.execArgv.splice(i - 1, 2); i--; }
  else if (process.execArgv[i] === '--stack-size=2000') process.execArgv.splice(i, 1);
}

if (dir && traceId && givenRoot && isMainThread) start(dir, traceId, givenRoot);

function start(traceDir: string, id: string, rootGiven: string): void {
  // Node resolves modules to real paths, so the root must be one too (symlinked folders).
  let root = rootGiven;
  try { root = fs.realpathSync.native(rootGiven); } catch { /* keep as given */ }
  const own = path.resolve(__dirname, '..') + path.sep;
  const megabytes = Number(maxMb);
  const recorder = createRecorder({
    dir: traceDir, traceId: id, projectId: projectId(root), root, entry: entry ?? '(program)', darrowVersion: version ?? '0',
    profile: profile === 'deep' ? 'deep' : 'default',
    // An unreadable rules file throws here, before anything is recorded or run.
    hideRules: loadHideRules(root),
    budget: megabytes > 0 ? { ...DEFAULT_BUDGET, maxBytes: Math.floor(megabytes * 1024 * 1024) } : DEFAULT_BUDGET,
  });
  Object.defineProperty(globalThis, '__dw', { value: recorder.hooks, enumerable: false });
  // Makes stack traces and Node's error printout refer to the original lines and columns.
  process.setSourceMapsEnabled(true);

  const wrapLibrary = installIntegrations(recorder.integrations, new Set((without ?? '').split(',')), recorder.unavailable);

  /** Node may load one file twice (require, then import). */
  const done = new Map<string, string | null>();
  // Leaving a file out without a word would give an empty recording that nobody can explain.
  let toldOutside = false;
  registerHooks({
    load(url, context, nextLoad) {
      const result = nextLoad(url, context);
      if (!url.startsWith('file:')) return result;
      const known = done.get(url);
      if (known !== undefined) return known === null ? result : { ...result, source: known };
      let displayPath: string | undefined;
      try {
        const file = fileURLToPath(url);
        // Compare like with like: on Windows, Node's path can use short names (RUNNER~1) that the root does not.
        const real = fs.realpathSync.native(file);
        const relative = path.relative(root, real);
        // Dependencies are not recorded; a few are observed at their public operations.
        if (file.split(path.sep).includes('node_modules')) {
          const wrapped = wrapLibrary(file, () => Buffer.from((result.source ?? fs.readFileSync(file)) as Uint8Array | string).toString('utf8'));
          if (wrapped === null) return result;
          done.set(url, wrapped);
          return { ...result, source: wrapped };
        }
        if (file.startsWith(own)) return result;
        if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
          if (!toldOutside) {
            toldOutside = true;
            recorder.gap(`files outside the folder "${path.basename(root)}" are not recorded, for example ${path.basename(file)}`);
          }
          return result;
        }
        displayPath = relative.split(path.sep).join('/');
        // Node 22 reports no format for .js files when package.json has no "type" field.
        const format = result.format ?? (/\.(c|m)?js$/.test(file) ? 'ambiguous' : null);
        if (format !== 'commonjs' && format !== 'module' && format !== 'ambiguous') {
          if (format !== 'json' && format !== 'addon') recorder.addFile(displayPath, [], [{ reason: `this kind of file is not recorded yet (${String(result.format ?? 'unknown format')})`, line: null }]);
          done.set(url, null);
          return result;
        }
        // For a require()d file Node may leave source empty and read it itself.
        const source = Buffer.from((result.source ?? fs.readFileSync(file)) as Uint8Array | string).toString('utf8');
        const options = { url, baseSiteId: recorder.nextSiteId(), secretName: (name: string) => sensitivity(name) === 'user' };
        const isModule = format === 'module' || file.endsWith('.mjs');
        let rewritten = transform(source, { ...options, isModule });
        // Ambiguous files: mirror Node's detection by retrying as a module if script parsing fails.
        if (format === 'ambiguous' && !isModule && rewritten.diagnostics[0]?.reason.startsWith('parse failed')) {
          rewritten = transform(source, { ...options, isModule: true });
        }
        recorder.addFile(displayPath, rewritten.sites, rewritten.diagnostics);
        done.set(url, rewritten.code);
        return { ...result, source: rewritten.code };
      } catch (error) {
        // A file Darrow cannot handle runs unchanged.
        if (displayPath !== undefined) recorder.addFile(displayPath, [], [{ reason: `Darrow could not prepare it (${(error as Error).message})`, line: null }]);
        done.set(url, null);
        return result;
      }
    },
  });
}
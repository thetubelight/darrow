// Treat third-party code as application code: every file must still compile and behaviour must not change.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert';
import { transform } from '../src/recorder/transform';
import { node, plain, programs, record, root, temp } from './support/helpers';

const modules = path.join(root, 'node_modules');
const tally = { files: 0, functions: 0, compileFailures: [] as string[], skipped: {} as Record<string, number> };
(function walk(dir: string): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p);
    else if (/\.c?js$/.test(entry.name)) {
      const source = fs.readFileSync(p, 'utf8');
      const compile = (code: string) => vm.compileFunction(code.replace(/^#!.*/, ''), ['exports', 'require', 'module', '__filename', '__dirname']);
      try { compile(source); } catch { continue; } // only files V8 accepts as CommonJS to begin with
      tally.files++;
      const t = transform(source, { isModule: false });
      tally.functions += t.sites.filter((s) => s.kind === 'function').length;
      for (const d of t.diagnostics) { const reason = d.reason.split(':')[0]!; tally.skipped[reason] = (tally.skipped[reason] ?? 0) + 1; }
      try { compile(t.code); } catch (e) { tally.compileFailures.push(`${path.relative(modules, p)}: ${(e as Error).message}`); }
      // Apart from the appended source map comment, no line may be added.
      const body = t.code.replace(/\n\/\/# sourceMappingURL=data:[^\n]*\n$/, '');
      assert.strictEqual(body.split('\n').length, source.split('\n').length, 'line count changed: ' + p);
    }
  }
})(modules);
console.log('files', JSON.stringify(tally, null, 1));
assert.deepStrictEqual(tally.compileFailures, []);

// Every dependency of a real server, recorded as if it were the developer's own code.
const tmp = temp('darrow-stress-');
fs.cpSync(modules, path.join(tmp, 'vendor'), { recursive: true });
for (const f of ['server.js', 'db.js']) fs.copyFileSync(path.join(programs, 'app', f), path.join(tmp, f));
const env = { NODE_PATH: path.join(tmp, 'vendor') };
const a = plain('server.js', tmp, env);
const b = record('server.js', tmp, { env });
assert.strictEqual(a.status, 0, a.stderr);
assert.strictEqual(b.res.stdout, a.stdout, b.res.stderr);
assert.strictEqual(b.res.status, 0, b.res.stderr);
console.log('behaviour identical with every dependency recorded', JSON.stringify({
  functionCalls: b.calls.length, files: b.of('run.source').length, events: b.events.length, recordingMB: +(b.bytes() / 1e6).toFixed(1),
}));
const show = node([path.join(root, 'dist', 'src', 'cli', 'main.js'), 'show', '1'], tmp, { DARROW_HOME: b.home });
assert.strictEqual(show.status, 0, show.stderr);

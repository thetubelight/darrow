// A recorded program must behave like an unrecorded one.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { plain, programs, project, record, withoutOwn } from './support/helpers';

const dir = path.join(programs, 'semantics');

function same(file: string, cwd: string) {
  const a = plain(file, cwd);
  const b = record(file, cwd);
  assert.strictEqual(b.res.stdout, a.stdout, 'stdout differs\n' + b.res.stderr);
  assert.strictEqual(b.res.status, a.status, 'exit status differs\n' + b.res.stderr);
  return { a, b };
}

test('language constructs behave identically', () => {
  const { b } = same('tricky.js', dir);
  assert.strictEqual(withoutOwn(b.res.stderr), '');
  const reasons = b.of('diagnostic.unsupported_construct').map((e) => e.data.reason);
  assert.deepStrictEqual(reasons.sort(), ['generator function', 'hoisted function name collides with another binding']);
});
test('sloppy-mode semantics behave identically', () => { same('sloppy.js', dir); });
for (const file of ['uncaught.js', 'unhandled.js']) {
  test(`${file}: exit status and error reach the user; the recording shows it`, () => {
    const { a, b } = same(file, dir);
    assert.ok(b.res.stderr.includes(/Error: \w+ boom/.exec(a.stderr)![0]));
    assert.strictEqual(b.of('exception.unhandled').length, 1);
    assert.ok(b.executions.some((e) => e.failed));
  });
}
const modules: Record<string, Record<string, string>> = {
  'ESM with type:module': { 'package.json': '{"type":"module"}', 'main.js': "import { a } from './a.js';\nconst m = await import('./b.cjs');\nfunction f(x) { return x + 1; }\nconsole.log(f(a()), m.default.b());", 'a.js': 'export function a() { return 1; }', 'b.cjs': 'exports.b = function b() { return 2; };' },
  'CJS with no type field': { 'main.js': "const { a } = require('./a');\nimport('./b.mjs').then((m) => console.log(a(), m.b()));", 'a.js': 'exports.a = function a() { return 1; };', 'b.mjs': 'export function b() { return 2; }' },
  'ESM syntax with no type field': { 'main.js': "import { a } from './a.js';\nfunction main() { return a(); }\nconsole.log(main());", 'a.js': 'export function a() { return 1; }' },
  'circular ESM with hoisted call': { 'package.json': '{"type":"module"}', 'main.js': "import './a.js';", 'a.js': "import { b } from './b.js';\nexport function a() { return 'a'; }\nconsole.log(b());", 'b.js': "import { a } from './a.js';\nconst early = a();\nexport function b() { return early; }" },
};
for (const [name, files] of Object.entries(modules)) {
  test(`module systems: ${name}`, () => {
    const tmp = project(files);
    const { a, b } = same('main.js', tmp);
    assert.strictEqual(a.status, 0, a.stderr);
    const recorded = new Set(b.of('run.source').map((e) => e.data.source.displayPath));
    for (const f of Object.keys(files)) if (f !== 'package.json') assert.ok(recorded.has(f), `${f} was not instrumented`);
    assert.ok(b.calls.length > 0);
  });
}
test('Express app behaves identically', () => { same('server.js', path.join(programs, 'app')); });

test('stack traces and error output match a plain run exactly', () => {
  const a = plain('stacks.js', dir);
  const b = record('stacks.js', dir);
  assert.strictEqual(b.res.status, a.status);
  // Known differences: nameless frames gain "<anonymous>", and the source excerpt may be omitted (never moved).
  const app = (s: string) => s.split('\n').filter((l) => /^\s+at .*stacks\.js/.test(l) || (l.includes('stacks.js:') && l.startsWith('    '))).join('\n').replace(/at <anonymous> \((.*)\)$/gm, 'at $1');
  assert.ok(app(a.stderr).length > 0);
  assert.strictEqual(app(withoutOwn(b.res.stderr)), app(a.stderr));
  assert.strictEqual(app(b.res.stdout), app(a.stdout));
});
test('a file with its own source map still points at its true original', () => {
  const tmp = project({
    'gen.js': "function f() { return new Error('x').stack.split('\\n')[1]; } console.log(/original\\.ts:7/.test(f()));\n//# sourceMappingURL=gen.js.map\n",
    // original.ts line 7 is what generated line 1 came from.
    'gen.js.map': JSON.stringify({ version: 3, sources: ['original.ts'], names: [], mappings: 'AAMA' }),
  });
  assert.strictEqual(record('gen.js', tmp).res.stdout.trim(), 'true');
});
test('uncaught errors never show a misleading source excerpt', () => {
  const tmp = project({ 'e.js': "function boom() {\n  throw new Error('multi');\n}\nboom();\n", 's.js': "function boom() {\n  throw 'a string';\n}\nboom();\n" });
  const error = record('e.js', tmp).res.stderr;
  assert.match(error, /at boom \(.*e\.js:2:9\)/);
  assert.doesNotMatch(error, /^\}|\^/m);
  assert.match(record('s.js', tmp).res.stderr, /last throw recorded at s\.js:2:3/);
});
test('a returned rejected promise that nobody handles still crashes the program', () => {
  const tmp = project({ 'r.js': "async function f() { return Promise.reject(new Error('nobody')); }\nf();" });
  assert.strictEqual(record('r.js', tmp).res.status, 1);
});
test('a shebang line is preserved', () => {
  const tmp = project({ 's.js': '#!/usr/bin/env node\r\nfunction f() { return 1 }\r\nconsole.log(f())\r\n' });
  const t = record('s.js', tmp);
  assert.strictEqual(t.res.stdout.trim(), '1', t.res.stderr);
  assert.strictEqual(t.site(t.calls[0]!).line, 2);
});
test('Windows line endings, a byte-order mark, spaces and non-ASCII paths', () => {
  const tmp = project({ 'w in.js': "\uFEFF'use strict'\r\nfunction f(a) {\r\n  if (a) {\r\n    return new Error('x').stack.split('\\n')[1]\r\n  }\r\n}\r\nconsole.log(/:4:\\d+/.test(f(1)))\r\n" }, 'darrow my prøject ');
  const t = record('w in.js', tmp);
  assert.strictEqual(t.res.stdout.trim(), 'true', t.res.stderr);
  assert.strictEqual(t.site(t.calls[0]!).line, 2);
  assert.strictEqual(t.of('control.branch').length, 1);
});
test('a symlinked project folder is still recorded', { skip: process.platform === 'win32' }, () => {
  const tmp = project({});
  fs.mkdirSync(path.join(tmp, 'real'));
  fs.writeFileSync(path.join(tmp, 'real', 'm.js'), 'function f() {}\nf();');
  fs.symlinkSync(path.join(tmp, 'real'), path.join(tmp, 'link'));
  assert.strictEqual(record('m.js', path.join(tmp, 'link'), { options: ['--root', path.join(tmp, 'link')] }).calls.length, 1);
});
test('recording does not reduce how deep a program can recurse', () => {
  const tmp = project({ 'd.js': 'let max = 0;\nfunction down(n) { max = n; down(n + 1); }\ntry { down(1); } catch (e) { console.log(e.constructor.name, max); }' });
  const [kind, depth] = plain('d.js', tmp).stdout.trim().split(' ');
  const recorded = record('d.js', tmp).res.stdout.trim().split(' ');
  assert.deepStrictEqual([recorded[0], kind], ['RangeError', 'RangeError']);
  assert.ok(Number(recorded[1]) >= Number(depth), `recorded ${recorded[1]} < plain ${depth}`);
});
test('the program does not see the options Darrow adds, so workers given execArgv still start', () => {
  const tmp = project({
    'w.js': "const { Worker } = require('node:worker_threads');\nfunction main() { console.log(process.execArgv.length); new Worker(\"require('node:worker_threads').parentPort.postMessage(1)\", { eval: true, execArgv: process.execArgv }).on('message', () => console.log('worker ran')); }\nmain();",
  });
  same('w.js', tmp);
});

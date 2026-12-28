// An empty recording must say why: it is the first thing someone sees when something is wrong.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

function record(files: Record<string, string>, script: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'darrow-empty-'));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  const cli = path.join(__dirname, '..', 'src', 'cli', 'main.js');
  const run = spawnSync(process.execPath, [cli, 'run', script], { cwd: path.join(dir, 'app'), env: { ...process.env, DARROW_HOME: path.join(dir, 'traces') }, encoding: 'utf8' });
  fs.rmSync(dir, { recursive: true, force: true });
  return run.stderr;
}

test('a file that only defines functions is named, with what to do', () => {
  const said = record({ 'app/lib.js': 'exports.f = () => 1;\n' }, 'lib.js');
  assert.match(said, /watching lib\.js, but no function there was called/);
});

test('code outside the recorded folder is said to be left out', () => {
  const said = record({ 'app/.keep': '', 'other/server.js': 'function f() {}\nf();\n' }, '../other/server.js');
  assert.match(said, /outside the folder "app" are not recorded, for example server\.js/);
});

test('a file of a kind that is not recorded is named', () => {
  const said = record({ 'app/a.cts': 'function f() {}\nf();\n' }, 'a.cts');
  assert.match(said, /Folder recorded: /);
  assert.doesNotMatch(said, /but no function there was called/);
});

test('a file with no functions at all still counts as watched', () => {
  assert.match(record({ 'app/plain.js': 'console.log(1);\n' }, 'plain.js'), /watching plain\.js, but no function there was called/);
});

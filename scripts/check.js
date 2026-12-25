// One command for a new machine: tests, stress run and benchmark, saved to a report file.
'use strict';
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = path.join(__dirname, '..');
const report = path.join(root, 'check-report.txt');
let text = `Darrow check\nnode ${process.version} | ${os.type()} ${os.release()} ${os.arch()} | ${os.cpus().length} cpus\n`;
let failed = 0;
const tests = fs.readdirSync(path.join(root, 'dist', 'test')).filter((n) => n.endsWith('.test.js')).map((n) => path.join('dist', 'test', n));
for (const [name, args] of [
  ['tests', ['--test', '--test-reporter=spec', ...tests]],
  ['stress', ['dist/test/stress.js']],
  ['bench', ['dist/test/bench.js']],
]) {
  console.log(`running ${name}...`);
  const r = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', maxBuffer: 64e6 });
  if (r.status !== 0) failed++;
  text += `\n===== ${name}: ${r.status === 0 ? 'OK' : 'FAILED'} =====\n${r.stdout}${r.stderr}`;
}
fs.writeFileSync(report, text);
console.log(`${failed ? `${failed} step(s) FAILED` : 'All steps OK'}. Report: ${report}`);
process.exitCode = failed ? 1 : 0;

#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DEFAULT_BUDGET } from '../core/retention';
import { ADAPTERS } from '../integrations';
import { HIDE_FILE, loadHideRules } from '../recorder/rules';
import { META, SEGMENT, traceRoot } from '../store/layout';
import { FileTraceStore } from '../store/reader';
import { executionDetail, executionTable, gaps, heading, style } from './render';

const HELP = `Darrow records what a Node.js program did, so you can see how it got there.

  darrow run <script.js> [args...]     run your program and record it
  darrow show                          what happened in the latest recording
  darrow show <number>                 one request or run from the latest recording, in detail
  darrow show <recording> [number]     the same, for an older recording
  darrow list                          all recordings
  darrow delete <recording> | --all    remove recordings

Options for run (put them before the script):
  --root <folder>     record code in this folder (default: the current folder)
  --profile deep      keep longer and deeper values
  --max-mb <number>   size limit of the recording (default 500)
  --without <names>   do not record these integrations, e.g. redis,mongodb,express

Add --all to show to print everything.
To hide values Darrow cannot guess are secret, list their names in a file called ${HIDE_FILE}
in your project folder, one per line (customerPin, internal*).
Recordings stay on this computer, in ${traceRoot()}`;

class Usage extends Error {}
const version = (): string => (JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', '..', 'package.json'), 'utf8')) as { version: string }).version;

function newTraceId(): string {
  const d = new Date();
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}${String(d.getMilliseconds()).padStart(3, '0')}-${crypto.randomBytes(2).toString('hex')}`;
}

/** The last part of a file, enough to find the newest events. */
function tail(file: string): string {
  const size = fs.statSync(file).size;
  const buffer = Buffer.alloc(Math.min(size, 1 << 16));
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, buffer, 0, buffer.length, size - buffer.length); } finally { fs.closeSync(fd); }
  return buffer.toString('utf8');
}
const traceFiles = (dir: string): string[] => fs.readdirSync(dir).filter((n) => n === META || SEGMENT.test(n)).map((n) => path.join(dir, n));
const lastSeq = (dir: string): number => {
  let seq = 0;
  for (const file of traceFiles(dir)) for (const match of tail(file).matchAll(/"seq":(\d+)/g)) seq = Math.max(seq, Number(match[1]));
  return seq;
};
/**
 * A program stopped by Ctrl+C, a signal or a crash cannot write its own end marker. The parent does it,
 * which avoids installing signal handlers inside the application (that would change how it stops).
 */
function seal(dir: string, exitCode: number | null, signal: string | null): void {
  const meta = path.join(dir, META);
  if (!fs.existsSync(meta) || tail(meta).includes('"kind":"run.end"')) return;
  const seq = lastSeq(dir);
  // The leading newline closes a line that was cut off mid-write.
  const cutOff = !tail(meta).endsWith('\n');
  fs.appendFileSync(meta, (cutOff ? '\n' : '') + JSON.stringify({ seq: seq + 1, t: String(process.hrtime.bigint()), exec: 0, kind: 'run.end', data: { status: 'partial', exitCode, signal } }) + '\n');
}

/**
 * Running work is never cut off (ADR 0011), so a recording can end larger than asked. Say so, in the
 * terminal and in the recording itself, so that `show` and the Darrow tab say it too.
 */
function noteOversize(dir: string, limitBytes: number): void {
  const bytes = traceFiles(dir).reduce((sum, file) => sum + fs.statSync(file).size, 0);
  if (bytes <= limitBytes) return;
  const mb = (n: number) => (n / 1024 / 1024).toFixed(1);
  const reason = `this recording takes ${mb(bytes)} MB, more than its limit of ${mb(limitBytes)} MB, because work that was still running is not cut off`;
  fs.appendFileSync(path.join(dir, META), JSON.stringify({ seq: lastSeq(dir) + 1, t: String(process.hrtime.bigint()), exec: 0, kind: 'diagnostic.instrumentation_gap', data: { reason } }) + '\n');
  process.stderr.write(`darrow: ${reason}\n`);
}

function run(argv: string[]): void {
  let root = process.cwd();
  let profile = 'default';
  let maxMb = '';
  const without: string[] = [];
  while (argv[0]?.startsWith('-')) {
    const option = argv.shift()!;
    const value = argv.shift();
    if (value === undefined) throw new Usage(`${option} needs a value`);
    if (option === '--root') root = path.resolve(value);
    else if (option === '--profile' && (value === 'default' || value === 'deep')) profile = value;
    else if (option === '--max-mb' && Number(value) > 0) maxMb = value;
    else if (option === '--without' && value.split(',').every((name) => ADAPTERS.some((a) => a.id === name || a.system === name))) without.push(...value.split(','));
    else throw new Usage(`unknown option or value: ${option} ${value}`);
  }
  if (argv[0] === 'node') argv.shift();
  const script = argv[0];
  if (!script) throw new Usage('which script should be run? For example: darrow run server.js');
  if (script.startsWith('-')) throw new Usage(`Node options such as ${script} are not supported yet; give the script first`);

  // Read it here first: a mistake in it must stop the run, not silently leave a secret visible.
  const hidden = loadHideRules(root).patterns.length;
  const id = newTraceId();
  const dir = path.join(traceRoot(), id);
  fs.mkdirSync(traceRoot(), { recursive: true, mode: 0o700 });
  const relative = path.relative(root, path.resolve(script)) || path.basename(script);
  process.stderr.write(`darrow: recording (press Ctrl+C to stop your program)${hidden ? `; hiding ${hidden} name(s) from ${HIDE_FILE}` : ''}\n`);
  const register = path.resolve(__dirname, '..', 'recorder', 'register.js');
  // The larger stack makes up for the room instrumentation takes, so deep recursion still works.
  const child = spawn(process.execPath, ['--stack-size=2000', '--require', register, ...argv], {
    stdio: 'inherit',
    env: {
      ...process.env, DARROW_TRACE_DIR: dir, DARROW_TRACE_ID: id, DARROW_ROOT: root, DARROW_ENTRY: relative.split(path.sep).join('/'),
      DARROW_PROFILE: profile, DARROW_MAX_MB: maxMb, DARROW_VERSION: version(), DARROW_WITHOUT: without.join(','),
    },
  });
  // Ctrl+C reaches the program directly; stay alive until it has stopped, then finish the recording.
  process.on('SIGINT', () => {});
  const forward = () => child.kill('SIGTERM');
  process.on('SIGTERM', forward);
  child.on('error', (error) => { process.stderr.write(`darrow: could not start Node (${error.message})\n`); process.exitCode = 1; });
  child.on('exit', (code, signal) => {
    try {
      seal(dir, code, signal);
      if (!fs.existsSync(dir)) process.stderr.write('darrow: nothing was recorded\n');
      else {
        noteOversize(dir, maxMb ? Math.floor(Number(maxMb) * 1024 * 1024) : DEFAULT_BUDGET.maxBytes);
        const summary = new FileTraceStore().read(id).summaryNow();
        // Said here, where it is first noticed, with what is needed to find out why.
        const none = summary.executions === 0
          ? [`none of your functions were seen.`, ...summary.gaps, `Script: ${path.resolve(script)}`, `Folder recorded: ${root}`, `Node ${process.version} on ${process.platform}`].map((line) => `\ndarrow: ${line}`).join('')
          : '';
        const failed = summary.failedExecutions ? `, ${summary.failedExecutions} failed` : '';
        process.stderr.write(`darrow: saved recording ${id}${failed}. To see it: ${process.env['DARROW_HOST'] === 'vscode' ? 'run "Darrow: Open"' : 'darrow show'}${none}\n`);
        const unused = new FileTraceStore().read(id).unusedHideNames();
        if (unused.length) process.stderr.write(`darrow: nothing in this run was named ${unused.join(', ')} (from ${HIDE_FILE}). Check the spelling if you expected a match.\n`);
      }
    } catch (error) {
      process.stderr.write(`darrow: the recording could not be finished (${(error as Error).message})\n`);
    }
    if (signal) { process.removeAllListeners('SIGINT'); process.removeListener('SIGTERM', forward); process.kill(process.pid, signal); }
    else process.exitCode = code ?? 1;
  });
}

function show(argv: string[], all: boolean): void {
  const store = new FileTraceStore();
  const numeric = (s: string | undefined) => s !== undefined && /^\d{1,7}$/.test(s);
  let [first, second] = argv;
  if (numeric(first)) { second = first; first = undefined; }
  const id = first === undefined || first === 'last' ? store.ids()[0] : first;
  if (!id) throw new Usage('there are no recordings yet. Start with: darrow run <script.js>');
  const reader = store.read(id);
  const summary = reader.summaryNow();
  const executions = reader.executionsNow();
  const st = style(!!process.stdout.isTTY && !process.env['NO_COLOR']);
  const out = [heading(summary, st), ''];
  if (second !== undefined) {
    const number = Number(second);
    const execution = executions[number - 1];
    if (!numeric(second) || !execution) throw new Usage(`this recording has ${executions.length} item(s); choose a number from 1 to ${executions.length}`);
    out.push(...executionDetail(reader, execution, number, st, all));
  } else if (executions.length === 1) {
    out.push(...executionDetail(reader, executions[0]!, 1, st, all));
  } else if (executions.length === 0) {
    out.push('None of your functions ran.');
  } else {
    out.push(...executionTable(executions, st, all));
    const failed = executions.findIndex((e) => e.failed);
    out.push('', `For the details of one: darrow show ${first === undefined ? '' : `${id} `}${(failed < 0 ? 0 : failed) + 1}`);
  }
  out.push(...gaps(summary));
  process.stdout.write(out.join('\n') + '\n');
}

function list(): void {
  const store = new FileTraceStore();
  const ids = store.ids();
  if (!ids.length) { process.stdout.write('No recordings yet. Start with: darrow run <script.js>\n'); return; }
  for (const id of ids) {
    try {
      const s = store.read(id).summaryNow();
      process.stdout.write(`${id}  ${s.entry.padEnd(30)}  ${s.executions} recorded, ${s.failedExecutions} failed${s.state === 'completed' ? '' : '  (incomplete)'}\n`);
    } catch (error) {
      process.stdout.write(`${id}  cannot be read: ${(error as Error).message}\n`);
    }
  }
}

function remove(argv: string[], all: boolean): void {
  const store = new FileTraceStore();
  const ids = all ? store.ids() : argv;
  if (!ids.length) throw new Usage(all ? 'there are no recordings to delete' : 'which recording? Use a name from "darrow list", or --all');
  for (const id of ids) store.remove(id);
  process.stdout.write(`Deleted ${ids.length} recording${ids.length === 1 ? '' : 's'}.\n`);
}

export function main(argv: string[]): void {
  const [command, ...rest] = argv;
  try {
    // Options after the script name belong to the program being run.
    if (command === 'run') return run(rest);
    const all = rest.includes('--all');
    const args = rest.filter((a) => a !== '--all');
    if (command === 'show') show(args, all);
    else if (command === 'list') list();
    else if (command === 'delete') remove(args, all);
    else {
      process.stdout.write(HELP + '\n');
      if (command !== undefined && command !== 'help' && command !== '--help' && command !== '-h') process.exitCode = 1;
    }
  } catch (error) {
    process.stderr.write(`darrow: ${(error as Error).message}\n`);
    process.exitCode = 1;
  }
}

// Piping into a command that stops early (such as `head`) is not an error.
process.stdout.on('error', (error: NodeJS.ErrnoException) => { if (error.code !== 'EPIPE') throw error; });
if (require.main === module) main(process.argv.slice(2));

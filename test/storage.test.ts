// The size limit, stopping, and the commands that read and delete recordings.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { FileTraceStore } from '../src/store/reader';
import { cli, load, node, project, record, root, temp } from './support/helpers';

/** A server that handles many requests one after another; request 3 fails. */
const SERVER = `
  const http = require('node:http');
  function work(id) { if (id === 3) throw new Error('request three failed'); return { id, filler: 'x'.repeat(150) }; }
  const server = http.createServer((req, res) => {
    try { res.end(JSON.stringify(work(Number(req.url.slice(1))))); } catch (e) { res.statusCode = 500; res.end(); }
  });
  server.listen(0, async () => {
    for (let i = 1; i <= 60; i++) await (await fetch('http://127.0.0.1:' + server.address().port + '/' + i, { headers: { connection: 'close' } })).text();
    server.close();
    console.log('done');
  });`;

test('over the size limit, old successful requests go first and every kept one is whole', () => {
  const t = record('s.js', project({ 's.js': SERVER }), { options: ['--max-mb', '0.03'] });
  assert.strictEqual(t.res.stdout.trim(), 'done', t.res.stderr);
  const requests = t.executions.filter((e) => e.trigger === 'http_request');
  assert.ok(requests.length > 0 && requests.length < 60, String(requests.length));
  assert.ok(requests.some((r) => r.label === 'GET /3' && r.failed), 'the failed request is kept');
  assert.ok(requests.some((r) => r.label === 'GET /60'), 'the newest is kept');
  for (const request of requests) {
    const events = t.reader.executionEvents(request.exec);
    const count = (kind: string) => events.filter((e) => e.kind === kind).length;
    assert.deepStrictEqual([count('execution.start'), count('function.enter') > 0, count('function.enter') === count('function.exit')], [1, true, true], `${request.label} is incomplete`);
  }
  assert.match(t.reader.summaryNow().gaps.join(), /finished execution\(s\) were removed/);
  assert.ok(Buffer.byteLength(t.raw) < 0.06 * 1024 * 1024, String(t.raw.length));
});

test('one very large execution loses detail, not its errors', () => {
  const t = record('b.js', project({ 'b.js': `
    function leaf(i) { if (i === 9000) throw new Error('item 9000'); return { i, filler: 'y'.repeat(100) }; }
    function step(i) { return leaf(i); }
    function main() { for (let i = 0; i < 10000; i++) { try { step(i); } catch (e) { console.log(e.message); } } console.log('end'); }
    main();` }), { options: ['--max-mb', '0.2'] });
  assert.strictEqual(t.res.stdout, 'item 9000\nend\n', t.res.stderr);
  assert.strictEqual(t.res.status, 0);
  const gaps = t.reader.summaryNow().gaps.join();
  assert.match(gaps, /value\(s\) were not kept/);
  assert.match(gaps, /repeated call\(s\) were not listed/);
  const thrown = t.of('exception.throw')[0]!;
  assert.strictEqual(t.name(thrown), 'leaf');
  const leaf = t.calls.find((c) => c.inv === thrown.inv)!;
  assert.deepStrictEqual([leaf.data.reconstructed, t.parentName(leaf)], [true, 'step']);
  assert.ok(t.of('exception.catch').some((e) => t.name(e) === 'main'));
  assert.ok(t.calls.length < 1000, String(t.calls.length));
});

test('a killed program leaves a readable recording that is not called complete', () => {
  const t = record('k.js', project({ 'k.js': "function f(i) { return i; }\nfor (let i = 0; i < 2000; i++) f(i);\nsetTimeout(() => process.kill(process.pid, 'SIGKILL'), 400);" }));
  assert.strictEqual(t.reader.summaryNow().state, 'partial');
  assert.ok(t.calls.length >= 2000);
  assert.match(t.reader.summaryNow().gaps.join(), /stopped or crashed/);
});

// A real terminal, so that Ctrl+C reaches both Darrow and the program exactly as it would for a person.
const TERMINAL = `
import os, pty, signal, sys, time
pid, fd = pty.fork()
if pid == 0:
    os.execv(sys.argv[1], sys.argv[1:])
out, sent, deadline = b'', False, time.time() + 30
while time.time() < deadline:
    try: chunk = os.read(fd, 4096)
    except OSError: break
    if not chunk: break
    out += chunk
    if not sent and b'READY' in out:
        time.sleep(0.5)
        os.write(fd, b'\\x03')
        sent = True
_, status = os.waitpid(pid, 0)
sys.stdout.write(out.decode('utf8', 'replace'))
sys.stdout.write('\\nENDED %d' % (os.WTERMSIG(status) if os.WIFSIGNALED(status) else -os.WEXITSTATUS(status)))
`;
for (const [name, handler, state, message] of [
  ['the program has no handler', '', 'partial', ''],
  ['the program shuts down by itself', "process.on('SIGINT', () => { cleanup(); process.exit(0); });", 'completed', 'cleaned up'],
] as const) {
  test(`Ctrl+C in a terminal when ${name}`, { skip: process.platform !== 'linux' }, () => {
    const dir = project({
      'terminal.py': TERMINAL,
      'i.js': `function handled() {}\nfunction cleanup() { console.log('cleaned up'); }\n${handler}\nfunction main() { handled(); console.log('READY'); setInterval(() => {}, 1000); }\nmain();`,
    });
    const home = temp('darrow-home-');
    const res = spawnSync('python3', ['-I', 'terminal.py', process.execPath, cli, 'run', 'i.js'], { cwd: dir, encoding: 'utf8', timeout: 60_000, env: { ...process.env, DARROW_HOME: home } });
    assert.match(res.stdout, /saved recording/, res.stdout + res.stderr);
    assert.ok(res.stdout.includes(message));
    const t = load(home, res);
    assert.strictEqual(t.reader.summaryNow().state, state);
    assert.ok(t.calls.some((c) => t.name(c) === 'handled'));
  });
}

test('recordings go to per-user storage, and show, list and delete work on them', () => {
  const dir = project({ 'p.js': "function add(a, b) { return a + b; }\nconsole.log(add(1, 2));" });
  const home = temp('darrow-home-');
  const darrow = (...args: string[]) => node([cli, ...args], dir, { DARROW_HOME: home });
  assert.strictEqual(darrow('run', 'p.js').stdout, '3\n');
  assert.deepStrictEqual(fs.readdirSync(dir), ['p.js'], 'nothing is written into the project');
  const shown = darrow('show').stdout;
  assert.match(shown, /add\(a=1, b=2\) → 3 {2}p\.js:1/);
  assert.match(darrow('list').stdout, /p\.js +1 recorded, 0 failed/);
  assert.match(darrow('show', '7').stderr, /choose a number from 1 to 1/);
  assert.match(darrow('delete', '..').stderr, /there is no recording/);
  const id = new FileTraceStore(home).ids()[0]!;
  fs.writeFileSync(path.join(home, id, 'notes.txt'), 'mine');
  assert.match(darrow('delete', id).stderr, /other files are in/);
  assert.deepStrictEqual(fs.readdirSync(path.join(home, id)), ['notes.txt'], "a file Darrow did not write is not deleted");
  assert.match(darrow('list').stdout, /No recordings yet/);
});

test('a tampered recording cannot send control codes to the terminal or crash the reader', () => {
  const t = record('p.js', project({ 'p.js': "function f(v) { return v; }\nf('hello');" }));
  const segment = path.join(t.dir, 'events-000001.jsonl');
  fs.appendFileSync(segment, 'not json\n');
  fs.writeFileSync(segment, fs.readFileSync(segment, 'utf8').replaceAll('"hello"', '"\\u001b[2Jgone"'));
  const shown = node([cli, 'show'], root, { DARROW_HOME: t.home });
  assert.strictEqual(shown.status, 0, shown.stderr);
  assert.ok(!shown.stdout.includes('\u001b'));
  assert.match(shown.stdout, /1 damaged line/);
});

test('long lists of the same call are folded, but never the one that failed', () => {
  const t = record('r.js', project({ 'r.js': "function item(i) { if (i === 30) throw new Error('bad item'); return i; }\nfunction all() { for (let i = 0; i < 50; i++) { try { item(i); } catch {} } }\nall();" }));
  const short = node([cli, 'show'], root, { DARROW_HOME: t.home }).stdout;
  assert.match(short, /more calls to item like these/);
  assert.match(short, /item\(i=30\) ✗ threw/);
  assert.ok(short.split('\n').length < 40, short);
  assert.strictEqual(node([cli, 'show', '--all'], root, { DARROW_HOME: t.home }).stdout.match(/item\(i=/g)!.length, 50);
});

test('the library can page through calls', async () => {
  const t = record('p.js', project({ 'p.js': "function leaf() {}\nfunction top() { for (let i = 0; i < 450; i++) leaf(); }\ntop();" }));
  const roots = await t.reader.calls(1, null);
  assert.deepStrictEqual(roots.items.map((c) => [c.name, c.childCount, c.outcome]), [['top', 450, 'return']]);
  const first = await t.reader.calls(1, roots.items[0]!.inv);
  const last = await t.reader.calls(1, roots.items[0]!.inv, '400');
  assert.deepStrictEqual([first.items.length, first.next, last.items.length, last.next], [200, '200', 50, undefined]);
});

test('the index is only a shortcut: missing, stale or wrong, the answers are the same', () => {
  const t = record('s.js', project({ 's.js': SERVER }));
  const index = path.join(t.dir, 'index.json');
  const answers = () => {
    const reader = new FileTraceStore(t.home).read(path.basename(t.dir));
    const executions = reader.executionsNow();
    return JSON.stringify([executions, executions.map((e) => reader.executionEvents(e.exec))]);
  };
  assert.ok(fs.existsSync(index), 'saved when the run ended');
  const fromIndex = answers();
  fs.rmSync(index);
  assert.strictEqual(answers(), fromIndex);
  assert.ok(fs.existsSync(index), 'rebuilt');
  fs.writeFileSync(index, '{"version":1,"sizes":[],"executions":"nonsense"}');
  assert.strictEqual(answers(), fromIndex);
  const segment = path.join(t.dir, 'events-000001.jsonl');
  fs.appendFileSync(segment, 'not json\n');
  assert.strictEqual(answers(), fromIndex);
  assert.match(new FileTraceStore(t.home).read(path.basename(t.dir)).summaryNow().gaps.join(), /1 damaged line/);
});

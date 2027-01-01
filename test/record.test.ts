// What a recording says must be what happened.
import test from 'node:test';
import assert from 'node:assert';
import path from 'node:path';
import { cli, lineOf, node, programs, project, record, temp } from './support/helpers';

const dir = path.join(programs, 'trace');

test('branches, loops, source lines and time-correct snapshots', () => {
  const t = record('flow.js', dir);
  const file = path.join(dir, 'flow.js');
  const lines = new Map(t.reader.sourceTables().flatMap((x) => x.sites).map((s) => [s.siteId, s.line]));
  assert.deepStrictEqual(t.of('control.branch').map((e) => [lines.get(e.site!), e.data.taken]), [
    [lineOf(file, 'if (n > 0)'), true], [lineOf(file, 'if (n > 0)'), false], [lineOf(file, 'n < 0 ?'), true],
    [lineOf(file, 'if (n > 0)'), false], [lineOf(file, 'n < 0 ?'), false]]);
  assert.deepStrictEqual(t.of('control.loop.summary').map((e) => e.data.iterations).sort(), [3, 5]);
  for (const call of t.calls) assert.strictEqual(t.site(call).line, lineOf(file, `function ${t.name(call)}(`));
  const reads = t.calls.filter((e) => t.name(e) === 'read').map((e) => e.data.args[0]![1].entries![0]![1].entries!.length);
  assert.deepStrictEqual(reads, [1, 2]);
});

test('async parents are correct under interleaving and rejection', () => {
  const t = record('async.js', dir);
  assert.strictEqual(t.res.status, 0, t.res.stderr);
  const marks = Object.fromEntries(t.calls.filter((e) => t.name(e) === 'mark').map((e) => [e.data.args[0]![1].scalar, t.parentName(e)]));
  assert.deepStrictEqual(marks, {
    a1: 'leaf', a2: 'leaf', b1: 'leaf', s: 'leaf', fast: 'leaf', slow: 'leaf', A: 'branchA', B: 'branchB',
    parallel: 'parallel', settled: 'settled', inCatch: 'caught', afterCatch: 'caught', inFinally: 'cleanup',
    outerCatch: 'outer', afterThenable: 'thenableUser', event: 'onEvent', timer: 'onTick',
  });
  const parents = (name: string) => [...new Set(t.calls.filter((e) => t.name(e) === name).map((e) => t.parentName(e)))].sort();
  assert.deepStrictEqual(parents('leaf'), ['branchA', 'branchB', 'raced', 'settled']);
  assert.deepStrictEqual(parents('onEvent'), ['emits']);
  assert.deepStrictEqual(parents('onTick'), [null], 'no invented parent for a timer callback');
  assert.strictEqual(t.of('async.suspend').length, t.of('async.resume').length);
  const outcomes = (name: string) => t.of('async.resume').filter((e) => t.name(e) === name).map((e) => e.data.outcome);
  for (const name of ['caught', 'cleanup', 'inner']) assert.deepStrictEqual(outcomes(name), ['rejected']);
  const exit = t.of('function.exit').find((e) => t.name(e) === 'passthrough')!;
  assert.deepStrictEqual(exit.data.value, { status: 'unavailable', type: 'promise' }, 'an unawaited promise outcome is not claimed at return');
  // Everything here was started by the main run, including its timers.
  assert.deepStrictEqual(t.executions.map((e) => e.trigger), ['main']);
});

test('overlapping Express requests stay isolated', () => {
  const t = record('server.js', path.join(programs, 'app'));
  assert.strictEqual(t.res.status, 0, t.res.stderr);
  const requests = t.executions.filter((e) => e.trigger === 'http_request');
  assert.strictEqual(requests.length, 3);
  for (const request of requests) {
    const id = request.label.split('/').pop();
    const mine = t.calls.filter((e) => e.exec === request.exec);
    const names = new Set(mine.map((e) => t.name(e)));
    for (const expected of ['ensureValid', 'authenticate', 'findUser', 'row', 'post "/login/:id" callback']) assert.ok(names.has(expected), `${expected} missing from ${request.label}`);
    for (const e of mine.filter((c) => ['row', 'findUser'].includes(t.name(c)))) assert.strictEqual(e.data.args[0]![1].scalar, id);
    const invocations = new Set(mine.map((e) => e.inv));
    for (const e of mine) if (e.data.parent !== null) assert.ok(invocations.has(e.data.parent), 'a parent from another request');
  }
  const thrown = t.of('exception.throw');
  assert.strictEqual(thrown.length, 1);
  const wrong = requests.find((r) => r.label.endsWith('wrong'))!;
  assert.deepStrictEqual([thrown[0]!.exec, wrong.failed, wrong.httpStatus, wrong.finished], [wrong.exec, true, 401, true]);
  assert.ok(requests.filter((r) => r !== wrong).every((r) => !r.failed && r.httpStatus === 200));
  // The program's source lines are stored for display, so only recorded values are searched.
  const values = JSON.stringify(t.events.filter((e) => e.kind !== 'run.source'));
  assert.ok(!values.includes('CANARY'));
  assert.ok(!/pw-(slow|fast)|\$2[aby]\$/.test(values), 'password or hash reached the recording');
});

test('privacy: known secrets never reach disk; getters and proxies are not triggered', () => {
  const t = record('secrets.js', dir, { options: ['--profile', 'deep'] });
  assert.strictEqual(t.res.stdout.trim(), '0 0');
  // Recorded values only: the program's own source lines are stored for display and are checked below.
  const values = JSON.stringify(t.events.filter((e) => e.kind !== 'run.source'));
  // Documents the limit of name and pattern redaction: this value MUST stay visible.
  assert.deepStrictEqual([...new Set(values.match(/CANARY\w*/g))], ['CANARY_unmarked']);
});

test('an error is followed from its throw line through each caller, and a wrapped error stays separate', () => {
  const t = record('errors.js', dir);
  const chain = t.events.filter((e) => e.kind.startsWith('exception.'))
    .map((e) => [e.kind.split('.')[1], (e.data as { errorId: number }).errorId, t.name(e)]);
  assert.deepStrictEqual(chain, [
    ['throw', 1, 'lineTotal'], ['propagate', 1, 'lineTotal'], ['propagate', 1, 'total'],
    ['catch', 1, 'checkout'], ['throw', 2, 'checkout'], ['propagate', 2, 'checkout']]);
  const thrown = t.of('exception.throw')[0]!;
  assert.strictEqual(t.reader.sourceTables()[0]!.sites[thrown.site!]!.line, lineOf(path.join(dir, 'errors.js'), 'quantity must be positive'));
});

test('await results and async return values are observed, with redaction by the receiving name', () => {
  const tmp = project({ 'v.js': `
    const get = async (v) => v;
    class Query { then() { console.log('QUERY EXECUTED'); } }
    async function user() { return get({ id: 7 }); }
    async function bad() { return Promise.reject(new Error('later')); }
    async function lazy() { return { q: new Query() }; }
    async function main() {
      const apiKey = await Promise.resolve(['CAN', 'ARY_awaited'].join(''));
      const row = await get({ n: 1 });
      await user();
      await lazy();
      await bad().catch(() => {});
    }
    main();` });
  const t = record('v.js', tmp);
  assert.strictEqual(t.res.stdout, '', 'a thenable must never be called by the recorder');
  assert.ok(!t.raw.includes('CANARY_awaited'));
  assert.deepStrictEqual(t.of('async.promise.fulfilled').map((e) => t.name(e)), ['user']);
  assert.deepStrictEqual(t.of('async.promise.rejected').map((e) => t.name(e)), ['bad']);
  const resumed = t.of('async.resume').filter((e) => t.name(e) === 'main' && e.data.value?.type === 'object');
  assert.strictEqual(resumed[0]!.data.value!.entries![0]![0], 'n');
});

test('workers and child processes are reported as not recorded; proxy prototypes are not touched', () => {
  const tmp = project({ 'g.js': `
    const { Worker } = require('node:worker_threads');
    const { spawn } = require('node:child_process');
    new Worker('1', { eval: true });
    spawn(process.execPath, ['-e', '1']);
    let traps = 0;
    function probe(o) {}
    probe(Object.create(new Proxy({}, { getPrototypeOf() { traps++; return null; } })));
    console.log(traps);` });
  const t = record('g.js', tmp);
  assert.strictEqual(t.res.stdout.trim(), '0', t.res.stderr);
  const reasons = t.of('diagnostic.instrumentation_gap').map((e) => e.data.reason).join();
  assert.match(reasons, /worker thread/);
  assert.match(reasons, /child process/);
});

test('a proxy used as a constructor is never touched', () => {
  const tmp = project({ 'c.js': 'let traps = 0;\nconst P = new Proxy(function () {}, { getOwnPropertyDescriptor(t, k) { traps++; return Reflect.getOwnPropertyDescriptor(t, k); }, get(t, k) { traps++; return t[k]; } });\nfunction probe(x) {}\nprobe(Object.create({ constructor: P }));\nconsole.log(traps);' });
  assert.strictEqual(record('c.js', tmp).res.stdout.trim(), '0');
});

test("calls made by the program's exit listeners are recorded, and the end marker is last", () => {
  const tmp = project({ 'x.js': "function cleanup() {}\nprocess.on('exit', () => { cleanup(); process.exitCode = 2; });" });
  const t = record('x.js', tmp);
  assert.ok(t.calls.some((e) => t.name(e) === 'cleanup'));
  const end = t.events.at(-1)!;
  assert.deepStrictEqual([end.kind, end.kind === 'run.end' && end.data.exitCode, t.res.status], ['run.end', 2, 2]);
});

test('each tick of a repeating job is listed on its own, and only the failing one is marked', () => {
  const tmp = project({ 'i.js': `
    function job(n) { if (n === 2) throw new Error('tick failed'); }
    function main() {
      let n = 0;
      const timer = setInterval(() => { n++; try { job(n); } finally { if (n === 3) clearInterval(timer); } }, 5);
      process.on('uncaughtException', () => {});
    }
    main();` });
  const t = record('i.js', tmp);
  assert.strictEqual(t.res.status, 0, t.res.stderr);
  // Three ticks plus the program's own error handler; only the tick that threw is marked.
  assert.deepStrictEqual(t.executions.map((e) => [e.trigger, e.failed]), [['main', false], ['callback', false], ['callback', true], ['callback', false], ['callback', false]]);
});

test('secrets written into the code are not copied into stored source lines', () => {
  const tmp = project({ 's.js': "function check(input) {\n  if (input.password === 'CANARY_literal') return true;\n  return false;\n}\ncheck({});" });
  const t = record('s.js', tmp);
  assert.ok(!t.raw.includes('CANARY'));
  assert.ok(t.raw.includes('input.password ==='), 'the line itself is still shown');
});

test('names listed in .darrowhide are hidden, and so are their values when they turn up later', () => {
  const tmp = project({
    '.darrowhide': '# our own secrets\ncustomerPin*\ninternal*\nmisspeltName\n',
    'h.js': `
      function customerPinFor() { return 481516; }
      function lookup(customerPin, internalCode) { return { customerPin, note: 'code ' + internalCode }; }
      function relay(anything) { return anything; }
      async function main() {
        const pin = customerPinFor();
        lookup('PIN-CANARY-1', 'CANARY-internal-2');
        relay('PIN-CANARY-1');
        const [who, internalRef] = await Promise.resolve(['a', 'CANARY-ref-3']);
        const internalNote = await Promise.resolve('CANARY-note-4');
        if (internalNote === 'CANARY-literal-5') return;
        try { throw new Error('failed for CANARY-internal-2'); } catch {}
      }
      main();`,
  });
  const t = record('h.js', tmp);
  const values = JSON.stringify(t.events.filter((e) => e.kind !== 'run.source'));
  assert.deepStrictEqual(values.match(/CANARY[\w-]*|481516/g), null);
  assert.ok(!t.raw.includes('CANARY-literal-5'), 'quoted text on a line naming a hidden variable');
  assert.deepStrictEqual(t.reader.unusedHideNames(), ['misspeltName']);
  assert.match(t.res.stderr, /misspeltName/);
});

test('a mistake in .darrowhide stops the run instead of recording without it', () => {
  const tmp = project({ '.darrowhide': 'two words here\n', 'h.js': "console.log('ran');" });
  const res = node([cli, 'run', 'h.js'], tmp, { DARROW_HOME: temp() });
  assert.deepStrictEqual([res.status, res.stdout], [1, '']);
  assert.match(res.stderr, /\.darrowhide line 1/);
});

test('local variables are recorded, secrets hidden, and the program is unchanged', () => {
  const source = `
    function price(items) {
      let total = 0, password = 'CANARYlocal99';
      for (const item of items) total += item
      let n = 0
      n++
      const { token } = { token: 'CANARYtoken1234' }
      if (total > 1) total = total - 1; else total = 0;
      switch (n) { case 1: const z = n * 2; break; }
      const copy = password;
      for (const x in { a: 1 }) if (x) n = 7;
      let reads = 0;
      const box = { get v() { reads++; return 1; } };
      box.v = 2;
      return [total, n, reads, copy.length]
    }
    console.log(JSON.stringify(price([2, 3])));`;
  const t = record('v.js', project({ 'v.js': source }));
  assert.strictEqual(t.res.stdout, '[4,7,0,13]\n', t.res.stderr);
  const seen = t.of('state.locals').flatMap((e) => e.data.values).map(([name, v]) => `${name}=${v.status === 'redacted' ? 'hidden' : v.scalar ?? v.type}`);
  for (const expected of ['total=0', 'password=hidden', 'item=2', 'total=5', 'n=1', 'token=hidden', 'total=4', 'z=2', 'copy=hidden', 'x=a', 'n=7']) assert.ok(seen.includes(expected), `${expected} in ${seen}`);
  assert.doesNotMatch(t.raw, /CANARY/);
});

test('work continued from the request body events stays with its request', () => {
  const t = record('s.js', project({ 's.js': `
    const http = require('http');
    function handle(id, body, res) { res.end(id + body); }
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => handle(req.url.slice(1), body, res));
    });
    server.listen(0, async () => {
      const send = async (id) => {
        const r = await fetch('http://127.0.0.1:' + server.address().port + '/' + id, { method: 'POST', body: 'x'.repeat(200000), headers: { connection: 'close' } });
        await r.text();
      };
      await Promise.all([send('a'), send('b')]);
      server.close();
    });` }));
  assert.strictEqual(t.res.status, 0, t.res.stderr);
  const requests = t.executions.filter((e) => e.trigger === 'http_request');
  assert.strictEqual(requests.length, 2);
  for (const request of requests) {
    const mine = t.calls.filter((e) => e.exec === request.exec && t.name(e) === 'handle');
    assert.strictEqual(mine.length, 1, request.label);
    assert.strictEqual(`POST /${mine[0]!.data.args[0]![1].scalar}`, request.label);
  }
});

test('token counts stay visible, while tokens and anything else secret stay hidden', () => {
  const tmp = project({
    't.js': `
      function getTokenCount() { return 812; }
      function ask(maxTokens, tokenCount, prompt_tokens, MAX_TOKENS, totalTokenUsage) { return maxTokens; }
      function keys(token, resetToken, adminToken, secretTokenCount, apiKeyTokens) { return 1; }
      function text(maxTokens, refreshTokens) { return 2; }
      getTokenCount();
      ask(4096, 17, 33, 2048, 99);
      keys(100001, 100002, 100003, 100004, 100005);
      text('CANARY-max-1', ['CANARY-refresh-2']);
      console.log(JSON.stringify({ usage: { completion_tokens: 55, accessToken: 'CANARY-access-3' } }) && 'ok');`,
  });
  const t = record('t.js', tmp);
  assert.strictEqual(t.res.stdout, 'ok\n', t.res.stderr);
  const args = Object.fromEntries(t.of('function.enter').flatMap((e) => e.data.args).map(([name, v]) => [name, v.status === 'redacted' ? 'hidden' : v.scalar]));
  for (const [name, value] of Object.entries({ tokenCount: 17, prompt_tokens: 33, MAX_TOKENS: 2048, totalTokenUsage: 99 })) assert.strictEqual(args[name], value, name);
  for (const name of ['token', 'resetToken', 'adminToken', 'secretTokenCount', 'apiKeyTokens', 'refreshTokens', 'maxTokens']) assert.strictEqual(args[name], 'hidden', `${name} (last call)`);
  const first = t.of('function.enter').find((e) => t.name(e) === 'ask')!.data.args[0]![1];
  assert.strictEqual(first.scalar, 4096);
  assert.strictEqual(t.of('function.exit').find((e) => t.name(e) === 'getTokenCount')!.data.value!.scalar, 812);
  assert.ok(!JSON.stringify(t.events.filter((e) => e.kind !== 'run.source')).includes('CANARY'));
});

test('a recording that ends above its size limit says so', () => {
  const tmp = project({ 'big.js': `
    function f(s) { return s.length; }
    async function main() { let n = 0; for (let i = 0; i < 400; i++) n += f('x'.repeat(150) + i); return n; }
    main();` });
  const home = temp();
  const over = node([cli, 'run', '--max-mb', '0.02', 'big.js'], tmp, { DARROW_HOME: home });
  assert.strictEqual(over.status, 0, over.stderr);
  assert.match(over.stderr, /more than its limit of 0\.0 MB/);
  assert.match(node([cli, 'show'], tmp, { DARROW_HOME: home }).stdout, /more than its limit/);
  const within = node([cli, 'run', 'big.js'], tmp, { DARROW_HOME: temp() });
  assert.doesNotMatch(within.stderr, /more than its limit/);
});

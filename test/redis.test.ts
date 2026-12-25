// Against a real Redis server. Skipped where `redis-server` is not installed.
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { redisTarget, safeKey } from '../src/integrations/redis';
import { cli, node, plain, project, record, root, temp, withoutOwn } from './support/helpers';

const available = spawnSync('redis-server', ['--version']).status === 0;
const port = 6400 + (process.pid % 500);
let server: ChildProcess | undefined;
test.before(async () => {
  if (!available) return;
  server = spawn('redis-server', ['--port', String(port), '--save', '', '--appendonly', 'no', '--dir', temp()], { stdio: 'pipe' });
  await new Promise<void>((resolve) => server!.stdout!.on('data', (d: Buffer) => { if (d.includes('Ready to accept')) resolve(); }));
});
test.after(() => { server?.kill(); });

/** The same program for both libraries; `connect` yields an object with get, set, incr and quit. */
const CONNECT = {
  ioredis: `const Redis = require('ioredis'); const connect = async () => new Redis(${port});`,
  redis: `const { createClient } = require('redis'); const connect = async () => { const c = createClient({ url: 'redis://127.0.0.1:${port}' }); await c.connect(); return c; };`,
};

test('only key names are taken from a command, with secret parts hidden', () => {
  assert.deepStrictEqual(redisTarget('set', ['user:1', 'CANARY']), ['user:1']);
  assert.deepStrictEqual(redisTarget('auth', ['CANARY']), []);
  assert.deepStrictEqual(redisTarget('config', ['set', 'requirepass', 'CANARY']), []);
  assert.deepStrictEqual(redisTarget('eval', ['return 1', 1, 'CANARY']), []);
  assert.deepStrictEqual(redisTarget('mset', ['a', 'CANARY', 'b', 'CANARY']), ['a', 'b']);
  assert.strictEqual(safeKey('app:session:CANARY9f8a'), 'app:session:<hidden>');
  assert.strictEqual(safeKey(Buffer.from('x')), '<binary>');
});

for (const [library, connect] of Object.entries(CONNECT)) {
  test(`${library}: commands appear under the function that sent them, with their outcome`, { skip: !available }, () => {
    const t = record('r.js', project({ 'r.js': `${connect}
      async function save(db, id) { await db.set('user:' + id, 'CANARY-stored-value'); return db.get('user:' + id); }
      async function breakIt(db) { await db.set('word', 'abc'); await db.incr('word'); }
      async function main() {
        const db = await connect();
        await save(db, 7);
        await db.set('session:CANARY-session-id', '1');
        try { await breakIt(db); } catch (error) { console.log('caught', error.message); }
        await db.quit();
      }
      main();` }));
    assert.strictEqual(t.res.stdout, 'caught ERR value is not an integer or out of range\n', t.res.stderr);
    // node-redis does not announce QUIT, so it is left out of the comparison.
    const starts = t.of('operation.start').filter((e) => e.data.operation !== 'QUIT');
    assert.deepStrictEqual(starts.map((e) => [e.data.operation, e.data.target?.[0], t.name(e)]), [
      ['SET', 'user:7', 'save'], ['GET', 'user:7', 'save'], ['SET', 'session:<hidden>', 'main'],
      ['SET', 'word', 'breakIt'], ['INCR', 'word', 'breakIt'],
    ]);
    assert.strictEqual(t.of('operation.complete').filter((e) => starts.some((s) => s.data.opId === e.data.opId)).length, 4);
    const failed = t.of('operation.fail')[0]!;
    assert.deepStrictEqual([failed.data.opId, failed.data.error.className], [starts[4]!.data.opId, library === 'ioredis' ? 'ReplyError' : failed.data.error.className]);
    // The same error is followed from the command into the code that caught it.
    assert.strictEqual(t.of('exception.catch')[0]!.data.errorId, failed.data.errorId);
    assert.strictEqual(t.of('exception.throw').length, 0);
    assert.ok(!t.raw.includes('CANARY-session-id'));
    assert.ok(!JSON.stringify(starts).includes('CANARY'), 'stored values are never taken from commands');
    const shown = node([cli, 'show'], root, { DARROW_HOME: t.home }).stdout;
    assert.match(shown, /redis SET user:7 {2}→ ok, /);
    assert.match(shown, /first seen in redis INCR, called by breakIt/);
    assert.match(shown, /redis INCR word {2}→ failed: (Reply)?Error: ERR value/);
  });

  test(`${library}: an ignored failed command still crashes the program, as without Darrow`, { skip: !available }, () => {
    const dir = project({ 'u.js': `${connect}
      async function main() { const db = await connect(); await db.set('w', 'abc'); db.incr('w'); setTimeout(() => { console.log('survived'); process.exit(0); }, 300); }
      main();` });
    const a = plain('u.js', dir);
    const b = record('u.js', dir);
    assert.deepStrictEqual([b.res.status, b.res.stdout], [a.status, a.stdout], b.res.stderr);
    assert.strictEqual(a.status, 1);
  });

  test(`${library}: request commands stay with their request, and it can be switched off`, { skip: !available }, () => {
    const dir = project({ 's.js': `${connect}
      const http = require('node:http');
      async function main() {
        const db = await connect();
        const server = http.createServer(async (req, res) => { res.end(String(await db.get('page:' + req.url.slice(1)))); });
        server.listen(0, async () => {
          const base = 'http://127.0.0.1:' + server.address().port + '/';
          await Promise.all(['a', 'b'].map(async (p) => (await fetch(base + p, { headers: { connection: 'close' } })).text()));
          server.close(); await db.quit(); console.log('done');
        });
      }
      main();` });
    const t = record('s.js', dir);
    assert.strictEqual(t.res.stdout, 'done\n', t.res.stderr);
    const requests = t.executions.filter((e) => e.trigger === 'http_request');
    for (const request of requests) {
      assert.deepStrictEqual(t.of('operation.start').filter((e) => e.exec === request.exec).map((e) => e.data.target), [[`page:${request.label.slice(-1)}`]]);
    }
    const off = record('s.js', dir, { options: ['--without', 'redis'] }).of('operation.start');
    assert.deepStrictEqual(off.map((e) => e.data.system), ['http', 'http']); // only the two fetch calls of the program itself
  });
}

test('pipelines, transactions and ES module imports', { skip: !available }, () => {
  const dir = project({ 'p.mjs': `
    import Redis from 'ioredis';
    import { createClient } from 'redis';
    async function ioBatch(db) { return db.pipeline().set('p:1', '1').get('p:1').exec(); }
    async function nodeBatch(c) { return c.multi().set('m:1', '1').get('m:1').exec(); }
    const db = new Redis(${port});
    const c = createClient({ url: 'redis://127.0.0.1:${port}' }); await c.connect();
    console.log(JSON.stringify(await ioBatch(db)), JSON.stringify(await nodeBatch(c)));
    await db.quit(); await c.quit();` });
  // ES module imports do not use NODE_PATH, so the packages are linked in.
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'junction');
  const a = plain('p.mjs', dir);
  const t = record('p.mjs', dir);
  assert.strictEqual(t.res.stdout, a.stdout, t.res.stderr);
  assert.strictEqual(withoutOwn(t.res.stderr), '');
  const seen = t.of('operation.start').map((e) => `${e.data.integration} ${t.name(e)} ${e.data.operation} ${e.data.target?.[0] ?? ''}`.trim());
  for (const expected of ['ioredis ioBatch SET p:1', 'ioredis ioBatch GET p:1', 'node-redis nodeBatch MULTI 2 commands']) assert.ok(seen.includes(expected), `${expected} not in ${seen.join(' | ')}`);
});

test('a library version that cannot be observed is reported, not silently missed', () => {
  const dir = project({ 'v.js': "require('@redis/client'); function f() {} f();" });
  const fake = `${dir}/node_modules/@redis/client`;
  fs.mkdirSync(fake, { recursive: true });
  fs.writeFileSync(`${fake}/package.json`, '{"name":"@redis/client","version":"4.7.0"}');
  fs.writeFileSync(`${fake}/index.js`, '');
  const t = record('v.js', dir);
  assert.match(t.reader.summaryNow().gaps.join(), /@redis\/client 4\.7\.0 is older than 5\.12/);
});

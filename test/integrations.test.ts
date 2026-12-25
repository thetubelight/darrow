// Each integration against the real library: what is recorded, that nothing secret is, and that the program
// behaves as it does without Darrow. MongoDB tests need a `mongod` (PATH or DARROW_TEST_MONGOD), Cloudinary
// needs `openssl`; they are skipped otherwise.
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { reconstruct, siteLookup } from '../src/analysis/reconstruct';
import { safeUrl } from '../src/integrations/observe';
import { cli, node, plain, project, record, root, temp, type Recorded } from './support/helpers';

const mongod = process.env['DARROW_TEST_MONGOD'] ?? 'mongod';
const hasMongo = spawnSync(mongod, ['--version']).status === 0;
const hasOpenssl = spawnSync('openssl', ['version']).status === 0;
const port = 27100 + (process.pid % 500);
let server: ChildProcess | undefined;
test.before(async () => {
  if (!hasMongo) return;
  server = spawn(mongod, ['--port', String(port), '--bind_ip', '127.0.0.1', '--dbpath', temp()], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise<void>((resolve, reject) => {
    server!.stdout!.on('data', (d: Buffer) => { if (d.includes('Waiting for connections')) resolve(); });
    server!.on('exit', (code) => reject(new Error(`mongod stopped with ${code}`)));
  });
});
test.after(() => { server?.kill(); });

/** ES module imports ignore NODE_PATH, so the project gets a link to the libraries. */
function linked(files: Record<string, string>): string {
  const dir = project(files);
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'junction');
  return dir;
}
/** Records a program and checks that it printed and exited exactly as it does without Darrow. */
function same(file: string, dir: string, options: string[] = []): Recorded {
  const without = plain(file, dir);
  const t = record(file, dir, { options });
  assert.deepStrictEqual([t.res.status, t.res.stdout], [without.status, without.stdout], t.res.stderr);
  assert.deepStrictEqual(t.of('diagnostic.adapter_unavailable').map((e) => e.data.reason), []);
  return t;
}
/** Operations in order: who asked, what, about what, and how it ended. */
function operations(t: Recorded) {
  const end = new Map([...t.of('operation.complete'), ...t.of('operation.fail')].map((e) => [e.data.opId, e]));
  return t.of('operation.start').map((e) => {
    const done = end.get(e.data.opId);
    const how = !done ? 'no reply' : done.kind === 'operation.fail' ? `failed ${done.data.error.className}` : done.data.detail ?? 'ok';
    return [e.inv === undefined ? null : t.name(e), [e.data.operation, ...(e.data.target ?? [])].join(' '), how];
  });
}
const stored = (t: Recorded) => JSON.stringify([...t.of('operation.start'), ...t.of('operation.complete'), ...t.of('request.step')]);
const picture = (t: Recorded, label: string) => {
  const execution = t.executions.find((e) => e.label === label)!;
  return reconstruct(execution.exec, t.reader.executionEvents(execution.exec), siteLookup(t.reader.sourceTables()));
};

const APP = `
  const express = require('express');
  const app = express();
  const router = express.Router();
  app.use(express.json());
  app.use((req, res, next) => next());
  function check(req, res, next) { next(); }
  router.get('/items/:id', check, async function show(req, res) { await null; res.send('item'); });
  router.get('/refuse', function refuse(req, res, next) { next(new Error('refused')); });
  router.get('/crash', async function crash() { await null; throw new Error('boom'); });
  router.get('/deny', (req, res) => res.status(403).end());
  app.use('/api', router);
  app.use(function onError(error, req, res, next) { res.status(500).send(error.message); });
  const server = app.listen(0, async () => {
    const base = 'http://127.0.0.1:' + server.address().port;
    for (const p of ['/api/items/7', '/api/refuse', '/api/crash', '/api/deny', '/nowhere']) {
      const r = await fetch(base + p, { headers: { connection: 'close' } });
      console.log(r.status, (await r.text()).slice(0, 20));
    }
    server.close();
  });`;

test('express: the path of each request, who answered it, and errors handed to next()', () => {
  const t = same('app.js', project({ 'app.js': APP }));
  const stages = (label: string) => picture(t, label).path.map((s) => [s.role, s.name, s.inv !== undefined, s.outcome]);

  const item = picture(t, 'GET /api/items/7');
  assert.deepStrictEqual(stages('GET /api/items/7'), [
    ['middleware', 'jsonParser', false, 'passed_on'], ['middleware', '(unnamed)', true, 'passed_on'],
    ['middleware', 'check', true, 'passed_on'], ['handler', 'show', true, 'responded'],
  ]);
  assert.strictEqual(item.path[3]!.route, 'GET /api/items/:id');
  assert.strictEqual(item.response!.status, 200);
  assert.strictEqual(item.calls.get(item.response!.inv!)?.name, 'show');
  // A step is its own entry, not a child of the step whose next() led to it.
  assert.ok([...item.calls.values()].every((c) => c.parent === null));

  const refused = picture(t, 'GET /api/refuse');
  assert.deepStrictEqual(stages('GET /api/refuse').slice(2), [['handler', 'refuse', true, 'failed'], ['error_handler', 'onError', true, 'responded']]);
  assert.strictEqual(refused.errors[0]!.origin!.kind, 'step');
  assert.strictEqual(refused.errors[0]!.origin!.name, 'refuse');

  const crashed = picture(t, 'GET /api/crash');
  assert.strictEqual(crashed.path.find((s) => s.name === 'crash')!.outcome, 'failed');
  assert.strictEqual(crashed.errors.length, 1, 'the thrown error and the one handed to Express are one error');
  assert.strictEqual(crashed.errors[0]!.origin!.kind, 'thrown');

  assert.strictEqual(picture(t, 'GET /api/deny').response!.status, 403);
  const missing = picture(t, 'GET /nowhere');
  assert.deepStrictEqual(missing.path.map((s) => s.outcome), ['passed_on', 'passed_on']);
  assert.deepStrictEqual([missing.response!.status, missing.response!.stepId], [404, undefined]);

  const shown = node([cli, 'show', '4'], root, { DARROW_HOME: t.home }).stdout;
  assert.match(shown, /Path of the request[\s\S]*onError \(error handler\) → sent the response[\s\S]*response 500/);
});

test('express: can be switched off', () => {
  const t = record('app.js', project({ 'app.js': APP }), { options: ['--without', 'express,redis'] });
  assert.strictEqual(t.of('request.step').length, 0);
  assert.strictEqual(t.of('request.response').length, 5);
});

test('passwords and tokens: the operation and its outcome, never the password, hash, token or key', () => {
  const t = same('s.js', project({ 's.js': `
    const bcrypt = require('bcrypt');
    const bcryptjs = require('bcryptjs');
    const jwt = require('jsonwebtoken');
    async function passwords(password) {
      const hash = await bcrypt.hash(password, 4);
      console.log(await bcrypt.compare(password, hash), await bcryptjs.compare('CANARY' + 'wrong', hash));
      console.log(bcryptjs.compareSync(password, bcryptjs.hashSync(password, 4)));
      await new Promise((done) => bcryptjs.compare(password, hash, (e, ok) => { console.log('callback', ok); done(); }));
    }
    function tokens(secretKey) {
      const token = jwt.sign({ user: 'CANARY' + 'claim' }, secretKey);
      console.log(typeof jwt.verify(token, secretKey).iat);
      try { jwt.verify(token, 'other'); } catch (error) { console.log(error.message); }
    }
    passwords('CANARY' + 'password').then(() => tokens('CANARY' + 'key'));` }));
  assert.deepStrictEqual(operations(t), [
    ['passwords', 'hash cost 4', 'ok'], ['passwords', 'compare', 'password matched'], ['passwords', 'compare', 'password did not match'],
    ['passwords', 'hash cost 4', 'ok'], ['passwords', 'compare', 'password matched'], ['Promise callback', 'compare', 'password matched'],
    ['tokens', 'sign', 'ok'], ['tokens', 'verify', 'ok'], ['tokens', 'verify', 'failed JsonWebTokenError'],
  ]);
  assert.ok(!t.raw.includes('CANARYpassword') && !t.raw.includes('CANARYkey') && !t.raw.includes('CANARYwrong'));
  assert.ok(!/\$2[aby]\$/.test(t.raw), 'no password hash');
  assert.ok(!/eyJ[\w-]{4,}\./.test(t.raw), 'no token');
});

test('bcryptjs, axios and fetch used from ES modules', () => {
  const t = same('m.mjs', linked({ 'm.mjs': `
    import http from 'node:http';
    import bcrypt, { hashSync } from 'bcryptjs';
    import axios from 'axios';
    async function main(base) {
      console.log(await bcrypt.compare('a', hashSync('a', 4)));
      console.log((await axios.get('/thing?key=' + 'CANARY', { baseURL: base + '/api' })).status);
    }
    const server = http.createServer((q, s) => s.end('ok')).listen(0, async () => {
      await main('http://127.0.0.1:' + server.address().port); server.close(); server.closeAllConnections();
    });` }));
  const mine = operations(t).filter((o) => o[0] === 'main');
  assert.deepStrictEqual(mine.map((o) => [o[1]!.replace(/:\d+/, ''), o[2]]), [['hash cost 4', 'ok'], ['compare', 'password matched'], ['GET http://127.0.0.1/api/thing', 'status 200']]);
  assert.ok(!stored(t).includes('CANARY'));
});

test('validation: whether input passed and which fields did not, never the input', () => {
  const t = same('v.js', project({ 'v.js': `
    const { z } = require('zod');
    const Joi = require('joi');
    const Form = z.object({ age: z.number(), password: z.string().min(20, 'too short') });
    function check(input) {
      console.log(Form.safeParse(input).success, Form.safeParse({ age: 1, password: 'x'.repeat(30) }).success);
      try { Form.parse(input); } catch (error) { console.log(error.issues.length); }
      console.log(!!Joi.object({ pin: Joi.string().pattern(/^\\d+$/) }).validate({ pin: input.password }).error);
    }
    check({ age: 'old', password: 'CANARY' + 'value' });` }));
  assert.deepStrictEqual(operations(t), [
    ['check', 'safeParse', '2 problems: age: Invalid input: expected number, received string; password: too_small'],
    ['check', 'safeParse', 'passed'],
    ['check', 'parse', 'failed ZodError'],
    ['check', 'validate', '1 problem: pin: string.pattern.base'],
  ]);
  assert.ok(!stored(t).includes('CANARY'));
});

test('web requests: method and address without secrets, the status, and failures that still crash', () => {
  const t = same('w.js', project({ 'w.js': `
    const http = require('node:http');
    const axios = require('axios');
    async function call(base) {
      console.log((await fetch(base + '/reset/CANARY9f8a7b?token=' + 'CANARY', { headers: { authorization: 'CANARY' } })).status);
      console.log((await fetch(new Request(base + '/auth/login', { method: 'post', body: 'CANARY' }))).status);
      await axios.post(base + '/fail', { card: 'CANARY' }).catch((e) => console.log(e.response.status));
      await fetch('http://127.0.0.1:1/').catch((e) => console.log(e.message));
    }
    const server = http.createServer((q, s) => { s.statusCode = q.url === '/fail' ? 500 : 200; s.end(); }).listen(0, async () => {
      await call('http://127.0.0.1:' + server.address().port); server.close(); server.closeAllConnections();
    });` }));
  const mine = operations(t).filter((o) => o[0] === 'call').map((o) => [o[1]!.replace(/(127\.0\.0\.1):(?!1\/)\d+/, '$1'), o[2]]);
  assert.deepStrictEqual(mine, [
    ['GET http://127.0.0.1/reset/<hidden>', 'status 200'], ['POST http://127.0.0.1/auth/login', 'status 200'],
    ['POST http://127.0.0.1/fail', 'failed AxiosError'], ['GET http://127.0.0.1:1/', 'failed TypeError'],
  ]);
  assert.ok(!stored(t).includes('CANARY'));

  const dir = project({ 'u.js': `function go() { fetch('http://127.0.0.1:1/'); setTimeout(() => { console.log('survived'); process.exit(0); }, 2000); } go();` });
  const a = plain('u.js', dir);
  const b = record('u.js', dir);
  assert.deepStrictEqual([b.res.status, b.res.stdout], [a.status, a.stdout]);
  assert.strictEqual(a.status, 1);
});

test('addresses never keep user names, passwords or query strings', () => {
  assert.strictEqual(safeUrl('https://user:CANARY@host.test/a/b?sig=CANARY#x'), 'https://host.test/a/b');
  assert.strictEqual(safeUrl('/users/7', 'http://host.test/v1/'), 'http://host.test/v1/users/7');
  assert.strictEqual(safeUrl('http://host.test/auth/login'), 'http://host.test/auth/login');
  assert.strictEqual(safeUrl('http://host.test/invite/Xy12ab34'), 'http://host.test/invite/<hidden>');
});

test('cloudinary uploads: folder and resource facts, never keys or addresses', { skip: !hasOpenssl }, () => {
  const dir = project({ 'c.js': `
    const https = require('node:https');
    const fs = require('node:fs');
    const cloudinary = require('cloudinary').v2;
    async function send() {
      const ok = await cloudinary.uploader.upload('data:text/plain;base64,aGk=', { folder: 'avatars' });
      console.log(ok.format, ok.secure_url);
      await cloudinary.uploader.destroy('bad').catch((e) => console.log((e.error ?? e).message));
      await new Promise((done) => cloudinary.uploader.upload('data:text/plain;base64,aGk=', (error, result) => { console.log('callback', result.format); done(); }));
    }
    const server = https.createServer({ key: fs.readFileSync('key.pem'), cert: fs.readFileSync('cert.pem') }, (q, s) => {
      q.resume(); q.on('end', () => {
        s.statusCode = q.url.includes('destroy') ? 400 : 200;
        s.setHeader('content-type', 'application/json');
        s.end(JSON.stringify(s.statusCode === 400 ? { error: { message: 'no such image' } } : { resource_type: 'image', format: 'png', bytes: 2, secure_url: 'https://x/CANARYsigned' }));
      });
    }).listen(0, '127.0.0.1', async () => {
      cloudinary.config({ cloud_name: 'demo', api_key: 'CANARY' + 'key', api_secret: 'CANARY' + 'secret', upload_prefix: 'https://127.0.0.1:' + server.address().port, ca: fs.readFileSync('cert.pem') });
      await send(); server.close(); server.closeAllConnections();
    });` });
  assert.strictEqual(spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'key.pem', '-out', 'cert.pem', '-days', '2', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'], { cwd: dir }).status, 0);
  const env = { NODE_EXTRA_CA_CERTS: path.join(dir, 'cert.pem') };
  const without = plain('c.js', dir, env);
  const t = record('c.js', dir, { env });
  assert.strictEqual(t.res.stdout, without.stdout, t.res.stderr);
  assert.match(t.res.stdout, /^png [^]*no such image[^]*callback png/);
  assert.strictEqual(t.res.status, 0, t.res.stderr);
  assert.deepStrictEqual(operations(t), [
    ['send', 'upload folder avatars', 'image, png, 2 bytes'], ['send', 'destroy bad', 'failed CloudinaryError 400'], ['Promise callback', 'upload', 'image, png, 2 bytes'],
  ]);
  assert.ok(!stored(t).includes('CANARY'));
});

test('mongoose and the MongoDB driver: model, field names and counts, never values', { skip: !hasMongo }, () => {
  const t = same('d.js', project({ 'd.js': `
    const mongoose = require('mongoose');
    const User = mongoose.model('User', new mongoose.Schema({ email: { type: String, unique: true }, note: String }));
    User.schema.pre('save', function () {});
    async function work(email) {
      await User.create({ email, note: 'CANARY' + 'doc' });
      const user = new User({ email: 'b' }); await user.save();
      console.log((await User.findOne({ email })).email, await User.findOne({ email: 'nobody' }));
      console.log((await User.find({ email: /./ }).sort('email').lean()).length, await User.countDocuments());
      console.log((await User.updateOne({ email }, { note: 'x' })).matchedCount);
      console.log((await User.aggregate([{ $match: {} }])).length);
      await User.create({ email }).catch((error) => console.log(error.code));
      const logs = mongoose.connection.db.collection('logs');
      await logs.insertOne({ note: 'CANARY' + 'log' });
      console.log((await logs.find({ note: 'CANARY' + 'log' }).toArray()).length, (await logs.deleteMany({})).deletedCount);
    }
    async function main() {
      await mongoose.connect('mongodb://127.0.0.1:${port}/darrow_' + Math.random().toString(36).slice(2));
      await User.init();
      await work('a@x.test');
      await mongoose.connection.db.dropDatabase(); await mongoose.disconnect();
    }
    main();` }));
  assert.deepStrictEqual(operations(t).filter((o) => o[0] === 'work'), [
    ['work', 'create User', 'ok'], ['work', 'save User', 'ok'],
    ['work', 'findOne User by email', '1 document'], ['work', 'findOne User by email', 'nothing found'],
    ['work', 'find User by email', '2 documents'], ['work', 'countDocuments User', 'count 2'],
    ['work', 'updateOne User by email', 'matched 1, changed 1'], ['work', 'aggregate User', '2 documents'],
    ['work', 'create User', 'failed MongoServerError'],
    ['work', 'insertOne logs', 'inserted 1'], ['work', 'find logs by note', '1 document'], ['work', 'deleteMany logs', 'deleted 1'],
  ]);
  assert.ok(!stored(t).includes('CANARY'));
});

test('a library used in a way that cannot be observed is reported, not silently missing', () => {
  const t = record('m.mjs', linked({ 'm.mjs': `
    import { z } from 'zod';
    console.log(z.string().safeParse('a').success);` }));
  assert.strictEqual(t.res.stdout.trim(), 'true');
  assert.deepStrictEqual(t.of('diagnostic.adapter_unavailable').map((e) => e.data.reason), [
    'zod loaded with `import` cannot be observed, so its checks are not recorded (`require` can be)',
  ]);
});

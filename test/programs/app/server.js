'use strict';
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { z } = require('zod');
const db = require('./db');
const Body = z.object({ id: z.string(), password: z.string().min(3), delay: z.number() });
const KEY = 'CANARY_signing_key';

function ensureValid(body) { return Body.parse(body); }
async function authenticate(id, password, delay) {
  const user = await db.findUser(id, delay);
  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) throw new Error('bad password for ' + id);
  return jwt.sign({ sub: id }, KEY);
}
const app = express();
app.use(express.json());
app.post('/login/:id', async (req, res) => {
  const input = ensureValid(req.body);
  const token = await authenticate(input.id, input.password, input.delay);
  res.json({ id: input.id, sub: jwt.verify(token, KEY).sub });
});
app.use((err, req, res, next) => res.status(401).json({ error: err.message }));
const server = app.listen(0, async () => {
  const url = `http://127.0.0.1:${server.address().port}/login/`;
  const call = async (id, password, delay) => {
    const r = await fetch(url + id, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer CANARYheader123' }, body: JSON.stringify({ id, password, delay }) });
    return `${r.status} ${await r.text()}`;
  };
  const results = await Promise.all([call('slow', 'pw-slow', 60), call('fast', 'pw-fast', 5), call('wrong', 'nope', 30)]);
  console.log(results.join('\n'));
  server.close();
});

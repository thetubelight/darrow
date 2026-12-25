// A small Express application answering many requests, to measure what the integrations cost.
const express = require('express');
const jwt = require('jsonwebtoken');
const { z } = require('zod');

const app = express();
app.use(express.json());
const Item = z.object({ name: z.string(), count: z.number() });
function auth(req, res, next) { req.user = jwt.verify(req.headers.authorization.slice(7), 'bench'); next(); }
function total(items) { let sum = 0; for (const item of items) sum += item.count; return sum; }
app.post('/items', auth, async function add(req, res) {
  const item = Item.parse(req.body);
  await new Promise((resolve) => setImmediate(resolve));
  res.json({ total: total([item, item, item]) });
});

const server = app.listen(0, async () => {
  const url = `http://127.0.0.1:${server.address().port}/items`;
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${jwt.sign({ id: 1 }, 'bench')}` };
  const send = () => fetch(url, { method: 'POST', headers, body: '{"name":"pen","count":2}' }).then((r) => r.text());
  for (let i = 0; i < 100; i++) await send();
  const started = process.hrtime.bigint();
  for (let i = 0; i < 1000; i++) await send();
  console.log(JSON.stringify({ ms: Number(process.hrtime.bigint() - started) / 1e6 }));
  server.closeAllConnections();
  server.close();
});

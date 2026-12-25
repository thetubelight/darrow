'use strict';
// MODE=tight: many tiny functions (worst case). MODE=io: request-like work dominated by waiting and hashing.
const crypto = require('node:crypto');
const mode = process.env.MODE;
function price(item) { if (item.qty > 0) return item.price * item.qty; return 0; }
function total(items) { let s = 0; for (const i of items) s += price(i); return s; }
const items = Array.from({ length: 20 }, (_, i) => ({ id: i, price: i + 1, qty: i % 3 }));
async function handle(n) {
  await new Promise((r) => setTimeout(r, 2));
  crypto.pbkdf2Sync('x', 'salt', 2000, 32, 'sha256');
  return total(items) + n;
}
(async () => {
  const start = process.hrtime.bigint();
  const cpu = process.cpuUsage();
  if (mode === 'tight') for (let i = 0; i < 2000; i++) total(items);
  else for (let i = 0; i < Number(process.env.ROUNDS || 40); i++) await Promise.all([handle(i), handle(i + 1), handle(i + 2)]);
  const used = process.cpuUsage(cpu);
  console.log(JSON.stringify({ ms: Number(process.hrtime.bigint() - start) / 1e6, cpuMs: (used.user + used.system) / 1000, rssMB: process.resourceUsage().maxRSS / 1024 }));
})();

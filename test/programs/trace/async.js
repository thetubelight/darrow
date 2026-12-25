const { EventEmitter } = require('node:events');
const sleep = (ms, v) => new Promise((r) => setTimeout(() => r(v), ms));
const fail = (ms) => new Promise((_, j) => setTimeout(() => j(new Error('nope')), ms));
async function leaf(tag, ms) { await sleep(ms); return mark(tag); }
function mark(tag) { return tag; }
async function branchA() { await leaf('a1', 15); await leaf('a2', 1); return mark('A'); }
async function branchB() { await leaf('b1', 5); return mark('B'); }
async function parallel() { await Promise.all([branchA(), branchB()]); return mark('parallel'); }
async function settled() { await Promise.allSettled([leaf('s', 1), fail(1)]); return mark('settled'); }
async function raced() { return await Promise.race([leaf('fast', 1), leaf('slow', 20)]); }
async function caught() { try { await fail(1); } catch { mark('inCatch'); } return mark('afterCatch'); }
async function cleanup() { try { await fail(1); } finally { mark('inFinally'); } }
async function outer() { try { await inner(); } catch (e) { mark('outerCatch'); } }
async function inner() { await fail(1); }
async function thenableUser() { await { then(r) { r(1); } }; return mark('afterThenable'); }
function onTick() { return mark('timer'); }
function onEvent() { return mark('event'); }
async function emits() { await sleep(1); const e = new EventEmitter(); e.on('x', onEvent); e.emit('x'); }
function returnsPromise() { return fail(1); }
async function passthrough() { return returnsPromise(); }
async function main() {
  await parallel(); await settled(); await raced(); await caught();
  await cleanup().catch(() => {}); await outer(); await thenableUser(); await emits();
  await passthrough().catch(() => {});
  setTimeout(onTick, 1);
}
main();

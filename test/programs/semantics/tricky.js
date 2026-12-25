'use strict';
const log = (...a) => console.log(...a);
const obj = { n: 3, m() { return this.n; }, get g() { log('getter ran'); return 1; } };
log(obj.m());
const arrowObj = () => ({ a: 1 });
const curried = a => b => c => a + b + c;
const tern = x => x?1:x===0?2:3
log(JSON.stringify(arrowObj()), curried(1)(2)(3), tern(1), tern(0), tern(null));
function defaults(a = obj.n > 1 ? 'big' : 'small', { b = a } = {}) { return a + b; }
log(defaults());
function args() { return arguments.length; }
log(args(1, 2, 3), defaults.length, args.name);
class Base { constructor() { this.kind = new.target.name; } who() { return 'base'; } }
class Child extends Base {
  #secretive = this.kind ? 1 : 0;
  static s = (() => 7)();
  constructor() { super(); if (!this.kind) return; }
  who() { return 'child>' + super.who() + this.#secretive; }
}
log(new Child().who(), new Child().kind, Child.s);
function order() { const seen = []; const f = (x) => (seen.push(x), x); const g = (a, b) => a + b; g(f(1), f(2)); return seen.join(); }
log(order());
function loops() {
  let out = '';
  outer: for (let i = 0; i < 3; i++) for (const j of [0, 1, 2]) { if (j === 2) continue outer; if (i === 2) break outer; out += i + '' + j + ' '; }
  let k = 0; do k++; while (k < 3)
  while (k > 0) k--
  const fns = []; for (let i = 0; i < 3; i++) fns.push(() => i);
  return out + k + fns.map((f) => f()).join('');
}
log(loops());
function sw(v) { switch (v) { case 1: let a = 'one'; return a; case 2: case 3: return"two-three"; default: return(v) } }
log(sw(1), sw(2), sw(3), sw(9));
function fin() { try { return 'try'; } finally { log('finally'); } }
function override() { try { throw new Error('x'); } finally { return 'overridden'; } }
function bare(x) { if (x) return
  return 2 }
log(fin(), override(), bare(true), bare(false));
const err = new TypeError('same object');
function rethrow() { try { thrower(); } catch (e) { throw e; } }
function thrower() { throw err; }
try { rethrow(); } catch (e) { log(e === err, e.constructor.name, e.stack.split('\n')[1].replace(/:\d+\)?$/, '')); }
try { (function () { throw 'primitive'; })(); } catch (e) { log(typeof e, e); }
function hoisted() { return helper(); function helper() { return 'hoisted'; } }
function collide() { var h; function h() {} return typeof h; }
log(hoisted(), collide());
function* gen() { const x = yield 1; log('got', x); yield 2; }
const it = gen(); log(it.next().value, it.next('v').value, it.next().done);
const fieldKey = async () => { class K { [await Promise.resolve('k')] = 1; } return Object.keys(new K()).join(); };
(async () => {
  const marks = [];
  const a = (async () => { marks.push('a1'); await null; marks.push('a2'); await null; marks.push('a3'); })();
  const b = Promise.resolve().then(() => marks.push('b1')).then(() => marks.push('b2')).then(() => marks.push('b3'));
  await Promise.all([a, b]);
  log(marks.join());
  const p = Promise.resolve(1);
  const same = async () => p;
  log(same() === p, await same(), await fieldKey());
  const thenable = { then(ok) { log('then called'); ok('thenable'); } };
  log(await thenable);
})();
function sloppy() {}

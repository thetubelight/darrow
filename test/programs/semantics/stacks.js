const frames = (e) => e.stack.split('\n').filter((l) => l.includes('stacks.js')).join('\n');
function inner(x) { if (x) { throw new Error('deep'); } return x }
const middle = (x) => inner(x);
class Service { run(x) { return middle(x) } }
try { new Service().run(1); } catch (e) { console.log(frames(e)); }
async function later() { await null; new Service().run(2) }
later().catch((e) => { console.log(frames(e)); const n = null; n.boom(); });

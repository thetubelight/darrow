async function later() { await null; throw new Error('unhandled boom'); }
console.log('before');
later();

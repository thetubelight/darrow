function boom() { throw new Error('uncaught boom'); }
console.log('before');
boom();

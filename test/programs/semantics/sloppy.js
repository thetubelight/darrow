function f(a) { arguments[0] = 9; return a; }
function g() { return typeof this; }
function h(x) { with (x) { return y ? y : 0; } }
function i() { undeclared = 4; return undeclared; }
console.log(f(1), g(), h({ y: 5 }), i(), eval('(function(){return 6})()'));
const vm = require('vm');
const serialised = function (x) { if (x) return x * 2; return 0; };
console.log(serialised.toString(), String((y) => y ? 1 : 2), vm.runInNewContext('(' + serialised + ')(21)', {}));
console.log(Function.prototype.toString.toString().includes('[native code]') || 'patched');

function login(email, password, opts) { return { token: 'CANARY_token_return', ok: true }; }
function destructured({ password: p, user }) { return user; }
function headers(h) { return h; }
function patterns(a, b, c, d) { return a; }
function generateApiKey() { return 'CANARY_generated'; }
function mapped(m) { return m.size; }
function thrower(url) { throw new Error('connect failed ' + url); }
let getterRuns = 0, trapRuns = 0;
function probes(o, p) { return 1; }
function longSecret(s) { return 1; }
login('a@b.c', 'CANARY_positional', { apiKey: 'CANARY_apikey', nested: { client_secret: 'CANARY_nested', passwordHash: 'CANARY_hash' } });
destructured({ password: 'CANARY_destructured', user: 'u' });
headers({ Authorization: 'CANARY_authz', Cookie: 'CANARY_cookie', 'set-cookie': ['CANARY_setcookie'] });
patterns('Bearer CANARYbearer12345', 'eyJhbGciOiJIUzI1NiJ9.eyJDQU5BUlkiOjF9.CANARYsig', 'mongodb://admin:CANARY_conn@db/x', 'https://x.test/f?signature=CANARY_signed');
generateApiKey();
mapped(new Map([['password', 'CANARY_mapvalue']]));
try { thrower('postgres://u:CANARY_errmsg@h/db'); } catch {}
probes({ get danger() { getterRuns++; return 1; }, toJSON() { getterRuns++; return {}; } },
  new Proxy({}, { get() { trapRuns++; }, ownKeys() { trapRuns++; return []; }, getPrototypeOf() { trapRuns++; return null; } }));
longSecret('x'.repeat(190) + ' Bearer CANARYboundary123456');
console.log(getterRuns, trapRuns);
// Known limitation: nothing marks this value as sensitive.
function innocuous(value) { return 1; }
innocuous('CANARY_unmarked');

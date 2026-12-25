// Slowdown caused by recording. "io" resembles request handling; "tight" is the worst case.
import path from 'node:path';
import { plain, programs, record } from './support/helpers';

const dir = path.join(programs, 'bench');
const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1]!;
const RUNS = 9;
for (const MODE of ['io', 'tight']) {
  let base: number | undefined;
  for (const profile of ['not recorded', 'default', 'deep']) {
    const ms: number[] = [];
    let extra = {};
    for (let i = 0; i < RUNS; i++) {
      if (profile === 'not recorded') { ms.push((JSON.parse(plain('workload.js', dir, { MODE }).stdout) as { ms: number }).ms); continue; }
      const t = record('workload.js', dir, { env: { MODE }, options: ['--profile', profile] });
      ms.push((JSON.parse(t.res.stdout) as { ms: number }).ms);
      extra = { events: t.events.length, recordingMB: +(Buffer.byteLength(t.raw) / 1e6).toFixed(2) };
    }
    const time = median(ms);
    base ??= time;
    console.log(MODE.padEnd(6), profile.padEnd(13), JSON.stringify({ ms: +time.toFixed(1), slower: `${((time / base - 1) * 100).toFixed(0)}%`, ...extra }));
  }
}

// Request handling with Express, a token check and validation: what the integrations add.
let plainMs: number | undefined;
for (const [name, options] of [['not recorded', null], ['default', []], ['no integrations', ['--without', 'express,jsonwebtoken,zod,fetch']]] as const) {
  const ms: number[] = [];
  let events = 0;
  for (let i = 0; i < RUNS; i++) {
    if (!options) { ms.push((JSON.parse(plain('server.js', dir).stdout) as { ms: number }).ms); continue; }
    const t = record('server.js', dir, { options: [...options] });
    ms.push((JSON.parse(t.res.stdout) as { ms: number }).ms);
    events = t.events.length;
  }
  const time = median(ms);
  plainMs ??= time;
  console.log('server', name.padEnd(15), JSON.stringify({ msPer1000: +time.toFixed(1), slower: `${((time / plainMs - 1) * 100).toFixed(0)}%`, ...(events && { events }) }));
}

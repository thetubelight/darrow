// Source map for insertion-only edits: lines are unchanged, columns shift.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The package's type declarations do not parse under this TypeScript version, so the one call used is typed here.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const remapping = require('@jridgewell/remapping') as (map: unknown, loader: (file: string, ctx: { depth: number }) => unknown) => { toString(): string };

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function vlq(n: number): string {
  let v = n < 0 ? (-n << 1) | 1 : n << 1;
  let out = '';
  do { const digit = v & 31; v >>>= 5; out += B64[v ? digit | 32 : digit]; } while (v);
  return out;
}
type Inserted = readonly { pos: number; len: number }[];
/** `inserted` and `tokens` are in ascending source order. */
function mappings(source: string, inserted: Inserted, tokens: readonly number[]): string {
  const starts = [0];
  for (const m of source.matchAll(/\r\n|[\n\r\u2028\u2029]/g)) starts.push(m.index! + m[0].length);
  let line = 0, shift = 0, edit = 0, token = 0, out = '';
  let prevGen = 0, prevLine = 0, prevCol = 0, first = true;
  const segment = (gen: number, col: number) => {
    out += (first ? '' : ',') + vlq(gen - prevGen) + 'A' + vlq(line - prevLine) + vlq(col - prevCol);
    first = false; prevGen = gen; prevLine = line; prevCol = col;
  };
  for (; line < starts.length; line++) {
    if (line) out += ';';
    const end = line + 1 < starts.length ? starts[line + 1]! : source.length + 1;
    shift = 0; prevGen = 0; first = true;
    segment(0, 0);
    while (true) {
      const e = edit < inserted.length && inserted[edit]!.pos < end ? inserted[edit]!.pos : Infinity;
      const t = token < tokens.length && tokens[token]! < end ? tokens[token]! : Infinity;
      if (e === Infinity && t === Infinity) break;
      const col = Math.min(e, t) - starts[line]!;
      if (e <= t) { segment(col + shift, col); shift += inserted[edit++]!.len; }
      else { segment(col + shift, col); token++; }
    }
  }
  return out;
}
// If the file is already generated (has its own map), chain ours onto it so positions reach the true original.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function existingMap(source: string, url: string): any {
  const found = [...source.matchAll(/^\/\/[#@] sourceMappingURL=(\S+)\s*$/gm)].pop();
  if (!found) return null;
  try {
    const ref = found[1]!;
    if (ref.startsWith('data:')) {
      const comma = ref.indexOf(',');
      const body = ref.slice(comma + 1);
      return JSON.parse(ref.slice(0, comma).includes('base64') ? Buffer.from(body, 'base64').toString('utf8') : decodeURIComponent(body));
    }
    const file = fileURLToPath(new URL(ref, url));
    if (fs.statSync(file).size > 20e6 || path.extname(file) !== '.map') return null;
    const map = JSON.parse(fs.readFileSync(file, 'utf8'));
    // Sources are relative to the map file, not to the module.
    map.sources = map.sources.map((s: string | null) => (s == null ? s : new URL((map.sourceRoot || '') + s, pathToFileURL(file)).href));
    delete map.sourceRoot;
    return map;
  } catch { return null; }
}
export function sourceMapComment(source: string, url: string, inserted: Inserted, tokens: readonly number[]): string {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let map: any = { version: 3, sources: [url], sourcesContent: [source], names: [], mappings: mappings(source, inserted, tokens) };
  const previous = existingMap(source, url);
  if (previous) {
    const chained = remapping(map, (file: string, ctx: { depth: number }) => (ctx.depth === 1 && file === url ? previous : null));
    map = JSON.parse(chained.toString());
  }
  return `\n//# sourceMappingURL=data:application/json;base64,${Buffer.from(JSON.stringify(map)).toString('base64')}\n`;
}


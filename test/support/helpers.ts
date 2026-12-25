import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import type { EventKind, EventOf, Site, StoredEvent } from '../../src/core/events';
import { FileTraceStore, type ExecutionDetail, type FileTraceReader } from '../../src/store/reader';
import { META, SEGMENT } from '../../src/store/layout';

export const root = path.resolve(__dirname, '..', '..', '..');
export const cli = path.join(root, 'dist', 'src', 'cli', 'main.js');
export const programs = path.join(root, 'test', 'programs');
export const temp = (prefix = 'darrow-'): string => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

/** A temporary project holding the given files. */
export function project(files: Record<string, string>, prefix?: string): string {
  const dir = temp(prefix);
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  return dir;
}
// The test runner sets FORCE_COLOR when run in a terminal, which would colour the output being compared.
const inherited = { ...process.env };
delete inherited['FORCE_COLOR'];
export function node(args: string[], cwd: string, env: Record<string, string> = {}): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, args, { cwd, encoding: 'utf8', timeout: 90_000, maxBuffer: 64e6, env: { ...inherited, NODE_PATH: path.join(root, 'node_modules'), ...env } });
}
export const plain = (file: string, cwd: string, env: Record<string, string> = {}): SpawnSyncReturns<string> => node([file], cwd, env);

export interface Recorded {
  res: SpawnSyncReturns<string>;
  home: string;
  dir: string;
  reader: FileTraceReader;
  events: StoredEvent[];
  raw: string;
  bytes(): number;
  executions: ExecutionDetail[];
  of<K extends EventKind>(kind: K): EventOf<K>[];
  calls: EventOf<'function.enter'>[];
  /** The function a call or an event inside a call belongs to. */
  site(event: StoredEvent): Site;
  name(event: StoredEvent): string;
  parentName(call: EventOf<'function.enter'>): string | null;
}
export function load(home: string, res: SpawnSyncReturns<string>): Recorded {
  const store = new FileTraceStore(home);
  const id = store.ids()[0];
  if (!id) throw new Error('nothing was recorded\n' + res.stderr);
  const dir = path.join(home, id);
  const reader = store.read(id);
  const events = [...reader.information(), ...reader.executionsNow().flatMap((e) => reader.executionEvents(e.exec))].sort((a, b) => a.seq - b.seq);
  const files = () => fs.readdirSync(dir).filter((n) => n === META || SEGMENT.test(n)).map((n) => path.join(dir, n));
  const sites = new Map(reader.sourceTables().flatMap((t) => t.sites).map((s) => [s.siteId, s]));
  const of = <K extends EventKind>(kind: K) => events.filter((e): e is EventOf<K> => e.kind === kind);
  const calls = of('function.enter');
  const byInv = new Map(calls.map((c) => [c.inv!, c]));
  const site = (e: StoredEvent) => sites.get((('inv' in e ? byInv.get(e.inv!)?.site : undefined) ?? -1))!;
  const name = (e: StoredEvent) => site(e).name!;
  return {
    res, home, dir, reader, events,
    // Read only when asked for: a very large recording does not fit in one string.
    get raw() { return files().map((f) => fs.readFileSync(f, 'utf8')).join(''); },
    bytes: () => files().reduce((total, f) => total + fs.statSync(f).size, 0),
    executions: reader.executionsNow(), of, calls, site, name,
    parentName: (c) => (c.data.parent === null ? null : name(byInv.get(c.data.parent)!)),
  };
}
export function record(file: string, cwd: string, { env = {}, options = [] as string[] } = {}): Recorded {
  const home = temp('darrow-home-');
  const res = node([cli, 'run', ...options, file], cwd, { ...env, DARROW_HOME: home });
  return load(home, res);
}
/** Line number of the first source line containing `needle`. */
export const lineOf = (file: string, needle: string): number => fs.readFileSync(file, 'utf8').split('\n').findIndex((l) => l.includes(needle)) + 1;
/** Darrow's own status lines, which are expected on stderr. */
export const withoutOwn = (stderr: string): string => stderr.replace(/^darrow:.*\r?\n/gm, '');
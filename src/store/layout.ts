// Where recordings live: per-user storage, never inside the project (PRIVACY_SECURITY.md section 8).
import os from 'node:os';
import path from 'node:path';

export function traceRoot(): string {
  if (process.env['DARROW_HOME']) return path.resolve(process.env['DARROW_HOME']);
  if (process.platform === 'win32') return path.join(process.env['LOCALAPPDATA'] || path.join(os.homedir(), 'AppData', 'Local'), 'Darrow', 'traces');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'Darrow', 'traces');
  return path.join(process.env['XDG_DATA_HOME'] || path.join(os.homedir(), '.local', 'share'), 'darrow', 'traces');
}
export const isTraceId = (id: string): boolean => /^[A-Za-z0-9_-]{1,80}$/.test(id);
/** Holds run information, source tables and diagnostics. Never evicted. */
export const META = 'meta.jsonl';
export const segmentName = (n: number): string => `events-${String(n).padStart(6, '0')}.jsonl`;
/** Built from the segments after a run, so views need not read everything. Safe to delete. */
export const INDEX = 'index.json';
export const SEGMENT = /^events-(\d{6,})\.jsonl$/;

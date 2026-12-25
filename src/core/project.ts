// Which project a recording belongs to. Only a digest of the folder is stored, never the path itself.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function projectId(folder: string): string {
  let real = path.resolve(folder);
  try { real = fs.realpathSync.native(real); } catch { /* keep as given */ }
  // Windows paths do not distinguish case, and drive letters arrive in either.
  if (process.platform === 'win32') real = real.toLowerCase();
  return createHash('sha256').update(real).digest('hex').slice(0, 16);
}

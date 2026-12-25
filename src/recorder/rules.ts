// The project's `.darrowhide` file: names whose values must never be saved, one per line.
import fs from 'node:fs';
import path from 'node:path';

export const HIDE_FILE = '.darrowhide';
const NAME = /^[A-Za-z0-9_$.*-]{1,100}$/;

export interface HideRules {
  readonly patterns: readonly string[];
  matches(name: string): boolean;
  /** Entries that matched nothing seen so far: usually a typing mistake. */
  unused(): string[];
}

export function parseHideFile(text: string): HideRules {
  const patterns: string[] = [];
  text.replace(/^\uFEFF/, '').split(/\r?\n/).forEach((line, i) => {
    const entry = line.trim();
    if (!entry || entry.startsWith('#')) return;
    if (!NAME.test(entry) || /^\*+$/.test(entry)) {
      // Guessing what a bad line meant could leave a secret visible, so stop instead.
      throw new Error(`${HIDE_FILE} line ${i + 1} is not a name: write one name per line, such as customerPin or internal*`);
    }
    patterns.push(entry);
  });
  const compiled = patterns.map((p) => new RegExp(`^${p.replace(/[.$]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i'));
  const hit = new Set<number>();
  return {
    patterns,
    matches(name: string): boolean {
      let found = false;
      compiled.forEach((re, i) => { if (re.test(name)) { hit.add(i); found = true; } });
      return found;
    },
    unused: () => patterns.filter((_, i) => !hit.has(i)),
  };
}

/** An absent file means no extra rules. A file that cannot be read or understood is an error. */
export function loadHideRules(root: string): HideRules {
  let text = '';
  try { text = fs.readFileSync(path.join(root, HIDE_FILE), 'utf8'); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${HIDE_FILE} exists but cannot be read (${(error as Error).message})`);
  }
  return parseHideFile(text);
}

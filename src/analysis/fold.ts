// Something that keeps happening the same way (in a loop, say) is listed a few times and then counted.
// Anything that differs, such as the one time a decision went the other way, is always listed.
import type { Execution, Step } from './model';

export const REPEAT_LIMIT = 4;
export type Folded = { readonly step: Step } | { readonly words: string; readonly key: string; count: number };

type PlainStep = Exclude<Step, { type: 'call' }>;
/** Steps with the same key happened the same way. Failures have no key, so they are never folded. */
function repeatKey(step: PlainStep): string | undefined {
  const at = `${step.location?.path}:${step.location?.line}:${step.location?.column}`;
  switch (step.type) {
    case 'branch': return `branch ${at} ${step.taken}`;
    case 'case': return `case ${at}`;
    case 'locals': return `locals ${at}`;
    // Several awaits on one line are counted together: separate counts would read as the same line twice.
    case 'wait': return step.outcome === 'fulfilled' ? `wait ${step.location?.path}:${step.location?.line}` : undefined;
    case 'operation': return step.outcome === 'ok' && !step.warn ? `operation ${at} ${step.system} ${step.operation} ${step.detail}` : undefined;
    default: return undefined;
  }
}
function repeatWords(step: PlainStep, count: number): string {
  const times = `${count} more time${count === 1 ? '' : 's'}: `;
  const line = step.location ? `line ${step.location.line}` : 'the same place';
  switch (step.type) {
    case 'branch': return `${times}${line} → ${step.taken ? 'yes' : 'no'}`;
    case 'case': return `${times}the case on ${line} ran`;
    case 'locals': return `${times}${line} set ${step.values.map(([name]) => name).join(', ')} again`;
    case 'wait': return `${times}waited on ${line} and got a result`;
    case 'operation': return `${times}${step.system} ${step.operation} → ${step.detail ?? 'ok'}`;
    default: return times + line;
  }
}

/** The steps of one call, or the roots of an execution, with repeats counted where the first was left out. */
export function fold(execution: Execution, steps: readonly Step[], limit = REPEAT_LIMIT): Folded[] {
  const out: Folded[] = [];
  const seen = new Map<string, { times: number; note?: { words: string; key: string; count: number } }>();
  for (const step of steps) {
    let key: string | undefined;
    let words: (count: number) => string;
    if (step.type === 'call') {
      const child = execution.calls.get(step.inv)!;
      // Two functions can share a name; where they are declared tells them apart.
      if (!child.failureInside && child.status === 'returned') key = `call ${child.name} ${child.location?.path}:${child.location?.line}:${child.location?.column}`;
      words = (count) => `${count} more call${count === 1 ? '' : 's'} to ${child.name} like these`;
    } else {
      key = repeatKey(step);
      words = (count) => repeatWords(step, count);
    }
    if (key !== undefined && limit !== Infinity) {
      let entry = seen.get(key);
      if (!entry) seen.set(key, (entry = { times: 0 }));
      if (++entry.times > limit) {
        if (!entry.note) out.push((entry.note = { words: '', key, count: 0 }));
        entry.note.words = words(++entry.note.count);
        continue;
      }
    }
    out.push({ step });
  }
  return out;
}

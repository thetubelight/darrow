// The run laid out in time: what ran, inside what, when it started and for how long. Rows are in the order
// things started. Iterative, so that very deep recursion cannot overflow it.
import { fold } from './fold';
import type { Call, Execution, RequestStep, Step } from './model';

export type Row =
  | { readonly kind: 'call'; readonly depth: number; readonly call: Call }
  | { readonly kind: 'operation'; readonly depth: number; readonly step: Extract<Step, { type: 'operation' }> }
  /** A framework step that ran no function of yours, e.g. a library's body parser. */
  | { readonly kind: 'stage'; readonly depth: number; readonly stage: RequestStep }
  | { readonly kind: 'more'; readonly depth: number; readonly words: string };

export const MAX_ROWS = 400;
const seqOf = (row: Row): number => (row.kind === 'call' ? row.call.seq : row.kind === 'operation' ? row.step.seq : row.kind === 'stage' ? row.stage.seq : 0);

export function timeline(x: Execution, limit = MAX_ROWS): { rows: Row[]; cut: boolean } {
  /** Work directly inside one call (or outside any), with repeats counted. */
  const inside = (steps: readonly Step[], depth: number): Row[] => {
    const out: Row[] = [];
    for (const item of fold(x, steps)) {
      if ('words' in item) {
        if (/^(call|operation) /.test(item.key)) out.push({ kind: 'more', depth, words: item.words });
      } else if (item.step.type === 'call') {
        const call = x.calls.get(item.step.inv)!;
        // What the framework called is listed with the stages below, in the order they ran.
        if (!call.step) out.push({ kind: 'call', depth, call });
      } else if (item.step.type === 'operation') out.push({ kind: 'operation', depth, step: item.step });
    }
    return out;
  };

  const top = inside(x.roots, 0);
  for (const stage of x.path) {
    const call = stage.inv === undefined ? undefined : x.calls.get(stage.inv);
    top.push(call ? { kind: 'call', depth: 0, call } : { kind: 'stage', depth: 0, stage });
  }
  // A count of repeats stays after the last thing listed before it.
  let last = 0;
  const ordered = top.map((row) => ({ row, at: row.kind === 'more' ? last : (last = seqOf(row)) })).sort((a, b) => a.at - b.at);

  const rows: Row[] = [];
  const stack = ordered.map((o) => o.row).reverse();
  while (stack.length && rows.length < limit) {
    const row = stack.pop()!;
    rows.push(row);
    if (row.kind !== 'call') continue;
    const children = inside(row.call.steps, row.depth + 1);
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]!);
  }
  return { rows, cut: stack.length > 0 };
}

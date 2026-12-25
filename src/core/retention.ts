/**
 * What to give up when a recording outgrows its size budget.
 *
 * Rules, in order:
 *  1. The newest data is never refused: recording does not stop.
 *  2. A finished execution is kept whole or removed whole, so no analysis ends midway.
 *  3. Successful executions go before failed ones, oldest first. A running execution, however large,
 *     cannot take the space kept for finished ones.
 *  5. The main run and the newest finished execution are never removed, so a recording cannot end up empty.
 *  4. A single execution that is still running and too big on its own loses detail, not structure:
 *     first values, then repeated calls are counted instead of listed.
 */
import type { ExecutionId } from './events';

export interface ExecutionUsage {
  readonly exec: ExecutionId;
  readonly bytes: number;
  readonly finished: boolean;
  readonly failed: boolean;
}
export type DetailLevel = 'full' | 'no_values' | 'summarised';

export interface RetentionPlan {
  /** Finished executions to remove, in removal order. */
  readonly evict: readonly ExecutionId[];
  /** Detail level for further events of running executions that must be reduced. */
  readonly degrade: ReadonlyMap<ExecutionId, DetailLevel>;
}
export interface Budget {
  readonly maxBytes: number;
  /** Share of the budget one running execution may use before it loses values. */
  readonly runningShare: number;
}
export const DEFAULT_BUDGET: Budget = { maxBytes: 500 * 1024 * 1024, runningShare: 0.5 };

export function planRetention(usage: readonly ExecutionUsage[], budget: Budget = DEFAULT_BUDGET): RetentionPlan {
  let total = usage.reduce((sum, u) => sum + u.bytes, 0);
  const evict: ExecutionId[] = [];
  const degrade = new Map<ExecutionId, DetailLevel>();
  if (total <= budget.maxBytes) return { evict, degrade };

  // Execution ids increase with start order: 0 holds source tables, 1 is the main run.
  const finished = usage.filter((u) => u.finished && u.exec !== 0);
  const newest = Math.max(0, ...finished.map((u) => u.exec));
  const candidates = finished
    .filter((u) => u.exec !== 1 && u.exec !== newest)
    .sort((a, b) => Number(a.failed) - Number(b.failed) || a.exec - b.exec);
  // Free a margin so that eviction is not repeated on every write.
  const target = budget.maxBytes * 0.8;
  let kept = finished.reduce((sum, u) => sum + u.bytes, 0);
  // Whatever running executions use, finished ones keep their share.
  const allowance = Math.max(target - (total - kept), target * (1 - budget.runningShare));
  for (const u of candidates) {
    if (kept <= allowance) break;
    evict.push(u.exec);
    kept -= u.bytes;
    total -= u.bytes;
  }
  // Removing finished executions was not enough: running ones have to lose detail.
  if (total > budget.maxBytes) {
    const running = usage.filter((u) => !u.finished && u.exec !== 0);
    for (const u of running) {
      const share = u.bytes / budget.maxBytes;
      if (share >= budget.runningShare * 1.5) degrade.set(u.exec, 'summarised');
      else if (share >= budget.runningShare) degrade.set(u.exec, 'no_values');
    }
    // Many medium-sized executions can overflow together with none above its share.
    if (degrade.size === 0) for (const u of running) degrade.set(u.exec, 'no_values');
  }
  return { evict, degrade };
}

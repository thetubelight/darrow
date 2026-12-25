/** Recording lifecycle (RECORDING_MODEL.md section 2). */
export type RecordingState =
  | 'idle' | 'starting' | 'recording' | 'stopping' | 'finalizing' | 'completed' | 'failed' | 'partial';

const NEXT: Record<RecordingState, readonly RecordingState[]> = {
  idle: ['starting'],
  starting: ['recording', 'failed'],
  recording: ['stopping', 'finalizing'],
  stopping: ['finalizing'],
  finalizing: ['completed', 'partial', 'failed'],
  completed: [], failed: [], partial: [],
};
export const canTransition = (from: RecordingState, to: RecordingState): boolean => NEXT[from].includes(to);

export interface ProcessEnd {
  /** The recorder ran its own shutdown and flushed everything. */
  readonly recorderFinished: boolean;
  readonly stoppedByUser: boolean;
  readonly launched: boolean;
  readonly eventCount: number;
}
/**
 * `completed` only when the recorder itself finished. A program that exits with an error still produces a
 * completed *recording*; whether the program failed is stored separately.
 */
export function finalStatus(end: ProcessEnd): 'completed' | 'partial' | 'failed' {
  if (!end.launched || end.eventCount === 0) return 'failed';
  return end.recorderFinished && !end.stoppedByUser ? 'completed' : 'partial';
}

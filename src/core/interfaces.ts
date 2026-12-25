/** Boundaries between the recorder, storage, analysis and hosts. No VS Code types appear here. */
import type { ExecutionId, ExecutionTrigger, InvocationId, Site, SourceFile, StoredEvent } from './events';
import type { RecordingState } from './lifecycle';

/** Instrumented code → recorder. `append` must never throw into the application. */
export interface EventSink {
  append(event: StoredEvent): void;
  flush(): void;
  close(end: { status: 'completed' | 'partial' | 'failed'; exitCode: number | null; signal: string | null }): void;
}

export interface RecordingSummary {
  readonly traceId: string;
  readonly state: RecordingState;
  readonly startedAtMs: number;
  readonly entry: string;
  readonly nodeVersion: string;
  readonly profile: string;
  readonly executions: number;
  readonly failedExecutions: number;
  /** Anything missing from this recording, in words a developer can act on. Empty means nothing known. */
  readonly gaps: readonly string[];
}
export interface ExecutionSummary {
  readonly exec: ExecutionId;
  readonly trigger: ExecutionTrigger;
  readonly label: string;
  readonly failed: boolean;
  /** False while running, or if the recording ended first. */
  readonly finished: boolean;
  readonly calls: number;
  readonly durationNs: string | null;
}
export interface Page<T> {
  readonly items: readonly T[];
  /** Pass back to fetch the next page; absent on the last one. */
  readonly next?: string;
}
export interface CallNode {
  readonly inv: InvocationId;
  readonly name: string;
  readonly siteId: number;
  readonly outcome: 'return' | 'throw' | 'incomplete';
  readonly isAsync: boolean;
  readonly childCount: number;
}

/** Recordings on disk. The storage engine stays behind this (ADR 0006). */
export interface TraceStore {
  list(): Promise<readonly RecordingSummary[]>;
  open(traceId: string): Promise<TraceReader>;
  delete(traceId: string): Promise<void>;
}
/** Read side used by the CLI and, through the host bridge, the UI. Large results are always paged. */
export interface TraceReader {
  summary(): Promise<RecordingSummary>;
  sources(): Promise<readonly { source: SourceFile; sites: readonly Site[] }[]>;
  executions(cursor?: string): Promise<Page<ExecutionSummary>>;
  /** Children of a call, or the roots of an execution when `parent` is null. */
  calls(exec: ExecutionId, parent: InvocationId | null, cursor?: string): Promise<Page<CallNode>>;
  /** Every event of one call, in order. */
  events(exec: ExecutionId, inv: InvocationId, cursor?: string): Promise<Page<StoredEvent>>;
  close(): Promise<void>;
}

export interface LaunchRequest {
  readonly entryFile: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly workspaceRoot: string;
  readonly profile: 'default' | 'deep';
}
export interface RunningRecording {
  readonly traceId: string;
  state(): RecordingState;
  onState(listener: (state: RecordingState) => void): void;
  stop(): Promise<void>;
}
export interface Launcher {
  start(request: LaunchRequest): Promise<RunningRecording>;
}

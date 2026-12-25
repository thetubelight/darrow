/**
 * Canonical event model, schema version 1. See docs/EVENT_SCHEMA_V1.md.
 *
 * `StoredEvent` is what a segment file holds. Fields shared by a whole trace (schema version, trace id)
 * live once in the segment header; `eventId` is derived from `seq`.
 */
import type { Value } from './values';

export const SCHEMA_VERSION = 1;

export type InvocationId = number;
export type ExecutionId = number;
export type ErrorId = number;
export type SiteId = number;

export interface SourceFile {
  readonly sourceId: number;
  /** Workspace-relative, with forward slashes on every OS. */
  readonly displayPath: string;
}

export type SiteKind = 'function' | 'branch' | 'case' | 'loop' | 'await' | 'throw' | 'catch' | 'assign';

/** A fixed place in the source, declared once per trace and referenced by events. */
export interface Site {
  readonly siteId: SiteId;
  readonly sourceId: number;
  readonly kind: SiteKind;
  /** 1-based, in the original source. */
  readonly line: number;
  readonly column: number;
  readonly name?: string;
  readonly isAsync?: boolean;
  /** The trimmed source line, so a recording can be read even after the code changes. */
  readonly text?: string;
}

interface Base {
  /** Strictly increasing within a trace. */
  readonly seq: number;
  /** Monotonic clock in nanoseconds, as an integer string. */
  readonly t: string;
  /** The execution (request, script run or callback tree) this event belongs to. 0 is process-level. */
  readonly exec: ExecutionId;
}
interface InFunction extends Base {
  readonly inv: InvocationId;
  readonly site?: SiteId;
}
interface OfOperation extends Base {
  readonly inv?: InvocationId;
}
type Event<K extends string, B extends Base, P> = B & { readonly kind: K; readonly data: P };

export type ExecutionTrigger = 'http_request' | 'main' | 'callback';
export type Outcome = 'return' | 'throw';

export type StoredEvent =
  | Event<'run.start', Base, { entry: string; nodeVersion: string; darrowVersion: string; platform: string; profile: string; wallTimeMs: number; notRecorded: readonly string[]; projectId?: string }>
  | Event<'run.source', Base, { source: SourceFile; sites: readonly Site[] }>
  | Event<'run.end', Base, { status: 'completed' | 'partial' | 'failed'; exitCode: number | null; signal: string | null }>
  | Event<'execution.start', Base, { trigger: ExecutionTrigger; label: string }>
  | Event<'execution.end', Base, { failed: boolean; httpStatus?: number }>
  | Event<'function.enter', InFunction, { parent: InvocationId | null; args: readonly (readonly [string, Value])[]; reconstructed?: boolean; step?: number }>
  | Event<'function.exit', InFunction, { outcome: Outcome; value?: Value; errorId?: ErrorId }>
  | Event<'control.branch', InFunction, { taken: boolean }>
  | Event<'control.case', InFunction, { isDefault: boolean }>
  | Event<'control.loop.summary', InFunction, { iterations: number }>
  /** Local variables right after they were given a value. */
  | Event<'state.locals', InFunction, { values: readonly (readonly [string, Value])[] }>
  | Event<'async.suspend', InFunction, { awaiting: 'promise' | 'object' | 'value' }>
  | Event<'async.resume', InFunction, { outcome: 'fulfilled' | 'rejected'; value?: Value }>
  | Event<'async.promise.fulfilled', InFunction, { value: Value }>
  | Event<'async.promise.rejected', InFunction, { errorId: ErrorId; value: Value }>
  /**
   * A library operation (ADR 0016). `inv` is the calling function, absent when a library called it for a
   * request. `system` and `operation` are generic so that databases, queues and search fit the same events.
   */
  | Event<'operation.start', OfOperation, { opId: number; integration: string; system: string; operation: string; target?: readonly string[] }>
  /** `detail` is a safe summary of the answer, such as a count or a status; `warn` marks one worth a look. */
  | Event<'operation.complete', OfOperation, { opId: number; durationNs: string; detail?: string; warn?: boolean }>
  | Event<'operation.fail', OfOperation, { opId: number; durationNs: string; errorId: ErrorId; error: Value }>
  /** One stage of a request inside a web framework, and how it ended. A step with no end was still running. */
  | Event<'request.step', OfOperation, { stepId: number; integration: string; framework: string; role: 'middleware' | 'handler' | 'error_handler'; name: string; route?: string }>
  | Event<'request.step.end', OfOperation, { stepId: number; outcome: 'passed_on' | 'responded' | 'failed'; durationNs: string; errorId?: ErrorId; error?: Value }>
  /** The response was sent. `stepId` is the framework step that was running, if any. */
  | Event<'request.response', OfOperation, { status: number; stepId?: number }>
  | Event<'exception.throw', InFunction, { errorId: ErrorId; observedAs: 'throw_statement' | 'first_seen'; value: Value; at?: { sourceId: number; line: number; column: number } }>
  | Event<'exception.propagate', InFunction, { errorId: ErrorId }>
  | Event<'exception.catch', InFunction, { errorId?: ErrorId }>
  | Event<'exception.unhandled', Base, { errorId: ErrorId; value: Value }>
  | Event<'diagnostic.unsupported_construct', Base, { sourceId: number; line: number | null; reason: string }>
  | Event<'diagnostic.instrumentation_gap', Base, { reason: string }>
  | Event<'diagnostic.event_dropped', Base, { reason: 'evicted_execution' | 'values_omitted' | 'calls_summarised'; count: number; executions?: readonly ExecutionId[] }>
  | Event<'diagnostic.recorder_error', Base, { message: string }>
  | Event<'diagnostic.adapter_unavailable', Base, { integration: string; reason: string }>
  /** How the project's .darrowhide file was applied. */
  | Event<'diagnostic.privacy_rules', Base, { total: number; unused: readonly string[] }>;

export type EventKind = StoredEvent['kind'];
export type EventOf<K extends EventKind> = Extract<StoredEvent, { kind: K }>;

export const eventId = (traceId: string, seq: number): string => `${traceId}:${seq}`;
export const categoryOf = (kind: EventKind): string => kind.slice(0, kind.indexOf('.'));

/** First line of every segment file. */
export interface SegmentHeader {
  readonly darrowTrace: true;
  readonly schemaVersion: number;
  readonly traceId: string;
  readonly segment: number;
}

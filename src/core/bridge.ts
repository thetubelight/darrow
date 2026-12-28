/**
 * Messages between the webview and its host. The webview is untrusted: requests are an allowlist, carry no
 * file paths or commands, and are validated before use.
 *
 * Results are ready to show: the webview arranges and styles them and never works out what a trace means.
 * Lists are paged so that a large recording is never sent at once.
 */
import type { ExecutionTrigger, ExecutionId, InvocationId } from './events';
import type { Value } from './values';

export const BRIDGE_VERSION = 1;

export interface Page<T> { readonly items: readonly T[]; readonly next?: string }
export type Tone = 'normal' | 'bad' | 'muted';

export interface RecordingRow {
  readonly traceId: string;
  readonly entry: string;
  readonly startedAtMs: number;
  readonly state: string;
  readonly executions: number;
  readonly failedExecutions: number;
}
export interface ExecutionRow {
  readonly exec: ExecutionId;
  readonly number: number;
  readonly trigger: ExecutionTrigger;
  readonly label: string;
  readonly failed: boolean;
  readonly finished: boolean;
  readonly httpStatus?: number;
  readonly calls: number;
  readonly time: string;
}
export interface CallRow {
  readonly inv: InvocationId;
  readonly name: string;
  readonly args: string;
  readonly outcome: string;
  readonly tone: Tone;
  readonly failed: boolean;
  readonly children: number;
  readonly where: string;
  /** "middleware", "handler" or "error handler" when a web framework called it. */
  readonly role?: string;
  readonly during?: string;
}
/** A call, a library operation or other step, or a count of repeats left out. */
export type TreeItem =
  | { readonly kind: 'call'; readonly call: CallRow }
  | { readonly kind: 'operation'; readonly text: string; readonly outcome: string; readonly tone: Tone; readonly during?: string }
  | { readonly kind: 'more'; readonly words: string };
export type StepItem =
  | { readonly kind: 'call'; readonly call: CallRow; readonly line?: number }
  | {
    readonly kind: 'step'; readonly seq: number; readonly type: string; readonly line?: number; readonly outcome: string; readonly tone: Tone;
    readonly values?: readonly (readonly [string, Value])[];
  }
  | { readonly kind: 'more'; readonly words: string };

/** What was recorded about one source line during one call. */
export interface LineMark {
  readonly line: number;
  readonly notes: readonly { readonly text: string; readonly tone: Tone }[];
}
export interface SourceView {
  readonly path: string;
  readonly firstLine: number;
  readonly lines: readonly string[];
  /** `recorded` means the file could not be read, so only the lines kept in the recording are shown. */
  readonly from: 'file' | 'recorded';
  /** The file no longer matches what ran. */
  readonly changed: boolean;
  readonly functionLine: number;
}
export interface PlaceRow { readonly inv?: InvocationId; readonly name: string; readonly where: string }
export interface ErrorView {
  readonly message: string;
  readonly value: Value;
  readonly origin?: PlaceRow & { readonly words: string };
  readonly passedThrough: readonly PlaceRow[];
  readonly caught: readonly PlaceRow[];
  /** The web framework's error handler that received it. */
  readonly handler?: PlaceRow;
  readonly unhandled: boolean;
}
export interface CallDetail {
  readonly call: CallRow;
  /** Callers, outermost first. */
  readonly path: readonly { readonly inv: InvocationId; readonly name: string }[];
  readonly args: readonly (readonly [string, Value])[];
  readonly result?: Value;
  readonly error?: Value;
  readonly time?: string;
  readonly notes: readonly string[];
  readonly steps: Page<StepItem>;
  readonly marks: readonly LineMark[];
  readonly source?: SourceView;
}
/** One row of the timeline. `start` and `width` are fractions of the whole run. */
export interface TimelineRow {
  readonly kind: 'call' | 'operation' | 'stage' | 'more';
  readonly depth: number;
  readonly label: string;
  readonly tag?: string;
  readonly outcome: string;
  readonly tone: Tone;
  readonly time?: string;
  readonly start?: number;
  readonly width?: number;
  /** It had not finished when the recording ended. */
  readonly open?: boolean;
  readonly inv?: InvocationId;
}
/** One stage of a request: a middleware or handler, in the order the framework ran them. */
export interface StageRow {
  readonly name: string;
  readonly role: string;
  readonly yours: boolean;
  readonly inv?: InvocationId;
  readonly outcome: string;
  readonly tone: Tone;
}
export interface ExecutionView {
  readonly row: ExecutionRow;
  readonly errors: readonly ErrorView[];
  readonly issues: readonly string[];
  readonly roots: Page<TreeItem>;
  /** Empty when no web framework was observed. */
  readonly stages: readonly StageRow[];
  /** The route pattern that matched, e.g. "GET /orders/:id". */
  readonly route?: string;
  readonly response?: { readonly status: number; readonly by: string; readonly inv?: InvocationId };
  readonly timeline: { readonly rows: readonly TimelineRow[]; readonly total: string; readonly cut: boolean };
}

/** One step of the plain-language story of a run. */
export interface StoryStep {
  readonly title: string;
  readonly text: string;
  readonly tone: Tone;
  readonly inv?: InvocationId;
  readonly line?: number;
  readonly where?: string;
  /** The source line concerned. */
  readonly code?: string;
  readonly facts: readonly (readonly [string, string])[];
  /** Worth reading although nothing went wrong in it, so it is shown unfolded. */
  readonly open?: boolean;
}
export interface StoryView { readonly title: string; readonly summary: string; readonly steps: readonly StoryStep[]; readonly notes: readonly string[] }
/** A place in the main screen to go to. */
export interface Target { readonly traceId: string; readonly exec: ExecutionId; readonly inv?: InvocationId }

export interface Requests {
  'state.get': { params: Record<string, never>; result: { recording: boolean; hasWorkspace: boolean; show?: Target; latest?: boolean } };
  'story.open': { params: { traceId: string; exec: ExecutionId }; result: StoryView };
  /** Open the story tab for a run. */
  'story.show': { params: { traceId: string; exec: ExecutionId }; result: null };
  /** Show a run, or one call in it, on the main screen. */
  'recording.reveal': { params: Target; result: null };
  'recordings.list': { params: { all: boolean }; result: readonly RecordingRow[] };
  'recording.open': { params: { traceId: string }; result: { summary: RecordingRow; gaps: readonly string[]; executions: Page<ExecutionRow> } };
  'recording.delete': { params: { traceId: string }; result: null };
  'executions.page': { params: { traceId: string; failedOnly: boolean; cursor?: string }; result: Page<ExecutionRow> };
  'execution.open': { params: { traceId: string; exec: ExecutionId }; result: ExecutionView };
  'tree.page': { params: { traceId: string; exec: ExecutionId; inv: InvocationId | null; all: boolean; cursor?: string }; result: Page<TreeItem> };
  'call.open': { params: { traceId: string; exec: ExecutionId; inv: InvocationId }; result: CallDetail };
  'steps.page': { params: { traceId: string; exec: ExecutionId; inv: InvocationId; all: boolean; cursor?: string }; result: Page<StepItem> };
  'search': { params: { traceId: string; exec: ExecutionId; query: string; failedOnly: boolean }; result: { matches: readonly CallRow[]; total: number } };
  /** Addressed by ids from the trace, never by path. */
  'source.open': { params: { traceId: string; exec: ExecutionId; inv: InvocationId; line: number }; result: null };
  /** The host decides what to run from its own configuration. */
  'recording.start': { params: Record<string, never>; result: null };
  'recording.stop': { params: Record<string, never>; result: null };
}
export type Method = keyof Requests;
export type Request = { [M in Method]: { v: 1; id: number; method: M; params: Requests[M]['params'] } }[Method];
export type Response =
  | { v: 1; id: number; ok: true; result: Requests[Method]['result'] }
  | { v: 1; id: number; ok: false; error: string };
export type Notification =
  | { v: 1; event: 'recording.state'; recording: boolean }
  | { v: 1; event: 'recordings.changed' }
  /** Show the newest recording, after one finished. */
  | { v: 1; event: 'recordings.latest' }
  | { v: 1; event: 'recordings.show'; target: Target };

type Check = (v: unknown) => boolean;
const traceId: Check = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(v);
const id: Check = (v) => Number.isSafeInteger(v) && (v as number) >= 0;
const bool: Check = (v) => typeof v === 'boolean';
const cursor: Check = (v) => v === undefined || (typeof v === 'string' && v.length <= 200);
const query: Check = (v) => typeof v === 'string' && v.length <= 200;

const PARAMS: Record<Method, Record<string, Check>> = {
  'state.get': {},
  'story.open': { traceId, exec: id },
  'story.show': { traceId, exec: id },
  'recording.reveal': { traceId, exec: id, inv: (v) => v === undefined || id(v) },
  'recordings.list': { all: bool },
  'recording.open': { traceId },
  'recording.delete': { traceId },
  'executions.page': { traceId, failedOnly: bool, cursor },
  'execution.open': { traceId, exec: id },
  'tree.page': { traceId, exec: id, inv: (v) => v === null || id(v), all: bool, cursor },
  'call.open': { traceId, exec: id, inv: id },
  'steps.page': { traceId, exec: id, inv: id, all: bool, cursor },
  'search': { traceId, exec: id, query, failedOnly: bool },
  'source.open': { traceId, exec: id, inv: id, line: id },
  'recording.start': {},
  'recording.stop': {},
};

/** Returns the request if it is exactly one of the allowed shapes, otherwise null. */
export function parseRequest(message: unknown): Request | null {
  if (typeof message !== 'object' || message === null) return null;
  const { v, id: requestId, method, params } = message as Record<string, unknown>;
  if (v !== BRIDGE_VERSION || !id(requestId) || typeof method !== 'string' || !Object.hasOwn(PARAMS, method)) return null;
  if (typeof params !== 'object' || params === null || Array.isArray(params)) return null;
  const checks = PARAMS[method as Method];
  const given = params as Record<string, unknown>;
  if (Object.keys(given).some((k) => !Object.hasOwn(checks, k))) return null;
  if (!Object.entries(checks).every(([key, check]) => check(given[key]))) return null;
  return message as Request;
}

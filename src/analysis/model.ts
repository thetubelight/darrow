/**
 * The reconstructed picture of one execution, read by the terminal view now and the visual interface later.
 *
 * It only rearranges recorded events. The one thing worked out rather than recorded is `during`
 * (two pieces of work were running at the same time), which follows from the order of their start and end.
 * Nothing here says that one thing caused another.
 *
 * The shape is flat (calls are referred to by number) so that very deep recursion can be walked,
 * serialised and paged without recursion.
 */
import type { ErrorId, ExecutionId, InvocationId, Site, SiteId } from '../core/events';
import type { Value } from '../core/values';

export interface Location {
  readonly path: string;
  readonly line: number;
  readonly column: number;
  /** The source line as it was when recorded. */
  readonly text?: string;
}
export type SiteLookup = (id: SiteId | undefined) => (Site & { readonly path: string }) | undefined;

export type CallStatus =
  | 'returned'
  /** An error left the call. */
  | 'threw'
  /** It handed back a promise, and that promise failed afterwards. */
  | 'failed_later'
  /** The recording ended while it was paused at an await. */
  | 'waiting'
  /** The recording has no end for it. */
  | 'unfinished';

export interface Call {
  readonly inv: InvocationId;
  /** The call that was running when this one started; null if none of your functions was. */
  readonly parent: InvocationId | null;
  readonly name: string;
  /** Where the function is declared. */
  readonly location?: Location;
  readonly isAsync: boolean;
  readonly args: readonly (readonly [string, Value])[];
  status: CallStatus;
  /** What it returned, or what its promise ended with. Absent if it did not finish or threw. */
  result?: Value;
  errorId?: ErrorId;
  durationNs?: string;
  /** Listed only because an error passed through it: its arguments and earlier steps were not kept. */
  readonly listedForError: boolean;
  /** Something failed in this call or below it. */
  failureInside: boolean;
  /** Name of earlier work at the same level that had not finished when this started. */
  during?: string;
  readonly seq: number;
  /** Nanoseconds after the run started. Absent for a call listed late. */
  startNs?: number;
  /** Set when a web framework called this function as a step of the request. */
  step?: { readonly stepId: number; readonly role: 'middleware' | 'handler' | 'error_handler'; readonly route?: string };
  readonly steps: Step[];
}

interface At {
  /** Position in the recording; steps are in this order. */
  readonly seq: number;
  readonly location?: Location;
}
export type Step =
  | { readonly type: 'call'; readonly seq: number; readonly inv: InvocationId }
  | (At & { readonly type: 'branch'; readonly taken: boolean })
  | (At & { readonly type: 'case'; readonly isDefault: boolean })
  | (At & { readonly type: 'loop'; readonly iterations: number })
  | (At & { readonly type: 'locals'; readonly values: readonly (readonly [string, Value])[] })
  | (At & { readonly type: 'wait'; outcome: 'fulfilled' | 'rejected' | 'pending'; value?: Value; waitedNs?: string })
  | (At & { readonly type: 'throw'; readonly errorId: ErrorId; readonly observedAs: 'throw_statement' | 'first_seen'; readonly value: Value; readonly again: boolean })
  | (At & { readonly type: 'catch'; readonly errorId?: ErrorId })
  | (At & {
    readonly type: 'operation';
    readonly integration: string;
    readonly system: string;
    readonly operation: string;
    readonly target: readonly string[];
    outcome: 'ok' | 'failed' | 'no_reply';
    startNs: number;
    durationNs?: string;
    /** A safe summary of the answer, such as a count or a status code. */
    detail?: string;
    warn?: boolean;
    errorId?: ErrorId;
    error?: Value;
    during?: string;
  });

/** A function named in an error's history. */
export interface Place {
  readonly seq: number;
  readonly inv?: InvocationId;
  readonly name?: string;
  readonly location?: Location;
  /** `function` means only the function is known, not the line inside it. */
  readonly precision: 'line' | 'function';
}
export interface ErrorTrail {
  readonly errorId: ErrorId;
  value: Value;
  /**
   * Where the error was first recorded. `thrown` is a throw statement in your code; the others say only
   * where Darrow first saw it, which may not be where it began.
   */
  origin?: Place & { readonly kind: 'thrown' | 'first_seen' | 'operation' | 'rejected' | 'step'; readonly operation?: string };
  /** The calls it was seen leaving, innermost first. */
  readonly passedThrough: Place[];
  readonly caught: Place[];
  /** It reached the top of the program without being handled. */
  unhandled: boolean;
}

/** One stage of a request inside a web framework: a middleware or handler, yours or a library's. */
export interface RequestStep {
  readonly stepId: number;
  readonly seq: number;
  readonly framework: string;
  readonly role: 'middleware' | 'handler' | 'error_handler';
  readonly name: string;
  readonly route?: string;
  /** Your function that this step ran, if it was yours. */
  inv?: InvocationId;
  /** `running` means it had neither passed the request on nor answered when the recording ended. */
  outcome: 'passed_on' | 'responded' | 'failed' | 'running';
  readonly startNs: number;
  durationNs?: string;
  errorId?: ErrorId;
}
export interface Response {
  readonly seq: number;
  readonly status: number;
  readonly atNs: number;
  /** The step that was running when it was sent. */
  readonly stepId?: number;
  /** Your function that sent it, when one was running. */
  readonly inv?: InvocationId;
}

export interface Execution {
  readonly exec: ExecutionId;
  readonly finished: boolean;
  /** Calls with no caller, and library operations no call of yours made. */
  readonly roots: readonly Step[];
  readonly calls: ReadonlyMap<InvocationId, Call>;
  readonly errors: readonly ErrorTrail[];
  readonly path: readonly RequestStep[];
  readonly response?: Response;
  /** From the start of the run to its last record. */
  readonly totalNs: number;
  /** Ways this execution's picture is incomplete, in plain words. */
  readonly issues: readonly string[];
}

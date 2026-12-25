/**
 * The boundary every library integration plugs into (ADR 0016). An integration observes a library's public
 * operations and reports them; it never changes arguments, results or errors, never turns a crash into a
 * handled error, and never looks inside the library.
 */
export interface OperationInfo {
  /** The kind of service, e.g. "redis". */
  readonly system: string;
  /** What was asked of it, e.g. "GET". */
  readonly operation: string;
  /** What it was asked about, already safe to store, e.g. key names. Never stored values or documents. */
  readonly target?: readonly string[];
}
/** What came back, already safe to store: a count or a status, never data. */
export interface Outcome {
  readonly detail?: string;
  /** It worked, but the answer is one a person debugging should notice (HTTP 500, password did not match). */
  readonly warn?: boolean;
}
/** Exactly one of these is called, once the library reports the outcome. Later calls are ignored. */
export interface OperationHandle {
  complete(outcome?: Outcome): void;
  fail(error: unknown): void;
}
/** Which of your functions asked for something, for libraries that do the work later than they are asked. */
export interface Caller { readonly execution: unknown; readonly frame: unknown }

export type StepRole = 'middleware' | 'handler' | 'error_handler';
export interface StepInfo {
  readonly framework: string;
  readonly role: StepRole;
  readonly name: string;
  /** The route pattern, e.g. "GET /orders/:id". */
  readonly route?: string;
  /** The function the framework is about to call, to recognise it if it is one of yours. */
  readonly handler: unknown;
}
/** One stage of a request inside a web framework. */
export interface StepHandle {
  /** Calls the framework's original function, so that your function can be linked to this step. */
  run<T>(call: () => T): T;
  passedOn(): void;
  failed(error: unknown): void;
}
export interface AdapterContext {
  /** Call synchronously where the operation begins. Null means it should not be recorded. */
  start(operation: OperationInfo & { readonly integration: string }, caller?: Caller | null): OperationHandle | null;
  /** The function running now, or null. */
  caller(): Caller | null;
  step(step: StepInfo & { readonly integration: string }): StepHandle | null;
}
export interface Hook {
  /** A file inside node_modules, e.g. "jsonwebtoken/index.js". */
  readonly file: string;
  /** The expression handed to `install`, evaluated at the end of that file. CommonJS files hand over `module`. */
  readonly expose?: string;
  install(target: unknown, context: AdapterContext): void;
}
export interface IntegrationAdapter {
  readonly id: string;
  readonly system: string;
  /** The npm package observed, and the oldest and newest major versions tested. Absent for Node's own APIs. */
  readonly packageName?: string;
  readonly supported?: { readonly from: readonly [major: number, minor: number]; readonly major: number };
  /** Runs once before the program starts: for diagnostics channels and Node's own globals. */
  readonly start?: (context: AdapterContext) => void;
  /** Files whose exports are wrapped once they have loaded. */
  /** Files which, when loaded, mean the library is being used in a way that cannot be observed. */
  unobservable?: readonly { file: string; reason: string }[];
  readonly hooks?: readonly Hook[];
}

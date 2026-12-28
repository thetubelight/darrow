// Turns calls from instrumented code into schema v1 events. Runs inside the recorded program.
// Two rules hold everywhere: never throw into the application, and never state what was not observed.
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import https from 'node:https';
import diagnostics from 'node:diagnostics_channel';
import { AsyncLocalStorage, executionAsyncId, executionAsyncResource } from 'node:async_hooks';
import { types } from 'node:util';
import { SCHEMA_VERSION, type ExecutionId, type ExecutionTrigger, type Site, type StoredEvent } from '../core/events';
import { DEFAULT_BUDGET, type Budget, type DetailLevel } from '../core/retention';
import type { Value } from '../core/values';
import { TraceWriter } from '../store/writer';
import { safeParts } from '../integrations/observe';
import type { AdapterContext, Caller, StepHandle } from '../integrations/types';
import type { HideRules } from './rules';
import { hide, hides, redactString, sensitivity, setHideRules, snapshot, type Profile } from './snapshot';
import type { Diagnostic, FoundSite } from './transform';

export interface RecorderOptions {
  readonly dir: string;
  readonly traceId: string;
  readonly profile: Profile;
  readonly budget?: Budget;
  readonly entry: string;
  readonly projectId: string;
  /** The recorded folder, to recognise your own files in an error's stack. */
  readonly root: string;
  readonly darrowVersion: string;
  readonly hideRules: HideRules;
}

/** Repeated calls of one function are listed this many times before a summarised execution only counts them. */
const SUMMARISE_AFTER = 50;
/** Keeps one source table line well under the reader's size limit. */
const SITES_PER_EVENT = 2000;
const INSERTED = /\/\*<dw\*\/[\s\S]*?\/\*dw>\*\//g;
const OMITTED: Value = { status: 'omitted_by_policy' };
const nativeThen = Promise.prototype.then;

interface SiteInfo extends FoundSite { readonly siteId: number; readonly sourceId: number }

interface Execution {
  readonly id: ExecutionId;
  readonly trigger: ExecutionTrigger;
  level: DetailLevel | 'evicted';
  /** Framework steps of this request that have not ended, oldest first. */
  openSteps?: Map<number, { began: bigint }>;
  /** Calls entered and not yet finished, including ones waiting at an await. */
  active: number;
  failed: boolean;
  /** A request stays open until its response closes, even with no call running. */
  awaitingResponse: boolean;
  httpStatus?: number;
  ended: boolean;
  /** Calls per function, counted only while summarising. */
  calls?: Map<number, number>;
}

/**
 * Libraries serialise functions (vm, workers, browser automation). They must see the original source,
 * which would otherwise reference a recorder that does not exist where the text is evaluated.
 */
function restoreFunctionSource(): void {
  const original = Function.prototype.toString;
  const { toString } = {
    toString(this: unknown): string {
      if (this === toString) return Reflect.apply(original, original, []) as string;
      // An expression-bodied arrow ends inside its last insertion, so also drop an unterminated marker.
      return (Reflect.apply(original, this, []) as string).replace(INSERTED, '').replace(/\/\*<dw\*\/[\s\S]*$/, '');
    },
  };
  Object.defineProperty(Function.prototype, 'toString', { value: toString, writable: true, configurable: true });
}

export function createRecorder(options: RecorderOptions) {
  // Taken before it is replaced, to tell your functions (which carry inserted code) from library ones.
  const rawSource = Function.prototype.toString;
  restoreFunctionSource();
  setHideRules(options.hideRules);
  const { profile } = options;
  const context = new AsyncLocalStorage<Execution>();
  const sites = new Map<number, SiteInfo>();
  const displayPaths = new Map<number, string>();
  const sourceFiles = new Map<string, number>();
  const live = new Map<ExecutionId, Execution>();
  const errorIds = new WeakMap<object, number>();
  const errorExecutions = new WeakMap<object, Execution>();
  const omitted = { values_omitted: 0, calls_summarised: 0 };
  const announced = new Set<keyof typeof omitted>();
  let current: Frame | null = null;
  let main: Execution | null = null;
  let lastThrow: SiteInfo | null = null;
  let seq = 0;
  let invocations = 0;
  let errors = 0;
  let executions = 1; // 1 is kept for the main run
  let steps = 0;
  /** The framework step whose function is about to be entered. */
  let entering: number | undefined;
  let sources = 0;

  const writer = new TraceWriter(options.dir, options.traceId, options.budget ?? DEFAULT_BUDGET,
    (id, level) => {
      const execution = live.get(id);
      if (execution && execution.level !== 'evicted' && execution.level !== 'summarised') execution.level = level;
    },
    (removed) => {
      for (const id of removed) {
        const execution = live.get(id);
        if (execution) execution.level = 'evicted';
      }
      note('diagnostic.event_dropped', { reason: 'evicted_execution', count: removed.length, executions: removed.slice(0, 1000) });
    });

  type Data<K extends StoredEvent['kind']> = Extract<StoredEvent, { kind: K }>['data'];
  function event<K extends StoredEvent['kind']>(kind: K, exec: ExecutionId, data: Data<K>, inv?: number, site?: number): StoredEvent {
    // Always the same shape: absent fields are undefined and not written. Spreading here was measurably slow.
    return { seq: ++seq, t: String(process.hrtime.bigint()), exec, kind, inv, site, data } as StoredEvent;
  }
  function emit<K extends StoredEvent['kind']>(kind: K, execution: Execution | null, data: Data<K>, inv?: number, site?: number): void {
    try { writer.append(event(kind, execution?.id ?? 0, data, inv, site)); } catch { /* recording never breaks the program */ }
  }
  /** Run information and diagnostics, which retention never removes. */
  function note<K extends StoredEvent['kind']>(kind: K, data: Data<K>): void {
    try { writer.appendMeta(event(kind, 0, data)); } catch { /* as above */ }
  }
  function countOmitted(reason: keyof typeof omitted): void {
    // Reported in batches, and every 100 ms, so a stopped run still says that something was left out.
    const first = !announced.has(reason);
    announced.add(reason);
    if (++omitted[reason] >= 10_000 || first) reportOmitted();
  }
  function reportOmitted(): void {
    for (const reason of ['values_omitted', 'calls_summarised'] as const) {
      const count = omitted[reason];
      if (count) { omitted[reason] = 0; note('diagnostic.event_dropped', { reason, count }); }
    }
  }

  function errorId(error: unknown): { id: number; seen: boolean } {
    const object = error !== null && (typeof error === 'object' || typeof error === 'function');
    if (object) {
      const known = errorIds.get(error as object);
      if (known !== undefined) return { id: known, seen: true };
    }
    const id = ++errors;
    if (object) errorIds.set(error as object, id);
    return { id, seen: false };
  }
  /**
   * The line in your code that an error's own stack names. An error raised by the engine or a library (reading a
   * property of undefined, say) has no throw statement to record, and this is the only trace of the line.
   */
  function raisedAt(error: unknown): { sourceId: number; line: number; column: number } | undefined {
    try {
      if (!types.isNativeError(error)) return undefined;
      const { stack } = error as Error;
      if (typeof stack !== 'string') return undefined;
      for (const frame of stack.slice(0, 8000).split('\n')) {
        const found = /^\s+at (?:async )?(?:.*? \()?(.+):(\d+):(\d+)\)?$/.exec(frame);
        if (!found) continue;
        const file = found[1]!.startsWith('file:') ? fileURLToPath(found[1]!) : found[1]!;
        // The stack may spell the path differently from the project root (see register.ts).
        const sourceId = sourceFiles.get(file) ?? (path.isAbsolute(file) ? sourceFiles.get(fs.realpathSync.native(file)) : undefined);
        if (sourceId !== undefined) return { sourceId, line: Number(found[2]), column: Number(found[3]) };
      }
    } catch { /* an unusual stack; the line is simply not known */ }
    return undefined;
  }
  function ownedBy(error: unknown, execution: Execution): void {
    if (error !== null && (typeof error === 'object' || typeof error === 'function')) errorExecutions.set(error as object, execution);
  }

  function startExecution(id: ExecutionId, trigger: ExecutionTrigger, label: string): Execution {
    const execution: Execution = { id, trigger, level: 'full', active: 0, failed: false, awaitingResponse: trigger === 'http_request', ended: false };
    live.set(id, execution);
    emit('execution.start', execution, { trigger, label });
    return execution;
  }
  function endExecution(execution: Execution): void {
    if (execution.ended) return;
    execution.ended = true;
    emit('execution.end', execution, { failed: execution.failed, ...(execution.httpStatus !== undefined && { httpStatus: execution.httpStatus }) });
    writer.mark(execution.id, true, execution.failed);
    live.delete(execution.id);
  }
  function settle(execution: Execution): void {
    // The main run lasts as long as the process.
    if (execution.active === 0 && !execution.awaitingResponse && execution.trigger !== 'main') endExecution(execution);
  }
  /** The execution for a call that no other call or request leads to. */
  function rootExecution(name: string): Execution {
    // Module code, CommonJS or ES, runs with id 0 or 1. Timers, I/O and event callbacks have their own.
    if (executionAsyncId() <= 1) {
      main ??= startExecution(1, 'main', options.entry);
      // Work the main run starts (timers, promises, I/O) carries this context, which is how it stays part of it.
      context.enterWith(main);
      return main;
    }
    return startExecution(++executions, 'callback', name);
  }
  /** Each tick of a repeating timer is a run of its own, so that one failing tick stands out. */
  const repeating = (): boolean => (executionAsyncResource() as { _repeat?: unknown } | null)?._repeat != null;

  class Frame {
    readonly inv = ++invocations;
    prev: Frame | null = current;
    private suspended = false;
    private awaiting: SiteInfo | null = null;
    private outcome: 'return' | 'throw' = 'return';
    private value: unknown = undefined;
    private error: number | undefined = undefined;
    private loops: Map<number, number> | null = null;

    constructor(
      readonly site: SiteInfo,
      readonly execution: Execution,
      /** Not listed because this execution is being summarised. An error makes it listed after all. */
      public quiet: boolean,
      readonly parent: Frame | null,
    ) {}

    private event<K extends StoredEvent['kind']>(kind: K, data: Data<K>, site?: number): void {
      if (!this.quiet) emit(kind, this.execution, data, this.inv, site);
    }
    private read(value: unknown, name?: string, key?: string): Value {
      if (this.execution.level === 'no_values' || this.execution.level === 'summarised') { countOmitted('values_omitted'); return OMITTED; }
      return snapshot(value, profile, name, key);
    }
    /** Function results, hidden when the function's own name says they are secret. */
    private result(value: unknown): Value {
      const level = sensitivity(this.site.name ?? '');
      // A function named after a secret returns it; a count or a flag from it is not one, unless the user says so.
      return hides(level, value) && (level === 'user' || typeof value === 'string' || typeof value === 'object') ? hide(value) : this.read(value);
    }
    enter(args: () => unknown[]): void {
      if (this.quiet) return;
      const params = this.site.params ?? [];
      let values: unknown[] | null = null;
      try { values = args(); } catch { /* reported per value below */ }
      const step = entering;
      entering = undefined;
      emit('function.enter', this.execution, {
        parent: this.parent?.inv ?? null,
        args: params.map((p, i) => [p.name, values ? this.read(values[i], p.name, p.key) : { status: 'capture_failed' as const }]),
        ...(step !== undefined && { step }),
      }, this.inv, this.site.siteId);
    }
    /** Lists this call, and the quiet calls leading to it, so an error never appears without its path. */
    reveal(): void {
      const chain: Frame[] = [];
      for (let frame: Frame | null = this; frame?.quiet; frame = frame.parent) chain.push(frame);
      for (let i = chain.length - 1; i >= 0; i--) {
        const frame = chain[i]!;
        frame.quiet = false;
        emit('function.enter', frame.execution, {
          parent: frame.parent?.inv ?? null,
          args: (frame.site.params ?? []).map((p) => [p.name, OMITTED] as const),
          reconstructed: true,
        }, frame.inv, frame.site.siteId);
      }
    }

    // ---- called by instrumented code; the names are fixed by transform.ts ----
    ret(value: unknown): unknown { this.value = value; return value; }
    br(site: number, value: unknown): unknown { this.event('control.branch', { taken: !!value }, site); return value; }
    cs(site: number): void { this.event('control.case', { isDefault: !!sites.get(site)?.isDefault }, site); }
    it(site: number): void { (this.loops ??= new Map()).set(site, (this.loops.get(site) ?? 0) + 1); }
    sus(site: number, value: unknown): unknown {
      const awaiting = types.isPromise(value) ? 'promise' : value !== null && (typeof value === 'object' || typeof value === 'function') ? 'object' : 'value';
      this.event('async.suspend', { awaiting }, site);
      this.suspended = true;
      this.awaiting = sites.get(site) ?? null;
      current = this.prev;
      return value;
    }
    val(site: number, values: () => unknown[]): void {
      if (this.quiet) return;
      if (this.execution.level === 'no_values' || this.execution.level === 'summarised') { countOmitted('values_omitted'); return; }
      try {
        const read = values();
        this.event('state.locals', {
          values: (sites.get(site)?.params ?? []).map((p, i) => {
            const value = read[i];
            const secret = hides(sensitivity(p.name), value) || hides(sensitivity(p.key), value);
            return [p.name, secret ? hide(value) : snapshot(value, profile, p.name, p.key)] as const;
          }),
        }, site);
      } catch { /* a value that cannot be read is left out; the program goes on */ }
    }
    res(value: unknown): unknown { this.resume('fulfilled', value); return value; }
    // Reached without res() only through catch, finally or an outer catch, which means the await rejected.
    resume(outcome: 'fulfilled' | 'rejected' = 'rejected', value?: unknown): void {
      if (!this.suspended) return;
      this.suspended = false;
      this.prev = current;
      current = this;
      if (this.quiet) return;
      const secret = this.awaiting?.binds?.some((name) => hides(sensitivity(name), value));
      this.event('async.resume', { outcome, ...(outcome === 'fulfilled' && { value: secret ? hide(value) : this.read(value, this.awaiting?.name) }) }, this.awaiting?.siteId);
    }
    caught(site: number, error?: unknown): void {
      this.resume();
      const id = arguments.length > 1 ? errorId(error).id : undefined;
      this.reveal();
      this.event('exception.catch', id === undefined ? {} : { errorId: id }, site);
    }
    th(site: number, error: unknown): unknown {
      const { id } = errorId(error);
      lastThrow = sites.get(site) ?? null;
      ownedBy(error, this.execution);
      this.reveal();
      this.event('exception.throw', { errorId: id, observedAs: 'throw_statement', value: snapshot(error, profile) }, site);
      return error;
    }
    thr(error: unknown): void {
      this.resume();
      const { id, seen } = errorId(error);
      this.outcome = 'throw';
      this.error = id;
      ownedBy(error, this.execution);
      this.reveal();
      // Without an explicit throw this is only where the error was first seen, not where it began.
      if (seen) this.event('exception.propagate', { errorId: id });
      else {
        const at = this.quiet ? undefined : raisedAt(error);
        this.event('exception.throw', { errorId: id, observedAs: 'first_seen', value: snapshot(error, profile), ...(at && { at }) });
      }
    }
    /**
     * An async function that returns a promise adopts it, so observing that promise cannot change whether a
     * rejection is handled. Only plain native promises: calling then() on other thenables can start work.
     */
    private follow(promise: unknown): void {
      if (!types.isPromise(promise) || Object.getPrototypeOf(promise) !== Promise.prototype || Object.hasOwn(promise, 'then') || Object.hasOwn(promise, 'constructor')) return;
      nativeThen.call(promise,
        (value: unknown) => this.event('async.promise.fulfilled', { value: this.result(value) }),
        (error: unknown) => {
          const { id } = errorId(error);
          if (this.parent === null) this.execution.failed = true;
          this.event('async.promise.rejected', { errorId: id, value: snapshot(error, profile) });
        });
    }
    end(): void {
      const { execution } = this;
      try {
        if (!this.quiet) {
          if (this.loops) for (const [site, iterations] of this.loops) this.event('control.loop.summary', { iterations }, site);
          if (this.outcome === 'throw') this.event('function.exit', { outcome: 'throw', ...(this.error !== undefined && { errorId: this.error }) });
          else this.event('function.exit', { outcome: 'return', value: this.result(this.value) });
          if (this.outcome === 'return' && this.site.isAsync) this.follow(this.value);
        }
      } catch { /* never replace the application's result or error */ } finally {
        current = this.prev;
        execution.active--;
        if (this.parent === null && this.outcome === 'throw') execution.failed = true;
        settle(execution);
      }
    }
  }

  const hooks = {
    enter(siteId: number, args: () => unknown[]): Frame {
      const site = sites.get(siteId)!;
      const parent = current;
      let execution = parent?.execution ?? context.getStore();
      if (!parent && execution?.trigger === 'main' && repeating()) execution = undefined;
      execution ??= rootExecution(site.name ?? '(anonymous)');
      // A request or callback tree can be resumed by late work after it looked finished.
      if (execution.ended && execution.level !== 'evicted') { execution.ended = false; live.set(execution.id, execution); }
      let quiet = execution.level === 'evicted' || !!parent?.quiet;
      if (!quiet && execution.level === 'summarised') {
        const calls = (execution.calls ??= new Map());
        const count = (calls.get(siteId) ?? 0) + 1;
        calls.set(siteId, count);
        quiet = count > SUMMARISE_AFTER;
      }
      if (quiet) countOmitted('calls_summarised');
      // Parents are linked for listed calls too: reveal() stops at the first one already listed.
      const frame = new Frame(site, execution, quiet, parent);
      execution.active++;
      try { frame.enter(args); } catch { /* as above */ }
      current = frame;
      return frame;
    },
  };

  // Library operations reported by integrations.
  let operations = 0;
  const integrations: AdapterContext = {
    caller(): Caller | null {
      const execution = current?.execution ?? context.getStore();
      return execution ? { execution, frame: current } : null;
    },
    step({ integration, framework, role, name, route, handler }): StepHandle | null {
      try {
        const execution = context.getStore();
        if (!execution || execution.trigger !== 'http_request' || execution.level === 'evicted') return null;
        const stepId = ++steps;
        const inv = current?.inv;
        const began = process.hrtime.bigint();
        (execution.openSteps ??= new Map()).set(stepId, { began });
        emit('request.step', execution, { stepId, integration, framework, role, name: name.slice(0, 100), ...(route !== undefined && { route }) }, inv);
        const yours = typeof handler === 'function' && (Reflect.apply(rawSource, handler, []) as string).includes('/*<dw');
        const end = (outcome: 'passed_on' | 'failed', failure?: { errorId: number; error: Value }) => {
          if (!execution.openSteps?.delete(stepId)) return;
          emit('request.step.end', execution, { stepId, outcome, durationNs: String(process.hrtime.bigint() - began), ...failure });
        };
        return {
          run(call) {
            const before = entering;
            entering = yours ? stepId : undefined;
            try { return call(); } finally { entering = before; }
          },
          passedOn() { end('passed_on'); },
          failed(error) {
            try {
              const { id } = errorId(error);
              ownedBy(error, execution);
              end('failed', { errorId: id, error: snapshot(error, profile) });
            } catch { /* never replace the application's error */ }
          },
        };
      } catch { return null; }
    },
    start({ integration, system, operation, target }, caller) {
      try {
        const frame = caller ? (caller.frame as Frame | null) : current;
        const execution = frame?.execution ?? (caller?.execution as Execution | undefined) ?? context.getStore();
        // Commands a library sends on its own, such as connection checks and queue polling, are not yours.
        if (!execution || (!frame && execution.trigger !== 'http_request') || execution.level === 'evicted') return null;
        const opId = ++operations;
        const inv = frame?.inv;
        const began = process.hrtime.bigint();
        let listed = false;
        const list = () => {
          listed = true;
          emit('operation.start', execution, { opId, integration, system, operation, ...(target?.length && { target }) }, inv);
        };
        // In a summarised call only a failing operation is listed.
        if (frame?.quiet) countOmitted('calls_summarised'); else list();
        let done = false;
        const took = () => String(process.hrtime.bigint() - began);
        return {
          complete(outcome) {
            if (done) return;
            done = true;
            // An answer worth a look is listed even in a summarised call.
            if (!listed && outcome?.warn) { frame?.reveal(); list(); }
            if (listed) {
              emit('operation.complete', execution, { opId, durationNs: took(), ...(outcome?.detail !== undefined && { detail: outcome.detail.slice(0, 400) }), ...(outcome?.warn && { warn: true }) }, inv);
            }
          },
          fail(error: unknown) {
            if (done) return;
            done = true;
            const { id } = errorId(error);
            ownedBy(error, execution);
            if (!listed) { frame?.reveal(); list(); }
            emit('operation.fail', execution, { opId, durationNs: took(), errorId: id, error: snapshot(error, profile) }, inv);
          },
        };
      } catch { return null; }
    },
  };

  /** Records where the response was sent from, by watching the response's own end(). */
  function watchResponse(execution: Execution, response: http.ServerResponse): void {
    const end = response.end;
    let sent = false;
    response.end = function (this: http.ServerResponse, ...args: unknown[]) {
      if (!sent) {
        sent = true;
        try {
          const stepId = execution.openSteps && [...execution.openSteps.keys()].pop();
          const status = this.statusCode;
          if (execution.level !== 'evicted') emit('request.response', execution, { status, ...(stepId !== undefined && { stepId }) }, current?.execution === execution ? current.inv : undefined);
          if (stepId !== undefined) {
            const { began } = execution.openSteps!.get(stepId)!;
            execution.openSteps!.delete(stepId);
            emit('request.step.end', execution, { stepId, outcome: 'responded', durationNs: String(process.hrtime.bigint() - began) });
          }
        } catch { /* the response is sent whatever happens here */ }
      }
      return Reflect.apply(end, this, args) as http.ServerResponse;
    } as typeof response.end;
  }

  /**
   * A request's 'data' and 'end' events fire from the connection, not from the code that subscribed, so
   * anything continued from them (a hand-written body reader, Express 4's JSON parser) would lose its
   * request. Emitting them inside the request's context keeps it.
   */
  function keepContext(execution: Execution, emitter: http.IncomingMessage | http.ServerResponse): void {
    const emit = emitter.emit as (...args: unknown[]) => boolean;
    emitter.emit = function (this: unknown, ...args: unknown[]): boolean {
      if (context.getStore() === execution) return Reflect.apply(emit, this, args) as boolean;
      const outer = current;
      current = null;
      try { return context.run(execution, () => Reflect.apply(emit, this, args) as boolean); } finally { current = outer; }
    } as typeof emitter.emit;
  }

  // Request boundary: everything causally descended from an incoming request belongs to its execution.
  function wrapServer(Server: typeof http.Server | typeof https.Server): void {
    const original = Server.prototype.emit as (...args: unknown[]) => boolean;
    Server.prototype.emit = function (this: unknown, ...args: unknown[]): boolean {
      const [name, request, response] = args as [string, http.IncomingMessage, http.ServerResponse];
      if (name !== 'request' && name !== 'upgrade') return Reflect.apply(original, this, args) as boolean;
      // The path without its query string, with anything after a part such as /reset/ hidden.
      const execution = startExecution(++executions, 'http_request', `${request.method} ${safeParts(String(request.url).split('?')[0]!, '/', true)}`);
      if (name === 'request') {
        watchResponse(execution, response);
        keepContext(execution, request);
        keepContext(execution, response);
        response.once('close', () => {
          execution.httpStatus = response.statusCode;
          if (response.statusCode >= 400) execution.failed = true;
          execution.awaitingResponse = false;
          settle(execution);
        });
      }
      const outer = current;
      current = null;
      try { return context.run(execution, () => Reflect.apply(original, this, args) as boolean); } finally { current = outer; }
    } as typeof Server.prototype.emit;
  }
  wrapServer(http.Server);
  wrapServer(https.Server);

  note('run.start', {
    entry: options.entry, nodeVersion: process.version, darrowVersion: options.darrowVersion, platform: process.platform, profile, wallTimeMs: Date.now(), projectId: options.projectId,
    notRecorded: ['top-level module code', 'eval and new Function code', '&&, || and ?? decisions', 'worker threads', 'child processes', 'code inside node_modules'],
  });
  process.on('worker', () => note('diagnostic.instrumentation_gap', { reason: 'a worker thread ran; its code is not recorded' }));
  diagnostics.subscribe('child_process', () => note('diagnostic.instrumentation_gap', { reason: 'a child process was started; its code is not recorded' }));
  setInterval(() => { reportOmitted(); writer.flush(); }, 100).unref();

  process.on('uncaughtExceptionMonitor', (error: unknown) => {
    const object = error !== null && (typeof error === 'object' || typeof error === 'function');
    // A crash before any of your functions ran still belongs to the main run, or it would not be shown.
    const execution = (object ? errorExecutions.get(error as object) : undefined) ?? (main ??= startExecution(1, 'main', options.entry));
    execution.failed = true;
    writer.mark(execution.id, execution.ended, true);
    emit('exception.unhandled', execution, { errorId: errorId(error).id, value: snapshot(error, profile) });
    // A thrown string or number has no stack, so without this the location would be lost.
    if (lastThrow && !types.isNativeError(error)) {
      process.stderr.write(`darrow: last throw recorded at ${displayPaths.get(lastThrow.sourceId)}:${lastThrow.line}:${lastThrow.column}\n`);
    }
    writer.flush();
  });
  // The end marker must come after the application's own 'exit' listeners, whose calls are recorded too.
  // A listener added at startup would run first, so wrap emit and finish once all listeners have returned.
  const processEmit = process.emit as (...args: unknown[]) => boolean;
  process.emit = function (this: unknown, ...args: unknown[]): boolean {
    if (args[0] !== 'exit') return Reflect.apply(processEmit, this, args) as boolean;
    try { return Reflect.apply(processEmit, this, args) as boolean; } finally {
      reportOmitted();
      const { patterns } = options.hideRules;
      if (patterns.length) note('diagnostic.privacy_rules', { total: patterns.length, unused: options.hideRules.unused() });
      if (main) endExecution(main);
      const code = Number(process.exitCode ?? args[1]);
      note('run.end', { status: 'completed', exitCode: Number.isSafeInteger(code) ? code : null, signal: null });
      writer.flush();
    }
  } as typeof process.emit;

  return {
    hooks,
    integrations,
    unavailable(integration: string, reason: string): void { note('diagnostic.adapter_unavailable', { integration, reason }); },
    /** Something that is missing from the recording, said once in plain words. */
    gap(reason: string): void { note('diagnostic.instrumentation_gap', { reason }); },
    schemaVersion: SCHEMA_VERSION,
    /** The number the first site of the next file will get. */
    nextSiteId: (): number => sites.size,
    addFile(displayPath: string, found: readonly FoundSite[], problems: readonly Diagnostic[]): void {
      const sourceId = ++sources;
      displayPaths.set(sourceId, displayPath);
      sourceFiles.set(path.join(options.root, displayPath), sourceId);
      const declared: Site[] = found.map((site) => {
        const siteId = sites.size;
        sites.set(siteId, { ...site, siteId, sourceId });
        return {
          siteId, sourceId, kind: site.kind, line: site.line, column: site.column, text: site.text,
          ...(site.name !== undefined && { name: site.name }), ...(site.isAsync !== undefined && { isAsync: site.isAsync }),
        };
      });
      for (let i = 0; i === 0 || i < declared.length; i += SITES_PER_EVENT) {
        note('run.source', { source: { sourceId, displayPath }, sites: declared.slice(i, i + SITES_PER_EVENT) });
      }
      for (const problem of problems) note('diagnostic.unsupported_construct', { sourceId, line: problem.line, reason: problem.reason });
    },
  };
}
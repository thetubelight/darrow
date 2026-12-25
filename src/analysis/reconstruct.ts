// Turns the events of one execution into a call hierarchy and error trails. No I/O and no recursion.
import type { ErrorId, InvocationId, Site, SiteId, SourceFile, StoredEvent } from '../core/events';
import type { Value } from '../core/values';
import type { Call, ErrorTrail, Execution, Location, Place, RequestStep, Response, SiteLookup, Step } from './model';

export const fileNames = (tables: readonly { source: SourceFile }[]): Map<number, string> => new Map(tables.map((t) => [t.source.sourceId, t.source.displayPath]));

export function siteLookup(tables: readonly { source: SourceFile; sites: readonly Site[] }[]): SiteLookup {
  const all = new Map<SiteId, Site & { path: string }>();
  for (const table of tables) for (const site of table.sites) all.set(site.siteId, { ...site, path: table.source.displayPath });
  return (id) => (id === undefined ? undefined : all.get(id));
}

type OperationStep = Extract<Step, { type: 'operation' }>;
type WaitStep = Extract<Step, { type: 'wait' }>;

const since = (from: string, to: string): string => String(BigInt(to) - BigInt(from));

export function reconstruct(exec: number, events: readonly StoredEvent[], sites: SiteLookup, files: ReadonlyMap<number, string> = new Map()): Execution {
  const calls = new Map<InvocationId, Call>();
  const roots: Step[] = [];
  const errors = new Map<ErrorId, ErrorTrail>();
  const operations = new Map<number, { step: OperationStep; inv: InvocationId | undefined; startT: string; endSeq: number }>();
  const waiting = new Map<InvocationId, { step: WaitStep; t: string }>();
  const entered = new Map<InvocationId, string>();
  const finishedAt = new Map<InvocationId, number>();
  const thrown = new Set<ErrorId>();
  const unknownSites = new Set<SiteId>();
  const path = new Map<number, RequestStep>();
  let response: Response | undefined;
  const origin = events[0]?.t ?? '0';
  const after = (t: string): number => Number(BigInt(t) - BigInt(origin));
  let totalNs = 0;
  let finished = false;
  let orphans = 0;
  let unplaced = 0;

  const locate = (id: SiteId | undefined): Location | undefined => {
    if (id === undefined) return undefined;
    const site = sites(id);
    if (!site) { unknownSites.add(id); return undefined; }
    return { path: site.path, line: site.line, column: site.column, ...(site.text !== undefined && { text: site.text }) };
  };
  const at = (seq: number, site: SiteId | undefined): { seq: number; location?: Location } => {
    const location = locate(site);
    return { seq, ...(location && { location }) };
  };
  const place = (seq: number, inv: InvocationId | undefined, site?: SiteId): Place => {
    const call = inv === undefined ? undefined : calls.get(inv);
    const own = locate(site);
    const location = own ?? call?.location;
    return {
      seq, precision: own ? 'line' : 'function',
      ...(inv !== undefined && { inv }), ...(call && { name: call.name }), ...(location && { location }),
    };
  };
  const trail = (errorId: ErrorId, value?: Value): ErrorTrail => {
    let found = errors.get(errorId);
    if (!found) errors.set(errorId, (found = { errorId, value: value ?? { status: 'not_observed' }, passedThrough: [], caught: [], unhandled: false }));
    else if (value && found.value.status === 'not_observed') found.value = value;
    return found;
  };

  for (const e of events) {
    // The end of the run is not work: a server's main run ends when you stop it.
    if (e.kind !== 'execution.end') totalNs = Math.max(totalNs, after(e.t));
    switch (e.kind) {
      case 'execution.start': break;
      case 'execution.end': finished = true; break;
      case 'function.enter': {
        const site = sites(e.site);
        const location = locate(e.site);
        const stage = e.data.step === undefined ? undefined : path.get(e.data.step);
        // What a web framework runs as a step of the request is shown as its own entry, even when an earlier
        // step's next() is what led to it: nesting each step inside the one before would bury the handler.
        const parent = e.data.parent === null || stage ? undefined : calls.get(e.data.parent);
        if (e.data.parent !== null && !stage && !parent) orphans++;
        calls.set(e.inv, {
          inv: e.inv, parent: parent?.inv ?? null, name: site?.name ?? '(unknown)', ...(location && { location }), isAsync: !!site?.isAsync,
          args: e.data.args, status: 'unfinished', listedForError: !!e.data.reconstructed, failureInside: false, seq: e.seq, steps: [],
          ...(!e.data.reconstructed && { startNs: after(e.t) }),
        });
        if (stage) {
          stage.inv = e.inv;
          calls.get(e.inv)!.step = { stepId: stage.stepId, role: stage.role, ...(stage.route !== undefined && { route: stage.route }) };
        }
        if (!e.data.reconstructed) entered.set(e.inv, e.t);
        (parent ? parent.steps : roots).push({ type: 'call', seq: e.seq, inv: e.inv });
        break;
      }
      case 'request.step': {
        const { stepId, framework, role, name, route } = e.data;
        path.set(stepId, { stepId, seq: e.seq, framework, role, name, ...(route !== undefined && { route }), outcome: 'running', startNs: after(e.t) });
        break;
      }
      case 'request.step.end': {
        const stage = path.get(e.data.stepId);
        if (!stage) { unplaced++; break; }
        stage.outcome = e.data.outcome;
        // A function registered like a handler that passed the request on was acting as middleware.
        if (stage.role === 'handler' && e.data.outcome === 'passed_on') {
          (stage as { role: string }).role = 'middleware';
          const call = stage.inv === undefined ? undefined : calls.get(stage.inv);
          if (call?.step) call.step = { ...call.step, role: 'middleware' };
        }
        stage.durationNs = e.data.durationNs;
        if (e.data.errorId === undefined) break;
        stage.errorId = e.data.errorId;
        // Passed to next() without having been thrown in your code, this is the first place the error is seen.
        const t = trail(e.data.errorId, e.data.error);
        t.origin ??= { ...place(e.seq, stage.inv), ...(stage.inv === undefined && { name: stage.name }), kind: 'step', operation: `${stage.framework} ${stage.role.replace('_', ' ')} ${stage.name}` };
        break;
      }
      case 'request.response':
        response = { seq: e.seq, status: e.data.status, atNs: after(e.t), ...(e.data.stepId !== undefined && { stepId: e.data.stepId }), ...(e.inv !== undefined && calls.has(e.inv) && { inv: e.inv }) };
        break;
      case 'exception.unhandled': trail(e.data.errorId, e.data.value).unhandled = true; break;
      case 'operation.start': {
        const call = e.inv === undefined ? undefined : calls.get(e.inv);
        if (e.inv !== undefined && !call) orphans++;
        const step: OperationStep = {
          type: 'operation', seq: e.seq, ...(call?.location && { location: call.location }), integration: e.data.integration,
          system: e.data.system, operation: e.data.operation, target: e.data.target ?? [], outcome: 'no_reply', startNs: after(e.t),
        };
        operations.set(e.data.opId, { step, inv: call?.inv, startT: e.t, endSeq: Infinity });
        (call ? call.steps : roots).push(step);
        break;
      }
      case 'operation.complete':
      case 'operation.fail': {
        const operation = operations.get(e.data.opId);
        if (operation) {
          operation.endSeq = e.seq;
          operation.step.durationNs = e.data.durationNs;
          operation.step.outcome = e.kind === 'operation.fail' ? 'failed' : 'ok';
          if (e.kind === 'operation.complete') {
            if (e.data.detail !== undefined) operation.step.detail = e.data.detail;
            if (e.data.warn) operation.step.warn = true;
          }
        } else unplaced++;
        if (e.kind !== 'operation.fail') break;
        if (operation) { operation.step.errorId = e.data.errorId; operation.step.error = e.data.error; }
        const t = trail(e.data.errorId, e.data.error);
        const name = operation && `${operation.step.system} ${operation.step.operation}`;
        t.origin ??= { ...place(e.seq, operation?.inv), kind: 'operation', ...(name !== undefined && { operation: name }) };
        if (operation?.inv !== undefined) t.passedThrough.push(place(e.seq, operation.inv));
        break;
      }
      case 'function.exit': case 'control.branch': case 'control.case': case 'control.loop.summary': case 'state.locals':
      case 'async.suspend': case 'async.resume': case 'async.promise.fulfilled': case 'async.promise.rejected':
      case 'exception.throw': case 'exception.propagate': case 'exception.catch': {
        const call = calls.get(e.inv);
        if (!call) { unplaced++; break; }
        switch (e.kind) {
          case 'function.exit': {
            call.status = e.data.outcome === 'throw' ? 'threw' : 'returned';
            if (e.data.value) call.result = e.data.value;
            if (e.data.errorId !== undefined) call.errorId = e.data.errorId;
            const start = entered.get(e.inv);
            if (start !== undefined) call.durationNs = since(start, e.t);
            finishedAt.set(e.inv, e.seq);
            break;
          }
          case 'async.promise.fulfilled': call.result = e.data.value; finishedAt.set(e.inv, e.seq); break;
          case 'async.promise.rejected': {
            call.status = 'failed_later';
            delete call.result;
            call.errorId = e.data.errorId;
            finishedAt.set(e.inv, e.seq);
            const t = trail(e.data.errorId, e.data.value);
            t.origin ??= { ...place(e.seq, e.inv), kind: 'rejected' };
            if (t.passedThrough.at(-1)?.inv !== e.inv) t.passedThrough.push(place(e.seq, e.inv));
            break;
          }
          case 'control.branch': call.steps.push({ type: 'branch', ...at(e.seq, e.site), taken: e.data.taken }); break;
          case 'control.case': call.steps.push({ type: 'case', ...at(e.seq, e.site), isDefault: e.data.isDefault }); break;
          case 'control.loop.summary': call.steps.push({ type: 'loop', ...at(e.seq, e.site), iterations: e.data.iterations }); break;
          case 'state.locals': call.steps.push({ type: 'locals', ...at(e.seq, e.site), values: e.data.values }); break;
          case 'async.suspend': {
            const step: WaitStep = { type: 'wait', ...at(e.seq, e.site), outcome: 'pending' };
            call.steps.push(step);
            waiting.set(e.inv, { step, t: e.t });
            break;
          }
          case 'async.resume': {
            let wait = waiting.get(e.inv);
            waiting.delete(e.inv);
            if (!wait) call.steps.push((wait = { step: { type: 'wait', ...at(e.seq, e.site), outcome: 'pending' }, t: e.t }).step);
            else wait.step.waitedNs = since(wait.t, e.t);
            wait.step.outcome = e.data.outcome;
            if (e.data.value) wait.step.value = e.data.value;
            break;
          }
          case 'exception.throw': {
            const t = trail(e.data.errorId, e.data.value);
            const raised = e.data.at && files.get(e.data.at.sourceId);
            const stackPlace = raised !== undefined ? { path: raised, line: e.data.at!.line, column: e.data.at!.column } : undefined;
            const where: Place = stackPlace ? { ...place(e.seq, e.inv), location: stackPlace, precision: 'line' } : place(e.seq, e.inv, e.site);
            t.origin ??= { ...where, kind: e.data.observedAs === 'throw_statement' ? 'thrown' : 'first_seen' };
            if (t.passedThrough.at(-1)?.inv !== e.inv) t.passedThrough.push(where);
            call.steps.push({
              type: 'throw', ...at(e.seq, e.site), ...(stackPlace && { location: stackPlace }), errorId: e.data.errorId, observedAs: e.data.observedAs, value: e.data.value,
              again: thrown.has(e.data.errorId),
            });
            thrown.add(e.data.errorId);
            break;
          }
          case 'exception.propagate': {
            const t = trail(e.data.errorId);
            if (t.passedThrough.at(-1)?.inv !== e.inv) t.passedThrough.push(place(e.seq, e.inv));
            break;
          }
          case 'exception.catch': {
            if (e.data.errorId !== undefined) trail(e.data.errorId).caught.push(place(e.seq, e.inv, e.site));
            call.steps.push({ type: 'catch', ...at(e.seq, e.site), ...(e.data.errorId !== undefined && { errorId: e.data.errorId }) });
            break;
          }
        }
        break;
      }
      default: break; // process-level events are not part of an execution
    }
  }

  for (const [inv, wait] of waiting) {
    const call = calls.get(inv)!;
    if (call.status === 'unfinished' && wait.step.outcome === 'pending') call.status = 'waiting';
  }

  // Callers are recorded before the calls they make, so one backwards pass reaches every ancestor.
  const newestFirst = [...calls.values()].reverse();
  for (const call of newestFirst) {
    call.failureInside ||= call.status === 'threw' || call.status === 'failed_later' ||
      call.steps.some((s) => s.type === 'catch' || s.type === 'throw' || (s.type === 'operation' && s.outcome === 'failed'));
    if (call.failureInside && call.parent !== null) calls.get(call.parent)!.failureInside = true;
  }

  const operationEnd = new Map([...operations.values()].map((o) => [o.step, o.endSeq]));
  /** Marks work that started while earlier work at the same level was still going. */
  const markOverlaps = (steps: readonly Step[]): void => {
    let latest: { end: number; name: string } | undefined;
    for (const step of steps) {
      let work: { end: number; name: string };
      let during: { during?: string };
      if (step.type === 'call') {
        const call = calls.get(step.inv)!;
        // A call listed late, because of an error, is not in its true position.
        if (call.listedForError) continue;
        // Without an observed end or an unresumed wait, how long it ran is not known, so it marks nothing.
        const end = call.status === 'waiting' ? Infinity : finishedAt.get(call.inv) ?? 0;
        work = { end, name: call.name };
        during = call;
      } else if (step.type === 'operation') {
        work = { end: operationEnd.get(step) ?? Infinity, name: `${step.system} ${step.operation}` };
        during = step;
      } else continue;
      if (latest && latest.end > step.seq) during.during = latest.name;
      if (!latest || work.end > latest.end) latest = work;
    }
  };
  markOverlaps(roots);
  for (const call of calls.values()) markOverlaps(call.steps);

  const issues: string[] = [];
  const late = newestFirst.filter((c) => c.listedForError).length;
  if (late) issues.push(`${late} call(s) are listed only because an error passed through them; their arguments and earlier steps were not kept.`);
  if (orphans) issues.push(`${orphans} item(s) could not be placed under their caller, because the caller's record is missing.`);
  if (unplaced) issues.push(`${unplaced} record(s) belong to something that is not in the recording and are not shown.`);
  if (unknownSites.size) issues.push(`${unknownSites.size} place(s) in your source could not be identified.`);

  return { exec, finished, roots, calls, errors: [...errors.values()], issues, path: [...path.values()], ...(response && { response }), totalNs };
}

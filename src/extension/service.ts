// Answers the view's questions from recordings on disk. No VS Code types, so it can run in a worker and in tests.
import fs from 'node:fs';
import path from 'node:path';
import { fold } from '../analysis/fold';
import type { Call, ErrorTrail, Execution, Place, RequestStep, Step } from '../analysis/model';
import { timeline } from '../analysis/timeline';
import { fileNames, reconstruct, siteLookup } from '../analysis/reconstruct';
import type {
  CallDetail, StoryView, CallRow, ErrorView, ExecutionRow, ExecutionView, LineMark, Page, PlaceRow, RecordingRow, Request, Requests, SourceView,
  StageRow, StepItem, TimelineRow, Tone, TreeItem,
} from '../core/bridge';
import { handlerOf, story } from './story';
import type { Site } from '../core/events';
import { clean, cut, duration, formatValue } from '../core/format';
import { projectId } from '../core/project';
import type { Value } from '../core/values';
import { sourceText } from '../recorder/transform';
import { FileTraceStore, type ExecutionDetail, type FileTraceReader } from '../store/reader';

const PAGE = 200;
const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
const MAX_SOURCE_LINES = 3000;
const CACHED = 3;
const NOTHING: Value = { status: 'not_observed' };

const page = <T>(all: readonly T[], cursor: string | undefined): Page<T> => {
  const from = Math.max(0, Math.trunc(Number(cursor) || 0));
  return { items: all.slice(from, from + PAGE), ...(from + PAGE < all.length && { next: String(from + PAGE) }) };
};
const short = (v: Value | undefined, width = 60): string => cut(formatValue(v ?? NOTHING), width);
const place = (location: { path: string; line: number } | undefined): string => (location ? `${location.path}:${location.line}` : '');

interface Open { reader: FileTraceReader; executions: ExecutionDetail[] }

export interface ServiceOptions {
  /** Folders open in the editor. */
  readonly folders: readonly string[];
  /** Where recordings are; the per-user default when omitted. */
  readonly root?: string;
}

export class Service {
  private readonly store: FileTraceStore;
  private readonly open = new Map<string, Open>();
  private readonly built = new Map<string, Execution>();

  constructor(private readonly options: ServiceOptions) {
    this.store = options.root === undefined ? new FileTraceStore() : new FileTraceStore(options.root);
  }

  /** Requests about recordings. Running programs and opening editors belong to the host. */
  handle(request: Request): Requests[Request['method']]['result'] {
    switch (request.method) {
      case 'recordings.list': return this.list(request.params.all);
      case 'story.open': return this.story(request.params.traceId, request.params.exec);
      case 'recording.open': return this.openRecording(request.params.traceId);
      case 'recording.delete': {
        this.forget(request.params.traceId);
        this.store.remove(request.params.traceId);
        return null;
      }
      case 'executions.page': {
        const { traceId, failedOnly, cursor } = request.params;
        return page(this.rows(this.recording(traceId), failedOnly), cursor);
      }
      case 'execution.open': return this.execution(request.params.traceId, request.params.exec);
      case 'tree.page': {
        const { traceId, exec, inv, all, cursor } = request.params;
        const x = this.build(traceId, exec);
        return page(this.tree(x, inv === null ? x.roots : this.call(x, inv).steps, all), cursor);
      }
      case 'call.open': return this.detail(request.params.traceId, request.params.exec, request.params.inv);
      case 'steps.page': {
        const { traceId, exec, inv, all, cursor } = request.params;
        const x = this.build(traceId, exec);
        return page(this.steps(x, this.call(x, inv), all), cursor);
      }
      case 'search': return this.search(request.params.traceId, request.params.exec, request.params.query, request.params.failedOnly);
      default: throw new Error(`"${request.method}" is not answered from recordings`);
    }
  }

  /** The file and line to show in the editor, if the file is inside an open folder. */
  locate(traceId: string, exec: number, inv: number, line: number): { file: string; line: number } {
    const call = this.call(this.build(traceId, exec), inv);
    const file = call.location && this.resolve(this.recording(traceId), call.location.path);
    if (!file) throw new Error('that file is not in the folder you have open');
    return { file, line: Math.max(1, line) };
  }

  private forget(traceId: string): void {
    this.open.delete(traceId);
    for (const key of this.built.keys()) if (key.startsWith(`${traceId}:`)) this.built.delete(key);
  }
  private recording(traceId: string): Open {
    let found = this.open.get(traceId);
    if (!found) {
      const reader = this.store.read(traceId);
      this.open.set(traceId, (found = { reader, executions: reader.executionsNow() }));
      while (this.open.size > CACHED) this.open.delete(this.open.keys().next().value!);
    }
    return found;
  }
  private build(traceId: string, exec: number): Execution {
    const key = `${traceId}:${exec}`;
    let found = this.built.get(key);
    if (found) this.built.delete(key);
    else {
      const { reader } = this.recording(traceId);
      found = reconstruct(exec, reader.executionEvents(exec), siteLookup(reader.sourceTables()), fileNames(reader.sourceTables()));
    }
    this.built.set(key, found); // most recently used last
    while (this.built.size > CACHED) this.built.delete(this.built.keys().next().value!);
    return found;
  }
  private call(x: Execution, inv: number): Call {
    const call = x.calls.get(inv);
    if (!call) throw new Error('that call is not in the recording');
    return call;
  }

  private row(reader: FileTraceReader, traceId: string): RecordingRow {
    const s = reader.summaryNow();
    return { traceId, entry: s.entry, startedAtMs: s.startedAtMs, state: s.state, executions: s.executions, failedExecutions: s.failedExecutions };
  }
  private list(all: boolean): RecordingRow[] {
    const here = new Set(this.options.folders.map(projectId));
    const rows: RecordingRow[] = [];
    for (const id of this.store.ids()) {
      try {
        const reader = this.store.read(id);
        const project = reader.project();
        // Recordings that do not say where they were made are listed, so that none become unreachable.
        if (all || !here.size || project === undefined || here.has(project)) rows.push(this.row(reader, id));
      } catch { /* a damaged recording is left out; "darrow list" says why */ }
      if (rows.length >= PAGE) break;
    }
    return rows;
  }

  private openRecording(traceId: string): Requests['recording.open']['result'] {
    this.forget(traceId); // it may have grown since it was last read
    const open = this.recording(traceId);
    return { summary: this.row(open.reader, traceId), gaps: open.reader.summaryNow().gaps, executions: page(this.rows(open, false), undefined) };
  }
  private rows(open: Open, failedOnly: boolean): ExecutionRow[] {
    return open.executions.map((e, i): ExecutionRow => ({
      exec: e.exec, number: i + 1, trigger: e.trigger, label: e.label, failed: e.failed, finished: e.finished,
      ...(e.httpStatus !== undefined && { httpStatus: e.httpStatus }), calls: e.calls, time: duration(e.durationNs),
    })).filter((row) => !failedOnly || row.failed);
  }

  private callRow(x: Execution, call: Call): CallRow {
    let outcome: string;
    let tone: Tone = 'normal';
    switch (call.status) {
      case 'threw': outcome = 'threw an error'; tone = 'bad'; break;
      case 'failed_later': outcome = `failed: ${short(x.errors.find((t) => t.errorId === call.errorId)?.value)}`; tone = 'bad'; break;
      case 'waiting': outcome = 'still waiting when the recording ended'; tone = 'muted'; break;
      case 'unfinished': outcome = 'did not finish'; tone = 'muted'; break;
      default: outcome = `→ ${short(call.result)}`;
    }
    return {
      inv: call.inv, name: call.name, args: cut(call.args.map(([k, v]) => `${k}=${short(v, 30)}`).join(', '), 90), outcome, tone,
      failed: call.failureInside, children: call.steps.filter((s) => s.type === 'call' || s.type === 'operation').length,
      where: place(call.location), ...(call.during !== undefined && { during: call.during }),
      ...(call.step && { role: call.step.role.replace('_', ' ') }),
    };
  }
  private operation(step: Extract<Step, { type: 'operation' }>): { text: string; outcome: string; tone: Tone } {
    const text = cut(clean([step.system, step.operation, ...step.target].join(' ')), 120);
    if (step.outcome === 'no_reply') return { text, outcome: 'no reply before the recording ended', tone: 'muted' };
    if (step.outcome === 'failed') return { text, outcome: `failed: ${short(step.error)}`, tone: 'bad' };
    const took = step.durationNs === undefined ? '' : `, ${duration(step.durationNs)}`;
    return { text, outcome: `${step.detail ?? 'ok'}${took}`, tone: step.warn ? 'bad' : 'normal' };
  }
  private tree(x: Execution, steps: readonly Step[], all: boolean): TreeItem[] {
    const out: TreeItem[] = [];
    for (const item of fold(x, steps, all ? Infinity : undefined)) {
      if ('words' in item) {
        if (/^(call|operation) /.test(item.key)) out.push({ kind: 'more', words: item.words });
      } else if (item.step.type === 'call') out.push({ kind: 'call', call: this.callRow(x, this.call(x, item.step.inv)) });
      else if (item.step.type === 'operation') {
        out.push({ kind: 'operation', ...this.operation(item.step), ...(item.step.during !== undefined && { during: item.step.during }) });
      }
    }
    return out;
  }

  private step(step: Exclude<Step, { type: 'call' }>): StepItem {
    const line = step.type === 'operation' ? undefined : step.location?.line;
    const item = (outcome: string, tone: Tone = 'normal', values?: readonly (readonly [string, Value])[]): StepItem =>
      ({ kind: 'step', seq: step.seq, type: step.type, ...(line !== undefined && { line }), outcome, tone, ...(values && { values }) });
    switch (step.type) {
      case 'branch': return item(`condition → ${step.taken ? 'yes' : 'no'}`);
      case 'case': return item('this case ran');
      case 'loop': return item(`loop ran ${step.iterations} time${step.iterations === 1 ? '' : 's'}`);
      case 'locals': return item(cut(step.values.map(([k, v]) => `${k} = ${short(v)}`).join(', '), 120), 'normal', step.values);
      case 'wait': {
        if (step.outcome === 'pending') return item('waiting, and still waiting when the recording ended', 'muted');
        const after = step.waitedNs === undefined ? '' : ` after ${duration(step.waitedNs)}`;
        if (step.outcome === 'rejected') return item(`waited, and the work failed${after}`, 'bad');
        return item(`waited, got ${short(step.value)}${after}`, 'normal', [['result', step.value ?? NOTHING]]);
      }
      case 'throw': return item(`${step.observedAs === 'first_seen' ? 'error first seen here: ' : step.again ? 'throws again: ' : 'throws '}${short(step.value)}`, 'bad', [['error', step.value]]);
      case 'catch': return item('caught the error');
      case 'operation': {
        const o = this.operation(step);
        return item(`${o.text} → ${o.outcome}`, o.tone, step.error ? [['error', step.error]] : undefined);
      }
    }
  }
  private steps(x: Execution, call: Call, all: boolean): StepItem[] {
    return fold(x, call.steps, all ? Infinity : undefined).map((item): StepItem => {
      if ('words' in item) return { kind: 'more', words: item.words };
      return item.step.type === 'call' ? { kind: 'call', call: this.callRow(x, this.call(x, item.step.inv)) } : this.step(item.step);
    });
  }

  /** One short summary per source line of what was recorded there during this call. */
  private marks(call: Call): LineMark[] {
    interface Line { yes: number; no: number; cases: number; loop?: number; locals: Map<string, { value: Value; times: number }>; waits: Extract<Step, { type: 'wait' }>[]; thrown: Value[]; caught: number }
    const lines = new Map<number, Line>();
    for (const step of call.steps) {
      if (step.type === 'call' || step.type === 'operation' || !step.location) continue;
      let line = lines.get(step.location.line);
      if (!line) lines.set(step.location.line, (line = { yes: 0, no: 0, cases: 0, locals: new Map(), waits: [], thrown: [], caught: 0 }));
      if (step.type === 'branch') { if (step.taken) line.yes++; else line.no++; }
      else if (step.type === 'case') line.cases++;
      else if (step.type === 'loop') line.loop = step.iterations;
      else if (step.type === 'locals') for (const [name, value] of step.values) line.locals.set(name, { value, times: (line.locals.get(name)?.times ?? 0) + 1 });
      else if (step.type === 'wait') line.waits.push(step);
      else if (step.type === 'throw') line.thrown.push(step.value);
      else line.caught++;
    }
    return [...lines].sort((a, b) => a[0] - b[0]).map(([number, line]) => {
      const notes: { text: string; tone: Tone }[] = [];
      const note = (text: string, tone: Tone = 'normal') => notes.push({ text, tone });
      if (line.yes + line.no === 1) note(`→ ${line.yes ? 'yes' : 'no'}`);
      else if (line.yes + line.no) note(`yes ${line.yes}×, no ${line.no}×`);
      if (line.cases) note(line.cases === 1 ? 'this case ran' : `this case ran ${line.cases}×`);
      if (line.loop !== undefined) note(`ran ${line.loop} time${line.loop === 1 ? '' : 's'}`);
      for (const [name, { value, times }] of line.locals) note(`${name} = ${short(value, 40)}${times > 1 ? ` (last of ${times})` : ''}`);
      const [wait] = line.waits;
      if (wait && line.waits.length === 1) {
        const after = wait.waitedNs === undefined ? '' : ` · ${duration(wait.waitedNs)}`;
        if (wait.outcome === 'pending') note('still waiting', 'muted');
        else if (wait.outcome === 'rejected') note(`awaited work failed${after}`, 'bad');
        else note(`awaited ${short(wait.value, 40)}${after}`);
      } else if (wait) {
        const failed = line.waits.filter((w) => w.outcome === 'rejected').length;
        const total = line.waits.reduce((sum, w) => sum + BigInt(w.waitedNs ?? 0), 0n);
        note(`waited ${line.waits.length}×, ${duration(String(total))} in total${failed ? `, ${failed} failed` : ''}`, failed ? 'bad' : 'normal');
      }
      if (line.thrown.length) note(`throws ${short(line.thrown.at(-1), 50)}`, 'bad');
      if (line.caught) note(line.caught === 1 ? 'caught the error' : `caught ${line.caught} errors`);
      return { line: number, notes };
    });
  }

  private resolve(open: Open, displayPath: string): string | undefined {
    // Only program files: a tampered recording must not be able to have other files in the folder shown.
    if (!/\.(c|m)?js$/i.test(displayPath)) return undefined;
    const project = open.reader.project();
    const folders = [...this.options.folders].sort((a, b) => Number(projectId(b) === project) - Number(projectId(a) === project));
    for (const folder of folders) {
      try {
        const root = fs.realpathSync.native(folder);
        const file = fs.realpathSync.native(path.resolve(root, displayPath));
        const inside = path.relative(root, file);
        if (inside && !inside.startsWith('..') && !path.isAbsolute(inside) && fs.statSync(file).isFile()) return file;
      } catch { /* not in this folder */ }
    }
    return undefined;
  }
  private source(open: Open, call: Call): SourceView | undefined {
    const location = call.location;
    if (!location) return undefined;
    const sites: Site[] = [];
    for (const table of open.reader.sourceTables()) if (table.source.displayPath === location.path) sites.push(...table.sites);
    const steps = call.steps.flatMap((s) => (s.type !== 'call' && s.location ? [s.location.line] : []));
    const last = steps.reduce((a, b) => Math.max(a, b), location.line);
    const file = this.resolve(open, location.path);
    if (file && fs.statSync(file).size <= MAX_SOURCE_BYTES) {
      const lines = fs.readFileSync(file, 'utf8').split(/\r\n|[\n\r\u2028\u2029]/);
      // Lines that were masked when recorded cannot be compared.
      const changed = sites.some((s) => s.text !== undefined && !/…|<hidden/.test(s.text) && sourceText(lines[s.line - 1] ?? '', () => false) !== s.text);
      const first = lines.length <= MAX_SOURCE_LINES ? 1 : Math.max(1, location.line - 20);
      return { path: location.path, firstLine: first, lines: lines.slice(first - 1, first - 1 + MAX_SOURCE_LINES), from: 'file', changed, functionLine: location.line };
    }
    const kept = new Map(sites.filter((s) => s.line >= location.line && s.line <= last).map((s) => [s.line, s.text ?? '']));
    const count = Math.min(MAX_SOURCE_LINES, last - location.line + 1);
    return {
      path: location.path, firstLine: location.line, from: 'recorded', changed: false, functionLine: location.line,
      lines: Array.from({ length: count }, (_, i) => kept.get(location.line + i) ?? ''),
    };
  }

  private detail(traceId: string, exec: number, inv: number): CallDetail {
    const x = this.build(traceId, exec);
    const call = this.call(x, inv);
    const up: { inv: number; name: string }[] = [];
    for (let parent = call.parent; parent !== null && up.length < 200; parent = this.call(x, parent).parent) up.push({ inv: parent, name: this.call(x, parent).name });
    const notes: string[] = [];
    if (call.listedForError) notes.push('Listed only because an error passed through it: its inputs and earlier steps were not kept.');
    if (call.during !== undefined) notes.push(`Started while ${call.during} was still running.`);
    if (call.step) notes.push(`Express ran this as ${call.step.role === 'error_handler' ? 'an error handler' : `a ${call.step.role === 'handler' ? 'handler' : 'middleware'} step`} of the request.`);
    else if (call.parent === null) notes.push('None of your functions was running when this started (a library, timer or event called it).');
    const error = x.errors.find((t) => t.errorId === call.errorId)?.value;
    const source = this.source(this.recording(traceId), call);
    return {
      call: this.callRow(x, call), path: up.reverse(), args: call.args,
      ...(call.result && { result: call.result }), ...(error && { error }),
      ...(call.durationNs !== undefined && { time: duration(call.durationNs) }),
      notes, steps: page(this.steps(x, call, false), undefined), marks: this.marks(call), ...(source && { source }),
    };
  }

  private errorView(x: Execution, t: ErrorTrail): ErrorView {
    const row = (p: Place): PlaceRow => ({ ...(p.inv !== undefined && { inv: p.inv }), name: p.name ?? '', where: place(p.location) });
    const { origin } = t;
    const handler = handlerOf(x, t.errorId);
    const words = origin?.kind === 'thrown' ? 'Thrown in' : origin?.kind === 'operation' ? `First seen in ${origin.operation ?? 'a library operation'}, called by`
      : origin?.kind === 'step' ? `Passed to Express as an error by ${origin.operation ?? 'a step'}:` : origin?.kind === 'first_seen' && origin.precision === 'line' ? 'Raised in' : 'First seen in';
    return {
      message: cut(formatValue(t.value), 300), value: t.value, ...(origin && { origin: { ...row(origin), words } }),
      passedThrough: t.passedThrough.filter((p, i, a) => p.inv !== a[i - 1]?.inv).slice(0, 100).map(row),
      caught: t.caught.slice(0, 50).map(row), unhandled: t.unhandled, ...(handler && { handler: this.handlerPlace(x, handler) }),
    };
  }
  private handlerPlace(x: Execution, handler: RequestStep): PlaceRow {
    const call = handler.inv === undefined ? undefined : x.calls.get(handler.inv);
    return { ...(call && { inv: call.inv }), name: call?.name ?? handler.name, where: place(call?.location) };
  }
  private stage(x: Execution, stage: RequestStep): StageRow {
    const error = stage.errorId === undefined ? undefined : x.errors.find((t) => t.errorId === stage.errorId)?.value;
    const outcome = stage.outcome === 'passed_on' ? 'passed the request on' : stage.outcome === 'responded' ? 'sent the response'
      : stage.outcome === 'failed' ? `failed: ${short(error)}` : 'did not finish';
    return {
      name: stage.inv !== undefined ? x.calls.get(stage.inv)!.name : stage.name === '(unnamed)' ? 'unnamed function' : stage.name, role: stage.role.replace('_', ' '), yours: stage.inv !== undefined, ...(stage.inv !== undefined && { inv: stage.inv }),
      outcome, tone: stage.outcome === 'failed' ? 'bad' : stage.outcome === 'running' ? 'muted' : 'normal',
    };
  }
  private timeline(x: Execution): ExecutionView['timeline'] {
    const { rows, cut: shortened } = timeline(x);
    const total = Math.max(1, x.totalNs);
    const bar = (start: number | undefined, length: number | undefined) => {
      if (start === undefined) return {};
      const from = Math.min(1, start / total);
      return { start: from, width: Math.min(1 - from, (length ?? total - start) / total), ...(length === undefined && { open: true }) };
    };
    const timed = (ns: string | undefined) => (ns === undefined ? {} : { time: duration(ns) });
    return {
      total: duration(String(total)), cut: shortened,
      rows: rows.map((row): TimelineRow => {
        if (row.kind === 'more') return { kind: 'more', depth: row.depth, label: row.words, outcome: '', tone: 'muted' };
        if (row.kind === 'operation') {
          const { durationNs: _, ...untimed } = row.step;
          const o = this.operation(untimed as typeof row.step);
          const length = row.step.durationNs === undefined ? undefined : Number(row.step.durationNs);
          return { kind: 'operation', depth: row.depth, label: o.text, outcome: o.outcome, tone: o.tone, ...bar(row.step.startNs, length), ...timed(row.step.durationNs) };
        }
        if (row.kind === 'stage') {
          const s = this.stage(x, row.stage);
          const length = row.stage.durationNs === undefined ? undefined : Number(row.stage.durationNs);
          return { kind: 'stage', depth: row.depth, label: s.name, tag: `${row.stage.framework} ${s.role}`, outcome: s.outcome, tone: s.tone, ...bar(row.stage.startNs, length), ...timed(row.stage.durationNs) };
        }
        const c = this.callRow(x, row.call);
        const length = row.call.durationNs === undefined ? undefined : Number(row.call.durationNs);
        return { kind: 'call', depth: row.depth, label: c.name, ...(c.role !== undefined && { tag: c.role }), outcome: c.outcome, tone: c.tone, inv: c.inv, ...bar(row.call.startNs, length), ...timed(row.call.durationNs) };
      }),
    };
  }
  private execution(traceId: string, exec: number): ExecutionView {
    const row = this.rows(this.recording(traceId), false).find((r) => r.exec === exec);
    if (!row) throw new Error('that run is not in the recording');
    const x = this.build(traceId, exec);
    // The route of the last handler that ran is the one that answered for this address.
    const route = [...x.path].reverse().find((s) => s.route !== undefined)?.route;
    let response: ExecutionView['response'];
    if (x.response) {
      const stage = x.path.find((s) => s.stepId === x.response!.stepId);
      const sender = x.response.inv === undefined ? undefined : this.call(x, x.response.inv);
      const by = sender?.name ?? stage?.name ?? (x.path.length ? 'the framework itself' : '');
      const inv = sender?.inv ?? stage?.inv;
      response = { status: x.response.status, by, ...(inv !== undefined && { inv }) };
    }
    return {
      row, errors: x.errors.slice(0, 50).map((t) => this.errorView(x, t)), issues: x.issues, roots: page(this.tree(x, x.roots, false), undefined),
      stages: x.path.slice(0, 100).map((s) => this.stage(x, s)), ...(route !== undefined && { route }), ...(response && { response }), timeline: this.timeline(x),
    };
  }

  private story(traceId: string, exec: number): StoryView {
    const open = this.recording(traceId);
    const row = this.rows(open, false).find((r) => r.exec === exec);
    if (!row) throw new Error('that run is not in the recording');
    return story({
      x: this.build(traceId, exec), label: row.label, failed: row.failed, finished: row.finished,
      ...(row.httpStatus !== undefined && { status: row.httpStatus }),
      line: (call, at) => {
        const source = this.source(open, call);
        // A changed file could show a line that never ran.
        return source && !source.changed && source.path === at.path ? source.lines[at.line - source.firstLine] || undefined : undefined;
      },
    });
  }

  private search(traceId: string, exec: number, query: string, failedOnly: boolean): { matches: CallRow[]; total: number } {
    const x = this.build(traceId, exec);
    const wanted = query.trim().toLowerCase();
    const matches: CallRow[] = [];
    let total = 0;
    for (const call of x.calls.values()) {
      // "Failures" means where something went wrong, not every caller above it.
      if (failedOnly && !(call.status === 'threw' || call.status === 'failed_later' || call.steps.some((s) => (s.type === 'operation' && s.outcome === 'failed') || s.type === 'catch'))) continue;
      if (wanted && !call.name.toLowerCase().includes(wanted)) continue;
      total++;
      if (matches.length < PAGE) matches.push(this.callRow(x, call));
    }
    return { matches, total };
  }
}

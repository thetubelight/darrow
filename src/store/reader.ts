// Reads recordings from disk. Every line is validated: trace files are untrusted input.
import fs from 'node:fs';
import path from 'node:path';
import { fileNames, reconstruct, siteLookup } from '../analysis/reconstruct';
import type { ExecutionId, InvocationId, Site, SourceFile, StoredEvent } from '../core/events';
import type { CallNode, ExecutionSummary, Page, RecordingSummary, TraceReader, TraceStore } from '../core/interfaces';
import { MAX_LINE_BYTES, parseEvent, parseHeader } from '../core/validate';
import { INDEX, isTraceId, META, SEGMENT, traceRoot } from './layout';

const PAGE = 200;
const page = <T>(all: readonly T[], cursor: string | undefined): Page<T> => {
  const from = Math.max(0, Number(cursor) || 0);
  return { items: all.slice(from, from + PAGE), ...(from + PAGE < all.length && { next: String(from + PAGE) }) };
};

interface Line { text: string; offset: number; bytes: number }
/** Lines of part of a file, without holding the whole file in memory. A line that was too long yields "\0". */
function* lines(file: string, from = 0, length = Infinity): Generator<Line> {
  const fd = fs.openSync(file, 'r');
  try {
    const chunk = Buffer.alloc(Math.min(1 << 20, Math.max(1, length === Infinity ? 1 << 20 : length)));
    let rest: Buffer = Buffer.alloc(0);
    let offset = from; // where `rest` begins in the file
    let position = from;
    let skipping = false;
    for (;;) {
      const wanted = Math.min(chunk.length, from + length - position);
      const read = wanted > 0 ? fs.readSync(fd, chunk, 0, wanted, position) : 0;
      if (read <= 0) break;
      position += read;
      const data = rest.length ? Buffer.concat([rest, chunk.subarray(0, read)]) : chunk.subarray(0, read);
      let start = 0;
      for (let end; (end = data.indexOf(10, start)) >= 0; start = end + 1) {
        const bytes = end + 1 - start;
        if (skipping) { skipping = false; yield { text: '\0', offset: offset + start, bytes }; }
        else if (end > start) yield { text: data.toString('utf8', start, end), offset: offset + start, bytes };
      }
      offset += start;
      rest = Buffer.from(data.subarray(start));
      // The tail of a line that was too long is not a line of its own.
      if (rest.length > MAX_LINE_BYTES) { offset += rest.length; rest = Buffer.alloc(0); skipping = true; }
    }
    if (skipping) yield { text: '\0', offset, bytes: rest.length };
    else if (rest.length) yield { text: rest.toString('utf8'), offset, bytes: rest.length };
  } finally { fs.closeSync(fd); }
}

/** A stretch of one segment holding events of an execution (possibly mixed with others). */
type Range = [segment: number, offset: number, length: number];
/** Stretches closer than this are read as one. */
const MERGE_GAP = 4096;
const INDEX_VERSION = 1;
interface Index {
  version: number;
  sizes: [name: string, bytes: number][];
  damaged: number;
  unknown: number;
  executions: (Omit<Execution, 'first' | 'last'> & { first: string; last: string })[];
}
interface Execution { exec: ExecutionId; trigger: ExecutionSummary['trigger']; label: string; failed: boolean; finished: boolean; calls: number; first: bigint; last: bigint; httpStatus?: number; ranges: Range[] }
export interface ExecutionDetail extends ExecutionSummary { readonly httpStatus?: number }

export class FileTraceReader implements TraceReader {
  private readonly meta: StoredEvent[] = [];
  private readonly found = new Map<ExecutionId, Execution>();
  private readonly segments: string[] = [];
  private damaged = 0;
  private unknown = 0;

  constructor(private readonly dir: string, private readonly traceId: string) {
    for (const { event } of this.file(path.join(dir, META))) this.meta.push(event);
    for (const name of fs.readdirSync(dir).filter((n) => SEGMENT.test(n)).sort()) this.segments.push(path.join(dir, name));
    if (!this.useIndex()) this.scan();
  }

  private sizes(): Index['sizes'] {
    return this.segments.map((file) => [path.basename(file), fs.statSync(file).size]);
  }
  /** Uses the saved index if it still describes these exact segments. */
  private useIndex(): boolean {
    try {
      const index = JSON.parse(fs.readFileSync(path.join(this.dir, INDEX), 'utf8')) as Index;
      if (index.version !== INDEX_VERSION || JSON.stringify(index.sizes) !== JSON.stringify(this.sizes())) return false;
      const found = index.executions.map((e) => {
        const ok = Number.isSafeInteger(e.exec) && typeof e.label === 'string' && Number.isSafeInteger(e.calls) &&
          e.ranges.every(([segment, offset, length]) => Number.isSafeInteger(offset) && offset >= 0 && Number.isSafeInteger(length) && length >= 0 && this.segments[segment] !== undefined);
        if (!ok) throw new Error('index does not fit');
        return [e.exec, { ...e, first: BigInt(e.first), last: BigInt(e.last) }] as const;
      });
      for (const [exec, execution] of found) this.found.set(exec, execution);
      this.damaged += Number(index.damaged) || 0;
      this.unknown += Number(index.unknown) || 0;
      return true;
    } catch { return false; }
  }
  private scan(): void {
    const before = { damaged: this.damaged, unknown: this.unknown };
    this.segments.forEach((file, segment) => {
      for (const { event, offset, bytes } of this.file(file)) this.add(event, segment, offset, bytes);
    });
    // A run still being written would give an index that is wrong a moment later.
    if (!this.meta.some((e) => e.kind === 'run.end')) return;
    const index: Index = {
      version: INDEX_VERSION, sizes: this.sizes(), damaged: this.damaged - before.damaged, unknown: this.unknown - before.unknown,
      executions: [...this.found.values()].map((e) => ({ ...e, first: String(e.first), last: String(e.last) })),
    };
    // Only a shortcut: if it cannot be saved, the next view reads the segments again.
    try { fs.writeFileSync(path.join(this.dir, INDEX), JSON.stringify(index), { mode: 0o600 }); } catch { /* see above */ }
  }

  private *file(file: string, only?: string, from = 0, length = Infinity): Generator<{ event: StoredEvent; offset: number; bytes: number }> {
    let header = from === 0;
    for (const { text, offset, bytes } of lines(file, from, length)) {
      if (header) {
        header = false;
        const parsed = parseHeader(text);
        if (!parsed.ok) throw new Error(parsed.reason);
        continue;
      }
      // Cheap test first, so that reading one execution does not parse all the others.
      if (only !== undefined && !text.includes(only)) continue;
      const parsed = parseEvent(text);
      if (parsed.ok) yield { event: parsed.value, offset, bytes };
      else if (parsed.reason === 'unknown event kind') this.unknown++;
      else this.damaged++;
    }
  }
  private add(event: StoredEvent, segment: number, offset: number, bytes: number): void {
    if (event.exec === 0) return;
    let execution = this.found.get(event.exec);
    const t = BigInt(event.t);
    if (!execution) this.found.set(event.exec, (execution = { exec: event.exec, trigger: 'callback', label: '(unknown)', failed: false, finished: false, calls: 0, first: t, last: t, ranges: [] }));
    execution.last = t;
    const range = execution.ranges[execution.ranges.length - 1];
    if (range && range[0] === segment && offset - (range[1] + range[2]) <= MERGE_GAP) range[2] = offset + bytes - range[1];
    else execution.ranges.push([segment, offset, bytes]);
    if (event.kind === 'execution.start') { execution.trigger = event.data.trigger; execution.label = event.data.label; }
    else if (event.kind === 'execution.end') {
      execution.finished = true;
      execution.failed ||= event.data.failed;
      if (event.data.httpStatus !== undefined) execution.httpStatus = event.data.httpStatus;
    } else if (event.kind === 'function.enter') execution.calls++;
    else if (event.kind === 'exception.unhandled') execution.failed = true;
  }

  /** Process-level events: sources and diagnostics. */
  information(): readonly StoredEvent[] { return this.meta; }

  /** The digest of the folder that was recorded; older recordings have none. */
  project(): string | undefined {
    const start = this.meta.find((e) => e.kind === 'run.start');
    return start?.kind === 'run.start' ? start.data.projectId : undefined;
  }

  unusedHideNames(): readonly string[] {
    const rules = this.meta.find((e) => e.kind === 'diagnostic.privacy_rules');
    return rules?.kind === 'diagnostic.privacy_rules' ? rules.data.unused : [];
  }

  private gaps(state: string): string[] {
    const out: string[] = [];
    if (state !== 'completed') out.push('The run was stopped or crashed before Darrow could finish (or is still running), so the last moments may be missing.');
    const dropped = { evicted_execution: 0, values_omitted: 0, calls_summarised: 0 };
    const paths = new Map<number, string>();
    for (const e of this.meta) if (e.kind === 'run.source') paths.set(e.data.source.sourceId, e.data.source.displayPath);
    const seen = new Set<string>();
    for (const e of this.meta) {
      if (e.kind === 'diagnostic.event_dropped') dropped[e.data.reason] += e.data.count;
      else if (e.kind === 'diagnostic.unsupported_construct') {
        out.push(`${paths.get(e.data.sourceId) ?? 'a file'}${e.data.line === null ? '' : `:${e.data.line}`} is not recorded: ${e.data.reason}.`);
      } else if (e.kind === 'diagnostic.instrumentation_gap' && !seen.has(e.data.reason)) {
        seen.add(e.data.reason);
        out.push(`Partly missing: ${e.data.reason}.`);
      } else if (e.kind === 'diagnostic.adapter_unavailable') out.push(`${e.data.reason}.`);
      else if (e.kind === 'diagnostic.recorder_error') out.push(`Darrow had a problem while recording: ${e.data.message}.`);
    }
    if (!this.found.size) {
      // A file left out altogether is named above, with its reason.
      const leftOut = new Set(this.meta.flatMap((e) => (e.kind === 'diagnostic.unsupported_construct' && e.data.line === null ? [e.data.sourceId] : [])));
      const loaded = [...new Set(this.meta.flatMap((e) => (e.kind === 'run.source' && !leftOut.has(e.data.source.sourceId) ? [e.data.source.displayPath] : [])))];
      out.push(loaded.length
        ? `Darrow was watching ${loaded.slice(0, 5).join(', ')}${loaded.length > 5 ? ` and ${loaded.length - 5} more` : ''}, but no function there was called. If your program starts from another file, record that one.`
        : 'None of your JavaScript files were loaded in a form Darrow can record.');
    }
    if (dropped.evicted_execution) out.push(`${dropped.evicted_execution} finished execution(s) were removed to stay under the size limit (successful ones first).`);
    if (dropped.values_omitted) out.push(`${dropped.values_omitted} value(s) were not kept because an execution grew very large.`);
    if (dropped.calls_summarised) out.push(`${dropped.calls_summarised} repeated call(s) were not listed because an execution grew very large. Calls with errors are still shown.`);
    if (this.unknown) out.push(`${this.unknown} item(s) were written by a newer Darrow and are not shown.`);
    if (this.damaged) out.push(`${this.damaged} damaged line(s) in the recording were skipped.`);
    return out;
  }

  summaryNow(): RecordingSummary {
    let start: Extract<StoredEvent, { kind: 'run.start' }> | undefined;
    let state: RecordingSummary['state'] = 'partial';
    for (const e of this.meta) {
      if (e.kind === 'run.start') start = e;
      else if (e.kind === 'run.end') state = e.data.status;
    }
    const all = [...this.found.values()];
    return {
      traceId: this.traceId, state,
      startedAtMs: start?.data.wallTimeMs ?? 0, entry: start?.data.entry ?? '(unknown)', nodeVersion: start?.data.nodeVersion ?? '', profile: start?.data.profile ?? '',
      executions: all.length, failedExecutions: all.filter((e) => e.failed).length, gaps: this.gaps(state),
    };
  }
  executionsNow(): ExecutionDetail[] {
    return [...this.found.values()].sort((a, b) => a.exec - b.exec).map((e) => ({
      exec: e.exec, trigger: e.trigger, label: e.label, failed: e.failed, finished: e.finished, calls: e.calls, durationNs: String(e.last - e.first),
      ...(e.httpStatus !== undefined && { httpStatus: e.httpStatus }),
    }));
  }
  /** Every event of one execution, in order. */
  executionEvents(exec: ExecutionId): StoredEvent[] {
    const out: StoredEvent[] = [];
    const { damaged, unknown } = this;
    for (const [segment, offset, length] of this.found.get(exec)?.ranges ?? []) {
      for (const { event } of this.file(this.segments[segment]!, `"exec":${exec},`, offset, length)) if (event.exec === exec) out.push(event);
    }
    this.damaged = damaged; // already counted while indexing
    this.unknown = unknown;
    return out;
  }
  sourceTables(): { source: SourceFile; sites: Site[] }[] {
    const tables = new Map<number, { source: SourceFile; sites: Site[] }>();
    for (const e of this.meta) {
      if (e.kind !== 'run.source') continue;
      let table = tables.get(e.data.source.sourceId);
      if (!table) tables.set(e.data.source.sourceId, (table = { source: e.data.source, sites: [] }));
      table.sites.push(...e.data.sites);
    }
    return [...tables.values()];
  }

  async summary(): Promise<RecordingSummary> { return this.summaryNow(); }
  async sources(): Promise<readonly { source: SourceFile; sites: readonly Site[] }[]> { return this.sourceTables(); }
  async executions(cursor?: string): Promise<Page<ExecutionSummary>> { return page(this.executionsNow(), cursor); }
  async calls(exec: ExecutionId, parent: InvocationId | null, cursor?: string): Promise<Page<CallNode>> {
    const lookup = siteLookup(this.sourceTables());
    const events = this.executionEvents(exec);
    const siteOf = new Map(events.flatMap((e) => (e.kind === 'function.enter' ? [[e.inv, e.site ?? -1] as const] : [])));
    const { calls } = reconstruct(exec, events, lookup, fileNames(this.sourceTables()));
    const children = [...calls.values()].filter((c) => c.parent === parent).sort((a, b) => a.inv - b.inv);
    return page(children.map((c): CallNode => ({
      inv: c.inv, name: c.name, siteId: siteOf.get(c.inv)!, isAsync: c.isAsync,
      outcome: c.status === 'returned' ? 'return' : c.status === 'threw' || c.status === 'failed_later' ? 'throw' : 'incomplete',
      childCount: c.steps.filter((s) => s.type === 'call').length,
    })), cursor);
  }
  async events(exec: ExecutionId, inv: InvocationId, cursor?: string): Promise<Page<StoredEvent>> {
    return page(this.executionEvents(exec).filter((e) => 'inv' in e && e.inv === inv), cursor);
  }
  async close(): Promise<void> {}
}

export class FileTraceStore implements TraceStore {
  constructor(readonly root: string = traceRoot()) {}
  /** Recording ids, newest first (an id starts with the time the run began). */
  ids(): string[] {
    let names: fs.Dirent[];
    try { names = fs.readdirSync(this.root, { withFileTypes: true }); } catch { return []; }
    return names.filter((n) => n.isDirectory() && isTraceId(n.name) && fs.existsSync(path.join(this.root, n.name, META))).map((n) => n.name).sort().reverse();
  }
  read(traceId: string): FileTraceReader {
    if (!isTraceId(traceId) || !this.ids().includes(traceId)) throw new Error(`there is no recording called "${traceId}"`);
    return new FileTraceReader(path.join(this.root, traceId), traceId);
  }
  async list(): Promise<readonly RecordingSummary[]> {
    return this.ids().flatMap((id) => { try { return [this.read(id).summaryNow()]; } catch { return []; } });
  }
  async open(traceId: string): Promise<TraceReader> { return this.read(traceId); }
  /** Removes only files Darrow writes, so nothing else can be lost. */
  remove(traceId: string): void {
    if (!isTraceId(traceId) || !this.ids().includes(traceId)) throw new Error(`there is no recording called "${traceId}"`);
    const dir = path.join(this.root, traceId);
    for (const name of fs.readdirSync(dir)) {
      if (name === META || name === INDEX || SEGMENT.test(name) || (name.endsWith('.tmp') && SEGMENT.test(name.slice(0, -4)))) fs.unlinkSync(path.join(dir, name));
    }
    try { fs.rmdirSync(dir); } catch { throw new Error(`recording removed, but other files are in ${dir}, so the folder was kept`); }
  }
  async delete(traceId: string): Promise<void> { this.remove(traceId); }
}

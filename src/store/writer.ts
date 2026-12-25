// Append-only segment files with the retention rule of ADR 0011. Runs inside the recorded program.
import fs from 'node:fs';
import path from 'node:path';
import { SCHEMA_VERSION, type ExecutionId, type StoredEvent } from '../core/events';
import { planRetention, type Budget, type DetailLevel, type ExecutionUsage } from '../core/retention';
import { META, segmentName } from './layout';

interface Usage { exec: ExecutionId; bytes: number; finished: boolean; failed: boolean }
interface Segment { file: string; bytes: number; executions: Set<ExecutionId> }
const EXEC = /"exec":(\d+)/;

export class TraceWriter {
  private readonly usage = new Map<ExecutionId, Usage>();
  private readonly segments: Segment[] = [];
  private readonly evicted = new Set<ExecutionId>();
  private metaBuffer: string[] = [];
  private buffer: string[] = [];
  private segmentNumber = 0;
  private total = 0;
  private broken = false;
  private flushing = false;
  private readonly segmentBytes: number;

  constructor(
    private readonly dir: string,
    private readonly traceId: string,
    private readonly budget: Budget,
    /** Told when a running execution must record less. */
    private readonly onDegrade: (exec: ExecutionId, level: DetailLevel) => void,
    private readonly onEvicted: (executions: readonly ExecutionId[]) => void,
  ) {
    this.segmentBytes = Math.max(4096, Math.min(8 * 1024 * 1024, Math.floor(budget.maxBytes / 10)));
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, META), this.header(0), { mode: 0o600 });
    this.newSegment();
  }
  private header(segment: number): string {
    return JSON.stringify({ darrowTrace: true, schemaVersion: SCHEMA_VERSION, traceId: this.traceId, segment }) + '\n';
  }
  private newSegment(): void {
    this.segmentNumber++;
    const file = path.join(this.dir, segmentName(this.segmentNumber));
    fs.writeFileSync(file, this.header(this.segmentNumber), { mode: 0o600 });
    this.segments.push({ file, bytes: 0, executions: new Set() });
  }

  /** Events that must survive retention: run information, sources, diagnostics. */
  appendMeta(event: StoredEvent): void {
    this.metaBuffer.push(JSON.stringify(event) + '\n');
    if (this.metaBuffer.length >= 100) this.flush();
  }
  append(event: StoredEvent): void {
    // A removed execution stays removed: recording its tail would be the half analysis we promise to avoid.
    if (this.evicted.has(event.exec)) return;
    // Assembled by hand because this runs for every event; only `data` needs general serialisation.
    const { inv, site } = event as { inv?: number; site?: number };
    const line = `{"seq":${event.seq},"t":"${event.t}","exec":${event.exec},"kind":"${event.kind}"${inv === undefined ? '' : `,"inv":${inv}`}${site === undefined ? '' : `,"site":${site}`},"data":${JSON.stringify(event.data)}}\n`;
    let usage = this.usage.get(event.exec);
    if (!usage) this.usage.set(event.exec, (usage = { exec: event.exec, bytes: 0, finished: false, failed: false }));
    const bytes = Buffer.byteLength(line);
    usage.bytes += bytes;
    this.total += bytes;
    const segment = this.segments[this.segments.length - 1]!;
    segment.bytes += bytes;
    segment.executions.add(event.exec);
    this.buffer.push(line);
    if (this.buffer.length >= 500 || segment.bytes >= this.segmentBytes) this.flush();
  }
  mark(exec: ExecutionId, finished: boolean, failed: boolean): void {
    const usage = this.usage.get(exec);
    if (usage) { usage.finished = finished; usage.failed ||= failed; }
  }

  flush(): void {
    if (this.broken) { this.buffer = []; this.metaBuffer = []; return; }
    // Retention reports what it removed, which can lead straight back here.
    if (this.flushing) return;
    this.flushing = true;
    try {
      if (this.metaBuffer.length) { fs.appendFileSync(path.join(this.dir, META), this.metaBuffer.join('')); this.metaBuffer = []; }
      if (this.buffer.length) {
        const segment = this.segments[this.segments.length - 1]!;
        fs.appendFileSync(segment.file, this.buffer.join(''));
        this.buffer = [];
        if (segment.bytes >= this.segmentBytes) this.newSegment();
      }
      if (this.total > this.budget.maxBytes) this.retain();
      if (this.metaBuffer.length) { fs.appendFileSync(path.join(this.dir, META), this.metaBuffer.join('')); this.metaBuffer = []; }
    } catch (error) {
      // Say so once; recording must not take the application down with it.
      this.broken = true;
      process.stderr.write(`darrow: cannot write the recording any more (${(error as Error).message})\n`);
    } finally { this.flushing = false; }
  }
  private retain(): void {
    const plan = planRetention([...this.usage.values()] satisfies ExecutionUsage[], this.budget);
    for (const [exec, level] of plan.degrade) this.onDegrade(exec, level);
    if (!plan.evict.length) return;
    const gone = new Set(plan.evict);
    for (const exec of gone) {
      this.total -= this.usage.get(exec)!.bytes;
      this.usage.delete(exec);
      this.evicted.add(exec);
    }
    for (let i = this.segments.length - 1; i >= 0; i--) {
      const segment = this.segments[i]!;
      if (![...segment.executions].some((e) => gone.has(e))) continue;
      for (const exec of gone) segment.executions.delete(exec);
      const current = i === this.segments.length - 1;
      if (segment.executions.size === 0 && !current) { fs.unlinkSync(segment.file); this.segments.splice(i, 1); continue; }
      const kept = fs.readFileSync(segment.file, 'utf8').split('\n')
        .filter((line) => line !== '' && !gone.has(Number(EXEC.exec(line)?.[1])));
      const text = kept.join('\n') + '\n';
      const temporary = segment.file + '.tmp';
      fs.writeFileSync(temporary, text, { mode: 0o600 });
      // Windows refuses to replace a file another program has open; overwrite in place then.
      try { fs.renameSync(temporary, segment.file); } catch { fs.writeFileSync(segment.file, text); fs.rmSync(temporary, { force: true }); }
      segment.bytes = Buffer.byteLength(text);
    }
    this.onEvicted(plan.evict);
  }
}

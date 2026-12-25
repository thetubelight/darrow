// Plain-text views of a recording. The arranging is done by ../analysis; this file only words it.
import type { Call, ErrorTrail, Execution, Location, Place, Step } from '../analysis/model';
import { fileNames, reconstruct, siteLookup } from '../analysis/reconstruct';
import { fold, REPEAT_LIMIT } from '../analysis/fold';
import type { RecordingSummary } from '../core/interfaces';
import { clean, cut, duration, formatValue } from '../core/format';
import type { Value } from '../core/values';
import type { ExecutionDetail, FileTraceReader } from '../store/reader';

export interface Style { readonly red: (s: string) => string; readonly dim: (s: string) => string; readonly bold: (s: string) => string }
export const style = (colour: boolean): Style => {
  const paint = (code: number) => (s: string) => (colour ? `\x1b[${code}m${s}\x1b[0m` : s);
  return { red: paint(31), dim: paint(2), bold: paint(1) };
};

const result = (e: ExecutionDetail): string => {
  const status = e.httpStatus === undefined ? '' : `${e.httpStatus} `;
  return e.failed ? `${status}FAILED` : e.finished ? `${status}ok` : 'did not finish';
};
const label = (e: ExecutionDetail): string => clean(e.trigger === 'main' ? `${e.label} (main run)` : e.trigger === 'callback' ? `${e.label} (timer or event)` : e.label);
const stateWords: Record<string, string> = { completed: 'complete', partial: 'incomplete (stopped or crashed)', failed: 'failed to record' };

export const heading = (s: RecordingSummary, st: Style): string =>
  `${st.bold(clean(s.entry))}  recording ${s.traceId}\n${st.dim(`${new Date(s.startedAtMs).toLocaleString()} · Node ${clean(s.nodeVersion)} · ${stateWords[s.state] ?? s.state}`)}`;

export const gaps = (s: RecordingSummary): string[] => (s.gaps.length ? ['', 'Not in this recording:', ...s.gaps.map((g) => `  - ${clean(g)}`)] : []);

export function executionTable(executions: readonly ExecutionDetail[], st: Style, all: boolean): string[] {
  const rows = executions.map((e, i) => ({ n: String(i + 1), what: cut(label(e), 56), result: result(e), calls: String(e.calls), time: duration(e.durationNs), failed: e.failed }));
  // A long list shows every failure and the most recent successes.
  let shown = rows;
  if (!all && rows.length > 40) {
    const successes = rows.filter((r) => !r.failed).slice(-20);
    shown = rows.filter((r) => r.failed || successes.includes(r));
  }
  const width = (key: 'n' | 'what' | 'result' | 'calls' | 'time', title: string) => Math.max(title.length, ...shown.map((r) => r[key].length));
  const w = { n: width('n', '#'), what: width('what', 'What ran'), result: width('result', 'Result'), calls: width('calls', 'Calls'), time: width('time', 'Time') };
  const line = (r: { n: string; what: string; result: string; calls: string; time: string }) =>
    `${r.n.padStart(w.n)}  ${r.what.padEnd(w.what)}  ${r.result.padEnd(w.result)}  ${r.calls.padStart(w.calls)}  ${r.time.padStart(w.time)}`;
  const out = [st.dim(line({ n: '#', what: 'What ran', result: 'Result', calls: 'Calls', time: 'Time' }))];
  for (const r of shown) out.push(r.failed ? st.red(line(r)) : line(r));
  if (shown.length < rows.length) out.push(st.dim(`(${rows.length - shown.length} earlier successful ones not listed; add --all to see them)`));
  return out;
}

const LINE_LIMIT = 400;

const where = (location: Location | undefined): string => (location ? `  ${clean(location.path)}:${location.line}` : '');
const sourceLine = (location: Location | undefined): string => (location ? `${String(location.line).padStart(4)}| ${cut(clean(location.text ?? ''), 70)}` : '   ?|');
const functionName = (name: string | undefined): string => clean(name ?? '(unknown)');

/** The stages a request went through, in one line each. */
function requestPath(x: Execution, st: Style): string[] {
  if (!x.path.length) return [];
  const out = ['', st.bold('Path of the request')];
  for (const [i, stage] of x.path.entries()) {
    if (i >= 60) { out.push(st.dim(`  … ${x.path.length - i} more`)); break; }
    const error = stage.errorId === undefined ? undefined : x.errors.find((t) => t.errorId === stage.errorId)?.value;
    const outcome = stage.outcome === 'passed_on' ? 'passed on' : stage.outcome === 'responded' ? 'sent the response'
      : stage.outcome === 'failed' ? st.red(`failed: ${cut(formatValue(error ?? { status: 'not_observed' }), 70)}`) : 'did not finish';
    out.push(`  ${i + 1}. ${clean(stage.name)} ${st.dim(`(${stage.inv === undefined ? 'library ' : ''}${stage.role.replace('_', ' ')})`)} → ${outcome}`);
  }
  if (x.response) out.push(`  ${x.response.status >= 400 ? st.red(`response ${x.response.status}`) : `response ${x.response.status}`}`);
  return out;
}

/** Every error of an execution: where it was first seen, what it passed through and where it was caught. */
function errorReport(errors: readonly ErrorTrail[], failed: boolean, status: number | undefined, st: Style): string[] {
  if (!errors.length) {
    return failed ? ['', st.bold('What went wrong'), `  No error was seen in your code${status === undefined ? '' : `; the response status was ${status}`}.`] : [];
  }
  const describe = (p: Place): string => {
    const name = p.inv === undefined ? '' : functionName(p.name);
    const code = p.precision === 'line' && p.location?.text ? `\n${' '.repeat(18)}${st.dim(clean(p.location.text))}` : '';
    return `${name}${where(p.location)}${code}`;
  };
  const out = ['', st.bold(failed ? 'What went wrong' : 'Errors that happened along the way')];
  for (const t of errors) {
    out.push(st.red(`  ${cut(formatValue(t.value), 200)}`));
    const { origin } = t;
    if (origin?.kind === 'operation') {
      const called = origin.inv === undefined ? '' : `, called by ${functionName(origin.name)}`;
      out.push(`    first seen in ${clean(origin.operation ?? 'a library operation')}${called}${where(origin.location)}`);
    } else if (origin?.kind === 'step') out.push(`    passed to next() by ${clean(origin.operation ?? 'a framework step')}${where(origin.location)}`);
    else if (origin) out.push(`    ${origin.kind === 'thrown' ? 'thrown in     ' : 'first seen in '}${describe(origin)}`);
    else out.push(st.dim('    not seen inside any of your functions (top-level code is not recorded)'));
    const path = t.passedThrough.map((p) => functionName(p.name)).filter((n, i, a) => n !== a[i - 1]);
    if (path.length > 1) out.push(`    passed up     ${path.join(' → ')}`);
    for (const c of t.caught) out.push(`    caught in     ${describe(c)}`);
    if (t.unhandled) out.push(st.red('    not caught: this stopped the program'));
    else if (!t.caught.length) out.push(st.dim('    no catch block in your code is linked to it'));
  }
  return out;
}

function callLines(execution: Execution, st: Style, all: boolean): string[] {
  const out: string[] = [];
  let hidden = 0;
  const value = (v: Value, width = 90) => (all ? formatValue(v) : cut(formatValue(v), width));
  const push = (text: string) => { if (all || out.length < LINE_LIMIT) out.push(text); else hidden++; };
  const meanwhile = (during: string | undefined) => (during === undefined ? '' : st.dim(`  (started while ${clean(during)} was still running)`));
  const nothing: Value = { status: 'not_observed' };

  const describe = (step: Exclude<Step, { type: 'call' }>): string => {
    const source = sourceLine(step.location);
    switch (step.type) {
      case 'branch': return `${source}  → ${step.taken ? 'yes' : 'no'}`;
      case 'case': return `${source}  → this case ran`;
      case 'loop': return `${source}  → ran ${step.iterations} time${step.iterations === 1 ? '' : 's'}`;
      case 'locals': return `${source}  → ${step.values.map(([k, v]) => `${clean(k)} = ${value(v, 60)}`).join(', ')}`;
      case 'wait': {
        if (step.outcome === 'pending') return `${source}  → ${st.dim('still waiting when the recording ended')}`;
        const after = step.waitedNs === undefined ? '' : st.dim(`  after ${duration(step.waitedNs)}`);
        return step.outcome === 'rejected' ? `${source}  → ${st.red('the awaited work failed')}${after}` : `${source}  → got ${value(step.value ?? nothing, 70)}${after}`;
      }
      case 'throw':
        if (step.observedAs !== 'throw_statement') return `      ${st.red(`error first seen here: ${value(step.value)}`)}`;
        return `${source}  → ${st.red(`throws ${step.again ? 'again: ' : ''}${value(step.value)}`)}`;
      case 'catch': return `${source}  → caught the error`;
      case 'operation': {
        const what = clean([step.system, step.operation, ...step.target].join(' '));
        const outcome = step.outcome === 'no_reply' ? st.dim('no reply before the recording ended')
          : step.outcome === 'failed' ? st.red(`failed: ${value(step.error ?? nothing)}`)
            : `${step.warn ? st.red(clean(step.detail ?? 'ok')) : clean(step.detail ?? 'ok')}, ${duration(step.durationNs ?? null)}`;
        return `   ↳  ${all ? what : cut(what, 90)}  → ${outcome}${meanwhile(step.during)}`;
      }
    }
  };
  const header = (call: Call, depth: number): void => {
    const args = call.args.map(([k, v]) => `${clean(k)}=${value(v, 50)}`).join(', ');
    let end: string;
    switch (call.status) {
      case 'waiting': end = st.dim('still waiting when the recording ended'); break;
      case 'unfinished': end = st.dim('did not finish'); break;
      case 'threw': end = st.red('✗ threw'); break;
      case 'failed_later': {
        const error = execution.errors.find((t) => t.errorId === call.errorId)?.value;
        end = st.red(`✗ later failed: ${value(error ?? nothing)}`);
        break;
      }
      default: end = `→ ${value(call.result ?? nothing)}`;
    }
    const late = call.listedForError ? st.dim('  (listed because of an error)') : '';
    push(`${'  '.repeat(depth)}${st.bold(functionName(call.name))}(${args}) ${end}${st.dim(where(call.location))}${late}${meanwhile(call.during)}`);
  };

  // An explicit stack: a deeply recursive program must not overflow the viewer.
  type Line = { text: string } | { call: Call; depth: number };
  const line = (step: Step, depth: number, indent: string): Line =>
    step.type === 'call' ? { call: execution.calls.get(step.inv)!, depth } : { text: indent + describe(step) };
  const stack: Line[] = execution.roots.map((step) => line(step, 0, '')).reverse();
  while (stack.length) {
    const next = stack.pop()!;
    if ('text' in next) { push(next.text); continue; }
    const { call, depth } = next;
    header(call, Math.min(depth, 40));
    const inner: Line[] = [];
    const indent = '  '.repeat(Math.min(depth, 40) + 1);
    for (const item of fold(execution, call.steps, all ? Infinity : REPEAT_LIMIT)) {
      if ('words' in item) inner.push({ text: st.dim(`${indent}… ${clean(item.words)}`) });
      else inner.push(line(item.step, depth + 1, indent));
    }
    for (let i = inner.length - 1; i >= 0; i--) stack.push(inner[i]!);
  }
  if (hidden) out.push(st.dim(`… ${hidden} more lines. Add --all to see everything.`));
  return out;
}

export function executionDetail(reader: FileTraceReader, execution: ExecutionDetail, number: number, st: Style, all: boolean): string[] {
  const picture = reconstruct(execution.exec, reader.executionEvents(execution.exec), siteLookup(reader.sourceTables()), fileNames(reader.sourceTables()));
  const head = `${st.bold(`#${number}  ${label(execution)}`)}  ${execution.failed ? st.red(result(execution)) : result(execution)}  ${st.dim(duration(execution.durationNs))}`;
  return [
    head,
    ...errorReport(picture.errors, execution.failed, execution.httpStatus, st),
    ...requestPath(picture, st),
    '', st.bold('What ran, in order'),
    ...(picture.roots.length ? callLines(picture, st, all) : ['  None of your functions ran.']),
    ...(picture.issues.length ? ['', 'About this item:', ...picture.issues.map((issue) => `  - ${clean(issue)}`)] : []),
  ];
}

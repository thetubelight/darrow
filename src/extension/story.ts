// Retells one run in plain words. Every sentence restates something recorded; none says why it happened.
import type { StoryStep, StoryView } from '../core/bridge';
import { formatValue } from '../core/format';
import type { Call, ErrorTrail, Execution, Location, Step } from '../analysis/model';

export interface StoryInput {
  readonly x: Execution;
  readonly label: string;
  readonly status?: number;
  readonly failed: boolean;
  readonly finished: boolean;
  /** The text of a source line, if it is known. */
  line(call: Call, location: Location): string | undefined;
}
type Operation = Extract<Step, { type: 'operation' }>;

const MAX_STEPS = 14;
const clip = (text: string, max = 160) => (text.length > max ? `${text.slice(0, max - 1)}…` : text).replace(/\s+/g, ' ');
const show = (value: Parameters<typeof formatValue>[0] | undefined, max = 80) => (value ? clip(formatValue(value), max) : 'not recorded');
const list = (names: readonly string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
const ms = (ns: string | undefined) => (ns === undefined ? undefined : `${(Number(ns) / 1e6).toFixed(1)} ms`);
const where = (l: Location) => `${l.path}:${l.line}`;

const STATUS: Record<number, string> = {
  400: 'the request was not accepted as sent', 401: 'the caller was not accepted as signed in', 402: 'payment was not accepted',
  403: 'the caller is not allowed to do this', 404: 'what was asked for was not found', 409: 'it conflicts with what already exists',
  422: 'the data sent could not be used', 429: 'too many requests were made', 500: 'something went wrong inside the program',
  502: 'another service gave a bad answer', 503: 'the service was not available',
};

/** A few very common JavaScript errors in everyday words; anything else is quoted as it is. */
export function explainError(message: string): string {
  let m = /Cannot (read|set) propert(?:y|ies) of (null|undefined) \((?:reading|setting) '(.+?)'\)/.exec(message);
  if (m) return `The code tried to ${m[1]} “${m[3]}” on something that was ${m[2]}, meaning there was no value there.`;
  m = /^(?:TypeError: )?(.+?) is not a function/.exec(message);
  if (m) return `The code tried to run “${m[1]}” as a function, but it was not one.`;
  m = /^(?:ReferenceError: )?(.+?) is not defined/.exec(message);
  if (m) return `The code used the name “${m[1]}”, which did not exist at that point.`;
  return `The program raised this error: ${clip(message)}`;
}

/** One library operation in everyday words; its recorded name is kept with the details. */
function describe(step: Operation): { title: string; text: string } {
  const [subject = '', ...by] = step.target;
  const matching = by.join(' ').replace(/^by /, '');
  const failed = step.outcome === 'failed' ? ` It failed: ${show(step.error)}.` : step.outcome === 'no_reply' ? ' No reply had arrived when the recording ended.' : '';
  const result = failed || (step.detail ? ` Result: ${step.detail}.` : ' It completed.');
  switch (step.system) {
    case 'mongodb': {
      if (!/^(find|count|exists|distinct|aggregate)/i.test(step.operation)) return { title: 'The database was used', text: `It ran “${step.operation}” on ${subject || 'the database'}.${result}` };
      const what = `It searched the database${subject ? ` for ${subject}` : ''}${matching ? `, matching on ${matching}` : ''}.`;
      if (!failed && step.detail === 'nothing found') return { title: 'A search found nothing', text: `${what} There was no match.` };
      return { title: 'The database was searched', text: `${what}${result}` };
    }
    case 'redis': return { title: step.detail === 'nothing stored' ? 'A search found nothing' : 'Stored data was used', text: `It ran “${step.operation}” on the data store.${result}` };
    case 'validation': return { title: 'Incoming data was checked', text: failed ? failed.trim() : step.warn ? `The data did not pass the check: ${step.detail}.` : 'The data passed the check.' };
    case 'jwt': return { title: 'A sign-in token was handled', text: `It ran “${step.operation}” on the token.${result}` };
    case 'bcrypt': return { title: 'A password was handled', text: `It ran “${step.operation}” on the password.${result}` };
    case 'http': return { title: 'Another service was called', text: `It sent ${step.operation} ${step.target.join(' ')}.${result}` };
    case 'cloudinary': return { title: 'A file service was called', text: `It ran “${step.operation}”.${result}` };
    default: return { title: 'A library did some work', text: `It ran “${step.operation}”.${result}` };
  }
}

function operationStep(step: Operation, inv: number): StoryStep {
  const { title, text } = describe(step);
  const bad = step.outcome === 'failed' || step.warn === true || step.detail === 'nothing found';
  const took = ms(step.durationNs);
  const facts: [string, string][] = [['Recorded as', clip([step.system, step.operation, ...step.target].join(' '))]];
  return { title, text, tone: bad ? 'bad' : 'normal', inv, facts: took ? [...facts, ['Took', took]] : facts };
}

/** The framework error handler that received an error after the step it came from failed. */
export function handlerOf(x: Execution, errorId: ErrorTrail['errorId']) {
  const at = x.path.findIndex((s) => s.outcome === 'failed' && s.errorId === errorId);
  return at < 0 ? undefined : x.path.slice(at + 1).find((s) => s.role === 'error_handler');
}

/** The error that best accounts for how the run ended. */
function mainError(x: Execution): ErrorTrail | undefined {
  const failedStage = x.path.find((s) => s.outcome === 'failed')?.errorId;
  return x.errors.find((e) => e.errorId === failedStage) ?? x.errors.find((e) => e.unhandled) ?? x.errors.at(-1);
}

/** The functions from the outermost one down to `inv`. */
function chainTo(x: Execution, inv: number | undefined): Call[] {
  const chain: Call[] = [];
  for (let c = inv === undefined ? undefined : x.calls.get(inv); c && chain.length < 50; c = c.parent === null ? undefined : x.calls.get(c.parent)) chain.unshift(c);
  return chain;
}

export function story(input: StoryInput): StoryView {
  const { x, status } = input;
  const error = mainError(x);
  const refused = status !== undefined && status >= 400;
  // Without an error, follow the function that sent the response.
  const focus = error?.origin?.inv ?? x.response?.inv ?? x.path.find((s) => s.stepId === x.response?.stepId)?.inv;
  const chain = chainTo(x, focus);
  const onChain = new Set(chain.map((c) => c.inv));
  const steps: StoryStep[] = [];

  const before = x.path.filter((s) => s.outcome === 'passed_on' && !(s.inv !== undefined && onChain.has(s.inv)));
  steps.push({
    title: status === undefined ? 'The work started' : 'A request arrived',
    text: `${status === undefined ? `The program ran ${input.label}` : input.label}.${before.length ? ` It first went through ${list(before.map((s) => (s.inv === undefined ? s.name : x.calls.get(s.inv)!.name)))}, which passed it on.` : ''}`,
    tone: 'normal', facts: [],
  });

  const walk = (call: Call, depth: number): void => {
    const next = chain[depth + 1];
    const isFocus = !next;
    let quiet: Call[] = [];
    const flush = () => {
      if (!quiet.length) return;
      const names = [...new Set(quiet.map((c) => c.name))];
      // When the error is about a missing value, say which of these calls handed back that very value.
      const missing = error && /of (undefined|null) \(/.exec(formatValue(error.value))?.[1];
      const gave = missing ? [...new Set(quiet.filter((c) => c.result?.type === missing).map((c) => c.name))] : [];
      steps.push({
        title: 'Other work finished first',
        text: `${call.name} also ran ${list(names)} (${quiet.length} call${quiet.length === 1 ? '' : 's'}), with no error recorded there.${gave.length ? ` ${list(gave)} returned ${missing}.` : ''}`,
        tone: 'normal', inv: call.inv, facts: [], ...(gave.length && { open: true }),
      });
      quiet = [];
    };
    steps.push({
      title: `${call.name} started`,
      text: depth ? `${chain[depth - 1]!.name} asked the function ${call.name} to do part of the work.` : `Your function ${call.name} began handling it.`,
      tone: 'normal', inv: call.inv,
      ...(call.location && { where: where(call.location), line: call.location.line }),
      facts: call.args.slice(0, 6).map(([k, v]): [string, string] => [`Input ${k}`, show(v)]),
    });
    const lastBranch = isFocus && !error ? [...call.steps].reverse().find((s) => s.type === 'branch') : undefined;
    for (const step of call.steps) {
      if (step.type === 'operation') { flush(); steps.push(operationStep(step, call.inv)); }
      else if (step.type === 'call') {
        const child = x.calls.get(step.inv)!;
        if (next && child.inv === next.inv) { flush(); walk(next, depth + 1); }
        else if (!child.failureInside) quiet.push(child);
      } else if (step === lastBranch && step.type === 'branch' && step.location) {
        flush();
        const code = input.line(call, step.location);
        steps.push({
          title: 'A decision was made',
          text: `The last condition checked in ${call.name} was ${step.taken ? 'true' : 'false'}.`,
          tone: refused ? 'bad' : 'normal', inv: call.inv, where: where(step.location), line: step.location.line,
          ...(code !== undefined && { code }), facts: [],
        });
      }
    }
    flush();
  };
  if (chain.length) walk(chain[0]!, 0);

  const message = error ? clip(formatValue(error.value), 300) : undefined;
  if (error) {
    const origin = error.origin;
    const call = origin?.inv === undefined ? undefined : x.calls.get(origin.inv);
    const code = call && origin?.location && origin.precision === 'line' ? input.line(call, origin.location) : undefined;
    steps.push({
      title: origin?.name ? `${origin.name} hit an error` : 'An error appeared',
      text: explainError(message!), tone: 'bad',
      ...(origin?.inv !== undefined && { inv: origin.inv }),
      ...(origin?.location && { where: where(origin.location), line: origin.location.line }),
      ...(code !== undefined && { code }), facts: [['Exact error', message!]],
    });
    const through = [...new Set(error.passedThrough.map((p) => p.name).filter((n): n is string => !!n))];
    // A catch without an error variable cannot be tied to the error, so also report catch blocks that ran.
    const ran = chain.filter((c) => c.steps.some((s) => s.type === 'catch')).map((c) => c.name);
    const catchers = [...new Set([...error.caught.map((p) => p.name).filter((n): n is string => !!n), ...ran])];
    const handler = handlerOf(x, error.errorId);
    const handledBy = handler && (handler.inv === undefined ? handler.name : x.calls.get(handler.inv)!.name);
    steps.push({
      title: catchers.length ? 'A catch block ran' : handledBy ? 'An error handler received it' : 'What happened to the error',
      text: [
        through.length > 1 ? `It went from ${through.join(' to ')}.` : '',
        catchers.length ? `A catch block ran in ${list(catchers)}.` : handledBy ? `The web framework passed it to the error handler ${handledBy}.` : error.unhandled ? 'Nothing handled it, so it reached the top of the program.' : 'Darrow did not link a catch block in your code to it.',
      ].filter(Boolean).join(' '),
      tone: catchers.length || handledBy ? 'normal' : 'bad', ...(handler?.inv !== undefined && !catchers.length && { inv: handler.inv }), facts: [],
    });
  }
  const waiting = [...x.calls.values()].filter((c) => c.status === 'waiting' || c.status === 'unfinished');
  if (!input.finished && waiting.length) {
    steps.push({ title: 'Some work had not finished', text: `${list([...new Set(waiting.map((c) => c.name))])} had not finished when the recording ended.`, tone: 'bad', inv: waiting[0]!.inv, facts: [] });
  }
  if (status !== undefined) {
    const sender = x.response?.inv === undefined ? x.path.find((s) => s.stepId === x.response?.stepId)?.name : x.calls.get(x.response.inv)?.name;
    steps.push({
      title: `The answer was ${status}`,
      text: `${sender ? `${sender} sent` : 'The program sent'} status ${status}${refused ? `, which means ${STATUS[status] ?? 'the request did not succeed'}` : ''}.`,
      tone: refused ? 'bad' : 'normal', ...(x.response?.inv !== undefined && { inv: x.response.inv }), facts: [],
    });
  }

  const failing = chain.at(-1)?.name;
  const emptyLookup = chain.some((c) => c.steps.some((s) => s.type === 'operation' && s.detail === 'nothing found'));
  const title = error ? `${input.label}: ${emptyLookup ? 'a search found nothing, and then ' : ''}${error.origin?.name ? `${error.origin.name} hit an error` : 'an error stopped the work'}`
    : refused ? `${input.label} was answered with ${status}`
    : !input.finished ? `${input.label} did not finish`
    : `${input.label} finished without a recorded error`;
  const summary = error ? explainError(message!)
    : refused ? `No error was raised in your code. ${failing ? `${failing} decided on this answer.` : 'The answer came from the framework or a library.'}`
    : input.failed || !input.finished ? 'The recording shows that this did not complete normally.' : 'Nothing here was recorded as a failure.';

  const hidden = steps.length - MAX_STEPS;
  if (hidden > 0) steps.splice(1, hidden + 1, { title: `${hidden + 1} earlier steps are not shown`, text: 'Open the full recording to see them.', tone: 'muted', facts: [] });
  const others = x.errors.length - (error ? 1 : 0);
  return {
    title, summary, steps,
    notes: [
      'This describes what happened, not why. For example, it can show that a search found nothing, not why the item was missing.',
      ...(others > 0 ? [`${others} other error${others === 1 ? ' was' : 's were'} recorded in this run and ${others === 1 ? 'is' : 'are'} not part of this story.`] : []),
      ...x.issues,
    ],
  };
}

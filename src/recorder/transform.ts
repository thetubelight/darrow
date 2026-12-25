// Insertion-only source instrumentation (ADR 0012).
// Invariant: no inserted text contains a newline, so every original line number is preserved.
import * as acorn from 'acorn';
import { sourceMapComment } from './sourcemap';
import { redactString } from './snapshot';

/* The AST is walked generically, so nodes are deliberately untyped here. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;
export interface FoundSite {
  kind: 'function' | 'branch' | 'case' | 'loop' | 'await' | 'throw' | 'catch' | 'assign';
  line: number; column: number; name?: string; isAsync?: boolean; isDefault?: boolean;
  /** The source line, for display. Secrets written in code are redacted. */
  text: string;
  params?: { name: string; key: string }[];
  /** For an await: the names its result is assigned to. */
  binds?: string[];
}
export interface Diagnostic { reason: string; line: number | null }
export interface Transformed { code: string; sites: FoundSite[]; diagnostics: Diagnostic[] }

const SECRET_WORD = /pass(word|wd|phrase)?|pwd|secret|token|api[-_]?key|private[-_]?key|credential|authorization|cookie|session/i;
/** A source line kept for display. Quoted text is masked where the line is about something secret. */
export function sourceText(line: string, secretName: (name: string) => boolean): string {
  const trimmed = line.trim();
  const masked = SECRET_WORD.test(trimmed) || (trimmed.match(/[A-Za-z_$][\w$]*/g) ?? []).some(secretName) ? trimmed.replace(/(['"`])(?:\\.|(?!\1)[^\\])+\1/g, '$1…$1') : trimmed;
  const shown = redactString(masked, 120);
  return shown.status === 'redacted' ? '<hidden: this line contains a secret>' : String(shown.scalar ?? '');
}
const LOOPS = new Set(['ForStatement', 'ForInStatement', 'ForOfStatement', 'WhileStatement', 'DoWhileStatement']);
const isFn = (n: Node): boolean => n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression';

function* children(node: Node): Generator<Node> {
  for (const key in node) {
    if (key === 'loc') continue;
    const v = node[key];
    if (Array.isArray(v)) { for (const c of v) if (c && typeof c.type === 'string') yield c; }
    else if (v && typeof v.type === 'string') yield v;
  }
}
// Walk a function body without entering nested functions.
function scan(node: Node, visit: (n: Node) => void): void {
  visit(node);
  for (const c of children(node)) if (!isFn(c)) scan(c, visit);
}
// Names bound by a parameter pattern, with the property key each came from (used for redaction).
function bindings(p: Node, key: string | null, out: { name: string; key: string }[]): { name: string; key: string }[] {
  if (!p) return out;
  if (p.type === 'Identifier') out.push({ name: p.name, key: key || p.name });
  else if (p.type === 'AssignmentPattern') bindings(p.left, key, out);
  else if (p.type === 'RestElement') bindings(p.argument, key, out);
  else if (p.type === 'ArrayPattern') p.elements.forEach((e: Node) => bindings(e, key, out));
  else if (p.type === 'ObjectPattern') {
    for (const pr of p.properties) {
      if (pr.type === 'RestElement') bindings(pr.argument, key, out);
      else bindings(pr.value, pr.computed ? key : String(pr.key.name ?? pr.key.value), out);
    }
  }
  return out;
}
function unsupportedReason(fn: Node): string | null {
  if (fn.generator) return 'generator function';
  let reason: string | null = null;
  if (fn.body.type !== 'BlockStatement') return null;
  const declared: string[] = [];
  for (const s of fn.body.body) if (s.type === 'FunctionDeclaration') declared.push(s.id.name);
  const vars = new Set<string>();
  scan(fn.body, (n) => {
    if (n.type === 'ForOfStatement' && n.await) reason = 'for await';
    if (n.type === 'VariableDeclaration') {
      if (n.kind === 'await using' || n.kind === 'using') reason = 'using declaration';
      if (n.kind === 'var') n.declarations.forEach((d: Node) => bindings(d.id, null, []).forEach((b) => vars.add(b.name)));
    }
    if (n.type === 'YieldExpression') reason = 'generator';
  });
  // Wrapping the body in try{} turns top-level function declarations into block declarations.
  const params = new Set(fn.params.flatMap((p: Node) => bindings(p, null, [])).map((b: { name: string }) => b.name));
  if (declared.some((d, i) => vars.has(d) || params.has(d) || declared.indexOf(d) !== i || d === 'arguments')) {
    reason = 'hoisted function name collides with another binding';
  }
  return reason;
}

function parse(source: string, isModule: boolean, onToken?: (t: acorn.Token) => void): Node {
  return acorn.parse(source, {
    ecmaVersion: 'latest', sourceType: isModule ? 'module' : 'script', locations: true,
    allowHashBang: true, allowReturnOutsideFunction: !isModule, ...(onToken && { onToken }),
  });
}

/** Returns the original code, with a diagnostic, if anything goes wrong. */
/** Site `i` of the result is referred to by the number `baseSiteId + i` in the rewritten code. */
export interface TransformOptions {
  isModule: boolean;
  url?: string;
  baseSiteId?: number;
  /** Names the project asked to hide, so quoted text next to them is masked in stored lines. */
  secretName?: (name: string) => boolean;
}
export function transform(source: string, { isModule, url = 'file:///unknown.js', baseSiteId = 0, secretName = () => false }: TransformOptions): Transformed {
  const sites: FoundSite[] = [];
  const diagnostics: Diagnostic[] = [];
  const sourceLines = source.split(/\r\n|[\n\r\u2028\u2029]/);
  const fail = (reason: string): Transformed => ({ code: source, sites: [], diagnostics: [{ reason, line: null }] });
  if (source.includes('__dw')) return fail('file uses the reserved __dw prefix');
  const arrows: acorn.Token[] = [];
  const tokens: number[] = [];
  let ast: Node;
  try {
    ast = parse(source, isModule, (t) => { tokens.push(t.start); if (t.type.label === '=>') arrows.push(t); });
  } catch (e) { return fail('parse failed: ' + (e as Error).message); }

  const edits: { pos: number; text: string; depth: number; seq: number; close: boolean }[] = [];
  let seq = 0;
  const open = (pos: number, text: string, depth: number) => edits.push({ pos, text, depth, seq: seq++, close: false });
  const close = (pos: number, text: string, depth: number) => edits.push({ pos, text, depth, seq: seq++, close: true });
  const wrap = (node: Node, before: string, after: string, depth: number) => { open(node.start, before, depth); close(node.end, after, depth); };
  const site = (node: Node, extra: Partial<FoundSite> & Pick<FoundSite, 'kind'>): string => {
    const line: number = node.loc.start.line;
    sites.push({ line, column: node.loc.start.column + 1, text: sourceText(sourceLines[line - 1] ?? '', secretName), ...extra });
    return String(baseSiteId + sites.length - 1);
  };

  function nameOf(fn: Node, parent: Node): string {
    if (fn.id) return fn.id.name;
    if (parent?.type === 'VariableDeclarator') return parent.id.name;
    if (parent && ['Property', 'MethodDefinition', 'PropertyDefinition'].includes(parent.type)) return parent.key.name ?? String(parent.key.value);
    if (parent?.type === 'AssignmentExpression' && parent.left.type === 'MemberExpression') return parent.left.property.name;
    // A function passed straight into a call is best known by that call: `post "/login/:id" callback`.
    if ((parent?.type === 'CallExpression' || parent?.type === 'NewExpression') && parent.arguments.includes(fn)) {
      const callee = parent.callee.name ?? (parent.callee.computed ? undefined : parent.callee.property?.name);
      if (callee) {
        const first = parent.arguments[0];
        const text = first?.type === 'Literal' && typeof first.value === 'string' && first.value.length <= 60 ? redactString(first.value, 60) : null;
        return `${callee}${text?.status === 'captured' ? ` ${JSON.stringify(text.scalar)}` : ''} callback`;
      }
    }
    return `(anonymous:${fn.loc.start.line})`;
  }

  function instrumentFunction(fn: Node, parent: Node, depth: number): void {
    const names: { name: string; key: string }[] = fn.params.flatMap((p: Node) => bindings(p, null, []));
    const id = site(fn, { kind: 'function', name: nameOf(fn, parent), params: names, isAsync: !!fn.async });
    const head = `const __dw$f=__dw.enter(${id},()=>[${names.map((b) => b.name).join(',')}]);try{`;
    // The marker makes Node skip its source excerpt, which would point at this re-raise instead of the real throw.
    const tail = '}catch(__dw$e){__dw$f.thr(__dw$e);throw __dw$e /*node-do-not-add-exception-line*/}finally{__dw$f.end()}';
    if (fn.body.type !== 'BlockStatement') {
      const arrow = arrows.filter((t) => t.end <= fn.body.start).pop()!;
      open(arrow.end, `{${head}return __dw$f.ret((`, depth);
      close(fn.end, `))${tail}}`, depth);
      return;
    }
    const directives = fn.body.body.filter((s: Node) => s.directive !== undefined);
    const from = directives.length ? directives[directives.length - 1].end : fn.body.start + 1;
    const to = fn.body.end - 1;
    const prefix = directives.length ? ';' : '';
    if (from === to) open(from, prefix + head + tail, depth);
    else { open(from, prefix + head, depth); close(to, ';' + tail, depth); }
  }

  function awaitName(node: Node, parent: Node): string | undefined {
    if (parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier') return parent.id.name;
    if (parent?.type === 'AssignmentExpression') return parent.left.name ?? parent.left.property?.name;
    const callee = node.argument.callee;
    return callee?.name ?? callee?.property?.name;
  }

  // Names declared somewhere in this file. Only these are read back after an assignment: reading an
  // undeclared global could run a getter.
  const declared = new Set<string>();
  const collect = (root: Node): void => {
    const todo: Node[] = [root];
    while (todo.length) {
      const n = todo.pop();
      if (n.type === 'VariableDeclarator') bindings(n.id, null, []).forEach((b) => declared.add(b.name));
      else if (isFn(n)) n.params.flatMap((p: Node) => bindings(p, null, [])).forEach((b: { name: string }) => declared.add(b.name));
      for (const c of children(n)) todo.push(c);
    }
  };
  /** The call that records the named variables, which must all be initialised where it is placed. */
  const record = (node: Node, names: { name: string; key: string }[]): string =>
    `__dw$f.val(${site(node, { kind: 'assign', params: names })},()=>[${names.map((n) => n.name).join(',')}]);`;
  const isStatementList = (n: Node): boolean => n?.type === 'BlockStatement' || n?.type === 'SwitchCase';

  /** Values given to local variables: declarations, assignments, ++ and --, and for-of / for-in variables. */
  function locals(node: Node, parent: Node, depth: number): void {
    if (node.type === 'VariableDeclaration' && isStatementList(parent)) {
      const names = node.declarations
        // A function is not a value worth listing, and `let x;` has none yet.
        .filter((d: Node) => d.init && !isFn(d.init) && d.init.type !== 'ClassExpression' && d.init.callee?.name !== 'require')
        .flatMap((d: Node) => bindings(d.id, null, []));
      if (names.length) close(node.end, `;${record(node, names)}`, depth);
      return;
    }
    if (node.type !== 'ExpressionStatement' || node.directive !== undefined) return;
    const e = node.expression;
    const target = e.type === 'AssignmentExpression' ? e.left : e.type === 'UpdateExpression' ? e.argument : null;
    // Only plain variables: reading a property back could run a getter.
    if (target?.type !== 'Identifier' || !declared.has(target.name) || (e.right && isFn(e.right))) return;
    const call = record(node, [{ name: target.name, key: target.name }]);
    if (isStatementList(parent)) close(node.end, `;${call}`, depth);
    else wrap(node, '{', `;${call}}`, depth);
  }

  // `inFrame` is true when the nearest enclosing function is instrumented.
  function visit(node: Node, parent: Node, depth: number, inFrame: boolean): void {
    const outerFrame = inFrame;
    if (isFn(node)) {
      const reason = unsupportedReason(node);
      if (reason) diagnostics.push({ reason, line: node.loc.start.line });
      else instrumentFunction(node, parent, depth);
      inFrame = !reason;
    } else if (inFrame) {
      const d = depth + 1;
      locals(node, parent, d);
      switch (node.type) {
        case 'ReturnStatement':
          if (node.argument) wrap(node.argument, ' __dw$f.ret((', '))', d);
          else open(node.start + 6, ' __dw$f.ret(void 0)', d);
          break;
        case 'ThrowStatement':
          wrap(node.argument, ` __dw$f.th(${site(node, { kind: 'throw' })},(`, '))', d);
          break;
        case 'IfStatement':
          wrap(node.test, `__dw$f.br(${site(node, { kind: 'branch' })},(`, '))', d);
          break;
        case 'ConditionalExpression':
          wrap(node.test, ` __dw$f.br(${site(node, { kind: 'branch' })},(`, '))', d);
          break;
        case 'AwaitExpression':
          wrap(node, ' __dw$f.res(', ')', depth);
          wrap(node.argument, ` __dw$f.sus(${site(node, {
            kind: 'await', ...(awaitName(node, parent) !== undefined && { name: awaitName(node, parent)! }),
            // `const [user, pin] = await ...` has several receiving names; any of them may be secret.
            ...(parent?.type === 'VariableDeclarator' && parent.id.type !== 'Identifier' && { binds: bindings(parent.id, null, []).flatMap((b) => [b.name, b.key]) }),
          })},(`, '))', d);
          break;
        case 'SwitchStatement':
          for (const c of node.cases) {
            if (c.consequent.length) open(c.consequent[0].start, `__dw$f.cs(${site(c, { kind: 'case', isDefault: !c.test })});`, d);
          }
          break;
        case 'TryStatement':
          if (node.handler) {
            const p = node.handler.param?.type === 'Identifier' ? ',' + node.handler.param.name : '';
            open(node.handler.body.start + 1, `__dw$f.caught(${site(node.handler, { kind: 'catch' })}${p});`, d);
          }
          if (node.finalizer) open(node.finalizer.start + 1, '__dw$f.resume();', d);
          break;
        default:
          if (LOOPS.has(node.type)) {
            let call = `__dw$f.it(${site(node, { kind: 'loop' })});`;
            if (node.type === 'ForOfStatement' || node.type === 'ForInStatement') {
              const left = node.left.type === 'VariableDeclaration' ? node.left.declarations[0].id : node.left;
              const names = bindings(left, null, []);
              // A body that declares the same name again would hide the loop variable where it is read.
              if (names.length && !(node.body.type === 'BlockStatement' && node.body.body.some((s: Node) =>
                s.type === 'VariableDeclaration' && s.declarations.some((v: Node) => bindings(v.id, null, []).some((b) => names.some((n) => n.name === b.name)))))) {
                call += record(node, names);
              }
            }
            if (node.body.type === 'BlockStatement') open(node.body.start + 1, call, d);
            else { open(node.body.start, '{' + call, d); close(node.body.end, '}', d); }
          }
      }
    }
    for (const c of children(node)) {
      // Parameter defaults run before the frame constant exists; class field values run in another scope.
      const outside = (isFn(node) && node.params.includes(c)) || (node.type === 'PropertyDefinition' && c === node.value) || node.type === 'StaticBlock';
      const keyOfField = node.type === 'PropertyDefinition' && c === node.key;
      visit(c, node, depth + 1, outside ? false : keyOfField ? outerFrame : inFrame);
    }
  }

  try {
    collect(ast);
    visit(ast, null, 0, false);
    // At one position: closers first (innermost first), then openers (outermost first).
    edits.sort((a, b) => a.pos - b.pos || (Number(b.close) - Number(a.close)) ||
      (a.close ? b.depth - a.depth || b.seq - a.seq : a.depth - b.depth || a.seq - b.seq));
    let code = '';
    let last = 0;
    const inserted: { pos: number; len: number }[] = [];
    for (const e of edits) {
      const text = `/*<dw*/${e.text}/*dw>*/`;
      code += source.slice(last, e.pos) + text;
      inserted.push({ pos: e.pos, len: text.length });
      last = e.pos;
    }
    code += source.slice(last);
    parse(code, isModule); // safety net: never hand Node code we broke
    if (edits.length) code += sourceMapComment(source, url, inserted, tokens);
    return { code, sites, diagnostics };
  } catch (e) { return fail('transform failed: ' + (e as Error).message); }
}

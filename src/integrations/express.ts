// The stages of an Express request: each middleware and handler, what it was for, and how it ended.
// Request and response bodies, headers and parameter values are never read.
import { wrap } from './observe';
import type { AdapterContext, IntegrationAdapter, StepRole } from './types';

interface Layer { handle: Function & { stack?: unknown }; route?: unknown }
interface Req { method?: string; baseUrl?: string; route?: { path?: unknown; stack?: unknown[] } }

/** Express's own plumbing, which every request passes through. */
const INTERNAL = new Set(['query', 'expressInit']);

function routeOf(request: Req): string | undefined {
  const path = request.route?.path;
  if (path === undefined) return undefined;
  const base = request.baseUrl ?? '';
  const pattern = typeof path === 'string' ? `${base}${path}`.replace(/(.)\/$/, '$1') : `${base} ${String(path)}`;
  return `${request.method} ${pattern}`.slice(0, 200);
}

function observe(prototype: Record<string, unknown>, method: string, withError: boolean, context: AdapterContext): boolean {
  return wrap(prototype, method, (original) => function (this: Layer, ...args: unknown[]) {
    const [request, , next] = args.slice(withError ? 1 : 0) as [Req, unknown, unknown];
    const handle = this.handle;
    // A layer with the wrong number of parameters is passed over by the router, and a router only holds more layers.
    const runs = typeof handle === 'function' && (withError ? handle.length === 4 : handle.length <= 3)
      && !this.route && !handle.stack && typeof next === 'function' && !INTERNAL.has(handle.name);
    if (!runs) return Reflect.apply(original, this, args) as unknown;
    let step = null;
    try {
      // `req.route` stays set after its route is left, so only the route's own layers count.
      const inRoute = !!request.route?.stack?.includes(this);
      const route = inRoute ? routeOf(request) : undefined;
      const role: StepRole = withError ? 'error_handler' : inRoute ? 'handler' : 'middleware';
      step = context.step({ integration: 'express', framework: 'express', role, name: handle.name || '(unnamed)', ...(route !== undefined && { route }), handler: handle });
    } catch { /* the request goes on unrecorded */ }
    if (!step) return Reflect.apply(original, this, args) as unknown;
    const observedStep = step;
    const passOn = next as (...a: unknown[]) => unknown;
    const replaced = args.slice();
    replaced[replaced.length - 1] = function next(this: unknown, ...a: unknown[]) {
      const error = a[0];
      if (error && error !== 'route' && error !== 'router') observedStep.failed(error); else observedStep.passedOn();
      return Reflect.apply(passOn, this, a);
    };
    return observedStep.run(() => Reflect.apply(original, this, replaced) as unknown);
  });
}

function install(target: unknown, context: AdapterContext): void {
  const prototype = (target as { exports: { prototype: Record<string, unknown> } }).exports.prototype;
  // router 2 (Express 5) and Express 4 name the same two methods differently.
  const [request, error] = typeof prototype['handleRequest'] === 'function' ? ['handleRequest', 'handleError'] : ['handle_request', 'handle_error'];
  if (!observe(prototype, request!, false, context) || !observe(prototype, error!, true, context)) throw new Error('this version of the Express router is not one Darrow knows');
}

export const expressAdapter: IntegrationAdapter = {
  id: 'express', system: 'express', packageName: 'express', supported: { from: [4, 17], major: 5 },
  hooks: [{ file: 'router/lib/layer.js', install }, { file: 'express/lib/router/layer.js', install }],
};

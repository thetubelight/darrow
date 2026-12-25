// MongoDB, through Mongoose or the driver. Collection, model and field names, and how many documents came
// back. Never a filter's values, never a document.
import { calledFrom, plural, observed, withCallback, wrap } from './observe';
import type { AdapterContext, Caller, IntegrationAdapter, Outcome } from './types';

const MAX_FIELDS = 8;
/** The fields a query looks at. Names only: the values are what must stay private. */
export function fields(filter: unknown): string | undefined {
  if (filter === null || typeof filter !== 'object') return undefined;
  const names = Object.keys(filter);
  if (!names.length) return undefined;
  const shown = names.slice(0, MAX_FIELDS).map((n) => n.slice(0, 40));
  return `by ${shown.join(', ')}${names.length > MAX_FIELDS ? ', …' : ''}`;
}

export function describeResult(result: unknown): Outcome | undefined {
  if (result === null || result === undefined) return { detail: 'nothing found' };
  if (typeof result === 'number') return { detail: `count ${result}` };
  if (Array.isArray(result)) return { detail: plural(result.length, 'document') };
  if (typeof result !== 'object') return undefined;
  const r = result as Record<string, unknown>;
  const parts: string[] = [];
  for (const [key, word] of [['matchedCount', 'matched'], ['modifiedCount', 'changed'], ['upsertedCount', 'added'], ['deletedCount', 'deleted'], ['insertedCount', 'inserted']] as const) {
    // "added 0" is only noise; "matched 0" is the answer someone is looking for.
    if (typeof r[key] === 'number' && !(key === 'upsertedCount' && r[key] === 0)) parts.push(`${word} ${r[key] as number}`);
  }
  if (parts.length) return { detail: parts.join(', ') };
  return 'insertedId' in r ? { detail: 'inserted 1' } : { detail: '1 document' };
}

const READS = ['findOne', 'findOneAndUpdate', 'findOneAndDelete', 'findOneAndReplace', 'updateOne', 'updateMany', 'replaceOne', 'deleteOne', 'deleteMany', 'countDocuments', 'estimatedDocumentCount', 'distinct'];
const target = (...parts: (string | undefined)[]) => parts.filter((p): p is string => !!p);

// ---- Mongoose ----

interface Query { op?: string; model?: { modelName?: string }; getFilter?: () => unknown }
interface Model { modelName?: string; prototype: Record<string, unknown>; [name: string]: unknown }

/** A query runs when it is awaited, which is after the function that wrote it has moved on; remember who wrote it. */
const writtenBy = new WeakMap<object, Caller>();

function mongooseStart(context: AdapterContext, operation: string, model: string | undefined, filter: unknown, caller?: Caller) {
  return context.start({ integration: 'mongoose', system: 'mongodb', operation, target: target(model, fields(filter)) }, caller ?? context.caller());
}

function installQuery(exportsOf: unknown, context: AdapterContext): void {
  const prototype = (exportsOf as { exports: { prototype: Record<string, unknown> } }).exports.prototype;
  for (const name of ['find', ...READS]) {
    wrap(prototype, name, (original) => function (this: object, ...args: unknown[]) {
      try {
        const caller = writtenBy.has(this) ? null : context.caller();
        if (caller) writtenBy.set(this, caller);
      } catch { /* the caller stays unknown */ }
      return Reflect.apply(original, this, args) as unknown;
    });
  }
  const done = wrap(prototype, 'exec', (original) => function (this: Query, ...args: unknown[]) {
    let handle = null;
    try { handle = mongooseStart(context, String(this.op ?? 'query'), this.model?.modelName, this.getFilter?.(), writtenBy.get(this)); } catch { /* not recorded */ }
    return observed(handle, () => Reflect.apply(original, this, args), describeResult) as unknown;
  });
  if (!done) throw new Error('this version of Mongoose has no Query.exec');
}

function installAggregate(exportsOf: unknown, context: AdapterContext): void {
  const prototype = (exportsOf as { exports: { prototype: Record<string, unknown> } }).exports.prototype;
  wrap(prototype, 'exec', (original) => function (this: { _model?: { modelName?: string } }, ...args: unknown[]) {
    let handle = null;
    try { handle = mongooseStart(context, 'aggregate', this._model?.modelName, undefined, writtenBy.get(this)); } catch { /* not recorded */ }
    return observed(handle, () => Reflect.apply(original, this, args), describeResult) as unknown;
  });
}

/** Writes do not go through a query, and Mongoose puts its own wrappers on each model as it is defined. */
function observeModel(model: Model, context: AdapterContext): void {
  const name = model.modelName;
  const writes = (holder: Record<string, unknown>, method: string, operation: string, describe: (r: unknown) => Outcome | undefined) =>
    wrap(holder, method, (original) => function (this: unknown, ...args: unknown[]) {
      let handle = null;
      try { handle = mongooseStart(context, operation, name, undefined); } catch { /* not recorded */ }
      const withDone = withCallback(args, handle, describe);
      if (withDone) return Reflect.apply(original, this, withDone) as unknown;
      return observed(handle, () => Reflect.apply(original, this, args), describe) as unknown;
    });
  if (Object.hasOwn(model.prototype, 'save') || typeof model.prototype['save'] === 'function') writes(model.prototype, 'save', 'save', () => undefined);
  const holder = model as unknown as Record<string, unknown>;
  writes(holder, 'create', 'create', (r) => (Array.isArray(r) ? describeResult(r) : undefined));
  writes(holder, 'insertMany', 'insertMany', describeResult);
  writes(holder, 'bulkWrite', 'bulkWrite', describeResult);
  wrap(holder, 'aggregate', (original) => function (this: unknown, ...args: unknown[]) {
    const aggregate = Reflect.apply(original, this, args) as object;
    const caller = context.caller();
    if (caller && aggregate && typeof aggregate === 'object') writtenBy.set(aggregate, caller);
    return aggregate;
  });
}

function installModels(holder: Record<string, unknown>, context: AdapterContext): void {
  const seen = new WeakSet<object>();
  const done = wrap(holder, 'model', (original) => function (this: unknown, ...args: unknown[]) {
    const model = Reflect.apply(original, this, args) as Model;
    try {
      if (typeof model === 'function' && !seen.has(model)) { seen.add(model); observeModel(model, context); }
    } catch { /* this model's writes are not recorded */ }
    return model;
  });
  if (!done) throw new Error('this version of Mongoose has no model()');
}

export const mongooseAdapter: IntegrationAdapter = {
  id: 'mongoose', system: 'mongodb', packageName: 'mongoose', supported: { from: [8, 0], major: 9 },
  hooks: [
    { file: 'mongoose/lib/query.js', install: installQuery },
    { file: 'mongoose/lib/aggregate.js', install: installAggregate },
    { file: 'mongoose/lib/mongoose.js', install(m, context) {
        // The ready-made `mongoose` object took its own copy of model() when it was created.
        const instance = (m as { exports: Record<string, unknown> & { Mongoose: { prototype: Record<string, unknown> } } }).exports;
        installModels(instance.Mongoose.prototype, context);
        installModels(instance, context);
      } },
    { file: 'mongoose/lib/connection.js', install: (m, context) => installModels((m as { exports: { prototype: Record<string, unknown> } }).exports.prototype, context) },
  ],
};

// ---- the driver on its own (Mongoose uses it too, and lists those operations itself) ----

interface Collection { collectionName?: string }
const COLLECTION = [...READS, 'insertOne', 'insertMany', 'bulkWrite'];

function installCollection(exportsOf: unknown, context: AdapterContext): void {
  const prototype = (exportsOf as { exports: { Collection: { prototype: Record<string, unknown> } } }).exports.Collection.prototype;
  const collectionOf = new WeakMap<object, { name: string | undefined; filter: unknown; caller: Caller | null }>();
  for (const name of COLLECTION) {
    wrap(prototype, name, (original) => function replacement(this: Collection, ...args: unknown[]) {
      let handle = null;
      try {
        if (!calledFrom('mongoose', replacement)) {
          const filter = name.startsWith('insert') || name === 'bulkWrite' ? undefined : args[name === 'distinct' ? 1 : 0];
          handle = context.start({ integration: 'mongodb', system: 'mongodb', operation: name, target: target(this.collectionName, fields(filter)) });
        }
      } catch { /* not recorded */ }
      return observed(handle, () => Reflect.apply(original, this, args), describeResult) as unknown;
    });
  }
  // find and aggregate only describe a query; it runs when the results are asked for.
  for (const name of ['find', 'aggregate']) {
    wrap(prototype, name, (original) => function replacement(this: Collection, ...args: unknown[]) {
      const cursor = Reflect.apply(original, this, args) as object;
      try {
        if (!calledFrom('mongoose', replacement)) collectionOf.set(cursor, { name: this.collectionName, filter: name === 'find' ? args[0] : undefined, caller: context.caller() });
      } catch { /* not recorded */ }
      return cursor;
    });
  }
  cursorInfo = collectionOf;
}
let cursorInfo: WeakMap<object, { name: string | undefined; filter: unknown; caller: Caller | null }> | null = null;

function installCursor(exportsOf: unknown, context: AdapterContext): void {
  const prototype = (exportsOf as { exports: { AbstractCursor: { prototype: Record<string, unknown> } } }).exports.AbstractCursor.prototype;
  wrap(prototype, 'toArray', (original) => function (this: object, ...args: unknown[]) {
    let handle = null;
    try {
      const info = cursorInfo?.get(this);
      if (info) {
        const operation = 'filter' in info && this.constructor.name.startsWith('Aggregation') ? 'aggregate' : 'find';
        handle = context.start({ integration: 'mongodb', system: 'mongodb', operation, target: target(info.name, fields(info.filter)) }, info.caller ?? context.caller());
      }
    } catch { /* not recorded */ }
    return observed(handle, () => Reflect.apply(original, this, args), describeResult) as unknown;
  });
}

export const mongodbAdapter: IntegrationAdapter = {
  id: 'mongodb', system: 'mongodb', packageName: 'mongodb', supported: { from: [6, 0], major: 7 },
  hooks: [{ file: 'mongodb/lib/collection.js', install: installCollection }, { file: 'mongodb/lib/cursor/abstract_cursor.js', install: installCursor }],
};

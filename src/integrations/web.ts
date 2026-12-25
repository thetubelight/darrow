// Outgoing web requests (fetch, axios) and uploads (Cloudinary). Method, address without its query string,
// and the status. Never headers, bodies, credentials or signed addresses.
import { observed, safeParts, safeUrl, wrap } from './observe';
import type { IntegrationAdapter, OperationHandle, Outcome } from './types';

const status = (code: unknown): Outcome | undefined => (typeof code === 'number' ? { detail: `status ${code}`, warn: code >= 400 } : undefined);
const responseStatus = (response: unknown) => status((response as { status?: unknown } | null)?.status);

export const fetchAdapter: IntegrationAdapter = {
  id: 'fetch', system: 'http',
  start(context) {
    wrap(globalThis, 'fetch', (original) => function fetch(this: unknown, ...args: unknown[]) {
      let handle = null;
      try {
        const [input, init] = args as [unknown, { method?: unknown } | undefined];
        // Reading a Request's own method and url runs no user code; anything else is shown as given.
        const request = typeof Request === 'function' && input instanceof Request ? input : null;
        const method = String(init?.method ?? request?.method ?? 'GET').toUpperCase().slice(0, 10);
        handle = context.start({ integration: 'fetch', system: 'http', operation: method, target: [safeUrl(request ? request.url : input)] });
      } catch { /* not recorded */ }
      return observed(handle, () => Reflect.apply(original, this, args), responseStatus) as unknown;
    });
  },
};

interface AxiosConfig { method?: unknown; url?: unknown; baseURL?: unknown }
function installAxios(prototype: Record<string, unknown>, context: Parameters<NonNullable<IntegrationAdapter['start']>>[0]): void {
  const done = wrap(prototype, '_request', (original) => function (this: { defaults?: AxiosConfig }, ...args: unknown[]) {
    let handle: OperationHandle | null = null;
    try {
      const [first, second] = args as [unknown, AxiosConfig | undefined];
      const config: AxiosConfig = typeof first === 'string' ? { ...second, url: first } : (first as AxiosConfig) ?? {};
      const method = String(config.method ?? this.defaults?.method ?? 'get').toUpperCase().slice(0, 10);
      handle = context.start({ integration: 'axios', system: 'http', operation: method, target: [safeUrl(config.url ?? '', config.baseURL ?? this.defaults?.baseURL)] });
    } catch { /* not recorded */ }
    if (!handle) return Reflect.apply(original, this, args) as unknown;
    const reported: OperationHandle = {
      complete: (outcome) => handle!.complete(outcome),
      fail: (error) => handle!.fail(error),
    };
    return observed(reported, () => Reflect.apply(original, this, args), responseStatus) as unknown;
  });
  if (!done) throw new Error('this version of axios cannot be observed (1.7 or newer is needed)');
}

export const axiosAdapter: IntegrationAdapter = {
  id: 'axios', system: 'http', packageName: 'axios', supported: { from: [1, 7], major: 1 },
  hooks: [
    { file: 'axios/dist/node/axios.cjs', install: (target, context) => installAxios((target as { exports: { Axios: { prototype: Record<string, unknown> } } }).exports.Axios.prototype, context) },
    { file: 'axios/lib/core/Axios.js', expose: 'Axios', install: (target, context) => installAxios((target as { prototype: Record<string, unknown> }).prototype, context) },
  ],
};

interface UploadResult { error?: { message?: string; http_code?: number }; resource_type?: unknown; format?: unknown; bytes?: unknown; result?: unknown }
const uploaded = (result: unknown): Outcome | undefined => {
  const r = (result ?? {}) as UploadResult;
  const parts = [r.resource_type, r.format].filter((v): v is string => typeof v === 'string');
  if (typeof r.bytes === 'number') parts.push(`${r.bytes} bytes`);
  if (typeof r.result === 'string') parts.push(r.result);
  return parts.length ? { detail: parts.join(', ').slice(0, 100) } : undefined;
};
const asError = (error: { message?: string; http_code?: number }) =>
  Object.assign(new Error(String(error.message ?? 'upload failed')), { name: `CloudinaryError${error.http_code ? ` ${error.http_code}` : ''}` });

/** Method name, and where in its arguments the callback and the thing being acted on are. */
const CLOUDINARY: Record<string, { callback: number; about?: (args: unknown[]) => string | undefined }> = {
  upload: { callback: 1, about: (a) => folder(a[2]) },
  unsigned_upload: { callback: 2, about: (a) => folder(a[3]) },
  upload_stream: { callback: 0, about: (a) => folder(a[1]) },
  upload_large: { callback: 1, about: (a) => folder(a[2]) },
  destroy: { callback: 1, about: (a) => (typeof a[0] === 'string' ? safeParts(a[0], '/', true) : undefined) },
  rename: { callback: 2 },
};
function folder(options: unknown): string | undefined {
  const value = (options as { folder?: unknown } | undefined)?.folder;
  return typeof value === 'string' ? `folder ${safeParts(value, '/', true)}` : undefined;
}

export const cloudinaryAdapter: IntegrationAdapter = {
  id: 'cloudinary', system: 'cloudinary', packageName: 'cloudinary', supported: { from: [2, 0], major: 2 },
  hooks: [{
    file: 'cloudinary/lib/uploader.js',
    install(target, context) {
      const exports = (target as { exports: Record<string, unknown> }).exports;
      let any = false;
      for (const [name, shape] of Object.entries(CLOUDINARY)) {
        any = wrap(exports, name, (original) => function (this: unknown, ...args: unknown[]) {
          let handle: OperationHandle | null = null;
          try {
            const about = shape.about?.(args);
            handle = context.start({ integration: 'cloudinary', system: 'cloudinary', operation: name, ...(about && { target: [about] }) });
          } catch { /* not recorded */ }
          if (!handle) return Reflect.apply(original, this, args) as unknown;
          const report = handle;
          const settled = (result: unknown) => {
            const error = (result as UploadResult | undefined)?.error;
            if (error) report.fail(asError(error)); else report.complete(uploaded(result));
          };
          const callback = args[shape.callback];
          // With a callback, the returned promise belongs to the library and is left alone.
          if (typeof callback === 'function') {
            const replaced = args.slice();
            replaced[shape.callback] = function (this: unknown, result: unknown, ...more: unknown[]) {
              settled(result);
              return Reflect.apply(callback, this, [result, ...more]) as unknown;
            };
            return Reflect.apply(original, this, replaced) as unknown;
          }
          const returned = Reflect.apply(original, this, args) as { then?: Function } | undefined;
          if (typeof returned?.then !== 'function') return returned;
          return returned.then(
            (value: unknown) => { report.complete(uploaded(value)); return value; },
            (error: unknown) => { report.fail(error && typeof error === 'object' && 'error' in error ? asError((error as UploadResult).error!) : asError((error ?? {}) as { message?: string })); throw error; },
          );
        }) || any;
      }
      if (!any) throw new Error('this version of Cloudinary has no uploader functions Darrow knows');
    },
  }],
};

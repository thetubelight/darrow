// Words for recorded values and times, shared by the terminal and the VS Code view.
import type { Value } from './values';

/** Recorded text may contain terminal control sequences; they must not reach the terminal. */
export const clean = (s: string): string => s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
export const cut = (s: string, width: number): string => (s.length > width ? s.slice(0, width - 1) + '…' : s);

export function formatValue(v: Value): string {
  switch (v.status) {
    case 'redacted': return '<hidden secret>';
    case 'omitted_by_policy': return v.className ? `<${clean(v.className)}>` : v.type === 'binary' ? '<binary data>' : '<not kept>';
    case 'unsupported': return v.className ? `<${clean(v.className)}>` : v.type === 'function' ? '<function>' : v.type === 'symbol' ? '<symbol>' : '<cannot be read safely>';
    case 'unavailable': return v.type === 'promise' ? '<promise>' : '<empty>';
    case 'not_observed': return '<not recorded>';
    case 'capture_failed': return '<could not be read>';
  }
  const more = v.status === 'truncated' ? ', …' : '';
  const entries = v.entries ?? [];
  switch (v.type) {
    case 'string': return JSON.stringify(clean(String(v.scalar))) + (v.status === 'truncated' ? `… (${v.size} characters)` : '');
    case 'null': return 'null';
    case 'undefined': return 'undefined';
    case 'bigint': return `${v.scalar}n`;
    case 'reference': return '<same object again>';
    case 'array': case 'set': {
      const items = entries.map(([, x]) => formatValue(x)).join(', ');
      return `${v.type === 'set' ? 'Set ' : ''}[${items}${more}]`;
    }
    case 'object': case 'map': {
      if (!v.entries) return v.status === 'truncated' ? '{…}' : '{}';
      const fields = entries.map(([k, x]) => `${clean(k)}: ${formatValue(x)}`).join(', ');
      return `${v.type === 'map' ? 'Map ' : v.className ? clean(v.className) + ' ' : ''}{${fields}${more}}`;
    }
    case 'error': return `${clean(v.className ?? 'Error')}: ${clean(String(entries[0]?.[1].scalar ?? formatValue(entries[0]?.[1] ?? { status: 'unavailable' })))}`;
    case 'http_request': return `request ${entries.map(([, x]) => clean(String(x.scalar ?? '<hidden secret>'))).join(' ')}`;
    default: return clean(String(v.scalar ?? v.type ?? '?'));
  }
}

export const duration = (ns: string | null): string => {
  const ms = Number(ns ?? 0) / 1e6;
  return ms < 10 ? `${ms.toFixed(1)} ms` : ms < 10_000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
};

/** A bounded description of a runtime value, taken at the moment it was observed. Never a live object. */
export const VALUE_STATUSES = [
  'captured', 'redacted', 'omitted_by_policy', 'truncated',
  'unsupported', 'unavailable', 'not_observed', 'capture_failed',
] as const;
export type ValueStatus = (typeof VALUE_STATUSES)[number];

export const VALUE_TYPES = [
  'null', 'undefined', 'boolean', 'number', 'bigint', 'string', 'symbol', 'function',
  'object', 'array', 'map', 'set', 'date', 'error', 'promise', 'binary', 'http_request', 'reference', 'other',
] as const;
export type ValueType = (typeof VALUE_TYPES)[number];

export interface Value {
  /** Always present, so "redacted", "not captured" and "really undefined" can never look alike. */
  readonly status: ValueStatus;
  readonly type?: ValueType;
  /** Scalar content. Non-finite numbers and -0 are strings. */
  readonly scalar?: string | number | boolean;
  /** Object properties, array items or map entries, in observed order. */
  readonly entries?: readonly (readonly [key: string, value: Value])[];
  /** True length or size when entries or scalar were cut. */
  readonly size?: number;
  /** Class name for class instances. */
  readonly className?: string;
  /** Identifies a repeated or cyclic object inside one snapshot. */
  readonly ref?: number;
}

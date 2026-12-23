// Structured errors + JSON tool results + deterministic read-back diff.
import { BridgeError, type JsonValue } from './types.js';

export interface StructuredError { code: string; message: string; details?: JsonValue }

export class ToolkitError extends Error {
  constructor(public readonly code: string, message: string, public readonly details?: JsonValue) {
    super(message);
    this.name = 'ToolkitError';
  }
}

export function normalizeError(error: unknown): StructuredError {
  if (error instanceof ToolkitError || error instanceof BridgeError) {
    const out: StructuredError = { code: error.code, message: error.message };
    if (error.details !== undefined) out.details = error.details;
    return out;
  }
  return { code: 'INTERNAL_ERROR', message: error instanceof Error ? error.message : String(error) };
}

export function jsonResult(value: unknown, isError = false) {
  return { ...(isError ? { isError: true } : {}), content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] };
}

export function toolError(error: unknown) {
  return {
    isError: true as const,
    content: [{ type: 'text' as const, text: JSON.stringify({ error: normalizeError(error) }, null, 2) }],
  };
}

/** Shallow-but-recursive deterministic diff of two JSON values. Returns path strings.
 *  Used for read-back verification; it is NOT a visual/semantic acceptance check. */
export function diffJson(a: unknown, b: unknown, path = '$'): string[] {
  if (Object.is(a, b)) return [];
  const ta = Array.isArray(a) ? 'array' : typeof a;
  const tb = Array.isArray(b) ? 'array' : typeof b;
  if (ta !== tb || a === null || b === null || ta !== 'object') {
    return [`${path}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`];
  }
  const out: string[] = [];
  const keys = new Set([...Object.keys(a as object), ...Object.keys(b as object)]);
  for (const key of [...keys].sort()) {
    const av = (a as Record<string, unknown>)[key];
    const bv = (b as Record<string, unknown>)[key];
    out.push(...diffJson(av, bv, `${path}.${key}`));
  }
  return out;
}

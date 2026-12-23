// Structured errors + JSON tool results + deterministic read-back diff.
import { BridgeError } from './types.js';
export class ToolkitError extends Error {
    code;
    details;
    constructor(code, message, details) {
        super(message);
        this.code = code;
        this.details = details;
        this.name = 'ToolkitError';
    }
}
export function normalizeError(error) {
    if (error instanceof ToolkitError || error instanceof BridgeError) {
        const out = { code: error.code, message: error.message };
        if (error.details !== undefined)
            out.details = error.details;
        return out;
    }
    return { code: 'INTERNAL_ERROR', message: error instanceof Error ? error.message : String(error) };
}
export function jsonResult(value, isError = false) {
    return { ...(isError ? { isError: true } : {}), content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
}
export function toolError(error) {
    return {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify({ error: normalizeError(error) }, null, 2) }],
    };
}
/** Shallow-but-recursive deterministic diff of two JSON values. Returns path strings.
 *  Used for read-back verification; it is NOT a visual/semantic acceptance check. */
export function diffJson(a, b, path = '$') {
    if (Object.is(a, b))
        return [];
    const ta = Array.isArray(a) ? 'array' : typeof a;
    const tb = Array.isArray(b) ? 'array' : typeof b;
    if (ta !== tb || a === null || b === null || ta !== 'object') {
        return [`${path}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`];
    }
    const out = [];
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of [...keys].sort()) {
        const av = a[key];
        const bv = b[key];
        out.push(...diffJson(av, bv, `${path}.${key}`));
    }
    return out;
}
//# sourceMappingURL=errors.js.map
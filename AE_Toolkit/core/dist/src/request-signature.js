import { createHash } from 'node:crypto';
/** Produce a stable signature for a JSON request, independent of object key order. */
export function requestSignature(value) {
    const canonical = JSON.stringify(value, (_key, part) => {
        if (part === null || typeof part !== 'object' || Array.isArray(part))
            return part;
        const object = part;
        return Object.fromEntries(Object.keys(object).sort().map((key) => [key, object[key]]));
    });
    return createHash('sha256').update(canonical ?? 'undefined').digest('hex');
}
//# sourceMappingURL=request-signature.js.map
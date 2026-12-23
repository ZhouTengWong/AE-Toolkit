const pretty = (v) => JSON.stringify(v, null, 2);
const object = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const protectedKeys = new Set(['errors', 'error', 'steps', 'commands', 'appliedOps', 'failed', 'failedOps', 'skippedOps', 'nextAction', 'recovery', 'details', 'warnings', 'diagnostics', 'checks']);
const controlKeys = new Set(['ok', 'error', 'result', 'code', 'message', 'partialApplied', 'idempotencyKey', 'idempotentReplay', 'replayed', 'transaction', 'phase', 'status', 'nextOffset', 'nextCursor', 'total', 'returned', 'truncated', 'failedOps', 'skippedOps', 'nextAction', 'failedIndex', 'retryable', 'rolledBack', 'structureRestored']);
const collections = new Set(['items', 'layers', 'effects', 'properties', 'keyframes', 'comps', 'folders', 'footage']);
const dataRow = (v) => object(v) && !Object.keys(v).some(k => controlKeys.has(k)) && ('id' in v || 'index' in v || 'name' in v);
const dataArray = (v, key) => v.length > 0 && (collections.has(key) || key === 'result' || key === '')
    && v.every(row => object(row) && (dataRow(row) || (collections.has(key) && !Object.keys(row).some(k => controlKeys.has(k)))));
function project(value, opts, omissions, key = '', path = '$', protectedBranch = false, resumeBase) {
    if (Array.isArray(value)) {
        const rows = !protectedBranch && dataArray(value, key);
        const count = rows && opts.maxItems !== undefined ? Math.max(0, Math.min(value.length, opts.maxItems)) : value.length;
        if (count < value.length)
            omissions.push({ path, total: value.length, returned: count,
                ...(resumeBase !== undefined ? { resumeOffset: resumeBase + count } : {}) });
        return value.slice(0, count).map((row, index) => {
            const shaped = project(row, opts, omissions, '', `${path}[${index}]`, protectedBranch);
            if (!rows || !opts.fields?.length || !object(shaped))
                return shaped;
            const selected = {};
            for (const field of opts.fields)
                if (Object.prototype.hasOwnProperty.call(shaped, field))
                    selected[field] = shaped[field];
            return Object.keys(selected).length ? selected : shaped;
        });
    }
    if (!object(value))
        return value === undefined ? null : value;
    const out = {};
    for (const [k, v] of Object.entries(value)) {
        const resumeBase = k === 'items' && typeof value.offset === 'number' && Number.isSafeInteger(value.offset) && value.offset >= 0 ? value.offset : undefined;
        Object.defineProperty(out, k, { value: project(v, opts, omissions, k, `${path}.${k}`, protectedBranch || protectedKeys.has(k), resumeBase), enumerable: true, writable: true, configurable: true });
    }
    return out;
}
// Select execution/recovery context without copying arbitrary data collections.
const safetyKeys = new Set(['ok', 'isError', 'error', 'errors', 'code', 'message', 'details', 'partialApplied', 'transaction', 'restoreHint', 'idempotencyKey', 'idempotentReplay', 'replayed', 'phase', 'outcome', 'outcomeUnknown', 'executed', 'operationCount', 'failed', 'appliedOps', 'recovery', 'batch', 'undoGroups', 'name', 'operation', 'status', 'total', 'offset', 'limit', 'returned', 'truncated', 'nextOffset', 'nextCursor', 'hasMore', 'offsetOutOfRange', 'failedOps', 'skippedOps', 'nextAction', 'failedIndex', 'retryable', 'rolledBack', 'structureRestored']);
function safety(value, state) {
    if (Array.isArray(value)) {
        const rows = value.map(v => safety(v, state)).filter((v) => v !== undefined);
        return rows.length ? rows : undefined;
    }
    if (!object(value))
        return undefined;
    const out = {};
    for (const [key, v] of Object.entries(value)) {
        if ((key === 'error' && v !== null && v !== false) || (key === 'errors' && Array.isArray(v) && v.length > 0) || (key === 'ok' && v === false) || (key === 'isError' && v === true))
            state.hasErrors = true;
        if (key === 'partialApplied' && v === true)
            state.partialApplied = true;
        if ((key === 'outcomeUnknown' && v === true) || (key === 'phase' && (v === 'UNKNOWN' || v === 'RUNNING')))
            state.outcomeUnknown = true;
        const nested = safety(v, state);
        if (safetyKeys.has(key) && (key !== 'name' || 'ok' in value || 'error' in value))
            out[key] = v;
        else if ((key === 'results' || key === 'result') && nested !== undefined)
            out[key] = nested;
    }
    return Object.keys(out).length ? out : undefined;
}
function withChars(env) {
    env.returnedChars = 0;
    for (let i = 0; i < 8; i++) {
        const n = pretty(env).length;
        if (n === env.returnedChars)
            break;
        env.returnedChars = n;
    }
    return env;
}
function truncate(payload, shaped, totalChars, budget) {
    const flags = {};
    const context = safety(payload, flags);
    const root = object(payload) ? payload : {};
    let env = withChars({ truncated: true, totalChars, returnedChars: 0, omitted: true,
        ...(typeof root.ok === 'boolean' ? { ok: root.ok } : {}), ...flags,
        ...(context !== undefined ? { context } : {}),
    });
    if (pretty(env).length > budget) {
        delete env.context;
        // A failed batch may carry every step again inside error.details.results.
        // Keep the actual error code even when the full diagnostics cannot fit.
        if (object(root.error) && typeof root.error.code === 'string') {
            const compact = withChars({ ...env, error: { code: root.error.code } });
            if (pretty(compact).length <= budget)
                env = compact;
        }
        // Never shorten an idempotency token: a shortened token is a different key.
        for (const key of ['idempotencyKey', 'phase', 'retryable', 'rolledBack', 'structureRestored', 'failedIndex', 'idempotentReplay', 'replayed', 'failedOps', 'skippedOps', 'appliedOps', 'nextAction', 'transaction', 'error', 'executed', 'failed', 'restoreHint', 'recovery']) {
            if (root[key] === undefined)
                continue;
            const candidate = withChars({ ...env, [key]: root[key] });
            if (pretty(candidate).length <= budget)
                env = candidate;
        }
        env = withChars(env);
    }
    // Collect once, then binary-search a fitting prefix. Avoid quadratic
    // reserialization of successively shorter full lists.
    const rows = [];
    let collectionsSeen = 0;
    let pageOffset;
    const visit = (v, key = '', parent) => {
        if (Array.isArray(v)) {
            if (dataArray(v, key)) {
                collectionsSeen++;
                if (key === 'items' && typeof parent?.offset === 'number'
                    && Number.isSafeInteger(parent.offset) && parent.offset >= 0)
                    pageOffset = parent.offset;
                for (const row of v)
                    rows.push(row);
                return;
            }
            for (const row of v)
                visit(row);
        }
        else if (object(v)) {
            for (const [k, child] of Object.entries(v)) {
                if (protectedKeys.has(k))
                    continue;
                // ae_do mirrors batch results for legacy clients. Preview them once.
                if (k === 'result' && Array.isArray(v.results) && object(child) && Array.isArray(child.results))
                    continue;
                visit(child, k, v);
            }
        }
    };
    visit(shaped);
    // Only a single source page has an unambiguous continuation offset. The
    // original nextOffset refers to the untrimmed host page, not the preview.
    const base = collectionsSeen === 1 ? pageOffset : undefined;
    const preview = (count) => withChars({ ...env,
        ...(base === undefined ? {} : { resumeOffset: base + count }),
        ...(count ? { items: rows.slice(0, count) } : {}),
    });
    let low = 0, high = rows.length;
    while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        const candidate = preview(mid);
        if (pretty(candidate).length <= budget)
            low = mid;
        else
            high = mid - 1;
    }
    const fitted = preview(low);
    if (pretty(fitted).length <= budget)
        env = fitted;
    // The public schema accepts >=256; compact direct callers as far as possible.
    if (pretty(env).length > budget)
        env = withChars({ truncated: true, omitted: true });
    return { value: env, truncated: true, totalChars, returnedChars: pretty(env).length,
        ...(Array.isArray(env.items) ? { items: env.items } : {}) };
}
/** `truncated` retains the v0.2.3 maxChars meaning. maxItems omissions are
 * explicitly reported inside value._resultShape without inventing a cursor. */
export function shapeResult(payload, opts = {}) {
    const totalChars = pretty(payload).length;
    const omissions = [];
    const shaped = opts.fields?.length || opts.maxItems !== undefined
        ? project(payload, opts, omissions) : payload;
    let value = shaped;
    if (omissions.length) {
        const metadata = { omitted: true, omittedArrays: omissions,
            ...(omissions.some(row => row.resumeOffset !== undefined) ? { sourcePaginationUnchanged: true } : {}),
        };
        value = object(shaped) && !('_resultShape' in shaped)
            ? { ...shaped, _resultShape: metadata } : { data: shaped, _resultShape: metadata };
    }
    const returnedChars = value === payload ? totalChars : pretty(value).length;
    if (opts.maxChars !== undefined && returnedChars > opts.maxChars)
        return truncate(payload, value, totalChars, opts.maxChars);
    return { value, truncated: false, totalChars, returnedChars };
}
//# sourceMappingURL=result-shaping.js.map
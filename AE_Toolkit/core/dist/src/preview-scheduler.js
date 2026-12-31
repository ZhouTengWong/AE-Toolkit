import { ToolkitError } from './errors.js';
const lanes = new WeakMap();
const maxPreviewWaiters = 8;
function cancelled() {
    return new ToolkitError('SESSION_CANCELLED', 'Preview cancelled before capture.', { executed: false });
}
function acquire(key, timeoutMs, signal) {
    if (signal.aborted)
        return Promise.reject(cancelled());
    let lane = lanes.get(key);
    if (!lane) {
        lane = { active: false, queue: [] };
        lanes.set(key, lane);
    }
    const current = lane;
    const release = () => {
        const next = current.queue.shift();
        if (next)
            next.grant(release);
        else
            current.active = false;
    };
    if (!current.active) {
        current.active = true;
        return Promise.resolve(release);
    }
    if (current.queue.length >= maxPreviewWaiters) {
        return Promise.reject(new ToolkitError('FRAME_PREVIEW_BUSY', 'Too many concurrent preview requests; no capture was started.', { executed: false }));
    }
    return new Promise((resolve, reject) => {
        const remove = () => {
            const i = current.queue.indexOf(waiter);
            if (i >= 0)
                current.queue.splice(i, 1);
        };
        const clear = () => { clearTimeout(timer); signal.removeEventListener('abort', onAbort); };
        const onAbort = () => { remove(); clear(); reject(cancelled()); };
        const waiter = { grant: granted => { clear(); resolve(granted); } };
        const timer = setTimeout(() => {
            remove();
            clear();
            reject(new ToolkitError('FRAME_PREVIEW_TIMEOUT', 'Preview wait exceeded the request deadline; no capture was started.', { executed: false }));
        }, timeoutMs);
        current.queue.push(waiter);
        signal.addEventListener('abort', onAbort, { once: true });
        if (signal.aborted)
            onAbort();
    });
}
/** The shared daemon supplies the same bridge key to every MCP session.
 * Limit costly captures (not project edits or reads) to one at a time across
 * these sessions. The lane is per FRAME, so a 16-frame request does not reserve
 * the whole queue. Cancellation while waiting never dispatches to AE. */
export async function withPreviewSlot(key, timeoutMs, signal, job) {
    const deadline = Date.now() + timeoutMs;
    const release = await acquire(key, timeoutMs, signal);
    try {
        if (signal.aborted)
            throw cancelled();
        const remaining = deadline - Date.now();
        if (remaining <= 0)
            throw new ToolkitError('FRAME_PREVIEW_TIMEOUT', 'Preview request ran out of time before capture.', { executed: false });
        return await job(remaining);
    }
    finally {
        release();
    }
}
//# sourceMappingURL=preview-scheduler.js.map
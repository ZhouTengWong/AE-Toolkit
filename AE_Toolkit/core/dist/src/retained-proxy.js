/**
 * Stable stdio front end for an AE-owned daemon that may exit on a natural
 * After Effects restart. A daemon connection is a generation, not the user's
 * MCP session. Only a fresh protocol handshake is sent to a replacement
 * daemon; no prior RPC (read OR write), cancellation, or notification is replayed.
 */
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
const MAX_LINE_BYTES = 8 * 1024 * 1024;
const MAX_PENDING = 256;
const MAX_RECONNECT_DELAY_MS = 5000;
const RESTORE_TIMEOUT_MS = 12000;
const ERR_UNAVAILABLE = -32051;
const ERR_UNCERTAIN = -32052;
const ERR_REFRESH = -32053;
const ERR_PROTOCOL = -32054;
const object = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const idOf = (v) => typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v));
const has = (v, key) => Object.prototype.hasOwnProperty.call(v, key);
const codeOf = (error) => object(error) && typeof error.code === 'string' && /^[A-Z0-9_]{1,100}$/.test(error.code)
    ? error.code : 'SHARED_BRIDGE_UNAVAILABLE';
const rpcError = (id, code, message, data) => ({ jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } });
/** SDK stdio is newline-delimited UTF-8 JSON, not Content-Length framing.
 * Cap a single message even when the peer never writes a newline. */
class Lines {
    onLine;
    invalid;
    tail = Buffer.alloc(0);
    constructor(onLine, invalid) {
        this.onLine = onLine;
        this.invalid = invalid;
    }
    push(chunk) {
        const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        let offset = 0;
        while (offset < b.length) {
            const nl = b.indexOf(10, offset);
            const end = nl < 0 ? b.length : nl;
            const piece = b.subarray(offset, end);
            if (this.tail.length + piece.length > MAX_LINE_BYTES) {
                this.tail = Buffer.alloc(0);
                this.invalid();
                return;
            }
            if (nl < 0) {
                // Copy: do not retain the original possibly very large data chunk.
                this.tail = Buffer.concat([this.tail, piece]);
                return;
            }
            const line = this.tail.length ? Buffer.concat([this.tail, piece]) : piece;
            this.tail = Buffer.alloc(0);
            this.onLine(line.toString('utf8').trim());
            offset = nl + 1;
        }
    }
}
function parseInitializeResult(msg) {
    if (has(msg, 'error') || !object(msg.result) || typeof msg.result.protocolVersion !== 'string' ||
        !object(msg.result.capabilities) || !object(msg.result.serverInfo))
        return;
    return { protocolVersion: msg.result.protocolVersion, capabilities: msg.result.capabilities };
}
/** Only a real, single explicit project.info is a rebind. A mixed batch,
 * dry run, or ae_status's implicit project observation must not unlock writes. */
function isExplicitProjectInfo(msg) {
    if (msg.method !== 'tools/call' || !object(msg.params) || msg.params.name !== 'ae_do')
        return false;
    const args = msg.params.arguments;
    if (!object(args) || args.dryRun === true || !Array.isArray(args.operations) || args.operations.length !== 1)
        return false;
    const operation = args.operations[0];
    return object(operation) && operation.op === 'project.info';
}
function projectInfoSucceeded(msg) {
    if (has(msg, 'error') || !object(msg.result) || msg.result.isError === true)
        return false;
    const content = msg.result.content;
    if (!Array.isArray(content))
        return false;
    for (const part of content) {
        if (!object(part) || part.type !== 'text' || typeof part.text !== 'string')
            continue;
        let body;
        try {
            body = JSON.parse(part.text);
        }
        catch {
            continue;
        }
        if (!object(body) || body.ok !== true || body.executed !== 1 ||
            !Array.isArray(body.results) || body.results.length !== 1)
            continue;
        const row = body.results[0];
        // The real host includes file (null if unsaved). A successful read-back
        // is the only event that can lift the reconnect gate.
        if (object(row) && row.name === 'project.info' && row.ok === true && row.local !== true &&
            object(row.result) && has(row.result, 'file'))
            return true;
    }
    return false;
}
function isAllowedBeforeRefresh(msg) {
    if (msg.method === 'tools/call') {
        if (!object(msg.params))
            return false;
        return msg.params.name === 'ae_status' || msg.params.name === 'ae_catalog' || isExplicitProjectInfo(msg);
    }
    // MCP protocol/discovery calls do not run AE edits. Unknown methods and
    // tools (including ae_doctor updates/feedback) fail closed until refresh.
    return ['ping', 'tools/list', 'resources/list', 'resources/templates/list', 'resources/read', 'prompts/list']
        .includes(String(msg.method));
}
export class RetainedStdioProxy {
    options;
    backend;
    generation = 0;
    pending = new Map();
    serverRequests = new Set();
    closeTimer;
    connecting = false;
    attempts = 0;
    closed = false;
    terminalCode;
    initParams;
    initInfo;
    outerInitialized = false;
    refreshRequired = false;
    outputBlocked = false;
    backendWriteBlocked = false;
    frontLines;
    constructor(options) {
        this.options = options;
        this.frontLines = new Lines(line => this.onFrontLine(line), () => {
            this.reply(rpcError(null, ERR_PROTOCOL, 'MCP message exceeds the retained proxy limit.'));
            this.close(1);
        });
        this.attach(options.initialSocket);
        options.input.on('data', this.onInput);
        options.input.once('end', this.onEnd);
        options.input.once('close', this.onEnd);
        options.input.once('error', this.onError);
        options.output.once('error', this.onError);
        options.output.on('drain', this.onOutputDrain);
        options.input.resume();
    }
    onInput = (chunk) => { if (!this.closed)
        this.frontLines.push(chunk); };
    onEnd = () => this.close(0);
    onError = () => this.close(1);
    onOutputDrain = () => {
        this.outputBlocked = false;
        this.backend?.socket.resume();
        if (!this.backendWriteBlocked && !this.closed)
            this.options.input.resume();
    };
    close(exitCode = 0) {
        if (this.closed)
            return;
        this.closed = true;
        clearTimeout(this.closeTimer);
        this.options.input.off('data', this.onInput);
        this.options.input.off('end', this.onEnd);
        this.options.input.off('close', this.onEnd);
        this.options.input.off('error', this.onError);
        this.options.output.off('drain', this.onOutputDrain);
        this.options.output.off('error', this.onError);
        this.options.input.pause();
        const backend = this.backend;
        this.backend = undefined;
        if (backend) {
            clearTimeout(backend.restoreTimer);
            backend.socket.destroy();
        }
        this.pending.clear();
        this.serverRequests.clear();
        this.options.onClose?.(exitCode);
    }
    log(message) { this.options.log?.(message); }
    reply(message) {
        if (this.closed)
            return;
        try {
            const ok = this.options.output.write(JSON.stringify(message) + '\n');
            if (!ok) {
                this.outputBlocked = true;
                this.backend?.socket.pause();
                this.options.input.pause();
            }
        }
        catch {
            this.close(1);
        }
    }
    /** Once attempted, the RPC is considered dispatched-uncertain if the
     * socket dies before its genuine reply; write buffering is NOT an ACK. */
    send(backend, msg) {
        if (this.closed || this.backend !== backend || backend.socket.destroyed)
            return false;
        try {
            if (!backend.socket.write(JSON.stringify(msg) + '\n')) {
                this.backendWriteBlocked = true;
                this.options.input.pause();
            }
            return true;
        }
        catch {
            this.disconnected(backend);
            return false;
        }
    }
    unavailable(id) {
        const code = this.terminalCode || 'AE_DAEMON_UNAVAILABLE';
        this.reply(rpcError(id, ERR_UNAVAILABLE, this.terminalCode
            ? 'The replacement AE daemon could not be safely authenticated or initialized. Restart the MCP connector with matching policy.'
            : 'The AE daemon is unavailable or reconnecting. This request was NOT dispatched. Retry explicitly after ae_status reports ready.', { code, executed: false, outcomeUnknown: false, reconnectPending: !this.terminalCode }));
    }
    onFrontLine(line) {
        if (!line || this.closed)
            return;
        let msg;
        try {
            msg = JSON.parse(line);
        }
        catch {
            this.reply(rpcError(null, -32700, 'Invalid JSON-RPC message.'));
            return;
        }
        if (!object(msg) || msg.jsonrpc !== '2.0') {
            this.reply(rpcError(null, -32600, 'Invalid JSON-RPC request.'));
            return;
        }
        const backend = this.backend;
        if (typeof msg.method !== 'string') {
            // Only responses to server requests from THIS generation may pass.
            if (backend?.state === 'ready' && idOf(msg.id) && this.serverRequests.delete(msg.id))
                this.send(backend, msg);
            return;
        }
        if (!has(msg, 'id')) {
            if (msg.method === 'notifications/initialized' && this.initInfo) {
                if (this.outerInitialized)
                    return;
                this.outerInitialized = true;
                if (backend?.state === 'await-initialized') {
                    backend.state = 'ready';
                    this.send(backend, msg);
                }
            }
            else if (backend?.state === 'ready') {
                if (msg.method === 'notifications/cancelled' &&
                    (!object(msg.params) || !idOf(msg.params.requestId) || !this.pending.has(msg.params.requestId)))
                    return;
                this.send(backend, msg);
            }
            // Disconnected notifications are intentionally dropped, never queued.
            return;
        }
        if (!idOf(msg.id)) {
            this.reply(rpcError(null, -32600, 'Invalid JSON-RPC request id.'));
            return;
        }
        const id = msg.id;
        if (!backend || backend.state === 'restoring') {
            this.unavailable(id);
            return;
        }
        const initialize = msg.method === 'initialize';
        if (initialize) {
            if (backend.state !== 'await-initialize' || this.initInfo ||
                [...this.pending.values()].some(p => p.initialize) || !object(msg.params)) {
                this.reply(rpcError(id, ERR_PROTOCOL, 'MCP initialize is already completed or in progress.'));
                return;
            }
            this.initParams = msg.params;
        }
        else if (backend.state !== 'ready') {
            this.reply(rpcError(id, ERR_PROTOCOL, 'MCP initialization is not complete.', { executed: false }));
            return;
        }
        if (this.refreshRequired && !initialize && !isAllowedBeforeRefresh(msg)) {
            this.reply(rpcError(id, ERR_REFRESH, 'After Effects restarted. Read ae_do with exactly one project.info operation before using any old item/layer IDs or issuing edits.', { code: 'AE_PROJECT_REFRESH_REQUIRED', executed: false, outcomeUnknown: false }));
            return;
        }
        if (this.pending.has(id)) {
            this.reply(rpcError(id, ERR_PROTOCOL, 'Duplicate in-flight JSON-RPC request id.'));
            return;
        }
        if (this.pending.size >= MAX_PENDING) {
            this.reply(rpcError(id, ERR_PROTOCOL, 'Too many in-flight MCP requests.', { executed: false }));
            return;
        }
        this.pending.set(id, { id, initialize, refresh: isExplicitProjectInfo(msg), generation: backend.generation });
        if (!this.send(backend, msg) && this.backend === backend)
            this.disconnected(backend);
    }
    attach(socket) {
        if (this.closed) {
            socket.destroy();
            return;
        }
        const backend = { socket, generation: ++this.generation,
            state: this.initInfo ? 'restoring' : 'await-initialize' };
        this.backend = backend;
        const lines = new Lines(line => this.onBackendLine(backend, line), () => {
            this.disconnected(backend, 'DAEMON_PROTOCOL_ERROR');
        });
        socket.on('data', chunk => lines.push(chunk));
        socket.on('drain', () => {
            if (this.backend !== backend || this.closed)
                return;
            this.backendWriteBlocked = false;
            if (!this.outputBlocked)
                this.options.input.resume();
        });
        socket.once('error', () => this.disconnected(backend));
        socket.once('close', () => this.disconnected(backend));
        socket.once('end', () => this.disconnected(backend));
        socket.resume();
        if (backend.state === 'restoring') {
            if (!this.initParams || !this.initInfo) {
                this.disconnected(backend, 'RECONNECT_NEGOTIATION_FAILED');
                return;
            }
            backend.restoreId = 'ae-retained-init-' + randomUUID();
            backend.restoreTimer = setTimeout(() => this.disconnected(backend), RESTORE_TIMEOUT_MS);
            backend.restoreTimer.unref();
            // This is a NEW protocol handshake, never a prior user request.
            const params = { ...this.initParams, protocolVersion: this.initInfo.protocolVersion };
            if (!this.send(backend, { jsonrpc: '2.0', id: backend.restoreId, method: 'initialize', params }) &&
                this.backend === backend)
                this.disconnected(backend);
        }
        else {
            this.attempts = 0;
        }
    }
    onBackendLine(backend, line) {
        if (!line || this.closed || this.backend !== backend)
            return;
        let msg;
        try {
            msg = JSON.parse(line);
        }
        catch {
            this.disconnected(backend, 'DAEMON_PROTOCOL_ERROR');
            return;
        }
        if (!object(msg) || msg.jsonrpc !== '2.0') {
            this.disconnected(backend, 'DAEMON_PROTOCOL_ERROR');
            return;
        }
        if (backend.state === 'restoring') {
            if (msg.id !== backend.restoreId || typeof msg.method === 'string')
                return;
            clearTimeout(backend.restoreTimer);
            const negotiated = parseInitializeResult(msg);
            if (!negotiated || !this.initInfo || negotiated.protocolVersion !== this.initInfo.protocolVersion ||
                !isDeepStrictEqual(negotiated.capabilities, this.initInfo.capabilities)) {
                this.disconnected(backend, 'RECONNECT_NEGOTIATION_FAILED');
                return;
            }
            backend.state = this.outerInitialized ? 'ready' : 'await-initialized';
            if (this.outerInitialized && !this.send(backend, { jsonrpc: '2.0', method: 'notifications/initialized' })) {
                if (this.backend === backend)
                    this.disconnected(backend);
                return;
            }
            this.attempts = 0;
            this.refreshRequired = true;
            if (this.outputBlocked)
                backend.socket.pause();
            this.log('DAEMON_RECONNECTED: retained MCP stdio; explicit project.info required.');
            return;
        }
        if (typeof msg.method === 'string') {
            if (backend.state !== 'ready')
                return;
            if (idOf(msg.id)) {
                if (this.serverRequests.size >= MAX_PENDING || this.serverRequests.has(msg.id)) {
                    this.send(backend, rpcError(msg.id, ERR_PROTOCOL, 'Server request capacity exceeded.'));
                    return;
                }
                this.serverRequests.add(msg.id);
            }
            this.reply(msg);
            return;
        }
        if (!idOf(msg.id))
            return;
        const entry = this.pending.get(msg.id);
        if (!entry || entry.generation !== backend.generation)
            return;
        this.pending.delete(msg.id);
        if (entry.initialize) {
            const info = parseInitializeResult(msg);
            if (info) {
                this.initInfo = info;
                backend.state = 'await-initialized';
            }
            else {
                this.initParams = undefined;
            }
        }
        else if (this.refreshRequired && entry.refresh && projectInfoSucceeded(msg)) {
            this.refreshRequired = false;
        }
        this.reply(msg);
    }
    disconnected(backend, terminalCode) {
        if (this.backend !== backend || this.closed)
            return;
        this.backend = undefined;
        clearTimeout(backend.restoreTimer);
        backend.socket.destroy();
        this.serverRequests.clear();
        if (this.initInfo)
            this.refreshRequired = true;
        this.terminalCode = terminalCode;
        // Do not keep the stdin paused by an old socket's write backpressure.
        this.backendWriteBlocked = false;
        if (!this.outputBlocked)
            this.options.input.resume();
        for (const entry of this.pending.values()) {
            this.reply(rpcError(entry.id, ERR_UNCERTAIN, 'The AE daemon disconnected before replying. Execution is UNKNOWN; no request will be replayed. Read back project.info and edited state before deciding what to do.', { code: 'AE_DAEMON_DISCONNECTED', executed: null, outcomeUnknown: true, retryable: false }));
        }
        this.pending.clear();
        this.log(terminalCode ? terminalCode + ': retained MCP proxy blocked.' :
            'DAEMON_DISCONNECTED: retained MCP stdio; no prior request will be replayed.');
        if (!terminalCode)
            this.scheduleReconnect();
    }
    scheduleReconnect() {
        if (this.closed || this.terminalCode || this.backend || this.connecting || this.closeTimer)
            return;
        const delay = Math.min(MAX_RECONNECT_DELAY_MS, (this.options.reconnectDelayMs ?? 350) * Math.pow(2, Math.min(this.attempts++, 5)));
        this.closeTimer = setTimeout(() => {
            this.closeTimer = undefined;
            void this.reconnect();
        }, delay);
        this.closeTimer.unref();
    }
    async reconnect() {
        if (this.closed || this.terminalCode || this.backend || this.connecting)
            return;
        this.connecting = true;
        try {
            const socket = await this.options.connect();
            if (this.closed || this.backend)
                socket.destroy();
            else
                this.attach(socket);
        }
        catch (error) {
            if (!this.closed && !this.options.isTransient(error)) {
                this.terminalCode = codeOf(error);
                this.log(this.terminalCode + ': reconnect authentication/policy failed; no requests dispatched.');
            }
        }
        finally {
            this.connecting = false;
            this.scheduleReconnect();
        }
    }
}
//# sourceMappingURL=retained-proxy.js.map
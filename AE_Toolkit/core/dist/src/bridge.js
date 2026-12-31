// Authenticated loopback WebSocket bridge (server side; the AE CEP panel connects OUT).
// Derived from Fansist/MCP @ 9f4e095 (MIT, Copyright (c) 2026 After Effects MCP contributors).
// Modifications by AE Toolkit:
//   1. Host/Origin validation on the upgrade request (DNS-rebinding guard);
//   2. automatic port election with fallback + persistence (never hardcode 3100),
//      plus a same-kind owner probe that refuses to fork a second bridge (AE-002);
//   3. timeout errors carry structured details; v0.2 distinguishes the phase
//      when the peer advertises the optional `ack` capability;
//   4. getPort() / getInfo() / getStats() for ae_status / ae_doctor;
//   5. v0.2: optional idempotencyKey forwarding, latency stats and jsonl audit log.
//   6. v0.2.2 dialog patch: AE_TIMEOUT / AE_NOT_CONNECTED carry a read-only external modal-dialog probe (dialog.ts).
import { attestAePeer, sameAeIdentity } from './ae-lifecycle.js';
import { createServer, get as httpGet } from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { CONFIG_PATH, FORBIDDEN_PORTS, persistConfig, readSharedConfig } from './config.js';
import { mergeHostApp } from './compatibility.js';
import { detectAeDialogs } from './dialog.js';
import { readTransport } from './headless.js';
import { BridgeError, } from './types.js';
const HISTORY = 200;
const HEARTBEAT_DEFAULTS = { intervalMs: 15_000, helloTimeoutMs: 8_000, missedPongs: 4, missedAppAcks: 10 };
const LIVE_CONNECT_WAIT_MS = 2_000;
export const MODAL_HINT = 'After Effects 正被模态弹窗阻塞（hwnd/class/尺寸见 details.dialog），命令很可能未执行，不要盲目重发。处理：① 人工关闭该弹窗后重试；② 若是启动阶段的「崩溃修复选项」(可见 #32770、主窗口隐藏)，可用 ae_do { operations:[{ op:"dialog.dismiss", args:{hwnd} }], confirm:true }，需先在 AE 面板「窗口 > 扩展 > 帧伴 FrameMate > 安全设置」打开开关（或设环境变量 AE_TK_ALLOW_DIALOG_DISMISS=1，状态见 ae_status.settings.dialogDismiss）；该 op 有严格白名单，不会点按钮或结束进程。见 docs/DIALOG_HANDLING.md。';
const EVENT_LOG = process.env.AE_TK_EVENT_LOG === '0' ? undefined
    : process.env.AE_TK_EVENT_LOG || join(dirname(CONFIG_PATH), 'events.jsonl');
export class AeBridge {
    config;
    dialogProbe;
    heartbeatOptions;
    updating = false;
    update = async (action) => (await import('./updater.js')).runUpdate(action);
    async handleUpdate(ws, id, action) {
        const reply = (data) => {
            if (ws !== this.client || ws.readyState !== WebSocket.OPEN)
                return;
            ws.send(JSON.stringify({ ...data, type: 'update.result', id }), () => { });
        };
        if (this.updating)
            return reply({ ok: false, message: '正在处理上一条更新请求。' });
        this.updating = true;
        try {
            reply(await this.update(action));
        }
        catch {
            reply({ ok: false, message: '更新未完成，请检查网络、仓库权限和安装目录。' });
        }
        finally {
            this.updating = false;
        }
    }
    http;
    wss;
    client;
    hello;
    expectedAeIdentity;
    aeIdentityVerified = true;
    setAeIdentityVerified(verified) { this.aeIdentityVerified = verified; }
    peerIdentityProbe = attestAePeer;
    pendingIdentitySockets = new Set();
    setExpectedAeIdentity(identity, peerProbe = attestAePeer) {
        this.expectedAeIdentity = { ...identity };
        this.peerIdentityProbe = peerProbe;
    }
    connectedAt;
    liveProjectContext = null;
    liveWaiters = new Set();
    pending = new Map();
    // Bounded diagnostics only; a timeout is not cancellation of AE evalScript.
    uncertainRecent = new Map();
    uncertainHeavy = new Map();
    heartbeat;
    helloTimer;
    pendingPing = null;
    pendingAppPing = null;
    missedPongs = 0;
    missedAppAcks = 0;
    lastPongAt = null;
    lastAckAt = null;
    lastDisconnect = null;
    lastHeartbeatTick = 0;
    waitingForOwnerPort;
    samples = [];
    counters = { completed: 0, failed: 0, timedOut: 0, replayed: 0 };
    headless;
    // P1 fix (auto only): once a command succeeds, pin this process to that
    // transport so a CEP panel connecting mid-session cannot silently redirect
    // later commands to a different AE project (item ids/state do NOT carry over).
    pinnedTransport = null;
    lastResolved = null;
    constructor(config, dialogProbe, heartbeatOptions = HEARTBEAT_DEFAULTS) {
        this.config = config;
        this.dialogProbe = dialogProbe;
        this.heartbeatOptions = heartbeatOptions;
    }
    /** Injected by server.ts. Keeps tools.ts unchanged: execute() decides the transport. */
    setHeadless(h) { this.headless = h; }
    getHeadlessStatus() { return this.headless?.status ?? null; }
    getTransport() { return readTransport(); }
    /** What the LAST SUCCESSFUL auto command really used. null before any command.
     *  Forced live/headless never record here (they bypass pin + fail-closed). */
    getResolvedTransport() {
        return this.lastResolved ? { ...this.lastResolved } : null;
    }
    /** The transport locked for this auto session, or null (no command yet / forced mode). */
    getPinnedTransport() { return this.pinnedTransport; }
    /** Latest observation from the connected AE host. A new socket starts unknown. */
    getLiveProjectContext() {
        return this.isConnected() && this.liveProjectContext ? { ...this.liveProjectContext } : null;
    }
    requireSelectionSupport() {
        if (this.getTransport() === 'headless') {
            throw new BridgeError('OP_REQUIRES_UI', 'selection.get 读取前台 AE 时间线，后台模式没有当前选择。', { executed: false });
        }
        if (this.isConnected() && !this.hello?.capabilities.includes('selection.get')) {
            throw new BridgeError('SELECTION_UNAVAILABLE', '当前运行的面板尚不支持 selection.get。下次启动 AE 并加载 v0.2.5 后即可读取。', { executed: false });
        }
    }
    requireCapability(required) {
        const capabilities = typeof required === 'string' ? [required] : required;
        if (this.getTransport() === 'headless') {
            throw new BridgeError('OP_REQUIRES_UI', `${capabilities.join(', ')} 需要已连接的 After Effects 界面。`, { executed: false });
        }
        const capability = capabilities.find(name => !this.hello?.capabilities.includes(name));
        if (capability) {
            throw new BridgeError('OP_UNSUPPORTED', `当前 AE 扩展不支持 ${capability}，请更新扩展。`, { capability, executed: false });
        }
    }
    /** Give a CEP service started before MCP enough time to discover the listener. */
    async waitForLive(timeoutMs = this.config.requestTimeoutMs, signal) {
        const checkCancelled = () => {
            if (signal?.aborted)
                throw new BridgeError('SESSION_CANCELLED', '调用已取消，操作未下发。', { executed: false });
        };
        checkCancelled();
        if (this.isConnected())
            return;
        if (this.waitingForOwnerPort !== undefined)
            throw this.ownerError(this.waitingForOwnerPort);
        const waitMs = this.http?.listening ? Math.max(0, Math.min(timeoutMs, LIVE_CONNECT_WAIT_MS)) : 0;
        if (waitMs > 0) {
            await new Promise((resolve) => {
                const done = () => {
                    clearTimeout(timer);
                    this.liveWaiters.delete(done);
                    signal?.removeEventListener('abort', done);
                    resolve();
                };
                const timer = setTimeout(done, waitMs);
                this.liveWaiters.add(done);
                signal?.addEventListener('abort', done, { once: true });
            });
            checkCancelled();
            if (this.isConnected())
                return;
        }
        const extra = await this.dialogDetails();
        checkCancelled();
        const d = extra.dialog;
        const note = d?.modal ? ' ' + MODAL_HINT : d?.blockedByDialogCandidate
            ? ' AfterFX.exe has no main window yet but other visible windows exist (possible startup/crash-repair dialog; see details.dialog).' : '';
        throw new BridgeError('AE_NOT_CONNECTED', 'AE 界面桥未连接，操作尚未下发。请先打开 After Effects 和目标工程，在「窗口 > 扩展 > 帧伴 FrameMate」确认「已连接」，必要时点击重连。请勿用 AfterFX -r 或后台脚本读取当前界面工程：存在多实例时可能命中其他工程。确需无人值守的批量处理才显式设置 AE_TK_TRANSPORT=headless。' + note, { ...extra, executed: false, transport: 'live', connectionWaitMs: waitMs });
    }
    projectPathFor(t) {
        if (t === 'live')
            return this.getLiveProjectContext()?.path ?? null;
        const p = this.headless?.status?.projectPath;
        return typeof p === 'string' ? p : null; // never invent a path
    }
    /** auto ONLY. Called ONLY after a command SUCCEEDS. Records the real route and,
     *  on the first success, pins the session. Failures/timeouts/fallback never call this. */
    commitResolution(t) {
        this.lastResolved = { transport: t, projectPath: this.projectPathFor(t), at: new Date().toISOString() };
        if (this.pinnedTransport === null)
            this.pinnedTransport = t;
    }
    /** Read-only external dialog probe; never throws. Result goes into BridgeError details. */
    async dialogDetails() {
        try {
            const report = await detectAeDialogs(this.dialogProbe);
            return { dialog: JSON.parse(JSON.stringify(report)) };
        }
        catch (e) {
            return { dialogProbeError: e instanceof Error ? e.message : String(e) };
        }
    }
    /** Reject any non-loopback Host and any web Origin that is not loopback / file:// / null.
     *  The CEP panel runs from a file:// extension, so those origins are allowed. */
    assertLoopbackRequest(req) {
        const host = (req.headers.host || '').toLowerCase();
        const colon = host.lastIndexOf(':');
        const port = colon > 0 ? host.slice(colon + 1) : '';
        const allowed = [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`];
        if (!allowed.includes(host)) {
            throw new BridgeError('HOST_REJECTED', `Refusing non-loopback Host header: ${host || '(missing)'}`);
        }
        const origin = req.headers.origin;
        if (origin && origin !== 'null' && !/^file:\/\//i.test(origin)) {
            let hostname = '';
            try {
                hostname = new URL(origin).hostname;
            }
            catch {
                throw new BridgeError('ORIGIN_REJECTED', 'Malformed Origin header');
            }
            if (!['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) {
                throw new BridgeError('ORIGIN_REJECTED', `Refusing non-loopback Origin: ${origin}`);
            }
        }
    }
    listenOn(port) {
        return new Promise((resolve, reject) => {
            const server = this.http;
            if (!server) {
                reject(new Error('HTTP server not initialized'));
                return;
            }
            const onError = (error) => { server.off('error', onError); reject(error); };
            server.once('error', onError);
            server.listen(port, this.config.host, () => { server.off('error', onError); resolve(); });
        });
    }
    /** True only when the port is served by ANOTHER AE Toolkit bridge.
     *  A plain TCP/HTTP occupant returns false, so the existing P03/P04 port
     *  fallback behaviour is preserved. AE-002: when a second same-kind server
     *  quietly elected another port and rewrote the shared config.json, the CEP
     *  panel and this MCP client ended up talking to different instances. */
    isSiblingBridge(port) {
        return new Promise((resolve) => {
            // A probe must NEVER be able to hang bridge startup (an unrelated TCP
            // occupant may accept the connection and never answer). Hard deadline.
            let settled = false;
            let req;
            const finish = (value) => {
                if (settled)
                    return;
                settled = true;
                clearTimeout(guard);
                resolve(value);
            };
            const guard = setTimeout(() => { try {
                req?.destroy();
            }
            catch { /* ignore */ } finish(false); }, 600);
            req = httpGet({ hostname: this.config.host, port, path: '/health', timeout: 400 }, (res) => {
                let raw = '';
                res.setEncoding('utf8');
                res.on('data', (chunk) => {
                    raw += chunk;
                    if (raw.length > 4096) {
                        try {
                            req?.destroy();
                        }
                        catch { /* ignore */ }
                        finish(false);
                    }
                });
                res.on('end', () => {
                    try {
                        const body = JSON.parse(raw);
                        finish(res.statusCode === 200 && body.ok === true
                            && typeof body.connected === 'boolean' && body.stats !== undefined);
                    }
                    catch {
                        finish(false);
                    }
                });
            });
            req.on('timeout', () => { try {
                req?.destroy();
            }
            catch { /* ignore */ } finish(false); });
            req.on('error', () => finish(false));
        });
    }
    async start() {
        if (this.http)
            return;
        this.http = createServer((req, res) => {
            if (req.url === '/health' && req.method === 'GET') {
                res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
                res.end(JSON.stringify({ ok: true, connected: this.isConnected(), port: this.config.port, stats: this.getStats(), heartbeat: this.getInfo().heartbeat }));
                return;
            }
            res.writeHead(404).end();
        });
        this.wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024, perMessageDeflate: false });
        this.http.on('upgrade', (req, socket, head) => {
            try {
                this.assertLoopbackRequest(req);
                const url = new URL(req.url || '/', 'http://127.0.0.1');
                const supplied = Buffer.from(url.searchParams.get('token') || '');
                const expected = Buffer.from(this.config.token);
                const valid = url.pathname === '/bridge'
                    && supplied.length === expected.length
                    && timingSafeEqual(supplied, expected);
                if (!valid) {
                    socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
                    socket.destroy();
                    return;
                }
                const serverAtUpgrade = this.wss;
                const httpAtUpgrade = this.http;
                const upgrade = () => {
                    if (socket.destroyed || !serverAtUpgrade || this.wss !== serverAtUpgrade ||
                        this.http !== httpAtUpgrade || !httpAtUpgrade?.listening) {
                        socket.destroy();
                        return;
                    }
                    serverAtUpgrade.handleUpgrade(req, socket, head, (ws) => serverAtUpgrade.emit('connection', ws, req));
                };
                if (!this.expectedAeIdentity) {
                    upgrade();
                    return;
                }
                // Token authentication alone is not the AE process identity. Verify
                // the real peer OS PID and AE ancestry before exposing any command
                // endpoint, including when upgrading an already-running old CEP.
                if (this.pendingIdentitySockets.size >= 4) {
                    socket.destroy();
                    return;
                }
                this.pendingIdentitySockets.add(socket);
                const expectedIdentity = this.expectedAeIdentity;
                const guard = setTimeout(() => socket.destroy(), 7000);
                const cleanup = () => { clearTimeout(guard); this.pendingIdentitySockets.delete(socket); };
                socket.once('close', cleanup);
                socket.once('error', () => socket.destroy());
                void this.peerIdentityProbe(req.socket.localPort ?? 0, req.socket.remotePort ?? 0, expectedIdentity)
                    .then(ok => {
                    if (socket.destroyed)
                        return;
                    if (!ok || !sameAeIdentity(expectedIdentity, this.expectedAeIdentity)) {
                        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
                        socket.destroy();
                        return;
                    }
                    cleanup();
                    upgrade();
                }, () => socket.destroy())
                    .catch(() => socket.destroy())
                    .finally(cleanup);
            }
            catch {
                socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
                socket.destroy();
            }
        });
        this.wss.on('connection', (ws) => this.acceptClient(ws));
        // Check the published owner even if this process was given a different
        // port preference: a healthy owner must not lose its CEP peer.
        const shared = readSharedConfig();
        const published = shared.host === this.config.host && typeof shared.port === 'number' && this.isCandidatePort(shared.port)
            ? shared.port : undefined;
        if (published !== undefined && published !== this.config.port && await this.isSiblingBridge(published)) {
            await this.close();
            throw this.ownerError(published);
        }
        const candidates = Array.from(new Set([this.config.port, ...this.config.portCandidates])).filter((port) => this.isCandidatePort(port));
        let last;
        for (const port of candidates) {
            try {
                await this.listenOn(port);
            }
            catch (error) {
                last = error;
                if (error.code !== 'EADDRINUSE') {
                    await this.close();
                    throw error;
                }
                if (await this.isSiblingBridge(port)) {
                    await this.close();
                    throw this.ownerError(port);
                }
                continue;
            }
            try {
                // The last time we read the file it might not have existed yet. A
                // simultaneous starter on another port may now have published itself.
                const sibling = readSharedConfig();
                if (sibling.host === this.config.host && typeof sibling.port === 'number' && this.isCandidatePort(sibling.port)
                    && sibling.port !== port && await this.isSiblingBridge(sibling.port))
                    throw this.ownerError(sibling.port);
                this.config.port = port;
                persistConfig(this.config, port);
            }
            catch (error) {
                await this.close();
                throw error;
            }
            this.startHeartbeat();
            return;
        }
        await this.close();
        throw new BridgeError('PORT_EXHAUSTED', `All bridge ports in use: ${candidates.join(', ')}`, { lastError: String(last) });
    }
    isCandidatePort(port) {
        return Number.isInteger(port) && port >= 1024 && port <= 65535 && !FORBIDDEN_PORTS.includes(port);
    }
    ownerError(port) {
        return new BridgeError('BRIDGE_ALREADY_OWNED', `端口 ${port} 已有一个 AE Toolkit 桥接实例。为避免改错工程，本实例等待原连接退出，不会抢占或改写连接配置。`, { port, configPath: CONFIG_PATH, executed: false });
    }
    get supportsAck() { return !!this.hello?.capabilities?.includes('ack'); }
    get supportsHeartbeat() { return !!this.hello?.capabilities?.includes('heartbeat'); }
    startHeartbeat() {
        const opts = this.heartbeatOptions;
        this.lastHeartbeatTick = performance.now();
        this.heartbeat = setInterval(() => {
            const now = performance.now();
            const delayed = now - this.lastHeartbeatTick > opts.intervalMs * 2.5;
            this.lastHeartbeatTick = now;
            const ws = this.client;
            if (ws?.readyState !== WebSocket.OPEN || !this.hello)
                return;
            // When the whole computer/Node was suspended, give the peer a fresh
            // window rather than charging the delayed callback as missed probes.
            if (delayed) {
                this.pendingPing = this.pendingAppPing = null;
                this.missedPongs = this.missedAppAcks = 0;
            }
            if (this.pendingPing && ++this.missedPongs >= opts.missedPongs) {
                this.terminateClient(ws, 'websocket-heartbeat-timeout');
                return;
            }
            if (this.pendingAppPing && ++this.missedAppAcks >= opts.missedAppAcks) {
                this.terminateClient(ws, 'application-heartbeat-timeout');
                return;
            }
            // Keep the outstanding nonce across retries. A delayed valid reply
            // must remain usable even if it arrives during the next tick.
            this.pendingPing ??= randomUUID();
            ws.ping(this.pendingPing, false, (error) => { if (error)
                this.terminateClient(ws, 'ping-send-failed'); });
            this.sendAppHeartbeat(ws);
        }, opts.intervalMs);
        this.heartbeat.unref();
    }
    sendAppHeartbeat(ws) {
        if (!this.supportsHeartbeat || ws !== this.client || ws.readyState !== WebSocket.OPEN)
            return;
        this.pendingAppPing ??= randomUUID();
        ws.send(JSON.stringify({ type: 'heartbeat', nonce: this.pendingAppPing }), (error) => {
            if (error)
                this.terminateClient(ws, 'heartbeat-send-failed');
        });
    }
    clearClient(ws, code, reason) {
        if (ws !== this.client)
            return;
        clearTimeout(this.helloTimer);
        this.helloTimer = undefined;
        this.client = undefined;
        this.hello = undefined;
        this.connectedAt = undefined;
        this.liveProjectContext = null;
        this.pendingPing = this.pendingAppPing = null;
        this.missedPongs = this.missedAppAcks = 0;
        this.lastPongAt = this.lastAckAt = null;
        this.lastDisconnect = { code, reason, at: new Date().toISOString() };
        this.logEvent({ event: 'bridge_disconnected', code, reason });
        this.rejectAll('AE_DISCONNECTED', 'AE 连接已断开，命令可能已执行；请先回读确认，不要盲目重发。');
    }
    terminateClient(ws, reason) {
        if (ws !== this.client)
            return;
        this.clearClient(ws, null, reason);
        ws.terminate();
    }
    acceptClient(ws) {
        ws.on('error', () => this.terminateClient(ws, 'websocket-error'));
        // A second AE window or stale CEP service must not steal a healthy link.
        if (this.client?.readyState === WebSocket.OPEN) {
            ws.close(4001, 'Another After Effects session owns the bridge');
            return;
        }
        if (this.client)
            this.terminateClient(this.client, 'previous-socket-closing');
        this.client = ws;
        this.liveProjectContext = null;
        this.helloTimer = setTimeout(() => this.terminateClient(ws, 'hello-timeout'), this.heartbeatOptions.helloTimeoutMs);
        this.helloTimer.unref();
        ws.on('pong', (payload) => {
            if (ws !== this.client || !this.pendingPing || payload.toString() !== this.pendingPing)
                return;
            this.pendingPing = null;
            this.missedPongs = 0;
            this.lastPongAt = new Date().toISOString();
        });
        ws.on('message', (data, binary) => {
            if (ws !== this.client || ws.readyState !== WebSocket.OPEN)
                return;
            if (binary) {
                ws.close(1003, 'Text JSON only');
                return;
            }
            this.onMessage(ws, data.toString());
        });
        ws.on('close', (code) => this.clearClient(ws, code, 'websocket-close'));
    }
    onMessage(ws, raw) {
        if (ws !== this.client || ws.readyState !== WebSocket.OPEN)
            return;
        let message;
        try {
            message = JSON.parse(raw);
        }
        catch {
            ws.close(1007, 'Invalid JSON');
            return;
        }
        if (!message || typeof message !== 'object') {
            ws.close(1007, 'Invalid message');
            return;
        }
        if (message.type === 'hello') {
            if (message.protocolVersion !== 1 || typeof message.app?.name !== 'string' || !message.app.name) {
                ws.close(1002, 'Unsupported bridge protocol');
                return;
            }
            if (this.expectedAeIdentity && message.aeIdentity !== undefined && !sameAeIdentity(this.expectedAeIdentity, message.aeIdentity)) {
                ws.close(4003, 'AE lifecycle identity mismatch');
                return;
            }
            const wasHeartbeat = this.supportsHeartbeat;
            this.hello = { ...message, app: mergeHostApp(this.hello?.app, message.app, false), capabilities: Array.isArray(message.capabilities) ? message.capabilities.filter((c) => typeof c === 'string') : [] };
            clearTimeout(this.helloTimer);
            this.helloTimer = undefined;
            this.connectedAt ??= new Date().toISOString();
            if (this.supportsHeartbeat && !wasHeartbeat)
                this.sendAppHeartbeat(ws);
            if (!this.supportsHeartbeat) {
                this.pendingAppPing = null;
                this.missedAppAcks = 0;
                this.lastAckAt = null;
            }
            for (const ready of this.liveWaiters)
                ready();
            return;
        }
        if (!this.hello)
            return;
        if (message.type === 'update.request') {
            const { id, action } = message;
            if (typeof id === 'string' && id.length > 0 && id.length <= 128 && (action === 'check' || action === 'install')) {
                void this.handleUpdate(ws, id, action).catch(() => { });
            }
            return;
        }
        if (message.type === 'heartbeat_ack') {
            if (this.supportsHeartbeat && this.pendingAppPing && message.nonce === this.pendingAppPing) {
                this.pendingAppPing = null;
                this.missedAppAcks = 0;
                this.lastAckAt = new Date().toISOString();
            }
            return;
        }
        if (message.type === 'ack') {
            // Only trust pickup acknowledgements from peers that advertised the
            // capability in hello. Otherwise a stray frame would fabricate RUNNING.
            if (!this.supportsAck)
                return;
            const p = this.pending.get(message.id);
            if (p && p.phase !== 'RUNNING')
                p.phase = 'RUNNING';
            return;
        }
        if (message.type !== 'response' || typeof message.id !== 'string')
            return;
        const pending = this.pending.get(message.id);
        if (!pending) {
            // A response arriving after timeout/disconnect is valuable evidence:
            // it proves the AE side DID execute the command. Never silently drop it.
            this.uncertainRecent.delete(message.id);
            this.uncertainHeavy.delete(message.id);
            this.logEvent({ event: 'late_response', id: message.id, operation: 'unknown', ok: message.ok, phase: 'UNKNOWN', replayed: false });
            return;
        }
        clearTimeout(pending.timer);
        this.pending.delete(message.id);
        // A completed serialized read barrier after timeout proves the previous
        // host eval has returned. It does not prove whether its edits succeeded.
        if (message.ok && pending.operation === 'project.info')
            for (const [id, at] of this.uncertainHeavy)
                if (at <= pending.startedAt)
                    this.uncertainHeavy.delete(id);
        if (pending.operation === 'project.info' && message.ok && message.result && typeof message.result === 'object' && !Array.isArray(message.result)) {
            this.hello.app = mergeHostApp(this.hello.app, message.result.app, true);
        }
        const projectContext = this.readProjectContext(message, pending.operation);
        if (projectContext)
            this.liveProjectContext = projectContext;
        this.finish(pending, message.ok, pending.phase, message.idempotentReplay === true);
        if (message.ok)
            pending.resolve(message.result ?? null, projectContext);
        else
            pending.reject(new BridgeError(message.error?.code || 'AE_ERROR', message.error?.message || 'After Effects command failed', message.error?.details));
    }
    readProjectContext(message, operation) {
        const context = message.projectContext;
        if (context && (typeof context.path === 'string' || context.path === null)) {
            if (typeof context.token === 'string' && context.token)
                return { path: context.path, token: context.token };
            if (context.token === undefined)
                return { path: context.path };
        }
        if (operation !== 'project.info' || !message.ok || typeof message.result !== 'object'
            || !message.result || Array.isArray(message.result))
            return null;
        const { file } = message.result;
        return typeof file === 'string' || file === null ? { path: file } : null;
    }
    logEvent(entry) {
        if (!EVENT_LOG)
            return;
        try {
            appendFileSync(EVENT_LOG, JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n', 'utf8');
        }
        catch { /* audit log is best-effort; never break the command path */ }
    }
    finish(p, ok, phase, replayed) {
        const durationMs = Date.now() - p.startedAt;
        this.samples.push({ operation: p.operation, durationMs, ok, phase });
        if (this.samples.length > HISTORY)
            this.samples.shift();
        if (ok)
            this.counters.completed += 1;
        else
            this.counters.failed += 1;
        if (replayed)
            this.counters.replayed += 1;
        this.logEvent({
            event: 'response', id: p.id, operation: p.operation, durationMs, ok, phase, replayed,
            idempotencyKey: p.idempotencyKey || null,
        });
    }
    async execute(operation, args, timeoutMs = this.config.requestTimeoutMs, options = {}) {
        if (this.expectedAeIdentity && !this.aeIdentityVerified) {
            throw new BridgeError('AE_LIFECYCLE_IDENTITY_UNVERIFIED', 'AE process identity probe temporarily unavailable; no operation sent. Retry after status recovers.', { executed: false });
        }
        const transport = readTransport();
        const headless = this.headless;
        if (transport === 'headless') {
            if (options.requiredCapability)
                this.requireCapability(options.requiredCapability);
            if (!headless?.status.enabled) {
                const reason = headless?.status.reason ?? (headless ? 'disabled' : 'executor not configured');
                throw new BridgeError('HEADLESS_UNAVAILABLE', `headless transport unavailable: ${reason}`, { reason });
            }
            return headless.execute(operation, args, timeoutMs, options);
        }
        // v0.2.3 (user decision 2026-11-30): auto is GUI/live ONLY. A hidden
        // AfterFX.com must never be started implicitly -- the artist wants to see
        // the change on the layer they are editing, and a silent background AE is
        // both invisible and slow. Headless is available ONLY when explicitly
        // requested via AE_TK_TRANSPORT=headless. Forced live/headless keep their
        // routing untouched and are never subject to pinning or switch checks.
        const autoPin = transport === 'auto';
        if (autoPin) {
            // With auto there is exactly one legal route, so a pin can only ever be
            // 'live'. The check remains as a guard against a stale/foreign pin value.
            const desired = 'live';
            if (this.pinnedTransport !== null && desired !== this.pinnedTransport) {
                const pinnedProject = this.projectPathFor(this.pinnedTransport);
                const desiredProject = this.projectPathFor(desired);
                throw new BridgeError('TRANSPORT_SWITCH_BLOCKED', `AE_TK_TRANSPORT=auto 已将本会话锁定到 ${this.pinnedTransport} 通路（目标工程 ${pinnedProject ?? 'GUI 工程，需 project.info 才能确定'}）；当前连接状态解析出的目标通路为 ${desired}（目标工程 ${desiredProject ?? 'GUI 工程，需 project.info 才能确定'}）。两个工程的 item id 与状态互不迁移，静默切路会造成状态漂移，因此拒绝执行、绝不自动切换。请显式设置 AE_TK_TRANSPORT=live 或 AE_TK_TRANSPORT=headless 后重启服务，或新开一个会话重置锁定。`, { pinned: this.pinnedTransport, desired, pinnedProject, desiredProject });
            }
        }
        if (!this.isConnected())
            await this.waitForLive(timeoutMs, options.signal);
        if (this.expectedAeIdentity && !this.aeIdentityVerified) {
            throw new BridgeError('AE_LIFECYCLE_IDENTITY_UNVERIFIED', 'AE identity probe unavailable; no operation sent.', { executed: false });
        }
        if (options.signal?.aborted)
            throw new BridgeError('SESSION_CANCELLED', '调用已取消，操作未下发。', { executed: false });
        const ws = this.client;
        if (!ws || ws.readyState !== WebSocket.OPEN || !this.hello) {
            throw new BridgeError('AE_NOT_CONNECTED', 'AE 界面桥已断开，操作未下发。', { executed: false, transport: 'live' });
        }
        if (options.requiredCapability)
            this.requireCapability(options.requiredCapability);
        if (operation === 'selection.get' || (operation === 'batch.execute' && Array.isArray(args.commands)
            && args.commands.some(c => c && typeof c === 'object' && !Array.isArray(c) && c.operation === 'selection.get'))) {
            this.requireSelectionSupport();
        }
        // Shared backpressure: prevent unbounded CEP task buildup, and never
        // enqueue more rendering while a prior heavy evaluation may still run.
        if (this.pending.size >= 16)
            throw new BridgeError('AE_QUEUE_FULL', 'AE has 16 outstanding commands; wait or read status before retrying.', { executed: false });
        if ((operation === 'frame.preview' || operation === 'render.start') &&
            (this.uncertainHeavy.size || [...this.pending.values()].some(p => p.operation === 'frame.preview' || p.operation === 'render.start')))
            throw new BridgeError('AE_HEAVY_BUSY', 'A preview/render is running or its outcome is unknown. Wait for completion; after timeout read project.info to establish a serialized recovery barrier.', { executed: false });
        const expectedProject = options.expectedProject;
        if (expectedProject?.token && !this.hello.capabilities.includes('projectContext') && !this.liveProjectContext?.token) {
            throw new BridgeError('PROJECT_CHANGED', '当前 AE 连接无法验证之前读取的工程。请重新读取工程上下文后再继续。');
        }
        const id = randomUUID();
        const command = { id, type: 'command', operation, args, timeoutMs, deadlineAt: Date.now() + timeoutMs };
        if (options.idempotencyKey)
            command.idempotencyKey = options.idempotencyKey;
        if (expectedProject)
            command.expectedProject = expectedProject;
        const phase = this.supportsAck ? 'NOT_PICKED_UP' : 'UNKNOWN';
        return new Promise((resolve, reject) => {
            // P1 fix: pin/record ONLY when the live promise RESOLVES. Every reject
            // path (timeout, AE_ERROR, send_failed, disconnect) uses `reject` directly
            // and never reaches `succeed`, so a failed command never pins the session.
            const succeed = (value, projectContext) => {
                if (autoPin)
                    this.commitResolution('live');
                if (projectContext) {
                    try {
                        options.onProjectContext?.({ ...projectContext });
                    }
                    catch { /* An observer must not change the outcome of an executed command. */ }
                }
                resolve(value);
            };
            const timer = setTimeout(() => {
                void (async () => {
                    const p = this.pending.get(id);
                    this.pending.delete(id);
                    this.counters.timedOut += 1;
                    this.samples.push({ operation, durationMs: timeoutMs, ok: false, phase: p?.phase ?? phase });
                    if (this.samples.length > HISTORY)
                        this.samples.shift();
                    const finalPhase = p?.phase ?? phase;
                    if (operation === 'frame.preview' || operation === 'render.start')
                        this.uncertainHeavy.set(id, Date.now());
                    if (finalPhase !== 'NOT_PICKED_UP') {
                        this.uncertainRecent.set(id, Date.now());
                        if (this.uncertainRecent.size > HISTORY)
                            this.uncertainRecent.delete(this.uncertainRecent.keys().next().value);
                    }
                    this.logEvent({
                        event: 'timeout', id, operation, durationMs: timeoutMs, ok: false, phase: finalPhase,
                        replayed: false, idempotencyKey: options.idempotencyKey || null,
                    });
                    const hint = finalPhase === 'RUNNING'
                        ? 'AE confirmed pickup; the command MAY have been applied. Do NOT blindly retry. Retry with the SAME idempotencyKey or read state back with ae_verify.'
                        : finalPhase === 'NOT_PICKED_UP'
                            ? 'AE never acknowledged pickup. The command was likely not applied, but this is not proof. Read state back with ae_verify before retrying.'
                            : 'This peer has no ack capability (wire v1). Cannot distinguish "not picked up" from "still running". Do NOT assume the command was not executed.';
                    const extra = await this.dialogDetails();
                    const modal = extra.dialog?.modal === true;
                    reject(new BridgeError('AE_TIMEOUT', `After Effects did not complete ${operation} within ${timeoutMs}ms`, {
                        operation, timeoutMs, phase: finalPhase,
                        idempotencyKey: options.idempotencyKey || null,
                        hint: modal ? MODAL_HINT : hint,
                        ...(modal ? { originalHint: hint } : {}),
                        ...extra,
                    }));
                })();
            }, timeoutMs);
            timer.unref();
            const pending = {
                id, resolve: succeed, reject, timer, operation, startedAt: Date.now(), phase,
                idempotencyKey: options.idempotencyKey,
            };
            this.pending.set(id, pending);
            ws.send(JSON.stringify(command), (error) => {
                if (!error || this.pending.get(id) !== pending)
                    return;
                clearTimeout(timer);
                this.pending.delete(id);
                this.finish(pending, false, pending.phase, false);
                reject(new BridgeError('BRIDGE_SEND_FAILED', error.message, this.interruptedDetails(pending)));
                this.terminateClient(ws, 'command-send-failed');
            });
        });
    }
    getInfo() {
        const connected = this.isConnected();
        // Recent outcome uncertainty is informational, expires from status after
        // 15 min; receipt/idempotency and read-back rules still apply.
        const now = Date.now();
        for (const [id, at] of this.uncertainRecent)
            if (now - at > 15 * 60_000)
                this.uncertainRecent.delete(id);
        const requests = [...this.pending.values()];
        const info = {
            work: {
                state: !connected ? 'offline' : requests.length ? 'busy' : (this.uncertainRecent.size || this.uncertainHeavy.size) ? 'outcomeUnknown' : 'idle',
                pending: requests.length, pickedUp: requests.filter(p => p.phase === 'RUNNING').length,
                oldestPendingMs: requests.length ? Math.max(...requests.map(p => now - p.startedAt)) : null,
                uncertainRecent: this.uncertainRecent.size, heavyBlocked: this.uncertainHeavy.size > 0,
            },
            connected, capabilities: this.hello?.capabilities || [],
            heartbeat: {
                mode: !connected ? 'offline' : this.supportsHeartbeat ? 'application' : 'websocket',
                lastPongAt: this.lastPongAt, lastAckAt: this.lastAckAt, lastDisconnect: this.lastDisconnect,
            },
        };
        if (this.waitingForOwnerPort !== undefined)
            info.ownership = { state: 'waiting', port: this.waitingForOwnerPort };
        if (this.expectedAeIdentity)
            info.aeLifecycle = { ...this.expectedAeIdentity, verified: this.aeIdentityVerified };
        if (this.connectedAt)
            info.connectedAt = this.connectedAt;
        if (this.hello?.app)
            info.afterEffects = this.hello.app;
        if (this.hello?.extensionVersion)
            info.extensionVersion = this.hello.extensionVersion;
        if (this.hello)
            info.wireFeatures = { ack: this.supportsAck, idempotency: !!this.hello.capabilities?.includes('idempotency') };
        return info;
    }
    getStats() {
        const sorted = this.samples.map((s) => s.durationMs).sort((a, b) => a - b);
        const at = (q) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : null;
        return {
            completed: this.counters.completed,
            failed: this.counters.failed,
            timedOut: this.counters.timedOut,
            replayed: this.counters.replayed,
            p50Ms: at(0.5),
            p95Ms: at(0.95),
            last: this.samples.slice(-10),
        };
    }
    setWaitingForOwner(port) { this.waitingForOwnerPort = port; }
    getPort() { return this.waitingForOwnerPort ?? this.config.port; }
    isConnected() { return this.client?.readyState === WebSocket.OPEN && !!this.hello; }
    interruptedDetails(pending) {
        return { operation: pending.operation, phase: pending.phase, idempotencyKey: pending.idempotencyKey ?? null,
            executionUncertain: true, hint: '请先回读确认这条指令是否已经执行，不要直接重发。' };
    }
    rejectAll(code, message) {
        for (const pending of this.pending.values()) {
            if (pending.operation === 'frame.preview' || pending.operation === 'render.start')
                this.uncertainHeavy.set(pending.id, Date.now());
            clearTimeout(pending.timer);
            this.finish(pending, false, pending.phase, false);
            pending.reject(new BridgeError(code, message, this.interruptedDetails(pending)));
        }
        this.pending.clear();
    }
    async close() {
        if (this.heartbeat) {
            clearInterval(this.heartbeat);
            this.heartbeat = undefined;
        }
        this.rejectAll('BRIDGE_CLOSED', 'Bridge closed');
        if (this.client)
            this.clearClient(this.client, 1001, 'bridge-shutdown');
        const { http, wss } = this;
        this.http = this.wss = undefined;
        for (const socket of this.pendingIdentitySockets)
            socket.destroy();
        this.pendingIdentitySockets.clear();
        for (const ready of this.liveWaiters)
            ready();
        if (wss) {
            for (const ws of wss.clients)
                ws.close(1001, 'Server shutting down');
            // ws normally waits 30s for a peer that never replies to a close frame.
            const guard = setTimeout(() => { for (const ws of wss.clients)
                ws.terminate(); }, 750);
            try {
                await new Promise((resolve) => wss.close(() => resolve()));
            }
            finally {
                clearTimeout(guard);
            }
        }
        if (http) {
            await new Promise((resolve) => {
                http.close(() => resolve());
                http.closeAllConnections();
            });
        }
    }
}
//# sourceMappingURL=bridge.js.map
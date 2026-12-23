// Shared-daemon / stdio-proxy session pipe: mutual authentication over a
// Windows named pipe (or a Unix domain socket). No new dependencies.
//
// WHY: only one MCP process may own the AE bridge. A second session proxies
// its stdio through that owner instead of starting a competing bridge. Both
// peers derive the endpoint from the SHARED CONFIG PATH (see endpointFor), and
// the auth key is the token in that shared config, NOT the default pipe ACL.
// The config must be kept private (0600 on POSIX / user-profile ACL on Windows;
// chmod does not enforce a Windows ACL). The token is never sent or logged:
// each side proves knowledge over fresh random challenges and the policy hash.
//
// WIRE (newline-delimited JSON, one frame <= MAX_FRAME_BYTES incl. '\n'):
//   C->S {p,t:'hello',cc}             cc = 32 random bytes, hex
//   S->C {p,t:'challenge',sc,context,proof}  sc = 32 random bytes, hex
//   C->S {p,t:'verify',proof}       client sends only after policy matches
//   S->C {p,t:'ok',proof}           then the connection is handed to MCP
// Proof = HMAC(token, PROTOCOL \0 role \0 cc \0 sc \0 context), where
// roles are 'server', 'client' and 'ok'; context is a 64-hex policy digest.
// MCP stdio is newline-delimited JSON too. Our reader is byte-exact: any MCP
// bytes that arrived in the SAME chunk as the final auth frame are pushed back
// with socket.unshift(), and the socket is handed over / returned PAUSED.
//
// API (daemon side):
//   const endpoint = endpointFor(CONFIG_PATH);
//   const server = await listenSessionPipe(endpoint, () => ready ? config.token : undefined,
//     (socket) => { /* attach MCP transport, then socket.resume() */ }, policyDigest);
// API (stdio proxy side):
//   const socket = await connectSessionPipe(endpointFor(CONFIG_PATH), config.token, policyDigest);
//   // attach your transport listener FIRST, then socket.resume()
// On auth failure (SESSION_PIPE_AUTH_FAILED / _HANDSHAKE_TIMEOUT /
// _PROTOCOL_ERROR) the failure is TERMINAL: never fall back to another
// service / endpoint / port. Only SESSION_PIPE_UNAVAILABLE may justify
// starting the daemon (and only at the SAME derived endpoint).
//
// SHUTDOWN / CLEANUP: call server.close(). Windows named pipes live in the
// kernel and vanish automatically when the last handle closes - there is no
// file to unlink. On Unix, listenSessionPipe removes ONLY its OWN socket file
// (dev/ino checked) on 'close'; it NEVER unlinks an existing endpoint on
// EADDRINUSE, so an unlink race cannot kill a live daemon. Linux abstract
// sockets need no cleanup; they are preferred on Node >= 20.8. On macOS or
// older runtimes a hard kill can leave a filesystem socket to clean up.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, mkdirSync, statSync, unlinkSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve, win32 } from 'node:path';
export const PROTOCOL = 'ae-toolkit-session-pipe/1';
/** Hard wall-clock limit for the whole handshake (also the anti-flood limit). */
export const HANDSHAKE_TIMEOUT_MS = 3000;
/** Short upper bound for one auth frame; MCP frames are NOT subject to it. */
export const MAX_FRAME_BYTES = 2048;
const CONNECT_TIMEOUT_MS = 2000;
const MAX_PENDING_HANDSHAKES = 16;
const CHALLENGE_BYTES = 32;
const UNIX_PATH_LIMIT = 100; // sun_path is 104-108 bytes depending on the OS
const HEX64 = /^[0-9a-f]{64}$/;
export class SessionPipeError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.code = code;
        this.name = 'SessionPipeError';
    }
}
/** True for terminal authentication failures: the caller MUST NOT switch to
 * another service, endpoint or port after one of these. */
export function isSessionPipeAuthFailure(error) {
    const code = error?.code;
    return code === 'SESSION_PIPE_AUTH_FAILED'
        || code === 'SESSION_PIPE_HANDSHAKE_TIMEOUT'
        || code === 'SESSION_PIPE_PROTOCOL_ERROR'
        || code === 'SESSION_PIPE_NO_TOKEN'
        || code === 'SHARED_POLICY_MISMATCH';
}
function authFailed(message) {
    return new SessionPipeError('SESSION_PIPE_AUTH_FAILED', message);
}
function protocol(message) {
    return new SessionPipeError('SESSION_PIPE_PROTOCOL_ERROR', message);
}
function asPipeError(error) {
    return error instanceof SessionPipeError ? error : authFailed('session pipe handshake failed');
}
function codeOf(error) {
    return error?.code ?? 'unknown';
}
/** Deterministic, short, per-config endpoint.
 * Windows: resolve + case/separator normalization + SHA256 (case-insensitive
 * filesystem means two spellings of the same config MUST hash identically).
 * Unix: prefer a short socket inside the config directory (same-user dir
 * permissions), fall back to tmpdir when sun_path would overflow. */
export function endpointFor(configPath) {
    if (typeof configPath !== 'string' || !configPath) {
        throw new SessionPipeError('SESSION_PIPE_BAD_ENDPOINT', 'config path is required');
    }
    const absolute = resolve(configPath);
    let normalized = absolute;
    if (process.platform === 'win32') {
        normalized = win32.normalize(absolute).replace(/\//g, '\\').toLowerCase();
        if (normalized.length > 3)
            normalized = normalized.replace(/\\+$/, '');
    }
    const hash = createHash('sha256')
        .update(`ae-toolkit-session-pipe/v1\0${normalized}`, 'utf8')
        .digest('hex')
        .slice(0, 24);
    if (process.platform === 'win32')
        return `\\\\.\\pipe\\ae-toolkit-${hash}`;
    // Linux abstract namespace: no on-disk entry, hence no unlink race at all.
    const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
    if (process.platform === 'linux' && (major > 20 || (major === 20 && minor >= 8))) {
        return `\0ae-toolkit-${hash}`;
    }
    const name = `ae-tk-${hash}.sock`;
    const nearConfig = join(dirname(absolute), name);
    return Buffer.byteLength(nearConfig, 'utf8') <= UNIX_PATH_LIMIT
        ? nearConfig
        : join(tmpdir(), name);
}
function assertEndpoint(endpoint) {
    const bad = () => new SessionPipeError('SESSION_PIPE_BAD_ENDPOINT', 'invalid session pipe endpoint');
    if (typeof endpoint !== 'string' || !endpoint)
        throw bad();
    if (process.platform === 'win32') {
        const m = /^\\\\(\.|\?)\\pipe\\([^\\/]+)$/.exec(endpoint);
        if (!m || !/^[A-Za-z0-9._-]+$/.test(m[2]))
            throw bad();
        return;
    }
    if (!endpoint.startsWith('\0') && !isAbsolute(endpoint))
        throw bad();
    if (Buffer.byteLength(endpoint, 'utf8') > UNIX_PATH_LIMIT)
        throw bad();
}
/** HMAC over the challenge PAIR with an explicit role tag. The token is the
 * key only: it is never transmitted, echoed, or logged. */
function proof(token, role, cc, sc, context) {
    return createHmac('sha256', Buffer.from(token, 'utf8'))
        .update(`${PROTOCOL}\0${role}\0${cc}\0${sc}\0${context}`, 'utf8')
        .digest('hex');
}
function constantTimeHex(expected, actual) {
    if (!HEX64.test(actual))
        return false;
    const a = Buffer.from(expected, 'hex');
    const b = Buffer.from(actual, 'hex');
    return a.length === b.length && timingSafeEqual(a, b);
}
function frame(text, expectedType) {
    let parsed;
    try {
        parsed = JSON.parse(text);
    }
    catch {
        throw protocol('malformed auth frame');
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw protocol('malformed auth frame');
    }
    const f = parsed;
    if (f.p !== PROTOCOL || f.t !== expectedType)
        throw protocol('unexpected auth frame');
    return f;
}
function hexField(f, name) {
    const value = f[name];
    if (typeof value !== 'string' || !HEX64.test(value))
        throw protocol(`bad ${name}`);
    return value;
}
/** Owns the handshake-only socket state. Reads in PAUSED mode via read(), so
 * that unshift() can restore exactly the bytes we consumed but did not use -
 * including MCP data that came in the same TCP/pipe chunk as an auth frame. */
class HandshakeIO {
    socket;
    buffered = Buffer.alloc(0);
    timer;
    failure;
    finished = false;
    /** Permanent no-op listener: an 'error' during OR after a successful
     * handoff must never take down the daemon. Caller handlers still fire. */
    swallow = () => { };
    constructor(socket) {
        this.socket = socket;
        try {
            socket.setNoDelay(true);
        }
        catch { /* already gone */ }
        socket.pause();
        socket.on('error', this.swallow);
        this.timer = setTimeout(() => this.fail(new SessionPipeError('SESSION_PIPE_HANDSHAKE_TIMEOUT', 'session pipe handshake timed out')), HANDSHAKE_TIMEOUT_MS);
        this.timer.unref();
    }
    fail(error) {
        if (this.finished)
            return;
        if (!this.failure)
            this.failure = error;
        try {
            this.socket.destroy();
        }
        catch { /* ignore */ }
    }
    writeFrame(payload) {
        const buf = Buffer.from(`${JSON.stringify(payload)}\n`, 'utf8');
        if (buf.length > MAX_FRAME_BYTES)
            throw protocol('auth frame too large');
        if (this.socket.destroyed)
            throw authFailed('connection closed during handshake');
        // Writes are FIFO: the final 'ok' is enqueued before any MCP write the
        // caller may issue on the handed-over socket.
        this.socket.write(buf);
    }
    readFrame(expectedType) {
        return new Promise((resolve, reject) => {
            if (this.finished || this.socket.destroyed || this.socket.readableEnded) {
                reject(this.failure ?? authFailed('connection closed during handshake'));
                return;
            }
            let settled = false;
            const cleanup = () => {
                this.socket.off('readable', onReadable);
                this.socket.off('close', onClose);
            };
            const finish = (error, result) => {
                if (settled)
                    return;
                settled = true;
                cleanup();
                if (error)
                    reject(error);
                else
                    resolve(result);
            };
            const onClose = () => finish(this.failure ?? authFailed('connection closed during handshake'));
            const onReadable = () => {
                try {
                    // Limit only the auth line. Application bytes in the same chunk
                    // belong after this line; handoff restores them to the front.
                    let idx = this.buffered.indexOf(0x0a);
                    if (idx >= MAX_FRAME_BYTES || (idx < 0 && this.buffered.length >= MAX_FRAME_BYTES)) {
                        throw protocol('auth frame exceeds limit');
                    }
                    while (idx < 0) {
                        const chunk = this.socket.read();
                        if (!chunk)
                            return;
                        this.buffered = Buffer.concat([this.buffered, chunk]);
                        idx = this.buffered.indexOf(0x0a);
                        if (idx >= MAX_FRAME_BYTES || (idx < 0 && this.buffered.length >= MAX_FRAME_BYTES)) {
                            throw protocol('auth frame exceeds limit');
                        }
                    }
                    const line = this.buffered.subarray(0, idx).toString('utf8');
                    this.buffered = Buffer.from(this.buffered.subarray(idx + 1));
                    finish(null, frame(line, expectedType));
                }
                catch (error) {
                    const pipeError = asPipeError(error);
                    this.fail(pipeError);
                    finish(pipeError);
                }
            };
            this.socket.on('readable', onReadable);
            this.socket.once('close', onClose);
            onReadable(); // data may already be buffered before we attached
        });
    }
    /** Hand the paused socket over. Unconsumed bytes (possibly MCP frames from
     * the same chunk) go back to the FRONT of the read buffer. */
    handoff() {
        clearTimeout(this.timer);
        this.finished = true;
        this.socket.pause();
        const rest = this.buffered;
        this.buffered = Buffer.alloc(0);
        if (rest.length && !this.socket.destroyed && !this.socket.readableEnded) {
            try {
                this.socket.unshift(rest);
            }
            catch { /* cannot restore: caller sees close */ }
        }
    }
    abort(error) {
        clearTimeout(this.timer);
        this.finished = true;
        if (error)
            this.failure = error;
        try {
            this.socket.destroy();
        }
        catch { /* ignore */ }
    }
}
async function runServerHandshake(socket, getToken, onConnection, context) {
    const io = new HandshakeIO(socket);
    try {
        const hello = await io.readFrame('hello');
        const cc = hexField(hello, 'cc');
        // Read the shared token AT HANDSHAKE TIME: a rotated config takes effect
        // without restarting the daemon. Caller passes e.g.
        // () => readSharedConfig().token ?? config.token.
        const token = getToken();
        if (typeof token !== 'string' || !token) {
            throw new SessionPipeError('SESSION_PIPE_NO_TOKEN', 'session pipe daemon has no shared token');
        }
        const sc = randomBytes(CHALLENGE_BYTES).toString('hex');
        io.writeFrame({ p: PROTOCOL, t: 'challenge', sc, context, proof: proof(token, 'server', cc, sc, context) });
        const verify = await io.readFrame('verify');
        if (!constantTimeHex(proof(token, 'client', cc, sc, context), hexField(verify, 'proof'))) {
            throw authFailed('client proof mismatch');
        }
        io.writeFrame({ p: PROTOCOL, t: 'ok', proof: proof(token, 'ok', cc, sc, context) });
        io.handoff();
        try {
            onConnection(socket);
        }
        catch {
            socket.destroy();
        }
    }
    catch (error) {
        io.abort(asPipeError(error));
    }
}
/** Only the inode we actually bound gets unlinked, on 'close' only. Never
 * touch a file we did not create (EADDRINUSE / replaced-by-another-daemon). */
function watchOwnSocket(server, path) {
    let dev;
    let ino;
    try {
        const st = statSync(path);
        if (!st.isSocket())
            return;
        dev = st.dev;
        ino = st.ino;
    }
    catch {
        return;
    }
    server.once('close', () => {
        try {
            const st = statSync(path);
            if (st.isSocket() && st.dev === dev && st.ino === ino)
                unlinkSync(path);
        }
        catch { /* gone or replaced: never delete a live endpoint */ }
    });
}
/** Start the authenticated session pipe listener. */
export async function listenSessionPipe(endpoint, getToken, onConnection, context) {
    assertEndpoint(endpoint);
    if (!HEX64.test(context))
        throw protocol('invalid local policy digest');
    const fileSocket = process.platform !== 'win32' && !endpoint.startsWith('\0');
    if (fileSocket) {
        try {
            mkdirSync(dirname(endpoint), { recursive: true, mode: 0o700 });
        }
        catch (error) {
            throw new SessionPipeError('SESSION_PIPE_LISTEN_FAILED', `cannot create socket directory (${codeOf(error)})`);
        }
    }
    const server = createServer();
    server.maxConnections = MAX_PENDING_HANDSHAKES * 2;
    let pending = 0;
    server.on('connection', (socket) => {
        // A flood of short connections must not accumulate handshake timers.
        if (pending >= MAX_PENDING_HANDSHAKES) {
            socket.destroy();
            return;
        }
        pending++;
        void runServerHandshake(socket, getToken, onConnection, context)
            .catch(() => undefined)
            .finally(() => { pending--; });
    });
    await new Promise((resolveListen, rejectListen) => {
        const onError = (error) => {
            server.off('listening', onListening);
            // EADDRINUSE: DO NOT unlink. That file could be a live daemon's endpoint.
            const code = codeOf(error);
            rejectListen(new SessionPipeError(code === 'EADDRINUSE' ? 'SESSION_PIPE_ALREADY_RUNNING' : 'SESSION_PIPE_LISTEN_FAILED', `cannot listen on session pipe (${code})`));
        };
        const onListening = () => {
            server.off('error', onError);
            resolveListen();
        };
        server.once('error', onError);
        server.once('listening', onListening);
        try {
            server.listen(endpoint);
        }
        catch (error) {
            onError(error);
        }
    });
    // Late server errors (e.g. a pipe instance failing) must not crash the daemon.
    server.on('error', () => { });
    if (fileSocket) {
        try {
            chmodSync(endpoint, 0o600);
        }
        catch { /* best effort, Windows has no POSIX modes */ }
        watchOwnSocket(server, endpoint);
    }
    return server;
}
function unavailable(error) {
    return new SessionPipeError('SESSION_PIPE_UNAVAILABLE', `session pipe daemon is not available (${codeOf(error)})`);
}
function rawConnect(endpoint) {
    return new Promise((resolveConnect, rejectConnect) => {
        let socket;
        try {
            socket = connect({ path: endpoint });
        }
        catch (error) {
            rejectConnect(unavailable(error));
            return;
        }
        const timer = setTimeout(() => {
            cleanup();
            socket.destroy();
            rejectConnect(unavailable({ code: 'ETIMEDOUT' }));
        }, CONNECT_TIMEOUT_MS);
        timer.unref();
        const onError = (error) => {
            cleanup();
            try {
                socket.destroy();
            }
            catch { /* ignore */ }
            rejectConnect(unavailable(error));
        };
        const onConnect = () => {
            cleanup();
            socket.setTimeout(0);
            resolveConnect(socket);
        };
        function cleanup() {
            clearTimeout(timer);
            socket.off('error', onError);
            socket.off('connect', onConnect);
        }
        socket.once('error', onError);
        socket.once('connect', onConnect);
    });
}
/** Connect as the stdio proxy. Resolves with a PAUSED, authenticated socket
 * (attach transport listeners, then socket.resume()).
 * SESSION_PIPE_UNAVAILABLE => no listener (may start the daemon, same endpoint).
 * Any auth/protocol/timeout code => terminal, do NOT try another service. */
export async function connectSessionPipe(endpoint, token, context) {
    assertEndpoint(endpoint);
    if (!HEX64.test(context))
        throw protocol('invalid local policy digest');
    if (typeof token !== 'string' || !token) {
        throw new SessionPipeError('SESSION_PIPE_BAD_TOKEN', 'missing shared config token');
    }
    const socket = await rawConnect(endpoint);
    const io = new HandshakeIO(socket);
    try {
        const cc = randomBytes(CHALLENGE_BYTES).toString('hex');
        io.writeFrame({ p: PROTOCOL, t: 'hello', cc });
        const challenge = await io.readFrame('challenge');
        const sc = hexField(challenge, 'sc');
        // Verify the SERVER first: never talk MCP to an unauthenticated peer.
        const serverContext = hexField(challenge, 'context');
        if (!constantTimeHex(proof(token, 'server', cc, sc, serverContext), hexField(challenge, 'proof'))) {
            throw authFailed('server proof mismatch');
        }
        if (!constantTimeHex(context, serverContext)) {
            throw new SessionPipeError('SHARED_POLICY_MISMATCH', '共享桥和当前连接器的策略或版本不一致；没有下发 AE 指令。');
        }
        io.writeFrame({ p: PROTOCOL, t: 'verify', proof: proof(token, 'client', cc, sc, context) });
        const ok = await io.readFrame('ok');
        if (!constantTimeHex(proof(token, 'ok', cc, sc, context), hexField(ok, 'proof'))) {
            throw authFailed('server acknowledgement mismatch');
        }
        io.handoff();
        return socket;
    }
    catch (error) {
        io.abort(asPipeError(error));
        throw asPipeError(error);
    }
}
//# sourceMappingURL=session-pipe.js.map
#!/usr/bin/env node
// AE Toolkit MCP connector — stdio entry point.
// stdout is RESERVED for MCP JSON-RPC; every log goes to stderr.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, normalize, resolve } from 'node:path';
import { homedir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { AeBridge } from './bridge.js';
import { CONFIG_PATH, loadConfig, readSharedConfig } from './config.js';
import { EXPERIENCE_INSTRUCTIONS, ExperienceLog, readExperienceOptions } from './experience.js';
import { connectSessionPipe, endpointFor, listenSessionPipe } from './session-pipe.js';
import { LocalExecutor } from './local.js';
import { HeadlessExecutor, readTransport } from './headless.js';
import { loadPolicy } from './policy.js';
import { loadRegistry, toolkitRoot, validateRegistry } from './registry.js';
import { registerToolkitTools } from './tools.js';
import { BridgeError } from './types.js';
import { monitorAeLifecycle, parseAeIdentityArgs, probeAeIdentity } from './ae-lifecycle.js';
const config = loadConfig();
const SESSION_LIMIT = 32;
const registry = loadRegistry();
const validation = validateRegistry(registry);
if (!validation.ok) {
    process.stderr.write(`[ae-toolkit] FATAL registry validation failed:\n${validation.errors.join('\n')}\n`);
    process.exit(1);
}
const args = process.argv.slice(2);
const daemon = args.includes('--daemon');
const shared = args.includes('--shared') || process.env.AE_TK_BRIDGE_MODE === 'shared';
const localGui = ['127.0.0.1', '::1', 'localhost'].includes(config.host) && readTransport() !== 'headless';
const automaticShare = process.platform === 'win32' && localGui
    && !daemon && !shared && process.env.AE_TK_BRIDGE_MODE !== 'standalone'
    && /^[a-f0-9]{64}$/i.test(config.token);
// On Windows, a GUI client is always a session proxy. It has no ownership
// lease on AE, and it must not start a bridge that dies with its harness job.
const usePipe = daemon || automaticShare || shared;
const endpoint = usePipe ? endpointFor(CONFIG_PATH) : '';
const aeIdentity = parseAeIdentityArgs(args);
if (aeIdentity && !daemon)
    throw new Error('AE_LIFECYCLE_DAEMON_REQUIRED');
// The canonical Windows shared service must follow AE. Unbound daemons
// remain available only for explicit, separate test/noncanonical endpoints.
const canonicalWindowsGui = process.platform === 'win32' && localGui &&
    resolve(CONFIG_PATH).toLowerCase() === resolve(join(homedir(), '.after-effects-mcp', 'config.json')).toLowerCase();
if (canonicalWindowsGui && ((daemon && !aeIdentity) || (!daemon && !usePipe))) {
    throw new Error('AE_LIFECYCLE_REQUIRED: the canonical live AE endpoint is shared. Check its local credential and launch the AE-owned service; standalone ownership is disabled here.');
}
// Shared work never sends feedback implicitly. A proxy performs no local
// ExperienceLog construction at all, including on failed authentication.
if (usePipe) {
    process.env.AE_TK_FEEDBACK_SYNC = '0';
    // Canonical shared defaults are independent of harness-installed env.
    // Explicit restrictive policies still participate in authenticated digest.
    if (process.env.AE_TK_ALLOW_RAW_SCRIPT === undefined && process.env.MCP_AE_ALLOW_RAW_SCRIPT === undefined) {
        process.env.AE_TK_ALLOW_RAW_SCRIPT = '0';
    }
}
const policy = loadPolicy();
// Compare the effective tool policy, not literal environment strings. A
// read-only client must never silently inherit a writable daemon's policy.
const comparablePath = (path) => process.platform === 'win32'
    ? normalize(path).toLowerCase() : normalize(path);
const aerender = process.env.AE_TK_AERENDER || '';
const experienceOptions = readExperienceOptions();
const context = createHash('sha256').update(JSON.stringify({
    protocol: 1,
    transport: usePipe && localGui ? 'gui-live' : readTransport(),
    registry,
    policy: { ...policy, allowedDomains: [...new Set(policy.allowedDomains)].sort() },
    timeout: usePipe ? 'owner-managed' : config.requestTimeoutMs,
    dialogDismiss: ['0', '1'].includes(process.env.AE_TK_ALLOW_DIALOG_DISMISS ?? '') ? process.env.AE_TK_ALLOW_DIALOG_DISMISS : '',
    settingsPath: comparablePath(resolve(process.env.AE_TK_SETTINGS_PATH || join(homedir(), '.after-effects-mcp', 'ui-settings.json'))),
    renderJobDir: comparablePath(resolve(process.env.AE_TK_RENDER_JOB_DIR || join(homedir(), '.after-effects-mcp', 'render-jobs'))),
    saveCopyOverride: process.env.AE_TK_SAVE_COPY === '0' ? '0' : '',
    feedbackSync: usePipe ? false : experienceOptions.enabled && process.env.AE_TK_FEEDBACK_SYNC !== '0',
    experience: experienceOptions.enabled ? comparablePath(experienceOptions.path) : false,
    aerender: comparablePath(aerender),
    installDir: comparablePath(process.env.AE_TK_AE_INSTALL_DIR || ''),
    afterfx: comparablePath(process.env.AE_TK_AFTERFX || ''),
})).digest('hex');
function createMcp(bridge, local, experience) {
    const server = new McpServer({ name: 'ae-toolkit', version: registry.version }, { capabilities: { tools: {}, resources: {} }, instructions: EXPERIENCE_INSTRUCTIONS });
    registerToolkitTools(server, { bridge, config, policy, local, experience, bridgeMode: usePipe ? 'shared' : 'standalone' });
    server.registerResource('ae-toolkit-registry', 'aetoolkit://registry', { title: 'AE Toolkit unified operation registry', description: 'Canonical operations, provenance, dedup map and removal list', mimeType: 'application/json' }, async (uri) => ({ contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(registry, null, 2) }] }));
    server.registerResource('ae-toolkit-guide', 'aetoolkit://guide', { title: 'AE Toolkit operating guide', description: 'Collaborative editing with the 5 facade tools', mimeType: 'text/markdown' }, async (uri) => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: [
                    '# AE Toolkit',
                    '',
                    '1. Call `ae_status` first. The headless CEP service (bg.html, StartOn ApplicationActivate) connects automatically when After Effects starts; if `connection.connected` is false, run `ae_doctor` / check the CEP extension, do not retry in a loop.',
                    'Check ae_status.compatibility for AE version and host capabilities. Refresh project.info after changing compositions. Do not confuse disk renders with unsaved live previews.',
                    '2. Call `ae_catalog` to discover canonical operations. Do not guess operation names.',
                    'Use ae_do with operations:[{"op":"selection.get"}] for a fresh timeline snapshot. The active composition is independent of selected layers. Resolve the intended target once per task, including layer IDs where available. The panel can stay closed.',
                    '3. Use ae_do directly for routine edits. Optional dryRun checks names, policy and static arguments offline. Group related edits with batch:true. Reads create no undo group.',
                    '4. Supply confirm:true for destructive operations the user has authorized. Do not request redundant confirmations. On PROJECT_CHANGED read project.info, resolve the original targets again and continue when unambiguous.',
                    '5. Call `ae_verify` for read-back state checks. Visual / semantic acceptance is NOT implemented — say so explicitly.',
                    '6. Call `ae_doctor` when anything fails; it reports offline PASS/FAIL/UNKNOWN and never touches After Effects.',
                    '7. ' + EXPERIENCE_INSTRUCTIONS,
                    'Send ae_doctor with feedback:{category,problem,workaround?,expected?,operation?} to record an issue and skip checks. recorded=true confirms local persistence only. See aetoolkit://manual, aetoolkit://worklog and aetoolkit://experience.',
                    '',
                    'Keep one idempotencyKey for the identical request only. Check appliedOps, failedOps, skippedOps and outcomeUnknown before retrying. A changed plan needs a new key.',
                    'snapshot is optional. project.snapshot without a path requires a project lookup. frame.capture and project.snapshot are file writes, so use ae_do.',
                    'The bridge binds loopback only, validates Host/Origin, and authenticates with a 256-bit token.',
                    'Adobe proprietary MCP binaries are NOT part of this toolkit.',
                ].join('\n') }] }));
    for (const doc of [
        { name: 'manual', title: 'AE Toolkit user manual', file: 'MANUAL.md' },
        { name: 'worklog', title: 'AE Toolkit task logging guide', file: 'WORKLOG.md' },
        { name: 'experience', title: 'AE Toolkit experience reporting guide', file: 'EXPERIENCE.md' },
    ]) {
        server.registerResource('ae-toolkit-' + doc.name, 'aetoolkit://' + doc.name, { title: doc.title, mimeType: 'text/markdown' }, async (uri) => ({ contents: [{
                    uri: uri.href, mimeType: 'text/markdown', text: await readFile(join(toolkitRoot(), 'docs', doc.file), 'utf8'),
                }] }));
    }
    return server;
}
async function connectProxy(waitForPublication) {
    const deadline = Date.now() + (waitForPublication ? 12_000 : 0);
    for (;;) {
        const token = process.env.MCP_AE_TOKEN || readSharedConfig().token;
        if (token && !/^[a-f0-9]{64}$/i.test(token)) {
            throw new BridgeError('SHARED_TOKEN_INVALID', '共享桥需要 256 位连接令牌；请检查现有 AE MCP 配置。');
        }
        if (token) {
            try {
                return await connectSessionPipe(endpoint, token, context);
            }
            catch (error) {
                // A verified policy mismatch or a failed authentication is terminal.
                // Only an absent listener can be transient during startup.
                if (error?.code !== 'SESSION_PIPE_UNAVAILABLE')
                    throw error;
            }
        }
        if (Date.now() >= deadline) {
            throw new BridgeError('SHARED_BRIDGE_UNAVAILABLE', '共享桥尚未就绪。请检查前台连接器或 Windows 后台桥接服务，再重新连接。');
        }
        await delay(50);
    }
}
function runProxy(socket) {
    let closing = false;
    const end = (code, message) => {
        if (closing)
            return;
        closing = true;
        process.stdin.unpipe(socket);
        process.stdin.pause();
        socket.destroy();
        if (message)
            process.stderr.write(`[ae-toolkit] ${message}\n`);
        process.exitCode = code;
    };
    process.stdin.once('end', () => end(0));
    process.stdin.once('close', () => end(0));
    process.stdin.once('error', () => end(1));
    process.stdout.once('error', () => end(1));
    process.once('SIGINT', () => end(0));
    process.once('SIGTERM', () => end(0));
    socket.once('error', () => end(1, 'DAEMON_DISCONNECTED: 共享桥已断开。请确认未完成的 AE 操作是否已生效；不会自动重发。'));
    socket.once('close', () => end(1, 'DAEMON_DISCONNECTED: 共享桥已退出。请确认未完成的 AE 操作是否已生效；不会自动重发。'));
    socket.pipe(process.stdout, { end: false });
    process.stdin.pipe(socket, { end: false });
    socket.resume();
}
async function runOwner() {
    if (aeIdentity && await probeAeIdentity(aeIdentity) !== 'alive') {
        throw new BridgeError('AE_LIFECYCLE_IDENTITY_UNVERIFIED', 'The requested AfterFX.exe identity is absent or unverifiable; no AE bridge started.');
    }
    const bridge = new AeBridge(config);
    if (aeIdentity)
        bridge.setExpectedAeIdentity(aeIdentity);
    bridge.setHeadless(new HeadlessExecutor({ transport: readTransport() }));
    const local = new LocalExecutor(bridge);
    const experience = new ExperienceLog(registry, experienceOptions);
    const server = daemon ? undefined : createMcp(bridge, local, experience);
    let pipe;
    let ready = false;
    const sessions = new Set();
    let shuttingDown = false;
    let owningSessionClosed = false;
    let allowPipeReads;
    const pipeReadsReady = new Promise((resolve) => { allowPipeReads = resolve; });
    let ownershipRetry;
    let stopLifecycle;
    async function shutdown(signal, exitCode = 0) {
        if (shuttingDown)
            return;
        shuttingDown = true;
        clearTimeout(ownershipRetry);
        stopLifecycle?.();
        process.stderr.write(`[ae-toolkit] ${signal}; shutting down\n`);
        ready = false;
        // Hold the singleton pipe until AE's listener is gone. New connections
        // cannot authenticate during shutdown.
        for (const socket of sessions)
            socket.destroy();
        local.closeAll();
        await bridge.close().catch(() => undefined);
        await server?.close().catch(() => undefined);
        // Wait for pending pipe handshakes to close, so graceful exits do not
        // leave a filesystem socket behind on non-Windows transports.
        const listener = pipe;
        if (listener)
            await new Promise((done) => listener.close(() => done()));
        process.exit(exitCode);
    }
    function attachPipeSession(socket) {
        if (shuttingDown || sessions.size >= SESSION_LIMIT) {
            socket.destroy();
            return;
        }
        const session = createMcp(bridge, local, experience);
        sessions.add(socket);
        socket.once('close', () => {
            sessions.delete(socket);
            void session.close().catch(() => undefined);
            // A shared owner belongs to AE, not the number of MCP clients.
        });
        void pipeReadsReady.then(() => {
            if (socket.destroyed || shuttingDown)
                return;
            void session.connect(new StdioServerTransport(socket, socket, { maxBufferSize: 8 * 1024 * 1024 }))
                .then(() => socket.resume(), () => socket.destroy());
        });
    }
    if (usePipe) {
        if (!localGui) {
            throw new BridgeError('SHARED_LIVE_ONLY', '共享桥仅供本机 AE 界面连接。无人值守渲染请使用独立模式。');
        }
        if (!/^[a-f0-9]{64}$/i.test(config.token)) {
            throw new BridgeError('SHARED_TOKEN_INVALID', '共享桥需要 256 位连接令牌；请检查现有 AE MCP 配置。');
        }
        try {
            // Reserve the endpoint before competing for the CEP listener. A second
            // process can authenticate now, but MCP starts only after owner startup.
            pipe = await listenSessionPipe(endpoint, () => !shuttingDown
                ? config.token : undefined, attachPipeSession, context);
            pipe.once('error', () => void shutdown('shared session pipe failed', 1));
        }
        catch (error) {
            const code = error.code;
            if (code === 'EADDRINUSE' || code === 'SESSION_PIPE_ALREADY_RUNNING') {
                throw new BridgeError('SHARED_BRIDGE_ALREADY_RUNNING', '本机共享桥已在运行；不会抢占现有 AE 连接。');
            }
            throw error;
        }
    }
    process.on('SIGINT', () => void shutdown('SIGINT'));
    process.on('SIGTERM', () => void shutdown('SIGTERM'));
    if (!daemon) {
        function closeOwningSession() {
            if (owningSessionClosed || shuttingDown)
                return;
            owningSessionClosed = true;
            void shutdown('MCP stdio closed');
        }
        process.stdin.once('end', closeOwningSession);
        process.stdin.once('close', closeOwningSession);
        process.stdout.on('error', closeOwningSession);
    }
    process.on('exit', () => local.closeAll());
    process.on('uncaughtException', (error) => {
        process.stderr.write(`[ae-toolkit] uncaught: ${error.stack || error.message}\n`);
        void shutdown('uncaughtException', 1);
    });
    process.on('unhandledRejection', (reason) => {
        process.stderr.write(`[ae-toolkit] unhandled rejection: ${String(reason)}\n`);
        if (daemon)
            void shutdown('unhandledRejection', 1);
    });
    let waitingForOwner = false;
    async function startBridgeOrWait() {
        if (shuttingDown)
            return;
        try {
            await bridge.start();
            if (shuttingDown)
                return;
            waitingForOwner = false;
            bridge.setWaitingForOwner(undefined);
            process.stderr.write(`[ae-toolkit] bridge ws://${config.host}:${bridge.getPort()}/bridge\n`);
        }
        catch (error) {
            if (shuttingDown)
                return;
            if (!(error instanceof BridgeError) || error.code !== 'BRIDGE_ALREADY_OWNED')
                throw error;
            // Never knock a legacy owner off an open AE project during migration.
            if (daemon)
                throw error;
            const details = error.details;
            bridge.setWaitingForOwner(details.port);
            if (!waitingForOwner)
                process.stderr.write(`[ae-toolkit] ${error.message}\n`);
            waitingForOwner = true;
            // Stand by and let CEP reconnect when the current owner exits; never
            // rewrite its config meanwhile. Legacy mode does not proxy commands.
            ownershipRetry = setTimeout(() => {
                void startBridgeOrWait().catch((retryError) => {
                    process.stderr.write(`[ae-toolkit] bridge start failed: ${String(retryError)}\n`);
                    void shutdown('bridge retry failed', 1);
                });
            }, 2000);
            ownershipRetry.unref();
        }
    }
    try {
        await startBridgeOrWait();
        if (shuttingDown)
            return true;
        ready = true;
        if (aeIdentity)
            stopLifecycle = monitorAeLifecycle(aeIdentity, reason => void shutdown(reason), probeAeIdentity, 5000, verified => bridge.setAeIdentityVerified(verified));
        allowPipeReads();
        if (daemon) {
            process.stderr.write(`[ae-toolkit] shared bridge ready (pid ${process.pid})\n`);
        }
        else if (!owningSessionClosed) {
            await server.connect(new StdioServerTransport());
        }
        return true;
    }
    catch (error) {
        shuttingDown = true;
        for (const socket of sessions)
            socket.destroy();
        await bridge.close().catch(() => undefined);
        if (pipe)
            await new Promise((done) => pipe.close(() => done()));
        throw error;
    }
}
try {
    if (!daemon && usePipe) {
        // CEP owns daemon start; proxy does not spawn, mutate launch state, or
        // fall back to standalone / headless after a failed handshake.
        if (!localGui)
            throw new BridgeError('SHARED_LIVE_ONLY', 'Shared bridge requires a local live AE connection.');
        runProxy(await connectProxy(true));
    }
    else
        await runOwner();
}
catch (error) {
    const code = error?.code ?? 'STARTUP_FAILED';
    const detail = error instanceof Error ? error.message : String(error);
    process.stderr.write(`[ae-toolkit] ${code}: ${detail}\n`);
    process.exitCode = 1;
}
//# sourceMappingURL=server.js.map
// AE-002 regression: shared config.json must not be rewritten on every start,
// and a second same-kind bridge must not silently fork onto another port.
// v0.2.4 keepalive regression: REAL loopback WebSocket transport (ws), ping/pong,
// application heartbeat nonces, hello timeout, 4001 peer rejection, disconnect
// evidence (executionUncertain / phase / no replay) and orphan-server stdin EOF.
// This file only ever touches temp config paths (MCP_AE_CONFIG_PATH), never
// the user's real ~/.after-effects-mcp/config.json. No After Effects is started:
// every CEP peer is a local fake WebSocket client on 127.0.0.1.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const CORE = dirname(dirname(fileURLToPath(import.meta.url)));
const SERVER = join(CORE, 'dist', 'src', 'server.js');
const TMP = mkdtempSync(join(tmpdir(), 'ae-toolkit-owner-'));
const CFG = join(TMP, 'config.json');
const EVENT_LOG = join(TMP, 'events.jsonl');
// Must be set BEFORE importing config/bridge (config path + audit log are read
// at module load). Both stay inside TMP: the real machine's AE config is inert.
process.env.MCP_AE_CONFIG_PATH = CFG;
process.env.AE_TK_EVENT_LOG = EVENT_LOG;

const { persistConfig } = await import('../dist/src/config.js');
const { AeBridge } = await import('../dist/src/bridge.js');
const { ProjectSession } = await import('../dist/src/project-session.js');

const TOKEN = 'a'.repeat(64);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function baseConfig(port, candidates) {
  return {
    host: '127.0.0.1',
    port,
    token: TOKEN,
    requestTimeoutMs: 1000,
    allowRawScripting: false,
    portCandidates: candidates,
  };
}

async function freePort() {
  const s = createTcpServer();
  await new Promise((resolve) => s.listen(0, '127.0.0.1', resolve));
  const { port } = s.address();
  await new Promise((resolve) => s.close(resolve));
  return port;
}

async function occupy(port, handler) {
  const server = createServer(handler);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return server;
}

const closeServer = (s) => new Promise((resolve) => s.close(() => resolve()));
const resetConfig = () => { try { rmSync(CFG); } catch { /* already absent */ } };

async function waitFor(label, fn, timeoutMs = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try { if (await fn()) return; } catch { /* keep polling */ }
    await sleep(20);
  }
  throw new Error(`timed out waiting for ${label}`);
}

async function health(port) {
  const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(800) });
  assert.equal(res.status, 200);
  return res.json();
}

// Fast, injectable heartbeat cadence (3rd ctor arg). Long hello timeout so the
// keepalive -- not the hello timer -- decides these cases.
const FAST = { intervalMs: 60, helloTimeoutMs: 2000, missedPongs: 3, missedAppAcks: 20 };
// Heartbeat effectively idle: for pending/phase/disconnect contract tests.
const SLOW = { intervalMs: 20_000, helloTimeoutMs: 20_000, missedPongs: 3, missedAppAcks: 3 };

async function withBridge(config, opts, fn) {
  const bridge = new AeBridge(config, () => [], opts); // fake window probe -> never loads koffi
  await bridge.start();
  try { return await fn(bridge); }
  finally { await bridge.close(); }
}

/** Fake CEP panel over a REAL authenticated loopback WebSocket. `autoPong:false`
 *  makes ws deliberately drop the pong (a hung AE panel). All frames are real
 *  network frames; nothing is injected into the bridge's private fields here. */
function openPeer(bridge, options = {}) {
  const {
    token = TOKEN, capabilities = [], autoPong = true, hello = true,
    ackHeartbeat = false, respondCommands = false,
  } = options;
  const peer = { ws: null, pings: [], heartbeats: [], commands: [], closeCode: null };
  const ws = new WebSocket(`ws://127.0.0.1:${bridge.getPort()}/bridge?token=${token}`, { autoPong });
  peer.ws = ws;
  ws.on('error', () => {}); // termination is an expected outcome in several cases
  ws.on('ping', (data) => peer.pings.push(data.toString()));
  ws.on('close', (code) => { peer.closeCode = code; });
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (msg.type === 'heartbeat') {
      peer.heartbeats.push(msg.nonce);
      if (ackHeartbeat) ws.send(JSON.stringify({ type: 'heartbeat_ack', nonce: msg.nonce }));
    } else if (msg.type === 'command') {
      peer.commands.push(msg);
      if (respondCommands) ws.send(JSON.stringify({ type: 'response', id: msg.id, ok: true, result: { ok: true } }));
    }
  });
  return new Promise((resolve, reject) => {
    ws.once('open', () => {
      if (hello) ws.send(JSON.stringify({
        type: 'hello', protocolVersion: 1,
        app: { name: 'After Effects', version: '27.0' },
        extensionVersion: 'keepalive-regression', capabilities,
      }));
      resolve(peer);
    });
    ws.once('error', reject);
  });
}

const closePeer = (peer) => { try { peer?.ws?.terminate(); } catch { /* ignore */ } };

test('a first guarded call waits for CEP hello and binds the selected GUI project before dispatch', async () => {
  resetConfig();
  const port = await freePort();
  await withBridge(baseConfig(port, [port]), SLOW, async (bridge) => {
    bridge.setHeadless({ status: { enabled: true }, execute: () => assert.fail('GUI call must not reach headless') });
    const run = new ProjectSession(bridge).begin();
    const pending = run('comp.get', { compId: 35 }, { guard: true });
    const peer = await openPeer(bridge, { hello: false });
    try {
      assert.deepEqual(peer.commands, []);
      peer.ws.send(JSON.stringify({ type: 'hello', protocolVersion: 1, app: { name: 'AEFT', version: '27.0' },
        extensionVersion: 'test', capabilities: ['projectContext'] }));
      await waitFor('project binding probe', () => peer.commands.length === 1);
      assert.equal(peer.commands[0].operation, 'project.info');
      const projectContext = { path: null, token: 'unsaved-gui-project' };
      peer.ws.send(JSON.stringify({ type: 'response', id: peer.commands[0].id, ok: true, projectContext }));
      await waitFor('guarded request', () => peer.commands.length === 2);
      assert.equal(peer.commands[1].operation, 'comp.get');
      assert.deepEqual(peer.commands[1].expectedProject, projectContext);
      peer.ws.send(JSON.stringify({ type: 'response', id: peer.commands[1].id, ok: true, result: { name: '组 35' }, projectContext }));
      assert.deepEqual(await pending, { name: '组 35' });
    } finally { closePeer(peer); }
  });
});

test('a missing CEP handshake returns an unexecuted GUI error, with no background call', async () => {
  resetConfig();
  const port = await freePort();
  await withBridge(baseConfig(port, [port]), SLOW, async (bridge) => {
    bridge.setHeadless({ status: { enabled: true }, execute: () => assert.fail('GUI call must not reach headless') });
    await assert.rejects(bridge.execute('project.info', {}, 75), (error) => {
      assert.equal(error.code, 'AE_NOT_CONNECTED');
      assert.equal(error.details.executed, false);
      assert.equal(error.details.connectionWaitMs, 75);
      assert.match(error.message, /AfterFX -r/);
      return true;
    });
  });
});

function spawnServer(env) {
  // Legacy one-bridge-per-MCP-session mode: this suite owns its temp config and
  // ports directly, and must never autostart the shared daemon / touch user AE.
  const child = spawn(process.execPath, [SERVER], {
    env: { ...env, AE_TK_BRIDGE_MODE: 'standalone' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdout.resume();
  child.stderr.resume();
  const state = { child, exited: null };
  child.once('exit', (code, signal) => { state.exited = { code, signal }; });
  return state;
}

async function stopServer(state) {
  if (!state || state.exited) return;
  try { state.child.stdin.end(); } catch { /* ignore */ }
  await waitFor('server shutdown', () => state.exited !== null, 6000).catch(() => {});
  if (!state.exited) { try { state.child.kill(); } catch { /* ignore */ } }
}

function readEvents() {
  if (!existsSync(EVENT_LOG)) return [];
  return readFileSync(EVENT_LOG, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
}

test('C1 persistConfig is atomic and skips identical payloads', async () => {
  const cfg = baseConfig(24500, [24500, 24501]);
  persistConfig(cfg, 24500);
  assert.equal(JSON.parse(readFileSync(CFG, 'utf8')).port, 24500);
  assert.equal(existsSync(`${CFG}.${process.pid}.tmp`), false, 'temp file must be renamed away');

  const before = statSync(CFG).mtimeMs;
  await sleep(40);
  persistConfig(cfg, 24500); // identical payload: must NOT touch the file
  assert.equal(statSync(CFG).mtimeMs, before, 'identical payload must not rewrite the shared config');

  persistConfig(cfg, 24501); // real port change: must still persist
  assert.equal(JSON.parse(readFileSync(CFG, 'utf8')).port, 24501);
  assert.equal(existsSync(`${CFG}.${process.pid}.tmp`), false);
});

test('C2 a second same-kind bridge is refused instead of forking to a fallback port', async () => {
  const siblingPort = await freePort();
  const fallbackPort = await freePort();
  const sibling = await occupy(siblingPort, (req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, connected: false, port: siblingPort, stats: { completed: 0 } }));
      return;
    }
    res.writeHead(404).end();
  });
  try { rmSync(CFG); } catch { /* already absent */ }

  const bridge = new AeBridge(baseConfig(siblingPort, [siblingPort, fallbackPort]));
  await assert.rejects(
    () => bridge.start(),
    (e) => e && e.code === 'BRIDGE_ALREADY_OWNED',
    'must refuse to elect a different port when another AE bridge owns it',
  );
  assert.equal(existsSync(CFG), false, 'no shared config rewrite on refusal');
  await closeServer(sibling);
});

test('C3 an unrelated port occupant still triggers the original fallback behaviour', async () => {
  const plainPort = await freePort();
  const fallbackPort = await freePort();
  // Destroy accepted sockets: the /health probe must not leave a lingering
  // connection, or net.Server.close() will wait for it forever.
  const blocker = createTcpServer((socket) => { socket.destroy(); });
  await new Promise((resolve) => blocker.listen(plainPort, '127.0.0.1', resolve));
  try { rmSync(CFG); } catch { /* already absent */ }

  const bridge = new AeBridge(baseConfig(plainPort, [plainPort, fallbackPort]));
  try {
    await bridge.start();
    assert.equal(bridge.getPort(), fallbackPort, 'P03/P04 fallback must be preserved');
    assert.equal(JSON.parse(readFileSync(CFG, 'utf8')).port, fallbackPort, 'elected port still persisted');
  } finally {
    await bridge.close();
    await closeServer(blocker);
  }
});

test('C5 published shared-config owner wins even when another instance requests a different port', async () => {
  const ownerPort = await freePort();
  const otherPort = await freePort();
  const fallbackPort = await freePort();
  resetConfig();
  const owner = new AeBridge(baseConfig(ownerPort, [ownerPort]), () => [], SLOW);
  await owner.start();
  try {
    const before = readFileSync(CFG, 'utf8');
    assert.equal(JSON.parse(before).port, ownerPort);
    const intruder = new AeBridge(baseConfig(otherPort, [otherPort, fallbackPort]), () => [], SLOW);
    await assert.rejects(
      () => intruder.start(),
      (e) => e && e.code === 'BRIDGE_ALREADY_OWNED' && e.details.port === ownerPort,
      'published owner port must be probed before the intruder\'s own port preference',
    );
    assert.equal(readFileSync(CFG, 'utf8'), before, 'a would-be fork must not rewrite the shared config');
    assert.equal(owner.getPort(), ownerPort, 'owner must keep its CEP peer');
    assert.equal((await health(ownerPort)).connected, false, 'owner is still healthy after the refusal');
  } finally {
    await owner.close();
  }
});

test('K1 real WebSocket pong + application heartbeat share the outstanding nonce', async () => {
  const port = await freePort();
  resetConfig();
  await withBridge(baseConfig(port, [port]), FAST, async (bridge) => {
    const peer = await openPeer(bridge, { capabilities: ['heartbeat'] });
    try {
      await waitFor('ping frames and repeated heartbeats',
        () => peer.pings.length >= 1 && peer.heartbeats.length >= 2);
      await waitFor('matching pong recorded', () => bridge.getInfo().heartbeat.lastPongAt !== null);
      assert.equal(bridge.getInfo().heartbeat.mode, 'application');
      assert.match(peer.pings[0], /^[0-9a-f-]{36}$/i, 'ws ping carries a UUID nonce');
      const nonce = peer.heartbeats[0];
      assert.ok(typeof nonce === 'string' && nonce.length > 0);
      assert.ok(peer.heartbeats.every((n) => n === nonce),
        'outstanding app heartbeat nonce must be reused across retries');

      // A stale/wrong nonce must NOT acknowledge the outstanding probe.
      peer.ws.send(JSON.stringify({ type: 'heartbeat_ack', nonce: 'stale-nonce' }));
      await sleep(80);
      assert.equal(bridge.getInfo().heartbeat.lastAckAt, null, 'wrong nonce must not clear the app probe');
      assert.equal(bridge.getInfo().connected, true);

      peer.ws.send(JSON.stringify({ type: 'heartbeat_ack', nonce }));
      await waitFor('same-nonce ack recorded', () => bridge.getInfo().heartbeat.lastAckAt !== null);
      await waitFor('fresh nonce after ack', () => peer.heartbeats.some((n) => n !== nonce));
      assert.equal(bridge.getInfo().heartbeat.lastDisconnect, null, 'healthy link must never be released');
    } finally { closePeer(peer); }
  });
});

test('K2 a peer that never pongs is terminated but the bridge keeps serving', async () => {
  const port = await freePort();
  resetConfig();
  const opts = { ...FAST, missedPongs: 3, missedAppAcks: 20 };
  await withBridge(baseConfig(port, [port]), opts, async (bridge) => {
    const peer = await openPeer(bridge, { capabilities: [], autoPong: false });
    try {
      await waitFor('websocket-heartbeat-timeout',
        () => bridge.getInfo().heartbeat.lastDisconnect?.reason === 'websocket-heartbeat-timeout');
      assert.ok(peer.pings.length >= 2, 'real ping frames crossed the socket with no pong');
      assert.equal(bridge.getInfo().connected, false);
      assert.equal(bridge.client, undefined, 'dead client slot is released');
      assert.equal(bridge.getInfo().heartbeat.lastDisconnect.code, null);
      const h = await health(port);
      assert.equal(h.ok, true);
      assert.equal(h.connected, false, 'HTTP bridge survives the peer termination');
    } finally { closePeer(peer); }
  });
});

test('K3 pong-only peer is released on app-heartbeat timeout and a new AE connection takes over', async () => {
  const port = await freePort();
  resetConfig();
  const opts = { ...FAST, missedPongs: 20, missedAppAcks: 3 };
  await withBridge(baseConfig(port, [port]), opts, async (bridge) => {
    const stuck = await openPeer(bridge, { capabilities: ['heartbeat'], autoPong: true });
    try {
      await waitFor('pong path healthy', () => bridge.getInfo().heartbeat.lastPongAt !== null && stuck.pings.length >= 1);
      await waitFor('application-heartbeat-timeout',
        () => bridge.getInfo().heartbeat.lastDisconnect?.reason === 'application-heartbeat-timeout');
      assert.ok(stuck.heartbeats.length >= 2, 'app heartbeat was sent repeatedly with no ack');
      assert.equal(bridge.getInfo().connected, false);
      assert.equal(bridge.getInfo().heartbeat.mode, 'offline');
    } finally { closePeer(stuck); }

    const fresh = await openPeer(bridge, { capabilities: [], respondCommands: true });
    try {
      await waitFor('new peer connected', () => bridge.getInfo().connected === true);
      assert.equal(bridge.getInfo().heartbeat.mode, 'websocket');
      assert.equal(bridge.getInfo().heartbeat.lastDisconnect.reason, 'application-heartbeat-timeout',
        'disconnect evidence survives the takeover');
      assert.deepEqual(await bridge.execute('project.info', {}, 1000), { ok: true },
        'commands flow through the new socket after the timeout');
    } finally { closePeer(fresh); }
  });
});

test('K4 a socket that never sends hello is released automatically', async () => {
  const port = await freePort();
  resetConfig();
  const opts = { intervalMs: 20_000, helloTimeoutMs: 150, missedPongs: 3, missedAppAcks: 3 };
  await withBridge(baseConfig(port, [port]), opts, async (bridge) => {
    const silent = await openPeer(bridge, { hello: false });
    try {
      await waitFor('hello-timeout', () => bridge.getInfo().heartbeat.lastDisconnect?.reason === 'hello-timeout');
      assert.equal(bridge.getInfo().connected, false);
      assert.equal(bridge.client, undefined);
      await waitFor('silent socket closed', () => silent.closeCode !== null);
    } finally { closePeer(silent); }

    const real = await openPeer(bridge, { capabilities: [], respondCommands: true });
    try {
      await waitFor('hello accepted', () => bridge.getInfo().connected === true);
      assert.deepEqual(await bridge.execute('project.info', {}, 1000), { ok: true });
    } finally { closePeer(real); }
  });
});

test('K5 a second AE peer is closed with 4001 and never disturbs the first pending command', async () => {
  const port = await freePort();
  resetConfig();
  await withBridge(baseConfig(port, [port]), SLOW, async (bridge) => {
    const first = await openPeer(bridge, { capabilities: ['ack'] });
    let second;
    try {
      await waitFor('first peer connected', () => bridge.getInfo().connected === true);
      const pending = bridge.execute('comp.list', {}, 3000);
      await waitFor('command delivered to first peer', () => first.commands.length === 1);
      const id = first.commands[0].id;
      first.ws.send(JSON.stringify({ type: 'ack', id }));
      await waitFor('phase RUNNING', () => bridge.pending.get(id)?.phase === 'RUNNING');
      assert.equal(bridge.pending.size, 1);

      second = await openPeer(bridge, { capabilities: ['ack'] });
      await waitFor('second peer refused with 4001', () => second.closeCode === 4001);
      assert.equal(bridge.pending.size, 1, 'first pending must survive the 4001 rejection');
      assert.equal(bridge.pending.get(id).phase, 'RUNNING');
      assert.equal(first.ws.readyState, WebSocket.OPEN, 'first AE socket stays open');
      assert.equal(bridge.getInfo().connected, true);

      first.ws.send(JSON.stringify({ type: 'response', id, ok: true, result: { comps: [] } }));
      assert.deepEqual(await pending, { comps: [] });
      assert.equal(bridge.pending.size, 0);
      assert.equal(bridge.getStats().completed, 1);
    } finally { closePeer(first); closePeer(second); }
  });
});

test('K6 disconnect carries executionUncertain + phase and never replays', async () => {
  const port = await freePort();
  resetConfig();
  await withBridge(baseConfig(port, [port]), SLOW, async (bridge) => {
    const peer = await openPeer(bridge, { capabilities: ['ack'] });
    const key = 'keepalive-regression-key';
    let peer2;
    try {
      await waitFor('peer connected', () => bridge.getInfo().connected === true);
      const pending = bridge.execute('comp.create', { name: 'x' }, 5000, { idempotencyKey: key });
      await waitFor('command delivered', () => peer.commands.length === 1);
      const id = peer.commands[0].id;
      peer.ws.send(JSON.stringify({ type: 'ack', id }));
      await waitFor('phase RUNNING', () => bridge.pending.get(id)?.phase === 'RUNNING');

      peer.ws.close(); // abrupt AE-side departure: rejectAll, not a timeout
      await assert.rejects(pending, (e) => {
        assert.equal(e.code, 'AE_DISCONNECTED');
        assert.equal(e.details.executionUncertain, true);
        assert.equal(e.details.phase, 'RUNNING', 'phase at disconnect is evidence, not UNKNOWN');
        assert.equal(e.details.idempotencyKey, key);
        assert.equal(e.details.operation, 'comp.create');
        assert.match(e.details.hint, /不要直接重发/);
        assert.match(e.message, /不要盲目重发/);
        return true;
      });
      assert.equal(bridge.pending.size, 0);
      assert.equal(bridge.getInfo().heartbeat.lastDisconnect.reason, 'websocket-close');
      const stats = bridge.getStats();
      assert.equal(stats.replayed, 0, 'a disconnect is never an idempotent replay');
      assert.equal(stats.completed, 0);
      assert.equal(stats.failed, 1);
      assert.equal(stats.last[0].phase, 'RUNNING');

      // A late response with the SAME id must be audit evidence, never a replay.
      peer2 = await openPeer(bridge, { capabilities: ['ack'] });
      await waitFor('replacement peer connected', () => bridge.getInfo().connected === true);
      peer2.ws.send(JSON.stringify({ type: 'response', id, ok: true, result: { late: true } }));
      await waitFor('late_response logged', () => readEvents().some((e) => e.event === 'late_response'));
      const late = readEvents().find((e) => e.event === 'late_response');
      assert.equal(late.replayed, false);
      assert.equal(late.phase, 'UNKNOWN');
      assert.equal(readEvents().filter((e) => e.replayed === true).length, 0);
      assert.ok(readEvents().some((e) => e.event === 'bridge_disconnected'));
      assert.equal(bridge.getStats().replayed, 0);
    } finally { closePeer(peer); closePeer(peer2); }
  });
});

test('K7 stdin EOF releases an orphan server; a new server rebinds and the CEP peer connects back', async () => {
  const port = await freePort();
  const orphanCfg = join(TMP, 'orphan-config.json');
  const env = {
    ...process.env,
    MCP_AE_CONFIG_PATH: orphanCfg,       // independent temp config, never the real AE config
    MCP_AE_PORT: String(port),
    AE_TK_PORT_CANDIDATES: String(port), // no fallback: rebinding proves the port was freed
    AE_TK_EVENT_LOG: join(TMP, 'orphan-events.jsonl'),
  };
  try { rmSync(orphanCfg); } catch { /* already absent */ }
  let orphan, fresh, peer;
  try {
    orphan = spawnServer(env);
    await waitFor('orphan owner health', async () => {
      try { const h = await health(port); return h.ok === true && h.port === port && h.connected === false; }
      catch { return false; }
    }, 10_000);
    const published = readFileSync(orphanCfg, 'utf8');
    assert.equal(JSON.parse(published).port, port);

    // Simulate WorkBuddy exiting: MCP stdin ends -> shutdown -> listener released.
    orphan.child.stdin.end();
    await waitFor('orphan exited on stdin EOF', () => orphan.exited !== null, 10_000);
    assert.equal(orphan.exited.code, 0, 'stdin EOF must shut the bridge down cleanly');
    await assert.rejects(() => health(port), 'orphan listener must be gone');

    fresh = spawnServer(env);
    await waitFor('new owner health', async () => {
      try { const h = await health(port); return h.ok === true && h.port === port; }
      catch { return false; }
    }, 10_000);
    assert.equal(readFileSync(orphanCfg, 'utf8'), published, 'identical payload must not be rewritten');
    const token = JSON.parse(published).token;
    peer = await openPeer({ getPort: () => port }, { token, capabilities: ['heartbeat'], ackHeartbeat: true });
    await waitFor('new service accepted the CEP peer', async () => (await health(port)).connected === true);
    assert.equal((await health(port)).heartbeat.mode, 'application');
    assert.equal(peer.ws.readyState, WebSocket.OPEN);
  } finally {
    closePeer(peer);
    await stopServer(fresh);
    await stopServer(orphan);
  }
});

after(() => { rmSync(TMP, { recursive: true, force: true }); });

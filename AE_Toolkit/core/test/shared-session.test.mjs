// Shared bridge session regression:
//   node dist/src/server.js --daemon   -> ONE process owning the CEP WebSocket
//   node dist/src/server.js --shared   -> transparent stdio session over the
//                                       named-pipe IPC (or AE_TK_BRIDGE_MODE=shared)
// Windows GUI clients without an explicit mode attach to an AE-owned daemon.
// A legacy standalone owner is never displaced.
//
// This suite owns this file only. It NEVER touches the user's real config, real
// After Effects, or the machine's scheduled task: MCP_AE_CONFIG_PATH / ports /
// AE_TK_EVENT_LOG are all inside a private temp dir and the mode is explicit.
// The CEP peer is a REAL authenticated loopback WebSocket client; no internals
// are injected.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer as createTcpServer } from 'node:net';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const CORE = dirname(dirname(fileURLToPath(import.meta.url)));
const SERVER = join(CORE, 'dist', 'src', 'server.js');
const TMP = mkdtempSync(join(tmpdir(), 'ae-toolkit-shared-'));
const CFG = join(TMP, 'config.json');
const EVENT_LOG = join(TMP, 'events.jsonl');
const TOKEN = 'b'.repeat(64);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function freePort() {
  const s = createTcpServer();
  await new Promise((resolve) => s.listen(0, '127.0.0.1', resolve));
  const { port } = s.address();
  await new Promise((resolve) => s.close(resolve));
  return port;
}

async function waitFor(label, fn, timeoutMs = 10_000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeoutMs) {
    try { if (await fn()) return; } catch (e) { last = e; }
    await sleep(30);
  }
  throw new Error(`timed out waiting for ${label}${last ? `: ${last.message}` : ''}`);
}

async function health(port) {
  const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(800) });
  assert.equal(res.status, 200);
  return res.json();
}

const baseEnv = (port, cfg) => ({
  ...process.env,
  MCP_AE_CONFIG_PATH: cfg,
  MCP_AE_PORT: String(port),
  MCP_AE_TOKEN: TOKEN,
  MCP_AE_TIMEOUT_MS: '1500',
  AE_TK_PORT_CANDIDATES: String(port), // no fallback: any rebinding is visible
  AE_TK_EVENT_LOG: EVENT_LOG,
  AE_TK_FEEDBACK_SYNC: '0',
  AE_TK_EXPERIENCE_LOG: '0',
  AE_TK_BRIDGE_MODE: 'shared',         // explicitly attach to the test daemon
  AE_TK_TRANSPORT: 'auto',             // pin the daemon to the GUI/live bridge, never headless
});

/** Minimal line-delimited JSON-RPC MCP client over a REAL stdio subprocess.
 *  Every session uses the SAME ids (initialize=1, tools/list=2, tools/call=1),
 *  so a shared transport that mixes up sessions cannot pass this suite. */
class McpSession {
  constructor(name, env) {
    this.name = name;
    this.nextId = 1;
    this.pending = new Map();
    this.exited = null;
    this.stderr = '';
    this.child = spawn(process.execPath, [SERVER], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child.stdout.setEncoding('utf8');
    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', (d) => { this.stderr += d; });
    // A hard-killed proxy can surface EPIPE on stdin. Keep the write callback
    // as the real result and swallow the stream's own error event.
    this.child.stdin.on('error', () => {});
    let buf = '';
    this.child.stdout.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (!msg || msg.id === undefined) continue;
        const slot = this.pending.get(msg.id);
        if (!slot) continue;
        this.pending.delete(msg.id);
        clearTimeout(slot.timer);
        slot.resolve(msg);
      }
    });
    this.child.once('exit', (code, signal) => {
      this.exited = { code, signal };
      for (const [id, slot] of this.pending) {
        clearTimeout(slot.timer);
        slot.reject(new Error(`${name} exited (${code}, ${signal}) with id=${id} pending`));
      }
      this.pending.clear();
    });
  }

  send(method, params, id = this.nextId++, timeoutMs = 12_000) {
    return new Promise((resolve, reject) => {
      if (this.exited) { reject(new Error(`${this.name} already exited`)); return; }
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${this.name}: ${method} id=${id} timed out`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      const frame = { jsonrpc: '2.0', id, method };
      if (params !== undefined) frame.params = params;
      try { this.child.stdin.write(`${JSON.stringify(frame)}\n`); }
      catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
    });
  }

  notify(method, params = {}) {
    try { this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`, () => {}); }
    catch { /* a departed session cannot receive notifications */ }
  }

  async initialize() {
    const init = await this.send('initialize', {
      protocolVersion: '2024-11-05', capabilities: {},
      clientInfo: { name: `shared-session-${this.name}`, version: '1.0.0' },
    });
    assert.ok(init.result?.serverInfo, `${this.name}: initialize failed: ${JSON.stringify(init)}`);
    this.notify('notifications/initialized');
    const listed = await this.send('tools/list', {});
    const names = listed.result?.tools?.map((t) => t.name) || [];
    assert.ok(names.includes('ae_status') && names.includes('ae_do'),
      `${this.name}: tools/list missing facade tools: ${names.join(', ')}`);
    return init.result;
  }

  async call(name, args = {}, id = 1, timeoutMs = 12_000) {
    const msg = await this.send('tools/call', { name, arguments: args }, id, timeoutMs);
    if (msg.error) return { isError: true, value: null, rpcError: msg.error };
    const text = msg.result?.content?.[0]?.text;
    return { isError: !!msg.result?.isError, value: text ? JSON.parse(text) : null };
  }

  async closeGracefully() {
    if (this.exited) return;
    try { this.child.stdin.end(); } catch { /* ignore */ }
    await waitFor(`${this.name} exit`, () => this.exited !== null, 8000).catch(() => {});
    await this.kill();
  }

  async kill(signal = 'SIGKILL') {
    if (!this.exited) {
      try { this.child.kill(signal); } catch { /* ignore */ }
      await waitFor(`${this.name} killed`, () => this.exited !== null, 8000).catch(() => {});
    }
  }
}

/** `node dist/src/server.js --daemon`: stdin ignored, stdout ignored, stderr captured. */
function spawnDaemon(env) {
  const child = spawn(process.execPath, [SERVER, '--daemon'], {
    env, stdio: ['ignore', 'ignore', 'pipe'],
  });
  const state = { child, exited: null, stderr: '' };
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (d) => { state.stderr += d; });
  child.once('exit', (code, signal) => { state.exited = { code, signal }; });
  return state;
}

/** Fake CEP panel: real authenticated ws + hello, replies to command frames. */
function openPeer(port, options = {}) {
  const { token = TOKEN, hello = true, capabilities = ['heartbeat'] } = options;
  const peer = {
    ws: null, pings: [], heartbeats: [], commands: [], messages: [],
    closeCode: null, closed: 0, helloCount: 0, sent: 0, hold: false, holdOperation: null, failProjectInfo: false,
  };
  const ws = new WebSocket(`ws://127.0.0.1:${port}/bridge?token=${token}`);
  peer.ws = ws;
  ws.on('error', () => {});
  ws.on('ping', (d) => peer.pings.push(d.toString()));
  ws.on('close', (code) => { peer.closeCode = code; peer.closed += 1; });
  ws.on('message', (raw) => {
    peer.messages.push(raw.toString());
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (msg.type === 'heartbeat') {
      peer.heartbeats.push(msg.nonce);
      ws.send(JSON.stringify({ type: 'heartbeat_ack', nonce: msg.nonce }));
    } else if (msg.type === 'command') {
      peer.commands.push(msg);
      if (peer.hold || peer.holdOperation === msg.operation) return; // mock in-flight command
      if (peer.failProjectInfo && msg.operation === 'project.info') {
        ws.send(JSON.stringify({type:'response',id:msg.id,ok:false,error:{code:'MOCK_PROJECT_UNAVAILABLE',message:'mock project not ready'}}));
        return;
      }
      ws.send(JSON.stringify({
        type: 'response', id: msg.id, ok: true, ...(capabilities.includes('projectContext') ? { projectContext: {path:'fixture/shared-session.aep',token:'shared-epoch'} } : {}),
        result: msg.operation === 'project.info'
          ? { projectName: 'shared-session.aep', file: 'fixture/shared-session.aep', numItems: 1, appVersion: '27.0' }
          : { ok: true, echo: msg.operation },
      }));
    }
  });
  const sendHello = () => {
    peer.helloCount += 1;
    ws.send(JSON.stringify({
      type: 'hello', protocolVersion: 1,
      app: { name: 'After Effects', version: '27.0' },
      extensionVersion: 'shared-session-regression', capabilities,
    }));
    peer.sent += 1;
  };
  return new Promise((resolve, reject) => {
    ws.once('open', () => { if (hello) sendHello(); resolve(peer); });
    ws.once('error', reject);
    peer.sendHello = sendHello;
  });
}

function readEvents() {
  if (!existsSync(EVENT_LOG)) return [];
  return readFileSync(EVENT_LOG, 'utf8').split('\n').filter((l) => l.trim())
    .flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
}

const sessions = [];
const daemons = [];
const peers = [];

after(async () => {
  for (const s of sessions.reverse()) await s.kill();
  for (const p of peers) { try { p?.ws?.terminate(); } catch { /* ignore */ } }
  for (const d of daemons.reverse()) {
    if (d.exited) continue;
    try { d.child.kill('SIGKILL'); } catch { /* ignore */ }
    await waitFor('daemon cleanup', () => d.exited !== null, 5000).catch(() => {});
  }
  rmSync(TMP, { recursive: true, force: true });
});

const PORT = await freePort();
const ENV = baseEnv(PORT, CFG);
const READ = { operations: [{ op: 'project.info', args: {} }] };

test('S1 one daemon owns the CEP socket; two independent MCP sessions read over it', async () => {
  const daemon = spawnDaemon(ENV);
  daemons.push(daemon);
  await waitFor('daemon HTTP bridge health', async () => {
    const h = await health(PORT);
    return h.ok === true && h.port === PORT && h.connected === false;
  });
  assert.equal(daemon.exited, null, `daemon must stay alive: ${daemon.stderr}`);
  await waitFor('daemon session pipe ready', () => daemon.stderr.includes('shared bridge ready'), 5000);
  assert.ok(existsSync(CFG), 'owner publishes the shared config');
  const published = readFileSync(CFG, 'utf8');
  assert.equal(JSON.parse(published).port, PORT);
  assert.equal(JSON.parse(published).token, TOKEN);

  // A client that cannot authenticate the session pipe must fail TERMINALLY:
  // no MCP reply, no fallback to a local bridge / another port, no commands.
  const rogue = new McpSession('bad-token', { ...ENV, MCP_AE_TOKEN: 'c'.repeat(64) });
  sessions.push(rogue);
  const rogueInit = await rogue.send('initialize', {
    protocolVersion: '2024-11-05', capabilities: {},
    clientInfo: { name: 'shared-session-bad-token', version: '1.0.0' },
  }, 1, 4000).catch((e) => ({ error: e.message }));
  assert.ok(rogueInit.error || !rogueInit.result?.serverInfo,
    'unauthenticated session must not receive an initialize result');
  await waitFor('unauthenticated session terminates', () => rogue.exited !== null, 6000);
  assert.match(rogue.stderr, /SESSION_PIPE_AUTH_FAILED/, 'handshake rejection is terminal');
  assert.equal((await health(PORT)).ok, true, 'daemon survives an auth failure');
  assert.equal(readFileSync(CFG, 'utf8'), published, 'auth failure must not rewrite the config');
  assert.equal(daemon.exited, null, 'no duplicate daemon from an auth failure');

  // Two transparent stdio sessions, each with its OWN initialize / tools/list,
  // deliberately using the SAME JSON-RPC ids. Neither may own a WebSocket port.
  const a = new McpSession('a', ENV); sessions.push(a);
  const b = new McpSession('b', ENV); sessions.push(b);
  await Promise.all([a.initialize(), b.initialize()]);
  await waitFor('both sessions alive', () => a.exited === null && b.exited === null);
  const sa = await a.call('ae_status');
  const sb = await b.call('ae_status');
  assert.equal(sa.value.connection.connected, false);
  assert.equal(sb.value.connection.connected, false);
  assert.equal(sa.value.bridge.port, PORT, 'shared session reports the daemon port');
  assert.equal(sb.value.bridge.port, PORT);
  assert.equal(sa.value.bridge.mode, 'shared', 'both sessions report the shared bridge mode');
  assert.equal(sb.value.bridge.mode, 'shared');
  assert.equal(sa.value.bridge.pid, daemon.child.pid, 'ae_status runs in the daemon process');
  assert.equal(sb.value.bridge.pid, daemon.child.pid);
  assert.equal(readFileSync(CFG, 'utf8'), published, 'clients must not rewrite the shared config');

  // An unauthenticated CEP socket must NOT receive commands: fail closed.
  const unauth = await openPeer(PORT, { hello: false, capabilities: ['heartbeat','projectContext'] });
  peers.push(unauth);
  const denied = await a.call('ae_do', READ);
  assert.ok(denied.isError || denied.value?.ok === false,
    'no authenticated CEP hello -> the read must fail, never be forwarded');
  assert.equal(denied.value?.error?.code ?? denied.value?.results?.[0]?.error?.code, 'AE_NOT_CONNECTED');
  assert.equal(unauth.commands.length, 0, 'no command may be sent before CEP authentication');

  // Authenticate the SAME socket, then verify the daemon owns it.
  unauth.sendHello();
  await waitFor('CEP authenticated in the daemon', async () => (await health(PORT)).connected === true);
  assert.equal(unauth.ws.readyState, WebSocket.OPEN);
  assert.equal(unauth.closeCode, null);

  const statusA = await a.call('ae_status');
  const statusB = await b.call('ae_status');
  assert.equal(statusA.value.connection.connected, true);
  assert.equal(statusB.value.connection.connected, true);
  assert.ok(statusA.value.connection.connectedAt, 'connectedAt connection id must be observable');
  const connectedAt = statusA.value.connection.connectedAt;
  assert.equal(statusB.value.connection.connectedAt, connectedAt, 'both sessions share ONE CEP connection');

  const ra = await a.call('ae_do', READ);
  const rb = await b.call('ae_do', READ);
  assert.equal(ra.value.results[0].result.projectName, 'shared-session.aep', 'session a reads successfully');
  assert.equal(rb.value.results[0].result.projectName, 'shared-session.aep', 'session b reads successfully');
  assert.equal(unauth.commands.length, 4, 'both reads travelled through the same authenticated socket');
  assert.equal(unauth.helloCount, 1, 'no CEP reconnect on client startup');
  assert.equal(unauth.closeCode, null);
  assert.equal((await health(PORT)).connected, true);
  assert.equal(statusA.value.stats.replayed, 0);
  assert.equal(readEvents().filter((e) => e.replayed === true).length, 0, 'no idempotent replay');

  // A client whose EFFECTIVE tool policy differs is rejected at the handshake:
  // SHARED_POLICY_MISMATCH, not a silent inheritance of the daemon's policy.
  const ro = new McpSession('readonly', { ...ENV, AE_TK_READONLY: '1' });
  sessions.push(ro);
  const roInit = await ro.send('initialize', {
    protocolVersion: '2024-11-05', capabilities: {},
    clientInfo: { name: 'shared-session-readonly', version: '1.0.0' },
  }, 1, 4000).catch((e) => ({ error: e.message }));
  assert.ok(roInit.error || !roInit.result?.serverInfo,
    'policy-mismatched session must not receive an initialize result');
  await waitFor('policy-mismatched session terminates', () => ro.exited !== null, 6000);
  assert.match(ro.stderr, /SHARED_POLICY_MISMATCH/);
  assert.equal(unauth.commands.length, 4, 'a policy mismatch must never send AE commands');
  assert.equal(unauth.closeCode, null);
  assert.equal((await health(PORT)).connected, true, 'daemon keeps the CEP socket');
  assert.equal(readFileSync(CFG, 'utf8'), published, 'no config rewrite on policy mismatch');

  // A second --daemon with the same shared config must not fork another owner.
  const duplicate = spawnDaemon(ENV);
  daemons.push(duplicate);
  await waitFor('duplicate daemon refused', () => duplicate.exited !== null, 8000);
  assert.match(duplicate.stderr, /SHARED_BRIDGE_ALREADY_RUNNING|SESSION_PIPE_ALREADY_RUNNING/);
  assert.equal(daemon.exited, null, 'the original daemon must survive');
  assert.equal((await health(PORT)).connected, true);
  assert.equal(unauth.closeCode, null, 'duplicate daemon must not evict the CEP socket');
  assert.equal(unauth.helloCount, 1, 'no CEP reconnect on duplicate daemon');
  assert.equal(readFileSync(CFG, 'utf8'), published, 'no config fork');

  // Graceful close of a + hard kill of b: the daemon must keep the CEP socket.
  const beforeClose = unauth.messages.length;
  await a.closeGracefully();
  await b.kill('SIGKILL');
  await waitFor('both clients gone', () => a.exited !== null && b.exited !== null);
  await sleep(250); // observable heartbeat / connection-id evidence window
  assert.equal(daemon.exited, null, 'daemon is independent of MCP client lifetimes');
  assert.equal((await health(PORT)).connected, true);
  assert.equal(unauth.closeCode, null, 'CEP socket close event must NOT fire');
  assert.equal(unauth.ws.readyState, WebSocket.OPEN);
  assert.equal(unauth.helloCount, 1, 'no re-hello after clients die');
  assert.ok(unauth.messages.length >= beforeClose, 'message counter must not reset');
  assert.equal(unauth.commands.length, 4, 'no replay when clients depart');
  assert.equal(readEvents().filter((e) => e.replayed === true).length, 0);

  // Session c: fresh initialize with the same ids, reads on the SAME socket.
  const c = new McpSession('c', ENV); sessions.push(c);
  await c.initialize();
  const sc = await c.call('ae_status');
  assert.equal(sc.value.connection.connected, true);
  assert.equal(sc.value.connection.connectedAt, connectedAt, 'connection id unchanged: same CEP socket');
  const rc = await c.call('ae_do', READ);
  assert.equal(rc.value.results[0].result.projectName, 'shared-session.aep', 'session c reads on the same socket');
  assert.equal(unauth.commands.length, 6);
  assert.equal(unauth.closeCode, null);
  assert.equal(unauth.helloCount, 1);
  assert.equal(readFileSync(CFG, 'utf8'), published);
  assert.equal(sc.value.stats.replayed, 0);

  // Cancellation: close a session while its first batch:false read is still
  // in flight. continueOnError:true means ONLY the session signal check can
  // stop the second operation; a dropped session must never reach AE.
  const d = new McpSession('d', ENV); sessions.push(d);
  await d.initialize();
  const beforeHold = unauth.commands.length;
  unauth.hold = true;
  const held = d.call('ae_do', {
    operations: [{ op: 'project.info', args: {} }, { op: 'comp.list', args: {} }],
    batch: false, continueOnError: true,
  }, 1, 6000).catch((e) => ({ error: e.message }));
  await waitFor('first read delivered', () => unauth.commands.length === beforeHold + 1);
  assert.equal(unauth.commands[beforeHold].operation, 'project.info');
  await d.closeGracefully();
  await sleep(1800); // longer than MCP_AE_TIMEOUT_MS=1500
  assert.equal(unauth.commands.length, beforeHold + 1,
    'after the session closes, remaining operations must NOT be sent');
  assert.equal(unauth.closeCode, null, 'daemon keeps the CEP socket');
  assert.equal((await health(PORT)).connected, true);
  unauth.hold = false;
  await held;
  assert.equal(readEvents().filter((e) => e.replayed === true).length, 0);
  const afterHold = unauth.commands.length;

  // Actual daemon loss while an RPC is already forwarded. Keep c's outer
  // stdio PID, report uncertainty, and never replay any prior operation.
  unauth.holdOperation = 'comp.create';
  const interrupted = c.call('ae_do', { operations: [{
    op:'comp.create', args:{ name:'DISPATCHED_OLD_WRITE', width:640, height:480, duration:1, frameRate:24 },
  }], confirm:true, idempotencyKey:'old-owner-write-never-replay' }, 91, 10000);
  await waitFor('write already forwarded before daemon exit', () =>
    unauth.commands.slice(afterHold).some(cmd => cmd.operation === 'comp.create'), 5000);
  const oldHostCount = unauth.commands.length;
  assert.equal(unauth.commands.filter(cmd => cmd.operation === 'comp.create').length,1);
  daemon.child.kill('SIGKILL');
  await waitFor('daemon really gone', () => daemon.exited !== null);
  await assert.rejects(() => health(PORT), 'the failed daemon must release its listener');
  const lost = await interrupted;
  assert.equal(lost.rpcError?.data?.code, 'AE_DAEMON_DISCONNECTED');
  assert.equal(lost.rpcError?.data?.executed, null);
  assert.equal(lost.rpcError?.data?.outcomeUnknown, true);
  assert.equal(lost.rpcError?.data?.retryable, false);
  const failed = await c.call('ae_do', READ, 92, 4000);
  assert.equal(failed.rpcError?.data?.code, 'AE_DAEMON_UNAVAILABLE');
  assert.equal(failed.rpcError?.data?.executed, false);
  assert.equal(failed.rpcError?.data?.outcomeUnknown, false);
  assert.equal(c.exited, null, 'stdio stays alive when AE-owned daemon changes');
  assert.match(c.stderr, /DAEMON_DISCONNECTED/);
  assert.equal(unauth.commands.length, oldHostCount, 'no command replay after daemon failure');
  assert.equal(readEvents().filter((e) => e.replayed === true).length, 0, 'no replay evidence');

  // Independently started replacement daemon, real authenticated named pipe.
  // The outer MCP client does NOT send initialize again.
  const owner2=spawnDaemon(ENV); daemons.push(owner2);
  await waitFor('replacement daemon HTTP ready', async()=> (await health(PORT)).ok, 8000);
  await waitFor('replacement session pipe ready',()=>owner2.stderr.includes('shared bridge ready'), 5000);
  const cep2=await openPeer(PORT,{capabilities:['heartbeat','projectContext']}); peers.push(cep2);
  await waitFor('replacement CEP connected',async()=> (await health(PORT)).connected);
  await waitFor('same proxy reinitializes privately',()=>c.stderr.includes('DAEMON_RECONNECTED'), 10000);
  assert.equal(c.exited,null);
  const status2=await c.call('ae_status',{},93);
  assert.equal(status2.value.bridge.pid,owner2.child.pid);
  const oldTargets={operations:[{op:'comp.list',args:{}}]};
  const blocked=await c.call('ae_do',oldTargets,94);
  assert.equal(blocked.rpcError?.data?.code,'AE_PROJECT_REFRESH_REQUIRED');
  assert.equal(blocked.rpcError?.data?.executed,false);
  const mixed=await c.call('ae_do',{operations:[{op:'project.info',args:{}},{op:'comp.create',args:{name:'MUST_NOT_REPLAY',width:640,height:480,duration:1,frameRate:24}}],confirm:true},95);
  assert.equal(mixed.rpcError?.data?.code,'AE_PROJECT_REFRESH_REQUIRED');
  assert.equal(cep2.commands.length,1,'only status may observe new host project context before refresh');
  const fakeRefresh=await c.call('ae_do',{...READ,dryRun:true},96);
  assert.equal(fakeRefresh.rpcError?.data?.code,'AE_PROJECT_REFRESH_REQUIRED');
  cep2.failProjectInfo=true;
  const failedRefresh=await c.call('ae_do',READ,97);
  assert.equal(failedRefresh.value?.ok,false);
  assert.equal((await c.call('ae_do',oldTargets,98)).rpcError?.data?.code,'AE_PROJECT_REFRESH_REQUIRED');
  cep2.failProjectInfo=false;
  const refreshed=await c.call('ae_do',READ,99);
  assert.equal(refreshed.value.ok,true);
  assert.equal(cep2.commands.length,3);
  assert.ok(cep2.commands.every(cmd=>cmd.operation==='project.info'));
  assert.equal((await c.call('ae_do',oldTargets,100)).value.ok,true);
  assert.equal(cep2.commands.length,4);
  assert.equal(cep2.commands[3].operation,'comp.list');
  assert.equal(cep2.commands.filter(cmd=>cmd.operation==='comp.create').length,0,'old write was not replayed on new daemon');
  assert.equal(readEvents().filter(e=>e.replayed===true).length,0);
  await c.closeGracefully();
  assert.equal(owner2.exited,null,'closing recovered proxy must not own/restart AE');

});

test('S2 AE_TK_BRIDGE_MODE=standalone keeps the legacy one-session bridge', async () => {
  const port = await freePort();
  const cfg = join(TMP, 'standalone-config.json');
  const env = {
    ...baseEnv(port, cfg),
    AE_TK_BRIDGE_MODE: 'standalone',
    MCP_AE_PORT: String(port),
    AE_TK_PORT_CANDIDATES: String(port),
    AE_TK_EVENT_LOG: join(TMP, 'standalone-events.jsonl'),
  };
  const s = new McpSession('standalone', env); sessions.push(s);
  await s.initialize();
  await waitFor('standalone HTTP bridge', async () => {
    const h = await health(port);
    return h.ok === true && h.port === port && h.connected === false;
  });
  const status = await s.call('ae_status');
  assert.equal(status.value.bridge.port, port);
  assert.equal(status.value.bridge.mode, 'standalone');
  assert.equal(status.value.bridge.pid, s.child.pid, 'standalone owns its own bridge');
  assert.equal(status.value.connection.connected, false);
  await s.closeGracefully();
  await assert.rejects(() => health(port), 'legacy owner must release its port on stdin EOF');
});

test('S3 Windows harness defaults wait for independent owner, all clients leave and rejoin', {
  skip: process.platform !== 'win32',
}, async () => {
  const port = await freePort();
  const cfg = join(TMP, 'automatic-config.json');
  const env = { ...baseEnv(port, cfg), AE_TK_EVENT_LOG: join(TMP, 'automatic-events.jsonl') };
  delete env.AE_TK_BRIDGE_MODE;
  // First clients are only proxies, even before the owner is ready.
  const a = new McpSession('codex', env);
  const b = new McpSession('workbuddy', { ...env, AE_TK_TRANSPORT:'live', MCP_AE_TIMEOUT_MS:'5000', AE_TK_SETTINGS_PATH:env.AE_TK_SETTINGS_PATH || join(process.env.USERPROFILE,'.after-effects-mcp','ui-settings.json') });
  sessions.push(a,b);
  await sleep(150);
  await assert.rejects(() => health(port), 'neither harness starts or owns the bridge');
  const owner = spawnDaemon(env);
  daemons.push(owner);
  await Promise.all([a.initialize(),b.initialize()]);
  const cep = await openPeer(port);
  peers.push(cep);
  await waitFor('owner has CEP', async () => (await health(port)).connected);
  const [sa,sb] = await Promise.all([a.call('ae_status'),b.call('ae_status')]);
  assert.equal(sa.value.bridge.pid, owner.child.pid);
  assert.equal(sb.value.bridge.pid, owner.child.pid);
  assert.equal((await a.call('ae_do', READ)).value.ok,true);
  assert.equal((await b.call('ae_do', READ)).value.ok,true);
  await a.closeGracefully();
  await b.closeGracefully();
  assert.equal(owner.exited,null,'owner persists with zero MCP clients');
  assert.equal((await health(port)).connected,true);
  const c = new McpSession('another-harness',env);
  sessions.push(c);
  await c.initialize();
  assert.equal((await c.call('ae_status')).value.bridge.pid, owner.child.pid);
  assert.equal((await c.call('ae_do',READ)).value.ok,true);
  assert.equal(cep.closed,0);
  await c.closeGracefully();
});

test('S4 a legacy standalone owner is not displaced by a new proxy', {
  skip: process.platform !== 'win32',
}, async () => {
  const port=await freePort(), cfg=join(TMP,'migration-config.json');
  const env={...baseEnv(port,cfg), AE_TK_EVENT_LOG:join(TMP,'migration-events.jsonl')};
  delete env.AE_TK_BRIDGE_MODE;
  const old = new McpSession('legacy-owner',{...env,AE_TK_BRIDGE_MODE:'standalone'});
  sessions.push(old);
  await old.initialize();
  const cep=await openPeer(port);
  peers.push(cep);
  await waitFor('legacy owner has CEP',async()=> (await health(port)).connected);
  const published=readFileSync(cfg,'utf8');
  const proxy=new McpSession('new-proxy',env);
  sessions.push(proxy);
  // A failed or absent pipe must not let the proxy rewrite config or take AE.
  await sleep(200);
  assert.equal(cep.closed,0);
  assert.equal(readFileSync(cfg,'utf8'),published);
  assert.equal((await old.call('ae_do',READ)).value.ok,true);
  await proxy.kill();
  await old.closeGracefully();
});

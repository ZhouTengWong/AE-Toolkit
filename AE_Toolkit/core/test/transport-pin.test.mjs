// Offline tests for the v0.2.3 transport decision (user, 2026-11-30):
// auto (the default) is GUI/live ONLY. When the CEP bridge is not connected
// the tool must fail fast with a clear instruction and MUST NOT spawn a hidden
// AfterFX.com. Headless is reachable ONLY via AE_TK_TRANSPORT=headless.
// No After Effects is started; client / hello / headless are injected fakes.
// Imports the compiled dist/ (run the build first). All window data is fake.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Must be set BEFORE importing bridge (config path / audit log read at load time).
const TMP = mkdtempSync(join(tmpdir(), 'ae-toolkit-transport-pin-'));
process.env.MCP_AE_CONFIG_PATH = join(TMP, 'config.json');
process.env.AE_TK_EVENT_LOG = '0';
const { AeBridge } = await import('../dist/src/bridge.js');
const { default: WebSocket } = await import('ws');

const config = {
  host: '127.0.0.1', port: 29999, token: 'a'.repeat(64),
  requestTimeoutMs: 500, allowRawScripting: false, portCandidates: [29999],
};
const ORIGINAL = process.env.AE_TK_TRANSPORT;
const setT = (v) => { if (v === undefined) delete process.env.AE_TK_TRANSPORT; else process.env.AE_TK_TRANSPORT = v; };

// Probe returns no windows, so dialogDetails() classifies an empty list and
// never loads koffi / enumerates the real desktop. start() is never called.
const mkBridge = () => new AeBridge(config, () => []);
const PROJECT = 'C:/tmp/ae-pin-session.aep';
const fakeHello = {
  type: 'hello', protocolVersion: 1,
  app: { name: 'After Effects', version: '27.0' },
  extensionVersion: 'test', capabilities: [],
};

// Spy wrapper: every headless.execute() call is recorded. The central
// assertion of this suite is that auto records ZERO calls when CEP is down.
function fakeHeadless(overrides = {}) {
  const calls = [];
  const execute = overrides.execute || (async () => ({ ok: true, via: 'headless' }));
  return {
    calls,
    status: { enabled: true, transport: 'auto', projectPath: PROJECT, ...(overrides.status || {}) },
    execute: async (...a) => { calls.push(a[0]); return execute(...a); },
  };
}

// A fake connected CEP client. send() feeds a matching 'response' through the
// bridge's onMessage (private in TS, callable at runtime) so the live Promise
// resolves exactly like a real AE reply and its resolve-path pin logic runs.
function fakeLiveClient(bridge, response) {
  return {
    readyState: WebSocket.OPEN,
    send(payload, cb) {
      const cmd = JSON.parse(payload);
      const frame = { type: 'response', id: cmd.id, ...(response || { ok: true, result: { ok: true } }) };
      queueMicrotask(() => bridge.onMessage(this, JSON.stringify(frame)));
      if (cb) cb(); // no send error
    },
    ping() {}, close() {},
  };
}

test('① auto: 界面未连接时绝不启动后台 AE，立即给出明确提示', async () => {
  setT('auto');
  try {
    const bridge = mkBridge();
    const h = fakeHeadless();
    bridge.setHeadless(h);
    const t0 = Date.now();
    await assert.rejects(bridge.execute('project.info', {}, 500), (e) => {
      assert.equal(e.code, 'AE_NOT_CONNECTED');
      assert.match(e.message, /操作尚未下发/);
      assert.match(e.message, /AfterFX -r/);
      assert.match(e.message, /请先打开 After Effects/);
      assert.match(e.message, /已连接/);
      assert.match(e.message, /AE_TK_TRANSPORT=headless/);
      assert.equal(e.details.executed, false);
      assert.equal(e.details.headlessAttempt, undefined, 'no hidden attempt must be reported');
      return true;
    });
    assert.equal(h.calls.length, 0, 'auto MUST NOT call headless.execute()');
    assert.ok(Date.now() - t0 < 2000, 'must fail fast, not wait for a ~14s background AE');
    assert.equal(bridge.getPinnedTransport(), null);
    assert.equal(bridge.getResolvedTransport(), null);
  } finally { setT(ORIGINAL); }
});

test('② auto: 失败后 CEP 连上即可走 live 并锁定 live', async () => {
  setT('auto');
  try {
    const bridge = mkBridge();
    const h = fakeHeadless();
    bridge.setHeadless(h);
    await assert.rejects(bridge.execute('project.info', {}, 500), (e) => e.code === 'AE_NOT_CONNECTED');
    bridge.client = fakeLiveClient(bridge);
    bridge.hello = fakeHello;
    const v = await bridge.execute('project.info', {}, 500);
    assert.deepEqual(v, { ok: true }); // live reply from fakeLiveClient
    assert.equal(bridge.getPinnedTransport(), 'live');
    assert.equal(bridge.getResolvedTransport().transport, 'live');
    assert.equal(h.calls.length, 0, 'a later live success must not have used the background engine');
  } finally { setT(ORIGINAL); }
});

test('③ auto: live 响应 ok=false(reject) 不 pin —— 只有 resolve 才 pin', async () => {
  setT('auto');
  try {
    const bridge = mkBridge();
    bridge.setHeadless(fakeHeadless());
    bridge.client = fakeLiveClient(bridge, { ok: false, error: { code: 'AE_ERROR', message: 'live-boom' } });
    bridge.hello = fakeHello;
    await assert.rejects(bridge.execute('project.info', {}, 500), /live-boom/);
    assert.equal(bridge.getPinnedTransport(), null, 'rejected live promise must NOT pin');
    assert.equal(bridge.getResolvedTransport(), null);
  } finally { setT(ORIGINAL); }
});

test('④ 显式 headless 仍可用（用户点名才走后台），且不写 pin', async () => {
  const bridge = mkBridge();
  const h = fakeHeadless();
  bridge.setHeadless(h);
  setT('headless');
  try {
    const v = await bridge.execute('project.info', {}, 500);
    assert.deepEqual(v, { ok: true, via: 'headless' });
    assert.equal(h.calls.length, 1);
    assert.equal(bridge.getPinnedTransport(), null, 'forced modes never write the pin');
    assert.equal(bridge.getResolvedTransport(), null);
  } finally { setT(ORIGINAL); }
});

test('⑤ auto 的 stale pin 守卫仍在；强制模式绕过它', async () => {
  const bridge = mkBridge();
  const h = fakeHeadless();
  bridge.setHeadless(h);
  bridge.client = fakeLiveClient(bridge);
  bridge.hello = fakeHello;
  // A foreign/stale pin must never silently switch the target project.
  bridge.pinnedTransport = 'headless';
  setT('auto');
  try {
    await assert.rejects(bridge.execute('project.info', {}, 500), (e) => {
      assert.equal(e.code, 'TRANSPORT_SWITCH_BLOCKED');
      assert.equal(e.details.pinned, 'headless');
      assert.equal(e.details.desired, 'live');
      return true;
    });
  } finally { setT(ORIGINAL); }
  setT('live');
  try {
    const v = await bridge.execute('project.info', {}, 500);
    assert.deepEqual(v, { ok: true }, 'forced live ignores the stale pin');
  } finally { setT(ORIGINAL); }
  assert.equal(h.calls.length, 0);
  assert.equal(bridge.getPinnedTransport(), 'headless', 'forced modes never read or write the pin');
});

test('⑥ 首次 getResolvedTransport()/getPinnedTransport() 为 null（未执行态）', () => {
  const bridge = mkBridge();
  assert.equal(bridge.getResolvedTransport(), null);
  assert.equal(bridge.getPinnedTransport(), null);
});

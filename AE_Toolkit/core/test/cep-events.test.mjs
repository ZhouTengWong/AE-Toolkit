// Regression for the "检测中…" freeze (2026-11-27).
// Two independent contracts are exercised WITHOUT a running After Effects:
//   1. CSInterface.dispatchEvent must never hand PlugPlug an empty appId.
//   2. status-ui.js must replace every static placeholder with an explicit
//      error when no status broadcast arrived.
// Both are pure-JS vm harnesses; they cannot prove CEP runtime behaviour, only
// the exact byte-level contract that broke in CEP12-AEFT.log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const JS = join(ROOT, 'ae-side', 'cep-bridge', 'js');
const csSource = readFileSync(join(JS, 'CSInterface.js'), 'utf8');
const uiSource = readFileSync(join(JS, 'status-ui.js'), 'utf8');
const indexSource = readFileSync(join(ROOT, 'ae-side', 'cep-bridge', 'index.html'), 'utf8');
const staticVersion = /id="ae-version">([^<]+)</.exec(indexSource)[1];
const staticStatus = /id="status-text">([^<]+)</.exec(indexSource)[1];

function makeCsHost(envOverrides = {}) {
  const dispatched = [];
  const cep = {
    getHostEnvironment: () => JSON.stringify({ appId: 'AEFT', appName: 'AEFT', appVersion: '27.0', ...envOverrides }),
    evalScript: () => {},
    addEventListener: () => {},
    dispatchEvent: (event) => dispatched.push(event),
    requestOpenExtension: () => {},
  };
  const ctx = { __adobe_cep__: cep, console };
  ctx.window = ctx;
  createContext(ctx);
  runInContext(csSource, ctx);
  return { ctx, dispatched, cep };
}

test('CSEvent leaves unset ids undefined (Adobe semantics, not empty strings)', () => {
  const { ctx } = makeCsHost();
  const e = new ctx.CSEvent('com.example.evt', 'APPLICATION');
  assert.equal(e.scope, 'APPLICATION');
  assert.equal(e.appId, undefined, 'appId must be undefined, not ""');
  assert.equal(e.extensionId, undefined);
});

test('dispatchEvent resolves appId from host environment instead of sending ""', () => {
  const { ctx, dispatched } = makeCsHost();
  const cs = new ctx.CSInterface();
  const e = new ctx.CSEvent('com.aftereffectsmcp.bridge.status', 'APPLICATION');
  e.data = '{"state":"connected"}';
  cs.dispatchEvent(e);
  assert.equal(dispatched.length, 1);
  assert.equal(dispatched[0].appId, 'AEFT');
  assert.notEqual(dispatched[0].appId, '', 'PlugPlug rejects empty appId: appID not specified');
  assert.equal(dispatched[0].data, '{"state":"connected"}');
});

test('dispatchEvent keeps an explicitly supplied appId', () => {
  const { ctx, dispatched } = makeCsHost();
  const cs = new ctx.CSInterface();
  cs.dispatchEvent(new ctx.CSEvent('evt', 'APPLICATION', 'PHXS', 'com.some.ext'));
  assert.equal(dispatched[0].appId, 'PHXS');
  assert.equal(dispatched[0].extensionId, 'com.some.ext');
});

test('dispatchEvent falls back to PlugPlug default when host env has no appId', () => {
  const { ctx, dispatched } = makeCsHost({ appId: undefined });
  const cs = new ctx.CSInterface();
  const e = new ctx.CSEvent('evt', 'APPLICATION');
  cs.dispatchEvent(e);
  assert.equal('appId' in e, false, 'must delete the property, never pass an empty string');
  assert.equal(dispatched[0].appId, undefined);
});

test('dispatchEvent stringifies object payloads and tolerates a missing CEP host', () => {
  const { ctx, dispatched } = makeCsHost();
  const cs = new ctx.CSInterface();
  cs.dispatchEvent({ type: 'evt', scope: 'APPLICATION', appId: '', data: { a: 1 } });
  assert.equal(dispatched[0].data, '{"a":1}');
  const bare = { window: null, console };
  bare.window = bare;
  createContext(bare);
  runInContext(csSource, bare);
  assert.doesNotThrow(() => new bare.CSInterface().dispatchEvent(new bare.CSEvent('x', 'APPLICATION')));
});

function makePanelHost(options = {}) {
  let nativeVisible = options.nativeVisible ?? true;
  let clock = 1700000000000;
  const documentListeners = {};
  const nodes = new Map();
  function node() {
    const n = {
      textContent: '', className: '', hidden: false, disabled: false, checked: false,
      innerHTML: '', children: [], listeners: {},
      addEventListener(type, fn) { n.listeners[type] = fn; },
      appendChild(child) { n.children.push(child); },
      insertBefore(child) { n.children.unshift(child); },
      removeChild() { n.children.pop(); },
    };
    return n;
  }
  const document = {
    hidden: options.hidden ?? false,
    addEventListener(type, fn) { documentListeners[type] = fn; },
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); },
    createElement() { return node(); },
  };
  const timers = [];
  let nextTimerId = 0;
  const statusListeners = {};
  const sent = [];
  class FakeCSInterface {
    addEventListener(type, fn) { statusListeners[type] = fn; }
    dispatchEvent(event) {
      sent.push(JSON.parse(event.data));
      options.onCommand?.(event);
    }
    requestOpenExtension() {}
  }
  class FakeCSEvent {
    constructor(type, scope) { this.type = type; this.scope = scope; this.data = ''; }
  }
  const ctx = {
    document, console, CSInterface: FakeCSInterface, CSEvent: FakeCSEvent,
    setTimeout(fn, delay) {
      const id = ++nextTimerId;
      timers.push({ id, fn, delay });
      return id;
    },
    clearTimeout(id) {
      const index = timers.findIndex((timer) => timer.id === id);
      if (index !== -1) timers.splice(index, 1);
    },
    Object, JSON, Date: { now: () => clock },
    __adobe_cep__: { invokeSync(method) { assert.equal(method, 'isWindowVisible'); return nativeVisible; } },
  };
  ctx.window = ctx;
  createContext(ctx);
  runInContext(uiSource, ctx);
  return {
    nodes, timers, statusListeners, sent, get: (id) => document.getElementById(id),
    setHidden(hidden) { document.hidden = hidden; documentListeners.visibilitychange(); },
    setNativeVisible(visible) { nativeVisible = visible; },
    advance(ms) { clock += ms; },
    pollSelection() {
      const index = timers.findIndex((timer) => timer.delay === 2500);
      assert.notEqual(index, -1);
      timers.splice(index, 1)[0].fn();
    },
  };
}

function fire(timers, delay) {
  timers.filter((t) => t.delay === delay).forEach((t) => t.fn());
}

test('panel asks for status and settings immediately on load', () => {
  const h = makePanelHost();
  assert.deepEqual(h.sent.map((m) => m.cmd), ['status', 'getSettings', 'getSelection']);
});

test('watchdog replaces ALL static placeholders; no permanent 检测中…', () => {
  assert.match(staticVersion, /检测中/, 'index.html must still ship the static placeholder we are guarding');
  const h = makePanelHost();
  assert.equal(h.get('ae-version').textContent, '');
  fire(h.timers, 5000);
  assert.equal(h.get('status-dot').className, 'error');
  assert.match(h.get('status-text').textContent, /无响应/);
  assert.notEqual(h.get('status-text').textContent, staticStatus);
  assert.notEqual(h.get('ae-version').textContent, staticVersion);
  assert.doesNotMatch(h.get('ae-version').textContent, /检测中/);
  assert.equal(h.get('server-address').textContent, '未获取');
  assert.equal(h.get('command-count').textContent, '0 项已完成');
  assert.equal(h.get('activity-log').children.length, 1);
  assert.match(h.get('activity-log').children[0].textContent, /未收到桥接服务广播/);
});

test('settings watchdog disables both switches with only a short reason', () => {
  const h = makePanelHost();
  fire(h.timers, 5500);
  assert.equal(h.get('dialog-dismiss-toggle').disabled, true);
  assert.equal(h.get('dialog-dismiss-state').hidden, false);
  assert.equal(h.get('dialog-dismiss-state').textContent, '开关不可用（桥接服务未运行）');
  assert.equal(h.get('dialog-dismiss-source').hidden, true);
  assert.equal(h.get('dialog-dismiss-source').textContent, '');
  assert.equal(h.get('save-copy-state').hidden, false);
  assert.equal(h.get('save-copy-state').textContent, '开关不可用（桥接服务未运行）');
  assert.equal(h.get('save-copy-source').hidden, true);
  assert.equal(h.get('save-copy-source').textContent, '');
});

test('a late status broadcast wins over the watchdog, and watchdog never overwrites it', () => {
  const h = makePanelHost();
  fire(h.timers, 5000);
  const listener = h.statusListeners['com.aftereffectsmcp.bridge.status'];
  assert.ok(listener, 'STATUS_EVENT listener must be registered');
  listener({ data: JSON.stringify({
    state: 'connected', text: '已连接', address: '127.0.0.1:19728',
    version: 'After Effects 27.0', completed: 3, log: ['已连接到 MCP 服务'],
  }) });
  assert.equal(h.get('status-text').textContent, '已连接');
  assert.equal(h.get('ae-version').textContent, 'After Effects 27.0');
  assert.equal(h.get('command-count').textContent, '3 项已完成');
  fire(h.timers, 21000);
  assert.equal(h.get('status-text').textContent, '已连接', 'watchdog must not clobber a live status');
  assert.equal(h.get('ae-version').textContent, 'After Effects 27.0');
});

test('settings-only response produces the targeted "状态广播未送达" diagnostic', () => {
  const h = makePanelHost();
  h.statusListeners['com.aftereffectsmcp.bridge.settings']({
    data: JSON.stringify({ available: true, allowDialogDismiss: false, path: 'C:/x.json' }),
  });
  fire(h.timers, 5000);
  assert.match(h.get('ae-version').textContent, /状态广播未送达/);
  assert.match(h.get('activity-log').children[0].textContent, /状态广播未送达/);
});

// 2026-11-27 real-CEP finding: the service page has no DOM, so writing
// versionText (a stub) never reached the panel — "After Effects" stayed "-".
// Drive panel.js's real onopen in a VM and inspect the emitted STATUS_EVENT.
const panelSource = readFileSync(join(JS, 'panel.js'), 'utf8');
const RealDate = Date;
// Fully controllable VM host for panel.js: fake clock, fake timers, fake
// WebSocket peers, a shared-config read hook and manual evalScript callbacks.
function makeServiceHost(options = {}) {
  const statusFrames = [];
  const eventFrames = [];
  const sockets = [];
  const evals = [];
  const csListeners = {};
  const timers = new Map();
  const unloadHandlers = [];
  let configListener;
  let seq = 0;
  let clock = 1700000000000;
  let config = options.config === undefined
    ? { host: '127.0.0.1', port: 19728, token: 'tk' }
    : options.config;
  let uiSettings = { allowDialogDismiss: false, saveCopyBeforeWork: false, ...(options.settings || {}) };
  const writes = [];
  const settingsStore = {
    readUiSettings: () => ({ settings: { ...uiSettings }, error: null }),
    settingsPath: () => 'C:/tmp/ui-settings.json',
    writeUiSettings: (patch) => {
      writes.push(patch);
      for (const k of Object.keys(patch)) uiSettings[k] = patch[k] === true;
      return { ok: true, atomic: true };
    },
  };
  class FakeDate {
    static now() { return clock; }
    toLocaleTimeString() { return '00:00:00'; }
    toISOString() { return new RealDate(clock).toISOString(); }
  }
  class FakeCSInterface {
    getHostEnvironment() { return { appName: 'AEFT', appVersion: '27.0', appId: 'AEFT', ...options.hostEnvironment }; }
    evalScript(script, cb) {
      if (script === '$._aeMcp.describeHost()') {
        if (options.hostProbe) options.hostProbe(cb);
        else cb('EvalScript error.');
        return;
      }
      evals.push({ script, cb });
    }
    addEventListener(type, fn) { csListeners[type] = fn; }
    dispatchEvent(event) {
      const payload = JSON.parse(event.data);
      eventFrames.push({ type: event.type, payload, raw: event.data });
      if (event.type === 'com.aftereffectsmcp.bridge.status') statusFrames.push(payload);
    }
    requestOpenExtension() {}
  }
  class FakeCSEvent {
    constructor(type, scope) { this.type = type; this.scope = scope; this.data = ''; }
  }
  class FakeWebSocket {
    constructor(url) {
      if (options.throwOnConstruct === true || (typeof options.throwOnConstruct === 'function' && options.throwOnConstruct(sockets.length))) {
        throw new Error('构造失败');
      }
      this.url = url; this.readyState = 0; this.sent = []; this.closed = false;
      sockets.push(this); FakeWebSocket.instance = this;
    }
    send(data) {
      const frame = JSON.parse(data);
      if (options.throwOnSend?.(frame)) throw new Error('发送失败');
      this.sent.push(frame);
    }
    close(code, reason) {
      this.closed = true; this.readyState = 3; this.closeArgs = [code, reason];
      if (this.onclose) this.onclose({ code: code === undefined ? 1005 : code, reason });
    }
    open() { this.readyState = 1; if (this.onopen) this.onopen(); }
    message(obj) { if (this.onmessage) this.onmessage({ data: typeof obj === 'string' ? obj : JSON.stringify(obj) }); }
    error() { if (this.onerror) this.onerror({}); }
  }
  FakeWebSocket.OPEN = 1;
  const addTimer = (fn, delay) => { const id = ++seq; timers.set(id, { id, fn, delay }); return id; };
  const delTimer = (id) => { timers.delete(id); };
  const fakeRequire = (id) => {
    if (id === 'fs') return {
      watchFile: (_file, _opts, listener) => { configListener = listener; },
      unwatchFile: (_file, listener) => { if (configListener === listener) configListener = undefined; },
      readFileSync: () => {
        const raw = typeof config === 'function' ? config() : config;
        if (raw === null || raw === undefined) throw new Error('ENOENT: config.json');
        return typeof raw === 'string' ? raw : JSON.stringify(raw);
      },
    };
    if (id === 'path') return { join: (...parts) => parts.join('/'), dirname: (p) => p.replace(/\/[^/]+$/, ''), basename: (p) => p.split('/').pop(), extname: (p) => (/\.[^./]+$/.exec(p) || [''])[0] };
    if (id === 'os') return { homedir: () => 'C:/Users/test' };
    if (id.indexOf('settings-store') >= 0) return settingsStore;
    return {};
  };
  const ctx = {
    console, CSInterface: FakeCSInterface, CSEvent: FakeCSEvent, WebSocket: FakeWebSocket,
    require: fakeRequire, Promise, Date: FakeDate, JSON, encodeURIComponent,
    process: { env: options.env || {} },
    document: { getElementById: () => null, createElement: () => ({ textContent: '', className: '' }) },
    setTimeout: addTimer, clearTimeout: delTimer,
  };
  ctx.window = ctx;
  ctx.AeToolkitLifecycle = options.lifecycle;
  ctx.window.addEventListener = (type, fn) => { if (type === 'beforeunload') unloadHandlers.push(fn); };
  createContext(ctx);
  runInContext(panelSource, ctx);
  return {
    statusFrames, eventFrames, writes, settingsStore, sockets, evals, csListeners, timers, ctx,
    settingsFrames: () => eventFrames.filter((f) => f.type === 'com.aftereffectsmcp.bridge.settings').map((f) => f.payload),
    get socket() { return FakeWebSocket.instance; },
    fire(delay) {
      [...timers.values()].filter((t) => t.delay === delay).forEach((t) => { timers.delete(t.id); t.fn(); });
    },
    delays: () => [...timers.values()].map((t) => t.delay).sort((a, b) => a - b),
    setConfig(v) { config = v; },
    notifyConfigChange() { configListener?.(); },
    hasConfigWatcher() { return Boolean(configListener); },
    advance(ms) { clock += ms; },
    unload() { unloadHandlers.forEach((fn) => fn()); },
    frames: (ws) => ws.sent,
  };
}
const cmd = (id, timeoutMs = 30000, operation = 'project.info') =>
  ({ type: 'command', id, operation, args: {}, timeoutMs });
const resolveEval = (h, ok = true) => {
  const e = h.evals.shift();
  assert.ok(e, 'expected one evalScript call');
  e.cb(JSON.stringify({ type: 'response', id: 'x', ok, result: ok ? {} : null }));
  return e;
};
const flushQueue = () => new Promise((resolve) => setImmediate(resolve));

test('service broadcasts the real AE version on WebSocket open (no DOM)', () => {
  const h = makeServiceHost();
  assert.ok(h.socket, 'connect() must have created a WebSocket');
  const before = h.statusFrames.length;
  h.socket.open();
  const after = h.statusFrames.slice(before);
  assert.ok(after.length >= 2, `expected status broadcasts on open, got ${after.length}`);
  assert.equal(after[after.length - 1].state, 'connected');
  assert.equal(after[after.length - 1].text, '已连接');
  assert.equal(after[after.length - 1].version, 'AEFT 27.0');
  assert.equal(after[after.length - 1].address, '127.0.0.1:19728');
  assert.ok(after.some((f) => f.version === 'AEFT 27.0'), 'at least one broadcast must carry the version');
});

test('hello advertises the stable wire version and optional heartbeat capability', () => {
  const h = makeServiceHost();
  h.socket.open();
  const hello = h.sockets[0].sent.find((f) => f.type === 'hello');
  assert.ok(hello);
  assert.equal(hello.extensionVersion, '0.2.11-rc.3');
  assert.ok(hello.capabilities.includes('selection.get'));
  assert.ok(hello.capabilities.includes('heartbeat'));
  assert.ok(hello.capabilities.includes('ack'), 'existing capabilities must be preserved');
  assert.equal(hello.protocolVersion, 1);
});

test('optional host probe enriches the existing hello after CEP registration', () => {
  let report;
  const h = makeServiceHost({
    hostEnvironment: { appVersion: '26.5', appSkinInfo: { baseFontFamily: 'Adobe Clean' } },
    hostProbe: (callback) => { report = callback; },
  });
  h.socket.open();
  const [initial] = h.socket.sent;
  assert.deepEqual(initial.app, { name: 'AEFT', version: '26.5' });
  const app = {
    name: 'After Effects', version: '26.5.1x78', buildName: 'standard', buildNumber: 78,
    installPath: 'D:/Adobe/After Effects',
    features: { compId: 7, layerId: true, framePreview: true, renderers: ['Classic 3D'], motionRig: null, propertyBake: false },
  };
  report(JSON.stringify(app));
  assert.deepEqual(h.socket.sent, [initial, { ...initial, app }]);
  assert.equal(h.statusFrames.at(-1).version, 'After Effects 26.5.1x78');
});

test('missing or late host probe cannot block command processing or replace a newer hello', async () => {
  let report;
  const h = makeServiceHost({
    hostEnvironment: { appVersion: 'CEP 12.0' },
    hostProbe: (callback) => { report = callback; },
  });
  const first = h.socket;
  first.open();
  assert.equal(first.sent[0].app.version, 'unknown');
  first.message(cmd('probe-pending'));
  await flushQueue();
  assert.equal(first.sent.at(-1).type, 'ack');
  resolveEval(h);
  await flushQueue();
  assert.equal(first.sent.at(-1).type, 'response');

  first.close(1006);
  h.fire(1000);
  const second = h.socket;
  second.open();
  report(JSON.stringify({ name: 'After Effects', version: '27.0' }));
  assert.deepEqual(second.sent.map((frame) => frame.app), [{ name: 'AEFT', version: 'unknown' }]);
});

test('heartbeat arms the 120s silence watchdog and is acked on the same socket', () => {
  const h = makeServiceHost();
  const ws = h.sockets[0];
  ws.open();
  assert.ok(!h.delays().includes(120000), 'watchdog must not exist before the first heartbeat');
  ws.message({ type: 'heartbeat', nonce: 'n-1' });
  const ack = ws.sent.find((f) => f.type === 'heartbeat_ack');
  assert.deepEqual(ack, { type: 'heartbeat_ack', nonce: 'n-1' });
  assert.ok(h.delays().includes(120000), 'first heartbeat must start the watchdog');
  assert.equal(h.delays().filter((d) => d === 120000).length, 1, 'only one silence timer');
  ws.message({ type: 'heartbeat', nonce: 'n-2' });
  assert.equal(ws.sent.filter((f) => f.type === 'heartbeat_ack').length, 2);
  assert.equal(h.delays().filter((d) => d === 120000).length, 1, 'heartbeat reschedules, never stacks timers');
  assert.deepEqual(ws.sent.filter((f) => f.type === 'heartbeat_ack').map((f) => f.nonce), ['n-1', 'n-2']);
});

test('legacy service without heartbeat never arms the silence watchdog', () => {
  const h = makeServiceHost();
  const ws = h.sockets[0];
  ws.open();
  ws.message({ type: 'command', id: 'c1', operation: 'project.info', args: {}, timeoutMs: 30000 });
  assert.ok(!h.delays().includes(120000), 'old services must stay compatible');
  h.fire(120000);
  assert.equal(h.sockets.length, 1, 'no reconnect without heartbeats');
});

test('any ordinary server message resets the armed watchdog; 120s silence reconnects', () => {
  const h = makeServiceHost();
  const ws = h.sockets[0];
  ws.open();
  ws.message({ type: 'heartbeat', nonce: 'a' });
  const t1 = [...h.timers.values()].find((t) => t.delay === 120000).id;
  ws.message({ type: 'unknown', whatever: 1 });
  const t2 = [...h.timers.values()].find((t) => t.delay === 120000).id;
  assert.notEqual(t2, t1, 'ordinary frame must reschedule the watchdog');
  assert.equal(h.delays().filter((d) => d === 120000).length, 1);
  assert.equal(h.sockets.length, 1);
  ws.message(cmd('keepalive'));
  const t3 = [...h.timers.values()].find((t) => t.delay === 120000).id;
  assert.notEqual(t3, t2, 'a command frame also resets the watchdog');
  h.fire(120000);
  h.fire(1000);
  assert.equal(h.sockets.length, 2, 'silence timeout must create a fresh socket');
  assert.equal(ws.readyState, 3, 'old socket retired');
  assert.equal(h.statusFrames[h.statusFrames.length - 1].text, '正在连接…');
});

test('~8s handshake open watchdog reconnects a socket that never opens', () => {
  const h = makeServiceHost();
  assert.equal(h.sockets.length, 1);
  assert.ok(h.delays().includes(8000));
  h.fire(8000);
  assert.equal(h.sockets[0].readyState, 3);
  h.fire(1000);
  assert.equal(h.sockets.length, 2);
  assert.ok(h.delays().includes(8000), 'new socket gets its own handshake watchdog');
  assert.equal(h.delays().filter((d) => d === 8000).length, 1);
});

test('onopen clears the handshake watchdog', () => {
  const h = makeServiceHost();
  h.socket.open();
  assert.ok(!h.delays().includes(8000));
});

test('error, close(1000) and constructor failure all keep the service alive', () => {
  const h = makeServiceHost();
  h.sockets[0].open();
  h.sockets[0].error();
  assert.equal(h.sockets.length, 1);
  assert.equal(h.delays().filter((d) => d === 1000).length, 1, 'error schedules exactly one retry');
  h.fire(1000);
  assert.equal(h.sockets.length, 2);
  h.sockets[1].open();
  h.sockets[1].close(1000, 'normal');
  assert.equal(h.delays().filter((d) => d === 1000).length, 1, 'code 1000 must NOT suppress reconnect');
  h.fire(1000);
  assert.equal(h.sockets.length, 3);
});

test('constructor failure is a normal backoff path', () => {
  const h = makeServiceHost({ throwOnConstruct: (n) => n === 1 });
  assert.equal(h.sockets.length, 1);
  h.sockets[0].open();
  h.sockets[0].close(1006);
  h.fire(1000);
  assert.equal(h.sockets.length, 1, 'second construction threw');
  assert.ok(h.delays().includes(1500), 'backoff continues');
});

test('unload stops all reconnect/watchdog activity, including its own close event', () => {
  const h = makeServiceHost();
  const ws = h.sockets[0];
  ws.open();
  ws.message({ type: 'heartbeat', nonce: 'x' });
  h.unload();
  assert.equal(ws.closeArgs[0], 1000);
  assert.deepEqual(h.delays(), [400, 1600], 'all watchdog/reconnect timers cleared on unload');
  h.sockets[0].onclose && h.sockets[0].onclose({ code: 1000 });
  assert.deepEqual(h.delays(), [400, 1600]);
  assert.equal(h.sockets.length, 1);
});

test('4001 uses the slow retry path to avoid contending with the healthy AE', () => {
  const h = makeServiceHost();
  h.sockets[0].open();
  h.sockets[0].close(4001, 'Replaced by a newer After Effects session');
  assert.ok(h.delays().includes(60000), '4001 must retry slowly');
  assert.ok(!h.delays().includes(1000));
  h.fire(60000);
  assert.equal(h.sockets.length, 2);
});

test('only one reconnect timer survives stacked failure paths', () => {
  const h = makeServiceHost();
  h.sockets[0].open();
  h.sockets[0].error();
  h.sockets[0].error(); // detached handler must not schedule a second timer
  assert.equal(h.delays().filter((d) => d === 1000).length, 1);
  h.csListeners['com.aftereffectsmcp.bridge.cmd']({ data: JSON.stringify({ cmd: 'reconnect' }) });
  assert.equal(h.sockets.length, 2, 'explicit reconnect retires the old socket');
  assert.ok(!h.delays().includes(1000), 'connect() clears the pending reconnect timer');
  h.fire(1000);
  assert.equal(h.sockets.length, 2, 'the scheduled timer must have been cancelled by connect()');
  h.sockets[1].error();
  assert.equal(h.delays().filter((d) => d === 1000).length, 1);
});

test('old socket events cannot touch the new socket or status', () => {
  const h = makeServiceHost();
  const old = h.sockets[0];
  old.open();
  old.message({ type: 'heartbeat', nonce: 'old' });
  old.close(1006);
  h.fire(1000);
  const fresh = h.sockets[1];
  fresh.open();
  const statusBefore = h.statusFrames.length;
  old.onmessage && old.onmessage({ data: JSON.stringify({ type: 'heartbeat', nonce: 'late' }) });
  old.onerror && old.onerror({});
  old.onclose && old.onclose({ code: 1000 });
  assert.equal(h.statusFrames.length, statusBefore, 'stale handlers detached');
  assert.equal(fresh.sent.filter((f) => f.type === 'heartbeat_ack').length, 0);
  assert.equal(h.sockets.length, 2);
  assert.ok(!h.delays().includes(1000));
});

test('config is re-read on every reconnect (new port/token in the URL)', () => {
  let reads = 0;
  const h = makeServiceHost({ config: () => {
    reads += 1;
    return reads === 1 ? { host: '127.0.0.1', port: 19728, token: 'old' }
      : { host: 'localhost', port: 19729, token: 'new tk' };
  } });
  assert.ok(h.sockets[0].url.includes('19728'));
  h.sockets[0].open();
  h.sockets[0].close(1006);
  h.fire(1000);
  assert.ok(h.sockets[1].url.includes('19729'));
  assert.ok(h.sockets[1].url.includes('new%20tk'));
  assert.equal(reads, 2);
});

test('published config wakes disconnected CEP immediately and leaves a healthy connection intact', () => {
  const h = makeServiceHost({ config: null });
  assert.equal(h.sockets.length, 0);
  assert.ok(h.hasConfigWatcher());
  h.setConfig({ host: '127.0.0.1', port: 19729, token: 'first' });
  h.notifyConfigChange();
  assert.equal(h.sockets.length, 1);
  assert.match(h.socket.url, /19729\/bridge/);
  assert.ok(!h.delays().includes(1000), 'config publication replaces the pending retry');
  h.socket.open();
  h.setConfig({ host: '127.0.0.1', port: 19730, token: 'other' });
  h.notifyConfigChange();
  assert.equal(h.sockets.length, 1);
  assert.equal(h.socket.closed, false);
  h.unload();
  assert.equal(h.hasConfigWatcher(), false);
});

test('toolkit runner environment keeps its CEP from registering as the GUI host', () => {
  const h = makeServiceHost({ env: { AE_TK_HEADLESS_CMD: 'cmd.json', AE_TK_HEADLESS_OUT: 'out.json' } });
  assert.equal(h.sockets.length, 0);
  assert.equal(h.hasConfigWatcher(), false);
});

test('missing config keeps retrying with capped backoff', () => {
  const h = makeServiceHost({ config: null });
  assert.equal(h.sockets.length, 0);
  assert.equal(h.statusFrames[h.statusFrames.length - 1].text, '正在等待 MCP 服务');
  for (let i = 0; i < 8; i++) {
    const d = h.delays().find((x) => x !== 400 && x !== 1600);
    assert.ok(d, 'one reconnect timer pending');
    assert.ok(d <= 10000, 'backoff capped at 10s');
    h.fire(d);
  }
  assert.ok(h.delays().includes(10000), 'backoff capped at 10s');
  assert.equal(h.sockets.length, 0);
});

test('socket-bound command closure: stale queued commands and expired timeouts never run', async () => {
  const h = makeServiceHost();
  const old = h.sockets[0];
  old.open();
  // First command starts evalScript and stays pending, holding the queue.
  old.message(cmd('running', 30000));
  await flushQueue();
  assert.equal(h.evals.length, 1, 'running ExtendScript must be the only eval');
  old.message(cmd('stale', 30000));
  old.close(1006);
  h.fire(1000);
  const fresh = h.sockets[1];
  fresh.open();
  resolveEval(h);                 // finish the in-flight ExtendScript
  await flushQueue();
  await flushQueue();
  assert.equal(h.evals.length, 0, 'queued command from old socket must be dropped');
  assert.equal(fresh.sent.filter((f) => f.type === 'ack').length, 0);
  assert.ok(fresh.sent.every((f) => f.id !== 'stale'));
  assert.equal(old.sent.filter((f) => f.type === 'response' && f.id === 'running').length, 0,
    'a response for a retired connection is dropped, never redirected');
});

test('old connection response/ack is never delivered to the new connection', async () => {
  const h = makeServiceHost();
  const old = h.sockets[0];
  old.open();
  old.message(cmd('c-old', 30000));
  await flushQueue();
  old.close(1006);
  h.fire(1000);
  const fresh = h.sockets[1];
  fresh.open();
  resolveEval(h);
  await flushQueue();
  assert.equal(old.sent.filter((f) => f.type === 'response' && f.id === 'c-old').length, 0);
  assert.equal(fresh.sent.filter((f) => f.type === 'ack' || f.type === 'response').length, 0);
});

test('a queued command past its timeoutMs is dropped even on the same socket', async () => {
  const h = makeServiceHost();
  const ws = h.sockets[0];
  ws.open();
  ws.message(cmd('blocker', 30000));
  await flushQueue();
  ws.message(cmd('expired', 100));
  h.advance(101);
  resolveEval(h);
  await flushQueue();
  await flushQueue();
  assert.equal(h.evals.length, 0, 'expired command must not reach ExtendScript');
  assert.equal(ws.sent.filter((f) => f.type === 'ack' && f.id === 'expired').length, 0);
});

test('a late-delivered command is discarded before pickup using the service deadline', async () => {
  const h = makeServiceHost();
  const ws = h.sockets[0];
  ws.open();
  ws.message({ ...cmd('late-arrival'), deadlineAt: 1 });
  await flushQueue();
  assert.equal(h.evals.length, 0);
  assert.equal(ws.sent.some((frame) => frame.type === 'ack' && frame.id === 'late-arrival'), false);
});

test('status UI stays coherent through heartbeat, silence and reconnect', () => {
  const h = makeServiceHost();
  const ws = h.sockets[0];
  ws.open();
  assert.equal(h.statusFrames[h.statusFrames.length - 1].state, 'connected');
  ws.message({ type: 'heartbeat', nonce: 'n' });
  h.fire(120000);
  assert.equal(h.statusFrames[h.statusFrames.length - 1].state, 'error');
  assert.equal(h.statusFrames[h.statusFrames.length - 1].text, '服务无响应 — 正在重连');
  h.fire(1000);
  assert.equal(h.statusFrames[h.statusFrames.length - 1].text, '正在连接…');
  assert.equal(h.statusFrames[h.statusFrames.length - 1].address, '127.0.0.1:19728');
  h.sockets[1].open();
  const last = h.statusFrames[h.statusFrames.length - 1];
  assert.equal(last.state, 'connected');
  assert.equal(last.text, '已连接');
  assert.equal(last.version, 'AEFT 27.0');
  assert.equal(last.completed, 0);
  assert.ok(Array.isArray(last.log) && last.log.length > 0);
});

test('disconnect never resets the ExtendScript queue or replays concurrently', async () => {
  const h = makeServiceHost();
  const ws = h.sockets[0];
  ws.open();
  ws.message(cmd('a', 30000));
  await flushQueue();
  ws.message(cmd('b', 30000));
  ws.close(1006);
  h.fire(1000);
  const fresh = h.sockets[1];
  fresh.open();
  fresh.message(cmd('c', 30000));
  await flushQueue();
  assert.equal(h.evals.length, 1, 'only the running eval may exist while it is blocked');
  resolveEval(h);
  await flushQueue();
  await flushQueue();
  await flushQueue();
  assert.equal(h.evals.length, 1, 'only the NEW connection command may start, after the old eval finished');
  assert.ok(h.evals[0].script.includes('"id\\":\\"c\\"'), 'the queued command is c, not stale b');
  assert.equal(fresh.sent.filter((f) => f.type === 'ack' && f.id === 'b').length, 0);
});

// ---- "agent 每次工作前先保存" (saveCopyBeforeWork) ----------------------------
const CMD = 'com.aftereffectsmcp.bridge.cmd';
const SET = 'com.aftereffectsmcp.bridge.settings';
const UPDATE = 'com.aftereffectsmcp.bridge.update';

test('CEP update flow waits for an explicit click to check and a second click to install', () => {
  assert.match(indexSource, /id="update-check-button"[^>]*>检查更新</);
  assert.match(indexSource, /id="update-state" role="status"/);
  const service = makeServiceHost();
  const ui = makePanelHost({
    nativeVisible: false,
    onCommand: (event) => service.csListeners[CMD](event),
  });
  function flushEvents() {
    for (const { type, raw } of service.eventFrames.splice(0)) ui.statusListeners[type]?.({ data: raw });
  }
  const ws = service.socket;
  const check = ui.get('update-check-button');
  const install = ui.get('update-install-button');
  const status = ui.get('update-state');
  const requests = () => ws.sent.filter((frame) => frame.type === 'update.request');
  assert.equal(check.disabled, true);
  assert.equal(install.hidden, true);
  ws.open();
  flushEvents();
  assert.equal(check.disabled, false);
  assert.equal(requests().length, 0);

  check.listeners.click();
  assert.equal(check.disabled, true);
  assert.match(status.textContent, /正在检查/);
  check.listeners.click();
  install.listeners.click();
  const [request] = requests();
  assert.deepEqual(requests(), [{ type: 'update.request', id: ui.sent.at(-1).id, action: 'check' }]);

  ws.message({ type: 'update.result', id: 'unrelated', ok: true, message: '不相关' });
  flushEvents();
  assert.equal(check.disabled, true);
  ws.message({ type: 'update.result', id: request.id, ok: true, available: true, version: '0.2.7', message: '发现新版本' });
  assert.doesNotMatch(service.eventFrames.at(-1).raw, /[^\x00-\x7f]/);
  flushEvents();
  assert.equal(check.disabled, false);
  assert.equal(install.hidden, false);
  assert.equal(install.textContent, '更新到 v0.2.7');
  assert.equal(requests().length, 1);

  install.listeners.click();
  install.listeners.click();
  assert.equal(requests().length, 2);
  assert.equal(requests()[1].action, 'install');
  assert.notEqual(requests()[1].id, request.id);
  const message = '已安装 v0.2.7，请重启 After Effects 和 MCP 客户端。';
  ws.message({ type: 'update.result', id: requests()[1].id, ok: true, version: '0.2.7', message });
  flushEvents();
  assert.equal(status.textContent, message);
  assert.equal(install.hidden, true);
  assert.equal(service.evals.length, 0, 'updating must never execute any ExtendScript');
});

test('CEP service handles busy, timeout, stale replies and disconnect without replay', () => {
  const h = makeServiceHost();
  const request = (id, action) => h.csListeners[CMD]({ data: JSON.stringify({ cmd: 'update', id, action }) });
  const results = () => h.eventFrames.filter((f) => f.type === UPDATE).map((f) => f.payload);
  const ws = h.socket;
  request('offline', 'check');
  assert.equal(ws.sent.length, 0);
  assert.match(results().at(-1).message, /重新连接/);
  ws.open();
  request('checking', 'check');
  request('checking', 'check');
  request('from-another-panel', 'install');
  assert.equal(ws.sent.filter((f) => f.type === 'update.request').length, 1);
  assert.equal(results().at(-1).id, 'from-another-panel');
  assert.match(results().at(-1).message, /正在进行/);
  h.fire(65000);
  assert.equal(results().at(-1).id, 'checking');
  assert.match(results().at(-1).message, /超时/);
  const previousResults = results().length;
  ws.message({ type: 'update.result', id: 'checking', ok: true, message: '迟到' });
  assert.equal(results().length, previousResults);

  request('installing', 'install');
  ws.close(1006);
  assert.equal(results().at(-1).id, 'installing');
  assert.match(results().at(-1).message, /已断开/);
  assert.ok(!h.delays().includes(365000));
  h.fire(1000);
  h.socket.open();
  assert.deepEqual(h.socket.sent.map((f) => f.type), ['hello']);
});

test('CEP service does not issue update requests over a failed hello', () => {
  const h = makeServiceHost({ throwOnSend: (frame) => frame.type === 'hello' });
  h.socket.open();
  h.csListeners[CMD]({ data: { cmd: 'update', id: 'check', action: 'check' } });
  assert.deepEqual(h.socket.sent, []);
  assert.equal(h.socket.closed, true);
  assert.equal(h.statusFrames.at(-1).state, 'error');
  assert.equal(h.eventFrames.at(-1).payload.ok, false);
});

test('CEP update panel recovers if the result event never arrives', () => {
  const h = makePanelHost();
  h.statusListeners['com.aftereffectsmcp.bridge.status']({ data: { state: 'connected' } });
  const button = h.get('update-check-button');
  button.listeners.click();
  const request = h.sent.at(-1);
  assert.equal(button.disabled, true);
  fire(h.timers, 67000);
  assert.match(h.get('update-state').textContent, /超时/);
  assert.equal(button.disabled, false);
  h.statusListeners[UPDATE]({ data: { id: request.id, ok: true, available: true, version: '0.2.7' } });
  assert.equal(h.get('update-install-button').hidden, true, 'late result cannot restore an expired install offer');
});

test('index.html ships the switch name and NO static policy text (2026-12-21)', () => {
  assert.match(indexSource, /id="save-copy-toggle"/);
  assert.match(indexSource, /agent 每次工作前先保存/);
  assert.match(indexSource, /id="save-copy-state"/);
  assert.match(indexSource, /id="save-copy-source"/);
  // 2026-12-21: 新开关单击即生效，面板不再有确认行 / 「确认开启？」文案。
  assert.doesNotMatch(indexSource, /id="save-copy-confirm"/);
  assert.doesNotMatch(indexSource, /save-copy-yes|save-copy-no/);
  assert.doesNotMatch(indexSource, /确认开启？/);
  // 常态无冗长说明：静态 policy 段已删除，长句不得再出现在面板 HTML 中。
  assert.doesNotMatch(indexSource, /id="save-copy-policy"/);
  assert.doesNotMatch(indexSource, /默认不保存、不另存、不新建工程/);
  assert.doesNotMatch(indexSource, /始终使用你打开的工程/);
  assert.doesNotMatch(indexSource, /AE_TK_SAVE_COPY=0 可强制关闭/);
});

test('status-ui.js registers NO confirm flow for the save-copy switch (2026-12-21)', () => {
  assert.doesNotMatch(uiSource, /save-copy-confirm/);
  assert.doesNotMatch(uiSource, /save-copy-yes/);
  assert.doesNotMatch(uiSource, /save-copy-no/);
  assert.match(uiSource, /send\('setSaveCopyBeforeWork', \{ enabled: saveCopyToggle\.checked \}\)/);
});

test('settings broadcast carries BOTH keys plus the preflight observation', () => {
  const h = makeServiceHost();
  h.socket.open();
  const frames = h.settingsFrames();
  assert.ok(frames.length >= 1, 'service must broadcast settings on open');
  const last = frames[frames.length - 1];
  assert.equal(last.available, true);
  assert.equal(last.allowDialogDismiss, false);
  assert.equal(last.saveCopyBeforeWork, false);
  assert.equal(last.saveCopyStatus, null);
  assert.equal(last.saveCopyError, null);
});

test('setSaveCopyBeforeWork writes ONLY the new key and rebroadcasts both keys', () => {
  const h = makeServiceHost({ settings: { allowDialogDismiss: true } });
  h.csListeners[CMD]({ data: JSON.stringify({ cmd: 'setSaveCopyBeforeWork', enabled: true }) });
  assert.deepEqual(JSON.parse(JSON.stringify(h.writes)), [{ saveCopyBeforeWork: true }], 'must NOT clobber allowDialogDismiss');
  let last = h.settingsFrames().at(-1);
  assert.equal(last.saveCopyBeforeWork, true);
  assert.equal(last.allowDialogDismiss, true);
  h.csListeners[CMD]({ data: JSON.stringify({ cmd: 'setSaveCopyBeforeWork', enabled: false }) });
  assert.deepEqual(JSON.parse(JSON.stringify(h.writes[1])), { saveCopyBeforeWork: false });
  last = h.settingsFrames().at(-1);
  assert.equal(last.saveCopyBeforeWork, false);
  assert.equal(last.allowDialogDismiss, true, 'dialog switch still intact');
});

test('setDialogDismiss leaves the new key alone', () => {
  const h = makeServiceHost({ settings: { saveCopyBeforeWork: true } });
  h.csListeners[CMD]({ data: JSON.stringify({ cmd: 'setDialogDismiss', enabled: true }) });
  assert.deepEqual(JSON.parse(JSON.stringify(h.writes)), [{ allowDialogDismiss: true }]);
  const last = h.settingsFrames().at(-1);
  assert.equal(last.allowDialogDismiss, true);
  assert.equal(last.saveCopyBeforeWork, true);
});

test('status UI: single click applies, no confirm row, still explicit on failure', () => {
  const h = makePanelHost();
  const t = h.get('save-copy-toggle');
  h.statusListeners[SET]({ data: JSON.stringify({
    available: true, allowDialogDismiss: false, saveCopyBeforeWork: false, path: 'C:/x.json',
  }) });
  assert.equal(t.disabled, false);
  // 常态无冗长说明：开关 checked 状态本身已说明一切。
  assert.equal(h.get('save-copy-state').hidden, true);
  assert.equal(h.get('save-copy-state').textContent, '');
  assert.equal(h.get('save-copy-source').hidden, true);
  assert.equal(h.get('save-copy-source').textContent, '');
  assert.equal(h.get('dialog-dismiss-state').hidden, true);
  assert.equal(h.get('dialog-dismiss-source').textContent, '');
  // 单击即生效：一次 change 就发 CMD_EVENT，不显示确认行 / 「请再确认」/「已取消」。
  t.checked = true;
  t.listeners.change();
  assert.equal(t.checked, true, 'must not roll the switch back');
  assert.equal(h.get('save-copy-state').hidden, true, 'no confirm line');
  assert.equal(h.get('save-copy-state').textContent, '');
  assert.deepEqual(h.sent.at(-1), { cmd: 'setSaveCopyBeforeWork', enabled: true });
  assert.equal(h.sent.filter((m) => m.cmd === 'setSaveCopyBeforeWork').length, 1);
  // 关闭也立即生效，同样没有确认行。
  t.checked = false;
  t.listeners.change();
  assert.equal(t.checked, false);
  assert.deepEqual(h.sent.at(-1), { cmd: 'setSaveCopyBeforeWork', enabled: false });
  assert.equal(h.sent.filter((m) => m.cmd === 'setSaveCopyBeforeWork').length, 2);
  assert.equal(h.get('save-copy-state').hidden, true);
  assert.equal(h.get('save-copy-state').textContent, '');
  // 旧「允许关闭意外弹窗」开关的二次确认仍保留，不受本次改动影响。
  const dt = h.get('dialog-dismiss-toggle');
  dt.checked = true;
  dt.listeners.change();
  assert.equal(dt.checked, false);
  assert.equal(h.get('dialog-dismiss-confirm').hidden, false);
  assert.equal(h.get('dialog-dismiss-state').textContent, '请再确认');
  assert.equal(h.sent.filter((m) => m.cmd === 'setDialogDismiss').length, 0);
  h.get('dialog-dismiss-yes').listeners.click();
  assert.deepEqual(h.sent.at(-1), { cmd: 'setDialogDismiss', enabled: true });
  // A reported save/copy failure is visible but does not disable the switch.
  h.statusListeners[SET]({ data: JSON.stringify({
    available: true, allowDialogDismiss: false, saveCopyBeforeWork: true,
    path: 'C:/x.json', saveCopyError: 'copy failed',
  }) });
  assert.equal(h.get('save-copy-state').hidden, false);
  assert.equal(h.get('save-copy-state').textContent, '保存/另存失败：copy failed（未阻断）');
  assert.equal(h.get('save-copy-state').className, 'hint warning');
  assert.equal(t.disabled, false);
});

test('settings storage unavailable: short reason, no verbose source line', () => {
  const h = makePanelHost();
  h.statusListeners[SET]({ data: JSON.stringify({ available: false, error: 'NODE_DISABLED' }) });
  assert.equal(h.get('save-copy-toggle').disabled, true);
  assert.equal(h.get('save-copy-state').textContent, '开关不可用（桥接服务未运行）');
  assert.equal(h.get('save-copy-source').hidden, true);
  assert.equal(h.get('save-copy-source').textContent, '');
});

test('settings watchdog also disables the new switch with an explicit reason', () => {
  const h = makePanelHost();
  fire(h.timers, 5500);
  assert.equal(h.get('save-copy-toggle').disabled, true);
  assert.equal(h.get('save-copy-state').hidden, false);
  assert.equal(h.get('save-copy-state').textContent, '开关不可用（桥接服务未运行）');
  assert.equal(h.get('save-copy-source').hidden, true);
  assert.equal(h.get('save-copy-source').textContent, '');
});

const SELECTION = 'com.aftereffectsmcp.bridge.selection';
const selection = {
  comp: { id: 100, name: '合成 <入口>', frameRate: 25 },
  layers: [{ id: 200, index: 1, name: '背景' }, { id: 201, index: 4, name: '长图层名称'.repeat(60) }],
  properties: [
    { layerId: 200, layerIndex: 1, name: '位置', matchName: 'ADBE Position', path: ['ADBE Transform Group', 'ADBE Position'], selectedKeys: [{ index: 1, time: 0 }, { index: 3, time: 1.52 }] },
    { layerId: 201, layerIndex: 4, name: '不透明度', matchName: 'ADBE Opacity', path: ['ADBE Transform Group', 'ADBE Opacity'], selectedKeys: [] },
  ],
  time: 1.52, frame: 38, timecode: '00:00:01:13', selectedKeyCount: 2, truncated: true,
};
const emptySelection = {
  comp: null, layers: [], properties: [], time: null, frame: null, timecode: null, selectedKeyCount: 0, truncated: false,
};

test('AI 协作 ships a read-only timeline card with wrapping and scrollable detail', () => {
  const section = /<section class="card selection-card"[\s\S]*?<\/section>/.exec(indexSource)?.[0] || '';
  assert.match(section, />AI 协作</);
  for (const label of ['合成', '时间码', '图层', '属性', '关键帧']) assert.ok(section.includes('>' + label + '<'));
  assert.doesNotMatch(section, /button|input|标记/);
  const css = readFileSync(join(ROOT, 'ae-side', 'cep-bridge', 'css', 'panel.css'), 'utf8');
  assert.match(css, /\.selection-card dd\{[^}]*max-height:[^}]*overflow:auto[^}]*overflow-wrap:anywhere/);
});

test('AI 协作 displays Chinese names, multiple layers and properties, and selected keyframes', () => {
  const h = makePanelHost();
  const viewerId = h.sent.at(-1).viewerId;
  const reply = (snapshot) => h.statusListeners[SELECTION]({ data: JSON.stringify({ viewerId, selection: snapshot }) });
  reply(selection);
  assert.equal(h.get('selection-details').hidden, false);
  assert.equal(h.get('selection-state').textContent, '仅显示部分选择项');
  assert.equal(h.get('selection-comp').textContent, selection.comp.name);
  assert.equal(h.get('selection-comp').innerHTML, '');
  assert.equal(h.get('selection-layers').textContent, '1 · 背景\n4 · ' + selection.layers[1].name);
  assert.equal(h.get('selection-properties').textContent, '1 · 位置\n4 · 不透明度');
  assert.equal(h.get('selection-keys').textContent, '2 个已选中\n1 · 位置 · #1（0 秒）、#3（1.52 秒）');
  assert.equal(h.get('selection-timecode').textContent, '00:00:01:13 · 第 38 帧');

  reply({ ...emptySelection, comp: selection.comp, frame: 0, time: 0, timecode: '00:00:00:00' });
  assert.equal(h.get('selection-state').hidden, true);
  assert.equal(h.get('selection-details').hidden, false);
  for (const id of ['selection-layers', 'selection-properties', 'selection-keys']) {
    assert.equal(h.get(id).textContent, '未选中');
  }
  assert.equal(h.get('selection-timecode').textContent, '00:00:00:00 · 第 0 帧');

  reply(emptySelection);
  assert.equal(h.get('selection-state').textContent, '未打开合成');
  assert.equal(h.get('selection-details').hidden, true);
});

test('selection polling respects both browser and docked panel visibility', () => {
  const h = makePanelHost({ nativeVisible: false });
  const requests = () => h.sent.filter((m) => m.cmd === 'getSelection');
  assert.equal(requests().length, 0);
  h.pollSelection();
  assert.equal(requests().length, 0);

  h.setNativeVisible(true);
  h.pollSelection();
  assert.equal(requests().length, 1);
  const originalViewer = requests()[0].viewerId;
  h.setHidden(true);
  h.pollSelection();
  assert.equal(requests().length, 1);
  h.setHidden(false);
  assert.equal(requests().length, 2);
  const visibleViewer = requests().at(-1).viewerId;
  assert.notEqual(visibleViewer, originalViewer);
  h.statusListeners[SELECTION]({ data: { viewerId: originalViewer, selection } });
  assert.equal(h.get('selection-details').hidden, true);
  h.statusListeners[SELECTION]({ data: { viewerId: visibleViewer, selection } });
  assert.equal(h.get('selection-details').hidden, false);
  h.advance(10000);
  h.pollSelection();
  assert.equal(h.get('selection-details').hidden, true);
  assert.match(h.get('selection-state').textContent, /正在等待/);
});

test('selection service throttles and serialises host reads while prioritising bridge work', async () => {
  const h = makeServiceHost();
  const request = () => h.csListeners[CMD]({ data: JSON.stringify({ cmd: 'getSelection', viewerId: 'panel-current' }) });
  const selectionFrames = () => h.eventFrames.filter((f) => f.type === SELECTION);
  assert.equal(h.evals.length, 0, 'hidden background service does not schedule a read');
  request();
  await flushQueue();
  assert.equal(h.evals.length, 1, 'selection works before MCP connects');
  assert.match(h.evals[0].script, /selection\.get/);
  h.advance(3000);
  request();
  await flushQueue();
  assert.equal(h.evals.length, 1, 'duplicate ticks cannot overlap a host evaluation');

  h.socket.open();
  h.socket.message(cmd('foreground-a'));
  h.socket.message(cmd('foreground-b'));
  await flushQueue();
  assert.equal(h.evals.length, 1);
  assert.equal(h.socket.sent.filter((frame) => frame.type === 'ack').length, 0);
  h.evals.shift().cb(JSON.stringify({ ok: true, result: selection }));
  await flushQueue();
  assert.deepEqual(selectionFrames()[0].payload, { viewerId: 'panel-current', selection });
  assert.doesNotMatch(selectionFrames()[0].raw, /[^\x00-\x7f]/);
  assert.equal(h.evals.length, 1);
  assert.match(h.evals[0].script, /foreground-a/);

  request();
  await flushQueue();
  assert.equal(h.evals.length, 1);
  resolveEval(h);
  await flushQueue();
  assert.equal(h.evals.length, 1);
  assert.match(h.evals[0].script, /foreground-b/);
  resolveEval(h);
  await flushQueue();
  assert.equal(h.evals.length, 0, 'ticks received while foreground commands ran were dropped');

  request();
  await flushQueue();
  assert.equal(h.evals.length, 1);
  h.evals.shift().cb('EvalScript error.');
  await flushQueue();
  assert.deepEqual(selectionFrames().at(-1).payload, { viewerId: 'panel-current', error: '暂时无法读取当前选择' });
  request();
  assert.equal(h.evals.length, 0, 'the service independently throttles read bursts');
  h.advance(2500);
  request();
  await flushQueue();
  assert.equal(h.evals.length, 1);
  h.evals.shift().cb(JSON.stringify({ ok: true, result: emptySelection }));
  await flushQueue();
  assert.deepEqual(selectionFrames().at(-1).payload.selection, emptySelection);
  assert.equal(h.statusFrames.at(-1).completed, 2, 'polls never increment the command count');
});

test('selection polling yields if foreground work arrives before its queued evaluation starts', async () => {
  const h = makeServiceHost();
  h.socket.open();
  h.csListeners[CMD]({ data: JSON.stringify({ cmd: 'getSelection', viewerId: 'panel-current' }) });
  h.socket.message(cmd('arrived-while-poll-pending'));
  await flushQueue();
  assert.equal(h.evals.length, 1);
  assert.match(h.evals[0].script, /arrived-while-poll-pending/);
  resolveEval(h);
  await flushQueue();
  assert.equal(h.evals.length, 0);
});

test('AE-owned hidden CEP waits for verified process identity, starts on absent bridge and carries the stable identity', () => {
  const ae={pid:12345,started:'639340528307751880'};
  const starts=[]; let cb;
  const h=makeServiceHost({lifecycle:{configured:()=>true,identify:fn=>{cb=fn;},requestStart:i=>starts.push(i)}});
  assert.equal(h.sockets.length,0,'no socket or daemon start before AE identification');
  cb(ae);
  assert.equal(h.sockets.length,1);
  h.socket.error();
  assert.deepEqual(starts,[ae]);
  h.fire(1000);
  h.socket.open();
  assert.deepEqual(h.socket.sent[0].aeIdentity,ae);
  assert.deepEqual(starts,[ae]);
  h.unload();
  assert.deepEqual(starts,[ae],'CEP unloading is not a daemon stop/start request');
});
test('AE lifecycle identification failure stays offline and retries without launching or touching AE',()=>{
  let cb;const starts=[];
  const h=makeServiceHost({lifecycle:{configured:()=>true,identify:fn=>{cb=fn;},requestStart:i=>starts.push(i)}});
  cb(null);
  assert.equal(h.sockets.length,0);
  assert.deepEqual(starts,[]);
  assert.ok(h.delays().includes(5000));
  h.fire(5000);cb({pid:12345,started:'639340528307751880'});
  assert.equal(h.sockets.length,1);
});
test('synchronous socket construction failure also starts owner only after AE identity is known',()=>{
  const starts=[], ae={pid:12345,started:'639340528307751880'};
  const h=makeServiceHost({throwOnConstruct:true,lifecycle:{configured:()=>true,identify:fn=>fn(ae),requestStart:i=>starts.push(i)}});
  assert.deepEqual(starts,[ae]);assert.equal(h.sockets.length,0);
});

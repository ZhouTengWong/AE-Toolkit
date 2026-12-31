// Offline contract tests for the CEP-side "agent 每次工作前先保存" preflight.
// NO After Effects, NO real files: panel.js runs in a VM with a virtual fs, a
// virtual clock, fake evalScript callbacks and a controllable settings store.
// Product rules under test:
//   * default OFF; only a human switch can enable it; AE_TK_SAVE_COPY=0 kills it
//   * project.save uses empty args and an expectedProject guard at dispatch
//   * file=null (unsaved project) => skip everything, NEVER a modal dialog
//   * file drift / dirty uncleared / failed disk proof => refuse the copy
//   * copy goes to the SAME directory, temp file + O_EXCL/sequence, no overwrite
//   * consecutive write commands within 20s merge into ONE round
//   * ANY failure fails OPEN to the original AI write and is reported loudly
import { test } from 'node:test';
import { createHash, randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const JS = join(ROOT, 'ae-side', 'cep-bridge', 'js');
const panelSource = readFileSync(join(JS, 'panel.js'), 'utf8');
const registry = JSON.parse(readFileSync(join(ROOT, 'core', 'registry.json'), 'utf8'));
const RealDate = Date;
const PROJECT = 'C:/proj/show.aep';
const CONTEXT = { path: PROJECT, token: 'show-session' };
const STATUS_PATH = 'C:/tmp/save-copy-status.json';
const READ_OPS = [
  'project.info', 'project.items', 'comp.list', 'comp.get', 'layer.list',
  'property.get', 'render.queue', 'effect.list', 'preset.find',
  'marker.list', 'render.status', 'audio.waveform', 'project.fingerprint', 'selection.get', 'frame.preview',
];

const fakePath = {
  join: (...parts) => parts.join('/'),
  dirname: (p) => p.replace(/\/[^/]*$/, ''),
  basename: (p) => String(p).split('/').pop(),
  extname: (p) => (/\.[^./]+$/.exec(String(p)) || [''])[0],
};

function makeHost(options = {}) {
  const eventFrames = [];
  const sockets = [];
  const evals = [];
  const csListeners = {};
  const timers = new Map();
  const unloadHandlers = [];
  const scripts = [];
  const state = {
    files: new Map([[PROJECT, { size: 1234, mtimeMs: 1000, isFile: true }]]),
    existing: new Set([PROJECT]),
    tmp: new Set(),
    copies: [], links: [], unlinks: [], written: [],
    linkFailures: options.linkFailures || 0,
    statAfter: options.statAfter,
  };
  let settings = { allowDialogDismiss: false, saveCopyBeforeWork: options.enabled !== false };
  let reads = 0;
  const settingsStore = {
    readUiSettings: () => { reads += 1; return { settings: { ...settings }, error: null }; },
    settingsPath: () => 'C:/tmp/ui-settings.json',
    writeUiSettings: patch => { settings={...settings,...patch}; return {ok:true,atomic:true}; },
  };
  let seq = 0;
  let clock = 1770000000000;
  const config = options.config === undefined ? { host: '127.0.0.1', port: 19728, token: 'tk' } : options.config;

  const eexist = () => Object.assign(new Error('EEXIST'), { code: 'EEXIST' });
  const vfs = {
    constants: { COPYFILE_EXCL: 1 },
    createReadStream: (p) => { const callbacks={}; const stream={on:(e,fn)=>{callbacks[e]=fn;return stream}};Promise.resolve().then(()=>{if(!state.files.has(p))return callbacks.error(new Error('ENOENT'));callbacks.data(Buffer.from(options.corruptCopy && p!==PROJECT ? 'wrong' : 'same'));callbacks.end()});return stream; },
    readFileSync: () => (typeof config === 'string' ? config : JSON.stringify(config)),
    statSync: (p) => {
      if (p === PROJECT && state.statAfter !== undefined) {
        if (state.statAfter === null) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
        return state.statAfter;
      }
      if (!state.files.has(p)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      return state.files.get(p);
    },
    copyFileSync: (src, dst, flags) => {
      state.copies.push({ src, dst, flags });
      if (flags !== 1) throw new Error('COPYFILE_EXCL flag missing');
      state.tmp.add(dst); state.files.set(dst,{...state.files.get(src)});
    },
    linkSync: (tmp, target) => {
      if (state.linkFailures > 0) { state.linkFailures -= 1; throw eexist(); }
      if (state.existing.has(target)) throw eexist();
      state.existing.add(target); state.files.set(target,{...state.files.get(tmp)});
      state.links.push({ tmp, target });
    },
    unlinkSync: (p) => { state.unlinks.push(p); state.tmp.delete(p); },
    existsSync: (p) => state.existing.has(p),
    renameSync: (a, b) => { state.links.push({ tmp: a, target: b }); state.existing.add(b); },
    writeFileSync: (p, data) => { state.written.push({ p, data }); },
  };
  const fakeRequire = (id) => {
    if (id === 'crypto') return {createHash,randomBytes};
    if (id === 'fs') return vfs;
    if (id === 'path') return fakePath;
    if (id === 'os') return { homedir: () => 'C:/Users/test' };
    return {};
  };
  class FakeDate {
    constructor(ms) { this.ms = typeof ms === 'number' ? ms : clock; }
    static now() { return clock; }
    getFullYear() { return new RealDate(this.ms).getFullYear(); }
    getMonth() { return new RealDate(this.ms).getMonth(); }
    getDate() { return new RealDate(this.ms).getDate(); }
    getHours() { return new RealDate(this.ms).getHours(); }
    getMinutes() { return new RealDate(this.ms).getMinutes(); }
    getSeconds() { return new RealDate(this.ms).getSeconds(); }
    toISOString() { return new RealDate(this.ms).toISOString(); }
    toLocaleTimeString() { return '00:00:00'; }
  }
  class FakeCSInterface {
    getHostEnvironment() { return { appName: 'AEFT', appVersion: '27.0', appId: 'AEFT' }; }
    evalScript(script, cb) {
      if (script === '$._aeMcp.describeHost()') { cb(JSON.stringify({ name: 'After Effects', version: '27.0' })); return; }
      evals.push({ script, cb });
    }
    addEventListener(type, fn) { csListeners[type] = fn; }
    dispatchEvent(event) { eventFrames.push({ type: event.type, payload: JSON.parse(event.data) }); }
    requestOpenExtension() {}
  }
  class FakeCSEvent { constructor(type, scope) { this.type = type; this.scope = scope; this.data = ''; } }
  class FakeWebSocket {
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); }
    send(data) { this.sent.push(JSON.parse(data)); }
    close() { this.readyState = 3; }
    open() { this.readyState = 1; if (this.onopen) this.onopen(); }
    message(obj) { if (this.onmessage) this.onmessage({ data: typeof obj === 'string' ? obj : JSON.stringify(obj) }); }
  }
  FakeWebSocket.OPEN = 1;
  const addTimer = (fn, delay) => { const id = ++seq; timers.set(id, { id, fn, delay }); return id; };
  const ctx = {
    console, CSInterface: FakeCSInterface, CSEvent: FakeCSEvent, WebSocket: FakeWebSocket,
    require: fakeRequire, Promise, Date: FakeDate, JSON, encodeURIComponent,
    process: { env: { AE_TK_SAVE_COPY_STATUS_PATH: STATUS_PATH, ...(options.env || {}) }, pid: 4242 },
    document: { getElementById: () => null, createElement: () => ({ textContent: '', className: '' }) },
    setTimeout: addTimer, clearTimeout: (id) => timers.delete(id),
  };
  ctx.window = ctx;
  ctx.AeToolkitSettings = settingsStore;
  ctx.window.addEventListener = (type, fn) => { if (type === 'beforeunload') unloadHandlers.push(fn); };
  createContext(ctx);
  runInContext(panelSource, ctx);
  return {
    ctx, state, scripts, eventFrames, evals, sockets, csListeners, timers,
    get socket() { return sockets[0]; },
    get reads() { return reads; },
    setSettings(s) { settings = { ...settings, ...s }; },
    advance(ms) { clock += ms; },
    statusFrames: () => eventFrames.filter((f) => f.type === 'com.aftereffectsmcp.bridge.status').map((f) => f.payload),
    settingsFrames: () => eventFrames.filter((f) => f.type === 'com.aftereffectsmcp.bridge.settings').map((f) => f.payload),
    reports: () => state.written.filter((w) => w.p === STATUS_PATH).map((w) => JSON.parse(w.data)),
  };
}

function parseEval(script) {
  const prefix = '$._aeMcp.dispatch(';
  assert.ok(script.startsWith(prefix) && script.endsWith(')'), 'must use the single dispatch entry');
  return JSON.parse(JSON.parse(script.slice(prefix.length, -1)));
}
const flushQueue = () => new Promise((resolve) => setImmediate(resolve));
const cmd = (id, operation = 'layer.set') => ({ type: 'command', id, operation, args: {}, timeoutMs: 30000 });
const batchCmd = (id, operations, options = {}) => ({
  ...cmd(id, 'batch.execute'), args: { ...options, commands: operations.map((operation) => ({ operation, args: {} })) },
});

// Default responder: project.info returns a SAVED project; save returns ok;
// the original command gets a harmless result.
function responder(payload, overrides = {}) {
  if (payload.operation === 'project.info') {
    const info = payload.id.includes('info-after') ? (overrides.infoAfter || {}) : (overrides.infoBefore || {});
    return {
      ok: true, result: { file: PROJECT, dirty: false, ...info },
      projectContext: overrides.legacyInfo ? undefined : { ...CONTEXT, path: info.file === undefined ? PROJECT : info.file },
    };
  }
  if (payload.operation === 'project.save') {
    return overrides.saveFail ? { ok: false, message: 'CEP_EVAL_ERROR: save failed' } : { ok: true, result: { saved: true } };
  }
  return { ok: true, result: overrides.commandResult || { ok: true } };
}

function resolveEval(h, respond = responder) {
  const entry = h.evals.shift();
  assert.ok(entry, 'expected a queued host evaluation');
  const payload = parseEval(entry.script);
  h.scripts.push(payload);
  entry.cb(JSON.stringify({ type: 'response', id: payload.id, ...respond(payload) }));
  return payload;
}

async function drive(h, overrides = {}) {
  for (let i = 0; i < 40; i += 1) {
    await flushQueue();
    if (!h.evals.length) break;
    resolveEval(h, (payload) => {
      const response = responder(payload, overrides);
      return response.ok === false
        ? { ok: false, error: { code: 'CEP_EVAL_ERROR', message: response.message } }
        : response;
    });
  }
  await flushQueue();
  await flushQueue();
}
const ops = (h) => h.scripts.map((s) => s.operation);
const logs = (h) => h.statusFrames().flatMap((f) => f.log || []);

// ------------------------------------------------------------------ pure helpers
test('pure helpers are exported for offline decisions (no AE needed)', () => {
  const p = makeHost().ctx.AeToolkitSaveCopy;
  assert.ok(p, 'panel.js must expose pure save-copy helpers');
  for (const op of READ_OPS) assert.equal(p.isWriteCommand({ type: 'command', operation: op }), false, op);
  for (const op of ['project.save', 'layer.set', 'unknown.op', 'batch.run', '']) {
    assert.equal(p.isWriteCommand({ type: 'command', operation: op }), op !== '', `${op} must be WRITE (conservative)`);
  }
  assert.equal(p.isWriteCommand({ type: 'heartbeat', operation: 'layer.set' }), false);
  assert.equal(p.saveCopyEnabled(true, null), true);
  assert.equal(p.saveCopyEnabled(true, '0'), false, 'env=0 kill switch');
  assert.equal(p.saveCopyEnabled(false, '1'), false, 'NO env force-enable');
  assert.equal(p.saveCopyEnabled(false, null), false, 'default off');
  assert.equal(p.shouldStartNewRound(1000, 0, 20000), true);
  assert.equal(p.shouldStartNewRound(21001, 1000, 20000), true);
  assert.equal(p.shouldStartNewRound(20001, 1000, 20000), false);
  assert.equal(p.shouldStartNewRound(20000, 1000, 20000), false, 'consecutive writes merge');
  assert.equal(p.shouldStartNewRound(19999, 1000, 20000), false);
  const name = p.copyNameFor(PROJECT, '20261218-120000', 0);
  assert.equal(name, 'C:/proj/show.20261218-120000.aep');
  assert.equal(fakePath.dirname(name), fakePath.dirname(PROJECT), 'copy MUST stay in the original project directory');
  assert.equal(p.copyNameFor(PROJECT, '20261218-120000', 1), 'C:/proj/show.20261218-120000-2.aep');
  assert.match(p.timestampFor(new RealDate(2026, 11, 18, 9, 5, 3)), /^20261218-090503$/);
});

test('read-only allow-list stays in sync with core/registry.json access=read', () => {
  const p = makeHost().ctx.AeToolkitSaveCopy;
  const expected = registry.operations.filter((o) => o.access === 'read').map((o) => o.name).sort();
  assert.equal(READ_OPS.length, expected.length);
  assert.equal(READ_OPS.slice().sort().join(','), expected.join(','));
  for (const o of registry.operations) {
    assert.equal(p.isWriteCommand({ type: 'command', operation: o.name }), o.access !== 'read',
      `${o.name} (access=${o.access}) must match the conservative read-only rule`);
  }
  assert.equal(p.isWriteCommand({ type: 'command', operation: 'totally.unknown' }), true);
});

test('saveProof: drift, dirty and disk self-proof all refuse the copy', () => {
  const p = makeHost().ctx.AeToolkitSaveCopy;
  const before = { file: PROJECT, dirty: true };
  const after = { file: PROJECT, dirty: false };
  const st = { size: 1234, mtimeMs: 2000, isFile: true };
  const good = p.saveProof(before, after, st, st);
  assert.equal(good.ok, true);
  assert.equal(good.reason, null);
  assert.match(p.saveProof(before, { ...after, file: 'C:/other.aep' }, st, st).reason, /漂移/);
  assert.match(p.saveProof(before, { ...after, dirty: true }, st, st).reason, /dirty/);
  assert.match(p.saveProof(before, after, st, { size: 0, mtimeMs: 2000, isFile: true }).reason, /磁盘自证/);
  assert.match(p.saveProof(before, after, { size: 1, mtimeMs: 5000, isFile: true }, st).reason, /磁盘自证/);
  assert.match(p.saveProof({ file: null }, after, st, st).reason, /未命名工程/);
});

// ------------------------------------------------------------------ gating
test('default OFF: a write command produces NO preflight eval, command runs normally', async () => {
  const h = makeHost({ enabled: false });
  h.socket.open();
  h.socket.message(cmd('c1'));
  await drive(h);
  assert.equal(ops(h).join(','), 'layer.set');
  assert.equal(h.state.copies.length, 0);
  assert.equal(h.reports().length, 0);
  assert.equal(h.socket.sent.filter((f) => f.type === 'ack' && f.id === 'c1').length, 1);
  assert.equal(h.socket.sent.filter((f) => f.type === 'response' && f.id === 'c1').length, 1);
});

test('AE_TK_SAVE_COPY=0 force-disables even when the human switch is on', async () => {
  const h = makeHost({ enabled: true, env: { AE_TK_SAVE_COPY: '0' } });
  h.socket.open();
  h.socket.message(cmd('c1'));
  await drive(h);
  assert.equal(ops(h).join(','), 'layer.set');
  assert.equal(h.state.copies.length, 0);
});

test('read-only ops are not "动手": they never trigger a save/copy round', async () => {
  const h = makeHost({ enabled: true });
  h.socket.open();
  h.socket.message(cmd('r1', 'project.info'));
  h.socket.message(cmd('r2', 'frame.preview'));
  await drive(h);
  assert.equal(ops(h).join(','), 'project.info,frame.preview');
  assert.equal(h.state.copies.length, 0);
});

test('pure read batches leave the next write eligible for preflight', async () => {
  const h = makeHost();
  h.socket.open();
  h.socket.message(batchCmd('read', READ_OPS, { atomic: true }));
  await drive(h);
  assert.deepEqual(ops(h), ['batch.execute']);
  assert.equal(h.reports().length, 0);
  assert.equal(h.state.copies.length, 0);
  h.socket.message(batchCmd('mixed', ['project.info', 'layer.set']));
  await drive(h);
  assert.deepEqual(ops(h), ['batch.execute', 'project.info', 'project.save', 'project.info', 'batch.execute']);
  assert.equal(h.state.copies.length, 1);
  const hello = h.socket.sent.find((f) => f.type === 'hello');
  assert.equal(hello.extensionVersion, '0.2.11-rc.1');
  assert.ok(hello.capabilities.includes('projectContext'));
  assert.ok(hello.capabilities.includes('readOnlyBatch'));
  assert.ok(hello.capabilities.includes('selection.get'));
});

test('unknown and malformed batch members do not qualify as read-only', () => {
  const p = makeHost().ctx.AeToolkitSaveCopy;
  const read = batchCmd('b1', ['layer.list']);
  assert.equal(p.isWriteCommand(read), false);
  for (const operation of ['unknown.op', 'batch.execute', 'project.snapshot', 'frame.capture']) {
    assert.equal(p.isWriteCommand(batchCmd('b1', ['layer.list', operation])), true, operation);
  }
  for (const commands of [undefined, {}, [], [null], [{ operation: '' }]]) {
    assert.equal(p.isWriteCommand({ ...read, args: { commands } }), true);
  }
});

// ------------------------------------------------------------------ core flow
test('the same queue runs info-before, guarded save, guarded info-after, then the original command', async () => {
  const h = makeHost();
  h.socket.open();
  h.socket.message(cmd('c1'));
  await drive(h);
  assert.equal(ops(h).join(','), ['project.info', 'project.save', 'project.info', 'layer.set'].join(','),
    'preflight must be serialised on the SAME queue, before the command');
  const save = h.scripts.find((s) => s.operation === 'project.save');
  assert.equal(Object.keys(save.args).length, 0, 'args MUST be empty: args.path is Save As');
  assert.deepEqual(save.expectedProject, CONTEXT);
  assert.deepEqual(h.scripts[2].expectedProject, CONTEXT);
  assert.equal(h.socket.sent.filter((f) => f.type === 'response' && f.id === 'c1').length, 1);
  assert.equal(h.state.copies.length, 1);
  assert.equal(h.reports().at(-1).ok, true);
  assert.ok(logs(h).some((l) => /工作前保存：已保存并另存副本/.test(l)));
  assert.equal(h.settingsFrames().at(-1).saveCopyError, null);
});

test('legacy project info still binds the save to the observed AEP path', async () => {
  const h = makeHost();
  h.socket.open();
  h.socket.message(cmd('c1'));
  await drive(h, { legacyInfo: true });
  assert.deepEqual(h.scripts[1].expectedProject, { path: PROJECT });
  assert.deepEqual(h.scripts[2].expectedProject, { path: PROJECT });
});

test('switching projects across callbacks preserves original guard and the pre-save backup', async () => {
  const h = makeHost();
  h.socket.open();
  h.socket.message({ ...cmd('c1'), expectedProject: CONTEXT });
  await flushQueue();
  const info = resolveEval(h);
  assert.deepEqual(info.expectedProject, CONTEXT);

  // Reopening the same path can still change the project token.
  const reopened = { path: PROJECT, token: 'reopened-session' };
  const guardedHost = (payload) => {
    assert.deepEqual(payload.expectedProject, CONTEXT);
    assert.notEqual(payload.expectedProject.token, reopened.token);
    return { ok: false, error: { code: 'PROJECT_CHANGED', message: '工程已切换' }, projectContext: reopened };
  };
  await flushQueue();
  assert.equal(h.state.copies.length, 1, 'recovery copy must precede save');
  assert.equal(resolveEval(h, guardedHost).operation, 'project.save');
  await flushQueue();
  assert.equal(resolveEval(h, guardedHost).operation, 'layer.set');
  await flushQueue();
  assert.deepEqual(ops(h), ['project.info', 'project.save', 'layer.set']);
  assert.equal(h.state.copies.length, 1);
  assert.match(h.reports().at(-1).error, /工程已切换/);
  assert.equal(h.socket.sent.find((f) => f.type === 'response' && f.id === 'c1').error.code, 'PROJECT_CHANGED');
});

test('copy: same directory, temp file + O_EXCL, never overwrites (EEXIST -> sequence)', async () => {
  const h = makeHost({ linkFailures: 1 });
  h.socket.open();
  h.socket.message(cmd('c1'));
  await drive(h);
  assert.equal(h.state.copies.length, 2, 'first link collision must retry with a new name');
  for (const c of h.state.copies) {
    assert.equal(c.src, PROJECT);
    assert.equal(c.flags, 1, 'COPYFILE_EXCL (O_EXCL semantics)');
    assert.match(c.dst, /\.tmp-4242-/, 'write the TEMP file first');
    assert.equal(fakePath.dirname(c.dst), fakePath.dirname(PROJECT));
  }
  const target = h.state.links[0].target;
  assert.equal(fakePath.dirname(target), fakePath.dirname(PROJECT), 'copy stays beside the original AEP');
  assert.match(target, /show\.\d{8}-\d{6}-2\.aep$/, 'sequence suffix avoids overwriting');
  assert.equal(h.state.unlinks.includes(target), false, 'NEVER clean/delete a copy');
  assert.equal(h.reports().at(-1).copyFile, target);
});

test('unsaved project (file=null): skip save AND copy, never a modal, still run the command', async () => {
  const h = makeHost();
  h.socket.open();
  h.socket.message(cmd('c1'));
  await drive(h, { infoBefore: { file: null, dirty: true } });
  assert.equal(ops(h).join(','), 'project.info,layer.set');
  assert.equal(h.state.copies.length, 0);
  assert.equal(h.socket.sent.filter((f) => f.type === 'response' && f.id === 'c1').length, 1);
  const report = h.reports().at(-1);
  assert.equal(report.ok, false);
  assert.equal(report.error, null, 'a legitimate skip is not an error');
  assert.match(report.reason, /未命名工程/);
  assert.match(report.reason, /绝不弹框/);
  assert.equal(h.settingsFrames().at(-1).saveCopyError, null);
});

test('file drift after save retains recovery copy, reports failure, command still runs', async () => {
  const h = makeHost();
  h.socket.open();
  h.socket.message(cmd('c1'));
  await drive(h, { infoAfter: { file: 'C:/proj/other.aep', dirty: false } });
  assert.equal(ops(h).join(','), 'project.info,project.save,project.info,layer.set');
  assert.equal(h.state.copies.length, 1);
  assert.equal(h.reports().at(-1).ok, false);
  assert.match(h.reports().at(-1).error || h.reports().at(-1).reason, /漂移/);
  assert.equal(h.socket.sent.filter((f) => f.type === 'response' && f.id === 'c1').length, 1);
});

test('dirty uncleared / missing disk proof retains recovery copy, no false success', async () => {
  for (const overrides of [
    { infoAfter: { dirty: true } },
    { statAfter: null },
  ]) {
    const h = makeHost({ statAfter: overrides.statAfter });
    h.socket.open();
    h.socket.message(cmd('c1'));
    await drive(h, overrides.statAfter === undefined ? overrides : {});
    assert.equal(h.state.copies.length, overrides.statAfter === null ? 0 : 1);
    if (overrides.statAfter === null) assert.ok(!ops(h).includes('project.save'));
    assert.equal(h.reports().at(-1).ok, false);
    assert.match(h.reports().at(-1).reason, /Cannot verify existing project file|dirty|磁盘自证/);
  }
});

test('round merging: 20s window saves ONCE; settings re-read from disk each round', async () => {
  const h = makeHost();
  h.socket.open();
  h.socket.message(cmd('c1'));
  await drive(h);
  const readsAfterFirst = h.reads;
  h.socket.message(cmd('c2'));
  await drive(h);
  assert.equal(ops(h).join(','), 'project.info,project.save,project.info,layer.set,layer.set',
    'consecutive write command must NOT produce a second copy round');
  assert.equal(h.state.copies.length, 1);
  h.advance(20001);
  h.socket.message(cmd('c3'));
  await drive(h);
  assert.equal(h.state.copies.length, 2, 'first write after >20s starts a NEW round');
  assert.ok(h.reads > readsAfterFirst, 'every round must re-read the settings file, no cache');
});

test('both the wire deadline and the queue timeout stop before save or the original command', async () => {
  const cases = [{ deadlineAt: 1770000000100 }, { timeoutMs: 100 }];
  for (const timeout of cases) {
    const h = makeHost();
    h.socket.open();
    h.socket.message({ ...cmd('c1'), ...timeout });
    await flushQueue();
    h.advance(100);
    assert.equal(resolveEval(h).operation, 'project.info');
    await drive(h);
    assert.deepEqual(ops(h), ['project.info']);
    assert.ok(h.socket.sent.some((f) => f.type === 'ack' && f.id === 'c1'));
    assert.ok(!h.socket.sent.some((f) => f.type === 'response' && f.id === 'c1'));
    assert.equal(h.state.copies.length, 0);
  }
});

test('expiry during post-save read retains prior backup and prevents original command', async () => {
  const h = makeHost();
  h.socket.open();
  h.socket.message({ ...cmd('c1'), timeoutMs: 100 });
  for (const operation of ['project.info', 'project.save']) {
    await flushQueue();
    assert.equal(resolveEval(h).operation, operation);
  }
  await flushQueue();
  h.advance(100);
  assert.equal(resolveEval(h).operation, 'project.info');
  await drive(h);
  assert.deepEqual(ops(h), ['project.info', 'project.save', 'project.info']);
  assert.equal(h.state.copies.length, 1);
  assert.ok(!h.socket.sent.some((f) => f.type === 'response' && f.id === 'c1'));
});

test('reconnect waits for in-flight preflight, skips stale work, and preserves the retry envelope', async () => {
  const h = makeHost();
  const original = { ...cmd('old'), idempotencyKey: 'same-edit', expectedProject: CONTEXT };
  const previous = h.socket;
  previous.open();
  previous.message(original);
  await flushQueue();
  assert.equal(h.evals.length, 1);
  previous.onclose({ code: 1006 });
  const reconnect = [...h.timers.values()].find((timer) => timer.delay === 1000);
  assert.ok(reconnect);
  reconnect.fn();
  const current = h.sockets[1];
  current.open();
  const retry = { ...original, id: 'retry' };
  current.message(retry);
  await flushQueue();
  assert.equal(h.evals.length, 1, 'the new socket must wait for the old CEP callback');
  assert.ok(!current.sent.some((f) => f.type === 'ack'));

  assert.equal(resolveEval(h).operation, 'project.info');
  await drive(h);
  assert.deepEqual(ops(h), ['project.info', 'layer.set']);
  assert.deepEqual(h.scripts[1], retry);
  assert.equal(h.state.copies.length, 0);
  assert.ok(!previous.sent.some((f) => f.type === 'response'));
  assert.deepEqual(current.sent.filter((f) => f.type === 'response').map((f) => f.id), ['retry']);
});

test('save failure retains recovery backup and reports failure without blocking subsequent edit', async () => {
  const h = makeHost();
  h.socket.open();
  h.socket.message(cmd('c1'));
  await drive(h, { saveFail: true });
  assert.equal(ops(h).join(','), 'project.info,project.save,layer.set',
    'the original AI write MUST still run after a preflight failure');
  assert.equal(h.socket.sent.filter((f) => f.type === 'response' && f.id === 'c1').length, 1);
  assert.equal(h.state.copies.length, 1);
  const report = h.reports().at(-1);
  assert.equal(report.ok, false);
  assert.match(report.error, /save failed/i);
  assert.ok(logs(h).some((l) => /\[ERR\].*工作前保存失败/.test(l)));
  assert.ok(logs(h).some((l) => /不阻断 AI 写操作/.test(l)));
  const frame = h.settingsFrames().at(-1);
  assert.match(frame.saveCopyError, /save failed/i);
  assert.equal(frame.saveCopyStatus.ok, false);
  // A failing attempt also advances the round clock (no retry on every command).
  const evalsBefore = ops(h).length;
  h.socket.message(cmd('c2'));
  await drive(h);
  assert.equal(ops(h).length, evalsBefore + 1, 'failing round is throttled like a successful one');
  assert.equal(h.state.copies.length, 1);
});

test('status report is readable by core settings gate (ae_status observation parity)', async () => {
  const h = makeHost();
  h.socket.open();
  h.socket.message(cmd('c1'));
  await drive(h, { saveFail: true });
  const report = h.reports().at(-1);
  const { readSaveCopyStatus } = await import('../dist/src/settings.js');
  process.env.AE_TK_SAVE_COPY_STATUS_PATH = join(ROOT, '_work', 'save-copy-preflight-nonexistent.json');
  // read-only: a missing real file is reported as null, never invented
  const rs = readSaveCopyStatus();
  assert.equal(rs.status, null);
  assert.equal(rs.error, null);
  delete process.env.AE_TK_SAVE_COPY_STATUS_PATH;
  assert.equal(typeof report.error, 'string');
  assert.ok(['ok', 'error', 'at', 'projectFile', 'copyFile', 'reason'].every((k) => k in report));
});

test('corrupt recovery copy refuses any automatic save, retains original edit path', async()=>{
 const h=makeHost({corruptCopy:true});h.socket.open();h.socket.message(cmd('corrupt'));await drive(h);
 assert.ok(!ops(h).includes('project.save')); assert.ok(ops(h).includes('layer.set'));
 assert.equal(h.reports().at(-1).ok,false);assert.match(h.reports().at(-1).error,/verification failed/i);
});

test('Save As queue grant is revoked by off/on and denial does not save/copy',async()=>{
 const h=makeHost({enabled:false});h.socket.open();
 const toggle=enabled=>h.csListeners['com.aftereffectsmcp.bridge.cmd']({data:JSON.stringify({cmd:'setAllowSaveAs',enabled})});
 toggle(true);
 const grant=h.ctx.AeToolkitSettings.readUiSettings().settings.allowSaveAsNonce;
 h.socket.message(cmd('hold'));await flushQueue();
 h.socket.message({...cmd('stale'),operation:'project.save',args:{path:'C:/mock/new.aep',_saveAsGrant:grant},expectedProject:CONTEXT});
 toggle(false);toggle(true);
 resolveEval(h);await drive(h);
 assert.deepEqual(ops(h),['layer.set']);assert.equal(h.state.copies.length,0);
 assert.equal(h.socket.sent.find(x=>x.type==='response'&&x.id==='stale').error.code,'SAVE_AS_DENIED');
});

test('Save As grant nonce cannot return after revocation before enqueue or owner socket loss',async()=>{
 const h=makeHost({enabled:false});h.socket.open();
 const toggle=enabled=>h.csListeners['com.aftereffectsmcp.bridge.cmd']({data:JSON.stringify({cmd:'setAllowSaveAs',enabled})});
 toggle(true);const old=h.ctx.AeToolkitSettings.readUiSettings().settings.allowSaveAsNonce;
 toggle(false);toggle(true);const fresh=h.ctx.AeToolkitSettings.readUiSettings().settings.allowSaveAsNonce;
 assert.ok(old && fresh && old!==fresh);
 h.socket.message({...cmd('old-grant'),operation:'project.save',args:{path:'C:/mock/new.aep',_saveAsGrant:old},expectedProject:CONTEXT});await drive(h);
 assert.equal(h.socket.sent.find(x=>x.type==='response'&&x.id==='old-grant').error.code,'SAVE_AS_DENIED');
 assert.equal(ops(h).length,0);
 h.socket.onclose({code:1006});
 assert.equal(h.ctx.AeToolkitSettings.readUiSettings().settings.allowSaveAs,false);
});

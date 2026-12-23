// Offline tests for external modal-dialog detection (core/src/dialog.ts) and its
// integration into AE_TIMEOUT / AE_NOT_CONNECTED errors. All window data is FAKE:
// no After Effects is started, no real window is enumerated or touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const CORE = dirname(dirname(fileURLToPath(import.meta.url)));
const TMP = mkdtempSync(join(tmpdir(), 'ae-toolkit-dialog-'));
// Must be set BEFORE importing bridge (config path / audit log are read at load time).
process.env.MCP_AE_CONFIG_PATH = join(TMP, 'config.json');
process.env.AE_TK_EVENT_LOG = '0';
// Isolate the human-in-the-loop settings file: a real user switch must never
// change what these offline tests assert.
process.env.AE_TK_SETTINGS_PATH = join(TMP, 'ui-settings.json');
const { detectAeDialogs, classifyAeWindows } = await import('../dist/src/dialog.js');
const { AeBridge, MODAL_HINT } = await import('../dist/src/bridge.js');
const { default: WebSocket } = await import('ws');

const EXE = 'C://Program Files\\Adobe\\Adobe After Effects 2027\\Support Files\\AfterFX.exe';
const MAIN = 0x1001;
let n = 0x2000;
const win = (o) => ({ hwnd: ++n, pid: 4242, exe: EXE, class: 'Dummy', title: '', visible: false, enabled: true, owner: 0, w: 0, h: 0, ...o });
const hiddenNoise = () => ['IME', 'MSCTFIME UI', 'NVOpenGLPbuffer', 'PlugPlugDummyWindowClass', 'GDI+ Hook Window Class'].map((c) => win({ class: c }));
const mainWin = (o = {}) => win({ hwnd: MAIN, class: 'AE_CApplication_27.0', title: 'Adobe After Effects 2027 - D://proj//a.aep', visible: true, enabled: true, w: 1920, h: 1080, ...o });
const drover = () => win({ class: 'DroverLord - Window Class', visible: true, owner: MAIN, w: 563, h: 495 });
const probeOf = (list) => () => list;

test('normal main window + DroverLord floating panel -> modal=false', async () => {
  const r = await detectAeDialogs(probeOf([...hiddenNoise(), mainWin(), drover()]), { platform: 'win32' });
  assert.equal(r.supported, true); assert.equal(r.running, true); assert.equal(r.pid, 4242);
  assert.equal(r.modal, false); assert.equal(r.blockedByDialogCandidate, false);
  assert.equal(r.mainWindow.enabled, true); assert.deepEqual(r.dialogs, []);
});

test('main disabled + visible owned window -> modal=true with dialogs', async () => {
  const dlg = win({ class: '#32770', title: 'After Effects error', visible: true, owner: MAIN, w: 420, h: 180 });
  const r = await detectAeDialogs(probeOf([...hiddenNoise(), mainWin({ enabled: false }), drover(), dlg]), { platform: 'win32' });
  assert.equal(r.modal, true);
  assert.equal(r.dialogs.length, 1);
  assert.equal(r.dialogs[0].class, '#32770'); assert.equal(r.dialogs[0].title, 'After Effects error');
  assert.equal(r.dialogs[0].owner, MAIN); assert.equal(r.dialogs[0].w, 420);
  assert.equal(r.mainWindow.enabled, false);
});

test('main disabled but no visible dialog found -> modal=true, dialogs empty, evidence says so', async () => {
  const r = await detectAeDialogs(probeOf([...hiddenNoise(), mainWin({ enabled: false })]), { platform: 'win32' });
  assert.equal(r.modal, true); assert.deepEqual(r.dialogs, []);
  assert.ok(r.evidence.some((e) => /no visible dialog/.test(e)));
});

// Fixture copied verbatim from a REAL AE 27.0 enumeration (2026-11-26 14:17 +08),
// taken while the "崩溃修复选项" dialog was on screen after a forced kill.
// Main window: hidden, enabled=true, 2560x1392. Dialog: visible, ownerless #32770 491x299.
test('REAL crash-repair dialog: hidden main + visible ownerless #32770 -> modal=true', async () => {
  const hiddenMain = win({ hwnd: MAIN, class: 'AE_CApplication_27.0', title: 'Adobe After Effects', visible: false, enabled: true, w: 2560, h: 1392 });
  const crashDlg = win({ hwnd: 0x3001, class: '#32770', title: '', visible: true, enabled: true, owner: 0, w: 491, h: 299 });
  const noise = ['CoolTypeFontChange', 'GDI+ Hook Window Class'].map((c) => win({ class: c }));
  const r = await detectAeDialogs(probeOf([...noise, hiddenMain, crashDlg]), { platform: 'win32' });
  assert.equal(r.running, true); assert.equal(r.starting, true);
  assert.equal(r.modal, true, 'the most common startup blocker MUST NOT be missed');
  assert.equal(r.blockedByDialogCandidate, true);
  assert.equal(r.mainWindow.enabled, true, 'enabled=true is exactly why the old rule failed');
  assert.equal(r.dialogs.length, 1); assert.equal(r.dialogs[0].class, '#32770');
  assert.ok(r.evidence.some((e) => /crash-repair|startup blocked/i.test(e)));
});

test('hidden main + visible NON-native window -> starting candidate, NOT modal (no false positive)', async () => {
  const hiddenMain = win({ hwnd: MAIN, class: 'AE_CApplication_27.0', visible: false, enabled: true, w: 2560, h: 1392 });
  const splash = win({ class: 'SomeSplashClass', title: 'Loading', visible: true, w: 500, h: 300 });
  const r = await detectAeDialogs(probeOf([hiddenMain, splash]), { platform: 'win32' });
  assert.equal(r.starting, true); assert.equal(r.modal, false);
  assert.equal(r.blockedByDialogCandidate, true);
});

test('process exists, no main window, visible top-level window -> blockedByDialogCandidate, not modal', async () => {
  const splash = win({ class: 'SomeSplashClass', title: 'Crash Repair', visible: true, w: 500, h: 300 });
  const r = await detectAeDialogs(probeOf([...hiddenNoise(), splash]), { platform: 'win32' });
  assert.equal(r.running, true); assert.equal(r.starting, true);
  assert.equal(r.blockedByDialogCandidate, true); assert.equal(r.modal, false);
  assert.equal(r.mainWindow, null); assert.equal(r.dialogs[0].title, 'Crash Repair');
});

test('process exists, no main window, nothing visible -> starting without candidate', async () => {
  const r = await detectAeDialogs(probeOf(hiddenNoise()), { platform: 'win32' });
  assert.equal(r.running, true); assert.equal(r.starting, true);
  assert.equal(r.blockedByDialogCandidate, false); assert.equal(r.modal, false);
});

test('no AfterFX.exe windows (other process only) -> running=false', async () => {
  const other = win({ exe: 'C://Windows//notepad.exe', class: 'Notepad', visible: true, w: 100, h: 100 });
  const r = await detectAeDialogs(probeOf([other]), { platform: 'win32' });
  assert.equal(r.running, false); assert.equal(r.modal, false); assert.equal(r.blockedByDialogCandidate, false);
  assert.equal((await detectAeDialogs(probeOf([]), { platform: 'win32' })).running, false);
});

test('non-win32 -> supported=false and probe is never called', async () => {
  let called = false;
  const r = await detectAeDialogs(() => { called = true; return []; }, { platform: 'linux' });
  assert.equal(r.supported, false); assert.equal(r.modal, false); assert.equal(called, false);
});

test('garbled class/title (mis-decoded wide chars, nulls, lone surrogates, non-strings) does not throw', async () => {
  const list = [
    mainWin({ class: 'AE_CApplication_27.0\u0000\ufffd\ud800', title: '\u00ff\ufffdAdobe After Effects \u9999' }),
    win({ class: '\u6d41\u0000\ufffdx', title: null, visible: true, owner: MAIN, w: 10, h: 10 }),
    win({ class: undefined, title: 12345, visible: true, owner: MAIN, w: 10, h: 10 }),
  ];
  const r = await detectAeDialogs(probeOf(list), { platform: 'win32' });
  assert.equal(r.running, true); assert.ok(r.mainWindow); assert.equal(r.modal, false);
  const r2 = classifyAeWindows([mainWin({ class: 'AE_CApplication_27.0\ufffd\u0000', enabled: false })]);
  assert.equal(r2.modal, true);
});

test('probe failure / timeout propagates to caller as an error (callers must catch)', async () => {
  await assert.rejects(detectAeDialogs(() => { throw new Error('boom'); }, { platform: 'win32' }), /boom/);
  await assert.rejects(detectAeDialogs(() => new Promise(() => {}), { platform: 'win32', timeoutMs: 30 }), /timed out/);
});

// ---- bridge integration: real AeBridge + fake AE client + injected probe ------
async function withBridge(probe, port, fn) {
  const config = { host: '127.0.0.1', port, token: 'a'.repeat(64), requestTimeoutMs: 5000, allowRawScripting: false, portCandidates: [port] };
  const bridge = new AeBridge(config, probe);
  await bridge.start();
  try { await fn(bridge, config); } finally { await bridge.close(); }
}
async function connectFake(config, bridge) {
  const ws = new WebSocket(`ws://127.0.0.1:${config.port}/bridge?token=${config.token}`);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  ws.send(JSON.stringify({ type: 'hello', protocolVersion: 1, app: { name: 'After Effects', version: '27.0' }, capabilities: ['ack'] }));
  for (let i = 0; i < 100 && !bridge.getInfo().connected; i++) await new Promise((r) => setTimeout(r, 20));
  return ws; // never answers commands -> simulates AE blocked by a modal dialog
}
const modalProbe = () => [mainWin({ enabled: false }), win({ class: '#32770', title: 'Missing fonts', visible: true, owner: MAIN, w: 400, h: 200 })];

test('AE_TIMEOUT with modal: details.dialog present and hint rewritten', async () => {
  await withBridge(modalProbe, 29871, async (bridge, config) => {
    const ws = await connectFake(config, bridge);
    try {
      await assert.rejects(bridge.execute('project.info', {}, 150), (e) => {
        assert.equal(e.code, 'AE_TIMEOUT');
        assert.equal(e.details.dialog.modal, true);
        assert.equal(e.details.dialog.dialogs[0].title, 'Missing fonts');
        assert.equal(e.details.hint, MODAL_HINT);
        assert.match(e.details.hint, /模态弹窗/);
        assert.ok(e.details.originalHint);
        return true;
      });
    } finally { ws.close(); }
  });
});

test('AE_TIMEOUT without modal keeps the original phase hint; probe error does not break it', async () => {
  await withBridge(() => [mainWin(), drover()], 29872, async (bridge, config) => {
    const ws = await connectFake(config, bridge);
    try {
      await assert.rejects(bridge.execute('project.info', {}, 150), (e) => {
        assert.equal(e.code, 'AE_TIMEOUT'); assert.equal(e.details.dialog.modal, false);
        assert.match(e.details.hint, /never acknowledged pickup|MAY have been applied|ack capability/);
        return true;
      });
    } finally { ws.close(); }
  });
  await withBridge(() => { throw new Error('koffi missing'); }, 29873, async (bridge, config) => {
    const ws = await connectFake(config, bridge);
    try {
      await assert.rejects(bridge.execute('project.info', {}, 150), (e) => {
        assert.equal(e.code, 'AE_TIMEOUT'); assert.equal(e.details.dialog, undefined);
        assert.match(e.details.dialogProbeError, /koffi missing/); assert.ok(e.details.hint);
        return true;
      });
    } finally { ws.close(); }
  });
});

test('AE_NOT_CONNECTED carries dialog info (startup dialog candidate)', async () => {
  const startup = () => [win({ class: 'SplashClass', title: 'Crash Repair', visible: true, w: 500, h: 300 })];
  await withBridge(startup, 29874, async (bridge) => {
    await assert.rejects(bridge.execute('project.info', {}, 100), (e) => {
      assert.equal(e.code, 'AE_NOT_CONNECTED');
      assert.equal(e.details.dialog.blockedByDialogCandidate, true);
      assert.match(e.message, /startup\/crash-repair/);
      return true;
    });
  });
});

// ---- host.jsx: suppress/end pairing -------------------------------------------
function hostWith(app) {
  const ctx = vm.createContext({ $: {}, app, File: class {}, Folder: class {}, CompItem: class {}, FolderItem: class {}, FootageItem: class {}, MarkerValue: class {}, Shape: class {}, PropertyType: {}, PropertyValueType: {}, console });
  vm.runInContext(readFileSync(join(CORE, '..', 'ae-side', 'cep-bridge', 'jsx', 'host.jsx'), 'utf8'), ctx, { filename: 'host.jsx' });
  return (op) => JSON.parse(ctx.$._aeMcp.dispatch(JSON.stringify({ type: 'command', id: 'x', operation: op, args: {} })));
}
test('host.jsx: beginSuppressDialogs/endSuppressDialogs(false) are paired, also when the op throws', () => {
  const calls = [];
  const app = { name: 'AE', version: '27', project: { get numItems() { throw new Error('op failed'); } }, beginUndoGroup() {}, endUndoGroup() {},
    beginSuppressDialogs() { calls.push('begin'); }, endSuppressDialogs(a) { calls.push('end:' + a); } };
  const res = hostWith(app)('project.info');
  assert.equal(res.ok, false);
  assert.deepEqual(calls, ['begin', 'end:false']);
});
test('host.jsx: missing suppress API is tolerated', () => {
  const app = { name: 'AE', version: '27', project: { get numItems() { throw new Error('op failed'); } }, beginUndoGroup() {}, endUndoGroup() {} };
  assert.equal(hostWith(app)('project.info').ok, false);
});

// ---- dialog.dismiss local op: offline, injected probe + injected key press ----
const { LocalExecutor } = await import('../dist/src/local.js');
const EXE2 = EXE;
const w2 = (o) => ({ hwnd: ++n, pid: 4242, exe: EXE2, class: 'Dummy', title: '', visible: false, enabled: true, owner: 0, w: 0, h: 0, ...o });
const crashShape = (dlgHwnd = 0x4001) => [
  w2({ hwnd: 0x1001, class: 'AE_CApplication_27.0', title: 'Adobe After Effects', visible: false, enabled: true, w: 2560, h: 1392 }),
  w2({ hwnd: dlgHwnd, class: '#32770', title: '', visible: true, enabled: true, owner: 0, w: 491, h: 299 }),
];
const mk = (probe, post) => new LocalExecutor(null, probe, post);
const callDismiss = async (ex, args) => { try { return { v: await ex.execute('local.dialog.dismiss', args) }; } catch (e) { return { e }; } };

test('dialog.dismiss disabled by default -> DIALOG_DISMISS_DISABLED', async () => {
  delete process.env.AE_TK_ALLOW_DIALOG_DISMISS;
  const { e } = await callDismiss(mk(() => crashShape(), () => ({ keydown: true, keyup: true })), { hwnd: 0x4001 });
  assert.equal(e.code, 'DIALOG_DISMISS_DISABLED');
});

test('dialog.dismiss enabled but hwnd missing -> INVALID_ARGUMENT', async () => {
  process.env.AE_TK_ALLOW_DIALOG_DISMISS = '1';
  const { e } = await callDismiss(mk(() => crashShape(), () => ({ keydown: true, keyup: true })), {});
  assert.equal(e.code, 'INVALID_ARGUMENT');
});

test('dialog.dismiss with no AE running -> NO_BLOCKING_DIALOG', async () => {
  const { e } = await callDismiss(mk(() => [], () => ({ keydown: true, keyup: true })), { hwnd: 0x4001 });
  assert.equal(e.code, 'NO_BLOCKING_DIALOG');
});

test('dialog.dismiss with unknown hwnd -> DIALOG_NOT_FOUND', async () => {
  const { e } = await callDismiss(mk(() => crashShape(), () => ({ keydown: true, keyup: true })), { hwnd: 0xdead });
  assert.equal(e.code, 'DIALOG_NOT_FOUND');
});

test('dialog.dismiss refuses a NON-crash-repair dialog (visible main + owned dialog)', async () => {
  const windows = [
    w2({ hwnd: 0x1001, class: 'AE_CApplication_27.0', visible: true, enabled: false, w: 1920, h: 1080 }),
    w2({ hwnd: 0x4001, class: '#32770', title: 'Danger: reset prefs?', visible: true, owner: 0x1001, w: 491, h: 299 }),
  ];
  let pressed = 0;
  const { e } = await callDismiss(mk(() => windows, () => { pressed += 1; return { keydown: true, keyup: true }; }), { hwnd: 0x4001 });
  assert.equal(e.code, 'DIALOG_NOT_WHITELISTED');
  assert.equal(pressed, 0, 'must NOT press RETURN on a non-whitelisted dialog');
});

test('dialog.dismiss allows verified crash-repair shape and posts RETURN exactly once', async () => {
  let pressed = 0; const seen = [];
  const { v, e } = await callDismiss(mk(() => crashShape(), (h) => { pressed += 1; seen.push(h); return { keydown: true, keyup: true }; }), { hwnd: 0x4001 });
  assert.ok(!e, `unexpected error: ${e?.code} ${e?.message}`);
  assert.equal(v.ok, true); assert.equal(pressed, 1); assert.deepEqual(seen, [0x4001]);
  assert.equal(v.before.modal, true);
});
delete process.env.AE_TK_ALLOW_DIALOG_DISMISS;

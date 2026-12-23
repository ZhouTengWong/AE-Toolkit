#!/usr/bin/env node
// End-to-end proof of the human-in-the-loop settings gate, WITHOUT After Effects.
// Simulates the CEP panel by calling the REAL ae-side/cep-bridge/js/settings-store.js
// (the same module the headless service loads), then asks a SEPARATE MCP server
// process whether dialog.dismiss is enabled. Proves:
//   * same path / JSON shape on both sides
//   * no in-memory caching (toggle takes effect immediately)
//   * env kill switch overrides the UI
//   * the destructive op is gated, and never posts RETURN in this test
// Safe: no AE process is started, no window is touched, dialog.dismiss is only
// called with hwnd=1 while no blocking dialog exists (it must reject early).
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const store = require(join(ROOT, 'ae-side', 'cep-bridge', 'js', 'settings-store.js'));
const TMP = mkdtempSync(join(tmpdir(), 'ae-toolkit-ui-gate-'));
const SETTINGS = join(TMP, 'ui-settings.json');
const CFG = join(TMP, 'config.json');
const PORT = 23841;
// The store module lives in THIS process (simulating the CEP service), while
// the MCP server is a child. Both must resolve the identical path.
process.env.AE_TK_SETTINGS_PATH = SETTINGS;
// Hard guard: an earlier version of this script forgot to set the env var in
// the PARENT process and silently wrote the user's real settings file. Never
// let a test touch the real human-controlled switch.
if (store.settingsPath() !== SETTINGS) {
  console.error(`FATAL: store resolves to ${store.settingsPath()}, expected ${SETTINGS}. Refusing to touch the real settings file.`);
  process.exit(1);
}

const env = {
  ...process.env,
  AE_TK_BRIDGE_MODE: 'standalone', // both children own their own temp bridge
  AE_TK_SETTINGS_PATH: SETTINGS,
  MCP_AE_CONFIG_PATH: CFG,
  MCP_AE_PORT: String(PORT),
  AE_TK_PORT_CANDIDATES: String(PORT),
  AE_TK_TRANSPORT: 'live', // never spawn AfterFX.com in this test
  AE_TK_EVENT_LOG: '0',
  AE_TK_ALLOW_DIALOG_DISMISS: '',
};

const child = spawn(process.execPath, [join(ROOT, 'core', 'dist', 'src', 'server.js')],
  { env, cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
let buf = ''; const waiters = new Map(); let id = 1;
child.stdout.on('data', (d) => {
  buf += d.toString(); const parts = buf.split('\n'); buf = parts.pop() || '';
  for (const line of parts) {
    if (!line.trim()) continue;
    let m; try { m = JSON.parse(line); } catch { continue; }
    if (m.id !== undefined && waiters.has(m.id)) { waiters.get(m.id)(m); waiters.delete(m.id); }
  }
});
child.stderr.on('data', () => {});
const req = (method, params) => new Promise((res, rej) => {
  const i = id++; const t = setTimeout(() => rej(new Error('timeout ' + method)), 30000);
  waiters.set(i, (m) => { clearTimeout(t); res(m); });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: i, method, params }) + '\n');
});
const call = async (name, args) => JSON.parse((await req('tools/call', { name, arguments: args })).result.content[0].text);

const results = [];
function record(name, ok, detail) { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail}`); }

try {
  await req('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'ui-gate', version: '1' } });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n');

  const s0 = (await call('ae_status', {})).settings?.dialogDismiss;
  record('H1_default_off', !!s0 && s0.enabled === false && s0.source === 'none', `enabled=${s0?.enabled} source=${s0?.source}`);
  record('H2_path_parity', s0?.settingsPath === SETTINGS && store.settingsPath() === SETTINGS,
    `server=${s0?.settingsPath} store=${store.settingsPath()}`);

  const w = store.writeUiSettings({ allowDialogDismiss: true });
  const s1 = (await call('ae_status', {})).settings?.dialogDismiss;
  record('H3_panel_toggle_enables_immediately', w.ok && s1?.enabled === true && s1?.source === 'ui',
    `write=${w.ok} atomic=${w.atomic} enabled=${s1?.enabled} source=${s1?.source}`);

  const deniedCode = async () => {
    const r = await call('ae_do', { operations: [{ op: 'dialog.dismiss', args: { hwnd: 1 } }], confirm: true });
    return r.results?.[0]?.error?.code ?? r.error?.code ?? 'NO_ERROR';
  };
  const codeOn = await deniedCode();
  record('H4_gated_op_reaches_dialog_detection_when_enabled', codeOn !== 'DIALOG_DISMISS_DISABLED' && codeOn !== 'NO_ERROR',
    `code=${codeOn} (expected DIALOG_NOT_FOUND / NO_BLOCKING_DIALOG)`);

  store.writeUiSettings({ allowDialogDismiss: false });
  const s2 = (await call('ae_status', {})).settings?.dialogDismiss;
  const codeOff = await deniedCode();
  record('H5_panel_toggle_disables_immediately', s2?.enabled === false && codeOff === 'DIALOG_DISMISS_DISABLED',
    `enabled=${s2?.enabled} code=${codeOff}`);

  store.writeUiSettings({ allowDialogDismiss: true });
  const envChild = spawn(process.execPath, [join(ROOT, 'core', 'dist', 'src', 'server.js')],
    { env: { ...env, AE_TK_ALLOW_DIALOG_DISMISS: '0', MCP_AE_PORT: String(PORT + 1), AE_TK_PORT_CANDIDATES: String(PORT + 1) }, cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
  let b2 = ''; const w2 = new Map(); let i2 = 1;
  envChild.stdout.on('data', (d) => { b2 += d.toString(); const p = b2.split('\n'); b2 = p.pop() || '';
    for (const l of p) { if (!l.trim()) continue; let m; try { m = JSON.parse(l); } catch { continue; }
      if (m.id !== undefined && w2.has(m.id)) { w2.get(m.id)(m); w2.delete(m.id); } } });
  envChild.stderr.on('data', () => {});
  const req2 = (method, params) => new Promise((res, rej) => { const i = i2++; const t = setTimeout(() => rej(new Error('timeout')), 30000);
    w2.set(i, (m) => { clearTimeout(t); res(m); }); envChild.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: i, method, params }) + '\n'); });
  await req2('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'env', version: '1' } });
  envChild.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n');
  const sv = JSON.parse((await req2('tools/call', { name: 'ae_status', arguments: {} })).result.content[0].text).settings?.dialogDismiss;
  record('H6_env_kill_switch_overrides_ui', sv?.enabled === false && sv?.source === 'env-disabled' && sv?.uiSetting === true,
    `enabled=${sv?.enabled} source=${sv?.source} uiSetting=${sv?.uiSetting}`);
  envChild.kill();
} catch (e) {
  record('HX_unexpected_error', false, String(e && e.message || e));
} finally {
  child.kill();
  try { rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
}

const failed = results.filter((r) => !r.ok);
console.log(`\nSUMMARY ${results.length - failed.length}/${results.length} PASS`);
if (existsSync(SETTINGS)) console.log('WARN settings temp file still present');
process.exit(failed.length ? 1 : 0);

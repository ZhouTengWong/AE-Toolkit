// Offline tests for the human-in-the-loop UI settings gate. No AE process.
// The KEY test is parity: the CEP-side settings-store.js (loaded here with
// createRequire) and core/src/settings.ts must resolve the SAME path and JSON
// shape, otherwise the panel switch would silently do nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const STORE = join(ROOT, 'ae-side', 'cep-bridge', 'js', 'settings-store.js');
const require = createRequire(import.meta.url);
const store = require(STORE);

const TMP = mkdtempSync(join(tmpdir(), 'ae-toolkit-settings-'));
const SETTINGS = join(TMP, 'ui-settings.json');
process.env.AE_TK_SETTINGS_PATH = SETTINGS;

const { dialogDismissGate, readUiSettings, settingsPath, saveCopyBeforeWorkGate,
  saveCopyStatusPath, readSaveCopyStatus } = await import('../dist/src/settings.js');
const { LocalExecutor } = await import('../dist/src/local.js');

const STATUS = join(TMP, 'save-copy-status.json');
process.env.AE_TK_SAVE_COPY_STATUS_PATH = STATUS;

function reset() {
  if (existsSync(SETTINGS)) rmSync(SETTINGS);
  if (existsSync(STATUS)) rmSync(STATUS);
  delete process.env.AE_TK_ALLOW_DIALOG_DISMISS;
  delete process.env.AE_TK_SAVE_COPY;
}
function writeRaw(text) { writeFileSync(SETTINGS, text, 'utf8'); }

test('parity: both sides resolve the identical settings path', () => {
  assert.equal(settingsPath(), SETTINGS);
  assert.equal(store.settingsPath(), SETTINGS);
});

test('missing file -> disabled, source none, no error (fail-closed default)', () => {
  reset();
  const g = dialogDismissGate();
  assert.equal(g.enabled, false);
  assert.equal(g.source, 'none');
  assert.equal(g.uiSetting, false);
  assert.equal(g.settingsError, null);
  assert.equal(readUiSettings().error, null);
});

test('CEP store writes JSON -> Node gate enables dialog.dismiss (cross-implementation)', () => {
  reset();
  const w = store.writeUiSettings({ allowDialogDismiss: true });
  assert.equal(w.ok, true);
  assert.equal(w.atomic, true, 'expected atomic rename on this host');
  assert.equal(JSON.parse(readFileSync(SETTINGS, 'utf8')).allowDialogDismiss, true);
  const g = dialogDismissGate();
  assert.equal(g.enabled, true);
  assert.equal(g.source, 'ui');
  assert.equal(g.uiSetting, true);
});

test('CEP store disables -> Node gate immediately disabled (no cache)', () => {
  reset();
  assert.equal(dialogDismissGate().enabled, false);
  store.writeUiSettings({ allowDialogDismiss: true });
  assert.equal(dialogDismissGate().enabled, true, 'must re-read on every call');
  store.writeUiSettings({ allowDialogDismiss: false });
  assert.equal(dialogDismissGate().enabled, false, 'must NOT cache the enabled state');
});

test('corrupt / non-object / wrong-type settings all fail closed', () => {
  reset();
  for (const raw of ['not-json', '{broken', 'null', '[]', '"text"', '{"allowDialogDismiss":"true"}']) {
    writeRaw(raw);
    const g = dialogDismissGate();
    assert.equal(g.enabled, false, `must stay disabled for ${raw}`);
    assert.ok(g.settingsError || g.uiSetting === false, 'must report or fail closed');
  }
});

test('env=1 force-enables even when the UI switch is off', () => {
  reset();
  store.writeUiSettings({ allowDialogDismiss: false });
  process.env.AE_TK_ALLOW_DIALOG_DISMISS = '1';
  const g = dialogDismissGate();
  assert.equal(g.enabled, true);
  assert.equal(g.source, 'env');
  assert.equal(g.uiSetting, false);
});

test('env=0 is a kill switch: force-disables even when the UI switch is on', () => {
  reset();
  store.writeUiSettings({ allowDialogDismiss: true });
  process.env.AE_TK_ALLOW_DIALOG_DISMISS = '0';
  const g = dialogDismissGate();
  assert.equal(g.enabled, false);
  assert.equal(g.source, 'env-disabled');
  assert.equal(g.uiSetting, true, 'UI setting is preserved but overridden');
});

test('unrecognised env value leaves the UI switch authoritative', () => {
  reset();
  store.writeUiSettings({ allowDialogDismiss: true });
  process.env.AE_TK_ALLOW_DIALOG_DISMISS = 'yes';
  const g = dialogDismissGate();
  assert.equal(g.enabled, true);
  assert.equal(g.source, 'ui');
});

test('local.dialog.dismiss honours the injected settings gate (disabled)', async () => {
  const ex = new LocalExecutor(null, () => [], () => ({ keydown: true, keyup: true }),
    () => ({ enabled: false, source: 'none', uiSetting: false, envOverride: null, settingsPath: SETTINGS, settingsError: null }));
  await assert.rejects(() => ex.execute('local.dialog.dismiss', { hwnd: 1 }),
    (e) => e.code === 'DIALOG_DISMISS_DISABLED');
});

test('local.dialog.dismiss with gate enabled proceeds to dialog detection (no blind RETURN)', async () => {
  let pressed = 0;
  const ex = new LocalExecutor(null, () => [], () => { pressed += 1; return { keydown: true, keyup: true }; },
    () => ({ enabled: true, source: 'ui', uiSetting: true, envOverride: null, settingsPath: SETTINGS, settingsError: null }));
  await assert.rejects(() => ex.execute('local.dialog.dismiss', { hwnd: 1 }),
    (e) => e.code === 'NO_BLOCKING_DIALOG');
  assert.equal(pressed, 0, 'must not press RETURN when AE is not running');
});

test('CEP store rejects a non-boolean enable as disabled', () => {
  reset();
  store.writeUiSettings({ allowDialogDismiss: 'yes' });
  assert.equal(dialogDismissGate().enabled, false);
});

// ---- "agent 每次工作前先保存" (saveCopyBeforeWork) ---------------------------
test('parity: both sides default the new key to false (fail-closed)', () => {
  reset();
  assert.deepEqual(store.defaults(), { allowDialogDismiss: false, saveCopyBeforeWork: false, allowSaveAs: false });
  const s = readUiSettings().settings;
  assert.equal(s.saveCopyBeforeWork, false);
  assert.equal(s.allowDialogDismiss, false);
  assert.deepEqual(store.readUiSettings().settings.saveCopyBeforeWork, false);
  const g = saveCopyBeforeWorkGate();
  assert.equal(g.enabled, false);
  assert.equal(g.source, 'none');
  assert.equal(g.uiSetting, false);
  assert.equal(g.settingsError, null);
  assert.equal(g.settingsPath, SETTINGS);
  assert.equal(g.lastPreflight, null);
});

test('CEP store writes the new key -> Node read-only gate sees it (no cache)', () => {
  reset();
  const w = store.writeUiSettings({ saveCopyBeforeWork: true });
  assert.equal(w.ok, true);
  assert.equal(JSON.parse(readFileSync(SETTINGS, 'utf8')).saveCopyBeforeWork, true);
  const g = saveCopyBeforeWorkGate();
  assert.equal(g.enabled, true);
  assert.equal(g.source, 'ui');
  assert.equal(g.uiSetting, true);
  store.writeUiSettings({ saveCopyBeforeWork: false });
  assert.equal(saveCopyBeforeWorkGate().enabled, false, 'must re-read on every call');
});

test('the two keys are independent: a patch for one never clobbers the other', () => {
  reset();
  store.writeUiSettings({ allowDialogDismiss: true });
  store.writeUiSettings({ saveCopyBeforeWork: true });
  let raw = JSON.parse(readFileSync(SETTINGS, 'utf8'));
  assert.equal(raw.allowDialogDismiss, true, 'dialog switch must survive the new-key patch');
  assert.equal(raw.saveCopyBeforeWork, true);
  store.writeUiSettings({ allowDialogDismiss: false });
  raw = JSON.parse(readFileSync(SETTINGS, 'utf8'));
  assert.equal(raw.allowDialogDismiss, false);
  assert.equal(raw.saveCopyBeforeWork, true, 'new key must survive the dialog-key patch');
  assert.equal(dialogDismissGate().enabled, false);
  assert.equal(saveCopyBeforeWorkGate().enabled, true);
  store.writeUiSettings({ saveCopyBeforeWork: false });
  raw = JSON.parse(readFileSync(SETTINGS, 'utf8'));
  assert.equal(raw.allowDialogDismiss, false);
  assert.equal(raw.saveCopyBeforeWork, false);
});

test('invalid / wrong-type new-key values fail closed, other keys intact', () => {
  reset();
  for (const raw of ['not-json', '{broken', 'null', '[]', '"text"',
    '{"saveCopyBeforeWork":"true"}', '{"saveCopyBeforeWork":1}', '{"saveCopyBeforeWork":{}}']) {
    writeRaw(raw);
    const g = saveCopyBeforeWorkGate();
    assert.equal(g.enabled, false, `must stay disabled for ${raw}`);
    assert.ok(g.settingsError || g.uiSetting === false);
  }
  writeRaw('{"saveCopyBeforeWork":true,"allowDialogDismiss":true}');
  assert.equal(saveCopyBeforeWorkGate().enabled, true);
  assert.equal(dialogDismissGate().enabled, true);
});

test('AE_TK_SAVE_COPY=0 force-disables; NO env value can force-enable it', () => {
  reset();
  store.writeUiSettings({ saveCopyBeforeWork: true });
  process.env.AE_TK_SAVE_COPY = '0';
  let g = saveCopyBeforeWorkGate();
  assert.equal(g.enabled, false);
  assert.equal(g.source, 'env-disabled');
  assert.equal(g.uiSetting, true, 'UI setting preserved, only overridden');
  for (const v of ['1', 'yes', 'true', 'on', '']) {
    process.env.AE_TK_SAVE_COPY = v;
    g = saveCopyBeforeWorkGate();
    assert.equal(g.enabled, true, `no env value may force-disable when the human enabled it: ${v}`);
    assert.equal(g.source, 'ui');
  }
  process.env.AE_TK_SAVE_COPY = '1';
  store.writeUiSettings({ saveCopyBeforeWork: false });
  assert.equal(saveCopyBeforeWorkGate().enabled, false, 'env=1 must NOT force-enable');
  assert.equal(saveCopyBeforeWorkGate().source, 'none');
});

test('read-only preflight report surfaces save/copy failures in ae_status', () => {
  reset();
  assert.equal(saveCopyStatusPath(), STATUS);
  assert.deepEqual(readSaveCopyStatus(), { status: null, error: null });
  writeFileSync(STATUS, JSON.stringify({ ok: false, error: 'copy failed', at: '2026-12-18T00:00:00.000Z',
    projectFile: 'C:/x.aep', copyFile: null, reason: 'copy failed' }));
  const g = saveCopyBeforeWorkGate();
  assert.equal(g.lastPreflight.ok, false);
  assert.equal(g.lastPreflight.error, 'copy failed');
  assert.equal(g.lastPreflight.projectFile, 'C:/x.aep');
  assert.equal(g.preflightError, null);
  writeFileSync(STATUS, '{broken');
  const r = readSaveCopyStatus();
  assert.equal(r.status, null);
  assert.ok(r.error, 'corrupt report must be reported, never invented');
});

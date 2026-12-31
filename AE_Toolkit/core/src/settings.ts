// User-facing settings written by the CEP panel (via the headless service).
// The MCP server ONLY reads this file; there is deliberately no MCP op that
// can mutate it. That keeps "enable a destructive capability" human-in-the-loop.
//
// Path/JSON shape MUST stay in sync with ae-side/cep-bridge/js/settings-store.js.
// core/test/settings.test.mjs loads that file and asserts the parity.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export interface UiSettings {
  allowDialogDismiss?: boolean;
  saveCopyBeforeWork?: boolean;
  allowSaveAs?: boolean;
  allowSaveAsNonce?: string;
  updatedAt?: string;
}

export type DialogDismissSource = 'env' | 'ui' | 'env-disabled' | 'none';

export interface DialogDismissGate {
  enabled: boolean;
  source: DialogDismissSource;
  uiSetting: boolean;
  envOverride: string | null;
  settingsPath: string;
  settingsError: string | null;
}

/** Read-only snapshot of the CEP preflight's last save+copy attempt. */
export interface SaveCopyPreflight {
  ok: boolean;
  error: string | null;
  at: string | null;
  projectFile: string | null;
  copyFile: string | null;
  reason: string | null;
}

/** No 'env' source on purpose: NEVER allow an env override to force it ON. */
export type SaveCopySource = 'env-disabled' | 'ui' | 'none';

export interface SaveCopyGate {
  enabled: boolean;
  source: SaveCopySource;
  uiSetting: boolean;
  envOverride: string | null;
  settingsPath: string;
  settingsError: string | null;
  lastPreflight: SaveCopyPreflight | null;
  preflightError: string | null;
}

/** Override exists for tests / non-default deployments. Both sides honour it. */
export function settingsPath(): string {
  return process.env.AE_TK_SETTINGS_PATH || join(homedir(), '.after-effects-mcp', 'ui-settings.json');
}

/** Runtime preflight report written by the CEP service (read-only here). */
export function saveCopyStatusPath(): string {
  return process.env.AE_TK_SAVE_COPY_STATUS_PATH || join(dirname(settingsPath()), 'save-copy-status.json');
}

/** Fail-closed: missing, corrupt or unreadable file means "disabled". */
export function readUiSettings(): { settings: UiSettings; error: string | null } {
  const p = settingsPath();
  try {
    if (!existsSync(p)) return { settings: { allowDialogDismiss: false, saveCopyBeforeWork: false, allowSaveAs: false }, error: null };
    const parsed = JSON.parse(readFileSync(p, 'utf8')) as UiSettings;
    if (!parsed || typeof parsed !== 'object') throw new Error('settings file is not an object');
    return {
      settings: {
        allowDialogDismiss: parsed.allowDialogDismiss === true,
        saveCopyBeforeWork: parsed.saveCopyBeforeWork === true,
        allowSaveAs: parsed.allowSaveAs === true,
        allowSaveAsNonce: typeof parsed.allowSaveAsNonce === 'string' && /^[a-f0-9]{64}$/.test(parsed.allowSaveAsNonce) ? parsed.allowSaveAsNonce : undefined,
        updatedAt: parsed.updatedAt,
      },
      error: null,
    };
  } catch (e) {
    return { settings: { allowDialogDismiss: false, saveCopyBeforeWork: false, allowSaveAs: false }, error: (e as Error).message };
  }
}

/** Fail-closed observation: a missing/corrupt report is reported, never invented. */
export function readSaveCopyStatus(): { status: SaveCopyPreflight | null; error: string | null } {
  const p = saveCopyStatusPath();
  try {
    if (!existsSync(p)) return { status: null, error: null };
    const parsed = JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('status file is not an object');
    const text = (v: unknown) => typeof v === 'string' ? v : null;
    return {
      status: {
        ok: parsed.ok === true,
        error: text(parsed.error),
        at: text(parsed.at),
        projectFile: text(parsed.projectFile),
        copyFile: text(parsed.copyFile),
        reason: text(parsed.reason),
      },
      error: null,
    };
  } catch (e) {
    return { status: null, error: (e as Error).message };
  }
}

/**
 * Effective gate for dialog.dismiss.
 *   AE_TK_ALLOW_DIALOG_DISMISS=0  -> force OFF (kill switch, overrides the UI)
 *   AE_TK_ALLOW_DIALOG_DISMISS=1  -> force ON  (admin override, legacy path)
 *   unset / any other value       -> the CEP panel switch decides (default OFF)
 * Every call reads the file fresh: toggling the switch takes effect immediately,
 * with no server restart and no caching.
 */
export function dialogDismissGate(): DialogDismissGate {
  const envOverride = process.env.AE_TK_ALLOW_DIALOG_DISMISS ?? null;
  const p = settingsPath();
  const { settings, error } = readUiSettings();
  const uiSetting = settings.allowDialogDismiss === true;
  let enabled = false;
  let source: DialogDismissSource = 'none';
  if (envOverride === '0') {
    source = 'env-disabled';
  } else if (envOverride === '1') {
    enabled = true;
    source = 'env';
  } else if (uiSetting) {
    enabled = true;
    source = 'ui';
  }
  return { enabled, source, uiSetting, envOverride, settingsPath: p, settingsError: error };
}

/**
 * READ-ONLY gate for the "agent 每次工作前先保存" switch. The MCP server has
 * NO operation that can enable it: only the human panel switch (with a second
 * confirmation) can. AE_TK_SAVE_COPY=0 force-disables it; there is deliberately
 * NO env value that force-enables it. Every call re-reads both files fresh.
 * lastPreflight lets ae_status report save/copy failures instead of hiding them;
 * a save/copy failure never blocks the AI write command (fail-open, CEP side).
 */
export function saveCopyBeforeWorkGate(): SaveCopyGate {
  const envOverride = process.env.AE_TK_SAVE_COPY ?? null;
  const { settings, error } = readUiSettings();
  const uiSetting = settings.saveCopyBeforeWork === true;
  let enabled = false;
  let source: SaveCopySource = 'none';
  if (envOverride === '0') {
    source = 'env-disabled';
  } else if (uiSetting) {
    enabled = true;
    source = 'ui';
  }
  const st = readSaveCopyStatus();
  return {
    enabled, source, uiSetting, envOverride,
    settingsPath: settingsPath(), settingsError: error,
    lastPreflight: st.status, preflightError: st.error,
  };
}

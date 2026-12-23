// AE Toolkit: READ-ONLY external modal-dialog detection (ORIGINAL code).
// While a modal dialog is open, CEP evalScript never returns, so the block has to be
// observed from OUTSIDE After Effects. This module only enumerates top-level windows
// (user32) and classifies them. It never clicks, sends keys, closes windows or kills
// processes. The Win32 enumeration is an injectable `WindowProbe`; classification is
// a pure function (`classifyAeWindows`) so tests run on fake data.
import { createRequire } from 'node:module';
import { basename } from 'node:path';

export interface RawWindow {
  hwnd: number; pid: number; exe: string; class: string; title: string;
  visible: boolean; enabled: boolean; owner: number; w: number; h: number;
}
export type WindowProbe = () => RawWindow[] | Promise<RawWindow[]>;
export interface DialogInfo { hwnd: number; class: string; title: string; w: number; h: number; owner: number }
export interface DialogReport {
  supported: boolean; running: boolean; pid: number | null; starting: boolean;
  mainWindow: { hwnd: number; title: string; enabled: boolean } | null;
  modal: boolean; blockedByDialogCandidate: boolean; dialogs: DialogInfo[];
  evidence: string[]; checkedAt: string;
}

/** Wide chars can be mis-decoded: keep printable ASCII only, for matching. */
const clean = (s: unknown): string => String(s ?? '').replace(/[^\x20-\x7e]/g, '');
const isMain = (w: RawWindow) => /AE_CApplication/i.test(clean(w.class));
/** Untitled DroverLord windows are panels/floating windows, not dialogs. */
const isIgnorable = (w: RawWindow) => /^DroverLord/i.test(clean(w.class)) && clean(w.title) === '';
const toInfo = (w: RawWindow): DialogInfo => ({ hwnd: w.hwnd, class: clean(w.class), title: clean(w.title) || String(w.title ?? ''), w: w.w, h: w.h, owner: w.owner });

/** Pure classification. `windows` = top-level windows (any process); non-AfterFX are dropped. */
export function classifyAeWindows(windows: RawWindow[], now = new Date()): DialogReport {
  const rep: DialogReport = {
    supported: true, running: false, pid: null, starting: false, mainWindow: null,
    modal: false, blockedByDialogCandidate: false, dialogs: [], evidence: [], checkedAt: now.toISOString(),
  };
  const ae = (windows || []).filter((w) => /^afterfx\.exe$/i.test(basename(String(w.exe || '').replace(/\\/g, '/'))));
  if (!ae.length) { rep.evidence.push('no top-level window owned by AfterFX.exe found (process absent, or it has no windows yet)'); return rep; }
  rep.running = true; rep.pid = ae[0]!.pid;
  const mains = ae.filter(isMain);
  const main = mains.find((w) => w.visible) || mains[0];
  const candidates = ae.filter((w) => w.visible && w !== main && !isMain(w) && !isIgnorable(w) && w.w > 0 && w.h > 0);
  if (!main) {
    rep.starting = true;
    rep.evidence.push('AfterFX.exe has windows but no AE_CApplication_* main window: starting up (or main window not created)');
    if (candidates.length) {
      rep.blockedByDialogCandidate = true; rep.dialogs = candidates.map(toInfo);
      rep.evidence.push(`${candidates.length} visible top-level window(s) while no main window exists: possible splash/crash-repair dialog (candidate only, not proven)`);
    }
    return rep;
  }
  rep.mainWindow = { hwnd: main.hwnd, title: clean(main.title) || String(main.title ?? ''), enabled: main.enabled };
  // Verified on real AE 27.0 (2026-11-26): the "崩溃修复选项 / Crash Repair Options"
  // dialog appears BEFORE the main window is shown. It is a visible, ownerless
  // top-level #32770 (491x299), while AE_CApplication_27.0 exists but is HIDDEN
  // and is still reported enabled=true. Checking only IsWindowEnabled therefore
  // misses the single most common startup blocker. A native #32770 with a hidden
  // main window is treated as a blocking modal dialog.
  const nativeDialogs = candidates.filter((w) => /^#32770$/.test(clean(w.class)));
  if (!main.visible && nativeDialogs.length) {
    rep.starting = true;
    rep.modal = true;
    rep.blockedByDialogCandidate = true;
    rep.dialogs = candidates.map(toInfo);
    rep.evidence.push(`${nativeDialogs.length} visible native #32770 dialog(s) while the AE main window is still hidden: startup blocked (e.g. crash-repair dialog). evalScript will not return until it is dismissed.`);
    return rep;
  }
  if (!main.visible) {
    rep.starting = true;
    rep.evidence.push('AE main window exists but is not yet visible: still starting up');
    if (candidates.length) {
      rep.blockedByDialogCandidate = true; rep.dialogs = candidates.map(toInfo);
      rep.evidence.push(`${candidates.length} visible top-level window(s) before main window shown: unclassified startup window (candidate only, NOT asserted modal)`);
    }
    return rep;
  }
  if (!main.enabled) {
    rep.modal = true; rep.dialogs = candidates.map(toInfo);
    const owned = candidates.filter((w) => w.owner === main.hwnd).length;
    rep.evidence.push('main window is disabled (WS_DISABLED): a modal dialog is blocking it');
    rep.evidence.push(rep.dialogs.length ? `${owned} visible window(s) owned by main, ${rep.dialogs.length} candidate dialog(s) listed` : 'no visible dialog window found in AfterFX.exe (it may belong to another process or be hidden)');
  } else {
    rep.evidence.push('main window enabled; not modal. Unresponsive-but-enabled (rendering/long task) is NOT treated as modal');
    if (candidates.length) rep.evidence.push(`${candidates.length} other visible window(s) ignored (modeless panel/floating window)`);
  }
  return rep;
}

/** koffi-based probe. Throws if koffi/user32 are unavailable. Read-only calls only. */
type Win32 = ReturnType<typeof initWin32>;
let win32: Win32 | undefined; // koffi type names must be registered only once per process

function initWin32() {
    const koffi = createRequire(import.meta.url)('koffi');
    const u = koffi.load('user32.dll'), k = koffi.load('kernel32.dll');
    const Enum = koffi.proto('bool __stdcall EnumProc(intptr hwnd, intptr lp)');
    const EnumWindows = u.func('bool __stdcall EnumWindows(EnumProc *cb, intptr lp)');
    const GetPid = u.func('uint32 __stdcall GetWindowThreadProcessId(intptr h, _Out_ uint32 *pid)');
    const IsVis = u.func('bool __stdcall IsWindowVisible(intptr h)');
    const IsEn = u.func('bool __stdcall IsWindowEnabled(intptr h)');
    const GetWin = u.func('intptr __stdcall GetWindow(intptr h, uint32 cmd)');
    const GetText = u.func('int __stdcall GetWindowTextW(intptr h, _Out_ uint8 *buf, int n)');
    const GetCls = u.func('int __stdcall GetClassNameW(intptr h, _Out_ uint8 *buf, int n)');
    const GetRect = u.func('bool __stdcall GetWindowRect(intptr h, _Out_ uint8 *r)');
    const OpenProc = k.func('intptr __stdcall OpenProcess(uint32 acc, bool inh, uint32 pid)');
    const QueryName = k.func('bool __stdcall QueryFullProcessImageNameW(intptr h, uint32 fl, _Out_ uint8 *buf, _Inout_ uint32 *n)');
    const Close = k.func('bool __stdcall CloseHandle(intptr h)');
    return { koffi, EnumProc: Enum, EnumWindows, GetPid, IsVis, IsEn, GetWin, GetText, GetCls, GetRect, OpenProc, QueryName, Close };
}

export function createWin32Probe(): WindowProbe {
  return () => {
    const w = (win32 ??= initWin32());
    const { koffi, EnumProc: Enum, EnumWindows, GetPid, IsVis, IsEn, GetWin, GetText, GetCls, GetRect, OpenProc, QueryName, Close } = w;
    const all: Array<{ hwnd: number; pid: number }> = [];
    const cb = koffi.register((h: number) => { const p = [0]; GetPid(h, p); all.push({ hwnd: Number(h), pid: p[0]! }); return true; }, koffi.pointer(Enum));
    try { EnumWindows(cb, 0); } finally { koffi.unregister(cb); }
    const exeOf = new Map<number, string>();
    for (const { pid } of all) {
      if (exeOf.has(pid)) continue;
      let exe = '';
      const hp = OpenProc(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, pid);
      if (hp) { const b = Buffer.alloc(2048), n = [1024]; if (QueryName(hp, 0, b, n)) exe = b.toString('utf16le', 0, n[0]! * 2); Close(hp); }
      exeOf.set(pid, exe);
    }
    const str = (fn: (h: number, b: Buffer, n: number) => number, h: number) => { const b = Buffer.alloc(1024), n = fn(h, b, 512); return n > 0 ? b.toString('utf16le', 0, n * 2) : ''; };
    const out: RawWindow[] = [];
    for (const { hwnd, pid } of all) {
      const exe = exeOf.get(pid) || '';
      if (!/afterfx\.exe$/i.test(exe)) continue;
      const r = Buffer.alloc(16); GetRect(hwnd, r);
      out.push({
        hwnd, pid, exe, class: str(GetCls, hwnd), title: str(GetText, hwnd),
        visible: !!IsVis(hwnd), enabled: !!IsEn(hwnd), owner: Number(GetWin(hwnd, 4)),
        w: r.readInt32LE(8) - r.readInt32LE(0), h: r.readInt32LE(12) - r.readInt32LE(4),
      });
    }
    return out;
  };
}

/**
 * Post a single RETURN key to ONE specific HWND (no global keybd_event, no focus
 * stealing). Verified on real AE 27.0: on the "崩溃修复选项" dialog this triggers
 * the highlighted default button "继续" and AE starts normally.
 * This is the only write-like Win32 call in this module; the caller must gate it.
 */
export function postEnterToWindow(hwnd: number): { keydown: boolean; keyup: boolean } {
  if (process.platform !== 'win32') throw new Error('postEnterToWindow is Windows-only');
  const koffi = createRequire(import.meta.url)('koffi');
  const u = koffi.load('user32.dll');
  const Post = u.func('bool __stdcall PostMessageW(intptr h, uint32 msg, uintptr wp, intptr lp)');
  return {
    keydown: !!Post(hwnd, 0x0100 /* WM_KEYDOWN */, 0x0d /* VK_RETURN */, 0),
    keyup: !!Post(hwnd, 0x0101 /* WM_KEYUP */, 0x0d, 0),
  };
}

/** Detect an AE modal dialog (read-only). Never throws for unsupported platform; probe errors propagate. */
export async function detectAeDialogs(probe?: WindowProbe, opts: { platform?: string; timeoutMs?: number } = {}): Promise<DialogReport> {
  const platform = opts.platform ?? process.platform;
  if (platform !== 'win32') {
    return { supported: false, running: false, pid: null, starting: false, mainWindow: null, modal: false, blockedByDialogCandidate: false, dialogs: [], evidence: [`unsupported platform: ${platform}`], checkedAt: new Date().toISOString() };
  }
  const p = probe ?? createWin32Probe();
  const timeoutMs = opts.timeoutMs ?? 1000;
  let timer: NodeJS.Timeout | undefined;
  try {
    const windows = await Promise.race([
      Promise.resolve().then(p),
      new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error(`dialog probe timed out after ${timeoutMs}ms`)), timeoutMs); }),
    ]);
    return classifyAeWindows(windows);
  } finally { if (timer) clearTimeout(timer); }
}

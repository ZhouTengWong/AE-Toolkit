// AE Toolkit v0.2 local executor.
// ORIGINAL code (no upstream derivation). Operations with a `local.` wire name
// never cross the WebSocket bridge: they run inside the stdio connector process.
//   - render.startAsync / render.status : aerender.exe child process
//   - audio.waveform                    : pure PCM WAV parser
//   - project.snapshot                 : on-disk .aep recovery copy
// Honest boundary: project.snapshot is NOT a transaction. It copies the last
// SAVED file; unsaved in-memory AE edits are not recoverable from it.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import {
  copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, createReadStream, constants,
  renameSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { resolveAeExecutable } from './ae-install.js';
import type { AeBridge } from './bridge.js';
import { toolkitRoot } from './registry.js';
import { dialogDismissGate, type DialogDismissGate } from './settings.js';
import { BridgeError, type JsonValue } from './types.js';

async function sha256File(path: string): Promise<string> {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(path)) h.update(chunk);
  return h.digest('hex');
}
export async function verifiedRecoveryCopy(source: string, destination: string) {
  const before=statSync(source);
  if(!before.isFile() || before.size <= 0) throw new BridgeError('SAVE_BACKUP_REQUIRED','Source is not a nonempty saved project',{executed:false});
  const hash=await sha256File(source);
  copyFileSync(source,destination,constants.COPYFILE_EXCL);
  const dest=statSync(destination);
  const copied=await sha256File(destination);
  const after=statSync(source);
  const currentHash=await sha256File(source);
  const final=statSync(source);
  if(!dest.isFile() || copied!==hash || currentHash!==hash || before.size!==dest.size ||
     before.size!==after.size || before.mtimeMs!==after.mtimeMs || before.size!==final.size || before.mtimeMs!==final.mtimeMs) {
    throw new BridgeError('SAVE_BACKUP_REQUIRED','Saved file changed or backup verification failed; no save sent.',{executed:false});
  }
  return {bytes:dest.size, sha256:hash, sourceMtimeMs:final.mtimeMs};
}
export async function verifyRecoveryCopy(source: string, destination: string, sha256: string, mtimeMs: number) {
  const before=statSync(source), dest=statSync(destination);
  if(!before.isFile()||!dest.isFile()||before.size!==dest.size||before.mtimeMs!==mtimeMs||
     await sha256File(source)!==sha256||await sha256File(destination)!==sha256) throw new BridgeError('SAVE_BACKUP_REQUIRED','Recovery copy/source verification failed before save.',{executed:false});
  const after=statSync(source);
  if(after.size!==before.size||after.mtimeMs!==before.mtimeMs) throw new BridgeError('SAVE_BACKUP_REQUIRED','Saved file changed before dispatch.',{executed:false});
}
type RenderJobStatus = 'running' | 'exited' | 'killed' | 'spawn-failed';

interface RenderJob {
  jobId: string;
  pid: number | null;
  startedAt: number;
  finishedAt: number | null;
  status: RenderJobStatus;
  exitCode: number | null;
  command: string[];
  warnings: string[];
  lines: string[];
  projectPath: string;
  proc?: ChildProcess;
  /** In-memory only. NEVER written to disk. */
  lastPersistAt?: number;
  persistError?: string;
}

/** Shape of one <jobId>.json. Deliberately excludes the live `proc` handle. */
export type PersistedRenderJob = {
  jobId: string;
  pid: number | null;
  startedAt: number;
  finishedAt: number | null;
  status: RenderJobStatus;
  exitCode: number | null;
  command: string[];
  warnings: string[];
  lines: string[];
  projectPath: string;
};

/** One row of render.status(no jobId).history. */
export type RenderJobIndexEntry = {
  jobId: string;
  status: RenderJobStatus;
  exitCode: number | null;
  startedAt: number;
  fromDisk: true;
};

const MAX_LOG_LINES = 200;
const MAX_WAV_BYTES = 50 * 1024 * 1024;
const MAX_HISTORY = 20;
const PERSIST_THROTTLE_MS = 500;
/** randomUUID().slice(0,8) is exactly 8 lowercase hex chars. */
const JOB_ID_RE = /^[0-9a-f]{8}$/;

function asString(args: Record<string, JsonValue>, key: string): string | undefined {
  const v = args[key];
  return v === undefined || v === null ? undefined : String(v);
}

function asNumber(args: Record<string, JsonValue>, key: string): number | undefined {
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

// --- Render job persistence (P2-b) -----------------------------------------
// Jobs used to live only in `this.jobs` (process memory): after a server
// restart every jobId was gone, making failed renders undiagnosable. Each job
// is now mirrored to one JSON file. All helpers here are side-effect-free w.r.t.
// the render itself: disk failures are recorded on the job, never thrown.

/** Default home; AE_TK_RENDER_JOB_DIR overrides it (test isolation / custom deploys). */
function renderJobDir(): string {
  const override = process.env.AE_TK_RENDER_JOB_DIR;
  return override ? override : join(homedir(), '.after-effects-mcp', 'render-jobs');
}

/**
 * Pure path guard. Returns <dir>/<jobId>.json ONLY for an 8-lowercase-hex id;
 * null otherwise, so a caller-supplied jobId can never traverse directories.
 */
export function renderJobFilePath(dir: string, jobId: string): string | null {
  return JOB_ID_RE.test(jobId) ? join(dir, `${jobId}.json`) : null;
}

/**
 * Atomic write: <jobId>.json.tmp -> renameSync -> <jobId>.json, same dir.
 * NEVER throws; a failed write is reported, not propagated. Exported for tests.
 */
export function persistRenderJob(dir: string, record: PersistedRenderJob): { ok: boolean; path?: string; error?: string } {
  const filePath = renderJobFilePath(dir, record.jobId);
  if (!filePath) return { ok: false, error: `invalid jobId: ${String(record.jobId)}` };
  const tmpPath = `${filePath}.tmp`;
  // Explicit field whitelist: even if a caller passed a live ChildProcess on
  // the record, it can never be serialized. `lines` is capped at MAX_LOG_LINES.
  const body: PersistedRenderJob = {
    jobId: record.jobId, pid: record.pid, startedAt: record.startedAt, finishedAt: record.finishedAt,
    status: record.status, exitCode: record.exitCode, command: stringArray(record.command),
    warnings: stringArray(record.warnings), lines: stringArray(record.lines, MAX_LOG_LINES),
    projectPath: record.projectPath,
  };
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(tmpPath, JSON.stringify(body), 'utf8');
    renameSync(tmpPath, filePath);
    return { ok: true, path: filePath };
  } catch (e) {
    // Best-effort cleanup: never leave a half-written <jobId>.json.tmp behind.
    try { if (existsSync(tmpPath)) unlinkSync(tmpPath); } catch { /* ignore */ }
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

function stringArray(v: unknown, max = Number.MAX_SAFE_INTEGER): string[] {
  if (!Array.isArray(v)) return [];
  const out = v.filter((x): x is string => typeof x === 'string');
  return max < out.length ? out.slice(-max) : out;
}

/** Normalize an untrusted on-disk record; null means corrupt / unusable. */
function normalizePersistedJob(raw: unknown, jobId: string): PersistedRenderJob | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.startedAt !== 'number' || !Number.isFinite(r.startedAt)) return null;
  const status: RenderJobStatus = r.status === 'running' || r.status === 'exited'
    || r.status === 'killed' || r.status === 'spawn-failed' ? r.status : 'exited';
  return {
    jobId,
    pid: typeof r.pid === 'number' && Number.isFinite(r.pid) ? r.pid : null,
    startedAt: r.startedAt,
    finishedAt: typeof r.finishedAt === 'number' && Number.isFinite(r.finishedAt) ? r.finishedAt : null,
    status,
    exitCode: typeof r.exitCode === 'number' && Number.isFinite(r.exitCode) ? r.exitCode : null,
    command: stringArray(r.command),
    warnings: stringArray(r.warnings),
    lines: stringArray(r.lines, MAX_LOG_LINES),
    projectPath: typeof r.projectPath === 'string' ? r.projectPath : '',
  };
}

/** Per-file try/catch: one corrupt JSON must never poison the whole op. */
function readJobFile(dir: string, jobId: string): PersistedRenderJob | null {
  const filePath = renderJobFilePath(dir, jobId);
  if (!filePath) return null;
  try {
    return normalizePersistedJob(JSON.parse(readFileSync(filePath, 'utf8')) as unknown, jobId);
  } catch {
    return null;
  }
}

/** Newest-first, at most MAX_HISTORY rows; skips .tmp / bad names / bad JSON. */
export function loadRenderJobIndex(dir: string): RenderJobIndexEntry[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const rows: Array<{ startedAt: number; entry: RenderJobIndexEntry }> = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const jobId = name.slice(0, -'.json'.length);
    if (!JOB_ID_RE.test(jobId)) continue;
    const rec = readJobFile(dir, jobId);
    if (!rec) continue;
    rows.push({
      startedAt: rec.startedAt,
      entry: { jobId: rec.jobId, status: rec.status, exitCode: rec.exitCode, startedAt: rec.startedAt, fromDisk: true },
    });
  }
  rows.sort((a, b) => b.startedAt - a.startedAt);
  return rows.slice(0, MAX_HISTORY).map((r) => r.entry);
}

/** Snapshot of an in-memory job WITHOUT the ChildProcess handle. */
function toPersistedJob(job: RenderJob): PersistedRenderJob {
  return {
    jobId: job.jobId, pid: job.pid, startedAt: job.startedAt, finishedAt: job.finishedAt,
    status: job.status, exitCode: job.exitCode, command: job.command.slice(),
    warnings: job.warnings.slice(), lines: job.lines.slice(-MAX_LOG_LINES), projectPath: job.projectPath,
  };
}

/**
 * Pure, side-effect-free aerender argument builder (offline-testable, never
 * spawns a process). Adobe aerender ignores -output/-s/-e when only -project
 * is given; those single-item options are honoured only when one render-queue
 * item is selected via -comp OR -rqindex. See the aerender docs: "-RStemplate,
 * -OMtemplate, -output, -s, -e, -i will be ignored" without -comp.
 *
 * Selector priority:
 *   compName                -> -comp <name>
 *   else + (overrides|rqIndex) -> -rqindex <rqIndex ?? 1>
 *   else (bare -project)     -> unchanged whole-queue render
 * compName + rqIndex together is rejected: the two selectors are exclusive.
 */
export function buildAerenderArgs(args: Record<string, JsonValue>): { cmd: string[]; warnings: string[] } {
  const projectPath = asString(args, 'projectPath');
  const comp = asString(args, 'compName');
  const rqIndex = asNumber(args, 'rqIndex');
  // AE collections are 1-based; a 0 / negative / fractional index would be
  // silently rounded and could render the wrong queue item.
  if (rqIndex !== undefined && (!Number.isInteger(rqIndex) || rqIndex < 1)) {
    throw new BridgeError('INVALID_ARGUMENT', 'rqIndex must be a positive integer (AE render queue is 1-based)');
  }
  if (comp && rqIndex !== undefined) {
    throw new BridgeError('INVALID_ARGUMENT', 'compName and rqIndex are mutually exclusive; pass -comp OR -rqindex, not both');
  }
  const out = asString(args, 'outputPath');
  const s = asNumber(args, 'frameStart');
  const e = asNumber(args, 'frameEnd');
  // -output/-s/-e only take effect for a selected queue item; a pure frame
  // range (no outputPath) still counts as an override that needs -rqindex.
  const hasOverrides = out !== undefined || s !== undefined || e !== undefined;
  const cmd: string[] = [];
  const warnings: string[] = [];
  if (projectPath !== undefined) cmd.push('-project', projectPath);
  if (comp) {
    cmd.push('-comp', comp);
  } else if (hasOverrides || rqIndex !== undefined) {
    const idx = rqIndex ?? 1;
    cmd.push('-rqindex', String(Math.round(idx)));
    // Caller did not pick a queue item explicitly; a multi-item queue may
    // render the wrong item. Surface that instead of silently defaulting.
    if (rqIndex === undefined) warnings.push('RQINDEX_DEFAULTED');
  }
  if (out !== undefined) cmd.push('-output', out);
  if (s !== undefined) cmd.push('-s', String(Math.round(s)));
  if (e !== undefined) cmd.push('-e', String(Math.round(e)));
  return { cmd, warnings };
}

/**
 * S5/T5-2: pure, offline-testable command builder for frame.capture.
 * Renders EXACTLY one frame by pinning frameStart === frameEnd === frame and
 * using compName as the -comp selector (never -rqindex, which would render the
 * wrong item in a multi-item queue). No process is spawned here.
 */
export function buildFrameCaptureArgs(args: Record<string, JsonValue>): {
  cmd: string[]; warnings: string[]; frame: number; outputPath: string;
} {
  const frame = asNumber(args, 'frame');
  if (frame === undefined || !Number.isInteger(frame) || frame < 0) {
    throw new BridgeError('INVALID_ARGUMENT', 'frame.capture requires a non-negative integer frame');
  }
  const outputPath = asString(args, 'outputPath');
  if (!outputPath) throw new BridgeError('INVALID_ARGUMENT', 'frame.capture requires outputPath');
  const compName = asString(args, 'compName');
  if (!compName) throw new BridgeError('INVALID_ARGUMENT', 'frame.capture requires compName (-comp selector)');
  const projectPath = asString(args, 'projectPath');
  const renderArgs: Record<string, JsonValue> = {
    compName, outputPath, frameStart: frame, frameEnd: frame,
  };
  if (projectPath !== undefined) renderArgs.projectPath = projectPath;
  const { cmd, warnings } = buildAerenderArgs(renderArgs);
  const template = asString(args, 'outputModuleTemplate');
  if (template) cmd.push('-OMtemplate', template);
  const renderSettings = asString(args, 'renderSettingsTemplate');
  if (renderSettings) cmd.push('-RStemplate', renderSettings);
  return { cmd, warnings, frame, outputPath };
}

export class LocalExecutor {
  private readonly jobs = new Map<string, RenderJob>();

  /**
   * `dialogProbe` / `postEnter` are injectable so dialog.dismiss can be tested
   * offline without touching real windows. Production leaves both undefined.
   */
  constructor(
    private readonly bridge: AeBridge,
    private readonly dialogProbe?: import('./dialog.js').WindowProbe,
    private readonly postEnter?: (hwnd: number) => { keydown: boolean; keyup: boolean },
    /** Test seam: override the human-in-the-loop settings gate. */
    private readonly dialogGate?: () => DialogDismissGate,
  ) {}

  private resolveAerender(explicit?: string): { path: string; warning?: string } {
    const info = this.bridge.getInfo?.();
    const headless = this.bridge.getTransport?.() === 'headless';
    const headlessMajor = headless ? this.bridge.getHeadlessStatus()?.aeMajor : null;
    const host = headless ? (headlessMajor ? { version: String(headlessMajor) } : undefined)
      : info?.connected ? info.afterEffects : undefined;
    const selection = resolveAeExecutable('aerender', { explicit, host });
    if (!selection.path) throw new BridgeError('AERENDER_NOT_FOUND', selection.reason ?? 'aerender.exe not found.');
    return { path: selection.path, warning: selection.reason };
  }

  /**
   * Throttled (<=1 write / 500ms) or forced disk persistence. NEVER throws:
   * a filesystem failure is recorded on the in-memory job (`persistError`) only,
   * so it can never abort a live render or make an op fail.
   */
  private persistJob(job: RenderJob, force = false): void {
    const now = Date.now();
    if (!force && now - (job.lastPersistAt ?? 0) < PERSIST_THROTTLE_MS) return;
    try {
      const result = persistRenderJob(renderJobDir(), toPersistedJob(job));
      job.lastPersistAt = now;
      job.persistError = result.ok ? undefined : result.error;
    } catch (e) {
      job.lastPersistAt = now;
      job.persistError = e instanceof Error ? e.message : String(e);
    }
  }

  /**
   * S5/T5-2: the ONE place that creates a render job, spawns aerender and
   * wires up persistence/listeners. Both render.startAsync and frame.capture
   * call this, so there is no duplicated spawn logic.
   */
  private spawnJob(
    exe: string, projectPath: string, cmd: string[], warnings: string[],
  ): { jobId: string; pid: number | null; status: RenderJobStatus; command: string[]; warnings: string[] } {
    const jobId = randomUUID().slice(0, 8);
    const job: RenderJob = {
      jobId, pid: null, startedAt: Date.now(), finishedAt: null, status: 'running', exitCode: null,
      command: [exe, ...cmd], warnings: [...warnings], lines: [], projectPath,
    };
    this.jobs.set(jobId, job);
    this.persistJob(job, true); // (1) persist immediately after job creation

    // No shell, no detached process: the child lives and dies with this connector.
    const proc = spawn(exe, cmd, { stdio: ['ignore', 'pipe', 'pipe'], shell: false, windowsHide: true });
    job.proc = proc;
    job.pid = proc.pid ?? null;
    this.persistJob(job, true); // (2) refresh the real pid on disk
    const push = (chunk: Buffer) => {
      for (const line of chunk.toString('utf8').split(/\r?\n/)) {
        if (!line.trim()) continue;
        job.lines.push(line.slice(0, 400));
        if (job.lines.length > MAX_LOG_LINES) job.lines.shift();
      }
      this.persistJob(job); // throttled: at most one write per 500ms
    };
    proc.stdout.on('data', push);
    proc.stderr.on('data', push);
    proc.on('error', (error) => {
      job.status = 'spawn-failed';
      job.finishedAt = Date.now();
      job.lines.push(`SPAWN_ERROR: ${error.message}`);
      this.persistJob(job, true);
    });
    proc.on('close', (code) => {
      job.status = job.status === 'killed' ? 'killed' : 'exited';
      job.exitCode = code;
      job.finishedAt = Date.now();
      this.persistJob(job, true); // forced final write: always captures the last log lines
    });
    return { jobId, pid: job.pid, status: job.status, command: job.command, warnings };
  }

  private startRender(args: Record<string, JsonValue>): JsonValue {
    const projectPath = asString(args, 'projectPath');
    if (!projectPath || !existsSync(projectPath)) {
      throw new BridgeError('PROJECT_FILE_NOT_FOUND', `projectPath does not exist: ${projectPath || '(missing)'}`);
    }
    const { path: exe, warning } = this.resolveAerender(asString(args, 'aerenderPath'));
    // -output/-s/-e are ignored by aerender with a bare -project; the builder
    // injects -comp / -rqindex so the requested single-item overrides apply.
    const { cmd, warnings } = buildAerenderArgs(args);
    if (warning) warnings.push(warning);
    const job = this.spawnJob(exe, projectPath, cmd, warnings);
    return {
      jobId: job.jobId, pid: job.pid, status: job.status, command: job.command, warnings: job.warnings,
      hint: 'Poll with ae_do({op:"render.status",args:{jobId}}). This job does not block the AE main thread.',
      boundary: 'aerender renders the SAVED project file, not unsaved in-memory AE edits. Save first via project.save.',
    };
  }

  /**
   * S5/T5-2 frame.capture: render ONE frame for human visual review. Pure
   * buildFrameCaptureArgs() pins -s/-e to the same frame via -comp; spawnJob()
   * is the SAME launcher used by render.startAsync. Returns only the fields
   * the registry promises: {jobId, outputPath, frame, command}.
   */
  private frameCapture(args: Record<string, JsonValue>): JsonValue {
    const { cmd, warnings, frame, outputPath } = buildFrameCaptureArgs(args);
    const projectPath = asString(args, 'projectPath');
    if (!projectPath || !existsSync(projectPath)) {
      throw new BridgeError('PROJECT_FILE_NOT_FOUND', `projectPath does not exist: ${projectPath || '(missing)'}`);
    }
    const { path: exe, warning } = this.resolveAerender(asString(args, 'aerenderPath'));
    if (warning) warnings.push(warning);
    const job = this.spawnJob(exe, projectPath, cmd, warnings);
    return { jobId: job.jobId, outputPath, frame, command: job.command, ...(warning ? { warnings: job.warnings } : {}) };
  }

  private renderStatus(args: Record<string, JsonValue>): JsonValue {
    const id = asString(args, 'jobId');
    const dir = renderJobDir();
    // Only a genuinely ABSENT jobId lists jobs. A supplied-but-invalid value
    // (including '') must fall through to the guard below and fail closed.
    if (id === undefined) {
      // Backward compatible: `jobs` keeps its exact original shape. `history` is
      // purely additive and reads on-disk jobs (newest first, max 20).
      const jobs = [...this.jobs.values()].map((j) => ({ jobId: j.jobId, status: j.status, elapsedMs: Date.now() - j.startedAt, exitCode: j.exitCode }));
      return { jobs, history: loadRenderJobIndex(dir) };
    }
    // Path safety FIRST: an invalid id is never used to build a file path.
    const safePath = renderJobFilePath(dir, id);
    if (!safePath) throw new BridgeError('JOB_NOT_FOUND', `Unknown render jobId: ${id}`);

    const job = this.jobs.get(id);
    if (job) {
      // Existing fields unchanged; only `persisted` is added.
      return {
        jobId: job.jobId, pid: job.pid, status: job.status, exitCode: job.exitCode,
        elapsedMs: Date.now() - job.startedAt, command: job.command,
        logTail: job.lines.slice(-20), logLines: job.lines.length,
        persisted: existsSync(safePath),
      };
    }
    // Not in memory (e.g. server restarted) -> fall back to the on-disk record.
    const disk = readJobFile(dir, id);
    if (disk) {
      return {
        jobId: disk.jobId, pid: disk.pid, status: disk.status, exitCode: disk.exitCode,
        elapsedMs: (disk.finishedAt ?? Date.now()) - disk.startedAt, command: disk.command,
        logTail: disk.lines.slice(-20), logLines: disk.lines.length,
        startedAt: disk.startedAt, finishedAt: disk.finishedAt,
        warnings: disk.warnings, projectPath: disk.projectPath,
        persisted: true, fromDisk: true,
      };
    }
    throw new BridgeError('JOB_NOT_FOUND', `Unknown render jobId: ${id}`);
  }

  private waveform(args: Record<string, JsonValue>): JsonValue {
    const path = asString(args, 'path');
    if (!path || !existsSync(path)) throw new BridgeError('WAV_NOT_FOUND', `WAV file does not exist: ${path || '(missing)'}`);
    const size = statSync(path).size;
    if (size > MAX_WAV_BYTES) throw new BridgeError('WAV_TOO_LARGE', `WAV exceeds ${MAX_WAV_BYTES} bytes: ${size}`);
    const buf = readFileSync(path);
    if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
      throw new BridgeError('WAV_INVALID', 'Not a RIFF/WAVE file');
    }
    let offset = 12, fmt: { channels: number; rate: number; bits: number; format: number } | undefined, data: { offset: number; length: number } | undefined;
    while (offset + 8 <= buf.length) {
      const id = buf.toString('ascii', offset, offset + 4);
      const len = buf.readUInt32LE(offset + 4);
      const body = offset + 8;
      if (id === 'fmt ' && len >= 16) {
        fmt = { format: buf.readUInt16LE(body), channels: buf.readUInt16LE(body + 2), rate: buf.readUInt32LE(body + 4), bits: buf.readUInt16LE(body + 14) };
      }
      if (id === 'data') { data = { offset: body, length: Math.min(len, buf.length - body) }; break; }
      offset = body + len + (len % 2);
    }
    if (!fmt || !data) throw new BridgeError('WAV_INVALID', 'Missing fmt or data chunk');
    if (fmt.format !== 1) throw new BridgeError('WAV_UNSUPPORTED', `Only PCM (format=1) is supported; got format=${fmt.format}`);
    // Only INTEGER PCM is supported. 32-bit IEEE float WAV has format=3 and is
    // rejected above; 32-bit integer PCM is intentionally rejected too, because
    // interpreting it with readFloatLE would silently produce garbage values.
    if (![8, 16, 24].includes(fmt.bits)) {
      throw new BridgeError('WAV_UNSUPPORTED', `Unsupported PCM bit depth ${fmt.bits}; supported: 8/16/24-bit integer PCM (32-bit float and 32-bit int are not supported)`);
    }
    const bytesPerSample = fmt.bits / 8;
    const frameSize = bytesPerSample * fmt.channels;
    const frames = Math.floor(data.length / frameSize);
    const points = Math.max(2, Math.min(2048, Math.round(asNumber(args, 'points') ?? 64)));
    const bucket = Math.max(1, Math.floor(frames / points));
    const envelope: number[] = [];
    let peak = 0, sumSq = 0, count = 0, bucketPeak = 0;
    for (let i = 0; i < frames; i += 1) {
      const base = data.offset + i * frameSize;
      let sample = 0;
      // Channel 0 only is intentional: this is a shape/envelope diagnostic,
      // not a per-channel loudness measurement.
      if (fmt.bits === 8) sample = (buf[base]! - 128) / 128;
      else if (fmt.bits === 16) sample = buf.readInt16LE(base) / 32768;
      else sample = buf.readIntLE(base, 3) / 8388608;
      const abs = Math.abs(sample);
      if (abs > peak) peak = abs;
      if (abs > bucketPeak) bucketPeak = abs;
      sumSq += sample * sample; count += 1;
      if ((i + 1) % bucket === 0) { envelope.push(Number(bucketPeak.toFixed(6))); bucketPeak = 0; }
    }
    if (envelope.length < points && bucketPeak > 0) envelope.push(Number(bucketPeak.toFixed(6)));
    return {
      path, bytes: size, format: 'PCM', bitsPerSample: fmt.bits, channels: fmt.channels,
      sampleRate: fmt.rate, frames, durationSec: Number((frames / fmt.rate).toFixed(4)),
      peak: Number(peak.toFixed(6)), rms: count ? Number(Math.sqrt(sumSq / count).toFixed(6)) : 0,
      envelopePoints: envelope.length, envelope,
      note: 'Channel 0 only; 8/16/24-bit INTEGER PCM only (32-bit int/float rejected). No FFT, no loudness weighting. NOT a perceptual or visual verification (G1).',
    };
  }

  private async snapshot(args: Record<string, JsonValue>): Promise<JsonValue> {
    let source = asString(args, 'path');
    if (!source) {
      const info = await this.bridge.execute('project.info', {}) as Record<string, JsonValue>;
      source = info.file === null || info.file === undefined ? undefined : String(info.file);
      if (!source) {
        return { ok: false, reason: 'UNSAVED_PROJECT', note: 'No on-disk .aep exists yet; save via project.save before taking a snapshot.' };
      }
    }
    if (!existsSync(source)) throw new BridgeError('SNAPSHOT_SOURCE_MISSING', `Source .aep does not exist: ${source}`);
    const dir = join(toolkitRoot(), '_work', 'snapshots');
    mkdirSync(dir, { recursive: true });
    const recoveryId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 6)}`;
    const dest = join(dir, `${recoveryId}-${basename(source)}`);
    const proof = await verifiedRecoveryCopy(source, dest);
    return {
      ok: true, recoveryId, path: dest, source, ...proof,
      note: 'DISK-ONLY snapshot of the last saved .aep. Unsaved in-memory AE edits are NOT included. No automatic rollback exists; restore manually by opening this file. NOT a transaction (G2).',
    };
  }

  /**
   * Dismiss ONE verified startup blocker. Deliberately narrow:
   *  - requires a human-in-the-loop enable: the CEP panel switch
   *    (安全设置 → 允许自动关闭启动弹窗) or AE_TK_ALLOW_DIALOG_DISMISS=1.
   *    Default OFF. No MCP op can enable it.
   *  - requires confirm:true via the destructive policy gate
   *  - only the "hidden main window + visible ownerless #32770" startup shape,
   *    i.e. the crash-repair dialog we verified on real AE 27.0.
   *  - only WM_KEYDOWN/WM_KEYUP VK_RETURN posted to that exact HWND.
   * Never clicks a button by coordinates, never sends global keys, never kills AE.
   */
  private async dismissDialog(args: Record<string, JsonValue>): Promise<JsonValue> {
    const gate = (this.dialogGate ?? dialogDismissGate)();
    if (!gate.enabled) {
      throw new BridgeError('DIALOG_DISMISS_DISABLED',
        `dialog.dismiss is disabled. A human must enable it in After Effects: 窗口 > 扩展 > 帧伴 FrameMate > 安全设置 > 允许自动关闭启动弹窗 (or set AE_TK_ALLOW_DIALOG_DISMISS=1). ` +
        `Current gate: source=${gate.source}, uiSetting=${gate.uiSetting}, envOverride=${gate.envOverride}, settingsPath=${gate.settingsPath}` +
        `${gate.settingsError ? `, settingsError=${gate.settingsError}` : ''}. ` +
        'Pressing RETURN may activate a dialog\'s default button; prefer dismissing it manually when unsure.');
    }
    const hwnd = Number(args.hwnd);
    if (!Number.isInteger(hwnd) || hwnd <= 0) throw new BridgeError('INVALID_ARGUMENT', 'hwnd must be a positive integer from ae_status.dialog / ae_doctor C_dialog_probe');
    const { detectAeDialogs, postEnterToWindow } = await import('./dialog.js');
    const post = this.postEnter ?? postEnterToWindow;
    const before = await detectAeDialogs(this.dialogProbe);
    if (!before.supported || !before.running) throw new BridgeError('NO_BLOCKING_DIALOG', 'AfterFX.exe is not running; nothing to dismiss');
    const target = before.dialogs.find((d) => d.hwnd === hwnd);
    if (!target) throw new BridgeError('DIALOG_NOT_FOUND', `hwnd ${hwnd} is not in the current AE dialog list: ${JSON.stringify(before.dialogs)}`);
    // Strict whitelist: only the measured crash-repair shape is allowed.
    // starting=true AND modal=true is only produced by the "hidden main window +
    // visible #32770" branch of classifyAeWindows, so it is the shape we verified.
    const allowed = target.class === '#32770' && target.owner === 0 && before.starting
      && before.modal === true && target.w >= 300 && target.w <= 900 && target.h >= 180 && target.h <= 600;
    if (!allowed) {
      throw new BridgeError('DIALOG_NOT_WHITELISTED',
        `Refusing to press RETURN on a dialog that is not the verified crash-repair shape: ${JSON.stringify(target)}; before=${JSON.stringify({ modal: before.modal, starting: before.starting, mainWindow: before.mainWindow })}`);
    }
    const posted = post(hwnd);
    await new Promise((r) => setTimeout(r, 1500));
    const after = await detectAeDialogs(this.dialogProbe);
    const plain = (v: unknown): JsonValue => JSON.parse(JSON.stringify(v)) as JsonValue;
    return {
      ok: true, hwnd, posted: plain(posted), before: plain({ modal: before.modal, dialogs: before.dialogs }),
      after: plain({ modal: after.modal, starting: after.starting, dialogs: after.dialogs, mainWindow: after.mainWindow }),
      note: 'RETURN posted to one HWND only. Verify AE actually reached the main window (after.starting=false, after.modal=false) before retrying any command.',
    };
  }

  async execute(wire: string, args: Record<string, JsonValue>): Promise<JsonValue> {
    switch (wire) {
      case 'local.render.startAsync': return this.startRender(args);
      case 'local.render.status': return this.renderStatus(args);
      case 'local.frame.capture': return this.frameCapture(args);
      case 'local.audio.waveform': return this.waveform(args);
      case 'local.project.snapshot': return this.snapshot(args);
      case 'local.dialog.dismiss': return this.dismissDialog(args);
      default: throw new BridgeError('UNKNOWN_LOCAL_OPERATION', `No local handler for ${wire}`);
    }
  }

  /** Called from server shutdown: never leave orphaned aerender children. */
  closeAll(): void {
    for (const job of this.jobs.values()) {
      if (job.status === 'running' && job.proc && !job.proc.killed) {
        job.status = 'killed';
        job.finishedAt = Date.now();
        job.proc.kill();
        this.persistJob(job, true); // kill path is persisted too (forced write)
      }
    }
  }
}

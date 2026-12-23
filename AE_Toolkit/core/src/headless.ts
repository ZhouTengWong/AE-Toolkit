// AE Toolkit v0.2.2 headless transport (ORIGINAL code).
//
// When headless transport is explicitly requested, it runs the host.jsx engine in a
// short-lived `AfterFX.com -noui -m -r runner.jsx` process. State is made
// persistent by saving/reopening one .aep between calls; no long-lived GUI AE
// process is required.
//
// Boundaries (see docs/HEADLESS_TRANSPORT.md):
//  - one AE process per call (~14s cold start), serialized by a promise chain;
//  - idempotency caches are kept OUTSIDE AE (host.jsx's $._aeMcp cache dies
//    with the process), and ambiguous failures are NOT replayed blindly;
//  - UI-dependent ExtendScript APIs (app.executeCommand, ScriptUI, viewers,
//    layer styles) do not work under -noui; such ops are rejected explicitly.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { toolkitRoot } from './registry.js';
import { acquireProjectLock } from './headless-lock.js';
import { requestSignature } from './request-signature.js';
import { BridgeError, type JsonValue } from './types.js';

export type Transport = 'auto' | 'live' | 'headless';

export function readTransport(): Transport {
  const raw = (process.env.AE_TK_TRANSPORT || 'auto').toLowerCase();
  return raw === 'live' || raw === 'headless' ? raw : 'auto';
}

/** Ops conservatively blocked (NOT individually verified under -noui). Never sent to the headless engine. */
export const UI_ONLY_OPS = new Set<string>([
  'selection.get',    // no user's playhead in an unattended AE process
  'frame.preview',    // captures the current live project
  'script.execute',   // raw eval is disabled by default anyway; -noui has no ScriptUI
  'render.start',     // project.renderQueue.render() is a blocking UI operation
]);

const AE_BIN_CANDIDATES = [
  process.env.AE_TK_AFTERFX || '',
  'C:/Program Files/Adobe/Adobe After Effects 2027/Support Files/AfterFX.com',
  'C:/Program Files/Adobe/Adobe After Effects 2025/Support Files/AfterFX.com',
].filter(Boolean);

export interface HeadlessStatus {
  enabled: boolean;
  transport: Transport;
  aeBin: string | null;
  runnerJsx: string;
  hostJsx: string;
  projectPath: string;
  reason?: string;
}

interface RunnerOutput {
  ok: boolean;
  results?: Array<{ type: string; id: string; ok: boolean; result?: JsonValue; error?: { code?: string; message?: string; details?: unknown } }>;
  error?: { message?: string; line?: number; fileName?: string } | null;
  transport?: string;
  projectPath?: string;
  /** P2: runner.jsx snapshots the synthetic project.save in a side channel so
   *  it never appears in results[] (results[0] stays the business response). */
  save?: SaveProbe;
}

interface FileStatProbe {
  exists?: boolean;
  length?: number;
  modified?: number | null;
}

interface SaveResponseProbe {
  ok?: boolean;
  id?: string;
  result?: JsonValue;
  error?: { code?: string; message?: string; details?: unknown } | null;
}

interface SaveProbe {
  ok: boolean;
  before?: FileStatProbe;
  after?: FileStatProbe;
  dirtyBefore?: boolean | null;
  dirtyAfter?: boolean | null;
  response?: SaveResponseProbe | null;
  /** AE-side self-attestation computed by runner.jsx (pure booleans). */
  unchanged?: boolean;
  hadEdits?: boolean;
  stillDirty?: boolean;
  /** P0: set when the in-place save silently no-op'd and a save-as was emitted. */
  recovery?: {
    path?: string;
    ok?: boolean;
    stat?: FileStatProbe;
    response?: SaveResponseProbe | null;
    error?: string | null;
  } | null;
}

/**
 * P0: promote the runner's save-as recovery file onto the session .aep.
 * Pure filesystem seam, unit-tested without launching After Effects.
 * Windows rename-over-existing can transiently fail (EPERM), so we retry with
 * a short backoff and fall back to a direct overwrite copy before giving up.
 */
export function promoteRecoveryFile(recoveryPath: string, projectPath: string): { ok: boolean; error?: string; stagedPath?: string } {
  if (!existsSync(recoveryPath)) return { ok: false, error: 'recovery file is missing' };
  let size = 0;
  try { size = statSync(recoveryPath).size; }
  catch (e) { return { ok: false, error: `cannot stat recovery file: ${(e as Error).message}` }; }
  if (size <= 0) return { ok: false, error: 'recovery file is empty' };
  const stagedPath = `${projectPath}.tk-staged.aep`;
  try {
    copyFileSync(recoveryPath, stagedPath);
    let last = '';
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try { renameSync(stagedPath, projectPath); last = ''; break; }
      catch (e) {
        last = (e as Error).message;
        // synchronous backoff: keep this function free of timers/promises
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60);
      }
    }
    if (last) {
      try { copyFileSync(recoveryPath, projectPath); last = ''; }
      catch (e) { last = (e as Error).message; }
    }
    if (last) return { ok: false, error: last, stagedPath };
    try { unlinkSync(recoveryPath); } catch { /* harmless duplicate on disk */ }
    try { if (existsSync(stagedPath)) unlinkSync(stagedPath); } catch { /* ignore */ }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message, stagedPath };
  }
}

interface HeadlessOptions {
  transport?: Transport;
  aeBin?: string;
  projectPath?: string;
  timeoutMs?: number;
  root?: string;
}

interface IdempotencyRecord {
  signature: string;
  /** Missing when an earlier attempt cannot be safely replayed. */
  result?: JsonValue;
}

export class HeadlessExecutor {
  readonly status: HeadlessStatus;
  private readonly root: string;
  private readonly aeBin: string | null;
  private readonly runnerJsx: string;
  private readonly hostJsx: string;
  private readonly projectPath: string;
  private readonly lockPath: string;
  private readonly jobsDir: string;
  private readonly idemPath: string;
  private readonly legacyIdemPath: string;
  private readonly projectIdentity: string;
  private readonly defaultTimeoutMs: number;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(opts: HeadlessOptions = {}) {
    this.root = opts.root ?? toolkitRoot();
    this.aeBin = (opts.aeBin ? [opts.aeBin] : AE_BIN_CANDIDATES).find((p) => existsSync(p)) ?? null;
    this.runnerJsx = join(this.root, 'ae-side', 'headless', 'runner.jsx');
    this.hostJsx = join(this.root, 'ae-side', 'cep-bridge', 'jsx', 'host.jsx');
    this.jobsDir = join(this.root, '_work', 'headless', 'jobs');
    this.legacyIdemPath = join(this.root, '_work', 'headless', 'idem.json');
    this.projectPath = resolve(opts.projectPath || process.env.AE_TK_HEADLESS_PROJECT || join(this.root, '_work', 'headless', 'session.aep'));
    this.lockPath = `${this.projectPath}.lock`;
    this.idemPath = `${this.projectPath}.tk-idem.json`;
    this.defaultTimeoutMs = opts.timeoutMs ?? 180_000;
    mkdirSync(this.jobsDir, { recursive: true });
    mkdirSync(dirname(this.projectPath), { recursive: true });
    const projectIdentity = join(realpathSync.native(dirname(this.projectPath)), basename(this.projectPath));
    this.projectIdentity = process.platform === 'win32' ? projectIdentity.toLowerCase() : projectIdentity;
    const transport = opts.transport ?? readTransport();
    const assetsOk = !!this.aeBin && existsSync(this.runnerJsx) && existsSync(this.hostJsx);
    this.status = {
      enabled: assetsOk && transport !== 'live',
      transport, aeBin: this.aeBin, runnerJsx: this.runnerJsx, hostJsx: this.hostJsx,
      projectPath: this.projectPath,
      reason: !assetsOk ? `missing assets: aeBin=${this.aeBin}, runner=${existsSync(this.runnerJsx)}, host=${existsSync(this.hostJsx)}`
        : transport === 'live' ? 'AE_TK_TRANSPORT=live disables headless fallback' : undefined,
    };
  }

  private readIdempotencyFile(path: string): unknown {
    try {
      return JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw new BridgeError('HEADLESS_IDEM_UNAVAILABLE', `Cannot read headless idempotency records at ${path}: ${(error as Error).message}`);
    }
  }

  private loadIdempotency(): Map<string, IdempotencyRecord> {
    const parsed = this.readIdempotencyFile(this.idemPath) as { version?: unknown; records?: unknown[] } | null | undefined;
    const records = new Map<string, IdempotencyRecord>();
    if (parsed === undefined) return records;
    if (parsed?.version !== 1 || !Array.isArray(parsed.records)) {
      throw new BridgeError('HEADLESS_IDEM_UNAVAILABLE', `Invalid headless idempotency records at ${this.idemPath}`);
    }
    for (const entry of parsed.records) {
      if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string'
        || !entry[1] || typeof entry[1].signature !== 'string' || !/^[0-9a-f]{64}$/.test(entry[1].signature)
        || records.has(entry[0])) {
        throw new BridgeError('HEADLESS_IDEM_UNAVAILABLE', `Invalid headless idempotency entry at ${this.idemPath}`);
      }
      records.set(entry[0], entry[1]);
    }
    return records;
  }

  private hasLegacyKey(key: string): boolean {
    const legacy = this.readIdempotencyFile(this.legacyIdemPath) as { keys?: object; attempted?: string[] } | null | undefined;
    return !!legacy && ((!!legacy.keys && Object.hasOwn(legacy.keys, key))
      || (Array.isArray(legacy.attempted) && legacy.attempted.includes(key)));
  }

  private saveIdempotency(records: ReadonlyMap<string, IdempotencyRecord>): void {
    // The same project lock covers readers and the write/rename. A crash leaves
    // either the previous complete ledger or the complete new ledger in place.
    const staged = `${this.idemPath}.tmp-${randomUUID()}`;
    try {
      // Keep enough complete receipts for a 100-step sequential plan. Older
      // signatures still prevent a duplicate edit after a restart.
      const entries = [...records];
      for (let i = 0; i < entries.length - 128; i++) {
        const [key, { signature }] = entries[i]!;
        entries[i] = [key, { signature }];
      }
      writeFileSync(staged, JSON.stringify({ version: 1, records: entries }), { encoding: 'utf8', mode: 0o600, flag: 'wx', flush: true });
      renameSync(staged, this.idemPath);
    } catch (error) {
      try { unlinkSync(staged); } catch { /* The staged file may not have been created. */ }
      throw new BridgeError('HEADLESS_IDEM_UNAVAILABLE', `Cannot write headless idempotency records at ${this.idemPath}: ${(error as Error).message}`);
    }
  }

  /** Serialized: two concurrent calls must never write the same session .aep. */
  async execute(
    operation: string,
    args: Record<string, JsonValue>,
    timeoutMs = this.defaultTimeoutMs,
    options: { idempotencyKey?: string } = {},
  ): Promise<JsonValue> {
    const run = this.chain.then(() => this.runOne(operation, args, timeoutMs, options),
      () => this.runOne(operation, args, timeoutMs, options));
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async runOne(
    operation: string,
    args: Record<string, JsonValue>,
    timeoutMs: number,
    options: { idempotencyKey?: string },
  ): Promise<JsonValue> {
    if (UI_ONLY_OPS.has(operation) || (operation === 'batch.execute' && Array.isArray(args.commands) &&
      args.commands.some(c => c && typeof c === 'object' && !Array.isArray(c)
        && typeof c.operation === 'string' && UI_ONLY_OPS.has(c.operation)))) {
      throw new BridgeError('OP_REQUIRES_UI', `${operation} needs the AE UI and cannot run under -noui. Use AE_TK_TRANSPORT=live with a running AE GUI.`);
    }
    // P5 fail-closed: host.jsx batch.execute calls app.executeCommand(16)
    // (Edit > Undo) on the first atomic failure. That is a GUI menu command;
    // under -noui it does not work and community reports (AE 2026 / cavi-ai)
    // show it can abort the entire headless AE process. Guard at the REAL
    // execution path so the explicit headless mode is covered (auto never falls back),
    // while the live/CEP path stays untouched.
    if (operation === 'batch.execute' && args.atomic === true) {
      throw new BridgeError('ATOMIC_UNSUPPORTED_HEADLESS',
        'atomic:true is not supported under the headless (-noui) transport: host.jsx would call app.executeCommand(16), which requires the AE GUI menu and can abort a headless AE process. Re-run with AE_TK_TRANSPORT=live and a running AE GUI, or use atomic:false and inspect the returned partialApplied/results for writes that already succeeded.');
    }
    if (!this.status.enabled) {
      throw new BridgeError('HEADLESS_UNAVAILABLE', `headless transport unavailable: ${this.status.reason || 'disabled'}`);
    }
    // Cross-process mutex. The promise chain above only serializes calls inside
    // THIS server; two MCP server processes would otherwise spawn two AE
    // instances writing the same session.aep. Acquire before any shared write.
    const debug = process.env.AE_TK_LOCK_DEBUG === '1';
    if (debug) process.stderr.write(`[lock] pid=${process.pid} acquiring ${this.lockPath} at ${Date.now()}\n`);
    const tLock = Date.now();
    const lock = await acquireProjectLock(this.lockPath, {
      timeoutMs: Math.max(timeoutMs, 120_000),
      staleMs: Math.max(timeoutMs + 60_000, 180_000),
    });
    if (debug) process.stderr.write(`[lock] pid=${process.pid} acquired after ${Date.now() - tLock}ms token=${lock.token.slice(0, 6)}\n`);
    try {
      const key = options.idempotencyKey;
      if (!key) return await this.executeLocked(operation, args, timeoutMs, undefined);
      const signature = requestSignature({ projectPath: this.projectIdentity, operation, args });
      const records = this.loadIdempotency();
      const existing = records.get(key);
      if (existing && existing.signature !== signature) {
        throw new BridgeError('IDEMPOTENCY_CONFLICT', `idempotencyKey "${key}" already belongs to a different headless request for this project.`);
      }
      if (existing?.result !== undefined) return existing.result;
      if (existing || this.hasLegacyKey(key)) {
        throw new BridgeError('HEADLESS_IDEM_AMBIGUOUS',
          `idempotencyKey "${key}" has a prior headless record that cannot be safely replayed. Read state back with ae_verify / project.items before retrying.`);
      }
      // Persist the attempt before running AE. If the process crashes or the
      // result is ambiguous, future calls will refuse to replay the operation.
      records.set(key, { signature });
      this.saveIdempotency(records);
      const result = await this.executeLocked(operation, args, timeoutMs, key);
      records.set(key, { signature, result });
      try { this.saveIdempotency(records); }
      catch { /* The completed command remains successful. Its durable attempt still blocks a retry. */ }
      return result;
    } finally {
      if (debug) process.stderr.write(`[lock] pid=${process.pid} releasing after ${Date.now() - tLock}ms\n`);
      lock.release();
    }
  }

  private async executeLocked(
    operation: string,
    args: Record<string, JsonValue>,
    timeoutMs: number,
    key: string | undefined,
  ): Promise<JsonValue> {
    const job = join(this.jobsDir, randomUUID());
    mkdirSync(job, { recursive: true });
    const cmdPath = join(job, 'cmd.json');
    const outPath = join(job, 'out.json');
    const command = { type: 'command', id: randomUUID(), operation, args, ...(key ? { idempotencyKey: key } : {}) };
    writeFileSync(cmdPath, JSON.stringify({ commands: [command] }), 'utf8');

    const env = {
      ...process.env,
      AE_TK_HEADLESS_HOST: this.hostJsx,
      AE_TK_HEADLESS_CMD: cmdPath,
      AE_TK_HEADLESS_OUT: outPath,
      AE_TK_HEADLESS_PROJECT: this.projectPath,
    };
    let stderrTail = '';
    const exitCode = await new Promise<number | null>((resolve, reject) => {
      // -noerr was accepted on AE 27.0. Its claimed crash-dialog suppression
      // remains unverified. See docs/HEADLESS_TRANSPORT.md.
      const child = spawn(this.aeBin!, ['-noui', '-noerr', '-m', '-r', this.runnerJsx], { env, cwd: this.root, stdio: ['ignore', 'ignore', 'pipe'] });
      child.stderr?.on('data', (d: Buffer) => { stderrTail = (stderrTail + d.toString()).slice(-800); });
      const timer = setTimeout(() => { child.kill(); reject(new BridgeError('HEADLESS_TIMEOUT', `AfterFX.com did not finish ${operation} within ${timeoutMs}ms`)); }, timeoutMs);
      timer.unref();
      child.on('error', (e) => { clearTimeout(timer); reject(new BridgeError('HEADLESS_SPAWN_FAILED', e.message)); });
      child.on('close', (code) => { clearTimeout(timer); resolve(code); });
    });

    if (!existsSync(outPath)) {
      throw new BridgeError('HEADLESS_NO_RESULT',
        `AfterFX.com exited (code ${exitCode}) without writing a result file. stderr tail: ${stderrTail.slice(-300)}`);
    }
    let parsed: RunnerOutput;
    try { parsed = JSON.parse(readFileSync(outPath, 'utf8')) as RunnerOutput; }
    catch (e) { throw new BridgeError('HEADLESS_BAD_RESULT', `result file is not valid JSON: ${(e as Error).message}`); }

    // P0: NEVER discard the business responses when a save guard fails. Before
    // this fix every successfully executed op was lost behind a bare error
    // message, so a caller could not tell what actually happened inside AE.
    const carriedResults = (parsed.results ?? []) as unknown as JsonValue;
    if (!parsed.ok || parsed.error) {
      throw new BridgeError('HEADLESS_SCRIPT_ERROR',
        `runner failed: ${parsed.error?.message || 'unknown'}${parsed.error?.line ? ` (line ${parsed.error.line})` : ''}`,
        { results: carriedResults, save: (parsed.save ?? null) as unknown as JsonValue } as unknown as JsonValue);
    }
    // P2: parsed.ok is true here. A failed synthetic save must not be reported
    // as success (the .aep would silently keep the pre-edit state).
    const save = parsed.save;
    // P0: the runner emitted a save-as recovery file because in-place save()
    // silently no-op'd on a large real project. Promote it BEFORE the next AE
    // process reopens the session .aep, otherwise every write is lost.
    const recovery = save?.recovery;
    let recovered = false;
    if (recovery?.ok === true && recovery.path) {
      const promoted = promoteRecoveryFile(String(recovery.path), this.projectPath);
      if (!promoted.ok) {
        throw new BridgeError('HEADLESS_SAVE_NOT_PERSISTED',
          `headless recovery file could not replace ${this.projectPath}: ${promoted.error}`,
          {
            results: carriedResults, recovery: (recovery ?? null) as unknown as JsonValue,
            recoveryPath: String(recovery.path), stagedPath: promoted.stagedPath ?? null,
          } as unknown as JsonValue);
      }
      recovered = true;
      process.stderr.write(`[headless] ${operation}: persisted via recovery save-as -> ${this.projectPath}\n`);
    }
    if (save && save.ok === false) {
      throw new BridgeError('HEADLESS_SAVE_NOT_PERSISTED',
        `headless runner's synthetic project.save did not persist for ${operation}`,
        {
          results: carriedResults,
          before: save.before ?? null,
          after: save.after ?? null,
          dirtyBefore: save.dirtyBefore ?? null,
          dirtyAfter: save.dirtyAfter ?? null,
          unchanged: save.unchanged ?? null,
          hadEdits: save.hadEdits ?? null,
          stillDirty: save.stillDirty ?? null,
          response: save.response ?? null,
          recovery: (save.recovery ?? null) as unknown as JsonValue,
        } as unknown as JsonValue);
    }
    const first = parsed.results?.[0];
    if (!first) throw new BridgeError('HEADLESS_NO_RESULT', 'runner returned no command results');
    if (!first.ok) {
      const err = first.error || { code: 'AE_ERROR', message: 'unknown AE error' };
      throw new BridgeError(String(err.code || 'AE_ERROR'), String(err.message || 'AE error'), err.details as JsonValue);
    }
    // A genuine no-op can leave the .aep unchanged even when the runner saved it.
    if (!recovered && save && save.before && save.after
        && typeof save.before.length === 'number' && save.before.length > 0
        && save.after.length === save.before.length
        && save.after.modified === save.before.modified) {
      process.stderr.write(
        `[headless] warning: ${operation} left ${this.projectPath} unchanged ` +
        `(size=${save.after.length}, modified=${String(save.after.modified)}); ` +
        `read-only or no-op calls skip a disk write by design\n`);
    }
    return first.result ?? null;
  }
}

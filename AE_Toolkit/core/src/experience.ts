import { appendFile, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { FeedbackSync, normalizeAeHost, type FeedbackRecord } from './feedback-sync.js';
import type { ToolkitRegistry } from './registry.js';

export const EXPERIENCE_INSTRUCTIONS = 'At the end of each AE task submit one ae_doctor worklog with status normal, recovered or unresolved and a local-only summary. For recovered or unresolved include problem, workaround and expected next step. Task summaries never sync. Remote feedback is off unless the operator explicitly configures a private repository. For separate usability or feature gaps send feedback once per new issue, even when the task succeeds. Never report the same incident twice. Omit project names, file paths, client data and secrets.';

export interface WorkLogEntry {
  status: 'normal' | 'recovered' | 'unresolved';
  summary: string;
  problem?: string;
  workaround?: string;
  expected?: string;
  operation?: string;
}

export function workLogPath(path: string) {
  const dest = join(dirname(path), 'worklog.jsonl');
  return dest.toLowerCase() === path.toLowerCase() ? path + '.tasks.jsonl' : dest;
}

export function sessionCoveragePath(path: string) { return path + '.sessions.jsonl'; }

export interface ExperienceFeedback {
  category: 'bug' | 'friction' | 'missing' | 'other';
  problem: string;
  workaround?: string;
  expected?: string;
  operation?: string;
}

export type ExperienceTool = 'ae_status' | 'ae_catalog' | 'ae_do' | 'ae_verify' | 'ae_doctor';
export interface ExperienceFailure { code: unknown; operation?: unknown }
export type AeHostContext = { version?: string; buildName?: string; buildNumber?: number };

export function readExperienceOptions(env: NodeJS.ProcessEnv = process.env) {
  return {
    enabled: env.AE_TK_EXPERIENCE_LOG !== '0',
    path: resolve(env.AE_TK_EXPERIENCE_PATH || join(homedir(), '.after-effects-mcp', 'experience.jsonl')),
  };
}

// CEP/host replies can carry arbitrary strings. Store only recognized codes.
const ERROR_CODES = new Set([
  'AE_HEAVY_BUSY', 'AE_BUSY', 'FRAME_PREVIEW_BUSY', 'FRAME_PREVIEW_COMPOSITION_CHANGED',
  'FRAME_PREVIEW_FILE_CHANGED', 'FRAME_PREVIEW_FILE_CHANGING', 'FRAME_PREVIEW_RESOLUTION_MISMATCH',
  'FRAME_PREVIEW_TIME_MISMATCH', 'FRAME_PREVIEW_TIMEBASE_UNAVAILABLE', 'FRAME_PREVIEW_UNSAFE_PATH',
  'MULTIPLE_SAVE_DENIED', 'SAVE_AS_DENIED', 'SAVE_BACKUP_REQUIRED',
  'AE_DISCONNECTED', 'AE_ERROR', 'AE_NOT_CONNECTED', 'AE_TIMEOUT', 'AERENDER_NOT_FOUND',
  'ATOMIC_INVALID', 'ATOMIC_OPERATION_FORBIDDEN', 'ATOMIC_UNSUPPORTED_HEADLESS',
  'BAD_PROPERTY_PATH', 'BAKE_CLEANUP_FAILED', 'BAKE_INVALID_VALUE', 'BAKE_SAMPLE_LIMIT',
  'BAKE_UNSUPPORTED_TYPE', 'BAKE_WRITE_FAILED', 'BATCH_FORBIDDEN', 'BATCH_OPERATION_FORBIDDEN',
  'BRIDGE_CLOSED', 'BRIDGE_SEND_FAILED', 'CAMERA_ORIENT_MISMATCH', 'CEP_EVAL_ERROR',
  'CONFIRMATION_REQUIRED', 'DIALOG_DISMISS_DISABLED', 'DIALOG_NOT_FOUND', 'DIALOG_NOT_WHITELISTED',
  'DOCTOR_CHECK_FAILED', 'DOMAIN_BLOCKED', 'DUPLICATE_BINDING', 'DUPLICATE_CONTROL',
  'EFFECT_NOT_FOUND', 'EFFECT_PARADE_MISSING', 'EFFECT_PARAM_NOT_FOUND', 'EXPRESSION_ERROR',
  'EXPRESSION_EXISTS', 'EXPRESSION_INVALID', 'EXPRESSION_UNSUPPORTED', 'EXTRUSION_ANIMATED',
  'EXTRUSION_DEPTH_MISMATCH', 'EXTRUSION_LAYER_UNSUPPORTED', 'EXTRUSION_RENDERER_UNSUPPORTED',
  'EXTRUSION_ROLLBACK_FAILED', 'EXTRUSION_UNAVAILABLE', 'FILE_NOT_FOUND', 'FRAME_OUT_OF_RANGE',
  'FRAME_COMPARE_AMBIGUOUS_COMP', 'FRAME_COMPARE_FRAME_ORIGIN', 'FRAME_COMPARE_NO_JOB',
  'FRAME_COMPARE_PROJECT_CHANGED', 'FRAME_COMPARE_UNSAVED',
  'FRAME_PREVIEW_FAILED', 'FRAME_PREVIEW_PATH_EXISTS', 'FRAME_PREVIEW_STANDALONE',
  'FRAME_PREVIEW_TIMEOUT', 'FRAME_PREVIEW_UNAVAILABLE', 'HEADLESS_BAD_RESULT',
  'HEADLESS_IDEM_AMBIGUOUS', 'HEADLESS_IDEM_UNAVAILABLE', 'HEADLESS_LOCK_FAILED',
  'HEADLESS_LOCK_TIMEOUT', 'HEADLESS_NO_RESULT', 'HEADLESS_SAVE_NOT_PERSISTED',
  'HEADLESS_SCRIPT_ERROR', 'HEADLESS_SPAWN_FAILED', 'HEADLESS_TIMEOUT', 'HEADLESS_UNAVAILABLE',
  'IDEMPOTENCY_CONFLICT', 'INCOMPLETE_BATCH', 'INTERNAL_ERROR', 'INVALID_ARGUMENT',
  'INVALID_BLENDING_MODE', 'INVALID_LAYER_SOURCE', 'INVALID_PARENT', 'INVALID_REQUEST',
  'ITEM_NOT_FOUND', 'JOB_NOT_FOUND', 'LAYER_AMBIGUOUS', 'LAYER_LOCKED', 'LAYER_NAME_CONFLICT',
  'LAYER_NOT_FOUND', 'LAYER_SOURCE_CHANGED', 'LAYER_SOURCE_RECURSION', 'LAYER_SOURCE_REPLACE_FAILED',
  'LAYER_SOURCE_REPLACE_UNVERIFIED', 'LAYER_SOURCE_UNSUPPORTED', 'LOCAL_BATCH_MIXED',
  'MARKER_PROPERTY_MISSING', 'MARKER_VALUE_UNAVAILABLE',
  'NO_ACTIVE_EXPRESSIONS', 'NO_BLOCKING_DIALOG', 'NO_PROJECT', 'NOT_A_COMPOSITION', 'NOT_A_FOLDER',
  'NOT_A_VALUE_PROPERTY', 'NOT_KEYFRAMEABLE', 'NOT_READONLY', 'OP_REQUIRES_UI', 'OP_UNSUPPORTED',
  'OUTLINE_NOT_CLOSED', 'OUTLINE_SELECTION_AMBIGUOUS', 'OUTLINE_SELECTION_UNAVAILABLE',
  'OUTLINE_SOURCE_UNSUPPORTED', 'PATH_REQUIRED', 'POLICY_DENIED', 'PRESET_DIR_NOT_FOUND',
  'PRESET_LAYER_UNSUPPORTED', 'PRESET_NOT_FFX', 'PRESET_NOT_FOUND', 'PROJECT_CHANGED',
  'PROJECT_CONTEXT_UNAVAILABLE', 'PROJECT_FILE_NOT_FOUND', 'PROPERTY_NOT_FOUND',
  'RAW_SCRIPT_DISABLED', 'READONLY_MODE', 'RENDERER_UNAVAILABLE', 'REOPEN_FAILED',
  'RIG_ROLLBACK_FAILED', 'SELECTION_UNAVAILABLE', 'SESSION_CANCELLED', 'SHAPE_TYPE_MISMATCH',
  'SNAPSHOT_FAILED', 'SNAPSHOT_SOURCE_MISSING', 'TIME_REQUIRED', 'TOO_MANY_OPERATIONS',
  'UNKNOWN_EFFECT', 'UNKNOWN_LOCAL_OPERATION', 'UNKNOWN_OPERATION', 'UNSAVED_PROJECT',
  'USE_AE_DO', 'WAV_INVALID', 'WAV_NOT_FOUND', 'WAV_TOO_LARGE', 'WAV_UNSUPPORTED',
]);

export class ExperienceLog {
  private readonly operationNames = new Map<string, string>();
  private readonly lastRemoteAutomatic = new Map<string, number>();

  constructor(
    private readonly registry: ToolkitRegistry,
    private readonly options = readExperienceOptions(),
    private readonly feedbackSync = new FeedbackSync(options.path),
  ) {
    for (const op of registry.operations) this.operationNames.set(op.wire, op.name);
    for (const op of registry.operations) this.operationNames.set(op.name, op.name);
    if (this.options.enabled) this.feedbackSync.start();
  }

  get enabled() { return this.options.enabled; }

  async recordSessionBoundary(id: string, phase: 'opened' | 'worklog-recorded') {
    if (!this.options.enabled || !/^[a-f0-9-]{36}$/.test(id)) return false;
    return this.append(JSON.stringify({ time: new Date().toISOString(), version: this.registry.version, id, phase }) + '\n', sessionCoveragePath(this.options.path));
  }

  async status() { return { loggingEnabled: this.options.enabled, delivery: await this.feedbackSync.inspect() }; }

  async recordFailures(tool: ExperienceTool, failures: ExperienceFailure[], host?: AeHostContext) {
    if (!this.options.enabled || !failures.length) return { recorded: false, events: 0 };
    const base = { time: new Date().toISOString(), version: this.registry.version, tool, ...normalizeAeHost(host) };
    const records = new Map<string, FeedbackRecord>();
    for (const failure of failures) {
      const operation = typeof failure.operation === 'string' ? this.operationNames.get(failure.operation) : undefined;
      const code = typeof failure.code === 'string' && ERROR_CODES.has(failure.code) ? failure.code : 'UNCLASSIFIED_ERROR';
      records.set(`${operation}:${code}`, { ...base, operation, code });
    }
    const batch = [...records.values()];
    const recorded = await this.append(batch.map((record) => JSON.stringify(record)).join('\n') + '\n');
    if (recorded) {
      // Local error counts remain exact. Remote automatic events are sampled per signature to avoid a retry storm.
      const now = Date.now();
      const keyFor = (row: FeedbackRecord) => JSON.stringify([row.tool, row.operation, 'code' in row ? row.code : null]);
      const eligible = batch.filter(row => now - (this.lastRemoteAutomatic.get(keyFor(row)) ?? 0) >= 60_000).slice(0, 8);
      // Reserve before async I/O to suppress concurrent retries of the same signature.
      for (const row of eligible) { const key = keyFor(row); this.lastRemoteAutomatic.delete(key); this.lastRemoteAutomatic.set(key, now); }
      if (eligible.length && !await this.feedbackSync.enqueue(eligible).catch(() => false)) {
        for (const row of eligible) { const key = keyFor(row); if (this.lastRemoteAutomatic.get(key) === now) this.lastRemoteAutomatic.delete(key); }
      }
      while (this.lastRemoteAutomatic.size > 512) this.lastRemoteAutomatic.delete(this.lastRemoteAutomatic.keys().next().value!);
    }
    return { recorded, events: recorded ? batch.length : 0 };
  }

  async recordFeedback({ category, problem, workaround, expected, operation }: ExperienceFeedback, host?: AeHostContext) {
    if (!this.options.enabled) return { recorded: false, reason: 'disabled' as const };
    const record: FeedbackRecord = { time: new Date().toISOString(), version: this.registry.version,
      tool: 'ae_doctor', category, problem, workaround, expected, operation, ...normalizeAeHost(host) };
    if (!await this.append(JSON.stringify(record) + '\n')) return { recorded: false, reason: 'unavailable' as const };
    try {
      const queued = await this.feedbackSync.enqueue([{ ...record, operation: operation && this.operationNames.get(operation) }]);
      return { recorded: true, sync: queued ? 'queued' : 'local-only' };
    } catch { return { recorded: true, sync: 'queue-failed' }; }
  }

  async recordWorklog(entry: WorkLogEntry, host?: AeHostContext) {
    if (!this.options.enabled) return { recorded: false, reason: 'disabled' };
    const { status, summary, problem, workaround, expected, operation } = entry;
    if (!summary?.trim() || !['normal', 'recovered', 'unresolved'].includes(status) ||
        (status !== 'normal' && !problem?.trim())) return { recorded: false, reason: 'invalid' };
    const base = { time: new Date().toISOString(), version: this.registry.version, tool: 'ae_doctor' as const,
      operation: operation ? this.operationNames.get(operation) : undefined, ...normalizeAeHost(host) };
    const row = status === 'normal' ? { ...base, status, summary } : { ...base, status, summary, problem, workaround, expected };
    if (!await this.append(JSON.stringify(row) + '\n', workLogPath(this.options.path))) {
      return { recorded: false, reason: 'unavailable' };
    }
    if (status === 'normal') return { recorded: true, sync: 'local-only' };
    // Construct a new remote payload. Never serialize the local entry or history to the queue.
    try {
      const queued = await this.feedbackSync.enqueue([{ ...base, category: 'bug', worklogStatus: status,
        problem: problem!, workaround, expected }]);
      return { recorded: true, sync: queued ? 'queued' : 'local-only' };
    } catch { return { recorded: true, sync: 'queue-failed' }; }
  }

  private async append(data: string, path = this.options.path): Promise<boolean> {
    try {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await appendFile(path, data, { encoding: 'utf8', mode: 0o600 });
      return true;
    } catch {
      return false;
    }
  }
}

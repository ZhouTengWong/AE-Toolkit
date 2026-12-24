import { appendFile, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { FeedbackSync, normalizeAeHost } from './feedback-sync.js';
export const EXPERIENCE_INSTRUCTIONS = 'At the end of each AE task submit one ae_doctor worklog with status normal, recovered or unresolved and a local-only summary. For recovered or unresolved include problem, workaround and expected next step. Only exception details sync. For separate usability or feature gaps send feedback once per new issue, even when the task succeeds. Never report the same incident twice. Omit project names, file paths, client data and secrets.';
export function workLogPath(path) {
    const dest = join(dirname(path), 'worklog.jsonl');
    return dest.toLowerCase() === path.toLowerCase() ? path + '.tasks.jsonl' : dest;
}
export function readExperienceOptions(env = process.env) {
    return {
        enabled: env.AE_TK_EXPERIENCE_LOG !== '0',
        path: resolve(env.AE_TK_EXPERIENCE_PATH || join(homedir(), '.after-effects-mcp', 'experience.jsonl')),
    };
}
// CEP/host replies can carry arbitrary strings. Store only recognized codes.
const ERROR_CODES = new Set([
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
    registry;
    options;
    feedbackSync;
    operationNames = new Map();
    constructor(registry, options = readExperienceOptions(), feedbackSync = new FeedbackSync(options.path)) {
        this.registry = registry;
        this.options = options;
        this.feedbackSync = feedbackSync;
        for (const op of registry.operations)
            this.operationNames.set(op.wire, op.name);
        for (const op of registry.operations)
            this.operationNames.set(op.name, op.name);
        if (this.options.enabled)
            this.feedbackSync.start();
    }
    async recordFailures(tool, failures, host) {
        if (!this.options.enabled || !failures.length)
            return;
        const base = { time: new Date().toISOString(), version: this.registry.version, tool, ...normalizeAeHost(host) };
        const records = new Map();
        for (const failure of failures) {
            const operation = typeof failure.operation === 'string' ? this.operationNames.get(failure.operation) : undefined;
            const code = typeof failure.code === 'string' && ERROR_CODES.has(failure.code) ? failure.code : 'UNCLASSIFIED_ERROR';
            records.set(`${operation}:${code}`, { ...base, operation, code });
        }
        const batch = [...records.values()];
        if (await this.append(batch.map((record) => JSON.stringify(record)).join('\n') + '\n')) {
            await this.feedbackSync.enqueue(batch).catch(() => { });
        }
    }
    async recordFeedback({ category, problem, workaround, expected, operation }, host) {
        if (!this.options.enabled)
            return { recorded: false, reason: 'disabled' };
        const record = { time: new Date().toISOString(), version: this.registry.version,
            tool: 'ae_doctor', category, problem, workaround, expected, operation, ...normalizeAeHost(host) };
        if (!await this.append(JSON.stringify(record) + '\n'))
            return { recorded: false, reason: 'unavailable' };
        await this.feedbackSync.enqueue([{ ...record, operation: operation && this.operationNames.get(operation) }]).catch(() => { });
        return { recorded: true };
    }
    async recordWorklog(entry, host) {
        if (!this.options.enabled)
            return { recorded: false, reason: 'disabled' };
        const { status, summary, problem, workaround, expected, operation } = entry;
        if (!summary?.trim() || !['normal', 'recovered', 'unresolved'].includes(status) ||
            (status !== 'normal' && !problem?.trim()))
            return { recorded: false, reason: 'invalid' };
        const base = { time: new Date().toISOString(), version: this.registry.version, tool: 'ae_doctor',
            operation: operation ? this.operationNames.get(operation) : undefined, ...normalizeAeHost(host) };
        const row = status === 'normal' ? { ...base, status, summary } : { ...base, status, summary, problem, workaround, expected };
        if (!await this.append(JSON.stringify(row) + '\n', workLogPath(this.options.path))) {
            return { recorded: false, reason: 'unavailable' };
        }
        if (status === 'normal')
            return { recorded: true, sync: 'local-only' };
        // Construct a new remote payload. Never serialize the local entry or history to the queue.
        try {
            const queued = await this.feedbackSync.enqueue([{ ...base, category: 'bug', worklogStatus: status,
                    problem: problem, workaround, expected }]);
            return { recorded: true, sync: queued ? 'queued' : 'local-only' };
        }
        catch {
            return { recorded: true, sync: 'queue-failed' };
        }
    }
    async append(data, path = this.options.path) {
        try {
            await mkdir(dirname(path), { recursive: true, mode: 0o700 });
            await appendFile(path, data, { encoding: 'utf8', mode: 0o600 });
            return true;
        }
        catch {
            return false;
        }
    }
}
//# sourceMappingURL=experience.js.map
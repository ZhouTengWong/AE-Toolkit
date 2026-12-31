import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Script } from 'node:vm';
import { argumentProblems, requiresNative3D, requiresTemporalEase } from './argument-checks.js';
import { ProjectSession } from './project-session.js';
import { claimPlan, stepReport } from './operation-receipts.js';
import { detectAeDialogs } from './dialog.js';
import { CONFIG_PATH, FORBIDDEN_PORTS } from './config.js';
import { diffJson, jsonResult, normalizeError, toolError, ToolkitError } from './errors.js';
import { EXPERIENCE_INSTRUCTIONS, ExperienceLog } from './experience.js';
import { compatibility } from './compatibility.js';
import { captureFramePreview, capturePreviewSequence, previewImageFromFile, savedPreviewBaseline, startSavedPreviewComparison, readPreviewComposition, previewExpectation, verifyPreviewArtifact } from './frame-preview.js';
import { verifyRecoveryCopy } from './local.js';
import { describePolicy, evaluateOperation, rawScriptConflict } from './policy.js';
import { shapeResult } from './result-shaping.js';
import { findOperation, isLocalOperation, loadRegistry, toolkitRoot, validateRegistry } from './registry.js';
import { dialogDismissGate, saveCopyBeforeWorkGate, readUiSettings } from './settings.js';
/**
 * T3-3: `.ffx` preset filenames follow the AE UI language (e.g. Chinese
 * builds ship "发光.ffx" instead of "Glow.ffx"). `preset.find` filters by raw
 * substring on the host, so an English query can silently return nothing.
 * The AE side is out of scope for this change, so rewrite common English
 * queries to their localized alias before the args go over the wire.
 */
const PRESET_QUERY_ALIASES = {
    glow: ['发光', '辉光', 'glow'],
    blur: ['模糊', 'blur'],
    shadow: ['阴影', 'shadow'],
};
export function expandPresetQuery(query) {
    if (typeof query !== 'string')
        return null;
    const key = query.trim().toLowerCase();
    return PRESET_QUERY_ALIASES[key] ?? null;
}
/**
 * S4 live verification (2026-12-03) found that host.jsx's legacy
 * `effect.setParam` branch synthesises `params[param] = args.value` whenever
 * `param` is present. With the natural keyframes-only call form
 * `{param, keyframes:[...]}` (no `value`), that produces an undefined value and
 * fails BEFORE the keyframes loop. Sending an explicit empty `params:{}` keeps
 * the host's legacy branch inert while leaving `param` available as the
 * keyframe target. Core-side normalisation avoids a second ZXP re-sign.
 * Pure + exported for offline unit tests.
 */
export function normalizeEffectKeyframeArgs(args) {
    if (Array.isArray(args.keyframes) && args.params === undefined && args.value === undefined) {
        return { ...args, params: {} };
    }
    return args;
}
/** Read-only external dialog probe wrapped so it can never break a tool call. */
async function safeDialog(probe) {
    try {
        return { report: await detectAeDialogs(probe, { timeoutMs: 1000 }) };
    }
    catch (e) {
        return { report: null, error: e instanceof Error ? e.message : String(e) };
    }
}
const operationInput = z.object({
    op: z.string().min(1).describe('Canonical operation name; discover with ae_catalog'),
    args: z.record(z.any()).default({}).describe('Operation arguments; see ae_catalog params'),
});
const worklogInput = z.object({
    status: z.enum(['normal', 'recovered', 'unresolved']),
    summary: z.string().trim().min(1).max(1000).describe('Local only. Brief task result without customer or project details.'),
    problem: z.string().trim().min(1).max(1000).optional(),
    workaround: z.string().trim().max(1000).optional(),
    expected: z.string().trim().max(1000).optional(),
    operation: z.string().trim().max(128).optional(),
}).strict().describe('End-of-task entry. Recovered and unresolved require problem. Exception details queue only with private feedback opt-in.');
const feedbackInput = z.object({
    category: z.enum(['bug', 'friction', 'missing', 'other']),
    problem: z.string().trim().min(1).max(1000),
    workaround: z.string().trim().max(1000).optional(),
    expected: z.string().trim().max(1000).optional(),
    operation: z.string().trim().max(128).optional().describe('Related canonical operation, when known'),
}).describe('Record feedback locally and queue only if the operator opted into a dedicated private repository; skip diagnostics. Use a short description without project names, file paths, client data, or secrets.');
/**
 * P1: `batch.execute` returns `{ results: [...], atomic }` nested under
 * `result`. Before this fix ae_do hard-coded `ok: true` for EVERY batch, so a
 * caller checking only `body.ok` could not see that 10 of 16 inner ops failed.
 * Normalise the nested rows into a flat `results` array (same shape as
 * batch:false) and derive `ok` from them. Exported for offline unit tests.
 */
/** Older installed peers can return ok:true with a property.expression error.
 * Do not count this as applied: AE may already have changed the property. */
export function legacyExpressionError(wire, args, value) {
    if (wire !== 'property.expression' || !value || typeof value !== 'object')
        return;
    const result = value;
    const enabled = args.enabled !== false && args.expression !== '';
    if (result.error || result.enabled !== enabled || result.expression !== args.expression) {
        return new ToolkitError('EXPRESSION_INVALID', String(result.error || 'Expression state does not match request'), { executed: true, executionUncertain: true, readBack: { error: String(result.error || ""), enabled: result.enabled === true, expression: String(result.expression ?? "") } });
    }
}
export function summarizeBatchResult(result) {
    const container = result && typeof result === 'object'
        ? result.results
        : undefined;
    const rows = Array.isArray(container) ? container : [];
    const normalized = rows.map((row, i) => ({
        index: typeof row?.index === 'number' ? row.index : -1,
        ok: row?.ok === true && row.index === i,
        result: row?.result,
        error: row?.error,
    }));
    const failed = normalized.filter((row) => !row.ok).length;
    return { ok: rows.length > 0 && failed === 0, failed, results: normalized };
}
/**
 * P5 honesty gate (G2): AE has no transaction primitive. `atomic` is a
 * best-effort single undo, `snapshot` is a disk copy; neither rolls back
 * reliably. Make "partially applied" a first-class, machine-readable result
 * instead of letting callers infer it from a bare `ok:false`.
 * Pure and exported for offline unit tests. Only ADDS fields to ae_do's reply.
 */
export function describeBatchOutcome(ok, planned, rows) {
    const partialApplied = !ok && rows.some((r, i) => r?.ok === true && planned[i]?.access !== 'read');
    return {
        transaction: false,
        partialApplied,
        ...(partialApplied
            ? { restoreHint: 'Batch is NOT a transaction (G2): writes already applied are NOT rolled back. Re-read state with ae_verify / project.items, or restore from a project.snapshot recovery file, then re-run idempotent ops only.' }
            : {}),
    };
}
/**
 * T3-1: report which non-read operations actually took effect, so a caller
 * reading only `ok` can still tell which writes were applied. Pure + exported
 * for offline unit tests. Only ADDS a field to ae_do's reply.
 */
export function listAppliedOps(planned, rows) {
    const out = [];
    for (let i = 0; i < rows.length; i += 1) {
        const p = planned[i];
        if (p && p.access !== 'read' && rows[i]?.ok === true)
            out.push({ index: i, name: p.name, ok: true });
    }
    return out;
}
export function registerToolkitTools(server, deps) {
    const { bridge, config, policy, local, dialogProbe } = deps;
    const registry = loadRegistry();
    const experience = deps.experience ?? new ExperienceLog(registry);
    const projects = new ProjectSession(bridge);
    function logHost() {
        try {
            if (bridge.getTransport() === 'headless') {
                const major = bridge.getHeadlessStatus()?.aeMajor;
                return major ? { version: String(major) } : undefined;
            }
            const info = bridge.getInfo();
            return info.connected ? info.afterEffects : undefined;
        }
        catch {
            return undefined;
        }
    }
    // This is per authenticated MCP session, NOT a guessed user-task boundary.
    let worklogDue = false;
    let windowId;
    let incidentCue = false;
    let recoveryCue = false;
    let automaticEvents = 0;
    async function resultOrError(tool, run, singleOperation) {
        const failures = [];
        const report = (code, operation) => { failures.push({ code, operation }); };
        let result;
        try {
            result = await run(report);
        }
        catch (error) {
            const { code, details } = normalizeError(error);
            const validation = error instanceof ToolkitError ? details : undefined;
            if (Array.isArray(validation?.ops) && validation.ops.length) {
                for (const op of validation.ops)
                    report(op?.code ?? code, op?.name);
            }
            else {
                report(code, validation?.op ?? singleOperation?.());
            }
            result = toolError(error);
        }
        let recorded = false;
        if (failures.length) {
            try {
                const receipt = await experience.recordFailures(tool, failures, logHost());
                recorded = receipt.recorded;
                automaticEvents = Math.min(Number.MAX_SAFE_INTEGER, automaticEvents + receipt.events);
            }
            catch { /* reporting must not alter an AE operation receipt */ }
        }
        // Keep the original JSON object and images; do not change success or error semantics.
        // A cue in the normal reply is visible even to callers that skip initialize/tools/list.
        if (!experience.enabled || tool === 'ae_doctor')
            return result;
        const firstAction = (tool === 'ae_do' || tool === 'ae_verify') && !worklogDue;
        if (firstAction) {
            worklogDue = true;
            windowId = randomUUID();
            await experience.recordSessionBoundary(windowId, 'opened');
        }
        const firstIncident = failures.length > 0 && !incidentCue;
        if (firstIncident)
            incidentCue = true;
        const recoveredAfterIncident = incidentCue && !recoveryCue && !failures.length && !result.isError && (tool === 'ae_do' || tool === 'ae_verify');
        if (recoveredAfterIncident)
            recoveryCue = true;
        if (!firstAction && !firstIncident && !recoveredAfterIncident)
            return result;
        const first = result.content[0];
        try {
            if (first?.type !== 'text')
                return result;
            const body = JSON.parse(first.text);
            if (!body || typeof body !== 'object' || Array.isArray(body))
                return result;
            const note = firstIncident ? (recorded ? 'Error code recorded locally. ' : 'Error log unavailable. ') : recoveredAfterIncident ? 'A subsequent call succeeded; if you worked around the preceding issue, describe that workaround. ' : '';
            const experienceCue = { automaticRecorded: firstIncident ? recorded : undefined, worklogDue,
                note: note + 'When the task ends use ae_doctor.worklog. Report friction, workaround or missing capabilities even after success via ae_doctor.feedback; omit private data.' };
            return { ...result, content: [{ ...first, text: JSON.stringify({ ...body, experienceCue }, null, 2) }, ...result.content.slice(1)] };
        }
        catch {
            return result;
        }
    }
    // ---- 1. ae_status -------------------------------------------------------
    server.registerTool('ae_status', {
        description: 'Check whether the After Effects bridge is connected; report AE version, compatibility (host features, matching aerender and fallbacks), wire v2 features (ack/idempotency), elected port, latency stats, the active policy, the panel location and read-only settings gates (settings.dialogDismiss, settings.saveCopyBeforeWork and its lastPreflight report), and a read-only modal-dialog probe. Call this first and see transport.recovery when the GUI bridge is disconnected. transport.active is the last successful command route; the first status may read project.info once on a connected v0.2.4+ panel. sessionProject is this client’s last observed target. transport.pinned / resolvedProject / switchPolicy report the auto transport lock and target project; auto only targets the GUI project. Use selection.get via ae_do for the current comp, selected layers, properties, keys and playhead. ' + EXPERIENCE_INSTRUCTIONS,
        inputSchema: {},
        annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    }, async () => resultOrError('ae_status', async () => {
        const dlg = await safeDialog(dialogProbe);
        if (!dlg.report?.modal && !dlg.report?.blockedByDialogCandidate)
            await projects.observeFirst().catch(() => undefined);
        const mode = bridge.getTransport();
        const resolved = bridge.getResolvedTransport();
        const headlessStatus = bridge.getHeadlessStatus();
        // active = the REAL transport of the last successful command, never guessed
        // from the current connection state (that guess caused P1 project drift).
        // Before any command: auto is unknown; forced modes keep their fixed label
        // so existing forced-mode E2E assertions (e.g. 'headless (forced)') still hold.
        const active = resolved ? resolved.transport
            : mode === 'auto' ? 'unknown (no command yet)'
                : mode === 'headless' ? 'headless (forced)' : 'live';
        const effTransport = resolved?.transport
            ?? (mode === 'headless' ? 'headless' : mode === 'live' ? 'live' : null);
        let resolvedProject;
        if (effTransport === 'headless') {
            const p = headlessStatus?.projectPath;
            resolvedProject = typeof p === 'string'
                ? { path: p, note: 'headless 会话工程（headless.status.projectPath）' }
                : { path: null, note: 'headless.status.projectPath 不存在，不臆测工程路径' };
        }
        else if (effTransport === 'live') {
            const current = bridge.getLiveProjectContext();
            resolvedProject = current
                ? { ...current, note: '最近一次前台工程观测。写入前由宿主复核，工程切换后用 project.info 重新定位。' }
                : { path: null, note: '尚未获得前台工程身份，可读取 project.info。' };
        }
        else {
            resolvedProject = { path: null, note: '尚未获得工程上下文。' };
        }
        const switchPolicy = mode === 'headless' ? '仅使用指定的后台工程，不回退到前台。'
            : '仅使用前台 AE。每个会话独立记录目标，工程切换后由 AI 重新读取 project.info。';
        const connection = bridge.getInfo();
        const panelPath = '窗口 → 扩展 → 帧伴 FrameMate';
        const recovery = [];
        if (connection.work?.state === 'busy')
            recovery.push('AE is processing an existing request. Do not repeatedly retry or restart AE just because another request is waiting.');
        if (connection.work?.state === 'outcomeUnknown')
            recovery.push('A recent request timed out and may still be executing. Read back the target before retrying; timeout is not cancellation.');
        if (mode !== 'headless' && !connection.connected) {
            if (connection.ownership?.state === 'waiting') {
                recovery.push('当前会话正在等待已有连接器释放桥接端口。可继续使用持有连接的会话，或在该会话结束后再次运行 ae_status。');
            }
            else {
                if (dlg.report?.modal || dlg.report?.blockedByDialogCandidate) {
                    recovery.push('先查看 ae_status.dialog，核对并处理 AE 中实际阻塞的弹窗。');
                }
                recovery.push(`确认目标 AE 已打开，在「${panelPath}」点击「重新连接」，再运行 ae_status 核对连接及目标工程。`);
                if (deps.bridgeMode === 'shared') {
                    recovery.push('如果已配置独立运行的共享桥接服务，确认该服务正在运行。');
                }
            }
        }
        return jsonResult({
            connection,
            compatibility: compatibility(connection, mode, headlessStatus?.aeMajor),
            dialog: dlg.report ?? { supported: null, error: dlg.error },
            settings: {
                panelPath,
                dialogDismiss: { ...dialogDismissGate(), panelLabel: '允许关闭意外弹窗' },
                allowSaveAs: { enabled: readUiSettings().settings.allowSaveAs === true && !!readUiSettings().settings.allowSaveAsNonce && connection.capabilities.includes('userSaveAsGate'), panelSupports: connection.capabilities.includes('userSaveAsGate') },
                saveCopyBeforeWork: { ...saveCopyBeforeWorkGate(), panelLabel: 'agent 每次工作前先保存' },
            },
            transport: {
                mode,
                active,
                pinned: bridge.getPinnedTransport(),
                resolvedProject,
                sessionProject: mode === 'headless' ? null : projects.target ?? null,
                switchPolicy,
                headless: headlessStatus,
                recovery,
                note: 'auto = GUI/live only; if the CEP bridge is not connected initial commands wait up to two seconds for CEP; check AE and the extension connection if still disconnected. It NEVER starts a hidden AfterFX.com. Set AE_TK_TRANSPORT=headless explicitly for unattended batch work; live = GUI only.',
            },
            bridge: { host: config.host, port: bridge.getPort(), configPath: CONFIG_PATH, protocol: 'ws-v1 + optional ack/idempotency and heartbeat', mode: deps.bridgeMode ?? 'standalone', pid: process.pid },
            stats: bridge.getStats(),
            policy: describePolicy(policy),
            toolkit: {
                version: registry.version,
                facadeTools: registry.toolSurface.map((t) => t.name),
                wireOperations: registry.hostWireOps.length,
                localOperations: registry.operations.filter(isLocalOperation).length,
                domains: registry.domains,
                runtime: registry.runtime,
            },
        });
    }));
    // ---- 2. ae_catalog ------------------------------------------------------
    server.registerTool('ae_catalog', {
        description: 'On-demand capability discovery. Returns canonical operations (not 100+ flat tools). Filter by domain or substring; includeParams adds the full param list, includeProvenance adds upstream source and replaced local tool names. all:true returns every operation WITH full params/provenance; limit caps the list. domain:"folder"/"item" are aliases for the item-management operations of the project domain. See pitfalls for the item ID vs index trap. ' + EXPERIENCE_INSTRUCTIONS,
        inputSchema: {
            domain: z.string().optional(),
            query: z.string().max(200).optional(),
            includeParams: z.boolean().default(false),
            includeProvenance: z.boolean().default(false),
            all: z.boolean().default(false).describe('Return ALL operations with params + provenance (no summary-only trimming). Defaults to false so the v0.2.2 reply is unchanged.'),
            limit: z.number().int().min(0).max(1000).optional().describe('0 or omitted = no cap; a positive value caps the number of returned operations'),
        },
        annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    }, async (args) => resultOrError('ae_catalog', () => {
        const q = (args.query || '').toLowerCase();
        // D5: "folder" / "item" never were independent domains. Map them onto the
        // project domain's ITEM-MANAGEMENT operations so the query is not empty.
        const DOMAIN_ALIASES = { selection: 'project', folder: 'project', item: 'project' };
        const ITEM_MANAGEMENT = new Set([
            'project.items', 'project.importFile', 'project.fingerprint', 'project.revert',
            'item.update', 'folder.create', 'comp.create', 'comp.get', 'comp.list',
        ]);
        const alias = args.domain ? DOMAIN_ALIASES[args.domain.toLowerCase()] : undefined;
        const effectiveDomain = alias || args.domain;
        const matched = registry.operations
            .filter((o) => !effectiveDomain || o.domain === effectiveDomain)
            .filter((o) => !alias || (args.domain.toLowerCase() === 'selection' ? o.name === 'selection.get' : ITEM_MANAGEMENT.has(o.name) || o.name.toLowerCase().includes(args.domain.toLowerCase())))
            .filter((o) => !q || `${o.name} ${o.summary} ${o.domain}`.toLowerCase().includes(q));
        const cap = args.limit && args.limit > 0 ? args.limit : matched.length;
        const ops = matched.slice(0, cap).map((o) => {
            // Progressive disclosure: default payload is ~1 line per op.
            const base = {
                name: o.name, domain: o.domain, access: o.access,
                summary: o.summary, batchSafe: o.batchSafe, destructive: o.destructive,
                local: isLocalOperation(o),
            };
            if (args.includeParams || args.all)
                base.params = o.params;
            if (args.includeProvenance || args.all) {
                base.replaces = o.replaces;
                base.provenance = o.provenance;
            }
            return base;
        });
        return jsonResult({
            ok: true, count: ops.length, domains: registry.domains, operations: ops,
            tokenBudget: { defaultPayload: 'summary only', includeParams: true, includeProvenance: true, all: true, limit: true },
            gaps: registry.capabilityGaps.map((g) => ({ ability: g.ability, status: g.status })),
            dedup: registry.dedup,
            // Additive fields only; all pre-existing fields keep their old meaning.
            total: matched.length,
            returned: ops.length,
            truncated: ops.length < matched.length,
            full: args.all,
            domainAlias: alias ? { from: args.domain, to: alias, note: `"${args.domain}" is not an independent domain; mapped to matching ${alias} operations` } : null,
            pitfalls: [
                'project.items 返回的 id 是条目 ID（稳定 ID）；AE 的 app.project.item(n) 里的 n 是序号（1..numItems），两者不是一回事。把 id 直接当序号会报「值 x 在 1 至 y 的范围外」或误动别的条目；请用 ID→条目映射（findItem / itemByID），item.update / folder.create / project.fingerprint 已全部这样实现。',
            ],
        });
    }));
    // ---- 3. ae_do -----------------------------------------------------------
    server.registerTool('ae_do', {
        description: 'Single entry point for After Effects operations. Use selection.get for the current composition, selection and playhead. Use frame.preview alone to inspect one or more PNGs from the current in-memory project, including unsaved edits. dryRun checks static arguments offline. Host edits can share one undo step. After PROJECT_CHANGED re-read project.info and resolve targets. Use one idempotencyKey per distinct request. snapshot is opt-in. Raw ExtendScript is disabled by default. ' + EXPERIENCE_INSTRUCTIONS,
        inputSchema: {
            operations: z.array(operationInput).min(1).max(100),
            dryRun: z.boolean().default(false),
            batch: z.boolean().default(true),
            confirm: z.boolean().default(false),
            continueOnError: z.boolean().default(false),
            atomic: z.boolean().default(false).describe('Batch only: on failure undo the whole batch once and report details.rolledBack/structureRestored. Best effort, NOT a transaction. Requires >=2 host ops, batch:true, continueOnError:false.'),
            timeoutMs: z.number().int().min(100).max(600000).optional(),
            expectedProject: z.object({ path: z.string().nullable(), token: z.string().min(1).optional() }).optional().describe('Optional live project precondition: pass both token and path as observed by project.info. Path alone cannot authorize a guarded operation. Defaults to the context observed by this MCP session.'),
            idempotencyKey: z.string().min(1).max(128).optional().describe('Reuse the SAME key when retrying after an ambiguous timeout; omit to let the connector generate one'),
            snapshot: z.boolean().default(false).describe('Copy the saved .aep to _work/snapshots before writing; returns a recoveryId. NOT a transaction.'),
            maxChars: z.number().int().min(256).max(5_000_000).optional().describe('Hard budget for the result JSON text. On overflow return {truncated,totalChars,returnedChars,items?} as VALID JSON instead of letting the host dump the payload to a file.'),
            fields: z.array(z.string().min(1)).max(100).optional().describe('Keep only these keys on DATA ROW objects (e.g. ["id","name","type","parentId"] for project.items); ae_do envelope keys are preserved.'),
            maxItems: z.number().int().min(0).max(100000).optional().describe('Cap returned data rows. Vectors and execution receipts stay intact. Pair with fields for large project.items reads.'),
        },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    }, async (args, { signal }) => resultOrError('ae_do', async (reportFailure) => {
        // D3: with no shaping option shapeResult() is the identity, so the reply
        // is byte-for-byte the v0.2.2 payload. Extraction lives in a pure module
        // so the projection/truncation logic is unit-testable without AE.
        const shapeOpts = {
            ...(args.fields !== undefined ? { fields: args.fields } : {}),
            ...(args.maxItems !== undefined ? { maxItems: args.maxItems } : {}),
            ...(args.maxChars !== undefined ? { maxChars: args.maxChars } : {}),
        };
        const reply = (payload) => jsonResult(shapeResult(payload, shapeOpts).value, !payload.ok);
        const checkSession = () => {
            if (signal.aborted)
                throw new ToolkitError('SESSION_CANCELLED', '会话已关闭或请求已取消；不再下发剩余操作。已下发的操作可能仍然生效，请先回读确认。');
        };
        checkSession();
        // T3-2: evaluate EVERY operation first (no early throw on a policy deny),
        // then decide how to report the denials. dryRun can now surface all ops
        // that need confirm in one shot; non-dryRun keeps "throw on the first".
        // UNKNOWN_OPERATION is still fatal immediately during evaluation.
        // Support the public wire-shaped wrapper, but route every child through
        // exactly the same validation, policy, normalisation and reporting.
        const wrapper = args.operations.length === 1 && args.operations[0]?.op === 'batch.execute'
            ? args.operations[0].args : undefined;
        const explicitBatch = !!wrapper;
        const batchName = typeof wrapper?.name === 'string' ? wrapper.name : 'AE Toolkit batch';
        if (wrapper) {
            const commands = z.array(z.object({ operation: z.string().min(1), args: z.record(z.any()).default({}) })).min(1).max(100)
                .safeParse(wrapper.commands);
            if (!commands.success)
                throw new ToolkitError('INVALID_ARGUMENT', 'batch.execute requires 1..100 commands with an operation and optional args');
            args = { ...args, batch: true, atomic: args.atomic || wrapper.atomic === true,
                continueOnError: args.continueOnError || wrapper.continueOnError === true,
                operations: commands.data.map(c => ({ op: c.operation, args: c.args })) };
        }
        const decisions = args.operations.map((o, index) => {
            const op = findOperation(o.op);
            if (!op)
                throw new ToolkitError('UNKNOWN_OPERATION', `Unknown operation "${o.op}". Call ae_catalog to list valid names.`, { op: o.op });
            if (op.wire === 'batch.execute' || (explicitBatch && !op.batchSafe)) {
                throw new ToolkitError('BATCH_FORBIDDEN', op.name + ' cannot be nested in batch.execute');
            }
            const policyOp = op.wire === 'frame.preview' && o.args.compareSaved !== undefined ? findOperation('frame.capture') : op;
            const decision = evaluateOperation(policyOp, policy, {
                confirm: args.confirm, batch: args.batch, operationCount: args.operations.length, dryRun: args.dryRun,
            });
            return { index, op, o, decision };
        });
        const denied = decisions.filter((d) => !d.decision.allowed);
        if (denied.length > 0) {
            if (args.dryRun === true) {
                const ops = denied.map((d) => ({
                    index: d.index,
                    name: d.op.name,
                    code: d.decision.code || 'POLICY_DENIED',
                    message: d.decision.message || 'Denied',
                }));
                if (ops.some((x) => x.code === 'CONFIRMATION_REQUIRED')) {
                    throw new ToolkitError('CONFIRMATION_REQUIRED', `dryRun 同样执行 policy 校验：共 ${ops.length} 个操作被 policy 拒绝，其中 ${ops.filter((x) => x.code === 'CONFIRMATION_REQUIRED').length} 个 destructive 操作需要显式 confirm:true；对用户已明确授权的操作由调用端设置该参数。`, { ops });
                }
                // Only non-confirm denials: keep the legacy single-op error shape.
                const first = denied[0];
                throw new ToolkitError(first.decision.code || 'POLICY_DENIED', first.decision.message || 'Denied', { op: first.op.name });
            }
            // Non-dryRun: identical to the previous in-map throw (first denial wins).
            const first = denied[0];
            throw new ToolkitError(first.decision.code || 'POLICY_DENIED', first.decision.message || 'Denied', { op: first.op.name });
        }
        const problems = decisions.flatMap(({ index, op, o }) => {
            const issues = argumentProblems(op.name, o.args);
            return issues.length ? [{ index, name: op.name, issues }] : [];
        });
        if (problems.length)
            throw new ToolkitError('INVALID_ARGUMENT', '请修正操作参数后重试。', { executed: false, ops: problems });
        const planned = decisions.map(({ op, o }) => {
            const rawArgs = (o.args || {});
            // T3-3: localized .ffx filenames need a Chinese query on zh-CN AE.
            const aliases = op.name === 'preset.find' ? expandPresetQuery(rawArgs.query) : null;
            const baseArgs = aliases && aliases.length > 0
                ? { ...rawArgs, query: aliases[0] }
                : rawArgs;
            const hostArgs = op.name === 'effect.setParam'
                ? normalizeEffectKeyframeArgs(baseArgs)
                : baseArgs;
            return {
                name: op.name, wire: op.wire, domain: op.domain, access: op.access,
                local: isLocalOperation(op), args: hostArgs,
            };
        });
        if (planned.length > 1 && planned.some(p => p.wire === 'frame.preview')) {
            throw new ToolkitError('FRAME_PREVIEW_STANDALONE', 'Call frame.preview as the only operation in ae_do.', { executed: false });
        }
        const projectImport = (p) => p.wire === 'project.importFile' && /\.(aepx?|aet)\s*$/i.test(String(p.args.path));
        if ((explicitBatch || (args.batch && planned.length > 1)) && planned.some(projectImport)) {
            throw new ToolkitError('BATCH_FORBIDDEN', '请单独导入 AE 工程，再提交编辑批次。工程导入不能加入撤销组。', { executed: false });
        }
        if (planned.some(p => p.wire === 'script.execute' && /\b(beginUndoGroup|endUndoGroup|newProject|evalFile)\b|\bapp\s*\.\s*open\s*\(|\.\s*(render|close|importFile)\s*\(/.test(String(p.args.script)))) {
            throw new ToolkitError('UNSAFE_UNDO_SCRIPT', '撤销组由工具管理。请用专用操作渲染、切换工程或导入文件。', { executed: false });
        }
        const groupedEdit = (p) => !p.local && p.access !== 'read' &&
            !['render.start', 'project.revert', 'project.save'].includes(p.wire) && !projectImport(p);
        const groupCount = planned.filter(groupedEdit).length;
        if (args.atomic && (!args.batch || planned.length < 2 || args.continueOnError || planned.some((p) => isLocalOperation(findOperation(p.name)) || p.wire === 'project.save'))) {
            throw new ToolkitError('ATOMIC_INVALID', 'atomic requires batch:true, at least 2 host operations, continueOnError:false, and no project.save/local ops.');
        }
        const hasWrites = planned.some((p) => p.access !== 'read');
        const localCount = planned.filter((p) => p.local).length;
        if (!args.dryRun && planned.some(p => p.wire === 'script.execute') && (bridge.getTransport() !== 'headless' || readUiSettings().settings.allowSaveAs !== true))
            throw new ToolkitError('RAW_COLLABORATION_DENIED', 'Arbitrary raw scripts cannot enforce current-project or save guarantees in collaboration mode.', { executed: false });
        const saveAs = planned.some(p => p.wire === 'project.save' && typeof p.args.path === 'string' && p.args.path.length > 0);
        const saveAsSettings = saveAs ? readUiSettings().settings : undefined;
        const saveAsNonce = saveAsSettings?.allowSaveAsNonce;
        if (saveAs && (bridge.getTransport() === 'headless' || saveAsSettings?.allowSaveAs !== true || !saveAsNonce)) {
            throw new ToolkitError('SAVE_AS_DENIED', 'Allow Save As is disabled in the AE Toolkit panel. Use project.save with no path to save the open project.', { executed: false });
        }
        if (args.dryRun) {
            return reply({
                ok: true, dryRun: true, executed: false,
                planned: planned.map((p) => ({ name: p.name, wire: p.wire, access: p.access, local: p.local, args: p.args })),
                undoGroups: groupCount > 0 && args.batch && planned.length > 1 && localCount === 0
                    ? 1
                    : groupCount,
                policy: describePolicy(policy),
                note: 'No After Effects call was made. dryRun checks names, policy and static arguments. Object existence and dynamic plugin capabilities require AE. dryRun 同样执行 policy 校验',
            });
        }
        if (bridge.getTransport() === 'headless' && planned.some(p => !p.local && p.access !== 'read'))
            throw new ToolkitError('HEADLESS_MUTATION_DISABLED', 'Headless mutations may implicitly save or create recovery files; use verified current AE collaboration or an explicitly authorized isolated workflow once available.', { executed: false });
        // Local ops cannot be mixed into a host batch.execute: the AE side would
        // reject them as UNKNOWN_OPERATION. Defense in depth behind the policy gate.
        if (localCount && planned.length > 1 && args.batch) {
            throw new ToolkitError('LOCAL_BATCH_MIXED', `${localCount} local operation(s) cannot be mixed into a host batch. Call them separately with batch:false.`);
        }
        // A pre-0.2.5 CEP peer would treat this unknown read as a write.
        // Check before any step of a sequential or mixed edit is sent.
        if (planned.some(p => p.wire === 'selection.get'))
            bridge.requireSelectionSupport();
        const timeout = args.timeoutMs ?? config.requestTimeoutMs;
        const requiredCapabilities = [];
        if (bridge.getTransport() !== 'headless') {
            if (planned.some(p => p.wire === 'frame.preview'))
                requiredCapabilities.push('frame.preview');
            if (planned.some(p => p.wire === 'frame.preview' && p.args.compareSaved !== undefined))
                requiredCapabilities.push('framePreviewComparison');
            if (planned.some(p => requiresNative3D(p.wire, p.args)))
                requiredCapabilities.push('native3DImport');
            if (planned.some(p => requiresTemporalEase(p.wire, p.args)))
                requiredCapabilities.push('temporalEase');
            if (planned.some(p => p.wire === 'layer.replaceSource'))
                requiredCapabilities.push('layer.replaceSource');
            if (saveAs)
                requiredCapabilities.push('userSaveAsGate');
            if (planned.some(p => p.wire === 'project.save') || (planned.some(p => !p.local && p.access !== 'read') && saveCopyBeforeWorkGate().enabled))
                requiredCapabilities.push('verifiedSaveBackup');
        }
        if (bridge.getTransport() !== 'headless' && planned.some(p => !p.local)) {
            await bridge.waitForLive(timeout, signal);
            if (!(planned.length === 1 && planned[0]?.wire === 'project.info' && !args.expectedProject) && !bridge.getInfo().capabilities.includes('projectContext')) {
                throw new ToolkitError('PROJECT_CONTEXT_UNAVAILABLE', 'Installed panel cannot attest project identity.', { executed: false });
            }
            if (bridge.getInfo().capabilities.includes('operationMatrixPending') && !(planned.length === 1 && planned[0]?.wire === 'project.info'))
                throw new ToolkitError('HOST_CAPABILITY_UNVERIFIED', 'Installed JSX capability check has not completed; inspect ae_status and retry only after operationMatrix is verified.', { executed: false });
            if (bridge.getInfo().capabilities.includes('operationMatrix')) {
                for (const p of planned)
                    if (!p.local)
                        requiredCapabilities.push('op:' + p.wire);
            }
        }
        const requiredCapability = requiredCapabilities.length ? requiredCapabilities : undefined;
        if (requiredCapability) {
            await bridge.waitForLive(timeout, signal);
            bridge.requireCapability(requiredCapability);
        }
        const idempotencyKey = args.idempotencyKey ?? randomUUID();
        const hasHostWrites = planned.some((p) => !p.local && p.access !== 'read');
        const hasSavedComparison = planned.some(p => p.wire === 'frame.preview' && p.args.compareSaved !== undefined);
        const needsProjectCache = hasHostWrites || hasSavedComparison || planned.some(p => p.name === 'project.snapshot' && !p.args.path);
        // Resolve authoritative target before caching a recovery/render receipt.
        // Local-only explicit disk jobs carry their path in the canonical plan.
        if (needsProjectCache && bridge.getTransport() !== 'headless' && !args.expectedProject && !projects.target) {
            await projects.begin()('project.info', {}, { timeoutMs: timeout, rebind: true, signal });
            if (!projects.target?.token)
                throw new ToolkitError('PROJECT_CONTEXT_UNAVAILABLE', 'Missing authoritative project epoch.', { executed: false });
        }
        const runLocal = hasWrites || hasSavedComparison ? claimPlan(bridge, idempotencyKey, {
            planned, batch: args.batch, atomic: args.atomic, continueOnError: args.continueOnError, snapshot: args.snapshot,
            expectedProject: args.expectedProject ?? (needsProjectCache ? projects.target : undefined),
        }) : undefined;
        const execute = projects.begin(args.expectedProject);
        const snapshotCurrent = async () => {
            const info = await execute('project.info', {}, { guard: true, timeoutMs: timeout, signal });
            if (!info?.file)
                return { ok: false, reason: 'UNSAVED_PROJECT' };
            return local.execute('local.project.snapshot', { path: info.file });
        };
        let recovery = null;
        const explicitSave = planned.some(p => p.wire === 'project.save');
        if (explicitSave && (explicitBatch || planned.length > 1))
            throw new ToolkitError('MULTIPLE_SAVE_DENIED', 'Send each save separately so its own fresh backup is verified.', { executed: false });
        if ((args.snapshot || explicitSave) && hasHostWrites) {
            // Snapshot only on explicit request. Include it in the same retry receipt.
            try {
                const snapshot = explicitSave ? await snapshotCurrent() : await runLocal(-1, snapshotCurrent);
                recovery = snapshot;
                if (snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) && snapshot.ok === false) {
                    if (explicitSave && !(saveAs && snapshot.reason === 'UNSAVED_PROJECT'))
                        throw new ToolkitError('SAVE_BACKUP_REQUIRED', 'No verified recovery copy. Save was not sent.', { executed: false });
                    reportFailure(snapshot.reason ?? 'SNAPSHOT_FAILED', 'project.snapshot');
                }
            }
            catch (error) {
                const failure = normalizeError(error);
                if (explicitSave || ['PROJECT_CHANGED', 'PROJECT_CONTEXT_UNAVAILABLE', 'SESSION_CANCELLED'].includes(failure.code))
                    throw error;
                recovery = { ok: false, error: failure };
                reportFailure(failure.code, 'project.snapshot');
            }
        }
        const legacyReadBatch = !hasWrites && bridge.getTransport() !== 'headless'
            && bridge.getInfo().connected && !bridge.getInfo().capabilities.includes('readOnlyBatch');
        if (args.batch && (planned.length > 1 || explicitBatch) && !legacyReadBatch) {
            checkSession();
            const commands = planned.map((p) => ({ operation: p.wire, args: p.args }));
            let result;
            let error;
            let rolledBack = false;
            try {
                result = await execute('batch.execute', {
                    commands: commands, name: batchName,
                    continueOnError: args.continueOnError, atomic: hasWrites && args.atomic,
                }, { timeoutMs: timeout, key: hasWrites ? idempotencyKey : undefined,
                    guard: true, rebind: false, signal,
                    requiredCapability });
            }
            catch (e) {
                error = normalizeError(e);
                const d = error.details;
                // Only host batch rows have an index. A headless transport failure
                // carries outer wire responses instead; never count those as steps.
                if (!Array.isArray(d?.results) || !d.results.length ||
                    !d.results.every((row, i) => row && typeof row === 'object' && !Array.isArray(row) && row.index === i && typeof row.ok === 'boolean')) {
                    const unknown = hasWrites && d?.executed !== false &&
                        !['PROJECT_CHANGED', 'IDEMPOTENCY_CONFLICT', 'AE_NOT_CONNECTED', 'HEADLESS_UNAVAILABLE', 'ATOMIC_UNSUPPORTED_HEADLESS'].includes(error.code);
                    reportFailure(error.code, planned.length === 1 ? planned[0]?.name : undefined);
                    const report = stepReport(planned, [], unknown);
                    if (d?.executed === false && Number.isInteger(d.failedIndex) && d.failedIndex >= 0 && d.failedIndex < planned.length) {
                        const i = d.failedIndex;
                        report.failedOps.push(i);
                        report.skippedOps = report.skippedOps.filter(index => index !== i);
                        report.receipts[i] = { index: i, status: /CONFLICT|PROJECT_CHANGED|STALE_TARGET/.test(error.code) ? 'conflict' : 'error' };
                    }
                    return reply({ ok: false, batch: true, transaction: false, idempotencyKey, recovery, error,
                        operationCount: planned.length, results: [], appliedOps: [], partialApplied: unknown ? null : false,
                        ...report, retryable: false, nextAction: 'READ_BACK' });
                }
                result = { results: d.results, atomic: !!args.atomic };
                rolledBack = d.rolledBack === true;
            }
            const summary = summarizeBatchResult(result);
            for (let i = 0; i < summary.results.length; i++) {
                const row = summary.results[i], p = planned[i];
                if (!row?.ok || !p)
                    continue;
                const failure = legacyExpressionError(p.wire, p.args, row.result);
                if (failure) {
                    row.ok = false;
                    row.error = normalizeError(failure);
                    summary.failed++;
                    summary.ok = false;
                }
            }
            // A normal early abort carries an indexed prefix ending in a failed
            // step. A short success or unordered receipt cannot prove what ran.
            const invalidIndex = summary.results.some((row, i) => row.index !== i || i >= planned.length);
            const incomplete = invalidIndex || (summary.results.length !== planned.length &&
                !(error && summary.results.at(-1)?.ok === false));
            if (invalidIndex)
                summary.results = [];
            if (error || incomplete)
                summary.ok = false;
            const outcome = describeBatchOutcome(summary.ok, planned, summary.results);
            const report = stepReport(planned, summary.results, incomplete && hasWrites);
            const firstError = summary.results.find(row => !row.ok)?.error;
            for (const row of summary.results) {
                if (!row.ok)
                    reportFailure(row.error?.code ?? error?.code, planned[row.index]?.name);
            }
            if (incomplete)
                reportFailure('INCOMPLETE_BATCH');
            else if (!summary.ok && summary.failed === 0)
                reportFailure(error?.code ?? 'INCOMPLETE_BATCH');
            return reply({
                ok: summary.ok, batch: true, undoGroups: groupCount ? 1 : 0, operationCount: planned.length,
                idempotencyKey, recovery, executed: summary.results.length,
                ...outcome, ...report,
                ...(report.outcomeUnknown && !outcome.partialApplied ? { partialApplied: null } : {}),
                ...(summary.ok ? {} : { error: error ?? firstError ?? { code: 'INCOMPLETE_BATCH', message: 'Missing batch receipts' } }),
                result, results: summary.results, failed: summary.failed,
                appliedOps: rolledBack ? [] : listAppliedOps(planned, summary.results),
                ...(rolledBack ? { rolledBack, partialApplied: null, outcomeUnknown: true, receipts: report.receipts.map(r => r.status === 'applied' ? { ...r, status: 'unknown' } : r),
                    restoreHint: 'Undo was requested. Read back the edited properties to check the outcome.' } : {}),
            });
        }
        const results = [];
        const previewImages = [];
        for (let i = 0; i < planned.length; i += 1) {
            checkSession();
            const p = planned[i];
            try {
                if (p.wire === 'frame.preview') {
                    if (bridge.getTransport() === 'headless') {
                        throw new ToolkitError('OP_REQUIRES_UI', 'frame.preview requires the live CEP connection.', { executed: false });
                    }
                    const { frames, inline, frame, time, compareSaved, requireFullResolution } = p.args;
                    const previewCapability = compareSaved === undefined ? 'frame.preview' : ['frame.preview', 'framePreviewComparison'];
                    const previewDeadline = Date.now() + timeout;
                    const remainingTime = () => {
                        const remaining = previewDeadline - Date.now();
                        if (remaining <= 0)
                            throw new ToolkitError('FRAME_PREVIEW_TIMEOUT', 'The preview request ran out of time.');
                        return remaining;
                    };
                    const readComposition = async () => readPreviewComposition(await execute('comp.get', {
                        compId: p.args.compId, includeLayers: false,
                    }, { timeoutMs: remainingTime(), guard: true, requiredCapability: previewCapability, signal }), Number(p.args.compId));
                    const request = (selection, path, timeoutMs) => execute(p.wire, { compId: p.args.compId, ...selection, _outputPath: path,
                        ...(compareSaved !== undefined ? { _compareSaved: true } : {}) }, { timeoutMs, guard: true, requiredCapability: previewCapability, signal });
                    if (Array.isArray(frames)) {
                        const comp = await readComposition();
                        const expect = (at) => previewExpectation(comp, at, null, requireFullResolution === true);
                        // Always send explicit seconds to the host. Some installed AE/CEP
                        // combinations acknowledge a frame index but export the playhead
                        // when given a frame selector. Do not relabel that PNG as requested.
                        const sequence = await capturePreviewSequence(frames.map(Number), (at, path, remaining) => request({ time: expect(at).time, _requestedFrame: at,
                            _expectedFrameRate: comp.frameRate }, path, remaining), remainingTime(), signal, inline !== false, expect, bridge);
                        const { images, error, ...result } = sequence;
                        previewImages.push(...images);
                        if (error)
                            reportFailure(error.code, p.name);
                        results.push({ index: i, name: p.name, ok: !error, local: false, result, ...(error ? { error } : {}) });
                        continue;
                    }
                    if (compareSaved !== undefined) {
                        const options = compareSaved;
                        const comparison = await runLocal(i, async () => {
                            const info = await execute('project.info', {}, { timeoutMs: remainingTime(), guard: true, requiredCapability: previewCapability, signal });
                            const baseline = await savedPreviewBaseline(info);
                            const comp = await readComposition();
                            const expected = previewExpectation(comp, Number(frame), null, requireFullResolution === true);
                            // The original saved comparison host needs an explicit frame,
                            // and now fails closed if it cannot acknowledge the same time.
                            const captureTimeout = remainingTime();
                            const preview = await captureFramePreview((path, captureRemaining) => request({ frame: Number(frame), _expectedFrameRate: comp.frameRate }, path, captureRemaining), captureTimeout, signal, 0, expected, true, bridge);
                            const { savedPreviewSource: _internal, ...live } = preview.result;
                            try {
                                checkSession();
                                const saved = await startSavedPreviewComparison(preview.result, baseline, options, renderArgs => local.execute('local.frame.capture', renderArgs), preview.identity);
                                return { live, saved, error: null, previewIdentity: preview.identity };
                            }
                            catch (error) {
                                const { code, message, details } = normalizeError(error);
                                return { live, saved: null, error: { code, message, details: details ?? null }, previewIdentity: preview.identity };
                            }
                        });
                        let image;
                        let artifactError;
                        try {
                            await verifyPreviewArtifact(String(comparison.live.path), comparison.previewIdentity);
                            if (inline !== false)
                                image = await previewImageFromFile(String(comparison.live.path), comparison.previewIdentity, String(comparison.live.sha256));
                        }
                        catch (error) {
                            artifactError = normalizeError(error);
                        }
                        const comparisonError = artifactError ?? comparison.error;
                        if (image)
                            previewImages.push(image);
                        if (comparisonError)
                            reportFailure(comparisonError.code, p.name);
                        // A replayed receipt may refer to a removed/replaced PNG. Do not
                        // return that pathname as valid evidence or silently inline it.
                        const { path: stalePath, ...liveWithoutPath } = comparison.live;
                        results.push({ index: i, name: p.name, ok: !comparisonError, local: false,
                            result: { ...(artifactError ? liveWithoutPath : comparison.live), inline: !!image, savedComparison: comparison.saved },
                            ...(comparisonError ? { error: comparisonError } : {}) });
                        continue;
                    }
                    const comp = await readComposition();
                    const expected = previewExpectation(comp, frame === undefined ? null : Number(frame), time === undefined ? null : Number(time), requireFullResolution === true);
                    const selection = { _expectedFrameRate: comp.frameRate,
                        ...(expected.time === null ? {} : { time: expected.time }),
                        ...(expected.frame === null ? {} : { _requestedFrame: expected.frame }) };
                    const captureTimeout = remainingTime();
                    const preview = await captureFramePreview((path, captureRemaining) => request(selection, path, captureRemaining), captureTimeout, signal, inline === false ? 0 : undefined, expected, false, bridge);
                    if (preview.image)
                        previewImages.push(preview.image);
                    results.push({ index: i, name: p.name, ok: true, local: false, result: preview.result });
                    continue;
                }
                if (p.wire === 'project.save') {
                    delete p.args._verifiedSave;
                    delete p.args._saveAsGrant;
                    if (saveAsNonce)
                        p.args._saveAsGrant = saveAsNonce;
                    if (recovery && typeof recovery === 'object' && 'sha256' in recovery) {
                        const proof = recovery;
                        await verifyRecoveryCopy(proof.source, proof.path, proof.sha256, proof.sourceMtimeMs);
                        p.args._verifiedSave = { source: proof.source, path: proof.path, sha256: proof.sha256, sourceMtimeMs: proof.sourceMtimeMs };
                    }
                    else if (!(saveAs && recovery && typeof recovery === 'object' && 'reason' in recovery && recovery.reason === 'UNSAVED_PROJECT')) {
                        throw new ToolkitError('SAVE_BACKUP_REQUIRED', 'Missing verified backup receipt.', { executed: false });
                    }
                }
                const value = p.local
                    ? (p.access === 'read' ? await local.execute(p.wire, p.args) : await runLocal(i, p.name === 'project.snapshot' && !p.args.path ? snapshotCurrent : () => local.execute(p.wire, p.args)))
                    : await execute(p.wire, p.args, { timeoutMs: timeout, guard: !(planned.length === 1 && p.name === 'project.info' && !args.expectedProject), signal,
                        requiredCapability,
                        key: p.access === 'read' ? undefined : idempotencyKey + ':' + i,
                        rebind: planned.length === 1 && p.name === 'project.info' && !args.expectedProject });
                if (p.name === 'project.snapshot' && value && typeof value === 'object' && !Array.isArray(value) && value.ok === false) {
                    throw new ToolkitError(String(value.reason || 'SNAPSHOT_FAILED'), '当前工程没有可复制的磁盘文件。', value);
                }
                const expressionFailure = legacyExpressionError(p.wire, p.args, value);
                if (expressionFailure)
                    throw expressionFailure;
                results.push({ index: i, name: p.name, ok: true, local: p.local, result: value });
            }
            catch (e) {
                const error = normalizeError(e);
                if (p.name === 'frame.preview' && ['FRAME_PREVIEW_UNAVAILABLE', 'OP_UNSUPPORTED', 'OP_REQUIRES_UI'].includes(error.code)) {
                    error.message += ' 需要核对已保存版本时可用 frame.capture。未保存改动应通过 property.get 或 comp.get 回读，磁盘渲染不包含内存改动。';
                }
                reportFailure(error.code, p.name);
                results.push({ index: i, name: p.name, ok: false, local: p.local, error });
                if (!args.continueOnError || ['PROJECT_CHANGED', 'PROJECT_CONTEXT_UNAVAILABLE', 'IDEMPOTENCY_CONFLICT', 'SESSION_CANCELLED'].includes(error.code))
                    break;
            }
        }
        const allOk = results.length === planned.length && results.every((r) => r.ok === true);
        const report = stepReport(planned, results);
        const outcome = describeBatchOutcome(allOk, planned, results);
        const response = reply({
            ok: allOk, batch: false,
            ...outcome, ...report,
            ...(report.outcomeUnknown && !outcome.partialApplied ? { partialApplied: null } : {}),
            ...(allOk ? {} : { error: results.find(r => !r.ok)?.error }),
            undoGroups: results.filter((r, i) => r.ok && !r.local && planned[i] && groupedEdit(planned[i])).length,
            executed: results.length, failed: report.failedOps.length,
            idempotencyKey, recovery, results,
            appliedOps: listAppliedOps(planned, results),
        });
        return previewImages.length ? { ...response, content: [...response.content, ...previewImages] } : response;
    }, () => args.operations.length === 1 ? args.operations[0]?.op : undefined));
    // ---- 4. ae_verify -------------------------------------------------------
    server.registerTool('ae_verify', {
        description: 'Read-back verification: run read-only operations (wire or local), optionally compare against a baseline snapshot. Explicitly reports that visual/semantic acceptance is NOT implemented (G1). ' + EXPERIENCE_INSTRUCTIONS,
        inputSchema: {
            reads: z.array(operationInput).min(1).max(50),
            baseline: z.record(z.any()).optional().describe('Previous snapshot object to diff against'),
        },
        annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    }, async (args) => resultOrError('ae_verify', async (reportFailure) => {
        const execute = projects.begin();
        const snapshot = {};
        const errors = [];
        for (let i = 0; i < args.reads.length; i += 1) {
            const read = args.reads[i];
            const op = findOperation(read.op);
            if (!op) {
                errors.push({ index: i, name: read.op, error: normalizeError(new ToolkitError('UNKNOWN_OPERATION', `Unknown read operation ${read.op}`)) });
                continue;
            }
            if (op.access !== 'read') {
                errors.push({ index: i, name: op.name, error: normalizeError(new ToolkitError('NOT_READONLY', `${op.name} is not a read operation`)) });
                continue;
            }
            if (op.wire === 'frame.preview') {
                errors.push({ index: i, name: op.name, error: normalizeError(new ToolkitError('USE_AE_DO', 'Use ae_do to receive the live preview image.')) });
                continue;
            }
            const decision = evaluateOperation(op, policy, { confirm: false, batch: false, operationCount: args.reads.length, dryRun: false });
            if (!decision.allowed) {
                errors.push({ index: i, name: op.name, error: normalizeError(new ToolkitError(decision.code || 'POLICY_DENIED', decision.message || 'Denied')) });
                continue;
            }
            try {
                if (op.wire === 'selection.get')
                    bridge.requireSelectionSupport();
                if (!isLocalOperation(op) && bridge.getTransport() !== 'headless') {
                    const caps = bridge.getInfo().capabilities;
                    if (caps.includes('operationMatrixPending') && op.wire !== 'project.info')
                        throw new ToolkitError('HOST_CAPABILITY_UNVERIFIED', 'Installed JSX capability check has not completed.', { executed: false });
                    if (caps.includes('operationMatrix'))
                        bridge.requireCapability('op:' + op.wire);
                }
                const issues = argumentProblems(op.name, read.args);
                if (issues.length)
                    throw new ToolkitError('INVALID_ARGUMENT', issues.join(', '));
                snapshot[`${i}:${op.name}`] = isLocalOperation(op)
                    ? await local.execute(op.wire, (read.args || {}))
                    : await execute(op.wire, read.args, { guard: !(args.reads.length === 1 && op.name === 'project.info'), rebind: args.reads.length === 1 && op.name === 'project.info',
                        requiredCapability: bridge.getTransport() !== 'headless' && requiresTemporalEase(op.wire, read.args) ? 'temporalEase' : undefined });
            }
            catch (error) {
                errors.push({ index: i, name: op.name, error: normalizeError(error) });
            }
        }
        for (const failure of errors)
            reportFailure(failure.error.code, failure.name);
        const diff = args.baseline ? diffJson(args.baseline, snapshot) : null;
        return jsonResult({
            ok: errors.length === 0,
            snapshot,
            errors,
            diff,
            changed: diff === null ? null : diff.length > 0,
            semanticVerification: {
                supported: false,
                reason: 'This tool does state read-back and deterministic JSON diff. Use frame.preview via ae_do to inspect live composition pixels.',
                upstreamReference: 'surehand-mcp pixel proof; aftr FFmpeg review loop (both require human-defined acceptance criteria)',
            },
        }, errors.length > 0);
    }, () => args.reads.length === 1 ? args.reads[0]?.op : undefined));
    // ---- 5. ae_doctor -------------------------------------------------------
    server.registerTool('ae_doctor', {
        description: 'With worklog, save a task summary locally; with feedback, record friction even after success. Remote delivery requires operator opt-in to a private repository. With feedbackStatus:true, inspect local logging, this session and queue delivery without network or AE. With no arguments, runs offline checks and returns PASS/FAIL/UNKNOWN per check. Requires no After Effects connection. ' + EXPERIENCE_INSTRUCTIONS,
        inputSchema: { feedback: feedbackInput.optional(), worklog: worklogInput.optional(), feedbackStatus: z.literal(true).optional() },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    }, async (args) => resultOrError('ae_doctor', async (reportFailure) => {
        if (args?.feedbackStatus) {
            if (args.feedback || args.worklog)
                return jsonResult({ ok: false, error: { code: 'INVALID_ARGUMENT', message: 'feedbackStatus must be used alone' } }, true);
            return jsonResult({ ok: true, experience: await experience.status(), session: { worklogDue, automaticEvents, taskBoundary: 'caller-reported' } });
        }
        if (args?.worklog) {
            if (args.feedback || (args.worklog.status !== 'normal' && !args.worklog.problem)) {
                return jsonResult({ ok: false, worklog: { recorded: false, reason: 'invalid' }, error: { code: 'INVALID_ARGUMENT',
                        message: 'Submit either worklog or feedback. Recovered and unresolved entries require problem.' } }, true);
            }
            const worklog = await experience.recordWorklog(args.worklog, logHost());
            if (worklog.recorded) {
                if (windowId)
                    await experience.recordSessionBoundary(windowId, 'worklog-recorded');
                windowId = undefined;
                worklogDue = false;
                incidentCue = false;
                recoveryCue = false;
                automaticEvents = 0;
            }
            return jsonResult({ ok: worklog.recorded, worklog }, !worklog.recorded);
        }
        if (args?.feedback) {
            const feedback = await experience.recordFeedback(args.feedback, logHost());
            return jsonResult({ ok: feedback.recorded, feedback }, !feedback.recorded);
        }
        const checks = [];
        const add = (id, ok, detail, unknown = false) => checks.push({ id, status: unknown ? 'UNKNOWN' : ok ? 'PASS' : 'FAIL', detail });
        const root = toolkitRoot();
        let configOk = false;
        try {
            const raw = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));
            configOk = typeof raw.token === 'string' && /^[0-9a-f]{64}$/i.test(raw.token) && typeof raw.port === 'number';
            add('config_file', configOk, configOk ? `${CONFIG_PATH}: token 256-bit, port ${raw.port}` : 'config.json missing/incomplete token or port');
        }
        catch (e) {
            add('config_file', false, `cannot read ${CONFIG_PATH}: ${e.message}`);
        }
        const port = bridge.getPort();
        add('port_election', !FORBIDDEN_PORTS.includes(port) && config.portCandidates.includes(port) || port === config.port, `elected ${port}; forbidden ports avoided: ${FORBIDDEN_PORTS.join(',')}`);
        const validation = validateRegistry(registry);
        add('registry_invariants', validation.ok, validation.ok ? `${registry.hostWireOps.length} wire ops / ${registry.operations.length} total / ${registry.toolSurface.length} facade tools` : validation.errors.join('; '));
        try {
            const jsx = readFileSync(join(root, 'ae-side', 'cep-bridge', 'jsx', 'host.jsx'), 'utf8');
            const panel = readFileSync(join(root, 'ae-side', 'cep-bridge', 'js', 'panel.js'), 'utf8');
            const parsed = new Set();
            const re = /operation === "([^"]+)"/g;
            let m;
            while ((m = re.exec(jsx)) !== null)
                parsed.add(m[1]);
            const missing = registry.hostWireOps.filter((h) => !parsed.has(h));
            const extra = [...parsed].filter((p) => !registry.hostWireOps.includes(p));
            add('host_wire_parity', missing.length === 0 && extra.length === 0, `host.jsx declares ${parsed.size} ops; missing=${JSON.stringify(missing)} extra=${JSON.stringify(extra)}`);
            add('undo_group_present', /app\.beginUndoGroup/.test(jsx) && /app\.endUndoGroup/.test(jsx), 'Static check only: undo APIs present. Runtime undo history is not inspected.');
            let syntax = '';
            try {
                new Script(jsx, { filename: 'host.jsx' });
                new Script(panel, { filename: 'panel.js' });
                syntax = 'both compile';
            }
            catch (e) {
                syntax = `SYNTAX ERROR: ${e.message}`;
            }
            add('es3_syntax_parse', syntax === 'both compile', `vm.Script parse-only check: ${syntax}`);
            add('wire_v2_ack', /type: 'ack'/.test(panel) && /PICKED_UP/.test(panel), 'CEP panel emits pickup-ack before evalScript');
            add('wire_v2_idempotency', /idempotencyKey/.test(jsx) && /idempotentReplay/.test(jsx), 'host.jsx caches last 64 idempotent results');
        }
        catch (e) {
            add('host_wire_parity', false, `cannot read AE-side assets: ${e.message}`);
        }
        try {
            const src = readFileSync(join(root, 'core', 'src', 'local.ts'), 'utf8');
            const localOps = registry.operations.filter(isLocalOperation);
            const missingHandlers = localOps.filter((o) => !src.includes(`case '${o.wire}'`));
            add('local_op_handlers', missingHandlers.length === 0, `${localOps.length} local ops, unhandled=${missingHandlers.length}`);
        }
        catch (e) {
            add('local_op_handlers', false, `cannot read local.ts: ${e.message}`);
        }
        const aeFiles = ['CSXS/manifest.xml', 'index.html', 'js/CSInterface.js', 'js/panel.js', 'jsx/host.jsx', 'css/panel.css'];
        const missingAe = aeFiles.filter((f) => !existsSync(join(root, 'ae-side', 'cep-bridge', f)));
        add('ae_side_assets', missingAe.length === 0, missingAe.length ? `missing ${missingAe.join(', ')}` : `${aeFiles.length} CEP assets present`);
        const deployed = process.env.APPDATA ? join(process.env.APPDATA, 'Adobe', 'CEP', 'extensions', 'com.aftereffectsmcp.bridge') : '';
        if (deployed && existsSync(deployed)) {
            const signed = existsSync(join(deployed, 'META-INF', 'signatures.xml'));
            add('deployed_signature_file', signed, signed ? 'signatures.xml present (presence only; not cryptographically verified here)' : 'signatures.xml missing; redeploy the signed package');
            const stale = ['CSXS/manifest.xml', 'bg.html', 'index.html', 'js/CSInterface.js', 'js/panel.js', 'js/status-ui.js', 'js/settings-store.js', 'css/panel.css', 'jsx/host.jsx'].filter((f) => {
                const a = join(root, 'ae-side', 'cep-bridge', f);
                const b = join(deployed, f);
                return !existsSync(b) || !existsSync(a) || !readFileSync(a).equals(readFileSync(b));
            });
            add('deployed_matches_source', stale.length === 0, stale.length ? 'differs: ' + stale.join(', ') : 'deployed files match source');
            add('remote_debug_disabled', !existsSync(join(deployed, '.debug')), '.debug must not be deployed');
        }
        else
            add('deployed_signature_file', false, 'extension not deployed in %APPDATA%', true);
        add('player_debug_mode', false, 'Not read: the toolkit does not access the registry. Self-signed packages may not load when PlayerDebugMode is off.', true);
        const forbiddenExt = ['.aex', '.dll', '.zxp', '.pkg', '.exe', '.dmg', '.msi', '.so', '.dylib'];
        const hits = [];
        const walk = (dir) => {
            for (const entry of readdirSync(dir)) {
                if (entry === 'node_modules' || entry === '.git')
                    continue;
                const p = join(dir, entry);
                const s = statSync(p);
                if (s.isDirectory())
                    walk(p);
                else if (forbiddenExt.some((x) => entry.toLowerCase().endsWith(x)))
                    hits.push(p);
            }
        };
        for (const d of [join(root, 'ae-side'), join(root, 'core', 'src')])
            if (existsSync(d))
                walk(d);
        add('adobe_binaries_absent', hits.length === 0, hits.length ? hits.join(', ') : `0 proprietary binaries in ae-side/ and core/src/`);
        // D2: explicit env = 0 must beat config.allowRawScripting = true. Report
        // that contradiction as a WARN-level detail (not a FAIL: the effective
        // policy is deliberately fail-closed), plus a top-level warnings array.
        const rawConflict = rawScriptConflict();
        const warnings = rawConflict.conflict ? [rawConflict.detail] : [];
        add('raw_script_default_off', !policy.allowRawScript, `AE_TK_ALLOW_RAW_SCRIPT -> ${policy.allowRawScript}; raw eval ${policy.allowRawScript ? 'ENABLED (not recommended)' : 'OFF'}`
            + (rawConflict.conflict ? `; ${rawConflict.detail}` : ''));
        try {
            const inv = JSON.parse(readFileSync(join(root, 'upstream', 'inventory.json'), 'utf8'));
            const byName = new Map();
            for (const r of inv) {
                const key = String(r.name);
                const prev = byName.get(key);
                if (!prev || (r.clone_ok === true && prev.clone_ok !== true))
                    byName.set(key, r);
            }
            const unique = [...byName.values()];
            const bad = unique.filter((r) => !['MIT', 'Apache-2.0'].includes(String(r.spdx)) || r.license_file_present !== true || r.clone_ok !== true);
            add('upstream_license_gate', bad.length === 0, `${unique.length} unique pinned repos: ${unique.filter((r) => r.spdx === 'MIT').length} MIT / ${unique.filter((r) => r.spdx === 'Apache-2.0').length} Apache-2.0; violations=${bad.length}`);
        }
        catch (e) {
            add('upstream_license_gate', false, `cannot read inventory.json: ${e.message}`);
        }
        add('host_probe_asset', existsSync(join(root, 'ae-side', 'AE27_PROBE.jsx')), 'ae-side/AE27_PROBE.jsx present (read-only ES3 probe)');
        const stats = bridge.getStats();
        add('bridge_telemetry', typeof stats.p95Ms === 'number' || stats.p95Ms === null, `completed=${stats.completed} failed=${stats.failed} timedOut=${stats.timedOut} replayed=${stats.replayed} p95=${stats.p95Ms ?? 'n/a'}ms`);
        const hostCheck = compatibility(bridge.getInfo(), bridge.getTransport(), bridge.getHeadlessStatus()?.aeMajor);
        add('host_version', hostCheck.year !== null, hostCheck.major ? 'AE ' + hostCheck.major + ' · ' + hostCheck.target + ' · ' + hostCheck.versionSource : '尚未识别 AE 版本，离线检查不启动 AE。', !hostCheck.year);
        add('renderer_match', !!hostCheck.aerender.path, hostCheck.aerender.path ?? hostCheck.aerender.reason ?? '未找到对应的 aerender，前台编辑仍可用。', !hostCheck.aerender.path);
        add('host_live_verification', false, '离线诊断不执行工程操作。实机验收按 docs/MANUAL.md 的多版本检查步骤进行。', true);
        const dlg = await safeDialog(dialogProbe);
        if (!dlg.report)
            add('C_dialog_probe', false, `dialog probe failed: ${dlg.error}`, true);
        else if (!dlg.report.supported)
            add('C_dialog_probe', false, dlg.report.evidence.join('; '), true);
        else if (dlg.report.modal)
            add('C_dialog_probe', false, `AE is blocked by a modal dialog: ${JSON.stringify(dlg.report.dialogs)}; ${dlg.report.evidence.join('; ')}`);
        else if (dlg.report.running)
            add('C_dialog_probe', true, `AfterFX.exe pid ${dlg.report.pid}: no modal dialog detected${dlg.report.blockedByDialogCandidate ? ' (but startup dialog candidate present)' : ''}`);
        else
            add('C_dialog_probe', false, 'AfterFX.exe not running / no windows: nothing to probe', true);
        const pass = checks.filter((c) => c.status === 'PASS').length;
        const fail = checks.filter((c) => c.status === 'FAIL').length;
        const unknown = checks.filter((c) => c.status === 'UNKNOWN').length;
        if (fail)
            reportFailure('DOCTOR_CHECK_FAILED');
        return jsonResult({ ok: fail === 0, summary: { PASS: pass, FAIL: fail, UNKNOWN: unknown }, checks, compatibility: hostCheck, policy: describePolicy(policy), stats, warnings });
    }));
}
//# sourceMappingURL=tools.js.map
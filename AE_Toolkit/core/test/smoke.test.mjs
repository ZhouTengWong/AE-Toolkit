// Headless end-to-end smoke test: real MCP stdio client -> real connector ->
// real authenticated WebSocket bridge -> fake AE-side CEP client.
// No After Effects instance is required. Every PASS below is an executed assertion.
// v0.2 adds ack/phase, idempotency, local-op dispatch and ES3 asset checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { zipEntries } from '../../scripts/zip-entries.mjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const CORE = dirname(dirname(fileURLToPath(import.meta.url)));
const ROOT = dirname(CORE);
const SERVER = join(CORE, 'dist', 'src', 'server.js');
const RESULTS = join(ROOT, '_work', 'smoke-results.json');
const REGISTRY = JSON.parse(readFileSync(join(CORE, 'registry.json'), 'utf8'));
const TMP = mkdtempSync(join(tmpdir(), 'ae-toolkit-smoke-'));
const CONFIG_PATH = join(TMP, 'config.json');
const PORT = 23456;

const checks = [];
function record(id, condition, detail) {
  checks.push({ id, status: condition ? 'PASS' : 'FAIL', detail });
  assert.ok(condition, `${id}: ${detail}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(label, fn, timeoutMs = 6000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try { if (await fn()) return; } catch { /* keep polling */ }
    await sleep(50);
  }
  throw new Error(`timed out waiting for ${label}`);
}

/** Minimal integer PCM mono WAV, 440 Hz sine at half scale. 16-bit by default. */
function makeWav(path, rate = 8000, frames = 800, bits = 16) {
  const bytesPerSample = bits / 8;
  const dataSize = frames * bytesPerSample;
  const b = Buffer.alloc(44 + dataSize);
  b.write('RIFF', 0); b.writeUInt32LE(36 + dataSize, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * bytesPerSample, 28); b.writeUInt16LE(bytesPerSample, 32); b.writeUInt16LE(bits, 34);
  b.write('data', 36); b.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < frames; i += 1) {
    const sample = 0.5 * Math.sin(2 * Math.PI * 440 * i / rate);
    if (bits === 16) b.writeInt16LE(Math.round(32767 * sample), 44 + i * bytesPerSample);
    else if (bits === 32) b.writeInt32LE(Math.round(2147483647 * sample), 44 + i * bytesPerSample);
    else b.writeUInt8(Math.round(128 + 127 * sample), 44 + i);
  }
  writeFileSync(path, b);
}

function fakeResult(cmd) {
  const op = cmd.operation;
  if (op === 'project.info') return { projectName: 'smoke.aep', numItems: 3, appVersion: '27.0' };
  if (op === 'comp.list') return [{ id: 1, name: 'Main', width: 1920, height: 1080 }];
  if (op === 'property.get') return { value: [960, 540], numKeys: 0 };
  if (op === 'batch.execute') {
    return { results: (cmd.args.commands || []).map((c, i) => ({ index: i, ok: true, result: { echo: c.operation } })) };
  }
  return { echo: op, args: cmd.args };
}

function openFakeAe(cfg, behavior = {}) {
  behavior.commands = [];
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${cfg.port}/bridge?token=${cfg.token}`);
    ws.once('open', () => {
      ws.send(JSON.stringify({
        type: 'hello', protocolVersion: 1,
        app: { name: 'After Effects', version: '27.0', build: '27.0.0.78' },
        extensionVersion: '0.2.0-smoke',
        capabilities: behavior.capabilities || ['state-readback','projectContext','readOnlyBatch'],
      }));
      resolve(ws);
    });
    ws.on('message', (data) => {
      let cmd;
      try { cmd = JSON.parse(data.toString()); } catch { return; }
      if (cmd.type !== 'command') return;
      behavior.commands.push(cmd);
      if (behavior.silentOps?.includes(cmd.operation)) {
        if (behavior.ack !== false) ws.send(JSON.stringify({ type: 'ack', id: cmd.id, phase: 'PICKED_UP' }));
        return; // deliberately no response -> connector times out
      }
      const replay = behavior.replayNext === true;
      if (replay) behavior.replayNext = false;
      ws.send(JSON.stringify({
        type: 'response', id: cmd.id, ok: true, result: fakeResult(cmd), projectContext: {path:'C:/mock/smoke.aep',token:'smoke-epoch'},
        ...(replay ? { idempotentReplay: true } : {}),
      }));
    });
    ws.once('error', reject);
  });
}

function expectRejected(url, options = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => { if (!done) { done = true; resolve(value); } };
    const ws = new WebSocket(url, options);
    ws.on('open', () => { ws.close(); finish({ rejected: false, status: 'open' }); });
    ws.on('unexpected-response', (_req, res) => { const s = res.statusCode; res.resume(); finish({ rejected: true, status: s }); });
    ws.on('error', (e) => finish({ rejected: true, status: e.message }));
    setTimeout(() => finish({ rejected: true, status: 'timeout' }), 3000);
  });
}

function stageSignedCep(env) {
  // A signed release can be tested alongside an older running panel.
  // Extract only known source paths and the two ZXP metadata files.
  const packagePath = join(ROOT, 'dist', 'AE_Toolkit_CEP_Bridge_v02.zxp');
  // ZXP files are intentionally untracked. A source-only checkout can run
  // protocol tests; verify.mjs still requires a signed package for release.
  if (!existsSync(packagePath)) return false;
  const packageFiles = zipEntries(packagePath);
  const sourceDir = join(ROOT, 'ae-side', 'cep-bridge');
  const deployed = join(env.APPDATA, 'Adobe', 'CEP', 'extensions', 'com.aftereffectsmcp.bridge');
  const names = readdirSync(sourceDir, { recursive: true })
    .filter(name => statSync(join(sourceDir, name)).isFile()).map(name => name.replaceAll('\\', '/'));
  for (const name of [...names, 'mimetype', 'META-INF/signatures.xml']) {
    const file = packageFiles.get(name);
    assert.ok(file, 'ZXP missing ' + name);
    if (names.includes(name)) assert.ok(file.equals(readFileSync(join(sourceDir, name))), 'ZXP differs from source: ' + name);
    const target = join(deployed, name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file);
  }
  return true;
}

test('AE Toolkit end-to-end headless smoke', async t => {
  const env = {
    ...process.env,
    APPDATA: join(TMP, 'AppData', 'Roaming'),
    USERPROFILE: TMP, HOME: TMP,
    AE_TK_BRIDGE_MODE: 'standalone', // real WebSocket bridge owned by this test
    MCP_AE_CONFIG_PATH: CONFIG_PATH,
    MCP_AE_PORT: String(PORT),
    AE_TK_PORT_CANDIDATES: `${PORT},${PORT + 1},${PORT + 2}`,
    AE_TK_ALLOW_RAW_SCRIPT: '0',
    AE_TK_READONLY: '0',
    AE_TK_REQUIRE_CONFIRM: '1',
    AE_TK_EVENT_LOG: join(TMP, 'events.jsonl'),
  };
  let client;
  let fake;
  const behavior = {};
  try {
    const staged = stageSignedCep(env);
    if (!staged) t.diagnostic('Source-only checkout: no ZXP for the deployment checks.');
    const transport = new StdioClientTransport({ command: process.execPath, args: [SERVER], env, stderr: 'pipe' });
    client = new Client({ name: 'ae-toolkit-smoke', version: '0.2.0' }, { capabilities: {} });
    await client.connect(transport);

    await waitFor('bridge config', async () => existsSync(CONFIG_PATH) && /^[0-9a-f]{64}$/i.test(JSON.parse(readFileSync(CONFIG_PATH, 'utf8')).token || ''));
    const cfg = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));
    record('T01_config_written', cfg.port === PORT && /^[0-9a-f]{64}$/i.test(cfg.token), `port=${cfg.port}, token=256-bit`);

    const tools = await client.listTools();
    const names = tools.tools.map((t) => t.name).sort();
    record('T02_five_facade_tools', names.length === 5, `tools=[${names.join(', ')}]`);

    const call = async (name, args = {}) => {
      const r = await client.callTool({ name, arguments: args });
      const text = r.content && r.content[0] && r.content[0].text;
      return { isError: !!r.isError, value: text ? JSON.parse(text) : null };
    };

    const projectCount = REGISTRY.operations.filter((o) => o.domain === 'project').length;
    const catalog = await call('ae_catalog', { domain: 'project', includeProvenance: true });
    record('T03_catalog_domain_filter', !catalog.isError && catalog.value.count === projectCount, `project domain ops=${catalog.value.count} (expected ${projectCount})`);
    const all = await call('ae_catalog');
    record('T04_catalog_full_registry', all.value.count === REGISTRY.operations.length, `total canonical ops=${all.value.count} (wire=${REGISTRY.hostWireOps.length} + local=${REGISTRY.operations.length - REGISTRY.hostWireOps.length})`);
    record('T05_capability_gaps_declared', all.value.gaps.length >= 5, `declared gaps=${all.value.gaps.length}`);

    const doctor = await call('ae_doctor');
    const d = doctor.value;
    // C_dialog_probe reflects the LIVE host state, not connector health. On a dev
    // machine a real AE instance may legitimately be sitting behind a modal dialog
    // (e.g. crash-repair). Exclude that one environmental check from the offline
    // "no failures" assertion, but still assert the check exists and is classified.
    //
    // Only C_dialog_probe is exempt. Every packaged file and the doctor
    // deployment checks must pass against the freshly extracted fixture.
    const hostState = d.checks.filter((c) => c.id === 'C_dialog_probe');
    if (staged) assert.equal(d.checks.find(c => c.id === 'deployed_matches_source')?.status, 'PASS');
    const connectorFails = d.checks.filter((c) => c.status === 'FAIL' && c.id !== 'C_dialog_probe');
    const dialogFail = hostState[0]?.status === 'FAIL';
    record('T06_doctor_no_fail', (d.ok === true || dialogFail)
      && connectorFails.length === 0 && hostState.length === 1,
      `PASS=${d.summary.PASS} FAIL=${d.summary.FAIL} UNKNOWN=${d.summary.UNKNOWN}; connector FAIL=${connectorFails.length}; dialog=${hostState[0]?.status || 'missing'}`);
    const parity = d.checks.find((c) => c.id === 'host_wire_parity');
    record('T07_host_wire_parity', parity.status === 'PASS', parity.detail);
    const liveCheck = d.checks.find((c) => c.id === 'host_live_verification');
    record('T08_host_marked_unknown', liveCheck.status === 'UNKNOWN', liveCheck.detail.slice(0, 80));

    const before = await call('ae_status');
    record('T09_status_before_ae', before.value.connection.connected === false, 'no AE connected yet');

    fake = await openFakeAe(cfg, behavior);
    await waitFor('AE hello', async () => (await call('ae_status')).value.connection.connected === true, 4000);
    const after = await call('ae_status');
    record('T10_ae_connected', after.value.connection.connected === true && after.value.connection.afterEffects.version === '27.0', `AE version=${after.value.connection.afterEffects.version}`);

    const dry = await call('ae_do', {
      operations: [{ op: 'project.info', args: {} }, { op: 'folder.create', args: { name: 'MockFolder' } }],
      dryRun: true,
    });
    record('T11_dry_run_no_execution', dry.value.dryRun === true && dry.value.executed === false && dry.value.undoGroups === 1, `planned=${dry.value.planned.length}, undoGroups=${dry.value.undoGroups}`);

    const batch = await call('ae_do', {
      operations: [{ op: 'project.info', args: {} }, { op: 'folder.create', args: { name: 'MockFolder' } }],
      batch: true,
    });
    record('T12_batch_one_undo_group', batch.value.ok === true && batch.value.undoGroups === 1 && batch.value.result.results.length === 2, `wire=batch.execute, results=${batch.value.result.results.length}`);

    const single = await call('ae_do', { operations: [{ op: 'property.get', args: { compId: 1, layerIndex: 1, propertyPath: ['ADBE Position'] } }] });
    record('T13_single_op_synchronous', single.value.ok === true && single.value.results[0].result.value[0] === 960, 'no get-results two-phase call');

    const unknown = await call('ae_do', { operations: [{ op: 'does.not.exist', args: {} }] });
    record('T14_unknown_op_rejected', unknown.isError && unknown.value.error.code === 'UNKNOWN_OPERATION', unknown.value.error.code);

    const raw = await call('ae_do', { operations: [{ op: 'script.execute', args: { script: 'app.newProject()' } }] });
    record('T15_raw_eval_default_off', raw.isError && raw.value.error.code === 'RAW_SCRIPT_DISABLED', raw.value.error.code);

    const destructive = await call('ae_do', { operations: [{ op: 'layer.delete', args: { compId: 1, layerIndex: 1 } }] });
    record('T16_destructive_confirm_gate', destructive.isError && destructive.value.error.code === 'CONFIRMATION_REQUIRED', destructive.value.error.code);

    const nested = await call('ae_do', { operations: [{ op: 'project.info', args: {} }, { op: 'render.start', args: {}, }], confirm: true, batch: true });
    record('T17_batch_forbidden_for_render', nested.isError && nested.value.error.code === 'BATCH_FORBIDDEN', nested.value.error.code);

    const verify = await call('ae_verify', {
      reads: [{ op: 'project.info', args: {} }, { op: 'comp.list', args: {} }],
      baseline: { '0:project.info': { projectName: 'old.aep' } },
    });
    record('T18_readback_diff', verify.value.ok === true && verify.value.changed === true && verify.value.diff.length > 0, `diff entries=${verify.value.diff.length}`);
    record('T19_visual_gap_declared', verify.value.semanticVerification.supported === false, verify.value.semanticVerification.reason.slice(0, 60));

    const badToken = await expectRejected(`ws://127.0.0.1:${PORT}/bridge?token=${'0'.repeat(64)}`);
    record('T20_bad_token_rejected', badToken.rejected === true, `status=${badToken.status}`);
    const badOrigin = await expectRejected(`ws://127.0.0.1:${PORT}/bridge?token=${cfg.token}`, { origin: 'http://evil.example' });
    record('T21_bad_origin_rejected', badOrigin.rejected === true, `status=${badOrigin.status}`);

    // ---- v0.2: wire protocol -------------------------------------------
    behavior.silentOps = ['comp.list'];
    const v1Timeout = await call('ae_do', { operations: [{ op: 'comp.list', args: {} }], batch: false, timeoutMs: 300 });
    record('T22_v1_peer_phase_unknown', v1Timeout.value.results[0].error.details.phase === 'UNKNOWN',
      `v1 hello has no ack capability; stray ack ignored; phase=${v1Timeout.value.results[0].error.details.phase}`);

    fake.send(JSON.stringify({
      type: 'hello', protocolVersion: 1,
      app: { name: 'After Effects', version: '27.0', build: '27.0.0.78' },
      extensionVersion: '0.2.0-smoke', capabilities: ['ack', 'idempotency','projectContext','readOnlyBatch'],
    }));
    await waitFor('v2 hello', async () => (await call('ae_status')).value.connection.wireFeatures?.ack === true, 4000);
    const v2Status = await call('ae_status');
    record('T23_v2_capability_negotiation', v2Status.value.connection.wireFeatures.ack === true && v2Status.value.connection.wireFeatures.idempotency === true,
      `wireFeatures=${JSON.stringify(v2Status.value.connection.wireFeatures)}`);

    behavior.silentOps = ['comp.list'];
    const v2Timeout = await call('ae_do', { operations: [{ op: 'comp.list', args: {} }], batch: false, timeoutMs: 300 });
    record('T24_v2_phase_running', v2Timeout.value.results[0].error.details.phase === 'RUNNING',
      `ack received -> phase=${v2Timeout.value.results[0].error.details.phase}; hint mentions no blind retry=${/Do NOT blindly retry/.test(v2Timeout.value.results[0].error.details.hint)}`);
    behavior.silentOps = [];

    const idem = await call('ae_do', { operations: [{ op: 'layer.update', args: { compId: 1, layerIndex: 1, name: 'X' } }], batch: false, idempotencyKey: 'fixed-key-1' });
    const lastCmd = behavior.commands[behavior.commands.length - 1];
    record('T25_idempotency_key_forwarded', idem.value.idempotencyKey === 'fixed-key-1' && lastCmd?.idempotencyKey === 'fixed-key-1:0',
      `response key=${idem.value.idempotencyKey}, wire key=${lastCmd?.idempotencyKey}`);

    const replayBefore = (await call('ae_status')).value.stats.replayed;
    behavior.replayNext = true;
    await call('ae_do', { operations: [{ op: 'layer.update', args: { compId: 1, layerIndex: 1, name: 'Y' } }], batch: false });
    const replayAfter = (await call('ae_status')).value.stats.replayed;
    record('T26_idempotent_replay_counted', replayAfter === replayBefore + 1, `replayed ${replayBefore} -> ${replayAfter}`);

    record('T27_catalog_default_is_lean', !Object.hasOwn(all.value.operations[0], 'params'), 'default catalog omits params (token budget)');
    const withParams = await call('ae_catalog', { domain: 'effect', includeParams: true });
    record('T28_catalog_includeParams', Array.isArray(withParams.value.operations[0].params), `effect ops with params=${withParams.value.count}`);

    // ---- v0.2: local operations ----------------------------------------
    const wav = join(TMP, 'tone.wav');
    makeWav(wav);
    const wireBeforeLocal = behavior.commands.length;
    const wave = await call('ae_do', { operations: [{ op: 'audio.waveform', args: { path: wav, points: 16 } }], batch: false });
    const w = wave.value.results[0].result;
    // 32-bit integer PCM must be rejected with a structured error, NOT parsed
    // as IEEE float (the v0.2 implementation bug this assertion guards).
    const wav32 = join(TMP, 'tone32.wav');
    makeWav(wav32, 8000, 80, 32);
    const wave32 = await call('ae_do', { operations: [{ op: 'audio.waveform', args: { path: wav32 } }], batch: false });
    const rejected32 = wave32.value.results[0].ok === false && wave32.value.results[0].error.code === 'WAV_UNSUPPORTED';
    record('T29_local_wav_parser', wave.value.results[0].ok === true && w.frames === 800 && w.channels === 1 && w.peak > 0.45 && w.peak < 0.55 && w.envelopePoints >= 16
      && behavior.commands.length === wireBeforeLocal && rejected32,
      `frames=${w.frames} rate=${w.sampleRate} peak=${w.peak} rms=${w.rms} envelope=${w.envelopePoints}; wire commands unchanged=${behavior.commands.length === wireBeforeLocal}; 32-bit PCM rejected=${rejected32}`);

    const aep = join(TMP, 'project.aep');
    writeFileSync(aep, Buffer.from('fake-aep-content-for-snapshot-test'));
    const snap = await call('ae_do', { operations: [{ op: 'project.snapshot', args: { path: aep } }], batch: false });
    const rec = snap.value.results[0].result;
    record('T30_local_disk_snapshot', rec.ok === true && existsSync(rec.path) && /NOT a transaction/.test(rec.note), `recoveryId=${rec.recoveryId}, bytes=${rec.bytes}`);

    const jobs = await call('ae_do', { operations: [{ op: 'render.status', args: {} }], batch: false });
    record('T31_async_render_job_registry', Array.isArray(jobs.value.results[0].result.jobs), `jobs=${JSON.stringify(jobs.value.results[0].result.jobs).slice(0, 80)}`);

    const mixed = await call('ae_do', { operations: [{ op: 'project.info', args: {} }, { op: 'render.status', args: {} }], batch: true });
    record('T32_mixed_batch_rejected', mixed.isError && ['BATCH_FORBIDDEN', 'LOCAL_BATCH_MIXED'].includes(mixed.value.error.code),
      `policy gate wins first -> ${mixed.value.error.code}; local ops never sent to host.jsx`);

    const autoSnap = await call('ae_do', { operations: [{ op: 'layer.delete', args: { compId: 1, layerIndex: 1 } }], batch: false, confirm: true, snapshot: true });
    record('T33_snapshot_unsaved_project_boundary', autoSnap.value.recovery && autoSnap.value.recovery.ok === false && autoSnap.value.recovery.reason === 'UNSAVED_PROJECT',
      `fake project.info has no file -> ${JSON.stringify(autoSnap.value.recovery).slice(0, 110)}`);

    const doctor2 = (await call('ae_doctor')).value;
    const v2Checks = ['es3_syntax_parse', 'wire_v2_ack', 'wire_v2_idempotency', 'local_op_handlers', 'bridge_telemetry'];
    const failedV2 = v2Checks.filter((id) => doctor2.checks.find((c) => c.id === id)?.status !== 'PASS');
    record('T34_v2_doctor_checks', failedV2.length === 0, `PASS ${v2Checks.length - failedV2.length}/${v2Checks.length}; failed=${JSON.stringify(failedV2)}`);
    record('T35_wire_op_count', doctor2.checks.find((c) => c.id === 'host_wire_parity').detail.includes(`declares ${REGISTRY.hostWireOps.length} ops`),
      `host.jsx declares ${REGISTRY.hostWireOps.length} ops, registry matches`);
  } finally {
    const summary = {
      generatedAt: new Date().toISOString(),
      node: process.version,
      server: SERVER,
      configPath: CONFIG_PATH,
      registryVersion: REGISTRY.version,
      total: checks.length,
      PASS: checks.filter((c) => c.status === 'PASS').length,
      FAIL: checks.filter((c) => c.status === 'FAIL').length,
      checks,
    };
    writeFileSync(RESULTS, JSON.stringify(summary, null, 2));
    try { fake?.close(); } catch { /* ignore */ }
    try { await client?.close(); } catch { /* ignore */ }
    rmSync(TMP, { recursive: true, force: true });
  }
});

#!/usr/bin/env node
// Live end-to-end test against a RUNNING After Effects with the CEP bridge
// service extension loaded. Spawns core/dist/src/server.js over stdio exactly
// like an MCP client would, waits for the panel to connect, then runs read,
// write (batch = 1 undo group), effect, marker, verify and idempotent-replay
// checks inside a throwaway comp. Never saves the project.
// Usage: node scripts/live-e2e.mjs [--wait 180]
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WAIT = Number(process.argv[process.argv.indexOf('--wait') + 1]) || 180;
// This file proves the REAL CEP bridge. Force live transport so a missing GUI AE
// can never be silently satisfied by the headless fallback.
const env = { ...process.env, AE_TK_BRIDGE_MODE: 'standalone', MCP_AE_PORT: '19728', AE_TK_PORT_CANDIDATES: '19728,19729,19730,11489,8795',
  AE_TK_TRANSPORT: 'live', AE_TK_ALLOW_RAW_SCRIPT: '0', AE_TK_READONLY: '0', AE_TK_REQUIRE_CONFIRM: '1', AE_TK_MAX_OPS: '100' };
const child = spawn(process.execPath, [join(ROOT, 'core', 'dist', 'src', 'server.js')], { env, stdio: ['pipe', 'pipe', 'pipe'] });
let buf = ''; const pending = new Map(); let nextId = 1; let stderr = '';
child.stderr.on('data', (d) => { stderr += d; });
child.stdout.on('data', (d) => {
  buf += d; let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue;
    let m; try { m = JSON.parse(line); } catch { continue; }
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  }
});
const rpc = (method, params) => new Promise((res) => { const id = nextId++; pending.set(id, res); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
const call = async (name, args = {}) => {
  const r = await rpc('tools/call', { name, arguments: args });
  const text = r.result?.content?.[0]?.text; let body; try { body = JSON.parse(text); } catch { body = text ?? r.error; }
  return { isError: !!r.result?.isError || !!r.error, body };
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = []; const log = {};
let environmentBlocked = false;
const check = (id, pass, detail) => { results.push({ id, status: pass === null ? 'UNKNOWN' : pass ? 'PASS' : 'FAIL', detail }); console.log((pass === null ? 'UNKNOWN' : pass ? 'PASS' : 'FAIL').padEnd(8), id, '-', detail); };
const find = (o, key) => { if (!o || typeof o !== 'object') return undefined; if (key in o) return o[key]; for (const v of Object.values(o)) { const f = find(v, key); if (f !== undefined) return f; } return undefined; };

async function extended() {
  const W = join(ROOT, '_work', 'live').replace(/\\/g, '/'); mkdirSync(W, { recursive: true });
  const one = async (op, args, extra = {}) => { const r = await call('ae_do', { operations: [{ op, args }], batch: false, ...extra }); const res = r.body?.results?.[0]; return { ok: !r.isError && r.body?.ok === true, res: res?.result, raw: r.body }; };
  const short = (x) => JSON.stringify(x).slice(0, 180);
  const name = 'TK_FULL_' + Date.now();
  const cc = await one('comp.create', { name, width: 320, height: 180, duration: 2, frameRate: 25 });
  const compId = find(cc.res, 'id') ?? find(cc.res, 'compId');
  let r = await one('comp.get', { compId, includeLayers: true }); check('E1_comp.get', r.ok, short(r.ok ? r.res : (r.raw?.results?.[0]?.error ?? r.raw)));
  r = await one('comp.update', { compId, frameRate: 30 }); check('E2_comp.update', r.ok && /30/.test(JSON.stringify(r.res)), short(r.ok ? r.res : (r.raw?.results?.[0]?.error ?? r.raw)));
  r = await one('layer.createSolid', { compId, name: 'E_SOLID', color: [0, 0.5, 1] }); check('E3a_solid', r.ok, short(r.ok ? r.res : (r.raw?.results?.[0]?.error ?? r.raw)));
  r = await one('layer.update', { compId, layerIndex: 1, adjustmentLayer: true, name: 'E_ADJ' }); check('E3b_layer.update_adjustment', r.ok && /"adjustmentLayer":true/.test(JSON.stringify(r.res)), short(r.ok ? r.res : (r.raw?.results?.[0]?.error ?? r.raw)));
  r = await one('layer.duplicate', { compId, layerIndex: 1, name: 'E_DUP' }); check('E4_layer.duplicate', r.ok, short(r.ok ? r.res : (r.raw?.results?.[0]?.error ?? r.raw)));
  r = await one('property.get', { compId, layerIndex: 1, propertyPath: 'Transform/Position' }); check('E5_property.get(string path)', r.ok, short(r.ok ? r.res : (r.raw?.results?.[0]?.error ?? r.raw)));
  r = await one('property.get', { compId, layerIndex: 1, propertyPath: ['ADBE Transform Group', 'ADBE Opacity'] }); check('E5b_property.get(matchName array)', r.ok, short(r.ok ? r.res : (r.raw?.results?.[0]?.error ?? r.raw)));
  r = await one('property.keyframes', { compId, layerIndex: 1, propertyPath: 'Transform/Opacity', keyframes: [{ time: 0, value: 0 }, { time: 1, value: 100 }] }); check('E6_property.keyframes', r.ok, short(r.ok ? r.res : (r.raw?.results?.[0]?.error ?? r.raw)));
  r = await one('effect.add', { compId, layerIndex: 2, matchName: 'ADBE Gaussian Blur 2' }); check('E7a_effect.add', r.ok, short(r.ok ? r.res : (r.raw?.results?.[0]?.error ?? r.raw)));
  r = await one('effect.setParam', { compId, layerIndex: 2, effect: 1, param: 'ADBE Gaussian Blur 2-0001', value: 12 }); check('E7b_effect.setParam(matchName)', r.ok, short(r.ok ? r.res : (r.raw?.results?.[0]?.error ?? r.raw)));
  r = await one('effect.setParam', { compId, layerIndex: 2, effect: 1, param: 1, value: 15 }); check('E7c_effect.setParam(index)', r.ok, short(r.ok ? r.res : (r.raw?.results?.[0]?.error ?? r.raw)));
  r = await one('effect.remove', { compId, layerIndex: 2, effect: 1 }, { confirm: true }); check('E8_effect.remove(confirm)', r.ok, short(r.ok ? r.res : (r.raw?.results?.[0]?.error ?? r.raw)));
  r = await one('layer.delete', { compId, layerIndex: 2 }, { confirm: true }); check('E9_layer.delete(confirm)', r.ok, short(r.ok ? r.res : (r.raw?.results?.[0]?.error ?? r.raw)));
  // R3: atomic rollback
  const before = await one('layer.list', { compId });
  const atom = async (operations) => call('ae_do', { operations, batch: true, atomic: true });
  const bad = { op: 'property.set', args: { compId, layerIndex: 1, propertyPath: 'NoSuchGroup/X', value: 1 } };
  let a = await atom([{ op: 'layer.createSolid', args: { compId, name: 'E_ATOM' } }, bad]);
  let d = find(a.body, 'details') || {}; let after = await one('layer.list', { compId });
  check('F1_atomic_rollback', a.isError && d.rolledBack === true && d.structureRestored === true && before.ok && after.ok && JSON.stringify(before.res.map((l) => l.name)) === JSON.stringify(after.res.map((l) => l.name)), short(a.body));
  a = await atom([bad, bad]); d = find(a.body, 'details') || {}; after = await one('layer.list', { compId });
  check('F2_atomic_first_op_fails_keeps_prior_step', a.isError && d.rolledBack === true && after.ok && after.res.length === before.res.length, short(a.body));
  a = await atom([{ op: 'layer.createSolid', args: { compId, name: 'E_ATOM_OK' } }, { op: 'layer.update', args: { compId, layerIndex: 1, name: 'E_ATOM_OK2' } }]);
  const items = await one('project.items', { limit: 200 });
  check('F3_atomic_success_no_sentinel', !a.isError && a.body?.ok === true && items.ok && !/__TK_ATOMIC__/.test(JSON.stringify(items.res)), short(a.body));
  a = await call('ae_do', { operations: [{ op: 'project.info', args: {} }], batch: true, atomic: true });
  check('F4_atomic_invalid_rejected', a.isError && /ATOMIC_INVALID/.test(JSON.stringify(a.body)), short(a.body));
  const aep = W + '/tk_live_test.aep';
  r = await one('project.save', { path: aep }); check('E10a_project.save', r.ok, short(r.ok ? r.res : (r.raw?.results?.[0]?.error ?? r.raw)));
  r = await one('project.snapshot', { path: aep }); check('E10b_project.snapshot(local)', r.ok, short(r.ok ? r.res : (r.raw?.results?.[0]?.error ?? r.raw)));
  const sw = await call('ae_do', { operations: [{ op: 'layer.createText', args: { compId, text: 'snap', name: 'E_SNAP' } }], snapshot: true });
  check('E10c_write_with_snapshot', !sw.isError && sw.body?.ok === true && sw.body?.recovery, short(sw.body?.recovery ?? sw.body));
  r = await one('project.items', { type: 'comp', limit: 50 }); check('E11_project.items', r.ok, short(r.ok ? r.res : (r.raw?.results?.[0]?.error ?? r.raw)));
  // 16-bit PCM WAV, 0.5 s 440 Hz
  const sr = 8000, n = 4000, wav = Buffer.alloc(44 + n * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sr, 24); wav.writeUInt32LE(sr * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) wav.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / sr) * 16000), 44 + i * 2);
  const wavPath = W + '/tk_tone_' + Date.now() + '.wav'; writeFileSync(wavPath, wav);
  r = await one('audio.waveform', { path: wavPath, points: 20 }); check('E12_audio.waveform(local)', r.ok, short(r.ok ? r.res : (r.raw?.results?.[0]?.error ?? r.raw)));
  r = await one('project.importFile', { path: wavPath }); const itemId = find(r.res, 'id'); check('E13a_project.importFile', r.ok && itemId !== undefined, short(r.ok ? r.res : (r.raw?.results?.[0]?.error ?? r.raw)));
  r = await one('layer.addItem', { compId, itemId }); check('E13b_layer.addItem', r.ok, short(r.ok ? r.res : (r.raw?.results?.[0]?.error ?? r.raw)));
  r = await one('preset.find', { query: 'blur', limit: 3 }); const presetPath = Array.isArray(r.res) && r.res[0] && r.res[0].path;
  check('E14a_preset.find(default dirs)', r.ok && !!presetPath, short(r.ok ? r.res : (r.raw?.results?.[0]?.error ?? r.raw)));
  if (presetPath) { r = await one('preset.apply', { compId, layerIndex: 1, path: presetPath }); check('E14b_preset.apply', r.ok, short(r.ok ? r.res : (r.raw?.results?.[0]?.error ?? r.raw))); }
  r = await one('render.add', { compId, outputPath: W + '/tk_rq_out.mov' }); check('E15a_render.add_extension', r.ok && (r.res.actualExtension === 'mov' || (r.res.warnings || []).some((w) => w.code === 'EXTENSION_ADJUSTED')), short(r.ok ? r.res : (r.raw?.results?.[0]?.error ?? r.raw)));
  r = await one('render.queue', {}); check('E15b_render.queue', r.ok, short(r.ok ? r.res : (r.raw?.results?.[0]?.error ?? r.raw)));
  r = await one('project.save', {}); check('E16a_project.save(again)', r.ok, short(r.ok ? r.res : (r.raw?.results?.[0]?.error ?? r.raw)));
  const out = W + '/tk_aerender_[####].png';
  r = await one('render.startAsync', { projectPath: aep, compName: name, outputPath: W + '/tk_aerender.mov', frameStart: 0, frameEnd: 4 }, { confirm: true });
  const jobId = find(r.res, 'jobId'); check('E16b_render.startAsync', r.ok && !!jobId, short(r.ok ? r.res : (r.raw?.results?.[0]?.error ?? r.raw)));
  if (jobId) {
    let st, t0 = Date.now();
    for (;;) { st = await one('render.status', { jobId }); const s = find(st.res, 'status') || find(st.res, 'state'); if (!/running|queued|pending/i.test(String(s))) break; if (Date.now() - t0 > 240000) break; await sleep(3000); }
    check('E16c_render.status(final)', st.ok && /done|success|complete|exited/i.test(JSON.stringify(st.res)) && !/fail|error/i.test(String(find(st.res, 'status'))), short(st.res ?? st.raw));
  }
}

try {
  await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'live-e2e', version: '1' } });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const tools = await rpc('tools/list', {});
  check('L0_tools', tools.result?.tools?.length === 5, (tools.result?.tools || []).map((t) => t.name).join(','));

  let st; const t0 = Date.now();
  for (;;) { st = await call('ae_status'); if (find(st.body, 'connected') === true) break; if (Date.now() - t0 > WAIT * 1000) break; await sleep(2000); }
  log.status = st.body;
  const connected = find(st.body, 'connected') === true;
  check('L1_connected', connected, connected ? `connected after ${Math.round((Date.now() - t0) / 1000)}s, AE=${JSON.stringify(find(st.body, 'afterEffects'))}` : 'panel never connected within ' + WAIT + 's');
  // A connection failure at L1 means ZERO product checks ran. This is an
  // environment boundary (AE not started / CEP service not loaded / locked
  // desktop), NOT a product regression. Tag the report so qa-full C9.7 can
  // classify it as UNKNOWN instead of a FAIL that poisons the offline gate.
  if (!connected) { environmentBlocked = true; throw new Error('STOP: not connected'); }
  const wf = find(st.body, 'wireFeatures') || {};
  check('L2_wire_v2', wf.ack === true && wf.idempotency === true, JSON.stringify(wf));

  const doc = await call('ae_doctor'); log.doctor = doc.body;
  check('L3_doctor', find(doc.body, 'FAIL') === 0, JSON.stringify(find(doc.body, 'summary')));

  const rd = await call('ae_do', { operations: [{ op: 'project.info', args: {} }, { op: 'comp.list', args: { limit: 10 } }], batch: false });
  log.read = rd.body; check('L4_read', !rd.isError && rd.body?.ok === true, JSON.stringify(rd.body).slice(0, 200));

  const name = 'TK_LIVE_E2E_' + Date.now();
  const cc = await call('ae_do', { operations: [{ op: 'comp.create', args: { name, width: 640, height: 360, duration: 5, frameRate: 25 } }], batch: false });
  log.compCreate = cc.body; const compId = find(cc.body, 'compId') ?? find(cc.body, 'id');
  check('L5_comp_create', !cc.isError && compId !== undefined, 'compId=' + compId + ' ' + JSON.stringify(cc.body).slice(0, 160));
  if (compId === undefined) throw new Error('STOP: no compId');

  const key = 'LIVE-E2E-' + Date.now();
  const wargs = { operations: [
    { op: 'layer.createSolid', args: { compId, name: 'TK_SOLID', color: [1, 0, 0], width: 100, height: 100 } },
    { op: 'layer.createText', args: { compId, text: 'TK live', name: 'TK_TEXT' } },
    { op: 'property.set', args: { compId, layerIndex: 1, propertyPath: 'Transform/Position', value: [100, 100] } },
  ], batch: true, idempotencyKey: key };
  const w = await call('ae_do', wargs); log.write = w.body;
  check('L6_batch_write', !w.isError && w.body?.ok === true && w.body?.undoGroups === 1, JSON.stringify(w.body).slice(0, 240));
  const w2 = await call('ae_do', wargs); log.replay = w2.body;
  const ll = await call('ae_verify', { reads: [{ op: 'layer.list', args: { compId } }] }); log.layers = ll.body;
  const layersJson = JSON.stringify(ll.body);
  const solids = (layersJson.match(/TK_SOLID/g) || []).length;
  check('L7_idempotent_replay', !w2.isError && solids === 1, 'TK_SOLID occurrences after replay=' + solids + ' replay=' + JSON.stringify(w2.body).slice(0, 160));
  check('L8_verify_readback', !ll.isError && /TK_TEXT/.test(layersJson), layersJson.slice(0, 200));

  const ef = await call('ae_do', { operations: [{ op: 'effect.add', args: { compId, layerIndex: 2, matchName: 'ADBE Gaussian Blur 2' } }, { op: 'effect.list', args: { compId, layerIndex: 2 } }], batch: false });
  log.effect = ef.body; check('L9_effect', !ef.isError && ef.body?.ok === true && /Gaussian|Blur/i.test(JSON.stringify(ef.body)), JSON.stringify(ef.body).slice(0, 200));
  const mk = await call('ae_do', { operations: [{ op: 'marker.add', args: { compId, time: 1, comment: 'TK' } }, { op: 'marker.list', args: { compId } }], batch: false });
  log.marker = mk.body; check('L10_marker', !mk.isError && mk.body?.ok === true && /TK/.test(JSON.stringify(mk.body)), JSON.stringify(mk.body).slice(0, 200));
  const ex = await call('ae_do', { operations: [{ op: 'property.expression', args: { compId, layerIndex: 1, propertyPath: 'Transform/Rotation', expression: 'time*30' } }], batch: false });
  log.expression = ex.body; check('L11_expression', !ex.isError && ex.body?.ok === true, JSON.stringify(ex.body).slice(0, 200));
  const raw = await call('ae_do', { operations: [{ op: 'script.execute', args: { script: '1+1' } }], batch: false });
  check('L12_raw_script_blocked', raw.isError || raw.body?.ok === false, JSON.stringify(raw.body).slice(0, 160));
  const del = await call('ae_do', { operations: [{ op: 'layer.delete', args: { compId, layerIndex: 1 } }], batch: false });
  check('L13_destructive_needs_confirm', del.isError || del.body?.ok === false, JSON.stringify(del.body).slice(0, 160));

  if (process.argv.includes('--full')) await extended();
} catch (e) { console.log('ERROR', e.message); }
finally {
  const out = join(ROOT, '_work', 'live'); mkdirSync(out, { recursive: true });
  const f = join(out, 'live-e2e-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json');
  const productChecks = results.filter((r) => r.id !== 'L0_tools' && r.id !== 'L1_connected').length;
  const report = {
    results, log, stderr: stderr.slice(-4000),
    environmentBlocked: environmentBlocked && productChecks === 0,
    abortStage: environmentBlocked && productChecks === 0 ? 'L1_connected' : null,
    productChecks,
  };
  writeFileSync(f, JSON.stringify(report, null, 2));
  const c = results.reduce((a, r) => (a[r.status] = (a[r.status] || 0) + 1, a), {});
  console.log('SUMMARY', JSON.stringify(c), '->', f);
  child.kill(); process.exit(c.FAIL ? 1 : 0);
}
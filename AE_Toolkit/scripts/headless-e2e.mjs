#!/usr/bin/env node
// Real headless E2E: no GUI After Effects is required.
// Forces AE_TK_TRANSPORT=headless and drives the SAME 5 facade tools over stdio,
// proving that `AfterFX.com -noui -noerr -m -r` can execute host.jsx ops, keep
// state across calls, and that the raw-eval policy still holds.
// Each call spawns a short-lived AE process (~14s); total runtime ~2-3 minutes.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const child = spawn(process.execPath, [join(ROOT, 'core', 'dist', 'src', 'server.js')], {
  env: { ...process.env, AE_TK_TRANSPORT: 'headless', AE_TK_EVENT_LOG: '0' },
  stdio: ['pipe', 'pipe', 'pipe'], cwd: ROOT,
});
let buf = '';
const waiters = new Map();
let nextId = 1;
child.stdout.on('data', (d) => {
  buf += d.toString();
  const parts = buf.split('\n'); buf = parts.pop() || '';
  for (const line of parts) {
    if (!line.trim()) continue;
    let msg; try { msg = JSON.parse(line); } catch { continue; }
    if (msg.id !== undefined && waiters.has(msg.id)) { waiters.get(msg.id)(msg); waiters.delete(msg.id); }
  }
});
child.stderr.on('data', () => {});
const request = (method, params) => new Promise((resolve, reject) => {
  const id = nextId++;
  const timer = setTimeout(() => { waiters.delete(id); reject(new Error(`MCP timeout: ${method}`)); }, 240_000);
  waiters.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
});
const call = async (name, args = {}) => {
  const r = await request('tools/call', { name, arguments: args });
  const text = r.result?.content?.[0]?.text;
  try { return text ? JSON.parse(text) : null; } catch { return { raw: text }; }
};

const results = [];
const check = (id, ok, detail) => {
  results.push({ id, status: ok ? 'PASS' : 'FAIL', detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}     ${id} - ${detail}`);
};

try {
  await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'headless-e2e', version: '1' } });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n');

  const status = await call('ae_status');
  const tr = status?.transport;
  check('H0_transport', tr?.mode === 'headless' && tr?.active === 'headless (forced)' && tr?.headless?.enabled === true,
    `mode=${tr?.mode} active=${tr?.active} enabled=${tr?.headless?.enabled}`);
  check('H1_no_gui_needed', status?.connection?.connected === false, `connected=${status?.connection?.connected}`);

  const info = await call('ae_do', { operations: [{ op: 'project.info', args: {} }] });
  const appv = info?.results?.[0]?.result?.app?.version;
  check('H2_project_info', info?.results?.[0]?.ok === true && /27\.0/.test(String(appv)), `AE version=${appv}`);

  const cname = `HEADLESS_E2E_${Date.now()}`;
  const created = await call('ae_do', { operations: [{ op: 'comp.create', args: { name: cname, width: 320, height: 180, frameRate: 25, duration: 2 } }] });
  const compId = created?.results?.[0]?.result?.id;
  check('H3_comp_create', created?.results?.[0]?.ok === true && Number.isInteger(compId), `compId=${compId}`);

  const solid = await call('ae_do', { operations: [{ op: 'layer.createSolid', args: { compId, name: 'H_SOLID', color: [1, 0, 0], width: 320, height: 180 } }] });
  check('H4_layer_createSolid', solid?.results?.[0]?.ok === true, `index=${solid?.results?.[0]?.result?.index}`);

  const fx = await call('ae_do', { operations: [{ op: 'effect.add', args: { compId, layerIndex: 1, matchName: 'ADBE Gaussian Blur 2', name: 'H_BLUR', enabled: true } }] });
  check('H5_effect_add', fx?.results?.[0]?.ok === true, `matchName=${fx?.results?.[0]?.result?.matchName}`);

  const expr = await call('ae_do', { operations: [{ op: 'property.expression', args: { compId, layerIndex: 1, propertyPath: 'Transform/Opacity', expression: 'time*10' } }] });
  check('H6_expression', expr?.results?.[0]?.ok === true, `expression=${expr?.results?.[0]?.result?.expression}`);

  const batch = await call('ae_do', { batch: true, operations: [
    { op: 'layer.list', args: { compId } },
    { op: 'project.info', args: {} },
  ] });
  check('H7_batch', batch?.ok === true && batch?.operationCount === 2, `operationCount=${batch?.operationCount}`);

  const readback = await call('ae_do', { operations: [{ op: 'project.items', args: {} }] });
  const found = (readback?.results?.[0]?.result || []).some((x) => x.name === cname && x.id === compId);
  check('H8_state_persists', found, `comp ${compId} present after 6 separate AE processes`);

  const raw = await call('ae_do', { operations: [{ op: 'script.execute', args: { script: 'app.newProject()' } }] });
  check('H9_raw_eval_blocked', raw?.results?.[0]?.error?.code === 'RAW_SCRIPT_DISABLED' || raw?.error?.code === 'RAW_SCRIPT_DISABLED',
    `code=${raw?.results?.[0]?.error?.code || raw?.error?.code}`);

  const idemKey = `HEADLESS-E2E-${Date.now()}`;
  const first = await call('ae_do', { idempotencyKey: idemKey, operations: [{ op: 'comp.create', args: { name: 'IDEM_PROBE', width: 64, height: 64, frameRate: 25, duration: 1 } }] });
  const replay = await call('ae_do', { idempotencyKey: idemKey, operations: [{ op: 'comp.create', args: { name: 'IDEM_PROBE', width: 64, height: 64, frameRate: 25, duration: 1 } }] });
  check('H10_idempotent_replay', first?.results?.[0]?.ok === true && replay?.results?.[0]?.ok === true
    && first?.results?.[0]?.result?.id === replay?.results?.[0]?.result?.id,
  `same compId=${first?.results?.[0]?.result?.id === replay?.results?.[0]?.result?.id}`);
} catch (e) {
  check('H_FATAL', false, e instanceof Error ? e.message : String(e));
} finally {
  child.kill();
}

const pass = results.filter((r) => r.status === 'PASS').length;
const fail = results.filter((r) => r.status === 'FAIL').length;
const out = join(ROOT, '_work', 'headless', 'headless-e2e-results.json');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({ date: new Date().toISOString(), transport: 'headless', results, summary: { PASS: pass, FAIL: fail } }, null, 2), 'utf8');
console.log(`SUMMARY {"PASS":${pass},"FAIL":${fail}} -> ${out}`);
process.exit(fail ? 1 : 0);

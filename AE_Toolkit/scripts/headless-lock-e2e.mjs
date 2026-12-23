#!/usr/bin/env node
// Cross-process lock E2E (requires AfterFX.com, but NOT a running GUI AE).
// (A) CONTROL: two bare runners with NO lock, same session.aep -> one comp is
//     lost (last writer wins). This is the regression the lock must prevent.
// (B) SUBJECT: two independent MCP servers WITH the lock -> serialized, both
//     comps survive. Catches the create-then-write race where a waiter saw an
//     empty lock file and wrongly treated it as a dead owner.
// Runtime ~45s (4 short-lived AE processes). Report: stdout only.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { mkdtempSync } from 'node:fs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const AE = 'C:/Program Files/Adobe/Adobe After Effects 2027/Support Files/AfterFX.com';
const RUNNER = join(ROOT, 'ae-side', 'headless', 'runner.jsx');
const HOST = join(ROOT, 'ae-side', 'cep-bridge', 'jsx', 'host.jsx');
const JOB = join(ROOT, '_work', 'headless', 'conc');
const TMP = mkdtempSync(join(tmpdir(), 'tk-conc-'));
mkdirSync(JOB, { recursive: true });
const NODE = process.execPath;
const SERVER = join(ROOT, 'core', 'dist', 'src', 'server.js');

const project = (tag) => join(JOB, `conc_${tag}.aep`);
const mkCmd = (name) => ({ commands: [{ type: 'command', id: 'c1', operation: 'comp.create', args: { name, width: 64, height: 64, frameRate: 25, duration: 1 } }] });

function bareRunner(tag, name) {
  const proj = project(tag);
  const cmd = join(JOB, `cmd_${tag}_${name}.json`);
  const out = join(JOB, `out_${tag}_${name}.json`);
  writeFileSync(cmd, JSON.stringify(mkCmd(name)), 'utf8');
  if (existsSync(out)) rmSync(out);
  const env = { ...process.env, AE_TK_HEADLESS_HOST: HOST, AE_TK_HEADLESS_CMD: cmd,
    AE_TK_HEADLESS_OUT: out, AE_TK_HEADLESS_PROJECT: proj };
  const t0 = Date.now();
  return new Promise((resolve) => {
    const c = spawn(AE, ['-noui', '-noerr', '-m', '-r', RUNNER], { env, cwd: ROOT, stdio: ['ignore', 'ignore', 'ignore'] });
    c.on('close', (rc) => resolve({ name, rc, ms: Date.now() - t0, out }));
  });
}

function mkServer(port) {
  const env = { ...process.env, AE_TK_BRIDGE_MODE: 'standalone', AE_TK_TRANSPORT: 'headless', MCP_AE_PORT: String(port),
    AE_TK_PORT_CANDIDATES: String(port), MCP_AE_CONFIG_PATH: join(TMP, `cfg-${port}.json`),
    AE_TK_EVENT_LOG: '0', AE_TK_HEADLESS_PROJECT: project('locked'), AE_TK_LOCK_DEBUG: process.env.AE_TK_LOCK_E2E_DEBUG === '1' ? '1' : '0' };
  const child = spawn(NODE, [SERVER], { env, cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = ''; const waiters = new Map(); let id = 1;
  child.stdout.on('data', (d) => { buf += d.toString(); const ps = buf.split('\n'); buf = ps.pop() || '';
    for (const l of ps) { if (!l.trim()) continue; let m; try { m = JSON.parse(l); } catch { continue; }
      if (m.id !== undefined && waiters.has(m.id)) { waiters.get(m.id)(m); waiters.delete(m.id); } } });
  child.stderr.on('data', (d) => { const t = d.toString().trim(); if (t.includes('[lock]')) console.log('   S'+port, t); });
  const req = (method, params) => new Promise((res, rej) => { const i = id++;
    const t = setTimeout(() => rej(new Error('timeout ' + method)), 240000);
    waiters.set(i, (m) => { clearTimeout(t); res(m); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: i, method, params }) + '\n'); });
  return { child, req,
    call: async (name, args) => JSON.parse((await req('tools/call', { name, arguments: args })).result.content[0].text),
    init: async () => { await req('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'conc', version: '1' } });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n'); } };
}

function readComps(proj, tag) {
  const cmd = join(JOB, `read_${tag}.json`), out = join(JOB, `readout_${tag}.json`);
  writeFileSync(cmd, JSON.stringify({ commands: [{ type: 'command', id: 'r', operation: 'project.items', args: {} }] }), 'utf8');
  if (existsSync(out)) rmSync(out);
  const env = { ...process.env, AE_TK_HEADLESS_HOST: HOST, AE_TK_HEADLESS_CMD: cmd,
    AE_TK_HEADLESS_OUT: out, AE_TK_HEADLESS_PROJECT: proj };
  return new Promise((resolve) => {
    const c = spawn(AE, ['-noui', '-noerr', '-m', '-r', RUNNER], { env, cwd: ROOT, stdio: ['ignore', 'ignore', 'ignore'] });
    c.on('close', () => { try { const d = JSON.parse(readFileSync(out, 'utf8')); resolve(d.results?.[0]?.result || []); } catch { resolve([]); } });
  });
}

// ---- A: no lock ----
const projA = project('nolock'); if (existsSync(projA)) rmSync(projA);
console.log('A) two bare runners, SAME session.aep, no lock ...');
const a = await Promise.all([bareRunner('nolock', 'NOLOCK_A'), bareRunner('nolock', 'NOLOCK_B')]);
console.log('   rc=', a.map((x) => x.rc).join(','), 'ms=', a.map((x) => x.ms).join(','));
const compsA = await readComps(projA, 'nolockA');
console.log('   comps after =', JSON.stringify(compsA.map((x) => x.name)));

// ---- B: with lock, two independent MCP servers ----
const projB = project('locked'); if (existsSync(projB)) rmSync(projB);
console.log('B) two independent MCP servers, SAME session.aep, with lock ...');
const s1 = mkServer(23801), s2 = mkServer(23802);
await Promise.all([s1.init(), s2.init()]);
const st1 = await s1.call('ae_status',{}), st2 = await s2.call('ae_status',{});
console.log('   s1 project =', st1.transport?.headless?.projectPath, '| mode =', st1.transport?.mode);
console.log('   s2 project =', st2.transport?.headless?.projectPath, '| mode =', st2.transport?.mode);
console.log('   expected  =', project('locked'), '| lock =', project('locked') + '.lock');
const t0 = Date.now();
const [r1, r2] = await Promise.all([
  s1.call('ae_do', { operations: [{ op: 'comp.create', args: { name: 'LOCKED_A', width: 64, height: 64, frameRate: 25, duration: 1 } }] }),
  s2.call('ae_do', { operations: [{ op: 'comp.create', args: { name: 'LOCKED_B', width: 64, height: 64, frameRate: 25, duration: 1 } }] }),
]);
console.log('   ok=', r1.results?.[0]?.ok, r2.results?.[0]?.ok, 'total_ms=', Date.now() - t0,
  '| errors=', JSON.stringify([r1.results?.[0]?.error?.code, r2.results?.[0]?.error?.code]));
const compsB = await readComps(projB, 'lockedB');
console.log('   comps after =', JSON.stringify(compsB.map((x) => x.name)));
s1.child.kill(); s2.child.kill();
console.log('LOCK_FILE_LEFT=', existsSync(projB + '.lock'));
const okA = compsA.length === 1; // control proves the hazard exists
const okB = compsB.some((x) => x.name === 'LOCKED_A') && compsB.some((x) => x.name === 'LOCKED_B');
const clean = !existsSync(projB + '.lock');
console.log('CONTROL_NO_LOCK_LOST_A_COMP =', okA);
console.log('LOCK_FILE_CLEANED_UP =', clean);
console.log('VERDICT', okB && clean ? 'PASS (lock works, both comps present)' : 'FAIL (investigate)');
process.exit(okB && clean ? 0 : 1);

#!/usr/bin/env node
// Regression for P2: the headless runner's trailing save MUST persist edits to
// the .aep on disk for BOTH entry points in runner.jsx:
//   case A: app.newProject()   (target .aep does not exist yet)
//   case B: app.open(copy)     (target .aep already exists -> the 27 MB
//                               "existing session" shape where save(pf) went
//                               to itself and was skipped)
// Each case: create a comp in one AfterFX.com process, record .aep size/mtime,
// then read the comp back in a SEPARATE process via project.items.
//
// SAFETY: DO NOT run while the GUI After Effects is open. The guard below
// aborts with exit 2 if AfterFX.exe is running (or cannot be probed), because
// -noui -m -r can otherwise be delivered into the user's real 11 GB project.
// Deliberately NOT wired into npm test / qa-full. All temp paths are absolute
// and pure ASCII (AE 27.0 aborts -noui scripts with non-ASCII paths/args).
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(dirname(fileURLToPath(import.meta.url))));
const RUNNER = join(ROOT, 'ae-side', 'headless', 'runner.jsx');
const HOST = join(ROOT, 'ae-side', 'cep-bridge', 'jsx', 'host.jsx');
const WORK = join(ROOT, '_work', 'headless', 'save-e2e');
const AE_BIN = process.env.AE_TK_AFTERFX || [
  'C:/Program Files/Adobe/Adobe After Effects 2027/Support Files/AfterFX.com',
  'C:/Program Files/Adobe/Adobe After Effects 2025/Support Files/AfterFX.com',
].find((p) => existsSync(p)) || '';

function fail(msg, code = 1) {
  console.error(`[GUARD] ${msg}`);
  process.exit(code);
}

// --- guard: never deliver -noui -m -r into a running GUI AE -----------------
function probeAe() {
  const isWin = process.platform === 'win32';
  const p = isWin
    ? { file: 'tasklist', args: ['/FI', 'IMAGENAME eq AfterFX.exe', '/NH'] }
    : { file: 'pgrep', args: ['-f', 'AfterFX'] };
  const r = spawnSync(p.file, p.args, { encoding: 'utf8', timeout: 20000, windowsHide: true });
  if (r.error) return { running: null, why: r.error.message };
  const so = String(r.stdout || '');
  if (isWin) return { running: /AfterFX\.exe/i.test(so), why: '' };
  if (r.status === 1) return { running: false, why: '' }; // pgrep: no match
  if (r.status === 0) return { running: so.trim().length > 0, why: '' };
  return { running: null, why: `probe exit=${r.status}` };
}
const g = probeAe();
if (g.running !== false) {
  fail('AfterFX.exe appears to be running (or the process probe failed: ' +
    `${g.why || 'detected'}). Close the GUI After Effects before running this ` +
    'regression, otherwise -noui -m -r may land in your real project. ' +
    'Verify tasklist/pgrep availability and retry.', 2);
}
if (!/^[\x20-\x7E]+$/.test(WORK)) fail(`temporary path is not pure ASCII: ${WORK}`, 2);
for (const [name, p] of [['AfterFX.com', AE_BIN], ['runner.jsx', RUNNER], ['host.jsx', HOST]]) {
  if (!p || !existsSync(p)) fail(`missing ${name}: ${p || '(not found)'}`, 2);
}
mkdirSync(WORK, { recursive: true });

// --- one runner.jsx invocation = one short-lived AE process -----------------
function stat(p) {
  try { const s = statSync(p); return { exists: true, size: s.size, mtimeMs: s.mtimeMs }; }
  catch { return { exists: false, size: 0, mtimeMs: 0 }; }
}
function runJob(projPath, commands, tag) {
  const job = mkdtempSync(join(WORK, `job-${tag}-`));
  const cmdPath = join(job, 'cmd.json');
  const outPath = join(job, 'out.json');
  writeFileSync(cmdPath, JSON.stringify({
    commands: commands.map((c, i) => ({ type: 'command', id: `${tag}_${i}`, operation: c.op, args: c.args || {} })),
  }), 'utf8');
  const env = {
    ...process.env,
    AE_TK_HEADLESS_HOST: HOST,
    AE_TK_HEADLESS_CMD: cmdPath,
    AE_TK_HEADLESS_OUT: outPath,
    AE_TK_HEADLESS_PROJECT: projPath,
  };
  const r = spawnSync(AE_BIN, ['-noui', '-noerr', '-m', '-r', RUNNER], {
    env, cwd: ROOT, encoding: 'utf8', timeout: 240000, windowsHide: true,
  });
  let out = null;
  try { out = JSON.parse(readFileSync(outPath, 'utf8')); } catch { /* no result file */ }
  return { code: r.status, out, stderr: String(r.stderr || '').slice(-300) };
}

const results = [];
function check(id, ok, detail) {
  results.push({ id, status: ok ? 'PASS' : 'FAIL', detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${id} - ${detail}`);
}
const changed = (a, b) => a.size !== b.size || a.mtimeMs !== b.mtimeMs;
const saveChanged = (s) => !!s && (Number(s.after?.length) > Number(s.before?.length)
  || s.after?.modified !== s.before?.modified);
const dirtyReadable = (v) => v === true || v === false;
const uniq = `SAVE_E2E_${Date.now()}`;

// --- case A: app.newProject() start -----------------------------------------
const caseA = join(WORK, `case_a_${uniq}.aep`);
const compA = `COMP_A_${uniq}`;
const beforeA = stat(caseA);
const jobA1 = runJob(caseA, [{ op: 'comp.create', args: { name: compA, width: 320, height: 180, duration: 2, frameRate: 25 } }], 'a1');
const afterA = stat(caseA);
const jobA2 = runJob(caseA, [{ op: 'project.items', args: {} }], 'a2');
const readA = jobA2.out?.results?.[0]?.result || [];
check('A0_runner_ok', jobA1.out?.ok === true,
  `ok=${jobA1.out?.ok} rc=${jobA1.code} err=${jobA1.out?.error?.message || '-'}`);
check('A1_file_created', afterA.exists && afterA.size > 0,
  `exists=${afterA.exists} size=${beforeA.size}->${afterA.size}`);
check('A2_disk_changed', changed(beforeA, afterA),
  `size=${beforeA.size}->${afterA.size} mtimeMs=${beforeA.mtimeMs}->${afterA.mtimeMs}`);
check('A3_save_probe', jobA1.out?.save?.ok === true && jobA1.out?.save?.response?.ok === true,
  `save.ok=${jobA1.out?.save?.ok} before.length=${jobA1.out?.save?.before?.length} after.length=${jobA1.out?.save?.after?.length}`);
check('A4_results_shape', Array.isArray(jobA1.out?.results) && jobA1.out.results.length === 1,
  `results.length=${jobA1.out?.results?.length} (synthetic save must not append)`);
check('A5_cross_process_readback', readA.some((x) => x && x.name === compA),
  `found=${readA.some((x) => x && x.name === compA)} items=${readA.length}`);
check('A6_readonly_still_ok', jobA2.out?.ok === true, `ok=${jobA2.out?.ok}`);
const sA = jobA1.out?.save;
check('A7_dirty_before_write', !dirtyReadable(sA?.dirtyBefore) || sA.dirtyBefore === true,
  `dirtyBefore=${String(sA?.dirtyBefore)} (null/undefined = dirty unreadable, skipped)`);
check('A8_save_self_attestation', sA?.unchanged === false && saveChanged(sA) && sA?.ok === true,
  `unchanged=${sA?.unchanged} length=${sA?.before?.length}->${sA?.after?.length} modified=${sA?.before?.modified}->${sA?.after?.modified} save.ok=${sA?.ok}`);
check('A9_readonly_warning_only', jobA2.out?.ok === true && jobA2.out?.save?.ok === true,
  `ok=${jobA2.out?.ok} save.ok=${jobA2.out?.save?.ok} unchanged=${jobA2.out?.save?.unchanged} (warning must not fail a read-only op)`);

// --- case B: app.open(existing .aep copy) start, the P2 repro ---------------
const caseB = join(WORK, `case_b_${uniq}.aep`);
const caseBReady = existsSync(caseA);
if (caseBReady) copyFileSync(caseA, caseB);
const compB = `COMP_B_${uniq}`;
const beforeB = stat(caseB);
check('B0_existing_aep_copy', caseBReady && beforeB.exists && beforeB.size > 0,
  `copied=${caseBReady} size=${beforeB.size}`);
const jobB1 = runJob(caseB, [{ op: 'comp.create', args: { name: compB, width: 640, height: 360, duration: 2, frameRate: 25 } }], 'b1');
const afterB = stat(caseB);
const jobB2 = runJob(caseB, [{ op: 'project.items', args: {} }], 'b2');
const readB = jobB2.out?.results?.[0]?.result || [];
check('B1_runner_ok', jobB1.out?.ok === true,
  `ok=${jobB1.out?.ok} rc=${jobB1.code} err=${jobB1.out?.error?.message || '-'}`);
check('B2_disk_changed', changed(beforeB, afterB),
  `size=${beforeB.size}->${afterB.size} mtimeMs=${beforeB.mtimeMs}->${afterB.mtimeMs}`);
check('B3_save_probe', jobB1.out?.save?.ok === true && jobB1.out?.save?.response?.ok === true,
  `before.length=${jobB1.out?.save?.before?.length} after.length=${jobB1.out?.save?.after?.length} dirtyBefore=${jobB1.out?.save?.dirtyBefore} dirtyAfter=${jobB1.out?.save?.dirtyAfter}`);
check('B4_results_shape', Array.isArray(jobB1.out?.results) && jobB1.out.results.length === 1,
  `results.length=${jobB1.out?.results?.length}`);
check('B5_cross_process_readback', readB.some((x) => x && x.name === compB),
  `found=${readB.some((x) => x && x.name === compB)} items=${readB.length}`);
check('B6_readonly_still_ok', jobB2.out?.ok === true, `ok=${jobB2.out?.ok}`);
const sB = jobB1.out?.save;
check('B7_dirty_before_write', !dirtyReadable(sB?.dirtyBefore) || sB.dirtyBefore === true,
  `dirtyBefore=${String(sB?.dirtyBefore)} (null/undefined = dirty unreadable, skipped)`);
check('B8_save_self_attestation', sB?.unchanged === false && saveChanged(sB) && sB?.ok === true,
  `unchanged=${sB?.unchanged} length=${sB?.before?.length}->${sB?.after?.length} modified=${sB?.before?.modified}->${sB?.after?.modified} hadEdits=${sB?.hadEdits} stillDirty=${sB?.stillDirty} save.ok=${sB?.ok}`);
check('B9_readonly_warning_only', jobB2.out?.ok === true && jobB2.out?.save?.ok === true,
  `ok=${jobB2.out?.ok} save.ok=${jobB2.out?.save?.ok} unchanged=${jobB2.out?.save?.unchanged}`);

// --- measured numbers + PASS/FAIL -------------------------------------------
const pass = results.filter((r) => r.status === 'PASS').length;
const failN = results.filter((r) => r.status === 'FAIL').length;
writeFileSync(join(WORK, `results_${uniq}.json`), JSON.stringify({
  date: new Date().toISOString(), aeBin: AE_BIN,
  caseA: { path: caseA, before: beforeA, after: afterA, save: jobA1.out?.save ?? null },
  caseB: { path: caseB, before: beforeB, after: afterB, save: jobB1.out?.save ?? null },
  results, summary: { PASS: pass, FAIL: failN },
}, null, 2), 'utf8');
console.log(`MEASURED caseA size=${beforeA.size}->${afterA.size} mtimeMs=${beforeA.mtimeMs}->${afterA.mtimeMs}`);
console.log(`MEASURED caseB size=${beforeB.size}->${afterB.size} mtimeMs=${beforeB.mtimeMs}->${afterB.mtimeMs}`);
console.log(`SUMMARY {"PASS":${pass},"FAIL":${failN}}`);
process.exit(failN ? 1 : 0);

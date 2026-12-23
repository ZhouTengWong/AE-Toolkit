// P2-b offline tests: render job disk persistence.
// NEVER spawns aerender and never needs After Effects. Exercises the exported
// pure persistence helpers plus LocalExecutor.render.status against seeded JSON.
// Imports the compiled dist artifact (built by `npm run build`), matching the
// style of render-args.test.mjs / headless.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const CORE = dirname(dirname(fileURLToPath(import.meta.url)));
const BASE = mkdtempSync(join(tmpdir(), 'ae-toolkit-render-jobs-'));
// Isolate the executor from the real ~/.after-effects-mcp BEFORE importing dist.
process.env.AE_TK_RENDER_JOB_DIR = BASE;

const {
  renderJobFilePath, persistRenderJob, loadRenderJobIndex, LocalExecutor,
} = await import('../dist/src/local.js');

/** Each test gets its own dir; the env override is restored afterwards. */
function withDir(t, label) {
  const dir = mkdtempSync(join(tmpdir(), `ae-toolkit-rj-${label}-`));
  const saved = process.env.AE_TK_RENDER_JOB_DIR;
  process.env.AE_TK_RENDER_JOB_DIR = dir;
  t.after(() => {
    if (saved === undefined) delete process.env.AE_TK_RENDER_JOB_DIR;
    else process.env.AE_TK_RENDER_JOB_DIR = saved;
  });
  return dir;
}

function makeRecord(jobId, startedAt, overrides = {}) {
  return {
    jobId, pid: 4321, startedAt, finishedAt: null, status: 'exited', exitCode: 0,
    command: ['aerender.exe', '-project', 'C:/proj/main.aep'],
    warnings: ['RQINDEX_DEFAULTED'], lines: ['line-1', 'line-2'],
    projectPath: 'C:/proj/main.aep', ...overrides,
  };
}

function jsonFiles(dir) {
  return readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
}

// --- 1. pure path guard -----------------------------------------------------

test('renderJobFilePath: 8 lowercase hex -> <dir>/<id>.json', () => {
  for (const id of ['a1b2c3d4', '00000000', 'deadbeef', '01234567']) {
    assert.equal(renderJobFilePath('/some/dir', id), join('/some/dir', `${id}.json`));
  }
  assert.equal(renderJobFilePath(BASE, 'cafebabe'), join(BASE, 'cafebabe.json'));
});

test('renderJobFilePath: traversal / wrong length / uppercase / empty -> null', () => {
  for (const bad of [
    '../evil', 'abcdefg1', 'ABCDEF12', '', 'a1b2c3d', 'a1b2c3d45',
    'a/b', 'a1b2c3d4.json', 'zzzzzzzz', '..', '12345678/evil', '..\\evil',
    ' 1234567', 'a1b2c3d4.tmp',
  ]) {
    assert.equal(renderJobFilePath(BASE, bad), null, `jobId=${JSON.stringify(bad)} must be rejected`);
  }
});

// --- 2. atomic persistence helper ------------------------------------------

test('persistRenderJob: atomic write, parseable JSON, no leftover .tmp, no proc', (t) => {
  const dir = withDir(t, 'atomic');
  const rec = makeRecord('1111aaaa', 1000);
  const r = persistRenderJob(dir, rec);
  assert.equal(r.ok, true, r.error || '');
  assert.equal(r.path, join(dir, '1111aaaa.json'));
  const file = join(dir, '1111aaaa.json');
  assert.equal(existsSync(file), true, '<jobId>.json exists');
  const parsed = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(parsed, rec, 'disk record equals the whitelisted record');
  assert.equal('proc' in parsed, false, 'ChildProcess must never be serialized');
  for (const k of ['jobId', 'pid', 'startedAt', 'finishedAt', 'status', 'exitCode', 'command', 'warnings', 'lines', 'projectPath']) {
    assert.ok(k in parsed, `missing persisted field ${k}`);
  }
  assert.equal(existsSync(`${file}.tmp`), false, '<jobId>.json.tmp must not linger');
  assert.equal(readdirSync(dir).filter((f) => f.endsWith('.tmp')).length, 0);
  assert.equal(existsSync(CORE), true, 'sanity: dist import resolved from core/');
});

test('persistRenderJob: caps lines at MAX_LOG_LINES (200) and drops extra fields', (t) => {
  const dir = withDir(t, 'cap');
  const rec = makeRecord('2222bbbb', 2000, {
    lines: Array.from({ length: 260 }, (_, i) => `L${i}`),
    proc: { pid: 999, shouldNotSerialize: true },
  });
  const r = persistRenderJob(dir, rec);
  assert.equal(r.ok, true, r.error || '');
  const parsed = JSON.parse(readFileSync(join(dir, '2222bbbb.json'), 'utf8'));
  assert.equal(parsed.lines.length, 200);
  assert.equal(parsed.lines[0], 'L60', 'keeps the NEWEST 200 lines');
  assert.equal(parsed.lines[199], 'L259');
  assert.equal('proc' in parsed, false, 'whitelist excludes non-record fields');
});

test('persistRenderJob: re-writing one jobId overwrites atomically', (t) => {
  const dir = withDir(t, 'overwrite');
  assert.equal(persistRenderJob(dir, makeRecord('3333cccc', 3000, { status: 'running' })).ok, true);
  assert.equal(persistRenderJob(dir, makeRecord('3333cccc', 3000, { status: 'exited', exitCode: 0, finishedAt: 3500 })).ok, true);
  assert.deepEqual(jsonFiles(dir), ['3333cccc.json'], 'still exactly one file');
  const parsed = JSON.parse(readFileSync(join(dir, '3333cccc.json'), 'utf8'));
  assert.equal(parsed.status, 'exited');
  assert.equal(parsed.finishedAt, 3500);
  assert.equal(readdirSync(dir).filter((f) => f.endsWith('.tmp')).length, 0);
});

test('persistRenderJob: invalid jobId creates NO file and NO directory', (t) => {
  const parent = mkdtempSync(join(tmpdir(), 'ae-toolkit-rj-invalid-'));
  const dir = join(parent, 'nested-not-created');
  for (const bad of ['../evil', 'ABCDEF12', '', 'abcdefg1']) {
    const r = persistRenderJob(dir, makeRecord(bad, 1000));
    assert.equal(r.ok, false, `jobId=${JSON.stringify(bad)} must be refused`);
    assert.match(r.error || '', /invalid jobId/);
  }
  assert.equal(existsSync(dir), false, 'mkdirSync must not run for an invalid jobId');
  assert.deepEqual(readdirSync(parent), [], 'parent dir stays empty');
});

test('persistRenderJob: a disk failure is reported, never thrown', (t) => {
  const dir = withDir(t, 'fail');
  const blocker = join(dir, 'not-a-dir');
  writeFileSync(blocker, 'x', 'utf8');
  const fakeDir = join(blocker, 'render-jobs'); // mkdir under a regular file -> ENOTDIR/EEXIST
  let r;
  assert.doesNotThrow(() => { r = persistRenderJob(fakeDir, makeRecord('9999eeee', 1000)); });
  assert.equal(r.ok, false);
  assert.ok(r.error && r.error.length > 0, 'error message is captured');
  assert.equal(existsSync(join(fakeDir, '9999eeee.json')), false);
  assert.equal(existsSync(join(fakeDir, '9999eeee.json.tmp')), false, 'tmp cleaned up');
});

// --- 3. history index -------------------------------------------------------

test('loadRenderJobIndex: missing dir / empty dir -> [] without throwing', (t) => {
  const dir = withDir(t, 'empty');
  assert.deepEqual(loadRenderJobIndex(join(dir, 'no-such-subdir')), []);
  assert.deepEqual(loadRenderJobIndex(dir), []);
});

test('loadRenderJobIndex: corrupt JSON / .tmp / bad names skipped per-file', (t) => {
  const dir = withDir(t, 'corrupt');
  writeFileSync(join(dir, 'deadbeef.json'), '{ this is not json', 'utf8');
  writeFileSync(join(dir, 'cafebabe.json'), 'null', 'utf8');
  writeFileSync(join(dir, 'b0000001.json'), JSON.stringify({ startedAt: 'nope' }), 'utf8'); // bad startedAt
  writeFileSync(join(dir, 'feedface.json.tmp'), JSON.stringify(makeRecord('feedface', 9999)), 'utf8');
  writeFileSync(join(dir, 'evil.json'), JSON.stringify(makeRecord('evil', 8888)), 'utf8');       // 4-char id
  writeFileSync(join(dir, 'ABCD1234.json'), JSON.stringify(makeRecord('ABCD1234', 7777)), 'utf8'); // uppercase id
  const good = persistRenderJob(dir, makeRecord('4444dddd', 5000));
  assert.equal(good.ok, true, good.error || '');
  const idx = loadRenderJobIndex(dir);
  assert.equal(idx.length, 1, 'only the one valid 8-hex .json is indexed');
  assert.equal(idx[0].jobId, '4444dddd');
  assert.equal(idx[0].fromDisk, true);
});

test('loadRenderJobIndex: newest-first by startedAt, capped at 20 rows', (t) => {
  const dir = withDir(t, 'index');
  for (let i = 1; i <= 25; i += 1) {
    const id = i.toString(16).padStart(8, '0');
    const r = persistRenderJob(dir, makeRecord(id, 1000 + i * 100, { exitCode: i }));
    assert.equal(r.ok, true, r.error || '');
  }
  const idx = loadRenderJobIndex(dir);
  assert.equal(idx.length, 20, 'history capped at 20');
  assert.equal(idx[0].startedAt, 3500, 'newest first (i=25)');
  assert.equal(idx[19].startedAt, 1600, 'oldest kept (i=6)');
  for (let i = 1; i < idx.length; i += 1) {
    assert.ok(idx[i - 1].startedAt > idx[i].startedAt, 'strict descending order');
  }
  for (const row of idx) {
    assert.deepEqual(Object.keys(row).sort(), ['exitCode', 'fromDisk', 'jobId', 'startedAt', 'status']);
    assert.equal(row.fromDisk, true);
    assert.equal(row.status, 'exited');
    assert.equal(typeof row.exitCode, 'number');
  }
});

// --- 4. render.status behavior (backward compatible + disk fallback) --------

test('render.status(no jobId): keeps jobs[] and appends history[]', async (t) => {
  const dir = withDir(t, 'status-list');
  for (const [id, at] of [['5555eeee', 1000], ['6666ffff', 3000], ['7777aaaa', 2000]]) {
    assert.equal(persistRenderJob(dir, makeRecord(id, at)).ok, true);
  }
  const ex = new LocalExecutor({});
  const res = await ex.execute('local.render.status', {});
  assert.ok(Array.isArray(res.jobs), 'legacy jobs[] must be preserved');
  assert.equal(res.jobs.length, 0);
  assert.ok(Array.isArray(res.history));
  assert.deepEqual(res.history.map((h) => h.startedAt), [3000, 2000, 1000], 'newest first');
  assert.ok(res.history.every((h) => h.fromDisk === true));
});

test('render.status(jobId): memory miss -> disk record, elapsedMs from finishedAt', async (t) => {
  const dir = withDir(t, 'status-disk');
  assert.equal(persistRenderJob(dir, makeRecord('abcd1234', 1000, {
    finishedAt: 4000, status: 'exited', exitCode: 0,
    lines: ['a', 'b', 'c'], command: ['aerender', '-project', 'P'],
    warnings: ['W1'], projectPath: 'C:/proj/main.aep',
  })).ok, true);
  const ex = new LocalExecutor({});
  const res = await ex.execute('local.render.status', { jobId: 'abcd1234' });
  assert.equal(res.persisted, true);
  assert.equal(res.fromDisk, true);
  assert.equal(res.elapsedMs, 3000, 'finishedAt - startedAt, NOT Date.now() - startedAt');
  assert.equal(res.jobId, 'abcd1234');
  assert.equal(res.pid, 4321);
  assert.equal(res.status, 'exited');
  assert.equal(res.exitCode, 0);
  assert.deepEqual(res.command, ['aerender', '-project', 'P']);
  assert.deepEqual(res.logTail, ['a', 'b', 'c']);
  assert.equal(res.logLines, 3);
  assert.equal(res.startedAt, 1000);
  assert.equal(res.finishedAt, 4000);
  assert.deepEqual(res.warnings, ['W1']);
  assert.equal(res.projectPath, 'C:/proj/main.aep');
});

test('render.status(jobId): finishedAt=null -> elapsedMs uses Date.now()', async (t) => {
  const dir = withDir(t, 'status-running');
  const startedAt = Date.now() - 1234;
  assert.equal(persistRenderJob(dir, makeRecord('abcd1235', startedAt, { finishedAt: null, status: 'running' })).ok, true);
  const ex = new LocalExecutor({});
  const res = await ex.execute('local.render.status', { jobId: 'abcd1235' });
  assert.equal(res.fromDisk, true);
  assert.ok(Math.abs(res.elapsedMs - (Date.now() - startedAt)) < 100, `elapsedMs=${res.elapsedMs}`);
});

test('render.status(jobId): both memory and disk miss -> JOB_NOT_FOUND, unchanged code/message', async (t) => {
  const dir = withDir(t, 'status-missing');
  const ex = new LocalExecutor({});
  await assert.rejects(
    () => ex.execute('local.render.status', { jobId: 'cafebabe' }),
    (e) => e && e.code === 'JOB_NOT_FOUND' && e.message === 'Unknown render jobId: cafebabe',
  );
});

test('render.status(jobId): invalid id -> JOB_NOT_FOUND, never touches the filesystem', async (t) => {
  const dir = withDir(t, 'status-invalid');
  assert.equal(persistRenderJob(dir, makeRecord('8888bbbb', 1000)).ok, true);
  const before = jsonFiles(dir);
  const ex = new LocalExecutor({});
  for (const bad of ['../evil', 'ABCDEFGH', 'a/b', '', '123456789', 'abcdefg1']) {
    await assert.rejects(
      () => ex.execute('local.render.status', { jobId: bad }),
      (e) => e && e.code === 'JOB_NOT_FOUND' && e.message === `Unknown render jobId: ${bad}`,
      `jobId=${JSON.stringify(bad)} must fail closed`,
    );
    assert.equal(renderJobFilePath(dir, bad), null, 'guard rejects before path join');
  }
  assert.deepEqual(jsonFiles(dir), before, 'no file created or changed');
  assert.equal(existsSync(join(dirname(dir), 'evil.json')), false, 'no directory traversal escape');
  assert.equal(readdirSync(dir).filter((f) => f.endsWith('.tmp')).length, 0);
});

test('render.status(jobId): in-memory job keeps every legacy field, persisted reflects disk', async (t) => {
  const dir = withDir(t, 'status-memory');
  const ex = new LocalExecutor({});
  // Test seam: TS `private` compiles to a plain field, so we can seed the
  // in-memory Map offline instead of spawning a real aerender process.
  assert.ok(ex.jobs instanceof Map, 'in-memory job registry is reachable for seeding');
  const job = (id) => ({
    jobId: id, pid: 77, startedAt: Date.now() - 500, finishedAt: null, status: 'running',
    exitCode: null, command: ['aerender'], warnings: [], lines: ['tail'], projectPath: 'P',
  });
  ex.jobs.set('a1a1aaaa', job('a1a1aaaa'));
  ex.jobs.set('b2b2bbbb', job('b2b2bbbb'));
  assert.equal(persistRenderJob(dir, makeRecord('a1a1aaaa', 1000)).ok, true); // only one on disk

  const withFile = await ex.execute('local.render.status', { jobId: 'a1a1aaaa' });
  assert.equal(withFile.persisted, true);
  assert.equal(withFile.fromDisk, undefined, 'in-memory hits are NOT marked fromDisk');
  for (const k of ['jobId', 'pid', 'status', 'exitCode', 'elapsedMs', 'command', 'logTail', 'logLines']) {
    assert.ok(k in withFile, `legacy field ${k} preserved`);
  }
  assert.equal('proc' in withFile, false, 'proc never leaks into the response');

  const noFile = await ex.execute('local.render.status', { jobId: 'b2b2bbbb' });
  assert.equal(noFile.persisted, false, 'no disk file -> persisted:false');

  const list = await ex.execute('local.render.status', {});
  assert.equal(list.jobs.length, 2, 'jobs[] still reflects live in-memory jobs');
  assert.equal(list.history.length, 1, 'history[] reflects only disk jobs');
  assert.equal(list.history[0].jobId, 'a1a1aaaa');
});

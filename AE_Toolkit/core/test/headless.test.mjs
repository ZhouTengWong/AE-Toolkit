// Offline tests for the headless transport. No After Effects process is started:
// these exercise transport selection, the UI-only reject list, idempotency and
// asset validation only. Real -noui execution is covered by docs/HEADLESS_TRANSPORT.md.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, existsSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';

const CORE = dirname(dirname(fileURLToPath(import.meta.url)));
const ROOT = dirname(CORE);
const TMP = mkdtempSync(join(tmpdir(), 'ae-toolkit-headless-'));
after(() => rmSync(TMP, { recursive: true, force: true }));
process.env.MCP_AE_CONFIG_PATH = join(TMP, 'config.json');
process.env.AE_TK_EVENT_LOG = '0';
const { readTransport, UI_ONLY_OPS, HeadlessExecutor, promoteRecoveryFile } = await import('../dist/src/headless.js');
const runnerSource = readFileSync(join(ROOT, 'ae-side', 'headless', 'runner.jsx'), 'utf8');
const hostSource = readFileSync(join(ROOT, 'ae-side', 'cep-bridge', 'jsx', 'host.jsx'), 'utf8');

function createFixture() {
  const root = mkdtempSync(join(TMP, 'fixture-'));
  const fakeBin = join(root, 'fake-AfterFX.com');
  writeFileSync(fakeBin, 'unused executable fixture');
  for (const relative of ['ae-side/headless/runner.jsx', 'ae-side/cep-bridge/jsx/host.jsx']) {
    const asset = join(root, relative);
    mkdirSync(dirname(asset), { recursive: true });
    writeFileSync(asset, 'unused script fixture');
  }
  return { root, aeBin: fakeBin, transport: 'headless' };
}

test('readTransport: auto default, live/headless explicit, junk -> auto', () => {
  const saved = process.env.AE_TK_TRANSPORT;
  delete process.env.AE_TK_TRANSPORT; assert.equal(readTransport(), 'auto');
  process.env.AE_TK_TRANSPORT = 'live'; assert.equal(readTransport(), 'live');
  process.env.AE_TK_TRANSPORT = 'HEADLESS'; assert.equal(readTransport(), 'headless');
  process.env.AE_TK_TRANSPORT = 'nonsense'; assert.equal(readTransport(), 'auto');
  if (saved === undefined) delete process.env.AE_TK_TRANSPORT; else process.env.AE_TK_TRANSPORT = saved;
});

test('UI_ONLY_OPS contains raw eval and blocking render', () => {
  assert.ok(UI_ONLY_OPS.has('script.execute'));
  assert.ok(UI_ONLY_OPS.has('render.start'));
  assert.ok(!UI_ONLY_OPS.has('project.info'));
  assert.ok(!UI_ONLY_OPS.has('effect.add'), 'effect.add was verified working under -noui');
});

test('transport=live disables the headless fallback', () => {
  const ex = new HeadlessExecutor({ ...createFixture(), transport: 'live' });
  assert.equal(ex.status.enabled, false);
  assert.match(ex.status.reason || '', /AE_TK_TRANSPORT=live/);
});

test('missing AE binary -> HEADLESS_UNAVAILABLE, no spawn', async () => {
  const ex = new HeadlessExecutor({ transport: 'auto', root: TMP, aeBin: join(TMP, 'no-such-AfterFX.com'), projectPath: join(TMP, 's.aep') });
  assert.equal(ex.status.enabled, false);
  await assert.rejects(() => ex.execute('project.info', {}), (e) => e.code === 'HEADLESS_UNAVAILABLE');
});

test('UI-only op rejected BEFORE any spawn attempt', async () => {
  const ex = new HeadlessExecutor({ transport: 'auto', root: TMP, aeBin: join(TMP, 'no-such-AfterFX.com'), projectPath: join(TMP, 's.aep') });
  await assert.rejects(() => ex.execute('script.execute', { script: 'app.newProject()' }), (e) => e.code === 'OP_REQUIRES_UI');
});

test('P5: atomic:true is fail-closed on the headless path BEFORE any spawn', async () => {
  // host.jsx batch.execute would call app.executeCommand(16) (Edit > Undo) on
  // failure; that GUI menu command is unavailable under -noui and community
  // reports show it can abort a headless AE process. Guard sits at the real
  // execution path, so the explicit headless mode is covered (auto never falls back).
  const ex = new HeadlessExecutor({ transport: 'auto', root: TMP, aeBin: join(TMP, 'no-such-AfterFX.com'), projectPath: join(TMP, 's.aep') });
  await assert.rejects(
    () => ex.execute('batch.execute', { commands: [{ operation: 'comp.create', args: {} }], atomic: true }),
    (e) => e.code === 'ATOMIC_UNSUPPORTED_HEADLESS' && /executeCommand\(16\)/.test(e.message),
  );
});

test('P5: atomic:false / non-batch ops are NOT blocked by the new guard', async () => {
  const ex = new HeadlessExecutor({ transport: 'auto', root: TMP, aeBin: join(TMP, 'no-such-AfterFX.com'), projectPath: join(TMP, 's.aep') });
  // Falls through to the pre-existing HEADLESS_UNAVAILABLE (missing aeBin),
  // proving the atomic guard did not swallow ordinary calls.
  await assert.rejects(
    () => ex.execute('batch.execute', { commands: [], atomic: false }),
    (e) => e.code === 'HEADLESS_UNAVAILABLE',
  );
  await assert.rejects(() => ex.execute('project.info', {}), (e) => e.code === 'HEADLESS_UNAVAILABLE');
});

test('runner.jsx rejects raw eval itself (defense in depth)', () => {
  assert.match(runnerSource, /RAW_SCRIPT_DISABLED/);
  assert.match(runnerSource, /script\.execute/);
  // The runner must be pure ASCII: AE 27.0 -noui aborts on non-ASCII source.
  const buf = Buffer.from(runnerSource, 'utf8');
  assert.ok(buf.every((b) => b < 128), 'runner.jsx contains non-ASCII bytes');
});

test('same-project callers recheck signatures after acquiring the shared lock', async (t) => {
  const fixture = createFixture();
  const projectPath = join(fixture.root, 'session.aep');
  const first = new HeadlessExecutor({ ...fixture, projectPath });
  const second = new HeadlessExecutor({ ...createFixture(), projectPath });
  let dispatchEntered, releaseDispatch;
  const entered = new Promise((resolve) => { dispatchEntered = resolve; });
  const release = new Promise((resolve) => { releaseDispatch = resolve; });
  t.mock.method(first, 'executeLocked', async () => {
    dispatchEntered();
    await release;
    return { compId: 42 };
  });
  const secondRun = t.mock.method(second, 'executeLocked', async () => assert.fail('duplicate edits must not execute'));
  const key = { idempotencyKey: 'edit' };
  const running = first.execute('comp.create', { name: 'A', options: { a: 1, b: [2, 3] } }, 1000, key);
  await entered;
  const duplicate = second.execute('comp.create', { options: { b: [2, 3], a: 1 }, name: 'A' }, 1000, key);
  await new Promise((res) => setImmediate(res));
  releaseDispatch();
  assert.deepEqual(await Promise.all([running, duplicate]), [{ compId: 42 }, { compId: 42 }]);
  await assert.rejects(second.execute('comp.create', { name: 'A', options: { a: 1, b: [3, 2] } }, 1000, key), { code: 'IDEMPOTENCY_CONFLICT' });
  await assert.rejects(second.execute('comp.duplicate', { name: 'A', options: { a: 1, b: [2, 3] } }, 1000, key), { code: 'IDEMPOTENCY_CONFLICT' });
  assert.equal(secondRun.mock.callCount(), 0);
});

test('ledger isolates different projects and preserves ambiguous attempts through unkeyed reads', async (t) => {
  const fixture = createFixture();
  const projectPath = join(fixture.root, 'one.aep');
  const first = new HeadlessExecutor({ ...fixture, projectPath });
  const second = new HeadlessExecutor({ ...fixture, projectPath: join(fixture.root, 'two.aep') });
  const key = { idempotencyKey: 'edit' };
  const firstRun = t.mock.method(first, 'executeLocked', async (operation) => {
    if (operation === 'comp.create') throw new Error('simulated loss of runner response');
    return { comps: [] };
  });
  t.mock.method(second, 'executeLocked', async () => ({ compId: 17 }));
  await assert.rejects(first.execute('comp.create', { name: 'A' }, 1000, key), /simulated loss/);
  assert.deepEqual(await first.execute('comp.list', {}), { comps: [] });
  assert.deepEqual(await second.execute('comp.create', { name: 'B' }, 1000, key), { compId: 17 });

  const restarted = new HeadlessExecutor({ ...fixture, projectPath });
  const restartedRun = t.mock.method(restarted, 'executeLocked', async () => assert.fail('ambiguous edits must not execute'));
  await assert.rejects(restarted.execute('comp.create', { name: 'A' }, 1000, key), { code: 'HEADLESS_IDEM_AMBIGUOUS' });
  await assert.rejects(restarted.execute('comp.create', { name: 'B' }, 1000, key), { code: 'IDEMPOTENCY_CONFLICT' });
  assert.equal(firstRun.mock.callCount(), 2);
  assert.equal(restartedRun.mock.callCount(), 0);
});

test('headless receipts retain signatures when old result bodies expire', async (t) => {
  const fixture = createFixture();
  const projectPath = join(fixture.root, 'ledger.aep');
  const executor = new HeadlessExecutor({ ...fixture, projectPath });
  const records = Array.from({ length: 129 }, (_, i) => [String(i), { signature: 'a'.repeat(64), result: { id: i } }]);
  executor.saveIdempotency(new Map(records));
  const saved = JSON.parse(readFileSync(projectPath + '.tk-idem.json', 'utf8')).records;
  assert.equal(saved.length, 129);
  assert.deepEqual(saved[0], ['0', { signature: 'a'.repeat(64) }]);
  assert.equal(saved[1][1].result.id, 1);
  const run = t.mock.method(executor, 'executeLocked', async () => assert.fail('expired receipt must not rerun'));
  await assert.rejects(executor.execute('comp.create', {}, 1000, { idempotencyKey: '0' }), { code: 'IDEMPOTENCY_CONFLICT' });
  assert.equal(run.mock.callCount(), 0);
});

test('legacy records fail closed because they lack project and argument signatures', async (t) => {
  const fixture = createFixture();
  const executor = new HeadlessExecutor(fixture);
  const legacy = join(fixture.root, '_work', 'headless', 'idem.json');
  const legacyJson = JSON.stringify({ keys: { cached: { compId: 42 } }, attempted: ['attempted'] });
  writeFileSync(legacy, legacyJson, 'utf8');
  const run = t.mock.method(executor, 'executeLocked', async () => ({ compId: 17 }));
  await assert.rejects(executor.execute('comp.create', {}, 1000, { idempotencyKey: 'cached' }), { code: 'HEADLESS_IDEM_AMBIGUOUS' });
  await assert.rejects(executor.execute('comp.create', {}, 1000, { idempotencyKey: 'attempted' }), { code: 'HEADLESS_IDEM_AMBIGUOUS' });
  assert.deepEqual(await executor.execute('comp.create', {}, 1000, { idempotencyKey: 'new' }), { compId: 17 });
  assert.equal(run.mock.callCount(), 1);
  assert.equal(readFileSync(legacy, 'utf8'), legacyJson);
});

test('unreadable project ledger blocks keyed edits before dispatch', async (t) => {
  const projectPath = join(TMP, 'damaged-ledger.aep');
  const executor = new HeadlessExecutor({ ...createFixture(), projectPath });
  writeFileSync(`${projectPath}.tk-idem.json`, '{partial ledger');
  const run = t.mock.method(executor, 'executeLocked', async () => assert.fail('edit needs a readable ledger'));
  await assert.rejects(executor.execute('comp.create', {}, 1000, { idempotencyKey: 'edit' }), { code: 'HEADLESS_IDEM_UNAVAILABLE' });
  assert.equal(run.mock.callCount(), 0);
});

function runFakeRunner(command, { hasProject = false, oldHost = false } = {}) {
  const files = new Map([
    ['commands.json', JSON.stringify({ commands: [{ type: 'command', id: 'command-id', ...command }] })],
  ]);
  if (hasProject) files.set('project.aep', 'project bytes');
  class FakeFile {
    constructor(path) { this.path = path; }
    get exists() { return files.has(this.path); }
    get length() { return files.get(this.path)?.length ?? 0; }
    get modified() { return new Date(0); }
    open() {}
    close() {}
    read() { return files.get(this.path); }
    write(value) { files.set(this.path, value); }
  }
  const dispatches = [];
  const environment = {
    AE_TK_HEADLESS_HOST: 'host.jsx',
    AE_TK_HEADLESS_CMD: 'commands.json',
    AE_TK_HEADLESS_OUT: 'results.json',
    AE_TK_HEADLESS_PROJECT: 'project.aep',
  };
  const project = { dirty: false, file: hasProject ? new FakeFile('project.aep') : null };
  const lifecycle = [];
  const context = createContext({
    File: FakeFile,
    $: {
      getenv: (key) => environment[key],
      evalFile() {
        runInContext(hostSource, context);
        if (oldHost) delete this._aeMcp.isReadCommand;
        this._aeMcp.dispatch = (raw) => {
          const request = JSON.parse(raw);
          dispatches.push(request);
          if (request.operation === 'project.save') files.set('project.aep', 'saved project');
          return JSON.stringify({ type: 'response', id: request.id, ok: true });
        };
      },
    },
    app: {
      project,
      beginSuppressDialogs() { lifecycle.push('suppress'); },
      endSuppressDialogs() { lifecycle.push('resume'); },
      open() { lifecycle.push('open'); },
      newProject() { lifecycle.push('new'); },
      quit() { lifecycle.push('quit'); },
    },
  });
  runInContext(runnerSource, context);
  return { output: JSON.parse(files.get('results.json')), dispatches, lifecycle, contents: files.get('project.aep') };
}

test('runner skips project writes for a single read or all-read batch', () => {
  for (const [command, hasProject] of [
    [{ operation: 'project.info', args: {} }, false],
    [{ operation: 'batch.execute', args: { commands: [{ operation: 'project.items' }, { operation: 'comp.list' }] } }, true],
  ]) {
    const actual = runFakeRunner(command, { hasProject });
    assert.equal(actual.output.ok, true);
    assert.equal(actual.output.results.length, 1);
    assert.equal(actual.output.save, undefined);
    assert.equal(actual.contents, hasProject ? 'project bytes' : undefined);
    assert.deepEqual(actual.dispatches.map(({ operation }) => operation), [command.operation]);
    assert.deepEqual(actual.lifecycle, ['suppress', hasProject ? 'open' : 'new', 'resume', 'quit']);
  }
});

test('runner saves a mixed batch and preserves the legacy classifier fallback', () => {
  const mixed = { operation: 'batch.execute', args: { commands: [{ operation: 'project.items' }, { operation: 'comp.create' }] } };
  const actual = runFakeRunner(mixed);
  assert.deepEqual(actual.dispatches.map(({ operation }) => operation), ['batch.execute', 'project.save']);
  assert.equal(actual.dispatches[1].args.path, 'project.aep');
  assert.equal(actual.output.save.ok, true);
  assert.equal(actual.contents, 'saved project');

  const legacy = runFakeRunner({ operation: 'project.info', args: {} }, { oldHost: true });
  assert.deepEqual(legacy.dispatches.map(({ operation }) => operation), ['project.info', 'project.save']);
});

test('P0 promoteRecoveryFile replaces the session .aep and removes temporaries', () => {
  const dir = mkdtempSync(join(TMP, 'promote-'));
  const project = join(dir, 'session.aep');
  const recovery = join(dir, 'session.aep.tk-recovery-1.aep');
  writeFileSync(project, 'OLD');
  writeFileSync(recovery, 'NEW-WITH-EDITS');
  const r = promoteRecoveryFile(recovery, project);
  assert.equal(r.ok, true, r.error || '');
  assert.equal(readFileSync(project, 'utf8'), 'NEW-WITH-EDITS');
  assert.equal(existsSync(recovery), false, 'recovery file must be consumed');
  assert.equal(existsSync(project + '.tk-staged.aep'), false, 'staged file must be consumed');
});

test('P0 promoteRecoveryFile fails closed without damaging the session project', () => {
  const dir = mkdtempSync(join(TMP, 'promote-fail-'));
  const project = join(dir, 's.aep');
  writeFileSync(project, 'ORIGINAL');
  assert.equal(promoteRecoveryFile(join(dir, 'missing.aep'), project).ok, false);
  const empty = join(dir, 'empty.aep');
  writeFileSync(empty, '');
  assert.equal(promoteRecoveryFile(empty, project).ok, false);
  assert.equal(readFileSync(project, 'utf8'), 'ORIGINAL', 'a failed promotion must leave the .aep untouched');
});

test('P0 headless error paths carry executed results instead of discarding them', () => {
  const src = readFileSync(join(CORE, 'src', 'headless.ts'), 'utf8');
  assert.match(src, /const carriedResults/);
  const occurrences = (src.match(/results:\s*carriedResults/g) || []).length;
  assert.ok(occurrences >= 3, `expected >=3 error paths carrying results, got ${occurrences}`);
  assert.match(src, /promoteRecoveryFile\(String\(recovery\.path\), this\.projectPath\)/);
});

test('P0 runner.jsx emits a recovery save-as only when in-place save no-ops', () => {
  const src = readFileSync(join(ROOT, 'ae-side', 'headless', 'runner.jsx'), 'utf8');
  assert.match(src, /tk-recovery-/);
  assert.match(src, /needsRecovery\s*=\s*respOk\s*&&\s*saveRec\.hadEdits/);
  assert.match(src, /saveRec\.recovery\.ok/);
  assert.ok(Buffer.from(src, 'utf8').every((b) => b < 128), 'runner.jsx must stay pure ASCII');
});

test('selection and frame previews require a live UI, including within batches', async () => {
  const executor = new HeadlessExecutor(createFixture());
  for (const operation of ['selection.get', 'frame.preview']) {
    await assert.rejects(executor.execute(operation, {}, 1000), { code: 'OP_REQUIRES_UI' });
    await assert.rejects(executor.execute('batch.execute', { commands: [{ operation }] }, 1000),
      { code: 'OP_REQUIRES_UI' });
  }
});

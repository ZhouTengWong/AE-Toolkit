// P1 regression: ae_do(batch:true) must not report success when inner ops fail,
// and must expose the same flat results[] shape as batch:false.
// Pure-function + source-contract tests; no AE process is started.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CORE = dirname(dirname(fileURLToPath(import.meta.url)));
const ROOT = dirname(CORE);
const { summarizeBatchResult, describeBatchOutcome, listAppliedOps } = await import('../dist/src/tools.js');
const toolsSrc = readFileSync(join(CORE, 'src', 'tools.ts'), 'utf8');
const toolsDist = readFileSync(join(CORE, 'dist', 'src', 'tools.js'), 'utf8');

const allOk = { results: [
  { index: 0, ok: true, result: { a: 1 } },
  { index: 1, ok: true, result: { b: 2 } },
], atomic: false };

test('all inner ops ok -> ok=true, flat results preserved', () => {
  const s = summarizeBatchResult(allOk);
  assert.equal(s.ok, true);
  assert.equal(s.failed, 0);
  assert.equal(s.results.length, 2);
  assert.deepEqual(s.results[0], { index: 0, ok: true, result: { a: 1 }, error: undefined });
});

test('one failing inner op -> ok=false (the exact P1 bug)', () => {
  const s = summarizeBatchResult({ results: [
    { index: 0, ok: true, result: 1 },
    { index: 1, ok: false, error: { code: 'PROPERTY_NOT_FOUND', message: 'x' } },
  ] });
  assert.equal(s.ok, false);
  assert.equal(s.failed, 1);
  assert.equal(s.results[1].ok, false);
  assert.equal(s.results[1].error.code, 'PROPERTY_NOT_FOUND');
});

test('missing / malformed / empty rows fail closed', () => {
  for (const input of [null, undefined, 'text', 42, {}, { results: 'nope' }, { results: [] }]) {
    const s = summarizeBatchResult(input);
    assert.equal(s.ok, false, `input=${JSON.stringify(input)}`);
    assert.deepEqual(s.results, []);
  }
});

test('rows without an explicit index cannot prove which operation ran', () => {
  const s = summarizeBatchResult({ results: [{ ok: true }, { ok: false }] });
  assert.deepEqual(s.results.map((r) => r.index), [-1, -1]); assert.equal(s.ok, false);
  assert.equal(s.failed, 2);
});

test('source + dist both derive batch ok from summarizeBatchResult', () => {
  for (const [label, src] of [['src', toolsSrc], ['dist', toolsDist]]) {
    assert.match(src, /summarizeBatchResult\(result\)/, `${label} must call the helper`);
    assert.match(src, /ok:\s*summary\.ok/, `${label} must use summary.ok`);
    assert.match(src, /results:\s*summary\.results/, `${label} must expose flat results`);
  }
  // the old hard-coded success must be gone
  assert.doesNotMatch(toolsSrc, /ok:\s*true,\s*batch:\s*true/);
});

// --- P5 honesty gate (G2): partial application is a first-class result -----
const plan = [{ access: 'read' }, { access: 'write' }, { access: 'write' }];

test('P5: successful batch -> transaction:false, no partialApplied, no restoreHint', () => {
  const d = describeBatchOutcome(true, plan, [{ ok: true }, { ok: true }, { ok: true }]);
  assert.equal(d.transaction, false);
  assert.equal(d.partialApplied, false);
  assert.equal(d.restoreHint, undefined);
});

test('P5: failed batch with a successful WRITE -> partialApplied + restoreHint', () => {
  const d = describeBatchOutcome(false, plan, [{ ok: true }, { ok: true }, { ok: false }]);
  assert.equal(d.transaction, false);
  assert.equal(d.partialApplied, true);
  assert.match(d.restoreHint || '', /NOT a transaction \(G2\)/);
  assert.match(d.restoreHint || '', /ae_verify/);
});

test('P5: failed batch where only READ ops succeeded -> NOT partialApplied', () => {
  const d = describeBatchOutcome(false, plan, [{ ok: true }, { ok: false }, { ok: false }]);
  assert.equal(d.partialApplied, false);
});

test('P5: all rows failed -> NOT partialApplied', () => {
  assert.equal(describeBatchOutcome(false, plan, [{ ok: false }, { ok: false }]).partialApplied, false);
});

test('P5: BOTH ae_do branches expose the honesty fields (src + dist)', () => {
  for (const [label, src] of [['src', toolsSrc], ['dist', toolsDist]]) {
    const hits = src.match(/describeBatchOutcome\(/g) || [];
    assert.equal(hits.length, 3, `${label}: declaration + batch:true + batch:false`);
    assert.match(src, /transaction:\s*false/, `${label} must state G2 explicitly`);
  }
});

// --- T3-1: appliedOps = the non-read ops that actually took effect --------
test('T3-1: appliedOps lists only successful non-read ops (4 writes, 1 read that failed)', () => {
  const planned = [
    { name: 'comp.create', access: 'write' },
    { name: 'layer.add', access: 'write' },
    { name: 'effect.add', access: 'write' },
    { name: 'property.set', access: 'write' },
    { name: 'project.info', access: 'read' },
  ];
  const rows = [
    { ok: true }, { ok: true }, { ok: true }, { ok: true }, { ok: false },
  ];
  const appliedOps = listAppliedOps(planned, rows);
  assert.equal(appliedOps.length, 4);
  assert.deepEqual(appliedOps.map((o) => o.index), [0, 1, 2, 3]);
  assert.deepEqual(appliedOps.map((o) => o.name), ['comp.create', 'layer.add', 'effect.add', 'property.set']);
  assert.ok(appliedOps.every((o) => o.ok === true));
  assert.ok(!appliedOps.some((o) => o.name === 'project.info'), 'read op must be excluded');
  assert.ok(!appliedOps.some((o) => o.index === 4), 'failed op must be excluded');
});

test('T3-1: a successful read and a failed write are both excluded', () => {
  const planned = [
    { name: 'project.info', access: 'read' },
    { name: 'comp.create', access: 'write' },
    { name: 'layer.delete', access: 'destructive' },
    { name: 'effect.add', access: 'write' },
  ];
  const rows = [
    { ok: true },   // read -> skipped even though it succeeded
    { ok: false },  // failed write -> skipped
    { ok: true },
    { ok: true },
  ];
  assert.deepEqual(listAppliedOps(planned, rows), [
    { index: 2, name: 'layer.delete', ok: true },
    { index: 3, name: 'effect.add', ok: true },
  ]);
  // rows shorter than planned: no out-of-range push
  assert.deepEqual(listAppliedOps(planned, [{ ok: true }]), []);
});

test('T3-1: src + dist both expose appliedOps:', () => {
  for (const [label, src] of [['src', toolsSrc], ['dist', toolsDist]]) {
    assert.match(src, /appliedOps:/, `${label} must expose appliedOps`);
    assert.match(src, /appliedOps:\s*listAppliedOps\(/, `${label} must derive it from listAppliedOps`);
  }
});

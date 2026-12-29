import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { classifyLiveReport } = await import(pathToFileURL(join(ROOT, 'scripts', 'live-report-classify.mjs')).href);

test('C9.7: sanitized locked-desktop boundary fixture (L0 PASS + L1 FAIL + 0 product checks)', () => {
  // Historical private/live report is deliberately not a required repository fixture.
  const report = {environmentBlocked:true,abortStage:'L1_connected',productChecks:0,results:[
    {id:'L0_tools',status:'PASS'},{id:'L1_connected',status:'FAIL'}
  ]};
  const c = classifyLiveReport(report);
  assert.equal(c.kind, 'aborted-at-connect');
  assert.equal(c.productChecks, 0);
  assert.equal(c.pass, 1);
  assert.equal(c.fail, 1);
});

test('C9.7: legacy untagged report is classified identically', () => {
  const c = classifyLiveReport({ results: [
    { id: 'L0_tools', status: 'PASS', detail: 'ae_status,ae_catalog,ae_do,ae_verify,ae_doctor' },
    { id: 'L1_connected', status: 'FAIL', detail: 'panel never connected within 180s' },
  ] });
  assert.equal(c.kind, 'aborted-at-connect');
  assert.match(c.tag, /legacy/);
});

test('C9.7: newly tagged aborted report is classified identically', () => {
  const c = classifyLiveReport({ environmentBlocked: true, abortStage: 'L1_connected', productChecks: 0,
    results: [ { id: 'L0_tools', status: 'PASS' }, { id: 'L1_connected', status: 'FAIL' } ] });
  assert.equal(c.kind, 'aborted-at-connect');
  assert.match(c.tag, /environmentBlocked=true/);
});

test('C9.7: a REAL product regression is never masked as a boundary', () => {
  const c = classifyLiveReport({ results: [
    { id: 'L0_tools', status: 'PASS' }, { id: 'L1_connected', status: 'PASS' },
    { id: 'L2_wire_v2', status: 'FAIL' }, { id: 'L3_doctor', status: 'PASS' },
  ] });
  assert.equal(c.kind, 'normal');
  assert.equal(c.fail, 1);
  assert.equal(c.productChecks, 2);
});

test('C9.7: L0 FAIL (server/tool registration broken) is NOT a boundary', () => {
  const c = classifyLiveReport({ results: [
    { id: 'L0_tools', status: 'FAIL' }, { id: 'L1_connected', status: 'FAIL' },
  ] });
  assert.equal(c.kind, 'normal');
});

test('C9.7: any executed product check disqualifies the boundary classification', () => {
  const c = classifyLiveReport({ results: [
    { id: 'L0_tools', status: 'PASS' }, { id: 'L1_connected', status: 'FAIL' },
    { id: 'L2_wire_v2', status: 'PASS' },
  ] });
  assert.equal(c.kind, 'normal');
  assert.equal(c.productChecks, 1);
});

test('C9.7: full passing run (45 checks) stays normal with zero failures', () => {
  const rows = [{ id: 'L0_tools', status: 'PASS' }, { id: 'L1_connected', status: 'PASS' }];
  for (let i = 2; i < 45; i += 1) rows.push({ id: `L${i}_x`, status: 'PASS' });
  const c = classifyLiveReport({ results: rows });
  assert.equal(c.kind, 'normal');
  assert.equal(c.total, 45);
  assert.equal(c.fail, 0);
  assert.equal(c.productChecks, 43);
});

test('C9.7: malformed / missing reports are invalid, never silently PASS', () => {
  for (const bad of [null, {}, { results: null }, { results: 'x' }, undefined]) {
    assert.equal(classifyLiveReport(bad).kind, 'invalid');
  }
});

test('C9.7: qa-full.mjs actually imports the shared classifier', () => {
  const src = readFileSync(join(ROOT, 'scripts', 'qa-full.mjs'), 'utf8');
  assert.match(src, /import \{ classifyLiveReport \} from '\.\/live-report-classify\.mjs'/);
  assert.match(src, /liveStats\.kind === 'aborted-at-connect'/);
  assert.match(src, /unknown\(c, 'C9\.7_live_e2e_results'/);
});

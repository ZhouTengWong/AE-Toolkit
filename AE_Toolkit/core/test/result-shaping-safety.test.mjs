import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shapeResult } from '../dist/src/result-shaping.js';

const chars = value => JSON.stringify(value, null, 2).length;
const rows = count => Array.from({ length: count }, (_, id) => ({ id, name: `row-${id}`, text: 'x'.repeat(80) }));

test('shaping preserves vectors, colors, diagnostics and every execution record', () => {
  const payload = { ok: false, partialApplied: true, idempotencyKey: 'retry-same-key',
    results: [
      { name: 'read', ok: true, result: { position: [1, 2, 3], color: [1, 0, 0, 1], items: rows(4) } },
      { name: 'write', ok: false, error: { code: 'FAIL', message: 'failed', details: { items: rows(3) } } },
    ], steps: [{ name: 'one', value: 1 }, { name: 'two', value: 2 }],
    errors: [{ name: 'a', message: 'first' }, { name: 'b', message: 'second' }] };
  const original = structuredClone(payload);
  const shaped = shapeResult(payload, { fields: ['name'], maxItems: 1 });
  assert.equal(shaped.value.results.length, 2);
  assert.deepEqual(shaped.value.results[0].result.position, [1, 2, 3]);
  assert.deepEqual(shaped.value.results[0].result.color, [1, 0, 0, 1]);
  assert.deepEqual(shaped.value.results[0].result.items, [{ name: 'row-0' }]);
  assert.deepEqual(shaped.value.results[1], payload.results[1]);
  assert.deepEqual(shaped.value.steps, payload.steps);
  assert.deepEqual(shaped.value.errors, payload.errors);
  assert.deepEqual(shaped.value._resultShape.omittedArrays, [{ path: '$.results[0].result.items', total: 4, returned: 1 }]);
  assert.deepEqual(payload, original);
});

test('fields preserve scalar result containers, recovery and pagination', () => {
  const payload = { ok: true, result: { name: 'container', items: rows(3), total: 40, offset: 10,
    returned: 3, truncated: true, nextOffset: 13 }, recovery: { name: 'copy', path: 'backup.aep' } };
  const value = shapeResult(payload, { fields: ['name'], maxItems: 1 }).value;
  assert.equal(value.result.name, 'container');
  assert.equal(value.result.total, 40);
  assert.equal(value.result.nextOffset, 13);
  assert.equal(value._resultShape.sourcePaginationUnchanged, true);
  assert.equal(value._resultShape.omittedArrays[0].resumeOffset, 11);
  assert.deepEqual(value.recovery, payload.recovery);
  assert.equal(value._resultShape.omitted, true);
});

test('semantic keyframe values and operation recovery fields survive item caps and projection', () => {
  const payload = { ok: false, failedOps: [{ name: 'a' }, { name: 'b' }], skippedOps: [{ name: 'c' }, { name: 'd' }],
    nextAction: { name: 'read-back', operations: ['verify', 'retry'] }, failedIndex: 2, retryable: false,
    rolledBack: false, structureRestored: true,
    result: { keyframes: [{ time: 0, value: [{ id: 1, name: 'v1' }, { id: 2, name: 'v2' }] }] } };
  const shaped = shapeResult(payload, { maxItems: 1, fields: ['id'] });
  assert.deepEqual(shaped.value, payload);
  const overflow = shapeResult({ ...payload, large: 'x'.repeat(20000) }, { maxChars: 2000 });
  for (const key of ['failedOps', 'skippedOps', 'nextAction', 'failedIndex', 'retryable', 'rolledBack', 'structureRestored']) {
    assert.deepEqual(overflow.value.context[key], payload[key]);
  }
});

test('maxItems zero marks omitted data without dropping failure records', () => {
  const result = shapeResult({ ok: false, results: [{ ok: false, error: { code: 'E' } }], items: rows(3) }, { maxItems: 0 });
  assert.deepEqual(result.value.items, []);
  assert.equal(result.value.results.length, 1);
  assert.equal(result.value._resultShape.omittedArrays[0].returned, 0);
});

test('maxChars keeps error, partial application and idempotency context when it fits', () => {
  const payload = { ok: false, partialApplied: true, idempotencyKey: 'same-key', executed: 2,
    results: [{ name: 'write', ok: true, result: rows(500) }, { name: 'write', ok: false, error: { code: 'FAIL', message: 'stop' } }] };
  const result = shapeResult(payload, { maxChars: 2000 });
  assert.equal(result.value.context.idempotencyKey, 'same-key');
  assert.equal(result.value.context.results[1].error.code, 'FAIL');
  assert.equal(result.value.partialApplied, true);
  assert.equal(result.value.hasErrors, true);
  assert.equal(result.returnedChars, chars(result.value));
  assert.ok(result.returnedChars <= 2000);
});

test('256-char budget preserves critical flags and explicitly reports omitted details', () => {
  const payload = { ok: false, partialApplied: true, idempotencyKey: 'k'.repeat(128),
    error: { message: 'x'.repeat(5000), details: { phase: 'UNKNOWN' } }, items: rows(20) };
  const result = shapeResult(payload, { maxChars: 256 });
  assert.equal(result.value.ok, false);
  assert.equal(result.value.partialApplied, true);
  assert.equal(result.value.outcomeUnknown, true);
  assert.equal(result.value.hasErrors, true);
  assert.equal(result.value.omitted, true);
  assert.equal(result.value.truncated, true);
  assert.equal(result.value.idempotencyKey, undefined);
  assert.equal(result.returnedChars, chars(result.value));
  assert.ok(result.returnedChars <= 256);
});

test('large result uses a bounded JSON envelope and leaves input untouched', () => {
  const payload = { ok: true, results: [{ ok: true, name: 'read', result: rows(100000) }] };
  const result = shapeResult(payload, { maxChars: 2000 });
  assert.ok(result.items.length > 0);
  assert.ok(result.returnedChars <= 2000);
  assert.equal(result.returnedChars, chars(result.value));
  assert.equal(payload.results[0].result.length, 100000);
});

test('no arguments is the identical reference and JSON bytes', () => {
  const payload = { ok: true, position: [1, 2, 3], items: rows(2) };
  const result = shapeResult(payload);
  assert.equal(result.value, payload);
  assert.equal(result.returnedChars, chars(payload));
  assert.equal(result.truncated, false);
});

test('character-limited pages resume after the visible prefix and ignore mirrored batch rows', () => {
  const page = { items: rows(100), offset: 20, total: 500, nextOffset: 120 };
  const results = [{ index: 0, ok: true, result: page }];
  const payload = { ok: true, batch: true, results, result: { results } };
  const r = shapeResult(payload, { maxChars: 1200, maxItems: 24 });
  assert.ok(r.items.length > 0 && r.items.length < 24);
  assert.equal(r.value.resumeOffset, 20 + r.items.length);
  assert.ok(r.returnedChars <= 1200);
  const mixed = shapeResult({ results: [...results, { ok: true, result: page }] }, { maxChars: 900 });
  assert.equal(mixed.value.resumeOffset, undefined);
});

test('compact partial batch preserves failure code and step numbers when embedded receipts are huge', () => {
  const results = [{ index: 0, ok: true, result: rows(1000) }, { index: 1, ok: false, error: { code: 'ITEM_NOT_FOUND' } }];
  const error = { code: 'ITEM_NOT_FOUND', message: 'missing', details: { results, failedIndex: 1 } };
  const payload = { ok: false, partialApplied: true, error, failedOps: [1], skippedOps: [2],
    appliedOps: [{ index: 0, name: 'write', ok: true }], idempotencyKey: 'retry', results, result: { results } };
  const r = shapeResult(payload, { maxChars: 600 });
  assert.equal(r.value.error.code, 'ITEM_NOT_FOUND');
  assert.equal(r.value.idempotencyKey, 'retry');
  assert.deepEqual(r.value.failedOps, [1]);
  assert.deepEqual(r.value.skippedOps, [2]);
  assert.deepEqual(r.value.appliedOps, payload.appliedOps);
  assert.ok(r.returnedChars <= 600);
});

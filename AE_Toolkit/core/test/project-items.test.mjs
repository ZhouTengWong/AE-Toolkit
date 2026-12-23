// P2-a regression: project.items must no longer silently truncate.
// Runs the REAL host.jsx inside a minimal ExtendScript-like VM with a mocked
// 12-item project. Verifies both the legacy array shape and the new meta shape.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { shapeResult } from '../dist/src/result-shaping.js';

const CORE = dirname(dirname(fileURLToPath(import.meta.url)));
const ROOT = dirname(CORE);
const JSX = join(ROOT, 'ae-side', 'cep-bridge', 'jsx', 'host.jsx');

function makeHost(count) {
  class CompItem { constructor(id) { this.id = id; this.name = 'C_' + id; this.width = 8; this.height = 8; this.duration = 1; this.frameRate = 25; this.numLayers = 0; this.label = 0; this.parentFolder = null; } }
  class FolderItem {}
  class FootageItem {}
  class AFile { constructor(p) { this.fsName = String(p); } get exists() { return true; } }
  class AFolder { constructor(p) { this.fsName = String(p); } get exists() { return true; } getFiles() { return []; } }
  const items = [];
  for (let i = 1; i <= count; i += 1) items.push(new CompItem(i));
  const project = {
    file: null, dirty: false, bitsPerChannel: 8, activeItem: null, selection: [],
    numItems: count,
    item(i) { return items[i - 1] || null; },
    rootFolder: null,
    renderQueue: { numItems: 0, items: { add() { return {}; } }, render() { return true; } },
    items: { addComp() { return new CompItem(count + 1); } },
  };
  const app = { name: 'After Effects', version: '27.0', buildName: '27.0.0.78', project,
    beginUndoGroup() {}, endUndoGroup() {}, newProject() {} };
  const sandbox = { $: {}, app, CompItem, FolderItem, FootageItem, File: AFile, Folder: AFolder,
    MarkerValue: function () {}, Shape: function () {},
    PropertyType: { PROPERTY: 0 }, PropertyValueType: { TEXT_DOCUMENT: 1, SHAPE: 2 }, console };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(readFileSync(JSX, 'utf8'), ctx, { filename: 'host.jsx' });
  let seq = 0;
  const dispatch = (args) => JSON.parse(sandbox.$._aeMcp.dispatch(JSON.stringify({
    id: 'pi-' + (seq += 1), type: 'command', operation: 'project.items', args, timeoutMs: 1000,
  })));
  return { dispatch, app };
}

test('P2-a: legacy default call still returns a plain ARRAY (backwards compatible)', () => {
  const r = makeHost(12).dispatch({});
  assert.equal(r.ok, true);
  assert.ok(Array.isArray(r.result), 'default shape must stay an array');
  assert.equal(r.result.length, 12);
  assert.equal(r.result[0].id, 1);
});

test('P2-a: meta=true exposes total/truncated/nextOffset instead of hiding truncation', () => {
  const r = makeHost(12).dispatch({ limit: 5, meta: true });
  assert.equal(r.ok, true);
  const m = r.result;
  assert.equal(m.total, 12, 'true match count, not the truncated page length');
  assert.equal(m.returned, 5);
  assert.equal(m.limit, 5);
  assert.equal(m.offset, 0);
  assert.equal(m.truncated, true);
  assert.equal(m.nextOffset, 5);
  assert.equal(m.offsetOutOfRange, false);
  assert.equal(m.items.length, 5);
  assert.equal(m.items[0].id, 1);
});

test('P2-a: paging with offset walks the rest and clears truncated at the end', () => {
  const h = makeHost(12);
  const p1 = h.dispatch({ limit: 5, meta: true }).result;
  const p2 = h.dispatch({ limit: 5, offset: p1.nextOffset, meta: true }).result;
  const p3 = h.dispatch({ limit: 5, offset: p2.nextOffset, meta: true }).result;
  assert.deepEqual(p1.items.map((x) => x.id), [1, 2, 3, 4, 5]);
  assert.deepEqual(p2.items.map((x) => x.id), [6, 7, 8, 9, 10]);
  assert.deepEqual(p3.items.map((x) => x.id), [11, 12]);
  assert.equal(p2.truncated, true);
  assert.equal(p3.truncated, false, 'last page must not claim more data');
  assert.equal(p3.nextOffset, null);
  const all = [...p1.items, ...p2.items, ...p3.items].map((x) => x.id);
  assert.deepEqual(all, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 'paging loses/duplicates no items');
});

test('P2-a: offset beyond total is explicitly flagged', () => {
  const r = makeHost(12).dispatch({ limit: 5, offset: 99, meta: true }).result;
  assert.equal(r.total, 12);
  assert.equal(r.returned, 0);
  assert.equal(r.truncated, false);
  assert.equal(r.offsetOutOfRange, true);
});

test('P2-a: default 500 limit on a 600-item project reports truncated=true', () => {
  const r = makeHost(600).dispatch({ meta: true }).result;
  assert.equal(r.total, 600);
  assert.equal(r.returned, 500);
  assert.equal(r.truncated, true);
  assert.equal(r.nextOffset, 500);
});

test('P2-a: type/query filters count only MATCHED items in total', () => {
  const r = makeHost(12).dispatch({ query: 'C_1', meta: true, limit: 2 }).result;
  // C_1, C_10, C_11, C_12 -> 4 matches
  assert.equal(r.total, 4);
  assert.equal(r.returned, 2);
  assert.equal(r.truncated, true);
});

test('P2-a: legacy array result is NOT changed by adding meta/offset to registry', () => {
  const reg = JSON.parse(readFileSync(join(CORE, 'registry.json'), 'utf8'));
  const op = reg.operations.find((o) => o.wire === 'project.items');
  assert.ok(op.params.includes('meta'), 'registry must advertise meta');
  assert.ok(op.params.includes('offset'), 'registry must advertise offset');
  assert.match(op.summary, /meta=true/);
});

// D3 (v0.2.3): ae_do result shaping. The task brief asks for this case in
// project-items.test.mjs: mock a 500-row project.items reply and assert both
// field projection + item cap and the valid-JSON maxChars envelope.
function bigProjectItemsReply(count = 500) {
  const items = Array.from({ length: count }, (_, n) => ({
    id: n + 1, name: 'C_' + (n + 1), type: 'comp', parentId: null, label: 0, width: 1920,
  }));
  return {
    ok: true, batch: false, executed: 1,
    results: [{ name: 'project.items', ok: true, local: false, result: { items, total: count, returned: count, truncated: false } }],
  };
}

test('D3: fields=["id","name"] + maxItems=5 keeps 5 rows with exactly 2 keys, envelope intact', () => {
  const payload = bigProjectItemsReply(500);
  const shaped = shapeResult(payload, { fields: ['id', 'name'], maxItems: 5 });
  assert.equal(shaped.truncated, false);
  assert.equal(shaped.value.ok, true);
  assert.equal(shaped.value.results[0].ok, true);
  const rows = shaped.value.results[0].result.items;
  assert.equal(rows.length, 5);
  for (const row of rows) assert.deepEqual(Object.keys(row), ['id', 'name']);
  assert.equal(shaped.value.results[0].result.total, 500);
});

test('D3: maxChars returns a valid JSON truncation envelope within budget', () => {
  const payload = bigProjectItemsReply(500);
  const shaped = shapeResult(payload, { maxChars: 2000 });
  const v = shaped.value;
  assert.equal(shaped.truncated, true);
  assert.equal(v.truncated, true);
  assert.ok(v.totalChars > 2000);
  assert.ok(v.returnedChars <= 2000);
  assert.ok(Array.isArray(v.items));
  assert.ok(v.items.length > 0 && v.items.length < 500);
  assert.equal(typeof v.returnedChars, 'number');
  assert.equal(typeof JSON.parse(JSON.stringify(v)), 'object');
});

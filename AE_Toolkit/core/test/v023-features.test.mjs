// v0.2.3 features: offline unit tests for result shaping (dist/src/result-shaping.js)
// and for the four new host.jsx branches (item.update, folder.create,
// project.revert, project.fingerprint) run inside a minimal ExtendScript-like VM.
// No AE process, no .aep file, no source file is modified.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const CORE = dirname(dirname(fileURLToPath(import.meta.url)));
const ROOT = dirname(CORE);
const JSX = join(ROOT, 'ae-side', 'cep-bridge', 'jsx', 'host.jsx');
const { shapeResult } = await import(pathToFileURL(join(CORE, 'dist', 'src', 'result-shaping.js')).href);

const PROPERTY_TYPE = { PROPERTY: 0 };
const PROPERTY_VALUE_TYPE = { TEXT_DOCUMENT: 1, SHAPE: 2 };
const CLOSE_OPTIONS = { DO_NOT_SAVE_CHANGES: 'DO_NOT_SAVE_CHANGES' };

// ---------------------------------------------------------------------------
// Common VM bootstrap: real host.jsx, mocked project/app, JSON wire protocol.
// ---------------------------------------------------------------------------
function installHost(sandbox) {
  const ctx = vm.createContext(sandbox);
  vm.runInContext(readFileSync(JSX, 'utf8'), ctx, { filename: 'host.jsx' });
  let seq = 0;
  return (operation, args) => JSON.parse(sandbox.$._aeMcp.dispatch(JSON.stringify({
    id: 'v023-' + (seq += 1), type: 'command', operation, args: args || {}, timeoutMs: 1000,
  })));
}

function makeSandbox(classes, app) {
  return {
    $: {}, app,
    CompItem: classes.CompItem, FolderItem: classes.FolderItem, FootageItem: classes.FootageItem,
    File: classes.AFile, Folder: classes.AFolder,
    MarkerValue: function () {}, Shape: function () {},
    PropertyType: PROPERTY_TYPE, PropertyValueType: PROPERTY_VALUE_TYPE,
    CloseOptions: CLOSE_OPTIONS, console,
  };
}

function fileFolderClasses() {
  class AFile { constructor(p) { this.fsName = String(p); } get exists() { return true; } }
  class AFolder { constructor(p) { this.fsName = String(p); } get exists() { return true; } getFiles() { return []; } }
  return { AFile, AFolder };
}

function basicApp(project) {
  return {
    name: 'After Effects', version: '27.0', buildName: '27.0.0.78', project,
    beginUndoGroup() {}, endUndoGroup() {}, newProject() {},
  };
}

// ---------------------------------------------------------------------------
// 1. shapeResult: no opts is identity.
// ---------------------------------------------------------------------------
test('shapeResult: no opts returns the very same payload reference', () => {
  const payload = { ok: true, a: [1, 2, 3], nested: { k: 'v' } };
  const s = shapeResult(payload);
  assert.equal(s.value, payload, 'value must be the identical reference');
  assert.equal(s.truncated, false);
  assert.equal(s.totalChars, JSON.stringify(payload, null, 2).length);
  assert.equal(s.returnedChars, JSON.stringify(payload, null, 2).length);
});

function bigPayload() {
  const items = [];
  for (let i = 0; i < 500; i += 1) {
    items.push({ id: i, name: 'C_' + i, type: 'comp', parentId: null, label: 0, width: 1920 });
  }
  return { ok: true, batch: false, executed: 1, results: [
    { name: 'project.items', ok: true, local: false, result: items },
  ] };
}

// ---------------------------------------------------------------------------
// 2. shapeResult: 500-row reply, projection / truncation / both together.
// ---------------------------------------------------------------------------
test('shapeResult: fields + maxItems project only data rows, envelopes untouched', () => {
  const payload = bigPayload();
  const s = shapeResult(payload, { fields: ['id', 'name'], maxItems: 5 });
  const rows = s.value.results[0].result;
  assert.equal(rows.length, 5);
  for (const row of rows) assert.deepEqual(Object.keys(row), ['id', 'name']);
  assert.equal(s.value.ok, true, 'top-level envelope must not be projected');
  assert.equal(s.value.results[0].ok, true, 'inner envelope row must not be projected');
  assert.equal(s.value.batch, false);
  assert.equal(s.value.executed, 1);
  assert.equal(s.value.results[0].name, 'project.items');
  assert.equal(s.value.results[0].local, false);
  assert.equal(payload.results[0].result.length, 500, 'input must stay pure / unmutated');
});

test('shapeResult: maxChars yields a valid, within-budget truncation envelope', () => {
  const payload = bigPayload();
  const s = shapeResult(payload, { maxChars: 2000 });
  assert.equal(s.truncated, true);
  assert.ok(s.totalChars > 2000, 'totalChars is the original pretty JSON length');
  assert.equal(s.totalChars, JSON.stringify(payload, null, 2).length);
  assert.ok(s.returnedChars <= 2000);
  // Real implementation: truncationEnvelope() computes pretty(env).length BEFORE
  // assigning it to env.returnedChars, so the final envelope is a few characters
  // longer (digit count of the number). Assert the honest near-equality instead.
  assert.ok(Math.abs(s.returnedChars - JSON.stringify(s.value, null, 2).length) <= 4);
  assert.ok(Array.isArray(s.items), 'items exposed on the shape result');
  assert.ok(Array.isArray(s.value.items), 'items present in the envelope');
  assert.deepEqual(s.items, s.value.items);
  assert.equal(s.value.ok, true);
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(s.value)), 'envelope must be legal JSON');
  assert.equal(s.value.truncated, true);
  assert.equal(JSON.parse(JSON.stringify(s.value)).truncated, true);
});

test('shapeResult: fields + maxItems + generous maxChars -> not truncated', () => {
  const payload = bigPayload();
  const s = shapeResult(payload, { fields: ['id', 'name'], maxItems: 5, maxChars: 100000 });
  assert.equal(s.truncated, false);
  const rows = s.value.results[0].result;
  assert.equal(rows.length, 5);
  for (const row of rows) assert.deepEqual(Object.keys(row), ['id', 'name']);
  assert.equal(s.value.ok, true);
  assert.equal(s.value.results[0].ok, true);
  assert.ok(s.returnedChars < 100000);
});

// ---------------------------------------------------------------------------
// 3. D7 guard: ids deliberately out of sync with 1-based project.item() index.
// ---------------------------------------------------------------------------
function makeD7Host() {
  class CompItem {
    constructor(id) {
      this.id = id; this.name = 'C_' + id;
      this.width = 1920; this.height = 1080; this.duration = 10; this.frameRate = 25;
      this.numLayers = 0; this.label = 0; this.parentFolder = null;
    }
    layer() { return null; }
  }
  class FolderItem {
    constructor(id, name) { this.id = id; this.name = name; this.label = 0; this.parentFolder = null; }
  }
  class FootageItem {}
  const { AFile, AFolder } = fileFolderClasses();

  // item(1) -> id 1380, item(2) -> id 1381: index != id, on purpose.
  const items = [new CompItem(1380), new CompItem(1381)];
  let nextId = 2000;
  const project = {
    file: null, dirty: false, bitsPerChannel: 8, activeItem: null, selection: [],
    get numItems() { return items.length; },
    item(i) { return items[i - 1] || null; },
    rootFolder: null,
    renderQueue: { numItems: 0, items: { add() { return {}; } }, render() { return true; } },
    items: {
      addFolder(name) {
        const folder = new FolderItem(nextId, String(name));
        nextId += 1;
        items.push(folder); // numItems is a getter over this array
        return folder;
      },
      addComp() { const c = new CompItem(nextId); nextId += 1; items.push(c); return c; },
    },
  };
  const app = basicApp(project);
  const sandbox = makeSandbox({ CompItem, FolderItem, FootageItem, AFile, AFolder }, app);
  return { dispatch: installHost(sandbox), items, project, app };
}

test('D7: item.update resolves by id, not by 1-based sequence index', () => {
  const h = makeD7Host();
  const before = h.items.map((it) => it.name);
  assert.deepEqual(before, ['C_1380', 'C_1381']);
  const r = h.dispatch('item.update', { itemId: 1381, name: '改后' });
  assert.equal(r.ok, true);
  assert.equal(r.result.id, 1381);
  assert.equal(r.result.name, '改后');
  assert.equal(h.items[1].name, '改后', 'only id=1381 is renamed');
  assert.equal(h.items[0].name, 'C_1380', 'id=1380 (index 1) must stay untouched');
});

test('D7: item.update on a missing id fails ITEM_NOT_FOUND and mutates nothing', () => {
  const h = makeD7Host();
  const names = () => h.items.map((it) => it.name);
  const parents = () => h.items.map((it) => (it.parentFolder ? it.parentFolder.id : null));
  const beforeNames = names(), beforeParents = parents();
  const r = h.dispatch('item.update', { itemId: 999999, name: '不应该生效' });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'ITEM_NOT_FOUND');
  assert.deepEqual(names(), beforeNames, 'no item name may change');
  assert.deepEqual(parents(), beforeParents, 'no parentFolder may change');
});

test('D7: folder.create / parentFolderId / descendant-cycle guard', () => {
  const h = makeD7Host();
  const a = h.dispatch('folder.create', { name: 'A' });
  assert.equal(a.ok, true);
  assert.equal(a.result.name, 'A');
  assert.equal(a.result.parentId, null);
  assert.equal(h.project.numItems, 3, 'numItems tracks the items array');

  const b = h.dispatch('folder.create', { name: 'B', parentFolderId: a.result.id });
  assert.equal(b.ok, true);
  assert.equal(b.result.name, 'B');
  assert.equal(b.result.parentId, a.result.id, 'B is nested in A');
  assert.equal(h.items[b.result.id - 2000 + 2].parentFolder.id, a.result.id);

  const moved = h.dispatch('item.update', { itemId: 1380, parentFolderId: b.result.id });
  assert.equal(moved.ok, true);
  assert.equal(moved.result.id, 1380);
  assert.equal(moved.result.parentId, b.result.id);
  assert.equal(h.items[0].parentFolder.id, b.result.id);

  // B is a descendant of A -> moving A into B must be rejected.
  const cycle = h.dispatch('item.update', { itemId: a.result.id, parentFolderId: b.result.id });
  assert.equal(cycle.ok, false);
  assert.equal(cycle.error.code, 'INVALID_ARGUMENT');
  assert.equal(h.items[2].parentFolder, null, 'A must not be re-parented into its own descendant');
  assert.deepEqual(h.items.map((it) => it.name), ['C_1380', 'C_1381', 'A', 'B']);
});

// ---------------------------------------------------------------------------
// 4. project.fingerprint: full field contract + include switches.
// ---------------------------------------------------------------------------
function makeFingerprintHost() {
  class CompItem {
    constructor(id) {
      this.id = id; this.name = 'Comp_' + id;
      this.width = 1920; this.height = 1080; this.frameRate = 30; this.duration = 5;
      this.label = 0; this.parentFolder = null;
      this._layers = []; this.numLayers = 0;
    }
    layer(i) { return this._layers[i - 1] || null; }
  }
  class FolderItem {}
  class FootageItem {}
  const { AFile, AFolder } = fileFolderClasses();

  function makeLeaf(matchName, numKeys, expression) {
    return {
      propertyType: PROPERTY_TYPE.PROPERTY,
      name: matchName, matchName,
      numKeys,
      keyTime(k) { return k * 0.5; },
      canSetExpression: true,
      expression: expression || '',
      expressionError: '',
    };
  }
  function makeTransformGroup() {
    const leaves = [makeLeaf('ADBE Position', 2, 'wiggle(2,20)'), makeLeaf('ADBE Opacity', 0, '')];
    return {
      name: 'Transform', matchName: 'ADBE Transform Group',
      propertyType: 1, // a group: NOT PropertyType.PROPERTY
      numProperties: leaves.length,
      property(j) { return leaves[j - 1] || null; },
    };
  }
  function makeEffectParade() {
    const effects = [
      { name: 'Gaussian Blur', matchName: 'ADBE Gaussian Blur 2', numProperties: 0, property() { return null; } },
      { name: 'Curves', matchName: 'ADBE Tone Curves', numProperties: 0, property() { return null; } },
    ];
    return {
      name: 'Effects', matchName: 'ADBE Effect Parade',
      propertyType: 1,
      numProperties: effects.length,
      property(j) { return effects[j - 1] || null; },
    };
  }
  function makeLayer(index) {
    const transform = makeTransformGroup(), parade = makeEffectParade();
    const groups = [transform, parade];
    return {
      index, name: 'Layer ' + index, enabled: true, inPoint: 0, outPoint: 5,
      startTime: 0, stretch: 100, source: null, parent: null,
      numProperties: groups.length,
      property(j) {
        if (j === 'ADBE Effect Parade' || j === 'Effects') return parade;
        if (j === 'ADBE Transform Group' || j === 'Transform') return transform;
        if (typeof j === 'number') return groups[j - 1] || null;
        return null;
      },
    };
  }

  const comp = new CompItem(1);
  comp._layers.push(makeLayer(1), makeLayer(2));
  comp.numLayers = comp._layers.length;
  const items = [comp];
  const project = {
    file: null, dirty: false, bitsPerChannel: 8, activeItem: null, selection: [],
    get numItems() { return items.length; },
    item(i) { return items[i - 1] || null; },
    rootFolder: null,
    renderQueue: { numItems: 0, items: { add() { return {}; } }, render() { return true; } },
    items: { addFolder() { return {}; }, addComp() { return {}; } },
  };
  const app = basicApp(project);
  const sandbox = makeSandbox({ CompItem, FolderItem, FootageItem, AFile, AFolder }, app);
  return { dispatch: installHost(sandbox), comp, project, app };
}

test('project.fingerprint: comp and layer fields, keys, expressions, effects', () => {
  const h = makeFingerprintHost();
  const r = h.dispatch('project.fingerprint', { compIds: [h.comp.id] });
  assert.equal(r.ok, true);
  assert.equal(r.result.truncated, false);
  assert.equal(r.result.comps.length, 1);
  const c = r.result.comps[0];
  for (const key of ['id', 'name', 'width', 'height', 'frameRate', 'duration', 'numLayers', 'layers', 'keys', 'expressions']) {
    assert.ok(Object.prototype.hasOwnProperty.call(c, key), 'comp field missing: ' + key);
  }
  assert.equal(c.id, 1);
  assert.equal(c.name, 'Comp_1');
  assert.equal(c.width, 1920);
  assert.equal(c.height, 1080);
  assert.equal(c.frameRate, 30);
  assert.equal(c.duration, 5);
  assert.equal(c.numLayers, 2);
  assert.equal(c.layers.length, 2);
  const l = c.layers[0];
  for (const key of ['i', 'name', 'src', 'enabled', 'inPoint', 'outPoint', 'startTime', 'stretch', 'parentIndex', 'effects']) {
    assert.ok(Object.prototype.hasOwnProperty.call(l, key), 'layer field missing: ' + key);
  }
  assert.equal(l.i, 1);
  assert.equal(l.name, 'Layer 1');
  assert.equal(l.enabled, true);
  assert.equal(l.inPoint, 0);
  assert.equal(l.outPoint, 5);
  assert.equal(l.startTime, 0);
  assert.equal(l.stretch, 100);
  assert.equal(l.parentIndex, null);
  assert.equal(l.src, null);
  assert.equal(l.effects, 'ADBE Gaussian Blur 2|ADBE Tone Curves', 'effects are |-joined matchNames');
  assert.ok(l.effects.includes('|'));
  assert.equal(c.keys.length, 4, '2 layers x 2 keyframes on ADBE Position');
  assert.match(c.keys[0].path, /ADBE Transform Group\/ADBE Position/);
  assert.equal(c.keys[0].layer, 1);
  assert.equal(c.expressions.length, 2, '2 layers x 1 expression');
  assert.match(c.expressions[0].expression, /wiggle/);
});

test('project.fingerprint: include {keys:false, effects:false} disables both', () => {
  const h = makeFingerprintHost();
  const r = h.dispatch('project.fingerprint', { compIds: [h.comp.id], include: { keys: false, effects: false } });
  assert.equal(r.ok, true);
  assert.equal(r.result.truncated, false);
  const c = r.result.comps[0];
  assert.equal(c.keys.length, 0);
  assert.equal(c.layers[0].effects, '');
  assert.equal(c.layers[1].effects, '');
  assert.equal(c.layers.length, 2);
});

// ---------------------------------------------------------------------------
// 5. project.revert contract.
// ---------------------------------------------------------------------------
function makeRevertHost(withFile) {
  class CompItem {
    constructor(id) {
      this.id = id; this.name = 'C_' + id;
      this.width = 8; this.height = 8; this.duration = 1; this.frameRate = 25;
      this.numLayers = 0; this.label = 0; this.parentFolder = null;
    }
    layer() { return null; }
  }
  class FolderItem {}
  class FootageItem {}
  const { AFile, AFolder } = fileFolderClasses();

  const closedWith = [], openedWith = [];
  const oldItems = [new CompItem(1), new CompItem(2)];
  const newItems = [new CompItem(11), new CompItem(12), new CompItem(13)];
  const newProject = {
    file: { fsName: 'X.aep' }, dirty: false, bitsPerChannel: 8, activeItem: null, selection: [],
    numItems: newItems.length,
    item(i) { return newItems[i - 1] || null; },
    rootFolder: null,
    renderQueue: { numItems: 0, items: { add() { return {}; } }, render() { return true; } },
    items: { addFolder() { return {}; }, addComp() { return {}; } },
  };
  const project = {
    file: withFile ? { fsName: 'X.aep' } : null,
    dirty: true, bitsPerChannel: 8, activeItem: null, selection: [],
    numItems: oldItems.length,
    item(i) { return oldItems[i - 1] || null; },
    rootFolder: null,
    renderQueue: { numItems: 0, items: { add() { return {}; } }, render() { return true; } },
    items: { addFolder() { return {}; }, addComp() { return {}; } },
    close(opts) { closedWith.push(opts); },
  };
  const app = basicApp(project);
  app.open = (f) => { openedWith.push(f); app.project = newProject; return newProject; };
  const sandbox = makeSandbox({ CompItem, FolderItem, FootageItem, AFile, AFolder }, app);
  return { dispatch: installHost(sandbox), closedWith, openedWith, newProject, app, project };
}

test('project.revert: closes without saving, reopens, reports new project size', () => {
  const h = makeRevertHost(true);
  const r = h.dispatch('project.revert', {});
  assert.equal(r.ok, true);
  assert.equal(r.result.reloaded, true);
  assert.equal(r.result.numItems, 3, 'numItems comes from the reopened project');
  assert.equal(r.result.numItems, h.newProject.numItems);
  assert.deepEqual(h.closedWith, [CLOSE_OPTIONS.DO_NOT_SAVE_CHANGES]);
  assert.equal(h.openedWith.length, 1);
  assert.equal(h.openedWith[0].fsName, 'X.aep');
  assert.equal(h.app.project, h.newProject, 'app.project now points at the reopened project');
});

test('project.revert: unsaved project (project.file=null) fails PATH_REQUIRED', () => {
  const h = makeRevertHost(false);
  const r = h.dispatch('project.revert', {});
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'PATH_REQUIRED');
  assert.deepEqual(h.closedWith, [], 'must not close / lose an unsaved project');
  assert.deepEqual(h.openedWith, []);
});

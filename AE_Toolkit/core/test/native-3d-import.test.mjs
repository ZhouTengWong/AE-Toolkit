import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../../ae-side/cep-bridge/jsx/host.jsx', import.meta.url), 'utf8');
const classic = 'ADBE Advanced 3d';
const advanced = 'ADBE Calder';

function makeHost({ native = true, available = true, cleanupFails = false, rejectRenderer = false } = {}) {
  const items = [], layers = [], imported = [];
  class File {
    constructor(path) { this.fsName = path; this.exists = true; }
  }
  class ImportOptions { constructor(file) { this.file = file; } }
  class FolderItem { id = 3; }
  class FootageItem {
    constructor(file, id) { this.file = file; this._id = id; this.name = 'Renamed model'; }
    get id() {
      if (this.removed) throw new Error('AE object is invalid after remove');
      return this._id;
    }
    remove() {
      if (cleanupFails) throw new Error('Mock import cleanup failed');
      items.splice(items.indexOf(this), 1);
      this.removed = true;
    }
  }
  class ThreeDModelLayer {
    matchName = 'ADBE 3D Model Layer';
    threeDLayer = true;
  }
  class CompItem {
    id = 1;
    renderers = available ? [classic, advanced] : [classic];
    #renderer = classic;
    get renderer() { return this.#renderer; }
    set renderer(value) { if (!rejectRenderer) this.#renderer = value; }
    layers = {
      add(item, duration) {
        const layer = native ? new ThreeDModelLayer() : { matchName: 'ADBE AV Layer', threeDLayer: true };
        Object.assign(layer, { id: 101, index: layers.length + 1, source: item, name: item.name, duration,
          remove() { layers.splice(layers.indexOf(this), 1); } });
        layers.push(layer);
        return layer;
      },
    };
  }
  const comp = new CompItem();
  const preexisting = new FootageItem(new File('C:/fixture/existing.GLB'), 2);
  const folder = new FolderItem();
  items.push(comp, preexisting, folder);
  const app = {
    beginUndoGroup() {}, endUndoGroup() {},
    project: {
      get numItems() { return items.length; },
      item(index) { return items[index - 1]; },
      importFile(options) {
        imported.push(options);
        const item = new FootageItem(options.file, 4);
        items.push(item);
        return item;
      },
    },
  };
  const box = { $: {}, app, CompItem, FootageItem, FolderItem, File, ImportOptions, ThreeDModelLayer };
  vm.runInNewContext(source, box, { filename: 'host.jsx' });
  const dispatch = (operation, args) => JSON.parse(box.$._aeMcp.dispatch(JSON.stringify({
    type: 'command', id: 'test', operation, args,
  })));
  return { dispatch, comp, imported, layers, items, folder, preexisting };
}

test('native model import verifies the placed layer and activates Advanced 3D', () => {
  const h = makeHost();
  const reply = h.dispatch('project.importFile', { path: 'C:/fixture/model.GLB', compId: 1, parentFolderId: 3 });
  assert.equal(reply.ok, true, JSON.stringify(reply.error));
  assert.equal(reply.result.native3D, true);
  assert.equal(reply.result.matchName, 'ADBE 3D Model Layer');
  assert.equal(reply.result.layerId, 101);
  assert.equal(reply.result.previousRenderer, classic);
  assert.equal(reply.result.renderer, advanced);
  assert.equal(h.comp.renderer, advanced);
  assert.equal(h.items[3].parentFolder, h.folder);
});

test('a plug-in placeholder fails native import and removes only the newly imported footage', () => {
  const h = makeHost({ native: false });
  const reply = h.dispatch('project.importFile', { path: 'C:/fixture/model.gltf', compId: 1 });
  assert.equal(reply.ok, false);
  assert.equal(reply.error.code, 'NATIVE_3D_IMPORTER_REQUIRED');
  assert.equal(reply.error.details.matchName, 'ADBE AV Layer');
  assert.equal(reply.error.details.itemId, 4);
  assert.deepEqual(reply.error.details.cleanupFailed, []);
  assert.deepEqual(h.items, [h.comp, h.preexisting, h.folder]);
  assert.equal(h.layers.length, 0);
  assert.equal(h.comp.renderer, classic);
});

test('native validation of renamed existing footage rejects placeholder but preserves the footage', () => {
  const h = makeHost({ native: false });
  const reply = h.dispatch('layer.addItem', { compId: 1, itemId: 2 });
  assert.equal(reply.error.code, 'NATIVE_3D_IMPORTER_REQUIRED');
  assert.equal(h.layers.length, 0);
  assert.equal(h.items[1], h.preexisting);
  assert.equal(h.comp.renderer, classic);
  const optedOut = h.dispatch('layer.addItem', { compId: 1, itemId: 2, requireNative3D: false });
  assert.equal(optedOut.ok, true);
  assert.equal(optedOut.result.matchName, 'ADBE AV Layer');
});

test('an existing native model can be placed after manual import', () => {
  const h = makeHost();
  const reply = h.dispatch('layer.addItem', { compId: 1, itemId: 2, duration: 3, requireNative3D: true });
  assert.equal(reply.ok, true, JSON.stringify(reply.error));
  assert.equal(reply.result.native3D, true);
  assert.equal(reply.result.id, 101);
  assert.equal(reply.result.renderer, advanced);
  assert.equal(h.layers[0].duration, 3);
  assert.equal(h.imported.length, 0);
});

test('incompatible renderer or invalid strict options fail before import', () => {
  const h = makeHost({ available: false });
  const r = args => h.dispatch('project.importFile', { path: 'C:/fixture/model.obj', ...args });
  assert.equal(r({ compId: 1 }).error.code, 'NATIVE_3D_RENDERER_UNAVAILABLE');
  assert.equal(r({ requireNative3D: true }).error.code, 'INVALID_ARGUMENT');
  assert.equal(r({ compId: 1, sequence: true }).error.code, 'INVALID_ARGUMENT');
  assert.equal(r({ compId: 1, requireNative3D: 'yes' }).error.code, 'INVALID_ARGUMENT');
  assert.equal(h.imported.length, 0);
});

test('an import-only model is explicitly unverified and intentional plug-in imports remain available', () => {
  const h = makeHost({ native: false });
  const unverified = h.dispatch('project.importFile', { path: 'C:/fixture/model.fbx' });
  assert.equal(unverified.ok, true);
  assert.equal(unverified.result.native3D, null);
  assert.match(unverified.result.warning, /^NATIVE_3D_IMPORT_UNVERIFIED/);
  const legacy = h.dispatch('project.importFile', { path: 'C:/fixture/model.fbx', compId: 1, requireNative3D: false });
  assert.equal(legacy.ok, true);
  assert.equal(legacy.result.matchName, 'ADBE AV Layer');
  assert.equal(h.comp.renderer, classic);
});

test('renderer and cleanup failure report the specific incomplete reversal', () => {
  const h = makeHost({ rejectRenderer: true });
  const noRenderer = h.dispatch('project.importFile', { path: 'C:/fixture/model.glb', compId: 1 });
  assert.equal(noRenderer.error.code, 'NATIVE_3D_RENDERER_UNAVAILABLE');
  assert.equal(h.layers.length, 0);
  assert.equal(h.items.length, 3);
  const w = makeHost({ native: false, cleanupFails: true });
  const cleanupError = w.dispatch('project.importFile', { path: 'C:/fixture/model.glb', compId: 1 });
  assert.equal(cleanupError.error.code, 'NATIVE_3D_IMPORTER_REQUIRED');
  assert.deepEqual(cleanupError.error.details.cleanupFailed, ['item']);
});

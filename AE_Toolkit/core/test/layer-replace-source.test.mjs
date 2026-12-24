import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../../ae-side/cep-bridge/jsx/host.jsx', import.meta.url), 'utf8');

function host({ native = false, locked = false, nullLayer = false, available = true, behavior = 'replace' } = {}) {
  class CompItem { constructor(id, name) { Object.assign(this, { id, name }); } }
  class FootageItem {
    constructor(id, path) { Object.assign(this, { id, name: path, file: { fsName: path } }); }
  }
  class FolderItem { id = 6; }
  const comp = new CompItem(1, 'Map');
  const oldComp = new CompItem(2, 'Roads A');
  const newComp = new CompItem(3, 'Roads B');
  const oldModel = new FootageItem(4, 'C:/fixture/old.glb');
  const newModel = new FootageItem(5, 'C:/fixture/new.gltf');
  const otherFootage = new FootageItem(7, 'C:/fixture/new.png');
  const items = [comp, oldComp, newComp, oldModel, newModel, new FolderItem(), otherFootage];
  const calls = [], originalSource = native ? oldModel : oldComp;
  const layer = {
    id: 101, index: 1, name: 'Renamed in timeline', startTime: -0.25, inPoint: 0.5, outPoint: 3.25,
    stretch: 80, effects: [{ name: 'Blur', value: 4 }], keys: [0.5, 1.25], locked, nullLayer,
    matchName: native ? 'ADBE 3D Model Layer' : 'ADBE AV Layer', source: originalSource,
    remove() { assert.fail('Replacing a source must never remove the original layer'); },
  };
  if (available) layer.replaceSource = function (candidate, fixExpressions) {
    calls.push([candidate.id, fixExpressions]);
    if (behavior === 'noop') return;
    this.source = candidate;
    if (behavior === 'downgrade') this.matchName = 'ADBE AV Layer';
    if (behavior === 'throw') throw Error('mock renderer rejected source');
  };
  const otherLayer = { id: 102, index: 2, name: 'Another use', source: originalSource };
  const layers = [layer, otherLayer];
  comp.numLayers = layers.length;
  comp.layer = index => layers[index - 1];
  comp.layers = { add() { assert.fail('Replacing a source must never rebuild a layer'); } };
  const undo = [];
  const box = { $: {}, CompItem, FootageItem, FolderItem, app: {
    beginUndoGroup(name) { undo.push(name); },
    endUndoGroup() { undo.push('end'); },
    project: { numItems: items.length, item: index => items[index - 1] },
  } };
  vm.runInNewContext(source, box, { filename: 'host.jsx' });
  const replace = args => JSON.parse(box.$._aeMcp.dispatch(JSON.stringify({
    type: 'command', id: 'replace', operation: 'layer.replaceSource',
    args: { compId: 1, layer: { id: 101 }, itemId: native ? 5 : 3, ...args },
  })));
  return { replace, layer, otherLayer, calls, undo, comp, originalSource };
}

test('replaceSource keeps existing layer identity, settings, and other uses of the old precomp', () => {
  const h = host();
  const { source: ignored, ...properties } = h.layer;
  const response = h.replace({ expectedSourceId: 2 });
  assert.equal(response.ok, true, JSON.stringify(response.error));
  assert.equal(response.result.id, 101);
  assert.equal(response.result.sourceId, 3);
  assert.equal(response.result.previousSourceId, 2);
  assert.equal(response.result.replaced, true);
  assert.equal(response.result.native3D, false);
  assert.deepEqual(h.calls, [[3, false]]);
  assert.equal(h.comp.layer(1), h.layer);
  assert.equal(h.otherLayer.source, h.originalSource);
  const { source: replaced, ...after } = h.layer;
  assert.deepEqual(after, properties);
  assert.equal(replaced.id, 3);
  assert.deepEqual(h.undo, ['MCP: layer.replaceSource', 'end']);
});

test('replaceSource passes explicit expression repair and avoids invoking AE on same-source updates', () => {
  const h = host();
  const unchanged = h.replace({ itemId: 2 });
  assert.equal(unchanged.ok, true, JSON.stringify(unchanged.error));
  assert.equal(unchanged.result.replaced, false);
  assert.deepEqual(h.calls, []);
  assert.equal(h.replace({ fixExpressions: true }).ok, true);
  assert.deepEqual(h.calls, [[3, true]]);
});

test('stale source, non-AV target, self-reference and unsupported layer are rejected before replacement', () => {
  const h = host();
  const stale = h.replace({ expectedSourceId: 8 });
  assert.equal(stale.error.code, 'LAYER_SOURCE_CHANGED');
  assert.equal(stale.error.details.sourceId, 2);
  assert.equal(stale.error.details.executed, false);
  assert.equal(h.replace({ itemId: 6 }).error.code, 'INVALID_LAYER_SOURCE');
  assert.equal(h.replace({ itemId: 1 }).error.code, 'LAYER_SOURCE_RECURSION');
  assert.equal(h.replace({ itemId: true }).error.code, 'INVALID_ARGUMENT');
  assert.equal(h.replace({ expectedSourceId: null }).error.code, 'INVALID_ARGUMENT');
  assert.equal(h.replace({ fixExpressions: 1 }).error.code, 'INVALID_ARGUMENT');
  assert.deepEqual(h.calls, []);
  assert.equal(host({ locked: true }).replace().error.code, 'LAYER_LOCKED');
  assert.equal(host({ nullLayer: true }).replace().error.code, 'LAYER_SOURCE_UNSUPPORTED');
  assert.equal(host({ available: false }).replace().error.code, 'LAYER_SOURCE_UNSUPPORTED');
});

test('native 3D replacement requires model footage and a verified read-back', () => {
  const h = host({ native: true });
  assert.equal(h.replace({ itemId: 7 }).error.code, 'INVALID_LAYER_SOURCE');
  const response = h.replace();
  assert.equal(response.ok, true, JSON.stringify(response.error));
  assert.equal(response.result.native3D, true);
  assert.equal(response.result.matchName, 'ADBE 3D Model Layer');
  assert.equal(response.result.sourceId, 5);

  const stuck = host({ native: true, behavior: 'noop' }).replace();
  assert.equal(stuck.error.code, 'LAYER_SOURCE_REPLACE_UNVERIFIED');
  assert.equal(stuck.error.details.sourceId, 4);
  assert.equal(stuck.error.details.requestedSourceId, 5);

  const downgraded = host({ native: true, behavior: 'downgrade' }).replace();
  assert.equal(downgraded.error.code, 'LAYER_SOURCE_REPLACE_UNVERIFIED');
  assert.equal(downgraded.error.details.sourceId, 5);
  assert.equal(downgraded.error.details.matchName, 'ADBE AV Layer');
});

test('an AE failure after changing the source reports the current source for recovery', () => {
  const response = host({ behavior: 'throw' }).replace();
  assert.equal(response.error.code, 'LAYER_SOURCE_REPLACE_FAILED');
  assert.equal(response.error.details.previousSourceId, 2);
  assert.equal(response.error.details.sourceId, 3);
  assert.equal(response.error.details.executed, true);
  assert.match(response.error.details.hostError, /mock renderer rejected source/);
});

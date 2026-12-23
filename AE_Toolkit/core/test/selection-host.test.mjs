import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const hostSource = readFileSync(new URL('../../ae-side/cep-bridge/jsx/host.jsx', import.meta.url), 'utf8');
const types = { PROPERTY: 1, INDEXED_GROUP: 2, NAMED_GROUP: 3 };
const values = { OneD: 1, TwoD: 2, SHAPE: 3, MARKER: 4, CUSTOM_VALUE: 5, TEXT_DOCUMENT: 6 };

class CompItem {
  constructor(details = {}) {
    Object.assign(this, {
      id: 71, name: '主合成', frameRate: 24, time: 0, displayStartTime: 0,
      selectedLayers: [], selectedProperties: [],
      layer() { assert.fail('selection.get must not scan the composition layers'); },
    });
    Object.defineProperties(this, Object.getOwnPropertyDescriptors(details));
  }
}

function mockProperty(parent, details = {}) {
  const property = {
    name: '不透明度', matchName: 'ADBE Opacity', propertyType: types.PROPERTY,
    propertyValueType: values.OneD, propertyDepth: (parent.propertyDepth ?? 0) + 1,
    propertyGroup(distance) {
      assert.equal(distance, 1);
      return parent;
    },
    selectedKeys: [],
  };
  return Object.freeze(Object.defineProperties(property, Object.getOwnPropertyDescriptors(details)));
}

function makeHost(activeItem, format) {
  const app = {
    project: Object.freeze({ activeItem, dirty: false }),
    beginUndoGroup() { assert.fail('selection.get opened an undo group'); },
    endUndoGroup() { assert.fail('selection.get closed an undo group'); },
  };
  const sandbox = vm.createContext({
    $: {}, app, CompItem, JSON: undefined, PropertyType: types, PropertyValueType: values,
    timeToCurrentFormat: format,
  });
  vm.runInContext(hostSource, sandbox, { filename: 'host.jsx' });
  return {
    app,
    vector: vm.runInContext('[23, 42]', sandbox),
    read() {
      const response = JSON.parse(sandbox.$._aeMcp.dispatch(JSON.stringify({
        id: 'selection', type: 'command', operation: 'selection.get', args: {},
      })));
      assert.equal(response.ok, true, JSON.stringify(response.error));
      return response.result;
    },
  };
}

test('selection.get returns the same empty shape with no project, no active item or footage active', () => {
  assert.doesNotMatch(hostSource, /[^\x00-\x7F]/);
  const expected = {
    comp: null, layers: [], properties: [], time: null, frame: null, timecode: null,
    selectedKeyCount: 0, truncated: false,
  };
  const host = makeHost({ id: 2, name: '素材' });
  assert.deepEqual(host.read(), expected);
  host.app.project = { activeItem: null };
  assert.deepEqual(host.read(), expected);
  host.app.project = null;
  assert.deepEqual(host.read(), expected);
});

test('selection.get preserves selected layers, named and indexed paths, Chinese names and exact key times', () => {
  const first = Object.freeze({ id: 101, index: 2, name: '标题层' });
  const second = Object.freeze({ index: 7, name: '图形层', get id() { throw new Error('AE 17'); } });
  const transform = mockProperty(first, {
    name: '变换', matchName: 'ADBE Transform Group', propertyType: types.NAMED_GROUP,
    get selectedKeys() { assert.fail('property groups do not expose selectedKeys'); },
  });
  const effects = mockProperty(second, { matchName: 'ADBE Effect Parade', propertyType: types.INDEXED_GROUP });
  const effect = mockProperty(effects, { matchName: 'ADBE Test FX', propertyType: types.NAMED_GROUP, propertyIndex: 2 });
  const comp = new CompItem({ time: 0.5, displayStartTime: 3600, displayStartFrame: 86400 });
  let formatterArguments;
  const host = makeHost(comp, (time, fps, isDuration) => {
    formatterArguments = [time, fps, isDuration];
    return '1:00:00:12';
  });
  const position = mockProperty(transform, {
    name: '位置', matchName: 'ADBE Position', propertyValueType: values.TwoD,
    selectedKeys: [2, 4], keyTime: (index) => index === 2 ? 0.12500007 : 0.8982143,
    keyValue(index) { if (index === 2) return host.vector; throw new Error('Unreadable value'); },
  });
  const amount = mockProperty(effect, {
    name: '数量', matchName: 'ADBE Test FX-0001', selectedKeys: [1],
    keyTime: () => 4 / 3, keyValue: () => 37,
  });
  comp.selectedLayers = Object.freeze([first, second]);
  comp.selectedProperties = Object.freeze([transform, position, amount]);
  Object.freeze(comp);
  assert.deepEqual(host.read(), {
    comp: { id: 71, name: '主合成', frameRate: 24 },
    layers: [{ id: 101, index: 2, name: '标题层' }, { id: null, index: 7, name: '图形层' }],
    properties: [
      { layerId: 101, layerIndex: 2, name: '变换', matchName: 'ADBE Transform Group',
        path: ['ADBE Transform Group'], selectedKeys: [] },
      { layerId: 101, layerIndex: 2, name: '位置', matchName: 'ADBE Position',
        path: ['ADBE Transform Group', 'ADBE Position'],
        selectedKeys: [{ index: 2, time: 0.12500007, value: [23, 42] }, { index: 4, time: 0.8982143 }] },
      { layerId: null, layerIndex: 7, name: '数量', matchName: 'ADBE Test FX-0001',
        path: ['ADBE Effect Parade', 2, 'ADBE Test FX-0001'],
        selectedKeys: [{ index: 1, time: 4 / 3, value: 37 }] },
    ],
    time: 0.5, frame: 86412, timecode: '1:00:00:12', selectedKeyCount: 3, truncated: false,
  });
  assert.deepEqual(formatterArguments, [3600.5, 24, false]);
});

test('selection.get falls back to signed timecode on older hosts and reads fresh selection', () => {
  const comp = new CompItem({
    frameRate: 24000 / 1001, displayStartTime: -2400 / (24000 / 1001),
    get displayStartFrame() { throw new Error('AE 17.0'); },
  });
  const host = makeHost(comp);
  assert.equal(host.read().timecode, '-00:01:40:00');
  comp.time = 1 / comp.frameRate;
  comp.selectedLayers = [{ id: 3, name: '选择', index: 1 }];
  const updated = host.read();
  assert.equal(updated.frame, -2399);
  assert.equal(updated.timecode, '-00:01:39:23');
  assert.deepEqual(updated.layers, [{ id: 3, name: '选择', index: 1 }]);
});

test('selection.get caps detail and expensive reads while counting keys outside the response', () => {
  let keyReads = 0;
  let shapeReads = 0;
  let latePathReads = 0;
  const selectedLayers = Array.from({ length: 101 }, (_, i) => ({ id: i + 1, index: i + 1, name: `Layer ${i + 1}` }));
  const first = mockProperty(selectedLayers[0], {
    propertyValueType: values.SHAPE,
    selectedKeys: Array.from({ length: 250 }, (_, i) => i + 1),
    keyTime(index) { keyReads += 1; return index / 24; },
    keyValue() { shapeReads += 1; return {}; },
  });
  const middle = selectedLayers.slice(1, 100).map((layer) => mockProperty(layer));
  const last = mockProperty(selectedLayers[100], {
    selectedKeys: [1, 2],
    propertyGroup() { latePathReads += 1; return selectedLayers[100]; },
  });
  const result = makeHost(new CompItem({ selectedLayers, selectedProperties: [first, ...middle, last] })).read();
  assert.equal(result.truncated, true);
  assert.equal(result.layers.length, 100);
  assert.equal(result.properties.length, 100);
  assert.equal(result.properties[0].selectedKeys.length, 200);
  assert.equal('value' in result.properties[0].selectedKeys[0], false);
  assert.equal(keyReads, 200);
  assert.equal(shapeReads, 0);
  assert.equal(latePathReads, 0);
  assert.equal(result.selectedKeyCount, 252);
});

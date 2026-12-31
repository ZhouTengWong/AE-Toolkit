// Offline regression: exercise actual ExtendScript host dispatch, not a parallel
// resolver implementation. The mock deliberately returns the FIRST match for
// duplicate names/matchNames, as AE's PropertyGroup.property(name) does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../../ae-side/cep-bridge/jsx/host.jsx', import.meta.url), 'utf8');

function makeHost() {
  const writes = [];
  let reads = 0;
  const PropertyType = { PROPERTY: 1, INDEXED_GROUP: 2, NAMED_GROUP: 3 };
  const PropertyValueType = { OneD: 1, TwoD: 2, TwoD_SPATIAL: 3, ThreeD: 4, ThreeD_SPATIAL: 5, COLOR: 6, SHAPE: 7, TEXT_DOCUMENT: 8 };
  const KeyframeInterpolationType = { LINEAR: 1, BEZIER: 2, HOLD: 3 };
  class CompItem {}
  class FolderItem {}
  class FootageItem {}
  class Shape {}
  class File {}
  class Folder {}
  const refs = {};
  function leaf(id, name, matchName, value, valueType = PropertyValueType.OneD) {
    const p = {
      name, matchName, propertyType: PropertyType.PROPERTY, propertyValueType: valueType,
      canVaryOverTime: true, canSetExpression: true, expressionEnabled: false, expressionError: '',
      expression: id.startsWith('mask') ? 'value' : '', keys: id.startsWith('mask') ? [{ time: 0, value }] : [],
      get numKeys() { return this.keys.length; },
      _value: value,
      get value() { reads++; return this._value; },
      valueAtTime() { reads++; return this._value; },
      setValue(v) { writes.push(['set', id, v]); this._value = v; },
      setValueAtTime(t, v) { writes.push(['key', id, t, v]); this._value = v; this.keys.push({ time: t, value: v }); },
      keyTime(i) { return this.keys[i - 1].time; },
      keyValue(i) { return this.keys[i - 1].value; },
      keyInInterpolationType() { return KeyframeInterpolationType.LINEAR; },
      keyOutInterpolationType() { return KeyframeInterpolationType.LINEAR; },
      setInterpolationTypeAtKey() {},
      removeKey(i) { writes.push(['remove', id, i]); this.keys.splice(i - 1, 1); },
      nearestKeyIndex() { return this.keys.length; },
    };
    refs[id] = p;
    return p;
  }
  const group = (name, matchName, children, propertyType = PropertyType.INDEXED_GROUP) => ({
    name, matchName, propertyType, children,
    get numProperties() { return this.children.length; },
    property(ref) {
      if (typeof ref === 'number') return this.children[ref - 1] || null;
      return this.children.find(child => child.name === ref || child.matchName === ref) || null;
    },
  });
  const mask1 = group('Mask 1', 'ADBE Mask Atom', [leaf('mask1', 'Mask Opacity', 'ADBE Mask Opacity', 11)]);
  const mask2 = group('Mask 2', 'ADBE Mask Atom', [leaf('mask2', 'Mask Opacity', 'ADBE Mask Opacity', 22)]);
  const masks = group('Masks', 'ADBE Mask Parade', [mask1, mask2]);
  const transform = group('Transform', 'ADBE Transform Group', [
    leaf('position', 'Position', 'ADBE Position', [2, 4, 0], PropertyValueType.ThreeD_SPATIAL),
    leaf('opacity', 'Opacity', 'ADBE Opacity', 100),
  ], PropertyType.NAMED_GROUP);
  const styles = group('Layer Styles', 'ADBE Layer Styles', [
    group('Blending Options', 'ADBE Blend Options Group', [
      group('Advanced Blending', 'ADBE Blend Advanced', [
        leaf('fill', 'Fill Opacity', 'ADBE Layer Fill Opacity2', 0),
        leaf('complex', 'Shape Data', 'ADBE Vector Shape', new Shape(), PropertyValueType.SHAPE),
      ], PropertyType.NAMED_GROUP),
    ], PropertyType.NAMED_GROUP),
  ], PropertyType.NAMED_GROUP);
  const layer = Object.assign(group('Hero', 'ADBE AV Layer', [masks, transform, styles], PropertyType.NAMED_GROUP), {
    id: 42, index: 1, threeDLayer: false, locked: false, enabled: true, source: null,
    inPoint: 0, outPoint: 10, startTime: 0, stretch: 100, parent: null,
  });
  function indexChildren(parent) {
    if (!parent.children) return;
    parent.children.forEach((child, i) => {
      child.parentProperty = parent; child.propertyIndex = i + 1; indexChildren(child);
    });
  }
  indexChildren(layer);
  const comp = Object.assign(new CompItem(), { id: 1, name: 'Comp', width: 1920, height: 1080, duration: 10, frameRate: 60, time: 0, numLayers: 1, layer() { return layer; } });
  const project = { file: null, dirty: false, numItems: 1, activeItem: comp, selection: [], item() { return comp; }, renderQueue: { numItems: 0 } };
  const app = { version: '27.0', project, beginUndoGroup() {}, endUndoGroup() {} };
  const context = vm.createContext({ $: {}, app, CompItem, FolderItem, FootageItem, Shape, File, Folder, PropertyType, PropertyValueType, KeyframeInterpolationType });
  vm.runInContext(source, context, { filename: 'host.jsx' });
  let counter = 0;
  const dispatch = (operation, args = {}) => JSON.parse(context.$._aeMcp.dispatch(JSON.stringify({
    id: 'p-' + (++counter), type: 'command', operation, args: { compId: 1, layer: { id: 42 }, ...args },
  })));
  return { dispatch, writes, refs, masks, mask1, mask2, layer, get valueReads() { return reads; }, indexChildren };
}

const ambiguous = ['ADBE Mask Parade', 'ADBE Mask Atom', 'ADBE Mask Opacity'];

test('duplicate mask matchName is rejected, never writes the first mask', () => {
  const h = makeHost();
  for (const [operation, args] of [
    ['property.get', {}], ['property.set', { value: 99 }],
    ['property.keyframes', { keyframes: [{ time: 1, value: 99 }], replaceExisting: true }],
    ['property.expression', { expression: '99' }],
  ]) {
    const result = h.dispatch(operation, { propertyPath: ambiguous, ...args });
    assert.equal(result.ok, false, JSON.stringify(result));
    assert.equal(result.error.code, 'PROPERTY_PATH_AMBIGUOUS');
    assert.equal(result.error.details.executed, false);
    assert.equal(result.error.details.candidateCount, 2);
    assert.deepEqual(result.error.details.candidates.map(c => c.indexPath), [[1, 1], [1, 2]]);
    assert.deepEqual(result.error.details.candidates.map(c => c.name), ['Mask 1', 'Mask 2']);
  }
  assert.deepEqual(h.writes, []);
  assert.equal(h.refs.mask1._value, 11);
  assert.equal(h.refs.mask2._value, 22);
  assert.equal(h.refs.mask1.expression, 'value');
});

test('guarded read paths select the exact mask, support unique legacy names, fail stale selectors', () => {
  const h = makeHost();
  const read = h.dispatch('property.get', { propertyPath: 'ADBE Mask Parade/2/ADBE Mask Opacity' });
  assert.equal(read.ok, true, JSON.stringify(read));
  assert.equal(read.result.value, 22);
  assert.deepEqual(read.result.indexPath, [1, 2, 1]);
  assert.deepEqual(read.result.matchNamePath, ['ADBE Mask Parade', 'ADBE Mask Atom', 'ADBE Mask Opacity']);
  assert.deepEqual(read.result.guardedPath[1], { index: 2, matchName: 'ADBE Mask Atom', name: 'Mask 2' });
  const byUniqueName = h.dispatch('property.get', { propertyPath: 'Masks/Mask 2/Mask Opacity' });
  assert.equal(byUniqueName.result.value, 22);
  const write = h.dispatch('property.set', { propertyPath: read.result.guardedPath, time: 2, value: 77 });
  assert.equal(write.ok, true, JSON.stringify(write));
  assert.equal(h.refs.mask1._value, 11);
  assert.equal(h.refs.mask2._value, 77);
  assert.deepEqual(h.writes, [['key', 'mask2', 2, 77]]);
  h.masks.children.reverse(); h.indexChildren(h.layer);
  const stale = h.dispatch('property.set', { propertyPath: read.result.guardedPath, time: 3, value: 55 });
  assert.equal(stale.error.code, 'PROPERTY_PATH_CHANGED');
  assert.equal(stale.error.details.actual.name, 'Mask 1');
  assert.equal(h.writes.length, 1);
});

test('duplicates with identical display names require numeric index; unreadable indexed siblings fail closed', () => {
  const h = makeHost();
  h.mask2.name = 'Mask 1';
  const ambiguousName = h.dispatch('property.get', { propertyPath: 'Masks/Mask 1/Mask Opacity' });
  assert.equal(ambiguousName.error.code, 'PROPERTY_PATH_AMBIGUOUS');
  assert.equal(h.dispatch('property.get', { propertyPath: [1, 2, 1] }).result.value, 22);
  h.masks.property = function (ref) {
    if (ref === 2) throw new Error('inaccessible property');
    return typeof ref === 'number' ? this.children[ref - 1] : this.children[0];
  };
  const unverifiable = h.dispatch('property.set', { propertyPath: ambiguous, time: 2, value: 88 });
  assert.equal(unverifiable.error.code, 'PROPERTY_PATH_UNVERIFIED');
  assert.deepEqual(h.writes, []);
});

test('bounded property tree reveals nested style and mask paths without reading values by default', () => {
  const h = makeHost();
  const count = h.valueReads;
  const tree = h.dispatch('property.get', { propertyPath: 'ADBE Layer Styles', tree: { maxDepth: 8, maxNodes: 100 } });
  assert.equal(tree.ok, true, JSON.stringify(tree));
  assert.equal(h.valueReads, count);
  assert.equal(tree.result.nodesReturned, 5);
  const fill = tree.result.tree.children[0].children[0].children[0];
  assert.equal(fill.matchName, 'ADBE Layer Fill Opacity2');
  assert.deepEqual(fill.indexPath, [3, 1, 1, 1]);
  assert.equal('value' in fill, false);
  const exact = h.dispatch('property.get', { propertyPath: fill.guardedPath });
  assert.equal(exact.result.value, 0);
  const limited = h.dispatch('property.get', { propertyPath: 'ADBE Layer Styles', tree: { maxDepth: 1, maxNodes: 2 } });
  assert.equal(limited.result.truncated, true);
  assert.equal(limited.result.nodesReturned, 2);
  const values = h.dispatch('property.get', { propertyPath: 'ADBE Layer Styles', tree: { includeValues: true } });
  const children = values.result.tree.children[0].children[0].children;
  assert.equal(children[0].value, 0);
  assert.equal(children[1].valueOmitted, 'complexValue');
  assert.equal(h.dispatch('property.get', { propertyPath: 'ADBE Layer Styles', tree: { maxNodes: 5000 } }).error.code, 'INVALID_ARGUMENT');
});

test('property.get discloses true expression transform dimension despite padded DOM value', () => {
  const h = makeHost();
  const result = h.dispatch('property.get', { propertyPath: 'transform/position' });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.result.scriptingValueDimensions, 3);
  assert.equal(result.result.expressionValueDimensions, 2);
  assert.deepEqual(result.result.indexPath, [2, 1]);
});

test('fingerprint retains legacy path but adds unambiguous indexPath and opt-in guards', () => {
  const h = makeHost();
  const first = h.dispatch('project.fingerprint', { compIds: [1] });
  assert.equal(first.ok, true);
  const keys = first.result.comps[0].keys;
  assert.equal(keys.length, 2);
  assert.equal(keys[0].path, keys[1].path);
  assert.deepEqual(keys.map(k => k.indexPath), [[1, 1, 1], [1, 2, 1]]);
  assert.equal('guardedPath' in keys[0], false);
  const rich = h.dispatch('project.fingerprint', { compIds: [1], include: { propertySelectors: true } });
  const expressions = rich.result.comps[0].expressions;
  assert.equal(expressions.length, 2);
  assert.equal(expressions[1].guardedPath[1].name, 'Mask 2');
  const read = h.dispatch('property.get', { propertyPath: expressions[1].guardedPath });
  assert.equal(read.result.value, 22);
});

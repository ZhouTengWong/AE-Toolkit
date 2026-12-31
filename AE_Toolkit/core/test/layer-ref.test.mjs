// S4/S5 (2026-12-03) offline tests: run the REAL host.jsx inside a minimal
// ExtendScript-like VM sandbox (no After Effects needed) and call
// $._aeMcp.dispatch() directly. Covers:
//   T4-1 layer addressing by name / id / ambiguous ref (AE-034)
//   T4-2 effect parameter keyframes + includeParams + en/zh aliases (AE-033)
//   T5-1 project.importFile live vs headless shape conversion (AE-050)
// These are PLAIN assert() tests in a NEW file on purpose: qa-full's C1.3
// "50/50" gate reads _work/{smoke,policy,host}-results.json, and host-jsx.test.mjs
// owns host-results.json's 9-check artifact. Adding record() calls there would
// silently change that artifact, so layer ref tests live here instead.
// Boundary: mocks AE objects; proves JS control flow only, NOT AE DOM behavior.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const CORE = dirname(dirname(fileURLToPath(import.meta.url)));
const ROOT = dirname(CORE);
const JSX = join(ROOT, 'ae-side', 'cep-bridge', 'jsx', 'host.jsx');
const SRC = readFileSync(JSX, 'utf8');

/**
 * Build a self-contained VM realm with a small but complete AE mock.
 * opts.headless=true emulates runner.jsx setting $._aeMcp.headless after
 * $.evalFile() so isHeadless() takes the HEADLESS_IMPORT_ONLY branch.
 */
function makeSandbox(opts = {}) {
  const calls = { setValue: 0, setValueAtTime: [], executeCommand: 0, findMenuCommandId: 0 };

  class CompItem { constructor(id) { this.id = id; } }
  class FolderItem {}
  class FootageItem {}
  class AFile {
    constructor(p) { this.fsName = String(p); this.name = String(p).split(/[\\/]/).pop(); }
    get exists() { return true; }
  }
  class AFolder { constructor(p) { this.fsName = String(p); } get exists() { return true; } getFiles() { return []; } }
  class ImportOptions { constructor(f) { this.file = f; } }
  class MarkerValue { constructor(c) { this.comment = c; this.duration = 0; } }
  class Shape { constructor() { this.vertices = []; } }
  const PropertyType = { PROPERTY: 0 };
  // OneD is deliberately NOT TEXT_DOCUMENT/SHAPE so setPropertyValue() takes
  // the plain converted=value path (and still calls setValueAtTime when timed).
  const PropertyValueType = { TEXT_DOCUMENT: 1, SHAPE: 2, OneD: 3, TwoD: 4, ThreeD: 5, TwoD_SPATIAL: 6 };
  const KeyframeInterpolationType = { LINEAR: 0, BEZIER: 1, HOLD: 2 };
  class TextDocument {}
  class CameraLayer {}
  class LightLayer {}
  class KeyframeEase {
    constructor(speed, influence) { this.speed = speed; this.influence = influence; }
  }

  function makeSubProp(name, value) {
    return {
      name, matchName: name, propertyType: PropertyType.PROPERTY,
      propertyValueType: PropertyValueType.OneD, propertyIndex: 0, numProperties: 0,
      canVaryOverTime: true, canSetExpression: true, numKeys: 0, _value: value,
      get value() { return this._value; }, set value(v) { this._value = v; },
      setValue(v) { calls.setValue += 1; this._value = v; },
      setValueAtTime(t, v) { calls.setValueAtTime.push([t, v]); this._value = v; this.numKeys += 1; },
      valueAtTime() { return this._value; },
      keyTime() { return 0; }, keyValue() { return this._value; },
      keyInInterpolationType() { return 'LINEAR'; }, keyOutInterpolationType() { return 'LINEAR'; },
      setInterpolationTypeAtKey() {}, removeKey() {}, nearestKeyIndex() { return 1; },
      property() { return null; },
    };
  }

  const birthRate = makeSubProp('Birth Rate', 0.5);
  const opacity = makeSubProp('Opacity', 100);
  const subProps = [birthRate, opacity];
  const fx = {
    name: 'CC Particle World', matchName: 'ADBE CC Particle World', enabled: true,
    propertyIndex: 1, numProperties: subProps.length,
    // case-SENSITIVE on purpose: "birth rate"/"\u4e0d\u900f\u660e\u5ea6" only
    // resolve through EFFECT_PARAM_ALIASES -> proves the alias table is used.
    property(ref) {
      if (typeof ref === 'number') return subProps[ref - 1] || null;
      for (let i = 0; i < subProps.length; i += 1) if (subProps[i].name === ref || subProps[i].matchName === ref) return subProps[i];
      return null;
    },
    remove() {},
  };
  const parade = {
    name: 'Effects', matchName: 'ADBE Effect Parade', numProperties: 1,
    property(ref) {
      if (ref === 1 || ref === fx.name || ref === fx.matchName || ref === 'ADBE Effect Parade') return fx;
      return null;
    },
    canAddProperty() { return false; }, addProperty() { return fx; },
  };

  function makeLayer(index, name, id, matchName) {
    return {
      index, name, id, matchName: matchName || 'ADBE AV Layer',
      enabled: true, locked: false, shy: false, solo: false, selected: false, label: 0,
      startTime: 0, inPoint: 0, outPoint: 10, stretch: 100, hasVideo: true, hasAudio: false,
      threeDLayer: false, adjustmentLayer: false, guideLayer: false, parent: null, source: null,
      numProperties: 1, property(ref) { return ref === 'ADBE Effect Parade' ? parade : null; },
      remove() {}, duplicate() { return this; }, moveBefore() {},
    };
  }

  const layers = [
    makeLayer(1, 'Hero', 11),
    makeLayer(2, 'Dup', 42),
    makeLayer(3, 'Dup', 43),
  ];
  const comp = new CompItem(1);
  comp.name = 'Main'; comp.time = 0; comp.numLayers = layers.length;
  comp.layer = (i) => layers[i - 1] || null;
  comp.selectedLayers = [];
  let lastAdded = null;
  comp.layers = {
    add(item) {
      const ly = makeLayer(layers.length + 1, item.name || 'Imported', 77);
      layers.push(ly); comp.numLayers = layers.length; lastAdded = ly;
      return ly;
    },
  };

  const importedItem = { id: 99, name: 'logo.svg', label: 0, parentFolder: null, type: 'footage' };
  const project = {
    numItems: 1, file: null, dirty: false, bitsPerChannel: 8, activeItem: null, selection: [],
    renderQueue: { numItems: 0, items: { add() { return {}; } }, render() { return true; } },
    item(i) { return i === 1 ? comp : null; },
    importFile() { return importedItem; },
    save() {},
  };
  const app = {
    name: 'After Effects', version: '27.0', buildName: '27.0.0.78', project,
    beginUndoGroup() {}, endUndoGroup() {},
    // beginSuppressDialogs intentionally ABSENT: executeSuppressed() then skips
    // the dialog-suppression path, matching the VM's minimal environment.
    findMenuCommandId(label) { calls.findMenuCommandId += 1; assert.ok(/Create Shapes from Vector Layer/.test(label)); return 4242; },
    executeCommand(id) {
      calls.executeCommand += 1; assert.equal(id, 4242);
      // AE replaces the footage layer with a shape layer; emulate that.
      if (lastAdded) lastAdded.matchName = 'ADBE Vector Layer';
    },
  };
  const sandbox = {
    $: {}, app, CompItem, FolderItem, FootageItem, File: AFile, Folder: AFolder,
    ImportOptions, MarkerValue, Shape, TextDocument, CameraLayer, LightLayer,
    PropertyType, PropertyValueType, KeyframeInterpolationType, KeyframeEase,
    BlendingMode: { NORMAL: 0 }, console,
  };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(SRC, ctx, { filename: 'host.jsx' });
  // runner.jsx sets this right after $.evalFile(hostPath) for -noui runs.
  sandbox.$._aeMcp.headless = opts.headless === true;

  const dispatch = (operation, args = {}) => JSON.parse(sandbox.$._aeMcp.dispatch(JSON.stringify({
    type: 'command', id: 't-' + Math.random().toString(36).slice(2), operation, args,
  })));
  return { dispatch, calls, ctx, birthRate, opacity, comp, PropertyValueType };
}

const opacityArgs = { compId: 1, layerIndex: 1, propertyPath: ['ADBE Effect Parade', 1, 2] };
const makeEase = (influence, speed = 0) => ({ speed, influence });

test('long mask names fall back to an exact indexed match, with number paths for duplicate names', () => {
  const { dispatch, comp, opacity } = makeSandbox();
  const name = '原始地图轮廓与管廊遮罩用于实际画面检查';
  const maskOpacity = 'ADBE Mask Opacity';
  const first = Object.create(opacity);
  const second = Object.create(opacity);
  first._value = 20;
  second._value = 40;
  const masks = [null, first, second].map(leaf => leaf && {
    name, matchName: 'ADBE Mask Atom',
    property(ref) { return ref === maskOpacity ? leaf : null; },
  });
  const maskParade = {
    numProperties: masks.length,
    property(ref) {
      if (typeof ref === 'number') return masks[ref - 1] ?? null;
      if (Buffer.byteLength(ref, 'utf8') > 39) throw new Error('property(name) allows only 39 bytes after conversion');
      return null;
    },
  };
  const layer = comp.layer(1);
  layer.property = ref => ref === 'ADBE Mask Parade' ? maskParade : null;
  const target = { compId: 1, layerIndex: 1 };
  const read = propertyPath => dispatch('property.get', { ...target, propertyPath });

  const byName = read(['Masks', name, maskOpacity]);
  assert.equal(byName.ok, false);
  assert.equal(byName.error.code, 'PROPERTY_PATH_AMBIGUOUS');
  assert.deepEqual(byName.error.details.candidates.map(c => c.indexPath), [['ADBE Mask Parade', 2], ['ADBE Mask Parade', 3]]);
  masks[2].name = 'Other mask';
  const unique = read(['Masks', name, maskOpacity]);
  assert.equal(unique.ok, true, JSON.stringify(unique.error));
  assert.equal(unique.result.value, 20);
  masks[2].name = name;
  const byIndex = dispatch('property.set', { ...target, propertyPath: ['Masks', 3, maskOpacity], value: 55 });
  assert.equal(byIndex.ok, true, JSON.stringify(byIndex.error));
  assert.equal(byIndex.result.value, 55);
  assert.equal(first.value, 20);
  assert.equal(second.value, 55);
  assert.equal(read(['Masks', name + ' nonexistent', maskOpacity]).error.code, 'PROPERTY_NOT_FOUND');
  assert.equal(read(['Masks', 'missing', maskOpacity]).error.code, 'PROPERTY_NOT_FOUND');
});

test('temporal ease applies independent Bezier speeds and influence and reads them only on request', () => {
  const { dispatch, opacity, PropertyValueType } = makeSandbox();
  opacity.propertyValueType = PropertyValueType.TwoD;
  const events = [];
  let sides;
  opacity.setInterpolationTypeAtKey = (...args) => events.push(['interpolation', ...args]);
  opacity.setTemporalAutoBezierAtKey = (...args) => events.push(['automatic', ...args]);
  opacity.setTemporalContinuousAtKey = (...args) => events.push(['continuous', ...args]);
  opacity.setTemporalEaseAtKey = (index, ...ease) => { events.push(['ease', index]); sides = ease; };
  opacity.keyInTemporalEase = () => sides[0];
  opacity.keyOutTemporalEase = () => sides[1];
  const easeIn = [makeEase(0.1), makeEase(68, -10)];
  const easeOut = [makeEase(100), makeEase(32, 24)];
  const set = dispatch('property.keyframes', { ...opacityArgs, keyframes: [{ time: 0.5, value: [10, 20], easeIn, easeOut }] });
  assert.equal(set.ok, true, JSON.stringify(set.error));
  assert.deepEqual(events, [['interpolation', 1, 1, 1], ['automatic', 1, false], ['continuous', 1, false], ['ease', 1]]);
  const read = dispatch('property.get', { ...opacityArgs, includeTemporalEase: true });
  assert.equal(read.ok, true, JSON.stringify(read.error));
  assert.deepEqual(read.result.keyframes.map(key => [key.easeIn, key.easeOut]), [[easeIn, easeOut]]);
  assert.equal(dispatch('property.get', opacityArgs).result.keyframes[0].easeIn, undefined);
});

test('wrong dimensionality on a later key is rejected before replacing or writing any keys', () => {
  const { dispatch, calls, opacity, PropertyValueType } = makeSandbox();
  opacity.propertyValueType = PropertyValueType.ThreeD;
  opacity.numKeys = 2;
  opacity.setTemporalEaseAtKey = () => assert.fail('unexpected ease write');
  opacity.setTemporalAutoBezierAtKey = () => assert.fail('unexpected automatic ease write');
  opacity.setTemporalContinuousAtKey = () => assert.fail('unexpected continuous ease write');
  opacity.removeKey = () => assert.fail('existing keys removed before validation');
  const response = dispatch('property.keyframes', { ...opacityArgs, replaceExisting: true, keyframes: [
    { time: 0, value: [0, 0, 0] },
    { time: 1, value: [1, 1, 1], easeIn: [makeEase(45)], easeOut: [makeEase(55)] },
  ] });
  assert.equal(response.error.code, 'INVALID_TEMPORAL_EASE');
  assert.deepEqual(response.error.details, { keyframeIndex: 1, dimensions: 3, executed: false });
  assert.deepEqual(calls.setValueAtTime, []);
});

test('effect parameter keys reuse native ease and spatial properties use one entry per side', () => {
  const { dispatch, opacity, PropertyValueType } = makeSandbox();
  opacity.propertyValueType = PropertyValueType.TwoD_SPATIAL;
  opacity.setTemporalAutoBezierAtKey = () => {};
  opacity.setTemporalContinuousAtKey = () => {};
  const actual = [];
  opacity.setTemporalEaseAtKey = (index, incoming, outgoing) => {
    actual.push([index, incoming[0].influence, outgoing[0].influence]);
  };
  const result = dispatch('effect.setParam', { compId: 1, layerIndex: 1, effect: 1, param: 2, keyframes: [
    { time: 1, value: [5, 12], easeIn: [makeEase(25)], easeOut: [makeEase(72)] },
  ] });
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(actual, [[1, 25, 72]]);
});

test('static writes to keyed properties fail with an actionable code and preserve timed writes', () => {
  const { dispatch, calls, opacity } = makeSandbox();
  opacity.numKeys = 2;
  const result = dispatch('property.set', { ...opacityArgs, value: 50 });
  assert.equal(result.error.code, 'PROPERTY_ALREADY_KEYFRAMED');
  assert.deepEqual(result.error.details, { numKeys: 2, executed: false });
  assert.equal(calls.setValue, 0);
  assert.equal(dispatch('property.set', { ...opacityArgs, value: 50, time: 1 }).ok, true);
  assert.deepEqual(calls.setValueAtTime, [[1, 50]]);
});

test('dropdown initialization uses the refreshed AE menu and rejects invalid labels or indices', () => {
  const { dispatch, comp } = makeSandbox();
  let created = 0, removed = 0, replacement, readback;
  const parade = {
    canAddProperty: name => name === 'ADBE Dropdown Control',
    addProperty() {
      return { propertyIndex: 1, property: () => ({
        isDropdownEffect: true,
        setValue() { assert.fail('stale menu reference used'); },
        setPropertyParameters(items) {
          const menu = { propertyParameters: readback ? readback(items) : items, setValue(value) { this.value = value; } };
          replacement = { property: () => menu };
          return menu;
        },
      }) };
    },
    property: index => index === 1 && replacement,
  };
  comp.layers.addNull = () => {
    created++;
    return {
      index: 4, id: 88, moveToEnd() {},
      property: name => name === 'ADBE Effect Parade' ? parade : { property: () => ({ setValue() {} }) },
      remove() { removed++; },
    };
  };
  const rig = { compId: 1, name: 'Control', bindings: [] };
  const control = { name: 'Choices', type: 'dropdown', value: 3, items: ['北区', '(-', 'South'] };
  const response = dispatch('motion.rig', { ...rig, controls: [control] });
  assert.equal(response.ok, true, JSON.stringify(response.error));
  assert.deepEqual(response.result.controlValues, [{ ...control, itemsVerified: true }]);
  assert.equal(replacement.name, 'Choices');
  for (const args of [{ value: 2 }, { value: 4 }, { items: ['北区', '北区', 'South'] }, { items: ['X|Y', '(-', 'South'] }]) {
    assert.equal(dispatch('motion.rig', { ...rig, controls: [{ ...control, ...args }] }).error.code, 'INVALID_ARGUMENT');
  }
  assert.equal(created, 1);
  assert.equal(removed, 0);
  readback = () => undefined; // AE 25 lacks the label readback property.
  const legacy = dispatch('motion.rig', { ...rig, controls: [control] });
  assert.equal(legacy.result.controlValues[0].itemsVerified, false);
  readback = () => ['Corrupted', '(-', 'South'];
  const damaged = dispatch('motion.rig', { ...rig, controls: [control] });
  assert.equal(damaged.error.code, 'DROPDOWN_ITEMS_MISMATCH');
  assert.equal(removed, 1);
});

// -------------------------------------------------------------- T4-1 layer ref
test('T4-1 layer by NAME resolves the matching layer (backward-compat layerIndex preserved)', () => {
  const { dispatch } = makeSandbox();
  const r = dispatch('layer.update', { compId: 1, layer: { name: 'Hero' } });
  assert.equal(r.ok, true, `dispatch failed: ${JSON.stringify(r.error)}`);
  assert.equal(r.result.name, 'Hero');
  assert.equal(r.result.index, 1);
  // a bare string ref also works
  const s = dispatch('layer.update', { compId: 1, layer: 'Hero' });
  assert.equal(s.ok, true);
  assert.equal(s.result.index, 1);
});

test('T4-1 layer by ID resolves via Number(layer.id)', () => {
  const { dispatch } = makeSandbox();
  const r = dispatch('layer.update', { compId: 1, layer: { id: 42 } });
  assert.equal(r.ok, true, `dispatch failed: ${JSON.stringify(r.error)}`);
  assert.equal(r.result.id, 42);
  assert.equal(r.result.index, 2);
  // numeric-string id must also resolve (Number() comparison)
  const s = dispatch('layer.update', { compId: 1, layer: { id: '43' } });
  assert.equal(s.ok, true);
  assert.equal(s.result.index, 3);
});

test('T4-1 duplicate layer name -> LAYER_AMBIGUOUS with 2 candidates (never guess first)', () => {
  const { dispatch } = makeSandbox();
  const r = dispatch('layer.update', { compId: 1, layer: { name: 'Dup' } });
  assert.equal(r.ok, false, 'ambiguous ref must be rejected');
  assert.equal(r.error.code, 'LAYER_AMBIGUOUS');
  const candidates = r.error.details.candidates;
  assert.equal(candidates.length, 2);
  assert.deepEqual(candidates.map((c) => c.index).sort(), [2, 3]);
  for (const c of candidates) {
    assert.equal(typeof c.index, 'number');
    assert.equal(c.name, 'Dup');
    assert.equal(typeof c.id, 'number');
  }
});

test('T4-1 no match -> LAYER_NOT_FOUND; legacy layerIndex still works unchanged', () => {
  const { dispatch } = makeSandbox();
  const missing = dispatch('layer.update', { compId: 1, layer: { name: 'Nope' } });
  assert.equal(missing.ok, false);
  assert.equal(missing.error.code, 'LAYER_NOT_FOUND');
  const legacy = dispatch('layer.update', { compId: 1, layerIndex: 2 });
  assert.equal(legacy.ok, true);
  assert.equal(legacy.result.index, 2);
});

// ------------------------------------------------------- T4-2 effect params
test('T4-2 effect.setParam keyframes go through setPropertyValue -> setValueAtTime, numKeys correct', () => {
  const { dispatch, calls, birthRate } = makeSandbox();
  const r = dispatch('effect.setParam', {
    compId: 1, layerIndex: 1, effect: 'CC Particle World', param: 'birth rate',
    keyframes: [{ time: 0, value: 1 }, { time: 1, value: 5 }],
  });
  assert.equal(r.ok, true, `dispatch failed: ${JSON.stringify(r.error)}`);
  assert.equal(r.result.keyframes, 2);
  assert.equal(r.result.totalKeyframes, 2);
  assert.equal(birthRate.numKeys, 2, 'two timed writes must create two keys');
  assert.equal(calls.setValueAtTime.length, 2, 'must use setValueAtTime, not setValue');
  assert.deepEqual(calls.setValueAtTime.map(([t]) => t), [0, 1]);
  assert.deepEqual(calls.setValueAtTime.map(([, v]) => v), [1, 5]);
});

test('T4-2 zh alias resolves effect sub-property (no guessing display name)', () => {
  const { dispatch, opacity } = makeSandbox();
  const r = dispatch('effect.setParam', {
    compId: 1, layerIndex: 1, effect: 'CC Particle World', param: '\u4e0d\u900f\u660e\u5ea6', value: 55,
  });
  assert.equal(r.ok, true, `dispatch failed: ${JSON.stringify(r.error)}`);
  assert.equal(opacity._value, 55, '\u4e0d\u900f\u660e\u5ea6 must map to Opacity via EFFECT_PARAM_ALIASES');
});

test('T4-2 effect.list includeParams:true returns parameter-level list with normalized values', () => {
  const { dispatch } = makeSandbox();
  const withParams = dispatch('effect.list', { compId: 1, layerIndex: 1, includeParams: true });
  assert.equal(withParams.ok, true, `dispatch failed: ${JSON.stringify(withParams.error)}`);
  assert.equal(withParams.result.length, 1);
  const params = withParams.result[0].params;
  assert.ok(Array.isArray(params) && params.length === 2, 'params must list 2 sub-properties');
  assert.equal(params[0].index, 1);
  assert.equal(params[0].name, 'Birth Rate');
  assert.equal(params[0].matchName, 'Birth Rate');
  assert.equal(typeof params[0].propertyValueType, 'number');
  assert.ok(params[0].value !== undefined, 'value must be normalize()-d, never blow up serialization');
  // default (no includeParams) keeps the lean shape for backward compatibility
  const lean = dispatch('effect.list', { compId: 1, layerIndex: 1 });
  assert.equal(lean.ok, true);
  assert.equal(lean.result[0].params, undefined);
});

// ------------------------------------------------------ T5-1 import / shapes
test('T5-1 HEADLESS import: HEADLESS_IMPORT_ONLY warning, zero menu/executeCommand calls', () => {
  const { dispatch, calls } = makeSandbox({ headless: true });
  const r = dispatch('project.importFile', { path: 'C:/art/logo.svg', compId: 1 });
  assert.equal(r.ok, true, `dispatch failed: ${JSON.stringify(r.error)}`);
  assert.match(r.result.warning, /^HEADLESS_IMPORT_ONLY:/);
  assert.equal(r.result.convertedToShapes, false);
  assert.equal(calls.findMenuCommandId, 0, 'headless must NOT look up GUI menu commands');
  assert.equal(calls.executeCommand, 0, 'headless must NEVER call app.executeCommand');
  assert.equal(typeof r.result.layerIndex, 'number', 'compId still adds the item to the comp');
  assert.equal(r.result.layerName, 'logo.svg');
});

test('T5-1 LIVE import: converts vector footage to a shape layer (shapeLayer:true)', () => {
  const { dispatch, calls } = makeSandbox({ headless: false });
  const r = dispatch('project.importFile', { path: 'C:/art/logo.svg', compId: 1 });
  assert.equal(r.ok, true, `dispatch failed: ${JSON.stringify(r.error)}`);
  assert.equal(r.result.convertedToShapes, true);
  assert.equal(r.result.shapeLayer, true);
  assert.equal(r.result.matchName, 'ADBE Vector Layer');
  assert.equal(calls.findMenuCommandId, 1);
  assert.equal(calls.executeCommand, 1);
});

test('T5-1 LIVE import: convertToShapes:false and non-vector ext skip conversion without failing import', () => {
  const { dispatch, calls } = makeSandbox({ headless: false });
  const off = dispatch('project.importFile', { path: 'C:/art/logo.svg', compId: 1, convertToShapes: false });
  assert.equal(off.ok, true);
  assert.equal(off.result.convertedToShapes, false);
  const jpg = dispatch('project.importFile', { path: 'C:/art/photo.jpg', compId: 1 });
  assert.equal(jpg.ok, true);
  assert.equal(jpg.result.convertedToShapes, false);
  assert.equal(calls.executeCommand, 0, 'neither case may invoke the GUI menu command');
});

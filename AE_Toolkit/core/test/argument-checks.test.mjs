import assert from 'node:assert/strict';
import { test } from 'node:test';
import { argumentProblems } from '../dist/src/argument-checks.js';

test('native animation dry run validates controls, targets and sampling before writes', () => {
  const shape = { compId: 1, shape: 'ellipse', size: [40, 20], color: [0.1, 0.5, 1] };
  assert.deepEqual(argumentProblems('layer.createShape', shape), []);
  assert.ok(argumentProblems('layer.createShape', { ...shape, roundness: 2 }).length);
  const target = { layerId: 4, propertyPath: 'Transform/Position' };
  const point = { name: 'Center', type: 'point', value: [100, 50] };
  const rig = { compId: 1, name: 'CTRL', controls: [point], bindings: [{ ...target, expression: 'value' }] };
  assert.deepEqual(argumentProblems('motion.rig', rig), []);
  assert.ok(argumentProblems('motion.rig', { ...rig, controls: [point, point] }).length);
  assert.ok(argumentProblems('motion.rig', { ...rig, bindings: [target] }).length);
  const bake = { compId: 1, targets: [target], startFrame: 0, endFrame: 0 };
  assert.deepEqual(argumentProblems('property.bake', bake), []);
  for (const invalid of [{ targets: [] }, { stepFrames: 0 }, { startFrame: 1 }, { endFrame: 1.5 }]) {
    assert.ok(argumentProblems('property.bake', { ...bake, ...invalid }).length);
  }
});

test('composition creation checks required fields and updates accept any subset', () => {
  const missing = argumentProblems('comp.create', { name: '', width: 0, height: 32.5, duration: -1 });
  assert.deepEqual(missing.map((problem) => problem.split(' ')[0]), ['name', 'width', 'height', 'duration', 'frameRate']);
  assert.deepEqual(argumentProblems('comp.create', { name: '主合成', width: '1920', height: 1080, duration: 0, frameRate: 29.97 }), []);
  assert.deepEqual(argumentProblems('comp.update', { compId: '14', displayStartTime: -2 }), []);
  assert.deepEqual(argumentProblems('comp.update', { compId: 14 }), []);
  assert.match(argumentProblems('comp.update', { compId: 14, frameRate: -5 })[0], /^frameRate/);
});

test('declarative temporal ease and Dropdown Menu Control are statically validated', () => {
  const ease = [{ speed: -2, influence: 100 }];
  const target = { compId: 3, layerIndex: 1, propertyPath: 'Transform/Opacity' };
  const key = { time: 1, value: 100, easeIn: ease, easeOut: ease };
  assert.deepEqual(argumentProblems('property.keyframes', { ...target, keyframes: [key] }), []);
  for (const invalid of [{ easeOut: [] }, { easeIn: [{ speed: 0, influence: 0 }] }, { inInterpolation: 'LINEAR' }]) {
    assert.ok(argumentProblems('property.keyframes', { ...target, keyframes: [{ ...key, ...invalid }] }).length);
  }
  const dropdown = { name: 'Map destination', type: 'dropdown', items: ['North', '(-', 'South'], value: 3 };
  const rig = { compId: 3, name: 'Map Rig', bindings: [] };
  assert.deepEqual(argumentProblems('motion.rig', { ...rig, controls: [dropdown] }), []);
  assert.ok(argumentProblems('motion.rig', { ...rig, controls: [{ ...dropdown, value: 2 }] }).length);
});

test('modeling dry run validates outline coordinate data, one source, extrusion targets and camera pose', () => {
  const path = { vertices: [[0, 0], [10, 0], [3, 9]] };
  const source = { layer: { id: 44 }, propertyPath: ['ADBE Root Vectors Group', 1, 'ADBE Vector Shape'] };
  const compId = 4;
  assert.deepEqual(argumentProblems('layer.createOutline', { compId, path, position: [20, 30] }), []);
  assert.deepEqual(argumentProblems('layer.createOutline', { compId, source, time: 0 }), []);
  assert.deepEqual(argumentProblems('layer.createOutline', { compId, selected: true }), []);
  for (const args of [
    { path, source }, { source, position: [0, 0] }, { path: { ...path, closed: false } },
    { path: { ...path, outTangents: [[0, 0]] } }, { path: { vertices: [[0, 0], [null, 2]] } },
    { source: { layer: { id: 0 }, propertyPath: source.propertyPath } },
  ]) assert.ok(argumentProblems('layer.createOutline', { compId, ...args }).length);
  assert.deepEqual(argumentProblems('layer.extrude', { compId, layer: { id: 44 }, depth: 10, renderer: 'advanced' }), []);
  assert.ok(argumentProblems('layer.extrude', { compId, layerIndex: 1, depth: 0 }).length);
  assert.deepEqual(argumentProblems('layer.createCamera', { compId, position: [20, 30, -90], pointOfInterest: [20, 30, 0] }), []);
  assert.ok(argumentProblems('layer.createCamera', { compId, position: [20, 30, 0], pointOfInterest: [20, 30, 0] }).length);
});

test('layer references match host precedence and marker layer references are optional', () => {
  for (const layer of [3, 'Logo', { index: '3' }, { id: 165 }, { name: 'Logo' }]) {
    assert.deepEqual(argumentProblems('layer.update', { compId: 26, layer, layerIndex: 0 }), []);
  }
  assert.deepEqual(argumentProblems('layer.update', { compId: 26, layer: null, layerIndex: '4' }), []);
  assert.match(argumentProblems('layer.update', { compId: 26, layer: { id: 165, index: 0 } })[0], /^layer.index/);
  assert.match(argumentProblems('layer.update', { compId: 26, layer: [], layerIndex: 3 })[0], /^layer/);
  assert.match(argumentProblems('layer.update', { compId: 26 })[0], /^layerIndex/);
  assert.deepEqual(argumentProblems('marker.list', { compId: 26 }), []);
  assert.deepEqual(argumentProblems('marker.add', { compId: 26, time: 0, comment: 'start' }), []);
  assert.deepEqual(argumentProblems('marker.add', { compId: 26, markers: [{ time: '1.5' }] }), []);
  assert.match(argumentProblems('marker.add', { compId: 26, markers: [{ comment: 'missing time' }] })[0], /^markers\[0\].time/);
});

test('source replacement requires a project item and validates the source precondition', () => {
  const args = { compId: 1, layer: { id: 101 }, itemId: 7, expectedSourceId: 6, fixExpressions: false };
  assert.deepEqual(argumentProblems('layer.replaceSource', args), []);
  for (const invalid of [{ compId: 0 }, { layer: null }, { itemId: false }, { expectedSourceId: 2.5 }, { fixExpressions: 1 }]) {
    assert.ok(argumentProblems('layer.replaceSource', { ...args, ...invalid }).length);
  }
});

test('property operations accept both path forms and preserve valid false, zero, or empty values', () => {
  const target = { compId: 12, layer: { name: 'Logo' } };
  for (const propertyPath of ['Transform/Opacity', 'Transform > Opacity', ['ADBE Effect Parade', 1, '2']]) {
    assert.deepEqual(argumentProblems('property.set', { ...target, propertyPath, value: 0 }), []);
  }
  for (const propertyPath of [null, [], 12, ['Transform', {}], 'Transform//Opacity']) {
    assert.match(argumentProblems('property.get', { ...target, propertyPath })[0], /^propertyPath/);
  }
  assert.deepEqual(argumentProblems('property.set', { ...target, propertyPath: 'Opacity', value: false }), []);
  assert.equal(argumentProblems('property.set', { ...target, propertyPath: 'Opacity' })[0], 'value is required');
  assert.deepEqual(argumentProblems('property.expression', { ...target, propertyPath: 'Opacity', expression: '' }), []);
  assert.deepEqual(argumentProblems('layer.createText', { compId: 12, text: '' }), []);
});

test('keyframes require a time and a value, and an empty list can clear existing keys', () => {
  const target = { compId: 2, layerIndex: 1, propertyPath: 'Opacity' };
  assert.deepEqual(argumentProblems('property.keyframes', { ...target, keyframes: [], replaceExisting: true }), []);
  assert.deepEqual(argumentProblems('property.keyframes', { ...target, keyframes: [{ time: -1, value: 0 }, { time: '0', value: 80 }] }), []);
  const problems = argumentProblems('property.keyframes', { ...target, keyframes: [{ time: null }, null] });
  assert.equal(problems.length, 3);
  assert.match(problems[0], /^keyframes\[0\].time/);
  assert.match(problems[1], /^keyframes\[0\].value/);
  assert.match(problems[2], /^keyframes\[1\]/);
  assert.match(argumentProblems('property.keyframes', target)[0], /^keyframes must be an array/);
});

test('effect parameters support map, single value, enable switch and both automation target forms', () => {
  const target = { compId: 10, layer: { id: 20 }, effect: 'ADBE Gaussian Blur 2' };
  for (const args of [
    { params: { Blurriness: 5, '2': false } },
    { param: 1, value: 0 },
    { enabled: false },
    { param: 'Blurriness', keyframes: [{ time: 0, value: 10 }] },
    { param: 'Blurriness', params: {}, keyframes: [{ time: 0, value: 10 }] },
    { params: { Blurriness: 0 }, keyframes: [{ time: 0, value: 10 }] },
  ]) {
    assert.deepEqual(argumentProblems('effect.setParam', { ...target, ...args }), []);
  }
  assert.match(argumentProblems('effect.setParam', { ...target, param: 1 })[0], /^value is required/);
  assert.match(argumentProblems('effect.setParam', { ...target, params: [0] })[0], /^params must be an object/);
  assert.match(argumentProblems('effect.setParam', { ...target, params: { X: 1, Y: 2 }, keyframes: [] })[0], /^effect keyframes require param/);
});

test('paths are checked without touching disk and default path lookups remain available', () => {
  for (const name of ['project.save', 'project.snapshot', 'preset.find']) {
    assert.deepEqual(argumentProblems(name, {}), []);
    assert.deepEqual(argumentProblems(name, { path: null }), []);
    assert.match(argumentProblems(name, { path: {} })[0], /^path/);
  }
  for (const path of ['asset.svg', 'C:\\project\\asset.svg', '\\\\server\\shared\\asset.svg', '/tmp/asset.svg']) {
    assert.deepEqual(argumentProblems('project.importFile', { path }), []);
  }
  assert.match(argumentProblems('project.importFile', { path: 'bad\0path' })[0], /^path/);
  assert.match(argumentProblems('local.audio.waveform', {})[0], /^path/);
  assert.deepEqual(argumentProblems('layer.createSolid', { compId: 33 }), []);
});

test('single-frame capture requires a saved-project path, comp selector, output and non-negative frame', () => {
  const target = { projectPath: 'C:/demo.aep', compName: 'Preview', outputPath: 'C:/frame.png' };
  assert.deepEqual(argumentProblems('frame.capture', { ...target, frame: 0 }), []);
  assert.deepEqual(argumentProblems('local.frame.capture', { ...target, frame: '0' }), []);
  assert.match(argumentProblems('frame.capture', { ...target, frame: -1 })[0], /^frame/);
  assert.match(argumentProblems('frame.capture', { ...target, frame: 1.5 })[0], /^frame/);
  assert.deepEqual(argumentProblems('frame.capture', { frame: 0 }).map((problem) => problem.split(' ')[0]), ['projectPath', 'outputPath', 'compName']);
  assert.deepEqual(argumentProblems('render.startAsync', { projectPath: target.projectPath }), []);
  assert.match(argumentProblems('render.startAsync', { projectPath: target.projectPath, compName: target.compName, rqIndex: 1 })[0], /mutually exclusive/);
});


test('guarded property paths and bounded tree options validate without writing', () => {
  const target = { compId: 1, layerIndex: 1, propertyPath: ['ADBE Mask Parade', { index: 2, matchName: 'ADBE Mask Atom', name: 'second' }, 'ADBE Mask Opacity'] };
  assert.deepEqual(argumentProblems('property.set', { ...target, value: 100 }), []);
  assert.deepEqual(argumentProblems('property.get', { ...target, tree: { maxDepth: 8, maxNodes: 1000, includeValues: true } }), []);
  for (const propertyPath of [[0], [{ index: 2 }], [{ index: -1, name: 'x' }], [{ index: 2, name: 'x', unexpected: true }], [{ matchName: '' }]]) {
    assert.ok(argumentProblems('property.set', { ...target, propertyPath, value: 0 }).some(v => v.startsWith('propertyPath')));
  }
  for (const tree of [null, 2, { maxDepth: 9 }, { maxNodes: 1001 }, { includeValues: 1 }, { unexpected: true }]) {
    assert.ok(argumentProblems('property.get', { ...target, tree }).some(v => v.startsWith('tree')));
  }
});

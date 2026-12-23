import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const hostSource = readFileSync(new URL('../../ae-side/cep-bridge/jsx/host.jsx', import.meta.url), 'utf8');

function makeHost() {
  const ctx = vm.createContext({ $: {} });
  // Keep AE-like arrays in the host realm for its ES3 instanceof checks.
  vm.runInContext(`
    class Shape {}
    const PropertyType = { PROPERTY: 1, INDEXED_GROUP: 2, NAMED_GROUP: 3 };
    const PropertyValueType = { SHAPE: 4 };
    const AutoOrientType = { NO_AUTO_ORIENT: 0, ALONG_PATH: 1, CAMERA_OR_POINT_OF_INTEREST: 2 };
    const classic = "ADBE Advanced 3d", advanced = "ADBE Calder", cinema = "ADBE Ernst";
    class Node {
      constructor(matchName, value) {
        this.name = this.matchName = matchName;
        this.children = [];
        this.propertyType = arguments.length === 2 ? PropertyType.PROPERTY : PropertyType.NAMED_GROUP;
        this.value = value;
        this.numKeys = 0;
      }
      get propertyIndex() { return this.container.children.indexOf(this) + 1; }
      get propertyDepth() { return this.container ? 1 + this.container.propertyDepth : 0; }
      get numProperties() { return this.children.length; }
      propertyGroup(depth) { return depth === 1 ? this.container : this.container.propertyGroup(depth - 1); }
      property(key) {
        if (typeof key === "number") return this.children[key - 1];
        return this.children.find(child => child.matchName === key || child.name === key);
      }
      add(node) { this.children.push(node); node.container = this; return node; }
      valueAtTime(time) { this.readTime = time; return this.value; }
      setValue(value) { this.value = value; }
      addProperty(matchName) {
        const node = this.add(new Node(matchName));
        switch (matchName) {
          case "ADBE Vector Group": {
            node.add(new Node("ADBE Vectors Group")).propertyType = PropertyType.INDEXED_GROUP;
            const transform = node.add(new Node("ADBE Vector Transform Group"));
            for (const key of ["Anchor", "Position", "Scale", "Skew", "Skew Axis", "Rotation"]) {
              transform.add(new Node("ADBE Vector " + key, 0));
            }
            break;
          }
          case "ADBE Vector Shape - Group":
            node.add(new Node("ADBE Vector Shape", null)).propertyValueType = PropertyValueType.SHAPE;
            break;
          case "ADBE Vector Graphic - Fill":
            node.add(new Node("ADBE Vector Fill Color", null));
            break;
        }
        return node;
      }
    }
    let nextId = 1;
    class Layer extends Node {
      constructor(comp, matchName) {
        super(matchName);
        this.id = nextId++;
        this.comp = comp;
        this.threeDLayer = false;
        this.autoOrient = AutoOrientType.NO_AUTO_ORIENT;
        this.parent = null;
        const transform = this.add(new Node("ADBE Transform Group"));
        const pairs = {
          "ADBE Position": [0, 0], "ADBE Anchor Point": [0, 0],
          "ADBE Scale": [100, 100], "ADBE Rotate Z": 0
        };
        for (const key in pairs) transform.add(new Node(key, pairs[key]));
        this.add(new Node("ADBE Root Vectors Group")).propertyType = PropertyType.INDEXED_GROUP;
        const geometry = this.add(new Node("ADBE Extrsn Options Group"));
        geometry.add(new Node("ADBE Extrsn Depth", 0));
      }
      get index() { return this.comp.stack.indexOf(this) + 1; }
      setParentWithJump(parent) { this.parent = parent; }
      remove() { this.comp.stack.splice(this.index - 1, 1); }
      property(key) {
        if (key === "ADBE Extrsn Options Group" && (!this.threeDLayer || this.comp.renderer === classic)) return null;
        return super.property(key);
      }
    }
    class CompItem {
      constructor() {
        Object.assign(this, { id: 4, width: 1280, height: 720, time: 2, duration: 10, renderer: classic,
          renderers: [classic, advanced, cinema], selectedProperties: [], stack: [] });
        this.layers = {
          addShape: () => this.addLayer("ADBE Vector Layer"),
          addCamera: (name, centerPoint) => {
            const camera = this.addLayer("ADBE Camera Layer"), transform = camera.property("ADBE Transform Group");
            camera.name = name;
            transform.property("ADBE Position").setValue([...centerPoint, -1600]);
            camera.add(new Node("ADBE Camera Options Group")).add(new Node("ADBE Camera Zoom", 1600));
            return camera;
          },
        };
      }
      addLayer(matchName) {
        const layer = new Layer(this, matchName);
        this.stack.unshift(layer);
        return layer;
      }
      layer(index) { return this.stack[index - 1]; }
      get numLayers() { return this.stack.length; }
    }
    const comp = new CompItem();
    const app = {
      project: { activeItem: comp, numItems: 1, item: () => comp },
      beginUndoGroup() {}, endUndoGroup() {},
    };
  `, ctx);
  vm.runInContext(hostSource, ctx, { filename: 'host.jsx' });
  return {
    evaluate(code) { return vm.runInContext(code, ctx); },
    read(code) { return JSON.parse(vm.runInContext(`JSON.stringify(${code})`, ctx)); },
    dispatch(operation, args = {}) {
      return JSON.parse(ctx.$._aeMcp.dispatch(JSON.stringify({ id: operation, type: 'command', operation, args: { compId: 4, ...args } })));
    },
  };
}

const vertices = [[-25, -10], [25, -10], [0, 30]];
const tangents = [[-4, 2], [0, 5], [7, 0]];

test('native authored outline stores closed vertices and tangent offsets and exposes the writable path', () => {
  const host = makeHost();
  const rejected = host.dispatch('layer.createOutline', { path: { vertices, closed: false } });
  assert.equal(rejected.error.code, 'OUTLINE_NOT_CLOSED');
  assert.equal(host.evaluate('comp.numLayers'), 0);
  const reply = host.dispatch('layer.createOutline', { path: { vertices, inTangents: tangents }, position: [400, 250] });
  assert.equal(reply.ok, true, JSON.stringify(reply.error));
  const { id, propertyPath, vertexCount } = reply.result;
  assert.equal(vertexCount, 3);
  assert.deepEqual(propertyPath, ['ADBE Root Vectors Group', 1, 'ADBE Vector Shape']);
  const readback = host.dispatch('property.get', { layer: { id }, propertyPath });
  assert.deepEqual(readback.result.value, { closed: true, vertices, inTangents: tangents, outTangents: [[0, 0], [0, 0], [0, 0]] });
  assert.deepEqual(host.read('comp.layer(1).property("ADBE Transform Group").property("ADBE Position").value'), [400, 250]);
});

test('copying a selected path samples the nested transforms and separated layer position and retains its parent', () => {
  const host = makeHost();
  host.evaluate(`
    const parentLayer = comp.addLayer("ADBE AV Layer");
    const sourceLayer = comp.layers.addShape();
    sourceLayer.setParentWithJump(parentLayer);
    const outer = sourceLayer.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
    const inner = outer.property("ADBE Vectors Group").addProperty("ADBE Vector Group");
    outer.property("ADBE Vector Transform Group").property("ADBE Vector Skew").setValue(13);
    inner.property("ADBE Vector Transform Group").property("ADBE Vector Position").setValue([22, -18]);
    const pathGroup = inner.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Group");
    const selectedPath = pathGroup.property("ADBE Vector Shape");
    selectedPath.setValue({ closed: true, vertices: ${JSON.stringify(vertices)}, outTangents: ${JSON.stringify(tangents)} });
    const layerPosition = sourceLayer.property("ADBE Transform Group").property("ADBE Position");
    layerPosition.dimensionsSeparated = true;
    layerPosition.getSeparationFollower = d => ({ valueAtTime: t => [500, 650][d] + t });
    comp.selectedProperties = [pathGroup, selectedPath];
  `);
  const reply = host.dispatch('layer.createOutline', { selected: true, time: 0.5 });
  assert.equal(reply.ok, true, JSON.stringify(reply.error));
  const { id, propertyPath, source, sampleTime } = reply.result;
  assert.equal(source.layerIndex, 2);
  assert.equal(sampleTime, 0.5);
  const nested = ['ADBE Root Vectors Group', 1, 'ADBE Vectors Group', 1];
  assert.deepEqual(propertyPath, [...nested, 'ADBE Vectors Group', 1, 'ADBE Vector Shape']);
  assert.deepEqual(host.dispatch('property.get', { layer: { id }, propertyPath }).result.value.outTangents, tangents);
  assert.equal(host.dispatch('property.get', { layer: { id }, propertyPath: [...nested.slice(0, 2), 'ADBE Vector Transform Group', 'ADBE Vector Skew'] }).result.value, 13);
  assert.deepEqual(host.dispatch('property.get', { layer: { id }, propertyPath: [...nested, 'ADBE Vector Transform Group', 'ADBE Vector Position'] }).result.value, [22, -18]);
  assert.deepEqual(host.dispatch('property.get', { layer: { id }, propertyPath: 'Transform/Position' }).result.value, [500.5, 650.5]);
  assert.equal(host.evaluate('comp.layer(1).parent === parentLayer'), true);
  assert.equal(host.evaluate('selectedPath.readTime'), 0.5);
  const explicit = host.dispatch('layer.createOutline', { source: { layer: { id: source.layerId }, propertyPath: source.path.slice(0, -1) } });
  assert.equal(explicit.ok, true, JSON.stringify(explicit.error));
  assert.equal(explicit.result.sampleTime, 2);
});

test('extrusion uses available renderers and restores layer and renderer state after rejecting an edit', () => {
  const host = makeHost();
  host.evaluate('const layer = comp.layers.addShape(); layer.children[2].children[0].hasMax = true; layer.children[2].children[0].maxValue = 200');
  const unsupported = host.dispatch('layer.extrude', { layerIndex: 1, depth: 15, renderer: 'ADBE Advanced 3d' });
  assert.equal(unsupported.error.code, 'EXTRUSION_RENDERER_UNSUPPORTED');
  const rejected = host.dispatch('layer.extrude', { layerIndex: 1, depth: 300 });
  assert.equal(rejected.error.code, 'INVALID_ARGUMENT');
  assert.equal(host.evaluate('comp.renderer'), 'ADBE Advanced 3d');
  assert.equal(host.evaluate('layer.threeDLayer'), false);

  host.evaluate('comp.renderers = [classic, cinema]');
  const reply = host.dispatch('layer.extrude', { layerIndex: 1, depth: 70 });
  assert.equal(reply.ok, true, JSON.stringify(reply.error));
  assert.equal(reply.result.previousRenderer, 'ADBE Advanced 3d');
  assert.equal(reply.result.renderer, 'ADBE Ernst');
  assert.equal(reply.result.threeDLayer, true);
  assert.equal(reply.result.depth, 70);
  host.evaluate('layer.property("ADBE Extrsn Options Group").property("ADBE Extrsn Depth").numKeys = 1');
  assert.equal(host.dispatch('layer.extrude', { layerIndex: 1, depth: 45 }).error.code, 'EXTRUSION_ANIMATED');
  assert.equal(host.evaluate('layer.property("ADBE Extrsn Options Group").property("ADBE Extrsn Depth").value'), 70);
});

test('two-node camera reads back actual position and point of interest and removes a degenerate new camera', () => {
  const host = makeHost();
  const reply = host.dispatch('layer.createCamera', { name: 'Orbit', position: [700, 350, -800], pointOfInterest: [640, 360, 20], zoom: 720 });
  assert.equal(reply.ok, true, JSON.stringify(reply.error));
  assert.deepEqual(reply.result, {
    id: 1, index: 1, name: 'Orbit', twoNode: true, position: [700, 350, -800], pointOfInterest: [640, 360, 20], zoom: 720,
  });
  assert.equal(host.dispatch('layer.createCamera', { position: [640, 360, 0] }).error.code, 'INVALID_ARGUMENT');
  assert.equal(host.evaluate('comp.numLayers'), 1);
});

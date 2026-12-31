import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../../ae-side/cep-bridge/jsx/host.jsx', import.meta.url), 'utf8');
const unknownFeatures = {
  compId: null, layerId: null, framePreview: null, renderers: null, motionRig: null, propertyBake: null,
};

class CompItem {}
class FolderItem {}
class FootageItem {}
class Folder {
  static appPackage = new Folder('D:/Adobe/Application');
  constructor(path) { this.fsName = path; }
}
class File {
  constructor(parent) { this.parent = parent; }
}

function forbidden() { assert.fail('host probe must only inspect the API'); }

function makeHost(appProperties = {}) {
  const reads = [];
  const project = {
    activeItem: null, file: null, dirty: false, selection: [], bitsPerChannel: 8,
    numItems: 0, renderQueue: { numItems: 0 }, item: forbidden,
  };
  const app = { name: 'After Effects', version: '27.0.1x78', project, beginUndoGroup: forbidden };
  Object.defineProperties(app, Object.getOwnPropertyDescriptors(appProperties));
  const sandbox = vm.createContext({ $: {}, app, CompItem, FolderItem, FootageItem, Folder, File, JSON: undefined });
  vm.runInContext(source, sandbox, { filename: 'host.jsx' });
  const bridge = sandbox.$._aeMcp;
  return {
    app, project, bridge, reads,
    comp(details = {}) {
      const position = { valueAtTime: forbidden, setValuesAtTimes: forbidden, setInterpolationTypeAtKey: forbidden };
      const layer = {
        id: 78,
        property(name) {
          assert.equal(name, 'ADBE Transform Group');
          return { property(prop) { assert.equal(prop, 'ADBE Position'); return position; } };
        },
      };
      const comp = Object.assign(new CompItem(), {
        id: 1, name: 'Comp', numLayers: 2, renderers: vm.runInContext('["Classic 3D", "Advanced 3D"]', sandbox),
        layer(index) { reads.push(index); return layer; },
        layers: { addNull: forbidden }, duplicate: forbidden, saveFrameToPng: forbidden,
      });
      return Object.defineProperties(comp, Object.getOwnPropertyDescriptors(details));
    },
    describe() { const {supportedWireOps,...metadata} = JSON.parse(bridge.describeHost()); assert.equal(supportedWireOps.length,45); return metadata; },
    projectInfo() {
      const response = JSON.parse(bridge.dispatch(JSON.stringify({ type: 'command', id: 'compat', operation: 'project.info', args: {} })));
      assert.equal(response.ok, true, JSON.stringify(response.error));
      return response.result;
    },
  };
}

test('host metadata preserves exact AE 25, 26 and 27 versions and observes available APIs', () => {
  for (const version of ['25.6.5', '26.5.1x78', '27.0.1']) {
    const path = 'D:/应用/After Effects';
    const host = makeHost({ version, buildName: 'standard', buildNumber: 78, path: new File(new Folder(path)) });
    host.project.activeItem = host.comp();
    const expected = {
      name: 'After Effects', version, buildName: 'standard', buildNumber: 78, installPath: path,
      features: { compId: 1, layerId: true, framePreview: true, renderers: ['Classic 3D', 'Advanced 3D'], motionRig: true, propertyBake: true },
    };
    assert.deepEqual(host.describe(), expected);
    const info = host.projectInfo();
    assert.deepEqual(info.app, expected);
    assert.equal(info.extensionVersion, '0.2.11-rc.1');
    assert.deepEqual(host.reads, [1, 1]);
  }
});

test('metadata tolerates unavailable app properties and marks composition features unknown', () => {
  const host = makeHost({ get path() { throw new Error('unavailable'); }, get buildName() { throw new Error('unavailable'); } });
  assert.deepEqual(host.describe(), {
    name: 'After Effects', version: '27.0.1x78', installPath: Folder.appPackage.fsName, features: unknownFeatures,
  });
  assert.deepEqual(host.projectInfo().app.features, unknownFeatures);
  host.app.project = null;
  assert.deepEqual(host.describe().features, unknownFeatures);
});

test('project.info refreshes abilities for the active composition and preserves unknown probes', () => {
  const host = makeHost();
  host.project.activeItem = host.comp();
  assert.equal(host.projectInfo().app.features.framePreview, true);

  host.project.activeItem = host.comp({
    id: 2, get renderers() { throw new Error('unsupported native property'); },
    layer() { return { get id() { throw new Error('unsupported native property'); } }; },
    saveFrameToPng: undefined, layers: {}, duplicate: undefined,
  });
  assert.deepEqual(host.projectInfo().app.features, {
    compId: 2, layerId: null, framePreview: false, renderers: null, motionRig: false, propertyBake: false,
  });

  host.project.activeItem = host.comp({ id: 3, numLayers: 0, layer: forbidden });
  host.bridge.headless = true;
  assert.deepEqual(host.projectInfo().app.features, {
    compId: 3, layerId: null, framePreview: false, renderers: ['Classic 3D', 'Advanced 3D'], motionRig: true, propertyBake: null,
  });
});

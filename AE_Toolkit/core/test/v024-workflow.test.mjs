// Full SDK -> facade -> AeBridge -> real JSX dispatcher. No listener, CEP,
// AfterFX process or project file is used. Two clients can share one bridge.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

process.env.AE_TK_TRANSPORT = 'auto';
process.env.AE_TK_EVENT_LOG = '0';
const { AeBridge } = await import('../dist/src/bridge.js');
const { registerToolkitTools } = await import('../dist/src/tools.js');
const source = readFileSync(new URL('../../ae-side/cep-bridge/jsx/host.jsx', import.meta.url), 'utf8');
const info = { op: 'project.info' };
const add = name => ({ op: 'folder.create', args: { name } });
const missing = { op: 'item.update', args: { itemId: 9999, name: 'missing' } };
const key = { idempotencyKey: 'edit' };
class FolderItem { constructor(id, name) { this.id = id; this.name = name; } }
class CompItem {}
function project(path = 'C:/mock/A.aep') {
  const entries = [];
  return { file: path ? { fsName: path } : null, rootFolder: {}, selection: [], entries,
    renderQueue: { numItems: 0 }, dirty: true,
    get numItems() { return entries.length; }, item(i) { return entries[i - 1]; },
    items: { addFolder(name) { const item = new FolderItem(entries.length + 1, name); entries.push(item); return item; } },
  };
}
function fixture(t, path) {
  const wire = [], local = [], undo = [];
  const app = { name: 'offline', project: project(path),
    beginUndoGroup() { undo.push('begin'); }, endUndoGroup() { undo.push('end'); } };
  const host = { app, JSON: undefined, $: {}, CompItem, FolderItem, FootageItem: class {}, BlendingMode: {}, PropertyType: { PROPERTY: 1 } };
  vm.runInNewContext(source, host, { filename: 'host.jsx' });
  const config = { host: '127.0.0.1', port: 19728, token: 'mock', portCandidates: [19728], requestTimeoutMs: 1000 };
  const bridge = new AeBridge(config, () => []);
  const dispatch = cmd => JSON.parse(host.$._aeMcp.dispatch(JSON.stringify({ type: 'command', id: 'unit', ...cmd })));
  const state = { app, wire, undo, local, bridge, dispatch, transform: r => r };
  bridge.client = { readyState: 1, send(raw, cb) {
    const cmd = JSON.parse(raw);
    wire.push(cmd);
    const response = state.transform(dispatch(cmd), cmd);
    queueMicrotask(() => bridge.onMessage(this, JSON.stringify(response)));
    cb?.();
  }};
  bridge.hello = { type: 'hello', protocolVersion: 1, app: { name: 'mock' }, extensionVersion: '0.2.4',
    capabilities: ['idempotency', 'projectContext', 'readOnlyBatch'] };
  state.session = async () => {
    const server = new McpServer({ name: 'offline', version: '1' }, { capabilities: { tools: {} } });
    const policy = { readonly: false, allowRawScript: false, allowedDomains: [], maxOps: 100, requireConfirm: true };
    registerToolkitTools(server, { bridge, config, policy, dialogProbe: () => [],
      local: { async execute(op, args) { local.push({ op, args }); return { jobId: 'mock-' + local.length }; } } });
    const client = new Client({ name: 'test', version: '1' }, { capabilities: {} });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(a), server.connect(b)]);
    t.after(async () => { await client.close(); await server.close(); });
    const call = async (name, args = {}) => {
      const result = await client.callTool({ name, arguments: args });
      return { ...JSON.parse(result.content[0].text), isError: result.isError === true };
    };
    return { call, policy, act: (operations, options) => call('ae_do', { operations, ...options }) };
  };
  return state;
}

function addLayerComp(project, id, count) {
  const visits = [];
  const propertyVisits = [];
  const comp = Object.assign(new CompItem(), {
    id, numLayers: count,
    layer(index) {
      assert.ok(index >= 1 && index <= count);
      visits.push(index);
      return {
        id: 700 + index, index, name: `中文场景 / shot_${index} / layered artwork`,
        matchName: 'ADBE AV Layer', enabled: true, locked: false, shy: false, solo: false,
        selected: false, label: 1, startTime: 0, inPoint: 0, outPoint: 10, stretch: 100,
        hasVideo: true, hasAudio: false, threeDLayer: false, adjustmentLayer: false,
        guideLayer: false, parent: null, source: { id: 800 + index }, numProperties: 1,
        property() {
          propertyVisits.push(index);
          return { name: 'Transform', matchName: 'ADBE Transform Group', propertyIndex: 1, propertyType: 2, numProperties: 5 };
        },
      };
    },
  });
  project.entries.push(comp);
  return { visits, propertyVisits };
}

test('native model import refuses an older CEP before an earlier edit can execute', async t => {
  const f = fixture(t), a = await f.session();
  const operation = { op: 'project.importFile', args: { path: 'C:/mock/city.GLB', compId: 1 } };
  const result = await a.act([add('must stay absent'), operation], { batch: false });
  assert.equal(result.isError, true);
  assert.equal(result.error?.code, 'OP_UNSUPPORTED');
  assert.equal(result.error?.details?.capability, 'native3DImport');
  assert.equal(result.error?.details?.executed, false);
  assert.deepEqual(f.wire, []);
  assert.deepEqual(f.app.project.entries, []);

  const oldItem = { op: 'layer.addItem', args: { compId: 1, itemId: 2, requireNative3D: true } };
  const mixed = await a.act([add('also absent'), oldItem], { batch: true });
  assert.equal(mixed.error?.code, 'OP_UNSUPPORTED');
  assert.deepEqual(f.wire, []);
  const checked = await a.act([add('dry run'), oldItem], { dryRun: true });
  assert.equal(checked.ok, true);
  assert.deepEqual(f.wire, []);
});

test('source replacement is gated before any edits and reads back the new source on the same layer', async t => {
  const f = fixture(t), a = await f.session();
  const previous = Object.assign(new CompItem(), { id: 2, name: 'Previous scene' });
  const replacement = Object.assign(new CompItem(), { id: 3, name: 'New scene' });
  const layer = { id: 101, index: 1, name: 'Street', matchName: 'ADBE AV Layer', source: previous,
    replaceSource(item) { this.source = item; } };
  const comp = Object.assign(new CompItem(), { id: 1, name: 'Map', numLayers: 1, layer: () => layer });
  f.app.project.entries.push(comp, previous, replacement);
  const operation = { op: 'layer.replaceSource',
    args: { compId: 1, layer: { id: 101 }, itemId: 3, expectedSourceId: 2 } };
  assert.equal((await a.act([operation], { dryRun: true })).ok, true);
  const rejected = await a.act([add('not started'), operation], { batch: false });
  assert.equal(rejected.error?.details?.capability, 'layer.replaceSource');
  assert.deepEqual(f.wire, []);
  assert.equal(layer.source, previous);

  f.bridge.hello.capabilities.push('layer.replaceSource');
  const accepted = await a.act([operation]);
  assert.equal(accepted.ok, true, JSON.stringify(accepted.error));
  assert.equal(accepted.results[0].result.id, 101);
  assert.equal(accepted.results[0].result.sourceId, 3);
  assert.equal(accepted.results[0].result.previousSourceId, 2);
  assert.equal(layer.source, replacement);

  const third = Object.assign(new CompItem(), { id: 4, name: 'After the cut' });
  f.app.project.entries.push(third);
  layer.replaceSource = function (item) {
    this.source = item;
    throw new Error('AE stopped after editing the source');
  };
  const attempted = { ...operation, args: { ...operation.args, itemId: 4, expectedSourceId: 3 } };
  const partial = await a.act([attempted, add('later')], { batch: true, continueOnError: true });
  assert.equal(partial.ok, false);
  assert.equal(partial.results[0].error.code, 'LAYER_SOURCE_REPLACE_FAILED');
  assert.equal(partial.results[0].error.details.sourceId, 4);
  assert.equal(partial.outcomeUnknown, true);
  assert.equal(partial.nextAction, 'READ_BACK');
  assert.equal(partial.results[1].ok, true);
});

test('layer.list pages a 216-layer comp through the MCP facade without skipping or revisiting layers', async t => {
  const f = fixture(t), a = await f.session();
  const { visits, propertyVisits } = addLayerComp(f.app.project, 1, 216);
  const fields = ['index', 'id', 'name'];
  const read = (args = {}) => ({ op: 'layer.list', args: { compId: 1, ...args } });
  const original = await a.act([read({ all: true })], { fields });
  assert.equal(original.results[0].result.length, 216);
  assert.ok(JSON.stringify(original, null, 2).length > 20_000);
  visits.length = 0;

  // Existing top-level field projection still works with the default page.
  let page = (await a.act([read()], { fields })).results[0].result;
  assert.equal(page.limit, 25);
  assert.equal(page.nextOffset, 25);
  assert.equal(page.truncated, true);
  const indexes = [];
  do {
    indexes.push(...page.items.map(row => row.index));
    assert.equal(page.returned, page.items.length);
    assert.equal(page.total, 216);
    assert.ok(JSON.stringify(page, null, 2).length < 3_500);
    for (const row of page.items) assert.deepEqual(Object.keys(row), fields);
    if (page.nextOffset === null) break;
    assert.equal(page.nextOffset, indexes.length);
    const continued = await a.call('ae_verify', { reads: [read({ offset: page.nextOffset, fields, includeProperties: true })] });
    assert.equal(continued.ok, true);
    page = continued.snapshot['0:layer.list'];
  } while (true);
  assert.equal(page.returned, 16);
  assert.equal(page.truncated, false);
  assert.deepEqual(indexes, Array.from({ length: 216 }, (_, i) => i + 1));
  assert.deepEqual(visits, indexes);
  assert.deepEqual(propertyVisits, []);
});

test('layer.list preserves small arrays and validates explicit page boundaries', async t => {
  const f = fixture(t), a = await f.session();
  const { propertyVisits } = addLayerComp(f.app.project, 1, 2);
  addLayerComp(f.app.project, 2, 0);
  const read = (args = {}) => ({ op: 'layer.list', args: { compId: 1, ...args } });
  const run = async args => (await a.act([read(args)])).results[0].result;
  assert.equal((await run()).length, 2);
  const first = await run({ limit: 1, fields: ['id', 'properties'], includeProperties: true });
  assert.equal(first.items[0].properties[0].matchName, 'ADBE Transform Group');
  assert.deepEqual(propertyVisits, [1]);
  assert.equal(first.nextOffset, 1);
  const last = await run({ offset: 1, limit: 1, fields: ['id'] });
  assert.deepEqual(last.items, [{ id: 702 }]);
  assert.equal(last.nextOffset, null);
  const empty = await run({ compId: 2, meta: true });
  assert.deepEqual(empty, { items: [], total: 0, offset: 0, limit: 25, returned: 0,
    truncated: false, nextOffset: null, offsetOutOfRange: false });
  const beyond = await run({ offset: Number.MAX_SAFE_INTEGER });
  assert.deepEqual(beyond.items, []);
  assert.equal(beyond.offsetOutOfRange, true);
  assert.equal(beyond.nextOffset, null);

  const before = f.wire.length;
  for (const args of [{ offset: -1 }, { offset: 1.5 }, { limit: 0 }, { limit: 101 },
    { all: true, offset: 0 }, { fields: ['__proto__'] }, { meta: 'true' }]) {
    assert.equal((await a.act([read(args)], { dryRun: true })).error.code, 'INVALID_ARGUMENT');
    assert.equal(f.dispatch({ operation: 'layer.list', args: read(args).args }).error.code, 'INVALID_ARGUMENT');
  }
  assert.equal(f.wire.length, before);
  const catalog = await a.call('ae_catalog', { query: 'layer.list', includeParams: true });
  const [operation] = catalog.operations;
  assert.ok(operation.params.includes('offset?') && operation.params.includes('fields?'));
  assert.match(operation.summary, /nextOffset/);
});

test('status exposes the actual settings labels and recovery for a disconnected GUI bridge', async t => {
  const f = fixture(t), a = await f.session();
  const connected = await a.call('ae_status');
  assert.equal(connected.connection.connected, true);
  assert.equal(connected.settings.panelPath, '窗口 → 扩展 → 帧伴 FrameMate');
  assert.equal(connected.settings.dialogDismiss.panelLabel, '允许关闭意外弹窗');
  assert.equal(connected.settings.saveCopyBeforeWork.panelLabel, 'agent 每次工作前先保存');
  assert.deepEqual(connected.transport.recovery, []);

  f.bridge.client = undefined;
  const disconnected = await a.call('ae_status');
  assert.equal(disconnected.connection.connected, false);
  assert.ok(disconnected.transport.recovery[0].includes(connected.settings.panelPath));
  assert.match(disconnected.transport.recovery[0], /重新连接/);

  f.bridge.setWaitingForOwner(19728);
  const waiting = await a.call('ae_status');
  assert.match(waiting.transport.recovery[0], /等待已有连接器释放桥接端口/);

  f.bridge.getTransport = () => 'headless';
  const headless = await a.call('ae_status');
  assert.deepEqual(headless.transport.recovery, []);
});

test('two sessions keep independent bindings across same-path reopen and ordinary user edits', async t => {
  const f = fixture(t);
  const a = await f.session(), b = await f.session();
  const first = (await a.call('ae_status')).transport.sessionProject;
  assert.ok(first.token);
  await a.call('ae_status');
  f.app.project.dirty = false;
  f.app.project.items.addFolder('artist');
  assert.equal((await a.act([add('A')])).ok, true);
  assert.deepEqual(f.wire.map(c => c.operation), ['project.info', 'folder.create']);
  f.app.project = project();
  await b.act([info]);
  const current = (await b.call('ae_status')).transport.sessionProject;
  assert.equal(current.path, first.path);
  assert.notEqual(current.token, first.token);
  const changed = await a.act([add('wrong')]);
  assert.equal(changed.isError, true);
  assert.equal(changed.error.code, 'PROJECT_CHANGED');
  assert.equal(changed.error.details.executed, false);
  assert.equal(f.app.project.numItems, 0);
  assert.equal((await b.act([add('B')])).ok, true);
  assert.equal((await a.call('ae_status')).transport.sessionProject.token, first.token);
  await a.call('ae_verify', { reads: [info] });
  assert.equal((await a.act([add('A again')])).ok, true);
  assert.deepEqual(f.app.project.entries.map(i => i.name), ['B', 'A again']);
});

test('untitled projects can be edited, saved and edited again without another prompt or probe', async t => {
  const f = fixture(t, null), a = await f.session();
  assert.equal((await a.act([add('a')])).ok, true);
  f.app.project.file = { fsName: 'C:/mock/first.aep' };
  assert.equal((await a.act([add('b')])).ok, true);
  assert.deepEqual(f.wire.map(c => c.operation), ['project.info', 'folder.create', 'folder.create']);
  f.app.project = project(null);
  await a.act([info]);
  f.app.project = project(null);
  assert.equal((await a.act([add('wrong')])).error.code, 'PROJECT_CHANGED');
  assert.equal(f.app.project.numItems, 0);
});

test('missing advertised instance metadata never degrades into an unbound edit', async t => {
  const f = fixture(t), a = await f.session();
  f.transform = response => { delete response.projectContext; return response; };
  assert.equal((await a.act([add('wrong')])).error.code, 'PROJECT_CONTEXT_UNAVAILABLE');
  assert.deepEqual(f.wire.map(c => c.operation), ['project.info']);
});

test('read batches open no undo group or sentinel, including explicit batch and legacy panel', async t => {
  const f = fixture(t), a = await f.session();
  const ops = [info, { op: 'comp.list' }];
  assert.equal((await a.act(ops, { atomic: true })).undoGroups, 0);
  const commands = ops.map(({ op }) => ({ operation: op }));
  assert.equal(f.dispatch({ operation: 'batch.execute', args: { commands, atomic: true } }).ok, true);
  assert.equal((await a.act([{ op: 'batch.execute', args: { commands } }])).ok, true);
  f.bridge.hello.capabilities = ['idempotency'];
  f.bridge.hello.extensionVersion = '0.2.3';
  assert.equal((await a.act(ops)).ok, true);
  assert.deepEqual(f.wire.slice(-2).map(c => c.operation), ['project.info', 'comp.list']);
  assert.deepEqual(f.undo, []);
  assert.deepEqual(f.local, []);
  assert.equal(f.app.project.numItems, 0);
});

test('partial failure reports applied, failed and skipped steps and replays the failure only once', async t => {
  const f = fixture(t), a = await f.session(), ops = [add('first'), missing, add('last')];
  for (let i = 0; i < 2; i++) {
    const r = await a.act(ops, { ...key, maxItems: 0, fields: ['id'] });
    assert.equal(r.isError, true);
    assert.equal(r.partialApplied, true);
    assert.deepEqual(r.appliedOps.map(o => o.index), [0]);
    assert.deepEqual(r.failedOps, [1]);
    assert.deepEqual(r.skippedOps, [2]);
    assert.equal(r.results[1].error.code, 'ITEM_NOT_FOUND');
  }
  assert.equal(f.app.project.numItems, 1);
  assert.deepEqual(f.undo, ['begin', 'end']);
  const continued = await a.act(ops, { continueOnError: true });
  assert.deepEqual(continued.appliedOps.map(o => o.index), [0, 2]);
  assert.deepEqual(continued.skippedOps, []);
  assert.equal(continued.isError, true);
});

test('short successful batch receipt marks missing writes unknown, never skipped or applied', async t => {
  const f = fixture(t), a = await f.session();
  f.transform = (r, cmd) => { if (cmd.operation === 'batch.execute') r.result.results.pop(); return r; };
  const r = await a.act([info, add('x')]);
  assert.equal(r.error.code, 'INCOMPLETE_BATCH');
  assert.equal(r.outcomeUnknown, true);
  assert.equal(r.partialApplied, null);
  assert.deepEqual(r.skippedOps, []);
  assert.deepEqual(r.appliedOps, []);
});

test('entire sequential plan is checked before executing a changed later step, including local jobs', async t => {
  const f = fixture(t), a = await f.session();
  const capture = { op: 'frame.capture', args: { projectPath: 'mock.aep', compName: 'main', outputPath: 'mock.png', frame: 0 } };
  const options = { ...key, batch: false };
  const original = [capture, add('x')];
  await Promise.all([a.act(original, options), a.act(original, options)]);
  const before = f.wire.length;
  assert.equal((await a.act([capture, add('y')], options)).error.code, 'IDEMPOTENCY_CONFLICT');
  assert.equal(f.wire.length, before);
  assert.equal((await a.act(original, options)).ok, true);
  assert.equal(f.local.length, 1);
  assert.equal(f.app.project.numItems, 1);
});

test('100-step sequential retry fits the host cache and does not repeat any edit', async t => {
  const f = fixture(t), a = await f.session();
  const ops = Array.from({ length: 100 }, (_, i) => add('item-' + i));
  for (let i = 0; i < 2; i++) assert.equal((await a.act(ops, { ...key, batch: false })).ok, true);
  assert.equal(f.app.project.numItems, 100);
});

test('JSX compares ordered array contents and project identity, ignoring object key order', t => {
  const f = fixture(t);
  const send = args => f.dispatch({ ...key, operation: 'folder.create', args });
  assert.equal(send({ name: 'x', meta: [1, 2] }).ok, true);
  assert.equal(send({ name: 'x', meta: [2, 1] }).error.code, 'IDEMPOTENCY_CONFLICT');
  assert.equal(send({ meta: [1, 2], name: 'x' }).idempotentReplay, true);
  f.app.project = project();
  assert.equal(send({ name: 'x', meta: [1, 2] }).error.code, 'IDEMPOTENCY_CONFLICT');
  assert.equal(f.app.project.numItems, 0);
});

test('invalid plans and nested operations fail before dispatch, including dryRun and read-only verification', async t => {
  const f = fixture(t), a = await f.session();
  for (const dryRun of [true, false]) {
    const r = await a.act([add('first'), { op: 'comp.create' }, { op: 'property.keyframes' }], { dryRun });
    assert.equal(r.error.code, 'INVALID_ARGUMENT');
    assert.deepEqual(r.error.details.ops.map(o => o.index), [1, 2]);
  }
  a.policy.readonly = true;
  const wrapper = { op: 'batch.execute', args: { commands: [{ operation: 'folder.create', args: { name: 'bad' } }] } };
  assert.equal((await a.act([wrapper])).error.code, 'READONLY_MODE');
  const verification = await a.call('ae_verify', { reads: [{ op: 'project.snapshot' }, { op: 'frame.capture' }] });
  assert.equal(verification.isError, true);
  assert.deepEqual(verification.errors.map(e => e.error.code), ['NOT_READONLY', 'NOT_READONLY']);
  assert.deepEqual(f.wire, []);
  assert.deepEqual(f.local, []);
});

test('missing folder, layer, effect parameter or keyframe data fails before changing fields', async t => {
  const f = fixture(t), a = await f.session();
  const r = await a.act([{ op: 'folder.create', args: { name: 'bad', parentFolderId: 999 } }]);
  assert.equal(r.error.code, 'ITEM_NOT_FOUND');
  assert.equal(f.app.project.numItems, 0);
  let writes = 0;
  const prop = { propertyType: 1, canVaryOverTime: true, numKeys: 1, removeKey() { writes++; }, setValue() { writes++; } };
  const fx = { enabled: true, numProperties: 0, property: name => name === 'A' ? prop : null };
  const layer = { name: 'old', index: 1, property: name => name === 'ADBE Effect Parade' ? { property: () => fx } : prop };
  const comp = Object.assign(new CompItem(), { id: 1, numLayers: 1, layer: () => layer });
  f.app.project.entries.push(comp);
  const send = (operation, args) => f.dispatch({ operation, args: { compId: 1, layerIndex: 1, ...args } });
  assert.equal(send('layer.update', { name: 'new', parentLayerIndex: 8 }).error.code, 'LAYER_NOT_FOUND');
  assert.equal(send('layer.update', { name: 'new', blendingMode: 'bad' }).error.code, 'INVALID_BLENDING_MODE');
  assert.equal(layer.name, 'old');
  assert.equal(send('effect.setParam', { effect: 1, enabled: false, params: { A: 1, missing: 2 } }).ok, false);
  assert.equal(fx.enabled, true);
  assert.equal(send('property.keyframes', { propertyPath: 'alpha', keyframes: [{}], replaceExisting: true }).error.code, 'INVALID_ARGUMENT');
  assert.equal(writes, 0);
});

test('snapshot without an explicit path reports no saved file and cannot follow another project', async t => {
  const f = fixture(t, null), a = await f.session(), ops = [{ op: 'project.snapshot' }];
  const r = await a.act(ops);
  assert.equal(r.isError, true);
  assert.equal(r.error.code, 'UNSAVED_PROJECT');
  f.app.project = project();
  assert.equal((await a.act(ops)).error.code, 'PROJECT_CHANGED');
  assert.deepEqual(f.local, []);
});

test('a disconnect with unknown execution state is not reported as an unapplied edit', async t => {
  const f = fixture(t), a = await f.session();
  f.transform = (r, cmd) => cmd.operation !== 'folder.create' ? r : {
    type: 'response', id: r.id, ok: false,
    error: { code: 'CLIENT_REPLACED', message: 'lost the reply', details: { executionUncertain: true } },
  };
  const response = await a.act([add('one'), add('two')], { batch: false });
  assert.equal(response.isError, true);
  assert.equal(response.outcomeUnknown, true);
  assert.equal(response.partialApplied, null);
  assert.deepEqual(response.skippedOps, [1]);
  assert.equal(f.app.project.numItems, 1);
});

test('old panels get an independent path check on each write and split pure queries', async t => {
  const f = fixture(t), a = await f.session();
  f.bridge.hello.capabilities = ['idempotency'];
  f.bridge.hello.extensionVersion = '0.2.2';
  f.transform = r => { delete r.projectContext; return r; };
  assert.equal((await a.act([info, { op: 'comp.list' }])).ok, true);
  f.app.project = project('C:/mock/other.aep');
  const r = await a.act([add('stale')]);
  assert.equal(r.error.code, 'PROJECT_CHANGED');
  assert.deepEqual(f.wire.map(cmd => cmd.operation), ['project.info', 'comp.list', 'project.info']);
  assert.equal(f.app.project.numItems, 0);
});

test('selection.get reads the current comp with no layer, then fresh keys and playhead via the SDK', async t => {
  const f = fixture(t), a = await f.session(), read = { op: 'selection.get' };
  f.bridge.hello.capabilities.push('selection.get');
  f.bridge.hello.extensionVersion = '0.2.5';
  a.policy.readonly = true;
  const comp = f.app.project.activeItem = Object.assign(new CompItem(), {
    id: 4, name: 'Active', frameRate: 25, frameDuration: 0.04, time: 1.2,
    displayStartTime: 0, displayStartFrame: 0, selectedLayers: [], selectedProperties: [],
  });
  assert.equal((await a.call('ae_catalog', { domain: 'selection' })).total, 1);
  const first = (await a.act([read])).results[0].result;
  assert.equal(first.comp.id, 4);
  assert.equal(first.frame, 30);
  assert.deepEqual(first.layers, []);
  const layer = { id: 21, index: 1, name: 'Title' };
  comp.time = 2;
  comp.selectedLayers = [layer];
  comp.selectedProperties = [{ name: 'Opacity', matchName: 'ADBE Opacity', propertyType: 1,
    propertyDepth: 1, propertyGroup: () => layer, selectedKeys: [2], keyTime: () => 1.5, keyValue: () => 50 }];
  const current = (await a.call('ae_verify', { reads: [read] })).snapshot['0:selection.get'];
  assert.equal(current.time, 2);
  assert.equal(current.properties[0].layerId, 21);
  assert.equal(current.properties[0].selectedKeys[0].time, 1.5);
  assert.equal((await a.act([read, read])).ok, true);
  assert.deepEqual(f.wire.map(c => c.operation), ['selection.get', 'selection.get', 'batch.execute']);
  assert.deepEqual(f.undo, []);
  assert.deepEqual(f.local, []);
  assert.equal('marker' in await a.call('ae_status'), false);
});

test('a legacy CEP never receives selection.get, even after a planned edit', async t => {
  const f = fixture(t), a = await f.session(), read = { op: 'selection.get' };
  assert.equal((await a.act([add('first'), read], { batch: false })).error.code, 'SELECTION_UNAVAILABLE');
  assert.equal((await a.call('ae_verify', { reads: [read] })).errors[0].error.code, 'SELECTION_UNAVAILABLE');
  assert.deepEqual(f.wire, []);
  assert.deepEqual(f.undo, []);
});

test('a legacy CEP cannot silently ignore explicit temporal ease writes or reads', async t => {
  const f = fixture(t), a = await f.session();
  const target = { compId: 3, layerIndex: 1, propertyPath: 'Transform/Opacity' };
  const ease = [{ speed: 0, influence: 33 }];
  const write = { op: 'property.keyframes', args: { ...target, keyframes: [
    { time: 1, value: 100, easeIn: ease, easeOut: ease },
  ] } };
  const read = { op: 'property.get', args: { ...target, includeTemporalEase: true } };
  assert.equal((await a.act([add('first'), write], { batch: false })).error.details.capability, 'temporalEase');
  assert.equal((await a.call('ae_verify', { reads: [read] })).errors[0].error.details.capability, 'temporalEase');
  assert.equal((await a.act([add('first'), write], { dryRun: true })).ok, true);
  assert.deepEqual(f.wire, []);
  assert.deepEqual(f.undo, []);
});

test('project boundary operations report zero groups and reject mixed imports before dispatch', async t => {
  const f = fixture(t), a = await f.session();
  const imp = { op: 'project.importFile', args: { path: 'C:/test.AEP' } };
  for (const op of [imp, { op: 'project.revert' }, { op: 'project.save' }, { op: 'render.start' }]) {
    assert.equal((await a.act([op], { dryRun: true, confirm: true })).undoGroups, 0);
  }
  for (const dryRun of [true, false]) assert.equal((await a.act([add('never'), imp], { dryRun })).error.code, 'BATCH_FORBIDDEN');
  assert.equal(f.wire.length, 0);
  f.app.project.renderQueue.render = () => {};
  assert.equal((await a.act([{ op: 'render.start' }], { confirm: true })).undoGroups, 0);
  assert.deepEqual(f.undo, []);
});

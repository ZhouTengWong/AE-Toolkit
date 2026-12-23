import assert from 'node:assert/strict';
import { appendFile, readFile, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { AeBridge } from '../dist/src/bridge.js';
import { captureFramePreview } from '../dist/src/frame-preview.js';
import { registerToolkitTools } from '../dist/src/tools.js';

const source = readFileSync(new URL('../../ae-side/cep-bridge/jsx/host.jsx', import.meta.url), 'utf8');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ8sAAAAASUVORK5CYII=', 'base64');
const config = { host: '127.0.0.1', port: 19728, token: 'mock', portCandidates: [19728], requestTimeoutMs: 1000 };

async function fixture(t) {
  const written = [], wire = [];
  class CompItem {
    id = 35;
    name = '组 35';
    duration = 10;
    frameDuration = 1 / 24;
    time = 1.25;
    saveFrameToPng(time, file) {
      written.push({ time, path: file.path });
      const first = writeFile(file.path, png.subarray(0, -12));
      const rest = first.then(() => new Promise(resolve => setTimeout(resolve, 40)))
        .then(() => appendFile(file.path, png.subarray(-12)));
      t.after(async () => { await rest; await rm(path.dirname(file.path), { recursive: true, force: true }); });
    }
  }
  const comp = Object.freeze(new CompItem());
  const app = {
    project: { file: null, dirty: true, numItems: 1, item: () => comp, selection: [], renderQueue: { numItems: 0 } },
    beginUndoGroup() { assert.fail('A preview must not open an undo group.'); },
  };
  const host = { app, $: {}, CompItem, File: class { constructor(outputPath) { this.path = outputPath; } } };
  vm.runInNewContext(source, host, { filename: 'host.jsx' });
  const bridge = new AeBridge(config, () => []);
  bridge.client = { readyState: 1, send(raw, cb) {
    wire.push(JSON.parse(raw));
    queueMicrotask(() => bridge.onMessage(this, host.$._aeMcp.dispatch(raw)));
    cb?.();
  } };
  bridge.hello = { type: 'hello', protocolVersion: 1, app: {}, extensionVersion: '0.2.5',
    capabilities: ['projectContext', 'frame.preview'] };
  const server = new McpServer({ name: 'preview-test', version: '1' });
  registerToolkitTools(server, { bridge, config, dialogProbe: () => [],
    policy: { readonly: true, allowedDomains: [], allowRawScript: false, requireConfirm: true, maxOps: 100 },
    local: { execute() { assert.fail('A live preview must not use local render.'); } } });
  const client = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  t.after(async () => { await client.close(); await server.close(); });
  const call = (name, args) => client.callTool({ name, arguments: args });
  const capture = (args = {}, opts = {}) => call('ae_do', {
    operations: [{ op: 'frame.preview', args: { compId: 35, ...args } }], ...opts,
  });
  return { app, written, wire, bridge, capture };
}

test('ae_do sends a guarded live preview and returns a completed PNG for an unsaved comp', async t => {
  const f = await fixture(t);
  const reply = await f.capture({ frame: 30, _outputPath: 'C:/ignored.png' });
  const body = JSON.parse(reply.content[0].text);
  assert.equal(body.ok, true, JSON.stringify(body));
  const preview = body.results[0].result;
  assert.deepEqual(f.wire.map(c => c.operation), ['project.info', 'frame.preview']);
  assert.ok(f.wire[1].expectedProject.token);
  assert.equal(f.wire[1].expectedProject.path, null);
  assert.deepEqual(f.written, [{ time: 1.25, path: preview.path }]);
  assert.equal(preview.compName, '组 35');
  assert.equal(preview.source, 'live');
  assert.equal(preview.frame, 30);
  assert.equal(preview.width, 1);
  assert.equal(preview.height, 1);
  assert.equal(preview.inline, true);
  assert.equal(body.undoGroups, 0);
  assert.equal(f.app.project.file, null);
  assert.equal(f.app.project.dirty, true);
  assert.deepEqual(await readFile(preview.path), png);
  assert.deepEqual(reply.content[1], { type: 'image', mimeType: 'image/png', data: png.toString('base64') });
});

test('ae_do refuses out-of-range, switched-project and unsupported live previews', async t => {
  const f = await fixture(t);
  const errorCode = response => JSON.parse(response.content[0].text).error?.code;
  assert.equal(errorCode(await f.capture({ frame: 1, time: 2 }, { dryRun: true })), 'INVALID_ARGUMENT');
  assert.equal(errorCode(await f.capture({ frame: 240 })), 'FRAME_OUT_OF_RANGE');
  assert.equal(f.written.length, 0);
  f.app.project = { ...f.app.project };
  assert.equal(errorCode(await f.capture()), 'PROJECT_CHANGED');
  assert.equal(f.written.length, 0);
  f.bridge.hello.capabilities = ['projectContext'];
  const before = f.wire.length;
  assert.equal(errorCode(await f.capture()), 'OP_UNSUPPORTED');
  assert.equal(f.wire.length, before);
});

test('an incomplete preview times out and does not leave a partial PNG', async () => {
  let target;
  await assert.rejects(captureFramePreview(async outputPath => {
    target = outputPath;
    await writeFile(target, png.subarray(0, -12));
    return { source: 'live' };
  }, 100, new AbortController().signal), { code: 'FRAME_PREVIEW_TIMEOUT' });
  assert.ok(target);
  await assert.rejects(readFile(target), { code: 'ENOENT' });
});

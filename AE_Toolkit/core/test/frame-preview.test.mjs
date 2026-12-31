import assert from 'node:assert/strict';
import { appendFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { deflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { AeBridge } from '../dist/src/bridge.js';
import { captureFramePreview } from '../dist/src/frame-preview.js';
import { buildFrameCaptureArgs } from '../dist/src/local.js';
import { registerToolkitTools } from '../dist/src/tools.js';

const source = readFileSync(new URL('../../ae-side/cep-bridge/jsx/host.jsx', import.meta.url), 'utf8');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ8sAAAAASUVORK5CYII=', 'base64');
const config = { host: '127.0.0.1', port: 19728, token: 'mock', portCandidates: [19728], requestTimeoutMs: 1000 };

// Valid, changing one-pixel PNGs: a sequence test must inspect real differing
// image bytes rather than passing if every mock capture returns the same file.
function pngAtFrame(frame) {
  function chunk(name, bytes) {
    const type = Buffer.from(name);
    const len = Buffer.alloc(4); len.writeUInt32BE(bytes.length);
    let crc = 0xffffffff;
    for (const byte of Buffer.concat([type, bytes])) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    const check = Buffer.alloc(4); check.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([len, type, bytes, check]);
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([png.subarray(0, 8), chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.from([0, frame & 255, (frame >>> 8) & 255, 40]))), chunk('IEND', Buffer.alloc(0))]);
}

async function fixture(t, afterCapture, options = {}) {
  const written = [], wire = [], localJobs = [];
  class CompItem {
    id = 35;
    name = '组 35';
    width = options.width ?? 1;
    height = options.height ?? 1;
    duration = options.duration ?? 10;
    frameRate = options.frameRate ?? 24;
    frameDuration = options.frameDuration ?? 1 / this.frameRate;
    displayStartTime = options.displayStartTime ?? 0;
    displayStartFrame = options.displayStartFrame ?? Math.round(this.displayStartTime * this.frameRate);
    renderer = 'ADBE Calder';
    time = 1.25;
    saveFrameToPng(time, file) {
      written.push({ time, path: file.path });
      const picture = options.varyPixels ? pngAtFrame(Math.round(time * this.frameRate)) : png;
      const first = writeFile(file.path, picture.subarray(0, -12));
      const rest = first.then(() => new Promise(resolve => setTimeout(resolve, 40)))
        .then(() => appendFile(file.path, picture.subarray(-12)))
        .then(() => afterCapture?.(app));
      t.after(async () => { await rest; await rm(path.dirname(file.path), { recursive: true, force: true }); });
    }
  }
  const comp = Object.freeze(new CompItem());
  const compItems = [comp];
  if (options.duplicate) compItems.push(new CompItem());
  const app = {
    project: { file: options.projectPath ? { fsName: options.projectPath } : null, dirty: options.dirty ?? true,
      numItems: compItems.length, item: index => compItems[index - 1], selection: [], renderQueue: { numItems: 0 } },
    beginUndoGroup() { assert.fail('A preview must not open an undo group.'); },
  };
  const host = { app, $: {}, CompItem, File: class { constructor(outputPath) { this.path = outputPath; } } };
  vm.runInNewContext(source, host, { filename: 'host.jsx' });
  const bridge = new AeBridge(config, () => []);
  bridge.client = { readyState: 1, send(raw, cb) {
    const request = JSON.parse(raw);
    wire.push(request);
    queueMicrotask(() => {
      // Reproduce installed-host behavior observed in AE: an explicit frame
      // selector can export the playhead and still echo the requested frame.
      // The explicit-time route works. Also simulate a host that incorrectly
      // returns the playhead for a later time request, to test fail-closed.
      if (request.operation === 'frame.preview' &&
          ((options.legacyBrokenFrame && request.args.frame !== undefined) ||
          (options.badTimeAt !== undefined && request.args.time === options.badTimeAt))) {
        const changed = { ...request, args: { ...request.args, time: comp.time } };
        delete changed.args.frame; delete changed.args._requestedFrame;
        const result = JSON.parse(host.$._aeMcp.dispatch(JSON.stringify(changed)));
        if (result.ok) result.result.frame = request.args.frame ?? request.args._requestedFrame ?? null;
        bridge.onMessage(this, JSON.stringify(result));
      } else {
        const result = JSON.parse(host.$._aeMcp.dispatch(raw));
        if (options.legacyReceipt && request.operation === 'frame.preview' && result.ok) {
          const { compId, compName, time, frame, source } = result.result;
          result.result = { compId, compName, time, frame, source };
        }
        bridge.onMessage(this, JSON.stringify(result));
      }
    });
    cb?.();
  } };
  bridge.hello = { type: 'hello', protocolVersion: 1, app: {}, extensionVersion: '0.2.5',
    capabilities: ['projectContext', 'frame.preview', 'framePreviewComparison'] };
  const server = new McpServer({ name: 'preview-test', version: '1' });
  registerToolkitTools(server, { bridge, config, dialogProbe: () => [],
    policy: { readonly: !options.render, allowedDomains: [], allowRawScript: false, requireConfirm: true, maxOps: 100 },
    local: { async execute(op, args) {
      assert.ok(options.render, 'A plain live preview must not use local render.');
      localJobs.push({ op, args });
      return { jobId: 'cad01234' };
    } } });
  const client = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  t.after(async () => { await client.close(); await server.close(); });
  const call = (name, args) => client.callTool({ name, arguments: args });
  const capture = (args = {}, opts = {}) => call('ae_do', {
    operations: [{ op: 'frame.preview', args: { compId: 35, ...args } }], ...opts,
  });
  return { app, written, wire, bridge, capture, localJobs };
}

test('ae_do sends a guarded live preview and returns a completed PNG for an unsaved comp', async t => {
  const f = await fixture(t);
  const reply = await f.capture({ frame: 31, _outputPath: 'C:/ignored.png' });
  const body = JSON.parse(reply.content[0].text);
  assert.equal(body.ok, true, JSON.stringify(body));
  const preview = body.results[0].result;
  assert.deepEqual(f.wire.map(c => c.operation), ['project.info', 'comp.get', 'frame.preview']);
  assert.ok(f.wire[2].expectedProject.token);
  assert.equal(f.wire[2].expectedProject.path, null);
  assert.equal(f.wire[2].args.time, 31 / 24);
  assert.equal(f.wire[2].args.frame, undefined);
  assert.deepEqual(f.written, [{ time: 31 / 24, path: preview.path }]);
  assert.equal(preview.compName, '组 35');
  assert.equal(preview.source, 'live');
  assert.equal(preview.frame, 31);
  assert.equal(preview.frameIndex, 31);
  assert.equal(preview.requestedFrame, 31);
  assert.equal(preview.requestedTime, 31 / 24);
  assert.equal(preview.time, 31 / 24);
  assert.equal(preview.frameRate, 24);
  assert.equal(preview.timeVerified, true);
  assert.equal(preview.fullResolution, true);
  assert.equal(preview.sha256, createHash('sha256').update(png).digest('hex'));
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

test('one frame.preview call captures specified live frames in order with a shared project guard', async t => {
  const f = await fixture(t, undefined, { legacyBrokenFrame: true, legacyReceipt: true, varyPixels: true });
  const response = await f.capture({ frames: [2, 0, 5] });
  const body = JSON.parse(response.content[0].text);
  const { previews, failedFrame, remainingFrames } = body.results[0].result;
  assert.equal(body.ok, true);
  assert.equal(body.undoGroups, 0);
  assert.equal(failedFrame, null);
  assert.deepEqual(remainingFrames, []);
  assert.deepEqual(previews.map(p => p.frame), [2, 0, 5]);
  assert.deepEqual(previews.map(p => p.frameIndex), [2, 0, 5]);
  assert.equal(new Set(previews.map(p => p.sha256)).size, 3);
  for (const p of previews) assert.deepEqual(await readFile(p.path), pngAtFrame(p.frame));
  assert.deepEqual(f.written.map(row => Math.round(row.time * 24)), [2, 0, 5]);
  assert.equal(f.wire.filter(c => c.operation === 'project.info').length, 1);
  const commands = f.wire.filter(c => c.operation === 'frame.preview');
  assert.equal(new Set(commands.map(c => c.expectedProject.token)).size, 1);
  assert.ok(commands.every(c => !('frames' in c.args) && !('frame' in c.args) && typeof c.args.time === 'number'));
  assert.deepEqual(commands.map(c => c.args.time), [2/24, 0, 5/24]);
  assert.deepEqual(response.content.slice(1).map(item => item.type), ['image', 'image', 'image']);
});

test('60fps, nonzero timecode origin and explicit consecutive frames use relative seconds without touching playhead', async t => {
  const f = await fixture(t, undefined, { frameRate: 60, frameDuration: 0, displayStartTime: 10,
    displayStartFrame: 600, duration: 40, varyPixels: true, legacyBrokenFrame: true });
  const seq = await f.capture({ frames: [778,779,780,781,782,783,784,785], inline: false }, { timeoutMs: 3000 });
  const body = JSON.parse(seq.content[0].text);
  assert.equal(body.ok, true, JSON.stringify(body));
  const rows = body.results[0].result.previews;
  assert.deepEqual(rows.map(p => p.time), [778,779,780,781,782,783,784,785].map(n => n/60));
  assert.deepEqual(rows.map(p => p.displayFrame), [1378,1379,1380,1381,1382,1383,1384,1385]);
  assert.ok(rows.every(p => p.frameRate === 60 && p.timeVerified && !p.inline));
  assert.equal(new Set(rows.map(p => p.sha256)).size, 8);
  assert.deepEqual(f.written.map(p => p.time), rows.map(p => p.time));
  const fractionalBody = JSON.parse((await f.capture({ time: 0.0125 })).content[0].text);
  assert.equal(fractionalBody.ok, true, JSON.stringify(fractionalBody));
  const fractional = fractionalBody.results[0].result;
  assert.equal(fractional.frameIndex, null);
  assert.equal(fractional.displayFrame, null);
  assert.equal(fractional.requestedTime, 0.0125);
  assert.equal(fractional.time, 0.0125);
  const playheadBody = JSON.parse((await f.capture()).content[0].text);
  assert.equal(playheadBody.ok, true, JSON.stringify(playheadBody));
  const playhead = playheadBody.results[0].result;
  assert.equal(playhead.time, 1.25);
  assert.equal(playhead.frameIndex, 75);
  assert.equal(playhead.displayFrame, 675);
  assert.equal(playhead.requestedTime, null);
  assert.equal(playhead.timeVerified, false);
  assert.equal(f.app.project.item(1).time, 1.25);
});

test('reject mismatched host time instead of relabeling a playhead PNG; preserve only earlier verified frames', async t => {
  const f = await fixture(t, undefined, { badTimeAt: 4 / 24, varyPixels: true });
  const response = await f.capture({ frames: [2,4,6], inline: false });
  const body = JSON.parse(response.content[0].text);
  assert.equal(response.isError, true);
  assert.equal(body.error.code, 'FRAME_PREVIEW_TIME_MISMATCH');
  const { previews, failedFrame, remainingFrames } = body.results[0].result;
  assert.deepEqual(previews.map(p => p.frame), [2]);
  assert.equal(failedFrame, 4);
  assert.deepEqual(remainingFrames, [6]);
  assert.equal(body.error.details.hostTime, 1.25);
  assert.equal(body.error.details.requestedTime, 4 / 24);
  assert.deepEqual(await readFile(previews[0].path), pngAtFrame(2));
  await assert.rejects(readFile(f.written[1].path), { code: 'ENOENT' });
  assert.equal(f.written.length, 2);
});

test('PNG dimensions are actual file dimensions; optional full-size requirement rejects reduced preview without editing AE', async t => {
  const f = await fixture(t, undefined, { width: 3840, height: 2160 });
  const first = JSON.parse((await f.capture({ frame: 2, inline: false })).content[0].text).results[0].result;
  assert.equal(first.compWidth, 3840);
  assert.equal(first.compHeight, 2160);
  assert.equal(first.width, 1);
  assert.equal(first.height, 1);
  assert.equal(first.fullResolution, false);
  assert.deepEqual(first.resolutionScale, [1/3840,1/2160]);
  const strict = JSON.parse((await f.capture({ frame: 3, requireFullResolution: true })).content[0].text);
  assert.equal(strict.ok, false);
  assert.equal(strict.error.code, 'FRAME_PREVIEW_RESOLUTION_MISMATCH');
  assert.equal(strict.error.details.expectedWidth, 3840);
  assert.equal(strict.error.details.actualWidth, 1);
  assert.equal(f.app.project.item(1).width, 3840);
  await assert.rejects(readFile(f.written[1].path), { code: 'ENOENT' });
  const original = await fixture(t);
  assert.equal(JSON.parse((await original.capture({ frame: 2, requireFullResolution: true })).content[0].text).ok, true);
});

test('a stopped sequence returns completed paths and a resume position without crossing projects', async t => {
  const f = await fixture(t, app => { app.project = { ...app.project }; });
  const response = await f.capture({ frames: [2, 4, 6], inline: false });
  const body = JSON.parse(response.content[0].text);
  const { previews, failedFrame, remainingFrames } = body.results[0].result;
  assert.equal(response.isError, true);
  assert.equal(body.error.code, 'PROJECT_CHANGED');
  assert.deepEqual(previews.map(p => [p.frame, p.inline]), [[2, false]]);
  assert.deepEqual(await readFile(previews[0].path), png);
  assert.equal(failedFrame, 4);
  assert.deepEqual(remainingFrames, [6]);
  assert.equal(f.written.length, 1);
  assert.equal(response.content.length, 1);
});

test('invalid sequence selectors are rejected before any live read or capture', async t => {
  const f = await fixture(t);
  for (const args of [{ frames: [] }, { frames: [0, -1] }, { frames: [0], time: 1 },
    { frames: Array.from({ length: 17 }, (_, i) => i) }, { frames: [0], inline: 'false' }, { requireFullResolution: 'true' }]) {
    const response = await f.capture(args);
    assert.equal(JSON.parse(response.content[0].text).error.code, 'INVALID_ARGUMENT');
  }
  assert.equal(f.wire.length, 0);
});

async function savedProject(t) {
  const directory = await mkdtemp(path.join(tmpdir(), 'ae-toolkit-review-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const projectPath = path.join(directory, 'mock project.aep');
  await writeFile(projectPath, 'mock saved project');
  return projectPath;
}

const compare = {
  frame: 30, compareSaved: { outputModuleTemplate: 'PNG Sequence', renderSettingsTemplate: 'Best Settings' },
};

test('same-frame comparison starts one independent saved render and replays the paired receipt', async t => {
  const projectPath = await savedProject(t);
  const f = await fixture(t, undefined, { projectPath, dirty: false, render: true });
  const opts = { idempotencyKey: 'pair' };
  const first = await f.capture(compare, opts);
  const body = JSON.parse(first.content[0].text);
  assert.equal(body.ok, true, JSON.stringify(body));
  const live = body.results[0].result;
  const saved = live.savedComparison;
  assert.equal(saved.source, 'saved-project');
  assert.equal(saved.status, 'started');
  assert.equal(saved.jobId, 'cad01234');
  assert.equal(saved.visualVerdict, null);
  assert.equal(saved.savedBaselineVerification, 'checked-before-render-start-only');
  assert.equal(saved.postRenderBaselineVerified, false);
  assert.equal(saved.frame, live.frame);
  assert.equal(saved.renderer, 'ADBE Calder');
  assert.equal(saved.outputDirectory, path.dirname(live.path));
  assert.equal(saved.compName, live.compName);
  assert.equal('savedPreviewSource' in live, false);
  assert.equal(first.content[1].type, 'image');
  assert.equal(f.localJobs.length, 1);
  const job = f.localJobs[0];
  assert.equal(job.op, 'local.frame.capture');
  assert.equal(job.args.projectPath, projectPath);
  assert.equal(job.args.outputPath, path.join(path.dirname(live.path), 'saved_[#####].png'));
  const { cmd } = buildFrameCaptureArgs(job.args);
  assert.deepEqual(cmd.slice(cmd.indexOf('-s')), ['-s', '30', '-e', '30', '-OMtemplate', 'PNG Sequence', '-RStemplate', 'Best Settings']);
  const replay = await f.capture(compare, opts);
  assert.equal(JSON.parse(replay.content[0].text).results[0].result.path, live.path);
  assert.equal(f.localJobs.length, 1);
  assert.equal(f.written.length, 1);
  assert.deepEqual(f.wire.map(c => c.operation), ['project.info', 'project.info', 'comp.get', 'frame.preview']);
});

test('a saved-comparison replay refuses a replaced live PNG and does not dispatch another render', async t => {
  const projectPath = await savedProject(t);
  const f = await fixture(t, undefined, { projectPath, dirty: false, render: true });
  const opts = { idempotencyKey: 'pair-replaced' };
  const first = await f.capture(compare, opts);
  const live = JSON.parse(first.content[0].text).results[0].result;
  await writeFile(live.path, pngAtFrame(77));
  const replay = await f.capture(compare, opts);
  const body = JSON.parse(replay.content[0].text);
  assert.equal(body.ok, false);
  assert.equal(body.error.code, 'FRAME_PREVIEW_FILE_CHANGED');
  assert.equal('path' in body.results[0].result, false);
  assert.equal(replay.content.length, 1);
  assert.equal(f.localJobs.length, 1);
});

test('comparison preserves live evidence and refuses to start a misleading saved render', async t => {
  const projectPath = await savedProject(t);
  for (const [expected, env, mutate] of [
    ['FRAME_COMPARE_UNSAVED', {}],
    ['FRAME_COMPARE_UNSAVED', { projectPath, dirty: true }],
    ['FRAME_COMPARE_FRAME_ORIGIN', { projectPath, dirty: false, displayStartTime: 1 }],
    ['FRAME_COMPARE_AMBIGUOUS_COMP', { projectPath, dirty: false, duplicate: true }],
    ['FRAME_COMPARE_PROJECT_CHANGED', { projectPath, dirty: false }, () => appendFile(projectPath, 'modified')],
  ]) await t.test(expected, async subtest => {
    const f = await fixture(subtest, mutate, { render: true, ...env });
    const response = await f.capture(compare);
    const body = JSON.parse(response.content[0].text);
    assert.equal(response.isError, true);
    assert.equal(body.error.code, expected);
    assert.equal(body.results[0].result.savedComparison, null);
    assert.deepEqual(await readFile(body.results[0].result.path), png);
    assert.equal(f.localJobs.length, 0);
  });
});

test('comparison enforces disk-render policy and requires the new host capability', async t => {
  const readOnly = await fixture(t);
  const blocked = await readOnly.capture(compare);
  assert.equal(JSON.parse(blocked.content[0].text).error.code, 'READONLY_MODE');
  assert.equal(readOnly.wire.length, 0);
  const legacy = await fixture(t, undefined, { render: true });
  legacy.bridge.hello.capabilities = ['projectContext', 'frame.preview'];
  const unsupported = await legacy.capture(compare);
  assert.equal(JSON.parse(unsupported.content[0].text).error.code, 'OP_UNSUPPORTED');
  assert.equal(legacy.wire.length, 0);
  const invalid = await legacy.capture({ frames: [30], compareSaved: compare.compareSaved }, { dryRun: true });
  assert.equal(JSON.parse(invalid.content[0].text).error.code, 'INVALID_ARGUMENT');
});

test('saved comparison will not start a disk render if an older host gives the wrong live time', async t => {
  const projectPath = await savedProject(t);
  const f = await fixture(t, undefined, { projectPath, dirty: false, render: true, legacyBrokenFrame: true });
  const response = await f.capture({ ...compare, frame: 31 });
  const body = JSON.parse(response.content[0].text);
  assert.equal(body.ok, false);
  assert.equal(body.error.code, 'FRAME_PREVIEW_TIME_MISMATCH');
  assert.equal(f.localJobs.length, 0);
  assert.equal(f.written.length, 1);
  assert.equal(body.error.details.hostTime, 1.25);
  assert.equal(body.error.details.requestedTime, 31 / 24);
});

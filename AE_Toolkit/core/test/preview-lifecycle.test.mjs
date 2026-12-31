import assert from 'node:assert/strict';
import { appendFile, link, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { allocatePreviewArtifact, collectExpiredPreviewArtifacts, previewLeaseTtlMs } from '../dist/src/preview-lifecycle.js';
import { withPreviewSlot } from '../dist/src/preview-scheduler.js';
import { captureFramePreview, previewImageFromFile } from '../dist/src/frame-preview.js';
import { verifyPreviewFile } from '../dist/src/preview-file-identity.js';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ8sAAAAASUVORK5CYII=', 'base64');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function root(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'framemate-leases-test-'));
  t.after(() => rm(dir, { recursive: true, force: true })); // test-owned tree only
  return dir;
}

async function preview(dir, now, protect = false) {
  const artifact = await allocatePreviewArtifact(dir, now);
  await writeFile(artifact.path, png);
  const receipt = await artifact.complete(protect);
  return { ...artifact, receipt };
}

async function tryFileLink(source, target) {
  try { await link(source, target); return true; }
  catch (err) { if (!['EPERM','EACCES','ENOSYS','ENOTSUP'].includes(err.code)) throw err; }
  try { await symlink(source, target, 'file'); return true; }
  catch (err) { if (!['EPERM','EACCES','ENOSYS','ENOTSUP'].includes(err.code)) throw err; }
  return false;
}

test('expiration removes only unchanged marked preview files, not legacy or added user artifacts', async t => {
  const dir = await root(t);
  const now = Date.now();
  const expiredAt = now - previewLeaseTtlMs - 2000;
  const expired = await preview(dir, expiredAt);
  assert.equal(expired.receipt.previewRetention, 'managed-temporary');
  assert.equal(Date.parse(expired.receipt.previewExpiresAt), expiredAt + previewLeaseTtlMs);
  const protectedPreview = await preview(dir, expiredAt, true);
  assert.equal(protectedPreview.receipt.previewExpiresAt, null);
  await writeFile(path.join(protectedPreview.directory, 'saved_00000.png'), png);
  const edited = await preview(dir, expiredAt);
  await writeFile(edited.path, Buffer.from('edited by user'));
  const otherFiles = await preview(dir, expiredAt);
  await writeFile(path.join(otherFiles.directory, 'other-user-file.txt'), 'keep');
  const fresh = await preview(dir, now);
  const oldStyle = path.join(dir, 'ae-toolkit-preview-old123');
  const unmarked = path.join(dir, 'ae-toolkit-preview-v2-' + expiredAt + '-user00');
  for (const d of [oldStyle, unmarked]) { await mkdir(d); await writeFile(path.join(d, 'frame.png'), 'user file'); }

  const result = await collectExpiredPreviewArtifacts(dir, now);
  assert.equal(result.reclaimed, 1);
  await assert.rejects(readFile(expired.path), { code: 'ENOENT' });
  for (const p of [protectedPreview.path, otherFiles.path, fresh.path]) assert.deepEqual(await readFile(p), png);
  assert.equal(await readFile(edited.path, 'utf8'), 'edited by user');
  assert.equal(await readFile(path.join(otherFiles.directory, 'other-user-file.txt'), 'utf8'), 'keep');
  for (const d of [oldStyle, unmarked]) assert.equal(await readFile(path.join(d, 'frame.png'), 'utf8'), 'user file');
});

test('abandoned writing artifacts expire and successful completion cannot be discarded as a failed capture', async t => {
  const dir = await root(t);
  const now = Date.now();
  const partial = await allocatePreviewArtifact(dir, now - previewLeaseTtlMs - 1000);
  await writeFile(partial.path, png.subarray(0, -12));
  const failed = await allocatePreviewArtifact(dir, now);
  await writeFile(failed.path, png.subarray(0, -12));
  await failed.discard();
  await assert.rejects(readFile(failed.path), { code: 'ENOENT' });
  const completed = await preview(dir, now);
  await completed.discard();
  assert.deepEqual(await readFile(completed.path), png);
  const result = await collectExpiredPreviewArtifacts(dir, now);
  assert.equal(result.reclaimed, 1);
  await assert.rejects(readFile(partial.path), { code: 'ENOENT' });
});

test('collector does not follow symlink/junction candidates or unknown marker formats', async t => {
  const dir = await root(t);
  const now = Date.now(), old = now - previewLeaseTtlMs - 1000;
  const userDir = path.join(dir, 'user-data');
  await mkdir(userDir); await writeFile(path.join(userDir, 'frame.png'), 'keep');
  try { await symlink(userDir, path.join(dir, 'ae-toolkit-preview-v2-' + old + '-symlin'), 'junction'); }
  catch (err) { if (!['EPERM','EACCES','ENOSYS'].includes(err.code)) throw err; }
  const unknown = path.join(dir, 'ae-toolkit-preview-v2-' + old + '-unknow');
  await mkdir(unknown);
  await writeFile(path.join(unknown, 'frame.png'), 'also keep');
  await writeFile(path.join(unknown, '.framemate-live-preview.json'), '{"version":999}');
  assert.equal((await collectExpiredPreviewArtifacts(dir, now)).reclaimed, 0);
  assert.equal(await readFile(path.join(userDir, 'frame.png'), 'utf8'), 'keep');
  assert.equal(await readFile(path.join(unknown, 'frame.png'), 'utf8'), 'also keep');
});

test('a linked PNG is never opened as preview evidence, including protected comparisons', async t => {
  const dir = await root(t);
  const external = path.join(dir, 'user-png.png');
  await writeFile(external, png);
  const trial = path.join(dir, 'trial-link');
  if (!await tryFileLink(external, trial)) { t.skip('The current sandbox forbids file links.'); return; }
  await unlink(trial);
  let capturePath;
  await assert.rejects(captureFramePreview(async outputPath => {
    capturePath = outputPath;
    assert.equal(await tryFileLink(external, outputPath), true);
    return { source: 'live' };
  }, 1000, new AbortController().signal, 0, undefined, true), { code: 'FRAME_PREVIEW_UNSAFE_PATH' });
  assert.deepEqual(await readFile(external), png);
  // The failed cleanup conservatively leaves a suspicious path; only the test
  // owns this hardlink and removes it, never the linked user data.
  if (capturePath) {
    await unlink(capturePath).catch(() => undefined);
    await rm(path.dirname(capturePath), { recursive: true, force: true });
  }
  const allocated = await allocatePreviewArtifact(dir);
  assert.equal(await tryFileLink(external, allocated.path), true);
  await assert.rejects(allocated.complete(true), { code: 'FRAME_PREVIEW_UNSAFE_PATH' });
  assert.deepEqual(await readFile(external), png);
});

test('a replaced marker cannot redirect an update into a linked or substituted file', async t => {
  const dir = await root(t);
  const external = path.join(dir, 'user-marker.txt');
  await writeFile(external, 'keep user marker');
  const allocated = await allocatePreviewArtifact(dir);
  const marker = path.join(allocated.directory, '.framemate-live-preview.json');
  await writeFile(allocated.path, png);
  await unlink(marker);
  if (await tryFileLink(external, marker)) await assert.rejects(allocated.complete(false), { code: 'FRAME_PREVIEW_UNSAFE_PATH' });
  else t.diagnostic('File links unavailable under this sandbox; substituted-file check still runs.');
  assert.equal(await readFile(external, 'utf8'), 'keep user marker');
  const second = await allocatePreviewArtifact(dir);
  const other = path.join(second.directory, '.framemate-live-preview.json');
  await writeFile(second.path, png);
  await unlink(other); await writeFile(other, 'substitute');
  await assert.rejects(second.complete(false), { code: 'FRAME_PREVIEW_FILE_CHANGED' });
  assert.equal(await readFile(other, 'utf8'), 'substitute');
});

test('PNG replacement between verified read and lease completion, or during replay, fails closed', async t => {
  const dir = await root(t);
  const allocated = await allocatePreviewArtifact(dir);
  await writeFile(allocated.path, png);
  const capturedRevision = await verifyPreviewFile(allocated.path, allocated.directoryRevision);
  await unlink(allocated.path); await writeFile(allocated.path, Buffer.concat([png, Buffer.from('different')]));
  await assert.rejects(allocated.complete(true, capturedRevision), { code: 'FRAME_PREVIEW_FILE_CHANGED' });
  const captured = await captureFramePreview(async outputPath => {
    await writeFile(outputPath, png);
    return { source: 'live' };
  }, 1000, new AbortController().signal, 0, undefined, true);
  t.after(() => rm(path.dirname(captured.result.path), { recursive: true, force: true }));
  await writeFile(captured.result.path, Buffer.concat([png, Buffer.from('replaced')]));
  await assert.rejects(previewImageFromFile(captured.result.path, captured.identity, captured.result.sha256), { code: 'FRAME_PREVIEW_FILE_CHANGED' });
});

test('pending PNG rechecks tolerate only revision changes of the originally observed inode', async t => {
  const dir = await root(t);
  const allocated = await allocatePreviewArtifact(dir);
  const partial = png.subarray(0, -12);
  await writeFile(allocated.path, partial);
  const observation = {};
  const before = await verifyPreviewFile(allocated.path, allocated.directoryRevision, undefined, observation);
  await appendFile(allocated.path, png.subarray(-12));
  // A normal in-progress same-inode append is retryable, not accepted.
  await assert.rejects(verifyPreviewFile(allocated.path, allocated.directoryRevision, before, observation),
    { code: 'FRAME_PREVIEW_FILE_CHANGING' });
  // A protected/completed read never receives that relaxation.
  await assert.rejects(verifyPreviewFile(allocated.path, allocated.directoryRevision, before),
    { code: 'FRAME_PREVIEW_FILE_CHANGED' });
  const complete = await verifyPreviewFile(allocated.path, allocated.directoryRevision, undefined, observation);
  assert.notEqual(complete, before);
  // A pre-created second file has a distinct inode. Replacing a still-pending
  // path must fail even if bytes and dimensions look identical.
  const replacement = path.join(allocated.directory, 'replacement.png');
  await writeFile(replacement, png);
  await unlink(allocated.path);
  await rename(replacement, allocated.path);
  await assert.rejects(verifyPreviewFile(allocated.path, allocated.directoryRevision, undefined, observation),
    { code: 'FRAME_PREVIEW_FILE_CHANGED' });
});

test('rapid asynchronous final PNG chunks are retried and hashed only after a stable complete read', async t => {
  // Exercise the exact partial-file/open/append race with tiny mock images,
  // without invoking AE or spawning another renderer.
  for (let i = 0; i < 12; i++) {
    let finish, target;
    try {
      const captured = await captureFramePreview(async outputPath => {
        target = outputPath;
        await writeFile(target, png.subarray(0, -12));
        finish = delay(i % 3).then(() => appendFile(target, png.subarray(-12)));
        return { source: 'live' };
      }, 1000, new AbortController().signal);
      assert.equal(captured.result.width, 1);
      assert.equal(captured.result.bytes, png.length);
      assert.deepEqual(Buffer.from(captured.image.data, 'base64'), png);
    } finally {
      await finish?.catch(() => undefined);
      if (target) await rm(path.dirname(target), { recursive: true, force: true });
    }
  }
});

test('sweep is bounded and successive passes safely collect eligible temporary previews', async t => {
  const dir = await root(t);
  const now = Date.now();
  const expiredAt = now - previewLeaseTtlMs - 1000;
  for (let i = 0; i < 66; i++) await preview(dir, expiredAt);
  const first = await collectExpiredPreviewArtifacts(dir, now);
  assert.equal(first.reclaimed, 64);
  assert.equal((await readdir(dir)).length, 2);
  assert.equal((await collectExpiredPreviewArtifacts(dir, now)).reclaimed, 2);
});

test('a shared preview lane limits active captures without serializing other bridge keys', async () => {
  const bridge = {}, other = {}, signal = new AbortController().signal;
  let active = 0, peak = 0;
  const starts = [];
  const task = i => withPreviewSlot(bridge, 1000, signal, async () => {
    active++; peak = Math.max(peak, active); starts.push(i); await delay(10); active--; return i;
  });
  const all = [task(1), task(2), task(3)];
  assert.equal(await withPreviewSlot(other, 1000, signal, async () => 'independent'), 'independent');
  assert.deepEqual(await Promise.all(all), [1,2,3]);
  assert.deepEqual(starts, [1,2,3]);
  assert.equal(peak, 1);
});

test('cancelled/timed-out waiters never dispatch; a later preview can proceed after the slot is released', async () => {
  const bridge = {}, signal = new AbortController().signal;
  let releaseFirst;
  const first = withPreviewSlot(bridge, 1000, signal, () => new Promise(resolve => { releaseFirst = resolve; }));
  await delay(0);
  const abort = new AbortController();
  const cancelled = withPreviewSlot(bridge, 1000, abort.signal, () => assert.fail('cancelled preview dispatched'));
  const timedOut = withPreviewSlot(bridge, 20, signal, () => assert.fail('timed-out preview dispatched'));
  const later = withPreviewSlot(bridge, 1000, signal, async () => 'next');
  abort.abort();
  await assert.rejects(cancelled, { code: 'SESSION_CANCELLED' });
  await assert.rejects(timedOut, { code: 'FRAME_PREVIEW_TIMEOUT' });
  releaseFirst('done');
  assert.equal(await first, 'done');
  assert.equal(await later, 'next');
});

test('shared preview lane bounds queued work rather than accumulating render requests', async () => {
  const bridge = {}, signal = new AbortController().signal;
  let done;
  const first = withPreviewSlot(bridge, 1000, signal, () => new Promise(resolve => { done = resolve; }));
  await delay(0);
  const queues = Array.from({ length: 8 }, () => new AbortController());
  const waiting = queues.map(ctl => withPreviewSlot(bridge, 1000, ctl.signal, () => assert.fail('queued cancelled work was dispatched'))
    .then(() => null, err => err.code));
  await assert.rejects(withPreviewSlot(bridge, 1000, signal, () => assert.fail('overflow work was dispatched')), { code: 'FRAME_PREVIEW_BUSY' });
  for (const ctl of queues) ctl.abort();
  assert.deepEqual(await Promise.all(waiting), Array(8).fill('SESSION_CANCELLED'));
  done();
  await first;
  assert.equal(await withPreviewSlot(bridge, 1000, signal, async () => 'reused'), 'reused');
});

test('PNG arriving after the request deadline is not returned as successful evidence', async () => {
  let target;
  await assert.rejects(captureFramePreview(async outputPath => {
    target = outputPath;
    await delay(80);
    await writeFile(target, png);
    return { source: 'live' };
  }, 40, new AbortController().signal), { code: 'FRAME_PREVIEW_TIMEOUT' });
  assert.ok(target);
  await assert.rejects(readFile(target), { code: 'ENOENT' });
});

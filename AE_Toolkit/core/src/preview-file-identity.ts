import { constants, type BigIntStats } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { dirname } from 'node:path';
import { ToolkitError } from './errors.js';

export type PreviewFileIdentity = { directoryRevision: string; fileRevision: string };
/** Only used while polling an output AE has not finished writing. Once any
 * regular file has been observed, its object identity remains pinned across
 * retries. Never use this for a completed/replayed file or a marker. */
export type PendingPreviewObservation = { objectId?: string };
const noFollow = constants.O_NOFOLLOW ?? 0;

function unsafe() {
  return new ToolkitError('FRAME_PREVIEW_UNSAFE_PATH', 'The preview path is not an unchanged regular file in its canonical owned directory. No frame was accepted.');
}
function changed(stage: string, expected?: string, actual?: string) {
  const fields = ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs'];
  const changedFields = expected !== undefined && actual !== undefined
    ? fields.filter((_name, index) => expected.split(':')[index] !== actual.split(':')[index]) : [];
  return new ToolkitError('FRAME_PREVIEW_FILE_CHANGED', 'The preview file or directory changed while it was being read. No frame was accepted.', { stage, changedFields });
}
function objectId(revision: string) { return revision.split(':').slice(0, 2).join(':'); }
function observe(revision: string, observation?: PendingPreviewObservation) {
  if (!observation) return;
  const id = objectId(revision);
  if (observation.objectId !== undefined && observation.objectId !== id) throw changed('pending-object-identity', observation.objectId, id);
  observation.objectId = id;
}
function assertRevision(expected: string, actual: string, stage: string, observation?: PendingPreviewObservation) {
  observe(actual, observation);
  if (actual === expected) return;
  if (observation && objectId(expected) === objectId(actual) && objectId(actual) === observation.objectId) {
    // The same inode can legitimately grow/flush while AE writes a PNG.
    // No bytes are accepted from this read; the caller waits under its
    // original deadline and checks the SAME inode again from scratch.
    throw new ToolkitError('FRAME_PREVIEW_FILE_CHANGING', 'AE is still writing the same preview file.', { stage });
  }
  throw changed(stage, expected, actual);
}
function regularRevision(stats: BigIntStats) {
  if (!stats.isFile() || stats.isSymbolicLink() || stats.nlink !== 1n) throw unsafe();
  return [stats.dev, stats.ino, stats.size, stats.mtimeNs, stats.ctimeNs].join(':');
}

export async function verifyPreviewDirectory(directory: string, expected?: string) {
  const stats = await lstat(directory, { bigint: true });
  if (!stats.isDirectory() || stats.isSymbolicLink() || await realpath(directory) !== directory) throw unsafe();
  const revision = [stats.dev, stats.ino].join(':');
  if (expected !== undefined && revision !== expected) throw changed('directory-identity', expected, revision);
  return revision;
}

export async function verifyPreviewFile(path: string, directoryRevision: string, expected?: string, observation?: PendingPreviewObservation) {
  const directory = dirname(path);
  await verifyPreviewDirectory(directory, directoryRevision);
  const revision = regularRevision(await lstat(path, { bigint: true }));
  if (await realpath(path) !== path) throw unsafe();
  observe(revision, observation);
  if (expected !== undefined) assertRevision(expected, revision, 'pathname-revision', observation);
  return revision;
}

/** Verify pathname before open, descriptor identity before any reading or
 * writing, and both again after I/O. O_NOFOLLOW is used when available; the
 * descriptor checks are also required on Windows where it may be absent.
 * Single-link regular files only, excluding hardlinks as well as symlinks. */
export async function openVerifiedPreviewFile(path: string, directoryRevision: string, expected?: string, writable = false,
  observation?: PendingPreviewObservation) {
  const before = await verifyPreviewFile(path, directoryRevision, expected, observation);
  const file = await open(path, (writable ? constants.O_RDWR : constants.O_RDONLY) | noFollow).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ELOOP') throw unsafe();
    throw error;
  });
  try {
    const stats = await file.stat({ bigint: true });
    assertRevision(before, regularRevision(stats), 'open-fstat', observation);
    await verifyPreviewFile(path, directoryRevision, before, observation);
    return {
      file, size: Number(stats.size), revision: before,
      async verifyUnchanged() {
        const after = regularRevision(await file.stat({ bigint: true }));
        assertRevision(before, after, 'after-read-fstat', observation);
        await verifyPreviewFile(path, directoryRevision, before, observation);
      },
      async verifyAfterOwnedWrite() {
        const after = regularRevision(await file.stat({ bigint: true }));
        // The file content/mtime may change through our own checked fd, but
        // the object identity itself cannot change.
        if (objectId(after) !== objectId(before)) throw changed('after-owned-write-identity', before, after);
        await verifyPreviewFile(path, directoryRevision, after);
        return after;
      },
    };
  } catch (error) { await file.close(); throw error; }
}

/** Exclusive marker creation never follows an existing file or a link. */
export async function createOwnedPreviewMarker(path: string, directoryRevision: string, data: string) {
  await verifyPreviewDirectory(dirname(path), directoryRevision);
  const file = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | noFollow, 0o600);
  try {
    const before = regularRevision(await file.stat({ bigint: true }));
    await verifyPreviewFile(path, directoryRevision, before);
    await file.writeFile(data, 'utf8');
    const after = regularRevision(await file.stat({ bigint: true }));
    await verifyPreviewFile(path, directoryRevision, after);
    return after;
  } finally { await file.close(); }
}

/** Never truncate the path itself: modify only the verified original file
 * descriptor. A swapped marker fails before it can redirect a write. */
export async function updateOwnedPreviewMarker(path: string, directoryRevision: string, markerRevision: string, data: string) {
  const owned = await openVerifiedPreviewFile(path, directoryRevision, markerRevision, true);
  try {
    await owned.verifyUnchanged();
    await owned.file.truncate(0);
    await owned.file.writeFile(data, 'utf8');
    return await owned.verifyAfterOwnedWrite();
  } finally { await owned.file.close(); }
}

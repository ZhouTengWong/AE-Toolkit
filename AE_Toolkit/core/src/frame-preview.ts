import { stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { normalizeError, ToolkitError } from './errors.js';
import { allocatePreviewArtifact } from './preview-lifecycle.js';
import { openVerifiedPreviewFile, verifyPreviewFile, type PreviewFileIdentity, type PendingPreviewObservation } from './preview-file-identity.js';
import { withPreviewSlot } from './preview-scheduler.js';
import type { JsonValue } from './types.js';

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const pngEnd = Buffer.from([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]);
const maxInlineBytes = 4 * 1024 * 1024;
export const maxPreviewFrames = 16;

type PreviewComposition = {
  id: number; width: number; height: number; duration: number; frameRate: number;
  displayStartTime: number; displayStartFrame: number;
};
export type PreviewExpectation = {
  comp: PreviewComposition; frame: number | null; time: number | null; requireFullResolution: boolean;
};

/** Read the composition's timebase under the same project guard as capture.
 * Never infer a frame's seconds from the playhead or from a hardcoded FPS. */
export function readPreviewComposition(info: JsonValue, compId: number): PreviewComposition {
  if (!object(info) || info.id !== compId ||
      ![info.width, info.height, info.duration, info.frameRate].every(v => typeof v === 'number' && Number.isFinite(v) && v > 0)) {
    throw new ToolkitError('FRAME_PREVIEW_TIMEBASE_UNAVAILABLE', 'Cannot resolve the selected composition dimensions and FPS; no frame was captured.', { compId });
  }
  const frameRate = info.frameRate as number;
  const displayStartTime = typeof info.displayStartTime === 'number' && Number.isFinite(info.displayStartTime) ? info.displayStartTime : 0;
  const displayStartFrame = typeof info.displayStartFrame === 'number' && Number.isSafeInteger(info.displayStartFrame)
    ? info.displayStartFrame : Math.round(displayStartTime * frameRate);
  return { id: compId, width: info.width as number, height: info.height as number,
    duration: info.duration as number, frameRate, displayStartTime, displayStartFrame };
}

export function previewExpectation(comp: PreviewComposition, frame: number | null, time: number | null,
  requireFullResolution: boolean): PreviewExpectation {
  const captureTime = frame === null ? time : frame / comp.frameRate;
  if (captureTime !== null && (captureTime < 0 || !Number.isFinite(captureTime) || captureTime >= comp.duration)) {
    throw new ToolkitError('FRAME_OUT_OF_RANGE', 'Frame must be within the composition duration.',
      { frame, time: captureTime, duration: comp.duration });
  }
  return { comp, frame, time: captureTime, requireFullResolution };
}

function validatePreviewReceipt(receipt: Record<string, JsonValue>, expected: PreviewExpectation) {
  const { comp, frame, time } = expected;
  const capturedTime = receipt.time;
  const tolerance = Math.max(1e-9, 1 / comp.frameRate * 1e-5);
  if (receipt.compId !== comp.id || typeof capturedTime !== 'number' || !Number.isFinite(capturedTime) ||
      capturedTime < 0 || capturedTime >= comp.duration ||
      (time !== null && Math.abs(capturedTime - time) > tolerance) ||
      (receipt.frame !== null && receipt.frame !== undefined && frame !== null && receipt.frame !== frame)) {
    throw new ToolkitError('FRAME_PREVIEW_TIME_MISMATCH', 'AE did not acknowledge the requested composition/time. The PNG is not accepted as evidence.',
      { requestedCompId: comp.id, requestedFrame: frame, requestedTime: time,
        hostCompId: receipt.compId ?? null, hostFrame: receipt.frame ?? null, hostTime: capturedTime ?? null });
  }
  if ((receipt.frameRate !== undefined && receipt.frameRate !== comp.frameRate) ||
      (receipt.compWidth !== undefined && receipt.compWidth !== comp.width) ||
      (receipt.compHeight !== undefined && receipt.compHeight !== comp.height) ||
      (receipt.compDuration !== undefined && receipt.compDuration !== comp.duration) ||
      (receipt.displayStartTime !== undefined && receipt.displayStartTime !== comp.displayStartTime) ||
      (receipt.displayStartFrame !== undefined && receipt.displayStartFrame !== comp.displayStartFrame)) {
    throw new ToolkitError('FRAME_PREVIEW_COMPOSITION_CHANGED', 'Composition timing or dimensions changed during capture. Re-read comp.get and retry.', { compId: comp.id });
  }
  // For subframe time requests there is no exact frame index. Do not invent one.
  const nearest = Math.round(capturedTime * comp.frameRate);
  const frameIndex = Math.abs(nearest / comp.frameRate - capturedTime) <= tolerance ? nearest : null;
  return { ...receipt, frame, time: capturedTime, hostTime: capturedTime, requestedFrame: frame, requestedTime: time,
    frameIndex, frameRate: comp.frameRate, frameDuration: 1 / comp.frameRate,
    displayStartTime: comp.displayStartTime, displayStartFrame: comp.displayStartFrame,
    displayFrame: frameIndex === null ? null : comp.displayStartFrame + frameIndex,
    compWidth: comp.width, compHeight: comp.height,
    // AE supplies no independent pixel timestamp. This verifies the host's
    // acknowledged saveFrameToPng time against the request, not image semantics.
    timeEvidence: 'host-acknowledged-render-time', timeVerified: time !== null };
}

async function readCompletePng(path: string, inlineBytes: number, directoryRevision: string, expectedFileRevision?: string,
  observation?: PendingPreviewObservation) {
  const changing = (e: unknown) => !!observation && e instanceof ToolkitError && e.code === 'FRAME_PREVIEW_FILE_CHANGING';
  const opened = await openVerifiedPreviewFile(path, directoryRevision, expectedFileRevision, false, observation).catch((error: NodeJS.ErrnoException) => {
    if (['ENOENT', 'EBUSY', 'EPERM'].includes(error.code ?? '')) return undefined;
    if (changing(error)) return undefined;
    throw error;
  });
  if (!opened) return;
  const { file, size } = opened;
  try {
    const header = Buffer.alloc(24);
    if (size < header.length + pngEnd.length) return;
    if ((await file.read(header, 0, header.length, 0)).bytesRead !== header.length ||
        !header.subarray(0, 8).equals(pngSignature) || header.toString('ascii', 12, 16) !== 'IHDR') return;
    const tail = Buffer.alloc(pngEnd.length);
    await file.read(tail, 0, tail.length, size - tail.length);
    if (!tail.equals(pngEnd)) return; // The host may return before AE writes the last chunk.
    const width = header.readUInt32BE(16);
    const height = header.readUInt32BE(20);
    if (!width || !height) return;
    const bytes = size <= inlineBytes ? await file.readFile() : undefined;
    if (bytes && (bytes.length !== size || !bytes.subarray(-pngEnd.length).equals(pngEnd))) return;
    const hash = createHash('sha256');
    if (bytes) hash.update(bytes);
    else {
      // Hash path-only PNGs too, without retaining an entire 4K picture in RAM.
      const chunk = Buffer.allocUnsafe(Math.min(256 * 1024, size));
      let pos = 0;
      while (pos < size) {
        const { bytesRead } = await file.read(chunk, 0, Math.min(size - pos, chunk.length), pos);
        if (!bytesRead) return;
        hash.update(chunk.subarray(0, bytesRead));
        pos += bytesRead;
      }
    }
    await opened.verifyUnchanged();
    return { size, width, height, bytes, sha256: hash.digest('hex'), revision: opened.revision };
  } catch (e) {
    if (changing(e)) return undefined;
    throw e;
  } finally {
    await file.close();
  }
}

async function captureFramePreviewOnce(
  request: (outputPath: string, remainingMs: number) => Promise<JsonValue>,
  timeoutMs: number,
  signal: AbortSignal,
  inlineBytes = maxInlineBytes,
  expectation?: PreviewExpectation,
  protectForSavedComparison = false,
) {
  const deadline = Date.now() + timeoutMs;
  const artifact = await allocatePreviewArtifact();
  const path = artifact.path;
  const observation: PendingPreviewObservation = {};
  let keep = false;
  try {
    if (signal.aborted) throw new ToolkitError('SESSION_CANCELLED', 'The preview request was cancelled.');
    const requestTime = deadline - Date.now();
    if (requestTime <= 0) throw new ToolkitError('FRAME_PREVIEW_TIMEOUT', 'The preview request ran out of time before capture.');
    const frame = await request(path, requestTime);
    if (!frame || typeof frame !== 'object' || Array.isArray(frame) || frame.source !== 'live') {
      throw new ToolkitError('FRAME_PREVIEW_FAILED', 'The live AE host did not return frame metadata.');
    }
    for (;;) {
      if (signal.aborted) throw new ToolkitError('SESSION_CANCELLED', 'The preview request was cancelled.');
      if (Date.now() >= deadline) throw new ToolkitError('FRAME_PREVIEW_TIMEOUT', 'AE did not finish writing the preview PNG within the request deadline.');
      const png = await readCompletePng(path, inlineBytes, artifact.directoryRevision, undefined, observation);
      if (png) {
        if (signal.aborted) throw new ToolkitError('SESSION_CANCELLED', 'The preview request was cancelled.');
        if (Date.now() >= deadline) throw new ToolkitError('FRAME_PREVIEW_TIMEOUT', 'The preview PNG completed after the request deadline.');
        const metadata = expectation ? validatePreviewReceipt(frame, expectation) : frame;
        const comp = expectation?.comp;
        const fullResolution = comp ? png.width === comp.width && png.height === comp.height : null;
        if (expectation?.requireFullResolution && !fullResolution) {
          throw new ToolkitError('FRAME_PREVIEW_RESOLUTION_MISMATCH', 'AE returned a non-native-size preview. The composition and viewer settings were not modified.',
            { expectedWidth: comp!.width, expectedHeight: comp!.height, actualWidth: png.width, actualHeight: png.height });
        }
        const image = png.bytes && { type: 'image' as const, mimeType: 'image/png', data: png.bytes.toString('base64') };
        // If the same inode's last write/metadata flush raced completion,
        // discard the bytes and hash it again. A replacement inode is never
        // accepted; after lease commit all revision checks are strict.
        const retention = await artifact.complete(protectForSavedComparison, png.revision, observation).catch((error: unknown) => {
          if (error instanceof ToolkitError && error.code === 'FRAME_PREVIEW_FILE_CHANGING') return undefined;
          throw error;
        });
        if (retention) {
          keep = true;
          return { result: { ...metadata, path, width: png.width, height: png.height, bytes: png.size, sha256: png.sha256,
            inline: !!image, fullResolution, ...retention, ...(comp ? { resolutionScale: [png.width / comp.width, png.height / comp.height] } : {}) }, image,
            identity: { directoryRevision: artifact.directoryRevision, fileRevision: png.revision } };
        }
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new ToolkitError('FRAME_PREVIEW_TIMEOUT', 'AE did not finish writing the preview PNG. Check Scripting & Expressions file access, or allow more time for a slow frame.');
      }
      await delay(Math.min(100, remaining), undefined, { signal }).catch(error => {
        if (!signal.aborted) throw error;
        throw new ToolkitError('SESSION_CANCELLED', 'The preview request was cancelled.');
      });
    }
  } finally {
    if (!keep) await artifact.discard();
  }
}

export function captureFramePreview(
  request: (outputPath: string, remainingMs: number) => Promise<JsonValue>,
  timeoutMs: number,
  signal: AbortSignal,
  inlineBytes = maxInlineBytes,
  expectation?: PreviewExpectation,
  protectForSavedComparison = false,
  schedulerKey?: object,
) {
  const run = (remaining: number) => captureFramePreviewOnce(request, remaining, signal, inlineBytes, expectation, protectForSavedComparison);
  return schedulerKey ? withPreviewSlot(schedulerKey, timeoutMs, signal, run) : run(timeoutMs);
}

type Preview = Awaited<ReturnType<typeof captureFramePreview>>;

function object(value: unknown): value is Record<string, JsonValue> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function diskRevision(path: string) {
  const file = await stat(path, { bigint: true }).catch(() => undefined);
  return file?.isFile() && file.size > 0n
    ? [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs].join(':') : undefined;
}

export async function savedPreviewBaseline(info: JsonValue) {
  if (!object(info) || info.dirty !== false || typeof info.file !== 'string' || !isAbsolute(info.file)) return;
  return { path: info.file, revision: await diskRevision(info.file) };
}

export async function verifyPreviewArtifact(path: string, identity: PreviewFileIdentity | undefined) {
  if (!identity) throw new ToolkitError('FRAME_PREVIEW_FILE_CHANGED', 'The preview receipt lacks a verifiable original file identity; capture it again.');
  try { await verifyPreviewFile(path, identity.directoryRevision, identity.fileRevision); }
  catch (error) {
    if (error instanceof ToolkitError) throw error;
    throw new ToolkitError('FRAME_PREVIEW_FILE_CHANGED', 'The previously captured preview is no longer verifiable. Capture it again.');
  }
}

export async function previewImageFromFile(path: string, identity: PreviewFileIdentity, expectedSha256: string) {
  await verifyPreviewArtifact(path, identity);
  const png = await readCompletePng(path, maxInlineBytes, identity.directoryRevision, identity.fileRevision);
  if (!png || png.sha256 !== expectedSha256) throw new ToolkitError('FRAME_PREVIEW_FILE_CHANGED', 'The previously captured preview is no longer verifiable. Capture it again.');
  return png.bytes && { type: 'image' as const, mimeType: 'image/png', data: png.bytes.toString('base64') };
}

export async function startSavedPreviewComparison(
  preview: Preview['result'],
  baseline: Awaited<ReturnType<typeof savedPreviewBaseline>>,
  options: { outputModuleTemplate: string; renderSettingsTemplate?: string },
  start: (args: Record<string, JsonValue>) => Promise<JsonValue>,
  previewIdentity: PreviewFileIdentity,
) {
  const live: Record<string, JsonValue> = preview;
  const source = live.savedPreviewSource;
  if (object(source) && typeof source.reason === 'string' && typeof source.message === 'string') {
    throw new ToolkitError(source.reason, source.message, { executed: false });
  }
  if (!object(source) || !baseline || source.path !== baseline.path ||
      typeof live.compName !== 'string' || typeof live.frame !== 'number') {
    throw new ToolkitError('FRAME_COMPARE_PROJECT_CHANGED', 'The live frame and saved-project baseline could not be matched.', { executed: false });
  }
  if (!baseline.revision) throw new ToolkitError('PROJECT_FILE_NOT_FOUND', 'The saved project file could not be read.', { executed: false });
  if (await diskRevision(baseline.path) !== baseline.revision) {
    throw new ToolkitError('FRAME_COMPARE_PROJECT_CHANGED', 'The saved file changed during live capture. Retry on a stable saved project.', { executed: false });
  }
  await verifyPreviewArtifact(preview.path, previewIdentity);
  const outputDirectory = dirname(preview.path);
  const outputPath = join(outputDirectory, 'saved_[#####].png');
  const job = await start({
    projectPath: baseline.path, compName: live.compName, frame: live.frame, outputPath,
    outputModuleTemplate: options.outputModuleTemplate,
    ...(options.renderSettingsTemplate !== undefined ? { renderSettingsTemplate: options.renderSettingsTemplate } : {}),
  });
  if (!object(job) || typeof job.jobId !== 'string') {
    throw new ToolkitError('FRAME_COMPARE_NO_JOB', 'The disk renderer did not return a job id.');
  }
  return {
    source: 'saved-project', status: 'started', frame: live.frame, compName: live.compName,
    renderer: typeof source.renderer === 'string' ? source.renderer : null, outputDirectory, outputPath, jobId: job.jobId,
    savedBaselineVerification: 'checked-before-render-start-only', postRenderBaselineVerified: false,
    nextAction: 'Keep the saved project unchanged during render; poll render.status with jobId and inspect completed PNG. The saved baseline is not rechecked after rendering.',
    visualVerdict: null,
  };
}

/** Frames run one at a time against the same project binding. Keep completed
 * files and their receipts even if a later frame fails or the project changes. */
export async function capturePreviewSequence(
  frames: number[],
  request: (frame: number, outputPath: string, timeoutMs: number) => Promise<JsonValue>,
  timeoutMs: number,
  signal: AbortSignal,
  inline: boolean,
  expectation?: (frame: number) => PreviewExpectation,
  schedulerKey?: object,
) {
  const deadline = Date.now() + timeoutMs;
  let inlineBytes = inline ? maxInlineBytes : 0;
  const previews: Preview['result'][] = [];
  const images: NonNullable<Preview['image']>[] = [];
  for (let index = 0; index < frames.length; index++) {
    const frame = frames[index]!;
    try {
      if (signal.aborted) throw new ToolkitError('SESSION_CANCELLED', 'The preview request was cancelled.');
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new ToolkitError('FRAME_PREVIEW_TIMEOUT', 'The preview sequence ran out of time.');
      const preview = await captureFramePreview((path, captureRemaining) => request(frame, path, captureRemaining),
        remaining, signal, inlineBytes, expectation?.(frame), false, schedulerKey);
      previews.push(preview.result);
      if (preview.image) {
        images.push(preview.image);
        inlineBytes -= preview.result.bytes;
      }
    } catch (error) {
      return { previews, images, failedFrame: frame, remainingFrames: frames.slice(index + 1), error: normalizeError(error) };
    }
  }
  return { previews, images, failedFrame: null, remainingFrames: [] };
}

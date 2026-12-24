import { mkdtemp, open, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { normalizeError, ToolkitError } from './errors.js';
import type { JsonValue } from './types.js';

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const pngEnd = Buffer.from([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]);
const maxInlineBytes = 4 * 1024 * 1024;
export const maxPreviewFrames = 16;

async function readCompletePng(path: string, inlineBytes: number) {
  const file = await open(path, 'r').catch((error: NodeJS.ErrnoException) => {
    if (['ENOENT', 'EBUSY', 'EPERM'].includes(error.code ?? '')) return undefined;
    throw error;
  });
  if (!file) return;
  try {
    const stats = await file.stat();
    const { size } = stats;
    const header = Buffer.alloc(24);
    if (!stats.isFile() || size < header.length + pngEnd.length) return;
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
    return { size, width, height, bytes };
  } finally {
    await file.close();
  }
}

export async function captureFramePreview(
  request: (outputPath: string) => Promise<JsonValue>,
  timeoutMs: number,
  signal: AbortSignal,
  inlineBytes = maxInlineBytes,
) {
  const deadline = Date.now() + timeoutMs;
  const directory = await mkdtemp(join(tmpdir(), 'ae-toolkit-preview-'));
  const path = join(directory, 'frame.png');
  let keep = false;
  try {
    const frame = await request(path);
    if (!frame || typeof frame !== 'object' || Array.isArray(frame) || frame.source !== 'live') {
      throw new ToolkitError('FRAME_PREVIEW_FAILED', 'The live AE host did not return frame metadata.');
    }
    for (;;) {
      if (signal.aborted) throw new ToolkitError('SESSION_CANCELLED', 'The preview request was cancelled.');
      const png = await readCompletePng(path, inlineBytes);
      if (png) {
        const image = png.bytes && { type: 'image' as const, mimeType: 'image/png', data: png.bytes.toString('base64') };
        keep = true;
        return { result: { ...frame, path, width: png.width, height: png.height, bytes: png.size, inline: !!image }, image };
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
    if (!keep) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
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

export async function previewImageFromFile(path: string) {
  const png = await readCompletePng(path, maxInlineBytes);
  return png?.bytes && { type: 'image' as const, mimeType: 'image/png', data: png.bytes.toString('base64') };
}

export async function startSavedPreviewComparison(
  preview: Preview['result'],
  baseline: Awaited<ReturnType<typeof savedPreviewBaseline>>,
  options: { outputModuleTemplate: string; renderSettingsTemplate?: string },
  start: (args: Record<string, JsonValue>) => Promise<JsonValue>,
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
    nextAction: 'Poll render.status with jobId, then inspect the completed PNG in outputDirectory alongside the live PNG.',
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
      const preview = await captureFramePreview(path => request(frame, path, remaining), remaining, signal, inlineBytes);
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

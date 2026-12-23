import { mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { ToolkitError } from './errors.js';
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const pngEnd = Buffer.from([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]);
const maxInlineBytes = 4 * 1024 * 1024;
async function readCompletePng(path) {
    const file = await open(path, 'r').catch((error) => {
        if (['ENOENT', 'EBUSY', 'EPERM'].includes(error.code ?? ''))
            return undefined;
        throw error;
    });
    if (!file)
        return;
    try {
        const stats = await file.stat();
        const { size } = stats;
        const header = Buffer.alloc(24);
        if (!stats.isFile() || size < header.length + pngEnd.length)
            return;
        if ((await file.read(header, 0, header.length, 0)).bytesRead !== header.length ||
            !header.subarray(0, 8).equals(pngSignature) || header.toString('ascii', 12, 16) !== 'IHDR')
            return;
        const tail = Buffer.alloc(pngEnd.length);
        await file.read(tail, 0, tail.length, size - tail.length);
        if (!tail.equals(pngEnd))
            return; // The host may return before AE writes the last chunk.
        const width = header.readUInt32BE(16);
        const height = header.readUInt32BE(20);
        if (!width || !height)
            return;
        const bytes = size <= maxInlineBytes ? await file.readFile() : undefined;
        if (bytes && (bytes.length !== size || !bytes.subarray(-pngEnd.length).equals(pngEnd)))
            return;
        return { size, width, height, bytes };
    }
    finally {
        await file.close();
    }
}
export async function captureFramePreview(request, timeoutMs, signal) {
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
            if (signal.aborted)
                throw new ToolkitError('SESSION_CANCELLED', 'The preview request was cancelled.');
            const png = await readCompletePng(path);
            if (png) {
                const image = png.bytes && { type: 'image', mimeType: 'image/png', data: png.bytes.toString('base64') };
                keep = true;
                return { result: { ...frame, path, width: png.width, height: png.height, bytes: png.size, inline: !!image }, image };
            }
            const remaining = deadline - Date.now();
            if (remaining <= 0) {
                throw new ToolkitError('FRAME_PREVIEW_TIMEOUT', 'AE did not finish writing the preview PNG. Check Scripting & Expressions file access, or allow more time for a slow frame.');
            }
            await delay(Math.min(100, remaining), undefined, { signal }).catch(error => {
                if (!signal.aborted)
                    throw error;
                throw new ToolkitError('SESSION_CANCELLED', 'The preview request was cancelled.');
            });
        }
    }
    finally {
        if (!keep)
            await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
}
//# sourceMappingURL=frame-preview.js.map
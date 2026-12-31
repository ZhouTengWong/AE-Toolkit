import { mkdtemp, readdir, realpath, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { createOwnedPreviewMarker, openVerifiedPreviewFile, updateOwnedPreviewMarker, verifyPreviewDirectory, verifyPreviewFile } from './preview-file-identity.js';
// Only directories created by this version have the v2 prefix AND an owned
// manifest. Older FrameMate directories (or similarly named user files) are
// deliberately not reclaimed by an automatic background operation.
export const previewLeaseTtlMs = 24 * 60 * 60 * 1000;
const prefix = 'ae-toolkit-preview-v2-';
const markerName = '.framemate-live-preview.json';
const pngName = 'frame.png';
const maxSweepDeletes = 64;
const maxSweepInspections = 256;
const sweepIntervalMs = 10 * 60 * 1000;
function createdFromName(name) {
    const m = /^ae-toolkit-preview-v2-(\d{13})-[a-zA-Z0-9]{6}$/.exec(name);
    return m ? Number(m[1]) : null;
}
async function readLease(directory, expectedDirectory, expectedMarker) {
    const nameTime = createdFromName(basename(directory));
    if (nameTime === null)
        return;
    const directoryRevision = await verifyPreviewDirectory(directory, expectedDirectory);
    const marker = join(directory, markerName);
    const owned = await openVerifiedPreviewFile(marker, directoryRevision, expectedMarker);
    let lease;
    try {
        if (owned.size > 4096)
            return;
        lease = JSON.parse(await owned.file.readFile('utf8'));
        await owned.verifyUnchanged();
    }
    finally {
        await owned.file.close();
    }
    if (!lease || lease.version !== 1 || lease.owner !== 'framemate-live-preview' || lease.createdAt !== nameTime ||
        !['writing', 'complete', 'protected'].includes(lease.state) ||
        (lease.state === 'protected' ? lease.expiresAt !== null : lease.expiresAt !== lease.createdAt + previewLeaseTtlMs) ||
        (lease.state !== 'writing' && typeof lease.pngRevision !== 'string'))
        return;
    return { lease, directoryRevision, markerRevision: owned.revision };
}
/** Delete only individually known files and an empty directory. Never follow
 * symlinks, remove a non-tool artifact, delete a saved-render directory, or
 * recursively delete a tree. If a caller copied other files into the temp
 * folder or modified its successful PNG, leave the entire directory alone. */
async function reclaim(directory, now, failedCapture = false, expectedDirectory, expectedMarker) {
    try {
        const record = await readLease(directory, expectedDirectory, expectedMarker);
        if (!record)
            return false;
        const { lease, directoryRevision, markerRevision } = record;
        if (!lease || lease.state === 'protected')
            return false;
        if (failedCapture ? lease.state !== 'writing' : !(lease.expiresAt !== null && lease.expiresAt <= now))
            return false;
        const entries = await readdir(directory, { withFileTypes: true });
        if (entries.some(e => (e.name !== markerName && e.name !== pngName) || !e.isFile() || e.isSymbolicLink()))
            return false;
        const png = join(directory, pngName);
        const marker = join(directory, markerName);
        if (entries.some(e => e.name === pngName)) {
            await verifyPreviewFile(marker, directoryRevision, markerRevision);
            await verifyPreviewFile(png, directoryRevision, lease.state === 'complete' ? lease.pngRevision : undefined);
            await unlink(png);
        }
        // The marker remains until known artifacts have been removed, so a failed
        // or locked PNG can be retried in a later low-frequency sweep.
        await verifyPreviewFile(marker, directoryRevision, markerRevision);
        await unlink(marker);
        await verifyPreviewDirectory(directory, directoryRevision);
        try {
            await rmdir(directory);
        }
        catch {
            // A late AE write or user file may have arrived. Do NOT remove it here.
            // Restore the marker only if the pathname still refers to our directory.
            await createOwnedPreviewMarker(marker, directoryRevision, JSON.stringify(lease)).catch(() => undefined);
            return false;
        }
        return true;
    }
    catch {
        return false;
    }
}
const sweepCursor = new Map();
/** Bounded lazy sweep. The creation time in the v2 name lets us ignore young
 * directories without opening manifests. Legacy unmarked paths are untouched. */
export async function collectExpiredPreviewArtifacts(root, now) {
    const canonicalRoot = await realpath(root);
    const candidates = (await readdir(canonicalRoot, { withFileTypes: true }))
        .filter(e => e.isDirectory() && !e.isSymbolicLink())
        .map(e => ({ name: e.name, createdAt: createdFromName(e.name) }))
        .filter(e => e.createdAt !== null && e.createdAt + previewLeaseTtlMs <= now)
        .sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    let inspected = 0, reclaimed = 0;
    const previous = sweepCursor.get(canonicalRoot);
    let start = previous === undefined ? 0 : candidates.findIndex(c => c.name > previous);
    if (start < 0)
        start = 0;
    for (let offset = 0; offset < candidates.length; offset++) {
        if (inspected >= maxSweepInspections || reclaimed >= maxSweepDeletes)
            break;
        const candidate = candidates[(start + offset) % candidates.length];
        inspected++;
        sweepCursor.set(canonicalRoot, candidate.name);
        if (await reclaim(join(canonicalRoot, candidate.name), now))
            reclaimed++;
    }
    // Protected, modified or locked old directories cannot starve newer ones
    // on each bounded pass. Once we've inspected all entries, start from oldest.
    if (inspected === candidates.length)
        sweepCursor.delete(canonicalRoot);
    return { inspected, reclaimed };
}
let lastSweep = 0;
let sweeping = false;
function maybeSweep(root, now) {
    if (sweeping || now - lastSweep < sweepIntervalMs)
        return;
    lastSweep = now;
    sweeping = true;
    // Do not make an artist or an AE operation wait for disk housekeeping.
    void collectExpiredPreviewArtifacts(root, now).catch(() => undefined).finally(() => { sweeping = false; });
}
export async function allocatePreviewArtifact(root = tmpdir(), now = Date.now(), runBackgroundSweep = root === tmpdir()) {
    const canonicalRoot = await realpath(root);
    if (runBackgroundSweep)
        maybeSweep(canonicalRoot, now);
    const directory = await mkdtemp(join(canonicalRoot, prefix + now + '-'));
    const directoryRevision = await verifyPreviewDirectory(directory);
    const path = join(directory, pngName);
    const marker = join(directory, markerName);
    const lease = { version: 1, owner: 'framemate-live-preview', createdAt: now,
        state: 'writing', expiresAt: now + previewLeaseTtlMs };
    let markerRevision;
    try {
        markerRevision = await createOwnedPreviewMarker(marker, directoryRevision, JSON.stringify(lease));
    }
    catch (error) {
        await verifyPreviewDirectory(directory, directoryRevision).then(() => rmdir(directory)).catch(() => undefined);
        throw error;
    }
    return {
        directory, path, directoryRevision,
        async complete(protectForSavedComparison, checkedPngRevision, observation) {
            // Only the pre-commit PNG revision check can report a same-inode write
            // in progress. Marker updates and post-commit verification stay strict.
            lease.pngRevision = await verifyPreviewFile(path, directoryRevision, checkedPngRevision, observation);
            if (protectForSavedComparison) {
                lease.state = 'protected';
                lease.expiresAt = null;
            }
            else
                lease.state = 'complete';
            markerRevision = await updateOwnedPreviewMarker(marker, directoryRevision, markerRevision, JSON.stringify(lease));
            await verifyPreviewFile(path, directoryRevision, lease.pngRevision);
            return { previewExpiresAt: lease.expiresAt === null ? null : new Date(lease.expiresAt).toISOString(),
                previewRetention: protectForSavedComparison ? 'protected-saved-comparison' : 'managed-temporary' };
        },
        async discard() { await reclaim(directory, Date.now(), true, directoryRevision, markerRevision); },
    };
}
//# sourceMappingURL=preview-lifecycle.js.map
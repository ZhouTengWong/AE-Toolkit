// Cross-process mutex for the headless session .aep (ORIGINAL code).
//
// The in-process promise chain in HeadlessExecutor serializes calls within ONE
// MCP server, but two server processes would each spawn an AE instance and write
// the same session.aep. This uses an atomic exclusive-create lock file ('wx')
// with a stale-lock recovery rule, so a crashed server cannot wedge all future
// headless calls forever.
import { closeSync, mkdirSync, openSync, readFileSync, statSync, unlinkSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { BridgeError } from './types.js';

export interface LockOptions {
  /** Lock older than this is considered stale, regardless of pid liveness. */
  staleMs?: number;
  /** Max time to wait for another holder. */
  timeoutMs?: number;
  pollMs?: number;
  now?: () => number;
  pidAlive?: (pid: number) => boolean;
  sleep?: (ms: number) => Promise<void>;
}

export interface LockHandle {
  path: string;
  token: string;
  release(): void;
}

interface LockRecord { pid: number; startedAt: number; token: string; purpose: string }

function defaultPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return pid === process.pid;
  try { process.kill(pid, 0); return true; }
  catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Decide whether an existing lock file can be safely removed. Exported for tests. */
export function isStaleLock(lockPath: string, opts: LockOptions = {}): { stale: boolean; reason: string } {
  const now = opts.now ?? Date.now;
  const staleMs = opts.staleMs ?? 180_000;
  const pidAlive = opts.pidAlive ?? defaultPidAlive;
  let stat;
  try { stat = statSync(lockPath); } catch { return { stale: true, reason: 'lock file vanished' }; }
  let rec: Partial<LockRecord> | null = null;
  try { rec = JSON.parse(readFileSync(lockPath, 'utf8')) as Partial<LockRecord>; }
  catch { rec = null; }
  const age = now() - (rec && typeof rec.startedAt === 'number' ? rec.startedAt : stat.mtimeMs);
  if (age > staleMs) return { stale: true, reason: `lock age ${Math.round(age)}ms exceeds staleMs=${staleMs}` };
  // RACE GUARD: openSync('wx') creates the file BEFORE its record is written.
  // A concurrent waiter can observe an empty/partial file. Treating that as
  // "dead owner" would delete a live lock and let both processes into AE.
  // Without a valid pid we must WAIT, and only age out after staleMs.
  if (!rec || !Number.isInteger(rec.pid) || Number(rec.pid) <= 0) {
    return { stale: false, reason: 'lock file has no owner pid yet (being written); wait' };
  }
  if (!pidAlive(Number(rec.pid))) return { stale: true, reason: `owner pid ${rec.pid} is not alive` };
  return { stale: false, reason: `held by live pid ${rec.pid}, age ${Math.round(age)}ms` };
}

export async function acquireProjectLock(lockPath: string, opts: LockOptions = {}): Promise<LockHandle> {
  const now = opts.now ?? Date.now;
  const timeoutMs = opts.timeoutMs ?? 120_000;
  const pollMs = opts.pollMs ?? 200;
  const sleep = opts.sleep ?? defaultSleep;
  const deadline = now() + timeoutMs;
  mkdirSync(dirname(lockPath), { recursive: true });
  const token = randomUUID();
  for (;;) {
    try {
      const fd = openSync(lockPath, 'wx');
      const rec: LockRecord = { pid: process.pid, startedAt: now(), token, purpose: 'ae-toolkit-headless-session' };
      try { writeSync(fd, JSON.stringify(rec)); } finally { closeSync(fd); }
      // Another waiter may have (wrongly) removed our file during the tiny
      // create-then-write window. Verify we still own it; otherwise retry.
      try {
        const cur = JSON.parse(readFileSync(lockPath, 'utf8')) as Partial<LockRecord>;
        if (cur.token !== token) continue;
      } catch { continue; }
      return {
        path: lockPath, token,
        release(): void {
          // Only remove OUR lock. If a stale-recovery replaced it, leave the new
          // owner's file alone instead of deleting someone else's mutex.
          try {
            const cur = JSON.parse(readFileSync(lockPath, 'utf8')) as Partial<LockRecord>;
            if (cur.token === token) unlinkSync(lockPath);
          } catch { /* already gone */ }
        },
      };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw new BridgeError('HEADLESS_LOCK_FAILED', `cannot create session lock ${lockPath}: ${(e as Error).message}`);
      }
      const { stale, reason } = isStaleLock(lockPath, opts);
      if (stale) {
        try { unlinkSync(lockPath); } catch { /* another waiter removed it */ }
        continue;
      }
      if (now() >= deadline) {
        throw new BridgeError('HEADLESS_LOCK_TIMEOUT',
          `another MCP server holds the headless session lock (${reason}); waited ${timeoutMs}ms. Retry later or use a distinct AE_TK_HEADLESS_PROJECT.`);
      }
      await sleep(pollMs);
    }
  }
}

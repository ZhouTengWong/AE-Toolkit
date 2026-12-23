// Offline tests for the cross-process session lock. No AE process is started.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const CORE = dirname(dirname(fileURLToPath(import.meta.url)));
const { acquireProjectLock, isStaleLock } = await import('../dist/src/headless-lock.js');
const TMP = mkdtempSync(join(tmpdir(), 'ae-toolkit-lock-'));
const p = () => join(TMP, `session-${Math.random().toString(36).slice(2)}.lock`);

test('exclusive create: second holder times out while first holds', async () => {
  const lock = p();
  const a = await acquireProjectLock(lock);
  assert.equal(existsSync(lock), true);
  const rec = JSON.parse(readFileSync(lock, 'utf8'));
  assert.equal(rec.pid, process.pid); assert.equal(rec.purpose, 'ae-toolkit-headless-session');
  await assert.rejects(
    () => acquireProjectLock(lock, { timeoutMs: 350, pollMs: 80, pidAlive: () => true }),
    (e) => e.code === 'HEADLESS_LOCK_TIMEOUT');
  a.release();
  assert.equal(existsSync(lock), false);
});

test('release only removes OUR lock, not a replacement owner\'s', async () => {
  const lock = p();
  const a = await acquireProjectLock(lock);
  const token = a.token;
  writeFileSync(lock, JSON.stringify({ pid: process.pid, startedAt: Date.now(), token: 'someone-else' }), 'utf8');
  a.release();
  assert.equal(existsSync(lock), true, 'must not delete another owner\'s lock');
  assert.notEqual(JSON.parse(readFileSync(lock, 'utf8')).token, token);
  unlinkSync(lock);
});

test('stale lock: dead pid -> stale -> recovered', async () => {
  const lock = p();
  writeFileSync(lock, JSON.stringify({ pid: 999999, startedAt: Date.now(), token: 'dead' }), 'utf8');
  const verdict = isStaleLock(lock, { pidAlive: () => false });
  assert.equal(verdict.stale, true); assert.match(verdict.reason, /not alive/);
  const b = await acquireProjectLock(lock, { timeoutMs: 1000, pidAlive: () => false });
  assert.equal(existsSync(lock), true);
  b.release();
});

test('stale lock: age beyond staleMs -> recovered even if pid looks alive', async () => {
  const lock = p();
  writeFileSync(lock, JSON.stringify({ pid: process.pid, startedAt: Date.now() - 999999, token: 'old' }), 'utf8');
  const verdict = isStaleLock(lock, { staleMs: 5000, pidAlive: () => true });
  assert.equal(verdict.stale, true); assert.match(verdict.reason, /exceeds staleMs/);
  const b = await acquireProjectLock(lock, { staleMs: 5000, timeoutMs: 1000, pidAlive: () => true });
  b.release();
});

test('corrupt lock file with old mtime is treated as stale', async () => {
  const lock = p();
  writeFileSync(lock, 'not-json', 'utf8');
  const b = await acquireProjectLock(lock, {
    staleMs: 1, timeoutMs: 1000, now: () => Date.now() + 100000, pidAlive: () => true,
  });
  b.release();
});

test('concurrent acquire in one process: exactly one winner', async () => {
  const lock = p();
  const results = await Promise.allSettled(Array.from({ length: 6 }, () =>
    acquireProjectLock(lock, { timeoutMs: 200, pollMs: 40, pidAlive: () => true })));
  const wins = results.filter((r) => r.status === 'fulfilled');
  assert.equal(wins.length, 1);
  wins[0].value.release();
  assert.equal(existsSync(lock), false);
});
void CORE;

test('RACE GUARD: empty/partial lock file is NOT treated as dead owner', () => {
  const lock = p();
  writeFileSync(lock, '', 'utf8'); // exactly the create-then-write window
  const v = isStaleLock(lock, { staleMs: 180000, pidAlive: () => false, now: () => Date.now() });
  assert.equal(v.stale, false, 'must wait, not delete a live-but-unwritten lock');
  assert.match(v.reason, /no owner pid/);
  unlinkSync(lock);
});

test('RACE GUARD: malformed lock with unknown pid waits until age exceeds staleMs', () => {
  const lock = p();
  writeFileSync(lock, '{"broken":true', 'utf8');
  const realNow = Date.now();
  assert.equal(isStaleLock(lock, { staleMs: 180000, pidAlive: () => false, now: () => realNow }).stale, false);
  assert.equal(isStaleLock(lock, { staleMs: 1000, pidAlive: () => false, now: () => realNow + 5000 }).stale, true);
  unlinkSync(lock);
});

#!/usr/bin/env node
// fetch-upstream.mjs — 用 upstream/pins.json 里锁定的完整 SHA 复现 / 核验上游仓库。
//
// 安全约定（重要）：本脚本默认 **不下载、不联网、不写上游目录**。
//   - --dry-run（默认）：只打印计划，一条 git 命令都不执行；
//   - --verify         ：只做本地只读的 `git -C <dir> rev-parse HEAD` 比对；
//   - --fetch          ：唯一会真正联网 / 写盘的模式，必须由用户显式指定。
// 分发包只带 pins.json + INVENTORY.md，不带任何克隆目录；任何下载都需要用户显式 --fetch。
//
// 用法（工作目录任意，路径由 import.meta.url 推导）：
//   node scripts/fetch-upstream.mjs                        # 默认 dry-run
//   node scripts/fetch-upstream.mjs --dry-run              # 显式 dry-run
//   node scripts/fetch-upstream.mjs --verify               # 本地 HEAD 比对
//   node scripts/fetch-upstream.mjs --verify --only aftr   # 只处理指定仓
//   node scripts/fetch-upstream.mjs --fetch                # 真正下载（需用户显式指定）
//   node scripts/fetch-upstream.mjs --fetch --only aftr
//
// 三种模式都在 **最后一行** 输出一行 JSON 汇总。

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const GIT_TIMEOUT = 180000; // spawnSync timeout (ms)
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const UPSTREAM_DIR = path.join(ROOT, 'upstream');
const PINS_FILE = path.join(UPSTREAM_DIR, 'pins.json');

function die(msg) {
  console.error('[ERROR] ' + msg);
  process.exit(2);
}

// ---------------- 参数解析 ----------------
const argv = process.argv.slice(2);
const seen = new Set();
let only = null;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--dry-run' || a === '--verify' || a === '--fetch') {
    seen.add(a);
  } else if (a === '--only') {
    const v = argv[++i];
    if (!v || v.startsWith('--')) die('--only 需要一个仓库名，例如 --only fansist-mcp');
    only = v;
  } else {
    die('未知参数: ' + a + '（可用: --dry-run | --verify | --fetch | --only <name>）');
  }
}
const selected = ['--dry-run', '--verify', '--fetch'].filter((f) => seen.has(f));
if (selected.length > 1) die('模式冲突：--dry-run / --verify / --fetch 只能选其一');
const mode = selected.length === 1 ? selected[0].slice(2) : 'dry-run'; // dry-run | verify | fetch

// ---------------- 读取 pins.json ----------------
let pins;
try {
  pins = JSON.parse(readFileSync(PINS_FILE, 'utf8'));
} catch (err) {
  die('无法读取 ' + PINS_FILE + ' : ' + err.message);
}
if (!pins || !Array.isArray(pins.repos)) die(PINS_FILE + ' 缺少 repos 数组');
let repos = pins.repos;
if (only !== null) {
  repos = repos.filter((r) => r && r.name === only);
  if (repos.length === 0) die('--only ' + only + ' 未匹配 pins.json 中任何仓库');
}
const total = repos.length;

// 所有 git 调用统一走这里：shell:false，超时 180000ms，绝不拼接 shell 字符串。
function git(args) {
  return spawnSync('git', args, {
    encoding: 'utf8',
    shell: false,
    timeout: GIT_TIMEOUT,
    windowsHide: true,
  });
}

console.log('[fetch-upstream] mode=' + mode + ' pins=' + path.relative(ROOT, PINS_FILE));
console.log('[fetch-upstream] repos=' + total + (only ? ' (--only ' + only + ')' : ''));
if (mode !== 'fetch') {
  console.log('[fetch-upstream] 本模式不执行 git fetch / clone，不联网、不写上游目录；只有显式 --fetch 才会下载。');
}
console.log('---');

let match = 0, mismatch = 0, missing = 0;
let wouldFetch = 0, skipExisting = 0, fetched = 0, skipped = 0, failed = 0, gitCommands = 0;

// ---------------- dry-run（默认）----------------
// 只打印计划；不调用任何 git 命令（existsSync 是纯 fs 检查）。
if (mode === 'dry-run') {
  for (const r of repos) {
    const dir = path.join(UPSTREAM_DIR, r.name);
    const exists = existsSync(dir);
    const sha8 = String(r.head_sha || '').slice(0, 8);
    const action = exists ? 'SKIP (dir already exists)' : 'WOULD FETCH';
    if (exists) skipExisting++; else { wouldFetch++; missing++; }
    console.log(
      '[PLAN] ' + String(r.name).padEnd(22) +
      ' sha=' + sha8 +
      ' role=' + String(r.role) +
      ' spdx=' + String(r.spdx) +
      ' -> ' + action
    );
    console.log(
      '        git init <upstream/' + r.name + '>  ->  git remote add origin ' + r.url +
      '  ->  git fetch --depth 1 origin ' + r.head_sha +
      '  ->  git checkout FETCH_HEAD'
    );
  }
  console.log('---');
  console.log(JSON.stringify({
    mode: 'dry-run', total,
    match: 0, mismatch: 0, missing,
    would_fetch: wouldFetch,
    skip_existing: skipExisting,
    git_commands_run: gitCommands,
  }));
  process.exit(0);
}

// ---------------- verify（本地只读）----------------
if (mode === 'verify') {
  for (const r of repos) {
    const dir = path.join(UPSTREAM_DIR, r.name);
    if (!existsSync(dir)) {
      // 分发包本来就不带克隆目录：标 MISSING，不算 FAIL。
      console.log('[MISSING] ' + r.name + '  (upstream/' + r.name + ' 不存在；分发包预期行为)');
      missing++;
      continue;
    }
    if (!r.head_sha) {
      console.log('[UNKNOWN] ' + r.name + '  (pins.json 无 head_sha)');
      mismatch++;
      continue;
    }
    const res = spawnSync('git', ['-C', dir, 'rev-parse', 'HEAD'], {
      encoding: 'utf8', shell: false, timeout: GIT_TIMEOUT, windowsHide: true,
    });
    if (res.error) {
      console.log('[FAIL] ' + r.name + '  (spawn error: ' + res.error.message + ')');
      mismatch++;
      continue;
    }
    if (res.status !== 0) {
      console.log('[FAIL] ' + r.name + '  (rev-parse exit=' + res.status + ' ' + String(res.stderr || '').trim() + ')');
      mismatch++;
      continue;
    }
    const head = String(res.stdout || '').trim();
    if (head === r.head_sha) {
      console.log('[PASS] ' + String(r.name).padEnd(22) + ' HEAD=' + head + ' == pin');
      match++;
    } else {
      console.log('[FAIL] ' + String(r.name).padEnd(22) + ' HEAD=' + head + ' != pin=' + r.head_sha);
      mismatch++;
    }
  }
  console.log('---');
  console.log(JSON.stringify({ mode: 'verify', total, match, mismatch, missing }));
  process.exit(mismatch > 0 ? 1 : 0); // MISSING 不算失败
}

// ---------------- fetch（唯一会联网 / 写盘的模式）----------------
// 必须显式 --fetch。实现要点：按 SHA 直接 fetch，而不是 clone --depth 1 再 checkout，
// 因为浅克隆里可能没有目标 SHA 对应的对象（clone 只取默认分支顶端）。
if (mode === 'fetch') {
  console.log('[fetch-upstream] --fetch 已显式指定：即将执行 git init / remote add / fetch --depth 1 <sha> / checkout FETCH_HEAD。');
  for (const r of repos) {
    const dir = path.join(UPSTREAM_DIR, r.name);
    if (existsSync(dir)) {
      console.log('[SKIP] ' + r.name + '  (目录已存在，跳过，不改动其内容)');
      skipped++;
      continue;
    }
    if (!r.url || !r.head_sha) {
      console.log('[ERROR] ' + r.name + '  (pins.json 缺少 url 或 head_sha，跳过)');
      failed++; mismatch++;
      continue;
    }
    const steps = [
      ['init', ['init', dir]],
      ['remote', ['-C', dir, 'remote', 'add', 'origin', r.url]],
      ['fetch', ['-C', dir, 'fetch', '--depth', '1', 'origin', r.head_sha]],
      ['checkout', ['-C', dir, 'checkout', 'FETCH_HEAD']],
    ];
    let ok = true;
    for (const [label, args] of steps) {
      const res = git(args);
      gitCommands++;
      if (res.error || res.status !== 0) {
        console.log('[ERROR] ' + r.name + ' step=' + label + ' -> ' +
          (res.error ? res.error.message : String(res.stderr || '').trim()));
        ok = false;
        break;
      }
    }
    if (!ok) { failed++; mismatch++; continue; }
    // 复核 HEAD 是否等于 pin。
    const v = git(['-C', dir, 'rev-parse', 'HEAD']);
    gitCommands++;
    const head = v.error || v.status !== 0 ? '' : String(v.stdout || '').trim();
    if (head === r.head_sha) {
      console.log('[OK] ' + String(r.name).padEnd(22) + ' HEAD=' + head + ' == pin');
      fetched++; match++;
    } else {
      console.log('[ERROR] ' + String(r.name).padEnd(22) + ' HEAD=' + (head || 'n/a') + ' != pin=' + r.head_sha);
      failed++; mismatch++;
    }
  }
  console.log('---');
  console.log(JSON.stringify({
    mode: 'fetch', total, match, mismatch, missing: 0,
    fetched, skipped, failed, git_commands_run: gitCommands,
  }));
  process.exit(failed > 0 ? 1 : 0);
}

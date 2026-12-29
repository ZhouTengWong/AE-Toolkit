#!/usr/bin/env node
// scripts/pack.mjs — 生成 dist/AE_Toolkit_v<version>_dist.zip（version 读自 manifest.json）
//
// 引擎选择：
//   * 默认 auto：先用 node:child_process 真实探测系统 `tar -a -cf <file>.zip`。
//     探测不通过 -> 明确打印 ERROR 诊断（不静默兜底），再按允许路径改用
//     Node 内置 zlib.crc32 手写的最小 ZIP writer（store 模式）。
//   * --engine=tar  ：强制系统 tar；探测或打包失败 -> 打印 ERROR 并 exit 1，绝不静默换实现。
//   * --engine=node ：跳过 tar，直接用内置 ZIP writer。
//
// 本机实测（2026-11-25, Windows）：PATH 中的 GNU tar 1.35 不支持 zip；
// C:\Windows\System32\tar.exe (bsdtar 3.8.9) 的 `-a` 支持 zip，但会把
// dist/*.zxp（本身是 ZIP 二进制）当作归档展开、把包内条目名当路径 visit，
// 导致 `Couldn't visit directory` 且该 .zxp 无法作为普通文件纳入。
// 因此探测必须覆盖 .zxp 情形，否则会产出"少一个交付物"的伪成功 zip。
//
// 纳入 = 白名单（下方 INCLUDE_*），排除 = 黑名单（isExcluded），两道防线都真实执行。
// 末行 JSON 中 bytes 为最终 zip 产物的字节数，entries 为纳入的文件条目数。

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const abs = (rel) => path.join(ROOT, rel.replace(/\//g, path.sep));
const norm = (p) => p.replace(/\\/g, '/');

// ---------------------------------------------------------------- 参数 / 版本
const engineArg = process.argv.find((a) => a.startsWith('--engine='));
const ENGINE = engineArg ? engineArg.slice('--engine='.length) : 'auto';
if (!['auto', 'tar', 'node'].includes(ENGINE)) {
  console.log(`[pack] ERROR: unknown --engine=${ENGINE} (use auto|tar|node)`);
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(abs('manifest.json'), 'utf8'));
const version = manifest.version;
if (typeof version !== 'string' || !/^\d+\.\d+\.\d+/.test(version)) {
  console.log(`[pack] ERROR: manifest.json version is missing or malformed: ${JSON.stringify(version)}`);
  process.exit(1);
}
const zipRel = `dist/AE_Toolkit_v${version}_dist.zip`;
const zipAbs = abs(zipRel);
fs.mkdirSync(abs('dist'), { recursive: true });

// ---------------------------------------------------------------- 纳入白名单
const INCLUDE_FILES = [
  'README.md', 'START_HERE.md', 'AGENTS.md',
  'docs/MANUAL.md', 'docs/CURRENT_PROJECT_COLLABORATION.md', 'docs/WORKLOG.md', 'docs/EXPERIENCE.md', 'docs/RELEASE.md', 'docs/SBOM.json',
  'config/remote.json', 'config/env.example', 'config/mcp.json.example', 'config/mcp.workbuddy.json', 'config/mcp.claude-desktop.json',
  'core/package-lock.json', 'core/tsconfig.json', 'dist/AE_Toolkit_CEP_Bridge_v02.zxp',
  'CHANGELOG.md',
  'NOTICE.md',
  'manifest.json',
  'start-ae-toolkit.cmd',
  'core/package.json',
  'core/registry.json',
  'core/LICENSE-THIRD-PARTY.md',
  // MIT §"above copyright notice ... shall be included in all copies" requires
  // the UPSTREAM LICENSE FULL TEXT in any redistributable archive. This single
  // file is whitelisted explicitly; no other file from the 13 cloned repos is.
  'upstream/fansist-mcp/LICENSE',
  'upstream/INVENTORY.md',
  'upstream/inventory.json',
  'upstream/pins.json',
  'upstream/PINS_REPORT.md',
];
// End-user distribution. Developer QA, local reports and historical handoffs stay in the repository.
const INCLUDE_DIRS = ['core/dist/src', 'core/src', 'ae-side', 'skills', 'scripts'];
const SCRIPTS_ALLOWED = new Set(['check-mcp-connection.mjs', 'bridge-service.mjs', 'bridge-task-policy.mjs', 'bridge-config-init.mjs', 'experience-report.mjs']);

// ---------------------------------------------------------------- 排除黑名单
function isExcluded(rel) {
  const parts = rel.split('/');
  const base = parts[parts.length - 1];
  if (parts.includes('.git')) return true;                       // 任何 .git/
  if (rel === 'docs/QA_REPORT.md') return true;                 // Machine-specific report, written after packing
  if (rel === '_work' || rel.startsWith('_work/')) return true;  // 本机审计原始结果
  if (rel === '00_BASELINE' || rel.startsWith('00_BASELINE/')) return true; // 未列入交付清单
  if (rel === 'core/node_modules' || rel.startsWith('core/node_modules/')) return true;
  if (rel.startsWith('tools/')) return true;                    // 证书/密码/签名工具，一律不带走
  if (rel.startsWith('upstream/') && !INCLUDE_FILES.includes(rel)) return true; // 13 个克隆仓库
  if (/\.(jsonl|aepx?|bak|tmp)$/i.test(base) || base === '.debug') return true;
  if (rel.startsWith('core/dist/src/') && !/^core\/dist\/src\/[a-z0-9-]+\.js(?:\.map)?$/.test(rel)) return true;
  if (rel.startsWith('core/src/') && !rel.endsWith('.ts')) return true;
  if (rel.startsWith('skills/') && !rel.endsWith('.md') && !fs.statSync(abs(rel)).isDirectory()) return true;
  if (base.endsWith('.log')) return true;                       // 任何 *.log
  if (base.endsWith('.p12') || base === '.p12pass' ||
      base === 'signing.env.example' || /p12.*pass|pass.*p12/i.test(base)) return true;
  return false;
}

function walk(relDir, out, skipped) {
  const dirAbs = abs(relDir);
  for (const ent of fs.readdirSync(dirAbs, { withFileTypes: true })) {
    const rel = `${relDir}/${ent.name}`;
    if (isExcluded(rel)) { skipped.push(rel); continue; }
    if (ent.isDirectory()) walk(rel, out, skipped);
    else if (ent.isFile()) out.push(rel);
  }
}

const entries = [];
const skipped = [];
for (const f of INCLUDE_FILES) {
  if (!fs.existsSync(abs(f))) {
    console.log(`[pack] ERROR: required file missing: ${f}`);
    process.exit(1);
  }
  if (isExcluded(f)) { console.log(`[pack] ERROR: whitelisted file hit exclusion rule: ${f}`); process.exit(1); }
  entries.push(f);
}
for (const d of INCLUDE_DIRS) {
  if (!fs.existsSync(abs(d))) { console.log(`[pack] ERROR: required dir missing: ${d}`); process.exit(1); }
  const before = entries.length;
  walk(d, entries, skipped);
  if (d === 'scripts') {
    const kept = entries.slice(before).filter((r) => SCRIPTS_ALLOWED.has(r.split('/').pop()));
    skipped.push(...entries.slice(before).filter((r) => !SCRIPTS_ALLOWED.has(r.split('/').pop())));
    entries.splice(before, entries.length - before, ...kept);
  }
}
// 必须包含 AE27 探针
if (!entries.includes('ae-side/AE27_PROBE.jsx')) {
  console.log('[pack] ERROR: ae-side/AE27_PROBE.jsx is missing from the payload');
  process.exit(1);
}
entries.sort();
if (new Set(entries).size !== entries.length) {
  console.log('[pack] ERROR: duplicate entries after enumeration');
  process.exit(1);
}

// ---------------------------------------------------------------- 逐条打印
let rawBytes = 0;
for (const rel of entries) {
  const size = fs.statSync(abs(rel)).size;
  rawBytes += size;
  console.log(`[pack] + ${rel} (${size} B)`);
}
console.log(`[pack] raw payload total: ${rawBytes} B across ${entries.length} entries`);

// 排除规则命中证据（真实 existsSync / readdirSync，不用估算）
console.log('[pack] exclusion rules: upstream/* clones, core/node_modules/, _work/, 00_BASELINE/, tools/*.p12 + .p12pass + signing.env.example, any .git/, any *.log, any .p12 password file');
const excludedEvidence = [];
for (const ent of fs.readdirSync(abs('upstream'), { withFileTypes: true })) {
  if (ent.isDirectory()) {
    const rel = `upstream/${ent.name}/`;
    excludedEvidence.push(rel + (fs.existsSync(abs(`upstream/${ent.name}/.git`)) ? ' [clone repo, .git/ present]' : ' [clone repo]'));
  }
}
for (const rel of ['core/node_modules/', '_work/', '00_BASELINE/',
                   'tools/ae-toolkit-dev.p12', 'tools/.p12pass', 'tools/signing.env.example']) {
  if (fs.existsSync(abs(rel))) excludedEvidence.push(rel);
}
for (const r of excludedEvidence) console.log(`[pack] - EXCLUDED ${r}`);
for (const r of skipped) console.log(`[pack] - skipped ${r}`);

// ---------------------------------------------------------------- tar 探测
const TAR_CANDIDATES = process.platform === 'win32'
  ? [path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), 'tar']
  : ['tar'];

function eocdCount(buf) {
  const i = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  return i >= 0 && i + 12 <= buf.length ? buf.readUInt16LE(i + 10) : -1;
}

function looksLikeZip(buf, mustContain) {
  if (buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) return false;
  if (!buf.includes(Buffer.from('PK\x05\x06'))) return false;
  for (const name of mustContain) {
    if (!buf.includes(Buffer.from(name, 'utf8'))) return false;
  }
  return true;
}

// 真实探测：普通文本 + 一个真实 .zxp（ZIP 二进制），覆盖 bsdtar 的归档展开缺陷
function probeTar(tarBin) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ae-toolkit-pack-probe-'));
  try {
    fs.writeFileSync(path.join(tmp, 'probe.txt'), 'ae-toolkit pack probe\n');
    const zxp = fs.readdirSync(abs('dist')).find((n) => n.endsWith('.zxp'));
    const inputs = ['probe.txt'];
    if (zxp) {
      fs.copyFileSync(abs(`dist/${zxp}`), path.join(tmp, 'probe.zxp'));
      inputs.push('probe.zxp');
    }
    const r = spawnSync(tarBin, ['-a', '-cf', 'probe.zip', ...inputs], { cwd: tmp, encoding: 'utf8' });
    const out = path.join(tmp, 'probe.zip');
    const buf = fs.existsSync(out) ? fs.readFileSync(out) : Buffer.alloc(0);
    const ok = r.status === 0 && !r.error && looksLikeZip(buf, inputs);
    return {
      ok,
      zxpTested: Boolean(zxp),
      detail: `status=${r.status}${r.error ? ` spawnError=${r.error.code}` : ''}; probe inputs=[${inputs.join(', ')}]; validZip=${looksLikeZip(buf, inputs)}; stderr=${String(r.stderr || '').trim().replace(/\s+/g, ' ').slice(0, 240)}`,
    };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

let tarBin = null;
let tarProbe = null;
if (ENGINE !== 'node') {
  for (const cand of TAR_CANDIDATES) {
    if (!cand.includes(path.sep) && !path.isAbsolute(cand)) {
      const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', [cand], { encoding: 'utf8' });
      if (which.status !== 0) continue;
    } else if (!fs.existsSync(cand)) continue;
    const p = probeTar(cand);
    console.log(`[pack] tar probe ${cand}: ${p.ok ? 'PASS' : 'FAIL'} — ${p.detail}`);
    if (p.ok) { tarBin = cand; tarProbe = p; break; }
    if (!tarProbe) tarProbe = p;
  }
}

function failTar(reason) {
  console.log(`[pack] ERROR(tar): ${reason}`);
  console.log('[pack] ERROR(tar): 系统 tar 不满足 "-a zip + .zxp 二进制交付物" 的要求；未静默改用其它 tar，也未静默伪装成 tar 成功。');
  if (ENGINE === 'tar') {
    console.log('[pack] ERROR(tar): --engine=tar 已显式指定，按"失败则明确报错不要静默兜底"退出（exit 1）。');
    process.exit(1);
  }
  console.log('[pack] fallback: 按允许路径改用 Node 内置 ZIP writer（store 模式，node:zlib.crc32）。');
}

let usedEngine = 'node-zip-store';
if (tarBin && tarProbe?.ok) {
  const r = spawnSync(tarBin, ['-a', '-cf', zipRel, ...entries], { cwd: ROOT, encoding: 'utf8' });
  const buf = fs.existsSync(zipAbs) ? fs.readFileSync(zipAbs) : Buffer.alloc(0);
  if (r.status !== 0 || r.error || !looksLikeZip(buf, entries.slice(0, 1))) {
    failTar(`final tar -a -cf failed — ${String(r.stderr || r.error || '').trim().replace(/\s+/g, ' ').slice(0, 240)}`);
    fs.rmSync(zipAbs, { force: true });
  } else {
    usedEngine = `tar (${path.basename(tarBin)})`;
  }
} else {
  failTar(tarProbe ? tarProbe.detail : `no usable tar among ${TAR_CANDIDATES.join(', ')}`);
}

// ---------------------------------------------------------------- 内置 ZIP writer
function dosDateTime(d = new Date()) {
  const year = Math.max(1980, d.getFullYear());
  return {
    time: ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff,
    date: (((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff,
  };
}

// 最小 ZIP：store（compression=0），文件名 UTF-8（flag 0x0800），无目录条目、无注释。
function writeStoreZip(outPath) {
  const localChunks = [];
  const centralChunks = [];
  const { time, date } = dosDateTime();
  let offset = 0;
  for (const rel of entries) {
    const data = fs.readFileSync(abs(rel));
    const name = Buffer.from(rel, 'utf8');
    const crc = zlib.crc32(data) >>> 0;
    const size = data.length;

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);        // version needed
    lh.writeUInt16LE(0x0800, 6);    // UTF-8 filename
    lh.writeUInt16LE(0, 8);         // store
    lh.writeUInt16LE(time, 10);
    lh.writeUInt16LE(date, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(size, 18);
    lh.writeUInt32LE(size, 22);
    lh.writeUInt16LE(name.length, 26);
    lh.writeUInt16LE(0, 28);
    localChunks.push(lh, name, data);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);        // version made by
    cd.writeUInt16LE(20, 6);        // version needed
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(0, 10);
    cd.writeUInt16LE(time, 12);
    cd.writeUInt16LE(date, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(size, 20);
    cd.writeUInt32LE(size, 24);
    cd.writeUInt16LE(name.length, 28);
    cd.writeUInt16LE(0, 30);        // extra len
    cd.writeUInt16LE(0, 32);        // comment len
    cd.writeUInt16LE(0, 34);        // disk start
    cd.writeUInt16LE(0, 36);        // internal attrs
    cd.writeUInt32LE(0, 38);        // external attrs
    cd.writeUInt32LE(offset, 42);   // local header offset
    centralChunks.push(cd, name);

    offset += lh.length + name.length + data.length;
  }
  const central = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(central.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  fs.writeFileSync(outPath, Buffer.concat([...localChunks, central, eocd]));
}

if (usedEngine === 'node-zip-store') writeStoreZip(zipAbs);

// tar 成功时也可能漏条目（.zxp 被当作归档展开），做一次真正的完整性复核：
// 文件名必须出现，且 EOCD 里的条目数必须等于白名单条目数。
{
  const buf = fs.readFileSync(zipAbs);
  const missing = entries.filter((r) => !buf.includes(Buffer.from(r, 'utf8')));
  const count = eocdCount(buf);
  if (missing.length || count !== entries.length) {
    const reason = `zip integrity check failed — missing=${missing.length}${missing.length ? ` (e.g. ${missing[0]})` : ''}, eocdEntries=${count}, expected=${entries.length}`;
    if (usedEngine === 'node-zip-store') {
      console.log(`[pack] ERROR(node-zip): ${reason}`);
      process.exit(1);
    }
    failTar(reason);
    usedEngine = 'node-zip-store';
    writeStoreZip(zipAbs);
    if (eocdCount(fs.readFileSync(zipAbs)) !== entries.length) {
      console.log('[pack] ERROR(node-zip): rebuilt zip entry count mismatch');
      process.exit(1);
    }
  }
}

const bytes = fs.statSync(zipAbs).size;
console.log(`[pack] engine: ${usedEngine}`);
console.log(`[pack] wrote ${zipRel} (${bytes} B, ${entries.length} entries)`);
console.log(JSON.stringify({ zip: norm(zipAbs), bytes, entries: entries.length }));

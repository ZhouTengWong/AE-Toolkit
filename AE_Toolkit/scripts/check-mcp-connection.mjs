#!/usr/bin/env node
// check-mcp-connection.mjs —— AE Toolkit MCP 连接自检（只读，绝不修改任何文件）
// 用法：node scripts/check-mcp-connection.mjs [--json]
// 依赖：仅 node: 内置模块 + Node 22 内置 fetch/AbortSignal，无第三方依赖。
//
// 信任指纹算法来源：WorkBuddy 客户端对自定义 stdio MCP server 的信任校验
//   key = `${sha256(trustMaterial)}::${serverName}`
//   trustMaterial(stdio) = [command, (args??[]).map(String).sort().join(","),
//                           Object.keys(env??{}).sort().join(","),
//                           ...(cwd ? [cwd] : [])].join("|")
// 客户端只从 ~/.workbuddy/mcp.json 读自定义 server；若算出的 key 不在
// ~/.workbuddy/mcp-approvals.json 中，会静默跳过该 MCP（不注册工具、不启动进程），
// 表现为「莫名其妙断连」。审批文件 value 为毫秒时间戳，本脚本不输出任何 value。
//
// 安全：共享配置 ~/.after-effects-mcp/config.json 的 token 是 256-bit 机密，
// 本脚本只读取其中的 port；token、任何 env 值、args 全量内容都不会进入输出/日志/JSON。

import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';

const JSON_MODE = process.argv.includes('--json');
const HOME = homedir();
const MCP_JSON = join(HOME, '.workbuddy', 'mcp.json');
const APPROVALS = join(HOME, '.workbuddy', 'mcp-approvals.json');
// 与 core/src/config.ts 一致：允许用环境变量覆盖共享配置路径
const SHARED_CFG = process.env.MCP_AE_CONFIG_PATH || join(HOME, '.after-effects-mcp', 'config.json');
const TIMEOUT_MS = 800;
const TRUST_FIX = '配置内容（command/args/env 键名/cwd）变化会使客户端信任指纹失效；请到 WorkBuddy 连接器管理页右上角「自定义连接器」入口对该 server 重新 Trust，或由用户授权补写信任记录，然后新开会话';

const RANK = { PASS: 0, WARN: 1, FAIL: 2 };
const worse = (a, b) => (RANK[b] > RANK[a] ? b : a);
const checks = [];

function add(id, status, title, evidence, details = [], extra = {}) {
  checks.push({ id, status, title, evidence, details, ...extra });
}

// 统一只读解析：任何异常都不抛出，转成结构化结果
function readJson(file) {
  try {
    if (!existsSync(file)) return { ok: false, path: file, reason: '文件不存在' };
    const data = JSON.parse(readFileSync(file, 'utf8'));
    return { ok: true, path: file, data };
  } catch (e) {
    return { ok: false, path: file, reason: `解析失败（${String(e?.message || e)}）` };
  }
}

function serverEntries(mcp) {
  const s = mcp.ok ? mcp.data?.mcpServers : null;
  return s && typeof s === 'object' && !Array.isArray(s) ? Object.entries(s) : [];
}

// 依客户端算法复现 trustMaterial；command/cwd 直接交给 Array.join 转换（忠实原实现）
function trustHash(v) {
  const parts = [
    v.command,
    (v.args ?? []).map(String).sort().join(','),
    Object.keys(v.env ?? {}).sort().join(','),
    ...(v.cwd ? [v.cwd] : []),
  ];
  return createHash('sha256').update(parts.join('|')).digest('hex');
}

// 只把「看起来是文件路径」的字符串拿去做存在性检查；裸命令（如 node/npx）标 WARN
const FILE_EXT = /\.(?:mjs|cjs|js|jsx|ts|tsx|py|exe|cmd|bat|ps1|sh|dll|bin|json|node)$/i;
function looksLikeFilePath(s) {
  if (typeof s !== 'string' || !s.trim()) return false;
  const t = s.trim().replace(/^["']+|["']+$/g, '');
  return /[\\/]/.test(t) || /^[A-Za-z]:/.test(t) || FILE_EXT.test(t);
}

// ---- C1 ------------------------------------------------------------------
function checkC1(mcp) {
  const title = 'mcp.json 存在且可解析、至少有一个 server';
  if (!mcp.ok) return add('C1', 'FAIL', title, `${mcp.path}：${mcp.reason}`);
  const entries = serverEntries(mcp);
  if (!entries.length) return add('C1', 'FAIL', title, `${mcp.path}：mcpServers 缺失或为空`);
  // 严格只输出 env 键名，绝不输出 env 的值
  const details = entries.map(([name, v]) => {
    const args = Array.isArray(v?.args) ? v.args : [];
    const envKeys = v?.env && typeof v.env === 'object' ? Object.keys(v.env).sort() : [];
    return `${name}: command=${String(v?.command ?? '')}, args[0]=${String(args[0] ?? '(无)')}, env键=[${envKeys.join(', ')}]`;
  });
  add('C1', 'PASS', title, `${mcp.path}，server 数=${entries.length}`, details);
}

// ---- C2 ------------------------------------------------------------------
function checkC2(mcp) {
  const title = '入口文件存在性（args[0] / command）';
  const entries = serverEntries(mcp);
  if (!entries.length) return add('C2', 'WARN', title, 'mcp.json 不可用，跳过');
  let status = 'PASS', nPath = 0, nOk = 0, nMissing = 0, nSkip = 0;
  const details = [];
  for (const [name, v] of entries) {
    const args = Array.isArray(v?.args) ? v.args : [];
    // 优先 args[0]，没有则退回 command
    const entry = args.length ? args[0] : v?.command;
    const candidates = [{ label: args.length ? 'args[0]' : 'command', value: entry }];
    // command 若也是独立的文件路径，附带检查（可执行程序缺失同样无法启动）
    if (v?.command && v.command !== entry) candidates.push({ label: 'command', value: v.command });
    for (const c of candidates) {
      if (!looksLikeFilePath(c.value)) {
        nSkip++;
        details.push(`${name} ${c.label}="${String(c.value ?? '')}" 不是文件路径，跳过`);
        status = worse(status, 'WARN');
        continue;
      }
      nPath++;
      const p = String(c.value).trim().replace(/^["']+|["']+$/g, '');
      let ok = false;
      try { ok = existsSync(p); } catch { ok = false; }
      if (ok) nOk++; else nMissing++;
      details.push(`${name} ${c.label} ${ok ? '存在' : '不存在'}：${p}`);
      status = worse(status, ok ? 'PASS' : 'FAIL');
    }
  }
  add('C2', status, title,
    `已检查 ${nPath} 个路径（存在 ${nOk} / 缺失 ${nMissing}），非路径跳过 ${nSkip}`, details);
}

// ---- C3 ------------------------------------------------------------------
function checkC3(mcp, approvals) {
  const title = '信任指纹校验（sha256 → <hash>::<name>）';
  const entries = serverEntries(mcp);
  if (!entries.length) return add('C3', 'WARN', title, 'mcp.json 不可用，跳过');
  if (!approvals.ok || !approvals.data || typeof approvals.data !== 'object' || Array.isArray(approvals.data)) {
    return add('C3', 'FAIL', title, `审批文件不可用：${approvals.reason || '结构异常'}`, [`修复：${TRUST_FIX}`]);
  }
  let status = 'PASS';
  const details = [], missing = [], servers = [];
  for (const [name, v] of entries) {
    let hash;
    try { hash = trustHash(v); }
    catch (e) { details.push(`${name}: 指纹计算失败（${String(e?.message || e)}）`); status = worse(status, 'FAIL'); continue; }
    const key = `${hash}::${name}`;
    const hit = Object.prototype.hasOwnProperty.call(approvals.data, key);
    // 审批文件里同名的其它 hash，只取前 12 位便于对比
    const sameNameHashPrefixes = Object.keys(approvals.data)
      .filter((k) => k.endsWith(`::${name}`))
      .map((k) => k.slice(0, k.lastIndexOf('::')))
      .filter((h) => /^[0-9a-f]{64}$/i.test(h) && h !== hash)
      .map((h) => h.slice(0, 12));
    details.push(`${name}: 当前 hash 前12位=${hash.slice(0, 12)} → ${hit ? 'PASS 命中' : 'FAIL 缺失'}；审批文件同名其它 hash 前12位=[${sameNameHashPrefixes.length ? sameNameHashPrefixes.join(', ') : '无'}]`);
    servers.push({ name, hashPrefix: hash.slice(0, 12), sameNameHashPrefixes, trusted: hit });
    if (!hit) { status = 'FAIL'; missing.push(name); }
  }
  if (missing.length) details.push(`修复：${TRUST_FIX}`);
  add('C3', status, title,
    status === 'FAIL'
      ? `${missing.length}/${entries.length} 个 server 缺少信任记录：${missing.join(', ')}`
      : `${entries.length}/${entries.length} 个 server 信任记录命中`,
    details, { servers, fix: missing.length ? TRUST_FIX : null });
}

// ---- C4 ------------------------------------------------------------------
function tcpProbe(port) {
  return new Promise((resolve) => {
    let sock;
    try { sock = net.createConnection({ host: '127.0.0.1', port }); }
    catch (e) { resolve({ ok: false, msg: String(e?.message || e) }); return; }
    const settle = (ok, msg) => {
      try { sock.removeAllListeners(); sock.destroy(); } catch { /* ignore */ }
      resolve({ ok, msg });
    };
    sock.setTimeout(TIMEOUT_MS);
    sock.once('connect', () => settle(true, 'connect'));
    sock.once('timeout', () => settle(false, `超时 ${TIMEOUT_MS}ms`));
    sock.once('error', (e) => settle(false, String(e?.code || e?.message || e)));
  });
}

async function healthProbe(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return { ok: false, msg: `HTTP ${res.status}` };
    return { ok: true, data: await res.json() };
  } catch (e) {
    const msg = e?.name === 'TimeoutError' ? `超时 ${TIMEOUT_MS}ms` : String(e?.message || e);
    return { ok: false, msg };
  }
}

// health 响应只提取 connected 与 stats 的键名/标量，字符串值一律不输出（防泄密）
function summarizeHealth(data) {
  const out = { connected: data?.connected === true };
  const stats = data?.stats;
  if (stats && typeof stats === 'object') {
    const scalars = {};
    for (const [k, v] of Object.entries(stats)) {
      if (typeof v === 'number' || typeof v === 'boolean') scalars[k] = v;
    }
    out.statsKeys = Object.keys(stats);
    out.statsScalars = scalars;
  }
  return out;
}

async function checkC4() {
  const title = '端口连通性与 GET /health';
  const cfg = readJson(SHARED_CFG);
  if (!cfg.ok) return add('C4', 'FAIL', title, `${cfg.path}：${cfg.reason}`);
  // 只取 port：config 的 token 等其余字段一律不读取、不输出
  const port = Number(cfg.data?.port);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    return add('C4', 'FAIL', title, '共享配置缺少有效 port（仅显示 port，不显示 token）');
  }
  const details = [];
  const tcp = await tcpProbe(port);
  details.push(`TCP 127.0.0.1:${port}：${tcp.ok ? '有进程监听' : `未监听（${tcp.msg}）`}`);
  const health = await healthProbe(port);
  if (health.ok) {
    const s = summarizeHealth(health.data);
    details.push(`GET /health：成功，connected=${String(s.connected)}，stats键=[${(s.statsKeys || []).join(', ')}]，stats标量=${JSON.stringify(s.statsScalars || {})}`);
    const hb = health.data?.heartbeat;
    if (hb) {
      const mode = ['offline', 'websocket', 'application'].includes(hb.mode) ? hb.mode : '未知';
      details.push(`保活模式：${mode}；已收到本次应用心跳响应：${hb.lastAckAt ? '是' : '否'}`);
    } else {
      details.push('当前服务未报告新心跳指标；磁盘更新不会自动替换正在运行的服务。');
    }
    add('C4', s.connected ? 'PASS' : 'WARN', title, `port=${port}，connected=${String(s.connected)}`, details,
      { port, tcpListening: tcp.ok, healthOk: true, health: s });
  } else {
    details.push(`GET /health：失败（${health.msg}）；后台 MCP server 未启动或面板未连`);
    add('C4', 'WARN', title, `port=${port}，TCP ${tcp.ok ? '通' : '不通'}，/health 未成功`, details,
      { port, tcpListening: tcp.ok, healthOk: false });
  }
}

// ---- C5 ------------------------------------------------------------------
function checkC5(approvals) {
  const title = 'mcp-approvals.json 存在且可解析';
  if (!approvals.ok) return add('C5', 'FAIL', title, `${approvals.path}：${approvals.reason}`);
  if (!approvals.data || typeof approvals.data !== 'object' || Array.isArray(approvals.data)) {
    return add('C5', 'FAIL', title, `${approvals.path}：顶层不是对象`);
  }
  const keys = Object.keys(approvals.data);
  // 只列 key 的 hash 前缀与 name，不输出任何 value（时间戳）
  const details = keys.map((k) => {
    const i = k.lastIndexOf('::');
    return `${i >= 0 ? k.slice(0, 12) : k.slice(0, 12)}…::${i >= 0 ? k.slice(i + 2) : '(无 :: 分隔)'}`;
  });
  add('C5', 'PASS', title, `${approvals.path}，记录数=${keys.length}`, details);
}

// ---- 汇总 ----------------------------------------------------------------
function buildSummary() {
  const count = (s) => checks.filter((c) => c.status === s).length;
  const pass = count('PASS'), warn = count('WARN'), fail = count('FAIL');
  const exitCode = fail ? 1 : 0;
  const conclusion = fail
    ? `FAIL（${pass} 通过 / ${warn} 警告 / ${fail} 失败），退出码 1`
    : `PASS（${pass} 通过 / ${warn} 警告 / 0 失败），退出码 0`;
  const byId = (id) => checks.find((c) => c.id === id);
  const nextSteps = [];
  if (byId('C1')?.status === 'FAIL') nextSteps.push(`修复 ${MCP_JSON}：确认文件存在、JSON 合法且 mcpServers 至少有一个 server。`);
  if (byId('C2')?.status === 'FAIL') nextSteps.push('修正 mcp.json 中 args[0]/command 指向的入口文件路径，文件缺失会导致进程启动失败。');
  if (byId('C3')?.status === 'FAIL') {
    const names = (byId('C3').servers || []).filter((s) => !s.trusted).map((s) => s.name);
    nextSteps.push(`对 ${names.join(', ') || '该 server'} 重新 Trust 并新开会话：${TRUST_FIX}`);
  }
  if (byId('C4')?.status !== 'PASS') nextSteps.push('确认 WorkBuddy 的 AE 连接器已运行、After Effects 已打开；AE 的后台扩展会自动重连，不需要打开状态面板。');
  if (byId('C5')?.status === 'FAIL') nextSteps.push(`修复 ${APPROVALS}：确认文件存在且为合法 JSON 对象。`);
  if (!nextSteps.length) nextSteps.push('各项检查通过：新开一个 WorkBuddy 会话，确认 ae-toolkit 工具已注册即可。');
  return { pass, warn, fail, conclusion, nextSteps, exitCode };
}

function render(summary) {
  console.log('AE Toolkit MCP 连接自检（只读，不修改任何文件）');
  console.log(`mcp.json           : ${MCP_JSON}`);
  console.log(`mcp-approvals.json : ${APPROVALS}`);
  console.log(`共享配置           : ${SHARED_CFG}（仅读取 port）`);
  console.log('');
  for (const c of checks) {
    console.log(`[${c.status}] ${c.id} ${c.title}：${c.evidence}`);
    for (const d of c.details) console.log(`        - ${d}`);
  }
  console.log('');
  console.log(`结论：${summary.conclusion}。`);
  console.log('下一步：');
  summary.nextSteps.forEach((s, i) => console.log(`  ${i + 1}. ${s}`));
}

async function main() {
  const mcp = readJson(MCP_JSON);
  const approvals = readJson(APPROVALS);
  checkC1(mcp);
  checkC2(mcp);
  checkC3(mcp, approvals);
  try { await checkC4(); }
  catch (e) { add('C4', 'WARN', '端口连通性与 GET /health', `检查异常（${String(e?.message || e)}）`); }
  checkC5(approvals);
  const summary = buildSummary();
  if (JSON_MODE) {
    console.log(JSON.stringify({
      tool: 'check-mcp-connection', readOnly: true,
      paths: { mcpJson: MCP_JSON, approvals: APPROVALS, sharedConfig: SHARED_CFG },
      checks, summary,
    }, null, 2));
  } else {
    render(summary);
  }
  process.exitCode = summary.exitCode;
}

// 兜底：任何意外都不让脚本崩溃，且输出中不含 token
main().catch((e) => {
  const msg = String(e?.message || e);
  if (JSON_MODE) console.log(JSON.stringify({ tool: 'check-mcp-connection', error: msg, checks, exitCode: 1 }, null, 2));
  else console.log(`[FAIL] 自检脚本异常：${msg}`);
  process.exitCode = 1;
});

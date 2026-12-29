#!/usr/bin/env node
// DEFAULT: configure-ae provisions AE-owned CEP launcher; install/start are explicit, PID-bound on-demand migration only. No login trigger.
// scripts/bridge-service.mjs — Windows 用户级计划任务，托管 AE Toolkit 共享 bridge 守护进程。
//
// 目的：由 Windows 任务计划程序（Schedule 服务）以当前用户的 InteractiveToken 启动
//   "<绝对 node.exe>" "<ROOT>\core\dist\src\server.js" --daemon
// 进程属于登录会话、不归属 WorkBuddy 的 Job Object，因此 WorkBuddy 会话/进程退出
// 不会连带杀死 bridge 监听；CEP 面板重连时仍然能找到 owner。
//
// 严格边界（安全隔离）：
//   * 任务名固定 "AE Toolkit Shared Bridge"，不接受任何 CLI 覆盖（不会指向别的任务）。
//   * 只用系统绝对路径 %SystemRoot%\System32\schtasks.exe / whoami.exe，绝不 shell:true。
//   * 只用 canonical 配置 ~/.after-effects-mcp/config.json；不注入任何环境变量、不嵌入
//     token/secret，任务使用默认配置（loadConfig 的默认路径）。本 CLI 读取配置时只输出
//     host/port，绝不输出 token。
//   * 传给 schtasks.exe 子进程的环境变量采用白名单，剔除 CODEBUDDY_MCP_CONFIG、
//     MCP_AE_*、AE_TK_* 等可能携带凭据的变量；计划任务拉起的 daemon 同样不继承本会话 env。
//   * install 只导入 XML（不带 /F，避免静默覆盖别版本任务），且**不会自动 start**；
//     只有用户显式执行 start 才会 /Run。任何子命令都不启动/不操作 After Effects，
//     status / preflight / commands / xml 全是只读或零副作用。
//   * 若 schtasks.exe 被环境安全策略禁止：打印明确诊断并退出，不重试、不绕过、不换等价实现。
//
// 用法： node scripts/bridge-service.mjs <command> [options]
//   install     注册（用户级、登录触发）任务；不自动启动。--reconfigure 允许显式重配
//   start       显式启动已注册任务（/Run）；只启动 bridge 监听，不触碰在用 AE 环境
//   status      只读查询任务状态（/Query /FO LIST /V）+ canonical 配置摘要
//   stop        停止任务实例（/End）
//   uninstall   停止并删除任务（/Delete /TN ... /F）
//   preflight   只读自检：路径、node、SID、canonical 配置；不调用 schtasks.exe
//   commands    打印本脚本会使用的全部 schtasks/whoami argv（只打印，不执行）
//   xml         生成并打印 Task Scheduler XML；同时验证 UTF-16LE BOM 临时文件往返
//   help        显示本说明
// 选项： --node=<绝对路径>   指定 node.exe（默认 process.execPath，绝对路径避免 PATH 依赖）
//        --reconfigure      仅 install 有效：任务已存在时显式 /End + /Delete + /Create
//
// 失败时的有用提示：
//   * core/dist/src/server.js 不存在 -> 在 core/ 执行 npm install && npm run build。
//   * --daemon 未实现 -> 该 flag 由 core/dist/src/server.js 提供；本脚本只负责注册/启停。
//   * 配置缺失 -> daemon 首次启动会用默认端口候选自行写 canonical 配置（token 不进任务定义）。

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateBoundTaskXml } from './bridge-task-policy.mjs';
import { ensureCanonicalConfig } from './bridge-config-init.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(ROOT, 'core', 'dist', 'src', 'server.js');
const TASK_NAME = 'AE Toolkit Shared Bridge';
const SYSTEM_ROOT = process.env.SystemRoot || process.env.SYSTEMROOT || 'C:\\Windows';
const SCHTASKS = path.join(SYSTEM_ROOT, 'System32', 'schtasks.exe');
const WHOAMI = path.join(SYSTEM_ROOT, 'System32', 'whoami.exe');
const CONFIG_PATH = path.join(os.homedir(), '.after-effects-mcp', 'config.json');
const LAUNCH_PATH = path.join(os.homedir(), '.after-effects-mcp', 'ae-launch.json');

// 子进程环境白名单：schtasks.exe 只需要这些；其余（含凭据/配置 blob）一律不带。
const SAFE_ENV_KEYS = [
  'SystemRoot', 'SystemDrive', 'ComSpec', 'Path', 'PATHEXT', 'TEMP', 'TMP',
  'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'USERNAME', 'USERDOMAIN',
  'USERDOMAIN_ROAMINGPROFILE', 'COMPUTERNAME', 'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE', 'OS', 'WINDIR', 'ProgramFiles', 'ProgramFiles(x86)',
  'ProgramData', 'PUBLIC', 'SESSIONNAME',
];

const USAGE = [
  'AE Toolkit Shared Bridge — Windows 用户级计划任务管理',
  '',
  '  node scripts/bridge-service.mjs install --ae-pid=<pid> --ae-started=<ticks> [--reconfigure] [--node=<abs>]',
  '  node scripts/bridge-service.mjs configure-ae [--node=<abs>] [--reconfigure]',
  '  node scripts/bridge-service.mjs start | status | stop | uninstall',
  '  node scripts/bridge-service.mjs preflight | commands | xml | help',
  '',
  `  任务名: ${TASK_NAME} (固定)`,
  '  安装不会自动启动；只有显式 start 才会 /Run，且不会启动/操作 After Effects。',
  '  配置只用 canonical ~/.after-effects-mcp/config.json，不嵌入 env/secret。',
].join('\n');

const argv = process.argv.slice(2);
const COMMAND = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'help';
const RECONFIGURE = argv.includes('--reconfigure');
const nodeOpt = argv.find((a) => a.startsWith('--node='));
let NODE_EXE = nodeOpt ? nodeOpt.slice('--node='.length).replace(/^"|"$/g, '') : process.execPath;

function fail(message, hints = []) {
  console.error(`[bridge-service] ERROR: ${message}`);
  for (const h of hints) console.error(`[bridge-service]   ${h}`);
  process.exit(1);
}
function blocked(message) {
  console.error(`[bridge-service] ERROR: ${message}`);
  console.error('[bridge-service] schtasks.exe 可能被环境安全策略禁止；本脚本不重试、不绕过、不换等价实现。');
  console.error('[bridge-service] 如需使用，请由用户在安全中心 -> 命令安全 -> 程序黑名单中移除 schtasks.exe。');
  process.exit(2);
}
function xmlEscape(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
function decode(buf) {
  if (!buf || !buf.length) return '';
  // schtasks /Query /XML often returns UTF-16LE, including with a BOM.
  if ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[1] === 0 && buf[3] === 0)) {
    return new TextDecoder('utf-16le').decode(buf);
  }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch {
    // 中文 Windows 控制台使用 OEM/GBK 代码页；Node 22 内置 ICU 支持 gb18030。
    try { return new TextDecoder('gb18030').decode(buf); }
    catch { return buf.toString('utf8'); }
  }
}
function safeEnv() {
  const out = {};
  for (const key of SAFE_ENV_KEYS) {
    const actual = Object.keys(process.env).find((k) => k.toLowerCase() === key.toLowerCase());
    if (actual && process.env[actual] !== undefined) out[actual] = process.env[actual];
  }
  return out;
}
function spawnSystem(exe, args, label) {
  const r = spawnSync(exe, args, {
    encoding: 'buffer', shell: false, windowsHide: true,
    env: safeEnv(), timeout: 30_000, maxBuffer: 4 * 1024 * 1024,
  });
  const out = decode(r.stdout);
  const err = decode(r.stderr);
  if (r.error) blocked(`${label} 无法启动 (${r.error.code || 'unknown'}): ${r.error.message}`);
  if (/PROGRAM BLOCKED BY SECURITY POLICY|Program Blacklist|拒绝访问|Access is denied/i.test(`${out}\n${err}`)) {
    blocked(`${label} 被环境安全策略拒绝。`);
  }
  return { status: r.status, out, err };
}

// ---------------------------------------------------------------- 只读前置检查
function canonicalConfig() {
  const override = process.env.MCP_AE_CONFIG_PATH;
  if (override && path.resolve(override) !== path.resolve(CONFIG_PATH)) {
    fail('检测到 MCP_AE_CONFIG_PATH 指向非 canonical 路径；本服务只支持 ~/.after-effects-mcp/config.json。',
      ['请取消该环境变量后重试；计划任务内不注入任何配置路径覆盖。']);
  }
  const info = { path: CONFIG_PATH, exists: fs.existsSync(CONFIG_PATH), host: null, port: null, parseError: null };
  if (!info.exists) return info;
  try {
    const data = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    info.host = typeof data.host === 'string' ? data.host : null;
    info.port = Number.isInteger(data.port) ? data.port : null;
    // 绝不读取/输出 data.token（256-bit 机密）。
  } catch (e) { info.parseError = e instanceof Error ? e.message : String(e); }
  return info;
}
function readIdentity() {
  if (!fs.existsSync(WHOAMI)) fail(`找不到 ${WHOAMI}（系统绝对路径）。`);
  const r = spawnSystem(WHOAMI, ['/user', '/fo', 'csv', '/nh'], 'whoami /user /fo csv /nh');
  if (r.status !== 0) fail(`whoami /user /fo csv /nh 失败 (status=${r.status})`, [r.err.trim()].filter(Boolean));
  const text = r.out.trim();
  const m = /^"?([^",]+)"?\s*,\s*"?([^",]+)"?/.exec(text);
  if (!m) fail(`无法解析 whoami CSV 输出: ${JSON.stringify(text)}`);
  const user = m[1].trim();
  const sid = m[2].trim();
  if (!/^S-1-\d+(?:-\d+)+$/.test(sid)) fail(`whoami 返回的 SID 格式不合法: ${JSON.stringify(sid)}`);
  if (!/^[^\s]+\\[^\s]+$/.test(user)) fail(`whoami 返回的账户名格式不合法: ${JSON.stringify(user)}`);
  return { user, sid };
}
function resolveNode() {
  if (!path.isAbsolute(NODE_EXE)) fail(`node.exe 必须是绝对路径（当前 ${NODE_EXE}）`, ['使用 --node=<绝对路径>，GUI 主机常常没有 PATH。']);
  NODE_EXE = path.resolve(NODE_EXE);
  if (!/^node(\.exe)?$/i.test(path.basename(NODE_EXE))) fail(`--node 必须指向 node.exe: ${NODE_EXE}`);
  if (!fs.existsSync(NODE_EXE)) fail(`node.exe 不存在: ${NODE_EXE}`, ['用 --node=<绝对路径> 指定本机 node.exe，例如 WorkBuddy 自带的版本目录。']);
  return NODE_EXE;
}
function preflight({ identity = true } = {}) {
  if (process.platform !== 'win32') fail('本脚本只支持 Windows 计划任务（win32）。');
  resolveNode();
  if (!fs.existsSync(SERVER)) fail('找不到 core/dist/src/server.js。',
    ['在 core/ 目录执行 npm install && npm run build 后再 install/start。',
     `期望路径: ${SERVER}`]);
  if (!fs.existsSync(SCHTASKS)) fail(`找不到系统 schtasks.exe: ${SCHTASKS}`);
  const cfg = canonicalConfig();
  const id = identity ? readIdentity() : null;
  return { node: NODE_EXE, server: SERVER, config: cfg, identity: id };
}
function printPreflight(p) {
  console.log('[bridge-service] preflight (只读，未调用 schtasks.exe):');
  console.log(`  task name      : ${TASK_NAME}`);
  console.log(`  schtasks.exe   : ${SCHTASKS} (exists=${fs.existsSync(SCHTASKS)})`);
  console.log(`  whoami.exe     : ${WHOAMI} (exists=${fs.existsSync(WHOAMI)})`);
  console.log(`  node.exe       : ${p.node}`);
  console.log(`  server.js      : ${p.server}`);
  console.log(`  daemon args    : "${p.server}" --daemon --ae-pid=<pid> --ae-started=<creation-ticks>`);
  console.log(`  canonical cfg  : ${p.config.path} (exists=${p.config.exists})`);
  if (p.config.exists) {
    console.log(`  cfg host/port  : ${p.config.host ?? '(default)'}:${p.config.port ?? '(default)'}`);
    if (p.config.parseError) console.log(`  cfg parse error: ${p.config.parseError}`);
  } else {
    console.log('  cfg note       : 尚未生成；daemon 首次启动会自行写默认配置（token 不进任务定义）。');
  }
  console.log('  cfg token      : 不读取、不输出');
  if (p.identity) console.log(`  current user   : ${p.identity.user}  SID=${p.identity.sid}`);
  console.log('  child env      : 白名单（剔除 CODEBUDDY_MCP_CONFIG / MCP_AE_* / AE_TK_* 等凭据变量）');
}

// ---------------------------------------------------------------- schtasks argv
const Q = (...args) => ['/Query', '/TN', TASK_NAME, ...args];
const COMMANDS = [
  { name: 'whoami (只读)', exe: WHOAMI, args: ['/user', '/fo', 'csv', '/nh'] },
  { name: 'status (只读)', exe: SCHTASKS, args: Q('/FO', 'LIST', '/V') },
  { name: 'existence check (只读)', exe: SCHTASKS, args: Q('/FO', 'LIST') },
  { name: 'install (导入 XML，无 /F)', exe: SCHTASKS, args: ['/Create', '/XML', '<临时 UTF-16LE XML>', '/TN', TASK_NAME] },
  { name: 'start', exe: SCHTASKS, args: ['/Run', '/TN', TASK_NAME] },
  { name: 'stop / uninstall best-effort', exe: SCHTASKS, args: ['/End', '/TN', TASK_NAME] },
  { name: 'uninstall / reconfigure', exe: SCHTASKS, args: ['/Delete', '/TN', TASK_NAME, '/F'] },
];
function runSchtasks(args, label) {
  if (!fs.existsSync(SCHTASKS)) fail(`找不到系统 schtasks.exe: ${SCHTASKS}`);
  return spawnSystem(SCHTASKS, args, label);
}
function queryStatus() { return runSchtasks(Q('/FO', 'LIST', '/V'), 'schtasks /Query'); }
function taskExists() {
  const r = runSchtasks(Q('/FO', 'LIST'), 'schtasks /Query (existence)');
  return r.status === 0;
}

// ---------------------------------------------------------------- Task XML
function requestedAeIdentity() {
  const pid = argv.find(a => a.startsWith('--ae-pid='))?.slice(9);
  const started = argv.find(a => a.startsWith('--ae-started='))?.slice(13);
  if (!pid || !/^[1-9]\d{0,9}$/.test(pid) || !started || !/^\d{16,19}$/.test(started))
    fail('AE-bound migration requires verified --ae-pid=<pid> and --ae-started=<UTC .NET DateTime ticks>.');
  return { pid, started };
}
function buildXml(identity, { node, server }, ae = requestedAeIdentity()) {
  const desc = 'AE Toolkit on-demand current-AE migration bridge. Bound to AfterFX PID and creation identity; exits when that host exits. No logon trigger, no env credentials.';
  const uri = `\\${TASK_NAME}`;
  return [
    '<?xml version="1.0" encoding="UTF-16"?>',
    '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
    '  <RegistrationInfo>',
    `    <Author>${xmlEscape(identity.user)}</Author>`,
    `    <Description>${xmlEscape(desc)}</Description>`,
    `    <URI>${xmlEscape(uri)}</URI>`,
    '  </RegistrationInfo>',
    '  <Triggers/>',
    '  <Principals>',
    '    <Principal id="Author">',
    `      <UserId>${xmlEscape(identity.sid)}</UserId>`,
    '      <LogonType>InteractiveToken</LogonType>',
    '      <RunLevel>LeastPrivilege</RunLevel>',
    '    </Principal>',
    '  </Principals>',
    '  <Settings>',
    '    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>',
    '    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>',
    '    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>',
    '    <AllowHardTerminate>true</AllowHardTerminate>',
    '    <StartWhenAvailable>false</StartWhenAvailable>',
    '    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>',
    '    <IdleSettings>',
    '      <StopOnIdleEnd>false</StopOnIdleEnd>',
    '      <RestartOnIdle>false</RestartOnIdle>',
    '    </IdleSettings>',
    '    <AllowStartOnDemand>true</AllowStartOnDemand>',
    '    <Enabled>true</Enabled>',
    '    <Hidden>false</Hidden>',
    '    <RunOnlyIfIdle>false</RunOnlyIfIdle>',
    '    <WakeToRun>false</WakeToRun>',
    '    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>',
    '    <Priority>7</Priority>',
    '    <RestartOnFailure>',
    '      <Interval>PT1M</Interval>',
    '      <Count>3</Count>',
    '    </RestartOnFailure>',
    '  </Settings>',
    '  <Actions Context="Author">',
    '    <Exec>',
    `      <Command>${xmlEscape(node)}</Command>`,
    `      <Arguments>"${xmlEscape(server)}" --daemon --ae-pid=${ae.pid} --ae-started=${ae.started}</Arguments>`,
    `      <WorkingDirectory>${xmlEscape(ROOT)}</WorkingDirectory>`,
    '    </Exec>',
    '  </Actions>',
    '</Task>',
    '',
  ].join('\r\n');
}
// UTF-16LE BOM：Task Scheduler XML 支持中文（账户名/路径/URI），必须是 UTF-16LE + FF FE。
function withXmlTemp(xml, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ae-toolkit-bridge-task-'));
  const file = path.join(dir, 'task.xml');
  try {
    fs.writeFileSync(file, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]));
    const buf = fs.readFileSync(file);
    if (buf[0] !== 0xff || buf[1] !== 0xfe) fail('临时 Task XML 缺少 UTF-16LE BOM。');
    const roundTrip = new TextDecoder('utf-16le').decode(buf.subarray(2));
    if (roundTrip !== xml) fail('临时 Task XML UTF-16LE 往返不一致。');
    return fn(file, { bytes: buf.length, bom: 'FF FE' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- 子命令实现
// Explicit installer step only: no scheduled task, no daemon start, no AE
// activation, no credentials or environment values in the launch descriptor.
function cmdConfigureAe() {
  const p = preflight({ identity: false });
  try {
    const state = ensureCanonicalConfig(CONFIG_PATH);
    console.log(state.created ? 'New local bridge config initialized.' : 'Existing local bridge config preserved.');
  } catch { fail('Canonical AE bridge config invalid or could not be initialized; existing config not overwritten.'); }
  const value = JSON.stringify({version: 1, node: p.node, server: p.server}, null, 2);
  if (fs.existsSync(LAUNCH_PATH)) {
    if (fs.readFileSync(LAUNCH_PATH, 'utf8') === value) return console.log('AE lifecycle launcher already configured.');
    if (!RECONFIGURE) fail('AE lifecycle launcher already configured; explicit --reconfigure required.');
  }
  const tmp = LAUNCH_PATH + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(tmp, value, {mode: 0o600, flag: 'wx'});
    fs.renameSync(tmp, LAUNCH_PATH);
  } finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); }
  console.log('AE lifecycle launcher configured. No AE or service started; updated hidden CEP starts it on its next connection attempt.');
}
function cmdInstall() {
  const p = preflight();
  printPreflight(p);
  const xml = buildXml(p.identity, p);
  const exists = taskExists();
  if (exists && !RECONFIGURE) {
    fail(`任务 "${TASK_NAME}" 已存在；为避免静默覆盖别版本任务，install 不使用 /F。`,
      [`先执行 uninstall，或显式 install --reconfigure（会 /End + /Delete + /Create 重配）。`,
       `只读查看: node scripts/bridge-service.mjs status`]);
  }
  if (exists && RECONFIGURE) {
    console.log(`[bridge-service] --reconfigure: 显式重配 "${TASK_NAME}"（先 /End 再 /Delete）。`);
    const end = runSchtasks(['/End', '/TN', TASK_NAME], 'schtasks /End (reconfigure)');
    if (end.status !== 0) console.log(`[bridge-service] note: /End status=${end.status}（任务可能本就未运行）。`);
    const del = runSchtasks(['/Delete', '/TN', TASK_NAME, '/F'], 'schtasks /Delete (reconfigure)');
    if (del.status !== 0) fail(`/Delete 失败 (status=${del.status})`, [del.err.trim() || del.out.trim()].filter(Boolean));
  }
  withXmlTemp(xml, (file, meta) => {
    console.log(`[bridge-service] Task XML: ${file} (UTF-16LE ${meta.bom}, ${meta.bytes} B, 临时文件用后即删)`);
    const r = runSchtasks(['/Create', '/XML', file, '/TN', TASK_NAME], 'schtasks /Create /XML');
    if (r.status !== 0) fail(`/Create 失败 (status=${r.status})`, [r.err.trim() || r.out.trim()].filter(Boolean));
    if (r.out.trim()) console.log(r.out.trim());
  });
  console.log('[bridge-service] Registered an on-demand current-AE migration task (InteractiveToken/LeastPrivilege; no logon trigger).');
  console.log('[bridge-service] 未自动 start；不会启动/操作 After Effects，不影响在用 WorkBuddy MCP 会话。');
  console.log('[bridge-service] 需要现在启用时，请显式执行: node scripts/bridge-service.mjs start');
}
function cmdStart() {
  const p = preflight();
  const ae = requestedAeIdentity();
  // Refuse a stale task, alternate executable, unrelated trigger, or owner.
  // Query's XML is the Task Scheduler's canonical representation, not an
  // arbitrary user-provided document. Match one exact Exec and no triggers.
  const xml = runSchtasks(['/Query', '/XML', '/TN', TASK_NAME], 'schtasks /Query /XML');
  if (xml.status !== 0 || !validateBoundTaskXml(xml.out,{
    node:p.node,server:p.server,root:ROOT,user:p.identity.user,sid:p.identity.sid,pid:ae.pid,started:ae.started
  }))
    fail('Registered task does not match the requested exact AE identity, canonical runtime/action, or owner. Inspect/reconfigure explicitly.');
  if (!taskExists()) fail(`任务 "${TASK_NAME}" 尚未注册。`, ['先执行 install。']);
  console.log('[bridge-service] start 只启动计划任务的 bridge 监听进程，不启动/不操作 After Effects。');
  console.log('[bridge-service] 若当前 WorkBuddy MCP 会话正持有 bridge owner，请先用 status 检查，避免端口争用。');
  const r = runSchtasks(['/Run', '/TN', TASK_NAME], 'schtasks /Run');
  if (r.status !== 0) fail(`/Run 失败 (status=${r.status})`, [r.err.trim() || r.out.trim()].filter(Boolean));
  if (r.out.trim()) console.log(r.out.trim());
  console.log('[bridge-service] 已请求启动。用 status 查看状态。');
}
function cmdStatus() {
  const p = preflight({ identity: false });
  console.log(`[bridge-service] status (只读): ${TASK_NAME}`);
  console.log(`[bridge-service] canonical config: ${p.config.path} (exists=${p.config.exists}, host=${p.config.host ?? 'default'}, port=${p.config.port ?? 'default'}; token 不输出)`);
  const r = queryStatus();
  if (r.status !== 0) {
    console.log(`[bridge-service] 任务未注册或查询失败 (status=${r.status})。`);
    const detail = r.err.trim() || r.out.trim();
    if (detail) console.log(detail);
    console.log('[bridge-service] 可用 install 注册；status 不修改任何状态。');
    return;
  }
  console.log(r.out.trim());
  if (r.err.trim()) console.log(r.err.trim());
}
function cmdStop() {
  preflight({ identity: false });
  const r = runSchtasks(['/End', '/TN', TASK_NAME], 'schtasks /End');
  if (r.status !== 0) fail(`/End 失败 (status=${r.status})`, [r.err.trim() || r.out.trim()].filter(Boolean));
  if (r.out.trim()) console.log(r.out.trim());
  console.log('[bridge-service] 已停止计划任务实例（只影响该任务的 bridge 进程，不影响 After Effects）。');
}
function cmdUninstall() {
  preflight({ identity: false });
  const end = runSchtasks(['/End', '/TN', TASK_NAME], 'schtasks /End (uninstall)');
  if (end.status !== 0) console.log(`[bridge-service] note: /End status=${end.status}（任务可能本就未运行）。`);
  const r = runSchtasks(['/Delete', '/TN', TASK_NAME, '/F'], 'schtasks /Delete');
  if (r.status !== 0) fail(`/Delete 失败 (status=${r.status})`, [r.err.trim() || r.out.trim()].filter(Boolean));
  if (r.out.trim()) console.log(r.out.trim());
  console.log(`[bridge-service] 已删除任务 "${TASK_NAME}"；canonical 配置与 After Effects 未改动。`);
}
function cmdCommands() {
  console.log(JSON.stringify({
    taskName: TASK_NAME,
    server: SERVER,
    node: resolveNode(),
    stdin: 'none', shell: false, env: 'whitelist only (no secrets, no MCP_AE_CONFIG_PATH)',
    commands: COMMANDS,
    xmlImportNoForce: true, autoStartOnInstall: false,
  }, null, 2));
}
function cmdXml() {
  const p = preflight();
  const xml = buildXml(p.identity, p);
  withXmlTemp(xml, (file, meta) => {
    console.error(`[bridge-service] xml (只读生成，未调用 schtasks.exe): UTF-16LE ${meta.bom}, ${meta.bytes} B, 临时文件 ${file} 用后即删`);
  });
  process.stdout.write(xml);
}

switch (COMMAND) {
  case 'configure-ae': cmdConfigureAe(); break;
  case 'install': cmdInstall(); break;
  case 'start': cmdStart(); break;
  case 'status': cmdStatus(); break;
  case 'stop': cmdStop(); break;
  case 'uninstall': cmdUninstall(); break;
  case 'preflight': printPreflight(preflight()); break;
  case 'commands': cmdCommands(); break;
  case 'xml': cmdXml(); break;
  case 'help': case '--help': case '-h': console.log(USAGE); break;
  default:
    fail(`未知命令: ${COMMAND}`, ['可用: install | start | status | stop | uninstall | preflight | commands | xml | help']);
}

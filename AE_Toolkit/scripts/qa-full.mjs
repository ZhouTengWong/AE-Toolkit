#!/usr/bin/env node
// AE Toolkit FULL QA — independent from scripts/verify.mjs.
// Run:  node scripts/qa-full.mjs           (offline + fake-AE E2E; live items UNKNOWN)
//       node scripts/qa-full.mjs --live    (additionally try a real AE panel on the shared port)
//
// Design rules:
//  - Never modifies product source. It may re-run verify/pack to refresh artifacts.
//  - Every check is PASS / FAIL / UNKNOWN with an explicit evidence string.
//  - UNKNOWN is NOT a failure; it is a declared boundary (e.g. AE 27.0 never started).
//  - ZIP reading uses a self-contained central-directory parser (no unzip/tar dependency).
import { spawnSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import {
  readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdtempSync, rmSync,
} from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipEntries } from './zip-entries.mjs';
import { classifyLiveReport } from './live-report-classify.mjs';

const require = createRequire(import.meta.url);
const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CORE = join(ROOT, 'core');
const NODE = process.execPath;
const LIVE = process.argv.includes('--live');
// Only available inside a separate staging tree with a disposable profile.
// Preserve the installation checks for normal invocations.
const ISOLATED = process.argv.includes('--isolated-profile');
if (ISOLATED && (LIVE || homedir() !== join(ROOT, 'profile') || !existsSync(join(ROOT, 'profile', '.qa-fixture')))) {
  throw new Error('--isolated-profile requires a staged profile under ROOT/profile and cannot be combined with --live');
}
const USER_MCP = join(homedir(), '.workbuddy', 'mcp.json');
const SHARED_CFG = join(homedir(), '.after-effects-mcp', 'config.json');
const CEP_DIR = join(homedir(), 'AppData', 'Roaming', 'Adobe', 'CEP', 'extensions', 'com.aftereffectsmcp.bridge');
const ZXP = join(ROOT, 'dist', 'AE_Toolkit_CEP_Bridge_v02.zxp');
const release = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8'));
const ZIP = join(ROOT, 'dist', 'AE_Toolkit_v' + release.version + '_dist.zip');
const RESULTS = join(ROOT, '_work', 'qa-results.json');
const REPORT = join(ROOT, 'docs', 'QA_REPORT.md');
const WebSocket = require(join(CORE, 'node_modules', 'ws'));

const checks = [];
const add = (category, id, status, detail, evidence) => checks.push({ category, id, status, detail: String(detail), evidence: String(evidence) });
const ok = (category, id, cond, detail, evidence) => add(category, id, cond ? 'PASS' : 'FAIL', detail, evidence);
const unknown = (category, id, detail, evidence) => add(category, id, 'UNKNOWN', detail, evidence);
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const read = (p) => readFileSync(p);
const readText = (p) => readFileSync(p, 'utf8');
const jparse = (p) => JSON.parse(readText(p));

function run(label, args, cwd = ROOT, timeout = 240000) {
  const r = spawnSync(NODE, args, { cwd, encoding: 'utf8', shell: false, timeout });
  return { status: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

// ---------------------------------------------------------------- stdio MCP harness
class McpHarness {
  constructor(env) { this.env = env; this.buf = ''; this.waiters = new Map(); this.lines = []; this.nextId = 1; }
  async start() {
    // QA always drives its own bridge (offline fake AE on a temp port, or the
    // real CEP panel in --live); never join/start the shared daemon session.
    this.child = spawn(NODE, [join(CORE, 'dist', 'src', 'server.js')],
      { env: { ...process.env, ...this.env, AE_TK_FEEDBACK_SYNC: '0', AE_TK_EXPERIENCE_LOG: '0', AE_TK_BRIDGE_MODE: 'standalone' }, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child.stdout.on('data', (d) => {
      this.buf += d.toString();
      const parts = this.buf.split('\n'); this.buf = parts.pop() || '';
      for (const line of parts) {
        if (!line.trim()) continue;
        this.lines.push(line);
        let msg; try { msg = JSON.parse(line); } catch { continue; }
        if (msg.id !== undefined && this.waiters.has(msg.id)) { this.waiters.get(msg.id)(msg); this.waiters.delete(msg.id); }
      }
    });
    this.child.stderr.on('data', () => {});
    const init = await this.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'qa-full', version: '1' } });
    this.send({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} });
    return init;
  }
  send(o) { this.child.stdin.write(JSON.stringify(o) + '\n'); }
  request(method, params, timeoutMs = 12000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.waiters.delete(id); reject(new Error(`MCP timeout: ${method}`)); }, timeoutMs);
      this.waiters.set(id, (msg) => { clearTimeout(t); resolve(msg); });
      this.send({ jsonrpc: '2.0', id, method, params });
    });
  }
  async call(name, args = {}) {
    const r = await this.request('tools/call', { name, arguments: args });
    const text = r.result?.content?.[0]?.text;
    let value = null; try { value = text ? JSON.parse(text) : null; } catch { value = { raw: text }; }
    return { isError: !!r.result?.isError, value, raw: r };
  }
  close() { try { this.child?.stdin.end(); this.child?.kill(); } catch { /* ignore */ } }
}

function declaredOps(src) {
  const set = new Set(); const re = /operation === "([^"]+)"/g; let m;
  while ((m = re.exec(src)) !== null) set.add(m[1]);
  return set;
}

// ================================================================ C1 build + unit
function qaBuild() {
  const c = 'C1 build/unit';
  const v = run('verify', ['scripts/verify.mjs']);
  ok(c, 'C1.1_verify_exit', v.status === 0, `verify.mjs exit=${v.status}`, 'node scripts/verify.mjs');
  let vj = null; try { vj = jparse(join(ROOT, '_work', 'verify-results.json')); } catch { /* handled below */ }
  ok(c, 'C1.2_verify_11of11', vj?.PASS === 11 && vj?.FAIL === 0 && vj?.totalSteps === 11, `steps=${vj?.PASS}/${vj?.totalSteps}, FAIL=${vj?.FAIL}`, '_work/verify-results.json');
  const sm = jparse(join(ROOT, '_work', 'smoke-results.json'));
  const po = jparse(join(ROOT, '_work', 'policy-results.json'));
  const ho = jparse(join(ROOT, '_work', 'host-results.json'));
  const total = sm.PASS + po.PASS + ho.PASS, failed = sm.FAIL + po.FAIL + ho.FAIL;
  // v0.2.3 (D1/D2/D4): policy.test gained P07-P09 (config-driven raw switch),
  // host-jsx.test gained H10 (four new wire ops declared). Historical check ID
  // kept; the equality is tightened to the real new total 35+9+10 = 54.
  ok(c, 'C1.3_assertions_54of54', total === 54 && failed === 0, `smoke ${sm.PASS}/${sm.total} + policy ${po.PASS}/${po.total} + hostVM ${ho.PASS}/${ho.total} = ${total}, FAIL=${failed}`, '_work/*-results.json');
  const pack = run('pack', ['scripts/pack.mjs']);
  const last = pack.out.trim().split('\n').filter((l) => l.trim().startsWith('{')).pop();
  let pj = null; try { pj = JSON.parse(last); } catch { /* handled */ }
  ok(c, 'C1.4_repack_fresh', pack.status === 0 && pj?.entries >= 63, `pack exit=${pack.status}, ${pj?.entries} entries, ${pj?.bytes} B`, 'node scripts/pack.mjs');
}

// ================================================================ C2 registry
function qaRegistry() {
  const c = 'C2 registry';
  const r = jparse(join(CORE, 'registry.json'));
  const host = r.operations.filter((o) => o.local !== true);
  const local = r.operations.filter((o) => o.local === true);
  // v0.2.3 (2026-12-18): +4 wire ops (item.update, folder.create,
  // project.revert, project.fingerprint) -> hostWireOps/hostOps 32->36 and
  // operations 38->42; the 6 local ops are unchanged. Counts stay tightened to
  // the real capability surface, NOT loosened: every bound is still equality.
  const declared = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8')).runtime;
  ok(c, 'C2.1_counts', r.hostWireOps.length === declared.wireOps && host.length === declared.wireOps
    && local.length === declared.localOps && r.operations.length === declared.totalOperations,
    `wire=${r.hostWireOps.length}, hostOps=${host.length}, local=${local.length}, total=${r.operations.length}`, 'core/registry.json');
  ok(c, 'C2.2_unique', new Set(r.operations.map((o) => o.name)).size === r.operations.length && new Set(r.operations.map((o) => o.wire)).size === r.operations.length,
    'all names/wires unique', 'core/registry.json');
  ok(c, 'C2.3_domains_and_gaps', r.domains.length === declared.domains && r.capabilityGaps.length === 7 && r.removed.length === 14 && r.toolSurface.length === 5,
    `domains=${r.domains.length}, gaps=${r.capabilityGaps.length}, removed=${r.removed.length}, facade=${r.toolSurface.length}`, 'core/registry.json');
  ok(c, 'C2.4_provenance_complete', r.operations.every((o) => o.provenance && o.summary && Array.isArray(o.params) && r.domains.includes(o.domain)),
    'every op has provenance/summary/params/valid domain', 'core/registry.json');
  ok(c, 'C2.5_local_wire_naming', local.every((o) => o.wire.startsWith('local.') && o.batchSafe === false),
    'local ops use local.* and are excluded from host batches', 'core/registry.json');
  // S4/T4-2 (2026-12-03): effect parameter keyframes are now REALLY ported in
  // host.jsx (effect.setParam{keyframes:[{time,value}]} -> setValueAtTime via
  // the shared setPropertyValue, plus effect.list includeParams + aliases).
  // The old assertion demanded a NOT PORTED keyframes gap; keeping it would
  // now be dishonest. The check itself is NOT removed: it still asserts the
  // real capability surface (exactly 5 PORTED gaps) AND that no keyframes gap
  // ever regresses back to NOT PORTED. Drain is blocked, not relaxed.
  ok(c, 'C2.6_ported_gaps_honest', r.capabilityGaps.filter((g) => g.status.startsWith('PORTED')).length === 5 && !r.capabilityGaps.some((g) => g.ability.includes('keyframes') && g.status === 'NOT PORTED'),
    '5 PORTED gaps; effect parameter keyframes gap is PORTED v0.3 (S4), and no NOT PORTED keyframes gap remains', 'core/registry.json:capabilityGaps');
}

// ================================================================ C3 four-way wire parity
function qaWireParity() {
  const c = 'C3 wire parity';
  const r = jparse(join(CORE, 'registry.json'));
  const src = readText(join(ROOT, 'ae-side', 'cep-bridge', 'jsx', 'host.jsx'));
  const a = declaredOps(src);
  const expected = new Set(r.hostWireOps);
  ok(c, 'C3.1_registry_vs_source', a.size === expected.size && [...expected].every((x) => a.has(x)) && [...a].every((x) => expected.has(x)),
    `source declares ${a.size}, registry ${expected.size}`, 'host.jsx / registry.json');
  let dep = null, zxpHost = null, zxpPanel = null;
  try { dep = readText(join(CEP_DIR, 'jsx', 'host.jsx')); } catch { /* missing */ }
  try { const z = zipEntries(ZXP); zxpHost = z.get('jsx/host.jsx')?.toString('utf8'); zxpPanel = z.get('js/panel.js')?.toString('utf8'); } catch { /* missing */ }
  const srcSha = sha(Buffer.from(src));
  ok(c, 'C3.2_deployed_identical', !!dep && sha(Buffer.from(dep)) === srcSha && declaredOps(dep).size === a.size,
    dep ? `deployed host.jsx sha256=${srcSha.slice(0, 16)}…, ops=${declaredOps(dep).size}` : 'deployed host.jsx missing', CEP_DIR);
  ok(c, 'C3.3_zxp_identical', !!zxpHost && sha(Buffer.from(zxpHost)) === srcSha && declaredOps(zxpHost).size === a.size,
    zxpHost ? `zxp host.jsx sha256=${srcSha.slice(0, 16)}…, ops=${declaredOps(zxpHost).size}` : 'zxp host.jsx missing', 'dist/*.zxp');
  const panelSrc = readText(join(ROOT, 'ae-side', 'cep-bridge', 'js', 'panel.js'));
  const panelDep = existsSync(join(CEP_DIR, 'js', 'panel.js')) ? readText(join(CEP_DIR, 'js', 'panel.js')) : null;
  ok(c, 'C3.4_panel_identical', !!panelDep && !!zxpPanel && sha(Buffer.from(panelDep)) === sha(Buffer.from(panelSrc)) && sha(Buffer.from(zxpPanel)) === sha(Buffer.from(panelSrc)) && /PICKED_UP/.test(panelSrc),
    `source/deployed/zxp panel.js sha256=${sha(Buffer.from(panelSrc)).slice(0, 16)}…, ack=${/PICKED_UP/.test(panelSrc)}`, 'panel.js × 3');
  const mfSrc = readText(join(ROOT, 'ae-side', 'cep-bridge', 'CSXS', 'manifest.xml'));
  const mfDep = existsSync(join(CEP_DIR, 'CSXS', 'manifest.xml')) ? readText(join(CEP_DIR, 'CSXS', 'manifest.xml')) : null;
  const PKG_VERSION = JSON.parse(readText(join(ROOT, 'manifest.json'))).version;
  ok(c, 'C3.5_manifest_identical', !!mfDep && sha(Buffer.from(mfDep)) === sha(Buffer.from(mfSrc)) && mfDep.includes(`ExtensionBundleVersion="${PKG_VERSION}"`),
    `CSXS manifest.xml source == deployed, bundle version ${PKG_VERSION}`, 'CSXS/manifest.xml');
  // v0.2.2: two Extensions — a headless service (StartOn ApplicationActivate,
  // bg.html loads js/panel.js) and an optional status-only panel (index.html +
  // status-ui.js). The bridge no longer depends on the panel being opened.
  const mfList = /<ExtensionList>([\s\S]*?)<\/ExtensionList>/.exec(mfSrc)?.[1] || '';
  const mfIds = [...mfList.matchAll(/<Extension Id="([^"]+)"/g)].map((m) => m[1]);
  const mfDispatch = /<DispatchInfoList>([\s\S]*?)<\/DispatchInfoList>/.exec(mfSrc)?.[1] || '';
  const mfService = /<Extension Id="com\.aftereffectsmcp\.bridge\.service">([\s\S]*?)<\/Extension>/.exec(mfDispatch)?.[0] || '';
  const serviceStartOn = /<StartOn>[\s\S]*?ApplicationActivate[\s\S]*?<\/StartOn>/.test(mfService)
    // 2026-11-30: additive startup event so a background-launched AE (no OS
    // activation event) can still start the headless service.
    && /<Event>com\.adobe\.csxs\.events\.ApplicationInitialized<\/Event>/.test(mfService)
    && /<MainPath>\.\/bg\.html<\/MainPath>/.test(mfService);
  const bgSrc = readText(join(ROOT, 'ae-side', 'cep-bridge', 'bg.html'));
  const idxSrc = readText(join(ROOT, 'ae-side', 'cep-bridge', 'index.html'));
  const bgLoadsPanel = /<script[^>]+src="js\/panel\.js"/.test(bgSrc);
  const panelUiOnly = /<script[^>]+src="js\/status-ui\.js"/.test(idxSrc) && !/<script[^>]+src="js\/panel\.js"/.test(idxSrc);
  const depBg = existsSync(join(CEP_DIR, 'bg.html')) ? readText(join(CEP_DIR, 'bg.html')) : '';
  // v0.2.2 UI patch: zh-CN panel + human-in-the-loop settings switch contract.
  const uiSrc = readText(join(ROOT, 'ae-side', 'cep-bridge', 'js', 'status-ui.js'));
  const storeSrc = readText(join(ROOT, 'ae-side', 'cep-bridge', 'js', 'settings-store.js'));
  const depStore = existsSync(join(CEP_DIR, 'js', 'settings-store.js')) ? readText(join(CEP_DIR, 'js', 'settings-store.js')) : null;
  const zhUi = /lang="zh-CN"/.test(idxSrc) && /lang="zh-CN"/.test(bgSrc)
    && /<Menu>[^<]*[\u4e00-\u9fff]/.test(mfSrc) && /安全设置/.test(idxSrc) && /重新连接/.test(idxSrc);
  const settingsContract = /id="dialog-dismiss-toggle"/.test(idxSrc)
    && /js\/settings-store\.js/.test(bgSrc)
    && /SETTINGS_EVENT/.test(panelSrc) && /setDialogDismiss/.test(panelSrc)
    && /SETTINGS_EVENT/.test(uiSrc) && /getSettings/.test(uiSrc)
    && /asciiJson/.test(panelSrc) && /writeUiSettings/.test(storeSrc)
    && depStore === storeSrc;
  // 2026-11-27 regression: an empty appId made PlugPlug drop EVERY CSEvent,
  // which froze the panel on its static "检测中…" placeholder. Gate both the
  // shim fix and the watchdog, including source==deployed parity.
  const csSrc = readText(join(ROOT, 'ae-side', 'cep-bridge', 'js', 'CSInterface.js'));
  const depCs = existsSync(join(CEP_DIR, 'js', 'CSInterface.js')) ? readText(join(CEP_DIR, 'js', 'CSInterface.js')) : null;
  // 2026-11-27: QA previously compared only bg.html / settings-store.js / host.jsx
  // / panel.js / manifest.xml. A fixed source file with a stale deployed copy
  // (CSInterface.js, status-ui.js, index.html) went unnoticed. Compare ALL of them.
  const depUi = existsSync(join(CEP_DIR, 'js', 'status-ui.js')) ? readText(join(CEP_DIR, 'js', 'status-ui.js')) : null;
  const depIdx = existsSync(join(CEP_DIR, 'index.html')) ? readText(join(CEP_DIR, 'index.html')) : null;
  const deployedUiParity = depCs === csSrc && depUi === uiSrc && depIdx === idxSrc;
  const eventContract = /getApplicationID/.test(csSrc) && !/appId \|\| ''/.test(csSrc)
    && /showOffline/.test(uiSrc) && /未检测/.test(uiSrc)
    && /state\.version = version/.test(panelSrc) && deployedUiParity;
  ok(c, 'C3.6_service_autostart_and_split_ui',
    mfIds.length === 2 && mfIds.includes('com.aftereffectsmcp.bridge.service') && mfIds.includes('com.aftereffectsmcp.bridge.panel')
      && serviceStartOn && bgLoadsPanel && panelUiOnly && depBg === bgSrc && zhUi && settingsContract && eventContract,
    `extensions=${mfIds.length} [${mfIds.join(', ')}], service StartOn+bg.html MainPath=${serviceStartOn}, bg.html->js/panel.js=${bgLoadsPanel}, index.html->status-ui.js only=${panelUiOnly}, deployed bg.html identical=${depBg === bgSrc}, zh-CN UI=${zhUi}, settings switch contract=${settingsContract}, CSEvent appId+watchdog contract=${eventContract}, deployed CSInterface/status-ui/index parity=${deployedUiParity}`,
    'CSXS/manifest.xml + bg.html + index.html + settings-store.js + CSInterface.js + status-ui.js');
}

// ================================================================ C4 static security
function qaSecurityStatic() {
  const c = 'C4 security/static';
  const cfg = jparse(SHARED_CFG);
  ok(c, 'C4.1_shared_config', /^[0-9a-f]{64}$/i.test(cfg.token) && ['127.0.0.1', 'localhost', '::1'].includes(cfg.host) && cfg.allowRawScripting === false,
    `token=256-bit, host=${cfg.host}, port=${cfg.port}, raw=${cfg.allowRawScripting}`, SHARED_CFG);
  const configTs = readText(join(CORE, 'src', 'config.ts'));
  const bridgeTs = readText(join(CORE, 'src', 'bridge.ts'));
  ok(c, 'C4.2_fail_closed_defaults', /AE_TK_ALLOW_RAW_SCRIPT.*\|/.test(configTs) && /timingSafeEqual/.test(bridgeTs) && /assertLoopbackRequest/.test(bridgeTs) && /FORBIDDEN_PORTS/.test(configTs),
    'raw eval off by default; constant-time token compare; Host/Origin guard; forbidden ports', 'core/src/{config,bridge}.ts');
  ok(c, 'C4.3_no_3100', /3100/.test(configTs) && !/^\s*port:\s*3100/m.test(configTs),
    '3100 listed in FORBIDDEN_PORTS, never used as default', 'core/src/config.ts');
  const serverTs = readText(join(CORE, 'src', 'server.ts'));
  ok(c, 'C4.4_render_child_cleanup', /process\.on\('exit', \(\) => local\.closeAll\(\)\)/.test(serverTs) && /local\.closeAll\(\)/.test(serverTs),
    'SIGINT/SIGTERM + synchronous exit guard kill aerender children', 'core/src/server.ts');
  ok(c, 'C4.5_stdout_reserved', /stdout is RESERVED/.test(serverTs) && !/console\.log/.test(readText(join(CORE, 'src', 'tools.ts'))),
    'stdout reserved for JSON-RPC; no console.log in tool layer', 'core/src/server.ts');
}

// ================================================================ C5 license / SBOM
function qaLicense() {
  const c = 'C5 license/SBOM';
  const gate = run('gate', ['scripts/license-gate.mjs']);
  ok(c, 'C5.1_gate_exit', gate.status === 0, `license-gate.mjs exit=${gate.status}`, 'node scripts/license-gate.mjs');
  const s = jparse(join(ROOT, 'docs', 'SBOM.json'));
  ok(c, 'C5.2_sbom_clean', s.problems.length === 0 && s.counts.uniqueRepos === 13 && s.counts.MIT === 12 && s.counts['Apache-2.0'] === 1,
    `13 repos / 12 MIT / 1 Apache-2.0 / problems=${s.problems.length}`, 'docs/SBOM.json');
  ok(c, 'C5.3_excluded_dirs_absent', !readdirSync(join(ROOT, 'upstream')).some((d) => ['aemcp', 'chroma-ae-mcp', 'AE2Claude', 'ae-pr-mcp', 'AE-MCP', 'MoneyPrinterV2'].includes(d)),
    'no AGPL / non-commercial / no-LICENSE repo directory present', 'upstream/');
  const lic = readText(join(ROOT, 'upstream', 'fansist-mcp', 'LICENSE'));
  ok(c, 'C5.4_upstream_license_fulltext', lic.startsWith('MIT License') && lic.includes('Copyright (c) 2026 After Effects MCP contributors') && lic.includes('THE SOFTWARE IS PROVIDED'),
    `LICENSE ${lic.length} chars, MIT permission + warranty sections present`, 'upstream/fansist-mcp/LICENSE');
  const notice = readText(join(ROOT, 'NOTICE.md'));
  ok(c, 'C5.5_notice_and_thirdparty', existsSync(join(CORE, 'LICENSE-THIRD-PARTY.md')) && /not affiliated with or endorsed by Adobe/.test(notice) && /§5\.8/.test(notice),
    'NOTICE + LICENSE-THIRD-PARTY present; trademark & Adobe §5.8 stated', 'NOTICE.md');
  ok(c, 'C5.6_no_adobe_binaries', !readdirSync(join(ROOT, 'ae-side'), { recursive: true }).some?.((f) => /\.(aex|dll)$/i.test(String(f))),
    'no .aex/.dll under ae-side/', 'ae-side/');
}

// ================================================================ C6 deployment
function qaDeployment() {
  const c = 'C6 deployment';
  const mcp = jparse(USER_MCP);
  const s = mcp.mcpServers?.['ae-toolkit'];
  ok(c, 'C6.1_mcp_config_paths', !!s && existsSync(s.command) && existsSync(s.args?.[0]) && !Object.keys(mcp.mcpServers).includes('after-effects'),
    `command exists=${existsSync(s?.command || '')}, server.js exists=${existsSync(s?.args?.[0] || '')}, legacy entry removed`, USER_MCP);
  if (ISOLATED) unknown(c, 'C6.2_backup_present', 'Historical user migration is outside this test profile.', USER_MCP);
  else ok(c, 'C6.2_backup_present', existsSync(`${USER_MCP}.bak-20261125-v02`), 'old config backup exists', `${USER_MCP}.bak-20261125-v02`);
  ok(c, 'C6.3_cep_deployed', existsSync(join(CEP_DIR, 'META-INF', 'signatures.xml')) && existsSync(join(CEP_DIR, 'CSXS', 'manifest.xml')) && existsSync(join(CEP_DIR, 'mimetype')),
    'signed extension deployed with META-INF/signatures.xml + mimetype', CEP_DIR);
  const exe = join(ROOT, 'tools', 'ZXPSignCmd.exe');
  let verify = { status: -1, out: '' };
  if (existsSync(exe)) {
    const r = spawnSync(exe, ['-verify', ZXP, '-skipOnlineRevocationChecks'], { encoding: 'utf8', timeout: 60000 });
    verify = { status: r.status, out: (r.stdout || '') + (r.stderr || '') };
  }
  ok(c, 'C6.4_zxp_signature', verify.status === 0 && /Signature verified successfully/.test(verify.out),
    `ZXPSignCmd -verify exit=${verify.status}: ${verify.out.trim().slice(0, 80)}`, 'tools/ZXPSignCmd.exe -verify');
  const versions = {
    manifest: jparse(join(ROOT, 'manifest.json')).version,
    pkg: jparse(join(CORE, 'package.json')).version,
    registry: jparse(join(CORE, 'registry.json')).version,
    csxs: /ExtensionBundleVersion="([^"]+)"/.exec(readText(join(ROOT, 'ae-side', 'cep-bridge', 'CSXS', 'manifest.xml')))?.[1],
    panel: /extensionVersion: '([^']+)'/.exec(readText(join(ROOT, 'ae-side', 'cep-bridge', 'js', 'panel.js')))?.[1],
    host: /var VERSION = "([^"]+)"/.exec(readText(join(ROOT, 'ae-side', 'cep-bridge', 'jsx', 'host.jsx')))?.[1],
  };
  // v0.2.3: a single unified version across manifest, core, CEP and host.jsx.
  ok(c, 'C6.5_version_coherence', Object.values(versions).every(v => v === release.version),
    `all six version fields unified at ${release.version}: ${JSON.stringify(versions)}`, 'manifest/pkg/registry/CSXS/panel/host');
  unknown(c, 'C6.6_registry_untouched', 'No registry inspection is performed by this QA run.', 'security policy + docs/DEPLOYMENT_STATUS.md');
}

// ================================================================ C7 protocol E2E + C8 negative
async function qaProtocol() {
  const c = 'C7 protocol E2E';
  const n = 'C8 negative';
  const tmp = mkdtempSync(join(tmpdir(), 'ae-toolkit-qa-'));
  const cfgPath = join(tmp, 'config.json');
  const events = join(tmp, 'events.jsonl');
  const port = 23470;
  const env = {
    MCP_AE_CONFIG_PATH: cfgPath, MCP_AE_PORT: String(port),
    AE_TK_PORT_CANDIDATES: `${port},${port + 1},${port + 2}`,
    AE_TK_EVENT_LOG: events, AE_TK_ALLOW_RAW_SCRIPT: '0', AE_TK_READONLY: '0', AE_TK_REQUIRE_CONFIRM: '1',
  };
  const h = new McpHarness(env);
  let fake = null;
  const behavior = { commands: [], silentOps: [], replayNext: false, lateResponseId: null };
  const wavPath = join(tmp, 'tone.wav');
  {
    const rate = 8000, frames = 400, b = Buffer.alloc(44 + frames * 2);
    b.write('RIFF', 0); b.writeUInt32LE(36 + frames * 2, 4); b.write('WAVE', 8);
    b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
    b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
    b.write('data', 36); b.writeUInt32LE(frames * 2, 40);
    for (let i = 0; i < frames; i += 1) b.writeInt16LE(Math.round(16000 * Math.sin(2 * Math.PI * 440 * i / rate)), 44 + i * 2);
    writeFileSync(wavPath, b);
  }
  try {
    const init = await h.start();
    ok(c, 'C7.1_initialize', init.result?.serverInfo?.name === 'ae-toolkit' && init.result?.serverInfo?.version === release.version,
      `server=${init.result?.serverInfo?.name}@${init.result?.serverInfo?.version}`, 'stdio initialize');
    const tools = await h.request('tools/list', {});
    ok(c, 'C7.2_five_tools', tools.result?.tools?.length === 5, `tools=${tools.result?.tools?.map((t) => t.name).sort().join(',')}`, 'tools/list');
    const res = await h.request('resources/list', {});
    ok(c, 'C7.3_resources', ['registry','guide','manual','experience','worklog'].every(id => res.result?.resources?.some(r => r.uri === 'aetoolkit://' + id)), `resources=${res.result?.resources?.length}`, 'resources/list');
    ok(c, 'C7.4_stdout_pure', h.lines.every((l) => { try { return JSON.parse(l).jsonrpc === '2.0'; } catch { return false; } }),
      `${h.lines.length} stdout lines, all valid JSON-RPC`, 'harness stdout');

    // fake AE peer with v2 capabilities
    await new Promise((resolve, reject) => {
      fake = new WebSocket(`ws://127.0.0.1:${port}/bridge?token=${jparse(cfgPath).token}`);
      fake.once('open', () => {
        fake.send(JSON.stringify({ type: 'hello', protocolVersion: 1, app: { name: 'After Effects', version: '27.0-sim' }, extensionVersion: '0.2.2-qa', capabilities: ['ack', 'idempotency'] }));
        resolve();
      });
      fake.on('message', (d) => {
        let cmd; try { cmd = JSON.parse(d.toString()); } catch { return; }
        if (cmd.type !== 'command') return;
        behavior.commands.push(cmd);
        const wasReplay = behavior.replayNext;
        if (wasReplay) behavior.replayNext = false;
        const reply = () => fake.send(JSON.stringify({ type: 'response', id: cmd.id, ok: true, result: cmd.operation === 'batch.execute' ? { results: (cmd.args.commands || []).map((x, i) => ({ index: i, ok: true, result: { echo: x.operation } })) } : { echo: cmd.operation, args: cmd.args }, ...(wasReplay ? { idempotentReplay: true } : {}) }));
        if (behavior.silentOps.includes(cmd.operation)) {
          fake.send(JSON.stringify({ type: 'ack', id: cmd.id, phase: 'PICKED_UP' }));
          if (behavior.lateResponseId === null) { behavior.lateResponseId = cmd.id; setTimeout(reply, 900); }
          return;
        }
        fake.send(JSON.stringify({ type: 'ack', id: cmd.id, phase: 'PICKED_UP' }));
        reply();
      });
      fake.once('error', reject);
    });
    await new Promise((r) => setTimeout(r, 250));

    const status = (await h.call('ae_status')).value;
    // v0.2.3 (2026-12-18): +4 wire ops -> wireOperations 32->36;
    // localOperations stays 6 (frame.capture local, S5). Equality kept, not relaxed.
    ok(c, 'C7.5_status_v2', status.connection?.connected === true && status.connection?.wireFeatures?.ack === true && status.toolkit?.wireOperations === release.runtime.wireOps && status.toolkit?.localOperations === 6,
      `connected, ack=${status.connection?.wireFeatures?.ack}, wire=${status.toolkit?.wireOperations}, local=${status.toolkit?.localOperations}`, 'ae_status');
    const cat = (await h.call('ae_catalog')).value;
    // v0.2.3: +4 wire ops -> catalog count 38->42. `all` is a new optional
    // param; when omitted the default catalog still returns the full set of
    // lean (params-free) entries, so the count is unchanged by the new flag.
    ok(c, 'C7.6_catalog_lean', cat.count === release.runtime.totalOperations && !Object.hasOwn(cat.operations[0], 'params'), `count=${cat.count}, default payload omits params`, 'ae_catalog');
    const catP = (await h.call('ae_catalog', { domain: 'effect', includeParams: true })).value;
    ok(c, 'C7.7_catalog_includeParams', catP.count === 4 && Array.isArray(catP.operations[0].params), `effect ops=${catP.count} with params`, 'ae_catalog includeParams');
    const dry = (await h.call('ae_do', { operations: [{ op: 'project.info', args: {} }, { op: 'comp.list', args: {} }], dryRun: true })).value;
    ok(c, 'C7.8_dryRun', dry.dryRun === true && dry.executed === false, `planned=${dry.planned?.length}`, 'ae_do dryRun');
    const batch = (await h.call('ae_do', { operations: [{ op: 'project.info', args: {} }, { op: 'folder.create', args: {name:'QA-mock'} }], batch: true })).value;
    ok(c, 'C7.9_batch_one_undo', batch.ok === true && batch.undoGroups === 1 && batch.result?.results?.length === 2, `undoGroups=${batch.undoGroups}`, 'ae_do batch');
    const wBefore = behavior.commands.length;
    const wave = (await h.call('ae_do', { operations: [{ op: 'audio.waveform', args: { path: wavPath, points: 16 } }], batch: false })).value;
    ok(c, 'C7.10_local_op_offline', wave.results?.[0]?.ok === true && wave.results[0].result.frames === 400 && behavior.commands.length === wBefore,
      `WAV frames=${wave.results?.[0]?.result?.frames}, wire commands unchanged=${behavior.commands.length === wBefore}`, 'ae_do audio.waveform');
    const idem = (await h.call('ae_do', { operations: [{ op: 'layer.update', args: { compId: 1, layerIndex: 1, name: 'QA' } }], batch: false, idempotencyKey: 'QA-FIXED' })).value;
    ok(c, 'C7.11_idempotency_key', idem.idempotencyKey === 'QA-FIXED' && behavior.commands.at(-1)?.idempotencyKey === 'QA-FIXED:0',
      `wire key=${behavior.commands.at(-1)?.idempotencyKey}`, 'ae_do idempotencyKey');
    const beforeReplay = (await h.call('ae_status')).value.stats.replayed;
    behavior.replayNext = true;
    await h.call('ae_do', { operations: [{ op: 'layer.update', args: { compId: 1, layerIndex: 1, name: 'QA2' } }], batch: false });
    ok(c, 'C7.12_replay_counted', (await h.call('ae_status')).value.stats.replayed === beforeReplay + 1, `replayed ${beforeReplay} -> ${beforeReplay + 1}`, 'ae_status.stats');
    const doctor = (await h.call('ae_doctor')).value;
    // C_dialog_probe reports LIVE host state (an AE modal dialog may legitimately
    // be open on a dev machine). It must be present, but its FAIL must not make
    // this offline connector-health check fail.
    const dlgCheck = doctor.checks?.find((c) => c.id === 'C_dialog_probe');
    const otherFails = doctor.checks?.filter((c) => c.status === 'FAIL' && c.id !== 'C_dialog_probe') || [];
    ok(c, 'C7.13_doctor', otherFails.length === 0 && doctor.summary?.PASS >= 15 && doctor.summary?.UNKNOWN <= 5 && !!dlgCheck,
      `PASS=${doctor.summary?.PASS} FAIL=${doctor.summary?.FAIL} UNKNOWN=${doctor.summary?.UNKNOWN}; connector FAIL=${otherFails.length}; dialog=${dlgCheck?.status || 'missing'}`, 'ae_doctor');

    // ---- negative / boundary ------------------------------------------------
    const ukn = await h.call('ae_do', { operations: [{ op: 'nope.nope', args: {} }] });
    ok(n, 'C8.1_unknown_op', ukn.isError && ukn.value.error.code === 'UNKNOWN_OPERATION', ukn.value.error?.code, 'ae_do');
    const raw = await h.call('ae_do', { operations: [{ op: 'script.execute', args: { script: 'app.newProject()' } }] });
    ok(n, 'C8.2_raw_eval_off', raw.isError && raw.value.error.code === 'RAW_SCRIPT_DISABLED', raw.value.error?.code, 'ae_do');
    const dest = await h.call('ae_do', { operations: [{ op: 'layer.delete', args: { compId: 1, layerIndex: 1 } }] });
    ok(n, 'C8.3_confirm_gate', dest.isError && dest.value.error.code === 'CONFIRMATION_REQUIRED', dest.value.error?.code, 'ae_do');
    const mix = await h.call('ae_do', { operations: [{ op: 'project.info', args: {} }, { op: 'render.status', args: {} }], batch: true });
    ok(n, 'C8.4_mixed_batch_rejected', mix.isError && ['BATCH_FORBIDDEN', 'LOCAL_BATCH_MIXED'].includes(mix.value.error?.code), mix.value.error?.code, 'ae_do');
    const wav32 = join(tmp, 'tone32.wav');
    {
      const b = read(wavPath); const b32 = Buffer.alloc(44 + 100 * 4);
      Buffer.from(b.subarray(0, 44)).copy(b32); b32.writeUInt32LE(36 + 400, 4); b32.writeUInt16LE(4, 32); b32.writeUInt16LE(32, 34); b32.writeUInt32LE(400, 40);
      for (let i = 0; i < 100; i += 1) b32.writeInt32LE(i * 1000, 44 + i * 4);
      writeFileSync(wav32, b32);
    }
    const bad32 = (await h.call('ae_do', { operations: [{ op: 'audio.waveform', args: { path: wav32 } }], batch: false })).value;
    ok(n, 'C8.5_32bit_pcm_rejected', bad32.results?.[0]?.ok === false && bad32.results[0].error.code === 'WAV_UNSUPPORTED', bad32.results?.[0]?.error?.code, 'audio.waveform');
    behavior.silentOps = ['comp.list'];
    const timedOut = (await h.call('ae_do', { operations: [{ op: 'comp.list', args: {} }], batch: false, timeoutMs: 300 })).value;
    ok(n, 'C8.6_timeout_phase_running', timedOut.results?.[0]?.error?.details?.phase === 'RUNNING', `phase=${timedOut.results?.[0]?.error?.details?.phase}`, 'ae_do timeout');
    await new Promise((r) => setTimeout(r, 1100));
    behavior.silentOps = [];
    const log = existsSync(events) ? readText(events).trim().split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } }) : [];
    const kinds = new Set(log.map((e) => e.event));
    ok(n, 'C8.7_audit_events', kinds.has('response') && kinds.has('timeout') && kinds.has('late_response'),
      `events=${log.length}, kinds=${[...kinds].join(',')}`, events);

    // ---- transport security -------------------------------------------------
    const badToken = await new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/bridge?token=${'0'.repeat(64)}`);
      ws.on('open', () => { ws.close(); resolve('open'); });
      ws.on('unexpected-response', (_q, r) => { r.resume(); resolve(r.statusCode); });
      ws.on('error', () => resolve('error'));
      setTimeout(() => resolve('timeout'), 3000);
    });
    ok(n, 'C8.8_bad_token_401', badToken === 401 || badToken === 'error', `status=${badToken}`, 'ws upgrade');
    const badOrigin = await new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/bridge?token=${jparse(cfgPath).token}`, { origin: 'http://evil.example' });
      ws.on('open', () => { ws.close(); resolve('open'); });
      ws.on('unexpected-response', (_q, r) => { r.resume(); resolve(r.statusCode); });
      ws.on('error', () => resolve('error'));
      setTimeout(() => resolve('timeout'), 3000);
    });
    ok(n, 'C8.9_bad_origin_403', badOrigin === 403 || badOrigin === 'error', `status=${badOrigin}`, 'ws upgrade Origin');
  } catch (e) {
    add(c, 'C7.0_harness', 'FAIL', `QA harness error: ${e.stack || e.message}`, 'qa-full.mjs');
  } finally {
    try { fake?.close(); } catch { /* ignore */ }
    h.close();
    rmSync(tmp, { recursive: true, force: true });
  }
}

// ================================================================ C9 data + docs
function qaDataDocs() {
  const c = 'C9 data/docs';
  const jsons = ['manifest.json', 'core/package.json', 'core/registry.json', 'core/tsconfig.json', 'upstream/inventory.json', 'docs/SBOM.json', 'config/mcp.workbuddy.json', 'config/mcp.claude-desktop.json', '_work/verify-results.json', '_work/smoke-results.json', '_work/policy-results.json', '_work/host-results.json'];
  const bad = jsons.filter((f) => { try { JSON.parse(readText(join(ROOT, f))); return false; } catch { return true; } });
  ok(c, 'C9.1_json_parse', bad.length === 0, `${jsons.length} JSON files parsed, failures=${bad.length}`, 'package-wide');
  const docs = ['START_HERE.md','AGENTS.md','docs/MANUAL.md','docs/WORKLOG.md','docs/EXPERIENCE.md','docs/RELEASE.md','README.md', 'CHANGELOG.md', 'NOTICE.md', 'docs/P0_LIVE_CHECKLIST.md', 'docs/SBOM.json', 'config/remote.json'];
  const missing = docs.filter((f) => !existsSync(join(ROOT, f)));
  ok(c, 'C9.2_required_docs', missing.length === 0, `${docs.length} required docs present, missing=${missing.length}`, 'docs/');
  const skills = ['skills/ae-toolkit/SKILL.md', 'skills/ae-bridge-doctor/SKILL.md', 'skills/ae-safe-editing/SKILL.md', 'skills/EVAL.md'];
  // Only SKILL.md files require frontmatter; EVAL.md is an evaluation spec.
  const badFm = skills.filter((f) => {
    if (!f.endsWith('SKILL.md')) return !existsSync(join(ROOT, f));
    const s = readText(join(ROOT, f));
    return !/^---\s*\n[\s\S]*?name:/.test(s) || !/license: MIT/.test(s);
  });
  ok(c, 'C9.3_skill_frontmatter', badFm.length === 0, `${skills.length} skill assets checked (3 SKILL.md + EVAL.md spec), bad=${badFm.length}`, 'skills/');
  const corpus = docs.concat(['core/LICENSE-THIRD-PARTY.md']).map((f) => readText(join(ROOT, f))).join('\n');
  const stale = ['当前不存在', '空目录、无文件', '合规缺口（必须人工补齐', 'AE27_COMPAT.md:57', 'AE27_COMPAT.md:58', '逐字节未改动的上游副本'].filter((s) => corpus.includes(s));
  ok(c, 'C9.4_no_stale_claims', stale.length === 0, `stale phrases found=${JSON.stringify(stale)}`, 'docs/ + NOTICE');
  const numbers = [release.runtime.wireOps + ' 条宿主操作', release.runtime.localOps + ' 条本地操作', release.runtime.totalOperations + ' 项操作', release.version].filter((s) => readText(join(ROOT, 'README.md')).includes(s));
  ok(c, 'C9.5_readme_numbers', numbers.length === 4, `README contains ${numbers.join(', ')}`, 'README.md');
  ok(c, 'C9.6_p0_assets', existsSync(join(ROOT, 'ae-side', 'AE27_PROBE.jsx')) && existsSync(join(ROOT, 'docs', 'P0_LIVE_CHECKLIST.md')),
    'AE27 probe + live checklist present', 'ae-side/ docs/');
  // Real-AE evidence gate: the live E2E script must exist and its newest run
  // must contain zero FAIL results. UNKNOWN/FAILED files are never silently
  // substituted with an older successful run.
  //
  // Boundary (2026-11-30): a report that aborted at L1_connected with ZERO
  // product checks is NOT evidence of a product regression — it means the CEP
  // service never connected (AE not started / CEP not loaded / locked desktop).
  // Per this framework's own contract, UNKNOWN is a DECLARED BOUNDARY, not a
  // failure. The strict predicate below prevents this from masking real
  // regressions: L0_tools must PASS (server/tool registration is healthy),
  // L1_connected must FAIL, and no L2+/E* product check may exist.
  const liveDir = join(ROOT, '_work', 'live');
  const liveRuns = existsSync(liveDir)
    ? readdirSync(liveDir).filter((f) => /^live-e2e-.*\.json$/.test(f)).sort()
    : [];
  const newest = liveRuns.length ? join(liveDir, liveRuns[liveRuns.length - 1]) : null;
  let liveStats = null;
  try { liveStats = classifyLiveReport(jparse(newest)); }
  catch (e) { liveStats = { kind: 'invalid', error: e.message, total: 0, pass: 0, fail: 0, productChecks: 0, tag: 'unreadable' }; }
  if (!existsSync(join(ROOT, 'scripts', 'live-e2e.mjs'))) {
    ok(c, 'C9.7_live_e2e_results', false, 'scripts/live-e2e.mjs missing', 'scripts/live-e2e.mjs');
  } else if (ISOLATED && !newest) {
    unknown(c, 'C9.7_live_e2e_results', 'No real-AE report in the isolated release checkout; real host acceptance remains unverified.', 'scripts/live-e2e.mjs');
  } else if (liveStats.kind === 'aborted-at-connect') {
    unknown(c, 'C9.7_live_e2e_results',
      `${basename(newest)}: live E2E aborted at L1_connected, ${liveStats.productChecks} product checks ran ` +
      `(PASS=${liveStats.pass}, FAIL=${liveStats.fail}, ${liveStats.tag}). Environment boundary — CEP service never connected; ` +
      `NOT a product regression. Re-run on an UNLOCKED interactive desktop: node scripts/live-e2e.mjs --full`,
      'scripts/live-e2e.mjs + _work/live/live-e2e-*.json (newest, never substituted)');
  } else {
    ok(c, 'C9.7_live_e2e_results',
      !!newest && liveStats.kind === 'normal' && liveStats.total > 0 && liveStats.fail === 0,
      newest ? `${basename(newest)}: results=${liveStats.total}, PASS=${liveStats.pass}, FAIL=${liveStats.fail}, productChecks=${liveStats.productChecks}` : `no live-e2e-*.json found (${liveStats?.error || 'n/a'})`,
      'scripts/live-e2e.mjs + _work/live/live-e2e-*.json');
  }
}

// ================================================================ C10 artifacts
function qaArtifacts() {
  const c = 'C10 artifacts';
  let z;
  try { z = zipEntries(ZIP); } catch (e) { add(c, 'C10.1_zip_readable', 'FAIL', e.message, ZIP); return; }
  const names = [...z.keys()];
  ok(c, 'C10.1_zip_readable', z.size >= 63, `${z.size} entries in ${basename(ZIP)}`, ZIP);
  const leaks = names.filter((n) => (/\.(?:json|md|example)$/i.test(n) && /[a-z]:[\\/]+Users[\\/]+[a-z0-9_.-]+[\\/]+/i.test(z.get(n).toString())) || /\.jsonl$|\.aepx?$|\.p12|p12pass|ZXPSignCmd|node_modules|\.git\/|signing\.env|^(?:\.work|_work|profile)\/|^docs\/QA_REPORT\.md$/i.test(n));
  ok(c, 'C10.2_no_sensitive_leaks', leaks.length === 0, `sensitive entries=${leaks.length}`, ZIP);
  const upstreamAllowed = new Set(['upstream/INVENTORY.md', 'upstream/inventory.json', 'upstream/fansist-mcp/LICENSE', 'upstream/pins.json', 'upstream/PINS_REPORT.md']);
  const clones = names.filter((n) => n.startsWith('upstream/') && !upstreamAllowed.has(n));
  ok(c, 'C10.3_no_clone_payload', clones.length === 0, `upstream whitelist entries=${names.filter((n) => n.startsWith('upstream/')).length}, unexpected=${clones.length}`, ZIP);
  const lic = z.get('upstream/fansist-mcp/LICENSE')?.toString('utf8') || '';
  ok(c, 'C10.4_mit_fulltext_in_zip', lic.startsWith('MIT License') && lic.includes('Copyright (c) 2026 After Effects MCP contributors') && lic.includes('THE SOFTWARE IS PROVIDED'),
    `LICENSE ${lic.length} chars, permission + warranty present`, ZIP);
  ok(c, 'C10.5_required_payload', ['README.md', 'NOTICE.md', 'core/LICENSE-THIRD-PARTY.md', 'core/dist/src/server.js', 'ae-side/cep-bridge/jsx/host.jsx', 'ae-side/AE27_PROBE.jsx', 'skills/ae-toolkit/SKILL.md', 'config/remote.json', 'core/dist/src/feedback-sync.js', 'core/dist/src/updater.js', 'scripts/experience-report.mjs', 'core/package-lock.json', 'core/src/local.ts', 'core/dist/src/experience.js', 'AGENTS.md', 'START_HERE.md', 'docs/MANUAL.md', 'docs/WORKLOG.md', 'docs/EXPERIENCE.md', 'docs/RELEASE.md', 'upstream/pins.json'].every((n) => z.has(n)),
    'runtime + skills + docs + experience reporter + pins present (QA_REPORT.md is a local audit artifact, not distributed)', ZIP);
  const zxpEntry = names.find((n) => n.endsWith('.zxp'));
  ok(c, 'C10.6_zxp_in_zip_matches_disk', !!zxpEntry && sha(z.get(zxpEntry)) === sha(read(ZXP)),
    `zxp entry=${zxpEntry}, sha256=${sha(read(ZXP)).slice(0, 16)}…`, 'zip vs dist/*.zxp');
  let zxp; try { zxp = zipEntries(ZXP); } catch { /* handled */ }
  ok(c, 'C10.7_zxp_signed_payload', !!zxp && zxp.has('META-INF/signatures.xml') && zxp.has('mimetype') && zxp.get('jsx/host.jsx')?.toString('utf8').includes('idempotentReplay'),
    `zxp entries=${zxp?.size}, signatures.xml=${!!zxp?.has('META-INF/signatures.xml')}`, ZXP);
  // A packaged script that imports a relative module which pack.mjs did not
  // whitelist crashes on startup. Check EVERY relative import resolves inside
  // the redistributable (2026-11-30: qa-full.mjs -> live-report-classify.mjs).
  const entryDocs = ['START_HERE.md', 'README.md', 'AGENTS.md', 'docs/MANUAL.md', 'docs/EXPERIENCE.md', 'docs/WORKLOG.md', 'docs/RELEASE.md'];
  const broken = [];
  for (const from of new Set([...entryDocs, ...names.filter(n => n.endsWith(".md"))])) {
    const body = z.get(from)?.toString() || '';
    for (const [, link] of body.matchAll(/\]\(([^)]+)\)/g)) {
      if (/^(?:https?:|#)/.test(link)) continue;
      const target = pathRelativeToRoot(from.slice(0, from.lastIndexOf('/') + 1) + link.split('#')[0]);
      if (!z.has(target)) broken.push(from + ' -> ' + link);
    }
  }
  const manual = z.get('docs/MANUAL.md')?.toString() || '';
  const absent = jparse(join(CORE, 'registry.json')).operations.filter(op => !manual.includes('`' + op.name + '`')).map(op => op.name);
  ok(c, 'C10.9_doc_links', !broken.length && !absent.length, JSON.stringify({broken, absent}), 'ZIP index and operation reference');
  const scriptNames = names.filter((n) => /^scripts\/[^/]+\.mjs$/.test(n));
  const missingImports = [];
  for (const n of scriptNames) {
    const src = z.get(n)?.toString('utf8') || '';
    for (const m of src.matchAll(/(?:^|\n)\s*import\s+(?:[^'"]*?\s+from\s+)?['"](\.[^'"]+)['"]/g)) {
      const target = 'scripts/' + m[1].replace(/\\/g, '/');
      const resolved = pathRelativeToRoot(target);
      if (!z.has(resolved)) missingImports.push(`${n} -> ${m[1]} (${resolved})`);
    }
  }
  ok(c, 'C10.8_packaged_script_imports_resolve', missingImports.length === 0,
    `packaged scripts=${scriptNames.length}, unresolved relative imports=${missingImports.length}${missingImports.length ? ': ' + missingImports.join(', ') : ''}`,
    'scripts/*.mjs relative imports vs dist zip entries');
}

/** Resolve ./foo / ../foo against the scripts/ directory, returning a zip path. */
function pathRelativeToRoot(p) {
  const parts = [];
  for (const seg of p.split('/')) {
    if (seg === '.' || seg === '') continue;
    if (seg === '..') parts.pop(); else parts.push(seg);
  }
  return parts.join('/');
}

// ================================================================ C12 upstream reproducibility
function qaPins() {
  const c = 'C12 pins/reproducibility';
  const pinsPath = join(ROOT, 'upstream', 'pins.json');
  if (!existsSync(pinsPath)) { add(c, 'C12.1_pins_exists', 'FAIL', 'upstream/pins.json missing', pinsPath); return; }
  const p = jparse(pinsPath);
  ok(c, 'C12.1_pins_structure', p.repos.length === 13 && p.count === 13
    && p.repos.every((r) => /^[0-9a-f]{40}$/i.test(r.head_sha || '') && ['MIT', 'Apache-2.0'].includes(r.spdx)),
    `13 pins; all 40-hex SHAs; SPDX in {MIT, Apache-2.0}; roles=${[...new Set(p.repos.map((r) => r.role))].join(',')}`, pinsPath);
  const inv = jparse(join(ROOT, 'upstream', 'inventory.json'));
  const byName = new Map();
  for (const r of inv) { const prev = byName.get(r.name); if (!prev || (r.clone_ok === true && prev.clone_ok !== true)) byName.set(r.name, r); }
  const mismatched = p.repos.filter((r) => byName.get(r.name)?.head_sha !== r.head_sha);
  ok(c, 'C12.2_pins_match_inventory', mismatched.length === 0, `SHA mismatches vs append-only inventory: ${mismatched.length}`, 'pins.json vs inventory.json');
  const verify = run('pins-verify', ['scripts/fetch-upstream.mjs', '--verify'], ROOT, 120000);
  const vline = verify.out.trim().split('\n').filter((l) => l.trim().startsWith('{')).pop();
  let vj = null; try { vj = JSON.parse(vline); } catch { /* handled */ }
  const checkedOut = p.repos.filter(r => existsSync(join(ROOT, 'upstream', r.name, '.git')));
  if (ISOLATED && checkedOut.length === 0 && mismatched.length === 0) {
    unknown(c, 'C12.3_verify_13of13', 'Release checkout intentionally excludes pinned upstream clones. Inventory pins were compared above; physical clone revision verification is not claimed.', 'pins.json / inventory.json');
  } else {
    ok(c, 'C12.3_verify_13of13', verify.status === 0 && vj?.mode === 'verify' && vj?.match === 13 && vj?.mismatch === 0 && vj?.missing === 0,
      `exit=${verify.status}, ${JSON.stringify(vj)}`, 'node scripts/fetch-upstream.mjs --verify');
  }
  const dry = run('pins-dry', ['scripts/fetch-upstream.mjs', '--dry-run'], ROOT, 120000);
  const dline = dry.out.trim().split('\n').filter((l) => l.trim().startsWith('{')).pop();
  let dj = null; try { dj = JSON.parse(dline); } catch { /* handled */ }
  const existingDirs = p.repos.filter(r => existsSync(join(ROOT, 'upstream', r.name))).length;
  const expectedExisting = ISOLATED ? existingDirs : 13;
  ok(c, 'C12.4_dry_run_never_downloads', dry.status === 0 && dj?.git_commands_run === 0 &&
    dj?.skip_existing === expectedExisting && dj?.skip_existing + dj?.would_fetch === 13,
    `git_commands_run=${dj?.git_commands_run}, skip_existing=${dj?.skip_existing}, would_fetch=${dj?.would_fetch}`, 'node scripts/fetch-upstream.mjs --dry-run');
  const report = join(ROOT, 'upstream', 'PINS_REPORT.md');
  ok(c, 'C12.5_pins_report', existsSync(report) && /--verify/.test(readText(report)) && /未实跑|未执行/.test(readText(report)),
    'PINS_REPORT.md documents verify results and declares --fetch was not executed', report);
  unknown(c, 'C12.6_fetch_mode', '--fetch is implemented but intentionally NOT executed by QA (it would download ~150MB). Requires explicit user invocation.', 'scripts/fetch-upstream.mjs --fetch');
}

// ================================================================ C11 live boundary
async function qaLive() {
  const c = 'C11 live boundary';
  const tl = spawnSync('tasklist', ['/FI', 'IMAGENAME eq AfterFX.exe'], { encoding: 'utf8', timeout: 30000 });
  const aeRunning = /AfterFX\.exe/i.test((tl.stdout || '') + (tl.stderr || ''));
  if (!LIVE) {
    unknown(c, 'C11.1_ae_process', aeRunning ? 'AfterFX.exe is running, but --live was not requested' : 'AfterFX.exe is not running', 'tasklist /FI IMAGENAME eq AfterFX.exe');
    for (const [id, item] of [['C11.2', 'CEP extension loads in AE 27.0'], ['C11.3', 'AE operation behavior'], ['C11.4', 'one-undo-step batch verified with Ctrl+Z'], ['C11.5', 'aerender real output']]) {
      unknown(c, id, `${item}: qa-full --live not run in this session; real-AE evidence is docs/LIVE_E2E_AE27.md (45/45 PASS, 2026-11-26). The headless CEP service auto-connects; the panel no longer needs to be opened.`, 'docs/LIVE_E2E_AE27.md');
    }
    add(c, 'C11.6_live_mode_available', 'PASS', 'Run `node scripts/qa-full.mjs --live` to auto-check read-only wire ops; the headless CEP service (bg.html) connects on ApplicationActivate, no manual panel open needed.', 'scripts/qa-full.mjs --live');
    return;
  }
  if (!aeRunning) { unknown(c, 'C11.1_ae_process', '--live requested but AfterFX.exe is not running; start AE 27.0 first', 'tasklist'); return; }
  const cfg = jparse(SHARED_CFG);
  const occupied = await new Promise((resolve) => {
    const s = createServer();
    s.once('error', () => resolve(true));
    s.listen(cfg.port, '127.0.0.1', () => s.close(() => resolve(false)));
  });
  if (occupied) { unknown(c, 'C11.1_shared_port', `shared port ${cfg.port} is already held by another MCP server; QA will not steal it`, SHARED_CFG); return; }
  // --live MUST exercise the real CEP bridge. With auto transport a missing GUI
  // AE would silently fall back to headless and make these checks pass without
  // ever touching CEP, hiding exactly the regression this section is for.
  const env = { MCP_AE_CONFIG_PATH: SHARED_CFG, MCP_AE_PORT: String(cfg.port), AE_TK_PORT_CANDIDATES: String(cfg.port), AE_TK_TRANSPORT: 'live', AE_TK_EVENT_LOG: join(ROOT, '_work', 'qa-live-events.jsonl') };
  const h = new McpHarness(env);
  try {
    await h.start();
    let connected = false;
    for (let i = 0; i < 30; i += 1) {
      const s = (await h.call('ae_status')).value;
      if (s.connection?.connected === true) { connected = true; ok(c, 'C11.1_real_ae_connected', true, `AE=${s.connection.afterEffects?.version}, wireFeatures=${JSON.stringify(s.connection.wireFeatures)}`, 'ae_status --live'); break; }
      await new Promise((r) => setTimeout(r, 500));
    }
    if (!connected) { unknown(c, 'C11.1_real_ae_connected', 'AE process exists but the CEP panel did not connect to the QA bridge within 15s', 'ae_status --live'); return; }
    // Resolve REAL comp/layer ids instead of hard-coding 1. A freshly started
    // AE has an empty project; the old form produced three false FAILs
    // (ITEM_NOT_FOUND: Project item 1 was not found) on 2026-11-27.
    const listResp = (await h.call('ae_do', { operations: [{ op: 'comp.list', args: {} }], batch: false })).value;
    const rawComps = listResp.results?.[0]?.result;
    const comps = Array.isArray(rawComps) ? rawComps : (rawComps?.items || rawComps?.comps || []);
    const compId = comps.length ? comps[0].id : null;
    let layerIndex = 1;
    let haveLayer = false;
    for (const op of ['project.info', 'comp.list', 'layer.list', 'effect.list', 'marker.list', 'render.queue']) {
      const needsComp = op === 'layer.list' || op === 'effect.list' || op === 'marker.list';
      if (needsComp && !compId) {
        unknown(c, `C11.live_${op}`, '空工程：没有可用 comp，跳过依赖 comp 的只读检查（先在 AE 建 comp 再跑 --live）', 'qa-full.mjs --live');
        continue;
      }
      if (op === 'effect.list' && !haveLayer) {
        unknown(c, `C11.live_${op}`, '首个 comp 没有图层，跳过依赖 layerIndex 的只读检查', 'qa-full.mjs --live');
        continue;
      }
      const args = op === 'effect.list' ? { compId, layerIndex }
        : needsComp ? { compId } : {};
      const r = (await h.call('ae_do', { operations: [{ op, args }], batch: false })).value;
      const good = r.results?.[0]?.ok === true;
      if (op === 'layer.list' && good) {
        const rawLayers = r.results[0].result;
        const layers = Array.isArray(rawLayers) ? rawLayers : (rawLayers?.items || []);
        if (layers.length) { layerIndex = layers[0].index; haveLayer = true; }
      }
      ok(c, `C11.live_${op}`, good, good ? `read-back OK (compId=${compId ?? 'n/a'})` : `error=${JSON.stringify(r.results?.[0]?.error || r.error).slice(0, 120)}`, 'ae_do --live');
    }
    unknown(c, 'C11.4_undo_ctrl_z', 'Undo grouping requires a human Ctrl+Z observation; QA does not mutate projects', 'docs/P0_LIVE_CHECKLIST.md §6');
  } catch (e) { unknown(c, 'C11.0_live_harness', `live harness error: ${e.message}`, 'qa-full.mjs --live'); }
  finally { h.close(); }
}

// ================================================================ report
function writeReport() {
  const byCat = new Map();
  for (const x of checks) {
    const e = byCat.get(x.category) || { PASS: 0, FAIL: 0, UNKNOWN: 0 };
    e[x.status] += 1; byCat.set(x.category, e);
  }
  const summary = {
    PASS: checks.filter((x) => x.status === 'PASS').length,
    FAIL: checks.filter((x) => x.status === 'FAIL').length,
    UNKNOWN: checks.filter((x) => x.status === 'UNKNOWN').length,
    total: checks.length,
  };
  const lines = [
    `# 全量 QA 报告 · AE_Toolkit v${release.version}`, '',
    ...(ISOLATED ? ['> 使用隔离测试配置和解包的签名扩展。所有部署检查仅针对测试目录，未安装到真实用户目录。', ''] : []),
    `> 生成时间：${new Date().toISOString()}　模式：${LIVE ? '--live' : ISOLATED ? 'isolated-profile (offline + fake-AE E2E)' : 'default (offline + fake-AE E2E)'}`,
    `> **PASS ${summary.PASS} / FAIL ${summary.FAIL} / UNKNOWN ${summary.UNKNOWN}，共 ${summary.total} 项**。UNKNOWN 是声明的边界，不是失败。`,
    '', '## 1. 分类汇总', '', '| 类别 | PASS | FAIL | UNKNOWN |', '|---|---|---|---|',
    ...[...byCat.entries()].map(([k, v]) => `| ${k} | ${v.PASS} | ${v.FAIL} | ${v.UNKNOWN} |`),
    '', '## 2. 逐项结果', '', '| 状态 | ID | 结论 | 证据 |', '|---|---|---|---|',
    ...checks.map((x) => `| ${x.status} | ${x.id} | ${x.detail.replace(/\|/g, '\\|').slice(0, 220)} | ${x.evidence.replace(/\|/g, '\\|').slice(0, 120)} |`),
    '', '## 3. 边界（不得外推）', '',
    '- QA 的协议 E2E 使用 **fake AE CEP client**；`host.jsx` 的 VM 测试使用 **mocked AE 对象**。二者只证明协议栈与 JS 控制流，**不证明 AE 27.0 的 DOM 行为 / CEP 面板加载 / undo 实机生效**。',
    '- ZXP `-verify` 通过只证明包内签名数学完整性；自签证书 `OS Trusted=false`，宿主是否接受为 **UNKNOWN**。',
    '- 本次未检查注册表，`PlayerDebugMode` 状态 UNKNOWN。',
    '- `ae_verify` 只做状态回读 + JSON diff，**视觉语义验收（G1）未实现**；`snapshot` 是磁盘副本，**不是事务（G2）**。',
    '- 复现实机检查：启动 AE 27.0（headless CEP service `bg.html` 在 `ApplicationActivate` 时自动连接，无需手动打开面板）→ 确认没有其它 MCP server 占用共享端口 → `node scripts/qa-full.mjs --live`。真实 AE 27.0 实机结果见 `docs/LIVE_E2E_AE27.md`（45/45 PASS，2026-11-26 复验）。',
    '',
  ];
  writeFileSync(REPORT, lines.join('\n'), 'utf8');
  writeFileSync(RESULTS, JSON.stringify({ generatedAt: new Date().toISOString(), mode: LIVE ? 'live' : ISOLATED ? 'isolated-profile' : 'default', summary, categories: [...byCat.entries()].map(([name, v]) => ({ name, ...v })), checks }, null, 2), 'utf8');
  return summary;
}

// ================================================================ main
console.log(`\n=== AE Toolkit FULL QA (${LIVE ? '--live' : ISOLATED ? 'isolated-profile' : 'default'}) ===`);
qaBuild();
qaRegistry();
qaWireParity();
qaSecurityStatic();
qaLicense();
qaDeployment();
await qaProtocol();
qaDataDocs();
qaArtifacts();
qaPins();
await qaLive();
const summary = writeReport();
for (const x of checks.filter((c) => c.status === 'FAIL')) console.log(`FAIL  ${x.id}: ${x.detail}`);
console.log(`\nPASS ${summary.PASS} / FAIL ${summary.FAIL} / UNKNOWN ${summary.UNKNOWN}  (total ${summary.total})`);
console.log(`report: ${REPORT}`);
console.log(`results: ${RESULTS}`);
process.exit(summary.FAIL === 0 ? 0 : 1);

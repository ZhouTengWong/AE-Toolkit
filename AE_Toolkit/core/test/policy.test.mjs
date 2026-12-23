// Policy / transport invariants: readonly gate, port election fallback, stdout purity.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const CORE = dirname(dirname(fileURLToPath(import.meta.url)));
const ROOT = dirname(CORE);
const SERVER = join(CORE, 'dist', 'src', 'server.js');
const RESULTS = join(ROOT, '_work', 'policy-results.json');
const checks = [];
function record(id, condition, detail) {
  checks.push({ id, status: condition ? 'PASS' : 'FAIL', detail });
  assert.ok(condition, `${id}: ${detail}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startClient(cfgPath, port, extra = {}) {
  const env = {
    ...process.env,
    AE_TK_BRIDGE_MODE: 'standalone', // own temp config/port, no shared daemon
    MCP_AE_CONFIG_PATH: cfgPath,
    MCP_AE_PORT: String(port),
    AE_TK_PORT_CANDIDATES: `${port},${port + 1},${port + 2}`,
    ...extra,
  };
  // v0.2.3 (D2): allow a test to explicitly UNSET an inherited env var by
  // passing `undefined` in extra. Node's spawn ignores undefined env values,
  // but deleting them here makes the intent unambiguous.
  for (const key of Object.keys(env)) if (env[key] === undefined) delete env[key];
  const transport = new StdioClientTransport({ command: process.execPath, args: [SERVER], env, stderr: 'pipe' });
  const client = new Client({ name: 'ae-toolkit-policy', version: '1.0.0' }, { capabilities: {} });
  return { transport, client, env, connect: () => client.connect(transport) };
}

test('policy gates, port fallback and stdio purity', async () => {
  const TMP = mkdtempSync(join(tmpdir(), 'ae-toolkit-policy-'));
  let c1, c2, c3, c4, blocker, child;
  try {
    // --- A. readonly mode ---
    c1 = startClient(join(TMP, 'ro.json'), 23480, { AE_TK_READONLY: '1' });
    await c1.connect();
    const denied = await c1.client.callTool({ name: 'ae_do', arguments: { operations: [{ op: 'comp.create', args: { name: 'x', width: 1920, height: 1080, duration: 5, frameRate: 25 } }] } });
    const deniedBody = JSON.parse(denied.content[0].text);
    record('P01_readonly_blocks_write', denied.isError === true && deniedBody.error.code === 'READONLY_MODE', deniedBody.error.code);
    const catalog = await c1.client.callTool({ name: 'ae_catalog', arguments: {} });
    record('P02_readonly_allows_read_tools', catalog.isError !== true, 'ae_catalog still available');

    // --- B. port fallback when the preferred port is occupied ---
    blocker = createServer(() => {});
    await new Promise((resolve) => blocker.listen(23490, '127.0.0.1', resolve));
    c2 = startClient(join(TMP, 'fallback.json'), 23490);
    await c2.connect();
    let elected = 0;
    for (let i = 0; i < 100; i += 1) {
      if (existsSync(join(TMP, 'fallback.json'))) {
        try { elected = JSON.parse(readFileSync(join(TMP, 'fallback.json'), 'utf8')).port; if (elected === 23491) break; } catch { /* retry */ }
      }
      await sleep(50);
    }
    record('P03_port_fallback', elected === 23491, `23490 occupied -> elected ${elected}`);
    const forbidden = await c2.client.callTool({ name: 'ae_status', arguments: {} });
    record('P04_status_reports_elected_port', JSON.parse(forbidden.content[0].text).bridge.port === 23491, 'ae_status bridge.port=23491');

    // --- C. stdout must contain ONLY MCP JSON-RPC messages ---
    const cfgPath = join(TMP, 'stdout.json');
    const env = {
      ...process.env, AE_TK_BRIDGE_MODE: 'standalone',
      MCP_AE_CONFIG_PATH: cfgPath, MCP_AE_PORT: '23500',
      AE_TK_PORT_CANDIDATES: '23500,23501,23502',
    };
    child = spawn(process.execPath, [SERVER], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    const lines = [];
    let buf = '';
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString();
      const parts = buf.split('\n');
      buf = parts.pop() || '';
      for (const line of parts) if (line.trim()) lines.push(line.trim());
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'stdout-check', version: '1.0.0' } } }) + '\n');
    for (let i = 0; i < 100 && !lines.some((l) => l.includes('"id":1')); i += 1) await sleep(50);
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n');
    for (let i = 0; i < 100 && !lines.some((l) => l.includes('"id":2')); i += 1) await sleep(50);
    const parsed = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } });
    record('P05_stdout_pure_jsonrpc', lines.length >= 2 && parsed.every((p) => p && p.jsonrpc === '2.0'), `${lines.length} stdout lines, all valid MCP JSON-RPC`);
    const toolsLine = parsed.find((p) => p && p.id === 2);
    record('P06_tools_list_via_raw_stdio', !!toolsLine && toolsLine.result.tools.length === 5, `raw stdio tools/list returned ${toolsLine?.result?.tools?.length} tools`);

    // --- D. D2: config.json allowRawScripting must really work ---------------
    // Shared config says ON, and BOTH raw-script env vars are explicitly unset.
    const rawCfg = join(TMP, 'raw-on.json');
    writeFileSync(rawCfg, JSON.stringify({
      host: '127.0.0.1', port: 23510, token: 'a'.repeat(64),
      requestTimeoutMs: 30000, allowRawScripting: true,
    }));
    const noRawEnv = { AE_TK_ALLOW_RAW_SCRIPT: undefined, MCP_AE_ALLOW_RAW_SCRIPT: undefined };
    c3 = startClient(rawCfg, 23510, noRawEnv);
    await c3.connect();
    const status3 = JSON.parse((await c3.client.callTool({ name: 'ae_status', arguments: {} })).content[0].text);
    record('P07_config_enables_raw_without_env', status3.policy.allowRawScript === true,
      `config.allowRawScripting=true, env unset -> policy.allowRawScript=${status3.policy.allowRawScript}`);
    // dryRun validates names + policy without touching AE: script.execute is
    // destructive, so confirm:true is required; RAW_SCRIPT_DISABLED must NOT fire.
    const planned = await c3.client.callTool({ name: 'ae_do', arguments: {
      operations: [{ op: 'script.execute', args: { script: 'app.project.numItems' } }], confirm: true, dryRun: true,
    } });
    const plannedBody = JSON.parse(planned.content[0].text);
    record('P08_raw_op_passes_policy_when_config_on', planned.isError !== true && plannedBody.dryRun === true && plannedBody.planned?.[0]?.name === 'script.execute',
      `dryRun isError=${planned.isError}, code=${plannedBody.error?.code ?? 'none'}, planned=${plannedBody.planned?.[0]?.name}`);

    // --- E. explicit env=0 must override config=true (fail-closed) ---------
    c4 = startClient(rawCfg, 23511, { ...noRawEnv, AE_TK_ALLOW_RAW_SCRIPT: '0' });
    await c4.connect();
    const rejected = await c4.client.callTool({ name: 'ae_do', arguments: {
      operations: [{ op: 'script.execute', args: { script: 'app.project.numItems' } }], confirm: true,
    } });
    const rejectedBody = JSON.parse(rejected.content[0].text);
    record('P09_env_zero_overrides_config', rejected.isError === true && rejectedBody.error.code === 'RAW_SCRIPT_DISABLED',
      `config=true but AE_TK_ALLOW_RAW_SCRIPT=0 -> ${rejectedBody.error?.code}`);
    try { await c3?.client.close(); } catch { /* ignore */ }
    try { await c4?.client.close(); } catch { /* ignore */ }
  } finally {
    const summary = {
      generatedAt: new Date().toISOString(), node: process.version,
      total: checks.length,
      PASS: checks.filter((c) => c.status === 'PASS').length,
      FAIL: checks.filter((c) => c.status === 'FAIL').length,
      checks,
    };
    writeFileSync(RESULTS, JSON.stringify(summary, null, 2));
    try { await c1?.client.close(); } catch { /* ignore */ }
    try { await c2?.client.close(); } catch { /* ignore */ }
    try { blocker?.close(); } catch { /* ignore */ }
    try { child?.stdin.end(); child?.kill(); } catch { /* ignore */ }
    rmSync(TMP, { recursive: true, force: true });
  }
});

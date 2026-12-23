// T3-2 regression: dryRun must aggregate ALL policy-denied operations in one
// reply instead of throwing on the very first one. Non-dryRun keeps the old
// "throw on the first denial" behaviour. This test starts one isolated server
// with its own temp config + port; no After Effects connection is needed
// because every case is decided by the policy layer before any host call.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const CORE = dirname(dirname(fileURLToPath(import.meta.url)));
const SERVER = join(CORE, 'dist', 'src', 'server.js');

function startClient(cfgPath, port, extra = {}) {
  const env = {
    ...process.env,
    AE_TK_BRIDGE_MODE: 'standalone', // isolated server, no shared daemon
    MCP_AE_CONFIG_PATH: cfgPath,
    MCP_AE_PORT: String(port),
    AE_TK_PORT_CANDIDATES: `${port},${port + 1},${port + 2}`,
    ...extra,
  };
  const transport = new StdioClientTransport({ command: process.execPath, args: [SERVER], env, stderr: 'pipe' });
  const client = new Client({ name: 'ae-toolkit-dryrun-policy', version: '1.0.0' }, { capabilities: {} });
  return { transport, client, env, connect: () => client.connect(transport) };
}

const DEL = { op: 'layer.delete', args: { compId: 1, layerIndex: 1 } };

test('T3-2: dryRun reports every op that needs confirm in one shot', async () => {
  const TMP = mkdtempSync(join(tmpdir(), 'ae-toolkit-dryrun-'));
  // Pin the policy inputs so the test does not depend on the caller's env.
  const c = startClient(join(TMP, 'config.json'), 23610, {
    AE_TK_REQUIRE_CONFIRM: '1',
    AE_TK_READONLY: '0',
    AE_TK_ALLOW_DOMAINS: '',
    AE_TK_MAX_OPS: '100',
  });
  try {
    await c.connect();

    // --- 2 destructive ops, no confirm -> BOTH must be reported ---
    const two = await c.client.callTool({
      name: 'ae_do',
      arguments: { dryRun: true, operations: [DEL, DEL] },
    });
    assert.equal(two.isError, true, 'dryRun still runs policy validation');
    const twoBody = JSON.parse(two.content[0].text);
    assert.equal(twoBody.error.code, 'CONFIRMATION_REQUIRED');
    assert.equal(twoBody.error.details.ops.length, 2, 'both denied ops are aggregated');
    assert.deepEqual(twoBody.error.details.ops.map((o) => o.name), ['layer.delete', 'layer.delete']);
    assert.deepEqual(twoBody.error.details.ops.map((o) => o.index), [0, 1]);
    assert.ok(twoBody.error.details.ops.every((o) => o.code === 'CONFIRMATION_REQUIRED'));
    assert.ok(twoBody.error.details.ops.every((o) => typeof o.message === 'string'));
    assert.match(twoBody.error.message, /dryRun 同样执行 policy 校验/);

    // --- 1 destructive op -> exactly 1 reported ---
    const one = await c.client.callTool({
      name: 'ae_do',
      arguments: { dryRun: true, operations: [DEL] },
    });
    assert.equal(one.isError, true);
    const oneBody = JSON.parse(one.content[0].text);
    assert.equal(oneBody.error.code, 'CONFIRMATION_REQUIRED');
    assert.equal(oneBody.error.details.ops.length, 1);
    assert.equal(oneBody.error.details.ops[0].name, 'layer.delete');

    // --- read-only op -> normal dryRun plan, no AE call ---
    const read = await c.client.callTool({
      name: 'ae_do',
      arguments: { dryRun: true, operations: [{ op: 'project.info', args: {} }] },
    });
    assert.notEqual(read.isError, true, 'read-only dryRun must succeed');
    const readBody = JSON.parse(read.content[0].text);
    assert.equal(readBody.ok, true);
    assert.equal(readBody.dryRun, true);
    assert.equal(readBody.executed, false);
    assert.equal(readBody.planned.length, 1);
    assert.equal(readBody.planned[0].name, 'project.info');
    assert.match(readBody.note, /dryRun 同样执行 policy 校验/);
  } finally {
    try { await c.client.close(); } catch { /* ignore */ }
    rmSync(TMP, { recursive: true, force: true });
  }
});

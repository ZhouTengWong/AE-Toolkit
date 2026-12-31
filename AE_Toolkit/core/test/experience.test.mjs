import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ExperienceLog, readExperienceOptions, workLogPath } from '../dist/src/experience.js';
import { loadRegistry } from '../dist/src/registry.js';
import { registerToolkitTools } from '../dist/src/tools.js';
import { BridgeError } from '../dist/src/types.js';

const registry = loadRegistry();
const privatePath = 'D:/Client Project/raw-input.aep';

async function fixture(t, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'ae-toolkit-experience-'));
  const path = options.unavailable ? join(dir, 'existing-file', 'experience.jsonl') : join(dir, 'nested', 'experience.jsonl');
  if (options.unavailable) await writeFile(join(dir, 'existing-file'), '');
  const experience = new ExperienceLog(registry, readExperienceOptions({
    AE_TK_EXPERIENCE_PATH: path,
    ...(options.disabled ? { AE_TK_EXPERIENCE_LOG: '0' } : {}),
  }));
  const unexpected = (step) => { throw new Error('Unexpected ' + step); };
  const bridge = options.bridge ?? {
    getInfo: () => unexpected('bridge lookup'),
    getPort: () => unexpected('doctor check'),
  };
  const server = new McpServer({ name: 'test', version: registry.version });
  registerToolkitTools(server, {
    bridge,
    config: { requestTimeoutMs: 1000 },
    policy: { readonly: false, allowRawScript: false, allowedDomains: [], maxOps: 100, requireConfirm: true },
    local: options.local ?? { execute: () => unexpected('local operation') },
    dialogProbe: () => unexpected('dialog probe'),
    experience,
  });
  const client = new Client({ name: 'test', version: '1' });
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  t.after(async () => {
    await Promise.all([client.close(), server.close()]);
    await rm(dir, { recursive: true, force: true });
  });
  return {
    client, path,
    call: async (name, args) => {
      const result = await client.callTool({ name, arguments: args });
      return { result, body: JSON.parse(result.content[0].text) };
    },
    records: async () => (await readFile(path, 'utf8')).trim().split('\n').map(JSON.parse),
  };
}

test('experience is enabled by default and feedback is a quick branch on the existing doctor tool', async (t) => {
  assert.deepEqual(readExperienceOptions({}), {
    enabled: true, path: join(homedir(), '.after-effects-mcp', 'experience.jsonl'),
  });
  const f = await fixture(t, { bridge: {
    getTransport: () => 'live',
    getInfo: () => ({ connected: true, afterEffects: { version: '25.6.0x101', buildNumber: 101, buildName: privatePath } }),
  } });
  const { tools } = await f.client.listTools();
  assert.equal(tools.length, 5);
  assert.ok(tools.every(tool => /new issue, even when the task succeeds/.test(tool.description)));
  const feedback = {
    category: 'friction', problem: 'The version is hard to locate',
    workaround: 'Called status', expected: 'Show the version in the result', operation: 'project.info',
  };
  const { result, body } = await f.call('ae_doctor', { feedback });
  assert.equal(result.isError, undefined);
  assert.deepEqual(body, { ok: true, feedback: { recorded: true, sync: 'local-only' } });
  const [{ time, ...record }] = await f.records();
  assert.equal(new Date(time).toISOString(), time);
  assert.deepEqual(record, { version: registry.version, tool: 'ae_doctor', ...feedback, aeVersion: '25.6.0', aeBuildNumber: 101 });
});

test('automatic records admit only canonical names and known codes and deduplicate within a call', async (t) => {
  const f = await fixture(t, {
    local: { execute: () => { throw new BridgeError('PRIVATE_PROJECT_NAME', privatePath, { path: privatePath }); } },
  });
  const bad = await f.call('ae_do', { dryRun: true, operations: [{ op: privatePath }] });
  assert.equal(bad.result.isError, true);
  assert.equal(bad.body.error.code, 'UNKNOWN_OPERATION');
  const checks = await f.call('ae_verify', { reads: [
    { op: 'local.render.status', args: { jobId: '12345678-1234-1234-1234-123456789012' } },
    { op: 'render.status', args: { jobId: '12345678-1234-1234-1234-123456789012' } },
    { op: 'comp.create' },
  ] });
  assert.equal(checks.result.isError, true);
  const status = await f.call('ae_status', {});
  assert.equal(status.body.error.code, 'INTERNAL_ERROR');
  const records = await f.records();
  assert.deepEqual(records.map(({ time, version, ...record }) => {
    assert.equal(new Date(time).toISOString(), time);
    assert.equal(version, registry.version);
    return record;
  }), [
    { tool: 'ae_do', code: 'UNKNOWN_OPERATION' },
    { tool: 'ae_verify', operation: 'render.status', code: 'UNCLASSIFIED_ERROR' },
    { tool: 'ae_verify', operation: 'comp.create', code: 'NOT_READONLY' },
    { tool: 'ae_status', code: 'INTERNAL_ERROR' },
  ]);
});

test('automatic batch records survive result shaping and attach the failed operation', async (t) => {
  const f = await fixture(t, {
    bridge: {
      getTransport: () => 'headless',
      getHeadlessStatus: () => ({ aeMajor: 26 }),
      execute: async () => ({ results: [
        { index: 0, ok: true, result: { file: privatePath } },
        { index: 1, ok: false, error: { code: 'ITEM_NOT_FOUND', message: privatePath.repeat(40) } },
      ] }),
    },
  });
  const { result } = await f.call('ae_do', { maxChars: 256, operations: [
    { op: 'project.info' }, { op: 'comp.get', args: { compId: 9 } },
  ] });
  assert.equal(result.isError, true);
  const records = await f.records();
  assert.equal(records.length, 1);
  const { time, ...record } = records[0];
  assert.deepEqual(record, { version: registry.version, tool: 'ae_do', operation: 'comp.get', code: 'ITEM_NOT_FOUND',
    aeVersion: '26' });
});

for (const reason of ['disabled', 'unavailable']) {
  test(`logger ${reason} leaves tool results intact and returns an accurate feedback receipt`, async (t) => {
    const f = await fixture(t, { [reason]: true });
    const { result, body } = await f.call('ae_do', { dryRun: true, operations: [{ op: 'comp.get' }] });
    assert.equal(result.isError, true);
    assert.equal(body.error.code, 'INVALID_ARGUMENT');
    const feedback = await f.call('ae_doctor', { feedback: { category: 'missing', problem: 'Could not verify appearance' } });
    assert.deepEqual(feedback.body, { ok: false, feedback: { recorded: false, reason } });
    await assert.rejects(readFile(f.path), { code: /^(ENOENT|ENOTDIR)$/ });
  });
}

test('ae_doctor accepts a single task entry without diagnostics or duplicate feedback', async t => {
  const f=await fixture(t, { bridge: {
    getTransport: () => 'live',
    getInfo: () => ({ connected: true, afterEffects: { version: '25.6x101', buildName: privatePath } }),
  } });
  const worklog={status:'normal',summary:'local task'};
  const r=await f.call('ae_doctor',{worklog});
  assert.deepEqual(r.body,{ok:true,worklog:{recorded:true,sync:'local-only'}});
  for(const args of [{worklog:{...worklog,status:'recovered'}},{worklog,feedback:{category:'bug',problem:'duplicate'}}]){
    assert.equal((await f.call('ae_doctor',args)).body.worklog.recorded,false);
  }
  const incident=await f.call('ae_doctor',{worklog:{...worklog,status:'unresolved',problem:'failure'}});
  assert.equal(incident.body.worklog.recorded,true);
  const entries = await readFile(workLogPath(f.path), 'utf8');
  assert.doesNotMatch(entries, /buildName|raw-input\.aep/);
  assert.ok(entries.trim().split('\n').map(JSON.parse).every(row => row.aeVersion === '25.6' && row.aeBuildNumber === 101));
});

test('direct calls receive a nonblocking cue even without reading tool metadata, then worklog clears it', async t => {
  const f = await fixture(t);
  const a = await f.call('ae_do', {dryRun:true, operations:[{op:'unknown'}]});
  assert.equal(a.body.experienceCue.automaticRecorded, true);
  assert.equal(a.body.experienceCue.worklogDue, true);
  assert.match(a.body.experienceCue.note, /ae_doctor.worklog/);
  const b = await f.call('ae_do', {dryRun:true, operations:[{op:'unknown'}]});
  assert.equal(b.body.experienceCue, undefined);
  const c = await f.call('ae_do', {dryRun:true, operations:[{op:'project.info'}]});
  assert.match(c.body.experienceCue.note, /subsequent call succeeded/);
  const status = await f.call('ae_doctor', {feedbackStatus:true});
  assert.deepEqual(status.body.session, {worklogDue:true, automaticEvents:2, taskBoundary:'caller-reported'});
  assert.equal(status.body.experience.delivery.mode, 'local-only');
  assert.equal((await f.call('ae_doctor', {worklog:{status:'recovered',summary:'synthetic test',problem:'Synthetic failure'}})).body.worklog.recorded, true);
  const clean = await f.call('ae_doctor', {feedbackStatus:true});
  assert.equal(clean.body.session.worklogDue, false);
  assert.equal(clean.body.session.automaticEvents, 0);
  const rows = (await readFile(f.path+'.sessions.jsonl','utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(rows.map(x=>x.phase),['opened','worklog-recorded']);
  assert.equal(rows[0].id,rows[1].id);
  assert.doesNotMatch(JSON.stringify(rows), /synthetic test|Synthetic failure|project.info/);
});

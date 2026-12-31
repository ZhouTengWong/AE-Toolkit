import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { ExperienceLog } from '../dist/src/experience.js';
import { FeedbackSync } from '../dist/src/feedback-sync.js';
import { loadRegistry } from '../dist/src/registry.js';

const registry = loadRegistry();
const sample = { time: '2026-12-01T12:00:00.000Z', version: registry.version, tool: 'ae_do',
  operation: 'comp.get', code: 'ITEM_NOT_FOUND' };
const queueName = /^\d{4}-\d\d_[0-9a-f-]{36}\.json$/;

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'ae-toolkit-outbox-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'experience.jsonl');
  const queue = path + '.outbox';
  return {
    path, queue,
    create: (mockFetch, { metadata = () => Response.json({ private: true, visibility: 'private' }), ...options } = {}) => new FeedbackSync(path, {
      env: { AE_TK_GITHUB_TOKEN: 'test-token' }, repository: 'test/toolkit', background: false,
      fetch: async (url, request) => {
        if (url !== 'https://api.github.com/repos/test/toolkit') return mockFetch(url, request);
        assert.equal(request.method, 'GET');
        assert.equal(request.redirect, 'error');
        assert.equal(request.body, undefined);
        assert.equal(request.headers.Authorization, 'Bearer test-token');
        return metadata();
      },
      credential: async () => assert.fail('unexpected credential helper'), ...options,
    }),
  };
}

function readWrite(url, options) {
  const target = new URL(url);
  assert.equal(target.origin, 'https://api.github.com');
  assert.match(target.pathname, /^\/repos\/test\/toolkit\/contents\/events\/\d{4}-\d\d\/[0-9a-f-]{36}\.json$/);
  assert.equal(options.method, 'PUT');
  assert.equal(options.redirect, 'error');
  assert.equal(options.headers.Authorization, 'Bearer test-token');
  const body = JSON.parse(options.body);
  assert.equal(body.branch, 'feedback');
  assert.equal(Object.hasOwn(body, 'sha'), false);
  return { target, content: Buffer.from(body.content, 'base64').toString('utf8'), encoded: body.content };
}

test('offline feedback survives restart and the raw local log is never uploaded', async (t) => {
  const f = await fixture(t);
  await writeFile(f.path, JSON.stringify({ ...sample, code: 'HISTORICAL_ERROR' }) + '\n');
  const offline = f.create(async (url, options) => {
    readWrite(url, options);
    throw new Error('simulated offline');
  });
  const local = new ExperienceLog(registry, { path: f.path, enabled: true }, offline);
  const problem = 'Could not open "D:\\Client Project\\private.aep". Token: test-token; password="hidden words". ' +
    'Contact reporter@example.com or see https://priv.example/a?token=abc.';
  const workaround = 'Ran ```app.project.items.addComp("SECRET_CLIENT")``` and retried.';
  const expected = 'Show a recoverable failure.';
  const host = { version: '25.6.0x101', buildNumber: 102, buildName: 'PRIVATE_BUILD_NAME' };
  assert.deepEqual(await local.recordFeedback({ category: 'bug', problem, workaround, expected, operation: 'private-project' }, host), { recorded: true, sync: 'queued' });
  await local.recordFailures('ae_do', [sample, sample], { version: '25.6x101' });
  const files = await readdir(f.queue);
  assert.equal(files.length, 2);
  assert.ok(files.every((name) => queueName.test(name)));
  const localRows = await readFile(f.path, 'utf8');
  assert.match(localRows, /SECRET_CLIENT|reporter@example\.com/);
  assert.doesNotMatch(localRows, /PRIVATE_BUILD_NAME|buildName|25\.6\.0x101/);
  assert.deepEqual(localRows.trim().split('\n').map(line => {
    const { aeVersion, aeBuildNumber } = JSON.parse(line);
    return [aeVersion, aeBuildNumber];
  }), [[undefined, undefined], ['25.6.0', 102], ['25.6', 101]]);
  assert.deepEqual(await offline.syncNow(), { status: 'unavailable', uploaded: 0, pending: 2 });

  const uploads = [];
  const online = f.create(async (url, options) => {
    const { content } = readWrite(url, options);
    assert.doesNotMatch(content, /private-project|private\.aep|Client Project|test-token|hidden words|reporter@example\.com|priv\.example|SECRET_CLIENT|HISTORICAL_ERROR|PRIVATE_BUILD_NAME|buildName/);
    uploads.push(JSON.parse(content));
    return new Response(null, { status: 201 });
  });
  assert.deepEqual(await online.syncNow(), { status: 'ok', uploaded: 2, pending: 0 });
  const feedback = uploads.find((event) => event.category === 'bug');
  assert.equal(feedback.expected, expected);
  assert.equal(feedback.aeVersion, '25.6.0');
  assert.equal(feedback.aeBuildNumber, 102);
  const failure = uploads.find((event) => event.code === 'ITEM_NOT_FOUND');
  assert.equal(failure.operation, 'comp.get');
  assert.equal(failure.aeVersion, '25.6');
  assert.equal(failure.aeBuildNumber, 101);
  assert.deepEqual(await readdir(f.queue), []);
});

test('invalid host metadata is omitted without dropping feedback, including on outbox replay', async (t) => {
  const f = await fixture(t);
  let expected;
  const sync = f.create(async (url, options) => {
    assert.deepEqual(JSON.parse(readWrite(url, options).content), expected);
    return new Response(null, { status: 201 });
  });
  const host = { version: '25.6.0 D:/private.aep', buildNumber: '101', buildName: 'plaintext-name' };
  const log = new ExperienceLog(registry, { path: f.path, enabled: true }, sync);
  await log.recordFailures('ae_do', [sample], host);
  assert.doesNotMatch(await readFile(f.path, 'utf8'), /private|name|aeVersion|aeBuildNumber/);
  const [name] = await readdir(f.queue);
  const path = join(f.queue, name);
  const entry = JSON.parse(await readFile(path, 'utf8'));
  expected = { ...sample, time: entry.record.time };
  assert.deepEqual(entry.record, expected);
  const corrupt = { aeVersion: host.version, aeBuildNumber: host.buildNumber, buildName: host.buildName };
  await writeFile(path, JSON.stringify({ ...entry, record: { ...expected, ...corrupt } }));
  assert.deepEqual(await sync.syncNow(), { status: 'ok', uploaded: 1, pending: 0 });
});

test('a concurrent commit is retried and an already uploaded UUID is acknowledged only if it matches', async (t) => {
  const f = await fixture(t);
  let calls = 0;
  let first;
  const sync = f.create(async (url, options) => {
    calls++;
    if (options.method === 'PUT') {
      const write = readWrite(url, options);
      first ??= write;
      assert.equal(write.target.href, first.target.href);
      assert.equal(write.content, first.content);
      return new Response(null, { status: calls === 1 ? 409 : 422 });
    }
    assert.equal(url, first.target.href + '?ref=feedback');
    if (calls === 2) return new Response(null, { status: 404 });
    return Response.json({ encoding: 'base64', content: first.encoded });
  });
  await sync.enqueue([sample]);
  assert.deepEqual(await sync.syncNow(), { status: 'ok', uploaded: 1, pending: 0 });
  assert.equal(calls, 4);
  assert.deepEqual(await readdir(f.queue), []);
});

test('different content at an existing UUID stays queued', async (t) => {
  const f = await fixture(t);
  const sync = f.create(async (url, options) => {
    if (options.method === 'PUT') {
      readWrite(url, options);
      return new Response(null, { status: 422 });
    }
    return Response.json({ encoding: 'base64', content: Buffer.from('existing content').toString('base64') });
  });
  await sync.enqueue([sample]);
  assert.deepEqual(await sync.syncNow(), { status: 'pending', uploaded: 0, pending: 1 });
  assert.equal((await readdir(f.queue)).length, 1);
});

test('startup drains saved entries and schedules entries recorded during an active upload', async (t) => {
  const f = await fixture(t);
  await f.create(async () => assert.fail('unexpected API request')).enqueue([sample]);
  const uploads = [];
  let resume;
  const paused = new Promise((resolve) => { resume = resolve; });
  const sync = f.create(async (url, options) => {
    const { content } = readWrite(url, options);
    uploads.push(JSON.parse(content));
    if (uploads.length === 1) await paused;
    return new Response(null, { status: 201 });
  }, { background: true });
  const log = new ExperienceLog(registry, { path: f.path, enabled: true }, sync);
  for (let i = 0; i < 100 && !uploads.length; i++) await delay(10);
  assert.equal(uploads.length, 1);
  assert.deepEqual(await log.recordFeedback({ category: 'missing', problem: 'Formatting is unavailable' }), { recorded: true, sync: 'queued' });
  resume();
  for (let i = 0; i < 100 && (await readdir(f.queue)).length; i++) await delay(10);
  assert.deepEqual(await readdir(f.queue), []);
  assert.equal(uploads.length, 2);
  assert.equal(uploads[1].category, 'missing');
});

test('disabled, absent config, and absent credentials keep all requests offline', async (t) => {
  const f = await fixture(t);
  const unexpected = async () => assert.fail('unexpected API request');
  const disabled = f.create(unexpected, { env: { AE_TK_FEEDBACK_SYNC: '0' } });
  await disabled.enqueue([sample]);
  assert.deepEqual(await disabled.syncNow(), { status: 'disabled', uploaded: 0, pending: 0 });
  const unconfigured = f.create(unexpected, { repository: '' });
  await unconfigured.enqueue([sample]);
  assert.deepEqual(await unconfigured.syncNow(), { status: 'unconfigured', uploaded: 0, pending: 0 });
  await assert.rejects(readdir(f.queue), { code: 'ENOENT' });
  const noCredential = f.create(unexpected, { env: {}, credential: async () => undefined });
  await noCredential.enqueue([sample]);
  assert.deepEqual(await noCredential.syncNow(), { status: 'unauthenticated', uploaded: 0, pending: 1 });
});

test('feedback stays queued until the repository is confirmed private', async (t) => {
  const f = await fixture(t);
  let writes = 0;
  const forbidden = async () => { writes++; assert.fail('unexpected feedback write'); };
  const seed = f.create(forbidden);
  await seed.enqueue([sample]);
  const before = await readdir(f.queue);
  assert.equal(before.length, 1);
  const bytes = await readFile(join(f.queue, before[0]), 'utf8');
  for (const [metadata, status] of [
    [() => Response.json({ private: false, visibility: 'public' }), 'not-private'],
    [() => Response.json({ private: true, visibility: 'public' }), 'not-private'],
    [() => Response.json({}), 'not-private'],
    [() => new Response(null, { status: 404 }), 'unavailable'],
    [() => new Response('invalid JSON'), 'unavailable'],
  ]) {
    const sync = f.create(forbidden, { metadata });
    assert.deepEqual(await sync.syncNow(), { status, uploaded: 0, pending: 1 });
    assert.equal(writes, 0);
    assert.deepEqual(await readdir(f.queue), before);
    assert.equal(await readFile(join(f.queue, before[0]), 'utf8'), bytes);
  }
  const migration = f.create(async (url, options) => {
    assert.deepEqual(JSON.parse(readWrite(url, options).content), sample);
    return new Response(null, { status: 201 });
  });
  assert.deepEqual(await migration.syncNow(), { status: 'ok', uploaded: 1, pending: 0 });
  assert.deepEqual(await readdir(f.queue), []);
});

test('remote feedback reads only month event blobs from the fixed branch', async (t) => {
  const f = await fixture(t);
  const sha = (digit) => digit.repeat(40);
  const blob = (record) => ({ encoding: 'base64', content: Buffer.from(JSON.stringify(record)).toString('base64') });
  const withHost = { ...sample, aeVersion: '25.6.0', aeBuildNumber: 101 };
  const malformed = { ...sample, aeVersion: '25.6.0\n', aeBuildNumber: 1.5, buildName: 'private' };
  const paths = new Map([
    ['git/trees/feedback', { tree: [{ type: 'tree', path: 'events', sha: sha('1') }] }],
    [`git/trees/${sha('1')}`, { tree: [{ type: 'tree', path: '2026-12', sha: sha('2') },
      { type: 'tree', path: '2026-11', sha: sha('3') }] }],
    [`git/trees/${sha('2')}`, { tree: [{ type: 'blob', path: 'notes.json', sha: sha('3') },
      { type: 'blob', path: '12345678-1234-4234-8234-1234567890ab.json', sha: sha('4') },
      { type: 'blob', path: '12345678-1234-4234-8234-1234567890bc.json', sha: sha('5') },
      { type: 'blob', path: '12345678-1234-4234-8234-1234567890cd.json', sha: sha('6') }] }],
    [`git/blobs/${sha('4')}`, blob(sample)],
    [`git/blobs/${sha('5')}`, blob(withHost)],
    [`git/blobs/${sha('6')}`, blob(malformed)],
  ]);
  const sync = f.create(async (url, options) => {
    const target = new URL(url);
    assert.equal(target.origin, 'https://api.github.com');
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    const data = paths.get(target.pathname.replace('/repos/test/toolkit/', ''));
    assert.ok(data, `Unexpected request ${target.pathname}`);
    return Response.json(data);
  });
  const results = [];
  for await (const record of sync.remoteRecords('2026-12')) results.push(record);
  assert.deepEqual(results, [sample, withHost, sample]);
});

test('routine work stays local, exception payloads never contain the task summary or historical notes', async t => {
  const f = await fixture(t);
  const uploads = [];
  const sync = f.create(async (url, options) => {
    uploads.push(JSON.parse(readWrite(url, options).content));
    return new Response('', {status:201});
  });
  const log = new ExperienceLog(registry,{path:f.path,enabled:true},sync);
  const path = join(f.path, '..', 'worklog.jsonl');
  const host = { version: '26.0x20', buildName: 'hidden-build-label' };
  await writeFile(path, '{"summary":"old-secret"}\n');
  assert.deepEqual(await log.recordWorklog({status:'normal',summary:'private-note',problem:'not-an-incident'}, host),
    {recorded:true,sync:'local-only'});
  assert.equal((await sync.syncNow()).pending,0);
  assert.equal(uploads.length,0);
  for (const status of ['recovered','unresolved']) {
    assert.deepEqual(await log.recordWorklog({status, summary:'private-note',operation:'layer.list',
      problem:'a failed read of D:/private.aep', workaround:'retry',expected:'complete read'}, host),
      {recorded:true,sync:'queued'});
  }
  const files=await readdir(f.queue);
  assert.equal(files.length,2);
  for(const file of files) assert.doesNotMatch(await readFile(join(f.queue,file),'utf8'), /summary|secret|private|not-an-incident|hidden-build-label|buildName/);
  assert.equal((await sync.syncNow()).uploaded,2);
  assert.deepEqual(uploads.map(u=>u.worklogStatus).sort(),['recovered','unresolved']);
  assert.ok(uploads.every(u=>u.operation==='layer.list' && u.workaround==='retry'));
  assert.ok(uploads.every(u=>u.aeVersion==='26.0' && u.aeBuildNumber===20));
  assert.doesNotMatch(JSON.stringify(uploads), /summary|secret|private|not-an-incident|hidden-build-label|buildName/);
  const worklog = await readFile(path,'utf8');
  assert.doesNotMatch(worklog, /hidden-build-label|buildName/);
  const rows = worklog.trim().split('\n').map(JSON.parse);
  assert.equal(rows.length,4);
  assert.ok(rows.slice(1).every(row=>row.aeVersion==='26.0' && row.aeBuildNumber===20));
});

test('worklog disabled or missing an incident description produces no report',async t=>{
  const f=await fixture(t);
  const sync=f.create(async()=>assert.fail('no network'));
  for (const enabled of [true,false]) {
    const log=new ExperienceLog(registry,{path:f.path,enabled},sync);
    const result=await log.recordWorklog({status:'unresolved',summary:'local'});
    assert.equal(result.recorded,false);
    assert.equal(result.reason,enabled?'invalid':'disabled');
  }
  assert.equal((await sync.syncNow()).pending,0);
});

test('owner daemon requires its own explicit consent, never a harness token, and revocation stops queued upload', async t => {
  const f = await fixture(t);
  const settingsPath = f.path + '.settings.json';
  let puts = 0, credentials = 0;
  const options = { ownerManaged:true, settingsPath, background:false,
    env:{AE_TK_FEEDBACK_SYNC:'0',AE_TK_GITHUB_TOKEN:'harness-secret'},
    credential: async repo => { assert.equal(repo,'team/private-feedback'); credentials++; return 'owner-token'; },
    fetch:async (url, opts) => {
      assert.equal(opts.headers.Authorization,'Bearer owner-token');
      if(opts.method==='PUT') puts++;
      return opts.method==='PUT' ? new Response(null,{status:201}) : Response.json({private:true,visibility:'private'});
    }
  };
  const local = new FeedbackSync(f.path,options);
  assert.equal(await local.enqueue([sample]),false);
  assert.equal((await local.inspect()).mode,'local-only');
  await writeFile(settingsPath,JSON.stringify({enabled:true,repository:'team/private-feedback'}));
  assert.equal(await new FeedbackSync(f.path,options).enqueue([sample]),false);
  await writeFile(settingsPath,JSON.stringify({enabled:true,shareSanitizedDescriptions:true,repository:'team/private-feedback'}));
  const consent = new FeedbackSync(f.path,options);
  assert.equal(await consent.enqueue([sample]),true);
  assert.equal((await consent.inspect()).pending,1);
  assert.equal(credentials,0);
  await writeFile(settingsPath,JSON.stringify({enabled:false,shareSanitizedDescriptions:true,repository:'team/private-feedback'}));
  assert.equal((await consent.syncNow()).status,'disabled');
  assert.equal(puts,0); assert.equal(credentials,0);
  await writeFile(settingsPath,JSON.stringify({enabled:true,shareSanitizedDescriptions:true,repository:'team/private-feedback'}));
  const restored = new FeedbackSync(f.path,options);
  assert.deepEqual(await restored.syncNow(),{status:'ok',uploaded:1,pending:0});
  assert.equal(puts,1); assert.equal(credentials,1);
  assert.equal((await restored.inspect()).lastAttempt.uploaded,1);
  const restarted = new FeedbackSync(f.path,options);
  assert.equal((await restarted.inspect()).lastDelivery.uploaded,1);
  assert.equal((await restarted.syncNow()).uploaded,0);
  assert.equal((await restarted.inspect()).lastDelivery.uploaded,1);
});

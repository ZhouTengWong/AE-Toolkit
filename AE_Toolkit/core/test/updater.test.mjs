import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { crc32, deflateRawSync } from 'node:zlib';
import { runUpdateWithContext } from '../dist/src/updater.js';

const VERSION = '0.2.6';
const NAME = `AE_Toolkit_v${VERSION}_dist.zip`;
const REPOSITORY = 'test/ae-toolkit';
const CEP_ID = 'com.aftereffectsmcp.bridge';
const EXTENSION = 'Adobe/CEP/extensions/' + CEP_ID;
const metadata = {
  tag_name: `v${VERSION}`,
  assets: [{ name: NAME, id: 11 }, { name: 'SHA256SUMS.txt', id: 22 }],
};

function zip(entries) {
  const records = [];
  const central = [];
  let offset = 0;
  for (const [file, text, attrs = 0, compress = false] of entries) {
    const data = Buffer.from(text);
    const encoded = compress ? deflateRawSync(data) : data;
    const name = Buffer.from(file);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(compress ? 8 : 0, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(encoded.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(compress ? 8 : 0, 10);
    entry.writeUInt32LE(crc32(data), 16);
    entry.writeUInt32LE(encoded.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(attrs, 38);
    entry.writeUInt32LE(offset, 42);
    records.push(local, name, encoded);
    central.push(entry, name);
    offset += local.length + name.length + encoded.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...records, directory, end]);
}

function fixture() {
  const cep = [
    ['CSXS/manifest.xml', `<ExtensionManifest ExtensionBundleId="${CEP_ID}" ExtensionBundleVersion="${VERSION}"/>`],
    ...['bg.html', 'index.html', 'css/panel.css', 'js/CSInterface.js', 'js/panel.js',
      'js/settings-store.js', 'js/status-ui.js', 'jsx/host.jsx'].map((file) => [file, 'updated CEP content']),
  ];
  return new Map([
    ['manifest.json', JSON.stringify({ name: 'AE_Toolkit', version: VERSION })],
    ['core/registry.json', JSON.stringify({ version: VERSION })],
    ['core/package.json', JSON.stringify({ version: VERSION, dependencies: { sample: '2.0.0' } })],
    ['core/package-lock.json', JSON.stringify({ version: VERSION, packages: { 'node_modules/sample': { version: '2.0.0' } } })],
    ['core/dist/src/server.js', 'updated'],
    ['core/dist/src/updater.js', 'export {};'],
    ['config/remote.json', '{"repository":"keep/my-local-config"}'],
    ['ae-side/headless/runner.jsx', 'updated runner'],
    ['start-ae-toolkit.cmd', 'rem fixture'],
    ['upstream/inventory.json', '[]'],
    ...cep.map(([file, data]) => [`ae-side/cep-bridge/${file}`, data]),
    ['dist/AE_Toolkit_CEP_Bridge_v02.zxp', zip([
      ...cep.map(([file, data]) => [file, data, 0x20, true]),
      ['js/', '', 0x10], ['META-INF/signatures.xml', 'fixture signature'], ['mimetype', 'application/zip'],
    ])],
  ]);
}

async function put(root, file, value) {
  const target = join(root, file);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, value);
}

async function scenario(t, options = {}) {
  const temp = await mkdtemp(join(tmpdir(), 'ae-toolkit-updater-test-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = join(temp, '模拟 安装目录');
  const appData = join(temp, '模拟 AppData');
  const downloads = join(temp, '模拟 下载目录');
  const config = JSON.stringify({ repository: REPOSITORY });
  await mkdir(downloads);
  await put(root, 'manifest.json', JSON.stringify({ name: 'AE_Toolkit', version: options.current || '0.2.5' }));
  await put(root, 'config/remote.json', config);
  await put(root, 'config/local.env', 'preserve');
  await put(root, 'core/dist/src/server.js', 'old connector');
  await put(root, 'core/node_modules/sample/package.json', '{"version":"1.0.0"}');
  await put(appData, EXTENSION + '/CSXS/manifest.xml', `<ExtensionManifest ExtensionBundleId="${CEP_ID}" ExtensionBundleVersion="0.2.5"/>`);
  await put(appData, EXTENSION + '/index.html', 'old CEP content');
  const calls = [];
  const archive = options.archive ?? zip([...fixture()]);
  const remoteSum = options.sha ?? createHash('sha256').update(archive).digest('hex');
  const ctx = {
    root, platform: 'win32', downloads, env: { APPDATA: appData, ...options.env },
    credential: async () => undefined,
    request: async (input, request) => {
      const url = new URL(input);
      calls.push({ url, headers: request.headers, redirect: request.redirect });
      if (url.pathname.endsWith('/releases/latest')) {
        if (options.private && !request.headers.Authorization) return new Response('no access', { status: 404 });
        return Response.json(options.release ?? metadata);
      }
      if (url.pathname.endsWith('/assets/22')) return new Response(`${remoteSum}  ${NAME}\n`);
      if (url.pathname.endsWith('/assets/11')) {
        return new Response(null, {
          status: 302, headers: { location: options.redirect ?? 'https://release-assets.githubusercontent.com/fixture' },
        });
      }
      if (url.hostname === 'release-assets.githubusercontent.com') return new Response(archive);
      throw new Error('unexpected URL');
    },
    installDependencies: async (directory) => {
      await put(directory, 'node_modules/sample/package.json', '{"version":"2.0.0"}');
    },
  };
  return { ctx, calls, temp, root, appData, downloads, config, archive };
}

test('check uses private repository credentials without leaking them in output', async (t) => {
  const { ctx, calls } = await scenario(t, { private: true });
  ctx.credential = async (repo) => {
    assert.equal(repo, REPOSITORY);
    return 'mock_secret';
  };
  const result = await runUpdateWithContext('check', ctx);
  assert.equal(result.ok, true, result.message);
  assert.equal(result.available, true);
  assert.equal(result.version, VERSION);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].headers.Authorization, undefined);
  assert.equal(calls[1].headers.Authorization, 'Bearer mock_secret');
  assert.doesNotMatch(result.message, /mock_secret/);
});

test('release installation stages npm dependencies, updates signed CEP, and preserves local files and backups', async (t) => {
  const { ctx, calls, root, appData, config } = await scenario(t, { env: { AE_TK_GITHUB_TOKEN: 'mock_secret' } });
  const result = await runUpdateWithContext('install', ctx);
  assert.equal(result.ok, true, result.message);
  assert.equal(result.available, false);
  assert.match(result.message, /重启 After Effects/);
  assert.equal(await readFile(join(root, 'core/dist/src/server.js'), 'utf8'), 'updated');
  assert.equal(await readFile(join(root, 'core/node_modules/sample/package.json'), 'utf8'), '{"version":"2.0.0"}');
  assert.equal(await readFile(join(root, 'config/remote.json'), 'utf8'), config);
  assert.equal(await readFile(join(root, 'config/local.env'), 'utf8'), 'preserve');
  assert.equal(await readFile(join(appData, EXTENSION, 'META-INF/signatures.xml'), 'utf8'), 'fixture signature');
  const rootBackup = (await readdir(root)).find((file) => file.startsWith('.ae-toolkit-update-'));
  assert.equal(await readFile(join(root, rootBackup, 'backup/core/dist/src/server.js'), 'utf8'), 'old connector');
  const cepRoot = join(appData, 'Adobe/CEP');
  const cepBackup = (await readdir(cepRoot)).find((file) => file.startsWith('.ae-toolkit-update-'));
  assert.equal(await readFile(join(cepRoot, cepBackup, 'backup/index.html'), 'utf8'), 'old CEP content');
  assert.equal(calls.at(-1).headers.Authorization, undefined);
  assert.equal(calls.at(-1).redirect, 'manual');
  assert.doesNotMatch(result.message, /mock_secret/);
});

test('a parent Git marker results in a verified download, with no installation', async (t) => {
  const { ctx, temp, root, appData, downloads, archive } = await scenario(t);
  await put(temp, '.git', 'gitdir: fixture');
  ctx.installDependencies = async () => assert.fail('development workspace invokes npm');
  const result = await runUpdateWithContext('install', ctx);
  assert.equal(result.ok, true, result.message);
  assert.match(result.message, /Git 工作区/);
  assert.equal(await readFile(join(root, 'core/dist/src/server.js'), 'utf8'), 'old connector');
  assert.equal(await readFile(join(appData, EXTENSION, 'index.html'), 'utf8'), 'old CEP content');
  const [folder] = await readdir(downloads);
  assert.deepEqual(await readFile(join(downloads, folder, NAME)), archive);
});

test('same or newer installed version does not fetch an attachment', async (t) => {
  const { ctx, calls } = await scenario(t, { current: '0.10.0' });
  const result = await runUpdateWithContext('install', ctx);
  assert.equal(result.ok, true, result.message);
  assert.equal(result.available, false);
  assert.equal(calls.length, 1);
});

test('an unchanged production dependency graph keeps the existing dependency directory', async (t) => {
  const { ctx, root } = await scenario(t);
  await put(root, 'core/package-lock.json',
    '{"version":"0.2.5","packages":{"node_modules/sample":{"version":"2.0.0"}}}');
  await put(root, 'core/node_modules/sample/package.json', '{"version":"2.0.0"}');
  await put(root, 'core/node_modules/sample/local-marker', 'live dependency directory');
  const result = await runUpdateWithContext('install', ctx);
  assert.equal(result.ok, true, result.message);
  assert.equal(await readFile(join(root, 'core/node_modules/sample/local-marker'), 'utf8'), 'live dependency directory');
});

test('a higher installed CEP version blocks replacement and leaves both installations intact', async (t) => {
  const { ctx, root, appData } = await scenario(t);
  const newer = `<ExtensionManifest ExtensionBundleId="${CEP_ID}" ExtensionBundleVersion="0.3.0"/>`;
  await put(appData, EXTENSION + '/CSXS/manifest.xml', newer);
  const result = await runUpdateWithContext('install', ctx);
  assert.equal(result.ok, false);
  assert.match(result.message, /v0\.3\.0/);
  assert.equal(await readFile(join(root, 'core/dist/src/server.js'), 'utf8'), 'old connector');
  assert.equal(await readFile(join(appData, EXTENSION, 'CSXS/manifest.xml'), 'utf8'), newer);
});

test('hash, versions, unsafe archive paths, symlinks, and unsafe redirect fail before staging', async (t) => {
  const wrongVersion = fixture().set('core/registry.json', '{"version":"0.2.7"}');
  const cases = [
    [{ sha: '0'.repeat(64) }, /SHA-256/],
    [{ archive: zip([...wrongVersion]) }, /版本不一致/],
    [{ archive: zip([...fixture(), ['core/src/../test.ts', 'unsafe']]) }, /不允许的文件/],
    [{ archive: zip([...fixture(), ['config/local.env', 'unsafe']]) }, /不允许的文件/],
    [{ archive: zip([...fixture(), ['core/dist/src/symlink.js', 'unsafe', 0xa0000000]]) }, /不允许的文件/],
    [{ archive: zip([...fixture(), ['core/dist/src/server.js', 'duplicate']]) }, /不允许的文件/],
    [{ redirect: 'https://evil.example/fixture?secret=hide' }, /无效的下载地址/],
  ];
  for (const [options, expected] of cases) {
    const { ctx, root, appData, calls } = await scenario(t, options);
    let staged = false;
    ctx.installDependencies = async () => { staged = true; };
    const result = await runUpdateWithContext('install', ctx);
    assert.equal(result.ok, false);
    assert.match(result.message, expected);
    assert.doesNotMatch(result.message, /evil\.example|secret=hide/);
    assert.equal(staged, false);
    assert.equal(calls.some(({ url }) => url.hostname === 'evil.example'), false);
    assert.equal(await readFile(join(root, 'core/dist/src/server.js'), 'utf8'), 'old connector');
    assert.equal(await readFile(join(appData, EXTENSION, 'index.html'), 'utf8'), 'old CEP content');
  }
});

test('dependency installation failure leaves the live installation intact', async (t) => {
  const { ctx, root, appData } = await scenario(t);
  ctx.installDependencies = async () => { throw new Error('raw subprocess output can include credentials'); };
  const result = await runUpdateWithContext('install', ctx);
  assert.equal(result.ok, false);
  assert.doesNotMatch(result.message, /raw subprocess output/);
  assert.equal((await readdir(root)).some((name) => name.startsWith('.ae-toolkit-update')), false);
  assert.equal(await readFile(join(root, 'core/dist/src/server.js'), 'utf8'), 'old connector');
  assert.equal(await readFile(join(appData, EXTENSION, 'index.html'), 'utf8'), 'old CEP content');
});

test('failure during a file replacement restores already replaced toolkit, dependencies, and CEP', async (t) => {
  const { ctx, root, appData } = await scenario(t);
  const dependencies = ctx.installDependencies;
  ctx.installDependencies = async (directory) => {
    await dependencies(directory);
    await rm(join(dirname(directory), 'start-ae-toolkit.cmd'));
  };
  const result = await runUpdateWithContext('install', ctx);
  assert.equal(result.ok, false);
  assert.match(result.message, /恢复/);
  assert.equal(await readFile(join(root, 'core/dist/src/server.js'), 'utf8'), 'old connector');
  assert.equal(await readFile(join(root, 'core/node_modules/sample/package.json'), 'utf8'), '{"version":"1.0.0"}');
  assert.equal(await readFile(join(appData, EXTENSION, 'index.html'), 'utf8'), 'old CEP content');
});

test('concurrent installation is excluded while dependencies are being staged', async (t) => {
  const { ctx } = await scenario(t);
  const install = ctx.installDependencies;
  let reachStaging;
  const staging = new Promise((resolve) => { reachStaging = resolve; });
  let resume;
  const paused = new Promise((resolve) => { resume = resolve; });
  ctx.installDependencies = async (directory) => {
    reachStaging();
    await paused;
    await install(directory);
  };
  const first = runUpdateWithContext('install', ctx);
  await staging;
  try {
    const second = await runUpdateWithContext('install', ctx);
    assert.equal(second.ok, false);
    assert.match(second.message, /已有更新任务/);
  } finally {
    resume();
    const result = await first;
    assert.equal(result.ok, true, result.message);
  }
});


test('local preview checks stable feed without downgrade or accidental installation', async t => {
  const {ctx,calls,root} = await scenario(t,{current:'0.2.11-rc.2'});
  const result=await runUpdateWithContext('install',ctx);
  assert.equal(result.ok,true,result.message);
  assert.equal(result.available,false);
  assert.match(result.message,/不会自动降级/);
  assert.equal(calls.length,1);
  assert.match(await readFile(join(root,'manifest.json'),'utf8'),/0.2.11-rc.2/);
});
test('matching stable version supersedes a local RC, but preview install is download-only', async t => {
  const {ctx,root,downloads}=await scenario(t,{current:'0.2.6-rc.2'});
  ctx.installDependencies=async()=>assert.fail('preview must not overwrite the installation');
  const check=await runUpdateWithContext('check',ctx);
  assert.equal(check.ok,true,check.message);
  assert.equal(check.available,true);
  const installed=await runUpdateWithContext('install',ctx);
  assert.equal(installed.ok,true,installed.message);
  assert.match(installed.message,/只下载稳定安装包/);
  assert.equal(await readFile(join(root,'core/dist/src/server.js'),'utf8'),'old connector');
  assert.equal((await readdir(downloads)).length,1);
});
test('a prerelease-looking remote tag is never a stable installer target',async t=>{
  const {ctx,calls}=await scenario(t,{release:{...metadata,tag_name:'v0.2.6-rc.2',prerelease:false}});
  const checked=await runUpdateWithContext('check',ctx);
  assert.equal(checked.ok,false);
  assert.equal(calls.length,1);
});

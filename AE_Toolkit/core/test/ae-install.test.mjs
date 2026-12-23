import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, win32 } from 'node:path';
import { test } from 'node:test';
import { aeVersionMajor, discoverAeInstallations, resolveAeExecutable } from '../dist/src/ae-install.js';
import { HeadlessExecutor } from '../dist/src/headless.js';
import { LocalExecutor } from '../dist/src/local.js';

const standard = (year) => `P:\\Program Files\\Adobe\\Adobe After Effects ${year}\\Support Files`;
const renderer = (dir) => win32.join(dir, 'aerender.exe');
const headless = (dir) => win32.join(dir, 'AfterFX.com');

function mockDiscovery({ files = [], rows = [], env = {}, fileMajors = {} } = {}) {
  const localFiles = new Set(files.map((file) => file.toLowerCase()));
  const checked = [];
  return {
    checked,
    options: {
      platform: 'win32',
      env: { ProgramFiles: 'P:\\Program Files', ...env },
      registry: () => rows,
      isFile: (file) => { checked.push(file); return localFiles.has(file.toLowerCase()); },
      fileMajor: (file) => fileMajors[file] ?? null,
    },
  };
}

test('major parsing handles host build notation and release years', () => {
  assert.equal(aeVersionMajor('25.6.4x97'), 25);
  assert.equal(aeVersionMajor('26.0.0 (Build 5)'), 26);
  assert.equal(aeVersionMajor('27.0x78'), 27);
  assert.equal(aeVersionMajor('2027'), 27);
  assert.equal(aeVersionMajor('x78'), null);
  assert.equal(aeVersionMajor('27000'), null);
});

test('ProgramFiles recognizes all three releases and selects the latest available tool offline', () => {
  const { options } = mockDiscovery({
    files: [renderer(standard(2025)), renderer(standard(2026)), renderer(standard(2027)), headless(standard(2026))],
  });
  assert.deepEqual(discoverAeInstallations(options).map((row) => row.major), [27, 26, 25]);
  assert.equal(resolveAeExecutable('aerender', options).path, renderer(standard(2027)));
  assert.equal(resolveAeExecutable('afterfx', options).path, headless(standard(2026)));
  assert.equal(resolveAeExecutable('aerender', { ...options, host: { version: '25.6x55' } }).path, renderer(standard(2025)));
  assert.equal(resolveAeExecutable('aerender', { ...options, host: { version: '26.0x78' } }).path, renderer(standard(2026)));
  assert.equal(resolveAeExecutable('aerender', { ...options, host: { version: '27.0x82' } }).path, renderer(standard(2027)));
});

test('custom root and registry candidates are deduplicated and support Unicode Windows paths', () => {
  const custom = 'D:\\设计软件\\AE 已安装\\Support Files';
  const separate = 'E:\\应用\\旧版\\Support Files';
  const { options } = mockDiscovery({
    files: [renderer(custom), headless(custom), renderer(separate), renderer(standard(2027))],
    env: { AE_TK_AE_INSTALL_DIR: win32.dirname(custom) },
    rows: [
      { location: custom.toLowerCase(), version: '26.4.1' },
      { location: `"${win32.join(separate, 'AfterFX.exe')}",0`, version: '25.6.4' },
      { location: 'E:\\Removed', version: '27.0' },
    ],
  });
  const installs = discoverAeInstallations(options);
  assert.equal(installs.length, 3);
  assert.equal(installs[0].major, 26);
  assert.equal(installs[0].source, 'install-dir');
  assert.equal(resolveAeExecutable('afterfx', { ...options, host: { version: '26.5' } }).path, headless(custom));
  assert.equal(resolveAeExecutable('aerender', { ...options, host: { version: '25.6.4' } }).path, renderer(separate));
});

test('a reported Support Files path only ranks discovered candidates of the matching major', () => {
  const alternate = 'D:\\Design\\Alternate\\Support Files';
  const untrusted = 'E:\\Untrusted\\Support Files';
  const { options, checked } = mockDiscovery({
    files: [renderer(standard(2026)), renderer(standard(2027)), renderer(alternate), renderer(untrusted)],
    env: { AE_TK_AE_INSTALL_DIR: standard(2026) },
    rows: [{ location: alternate, version: '26.1.0' }],
  });
  assert.equal(resolveAeExecutable('aerender', { ...options, host: {
    installPath: alternate.toLowerCase().replaceAll('\\', '/') + '/', version: '26.4',
  } }).path, renderer(alternate));
  assert.equal(resolveAeExecutable('aerender', { ...options, host: {
    installPath: untrusted, version: '26.4',
  } }).path, renderer(standard(2026)));
  assert.equal(checked.some((path) => path.startsWith(untrusted)), false);
  const noMatch = resolveAeExecutable('aerender', { ...options, host: { installPath: alternate, version: '28.0' } });
  assert.equal(noMatch.path, null);
  assert.match(noMatch.reason, /for AE 28\.x/);
});

test('actual executable metadata takes priority over folder naming', () => {
  const moved = 'D:\\AE\\Support Files';
  const mislabeled = renderer(standard(2027));
  const correct = renderer(moved);
  const { options } = mockDiscovery({
    files: [mislabeled, correct],
    env: { AE_TK_AE_INSTALL_DIR: moved },
    fileMajors: { [mislabeled]: 25, [correct]: 27 },
  });
  const match = resolveAeExecutable('aerender', { ...options, host: { version: '27.0' } });
  assert.equal(match.path, correct);
  assert.equal(match.major, 27);
  assert.equal(resolveAeExecutable('aerender', { ...options, explicit: mislabeled, host: { version: '27.0' } }).path, null);
});

test('a mixed install cannot satisfy a connected host using only the render helper version', () => {
  const installed = standard(2027);
  const helper = renderer(installed);
  const app = win32.join(installed, 'AfterFX.exe');
  const { options } = mockDiscovery({ files: [helper, app], fileMajors: { [helper]: 26, [app]: 27 } });
  for (const version of ['26.0', '27.0']) {
    assert.equal(resolveAeExecutable('aerender', { ...options, host: { version } }).path, null);
    assert.equal(resolveAeExecutable('aerender', { ...options, explicit: helper, host: { version } }).path, null);
  }
});

test('explicit override wins and stale or conflicting environment paths only fall back to the expected major', () => {
  const older = renderer(standard(2025));
  const same = renderer(standard(2026));
  const staleNewer = renderer('D:\\Adobe After Effects 2027\\Support Files');
  const { options } = mockDiscovery({ files: [older, same], env: { AE_TK_AERENDER: older } });
  assert.equal(resolveAeExecutable('aerender', { ...options, explicit: same }).source, 'explicit');
  assert.equal(resolveAeExecutable('aerender', options).source, 'environment');
  const recovered = resolveAeExecutable('aerender', { ...options, host: { version: '26.0.2' } });
  assert.equal(recovered.path, same);
  assert.match(recovered.reason, /AE_TK_AERENDER points to AE 25\.x, expected AE 26\.x/);
  const stale = { ...options, env: { ...options.env, AE_TK_AERENDER: staleNewer } };
  assert.equal(resolveAeExecutable('aerender', stale).path, null);
  assert.equal(resolveAeExecutable('aerender', { ...stale, host: { version: '26.0.0' } }).path, same);
  assert.equal(resolveAeExecutable('aerender', { ...options, explicit: staleNewer }).path, null);
});

test('render and capture follow the selected transport while headless keeps its explicit executable', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ae-install-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, 'Adobe After Effects 2026', 'Support Files', 'AfterFX.com');
  const renderer = join(dirname(bin), 'aerender.exe');
  const projectPath = join(root, 'demo.aep');
  for (const file of [bin, renderer, projectPath, join(root, 'ae-side/headless/runner.jsx'), join(root, 'ae-side/cep-bridge/jsx/host.jsx')]) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'fixture only');
  }
  const background = new HeadlessExecutor({ root, aeBin: bin, projectPath, transport: 'headless' });
  assert.equal(background.status.enabled, true);
  assert.equal(background.status.aeMajor, 26);

  let transport = 'auto';
  const local = new LocalExecutor({
    getInfo: () => ({ connected: true, afterEffects: { version: '27.0' } }),
    getTransport: () => transport,
    getHeadlessStatus: () => background.status,
  });
  const spawn = t.mock.method(local, 'spawnJob', (exe, _project, cmd, warnings) => ({ jobId: 'fixture', pid: null, status: 'running', command: [exe, ...cmd], warnings }));
  const renderArgs = { aerenderPath: renderer, projectPath };
  const frameArgs = { ...renderArgs, outputPath: join(root, 'frame.png'), compName: 'Demo', frame: 0 };
  assert.throws(() => local.startRender(renderArgs), { code: 'AERENDER_NOT_FOUND' });
  assert.throws(() => local.frameCapture(frameArgs), { code: 'AERENDER_NOT_FOUND' });
  assert.equal(spawn.mock.callCount(), 0);
  transport = 'headless';
  assert.equal(local.startRender(renderArgs).command[0], renderer);
  assert.equal(local.frameCapture(frameArgs).command[0], renderer);
  assert.equal(spawn.mock.callCount(), 2);
});

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, lstat, mkdir, mkdtemp, open, readFile, realpath, rename, rm, writeFile, } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { toolkitRoot } from './registry.js';
const STABLE_VERSION = /^(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})$/;
const ARCHIVE_LIMIT = 32 * 1024 * 1024;
const EXPANDED_LIMIT = 64 * 1024 * 1024;
const CEP_ID = 'com.aftereffectsmcp.bridge';
const ZXP = 'dist/AE_Toolkit_CEP_Bridge_v02.zxp';
const CEP_FILES = [
    'CSXS/manifest.xml', 'bg.html', 'index.html', 'css/panel.css', 'js/CSInterface.js',
    'js/panel.js', 'js/settings-store.js', 'js/status-ui.js', 'jsx/host.jsx',
    'META-INF/signatures.xml', 'mimetype',
];
const RELEASE_FILES = new Set([
    'AGENTS.md', 'README.md', 'START_HERE.md', 'CHANGELOG.md', 'NOTICE.md',
    'manifest.json', 'start-ae-toolkit.cmd',
    'docs/MANUAL.md', 'docs/WORKLOG.md', 'docs/EXPERIENCE.md', 'docs/RELEASE.md', 'docs/SBOM.json',
    'config/env.example', 'config/mcp.json.example', 'config/mcp.workbuddy.json',
    'config/mcp.claude-desktop.json', 'config/remote.json',
    'core/package-lock.json', 'core/package.json', 'core/tsconfig.json',
    'core/registry.json', 'core/LICENSE-THIRD-PARTY.md',
    'upstream/fansist-mcp/LICENSE', 'upstream/INVENTORY.md', 'upstream/inventory.json',
    'upstream/pins.json', 'upstream/PINS_REPORT.md',
    'scripts/check-mcp-connection.mjs', 'scripts/bridge-service.mjs', 'scripts/experience-report.mjs',
    'ae-side/SECURITY.md', 'ae-side/AE27_PROBE.jsx', 'ae-side/headless/runner.jsx', ZXP,
]);
const GITHUB_API = 'api.github.com';
const ASSET_HOSTS = new Set([
    GITHUB_API, 'github.com', 'release-assets.githubusercontent.com',
    'objects.githubusercontent.com', 'github-releases.githubusercontent.com',
]);
class UpdateFailure extends Error {
}
function fail(message) {
    throw new UpdateFailure(message);
}
function diskCode(error) {
    const code = error?.code;
    return typeof code === 'string' && /^[A-Z0-9_]+$/.test(code) ? `（${code}）` : '';
}
async function info(path) {
    try {
        return await lstat(path);
    }
    catch (error) {
        if (error.code === 'ENOENT')
            return undefined;
        throw error;
    }
}
function json(bytes, message) {
    try {
        const data = JSON.parse(String(bytes));
        if (data && typeof data === 'object' && !Array.isArray(data))
            return data;
    }
    catch { /* The parse error can contain remote data. */ }
    return fail(message);
}
function version(value) {
    if (typeof value === 'string' && STABLE_VERSION.test(value))
        return value;
    return fail('版本号无效，预期格式为 X.Y.Z。');
}
// Accept a local source preview without allowing prerelease tags or installers into the stable channel.
function localVersion(value) {
    if (typeof value === 'string') {
        const base = value.split('-')[0];
        if (STABLE_VERSION.test(base) && (value === base || /-(?:rc|beta|alpha|dev)\.(?:0|[1-9]\d{0,8})$/.test(value) && value.startsWith(base + '-') && value.split('-').length === 2))
            return value;
    }
    return fail('本机版本号无效，预期 X.Y.Z 或 X.Y.Z-rc.N。');
}
function isNewer(current, next) {
    const a = current.split('-')[0].split('.').map(Number);
    const b = next.split('.').map(Number);
    for (let i = 0; i < a.length; i += 1) {
        if (a[i] !== b[i])
            return b[i] > a[i];
    }
    return current.includes('-') && !next.includes('-');
}
function tokenValue(value) {
    if (typeof value === 'string' && /^[a-zA-Z0-9_-]{1,1024}$/.test(value))
        return value;
}
function gitToken(repository, env) {
    const gitEnv = { ...env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
    delete gitEnv.GIT_ASKPASS;
    delete gitEnv.SSH_ASKPASS;
    delete gitEnv.AE_TK_GITHUB_TOKEN;
    return new Promise((result) => {
        const child = execFile('git', ['-c', 'credential.interactive=false', '-c', 'core.askPass=', 'credential', 'fill'], {
            env: gitEnv, cwd: tmpdir(), timeout: 8_000, maxBuffer: 32_768, windowsHide: true,
        }, (error, stdout) => {
            result(error ? undefined : tokenValue(/^password=([^\r\n]+)$/m.exec(stdout)?.[1]?.trim()));
        });
        child.stdin?.on('error', () => undefined);
        child.stdin?.end(`protocol=https\nhost=github.com\npath=${repository}.git\n\n`);
    });
}
async function npmCi(directory) {
    const args = ['ci', '--omit=dev', '--no-audit', '--no-fund'];
    const cli = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
    const hasLocalCli = (await info(cli))?.isFile();
    const env = { ...process.env };
    delete env.AE_TK_GITHUB_TOKEN;
    delete env.MCP_AE_TOKEN;
    const executable = hasLocalCli ? process.execPath
        : process.platform === 'win32' ? env.ComSpec || join(env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe') : 'npm';
    // The command is fixed. The installation path is passed as the child process cwd.
    const commandArgs = hasLocalCli ? [cli, ...args]
        : process.platform === 'win32' ? ['/d', '/c', 'npm', ...args] : args;
    await new Promise((done, reject) => {
        execFile(executable, commandArgs, {
            cwd: directory, env, timeout: 180_000, maxBuffer: 512_000, windowsHide: true,
        }, (error) => {
            if (error)
                reject(new UpdateFailure(`暂存目录中的 npm ci 失败${diskCode(error)}。请检查 Node.js 的 npm 与依赖下载连接。`));
            else
                done();
        });
    });
}
async function response(request, url, token, binary) {
    const signal = AbortSignal.timeout(binary ? 40_000 : 15_000);
    let current = new URL(url);
    try {
        for (let attempt = 0; attempt < 5; attempt += 1) {
            if (current.protocol !== 'https:' || current.port || current.username || current.password
                || !ASSET_HOSTS.has(current.hostname))
                fail('GitHub 返回了无效的下载地址。');
            const headers = {
                Accept: binary ? 'application/octet-stream' : 'application/vnd.github+json',
                'User-Agent': 'AE-Toolkit-Updater',
            };
            if (current.hostname === GITHUB_API) {
                headers['X-GitHub-Api-Version'] = '2022-11-28';
                if (token)
                    headers.Authorization = `Bearer ${token}`;
            }
            const result = await request(current, { headers, signal, redirect: 'manual' });
            if (![301, 302, 303, 307, 308].includes(result.status))
                return result;
            const location = result.headers.get('location');
            await result.body?.cancel();
            if (!location)
                break;
            current = new URL(location, current);
        }
    }
    catch (error) {
        if (error instanceof UpdateFailure)
            throw error;
        fail('无法连接 GitHub，请检查网络后重试。');
    }
    return fail('GitHub 下载重定向失败。');
}
async function bytes(result, limit) {
    if (!result.ok) {
        await result.body?.cancel();
        fail(`GitHub 请求失败（HTTP ${result.status}）。请检查私有仓库的读取权限与版本附件。`);
    }
    const reader = result.body?.getReader();
    if (!reader)
        fail('GitHub 返回了空的附件。');
    const chunks = [];
    let size = 0;
    try {
        for (;;) {
            const chunk = await reader.read();
            if (chunk.done)
                return Buffer.concat(chunks, size);
            size += chunk.value.byteLength;
            if (size > limit)
                fail('GitHub 附件超过更新器的大小限制。');
            chunks.push(Buffer.from(chunk.value));
        }
    }
    catch (error) {
        if (error instanceof UpdateFailure)
            throw error;
        fail('GitHub 附件接收失败。');
    }
    finally {
        await reader.cancel().catch(() => undefined);
    }
}
function attachment(release, name) {
    const assets = Array.isArray(release.assets) ? release.assets : [];
    const found = assets.filter((asset) => asset && typeof asset === 'object'
        && asset.name === name);
    const id = found[0]?.id;
    if (found.length !== 1 || typeof id !== 'number' || id < 1 || !Number.isSafeInteger(id)) {
        fail(`GitHub 发行版缺少唯一的 ${name} 附件。`);
    }
    return id;
}
function verifyHash(sums, assetName, archive) {
    const matches = sums.toString('utf8').replace(/^\uFEFF/, '').split(/\r?\n/)
        .map((line) => /^([\da-f]{64})[ \t]+\*?([^\r\n]+)$/i.exec(line.trim()))
        .filter((line) => line?.[2] === assetName);
    if (matches.length !== 1 || matches[0]?.[1].toLowerCase() !== createHash('sha256').update(archive).digest('hex')) {
        fail('发行 ZIP 的 SHA-256 校验失败。');
    }
}
function cepAllowed(file) {
    return CEP_FILES.includes(file) ||
        /^(?:css|js|jsx|images)\/[a-zA-Z0-9_.-]+\.(?:css|js|jsx|png|ico|jpg|jpeg|webp|woff2)$/.test(file);
}
function releaseAllowed(file) {
    if (file.startsWith('ae-side/cep-bridge/')) {
        return cepAllowed(file.slice('ae-side/cep-bridge/'.length));
    }
    return RELEASE_FILES.has(file) || /^core\/(?:dist\/src\/[a-z0-9-]+\.js(?:\.map)?|src\/[a-z0-9-]+\.ts)$/.test(file)
        || /^skills\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.md$/.test(file);
}
function validPath(file) {
    return file.length <= 240 && file.split('/').every((part) => /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(part) && !part.endsWith('.')
        && !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part));
}
// Extract only the validated local entry bytes. No external extractor can reinterpret paths or links.
function readArchive(buffer, allowed, allowDirs = false) {
    const invalid = () => fail('发行压缩包格式无效，或条目包含不允许的文件。');
    let end = buffer.length - 22;
    for (; end >= Math.max(0, buffer.length - 65_557); end -= 1) {
        if (buffer.readUInt32LE(end) === 0x06054b50 && end + 22 + buffer.readUInt16LE(end + 20) === buffer.length)
            break;
    }
    if (end < Math.max(0, buffer.length - 65_557) || buffer.readUInt32LE(end + 4) !== 0)
        invalid();
    const count = buffer.readUInt16LE(end + 10);
    const directory = buffer.readUInt32LE(end + 16);
    if (count < 1 || count > 2000 || buffer.readUInt16LE(end + 8) !== count
        || directory + buffer.readUInt32LE(end + 12) !== end)
        invalid();
    const result = new Map();
    const paths = new Set();
    let cursor = directory;
    let total = 0;
    for (let n = 0; n < count; n += 1) {
        if (cursor + 46 > end || buffer.readUInt32LE(cursor) !== 0x02014b50)
            invalid();
        const flags = buffer.readUInt16LE(cursor + 8);
        const method = buffer.readUInt16LE(cursor + 10);
        const compressed = buffer.readUInt32LE(cursor + 20);
        const size = buffer.readUInt32LE(cursor + 24);
        const nameLength = buffer.readUInt16LE(cursor + 28);
        const nameEnd = cursor + 46 + nameLength;
        const next = nameEnd + buffer.readUInt16LE(cursor + 30) + buffer.readUInt16LE(cursor + 32);
        const attrs = buffer.readUInt32LE(cursor + 38);
        const mode = (attrs >>> 16) & 0o170000;
        const localOffset = buffer.readUInt32LE(cursor + 42);
        if (next > end || localOffset + 30 > directory || buffer.readUInt32LE(localOffset) !== 0x04034b50
            || buffer.readUInt16LE(cursor + 34) !== 0 || (flags & ~0x080e) !== 0
            || ![0, 8].includes(method) || ![0, 0o100000, 0o040000].includes(mode) || (attrs & 0x400))
            invalid();
        const nameBytes = buffer.subarray(cursor + 46, nameEnd);
        const entryName = nameBytes.toString('utf8');
        const dir = entryName.endsWith('/');
        const name = dir ? entryName.slice(0, -1) : entryName;
        const lower = name.toLowerCase();
        if (!validPath(name) || paths.has(lower)
            || (dir ? !allowDirs || size !== 0 || mode === 0o100000 : !allowed(name) || mode === 0o040000 || (attrs & 0x10)))
            invalid();
        paths.add(lower);
        const localName = localOffset + 30;
        const localEnd = localName + buffer.readUInt16LE(localOffset + 26);
        const start = localEnd + buffer.readUInt16LE(localOffset + 28);
        if (localEnd - localName !== nameLength || start + compressed > directory
            || buffer.readUInt16LE(localOffset + 6) !== flags || buffer.readUInt16LE(localOffset + 8) !== method
            || !nameBytes.equals(buffer.subarray(localName, localEnd)))
            invalid();
        cursor = next;
        if (dir)
            continue;
        total += size;
        if (total > EXPANDED_LIMIT)
            invalid();
        let content = buffer.subarray(start, start + compressed);
        if (method === 8) {
            try {
                content = inflateRawSync(content, { maxOutputLength: Math.max(1, size) });
            }
            catch {
                invalid();
            }
        }
        if (content.length !== size)
            invalid();
        result.set(name, content);
    }
    if (cursor !== end)
        invalid();
    for (const name of result.keys()) {
        const file = name.toLowerCase();
        // A Windows path cannot be a file and a directory at the same time.
        if (Array.from(paths).some((other) => other.startsWith(`${file}/`)))
            invalid();
    }
    return result;
}
function payload(archive, expectedVersion) {
    const files = readArchive(archive, releaseAllowed);
    const manifest = json(files.get('manifest.json'), '发行包缺少有效的 manifest.json。');
    const versions = ['core/package.json', 'core/package-lock.json', 'core/registry.json'].map((name) => json(files.get(name), `发行包缺少有效的 ${name}。`).version);
    if (manifest.name !== 'AE_Toolkit' || [manifest.version, ...versions].some((v) => v !== expectedVersion)) {
        fail('GitHub 标签与 ZIP 内的工具包版本不一致。');
    }
    for (const name of ['core/dist/src/server.js', 'core/dist/src/updater.js', 'ae-side/headless/runner.jsx',
        'upstream/inventory.json', 'start-ae-toolkit.cmd', ZXP]) {
        if (!files.has(name))
            fail(`发行 ZIP 缺少 ${name}。`);
    }
    const cep = readArchive(files.get(ZXP), cepAllowed, true);
    if (CEP_FILES.some((file) => !cep.has(file)))
        fail('发行 ZXP 缺少 CEP 扩展的必需文件。');
    const xml = cep.get('CSXS/manifest.xml').toString('utf8');
    if (!xml.includes(`ExtensionBundleId="${CEP_ID}"`)
        || /ExtensionBundleVersion="([^"]+)"/.exec(xml)?.[1] !== expectedVersion) {
        fail('发行 ZXP 的 CEP 扩展 ID 或版本不一致。');
    }
    for (const [name, content] of cep) {
        if (name === 'mimetype' || name === 'META-INF/signatures.xml')
            continue;
        if (!files.get(`ae-side/cep-bridge/${name}`)?.equals(content))
            fail('发行 ZXP 与 ZIP 内的 CEP 源码不一致。');
    }
    return { files, cep };
}
async function developmentTree(root) {
    for (let dir = root;; dir = dirname(dir)) {
        if (await info(join(dir, '.git')))
            return true;
        if (dirname(dir) === dir)
            return false;
    }
}
async function safeDestination(root, file, directory = false) {
    const parts = file.split('/');
    let target = root;
    for (const [i, part] of parts.entries()) {
        target = join(target, part);
        const stat = await info(target);
        if (!stat)
            return false;
        const needsDirectory = directory || i < parts.length - 1;
        if (stat.isSymbolicLink() || (needsDirectory ? !stat.isDirectory() : !stat.isFile())) {
            fail(`安装路径包含链接或意外文件类型（${file}）。`);
        }
    }
    return true;
}
async function writePayload(root, files) {
    for (const [file, content] of files) {
        const path = join(root, file);
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, content, { flag: 'wx' });
    }
}
async function removeStage(root, stage) {
    const child = relative(root, stage);
    if (child.startsWith('.ae-toolkit-update-') && !child.includes(sep) && !isAbsolute(child)) {
        await rm(stage, { recursive: true, force: true });
    }
}
async function lock(directory) {
    const path = join(directory, '.ae-toolkit-update.lock');
    const file = await open(path, 'wx').catch((error) => {
        if (error.code === 'EEXIST')
            fail('该安装位置已有更新任务，请等待其完成后重试。');
        throw error;
    });
    return async () => {
        await file.close();
        await rm(path, { force: true });
    };
}
async function productionDependenciesMatch(root, files) {
    const nextLock = json(files.get('core/package-lock.json'), '发行包的依赖锁无效。');
    try {
        const oldLock = json(await readFile(join(root, 'core/package-lock.json')), '本机依赖锁无效。');
        const difference = (lockContents) => Object.fromEntries(Object.entries(lockContents.packages)
            .filter(([name, pkg]) => name && pkg && !pkg.dev));
        const before = difference(oldLock);
        if (!Object.keys(before).length || !isDeepStrictEqual(before, difference(nextLock)))
            return false;
        const nextPackage = json(files.get('core/package.json'), '发行包的 package.json 无效。');
        for (const name of Object.keys(nextPackage.dependencies)) {
            if (!/^(?:@[\w.-]+\/)?[\w-][\w.-]*$/.test(name)
                || !await safeDestination(root, `core/node_modules/${name}/package.json`))
                return false;
            const installed = json(await readFile(join(root, 'core/node_modules', name, 'package.json')), '本机依赖无效。');
            if (installed.version !== before[`node_modules/${name}`]?.version)
                return false;
        }
        return true;
    }
    catch {
        return false;
    }
}
async function installRelease(ctx, root, expectedVersion, files, cep) {
    const free = await lock(root);
    const releaseLocks = [free];
    const rollbacks = [];
    const stages = [];
    let preserveBackups = false;
    let cepNotice = '当前用户目录没有已安装的 CEP 扩展。';
    try {
        if (!isNewer(version(json(await readFile(join(root, 'manifest.json')), '本机 manifest.json 无效。').version), expectedVersion)) {
            return `本机已安装 v${expectedVersion} 或更高版本。`;
        }
        // Update only packaged files. Keep the operator's release source and unrelated files.
        files.delete('config/remote.json');
        for (const path of files.keys())
            await safeDestination(root, path);
        const hasModules = await safeDestination(root, 'core/node_modules', true);
        const keepModules = hasModules && await productionDependenciesMatch(root, files);
        const stage = await mkdtemp(join(root, '.ae-toolkit-update-'));
        stages.push({ root, path: stage });
        const incoming = join(stage, 'incoming');
        const backup = join(stage, 'backup');
        await writePayload(incoming, files);
        await ctx.installDependencies(join(incoming, 'core'));
        if (!await safeDestination(incoming, 'core/node_modules', true))
            fail('npm ci 未生成依赖目录。');
        const appData = ctx.env.APPDATA;
        if (!appData || !isAbsolute(appData))
            fail('无法定位当前用户的 Adobe CEP 安装目录。');
        const userRoot = await realpath(appData);
        const installed = `Adobe/CEP/extensions/${CEP_ID}`;
        let cepChange;
        if (await safeDestination(userRoot, installed, true)) {
            const cepRoot = join(userRoot, 'Adobe', 'CEP');
            releaseLocks.push(await lock(cepRoot));
            if (!await safeDestination(userRoot, `${installed}/CSXS/manifest.xml`))
                fail('现有 CEP 扩展缺少 manifest.xml。');
            const installedXml = await readFile(join(userRoot, installed, 'CSXS', 'manifest.xml'), 'utf8');
            if (!installedXml.includes(`ExtensionBundleId="${CEP_ID}"`))
                fail('已安装 CEP 与 AE Toolkit 的扩展 ID 不一致。');
            const cepVersion = version(/ExtensionBundleVersion="([^"]+)"/.exec(installedXml)?.[1]);
            if (isNewer(expectedVersion, cepVersion)) {
                fail(`已安装的 CEP 扩展 v${cepVersion} 高于此发行版。请确认 MCP 连接器对应的工具包安装目录。`);
            }
            const cepStage = await mkdtemp(join(cepRoot, '.ae-toolkit-update-'));
            stages.push({ root: cepRoot, path: cepStage });
            cepChange = {
                incoming: join(cepStage, 'incoming'), backup: join(cepStage, 'backup'),
                target: join(userRoot, installed),
            };
            await writePayload(cepChange.incoming, cep);
        }
        // All validation and dependency installation finish before the first live replacement.
        if (!keepModules) {
            const modules = join(root, 'core', 'node_modules');
            const old = join(backup, 'core', 'node_modules');
            if (hasModules) {
                await mkdir(dirname(old), { recursive: true });
                await rename(modules, old);
                rollbacks.push(() => rename(old, modules));
            }
            await rename(join(incoming, 'core', 'node_modules'), modules);
            rollbacks.push(() => rename(modules, join(incoming, 'core', 'node_modules')));
        }
        if (cepChange) {
            const { target, backup: old, incoming: next } = cepChange;
            await rename(target, old);
            rollbacks.push(() => rename(old, target));
            await rename(next, target);
            rollbacks.push(() => rename(target, next));
            cepNotice = '已更新当前用户的 CEP 扩展。请在方便时重启 After Effects 以加载它。';
        }
        for (const file of [...files.keys()].filter((name) => name !== 'manifest.json').concat('manifest.json')) {
            const target = join(root, file);
            const old = join(backup, file);
            const existed = await safeDestination(root, file);
            if (existed) {
                await mkdir(dirname(old), { recursive: true });
                await copyFile(target, old);
            }
            await mkdir(dirname(target), { recursive: true });
            await rename(join(incoming, file), target);
            rollbacks.push(existed ? () => rename(old, target) : () => rm(target));
        }
        preserveBackups = true;
        const backupNotice = `旧版工具包备份位于 ${backup}。${cepChange ? ` CEP 备份位于 ${cepChange.backup}。` : ''}`;
        return `已安装 帧伴 FrameMate v${expectedVersion}。请在方便时重启 MCP 客户端或共享桥接服务以加载新版。${cepNotice} ${backupNotice}`;
    }
    catch (error) {
        for (const undo of rollbacks.reverse()) {
            try {
                await undo();
            }
            catch {
                preserveBackups = true;
            }
        }
        if (preserveBackups)
            return fail(`更新失败，部分自动回退未完成。备份保存在 ${stages.map((entry) => entry.path).join(' 和 ')}。`);
        if (error instanceof UpdateFailure)
            throw error;
        return fail(`安装失败${diskCode(error)}，已恢复更改。若文件正在使用，请在方便时关闭占用程序后重试。`);
    }
    finally {
        for (const entry of stages) {
            const target = preserveBackups ? join(entry.path, 'incoming') : entry.path;
            if (target === entry.path)
                await removeStage(entry.root, entry.path).catch(() => undefined);
            else if (relative(entry.path, target) === 'incoming')
                await rm(target, { recursive: true, force: true }).catch(() => undefined);
        }
        for (const release of releaseLocks.reverse())
            await release().catch(() => undefined);
    }
}
export async function runUpdateWithContext(action, ctx) {
    let latest;
    let available;
    try {
        if (action !== 'check' && action !== 'install')
            fail('未知的更新操作。');
        const root = await realpath(ctx.root);
        const local = json(await readFile(join(root, 'manifest.json')), '本机 manifest.json 无效。');
        const current = localVersion(local.version);
        const config = await readFile(join(root, 'config', 'remote.json')).catch(() => fail('更新来源无法读取。请检查工具包 config/remote.json 是否存在且可读。'));
        const { repository } = json(config, '更新来源配置无效。');
        if (typeof repository !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_.-]{1,100}$/.test(repository)
            || repository.endsWith('/.') || repository.endsWith('/..'))
            fail('GitHub 仓库配置必须为 owner/repository。');
        const api = `https://${GITHUB_API}/repos/${repository}`;
        let token = tokenValue(ctx.env.AE_TK_GITHUB_TOKEN?.trim());
        let metadata = await response(ctx.request, `${api}/releases/latest`, token, false);
        if (!token && [401, 403, 404].includes(metadata.status)) {
            token = tokenValue(await ctx.credential(repository));
            if (token) {
                await metadata.body?.cancel();
                metadata = await response(ctx.request, `${api}/releases/latest`, token, false);
            }
        }
        const release = json(await bytes(metadata, 2 * 1024 * 1024), 'GitHub 发行版响应无效。');
        if (release.draft || release.prerelease || typeof release.tag_name !== 'string' || !release.tag_name.startsWith('v')) {
            fail('GitHub 最新发行版缺少稳定版本标签。');
        }
        latest = version(release.tag_name.slice(1));
        available = isNewer(current, latest);
        if (!available)
            return { ok: true, available, version: latest, message: current.includes('-') ? `当前为开发预览 v${current}；最新稳定版 v${latest}，不会自动降级。` : `本机 v${current} 已是最新版本。` };
        const name = `AE_Toolkit_v${latest}_dist.zip`;
        const zipId = attachment(release, name);
        const sumsId = attachment(release, 'SHA256SUMS.txt');
        if (action === 'check')
            return { ok: true, available, version: latest, message: `可更新至 帧伴 FrameMate v${latest}。` };
        const sum = await bytes(await response(ctx.request, `${api}/releases/assets/${sumsId}`, token, true), 128 * 1024);
        const zip = await bytes(await response(ctx.request, `${api}/releases/assets/${zipId}`, token, true), ARCHIVE_LIMIT);
        verifyHash(sum, name, zip);
        const { files, cep } = payload(zip, latest);
        if (current.includes('-') || await developmentTree(resolve(ctx.root)) || await developmentTree(root) || ctx.platform !== 'win32') {
            const download = await mkdtemp(join(ctx.downloads, 'ae-toolkit-download-'));
            const archive = join(download, name);
            await writeFile(archive, zip, { flag: 'wx' });
            await writeFile(join(download, 'SHA256SUMS.txt'), sum, { flag: 'wx' });
            const reason = current.includes('-') ? '检测到开发预览版，只下载稳定安装包，不覆盖开发目录。' : ctx.platform === 'win32' ? '检测到 Git 工作区。' : '自动安装支持 Windows。';
            return {
                ok: true, available, version: latest,
                message: `${reason}已校验的 v${latest} 发行包保存在 ${archive}。请解压到独立的 Windows 安装目录，按发行说明安装。`,
            };
        }
        const message = await installRelease(ctx, root, latest, files, cep);
        return { ok: true, available: false, version: latest, message };
    }
    catch (error) {
        const message = error instanceof UpdateFailure ? error.message : `更新失败${diskCode(error)}。请检查安装目录与网络。`;
        return { ok: false, version: latest, available, message };
    }
}
export async function runUpdate(action) {
    let root;
    try {
        root = toolkitRoot();
    }
    catch {
        return { ok: false, message: '无法定位 AE Toolkit 安装目录。' };
    }
    return runUpdateWithContext(action, {
        root,
        env: process.env,
        platform: process.platform,
        request: fetch,
        credential: (repository) => gitToken(repository, process.env),
        installDependencies: npmCi,
        downloads: tmpdir(),
    });
}
//# sourceMappingURL=updater.js.map
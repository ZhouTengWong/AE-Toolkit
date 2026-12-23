import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, win32 } from 'node:path';

type Executable = 'aerender' | 'afterfx';
type InstallSource = 'install-dir' | 'registry' | 'program-files';
const BINARIES = { aerender: 'aerender.exe', afterfx: 'AfterFX.com' };
const ENV_OVERRIDES = { aerender: 'AE_TK_AERENDER', afterfx: 'AE_TK_AFTERFX' };
const RELEASE_YEARS = [2027, 2026, 2025];
const REQUIRE = createRequire(import.meta.url);

export interface AeHostInstallation {
  version?: string;
  installPath?: string;
}

export interface AeInstallation {
  supportDir: string;
  major: number | null;
  source: InstallSource;
  aerender: string | null;
  afterfx: string | null;
}

interface RegistryInstallation {
  location: string;
  version?: string;
}

interface DiscoveryOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  registry?: () => readonly RegistryInstallation[];
  isFile?: (path: string) => boolean;
  fileMajor?: (path: string) => number | null;
}

interface ExecutableOptions extends DiscoveryOptions {
  explicit?: string;
  host?: AeHostInstallation;
}

export interface AeExecutableResolution {
  path: string | null;
  major: number | null;
  source: InstallSource | 'explicit' | 'environment' | null;
  reason?: string;
}

const REGISTRY_QUERY = String.raw`
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$rows = foreach ($view in 'Registry64','Registry32') {
  foreach ($hive in 'LocalMachine','CurrentUser') {
    try { $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, $view) } catch { continue }
    try {
      $adobe = $base.OpenSubKey('SOFTWARE\Adobe\After Effects')
      if ($adobe) {
        foreach ($version in $adobe.GetSubKeyNames()) {
          if ($version -notmatch '^\d') { continue }
          $key = $adobe.OpenSubKey($version)
          if (!$key) { continue }
          foreach ($field in 'InstallPath','InstallLocation','InstallationPath','ApplicationPath') {
            $location = $key.GetValue($field)
            if ($location -is [string] -and $location) { @{location=$location; version=$version} }
          }
          $key.Close()
        }
        $adobe.Close()
      }
      $apps = $base.OpenSubKey('SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\AfterFX.exe')
      if ($apps) {
        $location = $apps.GetValue('')
        if ($location -is [string] -and $location) { @{location=$location} }
        $apps.Close()
      }
      $uninstall = $base.OpenSubKey('SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall')
      if ($uninstall) {
        foreach ($id in $uninstall.GetSubKeyNames()) {
          $key = $uninstall.OpenSubKey($id)
          if (!$key) { continue }
          $name = $key.GetValue('DisplayName')
          if ($name -match '^Adobe After Effects(?:\s|$)' -and $name -notmatch '\bBeta\b') {
            $version = $key.GetValue('DisplayVersion')
            foreach ($field in 'InstallLocation','DisplayIcon') {
              $location = $key.GetValue($field)
              if ($location -is [string] -and $location) { @{location=$location; version=$version} }
            }
          }
          $key.Close()
        }
        $uninstall.Close()
      }
    } finally { $base.Close() }
  }
}
ConvertTo-Json -InputObject @($rows) -Compress
`;

let registryCache: { at: number; rows: RegistryInstallation[] } | undefined;

function systemDirectory(): string {
  return win32.join(process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows', 'System32');
}

function readRegistry(): readonly RegistryInstallation[] {
  const now = Date.now();
  if (registryCache && now - registryCache.at < 60_000) return registryCache.rows;
  let rows: RegistryInstallation[] = [];
  try {
    const powershell = win32.join(systemDirectory(), 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const json = execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', REGISTRY_QUERY], {
      encoding: 'utf8', windowsHide: true, timeout: 3_000, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const parsed: unknown = JSON.parse(json);
    if (Array.isArray(parsed)) rows = parsed.filter((row) => row && typeof row.location === 'string');
  } catch { /* Program Files and configured paths remain available. */ }
  registryCache = { at: Date.now(), rows };
  return rows;
}

export function aeVersionMajor(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{1,4})(?=$|[.\sx(])/i.exec(value.trim());
  if (!match) return null;
  const version = Number(match[1]);
  return version >= 2000 ? version - 2000 : version || null;
}

function folderMajor(supportDir: string): number | null {
  if (win32.basename(supportDir).toLowerCase() !== 'support files') return null;
  const folder = win32.basename(win32.dirname(supportDir));
  const match = /^Adobe After Effects (\d{4})$/i.exec(folder);
  return match ? aeVersionMajor(match[1]) : null;
}

function isFile(path: string): boolean {
  try { return statSync(path).isFile(); }
  catch { return false; }
}

function loadVersionReader(): (file: string) => number | null {
  const koffi: typeof import('koffi') = REQUIRE('koffi');
  const library = koffi.load(win32.join(systemDirectory(), 'version.dll'));
  const getSize = library.func('uint32_t __stdcall GetFileVersionInfoSizeW(str16, _Out_ uint32_t *)');
  const fill = library.func('int __stdcall GetFileVersionInfoW(str16, uint32_t, uint32_t, void *)');
  const query = library.func('int __stdcall VerQueryValueW(const void *, str16, _Out_ void **, _Out_ uint32_t *)');
  return (file) => {
    const size = getSize(file, [0]);
    if (!size) return null;
    const data = Buffer.alloc(size);
    const value = [null];
    const length = [0];
    if (!fill(file, 0, size, data) || !query(data, '\\', value, length) || length[0] < 52 || !value[0]) return null;
    const info: number[] = koffi.decode(value[0], 'uint32_t', 13);
    if (info[0] !== 0xfeef04bd) return null;
    const productMajor = info[4] >>> 16;
    const fileMajor = info[2] >>> 16;
    return productMajor >= 7 ? productMajor : fileMajor >= 7 ? fileMajor : null;
  };
}

let readVersionMajor: ReturnType<typeof loadVersionReader> | undefined;

function windowsFileMajor(file: string): number | null {
  if (process.platform !== 'win32') return null;
  try {
    readVersionMajor ??= loadVersionReader();
    return readVersionMajor(file);
  } catch { return null; }
}

function drivePath(value: unknown): string | null {
  if (typeof value !== 'string' || !/^[a-z]:[\\/]/i.test(value) || /[\0\r\n]/.test(value)) return null;
  return win32.normalize(value).replace(/[\\/]$/, '');
}

function supportDirectory(location: string): string {
  if (/^(?:AfterFX\.(?:exe|com)|aerender\.exe)$/i.test(win32.basename(location))) return win32.dirname(location);
  return win32.basename(location).toLowerCase() === 'support files' ? location : win32.join(location, 'Support Files');
}

function registryPath(location: unknown): string | null {
  if (typeof location !== 'string') return null;
  const cleaned = location.trim().replace(/,\s*-?\d+$/, '').replace(/^"|"$/g, '');
  return drivePath(cleaned);
}

export function discoverAeInstallations(options: DiscoveryOptions = {}): AeInstallation[] {
  if ((options.platform ?? process.platform) !== 'win32') return [];
  const env = options.env ?? process.env;
  const hasFile = options.isFile ?? isFile;
  const majorOfFile = options.fileMajor ?? windowsFileMajor;
  const installations = new Map<string, AeInstallation>();

  function add(location: string, source: InstallSource, version?: unknown): void {
    const supportDir = supportDirectory(location);
    const key = supportDir.toLowerCase();
    const registeredMajor = aeVersionMajor(version);
    const previous = installations.get(key);
    if (previous) {
      previous.major ??= registeredMajor;
      return;
    }
    const aerender = win32.join(supportDir, BINARIES.aerender);
    const afterfx = win32.join(supportDir, BINARIES.afterfx);
    const ae = win32.join(supportDir, 'AfterFX.exe');
    const hasAerender = hasFile(aerender);
    const hasAfterfx = hasFile(afterfx);
    if (!hasAerender && !hasAfterfx) return;
    const versionPath = hasFile(ae) ? ae : hasAfterfx ? afterfx : aerender;
    installations.set(key, {
      supportDir, source,
      major: majorOfFile(versionPath) ?? registeredMajor ?? folderMajor(supportDir),
      aerender: hasAerender ? aerender : null,
      afterfx: hasAfterfx ? afterfx : null,
    });
  }

  const custom = drivePath(env.AE_TK_AE_INSTALL_DIR);
  if (custom) add(custom, 'install-dir');
  for (const row of (options.registry ?? readRegistry)()) {
    const location = registryPath(row.location);
    if (location) add(location, 'registry', row.version);
  }
  const roots = new Set([env.ProgramW6432, env.ProgramFiles, `${env.SystemDrive || 'C:'}\\Program Files`]);
  for (const rawRoot of roots) {
    const root = drivePath(rawRoot);
    if (!root) continue;
    const adobe = win32.join(root, 'Adobe');
    for (const year of RELEASE_YEARS) add(win32.join(adobe, `Adobe After Effects ${year}`), 'program-files');
    add(win32.join(adobe, 'Adobe After Effects'), 'program-files');
  }
  return [...installations.values()].sort((left, right) =>
    Number(right.source === 'install-dir') - Number(left.source === 'install-dir') || (right.major ?? 0) - (left.major ?? 0));
}

export function resolveAeExecutable(kind: Executable, options: ExecutableOptions = {}): AeExecutableResolution {
  const env = options.env ?? process.env;
  const hasFile = options.isFile ?? isFile;
  const majorOfFile = options.fileMajor ?? windowsFileMajor;
  const hostMajor = aeVersionMajor(options.host?.version);
  const fromEnvironment = env[ENV_OVERRIDES[kind]];
  const override = options.explicit || fromEnvironment;
  const setting = options.explicit ? (kind === 'aerender' ? 'aerenderPath' : 'aeBin') : ENV_OVERRIDES[kind];
  let overrideMajor: number | null = null;
  let warning: string | undefined;

  if (override) {
    const platform = options.platform ?? process.platform;
    const path = platform === 'win32' ? win32.resolve(override) : resolve(override);
    const fileExists = hasFile(path);
    const supportDir = win32.dirname(path);
    const ae = win32.join(supportDir, 'AfterFX.exe');
    const appMajor = hasFile(ae) ? majorOfFile(ae) : null;
    overrideMajor = (fileExists ? majorOfFile(path) : null)
      ?? appMajor ?? folderMajor(supportDir);
    const appMatches = appMajor === null || appMajor === hostMajor;
    if (fileExists && (hostMajor === null || (hostMajor === overrideMajor && appMatches))) {
      return { path, major: overrideMajor, source: options.explicit ? 'explicit' : 'environment' };
    }
    warning = !fileExists ? `${setting} does not point to a file: ${path}`
      : !appMatches && overrideMajor === hostMajor ? `${setting} is beside AfterFX.exe for AE ${appMajor}.x, expected AE ${hostMajor}.x.`
      : `${setting} points to ${overrideMajor === null ? 'an unverified AE version' : `AE ${overrideMajor}.x`}, expected AE ${hostMajor}.x.`;
    if (options.explicit) return { path: null, major: hostMajor ?? overrideMajor, source: null, reason: warning };
  }

  const expectedMajor = hostMajor ?? overrideMajor;
  const hostPath = drivePath(options.host?.installPath)?.toLowerCase();
  const installed = discoverAeInstallations(options);
  // Compare the host hint with candidates already found locally. Do not stat a
  // host-supplied path or use it to construct executable paths.
  const exactInstallation = hostPath ? installed.find((row) => row.supportDir.toLowerCase() === hostPath) : undefined;
  const candidates = exactInstallation ? [exactInstallation, ...installed.filter((row) => row !== exactInstallation)] : installed;
  for (const row of candidates) {
    const path = row[kind];
    if (!path) continue;
    const major = majorOfFile(path) ?? row.major;
    if (expectedMajor !== null && (major !== expectedMajor || (row.major !== null && row.major !== expectedMajor))) continue;
    return { path, major, source: row.source, ...(warning ? { reason: warning } : {}) };
  }

  const requested = expectedMajor === null ? '' : ` for AE ${expectedMajor}.x`;
  const hint = kind === 'aerender' ? ' or pass aerenderPath' : '';
  return {
    path: null, major: expectedMajor, source: null,
    reason: `${warning ? `${warning} ` : ''}${BINARIES[kind]} not found${requested}. Set ${ENV_OVERRIDES[kind]} or AE_TK_AE_INSTALL_DIR${hint}.`,
  };
}

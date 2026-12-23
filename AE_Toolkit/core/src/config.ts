// Bridge configuration.
// Derived from Fansist/MCP @ 9f4e095 (MIT, Copyright (c) 2026 After Effects MCP contributors).
// Modifications by AE Toolkit:
//   1. port candidates + automatic fallback (never hardcode Adobe's 3100);
//   2. persist the elected port back to the shared config file;
//   3. keep the Fansist field names AND MCP_AE_* env names intact so the
//      vendored CEP panel (ae-side/cep-bridge/js/panel.js) works unchanged.
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export interface ConnectorConfig {
  host: string;
  port: number;
  token: string;
  requestTimeoutMs: number;
  allowRawScripting: boolean;
  portCandidates: number[];
}

/** Ports deliberately avoided: 3100 (Adobe built-in MCP, D-level local read),
 *  8787 (aftr), 11488 (JUNKDOGE-JOE), 19728 is our own default, 8790-8794 (pouulll),
 *  47670 (LiamcKerr), 8767/8768 (shuang66866), 3001 (adb-mcp). */
export const FORBIDDEN_PORTS = [3100, 8787, 11488, 8790, 8791, 8792, 8793, 8794, 47670, 8767, 8768, 3001];
export const DEFAULT_PORT_CANDIDATES = [19728, 19729, 19730, 11489, 8795];

const CONFIG_PATH = process.env.MCP_AE_CONFIG_PATH || join(homedir(), '.after-effects-mcp', 'config.json');

function numberEnv(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function readSharedConfig(): Partial<ConnectorConfig> {
  try { return JSON.parse(readFileSync(CONFIG_PATH, 'utf8')) as Partial<ConnectorConfig>; }
  catch { return {}; }
}

function parseCandidates(raw: string | undefined, fallback: number[]): number[] {
  if (!raw) return fallback;
  const parsed = raw.split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n >= 1024 && n <= 65535);
  return parsed.length ? parsed : fallback;
}

export function loadConfig(): ConnectorConfig {
  const saved = readSharedConfig();
  const explicitPort = process.env.MCP_AE_PORT ? numberEnv(process.env.MCP_AE_PORT, 0) : saved.port;
  const candidates = parseCandidates(process.env.AE_TK_PORT_CANDIDATES, DEFAULT_PORT_CANDIDATES);
  const config: ConnectorConfig = {
    host: process.env.MCP_AE_HOST || saved.host || '127.0.0.1',
    port: explicitPort || candidates[0] || 19728,
    token: process.env.MCP_AE_TOKEN || saved.token || randomBytes(32).toString('hex'),
    requestTimeoutMs: numberEnv(process.env.MCP_AE_TIMEOUT_MS, saved.requestTimeoutMs || 30_000),
    allowRawScripting: process.env.MCP_AE_ALLOW_RAW_SCRIPT === '1' || process.env.AE_TK_ALLOW_RAW_SCRIPT === '1' || saved.allowRawScripting === true,
    portCandidates: candidates,
  };
  if (config.host !== '127.0.0.1' && config.host !== 'localhost' && config.host !== '::1' && process.env.MCP_AE_ALLOW_REMOTE !== '1') {
    throw new Error('Refusing non-loopback bridge host. Set MCP_AE_ALLOW_REMOTE=1 to override.');
  }
  if (FORBIDDEN_PORTS.includes(config.port)) {
    throw new Error(`Refusing port ${config.port}: reserved by another AE bridge / Adobe built-in MCP.`);
  }
  if (!Number.isInteger(config.port) || config.port < 1024 || config.port > 65535) {
    throw new Error(`Invalid MCP_AE_PORT: ${config.port}`);
  }
  return config;
}

export function persistConfig(config: ConnectorConfig, electedPort?: number): void {
  const port = electedPort ?? config.port;
  const payload = {
    host: config.host,
    port,
    token: config.token,
    requestTimeoutMs: config.requestTimeoutMs,
    allowRawScripting: config.allowRawScripting,
  };
  const serialized = JSON.stringify(payload, null, 2);
  // AE-002: two server instances used to rewrite this shared file on EVERY
  // startup, flipping `port` back and forth while the CEP panel followed only
  // the last writer. If the on-disk payload is already identical, do nothing.
  try {
    if (readFileSync(CONFIG_PATH, 'utf8') === serialized) return;
  } catch { /* missing / unreadable -> (re)create below */ }
  mkdirSync(dirname(CONFIG_PATH), { recursive: true, mode: 0o700 });
  // Atomic replace: write a same-directory temp file, then rename. Readers
  // never observe a half-written JSON document.
  const tmp = `${CONFIG_PATH}.${process.pid}.tmp`;
  writeFileSync(tmp, serialized, { mode: 0o600 });
  try {
    renameSync(tmp, CONFIG_PATH);
  } catch (error) {
    // Never truncate the published config while CEP may be reading it. If
    // Windows refuses the replace, retain the last working address and fail.
    try { unlinkSync(tmp); } catch { /* best effort */ }
    throw error;
  }
  try { chmodSync(CONFIG_PATH, 0o600); } catch { /* Windows does not implement POSIX modes. */ }
}

export { CONFIG_PATH };

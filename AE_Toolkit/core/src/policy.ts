// Policy gates. Defaults are fail-closed: raw eval OFF, confirm ON, loopback only.
import type { RegistryOperation } from './registry.js';
import { loadConfig } from './config.js';

export interface ToolkitPolicy {
  readonly: boolean;
  allowRawScript: boolean;
  allowedDomains: string[];
  maxOps: number;
  requireConfirm: boolean;
}

function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/**
 * D2 (v0.2.3): raw-script switch precedence, from strongest to weakest.
 *   1. An EXPLICIT environment variable wins. '1' opens; '0' (or any other
 *      explicit value) closes. This is what makes `AE_TK_ALLOW_RAW_SCRIPT=0`
 *      able to override `config.json: allowRawScripting=true`.
 *   2. When NO env var is set, fall back to loadConfig().allowRawScripting,
 *      which reads the shared config file's saved flag.
 *   3. Anything unreadable/broken -> false (fail-closed).
 * One-way dependency: policy -> config; config.ts never imports policy.ts.
 * `AE_TK_REQUIRE_CONFIRM` and all other gates are untouched; raw eval stays
 * OFF by default and still needs confirm:true for script.execute.
 */
export function resolveAllowRawScript(): boolean {
  const tk = process.env.AE_TK_ALLOW_RAW_SCRIPT;
  const ae = process.env.MCP_AE_ALLOW_RAW_SCRIPT;
  // Accept both names: AE_TK_* is the toolkit convention, MCP_AE_* is the
  // vendored Fansist panel convention. They must never disagree silently.
  if (tk !== undefined || ae !== undefined) return tk === '1' || ae === '1';
  try { return loadConfig().allowRawScripting === true; }
  catch { return false; }
}

/** True when the config wants raw eval ON but an explicit env var forces it OFF. */
export function rawScriptConflict(): { conflict: boolean; detail: string } {
  try {
    const wants = loadConfig().allowRawScripting === true;
    const forcedOff = (process.env.AE_TK_ALLOW_RAW_SCRIPT === '0' || process.env.MCP_AE_ALLOW_RAW_SCRIPT === '0')
      && process.env.AE_TK_ALLOW_RAW_SCRIPT !== '1' && process.env.MCP_AE_ALLOW_RAW_SCRIPT !== '1';
    if (!wants || !forcedOff) return { conflict: false, detail: '' };
    return {
      conflict: true,
      detail: 'WARN: config.allowRawScripting=true but an explicit env var (AE_TK_ALLOW_RAW_SCRIPT=0 / MCP_AE_ALLOW_RAW_SCRIPT=0) overrides it; raw eval stays OFF. Explicit env always wins over config.',
    };
  } catch { return { conflict: false, detail: '' }; }
}

export function loadPolicy(): ToolkitPolicy {
  const domains = (process.env.AE_TK_ALLOW_DOMAINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return {
    readonly: process.env.AE_TK_READONLY === '1',
    allowRawScript: resolveAllowRawScript(),
    allowedDomains: domains,
    maxOps: intEnv('AE_TK_MAX_OPS', 100),
    requireConfirm: process.env.AE_TK_REQUIRE_CONFIRM !== '0',
  };
}

export interface DecisionContext {
  confirm: boolean;
  batch: boolean;
  operationCount: number;
  dryRun: boolean;
}

export interface Decision { allowed: boolean; code?: string; message?: string }

const ALLOW: Decision = { allowed: true };
const DENY = (code: string, message: string): Decision => ({ allowed: false, code, message });

/** Order matters: the cheapest / most structural gate wins first. */
export function evaluateOperation(op: RegistryOperation, policy: ToolkitPolicy, ctx: DecisionContext): Decision {
  if (ctx.operationCount > policy.maxOps) {
    return DENY('TOO_MANY_OPERATIONS', `${ctx.operationCount} operations exceed AE_TK_MAX_OPS=${policy.maxOps}`);
  }
  if (policy.readonly && op.access !== 'read') {
    return DENY('READONLY_MODE', `AE_TK_READONLY=1 blocks ${op.name} (${op.access})`);
  }
  if (policy.allowedDomains.length && !policy.allowedDomains.includes(op.domain)) {
    return DENY('DOMAIN_BLOCKED', `domain "${op.domain}" is not in AE_TK_ALLOW_DOMAINS`);
  }
  if (op.raw && !policy.allowRawScript) {
    return DENY('RAW_SCRIPT_DISABLED', `${op.name} requires AE_TK_ALLOW_RAW_SCRIPT=1; raw eval is off by default`);
  }
  if (op.destructive && policy.requireConfirm && !ctx.confirm) {
    return DENY('CONFIRMATION_REQUIRED', `${op.name} is destructive; pass confirm:true explicitly`);
  }
  if (ctx.batch && ctx.operationCount > 1 && !op.batchSafe) {
    return DENY('BATCH_FORBIDDEN', `${op.name} cannot run inside batch.execute (host.jsx enforces the same rule)`);
  }
  return ALLOW;
}

export function describePolicy(policy: ToolkitPolicy): Record<string, unknown> {
  return {
    readonly: policy.readonly,
    allowRawScript: policy.allowRawScript,
    allowedDomains: policy.allowedDomains.length ? policy.allowedDomains : 'all',
    maxOps: policy.maxOps,
    requireConfirm: policy.requireConfirm,
  };
}

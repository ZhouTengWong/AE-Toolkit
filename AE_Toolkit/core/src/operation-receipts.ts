import type { AeBridge } from './bridge.js';
import { ToolkitError } from './errors.js';
import { requestSignature } from './request-signature.js';
import type { JsonValue } from './types.js';

// Per bridge, shared across its concurrent MCP sessions. AE's own cache is
// authoritative for host writes. Here we also compare the ENTIRE ordered plan
// before the first step, including changes to later steps of batch:false.
interface Receipt {
  signature: string;
  locals: Map<number, Promise<JsonValue>>;
}
const byBridge = new WeakMap<AeBridge, Map<string, Receipt>>();

export function claimPlan(bridge: AeBridge, key: string, plan: unknown) {
  let cache = byBridge.get(bridge);
  if (!cache) { cache = new Map(); byBridge.set(bridge, cache); }
  const signature = requestSignature(plan);
  let receipt = cache.get(key);
  if (receipt && receipt.signature !== signature) {
    throw new ToolkitError('IDEMPOTENCY_CONFLICT', '本次请求与该键对应的操作或参数不一致。', { executed: false, idempotencyKey: key });
  }
  if (!receipt) {
    receipt = { signature, locals: new Map() };
    cache.set(key, receipt);
    if (cache.size > 128) cache.delete(cache.keys().next().value!);
  }
  const locals = receipt.locals;
  return (index: number, run: () => Promise<JsonValue>) => {
    const previous = locals.get(index);
    if (previous) return previous;
    // Share the in-flight promise too. Reconnecting clients must not spawn
    // a second render while the first job is still starting.
    const job = Promise.resolve().then(run);
    locals.set(index, job);
    return job;
  };
}

export function stepReport(planned: ReadonlyArray<{ access: string }>,
  rows: ReadonlyArray<{ ok?: unknown; error?: unknown }>, uncertain = false) {
  const failedOps: number[] = [];
  const skippedOps: number[] = [];
  const receipts: Array<{ index: number; status: 'applied' | 'read' | 'skipped' | 'conflict' | 'error' | 'unknown' }> = [];
  let outcomeUnknown = uncertain;
  for (let i = 0; i < planned.length; i++) {
    const row = rows[i];
    if (!row) {
      if (!uncertain) skippedOps.push(i);
      receipts.push({ index: i, status: uncertain ? 'unknown' : 'skipped' });
      continue;
    }
    if (row.ok === true) { receipts.push({ index: i, status: planned[i]?.access === 'read' ? 'read' : 'applied' }); continue; }
    failedOps.push(i);
    const failure = row.error as { code?: string; details?: { executionUncertain?: boolean; executed?: boolean } } | undefined;
    receipts.push({ index: i, status: /CONFLICT|PROJECT_CHANGED|STALE_TARGET/.test(failure?.code ?? '') ? 'conflict' : failure?.details?.executionUncertain ? 'unknown' : 'error' });
    if (planned[i]?.access === 'read' || failure?.details?.executed === false) continue;
    if (failure?.details?.executionUncertain ||
        /TIMEOUT|DISCONNECT|INTERRUPT|AMBIGUOUS|NO_RESULT|BAD_RESULT|SAVE_NOT_PERSISTED|CEP_EVAL_ERROR|AE_ERROR|HEADLESS_SCRIPT_ERROR|BRIDGE_SEND_FAILED/.test(failure?.code ?? '')) {
      outcomeUnknown = true;
    }
  }
  return { failedOps, skippedOps, outcomeUnknown, receipts,
    ...((outcomeUnknown || failedOps.length) ? { retryable: false, nextAction: 'READ_BACK' } : {}) };
}

#!/usr/bin/env node
// Pure classifier for live-e2e reports. Shared by scripts/qa-full.mjs (C9.7)
// and its offline regression tests. No I/O, no side effects.
//
// Contract: a run that aborted at L1_connected before ANY product check is an
// ENVIRONMENT BOUNDARY (AE not started / CEP service not loaded / locked
// desktop), not a product regression. qa-full reports it as UNKNOWN.
//
// The predicate is deliberately strict so it can never mask a real regression:
//   * L0_tools must PASS  -> MCP server and tool registration were healthy
//   * L1_connected must FAIL -> the CEP bridge never connected
//   * ZERO checks other than L0/L1 -> no product behaviour was exercised
// If any of these is false, the report is judged normally (FAIL if any row
// failed). Field `environmentBlocked` / `abortStage` from newer live-e2e builds
// is informational only; legacy reports without tags are classified the same.

const BOOTSTRAP_IDS = new Set(['L0_tools', 'L1_connected']);

/**
 * @param {unknown} report parsed live-e2e-*.json content
 * @returns {{kind:'aborted-at-connect'|'normal'|'invalid', total:number, pass:number,
 *            fail:number, productChecks:number, tag:string}}
 */
export function classifyLiveReport(report) {
  const empty = { kind: 'invalid', total: 0, pass: 0, fail: 0, productChecks: 0, tag: 'invalid report' };
  if (!report || typeof report !== 'object' || !Array.isArray(report.results)) return empty;
  const rows = report.results;
  const productChecks = rows.filter((r) => !BOOTSTRAP_IDS.has(String(r?.id))).length;
  const l0 = rows.find((r) => r?.id === 'L0_tools');
  const l1 = rows.find((r) => r?.id === 'L1_connected');
  const pass = rows.filter((r) => r?.status === 'PASS').length;
  const fail = rows.filter((r) => r?.status !== 'PASS').length;
  const tag = report.environmentBlocked === true
    ? 'environmentBlocked=true'
    : report.abortStage ? `abortStage=${report.abortStage}` : 'legacy report (no tag)';
  const base = { total: rows.length, pass, fail, productChecks, tag };
  if (l0?.status === 'PASS' && l1?.status === 'FAIL' && productChecks === 0) {
    return { ...base, kind: 'aborted-at-connect' };
  }
  return { ...base, kind: 'normal' };
}

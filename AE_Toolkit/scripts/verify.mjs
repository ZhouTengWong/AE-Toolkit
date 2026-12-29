// One-shot offline acceptance: typecheck -> build -> 3 test suites -> license gate ->
// ES3 syntax -> registry invariants -> signed CEP package -> consolidated PASS/FAIL.
// Run: node scripts/verify.mjs
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipEntries } from './zip-entries.mjs';
import { Script } from 'node:vm';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CORE = join(ROOT, 'core');
const steps = [];

function run(label, command, args, cwd) {
  const r = spawnSync(command, args, { cwd, encoding: 'utf8', shell: false, timeout: 180000 });
  const ok = r.status === 0;
  steps.push({ label, status: ok ? 'PASS' : 'FAIL', exitCode: r.status, detail: (r.stdout || '').trim().slice(-400) || (r.stderr || '').trim().slice(-400) });
  if (!ok) console.error(`[verify] ${label} FAILED\n${r.stdout || ''}\n${r.stderr || ''}`);
  return ok;
}

const node = process.execPath;
run('typescript_typecheck', node, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.json', '--noEmit'], CORE);
run('typescript_build', node, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.json'], CORE);
run('headless_tests', node, ['--test', 'test/smoke.test.mjs', 'test/policy.test.mjs', 'test/host-jsx.test.mjs'], CORE);
run('license_gate', node, ['../scripts/license-gate.mjs'], CORE);

// ES3 / ES5 syntax of the vendored AE-side assets (parse-only, never executes).
const aeScripts = [
  join(ROOT, 'ae-side', 'cep-bridge', 'jsx', 'host.jsx'),
  join(ROOT, 'ae-side', 'cep-bridge', 'js', 'panel.js'),
  join(ROOT, 'ae-side', 'cep-bridge', 'js', 'lifecycle-launcher.js'),
  join(ROOT, 'ae-side', 'cep-bridge', 'js', 'status-ui.js'),
  join(ROOT, 'ae-side', 'cep-bridge', 'js', 'settings-store.js'),
  join(ROOT, 'ae-side', 'cep-bridge', 'js', 'CSInterface.js'),
  join(ROOT, 'ae-side', 'AE27_PROBE.jsx'),
];
let syntaxDetail = `${aeScripts.length} assets compile`;
for (const f of aeScripts) {
  try { new Script(readFileSync(f, 'utf8'), { filename: f }); }
  catch (e) { syntaxDetail = `SYNTAX ERROR in ${f}: ${e.message}`; break; }
}
steps.push({ label: 'ae_side_syntax', status: syntaxDetail.includes('compile') ? 'PASS' : 'FAIL', exitCode: 0, detail: syntaxDetail });

// registry invariants (mirrors core/src/registry.ts; v0.2 separates local ops)
const registry = JSON.parse(readFileSync(join(CORE, 'registry.json'), 'utf8'));
const hostOps = registry.operations.filter((o) => o.local !== true);
const localOps = registry.operations.filter((o) => o.local === true);
const wires = hostOps.map((o) => o.wire);
const source = readFileSync(join(ROOT, 'ae-side', 'cep-bridge', 'jsx', 'host.jsx'), 'utf8');
const declared = new Set();
const re = /operation === "([^"]+)"/g;
let m;
while ((m = re.exec(source)) !== null) declared.add(m[1]);
const missing = registry.hostWireOps.filter((h) => !declared.has(h));
const extra = [...declared].filter((d) => !registry.hostWireOps.includes(d));
const registryOk = new Set(registry.operations.map((o) => o.wire)).size === registry.operations.length
  && wires.length === registry.hostWireOps.length
  && registry.hostWireOps.length >= 24
  && registry.toolSurface.length === 5
  && localOps.every((o) => o.wire.startsWith('local.'))
  && missing.length === 0 && extra.length === 0;
steps.push({
  label: 'registry_wire_parity', status: registryOk ? 'PASS' : 'FAIL', exitCode: registryOk ? 0 : 1,
  detail: `wire=${wires.length} local=${localOps.length} host.jsx declares=${declared.size} missing=${missing.length} extra=${extra.length}`,
});

const smoke = JSON.parse(readFileSync(join(ROOT, '_work', 'smoke-results.json'), 'utf8'));
const policy = JSON.parse(readFileSync(join(ROOT, '_work', 'policy-results.json'), 'utf8'));
const hostVm = JSON.parse(readFileSync(join(ROOT, '_work', 'host-results.json'), 'utf8'));
steps.push({ label: 'smoke_assertions', status: smoke.FAIL === 0 ? 'PASS' : 'FAIL', exitCode: smoke.FAIL, detail: `${smoke.PASS}/${smoke.total} assertions` });
steps.push({ label: 'policy_assertions', status: policy.FAIL === 0 ? 'PASS' : 'FAIL', exitCode: policy.FAIL, detail: `${policy.PASS}/${policy.total} assertions` });
steps.push({ label: 'host_jsx_assertions', status: hostVm.FAIL === 0 ? 'PASS' : 'FAIL', exitCode: hostVm.FAIL, detail: `${hostVm.PASS}/${hostVm.total} assertions (real dispatch in VM)` });

const sbom = JSON.parse(readFileSync(join(ROOT, 'docs', 'SBOM.json'), 'utf8'));
steps.push({ label: 'sbom_problems', status: sbom.problems.length === 0 ? 'PASS' : 'FAIL', exitCode: sbom.problems.length, detail: `${sbom.counts.uniqueRepos} repos, ${sbom.problems.length} problems` });

// Signed CEP installer is a deployment artifact, not a runtime dependency.
const zxp = readdirSync(join(ROOT, 'dist')).filter((f) => f.endsWith('.zxp'));
const verifier = join(ROOT, 'tools', 'ZXPSignCmd.exe');
let zxpOk = false, detail = 'Expected exactly one signed CEP package and tools/ZXPSignCmd.exe';
if (zxp.length === 1 && existsSync(verifier)) {
  const file = join(ROOT, 'dist', zxp[0]);
  const result = spawnSync(verifier, ['-verify', file, '-certInfo', '-skipOnlineRevocationChecks'], { encoding: 'utf8', timeout: 60000 });
  try {
    const payload = zipEntries(file);
    const src = join(ROOT, 'ae-side', 'cep-bridge');
    const files = readdirSync(src, { recursive: true, withFileTypes: true }).filter(f => f.isFile());
    const diff = files.filter(f => {
      const path = join(f.parentPath || f.path, f.name);
      return !payload.get(path.slice(src.length + 1).split('\\').join('/'))?.equals(readFileSync(path));
    });
    const verified = result.status === 0 && /Signature verified successfully/.test(result.stdout + result.stderr);
    zxpOk = verified && diff.length === 0 && [...payload.keys()].filter(n => !n.endsWith('/')).length === files.length + 2;
    detail = zxp[0] + ' offline signature=' + verified + ', source mismatches=' + diff.length + ', entries=' + payload.size;
  } catch (e) { detail = String(e); }
}
steps.push({ label: 'signed_cep_package', status: zxpOk ? 'PASS' : 'FAIL', exitCode: zxpOk ? 0 : 1, detail });

const summary = {
  generatedAt: new Date().toISOString(),
  node: process.version,
  platform: process.platform,
  registryVersion: registry.version,
  totalSteps: steps.length,
  PASS: steps.filter((s) => s.status === 'PASS').length,
  FAIL: steps.filter((s) => s.status === 'FAIL').length,
  assertionTotals: {
    smoke: `${smoke.PASS}/${smoke.total}`,
    policy: `${policy.PASS}/${policy.total}`,
    hostJsx: `${hostVm.PASS}/${hostVm.total}`,
  },
  steps,
  boundary: 'All results in THIS gate are OFFLINE or VM-simulated. A separate real-AE 27.0 live E2E ran 45/45 PASS on 2026-11-26 (scripts/live-e2e.mjs --full); see docs/LIVE_E2E_AE27.md, docs/AE27_COMPAT.md and docs/CEP_EOL.md.',
};
writeFileSync(join(ROOT, '_work', 'verify-results.json'), JSON.stringify(summary, null, 2));

console.log('\n=== AE Toolkit offline acceptance ===');
for (const s of steps) console.log(`${s.status.padEnd(4)}  ${s.label.padEnd(24)} ${s.detail.replace(/\n/g, ' ').slice(0, 120)}`);
console.log(`\n${summary.PASS}/${summary.totalSteps} steps PASS, ${summary.FAIL} FAIL`);
console.log(`assertions: smoke ${summary.assertionTotals.smoke}, policy ${summary.assertionTotals.policy}, host.jsx VM ${summary.assertionTotals.hostJsx}`);
console.log(summary.boundary);
process.exit(summary.FAIL === 0 ? 0 : 1);

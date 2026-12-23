// License / provenance gate. Fails closed. Generates docs/SBOM.json.
// Run: node scripts/license-gate.mjs
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const ALLOWED = ['MIT', 'Apache-2.0'];
const EXCLUDED = [
  'Tuanzi010/aemcp', 'keyzf/aemcp', 'shuang66866/ae-pr-mcp',
  'jameslashmar/chroma-ae-mcp', 'backtime1993/AE2Claude',
  'BhupendraSharma-eng/AE-MCP', 'bittu101200/AE-MCP',
  'jameslashmar/chroma-ae-mcp (AGPL-3.0)', 'FujiwaraChoki/MoneyPrinterV2 (AGPL-3.0)',
  'Remotion (commercial license)', 'storytold/effectcraft (route-excluded)',
];
const EXCLUDED_DIRS = ['aemcp', 'chroma-ae-mcp', 'AE2Claude', 'ae-pr-mcp', 'AE-MCP', 'MoneyPrinterV2'];
const BINARY_EXT = ['.aex', '.dll', '.zxp', '.pkg', '.exe', '.dmg', '.msi', '.so', '.dylib'];

const raw = JSON.parse(readFileSync(join(ROOT, 'upstream', 'inventory.json'), 'utf8'));
const byName = new Map();
for (const r of raw) {
  const prev = byName.get(r.name);
  if (!prev || (r.clone_ok === true && prev.clone_ok !== true)) byName.set(r.name, r);
}
const repos = [...byName.values()];

const problems = [];
for (const r of repos) {
  if (!ALLOWED.includes(r.spdx)) problems.push(`${r.name}: SPDX ${r.spdx} not allowed`);
  if (r.license_file_present !== true) problems.push(`${r.name}: no LICENSE file`);
  if (!/^[0-9a-f]{40}$/i.test(String(r.head_sha || ''))) problems.push(`${r.name}: invalid HEAD SHA`);
  if (r.clone_ok !== true) problems.push(`${r.name}: clone incomplete`);
  if (r.contains_adobe_binaries === true) problems.push(`${r.name}: contains Adobe proprietary binary`);
}
for (const name of readdirSync(join(ROOT, 'upstream'))) {
  if (!statSync(join(ROOT, 'upstream', name)).isDirectory()) continue;
  if (EXCLUDED_DIRS.includes(name)) problems.push(`excluded repository present: ${name}`);
  if (!repos.some((r) => r.name === name)) problems.push(`unregistered directory in upstream/: ${name}`);
}

const binaryHits = [];
function walk(dir) {
  for (const e of readdirSync(dir)) {
    if (e === 'node_modules' || e === '.git') continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p);
    else if (BINARY_EXT.some((x) => e.toLowerCase().endsWith(x))) binaryHits.push(p);
  }
}
for (const d of [join(ROOT, 'ae-side'), join(ROOT, 'core', 'src'), join(ROOT, 'skills')]) if (existsSync(d)) walk(d);
if (binaryHits.length) problems.push(`proprietary binaries in toolkit: ${binaryHits.join(', ')}`);

const registry = JSON.parse(readFileSync(join(ROOT, 'core', 'registry.json'), 'utf8'));
// v0.2: local ops are handled by core/src/local.ts and never reach host.jsx.
const hostOps = registry.operations.filter((o) => o.local !== true).map((o) => o.wire);
const localOps = registry.operations.filter((o) => o.local === true).map((o) => o.wire);
const allWires = [...hostOps, ...localOps];
if (new Set(allWires).size !== allWires.length) problems.push('duplicate wire ops in registry');
if (hostOps.length !== registry.hostWireOps.length) problems.push(`registry/host.jsx wire count mismatch: ${hostOps.length} vs ${registry.hostWireOps.length}`);
if (localOps.some((w) => !w.startsWith('local.'))) problems.push('local operation with non-local wire name');

const sbom = {
  schemaVersion: 1,
  toolkit: registry.toolkit,
  version: registry.version,
  generatedAt: new Date().toISOString(),
  policy: {
    allowedSpdx: ALLOWED,
    reason: 'Adobe Developer Additional Terms 5.8 forbids combining SDK/API with GPL-class software; plus S0/S9a/S9b exclusions',
    note: 'License text of each repo was read directly; index-site SPDX labels are NOT treated as evidence.',
  },
  counts: {
    uniqueRepos: repos.length,
    MIT: repos.filter((r) => r.spdx === 'MIT').length,
    'Apache-2.0': repos.filter((r) => r.spdx === 'Apache-2.0').length,
    withSkills: repos.filter((r) => r.skills === true).length,
  },
  repos: repos.map((r) => ({
    name: r.name, url: r.url, spdx: r.spdx, head_sha: r.head_sha, head_date: r.head_date,
    license_file_present: r.license_file_present, package_json_license: r.package_json_license,
    notice_required: r.spdx === 'Apache-2.0', role: null,
  })),
  excluded: EXCLUDED,
  problems,
};
writeFileSync(join(ROOT, 'docs', 'SBOM.json'), JSON.stringify(sbom, null, 2));

console.log(`[license-gate] unique repos=${sbom.counts.uniqueRepos} MIT=${sbom.counts.MIT} Apache-2.0=${sbom.counts['Apache-2.0']}`);
console.log(`[license-gate] SBOM -> docs/SBOM.json`);
if (problems.length) {
  for (const p of problems) console.error(`[license-gate] FAIL ${p}`);
  process.exit(1);
}
console.log('[license-gate] PASS — no license, provenance, or proprietary-binary violations');

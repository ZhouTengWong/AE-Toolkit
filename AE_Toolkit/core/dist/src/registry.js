// Single source of truth loader + invariants for the unified operation registry.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
/** Locate the AE_Toolkit root by walking up until both marker files exist.
 *  Works from dist/src/*.js and from src/*.ts (tsx) alike. */
export function toolkitRoot() {
    let dir = dirname(fileURLToPath(import.meta.url));
    for (let i = 0; i < 8; i += 1) {
        if (existsSync(join(dir, 'core', 'registry.json')) && existsSync(join(dir, 'upstream', 'inventory.json')))
            return dir;
        dir = dirname(dir);
    }
    throw new Error('Cannot locate AE_Toolkit root (core/registry.json + upstream/inventory.json)');
}
let cached;
export function loadRegistry() {
    if (cached)
        return cached;
    const path = join(toolkitRoot(), 'core', 'registry.json');
    cached = JSON.parse(readFileSync(path, 'utf8'));
    return cached;
}
export function findOperation(name) {
    return loadRegistry().operations.find((o) => o.name === name || o.wire === name);
}
export function isLocalOperation(op) {
    return op.local === true || op.wire.startsWith('local.');
}
export function validateRegistry(r) {
    const errors = [];
    const names = r.operations.map((o) => o.name);
    if (new Set(names).size !== names.length)
        errors.push('duplicate operation names');
    const wires = r.operations.map((o) => o.wire);
    if (new Set(wires).size !== wires.length)
        errors.push('duplicate wire operations');
    const hostOps = r.operations.filter((o) => !isLocalOperation(o));
    const localOps = r.operations.filter(isLocalOperation);
    const host = new Set(r.hostWireOps);
    for (const o of hostOps)
        if (!host.has(o.wire))
            errors.push(`wire op not implemented by host.jsx: ${o.wire}`);
    for (const h of r.hostWireOps)
        if (!hostOps.some((o) => o.wire === h))
            errors.push(`host.jsx op missing from registry: ${h}`);
    for (const o of localOps)
        if (!o.wire.startsWith('local.'))
            errors.push(`local op has non-local wire name: ${o.wire}`);
    for (const o of r.operations) {
        if (!['read', 'write', 'destructive'].includes(o.access))
            errors.push(`bad access on ${o.name}`);
        if (!r.domains.includes(o.domain))
            errors.push(`undeclared domain ${o.domain} on ${o.name}`);
        if (!o.provenance)
            errors.push(`missing provenance on ${o.name}`);
    }
    if (r.toolSurface.length !== 5)
        errors.push(`expected 5 facade tools, got ${r.toolSurface.length}`);
    if (r.runtime.wireOps !== hostOps.length || r.dedup.integratedWireOps !== hostOps.length || r.runtime.localOps !== localOps.length)
        errors.push('registry metadata does not match the actual host/local operations');
    if (hostOps.length !== r.hostWireOps.length)
        errors.push(`wire op count mismatch: ${hostOps.length} operations vs ${r.hostWireOps.length} hostWireOps`);
    if (r.hostWireOps.length < 24)
        errors.push(`regression: expected at least the 24 v0.1 wire ops, got ${r.hostWireOps.length}`);
    for (const rm of r.removed)
        if (!rm.evidence)
            errors.push(`removed item lacks evidence: ${rm.item}`);
    for (const gap of r.capabilityGaps)
        if (!gap.reason)
            errors.push(`capability gap lacks reason: ${gap.ability}`);
    return { ok: errors.length === 0, errors };
}
//# sourceMappingURL=registry.js.map
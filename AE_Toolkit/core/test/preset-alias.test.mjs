// T3-3: preset.find filters .ffx names by raw substring on the host, and
// those names follow the AE UI language. Core rewrites common English queries
// to a localized alias before the args go over the wire (AE side untouched).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CORE = dirname(dirname(fileURLToPath(import.meta.url)));
const { expandPresetQuery } = await import('../dist/src/tools.js');
const toolsSrc = readFileSync(join(CORE, 'src', 'tools.ts'), 'utf8');
const toolsDist = readFileSync(join(CORE, 'dist', 'src', 'tools.js'), 'utf8');

test('T3-3: glow maps to localized Chinese aliases', () => {
  const a = expandPresetQuery('glow');
  assert.ok(Array.isArray(a));
  assert.ok(a.includes('发光'));
  assert.ok(a.includes('辉光'));
  assert.equal(a[0], '发光', 'first alias is the Chinese word sent to the host');
});

test('T3-3: query is trimmed + case-insensitive; unknown/missing -> null', () => {
  assert.ok(expandPresetQuery(' GLOW ').includes('发光'));
  assert.ok(expandPresetQuery('blur').includes('模糊'));
  assert.ok(expandPresetQuery(' Shadow ').includes('阴影'));
  assert.equal(expandPresetQuery('nonexistent'), null);
  assert.equal(expandPresetQuery(undefined), null);
  assert.equal(expandPresetQuery(42), null);
  assert.equal(expandPresetQuery(null), null);
});

test('T3-3: src + dist both expose expandPresetQuery', () => {
  for (const [label, src] of [['src', toolsSrc], ['dist', toolsDist]]) {
    assert.match(src, /expandPresetQuery/, `${label} must expose expandPresetQuery`);
    assert.match(src, /PRESET_QUERY_ALIASES/, `${label} must keep the alias table`);
  }
});

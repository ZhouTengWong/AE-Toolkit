// S4 live-verification regression: the natural effect.setParam keyframes call
// form ({param, keyframes}) must not be turned into an undefined legacy value.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CORE = dirname(dirname(fileURLToPath(import.meta.url)));
const { normalizeEffectKeyframeArgs } = await import('../dist/src/tools.js');
const toolsSrc = readFileSync(join(CORE, 'src', 'tools.ts'), 'utf8');
const toolsDist = readFileSync(join(CORE, 'dist', 'src', 'tools.js'), 'utf8');

test('keyframes-only call gets an explicit empty params object', () => {
  const input = {
    compId: 1, layer: { name: 'L_A' }, effect: 1,
    param: 'ADBE Slider Control-0001',
    keyframes: [{ time: 0, value: 1 }, { time: 2, value: 5 }],
  };
  const out = normalizeEffectKeyframeArgs(input);
  assert.deepEqual(out.params, {});
  assert.equal(out.param, 'ADBE Slider Control-0001');
  assert.equal(out.keyframes.length, 2);
  assert.notEqual(out, input, 'must not mutate the caller args');
});

test('legacy value / explicit params / non-keyframe calls are untouched', () => {
  const withValue = { param: 'Blurriness', value: 3 };
  assert.equal(normalizeEffectKeyframeArgs(withValue), withValue);
  const withParams = { params: { Slider: 2 }, keyframes: [{ time: 0, value: 1 }] };
  assert.equal(normalizeEffectKeyframeArgs(withParams), withParams);
  const plain = { keyframes: null, param: 'x' };
  assert.equal(normalizeEffectKeyframeArgs(plain), plain);
});

test('src + dist both wire the normalisation into the planned args', () => {
  for (const [label, src] of [['src', toolsSrc], ['dist', toolsDist]]) {
    assert.match(src, /normalizeEffectKeyframeArgs/, `${label} must expose the helper`);
    assert.match(src, /op\.name === 'effect\.setParam'/, `${label} must apply it to effect.setParam`);
  }
});

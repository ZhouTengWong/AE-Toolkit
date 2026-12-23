// P6 regression (2026-11-27): render.startAsync ignored -output/-s/-e.
// Adobe aerender docs: without -comp, "-RStemplate, -OMtemplate, -output, -s,
// -e, -i will be ignored"; -rqindex N re-enables the single-item options.
// This is an OFFLINE unit test of the pure buildAerenderArgs() builder: it
// NEVER spawns aerender and never needs After Effects. Imports the compiled
// dist artifact (built by the lead's single `npm run build`, not here).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { buildAerenderArgs, buildFrameCaptureArgs } = await import('../dist/src/local.js');

const P = 'C:/proj/main.aep';
const OUT = 'C:/out/probe_[#####].tif';

test('frame.capture preserves installed template names, including trailing spaces', () => {
  const template = '带有 Alpha 的 TIFF 序列 ';
  const { cmd } = buildFrameCaptureArgs({ projectPath: P, compName: 'Orbit', frame: 7, outputPath: OUT, outputModuleTemplate: template });
  assert.deepEqual(cmd.slice(-2), ['-OMtemplate', template]);
});

test('P6 buildAerenderArgs: bare -project unchanged, no -rqindex, no warning', () => {
  const { cmd, warnings } = buildAerenderArgs({ projectPath: P });
  assert.deepStrictEqual(cmd, ['-project', P]);
  assert.deepStrictEqual(warnings, [], 'warnings is always an array (empty here)');
});

test('P6 buildAerenderArgs: compName + overrides -> -comp, no -rqindex', () => {
  // mirrors scripts/live-e2e.mjs E16b: compName AND outputPath are NOT exclusive.
  const { cmd, warnings } = buildAerenderArgs({
    projectPath: P, compName: 'Main', outputPath: OUT, frameStart: 60, frameEnd: 60,
  });
  assert.deepStrictEqual(cmd, [
    '-project', P, '-comp', 'Main', '-output', OUT, '-s', '60', '-e', '60',
  ]);
  assert.ok(!cmd.includes('-rqindex'), 'compName selector must not also add -rqindex');
  assert.deepStrictEqual(warnings, []);
});

test('P6 buildAerenderArgs: no compName + overrides -> default -rqindex 1 + RQINDEX_DEFAULTED', () => {
  const { cmd, warnings } = buildAerenderArgs({
    projectPath: P, outputPath: OUT, frameStart: 60, frameEnd: 60,
  });
  assert.deepStrictEqual(cmd, [
    '-project', P, '-rqindex', '1', '-output', OUT, '-s', '60', '-e', '60',
  ]);
  assert.deepStrictEqual(warnings, ['RQINDEX_DEFAULTED']);
});

test('P6 buildAerenderArgs: explicit rqIndex 2 -> -rqindex 2, no warning', () => {
  const { cmd, warnings } = buildAerenderArgs({
    projectPath: P, outputPath: OUT, rqIndex: 2,
  });
  assert.deepStrictEqual(cmd, ['-project', P, '-rqindex', '2', '-output', OUT]);
  assert.deepStrictEqual(warnings, [], 'explicit selector: no defaulted warning');
});

test('P6 buildAerenderArgs: compName + rqIndex -> INVALID_ARGUMENT', () => {
  assert.throws(
    () => buildAerenderArgs({ projectPath: P, compName: 'Main', rqIndex: 2, outputPath: OUT }),
    (e) => e && e.code === 'INVALID_ARGUMENT',
    'the two selectors are mutually exclusive',
  );
});

test('P6 buildAerenderArgs: pure frame range (no outputPath) also triggers -rqindex', () => {
  const { cmd, warnings } = buildAerenderArgs({ projectPath: P, frameStart: 60, frameEnd: 60 });
  assert.deepStrictEqual(cmd, ['-project', P, '-rqindex', '1', '-s', '60', '-e', '60']);
  assert.deepStrictEqual(warnings, ['RQINDEX_DEFAULTED'], 'frame-only override still needs a selector');
});

test('P6 buildAerenderArgs: -output/-s/-e keep legacy relative order after the selector', () => {
  const { cmd } = buildAerenderArgs({
    projectPath: P, outputPath: OUT, frameStart: 10, frameEnd: 20, rqIndex: 3,
  });
  const iOut = cmd.indexOf('-output');
  const iS = cmd.indexOf('-s');
  const iE = cmd.indexOf('-e');
  assert.ok(iOut >= 0 && iS > iOut && iE > iS, '-output/-s/-e order preserved');
  assert.deepStrictEqual(cmd.slice(iOut), ['-output', OUT, '-s', '10', '-e', '20']);
  assert.deepStrictEqual(cmd.slice(0, 4), ['-project', P, '-rqindex', '3'], 'selector precedes overrides');
});

test('P6 buildAerenderArgs: rejects non-positive / fractional rqIndex', () => {
  for (const bad of [0, -1, 1.5]) {
    assert.throws(
      () => buildAerenderArgs({ projectPath: P, rqIndex: bad }),
      (e) => e && e.code === 'INVALID_ARGUMENT',
      `rqIndex=${bad} must be rejected (AE queue is 1-based)`,
    );
  }
  assert.doesNotThrow(() => buildAerenderArgs({ projectPath: P, rqIndex: 1 }));
  // asNumber() maps non-finite values to `undefined` (existing semantics for
  // ALL numeric args), so NaN behaves like "not supplied" -> default index 1.
  const { cmd, warnings } = buildAerenderArgs({ projectPath: P, rqIndex: NaN, outputPath: OUT });
  assert.deepStrictEqual(cmd, ['-project', P, '-rqindex', '1', '-output', OUT]);
  assert.deepStrictEqual(warnings, ['RQINDEX_DEFAULTED']);
});

// S5/T5-2 frame.capture: ONE frame pinned via -s N -e N and selected with
// -comp (never -rqindex, which could render the wrong queue item).
test('S5 buildFrameCaptureArgs: -comp + -s N -e N on the same frame, no -rqindex', () => {
  const { cmd, warnings, frame, outputPath } = buildFrameCaptureArgs({
    projectPath: P, compName: 'Main', frame: 60, outputPath: OUT,
  });
  assert.deepStrictEqual(cmd, [
    '-project', P, '-comp', 'Main', '-output', OUT, '-s', '60', '-e', '60',
  ]);
  assert.ok(!cmd.includes('-rqindex'), 'frame capture must use -comp, not -rqindex');
  assert.deepStrictEqual(warnings, []);
  assert.equal(frame, 60);
  assert.equal(outputPath, OUT);
});

test('S5 buildFrameCaptureArgs: requires compName / frame / outputPath (fail closed)', () => {
  assert.throws(() => buildFrameCaptureArgs({ projectPath: P, frame: 1, outputPath: OUT }),
    (e) => e && e.code === 'INVALID_ARGUMENT', 'missing compName');
  assert.throws(() => buildFrameCaptureArgs({ projectPath: P, compName: 'Main', outputPath: OUT }),
    (e) => e && e.code === 'INVALID_ARGUMENT', 'missing frame');
  assert.throws(() => buildFrameCaptureArgs({ projectPath: P, compName: 'Main', frame: 1.5, outputPath: OUT }),
    (e) => e && e.code === 'INVALID_ARGUMENT', 'fractional frame');
  assert.throws(() => buildFrameCaptureArgs({ projectPath: P, compName: 'Main', frame: 1 }),
    (e) => e && e.code === 'INVALID_ARGUMENT', 'missing outputPath');
});

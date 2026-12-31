// AE-side host.jsx execution test. Runs the REAL host.jsx inside a minimal
// ExtendScript-like VM sandbox (no After Effects needed) and calls
// $._aeMcp.dispatch() directly. This proves the ES3 idempotency cache, undo
// pairing and new-op dispatch actually execute — not just that the strings exist.
// Boundary: the sandbox mocks AE objects; it does NOT validate AE DOM behavior.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const CORE = dirname(dirname(fileURLToPath(import.meta.url)));
const ROOT = dirname(CORE);
const JSX = join(ROOT, 'ae-side', 'cep-bridge', 'jsx', 'host.jsx');
const RESULTS = join(ROOT, '_work', 'host-results.json');
const REGISTRY = JSON.parse(readFileSync(join(CORE, 'registry.json'), 'utf8'));

const checks = [];
function record(id, condition, detail) {
  checks.push({ id, status: condition ? 'PASS' : 'FAIL', detail });
  assert.ok(condition, `${id}: ${detail}`);
}

function makeHost() {
  const state = { infoReads: 0, undoBegins: 0, undoEnds: 0 };
  class CompItem { constructor(id) { this.id = id; this.name = 'Main'; } }
  class FolderItem {}
  class FootageItem {}
  class AFile { constructor(p) { this.fsName = String(p); this.name = String(p).split(/[\\/]/).pop(); } get exists() { return true; } }
  class AFolder { constructor(p) { this.fsName = String(p); } get exists() { return true; } getFiles() { return []; } }
  class MarkerValue { constructor(c) { this.comment = c; this.duration = 0; } }
  class Shape { constructor() { this.vertices = []; } }
  const project = {
    file: null, dirty: false, numItems: 0, bitsPerChannel: 8, activeItem: null, selection: [],
    renderQueue: { numItems: 0, items: { add() { return {}; } }, render() { return true; } },
    get infoReads() { return state.infoReads; },
    item() { return null; },
    items: { addComp() { return new CompItem(1); } },
  };
  Object.defineProperty(project, 'numItems', { configurable: true, get() { state.infoReads += 1; return 0; } });
  const app = {
    name: 'After Effects', version: '27.0', buildName: '27.0.0.78',
    project,
    beginUndoGroup() { state.undoBegins += 1; },
    endUndoGroup() { state.undoEnds += 1; },
    newProject() { throw new Error('modal dialog would block'); },
  };
  const sandbox = {
    $: {}, app, CompItem, FolderItem, FootageItem,
    File: AFile, Folder: AFolder, MarkerValue, Shape,
    PropertyType: { PROPERTY: 0 }, PropertyValueType: { TEXT_DOCUMENT: 1, SHAPE: 2 },
    console,
  };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(readFileSync(JSX, 'utf8'), ctx, { filename: 'host.jsx' });
  return { ctx, state, dispatch: (payload) => JSON.parse(sandbox.$._aeMcp.dispatch(JSON.stringify(payload))) };
}

const cmd = (operation, args = {}, extra = {}) => ({
  id: 'id-' + Math.random().toString(36).slice(2), type: 'command', operation, args, timeoutMs: 1000, ...extra,
});

test('host.jsx dispatch executes: idempotency, undo pairing, v0.2 ops', () => {
  try {
    const { ctx, state, dispatch } = makeHost();
    record('H01_dispatch_installed', typeof ctx.$._aeMcp?.dispatch === 'function', '$._aeMcp.dispatch is callable after vm execution');

    const first = dispatch(cmd('project.info', {}, { idempotencyKey: 'K1' }));
    record('H02_project_info_executes', first.ok === true && first.result.app.version === '27.0', `ok=${first.ok}, AE version=${first.result?.app?.version}`);

    const readsAfterFirst = state.infoReads;
    const replay = dispatch(cmd('project.info', {}, { idempotencyKey: 'K1' }));
    record('H03_idempotent_replay', replay.idempotentReplay === true && replay.ok === true && state.infoReads === readsAfterFirst,
      `replay=${replay.idempotentReplay}, infoReads ${readsAfterFirst} -> ${state.infoReads} (unchanged = no re-execution)`);

    const different = dispatch(cmd('project.info', {}, { idempotencyKey: 'K2' }));
    record('H04_different_key_reexecutes', different.ok === true && !different.idempotentReplay && state.infoReads > readsAfterFirst,
      `infoReads ${readsAfterFirst} -> ${state.infoReads}`);

    // Failure caching: a partially applied batch must not be replayed blindly.
    const failure = dispatch(cmd('layer.delete', { compId: 1, layerIndex: 1 }, { idempotencyKey: 'KFAIL' }));
    const failureReplay = dispatch(cmd('layer.delete', { compId: 1, layerIndex: 1 }, { idempotencyKey: 'KFAIL' }));
    record('H05_failure_is_cached', failure.ok === false && failureReplay.idempotentReplay === true && failureReplay.ok === false
      && failureReplay.error.code === failure.error.code,
      `first=${failure.error?.code}, replay=${failureReplay.error?.code}, replayFlag=${failureReplay.idempotentReplay}`);
    record('H06_undo_group_paired', state.undoBegins > 0 && state.undoBegins === state.undoEnds,
      `begin=${state.undoBegins} end=${state.undoEnds} (finally guarantees pairing even on error)`);

    // Cache must be bounded (IDEM_LIMIT = 128), otherwise a long session leaks.
    for (let i = 0; i < 150; i += 1) dispatch(cmd('project.info', {}, { idempotencyKey: `FLOOD-${i}` }));
    const cache = ctx.$._aeMcp._idem;
    record('H07_cache_bounded', cache.keys.length === 128 && cache.payloads.length === 128, `after 150 unique keys: keys=${cache.keys.length}, payloads=${cache.payloads.length}`);

    // Every newly added v0.2 wire op must reach a real dispatch branch, not
    // fall through to UNKNOWN_OPERATION. Missing AE objects produce a
    // structured error, which is the expected outcome in this mock.
    const newOps = REGISTRY.hostWireOps.filter((op) => /^(effect|preset|marker)\./.test(op));
    const unknown = [];
    for (const op of newOps) {
      const res = dispatch(cmd(op, { compId: 1, layerIndex: 1, path: 'C:/no/presets', matchName: 'ADBE Fill' }));
      if (res.ok !== true && res.error?.code === 'UNKNOWN_OPERATION') unknown.push(op);
    }
    record('H08_all_new_ops_dispatched', newOps.length === 8 && unknown.length === 0,
      `checked ${newOps.length} new ops; fell through to UNKNOWN_OPERATION: ${JSON.stringify(unknown)}`);

    const gap = dispatch(cmd('totally.unknown.op'));
    record('H09_unknown_op_still_rejected', gap.ok === false && gap.error.code === 'UNKNOWN_OPERATION', `code=${gap.error?.code}`);

    // v0.2.3 (D1/D4): all four new wire ops must be declared in host.jsx AND
    // reach a real dispatch branch (never UNKNOWN_OPERATION). Missing AE DOM
    // objects produce structured errors, which is expected in this VM.
    const declared = new Set();
    const re = /operation === "([^"]+)"/g;
    let mm;
    while ((mm = re.exec(readFileSync(JSX, 'utf8'))) !== null) declared.add(mm[1]);
    const v023 = ['item.update', 'folder.create', 'project.revert', 'project.fingerprint'];
    const notDeclared = v023.filter((op) => !declared.has(op));
    const fellThrough = v023.filter((op) => dispatch(cmd(op, { itemId: 1, name: 'X', compIds: [] })).error?.code === 'UNKNOWN_OPERATION');
    record('H10_v023_wire_ops_declared', notDeclared.length === 0 && fellThrough.length === 0 && REGISTRY.hostWireOps.length === declared.size,
      `declared=${declared.size}, registry=${REGISTRY.hostWireOps.length}, missing=${JSON.stringify(notDeclared)}, fellThrough=${JSON.stringify(fellThrough)}`);
  } finally {
    mkdirSync(dirname(RESULTS), {recursive:true});
    writeFileSync(RESULTS, JSON.stringify({
      generatedAt: new Date().toISOString(), source: JSX,
      boundary: 'Executed in a Node VM with MOCKED AE objects. Proves JS control flow only. Real AE 27.0 DOM evidence is separate: scripts/live-e2e.mjs --full, 45/45 PASS (docs/LIVE_E2E_AE27.md).',
      total: checks.length,
      PASS: checks.filter((c) => c.status === 'PASS').length,
      FAIL: checks.filter((c) => c.status === 'FAIL').length,
      checks,
    }, null, 2));
  }
});

// ---------------------------------------------------------------------------
// Regression tests for the two defects found in the real AE 27.0 live E2E
// (2026-11-25): (1) ExtendScript has NO built-in JSON, so every dispatch
// returned an empty string until host.jsx gained an ES3 JSON polyfill;
// (2) resolveProperty only accepted arrays, so "Transform/Position" was split
// into single characters. These tests use plain assert (not record()) so the
// 9-check H01-H09 audit artifact and the 50/50 assertion gate stay unchanged.
// ---------------------------------------------------------------------------
function loadHostJsonPolyfill() {
  const src = readFileSync(JSX, 'utf8');
  const start = src.indexOf('/* ES3 JSON polyfill');
  const parseAt = src.indexOf('JSON.parse = function');
  const end = src.indexOf('})();', parseAt) + 5;
  assert.ok(start >= 0 && parseAt > start && end > parseAt, 'locate the polyfill section in host.jsx');
  // Force the "no JSON object" branch: shadow (delete) global JSON in a fresh
  // function scope, then let the polyfill build its own object. Same realm as
  // the test values, so `instanceof Array` behaves exactly as in ExtendScript.
  // JSON *parsing* inside the polyfill is a hand-written scanner, never eval.
  const polySrc = src.slice(start, end)
    .replace('if (typeof JSON !== "object") JSON = {};', 'JSON = {};');
  const factory = new Function('var JSON = undefined;\n' + polySrc + '\nreturn JSON;');
  const P = factory();
  assert.equal(typeof P?.stringify, 'function', 'polyfill installed JSON.stringify');
  assert.equal(typeof P?.parse, 'function', 'polyfill installed JSON.parse');
  return P;
}

test('host.jsx ES3 JSON polyfill: stringify/parse round-trip vs native JSON', () => {
  const P = loadHostJsonPolyfill();
  const samples = [
    null, true, false, 0, 1.5, -2e-3, NaN, Infinity,
    'plain', 'a"b\\c\n\t\u2028é中', '',
    [1, [2, {}], 'x', null],
    { a: 1, b: [null, 'x'], c: { d: false }, u: undefined, n: NaN },
  ];
  for (const value of samples) {
    const native = JSON.stringify(value);
    const poly = P.stringify(value);
    assert.equal(typeof poly, 'string', `polyfill stringify must return a string for ${native}`);
    // The polyfill escapes U+2028/U+2029 as \u2028/\u2029 (valid JSON, and
    // required for ES3-era hosts); modern native JSON.stringify emits them
    // literally. That is the ONE accepted difference.
    const normalized = poly.replace(/\\u2028/g, '\u2028').replace(/\\u2029/g, '\u2029');
    assert.equal(normalized, native, `stringify mismatch for ${native}`);
    assert.deepStrictEqual(P.parse(native), JSON.parse(native), `parse mismatch for ${native}`);
    assert.deepStrictEqual(JSON.parse(poly), JSON.parse(native), `polyfill output is not valid JSON for ${native}`);
  }
  for (const bad of ['{', '[1,]', '"x', 'tru', '{"a" 1}', '1 2', '{"a":}', 'undefined']) {
    let threw = false;
    try { P.parse(bad); } catch { threw = true; }
    assert.ok(threw, `invalid JSON must throw: ${bad}`);
  }
});

test('host.jsx resolveProperty: PROP_ALIAS table + string path handling', () => {
  const src = readFileSync(JSX, 'utf8');
  assert.match(src, /var PROP_ALIAS\s*=\s*\{[\s\S]*?"position"\s*:\s*"ADBE Position"/,
    'PROP_ALIAS maps English display names to matchNames');
  const body = src.slice(src.indexOf('function resolveProperty'), src.indexOf('function propertyDimensions'));
  assert.match(body, /typeof path === "string"[\s\S]*?path\.split\(/,
    'resolveProperty converts a "Group/Prop" string into segments');
  const splitAt = body.indexOf('path.split(');
  assert.ok(splitAt >= 0 && /[\/>]/.test(body.slice(splitAt, splitAt + 40)),
    'string path split supports / and > separators');
  assert.match(body, /PROP_ALIAS\.hasOwnProperty/, 'resolveProperty consults PROP_ALIAS');
  assert.match(body, /typeof part === "number"/, 'numeric path segments supported');
});

// ---------------------------------------------------------------------------
// P4 regression (2026-11-27): normalize(TextDocument) crashed when a color
// getter threw. Adobe TextDocument docs: strokeColor/fillColor "Throws an
// exception on read if applyStroke/applyFill is not true". The old branch was
// one return expression with no try/catch, so property.get / property.set
// failed at SERIALIZATION time (after a successful setValue) -> ok:false and
// partial batch success. These tests drive the REAL dispatch with a mocked
// TextDocument injected into the VM realm: the base makeHost() sandbox has NO
// TextDocument, so `typeof TextDocument !== "undefined"` otherwise never lets
// this branch execute. Plain assert only (never record()) so the 9-check
// H01-H09 artifact and the 50/50 assertion gate stay untouched.
// ---------------------------------------------------------------------------
const TD_KEYS = ['text', 'font', 'fontSize', 'fillColor', 'strokeColor',
  'applyFill', 'applyStroke', 'justification', 'tracking', 'leading'];

function makeTextDocHost() {
  const host = makeHost();
  // Injected in the VM realm so `instanceof TextDocument` and `instanceof
  // Array` (color arrays) resolve against the SAME globals host.jsx uses.
  // A Node-realm class/array would fail those checks in the VM realm.
  const inject = `
(function () {
    function TD(c) { this._c = c; }
    function def(name, get, set) {
        Object.defineProperty(TD.prototype, name, { configurable: true, get: get, set: set || undefined });
    }
    def('text', function () { if (this._c.textThrows) throw new Error('text getter failed'); return this._c.text; },
        function (v) { this._c.text = v; });
    def('font', function () { return this._c.font; });
    def('fontSize', function () { return this._c.fontSize; });
    def('fillColor', function () { if (this._c.fillThrows) throw new Error('fillColor: applyFill is not true'); return [this._c.f0, this._c.f1, this._c.f2]; });
    def('strokeColor', function () { if (this._c.strokeThrows) throw new Error('strokeColor: applyStroke is not true'); return [this._c.s0, this._c.s1, this._c.s2]; });
    def('applyFill', function () { return this._c.applyFill; });
    def('applyStroke', function () { return this._c.applyStroke; });
    def('justification', function () { return this._c.justification; });
    def('tracking', function () { return this._c.tracking; });
    def('leading', function () { return this._c.leading; });
    TextDocument = TD;

    var current = null, setCalls = [];
    var prop = {
        name: 'Source Text', matchName: 'ADBE Text Document', propertyIndex: 1,
        propertyType: PropertyType.PROPERTY, propertyValueType: PropertyValueType.TEXT_DOCUMENT,
        canVaryOverTime: true, numKeys: 0, canSetExpression: true,
        expression: '', expressionEnabled: false,
        get value() { return current; },
        setValue: function (v) { setCalls.push(v); current = v; },
        valueAtTime: function () { return current; },
        setValueAtTime: function (t, v) { setCalls.push(v); current = v; },
        keyTime: function () { return 0; },
        keyValue: function () { return current; },
        keyInInterpolationType: function () { return 'LINEAR'; },
        keyOutInterpolationType: function () { return 'LINEAR'; },
        property: function () { return this; }
    };
    var layer = { index: 1, name: 'Text', numProperties: 1, property: function () { return prop; } };
    var comp = new CompItem(1);
    comp.name = 'Main'; comp.time = 0; comp.numLayers = 1;
    comp.layer = function () { return layer; };
    app.project = { numItems: 1, item: function (i) { return i === 1 ? comp : null; } };

    $._aeMcp.__test = {
        setDoc: function (c) { current = new TD(c); return current; },
        setCurrent: function (v) { current = v; },
        makeGeneric: function () {
            var o = { ok: 7, label: 'g' };
            Object.defineProperty(o, 'boom', { enumerable: true, get: function () { throw new Error('boom getter'); } });
            return o;
        },
        setCalls: setCalls,
        clearSetCalls: function () { setCalls.length = 0; }
    };
})();
`;
  vm.runInContext(inject, host.ctx, { filename: 'textdoc-mock.jsx' });
  return { dispatch: host.dispatch, api: host.ctx.$._aeMcp.__test };
}

function tdCfg(overrides) {
  return Object.assign({
    text: 'Hello', font: 'Arial', fontSize: 42,
    f0: 1, f1: 0.5, f2: 0, s0: 0, s1: 0, s2: 1,
    applyFill: true, applyStroke: true, justification: 1, tracking: 0, leading: 50,
    textThrows: false, fillThrows: false, strokeThrows: false,
  }, overrides || {});
}

const getArgs = () => ({ compId: 1, layerIndex: 1, propertyPath: 'Source Text' });

test('P4 normalize(TextDocument): throwing color getters -> null, real errors still bubble (real dispatch)', () => {
  const { dispatch, api } = makeTextDocHost();

  // (1) no-stroke doc: strokeColor getter throws on read.
  api.setDoc(tdCfg({ applyStroke: false, strokeThrows: true }));
  const r1 = dispatch(cmd('property.get', getArgs()));
  assert.equal(r1.ok, true, 'A1: property.get must not crash on a throwing strokeColor getter');
  const v1 = r1.result.value;
  assert.equal(v1.strokeColor, null, 'A1: throwing strokeColor getter becomes null');
  assert.deepStrictEqual(Object.keys(v1), TD_KEYS, 'A1: ALL 10 keys kept in the same order');
  assert.equal(v1.text, 'Hello', 'A1: unrelated field unchanged');
  assert.deepStrictEqual(v1.fillColor, [1, 0.5, 0], 'A1: fillColor still normalized');
  assert.equal(v1.applyStroke, false, 'A1: applyStroke still read directly');

  // (2) stroke doc: strokeColor is a normalized color array, same key shape.
  api.setDoc(tdCfg({ applyStroke: true, strokeThrows: false }));
  const r2 = dispatch(cmd('property.get', getArgs()));
  assert.equal(r2.ok, true, 'A2: property.get succeeds with a readable strokeColor');
  const v2 = r2.result.value;
  assert.deepStrictEqual(v2.strokeColor, [0, 0, 1], 'A2: strokeColor normalized to a color array');
  assert.deepStrictEqual(Object.keys(v2), Object.keys(v1), 'A2: key set/order identical to A1');

  // (3) property.set end-to-end: the write succeeds AND serialization no
  // longer crashes -> ok:true, set:true. This is the original P4 symptom.
  api.setDoc(tdCfg({ applyStroke: false, strokeThrows: true }));
  api.clearSetCalls();
  const r3 = dispatch(cmd('property.set', Object.assign(getArgs(), { value: 'Edited' })));
  assert.equal(r3.ok, true, 'A3: write succeeded and serialize no longer throws');
  assert.equal(r3.result.set, true, 'A3: set === true');
  assert.equal(r3.result.value.strokeColor, null, 'A3: throwing getter -> null on the set response too');
  assert.equal(api.setCalls.length, 1, 'A3: setValue was actually invoked (write took effect)');

  // (4) fillColor getter throws too -> fillColor null, shape intact.
  api.setDoc(tdCfg({ applyFill: false, fillThrows: true }));
  const r4 = dispatch(cmd('property.get', getArgs()));
  assert.equal(r4.ok, true, 'A4: property.get succeeds with a throwing fillColor getter');
  assert.equal(r4.result.value.fillColor, null, 'A4: throwing fillColor getter becomes null');
  assert.deepStrictEqual(Object.keys(r4.result.value), TD_KEYS, 'A4: key shape preserved');

  // (5) real errors must still bubble: only the two color getters are guarded.
  api.setDoc(tdCfg({ textThrows: true }));
  const r5 = dispatch(cmd('property.get', getArgs()));
  assert.equal(r5.ok, false, 'A5: a throwing text getter is NOT swallowed');
  assert.equal(r5.error.code, 'AE_ERROR', 'A5: real error surfaces as AE_ERROR');

  // (6) regression: generic-object branch still nulls a throwing field.
  api.setCurrent(api.makeGeneric());
  const r6 = dispatch(cmd('property.get', getArgs()));
  assert.equal(r6.ok, true, 'A6: generic object normalize still succeeds');
  assert.equal(r6.result.value.boom, null, 'A6: throwing generic field -> null');
  assert.equal(r6.result.value.ok, 7, 'A6: healthy generic field preserved');
});

test('render, reload and project import stay outside undo even on errors; ordinary edits still group', () => {
  const { ctx, state, dispatch } = makeHost();
  const p = ctx.app.project;
  p.file = new ctx.File('C:/test.aep');
  ctx.CloseOptions = { DO_NOT_SAVE_CHANGES: 0 };
  p.close = () => { p.file = null; };
  ctx.app.open = file => { p.file = file; return p; };
  ctx.ImportOptions = class {};
  p.importFile = () => ({ id: 7, name: 'import' });
  p.save = () => {};
  for (const op of ['render.start', 'project.revert', 'project.save']) assert.equal(dispatch(cmd(op)).ok, true);
  p.renderQueue.render = () => { throw Error('render failed'); };
  assert.equal(dispatch(cmd('render.start')).ok, false);
  for (const ext of ['AEP', 'aepx', 'aet']) {
    const imp = cmd('project.importFile', { path: 'C:/test.' + ext });
    assert.equal(dispatch(imp).ok, true);
    assert.equal(dispatch(cmd('batch.execute', { commands: [cmd('comp.create'), imp] })).error.code, 'BATCH_OPERATION_FORBIDDEN');
  }
  assert.equal(dispatch(cmd('script.execute', { script: 'app.endUndoGroup()' })).error.code, 'UNSAFE_UNDO_SCRIPT');
  assert.equal(state.undoBegins, 0);
  assert.equal(dispatch(cmd('script.execute', { script: '1+1' })).result.result, 2);
  assert.equal(dispatch(cmd('project.importFile', { path: 'C:/test.png' })).ok, true);
  assert.equal(state.undoBegins, 2);
  assert.equal(state.undoEnds, 2);
});

test('unsupported last batch operation rejects before any earlier writes', () => {
  const {ctx,state,dispatch}=makeHost();
  let saved=0;ctx.app.project.file={fsName:'C:/mock/current.aep'};ctx.app.project.save=()=>saved++;
  const result=dispatch(cmd('batch.execute',{commands:[{operation:'folder.create',args:{name:'never'}},{operation:'not.installed',args:{}}]}));
  assert.equal(result.ok,false);assert.equal(result.error.code,'UNKNOWN_OPERATION');
  assert.equal(result.error.details.failedIndex,1);assert.equal(result.error.details.executed,false);assert.equal(saved,0);assert.equal(state.undoBegins,0);
});
test('Save As user-owned gate rejects whole batch; normal in-place save still works',()=>{
  const {ctx,dispatch}=makeHost();let saved=0;ctx.app.project.file={fsName:'C:/mock/current.aep'};ctx.app.project.save=()=>saved++;
  const denied=dispatch(cmd('batch.execute',{commands:[{operation:'project.save',args:{}},{operation:'project.save',args:{path:'C:/mock/other.aep'}}]}));
  assert.equal(denied.error.code,'SAVE_AS_DENIED');assert.equal(denied.error.details.executed,false);assert.equal(saved,0);
  assert.equal(dispatch(cmd('project.save')).ok,true);assert.equal(saved,1);
  assert.equal(dispatch(cmd('project.save',{path:'C:/mock/other.aep'},{userSaveAsAllowed:true})).ok,true);assert.equal(saved,2);
});
test('installed wire matrix closely tracks actual host registry',()=>{
  const src=readFileSync(JSX,'utf8');
  const match=src.match(/var supportedWireOps = (\[[^\]]+\]);/);
  assert.deepEqual(JSON.parse(match[1]).sort(),REGISTRY.hostWireOps.slice().sort());
  const {ctx}=makeHost(); assert.deepEqual(JSON.parse(ctx.$._aeMcp.describeHost()).supportedWireOps.sort(), REGISTRY.hostWireOps.slice().sort());
});

test('expression DOM failure must be explicit and restore only that property',()=>{
 const {ctx,dispatch}=makeHost();
 const p={canSetExpression:true,expression:'old',expressionEnabled:true,propertyType:0,
   get expressionError(){return this.expression==='bad'?'compile error':'';},valueAtTime(){return 1;}};
 const comp=new ctx.CompItem(12);comp.time=0;comp.numLayers=1;comp.layer=()=>({property:()=>p});
 Object.defineProperty(ctx.app.project,'numItems',{value:1});ctx.app.project.item=()=>comp;
 const bad=dispatch(cmd('property.expression',{compId:12,layerIndex:1,propertyPath:'Position',expression:'bad'}));
 assert.equal(bad.ok,false);assert.equal(bad.error.code,'EXPRESSION_INVALID');assert.equal(bad.error.details.restored,true);
 assert.equal(p.expression,'old');assert.equal(p.expressionEnabled,true);
 const good=dispatch(cmd('property.expression',{compId:12,layerIndex:1,propertyPath:'Position',expression:'new'}));
 assert.equal(good.ok,true);assert.equal(p.expression,'new');
});

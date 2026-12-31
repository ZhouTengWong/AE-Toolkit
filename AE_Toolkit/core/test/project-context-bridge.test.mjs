import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';

process.env.AE_TK_EVENT_LOG = '0';
const { AeBridge } = await import('../dist/src/bridge.js');

const config = {
  host: '127.0.0.1', port: 29999, token: 'a'.repeat(64),
  requestTimeoutMs: 500, allowRawScripting: false, portCandidates: [29999],
};
const firstProject = { path: 'C:/ae/first.aep', token: 'first-project' };
const secondProject = { path: null, token: 'second-project' };

class FakePeer extends EventEmitter {
  readyState = WebSocket.OPEN;
  commands = [];

  constructor(bridge, capabilities = ['projectContext']) {
    super();
    bridge.acceptClient(this);
    this.receive({
      type: 'hello', protocolVersion: 1, app: { name: 'After Effects', version: '27.0' },
      extensionVersion: 'test', capabilities,
    });
  }

  send(raw, callback) {
    this.commands.push(JSON.parse(raw));
    callback?.();
  }

  close() {
    this.readyState = WebSocket.CLOSED;
    this.emit('close', 1000);
  }

  receive(frame) {
    this.emit('message', JSON.stringify(frame), false);
  }

  respond(index, frame) {
    this.receive({ type: 'response', id: this.commands[index].id, ok: true, ...frame });
  }
}

function useTransport(t, mode) {
  const previous = process.env.AE_TK_TRANSPORT;
  process.env.AE_TK_TRANSPORT = mode;
  t.after(() => {
    if (previous === undefined) delete process.env.AE_TK_TRANSPORT;
    else process.env.AE_TK_TRANSPORT = previous;
  });
}

test('forced headless with no usable executor refuses before sending to a connected AE peer', async (t) => {
  useTransport(t, 'headless');
  const bridge = new AeBridge(config, () => []);
  const peer = new FakePeer(bridge);
  t.after(() => bridge.close());

  await assert.rejects(bridge.execute('project.info', {}), { code: 'HEADLESS_UNAVAILABLE' });
  bridge.setHeadless({
    status: { enabled: false, reason: 'test runner unavailable' },
    execute() { assert.fail('disabled executor must not run'); },
  });
  await assert.rejects(bridge.execute('project.info', {}), (error) => {
    assert.equal(error.code, 'HEADLESS_UNAVAILABLE');
    assert.equal(error.details.reason, 'test runner unavailable');
    return true;
  });
  assert.deepEqual(peer.commands, []);
});

test('concurrent reads each receive their own observed project context', async (t) => {
  useTransport(t, 'auto');
  const bridge = new AeBridge(config);
  const peer = new FakePeer(bridge);
  t.after(() => bridge.close());

  const firstObservations = [];
  const secondObservations = [];
  const first = bridge.execute('project.info', {}, undefined, {
    onProjectContext: (context) => firstObservations.push(context),
  });
  const second = bridge.execute('comp.list', {}, undefined, {
    onProjectContext: (context) => secondObservations.push(context),
  });
  peer.respond(0, { result: { file: firstProject.path }, projectContext: firstProject });
  peer.respond(1, { result: [], projectContext: secondProject });
  assert.deepEqual(firstObservations, [firstProject]);
  assert.deepEqual(secondObservations, [secondProject]);
  assert.deepEqual(bridge.getLiveProjectContext(), secondProject);
  assert.deepEqual(await first, { file: firstProject.path });
  assert.deepEqual(await second, []);

  const expectedProject = firstObservations[0];
  const failedObservations = [];
  const guarded = bridge.execute('comp.create', {}, undefined, {
    expectedProject, onProjectContext: (context) => failedObservations.push(context),
  });
  const changedProject = { path: 'C:/ae/changed.aep', token: 'changed-project' };
  assert.deepEqual(peer.commands[2].expectedProject, firstProject);
  peer.respond(2, { ok: false, error: { code: 'PROJECT_CHANGED', message: 'changed' }, projectContext: changedProject });
  await assert.rejects(guarded, { code: 'PROJECT_CHANGED' });
  assert.deepEqual(failedObservations, []);
  assert.deepEqual(bridge.getLiveProjectContext(), changedProject);
});

test('disconnect invalidates observations and an old response cannot initialize a replacement socket', async (t) => {
  useTransport(t, 'live');
  const bridge = new AeBridge(config);
  const original = new FakePeer(bridge);
  t.after(() => bridge.close());

  const read = bridge.execute('project.info', {});
  original.respond(0, { projectContext: firstProject });
  await read;
  assert.deepEqual(bridge.getLiveProjectContext(), firstProject);
  original.close();
  assert.equal(bridge.getLiveProjectContext(), null);

  const replacement = new FakePeer(bridge, []);
  replacement.receive({ type: 'response', id: original.commands[0].id, ok: true, projectContext: firstProject });
  assert.equal(bridge.getLiveProjectContext(), null);
  await assert.rejects(bridge.execute('comp.create', {}, undefined, { expectedProject: firstProject }), { code: 'PROJECT_CHANGED' });
  assert.deepEqual(replacement.commands, []);

  const legacyObservations = [];
  const legacyRead = bridge.execute('project.info', {}, undefined, {
    onProjectContext: (context) => legacyObservations.push(context),
  });
  replacement.respond(0, { result: { file: null } });
  await legacyRead;
  assert.deepEqual(legacyObservations, [{ path: null }]);
  assert.deepEqual(bridge.getLiveProjectContext(), { path: null });

  // An older panel can forward full host responses without declaring the feature.
  const projectRead = bridge.execute('project.info', {});
  replacement.respond(1, { projectContext: secondProject });
  await projectRead;
  const guarded = bridge.execute('comp.create', {}, undefined, { expectedProject: secondProject });
  assert.deepEqual(replacement.commands[2].expectedProject, secondProject);
  replacement.respond(2, { result: { created: true }, projectContext: secondProject });
  assert.deepEqual(await guarded, { created: true });
});

test('work diagnostics distinguish queued, picked-up and recent unknown outcome without claiming cancelled', async t => {
  useTransport(t,'auto');
  const bridge=new AeBridge(config,()=>[]);
  const peer=new FakePeer(bridge,['projectContext','ack']);
  t.after(()=>bridge.close());
  const call=bridge.execute('comp.list',{},25);
  assert.equal(bridge.getInfo().work.state,'busy');
  assert.equal(bridge.getInfo().work.pending,1);
  peer.receive({type:'ack',id:peer.commands[0].id,phase:'PICKED_UP'});
  assert.equal(bridge.getInfo().work.pickedUp,1);
  const hold=setTimeout(()=>{},100);
  await assert.rejects(call,{code:'AE_TIMEOUT'});
  clearTimeout(hold);
  assert.equal(bridge.getInfo().work.state,'outcomeUnknown');
  assert.equal(bridge.getInfo().work.uncertainRecent,1);
  peer.respond(0,{result:[]});
  assert.equal(bridge.getInfo().work.state,'idle');
});

test('shared heavy backpressure waits for late receipt or serialized recovery barrier', async t=>{
  useTransport(t,'auto');
  const bridge=new AeBridge(config,()=>[]);
  const peer=new FakePeer(bridge,['projectContext','ack']);
  t.after(()=>bridge.close());
  const first=bridge.execute('frame.preview',{},25);
  await assert.rejects(bridge.execute('render.start',{}),{code:'AE_HEAVY_BUSY'});
  peer.receive({type:'ack',id:peer.commands[0].id,phase:'PICKED_UP'});
  const hold=setTimeout(()=>{},100);await assert.rejects(first,{code:'AE_TIMEOUT'});clearTimeout(hold);
  assert.equal(bridge.getInfo().work.heavyBlocked,true);
  await assert.rejects(bridge.execute('frame.preview',{}),{code:'AE_HEAVY_BUSY'});
  const read=bridge.execute('project.info',{});peer.respond(1,{result:{},projectContext:firstProject});await read;
  assert.equal(bridge.getInfo().work.heavyBlocked,false);
  const next=bridge.execute('frame.preview',{});peer.respond(2,{result:{}});await next;
});
test('shared command backlog rejects before enqueueing operation 17',async t=>{
 useTransport(t,'auto');const bridge=new AeBridge(config,()=>[]);const peer=new FakePeer(bridge);
 t.after(()=>bridge.close());const requests=Array.from({length:16},()=>bridge.execute('comp.list',{}));
 await assert.rejects(bridge.execute('comp.list',{}),{code:'AE_QUEUE_FULL'});
 assert.equal(peer.commands.length,16);for(let i=0;i<16;i++)peer.respond(i,{result:[]});
 await Promise.all(requests);
});

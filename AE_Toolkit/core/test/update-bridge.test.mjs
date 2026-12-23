import test from 'node:test';
import assert from 'node:assert/strict';
import { AeBridge } from '../dist/src/bridge.js';

test('only the active CEP after hello can request a local update, and no overlapping installs', async () => {
  const bridge = new AeBridge({port: 19728});
  const received = [], calls = [];
  const socket = bridge.client = {readyState:1, send: line => received.push(JSON.parse(line))};
  let release;
  bridge.update = action => {calls.push(action);return new Promise(resolve => {release=resolve;});};
  const ask = (action, id='x', ws=socket) => bridge.onMessage(ws, JSON.stringify({type:'update.request',id,action}));
  ask('install');
  bridge.hello = {app:{name:'AE'},capabilities:[]};
  ask('bad');
  ask('install','bad',{...socket});
  ask('install',null);
  assert.deepEqual(calls,[]);
  ask('check');
  ask('install','busy');
  assert.equal(received[0].ok,false);
  assert.equal(received[0].id,'busy');
  release({ok:true, message:'ready', available:true,version:'0.2.7'});
  await new Promise(setImmediate);
  assert.deepEqual(received[1],{type:'update.result',id:'x',ok:true,message:'ready',available:true,version:'0.2.7'});
  ask('install');
  bridge.client = {...socket};
  release({ok:true,message:'done'});
  await new Promise(setImmediate);
  assert.equal(received.length,2);
  assert.deepEqual(calls,['check','install']);
  assert.equal(bridge.pending.size,0);
});
test('updater errors never disclose credentials and subsequent requests work', async () => {
  const bridge = new AeBridge({port:19728});
  const received = [];
  const socket = bridge.client = {readyState:1, send: line => received.push(JSON.parse(line))};
  bridge.hello={app:{name:'AE'},capabilities:[]};
  bridge.update=async()=>{throw Error('private-token');};
  for (const id of ['1','2']) {
    bridge.onMessage(socket, JSON.stringify({type:'update.request',id,action:'check'}));
    await new Promise(setImmediate);
  }
  assert.deepEqual(received.map(r=>r.id),['1','2']);
  assert.ok(received.every(r=>!r.ok && !r.message.includes('private-token')));
});

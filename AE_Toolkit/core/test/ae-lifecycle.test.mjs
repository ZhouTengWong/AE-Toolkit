import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { win32, join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import WebSocket from 'ws';
const { createLauncher } = createRequire(import.meta.url)('../../ae-side/cep-bridge/js/lifecycle-launcher.js');
const { sameAeIdentity, parseAeIdentityArgs, monitorAeLifecycle, validAeIdentity } = await import('../dist/src/ae-lifecycle.js');
const identity={pid:12345,started:'639342067800000000'};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

test('AE process creation identity is exact; PID reuse and malformed identities are rejected',()=>{
  assert.equal(validAeIdentity(identity),true);
  assert.equal(sameAeIdentity(identity,{...identity}),true);
  assert.equal(sameAeIdentity(identity,{...identity,started:'639342067800000001'}),false);
  assert.equal(validAeIdentity({pid:1,started:'0'}),false);
  assert.deepEqual(parseAeIdentityArgs(['--ae-pid=12345','--ae-started=639342067800000000']),identity);
  assert.throws(()=>parseAeIdentityArgs(['--ae-pid=12345']),/IDENTITY_INVALID/);
});
test('owner survives uncertainty and closes only on exact AE exit or PID reuse, independent of clients',async()=>{
  let calls=0; const stops=[];
  const stop=monitorAeLifecycle(identity,reason=>stops.push(reason),async()=> (++calls===1?'unknown':calls<4?'alive':'dead'),10);
  await sleep(28);
  assert.deepEqual(stops,[]);
  await sleep(60);
  assert.equal(stops.length,1);
  assert.match(stops[0],/exited|PID reused/);
  const count=calls; await sleep(30); assert.equal(calls,count);
  stop();
});
test('persistent UNKNOWN does not end AE lifespan; verifies false and later recovers',async()=>{
  const states=[], stops=[];let probeState='unknown';
  const stop=monitorAeLifecycle(identity,r=>stops.push(r),async()=>probeState,10,x=>states.push(x));
  await sleep(75);
  assert.ok(states.length>=3);
  assert.ok(states.every(x=>x===false));
  assert.deepEqual(stops,[]);
  probeState='alive';
  await sleep(30);
  assert.equal(states.at(-1),true);
  assert.deepEqual(stops,[]);
  stop();
});
test('AE launcher uses actual ancestor identity, clean environment, hidden detached process; startup attempts coalesce',async()=>{
  const d={version:1,node:'C:\\Node\\node.exe',server:'D:\\AE Toolkit\\core\\dist\\src\\server.js'};
  const calls=[];
  let time=100;
  const cp={
    execFile(exe,args,opts,cb){calls.push({exe,args,opts});cb(null,'12345:639342067800000000');},
    spawn(exe,args,opts){calls.push({exe,args,opts});const e=new EventEmitter();e.unref=()=>calls.push('unref');return e;}
  };
  const launcher=createLauncher({fs:{readFileSync(){return JSON.stringify(d);},statSync(){return {isFile:()=>true};}}, path:win32,
    os:{homedir:()=> 'C:\\Users\\test'},cp,process:{platform:'win32',pid:111,env:{SystemRoot:'C:\\Windows',USERPROFILE:'C:\\Users\\test',API_KEY:'not inherited',AE_TK_FEEDBACK_SYNC:'1'}},now:()=>time});
  assert.equal(launcher.configured(),true);
  const found=await new Promise(r=>launcher.identify(r));
  assert.deepEqual(found,identity);
  assert.match(calls[0].args.at(-1),/ParentProcessId/);
  assert.match(calls[0].args.at(-1),/CreationDate/);
  assert.equal(launcher.requestStart(found),true);
  assert.equal(launcher.requestStart(found),false);
  const p=calls[1];
  assert.deepEqual(p.args,[d.server,'--daemon','--ae-pid=12345','--ae-started=639342067800000000']);
  assert.equal(p.opts.detached,true);
  assert.equal(p.opts.windowsHide,true);
  assert.equal(p.opts.shell,false);
  assert.equal(p.opts.env.AE_TK_FEEDBACK_SYNC,'0');
  assert.equal(p.opts.env.API_KEY,undefined);
  time+=10001;
  assert.equal(launcher.requestStart(found),true);
});
test('real authenticated websocket additionally requires its actual socket process identity; legacy hello accepted ONLY after OS proof',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'aetk-process-bound-'));
  process.env.MCP_AE_CONFIG_PATH=join(dir,'config.json');
  process.env.AE_TK_EVENT_LOG=join(dir,'events.jsonl');
  process.env.AE_TK_FEEDBACK_SYNC='0';
  const { AeBridge } = await import('../dist/src/bridge.js');
  const srv=createServer();await new Promise(r=>srv.listen(0,'127.0.0.1',r));const port=srv.address().port;await new Promise(r=>srv.close(r));
  const token='d'.repeat(64);
  const b=new AeBridge({host:'127.0.0.1',port,token,requestTimeoutMs:1000,allowRawScripting:false,portCandidates:[port]},()=>[]);
  let allowed=false, probes=0;
  b.setExpectedAeIdentity(identity,async(local,remote,want)=>{
    assert.equal(local,port); assert.ok(remote>0); assert.deepEqual(want,identity); probes++;return allowed;
  });
  await b.start();
  let ws;
  function open(){return new Promise((resolve,reject)=>{ws=new WebSocket('ws://127.0.0.1:'+port+'/bridge?token='+token);ws.on('error',reject);ws.on('open',()=>resolve(ws));});}
  function hello(extra={}){ws.send(JSON.stringify({type:'hello',protocolVersion:1,app:{name:'After Effects',version:'27.0'},extensionVersion:'0.2.8',capabilities:[],...extra}));}
  try{
    await assert.rejects(open,/403|socket hang up/);
    assert.equal(b.isConnected(),false);
    allowed=true;
    await open();hello({aeIdentity:{...identity,pid:54321}});
    await new Promise(r=>ws.once('close',r));
    assert.equal(b.isConnected(),false);
    await open();hello(); await sleep(30); assert.equal(b.isConnected(),true,'legacy CEP accepted only after OS attestor succeeds');
    ws.close();await new Promise(r=>ws.once('close',r));
    await sleep(30);
    await open();hello({aeIdentity:identity});await sleep(30);assert.equal(b.isConnected(),true);
    assert.equal(probes,4);
    b.setAeIdentityVerified(false);
    assert.equal(b.getInfo().aeLifecycle.verified,false);
    await assert.rejects(()=>b.execute('project.info',{}),error=>error.code==='AE_LIFECYCLE_IDENTITY_UNVERIFIED');
    b.setAeIdentityVerified(true);
  }finally{if(ws)ws.terminate();await b.close();rmSync(dir,{recursive:true,force:true});}
});

test('shutdown destroys incomplete asynchronous attestation sockets without waiting for an unresolved probe',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'aetk-pending-attestation-'));
  // bridge config module was loaded by previous isolated test; avoid
  // importing any actual config by using another temporary port only.
  const { AeBridge }=await import('../dist/src/bridge.js');
  const srv=createServer();await new Promise(r=>srv.listen(0,'127.0.0.1',r));const port=srv.address().port;await new Promise(r=>srv.close(r));
  const token='e'.repeat(64);
  const b=new AeBridge({host:'127.0.0.1',port,token,requestTimeoutMs:1000,allowRawScripting:false,portCandidates:[port]},()=>[]);
  let entered=false;b.setExpectedAeIdentity(identity,async()=>{entered=true;await new Promise(()=>{});return true;});
  await b.start();
  const ws=new WebSocket('ws://127.0.0.1:'+port+'/bridge?token='+token); ws.on('error',()=>{});
  try{
    for(let i=0;i<100&&!entered;i++)await sleep(10);
    assert.equal(entered,true);
    await Promise.race([b.close(),sleep(2000).then(()=>{throw new Error('shutdown blocked by pending attestation');})]);
  }finally{ws.terminate();await b.close();rmSync(dir,{recursive:true,force:true});}
});

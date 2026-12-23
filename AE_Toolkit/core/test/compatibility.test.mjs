import test from 'node:test';
import assert from 'node:assert/strict';
import { AeBridge } from '../dist/src/bridge.js';
import { compatibility, featureHints, mergeHostApp, hostMajor } from '../dist/src/compatibility.js';

const app = { name: 'After Effects', version: '26.5.1x78', buildNumber:78, installPath:'D:/Adobe/Support Files' };
const features = {compId:12, layerId:true, framePreview:false, motionRig:true, propertyBake:null, renderers:['ADBE Classic 3D']};

test('25/26/27 major, beta suffixes, malformed values and offline diagnostics', () => {
  for (const major of [25,26,27]) {
    const v = major + '.0.1x78';
    assert.equal(hostMajor(v),major);
    const info=compatibility({ connected:true,afterEffects:{...app,version:v} },'live');
    assert.equal(info.year,major+2000);
    assert.equal(info.target,'2025-2027');
    if(info.aerender.path) assert.equal(info.aerender.major,major);
  }
  for(const version of [null,undefined,'','unknown','25.a','garbage','26.0x2 D:/secret',{}]) assert.equal(hostMajor(version),null);
  assert.equal(compatibility({connected:false,afterEffects:app},'auto').major,null);
  const offline=compatibility({connected:true,afterEffects:app},'headless',25);
  assert.equal(offline.major,25);
  assert.equal(offline.features,null);
  assert.equal(compatibility({connected:true,afterEffects:{...app,version:'24.6'}},'live').target,'best-effort');
});

test('live hello and project.info refresh capabilities without extra commands or stale project data', async () => {
  const bridge=new AeBridge({requestTimeoutMs:1500,port:19728},()=>[]);
  const sent=[];
  let probe={...app,features};
  const socket=bridge.client={readyState:1,send(line,cb){
    const {operation,id}=JSON.parse(line);
    sent.push(operation);
    queueMicrotask(()=>bridge.onMessage(this,JSON.stringify({type:'response',ok:true,id,result:{file:null,app:probe}})));
    cb?.();
  }};
  const hello = a=>bridge.onMessage(socket,JSON.stringify({type:'hello',app:a,protocolVersion:1,extensionVersion:'0.2.8',capabilities:['projectContext']}));
  hello({name:'After Effects',version:'26.5'});
  assert.equal(bridge.getInfo().afterEffects.features,undefined);
  await bridge.execute('project.info',{});
  assert.deepEqual(bridge.getInfo().afterEffects.features,features);
  hello({...app,features:{...features,compId:6,framePreview:true}});
  assert.equal(bridge.getInfo().afterEffects.features.compId,12);
  probe={...app,features:{compId:null}};
  await bridge.execute('project.info',{});
  assert.equal(bridge.getInfo().afterEffects.features.framePreview,null);
  assert.equal(bridge.getInfo().afterEffects.features.renderers,null);
  assert.deepEqual(sent,['project.info','project.info']);
  hello({name:'After Effects',version:'27.1'});
  assert.equal(bridge.getInfo().afterEffects.buildNumber,undefined);
  assert.equal(bridge.getInfo().afterEffects.installPath,undefined);
});

test('capabilities distinguish unknown, unsupported, and partial availability',()=>{
  const a=mergeHostApp(undefined,{...app,features:{layerId:'yes',renderers:'yes',framePreview:null}},true);
  assert.deepEqual(featureHints(a.features),[]);
  const hints=featureHints(features).join(' ');
  assert.match(hints,/frame.capture/);
  assert.match(hints,/二维/);
  assert.deepEqual(featureHints({...features,framePreview:true,renderers:['ADBE Ernst']}),[]);
  assert.deepEqual(featureHints({...features,framePreview:true,renderers:['ADBE Calder']}),[]);
});

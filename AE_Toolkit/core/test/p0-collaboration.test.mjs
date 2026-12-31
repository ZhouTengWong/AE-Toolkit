import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ProjectSession } from '../dist/src/project-session.js';
import { legacyExpressionError } from '../dist/src/tools.js';
import { stepReport } from '../dist/src/operation-receipts.js';
const a={path:'C:/mock/a.aep',token:'epoch-a'},b={path:'C:/mock/a.aep',token:'epoch-b'};
function fixture(){
 let current=a, calls=[]; let cap=['projectContext'];
 const bridge={getInfo:()=>({connected:true,capabilities:cap}), getTransport:()=> 'live', waitForLive:async()=>{}, requireCapability(){},
 async execute(op,args,ms,opts){calls.push({op,opts});if(opts.expectedProject?.token && opts.expectedProject.token!==current.token)throw Object.assign(new Error('changed'),{code:'PROJECT_CHANGED'});opts.onProjectContext?.(current);return {};}};
 return {session:new ProjectSession(bridge),calls,switch(){current=b},legacy(){cap=[]}};
}
test('guarded reads cannot follow a same-path reopened project; explicit rebind can',async()=>{
 const f=fixture();await f.session.begin()('comp.list',{}, {guard:true});f.switch();
 await assert.rejects(f.session.begin()('property.get',{}, {guard:true}),{code:'PROJECT_CHANGED'});
 await f.session.begin()('project.info',{}, {rebind:true});
 await f.session.begin()('property.get',{}, {guard:true});assert.equal(f.session.target.token,b.token);
});
test('legacy without project-context cannot dispatch a guarded read',async()=>{
 const f=fixture();f.legacy();await assert.rejects(f.session.begin()('comp.get',{}, {guard:true}),{code:'PROJECT_CONTEXT_UNAVAILABLE'});assert.equal(f.calls.length,0);
});
test('legacy expression syntax failure, disabled result, differing text cannot be success',()=>{
 for(const v of [{error:'syntax',enabled:false,expression:'bad'},{enabled:false,expression:'bad'},{enabled:true,expression:'wrong'}])
  assert.equal(legacyExpressionError('property.expression',{expression:'bad'},v).code,'EXPRESSION_INVALID');
 assert.equal(legacyExpressionError('property.expression',{expression:'x'},{expression:'x',enabled:true,error:null}),undefined);
});
test('receipts report applied read conflict skipped, not success for missing ops',()=>{
 const r=stepReport([{access:'write'},{access:'read'},{access:'write'},{access:'write'}],[{ok:true},{ok:true},{ok:false,error:{code:'PROJECT_CHANGED',details:{executed:false}}}]);
 assert.deepEqual(r.receipts.map(x=>x.status),['applied','read','conflict','skipped']);
});

test('explicit path-only expectation cannot silently acquire reopened same-file epoch',async()=>{
 const f=fixture();await assert.rejects(f.session.begin({path:a.path})('comp.get',{}, {guard:true}),{code:'PROJECT_CONTEXT_UNAVAILABLE'});
 assert.equal(f.calls.length,0);
});

test('verified recovery copy is exclusive and fails if saved source changes before dispatch',async()=>{
 const {mkdtemp,writeFile,rm}=await import('node:fs/promises'), {tmpdir}=await import('node:os'),{join}=await import('node:path');
 const {verifiedRecoveryCopy,verifyRecoveryCopy}=await import('../dist/src/local.js');
 const dir=await mkdtemp(join(tmpdir(),'aetk-backup-test-'));try{
 const source=join(dir,'mock.aep'),dest=join(dir,'backup.aep');await writeFile(source,'original');
 const proof=await verifiedRecoveryCopy(source,dest);assert.equal(proof.bytes,8);
 await verifyRecoveryCopy(source,dest,proof.sha256,proof.sourceMtimeMs);
 await assert.rejects(verifiedRecoveryCopy(source,dest),{code:'EEXIST'});
 await writeFile(source,'changed!');
 await assert.rejects(verifyRecoveryCopy(source,dest,proof.sha256,proof.sourceMtimeMs),{code:'SAVE_BACKUP_REQUIRED'});
 }finally{await rm(dir,{recursive:true,force:true});}
});

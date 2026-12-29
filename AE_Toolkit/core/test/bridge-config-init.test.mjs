import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {ensureCanonicalConfig} from '../../scripts/bridge-config-init.mjs';
test('explicit first install initializes secure local credential exactly once',()=>{
 const dir=mkdtempSync(join(tmpdir(),'aetk-install-config-'));const p=join(dir,'new','config.json');
 try{
  assert.deepEqual(ensureCanonicalConfig(p),{created:true});
  const raw=readFileSync(p,'utf8'), cfg=JSON.parse(raw);
  assert.equal(cfg.host,'127.0.0.1');assert.match(cfg.token,/^[a-f0-9]{64}$/);assert.equal(cfg.allowRawScripting,false);
  assert.deepEqual(ensureCanonicalConfig(p),{created:false});assert.equal(readFileSync(p,'utf8'),raw);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('malformed/remote existing config refuses without repairing or overwriting',()=>{
 const dir=mkdtempSync(join(tmpdir(),'aetk-invalid-config-'));const p=join(dir,'config.json');
 try{
  for(const bad of ['{broken',JSON.stringify({host:'0.0.0.0',port:19728,token:'a'.repeat(64)}),JSON.stringify({host:'127.0.0.1',port:19728,token:'bad'})]){
   writeFileSync(p,bad);assert.throws(()=>ensureCanonicalConfig(p));assert.equal(readFileSync(p,'utf8'),bad);
  }
 }finally{rmSync(dir,{recursive:true,force:true});}
});

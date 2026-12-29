import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateBoundTaskXml} from '../../scripts/bridge-task-policy.mjs';
const e={node:'C:\\Node\\node.exe',server:'D:\\AE 工具\\core\\dist\\src\\server.js',root:'D:\\AE 工具',user:'desktop\\usertest',sid:'S-1-5-21-1-2-3-1000',pid:'12345',started:'639340528307751880'};
const a='"'+ e.server+'" --daemon --ae-pid='+e.pid+' --ae-started='+e.started;
const xml=(level='')=>'<Task><Principals><Principal id="Author"><UserId>'+e.sid+'</UserId><LogonType>InteractiveToken</LogonType>'+level+'</Principal></Principals><Triggers /><Actions Context="Author"><Exec><Command>'+e.node+'</Command><Arguments>'+a+'</Arguments><WorkingDirectory>'+e.root+'</WorkingDirectory></Exec></Actions></Task>';
test('scheduler canonical export omits default LUA RunLevel; explicit LUA also accepted',()=>{
  assert.equal(validateBoundTaskXml(xml(),e),true);
  assert.equal(validateBoundTaskXml(xml('<RunLevel>LeastPrivilege</RunLevel>'),e),true);
});
test('elevated, noninteractive, wrong owner/context, additional privileges denied',()=>{
  for(const x of [xml('<RunLevel>HighestAvailable</RunLevel>'),xml().replace('InteractiveToken','Password'),xml().replace(e.sid,'S-1-5-18'),xml().replace('Context="Author"','Context="Other"'),xml().replace('</Principal>','<RequiredPrivileges><Privilege>SeDebugPrivilege</Privilege></RequiredPrivileges></Principal>')]) assert.equal(validateBoundTaskXml(x,e),false);
});
test('wrong node/args/workingdir, additional action or login trigger denied',()=>{
  for(const x of [xml().replace(e.node,'C:\\Other\\Node.exe'),xml().replace('ae-pid=12345','ae-pid=12346'),xml().replace('<WorkingDirectory>'+e.root,'<WorkingDirectory>D:\\Other'),xml().replace('</Actions>','<Exec><Command>other</Command></Exec></Actions>'),xml().replace('<Triggers />','<Triggers><LogonTrigger /></Triggers>')]) assert.equal(validateBoundTaskXml(x,e),false);
});

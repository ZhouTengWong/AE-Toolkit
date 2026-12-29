/** Exact scheduler-produced XML guard for the current-AE migration task.
 * Task Scheduler omits default least-privilege RunLevel when exporting:
 * schema minOccurs=0, security-context default LUA. Explicit elevation and
 * all unexpected action/trigger/principal changes remain rejected.
 * https://learn.microsoft.com/en-us/windows/win32/taskschd/task-scheduler-schema
 * https://learn.microsoft.com/en-us/windows/win32/taskschd/security-contexts-for-running-tasks
 */
export function validateBoundTaskXml(x, {node, server, root, user, sid, pid, started}) {
  if (typeof x !== 'string') return false;
  const sections = [...x.matchAll(/<Actions\s+Context="([^"]+)"\s*>([\s\S]*?)<\/Actions>/gi)];
  const triggers = [...x.matchAll(/<Triggers(?:\s*\/>|\s*>([\s\S]*?)<\/Triggers>)/gi)];
  const triggerless = triggers.length === 0 ? !/<Triggers\b/i.test(x) :
    triggers.length === 1 && !String(triggers[0][1] || '').trim();
  const exec = sections.length === 1 && /^\s*<Exec>\s*<Command>([^<]+)<\/Command>\s*<Arguments>([^<]+)<\/Arguments>\s*<WorkingDirectory>([^<]+)<\/WorkingDirectory>\s*<\/Exec>\s*$/i.exec(sections[0][2]);
  const decode = v => v.replace(/&(?:amp|lt|gt|quot|apos);/g,e=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'"}[e]));
  const expectedArgs = '"' + server + '" --daemon --ae-pid=' + pid + ' --ae-started=' + started;
  const principals=[...x.matchAll(/<Principal\s+id="([^"]+)"\s*>([\s\S]*?)<\/Principal>/gi)];
  if (principals.length !== 1 || sections.length !== 1 || principals[0][1] !== sections[0][1]) return false;
  const p=principals[0][2];
  const users=[...p.matchAll(/<UserId>([^<]+)<\/UserId>/gi)];
  const levels=[...p.matchAll(/<RunLevel>([^<]+)<\/RunLevel>/gi)];
  const types=[...p.matchAll(/<LogonType>([^<]+)<\/LogonType>/gi)];
  const defaultOrLimited=levels.length===0 ? !/<RunLevel\b/i.test(p) :
    levels.length===1 && levels[0][1]==='LeastPrivilege';
  const ownerValid=users.length===1 && [sid,user].some(v=>v.toLowerCase()===decode(users[0][1]).toLowerCase()) &&
    types.length===1 && types[0][1]==='InteractiveToken' && defaultOrLimited &&
    !/<(?:GroupId|RequiredPrivileges)\b/i.test(p);
  return Boolean(triggerless && exec && ownerValid &&
    decode(exec[1]).toLowerCase()===node.toLowerCase() && decode(exec[2])===expectedArgs &&
    decode(exec[3]).toLowerCase()===root.toLowerCase());
}

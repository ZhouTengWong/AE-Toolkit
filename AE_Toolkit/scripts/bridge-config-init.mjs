/** First-run canonical local bridge config. Called only by explicit
 * configure-ae, never MCP proxy startup. Existing bytes are never replaced. */
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
export function ensureCanonicalConfig(file) {
  const check = () => {
    const parsed=JSON.parse(fs.readFileSync(file,'utf8'));
    if (!['127.0.0.1','localhost','::1'].includes(parsed.host) ||
        !Number.isInteger(parsed.port) || parsed.port<1024 || parsed.port>65535 ||
        typeof parsed.token!=='string' || !/^[a-f0-9]{64}$/i.test(parsed.token)) {
      throw new Error('Invalid existing canonical bridge config; not replaced.');
    }
    return {created:false};
  };
  if (fs.existsSync(file)) return check();
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  const value={host:'127.0.0.1',port:19728,token:randomBytes(32).toString('hex'),requestTimeoutMs:30000,allowRawScripting:false};
  // wx is an exclusive first install, never truncates pre-existing config.
  // Caller does not print or return credential.
  try { fs.writeFileSync(file,JSON.stringify(value,null,2),{mode:0o600,flag:'wx'}); }
  catch (error) { if(error?.code==='EEXIST') return check();throw error; }
  return {created:true};
}

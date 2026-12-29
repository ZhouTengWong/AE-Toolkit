/** Exact Windows AE process identity, independent of the MCP client or CEP renderer. */
import { execFile } from 'node:child_process';
import { join } from 'node:path';

export interface AeProcessIdentity {
  pid: number;
  /** Windows UTC creation ticks, kept as a string (not a JS number). */
  started: string;
}
export type PeerIdentityProbe = (localPort: number, remotePort: number, identity: AeProcessIdentity) => Promise<boolean>;
export type IdentityProbe = (identity: AeProcessIdentity) => Promise<'alive' | 'dead' | 'unknown'>;

export function validAeIdentity(value: unknown): value is AeProcessIdentity {
  if (!value || typeof value !== 'object') return false;
  const identity = value as Partial<AeProcessIdentity>;
  return Number.isSafeInteger(identity.pid) && Number(identity.pid) > 0 &&
    typeof identity.started === 'string' && /^\d{16,19}$/.test(identity.started);
}
export function sameAeIdentity(a: unknown, b: unknown): boolean {
  return validAeIdentity(a) && validAeIdentity(b) && a.pid === b.pid && a.started === b.started;
}

export function parseAeIdentityArgs(args: string[]): AeProcessIdentity | undefined {
  const pidArg = args.find(a => a.startsWith('--ae-pid='));
  const startedArg = args.find(a => a.startsWith('--ae-started='));
  if (!pidArg && !startedArg) return undefined;
  const identity = { pid: Number(pidArg?.slice('--ae-pid='.length)), started: startedArg?.slice('--ae-started='.length) };
  if (!validAeIdentity(identity)) throw new Error('AE_LIFECYCLE_IDENTITY_INVALID');
  return identity;
}

/** Native OS query, no UI, no shell, no user-supplied code. Unknown != dead. */
export const probeAeIdentity: IdentityProbe = async (identity) => {
  if (process.platform !== 'win32' || !validAeIdentity(identity)) return 'unknown';
  const exe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const command = "$ErrorActionPreference='Stop';try{" +
    '$p=Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = ' + identity.pid + '";' +
    'if(!$p){[Console]::Write("DEAD");exit 0};' +
    'if($p.Name -ine "AfterFX.exe"){[Console]::Write("DEAD");exit 0};' +
    'if(!$p.CreationDate){[Console]::Write("UNKNOWN");exit 0};' +
    '[Console]::Write($p.CreationDate.ToUniversalTime().Ticks.ToString([Globalization.CultureInfo]::InvariantCulture))' +
    '}catch{[Console]::Write("UNKNOWN")}';
  return new Promise(resolve => execFile(exe, ['-NoLogo','-NoProfile','-NonInteractive','-Command',command],
    { windowsHide: true, timeout: 6000, maxBuffer: 4096 }, (error, stdout) => {
      if (error) return resolve('unknown');
      const answer = stdout.trim();
      if (answer === 'DEAD') return resolve('dead');
      if (!/^\d{16,19}$/.test(answer)) return resolve('unknown');
      resolve(answer === identity.started ? 'alive' : 'dead');
    }));
};

/** Verify the OS owner of the loopback client's TCP socket, not just what the
 * CEP hello claims. This also supports old CEP without a hello identity:
 * the same token AND authenticated socket ancestry must prove the bound AE.
 * The caller must recheck socket liveness after this asynchronous query. */
export const attestAePeer: PeerIdentityProbe = async (localPort, remotePort, identity) => {
  const port = (p: number) => Number.isInteger(p) && p > 0 && p <= 65535;
  if (process.platform !== 'win32' || !validAeIdentity(identity) || !port(localPort) || !port(remotePort)) return false;
  const exe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = "$ErrorActionPreference='Stop';try{" +
    '$c=@(Get-NetTCPConnection -LocalPort ' + remotePort + ' -RemotePort ' + localPort + ' -State Established | ' +
    'Where-Object { $_.LocalAddress -in @("127.0.0.1","::1","::ffff:127.0.0.1") -and $_.RemoteAddress -in @("127.0.0.1","::1","::ffff:127.0.0.1") });' +
    'if($c.Count -ne 1){exit 1};$n=[int]$c[0].OwningProcess;$seen=@{};$childCreation=$null;' +
    'for($i=0;$i -lt 24 -and $n -gt 0;$i++){' +
    'if($seen[$n]){exit 1};$seen[$n]=$true;$p=Get-CimInstance Win32_Process -Filter ("ProcessId = "+$n);' +
    'if(!$p -or !$p.CreationDate){exit 1};$t=$p.CreationDate.ToUniversalTime().Ticks;' +
    'if($childCreation -ne $null -and $t -gt $childCreation){exit 1};' +
    'if($p.Name -ieq "AfterFX.exe"){[Console]::Write($p.ProcessId.ToString()+":"+$t.ToString([Globalization.CultureInfo]::InvariantCulture));exit 0};' +
    '$childCreation=$t;$n=[int]$p.ParentProcessId}}catch{exit 1}';
  return new Promise(resolve => execFile(exe, ['-NoLogo','-NoProfile','-NonInteractive','-Command',script],
    {windowsHide:true,timeout:6000,maxBuffer:4096}, (error, stdout) =>
      resolve(!error && stdout.trim() === identity.pid + ':' + identity.started)));
};

/** Independent of MCP client count. A temporary probe failure is not a false
 * AE-exit signal: retain owner on uncertainty, pause dispatch while the
 * identity is not verifiable, retry until proven alive or actually dead. */
export function monitorAeLifecycle(identity: AeProcessIdentity, onExit: (reason: string) => void,
  probe: IdentityProbe = probeAeIdentity, intervalMs = 5000,
  onState: (verified: boolean) => void = () => {}): () => void {
  let stopped = false, checking = false;
  const tick = async () => {
    if (stopped || checking) return;
    checking = true;
    let state: 'alive'|'dead'|'unknown' = 'unknown';
    try { state = await probe(identity); } catch { /* unknown */ }
    checking = false;
    if (stopped) return;
    onState(state === 'alive');
    if (state === 'dead') {
      stop();
      onExit('AE process exited or PID reused');
    }
  };
  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref();
  const stop = () => { stopped = true; clearInterval(timer); };
  return stop;
}

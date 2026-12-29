/* Windows-only AE-owned launcher. Loaded by the hidden CEP service, never the
 * visible status panel or an MCP stdio subprocess. No config token in argv. */
(function (global) {
  'use strict';
  function createLauncher(deps) {
    var fs = deps.fs, path = deps.path, os = deps.os, cp = deps.cp;
    var proc = deps.process, now = deps.now || Date.now;
    var descriptorPath = path.join(os.homedir(), '.after-effects-mcp', 'ae-launch.json');
    var cooldownUntil = 0;
    function descriptor() {
      if (proc.platform !== 'win32') return null;
      try {
        var d = JSON.parse(fs.readFileSync(descriptorPath, 'utf8'));
        if (!d || d.version !== 1 || typeof d.node !== 'string' || typeof d.server !== 'string' ||
          !path.isAbsolute(d.node) || !path.isAbsolute(d.server) ||
          path.basename(d.node).toLowerCase() !== 'node.exe' ||
          !/[\\/]core[\\/]dist[\\/]src[\\/]server\.js$/i.test(d.server) ||
          !fs.statSync(d.node).isFile() || !fs.statSync(d.server).isFile()) return null;
        return d;
      } catch (_) { return null; }
    }
    function valid(identity) {
      return identity && typeof identity.pid === 'number' && identity.pid > 0 &&
        Math.floor(identity.pid) === identity.pid && /^\d{16,19}$/.test(identity.started);
    }
    // CEP pid is NOT AE pid. Walk actual parent links and refuse ambiguity,
    // missing process metadata, loops or non-AE ancestry. A new CEP renderer
    // under the same AE has the same creation timestamp and is not a new host.
    function identify(callback) {
      if (proc.platform !== 'win32' || !Number.isInteger(proc.pid) || proc.pid <= 0) return callback(null);
      var exe = path.join(proc.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      var script = "$ErrorActionPreference='Stop';try{$n=" + proc.pid + ";$seen=@{};$childCreation=$null;" +
        'for($i=0;$i -lt 24 -and $n -gt 0;$i++){if($seen[$n]){break};$seen[$n]=$true;' +
        '$p=Get-CimInstance Win32_Process -Filter ("ProcessId = "+$n);if(!$p -or !$p.CreationDate){break};$t=$p.CreationDate.ToUniversalTime().Ticks;if($childCreation -ne $null -and $t -gt $childCreation){break};' +
        'if($p.Name -ieq "AfterFX.exe"){if(!$p.CreationDate){break};[Console]::Write($p.ProcessId.ToString()+":"+$p.CreationDate.ToUniversalTime().Ticks.ToString([Globalization.CultureInfo]::InvariantCulture));exit 0};' +
        '$childCreation=$t;$n=[int]$p.ParentProcessId}}catch{}';
      cp.execFile(exe, ['-NoLogo','-NoProfile','-NonInteractive','-Command',script],
        {windowsHide:true, timeout:6000, maxBuffer:4096}, function (error, stdout) {
          var m = !error && /^([1-9]\d*):(\d{16,19})$/.exec(String(stdout || '').trim());
          var identity = m ? {pid:Number(m[1]), started:m[2]} : null;
          callback(valid(identity) ? identity : null);
        });
    }
    function requestStart(identity) {
      var d = descriptor();
      if (!d || !valid(identity)) return false;
      if (now() < cooldownUntil) return false;
      cooldownUntil = now() + 10000;
      // Canonical owner environment, not any harness's permissions or secrets.
      var env = {};
      var allowed = ['SystemRoot','SystemDrive','ComSpec','Path','PATHEXT','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA','USERNAME','USERDOMAIN','COMPUTERNAME','OS','WINDIR','ProgramFiles','ProgramFiles(x86)','ProgramData','PUBLIC','SESSIONNAME'];
      Object.keys(proc.env).forEach(function(k) {
        if (allowed.some(function(a){return a.toLowerCase()===k.toLowerCase();})) env[k]=proc.env[k];
      });
      env.MCP_AE_CONFIG_PATH = path.join(os.homedir(), '.after-effects-mcp', 'config.json');
      env.AE_TK_FEEDBACK_SYNC = '0';
      env.AE_TK_ALLOW_RAW_SCRIPT = '0';
      env.AE_TK_REQUIRE_CONFIRM = '1';
      env.AE_TK_TRANSPORT = 'auto';
      // Parent is AE-owned CEP, not the client's job object. The named pipe
      // is the atomic owner election if two reconnects race.
      try {
        var child = cp.spawn(d.node, [d.server,'--daemon','--ae-pid='+identity.pid,'--ae-started='+identity.started],
          {cwd:path.dirname(path.dirname(path.dirname(d.server))), env:env, detached:true, windowsHide:true, stdio:'ignore', shell:false});
        child.once('error', function(){});
        child.unref();
        return true;
      } catch (_) { return false; }
    }
    return { configured:function(){return !!descriptor();}, identify:identify, requestStart:requestStart };
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { createLauncher:createLauncher };
  if (global && typeof require === 'function' && typeof process !== 'undefined') {
    try { global.AeToolkitLifecycle=createLauncher({fs:require('fs'),path:require('path'),os:require('os'),cp:require('child_process'),process:process}); } catch (_) {}
  }
})(typeof window !== 'undefined' ? window : null);

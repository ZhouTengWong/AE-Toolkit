(function () {
  'use strict';
  // An AE process started by our explicit background runner can load CEP too.
  // Its project belongs to that runner and must never register as the live host.
  if (typeof process !== 'undefined' && process.env && process.env.AE_TK_HEADLESS_CMD && process.env.AE_TK_HEADLESS_OUT) return;
  var cs = new CSInterface();
  var socket = null;
  var reconnectTimer = null;          // v0.2.3: the ONLY reconnect timer
  var handshakeTimer = null;         // ~8s open watchdog for the current socket
  var silenceTimer = null;           // 120s server-silence watchdog
  var silenceArmed = false;          // armed only by the first heartbeat
  var generation = 0;                // bumped on every connect() attempt
  var unloading = false;
  var lifecycle = typeof window !== 'undefined' && window.AeToolkitLifecycle || null;
  var aeIdentity = null;
  var identityInFlight = false;
  var lastEndpoint = null;
  var stopConfigWatch = null;
  var attempts = 0;
  var completed = 0;
  var queue = Promise.resolve();      // NEVER reset: ExtendScript stays serialised
  var OPEN_TIMEOUT_MS = 8000;
  var SILENCE_TIMEOUT_MS = 120000;
  var MAX_BACKOFF_MS = 10000;
  var MAX_SOCKET_BACKOFF_MS = 1500;
  var SLOW_RETRY_MS = 60000;         // 4001: another healthy AE owns the bridge
  var DEFAULT_COMMAND_TIMEOUT_MS = 30000;
  // v0.2.1: this file runs in the headless service extension (bg.html, StartOn
  // ApplicationActivate) so the bridge works without opening any panel. DOM
  // nodes are optional; status is broadcast to the UI panel via CSEvent.
  var STATUS_EVENT = 'com.aftereffectsmcp.bridge.status';
  var CMD_EVENT = 'com.aftereffectsmcp.bridge.cmd';
  var SETTINGS_EVENT = 'com.aftereffectsmcp.bridge.settings';
  var SELECTION_EVENT = 'com.aftereffectsmcp.bridge.selection';
  var UPDATE_EVENT = 'com.aftereffectsmcp.bridge.update';
  var UPDATE_CHECK_TIMEOUT_MS = 65000;
  var UPDATE_INSTALL_TIMEOUT_MS = 365000;
  var pendingUpdate = null;
  var SELECTION_MIN_INTERVAL_MS = 2200;
  var pendingCommands = 0;
  var hostProbeInFlight = false;
  var hostIdentity = null;
  var selectionInFlight = false;
  var lastSelectionAt = -Infinity;
  var state = { state: '', text: '正在启动', address: '-', version: '-', completed: 0, log: [] };
  var saveAsGranted = false, saveAsGeneration = 0, saveAsNonce = "";
  var lastSaveCopyReport = null;  // last "save + copy" preflight result (reported, never blocking)

  // CEP < 6.1 could not carry non-ASCII characters in CSEvent.data on Windows.
  // CEP 12 does, but we still emit pure-ASCII JSON (\\uXXXX) so Chinese log
  // lines and Chinese Windows user paths can never be mangled in transit.
  function asciiJson(obj) {
    return JSON.stringify(obj).replace(/[\u007f-\uffff]/g, function (c) {
      return '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4);
    });
  }
  function dispatch(type, payload) {
    try { var e = new CSEvent(type, 'APPLICATION'); e.data = asciiJson(payload); cs.dispatchEvent(e); } catch (_) {}
  }
  function el(id) { var n = document.getElementById(id); return n || { textContent: '', className: '', children: [], insertBefore: function () {}, removeChild: function () {} }; }
  function broadcast() { dispatch(STATUS_EVENT, state); }
  // The service owns the settings FILE: the panel has no Node access.
  function store() {
    if (typeof window !== 'undefined' && window.AeToolkitSettings) return window.AeToolkitSettings;
    try { return require('./settings-store.js'); } catch (_) { return null; }
  }
  function broadcastSettings(extra) {
    var s = store();
    var out;
    if (!s) {
      out = { available: false, allowDialogDismiss: false, saveCopyBeforeWork: false, path: null, error: 'settings-store.js 未加载' };
    } else {
      var r = s.readUiSettings();
      out = {
        available: true,
        allowDialogDismiss: r.settings.allowDialogDismiss === true,
        saveCopyBeforeWork: r.settings.saveCopyBeforeWork === true,
        allowSaveAs: saveAsGranted && r.settings.allowSaveAs === true,
        path: s.settingsPath(), error: r.error || null
      };
    }
    // Runtime preflight failure is REPORTED, never hidden, and never blocks a
    // write command. Also surfaced through ae_status via save-copy-status.json.
    out.saveCopyStatus = lastSaveCopyReport;
    out.saveCopyError = lastSaveCopyReport && !lastSaveCopyReport.ok ? lastSaveCopyReport.error : null;
    if (extra && extra.error) out.error = extra.error;
    dispatch(SETTINGS_EVENT, out);
  }
  var dot = el('status-dot');
  var statusText = el('status-text');
  var addressText = el('server-address');
  var versionText = el('ae-version');
  var countText = el('command-count');
  var logElement = el('activity-log');

  function log(message, isError) {
    var line = new Date().toLocaleTimeString() + '  ' + (isError ? '[ERR] ' : '') + message;
    state.log.unshift(line);
    if (state.log.length > 25) state.log.length = 25;
    broadcast();
    if (!document.getElementById('activity-log')) return;
    var item = document.createElement('li');
    item.textContent = line;
    if (isError) item.className = 'error';
    logElement.insertBefore(item, logElement.firstChild);
    while (logElement.children.length > 25) logElement.removeChild(logElement.lastChild);
  }

  function setStatus(s, text) {
    dot.className = s;
    statusText.textContent = text;
    state.state = s; state.text = text; state.address = addressText.textContent || state.address; state.version = versionText.textContent || state.version;
    broadcast();
  }

  function configPath() {
    var path = require('path');
    return process.env.MCP_AE_CONFIG_PATH || path.join(require('os').homedir(), '.after-effects-mcp', 'config.json');
  }

  function loadConfig() {
    var fs = require('fs');
    var raw = fs.readFileSync(configPath(), 'utf8');
    var config = JSON.parse(raw);
    if (!config.token || !config.port) throw new Error('桥接配置不完整（缺少 token 或 port）');
    return config;
  }

  function sameEndpoint(a, b) {
    return a && b && a.host === b.host && a.port === b.port && a.token === b.token;
  }

  function watchConfig() {
    try {
      var fs = require('fs');
      var file = configPath();
      // Watch the pathname so an atomic config replace or first creation is
      // discovered even if CEP has already backed off to a 10-second retry.
      function onChange() {
        if (unloading || (socket && socket.readyState === WebSocket.OPEN)) return;
        var config;
        try { config = loadConfig(); } catch (_) { return; }
        if (sameEndpoint(config, lastEndpoint)) return;
        attempts = 0;
        connect();
      }
      fs.watchFile(file, { persistent: false, interval: 500 }, onChange);
      stopConfigWatch = function () { fs.unwatchFile(file, onChange); };
    } catch (_) { /* Normal retries still reread the config on every attempt. */ }
  }

  function evalHost(payload) {
    return new Promise(function (resolve, reject) {
      var raw = JSON.stringify(payload).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
      cs.evalScript('$._aeMcp.dispatch(' + JSON.stringify(raw) + ')', function (result) {
        if (!result || result.indexOf('EvalScript error') === 0) { reject(new Error(result || 'After Effects 未返回结果')); return; }
        try { resolve(JSON.parse(result)); } catch (error) { reject(new Error('宿主返回结果无效: ' + result.slice(0, 200))); }
      });
    });
  }

  function hostResult(r, fallback) {
    if (!r || r.ok !== true) {
      var msg = r && r.error && r.error.message ? r.error.message : fallback;
      throw new Error(msg);
    }
    return r.result;
  }
  // Selection polling is opportunistic. Drop ticks while the host queue is busy.
  // Once started, an evalScript occupies the same queue until its callback fires.
  function refreshSelection(viewerId) {
    if (typeof viewerId !== 'string' || viewerId.length > 80 || !viewerId) return;
    if (unloading || pendingCommands || selectionInFlight) return;
    if (Date.now() - lastSelectionAt < SELECTION_MIN_INTERVAL_MS) return;
    selectionInFlight = true;
    queue = queue.then(function () {
      if (unloading || pendingCommands) return;
      lastSelectionAt = Date.now();
      return evalHost({ type: 'command', id: 'panel-selection-' + lastSelectionAt, operation: 'selection.get', args: {} })
        .then(function (response) {
          var selection = hostResult(response, '无法读取当前选择');
          if (!selection || !Array.isArray(selection.layers) || !Array.isArray(selection.properties)) {
            throw new Error('选择信息无效');
          }
          if (!unloading) dispatch(SELECTION_EVENT, { viewerId: viewerId, selection: selection });
        }).catch(function () {
          if (!unloading) dispatch(SELECTION_EVENT, { viewerId: viewerId, error: '暂时无法读取当前选择' });
        });
    }).then(function () { selectionInFlight = false; });
  }

  // v0.2.3: every frame goes to the socket that owns it. Never fall back to
  // the "current" socket, otherwise an old connection's ack/response could be
  // delivered on a newer connection.
  function sendOn(ws, message) {
    if (unloading || !ws || ws !== socket || ws.readyState !== WebSocket.OPEN) return false;
    try { ws.send(JSON.stringify(message)); return true; } catch (_) { return false; }
  }

  var expectedWireOps = ["project.info", "selection.get", "project.items", "project.save", "project.importFile", "comp.list", "comp.get", "comp.create", "comp.update", "layer.list", "layer.createText", "layer.createSolid", "layer.addItem", "layer.replaceSource", "layer.update", "layer.duplicate", "layer.delete", "property.get", "property.set", "property.keyframes", "property.expression", "render.queue", "render.add", "render.start", "frame.preview", "batch.execute", "script.execute", "effect.list", "effect.add", "effect.remove", "effect.setParam", "preset.find", "preset.apply", "marker.list", "marker.add", "item.update", "folder.create", "project.revert", "project.fingerprint", "layer.createShape", "layer.createOutline", "layer.extrude", "layer.createCamera", "motion.rig", "property.bake"];
  function sendHello(ws, app) {
    var caps = ['project', 'composition', 'layer', 'property', 'expression', 'renderQueue', 'batch', 'effect', 'preset', 'marker', 'ack', 'idempotency', 'heartbeat', 'projectContext', 'readOnlyBatch', 'selection.get', 'frame.preview', 'framePreviewComparison', 'native3DImport', 'temporalEase', 'layer.replaceSource'];
    var actual = app && app.supportedWireOps;
    if (Array.isArray(actual) && actual.length === expectedWireOps.length && expectedWireOps.every(function(op){return actual.indexOf(op)>=0;})) {
      caps.push('operationMatrix','userSaveAsGate','verifiedSaveBackup');
      caps = caps.concat(actual.map(function(op){return 'op:'+op;}));
    } else caps.push('operationMatrixPending');
    return sendOn(ws, {type:'hello',protocolVersion:1,app:app,extensionVersion:'0.2.11-rc.2',aeIdentity:aeIdentity||undefined,capabilities:caps});
  }
  function setHostVersion(app) {
    var version = app.name + (app.version === 'unknown' ? '' : ' ' + app.version);
    // bg.html has no DOM nodes. The panel receives the version in status events.
    versionText.textContent = version;
    state.version = version;
  }

  function probeHost(ws, gen, fallback) {
    if (hostProbeInFlight) return;
    hostProbeInFlight = true;
    try {
      cs.evalScript('$._aeMcp.describeHost()', function (raw) {
        hostProbeInFlight = false;
        if (unloading || gen !== generation || socket !== ws) return;
        var info;
        try { info = JSON.parse(raw); } catch (_) { return; }
        if (!info || typeof info.name !== 'string' || !info.name || typeof info.version !== 'string' || !info.version) return;
        if (info.version === 'unknown') info.version = fallback.version;
        hostIdentity = { name: info.name, version: info.version };
        if (info.buildName !== undefined) hostIdentity.buildName = info.buildName;
        if (info.buildNumber !== undefined) hostIdentity.buildNumber = info.buildNumber;
        if (info.installPath !== undefined) hostIdentity.installPath = info.installPath;
        // A second hello on this socket enriches its existing registration.
        // Startup and command processing never wait for ExtendScript to answer.
        if (sendHello(ws, info)) {
          setHostVersion(info);
          broadcast();
        }
      });
    } catch (_) { hostProbeInFlight = false; }
  }

  function finishUpdate(result) {
    clearTimeout(pendingUpdate.timer);
    pendingUpdate = null;
    dispatch(UPDATE_EVENT, result);
  }

  function requestUpdate(id, action) {
    if (typeof id !== 'string' || !id || (action !== 'check' && action !== 'install')) return;
    if (pendingUpdate) {
      if (pendingUpdate.id !== id) dispatch(UPDATE_EVENT, { id: id, ok: false, message: '已有更新操作正在进行，请稍后重试。' });
      return;
    }
    if (state.state !== 'connected' || !sendOn(socket, { type: 'update.request', id: id, action: action })) {
      dispatch(UPDATE_EVENT, { id: id, ok: false, message: '无法发送更新请求，请重新连接后再试。' });
      return;
    }
    var timeout = action === 'check' ? UPDATE_CHECK_TIMEOUT_MS : UPDATE_INSTALL_TIMEOUT_MS;
    pendingUpdate = { id: id, timer: setTimeout(function () {
      finishUpdate({ id: id, ok: false, message: '等待更新结果超时，请重新检查更新。' });
    }, timeout) };
  }

  // --- "agent 每次工作前先保存" preflight (human-in-the-loop, default OFF) --
  // RULES (product decision 2026-12-18):
  //   * ONLY the panel switch (second confirmation) can turn this ON. There is
  //     NO MCP op and NO env value that force-enables it; AE_TK_SAVE_COPY=0 is
  //     a one-way kill switch.
  //   * NEVER open/close/create/restart a project, NEVER switch the current
  //     project file, NEVER open the copy, NEVER clean old copies, NEVER alter
  //     auto-save, NEVER show/dismiss a modal save dialog.
  //   * project.save uses empty args and a request-level expectedProject guard.
  //     Passing args.path would perform Save As and change app.project.file.
  //   * The copy is made by CEP Node fs (not ExtendScript file permissions),
  //     in path.dirname(app.project.file), never overwriting an existing file.
  //   * Any failure FAILS OPEN to the original AI write command and is reported
  //     in the panel log, the SETTINGS_EVENT broadcast and save-copy-status.json
  //     (observable via ae_status.settings.saveCopyBeforeWork.lastPreflight).
  //
  // ROUND (CEP-side APPROXIMATION, NOT a strict "one copy per ae_do"): the
  // service only sees wire commands, not ae_do boundaries. Only WRITE-class
  // commands count as "动手". The first write command more than
  // SAVE_COPY_ROUND_MS (20s) after the previous attempt starts a NEW round and
  // saves + copies ONCE; consecutive write commands inside the 20s window are
  // merged into that round and NEVER produce another copy. A failing attempt
  // also advances the round clock so a broken save cannot be retried on every
  // single command (which would destroy the working rhythm).
  var SAVE_COPY_ROUND_MS = 20000;
  var lastSaveCopyAttemptAt = 0;
  // Derived from core/registry.json access="read". A batch is read-only when
  // each child is on this list; unknown operations are treated as writes.
  var SAVE_COPY_READ_OPS = [
    'project.info', 'project.items', 'comp.list', 'comp.get', 'layer.list',
    'property.get', 'render.queue', 'effect.list', 'preset.find',
    'marker.list', 'render.status', 'audio.waveform', 'project.fingerprint', 'selection.get', 'frame.preview'
  ];

  function isSaveCopyReadOperation(operation) {
    return SAVE_COPY_READ_OPS.indexOf(operation) !== -1;
  }
  function isWriteCommand(command) {
    if (!command || typeof command !== 'object') return false;
    if (command.type !== 'command') return false;
    var op = command.operation;
    if (typeof op !== 'string' || !op) return false;
    if (op !== 'batch.execute') return !isSaveCopyReadOperation(op);
    var commands = command.args && command.args.commands;
    if (!Array.isArray(commands) || !commands.length) return true;
    for (var i = 0; i < commands.length; i++) {
      if (!commands[i] || !isSaveCopyReadOperation(commands[i].operation)) return true;
    }
    return false;
  }
  // Pure gate: '0' force-disables; NOTHING force-enables (only a human can).
  function saveCopyEnabled(uiSetting, envValue) {
    if (envValue === '0') return false;
    return uiSetting === true;
  }
  // Pure round/throttle decision. lastAt<=0 means no previous attempt.
  function shouldStartNewRound(now, lastAt, thresholdMs) {
    if (!(lastAt > 0)) return true;
    return (now - lastAt) > thresholdMs;
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function timestampFor(d) {
    return String(d.getFullYear()) + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' +
      pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds());
  }
  // Pure: same directory, timestamped, seq>0 appends -2/-3/... so an existing
  // name is NEVER overwritten. "aep" extension is preserved when present.
  function copyNameFor(projectFile, stamp, seq) {
    var p = require('path');
    var dir = p.dirname(projectFile);
    var base = p.basename(projectFile);
    var ext = p.extname(base);
    var stem = ext ? base.slice(0, -ext.length) : base;
    return p.join(dir, stem + '.' + stamp + (seq > 0 ? '-' + (seq + 1) : '') + (ext || '.aep'));
  }
  // Pure drift / dirty / disk self-proof. `dirty` is NOT an official Adobe
  // property, so it can NEVER be the sole proof that a save happened: we also
  // require the file to exist on disk with a non-zero size and a fresh mtime.
  function saveProof(before, after, statBefore, statAfter) {
    if (!before || !after) return { ok: false, reason: '工程信息缺失，拒绝复制' };
    if (typeof before.file !== 'string' || !before.file) return { ok: false, reason: '未命名工程，拒绝复制' };
    if (after.file !== before.file) return { ok: false, reason: '工程文件发生漂移，拒绝复制' };
    if (after.dirty === true) return { ok: false, reason: '保存后 dirty 未清，可疑，拒绝复制' };
    if (!statAfter || !statAfter.isFile || !(statAfter.size > 0)) return { ok: false, reason: '磁盘自证失败：工程文件不存在或为空，拒绝复制' };
    if (statBefore && typeof statBefore.mtimeMs === 'number' && typeof statAfter.mtimeMs === 'number'
        && statAfter.mtimeMs < statBefore.mtimeMs) {
      return { ok: false, reason: '磁盘自证失败：修改时间早于保存前，拒绝复制' };
    }
    return { ok: true, reason: null };
  }
  // Export PURE helpers only, so offline tests can drive exact decisions
  // without a running After Effects. No state-changing function is exposed.
  var AeToolkitSaveCopy = {
    isWriteCommand: isWriteCommand, saveCopyEnabled: saveCopyEnabled,
    shouldStartNewRound: shouldStartNewRound, copyNameFor: copyNameFor,
    saveProof: saveProof, timestampFor: timestampFor
  };
  if (typeof window !== 'undefined') window.AeToolkitSaveCopy = AeToolkitSaveCopy;

  function saveCopyStatusFile() {
    if (process.env && process.env.AE_TK_SAVE_COPY_STATUS_PATH) return process.env.AE_TK_SAVE_COPY_STATUS_PATH;
    try { return require('path').join(require('os').homedir(), '.after-effects-mcp', 'save-copy-status.json'); }
    catch (e) { return null; }
  }
  function writeSaveCopyStatus(report) {
    lastSaveCopyReport = report;
    try {
      var f = saveCopyStatusFile();
      if (f) require('fs').writeFileSync(f, JSON.stringify(report), 'utf8');
    } catch (e) { /* report-only: NEVER block the AI command on a status file */ }
    broadcastSettings();
  }
  function saveCopyReport(ok, error, reason, projectFile, copyFile) {
    return {
      ok: ok === true, error: error || null, at: new Date().toISOString(),
      projectFile: projectFile || null, copyFile: copyFile || null, reason: reason || null
    };
  }
  function finishSaveCopy(report) {
    if (report.ok) log('工作前保存：已保存并另存副本 ' + report.copyFile);
    else if (report.error) log('工作前保存失败（不阻断 AI 写操作）：' + report.error, true);
    else log('工作前保存：' + report.reason);
    writeSaveCopyStatus(report);
  }
  function normalizedStat(fs, file) {
    try {
      var st = fs.statSync(file);
      if (!st) return null;
      return { size: st.size, mtimeMs: st.mtimeMs,
        isFile: typeof st.isFile === 'function' ? st.isFile() : st.isFile !== false };
    } catch (e) { return null; }
  }
  function fileHash(fs, file) {
    return new Promise(function (resolve, reject) {
      var hash = require('crypto').createHash('sha256');
      var stream = fs.createReadStream(file);
      stream.on('data', function (data) { hash.update(data); });
      stream.on('error', reject);
      stream.on('end', function () { resolve(hash.digest('hex')); });
    });
  }
  function verifyCopy(fs, src, target, before) {
    return Promise.all([fileHash(fs, src), fileHash(fs, target)]).then(function (hashes) {
      var after = normalizedStat(fs, src), copied = normalizedStat(fs, target);
      if (!before || !after || !copied || !before.isFile || !after.isFile || !copied.isFile ||
          before.size <= 0 || before.size !== copied.size || before.size !== after.size ||
          before.mtimeMs !== after.mtimeMs || hashes[0] !== hashes[1])
        throw new Error('Recovery copy verification failed; no save performed');
      return hashes[0];
    });
  }
  function copyOne(fs, src, target, excl) {
    var tmp = target + '.tmp-' + process.pid + '-' + Date.now();
    try {
      fs.copyFileSync(src, tmp, excl);          // temp file first, O_EXCL
      if (typeof fs.linkSync === 'function') {
        fs.linkSync(tmp, target);               // EEXIST => never overwrite
        try { fs.unlinkSync(tmp); } catch (_) {}
      } else {
        if (fs.existsSync && fs.existsSync(target)) { var e = new Error('EEXIST'); e.code = 'EEXIST'; throw e; }
        fs.renameSync(tmp, target);
      }
      return target;
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch (_) {}
      throw e;
    }
  }
  // No old copy is ever deleted; a name collision just advances the sequence.
  function copyWithoutOverwrite(fs, src, makeName) {
    var excl = (fs.constants && fs.constants.COPYFILE_EXCL) || 0;
    var last = null;
    for (var seq = 0; seq < 100; seq++) {
      try { return copyOne(fs, src, makeName(seq), excl); }
      catch (e) {
        if (e && (e.code === 'EEXIST' || e.code === 'EPERM')) { last = e; continue; }
        throw e;
      }
    }
    throw last || new Error('副本名冲突，未覆盖任何文件');
  }
  function evalPreflight(operation, suffix, expectedProject) {
    return evalHost({ type: 'command', id: 'save-copy-' + suffix + '-' + Date.now(),
      operation: operation, args: {}, expectedProject: expectedProject });
  }
  function runSaveCopyPreflight(now, expectedProject, isCurrent) {
    lastSaveCopyAttemptAt = now;   // a failing round also advances the clock
    var fs = null;
    try { fs = require('fs'); } catch (_) {}
    if (!fs || typeof fs.copyFileSync !== 'function') {
      finishSaveCopy(saveCopyReport(false, 'NODE_FS_UNAVAILABLE', 'CEP Node fs 不可用，跳过保存与副本'));
      return Promise.resolve();
    }
    var before = null, after = null, statBefore = null, statAfter = null, projectFile = null;
    var skipped = false, target = null;
    return evalPreflight('project.info', 'info-before', expectedProject).then(function (r) {
      if (!isCurrent()) return null;
      before = hostResult(r, '无法读取工程信息');
      if (!before || typeof before !== 'object') throw new Error('工程信息无效');
      projectFile = (typeof before.file === 'string' && before.file) ? before.file : null;
      // file === null => UNSAVED project. Skip EVERYTHING: host.jsx would fail
      // with PATH_REQUIRED and AE could raise a modal Save As dialog.
      if (!projectFile) {
        skipped = true;
        finishSaveCopy(saveCopyReport(false, null, '未命名工程（file=null），跳过保存与副本，绝不弹框'));
        return null;
      }
      if (r.projectContext && r.projectContext.path !== projectFile) {
        throw new Error('工程上下文与工程文件不一致，跳过保存与副本');
      }
      var guardedProject = r.projectContext || expectedProject || { path: projectFile };
      statBefore = normalizedStat(fs, projectFile);
      // Recovery copy of the existing disk AEP BEFORE first save.
      if (!statBefore || !isCurrent()) throw new Error('Cannot verify existing project file for backup');
      return fileHash(fs, projectFile).then(function (beforeHash) {
        if (!isCurrent()) return null;
        var stamp = AeToolkitSaveCopy.timestampFor(new Date());
        target = copyWithoutOverwrite(fs, projectFile, function (seq) {
          return AeToolkitSaveCopy.copyNameFor(projectFile, stamp, seq);
        });
        return verifyCopy(fs, projectFile, target, statBefore).then(function (hash) {
          if (hash !== beforeHash) throw new Error('Saved source changed during recovery copy');
          if (!isCurrent()) return null;
          // Same dispatch checks guarded project and source evidence after hashing.
          return evalPreflight('project.save', 'save', guardedProject).then(function (rSave) {
            if (!isCurrent()) return null;
            hostResult(rSave, 'Project save failed');
            return evalPreflight('project.info', 'info-after', guardedProject);
          });
        });
      });
    }).then(function (rAfter) {
      if (skipped || !isCurrent()) return null;
      after = hostResult(rAfter, '保存后无法读取工程信息');
      statAfter = normalizedStat(fs, projectFile);
      if (!isCurrent()) return null;
      var proof = AeToolkitSaveCopy.saveProof(before, after, statBefore, statAfter);
      if (!proof.ok) { finishSaveCopy(saveCopyReport(false, proof.reason, proof.reason, projectFile, target)); return null; }
      finishSaveCopy(saveCopyReport(true, null, '已保存并另存一份到原工程目录', projectFile, target));
      return null;
    }).catch(function (err) {
      if (skipped || !isCurrent()) return null;
      var msg = err && err.message ? err.message : String(err);
      // FAIL OPEN: never rethrow, never block the AI write command.
      finishSaveCopy(saveCopyReport(false, msg, msg, projectFile, target));
      return null;
    });
  }
  function maybeSaveCopyBeforeWork(command, now, isCurrent) {
    if (command.operation === 'project.save' || !AeToolkitSaveCopy.isWriteCommand(command)) return Promise.resolve();
    var s = store();
    if (!s) return Promise.resolve();
    var r;
    try { r = s.readUiSettings(); } catch (e) { r = { settings: {}, error: String(e) }; }
    var envValue = (process.env && process.env.AE_TK_SAVE_COPY) || null;
    if (!AeToolkitSaveCopy.saveCopyEnabled(r.settings.saveCopyBeforeWork === true, envValue)) return Promise.resolve();
    if (!AeToolkitSaveCopy.shouldStartNewRound(now, lastSaveCopyAttemptAt, SAVE_COPY_ROUND_MS)) return Promise.resolve();
    if (!isCurrent()) return Promise.resolve();
    return runSaveCopyPreflight(now, command.expectedProject, isCurrent);
  }

  function processCommand(command, ws, isCurrent) {
    if (ws !== socket || ws.readyState !== WebSocket.OPEN) return;
    // Ignore any caller-supplied gate. The user-owned settings are checked at
    // dispatch, including every batch member, before optional writes start.
    var settingStore = store(), allowSaveAs = false;
    if (settingStore) { var currentSettings = settingStore.readUiSettings(); allowSaveAs = saveAsGranted && command._queuedSaveAsGeneration === saveAsGeneration && !currentSettings.error && currentSettings.settings.allowSaveAs === true; }
    var queuedSaveAsGeneration = command._queuedSaveAsGeneration;
    delete command.userSaveAsAllowed; delete command.collaborationMode; delete command._queuedSaveAsGeneration;
    if (command.operation === 'script.execute') command.collaborationMode = true;
    var gateOps = command.operation === 'batch.execute' ? (command.args && command.args.commands || []) : [command];
    if (gateOps.some(function (op) { return op && op.operation === 'project.save' && op.args && op.args.path; })) {
      command.userSaveAsAllowed = allowSaveAs;
    }
    var proofCheck=Promise.resolve();
    if(command.operation === 'project.save') {
      var p=command.args && command.args._verifiedSave;
      if(p) {
        var proofFs=require('fs'), current=normalizedStat(proofFs,p.source);
        proofCheck=verifyCopy(proofFs,p.source,p.path,current).then(function(hash) {
          if(hash!==p.sha256 || !current || current.mtimeMs!==p.sourceMtimeMs ||
             !command.expectedProject || command.expectedProject.path!==p.source)
            throw new Error('Save backup no longer matches guarded project');
        });
      } else if (!(command.args && command.args.path && allowSaveAs && command.expectedProject && command.expectedProject.path===null)) {
        proofCheck=Promise.reject(new Error('Missing verified save backup'));
      }
    }
    return proofCheck.then(function(){
      if (!isCurrent()) return {type:'response',id:command.id,ok:false,error:{code:'SESSION_CANCELLED',message:'Command expired before host dispatch.',details:{executed:false}}};
      if (command.operation === 'project.save' && command.args && command.args.path) {
        var nowStore=store(), nowSettings=nowStore && nowStore.readUiSettings();
        if (!saveAsGranted || queuedSaveAsGeneration !== saveAsGeneration || command.args._saveAsGrant !== saveAsNonce || !nowSettings || nowSettings.error || nowSettings.settings.allowSaveAs !== true || nowSettings.settings.allowSaveAsNonce !== saveAsNonce)
          return {type:'response',id:command.id,ok:false,error:{code:'SAVE_AS_DENIED',message:'Save As permission changed before dispatch.',details:{executed:false}}};
      }
      return evalHost(command);
    }, function(error){return { type:'response',id:command.id,ok:false,error:{code:'SAVE_BACKUP_REQUIRED',message:String(error && error.message || error),details:{executed:false}} };}).then(function (response) {
      completed += 1;
      countText.textContent = completed + ' 项已完成'; state.completed = completed;
      log(command.operation + (response.ok ? ' 已完成' : ' 失败'), !response.ok);
      sendOn(ws, response);
    }).catch(function (error) {
      log(command.operation + ': ' + error.message, true);
      sendOn(ws, { type: 'response', id: command.id, ok: false, error: { code: 'CEP_EVAL_ERROR', message: error.message } });
    });
  }

  // Queued commands carry the socket and generation that received them. The
  // chain is never reset on disconnect, so a running evalScript cannot be
  // bypassed or replayed concurrently; stale entries simply drop out.
  function enqueueCommand(command, ws, gen, receivedAt) {
    if (pendingCommands >= 16) {
      sendOn(ws, { type: 'response', id: command.id, ok: false,
        error: { code: 'AE_QUEUE_FULL', message: 'AE queue is full; wait for pending commands.', details: { executed: false } } });
      return;
    }
    command._queuedSaveAsGeneration = saveAsGranted ? saveAsGeneration : -1;
    pendingCommands += 1;
    function run() { return runQueuedCommand(command, ws, gen, receivedAt); }
    function finish() { pendingCommands -= 1; }
    queue = queue.then(run, run).then(finish, finish);
  }
  function runQueuedCommand(command, ws, gen, receivedAt) {
    var limit = (typeof command.timeoutMs === 'number' && isFinite(command.timeoutMs) && command.timeoutMs > 0)
      ? command.timeoutMs : DEFAULT_COMMAND_TIMEOUT_MS;
    function isCurrent() {
      if (unloading || gen !== generation || ws !== socket || ws.readyState !== WebSocket.OPEN) return false;
      var now = Date.now();
      return now - receivedAt < limit && !(typeof command.deadlineAt === 'number' && now >= command.deadlineAt);
    }
    if (!isCurrent()) return;
    var guardedOps = command.operation === 'batch.execute' ? (command.args && command.args.commands || []) : [command];
    if (command.operation === 'batch.execute' && guardedOps.some(function(op){return op && op.operation==='project.save';})) {
      sendOn(ws,{type:'response',id:command.id,ok:false,error:{code:'MULTIPLE_SAVE_DENIED',message:'Save must be a standalone operation.',details:{executed:false}}});return;
    }
    if (guardedOps.some(function(op) { return op && op.operation === 'project.save' && op.args && op.args.path; }) &&
        (!saveAsGranted || command._queuedSaveAsGeneration !== saveAsGeneration || !command.args || command.args._saveAsGrant !== saveAsNonce)) {
      sendOn(ws,{type:'response',id:command.id,ok:false,error:{code:'SAVE_AS_DENIED',message:'Save As permission is off or changed while queued.',details:{executed:false}}});return;
    }
    if (guardedOps.some(function(op) { return op && op.operation === 'script.execute'; })) {
      sendOn(ws,{type:'response',id:command.id,ok:false,error:{code:'RAW_COLLABORATION_DENIED',message:'Raw scripting cannot enforce collaboration save safeguards.',details:{executed:false}}});return;
    }
    // v0.2: acknowledge pickup BEFORE touching ExtendScript (including the
    // optional save-copy preflight). Lets the connector tell "not picked up"
    // from "still running" on timeout. Peers that ignore `ack` stay wire v1.
    sendOn(ws, { type: 'ack', id: command.id, phase: 'PICKED_UP', at: new Date().toISOString() });
    // preflight runs INSIDE the same queue chain (never a second, parallel
    // evalScript), right before the command entry. Any failure fails open.
    var preflight;
    try { preflight = maybeSaveCopyBeforeWork(command, Date.now(), isCurrent); }
    catch (e) { preflight = Promise.resolve(); }  // absolute fail-open
    function processIfCurrent() {
      if (isCurrent()) return processCommand(command, ws, isCurrent);
    }
    return preflight.then(processIfCurrent, processIfCurrent);
  }

  function backoff(maximum) { return Math.min(maximum, 1000 * Math.pow(1.5, attempts)); }
  function scheduleReconnect(delay) {
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(function () {
      reconnectTimer = null;
      if (!unloading) connect();
    }, delay);
  }
  function revokeSaveAs() {
    if (!saveAsGranted) return;
    saveAsGranted=false; saveAsNonce=''; saveAsGeneration++;
    try { var s=store(); if(s)s.writeUiSettings({allowSaveAs:false,allowSaveAsNonce:''}); }catch(_){}
    broadcastSettings();
  }
  function retireSocket(ws) {
    if (!ws) return;
    if (socket === ws) {
      revokeSaveAs();
      socket = null;
      if (pendingUpdate) finishUpdate({ id: pendingUpdate.id, ok: false, message: 'MCP 服务已断开，重新连接后请检查更新状态。' });
    }
    ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
    try { ws.close(); } catch (_) {}
  }
  function failConnection(ws, gen, text, fixedDelay) {
    if (unloading || gen !== generation || socket !== ws) return;
    setStatus('error', text);
    retireSocket(ws);
    if (!fixedDelay && lifecycle && aeIdentity) lifecycle.requestStart(aeIdentity);
    clearTimeout(handshakeTimer); handshakeTimer = null;
    clearTimeout(silenceTimer); silenceTimer = null;
    silenceArmed = false;
    var delay;
    if (fixedDelay) { attempts = 0; delay = fixedDelay; }
    else { delay = backoff(MAX_SOCKET_BACKOFF_MS); attempts += 1; }
    scheduleReconnect(delay);
  }
  // Old services send no heartbeat: the watchdog stays unarmed, so they keep
  // working. Once armed, any valid server frame resets the 120s deadline.
  function touchActivity(ws, gen) {
    if (!silenceArmed) return;
    clearTimeout(silenceTimer);
    silenceTimer = setTimeout(function () {
      if (unloading || gen !== generation || socket !== ws || !silenceArmed) return;
      log('服务静默超过 120 秒，正在重连', true);
      failConnection(ws, gen, '服务无响应 — 正在重连');
    }, SILENCE_TIMEOUT_MS);
  }

  function connect() {
    clearTimeout(reconnectTimer); reconnectTimer = null;
    clearTimeout(handshakeTimer); handshakeTimer = null;
    clearTimeout(silenceTimer); silenceTimer = null;
    silenceArmed = false;
    generation += 1;                 // invalidate every earlier socket first
    var gen = generation;
    if (socket) retireSocket(socket); // detach handlers, no old event reaches us
    if (unloading) return;
    if (lifecycle && lifecycle.configured() && !aeIdentity) {
      if (!identityInFlight) {
        identityInFlight = true;
        lifecycle.identify(function(identity) {
          identityInFlight = false;
          if (unloading) return;
          aeIdentity = identity;
          if (identity) connect();
          else {
            setStatus('error', 'Cannot verify the AfterFX.exe process identity');
            scheduleReconnect(5000);
          }
        });
      }
      return;
    }
    var config;
    try { config = loadConfig(); }  // re-read the shared config on every attempt
    catch (error) {
      lastEndpoint = null;
      addressText.textContent = '未找到配置文件';
      setStatus('error', '正在等待 MCP 服务');
      if (attempts % 5 === 0) log(error.message, true);
      var wait = backoff(MAX_BACKOFF_MS);
      attempts += 1;
      scheduleReconnect(wait);
      return;
    }
    lastEndpoint = config;
    var host = config.host === '::1' ? '[::1]' : config.host;
    var url = 'ws://' + host + ':' + config.port + '/bridge?token=' + encodeURIComponent(config.token);
    addressText.textContent = config.host + ':' + config.port;
    setStatus('', '正在连接…');
    var ws;
    try { ws = new WebSocket(url); }
    catch (error) {
      if (lifecycle && aeIdentity) lifecycle.requestStart(aeIdentity);
      var w = backoff(MAX_SOCKET_BACKOFF_MS); attempts += 1;
      setStatus('error', '连接错误');
      scheduleReconnect(w);
      return;
    }
    socket = ws;
    handshakeTimer = setTimeout(function () {
      if (unloading || gen !== generation || socket !== ws || ws.readyState === WebSocket.OPEN) return;
      log('连接握手超时（8 秒未打开），正在重连', true);
      failConnection(ws, gen, '握手超时 — 正在重试');
    }, OPEN_TIMEOUT_MS);
    ws.onopen = function () {
      if (unloading || gen !== generation || socket !== ws) return;
      clearTimeout(handshakeTimer); handshakeTimer = null;
      attempts = 0;
      var env = {};
      try { env = cs.getHostEnvironment() || {}; } catch (_) {}
      // CEP HostEnvironment.appVersion describes the host application.
      var app = hostIdentity || {
        name: typeof env.appName === 'string' && env.appName || 'After Effects',
        version: typeof env.appVersion === 'string' && /^\d+\.\d+/.test(env.appVersion) ? env.appVersion : 'unknown'
      };
      setHostVersion(app);
      if (!sendHello(ws, app)) {
        failConnection(ws, gen, '连接握手失败 — 正在重试');
        return;
      }
      setStatus('connected', '已连接');
      log('已连接到 MCP 服务');
      broadcastSettings();
      probeHost(ws, gen, app);
    };
    ws.onmessage = function (event) {
      if (unloading || gen !== generation || socket !== ws) return;
      var message;
      try { message = JSON.parse(event.data); } catch (_) { log('已忽略格式错误的服务端消息', true); return; }
      if (!message || typeof message !== 'object') return;
      if (message.type === 'heartbeat') {
        if (!silenceArmed) silenceArmed = true;
        touchActivity(ws, gen);
        if (typeof message.nonce === 'string') sendOn(ws, { type: 'heartbeat_ack', nonce: message.nonce });
        return;
      }
      touchActivity(ws, gen);
      if (message.type === 'update.result') {
        if (pendingUpdate && message.id === pendingUpdate.id && typeof message.ok === 'boolean') finishUpdate(message);
        return;
      }
      if (message.type !== 'command' || !message.id || !message.operation) return;
      enqueueCommand(message, ws, gen, Date.now());
    };
    ws.onerror = function () { failConnection(ws, gen, '连接错误'); };
    ws.onclose = function (event) {
      if (unloading || gen !== generation || socket !== ws) return;
      if (event && event.code === 4001) {
        log('另一个健康的 After Effects 会话已占用桥接，稍后再试', true);
        failConnection(ws, gen, '其它 AE 会话占用中 — 稍后重试', SLOW_RETRY_MS);
      } else {
        failConnection(ws, gen, '已断开 — 正在重试');
      }
    };
  }

  var btn = document.getElementById('reconnect-button');
  if (btn) btn.addEventListener('click', function () { attempts = 0; connect(); });
  try { cs.addEventListener(CMD_EVENT, function (event) {
    var d = event && event.data;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch (_) { d = { cmd: d }; } }
    if (!d) { broadcast(); return; }
    if (d.cmd === 'reconnect') { attempts = 0; connect(); }
    else if (d.cmd === 'getSettings') { broadcastSettings(); broadcast(); }
    else if (d.cmd === 'setDialogDismiss') {
      var s = store();
      if (!s) { log('设置存储不可用，无法修改开关', true); broadcastSettings({ error: 'NODE_DISABLED' }); return; }
      var on = d.enabled === true;
      var r = s.writeUiSettings({ allowDialogDismiss: on });
      if (r.ok) log('安全设置：自动关闭启动弹窗已' + (on ? '开启' : '关闭') + (r.atomic ? '' : '（非原子写入，已校验 JSON）'));
      else log('安全设置保存失败：' + r.error, true);
      broadcastSettings(r.ok ? null : { error: r.error });
      broadcast();
    }
    else if (d.cmd === 'setSaveCopyBeforeWork') {
      var s2 = store();
      if (!s2) { log('设置存储不可用，无法修改「agent 每次工作前先保存」', true); broadcastSettings({ error: 'NODE_DISABLED' }); return; }
      var on2 = d.enabled === true;
      var r2 = s2.writeUiSettings({ saveCopyBeforeWork: on2 });
      if (r2.ok) log('安全设置：「agent 每次工作前先保存」已' + (on2 ? '开启' : '关闭') + (r2.atomic ? '' : '（非原子写入，已校验 JSON）'));
      else log('安全设置保存失败：' + r2.error, true);
      broadcastSettings(r2.ok ? null : { error: r2.error });
      broadcast();
    }
    else if (d.cmd === 'setAllowSaveAs') {
      var saveAsStore = store();
      if (!saveAsStore) { broadcastSettings({ error: 'NODE_DISABLED' }); return; }
      saveAsGeneration++;
      try { saveAsNonce = d.enabled === true ? require("crypto").randomBytes(32).toString("hex") : ""; } catch (_) { saveAsNonce=""; }
      var saveAsResult = saveAsStore.writeUiSettings({ allowSaveAs: d.enabled === true && !!saveAsNonce, allowSaveAsNonce: saveAsNonce });
      saveAsGranted = saveAsResult.ok && d.enabled === true && !!saveAsNonce;
      broadcastSettings(saveAsResult.ok ? null : { error: saveAsResult.error });
    }
    else if (d.cmd === 'getSelection') { refreshSelection(d.viewerId); }
    else if (d.cmd === 'update') { requestUpdate(d.id, d.action); }
    else { broadcast(); }
  }); } catch (_) { /* status UI is optional; never block the bridge */ }

  // Save As is never inherited across service/AE restarts. A stale persisted
  // true is reset, while the in-memory gate remains false even if IO fails.
  try {
    var initialStore = store();
    if (initialStore && initialStore.readUiSettings().settings.allowSaveAs === true)
      initialStore.writeUiSettings({ allowSaveAs: false, allowSaveAsNonce: "" });
  } catch (_) {}

  // Adobe CEP Cookbook: requestOpenExtension() has NO callback and events sent
  // before the target extension is loaded are LOST. So the service broadcasts
  // its settings proactively on start, and the panel re-asks after a delay.
  broadcast();
  broadcastSettings();
  setTimeout(function () { broadcastSettings(); }, 400);
  setTimeout(function () { broadcast(); broadcastSettings(); }, 1600);

  window.addEventListener('beforeunload', function () {
    unloading = true;
    if (stopConfigWatch) stopConfigWatch();
    clearTimeout(reconnectTimer); reconnectTimer = null;
    clearTimeout(handshakeTimer); handshakeTimer = null;
    clearTimeout(silenceTimer); silenceTimer = null;
    if (pendingUpdate) clearTimeout(pendingUpdate.timer);
    var ws = socket; socket = null;
    if (ws) {
      ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
      try { ws.close(1000, 'Panel closed'); } catch (_) {}
    }
  });
  watchConfig();
  connect();
})();

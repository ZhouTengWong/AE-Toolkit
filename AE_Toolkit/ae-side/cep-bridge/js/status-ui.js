(function () {
  'use strict';
  // UI-only panel (v0.2.2). The WebSocket bridge and the settings FILE live in
  // the headless service extension (bg.html). This panel has NO Node access, so
  // it renders broadcast status and sends commands via CSEvent only.
  // All user-visible strings are Simplified Chinese.
  var cs = new CSInterface();
  var STATUS_EVENT = 'com.aftereffectsmcp.bridge.status';
  var CMD_EVENT = 'com.aftereffectsmcp.bridge.cmd';
  var SETTINGS_EVENT = 'com.aftereffectsmcp.bridge.settings';
  var SELECTION_EVENT = 'com.aftereffectsmcp.bridge.selection';
  var UPDATE_EVENT = 'com.aftereffectsmcp.bridge.update';
  var SELECTION_POLL_MS = 2500;
  var SELECTION_STALE_MS = 10000;
  function $(id) { return document.getElementById(id); }
  var sendFailed = false;
  function send(cmd, extra) {
    // Never let a broken CEP event channel abort the rest of this IIFE: the
    // watchdogs below must be registered even if dispatchEvent throws.
    try {
      var payload = { cmd: cmd };
      if (extra) { for (var k in extra) { if (Object.prototype.hasOwnProperty.call(extra, k)) payload[k] = extra[k]; } }
      var e = new CSEvent(CMD_EVENT, 'APPLICATION');
      e.data = JSON.stringify(payload);
      cs.dispatchEvent(e);
      return true;
    } catch (_) { sendFailed = true; return false; }
  }
  function parse(data) {
    if (typeof data !== 'string') return data;
    try { return JSON.parse(data); } catch (_) { return null; }
  }

  var seen = false;
  var settingsReady = false;
  var toggle = $('dialog-dismiss-toggle');
  var stateLine = $('dialog-dismiss-state');
  var sourceLine = $('dialog-dismiss-source');
  var confirmRow = $('dialog-dismiss-confirm');
  // "agent 每次工作前先保存". Default OFF; one click applies immediately.
  var saveAsToggle = document.getElementById("save-as-toggle");
  var saveCopyToggle = $('save-copy-toggle');
  var saveCopyState = $('save-copy-state');
  var saveCopySource = $('save-copy-source');
  var selectionState = $('selection-state');
  var selectionDetails = $('selection-details');
  var selectionViewerPrefix = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  var selectionVisibilityCount = 0;
  var selectionViewerId = null;
  var lastSelectionReplyAt = 0;
  var updateCheckButton = $('update-check-button');
  var updateInstallButton = $('update-install-button');
  var updateState = $('update-state');
  var updateSequence = 0;
  var updateConnected = false;
  var updateVersion = null;
  var pendingUpdate = null;

  // 2026-12-21: 开关名已说明一切，常态不显示任何冗长解释。
  // 只有失败 / 桥接未运行才给一句极短提示；新开关单击即生效，无二次确认。
  function hideHint(el) {
    el.hidden = true;
    el.textContent = '';
    el.className = 'hint';
  }
  function showHint(el, text, warning) {
    el.hidden = false;
    el.textContent = text;
    el.className = warning ? 'hint warning' : 'hint';
  }

  function renderUpdateButtons() {
    updateCheckButton.disabled = !updateConnected || pendingUpdate !== null;
    updateInstallButton.hidden = !updateVersion;
    updateInstallButton.disabled = updateCheckButton.disabled;
    if (updateVersion) setText(updateInstallButton, '更新到 v' + updateVersion);
  }

  function finishUpdate(result) {
    if (!pendingUpdate || result.id !== pendingUpdate.id || typeof result.ok !== 'boolean') return;
    clearTimeout(pendingUpdate.timer);
    var action = pendingUpdate.action;
    pendingUpdate = null;
    if (result.ok && updateConnected && action === 'check' && result.available === true && typeof result.version === 'string') {
      updateVersion = result.version.replace(/^v/i, '');
    }
    var message = result.message || (result.ok ? '更新操作已完成。' : '更新操作失败，请重试。');
    showHint(updateState, message, !result.ok);
    renderUpdateButtons();
  }

  function requestUpdate(action) {
    if (!updateConnected || pendingUpdate || (action === 'install' && !updateVersion)) return;
    var id = selectionViewerPrefix + '-update-' + (++updateSequence);
    updateVersion = null;
    // The service's watchdog responds first. This timer covers a lost CEP event.
    var timeout = action === 'check' ? 67000 : 367000;
    pendingUpdate = { id: id, action: action, timer: setTimeout(function () {
      finishUpdate({ id: id, ok: false, message: '等待更新结果超时，请重新检查更新。' });
    }, timeout) };
    showHint(updateState, action === 'check' ? '正在检查更新…' : '正在安装更新…');
    renderUpdateButtons();
    if (!send('update', { id: id, action: action })) {
      finishUpdate({ id: id, ok: false, message: '无法发送更新请求，请重新连接后再试。' });
    }
  }

  function renderSettings(s) {
    if (!s) return;
    settingsReady = true;
    hideHint(stateLine);
    hideHint(sourceLine);
    if (saveAsToggle) { saveAsToggle.disabled = s.available === false; saveAsToggle.checked = s.available !== false && s.allowSaveAs === true; }
    hideHint(saveCopyState);
    hideHint(saveCopySource);
    if (s.available === false) {
      toggle.disabled = true;
      toggle.checked = false;
      if (saveAsToggle) { saveAsToggle.disabled = true; saveAsToggle.checked = false; }
      saveCopyToggle.disabled = true;
      saveCopyToggle.checked = false;
      showHint(stateLine, '开关不可用（桥接服务未运行）');
      showHint(saveCopyState, '开关不可用（桥接服务未运行）');
      return;
    }
    toggle.disabled = false;
    toggle.checked = s.allowDialogDismiss === true;
    saveCopyToggle.disabled = false;
    saveCopyToggle.checked = s.saveCopyBeforeWork === true;
    if (s.error) showHint(stateLine, '保存失败：' + s.error, true);
    // A failed save/copy NEVER blocks the AI write; it MUST be reported here.
    if (s.saveCopyError) showHint(saveCopyState, '保存/另存失败：' + s.saveCopyError + '（未阻断）', true);
  }

  function setText(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }
  function showSelectionState(message, warning, showDetails) {
    selectionDetails.hidden = !showDetails;
    selectionState.hidden = !message;
    selectionState.className = warning ? 'hint warning' : 'hint';
    setText(selectionState, message);
  }
  function renderSelection(s) {
    if (!s.comp) {
      showSelectionState('未打开合成', false, false);
      return;
    }
    var layers = s.layers.map(function (layer) { return layer.index + ' · ' + (layer.name || '未命名图层'); });
    var properties = [];
    var keys = [];
    s.properties.forEach(function (property) {
      var name = property.name || property.matchName || '未命名属性';
      var label = property.layerIndex + ' · ' + name;
      properties.push(label);
      if (property.selectedKeys.length) {
        keys.push(label + ' · ' + property.selectedKeys.map(function (key) {
          return '#' + key.index + '（' + Number(key.time.toFixed(3)) + ' 秒）';
        }).join('、'));
      }
    });
    setText($('selection-comp'), s.comp.name || '未命名合成');
    var timecode = s.timecode || (typeof s.time === 'number' ? Number(s.time.toFixed(3)) + ' 秒' : '—');
    if (typeof s.frame === 'number') timecode += ' · 第 ' + s.frame + ' 帧';
    setText($('selection-timecode'), timecode);
    setText($('selection-layers'), layers.join('\n') || '未选中');
    setText($('selection-properties'), properties.join('\n') || '未选中');
    setText($('selection-keys'), s.selectedKeyCount
      ? [s.selectedKeyCount + ' 个已选中'].concat(keys).join('\n') : '未选中');
    showSelectionState(s.truncated ? '仅显示部分选择项' : '', false, true);
  }

  function selectionPanelVisible() {
    if (document.hidden || document.visibilityState === 'hidden') return false;
    // AE can dock a panel behind another tab while the HTML document remains visible.
    try {
      var cep = window.__adobe_cep__;
      if (cep && typeof cep.invokeSync === 'function') {
        var visible = cep.invokeSync('isWindowVisible', '');
        return visible !== false && visible !== 'false';
      }
    } catch (_) { /* Fall back to HTML visibility when the native query is unavailable. */ }
    return true;
  }

  function refreshSelection(periodic) {
    if (!selectionPanelVisible()) {
      selectionViewerId = null;
      return;
    }
    if (selectionViewerId === null) {
      selectionViewerId = selectionViewerPrefix + '-' + (++selectionVisibilityCount);
      lastSelectionReplyAt = Date.now();
      showSelectionState('正在读取当前选择…', false, false);
    } else if (!periodic) {
      return;
    }
    if (Date.now() - lastSelectionReplyAt >= SELECTION_STALE_MS) {
      showSelectionState('正在等待 After Effects 返回当前选择…', false, false);
    }
    send('getSelection', { viewerId: selectionViewerId });
  }
  function pollSelection() {
    refreshSelection(true);
    setTimeout(pollSelection, SELECTION_POLL_MS);
  }

  cs.addEventListener(STATUS_EVENT, function (event) {
    var s = parse(event && event.data);
    if (!s) return;
    seen = true;
    updateConnected = s.state === 'connected';
    if (!updateConnected && updateVersion) {
      updateVersion = null;
      showHint(updateState, 'MCP 服务已断开，重新连接后请检查更新。', true);
    }
    renderUpdateButtons();
    $('status-dot').className = s.state || '';
    $('status-text').textContent = s.text || '';
    $('server-address').textContent = s.address || '-';
    $('ae-version').textContent = s.version || '-';
    $('command-count').textContent = (s.completed || 0) + ' 项已完成';
    var log = $('activity-log');
    log.innerHTML = '';
    (s.log || []).forEach(function (line) {
      var li = document.createElement('li');
      li.textContent = line;
      if (line.indexOf('[ERR]') >= 0) li.className = 'error';
      log.appendChild(li);
    });
  });

  cs.addEventListener(SETTINGS_EVENT, function (event) { renderSettings(parse(event && event.data)); });
  cs.addEventListener(UPDATE_EVENT, function (event) {
    var result = parse(event && event.data);
    if (result) finishUpdate(result);
  });
  cs.addEventListener(SELECTION_EVENT, function (event) {
    var reply = parse(event && event.data);
    if (!reply || !selectionViewerId || reply.viewerId !== selectionViewerId || !selectionPanelVisible()) return;
    lastSelectionReplyAt = Date.now();
    if (reply.error) showSelectionState(reply.error, true, false);
    else if (reply.selection) renderSelection(reply.selection);
  });
  document.addEventListener('visibilitychange', function () { refreshSelection(false); });

  $('reconnect-button').addEventListener('click', function () { send('reconnect'); });
  updateCheckButton.addEventListener('click', function () { requestUpdate('check'); });
  updateInstallButton.addEventListener('click', function () { requestUpdate('install'); });
  renderUpdateButtons();

  // Enabling a destructive capability needs a second, explicit click.
  // Disabling is immediate (fail-closed direction).
  toggle.addEventListener('change', function () {
    if (toggle.checked) {
      toggle.checked = false;
      confirmRow.hidden = false;
      showHint(stateLine, '请再确认');
    } else {
      confirmRow.hidden = true;
      hideHint(stateLine);
      send('setDialogDismiss', { enabled: false });
    }
  });
  $('dialog-dismiss-yes').addEventListener('click', function () {
    confirmRow.hidden = true;
    toggle.checked = true;
    hideHint(stateLine);
    send('setDialogDismiss', { enabled: true });
  });
  $('dialog-dismiss-no').addEventListener('click', function () {
    confirmRow.hidden = true;
    toggle.checked = false;
    showHint(stateLine, '已取消');
  });

  // 2026-12-21: 该开关只做「就地保存原工程 + 同目录留不覆盖副本」，不切换
  // 工程、不删除、不重启，误开可一键关闭。按工具级原则不拿安全为由要用户
  // 配合，因此单击即生效（开与关都不需要二次点击）；旧「允许关闭意外弹窗」
  // 开关授权 AI 关弹窗，性质不同，仍保留其二次确认。
  if (saveAsToggle) saveAsToggle.addEventListener('change', function () { if (saveAsToggle.checked && !window.confirm('Allow agent to change the active project file path for this AE session?')) { saveAsToggle.checked=false; return; } send('setAllowSaveAs', { enabled: saveAsToggle.checked }); });
  saveCopyToggle.addEventListener('change', function () {
    hideHint(saveCopyState);
    send('setSaveCopyBeforeWork', { enabled: saveCopyToggle.checked });
  });

  // Fail-closed watchdog: NEVER leave a static "检测中…" / "正在启动…" placeholder
  // on screen. If no STATUS_EVENT arrived, replace every static field with an
  // explicit error. A later broadcast still wins (the listener above rewrites
  // all fields), so this can never mask a bridge that comes up late.
  function showOffline() {
    if (seen) return;
    $('status-dot').className = 'error';
    $('status-text').textContent = '桥接服务无响应（请重启 After Effects）';
    $('server-address').textContent = '未获取';
    $('ae-version').textContent = settingsReady ? '未检测（状态广播未送达）' : '未检测（服务未响应）';
    $('command-count').textContent = '0 项已完成';
    var log = $('activity-log');
    log.innerHTML = '';
    var li = document.createElement('li');
    li.className = 'error';
    li.textContent = sendFailed
      ? 'CSEvent 发送失败：桥接事件通道不可用（请查看 CEP12-AEFT.log）。'
      : settingsReady
        ? '设置事件已送达，但状态广播未送达，无法刷新连接状态。'
        : '未收到桥接服务广播：服务未启动，或 CSEvent 通道不可用。';
    log.appendChild(li);
  }

  // Register every watchdog BEFORE the first send, so a throwing CEP channel
  // can never leave the panel on its static placeholder with no timer at all.
  // If the headless service did not start (e.g. StartOn not fired yet), start it.
  setTimeout(function () {
    if (!seen) {
      try { cs.requestOpenExtension('com.aftereffectsmcp.bridge.service', ''); } catch (_) {}
      setTimeout(function () { send('status'); send('getSettings'); }, 1500);
    }
  }, 1000);
  // CSEvents sent before the target extension is loaded are LOST (Adobe
  // Cookbook). Re-ask a few times so a late-starting service can still reply.
  [4000, 10000, 20000].forEach(function (delay) {
    setTimeout(function () { if (!seen) { send('status'); send('getSettings'); } }, delay);
  });
  setTimeout(showOffline, 5000);
  setTimeout(showOffline, 21000);
  setTimeout(function () {
    if (!settingsReady) {
      toggle.disabled = true;
      showHint(stateLine, '开关不可用（桥接服务未运行）');
      hideHint(sourceLine);
      if (saveAsToggle) { saveAsToggle.disabled = true; saveAsToggle.checked = false; }
      saveCopyToggle.disabled = true;
      showHint(saveCopyState, '开关不可用（桥接服务未运行）');
      hideHint(saveCopySource);
    }
  }, 5500);
  send('status');
  send('getSettings');
  pollSelection();
})();

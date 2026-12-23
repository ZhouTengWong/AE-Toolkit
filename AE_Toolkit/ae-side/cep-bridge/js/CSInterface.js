(function (global) {
  'use strict';
  // Minimal CSInterface subset (only what the bridge uses). v0.2.1 adds the
  // event + requestOpenExtension wrappers used by the service/status split.
  function CSInterface() {}
  CSInterface.prototype.evalScript = function (script, callback) {
    if (!global.__adobe_cep__) { callback && callback('EvalScript error: CEP host unavailable'); return; }
    global.__adobe_cep__.evalScript(script, callback || function () {});
  };
  CSInterface.prototype.getHostEnvironment = function () {
    if (!global.__adobe_cep__) return {};
    try { return JSON.parse(global.__adobe_cep__.getHostEnvironment()); } catch (_) { return {}; }
  };
  CSInterface.prototype.addEventListener = function (type, listener, obj) {
    if (global.__adobe_cep__) global.__adobe_cep__.addEventListener(type, listener, obj);
  };
  CSInterface.prototype.getApplicationID = function () {
    try {
      var env = this.getHostEnvironment();
      return (env && env.appId) || '';
    } catch (_) { return ''; }
  };
  CSInterface.prototype.dispatchEvent = function (event) {
    if (!global.__adobe_cep__) return;
    if (typeof event.data === 'object') event.data = JSON.stringify(event.data);
    // CEP 12 PlugPlug rejects APPLICATION-scope CSEvents whose appId is an
    // EMPTY STRING: "CmdDispatchEventImpl, appID not specified". Adobe's own
    // CSInterface leaves appId undefined; our old shim set it to '' and every
    // status/settings broadcast was silently dropped, leaving the panel on its
    // static "检测中…" placeholder forever. Resolve the real host appId instead.
    if (event.appId === '' || event.appId == null) {
      var id = this.getApplicationID();
      if (id) event.appId = id;
      else delete event.appId; // fall back to PlugPlug's own default (official behaviour)
    }
    global.__adobe_cep__.dispatchEvent(event);
  };
  CSInterface.prototype.requestOpenExtension = function (extensionId, params) {
    if (global.__adobe_cep__) global.__adobe_cep__.requestOpenExtension(extensionId, params || '');
  };
  function CSEvent(type, scope, appId, extensionId) {
    // Keep unset ids as undefined, exactly like Adobe's CSInterface. An empty
    // string here is NOT equivalent: PlugPlug treats it as an invalid id.
    this.type = type; this.scope = scope || 'APPLICATION';
    this.appId = appId; this.extensionId = extensionId; this.data = '';
  }
  global.CSInterface = CSInterface;
  global.CSEvent = CSEvent;
})(window);

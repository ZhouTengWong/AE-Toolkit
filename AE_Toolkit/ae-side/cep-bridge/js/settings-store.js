/* AE Toolkit shared UI settings store. ASCII-only source.
 *
 * Two consumers, ONE implementation:
 *   - CEP headless service (bg.html, --enable-nodejs): <script src> loads this
 *     file and exposes window.AeToolkitSettings. The status panel has NO node
 *     access, so it sends CSEvent commands and the service persists them here.
 *   - Node MCP server (core/src/settings.ts) reads the SAME file. The tests
 *     require() this file to verify both sides agree on path + JSON shape.
 *
 * File: ~/.after-effects-mcp/ui-settings.json (override: AE_TK_SETTINGS_PATH).
 * Fail-closed: missing/corrupt/unparsable file => allowDialogDismiss=false AND
 * saveCopyBeforeWork=false. Two independent boolean keys; a patch for one MUST
 * NOT clobber the other (writeUiSettings reads + merges the old value first).
 */
(function (global) {
  'use strict';
  var fs = null;
  var path = null;
  try { fs = require('fs'); path = require('path'); } catch (e) { fs = null; path = null; }

  function homeDir() {
    if (process.env.USERPROFILE) return process.env.USERPROFILE;
    if (process.env.HOME) return process.env.HOME;
    try { return require('os').homedir(); } catch (e) { return ''; }
  }

  function settingsPath() {
    if (process.env.AE_TK_SETTINGS_PATH) return process.env.AE_TK_SETTINGS_PATH;
    return path.join(homeDir(), '.after-effects-mcp', 'ui-settings.json');
  }

  function defaults() { return { allowDialogDismiss: false, saveCopyBeforeWork: false, allowSaveAs: false }; }

  function readUiSettings() {
    if (!fs || !path) return { settings: defaults(), error: 'NODE_DISABLED' };
    try {
      var parsed = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
      if (!parsed || typeof parsed !== 'object') throw new Error('settings file is not an object');
      return {
        settings: {
          allowDialogDismiss: parsed.allowDialogDismiss === true,
          // Only a human (the panel switch, with second confirmation) can turn
          // this on. Never inferred, never force-enabled by an env override.
          saveCopyBeforeWork: parsed.saveCopyBeforeWork === true,
          allowSaveAs: parsed.allowSaveAs === true,
          allowSaveAsNonce: typeof parsed.allowSaveAsNonce === 'string' ? parsed.allowSaveAsNonce : '',
          updatedAt: parsed.updatedAt || ''
        },
        error: null
      };
    } catch (e) {
      if (e && e.code === 'ENOENT') return { settings: defaults(), error: null };
      return { settings: defaults(), error: String((e && e.message) || e) };
    }
  }

  // mkdir recursive WITHOUT relying on fs.mkdirSync({recursive:true}), which is
  // not present in every CEP-bundled Node version.
  function ensureDir(dir) {
    if (!dir || fs.existsSync(dir)) return;
    var parent = path.dirname(dir);
    if (parent && parent !== dir) ensureDir(parent);
    try { if (!fs.existsSync(dir)) fs.mkdirSync(dir); } catch (e) { /* exists or racing */ }
  }

  // Synchronous busy-wait. Only used on the rare EPERM rename retry path of a
  // human-driven settings write (a few tens of ms); keeps this CommonJS module
  // usable from CEP's older bundled Node without Atomics/SharedArrayBuffer.
  function sleepSync(ms) { var end = Date.now() + ms; while (Date.now() < end) {} }

  function writeUiSettings(patch) {
    if (!fs || !path) return { ok: false, error: 'NODE_DISABLED' };
    patch = patch || {};
    var target;
    try { target = settingsPath(); ensureDir(path.dirname(target)); }
    catch (e) { return { ok: false, error: 'mkdir: ' + String((e && e.message) || e) }; }
    // MERGE, never replace: a patch for one switch must preserve the other.
    // readUiSettings() is fail-closed, so a corrupt/missing file keeps BOTH
    // switches off while still allowing a legitimate single-key write.
    var prev = readUiSettings().settings;
    var has = Object.prototype.hasOwnProperty;
    var next = {
      allowDialogDismiss: has.call(patch, 'allowDialogDismiss')
        ? patch.allowDialogDismiss === true : prev.allowDialogDismiss === true,
      saveCopyBeforeWork: has.call(patch, 'saveCopyBeforeWork')
        ? patch.saveCopyBeforeWork === true : prev.saveCopyBeforeWork === true,
      allowSaveAs: has.call(patch, 'allowSaveAs') ? patch.allowSaveAs === true : prev.allowSaveAs === true,
      allowSaveAsNonce: has.call(patch, 'allowSaveAsNonce') ? String(patch.allowSaveAsNonce || '') : String(prev.allowSaveAsNonce || ''),
      updatedAt: new Date().toISOString()
    };
    var tmp = target + '.tmp-' + process.pid + '-' + Date.now();
    var payload = JSON.stringify(next, null, 2);
    var atomic = false;
    var lastErr = '';
    try {
      fs.writeFileSync(tmp, payload, 'utf8');
      // Windows may return EPERM when another process holds the target open.
      // Back off and RETRY the atomic replace; do not silently downgrade to a
      // direct overwrite on the first failure (community-measured pitfall).
      for (var i = 0; i < 5; i++) {
        try { fs.renameSync(tmp, target); atomic = true; lastErr = ''; break; }
        catch (renameErr) { lastErr = String((renameErr && renameErr.code) || renameErr); sleepSync(40 * (i + 1)); }
      }
      if (!atomic) {
        // Last resort: direct write. Readers validate JSON and fail closed.
        fs.writeFileSync(target, payload, 'utf8');
        try { fs.unlinkSync(tmp); } catch (_) {}
      }
      return { ok: true, path: target, settings: next, atomic: atomic, renameError: lastErr || null };
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch (_) {}
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  var api = {
    settingsPath: settingsPath,
    readUiSettings: readUiSettings,
    writeUiSettings: writeUiSettings,
    defaults: defaults
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global) global.AeToolkitSettings = api;
})(typeof window !== 'undefined' ? window : null);

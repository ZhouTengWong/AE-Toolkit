/* AE Toolkit headless runner. ASCII ONLY.
   AE 27.0 aborts -noui scripts containing non-ASCII source characters.
   Reuses the CEP host engine ($._aeMcp.dispatch) without any CEP/UI API.
   Parameters come from environment variables via $.getenv().
   AE_TK_HEADLESS_HOST    = absolute path to host.jsx
   AE_TK_HEADLESS_CMD     = absolute path to command JSON file
   AE_TK_HEADLESS_OUT     = absolute path to result JSON file
   AE_TK_HEADLESS_PROJECT = absolute path to the persistent .aep (created on write)
*/
(function () {
    var out = { ok: false, results: [], error: null, transport: "headless", projectPath: null };
    var outPath = null;
    var suppressed = false;
    function env(name) {
        try { var v = $.getenv(name); return v ? String(v) : ""; } catch (e) { return ""; }
    }
    function writeOut() {
        if (!outPath) return;
        try {
            var f = new File(outPath);
            f.encoding = "UTF-8";
            f.open("w");
            f.write(JSON.stringify(out));
            f.close();
        } catch (e2) { /* cannot report: no output path usable */ }
    }
    /* P2 diagnostics: snapshot the target .aep on disk. Every field is a JSON
       primitive (modified is epoch ms) so Node can compare before/after. */
    function fileStat(f) {
        var s = { exists: false, length: 0, modified: null };
        try { s.exists = !!f.exists; } catch (eS0) {}
        try { if (s.exists) s.length = Number(f.length); } catch (eS1) {}
        try { var m = s.exists ? f.modified : null; s.modified = m ? Number(m.getTime()) : null; } catch (eS2) {}
        return s;
    }
    function dirtyState() {
        try { return !!app.project.dirty; } catch (eD) { return null; }
    }
    try {
        outPath = env("AE_TK_HEADLESS_OUT");
        var hostPath = env("AE_TK_HEADLESS_HOST");
        var cmdPath = env("AE_TK_HEADLESS_CMD");
        var projPath = env("AE_TK_HEADLESS_PROJECT");
        if (!hostPath || !cmdPath || !outPath || !projPath) {
            throw new Error("Missing AE_TK_HEADLESS_* env var(s)");
        }
        $.evalFile(new File(hostPath));
        /* S4/T4-3 + T5-1: tag this -noui process as headless so host.jsx
           isHeadless() can skip GUI-only menu commands (Create Shapes from
           Vector Layer) and report HEADLESS_IMPORT_ONLY instead. host.jsx
           installs $._aeMcp inside its IIFE, so it exists after evalFile. */
        $._aeMcp.headless = true;
        if (typeof JSON !== "object" || typeof $._aeMcp.dispatch !== "function") {
            throw new Error("host.jsx did not install JSON / $._aeMcp.dispatch");
        }
        var cf = new File(cmdPath);
        cf.encoding = "UTF-8";
        cf.open("r");
        var raw = cf.read();
        cf.close();
        var req = JSON.parse(raw);
        try { app.beginSuppressDialogs(); suppressed = true; } catch (e0) { suppressed = false; }
        var pf = new File(projPath);
        if (pf.exists) { app.open(pf); } else { app.newProject(); }
        var cmds = req.commands || [];
        var needsSave = false;
        for (var i = 0; i < cmds.length; i++) {
            var one = cmds[i];
            /* Defense in depth: the MCP policy layer already blocks raw eval,
               but this runner can also be invoked directly from the command
               line. Never allow arbitrary ExtendScript by default. */
            if (String(one.operation) === "script.execute" && env("AE_TK_ALLOW_RAW_SCRIPT") !== "1") {
                out.results.push({ type: "response", id: one.id, ok: false,
                    error: { code: "RAW_SCRIPT_DISABLED", message: "script.execute requires AE_TK_ALLOW_RAW_SCRIPT=1" } });
                continue;
            }
            if (String(one.operation) === "render.start") {
                out.results.push({ type: "response", id: one.id, ok: false,
                    error: { code: "OP_REQUIRES_UI", message: "render.start is a blocking UI render; use local render.startAsync (aerender) instead" } });
                continue;
            }
            if (typeof $._aeMcp.isReadCommand !== "function" || !$._aeMcp.isReadCommand(one)) needsSave = true;
            var r = $._aeMcp.dispatch(JSON.stringify(one));
            out.results.push(JSON.parse(r));
        }
        if (!needsSave) {
            out.ok = true;
            out.projectPath = projPath;
            return;
        }
        /* P2 fix: never call app.project.save(pf) directly. When this process
           started with app.open(pf), saving to that SAME file is a no-op on
           some AE builds: the .aep mtime/size stay unchanged and all edits die
           with the process even though out.json says ok:true. Instead dispatch
           a synthetic project.save through the SAME host engine the user
           verified works (in-place save(), with undoGroup/suppressDialogs
           pairing). Its response goes to out.save, never to out.results. */
        var saveRec = { ok: false, before: fileStat(pf), after: null,
            dirtyBefore: dirtyState(), dirtyAfter: null, response: null,
            unchanged: false, hadEdits: false, stillDirty: false, recovery: null };
        out.save = saveRec;
        var saveCmd = { type: "command", id: "__tk_autosave",
            operation: "project.save", args: {} };
        /* app.newProject() leaves app.project.file null, and host.jsx rejects
           an in-place save() with PATH_REQUIRED in that case. Supply the target
           path once so the .aep is created (the old save(pf) behavior). */
        var boundFile = false;
        try { boundFile = !!app.project.file; } catch (eB) { boundFile = false; }
        if (!boundFile) { saveCmd.args.path = projPath; }
        saveRec.response = JSON.parse($._aeMcp.dispatch(JSON.stringify(saveCmd)));
        saveRec.dirtyAfter = dirtyState();
        saveRec.after = fileStat(pf);
        /* P2 self-attestation: the response code alone is NOT enough. The bug
           is precisely "save returns ok but the .aep never changes". Only a run
           that BEGAN dirty must prove a disk write; read-only ops (dirty false)
           and builds where dirty is unreadable (null) keep response-only
           semantics, with the Node-side warning as a fallback. */
        saveRec.unchanged = (saveRec.before.exists === saveRec.after.exists
            && saveRec.before.length === saveRec.after.length
            && saveRec.before.modified === saveRec.after.modified);
        saveRec.hadEdits = (saveRec.dirtyBefore === true);
        saveRec.stillDirty = (saveRec.dirtyBefore === true && saveRec.dirtyAfter === true);
        var respOk = !!(saveRec.response && saveRec.response.ok === true);
        /* P0 fix: on large real projects (>=29MB / 774 items) AE 27.0 returns
           ok:true from an in-place save() but never writes the .aep, leaving the
           project dirty. A save-as to a UNIQUE SIBLING file DOES persist (verified
           on the real HUD project). ExtendScript only reports that path; the Node
           side promotes it onto the session .aep atomically. Keep the normal
           in-place path untouched for small projects. */
        var needsRecovery = respOk && saveRec.hadEdits &&
            (saveRec.unchanged || saveRec.stillDirty);
        if (needsRecovery) {
            var recPath = projPath + ".tk-recovery-" + String(new Date().getTime()) + ".aep";
            var recResp = null, recError = null;
            try {
                recResp = JSON.parse($._aeMcp.dispatch(JSON.stringify({
                    type: "command", id: "__tk_recovery_save",
                    operation: "project.save", args: { path: recPath }
                })));
            } catch (eR) { recError = String(eR && eR.message ? eR.message : eR); }
            var rf = new File(recPath);
            var recStat = fileStat(rf);
            saveRec.recovery = {
                path: recPath,
                ok: !!(recResp && recResp.ok === true && recStat.exists && recStat.length > 0),
                response: recResp, error: recError, stat: recStat
            };
            saveRec.dirtyAfter = dirtyState();
            saveRec.stillDirty = (saveRec.dirtyBefore === true && saveRec.dirtyAfter === true);
        }
        var recoveryOk = !!(saveRec.recovery && saveRec.recovery.ok === true);
        var persistenceReason = null;
        if (!respOk) {
            persistenceReason = "synthetic project.save failed" +
                (saveRec.response && saveRec.response.error
                    ? ": " + String(saveRec.response.error.message || saveRec.response.error.code || "unknown")
                    : "");
        } else if (needsRecovery && !recoveryOk) {
            persistenceReason = "in-place save did not persist and recovery save-as also failed" +
                (saveRec.recovery && saveRec.recovery.error ? ": " + saveRec.recovery.error : "");
        } else if (saveRec.stillDirty && !recoveryOk) {
            persistenceReason = "project still dirty after save";
        }
        saveRec.ok = respOk && persistenceReason === null;
        if (saveRec.ok) {
            out.ok = true;
            out.projectPath = projPath;
        } else {
            out.ok = false;
            out.error = { message: persistenceReason || "synthetic project.save did not persist",
                line: null, fileName: null };
        }
    } catch (e) {
        out.error = { message: e.message || String(e), line: e.line || null, fileName: e.fileName || null };
    } finally {
        if (suppressed) { try { app.endSuppressDialogs(false); } catch (e1) {} }
        writeOut();
        try { app.quit(); } catch (e4) {}
    }
})();

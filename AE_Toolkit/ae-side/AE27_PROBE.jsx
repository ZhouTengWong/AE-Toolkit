/* AE27_PROBE.jsx — read-only compatibility probe for After Effects 27.0 / 2027.
 * AE Toolkit v0.1.0. ES3 / ExtendScript compatible (no JSON, no arrow functions,
 * no let/const, no Array.prototype.forEach). Does NOT modify the open project.
 *
 * Usage: AE > File > Scripts > Run Script File... > select this file.
 * Output: ~/Documents/ae-toolkit/ae27-probe-result.json + an alert summary.
 * Also useful via the CEP panel: $._aeMcp.probe() returns the same object.
 */
(function () {
    var VERSION = "0.1.0";

    function q(s) {
        var out = '"';
        for (var i = 0; i < s.length; i++) {
            var c = s.charAt(i);
            if (c === '"' || c === '\\') out += '\\' + c;
            else if (c === '\n') out += '\\n';
            else if (c === '\r') out += '\\r';
            else if (c === '\t') out += '\\t';
            else out += c;
        }
        return out + '"';
    }
    function esc(v) { return q(String(v === undefined || v === null ? "" : v)); }
    function boolStr(v) { return v ? "true" : "false"; }
    function arrStr(a) {
        var s = "[";
        for (var i = 0; i < a.length; i++) { if (i) s += ","; s += q(String(a[i])); }
        return s + "]";
    }

    function safe(label, fn) {
        try { return fn(); } catch (e) { return { error: label + ": " + e.message }; }
    }

    var report = {};
    report.probeVersion = VERSION;
    report.probeDate = new Date().toISOString ? new Date().toISOString() : String(new Date());
    report.appName = safe("app.appName", function () { return app.appName; });
    report.appVersion = safe("app.version", function () { return app.version; });
    report.appBuild = safe("app.build", function () { return String(app.build); });
    report.appBuildName = safe("app.buildName", function () { return app.buildName; });
    report.isoLanguage = safe("app.isoLanguage", function () { return app.isoLanguage; });
    report.memoryInUse = safe("app.memoryInUse", function () { return String(app.memoryInUse); });
    report.freeMem = safe("app.freeMem", function () { return String(app.freeMem); });

    report.capabilities = {
        hasSocket: boolStr(typeof Socket !== "undefined"),
        hasSocketListen: boolStr(typeof Socket !== "undefined" && typeof Socket.prototype.listen === "function"),
        hasBeginUndoGroup: boolStr(typeof app.beginUndoGroup === "function"),
        hasEndUndoGroup: boolStr(typeof app.endUndoGroup === "function"),
        hasScheduleTask: boolStr(typeof app.scheduleTask === "function"),
        hasProject: boolStr(!!app.project),
        hasRenderQueue: boolStr(!!(app.project && app.project.renderQueue)),
        hasCSInterface: boolStr(typeof CSInterface !== "undefined")
    };

    report.project = safe("project", function () {
        var p = app.project;
        return {
            numItems: String(p.numItems),
            file: p.file ? p.file.fsName : "(unsaved)",
            dirty: boolStr(p.dirty !== undefined ? p.dirty : false),
            renderQueueItems: String(p.renderQueue.numItems),
            activeItem: p.activeItem ? p.activeItem.name : "(none)"
        };
    });

    report.footerPrinted = boolStr(typeof Folder.myDocuments === "string");
    report.documentsPath = safe("Folder.myDocuments", function () { return Folder.myDocuments; });

    // ---- serialize (flat object, one nested level) ----
    function toJson(r) {
        var parts = [];
        for (var k in r) {
            if (!r.hasOwnProperty(k)) continue;
            var v = r[k];
            var line;
            if (v === null || v === undefined) line = "null";
            else if (typeof v === "number") line = String(v);
            else if (typeof v === "boolean") line = boolStr(v);
            else if (v instanceof Array) line = arrStr(v);
            else if (typeof v === "object") {
                var inner = [];
                for (var j in v) {
                    if (!v.hasOwnProperty(j)) continue;
                    var iv = v[j];
                    inner.push(q(j) + ":" + (typeof iv === "object" && iv !== null ? "{" + (iv.error ? q("error") + ":" + q(iv.error) : "") + "}" : q(String(iv))));
                }
                line = "{" + inner.join(",") + "}";
            } else line = esc(v);
            parts.push(q(k) + ":" + line);
        }
        return "{\n  " + parts.join(",\n  ") + "\n}";
    }

    var json = toJson(report);
    var outFolder = new Folder(Folder.myDocuments + "/ae-toolkit");
    if (!outFolder.exists) outFolder.create();
    var outFile = new File(outFolder.fsName + "/ae27-probe-result.json");
    outFile.encoding = "UTF-8";
    var written = false;
    try { outFile.open("w"); outFile.write(json); outFile.close(); written = true; }
    catch (e) { try { outFile.close(); } catch (_) {} }

    // expose for the CEP panel too
    if (!$._aeToolkit) $._aeToolkit = {};
    $._aeToolkit.probeReport = report;
    $._aeToolkit.probe = function () { return report; };

    alert("AE Toolkit compatibility probe\n\n" +
        "App: " + String(report.appName) + " " + String(report.appVersion) + "\n" +
        "Build: " + String(report.appBuild) + "\n" +
        "Socket.listen: " + report.capabilities.hasSocketListen + "\n" +
        "beginUndoGroup: " + report.capabilities.hasBeginUndoGroup + "\n" +
        "Project items: " + (report.project.numItems ? report.project.numItems : "(error)") + "\n\n" +
        "Result written: " + boolStr(written) + "\n" +
        outFile.fsName);
})();

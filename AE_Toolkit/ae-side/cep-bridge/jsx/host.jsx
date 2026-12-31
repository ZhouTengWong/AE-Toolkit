/* After Effects MCP host engine. ExtendScript/ES3 compatible. */
/* S4/T4-3 encoding contract: ALL user data (Chinese layer names, text,
   effect / parameter names) arrives through UTF-8 JSON command payloads.
   This JSX source stays ASCII-only ON PURPOSE: After Effects -noui aborts
   scripts whose SOURCE contains non-ASCII bytes. runner.jsx sets cmd.json /
   out.json encoding to "UTF-8" and core/src/headless.ts writes cmd.json with
   "utf8". Never put a non-ASCII literal here; use \uXXXX escapes instead. */
/* ES3 JSON polyfill (AE Toolkit, MIT). ExtendScript in After Effects has no
   built-in JSON object; without this every dispatch returned an empty string
   (found in live AE 27.0 E2E, 2026-11-25). Safe parser - never uses eval. */
if (typeof JSON !== "object") JSON = {};
(function () {
    if (typeof JSON.stringify !== "function") {
        var ESC = { '"': '\\"', "\\": "\\\\", "\b": "\\b", "\f": "\\f", "\n": "\\n", "\r": "\\r", "\t": "\\t" };
        function quote(s) {
            var out = '"', c, code, h;
            for (var i = 0; i < s.length; i++) {
                c = s.charAt(i);
                if (ESC.hasOwnProperty(c)) out += ESC[c];
                else { code = s.charCodeAt(i); if (code < 0x20 || code === 0x2028 || code === 0x2029) { h = code.toString(16); while (h.length < 4) h = "0" + h; out += "\\u" + h; } else out += c; }
            }
            return out + '"';
        }
        function str(v) {
            if (v === null) return "null";
            var t = typeof v;
            if (t === "string") return quote(v);
            if (t === "number") return isFinite(v) ? String(v) : "null";
            if (t === "boolean") return String(v);
            if (t === "undefined" || t === "function") return undefined;
            if (typeof v.toJSON === "function") return str(v.toJSON());
            var parts = [], i, s;
            if (v instanceof Array) {
                for (i = 0; i < v.length; i++) { s = str(v[i]); parts.push(s === undefined ? "null" : s); }
                return "[" + parts.join(",") + "]";
            }
            for (var k in v) if (Object.prototype.hasOwnProperty.call(v, k)) { s = str(v[k]); if (s !== undefined) parts.push(quote(k) + ":" + s); }
            return "{" + parts.join(",") + "}";
        }
        JSON.stringify = function (v) { return str(v); };
    }
    if (typeof JSON.parse !== "function") {
        JSON.parse = function (text) {
            var at = 0, ch = " ";
            text = String(text);
            function err(m) { var e = new SyntaxError("JSON.parse: " + m + " at " + at); throw e; }
            function next() { ch = text.charAt(at); at += 1; return ch; }
            function white() { while (ch && ch <= " ") next(); }
            function word(w, v) { for (var i = 0; i < w.length; i++) { if (ch !== w.charAt(i)) err("bad literal"); next(); } return v; }
            function number() {
                var s = "";
                if (ch === "-") { s = "-"; next(); }
                while (ch >= "0" && ch <= "9") { s += ch; next(); }
                if (ch === ".") { s += "."; while (next() && ch >= "0" && ch <= "9") s += ch; }
                if (ch === "e" || ch === "E") { s += ch; next(); if (ch === "-" || ch === "+") { s += ch; next(); } while (ch >= "0" && ch <= "9") { s += ch; next(); } }
                var n = Number(s); if (isNaN(n)) err("bad number"); return n;
            }
            function string() {
                var s = "", u, hex, map = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
                if (ch !== '"') err("expected string");
                while (next()) {
                    if (ch === '"') { next(); return s; }
                    if (ch === "\\") {
                        next();
                        if (ch === "u") { u = 0; for (var i = 0; i < 4; i++) { hex = parseInt(next(), 16); if (!isFinite(hex)) err("bad unicode"); u = u * 16 + hex; } s += String.fromCharCode(u); }
                        else if (map.hasOwnProperty(ch)) s += map[ch]; else err("bad escape");
                    } else s += ch;
                }
                err("unterminated string");
            }
            function array() {
                var a = []; next(); white();
                if (ch === "]") { next(); return a; }
                for (;;) { a.push(value()); white(); if (ch === "]") { next(); return a; } if (ch !== ",") err("expected ,"); next(); }
            }
            function object() {
                var o = {}, k; next(); white();
                if (ch === "}") { next(); return o; }
                for (;;) { white(); k = string(); white(); if (ch !== ":") err("expected :"); next(); o[k] = value(); white(); if (ch === "}") { next(); return o; } if (ch !== ",") err("expected ,"); next(); }
            }
            function value() {
                white();
                if (ch === "{") return object();
                if (ch === "[") return array();
                if (ch === '"') return string();
                if (ch === "-" || (ch >= "0" && ch <= "9")) return number();
                if (ch === "t") return word("true", true);
                if (ch === "f") return word("false", false);
                if (ch === "n") return word("null", null);
                err("unexpected " + ch);
            }
            var result = value(); white(); if (ch) err("trailing data");
            return result;
        };
    }
})();
(function () {
    if (!$._aeMcp) $._aeMcp = {};

    var VERSION = "0.2.11-rc.3";
    var IDEM_LIMIT = 128; // A single batch:false plan can contain 100 edits.

    function fail(code, message, details) {
        var error = new Error(message);
        error.mcpCode = code;
        error.mcpDetails = details;
        throw error;
    }

    function requireProject() {
        if (!app.project) fail("NO_PROJECT", "No After Effects project is open");
        return app.project;
    }

    function findItem(id) {
        var project = requireProject();
        for (var i = 1; i <= project.numItems; i++) if (project.item(i).id === Number(id)) return project.item(i);
        fail("ITEM_NOT_FOUND", "Project item " + id + " was not found");
    }

    function findComp(id) {
        var item = findItem(id);
        if (!(item instanceof CompItem)) fail("NOT_A_COMPOSITION", "Item " + id + " is not a composition");
        return item;
    }

    function findLayer(comp, index) {
        var raw = index;
        index = Number(index);
        // NaN passes both range comparisons, so a missing/non-numeric layerIndex
        // used to reach comp.layer(NaN) -> null -> "null is not an object".
        if (raw === undefined || raw === null || raw === "" || isNaN(index) || index !== Math.floor(index)) {
            fail("INVALID_ARGUMENT", "layerIndex is required and must be an integer 1.." + comp.numLayers, { layerIndex: raw === undefined ? null : String(raw) });
        }
        if (index < 1 || index > comp.numLayers) fail("LAYER_NOT_FOUND", "Layer index " + index + " is outside 1.." + comp.numLayers);
        return comp.layer(index);
    }

    // S4/T4-3: the headless runner tags $._aeMcp.headless after evalFile().
    // Live/CEP loads never set it, so isHeadless() is false there.
    function isHeadless() {
        return typeof $._aeMcp === "object" && $._aeMcp.headless === true;
    }

    function hostInstallPath(path) {
        if (typeof File !== "undefined" && path instanceof File) path = path.parent;
        if (path && typeof path !== "string") path = path.fsName;
        return typeof path === "string" && /\S/.test(path) ? path : null;
    }

    function hostFeatures(activeItem) {
        var features = { compId: null, layerId: null, framePreview: isHeadless() ? false : null,
            renderers: null, motionRig: null, propertyBake: null };
        if (typeof CompItem === "undefined" || !(activeItem instanceof CompItem)) return features;
        var comp = activeItem, sample, transform, position;
        try { features.compId = typeof comp.id === "number" && isFinite(comp.id) ? comp.id : null; } catch (_) {}
        if (!isHeadless()) {
            try { features.framePreview = typeof comp.saveFrameToPng === "function"; } catch (_) {}
        }
        try {
            var renderers = comp.renderers;
            if (renderers instanceof Array) {
                var names = [];
                for (var i = 0; i < renderers.length; i++) {
                    if (typeof renderers[i] === "string") names.push(renderers[i]);
                }
                features.renderers = names;
            }
        } catch (_) {}
        // Only inspect one existing layer and its transform. Creating a test
        // comp/layer or evaluating an expression could change project state.
        try {
            if (comp.numLayers > 0) sample = comp.layer(1);
            if (sample) {
                var id = sample.id;
                features.layerId = typeof id === "number" && isFinite(id);
            }
        } catch (_) {}
        try { features.motionRig = typeof comp.layers.addNull === "function"; } catch (_) {}
        try {
            if (typeof comp.duplicate !== "function" || features.layerId === false) features.propertyBake = false;
            else if (features.layerId === true) {
                transform = sample.property("ADBE Transform Group");
                position = transform && transform.property("ADBE Position");
                if (position) features.propertyBake = typeof position.valueAtTime === "function" &&
                    typeof position.setValuesAtTimes === "function" && typeof position.setInterpolationTypeAtKey === "function";
            }
        } catch (_) {}
        return features;
    }

    function describeHost(activeItem) {
        var info = { name: "After Effects", version: "unknown" }, installPath;
        try { if (typeof app.name === "string" && /\S/.test(app.name)) info.name = app.name; } catch (_) {}
        try { if (typeof app.version === "string" && /\S/.test(app.version)) info.version = app.version; } catch (_) {}
        try { if (typeof app.buildName === "string" && /\S/.test(app.buildName)) info.buildName = app.buildName; } catch (_) {}
        try { if (typeof app.buildNumber === "number" && isFinite(app.buildNumber)) info.buildNumber = app.buildNumber; } catch (_) {}
        try { installPath = hostInstallPath(app.path); } catch (_) {}
        if (!installPath) {
            try { installPath = hostInstallPath(Folder.appPackage); } catch (_) {}
        }
        if (installPath) info.installPath = installPath;
        info.features = hostFeatures(activeItem);
        return info;
    }

    // Layer.id is AE 22.0+. On older hosts reading a missing property may
    // THROW instead of returning undefined, so guard it (as in layerData()).
    function layerIdOf(layer) {
        var lid = null;
        try { if (typeof layer.id === "number" && isFinite(layer.id)) lid = layer.id; } catch (_) { lid = null; }
        return lid;
    }

    function layerRefInfo(layer) {
        return { index: layer.index, name: layer.name, id: layerIdOf(layer) };
    }

    function selectionTimecode(time, frame, fps) {
        try {
            if (typeof timeToCurrentFormat === "function") {
                var formatted = timeToCurrentFormat(time, fps, false);
                if (typeof formatted === "string" && formatted) return formatted;
            }
        } catch (_format) { }
        var nominalFps = Math.max(1, Math.round(fps)), absolute = Math.abs(frame);
        var seconds = Math.floor(absolute / nominalFps);
        function pad(n) { return (n < 10 ? "0" : "") + n; }
        return (frame < 0 ? "-" : "") + pad(Math.floor(seconds / 3600)) + ":" +
            pad(Math.floor(seconds / 60) % 60) + ":" + pad(seconds % 60) + ":" + pad(absolute % nominalFps);
    }

    function selectionProperty(prop) {
        var depth = prop.propertyDepth, path = [], current = prop, parent, part;
        if (!(depth > 0 && depth <= 64)) return null;
        // Named groups expose children by match name; indexed groups can have
        // several copies with the same match name. Layer roots use match names.
        for (; depth > 0; depth--) {
            parent = current.propertyGroup(1);
            part = depth > 1 && parent.propertyType === PropertyType.INDEXED_GROUP ? current.propertyIndex : null;
            path.unshift(part > 0 ? part : current.matchName || current.name);
            current = parent;
        }
        return {
            layerId: layerIdOf(current), layerIndex: current.index, name: prop.name,
            matchName: prop.matchName, path: path, selectedKeys: []
        };
    }

    function selectionKeyValue(prop, index) {
        try {
            var type = prop.propertyValueType;
            if (type === PropertyValueType.SHAPE || type === PropertyValueType.MARKER ||
                type === PropertyValueType.CUSTOM_VALUE || type === PropertyValueType.TEXT_DOCUMENT) return undefined;
            var value = prop.keyValue(index);
            if (typeof value === "number" && isFinite(value) || typeof value === "boolean" ||
                typeof value === "string" && value.length <= 512) return value;
            if (!(value instanceof Array) || value.length > 4) return undefined;
            for (var i = 0; i < value.length; i++) {
                if (typeof value[i] !== "number" || !isFinite(value[i])) return undefined;
            }
            return value;
        } catch (_value) { return undefined; }
    }

    function getSelection() {
        var snapshot = {
            comp: null, layers: [], properties: [], time: null, frame: null, timecode: null,
            selectedKeyCount: 0, truncated: false
        };
        var comp = app.project && app.project.activeItem;
        if (!(comp instanceof CompItem)) return snapshot;
        var fps = comp.frameRate, time = comp.time;
        snapshot.comp = { id: comp.id, name: comp.name, frameRate: fps };
        snapshot.time = time;
        var startTime = comp.displayStartTime, startFrame;
        try { startFrame = comp.displayStartFrame; } catch (_oldHost) { }
        if (!(typeof startFrame === "number" && isFinite(startFrame))) startFrame = Math.round(startTime * fps);
        snapshot.frame = startFrame + Math.round(time * fps);
        snapshot.timecode = selectionTimecode(time + startTime, snapshot.frame, fps);

        var layerLimit = 100, propertyLimit = 100, keyLimit = 200, keysRead = 0;
        var layers = comp.selectedLayers, properties = comp.selectedProperties;
        var i, j, prop, keys, entry, key, index, keyTime, value;
        snapshot.truncated = layers.length > layerLimit || properties.length > propertyLimit;
        for (i = 0; i < layers.length && i < layerLimit; i++) snapshot.layers.push(layerRefInfo(layers[i]));
        // Count all selected keys, even once the response limits have been met.
        // Only fetch key times and values for records we will actually return.
        for (i = 0; i < properties.length; i++) {
            try {
                prop = properties[i];
                keys = prop.propertyType === PropertyType.PROPERTY ? prop.selectedKeys : [];
                snapshot.selectedKeyCount += keys.length;
                if (i >= propertyLimit) continue;
                entry = selectionProperty(prop);
                if (!entry) { snapshot.truncated = true; continue; }
                snapshot.properties.push(entry);
                for (j = 0; j < keys.length && keysRead < keyLimit; j++) {
                    keysRead++;
                    index = keys[j];
                    keyTime = prop.keyTime(index);
                    key = { index: index, time: keyTime };
                    value = selectionKeyValue(prop, index);
                    if (value !== undefined) key.value = value;
                    entry.selectedKeys.push(key);
                }
                if (j < keys.length) snapshot.truncated = true;
            } catch (_property) { snapshot.truncated = true; }
        }
        return snapshot;
    }

    // S4/T4-1: address a layer by numeric index, name, id, or a
    // {index|name|id} object. name/id use a FULL-TABLE scan; an ambiguous
    // match is NEVER guessed - it fails with a structured candidate list.
    function findLayerByRef(comp, ref) {
        var kind = typeof ref;
        if (kind === "number") return findLayer(comp, ref);
        var field = null, wanted = null, wantedId = null;
        if (kind === "string") { field = "name"; wanted = ref; }
        else if (ref && kind === "object") {
            if (ref.index !== undefined && ref.index !== null) return findLayer(comp, ref.index);
            if (ref.id !== undefined && ref.id !== null) { field = "id"; wantedId = Number(ref.id); }
            else if (ref.name !== undefined && ref.name !== null) { field = "name"; wanted = String(ref.name); }
            else fail("INVALID_ARGUMENT", "layer ref object must carry index, name or id");
        } else {
            fail("INVALID_ARGUMENT", "layer ref must be a number, a name string, or {index|name|id}");
        }
        var matches = [], i, layer, lid;
        for (i = 1; i <= comp.numLayers; i++) {
            layer = comp.layer(i);
            if (!layer) continue;
            if (field === "name") {
                if (layer.name === wanted) matches.push(layerRefInfo(layer));
            } else {
                lid = layerIdOf(layer);
                if (lid !== null && Number(lid) === wantedId) matches.push(layerRefInfo(layer));
            }
        }
        var shown = field === "id" ? String(wantedId) : String(wanted);
        if (matches.length === 0) fail("LAYER_NOT_FOUND", "No layer matches " + field + " '" + shown + "' in comp " + comp.name, { field: field, value: field === "id" ? wantedId : wanted });
        if (matches.length > 1) fail("LAYER_AMBIGUOUS", "Layer " + field + " '" + shown + "' matches " + matches.length + " layers; disambiguate with {index} or {id}", { candidates: matches, field: field, value: field === "id" ? wantedId : wanted });
        return comp.layer(matches[0].index);
    }

    // Fully backward compatible: args.layer (object/string/number) wins,
    // otherwise the legacy numeric args.layerIndex path is used unchanged.
    function resolveLayerArg(comp, args) {
        if (args.layer !== undefined && args.layer !== null) return findLayerByRef(comp, args.layer);
        return findLayer(comp, args.layerIndex);
    }

    function itemType(item) {
        if (item instanceof CompItem) return "comp";
        if (item instanceof FolderItem) return "folder";
        if (item instanceof FootageItem) return "footage";
        return "item";
    }

    function itemData(item) {
        var data = { id: item.id, name: item.name, type: itemType(item), parentId: item.parentFolder ? item.parentFolder.id : null, label: item.label };
        if (item instanceof CompItem) {
            data.width = item.width; data.height = item.height; data.duration = item.duration; data.frameRate = item.frameRate; data.numLayers = item.numLayers;
        } else if (item instanceof FootageItem) {
            data.width = item.width; data.height = item.height; data.duration = item.duration; data.frameRate = item.frameRate;
            try { data.path = item.file ? item.file.fsName : null; } catch (_) { data.path = null; }
            data.missing = item.footageMissing === true;
        }
        return data;
    }

    function normalize(value) {
        if (value === null || value === undefined) return null;
        var type = typeof value;
        if (type === "string" || type === "number" || type === "boolean") return value;
        if (value instanceof Array) {
            var array = [];
            for (var i = 0; i < value.length; i++) array.push(normalize(value[i]));
            return array;
        }
        if (typeof TextDocument !== "undefined" && value instanceof TextDocument) {
            var fillColor = null, strokeColor = null;
            try { fillColor = normalize(value.fillColor); } catch (_fill) { fillColor = null; }
            try { strokeColor = normalize(value.strokeColor); } catch (_stroke) { strokeColor = null; }
            return { text: value.text, font: value.font, fontSize: value.fontSize, fillColor: fillColor, strokeColor: strokeColor, applyFill: value.applyFill, applyStroke: value.applyStroke, justification: Number(value.justification), tracking: value.tracking, leading: value.leading };
        }
        if (typeof Shape !== "undefined" && value instanceof Shape) {
            return { vertices: normalize(value.vertices), inTangents: normalize(value.inTangents), outTangents: normalize(value.outTangents), closed: value.closed };
        }
        if (type === "object") {
            var object = {};
            for (var key in value) {
                if (!value.hasOwnProperty || value.hasOwnProperty(key)) {
                    try { object[key] = normalize(value[key]); } catch (_) { object[key] = null; }
                }
            }
            return object;
        }
        try { return String(value); } catch (_) { return null; }
    }

    function layerData(layer, includeProperties) {
        // Layer.id is AE 22.0+, but this manifest declares AE [17.0,99.9]. On
        // older hosts a Legacy ExtendScript engine may THROW instead of returning
        // undefined for a missing property, so feature-detect inside try/catch.
        var lid = null;
        try { if (typeof layer.id === "number" && isFinite(layer.id)) lid = layer.id; } catch (_) { lid = null; }
        var data = {
            index: layer.index, name: layer.name, matchName: layer.matchName, enabled: layer.enabled, locked: layer.locked,
            shy: layer.shy, solo: layer.solo, selected: layer.selected, label: layer.label, startTime: layer.startTime,
            inPoint: layer.inPoint, outPoint: layer.outPoint, stretch: layer.stretch, hasVideo: layer.hasVideo, hasAudio: layer.hasAudio,
            threeDLayer: layer.threeDLayer, adjustmentLayer: layer.adjustmentLayer, guideLayer: layer.guideLayer,
            parentIndex: layer.parent ? layer.parent.index : null, sourceId: layer.source ? layer.source.id : null,
            id: lid
        };
        if (includeProperties) {
            data.properties = [];
            for (var i = 1; i <= layer.numProperties; i++) {
                var listedProperty = layer.property(i);
                data.properties.push(attachPropertyPath(propertySummary(listedProperty), [propertySegment(listedProperty, i)]));
            }
        }
        return data;
    }

    var LAYER_LIST_FIELDS = {
        index: true, name: true, matchName: true, enabled: true, locked: true, shy: true,
        solo: true, selected: true, label: true, startTime: true, inPoint: true, outPoint: true,
        stretch: true, hasVideo: true, hasAudio: true, threeDLayer: true, adjustmentLayer: true,
        guideLayer: true, parentIndex: true, sourceId: true, id: true, properties: true
    };

    function listCompLayers(comp, args) {
        var total = comp.numLayers, offset = args.offset === undefined ? 0 : args.offset;
        var limit = args.limit === undefined ? 25 : args.limit;
        var fields = args.fields, items = [], row, key, i, j;
        var wantsProperties = fields === undefined;
        if (typeof offset !== "number" || !isFinite(offset) || Math.floor(offset) !== offset || offset < 0 || offset > 9007199254740991) {
            fail("INVALID_ARGUMENT", "offset must be a non-negative safe integer");
        }
        if (typeof limit !== "number" || Math.floor(limit) !== limit || limit < 1 || limit > 100) {
            fail("INVALID_ARGUMENT", "limit must be an integer from 1 to 100");
        }
        if ((args.meta !== undefined && typeof args.meta !== "boolean") || (args.all !== undefined && typeof args.all !== "boolean")) {
            fail("INVALID_ARGUMENT", "meta and all must be booleans");
        }
        var explicitPage = args.offset !== undefined || args.limit !== undefined || args.meta === true;
        if (args.all === true && explicitPage) fail("INVALID_ARGUMENT", "all:true cannot be combined with offset, limit, or meta:true");
        if (fields !== undefined) {
            if (!(fields instanceof Array) || !fields.length || fields.length > 100) {
                fail("INVALID_ARGUMENT", "fields must be an array of 1..100 supported layer field names");
            }
            for (j = 0; j < fields.length; j++) {
                key = fields[j];
                if (typeof key !== "string" || !LAYER_LIST_FIELDS.hasOwnProperty(key)) {
                    fail("INVALID_ARGUMENT", "Unknown layer field: " + key);
                }
                if (key === "properties") wantsProperties = true;
            }
        }
        var paged = args.all !== true && (explicitPage || total > limit);
        var includeProperties = args.includeProperties === true && wantsProperties;
        var end = paged ? Math.min(total, offset + limit) : total;
        for (i = offset + 1; i <= end; i++) {
            row = layerData(comp.layer(i), includeProperties);
            if (fields !== undefined) {
                var compact = {};
                for (j = 0; j < fields.length; j++) {
                    key = fields[j];
                    if (row.hasOwnProperty(key)) compact[key] = row[key];
                }
                row = compact;
            }
            items.push(row);
        }
        if (!paged) return items;
        var hasMore = end < total;
        return {
            items: items, total: total, offset: offset, limit: limit, returned: items.length,
            truncated: hasMore, nextOffset: hasMore ? end : null, offsetOutOfRange: offset > 0 && offset >= total
        };
    }

    function propertySummary(prop) {
        var data = { name: prop.name, matchName: prop.matchName, propertyIndex: prop.propertyIndex, propertyType: Number(prop.propertyType) };
        if (prop.propertyType === PropertyType.PROPERTY) {
            data.valueType = Number(prop.propertyValueType); data.canVaryOverTime = prop.canVaryOverTime; data.numKeys = prop.numKeys; data.canSetExpression = prop.canSetExpression;
        } else {
            data.numProperties = prop.numProperties;
        }
        return data;
    }

    // English display names -> locale-independent matchNames. AE UI language
    // changes display names (e.g. zh_CN), matchNames never change. (v0.2.1)
    var PROP_ALIAS = {
        "transform": "ADBE Transform Group", "anchor point": "ADBE Anchor Point", "position": "ADBE Position",
        "x position": "ADBE Position_0", "y position": "ADBE Position_1", "z position": "ADBE Position_2",
        "scale": "ADBE Scale", "orientation": "ADBE Orientation", "rotation": "ADBE Rotate Z", "z rotation": "ADBE Rotate Z",
        "x rotation": "ADBE Rotate X", "y rotation": "ADBE Rotate Y", "opacity": "ADBE Opacity",
        "effects": "ADBE Effect Parade", "masks": "ADBE Mask Parade", "text": "ADBE Text Properties",
        "source text": "ADBE Text Document", "audio": "ADBE Audio Group", "audio levels": "ADBE Audio Levels",
        "time remap": "ADBE Time Remapping", "material options": "ADBE Material Options Group"
    };

    // A matchName is a property *type*, not an instance identifier. Multiple
    // masks/effects/vector groups may expose the same matchName. Never trust AE's
    // property(name) first-match behavior when indexed siblings can be inspected.
    function propertyText(prop, field) {
        try { var value = prop[field]; return value === undefined || value === null ? null : String(value); }
        catch (_) { return null; }
    }

    function propertySegment(prop, index) {
        var segment = { index: index === undefined ? null : index, name: propertyText(prop, "name"), matchName: propertyText(prop, "matchName") };
        return segment;
    }

    function propertySelector(segment) {
        if (!segment.matchName && !segment.name && segment.index !== null) return segment.index;
        var selector = {};
        if (segment.index !== null) selector.index = segment.index;
        if (segment.matchName) selector.matchName = segment.matchName;
        if (segment.name) selector.name = segment.name;
        return selector;
    }

    function attachPropertyPath(data, segments) {
        data.indexPath = [];
        data.matchNamePath = [];
        data.pathSegments = [];
        data.guardedPath = [];
        for (var i = 0; i < segments.length; i++) {
            var seg = segments[i];
            // Named groups may be addressable only by a matchName, even in AE's
            // legacy DOM. Index only when the parent was actually enumerated.
            data.indexPath.push(seg.index !== null ? seg.index : (seg.matchName || seg.name || seg.lookupName));
            data.matchNamePath.push(seg.matchName || seg.name);
            data.pathSegments.push(seg);
            data.guardedPath.push(seg.lookupName || propertySelector(seg));
        }
        return data;
    }

    function positivePropertyIndex(value) {
        return typeof value === "number" && isFinite(value) && value >= 1 && Math.floor(value) === value && value <= 9007199254740991;
    }

    function matchingPropertyIdentity(prop, guard) {
        return (!guard.matchName || propertyText(prop, "matchName") === guard.matchName)
            && (!guard.name || propertyText(prop, "name") === guard.name);
    }

    function lookupProperty(parent, token) {
        try { return parent.property(token) || null; } catch (_) { return null; }
    }

    function resolveProperty(layer, path, allowGroup, resolvedSegments) {
        var current = layer, segments = resolvedSegments || [];
        if (typeof path === "string") path = path.split(/\s*[\/>]\s*/);
        if (!(path instanceof Array) || !path.length) fail("BAD_PROPERTY_PATH", "propertyPath must be a non-empty array or a 'Group/Property' string");
        for (var i = 0; i < path.length; i++) {
            var part = path[i], next = null, resolvedIndex = null, guard = null;
            if (typeof part === "string" && /^\d+$/.test(part)) part = Number(part);
            if (part && typeof part === "object" && !(part instanceof Array)) {
                guard = part;
                for (var guardKey in guard) if (guard.hasOwnProperty(guardKey) && guardKey !== "index" && guardKey !== "name" && guardKey !== "matchName") fail("BAD_PROPERTY_PATH", "Unknown guarded property segment field '" + guardKey + "'", { segmentIndex: i, executed: false });
                if ((guard.index !== undefined && !positivePropertyIndex(guard.index))
                    || (guard.name !== undefined && (typeof guard.name !== "string" || !guard.name.length))
                    || (guard.matchName !== undefined && (typeof guard.matchName !== "string" || !guard.matchName.length))
                    || (!guard.name && !guard.matchName)) {
                    fail("BAD_PROPERTY_PATH", "Guarded property segment requires a positive optional index and non-empty name and/or matchName", { segmentIndex: i, executed: false });
                }
                if (guard.index !== undefined) part = guard.index;
                else part = guard.matchName || guard.name;
            }
            if (typeof part === "number") {
                if (!positivePropertyIndex(part)) fail("BAD_PROPERTY_PATH", "Property index must be a positive integer", { segmentIndex: i, executed: false });
                next = lookupProperty(current, part);
                resolvedIndex = part;
                if (guard && (!next || !matchingPropertyIdentity(next, guard))) {
                    var actual = next ? propertySegment(next, part) : null;
                    fail("PROPERTY_PATH_CHANGED", "Guarded property segment no longer matches at index " + part,
                        { segmentIndex: i, expected: guard, actual: actual, executed: false });
                }
            } else if (typeof part === "string" && part.length) {
                var alias = !guard && PROP_ALIAS.hasOwnProperty(part.toLowerCase()) ? PROP_ALIAS[part.toLowerCase()] : null;
                var n = 0, candidates = [], j, candidate, matched, unreadable = 0, indexed = false;
                try { n = Number(current.numProperties) || 0; } catch (_) { unreadable++; }
                try { indexed = PropertyType.INDEXED_GROUP !== undefined && current.propertyType === PropertyType.INDEXED_GROUP; } catch (_) { }
                // For indexed groups (masks, effects, shape contents) this scan
                // enumerates every sibling. For named groups AE may not expose
                // all children by index, so the unique named lookup remains a
                // backwards-compatible fallback below.
                for (j = 1; j <= n; j++) {
                    candidate = lookupProperty(current, j);
                    if (!candidate) { unreadable++; continue; }
                    matched = guard ? matchingPropertyIdentity(candidate, guard)
                        : propertyText(candidate, "name") === part || propertyText(candidate, "matchName") === part
                            || (alias !== null && propertyText(candidate, "matchName") === alias);
                    if (matched) candidates.push({ prop: candidate, index: j });
                }
                if (candidates.length > 1) {
                    var choices = [];
                    for (j = 0; j < candidates.length && j < 50; j++) {
                        choices.push(attachPropertyPath(propertySegment(candidates[j].prop, candidates[j].index),
                            segments.concat([propertySegment(candidates[j].prop, candidates[j].index)])));
                    }
                    fail("PROPERTY_PATH_AMBIGUOUS", "Property path segment '" + part + "' matches " + candidates.length + " siblings. Read the intended candidate by indexPath or guardedPath.",
                        { segmentIndex: i, candidateCount: candidates.length, candidates: choices, truncated: candidates.length > choices.length, executed: false });
                }
                if (indexed && unreadable > 0) {
                    fail("PROPERTY_PATH_UNVERIFIED", "Cannot safely resolve a named property because some indexed siblings could not be inspected; use a positive index or inspect its property tree",
                        { segmentIndex: i, property: part, unreadableProperties: unreadable, executed: false });
                }
                if (candidates.length === 1) {
                    next = candidates[0].prop;
                    resolvedIndex = candidates[0].index;
                } else {
                    // AE named groups can exceed numProperties; named lookup is
                    // valid there, but cannot silently resolve a partially
                    // unreadable indexed group (which could hide a duplicate).
                    next = lookupProperty(current, alias || part);
                    if (!next && alias) next = lookupProperty(current, part);
                    if (indexed && next) {
                        fail("PROPERTY_PATH_UNVERIFIED", "Cannot safely resolve a named property in an indexed group; use a positive index or inspect its property tree",
                            { segmentIndex: i, property: part, executed: false });
                    }
                    if (guard && (!next || !matchingPropertyIdentity(next, guard))) {
                        fail("PROPERTY_PATH_CHANGED", "Guarded named property no longer matches '" + part + "'",
                            { segmentIndex: i, expected: guard, actual: next ? propertySegment(next, null) : null, executed: false });
                    }
                }
            } else {
                fail("BAD_PROPERTY_PATH", "Property path segments must be names, positive indices, or guarded selectors", { segmentIndex: i, executed: false });
            }
            if (!next) fail("PROPERTY_NOT_FOUND", "Property path segment '" + part + "' was not found at index " + i, { segmentIndex: i, executed: false });
            var resolvedSegment = propertySegment(next, resolvedIndex);
            // Some named DOM groups expose a working name lookup but not
            // their identity getters. Do not emit an unusable empty selector:
            // record the queried token as a legacy fallback, not a verified identity.
            if (resolvedIndex === null && !resolvedSegment.name && !resolvedSegment.matchName) resolvedSegment.lookupName = alias || part;
            segments.push(resolvedSegment);
            current = next;
        }
        if (!allowGroup && current.propertyType !== PropertyType.PROPERTY) fail("NOT_A_VALUE_PROPERTY", "Property path resolves to a group, not a value property; use property.get with tree:true");
        return current;
    }

    // Keep the legacy value payload unchanged, but explicitly describe the
    // dimension that an AE expression should use. The scripting DOM sometimes
    // pads 2D AV transforms to three elements, unlike expression value.
    function propertyDimensions(prop, layer, value) {
        var result = { scriptingValueDimensions: Object.prototype.toString.call(value) === "[object Array]" ? value.length : (typeof value === "number" ? 1 : null), expressionValueDimensions: null };
        try {
            var t = prop.propertyValueType, types = PropertyValueType;
            if (t === types.OneD && types.OneD !== undefined) result.expressionValueDimensions = 1;
            else if ((t === types.TwoD && types.TwoD !== undefined) || (t === types.TwoD_SPATIAL && types.TwoD_SPATIAL !== undefined)) result.expressionValueDimensions = 2;
            else if ((t === types.ThreeD && types.ThreeD !== undefined) || (t === types.ThreeD_SPATIAL && types.ThreeD_SPATIAL !== undefined)) result.expressionValueDimensions = 3;
            else if (t === types.COLOR && types.COLOR !== undefined) result.expressionValueDimensions = 4;
        } catch (_) { }
        try {
            var m = prop.matchName;
            if (layer && layer.threeDLayer === false && (m === "ADBE Anchor Point" || m === "ADBE Position" || m === "ADBE Scale")) result.expressionValueDimensions = 2;
        } catch (_) { }
        return result;
    }

    // Bounded, read-only discovery. Never traverse value objects, evaluate
    // expressions for every leaf, or emit unbounded shape/text/key payloads.
    // A caller can fetch an exact leaf (including keys) using returned guardedPath.
    function boundedPropertyValue(prop) {
        try {
            var value = prop.value;
            if (value === null || typeof value === "number" || typeof value === "boolean") return { value: value };
            if (typeof value === "string") return value.length <= 256 ? { value: value } : { valueOmitted: "longString" };
            if (Object.prototype.toString.call(value) === "[object Array]" && value.length <= 16) {
                for (var i = 0; i < value.length; i++) if (typeof value[i] !== "number" && typeof value[i] !== "boolean") return { valueOmitted: "complexArray" };
                return { value: normalize(value) };
            }
            return { valueOmitted: "complexValue" };
        } catch (_) { return { valueOmitted: "unreadable" }; }
    }

    function propertyTree(root, layer, segments, options) {
        options = options === true ? {} : options;
        if (!options || typeof options !== "object" || options instanceof Array) fail("INVALID_ARGUMENT", "tree must be true or an options object");
        for (var optionKey in options) if (options.hasOwnProperty(optionKey) && optionKey !== "maxDepth" && optionKey !== "maxNodes" && optionKey !== "includeValues") fail("INVALID_ARGUMENT", "Unknown property tree option '" + optionKey + "'");
        var maxDepth = options.maxDepth === undefined ? 5 : options.maxDepth;
        var maxNodes = options.maxNodes === undefined ? 200 : options.maxNodes;
        if (!positivePropertyIndex(maxDepth) || maxDepth > 8 || !positivePropertyIndex(maxNodes) || maxNodes > 1000
            || (options.includeValues !== undefined && typeof options.includeValues !== "boolean")) {
            fail("INVALID_ARGUMENT", "tree.maxDepth must be 1..8, tree.maxNodes 1..1000, and includeValues boolean");
        }
        var count = 0, truncated = false, unreadable = 0;
        function visit(prop, prefix, depth) {
            var node = attachPropertyPath(propertySummary(prop), prefix);
            count++;
            if (prop.propertyType === PropertyType.PROPERTY) {
                var valueData = options.includeValues === true ? boundedPropertyValue(prop) : {};
                if (valueData.hasOwnProperty("value")) node.value = valueData.value;
                if (valueData.valueOmitted) node.valueOmitted = valueData.valueOmitted;
                var dimensions = propertyDimensions(prop, layer, valueData.value);
                node.expressionValueDimensions = dimensions.expressionValueDimensions;
                if (options.includeValues === true) node.scriptingValueDimensions = dimensions.scriptingValueDimensions;
                return node;
            }
            node.children = [];
            var n = Number(prop.numProperties) || 0;
            if (depth >= maxDepth) { if (n > 0) { node.childrenTruncated = true; truncated = true; } return node; }
            for (var j = 1; j <= n; j++) {
                if (count >= maxNodes) { truncated = true; node.childrenTruncated = true; break; }
                var child = lookupProperty(prop, j);
                if (!child) { unreadable++; continue; }
                try { node.children.push(visit(child, prefix.concat([propertySegment(child, j)]), depth + 1)); }
                catch (_) { unreadable++; }
            }
            return node;
        }
        return { tree: visit(root, segments, 0), nodesReturned: count, maxDepth: maxDepth, maxNodes: maxNodes, truncated: truncated, unreadableProperties: unreadable };
    }

    function setPropertyValue(prop, value, time) {
        var converted = value;
        try {
            if (prop.propertyValueType === PropertyValueType.TEXT_DOCUMENT && typeof value === "string") {
                converted = prop.value; converted.text = value;
            } else if (prop.propertyValueType === PropertyValueType.TEXT_DOCUMENT && value && value.text !== undefined) {
                converted = prop.value; converted.text = value.text;
                if (value.font !== undefined) converted.font = value.font;
                if (value.fontSize !== undefined) converted.fontSize = value.fontSize;
                if (value.fillColor !== undefined) { converted.fillColor = value.fillColor; converted.applyFill = true; }
            } else if (prop.propertyValueType === PropertyValueType.SHAPE && value && value.vertices) {
                converted = new Shape(); converted.vertices = value.vertices; converted.inTangents = value.inTangents || []; converted.outTangents = value.outTangents || []; converted.closed = value.closed === true;
            }
        } catch (_) { converted = value; }
        if (time !== undefined && time !== null) prop.setValueAtTime(Number(time), converted); else prop.setValue(converted);
    }

    function validComponents(values, length, low, high) {
        if (!(values instanceof Array) || values.length !== length) return false;
        for (var i = 0; i < length; i++) {
            var value = values[i];
            if (typeof value !== "number" || !isFinite(value) || value < low || value > high) return false;
        }
        return true;
    }

    function closedOutline(path, fromSource) {
        if (!path || (fromSource ? path.closed !== true : path.closed !== undefined && path.closed !== true)) {
            fail("OUTLINE_NOT_CLOSED", "The outline must be a closed Bezier path");
        }
        var vertices = path.vertices;
        if (!(vertices instanceof Array) || vertices.length < 2) {
            fail("INVALID_ARGUMENT", "A closed outline needs at least two Bezier vertices");
        }
        var shape = new Shape(), incoming = path.inTangents, outgoing = path.outTangents;
        var defaultIncoming = incoming === undefined || (fromSource && incoming === null);
        var defaultOutgoing = outgoing === undefined || (fromSource && outgoing === null);
        if ((!defaultIncoming && (!(incoming instanceof Array) || incoming.length !== vertices.length)) ||
            (!defaultOutgoing && (!(outgoing instanceof Array) || outgoing.length !== vertices.length))) {
            fail("INVALID_ARGUMENT", "Supply one incoming and outgoing tangent per vertex, or omit the respective tangent array");
        }
        var inTangents = [], outTangents = [];
        for (var i = 0; i < vertices.length; i++) {
            var inTangent = defaultIncoming ? [0, 0] : incoming[i];
            var outTangent = defaultOutgoing ? [0, 0] : outgoing[i];
            if (!validComponents(vertices[i], 2, -Infinity, Infinity) ||
                !validComponents(inTangent, 2, -Infinity, Infinity) ||
                !validComponents(outTangent, 2, -Infinity, Infinity)) {
                fail("INVALID_ARGUMENT", "Vertices and tangent offsets must be finite [x,y] pairs", { vertexIndex: i });
            }
            inTangents.push(inTangent);
            outTangents.push(outTangent);
        }
        shape.vertices = vertices;
        shape.inTangents = inTangents;
        shape.outTangents = outTangents;
        shape.closed = true;
        return shape;
    }

    function outlinePathProperty(prop) {
        if (prop.matchName === "ADBE Vector Shape - Group") return prop.property("ADBE Vector Shape");
        if (prop.matchName === "ADBE Mask Atom") return prop.property("ADBE Mask Shape");
        if (prop.matchName === "ADBE Vector Shape" || prop.matchName === "ADBE Mask Shape") return prop;
        return null;
    }

    function selectedOutlinePath(comp) {
        var active = requireProject().activeItem;
        if (!(active instanceof CompItem) || active.id !== comp.id) {
            fail("OUTLINE_SELECTION_UNAVAILABLE", "Select a Bezier path in the active target composition");
        }
        var selected = comp.selectedProperties, found = null, foundKey;
        for (var i = 0; i < selected.length; i++) {
            var path = outlinePathProperty(selected[i]);
            if (!path) continue;
            var address = selectionProperty(path);
            if (!address) fail("OUTLINE_SELECTION_UNAVAILABLE", "Could not address the selected path");
            var key = address.layerIndex + ":" + JSON.stringify(address.path);
            if (found && key !== foundKey) fail("OUTLINE_SELECTION_AMBIGUOUS", "Select exactly one Bezier shape or mask path");
            found = path;
            foundKey = key;
        }
        if (!found) fail("OUTLINE_SELECTION_UNAVAILABLE", "Select a Bezier shape or mask path");
        return found;
    }

    function outlineTransformValues(group, names, time, dimensions) {
        var values = {};
        for (var i = 0; i < names.length; i++) {
            var name = names[i], prop = group.property(name);
            if (name === "ADBE Position" && prop.dimensionsSeparated) {
                var position = [];
                for (var d = 0; d < dimensions; d++) position.push(prop.getSeparationFollower(d).valueAtTime(time, false));
                values[name] = position;
            } else {
                values[name] = prop.valueAtTime(time, false);
            }
        }
        return values;
    }

    function setOutlineTransform(group, values) {
        for (var name in values) if (values.hasOwnProperty(name)) group.property(name).setValue(values[name]);
    }

    function readSourceOutline(comp, args) {
        var prop;
        if (args.selected === true) {
            prop = selectedOutlinePath(comp);
        } else {
            prop = outlinePathProperty(resolveProperty(resolveLayerArg(comp, args.source), args.source.propertyPath, true));
        }
        if (!prop) fail("OUTLINE_SOURCE_UNSUPPORTED", "Choose a Bezier shape path or mask path value");
        var time = args.time === undefined ? comp.time : args.time;
        var shape = closedOutline(prop.valueAtTime(time, false), true);
        var owner = prop.propertyGroup(prop.propertyDepth);
        var groups = [], parent = prop;
        var vectorNames = ["ADBE Vector Anchor", "ADBE Vector Position", "ADBE Vector Scale",
            "ADBE Vector Skew", "ADBE Vector Skew Axis", "ADBE Vector Rotation"];
        for (var i = 1; i < prop.propertyDepth; i++) {
            parent = parent.propertyGroup(1);
            if (parent.matchName === "ADBE Vector Group") {
                groups.unshift({
                    name: parent.name,
                    transform: outlineTransformValues(parent.property("ADBE Vector Transform Group"), vectorNames, time)
                });
            }
        }
        if (owner.autoOrient === AutoOrientType.ALONG_PATH) {
            fail("OUTLINE_SOURCE_UNSUPPORTED", "Along-path auto-orientation cannot be sampled as a static layer transform");
        }
        var layerNames = ["ADBE Anchor Point", "ADBE Position", "ADBE Scale", "ADBE Rotate Z"];
        if (owner.threeDLayer) layerNames.push("ADBE Orientation", "ADBE Rotate X", "ADBE Rotate Y");
        return {
            shape: shape, groups: groups, parent: owner.parent, threeDLayer: owner.threeDLayer === true, autoOrient: owner.autoOrient,
            transform: outlineTransformValues(owner.property("ADBE Transform Group"), layerNames, time, owner.threeDLayer ? 3 : 2),
            source: selectionProperty(prop), owner: owner, time: time
        };
    }

    function createOutline(comp, args) {
        var supplied = args.path !== undefined, fromSource = args.source !== undefined, selected = args.selected === true;
        var color = args.color === undefined ? [1, 1, 1] : args.color;
        if ((supplied ? 1 : 0) + (fromSource ? 1 : 0) + (selected ? 1 : 0) !== 1 ||
            (args.selected !== undefined && !selected) ||
            (fromSource && (!args.source || typeof args.source !== "object")) ||
            (args.time !== undefined && (supplied || typeof args.time !== "number" || !isFinite(args.time))) ||
            (args.position !== undefined && (!supplied || !validComponents(args.position, 2, -Infinity, Infinity))) ||
            !validComponents(color, 3, 0, 1)) {
            fail("INVALID_ARGUMENT", "Supply one of path, source, or selected:true; time applies to sources and [x,y] position applies to supplied paths");
        }
        var outline = supplied ? { shape: closedOutline(args.path, false), groups: [] } : readSourceOutline(comp, args);
        var layer = comp.layers.addShape();
        try {
            if (args.name !== undefined) layer.name = String(args.name);
            var contents = layer.property("ADBE Root Vectors Group"), group;
            var propertyPath = ["ADBE Root Vectors Group"];
            for (var i = 0; i < outline.groups.length; i++) {
                group = contents.addProperty("ADBE Vector Group");
                group.name = outline.groups[i].name;
                setOutlineTransform(group.property("ADBE Vector Transform Group"), outline.groups[i].transform);
                propertyPath.push(group.propertyIndex, "ADBE Vectors Group");
                contents = group.property("ADBE Vectors Group");
            }
            var pathGroup = contents.addProperty("ADBE Vector Shape - Group");
            propertyPath.push(pathGroup.propertyIndex, "ADBE Vector Shape");
            pathGroup.property("ADBE Vector Shape").setValue(outline.shape);
            var fill = contents.addProperty("ADBE Vector Graphic - Fill").property("ADBE Vector Fill Color");
            fill.setValue([color[0], color[1], color[2], 1]);

            if (supplied) {
                if (args.position !== undefined) layer.property("ADBE Transform Group").property("ADBE Position").setValue(args.position);
            } else {
                layer.threeDLayer = outline.threeDLayer;
                if (outline.parent) layer.setParentWithJump(outline.parent);
                setOutlineTransform(layer.property("ADBE Transform Group"), outline.transform);
                layer.autoOrient = outline.autoOrient;
            }
            var result = layerData(layer, false);
            result.propertyPath = propertyPath;
            result.vertexCount = outline.shape.vertices.length;
            if (!supplied) {
                result.source = outline.source;
                result.source.layerIndex = outline.owner.index;
                result.sampleTime = outline.time;
            }
            return result;
        } catch (error) {
            layer.remove();
            throw error;
        }
    }

    function extrusionRenderer(comp, requested) {
        var advanced = "ADBE Calder", cinema = "ADBE Ernst";
        var active = comp.renderer, available = comp.renderers, wanted = requested;
        function hasRenderer(value) {
            for (var i = 0; i < available.length; i++) if (available[i] === value) return true;
            return false;
        }
        if (wanted === undefined || wanted === "auto") {
            if (active === advanced || active === cinema) return active;
            wanted = hasRenderer(advanced) ? advanced : cinema;
        }
        if (wanted === "advanced") wanted = advanced;
        if (wanted === "cinema4d") wanted = cinema;
        if (!hasRenderer(wanted)) fail("RENDERER_UNAVAILABLE", "Requested extrusion renderer is unavailable", { requested: requested, available: available });
        if (wanted !== advanced && wanted !== cinema) fail("EXTRUSION_RENDERER_UNSUPPORTED", "Extrusion requires Advanced 3D or Cinema 4D", { renderer: wanted });
        return wanted;
    }

    function extrudeLayer(comp, layer, args) {
        if (typeof args.depth !== "number" || !isFinite(args.depth) || args.depth <= 0) {
            fail("INVALID_ARGUMENT", "depth must be a positive finite pixel value");
        }
        if (layer.matchName !== "ADBE Vector Layer" && layer.matchName !== "ADBE Text Layer") {
            fail("EXTRUSION_LAYER_UNSUPPORTED", "Only native shape or text layers can be extruded");
        }
        if (layer.locked) fail("LAYER_LOCKED", "Unlock the layer before editing its geometry");
        var previousRenderer = comp.renderer, was3D = layer.threeDLayer;
        var renderer = extrusionRenderer(comp, args.renderer);
        var depth, previousDepth, wroteDepth = false;
        try {
            if (!was3D) layer.threeDLayer = true;
            // AE refreshes renderer-specific geometry after switching the layer to 3D.
            if (!was3D || renderer !== previousRenderer) comp.renderer = renderer;
            var geometry = layer.property("ADBE Extrsn Options Group");
            depth = geometry && geometry.property("ADBE Extrsn Depth");
            if (comp.renderer !== renderer || !depth) fail("EXTRUSION_UNAVAILABLE", "The renderer did not expose native extrusion depth", { renderer: comp.renderer });
            if (depth.numKeys || depth.expressionEnabled) fail("EXTRUSION_ANIMATED", "Extrusion depth already has keyframes or an enabled expression");
            if (depth.hasMax && args.depth > depth.maxValue) {
                fail("INVALID_ARGUMENT", "depth is above this host's maximum", { max: depth.maxValue });
            }
            previousDepth = depth.value;
            wroteDepth = true;
            depth.setValue(args.depth);
            var observed = depth.value;
            if (Math.abs(observed - args.depth) > Math.max(0.00001, args.depth * 0.000001) || !(observed > 0)) {
                fail("EXTRUSION_DEPTH_MISMATCH", "AE did not retain the requested extrusion depth", { requested: args.depth, actual: observed });
            }
            var result = layerData(layer, false);
            result.renderer = comp.renderer;
            result.previousRenderer = previousRenderer;
            result.depth = observed;
            return result;
        } catch (error) {
            var rollbackErrors = [];
            try {
                if (wroteDepth && depth.value !== previousDepth) depth.setValue(previousDepth);
            } catch (depthError) { rollbackErrors.push("depth: " + depthError); }
            try {
                if (comp.renderer !== previousRenderer) comp.renderer = previousRenderer;
            } catch (rendererError) { rollbackErrors.push("renderer: " + rendererError); }
            try {
                if (layer.threeDLayer !== was3D) layer.threeDLayer = was3D;
            } catch (layerError) { rollbackErrors.push("3D switch: " + layerError); }
            if (rollbackErrors.length) {
                fail("EXTRUSION_ROLLBACK_FAILED", "Extrusion failed and AE could not restore its previous state", {
                    cause: error.mcpCode || "AE_ERROR", message: error.message || String(error), rollbackErrors: rollbackErrors
                });
            }
            throw error;
        }
    }

    function createTwoNodeCamera(comp, args) {
        var target = args.pointOfInterest === undefined ? [comp.width / 2, comp.height / 2, 0] : args.pointOfInterest;
        if (!validComponents(target, 3, -Infinity, Infinity) ||
            (args.position !== undefined && !validComponents(args.position, 3, -Infinity, Infinity)) ||
            (args.zoom !== undefined && (typeof args.zoom !== "number" || !isFinite(args.zoom) || args.zoom <= 0)) ||
            (args.name !== undefined && (typeof args.name !== "string" || !/\S/.test(args.name)))) {
            fail("INVALID_ARGUMENT", "Camera expects a nonblank name, finite [x,y,z] coordinates and positive zoom");
        }
        var name = args.name === undefined ? "Camera" : args.name;
        var camera = comp.layers.addCamera(name, [target[0], target[1]]);
        try {
            camera.autoOrient = AutoOrientType.CAMERA_OR_POINT_OF_INTEREST;
            if (camera.autoOrient !== AutoOrientType.CAMERA_OR_POINT_OF_INTEREST) {
                fail("CAMERA_ORIENT_MISMATCH", "AE did not enable orientation toward the point of interest");
            }
            var transform = camera.property("ADBE Transform Group");
            var point = transform.property("ADBE Anchor Point"), position = transform.property("ADBE Position");
            var zoom = camera.property("ADBE Camera Options Group").property("ADBE Camera Zoom");
            point.setValue(target);
            if (args.position !== undefined) position.setValue(args.position);
            var actualPosition = position.value, actualPoint = point.value;
            if (actualPosition[0] === actualPoint[0] && actualPosition[1] === actualPoint[1] && actualPosition[2] === actualPoint[2]) {
                fail("INVALID_ARGUMENT", "Camera position and point of interest must be distinct");
            }
            if (args.zoom !== undefined) zoom.setValue(args.zoom);
            var result = layerRefInfo(camera);
            result.twoNode = true;
            result.position = actualPosition;
            result.pointOfInterest = actualPoint;
            result.zoom = zoom.value;
            return result;
        } catch (error) {
            camera.remove();
            throw error;
        }
    }

    function hasTemporalEase(key) {
        return key.easeIn !== undefined || key.easeOut !== undefined;
    }

    // AE expects one temporal ease for a spatial vector and one per
    // component for non-spatial TwoD/ThreeD values.
    function temporalEaseDimensions(prop) {
        if (prop.propertyValueType === PropertyValueType.TwoD) return 2;
        if (prop.propertyValueType === PropertyValueType.ThreeD) return 3;
        return 1;
    }

    function validEase(ease, dimensions) {
        if (!(ease instanceof Array) || ease.length !== dimensions) return false;
        for (var n = 0; n < ease.length; n++) {
            var entry = ease[n];
            if (!entry || typeof entry.speed !== "number" || !isFinite(entry.speed) ||
                typeof entry.influence !== "number" || !(entry.influence >= 0.1 && entry.influence <= 100)) return false;
        }
        return true;
    }

    function validateKeys(keys, prop) {
        if (!(keys instanceof Array)) fail("INVALID_ARGUMENT", "keyframes must be an array");
        for (var n = 0; n < keys.length; n++) {
            var k = keys[n];
            if (!k || k.time === null || !isFinite(Number(k.time)) || k.value === undefined)
                fail("INVALID_ARGUMENT", "Invalid keyframe at index " + n);
            if (!hasTemporalEase(k)) continue;
            var dimensions = temporalEaseDimensions(prop);
            if (!validEase(k.easeIn, dimensions) || !validEase(k.easeOut, dimensions) ||
                (k.inInterpolation !== undefined && k.inInterpolation !== "BEZIER") ||
                (k.outInterpolation !== undefined && k.outInterpolation !== "BEZIER")) {
                fail("INVALID_TEMPORAL_EASE", "Each side must contain " + dimensions + " ease entries and use BEZIER interpolation", { keyframeIndex: n, dimensions: dimensions, executed: false });
            }
            if (typeof KeyframeEase !== "function" || typeof prop.setTemporalEaseAtKey !== "function" ||
                typeof prop.setTemporalAutoBezierAtKey !== "function" || typeof prop.setTemporalContinuousAtKey !== "function" ||
                (typeof prop.isInterpolationTypeValid === "function" && !prop.isInterpolationTypeValid(KeyframeInterpolationType.BEZIER))) {
                fail("TEMPORAL_EASE_UNAVAILABLE", "The property does not support Bezier temporal ease", { keyframeIndex: n, executed: false });
            }
        }
    }

    function interpolationType(name) {
        if (name === "HOLD") return KeyframeInterpolationType.HOLD;
        if (name === "BEZIER") return KeyframeInterpolationType.BEZIER;
        return KeyframeInterpolationType.LINEAR;
    }

    function makeTemporalEases(ease) {
        var out = [];
        for (var n = 0; n < ease.length; n++) out.push(new KeyframeEase(ease[n].speed, ease[n].influence));
        return out;
    }

    function setPropertyKeyframe(prop, key, useInterpolation) {
        var time = Number(key.time), eased = hasTemporalEase(key);
        setPropertyValue(prop, key.value, time);
        if (!eased && !(useInterpolation && (key.inInterpolation || key.outInterpolation))) return;
        var index = prop.nearestKeyIndex(time);
        var fallback = eased ? "BEZIER" : "LINEAR";
        prop.setInterpolationTypeAtKey(index, interpolationType(key.inInterpolation || fallback), interpolationType(key.outInterpolation || fallback));
        if (!eased) return;
        prop.setTemporalAutoBezierAtKey(index, false);
        prop.setTemporalContinuousAtKey(index, false);
        prop.setTemporalEaseAtKey(index, makeTemporalEases(key.easeIn), makeTemporalEases(key.easeOut));
    }

    function temporalEaseData(ease) {
        var entries = [];
        for (var n = 0; n < ease.length; n++) entries.push({ speed: ease[n].speed, influence: ease[n].influence });
        return entries;
    }

    function validateDropdownControl(control, detail) {
        var items = control.items, selected = control.value, seen = {};
        if (!(items instanceof Array) || typeof selected !== "number" || selected !== Math.floor(selected) ||
            selected < 1 || selected > items.length || items[selected - 1] === "(-") {
            fail("INVALID_ARGUMENT", "Dropdown control requires items and a selectable one-based value", detail);
        }
        for (var i = 0; i < items.length; i++) {
            var label = items[i], key = "$" + label;
            if (typeof label !== "string" || !/\S/.test(label) || /[|\\]/.test(label) || seen[key]) {
                fail("INVALID_ARGUMENT", "Dropdown items must be unique nonblank strings without pipes or backslashes", detail);
            }
            seen[key] = true;
        }
    }

    function dropdownItemsReadback(menu, requested) {
        var labels = null;
        // The getter was introduced in AE 26. Older hosts can still write items.
        try { labels = menu.propertyParameters; } catch (_) { }
        if (!labels) return false;
        if (labels.length !== requested.length) fail("DROPDOWN_ITEMS_MISMATCH", "AE returned a different number of dropdown items");
        for (var n = 0; n < labels.length; n++) {
            if (labels[n] !== requested[n]) fail("DROPDOWN_ITEMS_MISMATCH", "AE could not preserve a dropdown label on this host", { itemIndex: n + 1 });
        }
        return true;
    }

    function isReadOperation(operation) {
        return operation === "project.info" || operation === "project.items" || operation === "comp.list" || operation === "comp.get" || operation === "layer.list" || operation === "property.get" || operation === "render.queue"
            || operation === "effect.list" || operation === "preset.find" || operation === "marker.list"
            || operation === "project.fingerprint" || operation === "selection.get" || operation === "frame.preview";
    }

    // v0.2 helpers. Effect/preset/marker API shapes are verified against
    // ConformLabs/surehand-mcp (MIT) server/src/tools/{effects,comp}.ts:
    //   "ADBE Effect Parade" + canAddProperty/addProperty, layer.applyPreset(File),
    //   comp.markerProperty / layer.property("ADBE Marker") + new MarkerValue().
    function resolveEffect(parade, ref) {
        var candidate, i;
        if (typeof ref === "number") {
            candidate = parade.property(ref);
            if (candidate) return candidate;
        } else {
            var wanted = String(ref);
            candidate = parade.property(wanted);
            if (candidate) return candidate;
            for (i = 1; i <= parade.numProperties; i++) {
                candidate = parade.property(i);
                if (candidate && (candidate.name === wanted || candidate.matchName === wanted)) return candidate;
            }
        }
        fail("EFFECT_NOT_FOUND", "Effect not found on this layer: " + ref);
    }

    // S4/T4-2: common effect sub-property aliases (English display names +
    // zh_CN names as \uXXXX escapes so this file stays ASCII-only). Keys are
    // lower-cased; values are AE locale-independent English display names.
    var EFFECT_PARAM_ALIASES = {
        "birth rate": "Birth Rate",
        "\u4ea7\u751f\u7387": "Birth Rate",
        "\u51fa\u751f\u7387": "Birth Rate",
        "opacity": "Opacity",
        "\u4e0d\u900f\u660e\u5ea6": "Opacity",
        "size": "Size",
        "\u5927\u5c0f": "Size"
    };

    // Single source of truth for effect sub-property lookup. Both the plain
    // value path and the time-based keyframes path go through here, so they
    // share the exact same alias + name/matchName resolution (no drift).
    function resolveEffectParam(fx, key) {
        var label = String(key);
        var lk = label.toLowerCase();
        var alias = EFFECT_PARAM_ALIASES.hasOwnProperty(lk) ? EFFECT_PARAM_ALIASES[lk] : null;
        var sub = /^\d+$/.test(label) ? fx.property(Number(label)) : fx.property(label);
        if (!sub && alias) sub = fx.property(alias);
        if (!sub) for (var si = 1; si <= fx.numProperties; si++) {
            var cand = fx.property(si);
            if (cand && (cand.name === label || cand.matchName === label
                || (alias && (cand.name === alias || cand.matchName === alias)))) { sub = cand; break; }
        }
        if (!sub) fail("EFFECT_PARAM_NOT_FOUND", "Effect parameter not found: " + label);
        return sub;
    }

    function markerProperty(comp, args) {
        var hasLayerRef = (args.layer !== undefined && args.layer !== null)
            || (args.layerIndex !== undefined && args.layerIndex !== null);
        var mp = hasLayerRef
            ? resolveLayerArg(comp, args).property("ADBE Marker")
            : comp.markerProperty;
        if (!mp) fail("MARKER_PROPERTY_MISSING", "Marker property is unavailable on this target");
        return mp;
    }

    // A reference to the project root survives ordinary edits, but AE invalidates
    // it on project close. Do not use revision/dirty/selection as identity.
    function projectContext() {
        var project = app.project;
        if (!project) { $._aeMcp._anchor = null; return null; }
        var path = project.file ? String(project.file.fsName) : null;
        var old = $._aeMcp._anchor, root = project.rootFolder || project;
        var same = false;
        try { same = !!old && old.root === root; } catch (stale) { same = false; }
        if (!same && old && old.folder && typeof isValid === "function") {
            // Some hosts return a fresh wrapper for the same native item.
            try { same = isValid(old.root) === true; } catch (gone) { same = false; }
        }
        if (!same) {
            $._aeMcp._anchor = { root: root, folder: !!project.rootFolder,
                token: String(new Date().getTime()) + "-" + String(Math.random()).slice(2) };
        }
        return { path: path, token: $._aeMcp._anchor.token };
    }

    function matchesProject(expected, current) {
        if (!current) return false;
        if (expected.token === undefined) return false;
        // The first ordinary Save gives the same untitled project a file name.
        return expected.token === current.token && expected.path === current.path;
    }

    // ES3 canonical JSON. Object order is irrelevant, array order is significant.
    function canonical(value) {
        if (value === null || typeof value !== "object") return JSON.stringify(value);
        var i, k, keys = [], parts = [];
        if (value instanceof Array) {
            for (i = 0; i < value.length; i++) parts.push(canonical(value[i]));
            return "[" + parts.join(",") + "]";
        }
        for (k in value) if (Object.prototype.hasOwnProperty.call(value, k)) keys.push(k);
        keys.sort();
        for (i = 0; i < keys.length; i++) parts.push(JSON.stringify(keys[i]) + ":" + canonical(value[keys[i]]));
        return "{" + parts.join(",") + "}";
    }

    function readBatch(commands) {
        if (!(commands instanceof Array) || !commands.length) return false;
        for (var n = 0; n < commands.length; n++) {
            if (!commands[n] || !isReadOperation(commands[n].operation)) return false;
        }
        return true;
    }
    $._aeMcp.isReadCommand = function (cmd) {
        return !!cmd && (isReadOperation(cmd.operation) ||
            (cmd.operation === "batch.execute" && cmd.args && readBatch(cmd.args.commands)));
    };

    function targetFolder(id) {
        if (id === undefined || id === null) return null;
        var folder = findItem(id);
        if (!(folder instanceof FolderItem)) fail("NOT_A_FOLDER", "parentFolderId is not a folder");
        return folder;
    }

    function isModelPath(path) {
        return typeof path === "string" && /\.(glb|gltf|obj|fbx)$/i.test(path);
    }

    function isModelFootage(item) {
        try { return item instanceof FootageItem && item.file && isModelPath(item.file.fsName); }
        catch (_) { return false; }
    }

    function isNativeModelLayer(layer) {
        return layer.matchName === "ADBE 3D Model Layer" ||
            (typeof ThreeDModelLayer !== "undefined" && layer instanceof ThreeDModelLayer);
    }

    function replaceLayerSource(comp, layer, args) {
        var requested = args.itemId, expected = args.expectedSourceId;
        if ((typeof requested !== "number" && typeof requested !== "string") ||
            !isFinite(Number(requested)) || Number(requested) < 1 || Number(requested) !== Math.floor(Number(requested))) {
            fail("INVALID_ARGUMENT", "itemId must be a positive integer", { executed: false });
        }
        if (expected !== undefined && ((typeof expected !== "number" && typeof expected !== "string") ||
            !isFinite(Number(expected)) || Number(expected) < 1 || Number(expected) !== Math.floor(Number(expected)))) {
            fail("INVALID_ARGUMENT", "expectedSourceId must be a positive integer", { executed: false });
        }
        if (args.fixExpressions !== undefined && typeof args.fixExpressions !== "boolean") {
            fail("INVALID_ARGUMENT", "fixExpressions must be a boolean", { executed: false });
        }
        var prior = null;
        try { prior = layer.source; } catch (_) { }
        if (!prior || layer.nullLayer === true || typeof layer.replaceSource !== "function") {
            fail("LAYER_SOURCE_UNSUPPORTED", "Only source-backed footage, precomposition and supported native model layers can change source",
                { compId: comp.id, layerId: layerIdOf(layer), executed: false });
        }
        var previousSourceId = prior.id, requestedSourceId = Number(requested);
        var details = { compId: comp.id, layerId: layerIdOf(layer), previousSourceId: previousSourceId,
            requestedSourceId: requestedSourceId, sourceId: previousSourceId, executed: false };
        if (expected !== undefined && previousSourceId !== Number(expected)) {
            details.expectedSourceId = Number(expected);
            fail("LAYER_SOURCE_CHANGED", "The layer source changed since it was read. Read the layer again before replacing its source.", details);
        }
        var originalMatchName = layer.matchName;
        var nativeModel = isNativeModelLayer(layer);
        var changed = requestedSourceId !== previousSourceId;
        if (changed) {
            if (layer.locked === true) fail("LAYER_LOCKED", "Unlock the layer before replacing its source", details);
            var replacement = findItem(requestedSourceId);
            if (!(replacement instanceof CompItem) && !(replacement instanceof FootageItem)) {
                fail("INVALID_LAYER_SOURCE", "The replacement item must be footage or a precomposition", details);
            }
            if (requestedSourceId === comp.id) {
                fail("LAYER_SOURCE_RECURSION", "A layer cannot use its containing composition as its source", details);
            }
            if (nativeModel && !isModelFootage(replacement)) {
                fail("INVALID_LAYER_SOURCE", "A native model layer requires a model footage item (GLB, GLTF, OBJ or FBX)", details);
            }
            // ExtendScript replaceSource has no return value. In particular an AE
            // model layer can continue to report the previous source after the call.
            details.executed = true;
            var hostError = null;
            try { layer.replaceSource(replacement, args.fixExpressions === true); }
            catch (err) { hostError = err.message || String(err); }
            details.sourceId = null;
            try { var observed = layer.source; if (observed) details.sourceId = observed.id; } catch (_) { }
            try { details.matchName = layer.matchName; } catch (_) { details.matchName = null; }
            if (hostError) {
                details.hostError = hostError;
                details.executionUncertain = true;
                fail("LAYER_SOURCE_REPLACE_FAILED", "After Effects rejected the in-place source replacement. Read back the layer before retrying.", details);
            }
            if (details.sourceId !== requestedSourceId || layerIdOf(layer) !== details.layerId ||
                details.matchName !== originalMatchName) {
                details.executionUncertain = true;
                fail("LAYER_SOURCE_REPLACE_UNVERIFIED", "After Effects did not confirm the requested source on the original layer. Read back the layer before trying another method.", details);
            }
        }
        var receipt = layerData(layer, false);
        receipt.previousSourceId = previousSourceId;
        receipt.replaced = changed;
        receipt.native3D = nativeModel;
        return receipt;
    }

    function requireAdvanced3D(comp) {
        if (comp.renderer === "ADBE Calder") return;
        var available = comp.renderers || [];
        for (var i = 0; i < available.length; i++) if (available[i] === "ADBE Calder") return;
        fail("NATIVE_3D_RENDERER_UNAVAILABLE", "Native model layers require the Advanced 3D renderer",
            { compId: comp.id, executed: false });
    }

    function placeNative3D(comp, item, duration, removeOnFailure, parentFolder) {
        var layer = null, previousRenderer = comp.renderer, itemId = item.id;
        try {
            layer = duration ? comp.layers.add(item, Number(duration)) : comp.layers.add(item);
            if (!isNativeModelLayer(layer)) {
                fail("NATIVE_3D_IMPORTER_REQUIRED",
                    "After Effects returned regular footage. Choose the native 3D model format in File > Import > File, then pass the imported item ID to layer.addItem.",
                    { matchName: layer.matchName });
            }
            if (comp.renderer !== "ADBE Calder") comp.renderer = "ADBE Calder";
            if (comp.renderer !== "ADBE Calder") fail("NATIVE_3D_RENDERER_UNAVAILABLE", "AE did not activate Advanced 3D");
            if (parentFolder) item.parentFolder = parentFolder;
            return layer;
        } catch (error) {
            var details = error.mcpDetails || {};
            var cleanup = [];
            if (layer) try { layer.remove(); } catch (_) { cleanup.push("layer"); }
            try {
                if (comp.renderer !== previousRenderer) comp.renderer = previousRenderer;
                if (comp.renderer !== previousRenderer) cleanup.push("renderer");
            } catch (_) { cleanup.push("renderer"); }
            if (removeOnFailure) try { item.remove(); } catch (_) { cleanup.push("item"); }
            details.compId = comp.id;
            details.itemId = itemId;
            details.cleanupFailed = cleanup;
            fail(error.mcpCode || "NATIVE_3D_PLACEMENT_FAILED", error.message || String(error), details);
        }
    }

    function rememberIdempotent(key, payload) {
        if (!$._aeMcp._idem) $._aeMcp._idem = { keys: [], payloads: [] };
        var store = $._aeMcp._idem;
        store.keys.push(String(key));
        store.payloads.push(payload);
        while (store.keys.length > IDEM_LIMIT) { store.keys.shift(); store.payloads.shift(); }
    }

    function replayIdempotent(key) {
        var store = $._aeMcp._idem;
        if (!store) return null;
        for (var i = 0; i < store.keys.length; i++) {
            if (store.keys[i] === String(key)) return store.payloads[i];
        }
        return null;
    }

    // Cheap structural fingerprint used to confirm an atomic rollback restored
    // the project shape (items, layers, effects, keyframe counts). Not a deep diff.
    function fingerprint() {
        if (!app.project) return "";
        var p = app.project, parts = [p.numItems];
        for (var a = 1; a <= p.numItems; a++) {
            var it = p.item(a); parts.push(it.id + ":" + it.name);
            if (it instanceof CompItem) for (var b = 1; b <= it.numLayers; b++) {
                var ly = it.layer(b), fxp = ly.property("ADBE Effect Parade"), tr = ly.property("ADBE Transform Group"), keys = 0;
                if (tr) for (var c = 1; c <= tr.numProperties; c++) { var tp = tr.property(c); if (tp && tp.numKeys) keys += tp.numKeys; }
                parts.push(ly.name + "/" + (fxp ? fxp.numProperties : 0) + "/" + keys + "/" + (ly.adjustmentLayer ? 1 : 0));
            }
        }
        return parts.join("|");
    }

    // Rendering and project replacement may invalidate an open AE undo group.
    function outsideUndo(operation, args) {
        return operation === "render.start" || operation === "project.revert" ||
            (operation === "project.importFile" && /\.(aepx?|aet)\s*$/i.test(String(args && args.path)));
    }

    // Exact wire operations; registry parity is regression-tested.
    var supportedWireOps = ["project.info", "selection.get", "project.items", "project.save", "project.importFile", "comp.list", "comp.get", "comp.create", "comp.update", "layer.list", "layer.createText", "layer.createSolid", "layer.addItem", "layer.replaceSource", "layer.update", "layer.duplicate", "layer.delete", "property.get", "property.set", "property.keyframes", "property.expression", "render.queue", "render.add", "render.start", "frame.preview", "batch.execute", "script.execute", "effect.list", "effect.add", "effect.remove", "effect.setParam", "preset.find", "preset.apply", "marker.list", "marker.add", "item.update", "folder.create", "project.revert", "project.fingerprint", "layer.createShape", "layer.createOutline", "layer.extrude", "layer.createCamera", "motion.rig", "property.bake"];
    function supportedWireOp(op) { for (var k = 0; k < supportedWireOps.length; k++) if (supportedWireOps[k] === op) return true; return false; }
    function execute(operation, args, insideBatch) {
        args = args || {};
        if (operation === "script.execute" && /\b(beginUndoGroup|endUndoGroup|newProject|evalFile)\b|\bapp\s*\.\s*open\s*\(|\.\s*(render|close|importFile)\s*\(/.test(String(args.script))) {
            fail("UNSAFE_UNDO_SCRIPT", "Use dedicated operations for rendering, imports and project changes. Toolkit owns the undo group.", { executed: false });
        }
        var grouped = !insideBatch && !isReadOperation(operation) && operation !== "batch.execute" &&
            operation !== "project.save" && !outsideUndo(operation, args);
        if (grouped) app.beginUndoGroup(operation === "script.execute" ? String(args.undoGroupName || "MCP Script") : "MCP: " + operation);
        try { return executeCore(operation, args, insideBatch); }
        finally { if (grouped) app.endUndoGroup(); }
    }

    // v0.2.2: suppress SCRIPT-ERROR dialogs while an operation runs, always paired
    // with endSuppressDialogs in finally. This does NOT stop other modal dialogs
    // (e.g. missing-font / crash-repair); those are detected externally (core/src/dialog.ts).
    // Tolerates AE versions where the API is absent. Only applied at the top-level
    // dispatch entry (not for nested batch sub-ops), so begin/end are always balanced.
    function executeSuppressed(operation, args) {
        var suppressed = false;
        try {
            if (typeof app.beginSuppressDialogs === "function") { app.beginSuppressDialogs(); suppressed = true; }
        } catch (e) { suppressed = false; }
        try { return execute(operation, args, false); }
        finally {
            if (suppressed) { try { app.endSuppressDialogs(false); } catch (e2) { /* never mask the real result */ } }
        }
    }

    function executeCore(operation, args, insideBatch) {
        var project, comp, layer, prop, item, i, result;
        if (operation === "selection.get") return getSelection();
        if (operation === "project.info") {
            project = requireProject();
            var activeItem = project.activeItem;
            return {
                app: describeHost(activeItem),
                file: project.file ? project.file.fsName : null, dirty: project.dirty,
                numItems: project.numItems, bitsPerChannel: project.bitsPerChannel,
                activeItem: activeItem ? itemData(activeItem) : null,
                selection: (function () { var a = []; for (var s = 0; s < project.selection.length; s++) a.push(itemData(project.selection[s])); return a; })(),
                renderQueueItems: project.renderQueue.numItems, extensionVersion: VERSION
            };
        }
        if (operation === "project.items") {
            project = requireProject(); result = []; var query = args.query ? String(args.query).toLowerCase() : ""; var wanted = args.type || "all"; var parent = args.parentId ? Number(args.parentId) : null;
            // P2-a: the old loop stopped as soon as `limit` items were found, so a
            // caller had NO way to tell that 274 of 774 items were silently dropped.
            // Walk ALL matching items to compute the true total, but keep the
            // default return value an ARRAY for backwards compatibility with
            // headless-e2e H8, headless-save-e2e A5/B5 and live-e2e E11.
            // Pass args.meta=true to get {items,total,offset,limit,returned,
            // truncated,nextOffset,offsetOutOfRange}. args.offset enables paging.
            var lim = Number(args.limit || 500); if (!(lim > 0)) lim = 500;
            var off = Number(args.offset || 0); if (!(off > 0)) off = 0;
            var wantMeta = args.meta === true;
            var matched = 0;
            for (i = 1; i <= project.numItems; i++) {
                item = project.item(i); if (wanted !== "all" && itemType(item) !== wanted) continue;
                if (query && item.name.toLowerCase().indexOf(query) < 0) continue;
                if (parent !== null) {
                    if (args.recursive === false && (!item.parentFolder || item.parentFolder.id !== parent)) continue;
                    if (args.recursive !== false) { var folder = item.parentFolder, found = false; while (folder) { if (folder.id === parent) { found = true; break; } if (folder === project.rootFolder) break; folder = folder.parentFolder; } if (!found) continue; }
                }
                matched += 1;
                if (matched <= off) continue;
                if (result.length < lim) result.push(itemData(item));
            }
            if (!wantMeta) return result;
            var hasMore = (off + result.length) < matched;
            return { items: result, total: matched, offset: off, limit: lim,
                returned: result.length, truncated: hasMore,
                nextOffset: hasMore ? off + result.length : null,
                offsetOutOfRange: matched > 0 && off >= matched };
        }
        if (operation === "project.save") {
            project = requireProject();
            if (args.path) project.save(new File(String(args.path))); else { if (!project.file) fail("PATH_REQUIRED", "Unsaved projects require an absolute save path"); project.save(); }
            return { saved: true, path: project.file ? project.file.fsName : null };
        }
        if (operation === "project.importFile") {
            project = requireProject(); var file = new File(String(args.path)); if (!file.exists) fail("FILE_NOT_FOUND", "Import file does not exist: " + args.path);
            var options = new ImportOptions(file); options.sequence = args.sequence === true; options.forceAlphabetical = args.forceAlphabetical === true;
            var pf = targetFolder(args.parentFolderId);
            var importComp = args.compId !== undefined && args.compId !== null && args.addToComp !== false ? findComp(args.compId) : null;
            var modelPath = isModelPath(file.fsName);
            if (args.requireNative3D !== undefined && typeof args.requireNative3D !== "boolean")
                fail("INVALID_ARGUMENT", "requireNative3D must be a boolean");
            if (args.requireNative3D === true && (!modelPath || !importComp))
                fail("INVALID_ARGUMENT", "requireNative3D needs a GLB, GLTF, OBJ or FBX path and a compId with addToComp enabled");
            var verifyModel = modelPath && importComp && args.requireNative3D !== false;
            if (verifyModel) {
                if (options.sequence || options.forceAlphabetical)
                    fail("INVALID_ARGUMENT", "Native 3D model import does not support sequence or forceAlphabetical");
                requireAdvanced3D(importComp);
            }
            var rendererBeforeImport = verifyModel ? importComp.renderer : null;
            item = project.importFile(options);
            var addedLayer = verifyModel ? placeNative3D(importComp, item, null, true, pf) : null;
            if (pf && !verifyModel) item.parentFolder = pf;
            var importResult = itemData(item);
            // S4/T5-1: product default is live/GUI mode. Optionally place the
            // imported item on a comp (compId, addToComp defaults true), then
            // ONLY in live mode try to turn vector footage into a shape layer.
            if (importComp) {
                if (!addedLayer) addedLayer = importComp.layers.add(item);
                importResult.layerIndex = addedLayer.index;
                importResult.layerId = layerIdOf(addedLayer);
                importResult.layerName = addedLayer.name;
                importResult.matchName = addedLayer.matchName;
            }
            if (verifyModel) {
                importResult.native3D = true;
                importResult.renderer = importComp.renderer;
                importResult.previousRenderer = rendererBeforeImport;
            } else if (modelPath && !importComp && args.requireNative3D !== false) {
                importResult.native3D = null;
                importResult.warning = "NATIVE_3D_IMPORT_UNVERIFIED: use layer.addItem to verify that the footage creates a native model layer.";
            }
            importResult.convertedToShapes = false;
            importResult.shapeLayer = addedLayer ? addedLayer.matchName === "ADBE Vector Layer" : false;
            var importPathLower = String(args.path).toLowerCase();
            var isVector = /\.svg$/.test(importPathLower) || /\.ai$/.test(importPathLower)
                || /\.eps$/.test(importPathLower) || /\.psd$/.test(importPathLower);
            var wantConvert = args.convertToShapes !== false && isVector;
            if (wantConvert) {
                if (isHeadless()) {
                    // -noui has NO GUI menu commands: IMPORT ONLY, then warn.
                    importResult.warning = "HEADLESS_IMPORT_ONLY: vector-to-shape conversion is skipped in headless mode; open AE GUI to convert.";
                } else if (!addedLayer) {
                    importResult.warning = "SHAPE_CONVERSION_SKIPPED: pass compId to place the item on a layer before converting to shapes.";
                } else {
                    // Whole conversion is best-effort: a missing command id or
                    // any thrown error must NEVER fail the import itself.
                    try {
                        var shapeCmd = app.findMenuCommandId("Create Shapes from Vector Layer");
                        if (!shapeCmd) throw new Error("Create Shapes from Vector Layer menu command id not found");
                        var sel = importComp.selectedLayers, si2;
                        if (sel) for (si2 = 0; si2 < sel.length; si2++) sel[si2].selected = false;
                        addedLayer.selected = true;
                        app.executeCommand(shapeCmd);
                        importResult.convertedToShapes = true;
                        var afterLayer = importComp.layer(addedLayer.index) || addedLayer;
                        importResult.matchName = afterLayer.matchName;
                        importResult.layerName = afterLayer.name;
                        importResult.shapeLayer = afterLayer.matchName === "ADBE Vector Layer";
                    } catch (convErr) {
                        importResult.convertedToShapes = false;
                        importResult.warning = "SHAPE_CONVERSION_FAILED: " + String(convErr && convErr.message ? convErr.message : convErr);
                    }
                }
            }
            return importResult;
        }
        if (operation === "comp.list") {
            project = requireProject(); result = []; var compQuery = args.query ? String(args.query).toLowerCase() : "";
            for (i = 1; i <= project.numItems && result.length < Number(args.limit || 500); i++) { item = project.item(i); if (item instanceof CompItem && (!compQuery || item.name.toLowerCase().indexOf(compQuery) >= 0)) result.push(itemData(item)); }
            return result;
        }
        if (operation === "comp.get") {
            comp = findComp(args.compId); result = itemData(comp); result.pixelAspect = comp.pixelAspect; result.bgColor = normalize(comp.bgColor); result.workAreaStart = comp.workAreaStart; result.workAreaDuration = comp.workAreaDuration; result.displayStartTime = comp.displayStartTime; result.renderer = comp.renderer;
            // Newer hosts expose the exact display frame origin; older hosts
            // can derive it from the time origin. It is not the sample time.
            try { result.displayStartFrame = comp.displayStartFrame; } catch (_oldPreviewHost) {}
            result.renderers = normalize(comp.renderers);
            if (args.includeLayers !== false) { result.layers = []; for (i = 1; i <= comp.numLayers; i++) result.layers.push(layerData(comp.layer(i), false)); }
            return result;
        }
        if (operation === "comp.create") {
            project = requireProject(); var parentFolder = targetFolder(args.parentFolderId);
            comp = project.items.addComp(String(args.name), Number(args.width), Number(args.height), Number(args.pixelAspect || 1), Number(args.duration), Number(args.frameRate));
            if (parentFolder) comp.parentFolder = parentFolder;
            return itemData(comp);
        }
        if (operation === "comp.update") {
            comp = findComp(args.compId); var fields = ["name", "width", "height", "pixelAspect", "duration", "frameRate", "bgColor", "workAreaStart", "workAreaDuration", "displayStartTime", "renderer"];
            for (i = 0; i < fields.length; i++) if (args[fields[i]] !== undefined) comp[fields[i]] = args[fields[i]];
            return executeCore("comp.get", { compId: comp.id, includeLayers: false }, true);
        }
        if (operation === "layer.list") {
            return listCompLayers(findComp(args.compId), args);
        }
        if (operation === "layer.createText") {
            comp = findComp(args.compId); layer = comp.layers.addText(String(args.text)); if (args.name !== undefined) layer.name = args.name;
            var textProp = layer.property("ADBE Text Properties").property("ADBE Text Document"); var doc = textProp.value;
            if (args.font !== undefined) doc.font = args.font; if (args.fontSize !== undefined) doc.fontSize = Number(args.fontSize); if (args.fillColor !== undefined) { doc.fillColor = args.fillColor; doc.applyFill = true; } textProp.setValue(doc);
            if (args.position) layer.property("ADBE Transform Group").property("ADBE Position").setValue(args.position);
            if (args.duration) layer.outPoint = Math.min(comp.duration, layer.inPoint + Number(args.duration)); return layerData(layer, false);
        }
        if (operation === "layer.createShape") {
            comp = findComp(args.compId);
            var ellipse = args.shape === "ellipse";
            var shapeSize = args.size, shapeColor = args.color, shapePos = args.position;
            if ((!ellipse && args.shape !== "rectangle") || !validComponents(shapeSize, 2, 0, Infinity) || !shapeSize[0] || !shapeSize[1] ||
                !validComponents(shapeColor, 3, 0, 1) ||
                (shapePos !== undefined && !validComponents(shapePos, 2, -Infinity, Infinity)) ||
                (args.roundness !== undefined && (ellipse || !validComponents([args.roundness], 1, 0, Infinity)))) {
                fail("INVALID_ARGUMENT", "Expected ellipse/rectangle, positive size, RGB color, optional position and rectangle roundness");
            }
            layer = comp.layers.addShape();
            try {
                if (args.name !== undefined) layer.name = String(args.name);
                var shapeGroup = layer.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
                var vectors = shapeGroup.property("ADBE Vectors Group");
                if (ellipse) {
                    vectors.addProperty("ADBE Vector Shape - Ellipse").property("ADBE Vector Ellipse Size").setValue(shapeSize);
                } else {
                    var geometry = vectors.addProperty("ADBE Vector Shape - Rect");
                    geometry.property("ADBE Vector Rect Size").setValue(shapeSize);
                }
                if (args.roundness !== undefined) geometry.property("ADBE Vector Rect Roundness").setValue(args.roundness);
                var paint = vectors.addProperty("ADBE Vector Graphic - Fill");
                paint.property("ADBE Vector Fill Color").setValue([shapeColor[0], shapeColor[1], shapeColor[2], 1]);
                if (shapePos) layer.property("ADBE Transform Group").property("ADBE Position").setValue(shapePos);
                result = layerData(layer, false);
                result.geometry = vectors.property(1).matchName;
                if (result.geometry !== (ellipse ? "ADBE Vector Shape - Ellipse" : "ADBE Vector Shape - Rect")) {
                    fail("SHAPE_TYPE_MISMATCH", "AE created unexpected geometry", { requested: args.shape, actual: result.geometry });
                }
                return result;
            } catch (shapeError) {
                layer.remove();
                throw shapeError;
            }
        }
        if (operation === "layer.createOutline") return createOutline(findComp(args.compId), args);
        if (operation === "layer.extrude") {
            comp = findComp(args.compId);
            return extrudeLayer(comp, resolveLayerArg(comp, args), args);
        }
        if (operation === "layer.createCamera") return createTwoNodeCamera(findComp(args.compId), args);
        if (operation === "layer.createSolid") {
            comp = findComp(args.compId); layer = comp.layers.addSolid(args.color || [0, 0, 0], args.name ? String(args.name) : "Solid", Math.round(Number(args.width || comp.width)), Math.round(Number(args.height || comp.height)), Number(args.pixelAspect || comp.pixelAspect || 1), args.duration ? Number(args.duration) : comp.duration); return layerData(layer, false);
        }
        if (operation === "layer.addItem") {
            comp = findComp(args.compId);
            item = findItem(args.itemId);
            if (item instanceof FolderItem) fail("INVALID_LAYER_SOURCE", "Folders cannot be added as layers");
            if (args.requireNative3D !== undefined && typeof args.requireNative3D !== "boolean")
                fail("INVALID_ARGUMENT", "requireNative3D must be a boolean");
            if (args.requireNative3D !== false && (args.requireNative3D === true || isModelFootage(item))) {
                requireAdvanced3D(comp);
                var rendererBeforeAdd = comp.renderer;
                layer = placeNative3D(comp, item, args.duration, false);
                result = layerData(layer, false);
                result.native3D = true;
                result.renderer = comp.renderer;
                result.previousRenderer = rendererBeforeAdd;
                return result;
            }
            layer = args.duration ? comp.layers.add(item, Number(args.duration)) : comp.layers.add(item);
            return layerData(layer, false);
        }
        if (operation === "layer.replaceSource") {
            comp = findComp(args.compId);
            return replaceLayerSource(comp, resolveLayerArg(comp, args), args);
        }
        if (operation === "layer.update") {
            comp = findComp(args.compId); layer = resolveLayerArg(comp, args); var layerFields = ["name", "startTime", "inPoint", "outPoint", "stretch", "enabled", "solo", "shy", "locked", "threeDLayer", "motionBlur", "adjustmentLayer", "guideLayer", "label"];
            var newParent = null, blend;
            if (args.parentLayerIndex !== undefined && Number(args.parentLayerIndex) !== 0) {
                newParent = findLayer(comp, args.parentLayerIndex);
                if (newParent.index === layer.index) fail("INVALID_PARENT", "A layer cannot parent itself");
            }
            if (args.blendingMode !== undefined) {
                blend = BlendingMode[String(args.blendingMode).toUpperCase()];
                if (blend === undefined) fail("INVALID_BLENDING_MODE", "Unknown blending mode: " + args.blendingMode);
            }
            for (i = 0; i < layerFields.length; i++) if (args[layerFields[i]] !== undefined) layer[layerFields[i]] = args[layerFields[i]];
            if (args.parentLayerIndex !== undefined) layer.parent = newParent;
            if (args.blendingMode !== undefined) layer.blendingMode = blend;
            return layerData(layer, false);
        }
        if (operation === "layer.duplicate") {
            comp = findComp(args.compId); layer = resolveLayerArg(comp, args).duplicate(); if (args.name !== undefined) layer.name = args.name;
            if (args.moveToIndex !== undefined) { var target = findLayer(comp, Math.min(Number(args.moveToIndex), comp.numLayers)); if (target !== layer) layer.moveBefore(target); }
            return layerData(layer, false);
        }
        if (operation === "layer.delete") { comp = findComp(args.compId); layer = resolveLayerArg(comp, args); var removed = layerData(layer, false); layer.remove(); return { removed: removed }; }
        if (operation === "property.get") {
            comp = findComp(args.compId); layer = resolveLayerArg(comp, args);
            var readSegments = [], wantsTree = args.tree !== undefined && args.tree !== false;
            prop = resolveProperty(layer, args.propertyPath, wantsTree, readSegments);
            if (wantsTree) return propertyTree(prop, layer, readSegments, args.tree);
            var readTime = args.time !== undefined ? Number(args.time) : comp.time;
            var rawValue = args.time !== undefined ? prop.valueAtTime(readTime, false) : prop.value;
            result = attachPropertyPath(propertySummary(prop), readSegments);
            result.value = normalize(rawValue);
            var dimensions = propertyDimensions(prop, layer, rawValue);
            result.scriptingValueDimensions = dimensions.scriptingValueDimensions;
            result.expressionValueDimensions = dimensions.expressionValueDimensions;
            result.expression = prop.canSetExpression ? prop.expression : null; result.expressionEnabled = prop.canSetExpression ? prop.expressionEnabled : false;
            try { result.expressionError = prop.canSetExpression ? String(prop.expressionError || "") : null; } catch (_) { result.expressionError = null; }
            if (args.includeKeyframes !== false) {
                result.keyframes = [];
                for (i = 1; i <= prop.numKeys; i++) {
                    var keyData = { index: i, time: prop.keyTime(i), value: normalize(prop.keyValue(i)),
                        inInterpolation: String(prop.keyInInterpolationType(i)), outInterpolation: String(prop.keyOutInterpolationType(i)) };
                    if (args.includeTemporalEase === true) {
                        keyData.easeIn = temporalEaseData(prop.keyInTemporalEase(i));
                        keyData.easeOut = temporalEaseData(prop.keyOutTemporalEase(i));
                    }
                    result.keyframes.push(keyData);
                }
            }
            return result;
        }
        if (operation === "property.set") {
            comp = findComp(args.compId);
            prop = resolveProperty(resolveLayerArg(comp, args), args.propertyPath);
            if ((args.time === undefined || args.time === null) && prop.numKeys > 0) {
                fail("PROPERTY_ALREADY_KEYFRAMED", "Supply time to set a keyframe, or use property.keyframes to replace the animation",
                    { numKeys: prop.numKeys, executed: false });
            }
            setPropertyValue(prop, args.value, args.time);
            return { set: true, value: normalize(args.time !== undefined ? prop.valueAtTime(Number(args.time), false) : prop.value) };
        }
        if (operation === "property.keyframes") {
            comp = findComp(args.compId); prop = resolveProperty(resolveLayerArg(comp, args), args.propertyPath); if (!prop.canVaryOverTime) fail("NOT_KEYFRAMEABLE", "Property cannot vary over time");
            validateKeys(args.keyframes, prop);
            if (args.replaceExisting) for (i = prop.numKeys; i >= 1; i--) prop.removeKey(i);
            for (i = 0; i < args.keyframes.length; i++) setPropertyKeyframe(prop, args.keyframes[i], true);
            return { set: args.keyframes.length, totalKeyframes: prop.numKeys };
        }
        if (operation === "property.bake") {
            comp = findComp(args.compId);
            var bakeFrameDuration = comp.frameDuration, bakeFrames = comp.duration / bakeFrameDuration;
            var bakeRoundedFrames = Math.round(bakeFrames);
            var bakeFinalFrame = (Math.abs(bakeFrames - bakeRoundedFrames) < 0.000001 ? bakeRoundedFrames : Math.ceil(bakeFrames)) - 1;
            var bakeStart = args.startFrame === undefined ? 0 : args.startFrame;
            var bakeEnd = args.endFrame === undefined ? bakeFinalFrame : args.endFrame;
            var bakeStep = args.stepFrames === undefined ? 1 : args.stepFrames;
            function bakeFrameInteger(value) {
                return typeof value === "number" && isFinite(value) && value === Math.floor(value);
            }
            if (!bakeFrameInteger(bakeStart) || !bakeFrameInteger(bakeEnd) || !bakeFrameInteger(bakeStep) ||
                bakeStart < 0 || bakeEnd < bakeStart || bakeEnd > bakeFinalFrame || bakeStep < 1) {
                fail("INVALID_ARGUMENT", "Bake requires 0 <= startFrame <= endFrame <= the last composition frame and stepFrames >= 1",
                    { startFrame: bakeStart, endFrame: bakeEnd, stepFrames: bakeStep, lastCompFrame: bakeFinalFrame });
            }
            var bakeTargets = args.targets, bakeLimit = 100000;
            if (!(bakeTargets instanceof Array) || !bakeTargets.length || bakeTargets.length > bakeLimit) {
                fail("INVALID_ARGUMENT", "targets must contain between 1 and " + bakeLimit + " layerId/propertyPath pairs");
            }
            var bakeSamples = 1 + Math.floor((bakeEnd - bakeStart) / bakeStep);
            var bakeEntries = [], bakeSkipped = 0, bakeById = {}, bakeSeen = {};
            for (i = 1; i <= comp.numLayers; i++) {
                layer = comp.layer(i);
                var bakeLayerId = layerIdOf(layer);
                if (bakeLayerId !== null) bakeById[bakeLayerId] = layer;
            }
            for (i = 0; i < bakeTargets.length; i++) {
                var bakeTarget = bakeTargets[i];
                if (!bakeTarget || !bakeFrameInteger(bakeTarget.layerId) || bakeTarget.layerId < 1) {
                    fail("INVALID_ARGUMENT", "Every bake target requires a positive numeric layerId", { targetIndex: i });
                }
                layer = bakeById[bakeTarget.layerId] || findLayerByRef(comp, { id: bakeTarget.layerId });
                prop = resolveProperty(layer, bakeTarget.propertyPath);
                var bakeDetails = { targetIndex: i, layerId: bakeTarget.layerId, propertyPath: bakeTarget.propertyPath };
                if (!prop.canSetExpression || !prop.expressionEnabled) {
                    bakeSkipped++;
                    continue;
                }
                var bakeExpressionError = prop.expressionError;
                if (bakeExpressionError) {
                    bakeDetails.expressionError = bakeExpressionError;
                    fail("EXPRESSION_ERROR", "Bake target has an expression error", bakeDetails);
                }
                var bakePath = selectionProperty(prop);
                if (!bakePath) fail("BAD_PROPERTY_PATH", "Bake could not identify the target property's canonical path", bakeDetails);
                var bakeIdentity = bakeTarget.layerId + ":" + JSON.stringify(bakePath.path);
                if (bakeSeen[bakeIdentity]) fail("INVALID_ARGUMENT", "Bake contains a duplicate property target", bakeDetails);
                bakeSeen[bakeIdentity] = true;
                var bakeType = prop.propertyValueType, bakeDimensions = 0;
                if (bakeType === PropertyValueType.OneD) bakeDimensions = 1;
                else if (bakeType === PropertyValueType.TwoD || bakeType === PropertyValueType.TwoD_SPATIAL) bakeDimensions = 2;
                else if (bakeType === PropertyValueType.ThreeD || bakeType === PropertyValueType.ThreeD_SPATIAL) bakeDimensions = 3;
                else if (bakeType === PropertyValueType.COLOR) bakeDimensions = 4;
                if (!bakeDimensions || !prop.canVaryOverTime || (prop.isSeparationLeader && prop.dimensionsSeparated)) {
                    fail("BAKE_UNSUPPORTED_TYPE", "Bake requires a keyframeable numeric property or a separated dimension", bakeDetails);
                }
                var bakeSpatial = bakeType === PropertyValueType.TwoD_SPATIAL || bakeType === PropertyValueType.ThreeD_SPATIAL;
                bakeEntries.push({ source: prop, layerIndex: layer.index, path: bakePath.path, dimensions: bakeDimensions,
                    spatial: bakeSpatial, details: bakeDetails, values: [] });
                if (bakeEntries.length * bakeSamples > bakeLimit) {
                    fail("BAKE_SAMPLE_LIMIT", "Bake exceeds " + bakeLimit + " property samples",
                        { properties: bakeEntries.length, samplesPerProperty: bakeSamples, limit: bakeLimit });
                }
            }
            if (!bakeEntries.length) fail("NO_ACTIVE_EXPRESSIONS", "Bake found no enabled expressions", { skipped: bakeSkipped });

            var bakeTimes = [], bakeLast = bakeStart + (bakeSamples - 1) * bakeStep, bakeSample, bakeEntry;
            for (bakeSample = 0; bakeSample < bakeSamples; bakeSample++) {
                bakeTimes.push((bakeStart + bakeSample * bakeStep) * bakeFrameDuration);
            }
            // Sample before duplicating or editing anything: target expressions
            // may read one another or resolve other items by composition name.
            for (i = 0; i < bakeEntries.length; i++) {
                bakeEntry = bakeEntries[i];
                for (bakeSample = 0; bakeSample < bakeTimes.length; bakeSample++) {
                    var bakeValue, bakeError, bakeValid, bakeComponent;
                    try {
                        bakeValue = bakeEntry.source.valueAtTime(bakeTimes[bakeSample], false);
                        bakeError = bakeEntry.source.expressionError;
                    } catch (bakeReadError) { bakeError = bakeReadError.message || String(bakeReadError); }
                    if (bakeError) {
                        bakeEntry.details.frame = bakeStart + bakeSample * bakeStep;
                        bakeEntry.details.expressionError = bakeError;
                        fail("EXPRESSION_ERROR", "Bake could not evaluate the target expression", bakeEntry.details);
                    }
                    if (bakeEntry.dimensions === 1) bakeValid = typeof bakeValue === "number" && isFinite(bakeValue);
                    else {
                        bakeValid = bakeValue instanceof Array && bakeValue.length === bakeEntry.dimensions;
                        for (bakeComponent = 0; bakeValid && bakeComponent < bakeValue.length; bakeComponent++) {
                            bakeValid = typeof bakeValue[bakeComponent] === "number" && isFinite(bakeValue[bakeComponent]);
                        }
                    }
                    if (!bakeValid) {
                        bakeEntry.details.frame = bakeStart + bakeSample * bakeStep;
                        fail("BAKE_INVALID_VALUE", "Bake sample must contain finite numbers with the property's dimensions", bakeEntry.details);
                    }
                    bakeEntry.values.push(bakeEntry.dimensions === 1 ? bakeValue : bakeValue.slice(0));
                }
            }

            var bakeCopy = null, bakeKeyframes = 0, bakeCopyId = null;
            try {
                bakeCopy = comp.duplicate();
                bakeCopyId = bakeCopy.id;
                var bakeName = comp.name + " - Baked", bakeNames = {};
                project = requireProject();
                for (i = 1; i <= project.numItems; i++) bakeNames["$" + project.item(i).name] = true;
                var bakeSuffix = 2, bakeNewName = bakeName;
                while (bakeNames["$" + bakeNewName]) bakeNewName = bakeName + " " + bakeSuffix++;
                bakeCopy.name = bakeNewName;
                var bakeLinear = KeyframeInterpolationType.LINEAR;
                for (i = 0; i < bakeEntries.length; i++) {
                    bakeEntry = bakeEntries[i];
                    layer = findLayer(bakeCopy, bakeEntry.layerIndex);
                    prop = resolveProperty(layer, bakeEntry.path);
                    var bakeLocked = layer.locked;
                    if (bakeLocked) layer.locked = false;
                    prop.expressionEnabled = false;
                    for (var bakeKey = prop.numKeys; bakeKey >= 1; bakeKey--) prop.removeKey(bakeKey);
                    prop.setValuesAtTimes(bakeTimes, bakeEntry.values);
                    if (prop.numKeys !== bakeSamples) {
                        fail("BAKE_WRITE_FAILED", "AE did not create the expected number of keyframes", bakeEntry.details);
                    }
                    var bakeZero = bakeEntry.dimensions === 2 ? [0, 0] : [0, 0, 0];
                    for (bakeKey = 1; bakeKey <= bakeSamples; bakeKey++) {
                        prop.setInterpolationTypeAtKey(bakeKey, bakeLinear, bakeLinear);
                        if (bakeEntry.spatial) {
                            prop.setSpatialAutoBezierAtKey(bakeKey, false);
                            prop.setSpatialContinuousAtKey(bakeKey, false);
                            prop.setSpatialTangentsAtKey(bakeKey, bakeZero, bakeZero);
                        }
                    }
                    if (bakeLocked) layer.locked = true;
                    bakeKeyframes += bakeSamples;
                }
                return { compId: bakeCopyId, name: bakeCopy.name, sourceCompId: comp.id, properties: bakeEntries.length,
                    skipped: bakeSkipped, keyframes: bakeKeyframes, startFrame: bakeStart, endFrame: bakeEnd,
                    stepFrames: bakeStep, lastSampleFrame: bakeLast };
            } catch (bakeWriteError) {
                if (bakeCopy) {
                    try { bakeCopy.remove(); }
                    catch (bakeCleanupError) {
                        fail("BAKE_CLEANUP_FAILED", "Bake failed and the duplicate could not be removed",
                            { compId: bakeCopyId, cause: String(bakeWriteError), cleanupError: String(bakeCleanupError), executionUncertain: true });
                    }
                }
                throw bakeWriteError;
            }
        }
        if (operation === "property.expression") {
            comp = findComp(args.compId); prop = resolveProperty(resolveLayerArg(comp, args), args.propertyPath);
            if (!prop.canSetExpression) fail("EXPRESSION_UNSUPPORTED", "Property does not support expressions", { executed: false });
            var previousExpression = prop.expression, previousEnabled = prop.expressionEnabled;
            var desiredExpression = String(args.expression), desiredEnabled = args.enabled !== false && desiredExpression !== "";
            try {
                prop.expression = desiredExpression;
                prop.expressionEnabled = desiredEnabled;
                if (desiredEnabled) {
                    prop.valueAtTime(comp.time, false);
                    if (prop.expressionError || !prop.expressionEnabled) throw new Error(prop.expressionError || "Expression not enabled");
                }
                if (prop.expression !== desiredExpression || prop.expressionEnabled !== desiredEnabled)
                    throw new Error("Expression read-back differs from requested state");
            } catch (expressionFailure) {
                var restored = false;
                try { prop.expression = previousExpression; prop.expressionEnabled = previousEnabled;
                    restored = prop.expression === previousExpression && prop.expressionEnabled === previousEnabled; } catch (_) {}
                fail("EXPRESSION_INVALID", expressionFailure.message || String(expressionFailure),
                    { executed: true, restored: restored, executionUncertain: !restored,
                      requestedEnabled: desiredEnabled, attemptedExpression: desiredExpression });
            }
            return { expression: prop.expression, enabled: prop.expressionEnabled, error: prop.expressionError || null };
        }
        if (operation === "render.queue") {
            project = requireProject(); result = []; for (i = 1; i <= project.renderQueue.numItems; i++) { var rq = project.renderQueue.item(i), outputs = []; for (var o = 1; o <= rq.numOutputModules; o++) { var om = rq.outputModule(o); outputs.push({ index: o, file: om.file ? om.file.fsName : null, name: om.name }); } result.push({ index: i, compId: rq.comp.id, compName: rq.comp.name, status: String(rq.status), render: rq.render, timeSpanStart: rq.timeSpanStart, timeSpanDuration: rq.timeSpanDuration, outputs: outputs }); } return result;
        }
        if (operation === "render.add") {
            // v0.2.2 (R1): honour the requested container. The default output
            // module template decides the real extension (27.0 zh_CN: .mov -> .mp4),
            // so pick an installed template whose produced extension matches.
            project = requireProject(); comp = findComp(args.compId); var renderItem = project.renderQueue.items.add(comp);
            if (args.renderSettingsTemplate) renderItem.applyTemplate(String(args.renderSettingsTemplate));
            var output = renderItem.outputModule(1);
            if (args.outputModuleTemplate) output.applyTemplate(String(args.outputModuleTemplate));
            function extOf(p) { var m = /\.([A-Za-z0-9]+)$/.exec(String(p || "")); return m ? m[1].toLowerCase() : ""; }
            function withExt(p, e) { return String(p).replace(/\.[A-Za-z0-9]+$/, "") + "." + e; }
            var wantExt = args.format ? String(args.format).replace(/^\./, "").toLowerCase() : extOf(args.outputPath);
            var chosenTemplate = args.outputModuleTemplate ? String(args.outputModuleTemplate) : null, warnings = [];
            if (args.outputPath) {
                var basePath = wantExt ? withExt(args.outputPath, wantExt) : String(args.outputPath);
                output.file = new File(basePath);
                var gotExt = extOf(output.file.fsName);
                if (wantExt && gotExt !== wantExt && args.outputModuleTemplate) {
                    warnings.push({ code: "EXTENSION_ADJUSTED", message: "Explicit template kept; AE will write ." + gotExt, requested: wantExt, actual: gotExt });
                } else if (wantExt && gotExt !== wantExt) {
                    var templates = output.templates || [], matched = null;
                    for (var ti = 0; ti < templates.length && !matched; ti++) {
                        if (/^_HIDDEN/.test(templates[ti])) continue;
                        try { output.applyTemplate(templates[ti]); output.file = new File(basePath); if (extOf(output.file.fsName) === wantExt) matched = templates[ti]; } catch (tplErr) { }
                    }
                    if (matched) { chosenTemplate = matched; warnings.push({ code: "TEMPLATE_SWITCHED", message: "Output module template switched to '" + matched + "' to produce ." + wantExt }); }
                    else {
                        renderItem.remove(); renderItem = project.renderQueue.items.add(comp);
                        if (args.renderSettingsTemplate) renderItem.applyTemplate(String(args.renderSettingsTemplate));
                        output = renderItem.outputModule(1);
                        if (args.outputModuleTemplate) output.applyTemplate(String(args.outputModuleTemplate));
                        output.file = new File(basePath);
                        warnings.push({ code: "EXTENSION_ADJUSTED", message: "No installed output module template produces ." + wantExt + "; AE will write ." + extOf(output.file.fsName), requested: wantExt, actual: extOf(output.file.fsName) });
                    }
                }
            }
            var actual = output.file ? output.file.fsName : null;
            return { index: renderItem.index !== undefined ? renderItem.index : project.renderQueue.numItems, compId: comp.id, outputPath: actual, requestedExtension: wantExt || null, actualExtension: extOf(actual) || null, outputModuleTemplate: chosenTemplate, warnings: warnings };
        }
        if (operation === "frame.preview") {
            if (isHeadless()) fail("OP_REQUIRES_UI", "frame.preview requires the live CEP connection");
            comp = findComp(args.compId);
            if (typeof comp.saveFrameToPng !== "function") {
                fail("FRAME_PREVIEW_UNAVAILABLE", "This AE host does not expose CompItem.saveFrameToPng");
            }
            if (args.frame !== undefined && args.time !== undefined) fail("INVALID_ARGUMENT", "Specify frame or time");
            var previewFrame = args.frame === undefined ? null : Number(args.frame);
            if (previewFrame !== null && (!isFinite(previewFrame) || previewFrame < 0 || previewFrame !== Math.floor(previewFrame))) {
                fail("INVALID_ARGUMENT", "frame must be a non-negative integer");
            }
            var previewFrameRate = Number(comp.frameRate);
            if (!(previewFrameRate > 0) || !isFinite(previewFrameRate)) fail("FRAME_PREVIEW_TIMEBASE_UNAVAILABLE", "AE did not expose a valid composition FPS");
            if (args._expectedFrameRate !== undefined && Number(args._expectedFrameRate) !== previewFrameRate) {
                fail("FRAME_PREVIEW_COMPOSITION_CHANGED", "Composition FPS changed since preview was planned", { expected: args._expectedFrameRate, actual: previewFrameRate });
            }
            var previewTime = previewFrame !== null ? previewFrame / previewFrameRate
                : args.time === undefined ? comp.time : Number(args.time);
            // The connector normally supplies explicit seconds, with the frame
            // selector as an internal cross-check. Never fall back to comp.time
            // for an explicit request and never add displayStartTime to it.
            if (args._requestedFrame !== undefined) {
                var requestedPreviewFrame = Number(args._requestedFrame);
                if (args.time === undefined || !isFinite(requestedPreviewFrame) || requestedPreviewFrame < 0 || requestedPreviewFrame !== Math.floor(requestedPreviewFrame) ||
                    Math.abs(previewTime - requestedPreviewFrame / previewFrameRate) > Math.max(1e-9, 1 / previewFrameRate * 1e-5)) {
                    fail("FRAME_PREVIEW_TIME_MISMATCH", "Explicit time does not match the requested zero-based frame");
                }
            }
            if (!isFinite(previewTime) || previewTime < 0 || previewTime >= comp.duration) {
                fail("FRAME_OUT_OF_RANGE", "Frame must be within the composition duration", { time: previewTime, duration: comp.duration });
            }
            if (typeof args._outputPath !== "string" || !/\.png$/i.test(args._outputPath)) {
                fail("INVALID_ARGUMENT", "frame.preview requires a bridge-generated PNG path");
            }
            var previewFile = new File(args._outputPath);
            if (previewFile.exists) fail("FRAME_PREVIEW_PATH_EXISTS", "Preview output file already exists");
            var savedPreviewSource;
            if (args._compareSaved === true) {
                project = requireProject();
                if (previewFrame === null || !project.file || project.dirty !== false) {
                    savedPreviewSource = { reason: "FRAME_COMPARE_UNSAVED", message: "A saved, clean project and an explicit frame are required for the disk comparison." };
                } else if (comp.displayStartTime !== 0 || (typeof comp.displayStartFrame === "number" && comp.displayStartFrame !== 0) ||
                    (typeof project.displayStartFrame === "number" && project.displayStartFrame !== 0)) {
                    savedPreviewSource = { reason: "FRAME_COMPARE_FRAME_ORIGIN", message: "Automatic disk comparison requires zero-start composition and project frame numbering." };
                } else {
                    var compNameMatches = 0;
                    var compareName = String(comp.name).toLowerCase();
                    for (i = 1; i <= project.numItems; i++) {
                        item = project.item(i);
                        if (item instanceof CompItem && String(item.name).toLowerCase() === compareName) compNameMatches++;
                    }
                    savedPreviewSource = compNameMatches !== 1
                        ? { reason: "FRAME_COMPARE_AMBIGUOUS_COMP", message: "The saved renderer needs a unique composition name." }
                        : { path: String(project.file.fsName), renderer: comp.renderer };
                }
            }
            try { comp.saveFrameToPng(previewTime, previewFile); }
            catch (previewError) {
                fail("FRAME_PREVIEW_FAILED", "AE could not export the preview PNG. Check Scripting & Expressions file access.",
                    { aeMessage: previewError.message || String(previewError) });
            }
            var previewStartFrame = null;
            try { previewStartFrame = comp.displayStartFrame; } catch (_oldPreviewHost2) {}
            if (typeof previewStartFrame !== "number" || !isFinite(previewStartFrame)) previewStartFrame = Math.round(comp.displayStartTime * previewFrameRate);
            result = { compId: comp.id, compName: comp.name, time: previewTime, frame: previewFrame, source: "live",
                frameRate: previewFrameRate, compWidth: comp.width, compHeight: comp.height, compDuration: comp.duration,
                displayStartTime: comp.displayStartTime, displayStartFrame: previewStartFrame };
            if (savedPreviewSource) result.savedPreviewSource = savedPreviewSource;
            return result;
        }
        if (operation === "render.start") { project = requireProject(); project.renderQueue.render(); return { completed: true }; }
        if (operation === "batch.execute") {
            // v0.2.2 (R3): atomic=true -> on first failure, close the undo group and
            // undo it once (command 16 = Edit > Undo). A sentinel folder makes the
            // group non-empty, so undo cannot hit the user's own previous step.
            // Still not a transaction (G2).
            if (!(args.commands instanceof Array) || !args.commands.length) fail("INVALID_ARGUMENT", "Batch requires commands");
            var readsOnly = readBatch(args.commands), groupEdits = false;
            var atomic = !readsOnly && args.atomic === true && !args.continueOnError, writesOk = 0, batchFailure = null;
            for (i = 0; i < args.commands.length; i++) {
                var check = args.commands[i];
                if (check && !isReadOperation(check.operation) && check.operation !== "project.save") groupEdits = true;
                if (check && check.operation === "project.save") fail("MULTIPLE_SAVE_DENIED", "Save must be standalone", { executed: false, failedIndex: i });
                if (check && check.operation && !supportedWireOp(check.operation)) fail("UNKNOWN_OPERATION", "Unsupported operation at batch index " + i + ": " + check.operation, { executed: false, failedIndex: i });
                if (!check || !check.operation || check.operation === "batch.execute" || outsideUndo(check.operation, check.args) || check.operation === "frame.preview" || check.operation === "script.execute") {
                    fail("BATCH_OPERATION_FORBIDDEN", "Operation not allowed in a batch at index " + i, { executed: false, failedIndex: i });
                }
            }
            if (atomic) {
                requireProject();
                for (i = 0; i < args.commands.length; i++) if (args.commands[i].operation === "project.save") fail("ATOMIC_OPERATION_FORBIDDEN", "project.save cannot be undone and is not allowed in an atomic batch");
            }
            var fp0 = atomic ? fingerprint() : null, sentinelId = null;
            if (groupEdits) app.beginUndoGroup(String(args.name || "MCP Batch"));
            result = [];
            try {
                // Guarantees a non-empty undo group and identifies it after undo.
                if (atomic) sentinelId = app.project.items.addFolder("__TK_ATOMIC__").id;
                for (i = 0; i < args.commands.length; i++) {
                    var command = args.commands[i];
                    try { result.push({ index: i, ok: true, result: execute(command.operation, command.args || {}, true) }); if (!isReadOperation(command.operation)) writesOk++; }
                    catch (batchError) {
                        var stepError = { code: batchError.mcpCode || "AE_ERROR", message: batchError.message };
                        if (batchError.mcpDetails !== undefined) stepError.details = normalize(batchError.mcpDetails);
                        result.push({ index: i, ok: false, error: stepError });
                        if (atomic) { batchFailure = batchError; break; }
                        if (!args.continueOnError) fail(batchError.mcpCode || "AE_ERROR", batchError.message, {
                            results: result, failedIndex: i, writesBeforeFailure: writesOk,
                            cause: normalize(batchError.mcpDetails), atomic: false
                        });
                    }
                }
                if (atomic && !batchFailure) findItem(sentinelId).remove();
            } finally { if (groupEdits) app.endUndoGroup(); }
            if (batchFailure) {
                var rolledBack = false, fp1 = fingerprint(), fp2 = fp1, undoError = null;
                try { app.executeCommand(16); } catch (ue) { undoError = String(ue); }
                var leftover = null;
                try { leftover = findItem(sentinelId); } catch (gone) { }
                if (leftover) leftover.remove(); else rolledBack = true;
                fp2 = fingerprint();
                fail(batchFailure.mcpCode || "AE_ERROR", batchFailure.message, {
                    atomic: true, failedIndex: result.length - 1, rolledBack: rolledBack, writesBeforeFailure: writesOk, undoError: undoError,
                    structureRestored: fp2 === fp0, results: result
                });
            }
            return { results: result, atomic: atomic };
        }
        if (operation === "script.execute") {
            return { result: normalize(eval(String(args.script))) };
        }
        // ---- v0.2: effects ---------------------------------------------------
        if (operation === "effect.list") {
            comp = findComp(args.compId); layer = resolveLayerArg(comp, args);
            var paradeR = layer.property("ADBE Effect Parade");
            result = [];
            if (paradeR) for (i = 1; i <= paradeR.numProperties; i++) {
                var ef = paradeR.property(i);
                var efData = { index: i, name: ef.name, matchName: ef.matchName, enabled: ef.enabled === true, propertyIndex: ef.propertyIndex };
                // S4/T4-2: includeParams=true drills down to parameter level.
                // Every value goes through normalize() and each read is guarded:
                // some effect sub-properties throw on .value (e.g. groups).
                if (args.includeParams === true) {
                    efData.params = [];
                    for (var pi = 1; pi <= ef.numProperties; pi++) {
                        var ep = ef.property(pi);
                        if (!ep) continue;
                        var epData = { index: pi, name: ep.name, matchName: ep.matchName };
                        try { if (ep.propertyValueType !== undefined) epData.propertyValueType = Number(ep.propertyValueType); } catch (ePvt) { }
                        try { epData.value = normalize(ep.value); } catch (eVal) { epData.value = null; }
                        efData.params.push(epData);
                    }
                }
                result.push(efData);
            }
            return result;
        }
        if (operation === "motion.rig") {
            comp = findComp(args.compId);
            var rigName = args.name, rigControls = args.controls, rigBindings = args.bindings;
            var rigEffectTypes = {
                slider: "ADBE Slider Control", angle: "ADBE Angle Control", point: "ADBE Point Control",
                color: "ADBE Color Control", checkbox: "ADBE Checkbox Control", dropdown: "ADBE Dropdown Control"
            };
            if (typeof rigName !== "string" || !/\S/.test(rigName) || !(rigControls instanceof Array) || !rigControls.length || !(rigBindings instanceof Array)) {
                fail("INVALID_ARGUMENT", "motion.rig requires a name, at least one control, and a bindings array");
            }
            var rigLayersById = {};
            for (i = 1; i <= comp.numLayers; i++) {
                var rigExistingLayer = comp.layer(i), rigExistingId = layerIdOf(rigExistingLayer);
                if (rigExistingLayer.name === rigName) fail("LAYER_NAME_CONFLICT", "A layer named '" + rigName + "' already exists in " + comp.name);
                if (rigExistingId !== null) rigLayersById[rigExistingId] = rigExistingLayer;
            }
            var rigControlNames = {}, rigControlValues = [];
            for (i = 0; i < rigControls.length; i++) {
                var rigControl = rigControls[i], rigControlDetail = { controlIndex: i };
                if (!rigControl || typeof rigControl.name !== "string" || !/\S/.test(rigControl.name) ||
                    typeof rigControl.type !== "string" || !Object.prototype.hasOwnProperty.call(rigEffectTypes, rigControl.type)) {
                    fail("INVALID_ARGUMENT", "Each control requires a name and a supported type", rigControlDetail);
                }
                var rigControlKey = "$" + rigControl.name;
                if (rigControlNames[rigControlKey]) fail("DUPLICATE_CONTROL", "Duplicate control name '" + rigControl.name + "'", rigControlDetail);
                rigControlNames[rigControlKey] = true;
                var rigValue = rigControl.value;
                if (rigControl.type === "point" || rigControl.type === "color") {
                    var rigColor = rigControl.type === "color", rigDimensions = rigColor ? 4 : 2;
                    if (!(rigValue instanceof Array) || rigValue.length !== rigDimensions) {
                        fail("INVALID_ARGUMENT", "Control '" + rigControl.name + "' requires " + rigDimensions + " components", rigControlDetail);
                    }
                    for (var rigComponent = 0; rigComponent < rigDimensions; rigComponent++) {
                        var rigChannel = rigValue[rigComponent];
                        if (typeof rigChannel !== "number" || !isFinite(rigChannel) || (rigColor && (rigChannel < 0 || rigChannel > 1))) {
                            fail("INVALID_ARGUMENT", "Invalid component for control '" + rigControl.name + "'", rigControlDetail);
                        }
                    }
                } else if (rigControl.type === "checkbox") {
                    if (rigValue !== true && rigValue !== false && rigValue !== 0 && rigValue !== 1) {
                        fail("INVALID_ARGUMENT", "Checkbox value must be a boolean, 0, or 1", rigControlDetail);
                    }
                    rigValue = Number(rigValue);
                } else if (rigControl.type === "dropdown") {
                    validateDropdownControl(rigControl, rigControlDetail);
                } else if (typeof rigValue !== "number" || !isFinite(rigValue)) {
                    fail("INVALID_ARGUMENT", "Control '" + rigControl.name + "' requires a finite number", rigControlDetail);
                }
                rigControlValues.push(rigValue);
            }
            var rigTargets = [], rigTargetKeys = {};
            for (i = 0; i < rigBindings.length; i++) {
                var rigBinding = rigBindings[i];
                if (!rigBinding || typeof rigBinding.layerId !== "number" || !isFinite(rigBinding.layerId) ||
                    rigBinding.layerId < 1 || Math.floor(rigBinding.layerId) !== rigBinding.layerId ||
                    typeof rigBinding.expression !== "string" || !/\S/.test(rigBinding.expression)) {
                    fail("INVALID_ARGUMENT", "Each binding requires a layer id, property path, and expression", { bindingIndex: i });
                }
                var rigTargetDetail = { bindingIndex: i, layerId: rigBinding.layerId, propertyPath: rigBinding.propertyPath };
                var rigTargetLayer = rigLayersById[rigBinding.layerId];
                if (!rigTargetLayer) fail("LAYER_NOT_FOUND", "No layer matches id '" + rigBinding.layerId + "' in comp " + comp.name, rigTargetDetail);
                prop = resolveProperty(rigTargetLayer, rigBinding.propertyPath);
                if (!prop.canSetExpression) fail("EXPRESSION_UNSUPPORTED", "Binding property does not support expressions", rigTargetDetail);

                // The resolved property identifies the target even when inputs use different aliases or indices.
                var rigPath = [rigBinding.layerId], rigChild = prop, rigParent = rigChild.parentProperty;
                while (rigParent) {
                    rigPath.push(rigParent.propertyType === PropertyType.INDEXED_GROUP ? rigChild.propertyIndex : rigChild.matchName);
                    rigChild = rigParent;
                    rigParent = rigChild.parentProperty;
                }
                var rigTargetKey = canonical(rigPath);
                if (rigTargetKeys[rigTargetKey]) fail("DUPLICATE_BINDING", "Multiple bindings resolve to the same property", rigTargetDetail);
                rigTargetKeys[rigTargetKey] = true;
                if (prop.expression || prop.expressionEnabled) fail("EXPRESSION_EXISTS", "Binding property already has an expression", rigTargetDetail);
                rigTargets.push({ property: prop, detail: rigTargetDetail });
            }

            // addNull can create a source and a Solids folder. Preserve existing project items on rollback.
            project = requireProject();
            var rigExistingItems = {};
            for (i = 1; i <= project.numItems; i++) rigExistingItems[project.item(i).id] = true;
            var rigLayer = null, rigSourceId = null, rigFolderId = null, rigApplied = 0;
            var rigCreated = [], rigEvaluated = [], rigTime = comp.time;
            try {
                rigLayer = comp.layers.addNull(comp.duration);
                var rigSource = rigLayer.source;
                if (rigSource && !rigExistingItems[rigSource.id]) {
                    rigSourceId = rigSource.id;
                    var rigFolder = rigSource.parentFolder;
                    if (rigFolder && rigFolder.id !== project.rootFolder.id && !rigExistingItems[rigFolder.id]) rigFolderId = rigFolder.id;
                }
                rigLayer.moveToEnd();
                rigLayer.name = rigName;
                // Point controls use layer coordinates. Align their handles with comp pixels.
                rigLayer.property("ADBE Transform Group").property("ADBE Anchor Point").setValue([0, 0]);
                rigLayer.property("ADBE Transform Group").property("ADBE Position").setValue([0, 0]);
                if (rigLayer.name !== rigName) fail("INVALID_ARGUMENT", "After Effects could not use the requested layer name");
                var rigParade = rigLayer.property("ADBE Effect Parade");
                for (i = 0; i < rigControls.length; i++) {
                    rigControl = rigControls[i];
                    var rigMatch = rigEffectTypes[rigControl.type];
                    if (!rigParade.canAddProperty(rigMatch)) fail("UNKNOWN_EFFECT", "Effect matchName is not available: " + rigMatch);
                    var rigEffect = rigParade.addProperty(rigMatch);
                    var rigParameter = rigEffect.property(1), verifiedItems;
                    if (rigControl.type === "dropdown") {
                        if (!rigParameter.isDropdownEffect || typeof rigParameter.setPropertyParameters !== "function") {
                            fail("DROPDOWN_UNAVAILABLE", "This host cannot set Dropdown Menu Control labels", { controlIndex: i });
                        }
                        var rigEffectIndex = rigEffect.propertyIndex;
                        // setPropertyParameters invalidates the previous effect/property references.
                        rigParameter = rigParameter.setPropertyParameters(rigControl.items);
                        rigParade = rigLayer.property("ADBE Effect Parade");
                        rigEffect = rigParade.property(rigEffectIndex);
                        verifiedItems = dropdownItemsReadback(rigParameter, rigControl.items);
                    }
                    rigEffect.name = rigControl.name;
                    if (rigEffect.name !== rigControl.name) fail("INVALID_ARGUMENT", "After Effects could not use control name '" + rigControl.name + "'", { controlIndex: i });
                    rigParameter.setValue(rigControlValues[i]);
                    var rigCreatedControl = { name: rigEffect.name, type: rigControl.type, value: normalize(rigParameter.value) };
                    if (rigControl.type === "dropdown") {
                        if (rigCreatedControl.value !== rigControlValues[i]) {
                            fail("DROPDOWN_VALUE_MISMATCH", "AE did not retain the selected dropdown item", { controlIndex: i });
                        }
                        rigCreatedControl.items = rigControl.items;
                        rigCreatedControl.itemsVerified = verifiedItems;
                    }
                    rigCreated.push(rigCreatedControl);
                }
                for (i = 0; i < rigTargets.length; i++) {
                    rigApplied = i + 1;
                    try { rigTargets[i].property.expression = rigBindings[i].expression; }
                    catch (rigWriteError) { fail("EXPRESSION_INVALID", String(rigWriteError), rigTargets[i].detail); }
                }
                for (i = 0; i < rigTargets.length; i++) {
                    prop = rigTargets[i].property;
                    rigTargetDetail = rigTargets[i].detail;
                    var rigEvaluatedValue;
                    try { rigEvaluatedValue = prop.valueAtTime(rigTime, false); }
                    catch (rigEvalError) { fail("EXPRESSION_INVALID", prop.expressionError || String(rigEvalError), rigTargetDetail); }
                    if (prop.expressionError || !prop.expressionEnabled || rigEvaluatedValue === undefined || rigEvaluatedValue === null ||
                        (typeof rigEvaluatedValue === "number" && !isFinite(rigEvaluatedValue))) {
                        fail("EXPRESSION_INVALID", prop.expressionError || "Binding did not evaluate to a value", rigTargetDetail);
                    }
                    if (rigEvaluatedValue instanceof Array) for (var rigV = 0; rigV < rigEvaluatedValue.length; rigV++) {
                        if (!isFinite(rigEvaluatedValue[rigV])) fail("EXPRESSION_INVALID", "Binding evaluated to a non-finite component", rigTargetDetail);
                    }
                    if (rigEvaluated.length < 10) rigEvaluated.push({ layerId: rigTargetDetail.layerId, propertyPath: rigTargetDetail.propertyPath, value: normalize(rigEvaluatedValue) });
                }
                return {
                    layerId: layerIdOf(rigLayer), layerIndex: rigLayer.index, name: rigLayer.name,
                    controls: rigCreated.length, bindings: rigTargets.length, controlValues: rigCreated,
                    bindingValues: rigEvaluated, time: rigTime
                };
            } catch (rigError) {
                var rigRollbackErrors = [], rigItem;
                for (i = rigApplied - 1; i >= 0; i--) {
                    try {
                        prop = rigTargets[i].property;
                        if (prop.expression || prop.expressionEnabled) prop.expression = "";
                        if (prop.expression || prop.expressionEnabled) throw new Error("Expression could not be cleared");
                    }
                    catch (rigRestoreError) { rigRollbackErrors.push("Binding " + i + ": " + String(rigRestoreError)); }
                }
                try { if (rigLayer) rigLayer.remove(); }
                catch (rigRemoveError) { rigRollbackErrors.push("Control layer: " + String(rigRemoveError)); }
                try {
                    for (i = project.numItems; rigSourceId !== null && i >= 1; i--) {
                        rigItem = project.item(i);
                        if (rigItem.id !== rigSourceId) continue;
                        if (rigItem.usedIn.length) throw new Error("Control layer source is still in use");
                        rigItem.remove();
                        break;
                    }
                    for (i = project.numItems; rigFolderId !== null && i >= 1; i--) {
                        rigItem = project.item(i);
                        if (rigItem.id !== rigFolderId) continue;
                        if (rigItem.numItems) throw new Error("The new Solids folder is not empty");
                        rigItem.remove();
                        break;
                    }
                } catch (rigCleanupError) { rigRollbackErrors.push("Control layer project items: " + String(rigCleanupError)); }
                if (rigRollbackErrors.length) fail("RIG_ROLLBACK_FAILED", "Rig creation failed and After Effects could not restore all changes", {
                    originalCode: rigError.mcpCode || "AE_ERROR", originalError: String(rigError), rollbackErrors: rigRollbackErrors
                });
                throw rigError;
            }
        }
        if (operation === "effect.add") {
            comp = findComp(args.compId); layer = resolveLayerArg(comp, args);
            var paradeA = layer.property("ADBE Effect Parade");
            if (!paradeA) fail("EFFECT_PARADE_MISSING", "This layer has no ADBE Effect Parade");
            var matchName = String(args.matchName);
            if (!paradeA.canAddProperty(matchName)) fail("UNKNOWN_EFFECT", "Effect matchName is not available: " + matchName);
            var added = paradeA.addProperty(matchName);
            if (args.name !== undefined) added.name = String(args.name);
            if (args.enabled !== undefined) added.enabled = args.enabled === true;
            return { effectIndex: added.propertyIndex, name: added.name, matchName: added.matchName, enabled: added.enabled === true };
        }
        if (operation === "effect.remove") {
            comp = findComp(args.compId); layer = resolveLayerArg(comp, args);
            var paradeD = layer.property("ADBE Effect Parade");
            if (!paradeD) fail("EFFECT_PARADE_MISSING", "This layer has no ADBE Effect Parade");
            var doomed = resolveEffect(paradeD, args.effect);
            var removedName = doomed.name; doomed.remove();
            return { removed: removedName };
        }
        if (operation === "effect.setParam") {
            comp = findComp(args.compId); layer = resolveLayerArg(comp, args);
            var paradeS = layer.property("ADBE Effect Parade");
            if (!paradeS) fail("EFFECT_PARADE_MISSING", "This layer has no ADBE Effect Parade");
            var fx = resolveEffect(paradeS, args.effect);
            var changes = [], targets = [], params = args.params, pk, kfProp = null;
            if (!params && args.param !== undefined && args.value !== undefined) {
                params = {}; params[String(args.param)] = args.value;
            }
            // Resolve every property first. A missing later parameter must not
            // toggle the effect or leave earlier parameters changed.
            if (params) for (pk in params) {
                if (!Object.prototype.hasOwnProperty.call(params, pk)) continue;
                targets.push(resolveEffectParam(fx, pk));
                changes.push(pk);
            }
            if (args.keyframes !== undefined && args.keyframes !== null) {
                var kfTarget = args.param;
                if ((kfTarget === undefined || kfTarget === null) && changes.length === 1) kfTarget = changes[0];
                if (kfTarget === undefined || kfTarget === null) fail("INVALID_ARGUMENT", "keyframes requires args.param or a params object with exactly one key");
                kfProp = resolveEffectParam(fx, kfTarget);
                validateKeys(args.keyframes, kfProp);
            }
            if (args.enabled !== undefined) fx.enabled = args.enabled === true;
            for (i = 0; i < changes.length; i++) setPropertyValue(targets[i], params[changes[i]], undefined);
            var setResult = { effect: fx.name, set: changes, enabled: fx.enabled === true };
            if (kfProp) {
                for (i = 0; i < args.keyframes.length; i++) setPropertyKeyframe(kfProp, args.keyframes[i], false);
                setResult.keyframes = args.keyframes.length;
                setResult.totalKeyframes = kfProp.numKeys;
            }
            return setResult;
        }
        // ---- v0.2: presets ---------------------------------------------------
        if (operation === "preset.find") {
            // v0.2.1: path optional -> AE built-in Presets + Documents/Adobe/After Effects */User Presets; recursive.
            var roots = [];
            if (args.path) {
                var given = new Folder(String(args.path));
                if (!given.exists) fail("PRESET_DIR_NOT_FOUND", "Preset directory does not exist: " + args.path);
                roots.push(given);
            } else {
                var builtin = new Folder(Folder.appPackage.fsName + "/Presets");
                if (builtin.exists) roots.push(builtin);
                var adobeDocs = new Folder(Folder.myDocuments.fsName + "/Adobe");
                var aeDirs = adobeDocs.exists ? (adobeDocs.getFiles("After Effects*") || []) : [];
                for (i = 0; i < aeDirs.length; i++) { var up = new Folder(aeDirs[i].fsName + "/User Presets"); if (up.exists) roots.push(up); }
                if (!roots.length) fail("PRESET_DIR_NOT_FOUND", "No default preset folder found; pass an absolute path");
            }
            var query = args.query ? String(args.query).toLowerCase() : "", limit = Number(args.limit || 200), scanned = 0;
            result = [];
            function walk(folder, depth) {
                if (depth > 8 || result.length >= limit || scanned > 20000) return;
                var entries = folder.getFiles() || [];
                for (var k = 0; k < entries.length && result.length < limit; k++) {
                    var entry = entries[k]; scanned++;
                    if (entry instanceof Folder) { walk(entry, depth + 1); continue; }
                    var fileName = decodeURI(entry.name);
                    if (fileName.length < 4 || fileName.toLowerCase().slice(fileName.length - 4) !== ".ffx") continue;
                    if (query && (fileName + " " + decodeURI(folder.name)).toLowerCase().indexOf(query) < 0) continue;
                    result.push({ name: fileName, path: entry.fsName });
                }
            }
            for (i = 0; i < roots.length; i++) walk(roots[i], 0);
            return result;
        }
        if (operation === "preset.apply") {
            // v0.2.2 (R2): reject layer types that cannot take animation presets and
            // report what the preset actually changed.
            comp = findComp(args.compId); layer = resolveLayerArg(comp, args);
            if (layer instanceof CameraLayer || layer instanceof LightLayer) fail("PRESET_LAYER_UNSUPPORTED", "Animation presets cannot be applied to camera/light layers (layer " + layer.index + ")");
            var presetFile = new File(String(args.path));
            if (!presetFile.exists) fail("PRESET_NOT_FOUND", "Preset file does not exist: " + args.path);
            if (!/\.ffx$/i.test(presetFile.name)) fail("PRESET_NOT_FFX", "Preset must be an .ffx file: " + args.path);
            function fxNames(l) { var pr = l.property("ADBE Effect Parade"), out = []; if (pr) for (var q = 1; q <= pr.numProperties; q++) out.push(pr.property(q).matchName); return out; }
            var beforeFx = fxNames(layer), beforeFp = fingerprint(), beforeLayers = comp.numLayers;
            var selectedBefore = comp.selectedLayers;
            for (i = 0; i < selectedBefore.length; i++) selectedBefore[i].selected = false;
            layer.selected = true;
            try { layer.applyPreset(presetFile); }
            finally {
                var selectedNow = comp.selectedLayers;
                for (i = 0; i < selectedNow.length; i++) selectedNow[i].selected = false;
                for (i = 0; i < selectedBefore.length; i++) try { selectedBefore[i].selected = true; } catch (selErr) { }
            }
            var target = layer, afterFx = fxNames(target), added = [];
            for (i = beforeFx.length; i < afterFx.length; i++) added.push(afterFx[i]);
            var changed = fingerprint() !== beforeFp;
            return { layer: layerData(target, false), preset: decodeURI(presetFile.name), effectsAdded: added, effectsBefore: beforeFx.length, effectsAfter: afterFx.length,
                     layersAdded: comp.numLayers - beforeLayers, changed: changed,
                     warnings: changed ? [] : [{ code: "PRESET_NO_VISIBLE_CHANGE", message: "Fingerprint unchanged (preset may only touch text/animator properties, or nothing applied)" }] };
        }
        // ---- v0.2: markers ---------------------------------------------------
        if (operation === "marker.list") {
            comp = findComp(args.compId); var mpR = markerProperty(comp, args); result = [];
            for (i = 1; i <= mpR.numKeys; i++) {
                var mv = mpR.keyValue(i);
                result.push({ index: i, time: mpR.keyTime(i), comment: mv.comment || "", duration: mv.duration || 0, chapter: mv.chapter || null, label: mv.label === undefined ? null : Number(mv.label) });
            }
            return result;
        }
        if (operation === "marker.add") {
            comp = findComp(args.compId); var mpA = markerProperty(comp, args);
            if (typeof MarkerValue === "undefined") fail("MARKER_VALUE_UNAVAILABLE", "MarkerValue is unavailable in this host");
            var markers = args.markers;
            if (!markers) markers = [{ time: args.time, comment: args.comment, duration: args.duration, chapter: args.chapter }];
            for (i = 0; i < markers.length; i++) {
                var spec = markers[i];
                if (spec.time === undefined || spec.time === null) fail("TIME_REQUIRED", "Each marker requires a time (seconds)");
                var marker = new MarkerValue(String(spec.comment || ""));
                if (spec.duration !== undefined) marker.duration = Number(spec.duration);
                if (spec.chapter !== undefined) marker.chapter = String(spec.chapter);
                mpA.setValueAtTime(Number(spec.time), marker);
            }
            return { added: markers.length, numKeys: mpA.numKeys };
        }
        // ---- item / folder / project structure -------------------------------
        if (operation === "item.update") {
            project = requireProject();
            item = findItem(args.itemId);
            if (args.parentFolderId !== undefined && args.parentFolderId !== null) {
                var uf = findItem(args.parentFolderId);
                if (!(uf instanceof FolderItem)) fail("NOT_A_FOLDER", "parentFolderId is not a folder");
                // AE rejects moving a folder into itself or one of its descendants.
                if (item instanceof FolderItem) {
                    var chain = uf;
                    while (chain && chain !== project.rootFolder) {
                        if (chain.id === item.id) fail("INVALID_ARGUMENT", "cannot move a folder into itself or its own descendant");
                        chain = chain.parentFolder;
                    }
                }
                item.parentFolder = uf;
            }
            if (args.name !== undefined && args.name !== null) item.name = String(args.name);
            return { id: item.id, name: item.name, type: itemType(item), parentId: item.parentFolder ? item.parentFolder.id : null };
        }
        if (operation === "folder.create") {
            project = requireProject();
            if (args.name === undefined || args.name === null || String(args.name) === "") fail("INVALID_ARGUMENT", "folder.create requires a non-empty name");
            var cf = targetFolder(args.parentFolderId);
            var nf = project.items.addFolder(String(args.name));
            if (cf) nf.parentFolder = cf;
            return { id: nf.id, name: nf.name, parentId: nf.parentFolder ? nf.parentFolder.id : null };
        }
        if (operation === "project.revert") {
            project = requireProject();
            if (!project.file) fail("PATH_REQUIRED", "project.revert requires a saved project file; unsaved projects cannot be reloaded");
            var revertFile = new File(project.file.fsName);
            project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
            $._aeMcp._anchor = null;
            // AE 27.0 -noui (headless runner) can leave the closed project
            // object cached, so app.open(file) returns it WITHOUT reading the
            // saved file: unsaved edits survive a "revert". Force a fresh
            // empty project first (Adobe's own app.newProject() recipe does
            // exactly close(DO_NOT_SAVE_CHANGES) + newProject). In the GUI
            // build close() already clears app.project.file, so this branch
            // is a no-op there and the verified GUI behavior is unchanged.
            var afterCloseFile = null;
            try { afterCloseFile = app.project && app.project.file ? app.project.file.fsName : null; } catch (eClose) { }
            if (afterCloseFile) app.newProject();
            var reopened = app.open(revertFile);
            if (!reopened) fail("REOPEN_FAILED", "app.open returned null after closing the project");
            return { reloaded: true, numItems: app.project.numItems };
        }
        // Full structure fingerprint: stable, locale-independent matchName paths
        // only. Independent of the cheap fingerprint() used by atomic rollback.
        if (operation === "project.fingerprint") {
            project = requireProject();
            var fpInclude = args.include && typeof args.include === "object" ? args.include : {};
            var wantKeys = fpInclude.keys !== false;
            var wantExpressions = fpInclude.expressions !== false;
            var wantEffects = fpInclude.effects !== false;
            var wantPropertySelectors = fpInclude.propertySelectors === true;
            var fpLimit = 50000, fpCount = 0, fpTruncated = false;
            var fpComps = [], fpCompIds = [];
            if (args.compIds !== undefined && args.compIds !== null) {
                if (Object.prototype.toString.call(args.compIds) !== "[object Array]") fail("INVALID_ARGUMENT", "compIds must be an array of item ids");
                for (i = 0; i < args.compIds.length; i++) {
                    var fc = findItem(args.compIds[i]);
                    if (!(fc instanceof CompItem)) fail("NOT_A_COMPOSITION", "Item " + args.compIds[i] + " is not a composition");
                    fpCompIds.push(fc);
                }
            } else {
                for (i = 1; i <= project.numItems; i++) {
                    var fi = project.item(i);
                    if (fi instanceof CompItem) fpCompIds.push(fi);
                }
            }
            function fpSegment(p) {
                try { if (p.matchName) return String(p.matchName); } catch (eSeg) { }
                try { return String(p.name); } catch (eSeg2) { return ""; }
            }
            function fpCollect(group, depth, path, layerIndex, keys, expressions, indexPath, selectorPath) {
                if (fpTruncated || depth > 8) return;
                var n = 0, p, childPath, childIndexPath, childSelectorPath, j, k, nk, isLeaf;
                try { n = Number(group.numProperties); } catch (eNum) { return; }
                for (j = 1; j <= n; j++) {
                    if (fpTruncated) return;
                    p = null;
                    try { p = group.property(j); } catch (eProp) { continue; }
                    if (!p) continue;
                    childPath = path ? path + "/" + fpSegment(p) : fpSegment(p);
                    childIndexPath = indexPath.concat([j]);
                    childSelectorPath = wantPropertySelectors ? selectorPath.concat([propertySelector(propertySegment(p, j))]) : [];
                    isLeaf = false;
                    try { isLeaf = p.propertyType === PropertyType.PROPERTY; } catch (eType) { continue; }
                    if (!isLeaf) { fpCollect(p, depth + 1, childPath, layerIndex, keys, expressions, childIndexPath, childSelectorPath); continue; }
                    if (wantKeys) {
                        try {
                            nk = Number(p.numKeys);
                            for (k = 1; k <= nk; k++) {
                                if (fpCount >= fpLimit) { fpTruncated = true; break; }
                                var fpKey = { layer: layerIndex, path: childPath, indexPath: childIndexPath, keyIndex: k, time: Number(p.keyTime(k)) };
                                if (wantPropertySelectors) fpKey.guardedPath = childSelectorPath;
                                keys.push(fpKey);
                                fpCount++;
                            }
                        } catch (eKey) { /* unreadable property: skip only it */ }
                    }
                    if (wantExpressions) {
                        try {
                            if (p.canSetExpression === true) {
                                var expr = p.expression;
                                if (expr !== undefined && expr !== null && String(expr) !== "") {
                                    if (fpCount >= fpLimit) fpTruncated = true;
                                    else {
                                        var fpExpression = { layer: layerIndex, path: childPath, indexPath: childIndexPath, expression: String(expr), error: String(p.expressionError || "") };
                                        if (wantPropertySelectors) fpExpression.guardedPath = childSelectorPath;
                                        expressions.push(fpExpression);
                                        fpCount++;
                                    }
                                }
                            }
                        } catch (eExpr) { /* unreadable property: skip only it */ }
                    }
                }
            }
            function fpEffects(l) {
                if (!wantEffects) return "";
                var names = [], parade = null, q, ef, mn;
                try {
                    parade = l.property("ADBE Effect Parade");
                    if (parade) for (q = 1; q <= parade.numProperties; q++) {
                        ef = null;
                        try { ef = parade.property(q); } catch (eFxProp) { continue; }
                        if (ef) try { mn = ef.matchName; if (mn) names.push(String(mn)); } catch (eFx) { }
                    }
                } catch (eParade) { }
                return names.join("|");
            }
            function fpLayer(l, idx) {
                var d = { i: idx, name: "", src: null, enabled: false, inPoint: null, outPoint: null, startTime: null, stretch: null, parentIndex: null, effects: fpEffects(l) };
                try { d.name = String(l.name); } catch (e1) { }
                try { d.src = l.source ? l.source.id : null; } catch (e2) { }
                try { d.enabled = l.enabled === true; } catch (e3) { }
                try { d.inPoint = Number(l.inPoint); } catch (e4) { }
                try { d.outPoint = Number(l.outPoint); } catch (e5) { }
                try { d.startTime = Number(l.startTime); } catch (e6) { }
                try { d.stretch = Number(l.stretch); } catch (e7) { }
                try { d.parentIndex = l.parent ? l.parent.index : null; } catch (e8) { }
                return d;
            }
            for (i = 0; i < fpCompIds.length; i++) {
                var fpComp = fpCompIds[i];
                var fpEntry = { id: fpComp.id, name: fpComp.name, width: fpComp.width, height: fpComp.height, frameRate: fpComp.frameRate, duration: fpComp.duration, numLayers: fpComp.numLayers, layers: [], keys: [], expressions: [] };
                var fpNumLayers = 0;
                try { fpNumLayers = Number(fpComp.numLayers); } catch (eNL) { }
                for (var li = 1; li <= fpNumLayers; li++) {
                    var fpLy = null;
                    try { fpLy = fpComp.layer(li); } catch (eLy) { continue; }
                    if (!fpLy) continue;
                    fpEntry.layers.push(fpLayer(fpLy, li));
                    fpCollect(fpLy, 0, "", li, fpEntry.keys, fpEntry.expressions, [], []);
                }
                fpComps.push(fpEntry);
            }
            return { comps: fpComps, truncated: fpTruncated };
        }
        fail("UNKNOWN_OPERATION", "Unsupported operation: " + operation);
    }

    $._aeMcp.describeHost = function () {
        var activeItem;
        try { activeItem = app.project && app.project.activeItem; } catch (_) {}
        var description = describeHost(activeItem); description.supportedWireOps = supportedWireOps; return JSON.stringify(description);
    };

    $._aeMcp.dispatch = function (raw) {
        var request, idemKey = null, signature = null, context = null, cacheFailure = false;
        try {
            request = JSON.parse(raw);
            if (!request || request.type !== "command" || !request.id || !request.operation) fail("INVALID_REQUEST", "Malformed bridge command");
            context = projectContext();
            if (request.expectedProject && !matchesProject(request.expectedProject, context)) {
                fail("PROJECT_CHANGED", "Project changed. Read project.info and resolve the targets again.", {
                    expected: request.expectedProject, current: context, executed: false
                });
            }
            if (request.operation === "script.execute" && request.collaborationMode === true)
                fail("RAW_COLLABORATION_DENIED", "Raw scripting cannot be safely constrained to the current project while Allow Save As is disabled", { executed: false });
            var checkedCommands = request.operation === "batch.execute" ? (request.args && request.args.commands || []) : [request];
            for (var gateIndex = 0; gateIndex < checkedCommands.length; gateIndex++) {
                var gateCommand = checkedCommands[gateIndex];
                if (gateCommand && gateCommand.operation === "project.save" && gateCommand.args && gateCommand.args.path && request.userSaveAsAllowed !== true)
                    fail("SAVE_AS_DENIED", "User has not enabled Allow Save As", { executed: false, failedIndex: gateIndex });
            }
            idemKey = request.idempotencyKey ? String(request.idempotencyKey) : null;
            if (idemKey) {
                var signatureArgs = request.args || {};
                if (request.operation === "project.save" && signatureArgs._verifiedSave !== undefined) {
                    var cleanArgs = {};
                    for (var argKey in signatureArgs) if (signatureArgs.hasOwnProperty(argKey) && argKey !== "_verifiedSave" && argKey !== "_saveAsGrant") cleanArgs[argKey] = signatureArgs[argKey];
                    signatureArgs = cleanArgs;
                }
                signature = canonical([request.operation, signatureArgs]);
                var cached = replayIdempotent(idemKey);
                if (cached) {
                    if (cached.signature !== signature || !cached.context || !matchesProject(cached.context, context)) {
                        fail("IDEMPOTENCY_CONFLICT", "This key belongs to another operation, argument set or project.", { executed: false });
                    }
                    return JSON.stringify({
                        type: "response", id: request.id, ok: cached.ok === true, projectContext: context,
                        result: cached.ok === true ? cached.value : undefined,
                        error: cached.ok === true ? undefined : cached.value, idempotentReplay: true
                    });
                }
                cacheFailure = true;
            }
            var value = normalize(executeSuppressed(String(request.operation), request.args || {}));
            context = projectContext();
            if (idemKey) rememberIdempotent(idemKey, { ok: true, value: value, signature: signature, context: context });
            return JSON.stringify({ type: "response", id: request.id, ok: true, result: value, projectContext: context });
        } catch (error) {
            var id = request && request.id ? request.id : "unknown";
            var payload = { code: error.mcpCode || "AE_ERROR", message: error.message || String(error), details: normalize(error.mcpDetails), line: error.line || null, fileName: error.fileName || null };
            // Mismatches must not replace the original, potentially partial, receipt.
            if (cacheFailure) rememberIdempotent(idemKey, { ok: false, value: payload, signature: signature, context: context });
            return JSON.stringify({ type: "response", id: id, ok: false, error: payload, projectContext: context });
        }
    };
})();

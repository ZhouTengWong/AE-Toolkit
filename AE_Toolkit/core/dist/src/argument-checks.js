import { maxPreviewFrames } from './frame-preview.js';
const NEEDS_LAYER = new Set([
    'layer.update', 'layer.replaceSource', 'layer.duplicate', 'layer.delete', 'layer.extrude', 'property.get', 'property.set',
    'property.keyframes', 'property.expression', 'effect.list', 'effect.add',
    'effect.remove', 'effect.setParam', 'preset.apply',
]);
const NEEDS_COMP = new Set([
    ...NEEDS_LAYER, 'comp.get', 'comp.update', 'layer.list', 'layer.createText',
    'layer.createSolid', 'layer.createShape', 'layer.createOutline', 'layer.createCamera', 'motion.rig', 'property.bake',
    'layer.addItem', 'render.add', 'frame.preview', 'marker.list', 'marker.add',
]);
const LAYER_LIST_FIELDS = new Set([
    'index', 'name', 'matchName', 'enabled', 'locked', 'shy', 'solo', 'selected', 'label',
    'startTime', 'inPoint', 'outPoint', 'stretch', 'hasVideo', 'hasAudio', 'threeDLayer',
    'adjustmentLayer', 'guideLayer', 'parentIndex', 'sourceId', 'id', 'properties',
]);
function isLayerListField(value) {
    return typeof value === 'string' && LAYER_LIST_FIELDS.has(value);
}
function present(value) {
    return value !== null && value !== undefined;
}
function object(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
// Several host and local operations explicitly coerce numeric strings.
function finiteNumber(value) {
    if (typeof value === 'number')
        return Number.isFinite(value) ? value : NaN;
    if (typeof value !== 'string' || value.trim() === '')
        return NaN;
    const number = Number(value);
    return Number.isFinite(number) ? number : NaN;
}
function positiveInteger(value) {
    const number = finiteNumber(value);
    return Number.isInteger(number) && number > 0;
}
function nonEmptyString(value) {
    return typeof value === 'string' && value.length > 0;
}
function filePath(value) {
    return typeof value === 'string' && value.trim().length > 0 && !value.includes('\0');
}
function isModelPath(value) {
    return typeof value === 'string' && /\.(glb|gltf|obj|fbx)$/i.test(value);
}
export function requiresNative3D(operation, args) {
    if (operation === 'layer.addItem')
        return args.requireNative3D === true;
    if (operation !== 'project.importFile')
        return false;
    return args.requireNative3D === true || (isModelPath(args.path) && present(args.compId)
        && args.addToComp !== false && args.requireNative3D !== false);
}
function namedOrIndexed(value) {
    return nonEmptyString(value) || (typeof value === 'number' && positiveInteger(value));
}
function layerProblems(args, required) {
    const layer = args.layer;
    if (object(layer)) {
        // Match resolveLayerArg and findLayerByRef precedence in the JSX host.
        if (present(layer.index))
            return positiveInteger(layer.index) ? [] : ['layer.index must be a positive integer'];
        if (present(layer.id))
            return positiveInteger(layer.id) ? [] : ['layer.id must be a positive integer'];
        if (nonEmptyString(layer.name))
            return [];
        return ['layer must specify an index, id, or name'];
    }
    if (present(layer))
        return namedOrIndexed(layer) ? [] : ['layer must be an index, name, or {index|id|name}'];
    if (!required && !present(args.layerIndex))
        return [];
    return positiveInteger(args.layerIndex) ? [] : ['layerIndex must be a positive integer or supply layer'];
}
function compositionProblems(args, required) {
    const problems = [];
    for (const field of ['width', 'height']) {
        if ((required || args[field] !== undefined) && !positiveInteger(args[field])) {
            problems.push(`${field} must be a positive integer`);
        }
    }
    if ((required || args.duration !== undefined) && !(finiteNumber(args.duration) >= 0)) {
        problems.push('duration must be a non-negative finite number');
    }
    if ((required || args.frameRate !== undefined) && !(finiteNumber(args.frameRate) > 0)) {
        problems.push('frameRate must be a positive finite number');
    }
    return problems;
}
function propertyPathValid(value) {
    const parts = typeof value === 'string' ? value.split(/\s*[\/>]\s*/) : value;
    return Array.isArray(parts) && parts.length > 0 && parts.every((part) => {
        if (object(part)) {
            const fields = Object.keys(part);
            if (fields.some(field => !['index', 'name', 'matchName'].includes(field)))
                return false;
            if (part.index !== undefined && (typeof part.index !== 'number' || !Number.isSafeInteger(part.index) || part.index < 1))
                return false;
            if (part.name !== undefined && !nonEmptyString(part.name))
                return false;
            if (part.matchName !== undefined && !nonEmptyString(part.matchName))
                return false;
            return nonEmptyString(part.name) || nonEmptyString(part.matchName);
        }
        if (typeof part === 'string' && !/^\d+$/.test(part))
            return part.trim().length > 0;
        const index = finiteNumber(part);
        return Number.isSafeInteger(index) && index > 0;
    });
}
function temporalEaseSide(value) {
    return Array.isArray(value) && value.length >= 1 && value.length <= 3 &&
        value.every(entry => object(entry) && typeof entry.speed === 'number' && Number.isFinite(entry.speed) &&
            typeof entry.influence === 'number' && entry.influence >= 0.1 && entry.influence <= 100);
}
export function requiresTemporalEase(operation, args) {
    if (operation === 'property.get')
        return args.includeTemporalEase === true && args.includeKeyframes !== false;
    return (operation === 'property.keyframes' || operation === 'effect.setParam') && Array.isArray(args.keyframes) &&
        args.keyframes.some(key => object(key) && (key.easeIn !== undefined || key.easeOut !== undefined));
}
function keyframeProblems(keyframes) {
    if (!Array.isArray(keyframes))
        return ['keyframes must be an array of {time, value}'];
    const problems = [];
    keyframes.forEach((key, index) => {
        if (!object(key)) {
            problems.push(`keyframes[${index}] must be an object with time and value`);
            return;
        }
        if (!Number.isFinite(finiteNumber(key.time)))
            problems.push(`keyframes[${index}].time must be a finite number`);
        if (key.value === undefined)
            problems.push(`keyframes[${index}].value is required`);
        if (key.easeIn !== undefined || key.easeOut !== undefined) {
            if (!temporalEaseSide(key.easeIn) || !temporalEaseSide(key.easeOut) || key.easeIn.length !== key.easeOut.length) {
                problems.push(`keyframes[${index}] requires equal easeIn/easeOut arrays of 1..3 {speed, influence} entries with finite speed and influence in [0.1,100]`);
            }
            if ((key.inInterpolation !== undefined && key.inInterpolation !== 'BEZIER') ||
                (key.outInterpolation !== undefined && key.outInterpolation !== 'BEZIER')) {
                problems.push(`keyframes[${index}] temporal ease requires BEZIER interpolation`);
            }
        }
    });
    return problems;
}
function effectParamProblems(args) {
    const problems = [];
    const params = object(args.params) ? args.params : undefined;
    if (present(args.params) && !params)
        problems.push('params must be an object of parameter names and values');
    if (present(args.keyframes)) {
        problems.push(...keyframeProblems(args.keyframes));
        if (!(present(args.param) ? namedOrIndexed(args.param) : params && Object.keys(params).length === 1)) {
            problems.push('effect keyframes require param or a params object with exactly one key');
        }
    }
    else if (present(args.param) && !params && !namedOrIndexed(args.param)) {
        problems.push('param must be a name or positive integer index');
    }
    if (!params && present(args.param) && !Array.isArray(args.keyframes) && args.value === undefined) {
        problems.push('value is required when setting a single param');
    }
    return problems;
}
function markerProblems(args) {
    if (!present(args.markers)) {
        return Number.isFinite(finiteNumber(args.time)) ? [] : ['time must be finite when markers is omitted'];
    }
    if (!Array.isArray(args.markers))
        return ['markers must be an array'];
    const problems = [];
    args.markers.forEach((marker, index) => {
        if (!object(marker) || !Number.isFinite(finiteNumber(marker.time))) {
            problems.push(`markers[${index}].time must be a finite number`);
        }
    });
    return problems;
}
function vector(value, length, min = -Infinity, max = Infinity) {
    return Array.isArray(value) && value.length === length &&
        value.every(n => typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max);
}
function outlineProblems(args) {
    const problems = [];
    const { path, source, selected, color, position, time } = args;
    if ([path !== undefined, source !== undefined, selected === true].filter(Boolean).length !== 1 ||
        (selected !== undefined && selected !== true)) {
        problems.push('supply exactly one of path, source, or selected:true');
    }
    if (path !== undefined) {
        if (!object(path) || !Array.isArray(path.vertices) || path.vertices.length < 2 ||
            !path.vertices.every(point => vector(point, 2)) || (path.closed !== undefined && path.closed !== true)) {
            problems.push('path requires at least two finite [x,y] vertices and closed:true if provided');
        }
        else {
            for (const field of ['inTangents', 'outTangents']) {
                const tangents = path[field];
                if (tangents !== undefined && (!Array.isArray(tangents) || tangents.length !== path.vertices.length ||
                    !tangents.every(point => vector(point, 2))))
                    problems.push(field + ' must contain one finite [x,y] offset per vertex');
            }
        }
    }
    if (source !== undefined) {
        if (!object(source) || !propertyPathValid(source.propertyPath)) {
            problems.push('source requires a layer reference and a valid propertyPath');
        }
        else
            problems.push(...layerProblems(source, true).map(problem => 'source.' + problem));
    }
    if (color !== undefined && !vector(color, 3, 0, 1))
        problems.push('color requires RGB in [0,1]');
    if (position !== undefined && (path === undefined || !vector(position, 2)))
        problems.push('position requires a supplied path and [x,y]');
    if (time !== undefined && (path !== undefined || typeof time !== 'number' || !Number.isFinite(time))) {
        problems.push('time requires a source or selection and finite seconds');
    }
    return problems;
}
function validControl(type, value, items) {
    switch (type) {
        case 'slider':
        case 'angle': return typeof value === 'number' && Number.isFinite(value);
        case 'point': return vector(value, 2);
        case 'color': return vector(value, 4, 0, 1);
        case 'checkbox': return typeof value === 'boolean' || value === 0 || value === 1;
        case 'dropdown':
            return Array.isArray(items) && items.every(item => typeof item === 'string' && /\S/.test(item) && !/[|\\]/.test(item)) &&
                new Set(items).size === items.length && typeof value === 'number' && Number.isInteger(value) &&
                value >= 1 && value <= items.length && items[value - 1] !== '(-';
        default: return false;
    }
}
function targetProblems(args, field) {
    const rows = args[field];
    if (!Array.isArray(rows) || (field === 'targets' && !rows.length))
        return [field + ' must be an array of property targets'];
    const problems = [];
    rows.forEach((row, i) => {
        if (!object(row) || typeof row.layerId !== 'number' || !positiveInteger(row.layerId) || !propertyPathValid(row.propertyPath)) {
            problems.push(field + '[' + i + '] requires a positive layerId and propertyPath');
        }
        else if (field === 'bindings' && (!nonEmptyString(row.expression) || !row.expression.trim())) {
            problems.push('bindings[' + i + '] requires an expression');
        }
    });
    return problems;
}
/** Check arguments that can be validated without opening a project or touching disk. */
export function argumentProblems(name, args) {
    const operation = name.startsWith('local.') ? name.slice('local.'.length) : name;
    const problems = [];
    if (NEEDS_COMP.has(operation) && !positiveInteger(args.compId))
        problems.push('compId must be a positive integer');
    if (NEEDS_LAYER.has(operation) || operation === 'marker.list' || operation === 'marker.add') {
        problems.push(...layerProblems(args, NEEDS_LAYER.has(operation)));
    }
    if (operation.startsWith('property.') && operation !== 'property.bake' && !propertyPathValid(args.propertyPath)) {
        problems.push('propertyPath must be a non-empty path string or array of names, indices, or guarded {index?,name?,matchName?} selectors');
    }
    switch (operation) {
        case 'layer.list':
            if (args.offset !== undefined && (typeof args.offset !== 'number' || !Number.isSafeInteger(args.offset) || args.offset < 0)) {
                problems.push('offset must be a non-negative safe integer');
            }
            if (args.limit !== undefined && (typeof args.limit !== 'number' || !Number.isInteger(args.limit) || args.limit < 1 || args.limit > 100)) {
                problems.push('limit must be an integer from 1 to 100');
            }
            for (const key of ['meta', 'all']) {
                if (args[key] !== undefined && typeof args[key] !== 'boolean')
                    problems.push(key + ' must be a boolean');
            }
            if (args.all === true && (args.offset !== undefined || args.limit !== undefined || args.meta === true)) {
                problems.push('all:true cannot be combined with offset, limit, or meta:true');
            }
            if (args.fields !== undefined && (!Array.isArray(args.fields) || !args.fields.length || args.fields.length > 100 || !args.fields.every(isLayerListField))) {
                problems.push('fields must be an array of 1..100 supported layer field names');
            }
            break;
        case 'layer.createShape':
            if (args.shape !== 'ellipse' && args.shape !== 'rectangle')
                problems.push('shape must be ellipse or rectangle');
            if (!vector(args.size, 2, Number.MIN_VALUE))
                problems.push('size must be [positiveWidth, positiveHeight]');
            if (!vector(args.color, 3, 0, 1))
                problems.push('color requires RGB in [0,1]');
            if (args.position !== undefined && !vector(args.position, 2))
                problems.push('position must be [x,y]');
            if (args.roundness !== undefined && (args.shape !== 'rectangle' || typeof args.roundness !== 'number' ||
                !Number.isFinite(args.roundness) || args.roundness < 0))
                problems.push('roundness requires a rectangle and a non-negative number');
            break;
        case 'layer.createOutline':
            problems.push(...outlineProblems(args));
            break;
        case 'layer.extrude':
            if (typeof args.depth !== 'number' || !Number.isFinite(args.depth) || args.depth <= 0)
                problems.push('depth must be a positive finite number');
            if (args.renderer !== undefined && (!nonEmptyString(args.renderer) || !args.renderer.trim()))
                problems.push('renderer must be a nonblank name');
            break;
        case 'layer.createCamera': {
            const { position, pointOfInterest, zoom, name } = args;
            if (name !== undefined && (!nonEmptyString(name) || !name.trim()))
                problems.push('name must be nonblank');
            if (position !== undefined && !vector(position, 3))
                problems.push('position must be finite [x,y,z]');
            if (pointOfInterest !== undefined && !vector(pointOfInterest, 3))
                problems.push('pointOfInterest must be finite [x,y,z]');
            if (Array.isArray(position) && Array.isArray(pointOfInterest) && position.length === 3 &&
                pointOfInterest.length === 3 && position.every((value, i) => value === pointOfInterest[i])) {
                problems.push('camera position and point of interest must be distinct');
            }
            if (zoom !== undefined && (typeof zoom !== 'number' || !Number.isFinite(zoom) || zoom <= 0))
                problems.push('zoom must be a positive finite number');
            break;
        }
        case 'motion.rig': {
            if (!nonEmptyString(args.name) || !args.name.trim())
                problems.push('name is required');
            const names = new Set();
            if (!Array.isArray(args.controls) || !args.controls.length)
                problems.push('controls must be a non-empty array');
            else
                args.controls.forEach((control, i) => {
                    if (!object(control) || !nonEmptyString(control.name) || !control.name.trim() ||
                        names.has(control.name) || !validControl(control.type, control.value, control.items)) {
                        problems.push('controls[' + i + '] requires a unique name, supported type and matching value');
                    }
                    else
                        names.add(control.name);
                });
            problems.push(...targetProblems(args, 'bindings'));
            break;
        }
        case 'property.bake':
            problems.push(...targetProblems(args, 'targets'));
            for (const key of ['startFrame', 'endFrame', 'stepFrames']) {
                const n = args[key];
                if (n !== undefined && (typeof n !== 'number' || !Number.isInteger(n) || n < (key === 'stepFrames' ? 1 : 0))) {
                    problems.push(key + ' must be a valid integer frame count');
                }
            }
            if (typeof args.startFrame === 'number' && typeof args.endFrame === 'number' && args.endFrame < args.startFrame) {
                problems.push('endFrame must be >= startFrame');
            }
            break;
        case 'comp.create':
            if (!nonEmptyString(args.name))
                problems.push('name must be a non-empty string');
            problems.push(...compositionProblems(args, true));
            break;
        case 'comp.update':
            problems.push(...compositionProblems(args, false));
            break;
        case 'folder.create':
            if (!nonEmptyString(args.name))
                problems.push('name must be a non-empty string');
            break;
        case 'layer.createText':
            if (typeof args.text !== 'string')
                problems.push('text must be a string');
            break;
        case 'layer.replaceSource':
            if (!positiveInteger(args.itemId))
                problems.push('itemId must be a positive integer');
            if (args.expectedSourceId !== undefined && !positiveInteger(args.expectedSourceId)) {
                problems.push('expectedSourceId must be a positive integer');
            }
            if (args.fixExpressions !== undefined && typeof args.fixExpressions !== 'boolean') {
                problems.push('fixExpressions must be a boolean');
            }
            break;
        case 'item.update':
        case 'layer.addItem':
            if (!positiveInteger(args.itemId))
                problems.push('itemId must be a positive integer');
            if (args.requireNative3D !== undefined && typeof args.requireNative3D !== 'boolean') {
                problems.push('requireNative3D must be a boolean');
            }
            break;
        case 'property.get':
            if (args.includeTemporalEase !== undefined && typeof args.includeTemporalEase !== 'boolean') {
                problems.push('includeTemporalEase must be a boolean');
            }
            if (args.tree !== undefined && typeof args.tree !== 'boolean') {
                if (!object(args.tree))
                    problems.push('tree must be a boolean or options object');
                else {
                    if (Object.keys(args.tree).some(field => !['maxDepth', 'maxNodes', 'includeValues'].includes(field)))
                        problems.push('tree contains unknown options');
                    for (const [field, max] of [['maxDepth', 8], ['maxNodes', 1000]]) {
                        const v = args.tree[field];
                        if (v !== undefined && (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1 || v > max))
                            problems.push('tree.' + field + ' must be an integer from 1 to ' + max);
                    }
                    if (args.tree.includeValues !== undefined && typeof args.tree.includeValues !== 'boolean')
                        problems.push('tree.includeValues must be a boolean');
                }
            }
            break;
        case 'property.set':
            if (args.value === undefined)
                problems.push('value is required');
            break;
        case 'property.keyframes':
            problems.push(...keyframeProblems(args.keyframes));
            break;
        case 'property.expression':
            if (typeof args.expression !== 'string')
                problems.push('expression must be a string');
            break;
        case 'script.execute':
            if (typeof args.script !== 'string')
                problems.push('script must be a string');
            break;
        case 'effect.add':
            if (!nonEmptyString(args.matchName))
                problems.push('matchName must be a non-empty string');
            break;
        case 'effect.remove':
        case 'effect.setParam':
            if (!namedOrIndexed(args.effect))
                problems.push('effect must be a name or positive integer index');
            if (operation === 'effect.setParam')
                problems.push(...effectParamProblems(args));
            break;
        case 'marker.add':
            problems.push(...markerProblems(args));
            break;
        case 'project.importFile':
            if (!filePath(args.path))
                problems.push('path must be a non-empty file path');
            if (args.requireNative3D !== undefined && typeof args.requireNative3D !== 'boolean') {
                problems.push('requireNative3D must be a boolean');
            }
            if (requiresNative3D(operation, args)) {
                if (!isModelPath(args.path)) {
                    problems.push('requireNative3D requires a GLB, GLTF, OBJ or FBX path');
                }
                if (!positiveInteger(args.compId) || args.addToComp === false)
                    problems.push('requireNative3D requires compId with addToComp enabled');
                if (args.sequence === true || args.forceAlphabetical === true) {
                    problems.push('native 3D model import does not support sequence or forceAlphabetical');
                }
            }
            break;
        case 'preset.apply':
        case 'audio.waveform':
            if (!filePath(args.path))
                problems.push('path must be a non-empty file path');
            break;
        case 'project.save':
        case 'project.snapshot':
        case 'preset.find':
            if (present(args.path) && args.path !== '' && !filePath(args.path))
                problems.push('path must be a file path string');
            break;
        case 'render.add':
            if (present(args.outputPath) && args.outputPath !== '' && !filePath(args.outputPath)) {
                problems.push('outputPath must be a file path string');
            }
            break;
        case 'render.startAsync':
            if (!filePath(args.projectPath))
                problems.push('projectPath must be a non-empty file path');
            if (present(args.outputPath) && !filePath(args.outputPath))
                problems.push('outputPath must be a file path string');
            if (present(args.rqIndex) && !positiveInteger(args.rqIndex))
                problems.push('rqIndex must be a positive integer');
            if (present(args.rqIndex) && nonEmptyString(args.compName))
                problems.push('compName and rqIndex are mutually exclusive');
            break;
        case 'frame.preview': {
            const isFrame = (value) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
            const selectors = [args.frame, args.time, args.frames].filter(value => value !== undefined);
            if (selectors.length > 1)
                problems.push('frame, time and frames are mutually exclusive');
            if (args.frame !== undefined && !isFrame(args.frame)) {
                problems.push('frame must be a non-negative integer');
            }
            if (args.time !== undefined && (typeof args.time !== 'number' || !Number.isFinite(args.time) || args.time < 0)) {
                problems.push('time must be non-negative composition seconds');
            }
            if (args.frames !== undefined && (!Array.isArray(args.frames) || args.frames.length < 1 ||
                args.frames.length > maxPreviewFrames || !args.frames.every(isFrame))) {
                problems.push('frames must be an array of 1..' + maxPreviewFrames + ' non-negative integers');
            }
            if (args.inline !== undefined && typeof args.inline !== 'boolean')
                problems.push('inline must be a boolean');
            if (args.requireFullResolution !== undefined && typeof args.requireFullResolution !== 'boolean') {
                problems.push('requireFullResolution must be a boolean');
            }
            if (args.compareSaved !== undefined) {
                if (args.frame === undefined || !isFrame(args.frame))
                    problems.push('compareSaved requires one explicit zero-based frame');
                if (!object(args.compareSaved) || !filePath(args.compareSaved.outputModuleTemplate)) {
                    problems.push('compareSaved requires an installed PNG outputModuleTemplate');
                }
                else if (args.compareSaved.renderSettingsTemplate !== undefined && !filePath(args.compareSaved.renderSettingsTemplate)) {
                    problems.push('compareSaved.renderSettingsTemplate must name an installed render settings template');
                }
            }
            break;
        }
        case 'frame.capture': {
            if (args.outputModuleTemplate !== undefined && !filePath(args.outputModuleTemplate))
                problems.push('outputModuleTemplate must be a non-empty template name');
            if (args.renderSettingsTemplate !== undefined && !filePath(args.renderSettingsTemplate))
                problems.push('renderSettingsTemplate must be a non-empty template name');
            const frame = finiteNumber(args.frame);
            if (!Number.isInteger(frame) || frame < 0)
                problems.push('frame must be a non-negative integer');
            if (!filePath(args.projectPath))
                problems.push('projectPath must be a non-empty file path');
            if (!filePath(args.outputPath))
                problems.push('outputPath must be a non-empty file path');
            if (!nonEmptyString(args.compName))
                problems.push('compName must be a non-empty string');
            break;
        }
        case 'dialog.dismiss':
            if (!positiveInteger(args.hwnd))
                problems.push('hwnd must be a positive integer');
            break;
    }
    return problems;
}
//# sourceMappingURL=argument-checks.js.map
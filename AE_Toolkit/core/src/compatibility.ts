import type { BridgeHello, ConnectionInfo } from './types.js';
import { resolveAeExecutable } from './ae-install.js';

type Host = BridgeHello['app'];
type Features = NonNullable<Host['features']>;
const nonempty = (s: unknown, max = 256) =>
  typeof s === 'string' && s.length && s.length <= max && !s.includes('\0') ? s : undefined;

export function hostMajor(version: unknown): number | null {
  const digits = typeof version === 'string' && /^(\d{1,2})(?:\.\d+){0,3}(?:x\d+)?$/i.exec(version.trim());
  return digits ? Number(digits[1]) || null : null;
}

// A late identity-only hello must not erase a newer project.info observation.
export function mergeHostApp(previous: Host | undefined, input: unknown, project: boolean): Host {
  const raw = (input && typeof input === 'object' ? input : {}) as Partial<Host>;
  const version = hostMajor(raw.version) ? raw.version! : previous?.version || '';
  const prior = previous && hostMajor(previous.version) && hostMajor(previous.version) !== hostMajor(version)
    ? undefined : previous;
  const app: Host = { name: nonempty(raw.name) || prior?.name || 'After Effects', version };
  for (const field of ['build', 'buildName', 'installPath'] as const) {
    const value = nonempty(raw[field], field === 'installPath' ? 2048 : 128) || prior?.[field];
    if (value) app[field] = value;
  }
  const build = raw.buildNumber ?? prior?.buildNumber;
  if (typeof build === 'number' && Number.isSafeInteger(build) && build >= 0) app.buildNumber = build;
  const f = raw.features;
  if (!project && prior?.features?.compId != null) app.features = prior.features;
  else if (f && typeof f === 'object') {
    const flag = (v: unknown) => typeof v === 'boolean' ? v : null;
    app.features = {
      compId: Number.isSafeInteger(f.compId) && f.compId! > 0 ? f.compId : null,
      layerId: flag(f.layerId), motionRig: flag(f.motionRig), propertyBake: flag(f.propertyBake),
      framePreview: flag(f.framePreview), renderers: Array.isArray(f.renderers)
        ? f.renderers.filter(v => !!nonempty(v)).slice(0,32) : null,
    };
  } else if (!project && prior?.features) app.features = prior.features;
  return app;
}

export function featureHints(features?: Features) {
  const hints: string[] = [];
  if (features?.framePreview === false) hints.push('实时预览不可用。仅在目标是已保存版本时使用 frame.capture，未保存改动用属性回读核对。');
  if (features?.layerId === false) hints.push('图层 ID 不可用。重新读取 layer.list，按唯一名称和当前索引定位。');
  if (features?.motionRig === false) hints.push('控制器不可用。按目标属性使用 property.expression 或 property.keyframes。');
  if (features?.propertyBake === false) hints.push('烘焙不可用。保留表达式版，需关键帧时先读取各采样时刻的值。');
  if (features?.renderers && !features.renderers.some(v => v === 'ADBE Calder' || v === 'ADBE Ernst')) {
    hints.push('当前合成无受支持的挤出渲染器。保留二维轮廓，不自动切换其他工程。');
  }
  return hints;
}

export function compatibility(info: ConnectionInfo, mode: string, headlessMajor?: number | null) {
  const headless = mode === 'headless';
  const host = !headless && info.connected ? info.afterEffects : undefined;
  const major = headless ? headlessMajor ?? null : hostMajor(host?.version);
  const target = major != null && [25,26,27].includes(major);
  const features = host?.features;
  const match = headless && major ? {version:String(major)} : host;
  const aerender = resolveAeExecutable('aerender', {host:match});
  return {
    platform: process.platform, mode, major, year: target ? 2000 + major! : null,
    target: major === null ? 'unknown' : target ? '2025-2027' : 'best-effort',
    versionSource: headless ? 'configured-binary' : host ? 'live' : 'none',
    features: features ?? null, aerender,
    hints: [...featureHints(features), ...(aerender.reason ? [aerender.reason] : [])],
    refresh: 'project.info 更新当前合成能力。null 表示尚未检测，实际执行以目标合成为准。',
  };
}

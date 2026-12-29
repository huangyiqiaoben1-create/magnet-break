import type { Language, QualityLevel, Settings } from '../../shared/types';

export const DEFAULT_BINDINGS: Record<string, string> = {
  forward: 'KeyW',
  back: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  jump: 'Space',
  dash: 'ShiftLeft',
  slide: 'ControlLeft',
  fire: 'Mouse0',
  altFire: 'Mouse2',
  reload: 'KeyR',
  magnet: 'KeyE',
  magnetMode: 'KeyQ',
  swing: 'KeyC',
  interact: 'KeyF',
  ability: 'KeyG',
  view: 'KeyV',
  map: 'KeyM',
  journal: 'KeyJ',
  scoreboard: 'Tab',
  pause: 'Escape',
  weapon1: 'Digit1',
  weapon2: 'Digit2',
  ping: 'Mouse1',
  inventory: 'KeyI',
};

export const isMobileDevice = (): boolean => {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent.toLowerCase();
  return (
    /android|iphone|ipad|ipod|mobile|silk|kindle/.test(ua) ||
    (navigator.maxTouchPoints > 1 && window.innerWidth < 1180)
  );
};

/** OS-level reduced-motion preference (matchMedia). */
export const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Effective motion reduction: explicit setting OR the OS preference. */
export const motionReduced = (s: { reduceMotion: boolean }): boolean =>
  s.reduceMotion || prefersReducedMotion();

const detectQuality = (): QualityLevel => {
  if (typeof window === 'undefined') return 'medium';
  if (isMobileDevice()) {
    const mem = (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? 4;
    return mem >= 6 && window.devicePixelRatio >= 2 ? 'medium' : 'low';
  }
  const cores = navigator.hardwareConcurrency ?? 4;
  if (cores >= 12) return 'high';
  if (cores >= 6) return 'medium';
  return 'low';
};

export const defaultSettings = (): Settings => ({
  quality: detectQuality(),
  fov: 78,
  fpsLimit: 0,
  shadows: true,
  particles: 1,
  drawDistance: 220,
  cameraShake: true,
  bloom: true,
  motionBlur: false,
  resolutionScale: 1,
  mouseSensitivity: 1,
  touchSensitivity: 1,
  gyroEnabled: false,
  gyroSensitivity: 1,
  aimAssist: isMobileDevice() ? 0.45 : 0.12,
  invertY: false,
  handedness: 'right',
  touchMode: 'auto',
  touchButtonScale: 1,
  touchButtonOpacity: 0.72,
  touchFireStick: false,
  touchPreset: 'two-thumb',
  stickType: 'fixed',
  touchHaptics: true,
  bindings: { ...DEFAULT_BINDINGS },
  masterVolume: 0.8,
  musicVolume: 0.35,
  sfxVolume: 0.85,
  uiVolume: 0.6,
  defaultView: 'third',
  cameraDistance: 4.4,
  cameraShoulder: 0.55,
  deathCams: true,
  crosshairColor: '#7ff4ff',
  colorblind: false,
  reduceMotion: prefersReducedMotion(),
  showFps: false,
  showDamageNumbers: true,
  crossPlay: true,
  arenaEvents: true,
  language: 'ja',
  wildDetail: 'full',
});

const clampNum = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

const boolOr = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);

/** Validate + clamp every settings field; unknown/corrupt fields fall back to safe defaults. */
export const sanitizeSettings = (raw: unknown): Settings => {
  const base = defaultSettings();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const parsed = raw as Partial<Settings>;
  const merged: Settings = { ...base, ...parsed };
  merged.bindings = { ...base.bindings, ...(parsed.bindings && typeof parsed.bindings === 'object' ? parsed.bindings : {}) };
  for (const k of Object.keys(merged.bindings)) {
    if (typeof merged.bindings[k] !== 'string' || !merged.bindings[k]) merged.bindings[k] = base.bindings[k] ?? '';
  }
  for (const k of Object.keys(base.bindings)) {
    if (typeof merged.bindings[k] !== 'string' || !merged.bindings[k]) merged.bindings[k] = base.bindings[k];
  }
  merged.fov = clampNum(merged.fov, 60, 110, base.fov);
  merged.fpsLimit = Math.round(clampNum(merged.fpsLimit, 0, 240, base.fpsLimit));
  merged.particles = clampNum(merged.particles, 0.25, 1.5, base.particles);
  merged.drawDistance = clampNum(merged.drawDistance, 80, 500, base.drawDistance);
  merged.resolutionScale = clampNum(merged.resolutionScale, 0.5, 1.5, base.resolutionScale);
  merged.mouseSensitivity = clampNum(merged.mouseSensitivity, 0.15, 4, base.mouseSensitivity);
  merged.touchSensitivity = clampNum(merged.touchSensitivity, 0.15, 4, base.touchSensitivity);
  merged.gyroSensitivity = clampNum(merged.gyroSensitivity, 0.15, 4, base.gyroSensitivity);
  merged.aimAssist = clampNum(merged.aimAssist, 0, 1, base.aimAssist);
  merged.touchButtonScale = clampNum(merged.touchButtonScale, 0.7, 1.4, base.touchButtonScale);
  merged.touchButtonOpacity = clampNum(merged.touchButtonOpacity, 0.25, 1, base.touchButtonOpacity);
  merged.masterVolume = clampNum(merged.masterVolume, 0, 1, base.masterVolume);
  merged.musicVolume = clampNum(merged.musicVolume, 0, 1, base.musicVolume);
  merged.sfxVolume = clampNum(merged.sfxVolume, 0, 1, base.sfxVolume);
  merged.uiVolume = clampNum(merged.uiVolume, 0, 1, base.uiVolume);
  merged.cameraDistance = clampNum(merged.cameraDistance, 2.2, 8, base.cameraDistance);
  merged.cameraShoulder = clampNum(merged.cameraShoulder, -1.2, 1.2, base.cameraShoulder);
  for (const key of [
    'shadows',
    'cameraShake',
    'bloom',
    'motionBlur',
    'gyroEnabled',
    'touchFireStick',
    'invertY',
    'colorblind',
    'reduceMotion',
    'showFps',
    'showDamageNumbers',
    'crossPlay',
    'arenaEvents',
  ] as const) {
    (merged as unknown as Record<string, unknown>)[key] = boolOr(parsed[key], base[key] as boolean);
  }
  merged.quality = (['low', 'medium', 'high', 'ultra', 'boost'] as const).includes(merged.quality) ? merged.quality : base.quality;
  merged.touchMode = (['auto', 'on', 'off'] as const).includes(merged.touchMode) ? merged.touchMode : base.touchMode;
  merged.touchPreset = merged.touchPreset === 'three-finger' || merged.touchPreset === 'claw' ? merged.touchPreset : 'two-thumb';
  merged.stickType = merged.stickType === 'floating' ? 'floating' : 'fixed';
  merged.handedness = merged.handedness === 'left' ? 'left' : 'right';
  merged.touchHaptics = boolOr(parsed.touchHaptics, base.touchHaptics as boolean);
  if (Array.isArray(parsed.touchHidden)) {
    const clean = parsed.touchHidden.filter((v): v is string => typeof v === 'string' && /^[a-z0-9]+$/i.test(v));
    if (clean.length) merged.touchHidden = [...new Set(clean)];
    else delete merged.touchHidden;
  } else {
    delete merged.touchHidden;
  }
  merged.defaultView = merged.defaultView === 'first' ? 'first' : 'third';
  merged.language = (merged.language === 'en' ? 'en' : 'ja') as Language;
  merged.wildDetail = merged.wildDetail === 'near' ? 'near' : 'full';
  merged.crosshairColor = /^#[0-9a-fA-F]{6}$/.test(String(merged.crosshairColor || ''))
    ? String(merged.crosshairColor)
    : base.crosshairColor;

  // Sanitise the optional custom touch-button layout (normalised screen coords 0..1).
  const rawLayout = parsed.touchLayout;
  if (rawLayout && typeof rawLayout === 'object' && !Array.isArray(rawLayout)) {
    const clean: Record<string, { x: number; y: number }> = {};
    for (const [key, val] of Object.entries(rawLayout as Record<string, unknown>)) {
      if (!/^[a-z0-9]+$/i.test(key) || !val || typeof val !== 'object') continue;
      const o = val as { x?: unknown; y?: unknown };
      if (typeof o.x !== 'number' || !Number.isFinite(o.x) || typeof o.y !== 'number' || !Number.isFinite(o.y)) continue;
      clean[key] = {
        x: clampNum(o.x, 0.04, 0.96, 0.5),
        y: clampNum(o.y, 0.08, 0.92, 0.5),
      };
    }
    if (Object.keys(clean).length) merged.touchLayout = clean;
    else delete merged.touchLayout;
  } else {
    delete merged.touchLayout;
  }
  return merged;
};

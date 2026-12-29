import type { Settings } from '../../shared/types';
import type { ActionName } from './InputManager';

export type TouchPreset = 'two-thumb' | 'three-finger' | 'claw';
export type StickType = 'fixed' | 'floating';
export const PRESET_IDS: TouchPreset[] = ['two-thumb', 'three-finger', 'claw'];

export interface BtnDef {
  action: ActionName;
  label: string;
  sub?: string;
  /** 'circle' uses d (diameter); 'pill' uses w×h. Sizes are px at layout unit 1. */
  shape: 'circle' | 'pill';
  d?: number;
  w?: number;
  h?: number;
  cls?: string;
}

export interface NormPos {
  x: number;
  y: number;
}

/** Base button set. Positions come from the layout engine (presets / custom overrides). */
export const BTNS: BtnDef[] = [
  { action: 'fire', label: 'FIRE', sub: '撃つ', shape: 'circle', d: 96, cls: 'tc-fire' },
  { action: 'jump', label: 'JUMP', sub: '跳', shape: 'circle', d: 78, cls: 'tc-jump' },
  { action: 'magnet', label: 'MAG', sub: '磁力', shape: 'circle', d: 66, cls: 'tc-mag' },
  { action: 'ability', label: 'ULT', sub: '特殊', shape: 'circle', d: 62, cls: 'tc-ability' },
  { action: 'dash', label: 'DASH', sub: '加速', shape: 'circle', d: 58, cls: 'tc-dash' },
  { action: 'slide', label: 'SLIDE', sub: '滑走', shape: 'circle', d: 54, cls: 'tc-slide' },
  { action: 'swing', label: 'SWING', sub: '振り', shape: 'circle', d: 54, cls: 'tc-swing' },
  { action: 'altFire', label: 'ALT', sub: '副', shape: 'pill', w: 48, h: 44, cls: 'tc-alt' },
  { action: 'interact', label: 'USE', sub: '接続', shape: 'pill', w: 52, h: 44, cls: 'tc-use' },
  { action: 'magnetMode', label: 'MODE', sub: '極性', shape: 'pill', w: 52, h: 44, cls: 'tc-mode' },
  { action: 'view', label: 'VIEW', sub: '視点', shape: 'pill', w: 48, h: 44, cls: 'tc-view' },
  { action: 'reload', label: 'R', sub: '換装', shape: 'pill', w: 46, h: 44, cls: 'tc-reload' },
  { action: 'weapon1', label: '1', shape: 'pill', w: 42, h: 44, cls: 'tc-w1' },
  { action: 'weapon2', label: '2', shape: 'pill', w: 42, h: 44, cls: 'tc-w2' },
  { action: 'pause', label: 'II', sub: '停止', shape: 'pill', w: 48, h: 44, cls: 'tc-pause' },
];

/**
 * Preset button anchors as fractions of the *safe area* (0..1, y from top),
 * authored right-handed. Left-handed mirrors x at apply time.
 * Two-thumb: left thumb = move stick, right thumb = camera drag + FIRE/JUMP cluster,
 * index finger = aux pills on top, middle/ring = upper action cluster.
 */
export const PRESETS: Record<TouchPreset, Record<string, NormPos>> = {
  'two-thumb': {
    // bottom-right thumb cluster
    fire: { x: 0.775, y: 0.735 },
    jump: { x: 0.895, y: 0.875 },
    magnet: { x: 0.905, y: 0.615 },
    ability: { x: 0.7, y: 0.53 },
    dash: { x: 0.625, y: 0.845 },
    slide: { x: 0.545, y: 0.76 },
    swing: { x: 0.475, y: 0.665 },
    // top edge pills — right side (index finger), left side (pause/alt)
    view: { x: 0.955, y: 0.055 },
    magnetMode: { x: 0.885, y: 0.055 },
    interact: { x: 0.815, y: 0.055 },
    reload: { x: 0.745, y: 0.055 },
    weapon1: { x: 0.685, y: 0.055 },
    weapon2: { x: 0.625, y: 0.055 },
    pause: { x: 0.045, y: 0.055 },
    altFire: { x: 0.125, y: 0.055 },
  },
  'three-finger': {
    // same thumb cluster, but slide/swing/dash/ability move to a right-edge
    // strip for the right index/middle finger
    fire: { x: 0.775, y: 0.735 },
    jump: { x: 0.895, y: 0.875 },
    magnet: { x: 0.905, y: 0.615 },
    ability: { x: 0.88, y: 0.33 },
    dash: { x: 0.97, y: 0.27 },
    slide: { x: 0.965, y: 0.42 },
    swing: { x: 0.8, y: 0.3 },
    view: { x: 0.955, y: 0.055 },
    magnetMode: { x: 0.885, y: 0.055 },
    interact: { x: 0.815, y: 0.055 },
    reload: { x: 0.745, y: 0.055 },
    weapon1: { x: 0.685, y: 0.055 },
    weapon2: { x: 0.625, y: 0.055 },
    pause: { x: 0.045, y: 0.055 },
    altFire: { x: 0.125, y: 0.055 },
  },
  claw: {
    // two-thumb base + dedicated floating AIM STICK (right-middle finger)
    fire: { x: 0.8, y: 0.74 },
    jump: { x: 0.9, y: 0.875 },
    magnet: { x: 0.905, y: 0.615 },
    ability: { x: 0.66, y: 0.28 },
    dash: { x: 0.955, y: 0.3 },
    slide: { x: 0.92, y: 0.44 },
    swing: { x: 0.84, y: 0.19 },
    view: { x: 0.955, y: 0.055 },
    magnetMode: { x: 0.885, y: 0.055 },
    interact: { x: 0.815, y: 0.055 },
    reload: { x: 0.745, y: 0.055 },
    weapon1: { x: 0.685, y: 0.055 },
    weapon2: { x: 0.625, y: 0.055 },
    pause: { x: 0.045, y: 0.055 },
    altFire: { x: 0.125, y: 0.055 },
  },
};

/** Move-stick anchor (safe-area fractions) per handedness. */
export const STICK_ANCHOR: Record<'right' | 'left', NormPos> = {
  right: { x: 0.16, y: 0.78 },
  left: { x: 0.84, y: 0.78 },
};
/** Claw aim-stick anchor (floating; the base appears under the finger). */
export const AIM_ANCHOR: NormPos = { x: 0.68, y: 0.55 };

export function presetOf(s: Settings): TouchPreset {
  return s.touchPreset === 'three-finger' || s.touchPreset === 'claw' ? s.touchPreset : 'two-thumb';
}

export function stickTypeOf(s: Settings): StickType {
  return s.stickType === 'floating' ? 'floating' : 'fixed';
}

export function hiddenOf(s: Settings): Set<string> {
  return new Set(s.touchHidden ?? []);
}

/** Normalised safe-area position for a button: custom override wins, then preset. */
export function touchButtonNormPos(
  action: string,
  preset: TouchPreset,
  layout: Record<string, NormPos> | undefined,
  mirror: boolean,
): NormPos | null {
  const custom = layout?.[action];
  if (custom) return { x: custom.x, y: custom.y };
  const p = PRESETS[preset]?.[action] ?? PRESETS['two-thumb'][action];
  if (!p) return null;
  return mirror ? { x: 1 - p.x, y: p.y } : { x: p.x, y: p.y };
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Layout scale unit: ~1.0 on a 400px-min-dimension screen, clamped for tiny/huge viewports. */
export function layoutUnit(sw: number, sh: number, buttonScale: number): number {
  return clamp(Math.min(sw, sh) / 400, 0.72, 1.32) * clamp(buttonScale, 0.7, 1.4);
}

/** Pixel size for a button def at the given unit (with fire-stick enlargement + min touch target). */
export function buttonSize(def: BtnDef, unit: number, fireStick: boolean): { w: number; h: number } {
  if (def.shape === 'circle') {
    const base = def.action === 'fire' && fireStick ? 124 : (def.d ?? 56);
    const d = Math.max(48, base * unit);
    return { w: d, h: d };
  }
  return { w: Math.max(40, (def.w ?? 44) * unit), h: Math.max(40, (def.h ?? 44) * unit) };
}

export interface ButtonRect {
  action: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Pure layout pass: resolve every button to pixel rects inside the safe area.
 * Mirrors what TouchControls.layout() does — kept DOM-free so tests can run it in node.
 */
export function computeButtonRects(opts: {
  viewportW: number;
  viewportH: number;
  insets: { l: number; t: number; r: number; b: number };
  preset: TouchPreset;
  layout?: Record<string, NormPos>;
  mirror: boolean;
  unit: number;
  fireStick?: boolean;
}): ButtonRect[] {
  const { viewportW: w, viewportH: h, insets, preset, layout, mirror, unit } = opts;
  const x0 = insets.l;
  const y0 = insets.t;
  const sw = Math.max(120, w - insets.l - insets.r);
  const sh = Math.max(120, h - insets.t - insets.b);
  const out: ButtonRect[] = [];
  for (const def of BTNS) {
    const norm = touchButtonNormPos(def.action, preset, layout, mirror);
    if (!norm) continue;
    const size = buttonSize(def, unit, !!opts.fireStick);
    const cx = clamp(x0 + norm.x * sw, x0 + size.w / 2 + 3, x0 + sw - size.w / 2 - 3);
    const cy = clamp(y0 + norm.y * sh, y0 + size.h / 2 + 3, y0 + sh - size.h / 2 - 3);
    out.push({ action: def.action, x: cx - size.w / 2, y: cy - size.h / 2, w: size.w, h: size.h });
  }
  return out;
}

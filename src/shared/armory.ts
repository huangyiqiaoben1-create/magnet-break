// ---------------------------------------------------------------------------
// MAGNET BREAK — Armory data & logic (shared, pure)
//
// Weapon categories (ASSAULT / TACTICAL), forge materials, FLUX GEMs,
// 8-stat generation with compatibility trade-offs, skins, capsules, shop
// catalog and salvage tables. Everything here is deterministic given a seed
// so previews, saves and tests agree.
// ---------------------------------------------------------------------------

import type { WeaponCombatMods, WeaponId } from './types';
import { WEAPONS } from './gameData';
import { arsenalSkinById } from './arsenal';

// ---- RNG -------------------------------------------------------------------

export function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const pick = <T>(rng: () => number, arr: readonly T[]): T => arr[Math.floor(rng() * arr.length) % arr.length];

// ---- Rarity -----------------------------------------------------------------

export type RarityId = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic';

export const RARITY_ORDER: RarityId[] = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic'];

export interface RarityInfo {
  id: RarityId;
  label: string;
  jp: string;
  color: number;
  css: string;
  /** Relative weight when rolling material rarity in shops/capsules. */
  weight: number;
  /** Bonus points distributed to weapon params per material of this rarity. */
  power: number;
  /** Salvage yield multiplier. */
  salvage: number;
}

export const RARITIES: Record<RarityId, RarityInfo> = {
  common: { id: 'common', label: 'COMMON', jp: 'コモン', color: 0x9aa7b4, css: '#9aa7b4', weight: 100, power: 1, salvage: 1 },
  uncommon: { id: 'uncommon', label: 'UNCOMMON', jp: 'アンコモン', color: 0x4dffa8, css: '#4dffa8', weight: 55, power: 2, salvage: 2 },
  rare: { id: 'rare', label: 'RARE', jp: 'レア', color: 0x2fe6ff, css: '#2fe6ff', weight: 26, power: 3.5, salvage: 4 },
  epic: { id: 'epic', label: 'EPIC', jp: 'エピック', color: 0x9b5cff, css: '#9b5cff', weight: 11, power: 5.5, salvage: 7 },
  legendary: { id: 'legendary', label: 'LEGENDARY', jp: 'レジェンダリー', color: 0xffa42e, css: '#ffa42e', weight: 4, power: 8, salvage: 12 },
  mythic: { id: 'mythic', label: 'MYTHIC', jp: 'ミシック', color: 0xff4d8d, css: '#ff4d8d', weight: 1.2, power: 12, salvage: 20 },
};

// ---- Materials ---------------------------------------------------------------

export type MatKind = 'core' | 'frame' | 'driver' | 'focus' | 'flux' | 'catalyst' | 'resonator' | 'gem';

export interface MatInfo {
  kind: MatKind;
  label: string;
  jp: string;
  desc: string;
  /** Which params this material feeds during forging (weights 0..1). */
  feeds: Partial<Record<ParamId, number>>;
}

export const MAT_KINDS: MatKind[] = ['core', 'frame', 'driver', 'focus', 'flux', 'catalyst', 'resonator', 'gem'];

export const MATERIALS: Record<MatKind, MatInfo> = {
  core: { kind: 'core', label: 'CORE', jp: 'コア', desc: '基礎品質・基本性能の源。全パラメータにまんべんなく寄与。', feeds: { power: 0.5, handling: 0.4, efficiency: 0.4 } },
  frame: { kind: 'frame', label: 'FRAME', jp: 'フレーム', desc: '安定性と取り回し。HANDLING と PRECISION を底上げ。', feeds: { handling: 1, precision: 0.5, efficiency: 0.4 } },
  driver: { kind: 'driver', label: 'DRIVER', jp: 'ドライバー', desc: '威力と攻撃特性。POWER と COVERAGE を伸ばすが TEMPO を削る。', feeds: { power: 1, coverage: 0.6, tempo: -0.5 } },
  focus: { kind: 'focus', label: 'FOCUS', jp: 'フォーカス', desc: '射程と集束。RANGE と PRECISION を伸ばす。', feeds: { range: 1, precision: 0.7 } },
  flux: { kind: 'flux', label: 'FLUX', jp: 'フラックス', desc: '磁力干渉性能。FLUX を伸ばし EFFICIENCY/HANDLING に影響。', feeds: { flux: 1, efficiency: -0.4, handling: -0.3 } },
  catalyst: { kind: 'catalyst', label: 'CATALYST', jp: 'カタリスト', desc: '性能変動の触媒。生成時の上振れ/下振れ幅を変える。', feeds: { power: 0.3, tempo: 0.3, range: 0.3, precision: 0.3, coverage: 0.3, flux: 0.3, handling: 0.3, efficiency: 0.3 } },
  resonator: { kind: 'resonator', label: 'RESONATOR', jp: 'レゾネーター', desc: '派生特性を呼び込む素材。派生タイプの抽選を有利にする。', feeds: { flux: 0.5, range: 0.4, coverage: 0.4 } },
  gem: { kind: 'gem', label: 'GEM', jp: 'ジェム', desc: '特殊性能と外見傾向。投入したジェムの種類が結果に色を添える。', feeds: { power: 0.4, precision: 0.4, flux: 0.4 } },
};

// ---- Parameters ---------------------------------------------------------------

export const PARAM_IDS = ['power', 'tempo', 'range', 'precision', 'coverage', 'flux', 'handling', 'efficiency'] as const;
export type ParamId = (typeof PARAM_IDS)[number];

export const PARAM_INFO: Record<ParamId, { label: string; jp: string; desc: string }> = {
  power: { label: 'POWER', jp: 'パワー', desc: '攻撃力' },
  tempo: { label: 'TEMPO', jp: 'テンポ', desc: '攻撃速度・連射性能' },
  range: { label: 'RANGE', jp: 'レンジ', desc: '射程' },
  precision: { label: 'PRECISION', jp: 'プレシジョン', desc: '精度' },
  coverage: { label: 'COVERAGE', jp: 'カバレッジ', desc: '攻撃範囲' },
  flux: { label: 'FLUX', jp: 'フラックス', desc: '磁力干渉性能' },
  handling: { label: 'HANDLING', jp: 'ハンドリング', desc: '操作性' },
  efficiency: { label: 'EFFICIENCY', jp: '効率', desc: 'エネルギー効率' },
};

// Explicit variant tables

/** Compatibility: raising `from` by 1 point drains `to` by this fraction (per slot). */
export const COMPAT: Record<SlotKind, Record<ParamId, Partial<Record<ParamId, number>>>> = {
  assault: {
    power: { tempo: 0.55, efficiency: 0.18 },
    tempo: { power: 0.4, precision: 0.3 },
    range: { coverage: 0.35, handling: 0.15 },
    precision: { coverage: 0.3, tempo: 0.12 },
    coverage: { precision: 0.45, range: 0.2 },
    flux: { efficiency: 0.3, handling: 0.25 },
    handling: { range: 0.18, power: 0.1 },
    efficiency: { power: 0.15, flux: 0.2 },
  },
  tactical: {
    power: { handling: 0.4, efficiency: 0.3 },
    tempo: { handling: 0.35, range: 0.2 },
    range: { handling: 0.3, coverage: 0.2 },
    precision: { coverage: 0.35, flux: 0.15 },
    coverage: { precision: 0.4, range: 0.25 },
    flux: { efficiency: 0.35, handling: 0.3 },
    handling: { power: 0.2, efficiency: 0.15 },
    efficiency: { power: 0.25, flux: 0.25 },
  },
};

/** Total budget (sum of all params) allowed per slot & quality tier. */
export const PARAM_BUDGET: Record<SlotKind, number> = { assault: 560, tactical: 540 };

export type Params = Record<ParamId, number>;

export const clampParam = (v: number): number => Math.min(100, Math.max(5, Math.round(v)));

/** Apply a delta to one param and drain the others per COMPAT. Returns new params. */
export function applyParamDelta(params: Params, slot: SlotKind, param: ParamId, delta: number): Params {
  const out = { ...params };
  out[param] = clampParam(out[param] + delta);
  const actual = out[param] - params[param];
  if (actual === 0) return out;
  const coeffs = COMPAT[slot][param];
  for (const [k, c] of Object.entries(coeffs) as [ParamId, number][]) {
    out[k] = clampParam(out[k] - actual * c);
  }
  return out;
}

/** Predicted side-effects of raising `param` by `delta` (for the tuning preview). */
export function predictDelta(params: Params, slot: SlotKind, param: ParamId, delta: number): { param: ParamId; delta: number }[] {
  const next = applyParamDelta(params, slot, param, delta);
  return PARAM_IDS.map((p) => ({ param: p, delta: next[p] - params[p] })).filter((d) => d.delta !== 0);
}

export function paramTotal(params: Params): number {
  return PARAM_IDS.reduce((s, p) => s + params[p], 0);
}

// ---- Combat stat translation ---------------------------------------------------
// Every armory parameter maps to a real battlefield multiplier so forged and
// tuned weapons actually behave differently in combat. All outputs are
// multipliers centred on 1.0; the chassis WeaponDef supplies the base values.

/**
 * Convert 0..100 armory params into WeaponCombatMods.
 *   power       → damage        (0.80 .. 1.20)
 *   tempo       → fire interval (0.80 .. 1.16, lower = faster)
 *   range       → range         (0.80 .. 1.20)
 *   precision   → spread        (0.75 .. 1.25, lower = tighter)
 *   coverage    → spread        (wider arc; trades against precision)
 *   flux        → projectile speed (0.85 .. 1.15)
 *   handling    → spread        (stability; lower = tighter)
 *   efficiency  → reload time   (0.80 .. 1.16, lower = faster)
 */
export function combatModsFromParams(params: Params): WeaponCombatMods {
  const p = (k: ParamId) => clampParam(params[k]) / 100;
  return {
    damage: 0.8 + p('power') * 0.4,
    interval: 1.2 - p('tempo') * 0.4,
    range: 0.8 + p('range') * 0.4,
    spread: (1.25 - p('precision') * 0.5) * (1 + p('coverage') * 0.2) * (1.1 - p('handling') * 0.2),
    projSpeed: 0.85 + p('flux') * 0.3,
    reload: 1.2 - p('efficiency') * 0.4,
  };
}

/**
 * Movement-speed multiplier granted by equipped TACTICAL gear.
 * Mobility builds (high HANDLING / TEMPO / EFFICIENCY) let players reclaim
 * the global speed reduction through equipment choice.
 * Range ≈ 0.92 .. 1.28.
 */
export function gearSpeedMult(params: Params): number {
  const mobility =
    clampParam(params.handling) * 0.45 +
    clampParam(params.tempo) * 0.35 +
    clampParam(params.efficiency) * 0.2;
  return 0.92 + (mobility / 100) * 0.36;
}

// ---- Character style ----------------------------------------------------------
// Palette indices 1..5 selectable in the armory character tab; 0 = default.

export const CHARACTER_STYLE_COLORS = [0x8ea3b5, 0x2fe6ff, 0xffa42e, 0x9b5cff, 0xff4d8d] as const;
export const CHARACTER_BACK_UNIT_NAMES = ['NONE', 'THRUSTERS', 'ANTENNA', 'WING ARRAY'] as const;
export const characterStyleColor = (index: number): number =>
  index >= 1 && index <= CHARACTER_STYLE_COLORS.length ? CHARACTER_STYLE_COLORS[index - 1] : 0;

// ---- Categories ----------------------------------------------------------------

export type SlotKind = 'assault' | 'tactical';

export interface ArmoryVariant {
  id: string;
  name: string;
  jp: string;
  desc: string;
  /** Flat multipliers applied to the generated params (per param, 0.85..1.2). */
  mods: Partial<Record<ParamId, number>>;
}

export interface ArmoryCategory {
  id: string;
  slot: SlotKind;
  index: number;
  name: string;
  jp: string;
  desc: string;
  /** The combat chassis this category drives. */
  base: WeaponId;
  role: string;
  variants: ArmoryVariant[];
}

const V = (id: string, name: string, jp: string, desc: string, mods: Partial<Record<ParamId, number>>): ArmoryVariant => ({
  id, name, jp, desc, mods,
});

// Explicit variant tables (3+ per category, per spec).
const cat = (
  id: string, slot: SlotKind, index: number, name: string, jpn: string, d: string,
  base: WeaponId, role: string, variants: ArmoryVariant[],
): ArmoryCategory => ({ id, slot, index, name, jp: jpn, desc: d, base, role, variants });

export const ARMORY_CATEGORIES: ArmoryCategory[] = [
  // ---------------- ASSAULT (15) ----------------
  cat('coil-blaster', 'assault', 1, 'COIL BLASTER', 'コイルブラスター', '標準的な磁力弾。バランスの取れた主力武器。', 'coil', 'ALL-ROUND', [
    V('cb-std', 'STANDARD', 'スタンダード', '標準的な磁力弾。', {}),
    V('cb-surge', 'SURGE', 'サージ', 'チャージ威力を重視。', { power: 1.12, tempo: 0.92 }),
    V('cb-rapid', 'RAPID', 'ラピッド', '連射と取り回しを重視。', { tempo: 1.1, range: 0.92 }),
    V('cb-lance', 'LANCE', 'ランス', '射程と精度を重視。', { range: 1.12, precision: 1.08 }),
  ]),
  cat('pulse-repeater', 'assault', 2, 'PULSE REPEATER', 'パルスリピーター', '高速連射。熱管理との戦い。', 'pulse', 'SUSTAINED', [
    V('pr-std', 'STANDARD', 'スタンダード', '標準連射モデル。', {}),
    V('pr-hose', 'HOSE', 'ホース', 'さらに高い連射性。', { tempo: 1.14, power: 0.9 }),
    V('pr-vent', 'VENT', 'ベント', '冷却効率を重視。', { efficiency: 1.15, handling: 1.05 }),
    V('pr-march', 'MARCH', 'マーチ', '射程を確保した連射。', { range: 1.1, precision: 0.9 }),
  ]),
  cat('arc-disc', 'assault', 3, 'ARC DISC', 'アークディスク', '曲線軌道・反射攻撃の技巧派。', 'arc', 'TRICKSHOT', [
    V('ad-std', 'STANDARD', 'スタンダード', '標準の円盤射出。', {}),
    V('ad-return', 'RETURN', 'リターン', '回収型。手元へ戻る軌道。', { range: 1.1, coverage: 0.9 }),
    V('ad-ricochet', 'RICOCHET', 'リコシェ', '反射型。精度を重視。', { precision: 1.12, range: 0.92 }),
    V('ad-curve', 'CURVE', 'カーブ', '曲線軌道型。範囲を取る。', { coverage: 1.12, precision: 0.9 }),
  ]),
  cat('rail-spear', 'assault', 4, 'RAIL SPEAR', 'レールスピア', '精密チャージ射撃の狙撃系。', 'rail', 'PRECISION', [
    V('rs-std', 'STANDARD', 'スタンダード', '標準のレールスピア。', {}),
    V('rs-pierce', 'PIERCE', 'ピアース', '貫通力を極限まで。', { power: 1.15, tempo: 0.88 }),
    V('rs-long', 'LONGSHOT', 'ロングショット', '超射程型。', { range: 1.18, handling: 0.85 }),
    V('rs-duelist', 'DUELIST', 'デュエリスト', '近距離での精密さ。', { precision: 1.15, range: 0.9 }),
  ]),
  cat('scrap-burst', 'assault', 5, 'SCRAP BURST', 'スクラップバースト', '環境の金属片を弾薬にする散弾。', 'scrap', 'CLOSE RANGE', [
    V('sb-std', 'STANDARD', 'スタンダード', '標準のスクラップ散弾。', {}),
    V('sb-shred', 'SHRED', 'シュレッド', '近接破壊力を重視。', { power: 1.14, range: 0.85 }),
    V('sb-cyclone', 'CYCLONE', 'サイクロン', '範囲を広げる。', { coverage: 1.15, precision: 0.88 }),
    V('sb-harvest', 'HARVEST', 'ハーベスト', '弾薬効率を重視。', { efficiency: 1.15, power: 0.9 }),
  ]),
  cat('burst-driver', 'assault', 6, 'BURST DRIVER', 'バーストドライバー', '爆発・磁力衝撃の面制圧。', 'mortar', 'AREA DENIAL', [
    V('bd-std', 'STANDARD', 'スタンダード', '標準の爆発弾。', {}),
    V('bd-barrage', 'BARRAGE', 'バラージ', '連続着弾を狙う型。', { tempo: 1.1, power: 0.9 }),
    V('bd-crater', 'CRATER', 'クレーター', '一発の破壊力を重視。', { power: 1.16, tempo: 0.85 }),
    V('bd-zone', 'ZONE', 'ゾーン', '制圧範囲を広げる。', { coverage: 1.14, precision: 0.9 }),
  ]),
  cat('resonance-cannon', 'assault', 7, 'RESONANCE CANNON', 'レゾナンスキャノン', '共鳴波で広範囲を削る砲。', 'flak', 'AIRBURST', [
    V('rc-std', 'STANDARD', 'スタンダード', '標準の共鳴砲。', {}),
    V('rc-chord', 'CHORD', 'コード', '多重共鳴で範囲拡大。', { coverage: 1.15, precision: 0.88 }),
    V('rc-pierce', 'PIERCE', 'ピアース', '一点集中の共鳴。', { power: 1.14, coverage: 0.9 }),
    V('rc-sustain', 'SUSTAIN', 'サステイン', '連続共鳴を維持。', { efficiency: 1.12, tempo: 1.05 }),
  ]),
  cat('prism-splitter', 'assault', 8, 'PRISM SPLITTER', 'プリズムスプリッター', '分裂型エネルギー弾の制圧。', 'prism', 'TRIFURCATE', [
    V('ps-std', 'STANDARD', 'スタンダード', '標準のプリズム。', {}),
    V('ps-fork', 'FORK', 'フォーク', '分裂数と範囲を重視。', { coverage: 1.14, precision: 0.9 }),
    V('ps-lens', 'LENS', 'レンズ', '集束精度を重視。', { precision: 1.15, coverage: 0.9 }),
    V('ps-storm', 'STORM', 'ストーム', '連続分裂を狙う。', { tempo: 1.12, power: 0.9 }),
  ]),
  cat('orbit-shards', 'assault', 9, 'ORBIT SHARDS', 'オービットシャード', '回転する金属片で近〜中距離を制す。', 'scrap', 'ORBITAL', [
    V('os-std', 'STANDARD', 'スタンダード', '標準のシャード散布。', {}),
    V('os-carousel', 'CAROUSEL', 'カルーセル', '回転範囲を最大化。', { coverage: 1.16, precision: 0.85 }),
    V('os-edge', 'EDGE', 'エッジ', '一点の切れ味を重視。', { precision: 1.14, coverage: 0.9 }),
    V('os-storm', 'STORM', 'ストーム', '連続放出を重視。', { tempo: 1.12, power: 0.9 }),
  ]),
  cat('vector-beam', 'assault', 10, 'VECTOR BEAM', 'ベクタービーム', '継続照射のエネルギー兵装。', 'coil', 'BEAM', [
    V('vb-std', 'STANDARD', 'スタンダード', '標準のビーム照射。', {}),
    V('vb-focus', 'FOCUS', 'フォーカス', '一点集中の照射。', { precision: 1.15, coverage: 0.85 }),
    V('vb-sweep', 'SWEEP', 'スイープ', '広角スイープ照射。', { coverage: 1.14, precision: 0.88 }),
    V('vb-surge', 'SURGE', 'サージ', '照射出力を重視。', { power: 1.13, efficiency: 0.9 }),
  ]),
  cat('mag-hammer', 'assault', 11, 'MAG HAMMER', 'マグハンマー', '重量級近接攻撃。', 'hammer', 'MELEE', [
    V('mh-impact', 'IMPACT', 'インパクト', '単発の大ダメージ。', { power: 1.18, tempo: 0.8 }),
    V('mh-combo', 'COMBO', 'コンボ', '連続攻撃を重視。', { tempo: 1.15, power: 0.9 }),
    V('mh-wave', 'WAVE', 'ウェーブ', '範囲衝撃波を重視。', { coverage: 1.18, precision: 0.85 }),
  ]),
  cat('flux-claw', 'assault', 12, 'FLUX CLAW', 'フラックスクロー', '高速連続近接攻撃。', 'hammer', 'MELEE', [
    V('fc-rush', 'RUSH', 'ラッシュ', '連撃速度を重視。', { tempo: 1.16, power: 0.88 }),
    V('fc-drain', 'DRAIN', 'ドレイン', '磁力吸収で粘る型。', { flux: 1.12, efficiency: 1.05 }),
    V('fc-punish', 'PUNISH', 'パニッシュ', '一発の重さを重視。', { power: 1.15, tempo: 0.85 }),
  ]),
  cat('vector-edge', 'assault', 13, 'VECTOR EDGE', 'ベクターエッジ', '精密近接攻撃の刃。', 'hammer', 'MELEE', [
    V('ve-edge', 'EDGE', 'エッジ', '精密な一撃。', { precision: 1.16, coverage: 0.85 }),
    V('ve-flurry', 'FLURRY', 'フラリー', '素早い追撃。', { tempo: 1.14, power: 0.88 }),
    V('ve-break', 'BREAK', 'ブレイク', '防御を割る一撃。', { power: 1.14, handling: 0.9 }),
  ]),
  cat('ground-breaker', 'assault', 14, 'GROUND BREAKER', 'グラウンドブレイカー', '地面からの衝撃波。', 'mortar', 'AREA DENIAL', [
    V('gb-fissure', 'FISSURE', 'フィッシャー', '広い地割れ範囲。', { coverage: 1.16, precision: 0.85 }),
    V('gb-quake', 'QUAKE', 'クエイク', '単発の大出力。', { power: 1.17, tempo: 0.85 }),
    V('gb-tremor', 'TREMOR', 'トレマー', '連続振動を重視。', { tempo: 1.12, efficiency: 1.05 }),
  ]),
  cat('echo-caster', 'assault', 15, 'ECHO CASTER', 'エコーキャスター', '時間差で発生する磁力攻撃。', 'arc', 'DELAYED', [
    V('ec-delay', 'DELAY', 'ディレイ', '遅延の大きい一撃。', { power: 1.15, tempo: 0.85 }),
    V('ec-ripple', 'RIPPLE', 'リップル', '連鎖する残響。', { coverage: 1.12, precision: 0.9 }),
    V('ec-ghost', 'GHOST', 'ゴースト', '静かな高効率型。', { efficiency: 1.15, power: 0.9 }),
  ]),
  cat('thrum-cannon', 'assault', 16, 'THRUM CANNON', 'スラムキャノン', '金属構造へ共鳴を伝播させる構造砲。', 'thrum', 'STRUCTURE', [
    V('tc-std', 'STANDARD', 'スタンダード', '標準の共鳴砲。', {}),
    V('tc-resonant', 'RESONANT', 'レゾナント', '伝播距離と威力を重視。', { power: 1.14, range: 1.05 }),
    V('tc-lattice', 'LATTICE', 'ラティス', '連鎖の広がりを重視。', { coverage: 1.15, precision: 0.9 }),
    V('tc-pulse', 'PULSE', 'パルス', '連続共鳴の効率を重視。', { efficiency: 1.15, tempo: 1.05 }),
  ]),
  cat('polarity-tagger', 'assault', 17, 'POLARITY TAGGER', 'ポラリティタガー', '磁極マークで敵を攪乱する連携銃。', 'tagger', 'MARKSMAN', [
    V('pt-std', 'STANDARD', 'スタンダード', '標準の極性銃。', {}),
    V('pt-surge', 'SURGE', 'サージ', 'マークの残存時間を延ばす。', { range: 1.08, power: 0.9 }),
    V('pt-rapid', 'RAPID', 'ラピッド', 'マーク付与速度を重視。', { tempo: 1.15, power: 0.88 }),
    V('pt-lens', 'LENS', 'レンズ', '追撃の確実性を重視。', { precision: 1.15, coverage: 0.9 }),
  ]),
  cat('gravity-mortar', 'assault', 18, 'GRAVITY MORTAR', 'グラビティモルタル', '磁力フィールドを展開する渦砲。', 'vortex', 'AREA DENIAL', [
    V('gm-std', 'STANDARD', 'スタンダード', '標準の渦砲。', {}),
    V('gm-abyss', 'ABYSS', 'アビス', 'フィールドの吸引力を強化。', { power: 1.15, range: 0.9 }),
    V('gm-storm', 'STORM', 'ストーム', '連続展開を重視。', { tempo: 1.12, efficiency: 0.9 }),
    V('gm-siege', 'SIEGE', 'シージ', '衝撃波の破壊力を重視。', { coverage: 1.14, tempo: 0.85 }),
  ]),
  cat('kickback-carbine', 'assault', 19, 'KICKBACK CARBINE', 'キックバックカービン', '設置弾と反発起爆のトラップ銃。', 'kickback', 'SETUP', [
    V('kc-std', 'STANDARD', 'スタンダード', '標準の設置銃。', {}),
    V('kc-trap', 'TRAP', 'トラップ', '設置数と持続を重視。', { coverage: 1.12, efficiency: 1.08 }),
    V('kc-detonator', 'DETONATOR', 'デトネーター', '起爆威力を重視。', { power: 1.16, tempo: 0.9 }),
    V('kc-hunter', 'HUNTER', 'ハンター', '追撃の速さを重視。', { tempo: 1.14, range: 0.9 }),
  ]),

  // ---------------- TACTICAL (7) ----------------
  cat('mag-sling', 'tactical', 1, 'MAG SLING', 'マグスリング', '高速移動を担うスリング装置。', 'tether', 'MOBILITY', [
    V('ms-std', 'STANDARD', 'スタンダード', '標準の磁力移動。', {}),
    V('ms-zip', 'ZIP', 'ジップ', '移動速度を極限まで。', { tempo: 1.15, handling: 1.05 }),
    V('ms-boost', 'BOOST', 'ブースト', '連続移動を支える。', { efficiency: 1.15, range: 0.9 }),
    V('ms-drift', 'DRIFT', 'ドリフト', '曲がりの効く移動。', { handling: 1.15, power: 0.8 }),
  ]),
  cat('tether-line', 'tactical', 2, 'TETHER LINE', 'テザーライン', '磁力ワイヤーによる自在な移動。', 'tether', 'MOBILITY', [
    V('tl-std', 'STANDARD', 'スタンダード', '標準のテザー移動。', {}),
    V('tl-long', 'LONG', 'ロング', 'ワイヤー射程を重視。', { range: 1.18, handling: 0.9 }),
    V('tl-grapple', 'GRAPPLE', 'グラップル', '引き寄せ性能を重視。', { power: 1.12, handling: 1.05 }),
    V('tl-swing', 'SWING', 'スイング', '振り子運動を活かす。', { coverage: 1.1, handling: 1.1 }),
  ]),
  cat('vector-shield', 'tactical', 3, 'VECTOR SHIELD', 'ベクターシールド', '防御フィールドを展開する盾。', 'anchor', 'DEFENSE', [
    V('vs-std', 'STANDARD', 'スタンダード', '標準の防御フィールド。', {}),
    V('vs-bulwark', 'BULWARK', 'ブルワーク', '防御持続を重視。', { efficiency: 1.18, power: 0.8 }),
    V('vs-aegis', 'AEGIS', 'イージス', '展開範囲を重視。', { coverage: 1.15, handling: 0.9 }),
    V('vs-reflect', 'REFLECT', 'リフレクト', '反射性能を重視。', { flux: 1.15, power: 0.85 }),
  ]),
  cat('anchor-network', 'tactical', 4, 'ANCHOR NETWORK', 'アンカーネットワーク', 'アンカー設置・接続の支援網。', 'anchor', 'SUPPORT', [
    V('an-std', 'STANDARD', 'スタンダード', '標準のアンカー網。', {}),
    V('an-spider', 'SPIDER', 'スパイダー', '設置数と範囲を重視。', { coverage: 1.15, efficiency: 0.9 }),
    V('an-pylon', 'PYLON', 'パイロン', '一極集中の強化。', { power: 1.12, coverage: 0.9 }),
    V('an-web', 'WEB', 'ウェブ', '接続効率を重視。', { flux: 1.12, efficiency: 1.08 }),
  ]),
  cat('polarity-field', 'tactical', 5, 'POLARITY FIELD', 'ポラリティフィールド', '周辺磁力環境を変える装置。', 'anchor', 'SUPPORT', [
    V('pf-std', 'STANDARD', 'スタンダード', '標準の磁場変調。', {}),
    V('pf-storm', 'STORM', 'ストーム', '磁場攪乱を重視。', { flux: 1.18, efficiency: 0.85 }),
    V('pf-bastion', 'BASTION', 'バスティオン', '味方保護を重視。', { handling: 1.12, coverage: 1.05 }),
    V('pf-lens', 'LENS', 'レンズ', '一点への集束。', { precision: 1.15, coverage: 0.88 }),
  ]),
  cat('orbital-armor', 'tactical', 6, 'ORBITAL ARMOR', 'オービタルアーマー', '浮遊金属による防御機構。', 'anchor', 'DEFENSE', [
    V('oa-std', 'STANDARD', 'スタンダード', '標準の軌道装甲。', {}),
    V('oa-shell', 'SHELL', 'シェル', '装甲密度を重視。', { coverage: 1.15, power: 0.85 }),
    V('oa-drift', 'DRIFT', 'ドリフト', '回避性能を重視。', { handling: 1.15, efficiency: 0.9 }),
    V('oa-rebuke', 'REBUKE', 'リビューク', '反撃性能を重視。', { power: 1.12, coverage: 0.9 }),
  ]),
  cat('pulse-relay', 'tactical', 7, 'PULSE RELAY', 'パルスリレー', '味方・装置を支援する中継機。', 'anchor', 'SUPPORT', [
    V('prl-std', 'STANDARD', 'スタンダード', '標準の支援中継。', {}),
    V('prl-boost', 'BOOST', 'ブースト', '支援出力を重視。', { power: 1.12, efficiency: 0.9 }),
    V('prl-net', 'NET', 'ネット', '広域中継を重視。', { coverage: 1.15, handling: 0.9 }),
    V('prl-harmonic', 'HARMONIC', 'ハーモニック', '効率的な共鳴。', { efficiency: 1.18, flux: 1.05 }),
  ]),
];

export const categoryById = (id: string): ArmoryCategory | undefined => ARMORY_CATEGORIES.find((c) => c.id === id);
export const categoriesOf = (slot: SlotKind): ArmoryCategory[] => ARMORY_CATEGORIES.filter((c) => c.slot === slot);

// ---- FLUX GEMs -----------------------------------------------------------------

export type GemKind = 'stabilizer' | 'power' | 'velocity' | 'flux' | 'prism' | 'resonance';

export interface GemInfo {
  kind: GemKind;
  label: string;
  jp: string;
  desc: string;
  /** Param tendency when a gem of this kind is socketed into forging. */
  bias: Partial<Record<ParamId, number>>;
  color: number;
}

export const GEMS: Record<GemKind, GemInfo> = {
  stabilizer: { kind: 'stabilizer', label: 'STABILIZER GEM', jp: 'スタビライザージェム', desc: '生成時のブレを抑え、安定した性能傾向を与える。', bias: { precision: 4, handling: 3 }, color: 0x9aa7b4 },
  power: { kind: 'power', label: 'POWER GEM', jp: 'パワージェム', desc: 'POWER と COVERAGE の傾向を強める。', bias: { power: 8, coverage: 4 }, color: 0xff6b2e },
  velocity: { kind: 'velocity', label: 'VELOCITY GEM', jp: 'ベロシティジェム', desc: 'TEMPO と RANGE の傾向を強める。', bias: { tempo: 8, range: 4 }, color: 0x2fe6ff },
  flux: { kind: 'flux', label: 'FLUX GEM', jp: 'フラックスジェム', desc: 'FLUX を強め、磁力干渉特性を変える。', bias: { flux: 9, efficiency: -3 }, color: 0x9b5cff },
  prism: { kind: 'prism', label: 'PRISM GEM', jp: 'プリズムジェム', desc: 'PRECISION と COVERAGE の傾向を強める。', bias: { precision: 6, coverage: 6 }, color: 0xff4d8d },
  resonance: { kind: 'resonance', label: 'RESONANCE GEM', jp: 'レゾナンスジェム', desc: '派生特性の抽選を有利にし、FLUX も底上げ。', bias: { flux: 4, range: 4, precision: 2 }, color: 0x4dffa8 },
};

export const GEM_ORDER: GemKind[] = ['stabilizer', 'power', 'velocity', 'flux', 'prism', 'resonance'];

// ---- Weapon instance ------------------------------------------------------------

export type ForgeMode = 'standard' | 'advanced';

export interface WeaponAppearance {
  seed: number;
  /** 0..5 palette index into APPEARANCE_PALETTES. */
  palette: number;
  /** 0..3 trim style index. */
  trim: number;
  /** Equipped skin id ('' = forge appearance). */
  skin: string;
}

export interface WeaponInstance {
  id: string;
  name: string;
  categoryId: string;
  variantId: string;
  /** Combat chassis (existing WeaponId). */
  base: WeaponId;
  slot: SlotKind;
  rarity: RarityId;
  params: Params;
  appearance: WeaponAppearance;
  /** Materials consumed to create this weapon (for history/salvage). */
  recipe: { kind: MatKind; rarity: RarityId }[];
  forgeMode: ForgeMode;
  /** Tuning adjustments applied after forging. */
  tuning: { param: ParamId; delta: number; at: number }[];
  favorite: boolean;
  locked: boolean;
  createdAt: number;
  source: 'forge' | 'shop' | 'preset' | 'capsule' | 'starter';
  /** Set when bought from the preset armory. */
  presetId?: string;
}

// ---- Forge generation ------------------------------------------------------------

export interface ForgeInput {
  categoryId: string;
  variantId: string;
  mode: ForgeMode;
  /** Material kind → count (must total 6 for standard, 8 for advanced). */
  mats: Partial<Record<MatKind, number>>;
  /** Rarity of each material kind used (keyed `kind:rarity` is flattened here). */
  matRarities: Partial<Record<MatKind, RarityId>>;
  /** Optional gem socketed (advanced forge only). */
  gem?: GemKind | null;
  seed?: number;
}

export interface ForgeResult {
  ok: boolean;
  error?: string;
  /** Human-readable prediction lines (before rolling). */
  prediction: string[];
  weapon?: WeaponInstance;
}

const FORGE_COST: Record<ForgeMode, number> = { standard: 6, advanced: 8 };

export function forgeCost(mode: ForgeMode): number {
  return FORGE_COST[mode];
}

/** Base params derived from the chassis def so categories feel distinct. */
export function baseParamsFor(cat: ArmoryCategory): Params {
  const d = WEAPONS[cat.base];
  const melee = cat.base === 'hammer';
  const p: Params = {
    power: Math.round((d.damage / 40) * 70 + (melee ? 22 : 8)),
    tempo: Math.round((1 / Math.max(0.05, d.fireRate)) * 4.2),
    range: Math.round((d.range / 120) * 90 + (melee ? 4 : 10)),
    precision: Math.round((1 - Math.min(0.5, d.spread * 8)) * 55 + (d.pellets > 1 ? -12 : 8)),
    coverage: Math.round(Math.min(1, d.pellets / 7) * 60 + (melee ? 25 : d.pellets > 1 ? 18 : 6)),
    flux: cat.slot === 'tactical' ? 55 : 40,
    handling: 55,
    efficiency: d.magSize >= 900 || d.heat ? 45 : 60,
  };
  // Slot flavour: assault favours power/coverage, tactical favours handling/efficiency.
  if (cat.slot === 'assault') {
    p.power += 8; p.coverage += 6; p.handling -= 4;
  } else {
    p.handling += 10; p.efficiency += 8; p.power -= 12; p.coverage -= 4;
  }
  for (const k of PARAM_IDS) p[k] = clampParam(p[k]);
  return p;
}

export function validateForgeInput(input: ForgeInput): string | null {
  const cat = categoryById(input.categoryId);
  if (!cat) return 'UNKNOWN_CATEGORY';
  if (!cat.variants.some((v) => v.id === input.variantId)) return 'UNKNOWN_VARIANT';
  const need = FORGE_COST[input.mode];
  let total = 0;
  for (const k of MAT_KINDS) {
    const n = input.mats[k] ?? 0;
    if (n < 0 || !Number.isInteger(n)) return 'BAD_COUNT';
    if (n > 0 && !input.matRarities[k]) return 'MISSING_RARITY';
    total += n;
  }
  if (total !== need) return `NEED_${need}`;
  if (input.mode === 'standard' && input.gem) return 'GEM_ADVANCED_ONLY';
  return null;
}

/** Prediction lines shown before forging (uses input only, no RNG). */
export function forgePrediction(input: ForgeInput): string[] {
  const cat = categoryById(input.categoryId);
  const variant = cat?.variants.find((v) => v.id === input.variantId);
  const lines: string[] = [];
  if (!cat || !variant) return ['—'];
  let power = 0;
  const feeds = new Map<ParamId, number>();
  for (const k of MAT_KINDS) {
    const n = input.mats[k] ?? 0;
    if (!n) continue;
    const r = RARITIES[input.matRarities[k] ?? 'common'];
    power += n * r.power;
    for (const [p, w] of Object.entries(MATERIALS[k].feeds) as [ParamId, number][]) {
      feeds.set(p, (feeds.get(p) ?? 0) + w * n * r.power);
    }
    lines.push(`${MATERIALS[k].label} ×${n} (${r.label})`);
  }
  const top = [...feeds.entries()].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 3);
  const tendency = top.map(([p, v]) => `${PARAM_INFO[p].label}${v >= 0 ? '+' : ''}${v >= 0 ? '' : '−'}傾向`).join(' / ');
  lines.push(`素材品質スコア ${Math.round(power)}`, `傾向: ${tendency || 'フラット'}`);
  if (variant.mods && Object.keys(variant.mods).length) {
    const vm = Object.entries(variant.mods).map(([p, m]) => `${PARAM_INFO[p as ParamId].label}×${m}`).join(' ');
    lines.push(`派生 ${variant.name}: ${vm}`);
  }
  if (input.gem) lines.push(`ジェム: ${GEMS[input.gem].label} — ${GEMS[input.gem].desc}`);
  lines.push('※ 最終性能は素材相性とランダム変動で決まります。');
  return lines;
}

/** Roll a weapon instance. Deterministic when `seed` is provided. */
export function rollWeapon(input: ForgeInput, id: string, createdAt: number, source: WeaponInstance['source'] = 'forge'): WeaponInstance | null {
  const err = validateForgeInput(input);
  if (err) return null;
  const cat = categoryById(input.categoryId)!;
  const variant = cat.variants.find((v) => v.id === input.variantId)!;
  const rng = mulberry32(input.seed ?? (hashSeed(`${id}:${createdAt}:${Math.random()}`) ^ (createdAt & 0xffff)));

  const params = baseParamsFor(cat);
  // Variant mods.
  for (const [p, m] of Object.entries(variant.mods) as [ParamId, number][]) {
    params[p] = clampParam(params[p] * m);
  }
  // Material feed: distribute bonus points weighted by feeds × rarity power.
  let bonusPool = 0;
  const recipe: WeaponInstance['recipe'] = [];
  for (const k of MAT_KINDS) {
    const n = input.mats[k] ?? 0;
    if (!n) continue;
    const rarity = input.matRarities[k] ?? 'common';
    recipe.push({ kind: k, rarity });
    bonusPool += n * RARITIES[rarity].power;
  }
  const catalystCount = input.mats.catalyst ?? 0;
  const variance = 0.75 + catalystCount * 0.35; // catalyst widens the swing both ways
  const feedAcc = new Map<ParamId, number>();
  for (const k of MAT_KINDS) {
    const n = input.mats[k] ?? 0;
    if (!n) continue;
    const rp = RARITIES[input.matRarities[k] ?? 'common'].power;
    for (const [p, w] of Object.entries(MATERIALS[k].feeds) as [ParamId, number][]) {
      feedAcc.set(p, (feedAcc.get(p) ?? 0) + w * n * rp);
    }
  }
  // Normalise feed weights, then apply pool with jitter.
  const feedTotal = [...feedAcc.values()].reduce((s, v) => s + Math.abs(v), 0) || 1;
  for (const p of PARAM_IDS) {
    const w = (feedAcc.get(p) ?? 0) / feedTotal;
    const jitter = (rng() * 2 - 1) * variance * 6;
    params[p] = clampParam(params[p] + bonusPool * 0.55 * w + jitter + (params[p] - 50) * 0.05);
  }
  // Gem bias.
  if (input.gem) {
    for (const [p, b] of Object.entries(GEMS[input.gem].bias) as [ParamId, number][]) {
      params[p] = clampParam(params[p] + b);
    }
  }
  // Enforce slot budget: scale down the highest params if over budget.
  let total = paramTotal(params);
  const budget = PARAM_BUDGET[cat.slot] + (input.mode === 'advanced' ? 30 : 0);
  if (total > budget) {
    const scale = budget / total;
    for (const p of PARAM_IDS) params[p] = clampParam(params[p] * scale);
  }
  // Rarity emerges from material quality: average rarity index.
  const rarIdx = recipe.reduce((s, r) => s + RARITY_ORDER.indexOf(r.rarity), 0) / Math.max(1, recipe.length);
  const gemBoost = input.gem ? 0.4 : 0;
  const rarity: RarityId =
    rarIdx + rng() * 1.2 + gemBoost >= 4.6 ? 'mythic'
    : rarIdx + rng() * 1.2 + gemBoost >= 3.6 ? 'legendary'
    : rarIdx + rng() * 1.2 + gemBoost >= 2.7 ? 'epic'
    : rarIdx + rng() * 1.2 + gemBoost >= 1.8 ? 'rare'
    : rarIdx + rng() * 1.2 + gemBoost >= 0.9 ? 'uncommon'
    : 'common';

  const appearance: WeaponAppearance = {
    seed: Math.floor(rng() * 0xffffffff),
    palette: Math.floor(rng() * APPEARANCE_PALETTES.length),
    trim: Math.floor(rng() * 4),
    skin: '',
  };
  const name = `${cat.name.split(' ')[0]} ${variant.name}`;
  return {
    id, name, categoryId: cat.id, variantId: variant.id, base: cat.base, slot: cat.slot,
    rarity, params, appearance, recipe, forgeMode: input.mode, tuning: [],
    favorite: false, locked: false, createdAt, source,
  };
}

// ---- Appearance palettes ---------------------------------------------------------

export interface AppearancePalette { name: string; body: number; accent: number; glow: number; }

export const APPEARANCE_PALETTES: AppearancePalette[] = [
  { name: 'ION CYAN', body: 0x3a4c5f, accent: 0xb9ccd9, glow: 0x2fe6ff },
  { name: 'EMBER', body: 0x4a3428, accent: 0xe8c9a0, glow: 0xffa42e },
  { name: 'VIOLET STORM', body: 0x3a3350, accent: 0xcbb8ff, glow: 0x9b5cff },
  { name: 'TOXIC LIME', body: 0x2e4038, accent: 0xd6ffd9, glow: 0x4dffa8 },
  { name: 'CRIMSON', body: 0x4a2b33, accent: 0xffc4d0, glow: 0xff4d8d },
  { name: 'FROST', body: 0x37414d, accent: 0xeaf6ff, glow: 0xd8f6ff },
];

// ---- Skins ---------------------------------------------------------------------

export interface SkinInfo {
  id: string;
  name: string;
  jp: string;
  desc: string;
  /** body/accent/glow overrides applied on top of the forge appearance. */
  body: number;
  accent: number;
  glow: number;
  pattern: 'solid' | 'stripe' | 'circuit' | 'carbon';
  price: number; // credits; 0 = capsule-only
}

export const SKINS: SkinInfo[] = [
  { id: 'skin-aurora', name: 'AURORA SHIFT', jp: 'オーロラシフト', desc: '極光のような移ろう発光。', body: 0x1c2734, accent: 0x9bf6ff, glow: 0x2fe6ff, pattern: 'solid', price: 800 },
  { id: 'skin-ember', name: 'EMBER CIRCUIT', jp: 'エンバーサーキット', desc: '溶鉱炉の回路模様。', body: 0x33200f, accent: 0xffd27a, glow: 0xff6b2e, pattern: 'circuit', price: 800 },
  { id: 'skin-void', name: 'VOID CURRENT', jp: 'ヴォイドカレント', desc: '深淵を漂う紫黒の輝き。', body: 0x14101f, accent: 0xcbb8ff, glow: 0x9b5cff, pattern: 'carbon', price: 1200 },
  { id: 'skin-arctic', name: 'ARCTIC RUN', jp: 'アークティックラン', desc: '氷結した白銀の装甲。', body: 0x2a3a44, accent: 0xffffff, glow: 0xd8f6ff, pattern: 'stripe', price: 900 },
  { id: 'skin-toxic', name: 'TOXIC BLOOM', jp: 'トキシックブルーム', desc: '有毒な黄緑の発光植物。', body: 0x1f3324, accent: 0xe4ffc2, glow: 0x9bff5c, pattern: 'circuit', price: 900 },
  { id: 'skin-crimson', name: 'CRIMSON TRACE', jp: 'クリムゾントレース', desc: '血のような赤い回路。', body: 0x33161d, accent: 0xffc4d0, glow: 0xff4d8d, pattern: 'stripe', price: 1000 },
  { id: 'skin-gold', name: 'GILDED CORE', jp: 'ギルデッドコア', desc: '金箔の装飾が施された至宝。', body: 0x3a2f16, accent: 0xffe6b0, glow: 0xffa42e, pattern: 'solid', price: 0 }, // capsule exclusive
  { id: 'skin-abyss', name: 'ABYSSAL REEF', jp: 'アビッサルリーフ', desc: '深海のような青の階調。', body: 0x0f2430, accent: 0x7fffd4, glow: 0x22c1c3, pattern: 'circuit', price: 0 }, // capsule exclusive
];

export const skinById = (id: string): SkinInfo | undefined => SKINS.find((s) => s.id === id);

/** Glow colour shown on the in-game weapon model: skin override, else forge palette. */
export function weaponGlowColor(w: WeaponInstance): number {
  const skin = w.appearance.skin ? skinById(w.appearance.skin) : undefined;
  if (skin) return skin.glow;
  const pal = APPEARANCE_PALETTES[w.appearance.palette % APPEARANCE_PALETTES.length];
  return pal ? pal.glow : 0x2fe6ff;
}

// ---- Shop catalog -----------------------------------------------------------------

export interface ShopItem {
  id: string;
  kind: 'weapon' | 'preset' | 'material' | 'gem' | 'tuning' | 'skin';
  refId: string; // categoryId / presetId / MatKind / GemKind / tuning kind / skin id
  rarity?: RarityId;
  price: number;
  label: string;
  jp: string;
  desc: string;
  stock?: number; // undefined = unlimited
}

export interface PresetWeapon {
  id: string;
  name: string;
  jp: string;
  desc: string;
  categoryId: string;
  variantId: string;
  /** Fixed params override (partial; rest derived from category base). */
  params: Partial<Params>;
  rarity: RarityId;
  price: number;
  palette: number;
}

export const PRESET_WEAPONS: PresetWeapon[] = [
  { id: 'preset-rail-longeye', name: 'LONGEYE RAIL', jp: 'ロンゲアイレール', desc: '極限まで磨かれた遠距離精密武器。', categoryId: 'rail-spear', variantId: 'rs-long', params: { range: 96, precision: 92, power: 74, tempo: 40, handling: 52, efficiency: 55, coverage: 30, flux: 42 }, rarity: 'epic', price: 2400, palette: 5 },
  { id: 'preset-pulse-hose', name: 'HOSE PULSE', jp: 'ホースパルス', desc: '制圧用の超高速連射銃。', categoryId: 'pulse-repeater', variantId: 'pr-hose', params: { tempo: 95, power: 48, range: 58, precision: 55, coverage: 62, flux: 40, handling: 66, efficiency: 44 }, rarity: 'rare', price: 1600, palette: 2 },
  { id: 'preset-hammer-titan', name: 'TITAN HAMMER', jp: 'タイタンハンマー', desc: '一点突破の重量級近接武器。', categoryId: 'mag-hammer', variantId: 'mh-impact', params: { power: 98, coverage: 55, tempo: 38, precision: 50, range: 22, flux: 45, handling: 48, efficiency: 52 }, rarity: 'epic', price: 2200, palette: 1 },
  { id: 'preset-shield-aegis', name: 'AEGIS FIELD', jp: 'イージスフィールド', desc: '持続時間を極限まで伸ばした防御装置。', categoryId: 'vector-shield', variantId: 'vs-bulwark', params: { efficiency: 95, coverage: 70, handling: 60, flux: 62, power: 30, tempo: 35, range: 55, precision: 60 }, rarity: 'rare', price: 1800, palette: 3 },
  { id: 'preset-sling-zip', name: 'ZIP SLING', jp: 'ジップスリング', desc: '最速の移動を誇るスリング。', categoryId: 'mag-sling', variantId: 'ms-zip', params: { tempo: 92, handling: 88, efficiency: 70, range: 60, power: 25, precision: 50, coverage: 40, flux: 55 }, rarity: 'epic', price: 2000, palette: 0 },
  { id: 'preset-prism-storm', name: 'PRISM STORM', jp: 'プリズムストーム', desc: '分裂弾を雨のように降らせる砲。', categoryId: 'prism-splitter', variantId: 'ps-storm', params: { coverage: 90, tempo: 72, power: 55, precision: 48, range: 60, flux: 58, handling: 55, efficiency: 50 }, rarity: 'legendary', price: 3200, palette: 4 },
];

export function shopCatalog(): ShopItem[] {
  const items: ShopItem[] = [];
  // Standard armory: every category as a fixed-price standard-issue weapon.
  for (const c of ARMORY_CATEGORIES) {
    items.push({
      id: `std-${c.id}`, kind: 'weapon', refId: c.id,
      price: c.slot === 'assault' ? 600 + c.index * 40 : 500 + c.index * 40,
      label: c.name, jp: c.jp,
      desc: `${c.desc}（${c.role}）`,
    });
  }
  for (const p of PRESET_WEAPONS) {
    items.push({ id: p.id, kind: 'preset', refId: p.id, rarity: p.rarity, price: p.price, label: p.name, jp: p.jp, desc: p.desc });
  }
  // Material shop: common→rare at fixed prices.
  const matPrice: Record<RarityId, number> = { common: 120, uncommon: 320, rare: 800, epic: 2000, legendary: 5000, mythic: 12000 };
  for (const k of MAT_KINDS) {
    for (const r of ['common', 'uncommon', 'rare'] as RarityId[]) {
      items.push({
        id: `mat-${k}-${r}`, kind: 'material', refId: `${k}:${r}`, rarity: r,
        price: matPrice[r], label: `${MATERIALS[k].label} ${RARITIES[r].label}`, jp: `${MATERIALS[k].jp} ${RARITIES[r].jp}`,
        desc: MATERIALS[k].desc,
      });
    }
  }
  // Gem shop.
  for (const g of GEM_ORDER) {
    items.push({
      id: `gem-${g}`, kind: 'gem', refId: g, rarity: 'rare', price: 900,
      label: GEMS[g].label, jp: GEMS[g].jp, desc: GEMS[g].desc,
    });
  }
  // Tuning shop.
  items.push(
    { id: 'tune-chip', kind: 'tuning', refId: 'chip', price: 400, label: 'TUNING CHIP ×1', jp: 'チューニングチップ', desc: '武器の1パラメータを調整できるチップ。' },
    { id: 'tune-reset', kind: 'tuning', refId: 'reset', price: 600, label: 'PARAM RESET', jp: 'パラメータリセット', desc: '調整履歴を1件分巻き戻し、パラメータを再計算する。' },
  );
  // Cosmetic shop: paid skins only.
  for (const s of SKINS.filter((x) => x.price > 0)) {
    items.push({ id: `skin-${s.id}`, kind: 'skin', refId: s.id, rarity: 'epic', price: s.price, label: s.name, jp: s.jp, desc: s.desc });
  }
  return items;
}

// ---- Salvage -----------------------------------------------------------------------

export interface SalvageYield { kind: MatKind; rarity: RarityId; count: number }

/** Materials recovered from scrapping a weapon. */
export function salvageYield(w: WeaponInstance): SalvageYield[] {
  const rIdx = RARITY_ORDER.indexOf(w.rarity);
  const yields: SalvageYield[] = [];
  // Always return the dominant recipe materials at reduced rarity/count.
  const counts = new Map<string, number>();
  for (const r of w.recipe) {
    const key = `${r.kind}:${RARITY_ORDER[Math.max(0, rIdx - 1)]}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const [key, n] of counts) {
    const [kind, rarity] = key.split(':') as [MatKind, RarityId];
    yields.push({ kind, rarity, count: Math.max(1, Math.round(n * RARITIES[w.rarity].salvage * 0.4)) });
  }
  // Bonus flux material scaled by weapon quality (param total vs budget).
  const quality = paramTotal(w.params) / PARAM_BUDGET[w.slot];
  yields.push({ kind: 'flux', rarity: RARITY_ORDER[Math.min(5, rIdx)] as RarityId, count: Math.max(1, Math.round(quality * 3)) });
  return yields;
}

// ---- Capsule --------------------------------------------------------------------------

export interface CapsuleEvent {
  id: string;
  name: string;
  jp: string;
  desc: string;
  /** ISO-like display period (fixed for this season). */
  period: string;
  /** skinId → weight. */
  pool: { skinId: string; weight: number }[];
  /** Guaranteed skin after this many pulls without a new drop. */
  pity: number;
  /** Duplicates convert to this many credits each. */
  dupCredits: number;
}

export const CAPSULE_EVENT: CapsuleEvent = {
  id: 'capsule-s1',
  name: 'AURORA PROTOCOL',
  jp: 'オーロラプロトコル',
  desc: '期間限定の武器スキンカプセル。見た目のみで性能には影響しません。',
  period: 'SEASON 1 · 通年開催（将来のシーズンでローテーション予定）',
  pool: [
    { skinId: 'skin-gold', weight: 8 },
    { skinId: 'skin-abyss', weight: 10 },
    { skinId: 'skin-aurora', weight: 22 },
    { skinId: 'skin-ember', weight: 22 },
    { skinId: 'skin-void', weight: 16 },
    { skinId: 'skin-arctic', weight: 12 },
    { skinId: 'skin-toxic', weight: 12 },
    { skinId: 'skin-crimson', weight: 14 },
  ],
  pity: 10,
  dupCredits: 300,
};

export function rollCapsule(pool: CapsuleEvent['pool'], rng: () => number): string {
  const total = pool.reduce((s, p) => s + p.weight, 0);
  let r = rng() * total;
  for (const p of pool) {
    r -= p.weight;
    if (r <= 0) return p.skinId;
  }
  return pool[pool.length - 1].skinId;
}

// ---- Tuning ------------------------------------------------------------------------------

export const TUNING_MAX_DELTA = 15;
export function tuningCost(delta: number): number {
  return Math.max(1, Math.ceil(Math.abs(delta) / 5));
}

// ---- Persisted armory state ------------------------------------------------------

export interface MaterialStack { kind: MatKind; rarity: RarityId; count: number }
export interface GemStack { kind: GemKind; count: number }
export interface TuningToken { count: number }

export interface CapsuleState {
  tickets: number;
  /** Pulls since last new skin (pity counter). */
  sinceNew: number;
  ownedSkins: string[];
  history: { skinId: string; at: number; dup: boolean }[];
}

export interface ForgeLogEntry {
  at: number;
  weaponId: string;
  weaponName: string;
  rarity: RarityId;
  mode: ForgeMode;
}

export interface ArmoryState {
  version: 1;
  materials: MaterialStack[];
  gems: GemStack[];
  weapons: WeaponInstance[];
  capsule: CapsuleState;
  forgeLog: ForgeLogEntry[];
  /** ids of equipped instances per slot ('' = using base loadout weapon). */
  equipped: { assault: string; tactical: string };
  /** Consumable tuning chips (1 chip = 1 param adjustment of up to ±15). */
  tuningChips: number;
  /** Character customization extras (colors stored on profile; these are options). */
  character: {
    helmet: number;
    visor: number;
    suitAccent: number;
    backUnit: number;
  };
}

export function defaultArmoryState(): ArmoryState {
  return {
    version: 1,
    materials: [
      { kind: 'core', rarity: 'common', count: 12 },
      { kind: 'frame', rarity: 'common', count: 12 },
      { kind: 'driver', rarity: 'common', count: 10 },
    ],
    gems: [],
    weapons: [],
    capsule: { tickets: 3, sinceNew: 0, ownedSkins: [], history: [] },
    forgeLog: [],
    equipped: { assault: '', tactical: '' },
    tuningChips: 2,
    character: { helmet: 0, visor: 0, suitAccent: 0, backUnit: 0 },
  };
}

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const clampInt = (v: unknown, min: number, max: number, fb: number): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fb;
};

export function sanitizeArmoryState(raw: unknown): ArmoryState {
  const base = defaultArmoryState();
  if (!isRec(raw)) return base;
  const out: ArmoryState = {
    ...base,
    materials: [], gems: [], weapons: [], forgeLog: [],
    capsule: { tickets: 0, sinceNew: 0, ownedSkins: [], history: [] },
    equipped: { assault: '', tactical: '' },
    tuningChips: clampInt(raw.tuningChips, 0, 99999, 0),
    character: { helmet: 0, visor: 0, suitAccent: 0, backUnit: 0 },
  };
  // materials
  if (Array.isArray(raw.materials)) {
    for (const m of raw.materials) {
      if (!isRec(m)) continue;
      const kind = m.kind as MatKind;
      const rarity = m.rarity as RarityId;
      const count = clampInt(m.count, 0, 99999, 0);
      if (!MAT_KINDS.includes(kind) || !RARITY_ORDER.includes(rarity) || count <= 0) continue;
      const ex = out.materials.find((x) => x.kind === kind && x.rarity === rarity);
      if (ex) ex.count += count;
      else out.materials.push({ kind, rarity, count });
    }
  }
  if (Array.isArray(raw.gems)) {
    for (const g of raw.gems) {
      if (!isRec(g)) continue;
      const kind = g.kind as GemKind;
      const count = clampInt(g.count, 0, 99999, 0);
      if (!GEM_ORDER.includes(kind) || count <= 0) continue;
      const ex = out.gems.find((x) => x.kind === kind);
      if (ex) ex.count += count;
      else out.gems.push({ kind, count });
    }
  }
  // weapons
  if (Array.isArray(raw.weapons)) {
    for (const w of raw.weapons) {
      const inst = sanitizeWeaponInstance(w);
      if (inst) out.weapons.push(inst);
    }
  }
  // capsule
  const c = raw.capsule;
  if (isRec(c)) {
    out.capsule.tickets = clampInt(c.tickets, 0, 99999, base.capsule.tickets);
    out.capsule.sinceNew = clampInt(c.sinceNew, 0, 999, 0);
    if (Array.isArray(c.ownedSkins)) {
      for (const s of c.ownedSkins) if (typeof s === 'string' && (skinById(s) || arsenalSkinById(s))) out.capsule.ownedSkins.push(s);
    }
    if (Array.isArray(c.history)) {
      for (const h of c.history.slice(-50)) {
        if (isRec(h) && typeof h.skinId === 'string' && (skinById(h.skinId) || arsenalSkinById(h.skinId))) {
          out.capsule.history.push({ skinId: h.skinId, at: clampInt(h.at, 0, 1e15, Date.now()), dup: h.dup === true });
        }
      }
    }
  }
  if (Array.isArray(raw.forgeLog)) {
    for (const f of raw.forgeLog.slice(-50)) {
      if (isRec(f) && typeof f.weaponId === 'string' && typeof f.weaponName === 'string') {
        out.forgeLog.push({
          at: clampInt(f.at, 0, 1e15, Date.now()),
          weaponId: f.weaponId.slice(0, 60), weaponName: f.weaponName.slice(0, 60),
          rarity: RARITY_ORDER.includes(f.rarity as RarityId) ? (f.rarity as RarityId) : 'common',
          mode: f.mode === 'advanced' ? 'advanced' : 'standard',
        });
      }
    }
  }
  const eq = raw.equipped;
  if (isRec(eq)) {
    out.equipped.assault = typeof eq.assault === 'string' ? eq.assault.slice(0, 60) : '';
    out.equipped.tactical = typeof eq.tactical === 'string' ? eq.tactical.slice(0, 60) : '';
  }
  const ch = raw.character;
  if (isRec(ch)) {
    out.character.helmet = clampInt(ch.helmet, 0, 5, 0);
    out.character.visor = clampInt(ch.visor, 0, 5, 0);
    out.character.suitAccent = clampInt(ch.suitAccent, 0, 5, 0);
    out.character.backUnit = clampInt(ch.backUnit, 0, 3, 0);
  }
  return out;
}

function sanitizeWeaponInstance(raw: unknown): WeaponInstance | null {
  if (!isRec(raw)) return null;
  const id = typeof raw.id === 'string' ? raw.id.slice(0, 60) : '';
  const categoryId = typeof raw.categoryId === 'string' ? raw.categoryId : '';
  const cat = categoryById(categoryId);
  if (!id || !cat) return null;
  const params = {} as Params;
  const rp = isRec(raw.params) ? raw.params : {};
  for (const p of PARAM_IDS) params[p] = clampInt(rp[p], 5, 100, 50);
  const appearance: WeaponAppearance = {
    seed: clampInt(isRec(raw.appearance) ? raw.appearance.seed : 0, 0, 0xffffffff, 0),
    palette: clampInt(isRec(raw.appearance) ? raw.appearance.palette : 0, 0, APPEARANCE_PALETTES.length - 1, 0),
    trim: clampInt(isRec(raw.appearance) ? raw.appearance.trim : 0, 0, 3, 0),
    skin: isRec(raw.appearance) && typeof raw.appearance.skin === 'string' ? raw.appearance.skin.slice(0, 40) : '',
  };
  const recipe: WeaponInstance['recipe'] = [];
  if (Array.isArray(raw.recipe)) {
    for (const r of raw.recipe.slice(0, 12)) {
      if (isRec(r) && MAT_KINDS.includes(r.kind as MatKind) && RARITY_ORDER.includes(r.rarity as RarityId)) {
        recipe.push({ kind: r.kind as MatKind, rarity: r.rarity as RarityId });
      }
    }
  }
  const tuning: WeaponInstance['tuning'] = [];
  if (Array.isArray(raw.tuning)) {
    for (const t of raw.tuning.slice(-30)) {
      if (isRec(t) && PARAM_IDS.includes(t.param as ParamId)) {
        tuning.push({ param: t.param as ParamId, delta: clampInt(t.delta, -99, 99, 0), at: clampInt(t.at, 0, 1e15, 0) });
      }
    }
  }
  const variantId = typeof raw.variantId === 'string' && cat.variants.some((v) => v.id === raw.variantId) ? raw.variantId : cat.variants[0].id;
  const variant = cat.variants.find((v) => v.id === variantId)!;
  return {
    id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40) : `${cat.name} ${variant.name}`,
    categoryId: cat.id,
    variantId,
    base: cat.base,
    slot: cat.slot,
    rarity: RARITY_ORDER.includes(raw.rarity as RarityId) ? (raw.rarity as RarityId) : 'common',
    params,
    appearance,
    recipe,
    forgeMode: raw.forgeMode === 'advanced' ? 'advanced' : 'standard',
    tuning,
    favorite: raw.favorite === true,
    locked: raw.locked === true,
    createdAt: clampInt(raw.createdAt, 0, 1e15, Date.now()),
    source: raw.source === 'shop' || raw.source === 'preset' || raw.source === 'capsule' || raw.source === 'starter' ? raw.source : 'forge',
    presetId: typeof raw.presetId === 'string' ? raw.presetId.slice(0, 60) : undefined,
  };
}

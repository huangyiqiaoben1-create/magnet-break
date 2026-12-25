// ---------------------------------------------------------------------------
// MAGNET BREAK — BATTLE EVOLUTION arsenal
//
// 16 weapon classes (8 ranged + 8 melee), 4 individual weapons each = 64.
// Every operator owns all 64 STANDARD weapons from the start; there is no
// crafting, rarity or gem system for weapons. Each item resolves onto an
// existing chassis WeaponId for combat behaviour, plus stat multipliers and
// procedural model parameters (silhouette, not just colour).
// ---------------------------------------------------------------------------

import type { WeaponId } from './types';
import { WEAPONS, type WeaponDef } from './gameData';
import { migrateMainId, type EquipId, type MainWeaponId } from './weapons';

// ---- classes ---------------------------------------------------------------

export type ArsenalClassId =
  // ranged
  | 'assault' | 'smg' | 'scatter' | 'marksman'
  | 'launcher' | 'flak' | 'siege' | 'resonant'
  // melee
  | 'blade' | 'maul' | 'spear' | 'gauntlet'
  | 'scythe' | 'axe' | 'tonfa' | 'warhammer';

export interface ArsenalClass {
  id: ArsenalClassId;
  name: string;
  jp: string;
  role: 'RANGED' | 'MELEE';
  desc: string;
  /** Chassis WeaponId whose combat behaviour this class runs on. */
  chassis: WeaponId;
  /** Accent used for UI chips / class icon colour. */
  color: number;
}

export const ARSENAL_CLASSES: Record<ArsenalClassId, ArsenalClass> = {
  assault:   { id: 'assault',   name: 'ASSAULT',   jp: 'アサルト',   role: 'RANGED', desc: '万能の連射ライフル。中距離の主力。', chassis: 'coil',    color: 0x2fe6ff },
  smg:       { id: 'smg',       name: 'SMG',       jp: 'サブマシンガン', role: 'RANGED', desc: '近接制圧の高速連射。', chassis: 'pulse',   color: 0xffe14d },
  scatter:   { id: 'scatter',   name: 'SCATTER',   jp: 'スキャッター', role: 'RANGED', desc: '扇状の散弾で近距離を薙ぐ。', chassis: 'prism',   color: 0xff7ae6 },
  marksman:  { id: 'marksman',  name: 'MARKSMAN',  jp: 'マークスマン', role: 'RANGED', desc: '高精度の長距離狙撃。', chassis: 'rail',    color: 0x9b5cff },
  launcher:  { id: 'launcher',  name: 'LAUNCHER',  jp: 'ランチャー',  role: 'RANGED', desc: '放物線の間接攻撃と範囲制圧。', chassis: 'mortar',  color: 0xffa42e },
  flak:      { id: 'flak',      name: 'FLAK',      jp: '対空砲',     role: 'RANGED', desc: '空中炸裂で空挺・ジャンプを封じる。', chassis: 'flak',    color: 0x9bff5c },
  siege:     { id: 'siege',     name: 'SIEGE',     jp: 'シージ',     role: 'RANGED', desc: '環境金属片を兵器化する近接火力。', chassis: 'scrap',   color: 0x4dffa8 },
  resonant:  { id: 'resonant',  name: 'RESONANT',  jp: 'レゾナント', role: 'RANGED', desc: '金属構造に共鳴を伝える特殊砲。', chassis: 'thrum',   color: 0xffc94d },
  blade:     { id: 'blade',     name: 'BLADE',     jp: 'ブレード',   role: 'MELEE',  desc: '高速の斬撃で間合いを刻む。', chassis: 'hammer',  color: 0xff6b8a },
  maul:      { id: 'maul',      name: 'MAUL',      jp: 'モール',     role: 'MELEE',  desc: '重い一撃で押し流す破壊槌。', chassis: 'hammer',  color: 0xff9a4d },
  spear:     { id: 'spear',     name: 'SPEAR',     jp: 'スピア',     role: 'MELEE',  desc: '長い間合いで先制する刺突。', chassis: 'hammer',  color: 0x7fffd4 },
  gauntlet:  { id: 'gauntlet',  name: 'GAUNTLET',  jp: 'ガントレット', role: 'MELEE', desc: '連打で削り続ける格闘術。', chassis: 'hammer',  color: 0xbfe8ff },
  scythe:    { id: 'scythe',    name: 'SCYTHE',    jp: 'サイズ',     role: 'MELEE',  desc: '広い薙ぎ払いで複数を巻き込む。', chassis: 'hammer',  color: 0xb46bff },
  axe:       { id: 'axe',       name: 'AXE',       jp: 'アックス',   role: 'MELEE',  desc: '振り下ろしの重撃で怯ませる。', chassis: 'hammer',  color: 0xff5c5c },
  tonfa:     { id: 'tonfa',     name: 'TONFA',     jp: 'トンファー', role: 'MELEE',  desc: '機動性と破壊力のバランス型。', chassis: 'hammer',  color: 0xd8f6ff },
  warhammer: { id: 'warhammer', name: 'WARHAMMER', jp: 'ウォーハンマー', role: 'MELEE', desc: '溜めた一撃は戦場を割る。', chassis: 'hammer',  color: 0xffd27a },
};

export const ARSENAL_CLASS_ORDER: ArsenalClassId[] = [
  'assault', 'smg', 'scatter', 'marksman', 'launcher', 'flak', 'siege', 'resonant',
  'blade', 'maul', 'spear', 'gauntlet', 'scythe', 'axe', 'tonfa', 'warhammer',
];

// ---- WEAPON OVERHAUL 2.0: class → MAIN equipment id -------------------------
// The 16 arsenal classes resolve onto the 16 MAIN weapons. Per-item overrides
// below cover the two MAIN weapons no class maps to by default (carbine, disc).
export const ARSENAL_CLASS_MAIN: Record<ArsenalClassId, MainWeaponId> = {
  assault: 'vector', smg: 'smg', scatter: 'scatter', marksman: 'railgun',
  launcher: 'lobber', flak: 'flak', siege: 'reclaimer', resonant: 'resonance',
  blade: 'blade', maul: 'hammer', spear: 'spear', gauntlet: 'gauntlets',
  scythe: 'scythe', axe: 'axe', tonfa: 'gauntlets', warhammer: 'hammer',
};

/** Individual arsenal items that override their class's default MAIN weapon. */
export const ARSENAL_ITEM_EQUIP: Record<string, EquipId> = {
  assault_oracle: 'carbine', // precision long-barrel variant → BURST CARBINE
  scatter_quill: 'disc',     // few heavy slugs → ARC DISC
};

/** Resolve an arsenal item to the MAIN/SUB equipment id it equips. */
export const arsenalEquipId = (item: ArsenalItem): EquipId =>
  ARSENAL_ITEM_EQUIP[item.id] ?? ARSENAL_CLASS_MAIN[item.cls] ?? migrateMainId(item.chassis);

// ---- items ------------------------------------------------------------------

/** Stat multipliers applied on top of the chassis WeaponDef. */
export interface ArsenalStats {
  damage?: number;
  fireRate?: number;   // multiplier on seconds-between-shots (<1 faster)
  magSize?: number;    // additive
  reloadTime?: number;
  range?: number;
  projectileSpeed?: number;
  spread?: number;
  pellets?: number;    // additive
  automatic?: boolean;
}

/** Procedural model parameters — silhouette, not just colour. */
export interface ArsenalModel {
  /** barrel length 0..1 */
  barrel: number;
  /** fin count */
  fins: number;
  /** side panel count */
  panels: number;
  /** core/glow size 0..1 */
  core: number;
  /** silhouette flavour: 0=gunsmith, 1=heavy, 2=slim, 3=orbital */
  shape: 0 | 1 | 2 | 3;
  /** MELEE classes only: weapon silhouette id (0=blade 1=maul 2=spear 3=gauntlet
   *  4=scythe 5=axe 6=tonfa 7=warhammer). All melee share the 'hammer' chassis,
   *  so this drives a distinct mesh per class. */
  sil?: number;
  /** WEAPON FORGE: owning class + per-class variant index (0-3). Drives the
   *  unique procedural model for each of the 64 arsenal items. */
  cls?: ArsenalClassId;
  variant?: number;
}

/** One of three class skins — changes model shape parameters, not only colour. */
export interface ArsenalSkin {
  id: string;
  name: string;
  jp: string;
  model: Partial<ArsenalModel>;
  color: number;
  accent: number;
}

export interface ArsenalItem {
  id: string;
  name: string;
  jp: string;
  cls: ArsenalClassId;
  chassis: WeaponId;
  stats: ArsenalStats;
  model: ArsenalModel;
  color: number;
  accent: number;
  desc: string;
}

const MELEE_SIL: Partial<Record<ArsenalClassId, number>> = {
  blade: 0, maul: 1, spear: 2, gauntlet: 3, scythe: 4, axe: 5, tonfa: 6, warhammer: 7,
};

const _variantCount = new Map<ArsenalClassId, number>();
const W = (id: ArsenalClassId, suffix: string, name: string, jp: string, stats: ArsenalStats, model: ArsenalModel, color: number, accent: number, desc: string): ArsenalItem => {
  const cls = ARSENAL_CLASSES[id];
  const variant = _variantCount.get(id) ?? 0;
  _variantCount.set(id, variant + 1);
  const m = cls.role === 'MELEE' ? { ...model, sil: MELEE_SIL[id] } : model;
  m.cls = id;
  m.variant = variant;
  return { id: `${id}_${suffix}`, name, jp, cls: id, chassis: cls.chassis, stats, model: m, color, accent, desc };
};

const SKIN = (id: string, name: string, jp: string, model: Partial<ArsenalModel>, color: number, accent: number): ArsenalSkin => ({ id, name, jp, model, color, accent });

// ---- 64 individual weapons ---------------------------------------------------

export const ARSENAL: ArsenalItem[] = [
  // ASSAULT (coil)
  W('assault', 'vandal', 'AR-7 VANDAL', 'アールセブン ヴァンダル', { damage: 1.15, fireRate: 0.9, spread: 1.2 }, { barrel: 0.6, fins: 2, panels: 3, core: 0.5, shape: 0 }, 0x2fe6ff, 0x9bf6ff, '命中精度と火力のバランスが取れた標準ライフル。'),
  W('assault', 'phantom', 'AR-9 PHANTOM', 'アールナイン ファントム', { damage: 0.9, fireRate: 0.75, magSize: 12, spread: 0.8 }, { barrel: 0.75, fins: 0, panels: 2, core: 0.4, shape: 2 }, 0x54e0ff, 0xd8f6ff, '軽量ボディの高速連射モデル。'),
  W('assault', 'juggernaut', 'AR-12 JUGGERNAUT', 'アールトゥエルヴ ジャガーノート', { damage: 1.4, fireRate: 1.15, range: 1.1 }, { barrel: 0.5, fins: 4, panels: 4, core: 0.7, shape: 1 }, 0xffa42e, 0xffd27a, '重銃身で一発の重さを上げたアサルト。'),
  W('assault', 'oracle', 'AR-0 ORACLE', 'アールゼロ オラクル', { damage: 1.05, range: 1.35, spread: 0.6, projectileSpeed: 1.2 }, { barrel: 0.9, fins: 1, panels: 1, core: 0.6, shape: 3 }, 0xb46bff, 0xe0ccff, '精密バレルで遠距離も狙える改良型。'),

  // SMG (pulse)
  W('smg', 'hornet', 'SMG-3 HORNET', 'エスエムジースリー ホーネット', { fireRate: 0.85, damage: 0.85 }, { barrel: 0.35, fins: 1, panels: 2, core: 0.35, shape: 2 }, 0xffe14d, 0xff9f2e, '軽快な連射で接近戦を制する。'),
  W('smg', 'mosquito', 'SMG-5 MOSQUITO', 'エスエムジーファイブ モスキート', { fireRate: 0.7, damage: 0.7, spread: 1.25 }, { barrel: 0.3, fins: 0, panels: 1, core: 0.3, shape: 2 }, 0x4dffa8, 0xb6ffdd, '超高速だが集弾は荒い。'),
  W('smg', 'wasp', 'SMG-8 WASP', 'エスエムジーエイト ワスプ', { damage: 1.25, fireRate: 1.1 }, { barrel: 0.5, fins: 2, panels: 3, core: 0.55, shape: 1 }, 0xff6b8a, 0xffd0d0, '一発の破壊力を上げた中量級。' ),
  W('smg', 'siren', 'SMG-X SIREN', 'エスエムジーエックス サイレン', { range: 1.3, projectileSpeed: 1.15 }, { barrel: 0.8, fins: 1, panels: 2, core: 0.5, shape: 3 }, 0x6fd8ff, 0xffa42e, '射程を伸ばしたSMG。'),

  // SCATTER (prism)
  W('scatter', 'mauler', 'SC-4 MAULER', 'エスシーフォー モーラー', { damage: 1.2, pellets: 2 }, { barrel: 0.55, fins: 3, panels: 2, core: 0.6, shape: 1 }, 0xff7ae6, 0xffd1f7, '8粒の重い散弾。'),
  W('scatter', 'broadside', 'SC-9 BROADSIDE', 'エスシーナイン ブロードサイド', { pellets: 4, spread: 1.3, damage: 0.85 }, { barrel: 0.4, fins: 4, panels: 3, core: 0.65, shape: 1 }, 0x9bff5c, 0xe4ffc2, '12粒の広角散弾で面制圧。'),
  W('scatter', 'quill', 'SC-2 QUILL', 'エスシーツー クイル', { pellets: -1, damage: 1.5, spread: 0.7 }, { barrel: 0.7, fins: 0, panels: 1, core: 0.5, shape: 3 }, 0x54e0ff, 0xd8f6ff, '少数精鋭の強力散弾。'),
  W('scatter', 'ripper', 'SC-7 RIPPER', 'エスシーセブン リッパー', { fireRate: 0.8, damage: 1.1 }, { barrel: 0.6, fins: 2, panels: 2, core: 0.55, shape: 0 }, 0xffa42e, 0xffe6b0, '連続して放てる散弾銃。'),

  // MARKSMAN (rail)
  W('marksman', 'longshot', 'DM-1 LONGSHOT', 'ディーエムワン ロングショット', { damage: 1.2 }, { barrel: 1.0, fins: 0, panels: 1, core: 0.6, shape: 3 }, 0x9b5cff, 0xd9c2ff, '極限まで伸ばした精密バレル。'),
  W('marksman', 'deadeye', 'DM-4 DEADEYE', 'ディーエムフォー デッドアイ', { range: 1.2, projectileSpeed: 1.15 }, { barrel: 0.85, fins: 2, panels: 2, core: 0.55, shape: 3 }, 0x6fd8ff, 0xbfe8ff, '照準精度を高めた狙撃銃。'),
  W('marksman', 'torrents', 'DM-2 TORMENT', 'ディーエムツー トーメント', { fireRate: 0.8, damage: 0.8 }, { barrel: 0.7, fins: 1, panels: 2, core: 0.5, shape: 0 }, 0xff4d8d, 0xffb3d0, '連射可能な準精密ライフル。'),
  W('marksman', 'lance', 'DM-8 LANCE', 'ディーエムエイト ランス', { damage: 1.5, fireRate: 1.3, magSize: -1 }, { barrel: 0.95, fins: 3, panels: 1, core: 0.75, shape: 1 }, 0xffe14d, 0xfff0c0, '一発の威力を極限まで上げたランス。'),

  // LAUNCHER (mortar)
  W('launcher', 'lobber', 'LN-3 LOBBER', 'エルエヌスリー ロバー', { range: 1.15, projectileSpeed: 0.9 }, { barrel: 0.8, fins: 4, panels: 2, core: 0.6, shape: 1 }, 0xffa42e, 0xffe6b0, '高く放る曲射砲。'),
  W('launcher', 'howitzer', 'LN-6 HOWITZER', 'エルエヌシックス ハウザー', { damage: 1.3, fireRate: 1.2 }, { barrel: 0.9, fins: 3, panels: 3, core: 0.7, shape: 1 }, 0xff6b2e, 0xffd27a, '重量級の砲撃。'),
  W('launcher', 'sling', 'LN-1 SLING', 'エルエヌワン スリング', { fireRate: 0.75, damage: 0.75, magSize: 2 }, { barrel: 0.5, fins: 1, panels: 1, core: 0.45, shape: 2 }, 0x4dffa8, 0xb6ffdd, '軽量で連射できる迫撃砲。'),
  W('launcher', 'barrage', 'LN-9 BARRAGE', 'エルエヌナイン バラージ', { pellets: 1, range: 0.85, spread: 1.5 }, { barrel: 0.65, fins: 5, panels: 4, core: 0.65, shape: 1 }, 0xff4d8d, 0xffb3d0, '複数弾をばらまく曲射砲。'),

  // FLAK (flak)
  W('flak', 'burster', 'FL-2 BURSTER', 'エフエルツー バースター', { damage: 1.2 }, { barrel: 0.6, fins: 2, panels: 2, core: 0.6, shape: 1 }, 0x9bff5c, 0xe4ffc2, '対空特化の炸裂砲。'),
  W('flak', 'shrapnel', 'FL-5 SHRAPNEL', 'エフエルファイブ シュラプネル', { pellets: 2, spread: 1.2 }, { barrel: 0.55, fins: 3, panels: 3, core: 0.6, shape: 1 }, 0xffe14d, 0xfff0c0, '破片を多く撒く拡散砲。'),
  W('flak', 'skyhook', 'FL-7 SKYHOOK', 'エフエルセブン スカイフック', { range: 1.25, projectileSpeed: 1.1 }, { barrel: 0.85, fins: 1, panels: 1, core: 0.5, shape: 3 }, 0x6fd8ff, 0xbfe8ff, '射程の長い対空砲。'),
  W('flak', 'canopy', 'FL-9 CANOPY', 'エフエルナイン キャノピー', { fireRate: 0.8, damage: 1.15 }, { barrel: 0.7, fins: 2, panels: 2, core: 0.65, shape: 0 }, 0xb46bff, 0xe0ccff, '連続して撃てる対空砲。'),

  // SIEGE (scrap)
  W('siege', 'scavenger', 'SG-4 SCAVENGER', 'エスジーフォー スカベンジャー', { damage: 1.1 }, { barrel: 0.5, fins: 2, panels: 3, core: 0.55, shape: 1 }, 0x4dffa8, 0xb6ffdd, '金属片を集めて撃つ近接火力。'),
  W('siege', 'magnetar', 'SG-9 MAGNETAR', 'エスジーナイン マグネター', { pellets: 3, spread: 1.1 }, { barrel: 0.45, fins: 4, panels: 2, core: 0.7, shape: 1 }, 0x9b5cff, 0xd9c2ff, 'より多くの金属片を一度に撃つ。'),
  W('siege', 'salvager', 'SG-1 SALVAGER', 'エスジーワン サルベージャー', { fireRate: 0.8, damage: 1.2 }, { barrel: 0.6, fins: 1, panels: 2, core: 0.5, shape: 0 }, 0xffa42e, 0xffe6b0, '再装填の速い回収型。'),
  W('siege', 'bastion', 'SG-6 BASTION', 'エスジーシックス バスティオン', { damage: 1.35, range: 1.15 }, { barrel: 0.7, fins: 3, panels: 4, core: 0.75, shape: 1 }, 0xff6b8a, 0xffd0d0, '重い金属片を撃ち出す砲。'),

  // RESONANT (thrum)
  W('resonant', 'echo', 'RS-3 ECHO', 'アールエススリー エコー', { range: 1.15, damage: 1.1 }, { barrel: 0.75, fins: 2, panels: 1, core: 0.6, shape: 3 }, 0xffc94d, 0xfff0c0, '金属構造に共鳴を伝える砲。'),
  W('resonant', 'hum', 'RS-5 HUM', 'アールエスファイブ ハム', { fireRate: 0.85, damage: 0.9 }, { barrel: 0.6, fins: 1, panels: 2, core: 0.5, shape: 2 }, 0x54e0ff, 0xd8f6ff, '連続して共鳴を打ち込む砲。'),
  W('resonant', 'drone', 'RS-8 DRONE', 'アールエスエイト ドローン', { range: 0.85, damage: 1.3 }, { barrel: 0.5, fins: 3, panels: 3, core: 0.65, shape: 1 }, 0xb46bff, 0xe0ccff, '近距離で強い共鳴砲。'),
  W('resonant', 'lullaby', 'RS-0 LULLABY', 'アールエスゼロ ララバイ', { damage: 1.5, fireRate: 1.3, magSize: -1 }, { barrel: 0.9, fins: 0, panels: 1, core: 0.8, shape: 3 }, 0xff4d8d, 0xffb3d0, '一発の共鳴が戦場を揺らす。'),

  // BLADE (hammer chassis, fast)
  W('blade', 'rapier', 'BD-1 RAPIER', 'ビーディーワン レイピア', { damage: 0.7, fireRate: 0.6, range: 0.8 }, { barrel: 1.0, fins: 0, panels: 0, core: 0.4, shape: 2 }, 0xff6b8a, 0xffd0d0, '素早い刺突と斬撃。'),
  W('blade', 'edge', 'BD-4 EDGE', 'ビーディーフォー エッジ', { damage: 1.0, range: 0.9 }, { barrel: 0.85, fins: 1, panels: 1, core: 0.5, shape: 0 }, 0xd8f6ff, 0xffffff, 'バランスの取れた刀。'),
  W('blade', 'slash', 'BD-7 SLASH', 'ビーディーセブン スラッシュ', { damage: 0.85, fireRate: 0.75, range: 1.1 }, { barrel: 0.7, fins: 2, panels: 2, core: 0.55, shape: 3 }, 0xff7ae6, 0xffd1f7, '広い薙ぎ払いが得意。'),
  W('blade', 'stiletto', 'BD-9 STILETTO', 'ビーディーナイン スティレット', { damage: 1.2, fireRate: 0.9, range: 0.7 }, { barrel: 0.95, fins: 0, panels: 0, core: 0.45, shape: 2 }, 0x9bff5c, 0xe4ffc2, '一撃の切れ味を極めた短刀。'),

  // MAUL (hammer chassis, heavy)
  W('maul', 'sledge', 'ML-2 SLEDGE', 'エムエルツー スレッジ', { damage: 1.4, fireRate: 1.3, range: 0.9 }, { barrel: 0.6, fins: 0, panels: 2, core: 0.75, shape: 1 }, 0xff9a4d, 0xffd27a, '振り下ろす破壊槌。'),
  W('maul', 'boulder', 'ML-5 BOULDER', 'エムエルファイブ ボルダー', { damage: 1.7, fireRate: 1.5, range: 0.8 }, { barrel: 0.4, fins: 0, panels: 1, core: 0.9, shape: 1 }, 0x8fa6b8, 0xd8f6ff, '最重量級の一撃。'),
  W('maul', 'piston', 'ML-8 PISTON', 'エムエルエイト ピストン', { damage: 1.2, range: 1.0 }, { barrel: 0.7, fins: 3, panels: 2, core: 0.65, shape: 0 }, 0x54e0ff, 0xbfe8ff, '機械的な打撃を繰り出す槌。'),
  W('maul', 'titan', 'ML-6 TITAN', 'エムエルシックス タイタン', { damage: 1.5, fireRate: 1.2, range: 1.1 }, { barrel: 0.8, fins: 4, panels: 3, core: 0.8, shape: 1 }, 0xff4d8d, 0xffb3d0, '大型の戦鎚。'),

  // SPEAR (hammer chassis, reach)
  W('spear', 'lance', 'SP-3 LANCE', 'エスピースリー ランス', { damage: 1.0, range: 1.3 }, { barrel: 1.0, fins: 0, panels: 1, core: 0.5, shape: 2 }, 0x7fffd4, 0xbfe8ff, '長い間合いの刺突。'),
  W('spear', 'pike', 'SP-6 PIKE', 'エスピーシックス パイク', { damage: 0.9, range: 1.5, fireRate: 0.85 }, { barrel: 0.9, fins: 1, panels: 2, core: 0.55, shape: 2 }, 0x4dffa8, 0xb6ffdd, '最長のリーチを持つ槍。'),
  W('spear', 'trident', 'SP-9 TRIDENT', 'エスピーナイン トライデント', { damage: 1.1, range: 1.2 }, { barrel: 0.8, fins: 3, panels: 1, core: 0.6, shape: 3 }, 0x6fd8ff, 0xd8f6ff, '三又の穂先を持つ槍。'),
  W('spear', 'javelin', 'SP-1 JAVELIN', 'エスピーワン ジャベリン', { damage: 1.2, range: 1.1, fireRate: 0.9 }, { barrel: 0.95, fins: 0, panels: 0, core: 0.55, shape: 2 }, 0xffe14d, 0xfff0c0, '投げるように抜く槍。'),

  // GAUNTLET (hammer chassis, rapid)
  W('gauntlet', 'fist', 'GA-2 FIST', 'ジーエーワン フィスト', { damage: 0.6, fireRate: 0.5, range: 0.6 }, { barrel: 0.3, fins: 0, panels: 1, core: 0.4, shape: 2 }, 0xbfe8ff, 0xffffff, '連打する拳。'),
  W('gauntlet', 'knuckle', 'GA-5 KNUCKLE', 'ジーエーファイブ ナックル', { damage: 0.8, fireRate: 0.65, range: 0.7 }, { barrel: 0.4, fins: 1, panels: 1, core: 0.5, shape: 0 }, 0xffa42e, 0xffe6b0, '重いナックル。'),
  W('gauntlet', 'combo', 'GA-8 COMBO', 'ジーエーエイト コンボ', { damage: 0.75, fireRate: 0.55, range: 0.8 }, { barrel: 0.5, fins: 2, panels: 2, core: 0.55, shape: 3 }, 0xff7ae6, 0xffd1f7, '連続技を叩き込む。'),
  W('gauntlet', 'breaker', 'GA-9 BREAKER', 'ジーエーナイン ブレイカー', { damage: 1.0, fireRate: 0.7, range: 0.7 }, { barrel: 0.6, fins: 0, panels: 2, core: 0.6, shape: 1 }, 0xff6b8a, 0xffd0d0, '破壊力のある拳。'),

  // SCYTHE (hammer chassis, wide)
  W('scythe', 'reaper', 'SCY-1 REAPER', 'サイスワン リーパー', { damage: 1.1, range: 1.2 }, { barrel: 0.9, fins: 0, panels: 2, core: 0.6, shape: 3 }, 0xb46bff, 0xe0ccff, '刈り取るような薙ぎ払い。'),
  W('scythe', 'widow', 'SCY-4 WIDOW', 'サイスフォー ウィドウ', { damage: 0.9, range: 1.4, fireRate: 0.9 }, { barrel: 0.85, fins: 1, panels: 3, core: 0.55, shape: 3 }, 0x54e0ff, 0xd8f6ff, '最も広い薙ぎ払い。'),
  W('scythe', 'harvest', 'SCY-7 HARVEST', 'サイスセブン ハーベスト', { damage: 1.2, range: 1.0, fireRate: 1.1 }, { barrel: 0.7, fins: 2, panels: 1, core: 0.65, shape: 1 }, 0xffa42e, 0xffd27a, '重い刃で薙ぐ。'),
  W('scythe', 'mourning', 'SCY-9 MOURNING', 'サイスナイン モーニング', { damage: 1.3, range: 1.3, fireRate: 1.2 }, { barrel: 1.0, fins: 0, panels: 2, core: 0.7, shape: 3 }, 0xff4d8d, 0xffb3d0, '最大の薙ぎ払いを放つ。'),

  // AXE (hammer chassis, mid-heavy)
  W('axe', 'cleaver', 'AX-3 CLEAVER', 'アックスリー クリーバー', { damage: 1.2, fireRate: 0.9, range: 0.9 }, { barrel: 0.6, fins: 0, panels: 1, core: 0.6, shape: 1 }, 0xff5c5c, 0xffd0d0, '振り下ろす斧。'),
  W('axe', 'tomahawk', 'AX-6 TOMAHAWK', 'アックスシックス トマホーク', { damage: 1.0, fireRate: 0.75, range: 0.8 }, { barrel: 0.5, fins: 1, panels: 2, core: 0.55, shape: 2 }, 0xd8f6ff, 0xffffff, '手軽に振り回せる斧。'),
  W('axe', 'butcher', 'AX-9 BUTCHER', 'アックスナイン ブッチャー', { damage: 1.4, fireRate: 1.0, range: 0.9 }, { barrel: 0.7, fins: 2, panels: 2, core: 0.7, shape: 1 }, 0xffa42e, 0xffd27a, '重い刃を振るう。'),
  W('axe', 'reaver', 'AX-1 REAVER', 'アックスワン リーバー', { damage: 1.1, range: 1.1, fireRate: 0.85 }, { barrel: 0.8, fins: 3, panels: 1, core: 0.6, shape: 0 }, 0x9bff5c, 0xe4ffc2, '長い柄の斧。'),

  // TONFA (hammer chassis, balanced)
  W('tonfa', 'nightstick', 'TF-2 NIGHTSTICK', 'ティーエフツー ナイトスティック', { damage: 0.8, fireRate: 0.7, range: 0.8 }, { barrel: 0.4, fins: 1, panels: 1, core: 0.45, shape: 2 }, 0xd8f6ff, 0xffffff, '軽快な警棒。'),
  W('tonfa', 'riot', 'TF-5 RIOT', 'ティーエフファイブ ライオット', { damage: 1.0, fireRate: 0.8, range: 0.9 }, { barrel: 0.6, fins: 2, panels: 2, core: 0.55, shape: 1 }, 0xffa42e, 0xffe6b0, '制圧用のバランス型。'),
  W('tonfa', 'spark', 'TF-8 SPARK', 'ティーエフエイト スパーク', { damage: 0.9, fireRate: 0.65, range: 0.7 }, { barrel: 0.5, fins: 0, panels: 1, core: 0.5, shape: 2 }, 0x6fd8ff, 0xffa42e, '連打で制圧する。'),
  W('tonfa', 'warden', 'TF-9 WARDEN', 'ティーエフナイン ワーデン', { damage: 1.1, range: 1.0, fireRate: 0.9 }, { barrel: 0.7, fins: 1, panels: 2, core: 0.6, shape: 3 }, 0x2fe6ff, 0x9bf6ff, '守護者の武器。'),

  // WARHAMMER (hammer chassis, charge nuke)
  W('warhammer', 'anvil', 'WH-1 ANVIL', 'ダブリューエイチワン アンビル', { damage: 1.3, fireRate: 1.2, range: 1.0 }, { barrel: 0.7, fins: 0, panels: 2, core: 0.8, shape: 1 }, 0xffd27a, 0xfff0c0, '溜めた一撃が戦場を割る。'),
  W('warhammer', 'meteor', 'WH-4 TYPHOON', 'ダブリューエイチフォー タイフーン・フォール', { damage: 0.9, fireRate: 1.2, range: 1.0 }, { barrel: 0.9, fins: 4, panels: 3, core: 0.9, shape: 1 }, 0xff4d8d, 0xffb3d0, '誰にも止められない嵐となる。強力な叩きつけは地面を揺らす。'),
  W('warhammer', 'seismic', 'WH-7 SEISMIC', 'ダブリューエイチセブン サイミック', { damage: 1.4, range: 1.2, fireRate: 1.1 }, { barrel: 0.8, fins: 2, panels: 2, core: 0.75, shape: 3 }, 0xb46bff, 0xe0ccff, '地震を起こすような一撃。'),
  W('warhammer', 'judgment', 'WH-9 JUDGMENT', 'ダブリューエイチナイン ジャッジメント', { damage: 1.5, fireRate: 1.3, range: 0.9 }, { barrel: 0.75, fins: 3, panels: 3, core: 0.85, shape: 1 }, 0xff6b8a, 0xffd0d0, '断罪の一撃。'),
];

// ---- skins: 3 per class ------------------------------------------------------

export const ARSENAL_SKINS: Record<ArsenalClassId, ArsenalSkin[]> = {
  assault: [
    SKIN('assault_std', 'STANDARD', '標準', {}, 0x2fe6ff, 0x9bf6ff),
    SKIN('assault_hunter', 'HUNTER', 'ハンター', { fins: 4, panels: 2, barrel: 0.8, shape: 2 }, 0x4dffa8, 0xb6ffdd),
    SKIN('assault_warden', 'WARDEN', 'ウォーデン', { fins: 0, panels: 4, core: 0.8, shape: 1 }, 0xffa42e, 0xffd27a),
  ],
  smg: [
    SKIN('smg_std', 'STANDARD', '標準', {}, 0xffe14d, 0xff9f2e),
    SKIN('smg_buzz', 'BUZZ', 'バズ', { fins: 0, panels: 1, barrel: 0.3, shape: 2 }, 0xff4d8d, 0xffb3d0),
    SKIN('smg_titan', 'TITAN', 'タイタン', { fins: 3, panels: 3, core: 0.7, shape: 1 }, 0x9b5cff, 0xd9c2ff),
  ],
  scatter: [
    SKIN('scatter_std', 'STANDARD', '標準', {}, 0xff7ae6, 0xffd1f7),
    SKIN('scatter_bloom', 'BLOOM', 'ブルーム', { fins: 5, panels: 1, shape: 3 }, 0x9bff5c, 0xe4ffc2),
    SKIN('scatter_maw', 'MAW', 'モー', { fins: 1, panels: 4, core: 0.8, shape: 1 }, 0xff6b2e, 0xffd27a),
  ],
  marksman: [
    SKIN('marksman_std', 'STANDARD', '標準', {}, 0x9b5cff, 0xd9c2ff),
    SKIN('marksman_eagle', 'EAGLE', 'イーグル', { fins: 4, panels: 0, barrel: 1.0, shape: 3 }, 0xd8f6ff, 0xffffff),
    SKIN('marksman_obsidian', 'OBSIDIAN', 'オブシディアン', { fins: 0, panels: 3, core: 0.9, shape: 1 }, 0x8f9bff, 0xd8d8ff),
  ],
  launcher: [
    SKIN('launcher_std', 'STANDARD', '標準', {}, 0xffa42e, 0xffe6b0),
    SKIN('launcher_mortar', 'MORTAR', 'モルタル', { fins: 6, panels: 4, shape: 1 }, 0xff6b2e, 0xffd27a),
    SKIN('launcher_comet', 'COMET', 'コメット', { fins: 1, panels: 0, barrel: 0.5, shape: 3 }, 0x6fd8ff, 0xbfe8ff),
  ],
  flak: [
    SKIN('flak_std', 'STANDARD', '標準', {}, 0x9bff5c, 0xe4ffc2),
    SKIN('flak_storm', 'STORM', 'ストーム', { fins: 5, panels: 2, shape: 1 }, 0xffe14d, 0xfff0c0),
    SKIN('flak_zenith', 'ZENITH', 'ゼニス', { fins: 0, panels: 1, barrel: 0.9, shape: 3 }, 0x9b5cff, 0xd9c2ff),
  ],
  siege: [
    SKIN('siege_std', 'STANDARD', '標準', {}, 0x4dffa8, 0xb6ffdd),
    SKIN('siege_junk', 'JUNK', 'ジャンク', { fins: 6, panels: 5, core: 0.8, shape: 1 }, 0xffa42e, 0xffd27a),
    SKIN('siege_clean', 'CLEAN', 'クリーン', { fins: 0, panels: 1, barrel: 0.9, shape: 2 }, 0xd8f6ff, 0xffffff),
  ],
  resonant: [
    SKIN('resonant_std', 'STANDARD', '標準', {}, 0xffc94d, 0xfff0c0),
    SKIN('resonant_chime', 'CHIME', 'チャイム', { fins: 0, panels: 0, barrel: 0.8, shape: 3 }, 0xb46bff, 0xe0ccff),
    SKIN('resonant_bell', 'BELL', 'ベル', { fins: 2, panels: 4, core: 0.85, shape: 1 }, 0xff4d8d, 0xffb3d0),
  ],
  blade: [
    SKIN('blade_std', 'STANDARD', '標準', {}, 0xff6b8a, 0xffd0d0),
    SKIN('blade_frost', 'FROST', 'フロスト', { fins: 0, panels: 0, barrel: 1.0, shape: 2 }, 0x9fd8ff, 0xffffff),
    SKIN('blade_ember', 'EMBER', 'エンバー', { fins: 3, panels: 1, core: 0.7, shape: 1 }, 0xffa42e, 0xffd27a),
  ],
  maul: [
    SKIN('maul_std', 'STANDARD', '標準', {}, 0xff9a4d, 0xffd27a),
    SKIN('maul_iron', 'IRON', 'アイアン', { fins: 0, panels: 1, core: 0.9, shape: 1 }, 0x8fa6b8, 0xd8f6ff),
    SKIN('maul_storm', 'STORM', 'ストーム', { fins: 4, panels: 2, barrel: 0.9, shape: 3 }, 0x6fd8ff, 0xbfe8ff),
  ],
  spear: [
    SKIN('spear_std', 'STANDARD', '標準', {}, 0x7fffd4, 0xbfe8ff),
    SKIN('spear_needle', 'NEEDLE', 'ニードル', { fins: 0, panels: 0, barrel: 1.0, shape: 2 }, 0xd8f6ff, 0xffffff),
    SKIN('spear_trident', 'TRIDENT', 'トライデント', { fins: 3, panels: 1, barrel: 0.7, shape: 3 }, 0x9b5cff, 0xd9c2ff),
  ],
  gauntlet: [
    SKIN('gauntlet_std', 'STANDARD', '標準', {}, 0xbfe8ff, 0xffffff),
    SKIN('gauntlet_titan', 'TITAN', 'タイタン', { fins: 0, panels: 3, core: 0.8, shape: 1 }, 0xff6b8a, 0xffd0d0),
    SKIN('gauntlet_spark', 'SPARK', 'スパーク', { fins: 2, panels: 1, core: 0.5, shape: 3 }, 0xffe14d, 0xfff0c0),
  ],
  scythe: [
    SKIN('scythe_std', 'STANDARD', '標準', {}, 0xb46bff, 0xe0ccff),
    SKIN('scythe_grave', 'GRAVE', 'グレイヴ', { fins: 0, panels: 1, barrel: 0.9, shape: 3 }, 0x8f9bff, 0xd8d8ff),
    SKIN('scythe_bloom', 'BLOOM', 'ブルーム', { fins: 4, panels: 2, core: 0.6, shape: 1 }, 0x4dffa8, 0xb6ffdd),
  ],
  axe: [
    SKIN('axe_std', 'STANDARD', '標準', {}, 0xff5c5c, 0xffd0d0),
    SKIN('axe_ember', 'EMBER', 'エンバー', { fins: 2, panels: 2, core: 0.7, shape: 1 }, 0xffa42e, 0xffd27a),
    SKIN('axe_frost', 'FROST', 'フロスト', { fins: 0, panels: 1, barrel: 0.9, shape: 2 }, 0x9fd8ff, 0xffffff),
  ],
  tonfa: [
    SKIN('tonfa_std', 'STANDARD', '標準', {}, 0xd8f6ff, 0xffffff),
    SKIN('tonfa_viper', 'VIPER', 'バイパー', { fins: 3, panels: 0, shape: 2 }, 0x4dffa8, 0xb6ffdd),
    SKIN('tonfa_bastion', 'BASTION', 'バスティオン', { fins: 1, panels: 4, core: 0.8, shape: 1 }, 0xffa42e, 0xffd27a),
  ],
  warhammer: [
    SKIN('warhammer_std', 'STANDARD', '標準', {}, 0xffd27a, 0xfff0c0),
    SKIN('warhammer_meteor', 'TYPHOON', 'タイフーン', { fins: 5, panels: 3, core: 0.9, shape: 1 }, 0xff4d8d, 0xffb3d0),
    SKIN('warhammer_tide', 'TIDE', 'タイド', { fins: 1, panels: 2, barrel: 0.8, shape: 3 }, 0x6fd8ff, 0xbfe8ff),
  ],
};

// ---- skin lookups & capsule pool --------------------------------------------

const SKIN_BY_ID = new Map<string, ArsenalSkin>();
for (const cls of ARSENAL_CLASS_ORDER) for (const s of ARSENAL_SKINS[cls]) SKIN_BY_ID.set(s.id, s);

export const arsenalSkinById = (id: string): ArsenalSkin | undefined => SKIN_BY_ID.get(id);

/** Class that owns a skin id (for equipped-skin defaults). */
export const arsenalSkinClass = (skinId: string): ArsenalClassId | undefined => {
  for (const cls of ARSENAL_CLASS_ORDER) {
    if (ARSENAL_SKINS[cls].some((s) => s.id === skinId)) return cls;
  }
  return undefined;
};

/** STANDARD (first) skin of each class is free; the rest are capsule unlocks. */
export const arsenalSkinIsDefault = (skinId: string): boolean => {
  const cls = arsenalSkinClass(skinId);
  return !!cls && ARSENAL_SKINS[cls][0]?.id === skinId;
};

/** Unlockable class skins mixed into the shared skin capsule (armory.ts pool). */
export const ARSENAL_CAPSULE_POOL: { skinId: string; weight: number }[] = ARSENAL_CLASS_ORDER.flatMap((cls) =>
  ARSENAL_SKINS[cls].slice(1).map((s) => ({ skinId: s.id, weight: 5 })),
);

// ---- lookups & resolution -----------------------------------------------------

const ITEM_BY_ID = new Map<string, ArsenalItem>();
for (const it of ARSENAL) ITEM_BY_ID.set(it.id, it);

export const arsenalItem = (id: string): ArsenalItem | undefined => ITEM_BY_ID.get(id);

export const arsenalItemsForClass = (cls: ArsenalClassId): ArsenalItem[] => ARSENAL.filter((i) => i.cls === cls);

export const arsenalClassItems = ARSENAL_CLASS_ORDER.flatMap((c) => arsenalItemsForClass(c));

export interface ResolvedWeapon {
  /** Effective chassis def with item stat multipliers applied. */
  def: WeaponDef;
  item: ArsenalItem;
  color: number;
  accent: number;
  model: ArsenalModel;
}

/**
 * Resolve an arsenal item into an effective WeaponDef. Falls back to the
 * chassis def untouched when the item is unknown.
 */
export function resolveArsenalWeapon(itemId: string, skinId?: string | null): ResolvedWeapon | null {
  const item = ITEM_BY_ID.get(itemId);
  if (!item) return null;
  const base = WEAPONS[item.chassis];
  const s = item.stats;
  const def: WeaponDef = {
    ...base,
    damage: Math.max(1, Math.round(base.damage * (s.damage ?? 1))),
    fireRate: base.fireRate * (s.fireRate ?? 1),
    magSize: Math.max(1, base.magSize + (s.magSize ?? 0)),
    reloadTime: base.reloadTime * (s.reloadTime ?? 1),
    range: base.range * (s.range ?? 1),
    projectileSpeed: base.projectileSpeed * (s.projectileSpeed ?? 1),
    spread: base.spread * (s.spread ?? 1),
    pellets: Math.max(1, base.pellets + (s.pellets ?? 0)),
    automatic: s.automatic ?? base.automatic,
  };
  let color = item.color;
  let accent = item.accent;
  let model: ArsenalModel = { ...item.model };
  if (skinId) {
    const skin = ARSENAL_SKINS[item.cls].find((k) => k.id === skinId);
    if (skin) {
      color = skin.color;
      accent = skin.accent;
      model = { ...model, ...skin.model };
    }
  }
  def.color = color;
  def.accent = accent;
  return { def, item, color, accent, model };
}

/** Default STANDARD loadout: first item of each class. */
export const DEFAULT_MAIN = 'assault_vandal';
export const DEFAULT_SUB = 'warhammer_anvil';
export const DEFAULT_SPECIAL = 'overload';

/** Every arsenal item id — STANDARD unlocks all of them. */
export const ALL_ARSENAL_IDS: string[] = ARSENAL.map((i) => i.id);

// ---------------------------------------------------------------------------
// CITYCORE economy — weapons are purchased at the MAGNET SHOP.
// Ownership lives in Profile.unlocked as `arsenal:<itemId>` entries so no
// save-schema migration is required. Legacy saves (no arsenal keys at all)
// are grandfathered into full ownership by the profile sanitizer.
// ---------------------------------------------------------------------------

/** Flat credit price for every STANDARD arsenal item. */
export const ARSENAL_PRICE = 1000;

export const arsenalKey = (id: string): string => `arsenal:${id}`;

/** Items every new Operator starts with (main + sub). */
export const STARTER_ARSENAL: string[] = [DEFAULT_MAIN, DEFAULT_SUB];

export const ownsArsenal = (unlocked: readonly string[], id: string): boolean =>
  unlocked.includes(arsenalKey(id));

/** Add an ownership key; returns false when already owned. */
export const grantArsenal = (unlocked: string[], id: string): boolean => {
  const k = arsenalKey(id);
  if (unlocked.includes(k)) return false;
  unlocked.push(k);
  return true;
};

/** Preferred migration target per legacy chassis WeaponId. */
const CHASSIS_TO_ITEM: Record<string, string> = {
  coil: 'assault_vandal',
  pulse: 'smg_hornet',
  prism: 'scatter_mauler',
  rail: 'marksman_deadeye',
  mortar: 'launcher_lobber',
  flak: 'flak_burster',
  scrap: 'siege_scavenger',
  thrum: 'resonant_echo',
  // utility chassis have no arsenal class — nearest combat equivalent
  arc: 'scatter_quill',
  vortex: 'launcher_barrage',
  tagger: 'marksman_torrents',
  kickback: 'launcher_howitzer',
  tether: 'smg_siren',
  anchor: 'resonant_hum',
  hammer: 'warhammer_anvil',
};

/** Map a legacy chassis WeaponId to its preferred arsenal item (save migration). */
export function arsenalItemForChassis(chassis: WeaponId): string {
  return CHASSIS_TO_ITEM[chassis] ?? DEFAULT_MAIN;
}

/** Convert a resolved arsenal weapon into an absolute WeaponStatBlock. */
export function arsenalStatBlock(itemId: string, skinId?: string | null) {
  const r = resolveArsenalWeapon(itemId, skinId);
  if (!r) return null;
  const d = r.def;
  return {
    block: {
      damage: d.damage,
      fireRate: d.fireRate,
      magSize: d.magSize,
      reloadTime: d.reloadTime,
      range: d.range,
      projectileSpeed: d.projectileSpeed,
      spread: d.spread,
      pellets: d.pellets,
      automatic: d.automatic,
    },
    chassis: r.item.chassis,
    /** WEAPON OVERHAUL 2.0: resolved MAIN/SUB equipment id for this item. */
    equipId: arsenalEquipId(r.item),
    color: r.color,
    accent: r.accent,
    name: r.item.name,
    jp: r.item.jp,
    model: r.model,
  };
}

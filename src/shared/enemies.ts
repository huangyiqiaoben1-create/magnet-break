// ---------------------------------------------------------------------------
// ZERO CURRENT — hostile machine archetypes
//
// 12 distinct enemy behaviours layered on top of the shared BotController.
// Story stages, SURVIVAL ARENA waves and BOSS RUSH adds draw from this roster.
// ---------------------------------------------------------------------------

export type EnemyArchetype =
  | 'hound'
  | 'artillery'
  | 'flanker'
  | 'berserker'
  | 'sniper'
  | 'tank'
  | 'skirmisher'
  | 'support'
  | 'kamikaze'
  | 'patroller'
  | 'gunner'
  | 'stalker';

export const ENEMY_ARCHETYPE_ORDER: EnemyArchetype[] = [
  'hound',
  'artillery',
  'flanker',
  'berserker',
  'sniper',
  'tank',
  'skirmisher',
  'support',
  'kamikaze',
  'patroller',
  'gunner',
  'stalker',
];

export interface EnemyArchetypeInfo {
  /** display label used in names / HUD */
  label: string;
  /** preferred engagement band (metres) */
  prefMin: number;
  prefMax: number;
  /** strafe amplitude multiplier (1 = baseline) */
  strafe: number;
  /** movement speed multiplier */
  speed: number;
  /** dash cooldown multiplier (lower = more dashes) */
  dash: number;
  /** jump cooldown multiplier */
  jump: number;
  /** hold fire continuously while in range (suppression) */
  holdFire: boolean;
  /** close distance relentlessly, ignore range band */
  charge: boolean;
  /** approach speed multiplier while hunting without a target */
  stalk: number;
  /** orbit offset while closing (flanking angle in radians) */
  flank: number;
  /** patrol between waypoints when no target is visible */
  patrol: boolean;
}

export const ENEMY_ARCHETYPES: Record<EnemyArchetype, EnemyArchetypeInfo> = {
  // fast melee-range hunter — closes hard, circles at knife range
  hound: { label: 'HOUND', prefMin: 2.5, prefMax: 7, strafe: 1.3, speed: 1.12, dash: 0.7, jump: 0.8, holdFire: false, charge: true, stalk: 1, flank: 0, patrol: false },
  // long-range indirect — parks at max range and lobs fire
  artillery: { label: 'ARTILLERY', prefMin: 14, prefMax: 30, strafe: 0.6, speed: 0.9, dash: 1.6, jump: 1.4, holdFire: false, charge: false, stalk: 0.9, flank: 0, patrol: false },
  // wide orbit approach — attacks from the flank
  flanker: { label: 'FLANKER', prefMin: 5, prefMax: 13, strafe: 1.6, speed: 1.05, dash: 0.9, jump: 1, holdFire: false, charge: false, stalk: 1.05, flank: 0.9, patrol: false },
  // relentless rusher — no range control, constant pressure
  berserker: { label: 'BERSERKER', prefMin: 0, prefMax: 4, strafe: 0.7, speed: 1.18, dash: 0.55, jump: 0.7, holdFire: false, charge: true, stalk: 1.15, flank: 0, patrol: false },
  // marksman — slow, precise, long sightlines
  sniper: { label: 'SNIPER', prefMin: 18, prefMax: 34, strafe: 0.4, speed: 0.85, dash: 2, jump: 1.6, holdFire: false, charge: false, stalk: 0.85, flank: 0, patrol: false },
  // heavy frame — slow, planted, wide suppression arc
  tank: { label: 'TANK', prefMin: 6, prefMax: 12, strafe: 0.35, speed: 0.72, dash: 2.2, jump: 1.5, holdFire: true, charge: false, stalk: 0.75, flank: 0, patrol: false },
  // hit-and-run — bursts then breaks contact
  skirmisher: { label: 'SKIRMISHER', prefMin: 7, prefMax: 15, strafe: 1.5, speed: 1.08, dash: 0.8, jump: 0.9, holdFire: false, charge: false, stalk: 1.1, flank: -0.6, patrol: false },
  // backline support — hangs at extreme range, feeds the swarm
  support: { label: 'SUPPORT', prefMin: 16, prefMax: 32, strafe: 0.8, speed: 0.88, dash: 1.8, jump: 1.3, holdFire: false, charge: false, stalk: 0.9, flank: 0, patrol: false },
  // sprint detonator-class — fastest unit, never stops closing
  kamikaze: { label: 'KAMIKAZE', prefMin: 0, prefMax: 3, strafe: 0.5, speed: 1.28, dash: 0.45, jump: 0.6, holdFire: false, charge: true, stalk: 1.3, flank: 0, patrol: false },
  // zone sweeper — roams waypoints, engages only inside its patrol beat
  patroller: { label: 'PATROLLER', prefMin: 5, prefMax: 14, strafe: 0.9, speed: 0.95, dash: 1.2, jump: 1.1, holdFire: false, charge: false, stalk: 0.9, flank: 0, patrol: true },
  // suppression platform — holds fire on anything in range
  gunner: { label: 'GUNNER', prefMin: 8, prefMax: 20, strafe: 0.9, speed: 0.95, dash: 1.4, jump: 1.2, holdFire: true, charge: false, stalk: 1, flank: 0, patrol: false },
  // patient hunter — stalks slowly until close, then commits fully
  stalker: { label: 'STALKER', prefMin: 4, prefMax: 11, strafe: 1.1, speed: 0.95, dash: 1, jump: 1, holdFire: false, charge: false, stalk: 0.55, flank: 0.4, patrol: false },
};

/** One-line behaviour summary for the HOSTILE DOSSIER screen. */
export const ENEMY_ARCHETYPE_DESC: Record<EnemyArchetype, string> = {
  hound: 'Fast hunter. Closes to knife range and circles relentlessly.',
  artillery: 'Long-range frame. Parks at max distance and lobs fire over cover.',
  flanker: 'Wide-orbit approach. Attacks from the side, never head-on.',
  berserker: 'No range control. Pure pressure — it will not stop coming.',
  sniper: 'Marksman chassis. Slow, precise, holds long sightlines.',
  tank: 'Heavy frame. Planted and suppressing — do not trade shots with it.',
  skirmisher: 'Hit-and-run. Bursts, then breaks contact with a dash.',
  support: 'Backline platform. Feeds the swarm from extreme range.',
  kamikaze: 'Fastest unit in the roster. Sprints at you and never stops.',
  patroller: 'Zone sweeper. Roams beats and engages only in its sector.',
  gunner: 'Suppression platform. Holds fire on anything in range.',
  stalker: 'Patient hunter. Stalks slowly, then commits fully up close.',
};

/** Japanese one-line summaries (language 'ja'). */
export const ENEMY_ARCHETYPE_DESC_JA: Record<EnemyArchetype, string> = {
  hound: '高速ハンター。至近距離まで詰めて旋回し続ける。',
  artillery: '長射程フレーム。最大距離に陣取り、遮蔽物越しに砲撃。',
  flanker: '大きく回り込む接近。正面からは決して撃たない。',
  berserker: '射程管理なし。ひたすら迫る純粋な圧力。',
  sniper: '狙撃シャーシ。低速・高精度・長い射線を維持する。',
  tank: '重装フレーム。据え置きで制圧する——撃ち合いは禁物。',
  skirmisher: 'ヒット&アウェイ。バーストの後、ダッシュで離脱。',
  support: '後衛プラットフォーム。極端な射程から群れを支援。',
  kamikaze: '全機体最速。一直線に突っ込んで止まらない。',
  patroller: '区域巡回者。ビートを回り、担当区域でのみ交戦。',
  gunner: '制圧プラットフォーム。射程内の敵を撃ち続ける。',
  stalker: '忍耐のハンター。ゆっくり忍び寄り、至近で全開になる。',
};

export const enemyArchDesc = (a: EnemyArchetype, lang?: string): string =>
  lang === 'ja' ? ENEMY_ARCHETYPE_DESC_JA[a] : ENEMY_ARCHETYPE_DESC[a];

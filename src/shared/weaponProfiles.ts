// ---------------------------------------------------------------------------
// MAGNET BREAK — BATTLE EVOLUTION 3.0 weapon combat profiles
//
// One combat profile per arsenal item (64 total). Profiles layer ON TOP of the
// class chassis (MainWeaponDef) — they never replace it. WeaponSystem resolves
// the equipped arsenal item id (player.arsenalPick) and merges these stats /
// behaviour flags into the effective weapon def, so every one of the 64
// weapons fights differently while sharing the 16 chassis behaviours.
// ---------------------------------------------------------------------------

import type { RangedParams, MeleeParams, MainWeaponDef } from './weapons';
import type { ArsenalClassId } from './arsenal';

// ---- behaviour vocabularies -------------------------------------------------

export interface RangedBehavior {
  /** shots per trigger pull (carbine-style timed burst) */
  burstCount?: number;
  burstInterval?: number;
  /** hold-to-charge release shot (marksman chargers, lullaby) */
  charge?: { time: number; maxMult: number };
  /** ignore chassis charge — fire like a normal semi/auto weapon (torment) */
  freeFire?: boolean;
  /** quill: hold to converge pellets, release fired shot */
  converge?: boolean;
  /** broadside: two offset pellet fans per shot */
  twin?: boolean;
  /** barrage: lob N sub-munitions per shot */
  cluster?: number;
  /** skyhook: seconds of aim-on-target to arm homing */
  track?: number;
  /** area-denial payload: 'flak' hover-burst / 'thrum' roaming emitter */
  deploy?: 'flakzone' | 'drone';
  /** reclaimer: fire N-way shard fan instead of single slug */
  multiShard?: number;
  /** max simultaneously armed deployables */
  deployMax?: number;
}

export interface MeleeBehavior {
  /** hold to lunge forward, release to strike (spear-style dash) */
  dash?: boolean;
  /** hold to leap forward; landing triggers a slam (titan) */
  leap?: boolean;
  /** spin attack that also rushes forward (spark) */
  spinDash?: boolean;
  /** hold to brace, release an empowered counter swing (edge/knuckle/warden/pike) */
  guard?: boolean;
  /** damage multiplier applied to a braced counter release */
  counterMult?: number;
  /** hold-to-charge punch on a non-charge chassis (breaker) */
  chargePunch?: boolean;
  /** suppress the chassis' built-in charge weapon behaviour */
  noCharge?: boolean;
  /** throw the weapon as a returning disc (javelin/reaver) */
  throwReturn?: { speed: number; damageMult: number };
  /** on hit, drag the victim toward the attacker (widow) */
  hookPull?: number;
  /** refund magnet energy per connecting hit (harvest) */
  harvest?: number;
  /** hit test in 3 fan directions (trident) */
  tripleArc?: boolean;
  /** charged release strikes a point instead of a swing (judgment) */
  pointStrike?: { radius: number; mult: number };
  /** charged release while airborne dives and slams on landing (meteor) */
  diveSlam?: boolean;
  /** ground slam travels as a directional wave (seismic) */
  wave?: boolean;
  /** extra forward impulse when the swing starts (piston/spark) */
  lunge?: number;
  /** TYPHOON FALL: hold-to-spin storm hammer — dedicated kit (see WeaponSystem.tickTyphoon) */
  typhoon?: TyphoonTuning;
}

/** TYPHOON FALL tuning. Tap = weak swing; hold = storm spin that keeps
 *  turning after release (~5s); spin end or a second click = the FALL —
 *  a leaping slam that touches down with a huge shockwave. Holding all the
 *  way through the spin collapses the storm: magnet energy is lost and
 *  regen is locked out — no slam. */
export interface TyphoonTuning {
  /** seconds of hold before the spin starts */
  spinStart: number;
  /** total spin duration in seconds */
  spinTime: number;
  /** seconds between spin contact ticks */
  spinTick: number;
  /** spin contact damage as a multiple of melee damage */
  spinDamage: number;
  /** damage multiplier applied to the whole storm sequence (spin + FALL) */
  dmgMult: number;
  /** launch impulse given to BOT targets on spin contact hits — the hammer
   *  bats them away; real players are only blown by the shockwave */
  spinLaunch: number;
  /** weak splash damage of the FALL slam (absolute, before dmgMult) */
  slamDamage: number;
  /** FALL slam damage radius */
  slamRadius: number;
  /** pure-force shockwave radius — launches everyone inside, damage only
   *  applies inside slamRadius */
  shockRadius: number;
  /** direct hammer-head hit damage before the missing-HP bonus (absolute, before dmgMult) */
  directDamage: number;
  /** direct hit range — the 'hard to land' hammer connect */
  directRadius: number;
  /** vertical leap power of the FALL jump slam */
  jumpPower: number;
  /** apex slow-mo: world time scale + real seconds */
  apexScale: number;
  apexTime: number;
  /** magnet energy lost when the spin is held to the end */
  fumbleCost: number;
  /** seconds without magnet regen after a fumble */
  fumbleLockout: number;
}

/** BLADE CLASS REWORK — MAGNETIC SPLATANA tuning. When present, the item
 *  bypasses the generic melee swing system entirely and runs the dedicated
 *  blade system: quick slash + travelling slash-wave projectile, hold-to-
 *  charge converging energy, release slash, and distinct aerial attacks. */
export interface BladeTuning {
  /** slash-wave projectile speed (units/s) — travel time is part of the kit */
  waveSpeed: number;
  /** wave travel distance before it dissipates */
  waveRange: number;
  /** wave damage as a multiple of the melee damage stat */
  waveDamage: number;
  /** seconds of hold to reach full charge */
  chargeTime: number;
  /** charged-release damage multiplier (wave and/or direct hit) */
  chargeMult: number;
  /** extra multiplier applied only at 100% charge */
  maxMult?: number;
  /** can the weapon charge while airborne (default true) */
  airCharge?: boolean;
  /** wave damage multiplier while airborne (default 0.8) */
  airWaveMult?: number;
  /** charged release fans this many waves (SLASH) */
  fanWaves?: number;
  /** wave pierce count (SLASH cuts through) */
  wavePierce?: number;
  /** charged release is a blade-only hit — the wave never gets max-charge
   *  bonus (STILETTO 一確は刃本体の直接命中のみ) */
  meleeOnlyCharge?: boolean;
  /** EDGE: damage taken within the window empowers the next release */
  counterMult?: number;
}

export interface WeaponProfile {
  /** unique behaviour id, e.g. 'assault.vandal' */
  behaviorId: string;
  cls: ArsenalClassId;
  /** UI role tag, e.g. 'STANDARD ALL-ROUNDER' */
  role: string;
  /** UI gimmick tag, e.g. 'DOUBLE BARREL' */
  gimmick: string;
  rangeLabel: 'CLOSE' | 'MID' | 'LONG' | 'INDIRECT' | 'REACH' | 'AIR';
  /** 1 = easy, 2 = skill, 3 = expert */
  difficulty: 1 | 2 | 3;
  ranged?: {
    stats: Partial<RangedParams>;
    behavior?: RangedBehavior;
  };
  melee?: {
    stats: Partial<MeleeParams>;
    behavior?: MeleeBehavior;
    /** preferred melee anim kind for this item (viewmodel + third person) */
    anim?: 'slash' | 'thrust' | 'smash' | 'spin' | 'chop' | 'punch';
  };
  /** BLADE class only: magnetic splatana tuning (replaces melee behavior) */
  blade?: BladeTuning;
  /** aerial combat modifiers (applied when !player.grounded) */
  air?: {
    spreadMult?: number;
    damageMult?: number;
    speedMult?: number;
    /** false = cannot fire while airborne */
    fire?: boolean;
    /** movement multiplier while charging/airborne fighting */
    moveMult?: number;
  };
}

// ---- builder ----------------------------------------------------------------

const _count = new Map<string, number>();
const P = (
  cls: ArsenalClassId,
  suffix: string,
  p: Omit<WeaponProfile, 'behaviorId' | 'cls'>,
): [string, WeaponProfile] => {
  const n = (_count.get(cls) ?? 0) + 1;
  _count.set(cls, n);
  return [`${cls}_${suffix}`, { ...p, cls, behaviorId: `${cls}.${suffix}` }];
};

const R = (stats: Partial<RangedParams>, behavior?: RangedBehavior) => ({ stats, behavior });
const M = (stats: Partial<MeleeParams>, behavior?: MeleeBehavior,
  anim?: NonNullable<WeaponProfile['melee']>['anim']) =>
  ({ stats, behavior, anim });

// ---- 64 profiles ------------------------------------------------------------

export const ARSENAL_PROFILES: Record<string, WeaponProfile> = Object.fromEntries([
  // ============================ ASSAULT ======================================
  P('assault', 'vandal', {
    role: 'STANDARD ALL-ROUNDER', gimmick: 'BALANCED', rangeLabel: 'MID', difficulty: 1,
    ranged: R({}),
    air: { spreadMult: 1.15 },
  }),
  P('assault', 'phantom', {
    role: 'MOBILE RAPID FIRE', gimmick: 'RUN & GUN', rangeLabel: 'CLOSE', difficulty: 1,
    ranged: R({ damage: 0.85, interval: 0.8, spread: 1.1, magSize: 6, projectileSpeed: 1.05, range: 0.85 }),
    air: { spreadMult: 0.8, damageMult: 1.0 },
  }),
  P('assault', 'juggernaut', {
    role: 'HEAVY IMPACT', gimmick: 'HIGH DAMAGE', rangeLabel: 'MID', difficulty: 2,
    ranged: R({ damage: 1.45, interval: 1.35, spread: 0.8, projectileSpeed: 0.9, magSize: -4, reloadTime: 1.3 }),
    air: { spreadMult: 1.6, damageMult: 0.9 },
  }),
  P('assault', 'oracle', {
    role: 'PRECISION BURST', gimmick: '3-ROUND BURST', rangeLabel: 'MID', difficulty: 2,
    ranged: R({ damage: 1.1, spread: 0.7, projectileSpeed: 1.15, range: 1.15, interval: 0.9, magSize: 4 },
      { burstInterval: 0.06 }),
    air: { spreadMult: 0.7 },
  }),

  // ============================== SMG ========================================
  P('smg', 'hornet', {
    role: 'STANDARD SMG', gimmick: 'CLOSE PRESSURE', rangeLabel: 'CLOSE', difficulty: 1,
    ranged: R({ damage: 0.95, interval: 0.9, magSize: 4 }),
    air: { spreadMult: 0.9 },
  }),
  P('smg', 'mosquito', {
    role: 'EXTREME RAPID FIRE', gimmick: 'OVERHEAT', rangeLabel: 'CLOSE', difficulty: 1,
    ranged: R({ damage: 0.6, interval: 0.72, spread: 1.3, magSize: 30, heatPerShot: 5.5, coolRate: 22, overheatAt: 100 }),
    air: { spreadMult: 0.95 },
  }),
  P('smg', 'wasp', {
    role: 'BURST IMPACT', gimmick: '4-ROUND BURST', rangeLabel: 'CLOSE', difficulty: 2,
    ranged: R({ damage: 1.3, interval: 1.15, spread: 0.8, magSize: -6, automatic: false },
      { burstCount: 4, burstInterval: 0.05 }),
    air: { damageMult: 1.1, spreadMult: 0.85 },
  }),
  P('smg', 'siren', {
    role: 'EXTENDED RANGE SMG', gimmick: 'LONGER REACH', rangeLabel: 'MID', difficulty: 1,
    ranged: R({ damage: 0.9, range: 1.9, projectileSpeed: 1.3, spread: 0.8, interval: 1.05, magSize: 4 }),
    air: { spreadMult: 0.85 },
  }),

  // ============================ SCATTER ======================================
  P('scatter', 'mauler', {
    role: 'STANDARD SCATTER', gimmick: 'PELLET FAN', rangeLabel: 'CLOSE', difficulty: 1,
    ranged: R({ damage: 1.05, spread: 0.95 }),
    air: { damageMult: 1.1 },
  }),
  P('scatter', 'broadside', {
    role: 'DOUBLE BARREL', gimmick: 'TWIN FAN', rangeLabel: 'CLOSE', difficulty: 3,
    ranged: R({ damage: 0.8, coverage: 5, magSize: -4, reloadTime: 1.6, interval: 1.1, spread: 0.75 },
      { twin: true }),
    air: { damageMult: 1.15 },
  }),
  P('scatter', 'quill', {
    role: 'CHARGE CONVERGENCE', gimmick: 'HOLD TO FOCUS', rangeLabel: 'CLOSE', difficulty: 2,
    ranged: R({ damage: 1.6, coverage: 6, spread: 1.2, interval: 1.0, magSize: 2, projectileSpeed: 1.4 },
      { converge: true }),
    air: { spreadMult: 0.8, moveMult: 0.85 },
  }),
  P('scatter', 'ripper', {
    role: 'AUTOMATIC SCATTER', gimmick: 'FULL AUTO', rangeLabel: 'CLOSE', difficulty: 1,
    ranged: R({ damage: 0.75, coverage: 1, interval: 0.55, spread: 1.15, magSize: 4, reloadTime: 0.85, automatic: true }),
    air: { damageMult: 1.05 },
  }),

  // =========================== MARKSMAN ======================================
  P('marksman', 'longshot', {
    role: 'STANDARD CHARGER', gimmick: 'FULL CHARGE', rangeLabel: 'LONG', difficulty: 2,
    ranged: R({ damage: 1.1, range: 1.05, projectileSpeed: 1.1 },
      { charge: { time: 1.1, maxMult: 0.9 } }),
    air: { spreadMult: 1.8, fire: true },
  }),
  P('marksman', 'deadeye', {
    role: 'EXTREME PRECISION', gimmick: 'SCOPED SNIPER', rangeLabel: 'LONG', difficulty: 3,
    ranged: R({ damage: 1.35, range: 1.25, projectileSpeed: 1.25, spread: 0.5, coverage: 6, magSize: -1, reloadTime: 1.25 },
      { charge: { time: 1.7, maxMult: 1.0 } }),
    air: { spreadMult: 2.4, moveMult: 0.8 },
  }),
  P('marksman', 'torrents', {
    role: 'SEMI-AUTO MARKSMAN', gimmick: 'BLOOMING RIFLE', rangeLabel: 'LONG', difficulty: 2,
    ranged: R({ damage: 1.6, interval: 0.5, spread: 0.6, magSize: 6, reloadTime: 0.8, automatic: false },
      { freeFire: true }),
    air: { spreadMult: 1.6 },
  }),
  P('marksman', 'lance', {
    role: 'ULTRA CHARGER', gimmick: 'MAX PIERCING', rangeLabel: 'LONG', difficulty: 3,
    ranged: R({ damage: 1.8, range: 1.15, projectileSpeed: 1.4, spread: 0.4, coverage: 8, magSize: -2, reloadTime: 1.5 },
      { charge: { time: 2.4, maxMult: 1.1 } }),
    air: { spreadMult: 2.6, moveMult: 0.75 },
  }),

  // ============================ LAUNCHER =====================================
  P('launcher', 'lobber', {
    role: 'STANDARD MORTAR', gimmick: 'GRAVITY WELL', rangeLabel: 'INDIRECT', difficulty: 1,
    ranged: R({}),
  }),
  P('launcher', 'howitzer', {
    role: 'HEAVY ARTILLERY', gimmick: 'WIDE BLAST', rangeLabel: 'INDIRECT', difficulty: 2,
    ranged: R({ damage: 1.4, explodeDamage: 1.4, explodeRadius: 1.3, interval: 1.3, projectileSpeed: 0.85, magSize: -1, reloadTime: 1.3 }),
    air: { spreadMult: 2.2 },
  }),
  P('launcher', 'sling', {
    role: 'LIGHTWEIGHT LAUNCHER', gimmick: 'FLAT SHOT', rangeLabel: 'MID', difficulty: 1,
    ranged: R({ damage: 0.9, interval: 0.7, projectileSpeed: 1.5, gravity: 0.6, explodeRadius: 0.7, explodeDamage: 0.8, range: 0.9, magSize: 4 }),
    air: { damageMult: 1.1 },
  }),
  P('launcher', 'barrage', {
    role: 'CLUSTER BARRAGE', gimmick: 'SUB-MUNITIONS', rangeLabel: 'INDIRECT', difficulty: 2,
    ranged: R({ damage: 0.7, interval: 1.1, magSize: -1, explodeRadius: 0.8, explodeDamage: 0.7 },
      { cluster: 3 }),
  }),

  // ============================== FLAK =======================================
  P('flak', 'burster', {
    role: 'STANDARD AIRBURST', gimmick: 'PROXIMITY BURST', rangeLabel: 'AIR', difficulty: 1,
    ranged: R({ damage: 1.1 }),
  }),
  P('flak', 'shrapnel', {
    role: 'WIDE SHARD', gimmick: 'SHRAPNEL CLOUD', rangeLabel: 'AIR', difficulty: 1,
    ranged: R({ damage: 0.8, coverage: 8, spread: 1.4, interval: 1.1 }),
  }),
  P('flak', 'skyhook', {
    role: 'AERIAL TRACKING', gimmick: 'LOCK-ON', rangeLabel: 'AIR', difficulty: 3,
    ranged: R({ damage: 1.2, range: 1.3, projectileSpeed: 1.15, magSize: -1, interval: 1.15 },
      { track: 0.8 }),
  }),
  P('flak', 'canopy', {
    role: 'AIRSPACE CONTROL', gimmick: 'ZONE DENIAL', rangeLabel: 'AIR', difficulty: 2,
    ranged: R({ damage: 0.8, interval: 1.6, magSize: -1, coverage: 22, explodeRadius: 1.6 },
      { deploy: 'flakzone', deployMax: 2 }),
  }),

  // ============================= SIEGE =======================================
  P('siege', 'scavenger', {
    role: 'STANDARD SCRAP', gimmick: 'METAL SLUG', rangeLabel: 'MID', difficulty: 1,
    ranged: R({ damage: 1.05 }),
  }),
  P('siege', 'magnetar', {
    role: 'MULTI-SHARD', gimmick: 'SHARD FAN', rangeLabel: 'CLOSE', difficulty: 2,
    ranged: R({ damage: 0.8, interval: 1.2, spread: 0.7 },
      { multiShard: 5 }),
    air: { damageMult: 1.05 },
  }),
  P('siege', 'salvager', {
    role: 'RECYCLING LOOP', gimmick: 'FAST CYCLE', rangeLabel: 'MID', difficulty: 1,
    ranged: R({ damage: 1.15, interval: 0.75, magSize: 4, reloadTime: 0.8 }),
  }),
  P('siege', 'bastion', {
    role: 'METAL BARRIER', gimmick: 'PIERCE SLUG', rangeLabel: 'MID', difficulty: 2,
    ranged: R({ damage: 1.5, interval: 1.4, pierce: 2, magSize: -2, reloadTime: 1.3 }),
    air: { damageMult: 1.1 },
  }),

  // =========================== RESONANT ======================================
  P('resonant', 'echo', {
    role: 'STANDARD RESONANCE', gimmick: 'METAL CHAIN', rangeLabel: 'MID', difficulty: 1,
    ranged: R({ range: 1.1 }),
  }),
  P('resonant', 'hum', {
    role: 'SUSTAINED RESONANCE', gimmick: 'AUTO RESONANCE', rangeLabel: 'MID', difficulty: 1,
    ranged: R({ damage: 0.7, interval: 0.55, spread: 1.2, magSize: 3, automatic: true }),
    air: { spreadMult: 1.3 },
  }),
  P('resonant', 'drone', {
    role: 'RESONANCE DRONE', gimmick: 'ROAMING EMITTER', rangeLabel: 'MID', difficulty: 2,
    ranged: R({ damage: 1.2, interval: 1.7, magSize: -1, explodeRadius: 1.5, explodeDamage: 1.2 },
      { deploy: 'drone', deployMax: 2 }),
  }),
  P('resonant', 'lullaby', {
    role: 'FIELD DISRUPTION', gimmick: 'MEGA RESONANCE', rangeLabel: 'MID', difficulty: 3,
    ranged: R({ damage: 1.4, interval: 2.2, magSize: -2, reloadTime: 1.4, explodeRadius: 1.6, explodeDamage: 1.5 },
      { charge: { time: 2.0, maxMult: 1.2 } }),
    air: { moveMult: 0.8 },
  }),

  // ============================= BLADE =======================================
  // MAGNETIC SPLATANA — all four items bypass the generic melee system and
  // run the dedicated blade kit (slash + travelling wave + charge release).
  P('blade', 'rapier', {
    role: 'STANDARD SPLATANA', gimmick: 'SLASH & WAVE', rangeLabel: 'REACH', difficulty: 1,
    melee: M({ damage: 0.95, reach: 1.05 }, undefined, 'slash'),
    blade: { waveSpeed: 30, waveRange: 10, waveDamage: 0.95, chargeTime: 0.9, chargeMult: 1.9, maxMult: 1.15 },
    air: { damageMult: 1.15 },
  }),
  P('blade', 'edge', {
    role: 'COUNTER SPLATANA', gimmick: 'RIPOSTE WAVE', rangeLabel: 'REACH', difficulty: 3,
    melee: M({ damage: 0.85, startup: 0.12, recovery: 0.3, arc: 1.0 },
      { guard: true, counterMult: 1.8 }, 'slash'),
    blade: { waveSpeed: 26, waveRange: 7, waveDamage: 0.8, chargeTime: 0.55, chargeMult: 1.7, counterMult: 2.0, airCharge: false },
  }),
  P('blade', 'slash', {
    role: 'WIDE REAVER', gimmick: 'TRIPLE WAVE', rangeLabel: 'REACH', difficulty: 2,
    melee: M({ damage: 0.9, reach: 1.15, arc: 1.9, recovery: 0.4, comboMax: 4, comboWindow: 0.6 },
      undefined, 'spin'),
    blade: { waveSpeed: 24, waveRange: 8, waveDamage: 0.7, chargeTime: 1.15, chargeMult: 1.6, fanWaves: 3, wavePierce: 1 },
    air: { damageMult: 1.2 },
  }),
  P('blade', 'stiletto', {
    role: 'DUELIST LUNGE', gimmick: 'MAX-CHARGE KILL', rangeLabel: 'REACH', difficulty: 3,
    melee: M({ damage: 1.3, reach: 0.85, arc: 0.3, startup: 0.08, comboMax: 1, comboWindow: 0.3, knockback: 8 },
      { dash: true }, 'thrust'),
    blade: { waveSpeed: 34, waveRange: 5, waveDamage: 0.7, chargeTime: 1.3, chargeMult: 3.2, maxMult: 1.6, meleeOnlyCharge: true, airCharge: false },
    air: { damageMult: 1.3 },
  }),

  // ============================= MAUL ========================================
  P('maul', 'sledge', {
    role: 'STANDARD MAUL', gimmick: 'HEAVY BLOW', rangeLabel: 'CLOSE', difficulty: 1,
    melee: M({ damage: 1.1, reach: 1.05 }, undefined, 'smash'),
  }),
  P('maul', 'boulder', {
    role: 'ULTRA HEAVY STRIKE', gimmick: 'MAX COMMIT', rangeLabel: 'CLOSE', difficulty: 3,
    melee: M({ damage: 1.8, startup: 0.45, recovery: 0.8, reach: 0.9, arc: 1.2, knockback: 16, launchPower: 22, chargeMult: 2.4, chargeTime: 1.1 },
      undefined, 'smash'),
  }),
  P('maul', 'piston', {
    role: 'FORWARD IMPACT', gimmick: 'RUSHING HITS', rangeLabel: 'REACH', difficulty: 2,
    melee: M({ damage: 1.15, startup: 0.18, recovery: 0.3, comboMax: 3, comboWindow: 0.5, reach: 1.1 },
      { lunge: 7, noCharge: true }, 'smash'),
  }),
  P('maul', 'titan', {
    role: 'LEAP BREAKER', gimmick: 'LEAP & SLAM', rangeLabel: 'REACH', difficulty: 3,
    melee: M({ damage: 1.4, startup: 0.35, recovery: 0.6, reach: 1.1, knockback: 14 },
      { leap: true }, 'smash'),
  }),

  // ============================= SPEAR =======================================
  P('spear', 'lance', {
    role: 'STANDARD SPEAR', gimmick: 'DASH THRUST', rangeLabel: 'REACH', difficulty: 1,
    melee: M({ damage: 1.0, reach: 1.1 }, undefined, 'thrust'),
  }),
  P('spear', 'pike', {
    role: 'COUNTER THRUST', gimmick: 'BRACE & IMPALE', rangeLabel: 'REACH', difficulty: 3,
    melee: M({ damage: 0.95, reach: 1.25, startup: 0.2, arc: 0.3, comboMax: 1, comboWindow: 0.4 },
      { guard: true, counterMult: 1.9, noCharge: true }, 'thrust'),
  }),
  P('spear', 'trident', {
    role: 'FORKED ATTACK', gimmick: 'TRIPLE THRUST', rangeLabel: 'REACH', difficulty: 2,
    melee: M({ damage: 1.05, reach: 0.95, startup: 0.16, arc: 0.5, comboMax: 2 },
      { tripleArc: true }, 'thrust'),
  }),
  P('spear', 'javelin', {
    role: 'THROW & RETURN', gimmick: 'BOOMERANG SPEAR', rangeLabel: 'MID', difficulty: 2,
    melee: M({ damage: 1.0, reach: 0.8, startup: 0.12, comboMax: 1, comboWindow: 0.4 },
      { throwReturn: { speed: 30, damageMult: 1.1 }, noCharge: true }, 'thrust'),
    air: { damageMult: 1.2 },
  }),

  // =========================== GAUNTLET ======================================
  P('gauntlet', 'fist', {
    role: 'STANDARD GAUNTLET', gimmick: '4-HIT COMBO', rangeLabel: 'CLOSE', difficulty: 1,
    melee: M({ damage: 0.95, comboMax: 4 }, undefined, 'punch'),
  }),
  P('gauntlet', 'knuckle', {
    role: 'COUNTER PUNCH', gimmick: 'BRACE & CROSS', rangeLabel: 'CLOSE', difficulty: 3,
    melee: M({ damage: 0.8, startup: 0.1, recovery: 0.28, arc: 0.6 },
      { guard: true, counterMult: 2.0 }, 'punch'),
  }),
  P('gauntlet', 'combo', {
    role: 'BRANCHING COMBO', gimmick: '6-HIT FLOW', rangeLabel: 'CLOSE', difficulty: 2,
    melee: M({ damage: 0.7, startup: 0.04, recovery: 0.12, comboMax: 6, comboWindow: 0.7, reach: 0.9 },
      undefined, 'punch'),
    air: { damageMult: 1.1 },
  }),
  P('gauntlet', 'breaker', {
    role: 'CHARGED POWER PUNCH', gimmick: 'CHARGE FIST', rangeLabel: 'CLOSE', difficulty: 2,
    melee: M({ damage: 1.5, startup: 0.16, recovery: 0.5, arc: 1.0, knockback: 10, chargeMult: 1.8, chargeTime: 0.6 },
      { chargePunch: true }, 'punch'),
  }),

  // ============================= SCYTHE ======================================
  P('scythe', 'reaper', {
    role: 'STANDARD SCYTHE', gimmick: 'WIDE SWEEP', rangeLabel: 'REACH', difficulty: 1,
    melee: M({ damage: 1.05 }, undefined, 'spin'),
  }),
  P('scythe', 'widow', {
    role: 'HOOK & PULL', gimmick: 'DRAG IN', rangeLabel: 'REACH', difficulty: 2,
    melee: M({ damage: 0.95, reach: 1.3, startup: 0.26, comboMax: 1, comboWindow: 0.5, recovery: 0.5, knockback: 4 },
      { hookPull: 9 }, 'thrust'),
  }),
  P('scythe', 'harvest', {
    role: 'MAGNETIC HARVEST', gimmick: 'ENERGY SIPHON', rangeLabel: 'CLOSE', difficulty: 1,
    melee: M({ damage: 1.1, reach: 0.85, arc: 1.2, startup: 0.18 },
      { harvest: 7 }, 'chop'),
  }),
  P('scythe', 'mourning', {
    role: 'FULL ORBIT SWEEP', gimmick: 'MAX REAPER', rangeLabel: 'REACH', difficulty: 2,
    melee: M({ damage: 1.3, reach: 1.45, startup: 0.3, recovery: 0.85, knockback: 12, launchPower: 16 },
      undefined, 'spin'),
    air: { damageMult: 1.15 },
  }),

  // ============================== AXE ========================================
  P('axe', 'cleaver', {
    role: 'STANDARD AXE', gimmick: 'BALANCED CHOP', rangeLabel: 'CLOSE', difficulty: 1,
    melee: M({ damage: 1.05, chargeMult: 1.5, chargeTime: 0.7 },
      { noCharge: true }, 'chop'),
  }),
  P('axe', 'tomahawk', {
    role: 'LIGHT AXE', gimmick: 'FAST CHOPS', rangeLabel: 'CLOSE', difficulty: 1,
    melee: M({ damage: 0.8, startup: 0.12, recovery: 0.3, comboMax: 3, comboWindow: 0.55, reach: 0.85, chargeTime: 0.5 },
      { noCharge: true }, 'chop'),
    air: { damageMult: 1.25 },
  }),
  P('axe', 'butcher', {
    role: 'ARMOR BREAKER', gimmick: 'CRUSHING BLOW', rangeLabel: 'CLOSE', difficulty: 3,
    melee: M({ damage: 1.7, startup: 0.5, recovery: 0.9, knockback: 18, launchPower: 20, chargeMult: 1.8, chargeTime: 0.9 },
      undefined, 'chop'),
  }),
  P('axe', 'reaver', {
    role: 'THROWING AXE', gimmick: 'RETURNING AXE', rangeLabel: 'MID', difficulty: 2,
    melee: M({ damage: 1.1, reach: 0.8, startup: 0.12, comboMax: 1, comboWindow: 0.4, chargeTime: 0.5 },
      { throwReturn: { speed: 34, damageMult: 1.0 }, noCharge: true }, 'chop'),
    air: { damageMult: 1.2 },
  }),

  // ============================= TONFA =======================================
  P('tonfa', 'nightstick', {
    role: 'STANDARD TONFA', gimmick: '3-HIT FLURRY', rangeLabel: 'CLOSE', difficulty: 1,
    melee: M({ damage: 0.9, startup: 0.08, recovery: 0.22, comboMax: 3, comboWindow: 0.55, reach: 0.95, arc: 0.9 },
      undefined, 'punch'),
  }),
  P('tonfa', 'riot', {
    role: 'FORWARD GUARD', gimmick: 'RUSHING STRIKE', rangeLabel: 'REACH', difficulty: 2,
    melee: M({ damage: 1.1, reach: 1.0, startup: 0.16, comboMax: 2, comboWindow: 0.5, knockback: 12 },
      { dash: true, lunge: 5 }, 'smash'),
  }),
  P('tonfa', 'spark', {
    role: 'SPINNING DASH', gimmick: 'ROTATION RUSH', rangeLabel: 'REACH', difficulty: 2,
    melee: M({ damage: 0.85, startup: 0.12, recovery: 0.35, reach: 1.1, arc: 2.2, comboMax: 2 },
      { spinDash: true }, 'spin'),
    air: { damageMult: 1.2 },
  }),
  P('tonfa', 'warden', {
    role: 'MAGNETIC GUARD', gimmick: 'BRACE & WAVE', rangeLabel: 'REACH', difficulty: 3,
    melee: M({ damage: 1.0, reach: 1.0, startup: 0.14, recovery: 0.4, arc: 1.2 },
      { guard: true, counterMult: 1.6, wave: true }, 'smash'),
  }),

  // =========================== WARHAMMER =====================================
  P('warhammer', 'anvil', {
    role: 'STANDARD CHARGE HAMMER', gimmick: 'SHOCKWAVE SLAM', rangeLabel: 'CLOSE', difficulty: 2,
    melee: M({ damage: 1.2 }, undefined, 'smash'),
  }),
  P('warhammer', 'meteor', {
    role: 'STORM TYCOON', gimmick: 'SPIN → TYCOON FALL', rangeLabel: 'CLOSE', difficulty: 3,
    melee: M({ damage: 0.35, reach: 0.6, startup: 0.12, active: 0.1, recovery: 0.4,
        arc: 2.4, comboMax: 2, knockback: 8, launchPower: 12, chargeMult: 1.3, chargeTime: 1.1 },
      { typhoon: {
        spinStart: 0.18, spinTime: 5.0, spinTick: 0.3, spinDamage: 0.5,
        dmgMult: 0.9, spinLaunch: 11,
        slamDamage: 14, slamRadius: 5.2, shockRadius: 9.5,
        directDamage: 60, directRadius: 2.0,
        jumpPower: 13.5, apexScale: 0.4, apexTime: 0.45,
        fumbleCost: 50, fumbleLockout: 5,
      }, noCharge: true }, 'smash'),
    air: { damageMult: 1.1 },
  }),
  P('warhammer', 'seismic', {
    role: 'GROUND WAVE', gimmick: 'DIRECTIONAL WAVE', rangeLabel: 'REACH', difficulty: 2,
    melee: M({ damage: 1.4, reach: 1.25, startup: 0.32, recovery: 0.6, chargeTime: 0.75 },
      { wave: true }, 'smash'),
  }),
  P('warhammer', 'judgment', {
    role: 'POINT JUDGMENT', gimmick: 'FOCUSED STRIKE', rangeLabel: 'LONG', difficulty: 3,
    melee: M({ damage: 1.3, startup: 0.4, recovery: 1.0, reach: 0.9, chargeTime: 1.2, chargeMult: 2.2 },
      { pointStrike: { radius: 4.5, mult: 1.6 } }, 'smash'),
    air: { moveMult: 0.8 },
  }),
]);

// ---- lookups -----------------------------------------------------------------

export const arsenalProfile = (itemId: string): WeaponProfile | undefined =>
  ARSENAL_PROFILES[itemId];

/** All behaviorIds — used by tests to guarantee 64 unique behaviours. */
export const ARSENAL_BEHAVIOR_IDS: string[] = Object.values(ARSENAL_PROFILES).map((p) => p.behaviorId);

/** Validate the profile table against the arsenal item list (dev/test use). */
export function validateArsenalProfiles(items: { id: string; cls: ArsenalClassId }[]): string[] {
  const issues: string[] = [];
  const ids = new Set(items.map((i) => i.id));
  const profIds = new Set(Object.keys(ARSENAL_PROFILES));
  for (const id of ids) if (!profIds.has(id)) issues.push(`missing profile: ${id}`);
  for (const id of profIds) if (!ids.has(id)) issues.push(`orphan profile: ${id}`);
  const behaviors = new Set<string>();
  for (const p of Object.values(ARSENAL_PROFILES)) {
    if (behaviors.has(p.behaviorId)) issues.push(`duplicate behaviorId: ${p.behaviorId}`);
    behaviors.add(p.behaviorId);
  }
  return issues;
}

// ---- stat merge semantics ----------------------------------------------------
// Profile stat fields are NOT raw overrides — each field has a defined merge
// mode so a profile can say `damage: 0.8` meaning "80% of chassis".

const RANGED_MULT = [
  'damage', 'range', 'interval', 'spread', 'projectileSpeed', 'reloadTime',
  'falloff', 'pierce', 'explodeRadius', 'explodeDamage', 'gravity',
  'coolRate',
] as const;
const RANGED_ABS = ['coverage', 'automatic', 'overheatAt', 'heatPerShot', 'coolRate'] as const;

const MELEE_MULT = ['damage', 'reach', 'chargeMult'] as const;
const MELEE_ABS = [
  'startup', 'active', 'recovery', 'comboMax', 'comboWindow', 'arc',
  'knockback', 'launchPower', 'chargeTime',
] as const;

/** Effective melee def for an item: chassis melee params + profile overrides. */
export function effectiveMeleeParams(md: MainWeaponDef, prof: WeaponProfile | null | undefined): MeleeParams | null {
  if (!md.melee) return null;
  const out: MeleeParams = { ...md.melee };
  const s = prof?.melee?.stats;
  if (!s) return out;
  for (const k of MELEE_MULT) {
    const v = s[k as keyof MeleeParams];
    if (typeof v === 'number') (out as unknown as Record<string, number>)[k] = (out[k as keyof MeleeParams] as number) * v;
  }
  for (const k of MELEE_ABS) {
    const v = s[k as keyof MeleeParams];
    if (typeof v === 'number') (out as unknown as Record<string, number>)[k] = v;
  }
  return out;
}

/** Effective ranged params for an item: chassis ranged params + profile
 *  overrides + aerial modifiers when the player is airborne. */
export function effectiveRangedParams(
  md: MainWeaponDef,
  prof: WeaponProfile | null | undefined,
  grounded: boolean,
): RangedParams | null {
  if (!md.ranged) return null;
  const base = md.ranged;
  const s = prof?.ranged?.stats;
  let r: RangedParams = { ...base };
  if (s) {
    for (const k of RANGED_MULT) {
      const v = s[k as keyof RangedParams];
      const bv = base[k as keyof RangedParams];
      if (typeof v === 'number') {
        // multiplier fields fall back to the absolute value when the chassis
        // has no base value (e.g. explodeRadius on weapons that lack it)
        (r as unknown as Record<string, number>)[k] = typeof bv === 'number' ? bv * v : v;
      }
    }
    for (const k of RANGED_ABS) {
      const v = s[k as keyof RangedParams];
      if (typeof v === 'boolean' || typeof v === 'number') {
        (r as unknown as Record<string, unknown>)[k] = v;
      }
    }
    if (typeof s.magSize === 'number') r.magSize = Math.max(1, base.magSize + s.magSize);
  }
  if (!grounded && prof?.air) {
    const a = prof.air;
    if (a.spreadMult) r = { ...r, spread: r.spread * a.spreadMult };
    if (a.damageMult) r = { ...r, damage: r.damage * a.damageMult };
    if (a.speedMult) r = { ...r, projectileSpeed: r.projectileSpeed * a.speedMult };
  }
  return r;
}

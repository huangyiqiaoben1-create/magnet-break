// ---------------------------------------------------------------------------
// MAGNET BREAK — WEAPON OVERHAUL 2.0
// Unified weapon data layer. This file is the SINGLE SOURCE OF TRUTH for
// MAIN (16) and SUB (6) equipment. Combat stats are fixed values shared by
// every player — the armory only changes appearance, never performance.
// ---------------------------------------------------------------------------

import type { AbilityId, WeaponId } from './types';
import type { WeaponDef } from './gameData';

// ---------------------------------------------------------------- MAIN ids

export type RangedMainId =
  | 'vector' | 'smg' | 'carbine' | 'scatter' | 'railgun'
  | 'disc' | 'lobber' | 'flak' | 'resonance' | 'reclaimer';

export type MeleeMainId = 'blade' | 'gauntlets' | 'spear' | 'hammer' | 'scythe' | 'axe';

export type MainWeaponId = RangedMainId | MeleeMainId;

export type SubId = 'repulse' | 'snare' | 'mine' | 'beacon' | 'shield' | 'hook';

/** Everything that can occupy an equipment slot. */
export type EquipId = MainWeaponId | SubId;

export type MainKind = 'ranged' | 'melee';

/** Which projectile family the ranged weapon fires (maps onto ProjectileKind). */
export type MainProjectileKind =
  | 'bolt' | 'pellet' | 'disc' | 'mortar' | 'flak' | 'thrum'
  | 'vortex' | 'charge' | 'tag' | 'carbine' | 'reclaim';

export interface RangedParams {
  /** POWER — damage per hit/pellet/shot */
  damage: number;
  /** RANGE — world distance the shot is effective to */
  range: number;
  /** TEMPO — seconds between trigger pulls (lower = faster) */
  interval: number;
  /** PRECISION — base spread in radians */
  spread: number;
  /** COVERAGE — pellets per shot / burst size / pierce count */
  coverage: number;
  projectileSpeed: number;
  magSize: number;
  reloadTime: number;
  /** automatic fire while held, vs semi per press */
  automatic: boolean;
  /** pellets: damage falloff with distance (0 = none, 1 = full falloff at max range) */
  falloff?: number;
  /** projectile pierce count */
  pierce?: number;
  /** explosion radius (0 = none) */
  explodeRadius?: number;
  explodeDamage?: number;
  /** gravity scale for lobbed projectiles */
  gravity?: number;
  /** heat per shot; overheatThreshold pauses fire until cooled */
  heatPerShot?: number;
  overheatAt?: number;
  coolRate?: number;
}

export interface MeleeParams {
  /** POWER — damage per connecting hit */
  damage: number;
  /** REACH — attack distance in world units */
  reach: number;
  /** STARTUP — seconds from input to hit window */
  startup: number;
  /** active window — seconds the hit test is live */
  active: number;
  /** RECOVERY — seconds of vulnerability after the swing */
  recovery: number;
  /** COMBO — max chained hits before reset; window to chain */
  comboMax: number;
  comboWindow: number;
  /** arc half-angle of the hit sector (radians) */
  arc: number;
  /** knockback impulse applied to victims */
  knockback: number;
  /** heavy: hits send lightweight objects flying harder */
  launchPower: number;
  /** charge attack multiplier on hold */
  chargeMult?: number;
  chargeTime?: number;
}

export interface MainWeaponDef {
  id: MainWeaponId;
  kind: MainKind;
  /** short role tag shown in UI */
  role: string;
  /** one-line description */
  desc: string;
  /** recommended engagement distance label */
  rangeLabel: string;
  /** accent colors [primary, secondary] */
  color: number;
  accent: number;
  /** weapon sfx key into AudioManager.shoot (a legacy chassis id) */
  sfx: WeaponId;
  /** stats for ranged */
  ranged?: RangedParams;
  /** stats for melee */
  melee?: MeleeParams;
  /** behaviour flags consumed by WeaponSystem */
  flags?: {
    /** railgun: hold to charge, release to fire */
    chargeHold?: boolean;
    /** disc: projectile bounces then returns */
    boomerang?: boolean;
    /** lobber: arcing projectile + gravity well on land */
    wellOnLand?: boolean;
    /** flak: proximity airburst into pellets */
    airburst?: boolean;
    /** resonance: hit chains through metal objects */
    resonance?: boolean;
    /** reclaimer: collects scrap, ammo grows with stockpile */
    reclaimer?: boolean;
    /** carbine: 3-round burst per pull */
    burst3?: boolean;
    /** melee: spin attack hits all around */
    spin?: boolean;
    /** melee: dash attack on hold */
    dash?: boolean;
    /** melee: overhead smash with shockwave */
    groundSlam?: boolean;
  };
}

// ------------------------------------------------------------- RANGED MAIN

const R = (p: RangedParams) => p;

export const MAIN_WEAPONS: Record<RangedMainId, MainWeaponDef> = {
  // 01 — all-rounder assault rifle
  vector: {
    id: 'vector', kind: 'ranged', role: 'ASSAUIT RIFLE',
    desc: 'Stable full-auto fire with honest range. The reliable default.',
    rangeLabel: 'MID', color: 0x35e0c8, accent: 0xbdf6ff, sfx: 'coil',
    ranged: R({
      damage: 9, range: 42, interval: 0.105, spread: 0.016,
      coverage: 1, projectileSpeed: 78, magSize: 30, reloadTime: 1.5,
      automatic: true,
    }),
  },
  // 02 — close-range hyper auto
  smg: {
    id: 'smg', kind: 'ranged', role: 'SUBMACHINE GUN',
    desc: 'Very fast light shots that overheat if you hold the trigger too long.',
    rangeLabel: 'CLOSE', color: 0xffb14d, accent: 0xffe9b8, sfx: 'pulse',
    flags: { },
    ranged: R({
      damage: 6, range: 24, interval: 0.062, spread: 0.034,
      coverage: 1, projectileSpeed: 70, magSize: 42, reloadTime: 1.3,
      automatic: true, heatPerShot: 4.2, overheatAt: 100, coolRate: 26,
    }),
  },
  // 03 — precision 3-round burst
  carbine: {
    id: 'carbine', kind: 'ranged', role: 'BURST CARBINE',
    desc: 'One pull fires a tight 3-round burst. Rewards disciplined rhythm.',
    rangeLabel: 'MID-LONG', color: 0x7fd0ff, accent: 0xeaf7ff, sfx: 'coil',
    flags: { burst3: true },
    ranged: R({
      damage: 12, range: 52, interval: 0.42, spread: 0.011,
      coverage: 3, projectileSpeed: 95, magSize: 24, reloadTime: 1.7,
      automatic: false,
    }),
  },
  // 04 — close-range pellet spread
  scatter: {
    id: 'scatter', kind: 'ranged', role: 'SCATTER GUN',
    desc: 'A fan of heavy pellets. Devastating up close, weak far away.',
    rangeLabel: 'CLOSE', color: 0xff7a4d, accent: 0xffd9b0, sfx: 'prism',
    ranged: R({
      damage: 8, range: 17, interval: 0.78, spread: 0.09,
      coverage: 8, projectileSpeed: 66, magSize: 6, reloadTime: 2.1,
      automatic: false, falloff: 1,
    }),
  },
  // 05 — charge sniper with pierce
  railgun: {
    id: 'railgun', kind: 'ranged', role: 'RAIL CHARGER',
    desc: 'Hold to charge, release a piercing rail slug. Slow but huge.',
    rangeLabel: 'LONG', color: 0xb78bff, accent: 0xf0e2ff, sfx: 'rail',
    flags: { chargeHold: true },
    ranged: R({
      damage: 62, range: 95, interval: 1.35, spread: 0.002,
      coverage: 4, projectileSpeed: 190, magSize: 4, reloadTime: 2.2,
      automatic: false, pierce: 3,
    }),
  },
  // 06 — bouncing returning disc
  disc: {
    id: 'disc', kind: 'ranged', role: 'ARC DISC',
    desc: 'A thrown disc that ricochets off surfaces then flies home.',
    rangeLabel: 'MID', color: 0x6ff2c8, accent: 0xd8fff0, sfx: 'arc',
    flags: { boomerang: true },
    ranged: R({
      damage: 26, range: 40, interval: 0.9, spread: 0.008,
      coverage: 1, projectileSpeed: 46, magSize: 3, reloadTime: 1.9,
      automatic: false,
    }),
  },
  // 07 — arcing shell + gravity well
  lobber: {
    id: 'lobber', kind: 'ranged', role: 'GRAVITY LOBBER',
    desc: 'Lobs an energy shell that lands in a pull-field, then bursts.',
    rangeLabel: 'INDIRECT', color: 0x8fb7ff, accent: 0xdfeaff, sfx: 'mortar',
    flags: { wellOnLand: true },
    ranged: R({
      damage: 34, range: 46, interval: 1.6, spread: 0.004,
      coverage: 1, projectileSpeed: 34, magSize: 4, reloadTime: 2.4,
      automatic: false, explodeRadius: 5.5, explodeDamage: 30, gravity: 1.5,
    }),
  },
  // 08 — proximity airburst interceptor
  flak: {
    id: 'flak', kind: 'ranged', role: 'FLAK INTERCEPTOR',
    desc: 'Shells that burst near enemies into a spray of fragments.',
    rangeLabel: 'MID', color: 0xffd24d, accent: 0xfff3c0, sfx: 'flak',
    flags: { airburst: true },
    ranged: R({
      damage: 10, range: 38, interval: 0.9, spread: 0.02,
      coverage: 10, projectileSpeed: 62, magSize: 5, reloadTime: 2.0,
      automatic: false,
    }),
  },
  // 09 — resonance that chains through metal
  resonance: {
    id: 'resonance', kind: 'ranged', role: 'RESONANCE DRIVER',
    desc: 'Energy pulses that travel through metal objects and chain.',
    rangeLabel: 'MID', color: 0xffc94d, accent: 0xfff0c0, sfx: 'thrum',
    flags: { resonance: true },
    ranged: R({
      damage: 16, range: 34, interval: 0.85, spread: 0.014,
      coverage: 1, projectileSpeed: 55, magSize: 5, reloadTime: 1.8,
      automatic: false, explodeRadius: 7, explodeDamage: 22,
    }),
  },
  // 10 — scrap-fed recycler cannon
  reclaimer: {
    id: 'reclaimer', kind: 'ranged', role: 'SCRAP RECLAIMER',
    desc: 'Vacuum loose metal, then fire it back as a heavy slug.',
    rangeLabel: 'MID', color: 0xa8b8c8, accent: 0xffe08a, sfx: 'scrap',
    flags: { reclaimer: true },
    ranged: R({
      damage: 30, range: 40, interval: 1.1, spread: 0.01,
      coverage: 1, projectileSpeed: 72, magSize: 8, reloadTime: 1.6,
      automatic: false,
    }),
  },
};

// ------------------------------------------------------------- MELEE MAIN

const M = (p: MeleeParams) => p;

export const MELEE_WEAPONS: Record<MeleeMainId, MainWeaponDef> = {
  // 11 — fast 3-hit blade combo
  blade: {
    id: 'blade', kind: 'melee', role: 'ENERGY BLADE',
    desc: 'A quick 3-hit saber combo. Slash, return slash, then a thrust.',
    rangeLabel: 'CLOSE', color: 0x9bf6ff, accent: 0xffffff, sfx: 'hammer',
    melee: M({
      damage: 16, reach: 3.4, startup: 0.09, active: 0.12, recovery: 0.24,
      comboMax: 3, comboWindow: 0.55, arc: 1.15, knockback: 5, launchPower: 6,
    }),
  },
  // 12 — rapid punches
  gauntlets: {
    id: 'gauntlets', kind: 'melee', role: 'IMPACT GAUNTLETS',
    desc: 'Fast alternating punches. Last hit of a chain knocks back hard.',
    rangeLabel: 'CLOSE', color: 0xffa42e, accent: 0xffd9a0, sfx: 'hammer',
    melee: M({
      damage: 9, reach: 2.3, startup: 0.05, active: 0.09, recovery: 0.16,
      comboMax: 4, comboWindow: 0.5, arc: 0.8, knockback: 4, launchPower: 5,
    }),
  },
  // 13 — long thrust + dash
  spear: {
    id: 'spear', kind: 'melee', role: 'FLUX SPEAR',
    desc: 'Long precise thrusts. Hold to dash forward and impale.',
    rangeLabel: 'REACH', color: 0x6fd8ff, accent: 0xe8fbff, sfx: 'hammer',
    flags: { dash: true },
    melee: M({
      damage: 24, reach: 4.6, startup: 0.14, active: 0.14, recovery: 0.34,
      comboMax: 2, comboWindow: 0.6, arc: 0.35, knockback: 7, launchPower: 7,
      chargeMult: 1.8, chargeTime: 0.55,
    }),
  },
  // 14 — heavy overhead + slam
  hammer: {
    id: 'hammer', kind: 'melee', role: 'MAG HAMMER',
    desc: 'Slow, huge swings. Hold to charge a ground-slam shockwave.',
    rangeLabel: 'CLOSE', color: 0xff6b6b, accent: 0xffd0d0, sfx: 'hammer',
    flags: { groundSlam: true },
    melee: M({
      damage: 42, reach: 3.6, startup: 0.3, active: 0.16, recovery: 0.55,
      comboMax: 2, comboWindow: 0.8, arc: 1.5, knockback: 12, launchPower: 16,
      chargeMult: 2.0, chargeTime: 0.8,
    }),
  },
  // 15 — wide spin sweep
  scythe: {
    id: 'scythe', kind: 'melee', role: 'ORBIT SCYTHE',
    desc: 'A huge spinning sweep that hits everything around you.',
    rangeLabel: 'CLOSE', color: 0xc58bff, accent: 0xefe0ff, sfx: 'hammer',
    flags: { spin: true },
    melee: M({
      damage: 22, reach: 4.2, startup: 0.22, active: 0.3, recovery: 0.6,
      comboMax: 1, comboWindow: 0.4, arc: Math.PI * 2, knockback: 9, launchPower: 12,
    }),
  },
  // 16 — armor breaker
  axe: {
    id: 'axe', kind: 'melee', role: 'BREAKER AXE',
    desc: 'Slow heavy chops that crush shields and send foes flying.',
    rangeLabel: 'CLOSE', color: 0xff8a5c, accent: 0xffe0c8, sfx: 'hammer',
    melee: M({
      damage: 48, reach: 3.8, startup: 0.34, active: 0.14, recovery: 0.62,
      comboMax: 2, comboWindow: 0.85, arc: 1.3, knockback: 14, launchPower: 18,
      chargeMult: 1.6, chargeTime: 0.7,
    }),
  },
};

export const MAIN_LIST: MainWeaponDef[] = [
  MAIN_WEAPONS.vector, MAIN_WEAPONS.smg, MAIN_WEAPONS.carbine, MAIN_WEAPONS.scatter,
  MAIN_WEAPONS.railgun, MAIN_WEAPONS.disc, MAIN_WEAPONS.lobber, MAIN_WEAPONS.flak,
  MAIN_WEAPONS.resonance, MAIN_WEAPONS.reclaimer,
  MELEE_WEAPONS.blade, MELEE_WEAPONS.gauntlets, MELEE_WEAPONS.spear,
  MELEE_WEAPONS.hammer, MELEE_WEAPONS.scythe, MELEE_WEAPONS.axe,
];

export const mainDef = (id: MainWeaponId): MainWeaponDef =>
  MAIN_WEAPONS[id as RangedMainId] ?? MELEE_WEAPONS[id as MeleeMainId];

export const isMainId = (id: string): id is MainWeaponId =>
  id in MAIN_WEAPONS || id in MELEE_WEAPONS;

export const isMeleeId = (id: string): id is MeleeMainId => id in MELEE_WEAPONS;

// ---------------------------------------------------------------- SUB GADGETS

export interface SubParams {
  /** EFFECT — strength of the gadget's effect */
  power: number;
  /** RANGE — how far it reaches / how far you can throw it */
  range: number;
  /** AREA — radius of effect */
  area: number;
  /** DURATION — seconds the effect persists (0 = instant) */
  duration: number;
  /** RECHARGE — seconds before it can be used again */
  recharge: number;
  /** charges carried into a match */
  charges: number;
}

export interface SubDef {
  id: SubId;
  name: string;
  desc: string;
  /** how it is delivered */
  delivery: 'throw' | 'place' | 'instant' | 'beam';
  color: number;
  accent: number;
  sfx: WeaponId;
  params: SubParams;
}

export const SUB_GADGETS: Record<SubId, SubDef> = {
  repulse: {
    id: 'repulse', name: 'REPULSE GRENADE',
    desc: 'Thrown magnet-charge. Blasts enemies back and scatters metal.',
    delivery: 'throw', color: 0xff5c5c, accent: 0xffd0d0, sfx: 'vortex',
    params: { power: 26, range: 26, area: 6.5, duration: 0, recharge: 9, charges: 2 },
  },
  snare: {
    id: 'snare', name: 'GRAVITY SNARE',
    desc: 'Lobs a gravity trap that slows and drags enemies inside.',
    delivery: 'throw', color: 0x9b8cff, accent: 0xe4ddff, sfx: 'vortex',
    params: { power: 8, range: 24, area: 5.5, duration: 4, recharge: 12, charges: 2 },
  },
  mine: {
    id: 'mine', name: 'MAGNETIC MINE',
    desc: 'Plants an armed mine on the spot. Visible to everyone.',
    delivery: 'place', color: 0xffa42e, accent: 0xffe6b8, sfx: 'kickback',
    params: { power: 55, range: 0, area: 4.2, duration: 30, recharge: 11, charges: 3 },
  },
  beacon: {
    id: 'beacon', name: 'SENSOR BEACON',
    desc: 'Deploys a scanner that reveals nearby enemies to your team.',
    delivery: 'place', color: 0x4dc8ff, accent: 0xd8f4ff, sfx: 'anchor',
    params: { power: 0, range: 0, area: 14, duration: 7, recharge: 14, charges: 2 },
  },
  shield: {
    id: 'shield', name: 'SHIELD EMITTER',
    desc: 'Projects a small frontal barrier with its own durability.',
    delivery: 'instant', color: 0x4dffa8, accent: 0xd8fff0, sfx: 'anchor',
    params: { power: 90, range: 0, area: 0, duration: 6, recharge: 13, charges: 2 },
  },
  hook: {
    id: 'hook', name: 'TETHER HOOK',
    desc: 'Fires a grapple that yanks you toward metal or a foe.',
    delivery: 'beam', color: 0x6fd8ff, accent: 0xffffff, sfx: 'tether',
    params: { power: 0, range: 30, area: 0, duration: 0, recharge: 8, charges: 2 },
  },
};

export const SUB_LIST: SubDef[] = [
  SUB_GADGETS.repulse, SUB_GADGETS.snare, SUB_GADGETS.mine,
  SUB_GADGETS.beacon, SUB_GADGETS.shield, SUB_GADGETS.hook,
];

export const subDef = (id: SubId): SubDef => SUB_GADGETS[id];

export const isSubId = (id: string): id is SubId => id in SUB_GADGETS;

// ------------------------------------------------------------- SPECIAL
// SPECIAL reuses the existing 8-ability AbilitySystem. This table only adds
// display metadata for the new loadout UI; ABILITIES in gameData.ts remains
// the source of truth for charge cost / duration / effects.

export interface SpecialInfo {
  id: AbilityId;
  name: string;
  role: string;
  desc: string;
  color: number;
}

export const SPECIALS: SpecialInfo[] = [
  { id: 'overload', name: 'MAGNETIC OVERLOAD', role: 'AOE BURST', desc: 'Detonates a radial magnet-blast around you.', color: 0x2fe6ff },
  { id: 'dome', name: 'VECTOR DOME', role: 'DEFENSE', desc: 'Projects a dome that blocks enemy fire.', color: 0x4dffa8 },
  { id: 'well', name: 'GRAVITY WELL', role: 'CONTROL', desc: 'Pulls enemies and metal into a crushing point.', color: 0x9b8cff },
  { id: 'sling', name: 'MAG SLING', role: 'MOBILITY', desc: 'Launches you toward your aim point.', color: 0xffa42e },
  { id: 'armor', name: 'ORBITAL ARMOR', role: 'DEFENSE', desc: 'Orbiting plates that each block one hit.', color: 0xffd24d },
  { id: 'polarity', name: 'POLARITY SHIFT', role: 'FIELD', desc: 'Reverses magnet polarity in a wide area.', color: 0xff5c8a },
  { id: 'network', name: 'ANCHOR NETWORK', role: 'ZONE', desc: 'Links anchors into a slowing damage field.', color: 0x6fd8ff },
  { id: 'overdrive', name: 'FLUX OVERDRIVE', role: 'BUFF', desc: 'Overclocks weapons and movement for a burst.', color: 0xbdf6ff },
];

export const specialById = (id: AbilityId): SpecialInfo =>
  SPECIALS.find((s) => s.id === id) ?? SPECIALS[0];

// ------------------------------------------------------------- MIGRATION
// Old chassis WeaponId → new MAIN id. The 15 legacy chassis map onto the
// closest new weapon; the 64 arsenal items keep their skins via this table.

export const LEGACY_TO_MAIN: Record<string, EquipId> = {
  coil: 'vector',
  pulse: 'smg',
  arc: 'disc',
  rail: 'railgun',
  scrap: 'reclaimer',
  prism: 'scatter',
  mortar: 'lobber',
  flak: 'flak',
  thrum: 'resonance',
  tagger: 'vector',   // polarity tag folded into vector sidearm behaviour
  vortex: 'lobber',
  kickback: 'mine',   // planted charges → SUB mine
  hammer: 'hammer',
  tether: 'hook',     // tether lance → SUB hook
  anchor: 'beacon',   // anchor network → SUB beacon
};

/** Map a legacy chassis/sub WeaponId to its new equipment id. */
export const migrateEquipId = (legacy: string): EquipId => {
  if (isMainId(legacy) || isSubId(legacy)) return legacy as EquipId;
  const m = LEGACY_TO_MAIN[legacy];
  return m ?? 'vector';
};

/** Is this id a MAIN weapon (ranged or melee)? */
export const isMainWeapon = (id: string): id is MainWeaponId => isMainId(id);

/** Migrate any legacy/new id to a MAIN weapon id (falls back to 'vector'). */
export const migrateMainId = (legacy: string): MainWeaponId => {
  const e = migrateEquipId(legacy);
  return isMainId(e) ? e : 'vector';
};

/** Migrate any legacy/new id to a SUB gadget id (falls back to 'repulse'). */
export const migrateSubId = (legacy: string): SubId => {
  const e = migrateEquipId(legacy);
  if (isSubId(e)) return e;
  // melee/ranged chassis used as a "secondary" become the closest gadget
  const table: Record<string, SubId> = {
    hammer: 'mine', scythe: 'snare', axe: 'repulse', spear: 'hook',
    blade: 'repulse', gauntlets: 'shield',
    mortar: 'snare', vortex: 'snare', kickback: 'mine', anchor: 'beacon',
    tether: 'hook', tagger: 'beacon', flak: 'repulse', thrum: 'beacon',
  };
  return table[e] ?? 'repulse';
};

// ------------------------------------------------- WeaponDef bridge
// Synthesizes a legacy-shaped WeaponDef from the v2 data so existing systems
// (WeaponSystem helpers, UI stat bars, net sync) keep working during the
// transition. v2 fields remain authoritative for the new attack logic.

const statBar = (v: number): number => Math.max(1, Math.min(5, Math.round(v)));

export function mainToWeaponDef(d: MainWeaponDef): WeaponDef {
  if (d.kind === 'melee' && d.melee) {
    const m = d.melee;
    return {
      id: d.id as WeaponId,
      name: d.id.toUpperCase().replace(/([A-Z])/g, ' $1').trim(),
      jp: '',
      role: d.role,
      desc: d.desc,
      alt: '',
      damage: m.damage,
      fireRate: m.startup + m.active + m.recovery,
      magSize: 0,
      reloadTime: 0,
      range: m.reach,
      projectileSpeed: 0,
      spread: 0,
      pellets: 0,
      automatic: false,
      color: d.color,
      accent: d.accent,
      stats: [statBar(m.damage / 10), statBar(m.reach), statBar(5 - m.recovery * 4), statBar(m.comboMax)],
    };
  }
  const r = d.ranged!;
  return {
    id: d.id as WeaponId,
    name: d.id.toUpperCase(),
    jp: '',
    role: d.role,
    desc: d.desc,
    alt: '',
    damage: r.damage,
    fireRate: r.interval,
    magSize: r.magSize,
    reloadTime: r.reloadTime,
    range: r.range,
    projectileSpeed: r.projectileSpeed,
    spread: r.spread,
    pellets: r.coverage,
    automatic: r.automatic,
    color: d.color,
    accent: d.accent,
    stats: [statBar(r.damage / 8), statBar(r.range / 20), statBar(1 / Math.max(0.05, r.interval) / 4), statBar(1 / Math.max(0.001, r.spread) / 30)],
    heat: r.heatPerShot ? { max: r.overheatAt ?? 100, perShot: r.heatPerShot, coolRate: r.coolRate ?? 20, coolDelay: 0.4 } : undefined,
    charge: d.flags?.chargeHold ? { time: 1.1, damage: r.damage * 1.8, speed: r.projectileSpeed * 1.4 } : undefined,
  };
}

export function subToWeaponDef(d: SubDef): WeaponDef {
  return {
    id: d.id as WeaponId,
    name: d.name,
    jp: '',
    role: 'SUB GADGET',
    desc: d.desc,
    alt: '',
    damage: d.params.power,
    fireRate: d.params.recharge,
    magSize: d.params.charges,
    reloadTime: 0,
    range: d.params.range,
    projectileSpeed: 30,
    spread: 0,
    pellets: 0,
    automatic: false,
    color: d.color,
    accent: d.accent,
    stats: [statBar(d.params.power / 15), statBar(d.params.range / 8), statBar(5 - d.params.recharge / 4), statBar(d.params.area / 2)],
  };
}

export const ALL_EQUIP_DEFS: WeaponDef[] = [
  ...MAIN_LIST.map(mainToWeaponDef),
  ...SUB_LIST.map(subToWeaponDef),
];

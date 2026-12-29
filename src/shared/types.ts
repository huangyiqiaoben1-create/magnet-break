// ---------------------------------------------------------------------------
// MAGNET BREAK — shared type definitions
// ---------------------------------------------------------------------------

export type Team = 0 | 1;

export const TEAM_CYAN = 0;
export const TEAM_AMBER = 1;

export type WeightClass = 'light' | 'medium' | 'heavy';

import type { EquipId } from './weapons';

export type WeaponId =
  // WEAPON OVERHAUL 2.0 — MAIN (16) + SUB (6) equipment ids
  | EquipId
  // legacy chassis ids (kept for save-data migration & old arsenal items)
  | 'coil'
  | 'pulse'
  | 'arc'
  | 'rail'
  | 'scrap'
  | 'tether'
  | 'anchor'
  | 'hammer'
  | 'prism'
  | 'mortar'
  | 'flak'
  | 'thrum'
  | 'tagger'
  | 'vortex'
  | 'kickback';

/** Multipliers derived from armory weapon params (all ~1.0 at neutral). */
export interface WeaponCombatMods {
  /** damage multiplier */
  damage: number;
  /** fire-interval multiplier (<1 = faster) */
  interval: number;
  /** range multiplier */
  range: number;
  /** spread multiplier (<1 = tighter) */
  spread: number;
  /** projectile speed multiplier */
  projSpeed: number;
  /** reload-time multiplier (<1 = faster) */
  reload: number;
}

/** Absolute stat block that overrides the numeric fields of a chassis WeaponDef.
 *  Used by the BATTLE EVOLUTION arsenal (64 individual weapons). */
export interface WeaponStatBlock {
  damage: number;
  fireRate: number;
  magSize: number;
  reloadTime: number;
  range: number;
  projectileSpeed: number;
  spread: number;
  pellets: number;
  automatic: boolean;
}

export type AbilityId =
  | 'overload'
  | 'dome'
  | 'well'
  | 'sling'
  | 'armor'
  | 'polarity'
  | 'network'
  | 'overdrive';

/** BATTLE ROYALE consumable item kinds (inventory bag slots). */
export const BR_ITEM_KINDS = ['medkit', 'shield', 'bomb'] as const;
export type BrItemKind = (typeof BR_ITEM_KINDS)[number];

export type ModeId = 'relay' | 'fluxfront' | 'duel' | 'taiman' | 'circuit' | 'mega' | 'free' | 'chase' | 'training' | 'sandbox' | 'convoy' | 'titan' | 'dominion' | 'story' | 'rush' | 'survival' | 'trial' | 'base' | 'battleroyale' | 'city';

/** BUILD LAB test modes (run inside a sandbox match; never affect saved weapon data). */
export type LabTestId = 'free' | 'damage' | 'trajectory' | 'magnet' | 'tuning' | 'compare';

export type MapId =
  | 'skyline' | 'factory' | 'ocean' | 'plaza' | 'summit' | 'ironharbor' | 'vanta' | 'frostline' | 'foundry'
  | 'terraces' | 'clockwork' | 'glasshouse' | 'bazaar' | 'reactor' | 'canyon' | 'tidal' | 'metro' | 'monolith' | 'helios' | 'abyss' | 'fluxfield' | 'battleroyale' | 'citycore' | 'custom';

export type Difficulty = 'easy' | 'normal' | 'hard' | 'expert';

export type QualityLevel = 'low' | 'medium' | 'high' | 'ultra' | 'boost';

export type Language = 'ja' | 'en';

export type MagnetMode = 'attract' | 'repel' | 'rotate';

export type MagObjectType =
  | 'crate'
  | 'plate'
  | 'platform'
  | 'debris'
  | 'panel'
  | 'core'
  | 'beam'
  | 'dome';

export interface MagObjectSpec {
  type: MagObjectType;
  weight: WeightClass;
  /** Position of the object's centre in world space. */
  position: [number, number, number];
  /** Rotation around Y in radians (plus optional full euler). */
  rotationY?: number;
  /** Half extents of the box collider & visual bounds. */
  half: [number, number, number];
  /** If set, the object is fixed at start (e.g. anchored scenery). */
  fixed?: boolean;
  /** Colour override (hex). */
  color?: number;
  /** Custom mass override (kg). */
  mass?: number;
  /** Per-object magnetic response multiplier. */
  response?: number;
  /** Label shown when targeted. */
  label?: string;
  /** Whether it can be broken into debris (breakable panel). */
  breakable?: boolean;
  hp?: number;
}

export interface RailSpec {
  a: [number, number, number];
  b: [number, number, number];
}

/** Sampled runtime form of a continuous rail path (Catmull-Rom spline through
 *  the stage's control points). `pts`/`tan` are arc-length resampled so the
 *  visual mesh and the ride logic share one identical path. */
export interface RailPathRuntime {
  /** Sample points along the rail line (world units), ~0.8 m spacing. */
  pts: [number, number, number][];
  /** Unit tangents at each sample (direction of travel at s = cum[i]). */
  tan: [number, number, number][];
  /** Cumulative arc length at each sample. */
  cum: number[];
  /** Total path length. */
  length: number;
  /** Ride speed (world units / second). */
  speed: number;
  /** Preferred travel direction flag (cosmetic / boarding hint). */
  reverse: boolean;
  /** Rail type id (RAIL_TYPES) — drives visual style. */
  railType: string;
  /** Max banking angle (radians) applied while riding curves. */
  bank: number;
  /** Auto-resolved continuations: index of the path whose start sits near
   *  this path's end (-1 = none). Riding off the end transfers seamlessly —
   *  this is how Y/T junctions and merges work. */
  linkEnd: number;
  /** Same, for riding backwards off the start. */
  linkStart: number;
}

export interface GoalSpec {
  /** Team that DEFENDS this goal. The other team scores here. */
  team: Team;
  center: [number, number, number];
  half: [number, number, number];
}

export interface SpawnPoint {
  pos: [number, number, number];
  yaw: number;
  team: Team | 'any';
}

export interface ConnectPoint {
  pos: [number, number, number];
  yaw?: number;
  radius?: number;
  occupiedBy?: number | null;
}

/** Environmental hazard volume authored by a map (world-space AABB, already scaled). */
export interface MapHazard {
  min: [number, number, number];
  max: [number, number, number];
  /** damage = dps, push = accel along dir, launch = upward boost, slow = velocity damp. */
  kind: 'damage' | 'push' | 'launch' | 'slow';
  /** dps / accel magnitude / launch speed / slow factor per second. */
  amount: number;
  dir?: [number, number, number];
  label: string;
  /** Cycle: active while (time + offset) % period < period * duty. Omit for always-on. */
  period?: number;
  duty?: number;
  offset?: number;
}

import type { RevivalLayout } from './revival';

export interface MapBuildResult {
  spawns: SpawnPoint[];
  respawns: SpawnPoint[];
  goals: GoalSpec[];
  coreSpawn: [number, number, number] | null;
  rails: RailSpec[];
  /** Continuous spline rail courses (STAGE CREATOR rail path builder). */
  railPaths?: RailPathRuntime[];
  anchors: ConnectPoint[];
  magnetSpecs: MagObjectSpec[];
  killY: number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  sunDir: [number, number, number];
  ambientColor: number;
  sunColor: number;
  fogColor: number;
  fogDensity: number;
  skyTop: number;
  skyBottom: number;
  accentColor: number;
  /** Uniform arena scale applied by the map builder. */
  scale: number;
  /** Environmental hazard volumes evaluated by the match simulation. */
  hazards?: MapHazard[];
  /** REVIVAL RAIL SYSTEM: side revival points + 3 straight rails per side (world units). */
  revival?: RevivalLayout;
  /** Sampled spline backing for revival rails on custom stages:
   *  [side 0|1][slot 0|1|2] → runtime curve, null = straight a→b rail. */
  revivalRuntimes?: (RailPathRuntime | null)[][];
  /** BATTLE ROYALE: descent drop points. `a` is up in the shared sky bundle,
   *  `b` is the ground target; `pos` is the landing spot (world units). */
  dropPoints?: { pos: [number, number, number]; a: [number, number, number]; b: [number, number, number] }[];
  /** BATTLE ROYALE: loot chest positions (world units). */
  chests?: [number, number, number][];
  update?: (dt: number, elapsed: number) => void;
}

export interface MatchConfig {
  mode: ModeId;
  map: MapId;
  /** STAGE CREATOR: embedded custom stage definition (map === 'custom'). */
  customStage?: import('./stage').CustomStageDefinition;
  weapon: WeaponId;
  secondary: WeaponId;
  ability: AbilityId;
  /** Armory-derived stat modifiers keyed by chassis WeaponId (local player only). */
  weaponMods?: Partial<Record<WeaponId, WeaponCombatMods>>;
  /** Armory skin/forge glow colours keyed by chassis WeaponId (local player only). */
  weaponAccents?: Partial<Record<WeaponId, number>>;
  /** BATTLE EVOLUTION arsenal picks (item ids + skin ids). */
  arsenal?: {
    main: string;
    sub: string;
    mainSkin?: string;
    subSkin?: string;
    /** WEAPON OVERHAUL 2.0: explicit SUB gadget id (repulse/snare/mine/beacon/shield/hook). */
    subGear?: string;
  };
  /** BATTLE EVOLUTION arsenal: absolute stat overrides keyed by chassis WeaponId. */
  weaponStats?: Partial<Record<WeaponId, WeaponStatBlock>>;
  /** BATTLE EVOLUTION arsenal: display name per chassis slot (HUD/scoreboard). */
  weaponLabels?: Partial<Record<WeaponId, string>>;
  /** Armory character style picks (cosmetic only). */
  characterStyle?: { helmet: number; visor: number; suitAccent: number; backUnit: number };
  /** Movement-speed multiplier from equipped TACTICAL gear (local player only). */
  gearSpeedMult?: number;
  difficulty: Difficulty;
  teamSize?: number;
  /** Player display name. */
  name?: string;
  /** Time limit override in seconds. */
  timeLimit?: number;
  /** Score limit override. */
  scoreLimit?: number;
  /** Touch / aim assist strength 0..1. */
  aimAssist?: number;
  /** Cosmetic colours */
  primaryColor?: number;
  secondaryColor?: number;
  emblem?: string;
  /** Present when this match is the host-authoritative side of an online room. */
  online?: {
    /** Peer id of the host (the local player). */
    hostKey: string;
    /** Team of the local (host) player. */
    team: Team;
    /** Remote human guests; bots fill the remaining seats when fillBots is not false. */
    seats: import('./net').NetSeatInfo[];
    /** Whether bots fill empty seats (default true). */
    fillBots?: boolean;
  };
  /** BATTLE ROYALE descriptor (mode === 'battleroyale'). */
  battle?: {
    /** Roster size chosen by the host (29..99). */
    maxPlayers: number;
    /** CPU bot count (default maxPlayers - 9). Human seats = maxPlayers - cpu. */
    cpu?: number;
    /** Two-team battle royale instead of free-for-all. */
    teams?: boolean;
  };
  /** BUILD LAB session descriptor. When present the match runs as a weapon test range:
   *  shot/hit/damage telemetry is recorded and the lab overlay is shown. */
  lab?: {
    test: LabTestId;
    /** Display names of the armory weapons under test (slot 1 / slot 2). */
    weaponLabel?: string;
    compareLabel?: string;
  };
  /** ZERO CURRENT campaign stage descriptor (mode === 'story'). */
  story?: {
    /** StoryStageDef.id from shared/story.ts */
    stage: string;
    /** NEW GAME+ — denser spawns and reinforced bosses (unlocked by an ending) */
    ng?: boolean;
  };
  /** Per-stage atmosphere override (story mode region palettes). Any field
   *  left undefined falls back to the map's own theme. */
  atmo?: {
    fogColor?: number;
    fogDensity?: number;
    skyTop?: number;
    skyBottom?: number;
    ambientColor?: number;
    accentColor?: number;
  };
}

export interface Profile {
  name: string;
  level: number;
  xp: number;
  credits: number;
  matches: number;
  wins: number;
  kills: number;
  deaths: number;
  assists: number;
  objectiveScore: number;
  magnetOps: number;
  primaryColor: number;
  secondaryColor: number;
  emblem: number;
  unlocked: string[];
  unseen: string[];
}

export interface Settings {
  // Video
  quality: QualityLevel;
  fov: number;
  fpsLimit: number;
  shadows: boolean;
  particles: number; // multiplier 0.25..1.5
  drawDistance: number;
  cameraShake: boolean;
  bloom: boolean;
  motionBlur: boolean;
  resolutionScale: number;
  // Control
  mouseSensitivity: number;
  touchSensitivity: number;
  gyroEnabled: boolean;
  gyroSensitivity: number;
  aimAssist: number;
  invertY: boolean;
  handedness: 'right' | 'left';
  /** auto = detect touch devices, on = always show touch controls (mobile mode), off = never. */
  touchMode: 'auto' | 'on' | 'off';
  touchButtonScale: number;
  touchButtonOpacity: number;
  /** Mobile: turn the FIRE button into a stick-style pad — hold to fire, drag to aim. */
  touchFireStick: boolean;
  /** Touch layout preset: two-thumb (default), three-finger or claw (adds aim stick). */
  touchPreset?: 'two-thumb' | 'three-finger' | 'claw';
  /** Move stick behaviour: fixed anchor or floating (appears under the thumb). */
  stickType?: 'fixed' | 'floating';
  /** Action names hidden from the touch UI (set via the layout editor). */
  touchHidden?: string[];
  /** Vibration feedback on touch button presses (mobile haptics). */
  touchHaptics?: boolean;
  /** User-repositioned touch buttons, keyed by action name. x/y are fractions (0..1) of the safe area. */
  touchLayout?: Record<string, { x: number; y: number }>;
  bindings: Record<string, string>;
  // Audio
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  uiVolume: number;
  // Game
  defaultView: 'third' | 'first';
  cameraDistance: number;
  cameraShoulder: number;
  /** Killer cam + death spectate cinematics on death. */
  deathCams: boolean;
  crosshairColor: string;
  colorblind: boolean;
  showFps: boolean;
  /** Accessibility: shorten/simplify cinematics and decorative UI motion. */
  reduceMotion: boolean;
  showDamageNumbers: boolean;
  crossPlay: boolean;
  /** Timed arena events (MAGNET SURGE / FLUX SURGE / OVERDRIVE / drops) in competitive matches. */
  arenaEvents: boolean;
  /** UI language (日本語 / English). Persisted with settings. */
  language: Language;
  /** WILDSHIFT world streaming detail: 'full' loads a wide radius, 'near' only keeps chunks around the player. */
  wildDetail: 'full' | 'near';
}

export interface HudSnapshot {
  hp: number;
  maxHp: number;
  energy: number;
  ability: number;
  abilityActive: number;
  weapon: WeaponId;
  secondary: WeaponId;
  /** BATTLE EVOLUTION: individual arsenal weapon name for the active slot. */
  weaponLabel?: string;
  /** BATTLE EVOLUTION: arsenal name of the inactive slot (shown as [2] sub). */
  subLabel?: string;
  ammo: number;
  maxAmmo: number;
  reloadProgress: number; // 0..1 (1 = ready)
  heat: number;
  overheated: boolean;
  score: [number, number];
  myTeam: Team;
  timeLeft: number;
  overtime: boolean;
  modeLabel: string;
  objective: string;
  alive: boolean;
  respawn: number;
  invuln: number;
  view: 'third' | 'first';
  targetName: string | null;
  targetWeight: WeightClass | null;
  canCombine: boolean;
  magnetMode: MagnetMode;
  charge: number; // weapon charge 0..1
  fps: number;
  ping: number;
  targetDist: number;
  /** REVIVAL RAIL: local player's revival pipeline state for the HUD overlay. */
  revival?: {
    /** REVIVAL_PHASE code (1 prep, 2 select, 3 rail, 4 exit, 5 materialize). */
    phase: number;
    /** 0 = left revival point, 1 = right. */
    side: number;
    /** highlighted rail index 0..2 while phase === 2. */
    select: number;
    /** seconds until the rail choice auto-confirms (phase === 2). */
    autoLeft: number;
  } | null;
}

export interface ScoreEntry {
  id: number;
  name: string;
  team: Team;
  isSelf: boolean;
  kills: number;
  deaths: number;
  assists: number;
  score: number;
  weapon: WeaponId;
  ability: AbilityId;
  alive: boolean;
  respawn: number;
  /** BATTLE ROYALE final placement (1 = winner). */
  place?: number;
}

export interface KillEvent {
  killer: string;
  victim: string;
  killerTeam: Team;
  victimTeam: Team;
  weapon: string;
  t: number;
}

export interface MatchResult {
  mode: ModeId;
  map: MapId;
  win: boolean;
  draw: boolean;
  score: [number, number];
  duration: number;
  kills: number;
  deaths: number;
  assists: number;
  objective: number;
  magnetOps: number;
  xpGained: number;
  creditsGained: number;
  levelBefore: number;
  levelAfter: number;
  scoreboard: ScoreEntry[];
  unlocked: string[];
  mvp: string;
  /** ZERO CURRENT campaign outcome (mode === 'story'). */
  story?: StoryResultPayload;
  /** SURVIVAL ARENA waves cleared / BOSS RUSH commanders downed. */
  challenge?: number;
}

export interface StoryResultPayload {
  stage: string;
  clear: boolean;
  /** clear time in seconds */
  time: number;
  rank: 'S' | 'A' | 'B' | 'C';
  /** total pickups collected this run */
  collectibles: number;
  pickups: { archive: number; flux: number; emblem: boolean };
}

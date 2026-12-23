// ---------------------------------------------------------------------------
// MAGNET BREAK — tuning constants. All units are metres / seconds / kilograms.
// ---------------------------------------------------------------------------

export const FIXED_DT = 1 / 60;
export const MAX_SUBSTEPS = 3;

export const COLORS = {
  cyan: 0x2fe6ff,
  cyanDim: 0x0d7f95,
  amber: 0xffa42e,
  amberDim: 0x9a5a10,
  purple: 0x9b5cff,
  pink: 0xff4d8d,
  green: 0x4dffa8,
  red: 0xff3b55,
  white: 0xf2fbff,
  dark: 0x081421,
  steel: 0x8fa6b8,
  deepBlue: 0x0a1c33,
} as const;

export const TEAM_INFO = [
  { name: 'CYAN CIRCUIT', short: 'CYN', color: 0x2fe6ff, css: '#2fe6ff', dark: 0x0a6d80 },
  { name: 'AMBER VECTOR', short: 'AMB', color: 0xffa42e, css: '#ffa42e', dark: 0x8a5310 },
] as const;

export const PLAYER = {
  radius: 0.42,
  halfHeight: 0.52,
  height: 1.88,
  eyeHeight: 1.62,
  // BATTLE EVOLUTION movement tuning: slower ground speed for aim-heavy play,
  // floatier jumps, restrained air control (~35% of ground responsiveness).
  walkSpeed: 4.9,
  sprintSpeed: 7.1,
  groundAccel: 62,
  airAccel: 16,
  groundFriction: 11,
  jumpSpeed: 7.8,
  gravity: -21,
  maxFallSpeed: -38,
  dashSpeed: 19,
  dashDuration: 0.16,
  dashCooldown: 1.2,
  slideSpeed: 13,
  slideDuration: 0.65,
  slideCooldown: 1.1,
  maxHealth: 100,
  regenDelay: 6.0,
  regenRate: 15,
  respawnTime: 4.0,
  spawnProtection: 2.2,
  stepHeight: 0.52,
  wallClingSpeed: 7,
  railRideSpeed: 24,
  magDashSpeed: 26,
  magDashCost: 14,
  magDashRange: 24,
};

export const MAGNET = {
  maxEnergy: 100,
  regen: 21,
  regenDelay: 0.55,
  range: 16,
  coneCos: 0.965,
  holdDistance: 2.4,
  holdHeight: 0.55,
  anchorCost: 22,
  anchorDuration: 6,
  combineCost: 18,
  grabCost: 4,
  drain: { light: 10, medium: 17, heavy: 27 },
  force: { light: 215, medium: 430, heavy: 780 },
  maxSpeed: { light: 23, medium: 13, heavy: 8 },
  torque: { light: 9, medium: 24, heavy: 58 },
  mass: { light: 4, medium: 14, heavy: 40 },
  response: { light: 1, medium: 0.86, heavy: 0.66 },
  throwImpulse: { light: 190, medium: 330, heavy: 540 },
};

export const ABILITY = {
  max: 100,
  passiveGain: 1.6,
  damageGain: 0.42,
  supportGain: 0.55,
  objectiveGain: 4,
  magnetGain: 0.9,
  damageBlockedGain: 0.25,
};

export const PROJECTILE = {
  maxAlive: 180,
  gravity: -8,
  radius: 0.12,
};

export const BOT_NAMES = [
  'VECTOR',
  'ION',
  'HELIX',
  'NOVA',
  'KILO',
  'ARC',
  'FLUX',
  'TALON',
  'ORBIT',
  'PULSE',
  'SLATE',
  'ZERO',
  'RIFT',
  'ECHO',
  'NEXUS',
  'VOLT',
  'DRIFT',
  'PRISM',
  'ATLAS',
  'QUARK',
  'CINDER',
  'HALO',
  'MAGNETAR',
  'SPARK',
];

export const DIFFICULTY_INFO = {
  easy: { label: 'EASY', reaction: 0.72, aimError: 5.4, fireDiscipline: 0.36, magnetUse: 0.1, abilityUse: 0.15, moveSpeed: 0.85, coordination: 0.12 },
  normal: { label: 'NORMAL', reaction: 0.42, aimError: 2.7, fireDiscipline: 0.68, magnetUse: 0.35, abilityUse: 0.45, moveSpeed: 0.95, coordination: 0.45 },
  hard: { label: 'HARD', reaction: 0.22, aimError: 1.05, fireDiscipline: 0.9, magnetUse: 0.7, abilityUse: 0.75, moveSpeed: 1.0, coordination: 0.75 },
  expert: { label: 'EXPERT', reaction: 0.1, aimError: 0.38, fireDiscipline: 0.98, magnetUse: 0.95, abilityUse: 0.95, moveSpeed: 1.06, coordination: 0.95 },
} as const;

/**
 * ZERO CURRENT campaign tuning — story hostiles are deliberately softer than
 * versus-mode bots at the same nominal difficulty so linear stages stay fair.
 * Keyed by the campaign difficulty ('easy' | 'normal' | 'hard').
 */
export const STORY_BOT_INFO = {
  easy: { label: 'STORY', reaction: 0.75, aimError: 4.6, fireDiscipline: 0.28, magnetUse: 0.08, abilityUse: 0.1, moveSpeed: 0.78, coordination: 0 },
  normal: { label: 'STORY', reaction: 0.52, aimError: 3.1, fireDiscipline: 0.48, magnetUse: 0.22, abilityUse: 0.28, moveSpeed: 0.86, coordination: 0 },
  hard: { label: 'STORY+', reaction: 0.36, aimError: 2.0, fireDiscipline: 0.68, magnetUse: 0.45, abilityUse: 0.5, moveSpeed: 0.92, coordination: 0 },
} as const;

export const RESPAWN_SHIELD_MS = 2200;
export const SCOREBOARD_HOLD_MS = 3500;

export const STORAGE_KEYS = {
  settings: 'mb_settings_v1',
  profile: 'mb_profile_v1',
  loadout: 'mb_loadout_v1',
  tutorial: 'mb_seen_tutorial_v1',
} as const;

// ---------------------------------------------------------------------------
// MAGNET BREAK: WILDSHIFT — THE LIVING FIELD
// Shared data: VAELORA regions, creatures, veil rifts, and campaign progress.
// World layout is authored here so world-gen, UI and save stay in sync.
// ---------------------------------------------------------------------------

export type WildRegionId = 'greenheart' | 'frostveil' | 'sunscar' | 'verdant' | 'embercoast';

export interface WildRegion {
  id: WildRegionId;
  name: string;
  nameJp?: string;
  /** world-space centre (x, z) — the continent is centred on the origin */
  cx: number;
  cz: number;
  /** biome radius in metres */
  radius: number;
  /** base terrain amplitude multiplier for this region */
  relief: number;
  /** vegetation density 0..1 */
  flora: number;
  /** water/ice/sand tint used by the world builder */
  groundA: number;
  groundB: number;
  rock: number;
  foliage: number;
  accent: number;
  /** creatures that live here (ids into WILD_CREATURES) */
  fauna: string[];
  /** climate palette for sky/fog while inside the region */
  skyTop: number;
  skyBottom: number;
  fogColor: number;
  fogDensity: number;
  ambient: number;
  /** music theme index into the AudioManager theme table */
  theme: number;
}

export const WILD_REGIONS: WildRegion[] = [
  {
    id: 'greenheart', name: 'GREENHEART BASIN', nameJp: 'グリーンハート盆地',
    cx: 0, cz: 0, radius: 460, relief: 1.0, flora: 1.0,
    groundA: 0x4a7a3a, groundB: 0x6a9a4a, rock: 0x6a6a62, foliage: 0x3f7a34,
    accent: 0x7dffb0,
    fauna: ['thornback', 'reedstalker', 'glimmerwing', 'rootmaw', 'mossguard'],
    skyTop: 0x3d6fb4, skyBottom: 0xbfe3d0, fogColor: 0x9ec4b0, fogDensity: 0.0016,
    ambient: 0x9ab88a, theme: 22,
  },
  {
    id: 'frostveil', name: 'FROSTVEIL HIGHLANDS', nameJp: 'フロストヴェイル高地',
    cx: -760, cz: -720, radius: 520, relief: 2.6, flora: 0.55,
    groundA: 0x8a9aa8, groundB: 0xe8f0f8, rock: 0x5a646e, foliage: 0x2e5a4a,
    accent: 0x9fe8ff,
    fauna: ['rimehorn', 'snowburrower', 'shardbeak', 'whiteveil', 'glacierback'],
    skyTop: 0x5a7ea8, skyBottom: 0xd8e8f4, fogColor: 0xc8dcec, fogDensity: 0.0028,
    ambient: 0xa8bcd0, theme: 23,
  },
  {
    id: 'sunscar', name: 'SUNSCAR BADLANDS', nameJp: 'サンスカー荒野',
    cx: -720, cz: 740, radius: 500, relief: 1.9, flora: 0.4,
    groundA: 0xa86838, groundB: 0xd8a860, rock: 0x8a4a30, foliage: 0x8a7a3a,
    accent: 0xffc060,
    fauna: ['saltback', 'duneskimmer', 'cinderhorn', 'glasswing', 'burrowking'],
    skyTop: 0xb08a5a, skyBottom: 0xf0d8a8, fogColor: 0xe0c098, fogDensity: 0.0032,
    ambient: 0xc8a078, theme: 24,
  },
  {
    id: 'verdant', name: 'VERDANT CROWN', nameJp: 'ヴァーダント・クラウン',
    cx: 760, cz: -740, radius: 520, relief: 1.7, flora: 1.0,
    groundA: 0x3a6a44, groundB: 0x5a9a4e, rock: 0x5a5e58, foliage: 0x2e6a3a,
    accent: 0x8affd0,
    fauna: ['canopylurker', 'sporebell', 'vinecoil', 'mireclaw', 'crownwing'],
    skyTop: 0x3a8a6a, skyBottom: 0xa8e8b8, fogColor: 0x8ec8a0, fogDensity: 0.0038,
    ambient: 0x8ab890, theme: 25,
  },
  {
    id: 'embercoast', name: 'EMBERCOAST', nameJp: 'エンバーコースト',
    cx: 740, cz: 720, radius: 500, relief: 1.8, flora: 0.7,
    groundA: 0x4a4a48, groundB: 0x8a7a5a, rock: 0x3a3434, foliage: 0x5a7a3a,
    accent: 0xff8a4a,
    fauna: ['basaltram', 'brinestalker', 'cindertortoise', 'steamfin', 'ashwing'],
    skyTop: 0x8a5a48, skyBottom: 0xf0b888, fogColor: 0xd8a888, fogDensity: 0.0026,
    ambient: 0xc09078, theme: 26,
  },
];

export const regionById = (id: WildRegionId): WildRegion =>
  WILD_REGIONS.find((r) => r.id === id) ?? WILD_REGIONS[0];

/** Region whose centre is nearest to a world position (null beyond the continent). */
export function regionAt(x: number, z: number): WildRegion | null {
  let best: WildRegion | null = null;
  let bd = Infinity;
  for (const r of WILD_REGIONS) {
    const d = Math.hypot(x - r.cx, z - r.cz);
    if (d < r.radius * 1.25 && d < bd) {
      bd = d;
      best = r;
    }
  }
  return best;
}

// ---- creatures ---------------------------------------------------------------

export type CreatureDiet = 'grazer' | 'predator' | 'omnivore' | 'aquatic' | 'flier';
export type CreatureBehavior = 'wander' | 'graze' | 'flee' | 'hunt' | 'pack';

export interface WildCreature {
  id: string;
  name: string;
  nameJp?: string;
  region: WildRegionId;
  diet: CreatureDiet;
  /** hostile = will fight the Wayfarer; passive = flees or ignores */
  hostile: boolean;
  behavior: CreatureBehavior;
  /** body plan drives the procedural model */
  size: number; // 0.4 small .. 2.2 huge
  legs: number;
  wings: boolean;
  horns: boolean;
  shell: boolean;
  glow: number; // emissive accent (0 = none)
  color: number;
  belly: number;
  speed: number;
  hp: number;
  dmg: number;
  /** activity: 0=day, 1=night, 2=always */
  active: 0 | 1 | 2;
  desc: string;
  descJp?: string;
}

const C = (c: WildCreature): WildCreature => c;

export const WILD_CREATURES: WildCreature[] = [
  // ---- GREENHEART BASIN
  C({ id: 'thornback', name: 'THORNBACK GRAZER', nameJp: 'ソーンバック・グレイザー', region: 'greenheart', diet: 'grazer', hostile: false, behavior: 'graze', size: 1.5, legs: 4, wings: false, horns: false, shell: false, glow: 0, color: 0x6a7a4a, belly: 0xc8b888, speed: 4.5, hp: 60, dmg: 0, active: 2, desc: 'Armoured grazer; plant spines along its spine deter predators.' }),
  C({ id: 'reedstalker', name: 'REEDSTALKER', nameJp: 'リードストーカー', region: 'greenheart', diet: 'predator', hostile: true, behavior: 'hunt', size: 1.1, legs: 2, wings: false, horns: false, shell: false, glow: 0x54e0ff, color: 0x4a6a5a, belly: 0x2a3a32, speed: 8.5, hp: 90, dmg: 14, active: 1, desc: 'Long-legged wetland hunter, most active at night.' }),
  C({ id: 'glimmerwing', name: 'GLIMMERWING', nameJp: 'グリマーウィング', region: 'greenheart', diet: 'omnivore', hostile: false, behavior: 'wander', size: 0.45, legs: 2, wings: true, horns: false, shell: false, glow: 0x9fffe0, color: 0x3a5a6a, belly: 0xbfe8ff, speed: 9, hp: 20, dmg: 0, active: 1, desc: 'Small bioluminescent flier that drifts over water at dusk.' }),
  C({ id: 'rootmaw', name: 'ROOTMAW', nameJp: 'ルートモー', region: 'greenheart', diet: 'omnivore', hostile: true, behavior: 'hunt', size: 1.9, legs: 4, wings: false, horns: true, shell: false, glow: 0, color: 0x5a4a3a, belly: 0x8a7a5a, speed: 6.5, hp: 220, dmg: 26, active: 0, desc: 'Burrowing omnivore; erupts from the ground without warning.' }),
  C({ id: 'mossguard', name: 'MOSSGUARD', nameJp: 'モスガード', region: 'greenheart', diet: 'grazer', hostile: false, behavior: 'wander', size: 1.0, legs: 6, wings: false, horns: false, shell: true, glow: 0, color: 0x4a6a3a, belly: 0x7a8a5a, speed: 2.5, hp: 140, dmg: 8, active: 2, desc: 'Moss-capped crustacean; slow but nearly impenetrable.' }),
  // ---- FROSTVEIL HIGHLANDS
  C({ id: 'rimehorn', name: 'RIMEHORN', nameJp: 'ライムホーン', region: 'frostveil', diet: 'grazer', hostile: false, behavior: 'pack', size: 1.7, legs: 4, wings: false, horns: true, shell: false, glow: 0, color: 0xd8e4f0, belly: 0x8aa0b8, speed: 7, hp: 120, dmg: 0, active: 2, desc: 'Snow-herding grazer with ice-crystal horns.' }),
  C({ id: 'snowburrower', name: 'SNOWBURROWER', nameJp: 'スノーバロワー', region: 'frostveil', diet: 'omnivore', hostile: false, behavior: 'wander', size: 0.5, legs: 4, wings: false, horns: false, shell: false, glow: 0, color: 0xb8c8d8, belly: 0xe8f0f8, speed: 5, hp: 25, dmg: 0, active: 2, desc: 'Small snow-dweller that tunnels beneath drifts.' }),
  C({ id: 'shardbeak', name: 'SHARDBEAK', nameJp: 'シャードビーク', region: 'frostveil', diet: 'omnivore', hostile: false, behavior: 'wander', size: 0.7, legs: 2, wings: true, horns: false, shell: false, glow: 0x9fd8ff, color: 0x6a8aa8, belly: 0xe0f0ff, speed: 10, hp: 30, dmg: 0, active: 2, desc: 'Crystal-beaked flier riding mountain updrafts.' }),
  C({ id: 'whiteveil', name: 'WHITEVEIL PROWLER', nameJp: 'ホワイトヴェイル・プロウラー', region: 'frostveil', diet: 'predator', hostile: true, behavior: 'hunt', size: 1.4, legs: 4, wings: false, horns: true, shell: false, glow: 0xbfe8ff, color: 0xe8f0f8, belly: 0xa8bcd0, speed: 9.5, hp: 160, dmg: 20, active: 1, desc: 'Ghost-pelted mountain hunter; nearly invisible in snowfall.' }),
  C({ id: 'glacierback', name: 'GLACIERBACK', nameJp: 'グレイシャーバック', region: 'frostveil', diet: 'grazer', hostile: true, behavior: 'wander', size: 2.2, legs: 4, wings: false, horns: true, shell: true, glow: 0, color: 0x7a9ab8, belly: 0xd0e0f0, speed: 5, hp: 400, dmg: 30, active: 2, desc: 'Ice-armoured giant of the high glaciers.' }),
  // ---- SUNSCAR BADLANDS
  C({ id: 'saltback', name: 'SALTBACK', nameJp: 'ソルトバック', region: 'sunscar', diet: 'grazer', hostile: false, behavior: 'pack', size: 1.6, legs: 4, wings: false, horns: false, shell: false, glow: 0, color: 0xc8a878, belly: 0xe8d8b8, speed: 8, hp: 110, dmg: 0, active: 2, desc: 'Desert grazer that stores water in its hump.' }),
  C({ id: 'duneskimmer', name: 'DUNE SKIMMER', nameJp: 'デューンスキマー', region: 'sunscar', diet: 'omnivore', hostile: false, behavior: 'wander', size: 0.55, legs: 4, wings: false, horns: false, shell: false, glow: 0, color: 0xd8b888, belly: 0xf0e0c0, speed: 11, hp: 25, dmg: 0, active: 2, desc: 'Sand-surfing lizard that skims dune crests.' }),
  C({ id: 'cinderhorn', name: 'CINDERHORN', nameJp: 'シンダーホーン', region: 'sunscar', diet: 'predator', hostile: true, behavior: 'hunt', size: 1.3, legs: 4, wings: false, horns: true, shell: false, glow: 0xff7030, color: 0x8a4a30, belly: 0x5a3020, speed: 9, hp: 150, dmg: 22, active: 0, desc: 'Ore-horned ambusher of the badlands.' }),
  C({ id: 'glasswing', name: 'GLASSWING', nameJp: 'グラスウィング', region: 'sunscar', diet: 'omnivore', hostile: false, behavior: 'wander', size: 0.8, legs: 2, wings: true, horns: false, shell: false, glow: 0xffd080, color: 0xd8c8a8, belly: 0xf8ecd0, speed: 9, hp: 35, dmg: 0, active: 1, desc: 'Translucent-winged flier drawn to thermal vents.' }),
  C({ id: 'burrowking', name: 'BURROW KING', nameJp: 'バロウキング', region: 'sunscar', diet: 'predator', hostile: true, behavior: 'hunt', size: 2.0, legs: 4, wings: false, horns: true, shell: true, glow: 0, color: 0xa87848, belly: 0x6a4028, speed: 7, hp: 380, dmg: 34, active: 1, desc: 'Colossal burrower; its tunnels reshape the dunes.' }),
  // ---- VERDANT CROWN
  C({ id: 'canopylurker', name: 'CANOPY LURKER', nameJp: 'カナピー・ラーカー', region: 'verdant', diet: 'predator', hostile: true, behavior: 'hunt', size: 1.4, legs: 4, wings: false, horns: false, shell: false, glow: 0x8affd0, color: 0x2e5a3a, belly: 0x5a8a4a, speed: 10, hp: 170, dmg: 24, active: 1, desc: 'Branches through the canopy; drops onto prey below.' }),
  C({ id: 'sporebell', name: 'SPOREBELL', nameJp: 'スポアベル', region: 'verdant', diet: 'omnivore', hostile: false, behavior: 'wander', size: 1.2, legs: 0, wings: false, horns: false, shell: true, glow: 0xc8ff9f, color: 0x6a8a4a, belly: 0xa8d88a, speed: 1.5, hp: 80, dmg: 0, active: 2, desc: 'Sessile spore-bell that drifts slowly on the wind.' }),
  C({ id: 'vinecoil', name: 'VINECOIL', nameJp: 'ヴァインコイル', region: 'verdant', diet: 'omnivore', hostile: true, behavior: 'hunt', size: 1.0, legs: 0, wings: false, horns: false, shell: false, glow: 0x7aff9a, color: 0x3a7a3a, belly: 0x6aaa5a, speed: 7, hp: 110, dmg: 16, active: 2, desc: 'Plant-bodied ambusher disguised as a vine.' }),
  C({ id: 'mireclaw', name: 'MIRECLAW', nameJp: 'マイアクロー', region: 'verdant', diet: 'predator', hostile: true, behavior: 'hunt', size: 1.1, legs: 6, wings: false, horns: false, shell: true, glow: 0x54e0a0, color: 0x4a5a48, belly: 0x7a8a6a, speed: 6, hp: 130, dmg: 18, active: 2, desc: 'Marsh crustacean with crushing claws.' }),
  C({ id: 'crownwing', name: 'CROWNWING', nameJp: 'クラウンウィング', region: 'verdant', diet: 'omnivore', hostile: false, behavior: 'wander', size: 1.5, legs: 2, wings: true, horns: false, shell: false, glow: 0x8affd0, color: 0x2e6a4a, belly: 0xd0f0c8, speed: 11, hp: 90, dmg: 0, active: 2, desc: 'Great forest glider with a two-metre wingspan.' }),
  // ---- EMBERCOAST
  C({ id: 'basaltram', name: 'BASALT RAM', nameJp: 'バサルトラム', region: 'embercoast', diet: 'grazer', hostile: false, behavior: 'wander', size: 1.8, legs: 4, wings: false, horns: true, shell: true, glow: 0, color: 0x3a3a3a, belly: 0x6a5a4a, speed: 7, hp: 200, dmg: 10, active: 2, desc: 'Rock-plated grazer of the black shore.' }),
  C({ id: 'brinestalker', name: 'BRINE STALKER', nameJp: 'ブラインストーカー', region: 'embercoast', diet: 'predator', hostile: true, behavior: 'hunt', size: 1.3, legs: 4, wings: false, horns: false, shell: false, glow: 0x54e0ff, color: 0x4a6a7a, belly: 0x2a4a5a, speed: 8, hp: 140, dmg: 20, active: 1, desc: 'Coastal hunter that wades the tide line at night.' }),
  C({ id: 'cindertortoise', name: 'CINDER TORTOISE', nameJp: 'シンダータートル', region: 'embercoast', diet: 'omnivore', hostile: false, behavior: 'wander', size: 1.7, legs: 4, wings: false, horns: false, shell: true, glow: 0xff7030, color: 0x4a3a34, belly: 0x8a5a3a, speed: 3, hp: 260, dmg: 0, active: 2, desc: 'Geothermally-warmed giant that basks at steam vents.' }),
  C({ id: 'steamfin', name: 'STEAMFIN', nameJp: 'スチームフィン', region: 'embercoast', diet: 'omnivore', hostile: false, behavior: 'wander', size: 1.1, legs: 0, wings: false, horns: false, shell: false, glow: 0x9fe8d8, color: 0x5a8a8a, belly: 0xc8f0e8, speed: 6, hp: 70, dmg: 0, active: 2, desc: 'Warm-water swimmer trailing bubbles of steam.' }),
  C({ id: 'ashwing', name: 'ASHWING', nameJp: 'アッシュウィング', region: 'embercoast', diet: 'omnivore', hostile: false, behavior: 'wander', size: 1.0, legs: 2, wings: true, horns: false, shell: false, glow: 0xffb060, color: 0x6a5a4a, belly: 0xe8c8a0, speed: 10, hp: 60, dmg: 0, active: 2, desc: 'Rides volcanic updrafts above the caldera.' }),
];

export const creatureById = (id: string): WildCreature | undefined =>
  WILD_CREATURES.find((c) => c.id === id);

// ---- veil rifts --------------------------------------------------------------

export type RiftType = 'hunt' | 'rush' | 'traverse' | 'guardian' | 'defense' | 'puzzle' | 'gauntlet';

export interface WildRift {
  id: string;
  name: string;
  nameJp?: string;
  region: WildRegionId;
  type: RiftType;
  /** world position of the rift portal */
  x: number;
  z: number;
  /** recommended story-stage index used to build the rift arena */
  tier: number;
  desc: string;
  descJp?: string;
}

export const WILD_RIFTS: WildRift[] = [
  { id: 'ws-rift-gh-1', name: 'HEARTH VEIL', nameJp: 'ハースヴェイル', region: 'greenheart', type: 'hunt', x: 120, z: -60, tier: 2, desc: 'A small tear above the meadow — hostile fauna leak through.' },
  { id: 'ws-rift-gh-2', name: 'LAKEBOTTOM RIFT', nameJp: 'レイクボトム・リフト', region: 'greenheart', type: 'traverse', x: -40, z: 120, tier: 3, desc: 'A rift beneath the lake surface; reach it by swing or dive.' },
  { id: 'ws-rift-fv-1', name: 'GLACIER TEAR', nameJp: 'グレイシアテア', region: 'frostveil', type: 'hunt', x: -820, z: -780, tier: 5, desc: 'Cold air screaming out of the ice — something hunts inside.' },
  { id: 'ws-rift-fv-2', name: 'WHITEWIND GAUNTLET', nameJp: 'ホワイトウィンド・ガントレット', region: 'frostveil', type: 'gauntlet', x: -700, z: -640, tier: 7, desc: 'The pass winds scream with chained rifts. A hard trial.' },
  { id: 'ws-rift-ss-1', name: 'SUNKEN RIFT', nameJp: 'サンクン・リフト', region: 'sunscar', type: 'puzzle', x: -760, z: 700, tier: 6, desc: 'Half-buried in the salt flats; resonate the stones to open it.' },
  { id: 'ws-rift-ss-2', name: 'REACH DESCENT', nameJp: 'リーチ・ディセント', region: 'sunscar', type: 'rush', x: -680, z: 780, tier: 8, desc: 'A vertical rift inside Scarlet Reach — swing down to survive.' },
  { id: 'ws-rift-vc-1', name: 'CROWN TEAR', nameJp: 'クラウン・ティア', region: 'verdant', type: 'guardian', x: 800, z: -700, tier: 9, desc: 'The great tree bleeds green light. Something vast waits.' },
  { id: 'ws-rift-vc-2', name: 'MARSH HUNT', nameJp: 'マーシュ・ハント', region: 'verdant', type: 'defense', x: 720, z: -780, tier: 7, desc: 'Defend the resonance core in the mist-marsh.' },
  { id: 'ws-rift-ec-1', name: 'CALDERA RIFT', nameJp: 'カルデラ・リフト', region: 'embercoast', type: 'hunt', x: 780, z: 680, tier: 10, desc: 'Heat shimmer hides a rift at the volcano\'s foot.' },
  { id: 'ws-rift-ec-2', name: 'ASHEN ASCENT', nameJp: 'アッシェン・アセント', region: 'embercoast', type: 'traverse', x: 700, z: 760, tier: 9, desc: 'Ride the thermals up the ash fields — a pure movement trial.' },
];

// ---- waystones (fast travel) ---------------------------------------------------

export interface WildWaystone {
  id: string;
  name: string;
  region: WildRegionId;
  x: number;
  z: number;
}

export const WILD_WAYSTONES: WildWaystone[] = [
  { id: 'ws-way-gh', name: 'HEARTHROOT HAVEN', region: 'greenheart', x: 60, z: 40 },
  { id: 'ws-way-fv', name: 'WHITEWIND PASS', region: 'frostveil', x: -760, z: -660 },
  { id: 'ws-way-ss', name: 'SALT GATE', region: 'sunscar', x: -700, z: 680 },
  { id: 'ws-way-vc', name: 'ROOTGATE', region: 'verdant', x: 700, z: -680 },
  { id: 'ws-way-ec', name: 'EMBER SHORE', region: 'embercoast', x: 680, z: 660 },
];

// ---- spires -------------------------------------------------------------------

export interface WildSpire {
  id: string;
  name: string;
  region: WildRegionId;
  x: number;
  z: number;
}

export const WILD_SPIRES: WildSpire[] = [
  { id: 'ws-spire-gh', name: 'GREENHEART SPIRE', region: 'greenheart', x: -140, z: -140 },
  { id: 'ws-spire-fv', name: 'FROSTVEIL SPIRE', region: 'frostveil', x: -880, z: -820 },
  { id: 'ws-spire-ss', name: 'SUNSCAR SPIRE', region: 'sunscar', x: -820, z: 820 },
  { id: 'ws-spire-vc', name: 'VERDANT SPIRE', region: 'verdant', x: 820, z: -820 },
  { id: 'ws-spire-ec', name: 'EMBERCOAST SPIRE', region: 'embercoast', x: 820, z: 820 },
];

// ---- progress ------------------------------------------------------------------

export interface WildshiftProgress {
  version: 1;
  /** regionId -> unlocked (spire activated) */
  regions: Record<string, boolean>;
  /** riftId -> cleared */
  rifts: Record<string, { clears: number; bestTime: number }>;
  /** creature species ids ever observed */
  creatures: string[];
  /** waystone ids activated for fast travel */
  waystones: string[];
  /** landmark ids discovered (spire/waystone/rift/poi) */
  landmarks: string[];
  /** resonance shard / material pickups collected (shared-material hook) */
  shards: number;
  /** play time seconds */
  playTime: number;
  /** last player position [x,y,z] + yaw for continue */
  lastPos: [number, number, number] | null;
  lastYaw: number;
  /** main story step index (0 = prologue not started) */
  storyStep: number;
  /** equipment ids unlocked (LIFEFLOW ARMS) */
  arms: string[];
}

export const defaultWildshiftProgress = (): WildshiftProgress => ({
  version: 1,
  regions: {},
  rifts: {},
  creatures: [],
  waystones: [],
  landmarks: [],
  shards: 0,
  playTime: 0,
  lastPos: null,
  lastYaw: 0,
  storyStep: 0,
  arms: ['thorn-arc'],
});

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export function sanitizeWildshiftProgress(raw: unknown): WildshiftProgress {
  const out = defaultWildshiftProgress();
  if (!isRecord(raw)) return out;
  if (isRecord(raw.regions)) {
    for (const [k, v] of Object.entries(raw.regions)) {
      if (WILD_REGIONS.some((r) => r.id === k)) out.regions[k] = v === true;
    }
  }
  if (isRecord(raw.rifts)) {
    for (const [k, v] of Object.entries(raw.rifts)) {
      if (!WILD_RIFTS.some((r) => r.id === k) || !isRecord(v)) continue;
      out.rifts[k] = {
        clears: typeof v.clears === 'number' ? Math.max(0, Math.floor(v.clears)) : 0,
        bestTime: typeof v.bestTime === 'number' ? Math.max(0, Math.floor(v.bestTime)) : 0,
      };
    }
  }
  if (Array.isArray(raw.creatures)) {
    out.creatures = raw.creatures.filter((c): c is string => typeof c === 'string' && !!creatureById(c)).slice(0, 64);
  }
  if (Array.isArray(raw.waystones)) {
    out.waystones = raw.waystones.filter((w): w is string => typeof w === 'string' && WILD_WAYSTONES.some((s) => s.id === w)).slice(0, 16);
  }
  if (Array.isArray(raw.landmarks)) {
    out.landmarks = raw.landmarks.filter((l): l is string => typeof l === 'string').slice(0, 128);
  }
  out.shards = typeof raw.shards === 'number' && Number.isFinite(raw.shards) ? Math.max(0, Math.floor(raw.shards)) : 0;
  out.playTime = typeof raw.playTime === 'number' && Number.isFinite(raw.playTime) ? Math.max(0, raw.playTime) : 0;
  if (Array.isArray(raw.lastPos) && raw.lastPos.length === 3 && raw.lastPos.every((n) => typeof n === 'number' && Number.isFinite(n))) {
    out.lastPos = [raw.lastPos[0], raw.lastPos[1], raw.lastPos[2]];
  }
  out.lastYaw = typeof raw.lastYaw === 'number' && Number.isFinite(raw.lastYaw) ? raw.lastYaw : 0;
  out.storyStep = typeof raw.storyStep === 'number' ? Math.max(0, Math.min(8, Math.floor(raw.storyStep))) : 0;
  if (Array.isArray(raw.arms)) out.arms = raw.arms.filter((a): a is string => typeof a === 'string').slice(0, 16);
  return out;
}

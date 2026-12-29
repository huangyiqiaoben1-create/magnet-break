import * as THREE from 'three';
import type {
  ConnectPoint,
  Difficulty,
  HudSnapshot,
  KillEvent,
  MagnetMode,
  MapId,
  MatchConfig,
  MatchResult,
  ModeId,
  ScoreEntry,
  Settings,
  SpawnPoint,
  Team,
  WeaponId,
  WeaponStatBlock,
} from '../../shared/types';
import { arsenalStatBlock } from '../../shared/arsenal';
import {
  ABILITY,
  DIFFICULTY_INFO,
  FIXED_DT,
  MAGNET,
  PLAYER,
  BOT_NAMES,
  TEAM_INFO,
  MAX_SUBSTEPS,
} from '../../shared/constants';
import { ABILITIES, ABILITY_ORDER, MAPS, MODES, WEAPONS, WEAPON_ORDER } from '../../shared/gameData';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { AudioManager } from '../audio/AudioManager';
import type { InputManager } from '../input/InputManager';
import type { ProfileStore } from '../core/Storage';
import { CameraController } from '../camera/CameraController';
import { Player } from '../player/Player';
import { stepMovement, type MovementDeps, type MoveIntent } from '../player/PlayerMovement';
import { MagnetSystem } from '../magnet/MagnetSystem';
import type { MagneticObject } from '../magnet/MagneticObject';
import { buildMap, type BuiltMap } from '../maps/maps';
import { Effects } from '../rendering/Effects';
import { createSky, createLighting, updateSky, type SkyHandle, type LightingRig } from '../rendering/Lighting';
import { AbilitySystem, type AbilityContext, type ActiveAbility } from '../abilities/AbilitySystem';
import { ProjectileSystem, type ProjectileContext } from '../weapons/ProjectileSystem';
import type {
  NetAbilityState,
  NetBoardEntry,
  NetBrBomb,
  NetBrPing,
  NetEvent,
  NetInputMsg,
  NetLootState,
  NetObjectState,
  NetPlayerState,
  NetGadgetState,
  NetProjectileState,
  NetResultInfo,
  NetSeatInfo,
  NetSnapshot,
} from '../../shared/net';
import { NET_EDGE, decodeBrBag, encodeBrBag } from '../../shared/net';
import { WeaponSystem, type AimInfo, type WeaponContext, type WeaponIntent } from '../weapons/WeaponSystem';
import { GadgetSystem } from '../weapons/GadgetSystem';
import { migrateMainId, migrateSubId, isMainId, isSubId, subDef, type MainWeaponId, type SubId } from '../../shared/weapons';
import { WeaponViewmodel } from '../weapons/WeaponViewmodel';
import { createMode, type ModeHost, type ModeRuntime } from '../modes/ModeLogic';
import { BotController, type BotContext, type BotOutput } from '../bots/BotController';
import { STORY_STAGE_MAP } from '../../shared/story';
import { buildStageLayout, layoutToWorld, type StageLayout } from '../../shared/storyLayout';
import { StageCourse } from '../story/StageCourse';
import { ENEMY_ARCHETYPE_ORDER, ENEMY_ARCHETYPES, type EnemyArchetype } from '../../shared/enemies';
import {
  REVIVAL_PHASE,
  REVIVAL_TIMING,
  revivalGlobalRail,
  revivalRailDef,
  type RevivalLayout,
} from '../../shared/revival';
import { railPathPointAt } from '../../shared/railPath';
import { RevivalRails } from '../rendering/RevivalRails';
import { RevivalEnergy, type EnergyEntry } from '../rendering/RevivalEnergy';
import type { RevivalCamInfo } from '../camera/RevivalCamera';

export interface MatchDeps {
  physics: PhysicsWorld;
  audio: AudioManager;
  input: InputManager;
  settings: Settings;
  profile: ProfileStore;
  camera: THREE.PerspectiveCamera;
  /** WebGLRenderer for shader warmup during the deploy cinematic. */
  renderer?: THREE.WebGLRenderer;
  onFinished: (result: MatchResult) => void;
  requestPause: () => void;
  /** ZERO CURRENT dialogue line callback (speaker + text). */
  onStorySay?: (who: string, text: string) => void;
  /** CITYCORE: district terminal activated inside the city hub. */
  onCityAction?: (id: string) => void;
}

export interface RadarBlip {
  dx: number;
  dz: number;
  kind: 'ally' | 'enemy' | 'core' | 'goal';
  team?: Team;
}

export interface NametagItem {
  x: number;
  y: number;
  name: string;
  team: Team;
  hpPct: number;
  isEnemy: boolean;
  isCore: boolean;
}

export interface HudExtra {
  hitMarker: number;
  hitMarkerKill: boolean;
  damageFlash: number;
  /** Edge-of-screen threat ticks: rel = bearing vs view (0 = ahead), t = life 0..1. */
  damageDirs?: { rel: number; t: number }[];
  killFeed: KillEvent[];
  scoreboard: ScoreEntry[];
  announcement: { text: string; css: string; until: number } | null;
  countdown: number;
  hudNote: string;
  matchElapsed: number;
  showScoreboard: boolean;
  simTime: number;
  fps: number;
  localModeName: string;
  sandboxCount: number;
  respawnEnabled: boolean;
  arenaEvent?: { name: string; css: string; left: number } | null;
  isOnline?: boolean;
  ping?: number;
  streak?: number;
  radar?: RadarBlip[];
  nametags?: NametagItem[];
  /** BATTLE ROYALE: inventory panel, item bag, loot prompt and tactical-map data. */
  br?: BrHudExtra | null;
  /** KILLER CAM overlay: who eliminated you and remaining cinematic time. */
  killcam?: { name: string; weapon?: string; place?: number; t: number } | null;
  /** SPECTATE label: name of the living player the death cam is watching. */
  spectate?: string | null;
}

/** BATTLE ROYALE tactical overview + inventory data for the HUD. */
export interface BrHudExtra {
  invOpen: boolean;
  items: ({ k: string; n: number } | null)[];
  shield: number;
  res: number;
  prompt: string | null;
  map: {
    cx: number;
    cz: number;
    r: number;
    /** world-space island radius for minimap scaling */
    wr: number;
    /** local player position (minimap self marker) */
    sx: number;
    sz: number;
    dots: { x: number; z: number; team: number; self: boolean; ally: boolean; alive: boolean }[];
    pings: { x: number; z: number }[];
  } | null;
}

export interface HudHost {
  local: { abilityId: import('../../shared/types').AbilityId; velocity: THREE.Vector3 };
  settings: Settings;
  damageNumbers: DamageNumber[];
  yaw?: number;
  cameraCtrl?: CameraController;
  projectToScreen(pos: THREE.Vector3, width: number, height: number): { x: number; y: number; visible: boolean };
  /** REVIVAL RAIL: HUD rail-picker buttons (no-op outside the select phase). */
  railSelect?(i: number): void;
  railConfirm?(): void;
  /** BATTLE ROYALE: HUD inventory panel hooks (use/drop bag slot 0|1, toggle panel). */
  brUseItem?(slot: number): void;
  brDropItem?(slot: number): void;
  brToggleInv?(): void;
}

export interface DamageNumber {
  pos: THREE.Vector3;
  amount: number;
  age: number;
  crit: boolean;
  kill: boolean;
}

/** Remote human guest driven by network input frames (host-authoritative online match). */
interface RemoteRuntime {
  player: Player;
  key: string;
  moveX: number;
  moveY: number;
  yaw: number;
  pitch: number;
  jumpHeld: boolean;
  dashHeld: boolean;
  slideHeld: boolean;
  fireHeld: boolean;
  altHeld: boolean;
  magnetHeld: boolean;
  edgeMask: number;
  wheel: number;
  lastSeq: number;
  magnetMode: MagnetMode;
  rotateDir: number;
  magnetTarget: MagneticObject | null;
  flash: number;
  hit: number;
  hitKill: boolean;
  aiming: boolean;
  /** seconds since the last input frame (host-side diagnostics) */
  idle: number;
  /** REVIVAL RAIL: guest's highlighted rail while selecting (-1 = none). */
  railSel: number;
  /** REVIVAL RAIL: guest confirmed the highlighted rail. */
  railConfirm: boolean;
  /** BATTLE ROYALE: pending item-bag use/drop requests (slot index +1, 0 = none). */
  useItem: number;
  dropItem: number;
  /** Scratch objects reused every fixed step (avoids per-step allocations). */
  dir: THREE.Vector3;
  move: MoveIntent;
  aim: AimInfo;
  intent: WeaponIntent;
}

interface FrameActions {
  firePressed: boolean;
  fireReleased: boolean;
  altPressed: boolean;
  reloadPressed: boolean;
  jumpPressed: boolean;
  dashPressed: boolean;
  abilityPressed: boolean;
  interactPressed: boolean;
  swingPressed: boolean;
  viewToggle: boolean;
  modeCycle: boolean;
  slot1: boolean;
  slot2: boolean;
  pingPressed: boolean;
  wheel: number;
}

/** Per-bot scratch objects reused every fixed step to avoid per-frame allocations. */
interface BotRuntime {
  player: Player;
  ctrl: BotController;
  dir: THREE.Vector3;
  move: MoveIntent;
  aim: AimInfo;
  intent: WeaponIntent;
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _dir = new THREE.Vector3();

const EMPTY_SCOREBOARD: ScoreEntry[] = [];

const EMPTY_BOT_OUT: BotOutput = {
  moveX: 0,
  moveY: 0,
  jump: false,
  dash: false,
  slide: false,
  fireHeld: false,
  firePressed: false,
  altPressed: false,
  reloadPressed: false,
  magnetActive: false,
  magnetTarget: null,
  magnetMode: 'attract',
  useAbility: false,
  aiming: false,
};

// ---- ARENA EVENTS: timed match modifiers for competitive modes (local matches).
type ArenaEventId = 'surge' | 'flux' | 'overdrive';
interface ArenaEventDef {
  name: string;
  css: string;
  duration: number;
  force: number;
  range: number;
  cost: number;
  speed: number;
}
const ARENA_EVENTS: Record<ArenaEventId, ArenaEventDef> = {
  surge: { name: 'MAGNET SURGE', css: '#2fe6ff', duration: 22, force: 1.7, range: 1.5, cost: 1, speed: 1 },
  flux: { name: 'FLUX SURGE', css: '#b46bff', duration: 20, force: 1.2, range: 1, cost: 0.5, speed: 1 },
  overdrive: { name: 'OVERDRIVE', css: '#ff6b2e', duration: 20, force: 1, range: 1, cost: 1, speed: 1.15 },
};
const ARENA_EVENT_IDS: ArenaEventId[] = ['surge', 'flux', 'overdrive'];
const SALVAGE_CHANCE = 0.22;
const REINFORCE_CHANCE = 0.12;

export class Match {
  config: MatchConfig;
  deps: MatchDeps;
  scene: THREE.Scene;
  physics: PhysicsWorld;
  audio: AudioManager;
  input: InputManager;
  settings: Settings;
  camera: THREE.PerspectiveCamera;
  cameraCtrl: CameraController;
  effects: Effects;
  magnets: MagnetSystem;
  projectiles: ProjectileSystem;
  weapons: WeaponSystem;
  gadgets: GadgetSystem;
  abilities: AbilitySystem;
  viewmodel: WeaponViewmodel;
  sky: SkyHandle;
  lighting: LightingRig;
  built: BuiltMap;
  mode: ModeRuntime;

  players: Player[] = [];
  local!: Player;
  bots: BotRuntime[] = [];

  // ---- online host-authoritative state (empty for local matches)
  /** Remote human guests, keyed by Player id. */
  remotes = new Map<number, RemoteRuntime>();
  /** Remote human guests, keyed by peer id. */
  remoteByKey = new Map<string, RemoteRuntime>();
  /** When true (online match with ESC overlay open), local input is ignored while simulation keeps running. */
  localMenuOpen = false;
  getPing: () => number = () => 0;
  get isOnline(): boolean {
    return !!this.config.online;
  }
  private netEvents: NetEvent[] = [];
  private netSeq = 0;

  modeId: ModeId;
  mapId: MapId;
  score: [number, number] = [0, 0];
  timeLeft: number;
  timeLimit: number;
  scoreLimit: number;
  overtime = false;
  overtimeLeft = 0;
  hasTimer: boolean;
  elapsed = 0;
  time = 0;
  countdown = 3.2;
  finished = false;
  paused = false;
  /** Brief world slow-mo (TYPHOON FALL apex hang). Counts down in real
   *  seconds; while active the sim dt is scaled by slowMoScale. */
  slowMoT = 0;
  slowMoScale = 1;
  result: MatchResult | null = null;
  fps = 60;

  hitMarker = 0;
  hitMarkerKill = false;
  damageFlash = 0;
  /** Damage-direction indicators: rel = bearing vs camera yaw (0 = ahead), t = remaining life. */
  dmgDirs: { rel: number; t: number }[] = [];
  private hbT = 0;
  private kcWeapon = '';
  private kcPlace = 0;
  killFeed: KillEvent[] = [];
  announcement: { text: string; css: string; until: number } | null = null;
  showScoreboard = false;
  /** BATTLE ROYALE: inventory panel open (I key / HUD toggle). */
  brInvOpen = false;
  localAiming = false;
  localCharging = 0;
  sandboxCount = 0;
  respawnEnabled = true;
  damageNumbers: DamageNumber[] = [];

  // ---- BUILD LAB telemetry (only accumulated while config.lab is set)
  readonly labTracking: boolean;
  labStats = { shots: 0, hits: 0, damage: 0, broken: 0, playerHits: 0, crits: 0 };

  // ---- weapon mastery telemetry (local player only; feeds ProgressionStore)
  weaponStats: Partial<Record<WeaponId, { shots: number; kills: number }>> = {};

  // ---- ARENA EVENTS (timed modifiers; competitive modes only)
  private arenaEventsOn: boolean;
  private arenaEvent: { id: ArenaEventId; until: number } | null = null;
  private arenaEventSeq = 0;
  private nextArenaEventAt = 75;

  private accumulator = 0;
  private spawnCounter: [number, number] = [0, 0];
  private freeSpawnCounter = 0;
  private magnetMode: MagnetMode = 'attract';
  private rotateDir = 1;
  private magnetTarget: MagneticObject | null = null;
  private focus: MagneticObject | null = null;
  private damageCredit = new Map<number, Map<number, number>>();
  private botOutMap = new Map<number, BotOutput>();
  private botAim = new Map<number, boolean>();
  private streaks = new Map<number, number>();
  private firstBlood = false;
  private lastKiller: Player | null = null;
  private multiKills = new Map<number, { count: number; lastAt: number }>();
  private modeHost: ModeHost;
  /** ZERO CURRENT linear course (story mode only). */
  private storyCourse: StageCourse | null = null;
  private storyLayout: StageLayout | null = null;
  /** Slab index → dormant bots that activate when the player enters it. */
  private slabBots = new Map<number, BotRuntime[]>();
  private currentSlab = -1;
  private swingLine: THREE.Line | null = null;
  private abilityCtx: AbilityContext;
  private weaponCtx: WeaponContext;
  private projCtx: ProjectileContext;
  private moveDeps: MovementDeps;
  private sandboxSpawned: number[] = [];
  private lastCountdownBeep = 4;
  // ---- per-step scratch objects (reused to keep the fixed-step loop allocation-free)
  private botCtx!: BotContext;
  private aimDirV = new THREE.Vector3();
  private aimPointV = new THREE.Vector3();
  private abilityPointV = new THREE.Vector3();
  private eyeV = new THREE.Vector3();
  private handV = new THREE.Vector3();
  private botEyeV = new THREE.Vector3();
  private remoteEyeV = new THREE.Vector3();
  private remoteHandV = new THREE.Vector3();
  private remoteAimPointV = new THREE.Vector3();
  private localMove: MoveIntent = {
    x: 0, y: 0, jumpPressed: false, jumpHeld: false, dashPressed: false, dashHeld: false, slideHeld: false, magnetHeld: false, swingPressed: false, aim: false,
  };
  private localIntent: WeaponIntent = { fireHeld: false, firePressed: false, fireReleased: false, altHeld: false, altPressed: false, reloadPressed: false };
  private localAim: AimInfo = { dir: this.aimDirV, aimPoint: this.aimPointV, hasAimPoint: false, aiming: false, scoped: false };
  /** Forced winning team, e.g. ORB CHASE capture ends the match instantly. */
  private winnerOverride: Team | null = null;
  private brWinnerId: number | null = null;

  // ---- REVIVAL RAIL SYSTEM: energy-form respawn pipeline (all battle modes + story)
  private revivalLayout: RevivalLayout | null = null;
  private revivalEnabled = false;
  private revivalRails: RevivalRails | null = null;
  private revivalEnergy: RevivalEnergy | null = null;
  private readonly revivalCamInfo: RevivalCamInfo = {
    phase: REVIVAL_PHASE.NONE,
    side: 0,
    rail: 0,
    railA: new THREE.Vector3(),
    railB: new THREE.Vector3(),
    point: new THREE.Vector3(),
    orb: new THREE.Vector3(),
    mat: new THREE.Vector3(),
    center: new THREE.Vector3(),
    minX: 0,
    maxX: 0,
    minZ: 0,
    maxZ: 0,
  };
  private readonly energyEntries: EnergyEntry[] = [];

  constructor(config: MatchConfig, deps: MatchDeps) {
    this.config = config;
    this.deps = deps;
    this.physics = deps.physics;
    this.audio = deps.audio;
    this.input = deps.input;
    this.settings = deps.settings;
    this.camera = deps.camera;
    this.modeId = config.mode;
    this.mapId = config.map;
    this.labTracking = !!config.lab;
    this.arenaEventsOn =
      !config.lab &&
      config.mode !== 'training' &&
      config.mode !== 'sandbox' &&
      config.mode !== 'story' &&
      config.mode !== 'rush' &&
      config.mode !== 'survival' &&
      config.mode !== 'trial' &&
      config.mode !== 'base' &&
      config.mode !== 'battleroyale' &&
      this.settings.arenaEvents;
    // BATTLE ROYALE is last-one-standing: no respawns at all.
    this.respawnEnabled = config.mode !== 'battleroyale';

    const def = MODES[config.mode];
    this.timeLimit = config.timeLimit ?? def.timeLimit;
    this.timeLeft = this.timeLimit;
    this.scoreLimit = config.scoreLimit ?? def.scoreLimit;
    this.hasTimer = this.timeLimit > 0;

    this.physics.clearLevel();
    // ---------- scene, map, atmosphere ----------
    this.scene = new THREE.Scene();
    const brMax = config.battle?.maxPlayers ?? 29;
    const dropCount = config.mode === 'battleroyale' ? Math.min(220, Math.max(120, 2 * brMax - 9)) : undefined;
    const built = buildMap(config.map, this.scene, this.physics, {
      ...(dropCount ? { dropCount } : {}),
      ...(config.customStage ? { customStage: config.customStage } : {}),
    });
    this.built = built;
    const mr = built.result;
    const at = config.atmo;
    const fogColor = at?.fogColor ?? mr.fogColor;
    const fogDensity = at?.fogDensity ?? mr.fogDensity;
    this.scene.fog = new THREE.FogExp2(fogColor, fogDensity);
    const sunDir = new THREE.Vector3(mr.sunDir[0], mr.sunDir[1], mr.sunDir[2]);
    this.sky = createSky(at?.skyTop ?? mr.skyTop, at?.skyBottom ?? mr.skyBottom, sunDir, at?.accentColor ?? mr.accentColor);
    this.scene.add(this.sky.mesh);
    this.lighting = createLighting(
      this.scene,
      sunDir,
      mr.sunColor,
      at?.ambientColor ?? mr.ambientColor,
      at?.accentColor ?? mr.accentColor,
      this.settings.quality,
    );
    this.effects = new Effects(this.scene, this.settings.quality, this.settings.particles * (this.settings.bloom ? 1 : 0.85));
    this.effects.setEnabled(true);
    this.scene.add(this.camera);
    this.cameraCtrl = new CameraController(this.camera, this.settings);
    this.cameraCtrl.view = this.settings.defaultView;

    // ---- REVIVAL RAIL SYSTEM: shared rail geometry + local energy renderer
    const REVIVAL_MODES: ReadonlySet<ModeId> = new Set([
      'relay', 'chase', 'duel', 'circuit', 'mega', 'convoy', 'titan', 'dominion', 'fluxfront',
      'survival', 'rush', 'free', 'story',
    ]);
    this.revivalLayout = mr.revival ?? null;
    this.revivalEnabled = !!this.revivalLayout && REVIVAL_MODES.has(config.mode) && !config.lab;
    if (this.revivalEnabled && this.revivalLayout) {
      this.revivalRails = new RevivalRails(this.scene, this.revivalLayout, mr.accentColor, this.settings.quality, 800, 78, mr.revivalRuntimes);
      this.revivalEnergy = new RevivalEnergy(this.scene, this.settings.quality);
    }

    // ---------- systems ----------
    this.magnets = new MagnetSystem(this.scene, this.physics, this.effects, this.audio);
    this.magnets.createFromSpecs(mr.magnetSpecs);

    this.abilityCtx = {
      scene: this.scene,
      physics: this.physics,
      effects: this.effects,
      audio: this.audio,
      magnets: this.magnets,
      time: 0,
      getPlayers: () => this.players,
      getPlayerById: (id) => this.players.find((p) => p.id === id) ?? null,
      isEnemy: (a, b) => this.isEnemy(a, b),
      damageEnemy: (target, attacker, amount, label, point) =>
        this.damagePlayer(target, attacker, amount, label, point ?? target.chestPosition),
      addShake: (amount) => this.addShake(amount),
    };
    this.abilities = new AbilitySystem(this.abilityCtx);

    this.projCtx = {
      scene: this.scene,
      physics: this.physics,
      effects: this.effects,
      audio: this.audio,
      magnets: this.magnets,
      time: 0,
      isEnemy: (a, b) => this.isEnemy(a, b),
      getPlayerByCollider: (handle) => this.getPlayerByCollider(handle),
      getPlayerById: (id) => this.getPlayerById(id),
      getObjectByCollider: (handle) => this.getObjectByCollider(handle),
      damagePlayer: (target, attacker, amount, label, point, crit) =>
        this.damagePlayer(target, attacker, amount, label, point, crit),
      findDomeShell: (point, attacker) => this.findDomeShell(point, attacker),
      damageDome: (dome, amount) => this.abilities.damageDome(dome, amount),
      onTetherAttach: (owner) => this.weapons.onTetherAttach(owner),
      onTetherEnd: (owner) => this.weapons.onTetherEnd(owner),
      onDiscReturn: (owner) => this.weapons.onDiscReturn(owner),
      onAnchorRemoved: (owner, refund) => {
        this.weapons.onAnchorRemoved(owner, refund);
        if (owner.isLocal) this.audio.reload();
      },
      onProjectileStep: (pos, owner) => this.mode.onProjectileNear?.(pos, owner),
    };
    this.projectiles = new ProjectileSystem(this.projCtx, 180);

    this.gadgets = new GadgetSystem({
      scene: this.scene,
      physics: this.physics,
      effects: this.effects,
      audio: this.audio,
      magnets: this.magnets,
      time: 0,
      getPlayers: () => this.players,
      getPlayerById: (id) => this.players.find((p) => p.id === id) ?? null,
      isEnemy: (a, b) => this.isEnemy(a, b),
      damageEnemy: (target, attacker, amount, label, point) =>
        this.damagePlayer(target, attacker, amount, label, point),
    });
    this.weaponCtx = {
      physics: this.physics,
      effects: this.effects,
      audio: this.audio,
      magnets: this.magnets,
      projectiles: this.projectiles,
      gadgets: this.gadgets,
      time: 0,
      isEnemy: (a, b) => this.isEnemy(a, b),
      getPlayers: () => this.players,
      getPlayerByCollider: (handle) => this.getPlayerByCollider(handle),
      getObjectByCollider: (handle) => this.getObjectByCollider(handle),
      damageEnemy: (target, attacker, amount, label, point, crit) =>
        this.damagePlayer(target, attacker, amount, label, point, crit),
      damageObject: (obj, amount, attacker) => this.damageObject(obj, amount, attacker),
      findDomeShell: (point, attacker) => this.findDomeShell(point, attacker),
      damageDome: (dome, amount) => this.abilities.damageDome(dome, amount),
      addShake: (amount) => this.addShake(amount),
      requestSlowMo: (scale, duration) => {
        this.slowMoScale = Math.min(this.slowMoScale, scale);
        this.slowMoT = Math.max(this.slowMoT, duration);
      },
      onShotFired: (player, weapon, charged) => this.onShotFired(player, weapon, charged),
      onScrapReload: (player) => this.onScrapReload(player),
      onAnchorPlaced: (player) => this.onAnchorPlaced(player),
    };
    this.weapons = new WeaponSystem(this.weaponCtx);

    this.viewmodel = new WeaponViewmodel(this.camera);

    // ---------- story course (linear stage layout: slabs, gates, swing anchors)
    if (config.mode === 'story') {
      const stage = config.story?.stage ? STORY_STAGE_MAP[config.story.stage] : null;
      if (stage) {
        this.storyLayout = buildStageLayout(stage, config.story?.ng === true);
        this.storyCourse = new StageCourse(this.storyLayout, mr.bounds, this.scene, this.physics);
      }
    }

    // ---------- players ----------
    this.spawnPlayers(def.teamSize);
    if (config.mode === 'battleroyale') {
      for (const p of this.players) p.noRespawn = true;
    }

    // ---------- mode ----------
    this.modeHost = {
      scene: this.scene,
      physics: this.physics,
      effects: this.effects,
      audio: this.audio,
      magnets: this.magnets,
      players: this.players,
      local: this.local,
      mapId: this.mapId,
      mapResult: mr,
      score: this.score,
      elapsed: 0,
      timeLeft: this.timeLeft,
      scoreLimit: this.scoreLimit,
      overtime: false,
      announce: (text, css) => this.announce(text, css),
      addScore: (team, amount) => this.addScore(team, amount),
      attribute: (team, label, points) => this.attribute(team, label, points),
      spawnCore: (pos) => this.spawnCore(pos ?? mr.coreSpawn ?? [0, 1.2, 0]),
      resetCore: () => this.resetCore(),
      clearCore: () => this.clearCore(),
      finishWithWinner: (team) => this.finishWithWinner(team),
      damagePlayer: (target, amount, label, point) => this.damagePlayer(target, null, amount, label, point),
      grantWeapon: (p, weaponId, slot) => this.grantBattleWeapon(p, weaponId, slot),
      boom: (x, y, z, color, r) => this.pushNetEvent({ k: 'boom', x, y, z, color, r }),
      say: (who, text) => this.deps.onStorySay?.(who, text),
      cityAction: (id) => this.deps.onCityAction?.(id),
      storyStage: config.story?.stage,
      storyNg: config.story?.ng === true,
      spawnAdds: (count, wave) => this.spawnAdds(count, wave),
      storyCourse: this.storyCourse,
      lang: this.deps.settings.language,
      brTeams: config.battle?.teams === true,
      input: this.input,
    };
    this.mode = createMode(config.mode, this.modeHost);

    this.moveDeps = {
      physics: this.physics,
      rails: mr.rails,
      railPaths: mr.railPaths,
      magDashTarget: null,
      swingAnchors: this.storyCourse?.anchorPoints,
      effects: this.effects,
      audio: this.audio,
      onRepulseJump: (p) => {
        if (p.isLocal) {
          this.cameraCtrl.addShake(0.25);
        }
      },
      onLand: (p, impact) => {
        if (p.isLocal) this.cameraCtrl.addShake(0.1 + impact * 0.35);
      },
    };

    // Reused every fixed step; only the volatile fields are refreshed in stepSim.
    this.botCtx = {
      physics: this.physics,
      players: this.players,
      local: this.local,
      time: 0,
      modeId: this.modeId,
      mapId: this.mapId,
      bounds: this.built.result.bounds,
      killY: this.built.result.killY,
      core: this.magnets.core,
      coreSpawn: this.built.result.coreSpawn,
      orb: null,
      dom: null,
      modeObj: null,
      convoy: null,
      titan: null,
      railPaths: mr.railPaths ?? null,
      isEnemy: (a, b) => this.isEnemy(a, b),
      getTetherState: (id) => {
        const t = this.projectiles.getTether(id);
        return { active: !!t && t.active, attached: !!t && t.attached };
      },
    };

    // camera starts on the local player
    this.cameraCtrl.yaw = this.local.yaw;
    this.cameraCtrl.pitch = 0;
    this.cameraCtrl.snap(this.local, this.physics, this.settings);

    this.projectiles.setPlayers(this.players);
    this.gadgets.setPlayers(this.players);
    for (const p of this.players) this.weapons.ensure(p);

    // Precompile every shader program while the deploy cinematic plays —
    // first-use compiles mid-fight are the classic "game freezes" hitch.
    this.deps.renderer?.compileAsync?.(this.scene, this.camera).catch(() => {});

    this.announce(`${MAPS[config.map].name} — ${def.name}`, '#9bf6ff');
    // CITYCORE is a hub, not a round — skip the pre-round freeze entirely.
    this.countdown = config.mode === 'city' ? 0 : config.mode === 'sandbox' || config.mode === 'training' ? 1.5 : 3.2;

    // ---- REVIVAL RAIL: the opening deploy rides the same energy pipeline.
    // Players start as energy bodies at their side's revival point while the
    // countdown runs; PREP/SELECT advance once the sim unfreezes at ENGAGE.
    if (this.revivalEnabled) this.beginInitialRevival();
  }

  // =========================================================================
  // Setup helpers
  // =========================================================================

  private spawnsFor(team: Team): SpawnPoint[] {
    const all = this.built.result.spawns;
    const list = all.filter((s) => s.team === team || s.team === 'any');
    if (list.length) return list;
    const fallback = all[0] ?? { pos: [0, 0.05, 0] as [number, number, number], yaw: 0, team: 'any' as const };
    return [fallback];
  }

  private randomSpawn(): SpawnPoint {
    const all = this.built.result.spawns;
    if (!all.length) return { pos: [0, 0.05, 0], yaw: 0, team: 'any' };
    this.freeSpawnCounter++;
    // pick a spawn away from the busiest cluster: deterministic spread works well
    const idx = (this.freeSpawnCounter * 5 + ((this.local?.position.x ?? 0) > 0 ? 3 : 0)) % all.length;
    return all[idx];
  }

  private nextBotName(used: Set<string>): string {
    for (const n of BOT_NAMES) {
      if (!used.has(n)) {
        used.add(n);
        return n;
      }
    }
    return `BOT-${used.size}`;
  }

  private makeBotRuntime(player: Player, ctrl: BotController): BotRuntime {
    const dir = new THREE.Vector3();
    return {
      player,
      ctrl,
      dir,
      move: { x: 0, y: 0, jumpPressed: false, jumpHeld: false, dashPressed: false, dashHeld: false, slideHeld: false, magnetHeld: false, swingPressed: false, aim: false },
      aim: { dir, aimPoint: new THREE.Vector3(), hasAimPoint: false, aiming: false, scoped: false },
      intent: { fireHeld: false, firePressed: false, fireReleased: false, altHeld: false, altPressed: false, reloadPressed: false },
    };
  }

  /**
   * SURVIVAL ARENA: spawn `count` hostile wave adds on team 1.
   * They stay dead once destroyed (Player.noRespawn) so waves can be cleared.
   */
  private spawnAdds(count: number, wave = 0): void {
    const cfg = this.config;
    const sp1 = this.spawnsFor(1);
    const all = this.built.result.spawns;
    let id = Math.max(0, ...this.players.map((p) => p.id)) + 1;
    for (let i = 0; i < count; i++) {
      const spawn = sp1.length
        ? sp1[Math.floor(Math.random() * sp1.length)]
        : all.length
          ? all[Math.floor(Math.random() * all.length)]
          : this.randomSpawn();
      const W2_MAIN: WeaponId[] = ['vector', 'smg', 'carbine', 'scatter', 'railgun', 'disc', 'lobber', 'flak', 'resonance', 'reclaimer', 'blade', 'gauntlets', 'spear', 'hammer', 'scythe', 'axe'];
      const a = W2_MAIN[(i * 2 + 1) % W2_MAIN.length];
      // SUB is a second normal weapon — bots swap with 1/2 like players.
      let b = W2_MAIN[(i * 3 + 2) % W2_MAIN.length];
      if (b === a) b = W2_MAIN[(W2_MAIN.indexOf(b) + 1) % W2_MAIN.length];
      // later waves rotate deeper into the archetype roster
      const archetype = ENEMY_ARCHETYPE_ORDER[(i + wave * 3) % ENEMY_ARCHETYPE_ORDER.length];
      const p = new Player(
        id++,
        `${ENEMY_ARCHETYPES[archetype].label}-${id}`,
        1,
        true,
        false,
        this.scene,
        this.physics,
        spawn,
        a,
        b,
        ABILITY_ORDER[(i + 1) % ABILITY_ORDER.length],
        TEAM_INFO[1].color,
      );
      p.noRespawn = true;
      this.players.push(p);
      const ctrl = new BotController(p, cfg.difficulty as Difficulty, { passive: false, mover: true, seat: i, archetype });
      this.bots.push(this.makeBotRuntime(p, ctrl));
    }
  }

  private spawnPlayers(teamSize: number): void {
    const cfg = this.config;
    const isBR = cfg.mode === 'battleroyale';
    const localName = (cfg.name ?? 'YOU').slice(0, 14);
    const primaryColor = cfg.primaryColor;
    const used = new Set<string>();
    let id = 1;

    const localTeam: Team = cfg.online ? cfg.online.team : 0;
    const localSpawn = this.spawnsFor(localTeam)[0];
    this.local = new Player(
      id++,
      localName,
      localTeam,
      false,
      true,
      this.scene,
      this.physics,
      localSpawn,
      // BATTLE ROYALE: everyone drops in armed with melee only — chests hold the real loot.
      isBR ? 'blade' : migrateMainId(cfg.weapon),
      // SUB is a second normal weapon: MAIN ids pass through, only legacy
      // gadget/chassis ids go through migrateSubId.
      isBR ? 'gauntlets' : isMainId(cfg.secondary) ? cfg.secondary : migrateSubId(cfg.secondary),
      cfg.ability,
      primaryColor ?? TEAM_INFO[localTeam].color,
    );
    this.players.push(this.local);
    this.local.netKey = cfg.online?.hostKey ?? null;
    this.local.weaponMods = cfg.weaponMods;
    this.local.weaponAccents = cfg.weaponAccents;
    // BATTLE EVOLUTION arsenal: the picked item's chassis becomes the slot's
    // WeaponId so chassis-keyed behaviours (heat, charge, arcs) stay correct.
    if (cfg.arsenal && !isBR) this.applyArsenal(this.local, cfg.arsenal);
    this.local.gearSpeedMult = cfg.gearSpeedMult ?? 1;
    this.local.syncWeaponModel();
    if (cfg.characterStyle) this.local.model.setCharacterStyle(cfg.characterStyle);

    // ---- remote human guests (host-authoritative online): real Player objects driven by network input
    const teamHumans: [number, number] = [0, 0];
    teamHumans[localTeam] = 1;
    const remoteSeats: NetSeatInfo[] = cfg.online?.seats ?? [];
    const remotePerTeam: [number, number] = [0, 0];
    for (const seat of remoteSeats) {
      const list = this.spawnsFor(seat.team);
      const spawn = list[remotePerTeam[seat.team] % Math.max(1, list.length)] ?? this.spawnsFor(seat.team)[0];
      remotePerTeam[seat.team]++;
      teamHumans[seat.team]++;
      const rp = new Player(
        id++,
        (seat.name || 'GUEST').slice(0, 14),
        seat.team,
        false,
        false,
        this.scene,
        this.physics,
        spawn,
        isBR ? 'blade' : migrateMainId(seat.weapon),
        isBR ? 'gauntlets' : isMainId(seat.secondary) ? seat.secondary : migrateSubId(seat.secondary),
        seat.ability,
        seat.primaryColor ?? TEAM_INFO[seat.team].color,
      );
      rp.netKey = seat.peerId;
      if (seat.arsenal && !isBR) this.applyArsenal(rp, seat.arsenal);
      this.players.push(rp);
      const rt: RemoteRuntime = {
        player: rp,
        key: seat.peerId,
        moveX: 0,
        moveY: 0,
        yaw: rp.yaw,
        pitch: 0,
        jumpHeld: false,
        dashHeld: false,
        slideHeld: false,
        fireHeld: false,
        altHeld: false,
        magnetHeld: false,
        edgeMask: 0,
        wheel: 0,
        lastSeq: -1,
        magnetMode: 'attract',
        rotateDir: 1,
        magnetTarget: null,
        flash: 0,
        hit: 0,
        hitKill: false,
        aiming: false,
        idle: 0,
        railSel: -1,
        railConfirm: false,
        useItem: 0,
        dropItem: 0,
        dir: new THREE.Vector3(),
        move: { x: 0, y: 0, jumpPressed: false, jumpHeld: false, dashPressed: false, dashHeld: false, slideHeld: false, magnetHeld: false, swingPressed: false, aim: false },
        aim: { dir: new THREE.Vector3(), aimPoint: new THREE.Vector3(), hasAimPoint: false, aiming: false, scoped: false },
        intent: { fireHeld: false, firePressed: false, fireReleased: false, altHeld: false, altPressed: false, reloadPressed: false },
      };
      this.remotes.set(rp.id, rt);
      this.remoteByKey.set(seat.peerId, rt);
    }
    const remoteCount = remoteSeats.length;

    const addBot = (
      team: Team,
      spawn: SpawnPoint,
      weapon: WeaponId,
      secondary: WeaponId,
      ability: Player['abilityId'],
      opts: { passive: boolean; mover: boolean; seat: number; archetype?: EnemyArchetype; storyBot?: boolean },
      color?: number,
    ): BotRuntime => {
      const p = new Player(
        id++,
        this.nextBotName(used),
        team,
        true,
        false,
        this.scene,
        this.physics,
        spawn,
        weapon,
        secondary,
        ability,
        color ?? TEAM_INFO[team].color,
      );
      if (opts.archetype) p.name = `${ENEMY_ARCHETYPES[opts.archetype].label}-${p.id}`;
      this.players.push(p);
      const ctrl = new BotController(p, cfg.difficulty as Difficulty, opts);
      const rt = this.makeBotRuntime(p, ctrl);
      this.bots.push(rt);
      return rt;
    };

    const MAIN_POOL: MainWeaponId[] = ['vector', 'smg', 'carbine', 'scatter', 'railgun', 'disc', 'lobber', 'flak', 'resonance', 'reclaimer', 'blade', 'gauntlets', 'spear', 'hammer', 'scythe', 'axe'];
    const pickWeapons = (seat: number, salt = 0): [WeaponId, WeaponId] => {
      const a = MAIN_POOL[(seat + salt) % MAIN_POOL.length];
      const b = MAIN_POOL[(seat * 3 + 2 + salt) % MAIN_POOL.length];
      return [a, b === a ? MAIN_POOL[(MAIN_POOL.indexOf(b) + 1) % MAIN_POOL.length] : b];
    };
    const pickAbility = (seat: number, offset = 0) => ABILITY_ORDER[(seat + offset) % 6];

    if (cfg.mode === 'sandbox') {
      return;
    }

    if (cfg.mode === 'training') {
      // passive practice targets on team 1
      const sp = this.spawnsFor(1);
      for (let i = 0; i < 4; i++) {
        const spawn = sp[i % sp.length];
        const [w1, w2] = pickWeapons(i, 0);
        addBot(1, spawn, w1, w2, pickAbility(i, 1), { passive: true, mover: false, seat: i });
      }
      return;
    }

    const fillBots = cfg.online ? cfg.online.fillBots !== false : true;
    if (!fillBots && cfg.mode !== 'battleroyale') {
      return;
    }

    if (cfg.mode === 'story') {
      // ZERO CURRENT: pre-placed hostiles from the linear course layout.
      // They spawn dormant (passive) inside their combat slab and activate
      // when the Operator crosses the slab boundary (slabBots dispatch).
      const layout = this.storyLayout;
      if (layout) {
        const bounds = this.built.result.bounds;
        // campaign hostiles use a mid-tier arsenal — no rail/mortar/lance-class
        // spike weapons so linear fights stay readable and fair
        const STORY_WPNS: WeaponId[] = ['coil', 'pulse', 'arc', 'scrap', 'flak', 'thrum'];
        let seat = 0;
        layout.slabs.forEach((slab, si) => {
          if (slab.kind !== 'combat') return;
          const bots: BotRuntime[] = [];
          for (const e of slab.enemies) {
            const w = layoutToWorld(layout.axis, e.pos, bounds);
            const from = new THREE.Vector3(w.x, 14, w.z);
            const hit = this.physics.raycast(from, _v1.set(0, -1, 0), 30);
            const spawn: SpawnPoint = { pos: [w.x, hit ? hit.point.y + 0.9 : 1.4, w.z], yaw: 0, team: 'any' };
            const w1 = STORY_WPNS[seat % STORY_WPNS.length];
            let w2 = STORY_WPNS[(seat * 2 + 3) % STORY_WPNS.length];
            if (w2 === w1) w2 = STORY_WPNS[(STORY_WPNS.indexOf(w1) + 1) % STORY_WPNS.length];
            const rt = addBot(1, spawn, w1, w2, pickAbility(seat, 0), {
              passive: true,
              mover: false,
              seat,
              archetype: e.arch,
              storyBot: true,
            });
            rt.player.noRespawn = true;
            bots.push(rt);
            seat++;
          }
          if (bots.length) this.slabBots.set(si, bots);
        });
      } else {
        // fallback (no course): loose wave on team 1
        const stage = cfg.story?.stage ? STORY_STAGE_MAP[cfg.story.stage] : null;
        const ngBonus = cfg.story?.ng ? 2 : 0;
        const count = Math.max(1, Math.min(10, (stage?.enemies ?? 4) + ngBonus));
        const sp = this.spawnsFor(1);
        for (let i = 0; i < count; i++) {
          const spawn = sp[i % Math.max(1, sp.length)] ?? this.spawnsFor(1)[0];
          const [w1, w2] = pickWeapons(i, 2);
          const archetype = ENEMY_ARCHETYPE_ORDER[(i + (stage ? stage.index : 0)) % ENEMY_ARCHETYPE_ORDER.length];
          addBot(1, spawn, w1, w2, pickAbility(i, 0), { passive: false, mover: true, seat: i, archetype });
        }
      }
      return;
    }

    if (cfg.mode === 'rush') {
 // BOSS RUSH: three ally wingmen support the Operator between bosses
      const sp = this.spawnsFor(0);
      for (let i = 0; i < 3; i++) {
        const spawn = sp[i % Math.max(1, sp.length)] ?? this.randomSpawn();
        const [w1, w2] = pickWeapons(i, 4);
        addBot(0, spawn, w1, w2, pickAbility(i, 0), { passive: false, mover: true, seat: i });
      }
      return;
    }

    if (cfg.mode === 'survival') {
      // SURVIVAL ARENA: SurvivalMode spawns wave 1+ via host.spawnAdds
      return;
    }

    if (cfg.mode === 'trial') {
      // TIME TRIAL: solo speed run, no bots
      return;
    }

    if (cfg.mode === 'base' || cfg.mode === 'city') {
      // STORY BASE / CITYCORE: solo hub walk, no bots
      return;
    }

    if (cfg.mode === 'free') {
      const total = Math.max(4, Math.min(8, cfg.teamSize ?? 8));
      const all = this.built.result.spawns;
      for (let i = 1 + remoteCount; i < total; i++) {
        const spawn = all.length ? all[(i * 3) % all.length] : this.randomSpawn();
        const [w1, w2] = pickWeapons(i, 1);
        // alternate pseudo-teams for visual variety only; FFA treats everyone as enemies
        addBot(i % 2 === 0 ? 0 : 1, spawn, w1, w2, pickAbility(i, 2), { passive: false, mover: false, seat: i });
      }
      return;
    }

    if (cfg.mode === 'battleroyale') {
      // BATTLE ROYALE: CPU count is host-configurable (default maxPlayers-9 — the
      // remaining seats stay open for mid-match drop-ins).
      const maxP = cfg.battle?.maxPlayers ?? 29;
      const botCount = Math.max(0, Math.min(maxP - 1, Math.round(cfg.battle?.cpu ?? maxP - 9)));
      const sp = this.spawnsFor(0);
      const allSpawns = this.built.result.spawns;
      const brTeams = cfg.battle?.teams === true;
      const teamCounts: [number, number] = [0, 0];
      for (const p of this.players) teamCounts[p.team]++;
      for (let i = 0; i < botCount; i++) {
        const spawn = allSpawns.length ? allSpawns[(i * 7) % allSpawns.length] : (sp[i % Math.max(1, sp.length)] ?? this.randomSpawn());
        // BATTLE ROYALE CPUs drop in melee-only like humans — guns come from chests/loot.
        const [w1, w2] = ['blade' as WeaponId, 'gauntlets' as WeaponId];
        // team royale: bots reinforce the smaller side; FFA keeps alternating pseudo-teams
        const bt = brTeams ? ((teamCounts[0] <= teamCounts[1] ? 0 : 1) as Team) : ((i % 2) as Team);
        if (brTeams) teamCounts[bt]++;
        addBot(bt, spawn, w1, w2, pickAbility(i, 1), { passive: false, mover: true, seat: i });
      }
      return;
    }

    // team modes: relay / duel / circuit / mega (bots fill the seats humans did not take)
    const size = Math.max(1, Math.min(6, teamSize));
    const sp0 = this.spawnsFor(0);
    const sp1 = this.spawnsFor(1);
    let seat = 0;
    for (let i = teamHumans[0]; i < size; i++) {
      const spawn = sp0[i % sp0.length];
      const [w1, w2] = pickWeapons(seat, 0);
      addBot(0, spawn, w1, w2, pickAbility(seat, 1), {
        passive: false,
        mover: cfg.mode !== 'circuit' && seat % 2 === 0,
        seat,
      });
      seat++;
    }
    for (let i = teamHumans[1]; i < size; i++) {
      const spawn = sp1[i % sp1.length];
      const [w1, w2] = pickWeapons(seat, 3);
      addBot(1, spawn, w1, w2, pickAbility(seat, 2), {
        passive: false,
        mover: cfg.mode !== 'circuit' && seat % 2 === 0,
        seat,
      });
      seat++;
    }
  }

  /** Add breakable practice targets in front of the local player (lobby practice range / BUILD LAB). */
  spawnPracticeTargets(announceText = 'PRACTICE RANGE — DESTROY THE TARGETS'): void {
    const p = this.local;
    const fwd = new THREE.Vector3(-Math.sin(p.yaw), 0, -Math.cos(p.yaw));
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const b = this.built.result.bounds;
    // [lateral offset, distance, size scale] in a fan in front of the spawn
    const layout: [number, number, number][] = [
      [0, 7.5, 1.15],
      [-3.6, 9, 0.95],
      [3.6, 9, 0.95],
      [0, 12, 1.35],
      [-6.2, 11.5, 0.8],
      [6.2, 11.5, 0.8],
      [-1.9, 15.2, 1.05],
      [1.9, 15.2, 1.05],
    ];
    layout.forEach(([lateral, dist, size], i) => {
      const pos = p.position.clone().addScaledVector(fwd, dist).addScaledVector(right, lateral);
      pos.x = THREE.MathUtils.clamp(pos.x, b.minX + 2, b.maxX - 2);
      pos.z = THREE.MathUtils.clamp(pos.z, b.minZ + 2, b.maxZ - 2);
      const half: [number, number, number] = [0.85 * size, 1.0 * size, 0.24];
      // drop onto the surface just below the spawn plane so targets sit on the deck
      const hit = this.physics.raycast(
        new THREE.Vector3(pos.x, p.position.y + 3.5, pos.z),
        new THREE.Vector3(0, -1, 0),
        7,
        p.collider,
      );
      const ground = hit ? hit.point.y : p.position.y;
      const y = ground + half[1] + 0.06;
      const color = i % 3 === 0 ? 0xffa42e : i % 3 === 1 ? 0x6fd8ff : 0xb46bff;
      const obj = this.magnets.addObject({
        type: 'panel',
        weight: 'light',
        position: [pos.x, y, pos.z],
        rotationY: p.yaw,
        half,
        fixed: true,
        breakable: true,
        hp: 44,
        color,
        label: 'PRACTICE TARGET',
      });
      this.effects.ring(obj.position.clone(), color, 2.2, 0.35);
    });
    this.announce(announceText, '#9bf6ff');
  }

  /** BUILD LAB: breakable target row for damage/free/tuning/compare tests. */
  spawnLabTargets(): void {
    this.spawnPracticeTargets('BUILD LAB — TARGET RANGE: FIRE AND MEASURE');
  }

  /** BUILD LAB: movable magnet-test objects (light / medium / heavy / plate) in front of the player. */
  spawnLabMagnetCourse(): void {
    const p = this.local;
    const fwd = new THREE.Vector3(-Math.sin(p.yaw), 0, -Math.cos(p.yaw));
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const b = this.built.result.bounds;
    const course: { lateral: number; dist: number; weight: 'light' | 'medium' | 'heavy'; half: [number, number, number]; color: number; label: string }[] = [
      { lateral: 0, dist: 8, weight: 'light', half: [0.55, 0.55, 0.55], color: 0x6fd8ff, label: 'LIGHT' },
      { lateral: -3.4, dist: 10.5, weight: 'medium', half: [0.85, 0.85, 0.85], color: 0xffa42e, label: 'MEDIUM' },
      { lateral: 3.4, dist: 10.5, weight: 'heavy', half: [1.15, 1.15, 1.15], color: 0xb46bff, label: 'HEAVY' },
      { lateral: 0, dist: 14, weight: 'light', half: [0.5, 0.16, 1.5], color: 0x4dffa8, label: 'PLATE' },
      { lateral: -6, dist: 13, weight: 'medium', half: [0.7, 0.7, 0.7], color: 0xff6b6b, label: 'MEDIUM' },
      { lateral: 6, dist: 13, weight: 'light', half: [0.7, 0.7, 0.7], color: 0xd8f6ff, label: 'LIGHT' },
    ];
    for (const c of course) {
      const pos = p.position.clone().addScaledVector(fwd, c.dist).addScaledVector(right, c.lateral);
      pos.x = THREE.MathUtils.clamp(pos.x, b.minX + 2, b.maxX - 2);
      pos.z = THREE.MathUtils.clamp(pos.z, b.minZ + 2, b.maxZ - 2);
      const hit = this.physics.raycast(
        new THREE.Vector3(pos.x, p.position.y + 3.5, pos.z),
        new THREE.Vector3(0, -1, 0),
        7,
        p.collider,
      );
      const ground = hit ? hit.point.y : p.position.y;
      this.magnets.addObject({
        type: 'crate',
        weight: c.weight,
        position: [pos.x, ground + c.half[1] + 0.05, pos.z],
        rotationY: p.yaw,
        half: c.half,
        fixed: false,
        breakable: false,
        color: c.color,
        label: `LAB ${c.label}`,
      });
    }
    this.announce('MAGNET TEST — ATTRACT / REPEL / ROTATE THE OBJECTS', '#9bf6ff');
  }

  resetLabStats(): void {
    this.labStats.shots = 0;
    this.labStats.hits = 0;
    this.labStats.damage = 0;
    this.labStats.broken = 0;
    this.labStats.playerHits = 0;
    this.labStats.crits = 0;
  }

  // =========================================================================
  // Public helpers
  // =========================================================================

  isEnemy(a: Player, b: Player): boolean {
    if (a.id === b.id) return false;
    if (this.modeId === 'free') return true;
    if (this.modeId === 'battleroyale') return this.config.battle?.teams === true ? a.team !== b.team : true;
    return a.team !== b.team;
  }

  getPlayerById(id: number): Player | null {
    for (const p of this.players) if (p.id === id) return p;
    return null;
  }

  getPlayerByCollider(handle: number): Player | null {
    for (const p of this.players) if (p.collider.handle === handle) return p;
    return null;
  }

  /** Aim assist: pick the enemy nearest the crosshair and hand its angular
   *  error to the camera, which pulls toward it while firing / aiming. */
  private updateAimAssist(input: InputManager): void {
    const cc = this.cameraCtrl;
    const off = () => cc.setAimAssist(0, 0, false);
    const p = this.local;
    const strength = this.settings.aimAssist;
    if (strength <= 0 || this.localMenuOpen || !p.alive) return off();
    if (!this.localAiming && !input.isDown('fire')) return off();
    const cp = p.chestPosition;
    let bestScore = Infinity;
    let bestYawErr = 0;
    let bestPitchErr = 0;
    for (const q of this.players) {
      if (q === p || !q.alive || !this.isEnemy(p, q)) continue;
      const dx = q.chestPosition.x - cp.x;
      const dy = q.chestPosition.y - cp.y;
      const dz = q.chestPosition.z - cp.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > 90 || dist < 1.5) continue;
      const tYaw = Math.atan2(-dx, -dz);
      const yawErr = Math.atan2(Math.sin(tYaw - cc.viewYaw), Math.cos(tYaw - cc.viewYaw));
      const horiz = Math.hypot(dx, dz);
      const pitchErr = Math.atan2(dy, Math.max(0.5, horiz)) - cc.viewPitch;
      if (Math.abs(yawErr) > 0.42 || Math.abs(pitchErr) > 0.45) continue;
      const score = Math.abs(yawErr) * 1.4 + Math.abs(pitchErr) + dist * 0.004;
      if (score < bestScore) {
        bestScore = score;
        bestYawErr = yawErr;
        bestPitchErr = pitchErr;
      }
    }
    if (bestScore === Infinity) return off();
    cc.setAimAssist(
      THREE.MathUtils.clamp(bestYawErr, -0.24, 0.24),
      THREE.MathUtils.clamp(bestPitchErr, -0.2, 0.2),
      true,
    );
  }

  getObjectByCollider(handle: number): MagneticObject | null {
    return this.magnets.byCollider.get(handle) ?? null;
  }

  addShake(amount: number): void {
    if (!this.local.alive) return;
    this.cameraCtrl.addShake(amount);
  }

  announce(text: string, css = '#9bf6ff'): void {
    this.announcement = { text, css, until: this.time + 2.4 };
  }

  // =========================================================================
  // ARENA EVENTS
  // =========================================================================

  private tickArenaEvents(): void {
    if (!this.arenaEventsOn) return;
    if (this.arenaEvent) {
      if (this.time >= this.arenaEvent.until) {
        this.announce(`${ARENA_EVENTS[this.arenaEvent.id].name} COMPLETE`, '#9bf6ff');
        this.arenaEvent = null;
        this.nextArenaEventAt = this.time + 75 + Math.random() * 45;
      }
      return;
    }
    if (this.time < this.nextArenaEventAt) return;
    const roll = Math.random();
    if (roll < SALVAGE_CHANCE) {
      this.spawnSalvageDrop();
      this.nextArenaEventAt = this.time + 60 + Math.random() * 40;
      return;
    }
    if (roll < SALVAGE_CHANCE + REINFORCE_CHANCE) {
      this.spawnReinforcements();
      this.nextArenaEventAt = this.time + 60 + Math.random() * 40;
      return;
    }
    const id = ARENA_EVENT_IDS[this.arenaEventSeq++ % ARENA_EVENT_IDS.length];
    const def = ARENA_EVENTS[id];
    this.arenaEvent = { id, until: this.time + def.duration };
    this.announce(`ARENA EVENT — ${def.name}`, def.css);
    this.audio.magnetStart();
  }

  /** Multiply player modifiers by the active arena event (runs after ability modifiers). */
  private applyArenaEvent(): void {
    const ev = this.arenaEvent;
    if (!ev) return;
    const def = ARENA_EVENTS[ev.id];
    for (const p of this.players) {
      if (!p.alive) continue;
      p.magnetForceMultiplier *= def.force;
      p.magnetRangeMultiplier *= def.range;
      p.energyCostMultiplier *= def.cost;
      p.speedMultiplier *= def.speed;
    }
  }

  /** Instant event: drop breakable supply caches around living players. */
  private spawnSalvageDrop(): void {
    const b = this.built.result.bounds;
    const anchors = this.players.filter((p) => p.alive);
    const colors = [0xffa42e, 0x6fd8ff, 0xb46bff, 0x4dffa8];
    for (let i = 0; i < 8; i++) {
      const anchor = anchors.length ? anchors[i % anchors.length] : this.local;
      const ang = Math.random() * Math.PI * 2;
      const dist = 6 + Math.random() * 9;
      const pos = anchor.position
        .clone()
        .add(new THREE.Vector3(Math.cos(ang) * dist, 0, Math.sin(ang) * dist));
      pos.x = THREE.MathUtils.clamp(pos.x, b.minX + 2, b.maxX - 2);
      pos.z = THREE.MathUtils.clamp(pos.z, b.minZ + 2, b.maxZ - 2);
      const hit = this.physics.raycast(
        new THREE.Vector3(pos.x, anchor.position.y + 5, pos.z),
        new THREE.Vector3(0, -1, 0),
        14,
      );
      if (!hit) continue;
      const half: [number, number, number] = [0.8, 0.9, 0.22];
      const color = colors[i % colors.length];
      const obj = this.magnets.addObject({
        type: 'panel',
        weight: 'light',
        position: [pos.x, hit.point.y + half[1] + 0.05, pos.z],
        half,
        fixed: true,
        breakable: true,
        hp: 44,
        color,
        label: 'SUPPLY CACHE',
      });
      this.effects.ring(obj.position.clone(), color, 2.0, 0.3);
    }
    this.announce('SALVAGE DROP — BREAK THE CACHES', '#ffd27a');
    this.audio.magnetSet(1);
  }

  /** Instant event: restore HP to every living player. */
  private spawnReinforcements(): void {
    for (const p of this.players) {
      if (p.alive) p.heal(35);
    }
    this.announce('REINFORCEMENTS — HP RESTORED', '#4dffa8');
    this.audio.magnetSet(0.5);
  }

  private arenaEventView(): { name: string; css: string; left: number } | null {
    const ev = this.arenaEvent;
    if (!ev) return null;
    return { name: ARENA_EVENTS[ev.id].name, css: ARENA_EVENTS[ev.id].css, left: Math.max(0, ev.until - this.time) };
  }

  /** Compact form for NetSnapshot (guests mirror the HUD chip). */
  private arenaEventNet(): { n: string; c: string; l: number } | null {
    const ev = this.arenaEvent;
    if (!ev) return null;
    const def = ARENA_EVENTS[ev.id];
    return { n: def.name, c: def.css, l: Math.max(0, ev.until - this.time) };
  }

  addScore(team: 0 | 1, amount: number): void {
    this.score[team] += amount;
  }

  attribute(team: 0 | 1, label: string, points: number): void {
    // credit players of that team that are near the action / alive
    for (const p of this.players) {
      if (p.team !== team || !p.alive) continue;
      if (this.modeId === 'free') continue;
      p.stats.score += points * 100;
      p.stats.objective += points;
      p.addAbility(ABILITY.objectiveGain);
      if (p.isLocal) {
        this.announce(`${label}  +${points}`, team === 0 ? '#2fe6ff' : '#ffa42e');
      }
    }
  }

  spawnCore(pos: [number, number, number]): void {
    if (this.magnets.core) {
      this.resetCoreTo(pos);
      return;
    }
    const core = this.magnets.addCore(pos, 1.0);
    core.lastMovedBy = null;
    core.homePos.set(pos[0], pos[1], pos[2]);
  }

  private resetCoreTo(pos: [number, number, number]): void {
    const core = this.magnets.core;
    if (!core) return;
    core.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    core.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    core.body.setTranslation({ x: pos[0], y: pos[1], z: pos[2] }, true);
    core.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    core.lastMovedBy = null;
    core.lastPos.set(pos[0], pos[1], pos[2]);
    core.position.set(pos[0], pos[1], pos[2]);
  }

  resetCore(): void {
    const core = this.magnets.core;
    if (!core) {
      this.spawnCore(this.built.result.coreSpawn ?? [0, 1.2, 0]);
      return;
    }
    const home = this.built.result.coreSpawn ?? [0, 1.2, 0];
    core.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    core.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    core.body.setTranslation({ x: home[0], y: home[1], z: home[2] }, true);
    core.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    core.lastMovedBy = null;
    core.lastPos.set(home[0], home[1], home[2]);
    core.distanceAccum = 0;
    core.position.set(home[0], home[1], home[2]);
  }

  /** BATTLE EVOLUTION: resolve arsenal item picks into chassis + stat blocks on any player. */
  private applyArsenal(
    player: Player,
    pick: { main: string; sub: string; mainSkin?: string; subSkin?: string; subGear?: string },
  ): void {
    const stats: Partial<Record<WeaponId, WeaponStatBlock>> = {};
    const labels: Partial<Record<WeaponId, string>> = {};
    const accents: Partial<Record<WeaponId, number>> = {};
    const models: Partial<Record<WeaponId, import('../../shared/arsenal').ArsenalModel>> = {};
    const main = arsenalStatBlock(pick.main, pick.mainSkin ?? null);
    const sub = arsenalStatBlock(pick.sub, pick.subSkin ?? null);
    // WEAPON OVERHAUL 2.0: arsenal chassis ids migrate to the new MAIN/SUB
    // equipment ids. Arsenal becomes cosmetic-only — stats are fixed.
    // MAIN resolves through the class→equipment map (covers all 16 mains);
    // SUB prefers the explicit gadget pick, else migrates the chassis.
    const mainId = main ? (main.equipId as MainWeaponId) : null;
    const subGear = pick.subGear && isSubId(pick.subGear) ? (pick.subGear as SubId) : null;
    // SUB is a second normal weapon (switched with 1/2). Prefer the arsenal
    // item's equipment id; legacy gadget picks remain supported as fallback.
    const subId: WeaponId | null = sub
      ? (sub.equipId as WeaponId)
      : subGear ?? (isSubId(pick.sub) ? (pick.sub as SubId) : migrateSubId(pick.sub));
    if (main && mainId) {
      player.weapon = mainId;
      labels[mainId] = main.name;
      accents[mainId] = main.color;
      models[mainId] = main.model;
    }
    if (subId) {
      player.secondary = subId;
      if (subGear) {
        const sd = subDef(subGear);
        labels[subId] = sd.name;
        accents[subId] = sd.color;
      } else if (sub) {
        labels[subId] = sub.name;
        accents[subId] = sub.color;
        models[subId] = sub.model;
      }
    }
    player.weaponStats = stats;
    player.weaponLabels = labels;
    player.weaponModels = models;
    // Slot-keyed copies — v2 weapons use fixed stats; labels/accents/models
    // carry the arsenal skin through to the model + HUD.
    player.slotStats = [null, null];
    player.slotLabels = [main?.name ?? null, sub?.name ?? null];
    player.slotAccents = [main?.color ?? null, sub?.color ?? null];
    player.slotModels = [main?.model ?? null, sub?.model ?? null];
    player.arsenalPick = pick;
    player.weaponAccents = { ...(player.weaponAccents ?? {}), ...accents };
    player.syncWeaponModel();
  }

  clearCore(): void {
    if (this.magnets.core) {
      this.magnets.removeObject(this.magnets.core);
      this.magnets.core = null;
    }
  }

  private respawnPlayer(p: Player): void {
    if (p.revivalPhase !== REVIVAL_PHASE.NONE) return; // already inside the energy pipeline
    if (p.noRespawn) {
      // wave adds in SURVIVAL ARENA stay down
      p.respawnTimer = 600;
      return;
    }
    // ---- REVIVAL RAIL SYSTEM: energy-form pipeline instead of instant teleport
    if (this.revivalEnabled && this.revivalLayout) {
      this.beginRevival(p);
      return;
    }
    let spawn: SpawnPoint;
    const storySpawn = this.modeId === 'story' && p.isLocal ? (this.mode.respawnSpawn?.() ?? null) : null;
    if (storySpawn) {
      spawn = storySpawn;
    } else if (this.modeId === 'free') {
      spawn = this.randomSpawn();
    } else {
      const list = this.spawnsFor(p.team);
      const idx = this.spawnCounter[p.team]++;
      spawn = list[Math.abs(idx) % list.length];
    }
    p.respawn(spawn);
    this.effects.burst(p.chestPosition, TEAM_INFO[p.team].color, {
      count: 22, speed: 4.5, size: 0.11, life: 0.6,
    });
    this.weapons.resetPlayer(p);
    this.abilities.onPlayerRespawn(p);
    this.mode.onRespawn?.(p, this.time);
    if (p.isLocal) {
      this.cameraCtrl.yaw = p.yaw;
      this.cameraCtrl.pitch = 0;
      this.cameraCtrl.snap(p, this.physics, this.settings);
      this.audio.respawn();
      this.damageFlash = 0;
    }
  }

  // =========================================================================
  // REVIVAL RAIL SYSTEM — energy-form respawn pipeline
  // =========================================================================

  /** Park the dead player at their side's revival point and start the energy gather. */
  private beginRevival(p: Player): void {
    const layout = this.revivalLayout;
    if (!layout) return;
    p.revivalPhase = REVIVAL_PHASE.PREP;
    p.revivalSide = p.team === 1 ? 1 : 0;
    p.revivalRail = 1;
    p.revivalRailGlobal = -1;
    p.revivalT = 0;
    p.revivalTimer = REVIVAL_TIMING.prep;
    p.revivalMatK = 0;
    p.revivalConfirmPending = false;
    p.revivalLaunchK = 1;
    const sd = p.revivalSide === 0 ? layout.left : layout.right;
    p.position.set(sd.point[0], sd.point[1] - 0.95, sd.point[2]);
    p.prevPosition.copy(p.position);
    p.velocity.set(0, 0, 0);
    p.yaw = sd.yaw;
    p.modelYaw = sd.yaw + Math.PI;
    p.syncToPhysics();
    const accent = TEAM_INFO[p.team]?.color ?? this.built.result.accentColor;
    this.effects.burst(_v1.set(sd.point[0], sd.point[1], sd.point[2]), accent, {
      count: 26, speed: 5, size: 0.12, life: 0.7,
    });
    this.effects.ring(_v1.set(sd.point[0], sd.point[1] - 1, sd.point[2]), accent, 3.2);
    if (p.isLocal) this.audio.revivalForm();
  }

  /**
   * Match-start deploy: every combatant (except noRespawn anchors like story
   * hosts and wave adds) enters the revival pipeline instead of spawning as a
   * humanoid. No death is recorded — this is a deployment, not a kill.
   */
  private beginInitialRevival(): void {
    for (const p of this.players) {
      if (p.noRespawn || p.revivalPhase !== REVIVAL_PHASE.NONE) continue;
      p.alive = false;
      p.health = 0;
      p.deathTime = 0;
      p.respawnTimer = 0;
      p.invuln = 0;
      p.velocity.set(0, 0, 0);
      this.beginRevival(p);
    }
  }

  /** HUD rail-picker: highlight rail i while selecting (0..2). */
  railSelect(i: number): void {
    if (this.local.revivalPhase === REVIVAL_PHASE.SELECT && i >= 0 && i <= 2) {
      this.local.revivalRail = i;
      this.audio.uiClick();
    }
  }

  /** HUD rail-picker: confirm the highlighted rail. */
  railConfirm(): void {
    if (this.local.revivalPhase === REVIVAL_PHASE.SELECT) {
      this.local.revivalConfirmPending = true;
      this.audio.uiClick();
    }
  }

  /** Local player (or host on behalf of input) confirms the highlighted rail. */
  confirmRevivalRail(p: Player): void {
    const layout = this.revivalLayout;
    if (!layout || p.revivalPhase !== REVIVAL_PHASE.SELECT) return;
    p.revivalRailGlobal = revivalGlobalRail(p.revivalSide, p.revivalRail);
    const def = revivalRailDef(layout, p.revivalSide, p.revivalRail);
    p.revivalRailA.set(def.a[0], def.a[1], def.a[2]);
    p.revivalRailB.set(def.b[0], def.b[1], def.b[2]);
    p.revivalPhase = REVIVAL_PHASE.RAIL;
    p.revivalT = 0;
    p.revivalLaunchFrom.copy(p.position);
    p.revivalLaunchK = 0;
    p.revivalConfirmPending = false;
    const rt = this.remotes.get(p.id);
    if (rt) rt.railConfirm = false; // consume any stale confirm flag
    this.revivalRails?.pulse(p.revivalRailGlobal);
    this.effects.ring(p.position.clone().setY(p.position.y + 0.4), TEAM_INFO[p.team].color, 2.4);
    if (p.isLocal) this.audio.revivalLaunch();
  }

  /** Advance every player through the revival pipeline (fixed-step). */
  private updateRevival(dt: number): void {
    const layout = this.revivalLayout;
    if (!layout) return;
    const bounds = this.built.result.bounds;
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cz = (bounds.minZ + bounds.maxZ) / 2;
    const center = _v3.set(cx, 1, cz);
    for (const p of this.players) {
      if (p.revivalPhase === REVIVAL_PHASE.NONE) continue;
      const sd = p.revivalSide === 0 ? layout.left : layout.right;
      switch (p.revivalPhase) {
        case REVIVAL_PHASE.PREP: {
          p.revivalTimer -= dt;
          p.position.set(sd.point[0], sd.point[1] - 0.95 + Math.sin(this.time * 7 + p.id) * 0.05, sd.point[2]);
          p.velocity.set(0, 0, 0);
          p.syncToPhysics();
          if (p.revivalTimer <= 0) {
            p.revivalPhase = REVIVAL_PHASE.SELECT;
            p.revivalTimer = p.isBot ? 0.7 + (p.id % 3) * 0.35 : REVIVAL_TIMING.select;
            p.revivalRail = p.isBot ? p.id % 3 : 1;
          }
          break;
        }
        case REVIVAL_PHASE.SELECT: {
          p.revivalTimer -= dt;
          p.position.set(sd.point[0], sd.point[1] - 0.95 + Math.sin(this.time * 7 + p.id) * 0.05, sd.point[2]);
          p.velocity.set(0, 0, 0);
          p.syncToPhysics();
          if (p.isBot) {
            // bots drift their highlight then commit on their own timer
            p.revivalRail = (p.id * 5 + Math.floor(this.time * 1.4)) % 3;
            if (p.revivalTimer <= 0) this.confirmRevivalRail(p);
          } else {
            const rt = this.remotes.get(p.id);
            if (rt) {
              if (rt.railSel >= 0) p.revivalRail = rt.railSel;
              if (rt.railConfirm) {
                rt.railConfirm = false;
                this.confirmRevivalRail(p);
              } else if (p.revivalTimer <= 0) {
                this.confirmRevivalRail(p);
              }
            } else {
              // local human player
              if (p.revivalConfirmPending || p.revivalTimer <= 0) this.confirmRevivalRail(p);
            }
          }
          break;
        }
        case REVIVAL_PHASE.RAIL: {
          const g = p.revivalRailGlobal;
          const side: 0 | 1 = g >= 3 ? 1 : 0;
          const rail = ((g % 3) + 3) % 3;
          const def = revivalRailDef(layout, side, rail);
          // Custom stages may back this slot with a spline rail path —
          // ride the sampled curve instead of the straight a→b lerp.
          const spline = this.built.result.revivalRuntimes?.[side]?.[rail] ?? null;
          p.revivalT = Math.min(1, p.revivalT + (dt * REVIVAL_TIMING.railSpeed) / Math.max(1, spline ? spline.length : Math.hypot(
            def.b[0] - def.a[0], def.b[1] - def.a[1], def.b[2] - def.a[2])));
          const t = p.revivalT;
          let rx: number, ry: number, rz: number, tx: number, ty: number, tz: number;
          if (spline) {
            const smp = railPathPointAt(spline, t * spline.length);
            rx = smp.pos[0]; ry = smp.pos[1]; rz = smp.pos[2];
            tx = smp.tan[0]; ty = smp.tan[1]; tz = smp.tan[2];
          } else {
            rx = def.a[0] + (def.b[0] - def.a[0]) * t;
            ry = def.a[1] + (def.b[1] - def.a[1]) * t;
            rz = def.a[2] + (def.b[2] - def.a[2]) * t;
            const il = 1 / Math.max(0.001, Math.hypot(def.b[0] - def.a[0], def.b[1] - def.a[1], def.b[2] - def.a[2]));
            tx = (def.b[0] - def.a[0]) * il; ty = (def.b[1] - def.a[1]) * il; tz = (def.b[2] - def.a[2]) * il;
          }
          // launch blend: ease the energy body from the select point onto the
          // rail over the first ~0.22s so the fan offset never pops
          if (p.revivalLaunchK < 1) {
            p.revivalLaunchK = Math.min(1, p.revivalLaunchK + dt / 0.22);
            const e = p.revivalLaunchK * p.revivalLaunchK * (3 - 2 * p.revivalLaunchK);
            p.position.set(
              p.revivalLaunchFrom.x + (rx - p.revivalLaunchFrom.x) * e,
              p.revivalLaunchFrom.y + (ry - p.revivalLaunchFrom.y) * e,
              p.revivalLaunchFrom.z + (rz - p.revivalLaunchFrom.z) * e,
            );
          } else {
            p.position.set(rx, ry, rz);
          }
          const vScale = p.revivalLaunchK * REVIVAL_TIMING.railSpeed;
          p.velocity.set(tx * vScale, ty * vScale, tz * vScale);
          // face along the rail
          p.yaw = Math.atan2(-tx, -tz);
          p.modelYaw = p.yaw + Math.PI;
          p.syncToPhysics();
          if (t >= 1) {
            // ---- RAIL_EXITING: converge on the materialize point
            this.resolveMaterialize(p, def);
            p.revivalExitFrom.copy(p.position);
            p.revivalPhase = REVIVAL_PHASE.EXIT;
            const dist = p.revivalExitFrom.distanceTo(p.revivalMat);
            p.revivalTimer = THREE.MathUtils.clamp(dist / 90, REVIVAL_TIMING.exit * 0.6, 0.55);
          }
          break;
        }
        case REVIVAL_PHASE.EXIT: {
          p.revivalTimer -= dt;
          const total = THREE.MathUtils.clamp(p.revivalExitFrom.distanceTo(p.revivalMat) / 90, REVIVAL_TIMING.exit * 0.6, 0.55);
          const k = 1 - Math.max(0, p.revivalTimer) / Math.max(0.001, total);
          const e = k * k * (3 - 2 * k); // smoothstep
          p.position.lerpVectors(p.revivalExitFrom, p.revivalMat, e);
          p.velocity.subVectors(p.revivalMat, p.revivalExitFrom).multiplyScalar(1 / Math.max(0.001, total));
          p.syncToPhysics();
          if (p.revivalTimer <= 0) {
            p.revivalPhase = REVIVAL_PHASE.MATERIALIZE;
            p.revivalTimer = REVIVAL_TIMING.materialize;
            p.revivalMatK = 0;
            this.effects.burst(p.revivalMat.clone().setY(p.revivalMat.y + 1), TEAM_INFO[p.team].color, {
              count: 30, speed: 6, size: 0.13, life: 0.8,
            });
          }
          break;
        }
        case REVIVAL_PHASE.MATERIALIZE: {
          p.revivalTimer -= dt;
          const total = REVIVAL_TIMING.materialize;
          p.revivalMatK = THREE.MathUtils.clamp(1 - p.revivalTimer / total, 0, 1);
          p.position.copy(p.revivalMat);
          p.velocity.set(0, 0, 0);
          p.syncToPhysics();
          // face the stage centre as the body forms
          p.yaw = Math.atan2(-(center.x - p.position.x), -(center.z - p.position.z));
          p.modelYaw = p.yaw + Math.PI;
          if (p.revivalTimer <= 0) this.finalizeRevival(p);
          break;
        }
        default:
          break;
      }
    }
  }

  /** Resolve the humanoid spawn point on the stage floor near the rail terminus. */
  private resolveMaterialize(p: Player, def: { spawn: [number, number, number] }): void {
    const [sx, sy, sz] = def.spawn;
    // ZERO CURRENT story checkpoints override the materialize point for the local player
    if (this.modeId === 'story' && p.isLocal) {
      const cp = this.mode.respawnSpawn?.() ?? null;
      if (cp) {
        p.revivalMat.set(cp.pos[0], cp.pos[1] + 0.05, cp.pos[2]);
        return;
      }
    }
    // raycast down from above the spawn hint to land on real geometry
    const hit = this.physics.raycast(
      new THREE.Vector3(sx, sy + 18, sz),
      new THREE.Vector3(0, -1, 0),
      40,
      p.collider,
    );
    if (hit) {
      p.revivalMat.set(sx, hit.point.y + 0.06, sz);
      return;
    }
    // fallback: nearest authored spawn keeps players on valid ground
    const list = this.modeId === 'free' ? this.built.result.spawns : this.spawnsFor(p.team);
    let best = list[0];
    let bd = Infinity;
    for (const s of list) {
      const d = (s.pos[0] - sx) ** 2 + (s.pos[2] - sz) ** 2;
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    p.revivalMat.set(best.pos[0], best.pos[1] + 0.05, best.pos[2]);
  }

  /** The humanoid model appears for the first time — pipeline complete. */
  private finalizeRevival(p: Player): void {
    p.position.copy(p.revivalMat);
    p.prevPosition.copy(p.position);
    p.spawnPosition.copy(p.position);
    p.velocity.set(0, 0, 0);
    p.health = p.maxHealth;
    p.energy = MAGNET.maxEnergy;
    p.alive = true;
    p.invuln = PLAYER.spawnProtection;
    p.timeSinceDamage = 99;
    p.timeSinceEnergyUse = 99;
    p.respawnTimer = 0;
    p.deathTime = 0;
    p.airJumpUsed = false;
    p.sliding = false;
    p.railRide = false;
    p.railPathIdx = -1;
    p.wallCling = false;
    p.swingAnchor = null;
    p.wallRunTime = 0;
    p.dashCooldown = 0;
    p.slideCooldown = 0;
    p.railCooldown = 0;
    p.revivalPhase = REVIVAL_PHASE.NONE;
    p.revivalRailGlobal = -1;
    p.revivalT = 0;
    p.revivalMatK = 0;
    p.revivalConfirmPending = false;
    p.revivalLaunchK = 1;
    p.polarity = 0;
    p.polarityTimer = 0;
    p.polarityOwnerId = -1;
    p.model.root.visible = true;
    p.model.root.rotation.set(0, p.modelYaw, 0);
    p.model.root.position.copy(p.position);
    p.model.root.scale.setScalar(1);
    p.spawnFlash = 1;
    p.syncToPhysics();
    this.weapons.resetPlayer(p);
    this.abilities.onPlayerRespawn(p);
    this.mode.onRespawn?.(p, this.time);
    const chest = p.chestPosition.clone();
    this.effects.burst(chest, TEAM_INFO[p.team].color, {
      count: 26, speed: 5.5, size: 0.12, life: 0.7,
    });
    this.effects.ring(chest.clone().setY(p.position.y + 0.15), TEAM_INFO[p.team].color, 3.4);
    if (p.isLocal) {
      this.cameraCtrl.yaw = p.yaw;
      this.cameraCtrl.pitch = 0;
      this.audio.respawn();
      this.damageFlash = 0;
    }
  }

  /** Feed the cinematic camera director with the LOCAL player's revival state. */
  private updateLocalRevivalCamera(): void {
    const lp = this.local;
    const layout = this.revivalLayout;
    this.cameraCtrl.revivalInfo = null;
    if (!this.revivalEnabled || !layout || lp.revivalPhase === REVIVAL_PHASE.NONE) return;
    const info = this.revivalCamInfo;
    const side = lp.revivalSide;
    const sd = side === 0 ? layout.left : layout.right;
    info.phase = lp.revivalPhase;
    info.side = side;
    info.point.set(sd.point[0], sd.point[1], sd.point[2]);
    if (lp.revivalPhase >= REVIVAL_PHASE.RAIL && lp.revivalRailGlobal >= 0) {
      info.railA.copy(lp.revivalRailA);
      info.railB.copy(lp.revivalRailB);
    } else {
      const ri = lp.revivalPhase === REVIVAL_PHASE.SELECT ? lp.revivalRail : 1;
      const def = revivalRailDef(layout, side, ri);
      info.railA.set(def.a[0], def.a[1], def.a[2]);
      info.railB.set(def.b[0], def.b[1], def.b[2]);
    }
    info.orb.set(lp.position.x, lp.position.y + 1.1, lp.position.z);
    info.mat.copy(lp.revivalMat);
    const b = this.built.result.bounds;
    info.center.set((b.minX + b.maxX) / 2, 1, (b.minZ + b.maxZ) / 2);
    info.minX = b.minX;
    info.maxX = b.maxX;
    info.minZ = b.minZ;
    info.maxZ = b.maxZ;
    this.cameraCtrl.revivalInfo = info;
  }

  /** Render-rate: local rail highlight (this client only), occupied glow, energy bodies. */
  private updateRevivalVisuals(dt: number): void {
    const rails = this.revivalRails;
    const energy = this.revivalEnergy;
    if (!this.revivalEnabled || !rails || !energy) return;
    const lp = this.local;

    // ---- THIS client's selection highlight — never shared, never broadcast
    let highlight = -1;
    if (lp.revivalPhase === REVIVAL_PHASE.SELECT) {
      highlight = revivalGlobalRail(lp.revivalSide, lp.revivalRail);
    }
    rails.setLocalHighlight(highlight);

    // ---- occupied rails glow for everyone (shared gameplay state)
    rails.clearOccupied();
    for (const p of this.players) {
      if (p.revivalPhase === REVIVAL_PHASE.RAIL && p.revivalRailGlobal >= 0) {
        rails.setOccupied(p.revivalRailGlobal, true);
      }
    }

    // ---- energy bodies for every player inside the pipeline
    const entries = this.energyEntries;
    entries.length = 0;
    for (const p of this.players) {
      const ph = p.revivalPhase;
      if (ph === REVIVAL_PHASE.NONE) continue;
      const yOff = ph === REVIVAL_PHASE.RAIL ? 0.75 : 1.15;
      let intensity = 0.7;
      let mode: EnergyEntry['mode'] = 0;
      if (ph === REVIVAL_PHASE.PREP) intensity = 0.45;
      else if (ph === REVIVAL_PHASE.SELECT) intensity = 0.85;
      else if (ph === REVIVAL_PHASE.RAIL) {
        intensity = 1;
        mode = 1;
      } else if (ph === REVIVAL_PHASE.EXIT) {
        intensity = 0.9;
        mode = 1;
      } else if (ph === REVIVAL_PHASE.MATERIALIZE) {
        intensity = 0.5 + p.revivalMatK * 0.7;
        mode = 2;
      }
      entries.push({
        key: p.id,
        x: p.position.x,
        y: p.position.y + yOff,
        z: p.position.z,
        vx: p.velocity.x,
        vy: p.velocity.y,
        vz: p.velocity.z,
        intensity,
        color: TEAM_INFO[p.team]?.color ?? this.built.result.accentColor,
        mode,
      });
    }
    energy.sync(entries, dt, this.time, this.camera.position);
    energy.update(dt);
    rails.update(dt, this.time, this.camera.position);
  }

  // =========================================================================
  // Online (host-authoritative): remote input, bot takeover, snapshots
  // =========================================================================

  /** Apply an input frame received from a remote guest. Edge presses accumulate until the next step. */
  applyRemoteInput(key: string, msg: NetInputMsg): void {
    const rt = this.remoteByKey.get(key);
    if (!rt || !msg) return;
    const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
    rt.moveX = THREE.MathUtils.clamp(num(msg.mx), -1, 1);
    rt.moveY = THREE.MathUtils.clamp(num(msg.my), -1, 1);
    rt.yaw = num(msg.yaw, rt.yaw);
    rt.pitch = THREE.MathUtils.clamp(num(msg.pitch, rt.pitch), -1.32, 1.32);
    rt.jumpHeld = !!msg.jh;
    rt.dashHeld = !!msg.dh;
    rt.slideHeld = !!msg.sh;
    rt.fireHeld = !!msg.fh;
    rt.altHeld = !!msg.ah;
    rt.magnetHeld = !!msg.mh;
    rt.edgeMask |= (num(msg.e) | 0) & 0xfff;
    const iu = Math.round(num(msg.iu));
    if (iu === 1 || iu === 2) rt.useItem = iu;
    const idp = Math.round(num(msg.idp));
    if (idp === 1 || idp === 2) rt.dropItem = idp;
    const wh = num(msg.wheel) | 0;
    if (wh !== 0) rt.rotateDir = wh > 0 ? 1 : -1;
    rt.lastSeq = num(msg.seq, rt.lastSeq);
    rt.idle = 0;
    if (typeof msg.rs === 'number' && Number.isFinite(msg.rs)) {
      rt.railSel = THREE.MathUtils.clamp(Math.round(msg.rs), -1, 2);
    }
    if (msg.rc) rt.railConfirm = true;
  }

  /** BATTLE ROYALE: a guest dropped into a running match — spawn their avatar mid-fight. */
  addRemoteSeat(seat: NetSeatInfo): void {
    if (this.modeId !== 'battleroyale' || this.finished) return;
    if (this.remoteByKey.has(seat.peerId)) return;
    const cfg = this.config;
    const spawn = this.randomSpawn();
    const rp = new Player(
      Math.max(0, ...this.players.map((p) => p.id)) + 1,
      (seat.name || 'GUEST').slice(0, 14),
      seat.team,
      false,
      false,
      this.scene,
      this.physics,
      spawn,
      'blade',
      'gauntlets',
      seat.ability,
      seat.primaryColor ?? TEAM_INFO[seat.team].color,
    );
    rp.netKey = seat.peerId;
    rp.noRespawn = true;
    this.players.push(rp);
    const rt: RemoteRuntime = {
      player: rp,
      key: seat.peerId,
      moveX: 0, moveY: 0,
      yaw: rp.yaw, pitch: 0,
      jumpHeld: false, dashHeld: false, slideHeld: false,
      fireHeld: false, altHeld: false, magnetHeld: false,
      edgeMask: 0, wheel: 0, lastSeq: -1,
      magnetMode: 'attract', rotateDir: 1,
      magnetTarget: null, flash: 0, hit: 0, hitKill: false,
      aiming: false, idle: 0, railSel: -1, railConfirm: false,
      useItem: 0, dropItem: 0,
      dir: new THREE.Vector3(),
      move: { x: 0, y: 0, jumpPressed: false, jumpHeld: false, dashPressed: false, dashHeld: false, slideHeld: false, magnetHeld: false, swingPressed: false, aim: false },
      aim: { dir: new THREE.Vector3(), aimPoint: new THREE.Vector3(), hasAimPoint: false, aiming: false, scoped: false },
      intent: { fireHeld: false, firePressed: false, fireReleased: false, altHeld: false, altPressed: false, reloadPressed: false },
    };
    this.remotes.set(rp.id, rt);
    this.remoteByKey.set(seat.peerId, rt);
    this.mode.onLateJoin?.(rp);
    this.announce(`${rp.name} dropped in`, '#ffd27a');
    this.effects.burst(rp.position, 0xffd27a, { count: 24, speed: 5, size: 0.12, life: 0.6 });
  }

  /** BATTLE ROYALE chest loot: put a weapon id into a slot and reset its runtime. */
  private grantBattleWeapon(p: Player, weaponId: WeaponId, slot: 0 | 1): void {
    if (slot === 0) p.weapon = weaponId;
    else p.secondary = weaponId;
    this.weapons.resetPlayer(p);
    p.syncWeaponModel();
    p.setWeaponSlot(slot);
    if (p.isLocal) this.announce(`PICKED UP — ${WEAPONS[weaponId]?.name ?? weaponId}`, '#ffd27a');
  }

  /** A guest left mid-match: hand its Player over to a BotController so the match stays populated. */
  convertRemoteToBot(key: string): void {
    const rt = this.remoteByKey.get(key);
    if (!rt) return;
    this.remoteByKey.delete(key);
    this.remotes.delete(rt.player.id);
    rt.player.netKey = null;
    rt.player.isBot = true;
    rt.player.firingKick = 0;
    const idx = this.bots.length;
    const ctrl = new BotController(rt.player, this.config.difficulty as Difficulty, {
      passive: false,
      mover: this.modeId !== 'circuit' && idx % 2 === 0,
      seat: idx,
    });
    this.bots.push(this.makeBotRuntime(rt.player, ctrl));
    this.announce(`${rt.player.name} LEFT — BOT TAKEOVER`, '#ffd27a');
  }

  private pushNetEvent(ev: NetEvent): void {
    if (this.netEvents.length > 260) this.netEvents.shift();
    this.netEvents.push(ev);
  }

  private netAbilityFx(p: Player, dir: THREE.Vector3, aimPoint: THREE.Vector3): void {
    const def = ABILITIES[p.abilityId];
    this.pushNetEvent({ k: 'boom', x: aimPoint.x, y: aimPoint.y, z: aimPoint.z, color: def?.color ?? 0x9bf6ff, r: 4.5 });
    void dir;
  }

  /** Network key: peerId for human guests, `bot:<id>` for bots (host's own key is its peerId too). */
  netKeyOf(p: Player): string {
    return p.netKey ?? `bot:${p.id}`;
  }

  private buildNetResultInfo(): NetResultInfo | null {
    const r = this.result;
    if (!r) return null;
    const isFree = this.modeId === 'free';
    const board = this.buildScoreboard();
    let winTeam: Team | null = null;
    let draw = false;
    let winnerKey: string | undefined;
    if (this.modeId === 'battleroyale') {
      if (this.config.battle?.teams === true) {
        winTeam = this.winnerOverride;
        draw = winTeam === null;
      } else {
        draw = this.brWinnerId === null;
        if (this.brWinnerId !== null) {
          const w = this.players.find((p) => p.id === this.brWinnerId);
          if (w) winnerKey = this.netKeyOf(w);
        }
      }
    } else if (isFree) {
      const sorted = board.map((b) => b.score).sort((a, b) => b - a);
      draw = sorted.length > 1 && sorted[0] === sorted[1];
    } else if (this.winnerOverride !== null) {
      winTeam = this.winnerOverride;
      draw = false;
    } else {
      const s0 = Math.round(this.score[0] * 10) / 10;
      const s1 = Math.round(this.score[1] * 10) / 10;
      if (s0 > s1) winTeam = 0;
      else if (s1 > s0) winTeam = 1;
      else draw = true;
    }
    return {
      mode: this.modeId,
      map: this.mapId,
      duration: Math.max(1, Math.round(this.elapsed)),
      score: [Math.round(this.score[0] * 10) / 10, Math.round(this.score[1] * 10) / 10],
      mvp: r.mvp,
      winTeam,
      draw,
      winnerKey,
    };
  }

  /** Build a network snapshot of the whole match (host → guests). Drains queued one-shot events. */
  buildNetSnapshot(): NetSnapshot {
    const players: NetPlayerState[] = [];
    const board: NetBoardEntry[] = [];
    for (const p of this.players) {
      const rt = this.remotes.get(p.id) ?? null;
      const key = this.netKeyOf(p);
      const wh = this.weapons.getHud(p);
      const act = this.abilities.getActive(p.id);
      const abilityLeft = act ? Math.max(0, act.until - this.time) : 0;
      const target = rt?.magnetTarget ?? null;
      let canCombine = false;
      if (target && !target.isAnchored && !target.spec.fixed) {
        canCombine = this.magnets.findNearbyAnchor(target, this.built.result.anchors, 2.8) != null;
      }
      const aiming = p.isLocal ? this.localAiming : !!this.botAim.get(p.id);
      players.push({
        id: p.id,
        key,
        name: p.name,
        team: p.team,
        color: p.color,
        bot: p.isBot,
        x: p.position.x,
        y: p.position.y,
        z: p.position.z,
        vx: p.velocity.x,
        vy: p.velocity.y,
        vz: p.velocity.z,
        yaw: p.yaw,
        pitch: p.pitch,
        hp: Math.max(0, Math.round(p.health)),
        maxHp: p.maxHealth,
        alive: p.alive,
        energy: Math.round(p.energy),
        ability: Math.round(p.abilityCharge),
        abilityLeft,
        abilityId: p.abilityId,
        weapon: p.weapon,
        secondary: p.secondary,
        slot: p.activeSlot,
        arsenal: p.arsenalPick,
        ammo: wh.ammo,
        maxAmmo: wh.maxAmmo,
        reload: wh.reloadProgress,
        heat: wh.heat,
        overheated: wh.overheated,
        charge: wh.charge,
        invuln: p.invuln,
        respawn: p.alive ? 0 : p.respawnTimer,
        grounded: p.grounded,
        sliding: p.sliding,
        firing: p.firingKick,
        aiming,
        kills: p.stats.kills,
        deaths: p.stats.deaths,
        assists: p.stats.assists,
        score: Math.round(p.stats.score),
        objective: p.stats.objective,
        magnetMode: rt ? rt.magnetMode : 'attract',
        targetName: target ? target.label : null,
        targetWeight: target ? target.weight : null,
        targetDist: target ? target.position.distanceTo(p.chestPosition) : 0,
        canCombine,
        flash: rt ? rt.flash : 0,
        dmgRel: p.dmgRelT > 0.05 ? p.dmgRel : undefined,
        hit: rt ? rt.hit : 0,
        hitKill: rt ? rt.hitKill : false,
        streak: this.streaks.get(p.id) ?? 0,
        rv: p.revivalPhase,
        rr: p.revivalRailGlobal,
        rt: p.revivalPhase === REVIVAL_PHASE.RAIL ? p.revivalT : 0,
        ...(this.modeId === 'battleroyale'
          ? {
              brRes: Math.floor(p.battleRes),
              brPlace: p.battlePlace,
              brBuild: p.battleBuild,
              brIt: encodeBrBag(p.battleBag),
              brSh: Math.round(p.battleShield),
            }
          : {}),
      });
      board.push({
        key,
        name: p.name,
        team: p.team,
        kills: p.stats.kills,
        deaths: p.stats.deaths,
        assists: p.stats.assists,
        score: Math.round(p.stats.score),
        weapon: p.activeWeapon,
        ability: p.abilityId,
        alive: p.alive,
        respawn: p.alive ? 0 : Math.ceil(p.respawnTimer),
        ...(this.modeId === 'battleroyale' ? { place: p.battlePlace || undefined } : {}),
      });
    }

    const objs: NetObjectState[] = [];
    for (const o of this.magnets.objects) {
      const t = o.body.translation();
      const q = o.body.rotation();
      objs.push({
        id: o.id,
        type: o.type,
        x: t.x,
        y: t.y,
        z: t.z,
        qx: q.x,
        qy: q.y,
        qz: q.z,
        qw: q.w,
        anchored: o.isAnchored,
        broken: o.broken,
        highlight: (o as unknown as { targetHighlight?: number }).targetHighlight ?? 0,
        hx: o.spec.half[0],
        hy: o.spec.half[1],
        hz: o.spec.half[2],
        color: o.spec.color ?? 0,
        label: o.label,
        weight: o.weight,
        hp: Math.round(o.hp),
        maxHp: Math.round(o.maxHp),
      });
    }

    const projs: NetProjectileState[] = [];
    this.projectiles.netStates(projs);

    const gads: NetGadgetState[] = [];
    this.gadgets.netStates(gads);

    const abil: NetAbilityState[] = [];
    for (const a of this.abilities.active) {
      abil.push({
        id: a.id,
        ownerId: a.playerId,
        team: a.team as Team,
        x: a.center.x,
        y: a.center.y,
        z: a.center.z,
        radius: a.radius,
        left: Math.max(0, a.until - this.time),
      });
    }

    const ev = this.netEvents.length ? this.netEvents.slice() : [];
    this.netEvents.length = 0;

    const ann = this.announcement && this.announcement.until > this.time
      ? { text: this.announcement.text, css: this.announcement.css, left: Math.max(0, this.announcement.until - this.time) }
      : null;

    return {
      t: 'snap',
      seq: ++this.netSeq,
      st: this.time,
      cd: this.countdown,
      tl: Math.max(0, this.timeLeft),
      ov: this.overtime,
      sc: [Math.round(this.score[0] * 10) / 10, Math.round(this.score[1] * 10) / 10],
      el: this.elapsed,
      obj: this.mode.objective,
      note: this.mode.hudNote,
      ann,
      ae: this.arenaEventsOn ? this.arenaEventNet() : null,
      players,
      objs,
      projs,
      gads,
      abil,
      board,
      kf: this.killFeed.slice(-6),
      ev,
      fin: this.finished,
      res: this.finished ? this.buildNetResultInfo() : null,
      orb: this.mode.getOrbState?.() ?? null,
      ms: this.mode.getNetState?.() ?? null,
      ...(this.modeId === 'battleroyale'
        ? {
            loot: this.mode.getLootState?.() ?? null,
            brp: this.mode.getPingState?.() ?? null,
            brb: this.mode.getBombState?.() ?? null,
          }
        : {}),
    };
  }

  // =========================================================================
  // Combat plumbing
  // =========================================================================

  damagePlayer(
    target: Player,
    attacker: Player | null,
    amount: number,
    label: string,
    point: THREE.Vector3,
    crit = false,
  ): number {
    if (!target.alive || amount <= 0) return 0;
    if (attacker && attacker !== target && !this.isEnemy(attacker, target)) return 0;
    if (target.invuln > 0) return 0;

    const before = target.alive;
    // SUB SHIELD EMITTER aegis absorbs before ability defenses
    const aegisTake = this.gadgets.absorbAegis(target, amount);
    const absorbed = this.abilities.absorbDamage(target, amount - aegisTake);
    if (aegisTake > 0) {
      this.effects.ring(target.chestPosition, 0x4dffa8, 1.6, 0.25);
    }
    if (absorbed.absorbed > 0 && attacker) {
      attacker.addAbility(absorbed.absorbed * ABILITY.damageBlockedGain);
      if (target.isLocal) {
        this.damageFlash = Math.min(1, this.damageFlash + 0.12);
      }
    }
    let dmg = absorbed.remaining;
    // BATTLE ROYALE shield cell absorbs before health
    if (dmg > 0 && target.battleShield > 0) {
      const s = Math.min(target.battleShield, dmg);
      target.battleShield -= s;
      dmg -= s;
      if (s > 0.5) this.effects.ring(target.chestPosition, 0x6fb8ff, 1.4, 0.25);
    }
    if (dmg <= 0) {
      if (attacker?.isLocal) {
        this.hitMarker = Math.max(this.hitMarker, 0.45);
        this.hitMarkerKill = false;
        this.audio.metalImpact(0.7);
      }
      return 0;
    }

    const dealt = target.takeDamage(dmg, { attacker: attacker ?? null, weapon: label, amount: dmg, headshot: crit });
    if (dealt <= 0) return 0;

    if (attacker && attacker !== target) {
      attacker.stats.damage += dealt;
      attacker.addAbility(dealt * ABILITY.damageGain);
      // record damage credit for assists
      let m = this.damageCredit.get(target.id);
      if (!m) {
        m = new Map();
        this.damageCredit.set(target.id, m);
      }
      m.set(attacker.id, this.time);
      const art = this.remotes.get(attacker.id);
      if (art) {
        art.hit = 1;
        art.hitKill = false;
      }
      if (attacker.isLocal) {
        this.hitMarker = 1;
        this.hitMarkerKill = false;
        if (this.labTracking) {
          this.labStats.playerHits++;
          this.labStats.damage += dealt;
          if (crit) this.labStats.crits++;
        }
        if (crit) this.audio.critical();
        else this.audio.hit();
        if (this.settings.showDamageNumbers) {
          this.spawnDamageNumber(point, dealt, crit, !target.alive);
        }
      }
    }

    // network feedback for remote humans + shared hit sparks for guests
    const trt = this.remotes.get(target.id);
    if (trt) trt.flash = Math.min(1, trt.flash + dealt / 42);
    this.pushNetEvent({ k: 'hit', x: point.x, y: point.y, z: point.z, color: target.teamColor(), crit });

    // damage-direction bearing vs the victim's view (local: camera yaw; remote: body yaw —
    // replicated to guests via dmgRel so their HUD can show the same threat ticks)
    const src = attacker ? attacker.chestPosition : point;
    const ox = src.x - target.position.x;
    const oz = src.z - target.position.z;
    if (ox * ox + oz * oz > 0.04) {
      const viewYaw = target.isLocal ? this.cameraCtrl.yaw : target.yaw;
      const worldYaw = Math.atan2(-ox, -oz);
      let rel = worldYaw - viewYaw;
      while (rel > Math.PI) rel -= Math.PI * 2;
      while (rel < -Math.PI) rel += Math.PI * 2;
      target.dmgRel = rel;
      target.dmgRelT = 1;
      if (target.isLocal) {
        this.dmgDirs.push({ rel, t: 1 });
        if (this.dmgDirs.length > 8) this.dmgDirs.shift();
      }
    }

    if (target.isLocal) {
      this.damageFlash = Math.min(1, this.damageFlash + dealt / 42);
      this.audio.damage();
      this.cameraCtrl.addShake(0.12 + Math.min(0.5, dealt / 110));
    }

    if (before && !target.alive) {
      this.onPlayerDied(target, attacker, label);
    }
    return dealt;
  }

  private spawnDamageNumber(pos: THREE.Vector3, amount: number, crit: boolean, kill: boolean): void {
    this.damageNumbers.push({
      pos: pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.4, 0.25 + Math.random() * 0.25, (Math.random() - 0.5) * 0.4)),
      amount: Math.max(1, Math.round(amount)),
      age: 0,
      crit,
      kill,
    });
    if (this.damageNumbers.length > 18) this.damageNumbers.shift();
  }

  damageObject(obj: MagneticObject, amount: number, attacker: Player): void {
    if (obj.broken) return;
    const broke = obj.damage(amount, this.time, attacker?.id ?? null);
    if (this.labTracking && attacker.isLocal) {
      this.labStats.hits++;
      this.labStats.damage += amount;
      if (broke) this.labStats.broken++;
    }
    if (broke) {
      this.effects.burst(obj.position.clone(), obj.spec.color ?? 0x9be8ff, {
        count: 30,
        speed: 8,
        size: 0.16,
        life: 0.6,
        gravity: -6,
      });
      this.effects.ring(obj.position.clone(), 0x9be8ff, 3, 0.4);
      this.audio.metalImpact(1);
      if (attacker && attacker.isLocal) this.hitMarker = Math.max(this.hitMarker, 0.5);
    }
  }

  findDomeShell(point: THREE.Vector3, attacker: Player | null): ActiveAbility | null {
    if (!attacker) return null;
    return this.abilities.findDomeShell(point, (domeTeam) => {
      if (this.modeId === 'free') return true;
      return domeTeam !== attacker.team;
    });
  }

  private onPlayerDied(victim: Player, killer: Player | null, weaponLabel: string): void {
    const t = this.time;
    const credit = this.damageCredit.get(victim.id);
    this.damageCredit.delete(victim.id);
    this.streaks.set(victim.id, 0);

    if (killer && killer !== victim && this.isEnemy(killer, victim)) {
      killer.stats.kills++;
      const streak = (this.streaks.get(killer.id) ?? 0) + 1;
      this.streaks.set(killer.id, streak);
      const prevMk = this.multiKills.get(killer.id);
      const mkCount = prevMk && t - prevMk.lastAt < 4.5 ? prevMk.count + 1 : 1;
      this.multiKills.set(killer.id, { count: mkCount, lastAt: t });

      if (this.modeId === 'free') {
        killer.stats.score += 1;
      } else {
        killer.stats.score += 100;
      }
      killer.addAbility(12);
      const krt = this.remotes.get(killer.id);
      if (krt) {
        krt.hit = 1;
        krt.hitKill = true;
      }
      if (killer.isLocal) {
        this.hitMarker = 1;
        this.hitMarkerKill = true;
        this.audio.kill();
        // kill hitstop: a beat of slow-mo so eliminations land with weight
        this.slowMoScale = Math.min(this.slowMoScale, 0.08);
        this.slowMoT = Math.max(this.slowMoT, 0.1);
        // mastery: attribute the kill to the weapon in hand at the moment of the kill
        const ws = (this.weaponStats[killer.activeWeapon] ??= { shots: 0, kills: 0 });
        ws.kills++;
      }
      if (!this.firstBlood) {
        this.firstBlood = true;
        this.announce(`FIRST BLOOD — ${killer.name}`, '#ff5f5f');
      }
      if (mkCount === 2) {
        this.announce(`${killer.name} — DOUBLE BREAK!`, '#4dffa8');
      } else if (mkCount === 3) {
        this.announce(`${killer.name} — TRIPLE BREAK!`, '#ffd27a');
      } else if (mkCount >= 4) {
        this.announce(`${killer.name} — MAGNET RAMPAGE!`, '#ff5fd2');
      } else if (streak === 5) {
        this.announce(`${killer.name} — UNSTOPPABLE (5)!`, '#ffd27a');
      } else if (streak >= 8 && streak % 2 === 0) {
        this.announce(`${killer.name} — OVERCHARGED (${streak})!`, '#ff4d8d');
      }
    }

    // assists: everyone else who damaged the victim in the last 8 seconds
    if (credit) {
      for (const [aid, when] of credit) {
        if (killer && aid === killer.id) continue;
        if (t - when > 8) continue;
        const helper = this.getPlayerById(aid);
        if (!helper || helper === victim) continue;
        if (!this.isEnemy(helper, victim)) continue;
        helper.stats.assists++;
        // FFA scores in eliminations (1 per kill), so assists only add score in objective/team modes.
        helper.stats.score += this.modeId === 'free' ? 0 : 50;
        helper.addAbility(5);
      }
    }

    const kName = killer && killer !== victim ? killer.name : 'VOID';
    const kTeam: Team = killer && killer !== victim ? killer.team : victim.team === 0 ? 1 : 0;
    this.killFeed.push({
      killer: kName,
      victim: victim.name,
      killerTeam: kTeam,
      victimTeam: victim.team,
      weapon: weaponLabel,
      t,
    });
    if (this.killFeed.length > 6) this.killFeed.shift();

    // KILLER CAM: orbit the killer for a beat so you see what finished you
    // (skipped when the revival pipeline takes over — it owns the camera)
    if (victim.isLocal) this.lastKiller = killer;
    if (victim.isLocal && this.settings.deathCams !== false && killer && killer !== victim && killer.alive && this.isEnemy(killer, victim)) {
      this.cameraCtrl.startKillcam(killer, victim.noRespawn ? 3.2 : 2.3);
      this.kcWeapon = weaponLabel;
      this.kcPlace = 0;
      if (this.modeId === 'free' || this.modeId === 'battleroyale') {
        const idx = this.buildScoreboard().findIndex((b) => b.isSelf);
        this.kcPlace = idx >= 0 ? idx + 1 : 0;
      }
    }

    // death burst
    const burstColor = killer ? killer.teamColor() : 0x8fa6b8;
    this.pushNetEvent({ k: 'boom', x: victim.chestPosition.x, y: victim.chestPosition.y, z: victim.chestPosition.z, color: burstColor, r: 4.2 });
    // killer cam for guests: they orbit the killer's replicated position
    this.pushNetEvent({
      k: 'kill',
      vk: this.netKeyOf(victim),
      kk: killer && killer !== victim ? this.netKeyOf(killer) : '',
      n: killer && killer !== victim ? killer.name : 'VOID',
      w: weaponLabel,
    });
    this.effects.burst(victim.chestPosition, burstColor, {
      count: 36,
      speed: 10,
      size: 0.2,
      life: 0.8,
      gravity: -9,
    });
    this.effects.ring(victim.position.clone().add(new THREE.Vector3(0, 0.2, 0)), burstColor, 4.2, 0.55);
    this.effects.flash(victim.chestPosition, burstColor, 40, 0.3);

    if (victim.isLocal) {
      this.magnetTarget = null;
      this.focus = null;
      this.localAiming = false;
      this.magnets.silent();
      this.cameraCtrl.addShake(0.5);
    }

    this.mode.onKill?.(killer && killer !== victim ? killer : null, victim, t);
  }

  private onShotFired(player: Player, weapon: WeaponId, charged: boolean): void {
    player.firingKick = 1;
    // BATTLE ROYALE: gunfire can crack open supply chests (ray approximation; projectiles also report their true path)
    if (this.modeId === 'battleroyale') this.mode.onShotRay?.(player, weapon);
    // every shot becomes a network event so guests can draw tracers & hear gunfire
    {
      const d = player.forward;
      const o = player.chestPosition;
      this.pushNetEvent({
        k: 'shot',
        id: player.id,
        w: weapon,
        x: o.x + d.x * 0.5,
        y: o.y + d.y * 0.5,
        z: o.z + d.z * 0.5,
        dx: d.x,
        dy: d.y,
        dz: d.z,
        c: charged,
      });
    }
    if (player.isLocal) {
      const ws = (this.weaponStats[weapon] ??= { shots: 0, kills: 0 });
      ws.shots++;
    }
    if (!player.isLocal) return;
    if (this.labTracking) this.labStats.shots++;
    const def = WEAPONS[weapon];
    this.viewmodel.kickNow(charged ? 1.5 : weapon === 'pulse' ? 0.45 : weapon === 'hammer' ? 1.7 : 0.95);
    this.cameraCtrl.addRecoil(
      weapon === 'rail' ? (charged ? 0.05 : 0.03) : weapon === 'hammer' ? 0.045 : weapon === 'scrap' ? 0.028 : weapon === 'pulse' ? 0.0035 : 0.011,
      (Math.random() - 0.5) * (weapon === 'pulse' ? 0.004 : 0.008),
    );
    if (weapon === 'pulse') this.cameraCtrl.addShake(0.03);
    else this.cameraCtrl.addShake(charged ? 0.2 : 0.08);
    void def;
  }

  private onScrapReload(player: Player): void {
    if (!player.isLocal) return;
    this.effects.ring(player.position.clone().add(new THREE.Vector3(0, 0.2, 0)), 0xffa42e, 3.4, 0.45);
    this.effects.burst(player.chestPosition, 0xffc06a, { count: 18, speed: 5, size: 0.13, life: 0.5 });
  }

  private onAnchorPlaced(player: Player): void {
    if (!player.isLocal) return;
    this.cameraCtrl.addShake(0.1);
  }

  // =========================================================================
  // Main loop
  // =========================================================================

  /** Render-rate update. Call once per animation frame. */
  update(dtRaw: number): void {
    const raw = Math.min(0.1, Math.max(0.0005, dtRaw));
    // slow-mo counts down in real time; the sim itself runs slowed
    this.slowMoT = Math.max(0, this.slowMoT - raw);
    if (this.slowMoT <= 0) this.slowMoScale = 1;
    const dt = this.slowMoT > 0 ? raw * this.slowMoScale : raw;
    this.fps = this.fps * 0.92 + (1 / dt) * 0.08;
    if (this.paused || this.finished) return;
    const input = this.input;

    // ---- pause intent
    if (!this.localMenuOpen && (input.wasKeyPressed('Escape') || input.wasPressed('pause'))) {
      this.deps.requestPause();
      if (!this.isOnline) return;
    }

    // ---- look
    const look = this.localMenuOpen ? { lookX: 0, lookY: 0 } : input.update(dt);
    if (this.local.alive && !this.localMenuOpen) this.cameraCtrl.updateLook(look.lookX, look.lookY, dt, this.settings);
    this.updateAimAssist(input);

    // ---- frame-level actions (edge triggered)
    const actions: FrameActions = this.localMenuOpen
      ? {
          firePressed: false,
          fireReleased: false,
          altPressed: false,
          reloadPressed: false,
          jumpPressed: false,
          dashPressed: false,
          abilityPressed: false,
          interactPressed: false,
          swingPressed: false,
          viewToggle: false,
          modeCycle: false,
          slot1: false,
          slot2: false,
          pingPressed: false,
          wheel: 0,
        }
      : {
          firePressed: input.wasPressed('fire'),
          fireReleased: input.wasReleased('fire'),
          altPressed: input.wasPressed('altFire'),
          reloadPressed: input.wasPressed('reload'),
          jumpPressed: input.wasPressed('jump'),
          dashPressed: input.wasPressed('dash'),
          abilityPressed: input.wasPressed('ability'),
          // BATTLE ROYALE / CITYCORE: E (magnet key) doubles as the interact button.
          interactPressed:
            input.wasPressed('interact') ||
            ((this.modeId === 'battleroyale' || this.modeId === 'city') && input.wasPressed('magnet')),
          swingPressed: input.wasPressed('swing'),
          viewToggle: input.wasPressed('view'),
          modeCycle: input.wasPressed('magnetMode'),
          slot1: input.wasPressed('weapon1'),
          slot2: input.wasPressed('weapon2'),
          pingPressed: this.modeId === 'battleroyale' && input.wasPressed('ping'),
          wheel: input.consumeWheel(),
        };
    const sb = {
      B: this.modeId === 'sandbox' && input.wasKeyPressed('KeyB'),
      N: this.modeId === 'sandbox' && input.wasKeyPressed('KeyN'),
      M: this.modeId === 'sandbox' && input.wasKeyPressed('KeyM'),
      X: this.modeId === 'sandbox' && input.wasKeyPressed('KeyX'),
      C: this.modeId === 'sandbox' && input.wasKeyPressed('KeyC'),
    };

    if (actions.viewToggle) {
      const v = this.cameraCtrl.toggleView();
      this.audio.uiClick();
      this.announce(v === 'first' ? 'FIRST-PERSON VIEW' : 'THIRD-PERSON VIEW', '#9bf6ff');
    }
    if (actions.modeCycle) {
      // during rail selection Q cycles the rail highlight instead of magnet mode
      if (this.local.revivalPhase === REVIVAL_PHASE.SELECT) {
        this.local.revivalRail = (this.local.revivalRail + 2) % 3;
        this.audio.uiClick();
      } else if (this.modeId === 'battleroyale') {
        this.mode.cycleBuild?.(this.local);
        this.audio.uiClick();
      } else {
        this.magnetMode = this.magnetMode === 'attract' ? 'repel' : this.magnetMode === 'repel' ? 'rotate' : 'attract';
        this.audio.uiClick();
        this.announce(`MAGNET MODE — ${this.magnetMode.toUpperCase()}`, this.magnetMode === 'attract' ? '#2fe6ff' : this.magnetMode === 'repel' ? '#ffa42e' : '#b46bff');
      }
    }
    if (actions.wheel !== 0) this.rotateDir = actions.wheel > 0 ? 1 : -1;
    if (actions.slot1) this.weapons.switchSlot(this.local, 0);
    if (actions.slot2) this.weapons.switchSlot(this.local, 1);
    if (actions.pingPressed && this.local.alive) this.mode.placePing?.(this.local);
    if (this.modeId === 'battleroyale') {
      if (input.wasKeyPressed('Digit3')) this.brUseItem(0);
      else if (input.wasKeyPressed('Digit4')) this.brUseItem(1);
      if (input.wasPressed('inventory')) {
        this.brInvOpen = !this.brInvOpen;
        this.audio.uiClick();
      }
    }
    // ---- REVIVAL RAIL: rail-selection input for the local player
    if (this.local.revivalPhase === REVIVAL_PHASE.SELECT && !this.localMenuOpen) {
      if (input.wasKeyPressed('Digit1')) {
        this.local.revivalRail = 0;
        this.audio.uiClick();
      } else if (input.wasKeyPressed('Digit2')) {
        this.local.revivalRail = 1;
        this.audio.uiClick();
      } else if (input.wasKeyPressed('Digit3')) {
        this.local.revivalRail = 2;
        this.audio.uiClick();
      }
      if (
        actions.jumpPressed ||
        actions.interactPressed ||
        actions.firePressed ||
        input.wasKeyPressed('Enter')
      ) {
        this.local.revivalConfirmPending = true;
        this.audio.uiClick();
      }
    }

    // ---- fixed-step simulation
    this.accumulator += dt;
    let steps = 0;
    while (this.accumulator >= FIXED_DT && steps < MAX_SUBSTEPS && !this.finished) {
      this.stepSim(FIXED_DT, steps === 0 ? actions : null, steps === 0 ? sb : null);
      this.accumulator -= FIXED_DT;
      steps++;
    }
    if (this.accumulator > FIXED_DT * 3) this.accumulator = 0;

    // ---- network feedback decay (remote hit markers / damage vignettes)
    for (const rt of this.remotes.values()) {
      rt.hit = Math.max(0, rt.hit - dt * 3.2);
      if (rt.hit <= 0) rt.hitKill = false;
      rt.flash = Math.max(0, rt.flash - dt * 1.6);
    }

    // ---- REVIVAL RAIL: cinematic camera info + local rail highlight + energy bodies
    this.updateLocalRevivalCamera();
    this.updateRevivalVisuals(dt);

    // ---- render-rate visuals
    this.updateSpectateTarget();
    this.cameraCtrl.update(dt, this.local, this.physics, this.settings, this.localAiming);
    if (!this.finished) {
      const wh = this.weapons.getHud(this.local);
      const wdef = WEAPONS[this.local.activeWeapon];
      this.viewmodel.update(dt, {
        weapon: this.local.activeWeapon,
        viewBlend: this.cameraCtrl.blend,
        recoil: this.local.firingKick,
        reloading: wh.reloading,
        reloadProgress: wh.reloadProgress,
        charge: wh.charge,
        aiming: this.localAiming,
        speed: Math.hypot(this.local.velocity.x, this.local.velocity.z),
        grounded: this.local.grounded,
        time: this.time,
        overheated: wh.overheated && wdef.id === 'pulse',
        accent: this.local.slotAccents?.[this.local.activeSlot] ?? this.local.weaponAccents?.[this.local.activeWeapon],
        model: this.local.slotModels?.[this.local.activeSlot] ?? this.local.weaponModels?.[this.local.activeWeapon] ?? null,
        attack: this.weapons.getMeleeAnim(this.local),
      });
    }
    // hide own model in FP — and in third person when geometry drags the
    // camera into the player's head (helmet reads as a black circle)
    this.local.hideOwnModel =
      this.cameraCtrl.isFirstPerson || this.cameraCtrl.blend > 0.72 || this.cameraCtrl.camDist < 1.7;
    for (const p of this.players) {
      const aiming = p.isLocal ? this.localAiming : !!this.botAim.get(p.id);
      p.chargeAnim = this.weapons.getHud(p).charge;
      p.attackAnim = this.weapons.getMeleeAnim(p);
      p.updateVisuals(dt, aiming);
    }
    this.effects.update(dt);
    this.sky.material.uniforms.uTime.value = this.time;
    updateSky(this.sky, this.camera);
    this.lighting.update(dt, this.time);
    this.built.result.update?.(dt, this.time);
    this.hitMarker = Math.max(0, this.hitMarker - dt * 3.2);
    this.damageFlash = Math.max(0, this.damageFlash - dt * 1.6);
    for (let i = this.dmgDirs.length - 1; i >= 0; i--) {
      this.dmgDirs[i].t -= dt * 1.5;
      if (this.dmgDirs[i].t <= 0) this.dmgDirs.splice(i, 1);
    }
    // low-HP heartbeat: lub-dub thumps that accelerate as health nears zero
    const lp = this.local;
    if (lp?.alive) {
      const pct = lp.health / lp.maxHealth;
      if (pct < 0.3) {
        this.hbT -= dt;
        if (this.hbT <= 0) {
          this.hbT = 0.5 + pct * 1.6;
          this.audio.heartbeat(Math.min(1, (0.3 - pct) / 0.3 + 0.35));
        }
      } else this.hbT = 0.15;
    } else this.hbT = 0.15;

    // MAG-SWING tether line
    const sw = this.local.swingAnchor;
    if (sw) {
      if (!this.swingLine) {
        const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
        this.swingLine = new THREE.Line(
          g,
          new THREE.LineBasicMaterial({ color: 0x54e0ff, transparent: true, opacity: 0.75 }),
        );
        this.scene.add(this.swingLine);
      }
      const attr = this.swingLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      attr.setXYZ(0, this.local.position.x, this.local.position.y + 1.1, this.local.position.z);
      attr.setXYZ(1, sw.x, sw.y, sw.z);
      attr.needsUpdate = true;
      this.swingLine.visible = true;
    } else if (this.swingLine) {
      this.swingLine.visible = false;
    }
    for (let i = this.damageNumbers.length - 1; i >= 0; i--) {
      const d = this.damageNumbers[i];
      d.age += dt;
      d.pos.y += dt * 1.1;
      if (d.age > 0.9) this.damageNumbers.splice(i, 1);
    }
    if (this.announcement && this.time > this.announcement.until) this.announcement = null;
    this.showScoreboard = input.isDown('scoreboard');
    this.sandboxCount = this.sandboxSpawned.length;
  }

  // =========================================================================
  // Fixed simulation step
  // =========================================================================

  private stepSim(dt: number, actions: FrameActions | null, sb: { B: boolean; N: boolean; M: boolean; X: boolean; C: boolean } | null): void {
    void MAX_SUBSTEPS;
    const input = this.input;
    const local = this.local;
    this.time += dt;
    this.modeHost.elapsed = this.elapsed;
    this.abilityCtx.time = this.time;
    this.weaponCtx.time = this.time;
    this.projCtx.time = this.time;

    // ---- countdown
    if (this.countdown > 0) {
      const before = Math.ceil(this.countdown);
      this.countdown = Math.max(0, this.countdown - dt);
      const after = Math.ceil(this.countdown);
      if (after !== before && after > 0 && after <= 3) this.audio.countdown(after === 1);
      if (this.countdown <= 0) {
        this.audio.countdown(true);
        this.announce('ENGAGE!', '#9bf6ff');
      }
    }

    // ---- match clock
    if (this.countdown <= 0 && this.hasTimer) {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      if (this.timeLeft <= 0) this.onTimeUp();
    }
    if (this.countdown <= 0) this.elapsed += dt;

    // Pre-round freeze: players can look around while the countdown runs, but
    // nobody can move, fire, or capture before "ENGAGE!".
    if (this.countdown > 0) {
      if (local.alive) {
        local.yaw = this.cameraCtrl.yaw;
        local.pitch = this.cameraCtrl.pitch;
      }
      this.physics.step();
      return;
    }

    // ---- local intent: aiming & magnet target
    const aimDir = this.cameraCtrl.getAimDirection(this.aimDirV);
    if (local.alive) {
      local.yaw = this.cameraCtrl.yaw;
      local.pitch = this.cameraCtrl.pitch;
    }
    const eye = local.getEyePosition(this.eyeV);
    let target: MagneticObject | null = null;
    let nearbyAnchor: ConnectPoint | null = null;
    if (local.alive) {
      const mt = this.magnets.findTarget(eye, aimDir, MAGNET.range * local.magnetRangeMultiplier, local.collider);
      target = mt ? mt.object : null;
      if (target && !target.isAnchored) {
        nearbyAnchor = this.magnets.findNearbyAnchor(target, this.built.result.anchors, 2.8);
      }
    }
    this.magnetTarget = target;
    this.focus = target;

    // ---- interact (anchor / combine / BATTLE ROYALE chest+build)
    if (actions?.interactPressed && local.alive) {
      if (target && !target.spec.fixed) {
        if (target.isAnchored) {
          if (this.magnets.anchor(local, target, this.time)) {
            this.audio.anchor();
            this.announce('ANCHOR RELEASED', '#9bf6ff');
          }
        } else if (nearbyAnchor) {
          if (this.magnets.combine(local, target, nearbyAnchor, this.time)) {
            this.announce('COMBINED — ANCHOR LOCKED', '#4dffa8');
          }
        } else if (this.magnets.anchor(local, target, this.time)) {
          this.announce('ANCHOR SET — 6s', '#9bf6ff');
        }
      } else if (this.modeId === 'battleroyale' || this.modeId === 'city') {
        this.mode.tryInteract?.(local);
      }
    }

    // ---- ability
    if (actions?.abilityPressed && local.alive && local.abilityCharge >= 100) {
      const hit = this.physics.raycast(eye, aimDir, 60, local.collider);
      const aimPoint = hit ? hit.point : this.abilityPointV.copy(eye).addScaledVector(aimDir, 24);
      if (this.abilities.tryActivate(local, eye, aimDir.clone(), aimPoint)) {
        this.cameraCtrl.addShake(0.25);
        this.announce(`${ABILITIES[local.abilityId].name} DEPLOYED`, '#ffd27a');
        this.netAbilityFx(local, aimDir, aimPoint);
      }
    }

    // refresh buffs (overdrive / network / polarity) before anyone moves this step
    this.abilities.applyModifiers(this.time);
    this.tickArenaEvents();
    this.applyArenaEvent();

    // ---- sandbox keys
    if (sb && (sb.B || sb.N || sb.M || sb.X || sb.C)) this.handleSandbox(sb);

    // ---- local movement
    const mv = this.localMenuOpen ? { x: 0, y: 0 } : input.moveVector();
    // BATTLE ROYALE disables the magnet (E is the pickup/interact key instead)
    const magRaw = !this.localMenuOpen && local.alive && this.modeId !== 'battleroyale' && input.isDown('magnet');
    const moveIntent = this.localMove;
    moveIntent.x = mv.x;
    moveIntent.y = mv.y;
    moveIntent.jumpPressed = !!actions?.jumpPressed;
    moveIntent.jumpHeld = !this.localMenuOpen && input.isDown('jump');
    moveIntent.dashPressed = !!actions?.dashPressed;
    moveIntent.dashHeld = !this.localMenuOpen && input.isDown('dash');
    moveIntent.slideHeld = !this.localMenuOpen && input.isDown('slide');
    moveIntent.magnetHeld = magRaw;
    moveIntent.swingPressed = !!actions?.swingPressed;
    moveIntent.aim = !this.localMenuOpen && local.alive && input.isDown('altFire');
    this.moveDeps.magDashTarget = target ? target.position : null;
    // BATTLE ROYALE: players on the descent rail ignore all input until they land
    const brBlocked = this.modeId === 'battleroyale' && this.mode.blocksControl?.(local) === true;
    if (!brBlocked) stepMovement(local, moveIntent, this.moveDeps, dt);

    // ---- local magnet
    const handPos = local.getChestPosition(this.handV).addScaledVector(aimDir, 0.32);
    if (local.alive && !brBlocked) {
      this.magnets.act(
        local,
        target,
        this.magnetMode,
        magRaw && !!target,
        this.rotateDir,
        dt,
        this.time,
        handPos,
        this.allyBoost(local),
      );
    } else {
      this.magnets.silent();
    }

    // ---- local weapon
    const wdef = WEAPONS[local.activeWeapon];
    const altHeld = !this.localMenuOpen && local.alive && input.isDown('altFire');
    const scoped = wdef.id === 'rail' && altHeld;
    const aimHit = local.alive ? this.physics.raycast(eye, aimDir, 120, local.collider) : null;
    const aimPoint = aimHit ? aimHit.point : this.aimPointV.copy(eye).addScaledVector(aimDir, 60);
    const aimInfo = this.localAim;
    aimInfo.aimPoint = aimPoint;
    aimInfo.hasAimPoint = !!aimHit;
    aimInfo.aiming = altHeld;
    aimInfo.scoped = scoped;
    this.cameraCtrl.setZoom(scoped ? 0.6 : altHeld && wdef.id !== 'pulse' && wdef.id !== 'scrap' ? 0.86 : 1);
    const intent = this.localIntent;
    intent.fireHeld = !this.localMenuOpen && local.alive && input.isDown('fire');
    intent.firePressed = !!actions?.firePressed && local.alive;
    intent.fireReleased = !!actions?.fireReleased && local.alive && !this.localMenuOpen;
    intent.altHeld = altHeld;
    intent.altPressed = !!actions?.altPressed && local.alive;
    intent.reloadPressed = !!actions?.reloadPressed && local.alive;
    if (!brBlocked) this.weapons.tick(local, intent, aimInfo, dt);
    const lh = this.weapons.getHud(local);
    this.localCharging = lh.charge;
    this.localAiming = altHeld || scoped || lh.charge > 0.08;

    // ---- bots
    const bctx = this.botCtx;
    bctx.time = this.time;
    bctx.core = this.magnets.core;
    bctx.orb = this.mode.getOrbState?.() ?? null;
    bctx.dom = this.mode.getDomState?.() ?? null;
    bctx.modeObj = this.mode.getModeObject?.() ?? null;
    bctx.convoy = this.mode.getConvoyState?.() ?? null;
    bctx.titan = this.mode.getTitanState?.() ?? null;
    bctx.flux = this.mode.getFluxState?.() ?? null;
    bctx.brPoints = this.modeId === 'battleroyale' ? this.mode.getBotPoints?.() ?? null : null;

    for (const bot of this.bots) {
      const b = bot.player;
      if (!b.alive) {
        this.botOutMap.set(b.id, EMPTY_BOT_OUT);
        this.magnets.act(b, null, 'attract', false, 1, dt, this.time, b.getChestPosition(this.handV), 0);
        // dead bots still tick their respawn timer (stepMovement is skipped for them)
        b.deathTime += dt;
        b.respawnTimer = Math.max(0, b.respawnTimer - dt);
        continue;
      }
      if (this.mode.blocksControl?.(b)) continue; // BR descent rail: hover until landed
      const out = bot.ctrl.update(dt, bctx);
      this.botOutMap.set(b.id, out);
      const bdir = bot.dir
        .set(-Math.sin(b.yaw) * Math.cos(b.pitch), Math.sin(b.pitch), -Math.cos(b.yaw) * Math.cos(b.pitch))
        .normalize();
      const bmove = bot.move;
      bmove.x = out.moveX;
      bmove.y = out.moveY;
      bmove.jumpPressed = out.jump;
      bmove.jumpHeld = out.jump;
      bmove.dashPressed = out.dash;
      bmove.dashHeld = out.dash;
      bmove.slideHeld = out.slide;
      bmove.magnetHeld = out.magnetActive;
      bmove.swingPressed = false;
      bmove.aim = out.aiming;
      this.moveDeps.magDashTarget = out.magnetTarget && out.magnetActive ? out.magnetTarget.position : null;
      stepMovement(b, bmove, this.moveDeps, dt);

      const bhand = b.getChestPosition(this.handV).addScaledVector(bdir, 0.3);
      this.magnets.act(
        b,
        out.magnetActive ? out.magnetTarget : null,
        out.magnetMode,
        out.magnetActive && !!out.magnetTarget,
        1,
        dt,
        this.time,
        bhand,
        0,
      );

      if (out.useAbility && b.abilityCharge >= 100) {
        const be = b.getEyePosition(this.botEyeV);
        const bh = this.physics.raycast(be, bdir, 50, b.collider);
        const bp = bh ? bh.point : this.aimPointV.copy(be).addScaledVector(bdir, 24);
        if (this.abilities.tryActivate(b, be, bdir.clone(), bp)) this.netAbilityFx(b, bdir, bp);
      }

      const baim = bot.aim;
      baim.aimPoint = b.getEyePosition(bot.aim.aimPoint).addScaledVector(bdir, 42);
      baim.hasAimPoint = false;
      baim.aiming = out.aiming;
      baim.scoped = false;
      const bintent = bot.intent;
      bintent.fireHeld = out.fireHeld;
      bintent.firePressed = out.firePressed;
      // bots have no release edge — their tap pulses map onto release so
      // release-triggered weapons still fire once per tap
      bintent.fireReleased = out.firePressed;
      bintent.altHeld = false;
      bintent.altPressed = out.altPressed;
      bintent.reloadPressed = out.reloadPressed;
      this.weapons.tick(b, bintent, baim, dt);
      this.botAim.set(b.id, out.aiming);
    }

    // ---- remote human guests (host-authoritative; driven by the latest network input frame)
    for (const rt of this.remotes.values()) {
      const rp = rt.player;
      const mask = rt.edgeMask;
      rt.edgeMask = 0;
      if (!rp.alive) {
        rt.magnetTarget = null;
        rt.aiming = false;
        rt.idle += dt;
        this.botAim.delete(rp.id);
        this.magnets.act(rp, null, 'attract', false, 1, dt, this.time, rp.getChestPosition(this.remoteHandV), 0);
        rp.deathTime += dt;
        rp.respawnTimer = Math.max(0, rp.respawnTimer - dt);
        continue;
      }
      // Input failsafe: no frame for ~0.6 s (stall or half-open socket) →
      // release held inputs so the avatar can't keep firing/moving forever.
      if (rt.idle > 0.6) {
        rt.moveX = 0;
        rt.moveY = 0;
        rt.jumpHeld = rt.dashHeld = rt.slideHeld = false;
        rt.fireHeld = rt.altHeld = rt.magnetHeld = false;
      }
      const rpBlocked = this.mode.blocksControl?.(rp) === true; // BR descent rail (look still works)
      rp.yaw = rt.yaw;
      rp.pitch = rt.pitch;
      const rdir = rt.dir
        .set(-Math.sin(rp.yaw) * Math.cos(rp.pitch), Math.sin(rp.pitch), -Math.cos(rp.yaw) * Math.cos(rp.pitch))
        .normalize();
      const rey = rp.getEyePosition(this.remoteEyeV);
      const rmt = this.magnets.findTarget(rey, rdir, MAGNET.range * rp.magnetRangeMultiplier, rp.collider);
      const rtarget = rmt ? rmt.object : null;
      rt.magnetTarget = rtarget;
      let rAnchor: ConnectPoint | null = null;
      if (rtarget && !rtarget.isAnchored) {
        rAnchor = this.magnets.findNearbyAnchor(rtarget, this.built.result.anchors, 2.8);
      }
      if (mask & NET_EDGE.modeCycle) {
        if (this.modeId === 'battleroyale') this.mode.cycleBuild?.(rp);
        else rt.magnetMode = rt.magnetMode === 'attract' ? 'repel' : rt.magnetMode === 'repel' ? 'rotate' : 'attract';
      }
      if (mask & NET_EDGE.slot1) this.weapons.switchSlot(rp, 0);
      if (mask & NET_EDGE.slot2) this.weapons.switchSlot(rp, 1);
      if (rt.useItem) {
        const s = rt.useItem - 1;
        rt.useItem = 0;
        this.mode.useItem?.(rp, s);
      }
      if (rt.dropItem) {
        const s = rt.dropItem - 1;
        rt.dropItem = 0;
        this.mode.dropItem?.(rp, s);
      }
      if (mask & NET_EDGE.ping) this.mode.placePing?.(rp);
      if (mask & NET_EDGE.interact) {
        if ((this.modeId === 'battleroyale' || this.modeId === 'city') && !(rtarget && !rtarget.spec.fixed)) {
          this.mode.tryInteract?.(rp);
        } else if (rtarget && !rtarget.spec.fixed) {
          if (rtarget.isAnchored) {
            if (this.magnets.anchor(rp, rtarget, this.time)) this.audio.anchor();
          } else if (rAnchor) {
            this.magnets.combine(rp, rtarget, rAnchor, this.time);
          } else {
            this.magnets.anchor(rp, rtarget, this.time);
          }
        }
      }
      if (mask & NET_EDGE.ability && rp.abilityCharge >= 100) {
        const rh = this.physics.raycast(rey, rdir, 60, rp.collider);
        const rpPoint = rh ? rh.point : this.abilityPointV.copy(rey).addScaledVector(rdir, 24);
        if (this.abilities.tryActivate(rp, rey, rdir.clone(), rpPoint)) {
          this.netAbilityFx(rp, rdir, rpPoint);
          this.announce(`${rp.name} — ${ABILITIES[rp.abilityId].name}`, '#ffd27a');
        }
      }
      this.moveDeps.magDashTarget = rtarget ? rtarget.position : null;
      const rmove = rt.move;
      rmove.x = rt.moveX;
      rmove.y = rt.moveY;
      rmove.jumpPressed = !!(mask & NET_EDGE.jump);
      rmove.jumpHeld = rt.jumpHeld;
      rmove.dashPressed = !!(mask & NET_EDGE.dash);
      rmove.dashHeld = rt.dashHeld;
      rmove.slideHeld = rt.slideHeld;
      rmove.magnetHeld = this.modeId === 'battleroyale' ? false : rt.magnetHeld;
      rmove.swingPressed = false;
      rmove.aim = rt.altHeld;
      if (!rpBlocked) stepMovement(rp, rmove, this.moveDeps, dt);
      const rhand = rp.getChestPosition(this.remoteHandV).addScaledVector(rdir, 0.32);
      if (!rpBlocked) this.magnets.act(rp, rtarget, rt.magnetMode, this.modeId !== 'battleroyale' && rt.magnetHeld && !!rtarget, rt.rotateDir, dt, this.time, rhand, this.allyBoost(rp));
      const rwdef = WEAPONS[rp.activeWeapon];
      const rscoped = rwdef.id === 'rail' && rt.altHeld;
      const raimHit = this.physics.raycast(rey, rdir, 120, rp.collider);
      const raimPoint = raimHit ? raimHit.point : this.remoteAimPointV.copy(rey).addScaledVector(rdir, 60);
      const raim = rt.aim;
      raim.dir = rdir;
      raim.aimPoint = raimPoint;
      raim.hasAimPoint = !!raimHit;
      raim.aiming = rt.altHeld;
      raim.scoped = rscoped;
      const rintent = rt.intent;
      rintent.fireHeld = rt.fireHeld;
      rintent.firePressed = !!(mask & NET_EDGE.fire);
      rintent.fireReleased = !!(mask & NET_EDGE.fireRel);
      rintent.altHeld = rt.altHeld;
      rintent.altPressed = !!(mask & NET_EDGE.alt);
      rintent.reloadPressed = !!(mask & NET_EDGE.reload);
      if (!rpBlocked) this.weapons.tick(rp, rintent, raim, dt);
      rt.aiming = rt.altHeld || rscoped;
      rt.idle += dt;
      this.botAim.set(rp.id, rt.aiming);
    }

    // ---- physics + world systems
    // bot abilities activated this step become active immediately for the next frame
    this.abilities.applyModifiers(this.time);
    this.physics.step();
    this.magnets.update(dt, this.time, this.focus);
    this.projectiles.update(dt, this.time);
    this.gadgets.setTime(this.time);
    this.gadgets.update(dt);
    this.abilities.update(dt, this.time);

    // ---- void / kill plane
    for (const p of this.players) {
      if (p.alive && p.position.y < this.built.result.killY) {
        const killer = this.recentAttacker(p);
        p.die(killer, 'VOID');
        this.onPlayerDied(p, killer, 'VOID');
      }
    }

    // ---- map hazards (environmental damage / currents / vents)
    this.updateMapHazards(dt);

    // ---- respawns
    const earlyRevive = this.revivalEnabled && !!this.revivalLayout;
    for (const p of this.players) {
      if (p.alive || p.revivalPhase !== REVIVAL_PHASE.NONE || !this.respawnEnabled) continue;
      if (earlyRevive && !p.noRespawn) {
        // enter the energy pipeline early so PREP flows straight into rail selection
        if (p.respawnTimer <= REVIVAL_TIMING.preDeath) this.beginRevival(p);
      } else if (p.respawnTimer <= 0) {
        this.respawnPlayer(p);
      }
    }

    // ---- REVIVAL RAIL SYSTEM: advance the energy-form pipeline
    this.updateRevival(dt);

    // ---- story course: zone progress + slab activation
    if (this.storyCourse) {
      this.storyCourse.update(dt);
      const u = this.storyCourse.uOf(local.position);
      const si = this.storyCourse.slabAt(u);
      if (si !== this.currentSlab && si >= 0) {
        this.currentSlab = si;
        const bots = this.slabBots.get(si) ?? [];
        for (const b of bots) {
          b.ctrl.passive = false;
          b.ctrl.isMover = true;
        }
        this.mode.onSlabEnter?.(si, bots.length);
      }
    }

    // ---- mode logic
    this.mode.update(dt, this.time);
    this.sandboxCount = this.sandboxSpawned.length;
    if (!this.finished) this.checkVictory();
  }

  private hazardLaunchCd = new Map<number, number>();

  /** Evaluate map-authored hazard volumes (damage / push / launch / slow). */
  private updateMapHazards(dt: number): void {
    const hazards = this.built.result.hazards;
    if (!hazards || hazards.length === 0) return;
    for (const p of this.players) {
      if (!p.alive) continue;
      const pos = p.position;
      for (const h of hazards) {
        if (h.period !== undefined && h.duty !== undefined) {
          const ph = (this.time + (h.offset ?? 0)) % h.period;
          if (ph > h.period * h.duty) continue;
        }
        if (
          pos.x < h.min[0] || pos.x > h.max[0] ||
          pos.y < h.min[1] || pos.y > h.max[1] ||
          pos.z < h.min[2] || pos.z > h.max[2]
        ) {
          continue;
        }
        switch (h.kind) {
          case 'damage':
            this.damagePlayer(p, null, h.amount * dt, h.label, p.chestPosition.clone());
            break;
          case 'push': {
            const d = h.dir ?? [0, 1, 0];
            const len = Math.hypot(d[0], d[1], d[2]) || 1;
            p.velocity.x += (d[0] / len) * h.amount * dt;
            p.velocity.y += (d[1] / len) * h.amount * dt;
            p.velocity.z += (d[2] / len) * h.amount * dt;
            break;
          }
          case 'launch': {
            const cd = this.hazardLaunchCd.get(p.id) ?? 0;
            if (cd <= 0) {
              p.velocity.y = Math.max(p.velocity.y, h.amount);
              p.grounded = false;
              p.airJumpUsed = false;
              p.wallCling = false;
              this.hazardLaunchCd.set(p.id, 0.9);
              this.effects.burst(p.chestPosition, this.built.result.accentColor, {
                count: 14,
                speed: 5,
                size: 0.15,
                life: 0.4,
                direction: new THREE.Vector3(0, 1, 0),
              });
            }
            break;
          }
          case 'slow': {
            const f = Math.max(0, 1 - h.amount * dt);
            p.velocity.x *= f;
            p.velocity.z *= f;
            break;
          }
        }
      }
    }
    for (const [id, cd] of this.hazardLaunchCd) {
      const n = cd - dt;
      if (n <= 0) this.hazardLaunchCd.delete(id);
      else this.hazardLaunchCd.set(id, n);
    }
  }

  private recentAttacker(victim: Player): Player | null {
    const credit = this.damageCredit.get(victim.id);
    if (!credit) return null;
    let best: Player | null = null;
    let bestT = -1;
    for (const [id, t] of credit) {
      if (this.time - t < 6 && t > bestT) {
        bestT = t;
        best = this.getPlayerById(id);
      }
    }
    return best;
  }

  private allyBoost(player: Player): number {
    for (const a of this.abilities.active) {
      if (a.id !== 'network' || a.team !== player.team) continue;
      if (a.nodes && a.nodes.some((n) => n.distanceTo(player.position) < 9)) return 1;
    }
    return 0;
  }

  private rememberBotOutputs(): void {
    // (reserved for future netcode / killcam; outputs are stored each step)
  }

  private handleSandbox(keys: { B: boolean; N: boolean; M: boolean; X: boolean; C: boolean }): void {
    const p = this.local;
    const fwd = new THREE.Vector3(-Math.sin(this.cameraCtrl.yaw), 0, -Math.cos(this.cameraCtrl.yaw));
    const base = p.position.clone().addScaledVector(fwd, 3.0);
    const spawnObj = (type: 'crate' | 'core', weight: 'light' | 'heavy' | 'medium', half: [number, number, number], color: number, label: string): void => {
      const y = p.position.y + half[1] + 0.35;
      const obj = this.magnets.addObject({
        type,
        weight,
        position: [base.x, y, base.z],
        half,
        color,
        label,
        ...(type === 'core' ? { mass: 52, response: 1.2 } : {}),
      });
      this.sandboxSpawned.push(obj.id);
      this.effects.ring(obj.position.clone(), color, 2.6, 0.45);
      this.effects.burst(obj.position.clone(), color, { count: 18, speed: 6, size: 0.14, life: 0.5 });
      this.audio.magnetSet(0.8);
      this.audio.metalImpact(0.5);
    };
    if (keys.B) spawnObj('crate', 'light', [0.42, 0.42, 0.42], 0x6fd8ff, 'SANDBOX CRATE');
    if (keys.N) spawnObj('crate', 'heavy', [0.8, 0.8, 0.8], 0x8d7bff, 'HEAVY CRATE');
    if (keys.M) spawnObj('core', 'medium', [1.0, 1.0, 1.0], 0xffc94d, 'FLUX ORB');
    if (keys.X) {
      const id = this.sandboxSpawned.pop();
      if (id != null) {
        const obj = this.magnets.objects.find((o) => o.id === id);
        if (obj && obj !== this.magnets.core) {
          this.effects.burst(obj.position.clone(), 0x9fe9ff, { count: 14, speed: 5, size: 0.12, life: 0.4 });
          this.magnets.removeObject(obj);
        }
      }
    }
    if (keys.C) {
      for (const id of this.sandboxSpawned) {
        const obj = this.magnets.objects.find((o) => o.id === id);
        if (obj && obj !== this.magnets.core) this.magnets.removeObject(obj);
      }
      this.sandboxSpawned = [];
      this.magnets.resetAll();
      for (const a of this.built.result.anchors) a.occupiedBy = null;
      this.magnets.silent();
      if (this.magnets.core) this.resetCore();
      this.announce('SANDBOX RESET', '#9bf6ff');
    }
    this.sandboxCount = this.sandboxSpawned.length;
  }

  // =========================================================================
  // Match end conditions & results
  // =========================================================================

  private onTimeUp(): void {
    if (this.finished) return;
    if (this.modeId === 'battleroyale') {
      // time limit reached: standings decided by kill count (score breaks ties)
      if (this.config.battle?.teams === true) {
        const kills: [number, number] = [0, 0];
        const score: [number, number] = [0, 0];
        for (const p of this.players) {
          kills[p.team] += p.stats.kills;
          score[p.team] += p.stats.score;
        }
        if (kills[0] !== kills[1]) this.winnerOverride = kills[0] > kills[1] ? 0 : 1;
        else if (score[0] !== score[1]) this.winnerOverride = score[0] > score[1] ? 0 : 1;
        this.announce('TIME — KILL COUNT DECIDES', '#ffd27a');
        this.finish(false);
        return;
      }
      let best: Player | null = null;
      let tie = false;
      for (const p of this.players) {
        if (!best) {
          best = p;
          continue;
        }
        if (p.stats.kills > best.stats.kills || (p.stats.kills === best.stats.kills && p.stats.score > best.stats.score)) {
          best = p;
          tie = false;
        } else if (p.stats.kills === best.stats.kills && p.stats.score === best.stats.score) {
          tie = true;
        }
      }
      this.brWinnerId = best && !tie ? best.id : null;
      this.announce('TIME — KILL COUNT DECIDES', '#ffd27a');
      this.finishWithWinner(0);
      return;
    }
    if (this.modeId === 'story' || this.modeId === 'rush' || this.modeId === 'survival' || this.modeId === 'trial') {
      // campaign/challenge modes fail on timeout (the mode itself calls finishWithWinner(0) on clear)
      this.finishWithWinner(1);
      return;
    }
    const isRelay = this.modeId === 'relay' || this.modeId === 'duel' || this.modeId === 'taiman' || this.modeId === 'mega' || this.modeId === 'chase' || this.modeId === 'convoy' || this.modeId === 'titan' || this.modeId === 'dominion' || this.modeId === 'fluxfront';
    const isFree = this.modeId === 'free';
    if (isRelay && this.score[0] === this.score[1] && !this.overtime) {
      this.overtime = true;
      this.timeLeft = 30;
      this.announce('OVERTIME — NEXT SCORE WINS', '#ffd27a');
      this.audio.countdown(true);
      return;
    }
    if (isFree) {
      const sorted = this.players.map((p) => p.stats.score).sort((a, b) => b - a);
      if (sorted.length > 1 && sorted[0] === sorted[1] && !this.overtime) {
        this.overtime = true;
        this.timeLeft = 30;
        this.announce('OVERTIME — BREAK THE TIE', '#ffd27a');
        this.audio.countdown(true);
        return;
      }
    }
    this.finish(false);
  }

  private checkVictory(): void {
    if (this.finished) return;
    if (this.modeId === 'battleroyale') {
      if (this.config.battle?.teams === true) {
        // team royale: last squad standing wins (placements still stamped per player)
        const aliveTeams = new Set<number>();
        for (const p of this.players) if (p.alive) aliveTeams.add(p.team);
        if (aliveTeams.size <= 1 && this.time > 8) {
          if (aliveTeams.size === 1) this.finishWithWinner([...aliveTeams][0] as Team);
          else this.finish(false);
        }
        return;
      }
      // last-one-standing: the sole survivor wins; placements were stamped on death
      let alive = 0;
      let last: Player | null = null;
      for (const p of this.players) {
        if (p.alive) {
          alive++;
          last = p;
        }
      }
      if (alive <= 1 && this.time > 8) {
        this.brWinnerId = last && alive === 1 ? last.id : null;
        this.finishWithWinner(0);
      }
      return;
    }
    if (this.modeId === 'free') {
      let best = 0;
      for (const p of this.players) best = Math.max(best, p.stats.score);
      if (this.scoreLimit > 0 && best >= this.scoreLimit) {
        this.finish(false);
      }
      return;
    }
    if (this.scoreLimit > 0) {
      if (this.score[0] >= this.scoreLimit || this.score[1] >= this.scoreLimit) {
        this.finish(false);
        return;
      }
      if (this.overtime && this.score[0] !== this.score[1]) {
        this.finish(false);
        return;
      }
    }
  }

  /** End the match immediately with `team` as the winner (mode objective, e.g. ORB CHASE capture). */
  private finishWithWinner(team: Team): void {
    if (this.finished) return;
    this.winnerOverride = team;
    this.finish(false);
  }

  /** End the match immediately (used by "End Session" in pause menu). */
  forceEnd(): void {
    this.finish(true);
  }

  private finish(forced: boolean): void {
    if (this.finished) return;
    this.finished = true;
    this.magnets.silent();
    this.localAiming = false;
    this.showScoreboard = false;
    this.mode.finalizePlaces?.();
    const result = this.buildResult(forced);
    this.result = result;
    this.deps.onFinished(result);
  }

  /** While dead, point the death cam at the killer (or nearest living enemy). */
  private updateSpectateTarget(): void {
    const me = this.local;
    const cc = this.cameraCtrl;
    if (me.alive || this.settings.deathCams === false) {
      if (cc.spectate) cc.setSpectate(null);
      return;
    }
    let tgt: Player | null = null;
    const k = this.lastKiller;
    if (k && k !== me && k.alive && this.isEnemy(k, me)) tgt = k;
    if (!tgt) {
      let best = Infinity;
      for (const p of this.players) {
        if (p === me || !p.alive || !this.isEnemy(p, me)) continue;
        const d = p.position.distanceToSquared(me.position);
        if (d < best) {
          best = d;
          tgt = p;
        }
      }
    }
    cc.setSpectate(tgt);
  }

  private buildScoreboard(): ScoreEntry[] {
    const entries: ScoreEntry[] = this.players.map((p) => ({
      id: p.id,
      name: p.name,
      team: p.team,
      isSelf: p.isLocal,
      kills: p.stats.kills,
      deaths: p.stats.deaths,
      assists: p.stats.assists,
      score: Math.round(p.stats.score),
      weapon: p.activeWeapon,
      ability: p.abilityId,
      alive: p.alive,
      respawn: p.alive ? 0 : Math.ceil(p.respawnTimer),
      ...(this.modeId === 'battleroyale' ? { place: p.battlePlace || undefined } : {}),
    }));
    if (this.modeId === 'free') {
      entries.sort((a, b) => b.score - a.score || b.kills - a.kills || a.deaths - b.deaths);
    } else if (this.modeId === 'battleroyale') {
      entries.sort((a, b) => (a.place ?? 999) - (b.place ?? 999) || b.kills - a.kills);
    } else {
      entries.sort((a, b) => a.team - b.team || b.score - a.score || b.kills - a.kills);
    }
    return entries;
  }

  private pickMvp(win: boolean): string {
    if (this.modeId === 'training' || this.modeId === 'sandbox') return this.local.name;
    let best = this.local;
    let bestVal = -Infinity;
    for (const p of this.players) {
      if (this.modeId !== 'free' && p.team !== this.local.team && !win) continue;
      if (this.modeId !== 'free' && p.team !== this.local.team) continue;
      const val =
        p.stats.kills * 100 +
        p.stats.assists * 40 +
        p.stats.objective * 120 +
        (this.modeId === 'free' ? p.stats.score * 100 : p.stats.score * 0.25) +
        (p.isLocal ? 1 : 0);
      if (val > bestVal) {
        bestVal = val;
        best = p;
      }
    }
    return best.name;
  }

  private buildResult(forced: boolean): MatchResult {
    const local = this.local;
    const isFree = this.modeId === 'free';
    const isEndless = this.modeId === 'training' || this.modeId === 'sandbox';
    const board = this.buildScoreboard();
    let win = false;
    let draw = false;
    let score: [number, number] = [this.score[0], this.score[1]];

    if (isEndless) {
      win = true;
      score = [Math.round(local.stats.score), 0];
    } else if (isFree) {
      const rival = board.find((e) => !e.isSelf)?.score ?? 0;
      const mine = Math.round(local.stats.score);
      score = [mine, rival];
      if (mine > rival) win = true;
      else if (mine === rival) draw = true;
    } else if (this.modeId === 'battleroyale') {
      const rival = board.find((e) => !e.isSelf)?.score ?? 0;
      const mine = Math.round(local.stats.score);
      score = [mine, rival];
      if (this.config.battle?.teams === true) {
        win = this.winnerOverride !== null && this.winnerOverride === local.team;
        draw = this.winnerOverride === null;
      } else {
        win = this.brWinnerId !== null && local.id === this.brWinnerId;
        draw = this.brWinnerId === null;
      }
    } else {
      score = [Math.round(this.score[0] * 10) / 10, Math.round(this.score[1] * 10) / 10];
      const myScore = this.score[local.team];
      const oppScore = this.score[1 - local.team];
      if (this.winnerOverride !== null) {
        win = this.winnerOverride === local.team;
        const w = this.winnerOverride;
        if (score[w] <= score[1 - w]) score[w] = score[1 - w] + 1;
      } else if (myScore > oppScore) win = true;
      else if (myScore === oppScore) draw = true;
    }

    const profile = this.deps.profile;
    const levelBefore = profile.data.level;
    const dur = Math.max(1, Math.round(this.elapsed));
    const base = isEndless ? 50 : 140;
    const winBonus = isEndless ? 0 : win ? 180 : 60;
    const xpGained = Math.max(
      0,
      Math.round(
        base +
          winBonus +
          local.stats.kills * 36 +
          local.stats.assists * 14 +
          local.stats.objective * 40 +
          Math.min(240, local.stats.magnetOps * 0.35) +
          Math.min(120, dur / 3),
      ),
    );
    const creditsGained = Math.round(xpGained * 0.5 + (win ? 60 : 20));

    profile.data.matches += 1;
    if (win) profile.data.wins += 1;
    profile.data.kills += local.stats.kills;
    profile.data.deaths += local.stats.deaths;
    profile.data.assists += local.stats.assists;
    profile.data.objectiveScore += Math.round(local.stats.objective);
    profile.data.magnetOps += Math.round(local.stats.magnetOps);
    profile.data.credits += creditsGained;
    const xpRes = profile.addXp(xpGained);
    profile.save();
    const unlocked = xpRes.unlocked.map((u) => u.name);

    return {
      mode: this.modeId,
      map: this.mapId,
      win,
      draw,
      score,
      duration: dur,
      kills: local.stats.kills,
      deaths: local.stats.deaths,
      assists: local.stats.assists,
      objective: Math.round(local.stats.objective),
      magnetOps: Math.round(local.stats.magnetOps),
      xpGained,
      creditsGained,
      levelBefore,
      levelAfter: profile.data.level,
      scoreboard: board,
      unlocked,
      mvp: this.pickMvp(win),
      story: this.modeId === 'story' ? (this.mode.getStoryResult?.() ?? undefined) : undefined,
      challenge:
        this.modeId === 'survival' || this.modeId === 'rush' || this.modeId === 'trial'
          ? (this.mode.getChallengeResult?.() ?? undefined)
          : undefined,
    };
  }

  // =========================================================================
  // HUD data
  // =========================================================================

  getHudSnapshot(): HudSnapshot {
    const p = this.local;
    const wh = this.weapons.getHud(p);
    const act = this.abilities.getActive(p.id);
    const activeLeft = act ? Math.max(0, act.until - this.time) : 0;
    const target = this.magnetTarget;
    let canCombine = false;
    if (target && !target.isAnchored && !target.spec.fixed) {
      canCombine = this.magnets.findNearbyAnchor(target, this.built.result.anchors, 2.8) != null;
    }
    return {
      hp: Math.max(0, Math.round(p.health)),
      maxHp: p.maxHealth,
      energy: Math.round(p.energy),
      ability: Math.round(p.abilityCharge),
      abilityActive: activeLeft,
      weapon: p.activeWeapon,
      secondary: p.activeSlot === 0 ? p.secondary : p.weapon,
      weaponLabel: p.slotLabels?.[p.activeSlot] ?? p.weaponLabels?.[p.activeWeapon] ?? undefined,
      subLabel: p.slotLabels?.[p.activeSlot === 0 ? 1 : 0] ?? p.weaponLabels?.[p.activeSlot === 0 ? p.secondary : p.weapon] ?? undefined,
      ammo: wh.ammo,
      maxAmmo: wh.maxAmmo,
      reloadProgress: wh.reloadProgress,
      heat: wh.heat,
      overheated: wh.overheated,
      score: [Math.round(this.score[0] * 10) / 10, Math.round(this.score[1] * 10) / 10],
      myTeam: p.team,
      timeLeft: Math.max(0, this.timeLeft),
      overtime: this.overtime,
      modeLabel: MODES[this.modeId].name,
      objective: this.mode.objective,
      alive: p.alive,
      respawn: p.alive ? 0 : p.respawnTimer,
      invuln: p.invuln,
      view: this.cameraCtrl.view,
      targetName: target ? target.label : null,
      targetWeight: target ? target.weight : null,
      canCombine,
      magnetMode: this.magnetMode,
      charge: wh.charge,
      fps: Math.round(this.fps),
      ping: this.isOnline ? this.getPing() : 0,
      targetDist: target ? target.position.distanceTo(p.chestPosition) : 0,
      revival:
        p.revivalPhase > REVIVAL_PHASE.NONE
          ? {
              phase: p.revivalPhase,
              side: p.revivalSide,
              select: p.revivalRail,
              autoLeft: Math.max(0, p.revivalTimer),
            }
          : null,
    };
  }

  getHudExtra(): HudExtra {
    const radar: RadarBlip[] = [];
    const nametags: NametagItem[] = [];
    const w = window.innerWidth;
    const h = window.innerHeight;
    const lp = this.local.position;
    for (const p of this.players) {
      if (p === this.local) continue;
      const inRevival = p.revivalPhase > REVIVAL_PHASE.NONE;
      if (!p.alive && !inRevival) continue;
      const enemy = this.isEnemy(this.local, p);
      const dx = p.position.x - lp.x;
      const dz = p.position.z - lp.z;
      const dist = Math.hypot(dx, dz);
      if (!enemy || dist < 34 || p.firingKick > 0.15) {
        radar.push({ dx, dz, kind: enemy ? 'enemy' : 'ally', team: p.team });
      }
      const nametagOk = p.alive || p.revivalPhase === REVIVAL_PHASE.MATERIALIZE;
      if (nametagOk && dist < 44 && (!enemy || dist < 24 || p.health < p.maxHealth)) {
        const sp = this.projectToScreen(_v1.set(p.position.x, p.position.y + 2.25, p.position.z), w, h);
        if (sp.visible) {
          nametags.push({
            x: sp.x,
            y: sp.y,
            name: p.name,
            team: p.team,
            hpPct: Math.max(0, Math.min(1, p.health / Math.max(1, p.maxHealth))),
            isEnemy: enemy,
            isCore: false,
          });
        }
      }
    }
    const core = this.magnets.core;
    if (core && !core.broken) {
      radar.push({ dx: core.position.x - lp.x, dz: core.position.z - lp.z, kind: 'core' });
      const sp = this.projectToScreen(_v1.set(core.position.x, core.position.y + core.spec.half[0] + 0.5, core.position.z), w, h);
      if (sp.visible) {
        nametags.push({ x: sp.x, y: sp.y, name: 'FLUX CORE', team: 0, hpPct: 1, isEnemy: false, isCore: true });
      }
    }
    return {
      hitMarker: this.hitMarker,
      hitMarkerKill: this.hitMarkerKill,
      damageFlash: this.damageFlash,
      damageDirs: this.dmgDirs,
      killcam: this.cameraCtrl.killcam ? { name: this.cameraCtrl.killcam.target.name, weapon: this.kcWeapon, place: this.kcPlace, t: this.cameraCtrl.killcam.t } : null,
      spectate: !this.local.alive && !this.cameraCtrl.killcam && this.cameraCtrl.spectate?.alive ? this.cameraCtrl.spectate.name : null,
      killFeed: this.killFeed,
      // Scoreboard rows are only rendered while Tab is held; skip rebuilding them every frame.
      scoreboard: this.showScoreboard ? this.buildScoreboard() : EMPTY_SCOREBOARD,
      announcement: this.announcement,
      countdown: this.countdown,
      hudNote: this.mode.hudNote,
      matchElapsed: this.elapsed,
      showScoreboard: this.showScoreboard,
      simTime: this.time,
      fps: Math.round(this.fps),
      localModeName: MODES[this.modeId].name,
      sandboxCount: this.sandboxCount,
      respawnEnabled: this.respawnEnabled,
      arenaEvent: this.arenaEventsOn ? this.arenaEventView() : null,
      isOnline: this.isOnline,
      ping: this.isOnline ? this.getPing() : 0,
      streak: this.streaks.get(this.local.id) ?? 0,
      radar,
      nametags,
      br: this.modeId === 'battleroyale' ? this.buildBrHud() : null,
    };
  }

  /** BATTLE ROYALE HUD payload: local bag + nearest loot label + tactical map dots. */
  private buildBrHud(): BrHudExtra {
    const p = this.local;
    const zs = this.mode.getZoneState?.() ?? null;
    const mapDots: { x: number; z: number; team: number; self: boolean; ally: boolean; alive: boolean }[] = [];
    for (const q of this.players) {
      if (q === p) continue;
      mapDots.push({
        x: q.position.x,
        z: q.position.z,
        team: q.team,
        self: false,
        ally: !this.isEnemy(p, q),
        alive: q.alive,
      });
    }
    const pings = (this.mode.getPingState?.() ?? []).map((pg) => ({ x: pg.x, z: pg.z }));
    const b = this.built.result.bounds;
    const bcx = (b.minX + b.maxX) / 2;
    const bcz = (b.minZ + b.maxZ) / 2;
    const wr = Math.max(Math.abs(b.maxX - bcx), Math.abs(b.minX - bcx), Math.abs(b.maxZ - bcz), Math.abs(b.minZ - bcz));
    const mkMap = (cx: number, cz: number, r: number) => ({ cx, cz, r, wr, sx: p.position.x, sz: p.position.z, dots: mapDots, pings });
    return {
      invOpen: this.brInvOpen,
      items: p.battleBag.map((s) => (s ? { k: s.k, n: s.n } : null)),
      shield: Math.round(p.battleShield),
      res: Math.floor(p.battleRes),
      prompt: this.mode.getLootPrompt?.(p) ?? null,
      map: zs ? mkMap(zs.cx, zs.cz, zs.r) : mkMap(bcx, bcz, wr),
    };
  }

  /** HUD inventory buttons: use / drop item bag slot (0|1). */
  brUseItem(slot: number): void {
    if (this.modeId !== 'battleroyale' || !this.local.alive) return;
    this.mode.useItem?.(this.local, slot);
  }

  brDropItem(slot: number): void {
    if (this.modeId !== 'battleroyale' || !this.local.alive) return;
    this.mode.dropItem?.(this.local, slot);
  }

  /** HUD inventory toggle (also bound to the inventory key). */
  brToggleInv(): void {
    if (this.modeId !== 'battleroyale') return;
    this.brInvOpen = !this.brInvOpen;
    this.audio.uiClick();
  }

  /** Convert a world position to screen-space pixels (for damage numbers). */
  projectToScreen(pos: THREE.Vector3, width: number, height: number): { x: number; y: number; visible: boolean } {
    _v2.copy(pos).project(this.camera);
    const visible = _v2.z > -1 && _v2.z < 1 && Math.abs(_v2.x) < 1.15 && Math.abs(_v2.y) < 1.15;
    return { x: (_v2.x * 0.5 + 0.5) * width, y: (-_v2.y * 0.5 + 0.5) * height, visible };
  }

  dispose(): void {
    this.magnets.silent();
    this.mode.dispose();
    this.storyCourse?.dispose();
    this.storyCourse = null;
    this.swingLine?.removeFromParent();
    this.swingLine = null;
    this.magnets.clear();
    this.projectiles.dispose();
    this.gadgets.dispose();
    this.abilities.dispose();
    this.viewmodel.dispose();
    for (const p of this.players) p.dispose(this.physics);
    this.players = [];
    this.bots = [];
    this.remotes.clear();
    this.remoteByKey.clear();
    this.netEvents.length = 0;
    this.revivalRails?.dispose();
    this.revivalEnergy?.dispose();
    this.revivalRails = null;
    this.revivalEnergy = null;
    this.cameraCtrl.revivalInfo = null;
    this.effects.dispose();
    this.lighting.dispose();
    this.scene.remove(this.sky.mesh);
    this.sky.mesh.geometry.dispose();
    this.sky.material.dispose();
    this.built.dispose();
    this.scene.remove(this.camera);
    this.scene.fog = null;
    this.scene.clear();
  }
}

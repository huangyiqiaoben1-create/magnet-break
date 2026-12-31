// ---------------------------------------------------------------------------
// MAGNET BREAK — Guest-side online match viewer
//
// Does NOT simulate physics or gameplay twice.
// Renders the real map, lighting, sky, player avatars, magnetic objects,
// projectiles, ability fields and weapon viewmodel driven by the host's
// authoritative NetSnapshot (~20 Hz) with smooth interpolation and zero-lag
// local camera control. Sends NetInputMsg (~30 Hz) to the host.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type {
  AbilityId,
  HudSnapshot,
  KillEvent,
  MagObjectType,
  MagnetMode,
  MapId,
  MatchResult,
  ModeId,
  ScoreEntry,
  Settings,
  Team,
  WeaponId,
  WeightClass,
} from '../../shared/types';
import {
  NET_EDGE,
  type NetAbilityState,
  type NetBrBomb,
  type NetBrPing,
  type NetEvent,
  type NetGadgetState,
  type NetInputMsg,
  type NetLootState,
  type NetObjectState,
  type NetPlayerState,
  type NetResultInfo,
  type NetSnapshot,
  type OnlineStartMsg,
} from '../../shared/net';
import { BR_ITEM_KINDS } from '../../shared/types';
import { ABILITIES, MAPS, MODES, WEAPONS } from '../../shared/gameData';
import { isSubId, isMeleeId, subDef, type SubId } from '../../shared/weapons';
import { meleeKindFor, meleeAnimDuration, type AttackAnimState, type MeleeAnimKind } from '../weapons/AttackAnim';
import { arsenalStatBlock, type ArsenalModel } from '../../shared/arsenal';
import { arsenalProfile } from '../../shared/weaponProfiles';
import { PLAYER, TEAM_INFO } from '../../shared/constants';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { AudioManager } from '../audio/AudioManager';
import type { InputManager } from '../input/InputManager';
import type { ProfileStore } from '../core/Storage';
import { buildMap, type BuiltMap } from '../maps/maps';
import { createSky, createLighting, updateSky, type SkyHandle, type LightingRig } from '../rendering/Lighting';
import { Effects } from '../rendering/Effects';
import { PlayerModel } from '../player/PlayerModel';
import { WeaponViewmodel } from '../weapons/WeaponViewmodel';
import type { BrHudExtra, DamageNumber, HudExtra, HudHost, NametagItem, RadarBlip } from './Match';
import { computeChaseMorph } from '../modes/ModeLogic';
import {
  REVIVAL_PHASE,
  revivalGlobalRail,
  revivalRailDef,
  revivalRailOf,
  revivalSideOf,
  type RevivalLayout,
  type RevivalPhase,
} from '../../shared/revival';
import { RevivalRails } from '../rendering/RevivalRails';
import { RevivalEnergy, type EnergyEntry } from '../rendering/RevivalEnergy';
import { RevivalCamera, type RevivalCamInfo } from '../camera/RevivalCamera';

interface RemotePlayerView {
  key: string;
  id: number;
  team: Team;
  color: number;
  model: PlayerModel;
  pos: THREE.Vector3;
  targetPos: THREE.Vector3;
  vel: THREE.Vector3;
  yaw: number;
  targetYaw: number;
  pitch: number;
  alive: boolean;
  name: string;
  hp: number;
  maxHp: number;
  firing: number;
  aiming: boolean;
  sliding: boolean;
  grounded: boolean;
  weapon: WeaponId;
  /** Active slot's arsenal item id — drives per-item melee anim kind. */
  arsenalItem: string;
  /** JSON of the active slot's arsenal model — melee classes share the
   *  'hammer' chassis, so the weapon id alone cannot detect model changes. */
  modelKey: string;
  invuln: number;
  respawnFx: number;
  /** REVIVAL RAIL: pipeline phase mirrored from the host snapshot. */
  rv: number;
  /** REVIVAL RAIL: confirmed global rail index 0..5. */
  rr: number;
  /** previous snapshot phase (for confirm-pulse / transition detection) */
  prevRv: number;
  /** local materialize grow-in timer while rv === 5 */
  matT: number;
}

interface SwingTrack {
  kind: MeleeAnimKind;
  t: number;
  dur: number;
  stage: number;
  charged: boolean;
  dir: number;
  prevFire: number;
}

interface RemoteObjectView {
  id: number;
  type: MagObjectType;
  weight: WeightClass;
  mesh: THREE.Group;
  bodyMesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  edgeMat: THREE.LineBasicMaterial;
  pos: THREE.Vector3;
  targetPos: THREE.Vector3;
  quat: THREE.Quaternion;
  targetQuat: THREE.Quaternion;
  anchored: boolean;
  broken: boolean;
  highlight: number;
  hp: number;
  maxHp: number;
  label: string;
}

interface RemoteProjView {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  pos: THREE.Vector3;
  targetPos: THREE.Vector3;
  vel: THREE.Vector3;
  seenSeq: number;
}

interface RemoteAbilityView {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  id: AbilityId;
  ownerId: number;
}

const WEIGHT_EDGE_COLORS: Record<WeightClass, number> = {
  light: 0x8fe9ff,
  medium: 0x6fb6ff,
  heavy: 0xb08cff,
};

const TYPE_COLOR: Record<MagObjectType, number> = {
  crate: 0x6b8aa6,
  plate: 0x9fb6c8,
  platform: 0x51697e,
  debris: 0x7c93a8,
  panel: 0x8ad8e8,
  core: 0xffd76a,
  beam: 0x5d7288,
  dome: 0x57708a,
};

const lerpAngle = (a: number, b: number, t: number): number => {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};

export interface RemoteMatchDeps {
  physics: PhysicsWorld;
  audio: AudioManager;
  input: InputManager;
  settings: Settings;
  profile: ProfileStore;
  camera: THREE.PerspectiveCamera;
  myKey: string;
  start: OnlineStartMsg;
  sendInput: (msg: NetInputMsg) => void;
  onFinished: (res: MatchResult) => void;
  requestPause: () => void;
  getPing: () => number;
  /** Match spectator (mid-match room join): no local player — orbit-cam a
   *  chosen combatant, send no inputs. */
  spectate?: boolean;
}

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion();

export class RemoteMatch implements HudHost {
  deps: RemoteMatchDeps;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  settings: Settings;
  effects: Effects;
  sky: SkyHandle;
  lighting: LightingRig;
  built: BuiltMap;
  viewmodel: WeaponViewmodel;

  modeId: ModeId;
  mapId: MapId;
  myKey: string;
  /** True for mid-match room spectators: free orbit camera, zero input. */
  readonly spectate: boolean;
  myTeam: Team = 0;
  /** BATTLE ROYALE two-team variant (false = FFA). */
  private brTeams = false;
  myAbilityId: AbilityId = 'overload';
  /** Menu overlay is open (doesn't stop host simulation, only suppresses local input). */
  paused = false;
  finished = false;
  fps = 60;
  time = 0;
  elapsed = 0;
  damageNumbers: DamageNumber[] = [];
  isOnline = true;
  localMenuOpen = false;

  /** Chassis weapons this guest brought into the match (for progression mastery). */
  ownWeapons(): WeaponId[] {
    const seat = this.deps.start.seats.find((s) => s.peerId === this.myKey);
    if (seat) return [seat.weapon, seat.secondary];
    const l = this.deps.profile.loadout;
    return [l.primary, l.secondary];
  }

  // local view state (instant responsiveness)
  yaw = 0;
  pitch = 0;
  view: 'third' | 'first';
  private viewBlend = 0;
  private fovCurrent = 78;
  private zoomCurrent = 1;
  private camPos = new THREE.Vector3();
  private camInitialized = false;
  private shake = 0;
  private bobTime = 0;

  // input sending
  private inputAccum = 0;
  private inputSeq = 0;
  private edgeAccum = 0;
  private wheelAccum = 0;

  // world mirrors
  private playerViews = new Map<string, RemotePlayerView>();
  /** Melee swing animation tracks keyed by player key ('me' for the local player). */
  private swings = new Map<string, SwingTrack>();
  private mySwingAnim: AttackAnimState | null = null;
  /** Resolved arsenal stat blocks per pick signature (item+skin ids). */
  private arsenalCache = new Map<string, {
    main: ReturnType<typeof arsenalStatBlock>;
    sub: ReturnType<typeof arsenalStatBlock>;
    subGear: SubId | null;
  }>();

  private arsenalFor(ps: NetPlayerState) {
    const pick = ps.arsenal;
    if (!pick) return null;
    const ck = `${pick.main}|${pick.mainSkin ?? ''}|${pick.sub}|${pick.subSkin ?? ''}|${pick.subGear ?? ''}`;
    let r = this.arsenalCache.get(ck);
    if (!r) {
      r = {
        main: arsenalStatBlock(pick.main, pick.mainSkin ?? null),
        sub: arsenalStatBlock(pick.sub, pick.subSkin ?? null),
        subGear: pick.subGear && isSubId(pick.subGear) ? (pick.subGear as SubId) : null,
      };
      this.arsenalCache.set(ck, r);
    }
    return r;
  }

  /** Arsenal item id for the player's ACTIVE slot (drives per-item anims). */
  private arsenalItemFor(ps: NetPlayerState): string {
    const a = ps.arsenal;
    if (!a) return '';
    return (ps.slot === 0 ? a.main : a.sub) ?? '';
  }

  /** Weapon id + arsenal accent/model for the player's ACTIVE slot. */
  private weaponFor(ps: NetPlayerState): { id: WeaponId; accent?: number; model: ArsenalModel | null; label?: string } {
    const av = this.arsenalFor(ps);
    if (ps.slot !== 0 && av?.subGear) {
      const sd = subDef(av.subGear);
      return { id: ps.secondary, accent: sd.color, model: null, label: sd.name };
    }
    const r = ps.slot === 0 ? av?.main : av?.sub;
    return {
      id: ps.slot === 0 ? ps.weapon : ps.secondary,
      accent: r?.color,
      model: r?.model ?? null,
      label: r?.name,
    };
  }

  /**
   * Melee swing animation reconstructed from the firingKick edge in snapshots
   * (guests don't run WeaponSystem). Returns the live pose state or null.
   */
  private meleeSwingAnim(key: string, weaponId: WeaponId, itemId: string | null, firing: number, dt: number): AttackAnimState | null {
    let sw = this.swings.get(key);
    if (!sw) {
      sw = { kind: 'slash', t: 0, dur: 0.6, stage: 0, charged: false, dir: 1, prevFire: 0 };
      this.swings.set(key, sw);
    }
    if (firing > 0.45 && sw.prevFire <= 0.45 && isMeleeId(weaponId)) {
      const prof = itemId ? arsenalProfile(itemId) : undefined;
      // BLADE rework: splatana swings read as the signature wave cut remotely
      sw.kind = prof?.blade ? 'wave' : (prof?.melee?.anim ?? meleeKindFor(weaponId));
      sw.t = 0;
      sw.dur = meleeAnimDuration(sw.kind);
      sw.stage = 0;
      sw.charged = false;
      sw.dir = 1;
    }
    sw.prevFire = firing;
    sw.t += dt;
    if (sw.t >= sw.dur) return null;
    return { kind: sw.kind, phase: Math.min(1, sw.t / sw.dur), stage: sw.stage, charged: sw.charged, dir: sw.dir };
  }
  private playerById = new Map<number, RemotePlayerView>();
  private objectViews = new Map<number, RemoteObjectView>();
  private projViews = new Map<number, RemoteProjView>();
  /** SUB gadget mirrors (mines/snares/beacons/shield/waves) — visual only. */
  private gadgetViews = new Map<number, { kind: NetGadgetState['k']; ownerId: number; obj: THREE.Object3D; mats: THREE.Material[]; seenSeq: number; radius: number; color: number; left: number }>();
  private gadSphere: THREE.SphereGeometry;
  private gadCyl: THREE.CylinderGeometry;
  private gadTorus: THREE.TorusGeometry;
  private gadBox: THREE.BoxGeometry;
  private gadRing: THREE.RingGeometry;
  private abilityViews: RemoteAbilityView[] = [];
  private projGeo: THREE.SphereGeometry;
  private discGeo: THREE.TorusGeometry;
  private abGeo: THREE.SphereGeometry;
  // ORB CHASE visuals (guests mirror the host-driven orb + arena morph)
  private orbGroup: THREE.Group | null = null;
  private orbPos = new THREE.Vector3(0, 4.6, 0);
  private orbTarget = new THREE.Vector3(0, 4.6, 0);
  private orbVisible = false;
  private orbActive = false;
  private orbR = 0.95;
  private morphMeshes: THREE.Mesh[] = [];
  private morphMat: THREE.MeshStandardMaterial | null = null;
  // FIELD DOMINION control-zone mirror + TITAN slam telegraph (host-driven via snapshot.ms)
  private domZones: { g: THREE.Group; ringMat: THREE.MeshBasicMaterial; discMat: THREE.MeshBasicMaterial; progMat: THREE.MeshBasicMaterial }[] = [];
  private titanWarn: THREE.Mesh | null = null;
  private titanWarnMat: THREE.MeshBasicMaterial | null = null;
  private titanWarnT = 0;
  private titanWarnPos = new THREE.Vector3();
  // FLUX FRONT node mirror (host-driven via snapshot.ms)
  private fluxNodes: {
    g: THREE.Group;
    ringMat: THREE.MeshBasicMaterial;
    discMat: THREE.MeshBasicMaterial;
    beamMat: THREE.MeshBasicMaterial;
    progMesh: THREE.Mesh;
    progMat: THREE.MeshBasicMaterial;
    bucket: number;
    leader: number;
  }[] = [];
  private fluxLinks: { line: THREE.Line; mat: THREE.LineBasicMaterial }[] = [];
  private fluxLinksBuilt = false;

  // BATTLE ROYALE mirror (zone ring, player-built structures, opened chests — host-driven via snapshot.ms)
  private brZoneMeshes: THREE.Object3D[] = [];
  private brZoneBaseR = 0;
  private brStructMeshes: THREE.Mesh[] = [];
  private brStructGeo: Record<number, THREE.BoxGeometry> = {};
  private brStructMat: THREE.MeshStandardMaterial | null = null;
  private brChests: { body: THREE.InstancedMesh; lid: THREE.InstancedMesh; glow: THREE.InstancedMesh } | null = null;
  private brOpened = new Set<number>();
  private brZero = new THREE.Matrix4().makeScale(0, 0, 0);
  private brMsSeen = false;
  // BR loot / ping / bomb mirrors (host-driven via snapshot.loot / brp / brb)
  private brLootW: THREE.InstancedMesh | null = null;
  private brLootI: THREE.InstancedMesh | null = null;
  private brLootCap = 160;
  private brPingPool: { g: THREE.Group; ringMat: THREE.MeshBasicMaterial; beamMat: THREE.MeshBasicMaterial }[] = [];
  private brBombPool: { mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial }[] = [];
  private brInvOpen = false;
  private pendingUse = 0;
  private pendingDrop = 0;

  // snapshot state
  private lastSnap: NetSnapshot | null = null;
  private lastSnapSeq = -1;
  /** performance.now() of the most recent applied snapshot — used to detect
   *  when the host's simulation actually (re)starts after the intro cinematic. */
  snapAt = 0;
  private lastCountdownInt = 4;
  private lastAlive = true;
  private lastScore: [number, number] = [0, 0];
  private killFeed: KillEvent[] = [];
  private announcement: { text: string; css: string; until: number } | null = null;
  private showScoreboard = false;
  private hitMarker = 0;
  private hitMarkerKill = false;
  private damageFlash = 0;
  /** Guest-side damage-direction ticks, fed by host-replicated dmgRel bearings. */
  private dmgDirs: { rel: number; t: number }[] = [];
  private hbT = 0;
  /** Guest killer cam: orbit the killer's replicated view after my death. */
  private killcam: { key: string; name: string; weapon: string; t: number; dur: number } | null = null;
  /** SPECTATE (guest): keep orbiting a living player after the killcam until respawn. */
  private specKey: string | null = null;
  private specName = '';
  private specT = 0;
  private localSelf: NetPlayerState | null = null;
  private hasInitialYaw = false;

  // ---- REVIVAL RAIL SYSTEM (guest-side rendering; host stays authoritative)
  private revivalLayout: RevivalLayout | null = null;
  private revivalRails: RevivalRails | null = null;
  private revivalEnergy: RevivalEnergy | null = null;
  private readonly revivalCam = new RevivalCamera();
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
  /** my highlighted rail while I am in the select phase (sent to the host). */
  private railSel = 1;
  private railConfirmQueued = false;

  constructor(deps: RemoteMatchDeps) {
    this.deps = deps;
    this.settings = deps.settings;
    this.camera = deps.camera;
    this.myKey = deps.myKey;
    this.modeId = deps.start.config.mode;
    this.mapId = deps.start.config.map;
    this.spectate = deps.spectate === true;
    this.brTeams = this.modeId === 'battleroyale' && deps.start.config.brTeams === true;
    const seat = deps.start.seats.find((s) => s.peerId === deps.myKey);
    if (seat) {
      this.myTeam = seat.team;
      this.myAbilityId = seat.ability;
    }
    this.view = this.spectate ? 'third' : deps.settings.defaultView;
    this.viewBlend = this.view === 'first' ? 1 : 0;
    this.fovCurrent = deps.settings.fov;

    // Build static level geometry + static colliders only (for camera clipping). No physics step()!
    deps.physics.clearLevel();
    this.scene = new THREE.Scene();
    const brMax = this.modeId === 'battleroyale' ? Math.min(99, Math.max(29, Math.round(deps.start.config.maxPlayers ?? 29))) : 0;
    const dropCount = this.modeId === 'battleroyale' ? Math.min(220, Math.max(120, 2 * brMax - 9)) : undefined;
    this.built = buildMap(this.mapId, this.scene, deps.physics, {
      ...(dropCount ? { dropCount } : {}),
      ...(deps.start.config.stage ? { customStage: deps.start.config.stage } : {}),
    });
    const mr = this.built.result;
    this.scene.fog = new THREE.FogExp2(mr.fogColor, mr.fogDensity);
    const sunDir = new THREE.Vector3(mr.sunDir[0], mr.sunDir[1], mr.sunDir[2]);
    this.sky = createSky(mr.skyTop, mr.skyBottom, sunDir, mr.accentColor);
    this.scene.add(this.sky.mesh);
    this.lighting = createLighting(
      this.scene,
      sunDir,
      mr.sunColor,
      mr.ambientColor,
      mr.accentColor,
      this.settings.quality,
    );
    this.effects = new Effects(this.scene, this.settings.quality, this.settings.particles * (this.settings.bloom ? 1 : 0.85));
    this.effects.setEnabled(true);
    this.scene.add(this.camera);
    this.viewmodel = new WeaponViewmodel(this.camera);

    // ---- REVIVAL RAIL SYSTEM: shared rail visuals + local energy renderer
    this.revivalLayout = mr.revival ?? null;
    if (this.revivalLayout) {
      this.revivalRails = new RevivalRails(this.scene, this.revivalLayout, mr.accentColor, this.settings.quality, 800, 78, mr.revivalRuntimes);
      this.revivalEnergy = new RevivalEnergy(this.scene, this.settings.quality);
    }

    this.projGeo = new THREE.SphereGeometry(1, 10, 8);
    this.discGeo = new THREE.TorusGeometry(0.3, 0.075, 8, 20);
    this.abGeo = new THREE.SphereGeometry(1, 20, 14);
    this.gadSphere = new THREE.SphereGeometry(1, 10, 8);
    this.gadCyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 10);
    this.gadTorus = new THREE.TorusGeometry(0.5, 0.06, 8, 24);
    this.gadBox = new THREE.BoxGeometry(1, 1, 1);
    this.gadRing = new THREE.RingGeometry(0.75, 1, 28);
    if (this.modeId === 'chase') this.initChaseVisuals();
    if (this.modeId === 'battleroyale') this.captureBrChests();

    // place camera nicely before the first snapshot arrives
    const fallbackSpawn = mr.spawns.find((s) => s.team === this.myTeam) ?? mr.spawns[0];
    if (fallbackSpawn) {
      this.yaw = fallbackSpawn.yaw;
      this.camPos.set(fallbackSpawn.pos[0], fallbackSpawn.pos[1] + 2.2, fallbackSpawn.pos[2] + 3.5);
    }
    this.announcement = this.spectate
      ? { text: 'SPECTATING — V で視点切替', css: '#9bf6ff', until: 3.5 }
      : { text: `${MAPS[this.mapId].name} — ${MODES[this.modeId].name}`, css: '#9bf6ff', until: 2.5 };
  }

  get local(): { abilityId: AbilityId; velocity: THREE.Vector3 } {
    const p = this.localSelf;
    return {
      abilityId: p?.abilityId ?? this.myAbilityId,
      velocity: _v2.set(p?.vx ?? 0, p?.vy ?? 0, p?.vz ?? 0),
    };
  }

  private initChaseVisuals(): void {
    this.orbGroup = new THREE.Group();
    const core = new THREE.Mesh(
      new THREE.IcosahedronGeometry(this.orbR, 2),
      new THREE.MeshStandardMaterial({ color: 0xffd35a, emissive: 0xffb020, emissiveIntensity: 1.35, metalness: 0.55, roughness: 0.2, toneMapped: false }),
    );
    const shell = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(this.orbR * 1.35, 1)),
      new THREE.LineBasicMaterial({ color: 0xfff2b8, transparent: true, opacity: 0.85, toneMapped: false }),
    );
    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(this.orbR * 1.75, 0.06, 8, 44),
      new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
    );
    halo.rotation.x = Math.PI / 2;
    core.name = 'orbCore';
    shell.name = 'orbShell';
    halo.name = 'orbHalo';
    this.orbGroup.add(core, shell, halo);
    this.orbGroup.visible = false;
    this.scene.add(this.orbGroup);
    this.morphMat = new THREE.MeshStandardMaterial({ color: 0x8f9bff, emissive: 0x3a46c8, emissiveIntensity: 0.55, metalness: 0.7, roughness: 0.32 });
    const geo = new THREE.BoxGeometry(1, 1, 1);
    for (let i = 0; i < 12; i++) {
      const mesh = new THREE.Mesh(geo, this.morphMat);
      mesh.scale.set(1.1, 2, 1.1);
      this.morphMeshes.push(mesh);
      this.scene.add(mesh);
    }
  }

  applySettings(s: Settings): void {
    this.settings = s;
    this.effects.setViewport(window.innerHeight, s.fov);
  }

  applySnapshot(snap: NetSnapshot): void {
    if (this.finished) return;
    if (snap.seq <= this.lastSnapSeq) return;
    this.lastSnapSeq = snap.seq;
    this.lastSnap = snap;
    this.snapAt = performance.now();
    this.time = snap.st;
    this.elapsed = snap.el;

    // countdown audio
    const cdInt = Math.ceil(snap.cd);
    if (snap.cd > 0 && cdInt !== this.lastCountdownInt && cdInt > 0 && cdInt <= 3) {
      this.deps.audio.countdown(cdInt === 1);
    } else if (snap.cd <= 0 && this.lastCountdownInt > 0) {
      this.deps.audio.countdown(true);
    }
    this.lastCountdownInt = cdInt;

    // score sound
    if (snap.sc[0] !== this.lastScore[0] || snap.sc[1] !== this.lastScore[1]) {
      if (snap.sc[0] > this.lastScore[0] || snap.sc[1] > this.lastScore[1]) {
        if (this.modeId !== 'circuit' || Math.floor(snap.sc[0] / 25) !== Math.floor(this.lastScore[0] / 25) || Math.floor(snap.sc[1] / 25) !== Math.floor(this.lastScore[1] / 25)) {
          this.deps.audio.score();
        }
      }
      this.lastScore = [snap.sc[0], snap.sc[1]];
    }

    this.killFeed = snap.kf || [];
    if (snap.ann) {
      this.announcement = { text: snap.ann.text, css: snap.ann.css, until: this.time + snap.ann.left };
    }

    // ---- sync players
    const seenKeys = new Set<string>();
    this.playerById.clear();
    for (const ps of snap.players) {
      seenKeys.add(ps.key);
      let pv = this.playerViews.get(ps.key);
      if (!pv) {
        const useCustom = this.modeId === 'free' && !ps.bot;
        const model = new PlayerModel(ps.team, useCustom ? ps.color : TEAM_INFO[ps.team].color);
        const wf = this.weaponFor(ps);
        model.setWeapon(wf.id, wf.accent, wf.model);
        this.scene.add(model.root);
        pv = {
          key: ps.key,
          id: ps.id,
          team: ps.team,
          color: ps.color,
          model,
          pos: new THREE.Vector3(ps.x, ps.y, ps.z),
          targetPos: new THREE.Vector3(ps.x, ps.y, ps.z),
          vel: new THREE.Vector3(ps.vx, ps.vy, ps.vz),
          yaw: ps.yaw,
          targetYaw: ps.yaw,
          pitch: ps.pitch,
          alive: ps.alive,
          name: ps.name,
          hp: ps.hp,
          maxHp: ps.maxHp,
          firing: ps.firing,
          aiming: ps.aiming,
          sliding: ps.sliding,
          grounded: ps.grounded,
          weapon: wf.id,
          arsenalItem: this.arsenalItemFor(ps),
          modelKey: wf.model ? JSON.stringify(wf.model) : '',
          invuln: ps.invuln ?? 0,
          respawnFx: ps.alive ? 1 : 0,
          rv: ps.rv ?? 0,
          rr: ps.rr ?? -1,
          prevRv: -1,
          matT: 0,
        };
        pv.prevRv = pv.rv;
        this.playerViews.set(ps.key, pv);
      } else {
        // snap large teleports (respawn/sling)
        const distSq = pv.targetPos.distanceToSquared(_v.set(ps.x, ps.y, ps.z));
        if (distSq > 36) pv.pos.set(ps.x, ps.y, ps.z);
        pv.targetPos.set(ps.x, ps.y, ps.z);
        pv.vel.set(ps.vx, ps.vy, ps.vz);
        pv.targetYaw = ps.yaw;
        pv.pitch = ps.pitch;
        if (ps.alive && !pv.alive) pv.respawnFx = 1;
        pv.alive = ps.alive;
        pv.invuln = ps.invuln ?? 0;
        pv.name = ps.name;
        pv.hp = ps.hp;
        pv.maxHp = ps.maxHp;
        pv.firing = ps.firing;
        pv.aiming = ps.aiming;
        pv.sliding = ps.sliding;
        pv.grounded = ps.grounded;
        pv.team = ps.team;
        pv.id = ps.id;
        pv.arsenalItem = this.arsenalItemFor(ps);
        const wf = this.weaponFor(ps);
        const mk = wf.model ? JSON.stringify(wf.model) : '';
        if (pv.weapon !== wf.id || pv.modelKey !== mk) {
          pv.weapon = wf.id;
          pv.modelKey = mk;
          pv.model.setWeapon(wf.id, wf.accent, wf.model);
        }
        // ---- REVIVAL RAIL: confirm pulse fires once per rail launch (shared event)
        const rvNew = ps.rv ?? 0;
        if (rvNew === REVIVAL_PHASE.RAIL && pv.prevRv === REVIVAL_PHASE.SELECT && pv.rr >= 0) {
          this.revivalRails?.pulse(pv.rr);
          if (ps.key === this.myKey) this.deps.audio.revivalLaunch();
        }
        if (rvNew === REVIVAL_PHASE.MATERIALIZE && pv.prevRv === REVIVAL_PHASE.EXIT) {
          this.effects.burst(_v.set(ps.x, ps.y + 1, ps.z), TEAM_INFO[ps.team]?.color ?? 0x9bf6ff, {
            count: 22, speed: 5, size: 0.12, life: 0.7,
          });
        }
        pv.prevRv = rvNew;
        pv.rv = rvNew;
        pv.rr = ps.rr ?? pv.rr;
      }
      this.playerById.set(ps.id, pv);

      if (ps.key === this.myKey) {
        this.myTeam = ps.team;
        this.myAbilityId = ps.abilityId;
        if (!this.hasInitialYaw) {
          this.yaw = ps.yaw;
          this.pitch = ps.pitch;
          this.hasInitialYaw = true;
        }
        if (ps.alive && !this.lastAlive) {
          this.yaw = ps.yaw;
          this.pitch = 0;
          this.damageFlash = 0;
          this.killcam = null;
          this.deps.audio.respawn();
        }
        if (ps.flash > this.damageFlash + 0.05) {
          this.deps.audio.damage();
          this.shake = Math.min(0.8, this.shake + 0.16);
          if (ps.dmgRel !== undefined) {
            this.dmgDirs.push({ rel: ps.dmgRel, t: 1 });
            if (this.dmgDirs.length > 8) this.dmgDirs.shift();
          }
        }
        if (ps.hit > 0.7 && this.hitMarker < 0.4) {
          if (ps.hitKill) this.deps.audio.kill();
          else this.deps.audio.hit();
        }
        this.damageFlash = Math.max(this.damageFlash, ps.flash);
        this.hitMarker = Math.max(this.hitMarker, ps.hit);
        if (ps.hitKill && ps.hit > 0.2) this.hitMarkerKill = true;
        this.lastAlive = ps.alive;
        this.localSelf = ps;
      }
    }
    for (const [k, pv] of this.playerViews) {
      if (!seenKeys.has(k)) {
        this.scene.remove(pv.model.root);
        pv.model.dispose();
        this.playerViews.delete(k);
      }
    }

    // ---- sync magnetic objects
    const seenObj = new Set<number>();
    for (const os of snap.objs) {
      seenObj.add(os.id);
      let ov = this.objectViews.get(os.id);
      if (!ov) {
        ov = this.createObjectView(os);
        this.objectViews.set(os.id, ov);
      }
      if (ov.targetPos.distanceToSquared(_v.set(os.x, os.y, os.z)) > 36) {
        ov.pos.set(os.x, os.y, os.z);
      }
      ov.targetPos.set(os.x, os.y, os.z);
      ov.targetQuat.set(os.qx, os.qy, os.qz, os.qw);
      ov.anchored = os.anchored;
      ov.broken = os.broken;
      ov.highlight = os.highlight;
      ov.hp = os.hp ?? ov.hp;
      ov.maxHp = os.maxHp ?? ov.maxHp;
      ov.label = os.label || ov.label;
      ov.mesh.visible = !os.broken;
    }
    for (const [id, ov] of this.objectViews) {
      if (!seenObj.has(id)) {
        this.scene.remove(ov.mesh);
        ov.bodyMesh.geometry.dispose();
        ov.mat.dispose();
        ov.edgeMat.dispose();
        this.objectViews.delete(id);
      }
    }

    // ---- sync projectiles
    for (const ps of snap.projs) {
      let pv = this.projViews.get(ps.i);
      if (!pv) {
        const mat = new THREE.MeshBasicMaterial({ color: ps.color, toneMapped: false });
        const geo = ps.kind === 'disc' || ps.kind === 'wave' ? this.discGeo : this.projGeo;
        const mesh = new THREE.Mesh(geo, mat);
        mesh.scale.setScalar(
          ps.kind === 'disc'
            ? 1
            : ps.kind === 'wave'
              ? 1.9
              : ps.kind === 'pellet'
              ? 0.08
              : ps.kind === 'mortar'
                ? 0.22
                : ps.kind === 'flak'
                  ? 0.16
                  : ps.kind === 'thrum'
                    ? 0.17
                    : ps.kind === 'tag'
                      ? 0.11
                      : ps.kind === 'vortex'
                        ? 0.24
                        : ps.kind === 'charge'
                          ? 0.1
                          : 0.14,
        );
        this.scene.add(mesh);
        pv = {
          mesh,
          mat,
          pos: new THREE.Vector3(ps.x, ps.y, ps.z),
          targetPos: new THREE.Vector3(ps.x, ps.y, ps.z),
          vel: new THREE.Vector3(ps.vx, ps.vy, ps.vz),
          seenSeq: snap.seq,
        };
        this.projViews.set(ps.i, pv);
      } else {
        if (pv.targetPos.distanceToSquared(_v.set(ps.x, ps.y, ps.z)) > 25) {
          pv.pos.set(ps.x, ps.y, ps.z);
        }
        pv.targetPos.set(ps.x, ps.y, ps.z);
        pv.vel.set(ps.vx, ps.vy, ps.vz);
        pv.mat.color.setHex(ps.color);
        pv.seenSeq = snap.seq;
      }
    }
    for (const [idx, pv] of this.projViews) {
      if (pv.seenSeq !== snap.seq) {
        this.scene.remove(pv.mesh);
        pv.mat.dispose();
        this.projViews.delete(idx);
      }
    }

    // ---- sync SUB gadget entities (visual mirrors only)
    this.syncGadgets(snap.gads ?? [], snap.seq);

    // ---- sync ability fields (dome, well, polarity, network)
    this.syncAbilities(snap.abil);

    // ---- replay one-shot FX & sounds
    if (snap.ev && snap.ev.length) {
      for (const ev of snap.ev) this.playEvent(ev);
    }

    // ---- golden orb (chase mode)
    if (this.orbGroup) {
      const o = snap.orb ?? null;
      if (o) {
        if (!this.orbVisible) this.orbPos.set(o.x, o.y, o.z);
        this.orbTarget.set(o.x, o.y, o.z);
        this.orbR = o.r || 0.95;
        this.orbVisible = true;
        this.orbActive = true;
      } else {
        this.orbVisible = false;
      }
      this.orbGroup.visible = this.orbVisible;
    }

    // ---- FIELD DOMINION control zone (ms = [x,y,z,r,owner,phaseIdx,phaseT])
    if (this.modeId === 'dominion' && snap.ms && snap.ms.length >= 7) {
      this.syncDominion(snap.ms);
    }

    // ---- FLUX FRONT field nodes (ms = [3, (x,y,z,r,owner,p0,p1,disrupted,disabledT01,cx,cy,cz) * 3])
    if (this.modeId === 'fluxfront' && snap.ms && snap.ms.length >= 34 && snap.ms[0] === 3) {
      this.syncFlux(snap.ms);
    }

    // ---- TITAN SCRAMBLE telegraph (ms = [phase,warnT01,x,y,z])
    if (this.modeId === 'titan' && snap.ms && snap.ms.length >= 5) {
      const wt = snap.ms[1];
      if (wt > 0.01) {
        this.titanWarnT = wt;
        this.titanWarnPos.set(snap.ms[2], snap.ms[3], snap.ms[4]);
        this.ensureTitanWarn();
      } else {
        this.titanWarnT = 0;
      }
    } else {
      this.titanWarnT = 0;
    }

    // ---- BATTLE ROYALE zone / builds / chests (ms = [1,cx,cz,r,phase,openedN,structN,...opened,...structs])
    if (this.modeId === 'battleroyale' && snap.ms && snap.ms.length >= 7 && snap.ms[0] === 1) {
      this.syncBr(snap.ms);
    }

    // ---- BATTLE ROYALE ground loot / tactical pings / thrown bombs
    if (this.modeId === 'battleroyale') {
      this.syncBrLoot(snap.loot ?? null);
      this.syncBrPings(snap.brp ?? null);
      this.syncBrBombs(snap.brb ?? null);
    }

    // ---- match finish
    if (snap.fin && snap.res && !this.finished) {
      this.finishFromHost(snap.res, snap);
    }
  }

  private createObjectView(os: NetObjectState): RemoteObjectView {
    const mesh = new THREE.Group();
    mesh.position.set(os.x, os.y, os.z);
    mesh.quaternion.set(os.qx, os.qy, os.qz, os.qw);
    const mat = new THREE.MeshStandardMaterial({
      color: os.color || TYPE_COLOR[os.type],
      metalness: 0.84,
      roughness: os.type === 'core' ? 0.22 : 0.34,
      emissive: os.type === 'core' ? 0xffa42e : WEIGHT_EDGE_COLORS[os.weight],
      emissiveIntensity: os.type === 'core' ? 0.9 : 0.16,
    });
    const geo =
      os.type === 'core'
        ? new THREE.IcosahedronGeometry(os.hx, 2)
        : new RoundedBoxGeometry(os.hx * 2, os.hy * 2, os.hz * 2, 2, Math.min(0.08, Math.min(os.hx, os.hy, os.hz) * 0.4));
    const bodyMesh = new THREE.Mesh(geo, mat);
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    mesh.add(bodyMesh);
    const edgeMat = new THREE.LineBasicMaterial({ color: WEIGHT_EDGE_COLORS[os.weight], transparent: true, opacity: 0.55 });
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMat);
    mesh.add(edges);
    // ZERO CURRENT bosses: guests get a recognisable silhouette (wireframe shell + halo ring)
    // since the host-side decorative meshes are not networked.
    if ((os.maxHp ?? 0) > 200 && os.label) {
      const bossCol = os.color || 0xff5d8f;
      const shell = new THREE.Mesh(
        new THREE.IcosahedronGeometry(Math.max(os.hx * 1.45, 1), 1),
        new THREE.MeshBasicMaterial({ color: bossCol, wireframe: true, transparent: true, opacity: 0.45, toneMapped: false }),
      );
      mesh.add(shell);
      const halo = new THREE.Mesh(
        new THREE.TorusGeometry(Math.max(os.hx * 1.8, 1.6), 0.07, 8, 48),
        new THREE.MeshBasicMaterial({ color: bossCol, transparent: true, opacity: 0.65, toneMapped: false }),
      );
      halo.rotation.x = Math.PI / 2;
      mesh.add(halo);
    }
    this.scene.add(mesh);
    return {
      id: os.id,
      type: os.type,
      weight: os.weight,
      mesh,
      bodyMesh,
      mat,
      edgeMat,
      pos: new THREE.Vector3(os.x, os.y, os.z),
      targetPos: new THREE.Vector3(os.x, os.y, os.z),
      quat: new THREE.Quaternion(os.qx, os.qy, os.qz, os.qw),
      targetQuat: new THREE.Quaternion(os.qx, os.qy, os.qz, os.qw),
      anchored: os.anchored,
      broken: os.broken,
      highlight: os.highlight,
      hp: os.hp ?? 0,
      maxHp: os.maxHp ?? 0,
      label: os.label ?? '',
    };
  }

  // ------------------------------------------------------------- SUB gadgets
  private buildGadgetMesh(gs: NetGadgetState): { obj: THREE.Object3D; mats: THREE.Material[] } {
    const c = gs.c;
    const add = (color: number, opacity = 1): THREE.MeshBasicMaterial =>
      new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
    switch (gs.k) {
      case 'mine': {
        const g = new THREE.Group();
        const bodyMat = new THREE.MeshStandardMaterial({ color: 0x3a2c1c, metalness: 0.8, roughness: 0.4, emissive: c, emissiveIntensity: 0.7 });
        const body = new THREE.Mesh(this.gadCyl, bodyMat);
        body.scale.set(0.34, 0.16, 0.34);
        body.position.y = 0.12;
        g.add(body);
        const lamp = new THREE.Mesh(this.gadSphere, add(0xff5030));
        lamp.scale.setScalar(0.09);
        lamp.position.y = 0.26;
        g.add(lamp);
        const legs = new THREE.Mesh(this.gadBox, bodyMat);
        legs.scale.set(0.5, 0.05, 0.5);
        legs.position.y = 0.03;
        g.add(legs);
        g.position.set(gs.x, gs.y, gs.z);
        return { obj: g, mats: [bodyMat, lamp.material as THREE.Material] };
      }
      case 'snare': {
        const g = new THREE.Group();
        const ringMat = add(c, 0.5);
        const ring = new THREE.Mesh(this.gadTorus, ringMat);
        ring.rotation.x = Math.PI / 2;
        ring.scale.setScalar(gs.r * 2);
        ring.position.y = 0.15;
        g.add(ring);
        const core = new THREE.Mesh(this.gadSphere, add(0xffffff, 0.8));
        core.scale.setScalar(0.3);
        core.position.y = 0.5;
        g.add(core);
        g.position.set(gs.x, gs.y, gs.z);
        return { obj: g, mats: [ringMat, core.material as THREE.Material] };
      }
      case 'beacon': {
        const g = new THREE.Group();
        const poleMat = new THREE.MeshStandardMaterial({ color: 0x2a3d52, metalness: 0.9, roughness: 0.3, emissive: c, emissiveIntensity: 0.6 });
        const pole = new THREE.Mesh(this.gadCyl, poleMat);
        pole.scale.set(0.16, 1.5, 0.16);
        pole.position.y = 0.75;
        g.add(pole);
        const tip = new THREE.Mesh(this.gadSphere, add(0xbfeaff));
        tip.scale.setScalar(0.14);
        tip.position.y = 1.6;
        g.add(tip);
        const ringMat = add(c, 0.4);
        const ring = new THREE.Mesh(this.gadTorus, ringMat);
        ring.rotation.x = Math.PI / 2;
        ring.scale.setScalar(gs.r * 2);
        ring.position.y = 0.1;
        g.add(ring);
        g.position.set(gs.x, gs.y, gs.z);
        return { obj: g, mats: [poleMat, tip.material as THREE.Material, ringMat] };
      }
      case 'shield': {
        // follows the owner's interpolated position in update()
        const mat = add(c, 0.2);
        const mesh = new THREE.Mesh(this.gadSphere, mat);
        mesh.scale.setScalar(gs.r * 2);
        return { obj: mesh, mats: [mat] };
      }
      case 'wave': {
        const mat = add(c, 0.7);
        const mesh = new THREE.Mesh(this.gadRing, mat);
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.set(gs.x, gs.y + 0.15, gs.z);
        return { obj: mesh, mats: [mat] };
      }
    }
  }

  private syncGadgets(list: NetGadgetState[], seq: number): void {
    for (const gs of list) {
      let v = this.gadgetViews.get(gs.i);
      if (!v) {
        const { obj, mats } = this.buildGadgetMesh(gs);
        this.scene.add(obj);
        v = { kind: gs.k, ownerId: gs.o, obj, mats, seenSeq: seq, radius: gs.r, color: gs.c, left: gs.left };
        this.gadgetViews.set(gs.i, v);
        if (gs.k === 'wave') this.effects.ring(_v.set(gs.x, gs.y + 0.2, gs.z), gs.c, gs.r, 0.4);
      } else {
        v.seenSeq = seq;
        v.radius = gs.r;
        v.color = gs.c;
        v.left = gs.left;
        if (gs.k !== 'shield') v.obj.position.set(gs.x, gs.y + (gs.k === 'wave' ? 0.15 : 0), gs.z);
      }
    }
    for (const [id, v] of this.gadgetViews) {
      if (v.seenSeq !== seq) {
        this.scene.remove(v.obj);
        for (const m of v.mats) m.dispose();
        this.gadgetViews.delete(id);
      }
    }
  }

  private syncAbilities(list: NetAbilityState[]): void {
    while (this.abilityViews.length > list.length) {
      const av = this.abilityViews.pop()!;
      this.scene.remove(av.mesh);
      av.mat.dispose();
    }
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      let av = this.abilityViews[i];
      const col = a.team === 0 ? TEAM_INFO[0].color : TEAM_INFO[1].color;
      if (!av) {
        const mat = new THREE.MeshBasicMaterial({
          color: col,
          transparent: true,
          opacity: 0.18,
          depthWrite: false,
          side: THREE.DoubleSide,
          wireframe: false,
        });
        const mesh = new THREE.Mesh(this.abGeo, mat);
        this.scene.add(mesh);
        av = { mesh, mat, id: a.id, ownerId: a.ownerId };
        this.abilityViews.push(av);
      }
      av.id = a.id;
      av.ownerId = a.ownerId;
      av.mesh.position.set(a.x, a.y, a.z);
      av.mesh.scale.setScalar(Math.max(0.5, a.radius));
      av.mat.color.setHex(a.id === 'well' ? 0x9b5cff : a.id === 'polarity' ? 0x4dffa8 : col);
      av.mat.wireframe = a.id === 'well' || a.id === 'polarity';
      av.mat.opacity = a.id === 'dome' ? 0.2 : a.id === 'network' ? 0.12 : 0.28;
      av.mesh.visible = a.id !== 'overdrive' && a.id !== 'armor' && a.id !== 'sling';
    }
  }

  private playEvent(ev: NetEvent): void {
    if (ev.k === 'shot') {
      const shooter = this.playerById.get(ev.id);
      const isMe = shooter?.key === this.myKey;
      const def = WEAPONS[ev.w];
      if (isMe || (shooter && this.camPos.distanceTo(shooter.pos) < 42)) {
        this.deps.audio.shoot(ev.w);
      }
      if (isMe) {
        this.viewmodel.kickNow(ev.c ? 1.4 : ev.w === 'pulse' ? 0.45 : 0.9);
        this.shake = Math.min(0.8, this.shake + (ev.c ? 0.14 : 0.05));
      }
      const from = _v.set(ev.x, ev.y, ev.z);
      const to = _v2.set(ev.x + ev.dx * (ev.w === 'rail' ? 48 : 22), ev.y + ev.dy * (ev.w === 'rail' ? 48 : 22), ev.z + ev.dz * (ev.w === 'rail' ? 48 : 22));
      this.effects.beam(from, to, def?.color ?? 0x9bf6ff, ev.w === 'rail' ? 0.1 : 0.045, ev.w === 'rail' ? 0.22 : 0.08);
    } else if (ev.k === 'boom') {
      const p = _v.set(ev.x, ev.y, ev.z);
      this.effects.burst(p, ev.color, { count: 24, speed: 8.5, size: 0.18, life: 0.65, gravity: -8 });
      this.effects.ring(p, ev.color, Math.max(2.5, ev.r), 0.48);
      if (this.camPos.distanceTo(p) < 55) this.deps.audio.explosion();
    } else if (ev.k === 'hit') {
      const p = _v.set(ev.x, ev.y, ev.z);
      this.effects.burst(p, ev.crit ? 0xffd27a : ev.color, { count: ev.crit ? 12 : 6, speed: 5, size: 0.1, life: 0.3 });
    } else if (ev.k === 'kill') {
      // my death → orbit the killer's replicated position (killer cam)
      if (ev.vk === this.myKey && ev.kk && this.playerViews.has(ev.kk) && this.settings.deathCams !== false) {
        this.killcam = { key: ev.kk, name: ev.n, weapon: ev.w ?? '', t: 2.4, dur: 2.4 };
        this.specKey = ev.kk || null;
        this.specT = 0;
      }
    }
  }

  private finishFromHost(info: NetResultInfo, snap: NetSnapshot): void {
    this.finished = true;
    const isFree = info.mode === 'free';
    const me = this.localSelf;
    const isBr = info.mode === 'battleroyale';
    const board: ScoreEntry[] = snap.board.map((b, idx) => ({
      id: idx + 1,
      name: b.name,
      team: b.team,
      isSelf: b.key === this.myKey,
      kills: b.kills,
      deaths: b.deaths,
      assists: b.assists,
      score: b.score,
      weapon: b.weapon,
      ability: b.ability,
      alive: b.alive,
      respawn: b.respawn,
      place: b.place,
    }));
    if (isBr) board.sort((a, b) => (a.place ?? 999) - (b.place ?? 999) || b.kills - a.kills);

    let win = false;
    let draw = info.draw;
    let score: [number, number] = info.score;
    if (isBr) {
      // last-one-standing: the host names the survivor; team royale uses winTeam
      if (this.brTeams) {
        win = !draw && info.winTeam !== null && info.winTeam === this.myTeam;
      } else {
        win = info.winnerKey != null && info.winnerKey === this.myKey;
      }
      const aliveN = snap.players.reduce((n, p) => n + (p.alive ? 1 : 0), 0);
      score = [me?.brRes ?? 0, aliveN];
    } else if (isFree) {
      const myScore = me?.score ?? 0;
      const rival = board.find((e) => !e.isSelf)?.score ?? 0;
      score = [myScore, rival];
      if (!draw) win = myScore > rival;
    } else {
      if (!draw && info.winTeam !== null) win = info.winTeam === this.myTeam;
    }

    const profile = this.deps.profile;
    const levelBefore = profile.data.level;
    const kills = me?.kills ?? 0;
    const deaths = me?.deaths ?? 0;
    const assists = me?.assists ?? 0;
    const objective = Math.round(me?.objective ?? 0);
    // Spectators watch but don't bank match XP/credits/stats.
    const xpGained = this.spectate ? 0 : Math.max(0, Math.round(140 + (win ? 180 : 60) + kills * 36 + assists * 14 + objective * 40 + Math.min(120, info.duration / 3)));
    const creditsGained = this.spectate ? 0 : Math.round(xpGained * 0.5 + (win ? 60 : 20));
    if (!this.spectate) {
      profile.data.matches += 1;
      if (win) profile.data.wins += 1;
      profile.data.kills += kills;
      profile.data.deaths += deaths;
      profile.data.assists += assists;
      profile.data.objectiveScore += objective;
      profile.data.credits += creditsGained;
      profile.addXp(xpGained);
      profile.save();
    }
    const xpRes = { unlocked: [] as { name: string }[] };

    const result: MatchResult = {
      mode: info.mode,
      map: info.map,
      win,
      draw,
      score,
      duration: info.duration,
      kills,
      deaths,
      assists,
      objective,
      magnetOps: 0,
      xpGained,
      creditsGained,
      levelBefore,
      levelAfter: profile.data.level,
      scoreboard: board,
      unlocked: xpRes.unlocked.map((u) => u.name),
      mvp: info.mvp,
    };
    this.deps.onFinished(result);
  }

  update(dtRaw: number): void {
    const dt = Math.min(0.1, Math.max(0.0005, dtRaw));
    this.fps = this.fps * 0.92 + (1 / dt) * 0.08;
    if (this.finished) return;

    const input = this.deps.input;
    const menuOpen = this.localMenuOpen || this.paused;

    if (!menuOpen) {
      if (input.wasKeyPressed('Escape') || input.wasPressed('pause')) {
        this.deps.requestPause();
      } else {
        const look = input.update(dt);
        if (this.localSelf?.alive !== false) {
          const sens = 0.0022 * (this.zoomCurrent < 0.9 ? 0.55 : 1);
          this.yaw -= look.lookX * sens;
          this.pitch = THREE.MathUtils.clamp(this.pitch - look.lookY * sens, -1.32, 1.32);
          if (this.yaw > Math.PI) this.yaw -= Math.PI * 2;
          if (this.yaw < -Math.PI) this.yaw += Math.PI * 2;
        }
        if (this.spectate) {
          // Spectators only look around and cycle the followed player.
          if (input.wasKeyPressed('KeyV')) this.cycleSpectateTarget();
        } else if (input.wasPressed('view')) {
          this.view = this.view === 'first' ? 'third' : 'first';
          this.deps.audio.uiClick();
          this.announcement = { text: this.view === 'first' ? 'FIRST-PERSON VIEW' : 'THIRD-PERSON VIEW', css: '#9bf6ff', until: this.time + 1.5 };
        }
        if (!this.spectate) {
        if (input.wasPressed('jump')) this.edgeAccum |= NET_EDGE.jump;
        if (input.wasPressed('dash')) this.edgeAccum |= NET_EDGE.dash;
        if (input.wasPressed('fire')) this.edgeAccum |= NET_EDGE.fire;
        if (input.wasReleased('fire')) this.edgeAccum |= NET_EDGE.fireRel;
        if (input.wasPressed('altFire')) this.edgeAccum |= NET_EDGE.alt;
        if (input.wasPressed('reload')) this.edgeAccum |= NET_EDGE.reload;
        if (input.wasPressed('ability')) this.edgeAccum |= NET_EDGE.ability;
        if (input.wasPressed('interact')) this.edgeAccum |= NET_EDGE.interact;
        if (input.wasPressed('magnetMode')) {
          // during rail selection the mode key cycles the rail highlight instead
          if (this.localSelf?.rv === REVIVAL_PHASE.SELECT) {
            this.railSel = (this.railSel + 2) % 3;
            this.deps.audio.uiClick();
          } else {
            this.edgeAccum |= NET_EDGE.modeCycle;
          }
        }
        if (input.wasPressed('weapon1')) this.edgeAccum |= NET_EDGE.slot1;
        if (input.wasPressed('weapon2')) this.edgeAccum |= NET_EDGE.slot2;
        if (this.modeId === 'battleroyale') {
          if (input.wasPressed('ping')) this.edgeAccum |= NET_EDGE.ping;
          if (input.wasPressed('inventory')) this.brInvOpen = !this.brInvOpen;
          // quick-use item slots while the bag has gear (3/4 mirror the HUD panel buttons)
          if (input.wasKeyPressed('Digit3')) this.pendingUse = 1;
          else if (input.wasKeyPressed('Digit4')) this.pendingUse = 2;
        }
        // REVIVAL RAIL: rail selection while my energy body waits at the revival point
        if (this.localSelf?.rv === REVIVAL_PHASE.SELECT) {
          if (input.wasKeyPressed('Digit1')) {
            this.railSel = 0;
            this.deps.audio.uiClick();
          } else if (input.wasKeyPressed('Digit2')) {
            this.railSel = 1;
            this.deps.audio.uiClick();
          } else if (input.wasKeyPressed('Digit3')) {
            this.railSel = 2;
            this.deps.audio.uiClick();
          }
          if (
            input.wasPressed('jump') ||
            input.wasPressed('interact') ||
            input.wasPressed('fire') ||
            input.wasKeyPressed('Enter')
          ) {
            this.railConfirmQueued = true;
          }
        }
        this.wheelAccum += input.consumeWheel();
        }
      }
      this.showScoreboard = input.isDown('scoreboard');
    } else {
      this.showScoreboard = false;
    }

    // ---- send input frames at ~30 Hz; edge presses (fire/jump/…) flush early
    // (~11 ms) so taps don't wait a full frame — fixes "attack didn't fire" on
    // high-latency links where the 33 ms window can swallow quick inputs.
    this.inputAccum += dt;
    const edgePending = this.edgeAccum !== 0 || this.railConfirmQueued;
    if (!this.spectate && (this.inputAccum >= 1 / 30 || (edgePending && this.inputAccum >= 1 / 90))) {
      this.inputAccum = 0;
      const mv = menuOpen ? { x: 0, y: 0 } : input.moveVector();
      const frame: NetInputMsg = {
        t: 'in',
        seq: ++this.inputSeq,
        mx: mv.x,
        my: mv.y,
        yaw: this.yaw,
        pitch: this.pitch,
        jh: !menuOpen && input.isDown('jump'),
        dh: !menuOpen && input.isDown('dash'),
        sh: !menuOpen && input.isDown('slide'),
        fh: !menuOpen && input.isDown('fire'),
        ah: !menuOpen && input.isDown('altFire'),
        mh: !menuOpen && input.isDown('magnet'),
        e: menuOpen ? 0 : this.edgeAccum,
        wheel: menuOpen ? 0 : this.wheelAccum,
      };
      // REVIVAL RAIL: selection state travels with the input stream
      if (!menuOpen && this.localSelf?.rv === REVIVAL_PHASE.SELECT) {
        frame.rs = this.railSel;
      }
      if (!menuOpen && this.pendingUse) {
        frame.iu = this.pendingUse;
        this.pendingUse = 0;
      }
      if (!menuOpen && this.pendingDrop) {
        frame.idp = this.pendingDrop;
        this.pendingDrop = 0;
      }
      if (this.railConfirmQueued) {
        frame.rc = true;
        this.railConfirmQueued = false;
      }
      this.edgeAccum = 0;
      this.wheelAccum = 0;
      this.deps.sendInput(frame);
    }

    // ---- interpolate entities
    const kP = Math.min(1, dt * 16);
    const kO = Math.min(1, dt * 18);
    this.mySwingAnim = null;
    for (const pv of this.playerViews.values()) {
      pv.pos.lerp(pv.targetPos, kP);
      pv.yaw = pv.key === this.myKey ? this.yaw : lerpAngle(pv.yaw, pv.targetYaw, kP);
      pv.model.root.position.copy(pv.pos);
      pv.model.root.rotation.y = pv.yaw + Math.PI;
      const isMe = pv.key === this.myKey;
      // ---- REVIVAL RAIL: humanoid hidden during the whole energy pipeline;
      // it only exists (growing in) during MATERIALIZE — identical on every client.
      const materializing = pv.rv === REVIVAL_PHASE.MATERIALIZE;
      // hide own model in FP — and when the third-person camera is dragged
      // into the player's head by geometry (helmet reads as a black circle)
      const cdx = this.camera.position.x - pv.pos.x;
      const cdy = this.camera.position.y - (pv.pos.y + 1.2);
      const cdz = this.camera.position.z - pv.pos.z;
      const camClose = isMe && cdx * cdx + cdy * cdy + cdz * cdz < 2.89;
      pv.model.root.visible = (pv.alive || materializing) && !(isMe && (this.view === 'first' || this.viewBlend > 0.72 || camClose));
      pv.matT = materializing ? pv.matT + dt : 0;
      pv.respawnFx = Math.max(0, pv.respawnFx - dt * 1.5);
      const attack = this.meleeSwingAnim(isMe ? 'me' : pv.key, pv.weapon, pv.arsenalItem || null, pv.firing, dt);
      if (isMe) this.mySwingAnim = attack;
      pv.model.update(dt, {
        speed: Math.hypot(pv.vel.x, pv.vel.z),
        grounded: pv.grounded,
        vy: pv.vel.y,
        sliding: pv.sliding,
        aim: pv.aiming ? 1 : 0,
        pitch: pv.pitch,
        dead: !pv.alive && !materializing,
        firing: pv.firing,
        reloading: 0,
        attack,
        time: this.time,
        invuln: pv.invuln,
        spawnFlash: pv.respawnFx,
      });
      if (materializing) {
        const k = 1 - Math.pow(1 - Math.min(1, pv.matT / 1.3), 3);
        pv.model.root.scale.setScalar(0.55 + 0.45 * k);
      } else if (pv.model.root.scale.x !== 1) {
        pv.model.root.scale.setScalar(1);
      }
    }
    for (const ov of this.objectViews.values()) {
      ov.pos.lerp(ov.targetPos, kO);
      ov.quat.slerp(ov.targetQuat, kO);
      ov.mesh.position.copy(ov.pos);
      ov.mesh.quaternion.copy(ov.quat);
      ov.edgeMat.color.setHex(ov.anchored ? 0x4dffa8 : ov.highlight > 0.2 ? 0xffffff : WEIGHT_EDGE_COLORS[ov.weight]);
      ov.edgeMat.opacity = ov.anchored ? 0.95 : 0.45 + ov.highlight * 0.5;
    }
    for (const pv of this.projViews.values()) {
      pv.targetPos.addScaledVector(pv.vel, dt * 0.45);
      pv.pos.lerp(pv.targetPos, Math.min(1, dt * 24));
      pv.mesh.position.copy(pv.pos);
    }

    // ---- SUB gadget ambient animation (repulse waves expand, shield follows owner)
    for (const v of this.gadgetViews.values()) {
      if (v.kind === 'shield') {
        const pv = this.playerById.get(v.ownerId);
        if (pv) {
          v.obj.position.set(pv.pos.x, pv.pos.y + 1.1, pv.pos.z);
          v.obj.visible = true;
        } else {
          v.obj.visible = false;
        }
        continue;
      }
      if (v.kind === 'wave') {
        // host wave lifetime is 0.9s; ring grows 0.3r → r and fades out
        const p = 1 - THREE.MathUtils.clamp(v.left / 0.9, 0, 1);
        v.obj.scale.setScalar(Math.max(0.01, v.radius * (0.3 + p) * 2));
        const mat = v.mats[0] as THREE.MeshBasicMaterial;
        mat.opacity = 0.7 * (1 - p);
      }
    }

    // ---- golden orb + arena morph
    if (this.orbGroup && this.orbVisible) {
      this.orbPos.lerp(this.orbTarget, Math.min(1, dt * 14));
      this.orbGroup.position.copy(this.orbPos);
      const core = this.orbGroup.getObjectByName('orbCore');
      const shell = this.orbGroup.getObjectByName('orbShell');
      const halo = this.orbGroup.getObjectByName('orbHalo');
      if (core) {
        core.rotation.y = this.time * 1.4;
        core.rotation.x = this.time * 0.7;
      }
      if (shell) {
        shell.rotation.y = -this.time * 0.9;
        shell.rotation.z = this.time * 0.5;
      }
      if (halo) halo.rotation.z = this.time * 1.1;
      this.orbGroup.scale.setScalar(1 + Math.sin(this.time * 5.5) * 0.07);
      if (this.orbActive && this.morphMeshes.length) {
        const pieces = computeChaseMorph(this.time, this.orbPos, this.built.result.bounds, this.morphMeshes.length);
        for (let i = 0; i < pieces.length; i++) {
          const pc = pieces[i];
          const mesh = this.morphMeshes[i];
          mesh.position.set(pc.x, pc.y + pc.h / 2, pc.z);
          mesh.scale.y = pc.h;
          mesh.rotation.y = pc.rotY;
        }
      }
    }

    // ---- titan slam telegraph ring (shrinks as the slam charges)
    if (this.titanWarn) {
      if (this.titanWarnT > 0.01) {
        this.titanWarn.visible = true;
        this.titanWarn.position.set(this.titanWarnPos.x, 0.4, this.titanWarnPos.z);
        const k = THREE.MathUtils.clamp(this.titanWarnT, 0, 1);
        this.titanWarn.scale.setScalar(0.55 + k * 0.45);
        if (this.titanWarnMat) this.titanWarnMat.opacity = 0.35 + k * 0.55;
      } else {
        this.titanWarn.visible = false;
      }
    }

    // ---- REVIVAL RAIL: energy bodies, local rail highlight, occupied glow
    this.updateRevivalVisuals(dt);

    // ---- camera
    this.updateCamera(dt);

    // ---- viewmodel
    if (this.localSelf) {
      const wf = this.weaponFor(this.localSelf);
      const wId = wf.id;
      const wdef = WEAPONS[wId];
      this.viewmodel.update(dt, {
        weapon: wId,
        accent: wf.accent,
        model: wf.model,
        viewBlend: this.viewBlend,
        recoil: this.localSelf.firing,
        reloading: this.localSelf.reload < 0.999 && this.localSelf.ammo < this.localSelf.maxAmmo && wdef.id !== 'tether',
        reloadProgress: this.localSelf.reload,
        charge: this.localSelf.charge,
        aiming: this.localSelf.aiming,
        speed: Math.hypot(this.localSelf.vx, this.localSelf.vz),
        grounded: this.localSelf.grounded,
        time: this.time,
        overheated: this.localSelf.overheated && wdef.id === 'pulse',
        attack: this.mySwingAnim,
      });
    }

    // ---- world FX
    this.effects.update(dt);
    this.sky.material.uniforms.uTime.value = this.time;
    updateSky(this.sky, this.camera);
    this.lighting.update(dt, this.time);
    this.built.result.update?.(dt, this.time);
    this.hitMarker = Math.max(0, this.hitMarker - dt * 3.2);
    if (this.hitMarker <= 0) this.hitMarkerKill = false;
    this.damageFlash = Math.max(0, this.damageFlash - dt * 1.6);
    for (let i = this.dmgDirs.length - 1; i >= 0; i--) {
      this.dmgDirs[i].t -= dt * 1.5;
      if (this.dmgDirs[i].t <= 0) this.dmgDirs.splice(i, 1);
    }
    // low-HP heartbeat, same cadence as the host-side Match
    const me = this.localSelf;
    if (me?.alive) {
      const pct = me.hp / Math.max(1, me.maxHp);
      if (pct < 0.3) {
        this.hbT -= dt;
        if (this.hbT <= 0) {
          this.hbT = 0.5 + pct * 1.6;
          this.deps.audio.heartbeat(Math.min(1, (0.3 - pct) / 0.3 + 0.35));
        }
      } else this.hbT = 0.15;
    } else this.hbT = 0.15;
    if (this.announcement && this.time > this.announcement.until) this.announcement = null;
  }

  /** HUD rail-picker: highlight rail i while I am selecting (0..2). */
  railSelect(i: number): void {
    if (this.localSelf?.rv === REVIVAL_PHASE.SELECT && i >= 0 && i <= 2) {
      this.railSel = i;
      this.deps.audio.uiClick();
    }
  }

  /** HUD rail-picker: queue rail confirmation for the next input frame. */
  railConfirm(): void {
    if (this.localSelf?.rv === REVIVAL_PHASE.SELECT) {
      this.railConfirmQueued = true;
      this.deps.audio.uiClick();
    }
  }

  /** REVIVAL RAIL: render-rate sync of rails highlight / occupied glow / energy bodies. */
  private updateRevivalVisuals(dt: number): void {
    const rails = this.revivalRails;
    const energy = this.revivalEnergy;
    if (!rails || !energy) return;
    const me = this.localSelf;
    const mySide: 0 | 1 = this.myTeam === 1 ? 1 : 0;
    // selection highlight is LOCAL ONLY — each guest lights its own chosen rail
    rails.setLocalHighlight(me && me.rv === REVIVAL_PHASE.SELECT ? revivalGlobalRail(mySide, this.railSel) : -1);
    rails.clearOccupied();
    const entries = this.energyEntries;
    entries.length = 0;
    for (const pv of this.playerViews.values()) {
      const rv = pv.rv;
      if (rv <= 0) continue;
      if (rv === REVIVAL_PHASE.RAIL && pv.rr >= 0) rails.setOccupied(pv.rr, true);
      const yOff = rv === REVIVAL_PHASE.RAIL ? 0.75 : 1.15;
      let intensity = 0.7;
      let mode: EnergyEntry['mode'] = 0;
      if (rv === REVIVAL_PHASE.PREP) intensity = 0.45;
      else if (rv === REVIVAL_PHASE.SELECT) intensity = 0.85;
      else if (rv === REVIVAL_PHASE.RAIL) {
        intensity = 1;
        mode = 1;
      } else if (rv === REVIVAL_PHASE.EXIT) {
        intensity = 0.9;
        mode = 1;
      } else if (rv === REVIVAL_PHASE.MATERIALIZE) {
        intensity = 0.5 + Math.min(1, pv.matT / 1.3) * 0.7;
        mode = 2;
      }
      entries.push({
        key: pv.id,
        x: pv.pos.x,
        y: pv.pos.y + yOff,
        z: pv.pos.z,
        vx: pv.vel.x,
        vy: pv.vel.y,
        vz: pv.vel.z,
        intensity,
        color: TEAM_INFO[pv.team]?.color ?? 0x9bf6ff,
        mode,
      });
    }
    energy.sync(entries, dt, this.time, this.camera.position);
    energy.update(dt);
    rails.update(dt, this.time, this.camera.position);
  }

  /** Build the camera-director input for MY revival pipeline state. */
  private buildRevivalCamInfo(meView: RemotePlayerView): RevivalCamInfo {
    const info = this.revivalCamInfo;
    const layout = this.revivalLayout;
    const me = this.localSelf;
    const side: 0 | 1 = this.myTeam === 1 ? 1 : 0;
    info.phase = (me?.rv ?? 0) as RevivalPhase;
    info.side = side;
    if (layout) {
      const sd = side === 0 ? layout.left : layout.right;
      info.point.set(sd.point[0], sd.point[1], sd.point[2]);
      const myRv = me?.rv ?? 0;
      if (me && myRv < REVIVAL_PHASE.RAIL) {
        const ri = myRv === REVIVAL_PHASE.SELECT ? this.railSel : 1;
        const def = revivalRailDef(layout, side, ri);
        info.railA.set(def.a[0], def.a[1], def.a[2]);
        info.railB.set(def.b[0], def.b[1], def.b[2]);
      } else if (me && me.rr != null && me.rr >= 0) {
        const def = revivalRailDef(layout, revivalSideOf(me.rr), revivalRailOf(me.rr));
        info.railA.set(def.a[0], def.a[1], def.a[2]);
        info.railB.set(def.b[0], def.b[1], def.b[2]);
      }
    }
    info.orb.set(meView.pos.x, meView.pos.y + 1.1, meView.pos.z);
    info.mat.copy(meView.pos);
    const b = this.built.result.bounds;
    info.center.set((b.minX + b.maxX) / 2, 1, (b.minZ + b.maxZ) / 2);
    info.minX = b.minX;
    info.maxX = b.maxX;
    info.minZ = b.minZ;
    info.maxZ = b.maxZ;
    return info;
  }

  /** Spectate mode: the playerView currently followed by the orbit camera. */
  private specTarget(): RemotePlayerView | null {
    let pv = this.specKey ? this.playerViews.get(this.specKey) : undefined;
    if (pv && pv.alive) return pv;
    for (const v of this.playerViews.values()) {
      if (v.alive) return v;
    }
    // nobody alive (BR endgame / warmup): fall back to anyone, else first view
    for (const v of this.playerViews.values()) return v;
    return this.playerViews.values().next().value ?? null;
  }

  /** Spectate mode: V key — cycle to the next living combatant. */
  private cycleSpectateTarget(): void {
    const alive = [...this.playerViews.values()].filter((v) => v.alive);
    if (alive.length < 2) return;
    const idx = alive.findIndex((v) => v.key === this.specKey);
    const next = alive[(idx + 1) % alive.length];
    this.specKey = next.key;
    this.specT = 0;
    this.specName = next.name;
    this.deps.audio.uiClick();
    this.announcement = { text: `SPECTATING — ${next.name.toUpperCase()}`, css: '#9bf6ff', until: this.time + 1.6 };
  }

  /** Spectate mode camera: smooth orbit around the followed player, driven by
   *  the same yaw/pitch the look input produces. */
  private updateSpectateCamera(dt: number): void {
    const pv = this.specTarget();
    if (!pv) {
      // No players replicated yet — drift around the map center.
      const b = this.built.result.bounds;
      const cx = (b.minX + b.maxX) / 2;
      const cz = (b.minZ + b.maxZ) / 2;
      const a = this.time * 0.12;
      const k = 1 - Math.exp(-dt * 2);
      this.camPos.x += (cx + Math.sin(a) * 30 - this.camPos.x) * k;
      this.camPos.y += (14 - this.camPos.y) * k;
      this.camPos.z += (cz + Math.cos(a) * 30 - this.camPos.z) * k;
      if (!this.camInitialized) {
        this.camPos.set(cx, 14, cz + 30);
        this.camInitialized = true;
      }
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(cx, 0, cz);
      this.specName = '';
      this.viewBlend += (0 - this.viewBlend) * Math.min(1, dt * 10);
      return;
    }
    this.specKey = pv.key;
    this.specName = pv.name;
    this.specT += dt;
    const dist = 7.2;
    const el = THREE.MathUtils.clamp(this.pitch, -0.15, 1.15);
    const cp = Math.cos(el);
    const tx = pv.pos.x + Math.sin(this.yaw) * cp * dist;
    const tz = pv.pos.z + Math.cos(this.yaw) * cp * dist;
    const ty = pv.pos.y + 1.1 + Math.sin(el) * dist;
    const k = 1 - Math.exp(-dt * 7);
    if (!this.camInitialized) {
      this.camPos.set(tx, ty, tz);
      this.camInitialized = true;
    } else {
      this.camPos.x += (tx - this.camPos.x) * k;
      this.camPos.y += (ty - this.camPos.y) * k;
      this.camPos.z += (tz - this.camPos.z) * k;
    }
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(pv.pos.x, pv.pos.y + 1.2, pv.pos.z);
    this.fovCurrent += (this.settings.fov - this.fovCurrent) * Math.min(1, dt * 8);
    if (Math.abs(this.camera.fov - this.fovCurrent) > 0.05) {
      this.camera.fov = this.fovCurrent;
      this.camera.updateProjectionMatrix();
    }
    this.viewBlend += (0 - this.viewBlend) * Math.min(1, dt * 10);
  }

  private updateCamera(dt: number): void {
    if (this.spectate) {
      this.updateSpectateCamera(dt);
      return;
    }
    const meView = this.playerViews.get(this.myKey);
    // ---- REVIVAL RAIL: cinematic camera while my energy body is in the pipeline
    if (meView && this.localSelf && (this.localSelf.rv ?? 0) > 0 && this.revivalLayout) {
      const out = this.revivalCam.update(dt, this.buildRevivalCamInfo(meView), this.settings.fov);
      this.camPos.copy(out.pos);
      this.camera.position.copy(out.pos);
      this.camera.lookAt(out.look);
      this.fovCurrent = out.fov;
      if (Math.abs(this.camera.fov - out.fov) > 0.05) {
        this.camera.fov = out.fov;
        this.camera.updateProjectionMatrix();
      }
      this.viewBlend += (0 - this.viewBlend) * Math.min(1, dt * 10);
      return;
    }
    this.revivalCam.reset();

    // ---- KILLER CAM (guest): orbit the killer's live replicated position
    if (this.killcam) {
      const kc = this.killcam;
      kc.t -= dt;
      const pv = this.playerViews.get(kc.key);
      if (kc.t <= 0 || !pv || !pv.alive) {
        this.killcam = null;
      } else {
        const elapsed = kc.dur - kc.t;
        const a = pv.yaw + Math.PI * 0.5 + elapsed * 0.55;
        const r = 5.4 - Math.min(1.6, elapsed * 0.5);
        const tx = pv.pos.x + Math.sin(a) * r;
        const tz = pv.pos.z + Math.cos(a) * r;
        const ty = pv.pos.y + 2.7 + Math.min(0.9, elapsed * 0.3);
        const k = 1 - Math.exp(-dt * 6);
        this.camPos.x += (tx - this.camPos.x) * k;
        this.camPos.y += (ty - this.camPos.y) * k;
        this.camPos.z += (tz - this.camPos.z) * k;
        this.camera.position.copy(this.camPos);
        this.camera.lookAt(pv.pos.x, pv.pos.y + 1.2, pv.pos.z);
        const kcFov = this.settings.fov * 0.92;
        this.fovCurrent += (kcFov - this.fovCurrent) * Math.min(1, dt * 6);
        if (Math.abs(this.camera.fov - this.fovCurrent) > 0.05) {
          this.camera.fov = this.fovCurrent;
          this.camera.updateProjectionMatrix();
        }
        this.viewBlend += (0 - this.viewBlend) * Math.min(1, dt * 10);
        return;
      }
    }

    // ---- SPECTATE (guest): after the killcam beat, orbit a living player
    // until the respawn snapshot marks us alive again.
    const meDead = this.settings.deathCams !== false && !!this.localSelf && this.localSelf.alive === false;
    if (!meDead) {
      this.specKey = null;
      this.specName = '';
    } else {
      let pv = this.specKey ? this.playerViews.get(this.specKey) : undefined;
      if (!pv || !pv.alive) {
        pv = undefined;
        for (const v of this.playerViews.values()) {
          if (v.alive) {
            pv = v;
            break;
          }
        }
      }
      if (pv) {
        this.specT += dt;
        const a = pv.yaw + Math.PI * 0.5 + this.specT * 0.3;
        const r = 6.4;
        const tx = pv.pos.x + Math.sin(a) * r;
        const tz = pv.pos.z + Math.cos(a) * r;
        const ty = pv.pos.y + 3.6 + Math.min(1.4, this.specT * 0.25);
        const k = 1 - Math.exp(-dt * 4);
        this.camPos.x += (tx - this.camPos.x) * k;
        this.camPos.y += (ty - this.camPos.y) * k;
        this.camPos.z += (tz - this.camPos.z) * k;
        this.camera.position.copy(this.camPos);
        this.camera.lookAt(pv.pos.x, pv.pos.y + 1.2, pv.pos.z);
        const sFov = this.settings.fov * 0.96;
        this.fovCurrent += (sFov - this.fovCurrent) * Math.min(1, dt * 6);
        if (Math.abs(this.camera.fov - this.fovCurrent) > 0.05) {
          this.camera.fov = this.fovCurrent;
          this.camera.updateProjectionMatrix();
        }
        this.specName = pv.name;
        this.viewBlend += (0 - this.viewBlend) * Math.min(1, dt * 10);
        return;
      }
      this.specName = '';
    }

    // Dead with nobody to spectate (or death cams off): stay third-person so
    // the FP weapon doesn't float over the corpse cam.
    const targetBlend = this.view === 'first' && !(this.localSelf && this.localSelf.alive === false) ? 1 : 0;
    this.viewBlend += (targetBlend - this.viewBlend) * Math.min(1, dt * 14);
    const scoped = !!this.localSelf && (this.localSelf.slot === 0 ? this.localSelf.weapon : this.localSelf.secondary) === 'rail' && this.localSelf.aiming;
    const zTarget = scoped ? 0.6 : this.localSelf?.aiming ? 0.86 : 1;
    this.zoomCurrent += (zTarget - this.zoomCurrent) * Math.min(1, dt * 14);
    const fovTarget = this.settings.fov * this.zoomCurrent;
    this.fovCurrent += (fovTarget - this.fovCurrent) * Math.min(1, dt * 12);
    if (Math.abs(this.camera.fov - this.fovCurrent) > 0.05) {
      this.camera.fov = this.fovCurrent;
      this.camera.updateProjectionMatrix();
    }
    this.shake = Math.max(0, this.shake - dt * 2.8);

    if (meView) {
      const eyeY = meView.sliding ? 0.92 : PLAYER.eyeHeight;
      const eye = _v.set(meView.pos.x, meView.pos.y + eyeY, meView.pos.z);
      const cp = Math.cos(this.pitch);
      const sp = Math.sin(this.pitch);
      const sy = Math.sin(this.yaw);
      const cy = Math.cos(this.yaw);
      const fwd = _v2.set(-sy * cp, sp, -cy * cp);
      const rightX = cy;
      const rightZ = -sy;
      const dist = this.settings.cameraDistance;
      const sh = this.settings.cameraShoulder;
      const tp = new THREE.Vector3(eye.x + rightX * sh - fwd.x * dist, eye.y + 0.45 - fwd.y * dist, eye.z + rightZ * sh - fwd.z * dist);
      // clip third-person camera against static level geometry
      const dir = tp.clone().sub(eye);
      const len = dir.length();
      if (len > 0.2) {
        dir.divideScalar(len);
        const hit = this.deps.physics.raycast(eye, dir, len);
        if (hit && hit.distance < len) tp.copy(eye).addScaledVector(dir, Math.max(0.4, hit.distance - 0.25));
      }
      const desired = tp.lerp(eye, this.viewBlend);
      if (!this.camInitialized || this.camPos.distanceToSquared(desired) > 100) {
        this.camPos.copy(desired);
        this.camInitialized = true;
      } else {
        this.camPos.lerp(desired, Math.min(1, dt * 26));
      }
      const speed = Math.hypot(meView.vel.x, meView.vel.z);
      if (meView.grounded && speed > 1.2) this.bobTime += dt * (6 + speed * 0.7);
      const bob = this.view === 'first' && meView.grounded ? Math.sin(this.bobTime) * 0.02 * Math.min(1, speed / 9) : 0;
      const shx = (Math.random() - 0.5) * this.shake * 0.14;
      const shy = (Math.random() - 0.5) * this.shake * 0.14;
      this.camera.position.set(this.camPos.x + shx, this.camPos.y + bob + shy, this.camPos.z);
      this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    }
  }

  getHudSnapshot(): HudSnapshot {
    const p = this.localSelf;
    // Spectators mirror the followed combatant's vitals instead of a fake self.
    const sp = this.spectate ? this.specTarget() : null;
    const s = this.lastSnap;
    const wId = p ? (p.slot === 0 ? p.weapon : p.secondary) : sp ? sp.weapon : 'coil';
    const secId = p ? (p.slot === 0 ? p.secondary : p.weapon) : 'pulse';
    return {
      hp: p?.hp ?? sp?.hp ?? 100,
      maxHp: p?.maxHp ?? sp?.maxHp ?? 100,
      energy: p?.energy ?? 100,
      ability: p?.ability ?? 0,
      abilityActive: p?.abilityLeft ?? 0,
      weapon: wId,
      secondary: secId,
      weaponLabel: p ? (p.slot === 0 ? this.arsenalFor(p)?.main?.name : this.arsenalFor(p)?.sub?.name) ?? undefined : undefined,
      subLabel: p ? (p.slot === 0 ? this.arsenalFor(p)?.sub?.name : this.arsenalFor(p)?.main?.name) ?? undefined : undefined,
      ammo: p?.ammo ?? WEAPONS[wId].magSize,
      maxAmmo: p?.maxAmmo ?? WEAPONS[wId].magSize,
      reloadProgress: p?.reload ?? 1,
      heat: p?.heat ?? 0,
      overheated: p?.overheated ?? false,
      score: s?.sc ?? [0, 0],
      myTeam: this.myTeam,
      timeLeft: s?.tl ?? MODES[this.modeId].timeLimit,
      overtime: s?.ov ?? false,
      modeLabel: MODES[this.modeId].name,
      objective: s?.obj ?? '',
      alive: p?.alive ?? sp?.alive ?? true,
      respawn: p?.respawn ?? 0,
      invuln: p?.invuln ?? sp?.invuln ?? 0,
      view: this.view,
      targetName: p?.targetName ?? null,
      targetWeight: p?.targetWeight ?? null,
      canCombine: p?.canCombine ?? false,
      magnetMode: (p?.magnetMode ?? 'attract') as MagnetMode,
      charge: p?.charge ?? 0,
      fps: Math.round(this.fps),
      ping: this.deps.getPing(),
      targetDist: p?.targetDist ?? 0,
      revival:
        p && (p.rv ?? 0) > 0
          ? { phase: p.rv ?? 0, side: this.myTeam === 1 ? 1 : 0, select: this.railSel, autoLeft: 0 }
          : null,
    };
  }

  getHudExtra(): HudExtra {
    const s = this.lastSnap;
    let board: ScoreEntry[] = (s?.board ?? []).map((b, i) => ({
      id: i + 1,
      name: b.name,
      team: b.team,
      isSelf: b.key === this.myKey,
      kills: b.kills,
      deaths: b.deaths,
      assists: b.assists,
      score: b.score,
      weapon: b.weapon,
      ability: b.ability,
      alive: b.alive,
      respawn: b.respawn,
      place: b.place,
    }));
    if (this.modeId === 'battleroyale') {
      board = board.slice().sort((a, b) => (a.place ?? 999) - (b.place ?? 999) || b.kills - a.kills);
    }
    const w = window.innerWidth;
    const h = window.innerHeight;
    const radar: RadarBlip[] = [];
    const nametags: NametagItem[] = [];
    const mePos = this.localSelf ? _v.set(this.localSelf.x, this.localSelf.y, this.localSelf.z) : null;
    if (mePos) {
      for (const pv of this.playerViews.values()) {
        if (pv.key === this.myKey) continue;
        const inRevival = pv.rv > 0;
        if (!pv.alive && !inRevival) continue;
        const isEnemy = this.modeId === 'free' || (this.modeId === 'battleroyale' && !this.brTeams) || pv.team !== this.myTeam;
        const dx = pv.pos.x - mePos.x;
        const dz = pv.pos.z - mePos.z;
        const dist = Math.hypot(dx, dz);
        if (!isEnemy || dist < 34 || pv.firing > 0.15) {
          radar.push({ dx, dz, kind: isEnemy ? 'enemy' : 'ally', team: pv.team });
        }
        const tagOk = pv.alive || pv.rv === REVIVAL_PHASE.MATERIALIZE;
        if (tagOk && dist < 42 && (!isEnemy || dist < 24 || pv.hp < pv.maxHp)) {
          const sp = this.projectToScreen(_v2.set(pv.pos.x, pv.pos.y + 2.25, pv.pos.z), w, h);
          if (sp.visible) {
            nametags.push({
              x: sp.x,
              y: sp.y,
              name: pv.name,
              team: pv.team,
              hpPct: Math.max(0, Math.min(1, pv.hp / Math.max(1, pv.maxHp))),
              isEnemy,
              isCore: false,
            });
          }
        }
      }
      if (this.orbGroup && this.orbVisible) {
        radar.push({ dx: this.orbPos.x - mePos.x, dz: this.orbPos.z - mePos.z, kind: 'core' });
        const sp = this.projectToScreen(_v2.set(this.orbPos.x, this.orbPos.y + this.orbR + 0.4, this.orbPos.z), w, h);
        if (sp.visible) {
          nametags.push({ x: sp.x, y: sp.y, name: 'GOLDEN ORB', team: 0, hpPct: 1, isEnemy: false, isCore: true });
        }
      }
      for (const ov of this.objectViews.values()) {
        if (ov.type !== 'core' || ov.broken) continue;
        const isBoss = ov.maxHp > 200 && !!ov.label;
        const dx = ov.pos.x - mePos.x;
        const dz = ov.pos.z - mePos.z;
        const dist = Math.hypot(dx, dz);
        if (!isBoss || dist < 55) {
          radar.push({ dx, dz, kind: 'core' });
        }
        const sp = this.projectToScreen(_v2.set(ov.pos.x, ov.pos.y + (isBoss ? 2.2 : 1.6), ov.pos.z), w, h);
        if (sp.visible) {
          nametags.push({
            x: sp.x,
            y: sp.y,
            name: isBoss ? ov.label : 'FLUX CORE',
            team: isBoss ? 1 : 0,
            hpPct: isBoss ? Math.max(0, Math.min(1, ov.hp / Math.max(1, ov.maxHp))) : 1,
            isEnemy: isBoss,
            isCore: !isBoss,
          });
        }
      }
    }
    return {
      hitMarker: this.hitMarker,
      hitMarkerKill: this.hitMarkerKill,
      damageFlash: this.damageFlash,
      damageDirs: this.dmgDirs,
      killcam: this.killcam ? { name: this.killcam.name, weapon: this.killcam.weapon, t: this.killcam.t } : null,
      spectate: this.spectate
        ? this.specName || '…'
        : this.localSelf && this.localSelf.alive === false && !this.killcam
          ? this.specName || null
          : null,
      killFeed: this.killFeed,
      scoreboard: board,
      announcement: this.announcement,
      countdown: s?.cd ?? 0,
      hudNote: this.brHudNote(s),
      matchElapsed: this.elapsed,
      showScoreboard: this.showScoreboard,
      simTime: this.time,
      fps: Math.round(this.fps),
      localModeName: MODES[this.modeId].name,
      sandboxCount: 0,
      respawnEnabled: this.modeId !== 'battleroyale',
      arenaEvent: s?.ae ? { name: s.ae.n, css: s.ae.c, left: Math.max(0, s.ae.l) } : null,
      isOnline: true,
      ping: this.deps.getPing(),
      streak: this.localSelf?.streak ?? 0,
      radar,
      nametags,
      br: this.modeId === 'battleroyale' ? this.buildRemoteBrHud(s) : null,
    };
  }

  /** BATTLE ROYALE per-player HUD line (alive count is global; res/build are mine). */
  private brHudNote(s: NetSnapshot | null): string {
    if (this.modeId !== 'battleroyale' || !s) return s?.note ?? '';
    const alive = s.players.reduce((n, p) => n + (p.alive ? 1 : 0), 0);
    const me = this.localSelf;
    const defs = ['WALL', 'FLOOR', 'BLOCK'];
    const costs = [8, 10, 4];
    const bi = (me?.brBuild ?? 0) % 3;
    const res = me ? Math.floor(me.brRes ?? 0) : 0;
    const place = me?.brPlace ? `  ·  #${me.brPlace} PLACE` : '';
    return `ALIVE ${alive}  ·  RES ${res}  ·  [${defs[bi]} ${costs[bi]}]${place}`;
  }

  projectToScreen(pos: THREE.Vector3, width: number, height: number): { x: number; y: number; visible: boolean } {
    _q.setFromEuler(this.camera.rotation);
    const p = pos.clone().project(this.camera);
    const visible = p.z > -1 && p.z < 1 && Math.abs(p.x) < 1.15 && Math.abs(p.y) < 1.15;
    return { x: (p.x * 0.5 + 0.5) * width, y: (-p.y * 0.5 + 0.5) * height, visible };
  }

  /** Mirror the host's FIELD DOMINION control zone: ms = [x,y,z,r,owner,phaseIdx,phaseT01]. */
  private syncDominion(ms: number[]): void {
    const sc = this.built.result.scale ?? 1;
    const PHASE_COLORS = [0x9bf6ff, 0xff6ad5, 0xffb054];
    const NEUTRAL = 0x8fa6b8;
    while (this.domZones.length < 1) {
      const ringMat = new THREE.MeshBasicMaterial({ color: NEUTRAL, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
      const discMat = new THREE.MeshBasicMaterial({ color: NEUTRAL, transparent: true, opacity: 0.08, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
      const progMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
      const g = new THREE.Group();
      g.scale.setScalar(sc);
      const mkRing = (ri: number, ro: number, y: number) => {
        const m = new THREE.Mesh(new THREE.RingGeometry(ri, ro, 64), ringMat);
        m.rotation.x = -Math.PI / 2;
        m.position.y = y;
        g.add(m);
        return m;
      };
      // geometry authored in pre-scale units (group.scale = map scale), matching the host mode
      mkRing(4.6 - 0.3, 4.6, 0.5);
      mkRing(4.6 * 0.5, 4.6 * 0.5 + 0.12, 0.51);
      const disc = new THREE.Mesh(new THREE.CircleGeometry(4.6 - 0.32, 48), discMat);
      disc.rotation.x = -Math.PI / 2;
      disc.position.y = 0.48;
      g.add(disc);
      const prog = new THREE.Mesh(new THREE.RingGeometry(4.6 + 0.25, 4.6 + 0.55, 64), progMat);
      prog.rotation.x = -Math.PI / 2;
      prog.position.y = 0.52;
      g.add(prog);
      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(0.4, 0.65, 4.4, 14, 1, true),
        new THREE.MeshBasicMaterial({ color: NEUTRAL, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
      );
      beam.position.y = 2.3;
      g.add(beam);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.2, 14), new THREE.MeshStandardMaterial({ color: 0x2c3a4a, metalness: 0.85, roughness: 0.3 }));
      cap.position.y = 0.1;
      g.add(cap);
      g.visible = false;
      this.scene.add(g);
      this.domZones.push({ g, ringMat, discMat, progMat });
    }
    const dz = this.domZones[0];
    const x = ms[0];
    const z = ms[2];
    const owner = ms[4];
    const phaseIdx = Math.round(ms[5]) % PHASE_COLORS.length;
    const phaseT = ms[6];
    dz.g.visible = true;
    dz.g.position.set(x, 0, z);
    const col = owner !== -1 ? (owner === 0 ? 0x2fe6ff : 0xffa42e) : PHASE_COLORS[phaseIdx] ?? NEUTRAL;
    dz.ringMat.color.setHex(col);
    dz.discMat.color.setHex(col);
    dz.progMat.color.setHex(PHASE_COLORS[phaseIdx] ?? NEUTRAL);
    dz.progMat.opacity = 0.15 + phaseT * 0.5;
    dz.ringMat.opacity = owner !== -1 ? 0.7 + Math.sin(this.time * 4) * 0.18 : 0.5 + Math.sin(this.time * 2.2) * 0.15 + phaseT * 0.2;
    dz.discMat.opacity = owner !== -1 ? 0.12 : 0.07;
    dz.g.rotation.y = this.time * 0.12;
    void sc;
  }

  /** Mirror the host's FLUX FRONT field nodes + control links.
   *  ms = [3, (x,y,z,r,owner,p0,p1,disrupted,disabledT01,cx,cy,cz) * 3] */
  private syncFlux(ms: number[]): void {
    const R = 6.5;
    const NEUTRAL = 0x8fa6b8;
    const DISRUPT = 0xff5470;
    const o = 1;
    // lazily build node visuals
    while (this.fluxNodes.length < 3) {
      const ringMat = new THREE.MeshBasicMaterial({ color: NEUTRAL, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
      const discMat = new THREE.MeshBasicMaterial({ color: NEUTRAL, transparent: true, opacity: 0.09, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
      const beamMat = new THREE.MeshBasicMaterial({ color: NEUTRAL, transparent: true, opacity: 0.13, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
      const progMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
      const g = new THREE.Group();
      const mk = (geo: THREE.BufferGeometry, mat: THREE.Material, y: number, rx = true) => {
        const m = new THREE.Mesh(geo, mat);
        if (rx) m.rotation.x = -Math.PI / 2;
        m.position.y = y;
        g.add(m);
        return m;
      };
      mk(new THREE.RingGeometry(R - 0.35, R, 64), ringMat, 0.5);
      mk(new THREE.RingGeometry(R * 0.45, R * 0.45 + 0.14, 48), ringMat, 0.51);
      mk(new THREE.CircleGeometry(R - 0.4, 48), discMat, 0.48);
      const progMesh = mk(new THREE.RingGeometry(R + 0.22, R + 0.55, 64, 1, -Math.PI / 2, 0.001), progMat, 0.52);
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.7, 4.6, 14, 1, true), beamMat);
      beam.position.y = 2.4;
      g.add(beam);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.22, 14), new THREE.MeshStandardMaterial({ color: 0x2c3a4a, metalness: 0.85, roughness: 0.3 }));
      cap.position.y = 0.12;
      g.add(cap);
      g.visible = false;
      this.scene.add(g);
      this.fluxNodes.push({ g, ringMat, discMat, beamMat, progMesh, progMat, bucket: -1, leader: -1 });
    }
    const parsed: { x: number; y: number; z: number; r: number; owner: number; p0: number; p1: number; dis: boolean; disT: number; cx: number; cy: number; cz: number }[] = [];
    for (let i = 0; i < 3; i++) {
      const b = o + i * 12;
      parsed.push({
        x: ms[b], y: ms[b + 1], z: ms[b + 2], r: ms[b + 3],
        owner: Math.round(ms[b + 4]), p0: ms[b + 5], p1: ms[b + 6],
        dis: ms[b + 7] > 0.5, disT: ms[b + 8], cx: ms[b + 9], cy: ms[b + 10], cz: ms[b + 11],
      });
    }
    // link lines (built once positions are known — nodes are static)
    if (!this.fluxLinksBuilt) {
      this.fluxLinksBuilt = true;
      for (let i = 0; i < 3; i++) {
        for (let j = i + 1; j < 3; j++) {
          const a = parsed[i];
          const c = parsed[j];
          const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(a.x, 0.6, a.z), new THREE.Vector3(c.x, 0.6, c.z)]);
          const mat = new THREE.LineBasicMaterial({ color: 0x2fe6ff, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false });
          const line = new THREE.Line(geo, mat);
          line.visible = false;
          line.frustumCulled = false;
          this.scene.add(line);
          this.fluxLinks.push({ line, mat });
        }
      }
    }
    for (let i = 0; i < 3; i++) {
      const n = parsed[i];
      const v = this.fluxNodes[i];
      const sc = n.r / R;
      v.g.visible = true;
      v.g.position.set(n.x, 0, n.z);
      v.g.scale.setScalar(sc);
      const ownerCol = n.owner === -1 ? NEUTRAL : n.owner === 0 ? 0x2fe6ff : 0xffa42e;
      const col = n.disT > 0.01 ? 0x5a6470 : n.dis ? DISRUPT : ownerCol;
      v.ringMat.color.setHex(col);
      v.discMat.color.setHex(col);
      v.beamMat.color.setHex(col);
      const flicker = n.dis ? 0.55 + Math.sin(this.time * 18) * 0.3 : 0;
      v.ringMat.opacity = n.disT > 0.01 ? 0.22 : n.owner !== -1 ? 0.7 + Math.sin(this.time * 4) * 0.16 : 0.5 + Math.sin(this.time * 2.2) * 0.15;
      v.discMat.opacity = n.disT > 0.01 ? 0.03 : n.owner !== -1 ? 0.13 : 0.08;
      v.beamMat.opacity = n.disT > 0.01 ? 0.05 : 0.12 + flicker * 0.2;
      v.g.rotation.y = this.time * 0.1 + n.x * 0.01;
      const lead = Math.max(n.p0, n.p1);
      const leader = n.p0 >= n.p1 ? 0 : 1;
      const bucket = Math.round(lead * 20);
      const frozen = n.dis || n.disT > 0.01;
      if (bucket !== v.bucket || leader !== v.leader || (bucket === 0 && v.bucket !== 0)) {
        v.bucket = bucket;
        v.leader = leader;
        v.progMesh.geometry.dispose();
        v.progMesh.geometry = new THREE.RingGeometry(R + 0.22, R + 0.55, 64, 1, -Math.PI / 2, Math.max(0.001, lead * Math.PI * 2));
      }
      const showArc = !frozen && lead > 0.02;
      v.progMat.opacity = showArc ? 0.85 : 0;
      if (showArc) v.progMat.color.setHex(leader === 0 ? 0x2fe6ff : 0xffa42e);
      else if (n.disT > 0.01) v.progMat.color.setHex(0x5a6470);
      void sc;
    }
    // control links: pair visible when both ends share a live owner
    let li = 0;
    for (let i = 0; i < 3; i++) {
      for (let j = i + 1; j < 3; j++) {
        const a = parsed[i];
        const c = parsed[j];
        const { line, mat } = this.fluxLinks[li++];
        const live = a.owner !== -1 && a.owner === c.owner && !a.dis && !c.dis && a.disT <= 0.01 && c.disT <= 0.01;
        line.visible = live;
        if (live) {
          mat.color.setHex(a.owner === 0 ? 0x2fe6ff : 0xffa42e);
          mat.opacity = 0.35 + Math.sin(this.time * 5) * 0.15;
        }
      }
    }
  }

  /** Grab the instanced chest views the BR map builder left in the scene. */
  private captureBrChests(): void {
    this.scene.traverse((o) => {
      if (o.name === 'brChests') {
        const ud = o.userData.brChests as { body: THREE.InstancedMesh; lid: THREE.InstancedMesh; glow: THREE.InstancedMesh } | undefined;
        if (ud) this.brChests = ud;
      }
    });
  }

  /** Mirror the host's BATTLE ROYALE state: safe-zone rings, player builds, opened chests.
   *  ms = [1, cx, cz, r, phase, openedCount, structCount, ...openedIdx, ...structs(x,y,z,rotY,kind)*5] */
  private syncBr(ms: number[]): void {
    const cx = ms[1];
    const cz = ms[2];
    const r = ms[3];
    const openedCount = Math.max(0, Math.min(400, Math.round(ms[5] ?? 0)));
    const structCount = Math.max(0, Math.min(400, Math.round(ms[6] ?? 0)));
    const sc = this.built.result.scale || 1;

    // ---- zone rings (create once, rescale absolutely each snapshot)
    if (!this.brZoneMeshes.length) {
      const mk = (radius: number, color: number, opacity: number) => {
        const m = new THREE.Mesh(
          new THREE.RingGeometry(radius * 0.985, radius, 64),
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }),
        );
        m.rotation.x = -Math.PI / 2;
        m.position.y = 0.6;
        this.scene.add(m);
        this.brZoneMeshes.push(m);
      };
      mk(1, 0xff5f5f, 0.14); // outer danger rim (scaled to 1.22r below)
      mk(1, 0x54e0a0, 0.24); // safe edge
      const wall = new THREE.Mesh(
        new THREE.CylinderGeometry(1, 1, 140, 48, 1, true),
        new THREE.MeshBasicMaterial({ color: 0x54e0a0, transparent: true, opacity: 0.06, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
      );
      wall.position.y = 70;
      this.scene.add(wall);
      this.brZoneMeshes.push(wall);
      this.brZoneBaseR = Math.max(1, r);
    }
    const outer = this.brZoneMeshes[0];
    const inner = this.brZoneMeshes[1];
    const wall = this.brZoneMeshes[2];
    outer.scale.set((r * 1.22) / this.brZoneBaseR, 1, (r * 1.22) / this.brZoneBaseR);
    inner.scale.set(r / this.brZoneBaseR, 1, r / this.brZoneBaseR);
    wall.scale.set(r / this.brZoneBaseR, 1, r / this.brZoneBaseR);
    for (const m of this.brZoneMeshes) {
      m.position.x = cx;
      m.position.z = cz;
    }
    void sc;

    // ---- opened chests (zero their instanced transforms, once each)
    if (this.brChests) {
      const { body, lid, glow } = this.brChests;
      let dirty = false;
      for (let i = 0; i < openedCount; i++) {
        const idx = Math.round(ms[7 + i] ?? -1);
        if (idx < 0 || this.brOpened.has(idx)) continue;
        this.brOpened.add(idx);
        body.setMatrixAt(idx, this.brZero);
        lid.setMatrixAt(idx, this.brZero);
        glow.setMatrixAt(idx, this.brZero);
        dirty = true;
      }
      if (dirty) {
        body.instanceMatrix.needsUpdate = true;
        lid.instanceMatrix.needsUpdate = true;
        glow.instanceMatrix.needsUpdate = true;
      }
    }

    // ---- player-built structures (append-only on the host)
    const DIMS: [number, number, number][] = [[4, 3, 0.4], [4, 0.3, 4], [1.5, 1.5, 1.5]];
    if (!this.brStructMat) {
      this.brStructMat = new THREE.MeshStandardMaterial({ color: 0x9be8ff, metalness: 0.5, roughness: 0.5, emissive: 0x0a3a44, emissiveIntensity: 0.6 });
    }
    const base = 7 + openedCount;
    for (let i = this.brStructMeshes.length; i < structCount; i++) {
      const kind = Math.max(0, Math.min(2, Math.round(ms[base + i * 5 + 4] ?? 0))) as 0 | 1 | 2;
      const d = DIMS[kind];
      const geo = (this.brStructGeo[kind] ??= new THREE.BoxGeometry(d[0] * sc, d[1] * sc, d[2] * sc));
      const mesh = new THREE.Mesh(geo, this.brStructMat);
      mesh.castShadow = mesh.receiveShadow = true;
      this.scene.add(mesh);
      this.brStructMeshes.push(mesh);
    }
    for (let i = 0; i < this.brStructMeshes.length; i++) {
      const mesh = this.brStructMeshes[i];
      mesh.visible = i < structCount;
      if (i >= structCount) continue;
      const o = base + i * 5;
      mesh.position.set(ms[o], ms[o + 1], ms[o + 2]);
      mesh.rotation.y = ms[o + 3];
    }
    this.brMsSeen = true;
  }

  // ------------------------------------------------------------------ BATTLE ROYALE mirrors

  /** Ground loot: two instanced pools (weapon crates / item pickups) rebuilt from the snapshot. */
  private syncBrLoot(list: NetLootState[] | null): void {
    const sc = this.built.result.scale || 1;
    if (!this.brLootW) {
      const wMat = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.55, roughness: 0.45, emissive: 0x223344, emissiveIntensity: 0.5 });
      this.brLootW = new THREE.InstancedMesh(new THREE.BoxGeometry(0.42 * sc, 0.42 * sc, 0.42 * sc), wMat, this.brLootCap);
      this.brLootW.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.brLootW.castShadow = true;
      const iMat = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.3, roughness: 0.5, emissive: 0x334455, emissiveIntensity: 0.6 });
      this.brLootI = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.3 * sc), iMat, this.brLootCap);
      this.brLootI.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.brLootI.castShadow = true;
      this.scene.add(this.brLootW, this.brLootI);
    }
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3(1, 1, 1);
    const col = new THREE.Color();
    let nw = 0;
    let ni = 0;
    const RARITY_COLORS = [0x9fb4c8, 0x4da3ff, 0xb46bff, 0xffb02e];
    const ITEM_COLORS = [0x7dff9a, 0x6fb8ff, 0xff5f5f];
    if (list) {
      for (const l of list) {
        if (nw + ni >= this.brLootCap * 2) break;
        const bob = Math.sin(this.time * 2.4 + l.i * 1.7) * 0.07;
        m.compose(_v.set(l.x, l.y + 0.55 + bob, l.z), q.identity(), s);
        if (l.k === 0) {
          if (nw >= this.brLootCap) continue;
          this.brLootW!.setMatrixAt(nw, m);
          col.setHex(RARITY_COLORS[Math.max(0, Math.min(3, l.r))] ?? RARITY_COLORS[0]);
          this.brLootW!.setColorAt(nw, col);
          nw++;
        } else {
          if (ni >= this.brLootCap) continue;
          this.brLootI!.setMatrixAt(ni, m);
          col.setHex(ITEM_COLORS[Math.max(0, Math.min(2, l.it ?? 0))] ?? ITEM_COLORS[0]);
          this.brLootI!.setColorAt(ni, col);
          ni++;
        }
      }
    }
    // hide unused slots
    for (let i = nw; i < this.brLootCap; i++) this.brLootW!.setMatrixAt(i, zero);
    for (let i = ni; i < this.brLootCap; i++) this.brLootI!.setMatrixAt(i, zero);
    this.brLootW!.instanceMatrix.needsUpdate = true;
    this.brLootI!.instanceMatrix.needsUpdate = true;
    if (this.brLootW!.instanceColor) this.brLootW!.instanceColor.needsUpdate = true;
    if (this.brLootI!.instanceColor) this.brLootI!.instanceColor.needsUpdate = true;
  }

  /** Tactical pings: vertical beacon + ground ring, team coloured, fading with TTL. */
  private syncBrPings(list: NetBrPing[] | null): void {
    const n = list?.length ?? 0;
    while (this.brPingPool.length < Math.min(n, 12)) {
      const g = new THREE.Group();
      const beamMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 9, 6, 1, true), beamMat);
      beam.position.y = 4.5;
      g.add(beam);
      const ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.8, 1.05, 32), ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.25;
      g.add(ring);
      g.visible = false;
      this.scene.add(g);
      this.brPingPool.push({ g, ringMat, beamMat });
    }
    for (let i = 0; i < this.brPingPool.length; i++) {
      const slot = this.brPingPool[i];
      const p = list && i < n ? list[i] : null;
      if (!p) {
        slot.g.visible = false;
        continue;
      }
      slot.g.visible = true;
      slot.g.position.set(p.x, p.y, p.z);
      const fade = Math.min(1, Math.max(0.15, p.left / 4));
      const teamCol = p.t === 0 ? 0x2fe6ff : p.t === 1 ? 0xffa42e : 0xff5f5f;
      slot.ringMat.color.setHex(teamCol);
      slot.beamMat.color.setHex(teamCol);
      slot.ringMat.opacity = 0.9 * fade;
      slot.beamMat.opacity = 0.35 * fade;
      const pulse = 1 + Math.sin(this.time * 5 + i) * 0.12;
      slot.g.scale.setScalar(pulse);
    }
  }

  /** Thrown frag bombs: dark sphere with fuse blink (position is host-authoritative). */
  private syncBrBombs(list: NetBrBomb[] | null): void {
    const n = list?.length ?? 0;
    if (!this.brBombPool.length && n) {
      const geo = new THREE.SphereGeometry(0.32, 10, 8);
      for (let i = 0; i < 8; i++) {
        const mat = new THREE.MeshStandardMaterial({ color: 0x2a2f36, metalness: 0.6, roughness: 0.5, emissive: 0xff4030, emissiveIntensity: 0 });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.visible = false;
        this.scene.add(mesh);
        this.brBombPool.push({ mesh, mat });
      }
    }
    for (let i = 0; i < this.brBombPool.length; i++) {
      const b = this.brBombPool[i];
      const s = list && i < n ? list[i] : null;
      if (!s) {
        b.mesh.visible = false;
        continue;
      }
      b.mesh.visible = true;
      b.mesh.position.set(s.x, s.y, s.z);
      const blink = s.left < 0.8 ? (Math.sin(this.time * 30) > 0 ? 1.6 : 0.2) : 0.7;
      b.mat.emissiveIntensity = blink;
    }
  }

  /** BR HUD payload for guests: bag (decoded from brIt), zone ring, ally dots, pings. */
  private buildRemoteBrHud(s: NetSnapshot | null): BrHudExtra {
    const me = this.localSelf;
    const items: ({ k: string; n: number } | null)[] = [null, null];
    if (me?.brIt) {
      const parts = me.brIt.split(',');
      for (let i = 0; i < Math.min(2, parts.length); i++) {
        const [ki, cnt] = parts[i].split(':');
        const kind = BR_ITEM_KINDS[Number(ki)];
        if (kind) items[i] = { k: kind, n: Number(cnt) || 1 };
      }
    }
    const dots: { x: number; z: number; team: number; self: boolean; ally: boolean; alive: boolean }[] = [];
    for (const pv of this.playerViews.values()) {
      if (pv.key === this.myKey) continue;
      const ally = this.modeId === 'battleroyale' && this.brTeams ? pv.team === this.myTeam : false;
      dots.push({ x: pv.pos.x, z: pv.pos.z, team: pv.team, self: false, ally, alive: pv.alive });
    }
    const ms = s?.ms;
    const zs = this.modeId === 'battleroyale' && ms && ms.length >= 4 && ms[0] === 1 ? { cx: ms[1], cz: ms[2], r: ms[3] } : null;
    const pings = (s?.brp ?? []).map((p) => ({ x: p.x, z: p.z }));
    const bb = this.built.result.bounds;
    const bcx = (bb.minX + bb.maxX) / 2;
    const bcz = (bb.minZ + bb.maxZ) / 2;
    const wr = Math.max(Math.abs(bb.maxX - bcx), Math.abs(bb.minX - bcx), Math.abs(bb.maxZ - bcz), Math.abs(bb.minZ - bcz));
    // loot prompt: nearest ground loot within reach of my interpolated position
    let prompt: string | null = null;
    if (me && s?.loot?.length) {
      let bd = 2.6 * 2.6;
      let best: NetLootState | null = null;
      for (const l of s.loot) {
        const dx = l.x - me.x;
        const dz = l.z - me.z;
        const d = dx * dx + dz * dz;
        if (d < bd) {
          bd = d;
          best = l;
        }
      }
      if (best) {
        if (best.k === 0) {
          prompt = `${best.w ?? 'WEAPON'} · ${['COMMON', 'RARE', 'EPIC', 'LEGENDARY'][Math.max(0, Math.min(3, best.r))]}`;
        } else {
          prompt = `${BR_ITEM_KINDS[Math.max(0, Math.min(2, best.it ?? 0))] ?? 'ITEM'}`;
        }
      }
    }
    return {
      invOpen: this.brInvOpen,
      items,
      shield: Math.round(me?.brSh ?? 0),
      res: Math.floor(me?.brRes ?? 0),
      prompt,
      map: zs
        ? { cx: zs.cx, cz: zs.cz, r: zs.r, wr, sx: me?.x ?? 0, sz: me?.z ?? 0, dots, pings }
        : { cx: bcx, cz: bcz, r: wr, wr, sx: me?.x ?? 0, sz: me?.z ?? 0, dots, pings },
    };
  }

  // ---- HUD inventory hooks (buttons on the tactical panel call these)
  brUseItem(slot: number): void {
    if (this.modeId !== 'battleroyale' || slot < 0 || slot > 1) return;
    this.pendingUse = slot + 1;
    this.audioClick();
  }

  brDropItem(slot: number): void {
    if (this.modeId !== 'battleroyale' || slot < 0 || slot > 1) return;
    this.pendingDrop = slot + 1;
    this.audioClick();
  }

  brToggleInv(): void {
    if (this.modeId !== 'battleroyale') return;
    this.brInvOpen = !this.brInvOpen;
    this.audioClick();
  }

  private audioClick(): void {
    this.deps.audio.uiClick();
  }

  /** Lazily create the TITAN slam telegraph ring (guests mirror the host warning). */
  private ensureTitanWarn(): void {
    if (this.titanWarn) return;
    this.titanWarnMat = new THREE.MeshBasicMaterial({
      color: 0xff5f5f,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.titanWarn = new THREE.Mesh(new THREE.RingGeometry(6.1, 6.9, 48), this.titanWarnMat);
    this.titanWarn.rotation.x = -Math.PI / 2;
    this.titanWarn.position.y = 0.4;
    this.scene.add(this.titanWarn);
  }

  dispose(): void {
    this.revivalRails?.dispose();
    this.revivalEnergy?.dispose();
    this.revivalRails = null;
    this.revivalEnergy = null;
    this.viewmodel.dispose();
    for (const pv of this.playerViews.values()) {
      this.scene.remove(pv.model.root);
      pv.model.dispose();
    }
    this.playerViews.clear();
    this.playerById.clear();
    for (const ov of this.objectViews.values()) {
      this.scene.remove(ov.mesh);
      ov.bodyMesh.geometry.dispose();
      ov.mat.dispose();
      ov.edgeMat.dispose();
    }
    this.objectViews.clear();
    for (const pv of this.projViews.values()) {
      this.scene.remove(pv.mesh);
      pv.mat.dispose();
    }
    this.projViews.clear();
    for (const v of this.gadgetViews.values()) {
      this.scene.remove(v.obj);
      for (const m of v.mats) m.dispose();
    }
    this.gadgetViews.clear();
    for (const av of this.abilityViews) {
      this.scene.remove(av.mesh);
      av.mat.dispose();
    }
    this.abilityViews = [];
    if (this.orbGroup) {
      this.orbGroup.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
          o.geometry.dispose();
          const mm = o.material as THREE.Material | THREE.Material[];
          if (Array.isArray(mm)) mm.forEach((x) => x.dispose());
          else mm.dispose();
        }
      });
      this.orbGroup.removeFromParent();
      this.orbGroup = null;
    }
    for (const m of this.morphMeshes) m.removeFromParent();
    if (this.morphMeshes.length) this.morphMeshes[0].geometry.dispose();
    this.morphMeshes = [];
    this.morphMat?.dispose();
    for (const dz of this.domZones) {
      dz.g.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          const mm = o.material as THREE.Material | THREE.Material[];
          if (Array.isArray(mm)) mm.forEach((x) => x.dispose());
          else mm.dispose();
        }
      });
      dz.g.removeFromParent();
    }
    this.domZones = [];
    for (const fn of this.fluxNodes) {
      fn.g.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          const mm = o.material as THREE.Material | THREE.Material[];
          if (Array.isArray(mm)) mm.forEach((x) => x.dispose());
          else mm.dispose();
        }
      });
      fn.g.removeFromParent();
    }
    this.fluxNodes = [];
    for (const fl of this.fluxLinks) {
      fl.line.geometry.dispose();
      fl.mat.dispose();
      fl.line.removeFromParent();
    }
    this.fluxLinks = [];
    this.fluxLinksBuilt = false;
    this.gadSphere.dispose();
    this.gadCyl.dispose();
    this.gadTorus.dispose();
    this.gadBox.dispose();
    this.gadRing.dispose();
    if (this.titanWarn) {
      this.titanWarn.geometry.dispose();
      this.titanWarnMat?.dispose();
      this.titanWarn.removeFromParent();
      this.titanWarn = null;
      this.titanWarnMat = null;
    }
    for (const m of this.brZoneMeshes) {
      if (m instanceof THREE.Mesh) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
      m.removeFromParent();
    }
    this.brZoneMeshes = [];
    this.brZoneBaseR = 0;
    for (const m of this.brStructMeshes) m.removeFromParent();
    this.brStructMeshes = [];
    for (const g of Object.values(this.brStructGeo)) g.dispose();
    this.brStructGeo = {};
    this.brStructMat?.dispose();
    this.brStructMat = null;
    this.brOpened.clear();
    this.brMsSeen = false;
    if (this.brLootW) {
      this.brLootW.removeFromParent();
      this.brLootW.geometry.dispose();
      (this.brLootW.material as THREE.Material).dispose();
      this.brLootW = null;
    }
    if (this.brLootI) {
      this.brLootI.removeFromParent();
      this.brLootI.geometry.dispose();
      (this.brLootI.material as THREE.Material).dispose();
      this.brLootI = null;
    }
    for (const p of this.brPingPool) {
      p.g.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
        }
      });
      p.g.removeFromParent();
    }
    this.brPingPool = [];
    if (this.brBombPool.length) {
      const geo = this.brBombPool[0].mesh.geometry;
      geo.dispose();
      for (const b of this.brBombPool) {
        (b.mesh.material as THREE.Material).dispose();
        b.mesh.removeFromParent();
      }
      this.brBombPool = [];
    }
    this.projGeo.dispose();
    this.discGeo.dispose();
    this.abGeo.dispose();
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

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { BrItemKind, MapId, MapBuildResult, ModeId, SpawnPoint, Team, WeaponId } from '../../shared/types';
import { BR_ITEM_KINDS } from '../../shared/types';
import { WEAPONS } from '../../shared/gameData';
import type { Player } from '../player/Player';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { Effects } from '../rendering/Effects';
import type { AudioManager } from '../audio/AudioManager';
import type { MagnetSystem } from '../magnet/MagnetSystem';
import type { InputManager } from '../input/InputManager';
import type { MagneticObject } from '../magnet/MagneticObject';
import { StoryMode } from '../story/StoryMode';
import { BossRushMode, SurvivalMode, TrialMode } from '../story/ChallengeModes';
import { BaseHubMode } from '../story/BaseHubMode';
import { CityHubMode } from '../city/CityHubMode';

export interface ModeHost {
  scene: THREE.Scene;
  physics: PhysicsWorld;
  effects: Effects;
  audio: AudioManager;
  magnets: MagnetSystem;
  players: Player[];
  local: Player;
  mapId: MapId;
  mapResult: MapBuildResult;
  score: [number, number];
  elapsed: number;
  timeLeft: number;
  scoreLimit: number;
  overtime: boolean;
  announce(text: string, cssColor?: string): void;
  addScore(team: 0 | 1, amount: number): void;
  attribute(team: 0 | 1, label: string, points: number): void;
  spawnCore(pos?: [number, number, number]): void;
  resetCore(): void;
  clearCore(): void;
  /** End the match immediately with `team` as winner regardless of score (ORB CHASE capture). */
  finishWithWinner?(team: Team): void;
  /** Environment damage inflicted by mode objectives (TITAN slam / contact). Neutral source. */
  damagePlayer?(target: Player, amount: number, label: string, point: THREE.Vector3): void;
  /** ZERO CURRENT dialogue line (speaker + text). Routed to the campaign dialogue bar. */
  say?(who: string, text: string): void;
  /** ZERO CURRENT stage descriptor (set when mode === 'story'). */
  storyStage?: string;
  /** NEW GAME+ flag for campaign stages (denser spawns, reinforced bosses). */
  storyNg?: boolean;
  /** SURVIVAL ARENA: spawn `count` hostile bots mid-match (team 1, no respawn). `wave` rotates archetypes. */
  spawnAdds?(count: number, wave?: number): void;
  /** ZERO CURRENT linear course runtime (gates, swing anchors, slab zones). */
  storyCourse?: import('../story/StageCourse').StageCourse | null;
  /** UI language ('ja' | 'en') for localized mode text. */
  lang?: string;
  /** BATTLE ROYALE two-team variant (team-biased drop zones). */
  brTeams?: boolean;
  /** BATTLE ROYALE: grant a weapon id into a slot (chest loot). Implemented by Match. */
  grantWeapon?(p: Player, weaponId: import('../../shared/types').WeaponId, slot: 0 | 1): void;
  /** Raw per-frame key edges for mode-specific hotkeys (e.g. CITYCORE emotes). */
  input?: InputManager;
  /** BATTLE ROYALE: broadcast a world-space explosion event to guests. */
  boom?(x: number, y: number, z: number, color: number, r: number): void;
  /** CITYCORE: a district terminal was activated — routed to Game. */
  cityAction?(id: string): void;
}

/** Host-side bot context for CORE CONVOY (next objective + pushable core). */
export interface ConvoyBotState {
  attack: 0 | 1;
  gx: number;
  gz: number;
  obj: MagneticObject | null;
}

/** Host-side bot context for FLUX FRONT (field node summaries + magnetizable cores). */
export interface FluxBotState {
  x: number;
  z: number;
  r: number;
  owner: number;
  prog: [number, number];
  disrupted: boolean;
  disabledT: number;
  coreX: number;
  coreZ: number;
  coreObj: MagneticObject | null;
}

/** Host-side bot context for TITAN SCRAMBLE (titan pos, relics, extraction points). */
export interface TitanBotState {
  x: number;
  y: number;
  z: number;
  relics: { obj: MagneticObject; owner: 0 | 1 }[];
  /** Extraction goal [x,z] per team (index = team). */
  ex: [number, number][];
}

export interface ModeRuntime {
  readonly id: ModeId;
  objective: string;
  hudNote: string;
  update(dt: number, time: number): void;
  onKill?(killer: Player | null, victim: Player, time: number): void;
  onRespawn?(p: Player, time: number): void;
  onCoreMoved?(time: number): void;
  /** Extra network state (golden orb for ORB CHASE). */
  getOrbState?(): import('../../shared/net').NetOrbState | null;
  /** Dominion zone summaries for bot objective selection. */
  getDomState?(): { x: number; z: number; r: number; owner: number }[] | null;
  /** Mode-driven objective object bots can magnetize (convoy core, titan). */
  getModeObject?(): MagneticObject | null;
  getConvoyState?(): ConvoyBotState | null;
  getTitanState?(): TitanBotState | null;
  /** FLUX FRONT: field node summaries for bot objective selection. */
  getFluxState?(): FluxBotState[] | null;
  /** Flat mode-specific visual state synced to guests (NetSnapshot.ms). */
  getNetState?(): number[] | null;
  /** ZERO CURRENT: respawn override (checkpoint) for the local player. */
  respawnSpawn?(): SpawnPoint | null;
  /** ZERO CURRENT: end-of-stage payload for MatchResult.story. */
  getStoryResult?(): import('../../shared/types').StoryResultPayload | null;
  /** ZERO CURRENT: player entered course slab `index`; `enemyCount` hostiles activated there. */
  onSlabEnter?(index: number, enemyCount: number): void;
  /** Challenge modes: numeric result for MatchResult.challenge (waves cleared / bosses downed). */
  getChallengeResult?(): number;
  /** BATTLE ROYALE: true while the player is still on the descent rail (input ignored). */
  blocksControl?(p: Player): boolean;
  /** BATTLE ROYALE: context interact — open a loot chest or place a build piece. Returns true when consumed. */
  tryInteract?(p: Player): boolean;
  /** BATTLE ROYALE: cycle the local player's build piece (wall/floor/block). */
  cycleBuild?(p: Player): void;
  /** BATTLE ROYALE: a human joined mid-match — give them a drop-in descent. */
  onLateJoin?(p: Player): void;
  /** BATTLE ROYALE: assign final placements before the result is built. */
  finalizePlaces?(): void;
  /** BATTLE ROYALE: a shot was fired — approximate ray may crack supply chests. */
  onShotRay?(p: Player, weapon: import('../../shared/types').WeaponId): void;
  /** BATTLE ROYALE: a live projectile is at `pos` — proximity may crack chests. */
  onProjectileNear?(pos: THREE.Vector3, owner: Player): void;
  /** BATTLE ROYALE: drop a tactical ping at the player's aim point. */
  placePing?(p: Player): void;
  /** BATTLE ROYALE: use item bag slot (0|1). */
  useItem?(p: Player, slot: number): void;
  /** BATTLE ROYALE: drop item bag slot onto the ground as loot. */
  dropItem?(p: Player, slot: number): void;
  /** BATTLE ROYALE: ground loot state for snapshots. */
  getLootState?(): import('../../shared/net').NetLootState[] | null;
  /** BATTLE ROYALE: active tactical pings for snapshots. */
  getPingState?(): import('../../shared/net').NetBrPing[] | null;
  /** BATTLE ROYALE: live thrown bombs for snapshots. */
  getBombState?(): import('../../shared/net').NetBrBomb[] | null;
  /** BATTLE ROYALE: current safe-zone circle in world units (tactical map). */
  getZoneState?(): { cx: number; cz: number; r: number } | null;
  /** BATTLE ROYALE: HUD label for the loot item the player can pick up right now. */
  getLootPrompt?(p: Player): string | null;
  /** BATTLE ROYALE: chest/loot waypoints for bot navigation. */
  getBotPoints?(): { x: number; z: number }[] | null;
  dispose(): void;
}

const _v = new THREE.Vector3();

const inBox = (p: THREE.Vector3, center: [number, number, number], half: [number, number, number]): boolean =>
  Math.abs(p.x - center[0]) <= half[0] && Math.abs(p.y - center[1]) <= half[1] && Math.abs(p.z - center[2]) <= half[2];

const TEAM_COLORS = [0x2fe6ff, 0xffa42e] as const;
const teamColor = (team: number): number => (team === 0 ? TEAM_COLORS[0] : TEAM_COLORS[1]);
const teamName = (team: number): string => (team === 0 ? 'CYAN' : 'AMBER');

/** Keep a physics-driven objective inside the arena: soft wall reflection + speed cap. */
const containObjective = (host: ModeHost, obj: MagneticObject, radius: number, maxSpeed: number): void => {
  const b = host.mapResult.bounds;
  const p = obj.position;
  const lv = obj.body.linvel();
  let vx = lv.x;
  let vy = lv.y;
  let vz = lv.z;
  let px = p.x;
  let pz = p.z;
  let bounced = false;
  if (px < b.minX + radius) {
    px = b.minX + radius;
    if (vx < 0) {
      vx = -vx * 0.82 + 0.9;
      bounced = true;
    }
  } else if (px > b.maxX - radius) {
    px = b.maxX - radius;
    if (vx > 0) {
      vx = -vx * 0.82 - 0.9;
      bounced = true;
    }
  }
  if (pz < b.minZ + radius) {
    pz = b.minZ + radius;
    if (vz < 0) {
      vz = -vz * 0.82 + 0.9;
      bounced = true;
    }
  } else if (pz > b.maxZ - radius) {
    pz = b.maxZ - radius;
    if (vz > 0) {
      vz = -vz * 0.82 - 0.9;
      bounced = true;
    }
  }
  const hs = Math.hypot(vx, vz);
  if (hs > maxSpeed) {
    const k = maxSpeed / hs;
    vx *= k;
    vz *= k;
  }
  if (bounced || px !== p.x || pz !== p.z) {
    obj.body.setLinvel({ x: vx, y: vy, z: vz }, true);
    if (px !== p.x || pz !== p.z) obj.body.setTranslation({ x: px, y: p.y, z: pz }, true);
    if (bounced && hs > 4) {
      host.effects.ring(new THREE.Vector3(px, 0.5, pz), 0xffc94d, 3, 0.3);
    }
  } else {
    obj.body.setLinvel({ x: vx, y: vy, z: vz }, true);
  }
};

// ---------------------------------------------------------------------------
// RELAY (FLUX RELAY / DUAL BREAK / MEGA OVERLOAD)
// ---------------------------------------------------------------------------

class RelayMode implements ModeRuntime {
  readonly id: ModeId = 'relay';
  objective = 'Escort the FLUX CORE into the enemy zone with your magnet.';
  hudNote = '';
  private host: ModeHost;
  private resetTimer = 0;
  private lastGoalCheck = 0;

  constructor(host: ModeHost) {
    this.host = host;
    const spawn = host.mapResult.coreSpawn ?? [0, 1.2, 0];
    host.spawnCore(spawn);
  }

  onCoreMoved(): void {
    // called by Match whenever the core changes hands; reserved for future callouts
  }

  update(dt: number, time: number): void {
    const host = this.host;
    if (this.resetTimer > 0) {
      this.resetTimer -= dt;
      return;
    }
    const core = host.magnets.core;
    if (!core) {
      host.spawnCore(host.mapResult.coreSpawn ?? [0, 1.2, 0]);
      return;
    }
    if (core.position.y < host.mapResult.killY + 1) {
      host.announce('CORE LOST — RESETTING', '#9bf6ff');
      host.effects.ring(core.position.clone(), 0xffc94d, 4, 0.5);
      host.resetCore();
      this.resetTimer = 0.6;
      return;
    }
    // The relay core auto-bounces off the arena walls / ceiling with a lively rebound.
    this.bounceCore(core);
    if (time - this.lastGoalCheck < 0.06) return;
    this.lastGoalCheck = time;
    for (const goal of host.mapResult.goals) {
      if (inBox(core.position, goal.center, goal.half)) {
        const scoringTeam: Team = goal.team === 0 ? 1 : 0;
        const scorer = core.lastMovedBy != null ? host.players.find((p) => p.id === core.lastMovedBy) ?? null : null;
        host.addScore(scoringTeam, 1);
        host.attribute(scoringTeam, 'CORE DELIVERED', 1);
        const pos = core.position.clone();
        host.effects.ring(pos, scoringTeam === 0 ? 0x2fe6ff : 0xffa42e, 9, 0.9);
        host.effects.ring(new THREE.Vector3(goal.center[0], 0.4, goal.center[2]), scoringTeam === 0 ? 0x2fe6ff : 0xffa42e, 12, 1.1);
        host.effects.burst(pos, 0xffe9a8, { count: 80, speed: 15, size: 0.22, life: 1.1, gravity: -5 });
        host.effects.flash(pos, scoringTeam === 0 ? 0x2fe6ff : 0xffa42e, 90, 0.5);
        host.audio.score();
        host.audio.explosion();
        host.announce(scoringTeam === 0 ? 'CYAN SCORES!' : 'AMBER SCORES!', scoringTeam === 0 ? '#2fe6ff' : '#ffa42e');
        host.resetCore();
        this.resetTimer = 1.4;
        void scorer;
        break;
      }
    }
  }

  /** Explicit wall/ceiling reflection (Rapier handles floors; walls need a lively kick). */
  private bounceCore(core: NonNullable<ModeHost['magnets']['core']>): void {
    const host = this.host;
    const b = host.mapResult.bounds;
    const r = core.spec.half[0] + 0.05;
    let { x, y, z } = core.position;
    const lv = core.body.linvel();
    let vx = lv.x;
    let vy = lv.y;
    let vz = lv.z;
    let bounced = false;
    let px = x;
    let pz = z;
    if (x < b.minX + r) {
      px = b.minX + r;
      if (vx < 0) {
        vx = -vx * 0.9 + 1.2;
        bounced = true;
      }
    } else if (x > b.maxX - r) {
      px = b.maxX - r;
      if (vx > 0) {
        vx = -vx * 0.9 - 1.2;
        bounced = true;
      }
    }
    if (z < b.minZ + r) {
      pz = b.minZ + r;
      if (vz < 0) {
        vz = -vz * 0.9 + 1.2;
        bounced = true;
      }
    } else if (z > b.maxZ - r) {
      pz = b.maxZ - r;
      if (vz > 0) {
        vz = -vz * 0.9 - 1.2;
        bounced = true;
      }
    }
    // keep it below a soft ceiling so it stays in the play space
    const ceiling = 26 * (host.mapResult.scale ?? 1);
    if (y > ceiling && vy > 0) {
      vy = -Math.abs(vy) * 0.8;
      bounced = true;
    }
    if (bounced) {
      core.body.setLinvel({ x: vx, y: vy, z: vz }, true);
      if (Math.abs(vx) + Math.abs(vz) > 6) {
        const dir = core.position.clone().setY(0.4);
        host.effects.ring(dir, 0xffc94d, 3.2, 0.35);
        host.effects.burst(dir, 0xffe9a8, { count: 14, speed: 7, size: 0.16, life: 0.4, gravity: -6 });
      }
      if (px !== x || pz !== z) {
        core.body.setTranslation({ x: px, y, z: pz }, true);
      }
    }
  }

  dispose(): void {
    /* nothing allocated */
  }
}

// ---------------------------------------------------------------------------
// CIRCUIT CONTROL
// ---------------------------------------------------------------------------

interface Terminal {
  pos: THREE.Vector3;
  radius: number;
  ringY: number;
  ring: THREE.Mesh;
  disc: THREE.Mesh;
  beam: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  beamMat: THREE.MeshBasicMaterial;
  discMat: THREE.MeshBasicMaterial;
  owner: 0 | 1 | null;
  progress: [number, number];
  value: number;
}

const NEUTRAL = 0x8fa6b8;

class CircuitMode implements ModeRuntime {
  readonly id: ModeId = 'circuit';
  objective = 'Stand in terminals to capture them. Hold them to earn points.';
  hudNote = '';
  private host: ModeHost;
  private terminals: Terminal[] = [];
  private announcer = 0;
  private conductors: number[] = [];
  private captureT = 0;

  constructor(host: ModeHost) {
    this.host = host;
    const sc = host.mapResult.scale ?? 1;
    // three conductive plates used to boost owned terminals when moved nearby
    const specs = [
      { x: -7.5, y: 0.2, z: -8.5 },
      { x: 7.5, y: 0.2, z: 8.5 },
      { x: 0, y: 0.2, z: -13.5 },
    ];
    for (const s of specs) {
      const obj = host.magnets.addObject({
        type: 'plate',
        weight: 'medium',
        position: [s.x * sc, s.y * sc, s.z * sc],
        half: [0.95 * sc, 0.14 * sc, 0.95 * sc],
        color: 0x4dffa8,
        label: 'CONDUCTOR PLATE',
        response: 1.15,
      });
      this.conductors.push(obj.id);
    }
    const defs: { x: number; z: number; ringY: number; radius: number; value: number; name: string }[] = [
      { x: 0, z: 0, ringY: 0.5, radius: 4.6, value: 1.5, name: 'CORE TERMINAL' },
      { x: -15, z: 0, ringY: 0.1, radius: 4.4, value: 1.0, name: 'WEST TERMINAL' },
      { x: 15, z: 0, ringY: 0.1, radius: 4.4, value: 1.0, name: 'EAST TERMINAL' },
    ];
    for (const d of defs) {
      const ringMat = new THREE.MeshBasicMaterial({
        color: NEUTRAL,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const discMat = new THREE.MeshBasicMaterial({
        color: NEUTRAL,
        transparent: true,
        opacity: 0.1,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const beamMat = new THREE.MeshBasicMaterial({
        color: NEUTRAL,
        transparent: true,
        opacity: 0.24,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const pg = new THREE.Group();
      // Authoring coordinates are scaled uniformly so terminals match the enlarged arena.
      pg.position.set(0, 0, 0);
      pg.scale.setScalar(sc);
      const ring = new THREE.Mesh(new THREE.RingGeometry(d.radius - 0.32, d.radius, 64), ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = d.ringY;
      pg.add(ring);
      pg.position.set(d.x, 0, d.z);
      const ring2 = new THREE.Mesh(new THREE.RingGeometry(d.radius * 0.45, d.radius * 0.45 + 0.14, 48), ringMat);
      ring2.rotation.x = -Math.PI / 2;
      ring2.position.y = d.ringY + 0.01;
      pg.add(ring2);
      const disc = new THREE.Mesh(new THREE.CircleGeometry(d.radius - 0.34, 48), discMat);
      disc.rotation.x = -Math.PI / 2;
      disc.position.y = d.ringY - 0.02;
      pg.add(disc);
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.7, 4.6, 14, 1, true), beamMat);
      beam.position.y = 2.4;
      pg.add(beam);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.22, 14), new THREE.MeshStandardMaterial({ color: 0x34495e, metalness: 0.85, roughness: 0.3 }));
      cap.position.y = 0.11;
      pg.add(cap);
      pg.position.set(0, 0, 0);
      pg.scale.setScalar(sc);
      host.scene.add(pg);
      this.terminals.push({
        pos: new THREE.Vector3(d.x * sc, 0, d.z * sc),
        radius: d.radius * sc,
        ringY: d.ringY * sc,
        ring,
        disc,
        beam,
        ringMat,
        beamMat,
        discMat,
        owner: null,
        progress: [0, 0],
        value: d.value,
      });
    }
    this.host.timeLeft = Math.max(this.host.timeLeft, 0);
  }

  private teamColor(team: 0 | 1): number {
    return team === 0 ? 0x2fe6ff : 0xffa42e;
  }

  update(dt: number, time: number): void {
    const host = this.host;
    const sc = host.mapResult.scale ?? 1;
    const localTeam = host.local.team;
    this.captureT += dt;
    const doCapture = this.captureT >= 0.05;
    if (doCapture) this.captureT = 0;

    for (const t of this.terminals) {
      // visuals: pulse ring & rotate
      t.ring.rotation.z = time * 0.35 * (t.pos.x === 0 ? 1 : t.pos.x > 0 ? -1 : 1);
      const baseCol = t.owner == null ? NEUTRAL : this.teamColor(t.owner);
      t.ringMat.color.setHex(baseCol);
      t.beamMat.color.setHex(baseCol);
      t.discMat.color.setHex(baseCol);
      t.ringMat.opacity = t.owner != null ? 0.75 + Math.sin(time * 4) * 0.2 : 0.55 + Math.sin(time * 2.5) * 0.2;
      t.beamMat.opacity = t.owner != null ? 0.2 + Math.sin(time * 3) * 0.08 : 0.1;

      // count players inside
      let c0 = 0;
      let c1 = 0;
      for (const p of host.players) {
        if (!p.alive) continue;
        const dx = p.position.x - t.pos.x;
        const dz = p.position.z - t.pos.z;
        if (dx * dx + dz * dz <= t.radius * t.radius && Math.abs(p.position.y) < 3.2 * sc) {
          if (p.team === 0) c0++;
          else c1++;
        }
      }

      if (doCapture) {
        if (c0 > 0 && c1 === 0 && t.owner !== 0) {
          t.progress[0] = Math.min(1, t.progress[0] + 0.05 * (1 / 3.6) * (1 + 0.35 * Math.min(2, c0 - 1)));
          t.progress[1] = Math.max(0, t.progress[1] - 0.05 * 0.5);
        } else if (c1 > 0 && c0 === 0 && t.owner !== 1) {
          t.progress[1] = Math.min(1, t.progress[1] + 0.05 * (1 / 3.6) * (1 + 0.35 * Math.min(2, c1 - 1)));
          t.progress[0] = Math.max(0, t.progress[0] - 0.05 * 0.5);
        } else if (c0 === 0 && c1 === 0) {
          t.progress[0] = Math.max(0, t.progress[0] - 0.05 * 0.35);
          t.progress[1] = Math.max(0, t.progress[1] - 0.05 * 0.35);
        } else if (c0 > 0 && c1 > 0) {
          // contested — decay progress slowly
          t.progress[0] = Math.max(0, t.progress[0] - 0.05 * 0.1);
          t.progress[1] = Math.max(0, t.progress[1] - 0.05 * 0.1);
        }
        for (const team of [0, 1] as const) {
          if (t.progress[team] >= 1 && t.owner !== team) {
            t.owner = team;
            t.progress[team] = 1;
            t.progress[1 - team] = 0;
            const col = this.teamColor(team);
            host.effects.ring(t.pos.clone().setY(0.4 * sc), col, t.radius * 1.7, 0.7);
            host.effects.burst(t.pos.clone().setY(1.4 * sc), col, { count: 34, speed: 8, size: 0.18, life: 0.7, gravity: -2 });
            host.effects.flash(t.pos.clone().setY(1.6 * sc), col, 45, 0.35);
            host.audio.score();
            if (team !== localTeam || time - this.announcer > 1.2) {
              host.announce(team === 0 ? 'CYAN CAPTURED A TERMINAL' : 'AMBER CAPTURED A TERMINAL', team === 0 ? '#2fe6ff' : '#ffa42e');
              this.announcer = time;
            }
          }
        }
        // progress feedback for neutral terminals being captured
        if (t.owner != null && t.progress[1 - t.owner] >= 1) {
          t.owner = (1 - t.owner) as 0 | 1;
        }
      }

      // scoring + conductor bonus
      if (t.owner != null) {
        let bonus = 0;
        for (const id of this.conductors) {
          const obj = host.magnets.objects.find((o) => o.id === id);
          if (!obj || obj.broken) continue;
          const dx = obj.position.x - t.pos.x;
          const dz = obj.position.z - t.pos.z;
          const reach = t.radius + 0.6 * sc;
          if (dx * dx + dz * dz <= reach * reach && Math.abs(obj.position.y) < 2.5 * sc) bonus += 0.5;
        }
        if (bonus > 0 && Math.random() < dt * 8) {
          host.effects.beam(t.pos.clone().setY(1.2 * sc), new THREE.Vector3(t.pos.x + (Math.random() - 0.5) * 3 * sc, 2.4 * sc, t.pos.z + (Math.random() - 0.5) * 3 * sc), this.teamColor(t.owner), 0.03, 0.1);
        }
        host.addScore(t.owner, (t.value + bonus) * dt);
      }
    }

    // KNOCKOUT: one team holding every terminal seizes the grid — instant win.
    const all0 = this.terminals.every((t) => t.owner === 0);
    const all1 = this.terminals.every((t) => t.owner === 1);
    if (all0 || all1) {
      const w = (all0 ? 0 : 1) as Team;
      const col = this.teamColor(w);
      const ctr = this.terminals[0].pos.clone();
      host.effects.ring(ctr, col, 14, 1.2);
      host.effects.flash(ctr, col, 140, 0.8);
      host.effects.burst(ctr, 0xffe9a8, { count: 120, speed: 18, size: 0.26, life: 1.2, gravity: -4 });
      host.audio.score();
      host.audio.explosion();
      host.announce(all0 ? 'CYAN SEIZES THE GRID — TOTAL CIRCUIT!' : 'AMBER SEIZES THE GRID — TOTAL CIRCUIT!', all0 ? '#2fe6ff' : '#ffa42e');
      host.finishWithWinner?.(w);
      return;
    }

    // HUD note
    const owned = [0, 0];
    for (const t of this.terminals) if (t.owner != null) owned[t.owner]++;
    const prog = this.terminals
      .map((t, i) => {
        const label = i === 0 ? 'CORE' : i === 1 ? 'WEST' : 'EAST';
        if (t.owner === 0) return `${label}:CYAN`;
        if (t.owner === 1) return `${label}:AMBER`;
        const p0 = Math.round(t.progress[0] * 100);
        const p1 = Math.round(t.progress[1] * 100);
        const p = p0 > p1 ? `${p0}%` : p1 > p0 ? `${p1}%` : '';
        return `${label}:--${p ? ' ' + p : ''}`;
      })
      .join('  ');
    this.hudNote = prog;
    if (owned[0] + owned[1] === 0) this.objective = 'Stand in terminals to capture them. Hold them to earn points.';
    else this.objective = 'Hold terminals and move CONDUCTOR plates into them for bonus points.';
  }

  dispose(): void {
    for (const t of this.terminals) {
      t.ringMat.dispose();
      t.beamMat.dispose();
      t.discMat.dispose();
      const pg = t.ring.parent;
      if (pg) {
        pg.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            o.geometry.dispose();
            const mm = o.material as THREE.Material | THREE.Material[];
            if (Array.isArray(mm)) mm.forEach((x) => x.dispose());
            else if (mm !== t.ringMat && mm !== t.beamMat && mm !== t.discMat) mm.dispose();
          }
        });
        pg.removeFromParent();
      }
    }
  }
}

// ---------------------------------------------------------------------------
// FREE FOR ALL
// ---------------------------------------------------------------------------

class FreeMode implements ModeRuntime {
  readonly id: ModeId = 'free';
  objective = 'FREE FOR ALL — reach the elimination limit first.';
  hudNote = '';
  private host: ModeHost;
  constructor(host: ModeHost) {
    this.host = host;
  }
  update(): void {
    const host = this.host;
    const local = host.local;
    let bestOther = 0;
    for (const p of host.players) {
      if (p === local) continue;
      if (p.stats.score > bestOther) bestOther = p.stats.score;
    }
    host.score[0] = local.stats.score;
    host.score[1] = bestOther;
    this.hudNote = `YOU ${local.stats.score}  ·  RIVAL BEST ${bestOther}`;
  }
  dispose(): void {
    /* nothing */
  }
}

// ---------------------------------------------------------------------------
// TRAINING
// ---------------------------------------------------------------------------

class TrainingMode implements ModeRuntime {
  readonly id: ModeId = 'training';
  objective = 'Practice movement, magnet & weapons. Targets respawn quickly.';
  hudNote = '';
  private host: ModeHost;
  constructor(host: ModeHost) {
    this.host = host;
  }
  update(): void {
    /* no timer, no score */
  }
  onKill(_killer: Player | null, victim: Player): void {
    if (victim.respawnTimer > 1.1) victim.respawnTimer = 1.1;
  }
  onRespawn(p: Player): void {
    p.invuln = 0.4;
  }
  dispose(): void {
    /* nothing */
  }
}

// ---------------------------------------------------------------------------
// SANDBOX
// ---------------------------------------------------------------------------

class SandboxMode implements ModeRuntime {
  readonly id: ModeId = 'sandbox';
  objective = 'SANDBOX  ·  [B] light crate  [N] heavy crate  [M] core  [X] undo  [C] reset all';
  hudNote = '';
  private host: ModeHost;
  constructor(host: ModeHost) {
    this.host = host;
    const spawn = host.mapResult.coreSpawn ?? [0, 1.2, 0];
    host.spawnCore(spawn);
  }
  update(): void {
    /* driven by Match sandbox keys */
  }
  dispose(): void {
    /* nothing */
  }
}

// ---------------------------------------------------------------------------
// ORB CHASE — golden orb flees players, arena morphs around it
// ---------------------------------------------------------------------------

export interface ChaseMorphPiece {
  x: number;
  y: number;
  z: number;
  h: number;
  rotY: number;
  hot: number;
}

/** Deterministic arena-morph layout derived purely from the orb position/time (host + guests agree). */
export const computeChaseMorph = (
  time: number,
  orb: { x: number; y: number; z: number },
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
  count = 12,
): ChaseMorphPiece[] => {
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;
  const rx = (bounds.maxX - bounds.minX) / 2;
  const rz = (bounds.maxZ - bounds.minZ) / 2;
  const ox = orb.x - cx;
  const oz = orb.z - cz;
  const pieces: ChaseMorphPiece[] = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const px = Math.cos(a) * rx * 0.82;
    const pz = Math.sin(a) * rz * 0.82;
    // how closely this piece faces the orb's side of the arena
    const dirX = Math.cos(a);
    const dirZ = Math.sin(a);
    const mag = Math.max(1, Math.hypot(ox, oz));
    const facing = Math.max(0, (dirX * ox + dirZ * oz) / mag);
    // the side near the orb bulges inward and rises to steer the chase; opposite side relaxes
    const squeeze = 1 - 0.18 * facing * (0.65 + 0.35 * Math.sin(time * 0.9 + i));
    const pulse = Math.sin(time * 1.6 + i * 0.7) * 0.5 + 0.5;
    const h = 2.2 + facing * 5.4 + pulse * 1.1;
    pieces.push({
      x: cx + px * squeeze,
      y: Math.max(0.4, orb.y * 0.18),
      z: cz + pz * squeeze,
      h,
      rotY: a + Math.sin(time * 0.6 + i) * 0.35,
      hot: facing,
    });
  }
  return pieces;
};

class ChaseMode implements ModeRuntime {
  readonly id: ModeId = 'chase';
  objective = 'Catch the GOLDEN ORB to win instantly — it flees the nearest player! Eliminations also earn points.';
  hudNote = '';
  private host: ModeHost;
  private orbPos = new THREE.Vector3(0, 4.6, 0);
  private orbVel = new THREE.Vector3(0, 0, 0);
  private orbR = 0.95;
  private panic = 0;
  private cooldown = 0;
  private ready = false;
  private group = new THREE.Group();
  private coreMesh: THREE.Mesh;
  private shellMesh: THREE.LineSegments;
  private halo: THREE.Mesh;
  private haloMat: THREE.MeshBasicMaterial;
  private morphMeshes: THREE.Mesh[] = [];
  private morphMat: THREE.MeshStandardMaterial;
  private morphGlowMat: THREE.MeshBasicMaterial;
  private lastMorphT = -1;

  constructor(host: ModeHost) {
    this.host = host;
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0xffd35a,
      emissive: 0xffb020,
      emissiveIntensity: 1.35,
      metalness: 0.55,
      roughness: 0.2,
      toneMapped: false,
    });
    this.coreMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(this.orbR, 2), coreMat);
    this.coreMesh.castShadow = true;
    const shellMat = new THREE.LineBasicMaterial({ color: 0xfff2b8, transparent: true, opacity: 0.85, toneMapped: false });
    this.shellMesh = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(this.orbR * 1.35, 1)), shellMat);
    this.haloMat = new THREE.MeshBasicMaterial({
      color: 0xffd27a,
      transparent: true,
      opacity: 0.28,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.halo = new THREE.Mesh(new THREE.TorusGeometry(this.orbR * 1.75, 0.06, 8, 44), this.haloMat);
    this.halo.rotation.x = Math.PI / 2;
    this.group.add(this.coreMesh, this.shellMesh, this.halo);
    host.scene.add(this.group);

    this.morphMat = new THREE.MeshStandardMaterial({
      color: 0x8f9bff,
      emissive: 0x3a46c8,
      emissiveIntensity: 0.55,
      metalness: 0.7,
      roughness: 0.32,
    });
    this.morphGlowMat = new THREE.MeshBasicMaterial({ color: 0xffd27a, toneMapped: false });
    const count = 12;
    const geo = new THREE.BoxGeometry(1, 1, 1);
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(geo, this.morphMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const cap = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.12, 1.04), this.morphGlowMat);
      cap.position.y = 0.5;
      mesh.add(cap);
      const piece = computeChaseMorph(0, { x: 0, y: 4.6, z: 0 }, host.mapResult.bounds, count)[i];
      mesh.scale.set(1.1, piece.h, 1.1);
      this.morphMeshes.push(mesh);
      host.scene.add(mesh);
    }
  }

  /** Eliminating an opponent also earns a point for your team in ORB CHASE. */
  onKill(killer: Player | null, victim: Player): void {
    if (!killer || killer === victim || killer.team === victim.team) return;
    this.host.addScore(killer.team, 1);
  }

  private spawnOrb(preferFar = true): void {
    const b = this.host.mapResult.bounds;
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    const rx = (b.maxX - b.minX) * 0.32;
    const rz = (b.maxZ - b.minZ) * 0.32;
    let best = new THREE.Vector3(cx, 4.6, cz);
    if (preferFar) {
      let bestScore = -1;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + 0.4;
        const c = new THREE.Vector3(cx + Math.cos(a) * rx, 4.6, cz + Math.sin(a) * rz);
        let minD = 1e9;
        for (const p of this.host.players) {
          if (!p.alive) continue;
          minD = Math.min(minD, Math.hypot(p.position.x - c.x, p.position.z - c.z));
        }
        if (minD > bestScore) {
          bestScore = minD;
          best = c;
        }
      }
    }
    this.orbPos.copy(best);
    this.orbVel.set(0, 0, 0);
    this.panic = 0;
    this.cooldown = 1.1;
  }

  private maxOrbY(): number {
    // Never flies too high: stays a leap / sling away from the deck.
    return 7.4 + (this.host.mapResult.scale > 1.01 ? 0.6 : 0);
  }

  update(dt: number, time: number): void {
    const host = this.host;
    const b = host.mapResult.bounds;
    if (!this.ready) {
      this.ready = true;
      this.spawnOrb(true);
    }
    if (this.cooldown > 0) this.cooldown -= dt;
    const r = this.orbR;
    const inset = r + 1.1;

    // ---- flee steering
    let nearest: Player | null = null;
    let nearestD = 1e9;
    for (const p of host.players) {
      if (!p.alive) continue;
      const d = Math.hypot(p.position.x - this.orbPos.x, p.position.y + 1.1 - this.orbPos.y, p.position.z - this.orbPos.z);
      if (d < nearestD) {
        nearestD = d;
        nearest = p;
      }
    }
    const maxY = this.maxOrbY();
    if (nearestD < 4.2) this.panic = Math.min(1, this.panic + dt * 3.2);
    else this.panic = Math.max(0, this.panic - dt * 0.9);
    const speed = Math.min(15.5, 7.6 + host.elapsed * 0.04 + this.panic * 4.5);
    const desired = _v.set(0, 0, 0);
    if (nearest) {
      const fx = this.orbPos.x - nearest.position.x;
      const fz = this.orbPos.z - nearest.position.z;
      const fl = Math.hypot(fx, fz) || 1;
      const urgency = nearestD < 15 ? 1 : 0.55;
      desired.x += (fx / fl) * urgency;
      desired.z += (fz / fl) * urgency;
      // sidestep so it is not a trivial straight-line chase
      const side = Math.sin(time * 0.8 + this.orbPos.x * 0.2) > 0 ? 1 : -1;
      desired.x += (-fz / fl) * 0.55 * side;
      desired.z += (fx / fl) * 0.55 * side;
      // gain altitude when cornered below
      if (nearestD < 6 && this.orbPos.y < maxY - 1.5) desired.y += 0.6;
    }
    // stay inside the arena: steer back toward the middle well before the walls
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    const hx = (b.maxX - b.minX) / 2 - inset - 1.5;
    const hz = (b.maxZ - b.minZ) / 2 - inset - 1.5;
    const offX = this.orbPos.x - cx;
    const offZ = this.orbPos.z - cz;
    if (Math.abs(offX) > hx) desired.x -= Math.sign(offX) * (Math.abs(offX) - hx) * 0.9;
    if (Math.abs(offZ) > hz) desired.z -= Math.sign(offZ) * (Math.abs(offZ) - hz) * 0.9;
    // gentle orbit wander so it glides even when alone
    desired.x += Math.cos(time * 0.55) * 0.35;
    desired.z += Math.sin(time * 0.47) * 0.35;
    // altitude target: hover in the low-mid band and never climb too high
    const targetY = 4.3 + Math.sin(time * 1.25) * 1.15 + this.panic * 1.2;
    desired.y += (targetY - this.orbPos.y) * 0.55;
    const dl = desired.length() || 1;
    desired.multiplyScalar(speed / dl);
    const steer = 1 - Math.exp(-dt * 3.6);
    this.orbVel.lerp(desired, steer);

    // ---- integrate + clamp to arena and altitude band
    this.orbPos.addScaledVector(this.orbVel, dt);
    if (this.orbPos.x < b.minX + inset) {
      this.orbPos.x = b.minX + inset;
      this.orbVel.x = Math.abs(this.orbVel.x) * 0.8;
    } else if (this.orbPos.x > b.maxX - inset) {
      this.orbPos.x = b.maxX - inset;
      this.orbVel.x = -Math.abs(this.orbVel.x) * 0.8;
    }
    if (this.orbPos.z < b.minZ + inset) {
      this.orbPos.z = b.minZ + inset;
      this.orbVel.z = Math.abs(this.orbVel.z) * 0.8;
    } else if (this.orbPos.z > b.maxZ - inset) {
      this.orbPos.z = b.maxZ - inset;
      this.orbVel.z = -Math.abs(this.orbVel.z) * 0.8;
    }
    const minY = 3.0;
    if (this.orbPos.y < minY) {
      this.orbPos.y = minY;
      this.orbVel.y = Math.abs(this.orbVel.y) * 0.6;
    } else if (this.orbPos.y > maxY) {
      this.orbPos.y = maxY;
      this.orbVel.y = -Math.abs(this.orbVel.y) * 0.4;
    }

    // ---- capture check
    if (this.cooldown <= 0 && nearest && nearestD < r + 1.25) {
      const team = nearest.team;
      const col = team === 0 ? 0x2fe6ff : 0xffa42e;
      host.addScore(team, 1);
      host.attribute(team, 'ORB CAPTURED', 1);
      nearest.stats.objective += 1;
      const pos = this.orbPos.clone();
      host.effects.ring(pos, col, 7.5, 0.7);
      host.effects.ring(pos, 0xffd27a, 4.6, 0.45);
      host.effects.burst(pos, 0xffe9a8, { count: 56, speed: 13, size: 0.2, life: 0.9, gravity: -5 });
      host.effects.flash(pos, 0xffd27a, 80, 0.45);
      host.audio.score();
      host.effects.flash(pos, 0xffd27a, 140, 0.6);
      const teamName = team === 0 ? 'CYAN' : 'AMBER';
      host.announce(`${teamName} CAUGHT THE GOLDEN ORB — ${teamName} WINS!`, team === 0 ? '#2fe6ff' : '#ffa42e');
      if (host.finishWithWinner) {
        host.finishWithWinner(team);
      } else {
        host.addScore(team, host.scoreLimit > 0 ? host.scoreLimit : 99);
      }
      this.spawnOrb(true);
      this.cooldown = 1.4;
    }

    // ---- visuals
    this.group.position.copy(this.orbPos);
    this.coreMesh.rotation.y = time * 1.4;
    this.coreMesh.rotation.x = time * 0.7;
    this.shellMesh.rotation.y = -time * 0.9;
    this.shellMesh.rotation.z = time * 0.5;
    this.halo.rotation.z = time * 1.1;
    const pulse = 1 + Math.sin(time * 5.5) * 0.07 + this.panic * 0.16;
    this.group.scale.setScalar(pulse);
    this.haloMat.opacity = 0.22 + this.panic * 0.3 + Math.sin(time * 6) * 0.05;
    if (host.elapsed > 0 && Math.random() < dt * (8 + this.panic * 22)) {
      host.effects.burst(this.orbPos, 0xffd27a, { count: 1, speed: 1.2, size: 0.1, life: 0.5, gravity: 0.6 });
    }

    // ---- arena morph (deterministic from orb + time)
    if (time - this.lastMorphT > 1 / 45) {
      this.lastMorphT = time;
      const pieces = computeChaseMorph(time, this.orbPos, b, this.morphMeshes.length);
      for (let i = 0; i < pieces.length; i++) {
        const pc = pieces[i];
        const mesh = this.morphMeshes[i];
        mesh.position.set(pc.x, pc.y + pc.h / 2, pc.z);
        mesh.scale.y = pc.h;
        mesh.rotation.y = pc.rotY;
      }
      this.morphMat.emissiveIntensity = 0.45 + Math.sin(time * 2.4) * 0.15 + this.panic * 0.35;
    }

    this.hudNote = `ORB ALT ${this.orbPos.y.toFixed(1)}m  ·  ${nearestD < 14 ? 'FLEEING' : 'DRIFTING'}  ·  SPEED ${speed.toFixed(1)}`;
    this.objective = 'Catch the GOLDEN ORB to win instantly — it flees the nearest player! Eliminations also earn points.';
  }

  getOrbState(): import('../../shared/net').NetOrbState | null {
    if (!this.ready) return null;
    return {
      x: this.orbPos.x,
      y: this.orbPos.y,
      z: this.orbPos.z,
      vx: this.orbVel.x,
      vy: this.orbVel.y,
      vz: this.orbVel.z,
      r: this.orbR,
      panic: Math.round(this.panic * 100) / 100,
    };
  }

  dispose(): void {
    this.group.removeFromParent();
    this.coreMesh.geometry.dispose();
    (this.coreMesh.material as THREE.Material).dispose();
    this.shellMesh.geometry.dispose();
    (this.shellMesh.material as THREE.Material).dispose();
    this.halo.geometry.dispose();
    this.haloMat.dispose();
    for (const m of this.morphMeshes) {
      for (const c of m.children) {
        if (c instanceof THREE.Mesh) c.geometry.dispose();
        m.removeFromParent();
      }
    }
    this.morphMeshes = [];
    this.morphMat.dispose();
    this.morphGlowMat.dispose();
  }
}

// ---------------------------------------------------------------------------
// CORE CONVOY — attack/defense halves, magnet-driven core, checkpoint route
// ---------------------------------------------------------------------------

interface ConvoyGate {
  pos: THREE.Vector3;
  radius: number;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  done: boolean;
}

class ConvoyMode implements ModeRuntime {
  readonly id: ModeId = 'convoy';
  objective = 'Push the CONVOY CORE through the checkpoint route. Attack/defense halves swap at mid-match.';
  hudNote = '';
  private host: ModeHost;
  private core: MagneticObject | null = null;
  private gates: ConvoyGate[] = [];
  private gateGroup = new THREE.Group();
  private gateIndex = 0;
  private attackTeam: 0 | 1 = 0;
  private halfTime = 0;
  private swapFreeze = 0;
  private startPos = new THREE.Vector3();
  private hoverY = 2.6;
  private targetGoal: { center: [number, number, number]; half: [number, number, number] } | null = null;
  private lastCheckpoint = new THREE.Vector3();
  private convoyState: ConvoyBotState = { attack: 0, gx: 0, gz: 0, obj: null };
  private netBuf: number[] = [];

  constructor(host: ModeHost) {
    this.host = host;
    const b = host.mapResult.bounds;
    const sc = host.mapResult.scale ?? 1;
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    this.hoverY = THREE.MathUtils.clamp((host.mapResult.coreSpawn?.[1] ?? 3.2) * 0.8, 2.0, 7) * Math.min(1.3, sc);
    this.startPos.set(cx, this.hoverY, cz);
    this.lastCheckpoint.copy(this.startPos);
    // halves: first half of the scheduled match time
    this.halfTime = Math.max(30, (host.elapsed + host.timeLeft) / 2);
    this.attackTeam = 0;
    this.spawnCoreObject();
    this.buildRoute();
    host.scene.add(this.gateGroup);
    host.announce(`CORE CONVOY — ${teamName(0)} ATTACKS / ${teamName(1)} DEFENDS`, '#ffd27a');
  }

  private spawnCoreObject(): void {
    const host = this.host;
    const core = host.magnets.addObject({
      type: 'core',
      weight: 'heavy',
      position: [this.startPos.x, this.startPos.y, this.startPos.z],
      half: [1.45, 1.45, 1.45],
      mass: 380,
      response: 0.55,
      label: 'CONVOY CORE',
      color: 0xffc94d,
    });
    core.lastMovedBy = null;
    this.core = core;
    host.effects.ring(this.startPos.clone(), 0xffc94d, 6, 0.8);
    host.effects.burst(this.startPos.clone(), 0xffe9a8, { count: 46, speed: 10, size: 0.2, life: 0.8, gravity: -4 });
  }

  /** (Re)build the checkpoint route toward the current attacker's target goal. */
  private buildRoute(): void {
    const host = this.host;
    // attacker pushes the core into the goal defended by the OTHER team
    this.targetGoal = host.mapResult.goals.find((g) => g.team !== this.attackTeam) ?? null;
    const b = host.mapResult.bounds;
    const sc = host.mapResult.scale ?? 1;
    const goalX = this.targetGoal ? this.targetGoal.center[0] : (b.maxX + b.minX) / 2;
    const goalZ = this.targetGoal ? this.targetGoal.center[2] : this.attackTeam === 0 ? b.maxZ - 4 : b.minZ + 4;
    const n = 6;
    // clear old gates
    for (const g of this.gates) {
      g.ring.geometry.dispose();
      g.ringMat.dispose();
      this.gateGroup.remove(g.ring);
    }
    this.gates = [];
    this.gateIndex = 0;
    for (let i = 0; i < n; i++) {
      const t = (i + 1) / (n + 1);
      const weave = Math.sin(i * 2.3) * Math.min((b.maxX - b.minX) / 2, (b.maxZ - b.minZ) / 2) * 0.22;
      const px = THREE.MathUtils.lerp(this.startPos.x, goalX, t) + (i % 2 === 0 ? weave : -weave);
      const pz = THREE.MathUtils.lerp(this.startPos.z, goalZ, t);
      const pos = new THREE.Vector3(
        THREE.MathUtils.clamp(px, b.minX + 3, b.maxX - 3),
        this.hoverY,
        THREE.MathUtils.clamp(pz, b.minZ + 3, b.maxZ - 3),
      );
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xffd27a,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const ring = new THREE.Mesh(new THREE.RingGeometry(2.5 * sc - 0.25, 2.5 * sc, 48), ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.copy(pos).setY(0.35 * sc);
      this.gateGroup.add(ring);
      this.gates.push({ pos, radius: 3.0 * sc, ring, ringMat, done: false });
    }
    this.refreshGateVisuals();
    void host;
  }

  private refreshGateVisuals(): void {
    for (let i = 0; i < this.gates.length; i++) {
      const g = this.gates[i];
      const isNext = i === this.gateIndex && !g.done;
      g.ringMat.opacity = g.done ? 0.18 : isNext ? 0.95 + Math.sin(performance.now() * 0.006) * 0.05 : 0.45;
      g.ringMat.color.setHex(g.done ? 0x4dffa8 : 0xffd27a);
    }
  }

  private teleportCore(pos: THREE.Vector3): void {
    const core = this.core;
    if (!core) return;
    core.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    core.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    core.body.setTranslation({ x: pos.x, y: pos.y, z: pos.z }, true);
    core.lastMovedBy = null;
    this.lastCheckpoint.copy(pos);
  }

  getModeObject(): MagneticObject | null {
    return this.core;
  }

  getConvoyState(): ConvoyBotState | null {
    const st = this.convoyState;
    st.attack = this.attackTeam;
    st.obj = this.core;
    if (this.gateIndex < this.gates.length) {
      st.gx = this.gates[this.gateIndex].pos.x;
      st.gz = this.gates[this.gateIndex].pos.z;
    } else if (this.targetGoal) {
      st.gx = this.targetGoal.center[0];
      st.gz = this.targetGoal.center[2];
    } else {
      st.gx = this.startPos.x;
      st.gz = this.startPos.z;
    }
    return st;
  }

  getOrbState(): import('../../shared/net').NetOrbState | null {
    const c = this.core;
    if (!c) return null;
    return { x: c.position.x, y: c.position.y, z: c.position.z, vx: 0, vy: 0, vz: 0, r: 1.6 };
  }

  getNetState(): number[] | null {
    this.netBuf.length = 0;
    this.netBuf.push(this.attackTeam, this.gateIndex, this.gates.length, this.swapFreeze > 0 ? 1 : 0);
    return this.netBuf;
  }

  private swapSides(): void {
    this.attackTeam = this.attackTeam === 0 ? 1 : 0;
    this.buildRoute();
    this.teleportCore(this.startPos);
    this.swapFreeze = 1.6;
    this.host.announce(`SIDE SWAP — ${teamName(this.attackTeam)} ATTACKS / ${teamName(1 - this.attackTeam)} DEFENDS`, '#ffd27a');
    this.host.effects.ring(this.startPos.clone(), 0xffd27a, 8, 0.8);
    this.host.audio.score();
  }

  update(dt: number, time: number): void {
    const host = this.host;
    const core = this.core;
    if (!core) return;
    void time;

    // ---- half-time side swap
    if (this.swapFreeze > 0) {
      this.swapFreeze -= dt;
    } else {
      const atk: 0 | 1 = host.elapsed < this.halfTime ? 0 : 1;
      if (atk !== this.attackTeam) this.swapSides();
    }

    // ---- hover assist: soft spring to cruise altitude + containment
    if (!core.isAnchored) {
      const lv = core.body.linvel();
      const vy = lv.y + (this.hoverY - core.position.y) * 2.6 * dt;
      core.body.setLinvel({ x: lv.x, y: THREE.MathUtils.clamp(vy, -7, 7), z: lv.z }, true);
      const r = core.spec.half[0] + 0.1;
      containObjective(host, core, r, 8.5);
      // keep it off the floor: nudge up if it somehow ended up low
      if (core.position.y < this.hoverY - 1.6) {
        const lv2 = core.body.linvel();
        core.body.setLinvel({ x: lv2.x, y: Math.max(lv2.y, 3.2), z: lv2.z }, true);
      }
    }

    // ---- fell out of the world → last checkpoint
    if (core.position.y < host.mapResult.killY + 1) {
      host.effects.ring(core.position.clone(), 0xffc94d, 5, 0.5);
      this.teleportCore(this.lastCheckpoint);
      return;
    }

    if (this.swapFreeze > 0) {
      this.hudNote = `DEPLOYING — ${teamName(this.attackTeam)} ATTACKS`;
      return;
    }

    // ---- checkpoint gates
    const next = this.gates[this.gateIndex];
    if (next && !next.done) {
      const dx = core.position.x - next.pos.x;
      const dz = core.position.z - next.pos.z;
      if (dx * dx + dz * dz < next.radius * next.radius && Math.abs(core.position.y - next.pos.y) < 3.4) {
        next.done = true;
        this.gateIndex++;
        this.lastCheckpoint.copy(next.pos).setY(this.hoverY);
        host.addScore(this.attackTeam, 1);
        host.attribute(this.attackTeam, 'CHECKPOINT', 1);
        host.effects.ring(next.pos.clone().setY(0.5), 0xffd27a, 5, 0.6);
        host.effects.burst(next.pos.clone().setY(1.2), 0xffe9a8, { count: 26, speed: 8, size: 0.16, life: 0.6, gravity: -3 });
        host.audio.metalImpact(0.8);
        this.refreshGateVisuals();
      }
    }

    // ---- goal delivery
    if (this.targetGoal) {
      const g = this.targetGoal;
      if (inBox(core.position, g.center, g.half)) {
        host.addScore(this.attackTeam, 5);
        host.attribute(this.attackTeam, 'CORE DELIVERED', 5);
        const pos = core.position.clone();
        host.effects.ring(pos, teamColor(this.attackTeam), 10, 1.0);
        host.effects.ring(new THREE.Vector3(g.center[0], 0.4, g.center[2]), teamColor(this.attackTeam), 13, 1.1);
        host.effects.burst(pos, 0xffe9a8, { count: 90, speed: 16, size: 0.24, life: 1.1, gravity: -5 });
        host.effects.flash(pos, teamColor(this.attackTeam), 110, 0.6);
        host.audio.score();
        host.audio.explosion();
        host.announce(`${teamName(this.attackTeam)} DELIVERED THE CORE!`, this.attackTeam === 0 ? '#2fe6ff' : '#ffa42e');
        // KNOCKOUT: a full convoy delivery wins the match outright.
        host.finishWithWinner?.(this.attackTeam);
        // restart the route from the depot
        this.teleportCore(this.startPos);
        this.buildRoute();
        return;
      }
    }

    // ---- HUD
    const obj = this.gates[this.gateIndex];
    const gx = obj ? obj.pos.x : this.targetGoal ? this.targetGoal.center[0] : this.startPos.x;
    const gz = obj ? obj.pos.z : this.targetGoal ? this.targetGoal.center[2] : this.startPos.z;
    const distGoal = Math.hypot(gx - core.position.x, gz - core.position.z);
    const mm = Math.floor(Math.max(0, host.timeLeft) / 60);
    const ss = Math.floor(Math.max(0, host.timeLeft) % 60);
    this.hudNote = `ATK ${teamName(this.attackTeam)} · CP ${this.gateIndex}/${this.gates.length} · OBJ ${distGoal.toFixed(0)}m · ${mm}:${ss.toString().padStart(2, '0')}`;
    this.objective = 'Push the CONVOY CORE through the checkpoints — attack/defense halves swap at mid-match.';
  }

  dispose(): void {
    for (const g of this.gates) {
      g.ring.geometry.dispose();
      g.ringMat.dispose();
    }
    this.gates = [];
    this.gateGroup.removeFromParent();
    if (this.core) {
      this.host.magnets.removeObject(this.core);
      this.core = null;
    }
  }
}

// ---------------------------------------------------------------------------
// TITAN SCRAMBLE — stalker titan, breakable parts → relics to extract
// ---------------------------------------------------------------------------

type TitanPhase = 'stalk' | 'windup' | 'stagger';

interface TitanPart {
  obj: MagneticObject;
  name: string;
}

interface TitanRelic {
  obj: MagneticObject;
  owner: 0 | 1;
  ttl: number;
}

const TITAN_PART_NAMES = ['ACTUATOR', 'SENSOR', 'GENERATOR', 'PAINTED PLATE'];

class TitanMode implements ModeRuntime {
  readonly id: ModeId = 'titan';
  objective = 'Break TITAN parts, then carry the RELICS to your extraction zone before the enemy does.';
  hudNote = '';
  private host: ModeHost;
  private titan: MagneticObject | null = null;
  private parts: TitanPart[] = [];
  private relics: TitanRelic[] = [];
  private respawnTimer = 1.4;
  private lastHp = 0;
  private dealt: [number, number] = [0, 0];
  private pool: [number, number] = [0, 0];
  private spawnCount = 0;
  private phase: TitanPhase = 'stalk';
  private windupT = 0;
  private windupMax = 1.05;
  private slamCd = 3;
  private staggerT = 0;
  private rebuildT = 9;
  private partTimer = 12;
  private extraction: [number, number][] = [
    [0, 0],
    [0, 0],
  ];
  private titanState: TitanBotState = { x: 0, y: 0, z: 0, relics: [], ex: [[0, 0], [0, 0]] };
  private netBuf: number[] = [];
  private partColors = [0x7df9ff, 0xffd27a, 0xb08cff, 0x8affc1];

  constructor(host: ModeHost) {
    this.host = host;
    // extraction zones = each team's defended goal
    for (const g of host.mapResult.goals) {
      if (g.team === 0 || g.team === 1) this.extraction[g.team] = [g.center[0], g.center[2]];
    }
    const b = host.mapResult.bounds;
    if (this.extraction[0][0] === 0 && this.extraction[0][1] === 0) this.extraction[0] = [b.minX + 4, (b.minZ + b.maxZ) / 2];
    if (this.extraction[1][0] === 0 && this.extraction[1][1] === 0) this.extraction[1] = [b.maxX - 4, (b.minZ + b.maxZ) / 2];
    this.titanState.ex = this.extraction;
  }

  private teamOf(id: number | null): 0 | 1 | null {
    if (id == null) return null;
    const p = this.host.players.find((pl) => pl.id === id);
    return p ? (p.team as 0 | 1) : null;
  }

  private spawnTitan(): void {
    const host = this.host;
    const b = host.mapResult.bounds;
    const sc = host.mapResult.scale ?? 1;
    const base = host.mapResult.coreSpawn ?? [(b.minX + b.maxX) / 2, 4, (b.minZ + b.maxZ) / 2];
    const a = Math.random() * Math.PI * 2;
    const r = 3 + Math.random() * 5;
    const pos: [number, number, number] = [
      THREE.MathUtils.clamp(base[0] + Math.cos(a) * r, b.minX + 7, b.maxX - 7),
      Math.max(base[1] + 1.2, 3.4) * Math.min(1.3, sc),
      THREE.MathUtils.clamp(base[2] + Math.sin(a) * r, b.minZ + 7, b.maxZ - 7),
    ];
    const titan = host.magnets.addObject({
      type: 'core',
      weight: 'heavy',
      position: pos,
      half: [2.3, 2.3, 2.3],
      mass: 900,
      response: 0.35,
      label: 'TITAN',
      color: 0xb08cff,
      breakable: true,
      hp: 900,
    });
    titan.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
    titan.body.setNextKinematicTranslation({ x: pos[0], y: pos[1], z: pos[2] });
    this.titan = titan;
    this.lastHp = titan.hp;
    this.phase = 'stalk';
    this.windupT = 0;
    this.staggerT = 0;
    this.slamCd = 3.5;
    this.rebuildT = 10;
    this.spawnCount++;
    host.effects.ring(titan.position.clone(), 0xb08cff, 8, 1.0);
    host.effects.flash(titan.position.clone(), 0xb08cff, 100, 0.6);
    host.announce(this.spawnCount === 1 ? 'TITAN ONLINE — BREAK ITS PARTS' : 'A NEW TITAN CORES ONLINE', '#b08cff');
  }

  private spawnPart(): void {
    const host = this.host;
    const titan = this.titan;
    if (!titan || this.parts.length >= 3) return;
    const a = Math.random() * Math.PI * 2;
    const r = 3.6 + Math.random() * 2.2;
    const b = host.mapResult.bounds;
    const idx = this.parts.length + this.relics.length;
    const name = TITAN_PART_NAMES[idx % TITAN_PART_NAMES.length];
    const pos: [number, number, number] = [
      THREE.MathUtils.clamp(titan.position.x + Math.cos(a) * r, b.minX + 2, b.maxX - 2),
      Math.max(0.85, titan.position.y - 1.9),
      THREE.MathUtils.clamp(titan.position.z + Math.sin(a) * r, b.minZ + 2, b.maxZ - 2),
    ];
    const obj = host.magnets.addObject({
      type: 'crate',
      weight: 'medium',
      position: pos,
      half: [0.72, 0.72, 0.72],
      mass: 120,
      response: 1.0,
      label: `TITAN ${name}`,
      color: this.partColors[idx % this.partColors.length],
      breakable: true,
      hp: 90,
    });
    this.parts.push({ obj, name });
    host.effects.ring(obj.position.clone(), 0x7df9ff, 3.4, 0.5);
    host.effects.burst(obj.position.clone(), 0x7df9ff, { count: 18, speed: 6, size: 0.14, life: 0.5, gravity: -3 });
  }

  private spawnRelic(partPos: THREE.Vector3, owner: 0 | 1): void {
    const host = this.host;
    if (this.relics.length >= 4) {
      const old = this.relics.shift();
      if (old) host.magnets.removeObject(old.obj);
    }
    const b = host.mapResult.bounds;
    const pos: [number, number, number] = [
      THREE.MathUtils.clamp(partPos.x, b.minX + 1.5, b.maxX - 1.5),
      Math.max(1.0, partPos.y),
      THREE.MathUtils.clamp(partPos.z, b.minZ + 1.5, b.maxZ - 1.5),
    ];
    const obj = host.magnets.addObject({
      type: 'core',
      weight: 'medium',
      position: pos,
      half: [0.5, 0.5, 0.5],
      mass: 85,
      response: 1.15,
      label: 'TITAN RELIC',
      color: teamColor(owner),
    });
    this.relics.push({ obj, owner, ttl: 40 });
    host.effects.ring(obj.position.clone(), teamColor(owner), 4, 0.7);
    host.effects.burst(obj.position.clone(), teamColor(owner), { count: 30, speed: 8, size: 0.16, life: 0.6, gravity: -3 });
    host.announce(`${teamName(owner)} RECOVERED A TITAN RELIC`, owner === 0 ? '#2fe6ff' : '#ffa42e');
  }

  getModeObject(): MagneticObject | null {
    return this.titan;
  }

  getOrbState(): import('../../shared/net').NetOrbState | null {
    const t = this.titan;
    if (!t) return null;
    return { x: t.position.x, y: t.position.y, z: t.position.z, vx: 0, vy: 0, vz: 0, r: 2.6 };
  }

  getTitanState(): TitanBotState | null {
    const st = this.titanState;
    const t = this.titan;
    st.x = t ? t.position.x : 0;
    st.y = t ? t.position.y : -999;
    st.z = t ? t.position.z : 0;
    st.relics.length = 0;
    for (const r of this.relics) st.relics.push({ obj: r.obj, owner: r.owner });
    return st;
  }

  getNetState(): number[] | null {
    const t = this.titan;
    this.netBuf.length = 0;
    if (!t) {
      this.netBuf.push(0, 0, 0, 0, 0);
      return this.netBuf;
    }
    const phaseCode = this.phase === 'stalk' ? 0 : this.phase === 'windup' ? 1 : 2;
    this.netBuf.push(phaseCode, this.phase === 'windup' ? this.windupT / this.windupMax : 0, t.position.x, t.position.y, t.position.z);
    return this.netBuf;
  }

  private nearestPlayer(): Player | null {
    const t = this.titan;
    if (!t) return null;
    let best: Player | null = null;
    let bd = 1e9;
    for (const p of this.host.players) {
      if (!p.alive) continue;
      const d = Math.hypot(p.position.x - t.position.x, p.position.z - t.position.z);
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  }

  private doSlam(): void {
    const host = this.host;
    const titan = this.titan;
    if (!titan) return;
    const pos = titan.position.clone();
    const radius = 6.4;
    let hits = 0;
    for (const p of host.players) {
      if (!p.alive) continue;
      const dx = p.position.x - pos.x;
      const dz = p.position.z - pos.z;
      const dy = Math.abs(p.position.y + 1 - pos.y);
      if (dx * dx + dz * dz < radius * radius && dy < 5.5) {
        hits++;
        const d = Math.max(0.5, Math.hypot(dx, dz));
        const kx = (dx / d) * 17;
        const kz = (dz / d) * 17;
        p.velocity.x += kx;
        p.velocity.z += kz;
        p.velocity.y = Math.max(p.velocity.y, 7.5);
        p.grounded = false;
        host.damagePlayer?.(p, 20 + host.elapsed * 0.02, 'TITAN SLAM', p.chestPosition.clone());
      }
    }
    host.effects.ring(new THREE.Vector3(pos.x, 0.5, pos.z), 0xb08cff, radius + 1.5, 0.7);
    host.effects.ring(pos, 0xffffff, radius * 0.7, 0.5);
    host.effects.burst(pos, 0xd8b4ff, { count: 70, speed: 15, size: 0.24, life: 0.9, gravity: -8 });
    host.effects.flash(pos, 0xb08cff, 120, 0.5);
    host.audio.explosion();
    if (hits > 0) host.announce('TITAN SLAM!', '#b08cff');
    this.phase = 'stagger';
    this.staggerT = 2.6;
    this.slamCd = 5.2;
  }

  update(dt: number, time: number): void {
    const host = this.host;

    // ---- part & relic bookkeeping (runs even while titan is down)
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const part = this.parts[i];
      if (part.obj.broken) {
        const pos = part.obj.position.clone();
        const team = this.teamOf(part.obj.lastHitBy);
        const scorer = team ?? (host.score[0] >= host.score[1] ? 0 : 1);
        host.addScore(scorer, 1);
        host.attribute(scorer, `TITAN ${part.name} DOWN`, 1);
        host.effects.burst(pos, 0x7df9ff, { count: 40, speed: 10, size: 0.18, life: 0.7, gravity: -5 });
        host.audio.metalImpact(1);
        host.magnets.removeObject(part.obj);
        this.parts.splice(i, 1);
        this.spawnRelic(pos, scorer);
      }
    }
    for (let i = this.relics.length - 1; i >= 0; i--) {
      const r = this.relics[i];
      r.ttl -= dt;
      if (r.obj.broken || r.ttl <= 0) {
        if (!r.obj.broken) {
          host.effects.burst(r.obj.position.clone(), teamColor(r.owner), { count: 16, speed: 5, size: 0.12, life: 0.5, gravity: -2 });
        }
        host.magnets.removeObject(r.obj);
        this.relics.splice(i, 1);
        continue;
      }
      // extraction check: relic scores for its OWNER at the OWNER's extraction zone
      const goal = host.mapResult.goals.find((g) => g.team === r.owner);
      if (goal && inBox(r.obj.position, goal.center, goal.half)) {
        host.addScore(r.owner, 3);
        host.attribute(r.owner, 'PART EXTRACTED', 3);
        const pos = r.obj.position.clone();
        host.effects.ring(pos, teamColor(r.owner), 7, 0.8);
        host.effects.burst(pos, teamColor(r.owner), { count: 44, speed: 11, size: 0.18, life: 0.8, gravity: -4 });
        host.audio.score();
        host.announce(`${teamName(r.owner)} EXTRACTED A TITAN RELIC!`, r.owner === 0 ? '#2fe6ff' : '#ffa42e');
        host.magnets.removeObject(r.obj);
        this.relics.splice(i, 1);
      }
    }

    // ---- titan lifecycle
    if (!this.titan) {
      this.respawnTimer -= dt;
      if (this.respawnTimer <= 0) this.spawnTitan();
      this.hudNote = `PARTS ${this.parts.length} · RELICS ${this.relics.length} · NEXT TITAN INBOUND`;
      return;
    }
    const titan = this.titan;

    if (titan.broken) {
      const pos = titan.position.clone();
      const scorer = this.teamOf(titan.lastHitBy) ?? (host.score[0] >= host.score[1] ? 0 : 1);
      host.addScore(scorer, 5);
      host.attribute(scorer, 'TITAN DOWN', 5);
      host.effects.burst(pos, 0xb08cff, { count: 130, speed: 19, size: 0.3, life: 1.4, gravity: -6 });
      host.effects.ring(pos, 0xffffff, 15, 1.2);
      host.effects.flash(pos, 0xd8b4ff, 160, 0.8);
      host.audio.explosion();
      host.announce(scorer === 0 ? 'CYAN DESTROYED THE TITAN!' : 'AMBER DESTROYED THE TITAN!', scorer === 0 ? '#2fe6ff' : '#ffa42e');
      // KNOCKOUT: dropping the titan ends the match for the killing team.
      host.finishWithWinner?.(scorer);
      host.magnets.removeObject(titan);
      this.titan = null;
      this.respawnTimer = 8;
      this.lastHp = 0;
      this.phase = 'stalk';
      return;
    }

    // fell out of the world → recall to the middle
    if (titan.position.y < host.mapResult.killY + 1.5) {
      const b = host.mapResult.bounds;
      const p: [number, number, number] = [(b.minX + b.maxX) / 2, Math.max(4, (host.mapResult.coreSpawn?.[1] ?? 4) + 1), (b.minZ + b.maxZ) / 2];
      titan.body.setTranslation({ x: p[0], y: p[1], z: p[2] }, true);
      titan.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      titan.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      host.effects.ring(titan.position.clone(), 0xb08cff, 6, 0.6);
      this.lastHp = titan.hp;
      return;
    }

    // ---- damage race scoring (staggered/exposed windows pay bonus)
    if (titan.hp < this.lastHp) {
      const delta = this.lastHp - titan.hp;
      const team = this.teamOf(titan.lastHitBy);
      if (team != null) {
        const mult = this.phase === 'stagger' ? 1.5 : 1;
        this.dealt[team] += delta;
        this.pool[team] += delta * mult;
        while (this.pool[team] >= 150) {
          this.pool[team] -= 150;
          host.addScore(team, 1);
          host.attribute(team, 'TITAN DAMAGE', 1);
        }
      }
      this.lastHp = titan.hp;
    }

    // ---- armor rebuild (spec: TITAN rebuilds armor over time)
    this.rebuildT -= dt;
    if (this.rebuildT <= 0) {
      this.rebuildT = 11;
      if (titan.hp < titan.maxHp) {
        titan.hp = Math.min(titan.maxHp, titan.hp + 90);
        this.lastHp = titan.hp;
        host.effects.ring(titan.position.clone(), 0xb08cff, 5, 0.5);
      }
    }

    // ---- periodic part drops
    this.partTimer -= dt;
    if (this.partTimer <= 0) {
      this.partTimer = 15;
      this.spawnPart();
    }

    // ---- AI: stalk / telegraphed slam / stagger
    const target = this.nearestPlayer();
    const tpos = titan.position;
    if (this.phase === 'windup') {
      this.windupT -= dt;
      // trembling telegraph
      titan.body.setNextKinematicTranslation({ x: tpos.x, y: tpos.y, z: tpos.z });
      if (Math.random() < dt * 20) {
        host.effects.burst(tpos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 4, -1, (Math.random() - 0.5) * 4)), 0xff5f5f, { count: 2, speed: 3, size: 0.12, life: 0.35, gravity: 4 });
      }
      if (this.windupT <= 0) this.doSlam();
    } else if (this.phase === 'stagger') {
      this.staggerT -= dt;
      titan.body.setNextKinematicTranslation({ x: tpos.x, y: tpos.y + Math.sin(time * 3) * 0.05, z: tpos.z });
      if (this.staggerT <= 0) this.phase = 'stalk';
    } else {
      // stalk
      const speed = Math.min(4.4, 2.7 + host.elapsed * 0.012);
      let mx = 0;
      let mz = 0;
      if (target) {
        const dx = target.position.x - tpos.x;
        const dz = target.position.z - tpos.z;
        const d = Math.max(0.01, Math.hypot(dx, dz));
        mx = (dx / d) * speed;
        mz = (dz / d) * speed;
        // contact damage + shove
        if (d < 3.4) {
          target.velocity.x -= (dx / d) * 10 * dt;
          target.velocity.z -= (dz / d) * 10 * dt;
          host.damagePlayer?.(target, 9 * dt, 'TITAN HULL', target.chestPosition.clone());
        }
        // telegraph when close
        this.slamCd -= dt;
        if (d < 7.2 && this.slamCd <= 0) {
          this.phase = 'windup';
          this.windupT = this.windupMax;
          host.effects.ring(new THREE.Vector3(tpos.x, 0.5, tpos.z), 0xff5f5f, 6.8, this.windupMax);
          host.announce('TITAN CHARGING SLAM — MOVE!', '#ff8a8a');
          host.audio.metalImpact(1.4);
        }
      } else {
        this.slamCd -= dt;
      }
      const nx = tpos.x + mx * dt;
      const nz = tpos.z + mz * dt;
      const b = host.mapResult.bounds;
      const m = 3.2;
      titan.body.setNextKinematicTranslation({
        x: THREE.MathUtils.clamp(nx, b.minX + m, b.maxX - m),
        y: 2.7 + Math.sin(time * 0.8) * 0.35,
        z: THREE.MathUtils.clamp(nz, b.minZ + m, b.maxZ - m),
      });
    }

    // ---- HUD
    const pct = Math.max(0, Math.round((titan.hp / titan.maxHp) * 100));
    const phaseTxt = this.phase === 'windup' ? `SLAM ${Math.ceil(this.windupT * 10) / 10}s!` : this.phase === 'stagger' ? 'STAGGERED — BONUS DAMAGE' : pct < 30 ? 'CORE EXPOSED' : 'STALKING';
    this.hudNote = `TITAN ${pct}% · ${phaseTxt} · PARTS ${this.parts.length} · RELICS ${this.relics.length} · DMG C${Math.round(this.dealt[0])}/A${Math.round(this.dealt[1])}`;
    this.objective = 'Break TITAN parts, then carry the RELICS to your extraction zone before the enemy does.';
    void time;
  }

  dispose(): void {
    for (const part of this.parts) this.host.magnets.removeObject(part.obj);
    for (const r of this.relics) this.host.magnets.removeObject(r.obj);
    this.parts = [];
    this.relics = [];
    if (this.titan) {
      this.host.magnets.removeObject(this.titan);
      this.titan = null;
    }
  }
}

// ---------------------------------------------------------------------------
// FIELD DOMINION — push the central CORE into the enemy goal; phases mutate it
// ---------------------------------------------------------------------------

interface DominionPhase {
  name: string;
  response: number;
  massMul: number;
  color: number;
  desc: string;
}

const DOMINION_PHASES: DominionPhase[] = [
  { name: 'NORMAL', response: 1.0, massMul: 1.0, color: 0x9bf6ff, desc: 'standard magnetics' },
  { name: 'SURGE', response: 1.75, massMul: 0.72, color: 0xff6ad5, desc: 'magnetism amplified — easy to shove' },
  { name: 'DENSE', response: 0.5, massMul: 1.8, color: 0xffb054, desc: 'core resists magnetism' },
];
const DOMINION_PHASE_LEN = 30;
const DOMINION_NEUTRAL = 0x8fa6b8;

class DominionMode implements ModeRuntime {
  readonly id: ModeId = 'dominion';
  objective = 'Shove the central CORE into the enemy goal with your magnet. Hold the CENTER zone for bonus score.';
  hudNote = '';
  private host: ModeHost;
  private center = new THREE.Vector3();
  private ctrlRadius = 4.6;
  private ctrlOwner: -1 | 0 | 1 = -1;
  private ctrlProgress: [number, number] = [0, 0];
  // control zone visuals (single ring, matches RemoteMatch ms stride)
  private ctrlGroup = new THREE.Group();
  private ctrlRingMat: THREE.MeshBasicMaterial;
  private ctrlDiscMat: THREE.MeshBasicMaterial;
  private ctrlProgMat: THREE.MeshBasicMaterial;
  private phaseIdx = 0;
  private phaseT = DOMINION_PHASE_LEN;
  private phaseWarned = false;
  private baseResponse = 1.2;
  private baseMass = 52;
  private netBuf: number[] = [];

  constructor(host: ModeHost) {
    this.host = host;
    const b = host.mapResult.bounds;
    const sc = host.mapResult.scale ?? 1;
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    const cy = THREE.MathUtils.clamp(host.mapResult.coreSpawn?.[1] ?? 3.4, 2.4, 7);
    this.center.set(cx, cy, cz);
    this.ctrlRadius = 4.6 * sc;
    host.spawnCore([cx, cy, cz]);
    const core = host.magnets.core;
    if (core) {
      this.baseResponse = core.response;
      this.baseMass = core.mass;
    }
    // control zone ring (authored pre-scale, group carries map scale like CircuitMode)
    this.ctrlRingMat = new THREE.MeshBasicMaterial({ color: DOMINION_NEUTRAL, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    this.ctrlDiscMat = new THREE.MeshBasicMaterial({ color: DOMINION_NEUTRAL, transparent: true, opacity: 0.09, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    this.ctrlProgMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    this.ctrlGroup.scale.setScalar(sc);
    const ring = new THREE.Mesh(new THREE.RingGeometry(4.6 - 0.3, 4.6, 64), this.ctrlRingMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.5;
    this.ctrlGroup.add(ring);
    const ring2 = new THREE.Mesh(new THREE.RingGeometry(4.6 * 0.5, 4.6 * 0.5 + 0.12, 48), this.ctrlRingMat);
    ring2.rotation.x = -Math.PI / 2;
    ring2.position.y = 0.51;
    this.ctrlGroup.add(ring2);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(4.6 - 0.32, 48), this.ctrlDiscMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.48;
    this.ctrlGroup.add(disc);
    const prog = new THREE.Mesh(new THREE.RingGeometry(4.6 + 0.28, 4.6 + 0.6, 64), this.ctrlProgMat);
    prog.rotation.x = -Math.PI / 2;
    prog.position.y = 0.52;
    this.ctrlGroup.add(prog);
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.5, 0.8, 5.2, 14, 1, true),
      new THREE.MeshBasicMaterial({ color: DOMINION_NEUTRAL, transparent: true, opacity: 0.14, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
    );
    beam.position.y = 2.6;
    this.ctrlGroup.add(beam);
    this.ctrlGroup.position.set(cx, 0, cz);
    host.scene.add(this.ctrlGroup);
    this.applyPhase(true);
    host.announce('FIELD DOMINION — SHOVE THE CORE INTO THE ENEMY GOAL', '#9bf6ff');
  }

  private applyPhase(silent = false): void {
    const host = this.host;
    const def = DOMINION_PHASES[this.phaseIdx];
    const core = host.magnets.core;
    if (core) {
      core.response = this.baseResponse * def.response;
      core.mass = this.baseMass * def.massMul;
      core.setHighlight(0.5);
      setTimeout(() => core.setHighlight(0), 600);
    }
    if (!silent) {
      host.announce(`CORE PHASE: ${def.name} — ${def.desc.toUpperCase()}`, '#' + def.color.toString(16).padStart(6, '0'));
      const pos = this.center.clone();
      host.effects.ring(pos, def.color, 9, 0.8);
      host.effects.flash(pos, def.color, 70, 0.5);
      host.audio.score();
    }
  }

  getDomState(): { x: number; z: number; r: number; owner: number }[] | null {
    return [{ x: this.center.x, z: this.center.z, r: this.ctrlRadius, owner: this.ctrlOwner }];
  }

  /** ms = [cx,cy,cz,r,ctrlOwner,phaseIdx,phaseT01] — RemoteMatch mirrors the control ring. */
  getNetState(): number[] | null {
    this.netBuf.length = 0;
    this.netBuf.push(this.center.x, this.center.y, this.center.z, this.ctrlRadius, this.ctrlOwner, this.phaseIdx, this.phaseT / DOMINION_PHASE_LEN);
    return this.netBuf;
  }

  update(dt: number, time: number): void {
    const host = this.host;
    const core = host.magnets.core;
    const sc = host.mapResult.scale ?? 1;

    // ---- core containment & hover (it is a real magnet-driven physics object)
    if (core) {
      if (!core.isAnchored) {
        const lv = core.body.linvel();
        const targetY = this.center.y + Math.sin(time * 1.1) * 0.35;
        const vy = lv.y + (targetY - core.position.y) * 2.2 * dt;
        core.body.setLinvel({ x: lv.x, y: THREE.MathUtils.clamp(vy, -6, 6), z: lv.z }, true);
        containObjective(host, core, core.spec.half[0] + 0.1, 9);
      }
      if (core.position.y < host.mapResult.killY + 1) {
        host.announce('CORE LOST — RESETTING', '#9bf6ff');
        host.effects.ring(core.position.clone(), 0xffc94d, 4, 0.5);
        host.spawnCore([this.center.x, this.center.y, this.center.z]);
      }

      // ---- goal breach: pushed into the enemy goal = big points
      for (const goal of host.mapResult.goals) {
        if (inBox(core.position, goal.center, goal.half)) {
          const scoringTeam: Team = goal.team === 0 ? 1 : 0;
          host.addScore(scoringTeam, 8);
          host.attribute(scoringTeam, 'CORE BREACH', 8);
          const pos = core.position.clone();
          host.effects.ring(pos, teamColor(scoringTeam), 11, 1.0);
          host.effects.ring(new THREE.Vector3(goal.center[0], 0.4, goal.center[2]), teamColor(scoringTeam), 14, 1.1);
          host.effects.burst(pos, 0xffe9a8, { count: 90, speed: 16, size: 0.24, life: 1.1, gravity: -5 });
          host.effects.flash(pos, teamColor(scoringTeam), 120, 0.6);
          host.audio.score();
          host.audio.explosion();
          host.announce(`${teamName(scoringTeam)} BREACHED THE CORE!`, scoringTeam === 0 ? '#2fe6ff' : '#ffa42e');
          // KNOCKOUT: breaching the enemy goal with the core wins the match.
          host.finishWithWinner?.(scoringTeam);
          host.spawnCore([this.center.x, this.center.y, this.center.z]);
          break;
        }
      }
    } else {
      host.spawnCore([this.center.x, this.center.y, this.center.z]);
    }

    // ---- magnetic phase cycle (announced 4s ahead)
    this.phaseT -= dt;
    if (this.phaseT <= 4 && !this.phaseWarned) {
      this.phaseWarned = true;
      const nxt = DOMINION_PHASES[(this.phaseIdx + 1) % DOMINION_PHASES.length];
      host.announce(`CORE SHIFT IMMINENT: ${nxt.name}`, '#' + nxt.color.toString(16).padStart(6, '0'));
    }
    if (this.phaseT <= 0) {
      this.phaseT = DOMINION_PHASE_LEN;
      this.phaseWarned = false;
      this.phaseIdx = (this.phaseIdx + 1) % DOMINION_PHASES.length;
      this.applyPhase(false);
    }
    const phase = DOMINION_PHASES[this.phaseIdx];

    // ---- center control zone (presence-based capture)
    let c0 = 0;
    let c1 = 0;
    for (const p of host.players) {
      if (!p.alive) continue;
      const dx = p.position.x - this.center.x;
      const dz = p.position.z - this.center.z;
      if (dx * dx + dz * dz <= this.ctrlRadius * this.ctrlRadius && Math.abs(p.position.y - this.center.y) < 3.6 * sc) {
        if (p.team === 0) c0++;
        else c1++;
      }
    }
    const step = dt;
    if (c0 > 0 && c1 === 0 && this.ctrlOwner !== 0) {
      this.ctrlProgress[0] = Math.min(1, this.ctrlProgress[0] + step * 0.4 * (1 + 0.3 * Math.min(2, c0 - 1)));
      this.ctrlProgress[1] = Math.max(0, this.ctrlProgress[1] - step * 0.5);
    } else if (c1 > 0 && c0 === 0 && this.ctrlOwner !== 1) {
      this.ctrlProgress[1] = Math.min(1, this.ctrlProgress[1] + step * 0.4 * (1 + 0.3 * Math.min(2, c1 - 1)));
      this.ctrlProgress[0] = Math.max(0, this.ctrlProgress[0] - step * 0.5);
    } else if (c0 === 0 && c1 === 0) {
      this.ctrlProgress[0] = Math.max(0, this.ctrlProgress[0] - step * 0.3);
      this.ctrlProgress[1] = Math.max(0, this.ctrlProgress[1] - step * 0.3);
    } else {
      this.ctrlProgress[0] = Math.max(0, this.ctrlProgress[0] - step * 0.12);
      this.ctrlProgress[1] = Math.max(0, this.ctrlProgress[1] - step * 0.12);
    }
    for (const team of [0, 1] as const) {
      if (this.ctrlProgress[team] >= 1 && this.ctrlOwner !== team) {
        this.ctrlOwner = team;
        this.ctrlProgress[team] = 1;
        this.ctrlProgress[1 - team] = 0;
        host.effects.ring(this.center.clone().setY(0.5 * sc), teamColor(team), this.ctrlRadius * 1.5, 0.7);
        host.effects.burst(this.center.clone().setY(1.6 * sc), teamColor(team), { count: 34, speed: 9, size: 0.18, life: 0.7, gravity: -2 });
        host.audio.score();
        host.announce(team === 0 ? 'CYAN SEIZED THE CENTER' : 'AMBER SEIZED THE CENTER', team === 0 ? '#2fe6ff' : '#ffa42e');
      }
    }
    if (this.ctrlOwner !== -1 && this.ctrlProgress[1 - this.ctrlOwner] >= 1) {
      this.ctrlOwner = (1 - this.ctrlOwner) as 0 | 1;
    }
    if (this.ctrlOwner !== -1) host.addScore(this.ctrlOwner, 0.35 * dt);

    // ---- visuals
    const ownerCol = this.ctrlOwner === -1 ? DOMINION_NEUTRAL : teamColor(this.ctrlOwner);
    this.ctrlRingMat.color.setHex(ownerCol);
    this.ctrlDiscMat.color.setHex(ownerCol);
    this.ctrlProgMat.color.setHex(phase.color);
    this.ctrlRingMat.opacity = this.ctrlOwner !== -1 ? 0.7 + Math.sin(time * 4) * 0.18 : 0.5 + Math.sin(time * 2.2) * 0.15;
    this.ctrlDiscMat.opacity = this.ctrlOwner !== -1 ? 0.12 : 0.07;
    const cap = Math.max(this.ctrlProgress[0], this.ctrlProgress[1]);
    this.ctrlProgMat.opacity = cap > 0.02 ? 0.2 + cap * 0.55 : 0;
    this.ctrlGroup.rotation.y = time * 0.12;
    if (core) {
      // pulse the core tint toward the active phase color
      core.setHighlight(this.phaseT < 5 ? 0.7 : 0.15);
    }

    // ---- HUD
    const distToEnemy = core
      ? Math.min(
          ...host.mapResult.goals.filter((g) => g.team !== host.local.team).map((g) => Math.hypot(core.position.x - g.center[0], core.position.z - g.center[2])),
          999,
        )
      : 0;
    const ctrlTxt = this.ctrlOwner === -1 ? 'OPEN' : teamName(this.ctrlOwner);
    const mm = Math.floor(Math.max(0, host.timeLeft) / 60);
    const ss = Math.floor(Math.max(0, host.timeLeft) % 60);
    this.hudNote = `CORE→GOAL ${distToEnemy.toFixed(0)}m · PHASE ${phase.name} ${Math.ceil(this.phaseT)}s · CTRL ${ctrlTxt} · ${mm}:${ss.toString().padStart(2, '0')}`;
  }

  dispose(): void {
    this.ctrlRingMat.dispose();
    this.ctrlDiscMat.dispose();
    this.ctrlProgMat.dispose();
    this.ctrlGroup.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        const mm = o.material as THREE.Material | THREE.Material[];
        if (Array.isArray(mm)) mm.forEach((x) => x.dispose());
        else if (mm !== this.ctrlRingMat && mm !== this.ctrlDiscMat && mm !== this.ctrlProgMat) mm.dispose();
      }
    });
    this.ctrlGroup.removeFromParent();
    // core cleanup is handled by Match.clearCore via mode dispose contract
    this.host.clearCore();
  }
}

// ---------------------------------------------------------------------------
// FLUX FRONT — 3 FIELD NODEs fought over with presence + magnetized node cores.
// Hold 2+ nodes for a CONTROL LINK (speed + score advantage). Enemies can peel a
// node's flux core away with their magnet to trigger FIELD DISRUPTION; holding it
// out overloads the node into a timed shutdown.
// ---------------------------------------------------------------------------

const FLUX_NODE_COUNT = 3;
const FLUX_AUTH_R = 6.5; // authored ring radius; group.scale = map scale
const FLUX_NEUTRAL = 0x8fa6b8;
const FLUX_DISRUPT_COLOR = 0xff5470;
const FLUX_LINK_SPEED = 1.12;

interface FluxNode {
  pos: THREE.Vector3;
  radius: number;
  group: THREE.Group;
  ringMat: THREE.MeshBasicMaterial;
  discMat: THREE.MeshBasicMaterial;
  beamMat: THREE.MeshBasicMaterial;
  progMesh: THREE.Mesh;
  progMat: THREE.MeshBasicMaterial;
  owner: -1 | 0 | 1;
  prog: [number, number];
  core: MagneticObject | null;
  disrupted: boolean;
  wasDisrupted: boolean;
  disruptT: number;
  disabledT: number;
  progBucket: number;
  progLeader: number;
}

class FluxFrontMode implements ModeRuntime {
  readonly id: ModeId = 'fluxfront';
  objective = 'Capture FIELD NODEs by standing inside them, and peel enemy node cores away with your magnet to disrupt them. Hold 2+ nodes for a CONTROL LINK.';
  hudNote = '';
  private host: ModeHost;
  private nodes: FluxNode[] = [];
  private linkLines: THREE.Line[] = [];
  private linkMats: THREE.LineBasicMaterial[] = [];
  private linkOn: [boolean, boolean] = [false, false];
  private netBuf: number[] = [];
  private fluxState: FluxBotState[] = [];

  constructor(host: ModeHost) {
    this.host = host;
    const b = host.mapResult.bounds;
    const sc = host.mapResult.scale ?? 1;
    // spread the 3 nodes along the map's longer horizontal axis
    const useX = b.maxX - b.minX >= b.maxZ - b.minZ;
    const lo = useX ? b.minX : b.minZ;
    const hi = useX ? b.maxX : b.maxZ;
    const midOther = useX ? (b.minZ + b.maxZ) / 2 : (b.minX + b.maxX) / 2;
    const fracs = [0.3, 0.5, 0.7];
    const cy = THREE.MathUtils.clamp((host.mapResult.coreSpawn?.[1] ?? 3) * 0.8, 2.2, 6) * sc;
    for (let i = 0; i < FLUX_NODE_COUNT; i++) {
      const t = fracs[i];
      const along = lo + (hi - lo) * t;
      const x = useX ? along : midOther;
      const z = useX ? midOther : along;
      this.nodes.push(this.buildNode(x, cy, z, 6.5 * sc, sc));
    }
    this.buildLinks();
    host.announce('FLUX FRONT — SEIZE THE FIELD NODES', '#9bf6ff');
  }

  private buildNode(x: number, cy: number, z: number, radius: number, sc: number): FluxNode {
    const host = this.host;
    const group = new THREE.Group();
    group.scale.setScalar(sc);
    const ringMat = new THREE.MeshBasicMaterial({ color: FLUX_NEUTRAL, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    const discMat = new THREE.MeshBasicMaterial({ color: FLUX_NEUTRAL, transparent: true, opacity: 0.09, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    const progMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    const beamMat = new THREE.MeshBasicMaterial({ color: FLUX_NEUTRAL, transparent: true, opacity: 0.13, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    const mk = (geo: THREE.BufferGeometry, mat: THREE.Material, y: number): THREE.Mesh => {
      const m = new THREE.Mesh(geo, mat);
      m.rotation.x = -Math.PI / 2;
      m.position.y = y;
      group.add(m);
      return m;
    };
    mk(new THREE.RingGeometry(FLUX_AUTH_R - 0.35, FLUX_AUTH_R, 64), ringMat, 0.5);
    mk(new THREE.RingGeometry(FLUX_AUTH_R * 0.45, FLUX_AUTH_R * 0.45 + 0.14, 48), ringMat, 0.51);
    mk(new THREE.CircleGeometry(FLUX_AUTH_R - 0.4, 48), discMat, 0.48);
    const progMesh = mk(new THREE.RingGeometry(FLUX_AUTH_R + 0.22, FLUX_AUTH_R + 0.55, 64, 1, -Math.PI / 2, 0.001), progMat, 0.52);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.7, 4.6, 14, 1, true), beamMat);
    beam.position.y = 2.4;
    group.add(beam);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.22, 14), new THREE.MeshStandardMaterial({ color: 0x2c3a4a, metalness: 0.85, roughness: 0.3 }));
    cap.position.y = 0.12;
    group.add(cap);
    group.position.set(x, 0, z);
    host.scene.add(group);

    const core = host.magnets.addObject({
      type: 'core',
      weight: 'light',
      position: [x, cy, z],
      half: [0.5, 0.5, 0.5],
      mass: 6,
      response: 1.7,
      label: 'FLUX NODE',
      color: 0xbfe9ff,
    });
    core.setHighlight(0.4);
    return {
      pos: new THREE.Vector3(x, cy, z),
      radius,
      group,
      ringMat,
      discMat,
      beamMat,
      progMesh,
      progMat,
      owner: -1,
      prog: [0, 0],
      core,
      disrupted: false,
      wasDisrupted: false,
      disruptT: 0,
      disabledT: 0,
      progBucket: -1,
      progLeader: -1,
    };
  }

  private buildLinks(): void {
    // static pair lines between node sockets; visibility/color driven per frame
    for (let i = 0; i < FLUX_NODE_COUNT; i++) {
      for (let j = i + 1; j < FLUX_NODE_COUNT; j++) {
        const a = this.nodes[i].pos;
        const c = this.nodes[j].pos;
        const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(a.x, 0.6, a.z), new THREE.Vector3(c.x, 0.6, c.z)]);
        const mat = new THREE.LineBasicMaterial({ color: 0x2fe6ff, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false });
        const line = new THREE.Line(geo, mat);
        line.visible = false;
        line.frustumCulled = false;
        this.host.scene.add(line);
        this.linkLines.push(line);
        this.linkMats.push(mat);
      }
    }
  }

  /** ms = [3, (x,y,z,r,owner,p0,p1,disrupted,disabledT01,cx,cy,cz) * 3] */
  getNetState(): number[] | null {
    this.netBuf.length = 0;
    this.netBuf.push(FLUX_NODE_COUNT);
    for (const n of this.nodes) {
      const c = n.core?.position ?? n.pos;
      this.netBuf.push(n.pos.x, n.pos.y, n.pos.z, n.radius, n.owner, n.prog[0], n.prog[1], n.disrupted ? 1 : 0, Math.min(1, n.disabledT / 6), c.x, c.y, c.z);
    }
    return this.netBuf;
  }

  getFluxState(): FluxBotState[] {
    this.fluxState.length = 0;
    for (const n of this.nodes) {
      const c = n.core?.position ?? n.pos;
      this.fluxState.push({
        x: n.pos.x, z: n.pos.z, r: n.radius, owner: n.owner,
        prog: [n.prog[0], n.prog[1]], disrupted: n.disrupted,
        disabledT: n.disabledT, coreX: c.x, coreZ: c.z, coreObj: n.core,
      });
    }
    return this.fluxState;
  }

  getDomState(): { x: number; z: number; r: number; owner: number }[] | null {
    return this.nodes.map((n) => ({ x: n.pos.x, z: n.pos.z, r: n.radius, owner: n.owner }));
  }

  private countPresence(n: FluxNode): [number, number] {
    const host = this.host;
    const sc = host.mapResult.scale ?? 1;
    let c0 = 0;
    let c1 = 0;
    for (const p of host.players) {
      if (!p.alive || (p.team !== 0 && p.team !== 1)) continue;
      const dx = p.position.x - n.pos.x;
      const dz = p.position.z - n.pos.z;
      if (dx * dx + dz * dz <= n.radius * n.radius && Math.abs(p.position.y - n.pos.y) < 6 * sc) {
        if (p.team === 0) c0++;
        else c1++;
      }
    }
    return [c0, c1];
  }

  /** Spring the node core back toward its socket + hover bob; returns horiz dist to socket. */
  private updateCore(n: FluxNode, dt: number, time: number): number {
    const host = this.host;
    const core = n.core;
    if (!core) return 0;
    const sc = host.mapResult.scale ?? 1;
    const p = core.position;
    const lv = core.body.linvel();
    const hoverY = n.pos.y + Math.sin(time * 1.3 + n.pos.x * 0.7) * 0.3 * sc;
    const dx = n.pos.x - p.x;
    const dz = n.pos.z - p.z;
    const dist = Math.max(0.001, Math.hypot(dx, dz));
    // soft spring once the core drifts past ~45% of the capture radius
    const over = dist - n.radius * 0.45;
    let ax = 0;
    let az = 0;
    if (over > 0) {
      const pull = Math.min(over * 9, 26);
      ax = (dx / dist) * pull;
      az = (dz / dist) * pull;
    }
    const ay = (hoverY - p.y) * 3.2 - lv.y * 1.6;
    let vx = lv.x + ax * dt;
    let vy = lv.y + ay * dt;
    let vz = lv.z + az * dt;
    const hs = Math.hypot(vx, vz);
    if (hs > 13) {
      vx *= 13 / hs;
      vz *= 13 / hs;
    }
    vy = THREE.MathUtils.clamp(vy, -7, 7);
    core.body.setLinvel({ x: vx, y: vy, z: vz }, true);
    // hard containment inside the node ring
    if (dist > n.radius * 1.02) {
      const cx = p.x - n.pos.x;
      const cz = p.z - n.pos.z;
      const cd = Math.max(0.001, Math.hypot(cx, cz));
      core.body.setTranslation({ x: n.pos.x + (cx / cd) * n.radius * 1.02, y: p.y, z: n.pos.z + (cz / cd) * n.radius * 1.02 }, true);
      const lv2 = core.body.linvel();
      core.body.setLinvel({ x: -lv2.x * 0.4, y: lv2.y, z: -lv2.z * 0.4 }, true);
    }
    return dist;
  }

  update(dt: number, time: number): void {
    const host = this.host;
    const sc = host.mapResult.scale ?? 1;

    for (const n of this.nodes) {
      const dCore = this.updateCore(n, dt, time);
      const live = n.disabledT <= 0;
      n.disabledT = Math.max(0, n.disabledT - dt);

      // ---- FIELD DISRUPTION: core peeled past 80% of the ring
      const far = dCore > n.radius * 0.8;
      if (far && live) {
        if (!n.disrupted) {
          n.disrupted = true;
          n.wasDisrupted = true;
          host.announce('FIELD DISRUPTION — NODE CORE PEELED', '#ff8f6b');
          host.effects.ring(new THREE.Vector3(n.pos.x, 0.5 * sc, n.pos.z), FLUX_DISRUPT_COLOR, n.radius * 1.4, 0.6);
          host.audio.metalImpact(0.7);
        }
        n.disruptT += dt;
        if (n.disruptT > 3.5) {
          // OVERLOAD: snap the core home and lock the node down
          n.disruptT = 0;
          n.disrupted = false;
          n.disabledT = 6;
          n.prog = [0, 0];
          if (n.core) {
            n.core.body.setTranslation({ x: n.pos.x, y: n.pos.y, z: n.pos.z }, true);
            n.core.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
          }
          host.announce('NODE OVERLOAD — SYSTEM OFFLINE', '#ff5470');
          host.effects.flash(new THREE.Vector3(n.pos.x, n.pos.y, n.pos.z), FLUX_DISRUPT_COLOR, 90, 0.6);
          host.effects.burst(new THREE.Vector3(n.pos.x, n.pos.y, n.pos.z), FLUX_DISRUPT_COLOR, { count: 60, speed: 12, size: 0.2, life: 0.9, gravity: -4 });
          host.audio.explosion();
        }
      } else {
        if (n.disrupted) {
          n.disrupted = false;
          host.announce('NODE RESTORED', '#9bf6ff');
          host.effects.ring(new THREE.Vector3(n.pos.x, 0.5 * sc, n.pos.z), FLUX_NEUTRAL, n.radius, 0.5);
        }
        n.disruptT = Math.max(0, n.disruptT - dt * 2);
      }

      // ---- presence capture (frozen while disrupted / disabled)
      const [c0, c1] = this.countPresence(n);
      const step = dt;
      const frozen = n.disrupted || n.disabledT > 0;
      if (!frozen) {
        if (c0 > 0 && c1 === 0 && n.owner !== 0) {
          n.prog[0] = Math.min(1, n.prog[0] + step * 0.38 * (1 + 0.25 * Math.min(2, c0 - 1)));
          n.prog[1] = Math.max(0, n.prog[1] - step * 0.5);
        } else if (c1 > 0 && c0 === 0 && n.owner !== 1) {
          n.prog[1] = Math.min(1, n.prog[1] + step * 0.38 * (1 + 0.25 * Math.min(2, c1 - 1)));
          n.prog[0] = Math.max(0, n.prog[0] - step * 0.5);
        } else if (c0 === 0 && c1 === 0) {
          n.prog[0] = Math.max(0, n.prog[0] - step * 0.3);
          n.prog[1] = Math.max(0, n.prog[1] - step * 0.3);
        } else {
          n.prog[0] = Math.max(0, n.prog[0] - step * 0.16);
          n.prog[1] = Math.max(0, n.prog[1] - step * 0.16);
        }
        for (const team of [0, 1] as const) {
          if (n.prog[team] >= 1 && n.owner !== team) {
            const first = n.owner === -1;
            n.owner = team;
            n.prog[team] = 1;
            n.prog[1 - team] = 0;
            host.addScore(team, first ? 2 : 1);
            host.attribute(team, first ? 'NODE SEIZED' : 'NODE FLIPPED', first ? 2 : 1);
            host.effects.ring(new THREE.Vector3(n.pos.x, 0.5 * sc, n.pos.z), teamColor(team), n.radius * 1.5, 0.7);
            host.effects.burst(new THREE.Vector3(n.pos.x, n.pos.y, n.pos.z), teamColor(team), { count: 40, speed: 10, size: 0.18, life: 0.8, gravity: -3 });
            host.audio.score();
            host.announce(`${teamName(team)} ${first ? 'SEIZED' : 'FLIPPED'} NODE ${this.nodes.indexOf(n) + 1}`, team === 0 ? '#2fe6ff' : '#ffa42e');
          }
        }
        if (n.owner !== -1 && n.prog[1 - n.owner] >= 1) {
          n.owner = (1 - n.owner) as 0 | 1;
          n.prog[0] = 0;
          n.prog[1] = 0;
        }
      }

      // ---- scoring: each live owned node ticks
      if (n.owner !== -1 && !n.disrupted && n.disabledT <= 0) {
        host.addScore(n.owner, 0.4 * dt);
      }

      // ---- node visuals
      const ownerCol = n.owner === -1 ? FLUX_NEUTRAL : teamColor(n.owner);
      const col = n.disabledT > 0 ? 0x5a6470 : n.disrupted ? FLUX_DISRUPT_COLOR : ownerCol;
      n.ringMat.color.setHex(col);
      n.discMat.color.setHex(col);
      n.beamMat.color.setHex(col);
      const flicker = n.disrupted ? 0.55 + Math.sin(time * 18) * 0.3 : 0;
      n.ringMat.opacity = n.disabledT > 0 ? 0.22 : n.owner !== -1 ? 0.7 + Math.sin(time * 4) * 0.16 : 0.5 + Math.sin(time * 2.2) * 0.15;
      n.discMat.opacity = n.disabledT > 0 ? 0.03 : n.owner !== -1 ? 0.13 : 0.08;
      n.beamMat.opacity = n.disabledT > 0 ? 0.05 : 0.12 + flicker * 0.2;
      n.group.rotation.y = time * 0.1 + n.pos.x * 0.01;
      if (n.core) n.core.setHighlight(n.disrupted ? 0.9 : n.disabledT > 0 ? 0.1 : n.owner !== -1 ? 0.55 : 0.3);
      // progress arc: leader's progress, rebuilt only when the bucket changes
      const lead = Math.max(n.prog[0], n.prog[1]);
      const leader = n.prog[0] >= n.prog[1] ? 0 : 1;
      const bucket = Math.round(lead * 20);
      if (bucket !== n.progBucket || leader !== n.progLeader || (bucket === 0 && n.progBucket !== 0)) {
        n.progBucket = bucket;
        n.progLeader = leader;
        const ri = FLUX_AUTH_R + 0.22;
        const ro = FLUX_AUTH_R + 0.55;
        n.progMesh.geometry.dispose();
        n.progMesh.geometry = new THREE.RingGeometry(ri, ro, 64, 1, -Math.PI / 2, Math.max(0.001, lead * Math.PI * 2));
      }
      const showArc = !frozen && lead > 0.02;
      n.progMat.opacity = showArc ? 0.85 : 0;
      if (showArc) n.progMat.color.setHex(leader === 0 ? 0x2fe6ff : 0xffa42e);
      else if (n.disabledT > 0) n.progMat.color.setHex(0x5a6470);
    }

    // ---- CONTROL LINK: 2+ live owned nodes per team
    const owned: [number, number] = [0, 0];
    for (const n of this.nodes) {
      if (n.owner !== -1 && !n.disrupted && n.disabledT <= 0) owned[n.owner]++;
    }
    const nextLink: [boolean, boolean] = [owned[0] >= 2, owned[1] >= 2];
    for (let t = 0 as 0 | 1; t < 2; t = (t + 1) as 0 | 1) {
      if (nextLink[t] !== this.linkOn[t]) {
        this.linkOn[t] = nextLink[t];
        host.announce(nextLink[t] ? `${teamName(t)} CONTROL LINK ESTABLISHED` : `${teamName(t)} CONTROL LINK LOST`, t === 0 ? '#2fe6ff' : '#ffa42e');
        if (nextLink[t]) {
          host.effects.flash(new THREE.Vector3((this.nodes[0].pos.x + this.nodes[2].pos.x) / 2, 2, (this.nodes[0].pos.z + this.nodes[2].pos.z) / 2), teamColor(t), 80, 0.5);
          host.audio.score();
        }
      }
      // FIELD ADVANTAGE: linked teams move faster
      if (nextLink[t]) {
        for (const p of host.players) {
          if (p.alive && p.team === t) p.speedMultiplier *= FLUX_LINK_SPEED;
        }
        host.addScore(t, 0.3 * dt);
      }
    }
    // link visuals: pair line visible when both ends share a live owner
    let li = 0;
    for (let i = 0; i < FLUX_NODE_COUNT; i++) {
      for (let j = i + 1; j < FLUX_NODE_COUNT; j++) {
        const a = this.nodes[i];
        const c = this.nodes[j];
        const line = this.linkLines[li];
        const mat = this.linkMats[li];
        li++;
        const live = a.owner !== -1 && a.owner === c.owner && !a.disrupted && !c.disrupted && a.disabledT <= 0 && c.disabledT <= 0;
        line.visible = live;
        if (live) {
          mat.color.setHex(teamColor(a.owner as 0 | 1));
          mat.opacity = 0.35 + Math.sin(time * 5) * 0.15;
        }
      }
    }

    // ---- HUD
    const o0 = this.nodes.filter((n) => n.owner === 0).length;
    const o1 = this.nodes.filter((n) => n.owner === 1).length;
    const dis = this.nodes.filter((n) => n.disrupted || n.disabledT > 0).length;
    const linkTxt = this.linkOn[0] && this.linkOn[1] ? 'BOTH' : this.linkOn[0] ? 'CYAN' : this.linkOn[1] ? 'AMBER' : '—';
    const mm = Math.floor(Math.max(0, host.timeLeft) / 60);
    const ss = Math.floor(Math.max(0, host.timeLeft) % 60);
    this.hudNote = `NODES ${o0}-${o1} · LINK ${linkTxt} · OFFLINE ${dis} · ${mm}:${ss.toString().padStart(2, '0')}`;
    void sc;
  }

  dispose(): void {
    for (const n of this.nodes) {
      if (n.core) this.host.magnets.removeObject(n.core);
      n.group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          const mm = o.material as THREE.Material | THREE.Material[];
          if (Array.isArray(mm)) mm.forEach((x) => x.dispose());
          else mm.dispose();
        }
      });
      n.group.removeFromParent();
    }
    this.nodes = [];
    for (let i = 0; i < this.linkLines.length; i++) {
      this.linkLines[i].geometry.dispose();
      this.linkMats[i].dispose();
      this.linkLines[i].removeFromParent();
    }
    this.linkLines = [];
    this.linkMats = [];
  }
}

// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// BATTLE ROYALE — drop-in royale: bundled-rail descent, loot, resources, build
// ---------------------------------------------------------------------------

interface BrDrop {
  t: number;
  dur: number;
  ax: number; ay: number; az: number;
  bx: number; by: number; bz: number;
  sway: number;
  landed: boolean;
}

interface BrChestView {
  body: THREE.InstancedMesh;
  lid: THREE.InstancedMesh;
  glow: THREE.InstancedMesh;
  count: number;
}

interface BrShardView {
  mesh: THREE.InstancedMesh;
  count: number;
}

interface BrStruct {
  owner: number;
  x: number; y: number; z: number;
  rotY: number;
  kind: 0 | 1 | 2; // 0 wall, 1 floor, 2 block
}

const BR_BUILD_DEFS = [
  { kind: 0 as const, label: 'WALL', cost: 8, w: 4, h: 3, d: 0.4 },
  { kind: 1 as const, label: 'FLOOR', cost: 10, w: 4, h: 0.3, d: 4 },
  { kind: 2 as const, label: 'BLOCK', cost: 4, w: 1.5, h: 1.5, d: 1.5 },
];
const BR_CHEST_WEAPONS = ['vector', 'smg', 'carbine', 'scatter', 'disc', 'lobber', 'flak', 'resonance', 'reclaimer', 'spear', 'hammer', 'scythe', 'axe', 'blade', 'gauntlets'] as const;

/** BATTLE ROYALE weapon rarity tiers (0 common .. 3 legendary) — drives loot beam colour + labels. */
const BR_WEAPON_RARITY: Record<string, number> = {
  vector: 1, smg: 0, carbine: 1, scatter: 1, disc: 2, lobber: 1, flak: 2,
  resonance: 2, reclaimer: 1, spear: 0, hammer: 0, scythe: 1, axe: 1,
  blade: 0, gauntlets: 0,
};
const BR_RARITY_NAMES = ['COMMON', 'RARE', 'EPIC', 'LEGENDARY'] as const;
const BR_RARITY_COLORS = [0x9fb4c8, 0x4da3ff, 0xb46bff, 0xffb02e] as const;
const BR_ITEM_COLORS: Record<BrItemKind, number> = { medkit: 0x7dff9a, shield: 0x6fb8ff, bomb: 0xff5f5f };
const BR_ITEM_NAMES: Record<BrItemKind, string> = { medkit: 'MEDKIT', shield: 'SHIELD CELL', bomb: 'FRAG BOMB' };
const BR_LOOT_DESPAWN = 30;
const BR_CHEST_HP = 36;
const BR_PING_TTL = 14;
const BR_PING_MAX = 24;
const BR_BOMB_FUSE = 1.7;

interface BrLoot {
  id: number;
  /** 0 = weapon, 1 = item */
  kind: 0 | 1;
  weapon: WeaponId | '';
  item: BrItemKind | '';
  rarity: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  restY: number;
  settled: boolean;
}

interface BrPing {
  x: number;
  y: number;
  z: number;
  team: Team;
  by: string;
  left: number;
}

interface BrBomb {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  fuse: number;
  owner: number;
  mesh: THREE.Mesh;
}

/** TAIMAN — pure 1v1 team deathmatch: every takedown scores for your side. */
class TaimanMode implements ModeRuntime {
  readonly id: ModeId = 'taiman';
  objective = '1V1 — every elimination scores. First to the score limit wins.';
  hudNote = '';
  private host: ModeHost;

  constructor(host: ModeHost) {
    this.host = host;
    host.announce('TAIMAN — ONE LIFE AT A TIME', '#ffd27a');
  }

  update(_dt: number, _time: number): void {
    this.hudNote = `FIRST TO ${this.host.scoreLimit}`;
  }

  onKill(killer: Player | null, victim: Player): void {
    if (!killer || killer === victim || killer.team === victim.team) return;
    this.host.addScore(killer.team, 1);
    if (killer.isLocal) this.host.announce(`ELIMINATION — ${this.host.score[killer.team]}-${this.host.score[victim.team]}`, '#9bf6ff');
  }

  dispose(): void {
    /* nothing to release */
  }
}

class BattleroyaleMode implements ModeRuntime {
  readonly id: ModeId = 'battleroyale';
  objective = 'LAST ONE STANDING — drop in, loot chests, gather resources, build cover.';
  hudNote = '';
  private host: ModeHost;
  private drops = new Map<number, BrDrop>();
  private chestView: BrChestView | null = null;
  private shardView: BrShardView | null = null;
  private opened = new Set<number>();
  private shardPos: THREE.Vector3[] = [];
  private shardVel: THREE.Vector3[] = [];
  private shardTaken: boolean[] = [];
  private structs: BrStruct[] = [];
  private structMeshes: THREE.Mesh[] = [];
  private zoneMeshes: THREE.Object3D[] = [];
  private zone = { cx: 0, cz: 0, r: 9999, ncx: 0, ncz: 0, nr: 9999, phase: 0, t: 0, shrinkAt: 30 };
  private placeCounter = 0;
  private totalPlayers = 0;
  // ---- loot / pings / bombs ----
  private loot: BrLoot[] = [];
  private lootNextId = 1;
  private lootMesh: THREE.InstancedMesh | null = null;
  private lootCap = 0;
  private chestHp: number[] = [];
  private chestCd: number[] = [];
  private pings: BrPing[] = [];
  private pingPool: THREE.Mesh[] = [];
  private pingGroup = new THREE.Group();
  private bombs: BrBomb[] = [];
  private bombGeo = new THREE.SphereGeometry(0.32, 10, 10);
  private bombMat = new THREE.MeshStandardMaterial({ color: 0x3a3f4a, metalness: 0.6, roughness: 0.4, emissive: 0xff4030, emissiveIntensity: 0.7 });
  private botPointsCache: { x: number; z: number }[] | null = null;
  private botPointsT = 0;
  private bundle = { x: 0, y: 150, z: 0 };
  private zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
  private _m = new THREE.Matrix4();
  private _q = new THREE.Quaternion();
  private _e = new THREE.Euler();
  private _s = new THREE.Vector3(1, 1, 1);
  private _p = new THREE.Vector3();
  private _v = new THREE.Vector3();
  private rayOrigin = new THREE.Vector3();
  private rayDir = new THREE.Vector3();
  private _v2 = new THREE.Vector3();
  private _c = new THREE.Color();

  constructor(host: ModeHost) {
    this.host = host;
    const pts = host.mapResult.dropPoints ?? [];
    this.totalPlayers = host.players.length;
    this.placeCounter = host.players.length;
    const bounds = host.mapResult.bounds;
    this.zone.cx = (bounds.minX + bounds.maxX) / 2;
    this.zone.cz = (bounds.minZ + bounds.maxZ) / 2;
    // circular island: safe zone starts near the full radius (square bounds → span/2 ≈ island radius)
    const span = Math.min(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ);
    this.zone.r = span * 0.46;
    this.zone.ncx = this.zone.cx;
    this.zone.ncz = this.zone.cz;
    this.zone.nr = this.zone.r;
    this.bundle = { x: this.zone.cx, y: 150, z: this.zone.cz };
    const chests = host.mapResult.chests ?? [];
    this.chestHp = chests.map(() => BR_CHEST_HP);
    this.chestCd = chests.map(() => 0);
    host.scene.add(this.pingGroup);

    // Drop assignment is fully random — no seat/team priority. Humans and CPU
    // draw from the same shuffled deck (without replacement) so nobody clusters.
    const allIdx = pts.map((_, i) => i);
    const shuffle = (arr: number[]): number[] => {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const t = arr[i];
        arr[i] = arr[j];
        arr[j] = t;
      }
      return arr;
    };
    const northIdx: number[] = [];
    const southIdx: number[] = [];
    pts.forEach((pt, i) => (pt.pos[2] < this.zone.cz ? northIdx : southIdx).push(i));
    // TEAM ROYALE: each squad deploys toward its own half (shuffled within the half).
    const teamPools: [number[], number[]] = [
      northIdx.length ? shuffle(northIdx) : shuffle([...allIdx]),
      southIdx.length ? shuffle(southIdx) : shuffle([...allIdx]),
    ];
    const poolCursor: [number, number] = [0, 0];
    const ffaOrder = shuffle([...allIdx]);
    let ffaCursor = 0;

    for (const p of host.players) {
      let idx: number;
      if (host.brTeams === true) {
        const pool = teamPools[p.team === 1 ? 1 : 0];
        idx = pool.length ? pool[poolCursor[p.team === 1 ? 1 : 0]++ % pool.length] : 0;
      } else {
        idx = ffaOrder.length ? ffaOrder[ffaCursor++ % ffaOrder.length] : 0;
      }
      idx = idx % Math.max(1, pts.length);
      const pt = pts[idx % Math.max(1, pts.length)];
      if (!pt) continue;
      p.battleDrop = idx % Math.max(1, pts.length);
      // drop-in cinematic: everyone starts bundled above the arena centre, falls
      // together, then fans out horizontally to their landing spots (see update()).
      const dur = 9 + ((idx * 13) % 4); // 9..12s staggered
      const jx = ((idx * 37) % 11) - 5;
      const jz = ((idx * 53) % 11) - 5;
      const jy = ((idx * 29) % 7) - 3;
      this.drops.set(p.id, {
        t: 0, dur,
        ax: this.bundle.x + jx, ay: this.bundle.y + jy, az: this.bundle.z + jz,
        bx: pt.pos[0], by: pt.pos[1] + 0.4, bz: pt.pos[2],
        sway: idx * 1.7, landed: false,
      });
      const drop = this.drops.get(p.id)!;
      p.position.set(drop.ax, drop.ay, drop.az);
      p.prevPosition.copy(p.position);
      p.velocity.set(0, -6, 0);
      p.grounded = false;
      p.yaw = Math.atan2(-(pt.pos[0] - drop.ax), -(pt.pos[2] - drop.az));
      p.modelYaw = p.yaw + Math.PI;
    }

    // locate the chest + shard instanced views built by the map
    host.scene.traverse((o) => {
      if (o.name === 'brChests') this.chestView = o.userData.brChests as BrChestView;
      if (o.name === 'brShards') {
        this.shardView = o.userData.brShards as BrShardView;
        // shard world positions are recovered from the instanced matrices
        const im = this.shardView.mesh;
        for (let i = 0; i < this.shardView.count; i++) {
          im.getMatrixAt(i, this._m);
          this._p.setFromMatrixPosition(this._m);
          this.shardPos.push(this._p.clone());
          this.shardVel.push(new THREE.Vector3());
          this.shardTaken.push(false);
        }
      }
    });

    this.buildZoneVisual();
    host.announce('BATTLE ROYALE — DEPLOYING FROM SKY BUNDLE', '#54e0a0');
  }

  /** Late joiner (mid-match drop-in): fast descent onto a free-ish drop point. */
  onLateJoin(p: Player): void {
    const pts = this.host.mapResult.dropPoints ?? [];
    if (!pts.length) return;
    // Prefer drop points nobody has claimed yet (battleDrop >= 0 = in use).
    const used = new Set<number>();
    for (const q of this.host.players) if (q.battleDrop >= 0) used.add(q.battleDrop);
    const free = pts.map((_, i) => i).filter((i) => !used.has(i));
    const pickFrom = (cands: number[]): number =>
      cands.length ? cands[Math.floor(Math.random() * cands.length)] : Math.floor(Math.random() * pts.length);
    let idx: number;
    if (this.host.brTeams === true) {
      // team royale drop-ins land toward their own half
      const half = (i: number) => (pts[i].pos[2] < this.zone.cz) === (p.team !== 1);
      const pool = free.filter(half);
      idx = pickFrom(pool.length ? pool : free);
    } else {
      idx = pickFrom(free);
    }
    const pt = pts[idx];
    p.battleDrop = idx;
    p.battleRes = 10;
    const jx = Math.random() * 10 - 5;
    const jz = Math.random() * 10 - 5;
    const jy = Math.random() * 6 - 3;
    const ax = this.bundle.x + jx;
    const ay = this.bundle.y + jy;
    const az = this.bundle.z + jz;
    this.drops.set(p.id, {
      t: 0, dur: 7,
      ax, ay, az,
      bx: pt.pos[0], by: pt.pos[1] + 0.4, bz: pt.pos[2],
      sway: Math.random() * 6, landed: false,
    });
    p.position.set(ax, ay, az);
    p.prevPosition.copy(p.position);
    p.velocity.set(0, -8, 0);
    p.grounded = false;
    p.noRespawn = true;
    this.totalPlayers++;
    this.host.announce(`${p.name} dropped in`, '#ffd27a');
  }

  blocksControl(p: Player): boolean {
    const d = this.drops.get(p.id);
    return !!d && !d.landed;
  }

  private buildZoneVisual(): void {
    const sc = this.host.mapResult.scale || 1;
    const r0 = this.zone.nr * sc;
    const mk = (radius: number, color: number, opacity: number, tag: string) => {
      const m = new THREE.Mesh(
        new THREE.RingGeometry(radius * 0.985, radius, 64),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }),
      );
      m.rotation.x = -Math.PI / 2;
      m.position.y = 0.6;
      m.userData.brZone = tag;
      m.userData.brBase = radius;
      this.host.scene.add(m);
      this.zoneMeshes.push(m);
      return m;
    };
    mk(r0 * 1.22, 0xff5f5f, 0.14, 'outer'); // danger rim just outside the safe circle
    mk(r0, 0x54e0a0, 0.24, 'inner'); // safe circle edge
    const wall = new THREE.Mesh(
      new THREE.CylinderGeometry(r0, r0, 140, 48, 1, true),
      new THREE.MeshBasicMaterial({ color: 0x54e0a0, transparent: true, opacity: 0.06, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
    );
    wall.position.y = 70;
    wall.userData.brZone = 'wall';
    wall.userData.brBase = r0;
    this.host.scene.add(wall);
    this.zoneMeshes.push(wall);
  }

  private syncZoneMeshes(): void {
    const sc = this.host.mapResult.scale || 1;
    const r = this.zone.nr * sc;
    for (const m of this.zoneMeshes) {
      const base = (m.userData.brBase as number) || 1;
      const k = r / base;
      m.scale.set(k, 1, k);
      m.position.x = this.zone.cx * sc;
      m.position.z = this.zone.cz * sc;
    }
  }

  update(dt: number, time: number): void {
    const host = this.host;
    // ---- descent rails
    for (const [id, d] of this.drops) {
      if (d.landed) continue;
      const p = host.players.find((pl) => pl.id === id);
      if (!p || !p.alive) continue;
      d.t += dt / d.dur;
      const t = Math.min(1, d.t);
      // bundle descent: everyone falls together above the arena centre for the
      // first half, then fans out horizontally to their landing spots.
      const st = t * t * (3 - 2 * t); // smoothstep vertical progress
      const spreadT = THREE.MathUtils.clamp((t - 0.42) / 0.58, 0, 1);
      const se = spreadT * spreadT * (3 - 2 * spreadT);
      const swayAmp = 3.0 * (1 - t);
      const px = d.ax + (d.bx - d.ax) * se + Math.sin(time * 1.3 + d.sway) * swayAmp;
      const pz = d.az + (d.bz - d.az) * se + Math.cos(time * 1.1 + d.sway * 1.3) * swayAmp * 0.7;
      const py = d.ay + (d.by - d.ay) * st + Math.sin(t * Math.PI) * -6; // dip mid-flight
      const speed = 14;
      p.velocity.set((px - p.prevPosition.x) / Math.max(dt, 0.001), (py - p.prevPosition.y) / Math.max(dt, 0.001), (pz - p.prevPosition.z) / Math.max(dt, 0.001));
      if (p.velocity.length() > speed * 1.6) p.velocity.setLength(speed * 1.6);
      p.prevPosition.copy(p.position);
      p.position.set(px, py, pz);
      p.modelYaw = Math.atan2(-(d.bx - px), -(d.bz - pz)) + Math.PI;
      p.grounded = false;
      if (t >= 1) {
        d.landed = true;
        p.position.set(d.bx, d.by + 0.9, d.bz);
        p.prevPosition.copy(p.position);
        p.velocity.set(0, 0, 0);
        p.grounded = true;
        host.effects.burst(p.position, 0xcfe8b0, { count: 16, speed: 3, size: 0.1, life: 0.5 });
        host.audio.respawn();
        if (p.isLocal) host.announce('DEPLOYED — FIND A CHEST', '#54e0a0');
      }
    }

    // ---- resource shards: magnet gather + walk-over pickup
    if (this.shardView) {
      const im = this.shardView.mesh;
      let dirty = false;
      for (const p of host.players) {
        if (!p.alive) continue;
        const chest = p.getChestPosition(this._v);
        const gatherR = p.isBot ? 10 : 30;
        const magnetOn = p.isBot ? true : true; // bots auto-scoop nearby shards
        for (let i = 0; i < this.shardPos.length; i++) {
          if (this.shardTaken[i]) continue;
          const s = this.shardPos[i];
          const dx = chest.x - s.x;
          const dy = chest.y - s.y;
          const dz = chest.z - s.z;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < 2.6) {
            this.collectShard(i, p);
            dirty = true;
            continue;
          }
          if (magnetOn && d2 < gatherR * gatherR) {
            const d = Math.sqrt(d2) || 0.001;
            const pull = p.isBot ? 26 : 34;
            this.shardVel[i].set((dx / d) * pull, (dy / d) * pull + 2, (dz / d) * pull);
            s.addScaledVector(this.shardVel[i], dt);
            this._e.set(time * 2 + i, i, 0);
            this._q.setFromEuler(this._e);
            const sc = 1 + Math.sin(time * 3 + i) * 0.15;
            this._s.setScalar(sc);
            this._p.copy(s);
            this._m.compose(this._p, this._q, this._s);
            im.setMatrixAt(i, this._m);
            dirty = true;
          }
        }
      }
      if (dirty) im.instanceMatrix.needsUpdate = true;
    }

    // ---- bots crack open supply caches they bump into, then vacuum up the loot
    for (const p of host.players) {
      if (!p.isBot || !p.alive || this.blocksControl(p)) continue;
      const ci = this.nearestChest(p, 2.4);
      if (ci >= 0) {
        this.damageChest(ci, 40, p);
        continue;
      }
      const li = this.nearestLoot(p, 2.8);
      if (li >= 0) this.pickupLoot(li, p);
    }

    // ---- chest hit cooldowns
    for (let i = 0; i < this.chestCd.length; i++) {
      if (this.chestCd[i] > 0) this.chestCd[i] -= dt;
    }

    // ---- ground loot: scatter physics, 30s despawn, instanced render sync
    this.updateLoot(dt, time);

    // ---- tactical pings: ttl + beacon sync
    this.updatePings(dt);

    // ---- thrown bombs: arc, rest on ground, fuse → explosion
    this.updateBombs(dt);

    // ---- bot waypoints cache (chests + loot) for BotController navigation
    this.botPointsT -= dt;
    if (this.botPointsT <= 0) {
      this.botPointsT = 0.6;
      this.botPointsCache = this.collectBotPoints();
    }

    // ---- zone shrink: 45s cycles, first 7s of each cycle lerps to the next circle
    this.zone.t += dt;
    const CYCLE = 45;
    const SHRINK = 7;
    const bounds = host.mapResult.bounds;
    const mapCX = (bounds.minX + bounds.maxX) / 2;
    const mapCZ = (bounds.minZ + bounds.maxZ) / 2;
    const cycle = Math.floor(this.zone.t / CYCLE);
    const ct = this.zone.t % CYCLE;
    const targetR = Math.max(14, this.zone.r * Math.pow(0.68, cycle));
    const drift = Math.min(60, this.zone.r * 0.16);
    const targetCX = mapCX + Math.sin(cycle * 2.4) * drift;
    const targetCZ = mapCZ + Math.cos(cycle * 1.9) * drift;
    if (ct < SHRINK && (this.zone.nr > targetR + 0.5 || Math.hypot(this.zone.cx - targetCX, this.zone.cz - targetCZ) > 0.5)) {
      const k = Math.min(1, dt / SHRINK * 1.4);
      this.zone.cx += (targetCX - this.zone.cx) * k;
      this.zone.cz += (targetCZ - this.zone.cz) * k;
      this.zone.nr += (targetR - this.zone.nr) * k;
      if (ct + dt >= SHRINK && this.zone.phase !== cycle) {
        this.zone.phase = cycle;
        host.announce('ZONE SHRINKING', '#ff8a7a');
        host.audio.countdown(true);
      }
    }
    this.syncZoneMeshes();

    // zone damage: outside the circle takes escalating damage
    const sc = host.mapResult.scale || 1;
    const dmgR = this.zone.nr * sc;
    const dmg = 2.5 + cycle * 1.5;
    for (const p of host.players) {
      if (!p.alive || this.blocksControl(p)) continue;
      const dx = p.position.x - this.zone.cx * (this.host.mapResult.scale || 1);
      const dz = p.position.z - this.zone.cz * (this.host.mapResult.scale || 1);
      if (Math.hypot(dx, dz) > dmgR) {
        host.damagePlayer?.(p, dmg * dt, 'ZONE', p.position);
      }
    }

    // alive count → hudNote + early win is handled by Match.checkVictory
    let alive = 0;
    for (const p of host.players) if (p.alive) alive++;
    const local = host.local;
    this.hudNote = `ALIVE ${alive}  ·  RES ${Math.floor(local.battleRes)}  ·  [${BR_BUILD_DEFS[local.battleBuild % 3].label} ${BR_BUILD_DEFS[local.battleBuild % 3].cost}]`;
    host.score[0] = local.battleRes;
    host.score[1] = alive;
  }

  private collectShard(i: number, p: Player): void {
    if (this.shardTaken[i]) return;
    this.shardTaken[i] = true;
    p.battleRes += 1;
    p.stats.magnetOps += 0.2;
    if (this.shardView) {
      this.shardView.mesh.setMatrixAt(i, this.zeroMat);
      this.shardView.mesh.instanceMatrix.needsUpdate = true;
    }
    if (p.isLocal && p.battleRes % 25 === 0) {
      this.host.announce(`RESOURCES ${Math.floor(p.battleRes)}`, '#9be8ff');
    }
  }

  /** Context interact: pick up ground loot first, then place a build piece. */
  tryInteract(p: Player): boolean {
    if (!p.alive || this.blocksControl(p)) return false;
    const li = this.nearestLoot(p, 2.5);
    if (li >= 0 && this.pickupLoot(li, p)) return true;
    return this.tryBuild(p);
  }

  cycleBuild(p: Player): void {
    p.battleBuild = (p.battleBuild + 1) % 3;
    const def = BR_BUILD_DEFS[p.battleBuild];
    if (p.isLocal) this.host.announce(`BUILD — ${def.label} (${def.cost} RES)`, '#9be8ff');
  }

  private nearestChest(p: Player, maxDist: number): number {
    const chests = this.host.mapResult.chests ?? [];
    const c = p.getChestPosition(this._v);
    let best = -1;
    let bestD = maxDist;
    for (let i = 0; i < chests.length; i++) {
      if (this.opened.has(i)) continue;
      const ch = chests[i];
      const d = Math.hypot(ch[0] - c.x, ch[1] - c.y, ch[2] - c.z);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  /** Approximate shot ray vs unopened chests (hitscan weapons + general coverage). */
  onShotRay(p: Player, weapon: WeaponId): void {
    // WEAPONS mixes legacy flat defs and WEAPON 2.0 equip defs (stats under .ranged/.melee)
    const def = WEAPONS[weapon as keyof typeof WEAPONS] as
      | { range?: number; damage?: number; kind?: string; ranged?: { range?: number; damage?: number }; melee?: { range?: number; damage?: number } }
      | undefined;
    if (!def) return;
    const chests = this.host.mapResult.chests ?? [];
    if (!chests.length) return;
    const rr = def?.ranged ?? def;
    // melee / melee-range weapons crack a chest on contact instead of firing a ray
    if (!rr || (rr.range ?? 0) < 6) {
      const c = p.getChestPosition(this._v);
      let best = -1;
      let bestD = 3.6;
      for (let i = 0; i < chests.length; i++) {
        if (this.opened.has(i)) continue;
        const ch = chests[i];
        const d = Math.hypot(ch[0] - c.x, ch[1] - c.y, ch[2] - c.z);
        if (d < bestD) { bestD = d; best = i; }
      }
      if (best >= 0) this.damageChest(best, 16, p);
      return;
    }
    const eye = p.getEyePosition(this.rayOrigin);
    const dir = p.forward;
    const range = Math.min(120, rr.range ?? 60);
    for (let i = 0; i < chests.length; i++) {
      if (this.opened.has(i)) continue;
      const c = chests[i];
      const dx = c[0] - eye.x;
      const dy = c[1] - eye.y;
      const dz = c[2] - eye.z;
      const t = dx * dir.x + dy * dir.y + dz * dir.z;
      if (t < 0 || t > range) continue;
      const px = eye.x + dir.x * t;
      const py = eye.y + dir.y * t;
      const pz = eye.z + dir.z * t;
      const ddx = c[0] - px;
      const ddy = c[1] - py;
      const ddz = c[2] - pz;
      if (ddx * ddx + ddy * ddy + ddz * ddz < 4.5) {
        this.damageChest(i, Math.max(14, (rr.damage ?? 10) * 1.1), p);
        return;
      }
    }
  }

  /** A live projectile passed near a chest — crack it (rate-limited per chest). */
  onProjectileNear(pos: THREE.Vector3, owner: Player): void {
    const chests = this.host.mapResult.chests ?? [];
    for (let i = 0; i < chests.length; i++) {
      if (this.opened.has(i) || this.chestCd[i] > 0) continue;
      const c = chests[i];
      const dx = c[0] - pos.x;
      const dy = c[1] - pos.y;
      const dz = c[2] - pos.z;
      if (dx * dx + dy * dy + dz * dz < 5.2) {
        this.damageChest(i, 30, owner);
        return;
      }
    }
  }

  /** Apply damage to a supply cache; it breaks open and scatters loot at 0 HP. */
  private damageChest(idx: number, amount: number, p: Player): void {
    if (this.opened.has(idx) || idx < 0 || idx >= this.chestHp.length) return;
    if (this.chestCd[idx] > 0) return;
    this.chestCd[idx] = 0.22;
    this.chestHp[idx] -= amount;
    const c = (this.host.mapResult.chests ?? [])[idx];
    if (c) {
      this.host.effects.burst(new THREE.Vector3(c[0], c[1] + 0.8, c[2]), 0xff9a3c, { count: 6, speed: 3, size: 0.09, life: 0.3 });
    }
    if (this.chestHp[idx] <= 0) this.openChest(idx, p);
  }

  private openChest(idx: number, p: Player): void {
    this.opened.add(idx);
    const chests = this.host.mapResult.chests ?? [];
    const pos = chests[idx];
    if (pos && this.chestView) {
      const { body, lid, glow } = this.chestView;
      body.setMatrixAt(idx, this.zeroMat);
      lid.setMatrixAt(idx, this.zeroMat);
      glow.setMatrixAt(idx, this.zeroMat);
      body.instanceMatrix.needsUpdate = true;
      lid.instanceMatrix.needsUpdate = true;
      glow.instanceMatrix.needsUpdate = true;
    }
    const host = this.host;
    const at = new THREE.Vector3(pos?.[0] ?? 0, (pos?.[1] ?? 0) + 0.8, pos?.[2] ?? 0);
    host.effects.burst(at, 0xffd27a, { count: 26, speed: 5, size: 0.12, life: 0.7 });
    host.audio.land();
    // loot scatter: one weapon cache + a chance of a consumable, dropped physically
    if (pos) {
      this.spawnWeaponLoot(pos[0], pos[1] + 0.4, pos[2], pos[1] - 0.2);
      if (Math.random() < 0.42) this.spawnItemLoot(pos[0], pos[1] + 0.4, pos[2], pos[1] - 0.2);
      if (Math.random() < 0.18) this.spawnItemLoot(pos[0], pos[1] + 0.4, pos[2], pos[1] - 0.2);
    }
    p.battleRes += 15;
    p.addAbility(35);
    if (p.isLocal) host.announce(`${p.name} cracked a supply cache`, '#ffd27a');
  }

  // ------------------------------------------------------------------ loot

  private rarityOf(weapon: string): number {
    return BR_WEAPON_RARITY[weapon] ?? 1;
  }

  private spawnWeaponLoot(x: number, y: number, z: number, restY: number): void {
    const wid = BR_CHEST_WEAPONS[Math.floor(Math.random() * BR_CHEST_WEAPONS.length)] as WeaponId;
    this.pushLoot({
      id: this.lootNextId++,
      kind: 0,
      weapon: wid,
      item: '',
      rarity: this.rarityOf(wid),
      x, y, z,
      vx: (Math.random() - 0.5) * 7,
      vy: 4 + Math.random() * 4,
      vz: (Math.random() - 0.5) * 7,
      age: 0,
      restY,
      settled: false,
    });
  }

  private spawnItemLoot(x: number, y: number, z: number, restY: number, kind?: BrItemKind): void {
    const k = kind ?? (['medkit', 'shield', 'bomb'] as BrItemKind[])[Math.floor(Math.random() * 3)];
    this.pushLoot({
      id: this.lootNextId++,
      kind: 1,
      weapon: '',
      item: k,
      rarity: 1,
      x, y, z,
      vx: (Math.random() - 0.5) * 6,
      vy: 3.5 + Math.random() * 3.5,
      vz: (Math.random() - 0.5) * 6,
      age: 0,
      restY,
      settled: false,
    });
  }

  private pushLoot(l: BrLoot): void {
    if (this.loot.length >= 240) {
      // evict the oldest entry to keep the instanced mesh bounded
      let mi = 0;
      for (let i = 1; i < this.loot.length; i++) if (this.loot[i].id < this.loot[mi].id) mi = i;
      this.loot.splice(mi, 1);
    }
    this.loot.push(l);
  }

  private nearestLoot(p: Player, maxDist: number): number {
    const c = p.getChestPosition(this._v);
    let best = -1;
    let bestD = maxDist;
    for (let i = 0; i < this.loot.length; i++) {
      const l = this.loot[i];
      const dx = l.x - c.x;
      const dy = l.y - c.y;
      const dz = l.z - c.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  private isMeleeWeapon(w: WeaponId | string): boolean {
    return w === 'blade' || w === 'gauntlets';
  }

  /** Pick up a ground loot entry for player p. Returns false when the bag is full (item) etc. */
  private pickupLoot(i: number, p: Player): boolean {
    const l = this.loot[i];
    if (!l) return false;
    if (l.kind === 0) {
      this.pickupWeapon(p, l);
    } else {
      if (!this.addToBag(p, l.item as BrItemKind)) {
        if (p.isLocal) this.host.announce('BAG FULL — DROP SOMETHING FIRST', '#ff8a7a');
        return false;
      }
      if (p.isLocal) this.host.announce(`${BR_ITEM_NAMES[l.item as BrItemKind]} PICKED UP`, `#${BR_ITEM_COLORS[l.item as BrItemKind].toString(16).padStart(6, '0')}`);
    }
    this.loot.splice(i, 1);
    this.host.effects.burst(this._p.set(l.x, l.y + 0.4, l.z), l.kind === 0 ? BR_RARITY_COLORS[l.rarity] : BR_ITEM_COLORS[l.item as BrItemKind], { count: 10, speed: 3, size: 0.1, life: 0.4 });
    return true;
  }

  private pickupWeapon(p: Player, l: BrLoot): void {
    const wid = l.weapon as WeaponId;
    // fill the first melee slot; when both slots hold real weapons, swap out the sub
    let slot: 0 | 1;
    if (this.isMeleeWeapon(p.weapon)) slot = 0;
    else if (this.isMeleeWeapon(p.secondary)) slot = 1;
    else slot = 1;
    if (slot === 1 && !this.isMeleeWeapon(p.secondary)) {
      // drop the replaced weapon at the player's feet so it isn't lost
      const old = p.secondary as WeaponId;
      this.pushLoot({
        id: this.lootNextId++,
        kind: 0,
        weapon: old,
        item: '',
        rarity: this.rarityOf(old),
        x: p.position.x + (Math.random() - 0.5) * 1.4,
        y: p.position.y + 0.6,
        z: p.position.z + (Math.random() - 0.5) * 1.4,
        vx: (Math.random() - 0.5) * 3,
        vy: 2.5,
        vz: (Math.random() - 0.5) * 3,
        age: 0,
        restY: p.position.y + 0.35,
        settled: false,
      });
    }
    this.host.grantWeapon?.(p, wid, slot);
    const name = WEAPONS[wid as keyof typeof WEAPONS]?.name ?? String(wid);
    const rn = BR_RARITY_NAMES[Math.max(0, Math.min(3, l.rarity))];
    if (p.isLocal) this.host.announce(`${name} — ${rn}`, `#${BR_RARITY_COLORS[Math.max(0, Math.min(3, l.rarity))].toString(16).padStart(6, '0')}`);
  }

  /** Add an item to the 2-slot bag (stacks same kind up to 3). False when full. */
  private addToBag(p: Player, kind: BrItemKind): boolean {
    for (const s of p.battleBag) {
      if (s && s.k === kind && s.n < 3) {
        s.n++;
        return true;
      }
    }
    const empty = p.battleBag.findIndex((s) => s === null);
    if (empty < 0) return false;
    p.battleBag[empty] = { k: kind, n: 1 };
    return true;
  }

  // ------------------------------------------------------------------ items

  useItem(p: Player, slot: number): void {
    if (!p.alive || this.blocksControl(p)) return;
    const s = p.battleBag[slot];
    if (!s || s.n <= 0) return;
    const host = this.host;
    if (s.k === 'medkit') {
      if (p.health >= p.maxHealth - 0.5) {
        if (p.isLocal) host.announce('HP ALREADY FULL', '#9bf6ff');
        return;
      }
      p.health = Math.min(p.maxHealth, p.health + 50);
      if (p.isLocal) host.audio.respawn();
    } else if (s.k === 'shield') {
      p.battleShield = Math.min(100, p.battleShield + 50);
      host.effects.ring(p.chestPosition, 0x6fb8ff, 2, 0.4);
    } else if (s.k === 'bomb') {
      this.throwBomb(p);
    }
    s.n--;
    if (s.n <= 0) p.battleBag[slot] = null;
    if (p.isLocal) host.announce(`${BR_ITEM_NAMES[s.k]} USED`, `#${BR_ITEM_COLORS[s.k].toString(16).padStart(6, '0')}`);
  }

  dropItem(p: Player, slot: number): void {
    if (!p.alive || this.blocksControl(p)) return;
    const s = p.battleBag[slot];
    if (!s || s.n <= 0) return;
    const n = s.n;
    p.battleBag[slot] = null;
    for (let i = 0; i < Math.min(n, 3); i++) {
      this.spawnItemLoot(
        p.position.x + (Math.random() - 0.5) * 2,
        p.position.y + 0.8,
        p.position.z + (Math.random() - 0.5) * 2,
        p.position.y + 0.35,
        s.k,
      );
    }
    if (p.isLocal) this.host.announce(`${BR_ITEM_NAMES[s.k]} DROPPED`, '#9bf6ff');
  }

  private throwBomb(p: Player): void {
    const host = this.host;
    const chest = p.getChestPosition(this._v);
    const dir = p.forward;
    const mesh = new THREE.Mesh(this.bombGeo, this.bombMat);
    mesh.castShadow = true;
    host.scene.add(mesh);
    this.bombs.push({
      x: chest.x + dir.x * 0.7,
      y: chest.y + 0.3,
      z: chest.z + dir.z * 0.7,
      vx: dir.x * 16,
      vy: 4.5 + dir.y * 8,
      vz: dir.z * 16,
      fuse: BR_BOMB_FUSE,
      owner: p.id,
      mesh,
    });
    host.effects.burst(chest, 0xffb02e, { count: 8, speed: 3, size: 0.1, life: 0.3 });
  }

  // ------------------------------------------------------------------ pings

  placePing(p: Player): void {
    if (!p.alive || this.blocksControl(p)) return;
    const host = this.host;
    const eye = p.getEyePosition(this.rayOrigin);
    const dir = p.forward;
    const hit = host.physics.raycast(eye, dir, 70, p.collider);
    const px = hit ? hit.point.x : eye.x + dir.x * 30;
    const pz = hit ? hit.point.z : eye.z + dir.z * 30;
    // snap to the ground under the aim point
    const down = this._v.set(px, (hit ? hit.point.y : eye.y) + 4, pz);
    const gh = host.physics.raycast(down, this._v2.set(0, -1, 0), 40, null);
    const gy = gh ? gh.point.y : (hit ? hit.point.y : eye.y - 1);
    this.pings.push({
      x: px,
      y: gy,
      z: pz,
      team: p.team,
      by: p.netKey ?? `bot:${p.id}`,
      left: BR_PING_TTL,
    });
    if (this.pings.length > BR_PING_MAX) this.pings.shift();
    if (p.isLocal) host.announce('PING SET', '#9be8ff');
  }

  // ------------------------------------------------------------------ update helpers

  private updateLoot(dt: number, time: number): void {
    const host = this.host;
    for (let i = this.loot.length - 1; i >= 0; i--) {
      const l = this.loot[i];
      l.age += dt;
      if (l.age >= BR_LOOT_DESPAWN) {
        this.loot.splice(i, 1);
        continue;
      }
      if (!l.settled) {
        l.vy -= 22 * dt;
        l.x += l.vx * dt;
        l.y += l.vy * dt;
        l.z += l.vz * dt;
        const drag = Math.max(0, 1 - 2.4 * dt);
        l.vx *= drag;
        l.vz *= drag;
        if (l.y <= l.restY) {
          l.y = l.restY;
          if (l.vy < -2.5) l.vy = -l.vy * 0.32;
          else {
            l.vy = 0;
            l.settled = true;
          }
        }
      }
    }
    void time;
    // ---- instanced render sync
    if (!this.loot.length) {
      if (this.lootMesh) this.lootMesh.count = 0;
      return;
    }
    this.ensureLootMesh();
    const im = this.lootMesh!;
    const n = Math.min(this.loot.length, this.lootCap);
    im.count = n;
    for (let i = 0; i < n; i++) {
      const l = this.loot[i];
      const bob = l.settled ? Math.sin(time * 2.4 + l.id * 1.7) * 0.12 : 0;
      const sc = (l.kind === 0 ? 0.85 + l.rarity * 0.18 : 0.72) * (1 + Math.sin(time * 3 + l.id) * 0.08);
      this._e.set(0, time * (l.settled ? 0.8 : 3) + l.id, l.settled ? 0 : time * 2);
      this._q.setFromEuler(this._e);
      this._s.setScalar(sc);
      this._p.set(l.x, l.y + 0.42 + bob, l.z);
      this._m.compose(this._p, this._q, this._s);
      im.setMatrixAt(i, this._m);
      const col = l.kind === 0 ? BR_RARITY_COLORS[Math.max(0, Math.min(3, l.rarity))] : BR_ITEM_COLORS[l.item as BrItemKind];
      im.setColorAt(i, this._c.setHex(col));
    }
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    void host;
  }

  private ensureLootMesh(): void {
    if (this.lootMesh) return;
    const geo = new THREE.OctahedronGeometry(0.34, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.45, emissive: 0x222630, emissiveIntensity: 0.7 });
    const im = new THREE.InstancedMesh(geo, mat, 256);
    im.count = 0;
    im.frustumCulled = false;
    im.userData.mbDynamic = true;
    this.host.scene.add(im);
    this.lootMesh = im;
    this.lootCap = 256;
  }

  private updatePings(dt: number): void {
    for (let i = this.pings.length - 1; i >= 0; i--) {
      this.pings[i].left -= dt;
      if (this.pings[i].left <= 0) this.pings.splice(i, 1);
    }
    // pooled beacon meshes
    while (this.pingPool.length < this.pings.length) {
      const m = new THREE.Mesh(
        new THREE.CylinderGeometry(0.3, 0.55, 34, 10, 1, true),
        new THREE.MeshBasicMaterial({ color: 0x2fe6ff, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
      );
      m.position.y = 17;
      this.pingGroup.add(m);
      this.pingPool.push(m);
    }
    for (let i = 0; i < this.pingPool.length; i++) {
      const m = this.pingPool[i];
      const pg = this.pings[i];
      m.visible = !!pg;
      if (!pg) continue;
      m.position.set(pg.x, pg.y + 17, pg.z);
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.color.setHex(pg.team === 0 ? 0x2fe6ff : 0xffa42e);
      mat.opacity = 0.16 + 0.14 * Math.sin(this.host.elapsed * 6 + i) + Math.min(0.2, pg.left * 0.02);
      const fade = Math.min(1, pg.left / 2);
      m.scale.set(fade, 1, fade);
    }
  }

  private updateBombs(dt: number): void {
    const host = this.host;
    const down = this._v2.set(0, -1, 0);
    for (let i = this.bombs.length - 1; i >= 0; i--) {
      const b = this.bombs[i];
      b.fuse -= dt;
      if (b.fuse <= 0) {
        this.explodeBomb(b);
        host.scene.remove(b.mesh);
        this.bombs.splice(i, 1);
        continue;
      }
      b.vy -= 22 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.z += b.vz * dt;
      const drag = Math.max(0, 1 - 0.6 * dt);
      b.vx *= drag;
      b.vz *= drag;
      // rest on terrain
      this.rayOrigin.set(b.x, b.y + 0.4, b.z);
      const gh = host.physics.raycast(this.rayOrigin, down, 3.2, null);
      if (gh && b.y <= gh.point.y + 0.32) {
        b.y = gh.point.y + 0.32;
        if (Math.abs(b.vy) > 2) b.vy = -b.vy * 0.3;
        else {
          b.vy = 0;
          b.vx *= 0.6;
          b.vz *= 0.6;
        }
      }
      b.mesh.position.set(b.x, b.y, b.z);
      const blink = b.fuse < 0.5 ? (Math.sin(host.elapsed * 30) > 0 ? 1 : 0.25) : 0.7;
      this.bombMat.emissiveIntensity = blink;
    }
  }

  private explodeBomb(b: BrBomb): void {
    const host = this.host;
    const owner = host.players.find((p) => p.id === b.owner) ?? null;
    const R = 6.5;
    host.effects.burst(new THREE.Vector3(b.x, b.y + 0.4, b.z), 0xffa040, { count: 42, speed: 11, size: 0.2, life: 0.8 });
    host.effects.ring(new THREE.Vector3(b.x, b.y + 0.3, b.z), 0xff7030, R, 0.5);
    host.boom?.(b.x, b.y + 0.5, b.z, 0xff7030, R);
    host.audio.land();
    for (const p of host.players) {
      if (!p.alive || p.id === b.owner) continue;
      const d = Math.hypot(p.position.x - b.x, p.position.z - b.z);
      if (d > R || Math.abs(p.position.y - b.y) > 7) continue;
      const fall = 1 - d / R;
      const dmg = 30 + 80 * fall;
      const pt = p.chestPosition.clone();
      host.damagePlayer?.(p, dmg, 'FRAG BOMB', pt);
      // knockback
      const kx = (p.position.x - b.x) / Math.max(0.5, d);
      const kz = (p.position.z - b.z) / Math.max(0.5, d);
      p.velocity.x += kx * fall * 12;
      p.velocity.z += kz * fall * 12;
      p.velocity.y += 4 + fall * 5;
      p.grounded = false;
    }
  }

  // ------------------------------------------------------------------ snapshot / hud helpers

  getLootState(): import('../../shared/net').NetLootState[] | null {
    if (!this.loot.length) return null;
    return this.loot.map((l) => ({
      i: l.id,
      k: l.kind,
      w: l.kind === 0 ? l.weapon : undefined,
      it: l.kind === 1 ? BR_ITEM_KINDS.indexOf(l.item as BrItemKind) : undefined,
      r: l.rarity,
      x: l.x,
      y: l.y,
      z: l.z,
    }));
  }

  getPingState(): import('../../shared/net').NetBrPing[] | null {
    if (!this.pings.length) return null;
    return this.pings.map((p) => ({ x: p.x, y: p.y, z: p.z, t: p.team, by: p.by, left: p.left }));
  }

  getBombState(): import('../../shared/net').NetBrBomb[] | null {
    if (!this.bombs.length) return null;
    return this.bombs.map((b) => ({ x: b.x, y: b.y, z: b.z, vx: b.vx, vy: b.vy, vz: b.vz, left: b.fuse }));
  }

  getZoneState(): { cx: number; cz: number; r: number } | null {
    const sc = this.host.mapResult.scale || 1;
    return { cx: this.zone.cx * sc, cz: this.zone.cz * sc, r: this.zone.nr * sc };
  }

  getLootPrompt(p: Player): string | null {
    const i = this.nearestLoot(p, 2.6);
    if (i >= 0) {
      const l = this.loot[i];
      if (l.kind === 0) {
        const name = WEAPONS[l.weapon as keyof typeof WEAPONS]?.name ?? String(l.weapon);
        return `${name} · ${BR_RARITY_NAMES[Math.max(0, Math.min(3, l.rarity))]}`;
      }
      return `${BR_ITEM_NAMES[l.item as BrItemKind]}${l.item === 'medkit' ? ' +50' : l.item === 'shield' ? ' +50' : ''}`;
    }
    // no ground loot in reach — hint when an unopened cache is roughly in front
    const ci = this.nearestChest(p, 16);
    if (ci >= 0) {
      const chests = this.host.mapResult.chests ?? [];
      const c = p.getChestPosition(this._v);
      const eye = p.getEyePosition(this.rayOrigin);
      const ch = chests[ci];
      const dx = ch[0] - eye.x;
      const dy = ch[1] - eye.y;
      const dz = ch[2] - eye.z;
      const len = Math.hypot(dx, dy, dz) || 1;
      const f = p.forward;
      const dot = (dx * f.x + dy * f.y + dz * f.z) / len;
      if (dot > 0.55) return '[LMB] SHOOT TO OPEN CACHE';
    }
    return null;
  }

  getBotPoints(): { x: number; z: number }[] | null {
    return this.botPointsCache;
  }

  private collectBotPoints(): { x: number; z: number }[] | null {
    const pts: { x: number; z: number }[] = [];
    const chests = this.host.mapResult.chests ?? [];
    for (let i = 0; i < chests.length; i++) {
      if (!this.opened.has(i)) pts.push({ x: chests[i][0], z: chests[i][2] });
    }
    for (const l of this.loot) pts.push({ x: l.x, z: l.z });
    return pts.length ? pts.slice(0, 240) : null;
  }

  private tryBuild(p: Player): boolean {
    const def = BR_BUILD_DEFS[p.battleBuild % 3];
    if (p.battleRes < def.cost || p.battleBuilt >= 30 || this.structs.length >= 240) return false;
    const host = this.host;
    const eye = p.getEyePosition(this.rayOrigin);
    const dir = p.forward;
    const hit = host.physics.raycast(eye, dir, 7.5, p.collider);
    if (!hit) return false;
    const pt = hit.point;
    const sc = host.mapResult.scale || 1;
    let cx = pt.x;
    let cy = pt.y;
    let cz = pt.z;
    let rotY = 0;
    if (def.kind === 0) {
      // wall: stand it on the hit face, snapped to 90°
      rotY = Math.round(p.yaw / (Math.PI / 2)) * (Math.PI / 2);
      const n = hit.normal;
      const flat = Math.abs(n.y) < 0.6;
      if (!flat) {
        cx += n.x * (def.d / 2 + 0.05);
        cz += n.z * (def.d / 2 + 0.05);
      }
      cy += def.h / 2 - 0.15;
    } else if (def.kind === 1) {
      cy += def.h / 2 + 0.02;
      rotY = Math.round(p.yaw / (Math.PI / 4)) * (Math.PI / 4);
    } else {
      cy += def.h / 2;
    }
    // don't build inside the player
    if (Math.hypot(cx - p.position.x, cz - p.position.z) < 1.4 && Math.abs(cy - (p.position.y + 1)) < 2.2) return false;
    const hx = (def.w / 2) * sc;
    const hy = (def.h / 2) * sc;
    const hz = (def.d / 2) * sc;
    host.physics.addStaticBox(cx, cy, cz, hx, hy, hz, rotY);
    const mat = new THREE.MeshStandardMaterial({
      color: p.team === 0 ? 0x2fe6ff : 0xffa42e,
      metalness: 0.5, roughness: 0.5, emissive: p.team === 0 ? 0x0a3a44 : 0x3a220a, emissiveIntensity: 0.6,
    });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(def.w * sc, def.h * sc, def.d * sc), mat);
    mesh.position.set(cx, cy, cz);
    mesh.rotation.y = rotY;
    mesh.castShadow = mesh.receiveShadow = true;
    host.scene.add(mesh);
    this.structMeshes.push(mesh);
    this.structs.push({ owner: p.id, x: cx, y: cy, z: cz, rotY, kind: def.kind });
    p.battleRes -= def.cost;
    p.battleBuilt++;
    host.effects.burst(new THREE.Vector3(cx, cy, cz), p.team === 0 ? 0x2fe6ff : 0xffa42e, { count: 12, speed: 3, size: 0.09, life: 0.4 });
    if (p.isLocal) host.announce(`${def.label} BUILT — ${Math.floor(p.battleRes)} RES LEFT`, '#9be8ff');
    return true;
  }

  onKill(_killer: Player | null, victim: Player): void {
    if (victim.battlePlace !== 0) return;
    victim.battlePlace = this.placeCounter--;
    if (victim.isLocal) this.host.announce(`#${victim.battlePlace} PLACE`, '#ff8a7a');
  }

  /** Last survivor gets place 1 (called by Match when the match ends). */
  finalizePlaces(): void {
    for (const p of this.host.players) {
      if (p.battlePlace === 0) p.battlePlace = 1;
    }
  }

  getNetState(): number[] | null {
    const sc = this.host.mapResult.scale || 1;
    const out: number[] = [
      1, // BR marker
      this.zone.cx * sc, this.zone.cz * sc, this.zone.nr * sc,
      this.zone.phase,
      this.opened.size,
      this.structs.length,
      ...[...this.opened],
    ];
    for (const s of this.structs) out.push(s.x, s.y, s.z, s.rotY, s.kind);
    return out;
  }

  dispose(): void {
    for (const m of this.zoneMeshes) {
      m.removeFromParent();
      (m as THREE.Mesh).geometry?.dispose();
      ((m as THREE.Mesh).material as THREE.Material)?.dispose();
    }
    this.zoneMeshes = [];
    for (const m of this.structMeshes) {
      m.removeFromParent();
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    this.structMeshes = [];
    this.drops.clear();
    if (this.lootMesh) {
      this.lootMesh.removeFromParent();
      this.lootMesh.geometry.dispose();
      (this.lootMesh.material as THREE.Material).dispose();
      this.lootMesh = null;
    }
    this.loot.length = 0;
    for (const m of this.pingPool) {
      m.removeFromParent();
      (m.material as THREE.Material).dispose();
    }
    this.pingPool = [];
    this.pings.length = 0;
    this.pingGroup.removeFromParent();
    for (const b of this.bombs) {
      b.mesh.removeFromParent();
    }
    this.bombs.length = 0;
    this.bombGeo.dispose();
    this.bombMat.dispose();
  }
}

export const createMode = (id: ModeId, host: ModeHost): ModeRuntime => {
  switch (id) {
    case 'chase':
      return new ChaseMode(host);
    case 'circuit':
      return new CircuitMode(host);
    case 'convoy':
      return new ConvoyMode(host);
    case 'titan':
      return new TitanMode(host);
    case 'dominion':
      return new DominionMode(host);
    case 'fluxfront':
      return new FluxFrontMode(host);
    case 'free':
      return new FreeMode(host);
    case 'training':
      return new TrainingMode(host);
    case 'sandbox':
      return new SandboxMode(host);
    case 'story':
      return new StoryMode(host);
    case 'rush':
      return new BossRushMode(host);
    case 'survival':
      return new SurvivalMode(host);
    case 'trial':
      return new TrialMode(host);
    case 'base':
      return new BaseHubMode(host);
    case 'city':
      return new CityHubMode(host);
    case 'battleroyale':
      return new BattleroyaleMode(host);
    case 'relay':
    case 'duel':
    case 'mega':
      return new RelayMode(host);
    case 'taiman':
      return new TaimanMode(host);
    default:
      return new RelayMode(host);
  }
};

export { _v as _modeV };

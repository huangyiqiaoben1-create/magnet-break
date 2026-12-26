import * as THREE from 'three';
import type { Difficulty, MagnetMode, MapId, ModeId } from '../../shared/types';
import { DIFFICULTY_INFO, STORY_BOT_INFO } from '../../shared/constants';
import { WEAPONS } from '../../shared/gameData';
import { isSubId } from '../../shared/weapons';
import { arsenalProfile } from '../../shared/weaponProfiles';
import type { Player } from '../player/Player';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { MagneticObject } from '../magnet/MagneticObject';
import type { ConvoyBotState, FluxBotState, TitanBotState } from '../modes/ModeLogic';
import { ENEMY_ARCHETYPES, type EnemyArchetype, type EnemyArchetypeInfo } from '../../shared/enemies';

export interface BotContext {
  physics: PhysicsWorld;
  players: Player[];
  local: Player;
  time: number;
  modeId: ModeId;
  mapId: MapId;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  killY: number;
  core: MagneticObject | null;
  coreSpawn: [number, number, number] | null;
  orb?: { x: number; y: number; z: number } | null;
  /** FIELD DOMINION zone summaries (owner: -1 neutral, 0/1 team). */
  dom?: { x: number; z: number; r: number; owner: number }[] | null;
  /** Mode-driven objective object (CONVOY CORE / TITAN) that bots may magnetize. */
  modeObj?: MagneticObject | null;
  convoy?: ConvoyBotState | null;
  titan?: TitanBotState | null;
  /** FLUX FRONT: field node summaries (owner -1 neutral, 0/1 team). */
  flux?: FluxBotState[] | null;
  /** BATTLE ROYALE: chest/loot waypoints bots path toward when not fighting. */
  brPoints?: { x: number; z: number }[] | null;
  /** Continuous rail paths on custom stages — bots treat them as rideable
   *  transit (movement sim boards them automatically). */
  railPaths?: { pts: [number, number, number][] }[] | null;
  isEnemy(a: Player, b: Player): boolean;
  getTetherState(id: number): { active: boolean; attached: boolean };
}

export interface BotOutput {
  moveX: number;
  moveY: number;
  jump: boolean;
  dash: boolean;
  slide: boolean;
  fireHeld: boolean;
  firePressed: boolean;
  altPressed: boolean;
  reloadPressed: boolean;
  magnetActive: boolean;
  magnetTarget: MagneticObject | null;
  magnetMode: MagnetMode;
  useAbility: boolean;
  aiming: boolean;
}

export interface BotOptions {
  passive: boolean;
  mover: boolean;
  seat: number;
  /** ZERO CURRENT hostile-machine archetype (story / rush / survival). */
  archetype?: EnemyArchetype;
  /** ZERO CURRENT: use campaign-tuned stats (STORY_BOT_INFO) instead of versus difficulty. */
  storyBot?: boolean;
}

type DifficultyInfo = {
  label: string;
  reaction: number;
  aimError: number;
  fireDiscipline: number;
  magnetUse: number;
  abilityUse: number;
  moveSpeed: number;
  /** 0..1 — focus-fire target sharing + personal spacing vs teammates. */
  coordination: number;
};

const PREF_RANGE: Record<string, [number, number]> = {
  coil: [9, 16],
  pulse: [10, 17],
  arc: [10, 16],
  rail: [16, 28],
  scrap: [5, 9],
  tether: [6, 11],
  anchor: [9, 15],
  hammer: [2, 5],
  prism: [8, 16],
  mortar: [12, 26],
  flak: [8, 18],
  thrum: [14, 30],
  tagger: [10, 22],
  vortex: [14, 30],
  kickback: [6, 12],
  // WEAPON OVERHAUL 2.0 — preferred engagement ranges for new MAIN ids
  vector: [10, 22], smg: [3, 9], carbine: [12, 26], scatter: [3, 8],
  railgun: [24, 42], disc: [8, 18], lobber: [14, 30],
  resonance: [10, 24], reclaimer: [8, 18],
  blade: [2, 4], gauntlets: [1.5, 3.5], spear: [3, 7],
  scythe: [2.5, 5], axe: [2, 4.5],
};

const resetOut = (out: BotOutput): BotOutput => {
  out.moveX = 0;
  out.moveY = 0;
  out.jump = false;
  out.dash = false;
  out.slide = false;
  out.fireHeld = false;
  out.firePressed = false;
  out.altPressed = false;
  out.reloadPressed = false;
  out.magnetActive = false;
  out.magnetTarget = null;
  out.magnetMode = 'attract';
  out.useAbility = false;
  out.aiming = false;
  return out;
};

const emptyOut = (): BotOutput =>
  resetOut({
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
  });

const wrapAngle = (a: number): number => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};

const _to = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _eye = new THREE.Vector3();
const _wdir = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const _down = new THREE.Vector3(0, -1, 0);

export class BotController {
  player: Player;
  info: DifficultyInfo;
  passive: boolean;
  isMover: boolean;
  private seat: number;
  private phase: number;
  private laneOffset: number;

  private target: Player | null = null;
  private seenTime = 0;
  private lostTime = 99;
  private perceiveTimer = 0;
  private strafeDir = 1;
  private strafeTimer = 0;
  private jumpTimer = 1.4;
  private dashTimer = 1.5;
  private abilityTimer = 1.5;
  private firePulse = 0;
  private altTimer = 0;
  private holdingFire = false;
  private holdTime = 0;
  private stuckTimer = 0;
  private avoidTimer = 0;
  private avoidSign = 1;
  private ledgeTimer = 0;
  private ledgeBlocked = false;
  private circuitTarget: [number, number] = [0, 0];
  private wasAlive = true;
  private pingPong = 0;
  /** ZERO CURRENT: machine archetype behaviour profile (null = standard bot). */
  private arch: EnemyArchetypeInfo | null = null;
  /** Approach-speed multiplier applied this frame while hunting (stalker etc). */
  private huntSpeed = 1;
  /** PATROLLER waypoint. */
  private patrolTarget: THREE.Vector3 | null = null;
  private patrolTimer = 0;
  /** Last-known-position hunt: on LOS break, move to where the enemy was last seen, then sweep. */
  private huntPos = new THREE.Vector3();
  private hasHunt = false;
  private huntAge = 0;
  private searchT = 0;
  private scanPhase = 0;
  /** BATTLE ROYALE: current loot waypoint the bot is running to. */
  private brPoint: THREE.Vector3 | null = null;
  private brPointT = 0;
  /** Reused output object: update() runs every fixed step per bot, so allocating here caused steady GC churn. */
  private out: BotOutput = emptyOut();

  constructor(player: Player, difficulty: Difficulty, opts: BotOptions) {
    this.player = player;
    this.info = opts.storyBot
      ? (STORY_BOT_INFO[difficulty as keyof typeof STORY_BOT_INFO] ?? DIFFICULTY_INFO[difficulty])
      : DIFFICULTY_INFO[difficulty];
    this.passive = opts.passive;
    this.isMover = opts.mover;
    this.seat = opts.seat;
    this.phase = Math.random() * 20;
    this.laneOffset = ((opts.seat % 3) - 1) * 1.6 + (Math.random() - 0.5) * 0.8;
    this.strafeDir = Math.random() < 0.5 ? -1 : 1;
    if (opts.archetype) this.arch = ENEMY_ARCHETYPES[opts.archetype];
    const term = opts.seat % 3;
    this.circuitTarget = term === 0 ? [0, 0] : term === 1 ? [-15, 0] : [15, 0];
  }

  onRespawn(): void {
    this.target = null;
    this.seenTime = 0;
    this.lostTime = 99;
    this.holdingFire = false;
    this.holdTime = 0;
    this.firePulse = 0;
    this.altTimer = 0;
    this.stuckTimer = 0;
    this.avoidTimer = 0;
    this.ledgeTimer = 0;
    this.ledgeBlocked = false;
    this.wasAlive = true;
    this.hasHunt = false;
    this.huntAge = 0;
    this.searchT = 0;
    this.scanPhase = 0;
  }

  private canSee(target: Player, ctx: BotContext, eye: THREE.Vector3): boolean {
    const chest = target.chestPosition;
    _to.copy(chest).sub(eye);
    const dist = _to.length();
    if (dist > 55) return false;
    _to.divideScalar(dist);
    // Exclude our own collider (the eye sits inside our capsule) and the target's own collider.
    const hit = ctx.physics.raycast(eye, _to, dist - 0.2, this.player.collider, true, (c) => c !== target.collider);
    if (!hit) return true;
    // allow shooting when only the target's own collider was in the way (raycast excludes it)
    return hit.colliderHandle !== target.collider.handle && dist - hit.distance < 0.6;
  }

  private chooseTarget(ctx: BotContext): void {
    const p = this.player;
    const eye = _eye.copy(p.position).add(_tmp.set(0, 1.4, 0));
    let best: Player | null = null;
    let bestScore = Infinity;
    for (const other of ctx.players) {
      if (other === p || !other.alive) continue;
      if (!ctx.isEnemy(p, other)) continue;
      const d = other.position.distanceTo(p.position);
      if (d > 60) continue;
      if (!this.canSee(other, ctx, eye)) {
        if (!(this.target === other && d < 7)) continue;
      }
      let score = d;
      if (other === this.target) score *= 0.72;
      if (other.health < 45) score *= 0.8;
      // coordination: prefer enemies teammates are already focusing so the
      // squad concentrates fire instead of spreading it thin
      if (this.info.coordination > 0.05) {
      let focusing = 0;
      for (const q of ctx.players) {
        if (q !== p && q.team === p.team && q.botFocusId === other.id) focusing++;
      }
      if (focusing > 0) score *= 1 - Math.min(0.55, focusing * 0.24 * this.info.coordination);
      }
      if (score < bestScore) {
        bestScore = score;
        best = other;
      }
    }
    if (best && best !== this.target) {
      this.target = best;
      this.seenTime = Math.random() * this.info.reaction * 0.4;
    } else if (!best) {
      this.target = null;
    }
  }

  update(dt: number, ctx: BotContext): BotOutput {
    const out = resetOut(this.out);
    const p = this.player;
    if (!p.alive) {
      this.wasAlive = false;
      this.target = null;
      this.holdingFire = false;
      this.holdTime = 0;
      return out;
    }
    if (!this.wasAlive) {
      this.wasAlive = true;
      this.onRespawn();
    }

    const time = ctx.time;
    const eye = _eye.set(p.position.x, p.position.y + 1.4, p.position.z);

    if (this.passive) {
      // practice target: face the local player, never attack
      const local = ctx.local;
      if (local && local.alive) {
        const dx = local.position.x - p.position.x;
        const dz = local.position.z - p.position.z;
        this.turnToward(Math.atan2(-dx, -dz), 0, dt, 4, out);
      }
      return out;
    }

    // ---- perception
    this.perceiveTimer -= dt;
    if (this.perceiveTimer <= 0) {
      this.perceiveTimer = 0.14 + Math.random() * 0.14;
      this.chooseTarget(ctx);
    }
    const target = this.target;
    // publish the focus target so teammate bots can converge on it
    p.botFocusId = target ? target.id : -1;
    let targetVisible = false;
    if (target && target.alive) {
      targetVisible = this.canSee(target, ctx, eye);
    }
    if (targetVisible) {
      this.seenTime += dt;
      this.lostTime = 0;
      if (target) {
        this.huntPos.copy(target.position);
        this.hasHunt = true;
        this.huntAge = 0;
      }
    } else {
      this.lostTime += dt;
      if (this.hasHunt) this.huntAge += dt;
      this.seenTime = Math.max(0, this.seenTime - dt * 0.6);
      if (this.lostTime > 1.4) {
        this.target = null;
        // enemy was seen recently → go check the last-known position before giving up
        if (this.hasHunt && this.huntAge < 7) this.searchT = 4.5;
        this.hasHunt = false;
      }
    }

    // ---- timers
    this.strafeTimer -= dt;
    if (this.strafeTimer <= 0) {
      this.strafeTimer = 1.1 + Math.random() * 1.6;
      this.strafeDir = Math.random() < 0.5 ? -1 : 1;
    }
    this.jumpTimer -= dt;
    this.dashTimer -= dt;
    this.abilityTimer -= dt;
    this.firePulse -= dt;
    this.altTimer -= dt;
    this.stuckTimer = Math.max(0, this.stuckTimer - dt);
    this.avoidTimer = Math.max(0, this.avoidTimer - dt);

    this.aimPitch = 0;
    this.huntSpeed = 1;
    const def = WEAPONS[p.activeWeapon];
    const weaponPref = PREF_RANGE[def.id] ?? [8, 16];
    const prefMin = this.arch ? this.arch.prefMin : weaponPref[0];
    const prefMax = this.arch ? this.arch.prefMax : weaponPref[1];
    const canReact = targetVisible && target && this.seenTime >= this.info.reaction;
    let targetDist = 999;
    if (target) targetDist = _to.copy(target.chestPosition).sub(eye).length();

    // ---- weapon firing decisions
    // v2 classification: automatic fire, charge-hold, melee, and SUB gadgets.
    // BATTLE EVOLUTION 3.0: the equipped arsenal item's combat profile can
    // flip the chassis behaviour (semi-on-auto, charge-on-tap, guard/dash).
    const wid = p.activeWeapon;
    const pick = p.arsenalPick;
    const itemId = pick ? (p.activeSlot === 0 ? pick.main : pick.sub) : null;
    const prof = itemId ? arsenalProfile(itemId) : undefined;
    const rb = prof?.ranged?.behavior;
    const rstats = prof?.ranged?.stats;
    const mb = prof?.melee?.behavior;
    let v2auto = wid === 'vector' || wid === 'smg';
    let v2charge = wid === 'railgun' || wid === 'hammer' || wid === 'axe';
    if (rstats?.automatic === true) v2auto = true;
    if (rstats?.automatic === false || rb?.freeFire) { v2auto = false; v2charge = false; }
    if (rb?.charge || rb?.converge) { v2charge = true; v2auto = false; }
    if (mb?.guard || mb?.chargePunch || mb?.dash || mb?.leap || mb?.spinDash || mb?.pointStrike || mb?.diveSlam || mb?.typhoon || prof?.blade) {
      v2charge = true; v2auto = false;
    }
    let wantFire = false;
    if (canReact && target) {
      const withinRange = targetDist <= Math.max(def.range * 0.92, 3) + 1;
      wantFire = withinRange && (this.arch?.holdFire === true || Math.random() < this.info.fireDiscipline + 0.02);
    }
    // SUB gadget: occasionally trigger the utility slot in a fight
    let subPulse = false;
    if (isSubId(p.secondary) && this.altTimer <= 0 && wantFire && Math.random() < 0.012) {
      this.altTimer = 5;
      subPulse = true;
    }
    let fireHeld = false;
    let firePressed = false;
    let altPressed = subPulse;

    const tether = ctx.getTetherState(p.id);
    if (def.id === 'tether' && tether.active) {
      if (tether.attached && this.altTimer <= 0) {
        altPressed = true;
        this.altTimer = 0.85;
      }
      this.holdingFire = false;
    } else if (wantFire) {
      if (def.id === 'rail' || def.id === 'hammer' || v2charge) {
        if (!this.holdingFire) {
          if (this.firePulse <= 0) {
            this.holdingFire = true;
            this.holdTime = 0;
            firePressed = true;
          }
        }
        if (this.holdingFire) {
          this.holdTime += dt;
          fireHeld = true;
          const need = def.id === 'rail' || (wid === 'railgun' && !rb?.freeFire)
            ? (rb?.charge?.time ?? 1.15) * 0.85
            : wid === 'axe' ? 0.8
            : prof?.blade ? (prof.blade.chargeTime ?? 0.9) * (prof.blade.meleeOnlyCharge ? 1.0 : 0.85)
            : mb?.guard ? 0.55
            : mb?.chargePunch ? 0.75
            : mb?.pointStrike ? 1.05
            : mb?.diveSlam ? 0.8
            : mb?.leap ? 1.1
            : mb?.dash ? 1.0
            : mb?.spinDash ? 0.85
            : mb?.typhoon ? 0.7
            : rb?.converge ? 0.55
            : targetDist < 4.4 ? 0.93 : 0.5;
          if (this.holdTime >= need) {
            this.holdingFire = false;
            fireHeld = false;
            this.firePulse = wid === 'railgun' ? 0.9 : 0.6;
          }
        }
      } else if (def.id === 'pulse' || v2auto) {
        fireHeld = true;
        this.holdingFire = true;
        if (this.altTimer <= 0 && targetDist < 26 && Math.random() < 0.012) {
          altPressed = true;
          this.altTimer = 3.2;
        }
      } else {
        // tap weapons: coil, arc, scrap, anchor, tether
        if (!this.holdingFire) {
          if (this.firePulse <= 0) {
            this.holdingFire = true;
            this.holdTime = 0;
            firePressed = true;
            this.firePulse = Math.max(0.13, def.fireRate + 0.035);
          }
        } else {
          this.holdTime += dt;
          fireHeld = this.holdTime < 0.06;
          if (this.holdTime >= 0.085) this.holdingFire = false;
        }
        if (def.id === 'arc' && this.lostTime > 1.0 && this.firePulse > 0.3) altPressed = true;
        if (def.id === 'scrap' && this.altTimer <= 0 && targetDist < 9 && Math.random() < 0.02) {
          altPressed = true;
          this.altTimer = 3.5;
        }
      }
    } else {
      // release hold-type weapons when no longer engaged
      if (this.holdingFire && (def.id === 'rail' || def.id === 'hammer') && this.holdTime < 0.3) {
        // cancel quietly
        this.holdingFire = false;
        this.firePulse = 0.25;
      } else if (this.holdingFire && def.id === 'pulse') {
        this.holdingFire = false;
      } else if (this.holdingFire && this.holdTime > 0.085) {
        this.holdingFire = false;
      }
      if (def.id === 'arc' && this.lostTime > 1.2 && this.firePulse > 0.2 && ctx.time > 0) {
        // recall stray discs when idle
        if (this.altTimer <= 0) {
          altPressed = true;
          this.altTimer = 1.4;
        }
      }
    }
    out.fireHeld = fireHeld;
    out.firePressed = firePressed;
    out.altPressed = altPressed;

    // ---- movement & positioning
    _wdir.set(0, 0, 0);
    let faceYaw: number | null = null;
    let moving = false;

    const teamGoalDir = p.team === 0 ? 1 : -1;
    const core = ctx.core;

    if (ctx.modeId === 'relay' || ctx.modeId === 'duel' || ctx.modeId === 'mega' || ctx.modeId === 'dominion') {
      if (core && this.isMover) {
        // escort bot: get behind the core and repel it toward the enemy zone
        const standX = core.position.x + this.laneOffset;
        const standZ = core.position.z - teamGoalDir * 3.4;
        const toStandX = standX - p.position.x;
        const toStandZ = standZ - p.position.z;
        const dStand = Math.hypot(toStandX, toStandZ);
        const toCore = _tmp.set(core.position.x - p.position.x, 0, core.position.z - p.position.z);
        const dCore = toCore.length();
        const coreVisible = dCore < 15 && Math.abs(core.position.y - p.position.y) < 4.5;
        if (coreVisible) {
          out.magnetActive = true;
          out.magnetTarget = core;
          out.magnetMode = 'repel';
          // face the core while pulling / pushing
          faceYaw = Math.atan2(-toCore.x, -toCore.z);
        }
        if (dStand > 1.3) {
          // walk toward the stand point; if core is already close and visible,
          // approach cautiously so we don't overshoot behind it
          _wdir.set(toStandX, 0, toStandZ).normalize();
          moving = true;
          if (faceYaw == null) faceYaw = Math.atan2(-_wdir.x, -_wdir.z);
        } else {
          // hold position, strafe slightly
          _wdir.set(-toCore.z, 0, toCore.x).normalize().multiplyScalar(0.25 * this.strafeDir);
          moving = true;
        }
        if (dCore < 2.4) {
          // too close: back away a bit
          _wdir.set(-toCore.x, 0, -toCore.z).normalize().multiplyScalar(0.7);
        }
      } else if (core) {
        // fighter bot: stay near the core, slightly goal-side, engage enemies
        const offsetX = this.laneOffset * 2.2 + this.strafeDir * 2.6;
        const goalSideZ = core.position.z + teamGoalDir * 2.6;
        const dx = core.position.x + offsetX - p.position.x;
        const dz = goalSideZ - p.position.z;
        const d = Math.hypot(dx, dz);
        if (d > 3.5) {
          _wdir.set(dx, 0, dz).normalize();
          moving = true;
          if (faceYaw == null) faceYaw = Math.atan2(-_wdir.x, -_wdir.z);
        } else if (d > 0.4 && canReact) {
          _wdir.set(dx, 0, dz).normalize();
          moving = true;
        }
        // opportunistic magnet: if core is close and we are on the right side, shove it!
        if (!canReact && dCoreTo(p, core.position) < 7.5) {
          const tx = core.position.x - p.position.x;
          const tz = core.position.z - p.position.z;
          if (tz * teamGoalDir > 1.0) {
            out.magnetActive = true;
            out.magnetTarget = core;
            out.magnetMode = 'repel';
            faceYaw = Math.atan2(-tx, -tz);
          }
        }
      }
    } else if (ctx.modeId === 'circuit') {
      const tx = this.circuitTarget[0] + this.laneOffset * 0.8;
      const tz = this.circuitTarget[1] + ((this.seat % 2) * 2 - 1) * 1.5;
      const dx = tx - p.position.x;
      const dz = tz - p.position.z;
      const d = Math.hypot(dx, dz);
      if (d > 2.6 || !canReact) {
        // drift around the terminal
        this.pingPong += dt * 0.35;
        const ang = this.pingPong + this.phase;
        _wdir.set(dx + Math.cos(ang) * 1.8, 0, dz + Math.sin(ang) * 1.8);
        const len = Math.hypot(_wdir.x, _wdir.z);
        if (d > 1.2 && len > 0.01) {
          _wdir.divideScalar(len);
          moving = true;
          if (faceYaw == null) faceYaw = Math.atan2(-_wdir.x, -_wdir.z);
        }
      }
      if (d < 12 && d > 2.5 && this.strafeDir !== 0) {
        // strafe when close to capture zone
        _wdir.x += -dz * 0.01 * this.strafeDir;
      }
    } else if (ctx.modeId === 'fluxfront' && ctx.flux?.length) {
      // FLUX FRONT: push toward the most valuable node — prefer nodes we don't own;
      // defend disrupted/disabled nodes we do own by dragging the core back.
      let best: FluxBotState | null = null;
      let bestScore = -Infinity;
      for (const n of ctx.flux) {
        const dx = n.x - p.position.x;
        const dz = n.z - p.position.z;
        const d = Math.hypot(dx, dz);
        let pri = 0;
        if (n.owner !== p.team) pri = 3 - d * 0.04; // assault neutral/enemy node
        else if (n.disrupted || n.disabledT > 0) pri = 2.4 - d * 0.04; // defend our node
        else pri = 1 - d * 0.03; // regroup on owned node
        if (pri > bestScore) {
          bestScore = pri;
          best = n;
        }
      }
      if (best) {
        const dx = best.x - p.position.x;
        const dz = best.z - p.position.z;
        const d = Math.hypot(dx, dz);
        if (d > best.r * 0.55) {
          _wdir.set(dx, 0, dz).normalize();
          moving = true;
          if (faceYaw == null) faceYaw = Math.atan2(-_wdir.x, -_wdir.z);
        } else {
          // inside the ring: mill around the socket, drift with the strafe
          this.pingPong += dt * 0.4;
          const ang = this.pingPong + this.phase;
          _wdir.set(Math.cos(ang) * this.strafeDir, 0, Math.sin(ang) * this.strafeDir);
          moving = true;
        }
        // magnet play on the node core: repel enemy cores to peel them away,
        // attract our own disrupted cores back to the socket.
        const coreObj = best.coreObj;
        if (coreObj && d < 14) {
          const cdx = coreObj.position.x - p.position.x;
          const cdz = coreObj.position.z - p.position.z;
          const cd = Math.hypot(cdx, cdz);
          if (cd < 11 && cd > 1.2) {
            const enemyNode = best.owner !== -1 && best.owner !== p.team;
            const ownDisrupted = best.owner === p.team && (best.disrupted || best.disabledT > 0);
            if (enemyNode || ownDisrupted) {
              out.magnetActive = true;
              out.magnetTarget = coreObj;
              out.magnetMode = enemyNode ? 'repel' : 'attract';
              faceYaw = Math.atan2(-cdx, -cdz);
              moving = true;
            }
          }
        }
        if (this.dashTimer <= 0 && d > 5 && d < 20) {
          this.dashTimer = 2.8 + Math.random() * 2.2;
          out.dash = true;
        }
      }
    } else if (ctx.modeId === 'chase' && ctx.orb) {
      // ORB CHASE: sprint after the golden orb, predicting its flee direction
      const orb = ctx.orb;
      const lead = 0.35 + (this.seat % 3) * 0.12;
      const tx = orb.x + Math.sin(time * 0.55 + this.phase) * lead + this.laneOffset * 0.5;
      const tz = orb.z + Math.cos(time * 0.47 + this.phase) * lead + (this.seat % 2 === 0 ? -1.3 : 1.3);
      const dx = tx - p.position.x;
      const dz = tz - p.position.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.8) {
        _wdir.set(dx, 0, dz).normalize();
        moving = true;
        if (faceYaw == null) faceYaw = Math.atan2(-_wdir.x, -_wdir.z);
      }
      if (this.dashTimer <= 0 && d > 4 && d < 18) {
        this.dashTimer = 2.6 + Math.random() * 2.2;
        out.dash = true;
      }
      if (this.jumpTimer <= 0 && d < 6 && orb.y > p.position.y + 2.2) {
        this.jumpTimer = 1.1 + Math.random() * 1.4;
        out.jump = true;
      }
      if (!canReact && (d < 5.5 || !target)) {
        // keep focus on the orb even when an enemy is in range
        moving = true;
      }
    } else if (ctx.modeId === 'convoy' && ctx.convoy) {
      // CORE CONVOY: attackers repel the core toward the next checkpoint;
      // defenders orbit it and let the combat override engage enemies.
      const cv = ctx.convoy;
      const obj = cv.obj ?? ctx.modeObj ?? null;
      const attacking = p.team === cv.attack;
      const cx = obj ? obj.position.x : cv.gx;
      const cz = obj ? obj.position.z : cv.gz;
      const dxObj = cv.gx - cx;
      const dzObj = cv.gz - cz;
      const dl = Math.max(0.01, Math.hypot(dxObj, dzObj));
      const ux = dxObj / dl;
      const uz = dzObj / dl;
      if (attacking && obj) {
        // stand on the far side of the core relative to the objective and repel it forward
        const standX = cx - ux * 3.8 - uz * this.laneOffset;
        const standZ = cz - uz * 3.8 + ux * this.laneOffset;
        const dCore = Math.hypot(cx - p.position.x, cz - p.position.z);
        const dStand = Math.hypot(standX - p.position.x, standZ - p.position.z);
        if (dCore < 15 && Math.abs(obj.position.y - p.position.y) < 5) {
          out.magnetActive = true;
          out.magnetTarget = obj;
          out.magnetMode = 'repel';
          faceYaw = Math.atan2(-(cx - p.position.x), -(cz - p.position.z));
        }
        if (dStand > 1.4) {
          _wdir.set(standX - p.position.x, 0, standZ - p.position.z).normalize();
          moving = true;
          if (faceYaw == null) faceYaw = Math.atan2(-_wdir.x, -_wdir.z);
        } else {
          this.pingPong += dt * 0.4;
          _wdir.set(Math.cos(this.pingPong + this.phase) * 0.8, 0, Math.sin(this.pingPong + this.phase) * 0.8);
          moving = true;
        }
        if (dCore < 2.6) {
          _wdir.set(-(cx - p.position.x), 0, -(cz - p.position.z)).normalize().multiplyScalar(0.7);
        }
      } else {
        // defense: hover around the core on the goal side, meet the attackers
        const side = p.team === 0 ? -1 : 1;
        const ox = cx + uz * 3.4 * side + this.laneOffset;
        const oz = cz + ux * 3.4 * side + ((this.seat % 2) * 2 - 1) * 1.4;
        const ddx = ox - p.position.x;
        const ddz = oz - p.position.z;
        const d = Math.hypot(ddx, ddz);
        if (d > 2.6) {
          _wdir.set(ddx, 0, ddz).normalize();
          moving = true;
          if (faceYaw == null) faceYaw = Math.atan2(-_wdir.x, -_wdir.z);
        } else {
          this.pingPong += dt * 0.4;
          _wdir.set(Math.cos(this.pingPong + this.phase) * 0.8, 0, Math.sin(this.pingPong + this.phase) * 0.8);
          moving = true;
        }
      }
      if (this.dashTimer <= 0 && dCoreTo(p, _tmp.set(cx, obj ? obj.position.y : p.position.y, cz)) > 7 && dCoreTo(p, _tmp.set(cx, obj ? obj.position.y : p.position.y, cz)) < 20) {
        this.dashTimer = 2.8 + Math.random() * 2;
        out.dash = true;
      }
    } else if (ctx.modeId === 'titan') {
      // TITAN SCRAMBLE: relic escort/intercept takes priority, else assault the titan
      const ts = ctx.titan ?? null;
      let ownRelic: { obj: MagneticObject; owner: 0 | 1 } | null = null;
      let foeRelic: { obj: MagneticObject; owner: 0 | 1 } | null = null;
      if (ts) {
        for (const r of ts.relics) {
          if (r.owner === p.team && (!ownRelic || r.obj.position.distanceToSquared(p.position) < ownRelic.obj.position.distanceToSquared(p.position))) ownRelic = r;
          if (r.owner !== p.team && (!foeRelic || r.obj.position.distanceToSquared(p.position) < foeRelic.obj.position.distanceToSquared(p.position))) foeRelic = r;
        }
      }
      const relicTarget = ownRelic ?? foeRelic;
      if (relicTarget && ts) {
        // carry (or delay) the relic toward an extraction zone with magnet pushes
        const rp = relicTarget.obj.position;
        const ex = relicTarget.owner === p.team ? ts.ex[p.team] : ts.ex[relicTarget.owner === 0 ? 1 : 0];
        const edx = ex[0] - rp.x;
        const edz = ex[1] - rp.z;
        const el = Math.max(0.01, Math.hypot(edx, edz));
        const eux = edx / el;
        const euz = edz / el;
        const standX = rp.x - eux * 3.4 - euz * this.laneOffset;
        const standZ = rp.z - euz * 3.4 + eux * this.laneOffset;
        const dRelic = Math.hypot(rp.x - p.position.x, rp.z - p.position.z);
        const dStand = Math.hypot(standX - p.position.x, standZ - p.position.z);
        if (dRelic < 15 && Math.abs(rp.y - p.position.y) < 5) {
          out.magnetActive = true;
          out.magnetTarget = relicTarget.obj;
          out.magnetMode = 'repel';
          faceYaw = Math.atan2(-(rp.x - p.position.x), -(rp.z - p.position.z));
        }
        if (dStand > 1.4) {
          _wdir.set(standX - p.position.x, 0, standZ - p.position.z).normalize();
          moving = true;
          if (faceYaw == null) faceYaw = Math.atan2(-_wdir.x, -_wdir.z);
        } else {
          this.pingPong += dt * 0.45;
          _wdir.set(Math.cos(this.pingPong + this.phase) * 0.8, 0, Math.sin(this.pingPong + this.phase) * 0.8);
          moving = true;
        }
        if (dRelic < 2.4) {
          _wdir.set(-(rp.x - p.position.x), 0, -(rp.z - p.position.z)).normalize().multiplyScalar(0.7);
        }
        if (this.dashTimer <= 0 && dRelic > 6 && dRelic < 18) {
          this.dashTimer = 2.6 + Math.random() * 2;
          out.dash = true;
        }
      } else {
      const ox = ts && ts.y > -100 ? ts.x : ctx.orb?.x ?? 0;
      const oz = ts && ts.y > -100 ? ts.z : ctx.orb?.z ?? 0;
      const oy = ts && ts.y > -100 ? ts.y : ctx.orb?.y ?? 0;
      const dx = ox - p.position.x;
      const dz = oz - p.position.z;
      const hd = Math.max(0.01, Math.hypot(dx, dz));
      const dist3 = Math.hypot(hd, oy - (p.position.y + 1.4));
      const wRange = Math.max(def.range * 0.85, 5);
      if (hd > wRange * 0.8) {
        _wdir.set(dx / hd, 0, dz / hd);
        moving = true;
      } else if (hd < wRange * 0.35) {
        _wdir.set(-dx / hd, 0, -dz / hd);
        moving = true;
      } else {
        this.pingPong += dt * 0.5;
        _wdir.set(-dz / hd * this.strafeDir + Math.cos(this.pingPong) * 0.3, 0, dx / hd * this.strafeDir + Math.sin(this.pingPong) * 0.3);
        moving = true;
      }
      // aim at the titan core
      faceYaw = this.aimAtPos(ox, oy, oz, eye, time);
      // shoot the titan when in range and the shot isn't blocked by level geometry
      if (dist3 < wRange && this.firePulse <= 0) {
        _dir.set(ox - eye.x, oy - eye.y, oz - eye.z).normalize();
        const los = ctx.physics.raycast(eye, _dir, dist3 - 1.2, p.collider, true);
        if (!los || los.distance > dist3 - 1.6) {
          if (def.id === 'rail' || def.id === 'hammer') {
            this.holdingFire = true;
            this.holdTime += dt;
            out.fireHeld = true;
            if (this.holdTime >= 1.05) {
              this.holdingFire = false;
              this.holdTime = 0;
              this.firePulse = 0.7;
            }
          } else {
            out.firePressed = true;
            this.firePulse = Math.max(0.16, def.fireRate * 1.15);
          }
        }
      } else if (this.holdingFire && (def.id === 'rail' || def.id === 'hammer')) {
        this.holdingFire = false;
        this.holdTime = 0;
      }
      if (this.dashTimer <= 0 && hd > 10 && hd < 24) {
        this.dashTimer = 3 + Math.random() * 2.5;
        out.dash = true;
      }
      if (this.jumpTimer <= 0 && oy > p.position.y + 3 && hd < 8) {
        this.jumpTimer = 1.2 + Math.random();
        out.jump = true;
      }
      }
    } else if (ctx.modeId === 'story' || ctx.modeId === 'rush' || ctx.modeId === 'survival') {
      // campaign/challenge: hostile machines hunt the Operator across the whole arena.
      // Machine archetypes modify approach behaviour (charge / stand-off / flank / patrol).
      let hunt: Player | null = null;
      let hd = Infinity;
      for (const o of ctx.players) {
        if (o === p || !o.alive || !ctx.isEnemy(p, o)) continue;
        const d = o.position.distanceTo(p.position);
        if (d < hd) {
          hd = d;
          hunt = o;
        }
      }
      const arch = this.arch;
      if (hunt && !canReact) {
        const dx = hunt.position.x - p.position.x;
        const dz = hunt.position.z - p.position.z;
        const d = Math.max(0.01, Math.hypot(dx, dz));
        if (arch && !arch.charge) {
          // stand-off archetypes hold their preferred band instead of charging
          const band = arch.prefMax * 0.72;
          if (d > band + 2.5) {
            _wdir.set(dx / d, 0, dz / d);
            moving = true;
            this.huntSpeed = arch.stalk;
          } else {
            // orbit the band
            _wdir.set(-dz / d * this.strafeDir, 0, dx / d * this.strafeDir);
            moving = true;
            this.huntSpeed = arch.stalk;
          }
        } else {
          // charge archetypes (and default bots) close in; flanker rotates its approach
          let ux = dx / d;
          let uz = dz / d;
          if (arch && arch.flank !== 0) {
            const ca = Math.cos(arch.flank * 0.6);
            const sa = Math.sin(arch.flank * 0.6);
            const rx = ux * ca - uz * sa;
            const rz = ux * sa + uz * ca;
            ux = rx;
            uz = rz;
          }
          _wdir.set(ux, 0, uz);
          moving = true;
          this.huntSpeed = arch?.stalk ?? 1;
        }
        if (faceYaw == null) faceYaw = Math.atan2(-dx, -dz);
        // occasional jump to close vertical gaps
        if (this.jumpTimer <= 0 && Math.random() < 0.01 * (arch?.jump ?? 1)) {
          this.jumpTimer = (2 + Math.random() * 3) * (arch?.jump ?? 1);
          out.jump = true;
        }
      } else if (!hunt && arch?.patrol) {
        // PATROLLER: sweep waypoints until a target is acquired
        this.patrolTimer -= dt;
        if (!this.patrolTarget || this.patrolTimer <= 0 || p.position.distanceTo(this.patrolTarget) < 3) {
          this.patrolTimer = 5 + Math.random() * 4;
          const b = ctx.bounds;
          this.patrolTarget = new THREE.Vector3(
            b.minX + 4 + Math.random() * Math.max(1, b.maxX - b.minX - 8),
            p.position.y,
            b.minZ + 4 + Math.random() * Math.max(1, b.maxZ - b.minZ - 8),
          );
        }
        if (this.patrolTarget) {
          const dx = this.patrolTarget.x - p.position.x;
          const dz = this.patrolTarget.z - p.position.z;
          const d = Math.hypot(dx, dz);
          if (d > 2) {
            _wdir.set(dx / d, 0, dz / d);
            moving = true;
            if (faceYaw == null) faceYaw = Math.atan2(-dx, -dz);
          }
        }
      }
    } else if (ctx.modeId === 'battleroyale' && ctx.brPoints && ctx.brPoints.length) {
      // loot runner: while not locked in a fight, head for the nearest unopened
      // supply cache / ground loot so CPU players gear up like humans do.
      if (!canReact || !target) {
        this.brPointT -= dt;
        if (!this.brPoint || this.brPointT <= 0 || p.position.distanceTo(this.brPoint) < 3) {
          this.brPointT = 1.5 + Math.random() * 1.5;
          let bx = 0;
          let bz = 0;
          let bd = Infinity;
          for (const pt of ctx.brPoints) {
            const dx = pt.x - p.position.x;
            const dz = pt.z - p.position.z;
            const d = dx * dx + dz * dz;
            if (d < bd) {
              bd = d;
              bx = pt.x;
              bz = pt.z;
            }
          }
          this.brPoint = bd < Infinity ? new THREE.Vector3(bx, p.position.y, bz) : null;
        }
        if (this.brPoint) {
          const dx = this.brPoint.x - p.position.x;
          const dz = this.brPoint.z - p.position.z;
          const d = Math.hypot(dx, dz);
          if (d > 2.5) {
            _wdir.set(dx / d, 0, dz / d);
            moving = true;
            if (faceYaw == null) faceYaw = Math.atan2(-dx, -dz);
            if (this.jumpTimer <= 0 && Math.random() < dt * 0.5) {
              this.jumpTimer = 1.5;
              out.jump = true;
            }
          }
        }
      }
    } else if (ctx.modeId === 'free' || ctx.modeId === 'taiman') {
      if (!canReact) {
        // roam toward centre / nearest enemy last known position
        const dx = -p.position.x + Math.sin(time * 0.4 + this.phase) * 8;
        const dz = -p.position.z + Math.cos(time * 0.37 + this.phase) * 8;
        const d = Math.hypot(dx, dz);
        if (d > 2) {
          _wdir.set(dx, 0, dz).normalize();
          moving = true;
          if (faceYaw == null) faceYaw = Math.atan2(-_wdir.x, -_wdir.z);
        }
      }
    }

    // ---- last-known-position search: enemy broke LOS → hunt to where it was, then sweep
    if (this.searchT > 0) {
      if (target && targetVisible) {
        this.searchT = 0; // rediscovered — combat override below takes over
      } else {
        this.searchT -= dt;
        const dx = this.huntPos.x - p.position.x;
        const dz = this.huntPos.z - p.position.z;
        const d = Math.max(0.01, Math.hypot(dx, dz));
        if (d > 2.0) {
          _wdir.set(dx / d, 0, dz / d);
          moving = true;
          faceYaw = Math.atan2(-dx, -dz);
          // hop obstacles while closing on the search point
          if (this.jumpTimer <= 0 && d > 5 && Math.random() < dt * 0.6) {
            this.jumpTimer = 1 + Math.random() * 1.6;
            out.jump = true;
          }
        } else {
          // arrived: rotate to scan the area for the lost enemy
          this.scanPhase += dt * 2.6;
          faceYaw = this.scanPhase;
          _wdir.set(0, 0, 0);
          moving = false;
        }
      }
    }

    // combat movement overrides when engaging a visible target
    if (canReact && target) {
      const dx = target.position.x - p.position.x;
      const dz = target.position.z - p.position.z;
      const hd = Math.max(0.01, Math.hypot(dx, dz));
      const nx = dx / hd;
      const nz = dz / hd;
      // strafe tangential (archetype-tuned amplitude)
      const strafeAmp = (this.arch?.strafe ?? 1);
      let mx = -nz * this.strafeDir * strafeAmp * (def.id === 'hammer' || def.id === 'scrap' ? 0.95 : 0.72);
      let mz = nx * this.strafeDir * strafeAmp * (def.id === 'hammer' || def.id === 'scrap' ? 0.95 : 0.72);
      // range control
      if (targetDist > prefMax) {
        mx += nx * 0.85;
        mz += nz * 0.85;
      } else if (targetDist < prefMin) {
        mx -= nx * 0.8;
        mz -= nz * 0.8;
      } else {
        mx += nx * 0.12;
        mz += nz * 0.12;
      }
      // SKIRMISHER: break contact after closing — extra retreat + dash away
      if (this.arch?.label === 'SKIRMISHER' && targetDist < this.arch.prefMin * 0.75 && this.dashTimer <= 0) {
        mx -= nx * 0.9;
        mz -= nz * 0.9;
        this.dashTimer = 2.2 + Math.random() * 1.6;
        out.dash = true;
      }
      const len = Math.hypot(mx, mz);
      if (len > 0.01) {
        mx /= len;
        mz /= len;
      }
      _wdir.set(mx, 0, mz);
      moving = true;
      faceYaw = this.aimAt(target, def.projectileSpeed || 60, targetDist, eye, time, out);
      // jump & dash occasionally
      if (this.jumpTimer <= 0) {
        this.jumpTimer = (2.2 + Math.random() * 3.2) * (this.arch?.jump ?? 1);
        out.jump = true;
      }
      if (this.dashTimer <= 0 && targetDist > 12 && def.id !== 'rail' && def.id !== 'arc') {
        this.dashTimer = (3.5 + Math.random() * 3) * (this.arch?.dash ?? 1);
        out.dash = true;
      }
    }

    // ---- squad spacing: higher-difficulty bots keep personal distance from
    // teammates instead of stacking on the same pixel (and blocking shots)
    if (moving && this.info.coordination > 0.05) {
      for (const q of ctx.players) {
        if (q === p || !q.alive || q.team !== p.team) continue;
        const ax = p.position.x - q.position.x;
        const az = p.position.z - q.position.z;
        const ad = Math.hypot(ax, az);
        if (ad > 0.01 && ad < 2.8) {
          const push = (1 - ad / 2.8) * this.info.coordination * 0.85;
          _wdir.x += (ax / ad) * push;
          _wdir.z += (az / ad) * push;
        }
      }
    }

    // ---- world bounds steering
    const b = ctx.bounds;
    const margin = 3.2;
    if (p.position.x > b.maxX - margin) _wdir.x -= (p.position.x - (b.maxX - margin)) * 0.5;
    if (p.position.x < b.minX + margin) _wdir.x += (b.minX + margin - p.position.x) * 0.5;
    if (p.position.z > b.maxZ - margin) _wdir.z -= (p.position.z - (b.maxZ - margin)) * 0.5;
    if (p.position.z < b.minZ + margin) _wdir.z += (b.minZ + margin - p.position.z) * 0.5;
    if (ctx.mapId === 'ocean') {
      // circular arena: stay well inside the disc
      const r = Math.hypot(p.position.x, p.position.z);
      const maxR = 24.2 * (ctx.bounds.maxX / 30);
      if (r > maxR - 2.2) {
        const pull = (r - (maxR - 2.2)) * 0.6 + 0.4;
        _wdir.x -= (p.position.x / Math.max(0.01, r)) * pull;
        _wdir.z -= (p.position.z / Math.max(0.01, r)) * pull;
      }
    }

    // ---- wall avoidance feeler
    if (this.avoidTimer <= 0 && moving) {
      const len = Math.hypot(_wdir.x, _wdir.z);
      if (len > 0.15) {
        _dir.set(_wdir.x / len, 0, _wdir.z / len);
        const hit = ctx.physics.raycast(_tmp.set(p.position.x, p.position.y + 0.85, p.position.z), _dir, 1.9, p.collider);
        if (hit && hit.distance < 1.85) {
          this.avoidTimer = 0.55 + Math.random() * 0.4;
          this.avoidSign = Math.random() < 0.5 ? -1 : 1;
          if (!canReact) out.jump = true;
        }
      }
    }
    if (this.avoidTimer > 0 && moving) {
      const ang = this.avoidSign * 1.05;
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      const nx = _wdir.x * c + _wdir.z * s;
      const nz = -_wdir.x * s + _wdir.z * c;
      _wdir.x = nx;
      _wdir.z = nz;
    }

    // ---- void-edge guard: probe the floor ahead; never walk into open air.
    // Maps like ABYSS have holes/ledges inside the rectangular bounds, so the
    // bounds steering alone can't keep bots off the kill plane.
    this.ledgeTimer -= dt;
    if (this.ledgeTimer <= 0) {
      this.ledgeTimer = 0.12;
      this.ledgeBlocked = false;
      const len = Math.hypot(_wdir.x, _wdir.z);
      if (moving && len > 0.05 && p.grounded) {
        const drop = Math.max(2.5, p.position.y - ctx.killY);
        const hit = ctx.physics.raycast(
          _tmp.set(
            p.position.x + (_wdir.x / len) * 1.25,
            p.position.y + 0.7,
            p.position.z + (_wdir.z / len) * 1.25,
          ),
          _down,
          drop + 0.8,
          p.collider,
        );
        this.ledgeBlocked = !hit || hit.point.y < ctx.killY + 0.4;
      }
    }
    if (this.ledgeBlocked && moving) {
      // slide along the edge instead of walking off; occasionally flip side
      if (Math.random() < dt * 1.6) this.avoidSign = -this.avoidSign;
      const c = Math.cos(this.avoidSign * 1.35);
      const s = Math.sin(this.avoidSign * 1.35);
      const nx = _wdir.x * c + _wdir.z * s;
      const nz = -_wdir.x * s + _wdir.z * c;
      _wdir.x = nx;
      _wdir.z = nz;
    }

    // stuck detection
    const speed = Math.hypot(p.velocity.x, p.velocity.z);
    if (moving && speed < 0.6 && !canReact) {
      this.stuckTimer += dt;
      if (this.stuckTimer > 0.9) {
        this.stuckTimer = 0;
        out.jump = true;
        out.dash = true;
        this.strafeDir = -this.strafeDir;
        this.avoidTimer = 0.7;
        this.avoidSign = Math.random() < 0.5 ? -1 : 1;
      }
    } else {
      this.stuckTimer = Math.max(0, this.stuckTimer - dt * 0.5);
    }

    // ---- convert world move dir to local input relative to facing yaw
    if (moving) {
      const len = Math.hypot(_wdir.x, _wdir.z);
      if (len > 0.001) {
        const fx = _wdir.x / len;
        const fz = _wdir.z / len;
        const useYaw = faceYaw ?? p.yaw;
        const fwdX = -Math.sin(useYaw);
        const fwdZ = -Math.cos(useYaw);
        const rgtX = Math.cos(useYaw);
        const rgtZ = -Math.sin(useYaw);
        const sp = Math.min(1, len) * (0.85 + this.info.moveSpeed * 0.12) * (this.arch?.speed ?? 1) * this.huntSpeed;
        out.moveY = THREE.MathUtils.clamp((fx * fwdX + fz * fwdZ) * sp, -1, 1);
        out.moveX = THREE.MathUtils.clamp((fx * rgtX + fz * rgtZ) * sp, -1, 1);
      }
    }

    // ---- facing
    if (faceYaw != null) {
      const aimPitch = this.aimPitch;
      this.turnToward(faceYaw, aimPitch, dt, 9 + (1 - this.info.reaction) * 12, out);
    } else if (moving) {
      this.turnToward(Math.atan2(-_wdir.x, -_wdir.z), 0, dt, 7, out);
    } else {
      this.turnToward(p.yaw, 0, dt, 5, out);
    }

    // ---- ability
    if (this.abilityTimer <= 0 && p.abilityCharge >= 100) {
      this.abilityTimer = 0.6;
      const shouldUse = canReact
        ? Math.random() < 0.25 + this.info.abilityUse * 0.45
        : ctx.modeId === 'relay' && core && p.abilityCharge >= 100 && this.isMover && Math.random() < 0.01;
      if (shouldUse) out.useAbility = true;
    }

    out.aiming = def.id === 'rail' && this.holdingFire && targetDist > 10;
    return out;
  }

  private aimPitch = 0;

  /** Aim yaw/pitch toward an arbitrary world point (objective fire, e.g. TITAN). */
  private aimAtPos(tx: number, ty: number, tz: number, eye: THREE.Vector3, time: number): number {
    _to.set(tx - eye.x, ty - eye.y, tz - eye.z);
    const len = Math.max(0.001, _to.length());
    _to.divideScalar(len);
    const err = (this.info.aimError * Math.PI) / 180;
    const ph = this.phase;
    const jx = (Math.sin(time * 1.7 + ph) * 0.55 + Math.sin(time * 4.3 + ph * 2.1) * 0.45) * err;
    const jy = (Math.cos(time * 1.3 + ph * 1.7) * 0.5 + Math.sin(time * 3.9 + ph * 0.7) * 0.5) * err;
    const c = Math.cos(jx);
    const s = Math.sin(jx);
    const rx = _to.x * c + _to.z * s;
    const rz = -_to.x * s + _to.z * c;
    const ry = _to.y + jy * 0.85;
    const yaw = Math.atan2(-rx, -rz);
    this.aimPitch = Math.asin(THREE.MathUtils.clamp(ry / Math.max(0.001, Math.hypot(rx, ry, rz)), -1, 1));
    return yaw;
  }

  /** Compute desired aim yaw (with error) and pitch toward a target; returns yaw. */
  private aimAt(
    target: Player,
    projSpeed: number,
    dist: number,
    eye: THREE.Vector3,
    time: number,
    out: BotOutput,
  ): number {
    const p = this.player;
    const chest = target.chestPosition;
    // lead moving targets
    const speed = projSpeed > 5 ? projSpeed : 60;
    const t = dist / speed;
    const lead = 0.92;
    _to.set(
      chest.x + target.velocity.x * t * lead,
      chest.y + target.velocity.y * t * lead * 0.5,
      chest.z + target.velocity.z * t * lead,
    );
    _to.sub(eye);
    const len = Math.max(0.001, _to.length());
    _to.divideScalar(len);
    // aim error: slower drift + faster jitter, in radians
    const err = (this.info.aimError * Math.PI) / 180;
    const ph = this.phase;
    const jx = (Math.sin(time * 1.7 + ph) * 0.55 + Math.sin(time * 4.3 + ph * 2.1) * 0.45) * err;
    const jy = (Math.cos(time * 1.3 + ph * 1.7) * 0.5 + Math.sin(time * 3.9 + ph * 0.7) * 0.5) * err;
    // rotate horizontal direction by jx around Y, adjust vertical by jy
    const c = Math.cos(jx);
    const s = Math.sin(jx);
    const rx = _to.x * c + _to.z * s;
    const rz = -_to.x * s + _to.z * c;
    const ry = _to.y + jy * 0.85;
    const yaw = Math.atan2(-rx, -rz);
    this.aimPitch = Math.asin(THREE.MathUtils.clamp(ry / Math.max(0.001, Math.hypot(rx, ry, rz)), -1, 1));
    // tag output so weapon system can see aim (not used for auto aim)
    void out;
    void p;
    return yaw;
  }

  private turnToward(yaw: number, pitch: number, dt: number, rate: number, _out: BotOutput): void {
    const p = this.player;
    const t = 1 - Math.exp(-dt * rate);
    const dy = wrapAngle(yaw - p.yaw);
    p.yaw = wrapAngle(p.yaw + dy * t);
    p.pitch = THREE.MathUtils.clamp(p.pitch + (pitch - p.pitch) * t, -1.2, 1.2);
  }
}

const dCoreTo = (p: Player, corePos: THREE.Vector3): number => Math.hypot(corePos.x - p.position.x, corePos.z - p.position.z);

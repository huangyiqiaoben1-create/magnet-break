import * as THREE from 'three';
import type { WeaponCombatMods, WeaponId } from '../../shared/types';
import { WEAPONS, type WeaponDef } from '../../shared/gameData';
import {
  mainDef, isMainId, isMeleeId, isSubId, subDef,
  type MainWeaponId, type SubId, type MainWeaponDef, type RangedParams, type MeleeParams,
} from '../../shared/weapons';
import {
  arsenalProfile, effectiveMeleeParams, effectiveRangedParams,
  type WeaponProfile, type MeleeBehavior, type BladeTuning, type TyphoonTuning,
} from '../../shared/weaponProfiles';
import { arsenalItem } from '../../shared/arsenal';
import { MAGNET } from '../../shared/constants';
import type { GadgetSystem } from './GadgetSystem';
import type { Player } from '../player/Player';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { Effects } from '../rendering/Effects';
import type { AudioManager } from '../audio/AudioManager';
import type { MagnetSystem } from '../magnet/MagnetSystem';
import type { MagneticObject } from '../magnet/MagneticObject';
import type { ProjectileSystem } from './ProjectileSystem';
import type { ActiveAbility } from '../abilities/AbilitySystem';
import { meleeKindFor, type AttackAnimState, type MeleeAnimKind } from './AttackAnim';

export interface WeaponContext {
  physics: PhysicsWorld;
  effects: Effects;
  audio: AudioManager;
  magnets: MagnetSystem;
  projectiles: ProjectileSystem;
  time: number;
  isEnemy(a: Player, b: Player): boolean;
  getPlayers(): Player[];
  getPlayerByCollider(handle: number): Player | null;
  getObjectByCollider(handle: number): MagneticObject | null;
  damageEnemy(target: Player, attacker: Player, amount: number, label: string, point: THREE.Vector3, crit?: boolean): number;
  damageObject(obj: MagneticObject, amount: number, attacker: Player): void;
  findDomeShell(point: THREE.Vector3, attacker: Player): ActiveAbility | null;
  damageDome(dome: ActiveAbility, amount: number): void;
  addShake(amount: number): void;
  /** Brief world slow-mo (e.g. TYPHOON FALL apex hang). Optional — tests
   *  and lightweight contexts may omit it. */
  requestSlowMo?(scale: number, duration: number): void;
  onShotFired(player: Player, weapon: WeaponId, charged: boolean): void;
  onScrapReload(player: Player): void;
  onAnchorPlaced(player: Player): void;
  /** SUB gadget world entities (WEAPON OVERHAUL 2.0). */
  gadgets: GadgetSystem;
}

export interface AimInfo {
  dir: THREE.Vector3;
  aimPoint: THREE.Vector3;
  hasAimPoint: boolean;
  aiming: boolean;
  scoped: boolean;
}

export interface WeaponIntent {
  fireHeld: boolean;
  firePressed: boolean;
  /** fire button released this step — semi-auto / melee weapons trigger here. */
  fireReleased: boolean;
  altHeld: boolean;
  altPressed: boolean;
  reloadPressed: boolean;
}

export interface WeaponRuntime {
  ammo: number;
  reloading: number;
  reloadTotal: number;
  cooldown: number;
  heat: number;
  heatDelay: number;
  overheated: boolean;
  charge: number;
  charging: boolean;
  chargeNotified: boolean;
  chargeTickTimer: number;
  hold: number;
  burstLeft: number;
  burstTimer: number;
  burstInterval: number;
  burstKind: 'none' | 'coilBurst' | 'sweep' | 'v2';
  burstIndex: number;
  curveToggle: number;
  /** TITAN leap: armed ground-slam on landing. */
  leapPending: boolean;
  /** METEOR dive: armed ground-slam on landing. */
  divePending: boolean;
  /** TORMENT free-fire bloom: consecutive shots widen spread. */
  spreadBloom: number;
  /** Deployable count + refill timer (canopy/drone area weapons). */
  deploys: number;
  deployTimer: number;
  /** MELEE v2 swing state (startup/active/recovery + combo queue). */
  meleeStage: number;
  meleeT: number;
  meleeQueued: boolean;
  meleeHitDone: boolean;
  meleeDashed: boolean;
  /** Whether the in-progress swing was charged (hammer/axe) — drives anim pose. */
  meleeCharged: boolean;
  /** RAILGUN charge state while fire is held. */
  chargeHeld: boolean;
  /** Last charge tier shown to the player (0/1/2) for stage-up feedback. */
  chargeStage: number;
  /** BLADE rework: seconds remaining of the EDGE counter window. */
  counterT: number;
  /** BLADE rework: last seen health — a drop arms the counter window. */
  prevHp: number;
  /** BLADE rework: anim kind of the in-progress swing ('slash'/'wave'/'airSlash'). */
  swingKind: MeleeAnimKind | null;
  /** BLADE rework: charge level (0..1) carried into the active hit frame. */
  bladeCharge: number;
  /** TYPHOON FALL: seconds remaining in the storm spin (0 = not spinning). */
  typhoonSpin: number;
  /** TYPHOON FALL: seconds until the next spin contact tick. */
  typhoonTick: number;
  /** TYPHOON FALL: >0 while the FALL jump slam is airborne (elapsed air time). */
  typhoonJump: number;
  /** TYPHOON FALL: apex slow-mo already fired for the current jump. */
  typhoonApex: boolean;
}

const newRuntime = (id: WeaponId): WeaponRuntime => {
  const def = WEAPONS[id];
  return {
    ammo: def.magSize,
    reloading: 0,
    reloadTotal: 0,
    cooldown: 0,
    heat: 0,
    heatDelay: 0,
    overheated: false,
    charge: 0,
    charging: false,
    chargeNotified: false,
    chargeTickTimer: 0,
    hold: 0,
    burstLeft: 0,
    burstTimer: 0,
    burstInterval: 0,
    burstKind: 'none',
    burstIndex: 0,
    curveToggle: 1,
    leapPending: false,
    divePending: false,
    spreadBloom: 0,
    deploys: 0,
    deployTimer: 0,
    meleeStage: 0,
    meleeT: 0,
    meleeQueued: false,
    meleeHitDone: false,
    meleeDashed: false,
    meleeCharged: false,
    chargeHeld: false,
    chargeStage: 0,
    counterT: 0,
    prevHp: -1,
    swingKind: null,
    bladeCharge: 0,
    typhoonSpin: 0,
    typhoonTick: 0,
    typhoonJump: 0,
    typhoonApex: false,
  };
};

const _right = new THREE.Vector3();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();

/** Scale a chassis WeaponDef by armory combat mods (pure; returns a copy). */
const applyWeaponMods = (def: WeaponDef, m: WeaponCombatMods): WeaponDef => ({
  ...def,
  damage: def.damage * m.damage,
  fireRate: def.fireRate * m.interval,
  reloadTime: def.reloadTime * m.reload,
  range: def.range * m.range,
  projectileSpeed: def.projectileSpeed * m.projSpeed,
  spread: def.spread * m.spread,
  charge: def.charge
    ? {
        ...def.charge,
        damage: def.charge.damage * m.damage,
        speed: def.charge.speed * m.projSpeed,
        time: def.charge.time * m.interval,
      }
    : undefined,
});

const rotateAroundY = (v: THREE.Vector3, angle: number): THREE.Vector3 => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return new THREE.Vector3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c);
};

const spreadDir = (dir: THREE.Vector3, spread: number): THREE.Vector3 => {
  const d = dir.clone().normalize();
  if (spread <= 0) return d;
  const r = Math.sqrt(Math.random()) * spread;
  const ang = Math.random() * Math.PI * 2;
  const up = Math.abs(d.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(d, up).normalize();
  const up2 = new THREE.Vector3().crossVectors(right, d).normalize();
  d.addScaledVector(right, Math.cos(ang) * r).addScaledVector(up2, Math.sin(ang) * r);
  return d.normalize();
};

export class WeaponSystem {
  private ctx: WeaponContext;
  private runtimes = new Map<number, [WeaponRuntime, WeaponRuntime]>();
  private lastSlot = new Map<number, number>();
  private defCache = new Map<number, Map<WeaponId, WeaponDef>>();

  constructor(ctx: WeaponContext) {
    this.ctx = ctx;
  }

  /** Effective weapon def for a player — chassis stats scaled by armory mods
   *  and BATTLE EVOLUTION arsenal stat blocks. */
  private defFor(player: Player): WeaponDef {
    const id = player.activeWeapon;
    const override = player.slotStats?.[player.activeSlot] ?? player.weaponStats?.[id];
    const mods = player.weaponMods?.[id];
    const base = override ? { ...WEAPONS[id], ...override } : WEAPONS[id];
    let d = base;
    if (mods) {
      let perPlayer = this.defCache.get(player.id);
      if (!perPlayer) {
        perPlayer = new Map();
        this.defCache.set(player.id, perPlayer);
      }
      const cached = perPlayer.get(id);
      if (cached) {
        d = cached;
      } else {
        d = applyWeaponMods(base, mods);
        perPlayer.set(id, d);
      }
    }
    // BATTLE EVOLUTION 3.0: per-item magazine / reload / heat overrides.
    const rs = this.profileFor(player)?.ranged?.stats;
    if (rs && (rs.magSize !== undefined || rs.reloadTime !== undefined || rs.heatPerShot !== undefined || rs.overheatAt !== undefined || rs.coolRate !== undefined)) {
      d = {
        ...d,
        magSize: Math.max(1, d.magSize + (rs.magSize ?? 0)),
        reloadTime: d.reloadTime * (rs.reloadTime ?? 1),
        heat: rs.heatPerShot !== undefined || rs.overheatAt !== undefined || rs.coolRate !== undefined
          ? {
              max: rs.overheatAt ?? d.heat?.max ?? 100,
              perShot: rs.heatPerShot ?? d.heat?.perShot ?? 0,
              coolRate: rs.coolRate ?? d.heat?.coolRate ?? 20,
              coolDelay: d.heat?.coolDelay ?? 0.4,
            }
          : d.heat,
      };
    }
    return d;
  }

  /** Effective mag size for a slot (arsenal overrides included). */
  private magSizeFor(player: Player, id: WeaponId, slot: 0 | 1): number {
    const base = player.slotStats?.[slot]?.magSize ?? player.weaponStats?.[id]?.magSize ?? WEAPONS[id].magSize;
    const dm = this.profileForSlot(player, slot)?.ranged?.stats?.magSize;
    return Math.max(1, base + (dm ?? 0));
  }

  // ---- BATTLE EVOLUTION 3.0: per-item combat profiles -----------------------

  /** Combat profile of the arsenal item equipped in a slot (null = chassis). */
  private profileForSlot(player: Player, slot: 0 | 1): WeaponProfile | null {
    const pick = player.arsenalPick;
    if (!pick) return null;
    const itemId = slot === 0 ? pick.main : pick.sub;
    if (!itemId) return null;
    return arsenalProfile(itemId) ?? null;
  }

  private profileFor(player: Player): WeaponProfile | null {
    return this.profileForSlot(player, player.activeSlot);
  }

  /** Chassis MainWeaponDef merged with the active item's combat profile:
   *  ranged/melee stat overrides, aerial modifiers, and behaviour flags. */
  private effectiveMainDef(player: Player): { md: MainWeaponDef | null; prof: WeaponProfile | null } {
    const id = player.activeWeapon;
    if (!isMainId(id)) return { md: null, prof: null };
    const md = mainDef(id as MainWeaponId);
    const prof = this.profileFor(player);
    if (!prof) return { md, prof: null };
    const out: MainWeaponDef = { ...md, flags: { ...md.flags } };
    // per-item palette: projectiles, muzzle flashes and melee FX all take the
    // arsenal item's colours so all 64 weapons read differently at a glance
    const itemId = player.activeSlot === 0 ? player.arsenalPick?.main : player.arsenalPick?.sub;
    const item = itemId ? arsenalItem(itemId) : undefined;
    if (item) {
      out.color = item.color;
      out.accent = item.accent;
    }
    if (md.kind === 'ranged' && md.ranged) {
      out.ranged = effectiveRangedParams(md, prof, !!player.grounded) ?? md.ranged;
      if (prof.ranged?.behavior?.freeFire) out.flags = { ...out.flags, chargeHold: false };
    } else if (md.kind === 'melee' && md.melee) {
      out.melee = effectiveMeleeParams(md, prof) ?? md.melee;
      const b = prof.melee?.behavior;
      const f = { ...out.flags };
      if (b?.guard) f.dash = false;
      else if (b?.dash || b?.leap || b?.spinDash) f.dash = true;
      if (b?.spinDash || b?.typhoon) f.spin = true;
      out.flags = f;
    }
    return { md: out, prof };
  }

  private initRuntime(player: Player, id: WeaponId, slot: 0 | 1): WeaponRuntime {
    const rt = newRuntime(id);
    rt.ammo = this.magSizeFor(player, id, slot);
    return rt;
  }

  ensure(player: Player): [WeaponRuntime, WeaponRuntime] {
    let rts = this.runtimes.get(player.id);
    if (!rts) {
      rts = [this.initRuntime(player, player.weapon, 0), this.initRuntime(player, player.secondary, 1)];
      this.runtimes.set(player.id, rts);
    }
    return rts;
  }

  resetPlayer(player: Player): void {
    this.runtimes.set(player.id, [this.initRuntime(player, player.weapon, 0), this.initRuntime(player, player.secondary, 1)]);
    this.lastSlot.set(player.id, player.activeSlot);
  }

  removePlayer(id: number): void {
    this.runtimes.delete(id);
    this.lastSlot.delete(id);
    this.defCache.delete(id);
  }

  clear(): void {
    this.runtimes.clear();
    this.lastSlot.clear();
    this.defCache.clear();
  }

  switchSlot(player: Player, slot: 0 | 1): void {
    if (!player.alive) return;
    // v2 loadout: SUB is a dedicated gadget slot fired with alt — no swapping.
    if (isSubId(player.secondary)) return;
    if (player.activeSlot === slot) return;
    const rts = this.ensure(player);
    const old = rts[player.activeSlot];
    old.charging = false;
    old.charge = 0;
    old.chargeNotified = false;
    old.burstLeft = 0;
    old.burstKind = 'none';
    old.hold = 0;
    old.typhoonSpin = 0;
    old.typhoonTick = 0;
    old.typhoonJump = 0;
    old.typhoonApex = false;
    player.setWeaponSlot(slot);
    const neu = rts[slot];
    neu.cooldown = Math.max(neu.cooldown, 0.22);
    neu.charging = false;
    neu.charge = 0;
    neu.hold = 0;
    neu.typhoonSpin = 0;
    neu.typhoonTick = 0;
    neu.typhoonJump = 0;
    neu.typhoonApex = false;
    this.lastSlot.set(player.id, slot);
    this.ctx.audio.reload();
  }

  getHud(player: Player): {
    ammo: number;
    maxAmmo: number;
    reloadProgress: number;
    heat: number;
    overheated: boolean;
    charge: number;
    reloading: boolean;
  } {
    const rts = this.ensure(player);
    const rt = rts[player.activeSlot];
    const def = this.defFor(player);
    return {
      ammo: rt.ammo,
      maxAmmo: def.magSize,
      reloadProgress: rt.reloading > 0 ? 1 - rt.reloading / Math.max(0.01, rt.reloadTotal) : 1,
      heat: rt.heat,
      overheated: rt.overheated,
      charge: this.normalizedCharge(player, rt),
      reloading: rt.reloading > 0,
    };
  }

  /** Live melee swing/charge state for viewmodel/PlayerModel animation. */
  getMeleeAnim(player: Player): AttackAnimState | null {
    const rts = this.runtimes.get(player.id);
    if (!rts) return null;
    const rt = rts[player.activeSlot];
    const id = player.activeWeapon;
    if (!isMainId(id)) return null;
    const { md, prof } = this.effectiveMainDef(player);
    if (!md?.melee) return null;

    // BLADE rework: charge poses are persistent states, not swings — report
    // them whenever energy is converging (phase carries the charge level,
    // clamped inside (0,1) because both renderers gate on that range)
    if (prof?.blade && rt.charging && rt.charge > 0.01) {
      const air = !player.grounded;
      return {
        kind: air ? 'airCharge' : 'charge',
        phase: Math.min(0.98, Math.max(0.02, rt.charge)),
        stage: rt.meleeStage,
        charged: rt.charge >= 0.98,
        dir: 1,
      };
    }

    // TYPHOON FALL: the FALL jump reads as a rising→diving smash; phase is
    // driven by air time so the overhead chop lands with the touchdown
    if (rt.typhoonJump > 0) {
      const tune = prof?.melee?.behavior?.typhoon;
      const air = tune ? (tune.jumpPower * 2) / 21 : 1.3;
      return {
        kind: 'smash',
        phase: Math.min(0.98, Math.max(0.02, rt.typhoonJump / Math.max(0.4, air))),
        stage: rt.meleeStage,
        charged: true,
        dir: 1,
      };
    }

    // TYPHOON FALL: the storm spin is a persistent whirl pose, not a swing —
    // the whole body pirouettes with the hammer canted outward
    if (rt.typhoonSpin > 0) {
      return {
        kind: 'typhoon',
        phase: Math.min(0.98, Math.max(0.02, (this.ctx.time * 1.2) % 1)),
        stage: rt.meleeStage,
        charged: true,
        dir: 1,
      };
    }

    if (rt.meleeT <= 0) return null;
    const mp = md.melee;
    const total = mp.startup + mp.active + mp.recovery;
    return {
      kind: rt.swingKind ?? (prof?.melee?.anim as AttackAnimState['kind'] | undefined) ?? meleeKindFor(id),
      phase: Math.min(1, rt.meleeT / total),
      stage: rt.meleeStage,
      charged: rt.meleeCharged,
      dir: rt.meleeStage % 2 === 0 ? 1 : -1,
    };
  }

  /** 0..1 normalized charge across every charge system: legacy coil/rail/hammer
   *  (`charging`), v2 railgun hold (`chargeHeld`), and v2 melee charge weapons
   *  (hammer/axe `hold` vs `chargeTime`). */
  private normalizedCharge(player: Player, rt: WeaponRuntime): number {
    if (rt.charging || rt.chargeHeld) return rt.charge;
    if (isMainId(player.activeWeapon)) {
      const { md, prof } = this.effectiveMainDef(player);
      if (md?.kind === 'melee' && md.melee && rt.meleeT <= 0 && rt.hold > 0) {
        const b = prof?.melee?.behavior;
        const chargeWeapon = !!md.flags?.groundSlam || md.flags?.dash || b?.chargePunch || player.activeWeapon === 'axe';
        if (b?.guard || chargeWeapon) {
          const denom = b?.guard ? 0.9 : (md.melee.chargeTime ?? 0.7);
          return Math.min(1, rt.hold / denom);
        }
      }
    }
    return 0;
  }

  /** Charge tiers: stage 1 at 35%, stage 2 (HIGH) at 70%, MAX chime at 95%.
   *  Each upward crossing plays a rising ping + spark burst at the chest. */
  private tickChargeStage(player: Player, rt: WeaponRuntime): void {
    const c = this.normalizedCharge(player, rt);
    const stage = c >= 0.7 ? 2 : c >= 0.35 ? 1 : 0;
    if (c <= 0.02) rt.chargeNotified = false;
    else if (stage === 2 && c >= 0.95 && !rt.chargeNotified) {
      rt.chargeNotified = true;
      this.ctx.audio.chargeReady();
    }
    if (stage > rt.chargeStage) {
      let accent = 0x2fe6ff;
      if (isMainId(player.activeWeapon)) {
        const md = mainDef(player.activeWeapon as MainWeaponId);
        accent = md.accent ?? md.color ?? accent;
      } else {
        accent = WEAPONS[player.activeWeapon]?.color ?? accent;
      }
      this.ctx.audio.chargeStage(stage);
      this.ctx.effects.burst(player.chestPosition, accent, {
        count: 8 + stage * 8,
        speed: 2.5 + stage,
        size: 0.14,
        life: 0.35,
        gravity: 0,
        drag: 3,
      });
    }
    rt.chargeStage = stage;
  }

  /** Called by Match when a disc returns to its owner. */
  onDiscReturn(player: Player): void {
    const rts = this.ensure(player);
    const rt = rts[player.activeSlot];
    const def = this.defFor(player);
    if (def.id === 'arc') {
      rt.ammo = Math.min(def.magSize, rt.ammo + 1);
      this.ctx.audio.chargeTick();
    }
  }

  onTetherAttach(player: Player): void {
    const rts = this.ensure(player);
    const rt = rts[player.activeSlot];
    const def = this.defFor(player);
    if (def.id === 'tether') rt.ammo = 1;
  }

  onTetherEnd(player: Player): void {
    const rts = this.ensure(player);
    const rt = rts[player.activeSlot];
    const def = this.defFor(player);
    if (def.id === 'tether' && rt.reloading <= 0) {
      rt.ammo = 0;
      this.startReload(player, rt, def);
    }
  }

  onAnchorRemoved(player: Player, refund: boolean): void {
    void player;
    void refund;
  }

  private muzzle(player: Player, aim: AimInfo): THREE.Vector3 {
    _right.set(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
    const origin = player.position.clone();
    origin.y += 1.32;
    origin.addScaledVector(aim.dir, 0.55).addScaledVector(_right, 0.22);
    return origin;
  }

  private convergedDir(player: Player, aim: AimInfo, origin: THREE.Vector3, spread: number): THREE.Vector3 {
    let dir = aim.dir.clone();
    if (aim.hasAimPoint) {
      const to = _v.copy(aim.aimPoint).sub(origin);
      const d = to.length();
      if (d > 2.0 && d < 140) {
        dir.copy(to).divideScalar(d).lerp(aim.dir, 0.25).normalize();
      }
    }
    return spreadDir(dir, spread);
  }

  private startReload(player: Player, rt: WeaponRuntime, def: WeaponDef): void {
    if (rt.reloading > 0) return;
    if (rt.ammo >= def.magSize) return;
    if (def.id === 'pulse' || def.id === 'hammer') return;
    rt.reloading = def.reloadTime;
    rt.reloadTotal = def.reloadTime;
    rt.charging = false;
    rt.charge = 0;
    rt.chargeNotified = false;
    rt.burstLeft = 0;
    rt.burstKind = 'none';
    player.reloadAnim = def.reloadTime;
    this.ctx.audio.reload();
    if (def.id === 'scrap') this.ctx.onScrapReload(player);
  }

  private finishReload(player: Player, rt: WeaponRuntime, def: WeaponDef): void {
    rt.ammo = def.magSize;
    rt.reloading = 0;
    rt.reloadTotal = 0;
    if (def.id === 'scrap') this.ctx.onScrapReload(player);
  }

  private muzzleFx(origin: THREE.Vector3, dir: THREE.Vector3, color: number, big = false): void {
    this.ctx.effects.burst(origin, color, {
      count: big ? 10 : 5,
      speed: big ? 9 : 6,
      size: big ? 0.2 : 0.15,
      life: 0.16,
      gravity: 0,
      drag: 3,
      direction: dir,
    });
    this.ctx.effects.flash(origin, color, big ? 26 : 12, 0.07);
  }

  tick(player: Player, intent: WeaponIntent, aim: AimInfo, dt: number): void {
    const rts = this.ensure(player);
    if (this.lastSlot.get(player.id) !== player.activeSlot) {
      this.lastSlot.set(player.id, player.activeSlot);
      rts[player.activeSlot].charging = false;
      rts[player.activeSlot].charge = 0;
      rts[player.activeSlot].burstLeft = 0;
      rts[player.activeSlot].burstKind = 'none';
    }
    if (!player.alive) return;
    const rt = rts[player.activeSlot];
    const def = this.defFor(player);

    rt.cooldown = Math.max(0, rt.cooldown - dt);
    player.moveSlow = 1;

    if (rt.reloading > 0) {
      rt.reloading -= dt;
      if (rt.reloading <= 0) this.finishReload(player, rt, def);
    }

    if (def.heat) {
      rt.heatDelay = Math.max(0, rt.heatDelay - dt);
      // heat bleeds off even while the trigger is held — sustained fire
      // stalls briefly at overheat instead of dead-locking until release
      if (rt.heatDelay <= 0) {
        rt.heat = Math.max(0, rt.heat - def.heat.coolRate * dt);
      }
      if (rt.overheated && rt.heat <= 22) rt.overheated = false;
    }

    // irregular burst shooter (coil burst / pulse sweep). 'v2' bursts are
    // timed inside tickMainV2 with the item's own params — skip here.
    if (rt.burstLeft > 0 && rt.burstKind !== 'v2') {
      rt.burstTimer -= dt;
      if (rt.burstTimer <= 0) {
        rt.burstTimer = rt.burstInterval;
        rt.burstLeft--;
        this.fireBurst(player, rt, aim, def);
      }
    }

    // manual reload / cooldown purge
    if (intent.reloadPressed) {
      if (def.id === 'pulse') {
        rt.heat = 0;
        rt.overheated = false;
        rt.heatDelay = 0.8;
        this.ctx.audio.reload();
      } else if (def.id === 'scrap') {
        if (rt.reloading <= 0 && rt.ammo < def.magSize) this.startReload(player, rt, def);
      } else if (def.magSize < 900) {
        this.startReload(player, rt, def);
      }
    }

    // WEAPON OVERHAUL 2.0 — new MAIN/SUB equipment ids bypass the legacy
    // chassis dispatch entirely. MAIN fires on `fire`, SUB on `alt`.
    if (isMainId(player.activeWeapon)) {
      this.tickMainV2(player, rt, intent, aim, dt);
      this.tickSubV2(player, rts[1], intent, aim, dt);
      return;
    }

    switch (def.id) {
      case 'coil':
        this.tickCoil(player, rt, intent, aim, dt, def);
        break;
      case 'pulse':
        this.tickPulse(player, rt, intent, aim, dt, def);
        break;
      case 'arc':
        this.tickArc(player, rt, intent, aim, dt, def);
        break;
      case 'rail':
        this.tickRail(player, rt, intent, aim, dt, def);
        break;
      case 'scrap':
        this.tickScrap(player, rt, intent, aim, dt, def);
        break;
      case 'tether':
        this.tickTether(player, rt, intent, aim, dt, def);
        break;
      case 'anchor':
        this.tickAnchor(player, rt, intent, aim, dt, def);
        break;
      case 'hammer':
        this.tickHammer(player, rt, intent, aim, dt, def);
        break;
      case 'prism':
        this.tickPrism(player, rt, intent, aim, def);
        break;
      case 'mortar':
        this.tickMortar(player, rt, intent, aim, def);
        break;
      case 'flak':
        this.tickFlak(player, rt, intent, aim, def);
        break;
      case 'thrum':
        this.tickThrum(player, rt, intent, aim, def);
        break;
      case 'tagger':
        this.tickTagger(player, rt, intent, aim, def);
        break;
      case 'vortex':
        this.tickVortex(player, rt, intent, aim, def);
        break;
      case 'kickback':
        this.tickKickback(player, rt, intent, aim, def);
        break;
    }

    this.tickChargeStage(player, rt);

    // auto reload when empty
    if (rt.reloading <= 0 && rt.burstLeft === 0) {
      if ((def.id === 'coil' || def.id === 'arc' || def.id === 'rail' || def.id === 'anchor' || def.id === 'prism' || def.id === 'mortar' || def.id === 'flak' || def.id === 'thrum' || def.id === 'tagger' || def.id === 'vortex' || def.id === 'kickback') && rt.ammo <= 0) {
        this.startReload(player, rt, def);
      } else if (def.id === 'scrap' && rt.ammo < 2) {
        this.startReload(player, rt, def);
      }
    }
  }

  // ------------------------------------------------------------------- COIL

  private tickCoil(
    player: Player,
    rt: WeaponRuntime,
    intent: WeaponIntent,
    aim: AimInfo,
    dt: number,
    def: (typeof WEAPONS)[WeaponId],
  ): void {
    if (rt.reloading > 0) {
      rt.charging = false;
      rt.charge = 0;
      return;
    }
    if (rt.charging) {
      if (intent.fireHeld) {
        rt.charge = Math.min(1, rt.charge + dt / (def.charge?.time ?? 0.85));
        if (rt.charge >= 1 && !rt.chargeNotified) {
          rt.chargeNotified = true;
          this.ctx.audio.chargeReady();
        }
      } else {
        if (rt.charge >= 0.99 && rt.ammo >= 3 && rt.cooldown <= 0 && rt.burstLeft === 0) {
          this.fireCoil(player, rt, aim, def, true);
        }
        rt.charging = false;
        rt.charge = 0;
        rt.chargeNotified = false;
      }
    }
    if (intent.firePressed && rt.cooldown <= 0 && rt.burstLeft === 0 && rt.ammo >= 1) {
      this.fireCoil(player, rt, aim, def, false);
      if (rt.ammo >= 3) {
        rt.charging = true;
        rt.charge = 0;
        rt.chargeNotified = false;
      }
    }
    if (intent.altPressed && rt.cooldown <= 0 && rt.burstLeft === 0 && rt.ammo >= 3) {
      rt.charging = false;
      rt.charge = 0;
      rt.chargeNotified = false;
      rt.burstLeft = 3;
      rt.burstKind = 'coilBurst';
      rt.burstTimer = 0;
      rt.burstInterval = 0.075;
      rt.cooldown = 0.34;
      rt.ammo -= 3;
      this.ctx.audio.chargeReady();
      if (rt.ammo <= 0) this.startReload(player, rt, def);
    }
  }

  private fireCoil(
    player: Player,
    rt: WeaponRuntime,
    aim: AimInfo,
    def: (typeof WEAPONS)[WeaponId],
    charged: boolean,
  ): void {
    const cost = charged ? 3 : 1;
    if (rt.ammo < cost) return;
    rt.ammo -= cost;
    rt.cooldown = charged ? 0.42 : def.fireRate;
    const origin = this.muzzle(player, aim);
    const dir = this.convergedDir(player, aim, origin, charged ? 0 : def.spread);
    this.ctx.projectiles.spawn({
      kind: 'bolt',
      owner: player,
      origin,
      dir,
      speed: charged ? (def.charge?.speed ?? 92) : def.projectileSpeed,
      damage: charged ? (def.charge?.damage ?? 34) : def.damage,
      color: charged ? 0x9bf6ff : def.color,
      life: def.range / (charged ? 92 : def.projectileSpeed),
      pierce: charged ? 1 : 0,
      label: 'COIL BLASTER',
      size: charged ? 0.2 : 0.13,
    });
    this.muzzleFx(origin, dir, def.color, charged);
    this.ctx.audio.shoot('coil');
    player.stats.shotsFired++;
    this.ctx.onShotFired(player, 'coil', charged);
  }

  // ------------------------------------------------------------------ PULSE

  private tickPulse(
    player: Player,
    rt: WeaponRuntime,
    intent: WeaponIntent,
    aim: AimInfo,
    dt: number,
    def: (typeof WEAPONS)[WeaponId],
  ): void {
    const heat = def.heat!;
    if (rt.burstKind === 'sweep') return;
    if (intent.altPressed && rt.cooldown <= 0) {
      if (rt.overheated) {
        // vent
        rt.heat = 0;
        rt.overheated = false;
        rt.heatDelay = 0.7;
        this.ctx.audio.reload();
        return;
      }
      rt.burstLeft = 5;
      rt.burstKind = 'sweep';
      rt.burstTimer = 0;
      rt.burstInterval = 0.045;
      rt.burstIndex = 0;
      rt.cooldown = 0.6;
      rt.heat = Math.min(100, rt.heat + 20);
      rt.heatDelay = 0.55;
      if (rt.heat >= 100) {
        rt.overheated = true;
        this.ctx.audio.explosion();
      }
      this.ctx.audio.chargeReady();
      return;
    }
    if (intent.fireHeld && rt.cooldown <= 0) {
      if (rt.overheated) return;
      this.firePulseShot(player, rt, aim, def, aim.dir, 6, def.fireRate);
      rt.heat += heat.perShot;
      rt.heatDelay = heat.coolDelay;
      if (rt.heat >= heat.max) {
        rt.heat = heat.max;
        rt.overheated = true;
        this.ctx.audio.explosion();
        this.ctx.addShake(0.25);
        const p = this.muzzle(player, aim);
        this.ctx.effects.burst(p, 0xff6b2e, { count: 24, speed: 5, size: 0.16, life: 0.5, gravity: -2 });
        if (player.isLocal) this.ctx.audio.magnetStop();
      }
    }
    void dt;
  }

  private firePulseShot(
    player: Player,
    rt: WeaponRuntime,
    aim: AimInfo,
    def: (typeof WEAPONS)[WeaponId],
    baseDir: THREE.Vector3,
    damage: number,
    cooldown: number,
  ): void {
    const origin = this.muzzle(player, aim);
    const dir = spreadDir(baseDir, def.spread);
    rt.cooldown = cooldown;
    this.ctx.projectiles.spawn({
      kind: 'bolt',
      owner: player,
      origin,
      dir,
      speed: def.projectileSpeed,
      damage,
      color: def.color,
      life: def.range / def.projectileSpeed,
      label: 'PULSE REPEATER',
      size: 0.1,
    });
    this.muzzleFx(origin, dir, def.color, false);
    this.ctx.audio.shoot('pulse');
    player.stats.shotsFired++;
    this.ctx.onShotFired(player, 'pulse', false);
  }

  // -------------------------------------------------------------------- ARC

  private tickArc(
    player: Player,
    rt: WeaponRuntime,
    intent: WeaponIntent,
    aim: AimInfo,
    dt: number,
    def: (typeof WEAPONS)[WeaponId],
  ): void {
    if (intent.altPressed) {
      const n = this.ctx.projectiles.recallDiscs(player.id);
      if (n > 0) {
        this.ctx.audio.chargeReady();
        this.ctx.effects.burst(player.chestPosition, def.color, { count: 10, speed: 4, size: 0.14, life: 0.35 });
      }
    }
    if (intent.firePressed && rt.reloading <= 0 && rt.cooldown <= 0 && rt.ammo >= 1) {
      rt.ammo--;
      rt.cooldown = def.fireRate;
      rt.curveToggle = -rt.curveToggle;
      const origin = this.muzzle(player, aim);
      const dir = this.convergedDir(player, aim, origin, 0);
      this.ctx.projectiles.spawn({
        kind: 'disc',
        owner: player,
        origin,
        dir,
        speed: def.projectileSpeed,
        damage: def.damage,
        color: def.color,
        life: 6,
        gravityScale: 0,
        bounces: 4,
        curveSign: rt.curveToggle,
        label: 'ARC DISC',
        radius: 0.3,
        size: 0.3,
      });
      this.ctx.effects.burst(origin, def.color, { count: 12, speed: 6, size: 0.16, life: 0.25, direction: dir });
      this.ctx.effects.flash(origin, def.color, 16, 0.08);
      this.ctx.audio.shoot('arc');
      player.stats.shotsFired++;
      this.ctx.onShotFired(player, 'arc', false);
    }
    void dt;
  }

  // ------------------------------------------------------------------- RAIL

  private tickRail(
    player: Player,
    rt: WeaponRuntime,
    intent: WeaponIntent,
    aim: AimInfo,
    dt: number,
    def: (typeof WEAPONS)[WeaponId],
  ): void {
    if (rt.reloading > 0) {
      rt.charging = false;
      rt.charge = 0;
      return;
    }
    if (intent.firePressed && rt.cooldown <= 0 && rt.ammo > 0 && !rt.charging) {
      rt.charging = true;
      rt.charge = 0;
      rt.chargeNotified = false;
      rt.chargeTickTimer = 0;
      this.ctx.audio.chargeTick();
    }
    if (rt.charging) {
      const chargeTime = def.charge?.time ?? 1.1;
      if (intent.fireHeld && rt.hold < 3.5) {
        rt.charge = Math.min(1, rt.charge + dt / chargeTime);
        rt.hold += dt;
        rt.chargeTickTimer -= dt;
        if (rt.chargeTickTimer <= 0 && rt.charge < 1) {
          rt.chargeTickTimer = 0.16;
          this.ctx.audio.chargeTick();
        }
        if (rt.charge >= 1 && !rt.chargeNotified) {
          rt.chargeNotified = true;
          this.ctx.audio.chargeReady();
        }
      } else {
        const charged = rt.charge >= 0.99;
        rt.charging = false;
        rt.hold = 0;
        rt.charge = 0;
        rt.chargeNotified = false;
        if (rt.ammo > 0 && rt.cooldown <= 0) {
          rt.ammo--;
          rt.cooldown = def.fireRate + (charged ? 0.3 : 0);
          this.fireRail(player, aim, def, charged);
          if (rt.ammo <= 0) this.startReload(player, rt, def);
        }
      }
    }
  }

  private fireRail(
    player: Player,
    aim: AimInfo,
    def: (typeof WEAPONS)[WeaponId],
    charged: boolean,
  ): void {
    const origin = this.muzzle(player, aim);
    const dir = this.convergedDir(player, aim, origin, 0);
    const damage = charged ? (def.charge?.damage ?? 52) : def.damage;
    let remaining = def.range;
    let pierce = charged ? 2 : 0;
    const cur = origin.clone();
    let endPoint = origin.clone().addScaledVector(dir, remaining);
    let guard = 0;
    let didHit = false;
    const hitHandles = new Set<number>();

    while (remaining > 0.2 && guard++ < 8) {
      const hit = this.ctx.physics.raycast(cur, dir, remaining, player.collider, true, (c) => !hitHandles.has(c.handle));
      if (!hit) {
        endPoint = cur.clone().addScaledVector(dir, remaining);
        break;
      }
      hitHandles.add(hit.colliderHandle);
      const p = hit.point;
      const dome = this.ctx.findDomeShell(p, player);
      if (dome) {
        this.ctx.damageDome(dome, charged ? 60 : 32);
        this.ctx.effects.impact(p, hit.normal, 0x4dffa8, charged);
        endPoint = p;
        break;
      }
      const target = this.ctx.getPlayerByCollider(hit.colliderHandle);
      if (target) {
        if (!this.ctx.isEnemy(player, target)) {
          cur.copy(p).addScaledVector(dir, 0.12);
          remaining -= hit.distance + 0.12;
          continue;
        }
        this.ctx.damageEnemy(target, player, damage, 'RAIL SPEAR', p, charged);
        didHit = true;
        this.ctx.effects.impact(p, hit.normal.clone().negate(), def.color, charged);
        if (pierce > 0) {
          pierce--;
          cur.copy(p).addScaledVector(dir, 0.15);
          remaining -= hit.distance + 0.15;
          continue;
        }
        endPoint = p;
        break;
      }
      const obj = this.ctx.getObjectByCollider(hit.colliderHandle);
      if (obj) {
        this.ctx.damageObject(obj, damage * 0.8, player);
        this.ctx.effects.impact(p, hit.normal, def.color, charged);
        const owner = player;
        void owner;
        endPoint = p;
        break;
      }
      this.ctx.effects.impact(p, hit.normal, def.color, charged);
      endPoint = p;
      break;
    }

    this.ctx.effects.beam(origin, endPoint, def.color, charged ? 0.16 : 0.07, 0.32);
    this.ctx.effects.beam(origin, endPoint, 0xffffff, charged ? 0.055 : 0.025, 0.32);
    this.ctx.effects.burst(origin, def.color, { count: charged ? 16 : 8, speed: 10, size: 0.18, life: 0.25, direction: dir, drag: 2 });
    this.ctx.effects.flash(origin, def.color, charged ? 40 : 20, 0.1);
    if (charged) {
      this.ctx.effects.ring(endPoint, def.color, 2.6, 0.4);
      this.ctx.effects.ring(origin, def.color, 2.0, 0.35);
      this.ctx.addShake(0.45);
      for (let i = 1; i < 9; i++) {
        const p = origin.clone().lerp(endPoint, i / 9);
        this.ctx.effects.burst(p, def.color, { count: 1, speed: 1.5, size: 0.16, life: 0.4, gravity: 0 });
      }
    }
    this.ctx.audio.shoot('rail');
    if (didHit) this.ctx.audio.hit();
    player.stats.shotsFired++;
    this.ctx.onShotFired(player, 'rail', charged);
  }

  // ------------------------------------------------------------------ SCRAP

  private tickScrap(
    player: Player,
    rt: WeaponRuntime,
    intent: WeaponIntent,
    aim: AimInfo,
    dt: number,
    def: (typeof WEAPONS)[WeaponId],
  ): void {
    if (rt.reloading > 0) return;
    if (intent.firePressed && rt.cooldown <= 0) {
      if (rt.ammo >= 2) {
        rt.ammo -= 2;
        rt.cooldown = def.fireRate;
        this.fireScrap(player, aim, def, 8, 9, 0.17, 0.62);
      } else {
        this.startReload(player, rt, def);
      }
    }
    if (intent.altPressed && rt.cooldown <= 0 && rt.ammo >= 6) {
      rt.ammo -= 6;
      rt.cooldown = 1.05;
      this.fireScrap(player, aim, def, 18, 11, 0.3, 0.55);
      this.ctx.addShake(0.35);
      this.ctx.effects.ring(player.chestPosition, def.color, 2.6, 0.35);
    }
    void dt;
  }

  private fireScrap(
    player: Player,
    aim: AimInfo,
    def: (typeof WEAPONS)[WeaponId],
    pellets: number,
    damage: number,
    spread: number,
    life: number,
  ): void {
    const origin = this.muzzle(player, aim);
    for (let i = 0; i < pellets; i++) {
      const dir = this.convergedDir(player, aim, origin, spread);
      this.ctx.projectiles.spawn({
        kind: 'pellet',
        owner: player,
        origin: origin.clone(),
        dir,
        speed: def.projectileSpeed,
        damage,
        color: i % 3 === 0 ? def.accent : def.color,
        life,
        gravityScale: 0.18,
        label: 'SCRAP BURST',
        radius: 0.08,
        size: 0.085,
      });
    }
    this.ctx.effects.burst(origin, def.color, { count: 18, speed: 9, size: 0.13, life: 0.3, direction: aim.dir, spread: 1.6 });
    this.ctx.effects.flash(origin, def.color, 18, 0.08);
    this.ctx.audio.shoot('scrap');
    player.stats.shotsFired++;
    this.ctx.onShotFired(player, 'scrap', pellets > 10);
  }

  // ----------------------------------------------------------------- TETHER

  private tickTether(
    player: Player,
    rt: WeaponRuntime,
    intent: WeaponIntent,
    aim: AimInfo,
    dt: number,
    def: (typeof WEAPONS)[WeaponId],
  ): void {
    const proj = this.ctx.projectiles;
    const tether = proj.getTether(player.id);
    if (intent.firePressed && rt.cooldown <= 0) {
      if (tether) {
        proj.cancelTether(player.id, true);
        rt.cooldown = 0.35;
      } else if (rt.reloading <= 0) {
        rt.cooldown = 0.55;
        rt.ammo = 0;
        const origin = this.muzzle(player, aim);
        const dir = this.convergedDir(player, aim, origin, 0);
        proj.startTether(player, origin, dir, def.range);
        this.ctx.audio.shoot('tether');
        this.ctx.effects.burst(origin, def.color, { count: 8, speed: 7, size: 0.14, life: 0.2, direction: dir });
        player.stats.shotsFired++;
        this.ctx.onShotFired(player, 'tether', false);
      }
    }
    if (intent.altPressed) {
      proj.pullTether(player);
    }
    void dt;
  }

  // ----------------------------------------------------------------- ANCHOR

  private tickAnchor(
    player: Player,
    rt: WeaponRuntime,
    intent: WeaponIntent,
    aim: AimInfo,
    dt: number,
    def: (typeof WEAPONS)[WeaponId],
  ): void {
    if (rt.reloading > 0) return;
    if (intent.firePressed && rt.cooldown <= 0 && rt.ammo > 0) {
      rt.ammo--;
      rt.cooldown = def.fireRate;
      const origin = this.muzzle(player, aim);
      const dir = this.convergedDir(player, aim, origin, 0);
      this.ctx.projectiles.spawn({
        kind: 'anchorProj',
        owner: player,
        origin,
        dir,
        speed: def.projectileSpeed,
        damage: def.damage,
        color: def.color,
        life: def.range / def.projectileSpeed + 0.1,
        label: 'ANCHOR DRIVER',
        radius: 0.18,
        size: 0.19,
      });
      this.ctx.effects.burst(origin, def.color, { count: 8, speed: 6, size: 0.14, life: 0.2, direction: dir });
      this.ctx.audio.shoot('anchor');
      player.stats.shotsFired++;
      this.ctx.onShotFired(player, 'anchor', false);
      if (rt.ammo <= 0) this.startReload(player, rt, def);
    }
    if (intent.altPressed) {
      if (this.ctx.projectiles.recallLastAnchor(player)) {
        rt.ammo = Math.min(def.magSize, rt.ammo + 1);
        rt.reloading = 0;
        this.ctx.audio.reload();
      }
    }
    void dt;
  }

  // ----------------------------------------------------------------- HAMMER

  private tickHammer(
    player: Player,
    rt: WeaponRuntime,
    intent: WeaponIntent,
    aim: AimInfo,
    dt: number,
    def: (typeof WEAPONS)[WeaponId],
  ): void {
    if (rt.charging) {
      rt.hold += dt;
      rt.charge = Math.min(1, rt.charge + dt / 0.9);
      if (rt.charge >= 1 && !rt.chargeNotified) {
        rt.chargeNotified = true;
        this.ctx.audio.chargeReady();
      }
      if (!intent.fireHeld || rt.hold > 2.4) {
        const charged = rt.charge >= 0.99;
        rt.charging = false;
        rt.hold = 0;
        const c = rt.charge;
        rt.charge = 0;
        rt.chargeNotified = false;
        rt.cooldown = charged ? 0.98 : 0.72;
        this.meleeSwing(player, aim, def, charged, c);
      }
      return;
    }
    if (intent.firePressed && rt.cooldown <= 0) {
      rt.charging = true;
      rt.charge = 0;
      rt.hold = 0;
      rt.chargeNotified = false;
      this.ctx.audio.chargeTick();
    }
  }

  private meleeSwing(
    player: Player,
    aim: AimInfo,
    def: (typeof WEAPONS)[WeaponId],
    charged: boolean,
    chargeAmt: number,
  ): void {
    const origin = player.chestPosition;
    const fwd = aim.dir.clone();
    fwd.y *= 0.35;
    fwd.normalize();
    // Stat-driven so the 32 melee arsenal items differ meaningfully.
    // Baseline (hammer def: dmg 36, range 3.2) reproduces the old 34/62 & 3.3/4.0.
    const range = charged ? def.range + 0.8 : def.range + 0.1;
    const dotMin = charged ? 0.05 : 0.3;
    const damage = charged ? def.damage * 1.72 : def.damage * 0.95;
    const label = player.slotLabels?.[player.activeSlot] ?? player.weaponLabels?.[def.id] ?? def.name;
    // GROUND BREAK is the warhammer silhouette's signature — other melee
    // arsenal weapons get a heavy directional blow instead of the slam.
    const sil = player.slotModels?.[player.activeSlot]?.sil;
    const groundBreaker = sil === undefined ? true : sil === 7;
    let hitAny = false;

    for (const p of this.ctx.getPlayers()) {
      if (!p.alive || p === player || !this.ctx.isEnemy(player, p)) continue;
      const to = p.chestPosition.clone().sub(origin);
      const dist = to.length();
      if (dist > range + 0.5) continue;
      const dirDot = to.clone().normalize().dot(fwd);
      if (dist > 1.6 && dirDot < dotMin) continue;
      const amount = Math.round(damage * (charged ? 1 : 0.92 + chargeAmt * 0.08));
      this.ctx.damageEnemy(p, player, amount, label, p.chestPosition, charged);
      const kb = to.clone().normalize();
      p.velocity.x += kb.x * (charged ? 17 : 9);
      p.velocity.z += kb.z * (charged ? 17 : 9);
      p.velocity.y += charged ? 7.5 : 3.8;
      hitAny = true;
      this.ctx.effects.impact(p.chestPosition, kb.clone().negate(), def.color, charged);
      this.ctx.audio.hit();
    }

    // objects & breakables
    for (const obj of this.ctx.magnets.objects) {
      if (obj.broken) continue;
      const to = obj.position.clone().sub(origin);
      const dist = to.length();
      const reach = range + Math.max(obj.spec.half[0], obj.spec.half[2]);
      if (dist > reach) continue;
      if (obj.breakable) this.ctx.damageObject(obj, charged ? 80 : 45, player);
      if (!obj.spec.fixed && !obj.isAnchored) {
        const kb = to.clone().normalize();
        const power = (charged ? 1.35 : 0.85) * def.damage * 1.2;
        obj.body.applyImpulse(
          { x: (kb.x + fwd.x) * power, y: (kb.y * 0.5 + 0.35) * power, z: (kb.z + fwd.z) * power },
          true,
        );
      }
    }

    // swing visual
    const center = origin.clone().addScaledVector(fwd, range * 0.55);
    this.ctx.effects.burst(center, def.color, {
      count: charged ? 34 : 16,
      speed: charged ? 11 : 7,
      size: 0.18,
      life: 0.4,
      direction: fwd,
      spread: 1.8,
    });
    this.ctx.effects.ring(center, def.color, range * 0.95, 0.3);
    this.ctx.audio.shoot('hammer');

    if (charged && !groundBreaker) {
      // HEAVY BLOW — committed strike without the GROUND BREAK shockwave.
      const center2 = origin.clone().addScaledVector(fwd, range * 0.7);
      this.ctx.effects.burst(center2, def.color, { count: 30, speed: 13, size: 0.2, life: 0.5, direction: fwd, spread: 1.1 });
      this.ctx.effects.ring(center2, def.color, range * 1.5, 0.4);
      this.ctx.effects.flash(center2, def.color, 30, 0.2);
      this.ctx.audio.explosion();
      this.ctx.addShake(0.35);
    } else if (charged) {
      // GROUND BREAK shockwave
      const ground = player.position.clone().addScaledVector(new THREE.Vector3(fwd.x, 0, fwd.z), 1.6);
      this.ctx.effects.ring(ground, 0xffd27a, 6.5, 0.55);
      this.ctx.effects.ring(ground, def.color, 4.2, 0.45);
      this.ctx.effects.ring(player.position.clone(), 0xffd27a, 8, 0.7);
      this.ctx.effects.flash(ground, def.color, 40, 0.25);
      this.ctx.effects.burst(ground, 0xffd27a, { count: 36, speed: 12, size: 0.2, life: 0.7, gravity: -14, spread: 1.2 });
      this.ctx.audio.explosion();
      this.ctx.addShake(0.75);
      for (const p of this.ctx.getPlayers()) {
        if (!p.alive || p === player || !this.ctx.isEnemy(player, p)) continue;
        const d = p.position.distanceTo(player.position);
        if (d < 6.2 && p.position.distanceTo(ground) < 6.5) {
          // avoid double-hitting the primary target at point blank
          if (d < 2.2) continue;
          this.ctx.damageEnemy(p, player, 18, 'GROUND BREAK', p.chestPosition);
          const kb = p.position.clone().sub(player.position).setY(0).normalize();
          p.velocity.x += kb.x * 8;
          p.velocity.z += kb.z * 8;
          p.velocity.y += 5;
        }
      }
      for (const obj of this.ctx.magnets.objects) {
        if (obj.spec.fixed || obj.broken) continue;
        const d = obj.position.distanceTo(player.position);
        if (d < 8.5) {
          // GROUND BREAK lifts debris and pushes objects away
          const dir = obj.position.clone().sub(player.position).normalize();
          const imp = obj.mass * (d < 4 ? 9 : 5.5);
          obj.body.applyImpulse({ x: dir.x * imp, y: obj.mass * 6.5, z: dir.z * imp }, true);
        }
      }
    }
    void hitAny;
  }

  // ------------------------------------------------------------------ PRISM

  private tickPrism(
    player: Player,
    rt: WeaponRuntime,
    intent: WeaponIntent,
    aim: AimInfo,
    def: (typeof WEAPONS)[WeaponId],
  ): void {
    if (rt.reloading > 0) return;
    if (intent.altPressed && rt.cooldown <= 0 && rt.ammo >= 3) {
      rt.ammo -= 3;
      rt.cooldown = 0.55;
      this.firePrismFan(player, aim, def, 7, 0.34, 7, 0xffd1f7, 'PRISM FLARE');
      this.ctx.addShake(0.16);
      this.ctx.effects.ring(player.chestPosition, def.color, 2.2, 0.3);
      return;
    }
    if (intent.fireHeld && rt.cooldown <= 0 && rt.ammo >= 1) {
      rt.ammo -= 1;
      rt.cooldown = def.fireRate;
      this.firePrismFan(player, aim, def, 3, 0.2, def.damage, def.color, 'PRISM CARBINE');
    }
  }

  private firePrismFan(
    player: Player,
    aim: AimInfo,
    def: (typeof WEAPONS)[WeaponId],
    count: number,
    fan: number,
    damage: number,
    color: number,
    label: string,
  ): void {
    const origin = this.muzzle(player, aim);
    const base = this.convergedDir(player, aim, origin, 0.015);
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0 : i / (count - 1) - 0.5;
      const dir = rotateAroundY(base, t * fan);
      dir.y += t * fan * 0.16;
      dir.normalize();
      this.ctx.projectiles.spawn({
        kind: 'bolt',
        owner: player,
        origin: origin.clone(),
        dir,
        speed: def.projectileSpeed,
        damage,
        color: i % 2 === 0 ? color : def.accent,
        life: def.range / def.projectileSpeed,
        label,
        size: 0.115,
        radius: 0.1,
      });
    }
    this.muzzleFx(origin, base, color, count > 3);
    this.ctx.audio.shoot('prism');
    player.stats.shotsFired++;
    this.ctx.onShotFired(player, 'prism', count > 3);
  }

  // ----------------------------------------------------------------- MORTAR

  /**
   * Ballistic lob direction for ARC MORTAR: solves the low-arc launch angle so the shell
   * lands on the aimed point (falls back to 45° when the target is out of range).
   */
  private mortarDir(aim: AimInfo, origin: THREE.Vector3, speed: number, gravityScale: number): THREE.Vector3 {
    const v2 = speed * speed;
    const g = 26 * gravityScale;
    let tx = aim.aimPoint.x - origin.x;
    const ty = aim.aimPoint.y - origin.y;
    let tz = aim.aimPoint.z - origin.z;
    if (!aim.hasAimPoint) {
      tx = aim.dir.x;
      tz = aim.dir.z;
    }
    const dxRaw = Math.hypot(tx, tz);
    const dx = Math.max(dxRaw, 2.5);
    const hx = dxRaw > 0.001 ? tx / dxRaw : aim.dir.x;
    const hz = dxRaw > 0.001 ? tz / dxRaw : aim.dir.z;
    const disc = v2 * v2 - g * (g * dx * dx + 2 * ty * v2);
    if (disc >= 0) {
      const tanA = (v2 - Math.sqrt(disc)) / (g * dx);
      const inv = 1 / Math.sqrt(1 + tanA * tanA);
      return new THREE.Vector3(hx * inv, tanA * inv, hz * inv);
    }
    return new THREE.Vector3(hx * Math.SQRT1_2, Math.SQRT1_2, hz * Math.SQRT1_2);
  }

  private tickMortar(
    player: Player,
    rt: WeaponRuntime,
    intent: WeaponIntent,
    aim: AimInfo,
    def: (typeof WEAPONS)[WeaponId],
  ): void {
    if (rt.reloading > 0) return;
    const fire = (cost: number, cooldown: number, cluster: boolean): void => {
      rt.ammo -= cost;
      rt.cooldown = cooldown;
      const origin = this.muzzle(player, aim);
      // Lobbed trajectory: ballistic low arc landing on the aimed point.
      const dir = this.mortarDir(aim, origin, def.projectileSpeed, 1.6);
      this.ctx.projectiles.spawn({
        kind: 'mortar',
        owner: player,
        origin,
        dir,
        speed: def.projectileSpeed,
        damage: 18,
        color: def.color,
        accentColor: def.accent,
        life: def.range / def.projectileSpeed + 0.25,
        gravityScale: 1.6,
        label: cluster ? 'CLUSTER SHELL' : 'ARC MORTAR',
        radius: 0.32,
        size: cluster ? 0.3 : 0.26,
        explodeRadius: cluster ? 4.2 : 4.6,
        explodeDamage: cluster ? 40 : def.damage,
        cluster: cluster ? 3 : 0,
      });
      this.muzzleFx(origin, dir, def.color, true);
      this.ctx.audio.shoot('mortar');
      player.stats.shotsFired++;
      this.ctx.onShotFired(player, 'mortar', cluster);
      this.ctx.addShake(cluster ? 0.22 : 0.14);
    };
    if (intent.altPressed && rt.cooldown <= 0 && rt.ammo >= 3) {
      fire(3, 1.5, true);
      return;
    }
    if (intent.firePressed && rt.cooldown <= 0 && rt.ammo >= 1) {
      fire(1, def.fireRate, false);
    }
  }

  // ------------------------------------------------------------------- FLAK

  private tickFlak(
    player: Player,
    rt: WeaponRuntime,
    intent: WeaponIntent,
    aim: AimInfo,
    def: (typeof WEAPONS)[WeaponId],
  ): void {
    if (rt.reloading > 0) return;
    const fire = (cost: number, cooldown: number, alt: boolean): void => {
      rt.ammo -= cost;
      rt.cooldown = cooldown;
      const origin = this.muzzle(player, aim);
      const dir = this.convergedDir(player, aim, origin, 0.012);
      this.ctx.projectiles.spawn({
        kind: 'flak',
        owner: player,
        origin,
        dir,
        speed: def.projectileSpeed,
        damage: def.damage,
        color: def.color,
        accentColor: alt ? 0xfff2a8 : def.accent,
        life: def.range / def.projectileSpeed,
        gravityScale: 0.12,
        label: alt ? 'AIRBURST BARRAGE' : 'FLAK CANNON',
        radius: 0.22,
        size: alt ? 0.26 : 0.2,
        burstCount: alt ? 16 : 10,
        burstDamage: alt ? 10 : 9,
        burstSpeed: alt ? 40 : 34,
      });
      this.muzzleFx(origin, dir, def.color, alt);
      this.ctx.audio.shoot('flak');
      player.stats.shotsFired++;
      this.ctx.onShotFired(player, 'flak', alt);
      this.ctx.addShake(alt ? 0.24 : 0.14);
    };
    if (intent.altPressed && rt.cooldown <= 0 && rt.ammo >= 2) {
      fire(2, 1.1, true);
      return;
    }
    if (intent.firePressed && rt.cooldown <= 0 && rt.ammo >= 1) {
      fire(1, def.fireRate, false);
    }
  }

  // ------------------------------------------------------------------ THRUM

  private tickThrum(
    player: Player,
    rt: WeaponRuntime,
    intent: WeaponIntent,
    aim: AimInfo,
    def: (typeof WEAPONS)[WeaponId],
  ): void {
    if (rt.reloading > 0) return;
    const fire = (alt: boolean): void => {
      rt.ammo -= alt ? 2 : 1;
      rt.cooldown = alt ? def.fireRate * 1.6 : def.fireRate;
      const origin = this.muzzle(player, aim);
      const dir = this.convergedDir(player, aim, origin, def.spread);
      this.ctx.projectiles.spawn({
        kind: 'thrum',
        owner: player,
        origin,
        dir,
        speed: def.projectileSpeed,
        damage: alt ? def.damage * 1.5 : def.damage,
        color: alt ? 0xffe1a0 : def.color,
        accentColor: def.accent,
        life: def.range / def.projectileSpeed,
        label: alt ? 'RESONANCE SURGE' : 'THRUM SHELL',
        radius: 0.2,
        size: alt ? 0.24 : 0.18,
        explodeRadius: alt ? 9.5 : 6.5,
        explodeDamage: alt ? 30 : 20,
      });
      this.muzzleFx(origin, dir, def.color, alt);
      this.ctx.audio.shoot('thrum');
      player.stats.shotsFired++;
      this.ctx.onShotFired(player, 'thrum', alt);
      this.ctx.addShake(alt ? 0.3 : 0.16);
    };
    if (intent.altPressed && rt.cooldown <= 0 && rt.ammo >= 2) {
      fire(true);
      return;
    }
    if (intent.firePressed && rt.cooldown <= 0 && rt.ammo >= 1) {
      fire(false);
    }
  }

  // ------------------------------------------------------------------ TAGGER

  private tickTagger(
    player: Player,
    rt: WeaponRuntime,
    intent: WeaponIntent,
    aim: AimInfo,
    def: (typeof WEAPONS)[WeaponId],
  ): void {
    if (rt.reloading > 0) return;
    if (intent.fireHeld && rt.cooldown <= 0 && rt.ammo >= 1) {
      rt.ammo -= 1;
      rt.cooldown = def.fireRate;
      rt.curveToggle = -rt.curveToggle;
      const origin = this.muzzle(player, aim);
      const dir = this.convergedDir(player, aim, origin, def.spread);
      this.ctx.projectiles.spawn({
        kind: 'tag',
        owner: player,
        origin,
        dir,
        speed: def.projectileSpeed,
        damage: def.damage,
        color: rt.curveToggle > 0 ? 0x6fd8ff : 0xffa42e,
        accentColor: def.accent,
        life: def.range / def.projectileSpeed,
        curveSign: rt.curveToggle,
        label: rt.curveToggle > 0 ? 'POLARITY TAG +' : 'POLARITY TAG -',
        radius: 0.09,
        size: 0.11,
      });
      this.muzzleFx(origin, dir, rt.curveToggle > 0 ? 0x6fd8ff : 0xffa42e, false);
      this.ctx.audio.shoot('tagger');
      player.stats.shotsFired++;
      this.ctx.onShotFired(player, 'tagger', false);
    }
  }

  // ------------------------------------------------------------------ VORTEX

  private tickVortex(
    player: Player,
    rt: WeaponRuntime,
    intent: WeaponIntent,
    aim: AimInfo,
    def: (typeof WEAPONS)[WeaponId],
  ): void {
    if (rt.reloading > 0) return;
    const fire = (alt: boolean): void => {
      rt.ammo -= alt ? 2 : 1;
      rt.cooldown = alt ? def.fireRate * 1.5 : def.fireRate;
      const origin = this.muzzle(player, aim);
      // ballistic lob onto the aimed point, like the arc mortar
      const dir = this.mortarDir(aim, origin, def.projectileSpeed, 1.35);
      this.ctx.projectiles.spawn({
        kind: 'vortex',
        owner: player,
        origin,
        dir,
        speed: def.projectileSpeed,
        damage: def.damage * 0.5,
        color: def.color,
        accentColor: def.accent,
        life: def.range / def.projectileSpeed + 0.5,
        gravityScale: 1.35,
        label: alt ? 'VORTEX LOB' : 'GRAVITY SHELL',
        radius: 0.28,
        size: alt ? 0.32 : 0.26,
        explodeRadius: alt ? 6.2 : 4.5,
        explodeDamage: alt ? 42 : def.damage,
      });
      this.muzzleFx(origin, dir, def.color, true);
      this.ctx.audio.shoot('vortex');
      player.stats.shotsFired++;
      this.ctx.onShotFired(player, 'vortex', alt);
      this.ctx.addShake(alt ? 0.26 : 0.16);
    };
    if (intent.altPressed && rt.cooldown <= 0 && rt.ammo >= 2) {
      fire(true);
      return;
    }
    if (intent.firePressed && rt.cooldown <= 0 && rt.ammo >= 1) {
      fire(false);
    }
  }

  // ---------------------------------------------------------------- KICKBACK

  private tickKickback(
    player: Player,
    rt: WeaponRuntime,
    intent: WeaponIntent,
    aim: AimInfo,
    def: (typeof WEAPONS)[WeaponId],
  ): void {
    if (rt.reloading > 0) return;
    const proj = this.ctx.projectiles;
    if (intent.altPressed && rt.cooldown <= 0) {
      const n = proj.detonateCharges(player);
      if (n > 0) {
        rt.cooldown = 0.4;
        this.ctx.addShake(0.3);
        this.ctx.effects.ring(player.chestPosition, def.color, 3, 0.4);
      }
      return;
    }
    if (intent.firePressed && rt.cooldown <= 0 && rt.ammo >= 1) {
      // follow-up fire detonates planted charges, then lays a new one
      const chained = proj.countCharges(player.id) > 0;
      if (chained) {
        proj.detonateCharges(player);
        this.ctx.addShake(0.22);
      }
      rt.ammo -= 1;
      rt.cooldown = chained ? def.fireRate * 0.8 : def.fireRate;
      const origin = this.muzzle(player, aim);
      const dir = this.convergedDir(player, aim, origin, def.spread);
      proj.spawn({
        kind: 'charge',
        owner: player,
        origin,
        dir,
        speed: def.projectileSpeed,
        damage: 4,
        color: def.color,
        accentColor: def.accent,
        life: def.range / def.projectileSpeed,
        gravityScale: 0.15,
        label: 'KICKBACK CHARGE',
        radius: 0.1,
        size: 0.12,
      });
      this.muzzleFx(origin, dir, def.color, chained);
      this.ctx.audio.shoot('kickback');
      player.stats.shotsFired++;
      this.ctx.onShotFired(player, 'kickback', chained);
    }
  }

  // ------------------------------------------------------------------ burst
  private fireBurst(
    player: Player,
    rt: WeaponRuntime,
    aim: AimInfo,
    def: (typeof WEAPONS)[WeaponId],
  ): void {
    if (rt.burstKind === 'coilBurst') {
      if (rt.ammo < 1) {
        rt.burstLeft = 0;
        rt.burstKind = 'none';
        return;
      }
      rt.ammo--;
      const origin = this.muzzle(player, aim);
      const dir = this.convergedDir(player, aim, origin, 0.03);
      this.ctx.projectiles.spawn({
        kind: 'bolt',
        owner: player,
        origin,
        dir,
        speed: def.projectileSpeed + 6,
        damage: 11,
        color: 0x9bf6ff,
        life: def.range / def.projectileSpeed,
        label: 'COIL BURST',
        size: 0.14,
      });
      this.muzzleFx(origin, dir, 0x2fe6ff, false);
      this.ctx.audio.shoot('coil');
      player.stats.shotsFired++;
      this.ctx.onShotFired(player, 'coil', false);
      if (rt.burstLeft <= 0) rt.burstKind = 'none';
    } else if (rt.burstKind === 'sweep') {
      const angles = [-0.4, -0.2, 0, 0.2, 0.4];
      const angle = angles[rt.burstIndex % angles.length];
      rt.burstIndex++;
      const dir = spreadDir(rotateAroundY(aim.dir, angle), 0.02);
      this.firePulseShot(player, rt, aim, def, dir, 7, 0.03);
      rt.heat = Math.min(100, rt.heat + 2.2);
      if (rt.burstLeft <= 0) {
        rt.burstKind = 'none';
        rt.cooldown = 0.5;
      } else {
        rt.cooldown = 0.05;
      }
    }
  }

  // =========================================================================
  // WEAPON OVERHAUL 2.0 — MAIN v2 (16 weapons) + SUB gadgets (6)
  // =========================================================================

  /** MAIN weapon tick for the 16 chassis ids, driven by the equipped item's
   *  combat profile (BATTLE EVOLUTION 3.0 — all 64 weapons fight differently). */
  private tickMainV2(
    player: Player,
    rt: WeaponRuntime,
    intent: WeaponIntent,
    aim: AimInfo,
    dt: number,
  ): void {
    const id = player.activeWeapon as MainWeaponId;
    const { md, prof } = this.effectiveMainDef(player);
    if (!md) return;
    const def = this.defFor(player);

    // melee has no ammo pool — dispatch before the ammo gate
    if (md.kind === 'melee' && md.melee) {
      // BLADE CLASS REWORK: magnetic splatana items run their own kit
      if (prof?.blade) {
        this.tickBlade(player, rt, intent, aim, md, prof, dt);
      } else if (prof?.melee?.behavior?.typhoon) {
        this.tickTyphoon(player, rt, intent, aim, md, prof, dt);
      } else {
        this.tickMeleeV2(player, rt, intent, aim, md, dt);
      }
      this.tickChargeStage(player, rt);
      return;
    }

    // deployable refill + consecutive-shot bloom decay
    if (rt.deployTimer > 0) {
      rt.deployTimer -= dt;
      if (rt.deployTimer <= 0 && rt.deploys > 0) rt.deploys--;
    }
    rt.spreadBloom = Math.max(0, rt.spreadBloom - dt * 0.9);

    // reload countdown is handled by tick(); trigger reload on empty / manual
    if (intent.reloadPressed && rt.reloading <= 0 && rt.ammo < def.magSize) {
      this.startReload(player, rt, def);
    }
    if (rt.reloading <= 0 && rt.ammo <= 0 && def.magSize > 0) {
      this.startReload(player, rt, def);
    }
    if (rt.reloading > 0 || rt.ammo <= 0) {
      this.tickChargeStage(player, rt);
      return;
    }

    const r = md.ranged!;

    // AR/SMG doctrine: every assault & SMG class item is full-auto while the
    // trigger is held — no burst gaps, no release-to-fire, no overheat
    // lockout. Other classes keep their per-weapon fire modes.
    const holdAuto = prof?.cls === 'assault' || prof?.cls === 'smg';

    // aerial fire restriction — weapons flagged air.fire===false cannot
    // trigger while airborne (charge/converge handled per-case)
    const airBlocked = !player.grounded && prof?.air?.fire === false;
    const fi: WeaponIntent = airBlocked
      ? { ...intent, fireHeld: false, fireReleased: false, firePressed: false }
      : intent;
    // heavy/precision items steady the user less while airborne — charging
    // or converging in the air costs mobility (QUILL, LULLABY, DEADYE…)
    if (!player.grounded && prof?.air?.moveMult && (rt.charging || rt.chargeHeld || rt.hold > 0)) {
      player.moveSlow = Math.min(player.moveSlow, prof.air.moveMult);
    }

    // timed burst fire (carbine family + burstCount profiles like WASP) —
    // assault/SMG items bypass bursts entirely: hold = continuous fire
    const burstN = holdAuto ? 0 : Math.max(
      0,
      Math.round(prof?.ranged?.behavior?.burstCount ?? (id === 'carbine' ? r.coverage : 0)),
    );
    if (burstN > 0 && rt.burstLeft > 0 && rt.burstKind === 'v2') {
      this.tickV2Burst(player, rt, aim, dt, md, r, id);
      if (rt.burstLeft <= 0) rt.cooldown = Math.max(rt.cooldown, r.interval * 0.4);
    }
    if (rt.cooldown > 0) {
      this.tickChargeStage(player, rt);
      return;
    }

    // generic burst trigger — one pull starts a timed burst; keeping the
    // trigger held chains bursts back-to-back until the mag runs dry
    if (burstN > 0 && rt.burstLeft <= 0 && (fi.fireReleased || fi.fireHeld)) {
      rt.cooldown = r.interval;
      rt.burstLeft = burstN;
      rt.burstTimer = 0;
      rt.burstInterval = prof?.ranged?.behavior?.burstInterval ?? 0.075;
      rt.burstKind = 'v2';
      this.tickChargeStage(player, rt);
      return;
    }

    const fire = (dir: THREE.Vector3, dmg: number, opts: Partial<Parameters<ProjectileSystem['spawn']>[0]> = {}): void => {
      const origin = this.muzzle(player, aim);
      this.ctx.projectiles.spawn({
        kind: 'bolt', owner: player, origin, dir,
        speed: r.projectileSpeed, damage: dmg,
        color: md.color, accentColor: md.accent,
        life: r.range / r.projectileSpeed,
        label: md.role, radius: 0.12, size: 0.12,
        ...opts,
      });
    };

    const rb = prof?.ranged?.behavior;

    switch (id) {
      // ---------------------------------------------------------- VECTOR
      case 'vector': {
        if ((r.automatic || holdAuto) ? fi.fireHeld : fi.fireReleased) {
          rt.ammo--; rt.cooldown = r.interval;
          const o = this.muzzle(player, aim);
          fire(this.convergedDir(player, aim, o, r.spread), r.damage);
          this.muzzleFx(o, aim.dir, md.color);
          this.ctx.audio.shoot(md.sfx);
          player.stats.shotsFired++;
          this.ctx.onShotFired(player, id as WeaponId, false);
        }
        break;
      }
      // ------------------------------------------------------------ SMG
      case 'smg': {
        if (rt.overheated) break;
        if ((r.automatic || holdAuto) ? fi.fireHeld : fi.fireReleased) {
          rt.ammo--; rt.cooldown = r.interval;
          // assault/SMG items never overheat — hold fire runs to empty
          if (!holdAuto) {
            rt.heat = Math.min(r.overheatAt ?? 100, rt.heat + (r.heatPerShot ?? 4));
            rt.heatDelay = 0.55;
            if (rt.heat >= (r.overheatAt ?? 100)) { rt.overheated = true; rt.heat = r.overheatAt ?? 100; }
          }
          const o = this.muzzle(player, aim);
          fire(this.convergedDir(player, aim, o, r.spread), r.damage, { color: md.color });
          this.muzzleFx(o, aim.dir, md.color);
          this.ctx.audio.shoot(md.sfx);
          player.stats.shotsFired++;
          this.ctx.onShotFired(player, id as WeaponId, false);
        }
        break;
      }
      // -------------------------------------------------------- CARBINE
      // burst handled generically above via coverage/burstCount — except
      // assault/SMG items (ORACLE), which fire continuously while held
      case 'carbine': {
        if (holdAuto && fi.fireHeld) {
          rt.ammo--; rt.cooldown = r.interval;
          const o = this.muzzle(player, aim);
          fire(this.convergedDir(player, aim, o, r.spread), r.damage);
          this.muzzleFx(o, aim.dir, md.color);
          this.ctx.audio.shoot(md.sfx);
          player.stats.shotsFired++;
          this.ctx.onShotFired(player, id as WeaponId, false);
        }
        break;
      }
      // -------------------------------------------------------- SCATTER
      case 'scatter': {
        if (r.automatic ? fi.fireHeld : fi.fireReleased) {
          rt.ammo--; rt.cooldown = r.interval;
          const mo = this.muzzle(player, aim);
          const twin = !!rb?.twin;
          const fans = twin ? [-1, 1] : [0];
          _right.set(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
          for (const side of fans) {
            const o = mo.clone().addScaledVector(_right, side * 0.24);
            const n = Math.max(1, Math.round(r.coverage));
            for (let i = 0; i < n; i++) {
              const t = n === 1 ? 0 : (i / (n - 1) - 0.5);
              const dir = spreadDir(
                rotateAroundY(rotateAroundY(aim.dir, side * 0.32), t * r.spread * 2.4),
                r.spread * 0.5,
              );
              fire(dir, r.damage * (1 - (r.falloff ?? 0) * 0.35), {
                kind: 'pellet', color: md.color, radius: 0.08, size: 0.09,
                life: r.range / r.projectileSpeed, origin: o,
              });
            }
          }
          this.muzzleFx(mo, aim.dir, md.color, true);
          this.ctx.audio.shoot(md.sfx);
          player.stats.shotsFired++;
          this.ctx.onShotFired(player, id as WeaponId, false);
          this.ctx.addShake(twin ? 0.3 : 0.22);
        }
        break;
      }
      // -------------------------------------------------------- RAILGUN
      case 'railgun': {
        const chg = rb?.charge;
        const chargeTime = chg?.time ?? 1.1;
        const maxMult = chg?.maxMult ?? 0.9;
        // TORMENT: free-fire precision rifle with spread bloom
        if (rb?.freeFire) {
          if (fi.fireReleased) {
            rt.ammo--; rt.cooldown = r.interval;
            const o = this.muzzle(player, aim);
            const spread = r.spread * (1 + rt.spreadBloom);
            rt.spreadBloom = Math.min(0.8, rt.spreadBloom + 0.18);
            fire(this.convergedDir(player, aim, o, spread), r.damage, {
              kind: 'bolt', pierce: 1, size: 0.16, radius: 0.16,
            });
            this.muzzleFx(o, aim.dir, md.color);
            this.ctx.audio.shoot(md.sfx);
            player.stats.shotsFired++;
            this.ctx.onShotFired(player, id as WeaponId, false);
          }
          break;
        }
        if (fi.fireHeld && rt.cooldown <= 0) {
          if (!rt.chargeHeld) { rt.chargeHeld = true; rt.charge = 0; }
          rt.charge = Math.min(1, rt.charge + dt / chargeTime);
          rt.cooldown = 0; // stay in the charge branch every frame while held
          if (Math.floor(rt.charge * 8) !== Math.floor((rt.charge - dt / chargeTime) * 8)) {
            this.ctx.audio.chargeTick();
          }
          // charge glow at muzzle
          if (Math.random() < dt * 30) {
            const o = this.muzzle(player, aim);
            this.ctx.effects.burst(o, md.accent, { count: 1, speed: 2, size: 0.1, life: 0.25, gravity: 0 });
          }
        } else if (rt.chargeHeld) {
          rt.chargeHeld = false;
          const c = rt.charge;
          rt.charge = 0;
          if (c > 0.12) {
            rt.ammo--; rt.cooldown = r.interval;
            const o = this.muzzle(player, aim);
            const dmg = r.damage * (0.6 + maxMult * c);
            const dir = this.convergedDir(player, aim, o, r.spread);
            fire(dir, dmg, {
              kind: 'bolt', pierce: Math.round(r.coverage * (0.5 + c)),
              speed: r.projectileSpeed * (0.8 + 0.5 * c), size: 0.2, radius: 0.2,
            });
            this.muzzleFx(o, aim.dir, md.accent, true);
            this.ctx.audio.shoot('rail');
            player.stats.shotsFired++;
            this.ctx.onShotFired(player, id as WeaponId, c > 0.85);
            this.ctx.addShake(0.3 + c * 0.3);
          }
        }
        break;
      }
      // ------------------------------------------------------------ DISC
      case 'disc': {
        // QUILL: hold to converge the pellet fan, release to fire
        if (rb?.converge) {
          if (fi.fireHeld && rt.cooldown <= 0) {
            if (!rt.charging) { rt.charging = true; rt.charge = 0; }
            rt.charge = Math.min(1, rt.charge + dt / 0.9);
            rt.cooldown = 0;
            player.moveSlow = prof?.air?.moveMult ?? 0.85;
            if (Math.random() < dt * 24) {
              const o = this.muzzle(player, aim);
              this.ctx.effects.burst(o, md.accent, { count: 1, speed: 1.5, size: 0.09, life: 0.2, gravity: 0 });
            }
            break;
          }
          if (rt.charging) {
            rt.charging = false;
            const c = rt.charge;
            rt.charge = 0;
            if (c > 0.15) {
              rt.ammo--; rt.cooldown = r.interval;
              const o = this.muzzle(player, aim);
              const n = Math.max(1, Math.round(r.coverage));
              const conv = 1 - 0.78 * c;
              for (let i = 0; i < n; i++) {
                const t = n === 1 ? 0 : (i / (n - 1) - 0.5);
                const dir = spreadDir(rotateAroundY(aim.dir, t * r.spread * 2.4 * conv), r.spread * 0.4 * conv);
                fire(dir, r.damage * (0.85 + 0.45 * c), {
                  kind: 'pellet', color: md.color, radius: 0.09, size: 0.1,
                  life: r.range / r.projectileSpeed,
                });
              }
              this.muzzleFx(o, aim.dir, md.accent, c > 0.6);
              this.ctx.audio.shoot(md.sfx);
              player.stats.shotsFired++;
              this.ctx.onShotFired(player, id as WeaponId, c > 0.8);
              this.ctx.addShake(0.15 + c * 0.2);
            }
          }
          break;
        }
        if (fi.fireReleased) {
          rt.ammo--; rt.cooldown = r.interval;
          const o = this.muzzle(player, aim);
          this.ctx.projectiles.spawn({
            kind: 'disc', owner: player, origin: o,
            dir: this.convergedDir(player, aim, o, r.spread),
            speed: r.projectileSpeed, damage: r.damage,
            color: md.color, accentColor: md.accent,
            life: r.range / r.projectileSpeed + 1.6,
            curveSign: player.id % 2 === 0 ? 1 : -1,
            bounces: 4, label: md.role, radius: 0.3, size: 0.3,
          });
          this.muzzleFx(o, aim.dir, md.color, true);
          this.ctx.audio.shoot(md.sfx);
          player.stats.shotsFired++;
          this.ctx.onShotFired(player, id as WeaponId, false);
        }
        break;
      }
      // ---------------------------------------------------------- LOBBER
      case 'lobber': {
        if (fi.fireReleased) {
          rt.ammo--; rt.cooldown = r.interval;
          const cl = rb?.cluster ?? 0;
          const o = this.muzzle(player, aim);
          if (cl > 0) {
            // BARRAGE: fan of sub-munitions, each lobs independently
            for (let k = 0; k < cl; k++) {
              const off = (k - (cl - 1) / 2) * 0.14;
              const dir = this.mortarDir(aim, o, r.projectileSpeed, r.gravity ?? 1.4);
              const d = rotateAroundY(dir, off);
              this.ctx.projectiles.spawn({
                kind: 'vortex', owner: player, origin: o, dir: d,
                speed: r.projectileSpeed, damage: r.damage * 0.4,
                color: md.color, accentColor: md.accent,
                life: r.range / r.projectileSpeed + 0.6,
                gravityScale: r.gravity ?? 1.4,
                label: md.role, radius: 0.24, size: 0.24,
                explodeRadius: (r.explodeRadius ?? 5.5) * 0.7,
                explodeDamage: (r.explodeDamage ?? r.damage) * 0.6,
              });
            }
          } else {
            const dir = this.mortarDir(aim, o, r.projectileSpeed, r.gravity ?? 1.4);
            this.ctx.projectiles.spawn({
              kind: 'vortex', owner: player, origin: o, dir,
              speed: r.projectileSpeed, damage: r.damage * 0.5,
              color: md.color, accentColor: md.accent,
              life: r.range / r.projectileSpeed + 0.6,
              gravityScale: r.gravity ?? 1.4,
              label: md.role, radius: 0.3, size: 0.3,
              explodeRadius: r.explodeRadius ?? 5.5,
              explodeDamage: r.explodeDamage ?? r.damage,
            });
          }
          this.muzzleFx(o, aim.dir, md.color, true);
          this.ctx.audio.shoot(md.sfx);
          player.stats.shotsFired++;
          this.ctx.onShotFired(player, id as WeaponId, false);
          this.ctx.addShake(0.2);
        }
        break;
      }
      // ------------------------------------------------------------ FLAK
      case 'flak': {
        const dep = rb?.deploy;
        const depMax = rb?.deployMax ?? 2;
        if (dep && rt.deploys >= depMax) {
          rt.cooldown = 0.6;
          break;
        }
        if (fi.fireReleased) {
          rt.ammo--; rt.cooldown = r.interval;
          const o = this.muzzle(player, aim);
          if (dep === 'flakzone') {
            // CANOPY: slow drifting airburst zone — area denial
            rt.deploys++;
            rt.deployTimer = 4;
            this.ctx.projectiles.spawn({
              kind: 'flak', owner: player, origin: o,
              dir: this.convergedDir(player, aim, o, 0.01),
              speed: 9, damage: r.damage,
              color: md.color, accentColor: md.accent,
              life: 6.5, gravityScale: 0,
              label: md.role, radius: 0.34, size: 0.34,
              burstCount: Math.round(r.coverage), burstDamage: r.damage * 0.55,
              burstSpeed: 30, explodeRadius: (r.explodeRadius ?? 4) * 20,
            });
          } else {
            // SKYHOOK: homing flak shell once lock-on completes
            let trackId = -1;
            if (rb?.track) trackId = this.acquireTrack(player, aim) ?? -1;
            this.ctx.projectiles.spawn({
              kind: 'flak', owner: player, origin: o,
              dir: this.convergedDir(player, aim, o, r.spread),
              speed: r.projectileSpeed, damage: r.damage,
              color: md.color, accentColor: md.accent,
              life: r.range / r.projectileSpeed,
              gravityScale: 0.12, label: md.role, radius: 0.22, size: 0.22,
              burstCount: Math.round(r.coverage), burstDamage: r.damage * 0.8,
              burstSpeed: 36,
              trackId, trackTime: rb?.track ?? 0,
            });
          }
          this.muzzleFx(o, aim.dir, md.color);
          this.ctx.audio.shoot(md.sfx);
          player.stats.shotsFired++;
          this.ctx.onShotFired(player, id as WeaponId, false);
        }
        break;
      }
      // ------------------------------------------------------- RESONANCE
      case 'resonance': {
        const dep = rb?.deploy;
        const depMax = rb?.deployMax ?? 2;
        if (dep && rt.deploys >= depMax) {
          rt.cooldown = 0.8;
          break;
        }
        // LULLABY: hold-to-charge mega resonance pulse
        if (rb?.charge) {
          const chg = rb.charge;
          if (fi.fireHeld && rt.cooldown <= 0) {
            if (!rt.chargeHeld) { rt.chargeHeld = true; rt.charge = 0; }
            rt.charge = Math.min(1, rt.charge + dt / chg.time);
            rt.cooldown = 0;
            if (Math.random() < dt * 20) {
              const o = this.muzzle(player, aim);
              this.ctx.effects.burst(o, md.accent, { count: 1, speed: 1.5, size: 0.1, life: 0.22, gravity: 0 });
            }
            break;
          }
          if (rt.chargeHeld) {
            rt.chargeHeld = false;
            const c = rt.charge;
            rt.charge = 0;
            if (c > 0.12) {
              rt.ammo--; rt.cooldown = r.interval;
              const o = this.muzzle(player, aim);
              this.ctx.projectiles.spawn({
                kind: 'thrum', owner: player, origin: o,
                dir: this.convergedDir(player, aim, o, r.spread * (1 - 0.5 * c)),
                speed: r.projectileSpeed * (0.85 + 0.4 * c),
                damage: r.damage * (0.7 + chg.maxMult * c),
                color: md.color, accentColor: md.accent,
                life: r.range / r.projectileSpeed,
                label: md.role, radius: 0.24 + c * 0.1, size: 0.24 + c * 0.1,
                explodeRadius: (r.explodeRadius ?? 7) * (0.8 + 0.6 * c),
                explodeDamage: (r.explodeDamage ?? r.damage) * (0.8 + 0.8 * c),
              });
              this.muzzleFx(o, aim.dir, md.accent, c > 0.6);
              this.ctx.audio.shoot(md.sfx);
              player.stats.shotsFired++;
              this.ctx.onShotFired(player, id as WeaponId, c > 0.8);
              this.ctx.addShake(0.15 + c * 0.25);
            }
          }
          break;
        }
        if (r.automatic ? fi.fireHeld : fi.fireReleased) {
          rt.ammo--; rt.cooldown = r.interval;
          const o = this.muzzle(player, aim);
          if (dep === 'drone') {
            // DRONE: slow resonance emitter that roams and pulses
            rt.deploys++;
            rt.deployTimer = 5;
            this.ctx.projectiles.spawn({
              kind: 'thrum', owner: player, origin: o,
              dir: this.convergedDir(player, aim, o, 0.02),
              speed: 11, damage: r.damage,
              color: md.color, accentColor: md.accent,
              life: 5.5, gravityScale: 0.04,
              label: md.role, radius: 0.26, size: 0.26,
              explodeRadius: r.explodeRadius ?? 10, explodeDamage: r.explodeDamage ?? r.damage,
            });
          } else {
            this.ctx.projectiles.spawn({
              kind: 'thrum', owner: player, origin: o,
              dir: this.convergedDir(player, aim, o, r.spread),
              speed: r.projectileSpeed, damage: r.damage,
              color: md.color, accentColor: md.accent,
              life: r.range / r.projectileSpeed,
              label: md.role, radius: 0.2, size: 0.2,
              explodeRadius: r.explodeRadius ?? 7, explodeDamage: r.explodeDamage ?? r.damage,
            });
          }
          this.muzzleFx(o, aim.dir, md.color);
          this.ctx.audio.shoot(md.sfx);
          player.stats.shotsFired++;
          this.ctx.onShotFired(player, id as WeaponId, false);
        }
        break;
      }
      // ------------------------------------------------------- RECLAIMER
      case 'reclaimer': {
        if (fi.fireReleased) {
          rt.ammo--; rt.cooldown = r.interval;
          const o = this.muzzle(player, aim);
          const shards = rb?.multiShard ?? 0;
          if (shards > 0) {
            // MAGNETAR: fan of reclaimed shards
            for (let k = 0; k < shards; k++) {
              const off = (k - (shards - 1) / 2) * 0.22;
              fire(spreadDir(rotateAroundY(aim.dir, off), r.spread * 0.6), r.damage * 0.7, {
                kind: 'bolt', size: 0.13, radius: 0.12,
              });
            }
          } else {
            // BASTION pierce / standard compacted slug
            fire(this.convergedDir(player, aim, o, r.spread), r.damage, {
              kind: 'bolt', size: 0.22, radius: 0.2, pierce: r.pierce ?? 1,
            });
            // scatter a few spark pellets for flavor
            for (let i = 0; i < 3; i++) {
              fire(spreadDir(aim.dir, 0.06), r.damage * 0.25, { kind: 'pellet', size: 0.07, radius: 0.06, life: 0.4 });
            }
          }
          this.muzzleFx(o, aim.dir, md.accent, true);
          this.ctx.audio.shoot(md.sfx);
          player.stats.shotsFired++;
          this.ctx.onShotFired(player, id as WeaponId, false);
          this.ctx.addShake(0.18);
        }
        break;
      }
    }
    this.tickChargeStage(player, rt);
  }

  /** Timed burst shot for v2 burst weapons (carbine family, WASP). */
  private tickV2Burst(
    player: Player,
    rt: WeaponRuntime,
    aim: AimInfo,
    dt: number,
    md: MainWeaponDef,
    r: RangedParams,
    id: MainWeaponId,
  ): void {
    if (rt.burstLeft <= 0) return;
    rt.burstTimer -= dt;
    if (rt.burstTimer > 0) return;
    rt.burstTimer = rt.burstInterval;
    rt.burstLeft--;
    if (rt.ammo <= 0) { rt.burstLeft = 0; rt.burstKind = 'none'; return; }
    rt.ammo--;
    const o = this.muzzle(player, aim);
    this.ctx.projectiles.spawn({
      kind: 'bolt', owner: player, origin: o,
      dir: this.convergedDir(player, aim, o, r.spread * 0.7),
      speed: r.projectileSpeed, damage: r.damage,
      color: md.color, accentColor: md.accent,
      life: r.range / r.projectileSpeed, label: md.role, radius: 0.11, size: 0.11,
    });
    this.muzzleFx(o, aim.dir, md.color);
    this.ctx.audio.shoot(md.sfx);
    player.stats.shotsFired++;
    this.ctx.onShotFired(player, id as WeaponId, false);
    if (rt.burstLeft <= 0) rt.burstKind = 'none';
  }

  /** SKYHOOK lock-on: best enemy in the aim cone, airborne targets preferred. */
  private acquireTrack(player: Player, aim: AimInfo): number | null {
    let best: Player | null = null;
    let bestScore = Infinity;
    for (const t of this.ctx.getPlayers()) {
      if (!t.alive || t === player || !this.ctx.isEnemy(player, t)) continue;
      _v.copy(t.chestPosition).sub(player.chestPosition);
      const dist = _v.length();
      if (dist > 55 || dist < 2) continue;
      _v.divideScalar(dist);
      const cos = _v.dot(aim.dir);
      if (cos < 0.88) continue;
      const airBonus = t.grounded ? 0 : -6;
      const score = dist - airBonus + (1 - cos) * 30;
      if (score < bestScore) { bestScore = score; best = t; }
    }
    return best ? best.id : null;
  }

  // ------------------------------------------------------------- MELEE v2

  private tickMeleeV2(
    player: Player,
    rt: WeaponRuntime,
    intent: WeaponIntent,
    aim: AimInfo,
    md: MainWeaponDef,
    dt: number,
  ): void {
    const mp = md.melee!;
    const id = player.activeWeapon as MainWeaponId;
    const prof = this.profileFor(player);
    const b = prof?.melee?.behavior;
    const isChargeWeapon = (!!md.flags?.groundSlam || id === 'axe' || !!b?.chargePunch) && !b?.noCharge;
    // spear: a release that follows a dash attack should not also swing
    let releaseWasDash = false;

    // TITAN leap / METEOR dive: the armed slam triggers on landing
    if ((rt.leapPending || rt.divePending) && player.grounded && rt.meleeT <= 0) {
      const mult = rt.divePending ? 1.7 : 1.25;
      const waveDir = b?.wave ? aim.dir.clone().setY(0).normalize() : undefined;
      rt.leapPending = false;
      rt.divePending = false;
      rt.hold = 0;
      this.groundSlam(player, aim, md, rt.meleeStage, mult, waveDir);
      rt.cooldown = Math.max(rt.cooldown, 0.7);
    }

    // GUARD weapons (EDGE / PIKE / KNUCKLE / WARDEN): hold to brace, release
    // an empowered counter swing. A quick tap still produces a normal swing.
    if (b?.guard && rt.meleeT <= 0) {
      if (intent.fireHeld) {
        rt.hold = Math.min(rt.hold + dt, 0.9);
        player.moveSlow = 0.65;
        return; // braced — no attack while held
      }
      if (rt.hold > 0.16) {
        rt.meleeStage = rt.meleeStage >= mp.comboMax ? 0 : rt.meleeStage;
        rt.meleeCharged = rt.hold >= 0.45;
        rt.meleeT = 0.0001;
        rt.meleeHitDone = false;
        rt.cooldown = mp.startup + mp.active + mp.recovery + 0.05;
        this.ctx.audio.meleeSwing('heavy');
        rt.hold = 0;
        return;
      }
      rt.hold = 0;
    }

    // dash attack (spear/stiletto/riot): holding fire beyond chargeTime
    // lunges forward; LEAP (titan) converts it into a jump attack
    if (md.flags?.dash && intent.fireHeld && !rt.meleeDashed && rt.meleeT <= 0 && !b?.guard) {
      rt.hold += dt;
      if (rt.hold >= (mp.chargeTime ?? (b?.leap ? 0.55 : 0.5))) {
        rt.meleeDashed = true;
        _v.copy(aim.dir).setY(0).normalize();
        const pow = b?.leap ? 1.35 : 1;
        player.velocity.x += _v.x * 17 * pow;
        player.velocity.z += _v.z * 17 * pow;
        player.velocity.y = Math.max(player.velocity.y, b?.leap ? 8.5 : 1.5);
        player.grounded = false;
        player.dashTimer = 0.24;
        player.dashDir.copy(_v);
        if (b?.leap) rt.leapPending = true;
        this.ctx.audio.dash();
        this.ctx.effects.burst(player.chestPosition, md.color, { count: 18, speed: 8, size: 0.15, life: 0.35, direction: _v.clone().negate() });
      }
    } else if (!intent.fireHeld && !isChargeWeapon && !b?.guard) {
      releaseWasDash = rt.meleeDashed;
      rt.hold = 0;
      rt.meleeDashed = false;
    }

    // charge attack (hammer/axe + chargePunch): hold to empower, release to swing
    if (isChargeWeapon) {
      if (intent.fireHeld && rt.meleeT <= 0) {
        rt.hold += dt;
        if (rt.hold > (mp.chargeTime ?? 0.7)) rt.hold = mp.chargeTime ?? 0.7;
        if (b?.diveSlam && !player.grounded) player.moveSlow = 0.6;
        return; // still holding — release triggers the swing
      }
      // released: swing now (charged if held long enough) — any press counts,
      // a quick tap just produces a weak swing instead of whiffing entirely
      if (rt.meleeT <= 0 && rt.hold > 0 && !intent.fireHeld) {
        const charged = rt.hold >= (mp.chargeTime ?? 0.7) * 0.8;
        // METEOR: charged release while airborne = dive slam
        if (b?.diveSlam && charged && !player.grounded) {
          rt.divePending = true;
          _v.copy(aim.dir).setY(0).normalize();
          if (_v.lengthSq() < 0.01) _v.set(0, 0, 1);
          player.velocity.x += _v.x * 14;
          player.velocity.z += _v.z * 14;
          player.velocity.y = -34;
          player.grounded = false;
          rt.hold = 0;
          rt.cooldown = 1.1;
          this.ctx.audio.dash();
          this.ctx.effects.burst(player.chestPosition, md.color, { count: 24, speed: 8, size: 0.16, life: 0.4 });
          this.ctx.onShotFired(player, id as WeaponId, true);
          return;
        }
        // JUDGMENT: charged release = focused point strike (no swing)
        if (b?.pointStrike && charged) {
          this.pointSlam(player, aim, md, b.pointStrike);
          rt.hold = 0;
          rt.cooldown = (mp.startup + mp.active + mp.recovery) * 1.6 + 0.3;
          this.ctx.onShotFired(player, id as WeaponId, true);
          return;
        }
        rt.meleeStage = rt.meleeStage >= mp.comboMax ? 0 : rt.meleeStage;
        rt.meleeCharged = charged;
        rt.meleeT = 0.0001;
        rt.meleeHitDone = false;
        rt.cooldown = mp.startup + mp.active + mp.recovery + 0.05;
        this.swingLunge(player, aim, b);
        this.ctx.audio.meleeSwing(isChargeWeapon ? 'heavy' : 'light');
        return;
      }
    } else if (md.flags?.dash) {
      // spear: tap = thrust, hold = dash (handled above)
    }

    if (rt.meleeT > 0) {
      // swing in progress: pressing again queues the next combo hit
      if (intent.fireReleased) rt.meleeQueued = true;
      // swing in progress: advance clock, run hit window once
      rt.meleeT += dt;
      const t = rt.meleeT;
      if (!rt.meleeHitDone && t >= mp.startup && t <= mp.startup + mp.active) {
        rt.meleeHitDone = true;
        const charged = rt.meleeCharged;
        let hits: number;
        if (b?.throwReturn) {
          hits = this.throwWeapon(player, aim, md, mp, b.throwReturn, rt);
        } else {
          hits = this.meleeStrike(player, aim, md, rt.meleeStage, charged);
        }
        if (hits > 0) {
          this.ctx.audio.hit();
          this.ctx.addShake(md.flags?.groundSlam ? 0.4 : 0.16);
        }
        this.ctx.onShotFired(player, id as WeaponId, charged);
        // ground slam: shockwave on the active frame regardless of direct hits
        if (md.flags?.groundSlam && charged) {
          this.groundSlam(player, aim, md, rt.meleeStage, 1, b?.wave ? aim.dir.clone().setY(0).normalize() : undefined);
        }
        // WARDEN: a braced counter releases a magnetic shockwave
        if (charged && b?.guard && b?.wave) {
          this.counterWave(player, md, mp);
        }
      }
      const total = mp.startup + mp.active + mp.recovery;
      if (t >= total) {
        rt.meleeT = 0;
        rt.meleeHitDone = false;
        if (rt.meleeQueued) {
          rt.meleeQueued = false;
          rt.meleeStage = (rt.meleeStage + 1) % mp.comboMax;
          rt.meleeT = 0.0001; // restart immediately
          rt.meleeCharged = false;
          rt.hold = 0;
          this.swingLunge(player, aim, b);
          this.ctx.audio.meleeSwing(isChargeWeapon ? 'heavy' : 'light');
        } else {
          rt.meleeStage = 0;
          rt.hold = 0;
        }
      }
      return;
    }

    // idle: start a swing on release (charge weapons already swung above)
    const wantsAttack = isChargeWeapon ? false : intent.fireReleased && !releaseWasDash;
    if (!wantsAttack) return;
    if (rt.cooldown > 0) return;

    rt.meleeStage = rt.meleeStage >= mp.comboMax ? 0 : rt.meleeStage;
    rt.meleeCharged = false;
    rt.meleeT = 0.0001;
    rt.meleeHitDone = false;
    rt.cooldown = mp.startup + mp.active + mp.recovery + 0.05;
    this.swingLunge(player, aim, b);
    this.ctx.audio.meleeSwing(isChargeWeapon ? 'heavy' : 'light');
  }

  // ------------------------------------------------- BLADE: MAGNETIC SPLATANA
  //
  // Dedicated kit for the 4 blade-class items. Normal attack = fast horizontal
  // slash whose arc also launches a travelling slash-wave projectile. Hold =
  // converge magnetic energy on the blade (telegraphed by particles + rising
  // charge ticks); release = an empowered slash-wave (or, for STILETTO, a
  // blade-only max-charge kill). Airborne attacks use entirely different
  // motions; air charging is per-item.

  private tickBlade(
    player: Player,
    rt: WeaponRuntime,
    intent: WeaponIntent,
    aim: AimInfo,
    md: MainWeaponDef,
    prof: WeaponProfile,
    dt: number,
  ): void {
    const mp = md.melee!;
    const tune = prof.blade!;
    const air = !player.grounded;
    const airCharge = tune.airCharge !== false;
    const id = player.activeWeapon as MainWeaponId;

    // EDGE counter window: taking damage recently empowers the next release
    rt.counterT = Math.max(0, rt.counterT - dt);
    if (rt.prevHp < 0) rt.prevHp = player.health;
    else if (player.health < rt.prevHp - 0.01 && rt.counterT <= 0) rt.counterT = 1.4;
    rt.prevHp = player.health;

    // ---- charge: hold converges energy on the blade
    if (intent.fireHeld && rt.meleeT <= 0 && rt.cooldown <= 0 && (!air || airCharge)) {
      rt.charging = true;
      rt.charge = Math.min(1, rt.charge + dt / tune.chargeTime);
      player.moveSlow = air ? 0.55 : 0.7;
      // telegraph: magnetic motes stream into the blade line
      if (Math.random() < dt * 30) {
        const o = this.muzzle(player, aim);
        o.y -= 0.35;
        this.ctx.effects.burst(o, md.accent ?? md.color, {
          count: 2, speed: 3.2, size: 0.09, life: 0.28, gravity: -5,
          direction: aim.dir.clone(),
        });
      }
      return; // release resolves below once fire is let go
    }
    if (rt.charging) {
      rt.charging = false;
      const c = rt.charge;
      rt.charge = 0;
      // quick taps fall through to a normal slash — only a real hold charges
      if (c > 0.12) {
        this.bladeRelease(player, aim, md, tune, c, air, rt);
        this.ctx.onShotFired(player, id as WeaponId, c >= 0.98);
      } else {
        this.startBladeSwing(player, aim, md, rt, false);
        this.ctx.onShotFired(player, id as WeaponId, false);
      }
      return;
    }

    // ---- swing in progress
    if (rt.meleeT > 0) {
      if (intent.fireReleased) rt.meleeQueued = true;
      rt.meleeT += dt;
      const t = rt.meleeT;
      const total = mp.startup + mp.active + mp.recovery;
      if (!rt.meleeHitDone && t >= mp.startup && t <= mp.startup + mp.active) {
        rt.meleeHitDone = true;
        const c = rt.bladeCharge;
        const airNow = !player.grounded;
        // direct blade contact — always present at close range
        let dmgMult = 1;
        if (c > 0.5) {
          // STILETTO: the kill belongs to the blade itself
          dmgMult = tune.meleeOnlyCharge
            ? tune.chargeMult * (0.6 + 0.4 * c) * (c >= 0.98 ? (tune.maxMult ?? 1.3) : 1)
            : tune.chargeMult * (0.55 + 0.45 * c) * (c >= 0.98 ? (tune.maxMult ?? 1.15) : 1);
          if (rt.counterT > 0 && tune.counterMult) dmgMult *= tune.counterMult;
        }
        const hits = this.meleeStrike(player, aim, md, rt.meleeStage, c > 0.85, dmgMult);
        if (hits > 0) {
          this.ctx.audio.hit();
          this.ctx.addShake(c >= 0.98 ? 0.4 : 0.16);
        }
        // slash-wave: every attack launches one (charged = empowered/fan)
        this.spawnBladeWave(player, aim, md, mp, tune, c, airNow, rt);
        this.ctx.audio.meleeSwing(c >= 0.98 ? 'heavy' : 'light');
        rt.bladeCharge = 0;
      }
      if (t >= total) {
        rt.meleeT = 0;
        rt.meleeHitDone = false;
        rt.swingKind = null;
        if (rt.meleeQueued && rt.cooldown <= 0) {
          rt.meleeQueued = false;
          rt.meleeStage = (rt.meleeStage + 1) % Math.max(1, mp.comboMax);
          this.startBladeSwing(player, aim, md, rt, false);
        } else {
          rt.meleeStage = 0;
          rt.hold = 0;
        }
      }
      return;
    }

    // ---- idle: tap = quick slash, charge release handled above
    if (!intent.fireReleased || rt.cooldown > 0) return;
    this.startBladeSwing(player, aim, md, rt, false);
  }

  /** Begin a blade swing (normal tap or queued combo follow-up). */
  private startBladeSwing(
    player: Player,
    aim: AimInfo,
    md: MainWeaponDef,
    rt: WeaponRuntime,
    charged: boolean,
  ): void {
    const mp = md.melee!;
    const air = !player.grounded;
    rt.meleeStage = rt.meleeStage >= mp.comboMax ? 0 : rt.meleeStage;
    rt.meleeCharged = charged;
    rt.meleeHitDone = false;
    rt.meleeT = 0.0001;
    rt.bladeCharge = 0;
    rt.swingKind = charged ? 'wave' : air ? 'airSlash' : 'slash';
    rt.cooldown = mp.startup + mp.active + mp.recovery + 0.05;
    this.ctx.audio.meleeSwing(charged ? 'heavy' : 'light');
  }

  /** Charged release: empowered slash + wave(s), with whiff recovery. */
  private bladeRelease(
    player: Player,
    aim: AimInfo,
    md: MainWeaponDef,
    tune: BladeTuning,
    charge: number,
    air: boolean,
    rt: WeaponRuntime,
  ): void {
    const mp = md.melee!;
    rt.bladeCharge = charge;
    rt.meleeCharged = charge >= 0.98;
    rt.meleeHitDone = false;
    rt.meleeT = 0.0001;
    rt.swingKind = 'wave';
    const total = mp.startup + mp.active + mp.recovery;
    // whiff penalty: no enemy in the wave lane → long recovery (hard stagger)
    const laneHot = this.waveLaneHot(player, aim, tune.waveRange);
    rt.cooldown = total * (charge >= 0.5 && !laneHot ? 2.4 : 1) + 0.08;
    // release impulse — the splatana lunges into the cut
    _v.copy(aim.dir).setY(0).normalize();
    if (_v.lengthSq() > 0.01) {
      const lunge = (charge >= 0.98 ? 8 : 4) * (tune.meleeOnlyCharge ? 1.4 : 1);
      player.velocity.x += _v.x * lunge;
      player.velocity.z += _v.z * lunge;
      if (air) player.velocity.y = Math.min(player.velocity.y, -2);
    }
    if (charge >= 0.98) this.ctx.audio.chargeReady();
    this.ctx.addShake(charge >= 0.98 ? 0.3 : 0.15);
  }

  /** True when an enemy stands inside the wave's travel corridor — used to
   *  decide whether a charged release whiffs (long recovery) or connects. */
  private waveLaneHot(player: Player, aim: AimInfo, range: number): boolean {
    const origin = player.chestPosition;
    const dir = aim.dir.clone(); dir.y *= 0.35; dir.normalize();
    for (const t of this.ctx.getPlayers()) {
      if (!t.alive || t === player || !this.ctx.isEnemy(player, t)) continue;
      _v2.copy(t.chestPosition).sub(origin);
      const dist = _v2.length();
      if (dist > range + 1 || dist < 0.5) continue;
      _v2.divideScalar(Math.max(0.001, dist));
      if (_v2.dot(dir) > 0.55) return true;
    }
    return false;
  }

  /** Launch the slash-wave projectile(s) at the swing's active frame. */
  private spawnBladeWave(
    player: Player,
    aim: AimInfo,
    md: MainWeaponDef,
    mp: MeleeParams,
    tune: BladeTuning,
    charge: number,
    air: boolean,
    rt: WeaponRuntime,
  ): void {
    const charged = charge > 0.5;
    const full = charge >= 0.98;
    // damage scaling: partial charge interpolates, full charge adds maxMult —
    // STILETTO waves never receive the max-charge bonus (blade-only kill)
    let mult = tune.waveDamage;
    if (charged) {
      mult *= tune.chargeMult * (0.55 + 0.45 * charge);
      if (full && !tune.meleeOnlyCharge) mult *= tune.maxMult ?? 1.15;
      if (rt.counterT > 0 && tune.counterMult) mult *= tune.counterMult;
    }
    if (air) mult *= tune.airWaveMult ?? 0.8;

    const n = charged ? Math.max(1, tune.fanWaves ?? 1) : 1;
    const fan = n > 1 ? 0.34 : 0;
    const origin = this.muzzle(player, aim);
    origin.y -= 0.3;
    for (let k = 0; k < n; k++) {
      const off = n === 1 ? 0 : (k - (n - 1) / 2) * fan;
      const dir = rotateAroundY(aim.dir.clone().normalize(), off);
      dir.y *= air ? 1.15 : 1; // air waves climb slightly — reads as a rising arc
      dir.normalize();
      this.ctx.projectiles.spawn({
        kind: 'wave', owner: player, origin: origin.clone(), dir,
        speed: tune.waveSpeed, damage: mp.damage * mult,
        color: md.color, accentColor: md.accent,
        life: tune.waveRange / tune.waveSpeed,
        label: md.role, radius: 0.42, size: 0.55,
        pierce: tune.wavePierce ?? 0,
      });
    }
    this.muzzleFx(origin, aim.dir, md.accent ?? md.color, charged);
    if (charged) this.ctx.audio.explosion();
  }

  // ------------------------------------------------- TYPHOON FALL
  //
  // Dedicated kit for the storm warhammer (warhammer_meteor). Tap = weak
  // swing. Hold = the storm spin starts and keeps turning after release.
  // The spin resolves into the FALL slam when its timer ends (only if fire
  // is no longer held) or early on a second click. Holding all the way to
  // the end collapses the storm: magnet energy is lost, regen locks out,
  // and no slam happens. The slam's splash is weak — the payoff is the
  // direct hammer-head connect, which hits hard and scales with missing HP.

  private tickTyphoon(
    player: Player,
    rt: WeaponRuntime,
    intent: WeaponIntent,
    aim: AimInfo,
    md: MainWeaponDef,
    prof: WeaponProfile,
    dt: number,
  ): void {
    const mp = md.melee!;
    const tune = prof.melee?.behavior?.typhoon;
    if (!tune) return;
    const id = player.activeWeapon as MainWeaponId;

    // ---- FALL jump slam airborne: leap → apex hang (slow-mo) → touchdown
    if (rt.typhoonJump > 0) {
      rt.typhoonJump += dt;
      rt.hold += dt;
      player.moveSlow = Math.min(player.moveSlow, 0.9);
      // apex: the moment vertical speed dies — a beat of slow motion sells
      // the hang before the hammer comes down
      if (!rt.typhoonApex && player.velocity.y <= 0 && rt.typhoonJump > 0.12) {
        rt.typhoonApex = true;
        this.ctx.requestSlowMo?.(tune.apexScale, tune.apexTime);
        this.ctx.effects.ring(
          player.chestPosition.clone(), md.accent ?? md.color, 2.4, 0.35,
        );
      }
      // touchdown (must have actually left the ground first) or a failsafe
      // timeout if the leap never came down (ceiling, weird geometry)
      const wasAir = rt.typhoonJump > 0.18;
      if ((wasAir && player.grounded) || rt.typhoonJump > 2.6) {
        rt.typhoonJump = 0;
        rt.typhoonApex = false;
        rt.meleeHitDone = false;
        rt.swingKind = null;
        rt.cooldown = mp.recovery + 0.35;
        this.typhoonSlamStrike(player, aim, md, prof);
      }
      return;
    }

    // ---- storm spin in progress
    if (rt.typhoonSpin > 0) {
      rt.typhoonSpin -= dt;
      rt.hold += dt; // drives the charge meter — the storm IS the charge
      player.moveSlow = Math.min(player.moveSlow, 0.82);
      // contact ticks — the spinning hammer batters everything around
      rt.typhoonTick -= dt;
      if (rt.typhoonTick <= 0) {
        rt.typhoonTick = tune.spinTick;
        // storm sequence damage is trimmed 10%; the hammer bats bots away —
        // real players are only launched by the FALL shockwave
        const hits = this.meleeStrike(
          player, aim, md, rt.meleeStage, false, tune.spinDamage * tune.dmgMult, tune.spinLaunch,
        );
        if (hits > 0) {
          this.ctx.audio.hit();
          this.ctx.addShake(0.1);
        }
        this.ctx.effects.ring(
          player.chestPosition.clone().setY(player.position.y + 0.5),
          md.color, mp.reach * 1.6, 0.3,
        );
      }
      // swirling storm motes
      if (Math.random() < dt * 26) {
        const o = player.chestPosition;
        this.ctx.effects.burst(
          new THREE.Vector3(
            o.x + (Math.random() - 0.5) * 1.8,
            o.y - 0.4 + Math.random() * 1.6,
            o.z + (Math.random() - 0.5) * 1.8,
          ),
          md.accent ?? md.color,
          { count: 1, speed: 1.6, size: 0.1, life: 0.4, gravity: 0, drag: 2 },
        );
      }
      // second click calls the fall early
      if (intent.firePressed) {
        this.beginTyphoonSlam(player, aim, md, rt);
        return;
      }
      if (rt.typhoonSpin <= 0) {
        rt.typhoonSpin = 0;
        if (intent.fireHeld) {
          // held through the whole spin — the storm collapses on itself
          player.energy = Math.max(0, player.energy - tune.fumbleCost * player.energyCostMultiplier);
          player.timeSinceEnergyUse = 0;
          player.energyLockout = tune.fumbleLockout;
          rt.hold = 0;
          this.ctx.effects.burst(player.chestPosition, md.color, {
            count: 26, speed: 7, size: 0.16, life: 0.5, gravity: -4,
          });
          this.ctx.audio.chargeTick();
          this.ctx.onShotFired(player, id, false);
        } else {
          this.beginTyphoonSlam(player, aim, md, rt);
        }
      }
      return;
    }

    // ---- swing in progress (tap attack or the FALL itself)
    if (rt.meleeT > 0) {
      if (intent.fireReleased) rt.meleeQueued = true;
      rt.meleeT += dt;
      const t = rt.meleeT;
      const total = mp.startup + mp.active + mp.recovery;
      if (!rt.meleeHitDone && t >= mp.startup && t <= mp.startup + mp.active) {
        rt.meleeHitDone = true;
        if (rt.meleeCharged) {
          this.typhoonSlamStrike(player, aim, md, prof);
        } else {
          const hits = this.meleeStrike(player, aim, md, rt.meleeStage, false);
          if (hits > 0) {
            this.ctx.audio.hit();
            this.ctx.addShake(0.14);
          }
        }
        this.ctx.audio.meleeSwing(rt.meleeCharged ? 'heavy' : 'light');
        this.ctx.onShotFired(player, id, rt.meleeCharged);
      }
      if (t >= total) {
        rt.meleeT = 0;
        rt.meleeHitDone = false;
        rt.swingKind = null;
        if (rt.meleeQueued && rt.cooldown <= 0) {
          rt.meleeQueued = false;
          this.startTyphoonSwing(player, aim, md, rt, false);
        } else {
          rt.meleeStage = 0;
          rt.hold = 0;
        }
      }
      return;
    }

    // ---- idle / wind-up: hold spins the storm up, tap (or release) taps
    if (intent.fireHeld && rt.cooldown <= 0) {
      rt.hold += dt;
      player.moveSlow = Math.min(player.moveSlow, 0.88);
      if (rt.hold >= tune.spinStart) {
        rt.typhoonSpin = tune.spinTime;
        rt.typhoonTick = 0.06;
        rt.hold = 0;
        rt.swingKind = 'spin';
        _v.copy(aim.dir).setY(0).normalize();
        if (_v.lengthSq() > 0.01) {
          player.velocity.x += _v.x * 4;
          player.velocity.z += _v.z * 4;
        }
        this.ctx.audio.meleeSwing('heavy');
        this.ctx.effects.ring(
          player.chestPosition.clone().setY(player.position.y + 0.6),
          md.color, mp.reach * 1.7, 0.4,
        );
      }
      return;
    }
    rt.hold = 0;
    if (!intent.fireReleased || rt.cooldown > 0) return;
    this.startTyphoonSwing(player, aim, md, rt, false);
  }

  /** Begin a weak tap swing (the 'normal attack' of TYPHOON FALL). */
  private startTyphoonSwing(
    player: Player,
    aim: AimInfo,
    md: MainWeaponDef,
    rt: WeaponRuntime,
    charged: boolean,
  ): void {
    void aim;
    const mp = md.melee!;
    rt.meleeStage = rt.meleeStage >= mp.comboMax ? 0 : rt.meleeStage;
    rt.meleeCharged = charged;
    rt.meleeHitDone = false;
    rt.meleeT = 0.0001;
    rt.swingKind = 'smash';
    rt.cooldown = mp.startup + mp.active + mp.recovery + 0.05;
    this.ctx.audio.meleeSwing(charged ? 'heavy' : 'light');
  }

  /** Call the FALL: the storm becomes a leap — the player jumps high, hangs
   *  at the apex (brief slow-mo), and the hammer comes down on touchdown.
   *  The impact + shockwave resolve in typhoonSlamStrike. */
  private beginTyphoonSlam(
    player: Player,
    aim: AimInfo,
    md: MainWeaponDef,
    rt: WeaponRuntime,
  ): void {
    const tune = this.profileFor(player)?.melee?.behavior?.typhoon;
    rt.typhoonSpin = 0;
    rt.typhoonTick = 0;
    rt.typhoonJump = 0.0001;
    rt.typhoonApex = false;
    const mp = md.melee!;
    rt.meleeStage = rt.meleeStage >= mp.comboMax ? 0 : rt.meleeStage;
    rt.meleeCharged = true;
    rt.meleeHitDone = false;
    rt.meleeT = 0;
    rt.swingKind = 'smash';
    rt.cooldown = 0.9;
    // leap: big vertical pop + a drive toward the aim point
    player.velocity.y = Math.max(player.velocity.y, 0) + (tune?.jumpPower ?? 13.5);
    _v.copy(aim.dir).setY(0).normalize();
    if (_v.lengthSq() > 0.01) {
      player.velocity.x += _v.x * 7;
      player.velocity.z += _v.z * 7;
    }
    player.grounded = false;
    this.ctx.onShotFired(player, player.activeWeapon as MainWeaponId, true);
    this.ctx.audio.meleeSwing('heavy');
  }

  /** FALL impact: weak radial splash + the direct hammer-head connect.
   *  Direct hits ignore the splash falloff and scale with missing HP —
   *  the lower the user's health, the harder the storm hits back. */
  private typhoonSlamStrike(
    player: Player,
    aim: AimInfo,
    md: MainWeaponDef,
    prof: WeaponProfile,
  ): void {
    void aim;
    const tune = prof.melee?.behavior?.typhoon;
    if (!tune) return;
    const origin = player.position.clone();
    const radius = tune.slamRadius;
    const shock = tune.shockRadius;
    const missing = THREE.MathUtils.clamp(1 - player.health / Math.max(1, player.maxHealth), 0, 1);
    const directDamage = tune.directDamage * (1 + missing) * tune.dmgMult;

    // touchdown: double ring + a wide shockwave ring racing outward
    this.ctx.effects.ring(origin, md.color, shock * 1.35, 0.6);
    this.ctx.effects.ring(origin, md.accent ?? md.color, radius * 1.5, 0.5);
    this.ctx.effects.ring(origin, md.color, radius, 0.38);
    this.ctx.effects.flash(origin.clone().add(new THREE.Vector3(0, 0.6, 0)), md.color, 80, 0.4);
    this.ctx.effects.burst(origin.clone().add(new THREE.Vector3(0, 0.4, 0)), md.accent ?? md.color, {
      count: 55, speed: 16, size: 0.22, life: 0.65, gravity: -10,
    });
    this.ctx.effects.burst(origin.clone().add(new THREE.Vector3(0, 0.2, 0)), md.color, {
      count: 26, speed: 22, size: 0.12, life: 0.4, gravity: -4, drag: 3,
    });
    this.ctx.audio.explosion();
    this.ctx.addShake(0.85);

    let hitAny = false;
    for (const target of this.ctx.getPlayers()) {
      if (!target.alive || target === player || !this.ctx.isEnemy(player, target)) continue;
      const c = target.chestPosition;
      const d = c.distanceTo(origin);
      if (d > shock + 0.5) continue;
      if (this.wallBetween(origin.clone().add(new THREE.Vector3(0, 1, 0)), _v.copy(c).sub(origin).normalize(), d - 0.4)) continue;
      const inDamage = d <= radius + 0.5;
      const isDirect = d <= tune.directRadius;
      // shockwave force: strong radial launch for EVERYONE caught in it —
      // this is the only move that blows real players away
      const force = THREE.MathUtils.clamp(1 - d / (shock + 0.5), 0.25, 1);
      _v.copy(c).sub(origin).setY(0);
      if (_v.lengthSq() > 0.01) {
        _v.normalize();
        const kb = (isDirect ? 17 : inDamage ? 11 : 14) * force;
        target.velocity.x += _v.x * kb;
        target.velocity.z += _v.z * kb;
      }
      target.velocity.y += (isDirect ? 12 : inDamage ? 8 : 10) * force;
      target.grounded = false;
      if (!inDamage) continue;
      const fall = THREE.MathUtils.clamp(1 - d / (radius + 0.5), 0.35, 1);
      const dealt = this.ctx.damageEnemy(
        target, player,
        isDirect ? directDamage : tune.slamDamage * fall * tune.dmgMult,
        'TYPHOON FALL', c.clone(), isDirect,
      );
      if (dealt > 0) {
        hitAny = true;
        if (isDirect) this.ctx.effects.impact(c.clone(), _v.clone().negate(), md.accent ?? md.color, true);
      }
    }
    for (const obj of this.ctx.magnets.objects) {
      if (obj.broken || obj.spec.fixed || !obj.body.isDynamic()) continue;
      const d = obj.position.distanceTo(origin);
      if (d > shock + 1) continue;
      _v.copy(obj.position).sub(origin);
      if (_v.lengthSq() < 0.01) _v.set(0, 1, 0);
      _v.normalize();
      const mp = md.melee!;
      const imp = obj.mass * mp.launchPower * 1.9 * (1 - d / (shock + 1) + 0.3);
      obj.body.applyImpulse({ x: _v.x * imp, y: (Math.abs(_v.y) + 1.1) * imp, z: _v.z * imp }, true);
      if (obj.breakable && d <= radius + 1) this.ctx.damageObject(obj, tune.slamDamage * 0.5 * tune.dmgMult, player);
    }
    if (hitAny) this.ctx.audio.hit();
  }

  /** Forward impulse on swing start for lunging/spinning weapons. */
  private swingLunge(player: Player, aim: AimInfo, b: MeleeBehavior | undefined): void {
    const l = (b?.lunge ?? 0) + (b?.spinDash ? 9 : 0);
    if (l <= 0) return;
    _v.copy(aim.dir).setY(0).normalize();
    if (_v.lengthSq() < 0.01) return;
    player.velocity.x += _v.x * l;
    player.velocity.z += _v.z * l;
  }

  /** True when static level geometry blocks the segment. Dynamic bodies
   *  (players, magnet props) are ignored so melee isn't eaten by clutter. */
  private wallBetween(from: THREE.Vector3, dir: THREE.Vector3, dist: number): boolean {
    return !!this.ctx.physics.raycast(from, dir, dist, null, true,
      (c) => c.parent() === this.ctx.physics.levelBody);
  }

  /** Resolve one melee swing: sector hit test vs players, objects, world.
   *  TRIDENT fans the hit test into 3 prongs; guard counters hit harder. */
  private meleeStrike(
    player: Player,
    aim: AimInfo,
    md: MainWeaponDef,
    stage: number,
    charged: boolean,
    dmgMult = 1,
    launchBots = 0,
  ): number {
    const mp = md.melee!;
    const id = player.activeWeapon as MainWeaponId;
    const prof = this.profileFor(player);
    const b = prof?.melee?.behavior;
    const origin = player.chestPosition.clone();
    origin.y += 0.15;
    const baseDir = aim.dir.clone();
    baseDir.y *= 0.4; // melee aims mostly horizontally
    if (baseDir.lengthSq() < 0.001) baseDir.set(0, 0, 1);
    baseDir.normalize();

    // per-weapon directional flavour: blade/gauntlets alternate L/R arcs,
    // axe chops alternate roll — arc width itself comes from the item profile
    let dir = baseDir;
    if (id === 'blade' || id === 'gauntlets') {
      const side = stage % 2 === 0 ? 1 : -1;
      dir = rotateAroundY(baseDir, side * (id === 'gauntlets' ? 0.7 : 0.45));
    } else if (id === 'axe') {
      dir = rotateAroundY(baseDir, stage % 2 === 0 ? -0.3 : 0.3);
    }
    if (md.flags?.spin || b?.spinDash) dir = baseDir; // spin attacks are omnidirectional

    const reach = mp.reach * (charged ? (mp.chargeMult ?? 1.4) : 1) + (md.flags?.dash ? 0.6 : 0);
    let damage = mp.damage * (stage === mp.comboMax - 1 ? 1.35 : 1) * (charged ? (mp.chargeMult ?? 1.5) : 1) * dmgMult;
    if (charged && b?.guard) damage *= b.counterMult ?? 1.5;
    if (!player.grounded && prof?.air?.damageMult) damage *= prof.air.damageMult;
    const flatDir = _v.copy(dir).setY(0);
    if (flatDir.lengthSq() < 0.001) flatDir.set(0, 0, 1);
    flatDir.normalize();

    // spin attacks hit the full circle regardless of the item's arc stat
    const spinAll = !!md.flags?.spin || !!b?.spinDash;
    // TRIDENT: three prongs fanned around the centre thrust
    const prongs = b?.tripleArc && !spinAll ? [-0.5, 0, 0.5] : [0];
    const baseArc = spinAll ? Math.PI * 2 : mp.arc;
    const prongArc = b?.tripleArc ? Math.max(0.4, baseArc * 0.55) : baseArc;
    const prongDmg = b?.tripleArc ? damage * 0.72 : damage;
    const hitPlayers = new Set<number>();
    let hits = 0;
    const label = md.role;

    for (const prong of prongs) {
      const pdir = prongs.length > 1 ? rotateAroundY(dir, prong) : dir;
      const parc = prongs.length > 1 ? prongArc : baseArc;
      for (const target of this.ctx.getPlayers()) {
        if (!target.alive || target === player || !this.ctx.isEnemy(player, target)) continue;
        if (hitPlayers.has(target.id)) continue;
        _v2.copy(target.chestPosition).sub(origin);
        const dist = _v2.length();
        if (dist > reach + 0.55) continue;
        _v2.divideScalar(Math.max(0.001, dist));
        const cos = _v2.dot(pdir);
        const need = Math.cos(parc / 2);
        if (parc < Math.PI * 1.9 && cos < need) continue;
        // wall check: only static level geometry blocks melee — player
        // capsules, props and loose magnet objects must not eat the swing
        if (this.wallBetween(origin, _v2, Math.max(0.1, dist - 0.45))) continue;
        const dealt = this.ctx.damageEnemy(target, player, prongDmg, label, target.chestPosition.clone());
        if (dealt > 0) {
          hitPlayers.add(target.id);
          hits++;
          // knockback along swing direction + slight lift
          const kb = mp.knockback * (charged ? 1.5 : 1);
          _v.copy(pdir).setY(0);
          if (_v.lengthSq() < 0.001) _v.copy(flatDir);
          _v.normalize();
          target.velocity.x += _v.x * kb;
          target.velocity.z += _v.z * kb;
          target.velocity.y += 2.2 + kb * 0.15;
          target.grounded = false;
          // TYPHOON FALL spin: the storm hammer bats bots away — real
          // players only get launched by the FALL shockwave
          if (launchBots > 0 && target.isBot) {
            target.velocity.x += _v.x * launchBots;
            target.velocity.z += _v.z * launchBots;
            target.velocity.y += launchBots * 0.9;
          }
          // WIDOW: the hook drags the victim toward the attacker
          if (b?.hookPull && !target.grounded) {
            _v2.copy(player.chestPosition).sub(target.chestPosition).setY(0);
            if (_v2.lengthSq() > 0.05) {
              _v2.normalize();
              target.velocity.x += _v2.x * b.hookPull;
              target.velocity.z += _v2.z * b.hookPull;
            }
          }
          this.ctx.effects.impact(target.chestPosition.clone(), _v.clone().negate(), md.color, stage === mp.comboMax - 1);
        }
      }
    }

    // physical objects: shove / break in the swing sector (centre prong only)
    for (const obj of this.ctx.magnets.objects) {
      if (obj.broken) continue;
      _v2.copy(obj.position).sub(origin);
      const dist = _v2.length();
      if (dist > reach + Math.max(obj.spec.half[0], obj.spec.half[2])) continue;
      _v2.divideScalar(Math.max(0.001, dist));
      const objArc = b?.tripleArc && !spinAll ? prongArc : baseArc;
      if (objArc < Math.PI * 1.9 && _v2.dot(dir) < Math.cos(objArc / 2)) continue;
      if (this.wallBetween(origin, _v2, Math.max(0.1, dist - 0.4))) continue;
      if (obj.breakable) this.ctx.damageObject(obj, damage * 0.8, player);
      if (!obj.spec.fixed && obj.body.isDynamic()) {
        const imp = obj.mass * mp.launchPower * (charged ? 1.8 : 1);
        obj.body.applyImpulseAtPoint(
          { x: flatDir.x * imp, y: imp * 0.7, z: flatDir.z * imp },
          { x: obj.position.x, y: obj.position.y, z: obj.position.z },
          true,
        );
        obj.body.applyTorqueImpulse({ x: (Math.random() - 0.5) * imp * 0.4, y: 0, z: (Math.random() - 0.5) * imp * 0.4 }, true);
      }
      hits++;
    }

    // HARVEST: connecting hits feed magnet energy back
    if (b?.harvest && hits > 0) {
      player.energy = Math.min(MAGNET.maxEnergy, player.energy + b.harvest * hits);
    }

    // per-weapon swing VFX — the arc/beam shows the actual hitbox shape
    const kind = (prof?.melee?.anim as MeleeAnimKind | undefined) ?? meleeKindFor(id);
    this.meleeFx(kind, player, md, stage, charged, reach, flatDir, b?.tripleArc ?? false);
    return hits;
  }

  /** JAVELIN / REAVER: hurl the weapon as a returning disc. */
  private throwWeapon(
    player: Player,
    aim: AimInfo,
    md: MainWeaponDef,
    mp: MeleeParams,
    th: { speed: number; damageMult: number },
    rt: WeaponRuntime,
  ): number {
    const o = this.muzzle(player, aim);
    this.ctx.projectiles.spawn({
      kind: 'disc', owner: player, origin: o,
      dir: aim.dir.clone().normalize(),
      speed: th.speed, damage: mp.damage * th.damageMult,
      color: md.color, accentColor: md.accent,
      life: 1.5, curveSign: player.id % 2 === 0 ? 1 : -1,
      bounces: 3, label: md.role, radius: 0.26, size: 0.26,
    });
    this.muzzleFx(o, aim.dir, md.color, true);
    this.ctx.audio.shoot(md.sfx);
    player.stats.shotsFired++;
    this.ctx.onShotFired(player, player.activeWeapon as WeaponId, false);
    rt.cooldown = Math.max(rt.cooldown, 1.15);
    return 1;
  }

  /** JUDGMENT: long charge then a focused strike at the aim point. */
  private pointSlam(
    player: Player,
    aim: AimInfo,
    md: MainWeaponDef,
    ps: { radius: number; mult: number },
  ): void {
    const mp = md.melee!;
    const origin = player.chestPosition.clone();
    const target = aim.hasAimPoint ? aim.aimPoint.clone() : origin.clone().addScaledVector(aim.dir, 14);
    target.y = Math.max(target.y, player.position.y + 0.4);
    const radius = ps.radius;
    const damage = mp.damage * ps.mult * 1.6;
    this.ctx.effects.ring(target.clone().setY(target.y + 0.15), md.color, radius * 1.5, 0.5);
    this.ctx.effects.flash(target.clone().add(new THREE.Vector3(0, 0.8, 0)), md.accent, 70, 0.35);
    this.ctx.effects.burst(target, md.accent, { count: 40, speed: 14, size: 0.2, life: 0.6, gravity: -8 });
    this.ctx.audio.explosion();
    this.ctx.addShake(0.6);
    player.stats.shotsFired++;
    for (const t of this.ctx.getPlayers()) {
      if (!t.alive || t === player || !this.ctx.isEnemy(player, t)) continue;
      const c = t.chestPosition;
      const d = c.distanceTo(target);
      if (d > radius + 0.5) continue;
      if (this.wallBetween(target.clone().add(new THREE.Vector3(0, 1.2, 0)), _v.copy(c).sub(target).normalize(), d - 0.3)) continue;
      const fall = THREE.MathUtils.clamp(1 - d / (radius + 0.5), 0.35, 1);
      this.ctx.damageEnemy(t, player, damage * fall, 'JUDGMENT', c.clone());
      _v.copy(c).sub(target).setY(0);
      if (_v.lengthSq() > 0.01) {
        _v.normalize();
        t.velocity.x += _v.x * 10 * fall;
        t.velocity.z += _v.z * 10 * fall;
      }
      t.velocity.y += 6 * fall;
      t.grounded = false;
    }
    for (const obj of this.ctx.magnets.objects) {
      if (obj.broken || obj.spec.fixed || !obj.body.isDynamic()) continue;
      const d = obj.position.distanceTo(target);
      if (d > radius + 1) continue;
      _v.copy(obj.position).sub(target);
      if (_v.lengthSq() < 0.01) _v.set(0, 1, 0);
      _v.normalize();
      const imp = obj.mass * mp.launchPower * 1.4 * (1 - d / (radius + 1) + 0.3);
      obj.body.applyImpulse({ x: _v.x * imp, y: (Math.abs(_v.y) + 0.9) * imp, z: _v.z * imp }, true);
      if (obj.breakable) this.ctx.damageObject(obj, damage * 0.5, player);
    }
  }

  /** WARDEN counter: braced release emits a radial magnetic shockwave. */
  private counterWave(player: Player, md: MainWeaponDef, mp: MeleeParams): void {
    const origin = player.position.clone();
    const radius = 3.4;
    const damage = mp.damage * 0.6;
    this.ctx.effects.ring(origin, md.color, radius * 1.4, 0.4);
    this.ctx.effects.burst(origin.clone().add(new THREE.Vector3(0, 0.8, 0)), md.accent, { count: 20, speed: 9, size: 0.15, life: 0.4 });
    this.ctx.audio.hit();
    for (const t of this.ctx.getPlayers()) {
      if (!t.alive || t === player || !this.ctx.isEnemy(player, t)) continue;
      const c = t.chestPosition;
      const d = c.distanceTo(origin);
      if (d > radius + 0.5) continue;
      if (this.wallBetween(origin.clone().add(new THREE.Vector3(0, 1, 0)), _v.copy(c).sub(origin).normalize(), d - 0.4)) continue;
      const fall = THREE.MathUtils.clamp(1 - d / (radius + 0.5), 0.4, 1);
      this.ctx.damageEnemy(t, player, damage * fall, 'COUNTER WAVE', c.clone());
      _v.copy(c).sub(origin).setY(0);
      if (_v.lengthSq() > 0.01) {
        _v.normalize();
        t.velocity.x += _v.x * 8 * fall;
        t.velocity.z += _v.z * 8 * fall;
      }
      t.velocity.y += 4 * fall;
      t.grounded = false;
    }
  }

  /** Weapon-specific melee swing visuals: slash arcs, thrust beams, punch
   *  jabs, spin rings — sized to the real reach/arc of the swing. */
  private meleeFx(
    kind: MeleeAnimKind,
    player: Player,
    md: MainWeaponDef,
    stage: number,
    charged: boolean,
    reach: number,
    flatDir: THREE.Vector3,
    tripleArc = false,
  ): void {
    const fx = this.ctx.effects;
    const chest = player.chestPosition;
    const center = _v.copy(chest).addScaledVector(flatDir, Math.min(reach * 0.55, 1.7));
    center.y += 0.05;
    const arcC = center.clone();
    const color = md.color;
    const accent = md.accent ?? color;
    const alt = stage % 2 === 0 ? 1 : -1;
    switch (kind) {
      case 'slash':
        // blade: wide horizontal cut, alternating sweep direction per combo
        fx.slashArc(arcC, flatDir, color, {
          radius: reach * 0.9, arc: 2.2, plane: 'h', duration: 0.26,
          sweep: alt * 2.6,
        });
        break;
      case 'thrust':
        // spear: narrow spike — long thin beam to full reach + small arc at tip
        {
          const tip = chest.clone().addScaledVector(flatDir, reach * 0.95);
          tip.y += 0.05;
          fx.beam(chest.clone().addScaledVector(flatDir, 0.35), tip, color, 0.1, 0.18);
          if (tripleArc) {
            // TRIDENT: two extra prong beams fanned off the centre thrust
            for (const side of [-1, 1]) {
              const d = rotateAroundY(flatDir, side * 0.5);
              fx.beam(chest.clone().addScaledVector(d, 0.3), chest.clone().addScaledVector(d, reach * 0.85), accent, 0.07, 0.14);
            }
          }
          fx.slashArc(arcC, flatDir, accent, { radius: reach * 0.55, arc: 0.9, plane: 'v', duration: 0.18 });
          fx.burst(tip, accent, { count: 12, speed: 4.5, size: 0.13, life: 0.32, direction: flatDir });
        }
        break;
      case 'smash':
        // hammer: steep overhead chop + ground ring
        fx.slashArc(arcC, flatDir, color, {
          radius: reach * 0.95, arc: 1.8, plane: 'v', tilt: 0.55, duration: 0.28, sweep: 1.6,
        });
        fx.ring(player.position.clone().setY(player.position.y + 0.18), color, reach * 0.85, 0.3);
        break;
      case 'spin':
        // scythe: full circular sweep at chest height + rising ring
        fx.ring(arcC.clone(), color, reach * 1.5, 0.38);
        fx.ring(arcC.clone().setY(chest.y + 0.9), accent, reach * 1.2, 0.32);
        break;
      case 'chop':
        // axe: heavy diagonal chop, alternating roll per combo stage
        fx.slashArc(arcC, flatDir, color, {
          radius: reach * 0.9, arc: 1.6, plane: 'v', tilt: -0.4, duration: 0.26, sweep: alt * 2.2,
        });
        break;
      case 'punch':
      default:
        // gauntlets: three snapping jab beams staggered across the fist line
        for (let i = 0; i < 3; i++) {
          const side = (i - 1) * 0.24;
          const from = chest.clone().add(new THREE.Vector3(side * 0.45, -0.18 + i * 0.1, 0));
          const to = from.clone().addScaledVector(flatDir, reach * (0.7 + i * 0.14));
          fx.beam(from, to, i === 1 ? accent : color, 0.08, 0.15);
          fx.burst(to, accent, { count: 9, speed: 3.6, size: 0.11, life: 0.3, direction: flatDir });
        }
        break;
    }
    if (charged) fx.flash(arcC, accent, 38, 0.24);
  }

  /** MAG HAMMER charged ground slam: radial shockwave around the player.
   *  `power` scales radius/damage (leap/dive landings); `waveDir` converts it
   *  into a directional ground wave (SEISMIC) that only hits the front arc. */
  private groundSlam(
    player: Player,
    aim: AimInfo,
    md: MainWeaponDef,
    stage: number,
    power = 1,
    waveDir?: THREE.Vector3,
  ): void {
    void aim; void stage;
    const mp = md.melee!;
    const origin = player.position.clone();
    const radius = mp.reach * 1.5 * power * (waveDir ? 1.25 : 1);
    const damage = mp.damage * (mp.chargeMult ?? 1.8) * power;
    this.ctx.effects.ring(origin, md.color, radius * 1.6, 0.55);
    this.ctx.effects.ring(origin, md.accent, radius, 0.4);
    if (waveDir) {
      // SEISMIC: ground-hugging energy line racing forward
      const end = origin.clone().addScaledVector(waveDir, radius * 1.6);
      end.y = origin.y + 0.25;
      this.ctx.effects.beam(origin.clone().setY(origin.y + 0.3), end, md.accent, 0.5, 0.5);
      this.ctx.effects.ring(end, md.color, 1.6, 0.35);
    }
    this.ctx.effects.flash(origin.clone().add(new THREE.Vector3(0, 0.6, 0)), md.color, 60, 0.3);
    this.ctx.effects.burst(origin.clone().add(new THREE.Vector3(0, 0.4, 0)), md.accent, { count: 36, speed: 12, size: 0.2, life: 0.55, gravity: -10 });
    this.ctx.audio.explosion();
    this.ctx.addShake(0.55);
    for (const target of this.ctx.getPlayers()) {
      if (!target.alive || target === player || !this.ctx.isEnemy(player, target)) continue;
      const c = target.chestPosition;
      const d = c.distanceTo(origin);
      if (d > radius + 0.5) continue;
      if (waveDir) {
        _v.copy(c).sub(origin).setY(0);
        if (_v.lengthSq() > 0.01) {
          _v.normalize();
          if (_v.dot(waveDir) < 0.25 && d > 2.2) continue; // wave only travels forward
        }
      }
      if (this.wallBetween(origin.clone().add(new THREE.Vector3(0, 1, 0)), _v.copy(c).sub(origin).normalize(), d - 0.4)) continue;
      const fall = THREE.MathUtils.clamp(1 - d / (radius + 0.5), 0.4, 1);
      this.ctx.damageEnemy(target, player, damage * fall, waveDir ? 'GROUND WAVE' : 'GROUND SLAM', c.clone());
      _v.copy(c).sub(origin).setY(0);
      if (_v.lengthSq() > 0.01) {
        _v.normalize();
        target.velocity.x += _v.x * 12 * fall;
        target.velocity.z += _v.z * 12 * fall;
      }
      target.velocity.y += 7 * fall;
      target.grounded = false;
    }
    for (const obj of this.ctx.magnets.objects) {
      if (obj.broken || obj.spec.fixed || !obj.body.isDynamic()) continue;
      const d = obj.position.distanceTo(origin);
      if (d > radius + 1) continue;
      _v.copy(obj.position).sub(origin);
      if (_v.lengthSq() < 0.01) _v.set(0, 1, 0);
      _v.normalize();
      const imp = obj.mass * mp.launchPower * 1.6 * (1 - d / (radius + 1) + 0.3);
      obj.body.applyImpulse({ x: _v.x * imp, y: (Math.abs(_v.y) + 0.9) * imp, z: _v.z * imp }, true);
      if (obj.breakable) this.ctx.damageObject(obj, damage * 0.5, player);
    }
  }

  // ------------------------------------------------------------- SUB v2

  /** SUB gadget tick — fires on `alt` intents using the slot-1 runtime. */
  private tickSubV2(
    player: Player,
    rt: WeaponRuntime,
    intent: WeaponIntent,
    aim: AimInfo,
    dt: number,
  ): void {
    const subId = player.secondary;
    if (!isSubId(subId)) return;
    const sd = subDef(subId);
    const p = sd.params;

    rt.cooldown = Math.max(0, rt.cooldown - dt);
    // ammo = remaining charges; recharge refills one charge per cooldown cycle
    if (rt.cooldown <= 0 && rt.ammo < p.charges) {
      rt.ammo++;
      rt.cooldown = p.recharge;
    }
    if (rt.ammo <= 0) return;

    const gadgets = this.ctx.gadgets;
    const origin = this.muzzle(player, aim);
    const throwPoint = (): THREE.Vector3 => {
      if (aim.hasAimPoint) return aim.aimPoint.clone();
      return origin.clone().addScaledVector(aim.dir, Math.min(p.range || 8, 18));
    };

    // TETHER HOOK: press to fire, press again while attached to reel in
    if (subId === 'hook') {
      const tether = this.ctx.projectiles.getTether(player.id);
      if (intent.altPressed) {
        if (tether?.attached) {
          if (this.ctx.projectiles.pullTether(player)) {
            rt.cooldown = p.recharge;
          }
        } else if (rt.cooldown <= 0) {
          rt.ammo--;
          rt.cooldown = p.recharge;
          this.ctx.projectiles.startTether(player, origin, aim.dir.clone(), p.range);
          this.ctx.audio.shoot('tether');
          this.ctx.onShotFired(player, 'hook' as WeaponId, false);
        }
      }
      return;
    }

    if (!intent.altPressed || rt.cooldown > 0) return;

    switch (subId) {
      case 'repulse': {
        rt.ammo--; rt.cooldown = p.recharge;
        const pt = throwPoint();
        gadgets.repulse(player, pt, p.power, p.area);
        this.ctx.onShotFired(player, 'repulse' as WeaponId, false);
        break;
      }
      case 'snare': {
        rt.ammo--; rt.cooldown = p.recharge;
        gadgets.deploySnare(player, throwPoint(), p.area, p.duration, p.power);
        this.ctx.onShotFired(player, 'snare' as WeaponId, false);
        break;
      }
      case 'mine': {
        rt.ammo--; rt.cooldown = p.recharge;
        // plant at feet slightly ahead
        const pt = player.position.clone().addScaledVector(_v.set(Math.cos(player.yaw), 0, -Math.sin(player.yaw)), 1.2);
        pt.y += 0.2;
        gadgets.plantMine(player, pt);
        this.ctx.onShotFired(player, 'mine' as WeaponId, false);
        break;
      }
      case 'beacon': {
        rt.ammo--; rt.cooldown = p.recharge;
        gadgets.deployBeacon(player, throwPoint(), p.area, p.duration);
        this.ctx.onShotFired(player, 'beacon' as WeaponId, false);
        break;
      }
      case 'shield': {
        rt.ammo--; rt.cooldown = p.recharge;
        gadgets.deployShield(player, p.power, p.duration);
        this.ctx.onShotFired(player, 'shield' as WeaponId, false);
        break;
      }
    }
  }
}

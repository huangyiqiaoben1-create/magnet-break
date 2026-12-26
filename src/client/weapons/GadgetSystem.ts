import * as THREE from 'three';
import type { Player } from '../player/Player';
import type { MagneticObject } from '../magnet/MagneticObject';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { Effects } from '../rendering/Effects';
import type { AudioManager } from '../audio/AudioManager';
import type { MagnetSystem } from '../magnet/MagnetSystem';
import type { SubId } from '../../shared/weapons';
import { subDef } from '../../shared/weapons';
import type { Team } from '../../shared/types';
import type { NetGadgetState } from '../../shared/net';

// ---------------------------------------------------------------------------
// WEAPON OVERHAUL 2.0 — SUB GADGET SYSTEM
// World entities for the 6 deployable/throwable sub gadgets. All simulation is
// host-authoritative (Match runs this); guests see the same entities via the
// standard snapshot path (positions are deterministic from use input).
// ---------------------------------------------------------------------------

export interface GadgetContext {
  scene: THREE.Scene;
  physics: PhysicsWorld;
  effects: Effects;
  audio: AudioManager;
  magnets: MagnetSystem;
  time: number;
  getPlayers(): Player[];
  getPlayerById(id: number): Player | null;
  isEnemy(a: Player, b: Player): boolean;
  damageEnemy(target: Player, attacker: Player | null, amount: number, label: string, point: THREE.Vector3): number;
}

interface MineEnt {
  active: boolean;
  id: number;
  ownerId: number;
  team: Team;
  pos: THREE.Vector3;
  armTimer: number;
  mesh: THREE.Group;
}

interface SnareEnt {
  active: boolean;
  id: number;
  ownerId: number;
  pos: THREE.Vector3;
  radius: number;
  until: number;
  mesh: THREE.Group;
  ring: THREE.Mesh;
}

interface BeaconEnt {
  active: boolean;
  id: number;
  ownerId: number;
  team: Team;
  pos: THREE.Vector3;
  radius: number;
  until: number;
  mesh: THREE.Group;
  pulse: number;
}

/** Expanding shockwave visual for instant gadgets (repulse). */
interface WaveEnt {
  active: boolean;
  id: number;
  ownerId: number;
  pos: THREE.Vector3;
  radius: number;
  until: number;
  color: number;
}

const _dir = new THREE.Vector3();
const _p = new THREE.Vector3();

export class GadgetSystem {
  private ctx: GadgetContext;
  private mines: MineEnt[] = [];
  private snares: SnareEnt[] = [];
  private beacons: BeaconEnt[] = [];
  private waves: WaveEnt[] = [];
  private nextId = 1;
  private sphereGeo = new THREE.SphereGeometry(1, 10, 8);
  private boxGeo = new THREE.BoxGeometry(1, 1, 1);
  private torusGeo = new THREE.TorusGeometry(0.5, 0.06, 8, 24);
  private cylGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 10);
  private playersCache: Player[] = [];

  constructor(ctx: GadgetContext) {
    this.ctx = ctx;
  }

  setPlayers(players: Player[]): void {
    this.playersCache = players;
  }

  setTime(t: number): void {
    this.ctx.time = t;
  }

  // ------------------------------------------------------------- REPULSE
  /** Radial magnet-blast: heavy knockback on enemies, scatters loose metal. */
  repulse(owner: Player, point: THREE.Vector3, power: number, radius: number): void {
    const fx = this.ctx.effects;
    fx.ring(point.clone(), 0xff5c5c, radius * 1.6, 0.5);
    fx.ring(point.clone(), 0xffffff, radius, 0.35);
    fx.flash(point.clone(), 0xff5c5c, 60, 0.3);
    fx.burst(point.clone(), 0xffb0b0, { count: 40, speed: radius * 2.2, size: 0.2, life: 0.5, gravity: -4 });
    this.ctx.audio.explosion();
    this.ctx.audio.metalImpact(1);
    this.waves.push({ active: true, id: this.nextId++, ownerId: owner.id, pos: point.clone(), radius, until: this.ctx.time + 0.9, color: 0xff5c5c });
    for (const pl of this.playersCache) {
      if (!pl.alive || pl === owner || !this.ctx.isEnemy(owner, pl)) continue;
      _dir.copy(pl.chestPosition).sub(point);
      const d = _dir.length();
      if (d > radius + 0.6) continue;
      _dir.normalize();
      const fall = THREE.MathUtils.clamp(1 - d / (radius + 0.6), 0.2, 1);
      this.ctx.damageEnemy(pl, owner, power * 0.35 * fall, 'REPULSE GRENADE', pl.chestPosition);
      pl.velocity.x += _dir.x * (10 + power * 0.35) * fall;
      pl.velocity.z += _dir.z * (10 + power * 0.35) * fall;
      pl.velocity.y += 5 * fall;
      pl.grounded = false;
    }
    for (const obj of this.ctx.magnets.objects) {
      if (obj.broken) continue;
      const d = obj.position.distanceTo(point);
      if (d > radius + 1.5) continue;
      _dir.copy(obj.position).sub(point);
      if (_dir.lengthSq() < 0.001) _dir.set(0, 1, 0);
      _dir.normalize();
      if (obj.breakable) obj.damage(power * 0.4, this.ctx.time, owner.id);
      if (!obj.spec.fixed && obj.body.isDynamic()) {
        const imp = obj.mass * (4 + power * 0.12) * (1 - d / (radius + 1.5) + 0.3);
        obj.body.applyImpulse({ x: _dir.x * imp, y: (Math.abs(_dir.y) + 0.7) * imp, z: _dir.z * imp }, true);
      }
    }
  }

  // ------------------------------------------------------------- SNARE
  deploySnare(owner: Player, point: THREE.Vector3, radius: number, duration: number, power: number): void {
    void power;
    const group = new THREE.Group();
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x9b8cff, transparent: true, opacity: 0.5,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    });
    const ring = new THREE.Mesh(this.torusGeo, ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.scale.setScalar(radius * 2);
    ring.position.y = 0.15;
    group.add(ring);
    const core = new THREE.Mesh(this.sphereGeo, new THREE.MeshBasicMaterial({
      color: 0xcfc4ff, transparent: true, opacity: 0.8,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }));
    core.scale.setScalar(0.3);
    core.position.y = 0.5;
    group.add(core);
    // drop to ground
    const down = this.ctx.physics.raycast(point.clone().add(new THREE.Vector3(0, 2, 0)), new THREE.Vector3(0, -1, 0), 8);
    const ground = down ? down.point.clone() : point.clone();
    group.position.copy(ground);
    this.ctx.scene.add(group);
    this.snares.push({
      active: true, id: this.nextId++, ownerId: owner.id, pos: ground.clone(),
      radius, until: this.ctx.time + duration, mesh: group, ring,
    });
    this.ctx.effects.ring(ground.clone(), 0x9b8cff, radius, 0.5);
    this.ctx.audio.anchor();
  }

  // ------------------------------------------------------------- MINE
  plantMine(owner: Player, point: THREE.Vector3): void {
    const def = subDef('mine');
    // cap 4 live mines per owner
    const mine = this.mines.filter((m) => m.active && m.ownerId === owner.id);
    while (mine.length >= 4) {
      const old = mine.shift()!;
      this.removeMine(old);
    }
    const group = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x3a2c1c, metalness: 0.8, roughness: 0.4,
      emissive: 0xffa42e, emissiveIntensity: 0.7,
    });
    const body = new THREE.Mesh(this.cylGeo, bodyMat);
    body.scale.set(0.34, 0.16, 0.34);
    body.position.y = 0.12;
    group.add(body);
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xff5030, toneMapped: false });
    const lamp = new THREE.Mesh(this.sphereGeo, lampMat);
    lamp.scale.setScalar(0.09);
    lamp.position.y = 0.26;
    lamp.name = 'lamp';
    group.add(lamp);
    // three splayed legs instead of a solid slab
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const leg = new THREE.Mesh(this.boxGeo, bodyMat);
      leg.scale.set(0.05, 0.04, 0.3);
      leg.position.set(Math.cos(a) * 0.16, 0.05, Math.sin(a) * 0.16);
      leg.rotation.y = -a + Math.PI / 2;
      group.add(leg);
    }
    // lamp cage + top cap
    const cage = new THREE.Mesh(this.torusGeo, bodyMat);
    cage.scale.setScalar(0.32);
    cage.position.y = 0.26;
    cage.rotation.x = Math.PI / 2;
    group.add(cage);
    const cap = new THREE.Mesh(this.cylGeo, bodyMat);
    cap.scale.set(0.2, 0.05, 0.2);
    cap.position.y = 0.32;
    group.add(cap);
    const down = this.ctx.physics.raycast(point.clone().add(new THREE.Vector3(0, 1.5, 0)), new THREE.Vector3(0, -1, 0), 6);
    const ground = down ? down.point.clone() : point.clone();
    group.position.copy(ground);
    this.ctx.scene.add(group);
    this.mines.push({
      active: true, id: this.nextId++, ownerId: owner.id, team: owner.team,
      pos: ground.clone(), armTimer: 0.8, mesh: group,
    });
    this.ctx.effects.ring(ground.clone(), 0xffa42e, 1.6, 0.35);
    this.ctx.audio.metalImpact(0.5);
  }

  private removeMine(m: MineEnt): void {
    if (!m.active) return;
    m.active = false;
    m.mesh.removeFromParent();
    const i = this.mines.indexOf(m);
    if (i >= 0) this.mines.splice(i, 1);
  }

  private detonateMine(m: MineEnt): void {
    const owner = this.ctx.getPlayerById(m.ownerId);
    const def = subDef('mine');
    this.removeMine(m);
    // small direct blast + heavy knockback
    this.ctx.effects.ring(m.pos.clone().add(new THREE.Vector3(0, 0.4, 0)), 0xffa42e, def.params.area * 1.5, 0.45);
    this.ctx.effects.flash(m.pos.clone().add(new THREE.Vector3(0, 0.5, 0)), 0xffa42e, 50, 0.25);
    this.ctx.effects.burst(m.pos.clone().add(new THREE.Vector3(0, 0.5, 0)), 0xffd0a0, { count: 30, speed: 10, size: 0.18, life: 0.5, gravity: -8 });
    this.ctx.audio.explosion();
    for (const pl of this.playersCache) {
      if (!pl.alive) continue;
      if (owner && (pl === owner || !this.ctx.isEnemy(owner, pl))) continue;
      _dir.copy(pl.chestPosition).sub(m.pos);
      const d = _dir.length();
      if (d > def.params.area + 0.5) continue;
      _dir.normalize();
      const fall = THREE.MathUtils.clamp(1 - d / (def.params.area + 0.5), 0.3, 1);
      this.ctx.damageEnemy(pl, owner, def.params.power * fall, 'MAGNETIC MINE', pl.chestPosition);
      pl.velocity.x += _dir.x * 9 * fall;
      pl.velocity.z += _dir.z * 9 * fall;
      pl.velocity.y += 6 * fall;
      pl.grounded = false;
    }
    for (const obj of this.ctx.magnets.objects) {
      if (obj.broken || obj.spec.fixed || !obj.body.isDynamic()) continue;
      const d = obj.position.distanceTo(m.pos);
      if (d > def.params.area + 1) continue;
      _dir.copy(obj.position).sub(m.pos).normalize();
      const imp = obj.mass * 6 * (1 - d / (def.params.area + 1) + 0.3);
      obj.body.applyImpulse({ x: _dir.x * imp, y: (Math.abs(_dir.y) + 0.8) * imp, z: _dir.z * imp }, true);
    }
  }

  // ------------------------------------------------------------- BEACON
  deployBeacon(owner: Player, point: THREE.Vector3, radius: number, duration: number): void {
    const group = new THREE.Group();
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x2a3d52, metalness: 0.9, roughness: 0.3, emissive: 0x4dc8ff, emissiveIntensity: 0.6 });
    const pole = new THREE.Mesh(this.cylGeo, poleMat);
    pole.scale.set(0.16, 1.5, 0.16);
    pole.position.y = 0.75;
    group.add(pole);
    // base flange + collar rings + antenna whip above the tip
    const flange = new THREE.Mesh(this.cylGeo, poleMat);
    flange.scale.set(0.5, 0.08, 0.5);
    flange.position.y = 0.04;
    group.add(flange);
    for (const cy of [0.5, 1.1]) {
      const collar = new THREE.Mesh(this.torusGeo, poleMat);
      collar.scale.setScalar(0.24);
      collar.position.y = cy;
      collar.rotation.x = Math.PI / 2;
      group.add(collar);
    }
    const whip = new THREE.Mesh(this.cylGeo, poleMat);
    whip.scale.set(0.05, 0.5, 0.05);
    whip.position.y = 1.85;
    group.add(whip);
    const tipMat = new THREE.MeshBasicMaterial({ color: 0xbfeaff, toneMapped: false });
    const tip = new THREE.Mesh(this.sphereGeo, tipMat);
    tip.scale.setScalar(0.14);
    tip.position.y = 1.6;
    tip.name = 'tip';
    group.add(tip);
    const ring = new THREE.Mesh(this.torusGeo, new THREE.MeshBasicMaterial({
      color: 0x4dc8ff, transparent: true, opacity: 0.4,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    }));
    ring.rotation.x = Math.PI / 2;
    ring.scale.setScalar(radius * 2);
    ring.position.y = 0.1;
    group.add(ring);
    const down = this.ctx.physics.raycast(point.clone().add(new THREE.Vector3(0, 2, 0)), new THREE.Vector3(0, -1, 0), 8);
    const ground = down ? down.point.clone() : point.clone();
    group.position.copy(ground);
    this.ctx.scene.add(group);
    this.beacons.push({
      active: true, id: this.nextId++, ownerId: owner.id, team: owner.team,
      pos: ground.clone(), radius, until: this.ctx.time + duration,
      mesh: group, pulse: 0,
    });
    this.ctx.effects.ring(ground.clone(), 0x4dc8ff, radius * 0.5, 0.5);
    this.ctx.audio.anchor();
  }

  // ------------------------------------------------------------- SHIELD
  /** Returns absorbed amount; called from Match.damagePlayer path via ctx hook. */
  private aegis = new Map<number, { hp: number; until: number }>();

  deployShield(owner: Player, hp: number, duration: number): void {
    const prev = this.aegis.get(owner.id);
    const max = prev ? Math.min(140, prev.hp + hp * 0.4) : hp;
    this.aegis.set(owner.id, { hp: max, until: this.ctx.time + duration });
    const c = owner.chestPosition;
    this.ctx.effects.ring(c, 0x4dffa8, 2.6, 0.5);
    this.ctx.effects.burst(c, 0x4dffa8, { count: 24, speed: 6, size: 0.16, life: 0.5 });
    this.ctx.audio.ability();
  }

  /** Absorb damage for `target` if a live aegis exists. Returns absorbed amount. */
  absorbAegis(target: Player, amount: number): number {
    const a = this.aegis.get(target.id);
    if (!a || a.until <= this.ctx.time || a.hp <= 0) return 0;
    const take = Math.min(a.hp, amount);
    a.hp -= take;
    const c = target.chestPosition;
    this.ctx.effects.impact(c, new THREE.Vector3(0, 1, 0), 0x4dffa8, false);
    this.ctx.effects.ring(c, 0x4dffa8, 1.8, 0.25);
    if (a.hp <= 0) this.aegis.delete(target.id);
    return take;
  }

  aegisActive(ownerId: number): boolean {
    const a = this.aegis.get(ownerId);
    return !!a && a.until > this.ctx.time && a.hp > 0;
  }

  /** Serialize live gadget entities for the host→guest snapshot. */
  netStates(out: NetGadgetState[]): void {
    const t = this.ctx.time;
    for (const m of this.mines) {
      if (m.active) out.push({ i: m.id, k: 'mine', o: m.ownerId, x: m.pos.x, y: m.pos.y, z: m.pos.z, r: 1.4, c: 0xffa42e, left: 30 });
    }
    for (const s of this.snares) {
      if (s.active) out.push({ i: s.id, k: 'snare', o: s.ownerId, x: s.pos.x, y: s.pos.y, z: s.pos.z, r: s.radius, c: 0x9b8cff, left: Math.max(0, s.until - t) });
    }
    for (const b of this.beacons) {
      if (b.active) out.push({ i: b.id, k: 'beacon', o: b.ownerId, x: b.pos.x, y: b.pos.y, z: b.pos.z, r: b.radius, c: 0x4dc8ff, left: Math.max(0, b.until - t) });
    }
    for (const [pid, a] of this.aegis) {
      if (a.until > t && a.hp > 0) out.push({ i: 900000 + pid, k: 'shield', o: pid, x: 0, y: 0, z: 0, r: 2.4, c: 0x4dffa8, left: a.until - t });
    }
    for (const w of this.waves) {
      if (w.active) out.push({ i: w.id, k: 'wave', o: w.ownerId, x: w.pos.x, y: w.pos.y, z: w.pos.z, r: w.radius, c: w.color, left: Math.max(0, w.until - t) });
    }
  }

  /** Test/diagnostics: live entity counts. */
  counts(ownerId?: number): { mines: number; snares: number; beacons: number; aegis: number; waves: number } {
    const f = <T extends { ownerId?: number }>(a: T[]) => (ownerId === undefined ? a.length : a.filter((x) => x.ownerId === ownerId).length);
    const aegis = ownerId === undefined ? this.aegis.size : (this.aegis.has(ownerId) ? 1 : 0);
    return { mines: f(this.mines), snares: f(this.snares), beacons: f(this.beacons), aegis, waves: f(this.waves) };
  }

  // ------------------------------------------------------------- update

  update(dt: number): void {
    const time = this.ctx.time;
    // mines: arm, blink, proximity detonate
    for (let i = this.mines.length - 1; i >= 0; i--) {
      const m = this.mines[i];
      if (!m.active) continue;
      m.armTimer -= dt;
      const lamp = m.mesh.getObjectByName('lamp') as THREE.Mesh | undefined;
      if (lamp) {
        const mat = lamp.material as THREE.MeshBasicMaterial;
        mat.color.setHex(m.armTimer > 0 ? 0xff5030 : (Math.sin(time * 10 + m.id) > 0 ? 0xffe08a : 0xff5030));
      }
      if (m.armTimer > 0) continue;
      const owner = this.ctx.getPlayerById(m.ownerId);
      for (const pl of this.playersCache) {
        if (!pl.alive || pl === owner) continue;
        if (owner && !this.ctx.isEnemy(owner, pl)) continue;
        if (pl.chestPosition.distanceToSquared(m.pos) < 2.0 * 2.0) {
          this.detonateMine(m);
          break;
        }
      }
      if (!m.active) continue;
      // mines also cook off if an enemy shoots them? kept simple: 30s lifetime
      if (time - (m.armTimer + 30) > 30) this.removeMine(m);
    }
    // snares: pull + slow
    for (let i = this.snares.length - 1; i >= 0; i--) {
      const s = this.snares[i];
      if (!s.active) continue;
      if (s.until <= time) {
        s.active = false;
        s.mesh.removeFromParent();
        this.snares.splice(i, 1);
        continue;
      }
      s.ring.scale.setScalar(s.radius * 2 * (1 + Math.sin(time * 4) * 0.04));
      const owner = this.ctx.getPlayerById(s.ownerId);
      for (const pl of this.playersCache) {
        if (!pl.alive || !owner || !this.ctx.isEnemy(owner, pl)) continue;
        const c = pl.chestPosition;
        const dx = c.x - s.pos.x;
        const dz = c.z - s.pos.z;
        const d = Math.hypot(dx, dz);
        if (d > s.radius || d < 0.5) continue;
        // slow + gentle pull toward center
        pl.velocity.x *= 0.86;
        pl.velocity.z *= 0.86;
        const pull = (1 - d / s.radius) * 6;
        pl.velocity.x -= (dx / d) * pull * dt * 8;
        pl.velocity.z -= (dz / d) * pull * dt * 8;
        pl.velocity.y -= 3 * dt;
      }
      for (const obj of this.ctx.magnets.objects) {
        if (obj.broken || obj.spec.fixed || !obj.body.isDynamic()) continue;
        const d = obj.position.distanceTo(s.pos);
        if (d > s.radius * 1.4 || d < 0.6) continue;
        _dir.copy(s.pos).sub(obj.position).normalize();
        const imp = obj.mass * 8 * dt * (1 - d / (s.radius * 1.4));
        obj.body.applyImpulse({ x: _dir.x * imp, y: _dir.y * imp, z: _dir.z * imp }, true);
      }
      if (Math.random() < dt * 14) {
        const a = Math.random() * Math.PI * 2;
        const r = s.radius * Math.random();
        this.ctx.effects.burst(_p.set(s.pos.x + Math.cos(a) * r, s.pos.y + 0.3, s.pos.z + Math.sin(a) * r), 0x9b8cff, {
          count: 1, speed: 0.6, size: 0.12, life: 0.5, gravity: -2,
        });
      }
    }
    // beacons: pulse + reveal enemies in radius with a tracking beam
    for (let i = this.beacons.length - 1; i >= 0; i--) {
      const b = this.beacons[i];
      if (!b.active) continue;
      if (b.until <= time) {
        b.active = false;
        b.mesh.removeFromParent();
        this.beacons.splice(i, 1);
        continue;
      }
      b.pulse += dt;
      const tip = b.mesh.getObjectByName('tip') as THREE.Mesh | undefined;
      if (tip) tip.scale.setScalar(0.14 + Math.sin(time * 6) * 0.04);
      const owner = this.ctx.getPlayerById(b.ownerId);
      for (const pl of this.playersCache) {
        if (!pl.alive || !owner || !this.ctx.isEnemy(owner, pl)) continue;
        const c = pl.chestPosition;
        const d = Math.hypot(c.x - b.pos.x, c.z - b.pos.z);
        if (d > b.radius || d < 0.5) continue;
        if (Math.floor(b.pulse * 2) % 2 === 0) continue; // ~2Hz strobe
        this.ctx.effects.beam(b.pos.clone().add(new THREE.Vector3(0, 1.7, 0)), c.clone(), 0xff4d5e, 0.02, 0.12);
        this.ctx.effects.ring(c.clone(), 0xff4d5e, 0.9, 0.3);
      }
    }
    // repulse waves: expanding ring visualization
    for (let i = this.waves.length - 1; i >= 0; i--) {
      const w = this.waves[i];
      if (!w.active || w.until <= time) {
        this.waves.splice(i, 1);
        continue;
      }
      const k = 1 - (w.until - time) / 0.9;
      this.ctx.effects.ring(w.pos.clone(), w.color, w.radius * (0.3 + k), 0.12);
    }
    // aegis expiry fx
    for (const [id, a] of this.aegis) {
      if (a.until <= time || a.hp <= 0) {
        const pl = this.ctx.getPlayerById(id);
        if (pl) this.ctx.effects.ring(pl.chestPosition, 0x4dffa8, 2.2, 0.35);
        this.aegis.delete(id);
      }
    }
  }

  clearAll(): void {
    for (const m of [...this.mines]) this.removeMine(m);
    for (const s of this.snares) { s.active = false; s.mesh.removeFromParent(); }
    this.snares = [];
    for (const b of this.beacons) { b.active = false; b.mesh.removeFromParent(); }
    this.beacons = [];
    this.waves = [];
    this.aegis.clear();
  }

  dispose(): void {
    this.clearAll();
    this.sphereGeo.dispose();
    this.boxGeo.dispose();
    this.torusGeo.dispose();
    this.cylGeo.dispose();
  }
}

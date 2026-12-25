import * as THREE from 'three';
import type { Player } from '../player/Player';
import type { MagneticObject } from '../magnet/MagneticObject';
import type { PhysicsWorld, RayHit } from '../physics/PhysicsWorld';
import type { Effects } from '../rendering/Effects';
import type { AudioManager } from '../audio/AudioManager';
import type { ActiveAbility } from '../abilities/AbilitySystem';
import type { Team } from '../../shared/types';
import type { NetProjectileState } from '../../shared/net';
import { MAGNET } from '../../shared/constants';

export type ProjectileKind =
  | 'bolt'
  | 'pellet'
  | 'disc'
  | 'tether'
  | 'anchorProj'
  | 'mortar'
  | 'flak'
  | 'thrum'
  | 'tag'
  | 'vortex'
  | 'charge'
  | 'wave';

export interface Projectile {
  active: boolean;
  kind: ProjectileKind;
  ownerId: number;
  ownerTeam: Team;
  color: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  damage: number;
  life: number;
  maxLife: number;
  gravityScale: number;
  pierce: number;
  age: number;
  mesh: THREE.Mesh;
  dir: THREE.Vector3;
  curveSign: number;
  returning: boolean;
  bounces: number;
  hitIds: Set<number>;
  radius: number;
  size: number;
  label: string;
  explodeRadius: number;
  explodeDamage: number;
  fuse: number;
  cluster: number;
  burstCount: number;
  burstDamage: number;
  burstSpeed: number;
  accentColor: number;
  /** SKYHOOK lock-on: target player id (-1 = none) + remaining steer time. */
  trackId: number;
  trackTime: number;
}

export interface TetherState {
  active: boolean;
  ownerId: number;
  attached: boolean;
  targetObject: MagneticObject | null;
  targetPlayer: Player | null;
  targetPoint: THREE.Vector3;
  age: number;
  pullCooldown: number;
  isStatic: boolean;
}

export interface AnchorEntity {
  id: number;
  ownerId: number;
  team: Team;
  pos: THREE.Vector3;
  mesh: THREE.Group;
  hp: number;
  maxHp: number;
  age: number;
  alive: boolean;
  linked: boolean;
  ringMat: THREE.MeshBasicMaterial;
}

/** GRAVITY MORTAR field: pulls metal & enemies in, then releases a shockwave. */
export interface VortexField {
  active: boolean;
  ownerId: number;
  pos: THREE.Vector3;
  radius: number;
  damage: number;
  age: number;
  pullTime: number;
  blasted: boolean;
  color: number;
  accentColor: number;
  mesh: THREE.Group;
}

/** KICKBACK CARBINE planted charge stuck to a surface. */
export interface ChargeEntity {
  active: boolean;
  ownerId: number;
  pos: THREE.Vector3;
  age: number;
  color: number;
  mesh: THREE.Mesh;
}

export interface ProjectileContext {
  scene: THREE.Scene;
  physics: PhysicsWorld;
  effects: Effects;
  audio: AudioManager;
  magnets: import('../magnet/MagnetSystem').MagnetSystem;
  isEnemy(a: Player, b: Player): boolean;
  getPlayerByCollider(handle: number): Player | null;
  getPlayerById(id: number): Player | null;
  getObjectByCollider(handle: number): MagneticObject | null;
  time: number;
  damagePlayer(target: Player, attacker: Player | null, amount: number, label: string, point: THREE.Vector3, crit?: boolean): number;
  findDomeShell(point: THREE.Vector3, attacker: Player): ActiveAbility | null;
  damageDome(dome: ActiveAbility, amount: number): void;
  onTetherAttach(owner: Player): void;
  onTetherEnd(owner: Player): void;
  onDiscReturn(owner: Player): void;
  onAnchorRemoved(owner: Player, refund: boolean): void;
  /** BATTLE ROYALE: called once per frame per live projectile (world pos + owner) so modes can detect hits on non-physics targets (loot chests). */
  onProjectileStep?(pos: THREE.Vector3, owner: Player): void;
}

const _delta = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _origin = new THREE.Vector3();
const _p = new THREE.Vector3();
const _seg = new THREE.Vector3();
const _segPoint = new THREE.Vector3();

const closestOnSegment = (a: THREE.Vector3, b: THREE.Vector3, p: THREE.Vector3, out: THREE.Vector3): void => {
  _seg.copy(b).sub(a);
  const len2 = _seg.lengthSq();
  if (len2 < 1e-6) {
    out.copy(a);
    return;
  }
  const t = THREE.MathUtils.clamp(_p.copy(p).sub(a).dot(_seg) / len2, 0, 1);
  out.copy(a).addScaledVector(_seg, t);
};

export class ProjectileSystem {
  private ctx: ProjectileContext;
  private pool: Projectile[] = [];
  private cursor = 0;
  private sphereGeo: THREE.SphereGeometry;
  private torusGeo: THREE.TorusGeometry;
  private mats = new Map<number, THREE.MeshBasicMaterial>();
  tethers = new Map<number, TetherState>();
  anchors: AnchorEntity[] = [];
  private nextAnchorId = 1;
  private anchorGeo: THREE.CylinderGeometry;
  private anchorOrbGeo: THREE.SphereGeometry;
  private tetherPullCooldown = new Map<number, number>();
  vortexFields: VortexField[] = [];
  charges: ChargeEntity[] = [];

  constructor(ctx: ProjectileContext, max = 180) {
    this.ctx = ctx;
    this.sphereGeo = new THREE.SphereGeometry(1, 10, 8);
    this.torusGeo = new THREE.TorusGeometry(0.3, 0.075, 8, 20);
    this.anchorGeo = new THREE.CylinderGeometry(0.12, 0.22, 0.85, 8);
    this.anchorOrbGeo = new THREE.SphereGeometry(0.2, 12, 10);
    for (let i = 0; i < max; i++) {
      const mesh = new THREE.Mesh(this.sphereGeo, this.getMat(0x2fe6ff));
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 4;
      ctx.scene.add(mesh);
      this.pool.push({
        active: false,
        kind: 'bolt',
        ownerId: -1,
        ownerTeam: 0,
        color: 0x2fe6ff,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        damage: 0,
        life: 0,
        maxLife: 0,
        gravityScale: 0,
        pierce: 0,
        age: 0,
        mesh,
        dir: new THREE.Vector3(0, 0, 1),
        curveSign: 1,
        returning: false,
        bounces: 0,
        hitIds: new Set<number>(),
        radius: 0.12,
        size: 0.12,
        label: 'PROJECTILE',
        explodeRadius: 0,
        explodeDamage: 0,
        fuse: 0,
        cluster: 0,
        burstCount: 0,
        burstDamage: 0,
        burstSpeed: 34,
        accentColor: 0xffffff,
        trackId: -1,
        trackTime: 0,
      });
    }
  }

  private getMat(color: number): THREE.MeshBasicMaterial {
    const found = this.mats.get(color);
    if (found) return found;
    const m = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.mats.set(color, m);
    return m;
  }

  spawn(opts: {
    kind: ProjectileKind;
    owner: Player;
    origin: THREE.Vector3;
    dir: THREE.Vector3;
    speed: number;
    damage: number;
    color: number;
    life: number;
    gravityScale?: number;
    pierce?: number;
    radius?: number;
    size?: number;
    label?: string;
    curveSign?: number;
    bounces?: number;
    explodeRadius?: number;
    explodeDamage?: number;
    fuse?: number;
    cluster?: number;
    burstCount?: number;
    burstDamage?: number;
    burstSpeed?: number;
    accentColor?: number;
    trackId?: number;
    trackTime?: number;
  }): Projectile | null {
    const p = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % this.pool.length;
    p.active = true;
    p.kind = opts.kind;
    p.ownerId = opts.owner.id;
    p.ownerTeam = opts.owner.team;
    p.color = opts.color;
    p.pos.copy(opts.origin);
    p.dir.copy(opts.dir).normalize();
    p.vel.copy(p.dir).multiplyScalar(opts.speed);
    p.damage = opts.damage;
    p.life = opts.life;
    p.maxLife = opts.life;
    p.gravityScale = opts.gravityScale ?? 0;
    p.pierce = opts.pierce ?? 0;
    p.age = 0;
    p.curveSign = opts.curveSign ?? 1;
    p.returning = false;
    p.bounces = opts.bounces ?? 0;
    p.hitIds.clear();
    p.radius = opts.radius ?? 0.14;
    p.size = opts.size ?? 0.13;
    p.label = opts.label ?? 'PROJECTILE';
    p.explodeRadius = opts.explodeRadius ?? 0;
    p.explodeDamage = opts.explodeDamage ?? 0;
    p.fuse = opts.fuse ?? 0;
    p.cluster = opts.cluster ?? 0;
    p.burstCount = opts.burstCount ?? 0;
    p.burstDamage = opts.burstDamage ?? 0;
    p.burstSpeed = opts.burstSpeed ?? 34;
    p.accentColor = opts.accentColor ?? opts.color;
    p.trackId = opts.trackId ?? -1;
    p.trackTime = opts.trackTime ?? 0;
    p.mesh.geometry = (opts.kind === 'disc' || opts.kind === 'wave') ? this.torusGeo : this.sphereGeo;
    p.mesh.material = this.getMat(opts.color);
    p.mesh.position.copy(opts.origin);
    if (opts.kind === 'disc') {
      p.mesh.scale.setScalar(1);
      p.mesh.lookAt(_p.copy(opts.origin).add(p.dir));
    } else if (opts.kind === 'wave') {
      // crescent slash-wave: elongated arc blade, edge leading the travel dir
      p.mesh.scale.set(2.1, 0.62, 0.5);
      p.mesh.lookAt(_p.copy(opts.origin).add(p.dir));
      p.mesh.rotateX(Math.PI / 2 * 0.92);
    } else if (opts.kind === 'anchorProj') {
      p.mesh.scale.setScalar(0.19);
    } else if (opts.kind === 'pellet') {
      p.mesh.scale.setScalar(0.085);
    } else if (opts.kind === 'tether') {
      p.mesh.scale.setScalar(0.11);
    } else if (opts.kind === 'mortar') {
      p.mesh.scale.setScalar(opts.size ?? 0.26);
    } else if (opts.kind === 'flak') {
      p.mesh.scale.setScalar(opts.size ?? 0.2);
    } else if (opts.kind === 'thrum') {
      p.mesh.scale.setScalar(opts.size ?? 0.18);
    } else if (opts.kind === 'tag') {
      p.mesh.scale.setScalar(opts.size ?? 0.11);
    } else if (opts.kind === 'vortex') {
      p.mesh.scale.setScalar(opts.size ?? 0.26);
    } else if (opts.kind === 'charge') {
      p.mesh.scale.setScalar(opts.size ?? 0.12);
    } else {
      p.mesh.scale.setScalar(opts.size ?? 0.13);
    }
    p.mesh.visible = true;
    return p;
  }

  private deactivate(p: Projectile): void {
    p.active = false;
    p.mesh.visible = false;
  }

  /** Mark all discs of a player as returning (RETURN CONTROL). */
  recallDiscs(ownerId: number): number {
    let count = 0;
    for (const p of this.pool) {
      if (p.active && p.kind === 'disc' && p.ownerId === ownerId && !p.returning) {
        p.returning = true;
        count++;
      }
    }
    return count;
  }

  countDiscs(ownerId: number): number {
    let c = 0;
    for (const p of this.pool) if (p.active && p.kind === 'disc' && p.ownerId === ownerId) c++;
    return c;
  }

  /** Live projectiles in flight (optionally for one owner). Used by the BUILD LAB readout. */
  countActive(ownerId?: number): number {
    let c = 0;
    for (const p of this.pool) if (p.active && (ownerId === undefined || p.ownerId === ownerId)) c++;
    return c;
  }

  // ------------------------------------------------------------------ tethers

  startTether(owner: Player, origin: THREE.Vector3, dir: THREE.Vector3, range: number): void {
    this.cancelTether(owner.id, false);
    const t: TetherState = {
      active: true,
      ownerId: owner.id,
      attached: false,
      targetObject: null,
      targetPlayer: null,
      targetPoint: new THREE.Vector3(),
      age: 0,
      pullCooldown: 0,
      isStatic: false,
    };
    this.tethers.set(owner.id, t);
    this.spawn({
      kind: 'tether',
      owner: owner,
      origin,
      dir,
      speed: 120,
      damage: 9,
      color: 0x2fe6ff,
      life: range / 120 + 0.05,
      gravityScale: 0,
      label: 'TETHER LANCE',
    });
  }

  getTether(ownerId: number): TetherState | null {
    const t = this.tethers.get(ownerId);
    return t && t.active ? t : null;
  }

  cancelTether(ownerId: number, notify = true): void {
    const t = this.tethers.get(ownerId);
    if (!t) return;
    if (t.active && notify) {
      const owner = this.ctx.getPlayerById(ownerId);
      if (owner) this.ctx.onTetherEnd(owner);
    }
    t.active = false;
    t.attached = false;
    t.targetObject = null;
    t.targetPlayer = null;
    this.tethers.delete(ownerId);
    for (const p of this.pool) {
      if (p.active && p.kind === 'tether' && p.ownerId === ownerId) this.deactivate(p);
    }
  }

  /** TETHER PULL. Returns true if something happened. */
  pullTether(owner: Player): boolean {
    const t = this.getTether(owner.id);
    if (!t || !t.attached) return false;
    const cd = this.tetherPullCooldown.get(owner.id) ?? 0;
    if (cd > 0) return false;
    const target = this.tetherTargetPoint(t);
    if (!target) return false;
    const from = owner.chestPosition;
    _dir.copy(target).sub(from);
    const dist = _dir.length();
    if (dist < 0.4) return false;
    _dir.divideScalar(dist);
    const obj = t.targetObject;
    const lightObject = obj && !obj.spec.fixed && !obj.isAnchored && obj.weight === 'light';
    if (lightObject && obj) {
      // yank the object toward the player
      const speed = Math.min(28, 14 + dist * 0.6);
      obj.body.setLinvel({ x: _dir.x * speed, y: _dir.y * speed + 2, z: _dir.z * speed }, true);
      obj.body.applyTorqueImpulse({ x: 0, y: (Math.random() - 0.5) * 8, z: 0 }, true);
      this.ctx.audio.magnetSet(1);
      this.ctx.audio.metalImpact(0.6);
      this.ctx.effects.ring(target.clone(), 0x2fe6ff, 2.2, 0.35);
    } else {
      // launch the player toward the anchor point
      const speed = 23;
      owner.velocity.copy(_dir).multiplyScalar(speed);
      owner.velocity.y = Math.max(owner.velocity.y, 2.5);
      owner.grounded = false;
      owner.airJumpUsed = false;
      owner.dashTimer = 0.22;
      owner.dashDir.copy(_dir);
      this.ctx.audio.dash();
      this.ctx.effects.burst(from, 0x2fe6ff, { count: 16, speed: 7, size: 0.16, life: 0.4, direction: _dir.clone().negate() });
      this.ctx.effects.ring(from, 0x2fe6ff, 2.4, 0.3);
      if (t.targetPlayer) {
        const victim = t.targetPlayer;
        _p.copy(victim.chestPosition).sub(from);
        const d = _p.length();
        if (d < 2.4) {
          this.ctx.damagePlayer(victim, owner, 8, 'TETHER LANCE', victim.chestPosition);
        }
      }
    }
    this.tetherPullCooldown.set(owner.id, 0.45);
    return true;
  }

  private tetherTargetPoint(t: TetherState): THREE.Vector3 | null {
    if (t.targetObject) {
      if (t.targetObject.broken) return null;
      return t.targetObject.position;
    }
    if (t.targetPlayer) {
      if (!t.targetPlayer.alive) return null;
      return t.targetPlayer.chestPosition;
    }
    if (t.isStatic) return t.targetPoint;
    return null;
  }

  // ------------------------------------------------------------------ anchors

  placeAnchor(owner: Player, pos: THREE.Vector3): void {
    // keep at most 2 per owner
    const mine = this.anchors.filter((a) => a.ownerId === owner.id && a.alive);
    if (mine.length >= 2) this.removeAnchor(mine[0], false);
    const group = new THREE.Group();
    const baseMat = new THREE.MeshStandardMaterial({
      color: 0x2a3d52,
      metalness: 0.9,
      roughness: 0.3,
      emissive: owner.teamColor(),
      emissiveIntensity: 0.9,
    });
    const body = new THREE.Mesh(this.anchorGeo, baseMat);
    body.position.y = 0.42;
    body.castShadow = true;
    group.add(body);
    const orbMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    const orbColor = new THREE.Color(owner.teamColor());
    orbMat.color.copy(orbColor);
    const orb = new THREE.Mesh(this.anchorOrbGeo, orbMat);
    orb.position.y = 1.05;
    group.add(orb);
    const ringMat = new THREE.MeshBasicMaterial({
      color: owner.teamColor(),
      transparent: true,
      opacity: 0.75,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.035, 6, 24), ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.12;
    group.add(ring);
    group.position.copy(pos);
    this.ctx.scene.add(group);

    const anchor: AnchorEntity = {
      id: this.nextAnchorId++,
      ownerId: owner.id,
      team: owner.team,
      pos: pos.clone(),
      mesh: group,
      hp: 45,
      maxHp: 45,
      age: 0,
      alive: true,
      linked: false,
      ringMat,
    };
    this.anchors.push(anchor);
    this.ctx.effects.ring(pos.clone(), owner.teamColor(), 2.6, 0.45);
    this.ctx.effects.burst(pos.clone().add(new THREE.Vector3(0, 0.6, 0)), owner.teamColor(), {
      count: 14,
      speed: 5,
      size: 0.14,
      life: 0.45,
    });
    this.ctx.audio.anchor();
    this.updateAnchorLinks();
  }

  /** Active projectiles for network snapshots (pool index is stable, so guests can interpolate by index). */
  netStates(out: NetProjectileState[]): void {
    out.length = 0;
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) continue;
      out.push({
        i,
        kind: p.kind,
        x: p.pos.x,
        y: p.pos.y,
        z: p.pos.z,
        vx: p.vel.x,
        vy: p.vel.y,
        vz: p.vel.z,
        color: p.color,
      });
    }
  }

  countAnchors(ownerId: number): number {
    let c = 0;
    for (const a of this.anchors) if (a.alive && a.ownerId === ownerId) c++;
    return c;
  }

  // ---------------------------------------------------------------- vortex fields & charges

  countCharges(ownerId: number): number {
    let c = 0;
    for (const ch of this.charges) if (ch.active && ch.ownerId === ownerId) c++;
    return c;
  }

  /** Detonate every live charge owned by `owner`. Returns how many blew up. */
  detonateCharges(owner: Player | null, ownerId?: number): number {
    const oid = owner ? owner.id : ownerId;
    if (oid === undefined) return 0;
    let n = 0;
    for (const ch of [...this.charges]) {
      if (!ch.active || ch.ownerId !== oid) continue;
      const o = owner ?? this.ctx.getPlayerById(oid);
      this.explode(ch.pos.clone(), o, 3.8, 24, 'KICKBACK CHARGE', ch.color, 0xffd0d0);
      this.removeCharge(ch);
      n++;
    }
    return n;
  }

  private plantCharge(owner: Player, point: THREE.Vector3, normal: THREE.Vector3): void {
    // keep at most 3 live charges per owner (oldest first)
    const mine = this.charges.filter((c) => c.active && c.ownerId === owner.id);
    while (mine.length >= 3) {
      const oldest = mine.shift()!;
      this.removeCharge(oldest);
    }
    const mesh = new THREE.Mesh(this.sphereGeo, this.getMat(0xff6b6b));
    mesh.scale.setScalar(0.13);
    mesh.position.copy(point).addScaledVector(normal, 0.07);
    mesh.renderOrder = 4;
    this.ctx.scene.add(mesh);
    this.charges.push({
      active: true,
      ownerId: owner.id,
      pos: mesh.position.clone(),
      age: 0,
      color: 0xff6b6b,
      mesh,
    });
    this.ctx.effects.burst(mesh.position, 0xff6b6b, { count: 8, speed: 3, size: 0.12, life: 0.3 });
    this.ctx.audio.metalImpact(0.4);
  }

  private removeCharge(ch: ChargeEntity): void {
    if (!ch.active) return;
    ch.active = false;
    ch.mesh.removeFromParent();
    const idx = this.charges.indexOf(ch);
    if (idx >= 0) this.charges.splice(idx, 1);
  }

  /** THRUM CANNON resonance: radial shock that chains through nearby metal objects. */
  private resonate(origin: THREE.Vector3, owner: Player | null, radius: number, damage: number, depth: number): void {
    const visited = new Set<MagneticObject>();
    interface Wave {
      point: THREE.Vector3;
      radius: number;
      damage: number;
      depth: number;
    }
    const queue: Wave[] = [{ point: origin.clone(), radius, damage, depth }];
    let guard = 0;
    while (queue.length > 0 && guard++ < 24) {
      const w = queue.shift()!;
      const fx = this.ctx.effects;
      fx.ring(w.point.clone(), 0xffc94d, w.radius * 1.5, 0.4);
      fx.burst(w.point.clone(), 0xfff0c0, { count: 18, speed: w.radius * 1.8, size: 0.15, life: 0.45, gravity: -6 });
      this.ctx.audio.metalImpact(0.7);
      // players caught in the wave
      for (const pl of this.playersCache) {
        if (!pl.alive) continue;
        if (owner && (pl === owner || !this.ctx.isEnemy(owner, pl))) continue;
        const c = pl.chestPosition;
        const d = c.distanceTo(w.point);
        if (d > w.radius) continue;
        const fall = THREE.MathUtils.clamp(1 - d / w.radius, 0, 1);
        this.ctx.damagePlayer(pl, owner, w.damage * (0.3 + 0.7 * fall), 'THRUM RESONANCE', c.clone());
        const kb = _dir.copy(c).sub(w.point).setY(0);
        if (kb.lengthSq() > 0.0001) {
          kb.normalize();
          pl.velocity.x += kb.x * fall * 7;
          pl.velocity.z += kb.z * fall * 7;
          pl.velocity.y += fall * 3;
        }
      }
      // metal objects: damage, shove, and propagate the resonance
      for (const obj of this.ctx.magnets.objects) {
        if (obj.broken || visited.has(obj)) continue;
        const d = obj.position.distanceTo(w.point);
        if (d > w.radius + Math.max(obj.spec.half[0], obj.spec.half[2])) continue;
        visited.add(obj);
        const fall = THREE.MathUtils.clamp(1 - d / (w.radius + 1), 0.2, 1);
        if (obj.breakable && owner) obj.damage(w.damage * 0.9 * fall, this.ctx.time ?? performance.now() / 1000, owner.id);
        if (!obj.spec.fixed && obj.body.isDynamic()) {
          const k = _dir.copy(obj.position).sub(w.point);
          if (k.lengthSq() < 0.0001) k.set(0, 1, 0);
          k.normalize();
          const imp = obj.mass * fall * (5 + w.depth * 1.5);
          obj.body.applyImpulse({ x: k.x * imp, y: (k.y * 0.5 + 0.6) * imp, z: k.z * imp }, true);
        }
        if (w.depth < 3 && (obj.breakable || obj.body.isDynamic())) {
          queue.push({
            point: obj.position.clone(),
            radius: w.radius * 0.72,
            damage: w.damage * 0.62,
            depth: w.depth + 1,
          });
        }
      }
    }
  }

  /** POLARITY TAGGER: apply a mark, or trigger the polarity reaction on a tagged enemy. */
  private applyTag(p: Projectile, target: Player, owner: Player | null, point: THREE.Vector3): void {
    const sign = p.curveSign >= 0 ? 1 : -1;
    const color = sign > 0 ? 0x6fd8ff : 0xffa42e;
    const already =
      owner !== null && target.polarity !== 0 && target.polarityTimer > 0 && target.polarityOwnerId === owner.id;
    if (already && owner) {
      // polarity reaction: attract pulls the victim in, repel throws them away
      const dmg = p.damage * 1.6;
      this.ctx.damagePlayer(target, owner, dmg, sign > 0 ? 'POLARITY ATTRACT' : 'POLARITY REPEL', point, true);
      const dir = _dir.copy(target.position).sub(owner.position).setY(0);
      if (dir.lengthSq() < 0.001) dir.set(0, 0, 1);
      dir.normalize();
      const power = sign > 0 ? -1 : 1;
      target.velocity.x += dir.x * power * 15;
      target.velocity.z += dir.z * power * 15;
      target.velocity.y += 4.5;
      target.grounded = false;
      this.ctx.effects.ring(point.clone(), color, 2.4, 0.4);
      this.ctx.effects.burst(point.clone(), color, { count: 22, speed: 9, size: 0.16, life: 0.45 });
      this.ctx.audio.critical();
      target.polarity = 0;
      target.polarityTimer = 0;
      target.polarityOwnerId = -1;
      return;
    }
    this.applyPlayerHit(p, target, owner, point);
    if (owner) {
      target.polarity = sign;
      target.polarityTimer = 4.5;
      target.polarityOwnerId = owner.id;
      this.ctx.effects.ring(point.clone(), color, 1.4, 0.35);
      this.ctx.effects.burst(point.clone(), color, { count: 10, speed: 5, size: 0.13, life: 0.4 });
    }
  }

  /** GRAVITY MORTAR: spawn the lingering pull-field at a detonation point. */
  private spawnVortexField(p: Projectile, point: THREE.Vector3, owner: Player | null): void {
    const group = new THREE.Group();
    const ringMat = new THREE.MeshBasicMaterial({
      color: p.color,
      transparent: true,
      opacity: 0.6,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const rings: THREE.Mesh[] = [];
    for (let i = 0; i < 3; i++) {
      const ring = new THREE.Mesh(this.torusGeo, ringMat);
      const s = (p.explodeRadius || 4.5) / 0.3;
      ring.scale.setScalar(s * (1 - i * 0.22));
      ring.rotation.x = Math.PI / 2 + i * 0.35;
      ring.rotation.y = i * 1.1;
      ring.position.y = 0.25 + i * 0.35;
      group.add(ring);
      rings.push(ring);
    }
    const core = new THREE.Mesh(this.sphereGeo, this.getMat(p.accentColor));
    core.scale.setScalar(0.22);
    core.position.y = 0.4;
    group.add(core);
    group.position.copy(point);
    this.ctx.scene.add(group);
    this.vortexFields.push({
      active: true,
      ownerId: owner ? owner.id : -1,
      pos: point.clone(),
      radius: p.explodeRadius || 4.5,
      damage: p.explodeDamage || 30,
      age: 0,
      pullTime: 2.3,
      blasted: false,
      color: p.color,
      accentColor: p.accentColor,
      mesh: group,
    });
    this.ctx.effects.ring(point.clone(), p.color, (p.explodeRadius || 4.5) * 1.3, 0.5);
    this.ctx.audio.explosion();
    void rings;
  }

  recallLastAnchor(owner: Player): boolean {
    const mine = this.anchors.filter((a) => a.ownerId === owner.id && a.alive);
    if (!mine.length) return false;
    this.removeAnchor(mine[mine.length - 1], true);
    return true;
  }

  private removeAnchor(a: AnchorEntity, notify: boolean): void {
    if (!a.alive) return;
    a.alive = false;
    a.linked = false;
    this.ctx.effects.burst(a.pos.clone().add(new THREE.Vector3(0, 0.6, 0)), a.ringMat.color.getHex(), {
      count: 18,
      speed: 6,
      size: 0.14,
      life: 0.5,
    });
    this.ctx.effects.ring(a.pos.clone(), a.ringMat.color.getHex(), 2.2, 0.4);
    a.mesh.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
    a.mesh.removeFromParent();
    const idx = this.anchors.indexOf(a);
    if (idx >= 0) this.anchors.splice(idx, 1);
    this.updateAnchorLinks();
    if (notify) {
      const owner = this.ctx.getPlayerById(a.ownerId);
      if (owner) this.ctx.onAnchorRemoved(owner, true);
    }
  }

  private updateAnchorLinks(): void {
    for (const a of this.anchors) a.linked = false;
    const byOwner = new Map<number, AnchorEntity[]>();
    for (const a of this.anchors) {
      if (!a.alive) continue;
      const list = byOwner.get(a.ownerId) ?? [];
      list.push(a);
      byOwner.set(a.ownerId, list);
    }
    for (const list of byOwner.values()) {
      if (list.length >= 2) {
        const a = list[0];
        const b = list[1];
        if (a.pos.distanceTo(b.pos) <= 30) {
          a.linked = true;
          b.linked = true;
        }
      }
    }
  }

  /** Damage anchors near a world point. Returns true if any anchor was hit. */
  damageAnchorsNear(point: THREE.Vector3, radius: number, damage: number, attacker: Player | null): boolean {
    let hit = false;
    for (const a of [...this.anchors]) {
      if (!a.alive) continue;
      if (attacker && a.ownerId === attacker.id) continue;
      if (!attacker) continue;
      const owner = this.ctx.getPlayerById(a.ownerId);
      if (owner && !this.ctx.isEnemy(attacker, owner)) continue;
      const center = _p.copy(a.pos).add(new THREE.Vector3(0, 0.6, 0));
      if (center.distanceTo(point) <= radius + 0.5) {
        a.hp -= damage;
        hit = true;
        this.ctx.effects.burst(center.clone(), a.ringMat.color.getHex(), { count: 8, speed: 4, size: 0.12, life: 0.35 });
        if (a.hp <= 0) {
          this.ctx.audio.metalImpact(1);
          if (attacker) attacker.addAbility(3);
          this.removeAnchor(a, false);
        }
      }
    }
    return hit;
  }

  // ------------------------------------------------------------------ update

  private hitAnchorAt(point: THREE.Vector3, owner: Player): AnchorEntity | null {
    for (const a of this.anchors) {
      if (!a.alive) continue;
      const ownerP = this.ctx.getPlayerById(a.ownerId);
      if (!ownerP || !this.ctx.isEnemy(owner, ownerP)) continue;
      const c = _p.copy(a.pos).add(new THREE.Vector3(0, 0.6, 0));
      if (c.distanceTo(point) < 0.75) return a;
    }
    return null;
  }

  private applyPlayerHit(p: Projectile, target: Player, owner: Player | null, point: THREE.Vector3): void {
    const dmg = this.ctx.damagePlayer(target, owner, p.damage, p.label, point, p.kind === 'disc');
    if (owner && dmg > 0) {
      owner.stats.shotsHit++;
      this.ctx.effects.impact(point, _dir.clone().negate(), p.color, p.kind === 'disc');
      this.ctx.audio.hit();
      if (target.health <= 0) {
        // kill feedback handled by Match
      }
    }
  }

  /** Radial explosion: damage + knockback players, shove / break magnetic objects. */
  private explode(point: THREE.Vector3, owner: Player | null, radius: number, damage: number, label: string, color: number, accent: number): void {
    const fx = this.ctx.effects;
    fx.ring(point.clone(), color, radius * 1.5, 0.45);
    fx.ring(point.clone(), accent, radius, 0.35);
    fx.flash(point.clone(), color, 40, 0.22);
    fx.burst(point.clone(), accent, { count: 30, speed: radius * 2.6, size: 0.2, life: 0.55, gravity: -8 });
    this.ctx.audio.explosion();
    const reach = radius + 0.45;
    for (const pl of this.playersCache) {
      if (!pl.alive) continue;
      if (owner && (pl === owner || !this.ctx.isEnemy(owner, pl))) continue;
      const c = pl.chestPosition;
      const d = c.distanceTo(point);
      if (d > reach) continue;
      const to = _dir.copy(c).sub(point);
      const len = to.length();
      if (len > 0.3) {
        to.divideScalar(len);
        const wall = this.ctx.physics.raycast(point, to, len - 0.25);
        if (wall) continue;
      }
      const fall = THREE.MathUtils.clamp(1 - d / reach, 0, 1);
      const amount = damage * (0.35 + 0.65 * fall);
      this.ctx.damagePlayer(pl, owner, amount, label, c.clone());
      const kb = _dir.copy(c).sub(point).setY(0);
      if (kb.lengthSq() > 0.0001) kb.normalize();
      const push = (5.5 + fall * 8) * (owner ? 1 : 0.7);
      pl.velocity.x += kb.x * push;
      pl.velocity.z += kb.z * push;
      pl.velocity.y += 3.2 + fall * 3.4;
    }
    for (const obj of this.ctx.magnets.objects) {
      if (obj.broken) continue;
      const d = obj.position.distanceTo(point);
      if (d > reach + Math.max(obj.spec.half[0], obj.spec.half[2])) continue;
      const fall = THREE.MathUtils.clamp(1 - d / (reach + 1), 0.15, 1);
      if (obj.breakable && owner) obj.damage(damage * 0.55 * fall, this.ctx.time ?? performance.now() / 1000, owner.id);
      if (!obj.spec.fixed && obj.body.isDynamic()) {
        const k = _dir.copy(obj.position).sub(point);
        if (k.lengthSq() < 0.0001) k.set(0, 1, 0);
        k.normalize();
        const imp = obj.mass * fall * 7.5;
        obj.body.applyImpulse({ x: k.x * imp, y: (k.y * 0.6 + 0.55) * imp, z: k.z * imp }, true);
      }
    }
  }

  /** Flak airburst: spray pellets outward from the burst point. */
  private airburst(p: Projectile, point: THREE.Vector3, owner: Player): void {
    const count = Math.max(1, p.burstCount || 10);
    const base = p.dir.clone().setY(0);
    if (base.lengthSq() < 0.001) base.set(0, 0, 1);
    base.normalize();
    for (let i = 0; i < count; i++) {
      const az = (i / count) * Math.PI * 2 + (i % 2) * 0.3;
      const elev = 0.12 + 0.5 * (((i * 7) % 5) / 5);
      const out = base.clone().multiplyScalar(Math.cos(az)).add(new THREE.Vector3(-base.z, 0, base.x).multiplyScalar(Math.sin(az)));
      out.y = elev;
      out.normalize();
      this.spawn({
        kind: 'pellet',
        owner,
        origin: point.clone(),
        dir: out,
        speed: p.burstSpeed,
        damage: p.burstDamage || 9,
        color: i % 2 === 0 ? p.accentColor : p.color,
        life: 0.32,
        gravityScale: 0.35,
        label: p.label,
        radius: 0.09,
        size: 0.11,
      });
    }
    const fx = this.ctx.effects;
    fx.flash(point.clone(), p.accentColor, 34, 0.16);
    fx.ring(point.clone(), p.color, 2.6, 0.3);
    fx.burst(point.clone(), p.accentColor, { count: 16, speed: 14, size: 0.14, life: 0.3 });
    this.ctx.audio.explosion();
  }

  /** Spawn the cluster bomblets of a cluster shell. */
  private spawnCluster(p: Projectile, point: THREE.Vector3, owner: Player): void {
    const base = p.dir.clone().setY(0);
    if (base.lengthSq() < 0.001) base.set(0, 0, 1);
    base.normalize();
    for (let i = -1; i <= 1; i++) {
      const ang = i * 0.72;
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      const dir = new THREE.Vector3(base.x * c + base.z * s, 1.35, -base.x * s + base.z * c).normalize();
      this.spawn({
        kind: 'mortar',
        owner,
        origin: point.clone().add(new THREE.Vector3(0, 0.3, 0)),
        dir,
        speed: 20 + Math.abs(i) * 3,
        damage: p.damage * 0.4,
        color: p.color,
        life: 1.2,
        gravityScale: 1.6,
        label: 'CLUSTER SHELL',
        radius: 0.24,
        size: 0.22,
        explodeRadius: 2.8,
        explodeDamage: (p.explodeDamage || 25) * 0.45,
        fuse: 0.42,
        accentColor: p.accentColor,
      });
    }
  }

  /** Handle mortar impact / flak surface burst. Returns true when the projectile detonated. */
  private detonate(p: Projectile, point: THREE.Vector3, owner: Player | null): boolean {
    if (p.kind === 'flak') {
      if (owner) this.airburst(p, point, owner);
      this.deactivate(p);
      return true;
    }
    if (p.kind === 'mortar') {
      if (owner) {
        if (p.cluster > 0) {
          // Cluster shell: small initial blast at the impact point, then scatter 3 bomblets.
          this.explode(point, owner, Math.min(3.4, p.explodeRadius || 4.2), (p.explodeDamage || 40) * 0.55, p.label, p.color, p.accentColor);
          this.spawnCluster(p, point, owner);
        } else {
          this.explode(point, owner, p.explodeRadius || 4.6, p.explodeDamage || 55, p.label, p.color, p.accentColor);
        }
      } else {
        this.ctx.effects.ring(point.clone(), p.color, (p.explodeRadius || 4.4) * 1.2, 0.35);
        this.ctx.effects.burst(point.clone(), p.accentColor, { count: 16, speed: 9, size: 0.18, life: 0.45, gravity: -8 });
      }
      this.deactivate(p);
      return true;
    }
    if (p.kind === 'vortex') {
      if (owner) {
        this.spawnVortexField(p, point, owner);
      } else {
        this.ctx.effects.ring(point.clone(), p.color, (p.explodeRadius || 4.5) * 1.3, 0.4);
        this.ctx.effects.burst(point.clone(), p.accentColor, { count: 18, speed: 8, size: 0.18, life: 0.5, gravity: -6 });
      }
      this.deactivate(p);
      return true;
    }
    return false;
  }

  private handleStandard(p: Projectile, dt: number, owner: Player | null): void {
    // SKYHOOK lock-on: steer toward the tracked target while trackTime lasts
    if (p.trackId >= 0 && p.trackTime > 0) {
      p.trackTime -= dt;
      const target = this.ctx.getPlayerById(p.trackId);
      if (target && target.alive) {
        _dir.copy(target.chestPosition).sub(p.pos);
        const d = _dir.length();
        if (d > 0.5) {
          _dir.divideScalar(d);
          const speed = p.vel.length();
          const turn = 1 - Math.exp(-dt * 4.2);
          p.vel.lerp(_dir.clone().multiplyScalar(speed), turn);
          if (p.vel.lengthSq() < 1) p.vel.copy(_dir).multiplyScalar(speed);
        }
      } else {
        p.trackId = -1;
      }
    }
    // integrate
    const g = -26 * p.gravityScale;
    p.vel.y += g * dt;
    _delta.copy(p.vel).multiplyScalar(dt);
    let remaining = _delta.length();
    if (remaining < 1e-5) return;
    _dir.copy(_delta).divideScalar(remaining);
    _origin.copy(p.pos);
    const exclude = owner ? owner.collider : null;
    let guard = 0;
    let finalPos = p.pos.clone().add(_delta);

    while (remaining > 0.0001 && guard++ < 5) {
      const hit = this.ctx.physics.raycast(_origin, _dir, remaining + p.radius, guard === 1 ? exclude : null);
      if (!hit) break;

      const point = hit.point;

      // Enemy dome shell
      if (owner) {
        const dome = this.ctx.findDomeShell(point, owner);
        if (dome) {
          this.ctx.damageDome(dome, Math.max(6, p.damage * 0.7));
          this.ctx.effects.impact(point, hit.normal, 0x4dffa8, false);
          this.ctx.audio.metalImpact(0.5);
          if (!this.detonate(p, point, owner)) this.deactivate(p);
          return;
        }
      }

      // anchors
      if (owner) {
        const anchor = this.hitAnchorAt(point, owner);
        if (anchor) {
          anchor.hp -= p.damage * 0.7;
          this.ctx.effects.impact(point, hit.normal, anchor.ringMat.color.getHex(), false);
          this.ctx.audio.metalImpact(0.6);
          if (anchor.hp <= 0) this.removeAnchor(anchor, false);
          if (!this.detonate(p, point, owner)) this.deactivate(p);
          return;
        }
      }

      // players
      const hitPlayer = this.ctx.getPlayerByCollider(hit.colliderHandle);
      if (hitPlayer) {
        const friendly = !owner || hitPlayer === owner || !this.ctx.isEnemy(owner, hitPlayer);
        if (friendly || p.hitIds.has(hitPlayer.id)) {
          _origin.copy(point).addScaledVector(_dir, 0.08);
          remaining -= hit.distance + 0.08;
          continue;
        }
        p.hitIds.add(hitPlayer.id);
        if (p.kind === 'tag') {
          this.applyTag(p, hitPlayer, owner, point);
          this.deactivate(p);
          return;
        }
        if (p.kind === 'charge') {
          if (owner) this.plantCharge(owner, point, hit.normal);
          this.deactivate(p);
          return;
        }
        if (p.kind === 'flak') {
          this.detonate(p, point, owner);
          return;
        }
        this.applyPlayerHit(p, hitPlayer, owner, point);
        if (p.kind === 'mortar' || p.kind === 'vortex') {
          this.detonate(p, point, owner);
          return;
        }
        if (p.kind === 'thrum') {
          this.resonate(point, owner, p.explodeRadius || 6.5, p.explodeDamage || 20, 0);
          this.deactivate(p);
          return;
        }
        if (p.kind === 'anchorProj' && owner) {
          this.placeAnchor(owner, hitPlayer.position.clone());
          this.deactivate(p);
          return;
        }
        // tether attaches to enemies
        if (p.kind === 'tether') {
          const t = this.tethers.get(p.ownerId);
          if (t && t.active) {
            t.attached = true;
            t.targetPlayer = hitPlayer;
            if (owner) this.ctx.onTetherAttach(owner);
            this.ctx.effects.ring(point.clone(), p.color, 1.6, 0.3);
          }
          this.deactivate(p);
          return;
        }
        if (p.pierce > 0) {
          p.pierce--;
          _origin.copy(point).addScaledVector(_dir, 0.12);
          remaining -= hit.distance + 0.12;
          continue;
        }
        this.deactivate(p);
        return;
      }

      // magnetic objects
      const obj = this.ctx.getObjectByCollider(hit.colliderHandle);
      if (obj) {
        if (obj.breakable) {
          const broke = obj.damage(p.damage, this.ctx.time ?? performance.now() / 1000, owner?.id ?? null);
          if (broke) {
            this.ctx.effects.burst(point, 0x9bf6ff, { count: 26, speed: 9, size: 0.18, life: 0.7, gravity: -10 });
            this.ctx.audio.metalImpact(1);
          }
        }
        if ((p.kind === 'mortar' || p.kind === 'flak' || p.kind === 'vortex') && this.detonate(p, point, owner)) return;
        if (p.kind === 'thrum') {
          if (obj.breakable) obj.damage(p.damage, this.ctx.time ?? performance.now() / 1000, owner?.id ?? null);
          this.resonate(point, owner, p.explodeRadius || 6.5, p.explodeDamage || 20, 0);
          this.deactivate(p);
          return;
        }
        if (p.kind === 'charge') {
          if (owner) this.plantCharge(owner, point, hit.normal);
          this.deactivate(p);
          return;
        }
        if (p.kind === 'anchorProj' && owner) {
          this.placeAnchor(owner, point.clone().addScaledVector(hit.normal, 0.15));
          this.deactivate(p);
          return;
        }
        if (p.kind === 'tether') {
          const t = this.tethers.get(p.ownerId);
          if (t && t.active) {
            t.attached = true;
            t.targetObject = obj;
            if (owner) this.ctx.onTetherAttach(owner);
            this.ctx.effects.ring(point.clone(), p.color, 1.8, 0.3);
            this.ctx.effects.burst(point.clone(), p.color, { count: 10, speed: 5, size: 0.13, life: 0.35 });
            this.ctx.audio.metalImpact(0.6);
          }
          this.deactivate(p);
          return;
        }
        // knock the object a little
        if (!obj.spec.fixed && obj.body.isDynamic()) {
          obj.body.applyImpulseAtPoint(
            { x: _dir.x * p.damage * 1.6, y: _dir.y * p.damage * 1.6, z: _dir.z * p.damage * 1.6 },
            { x: point.x, y: point.y, z: point.z },
            true,
          );
        }
        this.ctx.effects.impact(point, hit.normal, p.color, false);
        this.ctx.effects.burst(point, 0xffe9a8, { count: 6, speed: 6, size: 0.09, life: 0.3, gravity: -10 });
        this.ctx.audio.metalImpact(0.5);
        this.deactivate(p);
        return;
      }

      // static world
      if ((p.kind === 'mortar' || p.kind === 'flak' || p.kind === 'vortex') && this.detonate(p, point, owner)) return;
      if (p.kind === 'thrum') {
        this.resonate(point, owner, p.explodeRadius || 6.5, p.explodeDamage || 20, 0);
        this.deactivate(p);
        return;
      }
      if (p.kind === 'charge') {
        if (owner) this.plantCharge(owner, point, hit.normal);
        this.deactivate(p);
        return;
      }
      if (p.kind === 'anchorProj' && owner) {
        const up = hit.normal.y < 0.5 ? 0.25 : 0;
        this.placeAnchor(owner, point.clone().addScaledVector(hit.normal, 0.15).add(new THREE.Vector3(0, up, 0)));
        this.deactivate(p);
        return;
      }
      if (p.kind === 'tether') {
        const t = this.tethers.get(p.ownerId);
        if (t && t.active) {
          t.attached = true;
          t.isStatic = true;
          t.targetPoint.copy(point).addScaledVector(hit.normal, 0.25);
          if (owner) this.ctx.onTetherAttach(owner);
          this.ctx.effects.ring(t.targetPoint.clone(), p.color, 1.6, 0.3);
          this.ctx.effects.burst(t.targetPoint.clone(), p.color, { count: 10, speed: 5, size: 0.13, life: 0.35 });
          this.ctx.audio.metalImpact(0.6);
        }
        this.deactivate(p);
        return;
      }
      this.ctx.effects.impact(point, hit.normal, p.color, false);
      this.ctx.audio.metalImpact(0.25);
      this.deactivate(p);
      return;
    }

    if (p.active) {
      p.pos.copy(finalPos);
      p.mesh.position.copy(p.pos);
      if (p.kind === 'bolt' || p.kind === 'wave') {
        p.mesh.lookAt(_p.copy(p.pos).add(_dir));
        if (p.kind === 'wave') p.mesh.rotateX(Math.PI / 2 * 0.92);
      }
    }
  }

  private handleDisc(p: Projectile, dt: number, owner: Player | null): void {
    p.age += dt;
    if (!owner) {
      this.deactivate(p);
      return;
    }
    const ownerChest = owner.chestPosition;
    const distToOwner = p.pos.distanceTo(ownerChest);

    if (p.returning) {
      // steer toward the owner
      _dir.copy(ownerChest).sub(p.pos);
      if (distToOwner < 1.7 && p.age > 0.35) {
        this.deactivate(p);
        this.ctx.onDiscReturn(owner);
        this.ctx.effects.burst(ownerChest, p.color, { count: 8, speed: 4, size: 0.12, life: 0.3 });
        return;
      }
      _dir.normalize();
      const speed = Math.min(38, p.vel.length() + 70 * dt);
      p.vel.lerp(_dir.multiplyScalar(speed), 1 - Math.exp(-dt * 5));
    } else {
      // curved flight: lateral acceleration perpendicular to travel direction
      _dir.copy(p.vel).setY(0);
      if (_dir.lengthSq() > 0.01) {
        _dir.normalize();
        const side = _p.set(-_dir.z, 0, _dir.x).multiplyScalar(p.curveSign * 24);
        p.vel.x += side.x * dt;
        p.vel.z += side.z * dt;
      }
      if (p.age > 1.15) p.returning = true;
    }

    // gentle gravity so the arc is readable
    p.vel.y -= 2.2 * dt;

    _delta.copy(p.vel).multiplyScalar(dt);
    flip: {
      const dist = _delta.length();
      if (dist < 1e-5) break flip;
      _dir.copy(_delta).divideScalar(dist);
      const hit = this.ctx.physics.raycast(p.pos, _dir, dist + 0.2, owner.collider);
      if (!hit) {
        p.pos.add(_delta);
        break flip;
      }
      // ignore friendly players (pass through)
      const hitPlayer = this.ctx.getPlayerByCollider(hit.colliderHandle);
      if (hitPlayer && (!this.ctx.isEnemy(owner, hitPlayer) || hitPlayer === owner)) {
        p.pos.add(_delta);
        break flip;
      }
      const dome = this.ctx.findDomeShell(hit.point, owner);
      if (dome) {
        this.ctx.damageDome(dome, 16);
        this.ctx.effects.impact(hit.point, hit.normal, 0x4dffa8, false);
        this.ctx.effects.burst(hit.point, p.color, { count: 14, speed: 7, size: 0.14, life: 0.4 });
        this.deactivate(p);
        return;
      }
      if (hitPlayer && this.ctx.isEnemy(owner, hitPlayer) && !p.hitIds.has(hitPlayer.id) && p.age > 0.08) {
        p.hitIds.add(hitPlayer.id);
        this.applyPlayerHit(p, hitPlayer, owner, hit.point);
        // bounce away
        p.vel.addScaledVector(hit.normal, Math.abs(p.vel.dot(hit.normal)) * 1.4 + 4);
        p.pos.copy(hit.point).addScaledVector(hit.normal, 0.35);
        break flip;
      }
      const anchor = this.hitAnchorAt(hit.point, owner);
      if (anchor) {
        anchor.hp -= 12;
        if (anchor.hp <= 0) this.removeAnchor(anchor, false);
        p.vel.reflect(hit.normal).multiplyScalar(0.85);
        p.pos.copy(hit.point).addScaledVector(hit.normal, 0.3);
        this.ctx.effects.impact(hit.point, hit.normal, p.color, false);
        break flip;
      }
      const obj = this.ctx.getObjectByCollider(hit.colliderHandle);
      if (obj && obj.breakable) obj.damage(14, performance.now() / 1000, owner.id);
      if (p.bounces > 0) {
        p.bounces--;
        p.vel.reflect(hit.normal).multiplyScalar(0.86);
        p.vel.y += 0.8;
        p.pos.copy(hit.point).addScaledVector(hit.normal, 0.3);
        this.ctx.effects.impact(hit.point, hit.normal, p.color, false);
        this.ctx.effects.burst(hit.point, p.color, { count: 10, speed: 6, size: 0.13, life: 0.35 });
        this.ctx.audio.metalImpact(0.5);
      } else {
        this.ctx.effects.impact(hit.point, hit.normal, p.color, false);
        this.ctx.effects.burst(hit.point, p.color, { count: 14, speed: 5, size: 0.14, life: 0.4 });
        this.deactivate(p);
        return;
      }
    }

    p.mesh.position.copy(p.pos);
    p.mesh.lookAt(_p.copy(p.pos).add(p.vel));
    p.mesh.rotation.z += p.age * 14;
    for (let i = 0; i < 2; i++) {
      if (Math.random() < dt * 30) {
        this.ctx.effects.burst(p.pos, p.color, { count: 1, speed: 0.8, size: 0.16, life: 0.3, gravity: 0, drag: 0.5 });
      }
    }
    void distToOwner;
  }

  update(dt: number, time: number): void {
    // projectiles
    for (const p of this.pool) {
      if (!p.active) continue;
      p.life -= dt;
      p.age += dt;
      const owner = this.ctx.getPlayerById(p.ownerId);
      if (p.life <= 0 && owner && (p.kind === 'mortar' || p.kind === 'flak' || p.kind === 'vortex')) {
        this.detonate(p, p.pos.clone(), owner);
        continue;
      }
      if (p.life <= 0 || !owner) {
        if (p.kind === 'tether') {
          const t = this.tethers.get(p.ownerId);
          if (t && t.active && !t.attached) this.cancelTether(p.ownerId, true);
        }
        this.deactivate(p);
        continue;
      }
      if (p.kind === 'disc') {
        this.handleDisc(p, dt, owner);
        if (p.active) this.ctx.onProjectileStep?.(p.pos, owner);
        continue;
      }
      // flak proximity fuse: burst as soon as an enemy is within reach
      if (p.kind === 'flak' && p.age > 0.05) {
        let trigger = false;
        for (const pl of this.playersCache) {
          if (!pl.alive || pl === owner || !this.ctx.isEnemy(owner, pl)) continue;
          if (pl.chestPosition.distanceToSquared(p.pos) < 2.4 * 2.4) {
            trigger = true;
            break;
          }
        }
        if (trigger) {
          this.detonate(p, p.pos.clone(), owner);
          continue;
        }
      }
      if ((p.kind === 'mortar' || p.kind === 'flak' || p.kind === 'vortex') && p.fuse > 0 && p.age >= p.fuse) {
        this.detonate(p, p.pos.clone(), owner);
        continue;
      }
      this.handleStandard(p, dt, owner);
      if (p.active) this.ctx.onProjectileStep?.(p.pos, owner);
      if (p.active) {
        // trail
        {
          if (Math.random() < dt * 40) {
            this.ctx.effects.burst(p.pos, p.color, { count: 1, speed: 0.4, size: p.kind === 'pellet' ? 0.09 : 0.14, life: 0.22, gravity: 0, drag: 0.4 });
          }
        }
        if (p.kind === 'tether') {
          // visible wire while the projectile is still flying
          const hand = owner.chestPosition;
          this.ctx.effects.beam(hand, p.pos, p.color, 0.022, 0.04);
        }
      }
    }

    // pull cooldowns
    for (const [id, cd] of this.tetherPullCooldown) {
      const n = cd - dt;
      if (n <= 0) this.tetherPullCooldown.delete(id);
      else this.tetherPullCooldown.set(id, n);
    }

    // polarity tag timers
    for (const pl of this.playersCache) {
      if (pl.polarityTimer > 0) {
        pl.polarityTimer -= dt;
        if (pl.polarityTimer <= 0) {
          pl.polarity = 0;
          pl.polarityOwnerId = -1;
        }
      }
    }

    // vortex fields (GRAVITY MORTAR)
    for (let i = this.vortexFields.length - 1; i >= 0; i--) {
      const f = this.vortexFields[i];
      if (!f.active) {
        this.vortexFields.splice(i, 1);
        continue;
      }
      const owner = this.ctx.getPlayerById(f.ownerId);
      f.age += dt;
      f.mesh.rotation.y += dt * 1.6;
      f.mesh.scale.setScalar(1 + Math.sin(time * 6 + f.pos.x * 0.7) * 0.05);
      if (f.age < f.pullTime) {
        // drag loose metal toward the eye of the vortex
        for (const obj of this.ctx.magnets.objects) {
          if (obj.broken || obj.spec.fixed || !obj.body.isDynamic()) continue;
          const d = obj.position.distanceTo(f.pos);
          if (d > f.radius * 1.5 || d < 0.4) continue;
          _dir.copy(f.pos).sub(obj.position);
          const len = _dir.length();
          if (len < 0.001) continue;
          _dir.divideScalar(len);
          const fall = THREE.MathUtils.clamp(1 - d / (f.radius * 1.5), 0.15, 1);
          const imp = obj.mass * 30 * dt * fall;
          obj.body.applyImpulse({ x: _dir.x * imp, y: _dir.y * imp + obj.mass * 6 * dt * fall, z: _dir.z * imp }, true);
        }
        // enemies are dragged toward the center
        for (const pl of this.playersCache) {
          if (!pl.alive || !owner || !this.ctx.isEnemy(owner, pl)) continue;
          const c = pl.chestPosition;
          const d = c.distanceTo(f.pos);
          if (d > f.radius * 1.3 || d < 0.8) continue;
          _dir.copy(f.pos).sub(c).normalize();
          const pull = 9 * (1 - d / (f.radius * 1.3));
          pl.velocity.x += _dir.x * pull * dt * 8;
          pl.velocity.z += _dir.z * pull * dt * 8;
          pl.velocity.y += _dir.y * pull * dt * 8 - 2 * dt;
        }
        if (Math.random() < dt * 20) {
          const a = Math.random() * Math.PI * 2;
          const r = f.radius * (0.4 + Math.random() * 0.7);
          this.ctx.effects.burst(
            _p.set(f.pos.x + Math.cos(a) * r, f.pos.y + 0.4 + Math.random() * 1.4, f.pos.z + Math.sin(a) * r),
            f.color,
            { count: 1, speed: 1.2, size: 0.13, life: 0.4, gravity: 0 },
          );
        }
      } else if (!f.blasted) {
        f.blasted = true;
        this.explode(f.pos.clone(), owner, f.radius, f.damage, 'GRAVITY MORTAR', f.color, f.accentColor);
      }
      if (f.age > f.pullTime + 0.7) {
        f.active = false;
        f.mesh.removeFromParent();
      }
    }

    // kickback charges: pulse, age out, proximity fuse
    for (let i = this.charges.length - 1; i >= 0; i--) {
      const c = this.charges[i];
      if (!c.active) continue;
      c.age += dt;
      c.mesh.scale.setScalar(0.13 * (1 + Math.sin(time * 9 + c.pos.x * 3) * 0.3));
      if (c.age > 12) {
        this.removeCharge(c);
        continue;
      }
      const owner = this.ctx.getPlayerById(c.ownerId);
      if (!owner) {
        this.removeCharge(c);
        continue;
      }
      for (const pl of this.playersCache) {
        if (!pl.alive || pl === owner || !this.ctx.isEnemy(owner, pl)) continue;
        if (pl.chestPosition.distanceToSquared(c.pos) < 2.1 * 2.1) {
          this.detonateCharges(owner);
          break;
        }
      }
    }

    // tethers
    for (const [ownerId, t] of [...this.tethers]) {
      if (!t.active) {
        this.tethers.delete(ownerId);
        continue;
      }
      const owner = this.ctx.getPlayerById(ownerId);
      if (!owner || !owner.alive) {
        this.cancelTether(ownerId, !!owner);
        continue;
      }
      t.age += dt;
      if (!t.attached) {
        if (t.age > 0.9) this.cancelTether(ownerId, true);
        continue;
      }
      const targetPoint = this.tetherTargetPoint(t);
      if (!targetPoint) {
        this.cancelTether(ownerId, true);
        continue;
      }
      const from = owner.chestPosition.clone();
      // offset hand a little to the right
      from.x += Math.cos(owner.yaw) * 0.3;
      from.z += -Math.sin(owner.yaw) * 0.3;
      this.ctx.effects.beam(from, targetPoint.clone(), 0x2fe6ff, 0.03, 0.05);
      this.ctx.effects.beam(from, targetPoint.clone(), 0xffa42e, 0.014, 0.05);
      const dist = from.distanceTo(targetPoint);
      if (dist > 32 || t.age > 6.5) {
        this.cancelTether(ownerId, true);
      }
    }

    // anchors
    for (let i = this.anchors.length - 1; i >= 0; i--) {
      const a = this.anchors[i];
      a.age += dt;
      if (a.age > 26) {
        this.removeAnchor(a, false);
        continue;
      }
      const owner = this.ctx.getPlayerById(a.ownerId);
      a.mesh.rotation.y += dt * 1.4;
      const s = 1 + Math.sin(time * 5 + a.id) * 0.06;
      a.mesh.scale.setScalar(s);
      a.ringMat.opacity = 0.55 + Math.sin(time * 7 + a.id) * 0.25;
      if (owner && a.linked) {
        const other = this.anchors.find((b) => b !== a && b.alive && b.ownerId === a.ownerId && b.linked);
        if (other) {
          const aTop = a.pos.clone().add(new THREE.Vector3(0, 1.05, 0));
          const bTop = other.pos.clone().add(new THREE.Vector3(0, 1.05, 0));
          this.ctx.effects.beam(aTop, bTop, a.ringMat.color.getHex(), 0.055, 0.06);
          this.ctx.effects.beam(aTop, bTop, 0xffffff, 0.018, 0.06);
          // field slows and damages enemies crossing between the anchors
          for (const pl of this.playersCache) {
            if (!pl.alive) continue;
            if (!owner || !this.ctx.isEnemy(owner, pl)) continue;
            closestOnSegment(aTop, bTop, pl.chestPosition, _segPoint);
            if (_segPoint.distanceTo(pl.chestPosition) < 1.0) {
              pl.velocity.x *= 0.9;
              pl.velocity.z *= 0.9;
              if (owner) this.ctx.damagePlayer(pl, owner, 8 * dt, 'ANCHOR FIELD', pl.chestPosition);
            }
          }
        }
      }
    }
  }

  private playersCache: Player[] = [];
  setPlayers(players: Player[]): void {
    this.playersCache = players;
  }

  clearAll(): void {
    for (const p of this.pool) this.deactivate(p);
    for (const t of this.tethers.values()) t.active = false;
    this.tethers.clear();
    this.tetherPullCooldown.clear();
    for (const a of [...this.anchors]) this.removeAnchor(a, false);
    this.anchors = [];
    for (const f of this.vortexFields) f.mesh.removeFromParent();
    this.vortexFields = [];
    for (const c of [...this.charges]) this.removeCharge(c);
    this.charges = [];
  }

  dispose(): void {
    this.clearAll();
    for (const p of this.pool) this.ctx.scene.remove(p.mesh);
    this.sphereGeo.dispose();
    this.torusGeo.dispose();
    this.anchorGeo.dispose();
    this.anchorOrbGeo.dispose();
    this.mats.forEach((m) => m.dispose());
    this.mats.clear();
  }
}

// ---------------------------------------------------------------------------
// ZERO CURRENT — parametric story boss
//
// A boss is a kinematic MagneticObject 'core' (damageable via the normal weapon
// -> damageObject pipeline) plus decorative meshes parented to its mesh group.
// AI is a small state machine: stalk -> windup -> attack -> recover, with an
// enrage phase that unlocks extra attacks and raises speed.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { MagneticObject } from '../magnet/MagneticObject';
import type { ModeHost } from '../modes/ModeLogic';
import type { Player } from '../player/Player';
import type { BossAttack, BossDef } from '../../shared/story';
import { bossName } from '../../shared/story';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();

interface Bolt {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  hit: Set<number>;
}

export class StoryBoss {
  readonly def: BossDef;
  readonly obj: MagneticObject;
  private host: ModeHost;
  private pos = new THREE.Vector3();
  private decor: THREE.Object3D[] = [];
  private telegraph: THREE.Mesh;
  private bolts: Bolt[] = [];
  private state: 'stalk' | 'windup' | 'attack' | 'recover' = 'stalk';
  private stateT = 0;
  private attackIdx = 0;
  private attack: BossAttack | null = null;
  private cds: number[] = [];
  private targetPos = new THREE.Vector3();
  private chargeDir = new THREE.Vector3();
  private contactCd = 0;
  private dead = false;
  private deadT = 0;
  private spawnT = 0;
  private hoverY = 0;

  /** Localized boss display name for announces / damage labels. */
  private nm(): string {
    return bossName(this.def, this.host.lang);
  }

  constructor(host: ModeHost, def: BossDef, spawn: [number, number, number]) {
    this.host = host;
    this.def = def;
    this.cds = def.attacks.map(() => 1.5 + Math.random() * 2);

    const s = def.scale;
    this.obj = host.magnets.addObject({
      type: 'core',
      weight: 'heavy',
      position: spawn,
      half: [1.7 * s, 1.7 * s, 1.7 * s],
      mass: 4000,
      response: 0.12,
      label: bossName(def, host.lang),
      color: def.color,
      breakable: true,
      hp: def.hp,
    });
    this.obj.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
    this.obj.body.setNextKinematicTranslation({ x: spawn[0], y: spawn[1], z: spawn[2] });
    this.pos.set(spawn[0], spawn[1], spawn[2]);
    this.hoverY = spawn[1];

    // ---- decorative superstructure (child of the synced mesh group)
    const accentMat = new THREE.MeshStandardMaterial({
      color: def.color,
      metalness: 0.9,
      roughness: 0.25,
      emissive: def.accent,
      emissiveIntensity: 0.9,
    });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x14181f, metalness: 0.85, roughness: 0.4 });
    const glowMat = new THREE.MeshBasicMaterial({ color: def.accent });

    const add = (mesh: THREE.Object3D): void => {
      this.obj.mesh.add(mesh);
      this.decor.push(mesh);
    };

    // crown ring
    const ring = new THREE.Mesh(new THREE.TorusGeometry(2.1 * s, 0.16 * s, 8, 40), accentMat);
    ring.rotation.x = Math.PI / 2;
    add(ring);
    // inner reactor
    const coreGlow = new THREE.Mesh(new THREE.IcosahedronGeometry(0.9 * s, 1), glowMat);
    add(coreGlow);
    // crown spikes
    const spikeGeo = new THREE.ConeGeometry(0.22 * s, 1.1 * s, 6);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const spike = new THREE.Mesh(spikeGeo, darkMat);
      spike.position.set(Math.cos(a) * 1.9 * s, 0.9 * s, Math.sin(a) * 1.9 * s);
      spike.rotation.z = -Math.cos(a) * 0.5;
      spike.rotation.x = Math.sin(a) * 0.5;
      add(spike);
    }
    // side pods
    for (const side of [-1, 1]) {
      const pod = new THREE.Mesh(new THREE.BoxGeometry(0.7 * s, 1.4 * s, 0.7 * s), darkMat);
      pod.position.set(side * 2.0 * s, -0.3 * s, 0);
      add(pod);
      const podGlow = new THREE.Mesh(new THREE.BoxGeometry(0.74 * s, 0.2 * s, 0.74 * s), glowMat);
      podGlow.position.copy(pod.position);
      podGlow.position.y -= 0.4 * s;
      add(podGlow);
    }
    // face — visor slit + brow plates on the ring's front rim, jaw spikes below
    for (const side of [-1, 1]) {
      const brow = new THREE.Mesh(new THREE.BoxGeometry(0.62 * s, 0.1 * s, 0.34 * s), darkMat);
      brow.position.set(side * 0.85 * s, -0.12 * s, -1.82 * s);
      brow.rotation.x = 0.35;
      add(brow);
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.4 * s, 0.07 * s, 0.1 * s), glowMat);
      eye.position.set(side * 0.85 * s, -0.22 * s, -1.9 * s);
      eye.rotation.x = 0.35;
      add(eye);
    }
    const jawGeo = new THREE.ConeGeometry(0.12 * s, 0.7 * s, 5);
    for (let i = -1; i <= 1; i++) {
      const tooth = new THREE.Mesh(jawGeo, darkMat);
      tooth.position.set(i * 0.55 * s, -0.55 * s, -1.95 * s);
      tooth.rotation.x = Math.PI;
      add(tooth);
    }

    // telegraph ring (hidden until a slam windup)
    this.telegraph = new THREE.Mesh(
      new THREE.RingGeometry(0.9, 1.0, 48),
      new THREE.MeshBasicMaterial({
        color: 0xff4d5e,
        transparent: true,
        opacity: 0.0,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.telegraph.rotation.x = -Math.PI / 2;
    this.telegraph.visible = false;
    host.scene.add(this.telegraph);

    host.announce(this.host.lang === 'ja'
      ? `${bossName(def, host.lang)}——${def.hp >= 2500 ? 'ラスボス' : 'ボス'}`
      : `${def.name} — ${def.hp >= 2500 ? 'FINAL BOSS' : 'BOSS'}`, '#ff5d8f');
    host.effects.ring(this.pos.clone(), def.accent, 10 * s, 1.1);
    host.effects.flash(this.pos.clone(), def.accent, 120, 0.7);
  }

  get defeated(): boolean {
    return this.dead || this.obj.broken;
  }

  get hpFrac(): number {
    return Math.max(0, this.obj.hp) / Math.max(1, this.obj.maxHp);
  }

  /** Nearest living player on team 0 (the Operator's side). */
  private nearestEnemy(): { p: Player; d: number } | null {
    let best: Player | null = null;
    let bd = Infinity;
    for (const pl of this.host.players) {
      if (!pl.alive || pl.team !== 0) continue;
      const d = pl.position.distanceTo(this.pos);
      if (d < bd) {
        bd = d;
        best = pl;
      }
    }
    return best ? { p: best, d: bd } : null;
  }

  private enrage(): boolean {
    return this.hpFrac <= this.def.enrageAt;
  }

  update(dt: number, time: number): void {
    if (this.dead) {
      this.deadT += dt;
      // sink & spin the wreck
      this.pos.y -= dt * 1.4;
      this.obj.mesh.rotation.y += dt * 1.5;
      this.obj.mesh.rotation.z += dt * 0.7;
      this.obj.body.setNextKinematicTranslation({ x: this.pos.x, y: this.pos.y, z: this.pos.z });
      return;
    }
    if (this.obj.broken) {
      this.die(time);
      return;
    }

    const near = this.nearestEnemy();
    const speedMul = this.enrage() ? 1.45 : 1;
    this.spawnT += dt;
    this.contactCd = Math.max(0, this.contactCd - dt);

    switch (this.state) {
      case 'stalk': {
        if (near) {
          _v.copy(near.p.position).sub(this.pos);
          _v.y = 0;
          const d = _v.length();
          if (d > 0.5) {
            _v.normalize();
            // slight orbit so the boss does not sit exactly on the player
            const orbit = Math.sin(time * 0.7 + this.spawnT) * 0.35;
            _v2.set(-_v.z * orbit, 0, _v.x * orbit).add(_v).normalize();
            this.pos.addScaledVector(_v2, this.def.speed * speedMul * dt);
          }
        }
        this.cdTick(dt, near);
        if (this.state === 'stalk') {
          // hover bob
          this.pos.y = this.hoverY + Math.sin(time * 1.4) * 0.35;
        }
        break;
      }
      case 'windup': {
        this.stateT -= dt;
        const a = this.attack;
        if (a?.kind === 'slam') {
          // track the target a little, then lock
          if (near && this.stateT > a.windup * 0.45) {
            this.targetPos.lerp(near.p.position, 1 - Math.pow(0.001, dt));
          }
          this.telegraph.position.set(this.targetPos.x, 0.25, this.targetPos.z);
          const s = (a.windup - this.stateT) / a.windup;
          this.telegraph.scale.setScalar(0.4 + s * 4.4 * this.def.scale);
          (this.telegraph.material as THREE.MeshBasicMaterial).opacity = 0.25 + s * 0.5;
          this.telegraph.visible = true;
        } else {
          this.telegraph.visible = false;
        }
        // face target during windup
        if (near) this.faceTarget(near.p.position, dt * 4);
        if (this.stateT <= 0 && a) {
          this.state = 'attack';
          this.stateT = a.kind === 'charge' ? 0.75 : 0.25;
          if (a.kind === 'charge') {
            _v.copy(this.targetPos).sub(this.pos);
            _v.y = 0;
            this.chargeDir.copy(_v.normalize());
            this.host.effects.burst(this.pos.clone(), this.def.accent, { count: 24, speed: 9, size: 0.15, life: 0.5, gravity: 0 });
          }
          if (a.kind === 'volley') this.fireVolley();
          if (a.kind === 'slam') this.resolveSlam(a);
          this.telegraph.visible = false;
        }
        break;
      }
      case 'attack': {
        this.stateT -= dt;
        const a = this.attack;
        if (a?.kind === 'charge') {
          this.pos.addScaledVector(this.chargeDir, this.def.speed * 3.4 * dt);
          this.host.effects.burst(this.pos.clone(), this.def.accent, { count: 3, speed: 2, size: 0.12, life: 0.3, gravity: 0 });
          // contact damage during the charge
          if (this.contactCd <= 0 && near && near.d < 3.4 * this.def.scale) {
            this.host.damagePlayer?.(near.p, a.dmg, this.nm(), this.pos.clone());
            this.contactCd = 0.8;
          }
        }
        if (this.stateT <= 0) {
          this.state = 'recover';
          this.stateT = 0.9;
          this.attack = null;
        }
        break;
      }
      case 'recover': {
        this.stateT -= dt;
        this.pos.y = this.hoverY + Math.sin(time * 1.4) * 0.35;
        if (this.stateT <= 0) {
          this.state = 'stalk';
          // consume the attack cooldown
          const used = this.attackIdx;
          this.cds[used] = this.def.attacks[used].cd * (this.enrage() ? 0.7 : 1) * (0.85 + Math.random() * 0.3);
        }
        break;
      }
    }

    // contact damage while stalking (light bump)
    if (this.state === 'stalk' && this.contactCd <= 0 && near && near.d < 2.9 * this.def.scale) {
      this.host.damagePlayer?.(near.p, 12 + this.def.hp * 0.004, `${this.nm()} RAM`, this.pos.clone());
      this.contactCd = 1.1;
    }

    // keep inside arena bounds
    const b = this.host.mapResult.bounds;
    const m = 4 * this.def.scale;
    this.pos.x = THREE.MathUtils.clamp(this.pos.x, b.minX + m, b.maxX - m);
    this.pos.z = THREE.MathUtils.clamp(this.pos.z, b.minZ + m, b.maxZ - m);
    this.pos.y = THREE.MathUtils.clamp(this.pos.y, 1.5, 14);

    this.obj.body.setNextKinematicTranslation({ x: this.pos.x, y: this.pos.y, z: this.pos.z });
    this.updateBolts(dt);
    // slow menace spin
    this.obj.mesh.rotation.y += dt * (this.state === 'attack' ? 3.2 : 0.7) * (this.enrage() ? 1.4 : 1);
  }

  private cdTick(dt: number, near: { p: Player; d: number } | null): void {
    if (this.state !== 'stalk' || !near) return;
    for (let i = 0; i < this.def.attacks.length; i++) {
      this.cds[i] = Math.max(0, this.cds[i] - dt);
    }
    // pick the first ready attack within its preferred range
    for (let i = 0; i < this.def.attacks.length; i++) {
      const a = this.def.attacks[i];
      if (this.cds[i] > 0) continue;
      const want = a.kind === 'slam' ? near.d < 16 : a.kind === 'charge' ? near.d > 6 && near.d < 30 : near.d < 26;
      if (!want) continue;
      this.attackIdx = i;
      this.attack = a;
      this.state = 'windup';
      this.stateT = a.windup;
      if (a.kind === 'slam') {
        this.targetPos.copy(near.p.position);
        this.host.audio.countdown(false);
      }
      return;
    }
  }

  private faceTarget(target: THREE.Vector3, k: number): void {
    _v.copy(target).sub(this.pos);
    const yaw = Math.atan2(-_v.x, -_v.z);
    let d = yaw - this.obj.mesh.rotation.y;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    this.obj.mesh.rotation.y += d * Math.min(1, k);
  }

  private resolveSlam(a: BossAttack): void {
    const r = 4.6 * this.def.scale;
    this.host.effects.ring(this.targetPos.clone().setY(0.3), 0xff4d5e, r * 2, 0.55);
    this.host.effects.burst(this.targetPos.clone().setY(0.6), 0xff4d5e, { count: 30, speed: 10, size: 0.16, life: 0.5, gravity: -8 });
    this.host.audio.metalImpact(1.4);
    for (const pl of this.host.players) {
      if (!pl.alive || pl.team !== 0) continue;
      const d = Math.hypot(pl.position.x - this.targetPos.x, pl.position.z - this.targetPos.z);
      if (d < r && Math.abs(pl.position.y - this.targetPos.y) < 4) {
        this.host.damagePlayer?.(pl, a.dmg, `${this.nm()} ${this.host.lang === 'ja' ? 'スラム' : 'SLAM'}`, this.targetPos.clone());
      }
    }
  }

  private fireVolley(): void {
    const n = this.enrage() ? 12 : 8;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.3;
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.28 * this.def.scale, 8, 8),
        new THREE.MeshBasicMaterial({ color: this.def.accent, toneMapped: false }),
      );
      mesh.position.copy(this.pos);
      this.host.scene.add(mesh);
      this.bolts.push({
        mesh,
        vel: new THREE.Vector3(Math.cos(a), 0.05, Math.sin(a)).multiplyScalar(this.def.speed * 1.5),
        life: 1.6,
        hit: new Set(),
      });
    }
    this.host.audio.metalImpact(0.8);
  }

  private die(_time: number): void {
    if (this.dead) return;
    this.dead = true;
    this.deadT = 0;
    this.telegraph.visible = false;
    this.host.effects.flash(this.pos.clone(), this.def.accent, 200, 0.9);
    this.host.effects.burst(this.pos.clone(), this.def.accent, { count: 60, speed: 14, size: 0.2, life: 0.9, gravity: -4 });
    this.host.effects.ring(this.pos.clone(), this.def.accent, 12 * this.def.scale, 0.8);
    this.host.announce(this.host.lang === 'ja' ? `${this.nm()}撃破` : `${this.def.name} DESTROYED`, '#7df9ff');
  }

  dispose(): void {
    this.telegraph.removeFromParent();
    this.telegraph.geometry.dispose();
    (this.telegraph.material as THREE.Material).dispose();
    for (const b of this.bolts) {
      b.mesh.removeFromParent();
      b.mesh.geometry.dispose();
      (b.mesh.material as THREE.Material).dispose();
    }
    this.bolts = [];
    for (const d of this.decor) {
      d.removeFromParent();
      const m = d as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = (m as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose();
    }
    this.decor = [];
    this.host.magnets.removeObject(this.obj);
  }

  /** Per-frame bolt projectiles + telegraph cleanup. Call from update tail. */
  updateBolts(dt: number): void {
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.life -= dt;
      b.mesh.position.addScaledVector(b.vel, dt);
      let kill = b.life <= 0;
      if (!kill) {
        for (const pl of this.host.players) {
          if (!pl.alive || pl.team !== 0 || b.hit.has(pl.id)) continue;
          const d = pl.position.distanceTo(b.mesh.position);
          if (d < 1.5 * this.def.scale) {
            b.hit.add(pl.id);
            this.host.damagePlayer?.(pl, 14, `${this.nm()} ${this.host.lang === 'ja' ? '斉射' : 'VOLLEY'}`, b.mesh.position.clone());
          }
        }
        const bd = this.host.mapResult.bounds;
        const bp = b.mesh.position;
        if (bp.x < bd.minX || bp.x > bd.maxX || bp.z < bd.minZ || bp.z > bd.maxZ || bp.y < 0) kill = true;
      }
      if (kill) {
        this.host.effects.burst(b.mesh.position.clone(), this.def.accent, { count: 6, speed: 4, size: 0.08, life: 0.3, gravity: 0 });
        b.mesh.removeFromParent();
        b.mesh.geometry.dispose();
        (b.mesh.material as THREE.Material).dispose();
        this.bolts.splice(i, 1);
      }
    }
    if (this.telegraph.visible) {
      // handled in windup
    }
  }
}

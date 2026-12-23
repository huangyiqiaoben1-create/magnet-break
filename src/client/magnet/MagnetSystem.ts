import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { ConnectPoint, MagObjectSpec, MagnetMode } from '../../shared/types';
import { ABILITY, MAGNET } from '../../shared/constants';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { Effects } from '../rendering/Effects';
import type { AudioManager } from '../audio/AudioManager';
import { MagneticObject } from './MagneticObject';
import type { Player } from '../player/Player';

export interface MagnetTarget {
  object: MagneticObject;
  point: THREE.Vector3;
  distance: number;
}

export interface MagnetActResult {
  acting: boolean;
  energySpent: number;
  mode: MagnetMode | null;
  anchored: boolean;
  combined: boolean;
  moved: number;
}

const MODE_COLOR: Record<MagnetMode, number> = {
  attract: 0x2fe6ff,
  repel: 0xffa42e,
  rotate: 0xb46bff,
};

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _v5 = new THREE.Vector3();
/** Shared result object for act(): no caller retains it, and allocating one per player per fixed step caused GC churn. */
const ACT_RESULT: MagnetActResult = { acting: false, energySpent: 0, mode: null, anchored: false, combined: false, moved: 0 };

export class MagnetSystem {
  objects: MagneticObject[] = [];
  byCollider = new Map<number, MagneticObject>();
  core: MagneticObject | null = null;
  focus: MagneticObject | null = null;
  private scene: THREE.Scene;
  private physics: PhysicsWorld;
  private effects: Effects;
  private audio: AudioManager;
  private nextId = 1;
  private magnetSoundOn = false;

  constructor(scene: THREE.Scene, physics: PhysicsWorld, effects: Effects, audio: AudioManager) {
    this.scene = scene;
    this.physics = physics;
    this.effects = effects;
    this.audio = audio;
  }

  createFromSpecs(specs: MagObjectSpec[]): void {
    for (const spec of specs) this.addObject(spec);
  }

  addObject(spec: MagObjectSpec): MagneticObject {
    const obj = new MagneticObject(this.nextId++, spec, this.scene, this.physics);
    this.objects.push(obj);
    this.byCollider.set(obj.collider.handle, obj);
    return obj;
  }

  addCore(position: [number, number, number], radius = 1.0): MagneticObject {
    const obj = this.addObject({
      type: 'core',
      weight: 'medium',
      position,
      half: [radius, radius, radius],
      mass: 52,
      response: 1.2,
      label: 'FLUX CORE',
      color: 0xffc94d,
    });
    this.core = obj;
    return obj;
  }

  removeObject(obj: MagneticObject): void {
    const idx = this.objects.indexOf(obj);
    if (idx >= 0) this.objects.splice(idx, 1);
    this.byCollider.delete(obj.collider.handle);
    if (this.core === obj) this.core = null;
    if (this.focus === obj) this.focus = null;
    obj.dispose(this.scene, this.physics);
  }

  clear(): void {
    for (const o of this.objects) o.dispose(this.scene, this.physics);
    this.objects = [];
    this.byCollider.clear();
    this.core = null;
    this.focus = null;
  }

  resetAll(): void {
    for (const o of this.objects) o.reset();
  }

  /** Ray + cone based target search. Never returns objects hidden behind walls. */
  findTarget(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number,
    excludeCollider?: RAPIER.Collider | null,
  ): MagnetTarget | null {
    const hit = this.physics.raycast(origin, dir, maxDist, excludeCollider);
    if (hit) {
      const obj = this.byCollider.get(hit.colliderHandle);
      if (obj && !obj.broken && Math.abs(obj.collider.handle - hit.colliderHandle) < 1e6) {
        return { object: obj, point: hit.point.clone(), distance: hit.distance };
      }
    }
    // cone fallback
    let best: MagneticObject | null = null;
    let bestScore = -Infinity;
    for (const obj of this.objects) {
      if (obj.broken) continue;
      _v1.copy(obj.position).sub(origin);
      const dist = _v1.length();
      if (dist > maxDist || dist < 0.01) continue;
      _v1.divideScalar(dist);
      const dot = _v1.dot(dir);
      if (dot < MAGNET.coneCos) continue;
      // line of sight check
      _v2.copy(obj.position).sub(origin).normalize();
      const block = this.physics.raycast(origin, _v2, Math.max(0.1, dist - 0.6), excludeCollider);
      if (block) {
        const blocker = this.byCollider.get(block.colliderHandle);
        if (blocker !== obj) continue;
      }
      const score = dot * 2 - dist / maxDist;
      if (score > bestScore) {
        bestScore = score;
        best = obj;
      }
    }
    if (best) return { object: best, point: best.position.clone(), distance: origin.distanceTo(best.position) };
    return null;
  }

  /** Find an anchor point near a position that is not occupied. */
  findNearbyAnchor(object: MagneticObject, points: ConnectPoint[], maxDist = 2.6): ConnectPoint | null {
    let best: ConnectPoint | null = null;
    let bestDist = maxDist;
    for (const p of points) {
      if (p.occupiedBy != null) continue;
      const d = Math.hypot(
        p.pos[0] - object.position.x,
        p.pos[1] - object.position.y,
        p.pos[2] - object.position.z,
      );
      if (d < bestDist) {
        bestDist = d;
        best = p;
      }
    }
    return best;
  }

  anchor(player: Player, target: MagneticObject, time: number): boolean {
    if (target.spec.fixed || target.broken) return false;
    if (target.isAnchored) {
      if (target.anchoredByCombine && target.combinedPoint) target.combinedPoint.occupiedBy = null;
      target.anchoredByCombine = false;
      target.combinedPoint = null;
      target.setAnchored(false);
      target.anchoredUntil = 0;
      this.effects.ring(target.position.clone(), 0x9fe9ff, 2.2, 0.35);
      this.audio.magnetStop();
      return true;
    }
    const cost = MAGNET.anchorCost * player.energyCostMultiplier;
    if (!player.spendEnergy(cost)) return false;
    target.setAnchored(true);
    target.anchoredUntil = time + MAGNET.anchorDuration;
    target.lastMovedBy = player.id;
    this.effects.ring(target.position.clone(), 0x2fe6ff, 3.0, 0.5);
    this.effects.burst(target.position.clone(), 0x2fe6ff, { count: 16, speed: 5, size: 0.14, life: 0.5 });
    this.audio.magnetSet(1);
    this.audio.metalImpact(0.8);
    player.stats.magnetOps += 2;
    player.addAbility(4);
    return true;
  }

  combine(player: Player, target: MagneticObject, point: ConnectPoint, time: number): boolean {
    const cost = MAGNET.combineCost * player.energyCostMultiplier;
    if (!player.spendEnergy(cost)) return false;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, point.yaw ?? 0, 0));
    target.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true); // dynamic first so transforms apply
    target.body.setTranslation({ x: point.pos[0], y: point.pos[1], z: point.pos[2] }, true);
    target.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    target.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    target.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    target.isAnchored = true;
    target.anchoredUntil = time + 30;
    target.anchoredByCombine = true;
    point.occupiedBy = target.id;
    this.effects.ring(new THREE.Vector3(point.pos[0], point.pos[1], point.pos[2]), 0x4dffa8, 3.2, 0.55);
    this.effects.burst(new THREE.Vector3(point.pos[0], point.pos[1], point.pos[2]), 0x4dffa8, {
      count: 24,
      speed: 6,
      size: 0.15,
      life: 0.6,
    });
    this.audio.anchor();
    player.stats.magnetOps += 4;
    player.addAbility(6);
    return true;
  }

  /**
   * Apply continuous magnetic forces for this frame.
   * Returns what happened so Match/HUD can react.
   */
  act(
    player: Player,
    target: MagneticObject | null,
    mode: MagnetMode,
    active: boolean,
    rotateDir: number,
    dt: number,
    time: number,
    handPos: THREE.Vector3,
    allyBoost = 0,
  ): MagnetActResult {
    const res = ACT_RESULT;
    res.acting = false;
    res.energySpent = 0;
    res.mode = null;
    res.anchored = false;
    res.combined = false;
    res.moved = 0;
    if (!active || !target || target.broken || !player.alive) {
      if (this.magnetSoundOn) {
        this.audio.magnetStop();
        this.magnetSoundOn = false;
      }
      return res;
    }
    if (target.spec.fixed || target.isAnchored) {
      if (this.magnetSoundOn) {
        this.audio.magnetStop();
        this.magnetSoundOn = false;
      }
      // still show a faint interaction beam so the player understands why it won't move
      this.effects.beam(handPos, target.position, 0x6f8ea8, 0.012, 0.04);
      return res;
    }
    const w = target.weight;
    const cost = MAGNET.drain[w] * player.energyCostMultiplier * dt;
    if (player.energy <= 0.01 || player.energy < cost) {
      player.energy = Math.max(0, player.energy - cost * 0.0);
      if (this.magnetSoundOn) {
        this.audio.magnetStop();
        this.magnetSoundOn = false;
      }
      return res;
    }
    player.energy = Math.max(0, player.energy - cost);
    player.timeSinceEnergyUse = 0;
    res.energySpent = cost;
    res.acting = true;
    res.mode = mode;

    const body = target.body;
    const tr = body.translation();
    const pos = _v1.set(tr.x, tr.y, tr.z);
    const lv = body.linvel();
    const vel = _v2.set(lv.x, lv.y, lv.z);
    const forceScale = MAGNET.force[w] * player.magnetForceMultiplier * target.response * (1 + 0.45 * allyBoost);
    const maxV = MAGNET.maxSpeed[w];
    const color = MODE_COLOR[mode];

    if (mode === 'attract') {
      const fwd = player.horizontalForward;
      const hold = _v3
        .set(player.position.x, player.position.y + MAGNET.holdHeight + 0.55, player.position.z)
        .addScaledVector(fwd, MAGNET.holdDistance);
      hold.y += 0.0;
      const delta = _v4.copy(hold).sub(pos);
      const dist = delta.length();
      if (dist > 0.15) {
        delta.divideScalar(dist);
        const speedAlong = vel.dot(delta);
        if (speedAlong < maxV) {
          const falloff = THREE.MathUtils.clamp(dist / 2.2, 0.18, 1);
          const imp = forceScale * falloff * dt;
          body.applyImpulse({ x: delta.x * imp, y: delta.y * imp, z: delta.z * imp }, true);
        }
        if (dist < 3.2) {
          const damp = Math.min(0.85, 2.2 * dt) * target.mass;
          body.applyImpulse({ x: -vel.x * damp, y: -vel.y * damp, z: -vel.z * damp }, true);
        }
      }
      // gentle self-propulsion when pulling something heavy: the player leans into it
      if (w === 'heavy' && player.grounded) {
        player.velocity.x += fwd.x * 0.6 * dt;
        player.velocity.z += fwd.z * 0.6 * dt;
      }
    } else if (mode === 'repel') {
      const from = _v4.set(player.position.x, player.position.y + 1.0, player.position.z);
      const dir = _v5.copy(pos).sub(from);
      const dist = Math.max(0.4, dir.length());
      dir.divideScalar(dist);
      dir.y += 0.22;
      dir.normalize();
      const speedAlong = vel.dot(dir);
      if (speedAlong < maxV * 1.45) {
        const falloff = THREE.MathUtils.clamp(1.3 - dist / 10, 0.35, 1);
        const imp = forceScale * 2.4 * falloff * dt;
        body.applyImpulse({ x: dir.x * imp, y: dir.y * imp, z: dir.z * imp }, true);
      }
      // recoil on the player
      player.velocity.x -= dir.x * (w === 'heavy' ? 1.6 : 0.9) * dt;
      player.velocity.z -= dir.z * (w === 'heavy' ? 1.6 : 0.9) * dt;
    } else {
      // rotate: lift slightly and spin around the world Y axis (or camera up)
      const dir = rotateDir === 0 ? 1 : Math.sign(rotateDir);
      body.applyImpulse({ x: 0, y: target.mass * 26 * 0.82 * dt, z: 0 }, true);
      const torque = MAGNET.torque[w] * target.response * player.magnetForceMultiplier * dir * dt;
      body.applyTorqueImpulse({ x: 0, y: torque, z: 0 }, true);
      // damp angular velocity so it stays controllable
      const av = body.angvel();
      body.setAngvel({ x: av.x * 0.96, y: av.y * 0.985, z: av.z * 0.96 }, true);
    }

    // track motion for scoring / feedback
    const moved = target.position.distanceTo(target.lastPos);
    if (moved > 0.0005) {
      target.distanceAccum += moved;
      res.moved = moved;
      player.stats.magnetOps += moved;
      target.lastMovedBy = player.id;
    }
    target.lastPos.copy(target.position);

    player.addAbility(ABILITY.magnetGain * (w === 'light' ? 1.1 : w === 'medium' ? 1.5 : 2.0) * dt);

    // visuals & audio
    this.effects.beam(handPos, pos, color, 0.028 + (w === 'heavy' ? 0.02 : 0), 0.05);
    const particleCount = w === 'heavy' ? 3 : 2;
    for (let i = 0; i < particleCount; i++) {
      if (Math.random() < 0.75) {
        const t = Math.random();
        const p = handPos.clone().lerp(pos, t);
        p.x += (Math.random() - 0.5) * 0.5;
        p.y += (Math.random() - 0.5) * 0.5;
        p.z += (Math.random() - 0.5) * 0.5;
        this.effects.burst(p, color, { count: 1, speed: 1.2, size: 0.11, life: 0.35, gravity: 0.5, drag: 0.4 });
      }
    }
    if (!this.magnetSoundOn) {
      this.audio.magnetStart();
      this.magnetSoundOn = true;
    }
    this.audio.magnetSet(w === 'light' ? 0.5 : w === 'medium' ? 0.75 : 1);
    void time;
    return res;
  }

  silent(): void {
    if (this.magnetSoundOn) {
      this.audio.magnetStop();
      this.magnetSoundOn = false;
    }
    if (this.focus) this.focus.setHighlight(0);
    this.focus = null;
  }

  update(dt: number, time: number, focused: MagneticObject | null): void {
    this.focus = focused;
    for (const obj of this.objects) {
      if (obj.isAnchored && !obj.spec.fixed && obj.anchoredUntil > 0 && time > obj.anchoredUntil) {
        if (obj.anchoredByCombine && obj.combinedPoint) {
          obj.combinedPoint.occupiedBy = null;
          obj.anchoredByCombine = false;
          obj.combinedPoint = null;
        }
        obj.setAnchored(false);
        obj.anchoredUntil = 0;
        this.effects.ring(obj.position.clone(), 0x9fe9ff, 1.8, 0.35);
      }
      if (obj.broken && time > obj.brokenUntil) {
        obj.restore();
        this.effects.ring(obj.position.clone(), 0x9bf6ff, 2.2, 0.4);
      }
      obj.setHighlight(focused === obj ? 1 : 0);
      obj.updateVisual(dt);
    }
  }
}

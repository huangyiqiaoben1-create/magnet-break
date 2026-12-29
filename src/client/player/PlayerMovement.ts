import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { Player } from './Player';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { RailSpec, RailPathRuntime } from '../../shared/types';
import { railPathNearestS, railPathPointAt } from '../../shared/railPath';
import { MAGNET, PLAYER } from '../../shared/constants';
import type { Effects } from '../rendering/Effects';
import type { AudioManager } from '../audio/AudioManager';

export interface MoveIntent {
  x: number;
  y: number;
  jumpPressed: boolean;
  jumpHeld: boolean;
  dashPressed: boolean;
  dashHeld: boolean;
  slideHeld: boolean;
  magnetHeld: boolean;
  swingPressed: boolean;
  aim: boolean;
}

export interface MovementDeps {
  physics: PhysicsWorld;
  rails: RailSpec[];
  /** Continuous spline rail courses (custom stage rail path builder). */
  railPaths?: RailPathRuntime[];
  magDashTarget: THREE.Vector3 | null;
  /** MAG-SWING anchor points (story course anchors). Empty = feature off. */
  swingAnchors?: THREE.Vector3[];
  effects: Effects;
  audio: AudioManager;
  onRepulseJump: (p: Player) => void;
  onLand: (p: Player, impact: number) => void;
}

const SWING_MAX_DIST = 34;
const SWING_MAX_LEN = 16;
const SWING_MIN_LEN = 4;
const SWING_MAX_SPEED = 30;
const SWING_PUMP = 26;

const _wish = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _closest = new THREE.Vector3();
const _seg = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const _tmp2 = new THREE.Vector3();
const _n = new THREE.Vector3();
const _origin = new THREE.Vector3();
const _anchor = new THREE.Vector3();
const _probe = new THREE.Vector3();
const _upDir = new THREE.Vector3(0, 1, 0);

/** Only fixed-body colliders count as "level geometry" for rail safety. */
const isLevelCollider = (col: RAPIER.Collider): boolean => {
  const b = col.parent();
  return !!b && b.bodyType() === RAPIER.RigidBodyType.Fixed;
};

/**
 * Rail-path safety: authored splines can clip floors and walls, and the ride
 * is kinematic — the capsule gets forced inside geometry and then falls
 * through the world when the rail ends. Probe a sphere at chest height; when
 * it overlaps level geometry, cast a solid ray upward to find the enclosing
 * volume's ceiling and stand the rider on top of it instead.
 */
const railSafeY = (physics: PhysicsWorld, x: number, z: number, feetY: number): number => {
  _probe.set(x, feetY + 0.9, z);
  let inside = false;
  physics.sphereOverlap(_probe, 0.55, (col) => {
    if (isLevelCollider(col)) inside = true;
  });
  if (!inside) return feetY;
  const up = physics.raycast(_probe, _upDir, 8, null, true, isLevelCollider);
  return up ? up.point.y + 0.15 : feetY + 0.8;
};

/** Best MAG-SWING anchor near the player: closest anchor above the head within range. */
const pickSwingAnchor = (p: Player, deps: MovementDeps): THREE.Vector3 | null => {
  const anchors = deps.swingAnchors;
  if (!anchors || !anchors.length) return null;
  let best: THREE.Vector3 | null = null;
  let bestScore = Infinity;
  for (const a of anchors) {
    _tmp.copy(a).sub(p.position);
    const d = _tmp.length();
    if (d > SWING_MAX_DIST || d < 1.5) continue;
    if (a.y < p.position.y + 0.6) continue;
    // don't tether through geometry
    _origin.copy(p.position).add(new THREE.Vector3(0, 1.0, 0));
    _tmp2.copy(a).sub(_origin);
    const dl = _tmp2.length();
    if (dl > 0.5) {
      const hit = deps.physics.raycast(_origin, _tmp2.normalize(), dl - 0.6, p.collider);
      if (hit) continue;
    }
    const score = d - (a.y - p.position.y) * 0.35;
    if (score < bestScore) {
      bestScore = score;
      best = a;
    }
  }
  return best;
};

const attachSwing = (p: Player, a: THREE.Vector3, deps: MovementDeps): void => {
  _anchor.copy(a);
  p.swingAnchor = _anchor.clone();
  const d = p.position.distanceTo(a);
  p.swingLen = THREE.MathUtils.clamp(d * 0.88, SWING_MIN_LEN, SWING_MAX_LEN);
  p.swingCooldown = 0.3;
  p.airJumpUsed = false;
  deps.audio.magnetStart();
  deps.effects.ring(p.chestPosition.clone(), 0x2fe6ff, 2.2, 0.3);
};

const releaseSwing = (p: Player, deps: MovementDeps, chain: boolean): void => {
  if (!p.swingAnchor) return;
  const speed = p.velocity.length();
  deps.effects.burst(p.position.clone().add(new THREE.Vector3(0, 1, 0)), 0x9fe9ff, {
    count: 12,
    speed: 4,
    size: 0.13,
    life: 0.35,
  });
  deps.audio.dash();
  p.swingAnchor = null;
  p.swingCooldown = 0.25;
  if (chain && speed > 7 && deps.swingAnchors) {
    // CHAIN SWING: if momentum carries us toward another anchor, snap onto it.
    let best: THREE.Vector3 | null = null;
    let bestScore = Infinity;
    for (const a of deps.swingAnchors) {
      _tmp.copy(a).sub(p.position);
      const d = _tmp.length();
      if (d > 26 || d < 2 || a.y < p.position.y + 0.4) continue;
      const align = _tmp.normalize().dot(_tmp2.copy(p.velocity).normalize());
      if (align < 0.25) continue;
      const score = d - align * 14;
      if (score < bestScore) {
        bestScore = score;
        best = a;
      }
    }
    if (best) {
      // small launch boost toward the new anchor so the chain feels connected
      _tmp.copy(best).sub(p.position).normalize();
      p.velocity.addScaledVector(_tmp, 3.2);
      attachSwing(p, best, deps);
      return;
    }
  }
};

const closestPointOnSegment = (
  a: THREE.Vector3,
  b: THREE.Vector3,
  p: THREE.Vector3,
  out: THREE.Vector3,
): number => {
  _seg.copy(b).sub(a);
  const len2 = _seg.lengthSq();
  if (len2 < 0.00001) {
    out.copy(a);
    return 0;
  }
  const t = THREE.MathUtils.clamp(_tmp.copy(p).sub(a).dot(_seg) / len2, 0, 1);
  out.copy(a).addScaledVector(_seg, t);
  return t;
};

export const stepMovement = (p: Player, intent: MoveIntent, deps: MovementDeps, dt: number): void => {
  p.prevPosition.copy(p.position);
  p.dashCooldown = Math.max(0, p.dashCooldown - dt);
  p.slideCooldown = Math.max(0, p.slideCooldown - dt);
  p.railCooldown = Math.max(0, p.railCooldown - dt);
  p.wallRunCd = Math.max(0, p.wallRunCd - dt);
  p.wallRunTime = Math.max(0, p.wallRunTime - dt);
  p.invuln = Math.max(0, p.invuln - dt);
  p.dmgRelT = Math.max(0, p.dmgRelT - dt * 1.5);
  p.timeSinceDamage += dt;
  p.timeSinceEnergyUse += dt;

  if (!p.alive) {
    p.deathTime += dt;
    p.respawnTimer = Math.max(0, p.respawnTimer - dt);
    return;
  }

  // health regeneration
  if (p.timeSinceDamage > PLAYER.regenDelay && p.health < p.maxHealth) {
    p.health = Math.min(p.maxHealth, p.health + PLAYER.regenRate * dt);
  }

  // magnet energy regeneration
  p.regenEnergy(dt);

  if (p.dashTimer > 0) p.dashTimer = Math.max(0, p.dashTimer - dt);
  if (p.sliding) {
    p.slideTimer -= dt;
    if (p.slideTimer <= 0) {
      p.sliding = false;
      p.slideCooldown = PLAYER.slideCooldown;
    }
  }

  // ---- wish direction
  _fwd.set(-Math.sin(p.yaw), 0, -Math.cos(p.yaw));
  _right.set(Math.cos(p.yaw), 0, -Math.sin(p.yaw));
  _wish.set(0, 0, 0).addScaledVector(_fwd, intent.y).addScaledVector(_right, intent.x);
  const wishLen = _wish.length();
  if (wishLen > 1) _wish.divideScalar(wishLen);

  // ---- continuous rail path riding (spline rails from the stage creator)
  if (p.railPathIdx >= 0) {
    const rt = deps.railPaths?.[p.railPathIdx];
    const speed = rt?.speed ?? 22;
    p.railPathS += speed * p.railPathDir * dt;
    let hitEnd = !rt || p.railPathS <= 0 || p.railPathS >= rt.length;
    // junction transfer: riding off an end continues onto the linked path
    if (hitEnd && rt && !intent.jumpPressed && !intent.dashPressed) {
      const link = p.railPathDir > 0 ? rt.linkEnd : rt.linkStart;
      if (link >= 0 && link !== p.railPathIdx && deps.railPaths?.[link]) {
        p.railPathIdx = link;
        p.railPathS = p.railPathDir > 0 ? 0.01 : deps.railPaths[link].length - 0.01;
        hitEnd = false;
      }
    }
    const curRt = deps.railPaths?.[p.railPathIdx];
    const { pos, tan } = curRt
      ? railPathPointAt(curRt, THREE.MathUtils.clamp(p.railPathS, 0, curRt.length))
      : { pos: null, tan: [0, 0, 1] as [number, number, number] };
    // banking: lean into curvature — compare tangent now vs a little ahead
    if (curRt && !hitEnd) {
      const ahead = railPathPointAt(curRt, THREE.MathUtils.clamp(p.railPathS + p.railPathDir * 1.4, 0, curRt.length));
      const crossY = tan[2] * ahead.tan[0] - tan[0] * ahead.tan[2];
      const kappa = crossY / 1.4;
      const target = THREE.MathUtils.clamp(kappa * speed * speed * 0.02 * p.railPathDir, -curRt.bank, curRt.bank);
      p.railBank = THREE.MathUtils.lerp(p.railBank, target, 1 - Math.exp(-dt * 8));
    }
    if (hitEnd || intent.jumpPressed || intent.dashPressed) {
      p.railPathIdx = -1;
      p.railCooldown = 0.6;
      p.velocity.set(tan[0] * speed * p.railPathDir, Math.max(2.5, tan[1] * speed), tan[2] * speed * p.railPathDir);
      if (intent.jumpPressed || intent.dashPressed) p.velocity.y += 4.5;
      if (pos) p.position.set(pos[0], railSafeY(deps.physics, pos[0], pos[2], pos[1] - 1.0), pos[2]);
      p.grounded = false;
      p.syncToPhysics();
      deps.effects.burst(p.position.clone().add(new THREE.Vector3(0, 1, 0)), 0x2fe6ff, {
        count: 12, speed: 5, size: 0.13, life: 0.4,
      });
      deps.audio.dash();
      return;
    }
    if (pos) p.position.set(pos[0], railSafeY(deps.physics, pos[0], pos[2], pos[1] - 1.0), pos[2]);
    p.velocity.set(tan[0] * speed * p.railPathDir, tan[1] * speed * p.railPathDir, tan[2] * speed * p.railPathDir);
    p.grounded = false;
    p.syncToPhysics();
    return;
  }

  // banking lean decays back to upright once the rail ride ends
  p.railBank = THREE.MathUtils.lerp(p.railBank, 0, 1 - Math.exp(-dt * 7));

  // ---- rail riding
  if (p.railRide) {
    p.railTime -= dt;
    p.velocity.copy(p.railDir).multiplyScalar(PLAYER.railRideSpeed);
    if (p.railTime <= 0) {
      p.railRide = false;
      p.railCooldown = 0.6;
      p.velocity.copy(p.railDir).multiplyScalar(11).add(new THREE.Vector3(0, 6.5, 0));
      deps.effects.burst(p.position.clone().add(new THREE.Vector3(0, 1, 0)), 0x2fe6ff, {
        count: 10,
        speed: 6,
        size: 0.12,
        life: 0.4,
      });
    }
    p.position.addScaledVector(p.velocity, dt);
    p.position.y = railSafeY(deps.physics, p.position.x, p.position.z, p.position.y);
    p.grounded = false;
    p.syncToPhysics();
    return;
  }

  if (!p.grounded && p.railCooldown <= 0 && p.velocity.y < 3 && (deps.rails.length || (deps.railPaths?.length ?? 0) > 0)) {
    const chest = _origin.copy(p.position).add(new THREE.Vector3(0, 1.0, 0));
    for (const rail of deps.rails) {
      const a = new THREE.Vector3(rail.a[0], rail.a[1], rail.a[2]);
      const b = new THREE.Vector3(rail.b[0], rail.b[1], rail.b[2]);
      closestPointOnSegment(a, b, chest, _closest);
      const dist = _closest.distanceTo(chest);
      if (dist < 1.15) {
        const dir = new THREE.Vector3().subVectors(b, a).normalize();
        const vdot = dir.dot(p.velocity);
        if (vdot < 0) dir.negate();
        p.railRide = true;
        p.railTime = 1.4;
        p.railDir.copy(dir);
        p.position.copy(_closest).add(new THREE.Vector3(0, -1.0, 0));
        p.velocity.copy(dir).multiplyScalar(PLAYER.railRideSpeed);
        p.airJumpUsed = false;
        deps.effects.burst(_closest.clone(), 0x2fe6ff, { count: 14, speed: 5, size: 0.14, life: 0.4 });
        deps.audio.dash();
        return;
      }
    }
    // continuous rail paths: snap onto the spline when the chest passes near it
    if (deps.railPaths?.length) {
      for (let pi = 0; pi < deps.railPaths.length; pi++) {
        const rt = deps.railPaths[pi];
        const near = railPathNearestS(rt, [chest.x, chest.y, chest.z], 1.6);
        if (!near) continue;
        const { pos, tan } = railPathPointAt(rt, near.s);
        const vdot = tan[0] * p.velocity.x + tan[1] * p.velocity.y + tan[2] * p.velocity.z;
        // momentum picks the direction; near-stationary boarders follow `reverse`
        const dir = Math.abs(vdot) >= 2 ? (vdot < 0 ? -1 : 1) : (rt.reverse ? -1 : 1);
        p.railPathIdx = pi;
        p.railPathS = near.s;
        p.railPathDir = dir;
        p.position.set(pos[0], railSafeY(deps.physics, pos[0], pos[2], pos[1] - 1.0), pos[2]);
        p.velocity.set(tan[0] * rt.speed * dir, tan[1] * rt.speed * dir, tan[2] * rt.speed * dir);
        p.airJumpUsed = false;
        deps.effects.burst(_closest.set(pos[0], pos[1], pos[2]), 0x2fe6ff, { count: 14, speed: 5, size: 0.14, life: 0.4 });
        deps.audio.dash();
        return;
      }
    }
  }

  // ---- MAG-SWING attach / release
  p.swingCooldown = Math.max(0, p.swingCooldown - dt);
  if (intent.swingPressed && p.swingCooldown <= 0) {
    if (p.swingAnchor) releaseSwing(p, deps, true);
    else {
      const a = pickSwingAnchor(p, deps);
      if (a) attachSwing(p, a, deps);
    }
  }
  // jump/dash break the tether and hand control back to normal locomotion
  if (p.swingAnchor && (intent.jumpPressed || intent.dashPressed)) {
    releaseSwing(p, deps, intent.jumpPressed);
  }

  // ---- MAG-SWING pendulum physics (replaces normal locomotion while tethered)
  if (p.swingAnchor) {
    const anchor = p.swingAnchor;
    _n.copy(p.position).sub(anchor);
    let dist = _n.length();
    if (dist < 0.001) {
      dist = 0.001;
      _n.set(0, 1, 0);
    } else {
      _n.divideScalar(dist);
    }

    // landed → release shortly after touching down
    if (p.grounded) {
      p.swingGroundTime += dt;
      if (p.swingGroundTime > 0.18) {
        p.swingAnchor = null;
        p.swingGroundTime = 0;
      }
    } else {
      p.swingGroundTime = 0;
    }
    // anchor lost or absurdly stretched → release
    if (p.swingAnchor && (dist > SWING_MAX_DIST + 8 || anchor.distanceToSquared(p.position) > 40 * 40)) {
      releaseSwing(p, deps, false);
    }

    if (p.swingAnchor) {
      // remove outward radial velocity (rope cannot push)
      const vr = p.velocity.dot(_n);
      if (vr > 0) p.velocity.addScaledVector(_n, -vr);

      // tangential gravity (real pendulum: gravity projected onto tangent plane)
      _tmp.set(0, PLAYER.gravity, 0);
      _tmp.addScaledVector(_n, -_tmp.dot(_n));
      p.velocity.addScaledVector(_tmp, dt);

      // pump: wish input projected onto tangent plane builds swing speed
      if (wishLen > 0.05) {
        _tmp2.copy(_wish).addScaledVector(_n, -_wish.dot(_n));
        const tl = _tmp2.length();
        if (tl > 0.01) p.velocity.addScaledVector(_tmp2.divideScalar(tl), SWING_PUMP * dt);
      }
      // reel in when slack so the arc stays tight
      if (dist < p.swingLen * 0.55) p.swingLen = Math.max(SWING_MIN_LEN, p.swingLen - 5 * dt);

      // hanging with no momentum → let go rather than dangline forever
      if (p.velocity.length() < 2.5) {
        p.swingIdleTime += dt;
        if (p.swingIdleTime > 1.1) {
          p.swingAnchor = null;
          p.swingIdleTime = 0;
          p.swingCooldown = 0.25;
        }
      } else {
        p.swingIdleTime = 0;
      }

      const sp = p.velocity.length();
      if (sp > SWING_MAX_SPEED) p.velocity.multiplyScalar(SWING_MAX_SPEED / sp);

      const desired = {
        x: p.velocity.x * dt,
        y: p.velocity.y * dt,
        z: p.velocity.z * dt,
      };
      p.controller.computeColliderMovement(p.collider, desired);
      const mv = p.controller.computedMovement();
      const grounded = p.controller.computedGrounded();
      const blockedX = Math.abs(desired.x) > 0.0005 && Math.abs(mv.x) < Math.abs(desired.x) * 0.45;
      const blockedZ = Math.abs(desired.z) > 0.0005 && Math.abs(mv.z) < Math.abs(desired.z) * 0.45;
      if (blockedX) p.velocity.x *= 0.2;
      if (blockedZ) p.velocity.z *= 0.2;
      if (desired.y > 0.0005 && mv.y < desired.y * 0.5) p.velocity.y = Math.min(p.velocity.y, 0);

      p.position.x += mv.x;
      p.position.y += mv.y;
      p.position.z += mv.z;

      // rope constraint: clamp to sphere, kill outward velocity
      _n.copy(p.position).sub(anchor);
      const d2 = _n.length();
      if (d2 > p.swingLen) {
        _n.divideScalar(d2);
        p.position.copy(anchor).addScaledVector(_n, p.swingLen);
        const vr2 = p.velocity.dot(_n);
        if (vr2 > 0) p.velocity.addScaledVector(_n, -vr2);
      }

      p.wasGrounded = p.grounded;
      p.grounded = grounded && !p.swingAnchor;
      if (grounded && p.swingAnchor) {
        // touching ground while tethered counts toward auto-release
        p.swingGroundTime += dt;
      }
      p.syncToPhysics();
      return;
    }
  }

  // ---- wall cling
  p.wallCling = false;
  if (!p.grounded && intent.magnetHeld && p.energy > 0.5) {
    _origin.copy(p.position).add(new THREE.Vector3(0, 1.1, 0));
    const hit = deps.physics.raycast(_origin, _fwd, 0.85, p.collider);
    if (hit) {
      p.wallCling = true;
      p.velocity.y = Math.max(p.velocity.y, -1.2);
      if (intent.y > 0.2 && p.spendEnergy(9 * dt)) {
        p.velocity.y = 4.6;
        if (Math.random() < dt * 24) {
          deps.effects.burst(hit.point, 0x2fe6ff, { count: 2, speed: 2, size: 0.1, life: 0.3, gravity: 2 });
        }
      }
      p.velocity.x *= 0.72;
      p.velocity.z *= 0.72;
    }
  }

  // ---- WALL RUN
  const hSpeedWR = Math.hypot(p.velocity.x, p.velocity.z);
  if (p.wallRunTime > 0) {
    // keep wall contact + bleed fall speed; steer gently along the wall
    _origin.copy(p.position).add(new THREE.Vector3(0, 1.0, 0));
    const still = deps.physics.raycast(_origin, _tmp.copy(p.wallRunNormal).negate(), 1.15, p.collider);
    if (!still || Math.abs(still.normal.y) > 0.4 || p.grounded) {
      p.wallRunTime = 0;
      p.wallRunCd = 0.6;
    } else {
      p.velocity.addScaledVector(_tmp.copy(p.wallRunNormal).negate(), 16 * dt);
      p.velocity.y = Math.max(p.velocity.y, -3.4);
      p.velocity.x += _wish.x * 9 * dt;
      p.velocity.z += _wish.z * 9 * dt;
      const cap = PLAYER.sprintSpeed * 1.18;
      const sp = Math.hypot(p.velocity.x, p.velocity.z);
      if (sp > cap) {
        p.velocity.x *= cap / sp;
        p.velocity.z *= cap / sp;
      }
      if (p.wallRunTime <= 0) p.wallRunCd = 0.6;
    }
  } else if (
    !p.grounded &&
    !p.wallCling &&
    p.wallRunCd <= 0 &&
    p.dashTimer <= 0 &&
    p.swingAnchor === null &&
    hSpeedWR > 6.5
  ) {
    // probe both flanks for a runnable wall beside the velocity vector
    _origin.copy(p.position).add(new THREE.Vector3(0, 1.0, 0));
    for (const side of [-1, 1]) {
      _tmp.copy(_right).multiplyScalar(side);
      const hit = deps.physics.raycast(_origin, _tmp, 1.0, p.collider);
      if (hit && Math.abs(hit.normal.y) < 0.35 && Math.abs(p.velocity.dot(hit.normal)) < 4.5) {
        p.wallRunTime = 1.5;
        p.wallRunNormal.copy(hit.normal);
        deps.effects.burst(hit.point, 0x9fe9ff, { count: 8, speed: 4, size: 0.12, life: 0.35 });
        break;
      }
    }
  }

  // ---- jump / repulse jump
  p.coyote = p.grounded ? 0.12 : Math.max(0, p.coyote - dt);
  if (intent.jumpPressed) p.jumpBuffer = 0.12;
  else p.jumpBuffer = Math.max(0, p.jumpBuffer - dt);

  if (p.jumpBuffer > 0) {
    if (p.grounded || p.coyote > 0) {
      // SLIDE HOP: jumping out of a slide keeps the slide momentum and adds a small kick.
      const hop = p.sliding;
      p.velocity.y = PLAYER.jumpSpeed * (hop ? 1.04 : 1);
      p.grounded = false;
      p.coyote = 0;
      p.jumpBuffer = 0;
      p.airJumpUsed = false;
      if (hop) {
        const spd = Math.hypot(p.velocity.x, p.velocity.z);
        if (spd > 4) {
          const boost = (PLAYER.slideSpeed * 1.08) / spd;
          p.velocity.x *= boost;
          p.velocity.z *= boost;
          deps.effects.ring(p.position.clone().add(new THREE.Vector3(0, 0.15, 0)), 0x9fe9ff, 1.8, 0.3);
        }
      }
      p.sliding = false;
      deps.audio.jump();
      deps.effects.burst(p.position.clone().add(new THREE.Vector3(0, 0.15, 0)), hop ? 0xffe27a : 0x9fe9ff, {
        count: hop ? 14 : 8,
        speed: hop ? 5 : 3,
        size: 0.12,
        life: 0.35,
        gravity: -2,
      });
    } else if (p.wallCling) {
      p.velocity.y = PLAYER.jumpSpeed * 0.95;
      p.velocity.addScaledVector(_fwd, 4);
      p.jumpBuffer = 0;
      p.airJumpUsed = true;
      deps.audio.jump();
      deps.effects.burst(p.position.clone().add(new THREE.Vector3(0, 1, 0)), 0x2fe6ff, {
        count: 10,
        speed: 4,
        size: 0.12,
        life: 0.4,
      });
    } else if (p.wallRunTime > 0) {
      // WALL JUMP: kick away from the wall and up
      p.velocity.y = PLAYER.jumpSpeed * 0.95;
      p.velocity.addScaledVector(_tmp.copy(p.wallRunNormal), 7.5);
      p.wallRunTime = 0;
      p.wallRunCd = 0.6;
      p.jumpBuffer = 0;
      p.airJumpUsed = true;
      deps.audio.jump();
      deps.effects.burst(p.position.clone().add(new THREE.Vector3(0, 1, 0)), 0x9fe9ff, {
        count: 12,
        speed: 5,
        size: 0.13,
        life: 0.4,
      });
    } else if (!p.airJumpUsed && p.energy >= 12) {
      // REPULSE JUMP
      p.spendEnergy(12);
      p.velocity.y = 8.4;
      p.airJumpUsed = true;
      p.jumpBuffer = 0;
      p.dashTimer = 0;
      deps.onRepulseJump(p);
      deps.audio.magnetStart();
      deps.audio.dash();
      deps.effects.ring(p.position.clone(), 0x2fe6ff, 3.2, 0.4);
      deps.effects.burst(p.position.clone().add(new THREE.Vector3(0, 0.2, 0)), 0x2fe6ff, {
        count: 20,
        speed: 7,
        size: 0.16,
        life: 0.5,
        gravity: -4,
      });
    } else if (!p.airJumpUsed) {
      // AIR HOP: always-available light double jump when there is not enough energy for a repulse jump.
      p.airJumpUsed = true;
      p.jumpBuffer = 0;
      p.velocity.y = 7.6;
      // preserve a little air momentum so hop chains feel snappy
      p.velocity.x *= 1.04;
      p.velocity.z *= 1.04;
      deps.audio.jump();
      deps.effects.burst(p.position.clone().add(new THREE.Vector3(0, 0.2, 0)), 0xbfefff, {
        count: 10,
        speed: 4.5,
        size: 0.13,
        life: 0.4,
        gravity: -3,
      });
    }
  }

  // ---- dash / mag dash
  if (intent.dashPressed && p.dashCooldown <= 0 && p.dashTimer <= 0) {
    const target = deps.magDashTarget;
    if (!p.grounded && target) {
      const dir = new THREE.Vector3().subVectors(target, p.chestPosition);
      if (dir.lengthSq() > 0.1 && p.spendEnergy(PLAYER.magDashCost)) {
        dir.normalize();
        p.velocity.copy(dir).multiplyScalar(PLAYER.magDashSpeed);
        p.dashTimer = 0.24;
        p.dashDir.copy(dir);
        p.dashCooldown = PLAYER.dashCooldown * 0.85;
        p.airJumpUsed = false;
        deps.audio.dash();
        deps.effects.burst(p.chestPosition, 0x2fe6ff, { count: 16, speed: 8, size: 0.16, life: 0.4, direction: dir.clone().negate() });
      } else {
        p.dashCooldown = 0.3;
      }
    } else {
      const dir = wishLen > 0.1 ? _wish.clone().normalize() : _fwd.clone();
      p.velocity.x = dir.x * PLAYER.dashSpeed;
      p.velocity.z = dir.z * PLAYER.dashSpeed;
      if (!p.grounded) p.velocity.y = Math.max(p.velocity.y, 1.2);
      p.dashTimer = PLAYER.dashDuration;
      p.dashDir.copy(dir);
      p.dashCooldown = PLAYER.dashCooldown;
      p.sliding = false;
      deps.audio.dash();
      deps.effects.burst(p.position.clone().add(new THREE.Vector3(0, 0.6, 0)), 0x9fe9ff, {
        count: 12,
        speed: 5,
        size: 0.14,
        life: 0.35,
        direction: dir.clone().negate(),
      });
    }
  }

  // ---- slide
  if (
    intent.slideHeld &&
    p.grounded &&
    !p.sliding &&
    p.slideCooldown <= 0 &&
    Math.hypot(p.velocity.x, p.velocity.z) > 3.5 &&
    p.dashTimer <= 0
  ) {
    p.sliding = true;
    p.slideTimer = PLAYER.slideDuration;
    const spd = Math.hypot(p.velocity.x, p.velocity.z);
    const nx = p.velocity.x / Math.max(0.01, spd);
    const nz = p.velocity.z / Math.max(0.01, spd);
    p.velocity.x = nx * PLAYER.slideSpeed;
    p.velocity.z = nz * PLAYER.slideSpeed;
    deps.audio.dash();
    deps.effects.burst(p.position.clone().add(new THREE.Vector3(0, 0.15, 0)), 0x9fe9ff, {
      count: 10,
      speed: 3,
      size: 0.13,
      life: 0.4,
      gravity: -1,
    });
  }
  if (p.sliding && !intent.slideHeld) {
    p.sliding = false;
    p.slideCooldown = PLAYER.slideCooldown * 0.7;
  }

  // ---- horizontal acceleration
  const maxSpeed =
    (intent.aim ? PLAYER.walkSpeed * 0.6 : PLAYER.sprintSpeed) *
    p.speedMultiplier *
    p.gearSpeedMult *
    p.slowMultiplier *
    p.moveSlow *
    (p.sliding ? 1.25 : 1);

  if (p.dashTimer > 0) {
    p.velocity.x = p.dashDir.x * PLAYER.dashSpeed;
    p.velocity.z = p.dashDir.z * PLAYER.dashSpeed;
  } else if (p.sliding) {
    const drag = 1 - 2.1 * dt;
    p.velocity.x *= drag;
    p.velocity.z *= drag;
    // slight steering
    p.velocity.x += _wish.x * 7 * dt;
    p.velocity.z += _wish.z * 7 * dt;
  } else if (p.wallRunTime > 0) {
    // wall run keeps momentum; wish input only steers
    p.velocity.x += _wish.x * 8 * dt;
    p.velocity.z += _wish.z * 8 * dt;
  } else {
    // Air control is deliberately weak (~35% of ground): top speed in the air
    // caps at 60% of the ground cap and acceleration drops sharply.
    const airCap = p.grounded ? maxSpeed : maxSpeed * 0.6;
    const targetX = _wish.x * airCap;
    const targetZ = _wish.z * airCap;
    const rate = p.grounded ? (wishLen > 0.05 ? 15 : PLAYER.groundFriction) : 5.2;
    const t = 1 - Math.exp(-rate * dt);
    p.velocity.x += (targetX - p.velocity.x) * t;
    p.velocity.z += (targetZ - p.velocity.z) * t;
  }

  // ---- gravity
  const gravityScale = p.dashTimer > 0 ? 0.25 : p.wallCling ? 0.35 : p.wallRunTime > 0 ? 0.3 : 1;
  p.velocity.y += PLAYER.gravity * gravityScale * dt;
  p.velocity.y = Math.max(PLAYER.maxFallSpeed, p.velocity.y);

  // ---- integrate with character controller
  const desired = {
    x: p.velocity.x * dt,
    y: p.velocity.y * dt,
    z: p.velocity.z * dt,
  };
  p.controller.computeColliderMovement(p.collider, desired);
  const mv = p.controller.computedMovement();
  const grounded = p.controller.computedGrounded();

  const blockedX = Math.abs(desired.x) > 0.0005 && Math.abs(mv.x) < Math.abs(desired.x) * 0.45;
  const blockedZ = Math.abs(desired.z) > 0.0005 && Math.abs(mv.z) < Math.abs(desired.z) * 0.45;
  if (blockedX) p.velocity.x *= 0.15;
  if (blockedZ) p.velocity.z *= 0.15;
  if (desired.y > 0.0005 && mv.y < desired.y * 0.5) p.velocity.y = Math.min(p.velocity.y, 0);

  p.position.x += mv.x;
  p.position.y += mv.y;
  p.position.z += mv.z;

  if (grounded) {
    if (!p.wasGrounded && p.velocity.y < -5) {
      const impact = Math.min(1, -p.velocity.y / 20);
      deps.audio.land();
      deps.onLand(p, impact);
      deps.effects.burst(p.position.clone().add(new THREE.Vector3(0, 0.1, 0)), 0x9fe9ff, {
        count: Math.round(6 + impact * 10),
        speed: 3 + impact * 4,
        size: 0.12,
        life: 0.35,
        gravity: -3,
      });
    }
    p.velocity.y = Math.max(p.velocity.y, -1.5);
    p.airJumpUsed = false;
    p.wallCling = false;
  }

  if (p.grounded && !grounded && p.velocity.y > 0.5) {
    // just jumped
  }
  p.wasGrounded = p.grounded;
  p.grounded = grounded;

  // footstep rhythm
  const hSpeed = Math.hypot(p.velocity.x, p.velocity.z);
  if (p.grounded && hSpeed > 2) {
    p.footstepTimer -= dt;
    if (p.footstepTimer <= 0) {
      p.footstepTimer = Math.max(0.18, 0.5 - hSpeed * 0.025);
      if (p.isLocal) deps.audio.footstep(Math.min(1, hSpeed / PLAYER.sprintSpeed));
      deps.effects.burst(p.position.clone(), 0x6a7d8c, {
        count: 1,
        speed: 0.6,
        size: 0.08,
        life: 0.25,
        gravity: 0.2,
      });
    }
  }

  p.syncToPhysics();
};

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { AbilityId } from '../../shared/types';
import { ABILITIES } from '../../shared/gameData';
import { MAGNET } from '../../shared/constants';
import type { Player } from '../player/Player';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { Effects } from '../rendering/Effects';
import type { AudioManager } from '../audio/AudioManager';
import type { MagnetSystem } from '../magnet/MagnetSystem';
import type { MagneticObject } from '../magnet/MagneticObject';

export interface AbilityContext {
  scene: THREE.Scene;
  physics: PhysicsWorld;
  effects: Effects;
  audio: AudioManager;
  magnets: MagnetSystem;
  getPlayers(): Player[];
  getPlayerById(id: number): Player | null;
  isEnemy(a: Player, b: Player): boolean;
  damageEnemy(target: Player, attacker: Player | null, amount: number, label: string, point?: THREE.Vector3): number;
  addShake(amount: number): void;
  /** Current simulation time (seconds). Kept up to date by Match. */
  time: number;
}

export interface ActiveAbility {
  id: AbilityId;
  playerId: number;
  team: number;
  started: number;
  until: number;
  center: THREE.Vector3;
  radius: number;
  pool: number;
  maxPool: number;
  mesh?: THREE.Object3D;
  plates?: { mesh: THREE.Mesh; alive: boolean; angle: number }[];
  nodes?: THREE.Vector3[];
  tickTimer: number;
  pulseTimer: number;
  data?: Record<string, unknown>;
  disposed?: boolean;
}

const DOME_RADIUS = 5.5;
const DOME_POOL = 420;
const WELL_RADIUS = 6.5;
const POLARITY_RADIUS = 8.5;
const NETWORK_RADIUS = 6.5;

const _dir = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _tmp = new THREE.Vector3();

const makeDomeTexture = (): THREE.Texture => {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 256, 256);
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.lineWidth = 3;
    const s = 32;
    for (let y = 0; y < 256; y += s) {
      for (let x = 0; x < 256; x += s) {
        const ox = ((y / s) % 2) * (s / 2);
        ctx.beginPath();
        ctx.moveTo(x + ox, y);
        ctx.lineTo(x + ox + s, y);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x + ox, y);
        ctx.lineTo(x + ox - s / 2, y + s * 0.87);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x + ox, y);
        ctx.lineTo(x + ox + s / 2, y + s * 0.87);
        ctx.stroke();
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  return tex;
};

export class AbilitySystem {
  active: ActiveAbility[] = [];
  private ctx: AbilityContext;
  private domeTex: THREE.Texture;
  private plateGeo: RoundedBoxGeometry;

  constructor(ctx: AbilityContext) {
    this.ctx = ctx;
    this.domeTex = makeDomeTexture();
    this.plateGeo = new RoundedBoxGeometry(0.16, 0.95, 0.7, 2, 0.06);
  }

  getActive(playerId: number): ActiveAbility | null {
    for (const a of this.active) if (a.playerId === playerId) return a;
    return null;
  }

  getActiveList(): ActiveAbility[] {
    return this.active;
  }

  /** Returns the dome of `team` whose shell is hit by a point, if any. */
  findDomeShell(point: THREE.Vector3, attackerTeamOrPlayerIsEnemy: (domeTeam: number) => boolean): ActiveAbility | null {
    for (const a of this.active) {
      if (a.id !== 'dome') continue;
      if (!attackerTeamOrPlayerIsEnemy(a.team)) continue;
      const d = point.distanceTo(a.center);
      if (d <= a.radius + 0.45 && d >= a.radius - 0.9) return a;
    }
    return null;
  }

  damageDome(dome: ActiveAbility, amount: number): void {
    dome.pool -= amount;
    const p = dome.center.clone();
    p.y += dome.radius * 0.5;
    this.ctx.effects.ring(p, 0x4dffa8, 2.5, 0.3);
    if (dome.pool <= 0) {
      dome.until = 0;
    }
  }

  /**
   * Absorb incoming damage using the target's active defenses.
   * Returns remaining damage and how much was absorbed.
   */
  absorbDamage(target: Player, amount: number): { remaining: number; absorbed: number } {
    let remaining = amount;
    let absorbed = 0;
    // Orbital armor plates: fully block one hit each.
    const armor = this.getActive(target.id);
    if (armor && armor.id === 'armor' && armor.plates) {
      const plate = armor.plates.find((p) => p.alive);
      if (plate) {
        plate.alive = false;
        if (plate.mesh.parent) plate.mesh.parent.remove(plate.mesh);
        const pos = target.chestPosition;
        this.ctx.effects.impact(pos, new THREE.Vector3(0, 1, 0), 0xffa42e, false);
        this.ctx.effects.ring(pos, 0xffa42e, 2.2, 0.3);
        this.ctx.audio.metalImpact(0.9);
        return { remaining: 0, absorbed: amount };
      }
    }
    // Dome protection for anyone standing inside a friendly dome
    for (const a of this.active) {
      if (a.id !== 'dome') continue;
      if (a.team !== target.team) continue;
      if (target.position.distanceTo(a.center) <= a.radius + 0.2) {
        const take = Math.min(a.pool, remaining);
        a.pool -= take;
        remaining -= take;
        absorbed += take;
        if (a.pool <= 0) a.until = 0;
        if (remaining <= 0) break;
      }
    }
    return { remaining, absorbed };
  }

  tryActivate(player: Player, aimOrigin: THREE.Vector3, aimDir: THREE.Vector3, aimPoint: THREE.Vector3): boolean {
    if (!player.alive || player.abilityCharge < 100) return false;
    const id = player.abilityId;
    const time = this.ctx.time;
    const def = ABILITIES[id];
    const ctx = this.ctx;

    // clean up any previous instance owned by this player
    for (const a of this.active) {
      if (a.playerId === player.id) this.disposeAbility(a);
    }

    const base: ActiveAbility = {
      id,
      playerId: player.id,
      team: player.team,
      started: time,
      until: def.duration > 0 ? time + def.duration : time + 0.6,
      center: new THREE.Vector3(),
      radius: 0,
      pool: 0,
      maxPool: 0,
      tickTimer: 0,
      pulseTimer: 0,
    };

    switch (id) {
      case 'overload': {
        const center = player.chestPosition;
        base.center.copy(center);
        base.radius = 11.5;
        const radius = base.radius;
        ctx.effects.ring(player.position.clone(), 0x2fe6ff, radius, 0.7);
        ctx.effects.ring(center, 0xbdf6ff, radius * 0.65, 0.5);
        ctx.effects.flash(center, 0x2fe6ff, 80, 0.35);
        ctx.effects.burst(center, 0x2fe6ff, { count: 70, speed: 16, size: 0.22, life: 0.8, gravity: -2, drag: 1.2 });
        ctx.audio.ability();
        ctx.audio.explosion();
        ctx.addShake(0.9);
        for (const p of ctx.getPlayers()) {
          if (!p.alive || !ctx.isEnemy(player, p)) continue;
          _dir.copy(p.chestPosition).sub(center);
          const d = _dir.length();
          if (d < radius) {
            _dir.normalize();
            const falloff = 1 - d / radius;
            const dmg = 14 + 18 * falloff;
            ctx.damageEnemy(p, player, dmg, 'MAGNETIC OVERLOAD', p.chestPosition);
            p.velocity.x += _dir.x * (7 + 11 * falloff);
            p.velocity.z += _dir.z * (7 + 11 * falloff);
            p.velocity.y += 4 + 5 * falloff;
          }
        }
        for (const obj of ctx.magnets.objects) {
          if (obj.spec.fixed || obj.broken) continue;
          _dir.copy(obj.position).sub(center);
          const d = _dir.length();
          if (d < radius && d > 0.05) {
            _dir.normalize();
            const falloff = 1 - d / radius;
            const imp = MAGNET.throwImpulse[obj.weight] * obj.response * (0.45 + 0.55 * falloff);
            obj.body.applyImpulse({ x: _dir.x * imp, y: (_dir.y + 0.35) * imp, z: _dir.z * imp }, true);
            obj.body.applyTorqueImpulse(
              { x: (Math.random() - 0.5) * imp * 0.15, y: (Math.random() - 0.5) * imp * 0.15, z: (Math.random() - 0.5) * imp * 0.15 },
              true,
            );
            if (obj.breakable) this.damageObject(obj, 40, time, player.id);
          }
        }
        player.addAbility(6);
        break;
      }
      case 'dome': {
        const center = player.position.clone().addScaledVector(new THREE.Vector3(player.horizontalForward.x, 0, player.horizontalForward.z), 3.2);
        center.y = Math.max(center.y, player.position.y) + 0.05;
        base.center.copy(center);
        base.radius = DOME_RADIUS;
        base.pool = DOME_POOL;
        base.maxPool = DOME_POOL;
        const group = new THREE.Group();
        const shellMat = new THREE.MeshBasicMaterial({
          color: 0x4dffa8,
          map: this.domeTex,
          transparent: true,
          opacity: 0.55,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
          toneMapped: false,
        });
        const shell = new THREE.Mesh(new THREE.SphereGeometry(DOME_RADIUS, 32, 20, 0, Math.PI * 2, 0, Math.PI / 2), shellMat);
        group.add(shell);
        const fillMat = new THREE.MeshBasicMaterial({
          color: 0x4dffa8,
          transparent: true,
          opacity: 0.08,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
          toneMapped: false,
        });
        const fill = new THREE.Mesh(new THREE.SphereGeometry(DOME_RADIUS - 0.05, 28, 16, 0, Math.PI * 2, 0, Math.PI / 2), fillMat);
        group.add(fill);
        group.position.copy(center);
        ctx.scene.add(group);
        base.mesh = group;
        base.data = { shellMat, fillMat };
        ctx.effects.ring(center, 0x4dffa8, DOME_RADIUS * 2, 0.7);
        ctx.audio.ability();
        break;
      }
      case 'well': {
        const p = this.clampAimPoint(player, aimPoint, 34);
        // keep the well above the floor
        const down = ctx.physics.raycast(p.clone().add(new THREE.Vector3(0, 2, 0)), new THREE.Vector3(0, -1, 0), 9, player.collider);
        if (down) p.y = Math.max(p.y, down.point.y + 1.6);
        base.center.copy(p);
        base.radius = WELL_RADIUS;
        const swirl = new THREE.Group();
        const ringMat = new THREE.MeshBasicMaterial({
          color: 0xb46bff,
          transparent: true,
          opacity: 0.6,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
          toneMapped: false,
        });
        for (let i = 0; i < 3; i++) {
          const r = new THREE.Mesh(new THREE.TorusGeometry(1.4 + i * 1.3, 0.07, 8, 40), ringMat);
          r.position.copy(p);
          r.rotation.x = Math.PI / 2 + (i - 1) * 0.35;
          r.rotation.z = i * 0.7;
          swirl.add(r);
        }
        const core = new THREE.Mesh(
          new THREE.SphereGeometry(0.55, 16, 12),
          new THREE.MeshBasicMaterial({ color: 0xd9c2ff, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, toneMapped: false }),
        );
        core.position.copy(p);
        swirl.add(core);
        ctx.scene.add(swirl);
        base.mesh = swirl;
        ctx.effects.ring(p, 0xb46bff, WELL_RADIUS * 1.6, 0.6);
        ctx.effects.flash(p, 0x9b5cff, 50, 0.4);
        ctx.audio.ability();
        ctx.audio.explosion();
        ctx.addShake(0.4);
        break;
      }
      case 'sling': {
        const eye = player.eyePosition;
        const hit = ctx.physics.raycast(eye, aimDir, 26, player.collider);
        const maxDist = hit ? hit.distance : 26;
        const travel = Math.max(2, maxDist - (hit ? 0.7 : 0));
        const dest = eye.clone().addScaledVector(aimDir, travel);
        const downHit = ctx.physics.raycast(dest.clone().add(new THREE.Vector3(0, 2, 0)), new THREE.Vector3(0, -1, 0), 14, player.collider);
        if (!downHit) {
          // invalid destination: refund the gauge
          player.abilityCharge = 100;
          return false;
        }
        const finalPos = downHit.point.clone().add(new THREE.Vector3(0, 0.08, 0));
        if (finalPos.distanceTo(player.position) < 1.2) {
          player.abilityCharge = 100;
          return false;
        }
        const from = player.chestPosition;
        const steps = 18;
        for (let i = 1; i < steps; i++) {
          const p = from.clone().lerp(finalPos, i / steps);
          ctx.effects.burst(p, 0xff4d8d, { count: 3, speed: 2.5, size: 0.2, life: 0.55, gravity: 0.5 });
        }
        ctx.effects.beam(from, finalPos.clone().add(new THREE.Vector3(0, 1, 0)), 0xff4d8d, 0.14, 0.35);
        ctx.effects.ring(from, 0xff4d8d, 3.5, 0.4);
        ctx.effects.flash(finalPos, 0xff4d8d, 40, 0.3);
        player.position.copy(finalPos);
        player.prevPosition.copy(finalPos);
        player.velocity.set(-Math.sin(player.yaw), 0, -Math.cos(player.yaw)).multiplyScalar(7);
        player.velocity.y = 2.5;
        player.invuln = Math.max(player.invuln, 0.35);
        player.controller.computeColliderMovement(player.collider, { x: 0, y: 0, z: 0 });
        ctx.effects.ring(finalPos, 0xff4d8d, 3.2, 0.45);
        ctx.audio.ability();
        ctx.audio.dash();
        ctx.addShake(0.5);
        // The sling itself is instantaneous.
        base.until = time + 0.3;
        break;
      }
      case 'armor': {
        base.center.copy(player.position);
        base.plates = [];
        for (let i = 0; i < 3; i++) {
          const mat = new THREE.MeshStandardMaterial({
            color: 0xd9a55a,
            metalness: 0.9,
            roughness: 0.25,
            emissive: 0xffa42e,
            emissiveIntensity: 1.1,
          });
          const mesh = new THREE.Mesh(this.plateGeo, mat);
          mesh.castShadow = true;
          ctx.scene.add(mesh);
          base.plates.push({ mesh, alive: true, angle: (i / 3) * Math.PI * 2 });
        }
        ctx.audio.ability();
        ctx.effects.ring(player.position.clone(), 0xffa42e, 3.2, 0.5);
        break;
      }
      case 'polarity': {
        base.center.copy(player.position);
        base.radius = POLARITY_RADIUS;
        const group = new THREE.Group();
        const ringMat = new THREE.MeshBasicMaterial({
          color: 0xffe14d,
          transparent: true,
          opacity: 0.55,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
          toneMapped: false,
        });
        for (let i = 0; i < 3; i++) {
          const r = new THREE.Mesh(new THREE.RingGeometry(POLARITY_RADIUS - 0.25 - i * 0.5, POLARITY_RADIUS - i * 0.5, 56), ringMat);
          r.rotation.x = -Math.PI / 2;
          r.position.copy(player.position);
          r.position.y += 0.08 + i * 0.3;
          group.add(r);
        }
        ctx.scene.add(group);
        base.mesh = group;
        ctx.effects.ring(player.position.clone(), 0xffe14d, POLARITY_RADIUS, 0.7);
        ctx.audio.ability();
        break;
      }
      case 'network': {
        base.center.copy(player.position);
        base.radius = NETWORK_RADIUS;
        const nodes: THREE.Vector3[] = [];
        for (let i = 0; i < 3; i++) {
          const a = (i / 3) * Math.PI * 2 + player.yaw;
          const pos = new THREE.Vector3(player.position.x + Math.sin(a) * 4.2, player.position.y, player.position.z + Math.cos(a) * 4.2);
          const down = ctx.physics.raycast(pos.clone().add(new THREE.Vector3(0, 3, 0)), new THREE.Vector3(0, -1, 0), 12, player.collider);
          if (down) pos.y = down.point.y;
          nodes.push(pos);
          const pylon = new THREE.Group();
          const baseMat = new THREE.MeshStandardMaterial({ color: 0x24384c, metalness: 0.9, roughness: 0.3, emissive: 0x2fe6ff, emissiveIntensity: 0.7 });
          const body = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.2, 0.9, 8), baseMat);
          body.position.y = 0.45;
          pylon.add(body);
          const orb = new THREE.Mesh(
            new THREE.SphereGeometry(0.16, 12, 10),
            new THREE.MeshBasicMaterial({ color: 0x9bf6ff, toneMapped: false }),
          );
          orb.position.y = 1.1;
          pylon.add(orb);
          pylon.position.copy(pos);
          ctx.scene.add(pylon);
          if (!base.mesh) base.mesh = new THREE.Group();
          base.mesh.add(pylon);
        }
        base.nodes = nodes;
        ctx.effects.ring(player.position.clone(), 0x2fe6ff, NETWORK_RADIUS, 0.6);
        ctx.audio.ability();
        break;
      }
      case 'overdrive': {
        base.center.copy(player.position);
        ctx.audio.ability();
        ctx.audio.magnetStart();
        ctx.effects.ring(player.position.clone(), 0xff6b2e, 4.2, 0.55);
        ctx.effects.flash(player.chestPosition, 0xff6b2e, 45, 0.35);
        ctx.effects.burst(player.chestPosition, 0xffa42e, { count: 32, speed: 8, size: 0.18, life: 0.6, gravity: 1 });
        break;
      }
    }

    player.abilityCharge = 0;
    this.active.push(base);
    return true;
  }

  private clampAimPoint(player: Player, aimPoint: THREE.Vector3, maxDist: number): THREE.Vector3 {
    const origin = player.position.clone().add(new THREE.Vector3(0, 1.4, 0));
    const out = aimPoint.clone();
    const d = out.clone().sub(origin);
    if (d.length() > maxDist) d.setLength(maxDist);
    out.copy(origin).add(d);
    // Don't place under the map
    out.y = Math.max(out.y, -5);
    return out;
  }

  private damageObject(obj: MagneticObject, amount: number, time: number, byId?: number): void {
    const ctx = this.ctx;
    if (obj.damage(amount, time, byId ?? null)) {
      const p = obj.position.clone();
      ctx.effects.burst(p, 0x9bf6ff, { count: 30, speed: 9, size: 0.2, life: 0.8, gravity: -8 });
      ctx.effects.ring(p, 0x9bf6ff, 3, 0.45);
      ctx.effects.flash(p, 0x2fe6ff, 30, 0.25);
      ctx.audio.metalImpact(1);
    }
  }

  private disposeAbility(a: ActiveAbility): void {
    if (a.disposed) return;
    a.disposed = true;
    const ctx = this.ctx;
    if (a.id === 'dome' && a.mesh) {
      ctx.effects.ring(a.center.clone().add(new THREE.Vector3(0, 1, 0)), 0x4dffa8, a.radius * 2, 0.5);
      ctx.effects.burst(a.center.clone().add(new THREE.Vector3(0, 2, 0)), 0x4dffa8, { count: 40, speed: 10, size: 0.2, life: 0.7 });
      ctx.audio.metalImpact(1);
    }
    if (a.id === 'armor' && a.plates) {
      for (const p of a.plates) {
        if (p.mesh.parent) p.mesh.parent.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
      }
    }
    if (a.id === 'overdrive') {
      const owner = ctx.getPlayerById(a.playerId);
      if (owner && owner.alive) {
        ctx.effects.ring(owner.position.clone(), 0xff6b2e, 3, 0.4);
        ctx.audio.magnetStop();
      }
    }
    if (a.mesh) {
      a.mesh.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          if (o.geometry !== this.plateGeo) o.geometry.dispose();
          const m = o.material as THREE.Material | THREE.Material[];
          if (Array.isArray(m)) m.forEach((x) => x.dispose());
          else m.dispose();
        }
      });
      a.mesh.removeFromParent();
      a.mesh = undefined;
    }
    if (a.id === 'well') {
      const found = ctx.magnets.objects.find((o) => o.id === a.playerId);
      void found;
    }
  }

  /** Apply/refresh per-player stat modifiers from active abilities. Called every frame before simulation. */
  applyModifiers(time: number): void {
    const ctx = this.ctx;
    const players = ctx.getPlayers();
    for (const p of players) {
      p.speedMultiplier = 1;
      p.magnetRangeMultiplier = 1;
      p.magnetForceMultiplier = 1;
      p.energyCostMultiplier = 1;
      p.slowMultiplier = 1;
    }
    for (const a of this.active) {
      if (a.id === 'overdrive') {
        const p = ctx.getPlayerById(a.playerId);
        if (p && p.alive) {
          p.speedMultiplier *= 1.22;
          p.magnetRangeMultiplier *= 1.6;
          p.magnetForceMultiplier *= 1.85;
          p.energyCostMultiplier *= 0.55;
        }
      } else if (a.id === 'polarity') {
        for (const p of players) {
          if (!p.alive) continue;
          const owner = ctx.getPlayerById(a.playerId);
          if (owner && ctx.isEnemy(owner, p)) {
            const d = Math.hypot(p.position.x - a.center.x, p.position.z - a.center.z);
            if (d <= a.radius) p.slowMultiplier = Math.min(p.slowMultiplier, 0.62);
          }
        }
      } else if (a.id === 'network' && a.nodes) {
        for (const p of players) {
          if (!p.alive) continue;
          const owner = ctx.getPlayerById(a.playerId);
          if (owner && ctx.isEnemy(owner, p)) continue;
          for (const n of a.nodes) {
            const d = Math.hypot(p.position.x - n.x, p.position.z - n.z);
            if (d <= a.radius) {
              p.speedMultiplier *= 1.18;
              p.magnetRangeMultiplier *= 1.25;
              p.magnetForceMultiplier *= 1.2;
              break;
            }
          }
        }
      }
    }
    void time;
  }

  update(dt: number, time: number): void {
    const ctx = this.ctx;
    for (let i = this.active.length - 1; i >= 0; i--) {
      const a = this.active[i];
      const owner = ctx.getPlayerById(a.playerId);

      if (a.id === 'armor' || a.id === 'overdrive') {
        if (!owner || !owner.alive) a.until = Math.min(a.until, time);
      }
      if (time >= a.until) {
        this.disposeAbility(a);
        this.active.splice(i, 1);
        continue;
      }

      a.tickTimer -= dt;
      a.pulseTimer -= dt;

      switch (a.id) {
        case 'dome': {
          if (a.mesh) a.mesh.rotation.y += dt * 0.25;
          const fill = (a.data as { fillMat?: THREE.MeshBasicMaterial } | undefined)?.fillMat;
          const shellMat = (a.data as { shellMat?: THREE.MeshBasicMaterial } | undefined)?.shellMat;
          const ratio = Math.max(0, a.pool / a.maxPool);
          if (shellMat) shellMat.opacity = 0.25 + ratio * 0.4 + Math.sin(time * 4) * 0.05;
          if (fill) fill.opacity = 0.04 + ratio * 0.08;
          if (a.mesh && ratio < 0.35) {
            const s = 1 + Math.sin(time * 30) * 0.01;
            a.mesh.scale.setScalar(s);
          }
          // heal allies standing inside
          for (const p of ctx.getPlayers()) {
            if (!p.alive) continue;
            if (p.position.distanceTo(a.center) <= a.radius) {
              if (p.team === a.team || !ctx.isEnemy(owner ?? p, p)) {
                if (p.health < p.maxHealth) {
                  p.heal(6 * dt);
                  if (owner && p !== owner) owner.addAbility(0.6 * dt);
                }
              }
            }
          }
          if (a.pulseTimer <= 0) {
            a.pulseTimer = 0.5;
            ctx.effects.ring(a.center.clone().add(new THREE.Vector3(0, 0.2, 0)), 0x4dffa8, a.radius * 1.4, 0.6);
          }
          break;
        }
        case 'well': {
          if (a.mesh) a.mesh.rotation.y += dt * 1.6;
          const r2 = a.radius * a.radius;
          if (a.tickTimer <= 0) {
            a.tickTimer = 0.05;
            // pull magnetic objects
            for (const obj of ctx.magnets.objects) {
              if (obj.spec.fixed || obj.broken) continue;
              _dir.copy(a.center).sub(obj.position);
              const d = _dir.length();
              if (d < a.radius && d > 0.2) {
                _dir.divideScalar(d);
                const accel = 26 * obj.response * (1 - (d / a.radius) * 0.5);
                obj.body.applyImpulse(
                  { x: _dir.x * obj.mass * accel * dt, y: (_dir.y * 0.6 + 0.25) * obj.mass * accel * dt, z: _dir.z * obj.mass * accel * dt },
                  true,
                );
                // tangential swirl
                obj.body.applyImpulse({ x: -_dir.z * obj.mass * 4 * dt, y: 0, z: _dir.x * obj.mass * 4 * dt }, true);
              }
            }
            // pull + damage enemies
            for (const p of ctx.getPlayers()) {
              if (!p.alive) continue;
              if (owner && !ctx.isEnemy(owner, p)) continue;
              _dir.set(a.center.x - p.position.x, 0, a.center.z - p.position.z);
              const d = _dir.length();
              if (d < a.radius && d > 0.3) {
                _dir.divideScalar(d);
                p.velocity.x += _dir.x * 10 * dt;
                p.velocity.z += _dir.z * 10 * dt;
                if (owner) ctx.damageEnemy(p, owner, 9 * dt, 'GRAVITY WELL', p.chestPosition);
              }
            }
          }
          if (a.pulseTimer <= 0) {
            a.pulseTimer = 0.42;
            ctx.effects.ring(a.center.clone(), 0xb46bff, a.radius, 0.55);
          }
          for (let k = 0; k < 2; k++) {
            const ang = Math.random() * Math.PI * 2;
            const rad = a.radius * (0.35 + Math.random() * 0.6);
            const p = new THREE.Vector3(a.center.x + Math.cos(ang) * rad, a.center.y + (Math.random() - 0.5) * 2.5, a.center.z + Math.sin(ang) * rad);
            _tmp.copy(a.center).sub(p).normalize().multiplyScalar(6 + Math.random() * 4);
            ctx.effects.burst(p, Math.random() < 0.5 ? 0xb46bff : 0x6fe6ff, {
              count: 1,
              speed: 1,
              size: 0.2,
              life: 0.5,
              gravity: 0,
              drag: 0.1,
              direction: _tmp,
            });
          }
          const core = a.mesh?.children.find((c) => c instanceof THREE.Mesh && (c.geometry as THREE.BufferGeometry).type === 'SphereGeometry');
          if (core) core.scale.setScalar(1 + Math.sin(time * 12) * 0.18);
          break;
        }
        case 'armor': {
          if (!owner || !a.plates) break;
          const t = time - a.started;
          for (const plate of a.plates) {
            if (!plate.alive) continue;
            const ang = plate.angle + t * 2.1;
            plate.mesh.position.set(
              owner.position.x + Math.cos(ang) * 1.55,
              owner.position.y + 1.25 + Math.sin(t * 3 + plate.angle) * 0.22,
              owner.position.z + Math.sin(ang) * 1.55,
            );
            plate.mesh.rotation.y = -ang + Math.PI / 2;
            plate.mesh.rotation.z = Math.sin(t * 3 + plate.angle) * 0.25;
          }
          if (a.pulseTimer <= 0) {
            a.pulseTimer = 0.45;
            ctx.effects.ring(owner.position.clone().add(new THREE.Vector3(0, 0.15, 0)), 0xffa42e, 2.2, 0.4);
          }
          break;
        }
        case 'polarity': {
          if (a.mesh) a.mesh.rotation.y += dt * 0.6;
          if (a.tickTimer <= 0) {
            a.tickTimer = 0.05;
            for (const obj of ctx.magnets.objects) {
              if (obj.spec.fixed || obj.broken) continue;
              const d = Math.hypot(obj.position.x - a.center.x, obj.position.z - a.center.z);
              if (d < a.radius && obj.position.y < a.center.y + 14) {
                obj.body.applyImpulse({ x: 0, y: obj.mass * 26 * 1.15 * dt, z: 0 }, true);
                const av = obj.body.angvel();
                obj.body.setAngvel({ x: av.x * 0.985, y: av.y + 0.4 * dt, z: av.z * 0.985 }, true);
              }
            }
          }
          if (Math.random() < dt * 26) {
            const ang = Math.random() * Math.PI * 2;
            const rad = Math.random() * a.radius;
            const p = new THREE.Vector3(a.center.x + Math.cos(ang) * rad, a.center.y + Math.random() * 0.5, a.center.z + Math.sin(ang) * rad);
            ctx.effects.burst(p, 0xffe14d, { count: 1, speed: 3, size: 0.14, life: 0.7, gravity: 4, drag: 0.5, direction: new THREE.Vector3(0, 1, 0) });
          }
          if (a.pulseTimer <= 0) {
            a.pulseTimer = 0.9;
            ctx.effects.ring(a.center.clone(), 0xffe14d, a.radius * 1.5, 0.8);
          }
          break;
        }
        case 'network': {
          if (a.nodes) {
            for (let n = 0; n < a.nodes.length; n++) {
              const p1 = a.nodes[n];
              const p2 = a.nodes[(n + 1) % a.nodes.length];
              const pulse = 0.6 + Math.sin(time * 5 + n) * 0.4;
              ctx.effects.beam(p1.clone().add(new THREE.Vector3(0, 1.1, 0)), p2.clone().add(new THREE.Vector3(0, 1.1, 0)), 0x2fe6ff, 0.03 + pulse * 0.03, 0.06);
              if (Math.random() < dt * 16) {
                const p = p1.clone().lerp(p2, Math.random());
                p.y += 1.1;
                ctx.effects.burst(p, 0x9bf6ff, { count: 1, speed: 1, size: 0.12, life: 0.4, gravity: 0.6 });
              }
            }
            if (owner) {
              for (const n of a.nodes) {
                const d = Math.hypot(owner.position.x - n.x, owner.position.z - n.z);
                if (d <= a.radius && owner.energy < MAGNET.maxEnergy) {
                  owner.energy = Math.min(MAGNET.maxEnergy, owner.energy + 10 * dt);
                }
              }
            }
          }
          break;
        }
        case 'overdrive': {
          if (owner) {
            const t = time - a.started;
            for (let k = 0; k < 2; k++) {
              const ang = t * 6 + k * Math.PI;
              const p = new THREE.Vector3(
                owner.position.x + Math.cos(ang) * 0.9,
                owner.position.y + 0.6 + ((t * 2.2 + k) % 1) * 1.2,
                owner.position.z + Math.sin(ang) * 0.9,
              );
              ctx.effects.burst(p, k === 0 ? 0xff6b2e : 0xffd27a, { count: 1, speed: 1.5, size: 0.16, life: 0.4, gravity: 3, drag: 0.5, direction: new THREE.Vector3(0, 1, 0) });
            }
            if (a.pulseTimer <= 0) {
              a.pulseTimer = 0.5;
              ctx.effects.ring(owner.position.clone().add(new THREE.Vector3(0, 0.1, 0)), 0xff6b2e, 2.4, 0.4);
            }
          }
          break;
        }
        default:
          break;
      }
    }
  }

  /** Clean up states tied to a player (respawn / removal). */
  onPlayerRespawn(player: Player): void {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const a = this.active[i];
      if (a.playerId !== player.id) continue;
      if (a.id === 'armor' || a.id === 'overdrive' || a.id === 'dome' || a.id === 'well' || a.id === 'network') {
        this.disposeAbility(a);
        this.active.splice(i, 1);
      }
    }
  }

  clear(): void {
    for (const a of this.active) this.disposeAbility(a);
    this.active = [];
  }

  dispose(): void {
    this.clear();
    this.domeTex.dispose();
    this.plateGeo.dispose();
  }
}

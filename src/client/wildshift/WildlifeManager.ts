// ---------------------------------------------------------------------------
// MAGNET BREAK: WILDSHIFT — wildlife
//
// Procedural creatures with distinct silhouettes per species, simple
// ecological AI (wander / graze / flee / hunt / pack) and distance LOD:
// only creatures near the player simulate; far ones sleep.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import type { WildCreature } from '../../shared/wildshift';
import { heightAt, slopeAt } from './VaeloraWorld';
import type { AudioManager } from '../audio/AudioManager';
import type { Effects } from '../rendering/Effects';

type CState = 'idle' | 'wander' | 'graze' | 'flee' | 'hunt' | 'rest' | 'dead';

interface CreatureInst {
  def: WildCreature;
  group: THREE.Group;
  body: THREE.Mesh;
  head: THREE.Mesh;
  legs: THREE.Mesh[];
  tail: THREE.Mesh | null;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  yaw: number;
  state: CState;
  stateT: number;
  hp: number;
  alive: boolean;
  home: THREE.Vector3;
  target: THREE.Vector3;
  animT: number;
  fleeDir: THREE.Vector3;
  hitFlash: number;
  herd: CreatureInst[];
}

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();

const matCache = new Map<number, THREE.MeshStandardMaterial>();
const matFor = (color: number, glow = 0): THREE.MeshStandardMaterial => {
  const key = color * 2 + (glow ? 1 : 0);
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.85,
      emissive: glow || 0x000000,
      emissiveIntensity: glow ? 0.8 : 0,
    });
    matCache.set(key, m);
  }
  return m;
};

/** Deterministic per-species silhouette seed (stable across spawns). */
const speciesSeed = (id: string): number => {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
};

/** Deterministic per-index jitter in [0,1) for spawn placement. */
const hash01 = (n: number): number => {
  const s = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
};

/** Build a creature model: body + head + legs (+wings/horns/shell/tail). */
function buildModel(def: WildCreature): { group: THREE.Group; body: THREE.Mesh; head: THREE.Mesh; legs: THREE.Mesh[]; tail: THREE.Mesh | null } {
  const g = new THREE.Group();
  const s = def.size;
  const seed = speciesSeed(def.id);
  const bodyMat = matFor(def.color, def.glow);
  const bellyMat = matFor(def.belly);

  // per-species body plan: proportions vary so silhouettes differ beyond color
  const bulk = 0.85 + seed * 0.45;          // 0.85..1.3 girth
  const longBody = seed > 0.62 ? 1.18 : 1.0; // some species are elongated
  const longLegs = seed > 0.78 ? 1.22 : 1.0;

  const body = new THREE.Mesh(new THREE.SphereGeometry(0.62 * s, 10, 8), bodyMat);
  body.scale.set(1.35 * bulk * longBody, 0.85 * bulk, 0.95 * bulk);
  body.position.y = 0.72 * s * Math.min(1.2, longLegs);
  body.castShadow = true;
  g.add(body);

  const belly = new THREE.Mesh(new THREE.SphereGeometry(0.5 * s, 8, 6), bellyMat);
  belly.scale.set(1.2 * bulk * longBody, 0.6 * bulk, 0.8 * bulk);
  belly.position.set(0, 0.6 * s * Math.min(1.2, longLegs), 0.18 * s);
  g.add(belly);

  // necked species (seed 0.3..0.62): head rides a short neck forward
  const necked = seed > 0.3 && seed <= 0.62 && !def.wings;
  const neckLen = necked ? 0.34 * s : 0;
  if (necked) {
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.09 * s, 0.13 * s, neckLen, 6), bodyMat);
    neck.position.set(0, 0.92 * s, -0.82 * s);
    neck.rotation.x = -0.9;
    g.add(neck);
  }

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.34 * s, 8, 6), bodyMat);
  head.scale.setScalar(necked ? 0.9 : 0.95 + seed * 0.2);
  head.position.set(0, (necked ? 1.12 : 0.95) * s, -0.72 * s - neckLen * 0.6);
  head.castShadow = true;
  g.add(head);

  // eyes — protruding eyeballs with pupils; hostile species get burning orbs
  const eyeMat = new THREE.MeshBasicMaterial({ color: def.hostile ? 0xff6050 : 0x222c38 });
  const pupilMat = new THREE.MeshBasicMaterial({ color: 0x05070a });
  const eyeR = (def.hostile ? 0.065 : 0.055) * s;
  for (const sx of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(eyeR, 7, 6), eyeMat);
    eye.position.set(sx * 0.17 * s, 0.1 * s, -0.3 * s);
    head.add(eye);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(eyeR * 0.45, 5, 4), pupilMat);
    pupil.position.set(sx * 0.17 * s, 0.1 * s, -0.345 * s);
    head.add(pupil);
    if (def.hostile) {
      const glowRing = new THREE.Mesh(
        new THREE.SphereGeometry(eyeR * 1.35, 7, 5),
        new THREE.MeshBasicMaterial({ color: def.glow || 0xff3020, transparent: true, opacity: 0.35 }),
      );
      glowRing.position.copy(eye.position);
      head.add(glowRing);
    }
  }

  // snout + nose for ground creatures — gives the head a readable muzzle
  if ((def.legs ?? 0) > 0 && !def.wings) {
    const snout = new THREE.Mesh(new THREE.SphereGeometry(0.17 * s, 8, 6), bellyMat);
    snout.scale.set(0.85, 0.65, 1.3);
    snout.position.set(0, -0.09 * s, -0.3 * s);
    head.add(snout);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.05 * s, 6, 5), matFor(0x14181e));
    nose.position.set(0, -0.04 * s, -0.44 * s);
    head.add(nose);
  }

  // legs
  const legs: THREE.Mesh[] = [];
  const legGeo = new THREE.CylinderGeometry(0.06 * s, 0.045 * s, 0.6 * s * longLegs, 5);
  const legMat = matFor(def.belly);
  const legCount = def.legs === 0 ? 0 : def.legs;
  for (let i = 0; i < legCount; i++) {
    const leg = new THREE.Mesh(legGeo, legMat);
    const side = i % 2 === 0 ? -1 : 1;
    const row = Math.floor(i / 2);
    leg.position.set(side * 0.42 * s * bulk, 0.3 * s * longLegs, (row - (legCount / 4 - 0.5)) * 0.5 * s * longBody);
    leg.castShadow = true;
    // foot pad childed to the leg so it follows the gait swing
    const foot = new THREE.Mesh(new THREE.SphereGeometry(0.1 * s, 7, 5), legMat);
    foot.scale.set(1, 0.45, 1.5);
    foot.position.set(0, -0.27 * s * longLegs, -0.03 * s);
    foot.castShadow = true;
    leg.add(foot);
    g.add(leg);
    legs.push(leg);
  }
  if (legCount === 0) {
    // legless: hovering blob — add skirt
    const skirt = new THREE.Mesh(new THREE.ConeGeometry(0.55 * s, 0.5 * s, 8), bellyMat);
    skirt.rotation.x = Math.PI;
    skirt.position.y = 0.35 * s;
    g.add(skirt);
  }

  // wings
  if (def.wings) {
    const wingGeo = new THREE.PlaneGeometry(1.5 * s, 0.55 * s);
    const wingMat = new THREE.MeshBasicMaterial({
      color: def.glow ? def.glow : 0x9fd8c8,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    for (const sx of [-1, 1]) {
      const w = new THREE.Mesh(wingGeo, wingMat);
      w.position.set(sx * 0.8 * s, 0.85 * s, 0.1 * s);
      w.rotation.z = sx * -0.3;
      g.add(w);
    }
  }

  // horns / antlers
  if (def.horns) {
    const hornGeo = new THREE.ConeGeometry(0.09 * s, 0.55 * s, 5);
    const hornMat = matFor(0xd8e0e8);
    for (const sx of [-1, 1]) {
      const h1 = new THREE.Mesh(hornGeo, hornMat);
      h1.position.set(sx * 0.18 * s, 0.28 * s, -0.05 * s);
      h1.rotation.x = -0.7;
      h1.rotation.z = sx * -0.25;
      head.add(h1);
      const h2 = new THREE.Mesh(hornGeo, hornMat);
      h2.scale.setScalar(0.6);
      h2.position.set(sx * 0.3 * s, 0.15 * s, 0);
      h2.rotation.x = -0.4;
      h2.rotation.z = sx * -0.6;
      head.add(h2);
    }
  }

  // shell
  if (def.shell) {
    const shell = new THREE.Mesh(
      new THREE.SphereGeometry(0.66 * s, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55),
      matFor(def.color === def.belly ? 0x6a7a5a : def.color, 0),
    );
    shell.position.y = 0.8 * s;
    shell.castShadow = true;
    g.add(shell);
  }

  // tail — quadrupeds get one; length/curve varies per species
  let tail: THREE.Mesh | null = null;
  if (!def.wings && def.size > 0.8) {
    const tailLen = (0.55 + seed * 0.9) * s;
    tail = new THREE.Mesh(new THREE.CylinderGeometry(0.035 * s, 0.085 * s, tailLen, 5), bodyMat);
    tail.position.set(0, 0.75 * s, 0.85 * s * longBody + tailLen * 0.18);
    tail.rotation.x = 1.1 - seed * 0.35;
    tail.rotation.z = (seed - 0.5) * 0.5;
    g.add(tail);
    // tufted tails (seed > 0.7): a second segment reads as a curled tip
    if (seed > 0.7) {
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.09 * s, 6, 5), bellyMat);
      tip.position.set(0, tailLen * 0.32 * Math.sin(0.5), tailLen * 0.34 + 0.85 * s * longBody);
      g.add(tip);
    }
  }

  // shoulder/rump mass — mid-seed species get a pronounced torso hump
  if (!def.shell && !def.wings && seed > 0.35 && seed < 0.8) {
    const hump = new THREE.Mesh(new THREE.SphereGeometry(0.42 * s, 9, 6), bodyMat);
    hump.scale.set(0.95, 0.6, 1.15);
    hump.position.set(0, 0.72 * s * Math.min(1.2, longLegs) + 0.72 * s * bulk, -0.25 * s);
    hump.castShadow = true;
    g.add(hump);
  }

  // dorsal spikes / ear tufts — silhouette accents for a subset of species
  if (!def.wings && !def.horns && !def.shell && seed > 0.55) {
    const spikeGeo = new THREE.ConeGeometry(0.07 * s, 0.3 * s, 5);
    const spikeMat = matFor(def.belly);
    const n = seed > 0.85 ? 3 : 2;
    for (let i = 0; i < n; i++) {
      const sp = new THREE.Mesh(spikeGeo, spikeMat);
      sp.position.set((i - (n - 1) / 2) * 0.3 * s * bulk, (0.95 + i * 0.05) * s * bulk, 0.15 * s);
      sp.rotation.x = -0.35;
      g.add(sp);
    }
  }
  if (!def.wings && !def.horns && seed <= 0.3 && legCount > 0) {
    // ear tufts for small furred-looking species
    const earGeo = new THREE.ConeGeometry(0.07 * s, 0.22 * s, 5);
    const earMat = matFor(def.belly);
    for (const sx of [-1, 1]) {
      const ear = new THREE.Mesh(earGeo, earMat);
      ear.position.set(sx * 0.2 * s, 0.22 * s, -0.08 * s);
      ear.rotation.z = sx * -0.5;
      head.add(ear);
    }
  }

  return { group: g, body, head, legs, tail };
}

const AGGRO_RANGE = 26;
const LOSE_RANGE = 48;
const SIM_RANGE = 130;
const DESPAWN_RANGE = 170;
const MAX_CREATURES = 90;

export class WildlifeManager {
  private creatures: CreatureInst[] = [];
  private scene: THREE.Scene;
  private playerPos: THREE.Vector3;
  private playerAlive = true;
  private playerYaw = 0;
  private time = 0;
  private audio: AudioManager | null = null;
  private effects: Effects | null = null;
  private regionFauna: Map<string, WildCreature[]> = new Map();
  private onCreatureSeen: ((id: string) => void) | null = null;
  private pendingSpawns: { def: WildCreature; pos: THREE.Vector3 }[] = [];

  constructor(scene: THREE.Scene, fauna: WildCreature[], playerPos: THREE.Vector3) {
    this.scene = scene;
    this.playerPos = playerPos;
    for (const d of fauna) {
      const arr = this.regionFauna.get(d.region) ?? [];
      arr.push(d);
      this.regionFauna.set(d.region, arr);
    }
  }

  setCallbacks(audio: AudioManager, effects: Effects, onSeen: (id: string) => void): void {
    this.audio = audio;
    this.effects = effects;
    this.onCreatureSeen = onSeen;
  }

  /** Spawn initial population around a centre (called once world is placed). */
  populate(centers: { region: string; x: number; z: number; radius: number }[]): void {
    const byRegion = new Map<string, WildCreature[]>();
    for (const [k, v] of this.regionFauna) byRegion.set(k, v);
    for (const c of centers) {
      const fauna = byRegion.get(c.region) ?? [];
      if (!fauna.length) continue;
      // weighted species roster for this region
      const roster: WildCreature[] = [];
      for (const def of fauna) {
        const n = def.size > 1.8 ? 3 : def.size > 1.2 ? 5 : 7;
        for (let i = 0; i < n; i++) roster.push(def);
      }
      const total = roster.length;
      // golden-angle spiral + jitter: even coverage instead of random clumping
      const GA = Math.PI * (3 - Math.sqrt(5));
      for (let i = 0; i < total; i++) {
        const def = roster[i];
        const t = (i + 0.5) / total;
        const a = i * GA + (hash01(i * 7 + c.x) - 0.5) * 0.5;
        const d = Math.sqrt(t) * c.radius * 0.85 * (0.85 + hash01(i * 13 + c.z) * 0.3);
        const x = c.x + Math.cos(a) * d;
        const z = c.z + Math.sin(a) * d;
        const h = heightAt(x, z);
        if (h < 2 || h > 200) continue;
        this.pendingSpawns.push({ def, pos: new THREE.Vector3(x, h, z) });
      }
    }
    // cap
    if (this.pendingSpawns.length > MAX_CREATURES) {
      this.pendingSpawns.length = MAX_CREATURES;
    }
  }

  private spawnOne(p: { def: WildCreature; pos: THREE.Vector3 }): void {
    const model = buildModel(p.def);
    model.group.position.copy(p.pos);
    this.scene.add(model.group);
    const legsPhase = Math.random() * Math.PI * 2;
    void legsPhase;
    this.creatures.push({
      def: p.def,
      group: model.group,
      body: model.body,
      head: model.head,
      legs: model.legs,
      tail: model.tail,
      pos: p.pos.clone(),
      vel: new THREE.Vector3(),
      yaw: Math.random() * Math.PI * 2,
      state: 'wander',
      stateT: Math.random() * 4,
      hp: p.def.hp,
      alive: true,
      home: p.pos.clone(),
      target: p.pos.clone(),
      animT: Math.random() * 10,
      fleeDir: new THREE.Vector3(),
      hitFlash: 0,
      herd: [],
    });
    this.onCreatureSeen?.(p.def.id);
  }

  get all(): readonly CreatureInst[] {
    return this.creatures;
  }

  /** Damage a creature; returns true if killed. */
  damage(c: CreatureInst, amount: number): boolean {
    if (!c.alive) return false;
    c.hp -= amount;
    c.hitFlash = 0.15;
    if (c.hp <= 0) {
      c.alive = false;
      c.state = 'dead';
      // death flop
      c.group.rotation.z = Math.PI / 2;
      c.group.position.y = c.pos.y + 0.4;
      this.effects?.burst(c.pos.clone().add(_v.set(0, 0.8, 0)), c.def.glow || 0xffffff, {
        count: 14, speed: 5, size: 0.14, life: 0.5,
      });
      this.audio?.kill();
      return true;
    }
    // fight back or flee
    if (c.def.hostile) {
      c.state = 'hunt';
      c.stateT = 6;
    } else {
      c.state = 'flee';
      c.stateT = 4;
      _v.copy(c.pos).sub(this.playerPos).setY(0).normalize();
      c.fleeDir.copy(_v);
    }
    return false;
  }

  nearestHostile(maxDist: number): CreatureInst | null {
    let best: CreatureInst | null = null;
    let bd = maxDist;
    for (const c of this.creatures) {
      if (!c.alive || !c.def.hostile) continue;
      const d = c.pos.distanceTo(this.playerPos);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    return best;
  }

  update(dt: number, playerPos: THREE.Vector3, playerAlive: boolean, isNight: boolean, windX: number, windZ: number): void {
    this.time += dt;
    this.playerPos = playerPos;
    this.playerAlive = playerAlive;

    // drain pending spawns near player
    if (this.pendingSpawns.length && this.creatures.length < MAX_CREATURES) {
      const keep: typeof this.pendingSpawns = [];
      for (const p of this.pendingSpawns) {
        if (this.creatures.length >= MAX_CREATURES) {
          keep.push(p);
          continue;
        }
        const d = p.pos.distanceTo(playerPos);
        if (d < SIM_RANGE * 1.4) this.spawnOne(p);
        else keep.push(p);
      }
      this.pendingSpawns = keep;
    }

    const night = isNight;
    for (let i = this.creatures.length - 1; i >= 0; i--) {
      const c = this.creatures[i];
      const d = c.pos.distanceTo(playerPos);

      // despawn far creatures (and far pending ones handled above)
      if (d > DESPAWN_RANGE && c.state !== 'hunt') {
        this.scene.remove(c.group);
        this.creatures.splice(i, 1);
        continue;
      }
      if (!c.alive) continue;
      // activity gating: night-only species sleep by day and vice versa
      const active = c.def.active === 2 || (c.def.active === 1 ? night : !night);
      if (!active || d > SIM_RANGE) {
        // frozen far LOD: skip sim, keep visible
        continue;
      }

      this.simCreature(c, dt, windX, windZ);
    }
  }

  private simCreature(c: CreatureInst, dt: number, windX: number, windZ: number): void {
    c.stateT -= dt;
    c.animT += dt;
    c.hitFlash = Math.max(0, c.hitFlash - dt);

    const distP = c.pos.distanceTo(this.playerPos);
    const def = c.def;

    // --- perception ---
    if (c.state !== 'hunt' && c.state !== 'flee' && this.playerAlive && distP < AGGRO_RANGE) {
      if (def.hostile) {
        c.state = 'hunt';
        c.stateT = 8;
      } else if (distP < 9) {
        c.state = 'flee';
        c.stateT = 3;
        _v.copy(c.pos).sub(this.playerPos).setY(0).normalize();
        c.fleeDir.copy(_v);
      } else if (Math.random() < dt * 0.4) {
        c.state = 'alert' as CState;
        void 0;
      }
    }
    if (c.state === 'hunt' && distP > LOSE_RANGE) {
      c.state = 'return' as CState;
      c.stateT = 5;
      void 0;
    }

    // --- behaviour ---
    let speed = def.speed * 0.4;
    switch (c.state) {
      case 'wander': {
        speed = def.speed * 0.45;
        if (c.stateT <= 0 || c.pos.distanceTo(c.target) < 2) {
          c.stateT = 3 + Math.random() * 6;
          const a = Math.random() * Math.PI * 2;
          const r = 10 + Math.random() * 40;
          c.target.set(c.home.x + Math.cos(a) * r, 0, c.home.z + Math.sin(a) * r);
          if (def.behavior === 'graze') c.state = 'graze';
        }
        break;
      }
      case 'graze': {
        speed = def.speed * 0.15;
        if (c.stateT <= 0) {
          c.stateT = 2 + Math.random() * 5;
          if (Math.random() < 0.5) c.state = 'wander';
        }
        break;
      }
      case 'rest': {
        speed = 0;
        if (c.stateT <= 0) c.state = 'wander';
        break;
      }
      case 'flee': {
        speed = def.speed;
        _v.copy(c.fleeDir);
        // flee away from player, add wander jitter
        _v.x += (Math.random() - 0.5) * 0.6;
        _v.z += (Math.random() - 0.5) * 0.6;
        _v.normalize();
        c.target.copy(c.pos).addScaledVector(_v, 30);
        if (c.stateT <= 0 || distP > LOSE_RANGE) {
          c.state = 'wander';
          c.stateT = 2;
        }
        break;
      }
      case 'hunt': {
        speed = def.speed;
        if (this.playerAlive) {
          c.target.copy(this.playerPos);
          // attack when close
          if (distP < 2.4 * def.size + 0.8) {
            // lunge damage handled by session via proximity check
          }
        } else {
          c.state = 'wander';
        }
        if (c.stateT <= 0) {
          c.state = 'wander';
          c.stateT = 2;
        }
        break;
      }
      default:
        c.state = 'wander';
    }

    // predators also hunt each other occasionally (pack) — skip for scope

    // --- steering ---
    _v.subVectors(c.target, c.pos);
    _v.y = 0;
    const td = _v.length();
    if (td > 0.5) {
      _v.divideScalar(td);
      // avoid steep slopes
      const aheadX = c.pos.x + _v.x * 4;
      const aheadZ = c.pos.z + _v.z * 4;
      if (slopeAt(aheadX, aheadZ) > 0.55) {
        _v2.set(-_v.z, 0, _v.x);
        _v.addScaledVector(_v2, _v2.dot(_v2) > 0 ? (Math.random() - 0.5) * 2 : 0);
        _v.normalize();
      }
      c.vel.x += (_v.x * speed - c.vel.x) * Math.min(1, dt * 4);
      c.vel.z += (_v.z * speed - c.vel.z) * Math.min(1, dt * 4);
    } else {
      c.vel.x *= 1 - Math.min(1, dt * 3);
      c.vel.z *= 1 - Math.min(1, dt * 3);
    }
    // wind drift for fliers
    if (def.wings) {
      c.vel.x += windX * dt * 2;
      c.vel.z += windZ * dt * 2;
    }

    c.pos.x += c.vel.x * dt;
    c.pos.z += c.vel.z * dt;
    // stay near home
    _v2.subVectors(c.pos, c.home);
    _v2.y = 0;
    if (_v2.length() > 120) {
      c.target.copy(c.home);
      c.state = 'wander';
    }
    const h = heightAt(c.pos.x, c.pos.z);
    const targetY = def.wings ? h + 2.5 + Math.sin(c.animT * 0.7) * 1.5 : h;
    c.pos.y += (targetY - c.pos.y) * Math.min(1, dt * 6);

    // face movement
    const sp = Math.hypot(c.vel.x, c.vel.z);
    if (sp > 0.4) {
      const want = Math.atan2(-c.vel.x, -c.vel.z);
      let dy = want - c.yaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      c.yaw += dy * Math.min(1, dt * 8);
    }

    // --- visuals ---
    c.group.position.copy(c.pos);
    c.group.rotation.y = c.yaw;
    // leg animation
    const swing = Math.sin(c.animT * (4 + sp)) * Math.min(1, sp / 3) * 0.5;
    c.legs.forEach((leg, i) => {
      leg.rotation.x = (i % 2 === 0 ? swing : -swing) * (c.state === 'graze' ? 0.2 : 1);
    });
    if (c.tail) c.tail.rotation.z = Math.sin(c.animT * 3) * 0.3;
    // graze: head down
    c.head.position.y = (c.state === 'graze' ? 0.55 : 0.95) * def.size;
    // hit flash
    c.body.material = c.hitFlash > 0
      ? matFor(0xffffff)
      : matFor(def.color, def.glow);
  }

  /** Attack check: hostile creatures in range damage the player. */
  attackPlayer(dt: number): number {
    let dmg = 0;
    for (const c of this.creatures) {
      if (!c.alive || c.state !== 'hunt' || !c.def.hostile) continue;
      const d = c.pos.distanceTo(this.playerPos);
      if (d < 2.2 * c.def.size + 0.6) {
        dmg += c.def.dmg * dt * 0.55; // dps while in contact
      }
    }
    return dmg;
  }

  dispose(): void {
    for (const c of this.creatures) this.scene.remove(c.group);
    this.creatures = [];
    this.pendingSpawns = [];
    matCache.forEach((m) => m.dispose());
    matCache.clear();
  }
}

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { ConnectPoint, MagObjectSpec, MagObjectType, WeightClass } from '../../shared/types';
import { MAGNET } from '../../shared/constants';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { dkBolt, dkSeam } from '../rendering/DetailKit';

// shared detail materials — module singletons, never disposed per-object
let _magDark: THREE.MeshStandardMaterial | null = null;
let _magSteel: THREE.MeshStandardMaterial | null = null;
const magDarkMat = (): THREE.MeshStandardMaterial =>
  (_magDark ??= new THREE.MeshStandardMaterial({ color: 0x272f3a, metalness: 0.82, roughness: 0.48 }));
const magSteelMat = (): THREE.MeshStandardMaterial =>
  (_magSteel ??= new THREE.MeshStandardMaterial({ color: 0x9fb2c4, metalness: 0.9, roughness: 0.3 }));

const WEIGHT_COLORS: Record<WeightClass, number> = {
  light: 0x8fe9ff,
  medium: 0x6fb6ff,
  heavy: 0xb08cff,
};

const WEIGHT_EMISSIVE: Record<WeightClass, number> = {
  light: 0x22c8e6,
  medium: 0x2f7fe6,
  heavy: 0x7a4cff,
};

const TYPE_BASE_COLOR: Record<MagObjectType, number> = {
  crate: 0x6b8aa6,
  plate: 0x9fb6c8,
  platform: 0x51697e,
  debris: 0x7c93a8,
  panel: 0x8ad8e8,
  core: 0xffd76a,
  beam: 0x5d7288,
  dome: 0x57708a,
};

export class MagneticObject {
  id: number;
  spec: MagObjectSpec;
  type: MagObjectType;
  weight: WeightClass;
  mass: number;
  response: number;
  label: string;
  breakable: boolean;
  hp: number;
  maxHp: number;
  broken = false;
  brokenUntil = 0;

  mesh: THREE.Group;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;

  homePos: THREE.Vector3;
  homeQuat: THREE.Quaternion;

  anchoredUntil = 0;
  isAnchored = false;
  anchoredByCombine = false;
  combinedPoint: ConnectPoint | null = null;
  highlight = 0;
  targetHighlight = 0;
  lastMovedBy: number | null = null;
  /** Player id that most recently damaged this object (objective scoring). */
  lastHitBy: number | null = null;
  lastHitTime = -99;
  lastPos = new THREE.Vector3();
  distanceAccum = 0;

  private bodyMesh: THREE.Mesh;
  private edgeLines: THREE.LineSegments;
  private material: THREE.MeshStandardMaterial;
  private edgeMaterial: THREE.LineBasicMaterial;
  private baseEmissiveColor: THREE.Color;
  private baseEmissiveIntensity: number;
  private baseY: number;

  constructor(id: number, spec: MagObjectSpec, scene: THREE.Scene, physics: PhysicsWorld) {
    this.id = id;
    this.spec = spec;
    this.type = spec.type;
    this.weight = spec.weight;
    this.mass = spec.mass ?? MAGNET.mass[spec.weight] * (spec.half[0] * spec.half[1] * spec.half[2] * 8 > 6 ? 1.6 : 1);
    this.response = spec.response ?? MAGNET.response[spec.weight];
    this.label = spec.label ?? spec.type.toUpperCase();
    this.breakable = spec.breakable ?? false;
    this.hp = spec.hp ?? 60;
    this.maxHp = this.hp;

    this.homePos = new THREE.Vector3(...spec.position);
    const rotY = spec.rotationY ?? 0;
    this.homeQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0));
    this.lastPos.copy(this.homePos);
    this.baseY = spec.position[1];

    this.mesh = new THREE.Group();
    this.mesh.position.copy(this.homePos);
    this.mesh.quaternion.copy(this.homeQuat);

    const baseColor = spec.color ?? TYPE_BASE_COLOR[spec.type];
    this.material = new THREE.MeshStandardMaterial({
      color: baseColor,
      metalness: 0.86,
      roughness: this.type === 'core' ? 0.22 : 0.34,
      emissive: WEIGHT_EMISSIVE[spec.weight],
      emissiveIntensity: this.type === 'core' ? 0.85 : 0.16,
    });
    this.baseEmissiveColor = this.material.emissive.clone();
    this.baseEmissiveIntensity = this.material.emissiveIntensity;

    let geometry: THREE.BufferGeometry;
    if (spec.type === 'core') {
      geometry = new THREE.IcosahedronGeometry(spec.half[0], 2);
    } else {
      geometry = new RoundedBoxGeometry(
        spec.half[0] * 2,
        spec.half[1] * 2,
        spec.half[2] * 2,
        2,
        Math.min(0.09, Math.min(spec.half[0], spec.half[1], spec.half[2]) * 0.45),
      );
    }
    this.bodyMesh = new THREE.Mesh(geometry, this.material);
    this.bodyMesh.castShadow = true;
    this.bodyMesh.receiveShadow = true;
    this.mesh.add(this.bodyMesh);

    const edgeColor = WEIGHT_COLORS[spec.weight];
    this.edgeMaterial = new THREE.LineBasicMaterial({
      color: this.type === 'core' ? 0xfff3b0 : edgeColor,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.edgeLines = new THREE.LineSegments(
      spec.type === 'core' ? new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(spec.half[0] * 1.005, 1)) : new THREE.EdgesGeometry(geometry),
      this.edgeMaterial,
    );
    this.mesh.add(this.edgeLines);
    this.addTypeDetails();

    // Magnetic affordance marker (small glowing caps on the largest faces).
    if (spec.type === 'crate' || spec.type === 'platform' || spec.type === 'plate') {
      const markerMat = new THREE.MeshBasicMaterial({
        color: edgeColor,
        transparent: true,
        opacity: 0.75,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const top = new THREE.Mesh(new THREE.RingGeometry(0.11, 0.17, 16), markerMat);
      top.rotation.x = -Math.PI / 2;
      top.position.y = spec.half[1] + 0.012;
      this.mesh.add(top);
      const bar = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.06), markerMat);
      bar.rotation.x = -Math.PI / 2;
      bar.position.y = spec.half[1] + 0.012;
      this.mesh.add(bar);
    }

    scene.add(this.mesh);

    let handle;
    if (spec.type === 'core') {
      handle = physics.createDynamicBall(
        spec.position[0],
        spec.position[1],
        spec.position[2],
        spec.half[0],
        this.mass,
        0.86,
        0.12,
      );
    } else {
      handle = physics.createDynamicBox(
        spec.position[0],
        spec.position[1],
        spec.position[2],
        spec.half[0],
        spec.half[1],
        spec.half[2],
        this.mass,
        rotY,
        0.72,
        0.12,
      );
    }
    this.body = handle.body;
    this.collider = handle.collider;
    if (spec.fixed) {
      this.body.setBodyType(RAPIER.RigidBodyType.Fixed, true);
      this.body.userData = { fixedHome: true };
    }
  }

  /**
   * Type-specific hard-surface dressing, scaled to the object's half extents.
   * Children of `mesh` so they inherit the physics-driven transform.
   */
  private addTypeDetails(): void {
    if (this.type === 'core') return;
    const [hx, hy, hz] = this.spec.half;
    const minH = Math.min(hx, hy, hz);
    const dark = magDarkMat();
    const steel = magSteelMat();
    const clampN = (v: number, lo: number, hi: number): number => THREE.MathUtils.clamp(v, lo, hi);
    const boltR = clampN(minH * 0.055, 0.005, 0.022);
    const bx = (w: number, h: number, d: number, x: number, y: number, z: number): THREE.Mesh => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), dark);
      m.position.set(x, y, z);
      this.mesh.add(m);
      return m;
    };
    const bolt = (x: number, y: number, z: number, axis: 'x' | 'y' | 'z'): void => {
      const g = dkBolt(steel, dark, boltR, x, y, z, axis);
      this.mesh.add(g);
    };

    switch (this.type) {
      case 'crate': {
        // corner brackets + two strap bands + face bolts
        const cw = clampN(minH * 0.14, 0.012, 0.05);
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          bx(cw, hy * 2, cw, sx * (hx - cw * 0.4), 0, sz * (hz - cw * 0.4));
        }
        for (const sy of [-hy * 0.42, hy * 0.42]) {
          bx(hx * 2 + 0.012, clampN(hy * 0.34, 0.02, 0.09), hz * 2 + 0.012, 0, sy, 0);
        }
        for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
          bolt(sx * hx * 0.62, sy * hy * 0.62, hz + 0.004, 'z');
        }
        break;
      }
      case 'plate': {
        // raised rim frame + centre bolt circle on the top face
        const ft = clampN(minH * 0.06, 0.008, 0.03);
        bx(hx * 2, ft, hz * 2, 0, hy + ft * 0.4, 0);
        const n = 6;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2;
          bolt(Math.cos(a) * hx * 0.72, hy + ft * 0.5, Math.sin(a) * hz * 0.72, 'y');
        }
        break;
      }
      case 'platform': {
        // edge trim band + underside ribs + top corner bolts
        bx(hx * 2 + 0.015, clampN(hy * 0.4, 0.015, 0.06), hz * 2 + 0.015, 0, hy * 0.72, 0);
        bx(hx * 2 + 0.015, clampN(hy * 0.4, 0.015, 0.06), hz * 2 + 0.015, 0, -hy * 0.72, 0);
        const rib = clampN(minH * 0.07, 0.01, 0.035);
        const nr = Math.max(2, Math.round(hx / Math.max(hz, 0.001)) + 1);
        for (let i = 0; i < nr; i++) {
          const x = -hx * 0.6 + (i / Math.max(1, nr - 1)) * hx * 1.2;
          bx(rib, hy * 0.9, hz * 1.4, x, 0, 0);
        }
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          bolt(sx * hx * 0.8, hy + 0.004, sz * hz * 0.8, 'y');
        }
        break;
      }
      case 'panel': {
        // recessed face plate + hinge-side bolts
        const fp = Math.min(hx, hz) * 0.72;
        const pd = clampN(minH * 0.05, 0.008, 0.025);
        const pz = hz + 0.004 + pd;
        bx(fp * 2, hy * 1.5, pd, 0, 0, hz + 0.004 + pd / 2);
        for (const sy of [-1, 1]) {
          bolt(-hx * 0.55, sy * hy * 0.55, pz + 0.002, 'z');
          bolt(hx * 0.55, sy * hy * 0.55, pz + 0.002, 'z');
        }
        break;
      }
      case 'beam': {
        // end collars + mid ring
        const ex = clampN(minH * 0.16, 0.01, 0.05);
        bx(ex, hy * 2.1, hz * 2.1, -hx + ex * 0.4, 0, 0);
        bx(ex, hy * 2.1, hz * 2.1, hx - ex * 0.4, 0, 0);
        bx(clampN(hx * 0.12, 0.02, 0.1), hy * 2.15, hz * 2.15, 0, 0, 0);
        break;
      }
      case 'dome': {
        // equator band
        bx(hx * 2 + 0.01, clampN(hy * 0.3, 0.015, 0.06), hz * 2 + 0.01, 0, 0, 0);
        break;
      }
      default:
        break; // debris stays raw
    }
    // horizontal seam groove on the front face for boxy types
    if (this.type === 'crate' || this.type === 'platform' || this.type === 'panel') {
      const frontZ = this.type === 'panel'
        ? hz + 0.004 + clampN(minH * 0.05, 0.008, 0.025) + 0.001
        : hz + 0.004;
      const seam = dkSeam(dark, Math.min(hx, hz) * 1.4, 'x', 0, 0, frontZ);
      this.mesh.add(seam);
    }
  }

  get position(): THREE.Vector3 {
    return this.mesh.position;
  }

  get speed(): number {
    const v = this.body.linvel();
    return Math.hypot(v.x, v.y, v.z);
  }

  setHighlight(v: number): void {
    this.targetHighlight = v;
  }

  updateVisual(dt: number): void {
    this.highlight = THREE.MathUtils.lerp(this.highlight, this.targetHighlight, 1 - Math.exp(-dt * 16));
    this.material.emissive.copy(this.baseEmissiveColor);
    if (this.type === 'core') {
      this.material.emissiveIntensity = this.baseEmissiveIntensity + Math.sin(performance.now() * 0.004) * 0.25 + this.highlight * 1.5;
      this.edgeLines.scale.setScalar(1.02 + Math.sin(performance.now() * 0.003) * 0.02);
    } else {
      this.material.emissiveIntensity = this.baseEmissiveIntensity + this.highlight * 1.4;
      this.edgeMaterial.opacity = 0.38 + this.highlight * 0.62;
    }
    if (this.isAnchored) {
      const pulse = 0.5 + Math.sin(performance.now() * 0.008) * 0.5;
      this.edgeMaterial.opacity = 0.55 + pulse * 0.45;
    }
    if (!this.broken) {
      const t = this.body.translation();
      const r = this.body.rotation();
      this.mesh.position.set(t.x, t.y, t.z);
      this.mesh.quaternion.set(r.x, r.y, r.z, r.w);
    }
  }

  setAnchored(on: boolean): void {
    if (this.spec.fixed || this.broken) return;
    this.isAnchored = on;
    if (on) {
      this.body.setBodyType(RAPIER.RigidBodyType.Fixed, true);
      this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    } else {
      this.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    }
  }

  breakPanel(now: number): void {
    if (!this.breakable || this.broken) return;
    this.broken = true;
    this.brokenUntil = now + 12;
    this.mesh.visible = false;
    if (this.isAnchored) this.setAnchored(false);
    this.body.setEnabled(false);
  }

  restore(): void {
    if (!this.broken) return;
    this.broken = false;
    this.hp = this.maxHp;
    this.mesh.visible = true;
    this.body.setEnabled(true);
    this.reset();
  }

  damage(amount: number, now: number, byId?: number | null): boolean {
    if (!this.breakable || this.broken) return false;
    this.hp -= amount;
    if (byId != null) {
      this.lastHitBy = byId;
      this.lastHitTime = now;
    }
    if (this.hp <= 0) {
      this.breakPanel(now);
      return true;
    }
    return false;
  }

  reset(): void {
    if (this.spec.fixed) return;
    if (this.isAnchored) this.setAnchored(false);
    if (this.broken) {
      this.broken = false;
      this.hp = this.maxHp;
      this.mesh.visible = true;
      this.body.setEnabled(true);
    }
    this.body.setTranslation({ x: this.homePos.x, y: this.homePos.y, z: this.homePos.z }, true);
    this.body.setRotation({ x: this.homeQuat.x, y: this.homeQuat.y, z: this.homeQuat.z, w: this.homeQuat.w }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.lastPos.copy(this.homePos);
    this.anchoredUntil = 0;
    this.isAnchored = false;
    if (this.anchoredByCombine && this.combinedPoint) this.combinedPoint.occupiedBy = null;
    this.anchoredByCombine = false;
    this.combinedPoint = null;
  }

  dispose(scene: THREE.Scene, physics: PhysicsWorld): void {
    scene.remove(this.mesh);
    physics.removeBody(this.body);
    this.bodyMesh.geometry.dispose();
    this.material.dispose();
    this.edgeMaterial.dispose();
    // detail-geometry cleanup (shared cached materials are left alone)
    this.mesh.traverse((o) => {
      if (o instanceof THREE.Mesh && o !== this.bodyMesh) o.geometry.dispose();
    });
  }
}

// ---------------------------------------------------------------------------
// ZERO CURRENT — linear stage course runtime
//
// Owns the physical layer of a StoryMode course: MAG-SWING anchor props,
// boss-arena rings, extraction pads, and route-progress (u) queries.
// Sector activation is zone-based — there are no physical gates.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { MapBuildResult } from '../../shared/types';
import {
  layoutToWorld,
  worldToU,
  type StageLayout,
  type StageSlab,
} from '../../shared/storyLayout';

export class StageCourse {
  readonly layout: StageLayout;
  /** World-space MAG-SWING anchor points (consumed by PlayerMovement). */
  readonly anchorPoints: THREE.Vector3[] = [];
  readonly slabs: StageSlab[];

  private scene: THREE.Scene;
  private physics: PhysicsWorld;
  private bounds: MapBuildResult['bounds'];
  private anchorMeshes: THREE.Mesh[] = [];
  private padMeshes: THREE.Mesh[] = [];
  private disposables: { dispose(): void }[] = [];
  private time = 0;

  constructor(layout: StageLayout, bounds: MapBuildResult['bounds'], scene: THREE.Scene, physics: PhysicsWorld) {
    this.layout = layout;
    this.bounds = bounds;
    this.scene = scene;
    this.physics = physics;
    this.slabs = layout.slabs;

    this.buildAnchors();
    this.buildLandmarks();
  }

  // ------------------------------------------------------------------ build

  private world(p: { x: number; y: number; z: number }): THREE.Vector3 {
    const w = layoutToWorld(this.layout.axis, p, this.bounds);
    return new THREE.Vector3(w.x, p.y, w.z);
  }

  private buildAnchors(): void {
    const geo = new THREE.OctahedronGeometry(0.55);
    for (const slab of this.slabs) {
      for (const a of slab.anchors) {
        const pos = this.world(a);
        this.anchorPoints.push(pos);
        const mat = new THREE.MeshBasicMaterial({
          color: 0x54e0ff,
          transparent: true,
          opacity: 0.9,
          toneMapped: false,
        });
        const m = new THREE.Mesh(geo, mat);
        m.position.copy(pos);
        this.scene.add(m);
        this.anchorMeshes.push(m);
        this.disposables.push(geo, mat);
      }
    }
  }

  /** Convert a route-axis fraction u into a world XZ position (cross = slab v). */
  uToWorld(u: number, v?: number): THREE.Vector3 {
    const vv = v ?? 0.5;
    const b = this.bounds;
    if (this.layout.axis === 'x') {
      return new THREE.Vector3(b.minX + u * (b.maxX - b.minX), 0, b.minZ + vv * (b.maxZ - b.minZ));
    }
    return new THREE.Vector3(b.minX + vv * (b.maxX - b.minX), 0, b.minZ + u * (b.maxZ - b.minZ));
  }

  /** Ground decals: circular boss arena + extraction pad. */
  private buildLandmarks(): void {
    for (const slab of this.slabs) {
      const c = this.slabWorldCenter(this.slabs.indexOf(slab));
      if (slab.kind === 'boss') {
        // wide circular arena ring — reads as "the boss pit"
        const geo = new THREE.RingGeometry(7.5, 8.4, 64);
        const mat = new THREE.MeshBasicMaterial({
          color: 0xff5fd2,
          transparent: true,
          opacity: 0.55,
          side: THREE.DoubleSide,
          depthWrite: false,
          toneMapped: false,
        });
        const m = new THREE.Mesh(geo, mat);
        m.rotation.x = -Math.PI / 2;
        m.position.set(c.x, 0.12, c.z);
        this.scene.add(m);
        this.padMeshes.push(m);
        this.disposables.push(geo, mat);
        // centre sigil
        const cg = new THREE.RingGeometry(0.8, 1.4, 32);
        const cm = new THREE.MeshBasicMaterial({
          color: 0xff5fd2, transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false, toneMapped: false,
        });
        const cmMesh = new THREE.Mesh(cg, cm);
        cmMesh.rotation.x = -Math.PI / 2;
        cmMesh.position.set(c.x, 0.12, c.z);
        this.scene.add(cmMesh);
        this.padMeshes.push(cmMesh);
        this.disposables.push(cg, cm);
      } else if (slab.kind === 'goal') {
        // extraction pad — cyan landing ring
        const geo = new THREE.RingGeometry(3.2, 4.0, 48);
        const mat = new THREE.MeshBasicMaterial({
          color: 0x54e0ff,
          transparent: true,
          opacity: 0.6,
          side: THREE.DoubleSide,
          depthWrite: false,
          toneMapped: false,
        });
        const m = new THREE.Mesh(geo, mat);
        m.rotation.x = -Math.PI / 2;
        m.position.set(c.x, 0.12, c.z);
        this.scene.add(m);
        this.padMeshes.push(m);
        this.disposables.push(geo, mat);
      }
    }
  }

  // ------------------------------------------------------------------ query

  /** Route coordinate (0..1) of a world position. */
  uOf(pos: THREE.Vector3): number {
    return worldToU(this.layout.axis, pos.x, pos.z, this.bounds);
  }

  /** Index of the slab containing route coordinate u (clamped). */
  slabAt(u: number): number {
    for (let i = this.slabs.length - 1; i >= 0; i--) {
      if (u >= this.slabs[i].u0 - 0.001) return i;
    }
    return 0;
  }

  slabWorldCenter(i: number): THREE.Vector3 {
    const s = this.slabs[i];
    const p = this.uToWorld((s.u0 + s.u1) / 2, s.v);
    p.y = 1;
    return p;
  }

  /** Ground-snapped start-of-slab position used for checkpoints. */
  slabStartPos(i: number): THREE.Vector3 {
    const s = this.slabs[i];
    const p = this.uToWorld(s.u0 + 0.03, s.v);
    p.y = 6;
    const hit = this.physics.raycast(p, new THREE.Vector3(0, -1, 0), 14);
    p.y = hit ? hit.point.y + 0.6 : 1;
    return p;
  }

  goalPos(): THREE.Vector3 {
    const g = this.slabs[this.slabs.length - 1];
    const p = this.uToWorld((g.u0 + g.u1) / 2, g.v);
    p.y = 1;
    return p;
  }

  // ------------------------------------------------------------------ tick

  update(dt: number): void {
    this.time += dt;
    // anchor pulse
    const pulse = 0.75 + Math.sin(this.time * 3.2) * 0.25;
    for (const m of this.anchorMeshes) {
      const s = 1 + Math.sin(this.time * 3.2 + m.position.x) * 0.15;
      m.scale.setScalar(s);
      (m.material as THREE.MeshBasicMaterial).opacity = pulse;
    }
    // landmark rings slowly rotate/pulse
    for (let i = 0; i < this.padMeshes.length; i++) {
      const m = this.padMeshes[i];
      m.rotation.z += dt * 0.25;
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.4 + Math.sin(this.time * 2.4 + i) * 0.18;
    }
    void dt;
  }

  dispose(): void {
    for (const m of this.anchorMeshes) m.removeFromParent();
    for (const m of this.padMeshes) m.removeFromParent();
    for (const d of this.disposables) d.dispose();
    this.anchorMeshes = [];
    this.padMeshes = [];
    this.anchorPoints.length = 0;
  }
}

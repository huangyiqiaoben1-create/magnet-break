import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { GoalSpec, MagObjectSpec, MapBuildResult, MapHazard, RailSpec, SpawnPoint, Team } from '../../shared/types';
import { createMaterialLib, type MaterialLib } from '../rendering/Materials';
import type { PhysicsWorld } from '../physics/PhysicsWorld';

export interface MapTheme {
  accent: number;
  sunDir: [number, number, number];
  ambientColor: number;
  sunColor: number;
  fogColor: number;
  fogDensity: number;
  skyTop: number;
  skyBottom: number;
  killY: number;
}

const UPV = new THREE.Vector3(0, 1, 0);

export class MapBuilder {
  root: THREE.Group;
  mats: MaterialLib;
  result: MapBuildResult;
  scene: THREE.Scene;
  physics: PhysicsWorld;
  /** Uniform arena scale. Builders keep authoring in original units; visuals are scaled by root, colliders/results by S. */
  readonly scale: number;
  /**
   * STAGE ELONGATION: anisotropic depth stretch applied in authoring space.
   * Every z coordinate and z-extent passed through the builder helpers is
   * multiplied by this factor (physics colliders included), so maps read
   * "taller" (longer north–south) without distorting round geometry — cylinders
   * and discs keep circular footprints, only their placement stretches.
   * Direct `b.root.add` meshes bypass this; builders must scale those z values
   * by `b.zStretch` themselves.
   */
  zStretch = 1;
  private tempMaterials: (THREE.Material | THREE.Texture)[] = [];

  constructor(scene: THREE.Scene, physics: PhysicsWorld, theme: MapTheme, scale = 1, zStretch = 1) {
    this.scene = scene;
    this.physics = physics;
    this.scale = scale;
    this.zStretch = zStretch;
    this.root = new THREE.Group();
    this.root.name = 'map';
    this.root.scale.setScalar(scale);
    scene.add(this.root);
    this.mats = createMaterialLib(theme.accent);
    this.result = {
      spawns: [],
      respawns: [],
      goals: [],
      coreSpawn: null,
      rails: [],
      anchors: [],
      magnetSpecs: [],
      killY: theme.killY * scale,
      bounds: { minX: -60 * scale, maxX: 60 * scale, minZ: -60 * scale, maxZ: 60 * scale },
      sunDir: theme.sunDir,
      ambientColor: theme.ambientColor,
      sunColor: theme.sunColor,
      fogColor: theme.fogColor,
      fogDensity: theme.fogDensity,
      skyTop: theme.skyTop,
      skyBottom: theme.skyBottom,
      accentColor: theme.accent,
      scale,
    };
  }

  /** Scale-aware static box collider (authoring units → world). */
  staticBox(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, rotY = 0): void {
    const s = this.scale;
    this.physics.addStaticBox(cx * s, cy * s, cz * s * this.zStretch, hx * s, hy * s, hz * s * this.zStretch, rotY);
  }

  /** Scale-aware static cylinder collider (authoring units → world). */
  staticCyl(cx: number, cy: number, cz: number, halfHeight: number, radius: number): void {
    const s = this.scale;
    this.physics.addStaticCylinder(cx * s, cy * s, cz * s * this.zStretch, halfHeight * s, radius * s);
  }

  /** Scale-aware arena bounds for gameplay logic (authoring half extents → world). */
  setBounds(hx: number, hz: number): void {
    const s = this.scale;
    this.result.bounds = { minX: -hx * s, maxX: hx * s, minZ: -hz * s * this.zStretch, maxZ: hz * s * this.zStretch };
  }

  /** Axis-aligned (or Y-rotated) box mesh with optional static collider. y is the centre. */
  box(
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    opts: { rotY?: number; collide?: boolean; cast?: boolean; receive?: boolean; rounded?: number; parent?: THREE.Object3D } = {},
  ): THREE.Mesh {
    const zs = this.zStretch;
    const geo =
      opts.rounded && opts.rounded > 0
        ? new RoundedBoxGeometry(w, h, d * zs, 2, Math.min(opts.rounded, Math.min(w, h, d) * 0.4))
        : new THREE.BoxGeometry(w, h, d * zs);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z * zs);
    if (opts.rotY) mesh.rotation.y = opts.rotY;
    mesh.castShadow = opts.cast ?? true;
    mesh.receiveShadow = opts.receive ?? true;
    mesh.userData.mbStatic = true;
    (opts.parent ?? this.root).add(mesh);
    if (opts.collide !== false) {
      const s = this.scale;
      this.physics.addStaticBox(x * s, y * s, z * s * zs, (w / 2) * s, (h / 2) * s, (d / 2) * s * zs, opts.rotY ?? 0);
    }
    return mesh;
  }

  /** Box whose TOP surface sits at topY. */
  platform(
    w: number,
    d: number,
    x: number,
    topY: number,
    z: number,
    thickness: number,
    mat: THREE.Material,
    opts: { rotY?: number; collide?: boolean; rounded?: number } = {},
  ): THREE.Mesh {
    return this.box(w, thickness, d, x, topY - thickness / 2, z, mat, { ...opts, rounded: opts.rounded ?? 0.08 });
  }

  /** Visual-only cylinder. */
  cyl(
    radiusTop: number,
    radiusBottom: number,
    height: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    seg = 16,
    parent?: THREE.Object3D,
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radiusTop, radiusBottom, height, seg), mat);
    mesh.position.set(x, y, z * this.zStretch);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.mbStatic = true;
    (parent ?? this.root).add(mesh);
    return mesh;
  }

  /** Solid circular floor. */
  disc(radius: number, x: number, topY: number, z: number, thickness: number, mat: THREE.Material, seg = 48): THREE.Mesh {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 1.01, thickness, seg), mat);
    mesh.position.set(x, topY - thickness / 2, z * this.zStretch);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.mbStatic = true;
    this.root.add(mesh);
    const s = this.scale;
    this.physics.addStaticCylinder(x * s, (topY - thickness / 2) * s, z * s * this.zStretch, (thickness / 2) * s, radius * s);
    return mesh;
  }

  glowStrip(x: number, y: number, z: number, w: number, h: number, d: number, mat?: THREE.Material): THREE.Mesh {
    const m = mat ?? this.mats.accent;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d * this.zStretch), m);
    mesh.position.set(x, y, z * this.zStretch);
    mesh.userData.mbStatic = true;
    this.root.add(mesh);
    return mesh;
  }

  /** Staircase rising from fromY at zStart towards +z (or -z when dir=-1). Returns the far edge z. */
  stairs(
    x: number,
    zStart: number,
    fromY: number,
    toY: number,
    width: number,
    dir: 1 | -1,
    mat: THREE.Material,
    steps?: number,
  ): number {
    const height = toY - fromY;
    const n = steps ?? Math.max(2, Math.round(height / 0.4));
    const rise = height / n;
    const run = 0.85;
    for (let i = 0; i < n; i++) {
      const top = fromY + rise * (i + 1);
      const zc = zStart + dir * (run * (i + 0.5));
      const thick = rise;
      this.box(width, thick, run + 0.04, x, top - thick / 2, zc, mat, { collide: true, rounded: 0.02 });
      if (i % 2 === 1) {
        this.glowStrip(x, top + 0.01, zc + run / 2 - 0.03, width * 0.86, 0.025, 0.06).castShadow = false;
      }
    }
    return zStart + dir * run * n;
  }

  railBar(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    mat?: THREE.Material,
    rotY = 0,
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d * this.zStretch), mat ?? this.mats.steel);
    mesh.position.set(x, y, z * this.zStretch);
    mesh.rotation.y = rotY;
    mesh.castShadow = true;
    mesh.userData.mbStatic = true;
    this.root.add(mesh);
    return mesh;
  }

  /** Safety railing (visual only) from A to B at height y. */
  fence(ax: number, az: number, bx: number, bz: number, y: number, height = 1.05, mat?: THREE.Material): void {
    const m = mat ?? this.mats.steel;
    const zs = this.zStretch;
    const dx = bx - ax;
    const dz = (bz - az) * zs; // bar math in stretched space so rails reach the posts
    const len = Math.hypot(dx, dz);
    const ang = Math.atan2(dx, dz);
    const posts = Math.max(2, Math.round(len / 2.2));
    for (let i = 0; i <= posts; i++) {
      const t = i / posts;
      const px = ax + dx * t;
      const pz = az + (bz - az) * t;
      this.railBar(px, y + height / 2, pz, 0.07, height, 0.07, m);
    }
    // railBar re-applies zs to z/d — pass authored mid-z and pre-divided length
    const barD = len / zs;
    this.railBar((ax + bx) / 2, y + height, (az + bz) / 2, 0.06, 0.06, barD, m, ang);
    this.railBar((ax + bx) / 2, y + height * 0.55, (az + bz) / 2, 0.045, 0.045, barD, this.mats.accentSoft, ang);
  }

  /** Text/neon billboard. */
  sign(
    text: string,
    sub: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    rotY: number,
    color: number,
    parent?: THREE.Object3D,
  ): THREE.Group {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = Math.round(512 * (h / w));
    const ctx = c.getContext('2d');
    const hex = `#${color.toString(16).padStart(6, '0')}`;
    if (ctx) {
      ctx.fillStyle = 'rgba(4,12,22,0.88)';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.strokeStyle = hex;
      ctx.lineWidth = 8;
      ctx.strokeRect(10, 10, c.width - 20, c.height - 20);
      ctx.fillStyle = hex;
      ctx.font = `900 ${Math.round(c.height * 0.34)}px Orbitron, Arial, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = hex;
      ctx.shadowBlur = 24;
      ctx.fillText(text, c.width / 2, c.height * 0.42);
      ctx.font = `600 ${Math.round(c.height * 0.13)}px Rajdhani, Arial, sans-serif`;
      ctx.globalAlpha = 0.85;
      ctx.fillText(sub, c.width / 2, c.height * 0.74);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.tempMaterials.push(tex);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, toneMapped: false, side: THREE.DoubleSide });
    this.tempMaterials.push(mat);
    const group = new THREE.Group();
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    panel.position.z = 0.07;
    group.add(panel);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.2, h + 0.2, 0.12), this.mats.panelDark);
    frame.position.z = 0;
    group.add(frame);
    group.position.set(x, y, z * this.zStretch);
    group.rotation.y = rotY;
    (parent ?? this.root).add(group);
    return group;
  }

  private pt(x: number, y: number, z: number): [number, number, number] {
    const s = this.scale;
    return [x * s, y * s, z * s * this.zStretch];
  }

  mag(spec: MagObjectSpec): void {
    const s = this.scale;
    const zs = this.zStretch;
    const scaled: MagObjectSpec = {
      ...spec,
      position: [spec.position[0] * s, spec.position[1] * s, spec.position[2] * s * zs],
      half: [spec.half[0] * s, spec.half[1] * s, spec.half[2] * s * zs],
    };
    this.result.magnetSpecs.push(scaled);
  }

  spawn(x: number, y: number, z: number, yaw: number, team: Team | 'any'): void {
    this.result.spawns.push({ pos: this.pt(x, y, z), yaw, team });
  }

  respawn(x: number, y: number, z: number, yaw: number, team: Team | 'any'): void {
    this.result.respawns.push({ pos: this.pt(x, y, z), yaw, team });
  }

  goal(team: Team, cx: number, cy: number, cz: number, hx: number, hy: number, hz: number): void {
    const s = this.scale;
    const g: GoalSpec = { team, center: [cx * s, cy * s, cz * s * this.zStretch], half: [hx * s, hy * s, hz * s * this.zStretch] };
    this.result.goals.push(g);
  }

  rail(a: [number, number, number], b: [number, number, number]): void {
    const spec: RailSpec = { a: this.pt(a[0], a[1], a[2]), b: this.pt(b[0], b[1], b[2]) };
    this.result.rails.push(spec);
    // visual (z already stretched to match the gameplay spec)
    const va = new THREE.Vector3(a[0], a[1], a[2] * this.zStretch);
    const vb = new THREE.Vector3(b[0], b[1], b[2] * this.zStretch);
    const len = va.distanceTo(vb);
    const mid = va.clone().add(vb).multiplyScalar(0.5);
    const dir = vb.clone().sub(va).normalize();
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, len, 10), this.mats.accent);
    mesh.position.copy(mid);
    mesh.quaternion.setFromUnitVectors(UPV, dir);
    this.root.add(mesh);
    const halo = new THREE.Mesh(
      new THREE.CylinderGeometry(0.2, 0.2, len, 10, 1, true),
      new THREE.MeshBasicMaterial({ color: 0x2fe6ff, transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
    );
    this.tempMaterials.push(halo.material);
    halo.position.copy(mid);
    halo.quaternion.copy(mesh.quaternion);
    this.root.add(halo);
    // supports at both ends
    for (const p of [va, vb]) {
      const support = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.1, 0.9, 8), this.mats.darkMetal);
      support.position.set(p.x, p.y - 0.45, p.z);
      this.root.add(support);
    }
  }

  anchorPoint(x: number, y: number, z: number, yaw = 0, radius = 2.2): void {
    this.result.anchors.push({ pos: this.pt(x, y, z), yaw, radius: radius * this.scale, occupiedBy: null });
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.5, 0.66, 24),
      new THREE.MeshBasicMaterial({ color: 0x4dffa8, transparent: true, opacity: 0.55, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
    );
    this.tempMaterials.push(ring.material);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x, y + 0.04, z * this.zStretch);
    this.root.add(ring);
  }

  core(x: number, y: number, z: number): void {
    this.result.coreSpawn = this.pt(x, y, z);
  }

  /**
   * Register an environmental hazard volume (authoring units → scaled world AABB).
   * kind: 'damage' (dps), 'push' (accel along dir), 'launch' (upward boost), 'slow' (damp factor/s).
   */
  hazard(
    cx: number,
    cy: number,
    cz: number,
    hx: number,
    hy: number,
    hz: number,
    kind: MapHazard['kind'],
    amount: number,
    opts: { dir?: [number, number, number]; label?: string; period?: number; duty?: number; offset?: number } = {},
  ): void {
    const s = this.scale;
    const h: MapHazard = {
      min: [(cx - hx) * s, (cy - hy) * s, (cz - hz) * s * this.zStretch],
      max: [(cx + hx) * s, (cy + hy) * s, (cz + hz) * s * this.zStretch],
      kind,
      amount,
      dir: opts.dir ? [opts.dir[0] * s, opts.dir[1] * s, opts.dir[2] * s * this.zStretch] : undefined,
      label: opts.label ?? 'HAZARD',
      period: opts.period,
      duty: opts.duty,
      offset: opts.offset,
    };
    (this.result.hazards ??= []).push(h);
  }

  /** Decorative glowing post/tower. */
  pillar(x: number, z: number, baseY: number, height: number, width = 0.6, mat?: THREE.Material, accent = true): THREE.Group {
    const g = new THREE.Group();
    this.box(width, height, width, x, baseY + height / 2, z, mat ?? this.mats.panelDark, { rounded: 0.06, parent: g });
    if (accent) {
      for (let i = 0; i < 3; i++) {
        const band = new THREE.Mesh(new THREE.BoxGeometry(width + 0.05, 0.08, width + 0.05), this.mats.accent);
        band.position.set(x, baseY + height * (0.25 + i * 0.28), z);
        g.add(band);
      }
    }
    this.root.add(g);
    return g;
  }

  finish(): MapBuildResult {
    this.bakeStatic();
    return this.result;
  }

  /**
   * Merge builder-made static meshes per material into single draw calls. Maps are authored from
   * hundreds of small boxes/cylinders; batching cuts draw calls (and shadow-pass submissions) by
   * roughly an order of magnitude. Animated or externally-owned meshes are skipped (`mbDynamic` or untagged).
   */
  private bakeStatic(): void {
    interface Bucket {
      material: THREE.Material;
      cast: boolean;
      receive: boolean;
      order: number;
      meshes: THREE.Mesh[];
    }
    const buckets = new Map<string, Bucket>();
    for (const child of [...this.root.children]) {
      if (!(child instanceof THREE.Mesh)) continue;
      if (child.userData.mbStatic !== true || child.userData.mbDynamic === true) continue;
      const geo = child.geometry as THREE.BufferGeometry;
      const mat = child.material;
      if (Array.isArray(mat) || mat instanceof THREE.ShaderMaterial) continue;
      if (!geo.getAttribute('position') || !geo.getAttribute('normal') || !geo.getAttribute('uv')) continue;
      if (geo.morphAttributes && Object.keys(geo.morphAttributes).length > 0) continue;
      const attrs = Object.keys(geo.attributes).sort().join(',');
      const key = `${mat.uuid}|${child.castShadow ? 1 : 0}|${child.receiveShadow ? 1 : 0}|${child.renderOrder}|${geo.index ? 'i' : 'n'}|${attrs}`;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = { material: mat, cast: child.castShadow, receive: child.receiveShadow, order: child.renderOrder, meshes: [] };
        buckets.set(key, bucket);
      }
      bucket.meshes.push(child);
    }
    for (const bucket of buckets.values()) {
      if (bucket.meshes.length < 2) continue;
      const parts: THREE.BufferGeometry[] = [];
      for (const m of bucket.meshes) {
        m.updateMatrix();
        const g = m.geometry.clone();
        g.applyMatrix4(m.matrix);
        parts.push(g);
      }
      const merged = mergeGeometries(parts, false);
      for (const g of parts) g.dispose();
      if (!merged) continue;
      merged.computeBoundingSphere();
      merged.computeBoundingBox();
      const mesh = new THREE.Mesh(merged, bucket.material);
      mesh.name = 'static-batch';
      mesh.castShadow = bucket.cast;
      mesh.receiveShadow = bucket.receive;
      mesh.renderOrder = bucket.order;
      mesh.userData.mbStatic = true;
      for (const m of bucket.meshes) {
        this.root.remove(m);
        m.geometry.dispose();
      }
      this.root.add(mesh);
    }
  }

  dispose(): void {
    this.scene.remove(this.root);
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        const m = o.material as THREE.Material | THREE.Material[];
        if (Array.isArray(m)) m.forEach((x) => x.dispose());
        else if (!this.isLibMaterial(m)) m.dispose();
      }
    });
    this.tempMaterials.forEach((m) => m.dispose());
    this.tempMaterials = [];
    this.mats.dispose();
  }

  private isLibMaterial(m: THREE.Material): boolean {
    const lib = this.mats;
    return (
      m === lib.panel ||
      m === lib.panelDark ||
      m === lib.panelLight ||
      m === lib.steel ||
      m === lib.darkMetal ||
      m === lib.accent ||
      m === lib.accentSoft ||
      m === lib.glass ||
      m === lib.hazard ||
      m === lib.rubber ||
      m === lib.white ||
      m === lib.gold ||
      m === lib.hologram
    );
  }
}

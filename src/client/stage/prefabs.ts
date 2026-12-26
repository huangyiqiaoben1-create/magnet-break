// ---------------------------------------------------------------------------
// MAGNET BREAK — STAGE CREATOR: prefab catalog
//
// Every prefab builds its visuals in LOCAL space (origin = placement pos,
// +Y up, yaw = rotY applied by the placer). Colliders and gameplay
// contributions are also authored in local space and transformed by the
// CustomMapBuilder — so a prefab behaves identically wherever it is dropped.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import type { MaterialLib } from '../rendering/Materials';
import { dkBolt, dkBoltCircle, dkSeam, dkPanel } from '../rendering/DetailKit';
import type { CustomStagePlacement, StageCategory } from '../../shared/stage';
import type { MapHazard, Team } from '../../shared/types';

export interface ColliderBox {
  kind: 'box';
  c: [number, number, number];
  h: [number, number, number];
  rotY?: number;
}
export interface ColliderCyl {
  kind: 'cyl';
  c: [number, number, number];
  halfH: number;
  r: number;
}
export type ColliderPart = ColliderBox | ColliderCyl;

/** Gameplay contributions a prefab emits (local space, transformed later). */
export type GameplayContribution =
  | { kind: 'spawn'; pos: [number, number, number]; yaw: number; team: Team | 'any' }
  | { kind: 'respawn'; pos: [number, number, number]; yaw: number; team: Team | 'any' }
  | { kind: 'goal'; team: Team; center: [number, number, number]; half: [number, number, number] }
  | { kind: 'core'; pos: [number, number, number] }
  | { kind: 'anchor'; pos: [number, number, number]; yaw: number; radius: number }
  | { kind: 'rail'; a: [number, number, number]; b: [number, number, number] }
  | { kind: 'hazard'; box: { c: [number, number, number]; h: [number, number, number] }; hz: Omit<MapHazard, 'min' | 'max'> }
  | { kind: 'mag'; spec: {
      type: 'crate' | 'plate' | 'platform' | 'debris' | 'panel' | 'core' | 'beam' | 'dome';
      weight: 'light' | 'medium' | 'heavy';
      position: [number, number, number];
      half: [number, number, number];
      rotationY?: number;
      fixed?: boolean;
      color?: number;
      mass?: number;
      response?: number;
      label?: string;
      breakable?: boolean;
      hp?: number;
    } };

export interface PrefabParam {
  def: number | string | boolean;
  min?: number;
  max?: number;
  label: string;
}

export interface PrefabDef {
  id: string;
  name: string;
  cat: StageCategory;
  desc: string;
  /** Default footprint half-extents used for ghost preview + fallback collider. */
  size: [number, number, number];
  params?: Record<string, PrefabParam>;
  build(g: THREE.Group, mats: MaterialLib, p: CustomStagePlacement): void;
  colliders?(p: CustomStagePlacement): ColliderPart[];
  gameplay?(p: CustomStagePlacement): GameplayContribution[];
  /** Team-coloured marker (spawn/goal) — tint handled by placer. */
  teamTint?: boolean;
  /** Skip prefab visuals — the gameplay system renders its own mesh
   *  (e.g. MagneticObject builds visuals from the spec). */
  skipVisual?: boolean;
}

// ---- local-space mesh helpers -------------------------------------------------

type Mat = THREE.Material;

const bx = (g: THREE.Group, w: number, h: number, d: number, x: number, y: number, z: number, m: Mat, ry = 0): THREE.Mesh => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  mesh.position.set(x, y, z);
  mesh.rotation.y = ry;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.mbStatic = true;
  g.add(mesh);
  return mesh;
};

const cy = (g: THREE.Group, rt: number, rb: number, h: number, x: number, y: number, z: number, m: Mat, seg = 14): THREE.Mesh => {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), m);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.mbStatic = true;
  g.add(mesh);
  return mesh;
};

const pl = (g: THREE.Group, w: number, h: number, x: number, y: number, z: number, m: Mat, ry = 0): THREE.Mesh => {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
  mesh.position.set(x, y, z);
  mesh.rotation.y = ry;
  mesh.userData.mbStatic = true;
  g.add(mesh);
  return mesh;
};

const ring = (g: THREE.Group, r0: number, r1: number, x: number, y: number, z: number, m: Mat): THREE.Mesh => {
  const mesh = new THREE.Mesh(new THREE.RingGeometry(r0, r1, 28), m);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(x, y, z);
  mesh.userData.mbStatic = true;
  g.add(mesh);
  return mesh;
};

/** DetailKit parts get the same static flag bx() meshes carry. */
const addDK = (g: THREE.Group, o: THREE.Object3D): void => {
  o.traverse((c) => { c.userData.mbStatic = true; });
  g.add(o);
};

/** Default box collider matching a centred box visual. */
const boxCol = (w: number, h: number, d: number, x = 0, y = 0, z = 0, ry = 0): ColliderPart => ({
  kind: 'box', c: [x, y, z], h: [w / 2, h / 2, d / 2], rotY: ry,
});

const num = (p: CustomStagePlacement, k: string, d: number): number => {
  const v = p.params?.[k];
  return typeof v === 'number' && Number.isFinite(v) ? v : d;
};
const str = (p: CustomStagePlacement, k: string, d: string): string => {
  const v = p.params?.[k];
  return typeof v === 'string' ? v : d;
};
const bool = (p: CustomStagePlacement, k: string, d: boolean): boolean => p.params?.[k] === true || p.params?.[k] === d;

// ---- catalogue -----------------------------------------------------------------

export const PREFABS: PrefabDef[] = [];
const reg = (def: PrefabDef): void => { PREFABS.push(def); };

// ============================ STRUCTURES ======================================

reg({
  id: 'floor_panel', name: 'FLOOR PANEL', cat: 'structures', size: [2, 0.25, 2],
  desc: '2×2 m deck tile with rim.',
  build: (g, m) => {
    bx(g, 2, 0.22, 2, 0, -0.11, 0, m.panel);
    bx(g, 2.06, 0.06, 2.06, 0, -0.22, 0, m.darkMetal);
    ring(g, 0.86, 0.94, 0, -0.005, 0, m.accentSoft);
  },
  colliders: () => [boxCol(2, 0.22, 2, 0, -0.11, 0)],
});
reg({
  id: 'floor_large', name: 'LARGE FLOOR', cat: 'structures', size: [4, 0.25, 4],
  desc: '4×4 m deck slab.',
  build: (g, m) => {
    bx(g, 4, 0.24, 4, 0, -0.12, 0, m.panel);
    bx(g, 4.1, 0.07, 4.1, 0, -0.26, 0, m.darkMetal);
    bx(g, 3.6, 0.02, 0.12, 0, -0.005, 0, m.accentSoft);
    bx(g, 0.12, 0.02, 3.6, 0, -0.005, 0, m.accentSoft);
  },
  colliders: () => [boxCol(4, 0.24, 4, 0, -0.12, 0)],
});
reg({
  id: 'floor_small', name: 'SMALL FLOOR', cat: 'structures', size: [1, 0.25, 1],
  desc: '1×1 m deck tile.',
  build: (g, m) => { bx(g, 1, 0.2, 1, 0, -0.1, 0, m.panelLight); ring(g, 0.4, 0.46, 0, -0.002, 0, m.accentSoft); },
  colliders: () => [boxCol(1, 0.2, 1, 0, -0.1, 0)],
});
reg({
  id: 'platform', name: 'PLATFORM', cat: 'structures', size: [3, 0.3, 3],
  desc: 'Raised deck on corner legs.',
  params: { height: { def: 1.2, min: 0.3, max: 8, label: 'HEIGHT' } },
  build: (g, m, p) => {
    const h = num(p, 'height', 1.2);
    bx(g, 3, 0.28, 3, 0, h - 0.14, 0, m.panel);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) bx(g, 0.18, h, 0.18, sx * 1.35, h / 2 - 0.14, sz * 1.35, m.darkMetal);
    bx(g, 2.6, 0.05, 0.1, 0, h + 0.02, 1.2, m.accentSoft);
  },
  colliders: (p) => {
    const h = num(p, 'height', 1.2);
    return [boxCol(3, 0.28, 3, 0, h - 0.14, 0),
      boxCol(0.18, h, 0.18, -1.35, h / 2 - 0.14, -1.35), boxCol(0.18, h, 0.18, 1.35, h / 2 - 0.14, -1.35),
      boxCol(0.18, h, 0.18, -1.35, h / 2 - 0.14, 1.35), boxCol(0.18, h, 0.18, 1.35, h / 2 - 0.14, 1.35)];
  },
});
reg({
  id: 'wide_platform', name: 'WIDE PLATFORM', cat: 'structures', size: [6, 0.3, 4],
  desc: 'Broad combat deck.',
  params: { height: { def: 1.0, min: 0.3, max: 8, label: 'HEIGHT' } },
  build: (g, m, p) => {
    const h = num(p, 'height', 1.0);
    bx(g, 6, 0.28, 4, 0, h - 0.14, 0, m.panel);
    for (let i = -1; i <= 1; i++) bx(g, 0.2, h, 0.2, i * 2.6, h / 2 - 0.14, 0, m.darkMetal);
    bx(g, 5.4, 0.04, 0.12, 0, h + 0.02, -1.7, m.accentSoft);
    bx(g, 5.4, 0.04, 0.12, 0, h + 0.02, 1.7, m.accentSoft);
  },
  colliders: (p) => {
    const h = num(p, 'height', 1.0);
    return [boxCol(6, 0.28, 4, 0, h - 0.14, 0),
      boxCol(0.2, h, 0.2, -2.6, h / 2 - 0.14, 0), boxCol(0.2, h, 0.2, 0, h / 2 - 0.14, 0), boxCol(0.2, h, 0.2, 2.6, h / 2 - 0.14, 0)];
  },
});
reg({
  id: 'narrow_platform', name: 'NARROW PLATFORM', cat: 'structures', size: [1.2, 0.3, 6],
  desc: 'Sky bridge strip.',
  params: { height: { def: 1.4, min: 0.3, max: 10, label: 'HEIGHT' } },
  build: (g, m, p) => {
    const h = num(p, 'height', 1.4);
    bx(g, 1.2, 0.26, 6, 0, h - 0.13, 0, m.panelLight);
    bx(g, 0.1, 0.1, 5.8, -0.5, h + 0.02, 0, m.accentSoft);
    bx(g, 0.1, 0.1, 5.8, 0.5, h + 0.02, 0, m.accentSoft);
  },
  colliders: (p) => [boxCol(1.2, 0.26, 6, 0, num(p, 'height', 1.4) - 0.13, 0)],
});
reg({
  id: 'wall', name: 'WALL', cat: 'structures', size: [4, 3, 0.4],
  desc: 'Full-height barrier wall.',
  params: { height: { def: 3, min: 1, max: 10, label: 'HEIGHT' } },
  build: (g, m, p) => {
    const h = num(p, 'height', 3);
    bx(g, 4, h, 0.4, 0, h / 2, 0, m.panel);
    bx(g, 4.06, 0.18, 0.46, 0, h - 0.09, 0, m.darkMetal);
    bx(g, 0.1, h * 0.7, 0.44, 0, h * 0.45, 0, m.accentSoft);
    // facade seams on both faces + bolt heads along the top rail
    for (const sz of [-0.215, 0.215]) {
      for (const sx of [-1.25, 1.25]) {
        addDK(g, dkSeam(m.darkMetal, h * 0.7, 'y', sx, h * 0.45, sz));
      }
      addDK(g, dkSeam(m.darkMetal, 3.4, 'x', 0, h * 0.3, sz));
      addDK(g, dkSeam(m.darkMetal, 3.4, 'x', 0, h * 0.68, sz));
    }
    for (const sx of [-1.6, -0.8, 0, 0.8, 1.6]) {
      addDK(g, dkBolt(m.steel, m.darkMetal, 0.014, sx, h - 0.09, 0.24, 'z'));
      addDK(g, dkBolt(m.steel, m.darkMetal, 0.014, sx, h - 0.09, -0.24, 'z'));
    }
  },
  colliders: (p) => [boxCol(4, num(p, 'height', 3), 0.4, 0, num(p, 'height', 3) / 2, 0)],
});
reg({
  id: 'half_wall', name: 'HALF WALL', cat: 'structures', size: [4, 1.4, 0.4],
  desc: 'Chest-high cover wall.',
  build: (g, m) => {
    bx(g, 4, 1.4, 0.4, 0, 0.7, 0, m.panel);
    bx(g, 4.06, 0.14, 0.46, 0, 1.33, 0, m.darkMetal);
    bx(g, 3.6, 0.08, 0.42, 0, 1.1, 0, m.accentSoft);
  },
  colliders: () => [boxCol(4, 1.4, 0.4, 0, 0.7, 0)],
});
reg({
  id: 'corner_wall', name: 'CORNER WALL', cat: 'structures', size: [3, 3, 3],
  desc: 'L-shaped corner piece.',
  build: (g, m) => {
    bx(g, 3, 3, 0.4, 0, 1.5, -1.3, m.panel);
    bx(g, 0.4, 3, 3, -1.3, 1.5, 0, m.panel);
    bx(g, 3.1, 0.16, 0.5, 0, 2.9, -1.3, m.darkMetal);
    bx(g, 0.5, 0.16, 3.1, -1.3, 2.9, 0, m.darkMetal);
  },
  colliders: () => [boxCol(3, 3, 0.4, 0, 1.5, -1.3), boxCol(0.4, 3, 3, -1.3, 1.5, 0)],
});
reg({
  id: 'pillar', name: 'PILLAR', cat: 'structures', size: [0.8, 4, 0.8],
  desc: 'Structural column.',
  params: { height: { def: 4, min: 1, max: 14, label: 'HEIGHT' } },
  build: (g, m, p) => {
    const h = num(p, 'height', 4);
    bx(g, 0.8, h, 0.8, 0, h / 2, 0, m.panelDark);
    bx(g, 1.0, 0.24, 1.0, 0, 0.12, 0, m.darkMetal);
    bx(g, 1.0, 0.24, 1.0, 0, h - 0.12, 0, m.darkMetal);
    bx(g, 0.86, 0.1, 0.86, 0, h * 0.55, 0, m.accentSoft);
    // collar bolt circle + corner rivets on the base plate
    addDK(g, dkBoltCircle(m.steel, m.darkMetal, 0.3, 6, 0.016, 0, 0.12, 0.51));
    for (const sx of [-0.38, 0.38]) for (const sz of [-0.38, 0.38]) {
      addDK(g, dkBolt(m.steel, m.darkMetal, 0.013, sx, 0.24, sz, 'y'));
    }
  },
  colliders: (p) => [boxCol(0.8, num(p, 'height', 4), 0.8, 0, num(p, 'height', 4) / 2, 0)],
});
reg({
  id: 'large_pillar', name: 'LARGE PILLAR', cat: 'structures', size: [1.8, 5, 1.8],
  desc: 'Hero column.',
  params: { height: { def: 5, min: 2, max: 16, label: 'HEIGHT' } },
  build: (g, m, p) => {
    const h = num(p, 'height', 5);
    bx(g, 1.8, h, 1.8, 0, h / 2, 0, m.panelDark);
    bx(g, 2.2, 0.3, 2.2, 0, 0.15, 0, m.darkMetal);
    bx(g, 2.2, 0.3, 2.2, 0, h - 0.15, 0, m.darkMetal);
    bx(g, 1.9, 0.14, 1.9, 0, h * 0.5, 0, m.accentSoft);
    // base plate bolt circle + vertical seam strips on all four faces
    addDK(g, dkBoltCircle(m.steel, m.darkMetal, 0.72, 8, 0.018, 0, 0.15, 1.11));
    for (const s of [-1, 1]) {
      addDK(g, dkSeam(m.darkMetal, h * 0.8, 'y', s * 0.55, h * 0.5, 0.91));
      addDK(g, dkSeam(m.darkMetal, h * 0.8, 'y', 0.91, h * 0.5, s * 0.55));
    }
    bx(g, 1.9, 0.14, 1.9, 0, h * 0.8, 0, m.accentSoft);
  },
  colliders: (p) => [boxCol(1.8, num(p, 'height', 5), 1.8, 0, num(p, 'height', 5) / 2, 0)],
});
reg({
  id: 'column', name: 'COLUMN', cat: 'structures', size: [0.6, 3.4, 0.6],
  desc: 'Slim decorative column.',
  build: (g, m) => {
    cy(g, 0.3, 0.36, 3.4, 0, 1.7, 0, m.steel);
    cy(g, 0.42, 0.42, 0.24, 0, 0.12, 0, m.darkMetal);
    cy(g, 0.42, 0.42, 0.24, 0, 3.28, 0, m.darkMetal);
  },
  colliders: () => [{ kind: 'cyl', c: [0, 1.7, 0], halfH: 1.7, r: 0.36 }],
});
reg({
  id: 'beam', name: 'BEAM', cat: 'structures', size: [5, 0.5, 0.5],
  desc: 'Horizontal support beam.',
  build: (g, m) => {
    bx(g, 5, 0.5, 0.5, 0, 0.25, 0, m.darkMetal);
    bx(g, 4.8, 0.12, 0.56, 0, 0.4, 0, m.accentSoft);
  },
  colliders: () => [boxCol(5, 0.5, 0.5, 0, 0.25, 0)],
});
reg({
  id: 'support_beam', name: 'SUPPORT BEAM', cat: 'structures', size: [0.4, 4, 0.4],
  desc: 'Diagonal brace post.',
  params: { height: { def: 4, min: 1, max: 10, label: 'HEIGHT' } },
  build: (g, m, p) => {
    const h = num(p, 'height', 4);
    const mesh = bx(g, 0.34, Math.hypot(h, 1.2), 0.34, 0, h / 2, 0.6, m.darkMetal);
    mesh.rotation.x = Math.atan2(1.2, h);
  },
  colliders: (p) => {
    const h = num(p, 'height', 4);
    return [boxCol(0.34, Math.hypot(h, 1.2), 0.34, 0, h / 2, 0.6)];
  },
});
reg({
  id: 'bridge', name: 'BRIDGE', cat: 'structures', size: [8, 0.3, 1.6],
  desc: '8 m span walkway.',
  params: { height: { def: 1.6, min: 0.4, max: 10, label: 'HEIGHT' } },
  build: (g, m, p) => {
    const h = num(p, 'height', 1.6);
    bx(g, 8, 0.26, 1.6, 0, h - 0.13, 0, m.panel);
    bx(g, 8, 0.08, 0.1, 0, h + 0.75, -0.72, m.steel);
    bx(g, 8, 0.08, 0.1, 0, h + 0.75, 0.72, m.steel);
    for (let i = -3; i <= 3; i++) bx(g, 0.09, 0.8, 0.09, i * 1.1, h + 0.35, -0.72, m.steel);
    for (let i = -3; i <= 3; i++) bx(g, 0.09, 0.8, 0.09, i * 1.1, h + 0.35, 0.72, m.steel);
  },
  colliders: (p) => [boxCol(8, 0.26, 1.6, 0, num(p, 'height', 1.6) - 0.13, 0)],
});
reg({
  id: 'catwalk', name: 'CATWALK', cat: 'structures', size: [6, 0.25, 0.9],
  desc: 'Narrow maintenance walk.',
  params: { height: { def: 2.2, min: 0.4, max: 10, label: 'HEIGHT' } },
  build: (g, m, p) => {
    const h = num(p, 'height', 2.2);
    bx(g, 6, 0.2, 0.9, 0, h - 0.1, 0, m.darkMetal);
    bx(g, 6, 0.06, 0.06, 0, h + 0.8, -0.4, m.steel);
    bx(g, 6, 0.06, 0.06, 0, h + 0.8, 0.4, m.steel);
  },
  colliders: (p) => [boxCol(6, 0.2, 0.9, 0, num(p, 'height', 2.2) - 0.1, 0)],
});
reg({
  id: 'ramp', name: 'RAMP', cat: 'structures', size: [4, 1.5, 4],
  desc: 'Wedge ramp (rises toward +Z).',
  params: { height: { def: 1.5, min: 0.4, max: 8, label: 'HEIGHT' } },
  build: (g, m, p) => {
    const h = num(p, 'height', 1.5);
    const geo = new THREE.BoxGeometry(4, 0.24, Math.hypot(4, h) + 0.2);
    const mesh = new THREE.Mesh(geo, m.panel);
    mesh.position.set(0, h / 2, 0);
    mesh.rotation.x = -Math.atan2(h, 4);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.mbStatic = true;
    g.add(mesh);
    bx(g, 4, 0.5, 0.3, 0, h + 0.1, -1.9, m.darkMetal);
  },
  // stepped colliders so the player can actually walk up the slope
  colliders: (p) => {
    const h = num(p, 'height', 1.5);
    const n = Math.max(3, Math.round(h / 0.45));
    const out: ColliderPart[] = [];
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      out.push(boxCol(4, 0.3, 4 / n + 0.05, 0, h * t - 0.15, -2 + t * 4));
    }
    return out;
  },
});
reg({
  id: 'stairs', name: 'STAIRS', cat: 'structures', size: [2.5, 3, 4],
  desc: 'Straight staircase.',
  params: { height: { def: 3, min: 0.8, max: 10, label: 'HEIGHT' } },
  build: (g, m, p) => {
    const h = num(p, 'height', 3);
    const n = Math.max(3, Math.round(h / 0.4));
    const rise = h / n;
    for (let i = 0; i < n; i++) {
      const top = rise * (i + 1);
      bx(g, 2.5, rise, 0.9, 0, top - rise / 2, -1.6 + i * 0.9, i % 2 ? m.panel : m.panelLight);
    }
  },
  colliders: (p) => {
    const h = num(p, 'height', 3);
    const n = Math.max(3, Math.round(h / 0.4));
    const rise = h / n;
    const out: ColliderPart[] = [];
    for (let i = 0; i < n; i++) out.push(boxCol(2.5, rise, 0.9, 0, rise * (i + 1) - rise / 2, -1.6 + i * 0.9));
    return out;
  },
});
reg({
  id: 'ladder', name: 'LADDER', cat: 'structures', size: [0.8, 4, 0.3],
  desc: 'Climbable wall ladder (decor + wall mount).',
  params: { height: { def: 4, min: 1.5, max: 10, label: 'HEIGHT' } },
  build: (g, m, p) => {
    const h = num(p, 'height', 4);
    bx(g, 0.08, h, 0.08, -0.35, h / 2, 0, m.steel);
    bx(g, 0.08, h, 0.08, 0.35, h / 2, 0, m.steel);
    const n = Math.floor(h / 0.45);
    for (let i = 0; i < n; i++) bx(g, 0.78, 0.06, 0.06, 0, 0.4 + i * 0.45, 0, m.accentSoft);
  },
  colliders: () => [],
});
reg({
  id: 'tower', name: 'TOWER', cat: 'structures', size: [3, 8, 3],
  desc: 'Multi-level tower core.',
  params: { height: { def: 8, min: 3, max: 18, label: 'HEIGHT' } },
  build: (g, m, p) => {
    const h = num(p, 'height', 8);
    bx(g, 3, h, 3, 0, h / 2, 0, m.panelDark);
    for (let y = 2; y < h - 1; y += 2.4) bx(g, 3.2, 0.22, 3.2, 0, y, 0, m.darkMetal);
    bx(g, 3.3, 0.3, 3.3, 0, h - 0.15, 0, m.accentSoft);
  },
  colliders: (p) => [boxCol(3, num(p, 'height', 8), 3, 0, num(p, 'height', 8) / 2, 0)],
});
reg({
  id: 'arch', name: 'ARCH', cat: 'structures', size: [5, 4, 1],
  desc: 'Gateway arch.',
  params: { height: { def: 4, min: 2, max: 9, label: 'HEIGHT' } },
  build: (g, m, p) => {
    const h = num(p, 'height', 4);
    bx(g, 0.7, h, 0.7, -2.1, h / 2, 0, m.panel);
    bx(g, 0.7, h, 0.7, 2.1, h / 2, 0, m.panel);
    bx(g, 5, 0.7, 0.8, 0, h - 0.35, 0, m.panel);
    bx(g, 4.4, 0.16, 0.84, 0, h - 0.8, 0, m.accentSoft);
  },
  colliders: (p) => {
    const h = num(p, 'height', 4);
    return [boxCol(0.7, h, 0.7, -2.1, h / 2, 0), boxCol(0.7, h, 0.7, 2.1, h / 2, 0), boxCol(5, 0.7, 0.8, 0, h - 0.35, 0)];
  },
});
reg({
  id: 'gate_frame', name: 'GATE FRAME', cat: 'structures', size: [4, 3.4, 0.6],
  desc: 'Objective gate frame.',
  build: (g, m) => {
    bx(g, 0.5, 3.4, 0.5, -1.75, 1.7, 0, m.darkMetal);
    bx(g, 0.5, 3.4, 0.5, 1.75, 1.7, 0, m.darkMetal);
    bx(g, 4, 0.5, 0.6, 0, 3.15, 0, m.darkMetal);
    pl(g, 3.4, 2.6, 0, 1.6, 0, m.glass);
  },
  colliders: () => [boxCol(0.5, 3.4, 0.5, -1.75, 1.7, 0), boxCol(0.5, 3.4, 0.5, 1.75, 1.7, 0)],
});
reg({
  id: 'elevated_deck', name: 'ELEVATED DECK', cat: 'structures', size: [5, 0.3, 5],
  desc: 'High platform with skirt.',
  params: { height: { def: 3, min: 0.5, max: 12, label: 'HEIGHT' } },
  build: (g, m, p) => {
    const h = num(p, 'height', 3);
    bx(g, 5, 0.3, 5, 0, h - 0.15, 0, m.panel);
    bx(g, 4.6, h - 0.3, 4.6, 0, (h - 0.3) / 2, 0, m.panelDark);
    bx(g, 5.1, 0.12, 0.14, 0, h + 0.02, -2.4, m.accentSoft);
    bx(g, 0.14, 0.12, 5.1, -2.4, h + 0.02, 0, m.accentSoft);
  },
  colliders: (p) => {
    const h = num(p, 'height', 3);
    return [boxCol(5, 0.3, 5, 0, h - 0.15, 0), boxCol(4.6, Math.max(0.1, h - 0.3), 4.6, 0, (h - 0.3) / 2, 0)];
  },
});
reg({
  id: 'suspended_platform', name: 'SUSPENDED PLATFORM', cat: 'structures', size: [3, 0.3, 3],
  desc: 'Hanging deck (place high).',
  params: { drop: { def: 4, min: 0.5, max: 20, label: 'CABLE DROP' } },
  build: (g, m, p) => {
    const drop = num(p, 'drop', 4);
    bx(g, 3, 0.26, 3, 0, -0.13, 0, m.panelLight);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const cable = cy(g, 0.03, 0.03, drop, sx * 1.3, 0.13 + drop / 2, sz * 1.3, m.steel, 6);
      cable.castShadow = false;
    }
  },
  colliders: () => [boxCol(3, 0.26, 3, 0, -0.13, 0)],
});

// ============================ COVER & OBSTACLES =================================

reg({
  id: 'small_cover', name: 'SMALL COVER', cat: 'cover', size: [1.6, 1.2, 0.5],
  desc: 'Low barrier.',
  build: (g, m) => { bx(g, 1.6, 1.2, 0.5, 0, 0.6, 0, m.panel); bx(g, 1.66, 0.12, 0.56, 0, 1.14, 0, m.darkMetal); },
  colliders: () => [boxCol(1.6, 1.2, 0.5, 0, 0.6, 0)],
});
reg({
  id: 'large_cover', name: 'LARGE COVER', cat: 'cover', size: [3, 1.8, 0.6],
  desc: 'Tall barrier.',
  build: (g, m) => { bx(g, 3, 1.8, 0.6, 0, 0.9, 0, m.panelDark); bx(g, 3.1, 0.16, 0.66, 0, 1.72, 0, m.accentSoft); },
  colliders: () => [boxCol(3, 1.8, 0.6, 0, 0.9, 0)],
});
reg({
  id: 'metal_barrier', name: 'METAL BARRIER', cat: 'cover', size: [2.4, 1.1, 0.4],
  desc: 'Ribbed steel barrier.',
  build: (g, m) => {
    bx(g, 2.4, 1.1, 0.34, 0, 0.55, 0, m.steel);
    for (let i = -2; i <= 2; i++) bx(g, 0.12, 1.16, 0.4, i * 0.5, 0.55, 0, m.darkMetal);
    // hazard top rail + end caps + face bolts
    bx(g, 2.44, 0.1, 0.42, 0, 1.12, 0, m.accent);
    for (const sx of [-1.16, 1.16]) bx(g, 0.12, 1.1, 0.4, sx, 0.55, 0, m.darkMetal);
    for (const sx of [-0.9, 0, 0.9]) {
      addDK(g, dkBolt(m.steel, m.darkMetal, 0.016, sx, 0.9, 0.21, 'z'));
      addDK(g, dkBolt(m.steel, m.darkMetal, 0.016, sx, 0.25, 0.21, 'z'));
    }
  },
  colliders: () => [boxCol(2.4, 1.1, 0.4, 0, 0.55, 0)],
});
reg({
  id: 'energy_barrier', name: 'ENERGY BARRIER', cat: 'cover', size: [3, 2.2, 0.3],
  desc: ' translucent energy wall (blocks shots, walk-through off).',
  build: (g, m) => {
    pl(g, 3, 2.2, 0, 1.1, 0, m.hologram);
    bx(g, 3.1, 0.12, 0.36, 0, 2.2, 0, m.accent);
    bx(g, 3.1, 0.12, 0.36, 0, 0.02, 0, m.accent);
  },
  colliders: () => [boxCol(3, 2.2, 0.3, 0, 1.1, 0)],
});
reg({
  id: 'crate', name: 'CRATE', cat: 'cover', size: [1.2, 1.2, 1.2],
  desc: 'Supply crate.',
  params: { size: { def: 1.2, min: 0.5, max: 3, label: 'SIZE' } },
  build: (g, m, p) => {
    const s = num(p, 'size', 1.2);
    bx(g, s, s, s, 0, s / 2, 0, m.panel);
    bx(g, s + 0.04, s * 0.16, s + 0.04, 0, s * 0.5, 0, m.accentSoft);
    bx(g, s + 0.04, s * 0.16, s + 0.04, 0, s * 0.85, 0, m.accentSoft);
    // corner bolts on the front face + edge trim on top
    const f = s / 2 + 0.005;
    for (const sx of [-1, 1]) for (const sy of [0.28, 0.72]) {
      addDK(g, dkBolt(m.steel, m.darkMetal, Math.max(0.012, s * 0.02), sx * s * 0.36, s * sy, f, 'z'));
    }
    addDK(g, dkPanel(m.darkMetal, m.panelDark, s * 0.7, s * 0.7, 0.008, 0, s * 0.5, f + 0.002));
  },
  colliders: (p) => { const s = num(p, 'size', 1.2); return [boxCol(s, s, s, 0, s / 2, 0)]; },
});
reg({
  id: 'container', name: 'CONTAINER', cat: 'cover', size: [6, 2.6, 2.4],
  desc: 'Shipping container.',
  build: (g, m) => {
    bx(g, 6, 2.6, 2.4, 0, 1.3, 0, m.panelDark);
    for (let i = -2; i <= 2; i++) bx(g, 0.1, 2.6, 2.46, i * 1.2, 1.3, 0, m.darkMetal);
    bx(g, 6.04, 0.2, 2.44, 0, 2.5, 0, m.accentSoft);
    // corner castings + door-end frame + roof ribs — shipping-container read
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      bx(g, 0.22, 2.6, 0.22, sx * 2.95, 1.3, sz * 1.15, m.darkMetal);
    }
    bx(g, 0.1, 2.4, 0.1, 3.02, 1.3, -0.55, m.steel);
    bx(g, 0.1, 2.4, 0.1, 3.02, 1.3, 0.55, m.steel);
    bx(g, 0.1, 2.4, 2.4, -3.02, 1.3, 0, m.steel);
    bx(g, 6, 0.1, 0.14, 0, 2.62, -1.15, m.steel);
    bx(g, 6, 0.1, 0.14, 0, 2.62, 1.15, m.steel);
  },
  colliders: () => [boxCol(6, 2.6, 2.4, 0, 1.3, 0)],
});
reg({
  id: 'cargo_box', name: 'CARGO BOX', cat: 'cover', size: [2, 1.4, 2],
  desc: 'Medium cargo block.',
  build: (g, m) => {
    bx(g, 2, 1.4, 2, 0, 0.7, 0, m.panel);
    bx(g, 2.06, 0.18, 2.06, 0, 1.3, 0, m.darkMetal);
    bx(g, 0.2, 1.0, 0.2, 0, 0.5, 0, m.accentSoft);
  },
  colliders: () => [boxCol(2, 1.4, 2, 0, 0.7, 0)],
});
reg({
  id: 'metal_wall', name: 'METAL WALL', cat: 'cover', size: [3, 2.6, 0.3],
  desc: 'Solid steel wall.',
  build: (g, m) => { bx(g, 3, 2.6, 0.3, 0, 1.3, 0, m.steel); bx(g, 3.06, 0.14, 0.36, 0, 2.52, 0, m.darkMetal); },
  colliders: () => [boxCol(3, 2.6, 0.3, 0, 1.3, 0)],
});
reg({
  id: 'reinforced_panel', name: 'REINFORCED PANEL', cat: 'cover', size: [2.4, 2.4, 0.35],
  desc: 'Armored plate wall.',
  build: (g, m) => {
    bx(g, 2.4, 2.4, 0.3, 0, 1.2, 0, m.darkMetal);
    for (const sx of [-0.9, 0.9]) for (const sy of [0.5, 1.9]) cy(g, 0.09, 0.09, 0.4, sx, sy, 0, m.steel, 8);
    bx(g, 2.5, 0.12, 0.36, 0, 2.34, 0, m.accentSoft);
  },
  colliders: () => [boxCol(2.4, 2.4, 0.35, 0, 1.2, 0)],
});
reg({
  id: 'broken_wall', name: 'BROKEN WALL', cat: 'cover', size: [3, 1.6, 0.5],
  desc: 'Collapsed rubble wall.',
  build: (g, m) => {
    bx(g, 1.6, 1.6, 0.4, -0.7, 0.8, 0, m.panelDark);
    bx(g, 1.0, 0.7, 0.4, 1.0, 0.35, 0.2, m.panel, 0.3);
    bx(g, 0.7, 0.5, 0.4, 1.9, 0.25, -0.3, m.panelDark, -0.5);
    bx(g, 0.8, 0.4, 0.8, 0.2, 0.2, 0.9, m.darkMetal, 0.4);
  },
  colliders: () => [boxCol(1.6, 1.6, 0.4, -0.7, 0.8, 0), boxCol(1.0, 0.7, 0.4, 1.0, 0.35, 0.2), boxCol(0.7, 0.5, 0.4, 1.9, 0.25, -0.3)],
});
reg({
  id: 'movable_cover', name: 'MOVABLE COVER', cat: 'cover', size: [1.8, 1.4, 0.5],
  desc: 'Light cover (magnet-movable).',
  build: (g, m) => { bx(g, 1.8, 1.4, 0.5, 0, 0.7, 0, m.panelLight); bx(g, 1.86, 0.12, 0.56, 0, 1.34, 0, m.accent); },
  colliders: () => [],
  gameplay: (p) => [{
    kind: 'mag',
    spec: { type: 'panel', weight: 'light', position: [0, 0.7, 0], half: [0.9, 0.7, 0.25], response: 1.4, label: 'COVER', color: p.color },
  }],
});
reg({
  id: 'stacked_objects', name: 'STACKED OBJECTS', cat: 'cover', size: [1.8, 1.8, 1.8],
  desc: 'Crate pile.',
  build: (g, m) => {
    bx(g, 1.4, 1.4, 1.4, 0, 0.7, 0, m.panel);
    bx(g, 1.0, 1.0, 1.0, 0.3, 1.9, 0.2, m.panelLight, 0.4);
    bx(g, 0.7, 0.7, 0.7, -0.4, 2.05, -0.3, m.panelDark, -0.3);
  },
  colliders: () => [boxCol(1.4, 1.4, 1.4, 0, 0.7, 0), boxCol(1.0, 1.0, 1.0, 0.3, 1.9, 0.2), boxCol(0.7, 0.7, 0.7, -0.4, 2.05, -0.3)],
});
reg({
  id: 'low_obstacle', name: 'LOW OBSTACLE', cat: 'cover', size: [2, 0.7, 2],
  desc: 'Knee-high block.',
  build: (g, m) => { bx(g, 2, 0.7, 2, 0, 0.35, 0, m.panelDark); bx(g, 2.06, 0.1, 2.06, 0, 0.68, 0, m.accentSoft); },
  colliders: () => [boxCol(2, 0.7, 2, 0, 0.35, 0)],
});
reg({
  id: 'tall_obstacle', name: 'TALL OBSTACLE', cat: 'cover', size: [1.6, 4, 1.6],
  desc: 'Towering block.',
  build: (g, m) => { bx(g, 1.6, 4, 1.6, 0, 2, 0, m.panelDark); bx(g, 1.7, 0.2, 1.7, 0, 3.9, 0, m.accentSoft); },
  colliders: () => [boxCol(1.6, 4, 1.6, 0, 2, 0)],
});

// ============================ MAGNETIC OBJECTS =================================

const magReg = (id: string, name: string, type: 'crate' | 'plate' | 'platform' | 'debris' | 'panel' | 'core' | 'beam' | 'dome',
  weight: 'light' | 'medium' | 'heavy', size: [number, number, number], buildFn: (g: THREE.Group, m: MaterialLib, p: CustomStagePlacement) => void,
  half: [number, number, number], extra?: Partial<PrefabDef>): void => {
  reg({
    id, name, cat: 'magnetic', size, desc: `${weight.toUpperCase()} magnetic ${type}.`,
    params: {
      weight: { def: weight, label: 'WEIGHT' },
      fixed: { def: false, label: 'FIXED' },
      breakable: { def: false, label: 'BREAKABLE' },
      hp: { def: 60, min: 1, max: 500, label: 'HP' },
    },
    build: buildFn,
    colliders: () => [],
    gameplay: (p) => [{
      kind: 'mag',
      spec: {
        type, weight: str(p, 'weight', weight) as 'light' | 'medium' | 'heavy',
        position: [0, half[1], 0], half,
        fixed: bool(p, 'fixed', false),
        mass: weight === 'light' ? 12 : weight === 'medium' ? 40 : 120,
        response: type === 'core' ? 1.3 : 1.0,
        label: name,
        color: p.color,
        breakable: bool(p, 'breakable', false) || undefined,
        hp: num(p, 'hp', 60),
      },
    }],
    skipVisual: true,
    ...extra,
  });
};

magReg('mag_box_s', 'SMALL MAGNETIC BOX', 'crate', 'light', [1.2, 1.2, 1.2], (g, m) => {
  bx(g, 1.2, 1.2, 1.2, 0, 0.6, 0, m.steel);
  bx(g, 1.26, 0.14, 1.26, 0, 0.6, 0, m.accent);
}, [0.6, 0.6, 0.6]);
magReg('mag_box_l', 'LARGE MAGNETIC BOX', 'crate', 'heavy', [2.4, 2.4, 2.4], (g, m) => {
  bx(g, 2.4, 2.4, 2.4, 0, 1.2, 0, m.darkMetal);
  bx(g, 2.5, 0.2, 2.5, 0, 1.2, 0, m.accentSoft);
  for (const sx of [-0.8, 0.8]) for (const sy of [0.6, 1.8]) cy(g, 0.12, 0.12, 0.3, sx, sy, 1.25, m.steel, 8);
}, [1.2, 1.2, 1.2]);
magReg('metal_block', 'METAL BLOCK', 'debris', 'medium', [1.6, 1.6, 1.6], (g, m) => {
  bx(g, 1.6, 1.6, 1.6, 0, 0.8, 0, m.steel);
  bx(g, 1.7, 0.16, 1.7, 0, 0.8, 0, m.darkMetal);
}, [0.8, 0.8, 0.8]);
magReg('metal_panel', 'METAL PANEL', 'panel', 'light', [2.4, 2.4, 0.3], (g, m) => {
  bx(g, 2.4, 2.4, 0.24, 0, 1.2, 0, m.steel);
  bx(g, 2.5, 0.14, 0.3, 0, 1.2, 0, m.accent);
}, [1.2, 1.2, 0.15]);
magReg('mag_cylinder', 'MAGNETIC CYLINDER', 'beam', 'medium', [1.4, 2.2, 1.4], (g, m) => {
  cy(g, 0.7, 0.8, 2.2, 0, 1.1, 0, m.darkMetal);
  cy(g, 0.74, 0.74, 0.24, 0, 1.1, 0, m.accent);
}, [0.75, 1.1, 0.75]);
magReg('mag_container', 'MAGNETIC CONTAINER', 'crate', 'heavy', [3, 2, 2.4], (g, m) => {
  bx(g, 3, 2, 2.4, 0, 1, 0, m.panelDark);
  bx(g, 3.1, 0.24, 2.5, 0, 1, 0, m.accentSoft);
}, [1.5, 1, 1.2]);
magReg('float_plate', 'FLOATING METAL PLATE', 'plate', 'medium', [2.6, 0.24, 2.6], (g, m) => {
  bx(g, 2.6, 0.2, 2.6, 0, 0.1, 0, m.steel);
  bx(g, 2.7, 0.08, 2.7, 0, 0.22, 0, m.accent);
}, [1.3, 0.12, 1.3]);
magReg('movable_barrier', 'MOVABLE BARRIER', 'panel', 'medium', [3, 1.4, 0.4], (g, m) => {
  bx(g, 3, 1.4, 0.34, 0, 0.7, 0, m.panel);
  bx(g, 3.1, 0.16, 0.4, 0, 1.32, 0, m.accent);
}, [1.5, 0.7, 0.2]);
magReg('mag_ball', 'MAGNETIC BALL', 'core', 'light', [1.4, 1.4, 1.4], (g, m) => {
  const s = new THREE.Mesh(new THREE.IcosahedronGeometry(0.7, 2), m.steel);
  s.position.y = 0.7; s.castShadow = s.receiveShadow = true; s.userData.mbStatic = true; g.add(s);
  const e = new THREE.Mesh(new THREE.IcosahedronGeometry(0.74, 1), m.accent);
  e.position.y = 0.7; e.userData.mbStatic = true; g.add(e);
}, [0.7, 0.7, 0.7]);
magReg('heavy_object', 'HEAVY OBJECT', 'debris', 'heavy', [2.2, 1.8, 2.2], (g, m) => {
  bx(g, 2.2, 1.8, 2.2, 0, 0.9, 0, m.darkMetal);
  bx(g, 2.3, 0.2, 2.3, 0, 0.9, 0, m.gold);
}, [1.1, 0.9, 1.1]);
magReg('light_object', 'LIGHTWEIGHT OBJECT', 'debris', 'light', [0.9, 0.9, 0.9], (g, m) => {
  bx(g, 0.9, 0.9, 0.9, 0, 0.45, 0, m.panelLight);
  bx(g, 0.96, 0.1, 0.96, 0, 0.45, 0, m.accent);
}, [0.45, 0.45, 0.45]);
magReg('breakable_panel', 'BREAKABLE MAGNETIC PANEL', 'panel', 'light', [2.2, 2.2, 0.24], (g, m) => {
  bx(g, 2.2, 2.2, 0.18, 0, 1.1, 0, m.glass);
  bx(g, 2.3, 0.12, 0.24, 0, 1.1, 0, m.hazard);
}, [1.1, 1.1, 0.12], { params: { breakable: { def: true, label: 'BREAKABLE' }, hp: { def: 40, min: 1, max: 300, label: 'HP' } } });
magReg('mag_crate', 'MAGNETIC CRATE', 'crate', 'medium', [1.6, 1.6, 1.6], (g, m) => {
  bx(g, 1.6, 1.6, 1.6, 0, 0.8, 0, m.panelDark);
  bx(g, 1.7, 0.18, 1.7, 0, 0.8, 0, m.accentSoft);
}, [0.8, 0.8, 0.8]);
magReg('machine_part', 'MAGNETIC MACHINE PART', 'debris', 'medium', [1.8, 1.2, 1.4], (g, m) => {
  bx(g, 1.8, 1.2, 1.4, 0, 0.6, 0, m.darkMetal);
  cy(g, 0.4, 0.4, 1.3, 0, 0.6, 0, m.steel, 12);
  bx(g, 1.9, 0.14, 1.5, 0, 1.14, 0, m.accentSoft);
}, [0.9, 0.6, 0.7]);
magReg('large_mag_structure', 'LARGE MAGNETIC STRUCTURE', 'platform', 'heavy', [4, 2, 4], (g, m) => {
  bx(g, 4, 2, 4, 0, 1, 0, m.panelDark);
  bx(g, 4.2, 0.24, 4.2, 0, 1, 0, m.accent);
  for (const sx of [-1.4, 1.4]) for (const sz of [-1.4, 1.4]) cy(g, 0.2, 0.2, 1.6, sx, 0.8, sz, m.steel, 10);
}, [2, 1, 2]);

// ============================ GIMMICKS ========================================
// Gimmicks are functional markers: the match sim already implements rails,
// anchors, hazards and magnet objects. Moving/rotating platforms are emitted
// as magnet specs with fixed=false so the magnet system animates them; pads
// emit hazard 'launch' volumes which the match already evaluates.

const gimmickPad = (id: string, name: string, desc: string, kind: MapHazard['kind'], amount: number, size: [number, number, number], color: number, buildFn: (g: THREE.Group, m: MaterialLib) => void): void => {
  reg({
    id, name, cat: 'gimmicks', size, desc,
    params: { power: { def: amount, min: 1, max: 80, label: 'POWER' } },
    build: buildFn,
    colliders: () => [],
    gameplay: (p) => [{
      kind: 'hazard',
      box: { c: [0, size[1] / 2 + 0.1, 0], h: [size[0] / 2, size[1] / 2 + 0.1, size[2] / 2] },
      hz: { kind, amount: num(p, 'power', amount), label: name.toUpperCase() },
    }],
  });
};

gimmickPad('rotating_platform', 'ROTATING PLATFORM', 'Spinning deck (magnet-driven).', 'push', 0, [3, 0.4, 3], 0x2fe6ff, (g, m) => {
  const disc = cy(g, 1.6, 1.6, 0.3, 0, 0.15, 0, m.panel);
  disc.userData.mbDynamic = true;
  bx(g, 0.4, 0.5, 0.4, 0, -0.4, 0, m.darkMetal);
});
gimmickPad('moving_platform', 'MOVING PLATFORM', 'Magnet-suspended platform.', 'push', 0, [3, 0.3, 3], 0x4dffa8, (g, m) => {
  bx(g, 3, 0.26, 3, 0, 0.13, 0, m.panelLight);
  bx(g, 0.3, 0.3, 0.3, -1.2, 0.4, -1.2, m.accent);
  bx(g, 0.3, 0.3, 0.3, 1.2, 0.4, 1.2, m.accent);
});
gimmickPad('lift_platform', 'LIFT PLATFORM', 'Vertical lift pad.', 'launch', 14, [2.6, 0.5, 2.6], 0xffc94d, (g, m) => {
  bx(g, 2.6, 0.3, 2.6, 0, 0.15, 0, m.panel);
  cy(g, 0.3, 0.4, 0.5, 0, 0.55, 0, m.darkMetal, 10);
});
gimmickPad('launch_pad', 'LAUNCH PAD', 'Catapults players upward.', 'launch', 22, [2.4, 0.5, 2.4], 0xff6a3c, (g, m) => {
  bx(g, 2.4, 0.24, 2.4, 0, 0.12, 0, m.darkMetal);
  bx(g, 2.0, 0.1, 2.0, 0, 0.3, 0, m.accent);
  for (const sx of [-0.8, 0.8]) for (const sz of [-0.8, 0.8]) bx(g, 0.12, 0.5, 0.12, sx, 0.25, sz, m.steel);
});
gimmickPad('boost_panel', 'BOOST PANEL', 'Horizontal speed boost.', 'push', 18, [2.2, 0.3, 2.2], 0x2fe6ff, (g, m) => {
  bx(g, 2.2, 0.16, 2.2, 0, 0.08, 0, m.darkMetal);
  bx(g, 1.8, 0.06, 1.8, 0, 0.18, 0, m.accent);
});
gimmickPad('jump_pad', 'JUMP PAD', 'Super bounce pad.', 'launch', 16, [1.8, 0.4, 1.8], 0x4dffa8, (g, m) => {
  cy(g, 0.9, 1.0, 0.3, 0, 0.15, 0, m.darkMetal, 12);
  cy(g, 0.7, 0.7, 0.12, 0, 0.36, 0, m.accent, 12);
});
gimmickPad('repulsion_device', 'REPULSION DEVICE', 'Radial push field.', 'push', 20, [4, 2.5, 4], 0xff4d8d, (g, m) => {
  cy(g, 0.5, 0.7, 1.2, 0, 0.6, 0, m.darkMetal, 10);
  const ringM = new THREE.Mesh(new THREE.TorusGeometry(1.4, 0.08, 8, 24), m.accent);
  ringM.rotation.x = Math.PI / 2; ringM.position.y = 1.4; ringM.userData.mbStatic = true; g.add(ringM);
});
gimmickPad('attractor_device', 'ATTRACTOR DEVICE', 'Radial pull field.', 'push', -20, [4, 2.5, 4], 0x9b5cff, (g, m) => {
  cy(g, 0.5, 0.7, 1.2, 0, 0.6, 0, m.darkMetal, 10);
  const ringM = new THREE.Mesh(new THREE.TorusGeometry(1.4, 0.08, 8, 24), m.accentSoft);
  ringM.rotation.x = Math.PI / 2; ringM.position.y = 1.4; ringM.userData.mbStatic = true; g.add(ringM);
});
gimmickPad('magnetic_gate', 'MAGNETIC GATE', 'Energy gate (blocks passage).', 'push', 0, [3, 3, 0.5], 0x2fe6ff, (g, m) => {
  pl(g, 3, 3, 0, 1.5, 0, m.hologram);
  bx(g, 3.2, 0.16, 0.56, 0, 3, 0, m.accent);
  bx(g, 3.2, 0.16, 0.56, 0, 0, 0, m.accent);
});
gimmickPad('closing_gate', 'CLOSING GATE', 'Timed shutter gate.', 'push', 0, [3, 3, 0.5], 0xffa42e, (g, m) => {
  bx(g, 3, 0.2, 0.4, 0, 3, 0, m.darkMetal);
  for (let i = 0; i < 5; i++) bx(g, 0.5, 2.8, 0.3, -1.2 + i * 0.6, 1.4, 0, m.panel);
});
gimmickPad('opening_gate', 'OPENING GATE', 'Timed doorway.', 'push', 0, [3, 3, 0.5], 0x4dffa8, (g, m) => {
  bx(g, 3, 0.2, 0.4, 0, 3, 0, m.darkMetal);
  bx(g, 0.4, 2.8, 0.3, -1.3, 1.4, 0, m.panel);
  bx(g, 0.4, 2.8, 0.3, 1.3, 1.4, 0, m.panel);
});
gimmickPad('timed_door', 'TIMED DOOR', 'Periodic energy door.', 'push', 0, [2.4, 3, 0.4], 0xb46bff, (g, m) => {
  bx(g, 2.4, 0.18, 0.44, 0, 3, 0, m.darkMetal);
  pl(g, 2.0, 2.8, 0, 1.4, 0, m.hologram);
});
gimmickPad('energy_wall', 'ENERGY WALL', 'Hazard energy field.', 'damage', 18, [4, 2.4, 0.4], 0xff4d8d, (g, m) => {
  pl(g, 4, 2.4, 0, 1.2, 0, m.hologram);
  bx(g, 4.1, 0.14, 0.46, 0, 2.4, 0, m.accent);
});
gimmickPad('moving_wall', 'MOVING WALL', 'Magnet-driven wall slab.', 'push', 0, [4, 2.6, 0.5], 0x93a9bb, (g, m) => {
  bx(g, 4, 2.6, 0.44, 0, 1.3, 0, m.steel);
  bx(g, 4.1, 0.14, 0.5, 0, 2.55, 0, m.accentSoft);
});
gimmickPad('falling_platform', 'FALLING PLATFORM', 'Collapses when stood on (hazard drop).', 'damage', 8, [2.4, 0.3, 2.4], 0xff6a3c, (g, m) => {
  bx(g, 2.4, 0.26, 2.4, 0, 0.13, 0, m.panelDark);
  bx(g, 2.5, 0.08, 0.2, 0, 0.3, -1.0, m.hazard);
  bx(g, 2.5, 0.08, 0.2, 0, 0.3, 1.0, m.hazard);
});
gimmickPad('breakable_platform', 'BREAKABLE PLATFORM', 'Destructible deck tile.', 'damage', 5, [2.2, 0.3, 2.2], 0xffa42e, (g, m) => {
  bx(g, 2.2, 0.24, 2.2, 0, 0.12, 0, m.glass);
  bx(g, 2.3, 0.08, 0.16, 0, 0.28, 0, m.hazard);
});
gimmickPad('collapsing_bridge', 'COLLAPSING BRIDGE', 'Bridge segment (fragile).', 'damage', 6, [4, 0.3, 1.6], 0xffa42e, (g, m) => {
  bx(g, 4, 0.24, 1.6, 0, 0.12, 0, m.panelDark);
  bx(g, 4.1, 0.06, 0.14, 0, 0.28, -0.7, m.hazard);
  bx(g, 4.1, 0.06, 0.14, 0, 0.28, 0.7, m.hazard);
});
gimmickPad('magnetic_switch', 'MAGNETIC SWITCH', 'Step pad (push trigger).', 'push', 6, [1.4, 0.3, 1.4], 0x4dffa8, (g, m) => {
  cy(g, 0.7, 0.8, 0.24, 0, 0.12, 0, m.darkMetal, 10);
  cy(g, 0.5, 0.5, 0.1, 0, 0.3, 0, m.accent, 10);
});
gimmickPad('control_terminal', 'CONTROL TERMINAL', 'Interactive console.', 'push', 0, [1.2, 1.6, 0.8], 0x2fe6ff, (g, m) => {
  bx(g, 1.2, 0.9, 0.7, 0, 0.45, 0, m.darkMetal);
  pl(g, 0.9, 0.6, 0, 1.0, 0.36, m.accent);
  bx(g, 1.3, 0.08, 0.8, 0, 0.94, 0, m.accentSoft);
});

// ============================ MOVEMENT ========================================

// Rails emit real RailSpec data (used by player rail-grind movement).
reg({
  id: 'rail_normal', name: 'NORMAL RAIL', cat: 'movement', size: [0.4, 0.2, 8],
  desc: '8 m grind rail (extends toward +Z).',
  params: { length: { def: 8, min: 2, max: 30, label: 'LENGTH' } },
  build: (g, m, p) => {
    const len = num(p, 'length', 8);
    const mesh = cy(g, 0.09, 0.09, len, 0, 0, len / 2 - len / 2, m.accent, 10);
    mesh.rotation.x = Math.PI / 2;
    mesh.position.set(0, 0.9, 0);
    const mesh2 = mesh.clone(); mesh2.position.y = 0.55; (mesh2.material as Mat) = m.darkMetal; g.add(mesh2);
    for (let i = 0; i <= Math.floor(len / 2); i++) bx(g, 0.08, 0.9, 0.08, 0, 0.45, i * 2 - len / 2 + len / 2, m.steel);
  },
  colliders: () => [],
  gameplay: (p) => {
    const len = num(p, 'length', 8);
    return [{ kind: 'rail', a: [0, 0.9, 0], b: [0, 0.9, len] }];
  },
});
reg({
  id: 'rail_highspeed', name: 'HIGH-SPEED RAIL', cat: 'movement', size: [0.4, 0.2, 10],
  desc: 'Boost rail (longer).',
  params: { length: { def: 10, min: 2, max: 40, label: 'LENGTH' } },
  build: (g, m, p) => {
    const len = num(p, 'length', 10);
    const mesh = cy(g, 0.11, 0.11, len, 0, 0, 0, m.gold, 10);
    mesh.rotation.x = Math.PI / 2; mesh.position.set(0, 0.95, len / 2 - len / 2 + 0); g.add(mesh);
    mesh.position.z = len / 2;
    for (let i = 0; i <= Math.floor(len / 2); i++) bx(g, 0.09, 0.95, 0.09, 0, 0.47, i * 2, m.steel);
  },
  colliders: () => [],
  gameplay: (p) => [{ kind: 'rail', a: [0, 0.95, 0], b: [0, 0.95, num(p, 'length', 10)] }],
});
reg({
  id: 'rail_magnetic', name: 'MAGNETIC RAIL', cat: 'movement', size: [0.5, 0.2, 8],
  desc: 'Magnetically levitating rail.',
  params: { length: { def: 8, min: 2, max: 30, label: 'LENGTH' } },
  build: (g, m, p) => {
    const len = num(p, 'length', 8);
    const mesh = cy(g, 0.12, 0.12, len, 0, 0, 0, m.accent, 10);
    mesh.rotation.x = Math.PI / 2; mesh.position.set(0, 1.0, len / 2); g.add(mesh);
    const halo = cy(g, 0.2, 0.2, len, 0, 0, 0, m.hologram, 10);
    halo.rotation.x = Math.PI / 2; halo.position.copy(mesh.position); g.add(halo);
  },
  colliders: () => [],
  gameplay: (p) => [{ kind: 'rail', a: [0, 1.0, 0], b: [0, 1.0, num(p, 'length', 8)] }],
});
reg({
  id: 'rail_curved', name: 'CURVED RAIL', cat: 'movement', size: [4, 0.2, 4],
  desc: 'Quarter-arc rail.',
  build: (g, m) => {
    const curve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(0, 0.9, 0), new THREE.Vector3(0, 2.4, 2), new THREE.Vector3(0, 0.9, 4),
    );
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.09, 8), m.accent);
    tube.castShadow = true; tube.userData.mbStatic = true; g.add(tube);
  },
  colliders: () => [],
  gameplay: () => [{ kind: 'rail', a: [0, 0.9, 0], b: [0, 0.9, 4] }],
});
reg({
  id: 'rail_sloped', name: 'SLOPED RAIL', cat: 'movement', size: [0.4, 3, 8],
  desc: 'Descending rail.',
  params: { drop: { def: 3, min: 0.5, max: 15, label: 'DROP' } },
  build: (g, m, p) => {
    const drop = num(p, 'drop', 3);
    const len = Math.hypot(8, drop);
    const mesh = cy(g, 0.1, 0.1, len, 0, 0, 0, m.accent, 10);
    mesh.rotation.order = 'YXZ';
    mesh.rotation.x = Math.PI / 2 - Math.atan2(drop, 8);
    mesh.position.set(0, (8 - drop) / 2 + drop / 2, 4);
    g.add(mesh);
  },
  colliders: () => [],
  gameplay: (p) => [{ kind: 'rail', a: [0, 8 - num(p, 'drop', 3), 0], b: [0, 8 - 2 * num(p, 'drop', 3), 8] }],
});
reg({
  id: 'mag_anchor', name: 'MAGNETIC ANCHOR', cat: 'movement', size: [0.8, 0.8, 0.8],
  desc: 'Swing/anchor point.',
  build: (g, m) => {
    const ringM = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.09, 10, 24), m.accent);
    ringM.position.y = 0.6; ringM.castShadow = true; ringM.userData.mbStatic = true; g.add(ringM);
    cy(g, 0.12, 0.16, 0.6, 0, 0.3, 0, m.darkMetal, 8);
  },
  colliders: () => [],
  gameplay: (p) => [{ kind: 'anchor', pos: [0, 0.6, 0], yaw: p.rotY, radius: 2.4 }],
});
reg({
  id: 'swing_point', name: 'SWING POINT', cat: 'movement', size: [0.6, 0.6, 0.6],
  desc: 'Grapple swing node.',
  build: (g, m) => {
    const s = new THREE.Mesh(new THREE.IcosahedronGeometry(0.35, 1), m.accent);
    s.position.y = 0.7; s.castShadow = true; s.userData.mbStatic = true; g.add(s);
    cy(g, 0.05, 0.05, 0.7, 0, 0.35, 0, m.steel, 6);
  },
  colliders: () => [],
  gameplay: (p) => [{ kind: 'anchor', pos: [0, 0.7, 0], yaw: p.rotY, radius: 2.0 }],
});
reg({
  id: 'zipline_point', name: 'ZIPLINE POINT', cat: 'movement', size: [0.5, 0.5, 0.5],
  desc: 'Zipline anchor.',
  build: (g, m) => {
    bx(g, 0.5, 0.5, 0.5, 0, 0.25, 0, m.darkMetal);
    const ringM = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.06, 8, 20), m.gold);
    ringM.position.y = 0.7; ringM.userData.mbStatic = true; g.add(ringM);
  },
  colliders: () => [boxCol(0.5, 0.5, 0.5, 0, 0.25, 0)],
  gameplay: (p) => [{ kind: 'anchor', pos: [0, 0.7, 0], yaw: p.rotY, radius: 1.8 }],
});
reg({
  id: 'wallrun_surface', name: 'WALL-RUN SURFACE', cat: 'movement', size: [4, 3, 0.3],
  desc: 'Grippy wall panel.',
  build: (g, m) => {
    bx(g, 4, 3, 0.24, 0, 1.5, 0, m.rubber);
    for (let i = 0; i < 6; i++) bx(g, 3.8, 0.1, 0.28, 0, 0.5 + i * 0.45, 0, m.darkMetal);
    bx(g, 4.1, 0.12, 0.3, 0, 2.95, 0, m.accentSoft);
  },
  colliders: () => [boxCol(4, 3, 0.3, 0, 1.5, 0)],
});
reg({
  id: 'dash_panel', name: 'DASH PANEL', cat: 'movement', size: [2, 0.3, 2],
  desc: 'Speed dash floor.',
  build: (g, m) => {
    bx(g, 2, 0.14, 2, 0, 0.07, 0, m.darkMetal);
    bx(g, 1.7, 0.05, 1.7, 0, 0.16, 0, m.accent);
    for (let i = -1; i <= 1; i++) bx(g, 0.16, 0.06, 1.6, i * 0.5, 0.2, 0, m.accentSoft);
  },
  colliders: () => [boxCol(2, 0.14, 2, 0, 0.07, 0)],
  gameplay: (p) => [{
    kind: 'hazard',
    box: { c: [0, 0.5, 0], h: [1.1, 0.5, 1.1] },
    hz: { kind: 'push', amount: 16, dir: [0, 0, 1], label: 'DASH' },
  }],
});
reg({
  id: 'air_boost', name: 'AIR BOOST', cat: 'movement', size: [2.4, 0.4, 2.4],
  desc: 'Updraft vent.',
  build: (g, m) => {
    cy(g, 1.2, 1.3, 0.3, 0, 0.15, 0, m.darkMetal, 14);
    cy(g, 1.0, 1.0, 0.1, 0, 0.35, 0, m.accent, 14);
    for (let i = 0; i < 3; i++) {
      const ringM = new THREE.Mesh(new THREE.TorusGeometry(0.5 + i * 0.3, 0.04, 6, 20), m.accentSoft);
      ringM.rotation.x = Math.PI / 2; ringM.position.y = 0.8 + i * 0.5; ringM.userData.mbStatic = true; g.add(ringM);
    }
  },
  colliders: () => [boxCol(2.4, 0.3, 2.4, 0, 0.15, 0)],
  gameplay: (p) => [{
    kind: 'hazard',
    box: { c: [0, 2.5, 0], h: [1.4, 2.5, 1.4] },
    hz: { kind: 'launch', amount: 12, label: 'UPDRAFT' },
  }],
});
reg({
  id: 'launch_tube', name: 'LAUNCH TUBE', cat: 'movement', size: [1.6, 4, 1.6],
  desc: 'Catapult tube.',
  build: (g, m) => {
    cy(g, 0.8, 0.9, 0.5, 0, 0.25, 0, m.darkMetal, 12);
    const tube = cy(g, 0.55, 0.55, 3.2, 0, 2.1, 0, m.steel, 12);
    tube.rotation.z = 0.5;
    bx(g, 0.2, 0.2, 2.2, 0, 1.0, 1.2, m.accentSoft);
  },
  colliders: () => [boxCol(1.6, 0.5, 1.6, 0, 0.25, 0)],
  gameplay: () => [{
    kind: 'hazard',
    box: { c: [0, 2.2, 0.8], h: [0.8, 1.6, 1.6] },
    hz: { kind: 'launch', amount: 24, label: 'TUBE' },
  }],
});
reg({
  id: 'mag_spring', name: 'MAGNETIC SPRING', cat: 'movement', size: [1.4, 1.4, 1.4],
  desc: 'Bounce pad.',
  build: (g, m) => {
    cy(g, 0.7, 0.8, 0.3, 0, 0.15, 0, m.darkMetal, 12);
    const s = new THREE.Mesh(new THREE.ConeGeometry(0.55, 0.8, 10), m.accent);
    s.position.y = 0.7; s.castShadow = true; s.userData.mbStatic = true; g.add(s);
  },
  colliders: () => [boxCol(1.4, 0.3, 1.4, 0, 0.15, 0)],
  gameplay: (p) => [{
    kind: 'hazard',
    box: { c: [0, 0.8, 0], h: [0.8, 0.8, 0.8] },
    hz: { kind: 'launch', amount: 18, label: 'SPRING' },
  }],
});

// ============================ HAZARDS =========================================

const hazardReg = (id: string, name: string, hzKind: MapHazard['kind'], amount: number, size: [number, number, number], buildFn: (g: THREE.Group, m: MaterialLib) => void, color: number): void => {
  reg({
    id, name, cat: 'hazards', size,
    desc: `${hzKind.toUpperCase()} zone.`,
    params: {
      amount: { def: amount, min: 0.5, max: 200, label: hzKind === 'damage' ? 'DPS' : 'FORCE' },
      period: { def: 0, min: 0, max: 30, label: 'PERIOD (0=always)' },
    },
    build: (g, m) => {
      // translucent volume visualization
      const vol = new THREE.Mesh(
        new THREE.BoxGeometry(size[0], size[1], size[2]),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.12, depthWrite: false, toneMapped: false }),
      );
      vol.position.set(0, size[1] / 2, 0);
      vol.userData.mbStatic = true;
      g.add(vol);
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(size[0], size[1], size[2])),
        new THREE.LineBasicMaterial({ color, toneMapped: false }),
      );
      edges.position.copy(vol.position);
      edges.userData.mbStatic = true;
      g.add(edges);
      buildFn(g, m);
    },
    colliders: () => [],
    gameplay: (p) => [{
      kind: 'hazard',
      box: { c: [0, size[1] / 2, 0], h: [size[0] / 2, size[1] / 2, size[2] / 2] },
      hz: {
        kind: hzKind, amount: num(p, 'amount', amount), label: name.toUpperCase(),
        period: num(p, 'period', 0) || undefined,
      },
    }],
  });
};

hazardReg('damage_zone', 'DAMAGE ZONE', 'damage', 20, [4, 3, 4], (g, m) => {
  bx(g, 4.2, 0.16, 4.2, 0, 0.08, 0, m.hazard);
}, 0xff4d5e);
hazardReg('push_zone', 'PUSH ZONE', 'push', 16, [4, 3, 4], () => {}, 0x2fe6ff);
hazardReg('launch_zone', 'LAUNCH ZONE', 'launch', 20, [3, 4, 3], () => {}, 0xffc94d);
hazardReg('slow_zone', 'SLOW ZONE', 'slow', 0.6, [4, 3, 4], () => {}, 0x9b5cff);
hazardReg('energy_field', 'ENERGY FIELD', 'damage', 14, [5, 2.5, 5], (g, m) => {
  pl(g, 5, 2.5, 0, 1.25, 0, m.hologram);
}, 0xb46bff);
hazardReg('crusher', 'CRUSHER', 'damage', 30, [3, 4, 3], (g, m) => {
  bx(g, 3.4, 0.5, 3.4, 0, 3.8, 0, m.darkMetal);
  bx(g, 2.8, 0.3, 2.8, 0, 3.4, 0, m.hazard);
}, 0xff6a3c);
hazardReg('rotating_hazard', 'ROTATING HAZARD', 'damage', 18, [4, 3, 4], (g, m) => {
  const arm = bx(g, 3.6, 0.3, 0.3, 0, 1.5, 0, m.hazard);
  arm.userData.mbDynamic = true;
  cy(g, 0.4, 0.4, 3, 0, 1.5, 0, m.darkMetal, 10);
}, 0xff4d8d);
hazardReg('falling_hazard', 'FALLING HAZARD', 'damage', 25, [3, 5, 3], (g, m) => {
  bx(g, 3.4, 0.6, 3.4, 0, 4.8, 0, m.darkMetal);
  bx(g, 2.8, 0.4, 2.8, 0, 4.4, 0, m.hazard);
}, 0xffa42e);
hazardReg('mag_distortion', 'MAGNETIC DISTORTION', 'push', 24, [4, 3, 4], (g, m) => {
  const s = new THREE.Mesh(new THREE.IcosahedronGeometry(0.9, 1), m.accent);
  s.position.y = 1.5; s.userData.mbDynamic = true; g.add(s);
}, 0x9b5cff);
hazardReg('periodic_hazard', 'PERIODIC HAZARD', 'damage', 22, [3.5, 3, 3.5], (g, m) => {
  bx(g, 3.8, 0.14, 3.8, 0, 0.07, 0, m.hazard);
}, 0xff4d5e);

// ============================ OBJECTIVES ======================================

const teamColor = (team: Team): number => (team === 0 ? 0x2fe6ff : 0xffa02e);

const objectiveReg = (id: string, name: string, desc: string, buildFn: (g: THREE.Group, m: MaterialLib, team: Team) => void, gp: (p: CustomStagePlacement) => GameplayContribution[], params?: Record<string, PrefabParam>): void => {
  reg({
    id, name, cat: 'objectives', size: [3, 3, 3], desc,
    params: { team: { def: 'cyan', label: 'TEAM' }, ...(params ?? {}) },
    teamTint: true,
    build: (g, m, p) => buildFn(g, m, str(p, 'team', 'cyan') === 'amber' ? 1 : 0),
    colliders: () => [],
    gameplay: gp,
  });
};

objectiveReg('flux_core', 'FLUX CORE', 'Relay objective core.', (g, m, t) => {
  const c = teamColor(t);
  const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.8, 1), new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 2.2, metalness: 0.3, roughness: 0.3, toneMapped: false }));
  core.position.y = 1.4; core.userData.mbStatic = true; core.userData.mbDynamic = true; g.add(core);
  cy(g, 1.1, 1.3, 0.3, 0, 0.15, 0, m.darkMetal, 12);
}, (p) => [{ kind: 'core', pos: [0, 1.4, 0] }]);
objectiveReg('core_goal', 'CORE GOAL', 'Team goal zone.', (g, m, t) => {
  const c = teamColor(t);
  pl(g, 3, 3, 0, 1.6, 0, new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.25, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
  bx(g, 3.2, 0.2, 0.3, 0, 3.1, 0, new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 1.8, toneMapped: false }));
  bx(g, 3.2, 0.2, 0.3, 0, 0.1, 0, new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 1.8, toneMapped: false }));
}, (p) => [{ kind: 'goal', team: str(p, 'team', 'cyan') === 'amber' ? 1 : 0, center: [0, 1.6, 0], half: [1.5, 1.6, 0.8] }]);
objectiveReg('team_goal', 'TEAM GOAL', 'Team objective marker.', (g, m, t) => {
  const c = teamColor(t);
  const s = new THREE.Mesh(new THREE.OctahedronGeometry(0.9), new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 2.0, toneMapped: false }));
  s.position.y = 1.6; s.userData.mbStatic = true; g.add(s);
}, (p) => [{ kind: 'goal', team: str(p, 'team', 'cyan') === 'amber' ? 1 : 0, center: [0, 1.6, 0], half: [1.2, 1.2, 1.2] }]);
objectiveReg('convoy_core', 'CONVOY CORE', 'Escort objective.', (g, m) => {
  bx(g, 1.6, 1.6, 1.6, 0, 0.8, 0, m.gold);
  bx(g, 1.7, 0.2, 1.7, 0, 0.8, 0, m.accent);
}, () => [{ kind: 'core', pos: [0, 0.8, 0] }]);
objectiveReg('checkpoint', 'CHECKPOINT', 'Race checkpoint gate.', (g, m) => {
  bx(g, 0.4, 3, 0.4, -1.8, 1.5, 0, m.darkMetal);
  bx(g, 0.4, 3, 0.4, 1.8, 1.5, 0, m.darkMetal);
  bx(g, 4, 0.4, 0.5, 0, 3, 0, m.panel);
  pl(g, 3.4, 2.4, 0, 1.4, 0, m.hologram);
}, () => []);
objectiveReg('orb_spawn', 'ORB SPAWN', 'Orb chase spawn.', (g, m) => {
  const orb = new THREE.Mesh(new THREE.SphereGeometry(0.6, 16, 12), new THREE.MeshStandardMaterial({ color: 0xb46bff, emissive: 0xb46bff, emissiveIntensity: 2.4, toneMapped: false }));
  orb.position.y = 1.6; orb.userData.mbStatic = true; g.add(orb);
  cy(g, 0.8, 1, 0.3, 0, 0.15, 0, m.darkMetal, 10);
}, () => [{ kind: 'core', pos: [0, 1.6, 0] }]);
objectiveReg('titan_spawn', 'TITAN SPAWN', 'Titan boss spawn.', (g, m) => {
  cy(g, 2.2, 2.8, 0.5, 0, 0.25, 0, m.darkMetal, 8);
  const eye = new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 10), new THREE.MeshStandardMaterial({ color: 0xff4d5e, emissive: 0xff4d5e, emissiveIntensity: 3, toneMapped: false }));
  eye.position.y = 3.4; eye.userData.mbStatic = true; g.add(eye);
  bx(g, 0.4, 3, 0.4, 0, 1.5, 0, m.darkMetal);
}, () => []);
objectiveReg('relic', 'RELIC', 'Collectible relic.', (g, m) => {
  const r = new THREE.Mesh(new THREE.OctahedronGeometry(0.7), new THREE.MeshStandardMaterial({ color: 0x4dffa8, emissive: 0x4dffa8, emissiveIntensity: 2.2, toneMapped: false }));
  r.position.y = 1.5; r.userData.mbStatic = true; g.add(r);
  cy(g, 0.06, 0.06, 1.2, 0, 0.6, 0, m.steel, 6);
}, () => [{ kind: 'core', pos: [0, 1.5, 0] }]);
objectiveReg('extraction_point', 'EXTRACTION POINT', 'Extraction zone.', (g, m) => {
  const c = 0x4dffa8;
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.1, 6, 16, 1, true), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
  beam.position.y = 3; beam.userData.mbStatic = true; g.add(beam);
  ring(g, 1.6, 2.0, 0, 0.05, 0, new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
}, () => []);
objectiveReg('salvage_gate', 'SALVAGE GATE', 'Team salvage gate.', (g, m, t) => {
  const c = teamColor(t);
  pl(g, 3, 2.6, 0, 1.5, 0, new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
  bx(g, 3.2, 0.2, 0.3, 0, 2.9, 0, new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 1.6, toneMapped: false }));
}, (p) => [{ kind: 'goal', team: str(p, 'team', 'cyan') === 'amber' ? 1 : 0, center: [0, 1.5, 0], half: [1.5, 1.5, 0.8] }]);
objectiveReg('salvage_resource', 'SALVAGE RESOURCE', 'Resource node.', (g, m) => {
  const r = new THREE.Mesh(new THREE.OctahedronGeometry(0.8), new THREE.MeshStandardMaterial({ color: 0xffc94d, emissive: 0xffc94d, emissiveIntensity: 1.8, toneMapped: false }));
  r.position.y = 1.2; r.userData.mbStatic = true; g.add(r);
  cy(g, 0.7, 0.9, 0.4, 0, 0.2, 0, m.darkMetal, 8);
}, () => [{ kind: 'core', pos: [0, 1.2, 0] }]);
objectiveReg('boss_spawn', 'BOSS SPAWN', 'Boss encounter spawn.', (g, m) => {
  const ringM = new THREE.Mesh(new THREE.TorusGeometry(1.6, 0.12, 10, 32), new THREE.MeshStandardMaterial({ color: 0xff4d5e, emissive: 0xff4d5e, emissiveIntensity: 2, toneMapped: false }));
  ringM.rotation.x = Math.PI / 2; ringM.position.y = 0.1; ringM.userData.mbStatic = true; g.add(ringM);
  cy(g, 1.8, 2.2, 0.4, 0, 0.2, 0, m.darkMetal, 8);
}, () => []);
objectiveReg('wave_spawn', 'SURVIVAL WAVE SPAWN', 'Enemy wave spawn.', (g, m) => {
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    bx(g, 0.5, 1.4, 0.5, Math.cos(a) * 1.4, 0.7, Math.sin(a) * 1.4, m.hazard, a);
  }
  cy(g, 0.8, 1, 0.3, 0, 0.15, 0, m.darkMetal, 10);
}, () => []);
objectiveReg('capture_zone', 'CAPTURE ZONE', 'Zone control area.', (g, m, t) => {
  const c = teamColor(t);
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 0.1, 24), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.2, depthWrite: false, toneMapped: false }));
  disc.position.y = 0.06; disc.userData.mbStatic = true; g.add(disc);
  ring(g, 2.0, 2.3, 0, 0.08, 0, new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
}, (p) => [{ kind: 'goal', team: str(p, 'team', 'cyan') === 'amber' ? 1 : 0, center: [0, 0.5, 0], half: [2.2, 0.5, 2.2] }]);
objectiveReg('objective_marker', 'OBJECTIVE MARKER', 'Generic objective beacon.', (g, m) => {
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.4, 5, 10, 1, true), new THREE.MeshBasicMaterial({ color: 0xffc94d, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
  beam.position.y = 2.5; beam.userData.mbStatic = true; g.add(beam);
}, () => []);

// ============================ SPAWN & REVIVAL ==================================

const spawnReg = (id: string, name: string, team: Team | 'any', buildFn: (g: THREE.Group, m: MaterialLib, t: Team | 'any') => void): void => {
  reg({
    id, name, cat: 'spawns', size: [2, 0.4, 2], desc: `${name} marker.`,
    teamTint: true,
    build: (g, m, p) => buildFn(g, m, team === 'any' ? 'any' : str(p, 'team', team === 0 ? 'cyan' : 'amber') === 'amber' ? 1 : 0),
    colliders: () => [],
    gameplay: (p) => [{
      kind: 'spawn',
      pos: [0, 0.2, 0],
      yaw: p.rotY,
      team: team === 'any' ? 'any' : str(p, 'team', team === 0 ? 'cyan' : 'amber') === 'amber' ? 1 : 0,
    }],
  });
};

const spawnPad = (g: THREE.Group, m: MaterialLib, t: Team | 'any'): void => {
  const c = t === 'any' ? 0xe8f4ff : teamColor(t as Team);
  const pad = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.2, 0.2, 20), new THREE.MeshStandardMaterial({ color: 0x263442, metalness: 0.7, roughness: 0.4 }));
  pad.position.y = 0.1; pad.receiveShadow = true; pad.userData.mbStatic = true; g.add(pad);
  ring(g, 0.7, 0.95, 0, 0.22, 0, new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
  const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.5, 3, 12, 1, true), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
  beacon.position.y = 1.7; beacon.userData.mbStatic = true; g.add(beacon);
};

spawnReg('spawn_cyan', 'CYAN PLAYER SPAWN', 0, spawnPad);
spawnReg('spawn_amber', 'AMBER PLAYER SPAWN', 1, spawnPad);
spawnReg('spawn_ffa', 'FREE-FOR-ALL SPAWN', 'any', spawnPad);
spawnReg('respawn_point', 'RESPAWN POINT', 'any', (g, m, t) => {
  spawnPad(g, m, t);
  bx(g, 0.16, 1.6, 0.16, -0.8, 0.8, -0.8, m.steel);
  bx(g, 0.16, 1.6, 0.16, 0.8, 0.8, -0.8, m.steel);
  bx(g, 1.8, 0.16, 0.16, 0, 1.6, -0.8, m.steel);
});
spawnReg('revival_cyan', 'CYAN REVIVAL POINT', 0, (g, m, t) => {
  const c = teamColor(t as Team);
  cy(g, 0.9, 1.1, 0.3, 0, 0.15, 0, m.darkMetal, 12);
  const ringM = new THREE.Mesh(new THREE.TorusGeometry(0.8, 0.1, 8, 24), new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 2, toneMapped: false }));
  ringM.rotation.x = Math.PI / 2; ringM.position.y = 0.5; ringM.userData.mbStatic = true; g.add(ringM);
});
spawnReg('revival_amber', 'AMBER REVIVAL POINT', 1, (g, m, t) => {
  const c = teamColor(t as Team);
  cy(g, 0.9, 1.1, 0.3, 0, 0.15, 0, m.darkMetal, 12);
  const ringM = new THREE.Mesh(new THREE.TorusGeometry(0.8, 0.1, 8, 24), new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 2, toneMapped: false }));
  ringM.rotation.x = Math.PI / 2; ringM.position.y = 0.5; ringM.userData.mbStatic = true; g.add(ringM);
});
spawnReg('spawn_deck', 'TEAM SPAWN DECK', 'any', (g, m, t) => {
  spawnPad(g, m, t);
  bx(g, 4, 0.3, 4, 0, -0.15, 0, m.panelDark);
  for (const sx of [-1.8, 1.8]) for (const sz of [-1.8, 1.8]) bx(g, 0.18, 1.4, 0.18, sx, 0.7, sz, m.steel);
});
spawnReg('safe_spawn_zone', 'SAFE SPAWN ZONE', 'any', (g, m) => {
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 0.12, 24), new THREE.MeshBasicMaterial({ color: 0x4dffa8, transparent: true, opacity: 0.18, depthWrite: false, toneMapped: false }));
  disc.position.y = 0.06; disc.userData.mbStatic = true; g.add(disc);
  ring(g, 2.2, 2.5, 0, 0.08, 0, new THREE.MeshBasicMaterial({ color: 0x4dffa8, transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
});
// revival/respawn/deck/zone prefabs emit BOTH spawn and respawn contributions.
const RESPAWN_TEAM: Record<string, Team | 'any'> = {
  revival_cyan: 0, revival_amber: 1, respawn_point: 'any', spawn_deck: 'any', safe_spawn_zone: 'any',
};
for (const [id, team] of Object.entries(RESPAWN_TEAM)) {
  const def = PREFABS.find((d) => d.id === id);
  if (def) {
    const base = def.gameplay!;
    def.gameplay = (p) => [
      ...base(p),
      { kind: 'respawn' as const, pos: [0, 0.4, 0] as [number, number, number], yaw: p.rotY, team },
    ];
  }
}

// ============================ ENVIRONMENT & DECOR ==============================

const decorReg = (id: string, name: string, size: [number, number, number], solid: boolean, buildFn: (g: THREE.Group, m: MaterialLib) => void, colliders?: ColliderPart[]): void => {
  reg({
    id, name, cat: 'decor', size,
    desc: `${name} decoration.`,
    params: { solid: { def: solid, label: 'SOLID' } },
    build: buildFn,
    colliders: (p) => (bool(p, 'solid', solid) ? colliders ?? [boxCol(size[0], size[1], size[2], 0, size[1] / 2, 0)] : []),
  });
};

decorReg('light_pole', 'LIGHT POLE', [0.4, 5, 0.4], true, (g, m) => {
  cy(g, 0.12, 0.18, 5, 0, 2.5, 0, m.darkMetal, 8);
  bx(g, 0.9, 0.14, 0.4, 0.3, 4.9, 0, m.darkMetal);
  bx(g, 0.7, 0.08, 0.3, 0.3, 4.82, 0, m.accent);
});
decorReg('neon_sign', 'NEON SIGN', [3, 1.6, 0.3], false, (g, m) => {
  bx(g, 3, 1.6, 0.12, 0, 1.4, 0, m.darkMetal);
  pl(g, 2.7, 1.3, 0, 1.4, 0.08, m.accent);
  bx(g, 3.1, 0.12, 0.16, 0, 2.3, 0, m.accentSoft);
});
decorReg('billboard', 'BILLBOARD', [4, 2.4, 0.4], true, (g, m) => {
  bx(g, 4, 2.4, 0.2, 0, 2.2, 0, m.panelDark);
  pl(g, 3.6, 2.0, 0, 2.2, 0.12, m.hologram);
  bx(g, 0.2, 2.2, 0.2, -1.8, 1.1, 0, m.steel);
  bx(g, 0.2, 2.2, 0.2, 1.8, 1.1, 0, m.steel);
}, [boxCol(4, 2.4, 0.4, 0, 2.2, 0), boxCol(0.2, 2.2, 0.2, -1.8, 1.1, 0), boxCol(0.2, 2.2, 0.2, 1.8, 1.1, 0)]);
decorReg('vent', 'VENT', [1.4, 1.2, 1.4], true, (g, m) => {
  bx(g, 1.4, 1.2, 1.4, 0, 0.6, 0, m.darkMetal);
  cy(g, 0.5, 0.5, 0.2, 0, 1.25, 0, m.steel, 12);
  for (let i = 0; i < 4; i++) bx(g, 1.0, 0.06, 0.1, 0, 0.3 + i * 0.28, 0.72, m.steel);
});
decorReg('pipe', 'PIPE', [0.5, 0.5, 4], true, (g, m) => {
  const pipe = cy(g, 0.22, 0.22, 4, 0, 0.25, 0, m.steel, 10);
  pipe.rotation.x = Math.PI / 2; pipe.position.set(0, 0.25, 2); g.add(pipe);
  cy(g, 0.3, 0.3, 0.2, 0, 0.25, 0, m.darkMetal, 10);
}, [boxCol(0.5, 0.5, 4, 0, 0.25, 2)]);
decorReg('cable', 'CABLE', [0.3, 3, 0.3], false, (g, m) => {
  const c = cy(g, 0.05, 0.05, 3, 0, 1.5, 0, m.darkMetal, 6);
  c.userData.mbDynamic = false;
});
decorReg('small_machine', 'SMALL MACHINE', [1.4, 1.8, 1.4], true, (g, m) => {
  bx(g, 1.4, 1.4, 1.4, 0, 0.7, 0, m.panelDark);
  cy(g, 0.4, 0.5, 0.4, 0, 1.6, 0, m.steel, 10);
  bx(g, 1.5, 0.14, 1.5, 0, 1.42, 0, m.accentSoft);
});
decorReg('large_machine', 'LARGE MACHINE', [3, 2.6, 2.4], true, (g, m) => {
  bx(g, 3, 2.6, 2.4, 0, 1.3, 0, m.panelDark);
  bx(g, 2.4, 1.6, 0.2, 0, 1.5, 1.25, m.darkMetal);
  for (let i = 0; i < 3; i++) cy(g, 0.18, 0.18, 2.8, -1 + i * 1, 1.4, -1.4, m.steel, 8);
  bx(g, 3.1, 0.16, 2.5, 0, 2.5, 0, m.accentSoft);
}, [boxCol(3, 2.6, 2.4, 0, 1.3, 0)]);
decorReg('industrial_device', 'INDUSTRIAL DEVICE', [2, 2.2, 2], true, (g, m) => {
  cy(g, 0.9, 1.1, 2.2, 0, 1.1, 0, m.darkMetal, 10);
  cy(g, 0.5, 0.5, 0.4, 0, 2.3, 0, m.accent, 10);
  bx(g, 2.1, 0.3, 2.1, 0, 0.15, 0, m.panelDark);
}, [boxCol(2, 2.2, 2, 0, 1.1, 0)]);
decorReg('crane', 'CRANE', [6, 7, 2], true, (g, m) => {
  bx(g, 0.5, 7, 0.5, -2.8, 3.5, 0, m.darkMetal);
  bx(g, 0.5, 7, 0.5, 2.8, 3.5, 0, m.darkMetal);
  bx(g, 6.4, 0.6, 1, 0, 7, 0, m.panel);
  bx(g, 0.3, 2.4, 0.3, 2.2, 5.6, 0, m.steel);
  bx(g, 0.8, 0.5, 0.8, 2.2, 4.2, 0, m.hazard);
}, [boxCol(0.5, 7, 0.5, -2.8, 3.5, 0), boxCol(0.5, 7, 0.5, 2.8, 3.5, 0), boxCol(6.4, 0.6, 1, 0, 7, 0), boxCol(0.8, 0.5, 0.8, 2.2, 4.2, 0)]);
decorReg('fence', 'FENCE', [4, 1.4, 0.2], false, (g, m) => {
  for (let i = -2; i <= 2; i++) bx(g, 0.08, 1.4, 0.08, i * 1, 0.7, 0, m.steel);
  bx(g, 4, 0.08, 0.06, 0, 1.3, 0, m.steel);
  bx(g, 4, 0.08, 0.06, 0, 0.7, 0, m.accentSoft);
});
decorReg('railing', 'RAILING', [4, 1.1, 0.3], true, (g, m) => {
  for (let i = -2; i <= 2; i++) bx(g, 0.07, 1.1, 0.07, i * 1, 0.55, 0, m.steel);
  bx(g, 4, 0.06, 0.08, 0, 1.05, 0, m.steel);
  bx(g, 4, 0.05, 0.06, 0, 0.55, 0, m.accentSoft);
}, [boxCol(4, 1.1, 0.12, 0, 0.55, 0)]);
decorReg('generator', 'GENERATOR', [1.8, 1.6, 1.4], true, (g, m) => {
  bx(g, 1.8, 1.4, 1.4, 0, 0.7, 0, m.panelDark);
  cy(g, 0.5, 0.5, 0.3, 0, 1.55, 0, m.steel, 12);
  bx(g, 1.9, 0.14, 1.5, 0, 1.42, 0, m.accentSoft);
  bx(g, 0.4, 0.6, 0.1, 0.6, 0.5, 0.72, m.accent);
});
decorReg('energy_core_decor', 'ENERGY CORE DECOR', [1.6, 3, 1.6], false, (g, m) => {
  cy(g, 0.8, 1.0, 0.4, 0, 0.2, 0, m.darkMetal, 10);
  const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.6, 1), new THREE.MeshStandardMaterial({ color: 0x2fe6ff, emissive: 0x2fe6ff, emissiveIntensity: 2.4, toneMapped: false }));
  core.position.y = 1.8; core.userData.mbStatic = true; g.add(core);
  cy(g, 0.9, 0.9, 0.1, 0, 1.1, 0, m.steel, 10);
});
decorReg('warning_light', 'WARNING LIGHT', [0.5, 2.4, 0.5], true, (g, m) => {
  cy(g, 0.08, 0.12, 2.4, 0, 1.2, 0, m.darkMetal, 6);
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), new THREE.MeshStandardMaterial({ color: 0xff4d5e, emissive: 0xff4d5e, emissiveIntensity: 3, toneMapped: false }));
  lamp.position.y = 2.5; lamp.userData.mbStatic = true; g.add(lamp);
});
decorReg('floor_light', 'FLOOR LIGHT', [1, 0.2, 1], false, (g, m) => {
  const strip = bx(g, 1, 0.06, 1, 0, 0.03, 0, m.accent);
  strip.castShadow = false;
});
decorReg('wall_light', 'WALL LIGHT', [0.8, 0.5, 0.3], false, (g, m) => {
  bx(g, 0.8, 0.16, 0.2, 0, 0.9, 0, m.darkMetal);
  bx(g, 0.6, 0.06, 0.24, 0, 0.8, 0, m.accent);
});
decorReg('suspended_light', 'SUSPENDED LIGHT', [1.4, 0.3, 1.4], false, (g, m) => {
  cy(g, 0.03, 0.03, 1.4, 0, 2.2, 0, m.steel, 6);
  const shade = cy(g, 0.7, 0.3, 0.3, 0, 1.4, 0, m.darkMetal, 12);
  shade.userData.mbStatic = true;
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), new THREE.MeshStandardMaterial({ color: 0xfff3d6, emissive: 0xfff3d6, emissiveIntensity: 2.4, toneMapped: false }));
  bulb.position.y = 1.3; bulb.userData.mbStatic = true; g.add(bulb);
});
decorReg('container_stack', 'CONTAINER STACK', [3, 3.6, 2.4], true, (g, m) => {
  bx(g, 3, 2.6, 2.4, 0, 1.3, 0, m.panelDark);
  bx(g, 3, 1.0, 2.4, 0.3, 3.1, 0.2, m.panel, 0.15);
}, [boxCol(3, 2.6, 2.4, 0, 1.3, 0), boxCol(3, 1.0, 2.4, 0.3, 3.1, 0.2)]);
decorReg('background_structure', 'BACKGROUND STRUCTURE', [8, 12, 8], false, (g, m) => {
  bx(g, 8, 12, 8, 0, 6, 0, m.panelDark);
  for (let i = 0; i < 4; i++) bx(g, 8.2, 0.3, 8.2, 0, 2 + i * 3, 0, m.darkMetal);
});

// ============================ lookups =========================================

export const PREFAB_MAP = new Map<string, PrefabDef>(PREFABS.map((p) => [p.id, p]));

export const prefabsByCategory = (cat: StageCategory): PrefabDef[] => PREFABS.filter((p) => p.cat === cat);

/** Validate a prefab id (unknown → null). */
export const prefabById = (id: string): PrefabDef | null => PREFAB_MAP.get(id) ?? null;

/** Sanitize prefab params against its schema. */
export function sanitizeParams(def: PrefabDef, raw: unknown): Record<string, number | string | boolean> | undefined {
  if (!def.params || !raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const out: Record<string, number | string | boolean> = {};
  for (const [k, spec] of Object.entries(def.params)) {
    const v = src[k];
    if (typeof spec.def === 'number') {
      if (typeof v === 'number' && Number.isFinite(v)) {
        out[k] = spec.min !== undefined || spec.max !== undefined
          ? Math.min(spec.max ?? Infinity, Math.max(spec.min ?? -Infinity, v))
          : v;
      }
    } else if (typeof spec.def === 'string') {
      if (typeof v === 'string') out[k] = v;
    } else if (typeof v === 'boolean') out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

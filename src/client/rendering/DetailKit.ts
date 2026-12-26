// ---------------------------------------------------------------------------
// MAGNET BREAK — DETAIL KIT
//
// Shared hard-surface detail helpers used by weapons, characters, enemies,
// city architecture and stage prefabs. Everything returns positioned
// Object3Ds so callers can place/rotate them freely. Materials are always
// passed in — never created here — so the existing material caches keep
// working and draw calls stay batched.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export type DKMat = THREE.Material;

const rbox = (w: number, h: number, d: number, r = 0.008): THREE.BufferGeometry =>
  new RoundedBoxGeometry(w, h, d, 2, Math.min(r, Math.min(w, h, d) * 0.45));

const mesh = (geo: THREE.BufferGeometry, m: DKMat, x = 0, y = 0, z = 0): THREE.Mesh => {
  const me = new THREE.Mesh(geo, m);
  me.position.set(x, y, z);
  return me;
};

// ---------------------------------------------------------------------------
// FASTENERS
// ---------------------------------------------------------------------------

/** Hex-head bolt with a slot line. `axis` is the shaft direction. */
export const dkBolt = (
  m: DKMat, slotMat: DKMat,
  r = 0.007, x = 0, y = 0, z = 0, axis: 'x' | 'y' | 'z' = 'z',
): THREE.Group => {
  const g = new THREE.Group();
  const head = mesh(new THREE.CylinderGeometry(r * 1.5, r * 1.5, r * 0.9, 6), m);
  const shaft = mesh(new THREE.CylinderGeometry(r * 0.8, r * 0.8, r * 2.2, 6), m);
  shaft.position.y = -r * 1.4;
  const slot = mesh(new THREE.BoxGeometry(r * 2.4, r * 0.28, r * 0.3), slotMat, 0, r * 0.48, 0);
  g.add(head, shaft, slot);
  // cylinder axis is +Y by default: 'y' needs no rotation, 'z' tips forward
  if (axis === 'x') g.rotation.z = Math.PI / 2;
  else if (axis === 'z') g.rotation.x = Math.PI / 2;
  g.position.set(x, y, z);
  return g;
};

/** Round rivet — domed head only. */
export const dkRivet = (m: DKMat, r = 0.005, x = 0, y = 0, z = 0): THREE.Mesh =>
  mesh(new THREE.SphereGeometry(r, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2), m, x, y, z);

/** Hinge: two plates + cross pin. */
export const dkHinge = (m: DKMat, pinMat: DKMat, w = 0.05, x = 0, y = 0, z = 0, axis: 'x' | 'y' | 'z' = 'x'): THREE.Group => {
  const g = new THREE.Group();
  const p1 = mesh(rbox(w, w * 0.7, 0.006), m, -w * 0.55, 0, 0);
  const p2 = mesh(rbox(w, w * 0.7, 0.006), m, w * 0.55, 0, 0);
  const pin = mesh(new THREE.CylinderGeometry(w * 0.14, w * 0.14, w * 2.4, 8), pinMat);
  pin.rotation.z = Math.PI / 2;
  g.add(p1, p2, pin);
  if (axis === 'y') g.rotation.x = Math.PI / 2;
  else if (axis === 'z') g.rotation.y = Math.PI / 2;
  g.position.set(x, y, z);
  return g;
};

// ---------------------------------------------------------------------------
// PANELS & SURFACE BREAK-UP
// ---------------------------------------------------------------------------

/** Recessed panel: dark inset + thin bright frame. Faces +Z by default. */
export const dkPanel = (
  frameMat: DKMat, insetMat: DKMat,
  w: number, h: number, depth = 0.006, x = 0, y = 0, z = 0,
): THREE.Group => {
  const g = new THREE.Group();
  const inset = mesh(rbox(w - 0.012, h - 0.012, depth, 0.004), insetMat, 0, 0, -depth * 0.4);
  const ft = 0.006;
  g.add(inset);
  g.add(mesh(rbox(w, ft, depth + 0.004, 0.002), frameMat, 0, h / 2 - ft / 2, 0));
  g.add(mesh(rbox(w, ft, depth + 0.004, 0.002), frameMat, 0, -h / 2 + ft / 2, 0));
  g.add(mesh(rbox(ft, h - ft * 2, depth + 0.004, 0.002), frameMat, -w / 2 + ft / 2, 0, 0));
  g.add(mesh(rbox(ft, h - ft * 2, depth + 0.004, 0.002), frameMat, w / 2 - ft / 2, 0, 0));
  g.position.set(x, y, z);
  return g;
};

/** Thin dark seam line — breaks up large flat faces. */
export const dkSeam = (m: DKMat, w: number, axis: 'x' | 'y' | 'z' = 'x', x = 0, y = 0, z = 0): THREE.Mesh => {
  const dims: [number, number, number] = axis === 'x' ? [w, 0.006, 0.004] : axis === 'y' ? [0.006, w, 0.004] : [0.004, 0.006, w];
  return mesh(rbox(dims[0], dims[1], dims[2], 0.001), m, x, y, z);
};

/** Vent: frame + `count` angled slats. Faces +Z. */
export const dkVent = (
  frameMat: DKMat, slatMat: DKMat,
  w: number, h: number, count = 4, x = 0, y = 0, z = 0,
): THREE.Group => {
  const g = new THREE.Group();
  const d = 0.01;
  g.add(mesh(rbox(w, 0.008, d, 0.002), frameMat, 0, h / 2, 0));
  g.add(mesh(rbox(w, 0.008, d, 0.002), frameMat, 0, -h / 2, 0));
  g.add(mesh(rbox(0.008, h, d, 0.002), frameMat, -w / 2, 0, 0));
  g.add(mesh(rbox(0.008, h, d, 0.002), frameMat, w / 2, 0, 0));
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0.5 : i / (count - 1);
    const slat = mesh(rbox(w - 0.016, h / count * 0.55, d * 0.6, 0.001), slatMat, 0, -h / 2 + (i + 0.5) * (h / count), 0.002);
    slat.rotation.x = -0.5;
    g.add(slat);
    void t;
  }
  g.position.set(x, y, z);
  return g;
};

/** Perforated grille plate — grid of dark holes on a frame. */
export const dkGrille = (
  frameMat: DKMat, holeMat: DKMat,
  w: number, h: number, cols = 6, rows = 4, x = 0, y = 0, z = 0,
): THREE.Group => {
  const g = new THREE.Group();
  g.add(mesh(rbox(w, h, 0.008, 0.003), frameMat));
  const hw = (w - 0.02) / cols;
  const hh = (h - 0.02) / rows;
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      g.add(mesh(rbox(hw * 0.55, hh * 0.55, 0.006, 0.002), holeMat,
        -w / 2 + 0.01 + (i + 0.5) * hw, -h / 2 + 0.01 + (j + 0.5) * hh, 0.005));
    }
  }
  g.position.set(x, y, z);
  return g;
};

/** Heat-sink block: base + fin array. */
export const dkHeatSink = (
  baseMat: DKMat, finMat: DKMat,
  w: number, h: number, fins = 6, x = 0, y = 0, z = 0,
): THREE.Group => {
  const g = new THREE.Group();
  g.add(mesh(rbox(w, h * 0.3, 0.03, 0.004), baseMat));
  const fw = (w - 0.01) / fins;
  for (let i = 0; i < fins; i++) {
    g.add(mesh(rbox(fw * 0.6, h * 0.7, 0.012, 0.002), finMat,
      -w / 2 + 0.005 + (i + 0.5) * fw, h * 0.15, 0.015));
  }
  g.position.set(x, y, z);
  return g;
};

// ---------------------------------------------------------------------------
// STRUCTURAL
// ---------------------------------------------------------------------------

/** Pipe run along Z with two flange rings. */
export const dkPipe = (
  m: DKMat, flangeMat: DKMat,
  r: number, len: number, x = 0, y = 0, z = 0,
): THREE.Group => {
  const g = new THREE.Group();
  const pipe = mesh(new THREE.CylinderGeometry(r, r, len, 10), m);
  pipe.rotation.x = Math.PI / 2;
  g.add(pipe);
  for (const s of [-1, 1]) {
    const f = mesh(new THREE.CylinderGeometry(r * 1.45, r * 1.45, r * 0.7, 10), flangeMat, 0, 0, (s * len) / 2);
    f.rotation.x = Math.PI / 2;
    g.add(f);
  }
  g.position.set(x, y, z);
  return g;
};

/** Cable: tube along a quadratic bezier sag. */
export const dkCable = (
  m: DKMat, r: number,
  x0: number, y0: number, z0: number,
  x1: number, y1: number, z1: number,
  sag = 0.05,
): THREE.Mesh => {
  const mid = new THREE.Vector3((x0 + x1) / 2, Math.min(y0, y1) - sag, (z0 + z1) / 2);
  const curve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(x0, y0, z0), mid, new THREE.Vector3(x1, y1, z1),
  );
  return new THREE.Mesh(new THREE.TubeGeometry(curve, 8, r, 6), m);
};

/** Hydraulic strut: cylinder + collar rings + rod tip. */
export const dkStrut = (
  bodyMat: DKMat, collarMat: DKMat,
  len: number, r = 0.02, x = 0, y = 0, z = 0,
): THREE.Group => {
  const g = new THREE.Group();
  const bodyMesh = mesh(new THREE.CylinderGeometry(r, r * 1.1, len * 0.7, 8), bodyMat, 0, -len * 0.1, 0);
  const rod = mesh(new THREE.CylinderGeometry(r * 0.7, r * 0.7, len * 0.5, 8), collarMat, 0, len * 0.32, 0);
  g.add(bodyMesh, rod);
  for (const s of [-1, 1]) {
    g.add(mesh(new THREE.CylinderGeometry(r * 1.6, r * 1.6, r * 0.5, 8), collarMat, 0, s * len * 0.38, 0));
  }
  g.position.set(x, y, z);
  return g;
};

/** Angled edge trim / spoiler strip. Faces +Z. */
export const dkTrim = (m: DKMat, w: number, d: number, x = 0, y = 0, z = 0, tiltX = 0): THREE.Mesh => {
  const me = mesh(rbox(w, 0.012, d, 0.004), m, x, y, z);
  me.rotation.x = tiltX;
  return me;
};

/** Rubber foot pad with tread ribs. Faces +Y. */
export const dkFootPad = (m: DKMat, ribMat: DKMat, w: number, d: number, x = 0, y = 0, z = 0): THREE.Group => {
  const g = new THREE.Group();
  g.add(mesh(rbox(w, 0.02, d, 0.006), m));
  const ribs = Math.max(2, Math.floor(d / 0.03));
  for (let i = 0; i < ribs; i++) {
    g.add(mesh(rbox(w * 0.85, 0.008, 0.008, 0.002), ribMat,
      0, 0.012, -d / 2 + 0.015 + (i + 0.5) * (d - 0.03) / ribs));
  }
  g.position.set(x, y, z);
  return g;
};

/** Small status display: dark bezel + emissive screen. Faces +Z. */
export const dkDisplay = (
  bezelMat: DKMat, screenMat: DKMat,
  w: number, h: number, x = 0, y = 0, z = 0,
): THREE.Group => {
  const g = new THREE.Group();
  g.add(mesh(rbox(w, h, 0.014, 0.004), bezelMat));
  g.add(mesh(rbox(w - 0.016, h - 0.016, 0.008, 0.002), screenMat, 0, 0, 0.006));
  g.position.set(x, y, z);
  return g;
};

/** Antenna: whip + tip bead. Points +Y. */
export const dkAntenna = (m: DKMat, tipMat: DKMat, h: number, r = 0.004, x = 0, y = 0, z = 0): THREE.Group => {
  const g = new THREE.Group();
  const whip = mesh(new THREE.CylinderGeometry(r * 0.4, r, h, 6), m, 0, h / 2, 0);
  const tip = mesh(new THREE.SphereGeometry(r * 1.6, 8, 6), tipMat, 0, h, 0);
  g.add(whip, tip);
  g.position.set(x, y, z);
  return g;
};

/** Fan/grille wheel: hub + `blades` angled plates. Faces +Z. */
export const dkFan = (
  hubMat: DKMat, bladeMat: DKMat,
  r: number, blades = 5, x = 0, y = 0, z = 0,
): THREE.Group => {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(r * 0.28, r * 0.28, 0.02, 12), hubMat));
  const ring = mesh(new THREE.TorusGeometry(r * 0.92, r * 0.05, 6, 20), hubMat);
  g.add(ring);
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2;
    const b = mesh(rbox(r * 0.7, r * 0.18, 0.012, 0.004), bladeMat,
      Math.cos(a) * r * 0.55, Math.sin(a) * r * 0.55, 0);
    b.rotation.z = a + 0.6;
    g.add(b);
  }
  g.position.set(x, y, z);
  return g;
};

/** Bolt circle: `n` bolts arranged around center, facing +Z. */
export const dkBoltCircle = (
  boltMat: DKMat, slotMat: DKMat,
  r: number, n: number, boltR = 0.006, x = 0, y = 0, z = 0,
): THREE.Group => {
  const g = new THREE.Group();
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    g.add(dkBolt(boltMat, slotMat, boltR, Math.cos(a) * r, Math.sin(a) * r, 0, 'z'));
  }
  g.position.set(x, y, z);
  return g;
};

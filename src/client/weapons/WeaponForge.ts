import * as THREE from 'three';
import type { ArsenalClassId, ArsenalModel } from '../../shared/arsenal';
import { box, cyl, torus, mat, rubber, ceramic, copper, steel } from './WeaponModels';
import { dkBolt, dkSeam, dkVent, dkBoltCircle } from '../rendering/DetailKit';

// ==========================================================================
// WEAPON FORGE — 16 classes × 4 individual weapons = 64 unique procedural
// models. Each class has a distinct silhouette vocabulary; each variant
// (0-3) reshapes proportions and swaps signature modules, so the four items
// in a class are recognisably different weapons, not recolours.
// ==========================================================================

type V3 = THREE.Vector3;
const v = (x: number, y: number, z: number): V3 => new THREE.Vector3(x, y, z);

const MATS = {
  dark: () => mat(0x1c2734, 0.85, 0.32),
  body: () => mat(0x3a4c5f, 0.8, 0.38),
  light: () => mat(0xb9ccd9, 0.9, 0.25),
  glow: (a: number) => mat(a, 0.2, 0.3, a, 2.4),
  glowDim: (a: number) => mat(a, 0.4, 0.5, a, 0.8),
};

const mz = (g: THREE.Group, x: number, y: number, z: number): void => { g.userData.muzzle = v(x, y, z); };

/** Small engraved maker's mark — a lit plate with lettered text, used for
 *  signature details like the "ES" stamp on TYPHOON FALL. */
const engrave = (g: THREE.Group, text: string, w: number, h: number, x: number, y: number, z: number): void => {
  const cv = document.createElement('canvas');
  cv.width = 128;
  cv.height = 64;
  const c = cv.getContext('2d');
  if (c) {
    c.clearRect(0, 0, 128, 64);
    c.font = 'bold 40px monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = 'rgba(200,235,255,0.95)';
    c.fillText(text, 64, 34);
  }
  const tex = new THREE.CanvasTexture(cv);
  const plate = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false }),
  );
  plate.position.set(x, y, z);
  g.add(plate);
};

// shared gun furniture -------------------------------------------------------
const gripAt = (g: THREE.Group, z: number, len = 0.15): void => {
  g.add(box(0.06, len, 0.08, rubber(), 0, -len / 2 - 0.02, z));
};
const stockAt = (g: THREE.Group, z: number, w = 0.07): void => {
  g.add(box(w, 0.09, 0.2, MATS.dark(), 0, -0.01, z));
};
const sightPost = (g: THREE.Group, z: number, y = 0.1): void => {
  g.add(box(0.015, 0.02, 0.015, MATS.dark(), 0, y, z));
};
const coreRing = (g: THREE.Group, r: number, z: number, a: number, tube = 0.012): void => {
  g.add(torus(r, tube, MATS.glow(a), 0, 0.02, z));
};

// ==========================================================================
// RANGED classes — weapons point +Z, grip below origin.
// ==========================================================================

const forgeAssault = (g: THREE.Group, vIdx: number, a: number, m: ArsenalModel): void => {
  const { dark, body, light, glow, glowDim } = MATS;
  const bl = 0.3 + m.barrel * 0.45;
  const bodyLen = 0.36 + vIdx * 0.03;
  g.add(box(0.1, 0.13, bodyLen, body(), 0, 0, 0.02));
  g.add(cyl(0.04, 0.045, bl, light(), 0, 0.015, 0.2 + bl / 2));
  gripAt(g, -0.02);
  stockAt(g, -0.24 - bodyLen / 2 + 0.1);
  coreRing(g, 0.06 + m.core * 0.03, 0.06, a);
  for (let i = 0; i < m.fins; i++) {
    const t = m.fins === 1 ? 0.5 : i / (m.fins - 1);
    g.add(box(0.016, 0.06, 0.1, glowDim(a), 0, 0.055, 0.22 + t * bl * 0.8));
  }
  switch (vIdx) {
    case 0: // AR-7 VANDAL — standard carbine silhouette
      g.add(box(0.07, 0.16, 0.09, rubber(), 0, -0.15, 0.08));
      sightPost(g, -0.16, 0.095);
      break;
    case 1: // AR-9 PHANTOM — compact, top rail, small drum
      g.add(box(0.11, 0.03, 0.22, dark(), 0, 0.09, 0.02));
      g.add(cyl(0.07, 0.07, 0.07, ceramic(), 0, -0.08, -0.04));
      g.add(torus(0.075, 0.01, glowDim(a), 0, -0.08, -0.005));
      break;
    case 2: // AR-12 JUGGERNAUT — heavy shroud + bipod
      g.add(box(0.16, 0.18, 0.26, MATS.dark(), 0, 0, 0.12));
      for (const sx of [-1, 1]) g.add(cyl(0.008, 0.008, 0.14, steel(), sx * 0.06, -0.1, 0.3));
      for (let i = 0; i < 3; i++) g.add(box(0.17, 0.02, 0.05, glowDim(a), 0, 0.02, 0.0 + i * 0.1));
      break;
    default: // AR-0 ORACLE — long precision barrel + scope + cheek rest
      g.add(cyl(0.032, 0.036, bl * 1.3, light(), 0, 0.015, 0.24 + bl * 0.65));
      g.add(cyl(0.04, 0.04, 0.12, dark(), 0, 0.1, -0.02));
      g.add(torus(0.045, 0.01, glow(a), 0, 0.1, 0.04));
      g.add(box(0.02, 0.05, 0.1, dark(), 0, 0.06, -0.26));
      sightPost(g, -0.14, 0.1);
      break;
  }
  mz(g, 0, 0.015, 0.24 + bl);
};

const forgeSmg = (g: THREE.Group, vIdx: number, a: number, m: ArsenalModel): void => {
  const { dark, body, light, glow, glowDim } = MATS;
  const bl = 0.14 + m.barrel * 0.2;
  g.add(box(0.11, 0.14, 0.26, body(), 0, 0, 0.02));
  g.add(cyl(0.032, 0.036, bl, light(), 0, 0.02, 0.2 + bl / 2));
  gripAt(g, -0.03);
  coreRing(g, 0.05 + m.core * 0.02, 0.05, a, 0.01);
  switch (vIdx) {
    case 0: // SMG-3 HORNET — standard compact
      g.add(box(0.04, 0.04, 0.16, dark(), 0, 0.01, -0.18));
      g.add(box(0.09, 0.025, 0.18, dark(), 0, 0.085, 0.0));
      break;
    case 1: // SMG-5 MOSQUITO — ultra compact, wire stock
      g.add(cyl(0.008, 0.008, 0.14, steel(), 0, 0.02, -0.24));
      g.add(box(0.1, 0.02, 0.12, glowDim(a), 0, 0.07, 0.06));
      break;
    case 2: // SMG-8 WASP — heavy mag + vertical grip
      g.add(box(0.07, 0.18, 0.1, rubber(), 0, -0.16, -0.02));
      g.add(box(0.05, 0.1, 0.06, rubber(), 0, -0.1, 0.12));
      g.add(box(0.13, 0.16, 0.1, MATS.dark(), 0, 0, -0.06));
      break;
    default: // SMG-X SIREN — tri-emitter front shroud
      for (let i = 0; i < 3; i++) {
        const t = cyl(0.02, 0.024, bl, light(), (i - 1) * 0.045, 0.02, 0.2 + bl / 2);
        g.add(t);
      }
      g.add(box(0.13, 0.05, 0.1, ceramic(), 0, -0.02, 0.16));
      break;
  }
  mz(g, 0, 0.02, 0.22 + bl);
};

const forgeScatter = (g: THREE.Group, vIdx: number, a: number, m: ArsenalModel): void => {
  const { dark, body, light, glow, glowDim } = MATS;
  g.add(box(0.16, 0.17, 0.34, body(), 0, 0, -0.02));
  gripAt(g, -0.1, 0.12);
  stockAt(g, -0.28, 0.09);
  coreRing(g, 0.08 + m.core * 0.04, -0.02, a, 0.016);
  switch (vIdx) {
    case 0: // SC-4 MAULER — twin wide bores
      for (const sx of [-1, 1]) {
        g.add(cyl(0.055, 0.06, 0.28, light(), sx * 0.045, 0.02, 0.26));
        g.add(cyl(0.062, 0.062, 0.07, dark(), sx * 0.045, 0.02, 0.42));
      }
      g.add(box(0.12, 0.07, 0.14, rubber(), 0, -0.03, 0.24));
      break;
    case 1: // SC-9 BROADSIDE — wide 3-barrel cluster + bell
      for (let i = 0; i < 3; i++) {
        const t = i - 1;
        g.add(cyl(0.04, 0.045, 0.24, light(), t * 0.07, 0.02, 0.26));
      }
      const bell = cyl(0.11, 0.05, 0.1, dark(), 0, 0.02, 0.4);
      bell.rotation.x = Math.PI / 2.4;
      g.add(bell);
      break;
    case 2: // SC-2 QUILL — single heavy slug tube + big chamber
      g.add(cyl(0.075, 0.085, 0.3, light(), 0, 0.04, 0.28));
      g.add(cyl(0.1, 0.1, 0.14, ceramic(), 0, 0.04, 0.12));
      g.add(torus(0.1, 0.02, glow(a), 0, 0.04, 0.44));
      break;
    default: // SC-7 RIPPER — dual independent cores, symmetric
      for (const sx of [-1, 1]) {
        g.add(box(0.09, 0.12, 0.2, ceramic(), sx * 0.075, 0.02, 0.02));
        g.add(cyl(0.03, 0.034, 0.22, light(), sx * 0.05, 0.02, 0.28));
        g.add(torus(0.055, 0.014, glow(a), sx * 0.05, 0.02, 0.38));
      }
      break;
  }
  for (let i = 0; i < m.fins; i++) {
    g.add(box(0.17, 0.02, 0.05, glowDim(a), 0, 0.09, -0.12 + i * 0.08));
  }
  mz(g, 0, 0.04, 0.48);
};

const forgeMarksman = (g: THREE.Group, vIdx: number, a: number, m: ArsenalModel): void => {
  const { dark, body, light, glow, glowDim } = MATS;
  const bl = 0.5 + m.barrel * 0.55;
  g.add(box(0.1, 0.13, 0.55, body(), 0, 0, 0.02));
  g.add(cyl(0.03, 0.034, bl, light(), 0, 0.02, 0.32 + bl / 2));
  gripAt(g, -0.1);
  stockAt(g, -0.42, 0.06);
  for (let i = 0; i < m.fins; i++) {
    g.add(box(0.02, 0.05, 0.16, glowDim(a), 0, 0.06, 0.3 + (i / Math.max(1, m.fins - 1)) * bl * 0.7));
  }
  switch (vIdx) {
    case 0: // DM-1 LONGSHOT — extreme barrel + stabilizer
      g.add(box(0.2, 0.03, 0.34, dark(), 0, 0.1, -0.3));
      g.add(cyl(0.012, 0.012, 0.3, steel(), 0, 0.16, -0.1));
      sightPost(g, -0.36, 0.09);
      break;
    case 1: // DM-4 DEADEYE — precision scope + cheek weld
      g.add(cyl(0.045, 0.045, 0.16, dark(), 0, 0.11, 0.05));
      g.add(torus(0.05, 0.012, glow(a), 0, 0.11, 0.13));
      g.add(box(0.03, 0.06, 0.14, dark(), 0, 0.05, -0.3));
      break;
    case 2: // DM-2 TORMENT — bullpup + compact frame
      g.add(box(0.12, 0.16, 0.22, ceramic(), 0, 0, -0.18));
      g.add(cyl(0.04, 0.04, 0.1, dark(), 0, 0.12, -0.1));
      g.add(torus(0.045, 0.01, glow(a), 0, 0.12, -0.04));
      break;
    default: // DM-8 LANCE — heavy dual rail frame
      for (const sx of [-1, 1]) {
        g.add(box(0.025, 0.025, bl * 0.8, glow(a), sx * 0.055, 0.03, 0.4 + bl * 0.35));
        g.add(box(0.06, 0.1, 0.24, ceramic(), sx * 0.08, 0, 0.0));
      }
      g.add(cyl(0.11, 0.11, 0.16, dark(), 0, 0.03, 0.28));
      sightPost(g, -0.4, 0.1);
      break;
  }
  mz(g, 0, 0.02, 0.36 + bl);
};

const forgeLauncher = (g: THREE.Group, vIdx: number, a: number, m: ArsenalModel): void => {
  const { dark, body, light, glow, glowDim } = MATS;
  g.add(box(0.17, 0.18, 0.36, body(), 0, 0, -0.04));
  gripAt(g, -0.12, 0.14);
  const tubeLen = 0.26 + m.barrel * 0.14;
  const addTube = (x: number, y: number, r: number, tilt: number): void => {
    const t = cyl(r, r * 0.85, tubeLen, light(), x, y, 0.24);
    t.rotation.x = tilt;
    g.add(t);
    const mzRing = torus(r + 0.01, 0.014, glowDim(a), x, y + Math.sin(tilt) * tubeLen * 0.4, 0.24 + Math.cos(tilt) * tubeLen * 0.4);
    g.add(mzRing);
  };
  switch (vIdx) {
    case 0: // LN-3 LOBBER — single angled mortar tube
      addTube(0, 0.09, 0.1, Math.PI / 2.5);
      g.add(box(0.1, 0.1, 0.16, dark(), 0, 0.2, 0.0));
      break;
    case 1: // LN-6 HOWITZER — heavy wide bore + counterweight
      addTube(0, 0.1, 0.13, Math.PI / 2.4);
      g.add(box(0.22, 0.2, 0.3, MATS.dark(), 0, 0, -0.08));
      for (let i = 0; i < m.fins; i++) g.add(box(0.19, 0.025, 0.06, glowDim(a), 0, -0.02, -0.16 + i * 0.09));
      break;
    case 2: // LN-1 SLING — compact swivel mortar, asymmetric
      addTube(0.02, 0.08, 0.08, Math.PI / 2.7);
      g.add(cyl(0.05, 0.05, 0.06, copper(), -0.09, 0.02, 0.1));
      g.add(box(0.12, 0.05, 0.2, ceramic(), 0.04, -0.04, -0.1));
      break;
    default: // LN-9 BARRAGE — triple cluster tubes
      addTube(-0.07, 0.08, 0.07, Math.PI / 2.5);
      addTube(0.07, 0.08, 0.07, Math.PI / 2.5);
      addTube(0, 0.14, 0.07, Math.PI / 2.5);
      g.add(box(0.2, 0.08, 0.18, dark(), 0, 0.02, 0.16));
      break;
  }
  mz(g, 0, 0.22, 0.4);
};

const forgeFlak = (g: THREE.Group, vIdx: number, a: number, m: ArsenalModel): void => {
  const { dark, body, light, glow, glowDim } = MATS;
  g.add(box(0.15, 0.16, 0.32, body(), 0, 0, -0.02));
  gripAt(g, -0.1);
  const tube = (x: number, y: number, r: number, len: number): void => {
    g.add(cyl(r, r, len, light(), x, y, 0.24));
    g.add(torus(r + 0.008, 0.012, glow(a), x, y, 0.24 + len / 2));
  };
  switch (vIdx) {
    case 0: // FL-2 BURSTER — twin interceptor tubes
      tube(-0.04, 0.03, 0.06, 0.3);
      tube(0.04, 0.03, 0.06, 0.3);
      g.add(box(0.12, 0.04, 0.12, ceramic(), 0, 0.11, -0.02));
      break;
    case 1: // FL-5 SHRAPNEL — triple cluster + frag cage
      for (let i = 0; i < 3; i++) {
        const ang = (i / 3) * Math.PI * 2 + 0.5;
        tube(Math.cos(ang) * 0.055, 0.03 + Math.sin(ang) * 0.055, 0.045, 0.24);
      }
      g.add(torus(0.12, 0.01, glowDim(a), 0, 0.03, 0.4));
      break;
    case 2: // FL-7 SKYHOOK — long barrel + radar dish
      tube(0, 0.03, 0.055, 0.44);
      const dish = cyl(0.09, 0.02, 0.04, ceramic(), 0, 0.14, -0.05);
      dish.rotation.x = Math.PI / 2.6;
      g.add(dish);
      g.add(cyl(0.008, 0.008, 0.1, steel(), 0, 0.14, -0.05));
      break;
    default: // FL-9 CANOPY — boxy multi-cell array
      for (let i = 0; i < 4; i++) {
        g.add(box(0.06, 0.06, 0.16, i % 2 ? ceramic() : dark(), (i % 2 - 0.5) * 0.08, 0.02 + (i > 1 ? 0.06 : 0), 0.24));
      }
      g.add(box(0.16, 0.05, 0.1, glowDim(a), 0, 0.1, 0.1));
      break;
  }
  mz(g, 0, 0.05, 0.46);
};

const forgeSiege = (g: THREE.Group, vIdx: number, a: number, m: ArsenalModel): void => {
  const { dark, body, light, glow, glowDim } = MATS;
  g.add(box(0.15, 0.17, 0.3, body(), 0, 0, -0.02));
  gripAt(g, -0.11);
  const feed = (x: number, y: number, z: number, r: number): void => {
    g.add(cyl(r, r * 0.8, 0.22, light(), x, y, z));
    g.add(torus(r + 0.01, 0.012, glow(a), x, y, z + 0.11));
  };
  switch (vIdx) {
    case 0: // SG-4 SCAVENGER — standard scrap magnet
      feed(0, 0.03, 0.24, 0.06);
      g.add(box(0.1, 0.1, 0.12, dark(), 0.02, 0.13, -0.06));
      break;
    case 1: // SG-9 MAGNETAR — hopper drum + copper bands
      g.add(cyl(0.09, 0.09, 0.16, ceramic(), 0, 0.14, -0.04));
      g.add(torus(0.1, 0.018, copper(), 0, 0.14, 0.04));
      feed(0, 0.02, 0.26, 0.05);
      break;
    case 2: // SG-1 SALVAGER — twin claw emitters
      for (const sx of [-1, 1]) {
        feed(sx * 0.06, 0.02, 0.24, 0.045);
        g.add(box(0.02, 0.08, 0.06, dark(), sx * 0.1, 0.02, 0.3));
      }
      g.add(box(0.1, 0.06, 0.14, glowDim(a), 0, 0.08, 0.05));
      break;
    default: // SG-6 BASTION — heavy bunker frame
      g.add(box(0.2, 0.2, 0.26, MATS.dark(), 0, 0, 0.02));
      feed(0, 0.06, 0.28, 0.07);
      for (let i = 0; i < m.panels; i++) g.add(box(0.21, 0.02, 0.05, glowDim(a), 0, -0.04, -0.1 + i * 0.07));
      break;
  }
  mz(g, 0, 0.04, 0.46);
};

const forgeResonant = (g: THREE.Group, vIdx: number, a: number, m: ArsenalModel): void => {
  const { dark, body, light, glow, glowDim } = MATS;
  g.add(box(0.13, 0.15, 0.34, body(), 0, 0, -0.02));
  gripAt(g, -0.1);
  const ringStack = (z0: number, n: number, r0: number): void => {
    for (let i = 0; i < n; i++) {
      g.add(torus(r0 - i * 0.008, 0.013, i % 2 ? glow(a) : glowDim(a), 0, 0.02, z0 + i * 0.08));
    }
  };
  switch (vIdx) {
    case 0: // RS-3 ECHO — horn + ring stack
      ringStack(0.1, 4, 0.1);
      const horn = cyl(0.05, 0.11, 0.2, light(), 0, 0.02, 0.38);
      horn.rotation.x = Math.PI / 2;
      g.add(horn);
      break;
    case 1: // RS-5 HUM — compact bell array
      g.add(cyl(0.07, 0.11, 0.16, ceramic(), 0, 0.03, 0.3));
      g.add(torus(0.12, 0.016, glow(a), 0, 0.03, 0.38));
      g.add(torus(0.09, 0.012, glowDim(a), 0, 0.03, 0.3));
      ringStack(0.02, 2, 0.09);
      break;
    case 2: // RS-8 DRONE — twin prong resonator
      for (const sx of [-1, 1]) {
        g.add(cyl(0.03, 0.04, 0.3, light(), sx * 0.06, 0.02, 0.28));
        g.add(torus(0.05, 0.012, glow(a), sx * 0.06, 0.02, 0.4));
      }
      g.add(box(0.14, 0.1, 0.14, dark(), 0, 0.02, 0.12));
      break;
    default: // RS-0 LULLABY — long resonator tubes
      for (let i = 0; i < 3; i++) {
        const t = cyl(0.025, 0.03, 0.4, i === 1 ? glowDim(a) : light(), (i - 1) * 0.07, 0.02, 0.3);
        g.add(t);
        g.add(torus(0.04, 0.01, glow(a), (i - 1) * 0.07, 0.02, 0.48));
      }
      g.add(cyl(0.05, 0.05, 0.16, dark(), 0, 0.13, -0.04));
      break;
  }
  mz(g, 0, 0.02, 0.5);
};

// ==========================================================================
// MELEE classes — weapons point +Z, handle near origin, edge forward.
// ==========================================================================

const meleeHaft = (g: THREE.Group, len: number, r = 0.026): void => {
  g.add(cyl(r, r * 1.15, len, MATS.dark(), 0, -len / 2 + 0.1, 0.1));
};
const meleeGrip = (g: THREE.Group, z = 0.1): void => {
  g.add(cyl(0.034, 0.038, 0.14, rubber(), 0, -0.16, z));
  g.add(torus(0.038, 0.007, steel(), 0, -0.1, z));
  g.add(torus(0.038, 0.007, steel(), 0, -0.22, z));
};

const forgeBlade = (g: THREE.Group, vIdx: number, a: number, m: ArsenalModel): void => {
  const { dark, body, light, glow, glowDim } = MATS;
  const len = 0.5 + m.barrel * 0.5;
  let bl: THREE.Mesh;
  let edge: THREE.Mesh;
  switch (vIdx) {
    case 0: // BD-1 RAPIER — long thin thrust blade
      meleeHaft(g, 0.4, 0.02);
      meleeGrip(g);
      g.add(box(0.14, 0.03, 0.06, body(), 0, -0.02, 0.32));
      bl = box(0.016, 0.045, len, light(), 0, 0.03, 0.4 + len / 2);
      g.add(bl);
      g.add(box(0.01, 0.02, len * 0.9, glow(a), 0, 0.055, 0.4 + len / 2));
      break;
    case 1: // BD-4 EDGE — balanced saber with fuller
      meleeHaft(g, 0.45);
      meleeGrip(g);
      g.add(box(0.17, 0.04, 0.07, body(), 0, -0.02, 0.34));
      g.add(box(0.05, 0.07, 0.1, ceramic(), 0, -0.02, 0.3));
      bl = box(0.03, 0.09, len * 0.85, light(), 0, 0.05, 0.42 + len * 0.42);
      g.add(bl);
      g.add(box(0.012, 0.03, len * 0.8, glowDim(a), 0, 0.09, 0.42 + len * 0.42));
      g.add(box(0.034, 0.02, len * 0.7, dark(), 0, 0.05, 0.42 + len * 0.42));
      break;
    case 2: // BD-7 SLASH — wide curved energy edge
      meleeHaft(g, 0.42, 0.022);
      meleeGrip(g);
      g.add(box(0.15, 0.05, 0.06, glowDim(a), 0, -0.01, 0.33));
      bl = box(0.02, 0.12, len * 0.9, light(), 0, 0.06, 0.42 + len * 0.45);
      bl.rotation.x = -0.35;
      g.add(bl);
      edge = box(0.012, 0.07, len * 0.85, glow(a), 0, 0.12, 0.44 + len * 0.45);
      edge.rotation.x = -0.35;
      g.add(edge);
      break;
    default: {
      // BD-9 STILETTO — SHIFT BLADE: segmented energy blade that extends
      // forward while the weapon is charged (transform mechanism).
      meleeHaft(g, 0.36, 0.028);
      meleeGrip(g);
      g.add(box(0.18, 0.09, 0.08, body(), 0, -0.03, 0.3));
      const bl = box(0.035, 0.11, len * 0.7, light(), 0, 0.05, 0.42 + len * 0.35);
      bl.rotation.x = 0.2;
      g.add(bl);
      g.add(box(0.02, 0.06, len * 0.3, glow(a), 0, 0.09, 0.42 + len * 0.75));
      // telescoping segments — slide forward on charge
      const segs: { obj: THREE.Object3D; base: THREE.Vector3; dist: number }[] = [];
      for (let i = 0; i < 3; i++) {
        const seg = box(0.028 - i * 0.004, 0.09 - i * 0.012, 0.16, i === 1 ? glow(a) : light(), 0, 0.05, 0.62 + len * 0.55 + i * 0.14);
        seg.rotation.x = 0.2;
        g.add(seg);
        segs.push({ obj: seg, base: seg.position.clone(), dist: 0.1 + i * 0.06 });
      }
      g.userData.extendParts = segs;
      break;
    }
  }
  mz(g, 0, 0.08, 0.4 + len);
};

const forgeMaul = (g: THREE.Group, vIdx: number, a: number, m: ArsenalModel): void => {
  const { dark, body, light, glow, glowDim } = MATS;
  const head = 0.7 + m.core * 0.8;
  let hw: number;
  switch (vIdx) {
    case 0: // ML-2 SLEDGE — balanced maul
      meleeHaft(g, 0.5);
      meleeGrip(g);
      g.add(box(0.3 * head, 0.2 * head, 0.22 * head, body(), 0, 0.18, 0.5));
      g.add(box(0.31 * head, 0.04, 0.23 * head, glow(a), 0, 0.18 + 0.1 * head, 0.5));
      break;
    case 1: // ML-5 BOULDER — massive block head
      meleeHaft(g, 0.55, 0.032);
      meleeGrip(g);
      hw = 0.22 * head;
      g.add(box(hw * 2, hw * 1.6, hw * 2, MATS.dark(), 0, 0.2, 0.55));
      g.add(box(hw * 2.1, 0.04, hw * 2.1, glow(a), 0, 0.2 + hw * 0.8, 0.55));
      g.add(box(0.04, hw * 1.7, hw * 2.1, glowDim(a), -hw, 0.2, 0.55));
      break;
    case 2: // ML-8 PISTON — mechanical ram head
      meleeHaft(g, 0.48);
      meleeGrip(g);
      g.add(cyl(0.09 * head, 0.11 * head, 0.2, light(), 0, 0.2, 0.5));
      g.add(cyl(0.05, 0.05, 0.1, dark(), 0, 0.2, 0.62));
      for (let i = 0; i < 3; i++) g.add(torus(0.1 * head - i * 0.01, 0.012, glowDim(a), 0, 0.2, 0.44 + i * 0.06));
      g.add(box(0.24 * head, 0.16 * head, 0.1, ceramic(), 0, 0.2, 0.38));
      break;
    default: // ML-6 TITAN — oversized war head with side spikes
      meleeHaft(g, 0.52, 0.03);
      meleeGrip(g, 0.12);
      const hwt = 0.2 * head;
      g.add(box(hwt * 2.2, hwt * 1.8, hwt * 2.2, body(), 0, 0.22, 0.56));
      for (const sx of [-1, 1]) {
        const spike = box(0.05, 0.05, 0.16, glow(a), sx * hwt * 1.2, 0.22, 0.56);
        spike.rotation.z = sx * 0.6;
        g.add(spike);
      }
      g.add(box(hwt * 2.3, 0.05, hwt * 2.3, glow(a), 0, 0.22 + hwt, 0.56));
      break;
  }
  mz(g, 0, 0.2, 0.7 * head + 0.3);
};

const forgeSpear = (g: THREE.Group, vIdx: number, a: number, m: ArsenalModel): void => {
  const { dark, body, light, glow, glowDim } = MATS;
  const len = 0.7 + m.barrel * 0.5;
  meleeHaft(g, len * 0.7, 0.022);
  meleeGrip(g, 0.1);
  switch (vIdx) {
    case 0: // SP-3 LANCE — standard spear
      g.add(cyl(0.03, 0.035, 0.24, light(), 0, 0.05, len * 0.7 + 0.1));
      g.add(box(0.012, 0.012, 0.3, glow(a), 0, 0.05, len * 0.7 + 0.16));
      break;
    case 1: // SP-6 PIKE — ultra long needle tip
      g.add(cyl(0.012, 0.04, 0.4, light(), 0, 0.06, len * 0.75 + 0.15));
      g.add(box(0.008, 0.008, 0.45, glow(a), 0, 0.06, len * 0.75 + 0.2));
      break;
    case 2: // SP-9 TRIDENT — three-prong head
      g.add(cyl(0.035, 0.04, 0.14, body(), 0, 0.04, len * 0.72));
      for (let i = 0; i < 3; i++) {
        const ang = (i / 3) * Math.PI * 2;
        const prong = cyl(0.008, 0.02, 0.24, light(), Math.cos(ang) * 0.04, 0.04 + Math.sin(ang) * 0.04, len * 0.72 + 0.14);
        prong.rotation.x = Math.PI / 2;
        g.add(prong);
      }
      g.add(torus(0.06, 0.01, glow(a), 0, 0.04, len * 0.7));
      break;
    default: // SP-1 JAVELIN — broad leaf blade head
      g.add(box(0.05, 0.14, 0.34, light(), 0, 0.07, len * 0.7 + 0.12));
      g.add(box(0.02, 0.05, 0.3, glow(a), 0, 0.1, len * 0.7 + 0.12));
      g.add(box(0.09, 0.03, 0.08, body(), 0, 0.02, len * 0.68));
      break;
  }
  mz(g, 0, 0.08, len + 0.3);
};

const forgeGauntlet = (g: THREE.Group, vIdx: number, a: number, m: ArsenalModel): void => {
  const { dark, body, light, glow, glowDim } = MATS;
  const s = 0.8 + m.core * 0.5;
  switch (vIdx) {
    case 0: // GA-2 FIST — standard powered fist
      for (const sx of [-1, 1]) {
        g.add(box(0.09 * s, 0.1 * s, 0.12 * s, body(), sx * 0.075, 0, 0.05));
        g.add(box(0.1 * s, 0.04 * s, 0.1 * s, ceramic(), sx * 0.075, 0.06 * s, 0.05));
        for (let i = 0; i < 3; i++) g.add(box(0.02, 0.03, 0.02, glow(a), sx * 0.075 - 0.02 + i * 0.02, 0.08 * s, 0.1 * s));
        g.add(box(0.03, 0.1 * s, 0.1, rubber(), sx * 0.075, -0.09, -0.02));
      }
      g.add(box(0.05, 0.07, 0.08, dark(), 0, 0, -0.05));
      break;
    case 1: // GA-5 KNUCKLE — heavy breaker blocks
      for (const sx of [-1, 1]) {
        g.add(box(0.11 * s, 0.12 * s, 0.14 * s, MATS.dark(), sx * 0.08, 0.01, 0.06));
        g.add(box(0.12 * s, 0.05 * s, 0.12 * s, glowDim(a), sx * 0.08, 0.08 * s, 0.06));
        g.add(box(0.04, 0.12 * s, 0.12, rubber(), sx * 0.08, -0.1, -0.03));
      }
      g.add(torus(0.05, 0.012, glow(a), 0, 0.02, -0.04));
      break;
    case 2: // GA-8 COMBO — segmented finger knuckles
      for (const sx of [-1, 1]) {
        g.add(box(0.09 * s, 0.09 * s, 0.13 * s, body(), sx * 0.075, 0, 0.04));
        for (let i = 0; i < 4; i++) {
          g.add(box(0.018, 0.025, 0.03, i % 2 ? glow(a) : light(), sx * 0.075 - 0.03 + i * 0.02, 0.07 * s, 0.11 * s));
        }
        g.add(box(0.03, 0.09 * s, 0.09, rubber(), sx * 0.075, -0.08, -0.02));
      }
      break;
    default: // GA-9 BREAKER — forearm guard + counter prongs
      for (const sx of [-1, 1]) {
        g.add(box(0.1 * s, 0.11 * s, 0.13 * s, body(), sx * 0.075, 0.02, 0.06));
        g.add(box(0.03, 0.14 * s, 0.16, ceramic(), sx * 0.075, -0.08, -0.06));
        const prong = box(0.02, 0.04, 0.1, glow(a), sx * 0.075, 0.09 * s, 0.12 * s);
        prong.rotation.x = -0.4;
        g.add(prong);
      }
      g.add(box(0.06, 0.08, 0.1, dark(), 0, -0.02, -0.1));
      break;
  }
  mz(g, 0, 0.05, 0.16 * s);
};

const forgeScythe = (g: THREE.Group, vIdx: number, a: number, m: ArsenalModel): void => {
  const { dark, body, light, glow, glowDim } = MATS;
  const len = 0.8 + m.barrel * 0.5;
  meleeHaft(g, len * 0.8, 0.024);
  meleeGrip(g, 0.12);
  const bladeY = 0.16 + m.core * 0.06;
  const bladeZ = len * 0.62;
  let bl: THREE.Mesh;
  let edge: THREE.Mesh;
  switch (vIdx) {
    case 0: // SCY-1 REAPER — classic curved energy blade
      g.add(box(0.14, 0.04, 0.06, body(), 0, 0.05, len * 0.6));
      bl = box(0.02, 0.3, 0.4, light(), 0, bladeY, bladeZ);
      bl.rotation.x = -0.55;
      g.add(bl);
      edge = box(0.012, 0.26, 0.38, glow(a), 0, bladeY + 0.04, bladeZ - 0.02);
      edge.rotation.x = -0.55;
      g.add(edge);
      break;
    case 1: // SCY-4 WIDOW — extra long reach blade
      g.add(box(0.13, 0.04, 0.06, glowDim(a), 0, 0.04, len * 0.66));
      bl = box(0.016, 0.26, 0.55, light(), 0, bladeY, bladeZ + 0.1);
      bl.rotation.x = -0.7;
      g.add(bl);
      edge = box(0.01, 0.22, 0.52, glow(a), 0, bladeY + 0.05, bladeZ + 0.09);
      edge.rotation.x = -0.7;
      g.add(edge);
      break;
    case 2: // SCY-7 HARVEST — dual counter blades
      g.add(box(0.14, 0.04, 0.06, body(), 0, 0.05, len * 0.6));
      for (const dir of [1, -1]) {
        bl = box(0.018, 0.24, 0.34, light(), 0, bladeY * dir, bladeZ);
        bl.rotation.x = dir * -0.5;
        g.add(bl);
        edge = box(0.01, 0.2, 0.32, glow(a), 0, bladeY * dir + 0.04 * dir, bladeZ);
        edge.rotation.x = dir * -0.5;
        g.add(edge);
      }
      break;
    default: // SCY-9 MOURNING — massive harvest head
      g.add(box(0.18, 0.06, 0.1, MATS.dark(), 0, 0.04, len * 0.6));
      bl = box(0.03, 0.4, 0.45, light(), 0, bladeY + 0.05, bladeZ);
      bl.rotation.x = -0.45;
      g.add(bl);
      edge = box(0.015, 0.34, 0.42, glow(a), 0, bladeY + 0.12, bladeZ - 0.02);
      edge.rotation.x = -0.45;
      g.add(edge);
      g.add(torus(0.07, 0.015, glowDim(a), 0, 0.02, len * 0.58));
      break;
  }
  mz(g, 0, bladeY + 0.15, len + 0.2);
};

const forgeAxe = (g: THREE.Group, vIdx: number, a: number, m: ArsenalModel): void => {
  const { dark, body, light, glow, glowDim } = MATS;
  const len = 0.6 + m.barrel * 0.45;
  meleeHaft(g, len * 0.75, 0.028);
  meleeGrip(g, 0.12);
  const hz = len * 0.62;
  const headW = 0.16 + m.core * 0.08;
  switch (vIdx) {
    case 0: // AX-3 CLEAVER — standard wedge axe
      g.add(box(headW, headW * 1.6, 0.07, body(), headW * 0.3, 0.14, hz));
      g.add(box(headW * 1.05, headW * 0.15, 0.075, glow(a), headW * 0.32, 0.14 + headW * 0.75, hz));
      g.add(box(0.05, 0.2, 0.09, ceramic(), -0.02, 0.14, hz));
      break;
    case 1: // AX-6 TOMAHAWK — compact one-hand chopper
      g.add(box(headW * 0.8, headW * 1.2, 0.06, light(), headW * 0.25, 0.16, hz));
      g.add(box(headW * 0.85, headW * 0.12, 0.065, glow(a), headW * 0.27, 0.16 + headW * 0.6, hz));
      g.add(torus(0.05, 0.01, glowDim(a), 0, 0.14, hz - 0.06));
      break;
    case 2: // AX-9 BUTCHER — heavy double-bit head
      for (const dir of [1, -1]) {
        const head = box(headW, headW * 1.4, 0.06, body(), dir * headW * 0.55, 0.16, hz);
        head.rotation.z = dir * 0.3;
        g.add(head);
        const edge = box(headW * 0.9, headW * 0.12, 0.065, glow(a), dir * headW * 0.85, 0.16 + dir * headW * 0.3, hz);
        edge.rotation.z = dir * 0.3;
        g.add(edge);
      }
      g.add(box(0.07, 0.22, 0.1, MATS.dark(), 0, 0.16, hz));
      break;
    default: // AX-1 REAVER — long poleaxe with rear spike
      meleeHaft(g, len * 0.9, 0.026);
      g.add(box(headW * 0.9, headW * 1.3, 0.06, body(), headW * 0.3, 0.16, hz + 0.08));
      g.add(box(headW * 0.95, headW * 0.12, 0.065, glow(a), headW * 0.32, 0.16 + headW * 0.6, hz + 0.08));
      const spike = cyl(0.01, 0.035, 0.22, light(), 0, 0.16, hz - 0.18);
      spike.rotation.x = Math.PI / 2;
      g.add(spike);
      g.add(box(0.016, 0.016, 0.24, glow(a), 0, 0.16, hz - 0.16));
      break;
  }
  mz(g, headW * 0.6, 0.2, hz + 0.1);
};

const forgeTonfa = (g: THREE.Group, vIdx: number, a: number, m: ArsenalModel): void => {
  const { dark, body, light, glow, glowDim } = MATS;
  const len = 0.35 + m.barrel * 0.3;
  switch (vIdx) {
    case 0: // TF-2 NIGHTSTICK — standard baton + side handle
      g.add(cyl(0.035, 0.04, len, dark(), 0, -0.04, 0.1));
      g.add(box(0.09, 0.035, 0.09, body(), 0, 0.0, 0.04));
      for (let i = 0; i < 3; i++) g.add(torus(0.042, 0.008, glowDim(a), 0, -0.04, -0.02 + i * 0.1));
      g.add(box(0.03, 0.08, 0.05, rubber(), 0, -0.09, 0.06));
      break;
    case 1: // TF-5 RIOT — heavy riot baton with guard
      g.add(cyl(0.045, 0.05, len * 1.1, MATS.dark(), 0, -0.05, 0.12));
      g.add(box(0.14, 0.05, 0.1, body(), 0, 0.0, 0.02));
      g.add(box(0.05, 0.14, 0.07, ceramic(), 0, 0.02, -0.02));
      g.add(torus(0.055, 0.012, glow(a), 0, -0.05, len * 0.5));
      break;
    case 2: // TF-8 SPARK — pronged electro baton
      g.add(cyl(0.032, 0.036, len, light(), 0, -0.04, 0.12));
      for (let i = 0; i < 3; i++) {
        const prong = cyl(0.008, 0.014, 0.12, glow(a), (i - 1) * 0.035, -0.04, 0.12 + len / 2 + 0.04);
        prong.rotation.x = Math.PI / 2;
        g.add(prong);
      }
      g.add(box(0.08, 0.03, 0.08, rubber(), 0, -0.1, 0.08));
      break;
    default: // TF-9 WARDEN — long staff variant
      g.add(cyl(0.03, 0.035, len * 1.6, dark(), 0, -0.08, 0.2));
      g.add(box(0.12, 0.04, 0.08, body(), 0, -0.02, 0.05));
      g.add(torus(0.045, 0.01, glow(a), 0, -0.08, 0.35));
      g.add(torus(0.045, 0.01, glowDim(a), 0, -0.08, -0.05));
      g.add(cyl(0.04, 0.04, 0.06, copper(), 0, -0.08, -0.12));
      break;
  }
  mz(g, 0, -0.02, len + 0.2);
};

const forgeWarhammer = (g: THREE.Group, vIdx: number, a: number, m: ArsenalModel): void => {
  const { dark, body, light, glow, glowDim } = MATS;
  const head = 0.75 + m.core * 0.7;
  let hw: number;
  meleeHaft(g, 0.55, 0.03);
  meleeGrip(g, 0.14);
  switch (vIdx) {
    case 0: // WH-1 ANVIL — balanced war hammer
      g.add(box(0.34 * head, 0.22 * head, 0.24 * head, body(), 0, 0.2, 0.5));
      g.add(box(0.35 * head, 0.05, 0.25 * head, glow(a), 0, 0.2 + 0.11 * head, 0.5));
      g.add(box(0.35 * head, 0.05, 0.25 * head, glowDim(a), 0, 0.2 - 0.11 * head, 0.5));
      g.add(torus(0.07, 0.015, glow(a), 0, 0.32 * head, 0.5));
      break;
    case 1: {
      // WH-4 TYPHOON FALL — colossal storm head ringed by the typhoon eye,
      // small "ES" maker's stamp on the striking face
      hw = 0.26 * head;
      g.add(box(hw * 2, hw * 1.7, hw * 2, MATS.dark(), 0, 0.22, 0.55));
      g.add(box(hw * 2.1, 0.05, hw * 2.1, glow(a), 0, 0.22 + hw * 0.85, 0.55));
      for (const sx of [-1, 1]) g.add(box(0.05, hw * 1.6, hw * 2, glowDim(a), sx * hw, 0.22, 0.55));
      // storm-eye rings around the head
      for (let i = 0; i < 2; i++) {
        const ring = torus(hw * (1.45 + i * 0.3), 0.012, i === 0 ? glow(a) : glowDim(a), 0, 0.22, 0.55 - hw * 0.5 - i * 0.08);
        ring.rotation.x = Math.PI / 2;
        g.add(ring);
      }
      // "ES" stamp on the striking face
      engrave(g, 'ES', 0.085, 0.042, 0, 0.22, 0.55 + hw + 0.004);
      break;
    }
    case 2: // WH-7 SEISMIC — wide shock head + ground fins
      g.add(box(0.4 * head, 0.18 * head, 0.2 * head, body(), 0, 0.2, 0.5));
      for (let i = 0; i < 5; i++) {
        g.add(box(0.03, 0.12 * head, 0.16, i % 2 ? glow(a) : glowDim(a), -0.16 * head + i * 0.08 * head, 0.12, 0.5));
      }
      g.add(box(0.42 * head, 0.04, 0.21 * head, glow(a), 0, 0.29 * head, 0.5));
      break;
    default: // WH-9 JUDGMENT — spike-crowned execution head
      g.add(box(0.3 * head, 0.24 * head, 0.22 * head, body(), 0, 0.2, 0.5));
      for (let i = 0; i < 3; i++) {
        const spike = cyl(0.012, 0.03, 0.2, i === 1 ? glow(a) : light(), (i - 1) * 0.1 * head, 0.36 * head, 0.5);
        spike.rotation.x = Math.PI / 2;
        g.add(spike);
      }
      g.add(box(0.32 * head, 0.05, 0.24 * head, glowDim(a), 0, 0.08 * head, 0.5));
      break;
  }
  mz(g, 0, 0.3, 0.8 * head);
};

// ==========================================================================

const RANGED_FORGE: Partial<Record<ArsenalClassId, (g: THREE.Group, v: number, a: number, m: ArsenalModel) => void>> = {
  assault: forgeAssault,
  smg: forgeSmg,
  scatter: forgeScatter,
  marksman: forgeMarksman,
  launcher: forgeLauncher,
  flak: forgeFlak,
  siege: forgeSiege,
  resonant: forgeResonant,
};

const MELEE_FORGE: Partial<Record<ArsenalClassId, (g: THREE.Group, v: number, a: number, m: ArsenalModel) => void>> = {
  blade: forgeBlade,
  maul: forgeMaul,
  spear: forgeSpear,
  gauntlet: forgeGauntlet,
  scythe: forgeScythe,
  axe: forgeAxe,
  tonfa: forgeTonfa,
  warhammer: forgeWarhammer,
};

export const FORGE_MELEE_CLASSES = new Set<ArsenalClassId>(Object.keys(MELEE_FORGE) as ArsenalClassId[]);

/**
 * Skin-driven silhouette pass: `ArsenalModel.shape` (0=gunsmith 1=heavy
 * 2=slim 3=orbital) is overridden by class skins, so each skin produces a
 * measurably different exterior on top of the variant base model.
 */
const dressForgeShape = (g: THREE.Group, m: ArsenalModel, accent: number): void => {
  const glow = MATS.glow(accent);
  const glowDim = MATS.glowDim(accent);
  const dark = MATS.dark();
  const isMelee = FORGE_MELEE_CLASSES.has((g.userData.cls as ArsenalClassId) ?? 'blade');
  switch (m.shape) {
    case 1: // HEAVY — bulky shroud + armour bands
      if (isMelee) {
        g.add(box(0.1, 0.1, 0.16, dark, 0, -0.14, 0.1));
      } else {
        g.add(box(0.19, 0.19, 0.2, dark, 0, 0, 0.05));
        g.add(box(0.2, 0.03, 0.16, glowDim, 0, 0.08, 0.05));
      }
      break;
    case 2: // SLIM — needle rails + stripped panels
      if (!isMelee) {
        g.add(box(0.02, 0.02, 0.3, MATS.light(), 0, 0.08, 0.2));
        g.add(box(0.02, 0.02, 0.3, MATS.light(), 0, -0.04, 0.2));
      }
      break;
    case 3: { // ORBITAL — emitter rings around the body/core
      const n = isMelee ? 1 : 2;
      for (let i = 0; i < n; i++) {
        const ring = torus(0.09 + i * 0.03, 0.009, i ? glowDim : glow, 0, isMelee ? -0.05 : 0.02, isMelee ? 0.35 : -0.02 + i * 0.06);
        ring.rotation.y = Math.PI / 2;
        g.add(ring);
      }
      break;
    }
    default:
      break;
  }
};

/**
 * Shared hardware pass — bolts, seams, vents, grip wraps and a muzzle crown
 * applied to every forge weapon so the 64 individual models all carry the
 * same machined construction language. Melee weapons get grip/guard detail
 * only (blade furniture would look wrong on a sword).
 */
export const dressWeaponHardware = (g: THREE.Group, accent: number, melee: boolean): void => {
  const boltMat = MATS.light();
  const slotMat = MATS.dark();
  if (melee) {
    // grip wrap rings + guard bolts — subtle, silhouette-safe
    for (let i = 0; i < 3; i++) {
      const ring = torus(0.036, 0.006, rubber(), 0, -0.05 - i * 0.03, -0.02);
      ring.rotation.x = Math.PI / 2;
      g.add(ring);
    }
    for (const sx of [-1, 1]) {
      g.add(dkBolt(boltMat, slotMat, 0.005, sx * 0.05, -0.02, 0.14, 'y'));
    }
    return;
  }
  // receiver side bolts (proud of the widest slim body, sunk in fat ones)
  for (const sx of [-1, 1]) {
    g.add(dkBolt(boltMat, slotMat, 0.006, sx * 0.062, 0.07, -0.02, 'x'));
  }
  // top cover seam + rear stock bolt
  g.add(dkSeam(slotMat, 0.16, 'z', 0, 0.088, 0.04));
  g.add(dkBolt(boltMat, slotMat, 0.006, 0, -0.03, -0.26, 'y'));
  // grip wrap rings (rubber suggestion around the vertical grip)
  for (let i = 0; i < 3; i++) {
    const ring = torus(0.037, 0.006, rubber(), 0, -0.05 - i * 0.03, -0.02);
    ring.rotation.x = Math.PI / 2;
    g.add(ring);
  }
  // receiver side vent
  const vent = dkVent(MATS.dark(), slotMat, 0.075, 0.05, 3);
  vent.position.set(0.065, -0.02, 0.05);
  vent.rotation.y = Math.PI / 2;
  g.add(vent);
  // magazine well seam
  g.add(dkSeam(slotMat, 0.09, 'x', 0, -0.08, 0.03));
  // muzzle crown — ring + bolt circle at the actual muzzle point
  const mz = g.userData.muzzle as THREE.Vector3 | undefined;
  if (mz) {
    const crown = torus(0.03, 0.006, MATS.glowDim(accent), mz.x, mz.y, mz.z - 0.015);
    g.add(crown);
    const bolts = dkBoltCircle(boltMat, slotMat, 0.024, 4, 0.004);
    bolts.position.set(mz.x, mz.y, mz.z - 0.015);
    g.add(bolts);
  }
};

/**
 * Build the forge model for an arsenal item into `g`.
 * Returns false when the class has no forge builder.
 */
export const buildForgeWeapon = (
  g: THREE.Group,
  cls: ArsenalClassId,
  variant: number,
  accent: number,
  model: ArsenalModel,
): boolean => {
  const fn = RANGED_FORGE[cls] ?? MELEE_FORGE[cls];
  if (!fn) return false;
  g.userData.cls = cls;
  fn(g, variant, accent, model);
  dressForgeShape(g, model, accent);
  dressWeaponHardware(g, accent, FORGE_MELEE_CLASSES.has(cls));
  g.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.castShadow = true;
      o.receiveShadow = false;
    }
  });
  return true;
};

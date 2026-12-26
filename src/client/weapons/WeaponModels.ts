import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { WeaponId } from '../../shared/types';
import type { ArsenalModel } from '../../shared/arsenal';
import { WEAPONS } from '../../shared/gameData';
import { isMeleeId } from '../../shared/weapons';
import { buildForgeWeapon, FORGE_MELEE_CLASSES, dressWeaponHardware } from './WeaponForge';

const matCache = new Map<string, THREE.MeshStandardMaterial>();

export const mat = (color: number, metal = 0.75, rough = 0.35, emissive = 0, emissiveIntensity = 0): THREE.MeshStandardMaterial => {
  const key = `${color}-${metal}-${rough}-${emissive}-${emissiveIntensity}`;
  const found = matCache.get(key);
  if (found) return found;
  const m = new THREE.MeshStandardMaterial({
    color,
    metalness: metal,
    roughness: rough,
    emissive: emissive || 0x000000,
    emissiveIntensity,
  });
  matCache.set(key, m);
  return m;
};

export const box = (w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0, r = 0.015): THREE.Mesh => {
  const mesh = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 2, r), m);
  mesh.position.set(x, y, z);
  return mesh;
};

export const cyl = (
  rt: number,
  rb: number,
  h: number,
  m: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  seg = 12,
): THREE.Mesh => {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), m);
  mesh.rotation.x = Math.PI / 2;
  mesh.position.set(x, y, z);
  return mesh;
};

export const torus = (r: number, tube: number, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh => {
  const mesh = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 8, 20), m);
  mesh.position.set(x, y, z);
  return mesh;
};

/**
 * BATTLE EVOLUTION: procedurally dress a chassis model with arsenal params so
 * every individual weapon gets a distinct silhouette (fins, panels, core,
 * shape flavour) — not just a different colour.
 */
const dressArsenal = (g: THREE.Group, m: ArsenalModel, accent: number): void => {
  const glow = mat(accent, 0.2, 0.3, accent, 2.2);
  const glowDim = mat(accent, 0.4, 0.5, accent, 0.7);
  const dark = mat(0x1c2734, 0.85, 0.32);
  const body = mat(0x3a4c5f, 0.8, 0.38);
  const barrelLen = 0.35 + m.barrel * 0.45;
  const isMelee = m.shape >= 0 && barrelLen > 0 && g.userData.muzzle.y > 0.1;

  // Core: glowing element sized by `core` param, placed near the receiver.
  const coreSize = 0.05 + m.core * 0.09;
  const coreMesh = new THREE.Mesh(
    new THREE.OctahedronGeometry(coreSize, 0),
    glow,
  );
  coreMesh.position.set(0, 0.02, isMelee ? 0.1 : -0.02);
  g.add(coreMesh);

  // Fins: thin plates along the barrel, count from `fins`.
  for (let i = 0; i < m.fins; i++) {
    const t = m.fins === 1 ? 0.5 : i / (m.fins - 1);
    const fin = box(0.015, 0.07 + m.core * 0.05, 0.12, glowDim, 0, 0.045, 0.12 + t * barrelLen * 0.7);
    fin.rotation.x = 0.15;
    g.add(fin);
    const fin2 = fin.clone();
    fin2.position.y = -0.01;
    fin2.rotation.x = -0.15;
    g.add(fin2);
  }

  // Panels: side armour plates, count from `panels`.
  for (let i = 0; i < m.panels; i++) {
    const t = m.panels === 1 ? 0 : (i / (m.panels - 1) - 0.5);
    for (const sx of [-1, 1]) {
      const panel = box(0.012, 0.09, 0.1, body, sx * 0.075, 0.01, -0.06 + t * 0.16);
      panel.rotation.z = sx * 0.12;
      g.add(panel);
    }
  }

  // Shape flavour.
  if (m.shape === 1) {
    // HEAVY: bulky shroud boxes + extra glow strips.
    g.add(box(0.2, 0.2, 0.24, dark, 0, 0, -0.05));
    g.add(box(0.03, 0.03, barrelLen * 0.8, glow, -0.09, 0.06, 0.18));
    g.add(box(0.03, 0.03, barrelLen * 0.8, glow, 0.09, 0.06, 0.18));
  } else if (m.shape === 2) {
    // SLIM: remove nothing but add needle rails.
    g.add(box(0.02, 0.02, barrelLen, light_strip(), 0, 0.075, 0.15));
    g.add(box(0.02, 0.02, barrelLen, light_strip(), 0, -0.035, 0.15));
  } else if (m.shape === 3) {
    // ORBITAL: rings around the receiver.
    for (let i = 0; i < 2; i++) {
      const ring = torus(0.09 + i * 0.025, 0.008, glow, 0, 0.02, -0.04 + i * 0.05);
      ring.rotation.y = Math.PI / 2;
      g.add(ring);
    }
  }
};

/** BATTLE EVOLUTION: melee arsenal silhouettes. All melee classes share the
 *  'hammer' chassis, so `ArsenalModel.sil` selects a distinct weapon mesh:
 *  0=blade 1=maul 2=spear 3=gauntlet 4=scythe 5=axe 6=tonfa 7=warhammer. */
const buildMelee = (g: THREE.Group, sil: number, m: ArsenalModel, accent: number): void => {
  const dark = mat(0x1c2734, 0.85, 0.32);
  const body = mat(0x3a4c5f, 0.8, 0.38);
  const light = mat(0xb9ccd9, 0.9, 0.25);
  const glow = mat(accent, 0.2, 0.3, accent, 2.2);
  const glowDim = mat(accent, 0.4, 0.5, accent, 0.7);
  const len = 0.45 + m.barrel * 0.8;
  const head = 0.75 + m.core * 0.9;

  switch (sil) {
    case 0: {
      // BLADE — long flat edge with glow spine.
      g.add(cyl(0.024, 0.028, 0.24, dark, 0, -0.08, -0.12));
      g.add(box(0.06, 0.05, 0.09, body, 0, -0.03, 0.0));
      const tip = 0.1 + len;
      g.add(box(0.02, 0.15 * head, len, light, 0, 0.05, 0.1 + len / 2));
      g.add(box(0.007, 0.035 * head, len * 0.92, glow, 0.013, 0.05, 0.1 + len / 2));
      g.userData.muzzle.set(0, 0.05, tip);
      break;
    }
    case 1: {
      // MAUL — short haft, oversized block head.
      g.add(cyl(0.026, 0.03, 0.3, dark, 0, -0.08, -0.1));
      const hw = 0.16 * head;
      g.add(box(hw * 2, hw * 2, hw * 2.4, body, 0, 0.12, 0.22));
      g.add(box(hw * 2.1, 0.03, hw * 2.5, glow, 0, 0.12 + hw, 0.22));
      g.add(box(0.03, hw * 2.1, hw * 2.5, glowDim, -hw, 0.12, 0.22));
      g.userData.muzzle.set(0, 0.12, 0.22 + hw * 1.2);
      break;
    }
    case 2: {
      // SPEAR — very long thin shaft with needle tip.
      const shaft = len * 1.35;
      g.add(cyl(0.02, 0.026, shaft, dark, 0, -0.06, shaft / 2 - 0.15));
      g.add(cyl(0.004, 0.03, 0.2 * head, light, 0, -0.02, shaft - 0.12));
      for (let i = 0; i < m.fins + 1; i++) {
        g.add(box(0.16, 0.012, 0.05, glowDim, 0, -0.06, -0.1 + i * 0.09));
      }
      g.userData.muzzle.set(0, -0.02, shaft + 0.05);
      break;
    }
    case 3: {
      // GAUNTLET — compact horizontal knuckle bar.
      g.add(cyl(0.03, 0.034, 0.18, dark, 0, -0.1, -0.08));
      g.add(box(0.09, 0.07, 0.2 * head, body, 0, 0.0, 0.08));
      for (let i = 0; i < 3; i++) {
        g.add(cyl(0.014, 0.014, 0.05, glow, -0.03 + i * 0.03, 0.045, 0.08 + 0.02 * head));
      }
      g.userData.muzzle.set(0, 0.04, 0.2 * head);
      break;
    }
    case 4: {
      // SCYTHE — long pole with wide angled blade.
      g.add(cyl(0.022, 0.026, len * 1.3, dark, 0, -0.04, len * 0.45));
      const blade = box(0.02, 0.34 * head, 0.09, light, 0, 0.16 * head, len * 1.05);
      blade.rotation.x = -0.5;
      g.add(blade);
      g.add(box(0.008, 0.3 * head, 0.02, glow, 0, 0.18 * head, len * 1.02));
      g.userData.muzzle.set(0, 0.16 * head, len * 1.1);
      break;
    }
    case 5: {
      // AXE — haft with wedge head and glow edge.
      g.add(cyl(0.024, 0.028, len * 0.8, dark, 0, -0.06, len * 0.25));
      const hx = 0.2 * head;
      const headMesh = box(hx, hx * 1.5, 0.06, body, hx * 0.35, 0.02, len * 0.62);
      headMesh.rotation.z = -0.35;
      g.add(headMesh);
      const edgeMesh = box(0.02, hx * 1.4, 0.05, glow, hx * 0.62, 0.05, len * 0.62);
      edgeMesh.rotation.z = -0.35;
      g.add(edgeMesh);
      g.userData.muzzle.set(hx * 0.6, 0.05, len * 0.62);
      break;
    }
    case 6: {
      // TONFA — short thick baton with side handle and wrap rings.
      g.add(cyl(0.034, 0.038, 0.4 * head, dark, 0, -0.04, 0.08));
      g.add(box(0.1, 0.03, 0.05, body, 0, 0.0, 0.02));
      for (let i = 0; i < 3; i++) g.add(torus(0.042, 0.008, glowDim, 0, -0.04, -0.04 + i * 0.1));
      g.userData.muzzle.set(0, 0.0, 0.2 * head);
      break;
    }
    default: {
      // WARHAMMER — haft with twin-faced block head (bulkier than MAG HAMMER).
      g.add(cyl(0.026, 0.03, 0.34, dark, 0, -0.08, -0.08));
      const hw = 0.15 * head;
      g.add(box(hw * 2.2, hw * 1.6, hw * 2.0, body, 0, 0.14, 0.2));
      g.add(box(hw * 2.3, hw * 0.5, hw * 2.1, glow, 0, 0.14 + hw * 0.9, 0.2));
      g.add(box(hw * 2.3, hw * 0.5, hw * 2.1, glowDim, 0, 0.14 - hw * 0.9, 0.2));
      g.userData.muzzle.set(0, 0.14, 0.2 + hw);
      break;
    }
  }
};

const _stripMat = new THREE.MeshStandardMaterial({ color: 0xb9ccd9, metalness: 0.9, roughness: 0.25 });
const light_strip = (): THREE.Material => _stripMat;

export const buildWeaponModel = (id: WeaponId, accentColor: number, arsenal?: ArsenalModel | null): THREE.Group => {
  const g = new THREE.Group();
  const def = WEAPONS[id];
  const dark = mat(0x1c2734, 0.85, 0.32);
  const body = mat(0x3a4c5f, 0.8, 0.38);
  const light = mat(0xb9ccd9, 0.9, 0.25);
  const glow = mat(accentColor, 0.2, 0.3, accentColor, 2.2);
  const glowDim = mat(accentColor, 0.4, 0.5, accentColor, 0.7);
  g.userData.muzzle = new THREE.Vector3(0, 0, 0.5);

  // WEAPON FORGE: arsenal items carry cls+variant — build the unique
  // per-item model (64 individual weapons) instead of the chassis model.
  if (arsenal?.cls) {
    const built = buildForgeWeapon(g, arsenal.cls, arsenal.variant ?? 0, accentColor, arsenal);
    if (built) {
      const muzzle = (g.userData.muzzle as THREE.Vector3 | undefined) ?? new THREE.Vector3(0, 0, 0.4);
      const opts: Partial<Record<WeaponAnchorName, THREE.Vector3>> = {};
      if (FORGE_MELEE_CLASSES.has(arsenal.cls)) {
        opts.RightHandGrip = new THREE.Vector3(0, -0.2, 0.1);
        opts.MeleePivot = new THREE.Vector3(0, 0.05, 0.4);
        opts.LeftHandGrip = new THREE.Vector3(0, -0.1, 0.4);
        opts.ReloadInteractionPoint = opts.MeleePivot;
        opts.WeaponCenterOfMass = new THREE.Vector3(0, 0.05, 0.4);
      }
      addWeaponAnchors(g, muzzle, opts);
      g.userData.color = def.color;
      return g;
    }
  }

  switch (id) {
    case 'coil': {
      g.add(box(0.11, 0.14, 0.44, body, 0, 0, 0.02));
      g.add(cyl(0.045, 0.05, 0.36, light, 0, 0.02, 0.3));
      for (let i = 0; i < 3; i++) g.add(torus(0.075, 0.014, glow, 0, 0.02, 0.16 + i * 0.1));
      g.add(box(0.06, 0.16, 0.1, dark, 0, -0.12, -0.04));
      g.add(box(0.06, 0.05, 0.16, glowDim, 0, 0.1, 0.02));
      g.userData.muzzle.set(0, 0.02, 0.5);
      break;
    }
    case 'pulse': {
      g.add(box(0.12, 0.16, 0.34, body, 0, 0, 0));
      g.add(cyl(0.03, 0.035, 0.26, light, -0.035, 0.02, 0.26));
      g.add(cyl(0.03, 0.035, 0.26, light, 0.035, 0.02, 0.26));
      for (let i = 0; i < 3; i++) g.add(box(0.13, 0.02, 0.06, glow, 0, 0.07, -0.08 + i * 0.08));
      g.add(box(0.05, 0.15, 0.08, dark, 0, -0.13, -0.05));
      g.add(box(0.02, 0.08, 0.2, glowDim, -0.065, 0.01, 0.02));
      g.userData.muzzle.set(0, 0.02, 0.4);
      break;
    }
    case 'arc': {
      g.add(box(0.13, 0.15, 0.3, body, 0, 0, 0));
      g.add(torus(0.11, 0.028, glow, 0.075, 0, -0.02));
      g.add(torus(0.11, 0.01, light, 0.075, 0, -0.02));
      g.add(cyl(0.05, 0.07, 0.2, light, 0, 0.03, 0.26));
      for (let i = 0; i < 3; i++) {
        const prong = box(0.02, 0.02, 0.16, glow, 0, 0, 0.36);
        prong.position.x = Math.cos((i / 3) * Math.PI * 2) * 0.08;
        prong.position.y = 0.03 + Math.sin((i / 3) * Math.PI * 2) * 0.08;
        g.add(prong);
      }
      g.add(box(0.05, 0.14, 0.08, dark, 0, -0.13, -0.06));
      g.userData.muzzle.set(0, 0.03, 0.44);
      break;
    }
    case 'rail': {
      g.add(box(0.1, 0.12, 0.6, body, 0, 0, 0));
      g.add(box(0.03, 0.03, 0.62, glow, -0.055, 0.01, 0.1));
      g.add(box(0.03, 0.03, 0.62, glow, 0.055, 0.01, 0.1));
      g.add(cyl(0.035, 0.035, 0.5, light, 0, 0.02, 0.38));
      g.add(cyl(0.028, 0.028, 0.16, dark, 0, 0.12, 0.06));
      g.add(box(0.02, 0.04, 0.12, glow, 0, 0.15, 0.12));
      g.add(box(0.05, 0.14, 0.08, dark, 0, -0.12, -0.12));
      g.add(box(0.16, 0.02, 0.3, light, 0, 0.1, -0.16));
      g.userData.muzzle.set(0, 0.02, 0.66);
      break;
    }
    case 'scrap': {
      g.add(box(0.14, 0.16, 0.3, body, 0, 0, 0));
      g.add(cyl(0.16, 0.07, 0.24, light, 0, 0.02, 0.26));
      g.add(torus(0.15, 0.018, glow, 0, 0.02, 0.38));
      g.add(box(0.1, 0.1, 0.12, dark, 0.02, 0.12, -0.08));
      g.add(box(0.06, 0.15, 0.08, dark, 0, -0.13, -0.05));
      g.userData.muzzle.set(0, 0.02, 0.42);
      break;
    }
    case 'tether': {
      g.add(box(0.11, 0.13, 0.32, body, 0, 0, 0));
      g.add(cyl(0.08, 0.08, 0.06, dark, 0.085, 0, -0.02));
      g.add(torus(0.06, 0.012, glow, 0.085, 0, -0.02));
      g.add(cyl(0.04, 0.05, 0.24, light, 0, 0.02, 0.24));
      for (let i = 0; i < 3; i++) {
        const prong = box(0.02, 0.02, 0.12, glow, 0, 0, 0.34);
        prong.position.x = Math.cos((i / 3) * Math.PI * 2 + 0.4) * 0.06;
        prong.position.y = 0.02 + Math.sin((i / 3) * Math.PI * 2 + 0.4) * 0.06;
        g.add(prong);
      }
      g.add(box(0.05, 0.14, 0.08, dark, 0, -0.12, -0.06));
      g.userData.muzzle.set(0, 0.02, 0.4);
      break;
    }
    case 'anchor': {
      g.add(box(0.13, 0.14, 0.34, body, 0, 0, 0));
      g.add(cyl(0.06, 0.08, 0.2, light, 0, 0.02, 0.24));
      g.add(box(0.02, 0.22, 0.02, glow, 0, 0.2, 0.04));
      g.add(torus(0.06, 0.012, glow, 0, 0.32, 0.04));
      g.add(box(0.14, 0.04, 0.1, glowDim, 0, 0.06, 0.16));
      g.add(box(0.05, 0.14, 0.08, dark, 0, -0.12, -0.06));
      g.userData.muzzle.set(0, 0.02, 0.4);
      break;
    }
    case 'hammer': {
      if (arsenal?.sil !== undefined) {
        buildMelee(g, arsenal.sil, arsenal, accentColor);
        break;
      }
      g.add(cyl(0.028, 0.028, 0.62, dark, 0, -0.1, 0.08));
      g.add(box(0.34, 0.2, 0.2, body, 0, 0.22, 0.34));
      g.add(box(0.36, 0.04, 0.04, glow, 0, 0.22, 0.44));
      g.add(box(0.04, 0.04, 0.24, glow, -0.16, 0.22, 0.34));
      g.add(box(0.04, 0.04, 0.24, glow, 0.16, 0.22, 0.34));
      g.add(torus(0.06, 0.014, glow, 0, 0.32, 0.34));
      g.userData.muzzle.set(0, 0.22, 0.46);
      break;
    }
    case 'prism': {
      g.add(box(0.11, 0.14, 0.4, body, 0, 0, 0.02));
      g.add(box(0.07, 0.07, 0.26, light, 0, 0.02, 0.26));
      for (let i = 0; i < 3; i++) {
        const prong = box(0.03, 0.09, 0.2, glow, 0, 0.02, 0.32);
        prong.position.x = Math.cos((i / 3) * Math.PI * 2) * 0.07;
        prong.position.y = 0.02 + Math.sin((i / 3) * Math.PI * 2) * 0.07;
        g.add(prong);
      }
      g.add(box(0.1, 0.02, 0.22, glowDim, 0, 0.1, 0.02));
      g.add(box(0.05, 0.14, 0.08, dark, 0, -0.12, -0.06));
      g.userData.muzzle.set(0, 0.02, 0.44);
      break;
    }
    case 'mortar': {
      g.add(box(0.15, 0.15, 0.36, body, 0, 0, -0.02));
      const tube = cyl(0.105, 0.09, 0.3, light, 0, 0.08, 0.22);
      tube.rotation.x = Math.PI / 2.6;
      g.add(tube);
      g.add(torus(0.115, 0.02, glow, 0, 0.13, 0.36));
      g.add(box(0.08, 0.08, 0.16, dark, 0, 0.2, 0.06));
      g.add(box(0.06, 0.15, 0.08, dark, 0, -0.12, -0.06));
      g.userData.muzzle.set(0, 0.16, 0.42);
      break;
    }
    case 'flak': {
      g.add(box(0.14, 0.16, 0.36, body, 0, 0, 0));
      g.add(cyl(0.07, 0.07, 0.32, light, -0.04, 0.03, 0.28));
      g.add(cyl(0.07, 0.07, 0.32, light, 0.04, 0.03, 0.28));
      g.add(torus(0.075, 0.016, glow, -0.04, 0.03, 0.42));
      g.add(torus(0.075, 0.016, glow, 0.04, 0.03, 0.42));
      g.add(box(0.12, 0.03, 0.12, glowDim, 0, 0.1, 0.02));
      g.add(box(0.05, 0.14, 0.08, dark, 0, -0.13, -0.08));
      g.userData.muzzle.set(0, 0.03, 0.46);
      break;
    }
    case 'thrum': {
      // Resonance cannon: heavy barrel with concentric resonance rings
      g.add(box(0.16, 0.18, 0.42, body, 0, 0, -0.02));
      g.add(cyl(0.075, 0.085, 0.4, light, 0, 0.02, 0.3));
      for (let i = 0; i < 4; i++) g.add(torus(0.1 - i * 0.008, 0.012, glow, 0, 0.02, 0.14 + i * 0.1));
      g.add(cyl(0.05, 0.06, 0.18, dark, 0, 0.12, -0.02));
      g.add(box(0.08, 0.09, 0.14, glowDim, 0, 0.16, 0.04));
      g.add(box(0.06, 0.16, 0.09, dark, 0, -0.14, -0.06));
      g.userData.muzzle.set(0, 0.02, 0.52);
      break;
    }
    case 'tagger': {
      // Polarity tagger: slim carbine with dual pole prongs
      g.add(box(0.1, 0.13, 0.38, body, 0, 0, 0.02));
      g.add(cyl(0.035, 0.04, 0.3, light, 0, 0.02, 0.3));
      g.add(torus(0.055, 0.012, glow, 0, 0.02, 0.34));
      g.add(torus(0.055, 0.012, mat(0xffa42e, 0.2, 0.3, 0xffa42e, 1.6), 0, 0.02, 0.42));
      for (const sx of [-1, 1]) {
        const prong = box(0.02, 0.05, 0.16, glowDim, sx * 0.055, 0.06, 0.28);
        prong.rotation.z = sx * 0.25;
        g.add(prong);
      }
      g.add(box(0.07, 0.02, 0.16, glowDim, 0, 0.09, -0.02));
      g.add(box(0.05, 0.14, 0.08, dark, 0, -0.12, -0.08));
      g.userData.muzzle.set(0, 0.02, 0.46);
      break;
    }
    case 'vortex': {
      // Gravity mortar: wide mortar tube with vortex rings
      g.add(box(0.17, 0.17, 0.34, body, 0, 0, -0.04));
      const tube = cyl(0.12, 0.1, 0.26, light, 0, 0.1, 0.2);
      tube.rotation.x = Math.PI / 2.4;
      g.add(tube);
      g.add(torus(0.13, 0.02, glow, 0, 0.14, 0.34));
      g.add(torus(0.09, 0.014, glowDim, 0, 0.17, 0.4));
      for (let i = 0; i < 3; i++) {
        const fin = box(0.02, 0.12, 0.16, glowDim, 0, 0, 0);
        fin.position.set(Math.cos((i / 3) * Math.PI * 2) * 0.12, -0.02, Math.sin((i / 3) * Math.PI * 2) * 0.12 - 0.02);
        fin.rotation.y = (i / 3) * Math.PI * 2;
        g.add(fin);
      }
      g.add(box(0.06, 0.16, 0.09, dark, 0, -0.13, -0.08));
      g.userData.muzzle.set(0, 0.18, 0.44);
      break;
    }
    case 'kickback': {
      // Kickback carbine: compact frame with charge magazine and prongs
      g.add(box(0.11, 0.14, 0.34, body, 0, 0, 0.02));
      g.add(cyl(0.04, 0.045, 0.26, light, 0, 0.02, 0.28));
      g.add(box(0.07, 0.1, 0.12, dark, 0, -0.1, -0.04));
      for (let i = 0; i < 3; i++) g.add(box(0.03, 0.03, 0.05, glow, -0.05 + i * 0.05, -0.06, 0.02));
      g.add(box(0.12, 0.03, 0.14, glowDim, 0, 0.08, 0.14));
      g.add(torus(0.045, 0.01, glow, 0, 0.02, 0.42));
      g.add(box(0.05, 0.13, 0.08, dark, 0, -0.12, -0.1));
      g.userData.muzzle.set(0, 0.02, 0.42);
      break;
    }
    // ---- WEAPON OVERHAUL 2.0: all new MAIN/SUB equipment ids -------------
    default: {
      if (buildV2Weapon(g, id, accentColor, arsenal)) break;
    }
  }
  // chassis fallback path (no forge item): same hardware language as forge
  if (!arsenal?.cls) dressWeaponHardware(g, accentColor, isMeleeId(id));
  g.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.castShadow = true;
      o.receiveShadow = false;
    }
  });
  if (arsenal) dressArsenal(g, arsenal, accentColor);
  g.userData.color = def.color;
  return g;
};

// ==========================================================================
// WEAPON OVERHAUL 2.0 — original procedural models for all 22 equipment ids.
// Every builder produces a distinct silhouette; shared helpers keep the
// near-future industrial language (dark alloy, machined edges, energy glow).
// ==========================================================================

export const rubber = (): THREE.Material => mat(0x141a20, 0.05, 0.92);
export const ceramic = (): THREE.Material => mat(0x232f3d, 0.55, 0.5);
export const copper = (): THREE.Material => mat(0xa06a3c, 0.9, 0.35);
export const steel = (): THREE.Material => mat(0x8fa3b8, 0.95, 0.22);

// ---------------------------------------------------------------------------
// PART 19 — animation anchor points. Every v2 model gets named Object3D
// anchors so first/third-person animation can grip, aim and swing correctly.
// ---------------------------------------------------------------------------
export type WeaponAnchorName =
  | 'RightHandGrip' | 'LeftHandGrip' | 'MuzzlePoint'
  | 'ReloadInteractionPoint' | 'MeleePivot'
  | 'WeaponCenterOfMass' | 'AnimationRoot';

const ANCHOR_NAMES: WeaponAnchorName[] = [
  'RightHandGrip', 'LeftHandGrip', 'MuzzlePoint',
  'ReloadInteractionPoint', 'MeleePivot',
  'WeaponCenterOfMass', 'AnimationRoot',
];

/**
 * Attach the standard animation anchors to a weapon group.
 * `muzzle` is the existing userData.muzzle vector; `opts` overrides per weapon.
 */
export const addWeaponAnchors = (
  g: THREE.Group,
  muzzle: THREE.Vector3,
  opts: Partial<Record<WeaponAnchorName, THREE.Vector3>> = {},
): void => {
  const defaults: Record<WeaponAnchorName, THREE.Vector3> = {
    RightHandGrip: new THREE.Vector3(0, -0.11, -0.06),
    LeftHandGrip: new THREE.Vector3(0, -0.06, 0.22),
    MuzzlePoint: muzzle.clone(),
    ReloadInteractionPoint: new THREE.Vector3(0, -0.16, -0.02),
    MeleePivot: new THREE.Vector3(0, 0, 0),
    WeaponCenterOfMass: new THREE.Vector3(0, 0, 0.08),
    AnimationRoot: new THREE.Vector3(0, 0, 0),
  };
  const anchors: Partial<Record<WeaponAnchorName, THREE.Object3D>> = {};
  for (const name of ANCHOR_NAMES) {
    const pos = opts[name] ?? defaults[name];
    const node = new THREE.Object3D();
    node.name = name;
    node.position.copy(pos);
    g.add(node);
    anchors[name] = node;
  }
  g.userData.anchors = anchors;
};

/** PART 19-6 detail pass: panel seams, fasteners, grip ribs, sights. */
const screw = (x: number, y: number, z: number, r = 0.008): THREE.Mesh => {
  const s = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.008, 8), steel());
  s.rotation.x = Math.PI / 2;
  s.position.set(x, y, z);
  return s;
};

const seam = (w: number, h: number, x: number, y: number, z: number): THREE.Mesh =>
  box(w, h, 0.006, mat(0x0c1116, 0.4, 0.7), x, y, z, 0.002);

/** Generic industrial detail pass for ranged v2 weapons (z-forward). */
const dressRangedV2 = (g: THREE.Group, accent: number): void => {
  const seamMat = mat(0x0c1116, 0.4, 0.7);
  const dark = mat(0x1c2734, 0.85, 0.32);
  // panel seams along the receiver sides
  for (const sx of [-1, 1]) {
    g.add(seam(0.006, 0.09, sx * 0.052, 0.0, 0.0));
    g.add(seam(0.006, 0.09, sx * 0.052, 0.0, 0.14));
    // fasteners
    g.add(screw(sx * 0.055, 0.045, -0.1));
    g.add(screw(sx * 0.055, -0.045, -0.1));
    g.add(screw(sx * 0.055, 0.045, 0.18));
  }
  // top rail ribs
  for (let i = 0; i < 4; i++) g.add(box(0.03, 0.008, 0.02, seamMat, 0, 0.095, -0.12 + i * 0.07));
  // rear notch sight
  g.add(box(0.02, 0.025, 0.015, dark, 0, 0.085, -0.2));
  // grip ribs (vertical texture on the pistol grip zone)
  for (let i = 0; i < 4; i++) {
    g.add(box(0.075, 0.008, 0.095, seamMat, 0, -0.1 - i * 0.028, -0.02));
  }
  // accent pinstripe near the muzzle
  g.add(box(0.006, 0.006, 0.1, mat(accent, 0.3, 0.4, accent, 1.4), 0, 0.055, 0.3));
};

/** Detail pass for melee v2 weapons. */
const dressMeleeV2 = (g: THREE.Group): void => {
  const seamMat = mat(0x0c1116, 0.4, 0.7);
  // grip wrap rings near the handle (negative z end)
  for (let i = 0; i < 3; i++) {
    g.add(torus(0.032, 0.006, seamMat, 0, -0.16 - i * 0.045, 0.05));
  }
  // pommel cap
  g.add(screw(0, -0.3, 0.05, 0.012));
};

/** Detail pass for SUB gadget models. */
const dressSubV2 = (g: THREE.Group, accent: number): void => {
  g.add(box(0.006, 0.006, 0.08, mat(accent, 0.3, 0.4, accent, 1.2), 0, 0.06, 0.02));
  g.add(screw(0.05, 0.03, 0, 0.007));
  g.add(screw(-0.05, 0.03, 0, 0.007));
};

/** Build a v2 equipment model into `g`. Returns false for unknown ids. */
const buildV2Weapon = (g: THREE.Group, id: WeaponId, accent: number, arsenal?: ArsenalModel | null): boolean => {
  const dark = mat(0x1c2734, 0.85, 0.32);
  const body = mat(0x3a4c5f, 0.8, 0.38);
  const light = mat(0xb9ccd9, 0.9, 0.25);
  const glow = mat(accent, 0.2, 0.3, accent, 2.4);
  const glowDim = mat(accent, 0.4, 0.5, accent, 0.8);
  const grip = rubber();
  const ceram = ceramic();
  const mz = (x: number, y: number, z: number): void => { g.userData.muzzle = new THREE.Vector3(x, y, z); };

  // ---------------------------------------------------------- RANGED MAIN
  switch (id) {
    case 'vector': {
      // standard assault rifle: receiver + handguard + mag + stock + core
      g.add(box(0.1, 0.13, 0.4, body, 0, 0, 0.02));
      g.add(cyl(0.04, 0.045, 0.34, light, 0, 0.015, 0.32));
      g.add(box(0.07, 0.16, 0.09, grip, 0, -0.13, -0.02));
      g.add(box(0.06, 0.14, 0.08, ceram, 0, -0.12, 0.1));
      g.add(box(0.09, 0.05, 0.18, dark, 0, -0.02, -0.24));
      g.add(cyl(0.035, 0.035, 0.1, glow, 0, 0.02, 0.05));
      g.add(box(0.02, 0.03, 0.3, glowDim, 0.055, 0.02, 0.15));
      mz(0, 0.015, 0.5); break;
    }
    case 'smg': {
      // compact SMG: stubby barrel, boxy receiver, top rail, wire stock
      g.add(box(0.11, 0.14, 0.26, body, 0, 0, 0.03));
      g.add(cyl(0.032, 0.036, 0.16, light, 0, 0.02, 0.24));
      g.add(box(0.09, 0.03, 0.2, dark, 0, 0.09, 0.02));
      g.add(box(0.05, 0.13, 0.07, grip, 0, -0.12, -0.04));
      g.add(box(0.04, 0.04, 0.16, dark, 0, 0.01, -0.2));
      g.add(torus(0.05, 0.012, glow, 0, 0.02, 0.32));
      for (let i = 0; i < 3; i++) g.add(box(0.12, 0.015, 0.03, glowDim, 0, 0.045, -0.04 + i * 0.07));
      mz(0, 0.02, 0.34); break;
    }
    case 'carbine': {
      // precision carbine: long barrel, scope, bipod, skeleton stock
      g.add(box(0.09, 0.12, 0.5, body, 0, 0, 0.04));
      g.add(cyl(0.03, 0.033, 0.4, light, 0, 0.02, 0.42));
      g.add(cyl(0.045, 0.045, 0.14, dark, 0, 0.1, 0.1));
      g.add(torus(0.05, 0.012, glow, 0, 0.1, 0.17));
      g.add(box(0.02, 0.06, 0.02, glowDim, 0, 0.1, 0.1));
      g.add(box(0.05, 0.12, 0.07, grip, 0, -0.11, -0.1));
      g.add(box(0.07, 0.04, 0.22, ceram, 0, -0.03, -0.28));
      for (const sx of [-1, 1]) g.add(cyl(0.008, 0.008, 0.12, dark, sx * 0.05, -0.06, 0.3));
      mz(0, 0.02, 0.64); break;
    }
    case 'scatter': {
      // heavy scattergun: twin wide bores + pump + thick receiver
      g.add(box(0.16, 0.17, 0.36, body, 0, 0, -0.02));
      g.add(cyl(0.055, 0.06, 0.3, light, -0.045, 0.02, 0.28));
      g.add(cyl(0.055, 0.06, 0.3, light, 0.045, 0.02, 0.28));
      g.add(cyl(0.06, 0.06, 0.08, dark, -0.045, 0.02, 0.44));
      g.add(cyl(0.06, 0.06, 0.08, dark, 0.045, 0.02, 0.44));
      g.add(box(0.1, 0.07, 0.16, grip, 0, -0.02, 0.22));
      g.add(box(0.18, 0.05, 0.12, ceram, 0, -0.1, -0.06));
      g.add(box(0.05, 0.15, 0.09, grip, 0, -0.13, -0.12));
      g.add(torus(0.09, 0.016, glow, 0, 0.02, 0.3));
      mz(0, 0.02, 0.5); break;
    }
    case 'railgun': {
      // rail charger: very long twin rails + massive charge core
      g.add(box(0.12, 0.14, 0.7, body, 0, 0, 0.02));
      g.add(box(0.025, 0.025, 0.66, glow, -0.06, 0.02, 0.14));
      g.add(box(0.025, 0.025, 0.66, glow, 0.06, 0.02, 0.14));
      g.add(cyl(0.09, 0.09, 0.2, dark, 0, 0.03, -0.08));
      g.add(cyl(0.07, 0.07, 0.24, glow, 0, 0.03, -0.08));
      g.add(box(0.05, 0.16, 0.1, grip, 0, -0.14, -0.1));
      g.add(box(0.2, 0.03, 0.3, ceram, 0, 0.11, -0.18));
      g.add(box(0.03, 0.05, 0.4, glowDim, 0, 0.1, 0.2));
      mz(0, 0.02, 0.74); break;
    }
    case 'disc': {
      // arc disc launcher: emitter ring + three prongs + disc magazine
      g.add(box(0.12, 0.14, 0.28, body, 0, 0, 0));
      g.add(torus(0.13, 0.03, glow, 0, 0.02, 0.22));
      g.add(torus(0.1, 0.014, light, 0, 0.02, 0.22));
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        const prong = box(0.02, 0.03, 0.14, light, Math.cos(a) * 0.1, 0.02 + Math.sin(a) * 0.1, 0.3);
        g.add(prong);
      }
      g.add(cyl(0.05, 0.05, 0.1, ceram, 0, -0.05, -0.08));
      g.add(box(0.05, 0.13, 0.08, grip, 0, -0.12, -0.05));
      mz(0, 0.02, 0.4); break;
    }
    case 'lobber': {
      // gravity lobber: fat angled tube + gravity rings + loader hatch
      g.add(box(0.17, 0.18, 0.36, body, 0, 0, -0.04));
      const tube = cyl(0.11, 0.095, 0.3, light, 0, 0.09, 0.22);
      tube.rotation.x = Math.PI / 2.5;
      g.add(tube);
      g.add(torus(0.12, 0.02, glow, 0, 0.13, 0.36));
      g.add(torus(0.08, 0.014, glowDim, 0, 0.16, 0.42));
      g.add(box(0.1, 0.1, 0.14, dark, 0, 0.19, 0.02));
      g.add(box(0.06, 0.16, 0.09, grip, 0, -0.13, -0.08));
      mz(0, 0.17, 0.44); break;
    }
    case 'flak': {
      // flak interceptor: triple short tubes in a triangular cluster
      g.add(box(0.15, 0.16, 0.32, body, 0, 0, -0.02));
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + 0.5;
        const t = cyl(0.045, 0.05, 0.22, light, Math.cos(a) * 0.055, 0.03 + Math.sin(a) * 0.055, 0.26);
        t.rotation.x = Math.PI / 2;
        g.add(t);
        g.add(torus(0.055, 0.012, glow, Math.cos(a) * 0.055, 0.03 + Math.sin(a) * 0.055, 0.37));
      }
      g.add(box(0.12, 0.04, 0.14, ceram, 0, 0.11, -0.02));
      g.add(box(0.05, 0.14, 0.08, grip, 0, -0.12, -0.08));
      mz(0, 0.06, 0.4); break;
    }
    case 'resonance': {
      // resonance driver: horn + stacked resonance rings + coil core
      g.add(box(0.13, 0.15, 0.34, body, 0, 0, -0.02));
      const horn = cyl(0.05, 0.11, 0.22, light, 0, 0.02, 0.3);
      horn.rotation.x = Math.PI / 2;
      g.add(horn);
      for (let i = 0; i < 4; i++) g.add(torus(0.1 - i * 0.009, 0.013, i % 2 ? glow : glowDim, 0, 0.02, 0.12 + i * 0.09));
      g.add(cyl(0.04, 0.04, 0.16, dark, 0, 0.13, -0.04));
      g.add(box(0.06, 0.15, 0.08, grip, 0, -0.13, -0.06));
      mz(0, 0.02, 0.46); break;
    }
    case 'reclaimer': {
      // scrap reclaimer: hopper drum + intake claws + conveyor feed
      g.add(box(0.15, 0.17, 0.3, body, 0, 0, -0.02));
      g.add(cyl(0.09, 0.09, 0.18, ceram, 0, 0.13, -0.04));
      g.add(torus(0.1, 0.018, copper(), 0, 0.13, 0.05));
      g.add(cyl(0.04, 0.05, 0.24, light, 0, 0.02, 0.28));
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        g.add(box(0.02, 0.06, 0.1, dark, Math.cos(a) * 0.07, 0.0, 0.38 + Math.sin(a) * 0.02));
      }
      g.add(box(0.05, 0.14, 0.08, grip, 0, -0.12, -0.08));
      g.add(box(0.04, 0.04, 0.2, glowDim, 0.08, 0.05, 0.1));
      mz(0, 0.02, 0.44); break;
    }

    // ---------------------------------------------------------- MELEE MAIN
    case 'blade': {
      // energy blade: long glowing edge + emitter guard + slim grip
      g.add(cyl(0.025, 0.03, 0.5, dark, 0, -0.28, 0.05));
      g.add(box(0.16, 0.035, 0.05, body, 0, -0.02, 0.05));
      const blade = box(0.018, 0.05, 0.62, light, 0, 0.02, 0.42);
      g.add(blade);
      g.add(box(0.012, 0.035, 0.58, glow, 0, 0.055, 0.42));
      g.add(box(0.05, 0.07, 0.08, ceram, 0, -0.02, 0.32));
      g.userData.muzzle = new THREE.Vector3(0, 0.05, 0.75); break;
    }
    case 'gauntlets': {
 // impact gauntlets: two blocky powered fists
      for (const sx of [-1, 1]) {
        g.add(box(0.09, 0.1, 0.12, body, sx * 0.07, 0, 0.05));
        g.add(box(0.1, 0.04, 0.1, ceram, sx * 0.07, 0.06, 0.05));
        g.add(box(0.02, 0.03, 0.02, glow, sx * 0.07, 0.02, 0.12));
        g.add(box(0.03, 0.08, 0.1, grip, sx * 0.07, -0.08, -0.01));
      }
      g.add(box(0.05, 0.06, 0.08, dark, 0, 0, -0.04));
      mz(0, 0.02, 0.14); break;
    }
    case 'spear': {
      // flux spear: long shaft + magnetic tip + emitter rings
      g.add(cyl(0.022, 0.026, 0.85, dark, 0, -0.15, 0.3));
      g.add(cyl(0.03, 0.03, 0.1, grip, 0, -0.32, 0.3));
      const tip = cyl(0.008, 0.05, 0.3, light, 0, 0.32, 0.3);
      tip.rotation.x = Math.PI / 2;
      g.add(tip);
      g.add(box(0.012, 0.012, 0.34, glow, 0, 0.32, 0.3));
      for (let i = 0; i < 3; i++) g.add(torus(0.045 - i * 0.008, 0.01, glowDim, 0, -0.05 + i * 0.12, 0.3));
      g.userData.muzzle = new THREE.Vector3(0, 0.32, 0.72); break;
    }
    case 'scythe': {
      // orbit scythe: long pole + curved energy blade arc
      g.add(cyl(0.026, 0.03, 0.9, dark, 0, -0.2, 0.25));
      g.add(box(0.14, 0.04, 0.06, body, 0, 0.18, 0.62));
      const b1 = box(0.02, 0.05, 0.4, light, 0, 0.26, 0.72);
      b1.rotation.x = -0.5; g.add(b1);
      const b2 = box(0.016, 0.04, 0.3, glow, 0, 0.34, 0.82);
      b2.rotation.x = -0.9; g.add(b2);
      g.add(torus(0.05, 0.012, glow, 0, 0.2, 0.6));
      g.userData.muzzle = new THREE.Vector3(0, 0.3, 0.9); break;
    }
    case 'axe': {
      // breaker axe: heavy wedge head + reinforced haft
      g.add(cyl(0.03, 0.034, 0.8, dark, 0, -0.18, 0.22));
      g.add(box(0.2, 0.24, 0.07, body, 0.08, 0.24, 0.55));
      g.add(box(0.22, 0.05, 0.08, glow, 0.1, 0.33, 0.55));
      g.add(box(0.05, 0.16, 0.09, ceram, -0.03, 0.24, 0.55));
      g.add(box(0.16, 0.05, 0.1, copper(), 0, 0.12, 0.5));
      g.userData.muzzle = new THREE.Vector3(0.12, 0.3, 0.6); break;
    }
    // 'hammer' melee uses its own case above (legacy id shared with v2)

    // ------------------------------------------------------------- SUB x6
    case 'repulse': {
      // repulse grenade: sphere charge + stabilizer fins + magnet core
      g.add(cyl(0.05, 0.05, 0.2, dark, 0, -0.12, 0));
      g.add(sphere(0.11, glow, 0, 0.02, 0));
      g.add(torus(0.12, 0.015, body, 0, 0.02, 0));
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        g.add(box(0.015, 0.09, 0.04, ceram, Math.cos(a) * 0.1, -0.02, Math.sin(a) * 0.1));
      }
      g.add(cyl(0.02, 0.02, 0.08, light, 0, 0.14, 0));
      mz(0, 0.14, 0); break;
    }
    case 'snare': {
      // gravity snare: squat canister + emitter prongs + gauge
      g.add(cyl(0.09, 0.1, 0.2, body, 0, -0.05, 0));
      g.add(cyl(0.05, 0.05, 0.14, ceram, 0, 0.1, 0));
      g.add(torus(0.1, 0.014, glow, 0, 0.02, 0));
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        g.add(box(0.015, 0.05, 0.03, dark, Math.cos(a) * 0.11, 0.08, Math.sin(a) * 0.11));
      }
      mz(0, 0.18, 0); break;
    }
    case 'mine': {
      // magnetic mine: flat disc + sensor dome + spike legs
      g.add(cyl(0.16, 0.18, 0.07, dark, 0, -0.06, 0));
      g.add(sphere(0.09, glowDim, 0, 0.02, 0));
      g.add(torus(0.15, 0.012, body, 0, -0.02, 0));
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        g.add(cyl(0.008, 0.008, 0.1, light, Math.cos(a) * 0.14, -0.1, Math.sin(a) * 0.14));
      }
      mz(0, 0.1, 0); break;
    }
    case 'beacon': {
      // sensor beacon: pole + antenna array + lens head
      g.add(cyl(0.025, 0.035, 0.4, body, 0, -0.1, 0));
      g.add(cyl(0.012, 0.012, 0.3, light, 0, 0.22, 0));
      g.add(sphere(0.05, glow, 0, 0.4, 0));
      g.add(torus(0.07, 0.01, glowDim, 0, 0.12, 0));
      g.add(box(0.08, 0.05, 0.05, ceram, 0, -0.02, 0));
      mz(0, 0.45, 0); break;
    }
    case 'shield': {
      // shield emitter: box projector + focusing lens disc
      g.add(box(0.12, 0.14, 0.1, body, 0, -0.02, 0));
      g.add(cyl(0.07, 0.07, 0.04, dark, 0, 0.04, 0.06));
      g.add(torus(0.08, 0.015, glow, 0, 0.04, 0.08));
      g.add(box(0.03, 0.1, 0.06, grip, 0, -0.12, -0.02));
      for (const sx of [-1, 1]) g.add(box(0.02, 0.06, 0.08, ceram, sx * 0.07, 0.02, 0));
      mz(0, 0.04, 0.12); break;
    }
    case 'hook': {
      // tether hook: launcher body + spool + pronged muzzle
      g.add(box(0.1, 0.12, 0.24, body, 0, 0, 0));
      g.add(cyl(0.05, 0.05, 0.08, copper(), 0, 0.02, -0.05));
      g.add(cyl(0.03, 0.035, 0.18, light, 0, 0.02, 0.2));
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        g.add(box(0.015, 0.02, 0.1, glow, Math.cos(a) * 0.05, 0.02 + Math.sin(a) * 0.05, 0.3));
      }
      g.add(box(0.04, 0.11, 0.07, grip, 0, -0.11, -0.03));
      mz(0, 0.02, 0.36); break;
    }
    default:
      return false;
  }
  // PART 19 — category detail pass + animation anchors for every v2 model.
  const RANGED = new Set(['vector', 'smg', 'carbine', 'scatter', 'railgun', 'disc', 'lobber', 'flak', 'resonance', 'reclaimer']);
  const MELEE = new Set(['blade', 'gauntlets', 'spear', 'scythe', 'axe']);
  const SUB = new Set(['repulse', 'snare', 'mine', 'beacon', 'shield', 'hook']);
  if (RANGED.has(id)) dressRangedV2(g, accent);
  else if (MELEE.has(id)) dressMeleeV2(g);
  else if (SUB.has(id)) dressSubV2(g, accent);
  const muzzle = (g.userData.muzzle as THREE.Vector3 | undefined) ?? new THREE.Vector3(0, 0, 0.4);
  const anchorOpts: Partial<Record<WeaponAnchorName, THREE.Vector3>> = {};
  if (MELEE.has(id)) {
    // melee weapons grip the handle below origin; pivot at the balance point
    const pivotZ: Record<string, number> = { blade: 0.3, gauntlets: 0.05, spear: 0.3, scythe: 0.5, axe: 0.4 };
    const pz = pivotZ[id] ?? 0.2;
    anchorOpts.RightHandGrip = new THREE.Vector3(0, -0.22, 0.05);
    anchorOpts.MeleePivot = new THREE.Vector3(0, 0.05, pz);
    anchorOpts.LeftHandGrip = new THREE.Vector3(0, -0.1, pz);
    anchorOpts.ReloadInteractionPoint = anchorOpts.MeleePivot;
    anchorOpts.WeaponCenterOfMass = new THREE.Vector3(0, 0.05, pz);
  } else if (SUB.has(id)) {
    // gadgets are held low; reload point = the activation surface
    anchorOpts.RightHandGrip = new THREE.Vector3(0, -0.1, 0);
    anchorOpts.LeftHandGrip = new THREE.Vector3(0, -0.05, 0.08);
  }
  addWeaponAnchors(g, muzzle, anchorOpts);
  if (arsenal) dressArsenal(g, arsenal, accent);
  return true;
};

const sphere = (r: number, m: THREE.Material, x: number, y: number, z: number): THREE.Mesh => {
  const s = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), m);
  s.position.set(x, y, z);
  return s;
};

export const disposeWeaponMaterials = (): void => {
  matCache.forEach((m) => m.dispose());
  matCache.clear();
};

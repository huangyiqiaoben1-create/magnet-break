import * as THREE from 'three';
import { makeNormalTexture } from './Environment';

export interface MaterialLib {
  panel: THREE.MeshStandardMaterial;
  panelDark: THREE.MeshStandardMaterial;
  panelLight: THREE.MeshStandardMaterial;
  steel: THREE.MeshStandardMaterial;
  darkMetal: THREE.MeshStandardMaterial;
  accent: THREE.MeshStandardMaterial;
  accentSoft: THREE.MeshStandardMaterial;
  glass: THREE.MeshStandardMaterial;
  hazard: THREE.MeshStandardMaterial;
  rubber: THREE.MeshStandardMaterial;
  white: THREE.MeshStandardMaterial;
  gold: THREE.MeshStandardMaterial;
  hologram: THREE.MeshBasicMaterial;
  hazardTex: THREE.Texture;
  panelTex: THREE.Texture;
  grateTex: THREE.Texture;
  normalTex: THREE.Texture;
  dispose(): void;
}

const makeCanvasTexture = (
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
  repeat: [number, number] = [1, 1],
): THREE.Texture => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (ctx) draw(ctx);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
};

export const createMaterialLib = (accentColor: number): MaterialLib => {
  const hazardTex = makeCanvasTexture(
    128,
    128,
    (ctx) => {
      ctx.fillStyle = '#1a1f26';
      ctx.fillRect(0, 0, 128, 128);
      ctx.fillStyle = '#e8a020';
      for (let i = -128; i < 256; i += 64) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i + 32, 0);
        ctx.lineTo(i + 32 + 128, 128);
        ctx.lineTo(i + 128, 128);
        ctx.closePath();
        ctx.fill();
      }
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.lineWidth = 6;
      ctx.strokeRect(0, 0, 128, 128);
    },
    [2, 2],
  );

  const panelTex = makeCanvasTexture(
    256,
    256,
    (ctx) => {
      ctx.fillStyle = '#8d9dad';
      ctx.fillRect(0, 0, 256, 256);
      // fine machined grain
      for (let i = 0; i < 900; i++) {
        const x = Math.random() * 256, y = Math.random() * 256;
        ctx.fillStyle = `rgba(${Math.random() > 0.5 ? '255,255,255' : '10,20,30'},${0.02 + Math.random() * 0.04})`;
        ctx.fillRect(x, y, 1 + Math.random() * 2, 1);
      }
      // panel seams — inset border + mid cross
      ctx.strokeStyle = 'rgba(20,30,45,0.55)';
      ctx.lineWidth = 4;
      ctx.strokeRect(4, 4, 248, 248);
      ctx.lineWidth = 2;
      ctx.strokeRect(14, 14, 228, 228);
      ctx.strokeStyle = 'rgba(20,30,45,0.35)';
      ctx.beginPath(); ctx.moveTo(128, 14); ctx.lineTo(128, 242); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(14, 128); ctx.lineTo(242, 128); ctx.stroke();
      // corner bolts
      ctx.fillStyle = 'rgba(30,45,60,0.5)';
      for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 4; j++) {
          ctx.beginPath();
          ctx.arc(36 + i * 60, 36 + j * 60, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = 'rgba(200,220,235,0.25)';
          ctx.beginPath();
          ctx.arc(35 + i * 60, 35 + j * 60, 1.6, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = 'rgba(30,45,60,0.5)';
        }
      }
      // edge wear — bright worn corners
      ctx.strokeStyle = 'rgba(220,235,245,0.28)';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(8, 8); ctx.lineTo(60, 8); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(8, 8); ctx.lineTo(8, 60); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(248, 248); ctx.lineTo(196, 248); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(248, 248); ctx.lineTo(248, 196); ctx.stroke();
      const grad = ctx.createLinearGradient(0, 0, 256, 256);
      grad.addColorStop(0, 'rgba(255,255,255,0.14)');
      grad.addColorStop(0.5, 'rgba(255,255,255,0)');
      grad.addColorStop(1, 'rgba(0,0,0,0.2)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 256, 256);
    },
    [1, 1],
  );

  const grateTex = makeCanvasTexture(
    128,
    128,
    (ctx) => {
      ctx.fillStyle = '#2b3949';
      ctx.fillRect(0, 0, 128, 128);
      ctx.fillStyle = '#101a24';
      for (let y = 0; y < 128; y += 16) {
        ctx.fillRect(0, y, 128, 7);
      }
      ctx.strokeStyle = 'rgba(120,180,210,0.25)';
      ctx.lineWidth = 2;
      for (let x = 0; x < 128; x += 32) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, 128);
        ctx.stroke();
      }
      // wear streaks
      for (let i = 0; i < 40; i++) {
        const x = Math.random() * 128;
        ctx.strokeStyle = `rgba(180,200,215,${0.03 + Math.random() * 0.06})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, Math.random() * 128);
        ctx.lineTo(x + (Math.random() - 0.5) * 8, Math.random() * 128);
        ctx.stroke();
      }
    },
    [2, 2],
  );

  // Roughness variation map — grayscale noise + brushed streaks. Breaks up
  // the uniform "CG-perfect" reflections on large metal surfaces.
  const roughTex = makeCanvasTexture(
    128,
    128,
    (ctx) => {
      ctx.fillStyle = '#8a8a8a';
      ctx.fillRect(0, 0, 128, 128);
      for (let i = 0; i < 1400; i++) {
        const v = 90 + Math.floor(Math.random() * 110);
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillRect(Math.random() * 128, Math.random() * 128, 1 + Math.random() * 3, 1);
      }
      // brushed streaks along X
      for (let i = 0; i < 60; i++) {
        const y = Math.random() * 128;
        const v = 100 + Math.floor(Math.random() * 80);
        ctx.fillStyle = `rgba(${v},${v},${v},0.25)`;
        ctx.fillRect(0, y, 128, 1);
      }
    },
    [3, 3],
  );
  roughTex.colorSpace = THREE.NoColorSpace;

  // Procedural normal map: fine machined grain + panel seams give the big
  // metal surfaces real micro-relief under the IBL environment reflections.
  const normalTex = makeNormalTexture(256, 2.0, 11);
  normalTex.repeat.set(2, 2);

  const panel = new THREE.MeshStandardMaterial({
    color: 0x51677d,
    map: panelTex,
    metalness: 0.72,
    roughness: 0.42,
    roughnessMap: roughTex,
    normalMap: normalTex,
    normalScale: new THREE.Vector2(0.55, 0.55),
    envMapIntensity: 0.85,
  });
  const panelDark = new THREE.MeshStandardMaterial({
    color: 0x263442,
    metalness: 0.82,
    roughness: 0.38,
    roughnessMap: roughTex,
    normalMap: normalTex,
    normalScale: new THREE.Vector2(0.5, 0.5),
    envMapIntensity: 0.7,
  });
  const panelLight = new THREE.MeshStandardMaterial({
    color: 0x93a9bb,
    metalness: 0.55,
    roughness: 0.46,
    roughnessMap: roughTex,
    normalMap: normalTex,
    normalScale: new THREE.Vector2(0.45, 0.45),
    envMapIntensity: 0.9,
  });
  const steel = new THREE.MeshStandardMaterial({
    color: 0xa8bccb,
    metalness: 0.95,
    roughness: 0.24,
    roughnessMap: roughTex,
    normalMap: normalTex,
    normalScale: new THREE.Vector2(0.35, 0.35),
    envMapIntensity: 1.25,
  });
  const darkMetal = new THREE.MeshStandardMaterial({
    color: 0x16222e,
    metalness: 0.9,
    roughness: 0.35,
    roughnessMap: roughTex,
    normalMap: normalTex,
    normalScale: new THREE.Vector2(0.45, 0.45),
    envMapIntensity: 0.9,
  });
  const accent = new THREE.MeshStandardMaterial({
    color: accentColor,
    emissive: accentColor,
    emissiveIntensity: 2.4,
    metalness: 0.2,
    roughness: 0.3,
    toneMapped: false,
  });
  const accentSoft = new THREE.MeshStandardMaterial({
    color: accentColor,
    emissive: accentColor,
    emissiveIntensity: 0.9,
    metalness: 0.4,
    roughness: 0.5,
  });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x8fe8ff,
    metalness: 0.95,
    roughness: 0.06,
    transparent: true,
    opacity: 0.24,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const hazard = new THREE.MeshStandardMaterial({
    map: hazardTex,
    color: 0xffffff,
    metalness: 0.5,
    roughness: 0.55,
  });
  // sheen approximates soft subsurface scatter on rubber/suit trim — a cheap
  // fabric-like rim glow without a transmission render pass.
  const rubber = new THREE.MeshPhysicalMaterial({
    color: 0x1b2530,
    metalness: 0.1,
    roughness: 0.9,
    sheen: 0.5,
    sheenRoughness: 0.6,
    sheenColor: new THREE.Color(0x3a5a78),
    envMapIntensity: 0.5,
  });
  const white = new THREE.MeshPhysicalMaterial({
    color: 0xe8f4ff,
    metalness: 0.35,
    roughness: 0.35,
    sheen: 0.35,
    sheenRoughness: 0.5,
    sheenColor: new THREE.Color(0xbfd8ff),
    envMapIntensity: 0.7,
  });
  const gold = new THREE.MeshStandardMaterial({
    color: 0xffc44d,
    metalness: 0.95,
    roughness: 0.25,
  });
  const hologram = new THREE.MeshBasicMaterial({
    color: accentColor,
    transparent: true,
    opacity: 0.22,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });

  const lib: MaterialLib = {
    panel,
    panelDark,
    panelLight,
    steel,
    darkMetal,
    accent,
    accentSoft,
    glass,
    hazard,
    rubber,
    white,
    gold,
    hologram,
    hazardTex,
    panelTex,
    grateTex,
    normalTex,
    dispose() {
      [panel, panelDark, panelLight, steel, darkMetal, accent, accentSoft, glass, hazard, rubber, white, gold, hologram].forEach(
        (m) => m.dispose(),
      );
      hazardTex.dispose();
      panelTex.dispose();
      grateTex.dispose();
      roughTex.dispose();
      normalTex.dispose();
    },
  };
  // shared-library materials are reused across every placement — tag them so
  // level rebuilds never dispose materials they don't own
  for (const m of [panel, panelDark, panelLight, steel, darkMetal, accent, accentSoft, glass, hazard, rubber, white, gold, hologram]) {
    m.userData.mbShared = true;
  }
  return lib;
};

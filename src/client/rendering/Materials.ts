import * as THREE from 'three';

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
      ctx.strokeStyle = 'rgba(20,30,45,0.55)';
      ctx.lineWidth = 4;
      ctx.strokeRect(4, 4, 248, 248);
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 2;
      ctx.strokeRect(14, 14, 228, 228);
      ctx.fillStyle = 'rgba(30,45,60,0.5)';
      for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 4; j++) {
          ctx.beginPath();
          ctx.arc(36 + i * 60, 36 + j * 60, 4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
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
    },
    [2, 2],
  );

  const panel = new THREE.MeshStandardMaterial({
    color: 0x51677d,
    map: panelTex,
    metalness: 0.72,
    roughness: 0.42,
  });
  const panelDark = new THREE.MeshStandardMaterial({
    color: 0x263442,
    metalness: 0.82,
    roughness: 0.38,
  });
  const panelLight = new THREE.MeshStandardMaterial({
    color: 0x93a9bb,
    metalness: 0.55,
    roughness: 0.46,
  });
  const steel = new THREE.MeshStandardMaterial({
    color: 0xa8bccb,
    metalness: 0.95,
    roughness: 0.24,
  });
  const darkMetal = new THREE.MeshStandardMaterial({
    color: 0x16222e,
    metalness: 0.9,
    roughness: 0.35,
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
  const rubber = new THREE.MeshStandardMaterial({
    color: 0x1b2530,
    metalness: 0.1,
    roughness: 0.9,
  });
  const white = new THREE.MeshStandardMaterial({
    color: 0xe8f4ff,
    metalness: 0.35,
    roughness: 0.35,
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

  return {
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
    dispose() {
      [panel, panelDark, panelLight, steel, darkMetal, accent, accentSoft, glass, hazard, rubber, white, gold, hologram].forEach(
        (m) => m.dispose(),
      );
      hazardTex.dispose();
      panelTex.dispose();
      grateTex.dispose();
    },
  };
};

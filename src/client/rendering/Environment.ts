import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

/**
 * Image-based lighting environment: PMREM-filtered RoomEnvironment gives every
 * MeshStandardMaterial real specular reflections and sky/ground ambient fill —
 * the "HDRI" layer without shipping a multi-MB .hdr asset.
 */
export const createEnvironmentMap = (renderer: THREE.WebGLRenderer): THREE.Texture => {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  return env;
};

/** Deterministic value-noise heightfield → tangent-space normal map. */
export const makeNormalTexture = (size = 256, strength = 2.2, seed = 7): THREE.Texture => {
  const rand = (() => {
    let s = seed >>> 0;
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  })();
  // 3 octaves of value noise on a coarse grid, bilinear-upsampled
  const height = new Float32Array(size * size);
  const grid = (cells: number, amp: number, ox: number, oy: number) => {
    const g = new Float32Array(cells * cells);
    for (let i = 0; i < g.length; i++) g[i] = rand();
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const gx = ((x / size) * cells + ox) % cells;
        const gy = ((y / size) * cells + oy) % cells;
        const x0 = Math.floor(gx), y0 = Math.floor(gy);
        const fx = gx - x0, fy = gy - y0;
        const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
        const i = y * size + x;
        const h00 = g[y0 * cells + x0], h10 = g[y0 * cells + ((x0 + 1) % cells)];
        const h01 = g[((y0 + 1) % cells) * cells + x0], h11 = g[((y0 + 1) % cells) * cells + ((x0 + 1) % cells)];
        height[i] += amp * ((h00 * (1 - sx) + h10 * sx) * (1 - sy) + (h01 * (1 - sx) + h11 * sx) * sy);
      }
    }
  };
  grid(6, 1.0, 0, 0);
  grid(14, 0.5, 3.7, 9.1);
  grid(32, 0.25, 1.3, 5.9);

  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const at = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const i = (y * size + x) * 4;
      d[i] = (-dx * inv * 0.5 + 0.5) * 255;
      d[i + 1] = (dy * inv * 0.5 + 0.5) * 255;
      d[i + 2] = inv * 255;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
};

/** Soft radial gradient used as the alpha map for volumetric light shafts. */
export const makeShaftTexture = (): THREE.Texture => {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  // horizontal soft edge
  const g = ctx.createLinearGradient(0, 0, 64, 0);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.5, 'rgba(255,255,255,1)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 256);
  // vertical fade: bright base → dissolve toward the top
  const gv = ctx.createLinearGradient(0, 256, 0, 0);
  gv.addColorStop(0, 'rgba(0,0,0,1)');
  gv.addColorStop(0.75, 'rgba(0,0,0,0.55)');
  gv.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = gv;
  ctx.fillRect(0, 0, 64, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
};

/**
 * Fake volumetric light: additive gradient cylinders hanging under the accent
 * lights. Cheap stand-in for god rays — no raymarching, one overdrawn mesh each.
 */
export const createLightShafts = (color: number, positions: [number, number, number][]): THREE.Group => {
  const group = new THREE.Group();
  group.name = 'light-shafts';
  const tex = makeShaftTexture();
  for (const p of positions) {
    const mat = new THREE.MeshBasicMaterial({
      color,
      map: tex,
      transparent: true,
      opacity: 0.16,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
      toneMapped: false,
    });
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 3.4, 34, 20, 1, true), mat);
    shaft.position.set(p[0], p[1] + 8, p[2]);
    // slight lean toward the arena centre for a raking-light feel
    shaft.lookAt(0, shaft.position.y - 6, 0);
    shaft.rotateX(Math.PI / 2);
    shaft.renderOrder = 5;
    group.add(shaft);
  }
  return group;
};

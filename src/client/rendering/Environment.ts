import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';

/**
 * Image-based lighting environment: a custom outdoor PMREM scene — blue
 * gradient sky, warm sun disk, dark ground — baked once and shared by every
 * scene. Matches the game's sky art direction far better than a studio HDRI,
 * and gives metals believable sky/sun/ground reflections.
 */
export const createEnvironmentMap = (renderer: THREE.WebGLRenderer): THREE.Texture => {
  const envScene = new THREE.Scene();
  const sunDir = new THREE.Vector3(0.45, 0.8, 0.35).normalize();

  // gradient sky dome with horizon band + sun glow (matches createSky palette)
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSun;
      varying vec3 vDir;
      void main() {
        float h = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 top = vec3(0.043, 0.173, 0.314);   // #0b2c50
        vec3 mid = vec3(0.05, 0.10, 0.18);
        vec3 bot = vec3(0.008, 0.020, 0.043);   // #02050b
        vec3 col = mix(bot, mix(mid, top, smoothstep(0.35, 1.0, h)), smoothstep(0.0, 0.35, h));
        float s = max(dot(normalize(vDir), normalize(uSun)), 0.0);
        col += vec3(0.35, 0.55, 0.7) * pow(s, 8.0) * 0.5;    // broad sky glow
        col += vec3(1.0, 0.9, 0.7) * pow(s, 60.0) * 1.6;      // sun disk
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    uniforms: { uSun: { value: sunDir } },
  });
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(60, 32, 16), skyMat));

  // dark ground plane — grounds the reflections
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(60, 32),
    new THREE.MeshBasicMaterial({ color: 0x0a1420 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -4;
  envScene.add(ground);

  // hot sun quad for crisp specular highlights on metals
  const sun = new THREE.Mesh(
    new THREE.SphereGeometry(3.2, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0xfff2d0 }),
  );
  sun.position.copy(sunDir).multiplyScalar(45);
  envScene.add(sun);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(envScene, 0.04).texture;
  pmrem.dispose();
  envScene.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  });
  return env;
};

/**
 * Photo-real HDRI: loads a .hdr equirect and PMREM-bakes it for IBL.
 * Returns null on any failure so callers can keep the procedural env.
 */
export const loadHdriEnvironment = async (
  renderer: THREE.WebGLRenderer,
  url: string,
): Promise<THREE.Texture | null> => {
  try {
    const tex = await new HDRLoader().loadAsync(url);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromEquirectangular(tex).texture;
    pmrem.dispose();
    tex.dispose();
    return env;
  } catch (e) {
    console.warn('[env] HDRI load failed, keeping procedural env', e);
    return null;
  }
};

/** Fresnel rim-light injection for standard materials — cheap character pop. */
export const addRimLight = (mat: THREE.MeshStandardMaterial, color: number, power = 0.9): void => {
  const rimColor = new THREE.Color(color);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRimColor = { value: rimColor };
    shader.uniforms.uRimPower = { value: power };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRimColor;\nuniform float uRimPower;')
      .replace(
        '#include <opaque_fragment>',
        `float rimF = pow(1.0 - saturate(dot(normalize(vNormal), normalize(vViewPosition))), uRimPower);
         outgoingLight += uRimColor * rimF * 0.6;
         #include <opaque_fragment>`,
      );
  };
  mat.needsUpdate = true;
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

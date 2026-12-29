import * as THREE from 'three';
import type { QualityLevel } from '../../shared/types';
import { createLightShafts } from './Environment';

export interface SkyHandle {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
}

export const createSky = (
  topColor: number,
  bottomColor: number,
  sunDir: THREE.Vector3,
  accent: number,
): SkyHandle => {
  const uniforms = {
    uTop: { value: new THREE.Color(topColor) },
    uBottom: { value: new THREE.Color(bottomColor) },
    uSun: { value: sunDir.clone().normalize() },
    uAccent: { value: new THREE.Color(accent) },
    uTime: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    toneMapped: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vDir = normalize(world.xyz - cameraPosition);
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTop;
      uniform vec3 uBottom;
      uniform vec3 uSun;
      uniform vec3 uAccent;
      uniform float uTime;
      varying vec3 vDir;

      float hash(vec3 p) {
        p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      void main() {
        float h = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 col = mix(uBottom, uTop, pow(h, 0.85));
        float sun = max(dot(normalize(vDir), normalize(uSun)), 0.0);
        col += uAccent * pow(sun, 26.0) * 1.6;
        col += vec3(1.0, 0.86, 0.66) * pow(sun, 160.0) * 2.2;
        float band = smoothstep(0.02, 0.35, abs(vDir.y)) * 0.12;
        col += uAccent * band * (0.4 + 0.6 * sin(uTime * 0.2 + vDir.x * 4.0));
        float star = step(0.9985, hash(floor(vDir * 420.0))) * smoothstep(0.05, 0.5, vDir.y);
        col += vec3(star) * 0.9;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(520, 32, 20), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return { mesh, material };
};

/**
 * Keep the sky sphere centred on the camera and scaled just inside the far
 * plane. The sphere is authored at radius 520 — with camera.far below that
 * (boost tier, or any tightened far) the whole sky clipped to the clear
 * colour and the background went black. Scaling keeps it valid at any far.
 */
export const updateSky = (sky: SkyHandle, camera: THREE.PerspectiveCamera): void => {
  sky.mesh.position.copy(camera.position);
  const r = Math.max(50, camera.far * 0.88);
  sky.mesh.scale.setScalar(r / 520);
};

export interface LightingRig {
  group: THREE.Group;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  accentLights: THREE.PointLight[];
  update: (dt: number, elapsed: number) => void;
  dispose: () => void;
}

export const createLighting = (
  scene: THREE.Scene,
  sunDir: THREE.Vector3,
  sunColor: number,
  ambient: number,
  accent: number,
  quality: QualityLevel,
): LightingRig => {
  const group = new THREE.Group();
  group.name = 'lighting';

  const hemi = new THREE.HemisphereLight(0xcdefff, 0x1a2230, 1.15);
  hemi.position.set(0, 60, 0);
  group.add(hemi);

  const sun = new THREE.DirectionalLight(sunColor, 2.5);
  sun.position.copy(sunDir).normalize().multiplyScalar(80);
  sun.castShadow = quality !== 'low' && quality !== 'boost';
  const size = quality === 'ultra' ? 2048 : quality === 'high' ? 2048 : 1024;
  sun.shadow.mapSize.set(size, size);
  const cam = sun.shadow.camera;
  cam.left = -52;
  cam.right = 52;
  cam.top = 52;
  cam.bottom = -52;
  cam.near = 1;
  cam.far = 220;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.035;
  group.add(sun);
  group.add(sun.target);

  const ambientLight = new THREE.AmbientLight(ambient, 0.55);
  group.add(ambientLight);

  const accentLights: THREE.PointLight[] = [];
  const accentPositions: [number, number, number][] = [
    [-28, 14, -24],
    [28, 14, 24],
    [0, 22, 0],
  ];
  for (const p of accentPositions) {
    const light = new THREE.PointLight(accent, 40, 70, 2);
    light.position.set(...p);
    light.castShadow = false;
    group.add(light);
    accentLights.push(light);
  }

  // fake volumetric shafts under the accent lights (skipped on low/boost)
  if (quality !== 'low' && quality !== 'boost') {
    group.add(createLightShafts(accent, accentPositions));
  }

  scene.add(group);

  return {
    group,
    sun,
    hemi,
    accentLights,
    update(dt, elapsed) {
      accentLights.forEach((l, i) => {
        l.intensity = 30 + Math.sin(elapsed * 1.4 + i * 2.1) * 10;
      });
      hemi.intensity = 1.05 + Math.sin(elapsed * 0.4) * 0.05;
    },
    dispose() {
      scene.remove(group);
      sun.dispose();
      hemi.dispose();
      accentLights.forEach((l) => l.dispose());
    },
  };
};

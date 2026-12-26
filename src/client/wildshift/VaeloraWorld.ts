// WILDSHIFT — VAELORA continent generator.
// One continuous world: heightfield terrain + biome vertex colors + instanced
// vegetation/rocks/crystals + landmarks (Hearthroot Haven, Crownroot, volcano,
// glacier, canyon), resonance spires, veil rifts, waystones, shard fields and
// MAG-SWING anchor chains.
//
// Streaming: the world is split into CHUNK-sized cells. Each cell builds its
// terrain mesh, Rapier heightfield collider and instanced props as a
// time-sliced job (~5ms/frame), so entry and fast travel never freeze. Only
// chunks within the stream radius of the player are kept alive; 'near'
// (lite) detail shrinks the radius and prop counts.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { WILD_REGIONS, WILD_RIFTS, WILD_SPIRES, WILD_WAYSTONES, WILD_CREATURES } from '../../shared/wildshift';
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));
const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** deterministic pseudo-random in [0,1) */
function rand(seed: number): number {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function randRange(a: number, b: number, seed: number): number {
  return a + rand(seed) * (b - a);
}

export const WORLD_HALF = 1100;
const CHUNK = 440;
const NCHUNK = 5; // 2200 / 440
const CV = 33; // vertices per chunk edge (32 segments ≈ 13.75m)
const CS = CHUNK / (CV - 1);

// ---------- deterministic value noise ----------

function hash2(ix: number, iz: number, seed: number): number {
  let h = ix * 374761393 + iz * 668265263 + seed * 1013904223;
  h = (h ^ (h >> 13)) * 1274126177;
  return ((h ^ (h >> 16)) >>> 0) / 4294967295;
}
function vnoise2(x: number, z: number, seed: number): number {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}
function fbm2(x: number, z: number, oct: number, seed: number): number {
  let amp = 0.5, f = 1, sum = 0, norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += amp * vnoise2(x * f, z * f, seed + i * 7);
    norm += amp; amp *= 0.5; f *= 2.03;
  }
  return sum / norm;
}
function ridged(x: number, z: number, oct: number, seed: number): number {
  let amp = 0.5, f = 1, sum = 0, norm = 0;
  for (let i = 0; i < oct; i++) {
    const n = 1 - Math.abs(vnoise2(x * f, z * f, seed + i * 11) * 2 - 1);
    sum += amp * n * n; norm += amp; amp *= 0.5; f *= 2.1;
  }
  return sum / norm;
}

// ---------- region field weights (shared by terrain + props) ----------

function regionWeights(x: number, z: number): number[] {
  const w = WILD_REGIONS.map((r) => {
    const dx = x - r.cx, dz = z - r.cz;
    const d = Math.sqrt(dx * dx + dz * dz);
    const t = 1 - smoothstep(r.radius * 0.62, r.radius, d);
    return t * t * (3 - 2 * t);
  });
  const sum = w.reduce((a, b) => a + b, 0) || 1;
  return w.map((v) => v / sum);
}
function dominantRegion(x: number, z: number): number {
  const w = regionWeights(x, z);
  let best = 0;
  for (let i = 1; i < w.length; i++) if (w[i] > w[best]) best = i;
  return best;
}

// ---------- height field ----------

export function heightAt(x: number, z: number): number {
  const w = regionWeights(x, z);
  let h = 0;
  for (let i = 0; i < WILD_REGIONS.length; i++) {
    const r = WILD_REGIONS[i];
    const dx = x - r.cx, dz = z - r.cz;
    const d2 = dx * dx + dz * dz;
    let rh = 0;
    switch (r.id) {
      case 'greenheart':
        rh = 14 + fbm2(x * 0.004, z * 0.004, 4, 11) * 42 + fbm2(x * 0.02, z * 0.02, 3, 12) * 10;
        break;
      case 'frostveil':
        rh = 95 + ridged(x * 0.0035, z * 0.0035, 4, 21) * 150 + fbm2(x * 0.012, z * 0.012, 3, 22) * 26;
        break;
      case 'sunscar':
        rh = 26 + fbm2(x * 0.006, z * 0.006, 4, 31) * 34 + Math.abs(fbm2(x * 0.0022, z * 0.0022, 3, 32) - 0.5) * 90;
        break;
      case 'verdant':
        rh = 46 + ridged(x * 0.0028, z * 0.0028, 4, 41) * 95 + fbm2(x * 0.01, z * 0.01, 3, 42) * 20;
        break;
      case 'embercoast': {
        const coast = Math.sqrt(dx * dx + dz * dz);
        const shore = smoothstep(r.radius * 0.35, r.radius * 0.95, coast);
        rh = 6 + fbm2(x * 0.008, z * 0.008, 3, 51) * 26 + shore * 120 + ridged(x * 0.005, z * 0.005, 3, 52) * 34;
        break;
      }
    }
    // relief scales each region's amplitude; clamped so borders stay walkable
    h += w[i] * rh * (0.6 + r.relief * 0.4);
  }
  // Heartmere — a large lake basin in the Greenheart lowlands
  {
    const lx = (x + 60) / 300, lz = (z - 180) / 210;
    const d = Math.sqrt(lx * lx + lz * lz);
    const lake = 1 - smoothstep(0.55, 1.0, d);
    h = h * (1 - lake * 0.85) + (-9) * lake * 0.85;
  }
  // Emberheart volcano — a tall cone with a crater
  {
    const vx = x - 560, vz = z - 560;
    const d = Math.sqrt(vx * vx + vz * vz);
    const cone = Math.max(0, 1 - d / 300);
    h += cone * cone * 235;
    if (d < 55) h -= (1 - d / 55) * 55; // crater bowl
  }
  // Mirrorglacier plateau — flatten the Frostveil crown
  {
    const gx = x + 620, gz = z + 820;
    const d = Math.sqrt(gx * gx + gz * gz);
    const m = 1 - smoothstep(120, 320, d);
    h = h * (1 - m * 0.6) + 168 * m * 0.6;
  }
  // Saltsea flats — low saline pan in the Sunscar south
  {
    const sx = (x + 80) / 260, sz = (z - 780) / 170;
    const d = Math.sqrt(sx * sx + sz * sz);
    const pan = 1 - smoothstep(0.6, 1.05, d);
    h = h * (1 - pan * 0.7) + 4 * pan * 0.7;
  }
  // Scarlet Reach — a canyon carved through the Sunscar east
  {
    const cx = (x - 620) / 90, cz = (z + 160) / 520;
    const d = Math.sqrt(cx * cx + cz * cz);
    const canyon = 1 - smoothstep(0.55, 1.15, d);
    h -= canyon * 55;
    const rim = Math.exp(-Math.pow((d - 1.05) * 3.2, 2));
    h += rim * 26;
  }
  // world edge falloff into ocean
  const edge = Math.max(Math.abs(x), Math.abs(z)) / WORLD_HALF;
  h -= smoothstep(0.82, 1.0, edge) * 60;
  return h;
}

export function slopeAt(x: number, z: number): number {
  const e = 6;
  const dx = heightAt(x + e, z) - heightAt(x - e, z);
  const dz = heightAt(x, z + e) - heightAt(x, z - e);
  return Math.sqrt(dx * dx + dz * dz) / (2 * e);
}

function biomeColor(x: number, z: number, h: number, slope: number, out: THREE.Color): THREE.Color {
  const w = regionWeights(x, z);
  // pick dominant two regions for blending
  let i0 = 0, i1 = 1;
  for (let i = 0; i < w.length; i++) {
    if (w[i] > w[i0]) { i1 = i0; i0 = i; }
    else if (w[i] > w[i1]) i1 = i;
  }
  const c0 = new THREE.Color(WILD_REGIONS[i0].groundA).lerp(new THREE.Color(WILD_REGIONS[i0].groundB), 0.35);
  const c1 = new THREE.Color(WILD_REGIONS[i1].groundA).lerp(new THREE.Color(WILD_REGIONS[i1].groundB), 0.35);
  const t = clamp(w[i1] / Math.max(0.001, w[i0] + w[i1]), 0, 1);
  out.copy(c0).lerp(c1, t);
  const n = fbm2(x * 0.02 + 90, z * 0.02 - 33, 3, 77);
  out.offsetHSL(0, 0, (n - 0.5) * 0.07);
  // altitude bands
  if (h > 120) out.lerp(new THREE.Color(0.92, 0.95, 0.98), smoothstep(120, 190, h) * 0.85);
  else if (h > 78) out.lerp(new THREE.Color(0.62, 0.68, 0.72), smoothstep(78, 120, h) * 0.5);
  // underwater / shore
  if (h < 1.5) out.lerp(new THREE.Color(0.55, 0.62, 0.6), smoothstep(1.5, -2, h) * 0.7);
  // steep slopes → region rock tone
  if (slope > 0.55) out.lerp(new THREE.Color(WILD_REGIONS[i0].rock), smoothstep(0.55, 1.1, slope) * 0.8);
  return out;
}

// ---------- shared materials / geometries ----------

const trunkGeo = new THREE.CylinderGeometry(0.22, 0.42, 3.4, 5);
trunkGeo.translate(0, 1.7, 0);
const canopyGeo = new THREE.IcosahedronGeometry(1.9, 1);
canopyGeo.translate(0, 3.4, 0); // crown sits at trunk top, not buried at the base
const canopyGeo2 = new THREE.ConeGeometry(1.7, 4.6, 7);
canopyGeo2.translate(0, 3.6, 0);
const rockGeo = new THREE.DodecahedronGeometry(1, 0);
const tuftGeo = mergeGeometries([
  new THREE.ConeGeometry(0.5, 1.5, 4).translate(0, 0.75, 0),
  new THREE.ConeGeometry(0.4, 1.2, 4).translate(0.45, 0.6, 0.2),
  new THREE.ConeGeometry(0.38, 1.1, 4).translate(-0.4, 0.55, -0.25),
])!;
const crystalGeo = new THREE.OctahedronGeometry(0.7, 0);
crystalGeo.scale(0.7, 2.1, 0.7);
crystalGeo.translate(0, 0.9, 0);
const shardGeo = new THREE.OctahedronGeometry(0.55, 0);
shardGeo.scale(0.55, 1.5, 0.55);

function lam(color: number, opts: Partial<THREE.MeshStandardMaterialParameters> = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.95, metalness: 0.02, flatShading: true, ...opts });
}
const trunkMat = lam(0x5d4630);
const canopyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, flatShading: true });
const rockMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0.02, flatShading: true }); // tinted per-instance
const crystalMat = new THREE.MeshStandardMaterial({ color: 0x9fd8ff, emissive: 0x3fa9ff, emissiveIntensity: 0.9, roughness: 0.3, flatShading: true });
const crystalInstMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x3fa9ff, emissiveIntensity: 0.55, roughness: 0.3, flatShading: true }); // tinted per-instance
const shardMat = new THREE.MeshStandardMaterial({ color: 0xffd27a, emissive: 0xff9a2a, emissiveIntensity: 1.4, roughness: 0.35, flatShading: true });

// ---------- chunk jobs ----------

interface ChunkJob {
  ci: number; cj: number;
  minX: number; minZ: number;
  state: 'heights' | 'props' | 'done';
  heights: Float32Array;   // (CV*CV) row-major, row = z index
  trees: { x: number; y: number; z: number; s: number; pine: boolean; tint: THREE.Color }[];
  rocks: { x: number; y: number; z: number; s: number; tint: THREE.Color }[];
  tufts: { x: number; y: number; z: number; s: number; tint: THREE.Color }[];
  crystals: { x: number; y: number; z: number; s: number; tint: THREE.Color }[];
  propIdx: number;
  mesh?: THREE.Mesh;
  colliders: unknown[];
  group?: THREE.Group;
}

const PROP_COUNTS = { trees: 46, rocks: 30, tufts: 170, crystals: 14 };
const ROCK_DENSITY = [0.9, 0.85, 0.6, 0.95, 0.75];
const CRYSTAL_DENSITY = [0.4, 1.2, 0.2, 0.8, 1.4];

function newJob(ci: number, cj: number): ChunkJob {
  return {
    ci, cj,
    minX: -WORLD_HALF + ci * CHUNK, minZ: -WORLD_HALF + cj * CHUNK,
    state: 'heights', heights: new Float32Array(CV * CV),
    trees: [], rocks: [], tufts: [], crystals: [], propIdx: 0, colliders: [],
  };
}

/** Advance a chunk job by a wall-clock budget. Returns true when complete. */
function stepJob(job: ChunkJob, budgetMs: number, lite: boolean, seed: number): boolean {
  const t0 = performance.now();
  const { minX, minZ } = job;
  if (job.state === 'heights') {
    // compute height grid rows until budget exhausted
    for (let row = 0; row < CV; row++) {
      const z = minZ + row * CS;
      for (let i = 0; i < CV; i++) job.heights[row * CV + i] = heightAt(minX + i * CS, z);
      if (performance.now() - t0 > budgetMs) return false;
    }
    job.state = 'props';
  }
  if (job.state === 'props') {
    // rejection-sample flora; ~layer order: trees, rocks, tufts, crystals
    const layers: ('trees' | 'rocks' | 'tufts' | 'crystals')[] = ['trees', 'rocks', 'tufts', 'crystals'];
    const flora = WILD_REGIONS.map((r) => r.flora);
    const density = [
      flora,                                  // trees follow region flora
      ROCK_DENSITY,
      flora.map((f) => 0.45 + f * 0.95),      // tufts
      CRYSTAL_DENSITY,
    ];
    const scale = lite ? 0.55 : 1;
    while (job.propIdx < layers.length) {
      const layer = layers[job.propIdx];
      const target = Math.round(PROP_COUNTS[layer] * scale);
      const arr = job[layer] as { x: number; y: number; z: number; s: number; pine?: boolean; tint: THREE.Color }[];
      if ((job as unknown as Record<string, number>)[layer + 'Done'] === undefined) {
        (job as unknown as Record<string, number>)[layer + 'Done'] = 0;
        (job as unknown as Record<string, number>)[layer + 'Tried'] = 0;
      }
      const doneKey = layer + 'Done', triedKey = layer + 'Tried';
      const jrec = job as unknown as Record<string, number>;
      while (jrec[doneKey] < target && jrec[triedKey] < target * 9) {
        jrec[triedKey]++;
        const x = minX + 8 + rand(seed + job.ci * 31 + job.cj * 57 + jrec[triedKey] * 3) * (CHUNK - 16);
        const z = minZ + 8 + rand(seed * 3 + job.ci * 13 + job.cj * 71 + jrec[triedKey] * 5) * (CHUNK - 16);
        const h = heightAt(x, z);
        if (h < 1.2 || h > 210) continue;
        const sl = slopeAt(x, z);
        if (sl > 1.15) continue;
        const dr = dominantRegion(x, z);
        const dens = density[job.propIdx][dr];
        const r = rand(seed * 7 + job.ci * 17 + job.cj * 23 + jrec[triedKey]);
        if (r > dens * (layer === 'tufts' ? 3.2 : layer === 'trees' ? 1.0 : layer === 'rocks' ? 1.15 : 1.0)) continue;
        if (layer === 'trees' && sl > 0.75) continue;
        if (layer === 'crystals' && dr === 2) continue; // not in the badlands
        const s = layer === 'tufts'
          ? randRange(0.7, 1.6, seed + jrec[triedKey])
          : layer === 'crystals'
            ? randRange(0.7, 2.1, seed + jrec[triedKey] * 2)
            : randRange(0.75, 1.7, seed + jrec[triedKey]);
        // per-layer tint: foliage / rock / pale crystal — materials are white
        const rr2 = rand(seed * 11 + job.ci * 5 + job.cj * 7 + jrec[triedKey] * 13);
        const tint = new THREE.Color();
        if (layer === 'trees' || layer === 'tufts') {
          tint.setHex(WILD_REGIONS[dr].foliage);
          tint.offsetHSL((rr2 - 0.5) * 0.04, (rr2 - 0.5) * 0.15, (rr2 - 0.5) * 0.18 + (layer === 'tufts' ? 0.12 : 0));
        } else if (layer === 'rocks') {
          tint.setHex(WILD_REGIONS[dr].rock);
          tint.offsetHSL(0, 0, (rr2 - 0.5) * 0.16);
        } else {
          tint.setHex(0xd8ecff).offsetHSL(0, 0, (rr2 - 0.5) * 0.15);
        }
        arr.push({
          x, y: h - 0.15, z, s,
          ...(layer === 'trees' ? { pine: dr === 1 || (dr === 3 && rand(seed + jrec[triedKey]) > 0.6) } : {}),
          tint,
        });
        jrec[doneKey]++;
        if (performance.now() - t0 > budgetMs) return false;
      }
      job.propIdx++;
      if (performance.now() - t0 > budgetMs) return false;
    }
    job.state = 'done';
  }
  return job.state === 'done';
}

/** Build the THREE objects + physics colliders for a finished job. */
function finalizeChunk(scene: THREE.Scene, physics: PhysicsWorld, job: ChunkJob): void {
  const group = new THREE.Group();
  group.position.set(job.minX + CHUNK / 2, 0, job.minZ + CHUNK / 2);

  // terrain mesh — local coords centered on chunk
  const geo = new THREE.PlaneGeometry(CHUNK, CHUNK, CV - 1, CV - 1);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const col = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const lx = pos.getX(i), lz = pos.getZ(i);
    const gx = job.minX + CHUNK / 2 + lx, gz = job.minZ + CHUNK / 2 + lz;
    // nearest grid vertex
    const gi = clamp(Math.round((gx - job.minX) / CS), 0, CV - 1);
    const gj = clamp(Math.round((gz - job.minZ) / CS), 0, CV - 1);
    const h = job.heights[gj * CV + gi];
    pos.setY(i, h);
    const hl = job.heights[gj * CV + Math.max(0, gi - 1)];
    const hr = job.heights[gj * CV + Math.min(CV - 1, gi + 1)];
    const hd = job.heights[Math.max(0, gj - 1) * CV + gi];
    const hu = job.heights[Math.min(CV - 1, gj + 1) * CV + gi];
    const slope = Math.sqrt((hr - hl) * (hr - hl) + (hu - hd) * (hu - hd)) / (2 * CS);
    biomeColor(gx, gz, h, slope, col);
    colors[i * 3] = col.r; colors[i * 3 + 1] = col.g; colors[i * 3 + 2] = col.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0.02 });
  const mesh = new THREE.Mesh(geo, terrainMat);
  mesh.receiveShadow = true;
  group.add(mesh);
  job.mesh = mesh;

  // physics heightfield — Rapier wants column-major heights (x-major index),
  // so transpose the row-major (z-row) grid. Field is centred on chunk centre.
  const n = CV - 1;
  const pheights = new Float32Array(CV * CV);
  for (let j = 0; j < CV; j++) {
    for (let i = 0; i < CV; i++) pheights[i * CV + j] = job.heights[j * CV + i];
  }
  job.colliders.push(physics.addHeightfield(group.position.x, 0, group.position.z, n, n, pheights, CHUNK, 1, CHUNK));

  const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpE = new THREE.Euler(), tmpS = new THREE.Vector3(), tmpP = new THREE.Vector3();
  const place = (arr: { x: number; y: number; z: number; s: number; tint: THREE.Color; pine?: boolean }[], geoU: THREE.BufferGeometry, mat: THREE.Material, shadow: boolean) => {
    if (!arr.length) return;
    const im = new THREE.InstancedMesh(geoU, mat, arr.length);
    im.castShadow = shadow; im.receiveShadow = true;
    arr.forEach((p, k) => {
      tmpP.set(p.x - group.position.x, p.y - group.position.y, p.z - group.position.z);
      tmpE.set(0, rand(k * 3.7 + p.x) * Math.PI * 2, 0);
      tmpQ.setFromEuler(tmpE);
      tmpS.setScalar(p.s);
      tmpM.compose(tmpP, tmpQ, tmpS);
      im.setMatrixAt(k, tmpM);
      im.setColorAt(k, p.tint);
    });
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    group.add(im);
  };
  const pines = job.trees.filter(t => t.pine), broad = job.trees.filter(t => !t.pine);
  place(pines, canopyGeo2, canopyMat, true);
  place(broad, canopyGeo, canopyMat, true);
  // trunks as separate instanced mesh sharing the same transforms subset — rebuild simply:
  if (job.trees.length) {
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, job.trees.length);
    trunks.castShadow = true;
    job.trees.forEach((p, k) => {
      tmpP.set(p.x - group.position.x, p.y - group.position.y, p.z - group.position.z);
      tmpE.set(0, rand(k * 1.3) * Math.PI * 2, 0);
      tmpQ.setFromEuler(tmpE);
      tmpS.setScalar(p.s);
      tmpM.compose(tmpP, tmpQ, tmpS);
      trunks.setMatrixAt(k, tmpM);
    });
    trunks.instanceMatrix.needsUpdate = true;
    group.add(trunks);
  }
  place(job.rocks, rockGeo, rockMat, true);
  place(job.tufts, tuftGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true }), false);
  place(job.crystals, crystalGeo, crystalInstMat, true);
  // rock colliders for large boulders
  for (const r of job.rocks) {
    if (r.s > 2.0) {
      job.colliders.push(physics.addStaticCylinder(r.x, r.y + r.s * 0.4, r.z, r.s * 0.9, r.s * 0.85));
    }
  }
  scene.add(group);
  job.group = group;
}

// ---------- landmarks (built once, ahead of streaming) ----------

function buildHaven(scene: THREE.Scene, physics: PhysicsWorld): THREE.Vector3 {
  const cx = -140, cz = -60;
  const y = heightAt(cx, cz);
  const g = new THREE.Group();
  g.position.set(cx, y, cz);
  const wood = lam(0x8a6b48), woodDark = lam(0x5f4630), stone = lam(0x8d8a84);
  // plaza disc
  const plaza = new THREE.Mesh(new THREE.CylinderGeometry(26, 30, 1.6, 28), stone);
  plaza.position.y = 0.4; plaza.receiveShadow = true; plaza.castShadow = true;
  g.add(plaza);
  physics.addStaticCylinder(cx, y + 0.4, cz, 0.8, 27);
  // ring of homes
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + 0.3;
    const hx = Math.cos(a) * 17, hz = Math.sin(a) * 17;
    const hut = new THREE.Group();
    hut.position.set(hx, 1.2, hz);
    hut.lookAt(0, 1.2, 0);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.8, 3.4, 8), wood);
    base.position.y = 1.7; base.castShadow = true;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(4.1, 2.6, 8), woodDark);
    roof.position.y = 4.9; roof.castShadow = true;
    const door = new THREE.Mesh(new THREE.BoxGeometry(1.2, 2, 0.3), lam(0x2c2018));
    door.position.set(0, 1.1, 3.5);
    // warm windows flanking the door + step + eave trim
    const winMat = new THREE.MeshBasicMaterial({ color: 0xffc873, toneMapped: false });
    for (const sx of [-1, 1]) {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.5), winMat);
      win.position.set(sx * 1.05, 1.9, 3.34);
      hut.add(win);
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.62, 0.06), woodDark);
      frame.position.set(sx * 1.05, 1.9, 3.3);
      hut.add(frame);
    }
    const step = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.18, 0.9), stone);
    step.position.set(0, 0.09, 4.0);
    const eave = new THREE.Mesh(new THREE.CylinderGeometry(4.35, 4.35, 0.16, 8), woodDark);
    eave.position.y = 3.55;
    hut.add(base, roof, door, step, eave);
    g.add(hut);
    physics.addStaticCylinder(cx + hx, y + 1.2 + 1.7, cz + hz, 1.8, 3.4);
  }
  // central spire — the Haven Resonance Spire (story anchor)
  const spireMat = new THREE.MeshStandardMaterial({ color: 0x7fd4ff, emissive: 0x2fa8ff, emissiveIntensity: 1.2, roughness: 0.3 });
  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 2.6, 26, 6), spireMat);
  spire.position.y = 13.5; spire.castShadow = true;
  const spireBase = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 5.4, 3, 8), stone);
  spireBase.position.y = 1.5;
  const halo = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.18, 8, 24), spireMat);
  halo.position.y = 24; halo.rotation.x = Math.PI / 2;
  // resonance rings climbing the spire + rune circle on the plaza
  for (const [ry, rr] of [[7, 1.5], [14, 1.15], [20, 0.9]] as const) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(rr, 0.07, 6, 20), spireMat);
    ring.position.y = ry; ring.rotation.x = Math.PI / 2;
    g.add(ring);
  }
  const runeMat = new THREE.MeshBasicMaterial({ color: 0x54c8ff, transparent: true, opacity: 0.55, toneMapped: false, side: THREE.DoubleSide });
  const rune = new THREE.Mesh(new THREE.RingGeometry(3.1, 3.5, 40), runeMat);
  rune.rotation.x = -Math.PI / 2; rune.position.y = 1.25;
  g.add(rune);
  g.add(spire, spireBase, halo);
  physics.addStaticCylinder(cx, y + 1.5 + 1.5, cz, 1.5, 4.6);
  // dock reaching into Heartmere
  const dock = new THREE.Mesh(new THREE.BoxGeometry(5, 0.5, 22), woodDark);
  dock.position.set(-30, 0.6, 14); dock.rotation.y = 0.5; dock.castShadow = true;
  g.add(dock);
  scene.add(g);
  return new THREE.Vector3(cx, y + 1.2, cz);
}

function buildCrownroot(scene: THREE.Scene, physics: PhysicsWorld): void {
  const x = 880, z = -880;
  const y = heightAt(x, z);
  const trunkMat2 = lam(0x4a3626), canopyMat2 = lam(0x2e7d4f);
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(6, 11, 60, 10), trunkMat2);
  trunk.position.set(x, y + 30, z); trunk.castShadow = true;
  const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(34, 1), canopyMat2);
  crown.position.set(x, y + 78, z); crown.scale.y = 0.55; crown.castShadow = true;
  const crown2 = new THREE.Mesh(new THREE.IcosahedronGeometry(20, 1), canopyMat2);
  crown2.position.set(x + 18, y + 66, z + 10); crown2.castShadow = true;
  // magic ring at the trunk base + glow orbs woven into the crown
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x8fe8b0, transparent: true, opacity: 0.6, toneMapped: false, side: THREE.DoubleSide });
  const magicRing = new THREE.Mesh(new THREE.TorusGeometry(13, 0.22, 6, 40), ringMat);
  magicRing.position.set(x, y + 2.2, z); magicRing.rotation.x = Math.PI / 2;
  const orbMat = new THREE.MeshBasicMaterial({ color: 0xc8ffd8, toneMapped: false });
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const orb = new THREE.Mesh(new THREE.SphereGeometry(1.4, 8, 6), orbMat);
    orb.position.set(x + Math.cos(a) * 20, y + 74 + (i % 2) * 8, z + Math.sin(a) * 20);
    scene.add(orb);
  }
  scene.add(trunk, crown, crown2, magicRing);
  physics.addStaticCylinder(x, y + 30, z, 30, 9);
  // roots
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const root = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 3.2, 26, 6), trunkMat2);
    root.position.set(x + Math.cos(a) * 13, y + 4, z + Math.sin(a) * 13);
    root.rotation.z = Math.cos(a) * 0.7; root.rotation.x = -Math.sin(a) * 0.7;
    root.castShadow = true;
    scene.add(root);
  }
}

function buildVolcano(scene: THREE.Scene, physics: PhysicsWorld): void {
  const x = 560, z = 560;
  const y = heightAt(x, z);
  const rock = lam(0x3a3230), glow = new THREE.MeshStandardMaterial({ color: 0xff5a1a, emissive: 0xff4400, emissiveIntensity: 2.2 });
  const cone = new THREE.Mesh(new THREE.ConeGeometry(300, 240, 24, 4, true), rock);
  cone.position.set(x, y + 100, z);
  // carve visual crater by scaling top — keep simple cone + lava disc
  const lava = new THREE.Mesh(new THREE.CylinderGeometry(52, 40, 6, 20), glow);
  lava.position.set(x, y + 218, z);
  // crater rim spires + lava crack ring at the vent base
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.4;
    const sp = new THREE.Mesh(new THREE.ConeGeometry(9 + (i % 3) * 3, 26 + (i % 2) * 14, 6), rock);
    sp.position.set(x + Math.cos(a) * 120, y + 96, z + Math.sin(a) * 120);
    sp.rotation.z = Math.cos(a) * 0.32;
    sp.rotation.x = -Math.sin(a) * 0.32;
    sp.castShadow = true;
    scene.add(sp);
  }
  const crackMat = new THREE.MeshBasicMaterial({ color: 0xff7a26, transparent: true, opacity: 0.7, toneMapped: false });
  const crack = new THREE.Mesh(new THREE.RingGeometry(46, 50, 28), crackMat);
  crack.rotation.x = -Math.PI / 2; crack.position.set(x, y + 216.2, z);
  scene.add(crack);
  const ventGlow = new THREE.PointLight(0xff6a22, 60, 260, 1.8);
  ventGlow.position.set(x, y + 225, z);
  scene.add(cone, lava, ventGlow);
  physics.addStaticCylinder(x, y + 110, z, 120, 240);
}

function buildGlacier(scene: THREE.Scene): void {
  const x = -620, z = -820;
  const y = heightAt(x, z);
  const ice = new THREE.MeshStandardMaterial({ color: 0xbfe4ff, roughness: 0.55, metalness: 0.05, flatShading: true, transparent: true, opacity: 0.92 });
  for (let i = 0; i < 4; i++) {
    const spire = new THREE.Mesh(new THREE.ConeGeometry(14 - i * 2, 60 - i * 8, 6), ice);
    spire.position.set(x + i * 16 - 24, y + 26 - i * 4, z + i * 10 - 15);
    spire.rotation.z = (i - 1.5) * 0.14;
    spire.castShadow = true;
    scene.add(spire);
  }
}

function buildCanyonRocks(scene: THREE.Scene, physics: PhysicsWorld): void {
  const rock = lam(0x8a4a3a);
  for (let i = 0; i < 14; i++) {
    const t = i / 13;
    const x = 160 + t * 900;
    const z = -160 + Math.sin(t * 9) * 60 + t * 120;
    const h = heightAt(x, z);
    const r = new THREE.Mesh(new THREE.DodecahedronGeometry(randRange(6, 15, i * 7), 0), rock);
    r.position.set(x, h + 3, z);
    r.scale.y = randRange(1.4, 2.6, i * 3);
    r.rotation.set(rand(i) * 3, rand(i * 2) * 3, rand(i * 5) * 3);
    r.castShadow = true;
    scene.add(r);
    if (r.geometry.parameters.radius > 8) physics.addStaticCylinder(x, h + 4, z, 6, 7);
  }
}

// ---------- caves (surface-built interiors: floor + wall ring + ceiling) ----------

export interface WildCave { x: number; z: number; name: string }

function buildCave(scene: THREE.Scene, physics: PhysicsWorld, x: number, z: number, name: string,
  wallMat: THREE.Material, floorMat: THREE.Material, accentMat: THREE.Material, entranceAngle: number): WildCave {
  // floor sits just above the highest terrain sample inside the chamber
  let maxH = -Infinity;
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2, rr = (i % 3) * 4;
    maxH = Math.max(maxH, heightAt(x + Math.cos(a) * rr, z + Math.sin(a) * rr));
  }
  const floorY = maxH + 0.35;
  const R = 10.5, WALL_H = 5.2;
  const g = new THREE.Group();
  g.position.set(x, floorY, z);
  const floor = new THREE.Mesh(new THREE.CylinderGeometry(R + 1.5, R + 2.5, 1.2, 20), floorMat);
  floor.position.y = -0.6; floor.receiveShadow = true;
  const ceil = new THREE.Mesh(new THREE.CylinderGeometry(R + 2, R + 0.5, 1.4, 20), wallMat);
  ceil.position.y = WALL_H + 0.7;
  g.add(floor, ceil);
  physics.addStaticCylinder(x, floorY - 0.6, z, 0.6, R + 2);
  physics.addStaticCylinder(x, floorY + WALL_H + 0.7, z, 0.7, R + 2); // ceiling — blocks glide-through
  // wall ring — 14 segments, gap at entranceAngle ±0.42 rad
  const SEG = 14;
  for (let i = 0; i < SEG; i++) {
    const a = (i / SEG) * Math.PI * 2;
    let d = Math.abs(((a - entranceAngle + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
    if (d < 0.46) continue; // entrance gap
    const wx = Math.cos(a) * (R + 0.4), wz = Math.sin(a) * (R + 0.4);
    const wall = new THREE.Mesh(new THREE.BoxGeometry(5.4, WALL_H, 1.4), wallMat);
    wall.position.set(wx, WALL_H / 2, wz);
    wall.rotation.y = -a + Math.PI / 2;
    wall.castShadow = true; wall.receiveShadow = true;
    g.add(wall);
    // approximate collider per segment — radius overlaps neighbours so no gaps
    physics.addStaticCylinder(x + wx, floorY + WALL_H / 2, z + wz, WALL_H / 2, 2.6);
  }
  // entrance frame rocks
  for (const s of [-1, 1]) {
    const a = entranceAngle + s * 0.5;
    const px = Math.cos(a) * (R + 1.2), pz = Math.sin(a) * (R + 1.2);
    const pillar = new THREE.Mesh(new THREE.DodecahedronGeometry(2.6, 0), wallMat);
    pillar.position.set(px, 1.6, pz); pillar.scale.y = 1.8; pillar.castShadow = true;
    g.add(pillar);
    physics.addStaticCylinder(x + px, floorY + 1.6, z + pz, 1.8, 2.4);
  }
  // interior crystals + glow
  const nC = 4 + Math.floor(rand(x + z) * 3);
  for (let i = 0; i < nC; i++) {
    const a = rand(i * 7 + x) * Math.PI * 2, rr = rand(i * 13 + z) * (R - 3);
    const c = new THREE.Mesh(crystalGeo, accentMat);
    c.position.set(Math.cos(a) * rr, 0, Math.sin(a) * rr);
    c.rotation.y = rand(i + z) * Math.PI;
    c.scale.setScalar(randRange(0.8, 1.8, i));
    c.castShadow = true;
    g.add(c);
  }
  const glow = new THREE.PointLight(accentMat instanceof THREE.MeshStandardMaterial ? (accentMat.emissive.getHex() || 0x88ccff) : 0x88ccff, 14, 30, 1.6);
  glow.position.y = WALL_H - 1;
  g.add(glow);
  // a couple of shard pickups inside
  for (let i = 0; i < 3; i++) {
    const a = rand(i * 31 + x) * Math.PI * 2, rr = rand(i * 17 + z) * (R - 4);
    const s = new THREE.Mesh(shardGeo, shardMat);
    s.position.set(Math.cos(a) * rr, 1, Math.sin(a) * rr);
    g.add(s);
  }
  scene.add(g);
  return { x, z, name };
}

// ---------- shard pickups ----------

interface WildPickup { pos: THREE.Vector3; mesh: THREE.Mesh; taken: boolean }

function buildPickups(scene: THREE.Scene): WildPickup[] {
  const out: WildPickup[] = [];
  let seed = 1234;
  let placed = 0, attempts = 0;
  while (placed < 160 && attempts < 4000) {
    attempts++;
    const i = attempts;
    const a = rand(seed + i * 3) * Math.PI * 2;
    const r = Math.sqrt(rand(seed + i * 7)) * (WORLD_HALF - 60);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const h = heightAt(x, z);
    if (h < 2 || h > 200) continue;
    const m = new THREE.Mesh(shardGeo, shardMat);
    m.position.set(x, h + 1.2, z);
    scene.add(m);
    out.push({ pos: m.position, mesh: m, taken: false });
    placed++;
  }
  return out;
}

// ---------- landmarks of interest (map/minimap markers) ----------

export const LAKE = { x: -60, z: 180, rx: 300, rz: 210, r: 235 };
export const VOLCANO = { x: 560, z: 560 };

// ---------- public API ----------

export interface WildWorldRefs {
  scene: THREE.Scene;
  heightAt: (x: number, z: number) => number;
  slopeAt: (x: number, z: number) => number;
  spawn: THREE.Vector3;
  havenPos: THREE.Vector3;
  spires: {
    id: string; region: string; pos: THREE.Vector3; summit: THREE.Vector3;
    activated: boolean; mesh: THREE.Group;
  }[];
  rifts: {
    id: string; pos: THREE.Vector3; tier: number; type: string;
    mesh: THREE.Mesh; ring: THREE.Mesh; group: THREE.Group;
  }[];
  waystones: {
    id: string; name: string; region: string; pos: THREE.Vector3;
    mesh: THREE.Group; lit: boolean;
  }[];
  pickups: WildPickup[];
  /** MAG-SWING anchor points (world space) */
  anchors: THREE.Vector3[];
  /** anchor crystal meshes — pulsed by the session */
  anchorMeshes: THREE.Mesh[];
  landmarks: { id: string; x: number; z: number; name: string }[];
  caves: WildCave[];
  streamer: WildStreamer;
  creatureSpawns: { x: number; y: number; z: number; region: number }[];
  skiffs: { pos: THREE.Vector3; mesh: THREE.Group; region: string }[];
  bounds: number;
  dispose(): void;
}

export interface WildStreamer {
  /** call every frame — time-sliced chunk builds + unload */
  update(playerX: number, playerZ: number, detail: 'full' | 'near'): void;
  /** synchronously ensure the chunk containing (x,z) exists (for teleports) */
  ensure(x: number, z: number): void;
  dispose(): void;
  loadedCount(): number;
}

export function buildVaelora(scene: THREE.Scene, physics: PhysicsWorld, opts?: { detail?: 'full' | 'near' }): WildWorldRefs {
  const detail = opts?.detail ?? 'full';
  const anchors: THREE.Vector3[] = [];
  const anchorMeshes: THREE.Mesh[] = [];
  const skiffs: WildWorldRefs['skiffs'] = [];
  let seed = 9001;

  // --- water (Heartmere + ocean) ---
  const waterGeo = new THREE.PlaneGeometry(WORLD_HALF * 2.4, WORLD_HALF * 2.4, 1, 1);
  waterGeo.rotateX(-Math.PI / 2);
  const waterMat = new THREE.MeshStandardMaterial({
    color: 0x1a5f7a, transparent: true, opacity: 0.55, roughness: 0.15, metalness: 0.4,
  });
  const water = new THREE.Mesh(waterGeo, waterMat);
  water.position.y = 0;
  scene.add(water);

  // --- landmarks ---
  const haven = buildHaven(scene, physics);
  buildCrownroot(scene, physics);
  buildVolcano(scene, physics);
  buildGlacier(scene);
  buildCanyonRocks(scene, physics);

  const caves: WildCave[] = [
    buildCave(scene, physics, -560, -700, 'GLOAMFELL GROTTO', lam(0x7a8494), lam(0x4a5260), crystalMat, 0.6),
    buildCave(scene, physics, -760, 660, 'SCARLINE VAULT', lam(0x8a5a44), lam(0x54402f), new THREE.MeshStandardMaterial({ color: 0xffb066, emissive: 0xff8830, emissiveIntensity: 1.0, roughness: 0.4, flatShading: true }), 2.4),
    buildCave(scene, physics, 700, 480, 'EMBERVAULT', lam(0x5a3a34), lam(0x38231f), new THREE.MeshStandardMaterial({ color: 0xff8866, emissive: 0xff5522, emissiveIntensity: 1.3, roughness: 0.4, flatShading: true }), 4.0),
  ];

  // --- resonance spires (one per region) ---
  const spires: WildWorldRefs['spires'] = [];
  const spireGeo = new THREE.CylinderGeometry(0.5, 2.2, 18, 6);
  for (const s of WILD_SPIRES) {
    const h = heightAt(s.x, s.z);
    const g = new THREE.Group();
    g.position.set(s.x, h, s.z);
    const pillar = new THREE.Mesh(spireGeo, new THREE.MeshStandardMaterial({
      color: 0x9adcff, emissive: 0x2f9fff, emissiveIntensity: 0.7, roughness: 0.3, flatShading: true,
    }));
    pillar.position.y = 9; pillar.castShadow = true;
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 4.2, 2.4, 8), lam(0x77726c));
    foot.position.y = 1.2;
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x9adcff, transparent: true, opacity: 0.85 });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.16, 8, 24), ringMat);
    ring.position.y = 17; ring.rotation.x = Math.PI / 2;
    g.add(pillar, foot, ring);
    scene.add(g);
    physics.addStaticCylinder(s.x, h + 1.2, s.z, 1.2, 3.6);
    physics.addStaticCylinder(s.x, h + 9, s.z, 9, 0.8);
    spires.push({
      id: s.id, region: s.region,
      pos: new THREE.Vector3(s.x, h + 1, s.z),
      summit: new THREE.Vector3(s.x, h + 18, s.z),
      activated: false, mesh: g,
    });
  }

  // --- veil rifts ---
  const rifts: WildWorldRefs['rifts'] = [];
  const riftRingGeo = new THREE.TorusGeometry(4.2, 0.4, 10, 28);
  for (const r of WILD_RIFTS) {
    const h = heightAt(r.x, r.z);
    const g = new THREE.Group();
    g.position.set(r.x, h + 5.5, r.z);
    const ringMesh = new THREE.Mesh(riftRingGeo, new THREE.MeshBasicMaterial({
      color: 0xd98cff, transparent: true, opacity: 0.9,
    }));
    const disc = new THREE.Mesh(new THREE.CircleGeometry(3.9, 24), new THREE.MeshBasicMaterial({
      color: 0x30104a, transparent: true, opacity: 0.85, side: THREE.DoubleSide,
    }));
    const inner = new THREE.Mesh(new THREE.TorusGeometry(2.4, 0.14, 8, 24), new THREE.MeshBasicMaterial({
      color: 0xe8b8ff, transparent: true, opacity: 0.7,
    }));
    const glow = new THREE.PointLight(0xa040ff, 20, 40, 1.8);
    g.add(ringMesh, disc, inner, glow);
    scene.add(g);
    rifts.push({
      id: r.id, pos: new THREE.Vector3(r.x, h + 5.5, r.z),
      tier: r.tier, type: r.type, mesh: ringMesh, ring: inner, group: g,
    });
  }

  // --- waystones ---
  const waystones: WildWorldRefs['waystones'] = [];
  const wsGeo = new THREE.BoxGeometry(1.1, 3.4, 0.5);
  for (const w of WILD_WAYSTONES) {
    const h = heightAt(w.x, w.z);
    const g = new THREE.Group();
    g.position.set(w.x, h, w.z);
    const stone = new THREE.Mesh(wsGeo, lam(0x8f8b85));
    stone.position.y = 1.7; stone.castShadow = true;
    const rune = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.7), new THREE.MeshBasicMaterial({
      color: 0x66e0ff, transparent: true, opacity: 0.9,
    }));
    rune.position.set(0, 2.2, 0.28);
    g.add(stone, rune);
    scene.add(g);
    physics.addStaticCylinder(w.x, h + 1.7, w.z, 1.7, 0.7);
    waystones.push({ id: w.id, name: w.name, region: w.region, pos: new THREE.Vector3(w.x, h + 1.7, w.z), mesh: g, lit: false });
  }

  // --- shard pickups ---
  const pickups = buildPickups(scene);

  // --- MAG-SKIFFS: magnetic hover-skiffs parked at shorelines ---
  {
    const hullMat = lam(0x3a4a5a, { metalness: 0.5, roughness: 0.4 });
    const glowMat = new THREE.MeshBasicMaterial({ color: 0x54e0ff, transparent: true, opacity: 0.9 });
    const skiffSpots: [number, number, string][] = [
      [-30, 30, 'haven dock'],           // Heartmere shore by the haven
      [660, 620, 'ember shore'],          // Embercoast
      [-700, -640, 'whitewind pass'],     // Frostveil
      [700, -660, 'rootgate'],            // Verdant
      [-680, 660, 'salt gate'],           // Sunscar
    ];
    for (const [x, z, label] of skiffSpots) {
      const h = Math.max(heightAt(x, z), 0.4);
      const g = new THREE.Group();
      g.position.set(x, Math.max(h, 0.2) + 0.9, z);
      const hull = new THREE.Mesh(new THREE.CapsuleGeometry(0.9, 3.2, 4, 8), hullMat);
      hull.rotation.z = Math.PI / 2; hull.castShadow = true;
      const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.75, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x9adcff, transparent: true, opacity: 0.55, roughness: 0.2 }));
      canopy.position.set(-0.3, 0.55, 0); canopy.scale.y = 0.8;
      const skidL = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.18, 0.3), hullMat); skidL.position.set(0, -0.75, 0.8);
      const skidR = skidL.clone(); skidR.position.z = -0.8;
      const glow = new THREE.Mesh(new THREE.TorusGeometry(1.5, 0.07, 6, 20), glowMat);
      glow.rotation.x = Math.PI / 2; glow.position.y = -0.55;
      const lamp = new THREE.PointLight(0x54e0ff, 8, 18, 1.8); lamp.position.y = 1.2;
      g.add(hull, canopy, skidL, skidR, glow, lamp);
      g.rotation.y = rand(x + z) * Math.PI * 2;
      scene.add(g);
      skiffs.push({ pos: g.position, mesh: g, region: label });
    }
  }

  // --- swing anchors: crystal clusters + rift/spire/hub anchor points ---
  {
    const anchorGeo = new THREE.OctahedronGeometry(0.9, 0);
    anchorGeo.scale(0.7, 1.9, 0.7);
    const anchorMat = new THREE.MeshBasicMaterial({ color: 0x8fd0ff, transparent: true, opacity: 0.85 });
    const addAnchor = (x: number, z: number, lift: number): void => {
      const h = heightAt(x, z);
      if (h < 2) return;
      const m = new THREE.Mesh(anchorGeo, anchorMat);
      m.position.set(x, h + lift, z);
      scene.add(m);
      anchors.push(m.position.clone());
      anchorMeshes.push(m);
    };
    let si = 0;
    for (const r of WILD_REGIONS) {
      const count = 14;
      for (let i = 0; i < count; i++) {
        const a = rand(seed + si * 11) * Math.PI * 2;
        const rr = Math.sqrt(rand(seed + si * 13)) * (r.radius * 0.9);
        addAnchor(r.cx + Math.cos(a) * rr, r.cz + Math.sin(a) * rr, 3.4 + (si % 3));
        si++;
      }
    }
    // guaranteed anchor chains: haven → heartmere shore, and per-rift approach anchors
    const chain: [number, number][] = [[-160, -40], [-200, 40], [-240, 120], [-260, 200], [-180, 260]];
    for (const [x, z] of chain) addAnchor(x, z, 4.5);
    for (const r of WILD_RIFTS) {
      for (let k = 0; k < 3; k++) {
        const a = rand(seed + r.tier * 31 + k) * Math.PI * 2;
        addAnchor(r.x + Math.cos(a) * (18 + k * 14), r.z + Math.sin(a) * (18 + k * 14), 5 + k * 3);
      }
    }
  }

  // --- creature spawn points ---
  const creatureSpawns: WildWorldRefs['creatureSpawns'] = [];
  {
    let i = 0;
    for (const r of WILD_REGIONS) {
      for (const c of WILD_CREATURES) {
        if (c.region !== r.id) continue;
        for (let k = 0; k < 3; k++) {
          const a = rand(seed + i * 7 + k) * Math.PI * 2;
          const rr = Math.sqrt(rand(seed + i * 11 + k)) * r.radius * 0.75;
          const x = r.cx + Math.cos(a) * rr;
          const z = r.cz + Math.sin(a) * rr;
          creatureSpawns.push({ x, z, y: heightAt(x, z), region: WILD_REGIONS.indexOf(r) });
        }
        i++;
      }
    }
  }

  const havenPos = haven.clone();
  const landmarks = [
    { id: 'haven', x: havenPos.x, z: havenPos.z, name: 'Hearthroot Haven' },
    { id: 'crownroot', x: 880, z: -880, name: 'Crownroot' },
    { id: 'volcano', x: 560, z: 560, name: 'Emberheart' },
    { id: 'glacier', x: -620, z: -820, name: 'Mirrorglacier' },
    { id: 'saltsea', x: -80, z: 780, name: 'Saltsea' },
    ...caves.map(c => ({ id: 'cave-' + c.name, x: c.x, z: c.z, name: c.name })),
  ];

  // --- streamer ---
  const chunks = new Map<string, { job: ChunkJob | null; group?: THREE.Group; colliders: unknown[] }>();
  const key = (ci: number, cj: number) => ci + ',' + cj;
  const chunkOf = (x: number, z: number) => ({
    ci: clamp(Math.floor((x + WORLD_HALF) / CHUNK), 0, NCHUNK - 1),
    cj: clamp(Math.floor((z + WORLD_HALF) / CHUNK), 0, NCHUNK - 1),
  });

  const disposeChunk = (k: string) => {
    const c = chunks.get(k);
    if (!c) return;
    if (c.group) {
      c.group.traverse(o => { if ((o as THREE.Mesh).geometry && !(o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.Mesh).geometry.dispose(); });
      scene.remove(c.group);
    }
    for (const col of c.colliders) physics.removeCollider(col as never);
    chunks.delete(k);
  };

  const streamer: WildStreamer = {
    update(playerX: number, playerZ: number, det: 'full' | 'near') {
      const radius = det === 'near' ? 1 : 2;
      const pc = chunkOf(playerX, playerZ);
      // unload out-of-range
      for (const k of [...chunks.keys()]) {
        const [ci, cj] = k.split(',').map(Number);
        if (Math.max(Math.abs(ci - pc.ci), Math.abs(cj - pc.cj)) > radius) disposeChunk(k);
      }
      // queue wanted chunks sorted by distance
      const wanted: { ci: number; cj: number; d: number }[] = [];
      for (let ci = Math.max(0, pc.ci - radius); ci <= Math.min(NCHUNK - 1, pc.ci + radius); ci++) {
        for (let cj = Math.max(0, pc.cj - radius); cj <= Math.min(NCHUNK - 1, pc.cj + radius); cj++) {
          if (Math.max(Math.abs(ci - pc.ci), Math.abs(cj - pc.cj)) > radius) continue;
          const ex = chunks.get(key(ci, cj));
          if (!ex || !ex.group) wanted.push({ ci, cj, d: (ci - pc.ci) ** 2 + (cj - pc.cj) ** 2 });
        }
      }
      wanted.sort((a, b) => a.d - b.d);
      // advance current job + start new ones within ~5.5ms budget
      const t0 = performance.now();
      let active = [...chunks.values()].find(c => c.job && c.job.state !== 'done');
      if (!active && wanted.length) {
        const w = wanted[0];
        const k = key(w.ci, w.cj);
        const job = newJob(w.ci, w.cj);
        chunks.set(k, { job, colliders: [] });
        active = chunks.get(k)!;
      }
      while (active && active.job && performance.now() - t0 < 5.5) {
        if (stepJob(active.job, 5.5 - (performance.now() - t0), detail === 'near', seed)) {
          finalizeChunk(scene, physics, active.job);
          active.group = active.job.group;
          active.colliders = active.job.colliders as unknown[];
          active.job = null;
          active = [...chunks.values()].find(c => c.job && c.job.state !== 'done');
          if (!active && wanted.length) {
            // find next wanted not yet present
            const next = wanted.find(w => { const c = chunks.get(key(w.ci, w.cj)); return !c || !c.group; });
            if (next) {
              const k = key(next.ci, next.cj);
              if (!chunks.has(k)) {
                const job = newJob(next.ci, next.cj);
                chunks.set(k, { job, colliders: [] });
                active = chunks.get(k)!;
              }
            }
          }
        } else break;
      }
    },
    ensure(x: number, z: number) {
      const { ci, cj } = chunkOf(x, z);
      const k = key(ci, cj);
      const ex = chunks.get(k);
      if (ex && ex.group) return;
      // synchronous build — used on spawn / fast travel
      const job = newJob(ci, cj);
      while (job.state !== 'done') stepJob(job, 1e9, detail === 'near', seed);
      finalizeChunk(scene, physics, job);
      chunks.set(k, { job: null, group: job.group, colliders: job.colliders as unknown[] });
    },
    dispose() {
      for (const k of [...chunks.keys()]) disposeChunk(k);
    },
    loadedCount() { return [...chunks.values()].filter(c => c.group).length; },
  };

  return {
    scene, heightAt, slopeAt,
    spawn: new THREE.Vector3(havenPos.x + 8, heightAt(havenPos.x + 8, havenPos.z + 8) + 1.2, havenPos.z + 8),
    havenPos,
    spires, rifts, waystones, pickups,
    anchors, anchorMeshes,
    landmarks, caves,
    streamer,
    creatureSpawns,
    skiffs,
    bounds: WORLD_HALF,
    dispose() {
      streamer.dispose();
    },
  };
}

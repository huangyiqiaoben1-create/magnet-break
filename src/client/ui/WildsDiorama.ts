// WILDSHIFT hub — lightweight 3D diorama of VAELORA's Greenheart Basin.
// Reuses the real heightAt() field so the menu backdrop is the actual
// continent, not a painted approximation. One static terrain mesh + a few
// instanced props; a single rAF orbit loop. Falls back gracefully when
// WebGL is unavailable (caller keeps the 2D WildsHero painter).
import * as THREE from 'three';
import { heightAt, WORLD_HALF } from '../wildshift/VaeloraWorld';
import { WILD_SPIRES, WILD_REGIONS } from '../../shared/wildshift';

const TAU = Math.PI * 2;

// deterministic pseudo-random (same hash style as VaeloraWorld)
function rand(seed: number): number {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

// diorama window: centred on the Greenheart Basin (spawn continent heart)
const CX = 0;
const CZ = 0;
const SIZE = 1150; // world metres covered
const SEG = 170; // grid segments (~29k verts, one-time build)

const COL = {
  deepWater: new THREE.Color(0x1f4a5e),
  water: new THREE.Color(0x3a7d96),
  shore: new THREE.Color(0x8aa06a),
  grassA: new THREE.Color(0x4a7a3a),
  grassB: new THREE.Color(0x6a9a4a),
  meadow: new THREE.Color(0x7aa04e),
  rock: new THREE.Color(0x6a6a62),
  rockHi: new THREE.Color(0x8a8578),
  snow: new THREE.Color(0xe8f0f8),
};

export class WildsDiorama {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private canvas: HTMLCanvasElement;
  private raf = 0;
  private running = false;
  private animated: boolean;
  private t0 = performance.now();
  private disposables: { dispose(): void }[] = [];
  private fit: () => void;
  private angle = 0.6;

  constructor(canvas: HTMLCanvasElement, animated = true) {
    this.canvas = canvas;
    this.animated = animated;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));

    const region = WILD_REGIONS[0]; // greenheart — the basin the diorama frames
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(region.skyBottom);
    this.scene.fog = new THREE.FogExp2(region.fogColor, 0.0011);

    this.camera = new THREE.PerspectiveCamera(42, 1, 1, 4000);

    // lighting: warm key + cool fill, matching the region's ambient palette
    const hemi = new THREE.HemisphereLight(0xbfe3d0, 0x3a5a34, 0.9);
    const sun = new THREE.DirectionalLight(0xfff2d8, 1.6);
    sun.position.set(-320, 480, 180);
    this.scene.add(hemi, sun);

    this.buildTerrain();
    this.buildWater();
    this.buildProps();
    this.buildLandmarks();

    this.fit = (): void => this.resize();
    window.addEventListener('resize', this.fit);
    this.resize();
    if (!animated) {
      this.renderOnce(6);
      // the hub mounts inside a screen transition — layout may still be
      // settling, so repaint the still frame once the canvas has real size
      let tries = 0;
      const retry = (): void => {
        if (++tries > 40 || !this.canvas.isConnected) return;
        const r = this.canvas.getBoundingClientRect();
        if (r.width >= 2 && r.height >= 2) {
          this.resize();
          this.renderOnce(6);
          return;
        }
        window.setTimeout(retry, 120);
      };
      window.setTimeout(retry, 120);
    }
  }

  private track<T extends { dispose(): void }>(d: T): T {
    this.disposables.push(d);
    return d;
  }

  private lastW = 0;
  private lastH = 0;

  private resize(): void {
    const r = this.canvas.getBoundingClientRect();
    const w = Math.max(2, Math.round(r.width));
    const h = Math.max(2, Math.round(r.height));
    if (w === this.lastW && h === this.lastH) return;
    this.lastW = w;
    this.lastH = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private renderOnce(t: number): void {
    this.placeCamera(t);
    this.renderer.render(this.scene, this.camera);
  }

  private buildTerrain(): void {
    const geo = this.track(new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG));
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    const n = SEG + 1;
    const heights = new Float32Array(pos.count);

    // displace + record heights (world x,z -> grid)
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i); // plane local x ∈ [-SIZE/2, SIZE/2]
      const lz = pos.getZ(i);
      const wx = CX + lx;
      const wz = CZ + lz;
      const h = heightAt(wx, wz);
      heights[i] = h;
      pos.setY(i, h);
      pos.setX(i, wx);
      pos.setZ(i, wz);
    }

    // slope from neighbouring grid heights (central difference)
    const at = (ix: number, iz: number): number => heights[clamp(iz, 0, n - 1) * n + clamp(ix, 0, n - 1)];
    const cell = SIZE / SEG;
    for (let iz = 0; iz < n; iz++) {
      for (let ix = 0; ix < n; ix++) {
        const i = iz * n + ix;
        const dx = (at(ix + 1, iz) - at(ix - 1, iz)) / (2 * cell);
        const dz = (at(ix, iz + 1) - at(ix, iz - 1)) / (2 * cell);
        const slope = Math.sqrt(dx * dx + dz * dz);
        const h = heights[i];

        if (h < -1.5) c.copy(COL.deepWater);
        else if (h < 1.2) c.copy(COL.water).lerp(COL.shore, clamp((h + 1.5) / 2.7, 0, 1));
        else {
          const t = clamp((h - 1.2) / 60, 0, 1);
          c.copy(COL.grassA).lerp(COL.grassB, t * 0.8).lerp(COL.meadow, Math.max(0, t - 0.55) * 1.4);
          const rockT = clamp((slope - 0.55) * 1.6, 0, 1);
          c.lerp(COL.rock, rockT * 0.85);
          if (slope > 0.9) c.lerp(COL.rockHi, clamp((slope - 0.9) * 1.2, 0, 1));
          const snowT = clamp((h - 130) / 40, 0, 1);
          c.lerp(COL.snow, snowT);
        }
        // subtle noise mottling so large flats don't look flat-shaded
        const m = 0.92 + rand(i * 3.7) * 0.16;
        colors[i * 3] = c.r * m;
        colors[i * 3 + 1] = c.g * m;
        colors[i * 3 + 2] = c.b * m;
      }
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const mat = this.track(new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.95,
      metalness: 0.02,
    }));
    const mesh = new THREE.Mesh(geo, mat);
    this.scene.add(mesh);
  }

  private buildWater(): void {
    // Heartmere + ocean skirt: one translucent sheet just above the lowlands
    const geo = this.track(new THREE.PlaneGeometry(SIZE * 1.6, SIZE * 1.6));
    geo.rotateX(-Math.PI / 2);
    const mat = this.track(new THREE.MeshStandardMaterial({
      color: 0x4a93ad,
      transparent: true,
      opacity: 0.55,
      roughness: 0.25,
      metalness: 0.35,
    }));
    const water = new THREE.Mesh(geo, mat);
    water.position.y = 0.9;
    this.scene.add(water);
  }

  private buildProps(): void {
    // instanced conifers scattered over walkable low-slope greenheart terrain
    const COUNT = 520;
    const geo = this.track(new THREE.ConeGeometry(3.2, 11, 6));
    geo.translate(0, 5.5, 0);
    const trunkGeo = this.track(new THREE.CylinderGeometry(0.7, 1.0, 4, 5));
    trunkGeo.translate(0, 2, 0);
    const merged = this.track(mergeSimple(geo, trunkGeo));

    const mat = this.track(new THREE.MeshStandardMaterial({
      color: 0x2e5a34,
      roughness: 0.9,
      flatShading: true,
    }));
    const inst = new THREE.InstancedMesh(merged, mat, COUNT);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    const e = new THREE.Euler();
    let placed = 0;
    let seed = 7;
    let guard = 0;
    while (placed < COUNT && guard++ < COUNT * 30) {
      seed += 1;
      const x = CX + (rand(seed * 1.3) - 0.5) * SIZE * 0.92;
      const z = CZ + (rand(seed * 2.1) - 0.5) * SIZE * 0.92;
      const h = heightAt(x, z);
      if (h < 2.5 || h > 90) continue;
      const e2 = 8;
      const sl = Math.abs(heightAt(x + e2, z) - heightAt(x - e2, z)) + Math.abs(heightAt(x, z + e2) - heightAt(x, z - e2));
      if (sl > 9) continue; // too steep
      const sc = 0.7 + rand(seed * 3.3) * 0.9;
      p.set(x, h - 0.4, z);
      e.set(0, rand(seed * 5.1) * TAU, 0);
      q.setFromEuler(e);
      s.set(sc, sc * (0.85 + rand(seed * 7.7) * 0.4), sc);
      m.compose(p, q, s);
      inst.setMatrixAt(placed, m);
      placed++;
    }
    inst.count = placed;
    inst.instanceMatrix.needsUpdate = true;
    this.scene.add(inst);
  }

  private buildLandmarks(): void {
    // GREENHEART SPIRE — glowing resonance obelisk at its real position
    const spire = WILD_SPIRES.find((s) => s.region === 'greenheart');
    if (spire) {
      const h = heightAt(spire.x, spire.z);
      const geo = this.track(new THREE.OctahedronGeometry(9, 0));
      geo.scale(1, 3.4, 1);
      const mat = this.track(new THREE.MeshStandardMaterial({
        color: 0x7dffb0,
        emissive: 0x2ea86a,
        emissiveIntensity: 0.9,
        roughness: 0.3,
      }));
      const m = new THREE.Mesh(geo, mat);
      m.position.set(spire.x, h + 26, spire.z);
      this.scene.add(m);
      const halo = new THREE.Mesh(
        this.track(new THREE.OctahedronGeometry(13, 0)).scale(1, 3.0, 1),
        this.track(new THREE.MeshBasicMaterial({ color: 0x7dffb0, transparent: true, opacity: 0.14, depthWrite: false })),
      );
      halo.position.copy(m.position);
      this.scene.add(halo);
    }
    // HEARTMERE waystone marker — small standing stone on the shore
    const stone = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(2.2, 7, 1.2)),
      this.track(new THREE.MeshStandardMaterial({ color: 0x9a9284, roughness: 0.9, flatShading: true })),
    );
    stone.position.set(60, heightAt(60, 40) + 3, 40);
    stone.rotation.y = 0.6;
    this.scene.add(stone);
  }

  private placeCamera(t: number): void {
    // slow cinematic orbit around the basin heart, gentle vertical drift
    const a = this.angle + t * 0.045;
    const r = 640;
    const h = 300 + Math.sin(t * 0.11) * 26;
    this.camera.position.set(CX + Math.cos(a) * r, h, CZ + Math.sin(a) * r);
    this.camera.lookAt(CX, 30, CZ);
  }

  start(): void {
    if (this.running || !this.animated) return;
    this.running = true;
    const loop = (): void => {
      if (!this.running) return;
      if (!this.canvas.isConnected) {
        this.running = false;
        return;
      }
      const r = this.canvas.getBoundingClientRect();
      if (r.width >= 2 && r.height >= 2) this.resize();
      this.placeCamera((performance.now() - this.t0) / 1000);
      this.renderer.render(this.scene, this.camera);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.fit);
    for (const d of this.disposables) d.dispose();
    this.renderer.dispose();
  }
}

/** Merge two simple geometries (positions/normals/uv) without importing utils. */
function mergeSimple(a: THREE.BufferGeometry, b: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const pa = a.attributes.position, pb = b.attributes.position;
  const na = a.attributes.normal, nb = b.attributes.normal;
  const ua = a.attributes.uv, ub = b.attributes.uv;
  const pos = new Float32Array((pa.count + pb.count) * 3);
  const nor = new Float32Array((pa.count + pb.count) * 3);
  const uv = new Float32Array((pa.count + pb.count) * 2);
  pos.set(pa.array as Float32Array, 0);
  pos.set(pb.array as Float32Array, pa.count * 3);
  nor.set(na.array as Float32Array, 0);
  nor.set(nb.array as Float32Array, pa.count * 3);
  if (ua && ub) {
    uv.set(ua.array as Float32Array, 0);
    uv.set(ub.array as Float32Array, pa.count * 2);
  }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

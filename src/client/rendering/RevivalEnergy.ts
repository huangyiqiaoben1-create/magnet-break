// ---------------------------------------------------------------------------
// MAGNET BREAK — REVIVAL RAIL SYSTEM: energy-body renderer
//
// Renders players in the revival pipeline as a pure energy entity: a hot core,
// an additive glow sprite, a velocity-stretched streak and a pooled spark
// trail. NO humanoid silhouette is ever produced here — the character model
// stays hidden until the MATERIALIZE phase on every client.
// ---------------------------------------------------------------------------

import * as THREE from 'three';

export interface EnergyEntry {
  /** stable key (player id) */
  key: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** 0..1 energy intensity (drives core size / glow / trail rate) */
  intensity: number;
  /** team/accent colour for the glow */
  color: number;
  /** 0 = forming, 1 = full travel, 2 = imploding into materialize */
  mode: 0 | 1 | 2;
}

interface EnergyEntity {
  key: number;
  group: THREE.Group;
  core: THREE.Mesh;
  coreMat: THREE.MeshBasicMaterial;
  glow: THREE.Sprite;
  glowMat: THREE.SpriteMaterial;
  streak: THREE.Mesh;
  streakMat: THREE.MeshBasicMaterial;
  light: THREE.PointLight | null;
  prev: THREE.Vector3;
  vel: THREE.Vector3;
  intensity: number;
  mode: 0 | 1 | 2;
  color: number;
  flicker: number;
  trailAcc: number;
}

const MAX_ENTITIES = 16;
const TRAIL_PARTICLES = 900;

// shared radial glow texture (generated once)
let glowTexture: THREE.Texture | null = null;
function getGlowTexture(): THREE.Texture {
  if (glowTexture) return glowTexture;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,255,255,0.55)');
    g.addColorStop(0.6, 'rgba(160,230,255,0.16)');
    g.addColorStop(1, 'rgba(120,200,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  glowTexture = new THREE.CanvasTexture(c);
  glowTexture.colorSpace = THREE.SRGBColorSpace;
  return glowTexture;
}

export class RevivalEnergy {
  readonly group = new THREE.Group();
  private entities = new Map<number, EnergyEntity>();
  private quality: string;

  // ---- spark trail pool (single draw call) ----
  private trailGeo: THREE.BufferGeometry;
  private trailPos: Float32Array;
  private trailCol: Float32Array;
  private trailSize: Float32Array;
  private trailAlpha: Float32Array;
  private trailCursor = 0;
  private trailMat: THREE.ShaderMaterial;
  private trailPoints: THREE.Points;
  private readonly tmpC = new THREE.Color();
  private readonly tmpV = new THREE.Vector3();
  private lights: THREE.PointLight[] = [];
  private readonly UP = new THREE.Vector3(0, 1, 0);

  constructor(scene: THREE.Scene, quality: string) {
    this.quality = quality;
    this.group.name = 'revival-energy';
    scene.add(this.group);

    // lights pool — only the nearest few entities get a real light
    for (let i = 0; i < 3; i++) {
      const l = new THREE.PointLight(0x9fe8ff, 0, 16, 2);
      // Always visible — toggling visible changes numPointLights and forces
      // a full shader recompile (mid-fight freeze). Intensity 0 = free.
      l.visible = true;
      scene.add(l);
      this.lights.push(l);
    }

    const n = TRAIL_PARTICLES;
    this.trailPos = new Float32Array(n * 3);
    this.trailCol = new Float32Array(n * 3);
    this.trailSize = new Float32Array(n);
    this.trailAlpha = new Float32Array(n);
    this.trailGeo = new THREE.BufferGeometry();
    this.trailGeo.setAttribute('position', new THREE.BufferAttribute(this.trailPos, 3));
    this.trailGeo.setAttribute('aColor', new THREE.BufferAttribute(this.trailCol, 3));
    this.trailGeo.setAttribute('aSize', new THREE.BufferAttribute(this.trailSize, 1));
    this.trailGeo.setAttribute('aAlpha', new THREE.BufferAttribute(this.trailAlpha, 1));
    this.trailMat = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 800 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        uniform float uScale;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize * uScale / max(0.5, -mv.z);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec2 c = gl_PointCoord - vec2(0.5);
          float d = length(c);
          if (d > 0.5) discard;
          float a = smoothstep(0.5, 0.03, d) * vAlpha;
          gl_FragColor = vec4(vColor * (1.2 + (1.0 - d)), a);
        }
      `,
    });
    this.trailPoints = new THREE.Points(this.trailGeo, this.trailMat);
    this.trailPoints.frustumCulled = false;
    this.trailPoints.renderOrder = 6;
    this.group.add(this.trailPoints);
    // park all trail particles far below the map
    for (let i = 0; i < n; i++) {
      this.trailPos[i * 3 + 1] = -999;
      this.trailAlpha[i] = 0;
    }
  }

  setViewport(heightPx: number, fovDeg: number): void {
    this.trailMat.uniforms.uScale.value = (heightPx * 0.5) / Math.tan((fovDeg * Math.PI) / 360);
  }

  private spawnTrail(x: number, y: number, z: number, vx: number, vy: number, vz: number, color: number, size: number, life: number): void {
    const i = this.trailCursor;
    this.trailCursor = (this.trailCursor + 1) % TRAIL_PARTICLES;
    this.trailPos[i * 3] = x;
    this.trailPos[i * 3 + 1] = y;
    this.trailPos[i * 3 + 2] = z;
    this.tmpC.setHex(color);
    this.trailCol[i * 3] = this.tmpC.r;
    this.trailCol[i * 3 + 1] = this.tmpC.g;
    this.trailCol[i * 3 + 2] = this.tmpC.b;
    this.trailSize[i] = size;
    this.trailAlpha[i] = 1;
    // store per-particle velocity in a parallel array via size slot trick — use separate arrays
    this.trailVel[i * 3] = vx;
    this.trailVel[i * 3 + 1] = vy;
    this.trailVel[i * 3 + 2] = vz;
    this.trailLife[i] = life;
    this.trailMaxLife[i] = life;
  }

  // per-particle sim arrays (velocity + lifetime) — parallel to the render buffers
  private trailVel = new Float32Array(TRAIL_PARTICLES * 3);
  private trailLife = new Float32Array(TRAIL_PARTICLES);
  private trailMaxLife = new Float32Array(TRAIL_PARTICLES);

  private getEntity(key: number): EnergyEntity {
    let e = this.entities.get(key);
    if (e) return e;
    if (this.entities.size >= MAX_ENTITIES) {
      // recycle the oldest entity
      let oldest: EnergyEntity | null = null;
      for (const en of this.entities.values()) if (!oldest || en.flicker < oldest.flicker) oldest = en;
      if (oldest) {
        this.entities.delete(oldest.key);
        oldest.group.removeFromParent();
      }
    }
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xeafcff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.3, 1), coreMat);
    const glowMat = new THREE.SpriteMaterial({
      map: getGlowTexture(),
      color: 0x9fe8ff,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const glow = new THREE.Sprite(glowMat);
    glow.scale.setScalar(2.4);
    const streakMat = new THREE.MeshBasicMaterial({
      color: 0xbdf0ff,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const streak = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.16, 1, 6, 1, true), streakMat);
    streak.visible = false;
    const group = new THREE.Group();
    group.add(core, glow, streak);
    this.group.add(group);
    e = {
      key,
      group,
      core,
      coreMat,
      glow,
      glowMat,
      streak,
      streakMat,
      light: null,
      prev: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      intensity: 0,
      mode: 0,
      color: 0x9fe8ff,
      flicker: Math.random(),
      trailAcc: 0,
    };
    this.entities.set(key, e);
    return e;
  }

  /**
   * Sync the visible energy bodies. `entries` describes every player currently
   * in the revival pipeline; entities not listed are hidden.
   */
  sync(entries: EnergyEntry[], dt: number, time: number, camPos: THREE.Vector3): void {
    const seen = new Set<number>();
    const scaleMul = this.quality === 'low' ? 0.6 : this.quality === 'medium' ? 0.8 : 1;

    for (const ent of entries) {
      seen.add(ent.key);
      const e = this.getEntity(ent.key);
      e.intensity = ent.intensity;
      e.mode = ent.mode;
      e.color = ent.color;
      e.vel.set(ent.vx, ent.vy, ent.vz);
      e.flicker += dt * 9;
      const speed = e.vel.length();
      const flick = 0.85 + Math.sin(e.flicker * 2.7) * 0.1 + Math.sin(e.flicker * 6.1) * 0.05;

      // core: imploding in materialize, stretched while travelling fast
      const coreScale = (0.55 + ent.intensity * 0.75) * flick * (e.mode === 2 ? 0.8 : 1);
      e.core.scale.setScalar(coreScale);
      e.coreMat.color.setHex(e.mode === 2 ? 0xffffff : 0xeafcff);
      e.coreMat.opacity = e.mode === 2 ? 0.6 + ent.intensity * 0.4 : 0.95;

      // glow sprite
      const glowScale = (1.7 + ent.intensity * 1.9) * (e.mode === 2 ? 0.7 : 1) * flick;
      e.glow.scale.setScalar(glowScale);
      e.glowMat.color.setHex(e.color);
      e.glowMat.opacity = (0.5 + ent.intensity * 0.4) * (e.mode === 2 ? ent.intensity : 1);

      // streak: elongates with speed, hides when slow / imploding
      const stretch = THREE.MathUtils.clamp(speed * 0.16, 0, 3.2);
      if (speed > 2.5 && e.mode !== 2) {
        e.streak.visible = true;
        const len = 0.8 + stretch;
        e.streak.scale.set(1, len, 1);
        e.streakMat.opacity = Math.min(0.55, 0.1 + speed * 0.02);
        this.tmpV.set(ent.vx, ent.vy, ent.vz);
        if (this.tmpV.lengthSq() > 0.01) {
          this.tmpV.normalize();
          e.streak.quaternion.setFromUnitVectors(this.UP, this.tmpV);
          // trail behind the direction of travel
          e.streak.position.set(
            ent.x - this.tmpV.x * len * 0.45,
            ent.y - this.tmpV.y * len * 0.45,
            ent.z - this.tmpV.z * len * 0.45,
          );
        }
      } else {
        e.streak.visible = false;
      }
      e.group.position.set(ent.x, ent.y, ent.z);
      e.group.visible = true;

      // spark trail emission (rate scales with intensity & speed)
      e.trailAcc += dt * (2 + ent.intensity * 26) * scaleMul;
      while (e.trailAcc >= 1) {
        e.trailAcc -= 1;
        const jx = (Math.random() - 0.5) * 0.5;
        const jy = (Math.random() - 0.5) * 0.5;
        const jz = (Math.random() - 0.5) * 0.5;
        const tvx = -ent.vx * 0.22 + jx * 2.4;
        const tvy = -ent.vy * 0.22 + jy * 2.4 + 0.8;
        const tvz = -ent.vz * 0.22 + jz * 2.4;
        this.spawnTrail(
          ent.x + jx * 0.3,
          ent.y + jy * 0.3,
          ent.z + jz * 0.3,
          tvx,
          tvy,
          tvz,
          e.mode === 2 ? 0xffffff : e.color,
          (0.1 + Math.random() * 0.14) * (0.6 + ent.intensity * 0.6),
          0.35 + Math.random() * 0.35,
        );
      }
    }

    // hide entities that left the pipeline
    for (const [key, e] of this.entities) {
      if (!seen.has(key)) {
        e.group.visible = false;
        // keep entity for reuse but release its light slot below
      }
    }

    // ---- assign the 3 pooled point lights to the nearest visible entities
    const lit: { e: EnergyEntity; d: number }[] = [];
    for (const e of this.entities.values()) {
      if (!e.group.visible) continue;
      const d = e.group.position.distanceToSquared(camPos);
      lit.push({ e, d });
    }
    lit.sort((a, b) => a.d - b.d);
    for (let i = 0; i < this.lights.length; i++) {
      const l = this.lights[i];
      const item = lit[i];
      if (item && item.d < 90 * 90) {
        l.position.copy(item.e.group.position);
        l.color.setHex(item.e.color);
        l.intensity = 14 + item.e.intensity * 22;
      } else {
        l.intensity = 0;
      }
    }
    void scaleMul;
  }

  /** Advance the spark-trail pool (call once per frame). */
  update(dt: number): void {
    const n = TRAIL_PARTICLES;
    let any = false;
    for (let i = 0; i < n; i++) {
      if (this.trailLife[i] <= 0) {
        if (this.trailAlpha[i] !== 0) this.trailAlpha[i] = 0;
        continue;
      }
      any = true;
      this.trailLife[i] -= dt;
      const i3 = i * 3;
      this.trailPos[i3] += this.trailVel[i3] * dt;
      this.trailPos[i3 + 1] += this.trailVel[i3 + 1] * dt;
      this.trailPos[i3 + 2] += this.trailVel[i3 + 2] * dt;
      this.trailVel[i3 + 1] -= 3.5 * dt; // faint buoyancy
      const t = Math.max(0, this.trailLife[i] / this.trailMaxLife[i]);
      this.trailAlpha[i] = t * 0.9;
      this.trailSize[i] *= 1 - dt * 0.4;
    }
    if (any) {
      (this.trailGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (this.trailGeo.getAttribute('aColor') as THREE.BufferAttribute).needsUpdate = true;
      (this.trailGeo.getAttribute('aSize') as THREE.BufferAttribute).needsUpdate = true;
      (this.trailGeo.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Points) {
        o.geometry.dispose();
        const m = o.material as THREE.Material | THREE.Material[];
        if (Array.isArray(m)) m.forEach((x) => x.dispose());
        else m.dispose();
      } else if (o instanceof THREE.Sprite) {
        o.material.dispose();
      }
    });
    for (const l of this.lights) l.dispose();
    this.group.removeFromParent();
  }
}

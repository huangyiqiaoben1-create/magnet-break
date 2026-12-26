// ---------------------------------------------------------------------------
// MAGNET BREAK — REVIVAL RAIL SYSTEM: rail rendering
//
// Draws the six straight revival rails (3 per side) plus revival-point and
// stage-end emitters. The geometry is shared world data; per-client selection
// highlights are applied through setLocalHighlight() and NEVER leak into the
// shared state — each client decides which rail (if any) glows for itself.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import type { RevivalLayout, RevivalRailDef } from '../../shared/revival';
import type { RailPathRuntime } from '../../shared/types';
import { railPathPointAt } from '../../shared/railPath';

const UP = new THREE.Vector3(0, 1, 0);

interface RailVisual {
  def: RevivalRailDef;
  group: THREE.Group;
  /** additive energy shell — brightness follows highlight state */
  glowMat: THREE.MeshBasicMaterial;
  /** hot inner core line */
  coreMat: THREE.MeshBasicMaterial;
  /** selection overlay beam (only visible while locally highlighted) */
  selMat: THREE.MeshBasicMaterial;
  /** endpoint rings */
  ringAMat: THREE.MeshBasicMaterial;
  ringBMat: THREE.MeshBasicMaterial;
  /** travelling pulse sprite state */
  pulseT: number; // <0 idle, else 0..1 progress
  pulse: THREE.Mesh;
  pulseMat: THREE.MeshBasicMaterial;
  /** flow particle params */
  particleOffset: number;
  particleSpeed: number;
  length: number;
  dir: THREE.Vector3;
  /** spline backing (custom stages) — particles/pulse follow the curve */
  spline: RailPathRuntime | null;
}

interface SideEmitter {
  group: THREE.Group;
  beamMat: THREE.MeshBasicMaterial;
  ringMat: THREE.MeshBasicMaterial;
}

const railParticleVertex = /* glsl */ `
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
`;
const railParticleFragment = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 c = gl_PointCoord - vec2(0.5);
    float d = length(c);
    if (d > 0.5) discard;
    float a = smoothstep(0.5, 0.05, d) * vAlpha;
    gl_FragColor = vec4(vColor * (1.0 + (1.0 - d) * 1.6), a);
  }
`;

export class RevivalRails {
  readonly group = new THREE.Group();
  private rails: RailVisual[] = [];
  private emitters: SideEmitter[] = [];
  private layout: RevivalLayout;
  private accent: number;
  private particleScale: number;

  // shared flow-particle cloud (all rails in one draw call)
  private readonly particlesPerRail = 26;
  private particleGeo: THREE.BufferGeometry;
  private particlePos: Float32Array;
  private particleCol: Float32Array;
  private particleSize: Float32Array;
  private particleAlpha: Float32Array;
  private particleMat: THREE.ShaderMaterial;
  private particlePoints: THREE.Points;
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();
  private readonly tmpC = new THREE.Color();

  /** currently highlighted rail for THIS client only (-1 = none) */
  private highlight = -1;
  private highlightPulse = 0;
  /** rails currently occupied by travelling energy (shared gameplay state) */
  private occupied = new Set<number>();

  constructor(scene: THREE.Scene, layout: RevivalLayout, accent: number, quality: string, viewportH = 800, fovDeg = 78, splineRuntimes?: (RailPathRuntime | null)[][]) {
    this.layout = layout;
    this.accent = accent;
    this.particleScale = quality === 'low' ? 0.5 : quality === 'medium' ? 0.75 : 1;
    this.group.name = 'revival-rails';
    scene.add(this.group);

    const sides: ('left' | 'right')[] = ['left', 'right'];
    let g = 0;
    for (let si = 0; si < 2; si++) {
      const side = sides[si];
      const sd = side === 'left' ? layout.left : layout.right;
      this.emitters.push(this.buildEmitter(sd.point, side === 'left' ? 0x2fe6ff : 0xffa42e));
      for (let r = 0; r < 3; r++) {
        this.rails.push(this.buildRail(sd.rails[r], g++, splineRuntimes?.[si]?.[r] ?? null));
      }
    }

    // ---- shared particle cloud ----
    const total = this.rails.length * this.particlesPerRail;
    this.particlePos = new Float32Array(total * 3);
    this.particleCol = new Float32Array(total * 3);
    this.particleSize = new Float32Array(total);
    this.particleAlpha = new Float32Array(total);
    this.particleGeo = new THREE.BufferGeometry();
    this.particleGeo.setAttribute('position', new THREE.BufferAttribute(this.particlePos, 3));
    this.particleGeo.setAttribute('aColor', new THREE.BufferAttribute(this.particleCol, 3));
    this.particleGeo.setAttribute('aSize', new THREE.BufferAttribute(this.particleSize, 1));
    this.particleGeo.setAttribute('aAlpha', new THREE.BufferAttribute(this.particleAlpha, 1));
    this.particleMat = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: this.computeScale(viewportH, fovDeg) } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: railParticleVertex,
      fragmentShader: railParticleFragment,
    });
    this.particlePoints = new THREE.Points(this.particleGeo, this.particleMat);
    this.particlePoints.frustumCulled = false;
    this.particlePoints.renderOrder = 5;
    this.group.add(this.particlePoints);
  }

  setViewport(heightPx: number, fovDeg: number): void {
    this.particleMat.uniforms.uScale.value = this.computeScale(heightPx, fovDeg);
  }

  private computeScale(h: number, fov: number): number {
    return (h * 0.5) / Math.tan((fov * Math.PI) / 360);
  }

  // ------------------------------------------------------------------ build

  private buildRail(def: RevivalRailDef, global: number, spline: RailPathRuntime | null = null): RailVisual {
    const grp = new THREE.Group();
    const a = new THREE.Vector3(...def.a);
    const b = new THREE.Vector3(...def.b);
    const len = spline ? spline.length : a.distanceTo(b);
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const dir = spline
      ? new THREE.Vector3(...spline.tan[spline.tan.length - 1])
      : b.clone().sub(a).normalize();

    // spline-backed rails get tube geometry along the curve; the straight
    // fallback keeps the original cylinder look for official maps.
    const tubeCurve = spline
      ? new THREE.CatmullRomCurve3(spline.pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])))
      : null;
    const tubeSegs = spline ? Math.min(420, Math.max(48, Math.floor(spline.length * 4))) : 0;
    const addRailMesh = (radius: number, material: THREE.Material, radial = 10): THREE.Mesh => {
      let mesh: THREE.Mesh;
      if (tubeCurve) {
        mesh = new THREE.Mesh(
          new THREE.TubeGeometry(tubeCurve, tubeSegs, radius, radial, false),
          material,
        );
      } else {
        const geo = new THREE.CylinderGeometry(radius, radius, 1, radial, 1, true);
        mesh = new THREE.Mesh(geo, material);
        mesh.scale.y = len;
        mesh.position.copy(mid);
        mesh.quaternion.setFromUnitVectors(UP, dir);
      }
      grp.add(mesh);
      return mesh;
    };

    // dark energy conduit core
    const coreMat = new THREE.MeshBasicMaterial({ color: 0x0e2f3d, transparent: true, opacity: 0.9, toneMapped: false });
    addRailMesh(0.055, coreMat, 8);

    // additive energy shell (idle glow)
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0x35d8ff,
      transparent: true,
      opacity: 0.16,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    addRailMesh(0.16, glowMat);

    // hot inner filament
    const filMat = new THREE.MeshBasicMaterial({
      color: 0xbdf3ff,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    addRailMesh(0.028, filMat, 6);

    // selection overlay beam — only lit for THIS client's chosen rail
    const selMat = new THREE.MeshBasicMaterial({
      color: this.accent,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    addRailMesh(0.24, selMat);

    // endpoint emitter rings (respawn end / stage end)
    const ringGeoA = new THREE.RingGeometry(0.5, 0.78, 28);
    const ringAMat = new THREE.MeshBasicMaterial({
      color: 0x7fe9ff,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const ringA = new THREE.Mesh(ringGeoA, ringAMat);
    ringA.position.copy(a).add(new THREE.Vector3(0, -0.55, 0));
    ringA.rotation.x = -Math.PI / 2;
    grp.add(ringA);

    const ringGeoB = new THREE.RingGeometry(0.62, 0.92, 28);
    const ringBMat = ringAMat.clone();
    const ringB = new THREE.Mesh(ringGeoB, ringBMat);
    ringB.position.copy(b).add(new THREE.Vector3(0, -0.55, 0));
    ringB.rotation.x = -Math.PI / 2;
    grp.add(ringB);

    // travelling confirm pulse (hidden until triggered)
    const pulseMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const pulse = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), pulseMat);
    pulse.visible = false;
    grp.add(pulse);

    this.group.add(grp);
    void global;
    return {
      def,
      group: grp,
      glowMat,
      coreMat,
      selMat,
      ringAMat,
      ringBMat,
      pulseT: -1,
      pulse,
      pulseMat,
      particleOffset: (global * 0.618) % 1,
      particleSpeed: 0.16 + (global % 3) * 0.03,
      length: len,
      dir,
      spline,
    };
  }

  private buildEmitter(point: [number, number, number], color: number): SideEmitter {
    const grp = new THREE.Group();
    const p = new THREE.Vector3(...point);
    // energy pillar rising from the revival point
    const beamMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.85, 3.4, 14, 1, true), beamMat);
    beam.position.copy(p).add(new THREE.Vector3(0, 0.4, 0));
    grp.add(beam);
    const ringMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.1, 1.45, 36), ringMat);
    ring.position.copy(p).add(new THREE.Vector3(0, -1.15, 0));
    ring.rotation.x = -Math.PI / 2;
    grp.add(ring);
    const capMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 10), capMat);
    cap.position.copy(p);
    grp.add(cap);
    this.group.add(grp);
    return { group: grp, beamMat, ringMat };
  }

  // ------------------------------------------------------------------ API

  /** THIS client's rail selection highlight. global = side*3+rail, -1 clears. */
  setLocalHighlight(global: number): void {
    this.highlight = global;
  }

  /** Mark a rail as occupied by travelling energy (shared gameplay state). */
  setOccupied(global: number, on: boolean): void {
    if (on) this.occupied.add(global);
    else this.occupied.delete(global);
  }

  /** Fire the confirm energy-wave pulse along a rail (shared event). */
  pulse(global: number): void {
    const rv = this.rails[global];
    if (rv) rv.pulseT = 0;
  }

  clearOccupied(): void {
    this.occupied.clear();
  }

  // ------------------------------------------------------------------ update

  update(dt: number, time: number, camPos: THREE.Vector3): void {
    const n = Math.max(1, Math.round(this.particleScale));
    const count = this.particlesPerRail * n;
    let idx = 0;
    const c = this.tmpC;

    for (let ri = 0; ri < this.rails.length; ri++) {
      const rv = this.rails[ri];
      const isHi = this.highlight === ri;
      const isOcc = this.occupied.has(ri);
      this.highlightPulse += dt * (isHi ? 9 : 2.2);

      // ---- material states
      const baseGlow = isHi ? 0.5 + Math.sin(this.highlightPulse) * 0.12 : isOcc ? 0.34 : 0.15;
      rv.glowMat.opacity = baseGlow;
      rv.coreMat.color.setHex(isHi ? 0xeafcff : 0x9fd8ff);
      rv.selMat.opacity = isHi ? 0.34 + Math.sin(this.highlightPulse * 1.7) * 0.14 : 0;
      const ringBoost = isHi ? 1 : isOcc ? 0.6 : 0;
      rv.ringAMat.opacity = 0.4 + ringBoost * 0.4 + Math.sin(time * 3 + ri) * 0.08;
      rv.ringBMat.opacity = rv.ringAMat.opacity;
      rv.particleSpeed = (isHi ? 0.55 : isOcc ? 0.34 : 0.16) + (ri % 3) * 0.02;

      // ---- confirm pulse travelling a → b
      if (rv.pulseT >= 0) {
        rv.pulseT += dt / 0.55;
        if (rv.pulseT >= 1) {
          rv.pulseT = -1;
          rv.pulse.visible = false;
          rv.pulseMat.opacity = 0;
        } else {
          rv.pulse.visible = true;
          const u = rv.pulseT;
          if (rv.spline) {
            const smp = railPathPointAt(rv.spline, u * rv.spline.length);
            rv.pulse.position.set(smp.pos[0], smp.pos[1] + 0.55, smp.pos[2]);
          } else {
            const ax = rv.def.a[0], ay = rv.def.a[1], az = rv.def.a[2];
            const bx = rv.def.b[0], by = rv.def.b[1], bz = rv.def.b[2];
            rv.pulse.position.set(
              ax + (bx - ax) * u,
              ay + (by - ay) * u + Math.sin(u * Math.PI) * 0.8,
              az + (bz - az) * u,
            );
          }
          rv.pulseMat.opacity = (1 - u) * 0.95;
          rv.pulse.scale.setScalar(1 + u * 2.2);
        }
      }

      // ---- flow particles along the rail
      const va = this.tmpA.set(rv.def.a[0], rv.def.a[1], rv.def.a[2]);
      const vb = this.tmpB.set(rv.def.b[0], rv.def.b[1], rv.def.b[2]);
      for (let i = 0; i < count; i++) {
        const seed = (i * 0.6180339 + rv.particleOffset) % 1;
        const speed = rv.particleSpeed * (0.7 + ((i * 37) % 10) / 18);
        let u = (time * speed + seed) % 1;
        // ease particles slightly toward the stage end for a "flowing" feel
        u = u < 0.5 ? u * 0.9 : 0.45 + (u - 0.5) * 1.1;
        let px: number, py: number, pz: number;
        if (rv.spline) {
          const smp = railPathPointAt(rv.spline, u * rv.spline.length);
          px = smp.pos[0]; py = smp.pos[1]; pz = smp.pos[2];
        } else {
          px = va.x + (vb.x - va.x) * u;
          py = va.y + (vb.y - va.y) * u;
          pz = va.z + (vb.z - va.z) * u;
        }
        py += Math.sin(time * 5 + i * 2.1 + ri) * 0.12;
        this.particlePos[idx * 3] = px;
        this.particlePos[idx * 3 + 1] = py;
        this.particlePos[idx * 3 + 2] = pz;
        // colour: cyan base, accent when highlighted/occupied
        if (isHi) c.setHex(this.accent);
        else if (isOcc) c.setHex(0x8ff2ff);
        else c.setHex(0x5fc8e8);
        // distance fade so far rails don't sparkle needlessly
        const dx = px - camPos.x;
        const dy = py - camPos.y;
        const dz = pz - camPos.z;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const fade = Math.max(0, 1 - dist / 190);
        const tw = 0.55 + 0.45 * Math.sin(time * 7 + i * 1.3 + ri * 2);
        this.particleCol[idx * 3] = c.r;
        this.particleCol[idx * 3 + 1] = c.g;
        this.particleCol[idx * 3 + 2] = c.b;
        this.particleSize[idx] = (isHi ? 0.34 : 0.22) * fade * (0.7 + ((i * 13) % 7) / 10);
        this.particleAlpha[idx] = fade * tw * (isHi ? 1 : isOcc ? 0.8 : 0.5);
        idx++;
      }
    }

    (this.particleGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.particleGeo.getAttribute('aColor') as THREE.BufferAttribute).needsUpdate = true;
    (this.particleGeo.getAttribute('aSize') as THREE.BufferAttribute).needsUpdate = true;
    (this.particleGeo.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;

    // emitters breathe
    for (let i = 0; i < this.emitters.length; i++) {
      const em = this.emitters[i];
      const s = 1 + Math.sin(time * 2.1 + i * 2.4) * 0.07;
      em.group.scale.setScalar(s);
      em.beamMat.opacity = 0.16 + Math.sin(time * 3 + i) * 0.06;
      em.ringMat.opacity = 0.5 + Math.sin(time * 2.6 + i * 1.3) * 0.15;
    }
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Points) {
        o.geometry.dispose();
        const m = o.material as THREE.Material | THREE.Material[];
        if (Array.isArray(m)) m.forEach((x) => x.dispose());
        else m.dispose();
      }
    });
    this.group.removeFromParent();
  }
}

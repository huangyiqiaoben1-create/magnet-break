import * as THREE from 'three';

interface ParticleArrays {
  pos: Float32Array;
  vel: Float32Array;
  col: Float32Array;
  size: Float32Array;
  alpha: Float32Array;
  baseSize: Float32Array;
  life: Float32Array;
  maxLife: Float32Array;
  gravity: Float32Array;
  drag: Float32Array;
  baseAlpha: Float32Array;
}

interface Beam {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  width: number;
  active: boolean;
}

interface Ring {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  maxScale: number;
  active: boolean;
}

interface SlashArc {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  radius: number;
  spin: number;
  active: boolean;
}

const tmpColor = new THREE.Color();
const tmpVec = new THREE.Vector3();
const tmpJitter = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export interface BurstOptions {
  count?: number;
  speed?: number;
  spread?: number;
  size?: number;
  life?: number;
  gravity?: number;
  drag?: number;
  alpha?: number;
  direction?: THREE.Vector3 | null;
}

export class Effects {
  scene: THREE.Scene;
  private maxParticles: number;
  private arrays: ParticleArrays;
  private geometry: THREE.BufferGeometry;
  private material: THREE.ShaderMaterial;
  private points: THREE.Points;
  private cursor = 0;
  private beams: Beam[] = [];
  private rings: Ring[] = [];
  private arcs: SlashArc[] = [];
  private arcGeos = new Map<number, THREE.BufferGeometry>();
  private lights: { light: THREE.PointLight; life: number; maxLife: number; intensity: number }[] = [];
  private particleScale = 1;
  private enabled = true;
  private particleDirty = false;
  /** Indices of slots with life > 0, so update() only touches live particles instead of scanning the whole pool. */
  private aliveList: number[] = [];
  private alivePos: Int32Array;

  constructor(scene: THREE.Scene, quality: 'low' | 'medium' | 'high' | 'ultra' | 'boost', particles: number) {
    this.scene = scene;
    // boost is the guaranteed-light tier: the particle slider cannot raise it.
    const pScale = quality === 'boost' ? Math.min(particles, 0.4) : particles;
    this.maxParticles = Math.round(
      (quality === 'ultra' ? 3600 : quality === 'high' ? 2600 : quality === 'medium' ? 1800 : quality === 'boost' ? 700 : 1000) * pScale,
    );
    const n = this.maxParticles;
    this.arrays = {
      pos: new Float32Array(n * 3),
      vel: new Float32Array(n * 3),
      col: new Float32Array(n * 3),
      size: new Float32Array(n),
      alpha: new Float32Array(n),
      baseSize: new Float32Array(n),
      life: new Float32Array(n),
      maxLife: new Float32Array(n),
      gravity: new Float32Array(n),
      drag: new Float32Array(n),
      baseAlpha: new Float32Array(n),
    };
    this.alivePos = new Int32Array(n).fill(-1);
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.arrays.pos, 3));
    this.geometry.setAttribute('aColor', new THREE.BufferAttribute(this.arrays.col, 3));
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(this.arrays.size, 1));
    this.geometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.arrays.alpha, 1));
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uScale: { value: 800 },
      },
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
          float a = smoothstep(0.5, 0.02, d) * vAlpha;
          vec3 col = vColor * (1.0 + (1.0 - d) * 1.1);
          gl_FragColor = vec4(col, a);
        }
      `,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
    scene.add(this.points);

    const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
    for (let i = 0; i < 48; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(beamGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      scene.add(mesh);
      this.beams.push({ mesh, material: mat, life: 0, maxLife: 1, width: 0.05, active: false });
    }

    const ringGeo = new THREE.RingGeometry(0.86, 1, 48);
    for (let i = 0; i < 22; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      mesh.frustumCulled = false;
      scene.add(mesh);
      this.rings.push({ mesh, material: mat, life: 0, maxLife: 1, maxScale: 1, active: false });
    }

    // slash arcs: partial ring sectors for melee swing trails (geometry is
    // swapped per spawn from arcGeos — the mesh itself is pooled)
    for (let i = 0; i < 12; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 5;
      scene.add(mesh);
      this.arcs.push({ mesh, material: mat, life: 0, maxLife: 1, radius: 1, spin: 0, active: false });
    }

    for (let i = 0; i < 4; i++) {
      // Always visible: toggling light.visible changes numPointLights and
      // forces a full shader recompile of every lit material — a mid-fight
      // freeze on every muzzle flash. Intensity 0 keeps them free visually.
      const light = new THREE.PointLight(0xffffff, 0, 18, 2);
      light.visible = true;
      scene.add(light);
      this.lights.push({ light, life: 0, maxLife: 0.2, intensity: 0 });
    }
  }

  setViewport(heightPx: number, fovDeg: number): void {
    const scale = (heightPx * 0.5) / Math.tan((fovDeg * Math.PI) / 360);
    this.material.uniforms.uScale.value = scale;
  }

  setEnabled(v: boolean): void {
    this.enabled = v;
    this.points.visible = v;
  }

  private addAlive(i: number): void {
    this.alivePos[i] = this.aliveList.length;
    this.aliveList.push(i);
  }

  private removeAlive(i: number): void {
    const pos = this.alivePos[i];
    if (pos < 0) return;
    const last = this.aliveList.pop()!;
    if (pos < this.aliveList.length) {
      this.aliveList[pos] = last;
      this.alivePos[last] = pos;
    }
    this.alivePos[i] = -1;
  }

  private spawn(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    color: number,
    size: number,
    life: number,
    gravity: number,
    drag: number,
    alpha: number,
  ): void {
    if (!this.enabled) return;
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.maxParticles;
    const a = this.arrays;
    if (a.life[i] > 0) this.removeAlive(i);
    a.pos[i * 3] = x;
    a.pos[i * 3 + 1] = y;
    a.pos[i * 3 + 2] = z;
    a.vel[i * 3] = vx;
    a.vel[i * 3 + 1] = vy;
    a.vel[i * 3 + 2] = vz;
    tmpColor.setHex(color);
    a.col[i * 3] = tmpColor.r;
    a.col[i * 3 + 1] = tmpColor.g;
    a.col[i * 3 + 2] = tmpColor.b;
    a.baseSize[i] = size;
    a.size[i] = size;
    a.life[i] = life;
    a.maxLife[i] = life;
    a.gravity[i] = gravity;
    a.drag[i] = drag;
    a.baseAlpha[i] = alpha;
    a.alpha[i] = alpha;
    if (life > 0) this.addAlive(i);
    this.particleDirty = true;
  }

  burst(position: THREE.Vector3, color: number, opts: BurstOptions = {}): void {
    const count = Math.max(1, Math.round((opts.count ?? 12) * this.particleScale));
    const speed = opts.speed ?? 5;
    const spread = opts.spread ?? 1;
    const size = opts.size ?? 0.14;
    const life = opts.life ?? 0.55;
    const gravity = opts.gravity ?? -6;
    const drag = opts.drag ?? 1.5;
    const alpha = opts.alpha ?? 1;
    for (let i = 0; i < count; i++) {
      const dir = opts.direction
        ? tmpVec
            .copy(opts.direction)
            .normalize()
            .add(
              tmpJitter.set(
                (Math.random() - 0.5) * spread,
                (Math.random() - 0.5) * spread,
                (Math.random() - 0.5) * spread,
              ),
            )
            .normalize()
        : tmpVec
            .set(
              (Math.random() - 0.5) * 2,
              (Math.random() - 0.5) * 2,
              (Math.random() - 0.5) * 2,
            )
            .normalize();
      const s = speed * (0.4 + Math.random() * 0.9);
      this.spawn(
        position.x,
        position.y,
        position.z,
        dir.x * s,
        dir.y * s,
        dir.z * s,
        color,
        size * (0.6 + Math.random() * 0.8),
        life * (0.6 + Math.random() * 0.7),
        gravity,
        drag,
        alpha,
      );
    }
  }

  ring(position: THREE.Vector3, color: number, maxRadius: number, duration = 0.5, vertical = false): void {
    const slot = this.rings.find((r) => !r.active) ?? this.rings[0];
    slot.active = true;
    slot.life = duration;
    slot.maxLife = duration;
    slot.maxScale = maxRadius;
    slot.mesh.position.copy(position);
    slot.mesh.rotation.set(vertical ? 0 : -Math.PI / 2, 0, 0);
    slot.mesh.scale.setScalar(0.25);
    slot.mesh.visible = true;
    slot.material.color.setHex(color);
    slot.material.opacity = 0.9;
  }

  /**
   * Melee swing arc: a partial ring sector that flashes, expands and fades.
   * `plane:'h'` lays the arc flat (horizontal cuts), `'v'` stands it vertical
   * (slashes/chops); `tilt` tips the vertical plane (overhead vs upward cut).
   * `sweep` spins the arc around its normal while it fades (rad/s).
   */
  slashArc(
    center: THREE.Vector3,
    dir: THREE.Vector3,
    color: number,
    opts: {
      radius?: number;
      arc?: number;
      duration?: number;
      plane?: 'h' | 'v';
      tilt?: number;
      sweep?: number;
    } = {},
  ): void {
    if (!this.enabled) return;
    const radius = opts.radius ?? 2;
    const arcLen = opts.arc ?? 1.9;
    const duration = opts.duration ?? 0.24;
    const plane = opts.plane ?? 'v';
    const tilt = opts.tilt ?? 0;

    // arc basis: e1 = swing direction (arc midpoint), e2 = in-plane "up"
    const e1 = tmpVec.set(dir.x, 0, dir.z);
    if (e1.lengthSq() < 0.001) e1.set(0, 0, -1);
    e1.normalize();
    let e2: THREE.Vector3;
    if (plane === 'h') {
      // horizontal plane: e2 is the horizontal perpendicular, normal ≈ UP
      e2 = new THREE.Vector3().crossVectors(UP, e1).normalize();
      if (e2.lengthSq() < 0.001) e2.set(1, 0, 0);
    } else {
      // vertical plane: e2 starts as UP, tipped toward/away from e1 by tilt
      e2 = new THREE.Vector3(0, Math.cos(tilt), 0)
        .addScaledVector(e1, -Math.sin(tilt))
        .normalize();
    }
    const n = new THREE.Vector3().crossVectors(e1, e2).normalize();
    // re-orthogonalize e2 against e1/n for a clean right-handed basis
    e2.crossVectors(n, e1).normalize();

    const geoKey = Math.round(arcLen * 10);
    let geo = this.arcGeos.get(geoKey);
    if (!geo) {
      geo = new THREE.RingGeometry(0.7, 1, 24, 1, -arcLen / 2, arcLen);
      this.arcGeos.set(geoKey, geo);
    }
    const slot = this.arcs.find((a) => !a.active) ?? this.arcs[0];
    slot.active = true;
    slot.life = duration;
    slot.maxLife = duration;
    slot.radius = radius;
    slot.spin = opts.sweep ?? 0;
    slot.mesh.geometry = geo;
    slot.mesh.position.copy(center);
    slot.mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(e1, e2, n));
    slot.mesh.scale.setScalar(radius * 0.3);
    slot.mesh.visible = true;
    slot.material.color.setHex(color);
    slot.material.opacity = 0.95;
  }

  beam(from: THREE.Vector3, to: THREE.Vector3, color: number, width = 0.06, duration = 0.08): void {
    if (!this.enabled) return;
    const slot = this.beams.find((b) => !b.active) ?? this.beams[0];
    const dir = tmpVec.copy(to).sub(from);
    const len = dir.length();
    if (len < 0.001) return;
    dir.divideScalar(len);
    slot.active = true;
    slot.life = duration;
    slot.maxLife = duration;
    slot.width = width;
    slot.mesh.position.copy(from).addScaledVector(dir, len * 0.5);
    slot.mesh.quaternion.setFromUnitVectors(UP, dir);
    slot.mesh.scale.set(width, len, width);
    slot.mesh.visible = true;
    slot.material.color.setHex(color);
    slot.material.opacity = 1;
  }

  flash(position: THREE.Vector3, color: number, intensity = 40, duration = 0.18): void {
    if (!this.enabled) return;
    const slot = this.lights.find((l) => l.life <= 0) ?? this.lights[0];
    slot.life = duration;
    slot.maxLife = duration;
    slot.intensity = intensity;
    slot.light.color.setHex(color);
    slot.light.position.copy(position);
    slot.light.intensity = intensity;
  }

  impact(position: THREE.Vector3, normal: THREE.Vector3, color: number, big = false): void {
    this.burst(position, color, {
      count: big ? 26 : 12,
      speed: big ? 9 : 5,
      size: big ? 0.2 : 0.11,
      life: big ? 0.7 : 0.4,
      direction: normal,
      spread: 1.4,
    });
    this.ring(position, color, big ? 2.4 : 0.9, big ? 0.45 : 0.25);
    if (big) this.flash(position, color, 30, 0.2);
  }

  update(dt: number): void {
    const a = this.arrays;
    const list = this.aliveList;
    let anyAlive = this.particleDirty;
    this.particleDirty = false;
    for (let k = list.length - 1; k >= 0; k--) {
      const i = list[k];
      anyAlive = true;
      a.life[i] -= dt;
      if (a.life[i] <= 0) {
        a.alpha[i] = 0;
        a.size[i] = 0;
        const last = list.pop()!;
        if (k < list.length) {
          list[k] = last;
          this.alivePos[last] = k;
        }
        this.alivePos[i] = -1;
        continue;
      }
      const i3 = i * 3;
      const drag = Math.max(0, 1 - a.drag[i] * dt);
      a.vel[i3] *= drag;
      a.vel[i3 + 1] = a.vel[i3 + 1] * drag + a.gravity[i] * dt;
      a.vel[i3 + 2] *= drag;
      a.pos[i3] += a.vel[i3] * dt;
      a.pos[i3 + 1] += a.vel[i3 + 1] * dt;
      a.pos[i3 + 2] += a.vel[i3 + 2] * dt;
      const t = a.life[i] / a.maxLife[i];
      a.alpha[i] = a.baseAlpha[i] * t;
      a.size[i] = a.baseSize[i] * (0.35 + t * 0.65);
    }
    // Re-upload the particle buffers only while particles are actually alive (idle scenes cost nothing).
    if (anyAlive) {
      (this.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (this.geometry.getAttribute('aColor') as THREE.BufferAttribute).needsUpdate = true;
      (this.geometry.getAttribute('aSize') as THREE.BufferAttribute).needsUpdate = true;
      (this.geometry.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;
    }

    for (const b of this.beams) {
      if (!b.active) continue;
      b.life -= dt;
      if (b.life <= 0) {
        b.active = false;
        b.mesh.visible = false;
        continue;
      }
      const t = b.life / b.maxLife;
      b.material.opacity = t;
      b.mesh.scale.x = b.width * (0.5 + t * 0.5);
      b.mesh.scale.z = b.width * (0.5 + t * 0.5);
    }

    for (const r of this.rings) {
      if (!r.active) continue;
      r.life -= dt;
      if (r.life <= 0) {
        r.active = false;
        r.mesh.visible = false;
        continue;
      }
      const t = 1 - r.life / r.maxLife;
      const s = 0.25 + t * r.maxScale;
      r.mesh.scale.setScalar(s);
      r.material.opacity = (1 - t) * 0.85;
    }

    for (const a of this.arcs) {
      if (!a.active) continue;
      a.life -= dt;
      if (a.life <= 0) {
        a.active = false;
        a.mesh.visible = false;
        continue;
      }
      const t = 1 - a.life / a.maxLife;
      const grow = 1 - (1 - t) * (1 - t);
      a.mesh.scale.setScalar(a.radius * (0.3 + 0.7 * grow));
      a.mesh.rotateZ(a.spin * dt);
      a.material.opacity = (1 - t) * 0.95;
    }

    for (const l of this.lights) {
      if (l.life <= 0) {
        l.light.intensity = 0;
        continue;
      }
      l.life -= dt;
      const t = Math.max(0, l.life / l.maxLife);
      l.light.intensity = l.intensity * t * t;
      if (l.life <= 0) l.light.intensity = 0;
    }
  }

  dispose(): void {
    this.scene.remove(this.points);
    this.geometry.dispose();
    this.material.dispose();
    for (const b of this.beams) {
      this.scene.remove(b.mesh);
      b.material.dispose();
    }
    for (const r of this.rings) {
      this.scene.remove(r.mesh);
      r.material.dispose();
    }
    for (const a of this.arcs) {
      this.scene.remove(a.mesh);
      a.material.dispose();
    }
    this.arcGeos.forEach((g) => g.dispose());
    this.arcGeos.clear();
    for (const l of this.lights) {
      this.scene.remove(l.light);
      l.light.dispose();
    }
  }
}

// ---------------------------------------------------------------------------
// MAGNET BREAK: WILDSHIFT — session driver
//
// Owns the VAELORA open-world session: terrain, sky, day/night, weather,
// the Wayfarer (reused Player + stepMovement), wildlife, spires, rifts,
// waystones and pickups. Rift interiors are launched as story-mode matches
// by Game; this class reports interactions through callbacks.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { Settings } from '../../shared/types';
import { Player } from '../player/Player';
import { stepMovement, type MoveIntent, type MovementDeps } from '../player/PlayerMovement';
import { CameraController } from '../camera/CameraController';
import { createLighting } from '../rendering/Lighting';
import { Effects } from '../rendering/Effects';
import type { AudioManager } from '../audio/AudioManager';
import type { InputManager } from '../input/InputManager';
import {
  WILD_REGIONS,
  WILD_RIFTS,
  WILD_SPIRES,
  WILD_WAYSTONES,
  WILD_CREATURES,
  regionAt,
  type WildRift,
  type WildRegion,
} from '../../shared/wildshift';
import { wildshiftProgress } from './WildshiftProgress';
import type { WildshiftProgress } from '../../shared/wildshift';
import { buildVaelora, heightAt, WORLD_HALF, type WildWorldRefs } from './VaeloraWorld';
import { WildlifeManager } from './WildlifeManager';
import { FIXED_DT } from '../../shared/constants';

export interface WildshiftDeps {
  physics: PhysicsWorld;
  camera: THREE.PerspectiveCamera;
  input: InputManager;
  settings: Settings;
  audio: AudioManager;
  onToast: (text: string, kind?: 'info' | 'good' | 'warn') => void;
  onPrompt: (text: string | null) => void;
  onEnterRift: (rift: WildRift) => void;
  onOpenMap: () => void;
  onOpenJournal: () => void;
  onQuit: () => void;
}

export interface WildHudState {
  hp: number;
  maxHp: number;
  energy: number;
  maxEnergy: number;
  gliding: boolean;
  region: string;
  regionJp?: string;
  timeLabel: string;
  isNight: boolean;
  speed: number;
  underwater: boolean;
  aboard: boolean;
  swinging: boolean;
  /** active weather kind ('clear' when calm) */
  weather: string;
}

type WeatherKind = 'clear' | 'rain' | 'storm' | 'snow' | 'mist' | 'sand' | 'ash' | 'wind';

interface Weather {
  kind: WeatherKind;
  intensity: number; // 0..1
  windX: number;
  windZ: number;
  timer: number;
}

const DAY_LENGTH = 480; // seconds per full day/night cycle
const MINIMAP_N = 144; // baked heightfield resolution for the HUD minimap
const MINIMAP_HALF = 1250; // covers the continent + margin
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _sun = new THREE.Vector3();
const _uwFog = new THREE.Color(0x0a2a40);

export class WildshiftSession {
  readonly scene = new THREE.Scene();
  private deps: WildshiftDeps;
  private world!: WildWorldRefs;
  private wildlife!: WildlifeManager;
  private player!: Player;
  private cameraCtrl!: CameraController;
  private effects!: Effects;
  private moveDeps!: MovementDeps;
  private move: MoveIntent = {
    x: 0, y: 0, jumpPressed: false, jumpHeld: false,
    dashPressed: false, dashHeld: false, slideHeld: false,
    magnetHeld: false, swingPressed: false, aim: false,
  };
  private skyMat!: THREE.ShaderMaterial;
  private skyMesh!: THREE.Mesh;
  private lighting!: ReturnType<typeof createLighting>;
  private hemi!: THREE.HemisphereLight;
  private sunLight!: THREE.DirectionalLight;

  // atmosphere state
  private timeOfDay = 0.32; // start mid-morning
  private dayTime = 0;
  private region: WildRegion = WILD_REGIONS[0];
  private weather: Weather = { kind: 'clear', intensity: 0, windX: 0, windZ: 0, timer: 40 };
  private palette = {
    skyTop: new THREE.Color(WILD_REGIONS[0].skyTop),
    skyBottom: new THREE.Color(WILD_REGIONS[0].skyBottom),
    fog: new THREE.Color(WILD_REGIONS[0].fogColor),
    fogDensity: WILD_REGIONS[0].fogDensity,
    ambient: new THREE.Color(WILD_REGIONS[0].ambient),
  };
  private curSkyTop = new THREE.Color();
  private curSkyBottom = new THREE.Color();
  private curFog = new THREE.Color();

  // weather particles
  private precip!: THREE.Points;
  private precipPos!: Float32Array;
  private precipVel!: Float32Array;
  private precipCount = 700;

  // gameplay state
  private paused = false;
  private menuOpen = false;
  private prompt: string | null = null;
  private promptTarget: (() => void) | null = null;
  private gliding = false;
  private glideEnergy = 0;
  private time = 0;
  private saveTimer = 0;
  private physAccum = 0;
  private discoveredThisSession = new Set<string>();
  private fastTravelOpen = false;
  private travelList: { id: string; name: string; pos: THREE.Vector3 }[] = [];
  private travelIdx = 0;
  private riftCooldown = 0;
  private shootCooldown = 0;

  // MAG-SKIFF boarding
  private skiff: { pos: THREE.Vector3; mesh: THREE.Group } | null = null;
  private skiffVel = new THREE.Vector3();
  // diving
  private underwater = false;
  private swimSnapOff = false;
  // minimap height bake (async, row-per-frame)
  private minimapCanvas: HTMLCanvasElement | null = null;
  private minimapBakeRow = 0;
  private minimapBakeHeights: Float32Array | null = null;
  // stuck detection: move input held but no displacement (embedded in geometry)
  private stuckTimer = 0;
  private stuckAnchor = new THREE.Vector3();
  private idleEmbedTimer = 0;
  private embedScanT = 0;
  // last position verified free of geometry — safe respawn point for stuck recovery
  private safePos = new THREE.Vector3();
  private respawnPos = new THREE.Vector3(); // synced to safePos (death respawn fallback)

  constructor(deps: WildshiftDeps) {
    this.deps = deps;
  }

  private get physics(): PhysicsWorld { return this.deps.physics; }
  private get input(): InputManager { return this.deps.input; }
  private get settings(): Settings { return this.deps.settings; }
  private get audio(): AudioManager { return this.deps.audio; }

  // ------------------------------------------------------------------ build

  init(): void {
    const { physics, camera, settings } = this.deps;
    physics.clearLevel();

    // ---- sky dome (large enough for the continent) ----
    const skyGeo = new THREE.SphereGeometry(3000, 32, 20);
    this.skyMat = new THREE.ShaderMaterial({
      uniforms: {
        uTop: { value: new THREE.Color(0x3d6fb4) },
        uBottom: { value: new THREE.Color(0xbfe3d0) },
        uSun: { value: new THREE.Vector3(0, 1, 0) },
        uAccent: { value: new THREE.Color(0x7dffb0) },
        uTime: { value: 0 },
      },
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
        uniform vec3 uTop; uniform vec3 uBottom; uniform vec3 uSun;
        uniform vec3 uAccent; uniform float uTime; varying vec3 vDir;
        float hash(vec3 p){ p=fract(p*0.3183099+vec3(0.1,0.2,0.3)); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
        void main(){
          float h=clamp(vDir.y*0.5+0.5,0.0,1.0);
          vec3 col=mix(uBottom,uTop,pow(h,0.85));
          float sun=max(dot(normalize(vDir),normalize(uSun)),0.0);
          col+=uAccent*pow(sun,20.0)*0.8;
          col+=vec3(1.0,0.9,0.7)*pow(sun,140.0)*1.6;
          float star=step(0.9985,hash(floor(vDir*420.0)))*smoothstep(0.05,0.4,vDir.y)*uTop.g*0.0;
          gl_FragColor=vec4(col,1.0);
        }
      `,
    });
    this.skyMesh = new THREE.Mesh(skyGeo, this.skyMat);
    this.skyMesh.frustumCulled = false;
    this.skyMesh.renderOrder = -10;
    this.scene.add(this.skyMesh);
    this.scene.fog = new THREE.FogExp2(this.region.fogColor, this.region.fogDensity);
    this.scene.background = null;

    // ---- lights ----
    this.lighting = createLighting(this.scene, new THREE.Vector3(0.4, 0.8, 0.3), 0xfff2d8, this.region.ambient, this.region.accent, settings.quality);
    this.hemi = this.lighting.group.children.find((c) => c instanceof THREE.HemisphereLight) as THREE.HemisphereLight;
    this.sunLight = this.lighting.sun;

    // ---- world (chunked/async — 'near' detail keeps only the player's surroundings) ----
    const wildDetail = this.settings.wildDetail ?? 'full';
    this.world = buildVaelora(this.scene, physics, { detail: wildDetail });

    // ---- effects (must exist before movement deps / wildlife callbacks) ----
    this.effects = new Effects(this.scene, settings.quality, settings.particles);
    this.effects.setEnabled(true);

    const onSeen = (id: string): void => {
      if (!wildshiftProgress.data.creatures.includes(id)) {
        wildshiftProgress.data.creatures.push(id);
        wildshiftProgress.save();
        const c = WILD_CREATURES.find((x) => x.id === id);
        if (c) this.deps.onToast(`CREATURE SIGHTED — ${c.name}`, 'good');
      }
    };

    // ---- wildlife ----
    this.wildlife = new WildlifeManager(this.scene, WILD_CREATURES, new THREE.Vector3());
    this.wildlife.populate(WILD_REGIONS.map((r) => ({ region: r.id, x: r.cx, z: r.cz, radius: r.radius })));
    this.wildlife.setCallbacks(this.audio, this.effects, onSeen);

    // ---- player ----
    const spawn = wildshiftProgress.data.lastPos
      ? new THREE.Vector3(...wildshiftProgress.data.lastPos)
      : this.world.havenPos.clone();
    if (!wildshiftProgress.data.lastPos) spawn.y = heightAt(spawn.x, spawn.z) + 1;
    else {
      // saved position may sit inside terrain after world edits — lift to surface
      const gh = heightAt(spawn.x, spawn.z);
      if (spawn.y < gh + 0.6) spawn.y = gh + 1.2;
    }
    this.respawnPos.copy(spawn);
    this.safePos.copy(spawn);
    // synchronously build the ground under the spawn point so the player never falls through
    this.world.streamer.ensure(spawn.x, spawn.z);
    this.player = new Player(
      1, 'WAYFARER', 0, false, true, this.scene, physics,
      { pos: [spawn.x, spawn.y, spawn.z], yaw: wildshiftProgress.data.lastYaw || 0, team: 'any' },
      'thrum', 'prism', 'overload', 0x54e0ff,
    );
    this.player.hideOwnModel = false;

    // ---- movement deps ----
    this.moveDeps = {
      physics,
      rails: [],
      magDashTarget: null,
      swingAnchors: this.world.anchors,
      effects: this.effects!,
      audio: this.audio,
      onRepulseJump: () => {},
      onLand: (p, impact) => {
        if (impact > 14) {
          this.audio.land();
          this.cameraCtrl.addShake(Math.min(0.5, impact * 0.02));
        }
        void p;
      },
    };

    this.cameraCtrl = new CameraController(camera, settings);
    this.cameraCtrl.snap(this.player, physics, settings);

    // saved/last position can end up inside a prop collider — relocate to the
    // nearest spot whose capsule space is actually clear before handing control over
    this.safePos.copy(this.player.position);
    if (this.isEmbedded(this.player.position)) {
      const clear = this.findClearSpot(this.player.position);
      this.safePos.copy(clear);
      this.teleport(clear, 'SAFE GROUND');
    }
    this.respawnPos.copy(this.safePos);

    // ---- weather particles ----
    this.buildPrecip();

    // ---- minimap height bake (async — a few rows per frame) ----
    this.minimapBakeHeights = new Float32Array(MINIMAP_N * MINIMAP_N);

    // ---- fast travel list ----
    this.travelList = WILD_WAYSTONES
      .filter((w) => wildshiftProgress.data.waystones.includes(w.id) || w.id === 'ws-way-gh')
      .map((w) => ({ id: w.id, name: w.name, pos: new THREE.Vector3(w.x, heightAt(w.x, w.z) + 1, w.z) }));

    // initial region + music
    this.updateRegion(true);
    this.audio.startMusic(this.region.theme);
  }

  private buildPrecip(): void {
    const geo = new THREE.BufferGeometry();
    this.precipPos = new Float32Array(this.precipCount * 3);
    this.precipVel = new Float32Array(this.precipCount);
    for (let i = 0; i < this.precipCount; i++) {
      this.precipPos[i * 3] = (Math.random() - 0.5) * 80;
      this.precipPos[i * 3 + 1] = Math.random() * 50;
      this.precipPos[i * 3 + 2] = (Math.random() - 0.5) * 80;
      this.precipVel[i] = 12 + Math.random() * 14;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(this.precipPos, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xcfe8ff, size: 0.14, transparent: true, opacity: 0.7, depthWrite: false,
    });
    this.precip = new THREE.Points(geo, mat);
    this.precip.frustumCulled = false;
    this.precip.visible = false;
    this.scene.add(this.precip);
  }

  // -------------------------------------------------------------- day/night --

  private sunDirFor(t: number): THREE.Vector3 {
    // t: 0..1, 0.25=noon-ish; sun arcs east→west
    const ang = (t - 0.25) * Math.PI * 2;
    return _sun.set(Math.cos(ang) * 0.7, Math.sin(ang), 0.35).normalize();
  }

  private updateAtmosphere(dt: number): void {
    this.dayTime += dt;
    this.timeOfDay = (this.timeOfDay + dt / DAY_LENGTH) % 1;
    const t = this.timeOfDay;
    const sunDir = this.sunDirFor(t);
    const sunH = sunDir.y; // -1..1
    const day = THREE.MathUtils.clamp(sunH * 2.2 + 0.35, 0.06, 1);

    // sky follows region palette × daylight
    const targetTop = this.palette.skyTop;
    const targetBottom = this.palette.skyBottom;
    const dayTint = new THREE.Color(0xffffff).multiplyScalar(day);
    const nightTint = new THREE.Color(0x0a1428);
    this.curSkyTop.copy(targetTop).lerp(nightTint, 1 - day * 0.85);
    this.curSkyBottom.copy(targetBottom).lerp(new THREE.Color(0x060a18), 1 - day * 0.9);
    this.skyMat.uniforms.uTop.value.copy(this.curSkyTop);
    this.skyMat.uniforms.uBottom.value.copy(this.curSkyBottom);
    this.skyMat.uniforms.uSun.value.copy(sunDir);
    this.skyMat.uniforms.uTime.value = this.time;

    // fog
    const fogTarget = this.palette.fogDensity * (this.weather.kind === 'mist' ? 3.2 : this.weather.kind === 'storm' ? 1.8 : this.weather.kind === 'sand' || this.weather.kind === 'ash' ? 2.4 : 1);
    const fog = this.scene.fog as THREE.FogExp2;
    fog.density += (fogTarget - fog.density) * Math.min(1, dt * 1.5);
    fog.color.copy(this.curFog.copy(this.palette.fog).lerp(nightTint, (1 - day) * 0.7));
    // underwater: dense blue gloom while the camera is submerged
    if (this.underwater) {
      fog.color.lerp(_uwFog, Math.min(1, dt * 5));
      fog.density += (0.055 - fog.density) * Math.min(1, dt * 3);
    }

    // lights — shadow frustum follows the player across the continent
    this.sunLight.position.copy(this.player.position).addScaledVector(sunDir, 160);
    this.sunLight.target.position.copy(this.player.position);
    this.sunLight.target.updateMatrixWorld();
    this.sunLight.intensity = 2.4 * day;
    this.sunLight.color.setHSL(0.1, 0.5, 0.55 + day * 0.25);
    if (this.hemi) {
      this.hemi.intensity = 0.55 + day * 0.5;
      this.hemi.color.set(this.curSkyTop);
      this.hemi.groundColor.set(this.palette.fog).multiplyScalar(0.4 + day * 0.6);
    }
    this.skyMesh.position.copy(this.player.position);
    // dome is authored at r=3000 — far beyond camera.far, so it clipped to
    // the clear colour and the sky never rendered. Scale it inside the far
    // plane; the shader only uses direction so the look is unchanged.
    this.skyMesh.scale.setScalar(Math.max(50, this.deps.camera.far * 0.88) / 3000);
    void targetTop;
    void targetBottom;
  }

  private isNight(): boolean {
    return this.sunDirFor(this.timeOfDay).y < 0.05;
  }

  private updateRegion(force = false): void {
    const r = regionAt(this.player.position.x, this.player.position.z);
    if (!r) return;
    const changed = r.id !== this.region.id;
    this.region = r;
    if (changed || force) {
      this.palette.skyTop.setHex(r.skyTop);
      this.palette.skyBottom.setHex(r.skyBottom);
      this.palette.fog.setHex(r.fogColor);
      this.palette.fogDensity = r.fogDensity;
      this.palette.ambient.setHex(r.ambient);
      this.audio.startMusic(r.theme);
      if (changed && !force) {
        this.deps.onToast(`${r.name}${r.nameJp ? ` — ${r.nameJp}` : ''}`, 'info');
        // region discovery
        if (!wildshiftProgress.data.landmarks.includes(`region:${r.id}`)) {
          wildshiftProgress.data.landmarks.push(`region:${r.id}`);
          wildshiftProgress.save();
        }
      }
      // pick a weather appropriate to the region
      this.pickWeather(r);
    }
  }

  private pickWeather(r: WildRegion): void {
    const roll = Math.random();
    const w = this.weather;
    w.timer = 60 + Math.random() * 90;
    w.windX = (Math.random() - 0.5) * 6;
    w.windZ = (Math.random() - 0.5) * 6;
    if (r.id === 'frostveil') {
      w.kind = roll < 0.5 ? 'snow' : roll < 0.75 ? 'mist' : 'wind';
      w.intensity = 0.5 + Math.random() * 0.5;
    } else if (r.id === 'sunscar') {
      w.kind = roll < 0.55 ? 'sand' : roll < 0.8 ? 'clear' : 'wind';
      w.intensity = 0.4 + Math.random() * 0.6;
    } else if (r.id === 'verdant') {
      w.kind = roll < 0.4 ? 'rain' : roll < 0.6 ? 'mist' : roll < 0.8 ? 'storm' : 'clear';
      w.intensity = 0.4 + Math.random() * 0.6;
    } else if (r.id === 'embercoast') {
      w.kind = roll < 0.35 ? 'ash' : roll < 0.6 ? 'wind' : roll < 0.8 ? 'clear' : 'mist';
      w.intensity = 0.4 + Math.random() * 0.6;
    } else {
      w.kind = roll < 0.4 ? 'clear' : roll < 0.7 ? 'rain' : roll < 0.85 ? 'storm' : 'mist';
      w.intensity = 0.4 + Math.random() * 0.6;
    }
    if (this.precip) {
      const mat = this.precip.material as THREE.PointsMaterial;
      mat.color.setHex(w.kind === 'snow' ? 0xffffff : w.kind === 'sand' ? 0xd8b888 : w.kind === 'ash' ? 0x8a7a6a : 0xcfe8ff);
      mat.size = w.kind === 'snow' ? 0.2 : 0.13;
      this.precip.visible = w.kind === 'rain' || w.kind === 'storm' || w.kind === 'snow' || w.kind === 'sand' || w.kind === 'ash';
      this.precipVel.fill(w.kind === 'snow' ? 4 + Math.random() * 3 : w.kind === 'sand' || w.kind === 'ash' ? 3 : 16 + Math.random() * 10);
    }
  }

  private updateWeather(dt: number): void {
    const w = this.weather;
    w.timer -= dt;
    if (w.timer <= 0) this.pickWeather(this.region);
    // precipitation follows the player
    if (this.precip?.visible) {
      this.precip.position.set(this.player.position.x, this.player.position.y, this.player.position.z);
      const pos = this.precipPos;
      for (let i = 0; i < this.precipCount; i++) {
        pos[i * 3 + 1] -= this.precipVel[i] * dt * (this.weather.intensity || 0.5);
        pos[i * 3] += w.windX * dt * 0.4;
        pos[i * 3 + 2] += w.windZ * dt * 0.4;
        if (pos[i * 3 + 1] < -4) {
          pos[i * 3 + 1] = 40 + Math.random() * 10;
          pos[i * 3] = (Math.random() - 0.5) * 80;
          pos[i * 3 + 2] = (Math.random() - 0.5) * 80;
        }
      }
      (this.precip.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (this.precip.material as THREE.PointsMaterial).opacity = 0.25 + this.weather.intensity * 0.5;
    }
  }

  // -------------------------------------------------------------- gameplay --

  private updateGlide(dt: number): void {
    const p = this.player;
    const wantGlide = !this.underwater && !p.grounded && !p.swingAnchor && !p.sliding && p.alive && this.input.isDown('jump') && p.velocity.y < -1;
    if (wantGlide && p.energy > 4) {
      if (!this.gliding) {
        this.gliding = true;
        this.glideEnergy = 0;
        this.audio.chargeReady();
      }
      // cap fall speed, add forward drive, wind influence
      const fwd = p.horizontalForward;
      const sp = Math.hypot(p.velocity.x, p.velocity.z);
      if (sp < 14) {
        p.velocity.x += fwd.x * 26 * dt;
        p.velocity.z += fwd.z * 26 * dt;
      }
      // pitch slightly up when climbing, dive when looking down
      const climb = Math.sin(p.pitch) * -8;
      p.velocity.y = THREE.MathUtils.clamp(p.velocity.y + climb * dt, -3.4, 2.2);
      // thermals: gentle lift in verdant/embercoast updrafts
      if ((this.region.id === 'verdant' || this.region.id === 'embercoast') && Math.random() < dt * 0.6) {
        p.velocity.y += 1.2 * dt;
      }
      // wind push while gliding
      p.velocity.x += this.weather.windX * dt * 0.35;
      p.velocity.z += this.weather.windZ * dt * 0.35;
      // energy drain
      p.energy = Math.max(0, p.energy - 7 * dt);
      p.timeSinceEnergyUse = 0;
      this.glideEnergy += dt;
      // trail FX occasionally
      if (Math.random() < dt * 8) {
        this.effects?.burst(_v.copy(p.position).add(_v2.set(0, 0.4, 0)), 0x9fe9ff, {
          count: 2, speed: 1, size: 0.1, life: 0.4,
        });
      }
    } else {
      if (this.gliding) {
        this.gliding = false;
        // small speed retention bonus on glide exit
        p.velocity.y = Math.max(p.velocity.y, -1);
      }
    }
    // hard cap
    if (p.velocity.length() > 34) p.velocity.setLength(34);
  }

  private updateInteractions(dt: number): void {
    const p = this.player;
    this.riftCooldown = Math.max(0, this.riftCooldown - dt);
    this.prompt = null;
    this.promptTarget = null;

    // pickups (auto-collect)
    for (const pk of this.world.pickups) {
      if (pk.taken) continue;
      if (pk.pos.distanceToSquared(p.position) < 3.2) {
        pk.taken = true;
        pk.mesh.visible = false;
        wildshiftProgress.data.shards++;
        if (wildshiftProgress.data.shards % 10 === 0) this.deps.onToast(`RESONANCE SHARDS — ${wildshiftProgress.data.shards}`, 'good');
        this.audio.score();
        this.effects?.burst(pk.pos, 0x7dffb0, { count: 10, speed: 4, size: 0.12, life: 0.4 });
        if (wildshiftProgress.data.shards % 25 === 0) wildshiftProgress.save();
      }
    }

    // ---- proximity prompts (suppressed while riding a skiff) ----
    if (!this.skiff) {
    let bestD = Infinity;
    const consider = (d: number, text: string, fn: () => void): void => {
      if (d < bestD) {
        bestD = d;
        this.prompt = text;
        this.promptTarget = fn;
      }
    };

    // horizontal distance helper — POIs hover above terrain, so reach is judged on XZ
    const hdist = (tx: number, tz: number): number => Math.hypot(p.position.x - tx, p.position.z - tz);

    for (const s of this.world.spires) {
      const d = hdist(s.pos.x, s.pos.z);
      if (d < 10 && !s.activated) {
        const prog = wildshiftProgress.data;
        const unlocked = prog.regions[s.region];
        consider(d, unlocked ? `${s.id.toUpperCase()} — ALREADY RESONANT` : `RESonate ${s.id.toUpperCase().replace('WS-SPIRE-', '')} SPIRE`, () => this.activateSpire(s));
      } else if (d < 14 && s.activated) {
        consider(d, 'SPIRE — RESONANT', () => {});
      }
    }

    for (const r of WILD_RIFTS) {
      const rp = this.world.rifts.find((w) => w.id === r.id);
      if (!rp) continue;
      const d = hdist(rp.pos.x, rp.pos.z);
      const cleared = wildshiftProgress.data.rifts[r.id];
      if (d < 8 && this.riftCooldown <= 0) {
        consider(d, `ENTER VEIL RIFT — ${r.name}${cleared ? ` (${cleared.clears}×)` : ''}`, () => this.enterRift(r));
      }
    }

    for (const s of this.world.skiffs) {
      const d = hdist(s.pos.x, s.pos.z);
      if (d < 5.5) consider(d, 'BOARD MAG-SKIFF — magnetic hover-skiff', () => this.boardSkiff(s));
    }

    for (const w of this.world.waystones) {
      const d = hdist(w.pos.x, w.pos.z);
      const known = wildshiftProgress.data.waystones.includes(w.id);
      if (d < 4) {
        consider(d, known ? `WAYSTONE — ${w.id.toUpperCase()} (fast travel)` : `ATTUNE WAYSTONE — ${w.id.toUpperCase()}`, () => this.activateWaystone(w.id, w.pos));
      }
    }
    } else {
      this.prompt = 'MAG-SKIFF — WASD drive · SPACE/E dismount';
    }

    this.deps.onPrompt(this.prompt);

    // ---- fast travel mode ----
    if (this.fastTravelOpen) {
      if (this.input.wasPressed('interact') || this.input.wasPressed('jump')) {
        const t = this.travelList[this.travelIdx];
        if (t) this.teleport(t.pos, t.name);
        this.fastTravelOpen = false;
      } else if (this.input.moveVector().y !== 0) {
        this.travelIdx = (this.travelIdx + 1) % Math.max(1, this.travelList.length);
      } else if (this.input.wasPressed('pause') || this.input.wasPressed('swing')) {
        this.fastTravelOpen = false;
      }
      this.deps.onPrompt(this.travelList.length ? `FAST TRAVEL: ${this.travelList[this.travelIdx]?.name ?? ''} — E/JUMP confirm · W/S select · ESC cancel` : 'NO WAYSTONES ATTUNED YET');
      return;
    }

    // interact key
    const act = this.promptTarget as (() => void) | null;
    if (act && this.input.wasPressed('interact')) {
      act();
    }
    // camera view toggle / map / journal hotkeys
    if (this.input.wasPressed('view')) {
      const v = this.cameraCtrl.toggleView();
      this.deps.onToast(v === 'first' ? 'FIRST-PERSON VIEW' : 'THIRD-PERSON VIEW', 'info');
    }
    if (this.input.wasPressed('map')) this.deps.onOpenMap();
    if (this.input.wasPressed('journal')) this.deps.onOpenJournal();
  }

  private activateSpire(s: WildWorldRefs['spires'][number]): void {
    const prog = wildshiftProgress.data;
    prog.regions[s.region] = true;
    prog.landmarks.push(`spire:${s.region}`);
    prog.storyStep = Math.min(8, prog.storyStep + 1);
    wildshiftProgress.save();
    s.activated = true;
    // visual: rings brighten
    s.mesh.traverse((o) => {
      if (o instanceof THREE.Mesh && o.geometry instanceof THREE.TorusGeometry) {
        (o.material as THREE.MeshBasicMaterial).color.setHex(0x7dffb0);
        (o.material as THREE.MeshBasicMaterial).opacity = 0.9;
      }
    });
    this.effects?.ring(s.summit, 0x7dffb0, 8, 0.8);
    this.audio.ability();
    this.cameraCtrl.addShake(0.4);
    this.deps.onToast(`RESonance SPIRE ONLINE — ${s.region.toUpperCase()} region mapped`, 'good');
    // waystone at region centre becomes available if not already
    const ws = WILD_WAYSTONES.find((w) => w.region === s.region);
    if (ws && !prog.waystones.includes(ws.id)) {
      prog.waystones.push(ws.id);
      wildshiftProgress.save();
      this.deps.onToast(`WAYSTONE ATTUNED — ${ws.name}`, 'good');
      this.travelList = WILD_WAYSTONES
        .filter((w) => wildshiftProgress.data.waystones.includes(w.id))
        .map((w) => ({ id: w.id, name: w.name, pos: new THREE.Vector3(w.x, heightAt(w.x, w.z) + 1, w.z) }));
    }
  }

  private activateWaystone(id: string, pos: THREE.Vector3): void {
    const prog = wildshiftProgress.data;
    if (!prog.waystones.includes(id)) {
      prog.waystones.push(id);
      wildshiftProgress.save();
      this.deps.onToast(`WAYSTONE ATTUNED — ${id.toUpperCase()}`, 'good');
      this.travelList = WILD_WAYSTONES
        .filter((w) => prog.waystones.includes(w.id))
        .map((w) => ({ id: w.id, name: w.name, pos: new THREE.Vector3(w.x, heightAt(w.x, w.z) + 1, w.z) }));
    }
    this.fastTravelOpen = true;
    this.travelIdx = 0;
    this.deps.onPrompt('FAST TRAVEL — W/S select · E confirm · ESC cancel');
    void pos;
  }

  /** True when a foreign collider engulfs the capsule space at `pos` (feet).
   *  Radius stays below the capsule radius (0.42) so merely *touching* a wall
   *  or trunk does not count — only real overlap does. */
  private isEmbedded(pos: THREE.Vector3): boolean {
    let blocked = false;
    _v.set(pos.x, pos.y + 1.0, pos.z);
    this.physics.sphereOverlap(_v, 0.36, (col) => {
      if (col.parent()?.handle === this.player?.body.handle) return;
      blocked = true;
    });
    return blocked;
  }

  /** Spiral search for the nearest position whose capsule space is clear of props. */
  private findClearSpot(center: THREE.Vector3): THREE.Vector3 {
    for (let ring = 0; ring <= 6; ring++) {
      const r = ring * 3;
      const n = Math.max(1, ring * 6);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const x = center.x + Math.cos(a) * r;
        const z = center.z + Math.sin(a) * r;
        const gh = heightAt(x, z);
        if (gh < center.y - 15) continue; // keep to roughly the same altitude band
        const cand = new THREE.Vector3(x, gh + 1.2, z);
        this.world.streamer.ensure(x, z);
        if (!this.isEmbedded(cand)) return cand;
      }
    }
    // last resort: the haven clearing
    const h = this.world.havenPos;
    const hx = h.x + 8;
    const hz = h.z + 8;
    this.world.streamer.ensure(hx, hz);
    return new THREE.Vector3(hx, heightAt(hx, hz) + 1.2, hz);
  }

  private teleport(pos: THREE.Vector3, label: string): void {
    this.world.streamer.ensure(pos.x, pos.z);
    this.player.position.copy(pos);
    this.player.velocity.set(0, 0, 0);
    this.player.syncToPhysics();
    this.cameraCtrl.snap(this.player, this.physics, this.settings);
    this.effects?.ring(pos, 0x7dffb0, 6, 0.6);
    this.audio.respawn();
    this.deps.onToast(`TRAVELLED — ${label}`, 'info');
    this.updateRegion(true);
  }

  private enterRift(r: WildRift): void {
    const prog = wildshiftProgress.data;
    const existing = prog.rifts[r.id];
    prog.rifts[r.id] = { clears: (existing?.clears ?? 0) + 1, bestTime: existing?.bestTime ?? 0 };
    wildshiftProgress.save();
    this.deps.onEnterRift(r);
  }

  /** Aim assist: pull the view toward the wildlife nearest the crosshair
   *  while the resonance trigger is held. */
  private updateAimAssist(input: InputManager): void {
    const cc = this.cameraCtrl;
    const off = () => cc.setAimAssist(0, 0, false);
    const strength = this.deps.settings.aimAssist;
    if (strength <= 0 || this.menuOpen || !this.player.alive || !input.isDown('fire')) return off();
    const eye = this.player.eyePosition;
    let bestScore = Infinity;
    let bestYawErr = 0;
    let bestPitchErr = 0;
    for (const c of this.wildlife.all) {
      if (!c.alive) continue;
      const dx = c.pos.x - eye.x;
      const dy = c.pos.y + 0.8 - eye.y;
      const dz = c.pos.z - eye.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > 70 || dist < 1.5) continue;
      const tYaw = Math.atan2(-dx, -dz);
      const yawErr = Math.atan2(Math.sin(tYaw - cc.viewYaw), Math.cos(tYaw - cc.viewYaw));
      const horiz = Math.hypot(dx, dz);
      const pitchErr = Math.atan2(dy, Math.max(0.5, horiz)) - cc.viewPitch;
      if (Math.abs(yawErr) > 0.42 || Math.abs(pitchErr) > 0.45) continue;
      const score = Math.abs(yawErr) * 1.4 + Math.abs(pitchErr) + dist * 0.004;
      if (score < bestScore) {
        bestScore = score;
        bestYawErr = yawErr;
        bestPitchErr = pitchErr;
      }
    }
    if (bestScore === Infinity) return off();
    cc.setAimAssist(
      THREE.MathUtils.clamp(bestYawErr, -0.24, 0.24),
      THREE.MathUtils.clamp(bestPitchErr, -0.2, 0.2),
      true,
    );
  }

  /** LIFEFLOW resonance bolt — hitscan vs wildlife within 70 m. */
  private tryShoot(): void {
    if (this.shootCooldown > 0 || !this.player.alive) return;
    this.shootCooldown = 0.38;
    const aim = this.cameraCtrl.getAimDirection(_v2);
    const eye = this.player.eyePosition;
    let best: (typeof this.wildlife.all)[number] | null = null;
    let bestScore = Infinity;
    for (const c of this.wildlife.all) {
      if (!c.alive) continue;
      _v.copy(c.pos).sub(eye);
      const d = _v.length();
      if (d > 70 || d < 1) continue;
      const align = _v.divideScalar(d).dot(aim);
      if (align < 0.94) continue;
      const score = d - align * 40;
      if (score < bestScore) {
        bestScore = score;
        best = c;
      }
    }
    if (!best) {
      // miss puff at aim point
      this.effects?.burst(eye.clone().addScaledVector(aim, 30), 0x54e0ff, { count: 4, speed: 1, size: 0.08, life: 0.25 });
      this.audio.shoot('thrum');
      return;
    }
    this.audio.shoot('thrum');
    this.cameraCtrl.addRecoil(0.015);
    this.effects?.burst(best.pos.clone().add(_v.set(0, 0.8, 0)), best.def.glow || 0xffd080, {
      count: 10, speed: 4, size: 0.12, life: 0.35,
    });
    const killed = this.wildlife.damage(best, 34);
    if (killed) {
      wildshiftProgress.data.shards += 2;
      wildshiftProgress.save();
      this.effects?.ring(best.pos.clone().add(_v.set(0, 0.5, 0)), 0x7dffb0, 3, 0.4);
    }
  }

  // ------------------------------------------------------- skiff / diving --

  private updateSkiff(dt: number): void {
    const p = this.player;
    if (!this.skiff) {
      // board prompt handled in updateInteractions; nothing to simulate
      return;
    }
    const s = this.skiff;
    // dismount
    if (this.input.wasPressed('jump') || this.input.wasPressed('interact')) {
      this.skiff = null;
      p.hideOwnModel = false;
      p.position.set(s.pos.x + 2.2, s.pos.y + 0.4, s.pos.z);
      p.velocity.set(0, 0, 0);
      p.syncToPhysics();
      this.deps.onToast('DISMOUNTED — MAG-SKIFF', 'info');
      return;
    }
    // drive: camera-relative WASD, hover at terrain+0.7 or water level
    const mv = this.menuOpen ? { x: 0, y: 0 } : this.input.moveVector();
    const yaw = this.cameraCtrl.yaw;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const wishX = fx * mv.y + rx * mv.x;
    const wishZ = fz * mv.y + rz * mv.x;
    const wishLen = Math.hypot(wishX, wishZ);
    const maxSp = 17;
    if (wishLen > 0.01) {
      const tx = (wishX / wishLen) * maxSp, tz = (wishZ / wishLen) * maxSp;
      this.skiffVel.x += (tx - this.skiffVel.x) * Math.min(1, dt * 3.2);
      this.skiffVel.z += (tz - this.skiffVel.z) * Math.min(1, dt * 3.2);
      // face travel direction
      s.mesh.rotation.y = Math.atan2(this.skiffVel.x, this.skiffVel.z);
    } else {
      this.skiffVel.x *= 1 - Math.min(1, dt * 2.4);
      this.skiffVel.z *= 1 - Math.min(1, dt * 2.4);
    }
    // gentle hover bob + terrain/water clamp
    s.pos.x = THREE.MathUtils.clamp(s.pos.x + this.skiffVel.x * dt, -WORLD_HALF + 20, WORLD_HALF - 20);
    s.pos.z = THREE.MathUtils.clamp(s.pos.z + this.skiffVel.z * dt, -WORLD_HALF + 20, WORLD_HALF - 20);
    const ground = Math.max(heightAt(s.pos.x, s.pos.z) + 0.7, 0.45);
    s.pos.y += (ground + Math.sin(this.time * 2.2) * 0.08 - s.pos.y) * Math.min(1, dt * 6);
    s.mesh.position.copy(s.pos);
    // player rides
    p.position.set(s.pos.x, s.pos.y + 0.55, s.pos.z);
    p.velocity.set(0, 0, 0);
    p.syncToPhysics();
    this.gliding = false;
    this.effects?.burst(_v.copy(s.pos).add(_v2.set(0, -0.6, 0)), 0x54e0ff, { count: 1, speed: 0.5, size: 0.08, life: 0.3 });
  }

  private boardSkiff(s: { pos: THREE.Vector3; mesh: THREE.Group }): void {
    this.skiff = { pos: s.pos.clone(), mesh: s.mesh };
    this.player.hideOwnModel = true;
    this.player.position.set(s.pos.x, s.pos.y + 0.55, s.pos.z);
    this.player.velocity.set(0, 0, 0);
    this.player.syncToPhysics();
    this.skiffVel.set(0, 0, 0);
    this.deps.onToast('BOARDED MAG-SKIFF — WASD drive · SPACE/E dismount', 'good');
    this.audio.ability();
  }

  private updateUnderwater(dt: number): void {
    const p = this.player;
    // submerged when the camera is below the water plane (y=0)
    const eyeUnder = this.cameraCtrl.camera.position.y < 0.05 || p.position.y + 1.4 < 0;
    this.underwater = eyeUnder && p.position.y < 0.4;
    if (!this.underwater) {
      if (this.swimSnapOff) {
        p.controller.enableSnapToGround(0.45);
        this.swimSnapOff = false;
      }
      return;
    }
    if (!p.alive || this.skiff) return;
    // buoyancy: sink gently; swim up by direct position delta (ground-collision
    // would otherwise cancel a velocity impulse every frame on the lakebed)
    p.velocity.y += (-1.5 - p.velocity.y) * Math.min(1, dt * 1.8);
    if (this.input.isDown('jump')) {
      // ground-snap would glue us to the lakebed — disable it while swimming
      if (!this.swimSnapOff) {
        p.controller.enableSnapToGround(0);
        this.swimSnapOff = true;
      }
      p.velocity.y = Math.min(p.velocity.y + 30 * dt, 3.6);
      p.grounded = false;
    } else if (this.swimSnapOff) {
      p.controller.enableSnapToGround(0.45);
      this.swimSnapOff = false;
    }
    const drag = 1 - Math.min(0.9, dt * 1.7);
    p.velocity.x *= drag;
    p.velocity.z *= drag;
    // clamp depth — can't go below -18 (open water is ~-9 anyway)
    if (p.position.y < -18) { p.position.y = -18; p.velocity.y = Math.max(0, p.velocity.y); }
    // no glide underwater
    if (this.gliding) this.gliding = false;
  }

  // ------------------------------------------------------------- minimap ----

  /** Bake the continent heightfield into a colour tile (async, ~4 rows/frame). */
  private bakeMinimapStep(): void {
    const heights = this.minimapBakeHeights;
    if (!heights || this.minimapCanvas) return;
    const rowsPerFrame = 6;
    for (let k = 0; k < rowsPerFrame && this.minimapBakeRow < MINIMAP_N; k++, this.minimapBakeRow++) {
      const j = this.minimapBakeRow;
      const wz = -MINIMAP_HALF + (j / (MINIMAP_N - 1)) * MINIMAP_HALF * 2;
      for (let i = 0; i < MINIMAP_N; i++) {
        const wx = -MINIMAP_HALF + (i / (MINIMAP_N - 1)) * MINIMAP_HALF * 2;
        heights[j * MINIMAP_N + i] = heightAt(wx, wz);
      }
    }
    if (this.minimapBakeRow >= MINIMAP_N) {
      // colour pass
      const cv = document.createElement('canvas');
      cv.width = MINIMAP_N; cv.height = MINIMAP_N;
      const ctx = cv.getContext('2d')!;
      const img = ctx.createImageData(MINIMAP_N, MINIMAP_N);
      const d = img.data;
      const c = new THREE.Color();
      for (let j = 0; j < MINIMAP_N; j++) {
        for (let i = 0; i < MINIMAP_N; i++) {
          const h = heights[j * MINIMAP_N + i];
          const wx = -MINIMAP_HALF + (i / (MINIMAP_N - 1)) * MINIMAP_HALF * 2;
          const wz = -MINIMAP_HALF + (j / (MINIMAP_N - 1)) * MINIMAP_HALF * 2;
          const idx = (j * MINIMAP_N + i) * 4;
          if (h < 0) {
            const t = THREE.MathUtils.clamp(-h / 9, 0, 1);
            d[idx] = 10 + t * 20; d[idx + 1] = 40 + t * 50; d[idx + 2] = 66 + t * 60; d[idx + 3] = 255;
          } else {
            // slope from neighbours
            const hl = heights[j * MINIMAP_N + Math.max(0, i - 1)];
            const hr = heights[j * MINIMAP_N + Math.min(MINIMAP_N - 1, i + 1)];
            const hd = heights[Math.max(0, j - 1) * MINIMAP_N + i];
            const hu = heights[Math.min(MINIMAP_N - 1, j + 1) * MINIMAP_N + i];
            const sl = Math.hypot(hr - hl, hu - hd) / (2 * (MINIMAP_HALF * 2 / MINIMAP_N));
            const dr = (() => { const r = regionAt(wx, wz); return r ? WILD_REGIONS.indexOf(r) : 0; })();
            const reg = WILD_REGIONS[dr];
            c.setHex(reg.groundA).lerp(new THREE.Color(reg.groundB), 0.4);
            c.offsetHSL(0, 0, (Math.sin(wx * 0.11 + Math.sin(wz * 0.07) * 2.3) * 0.5) * 0.09);
            if (h > 110) c.lerp(new THREE.Color(0xe8f0f8), THREE.MathUtils.clamp((h - 110) / 80, 0, 1) * 0.85);
            if (sl > 0.5) c.lerp(new THREE.Color(reg.rock), THREE.MathUtils.clamp((sl - 0.5) * 1.4, 0, 0.8));
            d[idx] = c.r * 255; d[idx + 1] = c.g * 255; d[idx + 2] = c.b * 255; d[idx + 3] = 255;
          }
        }
      }
      ctx.putImageData(img, 0, 0);
      this.minimapCanvas = cv;
    }
  }

  /** Live POIs + baked tile for the HUD minimap. */
  getMinimapData(): {
    tile: HTMLCanvasElement | null; x: number; z: number; yaw: number;
    pois: { x: number; z: number; kind: 'ws' | 'spire' | 'rift' | 'skiff' | 'cave' }[];
    half: number;
  } {
    const pois: { x: number; z: number; kind: 'ws' | 'spire' | 'rift' | 'skiff' | 'cave' }[] = [];
    for (const w of this.world.waystones) {
      if (wildshiftProgress.data.waystones.includes(w.id) || w.id === 'ws-way-gh') pois.push({ x: w.pos.x, z: w.pos.z, kind: 'ws' });
    }
    for (const s of this.world.spires) {
      if (wildshiftProgress.data.regions[s.region] || s.activated) pois.push({ x: s.pos.x, z: s.pos.z, kind: 'spire' });
    }
    for (const r of this.world.rifts) {
      const cleared = wildshiftProgress.data.rifts[r.id];
      if (cleared) pois.push({ x: r.pos.x, z: r.pos.z, kind: 'rift' });
    }
    for (const s of this.world.skiffs) pois.push({ x: s.pos.x, z: s.pos.z, kind: 'skiff' });
    for (const c of this.world.caves) pois.push({ x: c.x, z: c.z, kind: 'cave' });
    return {
      tile: this.minimapCanvas,
      x: this.player.position.x, z: this.player.position.z,
      yaw: this.cameraCtrl.yaw, pois, half: MINIMAP_HALF,
    };
  }

  // ------------------------------------------------------------------ loop --

  update(dt: number): void {
    if (this.paused) return;
    this.time += dt;
    this.embedScanT -= dt;
    const { input, settings, camera, physics } = this.deps;

    // look
    const look = this.menuOpen ? { lookX: 0, lookY: 0 } : input.update(dt);
    if (!this.menuOpen) this.cameraCtrl.updateLook(look.lookX, look.lookY, dt, settings);
    this.updateAimAssist(input);

    // movement intent
    const p = this.player;
    const mv = this.menuOpen ? { x: 0, y: 0 } : input.moveVector();
    const m = this.move;
    m.x = mv.x;
    m.y = mv.y;
    m.jumpPressed = !this.menuOpen && input.wasPressed('jump');
    m.jumpHeld = !this.menuOpen && input.isDown('jump');
    m.dashPressed = !this.menuOpen && input.wasPressed('dash');
    m.dashHeld = !this.menuOpen && input.isDown('dash');
    m.slideHeld = !this.menuOpen && input.isDown('slide');
    m.magnetHeld = !this.menuOpen && p.alive && input.isDown('magnet');
    m.swingPressed = !this.menuOpen && input.wasPressed('swing');
    m.aim = !this.menuOpen && p.alive && input.isDown('altFire');

    if (p.alive && this.skiff) {
      // aboard a MAG-SKIFF — the skiff drives, the Wayfarer rides
      p.regenEnergy(dt);
    } else if (p.alive) {
      stepMovement(p, m, this.moveDeps, dt);
      this.updateGlide(dt);
      p.regenEnergy(dt);
      p.syncToPhysics();
      // out-of-world safety: respawn if somehow below terrain-30 or beyond bounds
      if (p.position.y < -30 || Math.abs(p.position.x) > 1300 || Math.abs(p.position.z) > 1300) {
        this.teleport(this.respawnPos.clone().add(_v.set(0, 3, 0)), 'RECOVERY');
      }
    }

    // stuck recovery: sustained move input with ~zero displacement means the
    // capsule is embedded in geometry — teleport to the last verified-safe spot
    // (NOT respawnPos, which may itself be the bad saved position)
    const wishActive = p.alive && !this.menuOpen && !this.skiff && !p.swingAnchor && !this.gliding
      && (Math.abs(m.x) > 0.1 || Math.abs(m.y) > 0.1);
    if (wishActive) {
      if (this.stuckTimer === 0) this.stuckAnchor.copy(p.position);
      this.stuckTimer += dt;
      if (p.position.distanceToSquared(this.stuckAnchor) > 0.25) {
        this.stuckTimer = 0;
        if (p.grounded && !this.isEmbedded(p.position)) {
          this.safePos.copy(p.position);
          this.respawnPos.copy(p.position);
        }
      } else if (this.stuckTimer > 2.5) {
        if (this.isEmbedded(p.position)) {
          this.stuckTimer = 0;
          const dest = this.isEmbedded(this.safePos) ? this.findClearSpot(this.safePos) : this.safePos;
          this.safePos.copy(dest);
          this.respawnPos.copy(dest);
          this.teleport(dest.clone().add(_v.set(0, 2.5, 0)), 'RECOVERY');
        } else {
          // just pressed against a wall — not embedded, keep waiting
          this.stuckTimer = 1.5;
        }
      }
    } else {
      this.stuckTimer = 0;
      // idle but embedded (e.g. a prop collider streamed in around a stationary
      // player) — recover without needing move input
      if (p.grounded && p.alive && Math.hypot(p.velocity.x, p.velocity.z) < 0.5) {
        this.idleEmbedTimer += dt;
        if (this.idleEmbedTimer > 2 && this.embedScanT <= 0) {
          this.embedScanT = 0.25;
          if (this.isEmbedded(p.position)) {
            this.idleEmbedTimer = 0;
            const dest = this.isEmbedded(this.safePos) ? this.findClearSpot(this.safePos) : this.safePos;
            this.safePos.copy(dest);
            this.respawnPos.copy(dest);
            this.teleport(dest.clone().add(_v.set(0, 2.5, 0)), 'RECOVERY');
          }
        }
      } else {
        this.idleEmbedTimer = 0;
      }
      if (p.grounded && Math.hypot(p.velocity.x, p.velocity.z) > 3 && this.embedScanT <= 0 && !this.isEmbedded(p.position)) {
        this.embedScanT = 0.25;
        this.safePos.copy(p.position);
        this.respawnPos.copy(p.position);
      }
    }

    // shoot
    this.shootCooldown = Math.max(0, this.shootCooldown - dt);
    if (!this.menuOpen && this.input.wasPressed('fire') && p.alive) this.tryShoot();

    // wildlife
    this.wildlife.update(dt, p.position, p.alive, this.isNight(), this.weather.windX, this.weather.windZ);
    // creature contact damage
    if (p.alive) {
      const dmg = this.wildlife.attackPlayer(dt);
      if (dmg > 0) {
        p.takeDamage(dmg, { attacker: null, weapon: 'WILDLIFE', amount: dmg });
      }
    }
    // player death → respawn at haven
    if (!p.alive) {
      p.respawnTimer -= dt;
      if (p.respawnTimer <= 0) {
        p.respawn({ pos: [this.respawnPos.x, this.respawnPos.y, this.respawnPos.z], yaw: 0, team: 'any' });
        this.cameraCtrl.snap(p, physics, settings);
        this.deps.onToast('THE WAYFARER RISES AGAIN', 'info');
      }
    }

    // world systems
    this.bakeMinimapStep();
    this.world.streamer.update(p.position.x, p.position.z, this.settings.wildDetail ?? 'full');
    if (this.skiff) this.updateSkiff(dt);
    this.updateUnderwater(dt);
    this.updateAtmosphere(dt);
    this.updateWeather(dt);
    this.updateRegion();
    this.updateInteractions(dt);

    // anchors pulse + rift spin + water shimmer
    const t = this.time;
    for (const m of this.world.anchorMeshes) {
      const s = 1 + Math.sin(t * 3 + m.position.x * 0.7) * 0.16;
      m.scale.setScalar(s);
      (m.material as THREE.MeshBasicMaterial).opacity = 0.7 + Math.sin(t * 3 + m.position.z) * 0.25;
    }
    for (const r of this.world.rifts) {
      r.mesh.rotation.z += dt * 0.8;
      r.ring.rotation.z -= dt * 1.1;
      const mat = r.mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.6 + Math.sin(t * 2.4 + r.pos.x) * 0.25;
    }
    for (const s of this.world.spires) {
      if (!s.activated) s.mesh.rotation.y += dt * 0.05;
    }

    // physics + visuals — fixed 60 Hz accumulator so the sim rate matches
    // real time at any display refresh rate (was: one step per rendered frame,
    // which ran physics at 2x on 120 Hz displays and 0.5x on 30 fps)
    this.physAccum += dt;
    let physSteps = 0;
    while (this.physAccum >= FIXED_DT && physSteps < 4) {
      physics.step();
      this.physAccum -= FIXED_DT;
      physSteps++;
    }
    if (this.physAccum > FIXED_DT * 3) this.physAccum = 0;
    this.cameraCtrl.update(dt, p, physics, settings, false);
    if (!this.skiff) p.hideOwnModel = this.cameraCtrl.isFirstPerson || this.cameraCtrl.blend > 0.72 || this.cameraCtrl.camDist < 1.7;
    p.updateVisuals(dt, false);
    this.effects.update(dt);
    this.lighting.update(dt, t);

    // save periodically
    this.saveTimer += dt;
    if (this.saveTimer > 12) {
      this.saveTimer = 0;
      this.persist();
    }
    wildshiftProgress.data.playTime += dt;
  }

  private persist(): void {
    const p = this.player;
    wildshiftProgress.data.lastPos = [Math.round(p.position.x * 10) / 10, Math.round(p.position.y * 10) / 10, Math.round(p.position.z * 10) / 10];
    wildshiftProgress.data.lastYaw = this.cameraCtrl.yaw;
    wildshiftProgress.save();
  }

  setPaused(v: boolean): void {
    this.paused = v;
  }
  setMenuOpen(v: boolean): void {
    this.menuOpen = v;
  }

  getHud(): WildHudState {
    const p = this.player;
    const t = this.timeOfDay;
    const hh = Math.floor(t * 24);
    const mm = Math.floor((t * 24 - hh) * 60);
    return {
      hp: Math.max(0, Math.ceil(p.health)),
      maxHp: p.maxHealth,
      energy: Math.round(p.energy),
      maxEnergy: 100,
      gliding: this.gliding,
      region: this.region.name,
      regionJp: this.region.nameJp,
      timeLabel: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
      isNight: this.isNight(),
      speed: Math.round(Math.hypot(p.velocity.x, p.velocity.z) * 3.6),
      underwater: this.underwater,
      aboard: !!this.skiff,
      swinging: !!p.swingAnchor,
      weather: this.weather.kind,
    };
  }

  get promptText(): string | null {
    return this.prompt;
  }

  /** Snapshot for the HUD world-map overlay. */
  getMapData(): { x: number; z: number; yaw: number; night: boolean; progress: WildshiftProgress } {
    return {
      x: this.player.position.x,
      z: this.player.position.z,
      yaw: this.cameraCtrl.yaw,
      night: this.isNight(),
      progress: wildshiftProgress.data,
    };
  }

  get isNightFlag(): boolean {
    return this.isNight();
  }

  dispose(): void {
    this.persist();
    this.wildlife.dispose();
    this.world.dispose();
    this.player.dispose(this.physics);
    this.effects.dispose();
    this.lighting.dispose();
    if (this.precip) {
      this.precip.geometry.dispose();
      (this.precip.material as THREE.Material).dispose();
    }
    this.skyMat.dispose();
    this.skyMesh.geometry.dispose();
    this.scene.clear();
  }
}

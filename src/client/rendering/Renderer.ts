import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { AfterimagePass } from 'three/examples/jsm/postprocessing/AfterimagePass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { N8AOPostPass } from 'n8ao';
import type { Settings } from '../../shared/types';
import { createEnvironmentMap, loadHdriEnvironment } from './Environment';

/**
 * WebGL renderer + post-processing with automatic performance scaling:
 *  - adaptive internal resolution: drops pixel ratio when frames run long, recovers when there is headroom
 *  - throttled directional shadow-map updates (the sun is static; only dynamic actors need fresh shadows)
 *  - cheaper pixel ratio for the animated menu backdrop
 *  - a redraw flag so frozen/paused screens only render on demand
 */
export class Renderer {
  renderer: THREE.WebGLRenderer;
  composer: EffectComposer;
  renderPass: RenderPass;
  bloomPass: UnrealBloomPass;
  private envMap: THREE.Texture;
  private afterimage: AfterimagePass;
  private gradePass: ShaderPass;
  private n8ao: N8AOPostPass | null = null;
  camera: THREE.PerspectiveCamera;
  scene: THREE.Scene;
  private settings: Settings;
  private width = 1;
  private height = 1;
  private currentBloom = true;
  private menuMode = false;
  private shadowsOn = true;
  private shadowEvery = 2;
  private frame = 0;
  private redrawRequested = true;

  // ---- adaptive resolution state
  /** Current multiplier applied on top of the user's resolution setting (1 = full, never below MIN_DYNAMIC_SCALE). */
  dynamicScale = 1;
  /** Set to false to pin dynamicScale (used by tests or when the user capped FPS). */
  adaptive = true;
  private adaptFrames = 0;
  private adaptTime = 0;
  private adaptCooldown = 0;
  private goodWindows = 0;
  private static readonly MIN_DYNAMIC_SCALE = 0.62;
  private static readonly MIN_DYNAMIC_SCALE_BOOST = 0.45;

  constructor(canvas: HTMLCanvasElement, settings: Settings, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    this.settings = settings;
    this.scene = scene;
    this.camera = camera;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: settings.quality !== 'low' && settings.quality !== 'boost',
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.setClearColor(0x050a12, 1);

    this.composer = new EffectComposer(this.renderer);
    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);
    // N8AO renders the scene itself (autoRenderBeauty) — it MUST sit before
    // bloom/afterimage or their output is discarded. When enabled, renderPass
    // is disabled so the scene is drawn once, not twice.
    try {
      this.n8ao = new N8AOPostPass(scene, camera, 1, 1);
      this.n8ao.configuration.aoRadius = 1.4;
      this.n8ao.configuration.distanceFalloff = 1;
      this.n8ao.configuration.intensity = 2.4;
      this.n8ao.configuration.halfRes = true;
      // screen-space radius keeps AO blobs a consistent size — a world-space
      // radius around the close-up viewmodel weapon was a big dark halo.
      this.n8ao.configuration.screenSpaceRadius = true;
      this.n8ao.enabled = false;
      this.composer.addPass(this.n8ao);
    } catch {
      this.n8ao = null;
    }
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.62, 0.5, 0.82);
    this.composer.addPass(this.bloomPass);
    this.afterimage = new AfterimagePass();
    this.afterimage.uniforms['damp'].value = 0.62;
    this.composer.addPass(this.afterimage);
    this.gradePass = new ShaderPass({
      uniforms: {
        tDiffuse: { value: null },
        uSaturation: { value: 1.06 },
        uContrast: { value: 1.045 },
        uVignette: { value: 0.32 },
        uWarm: { value: 0.03 },
        uTime: { value: 0 },
        uGrain: { value: 0.028 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform float uSaturation;
        uniform float uContrast;
        uniform float uVignette;
        uniform float uWarm;
        uniform float uTime;
        uniform float uGrain;
        varying vec2 vUv;
        float grainHash(vec2 p) {
          return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
        }
        void main() {
          vec4 c = texture2D(tDiffuse, vUv);
          float l = dot(c.rgb, vec3(0.299, 0.587, 0.114));
          c.rgb = mix(vec3(l), c.rgb, uSaturation);
          c.rgb = (c.rgb - 0.5) * uContrast + 0.5;
          // split-tone: shadows cool, highlights warm
          c.rgb += vec3(-uWarm, 0.0, uWarm) * (1.0 - smoothstep(0.0, 0.6, l));
          c.rgb += vec3(uWarm, uWarm * 0.4, -uWarm) * smoothstep(0.45, 1.0, l);
          float d = distance(vUv, vec2(0.5));
          c.rgb *= 1.0 - uVignette * smoothstep(0.38, 0.85, d);
          // animated film grain — kills banding, adds cinematic texture
          c.rgb += (grainHash(vUv * vec2(1920.0, 1080.0) + fract(uTime) * 61.7) - 0.5) * uGrain;
          gl_FragColor = c;
        }
      `,
    });
    this.composer.addPass(this.gradePass);
    this.composer.addPass(new OutputPass());

    // IBL environment: one PMREM bake shared by every scene this renderer draws.
    this.envMap = createEnvironmentMap(this.renderer);
    this.scene.environment = this.envMap;
    this.scene.environmentIntensity = 0.85;
    // upgrade to the photo HDRI when it arrives; procedural env stays as fallback
    void loadHdriEnvironment(this.renderer, 'assets/env/kloppenheim_06_1k.hdr').then((tex) => {
      if (!tex) return;
      tex.userData.hdri = true;
      this.envMap = tex;
      if (this.scene.environment === tex) return;
      const prev = this.scene.environment;
      this.scene.environment = tex;
      this.scene.environmentIntensity = 1.15; // real HDRI carries more energy
      if (prev && prev !== this.envMap) prev.dispose?.();
    });

    this.applySettings(settings);
    this.resize();
  }

  private dprCap(quality: Settings['quality']): number {
    if (quality === 'boost') return 0.8;
    if (quality === 'ultra') return 1.75;
    if (quality === 'high') return 1.5;
    if (quality === 'medium') return 1.25;
    return 1;
  }

  private minDynamicScale(): number {
    return this.settings.quality === 'boost' ? Renderer.MIN_DYNAMIC_SCALE_BOOST : Renderer.MIN_DYNAMIC_SCALE;
  }

  applySettings(s: Settings): void {
    this.settings = s;
    const quality = s.quality;
    const boost = quality === 'boost';
    const dprCap = this.dprCap(quality);
    // boost is the guaranteed-light tier: the resolution slider cannot exceed 80%.
    const resScale = boost ? Math.min(s.resolutionScale, 0.8) : s.resolutionScale;
    const baseDpr = Math.min(window.devicePixelRatio || 1, dprCap) * resScale;
    const scaled = baseDpr * this.dynamicScale;
    // Menu backdrop is decorative and blurred behind panels; never spend full HiDPI resolution on it.
    const menuDpr = Math.min(scaled, 1) * 0.9;
    const dpr = Math.max(0.5, this.menuMode ? menuDpr : scaled);
    this.renderer.setPixelRatio(dpr);
    this.shadowsOn = s.shadows && quality !== 'low' && !boost;
    this.renderer.shadowMap.enabled = this.shadowsOn;
    // NOTE: r187 removed PCFSoftShadowMap — PCFShadowMap is the soft path now.
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // Shadow re-render is a full scene pass — every-2-frames on ultra was a
    // periodic GPU spike. 30/20/15fps shadow refresh still reads as live.
    this.shadowEvery = quality === 'ultra' ? 2 : quality === 'high' ? 3 : 4;
    this.camera.fov = s.fov;
    // Tight far plane: fog hides everything past ~350 anyway, and a smaller
    // far/near ratio is the single biggest depth-precision win against
    // z-fighting on coplanar decals. The sky dome scales to fit (updateSky).
    this.camera.far = Math.max(boost ? 420 : 480, s.drawDistance);
    this.camera.updateProjectionMatrix();
    this.currentBloom = s.bloom && quality !== 'low' && !boost;
    this.bloomPass.enabled = this.currentBloom;
    this.bloomPass.strength = quality === 'ultra' ? 0.8 : quality === 'high' ? 0.66 : 0.52;
    this.bloomPass.radius = 0.45;
    this.bloomPass.threshold = 0.8;
    // IBL fill scales with quality — low/boost keep ambience cheap.
    this.scene.environmentIntensity =
      quality === 'ultra' ? 1.0 : quality === 'high' ? 0.9 : quality === 'medium' ? 0.75 : quality === 'boost' ? 0.4 : 0.55;
    // motion blur: afterimage pass only where the user enabled it and the
    // preset has headroom (skipped on low/boost to protect frame rate).
    this.afterimage.enabled = s.motionBlur && quality !== 'low' && quality !== 'boost';
    if (this.n8ao) this.n8ao.enabled = quality === 'ultra' || quality === 'high';
    // N8AO re-renders the scene itself — skip RenderPass or the scene draws twice.
    this.renderPass.enabled = !this.n8ao?.enabled;
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.resize();
    // Quality change resets adaptation so a new preset starts from the user's intended resolution.
    this.adaptFrames = 0;
    this.adaptTime = 0;
    this.goodWindows = 0;
    this.adaptCooldown = 1.5;
  }

  setScene(scene: THREE.Scene): void {
    this.scene = scene;
    this.renderPass.scene = scene;
    // N8AO caches scene/camera at construction — without rebinding it keeps
    // depth-rendering the old scene every frame (wrong AO blobs + wasted GPU).
    if (this.n8ao) {
      const n = this.n8ao as unknown as { scene: THREE.Scene; camera: THREE.Camera };
      n.scene = scene;
      n.camera = this.camera;
    }
    scene.environment = this.envMap;
    scene.environmentIntensity =
      this.settings.quality === 'ultra' ? 1.0 : this.settings.quality === 'high' ? 0.9 : this.settings.quality === 'medium' ? 0.75 : this.settings.quality === 'boost' ? 0.4 : 0.55;
    this.redrawRequested = true;
    this.renderer.shadowMap.needsUpdate = true;
  }

  /** Lower-cost rendering mode for the animated menu backdrop. */
  setMenuMode(on: boolean): void {
    if (this.menuMode === on) return;
    this.menuMode = on;
    this.applyDprOnly();
  }

  private applyDprOnly(): void {
    const s = this.settings;
    const dprCap = this.dprCap(s.quality);
    const resScale = s.quality === 'boost' ? Math.min(s.resolutionScale, 0.8) : s.resolutionScale;
    const baseDpr = Math.min(window.devicePixelRatio || 1, dprCap) * resScale;
    const scaled = baseDpr * this.dynamicScale;
    const menuDpr = Math.min(scaled, 1) * 0.9;
    const dpr = Math.max(0.5, this.menuMode ? menuDpr : scaled);
    this.renderer.setPixelRatio(dpr);
    this.composer.setPixelRatio(dpr);
    this.resize();
  }

  /**
   * Feed real frame timing (milliseconds since previous frame). Adapts the internal resolution in steps:
   * sustained frames slower than ~21 ms lower it, sustained sub-13 ms frames bring it back up.
   */
  noteFrameTime(ms: number): void {
    if (!this.adaptive || !(ms > 0) || ms > 250) return;
    if (this.adaptCooldown > 0) {
      this.adaptCooldown -= ms / 1000;
      return;
    }
    this.adaptTime += ms;
    this.adaptFrames++;
    if (this.adaptFrames < 40) return;
    const avg = this.adaptTime / this.adaptFrames;
    this.adaptFrames = 0;
    this.adaptTime = 0;
    let next = this.dynamicScale;
    const minScale = this.minDynamicScale();
    if (avg > 21 && this.dynamicScale > minScale) {
      next = Math.max(minScale, this.dynamicScale - (avg > 30 ? 0.14 : 0.08));
      this.goodWindows = 0;
    } else if (avg < 17 && this.dynamicScale < 1) {
      // <17ms ≈ 60fps headroom — recoverable on any ≥60Hz display. Requires
      // several consecutive good windows so borderline GPUs don't oscillate.
      this.goodWindows++;
      if (this.goodWindows >= 4) {
        next = Math.min(1, this.dynamicScale + 0.05);
        this.goodWindows = 0;
      }
    } else {
      this.goodWindows = 0;
    }
    if (Math.abs(next - this.dynamicScale) > 0.001) {
      this.dynamicScale = Math.round(next * 100) / 100;
      this.adaptCooldown = 2.0;
      this.applyDprOnly();
    }
  }

  /** True when the canvas must be redrawn (resize/settings/scene change) or simply consumed. */
  consumeRedraw(): boolean {
    const r = this.redrawRequested;
    this.redrawRequested = false;
    return r;
  }

  requestRedraw(): void {
    this.redrawRequested = true;
  }

  get pixelRatio(): number {
    return this.renderer.getPixelRatio();
  }

  resize(): void {
    const canvas = this.renderer.domElement;
    const parent = canvas.parentElement;
    this.width = parent?.clientWidth || window.innerWidth;
    this.height = parent?.clientHeight || window.innerHeight;
    this.camera.aspect = this.width / Math.max(1, this.height);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(this.width, this.height, false);
    this.composer.setSize(this.width, this.height);
    this.bloomPass.resolution.set(this.width, this.height);
    this.n8ao?.setSize(this.width, this.height);
    this.redrawRequested = true;
    this.renderer.shadowMap.needsUpdate = true;
  }

  render(): void {
    this.redrawRequested = false;
    // Shadow maps: refresh on the first frame, then every N frames (static sun, slow actors).
    if (this.shadowsOn) {
      const every = this.menuMode ? Math.max(this.shadowEvery, 3) : this.shadowEvery;
      if (this.frame % every === 0) this.renderer.shadowMap.needsUpdate = true;
    }
    this.frame++;
    this.gradePass.uniforms['uTime'].value = performance.now() / 1000;
    if (this.currentBloom) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.composer.dispose();
    this.renderer.dispose();
  }
}

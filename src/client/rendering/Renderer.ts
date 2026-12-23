import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { Settings } from '../../shared/types';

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
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.62, 0.5, 0.82);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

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
    const baseDpr = Math.min(window.devicePixelRatio || 1, dprCap) * s.resolutionScale;
    const scaled = baseDpr * this.dynamicScale;
    // Menu backdrop is decorative and blurred behind panels; never spend full HiDPI resolution on it.
    const menuDpr = Math.min(scaled, 1) * 0.9;
    const dpr = Math.max(0.5, this.menuMode ? menuDpr : scaled);
    this.renderer.setPixelRatio(dpr);
    this.shadowsOn = s.shadows && quality !== 'low' && !boost;
    this.renderer.shadowMap.enabled = this.shadowsOn;
    this.renderer.shadowMap.type = quality === 'ultra' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    this.shadowEvery = quality === 'ultra' ? 1 : quality === 'high' ? 2 : 3;
    this.camera.fov = s.fov;
    this.camera.far = Math.max(boost ? 420 : 620, s.drawDistance);
    this.camera.updateProjectionMatrix();
    this.currentBloom = s.bloom && quality !== 'low' && !boost;
    this.bloomPass.enabled = this.currentBloom;
    this.bloomPass.strength = quality === 'ultra' ? 0.8 : quality === 'high' ? 0.66 : 0.52;
    this.bloomPass.radius = 0.45;
    this.bloomPass.threshold = 0.8;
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
    const baseDpr = Math.min(window.devicePixelRatio || 1, dprCap) * s.resolutionScale;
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
    } else if (avg < 13 && this.dynamicScale < 1) {
      this.goodWindows++;
      if (this.goodWindows >= 3) {
        next = Math.min(1, this.dynamicScale + 0.06);
        this.goodWindows = 0;
      }
    } else {
      this.goodWindows = 0;
    }
    if (Math.abs(next - this.dynamicScale) > 0.001) {
      this.dynamicScale = Math.round(next * 100) / 100;
      this.adaptCooldown = 1.2;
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
    if (this.currentBloom) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.composer.dispose();
    this.renderer.dispose();
  }
}

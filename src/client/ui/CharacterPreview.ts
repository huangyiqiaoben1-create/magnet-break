// ---------------------------------------------------------------------------
// MAGNET BREAK — OPERATOR 3D character preview
//
// Singleton WebGL stage (same pattern as the armory weapon PreviewStage) that
// renders the player's actual PlayerModel — chassis colours, armory character
// style and equipped weapon — inside the OPERATOR profile card. Drag to orbit.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { PlayerModel, type AnimState } from '../player/PlayerModel';
import { TEAM_CYAN } from '../../shared/types';
import type { ProfileStore } from '../core/Storage';
import type { ArmoryStore } from '../armory/ArmoryStore';
import { weaponGlowColor } from '../../shared/armory';

const IDLE: AnimState = {
  speed: 0,
  grounded: true,
  vy: 0,
  sliding: false,
  aim: 0,
  pitch: 0,
  dead: false,
  firing: 0,
  reloading: 0,
  time: 0,
};

export class CharacterPreview {
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private model: PlayerModel | null = null;
  private raf = 0;
  private host: HTMLElement | null = null;
  private rotY = 0.5;
  private rotX = 0.12;
  private zoom = 3.1;
  private readonly zoomMin = 1.7;
  private readonly zoomMax = 5.2;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private pointers = new Map<number, { x: number; y: number }>();
  private pinchDist = 0;
  private elapsed = 0;
  private resizeTick = 0;

  mount(host: HTMLElement): void {
    this.host = host;
    host.innerHTML = '';
    if (!this.renderer) {
      try {
        this.init();
      } catch {
        host.appendChild(document.createElement('div'));
        return;
      }
    }
    const dom = this.renderer?.domElement;
    if (dom && !host.contains(dom)) host.appendChild(dom);
    this.resize();
    if (!this.raf) this.loop();
  }

  private init(): void {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(34, 1, 0.05, 30);
    this.camera.position.set(0, 1.35, 3.1);
    this.camera.lookAt(0, 1.0, 0);
    const key = new THREE.DirectionalLight(0xffffff, 2.6);
    key.position.set(2, 3.2, 2.4);
    this.scene.add(
      key,
      new THREE.AmbientLight(0x8899bb, 0.85),
      new THREE.HemisphereLight(0x334455, 0x0a0c12, 0.7),
    );
    const rim = new THREE.PointLight(0x2fe6ff, 40, 14, 2);
    rim.position.set(-2.4, 2.2, -2.2);
    this.scene.add(rim);
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(1.4, 36),
      new THREE.MeshBasicMaterial({ color: 0x0a1420, transparent: true, opacity: 0.55 }),
    );
    floor.rotation.x = -Math.PI / 2;
    this.scene.add(floor);

    const cv = this.renderer.domElement;
    cv.style.cssText = 'width:100%;height:100%;display:block;cursor:grab;touch-action:none';
    cv.addEventListener('pointerdown', (e) => {
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        this.pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
        this.dragging = false;
      } else {
        this.dragging = true;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
      }
      cv.setPointerCapture(e.pointerId);
    });
    const endPointer = (e: PointerEvent): void => {
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.pinchDist = 0;
      if (this.pointers.size === 0) this.dragging = false;
    };
    cv.addEventListener('pointerup', endPointer);
    cv.addEventListener('pointercancel', endPointer);
    cv.addEventListener('pointermove', (e) => {
      const prev = this.pointers.get(e.pointerId);
      if (prev) this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 2 && prev) {
        const [a, b] = [...this.pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (this.pinchDist > 0 && d > 0) {
          this.zoom = THREE.MathUtils.clamp(this.zoom * (this.pinchDist / d), this.zoomMin, this.zoomMax);
          this.applyCamera();
        }
        this.pinchDist = d;
        return;
      }
      if (!this.dragging) return;
      this.rotY += (e.clientX - this.lastX) * 0.014;
      this.rotX = THREE.MathUtils.clamp(this.rotX + (e.clientY - this.lastY) * 0.008, -0.15, 0.55);
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    });
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom = THREE.MathUtils.clamp(this.zoom * (1 + Math.sign(e.deltaY) * 0.09), this.zoomMin, this.zoomMax);
      this.applyCamera();
    }, { passive: false });
    cv.addEventListener('dblclick', () => {
      this.rotY = 0.5;
      this.rotX = 0.12;
      this.zoom = 3.1;
      this.applyCamera();
    });
  }

  private applyCamera(): void {
    if (!this.camera) return;
    const dist = this.zoom;
    this.camera.position.set(0, 1.35 + this.rotX * 1.6, dist);
    this.camera.lookAt(0, 1.0, 0);
  }

  /** Rebuild the model when profile colours / armory style / weapon change. */
  setOperator(profile: ProfileStore, armory: ArmoryStore | undefined): void {
    if (!this.scene) return;
    if (this.model) {
      this.scene.remove(this.model.root);
      this.model.dispose();
      this.model = null;
    }
    const d = profile.data;
    const model = new PlayerModel(TEAM_CYAN, d.secondaryColor);
    model.setAccent(d.primaryColor);
    const eq = armory?.equippedWeapon('assault');
    const weaponId = eq?.base ?? profile.loadout.primary;
    const accent = eq ? weaponGlowColor(eq) : d.secondaryColor;
    model.setWeapon(weaponId, accent);
    const ch = armory?.state.character;
    if (ch && (ch.helmet || ch.visor || ch.suitAccent || ch.backUnit)) {
      model.setCharacterStyle({ helmet: ch.helmet, visor: ch.visor, suitAccent: ch.suitAccent, backUnit: ch.backUnit });
    }
    this.model = model;
    this.scene.add(model.root);
  }

  /** Override the held weapon for arsenal previews (item chassis + model params). */
  setPreviewWeapon(id: import('../../shared/types').WeaponId, accent: number, model?: import('../../shared/arsenal').ArsenalModel | null): void {
    this.model?.setWeapon(id, accent, model ?? null);
  }

  private resize(): void {
    if (!this.host || !this.renderer) return;
    const w = this.host.clientWidth || 280;
    const h = this.host.clientHeight || 200;
    this.renderer.setSize(w, h, false);
    if (this.camera) {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
  }

  private loop = (): void => {
    this.raf = requestAnimationFrame(this.loop);
    if (!this.host || !this.host.isConnected) return;
    const dt = 1 / 60;
    this.elapsed += dt;
    if (this.model) {
      if (!this.dragging && this.pointers.size === 0) this.rotY += 0.004;
      this.model.root.rotation.y = this.rotY;
      IDLE.time = this.elapsed;
      this.model.update(dt, IDLE);
    }
    // The host is laid out after mount() — re-measure periodically.
    if ((this.resizeTick++ % 20) === 0) this.resize();
    if (this.camera && this.renderer && this.scene) this.renderer.render(this.scene, this.camera);
  };

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.model?.dispose();
    this.renderer?.dispose();
    this.renderer = null;
    this.scene = null;
    this.model = null;
    this.host = null;
  }
}

let charPreview: CharacterPreview | null = null;
export const getCharacterPreview = (): CharacterPreview => (charPreview ??= new CharacterPreview());

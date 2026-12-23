// ---------------------------------------------------------------------------
// ZERO CURRENT — stage preview renderer.
//
// Builds the REAL arena map offscreen (same buildMap pipeline the match uses),
// applies the stage's region atmosphere, and captures a single high-angle
// "photograph" used by the stage-select screen, detail briefing and the DEPLOY
// cinematic. Results are cached as JPEG data URLs per stage id.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import type { StoryStageDef } from '../../shared/story';
import { storyAtmo } from '../../shared/story';
import { buildMap } from '../maps/maps';
import { PhysicsWorld } from '../physics/PhysicsWorld';
import { createSky, createLighting } from '../rendering/Lighting';

const PREVIEW_W = 960;
const PREVIEW_H = 540;

export class StagePreviews {
  private static renderer: THREE.WebGLRenderer | null = null;
  private static physics: PhysicsWorld | null = null;
  private static cache = new Map<string, string>();
  private static inflight = new Map<string, Promise<string>>();
  private static warming = false;

  /** Lazily create the shared renderer + physics world. Safe to call repeatedly. */
  static async ensure(): Promise<void> {
    if (this.renderer && this.physics?.isReady) return;
    if (!this.physics) {
      const pw = new PhysicsWorld();
      await pw.init();
      this.physics = pw;
    }
    if (!this.renderer) {
      this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'low-power' });
      this.renderer.setSize(PREVIEW_W, PREVIEW_H, false);
      this.renderer.setPixelRatio(1);
      this.renderer.shadowMap.enabled = false;
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.05;
    }
  }

  /** Cached preview data URL, or undefined while it is still rendering. */
  static peek(stageId: string): string | undefined {
    return this.cache.get(stageId);
  }

  /** Render (or fetch cached) the stage preview. Always resolves to a data URL. */
  static async get(stage: StoryStageDef): Promise<string> {
    const hit = this.cache.get(stage.id);
    if (hit) return hit;
    const pending = this.inflight.get(stage.id);
    if (pending) return pending;
    const p = this.render(stage).then((url) => {
      this.cache.set(stage.id, url);
      this.inflight.delete(stage.id);
      return url;
    });
    this.inflight.set(stage.id, p);
    return p;
  }

  /** Background-warm every stage preview, one per animation frame. */
  static async warm(stages: StoryStageDef[]): Promise<void> {
    if (this.warming) return;
    this.warming = true;
    try {
      await this.ensure();
      for (const s of stages) {
        if (this.cache.has(s.id)) continue;
        // yield between builds so menu interaction stays responsive
        await new Promise((r) => requestAnimationFrame(() => r(undefined)));
        try {
          await this.get(s);
        } catch {
          /* single-stage failure must not kill the warm pass */
        }
      }
    } finally {
      this.warming = false;
    }
  }

  private static async render(stage: StoryStageDef): Promise<string> {
    await this.ensure();
    const renderer = this.renderer!;
    const physics = this.physics!;
    const scene = new THREE.Scene();
    physics.clearLevel();
    let built: ReturnType<typeof buildMap> | null = null;
    try {
      built = buildMap(stage.map, scene, physics);
      const mr = built.result;
      const at = storyAtmo(stage);
      const sunDir = new THREE.Vector3(mr.sunDir[0], mr.sunDir[1], mr.sunDir[2]);
      scene.fog = new THREE.FogExp2(at.fogColor, at.fogDensity);
      const sky = createSky(at.skyTop, at.skyBottom, sunDir, at.accentColor);
      scene.add(sky.mesh);
      const lighting = createLighting(scene, sunDir, mr.sunColor, at.ambientColor, at.accentColor, 'low');

      // camera: steep diagonal top-down ("斜め上") so the whole arena layout
      // reads at a glance — asymmetric azimuth for a scouting-photo feel
      const b = mr.bounds;
      const cx = (b.minX + b.maxX) / 2;
      const cz = (b.minZ + b.maxZ) / 2;
      const span = Math.max(b.maxX - b.minX, b.maxZ - b.minZ);
      const cam = new THREE.PerspectiveCamera(46, PREVIEW_W / PREVIEW_H, 0.5, 1600);
      const dist = span * 1.12;
      cam.position.set(cx + dist * 0.46, span * 0.92 + 20, cz + dist * 0.34);
      cam.lookAt(cx, 2, cz);
      scene.add(cam);

      renderer.render(scene, cam);
      const url = renderer.domElement.toDataURL('image/jpeg', 0.82);

      lighting.dispose();
      sky.material.dispose();
      sky.mesh.geometry.dispose();
      scene.remove(sky.mesh);
      return url;
    } finally {
      built?.dispose();
      physics.clearLevel();
      // dispose anything left in the scene (sky/lighting already handled)
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
      });
    }
  }
}

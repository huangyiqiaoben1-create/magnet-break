// ---------------------------------------------------------------------------
// MAGNET BREAK — STAGE CREATOR: StageEditor
//
// Standalone editor mode. Owns its own THREE.Scene + orbit camera; the Game
// shell renders editor.scene while mode === 'stage'. Pointer + keyboard:
//   LMB place/select/drag · RMB orbit · wheel zoom · MMB pan
//   G move · R rotate · [ ] scale · Del delete · Ctrl+D duplicate
//   Ctrl+Z / Ctrl+Y undo/redo · Ctrl+S save · Ctrl+Enter test · Esc back
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import type { CustomStageDefinition, CustomStagePlacement, RailPathDef, StageValidationResult, StageValidationIssue } from '../../shared/stage';
import { MAX_RAIL_PATHS, MAX_RAIL_POINTS, MAX_STAGE_PARTS, RAIL_TYPES, newPlacementId, newStageId, parseStage, placementsChecksum, STAGE_CATEGORIES, STAGE_SCHEMA_VERSION } from '../../shared/stage';
import { sampleRailPath, railPathPointAt } from '../../shared/railPath';
import { createRailPathVisual } from './RailPathVisuals';
import { PREFABS, PREFAB_MAP, prefabsByCategory, sanitizeParams, type PrefabDef } from './prefabs';
import { buildCustomStage, buildPlacementVisual, buildStageColliders, setPendingCustomStage } from './CustomMapBuilder';
import { StageStore } from './StageStore';
import { PhysicsWorld } from '../physics/PhysicsWorld';
import { createMaterialLib, type MaterialLib } from '../rendering/Materials';
import { createSky, createLighting, type SkyHandle, type LightingRig } from '../rendering/Lighting';

export interface StageEditorHooks {
  /** Start a real match on the current stage (sandbox/training). */
  onTestPlay(stage: CustomStageDefinition): void;
  /** Start a 1v1 bot battle on the current stage (AI pathing test). */
  onAiTest(stage: CustomStageDefinition): void;
  /** Return to menu / online lobby. */
  onExit(): void;
  /** Open the COMMUNITY MAP NETWORK overlay (browse/publish/download/remix). */
  onNetwork?(): void;
  toast(msg: string): void;
}

/** Editable stage fields covered by undo — everything the author can change
 *  in the editor. Identity/provenance/derived fields (id, revision,
 *  checksum, thumbnail, validation, origin) intentionally stay live. */
interface StageUndoData {
  name: string;
  description: string;
  bounds: CustomStageDefinition['bounds'];
  floorY: number;
  accent: number;
  skyTop?: number;
  skyBottom?: number;
  fogColor?: number;
  theme?: string;
  modes: string[];
  placements: CustomStagePlacement[];
  railPaths: RailPathDef[];
}

interface EditSnapshot {
  stage: StageUndoData;
}

interface EditState {
  stage: CustomStageDefinition;
  selected: Set<string>;
  activePrefab: string | null;
  undo: EditSnapshot[];
  redo: EditSnapshot[];
  dirty: boolean;
}

/** Blender-style modal transform (G/R/S): live-mutates placements from a
 *  base snapshot; confirm pushes ONE undo entry, cancel restores the base. */
interface TransformModal {
  kind: 'move' | 'rotate' | 'scale';
  base: EditSnapshot;
  positions: Map<string, [number, number, number]>;
  rots: Map<string, number>;
  scales: Map<string, [number, number, number]>;
  axis: 'x' | 'y' | 'z' | 'xy' | 'xz' | 'yz' | null;
  grab: THREE.Vector3 | null;
  startX: number;
  startY: number;
  numeric: string;
}

type EditorMode = 'select' | 'place' | 'move' | 'rotate' | 'scale' | 'rail';
const EDITOR_MODES: { id: EditorMode; label: string; key: string }[] = [
  { id: 'select', label: 'SEL', key: 'V' },
  { id: 'place', label: 'PLACE', key: 'B' },
  { id: 'move', label: 'MOVE', key: 'G' },
  { id: 'rotate', label: 'ROT', key: 'T' },
  { id: 'scale', label: 'SIZE', key: 'Y' },
  { id: 'rail', label: 'RAIL', key: 'L' },
];

const GHOST_OK = 0x4dffa8;
const GHOST_BAD = 0xff4d5e;
const GHOST_SEL = 0xffc94d;

// ---- prefab preview thumbnails (module-level cache, rendered once per session)
const previewCache = new Map<string, string>();
let previewRenderer: THREE.WebGLRenderer | null = null;
const previewCam = new THREE.PerspectiveCamera(38, 1, 0.05, 300);
const previewMats = createMaterialLib(0x2fe6ff);

function renderPrefabPreview(def: PrefabDef): string | null {
  const cached = previewCache.get(def.id);
  if (cached) return cached;
  try {
    if (!previewRenderer) {
      previewRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
      previewRenderer.setSize(96, 96, false);
      previewRenderer.setClearColor(0x000000, 0);
    }
    const g = new THREE.Group();
    const dummy: CustomStagePlacement = { id: 'pv', prefab: def.id, pos: [0, 0, 0], rotY: 0, scale: [1, 1, 1] };
    if (def.params) {
      dummy.params = {};
      for (const [k, s] of Object.entries(def.params)) dummy.params[k] = s.def;
    }
    if (def.skipVisual) {
      // magnetic/gimmick prefabs render their own mesh in-game — show a
      // footprint proxy so the palette still communicates size/type.
      const [w, h, d] = def.size;
      const proxy = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, d),
        new THREE.MeshStandardMaterial({ color: 0x8fb8ff, metalness: 0.7, roughness: 0.4, transparent: true, opacity: 0.8 }),
      );
      proxy.position.y = h / 2;
      g.add(proxy);
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(proxy.geometry),
        new THREE.LineBasicMaterial({ color: 0x2fe6ff, transparent: true, opacity: 0.9 }),
      );
      edges.position.copy(proxy.position);
      g.add(edges);
    } else {
      try { def.build(g, previewMats, dummy); } catch { /* ignore */ }
    }
    g.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(g);
    if (box.isEmpty()) return null;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const r = Math.max(0.35, sphere.radius);
    const dir = new THREE.Vector3(0.85, 0.6, 0.85).normalize();
    previewCam.position.copy(sphere.center).addScaledVector(dir, r * 2.7);
    previewCam.lookAt(sphere.center);
    previewCam.updateProjectionMatrix();
    previewRenderer.render(g, previewCam);
    const url = previewRenderer.domElement.toDataURL('image/png');
    previewCache.set(def.id, url);
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    return url;
  } catch {
    return null;
  }
}

export class StageEditor {
  readonly scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private canvas: HTMLCanvasElement;
  private uiRoot: HTMLElement;
  private physics = new PhysicsWorld();
  private levelRoot = new THREE.Group();
  /** placement id → live scene subtree (perObject build). Transforms update
   *  these matrices directly instead of rebuilding the whole stage. */
  private placementGroups = new Map<string, THREE.Object3D>();
  /** Set when transform data changed but colliders haven't been rebuilt yet —
   *  flushed once on drag/modal end via syncPhysics(). */
  private physicsDirty = false;
  private hooks: StageEditorHooks;
  private state!: EditState;
  private mats: MaterialLib = createMaterialLib(0x2fe6ff);
  private sky: SkyHandle | null = null;
  private lighting: LightingRig | null = null;
  private skyTime = 0;

  // autosave
  private autosaveTimer: ReturnType<typeof setTimeout> | null = null;
  private saving = false;
  private validationTimer: ReturnType<typeof setTimeout> | null = null;
  private lastValidationSig = '';
  private envUndoSnap: EditSnapshot | null = null;
  private nameUndoSnap: EditSnapshot | null = null;
  /** Serializes saves — a manual SAVE landing mid-autosave must not race
   *  IndexedDB writes (last-writer-wins could drop the newer revision). */
  private saveChain: Promise<boolean> = Promise.resolve(true);

  // camera rig
  private camTarget = new THREE.Vector3(0, 1, 0);
  private camYaw = Math.PI * 0.25;
  private camPitch = 0.9;
  private camDist = 34;

  // interaction
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private ghost: THREE.Group | null = null;
  private ghostRotY = 0;
  private lastGhostPoint: THREE.Vector3 | null = null;
  private ghostMat: THREE.MeshBasicMaterial;
  private selBox: THREE.Box3Helper | null = null;
  private drag: {
    kind: 'orbit' | 'pan' | 'move' | 'place' | 'rotate' | 'scale' | 'railpoint' | 'railpath' | 'marquee' | 'gizmo';
    startX: number; startY: number; moved: boolean;
    grab?: THREE.Vector3;
    undoPushed?: boolean;
    baseRot?: Map<string, number>;
    baseScale?: Map<string, [number, number, number]>;
    basePos?: Map<string, [number, number, number]>;
    gizmoAxis?: 'x' | 'y' | 'z';
    railPathId?: string;
    railPointIdx?: number;
    marquee?: { x0: number; y0: number; x1: number; y1: number; el: HTMLElement };
  } | null = null;
  /** Active touch/mouse pointers for pinch-zoom + two-finger pan. */
  private activePointers = new Map<number, { x: number; y: number }>();
  private pinch: { dist: number; midX: number; midY: number; camDist: number; target: THREE.Vector3 } | null = null;
  /** Previous-frame gamepad button states for edge detection. */
  private gpPrev: boolean[] = [];
  private keys = new Set<string>();
  private raf = 0;
  private disposed = false;
  private _nudgeDown = false;
  private el: Record<string, HTMLElement> = {};
  private statusEl!: HTMLElement;
  private issueListEl!: HTMLElement;
  private paletteEl!: HTMLElement;
  private propEl!: HTMLElement;
  private stageListEl!: HTMLElement;
  private view: 'editor' | 'library' = 'editor';
  private mode: EditorMode = 'select';
  private modeBtns: HTMLButtonElement[] = [];
  /** Currently selected rail path id (mutually exclusive with placement selection). */
  private selectedRailPath: string | null = null;
  /** In-progress rail path being drawn (RAIL mode). */
  private railDraft: {
    points: THREE.Vector3[];
    cursor: THREE.Vector3 | null;
    editingId: string | null;
    preview: THREE.Group | null;
  } | null = null;
  private _railEditBackup: RailPathDef | null = null;
  private railHandles: THREE.Group | null = null;
  /** Height used by Alt+click air placement in RAIL mode (null = uninitialized). */
  private airY: number | null = null;
  /** Sticky air-placement toggle (H key) — clicks drop points at airY without Alt. */
  private airPlaceMode = false;
  /** Last pointer position (client px) — paste drops the clipboard centroid here. */
  private lastMouseX = 0;
  private lastMouseY = 0;
  private lastMouseSet = false;
  /** Vertical guide + height label shown while aiming an air point. */
  private airGuide: THREE.Group | null = null;

  // ---- Blender-style workflow overhaul -------------------------------------
  /** Master snap toggle (Shift+Tab). */
  private snapEnabled = true;
  /** Viewport helper visibility — persisted per user, applied without rebuild. */
  private viewToggles = { grid: true, bounds: true, rails: true };
  /** X-ray: non-selected placements render translucent so dense stages stay
   *  selectable. Session + localStorage persisted; materials are cloned per
   *  mesh and cached in userData so toggling never leaks or rebuilds. */
  private xrayMode = false;
  /** BEGINNER hides advanced chrome (snap bar, view gizmo, outliner); PRO
   *  shows everything. Persisted — the core place/select/save flow is
   *  identical in both modes. */
  private uiMode: 'beginner' | 'pro' = 'pro';
  /** Collection names hidden via the outliner — a view pref, not stage data. */
  private hiddenCollections = new Set<string>();
  /** Grid step for move/place snapping. */
  private gridSize = 0.5;
  /** Rotation snap step in degrees (0 = FREE). */
  private snapDeg = 15;
  /** Orthographic projection toggle (numpad 5). */
  private ortho = false;
  private orthoCam: THREE.OrthographicCamera | null = null;
  /** Active modal transform (G/R/S) — null when idle. */
  private modal: TransformModal | null = null;
  private modalEl: HTMLElement | null = null;
  private modalPointer = { x: 0, y: 0 };
  private hintEl: HTMLElement | null = null;
  private outlinerListEl: HTMLElement | null = null;
  private outlinerSearchEl: HTMLInputElement | null = null;
  private snapBtnEl: HTMLElement | null = null;
  private gridSelEl: HTMLSelectElement | null = null;
  private angSelEl: HTMLSelectElement | null = null;
  private viewGizmoEl: HTMLElement | null = null;
  private gizmoDrag: { lastX: number; lastY: number } | null = null;
  private leftPanelEl: HTMLElement | null = null;
  private rightPanelEl: HTMLElement | null = null;
  private panelToggles: HTMLElement | null = null;
  private panelWidths = { left: 230, right: 250 };
  private panelHandles: HTMLElement[] = [];
  private panelOpen = { left: false, right: false };
  /** World-space translate gizmo (X/Y/Z arrows) shown over the selection. */
  private translateGizmo: THREE.Group | null = null;
  /** In-progress gizmo-arrow drag (axis-constrained move, commit on release). */
  private gizmoDragState: {
    axis: 'x' | 'y' | 'z';
    grab: THREE.Vector3;
    base: Map<string, [number, number, number]>;
    undoPushed: boolean;
  } | null = null;

  constructor(renderer: THREE.WebGLRenderer, canvas: HTMLCanvasElement, uiRoot: HTMLElement, hooks: StageEditorHooks) {
    this.renderer = renderer;
    this.canvas = canvas;
    this.uiRoot = uiRoot;
    this.hooks = hooks;
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 900);
    try {
      const saved = JSON.parse(localStorage.getItem('mb.se.view') ?? 'null');
      if (saved && typeof saved === 'object') {
        for (const k of ['grid', 'bounds', 'rails'] as const) {
          if (typeof saved[k] === 'boolean') this.viewToggles[k] = saved[k];
        }
      }
      const hc = JSON.parse(localStorage.getItem('mb.se.collhide') ?? '[]');
      if (Array.isArray(hc)) for (const n of hc) if (typeof n === 'string') this.hiddenCollections.add(n);
      const pw = JSON.parse(localStorage.getItem('mb.se.panels') ?? 'null');
      if (pw && typeof pw === 'object') {
        if (typeof pw.left === 'number') this.panelWidths.left = Math.min(480, Math.max(140, pw.left));
        if (typeof pw.right === 'number') this.panelWidths.right = Math.min(480, Math.max(140, pw.right));
      }
      const vb = JSON.parse(localStorage.getItem('mb.se.vbmarks') ?? 'null');
      if (vb && typeof vb === 'object') {
        for (const [k, v] of Object.entries(vb)) {
          const n = Number(k);
          const s = v as { yaw?: number; pitch?: number; dist?: number; t?: number[]; ortho?: boolean };
          if (n >= 1 && n <= 8 && typeof s.yaw === 'number' && Array.isArray(s.t)) {
            this.viewBookmarks.set(n, { yaw: s.yaw, pitch: s.pitch ?? 0.9, dist: s.dist ?? 34, t: s.t, ortho: !!s.ortho });
          }
        }
      }
      const rc = JSON.parse(localStorage.getItem('mb.se.recent') ?? 'null');
      if (Array.isArray(rc)) this.recentPrefabs = rc.filter((x): x is string => typeof x === 'string').slice(0, 8);
      this.xrayMode = localStorage.getItem('mb.se.xray') === '1';
      if (localStorage.getItem('mb.se.uimode') === 'beginner') this.uiMode = 'beginner';
    } catch { /* corrupt prefs must not break the editor */ }
    this.ghostMat = new THREE.MeshBasicMaterial({ color: GHOST_OK, transparent: true, opacity: 0.45, depthWrite: false });
    this.scene.add(this.levelRoot);
    this.scene.background = new THREE.Color(0x05070d);
    // state must exist before buildDom() — the palette reads activePrefab.
    this.state = {
      stage: this.blankStage(),
      selected: new Set(),
      activePrefab: null,
      undo: [],
      redo: [],
      dirty: false,
    };
    this.buildDom();
    this.bindInput();
    this.applyUiMode();
    this.resize();
    this.physicsReady = this.initPhysics().catch(() => { /* physics optional — editor still works */ });
  }

  // ============================== DOM ==========================================

  private buildDom(): void {
    const root = document.createElement('div');
    root.className = 'stage-editor';
    root.style.cssText = 'position:absolute;inset:0;pointer-events:none;font-family:Orbitron,monospace;';
    root.innerHTML = `
      <div class="se-top" style="position:absolute;top:0;left:0;right:0;display:flex;align-items:center;gap:10px;padding:10px 14px;background:linear-gradient(180deg,rgba(4,8,18,.92),rgba(4,8,18,0));pointer-events:auto;">
        <div style="font-size:15px;letter-spacing:3px;color:#e8f4ff;text-shadow:0 0 12px rgba(47,230,255,.8);">STAGE CREATOR</div>
        <input class="se-name" maxlength="60" style="background:rgba(10,16,32,.8);border:1px solid rgba(47,230,255,.35);color:#e8f4ff;padding:6px 10px;font-family:inherit;font-size:12px;letter-spacing:1px;width:220px;outline:none;"/>
        <div class="se-count" style="font-size:11px;color:#9fb4cc;letter-spacing:1px;"></div>
        <div style="flex:1"></div>
        <button class="se-btn se-edit" style="${btnCss};border-color:rgba(180,107,255,.55);color:#c9a2ff;" title="Command menu (F3)">EDIT</button>
        <button class="se-btn se-undo" style="${btnCss}" title="Undo (Ctrl+Z)">↶</button>
        <button class="se-btn se-redo" style="${btnCss}" title="Redo (Ctrl+Shift+Z)">↷</button>
        <button class="se-btn se-lib" style="${btnCss}">LIBRARY</button>
        <button class="se-btn se-net" style="${btnCss};border-color:rgba(47,230,255,.6);color:#7fd8ff;">NETWORK</button>
        <button class="se-btn se-test" style="${btnCss};border-color:rgba(77,255,168,.6);color:#4dffa8;">TEST PLAY</button>
        <button class="se-btn se-aitest" style="${btnCss};border-color:rgba(180,107,255,.6);color:#b46bff;">AI TEST</button>
        <button class="se-btn se-save" style="${btnCss};border-color:rgba(255,201,77,.6);color:#ffc94d;">SAVE</button>
        <button class="se-btn se-back" style="${btnCss};border-color:rgba(255,77,94,.5);color:#ff8d9a;">BACK</button>
      </div>
      <div class="se-left" style="position:absolute;left:0;top:52px;bottom:8px;width:230px;pointer-events:auto;background:rgba(5,9,20,.82);border-right:1px solid rgba(47,230,255,.18);display:flex;flex-direction:column;">
        <div class="se-modes" style="display:flex;gap:4px;padding:8px 8px 0;flex-wrap:wrap;"></div>
        <div class="se-snapbar" style="display:flex;gap:4px;padding:6px 8px;align-items:center;border-bottom:1px solid rgba(47,230,255,.12);"></div>
        <div class="se-pal-search" style="padding:6px 8px;border-bottom:1px solid rgba(47,230,255,.12);">
          <input class="se-pal-q" placeholder="SEARCH PARTS…" style="width:100%;box-sizing:border-box;background:rgba(10,16,32,.8);border:1px solid rgba(47,230,255,.3);color:#e8f4ff;padding:5px 8px;font-family:inherit;font-size:10px;letter-spacing:1px;outline:none;"/>
        </div>
        <div class="se-pal" style="flex:1;overflow-y:auto;padding:8px;"></div>
        <div class="se-prop" style="border-top:1px solid rgba(47,230,255,.18);padding:8px;max-height:38%;overflow-y:auto;"></div>
      </div>
      <div class="se-right" style="position:absolute;right:0;top:52px;width:250px;bottom:8px;pointer-events:auto;background:rgba(5,9,20,.82);border-left:1px solid rgba(47,230,255,.18);display:flex;flex-direction:column;">
        <div class="se-out-head" style="display:flex;align-items:center;gap:6px;padding:8px 8px 4px;">
          <span class="se-out-title" style="font-size:10px;letter-spacing:2px;color:#7d93ad;flex:1;">OUTLINER</span>
          <span class="se-selcount" style="font-size:9px;color:#ffc94d;letter-spacing:1px;"></span>
          <input class="se-out-search" placeholder="filter" style="width:90px;background:rgba(10,16,32,.8);border:1px solid rgba(47,230,255,.25);color:#e8f4ff;padding:3px 6px;font-size:10px;font-family:inherit;outline:none;"/>
        </div>
        <div class="se-out-list" style="max-height:32%;overflow-y:auto;padding:0 4px 6px;border-bottom:1px solid rgba(47,230,255,.12);"></div>
        <div style="padding:8px;font-size:10px;letter-spacing:2px;color:#7d93ad;">VALIDATION</div>
        <div class="se-status" style="padding:0 8px 6px;font-size:11px;color:#9fb4cc;"></div>
        <div class="se-issues" style="flex:1;overflow-y:auto;padding:0 8px 8px;font-size:10px;color:#c8d8ec;"></div>
      </div>
      <div class="se-hint" style="position:absolute;bottom:10px;left:50%;transform:translateX(-50%);font-size:10px;letter-spacing:1px;color:#7d93ad;background:rgba(5,9,20,.7);padding:5px 12px;border:1px solid rgba(47,230,255,.15);pointer-events:none;">
        1-6 / V-B-G-T-Y-L mode · WASD pan cam (Shift fast) · PLACE: click drop · RAIL: click=point · ALT+click/H=air point (Q/E or PgUp/PgDn height) · ENTER/RMB=done · ESC=cancel · SEL: click select · SHIFT+drag = box select · MOVE/ROT/SIZE: drag transform · RMB orbit · MMB pan · wheel zoom · drag snap 0.5 (Shift 0.25 / Alt free) · auto-save · Del delete · Ctrl+Z/Y undo · Ctrl+S save · Ctrl+Enter test · G/R/S modal transform · A select all · H hide · F3 commands · numpad 1/3/7 views · numpad5 ortho · numpad. frame
      </div>
      <div class="se-modal" style="display:none;position:absolute;top:64px;left:50%;transform:translateX(-50%);font-size:11px;letter-spacing:1px;color:#e8f4ff;background:rgba(5,9,20,.85);padding:6px 14px;border:1px solid rgba(47,230,255,.5);pointer-events:none;z-index:6;"></div>
      <div class="se-viewgizmo" style="position:absolute;right:270px;bottom:34px;width:96px;height:96px;pointer-events:auto;z-index:5;">
        <svg width="96" height="96" viewBox="0 0 96 96" style="overflow:visible;">
          <g class="vg-axes" style="transform-origin:48px 48px;">
            <line class="vg-x" x1="48" y1="48" x2="78" y2="62" stroke="#ff5470" stroke-width="3"/>
            <line class="vg-y" x1="48" y1="48" x2="48" y2="16" stroke="#33dd88" stroke-width="3"/>
            <line class="vg-z" x1="48" y1="48" x2="22" y2="34" stroke="#4da6ff" stroke-width="3"/>
            <text class="vg-xl" x="80" y="66" fill="#ff5470" font-size="10" font-family="monospace">X</text>
            <text class="vg-yl" x="48" y="12" fill="#33dd88" font-size="10" font-family="monospace" text-anchor="middle">Y</text>
            <text class="vg-zl" x="18" y="30" fill="#4da6ff" font-size="10" font-family="monospace">Z</text>
          </g>
        </svg>
      </div>
      <div class="se-cmd" style="display:none;position:absolute;top:70px;left:50%;transform:translateX(-50%);width:420px;max-width:90%;background:rgba(5,9,20,.96);border:1px solid rgba(47,230,255,.5);pointer-events:auto;z-index:8;">
        <input class="se-cmd-in" placeholder="Type a command…" style="width:100%;box-sizing:border-box;background:transparent;border:none;border-bottom:1px solid rgba(47,230,255,.25);color:#e8f4ff;padding:9px 12px;font-family:inherit;font-size:12px;letter-spacing:1px;outline:none;"/>
        <div class="se-cmd-list" style="max-height:300px;overflow-y:auto;padding:4px 0;"></div>
      </div>
      <div class="se-ptoggles" style="position:absolute;left:0;right:0;top:50%;transform:translateY(-50%);display:none;justify-content:space-between;pointer-events:none;z-index:4;">
        <button class="se-ptog se-ptog-l" title="Toggle asset panel" style="pointer-events:auto;width:26px;height:56px;background:rgba(5,9,20,.7);border:1px solid rgba(47,230,255,.35);border-left:none;color:#7fd8ff;font-size:12px;cursor:pointer;">‹</button>
        <button class="se-ptog se-ptog-r" title="Toggle outliner panel" style="pointer-events:auto;width:26px;height:56px;background:rgba(5,9,20,.7);border:1px solid rgba(47,230,255,.35);border-right:none;color:#7fd8ff;font-size:12px;cursor:pointer;">›</button>
      </div>
      <div class="se-library" style="display:none;position:absolute;inset:52px 0 0 0;pointer-events:auto;background:rgba(3,6,14,.94);overflow-y:auto;padding:16px;"></div>
    `;
    this.uiRoot.appendChild(root);
    this.el = {
      name: root.querySelector('.se-name') as HTMLInputElement,
      count: root.querySelector('.se-count') as HTMLElement,
      pal: root.querySelector('.se-pal') as HTMLElement,
      prop: root.querySelector('.se-prop') as HTMLElement,
      status: root.querySelector('.se-status') as HTMLElement,
      issues: root.querySelector('.se-issues') as HTMLElement,
      lib: root.querySelector('.se-library') as HTMLElement,
      libBtn: root.querySelector('.se-lib') as HTMLButtonElement,
    };
    this.statusEl = this.el.status;
    this.issueListEl = this.el.issues;
    this.paletteEl = this.el.pal;
    this.propEl = this.el.prop;
    this.stageListEl = this.el.lib;
    this.hintEl = root.querySelector('.se-hint') as HTMLElement;
    this.modalEl = root.querySelector('.se-modal') as HTMLElement;
    this.viewGizmoEl = root.querySelector('.se-viewgizmo') as HTMLElement;
    this.outlinerListEl = root.querySelector('.se-out-list') as HTMLElement;
    this.outlinerSearchEl = root.querySelector('.se-out-search') as HTMLInputElement;
    this.outlinerSearchEl.addEventListener('input', () => this.refreshOutliner());
    this.leftPanelEl = root.querySelector('.se-left') as HTMLElement;
    this.rightPanelEl = root.querySelector('.se-right') as HTMLElement;
    this.panelToggles = root.querySelector('.se-ptoggles') as HTMLElement;
    root.querySelector('.se-ptog-l')!.addEventListener('click', () => this.togglePanel('left'));
    root.querySelector('.se-ptog-r')!.addEventListener('click', () => this.togglePanel('right'));
    this.buildPanelResizeHandles(root);
    this.applyViewportLayout();
    this.buildSnapBar(root.querySelector('.se-snapbar') as HTMLElement);
    this.buildViewGizmo(root.querySelector('.se-viewgizmo') as HTMLElement);
    root.querySelector('.se-edit')!.addEventListener('click', () => this.openPalette());
    root.querySelector('.se-undo')!.addEventListener('click', () => this.undo());
    root.querySelector('.se-redo')!.addEventListener('click', () => this.redo());
    this.el.name.addEventListener('focus', () => { this.nameUndoSnap = this.takeSnapshot(); });
    this.el.name.addEventListener('input', () => {
      this.state.stage.name = (this.el.name as HTMLInputElement).value || 'UNTITLED STAGE';
      this.markDirty();
    });
    this.el.name.addEventListener('change', () => {
      if (this.nameUndoSnap) { this.pushUndoBase(this.nameUndoSnap); this.nameUndoSnap = null; }
    });
    root.querySelector('.se-net')!.addEventListener('click', () => this.hooks.onNetwork?.());
    root.querySelector('.se-test')!.addEventListener('click', () => this.testPlay());
    root.querySelector('.se-aitest')!.addEventListener('click', () => this.aiTest());
    root.querySelector('.se-save')!.addEventListener('click', () => void this.save());
    root.querySelector('.se-back')!.addEventListener('click', () => this.hooks.onExit());
    this.el.libBtn.addEventListener('click', () => this.toggleLibrary());
    // mode switcher
    const modeWrap = root.querySelector('.se-modes') as HTMLElement;
    this.modeBtns = [];
    for (const m of EDITOR_MODES) {
      const b = document.createElement('button');
      b.textContent = `${m.label} ${m.key}`;
      b.dataset.mode = m.id;
      b.style.cssText = `flex:1;padding:5px 2px;font-size:9px;letter-spacing:1px;font-family:inherit;cursor:pointer;background:rgba(14,22,42,.85);border:1px solid rgba(90,120,160,.35);color:#7d93ad;`;
      b.title = `${m.label} mode (${m.key})`;
      b.addEventListener('click', () => this.setMode(m.id));
      modeWrap.appendChild(b);
      this.modeBtns.push(b);
    }
    this.refreshModeButtons();
    const palQ = root.querySelector('.se-pal-q') as HTMLInputElement;
    palQ.addEventListener('input', () => { this.paletteQuery = palQ.value; this.buildPalette(); });
    this.buildPalette();
  }

  private paletteQuery = '';

  private refreshModeButtons(): void {
    for (const b of this.modeBtns) {
      const active = b.dataset.mode === this.mode;
      b.style.background = active ? 'rgba(47,230,255,.2)' : 'rgba(14,22,42,.85)';
      b.style.borderColor = active ? 'rgba(47,230,255,.8)' : 'rgba(90,120,160,.35)';
      b.style.color = active ? '#e8f4ff' : '#7d93ad';
    }
  }

  private setMode(m: EditorMode): void {
    if (m === 'place') {
      if (!this.state.activePrefab) { this.hooks.toast('PICK A PART FROM THE PALETTE FIRST'); return; }
      this.mode = 'place';
    } else {
      this.mode = m;
      if (this.state.activePrefab) this.clearPrefab();
    }
    if (m !== 'rail' && this.railDraft) this.cancelRailDraft();
    if (m !== 'rail' && this.airGuide) this.airGuide.visible = false;
    this.refreshModeButtons();
    this.setHint(this.modeHint());
  }

  private buildPalette(): void {
    this.paletteEl.innerHTML = '';
    this.previewQueue = [];
    const q = this.paletteQuery.trim().toLowerCase();
    const match = (d: PrefabDef): boolean =>
      !q || d.name.toLowerCase().includes(q) || d.id.toLowerCase().includes(q) || (d.desc ?? '').toLowerCase().includes(q);
    // RECENT section first — most recently placed prefabs, deduped below
    const recentIds = this.recentPrefabs.filter((id) => PREFAB_MAP.has(id) && match(PREFAB_MAP.get(id)!));
    const shown = new Set<string>();
    if (recentIds.length) {
      const head = document.createElement('div');
      head.style.cssText = 'font-size:9px;letter-spacing:2px;color:#4dffa8;margin:8px 0 4px;';
      head.textContent = 'RECENT';
      this.paletteEl.appendChild(head);
      for (const id of recentIds) { shown.add(id); this.paletteEl.appendChild(this.paletteButton(PREFAB_MAP.get(id)!)); }
    }
    for (const cat of STAGE_CATEGORIES) {
      const defs = prefabsByCategory(cat.id).filter((d) => match(d) && !shown.has(d.id));
      if (!defs.length) continue;
      const head = document.createElement('div');
      head.style.cssText = 'font-size:9px;letter-spacing:2px;color:#5f7792;margin:8px 0 4px;';
      head.textContent = cat.label;
      this.paletteEl.appendChild(head);
      for (const def of defs) this.paletteEl.appendChild(this.paletteButton(def));
    }
    this.processPreviewQueue();
  }

  private paletteButton(def: PrefabDef): HTMLElement {
    const active = this.state.activePrefab === def.id;
    const b = document.createElement('button');
    b.style.cssText = `display:flex;align-items:center;gap:8px;width:100%;text-align:left;margin:2px 0;padding:4px 6px;font-size:10px;letter-spacing:1px;font-family:inherit;cursor:pointer;background:${active ? 'rgba(47,230,255,.18)' : 'rgba(14,22,42,.7)'};border:1px solid ${active ? 'rgba(47,230,255,.7)' : 'rgba(90,120,160,.25)'};color:#c8d8ec;`;
    const img = document.createElement('img');
    img.dataset.pv = def.id;
    img.style.cssText = 'width:44px;height:44px;object-fit:contain;background:rgba(8,14,28,.8);flex-shrink:0;';
    img.alt = '';
    const cached = previewCache.get(def.id);
    if (cached) img.src = cached;
    const label = document.createElement('span');
    label.style.cssText = 'flex:1;line-height:1.25;';
    label.textContent = def.name;
    b.appendChild(img);
    b.appendChild(label);
    b.title = def.desc;
    // drag a palette card onto the viewport to drop it at the cursor
    b.draggable = true;
    b.addEventListener('dragstart', (ev) => {
      ev.dataTransfer?.setData('text/plain', def.id);
      if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'copy';
    });
    b.addEventListener('click', () => this.pickPrefab(def.id));
    if (!previewCache.has(def.id)) this.previewQueue.push(def);
    return b;
  }

  /** Most-recently-used prefab ids (localStorage, max 8) for the palette. */
  private recentPrefabs: string[] = [];
  private notePrefabUsed(id: string): void {
    this.recentPrefabs = [id, ...this.recentPrefabs.filter((r) => r !== id)].slice(0, 8);
    try { localStorage.setItem('mb.se.recent', JSON.stringify(this.recentPrefabs)); } catch { /* private mode */ }
  }

  private previewQueue: PrefabDef[] = [];
  private previewBusy = false;

  /** Render queued prefab thumbnails in small batches so the UI stays responsive. */
  private processPreviewQueue(): void {
    if (this.previewBusy || !this.previewQueue.length) return;
    this.previewBusy = true;
    const batch = this.previewQueue.splice(0, 6);
    for (const def of batch) {
      const url = renderPrefabPreview(def);
      if (url) {
        const img = this.paletteEl.querySelector<HTMLImageElement>(`img[data-pv="${def.id}"]`);
        if (img) img.src = url;
      }
    }
    this.previewBusy = false;
    if (this.previewQueue.length) window.setTimeout(() => this.processPreviewQueue(), 12);
  }

  private pickPrefab(id: string | null): void {
    if (id === this.state.activePrefab) return;
    this.state.activePrefab = id;
    this.ghostRotY = 0;
    if (id) this.mode = 'place';
    else if (this.mode === 'place') this.mode = 'select';
    this.refreshModeButtons();
    this.buildPalette();
    this.refreshGhost();
  }

  private clearPrefab(): void {
    this.state.activePrefab = null;
    this.ghostRotY = 0;
    if (this.mode === 'place') this.mode = 'select';
    this.refreshModeButtons();
    this.buildPalette();
    this.refreshGhost();
  }

  // ============================== lifecycle ====================================

  private async initPhysics(): Promise<void> {
    await this.physics.init();
  }

  /** Resolves once Rapier is up — rebuildLevel must wait for it or every
   *  collider creation throws and the editor loses ALL object raycasts. */
  private physicsReady: Promise<void> = Promise.resolve();

  /** Load a stage into the editor (new or existing). */
  async open(stage?: CustomStageDefinition | null): Promise<void> {
    this.state = {
      stage: stage ? JSON.parse(JSON.stringify(stage)) : this.blankStage(),
      selected: new Set(),
      activePrefab: null,
      undo: [],
      redo: [],
      dirty: false,
    };
    this.state.stage.railPaths = this.state.stage.railPaths ?? [];
    this.selectedRailPath = null;
    this.cancelRailDraft();
    this.state.stage.modes = this.state.stage.modes.length ? this.state.stage.modes : ['tdm', 'tdm4', 'tdm8', 'tdm12', 'tdm16'];
    (this.el.name as HTMLInputElement).value = this.state.stage.name;
    this.view = 'editor';
    this.el.lib.style.display = 'none';
    // colliders are built inside rebuildLevel — wait for Rapier or every
    // addStaticBox throws and object-surface raycasts silently die
    await this.physicsReady;
    this.refreshAll();
  }

  private blankStage(): CustomStageDefinition {
    return {
      id: newStageId(), schemaVersion: STAGE_SCHEMA_VERSION,
      name: 'UNTITLED STAGE', description: '', author: 'YOU',
      createdAt: Date.now(), updatedAt: Date.now(), revision: 1,
      bounds: { minX: -44, maxX: 44, minZ: -44, maxZ: 44 }, floorY: 0,
      accent: 0x2fe6ff, modes: [], placements: [],
    };
  }

  /** Rebuild physics colliders + static meshes for current placements. */
  private rebuildLevel(): void {
    this.physics.clearLevel();
    // dispose old level resources: geometries are always per-build clones,
    // materials only when they aren't shared MaterialLib instances
    this.levelRoot.traverse((o) => {
      const m = o as THREE.Mesh;
      const isGeo = m.isMesh || (m as unknown as THREE.LineSegments).isLineSegments;
      if (!isGeo) return;
      m.geometry?.dispose?.();
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) {
        if (mat && !(mat.userData as { mbShared?: boolean })?.mbShared) mat.dispose();
      }
    });
    this.levelRoot.clear();
    this.setupEnvironment();
    // buildCustomStage adds its MapBuilder root inside levelRoot; we do NOT
    // call builder.dispose() because that would wipe the physics colliders
    // the validator raycasts against.
    const out = buildCustomStage(this.state.stage, this.levelRoot as unknown as THREE.Scene, this.physics, { perObject: true });
    this.placementGroups = out.objectGroups ?? new Map();
    this.addSkipVisualProxies();
    for (const pl of this.state.stage.placements) {
      const g = this.placementGroups.get(pl.id);
      if (g) g.visible = !this.collectionHidden(pl);
    }
    if (!this.viewToggles.rails) {
      this.levelRoot.traverse((o) => { if (o.userData.seRailPathId) o.visible = false; });
    }
    this.applyXray();
    // Rapier only registers fresh colliders in the broad-phase after a step —
    // without this every raycast (groundHit/validator) misses and clicks
    // always land on the ground plane
    if (this.physics.isReady) this.physics.step();
  }

  /** Magnetic/gimmick prefabs render their own visuals only in a real match —
   *  in the editor they would be invisible AND unpickable. Add translucent
   *  footprint proxies so they can be seen, clicked and transformed. */
  private addSkipVisualProxies(): void {
    for (const pl of this.state.stage.placements) {
      if (pl.hidden || pl.prefab === '__group__') continue;
      const def = PREFAB_MAP.get(pl.prefab);
      if (!def?.skipVisual) continue;
      const [w, h, d] = def.size;
      // grouped like real placements so live transforms move the proxy too —
      // geometry stays unscaled, the group carries pos/rotY/scale
      const grp = new THREE.Group();
      grp.userData.sePlacementId = pl.id;
      const proxy = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, d),
        new THREE.MeshBasicMaterial({
          color: pl.color ?? 0x8fb8ff, transparent: true, opacity: 0.3,
          depthWrite: false, side: THREE.DoubleSide,
        }),
      );
      proxy.position.y = h / 2;
      proxy.userData.sePlacementId = pl.id;
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(proxy.geometry),
        new THREE.LineBasicMaterial({ color: pl.color ?? 0x8fb8ff, transparent: true, opacity: 0.9 }),
      );
      edges.position.y = h / 2;
      edges.userData.sePlacementId = pl.id;
      grp.add(proxy, edges);
      this.levelRoot.add(grp);
      this.placementGroups.set(pl.id, grp);
      this.syncPlacementVisual(pl);
    }
  }

  /** True when the placement's collection is hidden in the outliner. */
  private collectionHidden(pl: CustomStagePlacement): boolean {
    return !!pl.collection && this.hiddenCollections.has(pl.collection);
  }

  private toggleCollectionHidden(name: string): void {
    if (this.hiddenCollections.has(name)) this.hiddenCollections.delete(name);
    else this.hiddenCollections.add(name);
    try { localStorage.setItem('mb.se.collhide', JSON.stringify([...this.hiddenCollections])); } catch { /* private mode */ }
    for (const pl of this.state.stage.placements) {
      const g = this.placementGroups.get(pl.id);
      if (g) g.visible = !this.collectionHidden(pl);
    }
    this.refreshOutliner();
    this.hooks.toast(`COLLECTION ${name.toUpperCase()} ${this.hiddenCollections.has(name) ? 'HIDDEN' : 'SHOWN'}`);
  }

  /** Push a placement's data transform into its live scene subtree — the
   *  cheap per-object update used by every drag/modal instead of
   *  rebuildLevel(). Missing group (skipVisual/hidden edge cases) is a no-op. */
  private syncPlacementVisual(pl: CustomStagePlacement): void {
    const g = this.placementGroups.get(pl.id);
    if (!g) return;
    g.position.set(pl.pos[0], pl.pos[1], pl.pos[2]);
    g.rotation.set(0, pl.rotY, 0);
    g.scale.set(pl.scale[0], pl.scale[1], pl.scale[2]);
    g.visible = !this.collectionHidden(pl);
  }

  /** Rebuild ONE placement's visual subtree after a material/colour/param
   *  change — disposes the old group's owned resources, swaps in a fresh
   *  buildPlacementVisual group. skipVisual proxies are left untouched. */
  private rebuildPlacementVisual(pl: CustomStagePlacement): void {
    const def = PREFAB_MAP.get(pl.prefab);
    if (!def || def.skipVisual || pl.hidden || pl.prefab === '__group__') return;
    const old = this.placementGroups.get(pl.id);
    if (old) {
      old.parent?.remove(old);
      old.traverse((o) => {
        const m = o as THREE.Mesh;
        const isGeo = m.isMesh || (m as unknown as THREE.LineSegments).isLineSegments;
        if (!isGeo) return;
        m.geometry?.dispose?.();
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) {
          if (mat && !(mat.userData as { mbShared?: boolean })?.mbShared) mat.dispose();
        }
      });
      this.placementGroups.delete(pl.id);
    }
    const g = buildPlacementVisual(pl, this.mats);
    if (g) {
      this.levelRoot.add(g);
      this.placementGroups.set(pl.id, g);
      g.visible = !this.collectionHidden(pl);
      if (this.xrayMode) this.applyXray();
    }
  }

  /** Rebuild ONLY physics colliders after committed transforms — visuals are
   *  already correct via syncPlacementVisual, so no geometry work happens. */
  private syncPhysics(): void {
    buildStageColliders(this.state.stage, this.physics);
    this.physicsDirty = false;
  }

  /** Mark that placement data changed; colliders refresh once on commit. */
  private touchPhysics(): void {
    this.physicsDirty = true;
  }

  /** Flush pending collider rebuild — call on drag end / modal confirm /
   *  key release, never per mousemove. */
  private flushPhysics(): void {
    if (this.physicsDirty) this.syncPhysics();
  }

  /** Environment colours resolved with the same fallbacks CustomMapBuilder
   *  uses, so the editor previews exactly what the match will render. */
  private envColors(): { accent: number; skyTop: number; skyBottom: number; fogColor: number; fogDensity: number } {
    const st = this.state.stage;
    const accent = st.accent;
    const mix = (hex: number, t: number) => new THREE.Color(hex).lerp(new THREE.Color(accent), t).getHex();
    return {
      accent,
      skyTop: st.skyTop ?? mix(0x071c3c, 0.1),
      skyBottom: st.skyBottom ?? mix(0x9fe2ff, 0.15),
      fogColor: st.fogColor ?? mix(0x5aa8e0, 0.15),
      fogDensity: 0.004,
    };
  }

  /** Push the resolved env colours into the sky dome / fog / lights. */
  private syncEnvVisuals(): void {
    const env = this.envColors();
    if (this.sky) {
      const u = this.sky.material.uniforms;
      (u.uTop.value as THREE.Color).set(env.skyTop);
      (u.uBottom.value as THREE.Color).set(env.skyBottom);
      (u.uAccent.value as THREE.Color).set(env.accent);
    }
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.set(env.fogColor);
      this.scene.fog.density = env.fogDensity;
    }
    if (this.scene.background instanceof THREE.Color) this.scene.background.set(env.skyBottom);
    if (this.lighting) for (const l of this.lighting.accentLights) l.color.set(env.accent);
  }

  private setupEnvironment(): void {
    // wipe editor aids (grid/bounds) from previous rebuild — sky & lighting
    // persist and are only re-tinted, not recreated
    const kill: THREE.Object3D[] = [];
    this.scene.traverse((o) => { if (o.userData.seEnv) kill.push(o); });
    for (const o of kill) o.parent?.remove(o);

    const env = this.envColors();
    const sunDir = new THREE.Vector3(-0.4, 0.84, 0.36);
    if (!this.sky) {
      this.sky = createSky(env.skyTop, env.skyBottom, sunDir, env.accent);
      this.scene.add(this.sky.mesh);
    }
    if (!this.lighting) {
      this.lighting = createLighting(this.scene, sunDir, 0xfff0d8, 0x6fa8d8, env.accent, 'high');
    }
    this.syncEnvVisuals();

    // ground grid
    const grid = new THREE.GridHelper(160, 80, env.accent, 0x1a2c48);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.25;
    grid.userData.seEnv = true;
    grid.userData.seGrid = true;
    grid.visible = this.viewToggles.grid;
    grid.position.y = this.state.stage.floorY;
    this.scene.add(grid);
    // bounds outline
    const b = this.state.stage.bounds;
    const pts = [
      new THREE.Vector3(b.minX, this.state.stage.floorY + 0.05, b.minZ),
      new THREE.Vector3(b.maxX, this.state.stage.floorY + 0.05, b.minZ),
      new THREE.Vector3(b.maxX, this.state.stage.floorY + 0.05, b.maxZ),
      new THREE.Vector3(b.minX, this.state.stage.floorY + 0.05, b.maxZ),
    ];
    const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: 0xffc94d, transparent: true, opacity: 0.8 }));
    line.userData.seEnv = true;
    line.userData.seBounds = true;
    line.visible = this.viewToggles.bounds;
    this.scene.add(line);
    if (!(this.scene.fog instanceof THREE.FogExp2)) {
      this.scene.fog = new THREE.FogExp2(env.fogColor, env.fogDensity);
    }
  }

  /** Flip a viewport helper layer live — no rebuild, persisted per user. */
  private toggleViewLayer(layer: keyof typeof this.viewToggles): void {
    this.viewToggles[layer] = !this.viewToggles[layer];
    try { localStorage.setItem('mb.se.view', JSON.stringify(this.viewToggles)); } catch { /* private mode */ }
    if (layer === 'grid' || layer === 'bounds') {
      const tag = layer === 'grid' ? 'seGrid' : 'seBounds';
      this.scene.traverse((o) => { if (o.userData[tag]) o.visible = this.viewToggles[layer]; });
    } else {
      // committed rail tubes live under levelRoot tagged seRailPathId —
      // editor handles/draft previews live outside it and stay visible
      this.levelRoot.traverse((o) => {
        if (o.userData.seRailPathId) o.visible = this.viewToggles.rails;
      });
    }
    this.hooks.toast(`VIEW: ${layer.toUpperCase()} ${this.viewToggles[layer] ? 'ON' : 'OFF'}`);
  }

  private toggleXray(): void {
    this.xrayMode = !this.xrayMode;
    try { localStorage.setItem('mb.se.xray', this.xrayMode ? '1' : '0'); } catch { /* private mode */ }
    this.applyXray();
    this.hooks.toast(`X-RAY ${this.xrayMode ? 'ON — OTHERS TRANSLUCENT' : 'OFF'}`);
  }

  private toggleUiMode(): void {
    this.uiMode = this.uiMode === 'pro' ? 'beginner' : 'pro';
    try { localStorage.setItem('mb.se.uimode', this.uiMode); } catch { /* private mode */ }
    this.applyUiMode();
    this.hooks.toast(`UI MODE: ${this.uiMode.toUpperCase()}`);
  }

  /** BEGINNER strips advanced chrome — snap bar, view gizmo and the outliner.
   *  Palette, props, validation and every shortcut keep working. */
  private applyUiMode(): void {
    const beginner = this.uiMode === 'beginner';
    for (const sel of ['.se-snapbar', '.se-viewgizmo', '.se-out-head', '.se-out-list']) {
      const el = this.uiRoot.querySelector<HTMLElement>(sel);
      if (el) el.style.display = beginner ? 'none' : '';
    }
  }

  /** Swap non-selected placements to a cached translucent material clone.
   *  Originals live in userData.mbXrayOrig, clones in mbXrayMat — shared-lib
   *  materials are never mutated, only per-mesh references swapped. */
  private applyXray(): void {
    for (const [id, g] of this.placementGroups) {
      const selected = this.state.selected.has(id);
      g.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const mat = mesh.material;
        if (Array.isArray(mat) || !mat) return;
        const ud = mesh.userData as { mbXrayOrig?: THREE.Material; mbXrayMat?: THREE.Material };
        if (this.xrayMode && !selected) {
          if (!ud.mbXrayMat) {
            ud.mbXrayOrig = mat;
            const clone = mat.clone();
            clone.transparent = true;
            clone.opacity = 0.16;
            clone.depthWrite = false;
            ud.mbXrayMat = clone;
          }
          mesh.material = ud.mbXrayMat;
        } else if (ud.mbXrayOrig) {
          mesh.material = ud.mbXrayOrig;
        }
      });
    }
  }

  // ============================== input ========================================

  private onPointerDown = (e: PointerEvent): void => {
    this.canvas.setPointerCapture(e.pointerId);
    // modal transform: LMB confirms, RMB cancels (Blender-style)
    if (this.modal) {
      if (e.button === 0) this.confirmModal();
      else if (e.button === 2) this.cancelModal();
      return;
    }
    // multi-touch: track every contact; a second finger switches the gesture
    // to pinch-zoom + two-finger pan (touch devices have no wheel/RMB)
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.activePointers.size >= 2) {
      if (this.activePointers.size === 2 && (!this.drag || this.drag.kind === 'orbit' || this.drag.kind === 'pan')) {
        const [a, b] = [...this.activePointers.values()];
        this.pinch = {
          dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
          midX: (a.x + b.x) / 2, midY: (a.y + b.y) / 2,
          camDist: this.camDist, target: this.camTarget.clone(),
        };
        if (this.drag) this.drag = null;
      }
      return;
    }
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    if (e.button === 2 || e.button === 1) {
      // RAIL mode: right-click finishes the path being drawn
      if (e.button === 2 && this.mode === 'rail' && this.railDraft) {
        this.finishRailDraft();
        return;
      }
      this.drag = { kind: e.button === 1 ? 'pan' : 'orbit', startX: x, startY: y, moved: false };
      return;
    }
    if (e.button !== 0) return;
    // RAIL mode: click drops a control point (first click = start point).
    // Alt+click — or AIR PLACE mode (H) — places the point at air height.
    if (this.mode === 'rail') {
      const hit = this.airActive(e) ? (this.airHit(e) ?? this.groundHit(e)) : this.groundHit(e);
      if (hit) this.railAddPoint(hit.point, e);
      return;
    }
    // PLACE mode: arm a placement drag — the part drops on release so a
    // click places exactly once (pointerdown+pointerup used to double-place).
    if (this.mode === 'place' && this.state.activePrefab) {
      this.drag = { kind: 'place', startX: x, startY: y, moved: false };
      return;
    }
    // rail control-point handles win over everything else
    if (this.mode === 'select') {
      const h = this.pickRailPoint(e);
      if (h) {
        const rp0 = this.railPaths().find((r) => r.id === h.pathId);
        const gp = rp0?.points[h.idx];
        this.drag = {
          kind: 'railpoint', startX: x, startY: y, moved: false,
          railPathId: h.pathId, railPointIdx: h.idx, undoPushed: false,
          grab: gp ? new THREE.Vector3(gp[0], gp[1], gp[2]) : undefined,
        };
        return;
      }
    }
    // translate gizmo arrows win over object picking (select/move modes)
    if ((this.mode === 'select' || this.mode === 'move') && this.state.selected.size && !this.railDraft) {
      const axis = this.pickGizmoAxis(e);
      if (axis) {
        const basePos = new Map<string, [number, number, number]>();
        for (const id of this.expandGroupIds(this.state.selected)) {
          const pl = this.findPlacement(id);
          if (pl) basePos.set(id, [...pl.pos] as [number, number, number]);
        }
        const g0 = this.groundHit(e);
        this.drag = {
          kind: 'gizmo', startX: x, startY: y, moved: false,
          grab: g0?.point.clone(), gizmoAxis: axis, basePos, undoPushed: false,
        };
        return;
      }
    }
    // pick object under cursor (all non-place modes)
    const hitObj = this.pickObject(e);
    let hitRailPath: string | null = null;
    if (!hitObj && this.mode === 'select') hitRailPath = this.pickRailPath(e);
    if (hitObj || hitRailPath) {
      this.selectedRailPath = hitRailPath;
      if (hitObj) {
        if (e.shiftKey) {
          this.state.selected.has(hitObj) ? this.state.selected.delete(hitObj) : this.state.selected.add(hitObj);
        } else if (!this.state.selected.has(hitObj)) {
          this.state.selected = new Set([hitObj]);
        }
      } else {
        this.state.selected.clear();
      }
      this.refreshSelection();
    } else if (!e.shiftKey && this.mode === 'select') {
      // transform modes keep the selection on empty-space clicks so an
      // in-progress adjustment doesn't lose its target
      this.state.selected.clear();
      this.selectedRailPath = null;
      this.refreshSelection();
    }
    const g = this.groundHit(e);
    if (this.mode === 'move' && this.state.selected.size && g) {
      this.drag = { kind: 'move', startX: x, startY: y, moved: false, grab: g.point.clone(), undoPushed: false };
      return;
    }
    if (this.mode === 'rotate' && this.state.selected.size) {
      const baseRot = new Map<string, number>();
      for (const id of this.expandGroupIds(this.state.selected)) baseRot.set(id, this.findPlacement(id)?.rotY ?? 0);
      this.drag = { kind: 'rotate', startX: x, startY: y, moved: false, baseRot, undoPushed: false };
      return;
    }
    if (this.mode === 'scale' && this.state.selected.size) {
      const baseScale = new Map<string, [number, number, number]>();
      for (const id of this.expandGroupIds(this.state.selected)) {
        const p = this.findPlacement(id);
        baseScale.set(id, p ? ([...p.scale] as [number, number, number]) : [1, 1, 1]);
      }
      this.drag = { kind: 'scale', startX: x, startY: y, moved: false, baseScale, undoPushed: false };
      return;
    }
    // select mode: a drag that starts on an object moves it
    if (this.mode === 'select' && hitObj && g) {
      this.drag = { kind: 'move', startX: x, startY: y, moved: false, grab: g.point.clone(), undoPushed: false };
      return;
    }
    if (hitRailPath && this.selectedRailPath === hitRailPath && this.mode === 'select') {
      // dragging an already-selected rail path moves the whole course
      const g0 = this.groundHit(e);
      if (g0) {
        this.drag = { kind: 'railpath', startX: x, startY: y, moved: false, grab: g0.point.clone(), undoPushed: false, railPathId: hitRailPath };
        return;
      }
    }
    // select mode + Shift on empty space = marquee (box) selection
    if (this.mode === 'select' && e.shiftKey && !hitObj && !hitRailPath) {
      const el = document.createElement('div');
      el.style.cssText = 'position:absolute;border:1px solid rgba(47,230,255,.8);background:rgba(47,230,255,.08);pointer-events:none;z-index:5;';
      this.uiRoot.appendChild(el);
      this.drag = { kind: 'marquee', startX: x, startY: y, moved: false, marquee: { x0: x, y0: y, x1: x, y1: y, el } };
      return;
    }
    this.drag = { kind: 'orbit', startX: x, startY: y, moved: false };
  };

  private onPointerMove = (e: PointerEvent): void => {
    const tracked = this.activePointers.get(e.pointerId);
    if (tracked) { tracked.x = e.clientX; tracked.y = e.clientY; }
    // pinch: finger spread = zoom, midpoint drift = pan (incremental)
    if (this.pinch && this.activePointers.size >= 2) {
      const [a, b] = [...this.activePointers.values()];
      const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      const midX = (a.x + b.x) / 2, midY = (a.y + b.y) / 2;
      this.camDist = Math.min(160, Math.max(6, this.camDist * (this.pinch.dist / dist)));
      const dx = midX - this.pinch.midX, dy = midY - this.pinch.midY;
      const s = this.camDist * 0.0016;
      const fwd = new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
      const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
      this.camTarget.addScaledVector(right, -dx * s).addScaledVector(fwd, dy * s);
      this.pinch.dist = dist; this.pinch.midX = midX; this.pinch.midY = midY;
      return;
    }
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    this.lastMouseX = e.clientX;
    this.lastMouseY = e.clientY;
    this.lastMouseSet = true;
    // modal transform consumes all pointer movement until confirm/cancel
    if (this.modal) { this.applyModal(e); return; }
    if (this.mode === 'place' && this.state.activePrefab && !this.drag) {
      const hit = this.groundHit(e);
      this.moveGhost(hit?.point ?? null, this.snapStep(e));
    }
    if (this.mode === 'rail' && this.railDraft && !this.drag) {
      const hit = this.airActive(e) ? (this.airHit(e) ?? this.groundHit(e)) : this.groundHit(e);
      this.railDraft.cursor = hit ? hit.point.clone() : null;
      this.refreshRailPreview();
    }
    // air-placement guide: vertical pole + height label while aiming Alt/H
    if (this.mode === 'rail' && !this.drag) this.updateAirGuide(e);
    else if (this.airGuide) this.airGuide.visible = false;
    if (!this.drag) return;
    const dx = x - this.drag.startX, dy = y - this.drag.startY;
    if (Math.abs(dx) + Math.abs(dy) > 3) {
      // snapshot undo BEFORE the first mutation of a transform drag —
      // pushing on release used to save the already-mutated state
      if (!this.drag.moved && !this.drag.undoPushed &&
        (this.drag.kind === 'move' || this.drag.kind === 'rotate' || this.drag.kind === 'scale'
          || this.drag.kind === 'gizmo' || this.drag.kind === 'railpoint' || this.drag.kind === 'railpath')) {
        this.pushUndo();
        this.drag.undoPushed = true;
      }
      this.drag.moved = true;
    }
    if (this.drag.kind === 'orbit') {
      this.camYaw -= dx * 0.008;
      this.camPitch = Math.min(1.45, Math.max(0.15, this.camPitch + dy * 0.008));
      this.drag.startX = x; this.drag.startY = y;
    } else if (this.drag.kind === 'pan') {
      const s = this.camDist * 0.0016;
      const fwd = new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
      const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
      this.camTarget.addScaledVector(right, -dx * s).addScaledVector(fwd, dy * s);
      this.drag.startX = x; this.drag.startY = y;
    } else if (this.drag.kind === 'move' && this.drag.grab) {
      const hit = this.groundHit(e);
      if (hit) {
        const delta = hit.point.clone().sub(this.drag.grab);
        delta.y = 0;
        this.moveSelected(delta, this.snapStep(e));
        this.drag.grab = hit.point.clone();
      }
    } else if (this.drag.kind === 'place') {
      const hit = this.groundHit(e);
      if (hit) { this.moveGhost(hit.point, this.snapStep(e)); }
    } else if (this.drag.kind === 'gizmo' && this.drag.gizmoAxis && this.drag.basePos) {
      // axis-constrained move via the translate gizmo arrows
      const axis = this.drag.gizmoAxis;
      const axisVec = axis === 'x' ? new THREE.Vector3(1, 0, 0) : axis === 'y' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
      let dist = 0;
      if (axis === 'y') {
        dist = (this.drag.startY - y) * this.camDist * 0.004;
      } else if (this.drag.grab) {
        const hit = this.groundHit(e);
        if (hit) dist = hit.point.clone().sub(this.drag.grab).dot(axisVec);
      }
      const step = this.snapStep(e);
      const b = this.state.stage.bounds;
      for (const [id, base] of this.drag.basePos) {
        const pl = this.findPlacement(id);
        if (!pl || pl.locked) continue;
        const np: [number, number, number] = [...base];
        np[axis === 'x' ? 0 : axis === 'y' ? 1 : 2] =
          axis === 'y'
            ? Math.min(this.state.stage.floorY + 60, Math.max(this.state.stage.floorY - 10, this.snapTo(base[1] + dist, step)))
            : this.snapTo(base[axis === 'x' ? 0 : 2] + dist, step);
        np[0] = Math.min(b.maxX + 6, Math.max(b.minX - 6, np[0]));
        np[2] = Math.min(b.maxZ + 6, Math.max(b.minZ - 6, np[2]));
        pl.pos = np;
        this.syncPlacementVisual(pl);
      }
      this.touchPhysics();
      this.refreshSelection();
      this.markDirty();
    } else if (this.drag.kind === 'rotate' && this.drag.baseRot) {
      const a = this.angleSnap((x - this.drag.startX) * 0.012, e.shiftKey);
      for (const [id, base] of this.drag.baseRot) {
        const pl = this.findPlacement(id);
        if (pl && !pl.locked) {
          pl.rotY = base + a;
          this.syncPlacementVisual(pl);
        }
      }
      this.touchPhysics();
      this.refreshSelection(); this.markDirty();
    } else if (this.drag.kind === 'scale' && this.drag.baseScale) {
      const f = Math.min(20, Math.max(0.05, 1 + (this.drag.startY - y) * (e.shiftKey ? 0.002 : 0.008)));
      for (const [id, base] of this.drag.baseScale) {
        const pl = this.findPlacement(id);
        if (pl && !pl.locked) {
          pl.scale = base.map((s) => Math.min(20, Math.max(0.05, s * f))) as [number, number, number];
          this.syncPlacementVisual(pl);
        }
      }
      this.touchPhysics();
      this.refreshSelection(); this.markDirty();
    } else if (this.drag.kind === 'railpoint') {
      const rp = this.state.stage.railPaths?.find((r) => r.id === this.drag!.railPathId);
      if (!rp || this.drag.railPointIdx === undefined || this.drag.railPointIdx >= rp.points.length) return;
      const idx = this.drag.railPointIdx;
      const cur = rp.points[idx];
      const floorLo = this.state.stage.floorY - 10, floorHi = this.state.stage.floorY + 60;
      const commit = (p: THREE.Vector3): void => {
        // endpoint magnet: snap onto a foreign path's endpoint so junctions
        // connect visually AND functionally (resolveRailLinks needs <3m).
        // A linked point keeps the exact endpoint coords — grid snap would
        // pull it off and break the visual coincidence.
        const linked = this.magnetRailEndpoint(rp, idx, p);
        const step = this.snapStep(e);
        rp.points[idx] = linked
          ? [linked.x, linked.y, linked.z]
          : [this.snapTo(p.x, step), this.snapTo(p.y, step), this.snapTo(p.z, step)];
        this.refreshRailPathVisual(rp.id);
        this.refreshRailHandles();
        this.markDirty();
      };
      // Alt+drag = free screen-space move (ray ∩ view plane through the grab
      // point) so control points can be lifted into the air precisely.
      if (e.altKey && this.drag.grab) {
        const rect = this.canvas.getBoundingClientRect();
        const ndc = new THREE.Vector2(
          ((e.clientX - rect.left) / rect.width) * 2 - 1,
          -((e.clientY - rect.top) / rect.height) * 2 + 1,
        );
        this.raycaster.setFromCamera(ndc, this.activeCam());
        const n = this.activeCam().getWorldDirection(new THREE.Vector3());
        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, this.drag.grab);
        const hitP = new THREE.Vector3();
        if (this.raycaster.ray.intersectPlane(plane, hitP)) {
          hitP.y = Math.min(floorHi, Math.max(floorLo, hitP.y));
          commit(hitP);
        }
        return;
      }
      // Shift+drag = vertical-only height adjust (drag up/down on screen)
      if (e.shiftKey && this.drag.grab) {
        const ny = Math.min(floorHi, Math.max(floorLo,
          this.drag.grab.y + (this.drag.startY - y) * this.camDist * 0.00035));
        commit(new THREE.Vector3(cur[0], ny, cur[2]));
        return;
      }
      // default drag = horizontal move on the plane at the point's OWN height —
      // air control points keep their altitude instead of snapping to the floor
      {
        const rect = this.canvas.getBoundingClientRect();
        const ndc = new THREE.Vector2(
          ((e.clientX - rect.left) / rect.width) * 2 - 1,
          -((e.clientY - rect.top) / rect.height) * 2 + 1,
        );
        this.raycaster.setFromCamera(ndc, this.activeCam());
        const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.drag.grab!.y);
        const hitP = new THREE.Vector3();
        if (this.raycaster.ray.intersectPlane(plane, hitP)) {
          hitP.y = this.drag.grab!.y;
          hitP.x = Math.min(this.state.stage.bounds.maxX + 6, Math.max(this.state.stage.bounds.minX - 6, hitP.x));
          hitP.z = Math.min(this.state.stage.bounds.maxZ + 6, Math.max(this.state.stage.bounds.minZ - 6, hitP.z));
          commit(hitP);
        }
      }
    } else if (this.drag.kind === 'railpath' && this.drag.grab) {
      const hit = this.groundHit(e);
      if (hit) {
        const delta = hit.point.clone().sub(this.drag.grab);
        delta.y = 0;
        const rp = this.state.stage.railPaths?.find((r) => r.id === this.drag!.railPathId);
        if (rp && delta.lengthSq() > 1e-6) {
          for (const pt of rp.points) { pt[0] += delta.x; pt[2] += delta.z; }
          this.refreshRailPathVisual(rp.id);
          this.refreshRailHandles();
          this.markDirty();
        }
        this.drag.grab = hit.point.clone();
      }
    } else if (this.drag.kind === 'marquee' && this.drag.marquee) {
      const m = this.drag.marquee;
      m.x1 = x; m.y1 = y;
      const rx = Math.min(m.x0, m.x1), ry = Math.min(m.y0, m.y1);
      const rw = Math.abs(m.x1 - m.x0), rh = Math.abs(m.y1 - m.y0);
      m.el.style.left = `${rx}px`; m.el.style.top = `${ry}px`;
      m.el.style.width = `${rw}px`; m.el.style.height = `${rh}px`;
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    this.activePointers.delete(e.pointerId);
    if (this.activePointers.size < 2) this.pinch = null;
    if (this.drag?.kind === 'place' && this.state.activePrefab && !this.drag.moved) {
      const hit = this.groundHit(e);
      if (hit) this.placeAt(hit.point, e);
    }
    if (this.drag?.kind === 'marquee' && this.drag.marquee) {
      this.applyMarquee(this.drag.marquee);
    }
    if (this.drag?.kind === 'railpoint' || this.drag?.kind === 'railpath') {
      if (this.drag.moved) { this.refreshRailHandles(); this.refreshProps(); }
    }
    if (this.drag?.marquee) this.drag.marquee.el.remove();
    const hadDrag = !!this.drag;
    this.drag = null;
    if (hadDrag) this.refreshSelection(); // deferred props/outliner refresh
    this.flushPhysics();
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.camDist = Math.min(160, Math.max(6, this.camDist * (e.deltaY > 0 ? 1.12 : 0.89)));
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    const el = e.target as HTMLElement;
    const tag = el?.tagName;
    // never fire editor shortcuts while typing in a field, select or modal input
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return;
    const k = e.key.toLowerCase();
    this.keys.add(k);
    // key-repeat would spam one-shot ops (hide → undo flood, select-all flicker)
    if (e.repeat) return;
    // modal transform (G/R/S) consumes ALL keys until confirm/cancel
    if (this.modal) { this.onModalKey(e); return; }
    // numpad view controls (e.code distinguishes them from top-row digits)
    if (e.code.startsWith('Numpad')) { this.onNumpad(e); return; }
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && k === 'i') { e.preventDefault(); this.invertSelection(); return; }
    if (ctrl && k === 'z') { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); return; }
    if (ctrl && k === 'y') { e.preventDefault(); this.redo(); return; }
    if (ctrl && k === 's') { e.preventDefault(); void this.save(); return; }
    if (ctrl && k === 'd') { e.preventDefault(); this.duplicateSelected(); return; }
    if (ctrl && k === 'g') { e.preventDefault(); e.shiftKey ? this.ungroupSelected() : this.groupSelected(); return; }
    if (ctrl && k === 'c') { e.preventDefault(); this.copySelected(); return; }
    if (ctrl && k === 'v') { e.preventDefault(); this.pasteClipboard(); return; }
    // RAIL mode: PageUp/PageDown (or Q/E) set the air-build height for Alt+click
    // points — or nudge the Y of a control point being dragged right now.
    if (this.mode === 'rail' && (e.key === 'PageUp' || e.key === 'PageDown' || k === 'q' || k === 'e')) {
      e.preventDefault();
      const up = e.key === 'PageUp' || k === 'e';
      const down = e.key === 'PageDown' || k === 'q';
      if (up !== down) {
        const dir = (up ? 1 : -1) as 1 | -1;
        if (!this.nudgeRailPointY(dir, e.shiftKey)) this.adjustAirY(dir, e.shiftKey);
      }
      return;
    }
    // RAIL mode: H toggles sticky air placement (no need to hold Alt)
    if (k === 'h' && this.mode === 'rail') {
      e.preventDefault();
      this.airPlaceMode = !this.airPlaceMode;
      if (this.airY === null) this.airY = this.state.stage.floorY + 3;
      this.hooks.toast(this.airPlaceMode
        ? `AIR PLACE ON — CLICK DROPS POINTS AT Y=${this.airY.toFixed(1)} (Q/E = HEIGHT)`
        : 'AIR PLACE OFF — HOLD ALT+CLICK FOR AIR POINTS');
      return;
    }
    if (e.key === 'Enter' && !ctrl && this.mode === 'rail' && this.railDraft) { e.preventDefault(); this.finishRailDraft(); return; }
    if (e.key === 'Enter' && ctrl) { e.preventDefault(); this.testPlay(); return; }
    if (k === 'p' && !ctrl) { e.preventDefault(); this.testPlay(); return; }
    if (e.key === 'F3') { e.preventDefault(); this.openPalette(); return; }
    if (e.key === 'F1' || e.key === '?') { e.preventDefault(); this.toggleShortcutsHelp(); return; }
    if (e.key === 'Tab' && e.shiftKey) { e.preventDefault(); this.toggleSnap(); return; }
    // selection ops (rail-mode H is handled above and returns first)
    if (!ctrl && k === 'a') { e.preventDefault(); e.altKey ? this.deselectAll() : this.selectAllObjects(); return; }
    if (!ctrl && k === 'h') { e.preventDefault(); e.altKey ? this.unhideAll() : this.hideSelected(); return; }
    if (e.shiftKey && k === 'd' && !ctrl) {
      e.preventDefault();
      this.duplicateSelected();
      this.startModal('move');
      return;
    }
    // Blender-style modal transforms — G/R/S with a selection starts the
    // modal immediately; without a selection G still falls through to MOVE mode
    if (!ctrl && !this.state.activePrefab && this.state.selected.size && !this.selectedRailPath) {
      if (k === 'g') { e.preventDefault(); this.startModal('move'); return; }
      if (k === 'r') { e.preventDefault(); this.startModal('rotate'); return; }
      if (k === 's') { e.preventDefault(); this.startModal('scale'); return; }
    }
    if (k === 'escape') {
      if (this.helpOverlay) { this.closeShortcutsHelp(); return; }
      if (this.railDraft) { this.cancelRailDraft(); return; }
      if (this.mode === 'rail') { this.setMode('select'); return; }
      this.clearPrefab(); this.state.selected.clear(); this.selectedRailPath = null; this.refreshSelection(); return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (this.selectedRailPath) this.deleteRailPath(); else this.deleteSelected();
      return;
    }
    // mode switches: V/B/G/T/Y/L or 1-6
    const digitIdx = ['1', '2', '3', '4', '5', '6'].indexOf(k);
    const modeKey = EDITOR_MODES.find((m) => m.key.toLowerCase() === k)
      ?? (digitIdx >= 0 ? EDITOR_MODES[digitIdx] : undefined);
    if (modeKey) { this.setMode(modeKey.id); return; }
    if (k === 'r') {
      if (this.mode === 'place' && this.state.activePrefab) {
        this.ghostRotY = (this.ghostRotY + (e.shiftKey ? -Math.PI / 8 : Math.PI / 8)) % (Math.PI * 2);
        this.moveGhost(this.lastGhostPoint, this.snapStep(e));
      } else {
        this.rotateSelected(e.shiftKey ? -Math.PI / 8 : Math.PI / 8);
      }
      return;
    }
    if (k === '[') this.scaleSelected(0.9);
    if (k === ']') this.scaleSelected(1.1);
    if (k === 'x') { e.preventDefault(); this.toggleXray(); return; }
    if (k === 'f') this.focusSelected();
  };
  private onKeyUp = (e: KeyboardEvent): void => { this.keys.delete(e.key.toLowerCase()); if (this.keys.size === 0) this.flushPhysics(); };

  private bindInput(): void {
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    // palette drag-drop: drop a prefab card anywhere on the viewport
    this.canvas.addEventListener('dragover', this.onCanvasDragOver);
    this.canvas.addEventListener('drop', this.onCanvasDrop);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    // interrupted gestures must never leave a stuck drag/transform state
    window.addEventListener('pointercancel', this.onPointerCancel);
    window.addEventListener('blur', this.onPointerCancel);
  }

  private onCanvasDragOver = (e: DragEvent): void => {
    if (e.dataTransfer?.types.includes('text/plain')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    }
  };

  private onCanvasDrop = (e: DragEvent): void => {
    const id = e.dataTransfer?.getData('text/plain');
    if (!id || !PREFAB_MAP.has(id)) return;
    e.preventDefault();
    const hit = this.groundHit(e);
    if (hit) {
      this.placeAt(hit.point, e, id);
      this.hooks.toast(`PLACED ${PREFAB_MAP.get(id)!.name}`);
    }
  };

  private onPointerCancel = (): void => {
    this.activePointers.clear();
    this.pinch = null;
    if (this.drag) { this.drag = null; this.flushPhysics(); }
    if (this.modal) this.cancelModal();
  };

  private groundHit(e: PointerEvent | MouseEvent): { point: THREE.Vector3; dist: number; snapped: boolean } | null {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.activeCam());
    const b = this.state.stage.bounds;
    // 1) physics raycast — lets users drop parts onto platforms/floors, not
    //    just the ground plane. Skip hits below the floor level.
    if (this.physics.isReady) {
      const ray = this.raycaster.ray;
      const hit = this.physics.raycast(ray.origin, ray.direction, 400);
      if (hit && hit.point.y >= this.state.stage.floorY - 0.4) {
        const p = hit.point;
        p.x = Math.min(b.maxX + 6, Math.max(b.minX - 6, p.x));
        p.z = Math.min(b.maxZ + 6, Math.max(b.minZ - 6, p.z));
        return { point: p, dist: hit.distance, snapped: true };
      }
    }
    // 2) ground plane fallback
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.state.stage.floorY);
    const out = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(plane, out)) return null;
    out.x = Math.min(b.maxX + 6, Math.max(b.minX - 6, out.x));
    out.z = Math.min(b.maxZ + 6, Math.max(b.minZ - 6, out.z));
    out.y = this.state.stage.floorY;
    return { point: out, dist: 0, snapped: false };
  }

  /** Air placement is active while Alt is held OR the H-toggle is on. */
  private airActive(e?: PointerEvent | MouseEvent | KeyboardEvent): boolean {
    return this.airPlaceMode || !!e?.altKey;
  }

  /** Adjust the air-build height used by Alt+click rail points. dir=+1 up. */
  private adjustAirY(dir: 1 | -1, fine: boolean): void {
    if (this.airY === null) this.airY = this.state.stage.floorY + 3;
    const d = dir * (fine ? 2 : 0.5);
    this.airY = Math.min(this.state.stage.floorY + 60, Math.max(this.state.stage.floorY - 10, this.airY + d));
    this.hooks.toast(`AIR HEIGHT Y=${this.airY.toFixed(1)} — ALT+CLICK TO PLACE POINTS`);
  }

  // --------------------------- air placement guide -------------------------

  /** Show/hide the vertical height guide while aiming an air point. */
  private updateAirGuide(e: PointerEvent): void {
    const want = this.airActive(e);
    const air = want ? this.airHit(e) : null;
    if (!air) { if (this.airGuide) this.airGuide.visible = false; return; }
    const g = this.ensureAirGuide();
    g.visible = true;
    const ground = this.groundHit(e);
    const top = air.point;
    const bottom = ground ? ground.point : new THREE.Vector3(top.x, this.state.stage.floorY, top.z);
    bottom.y = Math.min(bottom.y, top.y);
    // vertical pole: ground → air point
    const line = g.userData.line as THREE.Line;
    const pos = line.geometry.getAttribute('position') as THREE.BufferAttribute;
    pos.setXYZ(0, bottom.x, bottom.y, bottom.z);
    pos.setXYZ(1, top.x, top.y, top.z);
    pos.needsUpdate = true;
    line.geometry.computeBoundingSphere();
    // target ring + marker at the air point
    const ring = g.userData.ring as THREE.Mesh;
    ring.position.set(top.x, top.y, top.z);
    const marker = g.userData.marker as THREE.Mesh;
    marker.position.set(top.x, top.y, top.z);
    // floating height label
    const label = g.userData.label as THREE.Sprite;
    label.position.set(top.x, top.y + 1.6, top.z);
    const text = `Y=${top.y.toFixed(1)}`;
    if (g.userData.labelText !== text) {
      g.userData.labelText = text;
      const ctx = (label.material as THREE.SpriteMaterial).map?.image as HTMLCanvasElement | undefined;
      if (ctx) {
        const c = ctx.getContext('2d')!;
        c.clearRect(0, 0, ctx.width, ctx.height);
        c.font = 'bold 44px monospace';
        c.textAlign = 'center';
        c.fillStyle = '#4dffa8';
        c.strokeStyle = 'rgba(0,0,0,.7)';
        c.lineWidth = 6;
        c.strokeText(text, ctx.width / 2, ctx.height / 2 + 15);
        c.fillText(text, ctx.width / 2, ctx.height / 2 + 15);
        (label.material as THREE.SpriteMaterial).map!.needsUpdate = true;
      }
    }
  }

  private ensureAirGuide(): THREE.Group {
    if (this.airGuide) return this.airGuide;
    const g = new THREE.Group();
    const lineGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    const line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: 0x4dffa8, transparent: true, opacity: 0.65, depthTest: false }));
    line.renderOrder = 998;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.7, 0.95, 32),
      new THREE.MeshBasicMaterial({ color: 0x4dffa8, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthTest: false }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.renderOrder = 998;
    const marker = new THREE.Mesh(
      new THREE.SphereGeometry(0.28, 12, 8),
      new THREE.MeshBasicMaterial({ color: 0x4dffa8, transparent: true, opacity: 0.9, depthTest: false }),
    );
    marker.renderOrder = 999;
    // height label sprite
    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 64;
    const tex = new THREE.CanvasTexture(cv);
    const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
    label.scale.set(3.2, 0.8, 1);
    label.renderOrder = 999;
    g.add(line, ring, marker, label);
    g.userData = { line, ring, marker, label, labelText: '' };
    g.visible = false;
    this.scene.add(g);
    this.airGuide = g;
    return g;
  }

  /** Ray ∩ horizontal plane at the air-build height — Alt+click placement. */
  private airHit(e: PointerEvent | MouseEvent): { point: THREE.Vector3; dist: number; snapped: boolean } | null {
    if (this.airY === null) this.airY = this.state.stage.floorY + 3;
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.activeCam());
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.airY);
    const out = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(plane, out)) return null;
    const b = this.state.stage.bounds;
    out.x = Math.min(b.maxX + 6, Math.max(b.minX - 6, out.x));
    out.z = Math.min(b.maxZ + 6, Math.max(b.minZ - 6, out.z));
    out.y = this.airY;
    return { point: out, dist: 0, snapped: false };
  }

  private pickObject(e: PointerEvent): string | null {
    const rect = this.canvas.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    return this.pickObjectNdc(nx, ny);
  }

  /** Raycast a placement id at normalized device coords (also used by gamepad). */
  private pickObjectNdc(nx: number, ny: number): string | null {
    this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.activeCam());
    // raycast against placement proxy boxes stored in userData
    const hits = this.raycaster.intersectObjects(this.scene.children, true)
      .filter((h) => {
        const id = h.object.userData.sePlacementId as string | undefined;
        if (!id) return false;
        const pl = this.findPlacement(id);
        // collection-hidden objects are visible=false but still raycast —
        // treat them as unpickable like pl.hidden
        return !!pl && !this.collectionHidden(pl);
      });
    return hits.length ? (hits[0].object.userData.sePlacementId as string) : null;
  }

  // ============================== editing ======================================

  /** Grid step from modifier keys: Alt = free, Shift = fine (0.25), default 0.5. */
  private snapStep(e?: PointerEvent | MouseEvent | KeyboardEvent): number {
    if (e?.altKey || !this.snapEnabled) return 0;
    if (e?.shiftKey) return Math.max(0.05, this.gridSize / 2);
    return this.gridSize;
  }
  private snapTo(v: number, step: number): number {
    return step > 0 ? Math.round(v / step) * step : v;
  }

  /** Total build units: placements + rail paths (one path ≈ one part). */
  private partCount(): number {
    return this.state.stage.placements.length + (this.state.stage.railPaths?.length ?? 0);
  }

  private placeAt(point: THREE.Vector3, e?: PointerEvent | MouseEvent, prefabId?: string): void {
    const id = prefabId ?? this.state.activePrefab;
    const def = id ? PREFAB_MAP.get(id) : null;
    if (!def) return;
    if (this.partCount() >= MAX_STAGE_PARTS) {
      this.hooks.toast(`PART LIMIT ${MAX_STAGE_PARTS} REACHED`);
      return;
    }
    this.pushUndo();
    const step = this.snapStep(e);
    const pl: CustomStagePlacement = {
      id: newPlacementId(), prefab: def.id,
      pos: [this.snapTo(point.x, step), point.y, this.snapTo(point.z, step)],
      rotY: this.ghostRotY, scale: [1, 1, 1],
    };
    if (def.params) {
      const defParams: Record<string, number | string | boolean> = {};
      for (const [k, s] of Object.entries(def.params)) defParams[k] = s.def;
      pl.params = defParams;
    }
    this.state.stage.placements.push(pl);
    this.state.selected = new Set([pl.id]);
    this.notePrefabUsed(def.id);
    this.refreshAll();
    this.markDirty();
  }

  /** Move selected placements by a raw world-space delta, quantizing each
   *  final position to `step` (0 = free). Quantizing the *position* rather
   *  than the per-event delta keeps small cursor movements from being
   *  swallowed — the old code snapped each delta to 0.5 so Shift-drag
   *  micro-moves rounded to zero and the object felt stuck. */
  private moveSelected(delta: THREE.Vector3, step: number): void {
    const d = delta.clone();
    d.y = 0;
    if (d.lengthSq() < 1e-6) return;
    const q = (v: number): number => (step > 0 ? Math.round(v / step) * step : v);
    for (const id of this.expandGroupIds(this.state.selected)) {
      const pl = this.findPlacement(id);
      if (pl && !pl.locked) {
        pl.pos[0] = q(pl.pos[0] + d.x);
        pl.pos[2] = q(pl.pos[2] + d.z);
        this.syncPlacementVisual(pl);
      }
    }
    this.touchPhysics();
    this.refreshSelection();
    this.markDirty();
  }

  private rotateSelected(a: number, recordUndo = true): void {
    if (recordUndo) this.pushUndo();
    for (const id of this.expandGroupIds(this.state.selected)) {
      const pl = this.findPlacement(id);
      if (pl && !pl.locked) {
        pl.rotY = Math.round((pl.rotY + a) * 1000) / 1000;
        this.syncPlacementVisual(pl);
      }
    }
    this.touchPhysics();
    this.refreshSelection(); this.markDirty();
  }

  private scaleSelected(f: number): void {
    this.pushUndo();
    for (const id of this.expandGroupIds(this.state.selected)) {
      const pl = this.findPlacement(id);
      if (pl && !pl.locked) {
        pl.scale = pl.scale.map((s) => Math.min(20, Math.max(0.05, Math.round(s * f * 100) / 100))) as [number, number, number];
        this.syncPlacementVisual(pl);
      }
    }
    this.touchPhysics();
    this.flushPhysics();
    this.refreshSelection(); this.markDirty();
  }

  private deleteSelected(): void {
    if (!this.state.selected.size) return;
    this.pushUndo();
    const kill = this.expandGroupIds(this.state.selected);
    this.state.stage.placements = this.state.stage.placements.filter((p) => !kill.has(p.id));
    this.state.selected.clear();
    this.refreshAll(); this.markDirty();
  }

  private duplicateSelected(): void {
    if (!this.state.selected.size) return;
    this.pushUndo();
    const copies: CustomStagePlacement[] = [];
    for (const id of this.state.selected) {
      const src = this.findPlacement(id);
      if (!src) continue;
      copies.push({ ...JSON.parse(JSON.stringify(src)), id: newPlacementId(), pos: [src.pos[0] + 1, src.pos[1], src.pos[2] + 1] as [number, number, number] });
    }
    if (this.partCount() + copies.length > MAX_STAGE_PARTS) {
      this.hooks.toast(`PART LIMIT ${MAX_STAGE_PARTS} REACHED`);
      this.state.undo.pop();
      return;
    }
    this.state.stage.placements.push(...copies);
    this.state.selected = new Set(copies.map((c) => c.id));
    this.refreshAll(); this.markDirty();
  }

  private copySelected(): void {
    (this as unknown as { _clip?: CustomStagePlacement[] })._clip =
      this.state.stage.placements.filter((p) => this.state.selected.has(p.id)).map((p) => JSON.parse(JSON.stringify(p)));
  }
  private pasteClipboard(): void {
    const clip = (this as unknown as { _clip?: CustomStagePlacement[] })._clip;
    if (!clip?.length) return;
    if (this.partCount() + clip.length > MAX_STAGE_PARTS) { this.hooks.toast(`PART LIMIT ${MAX_STAGE_PARTS} REACHED`); return; }
    this.pushUndo();
    // drop the clipboard's XZ centroid at the cursor — heights stay exactly
    // as copied; falls back to the old +1.5 offset when the cursor ray misses
    let cx = 0, cz = 0;
    for (const p of clip) { cx += p.pos[0]; cz += p.pos[2]; }
    cx /= clip.length; cz /= clip.length;
    let dx = 1.5, dz = 1.5;
    const mx = this.lastMouseSet ? this.lastMouseX : window.innerWidth / 2;
    const my = this.lastMouseSet ? this.lastMouseY : window.innerHeight / 2;
    const hit = this.groundHit({ clientX: mx, clientY: my } as PointerEvent);
    if (hit) { dx = hit.point.x - cx; dz = hit.point.z - cz; }
    const copies = clip.map((p) => ({ ...JSON.parse(JSON.stringify(p)), id: newPlacementId(), pos: [p.pos[0] + dx, p.pos[1], p.pos[2] + dz] as [number, number, number] }));
    this.state.stage.placements.push(...copies);
    this.state.selected = new Set(copies.map((c) => c.id));
    this.refreshAll(); this.markDirty();
  }

  /** Expand a selection through group links: members of selected groups and
   *  siblings of selected members are pulled in so a group moves as a unit. */
  private expandGroupIds(ids: Iterable<string>): Set<string> {
    const out = new Set<string>();
    const groupOf = new Map<string, string>(); // member id -> group node id
    for (const pl of this.state.stage.placements) {
      if (pl.prefab === '__group__' && pl.params?.members) {
        for (const mid of String(pl.params.members).split(',')) {
          if (mid) groupOf.set(mid, pl.id);
        }
      }
    }
    const queue = [...ids];
    while (queue.length) {
      const id = queue.pop()!;
      if (out.has(id)) continue;
      out.add(id);
      const pl = this.findPlacement(id);
      if (pl?.prefab === '__group__' && pl.params?.members) {
        for (const mid of String(pl.params.members).split(',')) if (mid && !out.has(mid)) queue.push(mid);
      }
      const gid = groupOf.get(id);
      if (gid && !out.has(gid)) {
        out.add(gid);
        const g = this.findPlacement(gid);
        if (g?.params?.members) for (const mid of String(g.params.members).split(',')) if (mid && !out.has(mid)) queue.push(mid);
      }
    }
    return out;
  }

  private groupSelected(): void {
    // group = parentId link; move/rotate applies to members via parent chain
    const ids = [...this.state.selected];
    if (ids.length < 2) { this.hooks.toast('SELECT 2+ OBJECTS TO GROUP'); return; }
    this.pushUndo();
    const gid = newPlacementId();
    // virtual group node (hidden, no prefab)
    const anchor = this.findPlacement(ids[0])!;
    this.state.stage.placements.push({
      id: gid, prefab: '__group__', pos: [...anchor.pos], rotY: 0, scale: [1, 1, 1], hidden: true,
      params: { members: ids.join(',') },
    });
    this.markDirty();
    this.hooks.toast('GROUP CREATED — MOVES AS ONE UNIT');
  }

  private ungroupSelected(): void {
    const ids = this.expandGroupIds(this.state.selected);
    const groupNodes = this.state.stage.placements.filter((p) => p.prefab === '__group__' && ids.has(p.id));
    if (!groupNodes.length) { this.hooks.toast('NOTHING GROUPED'); return; }
    this.pushUndo();
    const remove = new Set(groupNodes.map((g) => g.id));
    this.state.stage.placements = this.state.stage.placements.filter((p) => !remove.has(p.id));
    this.state.selected.clear();
    this.refreshAll(); this.markDirty();
    this.hooks.toast('GROUP REMOVED');
  }

  /** Shift+drag marquee: select every placement / rail path inside the rect. */
  private applyMarquee(m: { x0: number; y0: number; x1: number; y1: number }): void {
    const rx = Math.min(m.x0, m.x1), ry = Math.min(m.y0, m.y1);
    const rw = Math.abs(m.x1 - m.x0), rh = Math.abs(m.y1 - m.y0);
    if (rw < 6 || rh < 6) return; // treated as a click — selection already cleared
    const rect = this.canvas.getBoundingClientRect();
    const inside = (v: THREE.Vector3): boolean => {
      const ndc = v.clone().project(this.activeCam());
      if (ndc.z > 1) return false;
      const sx = (ndc.x * 0.5 + 0.5) * rect.width;   // canvas-local px
      const sy = (-ndc.y * 0.5 + 0.5) * rect.height;
      return sx >= rx && sx <= rx + rw && sy >= ry && sy <= ry + rh;
    };
    const sel = new Set<string>();
    for (const pl of this.state.stage.placements) {
      if (pl.hidden || pl.prefab === '__group__') continue;
      const def = PREFAB_MAP.get(pl.prefab);
      const s = def?.size ?? [1, 1, 1];
      if (inside(new THREE.Vector3(pl.pos[0], pl.pos[1] + s[1] / 2, pl.pos[2]))) sel.add(pl.id);
    }
    this.state.selected = sel;
    this.selectedRailPath = null;
    this.refreshSelection();
    this.refreshProps();
  }

  private startMoveMode(): void {
    this.setMode('move');
  }

  private focusSelected(): void {
    if (!this.state.selected.size) return;
    this.pushViewHistory();
    const pl = this.findPlacement([...this.state.selected][0]);
    if (pl) this.camTarget.set(pl.pos[0], pl.pos[1] + 1, pl.pos[2]);
  }

  // ============================== rail path builder ============================

  private railPaths(): RailPathDef[] {
    return (this.state.stage.railPaths ??= []);
  }

  /** Click in RAIL mode: first click starts a path, later clicks add points. */
  private railAddPoint(point: THREE.Vector3, e?: PointerEvent | MouseEvent): void {
    const step = this.snapStep(e);
    const p = new THREE.Vector3(this.snapTo(point.x, step), point.y, this.snapTo(point.z, step));
    if (!this.railDraft) {
      if (this.railPaths().length >= MAX_RAIL_PATHS) { this.hooks.toast(`RAIL PATH LIMIT ${MAX_RAIL_PATHS} REACHED`); return; }
      this.railDraft = { points: [p], cursor: null, editingId: null, preview: null };
      this.hooks.toast('RAIL: CLICK TO ADD POINTS · ENTER/RMB DONE · ESC CANCEL');
      return;
    }
    if (this.railDraft.points.length >= MAX_RAIL_POINTS) { this.hooks.toast(`RAIL POINT LIMIT ${MAX_RAIL_POINTS}`); return; }
    // editing mode: clicking near an existing point deletes it; clicking
    // near a segment inserts a point there; Ctrl+click duplicates a point
    if (this.railDraft.editingId) {
      const pts = this.railDraft.points;
      const near = pts.findIndex((q) => q.distanceTo(p) < 1.4);
      if (near >= 0) {
        if (e?.ctrlKey || e?.metaKey) {
          // duplicate the point, nudged along the local segment direction
          const prev = pts[(near - 1 + pts.length) % pts.length];
          const next = pts[(near + 1) % pts.length];
          const dir = next.clone().sub(prev);
          if (dir.lengthSq() > 1e-6) {
            const dup = pts[near].clone().add(dir.normalize().multiplyScalar(0.8));
            pts.splice(near + 1, 0, dup);
            this.refreshRailPreview();
            return;
          }
        }
        if (pts.length <= 2) { this.hooks.toast('RAIL NEEDS AT LEAST 2 POINTS'); return; }
        pts.splice(near, 1);
        this.refreshRailPreview();
        return;
      }
      // near a segment (not a point) → insert between its endpoints
      let bestSeg = -1, bestD = 1.4;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        const ab = b.clone().sub(a);
        const t = ab.lengthSq() > 1e-6 ? THREE.MathUtils.clamp(p.clone().sub(a).dot(ab) / ab.lengthSq(), 0, 1) : 0;
        const d = p.distanceTo(a.clone().add(ab.multiplyScalar(t)));
        if (d < bestD) { bestD = d; bestSeg = i; }
      }
      if (bestSeg >= 0 && pts.length < MAX_RAIL_POINTS) {
        pts.splice(bestSeg + 1, 0, p);
        this.refreshRailPreview();
        return;
      }
    }
    this.railDraft.points.push(p);
    this.refreshRailPreview();
  }

  /** Rebuild the live preview tube for the in-progress path (points + cursor). */
  private refreshRailPreview(): void {
    const d = this.railDraft;
    if (!d) return;
    if (d.preview) {
      this.scene.remove(d.preview);
      d.preview.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose?.(); });
      d.preview = null;
    }
    const all = d.cursor ? [...d.points, d.cursor] : [...d.points];
    if (all.length < 2) {
      // single point: show a start marker
      const marker = new THREE.Mesh(
        new THREE.SphereGeometry(0.35, 12, 8),
        new THREE.MeshBasicMaterial({ color: GHOST_OK, transparent: true, opacity: 0.8, toneMapped: false }),
      );
      marker.position.copy(all[0]);
      d.preview = new THREE.Group();
      d.preview.add(marker);
      this.scene.add(d.preview);
      return;
    }
    const rt = sampleRailPath({ id: 'draft', points: all.map((v) => [v.x, v.y, v.z] as [number, number, number]) });
    if (!rt) return;
    d.preview = createRailPathVisual(rt, this.mats, '__draft__', 0x4dffa8);
    // ghost the preview: swap every mesh to the shared ghost material so the
    // draft never tints the shared MaterialLib accent material
    d.preview.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.material = this.ghostMat;
    });
    this.scene.add(d.preview);
  }

  /** Commit the draft as a RailPathDef (or discard when cancel=true). */
  private finishRailDraft(cancel = false): void {
    const d = this.railDraft;
    if (!d) return;
    if (d.preview) { this.scene.remove(d.preview); d.preview = null; }
    const pts = d.points.map((v) => [Math.round(v.x * 100) / 100, Math.round(v.y * 100) / 100, Math.round(v.z * 100) / 100] as [number, number, number]);
    this.railDraft = null;
    if (pts.length < 2) {
      // too few points → restore the original path when this was an edit
      if (d.editingId && this._railEditBackup) {
        this.railPaths().push(this._railEditBackup);
        this._railEditBackup = null;
        this.refreshAll();
        this.markDirty();
      }
      this.hooks.toast('RAIL NEEDS AT LEAST 2 POINTS');
      return;
    }
    // editing keeps the original path's gameplay/visual props
    const base = d.editingId && this._railEditBackup ? this._railEditBackup : null;
    // a fresh path pushes its own undo; an edited path already pushed one
    // when editRailPath() removed the original
    if (!d.editingId) this.pushUndo();
    // endpoint magnet on commit: a drawn path whose start/end lands near a
    // foreign endpoint snaps onto it → guaranteed visual + functional link
    if (!base?.closed) {
      for (const i of [0, pts.length - 1]) {
        if (i < 0 || i >= pts.length) continue;
        const v = new THREE.Vector3(pts[i][0], pts[i][1], pts[i][2]);
        const link = this.nearestForeignRailEndpoint(d.editingId ?? undefined, v, 1.5);
        if (link) pts[i] = [link.x, link.y, link.z] as [number, number, number];
      }
    }
    const def: RailPathDef = { ...(base ?? {}), id: d.editingId ?? newPlacementId(), points: pts };
    this._railEditBackup = null;
    this.railPaths().push(def);
    this.selectedRailPath = def.id;
    this.state.selected.clear();
    this.refreshAll();
    this.markDirty();
    this.hooks.toast(`RAIL PATH SAVED (${pts.length} PTS)`);
  }

  private cancelRailDraft(): void {
    if (this.railDraft?.preview) {
      this.scene.remove(this.railDraft.preview);
      this.railDraft.preview.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose?.(); });
    }
    // cancelling an edit restores the original path
    if (this.railDraft?.editingId && this._railEditBackup) {
      this.railPaths().push(this._railEditBackup);
      this._railEditBackup = null;
      this.refreshAll();
      this.markDirty();
    }
    this.railDraft = null;
  }

  /** Start editing an existing path's control points (reuses the draft flow). */
  private editRailPath(id: string): void {
    const rp = this.railPaths().find((r) => r.id === id);
    if (!rp) return;
    this.pushUndo();
    this.setMode('rail');
    this._railEditBackup = JSON.parse(JSON.stringify(rp));
    this.railDraft = {
      points: rp.points.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
      cursor: null,
      editingId: id,
      preview: null,
    };
    // remove the committed path while editing; finishRailDraft re-adds it
    this.state.stage.railPaths = this.railPaths().filter((r) => r.id !== id);
    this.selectedRailPath = null;
    this.refreshAll();
    this.hooks.toast('EDITING RAIL — CLICK SEGMENT=INSERT · CLICK PT=DELETE · CTRL+CLICK=DUP · ENTER/RMB DONE · ESC CANCEL');
  }

  /** If control point `idx` of `rp` is an endpoint near another path's
   *  endpoint, return that endpoint's exact position (junction magnet).
   *  Returns null when no link applies. */
  private magnetRailEndpoint(rp: RailPathDef, idx: number, p: THREE.Vector3): THREE.Vector3 | null {
    const last = rp.points.length - 1;
    if (rp.closed || (idx !== 0 && idx !== last)) return null;
    return this.nearestForeignRailEndpoint(rp.id, p, 1.5);
  }

  /** Nearest first/last control point of any OTHER rail path within `maxDist`. */
  private nearestForeignRailEndpoint(excludeId: string | undefined, p: THREE.Vector3, maxDist: number): THREE.Vector3 | null {
    let best: THREE.Vector3 | null = null;
    let bestD = maxDist;
    for (const other of this.railPaths()) {
      if (other.id === excludeId || other.closed || other.points.length < 2) continue;
      for (const end of [other.points[0], other.points[other.points.length - 1]]) {
        const v = new THREE.Vector3(end[0], end[1], end[2]);
        const d = v.distanceTo(p);
        if (d < bestD) { bestD = d; best = v; }
      }
    }
    return best;
  }

  /** Q/E/PgUp/PgDn while a rail-point drag is active → adjust THAT point's Y. */
  private nudgeRailPointY(dir: 1 | -1, fine: boolean): boolean {
    const d = this.drag;
    if (d?.kind !== 'railpoint' || d.railPathId === undefined || d.railPointIdx === undefined) return false;
    const rp = this.state.stage.railPaths?.find((r) => r.id === d.railPathId);
    if (!rp || d.railPointIdx >= rp.points.length) return false;
    const lo = this.state.stage.floorY - 10, hi = this.state.stage.floorY + 60;
    const step = fine ? 0.25 : 0.5;
    const p = rp.points[d.railPointIdx];
    rp.points[d.railPointIdx] = [p[0], Math.min(hi, Math.max(lo, p[1] + dir * step)), p[2]];
    this.refreshRailPathVisual(rp.id);
    this.refreshRailHandles();
    this.markDirty();
    return true;
  }

  /** Raycast for rail control-point handles (only present while a path is selected). */
  private pickRailPoint(e: PointerEvent): { pathId: string; idx: number } | null {
    if (!this.railHandles) return null;
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.activeCam());
    const hits = this.raycaster.intersectObject(this.railHandles, true);
    for (const h of hits) {
      const ud = h.object.userData;
      if (typeof ud.seRailPointIdx === 'number' && typeof ud.seRailPathId === 'string') {
        return { pathId: ud.seRailPathId, idx: ud.seRailPointIdx };
      }
    }
    return null;
  }

  /** Raycast for committed rail path tubes. */
  private pickRailPath(e: PointerEvent): string | null {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.activeCam());
    const hits = this.raycaster.intersectObjects(this.scene.children, true)
      .filter((h) => typeof h.object.userData.seRailPathId === 'string' && h.object.userData.seRailPathId !== '__draft__');
    return hits.length ? (hits[0].object.userData.seRailPathId as string) : null;
  }

  /** Replace just one path's visual group inside levelRoot (live edit feedback). */
  private refreshRailPathVisual(pathId: string): void {
    const rp = this.railPaths().find((r) => r.id === pathId);
    if (!rp) return;
    // remove stale meshes for this path
    const kill: THREE.Object3D[] = [];
    this.levelRoot.traverse((o) => {
      if (o.userData.seRailPathId === pathId) kill.push(o);
    });
    for (const o of kill) {
      o.parent?.remove(o);
      o.traverse((c) => { const m = c as THREE.Mesh; m.geometry?.dispose?.(); });
    }
    const rt = sampleRailPath(rp);
    if (!rt) return;
    const vis = createRailPathVisual(rt, this.mats, pathId, rp.color);
    this.levelRoot.add(vis);
  }

  /** Control-point handle spheres shown while a rail path is selected. */
  private refreshRailHandles(): void {
    if (this.railHandles) {
      this.scene.remove(this.railHandles);
      this.railHandles.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose?.(); });
      (this.railHandles.userData._materials as THREE.Material[] | undefined)?.forEach((m) => m.dispose());
      this.railHandles = null;
    }
    if (!this.selectedRailPath) return;
    const rp = this.railPaths().find((r) => r.id === this.selectedRailPath);
    if (!rp) return;
    const g = new THREE.Group();
    const geo = new THREE.SphereGeometry(0.45, 10, 8);
    const mat = new THREE.MeshBasicMaterial({ color: GHOST_SEL, transparent: true, opacity: 0.9, depthTest: false });
    // endpoints that sit on another path's endpoint glow gold — junction link
    const linkedMat = new THREE.MeshBasicMaterial({ color: 0xffc94d, transparent: true, opacity: 0.95, depthTest: false });
    const lastIdx = rp.points.length - 1;
    rp.points.forEach((p, i) => {
      const isEnd = !rp.closed && (i === 0 || i === lastIdx);
      const m = new THREE.Mesh(geo, isEnd && this.railEndpointLinked(rp, i) ? linkedMat : mat);
      m.position.set(p[0], p[1], p[2]);
      m.userData.seRailPathId = rp.id;
      m.userData.seRailPointIdx = i;
      m.renderOrder = 999;
      g.add(m);
    });
    this.railHandles = g;
    this.scene.add(g);
    g.userData._materials = [mat, linkedMat];
  }

  /** True when endpoint `idx` of `rp` coincides with a foreign path endpoint
   *  (i.e. resolveRailLinks will connect them). */
  private railEndpointLinked(rp: RailPathDef, idx: number): boolean {
    const p = rp.points[idx];
    if (!p) return false;
    const v = new THREE.Vector3(p[0], p[1], p[2]);
    for (const other of this.railPaths()) {
      if (other.id === rp.id || other.closed || other.points.length < 2) continue;
      for (const end of [other.points[0], other.points[other.points.length - 1]]) {
        const w = new THREE.Vector3(end[0], end[1], end[2]);
        if (w.distanceTo(v) < 0.75) return true;
      }
    }
    return false;
  }

  private deleteRailPath(): void {
    if (!this.selectedRailPath) return;
    this.pushUndo();
    this.state.stage.railPaths = this.railPaths().filter((r) => r.id !== this.selectedRailPath);
    this.selectedRailPath = null;
    this.refreshAll();
    this.markDirty();
  }

  private duplicateRailPath(): void {
    const rp = this.railPaths().find((r) => r.id === this.selectedRailPath);
    if (!rp) return;
    if (this.railPaths().length >= MAX_RAIL_PATHS) { this.hooks.toast(`RAIL PATH LIMIT ${MAX_RAIL_PATHS} REACHED`); return; }
    this.pushUndo();
    const copy: RailPathDef = JSON.parse(JSON.stringify(rp));
    copy.id = newPlacementId();
    copy.points = copy.points.map((p) => [p[0] + 2, p[1], p[2] + 2] as [number, number, number]);
    this.railPaths().push(copy);
    this.selectedRailPath = copy.id;
    this.refreshAll();
    this.markDirty();
  }

  private reverseRailPath(): void {
    const rp = this.railPaths().find((r) => r.id === this.selectedRailPath);
    if (!rp) return;
    this.pushUndo();
    rp.points.reverse();
    rp.reverse = !rp.reverse;
    this.refreshAll();
    this.markDirty();
  }

  /** SMOOTH CURVE: re-sample the spline and replace control points with a
   *  denser, smoother set (keeps the same overall shape). */
  private smoothRailPath(rp: RailPathDef): void {
    const rt = sampleRailPath(rp);
    if (!rt) return;
    this.pushUndo();
    const target = Math.min(MAX_RAIL_POINTS, Math.max(6, rp.points.length * 2));
    const pts: [number, number, number][] = [];
    for (let i = 0; i < target; i++) {
      const { pos } = railPathPointAt(rt, (i / (target - 1)) * rt.length);
      pts.push(pos);
    }
    rp.points = pts;
    this.rebuildLevel(); this.refreshRailHandles(); this.markDirty();
    this.hooks.toast(`SMOOTHED → ${pts.length} PTS`);
  }

  /** FLAT Y: collapse all control points onto the first point's height. */
  private flatRailPath(rp: RailPathDef): void {
    this.pushUndo();
    const y = rp.points[0][1];
    for (const p of rp.points) p[1] = y;
    this.rebuildLevel(); this.refreshRailHandles(); this.markDirty();
  }

  // ============================== undo/redo ====================================

  private pushUndo(): void {
    this.pushUndoBase(this.takeSnapshot());
  }
  private undo(): void {
    const prev = this.state.undo.pop();
    if (!prev) return;
    this.state.redo.push(this.takeSnapshot());
    this.restoreSnapshot(prev);
    this.afterHistoryJump();
  }
  private redo(): void {
    const next = this.state.redo.pop();
    if (!next) return;
    this.state.undo.push(this.takeSnapshot());
    this.restoreSnapshot(next);
    this.afterHistoryJump();
  }

  /** Shared tail for undo/redo: selection may point at vanished objects. */
  private afterHistoryJump(): void {
    const ids = new Set(this.state.stage.placements.map((p) => p.id));
    for (const id of [...this.state.selected]) if (!ids.has(id)) this.state.selected.delete(id);
    if (this.selectedRailPath && !this.railPaths().some((r) => r.id === this.selectedRailPath)) {
      this.selectedRailPath = null;
    }
    this.syncEnvVisuals();
    this.refreshAll(); this.markDirty();
  }

  // ============================== selection ====================================

  private findPlacement(id: string): CustomStagePlacement | undefined {
    return this.state.stage.placements.find((p) => p.id === id);
  }

  /** Tag rebuilt meshes with their placement id for picking. */
  private tagPlacementMeshes(): void {
    // buildCustomStage doesn't tag meshes; re-tag by rebuilding per-placement
    // is expensive — instead we tag during a second lightweight pass:
    // ghost/selection visuals are enough for MVP picking via proxy boxes.
  }

  private refreshSelection(): void {
    const sc = this.uiRoot.querySelector('.se-selcount') as HTMLElement | null;
    if (sc) sc.textContent = this.selectedRailPath ? '1 RAIL' : this.state.selected.size ? `${this.state.selected.size} SEL` : '';
    if (this.selBox) { this.scene.remove(this.selBox); this.selBox = null; }
    this.refreshRailHandles();
    if (!this.state.selected.size) {
      if (this.xrayMode) this.applyXray();
      this.refreshTranslateGizmo();
      this.refreshProps();
      this.refreshOutliner();
      return;
    }
    // union box of selected placements
    const box = new THREE.Box3();
    for (const id of this.state.selected) {
      const pl = this.findPlacement(id);
      if (!pl) continue;
      const def = PREFAB_MAP.get(pl.prefab);
      const s = def?.size ?? [1, 1, 1];
      const c = new THREE.Vector3(pl.pos[0], pl.pos[1] + s[1] / 2, pl.pos[2]);
      box.expandByPoint(new THREE.Vector3(c.x - s[0] / 2, c.y - s[1] / 2, c.z - s[2] / 2));
      box.expandByPoint(new THREE.Vector3(c.x + s[0] / 2, c.y + s[1] / 2, c.z + s[2] / 2));
    }
    if (!box.isEmpty()) {
      this.selBox = new THREE.Box3Helper(box, GHOST_SEL);
      this.selBox.userData.seEnv = true;
      this.scene.add(this.selBox);
    }
    this.refreshTranslateGizmo();
    if (this.xrayMode) this.applyXray();
    // mid-drag the props/outliner DOM would be rebuilt every mousemove —
    // defer to the pointer-up refresh instead
    if (!this.drag) {
      this.refreshProps();
      this.refreshOutliner();
    }
  }

  // ============================== property panel ===============================

  private refreshProps(): void {
    this.propEl.innerHTML = '';
    // rail path selected → path property panel
    if (this.selectedRailPath) {
      const rp = this.railPaths().find((r) => r.id === this.selectedRailPath);
      if (rp) { this.buildRailPathProps(rp); return; }
      this.selectedRailPath = null;
    }
    if (!this.state.selected.size) {
      // no selection → show stage environment controls instead of a dead end
      const wrap = document.createElement('div');
      wrap.innerHTML = `
        <div style="font-size:9px;color:#5f7792;letter-spacing:1px;margin-bottom:6px;">ENVIRONMENT</div>
        <div class="env-rows"></div>
        <div class="env-picker" style="display:none;margin-top:6px;"></div>
        <div style="font-size:9px;color:#5f7792;letter-spacing:1px;margin:10px 0 4px;">BUILD BOUNDS</div>
        <div class="bounds-rows" style="display:grid;grid-template-columns:1fr 1fr;gap:4px;"></div>
        <div style="font-size:9px;color:#5f7792;line-height:1.5;margin-top:8px;">CLICK OBJECT OR PICK PALETTE ITEM</div>`;
      const rows = wrap.querySelector('.env-rows') as HTMLElement;
      for (const f of ENV_FIELDS) {
        const row = document.createElement('button');
        row.className = 'env-row';
        row.dataset.env = f;
        row.style.cssText = 'display:flex;align-items:center;gap:8px;width:100%;padding:5px 6px;margin:2px 0;background:rgba(14,22,42,.7);border:1px solid rgba(90,120,160,.25);cursor:pointer;font-family:inherit;';
        row.innerHTML = `<span class="env-swatch" style="width:22px;height:22px;border:1px solid rgba(255,255,255,.25);flex-shrink:0;"></span>
          <span class="env-label" style="flex:1;text-align:left;font-size:9px;letter-spacing:1px;color:#7d93ad;">${ENV_LABELS[f]}</span>
          <span class="env-hex" style="font-size:9px;color:#9fb4cc;font-family:monospace;"></span>`;
        row.addEventListener('click', () => this.toggleEnvPicker(f));
        rows.appendChild(row);
      }
      this.propEl.appendChild(wrap);
      this.envPickerEl = wrap.querySelector('.env-picker') as HTMLElement;
      this.refreshEnvRows();
      this.buildBoundsRows(wrap.querySelector('.bounds-rows') as HTMLElement);
      if (this.envOpenField) this.showEnvPicker(this.envOpenField);
      return;
    }
    const ids = [...this.state.selected];
    const first = this.findPlacement(ids[0]);
    if (!first) return;
    const def = PREFAB_MAP.get(first.prefab);
    // multi-select: fields that differ across the selection show MIXED and
    // stay blank — typing a value applies it to every selected object
    const selAll = ids.map((id) => this.findPlacement(id)).filter((p): p is CustomStagePlacement => !!p && !p.locked);
    const mixed = (get: (p: CustomStagePlacement) => unknown): boolean =>
      selAll.length > 1 && selAll.some((p) => get(p) !== get(first));
    const numField = (raw: string): string => (raw === '' ? '' : raw);
    const vPos = [0, 1, 2].map((i) => (mixed((p) => p.pos[i]) ? '' : numField(first.pos[i].toFixed(2))));
    const vScl = [0, 1, 2].map((i) => (mixed((p) => p.scale[i]) ? '' : numField(String(first.scale[i]))));
    const vRot = mixed((p) => p.rotY) ? '' : String(Math.round(first.rotY * 180 / Math.PI));
    const vCol = mixed((p) => p.color ?? -1) ? '' : (first.color !== undefined ? '#' + first.color.toString(16).padStart(6, '0') : '');
    const vColl = mixed((p) => p.collection ?? '') ? '' : (first.collection ?? '');
    const wrap = document.createElement('div');
    wrap.innerHTML = `
      <div style="font-size:10px;letter-spacing:1px;color:#ffc94d;margin-bottom:6px;">${def?.name ?? first.prefab} ${ids.length > 1 ? `×${ids.length}` : ''}</div>
      <div class="pp-row" style="display:flex;gap:4px;margin-bottom:4px;">
        <button data-a="dup" style="${miniBtn}">DUP</button>
        <button data-a="del" style="${miniBtn};color:#ff8d9a;">DEL</button>
        <button data-a="lock" style="${miniBtn}">LOCK</button>
        <button data-a="hide" style="${miniBtn}">HIDE</button>
      </div>
      ${(['x', 'y', 'z'] as const).map((ax, i) => `
        <label style="font-size:9px;color:#7d93ad;">${ax.toUpperCase()}</label>
        <input data-f="pos${i}" type="number" step="0.5" value="${vPos[i]}" placeholder="mixed" style="${numCss}"/>
      `).join('')}
      <label style="font-size:9px;color:#7d93ad;">ROT Y</label>
      <input data-f="rot" type="number" step="15" value="${vRot}" placeholder="mixed" style="${numCss}"/>
      ${(['x', 'y', 'z'] as const).map((ax, i) => `
        <label style="font-size:9px;color:#7d93ad;">SCALE ${ax.toUpperCase()}</label>
        <input data-f="scl${i}" type="number" step="0.1" min="0.05" max="20" value="${vScl[i]}" placeholder="mixed" style="${numCss}"/>
      `).join('')}
      <label style="font-size:9px;color:#7d93ad;">COLLECTION</label>
      <input data-f="collection" type="text" maxlength="40" list="se-collist" value="${vColl}" placeholder="mixed / none" style="${numCss}"/>
      <datalist id="se-collist">${this.collectionNames().map((n) => `<option value="${escapeHtml(n)}"></option>`).join('')}</datalist>
      ${def?.params ? Object.entries(def.params).map(([k, spec]) => {
        const pMixed = mixed((p) => p.params?.[k] ?? spec.def);
        const pVal = pMixed ? '' : String(first.params?.[k] ?? spec.def);
        return `
        <label style="font-size:9px;color:#7d93ad;">${spec.label}</label>
        ${typeof spec.def === 'boolean'
          ? `<input data-p="${k}" type="checkbox" ${first.params?.[k] === true ? 'checked' : ''}/>`
          : `<input data-p="${k}" type="number" step="${typeof spec.def === 'number' && spec.def < 2 ? 0.1 : 1}" value="${pVal}" placeholder="mixed" style="${numCss}"/>`}
      `; }).join('') : ''}
      <label style="font-size:9px;color:#7d93ad;">COLOR (HEX)</label>
      <input data-f="color" type="text" maxlength="7" value="${vCol}" placeholder="#2fe6ff / mixed" style="${numCss}"/>
      <label style="font-size:9px;color:#7d93ad;">METALNESS (0-1)</label>
      <input data-f="matM" type="number" step="0.1" min="0" max="1" value="${mixed((p) => p.mat?.metal ?? -1) ? '' : (first.mat?.metal ?? '')}" placeholder="mixed" style="${numCss}"/>
      <label style="font-size:9px;color:#7d93ad;">ROUGHNESS (0-1)</label>
      <input data-f="matR" type="number" step="0.1" min="0" max="1" value="${mixed((p) => p.mat?.rough ?? -1) ? '' : (first.mat?.rough ?? '')}" placeholder="mixed" style="${numCss}"/>
    `;
    this.propEl.appendChild(wrap);
    wrap.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      const a = (b as HTMLElement).dataset.a;
      if (a === 'dup') this.duplicateSelected();
      else if (a === 'del') this.deleteSelected();
      else if (a === 'lock') { this.toggleFlag('locked'); }
      else if (a === 'hide') { this.toggleFlag('hidden'); }
    }));
    wrap.querySelectorAll('input').forEach((inp) => {
      inp.addEventListener('change', () => this.applyProp(inp as HTMLInputElement));
    });
  }

  // ---- rail path property panel ---------------------------------------------

  private buildRailPathProps(rp: RailPathDef): void {
    const wrap = document.createElement('div');
    wrap.innerHTML = `
      <div style="font-size:10px;letter-spacing:1px;color:#4dffa8;margin-bottom:6px;">RAIL PATH · ${rp.points.length} PTS</div>
      <div class="pp-row" style="display:flex;gap:4px;margin-bottom:4px;flex-wrap:wrap;">
        <button data-a="edit" style="${miniBtn};color:#4dffa8;">EDIT PTS</button>
        <button data-a="dup" style="${miniBtn}">DUP</button>
        <button data-a="rev" style="${miniBtn}">REVERSE</button>
        <button data-a="smooth" style="${miniBtn}">SMOOTH</button>
        <button data-a="flat" style="${miniBtn}">FLAT Y</button>
        <button data-a="del" style="${miniBtn};color:#ff8d9a;">DEL</button>
      </div>
      <label style="font-size:9px;color:#7d93ad;">NAME</label>
      <input data-rp="name" type="text" maxlength="40" value="${rp.name ?? ''}" placeholder="RAIL PATH" style="${numCss}"/>
      <label style="font-size:9px;color:#7d93ad;">RAIL TYPE</label>
      <select data-rp="railType" style="${numCss}">
        ${RAIL_TYPES.map((t) => `<option value="${t.id}" ${rp.railType === t.id ? 'selected' : ''}>${t.label}</option>`).join('')}
      </select>
      <label style="font-size:9px;color:#7d93ad;">SPEED</label>
      <input data-rp="speed" type="number" step="1" min="6" max="80" value="${rp.speed ?? ''}" placeholder="22" style="${numCss}"/>
      <label style="font-size:9px;color:#7d93ad;">TENSION (CURVE)</label>
      <input data-rp="tension" type="number" step="0.1" min="0.2" max="2.5" value="${rp.tension ?? 1}" style="${numCss}"/>
      <label style="font-size:9px;color:#7d93ad;">BANK (MAX °)</label>
      <input data-rp="bank" type="number" step="5" min="0" max="60" value="${rp.bank ?? 34}" style="${numCss}"/>
      <label style="font-size:9px;color:#7d93ad;">REVIVAL ROUTE (ENERGY DROP)</label>
      <select data-rp="revival" style="${numCss}">
        <option value="-1" ${rp.revival ? '' : 'selected'}>NONE — NORMAL RAIL</option>
        ${([0, 1] as const).flatMap((sd) => ([0, 1, 2] as const).map((sl) =>
          `<option value="${sd * 3 + sl}" ${rp.revival && rp.revival.side === sd && rp.revival.slot === sl ? 'selected' : ''}>${sd === 0 ? 'LEFT' : 'RIGHT'} · ${['UPPER', 'CENTER', 'LOWER'][sl]}</option>`)).join('')}
      </select>
      <label style="font-size:9px;color:#7d93ad;">COLOR (HEX)</label>
      <input data-rp="color" type="text" maxlength="7" value="${rp.color !== undefined ? '#' + rp.color.toString(16).padStart(6, '0') : ''}" placeholder="#2fe6ff" style="${numCss}"/>
      <div style="display:flex;gap:12px;margin-top:4px;">
        <label style="font-size:9px;color:#7d93ad;display:flex;gap:4px;align-items:center;"><input data-rp="closed" type="checkbox" ${rp.closed ? 'checked' : ''}/> LOOP</label>
        <label style="font-size:9px;color:#7d93ad;display:flex;gap:4px;align-items:center;"><input data-rp="reverse" type="checkbox" ${rp.reverse ? 'checked' : ''}/> REVERSE</label>
      </div>
      <div style="font-size:9px;color:#5f7792;line-height:1.5;margin-top:8px;">H = AIR PLACE TOGGLE (GUIDE POLE + HEIGHT LABEL) · ALT+CLICK ALSO WORKS · Q/E/PgUP/PGDN = AIR HEIGHT · DRAG POINT = MOVE (KEEPS HEIGHT) · SHIFT+DRAG = HEIGHT · ALT+DRAG = FREE 3D · Q/E = POINT HEIGHT · ENDPOINTS NEAR OTHER RAILS AUTO-LINK (GOLD) · ENTER/RMB DONE</div>`;
    this.propEl.appendChild(wrap);
    wrap.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      const a = (b as HTMLElement).dataset.a;
      if (a === 'edit') this.editRailPath(rp.id);
      else if (a === 'dup') this.duplicateRailPath();
      else if (a === 'rev') this.reverseRailPath();
      else if (a === 'smooth') this.smoothRailPath(rp);
      else if (a === 'flat') this.flatRailPath(rp);
      else if (a === 'del') this.deleteRailPath();
    }));
    wrap.querySelectorAll('input, select').forEach((inp) => {
      inp.addEventListener('change', () => this.applyRailProp(inp as HTMLInputElement, rp));
    });
  }

  private applyRailProp(inp: HTMLInputElement, rp: RailPathDef): void {
    const f = inp.dataset.rp;
    if (!f) return;
    this.pushUndo();
    if (f === 'name') rp.name = inp.value.slice(0, 40) || undefined;
    else if (f === 'speed') {
      const raw = inp.value.trim();
      const v = this.parseNum(raw, NaN);
      if (raw !== '' && Number.isFinite(v)) rp.speed = Math.min(80, Math.max(6, v)); else delete rp.speed;
    } else if (f === 'tension') {
      const raw = inp.value.trim();
      const v = this.parseNum(raw, NaN);
      rp.tension = raw !== '' && Number.isFinite(v) ? Math.min(2.5, Math.max(0.2, v)) : 1;
    } else if (f === 'color') {
      const v = inp.value.trim().replace('#', '');
      const n = parseInt(v, 16);
      if (!Number.isNaN(n) && n >= 0 && n <= 0xffffff) rp.color = n; else delete rp.color;
    } else if (f === 'closed') rp.closed = (inp as HTMLInputElement).checked || undefined;
    else if (f === 'reverse') rp.reverse = (inp as HTMLInputElement).checked || undefined;
    else if (f === 'railType') rp.railType = inp.value || undefined;
    else if (f === 'bank') {
      const raw = inp.value.trim();
      const v = this.parseNum(raw, NaN);
      rp.bank = raw !== '' && Number.isFinite(v) ? Math.min(60, Math.max(0, v)) : 34;
    } else if (f === 'revival') {
      const v = Number(inp.value);
      if (v >= 0 && v <= 5) {
        rp.revival = { side: (Math.floor(v / 3) as 0 | 1), slot: (v % 3) as 0 | 1 | 2 };
      } else {
        delete rp.revival;
      }
    }
    this.rebuildLevel(); this.refreshRailHandles(); this.markDirty();
  }

  /** Parse an authored number — 0, negatives and decimals are all valid;
   *  only blank/NaN/Infinity fall back to `fallback`. */
  private parseNum(raw: string, fallback: number): number {
    const n = Number(raw);
    return Number.isFinite(n) ? n : fallback;
  }

  private applyProp(inp: HTMLInputElement): void {
    const f = inp.dataset.f, pk = inp.dataset.p;
    this.pushUndo();
    const touched: CustomStagePlacement[] = [];
    // colour/material/param edits change baked materials — those objects get
    // a single-subtree visual rebuild instead of just a transform sync
    const needsVisualRebuild = new Set<string>();
    for (const id of this.state.selected) {
      const pl = this.findPlacement(id);
      if (!pl || pl.locked) continue;
      touched.push(pl);
      if (pk) {
        needsVisualRebuild.add(pl.id);
        const def = PREFAB_MAP.get(pl.prefab);
        const spec = def?.params?.[pk];
        if (!spec) continue;
        if (spec.def === true || spec.def === false) pl.params = { ...pl.params, [pk]: (inp as HTMLInputElement).checked };
        else if (typeof spec.def === 'number') {
          const n = this.parseNum(inp.value, spec.def);
          pl.params = { ...pl.params, [pk]: Math.min(spec.max ?? Infinity, Math.max(spec.min ?? -Infinity, n)) };
        } else pl.params = { ...pl.params, [pk]: inp.value };
      } else if (f === 'rot') {
        pl.rotY = this.parseNum(inp.value, pl.rotY * 180 / Math.PI) * Math.PI / 180;
      } else if (f === 'color') {
        needsVisualRebuild.add(pl.id);
        const v = inp.value.trim().replace('#', '');
        const n = parseInt(v, 16);
        if (!Number.isNaN(n) && n >= 0 && n <= 0xffffff) pl.color = n; else delete pl.color;
      } else if (f === 'collection') {
        const v = inp.value.trim().slice(0, 40);
        if (v) pl.collection = v; else delete pl.collection;
      } else if (f === 'matM' || f === 'matR') {
        needsVisualRebuild.add(pl.id);
        const raw = inp.value.trim();
        const mat = { ...(pl.mat ?? {}) };
        if (raw === '') {
          if (f === 'matM') delete mat.metal; else delete mat.rough;
        } else {
          const n = this.parseNum(raw, NaN);
          if (Number.isFinite(n)) {
            const c = Math.min(1, Math.max(0, n));
            if (f === 'matM') mat.metal = c; else mat.rough = c;
          }
        }
        if (mat.metal !== undefined || mat.rough !== undefined) pl.mat = mat; else delete pl.mat;
      } else if (f?.startsWith('pos')) {
        const i = Number(f[3]);
        pl.pos[i] = snap(this.parseNum(inp.value, pl.pos[i]));
      } else if (f?.startsWith('scl')) {
        const i = Number(f[3]);
        pl.scale[i] = Math.min(20, Math.max(0.05, this.parseNum(inp.value, pl.scale[i])));
      }
    }
    // transform-only edits sync the live subtree; material/param edits get a
    // single-object visual rebuild (still no full-stage rebuild)
    for (const pl of touched) {
      if (needsVisualRebuild.has(pl.id)) this.rebuildPlacementVisual(pl);
      else this.syncPlacementVisual(pl);
    }
    this.flushPhysics();
    this.refreshSelection();
    this.markDirty();
  }

  /** BUILD BOUNDS inputs — widen the buildable area (max span 400). */
  private buildBoundsRows(el: HTMLElement): void {
    const b = this.state.stage.bounds;
    const fields: [keyof typeof b, string][] = [
      ['minX', 'MIN X'], ['maxX', 'MAX X'], ['minZ', 'MIN Z'], ['maxZ', 'MAX Z'],
    ];
    for (const [k, label] of fields) {
      const row = document.createElement('label');
      row.style.cssText = 'font-size:8px;color:#5f7792;letter-spacing:1px;';
      row.innerHTML = `${label}<input data-b="${k}" type="number" step="4" value="${b[k]}" style="${numCss};margin:2px 0 0;"/>`;
      el.appendChild(row);
    }
    el.querySelectorAll('input').forEach((inp) => {
      inp.addEventListener('change', () => this.applyBounds(inp as HTMLInputElement));
    });
  }

  private applyBounds(inp: HTMLInputElement): void {
    const k = inp.dataset.b as 'minX' | 'maxX' | 'minZ' | 'maxZ' | undefined;
    if (!k) return;
    const raw = inp.value.trim();
    const v = raw === '' ? NaN : Math.round(Number(raw));
    if (!Number.isFinite(v)) { this.refreshProps(); return; }
    this.pushUndo();
    const b = this.state.stage.bounds;
    // clamp into a sane arena and keep min < max with <=400 span
    const fixed = { ...b, [k]: THREE.MathUtils.clamp(v, -200, 200) };
    if (fixed.maxX - fixed.minX > 400) fixed[k] = k === 'minX' ? fixed.maxX - 400 : fixed.minX + 400;
    if (fixed.maxZ - fixed.minZ > 400) fixed[k] = k === 'minZ' ? fixed.maxZ - 400 : fixed.minZ + 400;
    if (fixed.maxX <= fixed.minX) fixed[k] = k === 'minX' ? fixed.maxX - 8 : fixed.minX + 8;
    if (fixed.maxZ <= fixed.minZ) fixed[k] = k === 'minZ' ? fixed.maxZ - 8 : fixed.minZ + 8;
    this.state.stage.bounds = fixed;
    this.rebuildLevel();
    this.refreshProps();
    this.markDirty();
  }

  // ---- environment HSV picker ----------------------------------------------

  private envOpenField: EnvField | null = null;
  private envPickerEl: HTMLElement | null = null;
  private envH = 200; private envS = 0.8; private envV = 0.9;
  private envPadEl: HTMLElement | null = null;
  private envDotEl: HTMLElement | null = null;
  private envHueEl: HTMLInputElement | null = null;
  private envHexEl: HTMLInputElement | null = null;

  private envHexOf(f: EnvField): number {
    return this.state.stage[f] ?? (f === 'accent' ? 0x2fe6ff : 0x0a1830);
  }

  private refreshEnvRows(): void {
    this.propEl.querySelectorAll<HTMLElement>('.env-row').forEach((row) => {
      const f = row.dataset.env as EnvField;
      const hex = this.envHexOf(f);
      const sw = row.querySelector('.env-swatch') as HTMLElement;
      const hx = row.querySelector('.env-hex') as HTMLElement;
      sw.style.background = '#' + hex.toString(16).padStart(6, '0');
      hx.textContent = '#' + hex.toString(16).padStart(6, '0');
      row.style.borderColor = this.envOpenField === f ? 'rgba(47,230,255,.7)' : 'rgba(90,120,160,.25)';
      row.style.background = this.envOpenField === f ? 'rgba(47,230,255,.15)' : 'rgba(14,22,42,.7)';
    });
  }

  private toggleEnvPicker(f: EnvField): void {
    this.envOpenField = this.envOpenField === f ? null : f;
    this.refreshEnvRows();
    if (this.envPickerEl) {
      if (this.envOpenField) this.showEnvPicker(this.envOpenField);
      else this.envPickerEl.style.display = 'none';
    }
  }

  private showEnvPicker(f: EnvField): void {
    if (!this.envPickerEl) return;
    this.envPickerEl.style.display = 'block';
    const [h, s, v] = hexToHsv(this.envHexOf(f));
    this.envH = h; this.envS = s; this.envV = v;
    const hueCss = `linear-gradient(to right, ${[0, 60, 120, 180, 240, 300, 360].map((x) => `hsl(${x},100%,50%)`).join(',')})`;
    this.envPickerEl.innerHTML = `
      <div class="env-pad" style="position:relative;width:100%;height:78px;cursor:crosshair;border:1px solid rgba(90,120,160,.4);background:linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,hsl(${Math.round(h)},100%,50%));">
        <div class="env-dot" style="position:absolute;width:10px;height:10px;border-radius:50%;background:#fff;border:2px solid rgba(0,0,0,.6);transform:translate(-50%,-50%);pointer-events:none;"></div>
      </div>
      <input class="env-hue" type="range" min="0" max="360" value="${Math.round(h)}" style="width:100%;margin-top:5px;accent-color:#2fe6ff;"/>
      <div style="display:flex;gap:6px;margin-top:6px;align-items:center;">
        <input class="env-hexin" type="text" maxlength="7" value="#${this.envHexOf(f).toString(16).padStart(6, '0')}" style="flex:1;background:rgba(10,16,32,.8);border:1px solid rgba(90,120,160,.3);color:#e8f4ff;padding:4px 6px;font-size:10px;font-family:monospace;outline:none;"/>
        <button class="env-ok" style="padding:4px 8px;font-size:9px;letter-spacing:1px;font-family:inherit;cursor:pointer;background:rgba(47,230,255,.2);border:1px solid rgba(47,230,255,.6);color:#e8f4ff;">DONE</button>
      </div>
      <div class="env-presets" style="display:flex;flex-wrap:wrap;gap:4px;margin-top:6px;"></div>`;
    this.envPadEl = this.envPickerEl.querySelector('.env-pad') as HTMLElement;
    this.envDotEl = this.envPickerEl.querySelector('.env-dot') as HTMLElement;
    this.envHueEl = this.envPickerEl.querySelector('.env-hue') as HTMLInputElement;
    this.envHexEl = this.envPickerEl.querySelector('.env-hexin') as HTMLInputElement;
    this.envHueEl.style.background = hueCss;
    this.syncEnvDot();
    // SV pad drag
    const padUpdate = (e: PointerEvent): void => {
      const r = this.envPadEl!.getBoundingClientRect();
      this.envS = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      this.envV = Math.min(1, Math.max(0, 1 - (e.clientY - r.top) / r.height));
      this.syncEnvDot();
      this.applyEnvLive();
    };
    this.envPadEl.addEventListener('pointerdown', (e) => {
      this.envPadEl!.setPointerCapture(e.pointerId);
      padUpdate(e);
      const mv = (ev: PointerEvent) => padUpdate(ev);
      const up = () => {
        this.envPadEl!.removeEventListener('pointermove', mv);
        this.envPadEl!.removeEventListener('pointerup', up);
        this.commitEnv();
      };
      this.envPadEl!.addEventListener('pointermove', mv);
      this.envPadEl!.addEventListener('pointerup', up);
    });
    // hue slider
    this.envHueEl.addEventListener('input', () => {
      this.envH = Number(this.envHueEl!.value);
      this.envPadEl!.style.background = `linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,hsl(${Math.round(this.envH)},100%,50%))`;
      this.syncEnvDot();
      this.applyEnvLive();
    });
    this.envHueEl.addEventListener('change', () => this.commitEnv());
    // hex input
    this.envHexEl.addEventListener('change', () => {
      const n = parseInt(this.envHexEl!.value.replace('#', ''), 16);
      if (!Number.isNaN(n) && n >= 0 && n <= 0xffffff) {
        const [h, s, v] = hexToHsv(n);
        this.envH = h; this.envS = s; this.envV = v;
        this.syncEnvDot();
        this.applyEnvLive();
        this.commitEnv();
      }
    });
    // presets
    for (const p of ENV_PRESETS) {
      const b = document.createElement('button');
      b.style.cssText = `width:20px;height:20px;border:1px solid rgba(255,255,255,.25);background:#${p.toString(16).padStart(6, '0')};cursor:pointer;padding:0;`;
      b.title = '#' + p.toString(16).padStart(6, '0');
      b.addEventListener('click', () => {
        const [h, s, v] = hexToHsv(p);
        this.envH = h; this.envS = s; this.envV = v;
        this.envHexEl!.value = '#' + p.toString(16).padStart(6, '0');
        this.envHueEl!.value = String(Math.round(h));
        this.envPadEl!.style.background = `linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,hsl(${Math.round(h)},100%,50%))`;
        this.syncEnvDot();
        this.applyEnvLive();
        this.commitEnv();
      });
      this.envPickerEl.querySelector('.env-presets')!.appendChild(b);
    }
    // DONE closes the picker
    this.envPickerEl.querySelector('.env-ok')!.addEventListener('click', () => this.toggleEnvPicker(f));
    this.refreshEnvRows();
  }

  private syncEnvDot(): void {
    if (this.envDotEl) {
      this.envDotEl.style.left = `${this.envS * 100}%`;
      this.envDotEl.style.top = `${(1 - this.envV) * 100}%`;
    }
    if (this.envHexEl && document.activeElement !== this.envHexEl) {
      this.envHexEl.value = '#' + hsvToHex(this.envH, this.envS, this.envV).toString(16).padStart(6, '0');
    }
  }

  /** Write the picker's HSV colour into the stage + live-tint the backdrop. */
  private applyEnvLive(): void {
    if (!this.envOpenField) return;
    const n = hsvToHex(this.envH, this.envS, this.envV);
    this.writeEnvColor(this.envOpenField, n);
  }

  /** Commit: rebuild level so accent recolours placed parts, then refresh rows. */
  private commitEnv(): void {
    if (this.envUndoSnap) { this.pushUndoBase(this.envUndoSnap); this.envUndoSnap = null; }
    // accent feeds the shared material lib — rebuild it once per commit,
    // never per pointermove, and release the previous lib's GL resources
    this.mats.dispose();
    this.mats = createMaterialLib(this.state.stage.accent);
    this.rebuildLevel();
    this.refreshGhost();
    this.refreshEnvRows();
    this.markDirty();
  }

  private writeEnvColor(f: EnvField, n: number): void {
    // first live edit of a picker session snapshots pre-edit state for undo
    if (!this.envUndoSnap) this.envUndoSnap = this.takeSnapshot();
    if (f === 'accent') this.state.stage.accent = n;
    else this.state.stage[f] = n;
    this.syncEnvVisuals();
    this.refreshEnvRows();
    this.markDirty();
  }

  private toggleFlag(flag: 'locked' | 'hidden'): void {
    this.pushUndo();
    for (const id of this.state.selected) {
      const pl = this.findPlacement(id);
      if (pl) pl[flag] = !pl[flag];
    }
    this.refreshAll(); this.markDirty();
  }

  // ============================== ghost ========================================

  private refreshGhost(): void {
    if (this.ghost) { this.scene.remove(this.ghost); this.ghost = null; }
    if (!this.state.activePrefab) return;
    const def = PREFAB_MAP.get(this.state.activePrefab);
    if (!def) return;
    const g = new THREE.Group();
    if (def.skipVisual) {
      // magnetic/gimmick prefabs have no editor visual — show a footprint ghost
      const [w, h, d] = def.size;
      const proxy = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this.ghostMat);
      proxy.position.y = h / 2;
      g.add(proxy);
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(proxy.geometry),
        new THREE.LineBasicMaterial({ color: GHOST_OK, transparent: true, opacity: 0.9 }),
      );
      edges.position.copy(proxy.position);
      g.add(edges);
    } else {
      try { def.build(g, this.mats, { id: 'ghost', prefab: def.id, pos: [0, 0, 0], rotY: 0, scale: [1, 1, 1] }); } catch { /* ignore */ }
      g.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh || (mesh as unknown as THREE.LineSegments).isLineSegments) {
          const mat = this.ghostMat.clone();
          mat.color.setHex(GHOST_OK);
          mesh.material = mat;
          mesh.castShadow = false; mesh.receiveShadow = false;
        }
      });
    }
    this.ghost = g;
    this.scene.add(g);
  }

  private moveGhost(point: THREE.Vector3 | null, step: number): void {
    if (!this.ghost || !this.state.activePrefab) return;
    const def = PREFAB_MAP.get(this.state.activePrefab);
    if (!point) { this.ghost.visible = false; return; }
    this.ghost.visible = true;
    const px = this.snapTo(point.x, step), pz = this.snapTo(point.z, step);
    this.lastGhostPoint = new THREE.Vector3(px, point.y, pz);
    this.ghost.position.copy(this.lastGhostPoint);
    this.ghost.rotation.y = this.ghostRotY;
    // validity tint: inside bounds?
    const b = this.state.stage.bounds;
    const ok = point.x > b.minX - 4 && point.x < b.maxX + 4 && point.z > b.minZ - 4 && point.z < b.maxZ + 4
      && this.partCount() < MAX_STAGE_PARTS;
    this.ghost.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.material && (mesh.material as THREE.MeshBasicMaterial).isMeshBasicMaterial) {
        (mesh.material as THREE.MeshBasicMaterial).color.setHex(ok ? GHOST_OK : GHOST_BAD);
      }
    });
  }

  // ============================== library ======================================

  private async toggleLibrary(): Promise<void> {
    if (this.view === 'library') { this.view = 'editor'; this.el.lib.style.display = 'none'; return; }
    this.view = 'library';
    this.el.lib.style.display = 'block';
    this.stageListEl.innerHTML = '<div style="color:#7d93ad;font-size:11px;">LOADING…</div>';
    const stages = await StageStore.listMeta();
    this.stageListEl.innerHTML = '';
    const head = document.createElement('div');
    head.style.cssText = 'display:flex;gap:10px;align-items:center;margin-bottom:12px;';
    head.innerHTML = `<span style="color:#e8f4ff;font-size:13px;letter-spacing:2px;">STAGE LIBRARY</span>
      <button id="se-new" style="${btnCss};border-color:rgba(77,255,168,.6);color:#4dffa8;">NEW STAGE</button>
      <span style="flex:1"></span>
      <button id="se-close" style="${btnCss}">CLOSE</button>`;
    this.stageListEl.appendChild(head);
    head.querySelector('#se-new')!.addEventListener('click', () => { this.view = 'editor'; this.el.lib.style.display = 'none'; void this.open(null); });
    head.querySelector('#se-close')!.addEventListener('click', () => { this.view = 'editor'; this.el.lib.style.display = 'none'; });
    if (!stages.length) {
      this.stageListEl.innerHTML += '<div style="color:#7d93ad;font-size:11px;margin-top:20px;">NO SAVED STAGES YET</div>';
      return;
    }
    const grid = document.createElement('div');
    grid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px;';
    for (const s of stages) {
      const card = document.createElement('div');
      card.style.cssText = 'background:rgba(14,22,42,.8);border:1px solid rgba(90,120,160,.3);padding:10px;cursor:pointer;';
      card.innerHTML = `
        ${s.thumbnail ? `<img src="${s.thumbnail}" style="width:100%;height:90px;object-fit:cover;background:#000;margin-bottom:8px;"/>` : '<div style="height:90px;background:#0a1020;margin-bottom:8px;"></div>'}
        <div style="color:#e8f4ff;font-size:11px;letter-spacing:1px;">${escapeHtml(s.name)}</div>
        <div style="color:#7d93ad;font-size:9px;margin-top:3px;">${s.placementCount} PARTS · REV ${s.checksum?.slice(0, 6) ?? '—'}</div>
        <div style="display:flex;gap:6px;margin-top:8px;">
          <button class="lc-open" style="${miniBtn};flex:1;">OPEN</button>
          <button class="lc-test" style="${miniBtn};flex:1;color:#4dffa8;">TEST</button>
          <button class="lc-dup" style="${miniBtn};color:#ffc94d;" title="Duplicate stage">DUP</button>
          <button class="lc-del" style="${miniBtn};color:#ff8d9a;">DEL</button>
        </div>`;
      grid.appendChild(card);
      card.querySelector('.lc-open')!.addEventListener('click', async () => {
        const full = await StageStore.get(s.id);
        if (full) { this.view = 'editor'; this.el.lib.style.display = 'none'; await this.open(full); }
      });
      card.querySelector('.lc-test')!.addEventListener('click', async () => {
        const full = await StageStore.get(s.id);
        if (full) { setPendingCustomStage(full); this.hooks.onTestPlay(full); }
      });
      card.querySelector('.lc-dup')!.addEventListener('click', async () => {
        const copy = await StageStore.duplicate(s.id);
        if (copy) { this.hooks.toast(`DUPLICATED → "${copy.name}"`); void this.toggleLibrary(); }
      });
      card.querySelector('.lc-del')!.addEventListener('click', async () => {
        if (confirm(`DELETE "${s.name}"?`)) { await StageStore.remove(s.id); void this.toggleLibrary(); }
      });
    }
    this.stageListEl.appendChild(grid);
  }

  // ============================== validation ===================================

  private validate(): StageValidationResult {
    const issues: StageValidationIssue[] = [];
    const st = this.state.stage;
    const n = st.placements.length + (st.railPaths?.length ?? 0);
    if (st.placements.length === 0 && !(st.railPaths?.length)) issues.push({ level: 'error', code: 'empty', message: 'STAGE HAS NO OBJECTS', at: [0, 1, 0] });
    if (n > MAX_STAGE_PARTS) issues.push({ level: 'error', code: 'over_limit', message: `TOO MANY PARTS (${n}/${MAX_STAGE_PARTS})` });
    // rail path sanity: needs 2+ points, shouldn't hug the floor or fly absurdly high
    for (const rp of st.railPaths ?? []) {
      if (rp.points.length < 2) {
        issues.push({ level: 'error', code: 'rail_too_short', message: `RAIL PATH NEEDS 2+ POINTS`, placementId: rp.id, at: rp.points[0] });
        continue;
      }
      const ys = rp.points.map((p) => p[1]);
      const minY = Math.min(...ys), maxY = Math.max(...ys);
      if (maxY < st.floorY - 1) {
        issues.push({ level: 'warning', code: 'rail_under_floor', message: 'RAIL PATH IS BELOW THE FLOOR', placementId: rp.id, at: rp.points[0] });
      }
      if (maxY - minY > 60) {
        issues.push({ level: 'warning', code: 'rail_too_steep', message: 'RAIL PATH HEIGHT RANGE > 60 — CHECK CURVE', placementId: rp.id, at: rp.points[0] });
      }
      const xs = rp.points.map((p) => p[0]), zs = rp.points.map((p) => p[2]);
      if (Math.min(...xs) < st.bounds.minX - 8 || Math.max(...xs) > st.bounds.maxX + 8
        || Math.min(...zs) < st.bounds.minZ - 8 || Math.max(...zs) > st.bounds.maxZ + 8) {
        issues.push({ level: 'info', code: 'rail_near_edge', message: 'RAIL PATH EXTENDS PAST BUILD BOUNDS', placementId: rp.id, at: rp.points[0] });
      }
      // REVIVAL ROUTE checks: slot uniqueness, missing slots, safe terminus
      if (rp.revival) {
        const dup = (st.railPaths ?? []).some((o) => o.id !== rp.id && o.revival
          && o.revival.side === rp.revival!.side && o.revival.slot === rp.revival!.slot);
        if (dup) {
          issues.push({ level: 'error', code: 'revival_slot_dup', message: 'DUPLICATE REVIVAL SLOT', placementId: rp.id, at: rp.points[0] });
        }
        const end = rp.points[rp.points.length - 1];
        if (end[1] < st.floorY - 0.5) {
          issues.push({ level: 'warning', code: 'revival_end_low', message: 'REVIVAL ROUTE ENDS BELOW FLOOR — SPAWN MAY BE UNSAFE', placementId: rp.id, at: end });
        }
        if (rp.closed) {
          issues.push({ level: 'warning', code: 'revival_closed', message: 'REVIVAL ROUTE SHOULD NOT BE A LOOP', placementId: rp.id, at: rp.points[0] });
        }
      }
    }
    // each side wants all 3 slots filled for the full picker experience
    const marked = (st.railPaths ?? []).filter((r) => r.revival);
    if (marked.length) {
      for (const side of [0, 1] as const) {
        const slots = new Set(marked.filter((r) => r.revival!.side === side).map((r) => r.revival!.slot));
        const missing = [0, 1, 2].filter((s) => !slots.has(s as 0 | 1 | 2));
        if (missing.length && slots.size) {
          issues.push({ level: 'info', code: 'revival_slots_missing', message: `${side === 0 ? 'LEFT' : 'RIGHT'} SIDE MISSING ${missing.length} REVIVAL ROUTE${missing.length > 1 ? 'S' : ''} — STRAIGHT DEFAULTS USED`, at: [0, 1, 0] });
        }
      }
    }
    const spawnsC = st.placements.filter((p) => p.prefab === 'spawn_cyan').length;
    const spawnsA = st.placements.filter((p) => p.prefab === 'spawn_amber').length;
    const spawnsF = st.placements.filter((p) => p.prefab === 'spawn_ffa').length;
    if (!spawnsC && !spawnsF) issues.push({ level: 'error', code: 'no_cyan_spawn', message: 'NO CYAN SPAWN', at: [st.bounds.minX, 1, 0] });
    if (!spawnsA && !spawnsF) issues.push({ level: 'error', code: 'no_amber_spawn', message: 'NO AMBER SPAWN', at: [st.bounds.maxX, 1, 0] });
    if (spawnsC + spawnsA + spawnsF < 4) issues.push({ level: 'warning', code: 'few_spawns', message: 'RECOMMEND 4+ SPAWNS FOR 8P MODES' });
    const goals = st.placements.filter((p) => ['core_goal', 'team_goal', 'salvage_gate', 'capture_zone'].includes(p.prefab));
    if (!goals.length) issues.push({ level: 'warning', code: 'no_goals', message: 'NO OBJECTIVE MARKERS — DEFAULT GOALS WILL BE USED' });
    const core = st.placements.find((p) => p.prefab === 'flux_core' || p.prefab === 'convoy_core');
    if (!core) issues.push({ level: 'warning', code: 'no_core', message: 'NO FLUX CORE — CENTER CORE WILL BE USED' });
    // spawn inside bounds?
    for (const p of st.placements) {
      if (p.prefab.startsWith('spawn') || p.prefab.startsWith('revival')) {
        if (p.pos[0] < st.bounds.minX || p.pos[0] > st.bounds.maxX || p.pos[2] < st.bounds.minZ || p.pos[2] > st.bounds.maxZ) {
          issues.push({ level: 'error', code: 'spawn_oob', message: `SPAWN OUTSIDE BOUNDS: ${PREFAB_MAP.get(p.prefab)?.name ?? p.prefab}`, placementId: p.id, at: p.pos });
        }
      }
    }
    // unreachable-ish check: spawn without floor beneath (raycast down)
    if (this.physics.isReady) {
      for (const p of st.placements.filter((x) => x.prefab.startsWith('spawn'))) {
        const hit = this.physics.raycast(
          new THREE.Vector3(p.pos[0], p.pos[1] + 30, p.pos[2]),
          new THREE.Vector3(0, -1, 0), 60,
        );
        if (!hit || hit.point.y < st.floorY - 0.5) {
          issues.push({ level: 'warning', code: 'spawn_no_floor', message: 'SPAWN HAS NO FLOOR BENEATH', placementId: p.id, at: p.pos });
        }
      }
    }
    // overlapping spawns
    const sp = st.placements.filter((p) => p.prefab.startsWith('spawn'));
    for (let i = 0; i < sp.length; i++) for (let j = i + 1; j < sp.length; j++) {
      const d = Math.hypot(sp[i].pos[0] - sp[j].pos[0], sp[i].pos[2] - sp[j].pos[2]);
      if (d < 1.5) issues.push({ level: 'warning', code: 'spawn_overlap', message: 'SPAWNS TOO CLOSE', placementId: sp[j].id, at: sp[j].pos });
    }
    // balance: placements per team zone
    const cyanSpawns = st.placements.filter((p) => p.prefab === 'spawn_cyan');
    const amberSpawns = st.placements.filter((p) => p.prefab === 'spawn_amber');
    if (cyanSpawns.length && amberSpawns.length) {
      const cAvg = cyanSpawns.reduce((a, p) => a + p.pos[0], 0) / cyanSpawns.length;
      const aAvg = amberSpawns.reduce((a, p) => a + p.pos[0], 0) / amberSpawns.length;
      if (Math.abs(cAvg - aAvg) < (st.bounds.maxX - st.bounds.minX) * 0.15) {
        issues.push({ level: 'info', code: 'spawn_symmetry', message: 'SPAWN SIDES MAY BE TOO CLOSE — CHECK BALANCE' });
      }
    }
    const hasError = issues.some((i) => i.level === 'error');
    return {
      status: hasError ? 'failed' : issues.length ? 'draft' : 'validated',
      checkedAt: Date.now(), issues,
    };
  }

  /** Quick-fix availability — only safe, intent-preserving repairs are
   *  offered; anything ambiguous stays manual. */
  private issueFixable(code: string, pid?: string): boolean {
    switch (code) {
      case 'no_cyan_spawn':
      case 'no_amber_spawn':
        return this.partCount() < MAX_STAGE_PARTS;
      case 'spawn_oob':
      case 'spawn_no_floor':
        return !!pid && !!this.findPlacement(pid);
      default:
        return false;
    }
  }

  private runIssueFix(code: string, pid?: string): void {
    const st = this.state.stage;
    this.pushUndo();
    if (code === 'no_cyan_spawn' || code === 'no_amber_spawn') {
      const prefab = code === 'no_cyan_spawn' ? 'spawn_cyan' : 'spawn_amber';
      const x = code === 'no_cyan_spawn' ? st.bounds.minX + 4 : st.bounds.maxX - 4;
      const def = PREFAB_MAP.get(prefab);
      const pl: CustomStagePlacement = { id: newPlacementId(), prefab, pos: [x, st.floorY, 0], rotY: 0, scale: [1, 1, 1] };
      if (def?.params) {
        const dp: Record<string, number | string | boolean> = {};
        for (const [k, s] of Object.entries(def.params)) dp[k] = s.def;
        pl.params = dp;
      }
      st.placements.push(pl);
      this.state.selected = new Set([pl.id]);
      this.hooks.toast(`ADDED ${def?.name ?? prefab.toUpperCase()}`);
    } else if (pid) {
      const pl = this.findPlacement(pid);
      if (!pl) return;
      if (code === 'spawn_oob') {
        pl.pos[0] = THREE.MathUtils.clamp(pl.pos[0], st.bounds.minX, st.bounds.maxX);
        pl.pos[2] = THREE.MathUtils.clamp(pl.pos[2], st.bounds.minZ, st.bounds.maxZ);
        this.hooks.toast('SPAWN CLAMPED INTO BOUNDS');
      } else if (code === 'spawn_no_floor') {
        pl.pos[1] = st.floorY;
        this.hooks.toast('SPAWN DROPPED TO FLOOR');
      }
    } else {
      this.state.undo.pop(); // nothing changed — drop the speculative snapshot
      return;
    }
    this.refreshAll();
    this.markDirty();
  }

  /** Debounced validation — edits funnel through markDirty(), so validation
   *  runs ~400ms after the LAST change instead of every animation frame.
   *  Dragging never triggers DOM rebuilds mid-gesture. */
  private scheduleValidation(): void {
    if (this.validationTimer) clearTimeout(this.validationTimer);
    this.validationTimer = setTimeout(() => { this.validationTimer = null; this.refreshValidation(); }, 400);
  }

  private refreshValidation(): void {
    const v = this.validate();
    this.state.stage.validation = v;
    // identical results → skip the DOM rewrite entirely
    const sig = `${v.status}|${v.issues.length}|${v.issues.map((i) => `${i.level}${i.code}${i.message}${i.placementId ?? ''}`).join(';')}`;
    if (sig === this.lastValidationSig) return;
    this.lastValidationSig = sig;
    const icon = { error: '✕', warning: '⚠', info: 'ℹ' } as const;
    const col = { error: '#ff8d9a', warning: '#ffc94d', info: '#7d93ad' } as const;
    this.statusEl.innerHTML = `<span style="color:${col[v.status === 'validated' ? 'info' : v.issues.some((i) => i.level === 'error') ? 'error' : 'warning']}">${v.status.toUpperCase()}</span> · ${v.issues.length} ISSUE${v.issues.length === 1 ? '' : 'S'}`;
    this.issueListEl.innerHTML = v.issues.slice(0, 40).map((i) => {
      const fixable = this.issueFixable(i.code, i.placementId);
      const at = i.at ? ` @${i.at.map((n) => n.toFixed(0)).join(',')}` : '';
      const fixTag = fixable
        ? ` <span class="iss-fix" data-fix="${i.code}" data-fixpid="${i.placementId ?? ''}" style="color:#4dffa8;cursor:pointer;">[FIX]</span>`
        : '';
      return `<div data-pid="${i.placementId ?? ''}" title="${i.message}${at}" style="color:${col[i.level]};margin:3px 0;cursor:${i.placementId ? 'pointer' : 'default'};">${icon[i.level]} ${i.message}${fixTag}</div>`;
    }).join('') || '<div style="color:#4dffa8;">NO ISSUES</div>';
    this.issueListEl.querySelectorAll('.iss-fix').forEach((el) => {
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const code = (el as HTMLElement).dataset.fix ?? '';
        const pid = (el as HTMLElement).dataset.fixpid || undefined;
        this.runIssueFix(code, pid);
      });
    });
    this.issueListEl.querySelectorAll('[data-pid]').forEach((el) => {
      el.addEventListener('click', () => {
        const pid = (el as HTMLElement).dataset.pid;
        if (!pid) return;
        if (this.railPaths().some((r) => r.id === pid)) {
          this.selectedRailPath = pid;
          this.state.selected.clear();
          this.refreshSelection();
        } else {
          this.state.selected = new Set([pid]);
          this.selectedRailPath = null;
          this.focusSelected();
          this.refreshSelection();
        }
      });
    });
  }

  // ============================== save/test ====================================

  /** Manual save — resolves true on success, false on failure/size-limit.
   *  Callers (test play, publish flows) MUST check the result. */
  private async save(): Promise<boolean> {
    if (this.autosaveTimer) { clearTimeout(this.autosaveTimer); this.autosaveTimer = null; }
    this.saving = true;
    try {
      return await this.enqueueSave(false);
    } finally {
      this.saving = false;
    }
  }

  private async saveInternal(quiet: boolean): Promise<boolean> {
    // validate the exact state being persisted — never trust a stale panel
    this.refreshValidation();
    this.state.stage.updatedAt = Date.now();
    this.state.stage.checksum = placementsChecksum(this.state.stage.placements, this.state.stage.railPaths);
    // thumbnail capture spins up an offscreen GL render — autosave only does
    // it when the stage has none yet; manual SAVE always refreshes it.
    const thumb = quiet && this.state.stage.thumbnail ? null : this.captureThumbnail();
    if (thumb) this.state.stage.thumbnail = thumb;
    const saved = await StageStore.save(this.state.stage);
    if (!saved) {
      if (!quiet) this.hooks.toast('SAVE FAILED — SIZE OR PART LIMIT');
      return false;
    }
    this.state.stage = saved;
    this.state.dirty = false;
    this.lastSaveAt = Date.now();
    // surface save state — autosave included, so DIRTY/SAVED is always honest
    this.el.count.textContent = `${this.partCount()}/${MAX_STAGE_PARTS} PARTS · SAVED ${new Date(this.lastSaveAt).toLocaleTimeString()}`;
    if (!quiet) {
      this.hooks.toast(`SAVED "${saved.name}" REV ${saved.revision}`);
      this.refreshValidation();
    }
    return true;
  }

  /** TEST PLAY / AI TEST must not launch on unsaved (or unsaveable) data —
   *  guests fetch the stage by id, so a failed save = broken match. */
  private async saveThenRun(run: () => void): Promise<void> {
    if (!this.state.dirty) { run(); return; }
    const ok = await this.save();
    if (!ok) { this.hooks.toast('SAVE FAILED — TEST CANCELLED'); return; }
    run();
  }

  private testPlay(): void {
    void this.saveThenRun(() => {
      setPendingCustomStage(this.state.stage);
      this.hooks.onTestPlay(this.state.stage);
    });
  }

  /** Download the stage as a portable .mbstage.json — schema-versioned,
   *  parseStage() on import migrates older revisions safely. */
  private exportStageFile(): void {
    const payload = {
      app: 'magnet-break', kind: 'stage',
      version: STAGE_SCHEMA_VERSION, exportedAt: Date.now(),
      stage: this.state.stage,
    };
    const blob = new Blob([JSON.stringify(payload, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(this.state.stage.name || 'stage').replace(/[^\w\-]+/g, '_').slice(0, 40)}.mbstage.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    this.hooks.toast('STAGE EXPORTED');
  }

  /** Copy the raw stage JSON to the clipboard — paste into chat/tools to
   *  share a layout without a file round-trip. */
  private copyStageJson(): void {
    const payload = JSON.stringify(this.state.stage);
    void navigator.clipboard?.writeText(payload).then(
      () => this.hooks.toast('STAGE JSON COPIED'),
      () => this.hooks.toast('CLIPBOARD UNAVAILABLE'),
    );
  }

  /** Import a stage from clipboard JSON — same sanitize path as file import. */
  private pasteStageJson(): void {
    void navigator.clipboard?.readText().then((text) => {
      let raw: unknown;
      try { raw = JSON.parse(text); } catch { this.hooks.toast('PASTE FAILED — NOT JSON'); return; }
      const candidate = (raw as { stage?: unknown })?.stage ?? raw;
      const parsed = parseStage(candidate);
      if (!parsed) { this.hooks.toast('PASTE FAILED — INVALID STAGE DATA'); return; }
      this.state.stage = parsed;
      this.state.selected.clear();
      this.selectedRailPath = null;
      this.state.undo = [];
      this.state.redo = [];
      this.envUndoSnap = null;
      this.nameUndoSnap = null;
      (this.el.name as HTMLInputElement).value = parsed.name;
      this.refreshAll();
      this.markDirty();
      this.hooks.toast(`IMPORTED "${parsed.name}"`);
    }).catch(() => this.hooks.toast('CLIPBOARD READ FAILED'));
  }

  /** Load a stage JSON file. Accepts the export envelope or a bare stage
   *  object; parseStage() sanitizes + migrates, rejecting corrupt data. */
  private importStageFile(): void {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.json,application/json';
    inp.onchange = () => {
      const file = inp.files?.[0];
      if (!file) return;
      void file.text().then((text) => {
        let raw: unknown;
        try { raw = JSON.parse(text); } catch { this.hooks.toast('IMPORT FAILED — NOT JSON'); return; }
        const candidate = (raw as { stage?: unknown })?.stage ?? raw;
        const parsed = parseStage(candidate);
        if (!parsed) { this.hooks.toast('IMPORT FAILED — INVALID STAGE DATA'); return; }
        // whole-document swap: history belongs to the old stage
        this.state.stage = parsed;
        this.state.selected.clear();
        this.selectedRailPath = null;
        this.state.undo = [];
        this.state.redo = [];
        this.envUndoSnap = null;
        this.nameUndoSnap = null;
        (this.el.name as HTMLInputElement).value = parsed.name;
        this.refreshAll();
        this.markDirty();
        this.hooks.toast(`IMPORTED "${parsed.name}"`);
      }).catch(() => this.hooks.toast('IMPORT FAILED — READ ERROR'));
    };
    inp.click();
  }

  /** AI TEST: 1v1 bot battle — verifies bots can path to objectives/spawns. */
  private aiTest(): void {
    void this.saveThenRun(() => {
      setPendingCustomStage(this.state.stage);
      this.hooks.onAiTest(this.state.stage);
    });
  }

  // ============================== thumbnail ====================================

  private thumbRenderer: THREE.WebGLRenderer | null = null;
  private thumbCam: THREE.PerspectiveCamera | null = null;

  /** Render a small offscreen preview of the stage for library cards. */
  private captureThumbnail(): string | null {
    try {
      if (!this.thumbRenderer) {
        this.thumbRenderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true, alpha: false });
        this.thumbRenderer.setSize(360, 203, false);
        this.thumbCam = new THREE.PerspectiveCamera(50, 360 / 203, 0.5, 800);
      }
      const b = this.state.stage.bounds;
      const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
      const cy = this.state.stage.floorY;
      const span = Math.max(b.maxX - b.minX, b.maxZ - b.minZ);
      const dist = span * 0.95 + 12;
      this.thumbCam!.position.set(cx + dist * 0.55, cy + dist * 0.62, cz + dist * 0.55);
      this.thumbCam!.lookAt(cx, cy + 1.5, cz);
      this.thumbCam!.updateProjectionMatrix();
      this.thumbRenderer!.render(this.scene, this.thumbCam!);
      return this.thumbRenderer!.domElement.toDataURL('image/jpeg', 0.72);
    } catch {
      return null;
    }
  }

  // ============================== workflow overhaul ===========================
  // Blender-inspired layer: modal G/R/S transforms, numpad views, ortho,
  // selection ops, outliner, arrays/align/distribute, snap settings, F3
  // command palette, view gizmo and a world-space translate gizmo.

  private setHint(html: string): void { if (this.hintEl) this.hintEl.innerHTML = html; }

  private modeHint(): string {
    switch (this.mode) {
      case 'place': return 'PLACE: move mouse aim · CLICK drop · R rotate ghost · ESC cancel prefab';
      case 'rail': return 'RAIL: click=point · ALT/H=air point (Q/E height) · ENTER/RMB done · ESC cancel';
      case 'move': return 'MOVE mode: drag object · G = grab modal (X/Y/Z axis · type number)';
      case 'rotate': return 'ROT mode: drag rotate · R = rotate modal · Q/E fine rotate';
      case 'scale': return 'SIZE mode: drag scale · S = scale modal · [ ] step scale';
      default: return 'SEL: click select · SHIFT+drag box · G/R/S transform · A all · H hide · F3 commands · numpad views';
    }
  }

  // ---- snap ------------------------------------------------------------------

  /** Narrow viewports (<760px): side panels become slide-over overlays behind
   *  edge toggles so they never overlap each other or the viewport. */
  private applyViewportLayout(): void {
    const narrow = (this.canvas.clientWidth || window.innerWidth) < 760;
    if (this.panelToggles) this.panelToggles.style.display = narrow ? 'flex' : 'none';
    if (!this.leftPanelEl || !this.rightPanelEl) return;
    if (!narrow) {
      this.leftPanelEl.style.width = `${this.panelWidths.left}px`;
      this.rightPanelEl.style.width = `${this.panelWidths.right}px`;
      this.leftPanelEl.style.zIndex = '';
      this.rightPanelEl.style.zIndex = '';
      // must restore 'flex' explicitly — the panels' display:flex lives in
      // their inline style attribute, so '' would fall back to display:block
      // and break every inner scroll area (palette grew to 8000px unscrollable)
      this.leftPanelEl.style.display = 'flex';
      this.rightPanelEl.style.display = 'flex';
      for (const h of this.panelHandles) h.style.display = 'block';
      return;
    }
    const w = 'min(80vw,300px)';
    this.leftPanelEl.style.width = w;
    this.rightPanelEl.style.width = w;
    this.leftPanelEl.style.zIndex = '7';
    this.rightPanelEl.style.zIndex = '7';
    this.leftPanelEl.style.display = this.panelOpen.left ? 'flex' : 'none';
    this.rightPanelEl.style.display = this.panelOpen.right ? 'flex' : 'none';
    for (const h of this.panelHandles) h.style.display = 'none';
    // keep the hint bar inside tiny screens
    if (this.hintEl) {
      this.hintEl.style.maxWidth = narrow ? '94vw' : '';
      this.hintEl.style.fontSize = narrow ? '8px' : '';
      this.hintEl.style.lineHeight = narrow ? '1.5' : '';
      this.hintEl.style.whiteSpace = narrow ? 'normal' : '';
    }
  }

  private togglePanel(side: 'left' | 'right'): void {
    this.panelOpen[side] = !this.panelOpen[side];
    this.applyViewportLayout();
  }

  /** Drag handles on the inner edges of both side panels — width persists. */
  private buildPanelResizeHandles(root: HTMLElement): void {
    const mk = (side: 'left' | 'right'): HTMLElement => {
      const h = document.createElement('div');
      h.className = 'se-rz';
      h.style.cssText = `position:absolute;top:52px;bottom:8px;width:6px;cursor:ew-resize;z-index:8;pointer-events:auto;` +
        (side === 'left' ? `left:${this.panelWidths.left - 3}px;` : `right:${this.panelWidths.right - 3}px;`);
      h.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        h.setPointerCapture(e.pointerId);
        const rect = root.getBoundingClientRect();
        const move = (ev: PointerEvent): void => {
          const w = side === 'left'
            ? ev.clientX - rect.left
            : rect.right - ev.clientX;
          this.panelWidths[side] = Math.min(480, Math.max(140, Math.round(w)));
          if (this.leftPanelEl) this.leftPanelEl.style.width = `${this.panelWidths.left}px`;
          if (this.rightPanelEl) this.rightPanelEl.style.width = `${this.panelWidths.right}px`;
          const hl = this.panelHandles[0], hr = this.panelHandles[1];
          if (hl) { hl.style.left = `${this.panelWidths.left - 3}px`; hl.style.right = 'auto'; }
          if (hr) { hr.style.right = `${this.panelWidths.right - 3}px`; hr.style.left = 'auto'; }
        };
        const up = (): void => {
          h.removeEventListener('pointermove', move);
          h.removeEventListener('pointerup', up);
          try { localStorage.setItem('mb.se.panels', JSON.stringify(this.panelWidths)); } catch { /* ignore */ }
        };
        h.addEventListener('pointermove', move);
        h.addEventListener('pointerup', up);
      });
      root.appendChild(h);
      this.panelHandles.push(h);
      return h;
    };
    mk('left'); mk('right');
  }

  private buildSnapBar(el: HTMLElement): void {
    const mkBtn = (label: string, title: string): HTMLButtonElement => {
      const b = document.createElement('button');
      b.textContent = label;
      b.title = title;
      b.style.cssText = 'background:rgba(14,22,42,.85);border:1px solid rgba(90,120,160,.4);color:#7d93ad;padding:3px 7px;font-size:9px;letter-spacing:1px;font-family:inherit;cursor:pointer;';
      return b;
    };
    this.snapBtnEl = mkBtn('SNAP:ON', 'Toggle snapping (Shift+Tab)');
    this.snapBtnEl.addEventListener('click', () => this.toggleSnap());
    const grid = document.createElement('select');
    grid.title = 'Grid snap size';
    grid.style.cssText = 'background:rgba(10,16,32,.8);border:1px solid rgba(90,120,160,.3);color:#9fb4cc;font-size:9px;font-family:inherit;padding:2px;';
    for (const v of [0.1, 0.25, 0.5, 1, 2, 5, 10]) {
      const o = document.createElement('option');
      o.value = String(v); o.textContent = `GRID ${v}`;
      grid.appendChild(o);
    }
    grid.value = String(this.gridSize);
    grid.addEventListener('change', () => { this.gridSize = parseFloat(grid.value) || 0.5; this.refreshSnapBar(); });
    this.gridSelEl = grid;
    const ang = document.createElement('select');
    ang.title = 'Rotation snap angle';
    ang.style.cssText = grid.style.cssText;
    for (const v of [0, 5, 15, 30, 45, 90]) {
      const o = document.createElement('option');
      o.value = String(v); o.textContent = `ANG ${v === 0 ? 'FREE' : v + '°'}`;
      ang.appendChild(o);
    }
    ang.value = String(this.snapDeg);
    ang.addEventListener('change', () => { this.snapDeg = parseInt(ang.value, 10) || 0; this.refreshSnapBar(); });
    this.angSelEl = ang;
    el.appendChild(this.snapBtnEl);
    el.appendChild(grid);
    el.appendChild(ang);
    this.refreshSnapBar();
  }

  private refreshSnapBar(): void {
    if (this.snapBtnEl) {
      this.snapBtnEl.textContent = `SNAP:${this.snapEnabled ? 'ON' : 'OFF'}`;
      this.snapBtnEl.style.color = this.snapEnabled ? '#4dffa8' : '#ff8d9a';
      this.snapBtnEl.style.borderColor = this.snapEnabled ? 'rgba(77,255,168,.5)' : 'rgba(255,77,94,.4)';
    }
    if (this.gridSelEl) this.gridSelEl.value = String(this.gridSize);
    if (this.angSelEl) this.angSelEl.value = String(this.snapDeg);
  }

  private toggleSnap(): void {
    this.snapEnabled = !this.snapEnabled;
    this.refreshSnapBar();
    this.hooks.toast(`SNAP ${this.snapEnabled ? 'ON' : 'OFF'}`);
  }

  /** Rotation snap helper — returns `a` unchanged when snapping is off/FREE
   *  or fine-control (Shift) is held. */
  private angleSnap(a: number, fine: boolean): number {
    if (!this.snapEnabled || this.snapDeg <= 0 || fine) return a;
    const r = (this.snapDeg * Math.PI) / 180;
    return Math.round(a / r) * r;
  }

  // ---- undo snapshots ----------------------------------------------------------

  /** Deep-copy every editor-mutable stage field (skips derived/volatile data
   *  like thumbnail data-URLs so history stays small). */
  private takeSnapshot(): EditSnapshot {
    const st = this.state.stage;
    return {
      stage: {
        name: st.name,
        description: st.description,
        bounds: { ...st.bounds },
        floorY: st.floorY,
        accent: st.accent,
        skyTop: st.skyTop,
        skyBottom: st.skyBottom,
        fogColor: st.fogColor,
        theme: st.theme,
        modes: [...st.modes],
        placements: JSON.parse(JSON.stringify(st.placements)),
        railPaths: JSON.parse(JSON.stringify(this.railPaths())),
      },
    };
  }

  private pushUndoBase(s: EditSnapshot): void {
    this.state.undo.push({ stage: JSON.parse(JSON.stringify(s.stage)) });
    if (this.state.undo.length > 60) this.state.undo.shift();
    this.state.redo = [];
  }

  /** Write a snapshot's editable fields back onto the live stage. Identity,
   *  provenance and derived fields (id/revision/checksum/thumbnail/origin)
   *  are preserved from the current stage. */
  private restoreSnapshot(s: EditSnapshot): void {
    const st = this.state.stage;
    const u = s.stage;
    st.name = u.name;
    st.description = u.description;
    st.bounds = { ...u.bounds };
    st.floorY = u.floorY;
    st.accent = u.accent;
    st.skyTop = u.skyTop;
    st.skyBottom = u.skyBottom;
    st.fogColor = u.fogColor;
    st.theme = u.theme;
    st.modes = [...u.modes];
    st.placements = JSON.parse(JSON.stringify(u.placements));
    st.railPaths = JSON.parse(JSON.stringify(u.railPaths));
  }

  // ---- modal transform (G/R/S) -------------------------------------------------

  private startModal(kind: TransformModal['kind']): void {
    if (this.modal) return;
    if (!this.state.selected.size || this.selectedRailPath) {
      this.hooks.toast('SELECT OBJECTS FIRST (G/R/S needs a selection)');
      return;
    }
    const ids = [...this.expandGroupIds(this.state.selected)];
    const positions = new Map<string, [number, number, number]>();
    const rots = new Map<string, number>();
    const scales = new Map<string, [number, number, number]>();
    for (const id of ids) {
      const pl = this.findPlacement(id);
      if (!pl) continue;
      positions.set(id, [...pl.pos] as [number, number, number]);
      rots.set(id, pl.rotY);
      scales.set(id, [...pl.scale] as [number, number, number]);
    }
    if (!positions.size) return;
    const rect = this.canvas.getBoundingClientRect();
    this.modalPointer = { x: this.lastMouseX - rect.left, y: this.lastMouseY - rect.top };
    let grab: THREE.Vector3 | null = null;
    if (kind === 'move') {
      const ev = { clientX: this.lastMouseX, clientY: this.lastMouseY } as PointerEvent;
      grab = (this.lastMouseSet ? this.groundHit(ev)?.point.clone() : null) ?? this.selectionCentroid();
    }
    this.modal = {
      kind, base: this.takeSnapshot(), positions, rots, scales,
      axis: null, grab,
      startX: this.modalPointer.x, startY: this.modalPointer.y,
      numeric: '',
    };
    if (this.translateGizmo) this.translateGizmo.visible = false;
    if (this.modalEl) {
      this.modalEl.style.display = 'block';
      this.updateModalReadout();
    }
    this.setHint(this.modalHint());
  }

  private modalHint(): string {
    const m = this.modal!;
    const val = m.kind === 'move' ? 'MOVE' : m.kind === 'rotate' ? 'ROTATE' : 'SCALE';
    return `${val}: mouse = transform · X/Y/Z = axis (two = plane) · type number = exact · LMB/ENTER confirm · ESC cancel · SHIFT fine`;
  }

  private selectionCentroid(): THREE.Vector3 {
    const c = new THREE.Vector3();
    let n = 0;
    for (const id of this.state.selected) {
      const pl = this.findPlacement(id);
      if (pl) { c.add(new THREE.Vector3(pl.pos[0], pl.pos[1], pl.pos[2])); n++; }
    }
    return n ? c.multiplyScalar(1 / n) : new THREE.Vector3();
  }

  private updateModalReadout(): void {
    const m = this.modal;
    if (!m || !this.modalEl) return;
    const axis = m.axis ? ` ${m.axis.toUpperCase()}` : '';
    let val = '';
    if (m.numeric) val = ` NUM:${m.numeric}`;
    else if (m.kind === 'move') {
      const g = m.grab;
      if (g) {
        const hit = this.lastGroundForModal;
        if (hit) {
          const dx = hit.point.x - g.x, dz = hit.point.z - g.z;
          const dy = m.axis === 'y' ? (m.startY - this.modalPointer.y) * this.camDist * 0.004 : 0;
          val = ` Δ(${dx.toFixed(2)},${dy.toFixed(2)},${dz.toFixed(2)})`;
        }
      }
    } else if (m.kind === 'rotate') {
      const a = this.angleSnap((this.modalPointer.x - m.startX) * 0.012, false);
      val = ` ${(a * 180 / Math.PI).toFixed(1)}°`;
    } else {
      const f = 1 + (m.startY - this.modalPointer.y) * 0.008;
      val = ` ×${f.toFixed(3)}`;
    }
    this.modalEl.textContent = `${m.kind.toUpperCase()}${axis}${val} — LMB/ENTER confirm · ESC cancel`;
  }
  private lastGroundForModal: { point: THREE.Vector3 } | null = null;

  private applyModal(e: PointerEvent | MouseEvent): void {
    const m = this.modal;
    if (!m) return;
    const rect = this.canvas.getBoundingClientRect();
    this.modalPointer = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    const step = this.snapStep(e);
    const q = (v: number): number => this.snapTo(v, step);
    const b = this.state.stage.bounds;
    const clampXZ = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
    if (m.numeric) { this.applyModalNumeric(); this.updateModalReadout(); return; }
    if (m.kind === 'move') {
      let dx = 0, dy = 0, dz = 0;
      const ax = m.axis;
      if (ax === 'xy' || ax === 'yz') {
        // view-plane move: screen delta → camera basis → keep allowed world axes
        const k = this.camDist * 0.002;
        const dir = this.activeCam().getWorldDirection(new THREE.Vector3());
        const right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0));
        if (right.lengthSq() < 1e-6) right.set(1, 0, 0); else right.normalize();
        const up = new THREE.Vector3().crossVectors(right, dir).normalize();
        const delta = right.multiplyScalar((this.modalPointer.x - m.startX) * k)
          .add(up.multiplyScalar((m.startY - this.modalPointer.y) * k));
        if (ax === 'xy') { dx = delta.x; dy = delta.y; }
        else { dy = delta.y; dz = delta.z; }
      } else {
        const ev = e as PointerEvent;
        const hit = this.groundHit(ev);
        this.lastGroundForModal = hit;
        if (!hit || !m.grab) { this.updateModalReadout(); return; }
        dx = hit.point.x - m.grab.x;
        dz = hit.point.z - m.grab.z;
        if (ax === 'y') {
          dy = (m.startY - this.modalPointer.y) * this.camDist * 0.004;
          dx = 0; dz = 0;
        } else if (ax === 'x') dz = 0;
        else if (ax === 'z') dx = 0;
      }
      for (const [id, base] of m.positions) {
        const pl = this.findPlacement(id);
        if (!pl || pl.locked) continue;
        pl.pos = [
          clampXZ(q(base[0] + dx), b.minX - 6, b.maxX + 6),
          Math.min(this.state.stage.floorY + 60, Math.max(this.state.stage.floorY - 10, q(base[1] + dy))),
          clampXZ(q(base[2] + dz), b.minZ - 6, b.maxZ + 6),
        ];
        this.syncPlacementVisual(pl);
      }
    } else if (m.kind === 'rotate') {
      const fine = e.shiftKey;
      const a = this.angleSnap((this.modalPointer.x - m.startX) * 0.012, fine);
      for (const [id, base] of m.rots) {
        const pl = this.findPlacement(id);
        if (pl && !pl.locked) { pl.rotY = Math.round((base + a) * 1000) / 1000; this.syncPlacementVisual(pl); }
      }
    } else {
      const fine = e.shiftKey;
      let f = 1 + (m.startY - this.modalPointer.y) * (fine ? 0.002 : 0.008);
      if (this.snapEnabled && !fine) f = Math.round(f * 20) / 20;
      f = Math.min(20, Math.max(0.05, f));
      const allow = this.modalAxisMask(m.axis);
      for (const [id, base] of m.scales) {
        const pl = this.findPlacement(id);
        if (pl && !pl.locked) {
          pl.scale = base.map((s, i) => (allow[i] ? Math.min(20, Math.max(0.05, s * f)) : s)) as [number, number, number];
          this.syncPlacementVisual(pl);
        }
      }
    }
    this.touchPhysics();
    this.refreshSelection();
    this.markDirty();
    this.updateModalReadout();
  }

  private applyModalNumeric(): void {
    const m = this.modal;
    if (!m) return;
    const raw = m.numeric.trim();
    if (!raw) return;
    const v = parseFloat(raw);
    if (!isFinite(v)) return;
    if (m.kind === 'move') {
      if (!m.axis) { this.hooks.toast('MOVE numeric needs an axis — press X/Y/Z first'); return; }
      if (m.axis.length > 1) { this.hooks.toast('MOVE numeric needs a single axis'); return; }
      const off: [number, number, number] = m.axis === 'x' ? [v, 0, 0] : m.axis === 'y' ? [0, v, 0] : [0, 0, v];
      const b = this.state.stage.bounds;
      for (const [id, base] of m.positions) {
        const pl = this.findPlacement(id);
        if (!pl || pl.locked) continue;
        pl.pos = [
          Math.min(b.maxX + 6, Math.max(b.minX - 6, base[0] + off[0])),
          Math.min(this.state.stage.floorY + 60, Math.max(this.state.stage.floorY - 10, base[1] + off[1])),
          Math.min(b.maxZ + 6, Math.max(b.minZ - 6, base[2] + off[2])),
        ];
        this.syncPlacementVisual(pl);
      }
    } else if (m.kind === 'rotate') {
      const a = (v * Math.PI) / 180;
      for (const [id, base] of m.rots) {
        const pl = this.findPlacement(id);
        if (pl && !pl.locked) { pl.rotY = Math.round((base + a) * 1000) / 1000; this.syncPlacementVisual(pl); }
      }
    } else {
      if (m.axis && m.axis.length > 1) { this.hooks.toast('SCALE numeric needs a single axis — press one X/Y/Z'); return; }
      const f = Math.min(20, Math.max(0.05, v));
      const allow = this.modalAxisMask(m.axis);
      for (const [id, base] of m.scales) {
        const pl = this.findPlacement(id);
        if (pl && !pl.locked) {
          pl.scale = base.map((s, i) => (allow[i] ? Math.min(20, Math.max(0.05, s * f)) : s)) as [number, number, number];
          this.syncPlacementVisual(pl);
        }
      }
    }
    this.touchPhysics();
    this.refreshSelection();
    this.markDirty();
  }

  private confirmModal(): void {
    const m = this.modal;
    if (!m) return;
    this.modal = null;
    this.lastGroundForModal = null;
    this.pushUndoBase(m.base);
    if (this.modalEl) this.modalEl.style.display = 'none';
    // visuals were synced live during the modal — only colliders + UI remain
    this.flushPhysics();
    this.refreshValidation();
    this.refreshSelection();
    this.refreshOutliner();
    this.el.count.textContent = `${this.partCount()}/${MAX_STAGE_PARTS} PARTS · DIRTY`;
    this.markDirty();
    this.setHint(this.modeHint());
  }

  private cancelModal(): void {
    const m = this.modal;
    if (!m) return;
    this.modal = null;
    this.lastGroundForModal = null;
    this.restoreSnapshot(m.base);
    if (this.modalEl) this.modalEl.style.display = 'none';
    // transforms never add/remove objects — resync live groups directly,
    // no scene rebuild needed
    for (const pl of this.state.stage.placements) this.syncPlacementVisual(pl);
    this.flushPhysics();
    this.refreshValidation();
    this.refreshSelection();
    this.refreshOutliner();
    this.setHint(this.modeHint());
  }

  private onModalKey(e: KeyboardEvent): void {
    e.preventDefault();
    const m = this.modal;
    if (!m) return;
    const dk = e.code.match(/^Numpad(\d)$/);
    const digit = dk ? dk[1] : /^[0-9]$/.test(e.key) ? e.key : null;
    if (digit !== null || e.key === '.' || e.key === '-' || e.key === '+') {
      const ch = digit ?? e.key;
      if (m.numeric.length < 10 && (ch !== '-' || !m.numeric.includes('-') || m.numeric === '')) {
        m.numeric += ch;
        this.applyModalNumeric();
        this.updateModalReadout();
      }
      return;
    }
    if (e.key === 'Backspace') {
      m.numeric = m.numeric.slice(0, -1);
      this.applyModalNumeric();
      this.updateModalReadout();
      return;
    }
    if (e.key === 'Enter') { this.confirmModal(); return; }
    if (e.key === 'Escape') { this.cancelModal(); return; }
    const k = e.key.toLowerCase();
    if (k === 'x' || k === 'y' || k === 'z') {
      if (m.kind === 'rotate') {
        // placements only support yaw — X/Z are meaningless, ignore them
        if (k === 'y') m.axis = 'y';
        else if (!m.axis) this.hooks.toast('PLACEMENTS ROTATE AROUND YAW ONLY (rotY)');
      } else {
        // Blender-style axis toggling: press axes to build a constraint —
        // X then Y = XY plane, press again to remove, third axis ignored
        const cur = m.axis ? m.axis.split('') : [];
        const idx = cur.indexOf(k);
        if (idx >= 0) cur.splice(idx, 1);
        else if (cur.length < 2) cur.push(k);
        const sorted = cur.sort();
        m.axis = (sorted.length === 0 ? null : sorted.length === 1 ? (sorted[0] as 'x' | 'y' | 'z') : (sorted.join('') as 'xy' | 'xz' | 'yz'));
      }
      if (m.numeric) this.applyModalNumeric();
      this.updateModalReadout();
    }
  }

  /** Which world axes a modal axis constraint allows — [x, y, z] mask. */
  private modalAxisMask(axis: TransformModal['axis']): [boolean, boolean, boolean] {
    if (!axis) return [true, true, true];
    return [axis.includes('x'), axis.includes('y'), axis.includes('z')];
  }

  // ---- numpad views / ortho -----------------------------------------------------

  private activeCam(): THREE.Camera {
    return this.ortho && this.orthoCam ? this.orthoCam : this.camera;
  }

  private toggleOrtho(): void {
    this.ortho = !this.ortho;
    if (this.ortho && !this.orthoCam) this.orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 3000);
    this.hooks.toast(this.ortho ? 'ORTHOGRAPHIC' : 'PERSPECTIVE');
    this.resize();
  }

  // ---- view history (discrete jumps only — orbit drags don't spam it) --------

  private viewHistory: { yaw: number; pitch: number; dist: number; t: number[]; ortho: boolean }[] = [];
  private viewHistIdx = -1;
  /** Named camera bookmarks — 8 slots, persisted per user. */
  private viewBookmarks = new Map<number, { yaw: number; pitch: number; dist: number; t: number[]; ortho: boolean }>();
  private lastSaveAt = 0;

  private pushViewHistory(): void {
    const s = { yaw: this.camYaw, pitch: this.camPitch, dist: this.camDist, t: this.camTarget.toArray(), ortho: this.ortho };
    const top = this.viewHistory[this.viewHistIdx];
    if (top && Math.abs(top.yaw - s.yaw) < 1e-4 && Math.abs(top.pitch - s.pitch) < 1e-4
      && Math.abs(top.dist - s.dist) < 1e-3 && top.t.every((v, i) => Math.abs(v - s.t[i]) < 1e-3) && top.ortho === s.ortho) return;
    this.viewHistory = this.viewHistory.slice(0, this.viewHistIdx + 1);
    this.viewHistory.push(s);
    if (this.viewHistory.length > 32) this.viewHistory.shift();
    this.viewHistIdx = this.viewHistory.length - 1;
  }

  private stepViewHistory(dir: 1 | -1): void {
    const next = this.viewHistIdx + dir;
    const s = this.viewHistory[next];
    if (!s) { this.hooks.toast(dir < 0 ? 'NO PREVIOUS VIEW' : 'NO NEXT VIEW'); return; }
    this.viewHistIdx = next;
    this.camYaw = s.yaw; this.camPitch = s.pitch; this.camDist = s.dist;
    this.camTarget.fromArray(s.t);
    this.toggleOrthoQuiet(s.ortho);
    this.hooks.toast(dir < 0 ? 'PREVIOUS VIEW' : 'NEXT VIEW');
  }

  private toggleOrthoQuiet(on: boolean): void {
    if (this.ortho === on) return;
    this.ortho = on;
    if (on && !this.orthoCam) this.orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 3000);
    this.resize();
  }

  // ---- camera bookmarks ---------------------------------------------------------

  private setViewBookmark(slot: number): void {
    this.viewBookmarks.set(slot, {
      yaw: this.camYaw, pitch: this.camPitch, dist: this.camDist,
      t: this.camTarget.toArray(), ortho: this.ortho,
    });
    try {
      localStorage.setItem('mb.se.vbmarks', JSON.stringify(Object.fromEntries(this.viewBookmarks)));
    } catch { /* private mode */ }
    this.hooks.toast(`VIEW BOOKMARK ${slot} SET`);
  }

  private recallViewBookmark(slot: number): void {
    const s = this.viewBookmarks.get(slot);
    if (!s) { this.hooks.toast(`VIEW BOOKMARK ${slot} EMPTY`); return; }
    this.pushViewHistory();
    this.camYaw = s.yaw; this.camPitch = s.pitch; this.camDist = s.dist;
    this.camTarget.fromArray(s.t);
    this.toggleOrthoQuiet(s.ortho);
    this.hooks.toast(`VIEW BOOKMARK ${slot}`);
  }

  private setViewPreset(yaw: number, pitch: number): void {
    this.pushViewHistory();
    this.camYaw = yaw;
    this.camPitch = Math.min(1.45, Math.max(-1.45, pitch));
  }

  private frameAll(): void {
    this.pushViewHistory();
    const b = this.state.stage.bounds;
    const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
    this.camTarget.set(cx, this.state.stage.floorY + 2, cz);
    const span = Math.max(b.maxX - b.minX, b.maxZ - b.minZ);
    this.camDist = Math.min(160, Math.max(14, span * 0.75));
    this.camPitch = 0.9;
  }

  private onNumpad(e: KeyboardEvent): void {
    e.preventDefault();
    const ctrl = e.ctrlKey;
    const P = Math.PI / 2, H = 0.9;
    switch (e.code) {
      case 'NumpadDecimal':
        if (this.state.selected.size) this.focusSelected(); else this.frameAll();
        break;
      case 'Numpad0': this.frameAll(); break;
      case 'Numpad1': this.setViewPreset(ctrl ? Math.PI : 0, H); break;       // front / back
      case 'Numpad3': this.setViewPreset(ctrl ? -P : P, H); break;           // right / left
      case 'Numpad7': this.setViewPreset(this.camYaw, ctrl ? -1.45 : 1.45); break; // top / bottom
      case 'Numpad5': this.toggleOrtho(); break;
      case 'Numpad2': this.camPitch = Math.min(1.45, this.camPitch + Math.PI / 12); break;
      case 'Numpad8': this.camPitch = Math.max(-1.45, this.camPitch - Math.PI / 12); break;
      case 'Numpad4': this.camYaw += Math.PI / 12; break;
      case 'Numpad6': this.camYaw -= Math.PI / 12; break;
      case 'NumpadAdd': this.camDist = Math.max(6, this.camDist * 0.9); break;
      case 'NumpadSubtract': this.camDist = Math.min(160, this.camDist * 1.1); break;
      case 'NumpadEnter':
        if (this.mode === 'rail' && this.railDraft) this.finishRailDraft();
        break;
      default: break;
    }
  }

  // ---- selection ops ------------------------------------------------------------

  private selectablePlacementIds(): string[] {
    return this.state.stage.placements
      .filter((p) => !p.hidden && p.prefab !== '__group__' && !this.collectionHidden(p))
      .map((p) => p.id);
  }

  private selectAllObjects(): void {
    this.state.selected = new Set(this.selectablePlacementIds());
    this.selectedRailPath = null;
    this.refreshSelection();
    this.refreshOutliner();
  }

  private deselectAll(): void {
    this.state.selected.clear();
    this.selectedRailPath = null;
    this.refreshSelection();
    this.refreshOutliner();
  }

  private invertSelection(): void {
    const all = new Set(this.selectablePlacementIds());
    const next = new Set([...all].filter((id) => !this.state.selected.has(id)));
    this.state.selected = next;
    this.selectedRailPath = null;
    this.refreshSelection();
    this.refreshOutliner();
  }

  private hideSelected(): void {
    if (!this.state.selected.size) { this.hooks.toast('NOTHING SELECTED'); return; }
    this.pushUndo();
    for (const id of this.expandGroupIds(this.state.selected)) {
      const pl = this.findPlacement(id);
      if (pl) pl.hidden = true;
    }
    this.state.selected.clear();
    this.refreshAll(); this.markDirty();
  }

  private unhideAll(): void {
    const any = this.state.stage.placements.some((p) => p.hidden);
    if (!any) { this.hooks.toast('NOTHING HIDDEN'); return; }
    this.pushUndo();
    for (const p of this.state.stage.placements) p.hidden = false;
    this.refreshAll(); this.markDirty();
  }

  // ---- outliner -------------------------------------------------------------------

  private outlinerSig = '';
  private refreshOutliner(): void {
    const list = this.outlinerListEl;
    if (!list) return;
    const q = (this.outlinerSearchEl?.value ?? '').trim().toLowerCase();
    // skip DOM rebuild when nothing the outliner displays has changed —
    // refreshSelection fires per-mousemove during transforms
    const sig = `${this.selectedRailPath}|${[...this.state.selected].sort().join(',')}|${this.state.stage.placements.length}|${this.state.stage.placements.map((p) => (p.hidden ? '1' : '0')).join('')}|${this.state.stage.placements.map((p) => p.collection ?? '').join(',')}|${[...this.hiddenCollections].sort().join(',')}|${q}`;
    if (sig === this.outlinerSig && list.children.length) return;
    this.outlinerSig = sig;
    list.innerHTML = '';
    const mkRow = (id: string, label: string, icon: string, color: string,
      isSel: boolean, isHidden: boolean, onEye: (() => void) | null,
      parent: HTMLElement = list): void => {
      if (q && !label.toLowerCase().includes(q)) return;
      const row = document.createElement('div');
      row.style.cssText = `display:flex;align-items:center;gap:5px;padding:2px 6px;font-size:10px;cursor:pointer;letter-spacing:1px;${isSel ? 'background:rgba(47,230,255,.15);color:#e8f4ff;' : 'color:#9fb4cc;'}`;
      row.innerHTML = `<span style="width:14px;text-align:center;color:${color};flex-shrink:0;">${icon}</span><span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(label)}</span>`;
      if (onEye) {
        const eye = document.createElement('span');
        eye.textContent = isHidden ? '⊘' : '👁';
        eye.style.cssText = `flex-shrink:0;opacity:${isHidden ? 0.9 : 0.45};font-size:9px;`;
        eye.title = isHidden ? 'Unhide' : 'Hide';
        eye.addEventListener('click', (ev) => { ev.stopPropagation(); onEye(); });
        row.appendChild(eye);
      }
      row.addEventListener('click', (ev) => {
        if (ev.shiftKey) {
          this.state.selected.has(id) ? this.state.selected.delete(id) : this.state.selected.add(id);
          this.selectedRailPath = null;
        } else {
          this.state.selected = new Set([id]);
          this.selectedRailPath = null;
        }
        this.refreshSelection();
        this.refreshOutliner();
      });
      parent.appendChild(row);
    };
    // rail paths first (synthetic rows — rail selection is a separate channel)
    for (const rp of this.railPaths()) {
      if (q && !`rail ${rp.points.length}`.includes(q)) continue;
      const row = document.createElement('div');
      row.style.cssText = `display:flex;align-items:center;gap:5px;padding:2px 6px;font-size:10px;cursor:pointer;letter-spacing:1px;${this.selectedRailPath === rp.id ? 'background:rgba(77,255,168,.15);color:#e8f4ff;' : 'color:#9fb4cc;'}`;
      row.innerHTML = `<span style="width:14px;text-align:center;color:#4dffa8;flex-shrink:0;">⌁</span><span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">RAIL ${rp.points.length}PT</span>`;
      row.addEventListener('click', () => {
        this.selectedRailPath = rp.id;
        this.state.selected.clear();
        this.refreshSelection();
        this.refreshOutliner();
      });
      list.appendChild(row);
    }
    // group placements by collection — header rows carry a visibility eye
    const placements = this.state.stage.placements.filter((p) => p.prefab !== '__group__');
    const groups = new Map<string, CustomStagePlacement[]>();
    for (const pl of placements) {
      const key = pl.collection ?? '';
      const arr = groups.get(key) ?? [];
      arr.push(pl);
      groups.set(key, arr);
    }
    const groupNames = [...groups.keys()].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)));
    for (const gname of groupNames) {
      const members = groups.get(gname)!;
      if (gname) {
        const hid = this.hiddenCollections.has(gname);
        const head = document.createElement('div');
        head.style.cssText = `display:flex;align-items:center;gap:5px;padding:3px 6px 1px;font-size:9px;letter-spacing:1px;color:${hid ? '#5f7792' : '#ffc94d'};`;
        head.innerHTML = `<span style="width:14px;text-align:center;">▸</span><span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(gname.toUpperCase())} · ${members.length}</span>`;
        const eye = document.createElement('span');
        eye.textContent = hid ? '⊘' : '👁';
        eye.style.cssText = 'flex-shrink:0;opacity:.6;font-size:9px;';
        eye.title = hid ? 'Show collection' : 'Hide collection';
        eye.addEventListener('click', (ev) => { ev.stopPropagation(); this.toggleCollectionHidden(gname); });
        head.appendChild(eye);
        list.appendChild(head);
      }
      members.forEach((pl) => {
        const def = PREFAB_MAP.get(pl.prefab);
        const icon = (def?.name ?? pl.prefab).slice(0, 1).toUpperCase();
        const holder = document.createElement('div');
        holder.style.paddingLeft = gname ? '12px' : '0';
        list.appendChild(holder);
        mkRow(pl.id, `${def?.name ?? pl.prefab} #${placements.indexOf(pl) + 1}`, icon,
          pl.hidden ? '#5f7792' : '#7fd8ff',
          this.state.selected.has(pl.id), !!pl.hidden || this.collectionHidden(pl), () => {
            this.pushUndo();
            pl.hidden = !pl.hidden;
            this.refreshAll(); this.markDirty();
          }, holder);
      });
    }
    if (!list.children.length) {
      list.innerHTML = '<div style="font-size:9px;color:#5f7792;padding:4px 6px;">EMPTY STAGE</div>';
    }
  }

  // ---- collections -------------------------------------------------------------

  private collectionNames(): string[] {
    const s = new Set<string>();
    for (const p of this.state.stage.placements) if (p.collection) s.add(p.collection);
    return [...s].sort((a, b) => a.localeCompare(b));
  }

  /** Assign (or clear with '') the collection of every selected placement.
   *  Visibility follows immediately via syncPlacementVisual — no rebuild. */
  private assignCollection(name: string): void {
    const touched: CustomStagePlacement[] = [];
    for (const id of this.state.selected) {
      const pl = this.findPlacement(id);
      if (pl && !pl.locked) touched.push(pl);
    }
    if (!touched.length) { this.hooks.toast('SELECT OBJECTS FIRST'); return; }
    this.pushUndo();
    for (const pl of touched) {
      if (name) pl.collection = name; else delete pl.collection;
      this.syncPlacementVisual(pl);
    }
    this.refreshOutliner();
    this.markDirty();
    this.hooks.toast(name ? `COLLECTION → ${name.toUpperCase()}` : 'COLLECTION CLEARED');
  }

  private selectCollection(name: string): void {
    const ids = this.state.stage.placements.filter((p) => p.collection === name).map((p) => p.id);
    if (!ids.length) return;
    this.state.selected = new Set(ids);
    this.selectedRailPath = null;
    this.refreshSelection();
    this.refreshOutliner();
    this.hooks.toast(`${ids.length} OBJECTS IN ${name.toUpperCase()}`);
  }

  // ---- array / align / distribute ----------------------------------------------

  private selectedPlacements(): CustomStagePlacement[] {
    return [...this.state.selected]
      .map((id) => this.findPlacement(id))
      .filter((p): p is CustomStagePlacement => !!p && !p.locked);
  }

  private arrayLinear(count: number, ox: number, oy: number, oz: number, rotDeg: number): void {
    const srcs = this.selectedPlacements();
    if (!srcs.length) { this.hooks.toast('SELECT OBJECTS FIRST'); return; }
    count = Math.max(1, Math.min(200, Math.round(count)));
    this.pushUndo();
    const copies: CustomStagePlacement[] = [];
    const rot = (rotDeg * Math.PI) / 180;
    for (let i = 1; i < count; i++) {
      for (const src of srcs) {
        if (this.partCount() + copies.length >= MAX_STAGE_PARTS) break;
        copies.push({
          ...JSON.parse(JSON.stringify(src)), id: newPlacementId(),
          pos: [src.pos[0] + ox * i, src.pos[1] + oy * i, src.pos[2] + oz * i],
          rotY: src.rotY + rot * i,
        });
      }
    }
    this.state.stage.placements.push(...copies);
    this.state.selected = new Set(copies.map((c) => c.id));
    this.refreshAll(); this.markDirty();
    this.hooks.toast(`ARRAY: +${copies.length} PARTS`);
  }

  private arrayCircular(count: number, radius: number, cx: number | null, cz: number | null,
    yStep: number, rotDegPerStep: number): void {
    const srcs = this.selectedPlacements();
    if (!srcs.length) { this.hooks.toast('SELECT OBJECTS FIRST'); return; }
    count = Math.max(1, Math.min(200, Math.round(count)));
    this.pushUndo();
    // default center = selection centroid
    if (cx === null || cz === null) {
      const c = this.selectionCentroid();
      cx = c.x; cz = c.z;
    }
    const stepRad = rotDegPerStep !== 0 ? (rotDegPerStep * Math.PI) / 180 : (Math.PI * 2) / count;
    const copies: CustomStagePlacement[] = [];
    for (let i = 1; i < count; i++) {
      for (const src of srcs) {
        if (this.partCount() + copies.length >= MAX_STAGE_PARTS) break;
        const a = stepRad * i;
        copies.push({
          ...JSON.parse(JSON.stringify(src)), id: newPlacementId(),
          pos: [cx + Math.cos(a) * radius, src.pos[1] + yStep * i, cz + Math.sin(a) * radius],
          rotY: src.rotY + a,
        });
      }
    }
    this.state.stage.placements.push(...copies);
    this.state.selected = new Set(copies.map((c) => c.id));
    this.refreshAll(); this.markDirty();
    this.hooks.toast(`CIRCULAR ARRAY: +${copies.length} PARTS`);
  }

  private alignSelected(axis: 'x' | 'y' | 'z', mode: 'min' | 'center' | 'max'): void {
    const srcs = this.selectedPlacements();
    if (srcs.length < 2) { this.hooks.toast('SELECT 2+ OBJECTS'); return; }
    const idx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
    const vals = srcs.map((p) => p.pos[idx]);
    const lo = Math.min(...vals), hi = Math.max(...vals);
    const target = mode === 'min' ? lo : mode === 'max' ? hi : (lo + hi) / 2;
    this.pushUndo();
    for (const p of srcs) p.pos[idx] = target;
    this.refreshAll(); this.markDirty();
  }

  private distributeSelected(axis: 'x' | 'y' | 'z'): void {
    const srcs = this.selectedPlacements();
    if (srcs.length < 3) { this.hooks.toast('SELECT 3+ OBJECTS'); return; }
    const idx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
    const sorted = [...srcs].sort((a, b) => a.pos[idx] - b.pos[idx]);
    const lo = sorted[0].pos[idx], hi = sorted[sorted.length - 1].pos[idx];
    this.pushUndo();
    for (let i = 1; i < sorted.length - 1; i++) {
      sorted[i].pos[idx] = lo + ((hi - lo) * i) / (sorted.length - 1);
    }
    this.refreshAll(); this.markDirty();
  }

  // ---- form dialog ---------------------------------------------------------------

  /** Single-line text prompt (collection names etc.) — same overlay style
   *  as openFormDialog but returns a string. */
  private openTextDialog(title: string, def: string, onOk: (v: string) => void): void {
    const ov = document.createElement('div');
    ov.style.cssText = 'position:absolute;inset:0;background:rgba(2,4,10,.6);display:flex;align-items:center;justify-content:center;pointer-events:auto;z-index:9;';
    const box = document.createElement('div');
    box.style.cssText = 'background:rgba(8,14,28,.97);border:1px solid rgba(47,230,255,.4);padding:14px;width:280px;font-family:inherit;';
    box.innerHTML = `<div style="font-size:11px;letter-spacing:2px;color:#e8f4ff;margin-bottom:10px;">${escapeHtml(title)}</div>`;
    const inp = document.createElement('input');
    inp.type = 'text'; inp.maxLength = 40; inp.value = def;
    inp.style.cssText = 'width:100%;box-sizing:border-box;background:rgba(10,16,32,.8);border:1px solid rgba(47,230,255,.3);color:#e8f4ff;padding:6px 8px;font-family:inherit;font-size:11px;letter-spacing:1px;outline:none;';
    box.appendChild(inp);
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:8px;margin-top:12px;justify-content:flex-end;';
    const ok = document.createElement('button');
    ok.textContent = 'OK'; ok.style.cssText = `${miniBtn};color:#4dffa8;`;
    const cancel = document.createElement('button');
    cancel.textContent = 'CANCEL'; cancel.style.cssText = miniBtn;
    row.appendChild(cancel); row.appendChild(ok);
    box.appendChild(row);
    ov.appendChild(box);
    this.uiRoot.appendChild(ov);
    const close = (): void => ov.remove();
    cancel.addEventListener('click', close);
    ov.addEventListener('pointerdown', (ev) => { if (ev.target === ov) close(); });
    ok.addEventListener('click', () => { const v = inp.value.trim(); close(); onOk(v); });
    inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { const v = inp.value.trim(); close(); onOk(v); } if (ev.key === 'Escape') close(); });
    inp.focus(); inp.select();
  }

  private openFormDialog(title: string,
    fields: { key: string; label: string; def: number; step?: number; allowEmpty?: boolean }[],
    onOk: (vals: Record<string, number | null>) => void): void {
    const ov = document.createElement('div');
    ov.style.cssText = 'position:absolute;inset:0;background:rgba(2,4,10,.6);display:flex;align-items:center;justify-content:center;pointer-events:auto;z-index:9;';
    const box = document.createElement('div');
    box.style.cssText = 'background:rgba(8,14,28,.97);border:1px solid rgba(47,230,255,.4);padding:14px;width:280px;font-family:inherit;';
    box.innerHTML = `<div style="font-size:11px;letter-spacing:2px;color:#e8f4ff;margin-bottom:10px;">${escapeHtml(title)}</div>`;
    const inputs: Record<string, HTMLInputElement> = {};
    for (const f of fields) {
      const lab = document.createElement('label');
      lab.style.cssText = 'font-size:9px;color:#7d93ad;display:block;margin-top:6px;';
      lab.textContent = f.label;
      const inp = document.createElement('input');
      inp.type = 'number';
      inp.step = String(f.step ?? 0.5);
      inp.value = String(f.def);
      inp.style.cssText = numCss;
      box.appendChild(lab); box.appendChild(inp);
      inputs[f.key] = inp;
    }
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:8px;margin-top:12px;justify-content:flex-end;';
    const ok = document.createElement('button');
    ok.textContent = 'OK'; ok.style.cssText = `${miniBtn};color:#4dffa8;`;
    const cancel = document.createElement('button');
    cancel.textContent = 'CANCEL'; cancel.style.cssText = miniBtn;
    row.appendChild(cancel); row.appendChild(ok);
    box.appendChild(row);
    ov.appendChild(box);
    this.uiRoot.appendChild(ov);
    const close = (): void => ov.remove();
    cancel.addEventListener('click', close);
    ov.addEventListener('pointerdown', (ev) => { if (ev.target === ov) close(); });
    ok.addEventListener('click', () => {
      const vals: Record<string, number | null> = {};
      for (const f of fields) {
        const raw = inputs[f.key].value.trim();
        if (raw === '' && f.allowEmpty) { vals[f.key] = null; continue; }
        const v = parseFloat(raw);
        if (!isFinite(v)) { this.hooks.toast(`INVALID ${f.label}`); return; }
        vals[f.key] = v;
      }
      close();
      onOk(vals);
    });
  }

  private openArrayDialog(kind: 'linear' | 'circular'): void {
    if (kind === 'linear') {
      this.openFormDialog('ARRAY — LINEAR', [
        { key: 'count', label: 'COUNT (incl. original)', def: 5, step: 1 },
        { key: 'ox', label: 'OFFSET X', def: 2 },
        { key: 'oy', label: 'OFFSET Y', def: 0 },
        { key: 'oz', label: 'OFFSET Z', def: 0 },
        { key: 'rot', label: 'ROT STEP °', def: 0, step: 5 },
      ], (v) => this.arrayLinear(v.count!, v.ox!, v.oy!, v.oz!, v.rot!));
    } else {
      this.openFormDialog('ARRAY — CIRCULAR', [
        { key: 'count', label: 'COUNT (incl. original)', def: 8, step: 1 },
        { key: 'radius', label: 'RADIUS', def: 6 },
        { key: 'cx', label: 'CENTER X (blank = selection)', def: 0, allowEmpty: true },
        { key: 'cz', label: 'CENTER Z (blank = selection)', def: 0, allowEmpty: true },
        { key: 'yStep', label: 'Y STEP', def: 0 },
        { key: 'rot', label: 'ROT STEP ° (0 = even 360°)', def: 0, step: 5 },
      ], (v) => this.arrayCircular(v.count!, v.radius!, v.cx ?? null, v.cz ?? null, v.yStep!, v.rot!));
    }
  }

  private openAlignDialog(): void {
    this.openFormDialog('ALIGN', [
      { key: 'axis', label: 'AXIS (0=X 1=Y 2=Z)', def: 0, step: 1 },
      { key: 'mode', label: 'MODE (0=min 1=center 2=max)', def: 1, step: 1 },
    ], (v) => {
      const axis = (['x', 'y', 'z'] as const)[Math.max(0, Math.min(2, Math.round(v.axis!)))];
      const mode = (['min', 'center', 'max'] as const)[Math.max(0, Math.min(2, Math.round(v.mode!)))];
      this.alignSelected(axis, mode);
    });
  }

  private openDistributeDialog(): void {
    this.openFormDialog('DISTRIBUTE — EVEN SPACING', [
      { key: 'axis', label: 'AXIS (0=X 1=Y 2=Z)', def: 0, step: 1 },
    ], (v) => {
      const axis = (['x', 'y', 'z'] as const)[Math.max(0, Math.min(2, Math.round(v.axis!)))];
      this.distributeSelected(axis);
    });
  }

  // ---- command palette (F3 / EDIT) ------------------------------------------------

  // ---- shortcuts help (F1 / ?) ----------------------------------------------------

  private helpOverlay: HTMLElement | null = null;

  private toggleShortcutsHelp(): void {
    if (this.helpOverlay) { this.closeShortcutsHelp(); return; }
    const rows: [string, string][] = [
      ['MOUSE', 'LMB select · drag orbit · RMB pan · wheel zoom'],
      ['MODES', 'V select · B place · G move · R rotate · Y scale · L rail · 1-6 same'],
      ['TRANSFORM', 'G/R/S modal grab (X/Y/Z axis lock, type numbers, LMB/Enter confirm, Esc cancel) · drag = direct transform'],
      ['SELECTION', 'A all · Alt+A none · Ctrl+I invert · H hide · Alt+H unhide · Ctrl+D dup · Shift+D dup+grab · Del delete · Ctrl+C/V copy/paste'],
      ['GROUPS', 'Ctrl+G group · Ctrl+Shift+G ungroup · F3 = collections/commands'],
      ['RAIL', 'click = point · click segment = insert · click point = delete · Ctrl+click = duplicate · Alt/H = air point (Q/E height) · ENTER/RMB done'],
      ['VIEWS', 'Numpad 1/3/7 presets · Ctrl = opposite · 5 ortho · . frame sel · 0 frame all · X x-ray · drag view gizmo = orbit · click axis = snap'],
      ['CAMERA', 'numpad 2/4/6/8 orbit · +/- zoom · F3 palette · bookmarks via F3 "Camera:"'],
      ['SNAP', 'Shift+Tab toggle · SHIFT drag = fine · ALT drag = free'],
      ['FILE', 'Ctrl+S save · Ctrl+Enter test play · drag palette card onto view = place'],
      ['GAMEPAD', 'L-stick orbit · R-stick pan · LT/RT zoom · A pick center · B deselect · LB/RB undo/redo · Start = this help'],
    ];
    const ov = document.createElement('div');
    ov.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(3,6,14,.72);z-index:9;pointer-events:auto;';
    const card = document.createElement('div');
    card.style.cssText = 'width:min(560px,92%);max-height:84%;overflow:auto;background:rgba(8,14,28,.96);border:1px solid rgba(47,230,255,.35);padding:16px 20px;font-family:inherit;';
    card.innerHTML = `<div style="font-size:12px;letter-spacing:2px;color:#7fd8ff;margin-bottom:10px;">SHORTCUTS <span style="color:#5f7792;font-size:9px;">(F1 / ? / ESC CLOSE)</span></div>` +
      rows.map(([h, d]) => `<div style="margin:7px 0;"><div style="font-size:9px;letter-spacing:1px;color:#ffc94d;">${h}</div><div style="font-size:10px;color:#9db4d0;line-height:1.5;">${d}</div></div>`).join('');
    ov.appendChild(card);
    ov.addEventListener('click', (ev) => { if (ev.target === ov) this.closeShortcutsHelp(); });
    this.uiRoot.querySelector('.stage-editor')?.appendChild(ov);
    this.helpOverlay = ov;
  }

  private closeShortcutsHelp(): void {
    this.helpOverlay?.remove();
    this.helpOverlay = null;
  }

  private cmdOverlay: HTMLElement | null = null;
  private cmdInput: HTMLInputElement | null = null;
  private cmdList: HTMLElement | null = null;
  private cmdIndex = 0;
  private cmdCommands: { label: string; hint: string; run: () => void }[] = [];

  private buildCommands(): { label: string; hint: string; run: () => void }[] {
    const C = (label: string, hint: string, run: () => void) => ({ label, hint, run });
    return [
      // modes
      C('Mode: Select (V)', 'object selection mode', () => this.setMode('select')),
      C('Mode: Place (B)', 'ghost placement mode', () => this.setMode('place')),
      C('Mode: Move (G)', 'drag-move mode', () => this.setMode('move')),
      C('Mode: Rotate (T)', 'drag-rotate mode', () => this.setMode('rotate')),
      C('Mode: Scale (Y)', 'drag-scale mode', () => this.setMode('scale')),
      C('Mode: Rail (L)', 'rail path drawing', () => this.setMode('rail')),
      // transform
      C('Grab / Move (G)', 'modal move — X/Y/Z axis, numeric, LMB confirm', () => this.startModal('move')),
      C('Rotate (R)', 'modal yaw rotate — numeric degrees', () => this.startModal('rotate')),
      C('Scale (S)', 'modal scale — numeric factor', () => this.startModal('scale')),
      C('Duplicate (Ctrl+D)', 'clone selection in place', () => this.duplicateSelected()),
      C('Duplicate + Move (Shift+D)', 'clone then grab-drag', () => { this.duplicateSelected(); this.startModal('move'); }),
      C('Delete (Del)', 'delete selection', () => this.deleteSelected()),
      C('Undo (Ctrl+Z)', '', () => this.undo()),
      C('Redo (Ctrl+Shift+Z)', '', () => this.redo()),
      // selection
      C('Select All (A)', '', () => this.selectAllObjects()),
      C('Deselect All (Alt+A)', '', () => this.deselectAll()),
      C('Invert Selection (Ctrl+I)', '', () => this.invertSelection()),
      C('Hide Selected (H)', '', () => this.hideSelected()),
      C('Unhide All (Alt+H)', '', () => this.unhideAll()),
      C('Group (Ctrl+G)', 'make selection a movable group', () => this.groupSelected()),
      C('Ungroup (Ctrl+Shift+G)', '', () => this.ungroupSelected()),
      // collections
      C('Collection: Assign Selection To…', 'name a group for the outliner', () => {
        this.openTextDialog('ASSIGN COLLECTION', '', (v) => { if (v) this.assignCollection(v); });
      }),
      C('Collection: Clear Selection\'s Collection', '', () => this.assignCollection('')),
      ...this.collectionNames().flatMap((n) => [
        C(`Collection: Select "${n}"`, 'select every member', () => this.selectCollection(n)),
        C(`Collection: ${this.hiddenCollections.has(n) ? 'Show' : 'Hide'} "${n}"`, 'outliner visibility toggle', () => this.toggleCollectionHidden(n)),
      ]),
      // arrays / organize
      C('Array: Linear…', 'count + offset repeats', () => this.openArrayDialog('linear')),
      C('Array: Circular…', 'ring of copies', () => this.openArrayDialog('circular')),
      C('Align…', 'min/center/max on an axis', () => this.openAlignDialog()),
      C('Distribute…', 'even spacing on an axis', () => this.openDistributeDialog()),
      // views
      C('View: Front (Numpad1)', '', () => this.setViewPreset(0, 0.9)),
      C('View: Right (Numpad3)', '', () => this.setViewPreset(Math.PI / 2, 0.9)),
      C('View: Top (Numpad7)', '', () => this.setViewPreset(this.camYaw, 1.45)),
      C('View: Back (Ctrl+Numpad1)', '', () => this.setViewPreset(Math.PI, 0.9)),
      C('View: Left (Ctrl+Numpad3)', '', () => this.setViewPreset(-Math.PI / 2, 0.9)),
      C('View: Bottom (Ctrl+Numpad7)', '', () => this.setViewPreset(this.camYaw, -1.45)),
      C('Toggle Orthographic (Numpad5)', '', () => this.toggleOrtho()),
      C('Frame Selected (Numpad.)', '', () => this.focusSelected()),
      C('Frame All (Numpad0)', '', () => this.frameAll()),
      C('View: Previous', 'step back through view jumps', () => this.stepViewHistory(-1)),
      C('View: Next', 'step forward through view jumps', () => this.stepViewHistory(1)),
      // camera bookmarks 1-8
      ...([1, 2, 3, 4, 5, 6, 7, 8] as const).flatMap((n) => [
        C(`Camera: Set Bookmark ${n}`, 'save current view', () => this.setViewBookmark(n)),
        C(`Camera: Recall Bookmark ${n}`, this.viewBookmarks.has(n) ? '' : 'empty', () => this.recallViewBookmark(n)),
      ]),
      // viewport layers
      C('View: Toggle Grid', 'workspace grid visibility', () => this.toggleViewLayer('grid')),
      C('View: Toggle Bounds Outline', 'build-bounds rectangle', () => this.toggleViewLayer('bounds')),
      C('View: Toggle Rail Network', 'committed rail tubes', () => this.toggleViewLayer('rails')),
      C('View: Toggle X-Ray', 'non-selected parts become translucent', () => this.toggleXray()),
      C('UI Mode: Beginner ⇄ Pro', 'beginner hides snap bar, view gizmo, outliner', () => this.toggleUiMode()),
      // snap
      C('Toggle Snap (Shift+Tab)', '', () => this.toggleSnap()),
      C('Grid Size: 0.1', '', () => { this.gridSize = 0.1; this.refreshSnapBar(); }),
      C('Grid Size: 0.25', '', () => { this.gridSize = 0.25; this.refreshSnapBar(); }),
      C('Grid Size: 0.5', '', () => { this.gridSize = 0.5; this.refreshSnapBar(); }),
      C('Grid Size: 1', '', () => { this.gridSize = 1; this.refreshSnapBar(); }),
      C('Grid Size: 2', '', () => { this.gridSize = 2; this.refreshSnapBar(); }),
      C('Angle Snap: FREE', '', () => { this.snapDeg = 0; this.refreshSnapBar(); }),
      C('Angle Snap: 15°', '', () => { this.snapDeg = 15; this.refreshSnapBar(); }),
      C('Angle Snap: 45°', '', () => { this.snapDeg = 45; this.refreshSnapBar(); }),
      C('Angle Snap: 90°', '', () => { this.snapDeg = 90; this.refreshSnapBar(); }),
      // rail
      C('Rail: Finish Path (Enter)', '', () => this.finishRailDraft()),
      C('Rail: Cancel Draft (Esc)', '', () => this.cancelRailDraft()),
      C('Rail: Reverse Selected', 'flip point order', () => { if (this.selectedRailPath) { this.reverseRailPath(); this.markDirty(); } }),
      C('Rail: Smooth Selected', '', () => { const rp = this.selectedRailPath ? this.railPaths().find((r) => r.id === this.selectedRailPath) : null; if (rp) { this.smoothRailPath(rp); this.markDirty(); } }),
      C('Rail: Duplicate Selected', '', () => { if (this.selectedRailPath) this.duplicateRailPath(); }),
      C('Rail: Delete Selected', '', () => { if (this.selectedRailPath) this.deleteRailPath(); }),
      // file / misc
      C('Save (Ctrl+S)', '', () => void this.save()),
      C('Export Stage File…', 'download .mbstage.json backup', () => this.exportStageFile()),
      C('Import Stage File…', 'load a .mbstage.json / stage JSON', () => this.importStageFile()),
      C('Copy Stage JSON', 'stage data to clipboard for sharing', () => this.copyStageJson()),
      C('Paste Stage JSON', 'import stage data from clipboard', () => this.pasteStageJson()),
      C('Test Play (Ctrl+Enter / P)', '', () => this.testPlay()),
      C('Library', 'stage browser', () => this.toggleLibrary()),
      C('Map Network', '', () => this.hooks.onNetwork?.()),
      C('Copy (Ctrl+C)', '', () => this.copySelected()),
      C('Paste (Ctrl+V)', 'drops at cursor height', () => this.pasteClipboard()),
      C('Focus Selected', '', () => this.focusSelected()),
      C('Nudge Help', 'arrow keys move · Q/E rotate · Shift fine', () => this.hooks.toast('ARROWS move · Q/E rotate · SHIFT = fine snap')),
    ];
  }

  private openPalette(): void {
    if (!this.cmdOverlay) {
      const ov = document.createElement('div');
      ov.className = 'se-cmd-host';
      ov.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:7;';
      ov.innerHTML = `
        <div class="se-cmd" style="display:block;position:absolute;top:70px;left:50%;transform:translateX(-50%);width:420px;max-width:92%;background:rgba(5,9,20,.97);border:1px solid rgba(47,230,255,.5);pointer-events:auto;">
          <input class="se-cmd-in" placeholder="Type a command… (F3)" style="width:100%;box-sizing:border-box;background:transparent;border:none;border-bottom:1px solid rgba(47,230,255,.25);color:#e8f4ff;padding:9px 12px;font-family:inherit;font-size:12px;letter-spacing:1px;outline:none;"/>
          <div class="se-cmd-list" style="max-height:320px;overflow-y:auto;padding:4px 0;"></div>
        </div>`;
      this.uiRoot.appendChild(ov);
      this.cmdOverlay = ov;
      this.cmdInput = ov.querySelector('.se-cmd-in') as HTMLInputElement;
      this.cmdList = ov.querySelector('.se-cmd-list') as HTMLElement;
      this.cmdInput.addEventListener('input', () => this.renderPalette());
      this.cmdInput.addEventListener('keydown', (ev) => {
        ev.stopPropagation();
        const items = this.cmdList?.querySelectorAll<HTMLElement>('.se-cmd-item') ?? [];
        if (ev.key === 'ArrowDown') { this.cmdIndex = Math.min(items.length - 1, this.cmdIndex + 1); this.renderPalette(); ev.preventDefault(); }
        else if (ev.key === 'ArrowUp') { this.cmdIndex = Math.max(0, this.cmdIndex - 1); this.renderPalette(); ev.preventDefault(); }
        else if (ev.key === 'Enter') { const el = items[this.cmdIndex]; if (el) (el as HTMLElement).click(); }
        else if (ev.key === 'Escape') this.closePalette();
      });
      ov.addEventListener('pointerdown', (ev) => { if (ev.target === ov) this.closePalette(); });
    }
    this.cmdCommands = this.buildCommands();
    this.cmdIndex = 0;
    this.cmdInput!.value = '';
    this.renderPalette();
    this.cmdInput!.focus();
  }

  private closePalette(): void {
    if (this.cmdOverlay) this.cmdOverlay.style.display = 'none';
  }

  private renderPalette(): void {
    const list = this.cmdList;
    if (!list) return;
    const q = (this.cmdInput?.value ?? '').trim().toLowerCase();
    const items = this.cmdCommands.filter((c) => !q || c.label.toLowerCase().includes(q) || c.hint.toLowerCase().includes(q));
    this.cmdIndex = Math.min(this.cmdIndex, Math.max(0, items.length - 1));
    list.innerHTML = '';
    items.slice(0, 40).forEach((c, i) => {
      const row = document.createElement('div');
      row.className = 'se-cmd-item';
      row.style.cssText = `padding:6px 12px;cursor:pointer;font-size:11px;letter-spacing:1px;${i === this.cmdIndex ? 'background:rgba(47,230,255,.15);color:#e8f4ff;' : 'color:#9fb4cc;'}`;
      row.innerHTML = `<span style="flex:1;">${escapeHtml(c.label)}</span><span style="font-size:9px;color:#5f7792;">${escapeHtml(c.hint)}</span>`;
      row.addEventListener('mouseenter', () => { this.cmdIndex = i; this.renderPalette(); });
      row.addEventListener('click', () => { this.closePalette(); c.run(); });
      list.appendChild(row);
    });
    if (!items.length) list.innerHTML = '<div style="padding:8px 12px;font-size:10px;color:#5f7792;">NO MATCH</div>';
  }

  // ---- view gizmo -------------------------------------------------------------------

  private buildViewGizmo(el: HTMLElement): void {
    let drag: { x: number; y: number; moved: boolean } | null = null;
    el.addEventListener('pointerdown', (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
      drag = { x: ev.clientX, y: ev.clientY, moved: false };
      el.setPointerCapture(ev.pointerId);
    });
    el.addEventListener('pointermove', (ev) => {
      if (!drag) return;
      const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      if (drag.moved) {
        this.camYaw -= dx * 0.012;
        this.camPitch = Math.min(1.45, Math.max(-1.45, this.camPitch + dy * 0.012));
        drag.x = ev.clientX; drag.y = ev.clientY;
      }
    });
    el.addEventListener('pointerup', (ev) => {
      if (drag && !drag.moved) {
        // click → snap to nearest axis view
        const r = el.getBoundingClientRect();
        const px = (ev.clientX - r.left) * (96 / r.width);
        const py = (ev.clientY - r.top) * (96 / r.height);
        const ends = this.gizmoAxisScreen();
        let best: { d: number; yaw: number; pitch: number } | null = null;
        for (const ax of ends) {
          const d = distToSeg(px, py, 48, 48, ax.x, ax.y);
          if (d < 14 && (!best || d < best.d)) best = { d, yaw: ax.yaw, pitch: ax.pitch };
        }
        if (best) this.setViewPreset(best.yaw, best.pitch);
      }
      drag = null;
    });
  }

  /** Screen-space endpoints (96×96 space) of the 3 world axes for the view gizmo. */
  private gizmoAxisScreen(): { x: number; y: number; yaw: number; pitch: number; front: boolean }[] {
    const cam = this.activeCam();
    cam.updateMatrixWorld();
    const out: { x: number; y: number; yaw: number; pitch: number; front: boolean }[] = [];
    const axes: { v: THREE.Vector3; yaw: number; pitch: number }[] = [
      { v: new THREE.Vector3(1, 0, 0), yaw: Math.PI / 2, pitch: 0.9 },    // +X → right view
      { v: new THREE.Vector3(0, 1, 0), yaw: this.camYaw, pitch: 1.45 },   // +Y → top view
      { v: new THREE.Vector3(0, 0, 1), yaw: 0, pitch: 0.9 },              // +Z → front view
    ];
    for (const ax of axes) {
      const c = ax.v.clone().applyQuaternion(cam.quaternion); // camera space
      const front = -c.z > 0.08;
      const len = front ? 30 : 16;
      const d = Math.hypot(c.x, c.y) || 1;
      const ex = 48 + (c.x / d) * len;
      const ey = 48 - (c.y / d) * len;
      out.push({ x: ex, y: ey, yaw: ax.yaw, pitch: ax.pitch, front });
    }
    return out;
  }

  private updateViewGizmo(): void {
    const el = this.viewGizmoEl;
    if (!el) return;
    const ends = this.gizmoAxisScreen();
    const lines = el.querySelectorAll<SVGLineElement>('.vg-axes line');
    const labels = el.querySelectorAll<SVGTextElement>('.vg-axes text');
    ends.forEach((ax, i) => {
      const ln = lines[i];
      if (ln) {
        ln.setAttribute('x2', String(ax.x.toFixed(1)));
        ln.setAttribute('y2', String(ax.y.toFixed(1)));
        ln.style.opacity = ax.front ? '1' : '0.3';
      }
      const lb = labels[i];
      if (lb) {
        lb.setAttribute('x', String((ax.x + (ax.x > 48 ? 5 : ax.x < 48 ? -14 : 0)).toFixed(1)));
        lb.setAttribute('y', String((ax.y + (ax.y < 48 ? -5 : 9)).toFixed(1)));
        lb.style.opacity = ax.front ? '1' : '0.3';
      }
    });
  }

  // ---- gamepad ---------------------------------------------------------------

  /** Standard-mapping gamepad: left stick orbits, right stick pans/zooms,
   *  LT/RT dolly, A = pick under reticle, B = deselect, LB/RB = undo/redo,
   *  Start = shortcuts help. Polled every frame; absent pads are free. */
  private pollGamepad(dt: number): void {
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : null;
    if (!pads) return;
    let gp: Gamepad | null = null;
    for (const p of pads) if (p && p.connected) { gp = p; break; }
    if (!gp) { this.gpPrev = []; return; }
    const ax = (i: number): number => { const v = gp!.axes[i] ?? 0; return Math.abs(v) > 0.18 ? v : 0; };
    const lx = ax(0), ly = ax(1), rx = ax(2), ry = ax(3);
    const btnVal = (i: number): number => gp!.buttons[i]?.value ?? (gp!.buttons[i]?.pressed ? 1 : 0);
    const pressed = (i: number): boolean => !!gp!.buttons[i]?.pressed && !this.gpPrev[i];
    this.gpPrev = gp.buttons.map((b) => b.pressed);

    if (this.modal) {
      if (pressed(0)) this.confirmModal();
      else if (pressed(1)) this.cancelModal();
      return;
    }
    // sticks — orbit + pan (same math as mouse/RMB)
    this.camYaw -= lx * dt * 1.9;
    this.camPitch = THREE.MathUtils.clamp(this.camPitch + ly * dt * 1.5, 0.15, 1.45);
    const fwd = new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const panSpd = this.camDist * 0.9 * dt;
    this.camTarget.addScaledVector(right, rx * panSpd).addScaledVector(fwd, -ry * panSpd);
    // triggers dolly (LT pulls in, RT pushes out)
    const dolly = (btnVal(7) - btnVal(6)) * dt * 1.6;
    if (dolly) this.camDist = Math.min(160, Math.max(6, this.camDist * (1 - dolly)));
    // buttons — edge-triggered ops
    if (pressed(0)) {
      const id = this.pickObjectNdc(0, 0);
      if (id) {
        this.state.selected = new Set([id]);
        this.selectedRailPath = null;
        this.refreshSelection();
      }
    }
    if (pressed(1)) { this.deselectAll(); this.selectedRailPath = null; this.refreshSelection(); }
    if (pressed(4)) this.undo();
    if (pressed(5)) this.redo();
    if (pressed(9)) this.toggleShortcutsHelp();
  }

  // ---- translate gizmo (world-space X/Y/Z arrows) ------------------------------------

  private ensureTranslateGizmo(): THREE.Group {
    if (this.translateGizmo) return this.translateGizmo;
    const g = new THREE.Group();
    const colors: Record<string, number> = { x: 0xff5470, y: 0x33dd88, z: 0x4da6ff };
    const dirs: Record<string, THREE.Vector3> = {
      x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1),
    };
    for (const key of ['x', 'y', 'z'] as const) {
      const dir = dirs[key];
      const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(0.03, 0.03, 1.0, 8),
        new THREE.MeshBasicMaterial({ color: colors[key], depthTest: true, transparent: true, opacity: 0.9 }),
      );
      shaft.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      shaft.position.copy(dir).multiplyScalar(0.55);
      const head = new THREE.Mesh(
        new THREE.ConeGeometry(0.085, 0.28, 10),
        shaft.material as THREE.Material,
      );
      head.quaternion.copy(shaft.quaternion);
      head.position.copy(dir).multiplyScalar(1.15);
      for (const m of [shaft, head]) {
        m.userData.seGizmoAxis = key;
        m.userData.seEnv = true; // rebuilt/cleaned with scene env? NO — keep out of seEnv
        delete m.userData.seEnv;
        g.add(m);
      }
    }
    g.visible = false;
    g.userData.isGizmo = true;
    this.scene.add(g);
    this.translateGizmo = g;
    return g;
  }

  private refreshTranslateGizmo(): void {
    const g = this.ensureTranslateGizmo();
    const show = this.state.selected.size > 0 && !this.selectedRailPath && !this.modal
      && this.mode !== 'rail' && this.mode !== 'place';
    if (!show) { g.visible = false; return; }
    if (this.selBox) {
      const c = new THREE.Vector3();
      this.selBox.box.getCenter(c);
      g.position.copy(c);
    } else {
      g.position.copy(this.selectionCentroid());
    }
    g.visible = true;
  }

  private pickGizmoAxis(e: PointerEvent): 'x' | 'y' | 'z' | null {
    if (!this.translateGizmo?.visible) return null;
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.activeCam());
    const hits = this.raycaster.intersectObjects(this.translateGizmo.children, true);
    const h = hits.find((x) => x.object.userData.seGizmoAxis);
    return h ? (h.object.userData.seGizmoAxis as 'x' | 'y' | 'z') : null;
  }

  // ============================== frame ========================================

  resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.applyViewportLayout();
    const cam = this.activeCam();
    if (cam instanceof THREE.PerspectiveCamera) cam.aspect = w / h;
    (cam as THREE.PerspectiveCamera).updateProjectionMatrix();
  }

  update(dt: number): void {
    if (this.disposed || !this.state) return;
    // camera — position whichever projection is active
    const cp = Math.cos(this.camPitch), sp = Math.sin(this.camPitch);
    const cam = this.activeCam();
    cam.position.set(
      this.camTarget.x + Math.sin(this.camYaw) * cp * this.camDist,
      this.camTarget.y + sp * this.camDist,
      this.camTarget.z + Math.cos(this.camYaw) * cp * this.camDist,
    );
    cam.lookAt(this.camTarget);
    if (cam instanceof THREE.OrthographicCamera) {
      // ortho frustum scales with zoom distance so wheel-zoom still works
      const w = this.canvas.clientWidth || 1;
      const h = this.canvas.clientHeight || 1;
      const halfH = this.camDist * Math.tan(THREE.MathUtils.degToRad(27.5));
      cam.left = -halfH * (w / h); cam.right = halfH * (w / h);
      cam.top = halfH; cam.bottom = -halfH;
      cam.updateProjectionMatrix();
    }
    this.updateViewGizmo();
    // sky dome follows the camera like the in-game sky does
    this.skyTime += dt;
    if (this.sky) {
      this.sky.mesh.position.copy(cam.position);
      this.sky.material.uniforms.uTime.value = this.skyTime;
    }
    this.lighting?.update(dt, this.skyTime);
    this.pollGamepad(dt);
    // arrow-key nudge for selected
    const sp2 = 14 * dt;
    let nudged = false;
    const fwd = new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    // WASD: pan the camera target across the ground plane (Shift = fast)
    // suppressed during modal transforms so held keys don't fight the drag
    if (!this.modal) {
      const camSpd = (this.keys.has('shift') ? 34 : 11) * dt;
      if (this.keys.has('w')) this.camTarget.addScaledVector(fwd, camSpd);
      if (this.keys.has('s')) this.camTarget.addScaledVector(fwd, -camSpd);
      if (this.keys.has('a')) this.camTarget.addScaledVector(right, -camSpd);
      if (this.keys.has('d')) this.camTarget.addScaledVector(right, camSpd);
      const move = new THREE.Vector3();
      if (this.keys.has('arrowup')) move.add(fwd);
      if (this.keys.has('arrowdown')) move.sub(fwd);
      if (this.keys.has('arrowleft')) move.sub(right);
      if (this.keys.has('arrowright')) move.add(right);
      const placing = this.mode === 'place' && this.state.activePrefab;
      // in RAIL mode Q/E drive the air-build height (keydown handler) — don't rotate
      const railMode = this.mode === 'rail';
      if (this.keys.has('q') && !railMode) {
        if (placing) { this.ghostRotY = (this.ghostRotY + dt * 1.2) % (Math.PI * 2); this.moveGhost(this.lastGhostPoint, 0); }
        else { this.rotateSelected(dt * 1.2, false); nudged = true; }
      }
      if (this.keys.has('e') && !railMode) {
        if (placing) { this.ghostRotY = (this.ghostRotY - dt * 1.2) % (Math.PI * 2); this.moveGhost(this.lastGhostPoint, 0); }
        else { this.rotateSelected(-dt * 1.2, false); nudged = true; }
      }
      if (move.lengthSq() > 0) {
        move.normalize().multiplyScalar(sp2);
        // arrow-key nudge is a precision tool — free by default, Shift snaps to grid
        this.moveSelected(move, this.keys.has('shift') ? 0.5 : 0);
        nudged = true;
      }
      // one undo point per key-hold, not per frame
      if (nudged && !this._nudgeDown) this.pushUndo();
      this._nudgeDown = nudged;
      if (nudged) this.markDirty();
    } else {
      this._nudgeDown = false;
    }
    // ghost pulse
    // ghost rotation is driven by ghostRotY (R key), not auto-spin
    // validation runs on a debounce from markDirty() — never per frame
  }

  render(): void {
    if (this.disposed || !this.state) return;
    this.renderer.render(this.scene, this.activeCam());
  }

  refreshAll(): void {
    this.el.count.textContent = `${this.partCount()}/${MAX_STAGE_PARTS} PARTS · REV ${this.state.stage.revision}`;
    this.refreshValidation();
    this.refreshSelection();
    this.refreshOutliner();
    this.rebuildLevel();
  }

  private markDirty(): void {
    this.state.dirty = true;
    this.state.stage.updatedAt = Date.now();
    this.el.count.textContent = `${this.partCount()}/${MAX_STAGE_PARTS} PARTS · DIRTY`;
    this.scheduleAutosave();
    this.scheduleValidation();
  }

  /** Debounced autosave — persists to IndexedDB ~3s after the last edit so a
   *  crash/close never loses work. Manual SAVE still forces thumbnail+toast. */
  private scheduleAutosave(): void {
    if (this.autosaveTimer) clearTimeout(this.autosaveTimer);
    this.autosaveTimer = setTimeout(() => { void this.autosave(); }, 3000);
  }

  private enqueueSave(quiet: boolean): Promise<boolean> {
    const p = this.saveChain.then(() => this.saveInternal(quiet));
    this.saveChain = p.catch(() => false);
    return p;
  }

  private async autosave(): Promise<void> {
    if (!this.state.dirty) return;
    if (this.saving) { this.scheduleAutosave(); return; }
    this.saving = true;
    try {
      await this.enqueueSave(true);
    } finally {
      this.saving = false;
    }
    if (this.state.dirty) this.scheduleAutosave(); // edits landed mid-save
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    if (this.autosaveTimer) { clearTimeout(this.autosaveTimer); this.autosaveTimer = null; }
    // flush a final quiet save so closing the editor never loses the last edits
    if (this.state?.dirty) void this.enqueueSave(true);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('dragover', this.onCanvasDragOver);
    this.canvas.removeEventListener('drop', this.onCanvasDrop);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('pointercancel', this.onPointerCancel);
    window.removeEventListener('blur', this.onPointerCancel);
    this.uiRoot.querySelector('.stage-editor')?.remove();
    this.cmdOverlay?.remove();
    this.cmdOverlay = null;
    this.helpOverlay?.remove();
    this.helpOverlay = null;
    if (this.translateGizmo) {
      this.scene.remove(this.translateGizmo);
      this.translateGizmo.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose?.(); (m.material as THREE.Material)?.dispose?.(); });
      this.translateGizmo = null;
    }
    this.orthoCam = null;
    this.cancelRailDraft();
    if (this.railHandles) {
      this.scene.remove(this.railHandles);
      this.railHandles.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose?.(); });
      this.railHandles = null;
    }
    if (this.airGuide) {
      this.scene.remove(this.airGuide);
      this.airGuide.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose?.();
        const mat = (o as unknown as THREE.Sprite).material as THREE.Material | THREE.Material[] | undefined;
        (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach((mm) => { mm.dispose(); (mm as THREE.SpriteMaterial).map?.dispose?.(); });
      });
      this.airGuide = null;
    }
    this.state?.stage.placements.forEach(() => {});
    if (this.sky) {
      this.scene.remove(this.sky.mesh);
      this.sky.mesh.geometry.dispose();
      this.sky.material.dispose();
      this.sky = null;
    }
    this.lighting?.dispose();
    this.lighting = null;
    this.thumbRenderer?.dispose();
    this.thumbRenderer = null;
    this.physics.dispose();
  }
}

const snap = (v: number): number => Math.round(v * 2) / 2;

// ---- HSV color helpers for the environment picker -------------------------
const hsvToRgb = (h: number, s: number, v: number): [number, number, number] => {
  const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
  const seg = Math.floor(h / 60) % 6;
  const r = [c, x, 0, 0, x, c][seg], g = [x, c, c, x, 0, 0][seg], bl = [0, 0, x, c, c, x][seg];
  return [(r + m) * 255, (g + m) * 255, (bl + m) * 255];
};
const rgbToHsv = (r: number, g: number, bl: number): [number, number, number] => {
  r /= 255; g /= 255; bl /= 255;
  const mx = Math.max(r, g, bl), mn = Math.min(r, g, bl), d = mx - mn;
  let h = 0;
  if (d) {
    if (mx === r) h = 60 * (((g - bl) / d) % 6);
    else if (mx === g) h = 60 * ((bl - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  if (h < 0) h += 360;
  return [h, mx ? d / mx : 0, mx];
};
const hsvToHex = (h: number, s: number, v: number): number => {
  const [r, g, bl] = hsvToRgb(h, s, v);
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl);
};
const hexToHsv = (hex: number): [number, number, number] =>
  rgbToHsv((hex >> 16) & 255, (hex >> 8) & 255, hex & 255);

type EnvField = 'accent' | 'skyTop' | 'skyBottom' | 'fogColor';
const ENV_FIELDS: EnvField[] = ['accent', 'skyTop', 'skyBottom', 'fogColor'];
const ENV_LABELS: Record<EnvField, string> = { accent: 'ACCENT', skyTop: 'SKY TOP', skyBottom: 'SKY BOTTOM', fogColor: 'FOG' };
const ENV_PRESETS: number[] = [
  0x2fe6ff, 0x071c3c, 0x9fe2ff, 0xff4d8d, 0xb46bff, 0x4dffa8,
  0xff8ad8, 0xffd27a, 0x7dff6a, 0xff6a4d, 0xf2f6ff, 0x0a0e18,
];
const btnCss = 'background:rgba(14,22,42,.85);border:1px solid rgba(90,120,160,.4);color:#c8d8ec;padding:6px 12px;font-size:10px;letter-spacing:1px;font-family:inherit;cursor:pointer;';
const miniBtn = 'background:rgba(14,22,42,.85);border:1px solid rgba(90,120,160,.4);color:#c8d8ec;padding:3px 8px;font-size:9px;letter-spacing:1px;font-family:inherit;cursor:pointer;';
const numCss = 'width:100%;background:rgba(10,16,32,.8);border:1px solid rgba(90,120,160,.3);color:#e8f4ff;padding:4px 6px;font-size:10px;font-family:inherit;margin:2px 0 6px;box-sizing:border-box;';
const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
/** Distance from point (px,py) to segment (x1,y1)-(x2,y2). */
const distToSeg = (px: number, py: number, x1: number, y1: number, x2: number, y2: number): number => {
  const dx = x2 - x1, dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2)) : 0;
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
};

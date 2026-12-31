import * as THREE from 'three';
import type { MatchConfig, MatchResult, MapId, Settings, WeaponId } from '../shared/types';
import { ProgressionStore } from './progression/ProgressionStore';
import { MAP_ORDER, MAPS, MODES, WEAPON_ORDER } from '../shared/gameData';
import { ownsArsenal } from '../shared/arsenal';
import { Renderer } from './rendering/Renderer';
import { createSky } from './rendering/Lighting';
import { createLightShafts } from './rendering/Environment';
import { PhysicsWorld } from './physics/PhysicsWorld';
import { AudioManager } from './audio/AudioManager';
import { InputManager } from './input/InputManager';
import { TouchControls } from './input/TouchControls';
import { SettingsStore, isMobileDevice, motionReduced } from './core/Settings';
import { ProfileStore } from './core/Storage';
import { saveSystem } from './core/SaveSystem';
import { Match } from './match/Match';
import { RemoteMatch } from './match/RemoteMatch';
import { NetClient } from './net/NetClient';
import { accountApi } from './net/Account';
import type { NetLoadout, NetPracticePose, OnlineStartMsg } from '../shared/net';
import { Hud } from './ui/Hud';
import type { StageEditor } from './stage/StageEditor';
import { StageStore } from './stage/StageStore';
import type { MapNetwork } from './ui/MapNetwork';
import type { CustomStageDefinition } from '../shared/stage';
import { LabOverlay } from './ui/LabOverlay';
import { UIManager, type UIActions, type MenuScreen } from './ui/UIManager';
import { el, toast } from './ui/dom';
import { STORY_BOSSES, STORY_STAGE_MAP, STORY_STAGES, mainStages, storyAtmo, stageName, stageChapter, stageRegion, bossName } from '../shared/story';
import { storyProgress } from './story/StoryProgress';
import { achievementStore } from './story/AchievementStore';
import { achievementName } from '../shared/achievements';
import type { WildshiftSession } from './wildshift/WildshiftSession';
import type { WildshiftHud } from './wildshift/WildshiftHud';
import { wildshiftProgress } from './wildshift/WildshiftProgress';
import type { WildRift } from '../shared/wildshift';
import { regionAt } from '../shared/wildshift';
import { playArrivalCard } from './ui/WorldCinematic';
type GameMode = 'boot' | 'menu' | 'match' | 'results' | 'wildshift' | 'stage';

const MENU_FOV = 50;

interface PracticeHologram {
  group: THREE.Group;
  bodyGroup: THREE.Group;
  ring: THREE.Mesh;
  bodyMat: THREE.MeshBasicMaterial;
  wireMat: THREE.MeshBasicMaterial;
  ringMat: THREE.MeshBasicMaterial;
  cur: THREE.Vector3;
  target: THREE.Vector3;
  yaw: number;
  targetYaw: number;
  firing: number;
  targetFiring: number;
  alive: boolean;
  active: boolean;
  phase: number;
  lastSeen: number;
  team: number;
}

export class Game implements UIActions {
  canvas: HTMLCanvasElement;
  uiRoot: HTMLElement;
  settings: SettingsStore;
  profile: ProfileStore;
  audio: AudioManager;
  physics: PhysicsWorld;
  input: InputManager;
  renderer: Renderer;
  camera: THREE.PerspectiveCamera;
  hud: Hud;
  ui: UIManager;
  net: NetClient;
  /** Versioned, validated save layer (exposed for diagnostics/tests). */
  readonly save = saveSystem;
  touch: TouchControls | null = null;
  /** True on phones/tablets (auto-detected). Use `touchActive` to know whether the touch HUD is in use. */
  private touchDevice: boolean;

  /** Live value consumed by UI panels (HELP chip etc.): true when the touch/mobile controls are active. */
  get isMobile(): boolean {
    return this.touchActive;
  }

  get isOnlineMatch(): boolean {
    return this.onlineRole !== null;
  }

  /** True when the touch HUD / virtual gamepad should be used (auto-detected or forced by settings). */
  get touchActive(): boolean {
    const mode = this.settings.data.touchMode ?? 'auto';
    return mode === 'on' || (mode !== 'off' && this.touchDevice);
  }

  match: Match | null = null;
  remoteMatch: RemoteMatch | null = null;
  /** WILDSHIFT open-world session (VAELORA). */
  wildshift: WildshiftSession | null = null;
  private wildshiftHud: WildshiftHud | null = null;
  private wildshiftBooting = false;
  private wsErrAt = 0;
  /** Set when a rift match should return to WILDSHIFT instead of results. */
  private wildshiftReturn: string | null = null;
  private wsMapOpen = false;
  private wsJournalOpen = false;
  /** CITYCORE: menu screen currently overlaying the paused city match. */
  private cityOverlay: MenuScreen | null = null;
  /** Long-term progression (contracts / mastery / codex). Assigned before UIManager runs. */
  readonly progression: ProgressionStore;

  onlineRole: 'host' | 'guest' | null = null;
  // ---- online lobby practice range (local sim + peer holograms)
  private practiceActive = false;
  private practiceMap: MapId | null = null;
  private practiceSendAccum = 0;
  private practiceHolograms = new Map<string, PracticeHologram>();
  private practicePendingPoses = new Map<string, NetPracticePose>();
  private practiceOverlayEl: HTMLElement | null = null;
  private labOverlay: LabOverlay | null = null;
  private snapAccum = 0;
  /** Adaptive snapshot cadence: building + serializing a snapshot costs main-
   *  thread time on the host, so the interval backs off when it gets expensive
   *  (busy maps / many players) and returns to 20 Hz when cheap again. */
  private snapInterval = 1 / 20;
  private snapCostAvg = 0;
  private quickCallIdx = 0;
  mode: GameMode = 'boot';
  private stageEditor: StageEditor | null = null;
  private stageEditorLoading = false;
  private stageTestStage: CustomStageDefinition | null = null;
  private mapNetwork: MapNetwork | null = null;
  private mapNetworkLoading = false;
  lastConfig: MatchConfig | null = null;
  audioStarted = false;

  private menuScene: THREE.Scene;
  private menuCore: THREE.Group;
  private menuRingA: THREE.Mesh;
  private menuRingB: THREE.Mesh;
  private pausedAt = 0;
  private menuCrates: { mesh: THREE.Mesh; radius: number; y: number; speed: number; phase: number; spin: number }[] = [];
  private menuSkyMat: THREE.ShaderMaterial;
  private menuSky: THREE.Mesh;
  private menuTime = 0;
  private lockHint: HTMLElement;
  private raf = 0;
  private lastTime = 0;
  private fpsAccum = 0;
  private menuDtAccum = 0;
  private menuLastRender = 0;
  private started = false;

  constructor(canvas: HTMLCanvasElement, uiRoot: HTMLElement) {
    this.canvas = canvas;
    this.uiRoot = uiRoot;
    this.settings = new SettingsStore();
    this.profile = new ProfileStore();
    this.progression = new ProgressionStore(this.profile);
    this.audio = new AudioManager();
    this.physics = new PhysicsWorld();

    const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    this.touchDevice = isMobileDevice() || coarse;

    this.camera = new THREE.PerspectiveCamera(MENU_FOV, window.innerWidth / Math.max(1, window.innerHeight), 0.1, 800);
    this.camera.rotation.order = 'YXZ';

    // Debug/test handle (read-only usage encouraged).
    (window as unknown as { __game?: Game }).__game = this;

    const menu = this.buildMenuScene();
    this.menuScene = menu.scene;
    this.menuCore = menu.core;
    this.menuRingA = menu.ringA;
    this.menuRingB = menu.ringB;
    this.menuCrates = menu.crates;
    this.menuSkyMat = menu.skyMat;
    this.menuSky = menu.skyMesh;

    this.renderer = new Renderer(canvas, this.settings.data, this.menuScene, this.camera);
    this.camera.fov = MENU_FOV;
    this.camera.updateProjectionMatrix();

    this.input = new InputManager(canvas, this.settings.data);
    this.input.setLockCallback((locked) => this.onPointerLock(locked));

    this.net = new NetClient();
    this.wireNetCallbacks();

    // HUD lives directly in the UI root; menus live in their own layer above it.
    this.hud = new Hud(this.uiRoot, false);
    this.hud.setVisible(false);

    this.ui = new UIManager(this.uiRoot, this);
    this.ui.show('title');

    // Account: restore session; while logged in, periodically push a cloud save.
    // On session restore, auto-merge local ↔ cloud (newer wins). If the cloud
    // save was newer it has been written to localStorage — reload once so all
    // systems pick it up (safe here: no match is running yet).
    void accountApi.restore().then(async (acc) => {
      if (!acc) return;
      const sync = await accountApi.autoSyncSave().catch(() => 'none' as const);
      if (sync === 'cloud') setTimeout(() => location.reload(), 400);
    });
    setInterval(() => {
      if (accountApi.account && !this.match && !this.remoteMatch) {
        void accountApi.pushSave().catch(() => { /* offline */ });
      }
    }, 90000);

    this.lockHint = el('div', { class: 'lock-hint', id: 'lock-hint' }, 'クリックでマウスをキャプチャ  ·  CLICK TO CAPTURE MOUSE');
    this.uiRoot.appendChild(this.lockHint);

    this.canvas.addEventListener('click', () => {
      const activeMenu = this.match?.paused || this.match?.localMenuOpen || this.remoteMatch?.localMenuOpen;
      const wildMenu = this.mode === 'wildshift' && (this.ui.isOpen || this.wsMapOpen || this.wsJournalOpen);
      if (this.mode === 'match' && (this.match || this.remoteMatch) && !activeMenu && !this.touchActive && !this.input.pointerLocked) {
        this.input.requestLock();
      } else if (this.mode === 'wildshift' && this.wildshift && !wildMenu && !this.touchActive && !this.input.pointerLocked) {
        this.input.requestLock();
      }
    });

    this.installZoomGuards();
    window.addEventListener('resize', () => this.onResize());
    window.addEventListener('keydown', (e) => this.onGlobalKey(e));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.mode === 'match' && this.match && !this.match.paused && !this.match.finished && !this.match.isOnline) {
        this.pause();
      } else if (document.hidden && this.mode === 'wildshift' && this.wildshift && this.ui.screen !== 'pause') {
        this.pauseWildshift();
      }
    });
  }

  // =========================================================================
  // Menu 3D backdrop (purely cosmetic; rendered behind the menus)
  // =========================================================================

  private buildMenuScene(): {
    scene: THREE.Scene;
    core: THREE.Group;
    ringA: THREE.Mesh;
    ringB: THREE.Mesh;
    crates: { mesh: THREE.Mesh; radius: number; y: number; speed: number; phase: number; spin: number }[];
    skyMat: THREE.ShaderMaterial;
    skyMesh: THREE.Mesh;
  } {
    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x040b16, 0.022);
    const sunDir = new THREE.Vector3(0.45, 0.8, 0.35);
    const sky = createSky(0x0b2c50, 0x02050b, sunDir, 0x2fe6ff);
    scene.add(sky.mesh);

    scene.add(new THREE.HemisphereLight(0x8fd8ff, 0x0b1220, 0.85));
    const key = new THREE.DirectionalLight(0xdff6ff, 2.4);
    key.position.set(7, 11, 8);
    scene.add(key);
    const rimViolet = new THREE.PointLight(0x9b5cff, 140, 42, 2);
    rimViolet.position.set(-7, 4.5, -5);
    scene.add(rimViolet);
    const rimCyan = new THREE.PointLight(0x2fe6ff, 110, 42, 2);
    rimCyan.position.set(7, 2.5, 5.5);
    scene.add(rimCyan);
    const rimAmber = new THREE.PointLight(0xffa42e, 80, 36, 2);
    rimAmber.position.set(4, -1.5, -6);
    scene.add(rimAmber);
    scene.add(createLightShafts(0x2fe6ff, [[-7, 4.5, -5], [7, 2.5, 5.5], [4, -1.5, -6]]));

    // floor grid
    const grid = new THREE.GridHelper(90, 60, 0x2fe6ff, 0x123a55);
    grid.position.y = -3.2;
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.32;
    scene.add(grid);
    const grid2 = new THREE.GridHelper(90, 30, 0x9b5cff, 0x3a2a65);
    grid2.position.y = 9;
    (grid2.material as THREE.Material).transparent = true;
    (grid2.material as THREE.Material).opacity = 0.14;
    scene.add(grid2);

    // central flux core
    const core = new THREE.Group();
    const ico = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.25, 1),
      new THREE.MeshStandardMaterial({
        color: 0x0c2c42,
        emissive: 0x2fe6ff,
        emissiveIntensity: 1.7,
        metalness: 0.55,
        roughness: 0.22,
        flatShading: true,
      }),
    );
    core.add(ico);
    const heart = new THREE.Mesh(new THREE.SphereGeometry(0.55, 24, 16), new THREE.MeshBasicMaterial({ color: 0xd9fbff }));
    core.add(heart);
    const shell = new THREE.Mesh(
      new THREE.IcosahedronGeometry(2.05, 1),
      new THREE.MeshBasicMaterial({ color: 0x7df2ff, wireframe: true, transparent: true, opacity: 0.4, toneMapped: false }),
    );
    core.add(shell);
    core.position.set(0, 0.4, 0);
    scene.add(core);

    const ringMatA = new THREE.MeshBasicMaterial({ color: 0x2fe6ff, transparent: true, opacity: 0.6, toneMapped: false });
    const ringMatB = new THREE.MeshBasicMaterial({ color: 0xffa42e, transparent: true, opacity: 0.5, toneMapped: false });
    const ringA = new THREE.Mesh(new THREE.TorusGeometry(3.5, 0.028, 8, 140), ringMatA);
    ringA.position.set(0, 0.4, 0);
    scene.add(ringA);
    const ringB = new THREE.Mesh(new THREE.TorusGeometry(5.4, 0.022, 8, 160), ringMatB);
    ringB.position.set(0, 0.4, 0);
    scene.add(ringB);

    // floating crates orbiting the core
    const crateMats = [
      new THREE.MeshStandardMaterial({ color: 0x3c5d7c, metalness: 0.6, roughness: 0.35, emissive: 0x0a2a44, emissiveIntensity: 0.5 }),
      new THREE.MeshStandardMaterial({ color: 0x6a4a8f, metalness: 0.55, roughness: 0.4, emissive: 0x2a1350, emissiveIntensity: 0.6 }),
      new THREE.MeshStandardMaterial({ color: 0x7a5a3a, metalness: 0.6, roughness: 0.4, emissive: 0x3a2208, emissiveIntensity: 0.5 }),
    ];
    const crates: { mesh: THREE.Mesh; radius: number; y: number; speed: number; phase: number; spin: number }[] = [];
    for (let i = 0; i < 18; i++) {
      const s = 0.34 + ((i * 37) % 10) * 0.055;
      const geo = i % 5 === 0 ? new THREE.TorusKnotGeometry(0.32, 0.1, 48, 8) : new THREE.BoxGeometry(s, s, s);
      const mesh = new THREE.Mesh(geo, crateMats[i % crateMats.length]);
      const radius = 3.9 + ((i * 53) % 10) * 0.46;
      const y = -1.6 + ((i * 29) % 11) * 0.52;
      const speed = 0.1 + ((i * 13) % 7) * 0.022;
      const phase = (i / 18) * Math.PI * 2 + (i % 3) * 0.4;
      mesh.position.set(Math.cos(phase) * radius, y, Math.sin(phase) * radius);
      scene.add(mesh);
      crates.push({ mesh, radius, y, speed, phase, spin: 0.3 + (i % 5) * 0.14 });
    }

    // floating dust/energy points
    const pCount = 260;
    const positions = new Float32Array(pCount * 3);
    for (let i = 0; i < pCount; i++) {
      const r = 4 + Math.random() * 22;
      const a = Math.random() * Math.PI * 2;
      positions[i * 3] = Math.cos(a) * r;
      positions[i * 3 + 1] = -3 + Math.random() * 16;
      positions[i * 3 + 2] = Math.sin(a) * r;
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const points = new THREE.Points(
      pGeo,
      new THREE.PointsMaterial({ color: 0x9bf6ff, size: 0.09, transparent: true, opacity: 0.75, depthWrite: false, toneMapped: false }),
    );
    scene.add(points);

    return { scene, core, ringA, ringB, crates, skyMat: sky.material, skyMesh: sky.mesh };
  }

  private updateMenu(dt: number): void {
    this.menuTime += dt;
    const t = this.menuTime;
    this.menuCore.rotation.y += dt * 0.35;
    this.menuCore.rotation.x = Math.sin(t * 0.3) * 0.22;
    this.menuCore.position.y = 0.4 + Math.sin(t * 0.7) * 0.18;
    this.menuRingA.rotation.x = Math.PI / 2 + Math.sin(t * 0.35) * 0.5;
    this.menuRingA.rotation.y = t * 0.25;
    this.menuRingB.rotation.x = Math.PI / 2.4 + Math.cos(t * 0.28) * 0.45;
    this.menuRingB.rotation.z = t * 0.18;
    for (const c of this.menuCrates) {
      const a = c.phase + t * c.speed;
      c.mesh.position.set(Math.cos(a) * c.radius, c.y + Math.sin(t * 0.6 + c.phase) * 0.35, Math.sin(a) * c.radius);
      c.mesh.rotation.x += dt * c.spin;
      c.mesh.rotation.y += dt * c.spin * 0.8;
    }
    this.menuSkyMat.uniforms.uTime.value = t;
    const camAngle = t * 0.11 + 0.6;
    const rad = 11.2 + Math.sin(t * 0.17) * 1.2;
    this.camera.position.set(Math.cos(camAngle) * rad, 3.0 + Math.sin(t * 0.23) * 0.8, Math.sin(camAngle) * rad);
    // aim slightly to the camera's left so the core sits in the right half of the frame,
    // clear of the title text that lives on the left
    this.camera.lookAt(-Math.sin(camAngle) * 2.9, 0.6, Math.cos(camAngle) * 2.9);
    // keep the sky dome fitted inside the far plane (radius follows camera.far)
    const skyR = Math.max(50, this.camera.far * 0.88);
    this.menuSky.scale.setScalar(skyR / 520);
  }

  // =========================================================================
  // Boot / lifecycle
  // =========================================================================

  async init(bootFill: HTMLElement | null, bootStatus: HTMLElement | null, bootScreen: HTMLElement | null): Promise<void> {
    bootStatus && (bootStatus.textContent = 'BOOTING PHYSICS CORE (RAPIER)…');
    bootFill && (bootFill.style.width = '35%');
    await this.physics.init();
    bootStatus && (bootStatus.textContent = 'LINKING INPUT & AUDIO SYSTEMS…');
    bootFill && (bootFill.style.width = '70%');
    await new Promise<void>((r) => window.setTimeout(r, 80));
    this.settings.onChange = () => this.applySettings();
    bootFill && (bootFill.style.width = '100%');
    bootStatus && (bootStatus.textContent = 'SYSTEMS ONLINE');
    this.applySettings();
    window.setTimeout(() => {
      bootScreen?.classList.add('done');
      window.setTimeout(() => bootScreen?.remove(), 700);
    }, 260);
    this.mode = 'menu';
    this.lastTime = performance.now();
    this.raf = requestAnimationFrame(this.frame);
    // handle invite URL: ?room=XXXX
    try {
      const invite = new URLSearchParams(window.location.search).get('room');
      if (invite) {
        this.ui.setInviteCode(invite);
        this.ui.show('online');
        this.net.connect().catch(() => {
          this.ui.refreshOnline();
        });
      }
    } catch {
      /* ignore */
    }
  }

  /** Block browser pinch/double-tap zoom and overscroll so the mobile HUD never rescales. */
  private installZoomGuards(): void {
    const prevent = (e: Event): void => {
      e.preventDefault();
    };
    document.addEventListener('gesturestart', prevent, { passive: false });
    document.addEventListener('gesturechange', prevent, { passive: false });
    document.addEventListener('gestureend', prevent, { passive: false });
    document.addEventListener('dblclick', prevent, { passive: false });
    document.addEventListener(
      'touchmove',
      (e) => {
        if (e.touches.length > 1) e.preventDefault();
      },
      { passive: false },
    );
    window.addEventListener(
      'wheel',
      (e) => {
        if (e.ctrlKey) e.preventDefault();
      },
      { passive: false },
    );
  }

  private wireNetCallbacks(): void {
    this.net.setCallbacks({
      onState: () => {
        this.ui.refreshOnline();
      },
      onRoom: (room) => {
        // While a lobby practice range is running a room broadcast (someone joined/left)
        // must not tear down the local practice match.
        if (this.practiceActive && room.state === 'lobby') {
          this.syncPracticeHolograms();
          if (this.net.isHost) {
            this.net.sendPracticeState({ t: 'practice', on: true, map: this.practiceMap ?? 'skyline' });
          }
          return;
        }
        if (room.state === 'lobby' && (this.mode === 'results' || this.mode === 'match')) {
          this.destroyMatch();
          this.mode = 'menu';
          document.body.classList.remove('in-match');
          this.renderer.setScene(this.menuScene);
          this.camera.fov = MENU_FOV;
          this.camera.updateProjectionMatrix();
          this.ui.hide();
          this.ui.show('online');
          return;
        }
        this.ui.refreshOnline();
      },
      onRooms: () => {
        this.ui.refreshOnline();
      },
      onChat: (msg) => {
        if (this.mode === 'match') {
          this.hud.pushChat(msg);
          if (!msg.system) this.audio.uiHover();
        } else {
          this.ui.refreshOnline();
        }
      },
      onLeft: () => {
        if (this.practiceActive) this.leavePracticeLocal();
        this.ui.refreshOnline();
      },
      onClosed: (reason) => {
        const msg =
          reason === 'HOST_LEFT'
            ? 'ホストが退出したため試合が終了しました'
            : 'サーバーとの接続が切断されました';
        toast(this.uiRoot, msg, 'warn');
        if (this.mode === 'match' || this.mode === 'results') {
          this.onlineRole = null;
          this.toTitle();
        } else {
          this.ui.refreshOnline();
        }
      },
      onStart: (start) => {
        this.startOnlineMatch(start);
      },
      onSpectate: (start) => {
        this.startSpectateMatch(start);
      },
      onSnapshot: (snap) => {
        this.remoteMatch?.applySnapshot(snap);
      },
      onRemoteInput: (peerId, msg) => {
        this.match?.applyRemoteInput(peerId, msg);
      },
      onSeatJoin: (seat) => {
        // BATTLE ROYALE drop-in: host spawns the guest's avatar mid-match
        this.match?.addRemoteSeat(seat);
      },
      onPeerLeft: (peerId, name) => {
        this.removePracticeHologram(peerId);
        this.practicePendingPoses.delete(peerId);
        if (this.practiceActive) {
          toast(this.uiRoot, `${name} が退出しました`, 'warn');
          return;
        }
        this.match?.convertRemoteToBot(peerId);
        toast(this.uiRoot, `${name} が退出 — AI Bot が引き継ぎました`, 'warn');
      },
      onPractice: (msg, from) => {
        const room = this.net.room;
        if (!room || room.state !== 'lobby') return;
        // Only the host drives the shared practice session.
        if (from !== room.hostId) return;
        if (msg.on) {
          this.startPractice(msg.map as MapId, false);
        } else if (this.practiceActive) {
          this.leavePracticeLocal();
        }
      },
      onPracticePose: (peerId, pose) => {
        if (this.practiceActive) this.applyPracticePose(peerId, pose);
      },
      onRelay: (data, from) => {
        this.ui.handleOnlineRelay(data, from);
      },
      onFriendEvent: (kind, from) => {
        if (kind === 'request') {
          toast(this.uiRoot, `${from.name} からフレンド申請が届きました — メニューの FRIENDS で確認`, 'info');
        } else if (kind === 'accepted') {
          toast(this.uiRoot, `${from.name} とフレンドになりました`, 'good');
        }
        this.ui.refreshFriends();
      },
      onError: (msg) => {
        this.ui.onlineState.error = msg;
        toast(this.uiRoot, msg, 'warn');
        this.ui.refreshOnline();
      },
    });
  }

  // =========================================================================
  // Online lobby practice range (local sim + live peer holograms)
  // =========================================================================

  isPracticing(): boolean {
    return this.practiceActive;
  }

  /** Host toggles the shared lobby practice range. */
  onPracticeToggle(map: MapId): void {
    if (!this.net.room || this.net.room.state !== 'lobby' || !this.net.isHost) return;
    if (this.practiceActive) this.exitPractice(true);
    else this.startPractice(map, true);
  }

  private startPractice(map: MapId, broadcast: boolean): void {
    const room = this.net.room;
    if (!room || room.state !== 'lobby') return;
    if (!MAPS[map]) map = room.config.map as MapId;
    if (!MAPS[map]) map = 'skyline';
    if (broadcast) this.net.sendPracticeState({ t: 'practice', on: true, map });
    if (this.practiceActive && this.practiceMap === map && this.match) {
      // already practicing here (e.g. rebroadcast after a room update) — just refresh holograms
      this.syncPracticeHolograms();
      return;
    }
    const l = this.profile.loadout;
    const cfg: MatchConfig = {
      mode: 'sandbox',
      map,
      weapon: l.primary,
      secondary: l.secondary,
      ability: l.ability,
      difficulty: 'normal',
      name: this.onlineName(),
      aimAssist: this.settings.data.aimAssist,
      primaryColor: this.profile.data.primaryColor,
      secondaryColor: this.profile.data.secondaryColor,
      arsenal: this.arsenalLoadout(),
    };
    this.destroyPracticeHolograms();
    this.practicePendingPoses.clear();
    this.practiceActive = false;
    this.practiceMap = map;
    this.practiceSendAccum = 0;
    this.startMatch(cfg);
    this.practiceActive = true;
    this.practiceMap = map;
    if (this.match) this.match.spawnPracticeTargets();
    this.syncPracticeHolograms();
    this.showPracticeOverlay();
    this.fpsAccum = 0;
  }

  private exitPractice(broadcast: boolean): void {
    if (!this.practiceActive) return;
    if (broadcast && this.net.room && this.net.isHost) {
      this.net.sendPracticeState({ t: 'practice', on: false, map: this.practiceMap ?? 'skyline' });
    }
    this.leavePracticeLocal();
  }

  /** Tear down the local practice match and return to the online lobby (or title if the room is gone). */
  private leavePracticeLocal(): void {
    const hadRoom = !!this.net.room;
    this.destroyMatch();
    this.mode = 'menu';
    this.practiceActive = false;
    this.practiceMap = null;
    document.body.classList.remove('in-match');
    this.renderer.setScene(this.menuScene);
    this.renderer.applySettings(this.settings.data);
    this.camera.fov = MENU_FOV;
    this.camera.updateProjectionMatrix();
    this.hud.setVisible(false);
    this.lockHint.classList.remove('show');
    this.audio.stopMusic();
    if (this.audioStarted) {
      this.audio.resume();
      this.audio.startMusic(0);
    }
    if (!hadRoom) this.toTitle();
    else this.ui.show('online');
  }

  // =========================================================================
  // BUILD LAB (sandbox weapon test range)
  // =========================================================================

  private enterBuildLab(match: Match, lab: NonNullable<MatchConfig['lab']>): void {
    this.hideLabOverlay();
    this.labOverlay = new LabOverlay(this.uiRoot, match, lab, () => {
      this.audio.uiClick();
      this.exitBuildLab();
    });
    if (lab.test === 'damage' || lab.test === 'free' || lab.test === 'tuning' || lab.test === 'compare') {
      match.spawnLabTargets();
    } else if (lab.test === 'magnet') {
      match.spawnLabMagnetCourse();
    }
  }

  private hideLabOverlay(): void {
    this.labOverlay?.dispose();
    this.labOverlay = null;
  }

  /** Leave the test range and return to the ARMORY BUILD LAB panel. */
  private exitBuildLab(): void {
    this.hideLabOverlay();
    this.destroyMatch();
    this.mode = 'menu';
    document.body.classList.remove('in-match');
    this.renderer.setScene(this.menuScene);
    this.renderer.applySettings(this.settings.data);
    this.camera.fov = MENU_FOV;
    this.camera.updateProjectionMatrix();
    this.hud.setVisible(false);
    this.lockHint.classList.remove('show');
    this.audio.stopMusic();
    if (this.audioStarted) {
      this.audio.resume();
      this.audio.startMusic(0);
    }
    this.ui.hide();
    this.ui.show('title');
  }

  private showPracticeOverlay(): void {
    this.hidePracticeOverlay();
    const wrap = el('div', { class: 'practice-overlay' });
    const mapName = this.practiceMap ? MAPS[this.practiceMap]?.name ?? this.practiceMap.toUpperCase() : 'ARENA';
    wrap.append(
      el('div', { class: 'practice-badge' }, `PRACTICE RANGE · ${mapName} · 射撃 / 破壊ターゲット / メンバーHologram`),
      el(
        'button',
        {
          class: 'btn btn-ghost btn-sm ui-interactive',
          type: 'button',
          onclick: () => {
            this.audio.uiClick();
            this.exitPractice(this.net.isHost);
          },
        },
        'EXIT PRACTICE',
      ),
    );
    this.uiRoot.appendChild(wrap);
    this.practiceOverlayEl = wrap;
  }

  private hidePracticeOverlay(): void {
    this.practiceOverlayEl?.remove();
    this.practiceOverlayEl = null;
  }

  private makePracticeHologram(peerId: string, team: number | null, spawnPos: THREE.Vector3, phase: number): void {
    const m = this.match;
    if (!m) return;
    const col = team === 1 ? 0xffb45e : team === 0 ? 0x7fe9ff : 0xd3b3ff;
    const bodyMat = new THREE.MeshBasicMaterial({
      color: col,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const wireMat = new THREE.MeshBasicMaterial({
      color: col,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      wireframe: true,
      toneMapped: false,
    });
    const ringMat = new THREE.MeshBasicMaterial({
      color: col,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const group = new THREE.Group();
    const bodyGroup = new THREE.Group();
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.33, 0.86, 4, 12), bodyMat);
    torso.position.y = 1.08;
    const torsoWire = new THREE.Mesh(new THREE.CapsuleGeometry(0.345, 0.87, 4, 12), wireMat);
    torsoWire.position.y = 1.08;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.27, 14, 10), bodyMat);
    head.position.y = 1.83;
    const headWire = new THREE.Mesh(new THREE.SphereGeometry(0.29, 10, 7), wireMat);
    headWire.position.y = 1.83;
    bodyGroup.add(torso, torsoWire, head, headWire);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.64, 0.035, 8, 36), ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.06;
    group.add(bodyGroup, ring);
    group.position.copy(spawnPos);
    m.scene.add(group);
    const holo: PracticeHologram = {
      group,
      bodyGroup,
      ring,
      bodyMat,
      wireMat,
      ringMat,
      cur: spawnPos.clone(),
      target: spawnPos.clone(),
      yaw: 0,
      targetYaw: 0,
      firing: 0,
      targetFiring: 0,
      alive: true,
      active: false,
      phase,
      lastSeen: 0,
      team: team ?? 0,
    };
    // face the local player while idling
    const p = m.local;
    const dx = p.position.x - spawnPos.x;
    const dz = p.position.z - spawnPos.z;
    if (Math.hypot(dx, dz) > 0.1) {
      holo.yaw = Math.atan2(-dx, -dz);
      holo.targetYaw = holo.yaw;
      group.rotation.y = holo.yaw;
    }
    this.practiceHolograms.set(peerId, holo);
    const pending = this.practicePendingPoses.get(peerId);
    if (pending) this.applyPracticePose(peerId, pending);
  }

  private removePracticeHologram(peerId: string): void {
    const holo = this.practiceHolograms.get(peerId);
    if (!holo) return;
    holo.group.parent?.remove(holo.group);
    holo.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) mesh.geometry.dispose();
    });
    holo.bodyMat.dispose();
    holo.wireMat.dispose();
    holo.ringMat.dispose();
    this.practiceHolograms.delete(peerId);
  }

  private destroyPracticeHolograms(): void {
    for (const id of [...this.practiceHolograms.keys()]) this.removePracticeHologram(id);
    this.practiceHolograms.clear();
    this.practicePendingPoses.clear();
  }

  /** Keep the hologram set in sync with the current room membership. */
  private syncPracticeHolograms(): void {
    const m = this.match;
    const room = this.net.room;
    if (!this.practiceActive || !m || !room) return;
    const members = room.members.filter((mem) => mem.id !== this.net.peerId);
    const ids = new Set(members.map((mem) => mem.id));
    for (const id of [...this.practiceHolograms.keys()]) {
      if (!ids.has(id)) this.removePracticeHologram(id);
    }
    if (!members.length) return;
    const p = m.local;
    const fwd = new THREE.Vector3(-Math.sin(p.yaw), 0, -Math.cos(p.yaw));
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const b = m.built.result.bounds;
    members.forEach((mem, idx) => {
      if (this.practiceHolograms.has(mem.id)) return;
      const lateral = (idx - (members.length - 1) / 2) * 2.4;
      const pos = p.position.clone().addScaledVector(fwd, 4.4).addScaledVector(right, lateral);
      pos.x = THREE.MathUtils.clamp(pos.x, b.minX + 1.5, b.maxX - 1.5);
      pos.z = THREE.MathUtils.clamp(pos.z, b.minZ + 1.5, b.maxZ - 1.5);
      const hit = m.physics.raycast(
        new THREE.Vector3(pos.x, p.position.y + 3, pos.z),
        new THREE.Vector3(0, -1, 0),
        6,
        p.collider,
      );
      pos.y = hit ? hit.point.y + 0.04 : p.position.y + 0.04;
      this.makePracticeHologram(mem.id, mem.team, pos, idx * 1.7);
    });
  }

  private applyPracticePose(peerId: string, pose: NetPracticePose): void {
    if (!pose || pose.t !== 'pose') return;
    const room = this.net.room;
    if (!room || !room.members.some((mem) => mem.id === peerId)) return;
    const holo = this.practiceHolograms.get(peerId);
    if (!holo) {
      this.practicePendingPoses.set(peerId, pose);
      return;
    }
    const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
    const b = this.match?.built.result.bounds;
    let x = num(pose.x, holo.target.x);
    let y = num(pose.y, holo.target.y);
    let z = num(pose.z, holo.target.z);
    if (b) {
      x = THREE.MathUtils.clamp(x, b.minX - 4, b.maxX + 4);
      z = THREE.MathUtils.clamp(z, b.minZ - 4, b.maxZ + 4);
    }
    y = THREE.MathUtils.clamp(y, -8, 60);
    holo.target.set(x, y, z);
    holo.targetYaw = num(pose.yaw, holo.targetYaw);
    holo.targetFiring = THREE.MathUtils.clamp(num(pose.firing, 0), 0, 1);
    holo.alive = pose.alive !== false;
    holo.active = true;
    holo.lastSeen = performance.now();
    this.practicePendingPoses.delete(peerId);
  }

  /** Send our pose at ~12 Hz and animate the peer holograms. */
  private updatePractice(dt: number): void {
    const m = this.match;
    if (!m) return;
    const room = this.net.room;
    this.practiceSendAccum += dt;
    if (this.practiceSendAccum >= 1 / 12) {
      this.practiceSendAccum = 0;
      if (room && room.members.length > 1) {
        const p = m.local;
        const r3 = (v: number): number => Math.round(v * 1000) / 1000;
        const pose: NetPracticePose = {
          t: 'pose',
          x: r3(p.position.x),
          y: r3(p.position.y),
          z: r3(p.position.z),
          yaw: r3(p.yaw),
          pitch: r3(p.pitch),
          weapon: p.activeWeapon,
          slot: p.activeSlot,
          firing: Math.max(0, Math.min(1, r3(p.firingKick))),
          hp: Math.max(0, Math.round(p.health)),
          maxHp: p.maxHealth,
          alive: p.alive,
        };
        this.net.sendPracticePose(pose);
      }
    }
    const now = performance.now();
    const k = 1 - Math.exp(-dt * 14);
    for (const holo of this.practiceHolograms.values()) {
      const idle = !holo.active || now - holo.lastSeen > 2600;
      if (idle) holo.targetFiring = 0;
      holo.cur.lerp(holo.target, k);
      let dyaw = holo.targetYaw - holo.yaw;
      while (dyaw > Math.PI) dyaw -= Math.PI * 2;
      while (dyaw < -Math.PI) dyaw += Math.PI * 2;
      holo.yaw += dyaw * k;
      holo.firing += (holo.targetFiring - holo.firing) * k;
      holo.phase += dt;
      const bob = idle ? Math.sin(holo.phase * 2.2) * 0.06 : Math.sin(holo.phase * 3.4) * 0.025;
      holo.group.position.set(holo.cur.x, holo.cur.y + bob, holo.cur.z);
      holo.group.rotation.y = holo.yaw;
      holo.ring.rotation.z += dt * 0.8;
      holo.bodyGroup.visible = holo.alive;
      holo.bodyGroup.scale.setScalar(1 + holo.firing * 0.06);
      holo.bodyMat.opacity = (holo.alive ? 0.28 : 0.08) + holo.firing * 0.26 + (idle ? 0 : 0.04);
      holo.wireMat.opacity = (holo.alive ? 0.5 : 0.18) + holo.firing * 0.42 + Math.sin(holo.phase * 2.4) * 0.06;
      holo.ringMat.opacity = (idle ? 0.42 : 0.68) + Math.sin(holo.phase * 3) * 0.1 + holo.firing * 0.2;
    }
  }

  onlineName(): string {
    return (this.profile.data.name || 'OPERATOR').slice(0, 14).toUpperCase();
  }

  /** BATTLE EVOLUTION arsenal picks from the saved loadout (ownership-checked). */
  private arsenalLoadout(): MatchConfig['arsenal'] {
    const l = this.profile.loadout;
    const owned = this.profile.data.unlocked;
    // CITYCORE: never deploy an arsenal item the Operator does not own —
    // fall back to the chassis weapon for that slot.
    const main = l.mainItem && ownsArsenal(owned, l.mainItem) ? l.mainItem : undefined;
    const sub = l.subItem && ownsArsenal(owned, l.subItem) ? l.subItem : undefined;
    if (!main && !sub && !l.subGear) return undefined;
    return {
      main: main ?? l.primary,
      sub: sub ?? l.secondary,
      mainSkin: main ? l.mainSkin : undefined,
      subSkin: sub ? l.subSkin : undefined,
      subGear: l.subGear,
    };
  }

  onlineLoadout(): NetLoadout {
    const l = this.profile.loadout;
    return {
      weapon: l.primary,
      secondary: l.secondary,
      ability: l.ability,
      primaryColor: this.profile.data.primaryColor,
      secondaryColor: this.profile.data.secondaryColor,
      arsenal: this.arsenalLoadout(),
    };
  }

  private startOnlineMatch(start: OnlineStartMsg & { you: string }): void {
    const mySeat = start.seats.find((s) => s.peerId === start.you);
    const isHost = start.seats.length > 0 && start.seats[0].peerId === start.you;
    this.hud.clearChat();
    this.snapAccum = 0;
    this.snapInterval = 1 / 20;
    this.snapCostAvg = 0;
    if (start.config.mode === 'battleroyale') {
      playArrivalCard({
        kicker: 'ONLINE PROTOCOL // 29–99 COMBATANTS',
        title: 'BATTLE ROYALE',
        sub: 'LAST ONE STANDING — THE ZONE IS CLOSING',
      }, () => {}, this.audio, motionReduced(this.settings.data));
    }
    if (isHost) {
      this.onlineRole = 'host';
      const others = start.seats.filter((s) => s.peerId !== start.you);
      const l = this.profile.loadout;
      const cfg: MatchConfig = {
        mode: start.config.mode,
        map: start.config.map,
        weapon: l.primary,
        secondary: l.secondary,
        ability: l.ability,
        difficulty: start.config.difficulty,
        teamSize: start.config.teamSize,
        timeLimit: start.config.timeLimit,
        scoreLimit: start.config.scoreLimit,
        name: this.onlineName(),
        aimAssist: this.settings.data.aimAssist,
        primaryColor: this.profile.data.primaryColor,
        secondaryColor: this.profile.data.secondaryColor,
      arsenal: this.arsenalLoadout(),
        online: {
          hostKey: start.you,
          team: mySeat?.team ?? 0,
          seats: others,
          fillBots: start.config.fillBots !== false,
        },
        ...(start.config.mode === 'battleroyale'
          ? {
              battle: {
                maxPlayers: Math.min(99, Math.max(29, Math.round(start.config.maxPlayers ?? 29))),
                cpu: start.config.cpu,
                teams: start.config.brTeams === true,
              },
            }
          : {}),
      };
      this.startMatch(cfg);
      if (this.match) {
        this.match.getPing = () => this.net.pingMs;
        // send an immediate initial snapshot so guests see entities on frame 1
        this.net.sendSnapshot(this.match.buildNetSnapshot());
      }
      return;
    }

    // ---- guest viewer
    if (!this.audioStarted) this.unlockAudio();
    else this.audio.resume();
    this.destroyMatch();
    this.onlineRole = 'guest';
    this.ui.hide();
    const rm = new RemoteMatch({
      physics: this.physics,
      audio: this.audio,
      input: this.input,
      settings: this.settings.data,
      profile: this.profile,
      camera: this.camera,
      myKey: start.you,
      start,
      sendInput: (m) => this.net.sendInput(m),
      onFinished: (res) => this.onMatchFinished(res),
      requestPause: () => this.pause(),
      getPing: () => this.net.pingMs,
    });
    this.remoteMatch = rm;
    this.mode = 'match';
    this.renderer.setScene(rm.scene);
    this.renderer.applySettings(this.settings.data);
    rm.effects.setViewport(window.innerHeight, this.settings.data.fov);
    // No deployment cinematic — reveal as soon as the host's sim streams.
    this.hud.setVisible(false);
    this.input.setEnabled(false);
    this.input.settings = this.settings.data;
    if (this.touchActive) {
      if (!this.touch) this.touch = new TouchControls(this.uiRoot, this.input, this.settings.data);
      this.touch.applySettings(this.settings.data);
      this.touch.setVisible(false);
      if (this.settings.data.gyroEnabled) this.input.enableGyro();
    } else {
      this.touch?.setVisible(false);
    }
    const mapIdx = Math.max(0, MAP_ORDER.indexOf(start.config.map as MapId));
    this.audio.startMusic(mapIdx + 1);
    document.body.classList.add('in-match');
    this.fpsAccum = 0;
    rm.paused = true;
    // Start-sync: the host's sim is the authority — it stays frozen (and stops
    // sending snapshots) until ITS reveal. Hold until fresh snapshots flow so
    // every client deploys together.
    void this.awaitHostLive(rm).then(() => this.revealRemoteMatch(rm));
  }

  /** Wait until the host's simulation is actually streaming snapshots.
   *  Resolves on fresh snapshot traffic or after a safety timeout. */
  private awaitHostLive(rm: RemoteMatch, timeoutMs = 8000): Promise<void> {
    return new Promise((resolve) => {
      const t0 = performance.now();
      const iv = window.setInterval(() => {
        const live = rm.snapAt > 0 && performance.now() - rm.snapAt < 500;
        if (live || performance.now() - t0 > timeoutMs || this.remoteMatch !== rm) {
          window.clearInterval(iv);
          resolve();
        }
      }, 100);
    });
  }

  /** Post-cinematic reveal for the online guest (RemoteMatch) path. */
  private revealRemoteMatch(rm: RemoteMatch): void {
    if (this.remoteMatch !== rm) return;
    rm.paused = false;
    this.hud.setVisible(true);
    this.input.setEnabled(true);
    if (this.touchActive) {
      this.touch?.setVisible(true);
    } else {
      this.touch?.setVisible(false);
      this.input.requestLock();
    }
  }

  /** Mid-match room join: watch the live battle through a RemoteMatch in
   *  spectate mode (orbit camera, no inputs, no stat rewards). */
  private startSpectateMatch(start: OnlineStartMsg & { you: string }): void {
    if (this.mode === 'match' || this.mode === 'results') return; // already watching/playing
    if (!this.audioStarted) this.unlockAudio();
    else this.audio.resume();
    this.destroyMatch();
    this.onlineRole = 'guest';
    this.ui.hide();
    const rm = new RemoteMatch({
      physics: this.physics,
      audio: this.audio,
      input: this.input,
      settings: this.settings.data,
      profile: this.profile,
      camera: this.camera,
      myKey: '',
      start,
      sendInput: () => { /* spectators send nothing — the server drops it anyway */ },
      onFinished: () => this.leaveSpectate(),
      requestPause: () => this.pause(),
      getPing: () => this.net.pingMs,
      spectate: true,
    });
    this.remoteMatch = rm;
    this.mode = 'match';
    this.renderer.setScene(rm.scene);
    this.renderer.applySettings(this.settings.data);
    rm.effects.setViewport(window.innerHeight, this.settings.data.fov);
    this.hud.setVisible(true);
    this.input.setEnabled(true);
    this.input.settings = this.settings.data;
    if (this.touchActive) {
      if (!this.touch) this.touch = new TouchControls(this.uiRoot, this.input, this.settings.data);
      this.touch.applySettings(this.settings.data);
      this.touch.setVisible(true); // look-drag stays live; combat buttons are inert
      this.touch.setModeButtons([]);
      if (this.settings.data.gyroEnabled) this.input.enableGyro();
    } else {
      this.touch?.setVisible(false);
    }
    const mapIdx = Math.max(0, MAP_ORDER.indexOf(start.config.map as MapId));
    this.audio.startMusic(mapIdx + 1);
    document.body.classList.add('in-match');
    this.fpsAccum = 0;
    rm.paused = false;
  }

  /** Spectate ended (match finished or room returned to lobby): back to the
   *  online lobby — the room itself persists for the next match. */
  private leaveSpectate(): void {
    this.destroyMatch();
    this.onlineRole = null;
    this.mode = 'menu';
    document.body.classList.remove('in-match');
    this.renderer.setScene(this.menuScene);
    this.camera.fov = MENU_FOV;
    this.camera.updateProjectionMatrix();
    this.ui.hide();
    this.ui.show('online');
  }

  unlockAudio(): void {
    if (this.audioStarted) {
      this.audio.resume();
      return;
    }
    this.audio.init(this.settings.data);
    this.audioStarted = true;
    this.audio.startMusic(this.mode === 'match' ? 4 : 0);
  }

  private onResize(): void {
    this.renderer.resize();
    const h = window.innerHeight;
    if (this.match) {
      this.match.effects.setViewport(h, this.settings.data.fov);
    } else if (this.remoteMatch) {
      this.remoteMatch.effects.setViewport(h, this.settings.data.fov);
    }
  }

  private onGlobalKey(e: KeyboardEvent): void {
    if (e.code === 'KeyT' && this.mode === 'match' && this.isOnlineMatch && !this.ui.isOpen && !e.repeat) {
      const calls = ['PUSH!', 'DEFEND!', 'GET THE CORE!', 'GG!'];
      const msg = calls[this.quickCallIdx++ % calls.length];
      this.net.sendChat(msg);
      return;
    }
    if (e.code === 'Escape' && this.mode === 'match' && this.match?.config.lab) {
      e.preventDefault();
      this.audio.uiBack();
      this.exitBuildLab();
      return;
    }
    if (e.code !== 'Escape') return;
    if (this.mode === 'match' && this.practiceActive) {
      e.preventDefault();
      this.audio.uiBack();
      this.exitPractice(this.net.isHost);
      return;
    }
    if (this.mode === 'menu') {
      if (this.ui.screen === 'pause') return; // handled by resume hotkey below
      if (this.ui.isOpen && this.ui.screen !== 'title' && this.ui.screen !== 'results') {
        e.preventDefault();
        this.audio.uiBack();
        this.ui.back();
      }
    } else if (this.mode === 'match' && (this.match?.paused || this.match?.localMenuOpen || this.remoteMatch?.localMenuOpen)) {
      // the same Escape press that released pointer lock must not instantly resume
      if (Date.now() - this.pausedAt < 260) return;
      e.preventDefault();
      this.resume();
    } else if (this.mode === 'wildshift' && this.wildshift) {
      if (this.wsMapOpen) {
        e.preventDefault();
        this.toggleWsMap();
        return;
      }
      if (this.wsJournalOpen) {
        e.preventDefault();
        this.toggleWsJournal();
        return;
      }
      if (this.ui.screen === 'pause') {
        if (Date.now() - this.pausedAt < 260) return;
        e.preventDefault();
        this.resumeWildshift();
      } else {
        e.preventDefault();
        this.pauseWildshift();
      }
    }
  }

  /** True while the CURRENT session owns pointer lock. Cleared on match
   *  teardown so a stale unlock event can't pause the match that just
   *  deployed (exitPointerLock's change event is delivered asynchronously,
   *  after the new match is already live). */
  private lockOwned = false;

  private onPointerLock(locked: boolean): void {
    if (locked) {
      this.lockOwned = true;
      this.lockHint.classList.remove('show');
      return;
    }
    const wasOwned = this.lockOwned;
    this.lockOwned = false;
    // Only a lock WE held counts as a user "click-out" — stale unlocks from a
    // previous match's teardown arrive after lockOwned was reset.
    if (!wasOwned) return;
    if (this.mode === 'wildshift' && this.wildshift) {
      if (!this.ui.isOpen && !this.wsMapOpen && !this.wsJournalOpen && !this.touchActive) {
        this.pauseWildshift();
      }
    }
    if (this.mode === 'match' && !this.touchActive) {
      if (this.match && !this.match.paused && !this.match.finished && !this.match.isOnline) {
        this.pause();
      } else if (this.isOnlineMatch && !this.ui.isOpen) {
        this.pause();
      }
    }
  }

  applySettings(): void {
    const s = this.settings.data;
    const touch = this.touchActive;
    document.body.classList.toggle('colorblind', s.colorblind);
    document.body.classList.toggle('motion-blur', s.motionBlur);
    document.body.classList.toggle('reduce-motion', motionReduced(s));
    document.body.classList.toggle('is-mobile', touch);
    document.body.classList.toggle('touch-mode', touch);
    this.audio.updateSettings(s);
    this.input.settings = s;
    this.renderer.applySettings(s);
    this.touch?.applySettings(s);
    this.hud.setTouch(touch);
    // keep gyro in sync with the setting even mid-match (iOS permission is
    // granted from the settings toggle, which fires this via onChange)
    if (s.gyroEnabled !== this.input.gyroActive) {
      if (touch && s.gyroEnabled) this.input.enableGyro();
      else this.input.disableGyro();
    }
    if (this.mode === 'menu') {
      this.camera.fov = MENU_FOV;
      this.camera.updateProjectionMatrix();
    }
    if (this.match) {
      this.match.settings = s;
      this.match.cameraCtrl.applySettings(s);
      this.match.effects.setViewport(window.innerHeight, s.fov);
      if (touch) {
        // hot-switch to the touch HUD (e.g. MOBILE MODE forced on a desktop)
        if (!this.touch) this.touch = new TouchControls(this.uiRoot, this.input, s);
        this.touch.applySettings(s);
        if (this.mode === 'match' && this.match && !this.match.paused && !this.match.finished) this.touch.setVisible(true);
        if (s.gyroEnabled) this.input.enableGyro();
        else this.input.disableGyro();
        this.lockHint.classList.remove('show');
        if (document.pointerLockElement) {
          try {
            document.exitPointerLock();
          } catch {
            /* ignore */
          }
        }
      } else {
        this.touch?.setVisible(false);
        this.input.disableGyro();
      }
    } else if (this.remoteMatch) {
      this.remoteMatch.applySettings(s);
    } else {
      this.camera.fov = MENU_FOV;
      this.camera.updateProjectionMatrix();
    }
  }

  // ---- UIActions ----------------------------------------------------------

  onSettingsChanged(): void {
    const ok = this.settings.save();
    if (!ok) toast(this.uiRoot, '設定を保存できませんでした — ストレージの空き容量を確認してください', 'warn');
    this.applySettings();
  }

  onProfileChanged(): void {
    const ok = this.profile.save();
    if (!ok) toast(this.uiRoot, 'プロフィールを保存できませんでした — ストレージの空き容量を確認してください', 'warn');
  }

  onStartMatch(config: MatchConfig): void {
    this.startMatch(config);
  }

  // ---- STAGE CREATOR --------------------------------------------------------

  onStageCreator(): void {
    void this.openStageEditor(null);
  }

  async openStageEditor(stage?: CustomStageDefinition | null): Promise<void> {
    if (this.stageEditor || this.stageEditorLoading) return;
    this.stageEditorLoading = true;
    this.ui.show('none');
    this.mode = 'stage';
    this.audio?.startMusic?.(0);
    try {
      // code-split: the editor chunk (~7k lines) loads only when STAGE CREATOR opens
      const { StageEditor } = await import('./stage/StageEditor');
      if (this.mode !== 'stage') return; // user navigated away while the chunk loaded
      const ed = new StageEditor(this.renderer.renderer, this.renderer.renderer.domElement, this.uiRoot, {
        onTestPlay: (s) => this.testCustomStage(s, 'sandbox'),
        onAiTest: (s) => this.testCustomStage(s, 'taiman'),
        onExit: () => this.closeStageEditor(),
        onNetwork: () => { void this.openMapNetwork(); },
        toast: (m) => toast(this.uiRoot, m, 'info'),
      });
      this.stageEditor = ed;
      void ed.open(stage ?? null);
    } finally {
      this.stageEditorLoading = false;
    }
  }

  // ---- COMMUNITY MAP NETWORK -------------------------------------------------

  onMapNetwork(): void {
    void this.openMapNetwork();
  }

  /** Open the map-network overlay. Safe to call from menu or inside the editor —
   *  it floats above whatever is currently shown and returns to it on close. */
  async openMapNetwork(): Promise<void> {
    if (this.mapNetwork || this.mapNetworkLoading) return;
    this.mapNetworkLoading = true;
    try {
      const { MapNetwork } = await import('./ui/MapNetwork');
      const net = new MapNetwork(this.uiRoot, {
        onPlayStage: (s) => {
          this.mapNetwork = null;
          this.testCustomStage(s, 'sandbox');
        },
        onEditStage: (s) => {
          this.mapNetwork = null;
          this.closeStageEditor();
          void this.openStageEditor(s);
        },
        onExit: () => { this.mapNetwork = null; },
        toast: (m) => toast(this.uiRoot, m, 'info'),
      });
      this.mapNetwork = net;
    } finally {
      this.mapNetworkLoading = false;
    }
  }

  closeStageEditor(): void {
    this.stageEditor?.dispose();
    this.stageEditor = null;
    this.mode = 'menu';
    this.ui.show('play');
    this.updateMenu(0);
  }

  private testCustomStage(stage: CustomStageDefinition, mode: 'sandbox' | 'taiman' = 'sandbox'): void {
    this.closeStageEditor();
    const l = this.profile.loadout;
    const cfg: MatchConfig = {
      mode,
      map: 'custom',
      customStage: stage,
      weapon: l.primary,
      secondary: l.secondary,
      ability: l.ability,
      difficulty: 'normal',
      name: this.onlineName(),
      aimAssist: this.settings.data.aimAssist,
      primaryColor: this.profile.data.primaryColor,
      secondaryColor: this.profile.data.secondaryColor,
      arsenal: this.arsenalLoadout(),
    };
    this.startMatch(cfg);
    this.stageTestStage = stage;
    if (mode === 'sandbox' && this.match) this.match.spawnPracticeTargets();
  }

  /** True while inside a match launched from STAGE CREATOR test play. */
  get isStageEditorTest(): boolean {
    return !!this.stageTestStage && this.mode === 'match' && !this.remoteMatch;
  }

  /** Reopen the editor on the stage that was test-played. Prefers the
   *  persisted copy in StageStore so the editor always reflects the last
   *  SAVED state (autosave/test-save), never a stale in-memory object. */
  private reopenStageEditor(stage: CustomStageDefinition | null): void {
    if (!stage) { this.toTitle(); return; }
    const fallback = stage;
    void StageStore.get(stage.id).then((saved) => {
      void this.openStageEditor(saved ?? fallback);
    });
  }

  /** CITYCORE → STAGE CREATOR: leave the city match and open the arena editor. */
  private startCityStageCreator(): void {
    this.cityOverlay = null;
    const stage = this.stageTestStage;
    this.stageTestStage = null;
    this.ui.hide();
    this.destroyMatch();
    this.mode = 'menu';
    document.body.classList.remove('in-match');
    this.reopenStageEditor(stage);
  }

  /** Pause-menu action: abandon the test match and reopen the editor on the same stage. */
  onBackToStageEditor(): void {
    const stage = this.stageTestStage;
    this.stageTestStage = null;
    this.ui.hide();
    this.destroyMatch();
    this.mode = 'menu';
    document.body.classList.remove('in-match');
    this.reopenStageEditor(stage);
  }

  onResume(): void {
    this.resume();
  }

  onRestart(): void {
    this.restart();
  }

  onEndSession(): void {
    this.endSession();
  }

  onToTitle(): void {
    if (this.net.room) {
      this.net.leaveRoom();
    }
    this.onlineRole = null;
    this.toTitle();
  }

  onOnlineRematch(): void {
    if (this.net.room) {
      this.net.rematch();
    } else {
      this.onToTitle();
    }
  }

  /** ZERO CURRENT: deploy a campaign stage on the stage's fixed weapon preset. */
  onStoryLaunch(stageId: string): void {
    const stage = STORY_STAGE_MAP[stageId];
    if (!stage) return;
    const l = this.profile.loadout;
    // Linear stages ship a curated pair per sector so encounters are tuned.
    // The first three stages force the proven starter pair (COIL + PULSE) so
    // new players learn on forgiving weapons; afterwards rotate the roster,
    // skipping melee 'hammer' as a story primary.
    let w1: WeaponId;
    let w2: WeaponId;
    if (stage.index <= 3) {
      w1 = 'coil';
      w2 = 'pulse';
    } else {
      w1 = WEAPON_ORDER[stage.index % WEAPON_ORDER.length];
      if (w1 === 'hammer') w1 = 'coil';
      w2 = WEAPON_ORDER[(stage.index * 3 + 2) % WEAPON_ORDER.length];
      if (w2 === w1 || w2 === 'hammer') w2 = WEAPON_ORDER[(WEAPON_ORDER.indexOf(w1) + 1) % WEAPON_ORDER.length];
    }
    const cfg: MatchConfig = {
      mode: 'story',
      map: stage.map,
      weapon: w1,
      secondary: w2,
      ability: l.ability,
      difficulty: storyProgress.data.difficulty,
      timeLimit: stage.timeLimit,
      scoreLimit: 0,
      name: this.onlineName(),
      aimAssist: this.settings.data.aimAssist,
      primaryColor: this.profile.data.primaryColor,
      secondaryColor: this.profile.data.secondaryColor,
      arsenal: this.arsenalLoadout(),
      story: { stage: stage.id, ng: storyProgress.data.ng && storyProgress.data.ending !== 'none' },
      atmo: storyAtmo(stage),
    };
    this.ui.hide();
    this.startMatch(cfg);
  }

  /** ZERO CURRENT dialogue line -> on-screen subtitle bar. */
  onStorySay(who: string, text: string): void {
    this.ui.say(who, text);
  }

  /** True while the local match is the STORY BASE hub. */
  get isStoryBase(): boolean {
    return this.match?.config.mode === 'base';
  }

  /** Enter the STORY BASE hub (walkable campaign base with crew NPCs). */
  onEnterStoryBase(): void {
    const l = this.profile.loadout;
    const cfg: MatchConfig = {
      mode: 'base',
      map: 'plaza',
      weapon: l.primary,
      secondary: l.secondary,
      ability: l.ability,
      difficulty: 'normal',
      timeLimit: 0,
      scoreLimit: 0,
      name: this.onlineName(),
      aimAssist: this.settings.data.aimAssist,
      primaryColor: this.profile.data.primaryColor,
      secondaryColor: this.profile.data.secondaryColor,
      arsenal: this.arsenalLoadout(),
    };
    this.ui.hide();
    this.startMatch(cfg);
  }

  /** Leave STORY BASE and return to the campaign mission log. */
  onStoryHub(): void {
    this.ui.clearDialogue();
    this.destroyMatch();
    this.mode = 'menu';
    document.body.classList.remove('in-match');
    this.renderer.setScene(this.menuScene);
    this.renderer.applySettings(this.settings.data);
    this.camera.fov = MENU_FOV;
    this.camera.updateProjectionMatrix();
    this.hud.setVisible(false);
    this.lockHint.classList.remove('show');
    this.ui.hide();
    this.ui.show('story');
    this.audio.stopMusic();
    if (this.audioStarted) {
      this.audio.resume();
      this.audio.startMusic(0);
    }
  }

  // =========================================================================
  // CITYCORE — walkable home city
  // =========================================================================

  /** True while the local match is the CITYCORE hub. */
  get isCity(): boolean {
    return this.match?.config.mode === 'city';
  }

  /** UIActions: enter CITYCORE from the title screen. */
  onEnterCity(): void {
    const l = this.profile.loadout;
    const cfg: MatchConfig = {
      mode: 'city',
      map: 'citycore',
      weapon: l.primary,
      secondary: l.secondary,
      ability: l.ability,
      difficulty: 'normal',
      timeLimit: 0,
      scoreLimit: 0,
      name: this.onlineName(),
      aimAssist: this.settings.data.aimAssist,
      primaryColor: this.profile.data.primaryColor,
      secondaryColor: this.profile.data.secondaryColor,
      arsenal: this.arsenalLoadout(),
    };
    this.cityOverlay = null;
    this.ui.hide();
    this.startMatch(cfg);
  }

  /** District terminal activated inside the city — route to the right system. */
  onCityAction(id: string): void {
    // cityAction fires from inside the city match's fixed-step simulation
    // (E-key interact). Destroying/rebuilding the match synchronously would
    // leave the old stepSim running against a torn-down physics world — a
    // Rapier "recursive use" panic that poisons the shared world for good.
    // Defer the transition until the current frame has fully unwound.
    queueMicrotask(() => this.dispatchCityAction(id));
  }

  private dispatchCityAction(id: string): void {
    switch (id) {
      case 'shop':
        this.openCityOverlay('shop');
        break;
      case 'online':
        // CITYCORE uplink: pre-select the online-city room for the next CREATE ROOM.
        this.ui.onlineState.presetMode = 'city';
        this.ui.onlineState.presetMap = 'citycore';
        this.openCityOverlay('online');
        // CITYCORE: the uplink lounge connects on entry — no manual CONNECT.
        if (this.net.state !== 'connected' && this.net.state !== 'connecting') {
          void this.net.connect().catch(() => { /* offline — lobby surfaces the error */ });
        }
        break;
      case 'zero':
        this.openCityOverlay('story');
        break;
      case 'style':
        this.openCityOverlay('collection');
        break;
      case 'career':
        this.openCityOverlay('achievements');
        break;
      case 'train':
        this.startCityTraining();
        break;
      case 'wilds':
        this.cityOverlay = null;
        this.onWildshiftLaunch();
        break;
      case 'stage':
        this.startCityStageCreator();
        break;
      default:
        break;
    }
  }

  /** Pause the city match and open a menu screen on top of it. */
  private openCityOverlay(screen: MenuScreen): void {
    const m = this.match;
    if (!m || m.config.mode !== 'city' || m.finished) {
      this.ui.show(screen);
      return;
    }
    this.cityOverlay = screen;
    m.paused = true;
    m.localMenuOpen = false;
    this.input.setEnabled(false);
    this.input.disableGyro();
    this.touch?.setVisible(false);
    this.lockHint.classList.remove('show');
    this.audio.uiClick();
    this.ui.show(screen);
  }

  /** UIActions: live touch-controls instance for the layout editor (null off-touch). */
  touchControls(): TouchControls | null {
    return this.touch;
  }

  /** UIActions: re-zero the gyro baseline from the settings panel. */
  calibrateGyro(): void {
    this.input.recalibrateGyro();
  }

  /** UIActions: true while a menu overlay is parked on the paused city match. */
  inCityOverlay(): boolean {
    return this.cityOverlay !== null;
  }

  /** UIActions: shop "BACK TO CITY" — resume the paused city match (or title). */
  onCityReturn(): void {
    if (this.cityOverlay) {
      this.cityOverlay = null;
      this.resume();
      return;
    }
    this.toTitle();
  }

  /** UIManager veto hook: backs out of overlay screens land in the city. */
  onScreenChange(screen: MenuScreen): boolean | void {
    if (!this.cityOverlay) return;
    if (screen === 'title' || screen === 'none') {
      // Overlay screens navigate "back" to the title — for the city that
      // means "back to the street", not the main menu.
      this.cityOverlay = null;
      this.resume();
      return false;
    }
  }

  /** TRAINING FACILITY terminal — deploy a practice match on the plaza. */
  private startCityTraining(): void {
    const l = this.profile.loadout;
    const cfg: MatchConfig = {
      mode: 'training',
      map: 'plaza',
      weapon: l.primary,
      secondary: l.secondary,
      ability: l.ability,
      difficulty: 'normal',
      timeLimit: 0,
      scoreLimit: 0,
      name: this.onlineName(),
      aimAssist: this.settings.data.aimAssist,
      primaryColor: this.profile.data.primaryColor,
      secondaryColor: this.profile.data.secondaryColor,
      arsenal: this.arsenalLoadout(),
    };
    this.cityOverlay = null;
    this.startMatch(cfg);
  }

  // =========================================================================
  // WILDSHIFT — THE LIVING FIELD (VAELORA open world)
  // =========================================================================

  /** UIActions: launch / re-enter the VAELORA expedition. */
  onWildshiftLaunch(): void {
    const lp = wildshiftProgress.data.lastPos;
    const region = lp ? regionAt(lp[0], lp[2]) : null;
    const ja = this.settings.data.language === 'ja';
    playArrivalCard({
      kicker: lp ? 'RETURNING TO THE LIVING FIELD' : 'MAGNET BREAK: WILDSHIFT',
      title: 'VAELORA',
      sub: region ? `${region.name}${region.nameJp ? ` · ${region.nameJp}` : ''}` : (ja ? '世界 VAELORA' : 'THE CONTINENT OF VAELORA'),
    }, () => { void this.startWildshift(); }, this.audio, motionReduced(this.settings.data));
  }

  /** UIActions: wipe WILDSHIFT progress (fresh expedition). */
  onWildshiftReset(): void {
    wildshiftProgress.reset();
    toast(this.uiRoot, 'EXPEDITION RESET — VAELORA FORGETS YOUR TRACES', 'warn');
  }

  /** True while the local session is the WILDSHIFT open world. */
  get isWildshift(): boolean {
    return this.mode === 'wildshift' && !!this.wildshift;
  }

  /** Help screen: describe the mode the player is currently in. */
  currentModeInfo(): { name: string; jp: string; desc: string; tag?: string } | null {
    if (this.mode === 'wildshift' && this.wildshift) {
      return {
        name: 'WILDSHIFT',
        jp: 'ワイルドシフト — 世界 VAELORA',
        tag: 'OPEN WORLD',
        desc: '時間制限なしのオープンワールド。_waystone で記録した地点へファストトラベル、MAG-SKIFF で移動、魔物や環境に注意。スピア共鳴・リフト攻略で世界を解放する。',
      };
    }
    const modeId = this.match?.config.mode ?? this.remoteMatch?.modeId;
    if (this.mode === 'match' && modeId) {
      const m = MODES[modeId];
      const tag = modeId === 'story' ? 'ZERO CURRENT'
        : modeId === 'base' ? 'STORY BASE'
        : modeId === 'city' ? 'CITYCORE'
        : modeId === 'training' || modeId === 'sandbox' ? 'PRACTICE'
        : undefined;
      return { name: m.name, jp: m.jp, desc: m.desc, tag };
    }
    return null;
  }

  async startWildshift(): Promise<void> {
    if (this.wildshift || this.wildshiftBooting) return;
    this.wildshiftBooting = true;
    try {
    if (!this.audioStarted) this.unlockAudio();
    else this.audio.resume();
    this.destroyMatch();
    this.ui.hide();
    this.wsMapOpen = false;
    this.wsJournalOpen = false;
    this.wildshiftHud?.closeOverlays();

    // code-split: the VAELORA world chunk loads only when WILDSHIFT launches
    const modeBeforeBoot = this.mode;
    const [{ WildshiftSession }, { WildshiftHud }] = await Promise.all([
      import('./wildshift/WildshiftSession'),
      import('./wildshift/WildshiftHud'),
    ]);
    // bail if the user navigated elsewhere (match/title) while the chunk loaded
    if (this.mode !== modeBeforeBoot) return;

    const session = new WildshiftSession({
      physics: this.physics,
      camera: this.camera,
      input: this.input,
      settings: this.settings.data,
      audio: this.audio,
      onToast: (text, kind) => toast(this.uiRoot, text, kind ?? 'info'),
      onPrompt: () => { /* HUD reads the prompt each frame via getHud path */ },
      onEnterRift: (rift) => this.enterWildshiftRift(rift),
      onOpenMap: () => this.toggleWsMap(),
      onOpenJournal: () => this.toggleWsJournal(),
      onQuit: () => this.pauseWildshift(),
    });
    session.init();
    this.wildshift = session;

    if (!this.wildshiftHud) {
      this.wildshiftHud = new WildshiftHud(this.uiRoot);
      this.wildshiftHud.setMapProvider(() => this.wildshift?.getMapData() ?? null);
      this.wildshiftHud.setMinimapProvider(() => this.wildshift?.getMinimapData() ?? null);
    }
    this.wildshiftHud.setVisible(true);
    this.wildshiftHud.setActions({
      onMap: () => this.toggleWsMap(),
      onJournal: () => this.toggleWsJournal(),
    });

    this.mode = 'wildshift';
    this.renderer.setScene(session.scene);
    this.renderer.applySettings(this.settings.data);
    this.input.setEnabled(true);
    this.input.settings = this.settings.data;
    if (this.touchActive) {
      if (!this.touch) this.touch = new TouchControls(this.uiRoot, this.input, this.settings.data);
      this.touch.applySettings(this.settings.data);
      this.touch.setVisible(true);
      if (this.settings.data.gyroEnabled) this.input.enableGyro();
    } else {
      this.touch?.setVisible(false);
      this.input.requestLock();
    }
    document.body.classList.add('in-match');
    this.fpsAccum = 0;
    this.wildshiftHud.update(session.getHud(), null, wildshiftProgress.data.shards);
    if (wildshiftProgress.data.storyStep === 0) {
      toast(this.uiRoot, 'THE LIVING FIELD — RESONATE THE GREENHEART SPIRE TO MAP THE BASIN', 'info');
    }
    } finally {
      this.wildshiftBooting = false;
    }
  }

  private toggleWsMap(): void {
    this.wsMapOpen = !this.wsMapOpen;
    if (this.wsMapOpen) {
      this.wsJournalOpen = false;
      this.wildshiftHud?.hideJournal();
      this.wildshiftHud?.showMap();
      this.wildshift?.setMenuOpen(true);
      if (document.pointerLockElement) document.exitPointerLock();
    } else {
      this.wildshiftHud?.hideMap();
      this.wildshift?.setMenuOpen(this.wsJournalOpen);
      if (!this.touchActive && !this.ui.isOpen) this.input.requestLock();
    }
  }

  private toggleWsJournal(): void {
    this.wsJournalOpen = !this.wsJournalOpen;
    if (this.wsJournalOpen) {
      this.wsMapOpen = false;
      this.wildshiftHud?.hideMap();
      this.wildshiftHud?.showJournal();
      this.wildshift?.setMenuOpen(true);
      if (document.pointerLockElement) document.exitPointerLock();
    } else {
      this.wildshiftHud?.hideJournal();
      this.wildshift?.setMenuOpen(this.wsMapOpen);
      if (!this.touchActive && !this.ui.isOpen) this.input.requestLock();
    }
  }

  private pauseWildshift(): void {
    const ws = this.wildshift;
    if (!ws || this.ui.screen === 'pause') return;
    this.pausedAt = Date.now();
    ws.setPaused(true);
    this.wsMapOpen = false;
    this.wsJournalOpen = false;
    this.wildshiftHud?.closeOverlays();
    this.input.setEnabled(false);
    this.input.disableGyro();
    this.touch?.setVisible(false);
    this.lockHint.classList.remove('show');
    this.audio.uiBack();
    this.ui.show('pause');
  }

  private resumeWildshift(): void {
    const ws = this.wildshift;
    if (!ws) return;
    this.ui.hide();
    ws.setPaused(false);
    ws.setMenuOpen(false);
    this.input.setEnabled(true);
    if (this.touchActive) {
      if (!this.touch) this.touch = new TouchControls(this.uiRoot, this.input, this.settings.data);
      this.touch.applySettings(this.settings.data);
      this.touch.setVisible(true);
      if (this.settings.data.gyroEnabled) this.input.enableGyro();
    } else {
      this.input.requestLock();
    }
  }

  private restartWildshift(): void {
    // Reload the world from the save slice (position, discoveries persist).
    this.ui.hide();
    void this.startWildshift();
  }

  /** Leave WILDSHIFT back to its expedition hub screen. */
  private quitWildshiftToHub(): void {
    this.wildshiftHud?.setVisible(false);
    this.wildshiftHud?.closeOverlays();
    if (this.wildshift) {
      try {
        this.wildshift.dispose();
      } catch (err) {
        console.warn('[MagnetBreak] wildshift dispose error', err);
      }
      this.wildshift = null;
    }
    this.physics.clearLevel();
    this.mode = 'menu';
    document.body.classList.remove('in-match');
    this.renderer.setScene(this.menuScene);
    this.renderer.applySettings(this.settings.data);
    this.camera.fov = MENU_FOV;
    this.camera.updateProjectionMatrix();
    this.input.setEnabled(false);
    this.input.disableGyro();
    this.touch?.setVisible(false);
    this.lockHint.classList.remove('show');
    this.audio.stopMusic();
    if (this.audioStarted) {
      this.audio.resume();
      this.audio.startMusic(22); // WILDSHIFT hub theme (GREENHEART BASIN)
    }
    this.ui.hide();
    this.ui.show('wildshift');
  }

  /** Enter a VEIL RIFT: launch the pocket as a ZERO CURRENT stage match. */
  private enterWildshiftRift(rift: WildRift): void {
    // BOSS RIFT variants: guardian rifts (and tier-9+ tears) resolve to a stage
    // that actually fields a boss encounter.
    const main = mainStages();
    const bossStage = rift.type === 'guardian' || rift.tier >= 9
      ? main.filter((s) => s.boss && s.index >= rift.tier - 3).sort((a, b) => a.index - b.index)[0]
        ?? main.filter((s) => s.boss).sort((a, b) => b.index - a.index)[0]
      : undefined;
    const stage = bossStage ?? main[Math.max(0, Math.min(main.length - 1, rift.tier - 1))];
    if (!stage) return;
    this.wildshiftReturn = `${bossStage ? 'BOSS RIFT — ' : ''}${rift.name} — ${rift.type.toUpperCase()}`;
    this.wsMapOpen = false;
    this.wsJournalOpen = false;
    this.wildshiftHud?.setVisible(false);
    this.wildshiftHud?.closeOverlays();
    if (this.wildshift) {
      try {
        this.wildshift.dispose();
      } catch (err) {
        console.warn('[MagnetBreak] wildshift dispose error', err);
      }
      this.wildshift = null;
    }
    this.physics.clearLevel();
    const l = this.profile.loadout;
    const w1 = WEAPON_ORDER[stage.index % WEAPON_ORDER.length];
    let w2 = WEAPON_ORDER[(stage.index * 3 + 2) % WEAPON_ORDER.length];
    if (w2 === w1) w2 = WEAPON_ORDER[(WEAPON_ORDER.indexOf(w1) + 1) % WEAPON_ORDER.length];
    const cfg: MatchConfig = {
      mode: 'story',
      map: stage.map,
      weapon: w1,
      secondary: w2,
      ability: l.ability,
      difficulty: storyProgress.data.difficulty,
      timeLimit: stage.timeLimit,
      scoreLimit: 0,
      name: this.onlineName(),
      aimAssist: this.settings.data.aimAssist,
      primaryColor: this.profile.data.primaryColor,
      secondaryColor: this.profile.data.secondaryColor,
      arsenal: this.arsenalLoadout(),
      story: { stage: stage.id, ng: false },
      atmo: storyAtmo(stage),
    };
    toast(this.uiRoot, `ENTERING ${rift.name} — VEIL RIFT`, 'info');
    this.startMatch(cfg);
  }

  // =========================================================================
  // Match flow
  // =========================================================================

  startMatch(config: MatchConfig): void {
    if (!this.audioStarted) this.unlockAudio();
    else this.audio.resume();
    this.lastConfig = config;
    this.stageTestStage = null;
    this.destroyMatch();
    this.ui.hide();

    this.settings.data.aimAssist = config.aimAssist ?? this.settings.data.aimAssist;

    const match = new Match(config, {
      physics: this.physics,
      audio: this.audio,
      input: this.input,
      settings: this.settings.data,
      profile: this.profile,
      camera: this.camera,
      renderer: this.renderer.renderer,
      onFinished: (res) => this.onMatchFinished(res),
      requestPause: () => this.pause(),
      onStorySay: (who, text) => this.ui.say(who, text),
      onCityAction: (id) => this.onCityAction(id),
    });
    this.match = match;
    this.mode = 'match';
    this.renderer.setScene(match.scene);
    this.renderer.applySettings(this.settings.data);
    match.effects.setViewport(window.innerHeight, this.settings.data.fov);

    this.hud.setVisible(true);
    this.input.setEnabled(true);
    this.input.settings = this.settings.data;
    if (this.touchActive) {
      if (!this.touch) this.touch = new TouchControls(this.uiRoot, this.input, this.settings.data);
      this.touch.applySettings(this.settings.data);
      this.touch.setVisible(true);
      if (this.settings.data.gyroEnabled) this.input.enableGyro();
    } else {
      this.touch?.setVisible(false);
      this.input.requestLock();
    }
    const mapIdx = Math.max(0, MAP_ORDER.indexOf(config.map as MapId));
    // ZERO CURRENT: every campaign stage gets its own score (theme = stage index)
    const storyTheme =
      config.mode === 'story' && config.story
        ? STORY_STAGE_MAP[config.story.stage]?.index ?? mapIdx + 1
        : mapIdx + 1;
    this.audio.startMusic(storyTheme);
    document.body.classList.add('in-match');
    this.fpsAccum = 0;
    if (config.lab && this.match) this.enterBuildLab(this.match, config.lab);
    // prime HUD once so there is no flash of placeholder values
    const snap = match.getHudSnapshot();
    const extra = match.getHudExtra();
    this.hud.update(snap, extra, match, 0);
    this.touch?.setModeButtons([]);
    this.touch?.updateCombat(snap.ability, snap.abilityActive);
    this.touch?.setActionVisible('interact', !extra.br || !!extra.br.prompt);
    this.showStoryStageCard(config);
  }

  /** ZERO CURRENT — letterboxed stage intro card (click to skip). */
  private showStoryStageCard(config: MatchConfig): void {
    if (config.mode !== 'story' || !config.story?.stage) return;
    const st = STORY_STAGE_MAP[config.story.stage];
    if (!st) return;
    const lang = this.settings.data.language;
    const bb = st.boss ? STORY_BOSSES[st.boss] : null;
    this.ui.showStageCard({
      kicker: `STAGE ${String(st.index).padStart(2, '0')} — ${stageChapter(st, lang)} · ${stageRegion(st, lang)}`,
      title: stageName(st, lang),
      sub: MAPS[st.map].name,
      boss: bb ? bossName(bb, lang) : undefined,
      ng: !!config.story.ng,
    });
  }

  pause(): void {
    if (this.mode === 'wildshift') {
      this.pauseWildshift();
      return;
    }
    if (this.mode !== 'match') return;
    if (this.practiceActive) {
      // Leaving focus / pressing ESC during lobby practice simply returns to the lobby.
      this.exitPractice(this.net.isHost);
      return;
    }
    if (this.match?.config.lab) {
      // BUILD LAB has no pause menu — ESC / focus loss exits the range directly.
      this.exitBuildLab();
      return;
    }
    const m = this.match;
    const rm = this.remoteMatch;
    if (m) {
      if (m.finished) return;
      if (m.isOnline) {
        if (m.localMenuOpen) return;
        this.pausedAt = Date.now();
        m.localMenuOpen = true;
      } else {
        if (m.paused) return;
        this.pausedAt = Date.now();
        m.paused = true;
      }
    } else if (rm) {
      if (rm.finished || rm.localMenuOpen) return;
      this.pausedAt = Date.now();
      rm.localMenuOpen = true;
    } else {
      return;
    }
    this.input.setEnabled(false);
    this.input.disableGyro();
    this.touch?.setVisible(false);
    this.lockHint.classList.remove('show');
    this.audio.uiBack();
    this.ui.show('pause');
  }

  resume(): void {
    if (this.mode === 'wildshift') {
      this.resumeWildshift();
      return;
    }
    if (this.mode !== 'match') return;
    const m = this.match;
    const rm = this.remoteMatch;
    if (m && m.finished) return;
    if (rm && rm.finished) return;
    this.ui.hide();
    if (m) {
      m.paused = false;
      m.localMenuOpen = false;
    }
    if (rm) {
      rm.paused = false;
      rm.localMenuOpen = false;
    }
    this.input.setEnabled(true);
    if (this.touchActive) {
      if (!this.touch) this.touch = new TouchControls(this.uiRoot, this.input, this.settings.data);
      this.touch.applySettings(this.settings.data);
      this.touch.setVisible(true);
      if (this.settings.data.gyroEnabled) this.input.enableGyro();
    } else {
      this.input.requestLock();
    }
  }

  restart(): void {
    if (this.mode === 'wildshift') {
      this.restartWildshift();
      return;
    }
    if (!this.lastConfig) return;
    this.startMatch(this.lastConfig);
  }

  endSession(): void {
    if (this.mode === 'wildshift') {
      this.quitWildshiftToHub();
      return;
    }
    const m = this.match;
    if (!m) return;
    m.paused = false;
    m.forceEnd();
  }

  private onMatchFinished(result: MatchResult): void {
    if (this.practiceActive) {
      this.exitPractice(this.net.isHost);
      return;
    }
    if (this.match?.config.lab) {
      this.exitBuildLab();
      return;
    }
    this.recordProgression(result);
    if (result.mode === 'story' && result.story) {
      storyProgress.record({
        stage: result.story.stage,
        clear: result.story.clear,
        time: result.story.time,
        rank: result.story.rank,
        collectibles: result.story.collectibles,
        pickups: result.story.pickups,
      });
      // NEW GAME+ clears pay a hazard bonus
      if (result.story.clear && this.lastConfig?.story?.ng) {
        storyProgress.recordNgClear();
        this.profile.data.credits += 750;
        this.profile.save();
        result.creditsGained += 750;
      }
    }
    if ((result.mode === 'survival' || result.mode === 'rush' || result.mode === 'trial') && typeof result.challenge === 'number') {
      storyProgress.recordChallenge(result.mode, result.challenge);
    }
    try {
      achievementStore.recordMatch(!!result.win && !result.draw, result.mode, !!(this.match?.isOnline || this.remoteMatch));
      for (const a of achievementStore.sync(this.progression)) {
        const ja = this.settings.data.language === 'ja';
        toast(this.uiRoot, ja ? `トロフィー獲得——${achievementName(a, 'ja')}` : `TROPHY UNLOCKED — ${a.name}`, 'good');
      }
    } catch {
      /* trophies must never break the results flow */
    }
    // WILDSHIFT rift runs return to the living field, not the results card.
    if (this.wildshiftReturn) {
      const label = this.wildshiftReturn;
      this.wildshiftReturn = null;
      // rift pockets pay out resonance shards even on a collapsed run
      wildshiftProgress.data.shards += result.win ? 20 : 6;
      wildshiftProgress.save();
      this.audio.stopMusic();
      toast(this.uiRoot, result.win ? `RIFT SEALED — ${label} (+20 ⬡)` : `RIFT COLLAPSED — ${label} (+6 ⬡)`, result.win ? 'good' : 'warn');
      void this.startWildshift();
      return;
    }
    this.ui.clearDialogue();
    if (this.match && this.match.isOnline) {
      // ensure guests receive the final snapshot with result info
      this.net.sendSnapshot(this.match.buildNetSnapshot());
    }
    this.mode = 'results';
    this.input.setEnabled(false);
    this.input.disableGyro();
    this.touch?.setVisible(false);
    this.lockHint.classList.remove('show');
    this.hud.setVisible(false);
    this.audio.stopMusic();
    this.audio.score();
    document.body.classList.remove('in-match');
    this.ui.showResults(result);
  }

  /** Feed contracts / weapon mastery / codex after every finished match. */
  private recordProgression(result: MatchResult): void {
    try {
      const m = this.match;
      const rm = this.remoteMatch;
      // Sandbox / BUILD LAB / campaign stages don't feed arena contracts.
      if (result.mode === 'sandbox' || result.mode === 'story' || m?.config.lab) return;
      const weapons: WeaponId[] = m
        ? [m.config.weapon, m.config.secondary]
        : rm
          ? rm.ownWeapons()
          : [];
      this.progression.recordMatch(
        {
          mode: result.mode,
          win: result.win,
          kills: result.kills,
          assists: result.assists,
          objective: result.objective,
          magnetOps: result.magnetOps,
          weapons,
          weaponStats: m?.weaponStats,
        },
      );
    } catch {
      /* progression must never break the results flow */
    }
  }

  toTitle(): void {
    this.ui.clearDialogue();
    this.destroyMatch();
    this.mode = 'menu';
    document.body.classList.remove('in-match');
    this.renderer.setScene(this.menuScene);
    this.renderer.applySettings(this.settings.data);
    this.camera.fov = MENU_FOV;
    this.camera.updateProjectionMatrix();
    this.hud.setVisible(false);
    this.lockHint.classList.remove('show');
    this.ui.hide();
    this.ui.show('title');
    this.audio.stopMusic();
    if (this.audioStarted) {
      this.audio.resume();
      this.audio.startMusic(0);
    }
    this.menuTime = 0;
  }

  private destroyMatch(): void {
    this.lockOwned = false;
    this.cityOverlay = null;
    this.destroyPracticeHolograms();
    this.hidePracticeOverlay();
    this.hideLabOverlay();
    this.practiceActive = false;
    this.practiceMap = null;
    this.practicePendingPoses.clear();
    this.touch?.setVisible(false);
    this.hud.setVisible(false);
    this.wildshiftHud?.setVisible(false);
    this.wildshiftHud?.closeOverlays();
    this.wsMapOpen = false;
    this.wsJournalOpen = false;
    if (this.wildshift) {
      try {
        this.wildshift.dispose();
      } catch (err) {
        console.warn('[MagnetBreak] wildshift dispose error', err);
      }
      this.wildshift = null;
    }
    this.input.setEnabled(false);
    this.input.disableGyro();
    if (this.match) {
      try {
        this.match.dispose();
      } catch (err) {
        console.warn('[MagnetBreak] match dispose error', err);
      }
      this.match = null;
    }
    if (this.remoteMatch) {
      try {
        this.remoteMatch.dispose();
      } catch (err) {
        console.warn('[MagnetBreak] remoteMatch dispose error', err);
      }
      this.remoteMatch = null;
    }
    this.physics.clearLevel();
  }

  // =========================================================================
  // Frame loop
  // =========================================================================

  private frame = (now: number): void => {
    this.raf = requestAnimationFrame(this.frame);
    let dtRaw = (now - this.lastTime) / 1000;
    this.lastTime = now;
    if (!(dtRaw > 0)) return;
    if (dtRaw > 0.25) dtRaw = 0.25;

    const limit = this.settings.data.fpsLimit;
    let dt = dtRaw;
    if (limit > 0) {
      this.fpsAccum += dtRaw;
      const step = 1 / limit;
      if (this.fpsAccum < step * 0.92) return;
      dt = Math.min(0.1, this.fpsAccum);
      this.fpsAccum = 0;
    }
    dt = Math.min(0.1, dt);
    this.audio.update(dt);
    // The animated menu backdrop renders at ~30 fps and a reduced pixel ratio; arenas get full quality.
    const inArena = this.mode === 'match' || this.mode === 'results' || this.mode === 'wildshift';
    this.renderer.setMenuMode(!inArena);

    try {
      if (this.mode === 'match' && this.match) {
        const m = this.match;
        const frozen = m.paused;
        m.update(dt);
        if (this.practiceActive) this.updatePractice(dt);
        if (frozen) {
          // Paused: keep the last arena frame on screen and only redraw when the viewport/settings changed.
          if (this.renderer.consumeRedraw()) this.renderer.render();
        } else {
          if (limit === 0) this.renderer.noteFrameTime(dtRaw * 1000);
          if (m.isOnline && !m.finished) {
            this.snapAccum += dt;
            if (this.snapAccum >= this.snapInterval) {
              this.snapAccum = 0;
              const t0 = performance.now();
              this.net.sendSnapshot(m.buildNetSnapshot());
              const cost = performance.now() - t0;
              this.snapCostAvg = this.snapCostAvg === 0 ? cost : this.snapCostAvg * 0.9 + cost * 0.1;
              // >6 ms of main-thread work per snapshot → ease off to ~14 Hz;
              // <2.5 ms → back to full 20 Hz.
              if (this.snapCostAvg > 6 && this.snapInterval < 1 / 13) this.snapInterval = 1 / 13;
              else if (this.snapCostAvg < 2.5 && this.snapInterval > 1 / 20) this.snapInterval = 1 / 20;
            }
          }
          if (this.mode === 'match' && !m.finished) {
            const snap = m.getHudSnapshot();
            const extra = m.getHudExtra();
            this.hud.update(snap, extra, m, dt);
            this.touch?.setModeButtons([]);
            this.touch?.updateCombat(snap.ability, snap.abilityActive);
            this.touch?.setActionVisible('interact', !extra.br || !!extra.br.prompt);
            this.labOverlay?.update(dt);
          }
          this.renderer.render();
          const needLock = !this.touchActive && !this.input.pointerLocked && !m.localMenuOpen && !m.finished && this.mode === 'match';
          this.lockHint.classList.toggle('show', needLock);
        }
      } else if (this.mode === 'match' && this.remoteMatch) {
        const rm = this.remoteMatch;
        const frozen = rm.paused || rm.localMenuOpen;
        rm.update(dt);
        if (frozen) {
          if (this.renderer.consumeRedraw()) this.renderer.render();
        } else {
          if (limit === 0) this.renderer.noteFrameTime(dtRaw * 1000);
          if (this.mode === 'match' && !rm.finished) {
            const snap = rm.getHudSnapshot();
            const extra = rm.getHudExtra();
            this.hud.update(snap, extra, rm, dt);
            this.touch?.setModeButtons([]);
            this.touch?.updateCombat(snap.ability, snap.abilityActive);
            this.touch?.setActionVisible('interact', !extra.br || !!extra.br.prompt);
          }
          this.renderer.render();
          const needLock = !this.touchActive && !this.input.pointerLocked && !rm.finished && this.mode === 'match';
          this.lockHint.classList.toggle('show', needLock);
        }
      } else if (this.mode === 'wildshift' && this.wildshift) {
        const ws = this.wildshift;
        try {
          ws.update(dt);
        } catch (err) {
          // a bad frame must not freeze the whole session — skip the sim step
          // but keep rendering; log once per burst so console stays readable
          const now = performance.now();
          if (now - (this.wsErrAt ?? 0) > 2000) {
            this.wsErrAt = now;
            console.error('[MagnetBreak] wildshift update error', err);
          }
        }
        this.renderer.render();
        this.wildshiftHud?.update(ws.getHud(), ws.promptText, wildshiftProgress.data.shards);
        // WILDSHIFT has no ability gauge / weapon switching / magnet-mode cycle —
        // hide those buttons; USE appears only while an interact prompt is up.
        this.touch?.setModeButtons(['ability', 'reload', 'weapon1', 'weapon2', 'magnetMode']);
        this.touch?.setActionVisible('interact', !!ws.promptText);
        const needLock =
          !this.touchActive && !this.input.pointerLocked && !this.ui.isOpen && !this.wsMapOpen && !this.wsJournalOpen;
        this.lockHint.classList.toggle('show', needLock);
      } else if (this.mode === 'results' && (this.match || this.remoteMatch)) {
        // frozen arena behind the results card; subtle camera drift keeps it alive
        const active = this.match ?? this.remoteMatch!;
        active.effects.update(dt);
        active.lighting.update(dt, active.time);
        active.built.result.update?.(dt, active.time);
        if (active.scene.fog && active.lighting.accentLights[0]) {
          active.lighting.accentLights[0].intensity = 26 + Math.sin(now * 0.002) * 8;
        }
        this.renderer.render();
      } else if (this.mode === 'stage' && this.stageEditor) {
        this.stageEditor.update(dt);
        this.stageEditor.render();
      } else {
        // Menu screens: 30 fps backdrop is plenty for the slow camera drift.
        this.menuDtAccum += dt;
        const force = this.renderer.consumeRedraw();
        if (force || now - this.menuLastRender >= 30) {
          const mdt = Math.min(0.1, this.menuDtAccum);
          this.menuDtAccum = 0;
          this.menuLastRender = now;
          this.updateMenu(mdt);
          this.ui.updateAmbient(mdt);
          this.renderer.render();
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // A Rapier WASM panic poisons the shared physics world permanently —
      // every later call throws "recursive use of an object". The only real
      // recovery is a reload (profile/save data is already persisted).
      if (/recursive use|unreachable|null pointer passed to rust/i.test(msg)) {
        console.error('[MagnetBreak] FATAL physics panic — reloading', err);
        try {
          if (!sessionStorage.getItem('mb_physics_reload')) {
            sessionStorage.setItem('mb_physics_reload', '1');
            location.reload();
            return;
          }
          // already reloaded once this session — don't loop; just log
        } catch { /* storage unavailable — fall through to plain log */ }
      }
      console.error('[MagnetBreak] frame error', err);
    }
    this.input.endFrame();
  };

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.net.disconnect(false);
    this.destroyMatch();
    this.touch?.destroy();
    this.input.dispose();
    this.audio.dispose();
    this.renderer.dispose();
    this.physics.dispose();
  }
}

export type { Settings };

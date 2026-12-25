// ---------------------------------------------------------------------------
// MAGNET BREAK — MatchIntro (deployment loading cinematic)
//
// Fullscreen "deployment" sequence played once per match start. The video
// itself is supplied by the developer via public/assets/cinematics/loading/
// (registered in manifest.json as `match-loading-intro`); this module only
// loads and presents it — it never synthesises footage.
//
// Guarantees:
//  - Missing/broken video never blocks the match: the overlay resolves as
//    soon as both the clip and the caller's readiness signal are settled.
//  - The loading indicator is honestly indeterminate — no fake percentages.
//  - Skippable via button or keyboard after a short grace period, with a
//    fade-out transition instead of a hard cut.
//  - Single instance: a second play() call joins the active one.
// ---------------------------------------------------------------------------

import { MAPS, MODES } from '../../shared/gameData';
import { STORY_STAGE_MAP, stageName, stageRegion } from '../../shared/story';
import type { Language, MapId, ModeId } from '../../shared/types';
import { cinematics, type CinematicClip } from './CinematicManager';

export interface IntroInfo {
  mode: ModeId;
  map: MapId;
  online?: boolean;
  story?: { stage: string };
  battle?: { maxPlayers?: number } | null;
}

const CLIP_ID = 'match-loading-intro';
const BASE = '/assets/cinematics/';

const STR = {
  en: {
    deployment: 'COMBAT DEPLOYMENT SYSTEM',
    skip: 'SKIP ▸▸',
    sound: 'SOUND',
    mode: 'GAME MODE',
    map: 'MAP',
    netSync: 'NETWORK SYNC',
    linked: 'LINKED',
    storyMode: 'STORY MODE',
    stage: 'STAGE',
    region: 'REGION',
    br: 'BATTLE ROYALE',
    ops: 'OPERATORS DEPLOYING',
    deploy: 'COMBAT DEPLOYMENT',
    init: 'INITIALIZING ARENA',
    calib: 'CALIBRATING MAGNETIC FIELD',
    sync: 'SYNCHRONIZING OPERATORS',
    equip: 'DEPLOYING COMBAT SYSTEMS',
    ready: 'ARENA READY',
  },
  ja: {
    deployment: '戦闘展開システム',
    skip: 'スキップ ▸▸',
    sound: 'サウンド',
    mode: 'ゲームモード',
    map: 'マップ',
    netSync: 'ネットワーク同期',
    linked: '接続済み',
    storyMode: 'ストーリーモード',
    stage: 'ステージ',
    region: 'リージョン',
    br: 'バトルロイヤル',
    ops: 'オペレーター展開中',
    deploy: '戦闘システム展開',
    init: 'アリーナ初期化中',
    calib: '磁場キャリブレーション中',
    sync: 'オペレーター同期中',
    equip: '戦闘システム展開中',
    ready: 'アリーナ準備完了',
  },
} as const;

type Str = Record<keyof (typeof STR)['en'], string>;

class MatchIntro {
  private root: HTMLElement | null = null;
  private video: HTMLVideoElement | null = null;
  private posterEl: HTMLElement | null = null;
  private statusEl: HTMLElement | null = null;
  private skipBtn: HTMLButtonElement | null = null;
  private muteBtn: HTMLButtonElement | null = null;
  private activePromise: Promise<void> | null = null;
  private resolveActive: (() => void) | null = null;
  private seq = 0;
  private reachableCache = new Map<string, boolean>();
  private videoDone = false;
  private readyDone = false;
  private videoDoneAt = 0;
  private startedAt = 0;
  private skipAt = 0;
  private minDisplay = 0;
  private holdMs = 0;
  private outroMs = 0;
  private ended = false;
  private timers: number[] = [];
  private statusTimer: number | null = null;
  private statusIdx = 0;
  private lang: Language = 'ja';

  get active(): boolean {
    return this.root !== null;
  }

  /** Play the deployment cinematic. Resolves when the overlay is gone.
   *  `ready` should resolve when the match has finished initialising;
   *  the intro never finishes before both the clip and readiness settle. */
  play(info: IntroInfo, lang: Language, ready?: Promise<void>, reduceMotion = false): Promise<void> {
    if (this.activePromise) return this.activePromise;
    const seq = ++this.seq;
    const runP = this.run(seq, info, lang, ready, reduceMotion);
    const p = runP.finally(() => {
      if (this.activePromise === p) this.activePromise = null;
    });
    this.activePromise = p;
    return p;
  }

  /** Skip the cinematic (honoured only after the short grace period). */
  skip(): void {
    if (!this.root || performance.now() < this.skipAt) return;
    this.finish();
  }

  /** Tear down immediately without the outro animation (match destroyed). */
  cancel(): void {
    this.seq++; // invalidate any in-flight run() before it builds the overlay
    this.activePromise = null;
    if (!this.root) return;
    this.teardown();
  }

  // ---- internals ---------------------------------------------------------------

  private async run(seq: number, info: IntroInfo, lang: Language, ready: Promise<void> | undefined, reduceMotion: boolean): Promise<void> {
    await cinematics.load();
    if (seq !== this.seq) return;
    const clip = cinematics.clip(CLIP_ID);
    if (!clip) return;
    const url = BASE + clip.file;
    if (!(await this.reachable(url))) return;
    if (seq !== this.seq) return;
    this.lang = lang;
    this.build(clip, url, info, ready, reduceMotion);
    return new Promise<void>((resolve) => {
      this.resolveActive = resolve;
    });
  }

  /** Cheap existence probe so a missing file never flashes the overlay.
   *  Successful probes are cached — the file won't appear mid-session. */
  private async reachable(url: string): Promise<boolean> {
    const cached = this.reachableCache.get(url);
    if (cached !== undefined) return cached;
    try {
      const ctrl = new AbortController();
      const t = window.setTimeout(() => ctrl.abort(), 2500);
      const res = await fetch(url, { method: 'HEAD', cache: 'no-cache', signal: ctrl.signal });
      window.clearTimeout(t);
      if (!res.ok) return false;
      // SPA dev/preview servers answer missing assets with index.html —
      // only trust responses that actually look like a video payload.
      const ct = (res.headers.get('content-type') ?? '').toLowerCase();
      if (ct.includes('text/html')) return false;
      this.reachableCache.set(url, true);
      return true;
    } catch {
      // HEAD unsupported or network hiccup — let the <video> element decide.
      return true;
    }
  }

  private build(clip: CinematicClip, url: string, info: IntroInfo, ready: Promise<void> | undefined, reduceMotion: boolean): void {
    const reduced = reduceMotion;
    this.startedAt = performance.now();
    this.skipAt = this.startedAt + (reduced ? 350 : 900);
    this.minDisplay = reduced ? 350 : 900;
    this.holdMs = reduced ? 250 : 1500;
    this.outroMs = reduced ? 260 : 620;
    this.videoDone = false;
    this.readyDone = false;
    this.ended = false;
    this.statusIdx = 0;

    const root = document.createElement('div');
    root.className = 'mb-intro';
    root.innerHTML = `
      <div class="mb-intro-shade top"></div>
      <div class="mb-intro-shade bottom"></div>
      <div class="mb-intro-scan"></div>
      <div class="mb-intro-poster" data-role="poster"></div>
      <video class="mb-intro-video" playsinline webkit-playsinline preload="auto" muted></video>
      <div class="mb-intro-ui">
        <header class="mb-intro-head">
          <div class="mb-intro-logo">MAGNET BREAK</div>
          <div class="mb-intro-sub">${STR[this.lang].deployment}</div>
        </header>
        <div class="mb-intro-info" data-role="info"></div>
        <div class="mb-intro-bottom">
          <div class="mb-intro-status">
            <div class="mb-intro-status-text" data-role="status"></div>
            <div class="mb-intro-bar"><i></i></div>
          </div>
          <div class="mb-intro-controls">
            <button type="button" class="mb-intro-btn" data-role="mute" title="${STR[this.lang].sound}">🔊</button>
            <button type="button" class="mb-intro-btn mb-intro-skip" data-role="skip" disabled>${STR[this.lang].skip}</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(root);
    this.root = root;

    const video = root.querySelector('video') as HTMLVideoElement;
    this.video = video;
    this.statusEl = root.querySelector('[data-role="status"]') as HTMLElement;
    this.skipBtn = root.querySelector('[data-role="skip"]') as HTMLButtonElement;
    this.muteBtn = root.querySelector('[data-role="mute"]') as HTMLButtonElement;
    this.posterEl = root.querySelector('[data-role="poster"]') as HTMLElement;
    const infoEl = root.querySelector('[data-role="info"]') as HTMLElement;

    // ---- info card (bottom-left) ----
    const L = STR[this.lang];
    const rows = this.infoRows(info, L);
    infoEl.innerHTML = rows
      .map((r) => `<div class="mb-intro-row"><span class="k">${r.k}</span><span class="v">${r.v}</span></div>`)
      .join('');

    // ---- poster fallback ----
    const posterUrl = clip.poster ? BASE + clip.poster : '';
    if (posterUrl) {
      this.posterEl.style.backgroundImage = `url("${posterUrl}")`;
      video.poster = posterUrl;
    } else {
      this.posterEl.style.display = 'none';
    }

    // ---- status line cycling (indeterminate — no fake percentages) ----
    const stages = [L.init, L.calib, L.sync, L.equip];
    this.statusEl.textContent = stages[0];
    this.statusTimer = window.setInterval(() => {
      if (this.readyDone || !this.root) return;
      this.statusIdx = (this.statusIdx + 1) % stages.length;
      if (this.statusEl) this.statusEl.textContent = stages[this.statusIdx];
    }, 1500);
    this.timers.push(this.statusTimer);

    // ---- readiness: the match is already constructed, so this resolves on a
    // microtask — the status line keeps cycling until the clip also ends.
    Promise.resolve(ready).then(() => {
      if (!this.root) return;
      this.readyDone = true;
      this.tryFinish();
    });

    // ---- video wiring ----
    video.addEventListener('ended', this.onVideoEnded);
    video.addEventListener('error', this.onVideoError);
    video.addEventListener('canplay', this.onCanPlay);
    // Mobile browsers may reject even muted autoplay — retry on first touch.
    root.addEventListener('pointerdown', this.onRootPointer, { passive: true });

    video.src = url;
    video.load();
    if (video.readyState >= 2) this.onCanPlay();

    // Skip button unlocks after the grace period.
    const unlock = window.setTimeout(() => {
      if (this.skipBtn) this.skipBtn.disabled = false;
    }, Math.max(0, this.skipAt - performance.now()));
    this.timers.push(unlock);

    this.skipBtn.onclick = () => this.skip();
    this.muteBtn.onclick = () => {
      if (!this.video) return;
      this.video.muted = !this.video.muted;
      this.muteBtn!.textContent = this.video.muted ? '🔇' : '🔊';
    };

    // Hard watchdog: never let a stalled stream hold the match hostage.
    const limit = Math.min(20000, Math.max(9000, (clip.duration ?? 8) * 1000 + 5000));
    this.timers.push(window.setTimeout(() => this.finish(), limit));
  }

  private onVideoEnded = (): void => {
    this.videoDone = true;
    this.videoDoneAt = performance.now();
    this.tryFinish();
  };

  private onVideoError = (): void => {
    this.videoDone = true;
    this.videoDoneAt = performance.now();
    // Keep the poster/loader up briefly, then move on — never block.
    if (this.root) this.root.classList.add('no-video');
    this.tryFinish();
  };

  private onCanPlay = (): void => {
    this.video?.play().catch(() => {
      /* autoplay blocked — the pointerdown retry covers it */
    });
  };

  private onRootPointer = (): void => {
    const v = this.video;
    if (v && v.paused && v.readyState >= 2 && !this.videoDone) {
      v.play().catch(() => undefined);
    }
  };

  private infoRows(info: IntroInfo, L: Str): { k: string; v: string }[] {
    const ja = this.lang === 'ja';
    const modeDef = MODES[info.mode];
    const mapDef = MAPS[info.map];
    const modeName = modeDef ? (ja ? modeDef.jp : modeDef.name) : info.mode;
    const mapName = mapDef ? (ja ? mapDef.jp : mapDef.name) : info.map;
    const rows: { k: string; v: string }[] = [];

    if (info.story?.stage) {
      const st = STORY_STAGE_MAP[info.story.stage];
      if (st) {
        rows.push({ k: L.storyMode, v: modeName });
        rows.push({ k: L.stage, v: `STAGE ${String(st.index).padStart(2, '0')} — ${stageName(st, this.lang)}` });
        rows.push({ k: L.region, v: stageRegion(st, this.lang) });
        rows.push({ k: L.map, v: mapName });
        return rows;
      }
    }
    if (info.battle) {
      rows.push({ k: L.br, v: mapName });
      rows.push({
        k: L.ops,
        v: info.battle.maxPlayers ? `${info.battle.maxPlayers} OPERATORS` : '—',
      });
      return rows;
    }
    rows.push({ k: L.mode, v: modeName });
    rows.push({ k: L.map, v: mapName });
    if (info.online) rows.push({ k: L.netSync, v: L.linked });
    return rows;
  }

  private tryFinish(): void {
    if (this.ended || !this.videoDone || !this.readyDone || !this.root) return;
    // Clip finished AND arena ready: hold the last frame on ARENA READY,
    // then fade out. Never finish before the minimum display time.
    if (this.statusEl && !this.statusEl.classList.contains('ready')) {
      this.statusEl.textContent = STR[this.lang].ready;
      this.statusEl.classList.add('ready');
    }
    if (this.statusTimer !== null) {
      window.clearInterval(this.statusTimer);
      this.statusTimer = null;
    }
    const elapsed = performance.now() - this.startedAt;
    const sinceVideoEnd = performance.now() - this.videoDoneAt;
    const delay = Math.max(16, this.holdMs - sinceVideoEnd, this.minDisplay - elapsed);
    this.timers.push(window.setTimeout(() => this.finish(), delay));
  }

  private finish(): void {
    if (this.ended || !this.root) return;
    this.ended = true;
    this.root.classList.add('out');
    const t = window.setTimeout(() => this.teardown(), this.outroMs);
    this.timers.push(t);
  }

  private teardown(): void {
    for (const t of this.timers) window.clearTimeout(t);
    this.timers = [];
    if (this.statusTimer !== null) {
      window.clearInterval(this.statusTimer);
      this.statusTimer = null;
    }
    const v = this.video;
    if (v) {
      v.removeEventListener('ended', this.onVideoEnded);
      v.removeEventListener('error', this.onVideoError);
      v.removeEventListener('canplay', this.onCanPlay);
      v.pause();
      v.removeAttribute('src');
      v.load();
    }
    this.root?.removeEventListener('pointerdown', this.onRootPointer);
    this.root?.remove();
    this.root = null;
    this.video = null;
    this.posterEl = null;
    this.statusEl = null;
    this.skipBtn = null;
    this.muteBtn = null;
    this.resolveActive?.();
    this.resolveActive = null;
  }
}

export const matchIntro = new MatchIntro();

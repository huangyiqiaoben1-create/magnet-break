// ---------------------------------------------------------------------------
// MAGNET BREAK — CinematicManager
//
// Central registry + fullscreen playback controller for cinematic clips.
// Clips are declared in public/assets/cinematics/manifest.json; gameplay code
// asks for clip ids and never touches file paths. Playback is always
// user-gesture initiated, skippable, and failure-tolerant: a missing/broken
// clip resolves immediately so game logic is never blocked.
// ---------------------------------------------------------------------------

export interface CinematicClip {
  id: string;
  file: string;
  category: string;
  label: string;
  duration?: number;
  width?: number;
  height?: number;
  hasAudio?: boolean;
  loop?: boolean;
  screen?: string;
  event?: string;
  /** Optional poster frame (path relative to /assets/cinematics/). */
  poster?: string;
}

interface Manifest {
  version: number;
  clips: CinematicClip[];
}

export interface PlayOptions {
  /** Playback speed multiplier (default 1.5 — user requested faster cuts). */
  speed?: number;
  /** Called when the sequence finishes or is skipped. */
  onDone?: () => void;
}

const BASE = '/assets/cinematics/';
const DEFAULT_SPEED = 1.5;

class CinematicManager {
  private clips = new Map<string, CinematicClip>();
  private loaded = false;
  private overlay: HTMLElement | null = null;
  private video: HTMLVideoElement | null = null;
  private speedBtn: HTMLButtonElement | null = null;
  private muteBtn: HTMLButtonElement | null = null;
  private skipBtn: HTMLButtonElement | null = null;
  private titleEl: HTMLDivElement | null = null;
  private activeResolve: (() => void) | null = null;
  private speeds = [1, 1.5, 2];
  private speedIndex = 1;
  private muted = false;

  async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const res = await fetch(`${BASE}manifest.json`, { cache: 'no-cache' });
      if (!res.ok) return;
      const manifest = (await res.json()) as Manifest;
      for (const c of manifest.clips ?? []) {
        if (c.id && c.file) this.clips.set(c.id, c);
      }
    } catch {
      /* manifest unavailable: cinematic system stays inert */
    }
  }

  has(id: string): boolean {
    return this.clips.has(id);
  }

  clip(id: string): CinematicClip | undefined {
    return this.clips.get(id);
  }

  /** Play a sequence of clip ids in order. Resolves when done/skipped/failed. */
  async playSequence(ids: string[], opts: PlayOptions = {}): Promise<void> {
    await this.load();
    const valid = ids.filter((id) => this.clips.has(id));
    if (!valid.length) {
      opts.onDone?.();
      return;
    }
    this.showOverlay();
    const speed = opts.speed ?? DEFAULT_SPEED;
    for (const id of valid) {
      const ok = await this.playOne(id, speed);
      if (!ok) break; // failure → bail out gracefully
    }
    this.hideOverlay();
    opts.onDone?.();
  }

  /** Attach a muted, looping background video into a container (e.g. forge idle). */
  attachBackground(host: HTMLElement, clipId: string): HTMLVideoElement | null {
    const clip = this.clips.get(clipId);
    if (!clip) return null;
    const v = document.createElement('video');
    v.src = BASE + clip.file;
    v.muted = true;
    v.loop = true;
    v.playsInline = true;
    v.autoplay = true;
    v.preload = 'auto';
    v.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0.16;pointer-events:none;';
    host.appendChild(v);
    v.play().catch(() => { /* autoplay blocked: leave as poster-less bg */ });
    return v;
  }

  // ---- internals ---------------------------------------------------------------

  private showOverlay(): void {
    if (this.overlay) return;
    const overlay = document.createElement('div');
    overlay.className = 'cine-overlay';
    overlay.innerHTML = `
      <div class="cine-frame">
        <div class="cine-title" data-role="title"></div>
        <video class="cine-video" playsinline webkit-playsinline preload="auto"></video>
        <div class="cine-controls">
          <button type="button" class="cine-btn" data-role="speed">1.5×</button>
          <button type="button" class="cine-btn" data-role="mute">🔊</button>
          <button type="button" class="cine-btn cine-skip" data-role="skip">SKIP ▸▸</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    this.overlay = overlay;
    this.video = overlay.querySelector('video')!;
    this.speedBtn = overlay.querySelector('[data-role="speed"]') as HTMLButtonElement;
    this.muteBtn = overlay.querySelector('[data-role="mute"]') as HTMLButtonElement;
    this.skipBtn = overlay.querySelector('[data-role="skip"]') as HTMLButtonElement;
    this.titleEl = overlay.querySelector('[data-role="title"]') as HTMLDivElement;
    this.speedBtn.onclick = () => {
      this.speedIndex = (this.speedIndex + 1) % this.speeds.length;
      const s = this.speeds[this.speedIndex];
      this.speedBtn!.textContent = `${s}×`;
      if (this.video) this.video.playbackRate = s;
    };
    this.muteBtn.onclick = () => {
      this.muted = !this.muted;
      if (this.video) this.video.muted = this.muted;
      this.muteBtn!.textContent = this.muted ? '🔇' : '🔊';
    };
    this.skipBtn.onclick = () => this.finishActive();
  }

  private hideOverlay(): void {
    if (this.video) {
      this.video.pause();
      this.video.removeAttribute('src');
      this.video.load();
    }
    this.overlay?.remove();
    this.overlay = null;
    this.video = null;
    this.speedBtn = this.muteBtn = this.skipBtn = this.titleEl = null;
    this.activeResolve = null;
  }

  private playOne(id: string, baseSpeed: number): Promise<boolean> {
    const clip = this.clips.get(id);
    if (!clip || !this.video) return Promise.resolve(false);
    return new Promise((resolve) => {
      const v = this.video!;
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        this.activeResolve = null;
        resolve(ok);
      };
      this.activeResolve = () => done(true);
      v.onended = () => done(true);
      v.onerror = () => done(false);
      if (this.titleEl) this.titleEl.textContent = clip.label;
      const targetSpeed = this.speeds[this.speedIndex] === 1 && baseSpeed !== 1 ? baseSpeed : this.speeds[this.speedIndex];
      v.playbackRate = targetSpeed;
      v.muted = this.muted || clip.hasAudio === false;
      v.loop = false;
      v.src = BASE + clip.file;
      v.currentTime = 0;
      v.load();
      const tryPlay = (): void => {
        v.play().catch(() => {
          // Autoplay blocked or decode failure: wait briefly for user skip, then bail.
          window.setTimeout(() => done(false), 400);
        });
      };
      if (v.readyState >= 2) tryPlay();
      else {
        const onCan = (): void => {
          v.removeEventListener('canplay', onCan);
          tryPlay();
        };
        v.addEventListener('canplay', onCan);
        window.setTimeout(() => { v.removeEventListener('canplay', onCan); done(false); }, 8000);
      }
    });
  }

  private finishActive(): void {
    const r = this.activeResolve;
    if (r) r();
  }
}

export const cinematics = new CinematicManager();

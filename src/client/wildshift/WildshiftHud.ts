// ---------------------------------------------------------------------------
// WILDSHIFT — DOM HUD: vitals, region/time chip, interact prompt, world map
// overlay and creature journal. Pure DOM; the 3D scene stays untouched.
// ---------------------------------------------------------------------------

import { el } from '../ui/dom';
import {
  WILD_REGIONS,
  WILD_RIFTS,
  WILD_SPIRES,
  WILD_WAYSTONES,
  WILD_CREATURES,
  type WildshiftProgress,
} from '../../shared/wildshift';
import type { WildHudState } from './WildshiftSession';
import { WORLD_HALF, LAKE, VOLCANO } from './VaeloraWorld';

export interface WsMinimapData {
  tile: HTMLCanvasElement | null;
  x: number; z: number; yaw: number;
  pois: { x: number; z: number; kind: 'ws' | 'spire' | 'rift' | 'skiff' | 'cave' }[];
  half: number;
}

export interface WsMapData {
  x: number;
  z: number;
  yaw: number;
  night: boolean;
  progress: WildshiftProgress;
}

const WORLD = WORLD_HALF * 2 + 200;

export class WildshiftHud {
  root: HTMLElement;
  private vitals: HTMLElement;
  private hpFill: HTMLElement;
  private enFill: HTMLElement;
  private hpText: HTMLElement;
  private enText: HTMLElement;
  private regionEl: HTMLElement;
  private timeEl: HTMLElement;
  private shardEl: HTMLElement;
  private promptEl: HTMLElement;
  private glideEl: HTMLElement;
  private mapOverlay: HTMLElement | null = null;
  private journalOverlay: HTMLElement | null = null;
  private mapProvider: (() => WsMapData | null) | null = null;
  private minimapProvider: (() => WsMinimapData | null) | null = null;
  private minimapCanvas: HTMLCanvasElement;
  private minimapCtx: CanvasRenderingContext2D | null = null;
  private uwOverlay: HTMLElement;
  private aboardEl: HTMLElement;
  private modeEl: HTMLElement;
  private weatherEl: HTMLElement;
  private lastHud: WildHudState | null = null;
  private visible = false;
  private actions: { onMap?: () => void; onJournal?: () => void } | null = null;
  private mapBtn!: HTMLElement;
  private journalBtn!: HTMLElement;

  constructor(uiRoot: HTMLElement) {
    this.root = el('div', { class: 'ws-hud' });
    uiRoot.appendChild(this.root);

    // ---- top centre: region + clock ----
    const top = el('div', { class: 'ws-top' });
    this.regionEl = el('div', { class: 'ws-region' }, 'GREENHEART BASIN');
    this.timeEl = el('div', { class: 'ws-time' }, '10:24');
    top.append(this.regionEl, this.timeEl);

    // ---- top right: shard counter + key hints + map/journal buttons ----
    const topRight = el('div', { class: 'ws-topright' });
    this.shardEl = el('div', { class: 'ws-shards' }, '⬡ 0');
    const mkHudBtn = (label: string, fn: () => void) => {
      const b = el('button', { class: 'ws-hud-btn', type: 'button' }, label);
      b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); fn(); });
      return b;
    };
    this.mapBtn = mkHudBtn('MAP', () => this.actions?.onMap?.());
    this.journalBtn = mkHudBtn('JOURNAL', () => this.actions?.onJournal?.());
    topRight.append(
      this.shardEl,
      this.mapBtn,
      this.journalBtn,
      el('div', { class: 'ws-keys' }, 'M MAP · J JOURNAL · ESC MENU'),
    );

    // ---- bottom left: vitals ----
    this.vitals = el('div', { class: 'ws-vitals' });
    const mkBar = (label: string) => {
      const wrap = el('div', { class: 'ws-bar' });
      const fill = el('div', { class: 'ws-bar-fill' });
      const txt = el('div', { class: 'ws-bar-txt' }, label);
      wrap.append(fill, txt);
      return { wrap, fill, txt };
    };
    const hp = mkBar('HULL');
    hp.fill.classList.add('ws-hp');
    this.hpFill = hp.fill;
    this.hpText = hp.txt;
    const en = mkBar('FLUX');
    en.fill.classList.add('ws-en');
    this.enFill = en.fill;
    this.enText = en.txt;
    this.glideEl = el('div', { class: 'ws-glide' }, 'GLIDE');
    this.vitals.append(hp.wrap, en.wrap, this.glideEl);

    // ---- bottom centre: interact prompt ----
    this.promptEl = el('div', { class: 'ws-prompt' }, '');

    // ---- bottom right: minimap ----
    this.minimapCanvas = document.createElement('canvas');
    this.minimapCanvas.width = 176;
    this.minimapCanvas.height = 176;
    this.minimapCanvas.className = 'ws-minimap';
    this.minimapCtx = this.minimapCanvas.getContext('2d');

    // ---- vehicle chip ----
    this.aboardEl = el('div', { class: 'ws-aboard' }, '◈ MAG-SKIFF');

    // ---- active movement-state chip (swing / glide / skiff / dive) ----
    this.modeEl = el('div', { class: 'ws-mode' }, '');

    // ---- weather chip ----
    this.weatherEl = el('div', { class: 'ws-weather' }, '');
    topRight.appendChild(this.weatherEl);

    // ---- underwater tint overlay ----
    this.uwOverlay = el('div', { class: 'ws-underwater' });

    this.root.append(top, topRight, this.vitals, this.promptEl, this.modeEl, this.minimapCanvas, this.aboardEl, this.uwOverlay);
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.root.classList.toggle('ws-hidden', !v);
  }

  setActions(acts: { onMap?: () => void; onJournal?: () => void } | null): void {
    this.actions = acts;
  }

  setMapProvider(fn: (() => WsMapData | null) | null): void {
    this.mapProvider = fn;
  }

  setMinimapProvider(fn: (() => WsMinimapData | null) | null): void {
    this.minimapProvider = fn;
  }

  update(h: WildHudState, prompt: string | null, shards: number): void {
    if (!this.visible) return;
    this.lastHud = h;
    const hpPct = Math.max(0, Math.min(100, (h.hp / h.maxHp) * 100));
    const enPct = Math.max(0, Math.min(100, (h.energy / h.maxEnergy) * 100));
    this.hpFill.style.width = `${hpPct}%`;
    this.hpFill.classList.toggle('ws-low', hpPct < 30);
    this.enFill.style.width = `${enPct}%`;
    this.hpText.textContent = `HULL ${h.hp}/${h.maxHp}`;
    this.enText.textContent = `FLUX ${h.energy}`;
    this.regionEl.textContent = h.regionJp ? `${h.region} · ${h.regionJp}` : h.region;
    this.timeEl.textContent = `${h.timeLabel} ${h.isNight ? '☾' : '☀'}`;
    this.shardEl.textContent = `⬡ ${shards}`;
    this.glideEl.classList.toggle('ws-glide-on', h.gliding);
    this.promptEl.textContent = prompt ?? '';
    this.promptEl.classList.toggle('ws-prompt-on', !!prompt);
    this.uwOverlay.classList.toggle('ws-uw-on', h.underwater);
    this.aboardEl.classList.toggle('ws-aboard-on', h.aboard);
    this.aboardEl.textContent = h.aboard ? `◈ MAG-SKIFF · ${h.speed} km/h` : '◈ MAG-SKIFF';
    // movement-state chip — one clear readout of how the Wayfarer is moving
    const mode = h.underwater ? 'DIVE' : h.aboard ? 'SKIFF' : h.swinging ? 'SWING' : h.gliding ? 'GLIDE' : '';
    this.modeEl.textContent = mode ? `▸ ${mode}` : '';
    this.modeEl.classList.toggle('ws-mode-on', !!mode);
    this.modeEl.classList.toggle('ws-mode-swing', h.swinging && !h.underwater && !h.aboard);
    // weather chip
    const WICON: Record<string, string> = { rain: '☂', storm: '⚡', snow: '❄', mist: '≋', wind: '〜', sand: '≋', ash: '≋' };
    const wLabel = h.weather !== 'clear' ? `${WICON[h.weather] ?? '•'} ${h.weather.toUpperCase()}` : '';
    this.weatherEl.textContent = wLabel;
    this.weatherEl.classList.toggle('ws-weather-on', !!wLabel);
    this.drawMinimap();
  }

  // ------------------------------------------------------------- minimap ----

  private drawMinimap(): void {
    const ctx = this.minimapCtx;
    if (!ctx || !this.minimapProvider) return;
    const S = this.minimapCanvas.width;
    const data = this.minimapProvider();
    if (!data) return;
    const RANGE = 340; // metres visible across the minimap
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, S, S);
    // border ring
    ctx.strokeStyle = 'rgba(120,200,255,0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, S - 2, S - 2);
    if (data.tile) {
      const T = data.tile.width;
      const worldToTile = (v: number): number => ((v + data.half) / (data.half * 2)) * T;
      const px = worldToTile(data.x), pz = worldToTile(data.z);
      const srcSize = (RANGE * 2 / (data.half * 2)) * T;
      const sx = px - srcSize / 2, sy = pz - srcSize / 2;
      ctx.drawImage(data.tile, sx, sy, srcSize, srcSize, 0, 0, S, S);
      // POI dots
      for (const p of data.pois) {
        const tx = worldToTile(p.x), tz = worldToTile(p.z);
        const dx = (tx - px) / srcSize * S + S / 2;
        const dy = (tz - pz) / srcSize * S + S / 2;
        if (dx < 4 || dy < 4 || dx > S - 4 || dy > S - 4) continue;
        ctx.fillStyle = p.kind === 'ws' ? '#7dffb0' : p.kind === 'spire' ? '#54e0ff' : p.kind === 'rift' ? '#c86bff' : p.kind === 'skiff' ? '#54e0ff' : '#ffd27a';
        ctx.fillRect(dx - 2, dy - 2, 4, 4);
      }
    } else {
      ctx.fillStyle = 'rgba(6,14,24,0.85)';
      ctx.fillRect(0, 0, S, S);
      ctx.fillStyle = '#7fa8c8';
      ctx.font = '10px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('SURVEYING…', S / 2, S / 2);
    }
    // player arrow (centre, rotated by yaw — north-up map)
    ctx.save();
    ctx.translate(S / 2, S / 2);
    ctx.rotate(-data.yaw);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(5, 6);
    ctx.lineTo(0, 3);
    ctx.lineTo(-5, 6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    // north marker
    ctx.fillStyle = 'rgba(200,230,255,0.7)';
    ctx.font = '9px monospace';
    ctx.fillText('N', S - 8, 12);
  }

  // ------------------------------------------------------------- map overlay --

  showMap(): void {
    if (this.mapOverlay || !this.mapProvider) return;
    const data = this.mapProvider();
    if (!data) return;
    const ov = el('div', { class: 'ws-overlay' });
    const card = el('div', { class: 'ws-map-card' });
    card.append(el('div', { class: 'ws-overlay-title' }, 'VAELORA — FIELD MAP'));
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 720;
    canvas.className = 'ws-map-canvas';
    card.append(canvas);
    card.append(el('div', { class: 'ws-overlay-hint' }, 'M / ESC — close'));
    ov.appendChild(card);
    ov.addEventListener('click', () => this.hideMap());
    this.root.appendChild(ov);
    this.mapOverlay = ov;
    this.drawMap(canvas, data);
  }

  hideMap(): void {
    this.mapOverlay?.remove();
    this.mapOverlay = null;
  }

  private drawMap(canvas: HTMLCanvasElement, data: WsMapData): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const S = canvas.width;
    const toMap = (wx: number, wz: number): [number, number] => [
      ((wx + WORLD_HALF + 100) / WORLD) * S,
      ((wz + WORLD_HALF + 100) / WORLD) * S,
    ];
    // ocean
    ctx.fillStyle = '#0a1626';
    ctx.fillRect(0, 0, S, S);
    // continent silhouette (approx circle)
    ctx.fillStyle = '#1d3a26';
    ctx.beginPath();
    ctx.arc(S / 2, S / 2, (1150 / WORLD) * S, 0, Math.PI * 2);
    ctx.fill();

    const prog = data.progress;
    const discoveredRegion = (id: string): boolean => !!prog.regions[id] || prog.landmarks.includes(`region:${id}`) || prog.landmarks.includes(`spire:${id}`);

    // regions
    for (const r of WILD_REGIONS) {
      const [cx, cy] = toMap(r.cx, r.cz);
      const rad = (r.radius / WORLD) * S;
      const known = discoveredRegion(r.id);
      ctx.globalAlpha = known ? 0.5 : 0.12;
      ctx.fillStyle = known ? `#${r.accent.toString(16).padStart(6, '0')}` : '#334455';
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = known ? 0.9 : 0.3;
      ctx.fillStyle = '#e8f4ff';
      ctx.font = '600 13px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(known ? r.name : '???', cx, cy - rad - 6);
      ctx.globalAlpha = 1;
    }
    // lake + volcano markers
    {
      const [lx, ly] = toMap(LAKE.x, LAKE.z);
      ctx.fillStyle = '#2a6a8a';
      ctx.beginPath();
      ctx.arc(lx, ly, (LAKE.r / WORLD) * S, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#cfd8e0';
      ctx.font = '11px monospace';
      ctx.fillText('HEARTMERE', lx, ly + 4);
      const [vx, vy] = toMap(VOLCANO.x, VOLCANO.z);
      ctx.fillStyle = '#ff6a2a';
      ctx.beginPath();
      ctx.arc(vx, vy, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillText('EMBERHEART', vx, vy - 12);
    }
    // waystones (discovered only)
    for (const w of WILD_WAYSTONES) {
      if (!prog.waystones.includes(w.id)) continue;
      const [x, y] = toMap(w.x, w.z);
      ctx.fillStyle = '#7dffb0';
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.PI / 4);
      ctx.fillRect(-5, -5, 10, 10);
      ctx.restore();
      ctx.fillStyle = '#bfffe0';
      ctx.font = '10px monospace';
      ctx.fillText(w.name, x, y + 18);
    }
    // spires
    for (const s of WILD_SPIRES) {
      const known = prog.regions[s.region] || prog.landmarks.includes(`spire:${s.region}`);
      const [x, y] = toMap(s.x, s.z);
      ctx.fillStyle = known ? (prog.regions[s.region] ? '#7dffb0' : '#9fe8ff') : '#3a4a5a';
      ctx.beginPath();
      ctx.moveTo(x, y - 8);
      ctx.lineTo(x + 6, y + 5);
      ctx.lineTo(x - 6, y + 5);
      ctx.closePath();
      ctx.fill();
    }
    // rifts (discovered only)
    for (const r of WILD_RIFTS) {
      const cleared = prog.rifts[r.id];
      const seen = cleared || prog.landmarks.includes(`rift:${r.id}`);
      if (!seen) continue;
      const [x, y] = toMap(r.x, r.z);
      ctx.strokeStyle = cleared ? '#c86bff' : '#54e0ff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = ctx.strokeStyle;
      ctx.font = '9px monospace';
      ctx.fillText(r.name, x, y - 10);
    }
    // ---- unexplored-area fog: darken map cells far from anything discovered ----
    {
      const revealed: [number, number][] = [[data.x, data.z]];
      for (const r of WILD_REGIONS) {
        if (discoveredRegion(r.id)) revealed.push([r.cx, r.cz]);
      }
      for (const w of WILD_WAYSTONES) if (prog.waystones.includes(w.id)) revealed.push([w.x, w.z]);
      for (const s of WILD_SPIRES) if (prog.regions[s.region]) revealed.push([s.x, s.z]);
      for (const r of WILD_RIFTS) if (prog.rifts[r.id] || prog.landmarks.includes(`rift:${r.id}`)) revealed.push([r.x, r.z]);
      const FOG_R = 420; // metres of "surveyed" radius around each revealed point
      const GN = 72;
      const cell = WORLD / GN;
      for (let gy = 0; gy < GN; gy++) {
        for (let gx = 0; gx < GN; gx++) {
          const wx = -WORLD_HALF - 100 + (gx + 0.5) * cell;
          const wz = -WORLD_HALF - 100 + (gy + 0.5) * cell;
          let best = Infinity;
          for (const [rx, rz] of revealed) {
            const d = (wx - rx) * (wx - rx) + (wz - rz) * (wz - rz);
            if (d < best) best = d;
          }
          if (best > FOG_R * FOG_R) {
            const a = Math.min(0.72, (Math.sqrt(best) - FOG_R) / 500);
            ctx.fillStyle = `rgba(4,10,20,${a})`;
            ctx.fillRect(gx * cell, gy * cell, cell + 1, cell + 1);
          }
        }
      }
    }
    // player arrow
    {
      const [x, y] = toMap(data.x, data.z);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(-data.yaw);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(0, -9);
      ctx.lineTo(6, 7);
      ctx.lineTo(0, 4);
      ctx.lineTo(-6, 7);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      // view cone
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.arc(x, y, 60, -data.yaw - 0.5, -data.yaw + 0.5);
      ctx.closePath();
      ctx.fill();
    }
    // legend
    ctx.fillStyle = '#9fc4d8';
    ctx.font = '11px monospace';
    ctx.textAlign = 'left';
    const prog2 = prog;
    ctx.fillText(
      `SPIRES ${Object.values(prog2.regions).filter(Boolean).length}/${WILD_SPIRES.length} · RIFTS ${Object.keys(prog2.rifts).length}/${WILD_RIFTS.length} · CREATURES ${prog2.creatures.length}/${WILD_CREATURES.length} · SHARDS ${prog2.shards}`,
      14, S - 14,
    );
  }

  // ------------------------------------------------------------ journal overlay --

  showJournal(): void {
    if (this.journalOverlay || !this.mapProvider) return;
    const data = this.mapProvider();
    if (!data) return;
    const prog = data.progress;
    const ov = el('div', { class: 'ws-overlay' });
    const card = el('div', { class: 'ws-journal-card' });
    card.append(el('div', { class: 'ws-overlay-title' }, 'FIELD JOURNAL — CREATURES'));
    const list = el('div', { class: 'ws-journal-list' });
    const byRegion = new Map<string, typeof WILD_CREATURES>();
    for (const c of WILD_CREATURES) {
      const arr = byRegion.get(c.region) ?? [];
      arr.push(c);
      byRegion.set(c.region, arr);
    }
    for (const r of WILD_REGIONS) {
      const fauna = byRegion.get(r.id) ?? [];
      if (!fauna.length) continue;
      list.append(el('div', { class: 'ws-journal-region' },
        prog.regions[r.id] || prog.landmarks.includes(`region:${r.id}`) || prog.landmarks.includes(`spire:${r.id}`) ? r.name : '???',
      ));
      for (const c of fauna) {
        const seen = prog.creatures.includes(c.id);
        list.append(el('div', { class: `ws-journal-entry${seen ? '' : ' ws-unknown'}` },
          el('div', { class: 'ws-journal-name' }, seen ? c.name : 'UNDISCOVERED SPECIES'),
          el('div', { class: 'ws-journal-desc' }, seen ? (c.descJp ? `${c.desc} — ${c.descJp}` : c.desc) : 'Not yet sighted in VAELORA.'),
          seen ? el('div', { class: 'ws-journal-meta' }, `${c.diet.toUpperCase()} · ${c.hostile ? 'HOSTILE' : 'PASSIVE'} · ${c.behavior.toUpperCase()}`) : null,
        ));
      }
    }
    card.append(list);
    card.append(el('div', { class: 'ws-overlay-hint' }, 'J / ESC — close'));
    ov.appendChild(card);
    ov.addEventListener('click', () => this.hideJournal());
    this.root.appendChild(ov);
    this.journalOverlay = ov;
  }

  hideJournal(): void {
    this.journalOverlay?.remove();
    this.journalOverlay = null;
  }

  closeOverlays(): void {
    this.hideMap();
    this.hideJournal();
  }

  dispose(): void {
    this.closeOverlays();
    this.root.remove();
  }
}


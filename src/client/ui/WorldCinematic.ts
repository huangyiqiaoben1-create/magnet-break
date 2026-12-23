// ---------------------------------------------------------------------------
// MAGNET BREAK — cinematic presentation layer.
// DOM + Canvas2D driven transitions: world-to-world "page lift", ZERO CURRENT
// deploy sequence, and the WILDSHIFT arrival card. All sequences are
// skippable, self-cleaning, and never block the underlying game loop.
// ---------------------------------------------------------------------------

import type { AudioManager } from '../audio/AudioManager';

export type CineScene = 'tech' | 'wilds' | 'story';

export interface CineTitle {
  kicker?: string;
  title: string;
  sub?: string;
  /** css color for accents */
  accent?: string;
}

const CINEMATIC_Z = 10000;

// ==========================================================================
//  Procedural backdrop painters (canvas 2D — cheap, resolution-independent)
// ==========================================================================

type Ctx = CanvasRenderingContext2D;

const TAU = Math.PI * 2;

function sky(ctx: Ctx, w: number, h: number, top: string, bottom: string): void {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, top);
  g.addColorStop(1, bottom);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

/** Layered mountain ridge silhouette. `lift` shifts layers at different rates. */
function ridge(ctx: Ctx, w: number, h: number, baseY: number, amp: number, color: string, seed: number, drift: number, lift: number): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(-20, h + 20);
  const n = 14;
  for (let i = 0; i <= n; i++) {
    const x = (i / n) * (w + 40) - 20;
    const y =
      baseY +
      Math.sin(i * 1.7 + seed) * amp * 0.55 +
      Math.sin(i * 0.63 + seed * 2.1) * amp * 0.8 +
      Math.sin(i * 3.1 + seed * 0.7 + drift * 0.02) * amp * 0.22 -
      lift * amp * 0.35;
    ctx.lineTo(x, y);
  }
  ctx.lineTo(w + 20, h + 20);
  ctx.closePath();
  ctx.fill();
}

/** Jagged tree-line / canopy strip. */
function treeline(ctx: Ctx, w: number, y: number, amp: number, color: string, seed: number, lift: number): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(-20, y + 400);
  for (let x = -20; x <= w + 20; x += 14) {
    const n = Math.sin(x * 0.11 + seed) * 0.5 + Math.sin(x * 0.031 + seed * 3.7) * 0.5;
    const hgt = amp * (0.55 + 0.45 * n) - lift * amp * 0.3;
    ctx.lineTo(x, y - Math.max(2, hgt));
    ctx.lineTo(x + 7, y + 2);
  }
  ctx.lineTo(w + 20, y + 400);
  ctx.closePath();
  ctx.fill();
}

function cloud(ctx: Ctx, x: number, y: number, s: number, alpha: number): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < 5; i++) {
    ctx.beginPath();
    ctx.ellipse(x + i * s * 0.9 - s * 1.8, y + Math.sin(i * 1.3) * s * 0.12, s * (0.9 - i * 0.08), s * 0.34, 0, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function vignette(ctx: Ctx, w: number, h: number, strength = 0.55): void {
  const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.75);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, `rgba(0,0,0,${strength})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

// ---- TECH WORLD (MAGNET BREAK near-future) --------------------------------

interface TechState { windows: { x: number; y: number; w: number; h: number; lit: boolean }[]; buildings: { x: number; w: number; h: number }[] }
const techStates = new WeakMap<Ctx, TechState>();

function drawTech(ctx: Ctx, w: number, h: number, t: number, lift: number): void {
  sky(ctx, w, h, '#04070f', '#0d1b2e');
  const horizon = h * 0.66 - lift * h * 0.1;

  // perspective grid floor
  ctx.save();
  ctx.strokeStyle = 'rgba(60,200,255,0.16)';
  ctx.lineWidth = 1;
  const scroll = (t * 0.35) % 1;
  for (let i = -8; i <= 8; i++) {
    ctx.beginPath();
    ctx.moveTo(w / 2 + i * w * 0.09, horizon);
    ctx.lineTo(w / 2 + i * w * 0.55, h + 40);
    ctx.stroke();
  }
  for (let i = 0; i < 12; i++) {
    const f = ((i + scroll) / 12) % 1;
    const y = horizon + (h - horizon) * f * f;
    ctx.globalAlpha = 0.25 + f * 0.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
  ctx.restore();

  // skyline silhouettes with lit windows
  let st = techStates.get(ctx);
  if (!st) {
    st = { windows: [], buildings: [] };
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let side = 0; side < 2; side++) {
      for (let x = -40; x < w + 80; x += 34 + rnd() * 46) {
        const bw = 20 + rnd() * 42;
        const bh = h * (0.1 + rnd() * 0.3);
        st.buildings.push({ x, w: bw, h: bh });
        for (let wy = horizon - bh + 8; wy < horizon - 8; wy += 12) {
          for (let wx = x; wx < x + bw - 6; wx += 9) {
            if (rnd() < 0.42) st.windows.push({ x: wx, y: wy, w: 4, h: 6, lit: rnd() < 0.7 });
          }
        }
      }
    }
    techStates.set(ctx, st);
  }
  // draw buildings
  ctx.fillStyle = '#0a1424';
  for (const b of st.buildings) {
    ctx.fillRect(b.x, horizon - b.h - lift * h * 0.05, b.w, b.h);
  }
  for (const win of st.windows) {
    if (win.w <= 0 || win.x < 0 || win.y < 0) continue;
    ctx.fillStyle = win.lit ? (Math.sin(t * 2 + win.x) > -0.6 ? 'rgba(120,230,255,0.75)' : 'rgba(255,190,90,0.55)') : 'rgba(30,50,80,0.4)';
    ctx.fillRect(win.x, win.y - lift * h * 0.05, win.w, win.h);
  }

  // sweeping light streaks
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 3; i++) {
    const sx = ((t * 0.22 + i * 0.37) % 1.3 - 0.15) * w;
    const g = ctx.createLinearGradient(sx - 60, 0, sx + 60, 0);
    g.addColorStop(0, 'rgba(84,224,255,0)');
    g.addColorStop(0.5, 'rgba(84,224,255,0.20)');
    g.addColorStop(1, 'rgba(84,224,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(sx - 60, horizon * 0.2, 120, horizon);
  }
  ctx.restore();
  vignette(ctx, w, h, 0.6);
}

// ---- STORY WORLD (ZERO CURRENT — neon-tinged near-future) -------------------

export interface StoryPalette {
  skyTop: string;
  skyBottom: string;
  accent: string;
  accentGlow: string;
  /** "r,g,b" for alpha-composited strokes */
  accentRgb: string;
}

const hex = (n: number): string => `#${n.toString(16).padStart(6, '0')}`;
const rgba = (n: number, a: number): string => {
  const v = n.toString(16).padStart(6, '0');
  return `rgba(${parseInt(v.slice(0, 2), 16)},${parseInt(v.slice(2, 4), 16)},${parseInt(v.slice(4, 6), 16)},${a})`;
};
const rgbOf = (n: number): string => {
  const v = n.toString(16).padStart(6, '0');
  return `${parseInt(v.slice(0, 2), 16)},${parseInt(v.slice(2, 4), 16)},${parseInt(v.slice(4, 6), 16)}`;
};

export const STORY_PALETTE_DEFAULT: StoryPalette = {
  skyTop: '#05060e', skyBottom: '#101a30', accent: '#54e0ff', accentGlow: 'rgba(84,224,255,0.4)', accentRgb: '84,224,255',
};

/** Build a cinematic palette from a REGION_ATMO entry (numeric hex colours). */
export function storyPalette(atmo: { skyTop: number; skyBottom: number; accentColor: number }): StoryPalette {
  return {
    skyTop: hex(atmo.skyTop),
    skyBottom: hex(atmo.skyBottom),
    accent: hex(atmo.accentColor),
    accentGlow: rgba(atmo.accentColor, 0.45),
    accentRgb: rgbOf(atmo.accentColor),
  };
}

function drawStory(ctx: Ctx, w: number, h: number, t: number, lift: number, pal: StoryPalette = STORY_PALETTE_DEFAULT): void {
  sky(ctx, w, h, pal.skyTop, pal.skyBottom);
  const hy = h * 0.58 - lift * h * 0.08;

  // giant dormant ring (the GRID)
  ctx.save();
  ctx.translate(w * 0.5, hy);
  ctx.scale(1, 0.32);
  const pulse = 0.5 + Math.sin(t * 0.8) * 0.5;
  ctx.strokeStyle = `rgba(84,224,255,${0.25 + pulse * 0.3})`;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, Math.min(w, h) * 0.34, 0, TAU);
  ctx.stroke();
  ctx.strokeStyle = `rgba(200,107,255,${0.10 + pulse * 0.12})`;
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(0, 0, Math.min(w, h) * 0.36, t * 0.2, t * 0.2 + 2.2);
  ctx.stroke();
  ctx.restore();

  // city blocks
  ctx.fillStyle = '#080d1c';
  const seed = 31;
  for (let x = -20; x < w + 40; x += 52) {
    const bh = h * (0.12 + Math.abs(Math.sin(x * 0.07 + seed)) * 0.3);
    ctx.fillRect(x, hy - bh, 34, bh);
  }
  // neon signage strips
  for (let i = 0; i < 10; i++) {
    const x = ((i * 173 + t * 12) % (w + 120)) - 60;
    const y = hy - h * (0.1 + (i % 4) * 0.09);
    ctx.fillStyle = i % 3 === 0 ? 'rgba(255,93,143,0.5)' : 'rgba(84,224,255,0.4)';
    ctx.fillRect(x, y, 26 + (i % 3) * 14, 3);
  }
  // rain streaks
  ctx.strokeStyle = 'rgba(140,200,255,0.10)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 40; i++) {
    const x = (i * 97.3 + t * 60) % w;
    const y = (i * 61.7 + t * 420) % h;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - 4, y + 14);
    ctx.stroke();
  }
  vignette(ctx, w, h, 0.65);
}

// ---- WILDS WORLD (VAELORA — THE LIVING FIELD) ------------------------------

const WILD_SKY: [string, string] = ['#2e6a9e', '#bfe0c8'];
const WILD_FOG = '#9ec4b0';

function drawWilds(ctx: Ctx, w: number, h: number, t: number, lift: number): void {
  sky(ctx, w, h, WILD_SKY[0], WILD_SKY[1]);

  // sun
  const sx = w * 0.68, sy = h * 0.24;
  const sg = ctx.createRadialGradient(sx, sy, 4, sx, sy, h * 0.5);
  sg.addColorStop(0, 'rgba(255,244,200,0.95)');
  sg.addColorStop(0.12, 'rgba(255,236,170,0.5)');
  sg.addColorStop(1, 'rgba(255,236,170,0)');
  ctx.fillStyle = sg;
  ctx.fillRect(0, 0, w, h);

  // clouds
  for (let i = 0; i < 4; i++) {
    const cx = ((i * 331 + t * (4 + i * 2)) % (w + 300)) - 150;
    cloud(ctx, cx, h * (0.1 + i * 0.07), 34 + i * 10, 0.5 - i * 0.07);
  }

  const horizon = h * 0.66 - lift * h * 0.06;
  // far mountains (hazy)
  ridge(ctx, w, h, horizon - h * 0.16, h * 0.12, 'rgba(120,160,190,0.55)', 3.3, t * 0.4, lift * 0.4);
  // mid ridge
  ridge(ctx, w, h, horizon - h * 0.06, h * 0.1, 'rgba(52,96,74,0.85)', 8.1, t * 0.9, lift * 0.7);
  // volcano plume on the right horizon (Emberheart)
  ctx.save();
  ctx.globalAlpha = 0.5;
  for (let i = 0; i < 5; i++) {
    const py = horizon - h * 0.2 - i * 16 + Math.sin(t * 0.7 + i) * 6;
    ctx.fillStyle = `rgba(120,110,105,${0.35 - i * 0.05})`;
    ctx.beginPath();
    ctx.ellipse(w * 0.82 + Math.sin(t * 0.4 + i * 2) * 14, py, 26 + i * 10, 12 + i * 5, 0, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
  ridge(ctx, w, h, horizon + h * 0.02, h * 0.07, '#1e4028', 5.9, t * 1.6, lift);

  // lake band with shimmer
  const lakeY = horizon + h * 0.05;
  const lg = ctx.createLinearGradient(0, lakeY, 0, h);
  lg.addColorStop(0, '#3f7a8a');
  lg.addColorStop(1, '#16283a');
  ctx.fillStyle = lg;
  ctx.fillRect(0, lakeY, w, h - lakeY);
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  for (let i = 0; i < 26; i++) {
    const y = lakeY + ((i * 37 + t * 22) % (h - lakeY));
    const x = (i * 211) % w;
    const len = 20 + (i % 5) * 22;
    ctx.globalAlpha = 0.12 + (i % 4) * 0.05;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + len, y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // near treeline
  treeline(ctx, w, horizon + h * 0.1, h * 0.1, '#12291c', 12.4, lift * 1.2);
  // foreground grass silhouettes
  ctx.fillStyle = '#0d2013';
  for (let x = -10; x < w + 10; x += 9) {
    const gh = h * (0.02 + Math.abs(Math.sin(x * 0.21)) * 0.035);
    ctx.beginPath();
    ctx.moveTo(x, h);
    ctx.quadraticCurveTo(x + 3, h - gh * 2, x + 6, h);
    ctx.fill();
  }

  // fireflies / pollen motes
  for (let i = 0; i < 26; i++) {
    const px = (i * 173.7 + Math.sin(t * 0.5 + i) * 30 + w) % w;
    const py = h * 0.35 + ((i * 97.3 + t * (6 + (i % 5))) % (h * 0.5));
    const tw = 0.4 + Math.sin(t * 2.4 + i * 1.7) * 0.4;
    ctx.fillStyle = i % 3 === 0 ? `rgba(255,210,122,${tw * 0.8})` : `rgba(160,255,190,${tw * 0.7})`;
    ctx.beginPath();
    ctx.arc(px, py, 1.6 + (i % 3) * 0.7, 0, TAU);
    ctx.fill();
  }

  // a bird crossing
  const bx = ((t * 26) % (w + 200)) - 100;
  const by = h * 0.18 + Math.sin(t * 1.3) * 8;
  ctx.strokeStyle = 'rgba(20,40,35,0.7)';
  ctx.lineWidth = 2;
  const flap = Math.sin(t * 9) * 4;
  ctx.beginPath();
  ctx.moveTo(bx - 9, by - flap);
  ctx.quadraticCurveTo(bx, by + 4, bx + 9, by - flap);
  ctx.stroke();

  vignette(ctx, w, h, 0.42);
}

// ---- DEPLOY variants — one signature shot per campaign region ----------------

/** Drowned city: light shafts, marine snow, wreck silhouettes. */
function drawDeepCurrent(ctx: Ctx, w: number, h: number, t: number, lift: number, pal: StoryPalette): void {
  sky(ctx, w, h, pal.skyTop, pal.skyBottom);
  // god rays
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 6; i++) {
    const x = w * (0.15 + i * 0.14) + Math.sin(t * 0.3 + i) * 20;
    const g = ctx.createLinearGradient(x, 0, x + w * 0.08, h);
    g.addColorStop(0, pal.accentGlow);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(x, 0); ctx.lineTo(x + w * 0.05, 0);
    ctx.lineTo(x + w * 0.16, h); ctx.lineTo(x - w * 0.04, h);
    ctx.closePath(); ctx.fill();
  }
  ctx.restore();
  // drowned skyline
  ctx.fillStyle = 'rgba(4,14,22,0.9)';
  const hy = h * 0.62 - lift * h * 0.08;
  for (let x = -30; x < w + 60; x += 60) {
    const bh = h * (0.1 + Math.abs(Math.sin(x * 0.05)) * 0.26);
    ctx.fillRect(x, hy - bh, 38, bh + h);
  }
  // bubbles
  for (let i = 0; i < 30; i++) {
    const bx = (i * 137 + Math.sin(t * 0.8 + i) * 24 + w) % w;
    const by = h - ((i * 61 + t * (14 + (i % 4) * 6)) % h);
    ctx.strokeStyle = `rgba(160,230,255,${0.15 + (i % 3) * 0.08})`;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(bx, by, 1.5 + (i % 4), 0, TAU); ctx.stroke();
  }
  vignette(ctx, w, h, 0.7);
}

/** Skyrail: bright high-altitude sky, converging rails, drifting clouds. */
function drawSkyrail(ctx: Ctx, w: number, h: number, t: number, lift: number, pal: StoryPalette): void {
  sky(ctx, w, h, pal.skyTop, pal.skyBottom);
  // sun glow high right
  const sg = ctx.createRadialGradient(w * 0.7, h * 0.2, 4, w * 0.7, h * 0.2, h * 0.55);
  sg.addColorStop(0, 'rgba(255,250,220,0.9)'); sg.addColorStop(0.25, 'rgba(190,240,255,0.35)'); sg.addColorStop(1, 'rgba(190,240,255,0)');
  ctx.fillStyle = sg; ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 4; i++) cloud(ctx, ((i * 373 + t * (6 + i * 3)) % (w + 300)) - 150, h * (0.12 + i * 0.08), 40 + i * 12, 0.55 - i * 0.08);
  const hy = h * 0.6 - lift * h * 0.1;
  // cloud sea below
  ctx.fillStyle = 'rgba(220,240,255,0.85)';
  ctx.beginPath(); ctx.moveTo(0, h);
  for (let x = 0; x <= w; x += 30) ctx.lineTo(x, hy + Math.sin(x * 0.02 + t * 0.4) * 12);
  ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
  // converging rails
  ctx.strokeStyle = pal.accentGlow; ctx.lineWidth = 2;
  for (let i = -4; i <= 4; i++) {
    ctx.beginPath();
    ctx.moveTo(w / 2 + i * w * 0.16, h + 20);
    ctx.lineTo(w / 2 + i * w * 0.03, hy);
    ctx.stroke();
  }
  // train streaks racing the rails
  ctx.fillStyle = pal.accent;
  for (let i = 0; i < 3; i++) {
    const f = ((t * 0.5 + i * 0.33) % 1);
    const y = hy + (h - hy) * f * f;
    const x = w / 2 + Math.sin(i * 2.1) * w * 0.05 * (1 - f);
    ctx.globalAlpha = 0.4 + f * 0.6;
    ctx.fillRect(x - 30 * (1 - f) - 2, y - 2, 60 * (1 - f) + 4, 3);
  }
  ctx.globalAlpha = 1;
  vignette(ctx, w, h, 0.4);
}

/** Prism Archive: floating crystal monoliths, refraction beams, violet dark. */
function drawPrism(ctx: Ctx, w: number, h: number, t: number, lift: number, pal: StoryPalette): void {
  sky(ctx, w, h, pal.skyTop, pal.skyBottom);
  const hy = h * 0.68 - lift * h * 0.07;
  // floor reflection hint
  const fg = ctx.createLinearGradient(0, hy, 0, h);
  fg.addColorStop(0, 'rgba(120,80,200,0.12)'); fg.addColorStop(1, 'rgba(0,0,0,0.4)');
  ctx.fillStyle = fg; ctx.fillRect(0, hy, w, h - hy);
  // monoliths
  for (let i = 0; i < 9; i++) {
    const mx = ((i * 211 + 60) % (w + 160)) - 80;
    const mh = h * (0.18 + (i % 4) * 0.09);
    const mw = 14 + (i % 3) * 10;
    const my = hy - mh + Math.sin(t * 0.7 + i * 1.3) * 6 - lift * h * 0.05;
    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(Math.sin(i * 2.7) * 0.12);
    const cg = ctx.createLinearGradient(-mw, 0, mw, 0);
    cg.addColorStop(0, 'rgba(200,140,255,0.05)');
    cg.addColorStop(0.5, pal.accentGlow); cg.addColorStop(1, 'rgba(200,140,255,0.05)');
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.moveTo(0, -mh * 0.5); ctx.lineTo(mw * 0.5, 0); ctx.lineTo(0, mh * 0.5); ctx.lineTo(-mw * 0.5, 0);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = pal.accent; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.restore();
  }
  // sweeping refraction beams
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 3; i++) {
    const bx = w * (0.2 + i * 0.3) + Math.sin(t * 0.5 + i * 2) * 40;
    const g = ctx.createLinearGradient(bx, 0, bx + 60, h);
    g.addColorStop(0, 'rgba(220,170,255,0)'); g.addColorStop(0.5, 'rgba(220,170,255,0.10)'); g.addColorStop(1, 'rgba(220,170,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.moveTo(bx, 0); ctx.lineTo(bx + 30, 0); ctx.lineTo(bx + 90, h); ctx.lineTo(bx + 20, h); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
  vignette(ctx, w, h, 0.6);
}

/** Scrap Orchard: junk-heap silhouettes, hanging cables, drifting embers. */
function drawScrap(ctx: Ctx, w: number, h: number, t: number, lift: number, pal: StoryPalette): void {
  sky(ctx, w, h, pal.skyTop, pal.skyBottom);
  // low dusk sun
  const sg = ctx.createRadialGradient(w * 0.3, h * 0.55, 4, w * 0.3, h * 0.55, h * 0.5);
  sg.addColorStop(0, 'rgba(255,190,110,0.8)'); sg.addColorStop(1, 'rgba(255,190,110,0)');
  ctx.fillStyle = sg; ctx.fillRect(0, 0, w, h);
  const hy = h * 0.66 - lift * h * 0.08;
  // jagged scrap heaps
  ctx.fillStyle = '#0d0805';
  for (let x = -40; x < w + 80; x += 90) {
    const hh = h * (0.08 + Math.abs(Math.sin(x * 0.07)) * 0.24);
    ctx.beginPath();
    ctx.moveTo(x, hy + 40);
    for (let k = 0; k <= 4; k++) ctx.lineTo(x + k * 22, hy - hh * (0.4 + Math.abs(Math.sin(x * 0.3 + k * 1.7)) * 0.6));
    ctx.lineTo(x + 90, hy + 40); ctx.closePath(); ctx.fill();
  }
  // hanging cables
  ctx.strokeStyle = 'rgba(20,14,10,0.9)'; ctx.lineWidth = 2;
  for (let i = 0; i < 4; i++) {
    const x0 = ((i * 311 + 40) % (w + 100)) - 50;
    ctx.beginPath(); ctx.moveTo(x0, 0);
    ctx.quadraticCurveTo(x0 + 40, h * 0.3, x0 + Math.sin(t + i) * 20, h * 0.42); ctx.stroke();
  }
  // embers
  for (let i = 0; i < 24; i++) {
    const ex = (i * 173 + Math.sin(t * 0.9 + i * 2) * 30 + w) % w;
    const ey = hy - ((i * 47 + t * (20 + (i % 4) * 9)) % (h * 0.55));
    ctx.fillStyle = `rgba(255,${140 + (i % 3) * 30},60,${0.3 + (i % 3) * 0.2})`;
    ctx.beginPath(); ctx.arc(ex, ey, 1.4 + (i % 3) * 0.6, 0, TAU); ctx.fill();
  }
  vignette(ctx, w, h, 0.62);
}

/** Crown Foundry: furnace stacks, molten horizon, rising sparks. */
function drawFoundry(ctx: Ctx, w: number, h: number, t: number, lift: number, pal: StoryPalette): void {
  sky(ctx, w, h, pal.skyTop, pal.skyBottom);
  const hy = h * 0.64 - lift * h * 0.07;
  // molten glow band at horizon
  const mg = ctx.createLinearGradient(0, hy - h * 0.22, 0, hy + h * 0.1);
  mg.addColorStop(0, 'rgba(255,90,30,0)'); mg.addColorStop(0.7, 'rgba(255,120,40,0.4)'); mg.addColorStop(1, 'rgba(255,160,60,0.12)');
  ctx.fillStyle = mg; ctx.fillRect(0, hy - h * 0.22, w, h * 0.34);
  // stacks
  ctx.fillStyle = '#0a0505';
  for (let i = 0; i < 6; i++) {
    const x = w * (0.08 + i * 0.17) + Math.sin(i * 3.1) * 20;
    const sw = 26 + (i % 3) * 16, sh = h * (0.2 + (i % 4) * 0.09);
    ctx.fillRect(x - sw / 2, hy - sh, sw, sh + h * 0.2);
    // stack mouth glow
    ctx.fillStyle = `rgba(255,140,50,${0.5 + Math.sin(t * 3 + i) * 0.2})`;
    ctx.fillRect(x - sw * 0.28, hy - sh - 4, sw * 0.56, 5);
    ctx.fillStyle = '#0a0505';
    // smoke
    ctx.fillStyle = 'rgba(30,22,20,0.35)';
    for (let s = 0; s < 3; s++) {
      const sy = hy - sh - s * 26 - ((t * 26 + i * 30) % 60);
      ctx.beginPath(); ctx.ellipse(x + Math.sin(t + i + s) * 12, sy, 14 + s * 8, 8 + s * 4, 0, 0, TAU); ctx.fill();
    }
    ctx.fillStyle = '#0a0505';
  }
  // sparks rising
  for (let i = 0; i < 34; i++) {
    const sx = (i * 149 + Math.sin(t * 1.4 + i) * 40 + w) % w;
    const sy = hy - ((i * 67 + t * (30 + (i % 5) * 11)) % (h * 0.6));
    ctx.fillStyle = `rgba(255,${170 + (i % 3) * 30},80,${0.25 + (i % 4) * 0.12})`;
    ctx.fillRect(sx, sy, 2, 2);
  }
  vignette(ctx, w, h, 0.66);
}

/** Heartline Core: near-dark void, a vast light pillar, drifting motes. */
function drawCore(ctx: Ctx, w: number, h: number, t: number, lift: number, pal: StoryPalette): void {
  sky(ctx, w, h, pal.skyTop, pal.skyBottom);
  const cx = w / 2, cy = h * 0.42 - lift * h * 0.1;
  const pulse = 0.6 + Math.sin(t * 1.1) * 0.4;
  // halo
  const hg = ctx.createRadialGradient(cx, cy, 10, cx, cy, h * 0.6);
  hg.addColorStop(0, pal.accentGlow); hg.addColorStop(0.4, 'rgba(160,140,255,0.12)'); hg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = hg; ctx.fillRect(0, 0, w, h);
  // the pillar
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1, 1.6);
  const pg = ctx.createLinearGradient(0, -h * 0.2, 0, h * 0.2);
  pg.addColorStop(0, 'rgba(255,255,255,0)');
  pg.addColorStop(0.5, `rgba(255,240,180,${0.55 * pulse})`);
  pg.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = pg;
  ctx.fillRect(-h * 0.045, -h * 0.2, h * 0.09, h * 0.4);
  ctx.restore();
  // orbiting shards
  for (let i = 0; i < 14; i++) {
    const a = t * 0.25 + (i / 14) * TAU;
    const rr = h * (0.16 + (i % 4) * 0.05);
    const x = cx + Math.cos(a) * rr * 1.4;
    const y = cy + Math.sin(a) * rr * 0.5;
    ctx.fillStyle = i % 3 === 0 ? pal.accent : `rgba(220,210,255,${0.3 + (i % 3) * 0.15})`;
    ctx.save(); ctx.translate(x, y); ctx.rotate(a);
    ctx.fillRect(-3, -3, 6, 6); ctx.restore();
  }
  // starfield
  for (let i = 0; i < 60; i++) {
    const sx = (i * 197.3) % w, sy = (i * 89.7) % (h * 0.7);
    ctx.fillStyle = `rgba(220,225,255,${0.15 + (i % 4) * 0.1})`;
    ctx.fillRect(sx, sy, 1.4, 1.4);
  }
  vignette(ctx, w, h, 0.72);
}

/** Dispatch a deploy backdrop by campaign region key. */
function drawDeployScene(ctx: Ctx, w: number, h: number, t: number, lift: number, region: string, pal: StoryPalette): void {
  switch (region) {
    case 'DEEP CURRENT': return drawDeepCurrent(ctx, w, h, t, lift, pal);
    case 'SKYRAIL EXPANSE': return drawSkyrail(ctx, w, h, t, lift, pal);
    case 'PRISM ARCHIVE': return drawPrism(ctx, w, h, t, lift, pal);
    case 'SCRAP ORCHARD': return drawScrap(ctx, w, h, t, lift, pal);
    case 'CROWN FOUNDRY': return drawFoundry(ctx, w, h, t, lift, pal);
    case 'HEARTLINE CORE': return drawCore(ctx, w, h, t, lift, pal);
    default: return drawStory(ctx, w, h, t, lift, pal);
  }
}

const PAINTERS: Record<CineScene, (ctx: Ctx, w: number, h: number, t: number, lift: number) => void> = {
  tech: drawTech,
  story: drawStory,
  wilds: drawWilds,
};

/** Region painter dispatch for hero backdrops (exposed for menu scenes). */
export function paintRegionScene(ctx: Ctx, w: number, h: number, t: number, lift: number, region: string, pal: StoryPalette): void {
  drawDeployScene(ctx, w, h, t, lift, region, pal);
}

/** One-shot region backdrop as a JPEG data URL (placeholder / deploy fallback). */
export function regionBackdropURL(w: number, h: number, region: string, pal: StoryPalette, t = 6): string {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d');
  if (!ctx) return '';
  drawDeployScene(ctx, w, h, t, 0, region, pal);
  return cv.toDataURL('image/jpeg', 0.8);
}

// ==========================================================================
//  Cinematic host
// ==========================================================================

interface CineHandle {
  el: HTMLElement;
  skip(): void;
  dispose(): void;
}

function mountCine(): { host: HTMLElement; dest: HTMLCanvasElement; orig: HTMLCanvasElement; fx: HTMLCanvasElement } {
  const host = document.createElement('div');
  host.className = 'wcine';
  host.style.zIndex = String(CINEMATIC_Z);
  const dest = document.createElement('canvas');
  dest.className = 'wcine-canvas wcine-dest';
  const orig = document.createElement('canvas');
  orig.className = 'wcine-canvas wcine-orig';
  const fx = document.createElement('canvas');
  fx.className = 'wcine-canvas wcine-fx';
  host.append(dest, orig, fx);
  document.body.appendChild(host);
  return { host, dest, orig, fx };
}

function sizeCanvas(cv: HTMLCanvasElement): void {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = window.innerWidth, h = window.innerHeight;
  cv.width = Math.round(w * dpr);
  cv.height = Math.round(h * dpr);
  const ctx = cv.getContext('2d');
  if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  cv.style.width = `${w}px`;
  cv.style.height = `${h}px`;
}

function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * WORLD LIFT — the origin world rises like a page while the destination
 * world is revealed beneath. Parallax inside each scene sells the depth.
 */
export function playWorldTransition(opts: {
  from: CineScene;
  to: CineScene;
  duration?: number;
  /** accessibility: drastically shorten the lift */
  reduce?: boolean;
  onDone: () => void;
  audio?: AudioManager;
}): CineHandle {
  const { host, dest, orig, fx } = mountCine();
  [dest, orig, fx].forEach(sizeCanvas);
  const dctx = dest.getContext('2d')!;
  const octx = orig.getContext('2d')!;
  const fctx = fx.getContext('2d')!;
  const W = window.innerWidth, H = window.innerHeight;
  const dur = opts.duration ?? (opts.reduce ? 520 : 1600);
  const t0 = performance.now();
  let raf = 0;
  let finished = false;
  let lift = 0;

  const paint = (now: number): void => {
    const raw = Math.min(1, (now - t0) / dur);
    lift = easeInOut(raw);
    const t = now / 1000;
    PAINTERS[opts.to](dctx, W, H, t, 0);
    PAINTERS[opts.from](octx, W, H, t, lift);
    // origin page rises; slight scale + brightness falloff sells the "page"
    orig.style.transform = `translate3d(0, ${-lift * 108}%, 0) scale(${1 - lift * 0.04})`;
    orig.style.filter = `brightness(${1 - lift * 0.35}) saturate(${1 - lift * 0.3})`;
    orig.style.opacity = String(1 - lift * 0.15);
    // FX layer: magnetic filaments converge then dissolve into motes
    fctx.clearRect(0, 0, W, H);
    const conv = Math.min(1, lift * 1.6);
    const motes = Math.max(0, lift - 0.45) / 0.55;
    for (let i = 0; i < 42; i++) {
      const a = (i / 42) * TAU + i * 0.7;
      const edgeR = Math.max(W, H) * (0.62 + (i % 5) * 0.05);
      const ex = W / 2 + Math.cos(a) * edgeR;
      const ey = H / 2 + Math.sin(a) * edgeR * 0.8;
      const mx = W / 2 + Math.cos(a + t * 0.3) * (1 - conv) * edgeR * 0.5;
      const my = H / 2 + Math.sin(a + t * 0.3) * (1 - conv) * edgeR * 0.4 - conv * 30;
      const px = ex + (mx - ex) * conv + Math.sin(t * 2 + i) * 8 * motes;
      const py = ey + (my - ey) * conv + Math.cos(t * 1.7 + i * 2) * 8 * motes - motes * 60;
      const cyan = 1 - motes;
      const r = 1.5 + (i % 4) * 0.8;
      fctx.fillStyle = `rgba(${Math.round(90 + 120 * motes)},${Math.round(220 - 60 * motes)},${Math.round(255 - 90 * motes)},${0.25 + 0.55 * Math.max(cyan, motes * 0.7)})`;
      fctx.beginPath();
      fctx.arc(px, py, r, 0, TAU);
      fctx.fill();
    }
    // converging filament lines (early phase)
    if (conv < 0.85) {
      fctx.strokeStyle = `rgba(84,224,255,${0.35 * (1 - conv)})`;
      fctx.lineWidth = 1.2;
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * TAU;
        const r0 = Math.max(W, H) * 0.55;
        const r1 = r0 * (1 - conv * 0.75);
        fctx.beginPath();
        fctx.moveTo(W / 2 + Math.cos(a) * r0, H / 2 + Math.sin(a) * r0 * 0.75);
        fctx.lineTo(W / 2 + Math.cos(a + 0.4) * r1, H / 2 + Math.sin(a + 0.4) * r1 * 0.75);
        fctx.stroke();
      }
    }
    if (raw < 1) {
      raf = requestAnimationFrame(paint);
    } else {
      finish();
    }
  };

  const finish = (): void => {
    if (finished) return;
    finished = true;
    cancelAnimationFrame(raf);
    opts.audio?.uiClick();
    host.style.transition = 'opacity 240ms ease';
    host.style.opacity = '0';
    window.setTimeout(() => {
      host.remove();
      opts.onDone();
    }, 250);
  };

  const skip = (): void => {
    if (finished) return;
    // jump straight to the end state
    lift = 1;
    orig.style.transform = 'translate3d(0,-108%,0) scale(0.96)';
    finish();
  };

  host.addEventListener('click', skip);
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') skip();
  };
  window.addEventListener('keydown', onKey);
  host.addEventListener('transitionend', () => undefined);

  raf = requestAnimationFrame(paint);
  return {
    el: host,
    skip,
    dispose: () => {
      finished = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKey);
      host.remove();
    },
  };
}

// ==========================================================================
//  SCREEN TRANSITION — real DOM screens with the page-lift treatment
// ==========================================================================

/**
 * Lifts the CURRENT on-screen element like a page while the destination
 * screen (already built, inserted beneath it) is revealed. The magnetic-fx
 * canvas plays on top. Skippable; guaranteed cleanup via the returned handle.
 */
export function playScreenTransition(opts: {
  from: HTMLElement | null;
  to: HTMLElement;
  parent: HTMLElement;
  duration?: number;
  reduce?: boolean;
  onDone: () => void;
  audio?: AudioManager;
}): CineHandle {
  const { from, to, parent } = opts;
  const dur = opts.duration ?? (opts.reduce ? 480 : 1500);

  // destination mounts beneath the origin so it is revealed, not covered
  if (from && from.parentNode === parent) parent.insertBefore(to, from);
  else parent.appendChild(to);
  to.classList.add('wcine-dest-el');

  // fx-only overlay (the two backdrop canvases of mountCine are unused here)
  const host = document.createElement('div');
  host.className = 'wcine wcine-dom';
  host.style.zIndex = String(CINEMATIC_Z);
  const fx = document.createElement('canvas');
  fx.className = 'wcine-canvas wcine-fx';
  host.appendChild(fx);
  document.body.appendChild(host);
  sizeCanvas(fx);
  const fctx = fx.getContext('2d')!;
  const W = window.innerWidth, H = window.innerHeight;

  const t0 = performance.now();
  let raf = 0;
  let finished = false;
  let lift = 0;

  // origin page lift — CSS transition does the heavy lifting
  if (from) {
    const liftMs = Math.round(dur * 0.86);
    from.style.transition = `transform ${liftMs}ms cubic-bezier(0.72,0,0.28,1), filter ${liftMs}ms ease, opacity ${liftMs}ms ease`;
    from.style.transformOrigin = '50% 100%';
    from.style.willChange = 'transform, filter';
    // force reflow so the transition actually runs
    void from.offsetHeight;
    from.style.transform = 'translate3d(0,-106%,0) perspective(1400px) rotateX(10deg)';
    from.style.filter = 'brightness(0.5) saturate(0.55)';
    from.style.opacity = '0.9';
  }

  const paint = (now: number): void => {
    const raw = Math.min(1, (now - t0) / dur);
    lift = easeInOut(raw);
    const t = now / 1000;
    fctx.clearRect(0, 0, W, H);
    // converging magnetic motes (same language as the canvas transition)
    const conv = Math.min(1, lift * 1.6);
    const motes = Math.max(0, lift - 0.45) / 0.55;
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * TAU + i * 0.7;
      const edgeR = Math.max(W, H) * (0.62 + (i % 5) * 0.05);
      const ex = W / 2 + Math.cos(a) * edgeR;
      const ey = H / 2 + Math.sin(a) * edgeR * 0.8;
      const mx = W / 2 + Math.cos(a + t * 0.3) * (1 - conv) * edgeR * 0.5;
      const my = H / 2 + Math.sin(a + t * 0.3) * (1 - conv) * edgeR * 0.4 - conv * 30;
      const px = ex + (mx - ex) * conv + Math.sin(t * 2 + i) * 8 * motes;
      const py = ey + (my - ey) * conv + Math.cos(t * 1.7 + i * 2) * 8 * motes - motes * 60;
      const r = 1.5 + (i % 4) * 0.8;
      fctx.fillStyle = `rgba(${Math.round(90 + 120 * motes)},${Math.round(220 - 60 * motes)},${Math.round(255 - 90 * motes)},${0.22 + 0.5 * Math.max(1 - motes, motes * 0.7)})`;
      fctx.beginPath();
      fctx.arc(px, py, r, 0, TAU);
      fctx.fill();
    }
    if (raw < 1) raf = requestAnimationFrame(paint);
    else finish();
  };

  const finish = (): void => {
    if (finished) return;
    finished = true;
    cancelAnimationFrame(raf);
    opts.audio?.uiClick();
    host.style.transition = 'opacity 200ms ease';
    host.style.opacity = '0';
    window.setTimeout(() => {
      host.remove();
      if (from) from.remove();
      to.classList.remove('wcine-dest-el');
      opts.onDone();
    }, 210);
  };

  const skip = (): void => {
    if (finished) return;
    if (from) {
      from.style.transition = 'none';
      from.style.transform = 'translate3d(0,-106%,0)';
      from.style.filter = 'brightness(0.5)';
    }
    finish();
  };

  host.addEventListener('click', skip);
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') skip();
  };
  window.addEventListener('keydown', onKey);

  raf = requestAnimationFrame(paint);
  return {
    el: host,
    skip,
    dispose: () => {
      if (finished) return;
      finished = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKey);
      host.remove();
      // leave the destination in place — it is the new current screen
      to.classList.remove('wcine-dest-el');
      opts.onDone();
    },
  };
}

// ==========================================================================
//  DEPLOY cinematic — ZERO CURRENT stage launch (~3.2s, skippable)
// ==========================================================================

export function playDeployCinematic(info: CineTitle & { stageNo?: string; region?: string; boss?: string; variant?: string; pal?: StoryPalette; preview?: string }, onDone: () => void, audio?: AudioManager, reduce = false): CineHandle {
  const { host, dest, fx } = mountCine();
  [dest, fx].forEach(sizeCanvas);
  const dctx = dest.getContext('2d')!;
  const fctx = fx.getContext('2d')!;
  const W = window.innerWidth, H = window.innerHeight;
  const t0 = performance.now();
  const DUR = reduce ? 1300 : 3200;
  let raf = 0;
  let finished = false;

  // optional real-map preview: slow push-in keeps visual continuity with the
  // stage-select hero shot; falls back to the procedural region scene
  let previewImg: HTMLImageElement | null = null;
  if (info.preview) {
    const img = new Image();
    img.onload = () => { previewImg = img; };
    img.src = info.preview;
  }
  const drawPreview = (zoom: number): boolean => {
    const img = previewImg;
    if (!img) return false;
    const s = Math.max(W / img.width, H / img.height) * zoom;
    const dw = img.width * s, dh = img.height * s;
    dctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
    return true;
  };

  const txt = document.createElement('div');
  txt.className = 'wcine-deploy';
  const pal = info.pal ?? STORY_PALETTE_DEFAULT;
  txt.style.setProperty('--cine-acc', pal.accent);
  txt.style.setProperty('--cine-acc-glow', pal.accentGlow);
  txt.innerHTML = `
    <div class="wd-kicker">${info.kicker ?? 'ZERO CURRENT'}</div>
    <div class="wd-title">${info.title}</div>
    <div class="wd-sub">${info.sub ?? ''}</div>
    <div class="wd-meta">${[info.stageNo, info.region, info.boss ? `BOSS — ${info.boss}` : ''].filter(Boolean).join(' · ')}</div>
    <div class="wd-start">STAGE START</div>`;
  host.appendChild(txt);

  const paint = (now: number): void => {
    const t = (now - t0) / 1000;
    const p = Math.min(1, (now - t0) / DUR);
    // backdrop: real stage preview pushing in (or region-flavoured fallback)
    const zoom = 1 + p * 0.14;
    if (!drawPreview(zoom)) {
      drawDeployScene(dctx, W, H, t, p * 0.5, info.variant ?? '', pal);
    }
    dctx.fillStyle = `rgba(3,6,14,${0.35 + p * 0.3})`;
    dctx.fillRect(0, 0, W, H);

    // magnetic lines converging to centre (phases 2-3)
    fctx.clearRect(0, 0, W, H);
    const conv = Math.min(1, Math.max(0, (t - 0.55) / 1.1));
    if (conv > 0 && conv < 1) {
      const cx = W / 2, cy = H * 0.46;
      fctx.strokeStyle = `rgba(${pal.accentRgb},${0.5 * (1 - conv * 0.4)})`;
      fctx.lineWidth = 1.4;
      for (let i = 0; i < 26; i++) {
        const a = (i / 26) * TAU;
        const r0 = Math.max(W, H) * (0.75 - conv * 0.62);
        const wob = Math.sin(t * 6 + i * 2.4) * 18 * (1 - conv);
        fctx.beginPath();
        fctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0 * 0.72 + wob);
        fctx.lineTo(cx + Math.cos(a + 0.5) * r0 * 0.55, cy + Math.sin(a + 0.5) * r0 * 0.4 - wob);
        fctx.stroke();
      }
      // core glow
      const cg = fctx.createRadialGradient(cx, cy, 0, cx, cy, 90 + conv * 160);
      cg.addColorStop(0, `rgba(${pal.accentRgb},${0.5 * conv})`);
      cg.addColorStop(1, 'rgba(140,240,255,0)');
      fctx.fillStyle = cg;
      fctx.fillRect(0, 0, W, H);
    }
    // phase gates drive DOM visibility via classes
    txt.classList.toggle('wd-p1', t < 0.55);
    txt.classList.toggle('wd-p2', t >= 0.55 && t < 2.15);
    txt.classList.toggle('wd-p3', t >= 2.15 && t < 2.75);
    txt.classList.toggle('wd-p4', t >= 2.75);
    if (p < 1) {
      raf = requestAnimationFrame(paint);
    } else {
      finish();
    }
  };

  const finish = (): void => {
    if (finished) return;
    finished = true;
    cancelAnimationFrame(raf);
    audio?.uiClick();
    host.style.transition = 'opacity 200ms ease';
    host.style.opacity = '0';
    window.setTimeout(() => {
      host.remove();
      onDone();
    }, 210);
  };
  const skip = (): void => {
    if (finished) return;
    finish();
  };
  host.addEventListener('click', skip);
  const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') skip(); };
  window.addEventListener('keydown', onKey);
  raf = requestAnimationFrame(paint);
  return {
    el: host,
    skip,
    dispose: () => {
      finished = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKey);
      host.remove();
    },
  };
}

// ==========================================================================
//  WILDSHIFT ARRIVAL CARD — short first-entry / return beat (~1.6s)
// ==========================================================================

export function playArrivalCard(info: CineTitle, onDone: () => void, audio?: AudioManager, reduce = false): CineHandle {
  const { host, dest } = mountCine();
  [dest].forEach(sizeCanvas);
  const dctx = dest.getContext('2d')!;
  const W = window.innerWidth, H = window.innerHeight;
  const t0 = performance.now();
  const DUR = reduce ? 650 : 1700;
  let raf = 0;
  let finished = false;

  const card = document.createElement('div');
  card.className = 'wcine-arrive';
  card.innerHTML = `
    <div class="wa-kicker">${info.kicker ?? 'MAGNET BREAK: WILDSHIFT'}</div>
    <div class="wa-title">${info.title}</div>
    <div class="wa-sub">${info.sub ?? ''}</div>`;
  host.appendChild(card);

  const paint = (now: number): void => {
    const t = now / 1000;
    const p = (now - t0) / DUR;
    drawWilds(dctx, W, H, t, Math.min(1, p * 1.4) * 0.4);
    dctx.fillStyle = `rgba(4,12,8,${0.25 + Math.min(0.4, p * 0.5)})`;
    dctx.fillRect(0, 0, W, H);
    card.classList.toggle('wa-in', p > 0.18);
    card.classList.toggle('wa-out', p > 0.82);
    if (p < 1) raf = requestAnimationFrame(paint);
    else finish();
  };
  const finish = (): void => {
    if (finished) return;
    finished = true;
    cancelAnimationFrame(raf);
    audio?.uiClick();
    host.style.transition = 'opacity 260ms ease';
    host.style.opacity = '0';
    window.setTimeout(() => {
      host.remove();
      onDone();
    }, 270);
  };
  const skip = (): void => { if (!finished) finish(); };
  host.addEventListener('click', skip);
  const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') skip(); };
  window.addEventListener('keydown', onKey);
  raf = requestAnimationFrame(paint);
  return {
    el: host,
    skip,
    dispose: () => {
      finished = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKey);
      host.remove();
    },
  };
}

// ==========================================================================
//  WILDSHIFT HUB HERO — ambient animated VAELORA landscape (menu backdrop)
// ==========================================================================

export class WildsHero {
  private canvas: HTMLCanvasElement;
  private ctx: Ctx;
  private raf = 0;
  private t0 = performance.now();
  private running = false;
  private animated: boolean;

  constructor(canvas: HTMLCanvasElement, animated = true) {
    this.canvas = canvas;
    this.animated = animated;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.fit = this.fit.bind(this);
    this.fit();
    window.addEventListener('resize', this.fit);
    this.stop = this.stop.bind(this);
  }

  private fit(): void {
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const r = this.canvas.getBoundingClientRect();
    const w = Math.max(2, Math.round(r.width * dpr));
    const h = Math.max(2, Math.round(r.height * dpr));
    if (this.canvas.width === w && this.canvas.height === h) return;
    this.canvas.width = w;
    this.canvas.height = h;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  start(): void {
    if (this.running) return;
    if (!this.animated) {
      // reduce-motion: paint a single still frame, no loop
      this.fit();
      const r = this.canvas.getBoundingClientRect();
      if (r.width >= 2 && r.height >= 2) {
        drawWilds(this.ctx, r.width, r.height, 8, 0);
      }
      return;
    }
    this.running = true;
    const loop = (): void => {
      if (!this.running) return;
      const r = this.canvas.getBoundingClientRect();
      if (!this.canvas.isConnected) {
        this.running = false;
        return;
      }
      if (r.width < 2 || r.height < 2) {
        // hidden / not laid out yet — retry next frame instead of dying
        this.raf = requestAnimationFrame(loop);
        return;
      }
      this.fit();
      drawWilds(this.ctx, r.width, r.height, (performance.now() - this.t0) / 1000, 0);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.fit);
  }
}

// ==========================================================================
//  ZERO CURRENT HUB HERO — animated region backdrop behind the campaign menu
// ==========================================================================

/** Ambient animated backdrop for the ZERO CURRENT hub (region-flavoured). */
export class StoryHero {
  private canvas: HTMLCanvasElement;
  private ctx: Ctx;
  private raf = 0;
  private t0 = performance.now();
  private running = false;
  private animated: boolean;
  private region: string;
  private pal: StoryPalette;
  private fit: () => void;
  private stopFn: () => void;

  constructor(canvas: HTMLCanvasElement, region: string, pal: StoryPalette, animated = true) {
    this.canvas = canvas;
    this.region = region;
    this.pal = pal;
    this.animated = animated;
    this.ctx = canvas.getContext('2d')!;
    this.fit = (): void => {
      const dpr = Math.min(1.5, window.devicePixelRatio || 1);
      const r = this.canvas.getBoundingClientRect();
      const w = Math.max(2, Math.round(r.width * dpr));
      const h = Math.max(2, Math.round(r.height * dpr));
      if (this.canvas.width === w && this.canvas.height === h) return;
      this.canvas.width = w;
      this.canvas.height = h;
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    this.fit();
    window.addEventListener('resize', this.fit);
    this.stopFn = (): void => {
      this.running = false;
      cancelAnimationFrame(this.raf);
      window.removeEventListener('resize', this.fit);
    };
  }

  start(): void {
    if (this.running) return;
    if (!this.animated) {
      this.fit();
      const r = this.canvas.getBoundingClientRect();
      if (r.width >= 2 && r.height >= 2) {
        drawDeployScene(this.ctx, r.width, r.height, 8, 0, this.region, this.pal);
      }
      return;
    }
    this.running = true;
    const loop = (): void => {
      if (!this.running) return;
      const r = this.canvas.getBoundingClientRect();
      if (!this.canvas.isConnected) {
        this.running = false;
        return;
      }
      if (r.width < 2 || r.height < 2) {
        this.raf = requestAnimationFrame(loop);
        return;
      }
      this.fit();
      drawDeployScene(this.ctx, r.width, r.height, (performance.now() - this.t0) / 1000, 0, this.region, this.pal);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    this.stopFn();
  }
}

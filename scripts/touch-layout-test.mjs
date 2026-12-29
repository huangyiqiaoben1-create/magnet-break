// Touch-controls layout + input-ownership test for MAGNET BREAK.
// Launches a real match with touchMode forced ON, then for every preset /
// handedness / viewport size measures the actual DOM rects of every touch
// button and asserts: inside viewport, no overlaps, min touch target size.
// Also verifies pointer ownership: FIRE/JUMP drags must NOT move the camera,
// while look-layer drags must.
// Usage: node scripts/touch-layout-test.mjs   (requires `npm run build` first)
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { launchMatchUI, uiSleep } from './lib/ui-flow.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-output');
mkdirSync(OUT, { recursive: true });
const PORT = 4191;
const URL = `http://localhost:${PORT}/`;
const BROWSERS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];
const exe = BROWSERS.find((p) => existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn(process.execPath, [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', String(PORT), '--strictPort'], {
  cwd: ROOT,
  stdio: ['ignore', 'pipe', 'pipe'],
});
let ready = false;
server.stdout.on('data', (d) => {
  if (String(d).includes(String(PORT))) ready = true;
});
for (let i = 0; i < 80 && !ready; i++) await sleep(250);
await sleep(500);

const browser = await puppeteer.launch({
  executablePath: exe,
  headless: 'new',
  args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--mute-audio', '--no-sandbox'],
  defaultViewport: { width: 844, height: 390, hasTouch: true, isMobile: true },
});
const page = await browser.newPage();
await page.evaluateOnNewDocument(() => {
  try {
    if (!localStorage.getItem('mb_settings_v1')) {
      localStorage.setItem('mb_settings_v1', JSON.stringify({ __v: 2, language: 'en', touchMode: 'on', touchPreset: 'two-thumb' }));
    }
  } catch {}
});
page.on('pageerror', (e) => console.log('  PAGEERROR', e.message));

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) {
    pass++;
    console.log(`  PASS ${name}`);
  } else {
    fail++;
    console.log(`  FAIL ${name} ${detail}`);
  }
};

await page.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
await sleep(800);
await launchMatchUI(page, null, null, { finalWait: 900 });
await sleep(600);

const hasTouch = await page.evaluate(() => !!window.__game?.touch);
check('touch controls exist in match (touchMode=on)', hasTouch);
if (!hasTouch) {
  console.log('ABORT: no touch instance');
  await browser.close();
  server.kill();
  process.exit(1);
}

// ---- layout sweep -------------------------------------------------------
const VIEWPORTS = [
  { w: 844, h: 390, name: 'iPhone-landscape' },
  { w: 740, h: 360, name: 'small-android' },
  { w: 926, h: 428, name: 'large-android' },
  { w: 667, h: 375, name: 'iphone-se' },
  { w: 1024, h: 600, name: 'tablet' },
];
const PRESETS = ['two-thumb', 'three-finger', 'claw'];
const HANDS = ['right', 'left'];

const measure = () =>
  page.evaluate(() => {
    const g = window.__game;
    g.touch.setVisible(true);
    const root = g.touch.root ?? document.querySelector('.touch-controls');
    const btns = [...root.querySelectorAll('.tc-btn')].map((b) => {
      const r = b.getBoundingClientRect();
      const cs = getComputedStyle(b);
      return { action: b.dataset.action ?? '?', x: r.left, y: r.top, w: r.width, h: r.height, display: cs.display };
    });
    const stick = root.querySelector('.tc-stick-base')?.getBoundingClientRect();
    return {
      w: window.innerWidth,
      h: window.innerHeight,
      btns: btns.filter((b) => b.display !== 'none'),
      stick: stick ? { x: stick.left, y: stick.top, w: stick.width, h: stick.height } : null,
    };
  });

for (const vp of VIEWPORTS) {
  await page.setViewport({ width: vp.w, height: vp.h, hasTouch: true, isMobile: true });
  await sleep(350);
  for (const preset of PRESETS) {
    for (const hand of HANDS) {
      await page.evaluate(
        (p, hd) => {
          const s = window.__game.settings.data;
          s.touchPreset = p;
          s.handedness = hd;
          s.touchLayout = undefined;
          delete s.touchLayout;
          window.__game.touch.applySettings(s);
        },
        preset,
        hand,
      );
      await sleep(120);
      const m = await measure();
      const tag = `${vp.name}/${preset}/${hand}`;
      // containment
      let out = [];
      for (const b of m.btns) {
        if (b.x < -1 || b.y < -1 || b.x + b.w > m.w + 1 || b.y + b.h > m.h + 1) out.push(`${b.action}@${Math.round(b.x)},${Math.round(b.y)}`);
      }
      check(`${tag}: all buttons inside viewport`, out.length === 0, out.join(' '));
      // min size
      const small = m.btns.filter((b) => Math.min(b.w, b.h) < 38);
      check(`${tag}: min button size >= 38px`, small.length === 0, small.map((b) => `${b.action}:${Math.round(b.w)}x${Math.round(b.h)}`).join(' '));
      // overlap: fail if intersection area > 12% of the smaller button
      let overlaps = [];
      for (let i = 0; i < m.btns.length; i++) {
        for (let j = i + 1; j < m.btns.length; j++) {
          const a = m.btns[i];
          const b = m.btns[j];
          const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
          const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
          const inter = ix * iy;
          const minArea = Math.min(a.w * a.h, b.w * b.h);
          if (inter > minArea * 0.12) overlaps.push(`${a.action}x${b.action}=${Math.round((inter / minArea) * 100)}%`);
        }
      }
      check(`${tag}: no button overlaps >12%`, overlaps.length === 0, overlaps.slice(0, 4).join(' '));
      // stick inside viewport
      if (m.stick) {
        const sOk = m.stick.x >= -1 && m.stick.y >= -1 && m.stick.x + m.stick.w <= m.w + 1 && m.stick.y + m.stick.h <= m.h + 1;
        check(`${tag}: move stick inside viewport`, sOk, JSON.stringify(m.stick));
      }
    }
  }
}

// ---- input ownership -----------------------------------------------------
await page.setViewport({ width: 844, height: 390, hasTouch: true, isMobile: true });
await sleep(250);
await page.evaluate(() => {
  const s = window.__game.settings.data;
  s.touchPreset = 'two-thumb';
  s.handedness = 'right';
  delete s.touchLayout;
  window.__game.touch.applySettings(s);
  window.__game.touch.setVisible(true);
});
await sleep(120);

const ownership = await page.evaluate(async () => {
  const g = window.__game;
  const fire = document.querySelector('.tc-fire');
  const fr = fire.getBoundingClientRect();
  const cx = fr.left + fr.width / 2;
  const cy = fr.top + fr.height / 2;
  const ev = (type, x, y, id) =>
    new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, clientX: x, clientY: y, isPrimary: id === 1 });
  const v = g.input.virtual;
  v.lookX = 0;
  v.lookY = 0;
  v.actions.clear();
  // drag on FIRE — must fire but NOT look
  fire.dispatchEvent(ev('pointerdown', cx, cy, 7));
  window.dispatchEvent(ev('pointermove', cx + 60, cy + 30, 7));
  window.dispatchEvent(ev('pointermove', cx + 120, cy + 60, 7));
  const fired = v.actions.has('fire');
  const lookAfterFire = { x: v.lookX, y: v.lookY };
  window.dispatchEvent(ev('pointerup', cx + 120, cy + 60, 7));
  // drag on look layer — must look
  const look = document.querySelector('.tc-look-layer');
  const lr = look.getBoundingClientRect();
  const lx = lr.left + lr.width * 0.5;
  const ly = lr.top + lr.height * 0.4;
  look.dispatchEvent(ev('pointerdown', lx, ly, 8));
  window.dispatchEvent(ev('pointermove', lx + 80, ly + 40, 8));
  window.dispatchEvent(ev('pointermove', lx + 160, ly + 80, 8));
  const lookAfterDrag = { x: v.lookX, y: v.lookY };
  window.dispatchEvent(ev('pointerup', lx + 160, ly + 80, 8));
  // stick drag — must move
  const zone = document.querySelector('.tc-stick-zone');
  const zr = zone.getBoundingClientRect();
  const sx = zr.left + zr.width * 0.5;
  const sy = zr.top + zr.height * 0.5;
  zone.dispatchEvent(ev('pointerdown', sx, sy, 9));
  window.dispatchEvent(ev('pointermove', sx + 40, sy - 40, 9));
  const move = { x: v.moveX, y: v.moveY };
  window.dispatchEvent(ev('pointerup', sx + 40, sy - 40, 9));
  const moveAfter = { x: v.moveX, y: v.moveY };
  return { fired, lookAfterFire, lookAfterDrag, move, moveAfter };
});

check('FIRE pointerdown registers fire action', ownership.fired);
check('FIRE drag produces no camera look', Math.abs(ownership.lookAfterFire.x) < 0.001 && Math.abs(ownership.lookAfterFire.y) < 0.001, JSON.stringify(ownership.lookAfterFire));
check('look-layer drag produces camera look', Math.abs(ownership.lookAfterDrag.x) > 1 && ownership.lookAfterDrag.y > 0, JSON.stringify(ownership.lookAfterDrag));
check('stick drag produces move vector', ownership.move.x > 0.2 && ownership.move.y > 0.2, JSON.stringify(ownership.move));
check('stick release zeroes move vector', ownership.moveAfter.x === 0 && ownership.moveAfter.y === 0, JSON.stringify(ownership.moveAfter));

// ---- fire stick mode ------------------------------------------------------
const fs = await page.evaluate(async () => {
  const g = window.__game;
  g.settings.data.touchFireStick = true;
  g.touch.applySettings(g.settings.data);
  const fire = document.querySelector('.tc-fire');
  const fr = fire.getBoundingClientRect();
  const cx = fr.left + fr.width / 2;
  const cy = fr.top + fr.height / 2;
  const ev = (type, x, y, id) => new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, clientX: x, clientY: y });
  const v = g.input.virtual;
  v.lookX = 0;
  v.lookY = 0;
  fire.dispatchEvent(ev('pointerdown', cx, cy, 11));
  window.dispatchEvent(ev('pointermove', cx + 50, cy + 20, 11));
  const look = { x: v.lookX, y: v.lookY };
  const knob = fire.querySelector('.tc-fire-knob');
  window.dispatchEvent(ev('pointerup', cx + 50, cy + 20, 11));
  return { look, knobTransform: knob ? knob.style.transform : null, cls: fire.className };
});
check('fire-stick: drag aims camera', Math.abs(fs.look.x) > 1, JSON.stringify(fs.look));
check('fire-stick: knob follows drag', !!fs.knobTransform && fs.knobTransform !== 'translate(0px, 0px)', fs.knobTransform);
check('fire-stick: button has tc-fire-stick class', fs.cls.includes('tc-fire-stick'), fs.cls);

// ---- layout editor smoke ---------------------------------------------------
const ed = await page.evaluate(async () => {
  const g = window.__game;
  let saved = false;
  g.touch.openEditor({ onSave: () => { saved = true; } });
  await new Promise((r) => setTimeout(r, 120));
  const overlay = document.querySelector('.tc-editor');
  const clone = document.querySelector('.tc-editor-clone');
  const nCloneBtns = clone ? clone.querySelectorAll('.tc-btn').length : 0;
  const fire = clone?.querySelector('.tc-fire');
  const fr = fire.getBoundingClientRect();
  const ev = (t, x, y, id) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: id, clientX: x, clientY: y });
  fire.dispatchEvent(ev('pointerdown', fr.left + fr.width / 2, fr.top + fr.height / 2, 21));
  window.dispatchEvent(ev('pointermove', fr.left + fr.width / 2 + 80, fr.top + fr.height / 2 + 40, 21));
  window.dispatchEvent(ev('pointerup', fr.left + fr.width / 2 + 80, fr.top + fr.height / 2 + 40, 21));
  await new Promise((r) => setTimeout(r, 60));
  const movedLeft = fire.style.left;
  const btn = (t) => [...document.querySelectorAll('.tc-editor-panel button')].find((b) => b.textContent === t);
  btn('UNDO')?.click();
  await new Promise((r) => setTimeout(r, 60));
  const undoneLeft = fire.style.left;
  // second drag on JUMP (undo reverted FIRE) so SAVE has an override to persist
  const jump = clone?.querySelector('.tc-jump');
  const jr = jump.getBoundingClientRect();
  jump.dispatchEvent(ev('pointerdown', jr.left + jr.width / 2, jr.top + jr.height / 2, 22));
  window.dispatchEvent(ev('pointermove', jr.left + jr.width / 2 - 60, jr.top + jr.height / 2 - 30, 22));
  window.dispatchEvent(ev('pointerup', jr.left + jr.width / 2 - 60, jr.top + jr.height / 2 - 30, 22));
  await new Promise((r) => setTimeout(r, 60));
  btn('SAVE')?.click();
  await new Promise((r) => setTimeout(r, 80));
  return { overlay: !!overlay, nCloneBtns, movedLeft, undoneLeft, saved, overlayGone: !document.querySelector('.tc-editor'), layoutJump: g.settings.data.touchLayout?.jump ?? null, layoutFire: g.settings.data.touchLayout?.fire ?? null };
});
check('editor opens with cloned buttons', ed.overlay && ed.nCloneBtns === 15, JSON.stringify(ed));
check('editor drag repositions button', !!ed.movedLeft, ed.movedLeft);
check('editor undo restores position', ed.undoneLeft !== ed.movedLeft, `${ed.undoneLeft} vs ${ed.movedLeft}`);
check('editor save persists + closes', ed.saved && ed.overlayGone, `saved=${ed.saved} gone=${ed.overlayGone}`);
check('editor save writes touchLayout override', !!ed.layoutJump && !ed.layoutFire, JSON.stringify({ jump: ed.layoutJump, fire: ed.layoutFire }));

console.log(`\n${pass} passed, ${fail} failed`);
await browser.close();
server.kill();
process.exit(fail ? 1 : 0);

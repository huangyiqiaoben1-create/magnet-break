// Stability probe: boots a match at HIGH quality (N8AO on), verifies the
// N8AO pass is bound to the live scene, captures frames, and scans them for
// large interior dark blobs (the reported "black circle" artifact).
// Usage: node scripts/_stab-shot.mjs   (requires `npm run build` first)
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-output');
mkdirSync(OUT, { recursive: true });
const PORT = 4196;
const URL = `http://localhost:${PORT}/`;
const BROWSERS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];
const exe = BROWSERS.find((p) => existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn(process.execPath, [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', String(PORT), '--strictPort'], {
  cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
});
let ready = false;
server.stdout.on('data', (d) => { if (String(d).includes(String(PORT))) ready = true; });
for (let i = 0; i < 80 && !ready; i++) await sleep(250);
await sleep(500);

const browser = await puppeteer.launch({
  executablePath: exe,
  headless: 'new',
  args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=d3d11', '--mute-audio', '--no-sandbox', '--window-size=1280,720'],
  defaultViewport: { width: 1280, height: 720 },
});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => { errors.push(e.message); console.log('PAGEERROR', e.message); });
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

await page.evaluateOnNewDocument(() => { try { if (!localStorage.getItem('mb_settings_v1')) localStorage.setItem('mb_settings_v1', JSON.stringify({ __v: 2, language: 'en' })); } catch {} });
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__magnetBreak && window.__magnetBreak.mode === 'menu', { timeout: 30000 });
await sleep(800);

await page.evaluate(() => {
  const g = window.__magnetBreak;
  g.settings.data.quality = 'high';
  g.applySettings();
});
await sleep(400);

await page.evaluate(() => {
  window.__magnetBreak.startMatch({
    mode: 'free',
    map: 'skyline',
    weapon: 'vector',
    secondary: 'gauntlets',
    ability: 'overload',
    difficulty: 'normal',
    name: 'TESTER',
    aimAssist: false,
    primaryColor: '#2fe6ff',
    secondaryColor: '#ff5f5f',
  });
});
await page.waitForFunction(() => window.__magnetBreak.match && !window.__magnetBreak.match.finished, { timeout: 30000 });
await sleep(4000);

// verify N8AO pass is bound to the LIVE match scene (regression check for the black-circle fix)
const bind = await page.evaluate(() => {
  const g = window.__magnetBreak;
  const passes = g.renderer.composer.passes;
  const n8 = passes.find((p) => p.scene !== undefined && p.configuration);
  return {
    found: !!n8,
    boundToMatchScene: n8 ? n8.scene === g.match.scene : null,
    cameraIsGameCam: n8 ? n8.camera === g.camera : null,
  };
});
console.log('n8ao binding:', JSON.stringify(bind));

const shot = async (name) => {
  const buf = await page.screenshot({ encoding: 'base64' });
  const file = path.join(OUT, name);
  const { writeFileSync } = await import('node:fs');
  writeFileSync(file, Buffer.from(buf, 'base64'));
  // decode + scan inside the page for large interior near-black blobs
  const blobs = await page.evaluate(async (b64) => {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = 'data:image/png;base64,' + b64; });
    const w = 320, h = 180;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    const dark = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2];
      dark[i] = (r + g + b) / 3 < 14 ? 1 : 0; // near-black
    }
    // flood fill from borders to mark "edge-connected" dark (vignette/letterbox)
    const edge = new Uint8Array(w * h);
    const stack = [];
    for (let x = 0; x < w; x++) { stack.push(x, (h - 1) * w + x); }
    for (let y = 0; y < h; y++) { stack.push(y * w, y * w + w - 1); }
    while (stack.length) {
      const i = stack.pop();
      if (i < 0 || i >= w * h || !dark[i] || edge[i]) continue;
      edge[i] = 1;
      const x = i % w, y = (i / w) | 0;
      if (x > 0) stack.push(i - 1);
      if (x < w - 1) stack.push(i + 1);
      if (y > 0) stack.push(i - w);
      if (y < h - 1) stack.push(i + w);
    }
    // find interior dark components (not edge-connected)
    const seen = new Uint8Array(w * h);
    const blobs = [];
    for (let i = 0; i < w * h; i++) {
      if (!dark[i] || edge[i] || seen[i]) continue;
      let size = 0, minx = w, maxx = 0, miny = h, maxy = 0;
      const st = [i]; seen[i] = 1;
      while (st.length) {
        const j = st.pop(); size++;
        const x = j % w, y = (j / w) | 0;
        if (x < minx) minx = x; if (x > maxx) maxx = x;
        if (y < miny) miny = y; if (y > maxy) maxy = y;
        const nb = [j - 1, j + 1, j - w, j + w];
        for (const k of nb) {
          if (k < 0 || k >= w * h) continue;
          const kx = k % w;
          if (Math.abs(kx - x) > 1) continue; // wrap guard
          if (dark[k] && !edge[k] && !seen[k]) { seen[k] = 1; st.push(k); }
        }
      }
      if (size > 60) blobs.push({ size, box: [minx, miny, maxx, maxy] });
    }
    blobs.sort((a, b) => b.size - a.size);
    return blobs.slice(0, 5);
  }, buf);
  console.log(name, 'dark interior blobs:', JSON.stringify(blobs));
};

await shot('stab-1.png');
// causality check: re-break the N8AO binding to the menu scene (the old bug)
// and confirm the scanner actually detects the artifact it caused.
await page.evaluate(() => {
  const g = window.__magnetBreak;
  const n8 = g.renderer.composer.passes.find((p) => p.scene !== undefined && p.configuration);
  if (n8) n8.scene = g.menuScene;
});
await sleep(600);
await shot('stab-broken.png');
// restore the correct binding
await page.evaluate(() => {
  const g = window.__magnetBreak;
  const n8 = g.renderer.composer.passes.find((p) => p.scene !== undefined && p.configuration);
  if (n8) n8.scene = g.match.scene;
});
await sleep(600);
await shot('stab-fixed.png');
await page.evaluate(() => { const m = window.__magnetBreak.match; if (m?.cameraCtrl) { m.cameraCtrl.yaw += 1.4; m.cameraCtrl.pitch = -0.2; } });
await sleep(700);
await shot('stab-2.png');
await page.evaluate(() => { const m = window.__magnetBreak.match; if (m?.cameraCtrl) { m.cameraCtrl.yaw += 1.8; m.cameraCtrl.pitch = -0.55; } });
await sleep(700);
await shot('stab-3.png');
// fire a burst via the virtual input to sanity-check the flash path
await page.evaluate(() => window.__magnetBreak.input.virtual.actions.add('fire'));
await sleep(1000);
await page.evaluate(() => window.__magnetBreak.input.virtual.actions.delete('fire'));
await shot('stab-4-fire.png');
console.log('errors:', errors.length ? errors.slice(0, 10) : 'none');
console.log('saved stab-*.png to', OUT);
await browser.close();
server.kill();
process.exit(0);

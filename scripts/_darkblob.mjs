// Dark-blob hunt: for each suspect map, launch a HIGH-quality match, sweep the
// camera, screenshot, and scan for large interior regions much darker than the
// scene (the reported "black circle" in the background).
// Usage: node scripts/_darkblob.mjs   (requires `npm run build` first)
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-output');
mkdirSync(OUT, { recursive: true });
const PORT = 4197;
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
await sleep(600);
await page.evaluate(() => { const g = window.__magnetBreak; g.settings.data.quality = 'high'; g.applySettings(); });

// in-page scanner: find interior connected components darker than `thr` luma
const SCAN = `async (b64, thr, minSize) => {
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = 'data:image/png;base64,' + b64; });
  const w = 320, h = 180;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const dark = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const l = (d[i*4] * 0.299 + d[i*4+1] * 0.587 + d[i*4+2] * 0.114);
    dark[i] = l < thr ? 1 : 0;
  }
  const edge = new Uint8Array(w * h), stack = [];
  for (let x = 0; x < w; x++) { stack.push(x, (h-1)*w+x); }
  for (let y = 0; y < h; y++) { stack.push(y*w, y*w+w-1); }
  while (stack.length) {
    const i = stack.pop();
    if (i < 0 || i >= w*h || !dark[i] || edge[i]) continue;
    edge[i] = 1;
    const x = i % w, y = (i / w) | 0;
    if (x > 0) stack.push(i-1); if (x < w-1) stack.push(i+1);
    if (y > 0) stack.push(i-w); if (y < h-1) stack.push(i+w);
  }
  const seen = new Uint8Array(w * h), blobs = [];
  for (let i = 0; i < w * h; i++) {
    if (!dark[i] || edge[i] || seen[i]) continue;
    let size = 0, minx = w, maxx = 0, miny = h, maxy = 0;
    const st = [i]; seen[i] = 1;
    while (st.length) {
      const j = st.pop(); size++;
      const x = j % w, y = (j / w) | 0;
      if (x < minx) minx = x; if (x > maxx) maxx = x;
      if (y < miny) miny = y; if (y > maxy) maxy = y;
      for (const k of [j-1, j+1, j-w, j+w]) {
        if (k < 0 || k >= w*h) continue;
        if (Math.abs((k % w) - x) > 1) continue;
        if (dark[k] && !edge[k] && !seen[k]) { seen[k] = 1; st.push(k); }
      }
    }
    if (size >= minSize) blobs.push({ size, box: [minx, miny, maxx, maxy] });
  }
  blobs.sort((a, b) => b.size - a.size);
  return blobs.slice(0, 4);
}`;

const scanShot = async (name, thr = 42, minSize = 120) => {
  const buf = await page.screenshot({ encoding: 'base64' });
  writeFileSync(path.join(OUT, name + '.png'), Buffer.from(buf, 'base64'));
  const blobs = await page.evaluate(`(${SCAN})(${JSON.stringify(buf)}, ${thr}, ${minSize})`);
  console.log(`  ${name}:`, JSON.stringify(blobs));
  return blobs;
};

const MAPS = ['skyline', 'summit', 'monolith', 'helios', 'ocean', 'reactor'];
for (const map of MAPS) {
  console.log('map:', map);
  await page.evaluate(() => window.__magnetBreak.toTitle?.());
  await sleep(400);
  await page.evaluate((mapId) => {
    window.__magnetBreak.startMatch({
      mode: 'free', map: mapId, weapon: 'vector', secondary: 'gauntlets',
      ability: 'overload', difficulty: 'normal', name: 'T', aimAssist: false,
      primaryColor: '#2fe6ff', secondaryColor: '#ff5f5f',
    });
  }, map);
  try {
    await page.waitForFunction(() => window.__magnetBreak.match && !window.__magnetBreak.match.finished, { timeout: 25000 });
  } catch { console.log('  launch timeout, skipping'); continue; }
  await sleep(4500);
  // look level, then up at the sky, then down at the horizon
  for (const [yaw, pitch, tag] of [[0, -0.1, 'level'], [0.8, 0.55, 'up'], [2.2, -0.05, 'horizon'], [4.0, 0.3, 'sky2']]) {
    await page.evaluate(([y, p]) => {
      const m = window.__magnetBreak.match;
      if (m?.cameraCtrl) { m.cameraCtrl.yaw = y; m.cameraCtrl.pitch = p; }
    }, [yaw, pitch]);
    await sleep(450);
    await scanShot(`${map}-${tag}`, 42, 120);
  }
}
console.log('errors:', errors.length ? errors.slice(0, 10) : 'none');
await browser.close();
server.kill();
process.exit(0);

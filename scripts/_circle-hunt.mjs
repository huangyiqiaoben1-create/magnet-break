// Center-circle hunt v2: first-person match screenshot -> ASCII luminance map
// of the center region + radial dark-ring detection.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { launchMatchUI } from './lib/ui-flow.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-output');
mkdirSync(OUT, { recursive: true });
const PORT = 4411;
const URL = `http://localhost:${PORT}/`;
const BROWSERS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];
const exe = BROWSERS.find((p) => existsSync(p));
if (!exe) throw new Error('No browser');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn(process.execPath, [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
for (let i = 0; i < 80; i++) { try { const r = await fetch(URL); if (r.ok) break; } catch {} await sleep(250); }
await sleep(800);

const browser = await puppeteer.launch({ executablePath: exe, headless: 'new', args: ['--window-size=1280,720', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
await page.evaluateOnNewDocument(() => {
  try { if (!localStorage.getItem('mb_settings_v1')) localStorage.setItem('mb_settings_v1', JSON.stringify({ __v: 2, language: 'en', quality: 'high' })); } catch {}
});
await page.setViewport({ width: 1280, height: 720 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(URL, { waitUntil: 'networkidle0', timeout: 30000 });
await sleep(3000);

await launchMatchUI(page, 'FREE MAGNET', 'SKYLINE', { finalWait: 2000 });
await sleep(3000);

// ensure first person, level view
await page.evaluate(() => {
  const m = window.__magnetBreak.match;
  if (m?.cameraCtrl) { m.cameraCtrl.setView('first'); m.cameraCtrl.yaw = 0; m.cameraCtrl.pitch = 0; }
});
await sleep(800);

const buf = await page.screenshot({ encoding: 'base64' });
writeFileSync(path.join(OUT, 'circle-fp.png'), Buffer.from(buf, 'base64'));

// in-page analysis: ASCII luminance of center 60%, plus radial profile
const res = await page.evaluate(async (b64) => {
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = 'data:image/png;base64,' + b64; });
  const W = 160, H = 90;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0, W, H);
  const d = ctx.getImageData(0, 0, W, H).data;
  const lum = (x, y) => { const i = (y * W + x) * 4; return (d[i] * 0.299 + d[i+1] * 0.587 + d[i+2] * 0.114) | 0; };
  // ASCII art: center crop x:[40,120] y:[15,75]
  const chars = ' .:-=+*#%@';
  const lines = [];
  for (let y = 10; y < 80; y += 2) {
    let line = '';
    for (let x = 30; x < 130; x += 1) {
      const l = lum(x, y);
      line += chars[Math.min(9, Math.floor(l / 26))];
    }
    lines.push(line);
  }
  // radial profile: mean luminance in rings around center (80,45)
  const rings = [];
  for (let r = 2; r <= 40; r += 3) {
    let s = 0, n = 0;
    for (let a = 0; a < 360; a += 10) {
      const x = Math.round(80 + Math.cos(a * Math.PI / 180) * r);
      const y = Math.round(45 + Math.sin(a * Math.PI / 180) * r * 0.56); // account for char aspect? no - use square px
      const yy = Math.round(45 + Math.sin(a * Math.PI / 180) * r);
      s += lum(x, yy); n++;
    }
    rings.push({ r, mean: Math.round(s / n) });
  }
  return { ascii: lines.join('\n'), rings };
}, buf);

console.log(res.ascii);
console.log('RINGS', JSON.stringify(res.rings));
console.log('errors:', errors.length, errors.slice(0, 3).join('|'));
await browser.close();
server.kill();
process.exit(0);

// BATTLE ROYALE map screenshot probe — boots a local BR match and captures
// frames (descent + landed overview) for visual sanity checks.
// Usage: node scripts/br-shot.mjs   (requires `npm run build` first)
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-output');
mkdirSync(OUT, { recursive: true });
const PORT = 4195;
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

await page.evaluateOnNewDocument(() => { try { if (!localStorage.getItem('mb_settings_v1')) localStorage.setItem('mb_settings_v1', JSON.stringify({ __v: 2, language: 'en' })); } catch {} });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));

await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__magnetBreak && window.__magnetBreak.mode === 'menu', { timeout: 30000 });
await sleep(600);
await page.evaluate(() => {
  window.__magnetBreak.startMatch({
    mode: 'battleroyale',
    map: 'battleroyale',
    weapon: 'vector',
    secondary: 'gauntlets',
    ability: 'overload',
    difficulty: 'normal',
    name: 'TESTER',
    aimAssist: false,
    primaryColor: '#2fe6ff',
    secondaryColor: '#ff5f5f',
    battle: { maxPlayers: 29 },
  });
});
await page.waitForFunction(() => window.__magnetBreak.match && !window.__magnetBreak.match.finished, { timeout: 30000 });
await sleep(2500);
await page.screenshot({ path: path.join(OUT, 'br-descent.png') });
// land everyone instantly and pull the camera up for an overview
await page.evaluate(() => {
  const m = window.__magnetBreak.match;
  m.countdown = 0;
  for (const d of m.mode.drops.values()) { d.t = 0.999; d.dur = 0.01; }
});
await page.waitForFunction(() => {
  const p = window.__magnetBreak.match?.local;
  return !!p && p.position.y < 80;
}, { timeout: 20000, polling: 250 });
await sleep(1200);
await page.evaluate(() => {
  const m = window.__magnetBreak.match;
  m.cameraCtrl.yaw = 0.8;
  m.cameraCtrl.pitch = -0.9;
});
await sleep(800);
await page.screenshot({ path: path.join(OUT, 'br-overview.png') });
console.log('saved', path.join(OUT, 'br-descent.png'), path.join(OUT, 'br-overview.png'));
await browser.close();
server.kill();
process.exit(0);

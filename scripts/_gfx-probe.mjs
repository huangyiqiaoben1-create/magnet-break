// GFX probe: verify photo-HDRI env swap, N8AO enable on high, no shader errors.
import { spawn } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { launchMatchUI } from './lib/ui-flow.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-output');
mkdirSync(OUT, { recursive: true });
const PORT = 4397;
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

const browser = await puppeteer.launch({ executablePath: exe, headless: 'new', args: ['--window-size=1280,720'] });
const page = await browser.newPage();
await page.evaluateOnNewDocument(() => {
  try {
    if (!localStorage.getItem('mb_settings_v1')) localStorage.setItem('mb_settings_v1', JSON.stringify({ __v: 2, language: 'en', quality: 'high' }));
  } catch {}
});
await page.setViewport({ width: 1280, height: 720 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warn') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(String(e)));

await page.goto(URL, { waitUntil: 'networkidle0', timeout: 30000 });
await sleep(3000);

const boot = await page.evaluate(() => {
  const g = window.__magnetBreak;
  const r = g.renderer;
  return {
    quality: g.settings.data.quality,
    envUuid: r.scene.environment?.uuid ?? null,
    envIsHdri: !!r.scene.environment?.userData?.hdri,
    envIntensity: r.scene.environmentIntensity,
    n8ao: !!r.n8ao,
    n8aoEnabled: r.n8ao?.enabled ?? null,
  };
});
console.log('BOOT', JSON.stringify(boot));

// HDRI swap check — env uuid should change once the .hdr finishes loading
await sleep(4000);
const after = await page.evaluate(() => {
  const r = window.__magnetBreak.renderer;
  return { envUuid: r.scene.environment?.uuid ?? null, envIsHdri: !!r.scene.environment?.userData?.hdri, envIntensity: r.scene.environmentIntensity };
});
console.log('HDRI', JSON.stringify(after), 'swapped=', boot.envUuid !== after.envUuid);

// boost guarantee: max out every slider — clamps must still hold
const boost = await page.evaluate(() => {
  const g = window.__magnetBreak;
  const s = g.settings.data;
  s.quality = 'boost';
  s.resolutionScale = 1.5;
  s.particles = 1.5;
  s.shadows = true;
  s.bloom = true;
  g.renderer.applySettings(s);
  return {
    dpr: g.renderer.renderer.getPixelRatio(),
    bloom: g.renderer.bloomPass.enabled,
    n8ao: g.renderer.n8ao?.enabled ?? null,
    afterimage: g.renderer.afterimage.enabled,
    envIntensity: g.renderer.scene.environmentIntensity,
    shadows: g.renderer['shadowsOn'],
  };
});
console.log('BOOST', JSON.stringify(boost));

// restore high quality so the match exercises the N8AO-on path
await page.evaluate(() => {
  const g = window.__magnetBreak;
  const s = g.settings.data;
  s.quality = 'high';
  g.renderer.applySettings(s);
});

await launchMatchUI(page, 'FREE MAGNET', 'FIELD GROVE', { finalWait: 1500 });
await sleep(4000); // let N8AO + all passes render real frames
const match = await page.evaluate(() => {
  const g = window.__magnetBreak;
  const m = g.match;
  const r = g.renderer;
  return {
    inMatch: !!m,
    n8aoEnabled: r.n8ao?.enabled ?? null,
    renderPassEnabled: r.renderPass?.enabled ?? null,
    passOrder: r.composer?.passes?.map((p) => p.constructor.name) ?? null,
    sceneEnv: !!m?.scene?.environment,
    sceneEnvIsHdri: !!m?.scene?.environment?.userData?.hdri,
    sceneEnvIntensity: m?.scene?.environmentIntensity ?? null,
  };
});
console.log('MATCH', JSON.stringify(match));

// high-quality screenshot for the "black circle" check
await page.screenshot({ path: path.join(OUT, 'gfx-high-match.png') });
console.log('SHOT gfx-high-match.png');
console.log('ERRORS', errors.length, errors.slice(0, 5).join(' | '));

await browser.close();
server.kill();

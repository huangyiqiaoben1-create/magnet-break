// STAGE CREATOR environment preview probe — opens the editor, dumps scene
// state and samples actual framebuffer pixels (top=sky, bottom=below horizon).
// Usage: node scripts/stage-env-probe.mjs   (requires `npm run build` first)
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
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
  args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--mute-audio', '--no-sandbox', '--window-size=1280,720'],
  defaultViewport: { width: 1280, height: 720 },
});
const page = await browser.newPage();

await page.evaluateOnNewDocument(() => { try { if (!localStorage.getItem('mb_settings_v1')) localStorage.setItem('mb_settings_v1', JSON.stringify({ __v: 2, language: 'en' })); } catch {} });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__magnetBreak && window.__magnetBreak.mode === 'menu', { timeout: 30000 });
await sleep(800);

await page.evaluate(() => window.__magnetBreak.onStageCreator());
await sleep(1500);

// Render one frame synchronously, then read pixels before the buffer is
// composited away (toDataURL must run in the same task as render()).
const sample = () => page.evaluate(() => {
  const ed = window.__magnetBreak.stageEditor;
  ed.render();
  const src = ed.renderer.domElement;
  const c = document.createElement('canvas');
  c.width = src.width; c.height = src.height;
  const ctx = c.getContext('2d');
  ctx.drawImage(src, 0, 0);
  const px = (fx, fy) => {
    const d = ctx.getImageData(Math.floor(c.width * fx), Math.floor(c.height * fy), 1, 1).data;
    return '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('');
  };
  return {
    top: px(0.5, 0.08),
    mid: px(0.5, 0.5),
    bottom: px(0.5, 0.92),
    corner: px(0.08, 0.08),
  };
});

const dump = () => page.evaluate(() => {
  const ed = window.__magnetBreak.stageEditor;
  const s = ed.scene;
  return {
    hasSky: !!ed.sky,
    skyParented: ed.sky ? !!ed.sky.mesh.parent : null,
    uTop: ed.sky ? ed.sky.material.uniforms.uTop.value.getHexString() : null,
    uBottom: ed.sky ? ed.sky.material.uniforms.uBottom.value.getHexString() : null,
    fog: s.fog ? { color: s.fog.color.getHexString(), density: s.fog.density } : null,
    bg: s.background?.getHexString ? s.background.getHexString() : null,
    sceneChildren: s.children.length,
  };
});

console.log('--- initial ---');
console.log(JSON.stringify(await dump()));
console.log('pixels:', JSON.stringify(await sample()));
await page.screenshot({ path: path.join(OUT, 'stage-env-1.png') });

await page.evaluate(() => {
  const ed = window.__magnetBreak.stageEditor;
  ed.writeEnvColor('skyTop', 0xff3344);
  ed.writeEnvColor('skyBottom', 0x33ff88);
  ed.writeEnvColor('fogColor', 0x3344ff);
  ed.rebuildLevel();
});
await sleep(400);
console.log('--- after env change + rebuild ---');
console.log(JSON.stringify(await dump()));
console.log('pixels:', JSON.stringify(await sample()));
await page.screenshot({ path: path.join(OUT, 'stage-env-2.png') });

console.log('errors:', errors.length ? errors.slice(0, 8) : 'none');
await browser.close();
server.kill();

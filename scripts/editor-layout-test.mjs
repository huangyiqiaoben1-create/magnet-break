// Stage-editor layout audit across device sizes — screenshots + overlap checks.
// Usage: node scripts/editor-layout-test.mjs   (requires `npm run build` first)
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-output');
mkdirSync(OUT, { recursive: true });
const PORT = 4201;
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

const SIZES = [
  { name: 'desktop-1080', w: 1920, h: 1080 },
  { name: 'laptop-900', w: 1600, h: 900 },
  { name: 'small-768', w: 1366, h: 768 },
  { name: 'hd-720', w: 1280, h: 720 },
  { name: 'tablet-port', w: 768, h: 1024 },
  { name: 'phone-port', w: 390, h: 844 },
  { name: 'phone-land', w: 844, h: 390 },
];

const browser = await puppeteer.launch({
  executablePath: exe,
  headless: 'new',
  args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--mute-audio', '--no-sandbox'],
});

let fail = 0;
for (const s of SIZES) {
  const page = await browser.newPage();

  await page.evaluateOnNewDocument(() => { try { if (!localStorage.getItem('mb_settings_v1')) localStorage.setItem('mb_settings_v1', JSON.stringify({ __v: 2, language: 'en' })); } catch {} });
  await page.setViewport({ width: s.w, height: s.h });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__magnetBreak && window.__magnetBreak.mode === 'menu', { timeout: 30000 });
  await sleep(600);
  await page.evaluate(() => window.__magnetBreak.onStageCreator());
  await sleep(1800);
  // seed objects + selection so gizmo/outliner are populated
  await page.evaluate(() => {
    const ed = window.__magnetBreak.stageEditor;
    ed.state.stage.placements.push(
      { id: 'a', prefab: 'pillar', pos: [0, 0, 0], rotY: 0, scale: [1, 1, 1] },
      { id: 'b', prefab: 'wall', pos: [4, 0, 0], rotY: 0, scale: [1, 1, 1] },
    );
    ed.state.selected = new Set(['a']);
    ed.refreshAll();
  });
  await sleep(400);
  const report = await page.evaluate(() => {
    const r = (sel) => { const el = document.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom }; };
    const vw = innerWidth, vh = innerHeight;
    const top = r('.se-top'), left = r('.se-left'), right = r('.se-right'), hint = r('.se-hint'), giz = r('.se-viewgizmo'), out = r('.se-out-list');
    const inView = (b) => b && b.x >= -1 && b.y >= -1 && b.r <= vw + 1 && b.b <= vh + 1;
    // overlap: left panel vs right panel vs viewport center
    const overlapLR = left && right ? left.r > right.x : false;
    return {
      vw, vh,
      topInView: inView(top), leftInView: inView(left), rightInView: inView(right),
      hintInView: inView(hint), gizInView: inView(giz), outlinerRows: document.querySelectorAll('.se-out-list > div').length,
      overlapLR,
      topH: top?.h, leftW: left?.w, rightW: right?.w,
      snapButtons: document.querySelectorAll('.se-snapbar button, .se-snapbar select').length,
      canvasCovers: (() => { const c = document.querySelector('canvas'); const b = c.getBoundingClientRect(); return b.width >= vw * 0.95 && b.height >= vh * 0.95; })(),
    };
  });
  await page.screenshot({ path: path.join(OUT, `editor-${s.name}.png`) });
  const problems = [];
  if (!report.topInView || !report.leftInView || !report.rightInView) problems.push('panel off-screen');
  if (!report.hintInView) problems.push('hint bar off-screen');
  if (!report.gizInView) problems.push('view gizmo off-screen');
  if (report.overlapLR) problems.push('left/right panels overlap');
  if (report.outlinerRows < 2) problems.push('outliner empty');
  if (report.snapButtons < 3) problems.push('snap bar missing');
  if (!report.canvasCovers) problems.push('canvas not covering viewport');
  if (errors.length) problems.push('pageerror: ' + errors[0]);
  if (problems.length) { fail++; console.log(`FAIL ${s.name}: ${problems.join('; ')}`); }
  else console.log(`PASS ${s.name} (${s.w}x${s.h})`);
  await page.close();
}
await browser.close();
server.kill();
console.log(fail ? `\n${fail} size(s) failed` : '\nALL SIZES PASS');
process.exit(fail ? 1 : 0);

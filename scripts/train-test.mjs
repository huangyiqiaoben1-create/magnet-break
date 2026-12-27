// TRAINING smoke test — CITYCORE training terminal deploys a live practice
// match (no frozen pause, HUD up, bots present, movement works).
// Usage: node scripts/train-test.mjs   (requires `npm run build` first)
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-output');
mkdirSync(OUT, { recursive: true });
const PORT = 4198;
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

let pass = 0, fail = 0;
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  PASS  ${name}${detail ? '  [' + detail + ']' : ''}`); }
  else { fail++; console.log(`  FAIL  ${name}${detail ? '  [' + detail + ']' : ''}`); }
};

await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__magnetBreak && window.__magnetBreak.mode === 'menu', { timeout: 30000 });
await sleep(400);

const G = (fn, arg) => page.evaluate(fn, arg);

// ---- enter city, take the TRAINING FACILITY terminal ----
await G(() => window.__magnetBreak.onEnterCity());
await page.waitForFunction(() => window.__magnetBreak.mode === 'match' && window.__magnetBreak.match?.config?.mode === 'city', { timeout: 30000 });
await sleep(800);
await G(() => {
  const g = window.__magnetBreak;
  const orig = g.pause.bind(g);
  g.pause = (...a) => { window.__pauseTrace = new Error('pause called').stack; window.__pauseMode = g.mode; window.__pauseAt = performance.now(); window.__transAt = g.matchTransitionAt; return orig(...a); };
});
await G(() => window.__magnetBreak.onCityAction('train'));
await page.waitForFunction(() => window.__magnetBreak.match?.config?.mode === 'training', { timeout: 30000 });
await sleep(2500);

const diag = await G(() => {
  const g = window.__magnetBreak;
  const m = g.match;
  return {
    paused: m?.paused, localMenuOpen: m?.localMenuOpen, finished: m?.finished,
    uiScreen: g.ui?.screen, hidden: document.hidden, vis: document.visibilityState,
    locked: document.pointerLockElement ? 'yes' : 'no',
    mode: g.mode,
    cd: m?.countdown, elapsed: m?.elapsed, pos: m?.local ? [m.local.position.x, m.local.position.y, m.local.position.z] : null,
    rootPos: m?.local?.model?.root?.position ? [m.local.model.root.position.x, m.local.model.root.position.y, m.local.model.root.position.z] : null,
    trace: window.__pauseTrace ?? null,
    pauseMode: window.__pauseMode ?? null,
    pauseAt: window.__pauseAt ?? null,
    transAt: window.__transAt ?? null,
    now: performance.now(),
  };
});
console.log('  diag:', JSON.stringify(diag));
check('training match deployed', await G(() => window.__magnetBreak.match?.config?.mode === 'training' && window.__magnetBreak.match?.config?.map === 'plaza'));
check('sim NOT frozen (no cinematic pause)', diag.paused === false && diag.localMenuOpen === false);
check('no intro overlay left behind', await G(() => document.querySelectorAll('.mb-intro').length === 0));
check('HUD visible', await G(() => !document.querySelector('.hud')?.classList.contains('hidden') || getComputedStyle(document.querySelector('.hud') ?? document.body).display !== 'none'));
check('local player alive', await G(() => window.__magnetBreak.match?.local?.alive === true));
const bots = await G(() => window.__magnetBreak.match?.players?.filter((p) => p.isBot).length ?? -1);
check('practice targets spawned', bots >= 4, `bots=${bots}`);

// ---- movement actually works (wait out the ENGAGE countdown; headless
// swiftshader runs the sim slower than real time) ----
await page.waitForFunction(() => window.__magnetBreak.match && window.__magnetBreak.match.countdown <= 0, { timeout: 30000 });
const p0 = await G(() => { const p = window.__magnetBreak.match.local.position; return [p.x, p.z]; });
await page.keyboard.down('w');
await sleep(300);
const inpDiag = await G(() => {
  const g = window.__magnetBreak;
  return { fwd: g.input.isDown('forward'), enabled: g.input.enabled, keys: [...(g.input.keys ?? [])], mv: g.input.moveVector() };
});
console.log('  input diag:', JSON.stringify(inpDiag));
await sleep(2000);
await page.keyboard.up('w');
const p1 = await G(() => { const p = window.__magnetBreak.match.local.position; return [p.x, p.z]; });
const simDiag = await G(() => { const m = window.__magnetBreak.match; return { time: m.time, cd: m.countdown, pos: [m.local.position.x, m.local.position.z], vel: m.local.velocity ? [m.local.velocity.x, m.local.velocity.z] : null }; });
console.log('  sim diag:', JSON.stringify(simDiag));
const moved = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
check('player moves with WASD', moved > 0.5, `moved=${moved.toFixed(2)}m`);

await sleep(1500);
check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

console.log(`\nTRAIN E2E: ${pass} passed, ${fail} failed`);
await browser.close();
server.kill();
process.exit(fail ? 1 : 0);

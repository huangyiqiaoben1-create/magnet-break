// REVIVAL RAIL SYSTEM integration test.
// Verifies: energy-form pipeline phases, humanoid hidden until MATERIALIZE,
// rail selection input, and clean return to NORMAL.
// Usage: node scripts/revival-test.mjs   (requires `npm run build` first)
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { launchMatchUI } from './lib/ui-flow.mjs';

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
  args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--mute-audio', '--no-sandbox', '--window-size=960,540'],
  defaultViewport: { width: 960, height: 540 },
});
const page = await browser.newPage();

await page.evaluateOnNewDocument(() => { try { if (!localStorage.getItem('mb_settings_v1')) localStorage.setItem('mb_settings_v1', JSON.stringify({ __v: 2, language: 'en' })); } catch {} });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});

let pass = 0;
let fail = 0;
function check(name, cond, detail = '') {
  if (cond) {
    pass++;
    console.log(`  PASS  ${name}${detail ? '  [' + detail + ']' : ''}`);
  } else {
    fail++;
    console.log(`  FAIL  ${name}${detail ? '  [' + detail + ']' : ''}`);
  }
}

await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__magnetBreak && window.__magnetBreak.mode === 'menu', { timeout: 30000 });
await sleep(600);

async function clickText(t) {
  const ok = await page.evaluate((txt) => {
    const els = [...document.querySelectorAll('button, .mode-card, .map-card, .diff-chip, .set-tab, .ars-tab, .item-card, .set-pill')];
    const el = els.find((e) => (e.textContent || '').replace(/\s+/g, ' ').includes(txt));
    if (!el) return false;
    el.click();
    return true;
  }, t);
  await sleep(250);
  if (!ok) console.log('  !! clickText miss:', t);
  return ok;
}
const G = (fn, arg) => page.evaluate(fn, arg);

// launch a bot match on a normal arena (revival-enabled mode)
await launchMatchUI(page, 'FREE MAGNET', 'SKYLINE DISTRICT');
await page.waitForFunction(() => window.__magnetBreak.match && !window.__magnetBreak.match.finished, { timeout: 20000 });

// fast-forward past the countdown
await G(() => {
  const m = window.__magnetBreak.match;
  for (let i = 0; i < 200 && m.countdown > 0; i++) m.update(1 / 60);
});
check('match running', await G(() => window.__magnetBreak.match.countdown <= 0));
check('revival layout exists', await G(() => !!window.__magnetBreak.match.built.result.revival));
check('revival systems active', await G(() => !!window.__magnetBreak.match.revivalRails && !!window.__magnetBreak.match.revivalEnergy));

// Freeze the live rAF loop's match.update so manual stepping below is the only
// sim driver — otherwise wall-clock updates race the SELECT auto-confirm window.
await G(() => {
  const m = window.__magnetBreak.match;
  window.__rtUpdate = m.update.bind(m);
  window.__rtFrozen = true;
  m.update = (dt) => { if (!window.__rtFrozen) window.__rtUpdate(dt); };
});

const PHASE = { NONE: 0, PREP: 1, SELECT: 2, RAIL: 3, EXIT: 4, MAT: 5 };
const step = (n = 1) =>
  G((count) => {
    const m = window.__magnetBreak.match;
    const me = m.local;
    const trace = [];
    for (let i = 0; i < count; i++) {
      window.__rtUpdate(1 / 60);
      if (me.alive) me.invuln = Math.max(me.invuln, 30); // keep bots from re-killing mid-test
      trace.push({
        ph: me.revivalPhase,
        alive: me.alive,
        vis: me.model.root.visible,
        rail: me.revivalRailGlobal,
        t: +me.revivalT.toFixed(3),
      });
    }
    return trace;
  }, n);

// ---- INITIAL DEPLOY: players enter the revival pipeline at match start.
// The local player should already be inside PREP/SELECT — no kill needed.
check('initial deploy active at start', await G(() => window.__magnetBreak.match.local.revivalPhase > 0));

// PREP phase
let tr = await step(80); // ~1.33s
const prep = tr.find((s) => s.ph === PHASE.PREP);
check('entered PREP phase', !!prep, JSON.stringify(tr.slice(0, 3)));
check('model hidden during PREP', prep ? !prep.vis : true);

// SELECT phase — advance in small chunks and stop the moment it begins so the
// 2.2s auto-confirm window cannot expire before the rail-select evaluate runs.
tr = [];
for (let k = 0; k < 40 && !tr.some((s) => s.ph === PHASE.SELECT); k++) tr = tr.concat(await step(5));
const sel = tr.find((s) => s.ph === PHASE.SELECT);
check('entered SELECT phase', !!sel);
check('model hidden during SELECT', sel ? !sel.vis : true);

// pick UPPER rail (index 0) then confirm via the public HUD path.
// Atomic inside one evaluate: the live rAF loop can otherwise burn through the
// 2.2s SELECT window between separate evaluate calls and auto-confirm rail 1.
const selRes = await G(() => {
  const m = window.__magnetBreak.match;
  const me = m.local;
  for (let i = 0; i < 400 && (me.revivalPhase === 0 || me.revivalPhase === 1); i++) window.__rtUpdate(1 / 60);
  if (me.revivalPhase !== 2) return { phase: me.revivalPhase };
  m.railSelect(0);
  const highlighted = me.revivalRail;
  m.railConfirm();
  for (let i = 0; i < 5; i++) window.__rtUpdate(1 / 60);
  return { phase: me.revivalPhase, highlighted, global: me.revivalRailGlobal };
});
check('railSelect highlights upper rail', selRes.highlighted === 0, JSON.stringify(selRes));
check('rail confirm accepted', selRes.phase === 3, JSON.stringify(selRes));

// ride the rail, exit, materialize — one continuous trace covering the whole pipeline
tr = await step(60 * 20);
const railFrames = tr.filter((s) => s.ph === PHASE.RAIL);
const exitFrames = tr.filter((s) => s.ph === PHASE.EXIT);
const matFrames = tr.filter((s) => s.ph === PHASE.MAT);
check('entered RAIL phase', railFrames.length > 0, `frames=${railFrames.length}`);
check('humanoid NEVER visible during RAIL', railFrames.every((s) => !s.vis), `visibleFrames=${railFrames.filter((s) => s.vis).length}`);
check('rail progress advanced', railFrames.length ? railFrames[railFrames.length - 1].t > railFrames[0].t : false);
check('confirmed global rail = left upper (0)', railFrames.length ? railFrames[0].rail === 0 : false, `rail=${railFrames[0]?.rail}`);
check('entered EXIT phase', exitFrames.length > 0, `frames=${exitFrames.length}`);
check('humanoid hidden during EXIT', exitFrames.every((s) => !s.vis));
check('entered MATERIALIZE phase', matFrames.length > 0, `frames=${matFrames.length}`);
check('humanoid VISIBLE during MATERIALIZE', matFrames.length ? matFrames.some((s) => s.vis) : false);

// NORMAL
const last = tr[tr.length - 1];
check('returned to NORMAL (alive, phase NONE)', last.alive && last.ph === PHASE.NONE, JSON.stringify(last));
check('model visible after materialize', last.vis);

// second death → bot-style auto flow still works (local selects again)
await G(() => {
  const m = window.__magnetBreak.match;
  const me = m.local;
  me.invuln = 0;
  me.health = 0;
  me.die(null, 'TEST2');
  m.onPlayerDied?.(me, null, 'TEST2');
  me.respawnTimer = 0.05;
});
tr = await step(60 * 14); // let auto-confirm (12s) or manual confirm carry it home
const phases2 = new Set(tr.map((s) => s.ph));
check('second revival reached RAIL+', phases2.has(PHASE.RAIL) || phases2.has(PHASE.EXIT) || phases2.has(PHASE.MAT), [...phases2].join(','));

console.log(`\n${pass} passed, ${fail} failed`);
if (errors.length) {
  console.log('PAGE ERRORS:');
  for (const e of errors.slice(0, 10)) console.log('  ' + e);
}
await browser.close();
server.kill();
process.exit(fail || errors.length ? 1 : 0);

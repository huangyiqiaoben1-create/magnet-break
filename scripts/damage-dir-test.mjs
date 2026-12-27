// Damage-direction indicator: taking damage from a known bearing must
// populate match.dmgDirs and render an edge-of-screen threat tick.
import { spawn } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { launchMatchUI, uiSleep } from './lib/ui-flow.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-output');
mkdirSync(OUT, { recursive: true });
const PORT = 4397;
const URL = `http://localhost:${PORT}/`;
const BROWSERS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];
const exe = BROWSERS.find((p) => existsSync(p));
if (!exe) throw new Error('No browser');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn(process.execPath, [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
for (let i = 0; i < 80; i++) { try { const r = await fetch(URL); if (r.ok) break; } catch {} await sleep(250); }
await sleep(800);

const browser = await puppeteer.launch({ executablePath: exe, headless: 'new', args: ['--window-size=1280,720'] });
const page = await browser.newPage();
await page.evaluateOnNewDocument(() => { try { if (!localStorage.getItem('mb_settings_v1')) localStorage.setItem('mb_settings_v1', JSON.stringify({ __v: 2, language: 'en' })); } catch {} });
await page.setViewport({ width: 1280, height: 720 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));

let pass = 0, fail = 0;
const check = (name, ok, info = '') => {
  if (ok) { pass++; console.log(`  PASS  ${name}${info ? `  [${info}]` : ''}`); }
  else { fail++; console.log(`  FAIL  ${name}${info ? `  [${info}]` : ''}`); }
};

await page.goto(URL, { waitUntil: 'networkidle0', timeout: 30000 });
await sleep(2500);
await launchMatchUI(page, 'TRAINING', 'FIELD GROVE', { finalWait: 1200 });
await page.evaluate(() => { const m = window.__magnetBreak.match; while (m.countdown > 0) m.update(1 / 60); });

const res = await page.evaluate(() => {
  const m = window.__magnetBreak.match;
  const me = m.local;
  const foe = m.players.find((p) => p !== me && p.alive);
  me.alive = true; me.health = 100; me.invuln = 0;
  foe.alive = true; foe.invuln = 0;
  // face -Z (yaw 0): attacker at +X should register on the RIGHT (rel = -PI/2)
  m.cameraCtrl.yaw = 0;
  me.yaw = 0;
  foe.position.set(me.position.x + 5, me.position.y, me.position.z);
  foe.body?.setTranslation({ x: foe.position.x, y: foe.position.y + 0.94, z: foe.position.z }, true);
  m.dmgDirs.length = 0;
  const dealt = m.damagePlayer(me, foe, 10, 'probe', foe.chestPosition.clone());
  return { dealt, dirs: m.dmgDirs.map((d) => ({ rel: d.rel, t: d.t })) };
});
check('damage recorded a direction', res.dealt > 0 && res.dirs.length === 1, `dealt=${res.dealt} dirs=${res.dirs.length}`);
check('bearing is ~ -90deg (attacker on the right)', Math.abs(res.dirs[0]?.rel - -Math.PI / 2) < 0.05, `rel=${res.dirs[0]?.rel?.toFixed(3)}`);

await sleep(250); // let rAF HUD updates render the ticks
const dom = await page.evaluate(() => {
  const ticks = [...document.querySelectorAll('.dmgdir-tick')].filter((el) => el.style.display !== 'none');
  return {
    layer: !!document.querySelector('.hud-dmgdirs'),
    pool: document.querySelectorAll('.dmgdir-tick').length,
    visible: ticks.length,
    transform: ticks[0]?.style.transform ?? '',
    opacity: parseFloat(ticks[0]?.style.opacity ?? '0'),
  };
});
check('dmgdirs layer + tick pool exist', dom.layer && dom.pool === 8, `pool=${dom.pool}`);
check('one threat tick visible', dom.visible === 1, `visible=${dom.visible}`);
check('tick rotated toward attacker (right side)', /rotate\(9[0-9.]*deg\)/.test(dom.transform), dom.transform);
check('tick has live opacity', dom.opacity > 0.5, `opacity=${dom.opacity.toFixed(2)}`);

// decay: after ~1s of sim the indicator should be gone
await page.evaluate(() => { const m = window.__magnetBreak.match; for (let i = 0; i < 90; i++) m.update(1 / 60); });
await sleep(200);
const gone = await page.evaluate(() => window.__magnetBreak.match.dmgDirs.length === 0 &&
  [...document.querySelectorAll('.dmgdir-tick')].every((el) => el.style.display === 'none'));
check('indicator decays and clears', gone);

check('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));

console.log(`\nDAMAGE-DIR: ${pass} passed, ${fail} failed`);
await browser.close();
server.kill();
process.exit(fail ? 1 : 0);

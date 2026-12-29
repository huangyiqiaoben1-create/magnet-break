// Killer cam: dying to a living enemy must cut the camera to an orbit
// around the killer and show the letterbox overlay, then release.
import { spawn } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { launchMatchUI, uiSleep } from './lib/ui-flow.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-output');
mkdirSync(OUT, { recursive: true });
const PORT = 4396;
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
await launchMatchUI(page, 'FREE MAGNET', 'FIELD GROVE', { finalWait: 1200 });
await page.evaluate(() => { const m = window.__magnetBreak.match; while (m.countdown > 0) m.update(1 / 60); });
// force first person so the FP weapon is actually raised when we die —
// otherwise viewBlend sits at 0 and the hide-weapon fix can't be observed
await page.evaluate(() => window.__magnetBreak.match.cameraCtrl.setView('first'));
await sleep(1200);

const r1 = await page.evaluate(() => {
  const m = window.__magnetBreak.match;
  const me = m.local;
  // FFA bots may have wiped each other during the waits — revive the field
  for (const p of m.players) { p.alive = true; p.health = 100; p.invuln = 0; p.respawnTimer = 0; }
  const foe = m.players.find((p) => p !== me);
  me.health = 30; me.invuln = 0;
  foe.position.set(me.position.x + 8, me.position.y, me.position.z);
  foe.body?.setTranslation({ x: foe.position.x, y: foe.position.y + 0.94, z: foe.position.z }, true);
  m.cameraCtrl.killcam = null;
  m.firstBlood = false; // bots may have scored earlier — force the first-blood branch
  m.damagePlayer(me, foe, 999, 'probe', foe.chestPosition.clone());
  me.respawnTimer = 60; // keep the death window open so spectate is observable
  // pin the killer so bot AI can't carry it out of the orbit mid-check
  const px = foe.position.x, py = foe.position.y, pz = foe.position.z;
  window.__pinFoe = setInterval(() => {
    foe.position.set(px, py, pz);
    foe.body?.setTranslation({ x: px, y: py + 0.94, z: pz }, true);
    foe.velocity?.set(0, 0, 0);
  }, 50);
  return {
    dead: !me.alive,
    ann: m.announcement?.text ?? '',
    killcam: m.cameraCtrl.killcam ? { name: m.cameraCtrl.killcam.target.name, t: m.cameraCtrl.killcam.t } : null,
  };
});
check('local player died', r1.dead);
check('FIRST BLOOD announced on first kill', r1.ann.includes('FIRST BLOOD'), r1.ann);
check('killcam engaged on the killer', !!r1.killcam && r1.killcam.t > 2, JSON.stringify(r1.killcam));

// sample over the killcam window — the camera sweeps in from its last
// position, so assert the closest approach rather than an instant sample
let best = { dist: 1e9, overlay: '', name: '' };
for (let i = 0; i < 8; i++) {
  await sleep(180);
  const s = await page.evaluate(() => {
    const m = window.__magnetBreak.match;
    const kc = m.cameraCtrl.killcam;
    const cam = m.cameraCtrl.camera.position;
    const tgt = kc?.target;
    const d = tgt ? Math.hypot(cam.x - tgt.position.x, cam.z - tgt.position.z) : 1e9;
    return {
      dist: d,
      overlay: document.querySelector('.hud-killcam')?.className ?? '',
      name: document.querySelector('[data-el="kcName"]')?.textContent ?? '',
    };
  });
  if (s.dist < best.dist) best = s;
  if (best.dist < 12) break;
}
check('camera orbiting near the killer', best.dist > 2 && best.dist < 12, `bestDist=${best.dist.toFixed(1)}`);
check('letterbox overlay visible with killer name', best.overlay.includes('show') && best.name.length > 0, `${best.overlay} name=${best.name}`);

// run past the killcam window — it must release back to the death cam
await page.evaluate(() => { clearInterval(window.__pinFoe); const m = window.__magnetBreak.match; for (let i = 0; i < 200; i++) m.update(1 / 60); });
await sleep(250);
const r3 = await page.evaluate(() => ({
  killcam: window.__magnetBreak.match.cameraCtrl.killcam,
  overlay: document.querySelector('.hud-killcam')?.className ?? '',
  blend: window.__magnetBreak.match.cameraCtrl.blend,
  vmVisible: window.__magnetBreak.match.viewmodel.root.visible,
}));
check('killcam releases after its window', r3.killcam === null, JSON.stringify(r3.killcam));
check('overlay hides after release', !r3.overlay.includes('show'), r3.overlay);
check('FP weapon retracted during death cam', r3.blend < 0.5 && r3.vmVisible === false, `blend=${r3.blend.toFixed(2)} vm=${r3.vmVisible}`);

// spectate: the death cam should keep orbiting the killer until respawn
await sleep(300);
const r4 = await page.evaluate(() => {
  const m = window.__magnetBreak.match;
  const cam = m.cameraCtrl.camera.position;
  const tgt = m.cameraCtrl.spectate;
  return {
    dead: !m.local.alive,
    spec: tgt ? tgt.name : null,
    dist: tgt ? Math.hypot(cam.x - tgt.position.x, cam.z - tgt.position.z) : 1e9,
    label: document.querySelector('[data-el="spectate"]')?.textContent ?? '',
    blend: m.cameraCtrl.blend,
    vmVisible: m.viewmodel.root.visible,
  };
});
check('spectate cam tracks a living enemy after killcam', r4.dead && r4.spec !== null && r4.dist < 15, JSON.stringify(r4));
check('spectate HUD label shows the target', r4.label.includes('SPECTATING'), r4.label);
check('FP weapon stays hidden while spectating', r4.blend < 0.5 && r4.vmVisible === false, `blend=${r4.blend.toFixed(2)} vm=${r4.vmVisible}`);

check('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));

console.log(`\nKILLCAM: ${pass} passed, ${fail} failed`);
await browser.close();
server.kill();
process.exit(fail ? 1 : 0);

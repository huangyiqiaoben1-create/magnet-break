// CITYCORE physics probe — enter the city, walk into the MAGNET SHOP interior,
// wander the block, and surface the FIRST rapier panic (the "recursive use"
// error is only the secondary fallout of an earlier wasm panic).
// Usage: node scripts/city-physics-probe.mjs   (requires `npm run build` first)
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
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') errors.push(m.type().toUpperCase() + ' ' + m.text());
});

await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__magnetBreak && window.__magnetBreak.mode === 'menu', { timeout: 30000 });
await sleep(400);

await page.evaluate(() => window.__magnetBreak.onEnterCity());
await page.waitForFunction(() => window.__magnetBreak.mode === 'match' && window.__magnetBreak.match?.config?.mode === 'city', { timeout: 30000 });
await sleep(1500);

const G = (fn, arg) => page.evaluate(fn, arg);
const report = async (tag) => {
  const st = await G(() => {
    const m = window.__magnetBreak.match;
    const p = m?.local;
    return p ? { pos: p.position.toArray().map((v) => +v.toFixed(2)), alive: p.alive, t: +m.time.toFixed(1) } : null;
  });
  console.log(`[${tag}]`, JSON.stringify(st), 'errors:', errors.length);
  errors.length = 0;
};

// walk a route: plaza -> shop door -> inside -> lobby door -> training door
const legs = [
  [-16.8, -18],   // approach shop door (outside, east of wall x=-18)
  [-19.5, -24],   // just inside the shop
  [-26, -24],     // shop interior center
  [-24.2, -27],   // near weapon displays
  [-30, -20],     // shop back corner
  [-18, -24],     // back out the door
  [-10, -24],
  [0, -20],       // plaza
  [17.2, -18],    // approach lobby door (west wall x=17)
  [18.5, -24],    // inside lobby
  [26, -24],      // lobby center
  [17, -24],      // out
  [20, 0],
  [30, 4],        // approach training (west wall x=27)
  [28, 4],        // inside training
  [34, 4],
  [0, 10],
  [0, 30],        // toward wildshift gate
  [0, 20],
];
for (const [x, z] of legs) {
  await G(([tx, tz]) => {
    const m = window.__magnetBreak.match;
    const p = m.local;
    p.position.set(tx, 0.1, tz);
    p.prevPosition?.copy(p.position);
    p.body?.setTranslation?.({ x: tx, y: 0.1, z: tz }, true);
  }, [x, z]);
  await sleep(700);
  await report(`tp ${x},${z}`);
  if (errors.some((e) => /recursive use|unreachable|null pointer/i.test(e))) break;
}

// real-walk wander: circle the plaza and clip building corners for ~25s sim
const center = await G(() => {
  const p = window.__magnetBreak.match.local;
  p.position.set(-14, 0.1, -24);
  p.prevPosition?.copy(p.position);
  p.body?.setTranslation?.({ x: -14, y: 0.1, z: -24 }, true);
  return true;
});
void center;
const dirs = ['w', 'd', 's', 'a'];
for (let i = 0; i < 16; i++) {
  const key = dirs[i % 4];
  await page.keyboard.down(key);
  await sleep(1600);
  await page.keyboard.up(key);
  if (errors.length) break;
}
await page.keyboard.down('w');
await sleep(4000);
await page.keyboard.up('w');
await report('walk-wander');

// real walk through the shop doorway: face west (-x) and hold W
await G(() => {
  const m = window.__magnetBreak.match;
  const p = m.local;
  p.position.set(-15.5, 0.1, -24);
  p.prevPosition?.copy(p.position);
  p.body?.setTranslation?.({ x: -15.5, y: 0.1, z: -24 }, true);
  m.cameraCtrl.yaw = -Math.PI / 2; // face -x? verify: yaw 0 faces -z typically
  m.cameraCtrl.pitch = 0;
});
for (const yaw of [-Math.PI / 2, Math.PI / 2, Math.PI, 0]) {
  await G((y) => { window.__magnetBreak.match.cameraCtrl.yaw = y; }, yaw);
  await page.keyboard.down('w');
  await sleep(1200);
  await page.keyboard.up('w');
  const pos = await G(() => window.__magnetBreak.match.local.position.toArray().map((v) => +v.toFixed(2)));
  console.log('yaw', yaw.toFixed(2), '-> pos', JSON.stringify(pos), 'errors', errors.length);
  if (pos[0] < -19) break; // made it inside
}
await report('door-walk');

// combat fuzz inside the shop: fire/ability/dash/jump/magnet-hold for ~20s sim
await G(() => {
  const m = window.__magnetBreak.match;
  const p = m.local;
  p.position.set(-24, 0.1, -24);
  p.prevPosition?.copy(p.position);
  p.body?.setTranslation?.({ x: -24, y: 0.1, z: -24 }, true);
});
await page.mouse.click(640, 360); // focus canvas for mouse-look/fire
await sleep(300);
await page.mouse.down();
await sleep(2500);
await page.mouse.up();
await page.keyboard.press('g'); // ability
await sleep(400);
await page.keyboard.down('e'); // magnet hold
await page.keyboard.down('w');
await sleep(1500);
await page.keyboard.up('e');
await page.keyboard.up('w');
await page.keyboard.press('Space');
await sleep(300);
await page.keyboard.down('ShiftLeft');
await page.keyboard.down('w');
await sleep(1200);
await page.keyboard.up('ShiftLeft');
await page.keyboard.up('w');
await page.mouse.down();
await sleep(1500);
await page.mouse.up();
await report('combat-fuzz');

// transition cycle: city -> training -> title -> city -> title -> city
for (let i = 0; i < 2; i++) {
  await G(() => window.__magnetBreak.onCityAction('train'));
  await page.waitForFunction(() => window.__magnetBreak.match?.config?.mode === 'training', { timeout: 20000 }).catch(() => {});
  await sleep(2500);
  await report(`cycle${i}-training`);
  await G(() => window.__magnetBreak.onToTitle());
  await page.waitForFunction(() => window.__magnetBreak.mode === 'menu', { timeout: 15000 }).catch(() => {});
  await sleep(800);
  await G(() => window.__magnetBreak.onEnterCity());
  await page.waitForFunction(() => window.__magnetBreak.match?.config?.mode === 'city', { timeout: 20000 }).catch(() => {});
  await sleep(2500);
  await report(`cycle${i}-city-again`);
  await G(() => window.__magnetBreak.onToTitle());
  await page.waitForFunction(() => window.__magnetBreak.mode === 'menu', { timeout: 15000 }).catch(() => {});
  await sleep(600);
}

console.log('\nTOTAL ERRORS:', errors.length);
for (const e of errors.slice(0, 10)) console.log('  ', e.slice(0, 300));
await page.screenshot({ path: path.join(OUT, 'city-physics.png') });
await browser.close();
server.kill();
process.exit(errors.length ? 1 : 0);

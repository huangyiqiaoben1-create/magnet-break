// CITYCORE smoke test — enters the home city, walks to terminals, opens the
// MAGNET SHOP overlay, purchases a weapon, and returns to the street.
// Usage: node scripts/city-test.mjs   (requires `npm run build` first)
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

let pass = 0, fail = 0;
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  PASS  ${name}${detail ? '  [' + detail + ']' : ''}`); }
  else { fail++; console.log(`  FAIL  ${name}${detail ? '  [' + detail + ']' : ''}`); }
};

await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__magnetBreak && window.__magnetBreak.mode === 'menu', { timeout: 30000 });
await sleep(400);

const G = (fn, arg) => page.evaluate(fn, arg);

// ---- enter the city ----
await G(() => window.__magnetBreak.onEnterCity());
await page.waitForFunction(() => window.__magnetBreak.mode === 'match' && window.__magnetBreak.match?.config?.mode === 'city', { timeout: 30000 });
await sleep(1500);
check('city match active', await G(() => window.__magnetBreak.match?.config?.mode === 'city' && window.__magnetBreak.match?.config?.map === 'citycore'));
check('city hudNote live', await G(() => typeof window.__magnetBreak.match?.mode?.hudNote === 'string'));

// ---- emote hotkey (Digit3) pops a bubble sprite ----
await page.keyboard.press('3');
await sleep(300);
check('emote bubble spawns', await G(() => (window.__magnetBreak.match?.mode?.emotes?.length ?? 0) > 0), await G(() => `emotes=${window.__magnetBreak.match?.mode?.emotes?.length}`));
// headless swiftshader runs the sim slower than wall-clock — poll for expiry
let emotesGone = false;
for (let i = 0; i < 40 && !emotesGone; i++) {
  await sleep(500);
  emotesGone = await G(() => (window.__magnetBreak.match?.mode?.emotes?.length ?? 0) === 0);
}
check('emote bubble expires', emotesGone);

// ---- teleport next to the MAGNET SHOP terminal and interact ----
await G(() => {
  const m = window.__magnetBreak.match;
  const p = m.local;
  // CITY_SPOTS.shop = (-16.8, -24)
  p.position.set(-16.8, 0.1, -22.5);
  p.prevPosition?.copy(p.position);
  p.body?.setTranslation?.({ x: -16.8, y: 0.1, z: -22.5 }, true);
});
let nearShop = false;
for (let i = 0; i < 20 && !nearShop; i++) {
  await sleep(200);
  nearShop = await G(() => window.__magnetBreak.match.mode.hudNote.includes('MAGNET SHOP'));
}
check('shop terminal prompt', nearShop, await G(() => `${window.__magnetBreak.match.mode.hudNote} | pos=${window.__magnetBreak.match.local.position.toArray().map((v) => v.toFixed(1))} cd=${window.__magnetBreak.match.countdown.toFixed(1)} t=${window.__magnetBreak.match.time.toFixed(1)}`));
// real input path: E (magnet key) must reach mode.tryInteract in city mode
await page.keyboard.press('e');
let shopOpened = false;
for (let i = 0; i < 25 && !shopOpened; i++) {
  await sleep(200);
  shopOpened = await G(() => window.__magnetBreak.ui.screen === 'shop');
}
check('E key opens shop via interact path', shopOpened, await G(() => window.__magnetBreak.ui.screen));
check('city match paused under overlay', await G(() => window.__magnetBreak.match.paused === true));

// ---- shop: grant credits, buy an unowned weapon ----
await G(() => {
  const p = window.__magnetBreak.profile;
  p.data.credits = 5000;
  // ensure a known-unowned item: strip all arsenal keys then re-add starter
  p.data.unlocked = p.data.unlocked.filter((k) => !k.startsWith('arsenal:'));
  p.data.unlocked.push('arsenal:assault_vandal', 'arsenal:warhammer_anvil');
  p.save();
});
await sleep(300);
const cards = await G(() => document.querySelectorAll('.shop-card').length);
check('shop grid renders', cards > 50, `${cards} cards`);
// pick an unowned card and buy it
const bought = await G(() => {
  const cards = [...document.querySelectorAll('.shop-card:not(.owned)')];
  if (!cards.length) return 'no-unowned';
  cards[0].click();
  return 'clicked';
});
await sleep(400);
const buyBtn = await G(() => {
  const btns = [...document.querySelectorAll('.ars-equip-row .btn-primary')];
  const b = btns.find((x) => x.textContent.includes('BUY'));
  if (!b) return null;
  b.click();
  return b.textContent;
});
check('buy button present', !!buyBtn, String(buyBtn));
await sleep(400);
const ownedAfter = await G(() => {
  const p = window.__magnetBreak.profile;
  return { credits: p.data.credits, owned: p.data.unlocked.filter((k) => k.startsWith('arsenal:')).length };
});
check('purchase deducted 1000cr + granted ownership', ownedAfter.credits === 4000 && ownedAfter.owned === 3, JSON.stringify(ownedAfter));

// ---- back to city ----
await G(() => {
  const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('BACK TO CITY'));
  b?.click();
});
await sleep(500);
check('back to city resumes match', await G(() => window.__magnetBreak.ui.screen === 'none' && window.__magnetBreak.match.paused === false), await G(() => `${window.__magnetBreak.ui.screen} paused=${window.__magnetBreak.match?.paused}`));

// ---- career overlay via action, then veto-back to city ----
await G(() => window.__magnetBreak.onCityAction('career'));
await sleep(400);
check('career overlay opens', await G(() => ['achievements', 'collection'].includes(window.__magnetBreak.ui.screen)), await G(() => window.__magnetBreak.ui.screen));
await G(() => window.__magnetBreak.ui.show('title')); // simulate overlay "back" nav
await sleep(400);
check('overlay back resumes city (title vetoed)', await G(() => window.__magnetBreak.ui.screen === 'none' && window.__magnetBreak.match?.config?.mode === 'city'), await G(() => window.__magnetBreak.ui.screen));

// ---- online overlay opens lobby screen ----
await G(() => window.__magnetBreak.onCityAction('online'));
await sleep(600);
check('online lobby overlay opens', await G(() => window.__magnetBreak.ui.screen === 'online'), await G(() => window.__magnetBreak.ui.screen));
await G(() => window.__magnetBreak.onCityReturn());
await sleep(400);
check('lobby exit returns to city', await G(() => window.__magnetBreak.match?.config?.mode === 'city' && window.__magnetBreak.match.paused === false));

const shot = await page.screenshot({ path: path.join(OUT, 'city-shop.png') });
void shot;

const fatal = errors.filter((e) => !/favicon|net::|WebSocket|AudioContext|swiftshader|GroupMarkerNotSet|Automatic fallback/i.test(e));
check('no page errors', fatal.length === 0, fatal.slice(0, 3).join(' | '));

console.log(`\n${pass} passed, ${fail} failed`);
await browser.close();
server.kill();
process.exit(fail ? 1 : 0);

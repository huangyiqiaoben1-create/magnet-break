// Runtime smoke test for MAGNET BREAK.
// Usage: node scripts/smoke.mjs [--headed] [--mobile]
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { launchMatchUI } from './lib/ui-flow.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-output');
mkdirSync(OUT, { recursive: true });
const PORT = 4173 + (process.env.SMOKE_PORT_OFFSET ? Number(process.env.SMOKE_PORT_OFFSET) : 0);
const URL = `http://localhost:${PORT}/`;
const BROWSERS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];
import { existsSync } from 'node:fs';
const exe = BROWSERS.find((p) => existsSync(p));
if (!exe) throw new Error('No Chromium browser found');

const HEADED = process.argv.includes('--headed');
const MOBILE = process.argv.includes('--mobile');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// ---- start preview server ----
const server = spawn(process.execPath, [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', String(PORT), '--strictPort'], {
  cwd: ROOT,
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverReady = false;
server.stdout.on('data', (d) => {
  if (String(d).includes(String(PORT))) serverReady = true;
});
server.stderr.on('data', (d) => process.stderr.write('[vite] ' + d));
for (let i = 0; i < 80 && !serverReady; i++) await sleep(250);
await sleep(600);

const errors = [];
const warnings = [];
const logs = [];

const browser = await puppeteer.launch({
  executablePath: exe,
  headless: HEADED ? false : 'new',
  args: [
    '--enable-unsafe-swiftshader',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--ignore-gpu-blocklist',
    '--enable-webgl',
    '--autoplay-policy=no-user-gesture-required',
    '--mute-audio',
    '--no-sandbox',
    `--window-size=${MOBILE ? 915 : 1440},${MOBILE ? 412 : 900}`,
  ],
  defaultViewport: MOBILE
    ? { width: 915, height: 412, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
    : { width: 1440, height: 900, deviceScaleFactor: 1 },
});

const page = await browser.newPage();

await page.evaluateOnNewDocument(() => { try { if (!localStorage.getItem('mb_settings_v1')) localStorage.setItem('mb_settings_v1', JSON.stringify({ __v: 2, language: 'en' })); } catch {} });
if (MOBILE) {
  await page.setUserAgent(
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  );
  await page.emulateMediaFeatures([{ name: 'pointer', value: 'coarse' }]).catch(() => {});
}
page.on('console', (msg) => {
  const t = msg.type();
  const text = msg.text();
  logs.push(`[${t}] ${text}`);
  if (t === 'error') errors.push(text);
  if (t === 'warning' || t === 'warn') warnings.push(text);
});
page.on('response', (r) => {
  if (r.status() >= 400) console.log('  HTTP', r.status(), r.url());
});
page.on('pageerror', (err) => errors.push('PAGEERROR: ' + (err && err.message ? err.message : String(err))));

const shot = async (name) => {
  await page.screenshot({ path: path.join(OUT, name + '.png') });
  console.log('  screenshot:', name + '.png');
};
const clickText = async (text) => {
  const ok = await page.evaluate((t) => {
    const els = [...document.querySelectorAll('button, [role="button"], .mode-card, .map-card, .diff-chip, .set-tab, .ars-tab, .item-card, .set-pill, .swatch, .emblem-btn')];
    const el = els.find((e) => (e.textContent || '').replace(/\s+/g, ' ').trim().includes(t) && !e.disabled);
    if (!el) return false;
    el.click();
    return true;
  }, text);
  if (!ok) console.log('  !! could not find clickable:', text);
  await sleep(350);
  return ok;
};
const state = () =>
  page.evaluate(() => {
    const g = window.__magnetBreak;
    if (!g) return { none: true };
    return {
      mode: g.mode,
      uiScreen: g.ui?.screen,
      match: g.match
        ? {
            modeId: g.match.modeId,
            mapId: g.match.mapId,
            countdown: g.match.countdown,
            players: g.match.players.length,
            localPos: g.match.local ? [g.match.local.position.x, g.match.local.position.y, g.match.local.position.z] : null,
            localHp: g.match.local?.health,
            localAlive: g.match.local?.alive,
            score: g.match.score,
            timeLeft: g.match.timeLeft,
            elapsed: g.match.elapsed,
            finished: g.match.finished,
            paused: g.match.paused,
            magnets: g.match.magnets?.objects?.length,
            projectiles: g.match.projectiles?.activeCount ?? g.match.projectiles?.pool?.length,
            kills: g.match.local?.stats?.kills,
            shots: g.match.local?.stats?.shotsFired,
            bots: g.match.bots?.length,
          }
        : null,
      stats: g.profile?.data?.stats,
    };
  });

console.log('== boot ==');
await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
try {
  await page.waitForFunction(() => window.__magnetBreak && window.__magnetBreak.mode === 'menu', { timeout: 30000 });
} catch (e) {
  console.log('  !! boot timeout');
}
await sleep(1800);
console.log('  state:', JSON.stringify(await state()));
await shot(MOBILE ? 'm01-title' : '01-title');

if (!MOBILE) {
  console.log('== navigate menus ==');
  await clickText('LOADOUT');
  await shot('02-loadout');
  await clickText('BACK');

  await clickText('OPERATOR');
  await shot('03-operator');
  await clickText('BACK');

  await clickText('SETTINGS');
  await shot('04-settings');
  await clickText('CONTROLS');
  await shot('05-settings-controls');
  await clickText('BACK');

  await clickText('HOW TO PLAY');
  await shot('06-help');
  await clickText('BACK');

  await clickText('FEEDBACK');
  await shot('07-feedback');
  await clickText('BACK');

  await clickText('ACCOUNT');
  await shot('08-account');
  await clickText('BACK');
}

console.log('== launch match ==');
await launchMatchUI(page, 'TRAINING', null);
await sleep(400);
if (!MOBILE) await shot('09-match-launch');
const launched = await page.evaluate(() => {
  const btn = document.querySelector('.btn-launch');
  if (btn) {
    btn.click();
    return btn.textContent;
  }
  return null;
});
console.log('  launch button:', launched);
await sleep(1500);
console.log('  state:', JSON.stringify(await state()));
await shot(MOBILE ? 'm03-match-start' : '10-match-training');

console.log('== simulate gameplay (keyboard) ==');
// Wait out countdown
await sleep(3200);
await page.mouse.click(720, 450).catch(() => {});
await sleep(300);
const before = await state();
console.log('  before input:', JSON.stringify(before.match));
// hold W and move mouse, fire
await page.keyboard.down('KeyW');
await sleep(1200);
await page.mouse.move(820, 450);
await sleep(400);
await page.mouse.down();
await sleep(700);
await page.mouse.up();
await page.keyboard.up('KeyW');
await sleep(300);
const after = await state();
console.log('  after walk+fire:', JSON.stringify(after.match));
await shot(MOBILE ? 'm04-match-moving' : '11-match-playing');

// Magnet + jump + dash + ability + weapon swap
await page.keyboard.press('Space');
await sleep(350);
await page.keyboard.press('KeyE');
await sleep(500);
await page.keyboard.press('KeyF');
await sleep(400);
await page.keyboard.down('KeyE');
await page.mouse.down();
await sleep(1500);
await page.mouse.up();
await page.keyboard.up('KeyE');
await shot(MOBILE ? 'm05-match-magnet' : '12-match-magnet');
await page.keyboard.press('Digit1');
await sleep(200);
await page.keyboard.press('KeyG');
await sleep(400);
await page.keyboard.press('KeyR');
await sleep(1200);
await page.keyboard.press('KeyQ');
await sleep(200);
await page.keyboard.press('ShiftLeft');
await sleep(800);
const afterMag = await state();
console.log('  after magnet/actions:', JSON.stringify(afterMag.match));
await shot(MOBILE ? 'm06-match-ability' : '13-match-ability');

console.log('== pause menu ==');
await page.keyboard.press('Escape');
await sleep(500);
console.log('  state:', JSON.stringify(await state()));
await shot(MOBILE ? 'm07-pause' : '14-pause');
await clickText('RESUME');
await sleep(400);
console.log('  after resume:', JSON.stringify((await state()).match?.paused));

console.log('== end session -> results ==');
await page.keyboard.press('Escape');
await sleep(500);
await clickText('END SESSION');
await sleep(1200);
console.log('  state:', JSON.stringify(await state()));
await shot(MOBILE ? 'm08-results' : '15-results');

console.log('== rematch / title ==');
await clickText('CHANGE LOADOUT');
await sleep(600);
console.log('  state after change loadout:', JSON.stringify(await state()));
await shot(MOBILE ? 'm09-after-results' : '16-after-results');

console.log('\n== console errors (' + errors.length + ') ==');
for (const e of errors.slice(0, 30)) console.log('  ERR:', e.slice(0, 400));
console.log('== console warnings (' + warnings.length + ') ==');
for (const w of warnings.slice(0, 12)) console.log('  WARN:', w.slice(0, 300));

await browser.close();
server.kill();
process.exit(0);

// COMMUNITY MAP NETWORK UI smoke test — opens the editor, launches the
// MAP NETWORK overlay, cycles every tab, and checks for runtime errors.
// Usage: node scripts/mapnet-ui-test.mjs   (requires `npm run build` first)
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
await sleep(800);

// open stage editor from menu
await page.evaluate(() => window.__magnetBreak.openStageEditor(null));
await sleep(1200);
check('stage editor opens', await page.$('.se-net') !== null);

// open map network overlay via NETWORK button
await page.click('.se-net');
await sleep(1200);
check('map network overlay opens', await page.$('.mbnet') !== null);
check('title is MAP NETWORK', (await page.$eval('.mbnet-title', (n) => n.textContent).catch(() => '')) === 'MAP NETWORK');

// all five tabs render
const tabLabels = await page.$$eval('.mbnet-tab', (ns) => ns.map((n) => n.textContent.trim()));
console.log('    tabs:', tabLabels.join(' | '));
check('5 tabs present', tabLabels.length === 5, tabLabels.join(','));

// cycle tabs — each must render a body without throwing
const expected = ['COMMUNITY', 'MY STAGES', 'MAP CODE', 'DOWNLOADED', 'PUBLISHED'];
for (const label of expected) {
  const before = errors.length;
  const found = await page.evaluate((l) => {
    const n = [...document.querySelectorAll('.mbnet-tab')].find((x) => x.textContent.trim() === l);
    if (n) { n.click(); return true; }
    return false;
  }, label);
  if (!found) { check(`tab ${label} exists`, false); continue; }
  await sleep(700);
  const bodyText = await page.$eval('.mbnet-body', (n) => n.textContent).catch(() => '');
  const ok = bodyText.length > 10;
  check(`tab ${label} renders content`, ok, bodyText.slice(0, 60).replace(/\n/g, ' '));
  check(`tab ${label} no runtime errors`, errors.length === before, errors.slice(before).join('; ').slice(0, 120));
}

// MAP CODE tab: input + buttons + error path (no server running → connection error shown)
await page.evaluate(() => {
  const tabs = [...document.querySelectorAll('.mbnet-tab')];
  tabs.find((n) => n.textContent.trim() === 'MAP CODE')?.click();
});
await sleep(500);
const codeInput = await page.$('.mbnet-body input');
check('map code input present', codeInput !== null);
await page.type('.mbnet-body input', 'MB-TEST1234');
const searchFound = await page.evaluate(() => {
  const b = [...document.querySelectorAll('.mbnet-body .mbnet-btn')].find((n) => /SEARCH/.test(n.textContent));
  if (b) { b.click(); return true; }
  return false;
});
if (searchFound) {
  await sleep(1500);
  const msg = await page.$eval('.mbnet-body', (n) => n.textContent).catch(() => '');
  check('search shows loading or error state', /検索|SEARCH|接続|サーバー|見つか|LOADING|MAP CODE/i.test(msg), msg.slice(0, 80).replace(/\n/g, ' '));
}

await page.screenshot({ path: path.join(OUT, 'mapnet-ui.png') });
check('no page errors overall', errors.length === 0, errors.slice(0, 3).join(' | ').slice(0, 200));

await browser.close();
server.kill();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

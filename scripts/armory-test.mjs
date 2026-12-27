// Armory system verification: forge / shop / capsule / equip / salvage.
import { spawn } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-output');
mkdirSync(OUT, { recursive: true });
const PORT = 4299;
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

const browser = await puppeteer.launch({ executablePath: exe, headless: 'new', args: ['--window-size=1400,900'] });
const page = await browser.newPage();

await page.evaluateOnNewDocument(() => { try { if (!localStorage.getItem('mb_settings_v1')) localStorage.setItem('mb_settings_v1', JSON.stringify({ __v: 2, language: 'en' })); } catch {} });
await page.setViewport({ width: 1400, height: 900 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));

await page.goto(URL, { waitUntil: 'networkidle0', timeout: 30000 });
await sleep(2500);

const results = await page.evaluate(() => {
  const out = {};
  const a = window.__armory;
  if (!a) return { fail: 'no __armory' };
  const p = JSON.parse(JSON.stringify(a.state));
  out.initial = { mats: p.materials.length, weapons: p.weapons.length, chips: p.tuningChips, tickets: p.capsule.tickets };

  // 1. Forge standard weapon (6 mats: core x6 common — default has 12 core)
  const f = a.forge({ categoryId: 'coil-blaster', variantId: 'cb-std', mode: 'standard', mats: { core: 6 }, matRarities: { core: 'common' } });
  out.forge = f.ok ? { name: f.weapon.name, rarity: f.weapon.rarity, params: f.weapon.params, base: f.weapon.base } : { error: f.error };

  // 2. Forge should fail with wrong material count
  const f2 = a.forge({ categoryId: 'pulse-repeater', variantId: 'pr-std', mode: 'standard', mats: { core: 3 }, matRarities: { core: 'common' } });
  out.forgeBadCount = f2.ok ? 'UNEXPECTED_OK' : f2.error;

  // 3. Buy a shop item (give credits first via profile for test)
  // find cheapest material
  const creditsBefore = window.__profileCredits ?? null;
  const item = a.catalog().find((i) => i.kind === 'material' && i.price <= 200) ?? a.catalog()[0];
  // ensure credits
  const prof = document.querySelector('.title-top-right .chip');
  out.shopItem = item.id;
  // simulate purchase through store (credits may be 0 → expect INSUFFICIENT_CREDITS honestly)
  const b = a.buy(item.id);
  out.buyNoFunds = b.ok ? 'UNEXPECTED_OK' : b.error;

  // 4. Tune preview on forged weapon
  if (f.ok) {
    const w = f.weapon;
    const prev = a.tunePreview(w, 'power', 10);
    out.tunePreview = prev;
  }

  // 5. Capsule open (3 tickets default)
  const cap = a.openCapsule(1);
  out.capsule = cap.ok ? { drops: cap.drops, tickets: a.state.capsule.tickets } : { error: cap.error };

  // 6. Salvage the forged weapon
  if (f.ok) {
    const s = a.salvage(f.weapon.id);
    out.salvage = s.ok ? { msg: s.message, weaponsLeft: a.state.weapons.length } : { error: s.error };
  }

  // 7. Persistence: reload state from storage
  const raw = localStorage.getItem('mb_armory_v1');
  out.persisted = raw ? JSON.parse(raw).weapons?.length ?? 'parse' : 'missing';
  out.errors = undefined;
  return out;
});

console.log(JSON.stringify(results, null, 2));
console.log('console errors:', errors.length ? errors.slice(0, 5) : 'none');

await page.screenshot({ path: path.join(OUT, 'armory-test.png') });
await browser.close();
server.kill();

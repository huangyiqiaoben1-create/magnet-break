// Layout audit: visit every UI screen at small viewports and report elements
// that overflow the viewport, collapse to zero size, or force horizontal scroll.
// Usage: node scripts/layout-audit.mjs
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(import.meta.dirname, '..');
mkdirSync(path.join(ROOT, 'test-output'), { recursive: true });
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

const VIEWPORTS = [
  { name: 'phone-portrait', width: 390, height: 844, mobile: true },
  { name: 'small-phone', width: 360, height: 640, mobile: true },
  { name: 'phone-landscape', width: 740, height: 360, mobile: true },
  { name: 'small-desktop', width: 800, height: 600, mobile: false },
  { name: 'short-desktop', width: 1280, height: 600, mobile: false },
];
const SCREENS = [
  'title', 'mode', 'play', 'loadout', 'collection', 'arsenal',
  'settings', 'help', 'account', 'achievements', 'feedback',
  'story', 'stagesel', 'online', 'pause', 'results', 'crew', 'dossier', 'wsh',
];

const browser = await puppeteer.launch({
  executablePath: exe,
  headless: 'new',
  args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--mute-audio', '--no-sandbox'],
});

for (const vp of VIEWPORTS) {
  const page = await browser.newPage();

  await page.evaluateOnNewDocument(() => { try { if (!localStorage.getItem('mb_settings_v1')) localStorage.setItem('mb_settings_v1', JSON.stringify({ __v: 2, language: 'en' })); } catch {} });
  await page.setViewport({ width: vp.width, height: vp.height, isMobile: vp.mobile, hasTouch: vp.mobile });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__magnetBreak && window.__magnetBreak.mode === 'menu', { timeout: 30000 });
  await sleep(800);
  if (vp.mobile) await page.evaluate(() => document.body.classList.add('is-mobile'));

  console.log(`\n===== ${vp.name} ${vp.width}x${vp.height} =====`);
  for (const s of SCREENS) {
    const res = await page.evaluate(async (screen) => {
      const g = window.__magnetBreak;
      try { g.ui.show(screen); } catch (e) { return { screen, error: String(e) }; }
      await new Promise((r) => setTimeout(r, 350));
      const vw = window.innerWidth, vh = window.innerHeight;
      const doc = document.documentElement;
      const hOverflow = doc.scrollWidth > vw + 2;
      const issues = [];
      const els = document.querySelectorAll('.screen button, .screen a, .screen input, .screen select, .screen .btn, .screen [role="button"]');
      for (const el of els) {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || r.width === 0 || r.height === 0) {
          issues.push({ kind: 'hidden', text: (el.textContent || el.className || '').trim().slice(0, 40), w: Math.round(r.width), h: Math.round(r.height) });
          continue;
        }
        if (r.right > vw + 2 || r.left < -2) {
          issues.push({ kind: 'x-overflow', text: (el.textContent || el.className || '').trim().slice(0, 40), left: Math.round(r.left), right: Math.round(r.right) });
        }
        const scrollable = (() => {
          let n = el.parentElement;
          while (n && n !== document.body) {
            const o = getComputedStyle(n).overflowY;
            if ((o === 'auto' || o === 'scroll') && n.scrollHeight > n.clientHeight + 4) return n;
            n = n.parentElement;
          }
          return null;
        })();
        if (r.bottom > vh + 2 && !scrollable) {
          issues.push({ kind: 'y-overflow-unreachable', text: (el.textContent || el.className || '').trim().slice(0, 40), top: Math.round(r.top), bottom: Math.round(r.bottom) });
        } else if (r.bottom > vh + 2) {
          issues.push({ kind: 'y-in-scroll', text: (el.textContent || el.className || '').trim().slice(0, 40), top: Math.round(r.top), bottom: Math.round(r.bottom), scroller: scrollable.className });
        }
      }
      return { screen, hOverflow, scrollW: doc.scrollWidth, issues: issues.slice(0, 12), issueCount: issues.length };
    }, s);
    if (res.error) { console.log(`  ${s}: ERROR ${res.error}`); continue; }
    const flag = res.issueCount || res.hOverflow ? ' <<<' : '';
    console.log(`  ${s}: issues=${res.issueCount} hOverflow=${res.hOverflow} scrollW=${res.scrollW}${flag}`);
    for (const i of res.issues.slice(0, 6)) console.log(`      - ${i.kind}: "${i.text}" ${JSON.stringify(i)}`);
  }
  if (errors.length) console.log('  PAGEERRORS:', errors.slice(0, 3));
  await page.close();
}
await browser.close();
server.kill();

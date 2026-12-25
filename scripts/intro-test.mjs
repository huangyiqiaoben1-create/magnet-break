// DEPLOYMENT CINEMATIC smoke test.
// Covers: manifest registration, missing-file fallback (no block), and —
// when a real MP4 is present under dist/assets/cinematics/loading/ — the
// full overlay lifecycle (play -> skip -> reveal).
// Usage: node scripts/intro-test.mjs   (requires `npm run build` first)
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, copyFileSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-output');
mkdirSync(OUT, { recursive: true });
const PORT = 4194;
const URL = `http://localhost:${PORT}/`;
const BROWSERS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];
const exe = BROWSERS.find((p) => existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Optional real-video pass: borrow an existing forge clip as the loading video.
const DIST_CLIP = path.join(ROOT, 'dist', 'assets', 'cinematics', 'loading', 'MB_MATCH_LOADING.mp4');
const FORGE_CLIP = path.join(ROOT, 'dist', 'assets', 'cinematics', 'forge', 'F01_FORGE_IDLE.mp4');
const WITH_VIDEO = existsSync(FORGE_CLIP);
// only borrow the forge clip when no real loading video was built yet
if (WITH_VIDEO && !existsSync(DIST_CLIP)) {
  mkdirSync(path.dirname(DIST_CLIP), { recursive: true });
  copyFileSync(FORGE_CLIP, DIST_CLIP);
}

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
  args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--mute-audio', '--no-sandbox', '--window-size=960,540'],
  defaultViewport: { width: 960, height: 540 },
});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('404')) errors.push(m.text()); });

let pass = 0, fail = 0;
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  PASS  ${name}${detail ? '  [' + detail + ']' : ''}`); }
  else { fail++; console.log(`  FAIL  ${name}${detail ? '  [' + detail + ']' : ''}`); }
};

const startMatch = () => page.evaluate(() => {
  const g = window.__magnetBreak;
  g.onStartMatch({
    mode: 'duel', map: 'skyline', weapon: 'vector', secondary: 'repulse',
    ability: 'overdrive', difficulty: 'normal', name: 'TEST', aimAssist: 0,
  });
});
const poll = async (fn, timeoutMs = 30000) => {
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < timeoutMs) {
    last = await page.evaluate(fn);
    if (last) return last;
    await sleep(120);
  }
  return last;
};

await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__magnetBreak && window.__magnetBreak.mode === 'menu', { timeout: 30000 });
await sleep(600);

// ---- 1. manifest serves and registers the clip -------------------------------
const manifest = await page.evaluate(async () => {
  const r = await fetch('/assets/cinematics/manifest.json');
  const j = await r.json();
  return j.clips.find((c) => c.id === 'match-loading-intro') ?? null;
});
check('manifest registers match-loading-intro', !!manifest && manifest.file.includes('MB_MATCH_LOADING'), JSON.stringify(manifest && manifest.file));

if (!WITH_VIDEO) {
  console.log('  (no dist forge clip found — skipping real-video pass)');
} else {
  // ---- 2. real video: overlay appears, video plays, skip reveals -------------
  await startMatch();
  const intro = await poll(() => {
    const root = document.querySelector('.mb-intro');
    if (!root) return null;
    const v = root.querySelector('video');
    return {
      hasVideo: !!v,
      src: v ? v.getAttribute('src') : null,
      playing: v ? !v.paused && v.readyState >= 2 : false,
      muted: v ? v.muted : null,
      skipDisabled: root.querySelector('[data-role="skip"]').disabled,
      status: root.querySelector('[data-role="status"]')?.textContent ?? '',
      rows: [...root.querySelectorAll('.mb-intro-row')].map((r) => r.textContent.trim()),
      matchPaused: window.__magnetBreak.match ? window.__magnetBreak.match.paused : null,
    };
  });
  check('intro overlay appears with real video', !!intro && intro.hasVideo, JSON.stringify(intro && { src: intro.src }));
  // 9MB clip needs a moment to buffer in headless — poll for actual playback
  const playing = await poll(() => {
    const v = document.querySelector('.mb-intro video');
    return v && !v.paused && v.readyState >= 2 ? { t: v.currentTime } : null;
  }, 15000);
  check('video element playing', !!playing, JSON.stringify(playing));
  check('info card shows mode/map', intro && intro.rows.length >= 2 && intro.rows.some((r) => /DUEL|デュアル/.test(r)) && intro.rows.some((r) => /SKYLINE|スカイライン/.test(r)), JSON.stringify(intro && intro.rows));
  check('status line cycling', intro && intro.status.length > 3, intro && intro.status);
  check('match sim frozen during cinematic', intro && intro.matchPaused === true, `paused=${intro && intro.matchPaused}`);

  // skip was captured disabled at first sight (inside the grace window)
  check('skip disabled during grace period', intro && intro.skipDisabled === true, `disabled=${intro && intro.skipDisabled}`);

  // wait for skip to unlock, then click it
  await poll(() => {
    const b = document.querySelector('.mb-intro [data-role="skip"]');
    return b && !b.disabled ? true : null;
  }, 5000);
  await page.click('.mb-intro [data-role="skip"]');
  const revealed = await poll(() => {
    const g = window.__magnetBreak;
    return g.match && !g.match.paused && !document.querySelector('.mb-intro') ? true : null;
  }, 8000);
  check('skip -> match revealed', revealed === true, '');
  check('overlay cleaned up after skip', (await page.evaluate(() => document.querySelectorAll('.mb-intro').length)) === 0, '');

  // ---- 3. natural end path: let the video finish ------------------------------
  await page.evaluate(() => {
    const g = window.__magnetBreak;
    g.restart();
  });
  const intro2 = await poll(() => document.querySelector('.mb-intro video') ? true : null, 20000);
  check('restart replays cinematic', intro2 === true, '');
  const done = await poll(() => {
    const g = window.__magnetBreak;
    return g.match && !g.match.paused && !document.querySelector('.mb-intro') ? true : null;
  }, 30000);
  check('natural video end -> match revealed', done === true, '');
}

// ---- 4. broken/missing video mid-session: must still resolve ------------------
if (WITH_VIDEO) {
  const { rmSync } = await import('node:fs');
  rmSync(DIST_CLIP, { force: true });
  await page.evaluate(() => { window.__magnetBreak.restart(); });
  // cached reachability lets the overlay open, then the <video> error path
  // must still release the match (poster/loader -> ARENA READY -> fade)
  const fallback = await poll(() => {
    const g = window.__magnetBreak;
    return g.match && !g.match.paused && !document.querySelector('.mb-intro') ? true : null;
  }, 15000);
  check('broken video still releases match', fallback === true, '');
}

check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

console.log(`\n${pass} passed, ${fail} failed`);
await browser.close();
server.kill();
process.exit(fail ? 1 : 0);

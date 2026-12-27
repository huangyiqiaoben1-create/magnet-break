// Capture real gameplay footage and encode it as the match-loading cinematic.
// Records the WebGL canvas via captureStream + MediaRecorder (webm), then
// transcodes to H.264 MP4 + WebP poster with ffmpeg-static.
// Usage: node scripts/capture-loading.mjs   (requires `npm run build` first)
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import ffmpegPath from 'ffmpeg-static';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-output');
mkdirSync(OUT, { recursive: true });
const PORT = 4196;
const URL = `http://localhost:${PORT}/`;
const CLIP_DIR = path.join(ROOT, 'public', 'assets', 'cinematics', 'loading');
const BROWSERS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];
const exe = BROWSERS.find((p) => existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RECORD_SECONDS = 9;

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
  // real GPU (ANGLE/D3D11) — swiftshader renders ~1.5fps and is useless for footage
  args: ['--use-angle=d3d11', '--enable-gpu', '--mute-audio', '--no-sandbox', '--window-size=1920,1080'],
  defaultViewport: { width: 1920, height: 1080 },
});
const page = await browser.newPage();

await page.evaluateOnNewDocument(() => { try { if (!localStorage.getItem('mb_settings_v1')) localStorage.setItem('mb_settings_v1', JSON.stringify({ __v: 2, language: 'en' })); } catch {} });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));

await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__magnetBreak && window.__magnetBreak.mode === 'menu', { timeout: 30000 });
await sleep(800);

// ---- start a busy bot match ---------------------------------------------------
await page.evaluate(() => {
  const g = window.__magnetBreak;
  g.onStartMatch({
    mode: 'taiman', map: 'factory', weapon: 'vector', secondary: 'repulse',
    ability: 'overdrive', difficulty: 'normal', name: 'REC', aimAssist: 0,
  });
});
await page.waitForFunction(() => {
  const g = window.__magnetBreak;
  return g.match && !g.match.paused;
}, { timeout: 30000 });
await sleep(2500); // let the battle develop

// ---- record the canvas ---------------------------------------------------------
await page.evaluate((secs) => {
  const canvas = document.querySelector('canvas');
  const stream = canvas.captureStream(30);
  const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) =>
    window.MediaRecorder.isTypeSupported(m));
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 12_000_000 });
  window.__chunks = [];
  rec.ondataavailable = (e) => { if (e.data.size) window.__chunks.push(e.data); };
  rec.start(250);
  window.__rec = rec;
  window.__recSecs = secs;
}, RECORD_SECONDS);

// inject movement so the camera isn't static: advance, strafe, hop
const recStart = Date.now();
const keys = ['w', 'w', 'w', 'a', 'd', 'space', 'w', 'd', 'w', 'a', 'w', 'space'];
for (const k of keys) {
  if (Date.now() - recStart > RECORD_SECONDS * 1000 - 800) break;
  if (k === 'space') await page.keyboard.press('Space');
  else {
    await page.keyboard.down(k);
    await sleep(650);
    await page.keyboard.up(k);
  }
}
// pad out to the full record length
const remaining = RECORD_SECONDS * 1000 - (Date.now() - recStart);
if (remaining > 0) await sleep(remaining);

const webm = await page.evaluate(async () => {
  const rec = window.__rec;
  const done = new Promise((r) => { rec.onstop = r; });
  rec.stop();
  await done;
  const blob = new Blob(window.__chunks, { type: 'video/webm' });
  const buf = await blob.arrayBuffer();
  let bin = '';
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
});
await browser.close();
server.kill();

const webmPath = path.join(OUT, 'loading.webm');
writeFileSync(webmPath, Buffer.from(webm, 'base64'));
console.log(`captured ${(webm.length * 0.75 / 1e6).toFixed(1)}MB webm`);

// ---- transcode to H.264 MP4 + poster ------------------------------------------
mkdirSync(CLIP_DIR, { recursive: true });
const mp4Path = path.join(CLIP_DIR, 'MB_MATCH_LOADING.mp4');
const posterPath = path.join(CLIP_DIR, 'MB_MATCH_LOADING_POSTER.webp');
execFileSync(ffmpegPath, [
  '-y', '-i', webmPath,
  '-vf', 'scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=30',
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '19', '-preset', 'slow', '-an',
  '-movflags', '+faststart',
  mp4Path,
], { stdio: 'inherit' });
execFileSync(ffmpegPath, [
  '-y', '-ss', '2.5', '-i', mp4Path, '-frames:v', '1',
  '-vf', 'scale=1280:720', '-c:v', 'libwebp', '-quality', '82',
  posterPath,
], { stdio: 'inherit' });

console.log('DONE ->', mp4Path, '+', posterPath);

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import puppeteer from 'puppeteer-core';
import { existsSync } from 'node:fs';
const ROOT = join(import.meta.dirname, '..');
const MIME = { '.mp4': 'video/mp4', '.png': 'image/png' };
const server = http.createServer(async (req, res) => {
  try {
    const p = join(ROOT, decodeURIComponent(req.url.split('?')[0]));
    const data = await readFile(p);
    const range = req.headers.range;
    if (range) {
      const m = /bytes=(\d+)-(\d*)/.exec(range);
      if (m) {
        const start = Number(m[1]);
        const end = m[2] ? Math.min(Number(m[2]), data.length - 1) : data.length - 1;
        res.writeHead(206, {
          'content-type': MIME[extname(p)] ?? 'application/octet-stream',
          'access-control-allow-origin': '*',
          'content-range': `bytes ${start}-${end}/${data.length}`,
          'accept-ranges': 'bytes',
          'content-length': end - start + 1,
        });
        res.end(data.subarray(start, end + 1));
        return;
      }
    }
    res.writeHead(200, { 'content-type': MIME[extname(p)] ?? 'application/octet-stream', 'access-control-allow-origin': '*', 'accept-ranges': 'bytes', 'content-length': data.length });
    res.end(data);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(4899, r));
const exe = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const browser = await puppeteer.launch({ executablePath: exe, headless: 'new' });
const page = await browser.newPage();
await page.evaluateOnNewDocument(() => { try { if (!localStorage.getItem('mb_settings_v1')) localStorage.setItem('mb_settings_v1', JSON.stringify({ __v: 2, language: 'en' })); } catch {} });
for (const f of process.argv.slice(2)) {
  const info = await page.evaluate(async (u) => {
    const v = document.createElement('video');
    v.preload = 'auto'; v.muted = true; v.crossOrigin = 'anonymous'; v.src = u;
    await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = () => rej(new Error('load')); setTimeout(() => rej(new Error('timeout')), 20000); });
    const times = [0.1, v.duration * 0.25, v.duration * 0.5, v.duration * 0.75, Math.max(0.1, v.duration - 0.2)];
    const frames = [];
    for (const t of times) {
      await new Promise((res) => { v.onseeked = res; v.currentTime = t; });
      const c = document.createElement('canvas');
      c.width = 480; c.height = Math.round(480 * v.videoHeight / v.videoWidth);
      c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
      frames.push(c.toDataURL('image/jpeg', 0.7));
    }
    let audio = 'unknown';
    try { if ('mozHasAudio' in v) audio = v.mozHasAudio; else if (v.audioTracks) audio = v.audioTracks.length > 0; } catch {}
    return { dur: +v.duration.toFixed(2), w: v.videoWidth, h: v.videoHeight, audio, frames };
  }, `http://localhost:4899/${f}`);
  console.log(`== ${f} dur=${info.dur} ${info.w}x${info.h} audio=${info.audio}`);
  info.frames.forEach((d, i) => {
    const b64 = d.split(',')[1];
    writeFileSync(join(ROOT, 'test-output', `${f}-f${i}.jpg`), Buffer.from(b64, 'base64'));
  });
}
await browser.close();
server.close();

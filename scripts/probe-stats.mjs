import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import puppeteer from 'puppeteer-core';
const ROOT = join(import.meta.dirname, '..');
const MIME = { '.mp4': 'video/mp4' };
const server = http.createServer(async (req, res) => {
  try {
    const p = join(ROOT, decodeURIComponent(req.url.split('?')[0]));
    const data = await readFile(p);
    const range = req.headers.range;
    if (range) {
      const m = /bytes=(\d+)-(\d*)/.exec(range);
      if (m) {
        const s = +m[1]; const e = m[2] ? Math.min(+m[2], data.length - 1) : data.length - 1;
        res.writeHead(206, { 'content-type': 'video/mp4', 'access-control-allow-origin': '*', 'content-range': `bytes ${s}-${e}/${data.length}`, 'accept-ranges': 'bytes', 'content-length': e - s + 1 });
        res.end(data.subarray(s, e + 1)); return;
      }
    }
    res.writeHead(200, { 'content-type': 'video/mp4', 'access-control-allow-origin': '*', 'accept-ranges': 'bytes', 'content-length': data.length });
    res.end(data);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(4897, r));
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: 'new' });
const page = await browser.newPage();
await page.evaluateOnNewDocument(() => { try { if (!localStorage.getItem('mb_settings_v1')) localStorage.setItem('mb_settings_v1', JSON.stringify({ __v: 2, language: 'en' })); } catch {} });
for (const f of process.argv.slice(2)) {
  const r = await page.evaluate(async (u) => {
    const v = document.createElement('video');
    v.preload = 'auto'; v.muted = true; v.crossOrigin = 'anonymous'; v.src = u;
    await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = () => rej(new Error('load')); setTimeout(() => rej(new Error('timeout')), 20000); });
    const stats = [];
    for (let i = 0; i <= 10; i++) {
      const t = (v.duration * i) / 10;
      await new Promise((res) => { v.onseeked = res; v.currentTime = Math.max(0.05, t); });
      const c = document.createElement('canvas'); c.width = 64; c.height = 36;
      const g = c.getContext('2d'); g.drawImage(v, 0, 0, 64, 36);
      const d = g.getImageData(0, 0, 64, 36).data;
      let r = 0, gg = 0, b = 0, lum = 0, sat = 0;
      for (let j = 0; j < d.length; j += 4) {
        r += d[j]; gg += d[j + 1]; b += d[j + 2];
        lum += 0.2126 * d[j] + 0.7152 * d[j + 1] + 0.0722 * d[j + 2];
        const mx = Math.max(d[j], d[j + 1], d[j + 2]), mn = Math.min(d[j], d[j + 1], d[j + 2]);
        sat += mx ? (mx - mn) / mx : 0;
      }
      const n = d.length / 4;
      stats.push([Math.round(r / n), Math.round(gg / n), Math.round(b / n), Math.round(lum / n), +(sat / n).toFixed(2)]);
    }
    return { dur: +v.duration.toFixed(2), w: v.videoWidth, h: v.videoHeight, stats };
  }, `http://localhost:4897/${f}`);
  console.log(`== ${f} dur=${r.dur} ${r.w}x${r.h}`);
  r.stats.forEach((s, i) => console.log(`  t${(i / 10 * r.dur).toFixed(1)}s rgb(${s[0]},${s[1]},${s[2]}) lum${s[3]} sat${s[4]}`));
}
await browser.close(); server.close();

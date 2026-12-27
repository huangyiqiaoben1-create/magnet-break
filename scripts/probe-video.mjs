import puppeteer from 'puppeteer-core';
import { existsSync } from 'node:fs';
import path from 'node:path';
const exe = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find((p) => existsSync(p));
const browser = await puppeteer.launch({ executablePath: exe, headless: 'new' });
const page = await browser.newPage();
await page.evaluateOnNewDocument(() => { try { if (!localStorage.getItem('mb_settings_v1')) localStorage.setItem('mb_settings_v1', JSON.stringify({ __v: 2, language: 'en' })); } catch {} });
const root = path.resolve(import.meta.dirname, '..').split(path.sep).join('/');
for (const f of process.argv.slice(2)) {
  const url = 'file:///' + root + '/' + f;
  const r = await page.evaluate(async (u) => {
    const v = document.createElement('video');
    v.preload = 'metadata'; v.muted = true; v.src = u;
    await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = () => rej(new Error('load fail')); setTimeout(() => rej(new Error('timeout')), 15000); });
    let audio = 'unknown';
    try { if ('mozHasAudio' in v) audio = v.mozHasAudio; else if (v.audioTracks) audio = v.audioTracks.length > 0; } catch { /* ignore */ }
    return { dur: +v.duration.toFixed(2), w: v.videoWidth, h: v.videoHeight, audio };
  }, url).catch((e) => ({ err: String(e) }));
  console.log(f, JSON.stringify(r));
}
await browser.close();

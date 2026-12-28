import { spawn } from 'node:child_process';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { existsSync } from 'node:fs';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = 4398;
const URL = `http://localhost:${PORT}/`;
const exe = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].find((p) => existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn(process.execPath, [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
for (let i = 0; i < 80; i++) { try { const r = await fetch(URL); if (r.ok) break; } catch {} await sleep(250); }
await sleep(500);
const browser = await puppeteer.launch({ executablePath: exe, headless: 'new' });
const page = await browser.newPage();
page.on('console', (m) => console.log('CON', m.type(), m.text().slice(0, 200)));
page.on('pageerror', (e) => console.log('ERR', String(e).slice(0, 300)));
await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
await sleep(2000);
const res = await page.evaluate(async () => {
  const out = {};
  try {
    const r = await fetch('assets/env/kloppenheim_06_1k.hdr');
    out.fetchStatus = r.status;
    out.fetchType = r.headers.get('content-type');
    const buf = await r.arrayBuffer();
    out.bytes = buf.byteLength;
    out.magic = Array.from(new Uint8Array(buf.slice(0, 10))).map((b) => String.fromCharCode(b)).join('');
  } catch (e) { out.fetchErr = String(e); }
  try {
    const mod = await import('/node_modules/.vite/deps/three__examples_jsm_loaders_HDRLoader__js.js').catch((e) => ({ err: String(e) }));
    out.modKeys = mod ? Object.keys(mod).slice(0, 5) : null;
  } catch (e) { out.modErr = String(e); }
  return out;
});
console.log(JSON.stringify(res, null, 1));
await browser.close();
server.kill();

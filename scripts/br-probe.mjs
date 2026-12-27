// BR map sanity probe — boots a local BR match and dumps scene/terrain stats.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = 4196;
const BROWSERS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];
const exe = BROWSERS.find((p) => existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn(process.execPath, [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
for (let i = 0; i < 80; i++) { try { const r = await fetch(`http://localhost:${PORT}/`); if (r.ok) break; } catch {} await sleep(250); }
await sleep(500);
const browser = await puppeteer.launch({ executablePath: exe, headless: 'new', args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--mute-audio', '--no-sandbox', '--window-size=960,540'], defaultViewport: { width: 960, height: 540 } });
const page = await browser.newPage();

await page.evaluateOnNewDocument(() => { try { if (!localStorage.getItem('mb_settings_v1')) localStorage.setItem('mb_settings_v1', JSON.stringify({ __v: 2, language: 'en' })); } catch {} });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__magnetBreak && window.__magnetBreak.mode === 'menu', { timeout: 30000 });
await sleep(500);
const stats = await page.evaluate(() => {
  window.__magnetBreak.startMatch({ mode: 'battleroyale', map: 'battleroyale', weapon: 'vector', secondary: 'gauntlets', ability: 'overload', difficulty: 'normal', name: 'T', aimAssist: false, primaryColor: '#fff', secondaryColor: '#f00', battle: { maxPlayers: 29 } });
  return new Promise((res) => {
    const iv = setInterval(() => {
      const m = window.__magnetBreak.match;
      if (!m || m.finished) return;
      if (m.players?.length) {
        clearInterval(iv);
        const scene = m.scene ?? m.built?.scene;
        let meshes = 0, instanced = 0;
        scene?.traverse?.((o) => { if (o.isInstancedMesh) instanced++; else if (o.isMesh) meshes++; });
        const b = m.built.result.bounds;
        const drops = m.built.result.dropPoints ?? [];
        const chests = m.built.result.chests ?? [];
        const rs = drops.map((d) => Math.hypot(d.pos[0], d.pos[2]));
        res({
          players: m.players.length,
          meshes, instanced,
          bounds: b,
          drops: drops.length,
          dropR: [Math.min(...rs).toFixed(0), Math.max(...rs).toFixed(0)],
          chests: chests.length,
          kills: drops.slice(0, 5).map((d) => d.pos.map((v) => +v.toFixed(1))),
          localY: m.local.position.y.toFixed(1),
        });
      }
    }, 200);
    setTimeout(() => { clearInterval(iv); res({ timeout: true }); }, 25000);
  });
});
console.log(JSON.stringify(stats, null, 1));
await browser.close();
server.kill();
process.exit(0);

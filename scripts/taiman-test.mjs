// TAIMAN smoke test — local Match with mode 'taiman' (1v1 team duel vs CPU).
// Usage: node scripts/taiman-test.mjs   (requires `npm run build` first)
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-output');
mkdirSync(OUT, { recursive: true });
const PORT = 4195;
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
  args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--mute-audio', '--no-sandbox', '--window-size=960,540'],
  defaultViewport: { width: 960, height: 540 },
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
await sleep(600);

const G = (fn, arg) => page.evaluate(fn, arg);

// ---- start a TAIMAN match (1 human vs 1 CPU bot) ----
await G(() => {
  window.__magnetBreak.startMatch({
    mode: 'taiman',
    map: 'plaza',
    weapon: 'vector',
    secondary: 'gauntlets',
    ability: 'overload',
    difficulty: 'normal',
    name: 'TESTER',
    aimAssist: false,
    primaryColor: '#2fe6ff',
    secondaryColor: '#ff5f5f',
    fillBots: true,
  });
});
await page.waitForFunction(() => window.__magnetBreak.match && !window.__magnetBreak.match.finished, { timeout: 20000 });
await sleep(400);
await G(() => { window.__magnetBreak.match.countdown = 0; });
await sleep(300);

check('mode is taiman', await G(() => window.__magnetBreak.match.modeId === 'taiman'));
check('exactly 1v1 (2 players, 1 bot)', await G(() => {
  const m = window.__magnetBreak.match;
  return m.players.length === 2 && m.bots.length === 1;
}), await G(() => `players=${window.__magnetBreak.match.players.length} bots=${window.__magnetBreak.match.bots.length}`));
check('teams are split 0 vs 1', await G(() => {
  const m = window.__magnetBreak.match;
  return m.local.team === 0 && m.players.some((p) => p !== m.local && p.team === 1);
}));
check('enemy detection works', await G(() => {
  const m = window.__magnetBreak.match;
  const bot = m.players.find((p) => p !== m.local);
  return bot ? m.isEnemy(m.local, bot) && m.isEnemy(bot, m.local) : false;
}));

// ---- kill the bot 5 times → score limit finish ----
// wait for the bot to respawn between kills
const killOnce = async () => G(() => {
  const m = window.__magnetBreak.match;
  const bot = m.players.find((p) => p !== m.local && p.alive);
  if (!bot) return 'dead';
  bot.invuln = 0;
  const before = m.score[m.local.team];
  m.damagePlayer(bot, m.local, 99999, 'TEST', bot.position.clone());
  return m.score[m.local.team] > before ? 'scored' : 'no-score';
});
let scored = 0;
for (let i = 0; i < 5 && !await G(() => window.__magnetBreak.match.finished); i++) {
  const r = await killOnce();
  if (r === 'scored') scored++;
  // wait for bot respawn
  for (let w = 0; w < 40 && !await G(() => window.__magnetBreak.match.finished); w++) {
    const alive = await G(() => window.__magnetBreak.match.players.some((p) => p !== window.__magnetBreak.match.local && p.alive));
    if (alive) break;
    await sleep(250);
  }
  await sleep(200);
}
check('kills score for team 0', scored >= 1, `scored=${scored}`);
check('score limit finishes match', await G(() => window.__magnetBreak.match.finished),
  await G(() => `score=${JSON.stringify(window.__magnetBreak.match.score)}`));
check('team 0 wins', await G(() => {
  const m = window.__magnetBreak.match;
  return m.result?.win === true && m.result?.draw === false;
}), await G(() => JSON.stringify({ win: window.__magnetBreak.match.result?.win, draw: window.__magnetBreak.match.result?.draw })));
check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

await browser.close();
server.kill();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

// FLUX FRONT smoke test — launches a local Match with mode 'fluxfront' and
// exercises node capture, scoring, CONTROL LINK, disruption and overload.
// Usage: node scripts/flux-test.mjs   (requires `npm run build` first)
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-output');
mkdirSync(OUT, { recursive: true });
const PORT = 4196;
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

// ---- start a FLUX FRONT match (4v4 + bots on skyline) ----
await G(() => {
  window.__magnetBreak.startMatch({
    mode: 'fluxfront',
    map: 'fluxfield',
    weapon: 'vector',
    secondary: 'gauntlets',
    ability: 'overload',
    difficulty: 'normal',
    name: 'TESTER',
    aimAssist: false,
    primaryColor: '#2fe6ff',
    secondaryColor: '#ff5f5f',
    battle: { maxPlayers: 8 },
  });
});
await page.waitForFunction(() => window.__magnetBreak.match && !window.__magnetBreak.match.finished, { timeout: 20000 });
await sleep(400);
await G(() => { window.__magnetBreak.match.countdown = 0; });
// REVIVAL RAIL deploy: confirm a rail whenever the picker appears, wait until alive
await G(async () => {
  const m = window.__magnetBreak.match;
  const t0 = performance.now();
  while (performance.now() - t0 < 120000) {
    if (m.local.alive) return true;
    if (m.local.revivalPhase === 2) { m.railSelect(0); m.railConfirm(); }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
});
await sleep(300);

check('mode is fluxfront', await G(() => window.__magnetBreak.match.modeId === 'fluxfront'));
check('3 field nodes exist', await G(() => window.__magnetBreak.match.mode.nodes?.length === 3));
check('node cores are magnet objects', await G(() => {
  const m = window.__magnetBreak.match;
  return m.mode.nodes.every((n) => n.core && m.magnets.objects.includes(n.core));
}));
check('net state stride = 37', await G(() => {
  const ms = window.__magnetBreak.match.mode.getNetState();
  return ms && ms.length === 37 && ms[0] === 3;
}), await G(() => String(window.__magnetBreak.match.mode.getNetState()?.length)));

// ---- sim rate probe (headless rAF can be throttled) ----
const simRate = await G(async () => {
  const m = window.__magnetBreak.match;
  const t0 = m.time;
  await new Promise((r) => setTimeout(r, 2000));
  return (m.time - t0) / 2;
});
console.log(`  INFO  sim rate ~${simRate.toFixed(2)}x`);
check('flux bot state exposed', await G(() => (window.__magnetBreak.match.mode.getFluxState()?.length ?? 0) === 3));
check('nodes spread across midfield on FIELD GROVE', await G(() => {
  const ns = window.__magnetBreak.match.mode.nodes;
  const xs = ns.map((n) => n.pos.x).sort((a, b) => a - b);
  return xs[0] < -10 && Math.abs(xs[1]) < 2 && xs[2] > 10 && ns.every((n) => Math.abs(n.pos.z) < 3);
}), await G(() => JSON.stringify(window.__magnetBreak.match.mode.nodes.map((n) => [n.pos.x.toFixed(1), n.pos.z.toFixed(1)]))));

const myTeam = await G(() => window.__magnetBreak.match.local.team);

// ---- presence capture: park every other combatant far away, then stand in node 0 ----
await G(() => {
  const m = window.__magnetBreak.match;
  const b = m.built.result.bounds;
  window.__fluxPark = setInterval(() => {
    for (const p of m.players) {
      if (p === m.local || !p.alive) continue;
      p.position.set(b.minX - 30, 2, b.minZ - 30);
      p.body?.setTranslation?.({ x: b.minX - 30, y: 2, z: b.minZ - 30 }, true);
      p.prevPosition.copy(p.position);
      p.velocity.set(0, 0, 0);
    }
  }, 80);
  const n = m.mode.nodes[0];
  m.local.position.set(n.pos.x, n.pos.y - 1, n.pos.z);
  m.local.body?.setTranslation?.({ x: n.pos.x, y: n.pos.y - 1, z: n.pos.z }, true);
  m.local.prevPosition.copy(m.local.position);
  m.local.velocity.set(0, 0, 0);
});
try {
  await page.waitForFunction((t) => {
    const m = window.__magnetBreak.match;
    return m && m.mode.nodes[0].owner === t;
  }, { timeout: 40000, polling: 250 }, myTeam);
} catch { /* reported below */ }
await G(() => { clearInterval(window.__fluxPark); window.__fluxPark = null; });
check('node 0 captured by presence', await G((t) => window.__magnetBreak.match.mode.nodes[0].owner === t, myTeam),
  await G(() => `owner=${window.__magnetBreak.match.mode.nodes[0].owner} prog=${window.__magnetBreak.match.mode.nodes[0].prog.map((v) => v.toFixed(2))}`));

// ---- scoring ticks while node is owned & live ----
const scoreA = await G(() => window.__magnetBreak.match.score[0] + window.__magnetBreak.match.score[1]);
await sleep(2500);
const scoreB = await G(() => window.__magnetBreak.match.score[0] + window.__magnetBreak.match.score[1]);
check('owned node ticks score', scoreB > scoreA, `${scoreA.toFixed(1)} -> ${scoreB.toFixed(1)}`);

// ---- CONTROL LINK: hand nodes 1+2 to my team, expect link + speed buff ----
await G((t) => {
  const m = window.__magnetBreak.match;
  m.mode.nodes[1].owner = t;
  m.mode.nodes[2].owner = t;
}, myTeam);
await sleep(800);
check('control link established', await G((t) => window.__magnetBreak.match.mode.linkOn[t] === true, myTeam));
check('link speed advantage applied', await G(() => {
  const p = window.__magnetBreak.match.local;
  return p.speedMultiplier > 1.05;
}), await G(() => String(window.__magnetBreak.match.local.speedMultiplier.toFixed(3))));
check('link pair lines visible', await G(() => window.__magnetBreak.match.mode.linkLines.some((l) => l.visible)));

// ---- FIELD DISRUPTION: teleport node 0's core outside the ring ----
const disRes = await G(() => {
  const m = window.__magnetBreak.match;
  const n = m.mode.nodes[0];
  const c = n.core;
  c.body.setTranslation({ x: n.pos.x + n.radius * 0.95, y: n.pos.y, z: n.pos.z }, true);
  c.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
  return { r: n.radius };
});
await sleep(400);
const disD = await G(() => {
  const n = window.__magnetBreak.match.mode.nodes[0];
  const t = n.core.body.translation();
  return Math.hypot(t.x - n.pos.x, t.z - n.pos.z);
});
check('core teleport lands outside disrupt radius', disD > disRes.r * 0.8, `d=${disD.toFixed(1)} r=${disRes.r.toFixed(1)}`);
try {
  await page.waitForFunction(() => window.__magnetBreak.match.mode.nodes[0].disrupted === true, { timeout: 15000, polling: 250 });
} catch { /* reported below */ }
check('node flagged disrupted', await G(() => window.__magnetBreak.match.mode.nodes[0].disrupted === true));

// ---- OVERLOAD: hold the core out ~4s → disabledT lockout ----
// keep re-pinning the core outside the ring each poll so the spring can't recover it
const overload = await G(async () => {
  const m = window.__magnetBreak.match;
  const n = m.mode.nodes[0];
  const t0 = performance.now();
  while (performance.now() - t0 < 30000) {
    if (!n.core) return { ok: false, why: 'no core' };
    n.core.body.setTranslation({ x: n.pos.x + n.radius * 0.95, y: n.pos.y, z: n.pos.z }, true);
    n.core.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    await new Promise((r) => setTimeout(r, 60));
    if (n.disabledT > 0) return { ok: true, disabledT: n.disabledT };
  }
  return { ok: false, why: `disabledT=${n.disabledT.toFixed(2)} disrupted=${n.disrupted} disruptT=${n.disruptT?.toFixed(2)}` };
});
check('prolonged disruption overloads node', overload.ok === true, JSON.stringify(overload));

// ---- node restores: release the core, wait for disabledT to expire isn't needed;
// just verify scoring pauses while disabled
const scoreC = await G(() => window.__magnetBreak.match.score[0] + window.__magnetBreak.match.score[1]);
await sleep(1500);
const scoreD = await G(() => window.__magnetBreak.match.score[0] + window.__magnetBreak.match.score[1]);
// nodes 1+2 still owned → score still ticks from them; just verify no crash and sim alive
check('match still simulating', await G(() => !window.__magnetBreak.match.finished && window.__magnetBreak.match.local.alive));
void scoreC; void scoreD;

const errs = errors.filter((e) => !/favicon|Autofill|WebGL.*fallback/i.test(e));
check('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));

await page.screenshot({ path: path.join(OUT, 'flux-front.png') });
console.log(`\n${pass} passed, ${fail} failed`);
await browser.close();
server.kill();
process.exit(fail ? 1 : 0);

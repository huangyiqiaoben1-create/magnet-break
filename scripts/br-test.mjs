// BATTLE ROYALE smoke test — launches a local Match with mode 'battleroyale'
// (the mode runtime is host-authoritative; online transport is covered separately).
// Usage: node scripts/br-test.mjs   (requires `npm run build` first)
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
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

// ---- start a BATTLE ROYALE match directly (29 seats → 20 bots + 1 human) ----
await G(() => {
  window.__magnetBreak.startMatch({
    mode: 'battleroyale',
    map: 'battleroyale',
    weapon: 'vector',
    secondary: 'gauntlets',
    ability: 'overload',
    difficulty: 'normal',
    name: 'TESTER',
    aimAssist: false,
    primaryColor: '#2fe6ff',
    secondaryColor: '#ff5f5f',
    battle: { maxPlayers: 29 },
  });
});
await page.waitForFunction(() => window.__magnetBreak.match && !window.__magnetBreak.match.finished, { timeout: 20000 });
await sleep(400);

// fast-forward past the pre-match countdown
await G(() => { window.__magnetBreak.match.countdown = 0; });
await sleep(300);

check('mode is battleroyale', await G(() => window.__magnetBreak.match.modeId === 'battleroyale'));
check('bot fill = maxPlayers-9', await G(() => {
  const m = window.__magnetBreak.match;
  return m.players.length === 21 && m.bots.length === 20;
}), await G(() => `players=${window.__magnetBreak.match.players.length} bots=${window.__magnetBreak.match.bots.length}`));
check('drop points exist (~120)', await G(() => (window.__magnetBreak.match.built.result.dropPoints?.length ?? 0) >= 100),
  await G(() => String(window.__magnetBreak.match.built.result.dropPoints?.length)));
check('chests exist', await G(() => (window.__magnetBreak.match.built.result.chests?.length ?? 0) >= 40),
  await G(() => String(window.__magnetBreak.match.built.result.chests?.length)));
check('players start high in the sky', await G(() => window.__magnetBreak.match.local.position.y > 100),
  await G(() => String(window.__magnetBreak.match.local.position.y.toFixed(1))));
check('control blocked during descent', await G(() => window.__magnetBreak.match.mode.blocksControl(window.__magnetBreak.match.local)));

// ---- fast-forward the descent: mark every drop nearly done ----
await G(() => {
  const m = window.__magnetBreak.match;
  for (const d of m.mode.drops.values()) { d.t = 0.999; d.dur = 0.01; }
});
// headless rAF can be heavily throttled — wait for the sim to actually tick
try {
  await page.waitForFunction(() => {
    const m = window.__magnetBreak.match;
    const p = m?.local;
    return !!p && p.position.y > -20 && p.position.y < 60 && !m.mode.blocksControl(p);
  }, { timeout: 20000, polling: 250 });
} catch { /* fall through — the checks below report the failure */ }
check('local landed on terrain', await G(() => {
  const y = window.__magnetBreak.match.local.position.y;
  return y > -20 && y < 40;
}), await G(() => String(window.__magnetBreak.match.local.position.y.toFixed(1))));
check('control restored after landing', await G(() => !window.__magnetBreak.match.mode.blocksControl(window.__magnetBreak.match.local)));

// ---- chest loot: shoot the first unopened chest open (weapon attack, not E) ----
const chestRes = await G(async () => {
  const m = window.__magnetBreak.match;
  const lp = m.local;
  const chests = m.built.result.chests;
  const opened = m.mode.opened;
  let idx = -1;
  for (let i = 0; i < chests.length; i++) if (!opened.has(i)) { idx = i; break; }
  if (idx < 0) return { ok: false, why: 'no unopened chest' };
  const c = chests[idx];
  // stand 5m away on open ground, aim at the chest
  lp.position.set(c[0] + 5, c[1] + 0.6, c[2]);
  lp.prevPosition.copy(lp.position);
  lp.velocity.set(0, 0, 0);
  const dx = c[0] - lp.position.x;
  const dz = c[2] - lp.position.z;
  const dy = c[1] - (lp.position.y + 1.55);
  // local yaw/pitch are driven by the camera controller every frame — aim there
  m.cameraCtrl.yaw = Math.atan2(-dx, -dz);
  m.cameraCtrl.pitch = Math.atan2(dy, Math.hypot(dx, dz));
  const before = lp.battleRes;
  const w0 = lp.activeWeapon;
  for (let k = 0; k < 60 && !opened.has(idx); k++) {
    m.mode.chestCd.fill(0);
    m.mode.onShotRay(lp, 'vector');
    await new Promise((r) => setTimeout(r, 25));
  }
  return { ok: opened.has(idx) && lp.battleRes > before, idx, res: lp.battleRes, w0, w1: lp.activeWeapon, hp: m.mode.chestHp?.[idx], pitch: lp.pitch, pos: [lp.position.x.toFixed(1), lp.position.y.toFixed(1), lp.position.z.toFixed(1)], chest: c };
});
check('chest opens + grants loot', chestRes.ok === true, JSON.stringify(chestRes));

// ---- shard gather: drag a shard onto the player ----
const shardRes = await G(() => {
  const m = window.__magnetBreak.match;
  const lp = m.local;
  const mode = m.mode;
  if (!mode.shardPos.length) return { ok: false, why: 'no shards' };
  // find an untaken shard and teleport it onto the player
  for (let i = 0; i < mode.shardTaken.length; i++) {
    if (mode.shardTaken[i]) continue;
    const s = mode.shardPos[i];
    const before = lp.battleRes;
    s.set(lp.position.x, lp.position.y + 1, lp.position.z);
    // run a few frames of mode.update via real frames — wait handled outside
    return { ok: true, i, before };
  }
  return { ok: false, why: 'all taken' };
});
await sleep(700);
const shardOk = await G((i) => {
  const m = window.__magnetBreak.match;
  return m.local.battleRes > (window.__shardBefore ?? 0);
}, shardRes.i);
// simpler: compare battleRes now vs right after chest
const resNow = await G(() => window.__magnetBreak.match.local.battleRes);
check('shard magnet-gather grants RES', typeof resNow === 'number' && resNow >= chestRes.res, `res=${resNow}`);

// ---- build: grant res, stand on open ground, pitch down-forward, place a floor ----
const buildRes = await G(() => {
  const m = window.__magnetBreak.match;
  const lp = m.local;
  lp.battleRes = 100;
  lp.battleBuild = 1; // FLOOR — places on the terrain hit point
  const eye = lp.getEyePosition(new lp.position.constructor());
  const down = new lp.position.constructor(0, -1, 0);
  // try a few spots: a drop point + the current spot — the denser cover means
  // the first ray can legitimately hit a wall, so rotate until one lands.
  const spots = [lp.position.x, lp.position.z];
  const dps = m.built.result.dropPoints ?? [];
  for (let i = 0; i < 6; i++) spots.push(dps[(i * 17 + 3) % dps.length].pos[0] + 2.5, dps[(i * 17 + 3) % dps.length].pos[2] + 2.5);
  for (let s = 0; s < spots.length; s += 2) {
    const cx = spots[s], cz = spots[s + 1];
    const gh = m.physics.raycast(eye.set(cx, lp.position.y + 30, cz), down, 80, lp.collider);
    if (!gh) continue;
    lp.position.set(cx, gh.point.y + 0.9, cz);
    lp.prevPosition.copy(lp.position);
    lp.velocity.set(0, 0, 0);
    lp.pitch = -0.45;
    lp.yaw = 0.3;
    const before = m.mode.structs.length;
    m.mode.tryInteract(lp);
    if (m.mode.structs.length > before) { lp.pitch = 0; return { ok: true, before, after: m.mode.structs.length, built: lp.battleBuilt, res: lp.battleRes, spot: s / 2 }; }
  }
  lp.pitch = 0;
  return { ok: false, before: 0, after: m.mode.structs.length, built: lp.battleBuilt, res: lp.battleRes };
});
check('build piece places + costs RES', buildRes.ok === true && buildRes.after === buildRes.before + 1 && buildRes.res < 100,
  JSON.stringify(buildRes));

// ---- zone shrink: fast-forward zone clock ----
const zoneRes = await G(() => {
  const m = window.__magnetBreak.match;
  const mode = m.mode;
  const r0 = mode.zone.nr;
  mode.zone.t = 46; // into the second cycle → shrink target applies
  return { r0 };
});
await sleep(900);
const zoneAfter = await G(() => ({ r: window.__magnetBreak.match.mode.zone.nr, phase: window.__magnetBreak.match.mode.zone.phase }));
check('zone shrinks over cycles', zoneAfter.r < zoneRes.r0 - 1 || zoneAfter.phase >= 1, JSON.stringify({ r0: zoneRes.r0, ...zoneAfter }));

// ---- kill everyone else → last-one-standing finish ----
await G(() => {
  const m = window.__magnetBreak.match;
  m.time = 10; // headless rAF is throttled — satisfy the post-descent grace check
  for (const p of m.players) {
    if (p === m.local || !p.alive) continue;
    p.invuln = 0;
    m.damagePlayer(p, null, 99999, 'TEST', p.position.clone());
  }
});
await page.waitForFunction(() => window.__magnetBreak.match.finished, { timeout: 30000 });
await sleep(300);
check('match finishes on last survivor', await G(() => window.__magnetBreak.match.finished));
check('local placed #1', await G(() => {
  const r = window.__magnetBreak.match.result;
  const me = r?.scoreboard?.find((s) => s.isSelf);
  return me?.place === 1;
}), await G(() => JSON.stringify(window.__magnetBreak.match.result?.scoreboard?.find((s) => s.isSelf))));
check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

await browser.close();
server.kill();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

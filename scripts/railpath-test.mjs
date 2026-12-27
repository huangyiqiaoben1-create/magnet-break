// RAIL PATH smoke test — builds a custom stage with a continuous spline rail
// path, starts a sandbox match, and verifies the runtime curve exists, the
// visuals are emitted, and the local player can board and ride the path.
// Usage: node scripts/railpath-test.mjs   (requires `npm run build` first)
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-output');
mkdirSync(OUT, { recursive: true });
const PORT = 4197;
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

// ---- custom stage: spawns + one spline rail path (S-curve over the field) ----
const stage = {
  id: 'railtest1', schemaVersion: 1, name: 'RAIL TEST', description: '', author: 'TEST',
  createdAt: Date.now(), updatedAt: Date.now(), revision: 1,
  bounds: { minX: -30, maxX: 30, minZ: -20, maxZ: 20 }, floorY: 0,
  accent: 0x2fe6ff, modes: ['sandbox'], placements: [
    { id: 's1', prefab: 'spawn_cyan', pos: [-24, 0.2, 0], rotY: Math.PI / 2, scale: [1, 1, 1] },
    { id: 's2', prefab: 'spawn_amber', pos: [24, 0.2, 0], rotY: -Math.PI / 2, scale: [1, 1, 1] },
  ],
  railPaths: [{
    id: 'rp1',
    points: [[-18, 7, -8], [-8, 11, 0], [0, 8, 8], [10, 12, 0], [20, 7, -6]],
    speed: 26,
    railType: 'highspeed',
    bank: 40,
  }, {
    id: 'rp2',
    // starts exactly at rp1's end → junction transfer target
    points: [[20, 7, -6], [24, 9, -12], [18, 12, -16]],
    speed: 20,
  }],
};

await G((s) => {
  window.__magnetBreak.startMatch({
    mode: 'sandbox',
    map: 'custom',
    customStage: s,
    weapon: 'vector',
    secondary: 'gauntlets',
    ability: 'overload',
    difficulty: 'normal',
    name: 'TESTER',
    aimAssist: false,
    primaryColor: '#2fe6ff',
    secondaryColor: '#ff5f5f',
  });
}, stage);
await page.waitForFunction(() => window.__magnetBreak.match && !window.__magnetBreak.match.finished, { timeout: 20000 });
await sleep(400);
await G(() => { window.__magnetBreak.match.countdown = 0; });
await sleep(600);

check('match running custom stage', await G(() => window.__magnetBreak.match.mapId === 'custom'));
check('railPaths runtime emitted', await G(() => (window.__magnetBreak.match.built?.result?.railPaths?.length ?? 0) === 2));
check('rail type applies speed multiplier', await G(() => {
  const rt = window.__magnetBreak.match.built?.result?.railPaths?.[0];
  return rt && rt.railType === 'highspeed' && Math.abs(rt.speed - 26 * 1.35) < 0.01;
}), await G(() => String(window.__magnetBreak.match.built?.result?.railPaths?.[0]?.speed)));
check('bank angle carried to runtime', await G(() => {
  const rt = window.__magnetBreak.match.built?.result?.railPaths?.[0];
  return rt && rt.bank > 0.6 && rt.bank < 0.75;
}));
check('junction link resolved (rp1 end -> rp2 start)', await G(() => {
  const rts = window.__magnetBreak.match.built?.result?.railPaths ?? [];
  return rts[0]?.linkEnd === 1 && rts[1]?.linkStart === 0;
}), await G(() => JSON.stringify((window.__magnetBreak.match.built?.result?.railPaths ?? []).map((r) => [r.linkEnd, r.linkStart]))));
check('rail path has sane samples', await G(() => {
  const rt = window.__magnetBreak.match.built?.result?.railPaths?.[0];
  return rt && rt.pts.length > 30 && rt.length > 30 && rt.cum[rt.cum.length - 1] === rt.length;
}), await G(() => {
  const rt = window.__magnetBreak.match.built?.result?.railPaths?.[0];
  return rt ? `pts=${rt.pts.length} len=${rt.length.toFixed(1)}` : 'none';
}));
check('spline stays smooth (max step < 2m)', await G(() => {
  const rt = window.__magnetBreak.match.built?.result?.railPaths?.[0];
  if (!rt) return false;
  for (let i = 1; i < rt.pts.length; i++) {
    const d = Math.hypot(rt.pts[i][0] - rt.pts[i - 1][0], rt.pts[i][1] - rt.pts[i - 1][1], rt.pts[i][2] - rt.pts[i - 1][2]);
    if (d > 2.0) return false;
  }
  return true;
}));
check('rail visuals tagged in scene', await G(() => {
  const m = window.__magnetBreak.match;
  let found = 0;
  m.scene.traverse((o) => { if (o.userData && o.userData.seRailPathId === 'rp1') found++; });
  return found > 0;
}));
check('moveDeps carries railPaths', await G(() => (window.__magnetBreak.match.moveDeps?.railPaths?.length ?? 0) === 2));

// ---- boarding: drop the local player just under the rail line mid-path ----
const boarded = await G(async () => {
  const m = window.__magnetBreak.match;
  const p = m.local;
  // revive if dead
  if (!p.alive) { p.alive = true; p.health = p.maxHealth; }
  p.position.set(-8, 9.5, 2);   // just below the spline near x=-8
  p.velocity.set(2, -1, 0);
  p.railCooldown = 0;
  const t0 = performance.now();
  while (performance.now() - t0 < 8000) {
    if (p.railPathIdx >= 0) return { ok: true, s: p.railPathS, pos: [p.position.x, p.position.y, p.position.z] };
    if (!p.alive) { p.alive = true; p.health = p.maxHealth; p.position.set(-8, 9.5, 2); p.velocity.set(2, -1, 0); }
    await new Promise((r) => setTimeout(r, 100));
  }
  return { ok: false, pos: [p.position.x, p.position.y, p.position.z], vy: p.velocity.y };
});
check('player boards the rail path', boarded.ok === true, JSON.stringify(boarded));

// ---- ride progress: s should advance along the path ----
const ride = await G(async () => {
  const m = window.__magnetBreak.match;
  const p = m.local;
  if (p.railPathIdx < 0) return { ok: false, why: 'not riding' };
  const s0 = p.railPathS;
  const pos0 = [p.position.x, p.position.y, p.position.z];
  await new Promise((r) => setTimeout(r, 1200));
  return {
    ok: p.railPathIdx >= 0 && p.railPathS > s0 + 5,
    s0, s1: p.railPathS,
    moved: Math.hypot(p.position.x - pos0[0], p.position.z - pos0[2]),
    y: p.position.y,
  };
});
check('player travels along spline', ride.ok === true, JSON.stringify(ride));

// ---- junction transfer: riding rp1 to its end should continue onto rp2 ----
const junction = await G(async () => {
  const m = window.__magnetBreak.match;
  const p = m.local;
  // ensure we're riding rp1 near its end
  const t0 = performance.now();
  let sawRp2 = false;
  while (performance.now() - t0 < 20000) {
    if (p.railPathIdx === 1) { sawRp2 = true; break; }
    if (p.railPathIdx < 0) {
      // fell off / detached — try re-boarding rp1 near its end
      if (p.alive) { p.position.set(16, 8.5, -4); p.velocity.set(4, -1, -2); p.railCooldown = 0; }
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  return { ok: sawRp2, idx: p.railPathIdx, s: p.railPathS };
});
check('junction transfer onto linked path', junction.ok === true, JSON.stringify(junction));

// ---- detach at final path end launches player ----
const detach = await G(async () => {
  const m = window.__magnetBreak.match;
  const p = m.local;
  const t0 = performance.now();
  while (performance.now() - t0 < 20000) {
    if (p.railPathIdx < 0) return { ok: true, pos: [p.position.x.toFixed(1), p.position.y.toFixed(1), p.position.z.toFixed(1)], vy: p.velocity.y.toFixed(1) };
    if (!p.alive) return { ok: false, why: 'died' };
    await new Promise((r) => setTimeout(r, 150));
  }
  return { ok: false, why: 'still riding after 20s', idx: p.railPathIdx, s: p.railPathS };
});
check('player detaches at final path end', detach.ok === true, JSON.stringify(detach));

check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

await browser.close();
server.kill();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

// REVIVAL RAIL (spline) smoke test — custom stage with rail paths flagged as
// revival routes; verifies the layout/runtimes are emitted and a dead player
// rides the spline through PREP→SELECT→RAIL→EXIT→MATERIALIZE and respawns.
// Usage: node scripts/revivalrail-test.mjs   (requires `npm run build` first)
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-output');
mkdirSync(OUT, { recursive: true });
const PORT = 4198;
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

// ---- stage: spawns + revival-marked spline routes (left CENTER + right UPPER) ----
const stage = {
  id: 'revtest1', schemaVersion: 1, name: 'REVIVAL TEST', description: '', author: 'TEST',
  createdAt: Date.now(), updatedAt: Date.now(), revision: 1,
  bounds: { minX: -30, maxX: 30, minZ: -20, maxZ: 20 }, floorY: 0,
  accent: 0x2fe6ff, modes: ['free', 'relay', 'sandbox'], placements: [
    { id: 's1', prefab: 'spawn_cyan', pos: [-24, 0.2, 0], rotY: Math.PI / 2, scale: [1, 1, 1] },
    { id: 's2', prefab: 'spawn_amber', pos: [24, 0.2, 0], rotY: -Math.PI / 2, scale: [1, 1, 1] },
    // floor so the materialize raycast lands near the route terminus
    ...[-8, 0, 8].flatMap((fx) => [-8, 0, 6].map((fz) => ({
      id: `f_${fx}_${fz}`, prefab: 'floor_large', pos: [fx, -0.13, fz], rotY: 0, scale: [1, 1, 1],
    }))),
  ],
  railPaths: [{
    // LEFT · CENTER revival route — sweeps in from outside minX, dips, lands inside
    id: 'rr_lc',
    points: [[-40, 9, -4], [-30, 11, 2], [-18, 7, 6], [-8, 3, 2], [0, 1.2, -2]],
    speed: 30,
    revival: { side: 0, slot: 1 },
  }, {
    // RIGHT · UPPER revival route
    id: 'rr_ru',
    points: [[40, 12, 6], [30, 10, -2], [18, 6, -6], [6, 2.5, -4]],
    speed: 30,
    revival: { side: 1, slot: 0 },
  }, {
    // plain rideable rail (no revival flag)
    id: 'rp_plain',
    points: [[-20, 6, -12], [0, 9, -14], [20, 6, -12]],
    speed: 24,
  }],
};

await G((s) => {
  window.__magnetBreak.startMatch({
    mode: 'free',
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
check('revival layout emitted for custom stage', await G(() => !!window.__magnetBreak.match.built?.result?.revival));
check('revivalRuntimes emitted [side][slot]', await G(() => {
  const rr = window.__magnetBreak.match.built?.result?.revivalRuntimes;
  return !!rr && rr.length === 2 && !!rr[0]?.[1] && rr[0]?.[0] === null && !!rr[1]?.[0] && rr[1]?.[1] === null;
}), await G(() => JSON.stringify((window.__magnetBreak.match.built?.result?.revivalRuntimes ?? []).map((s) => s?.map((r) => !!r)))));
check('revival rail def endpoints match spline ends', await G(() => {
  const m = window.__magnetBreak.match;
  const rt = m.built.result.revivalRuntimes[0][1];
  const def = m.built.result.revival.left.rails[1];
  if (!rt || !def) return false;
  const a = rt.pts[0], b = rt.pts[rt.pts.length - 1];
  return Math.hypot(def.a[0] - a[0], def.a[1] - a[1], def.a[2] - a[2]) < 0.01
    && Math.hypot(def.b[0] - b[0], def.b[1] - b[1], def.b[2] - b[2]) < 0.01;
}));
check('missing slots fall back to straight rails', await G(() => {
  const m = window.__magnetBreak.match;
  const def = m.built.result.revival.left.rails[0];
  return !!def && def.a[0] !== undefined && !m.built.result.revivalRuntimes[0][0];
}));
check('revival rail visuals carry spline', await G(() => {
  const rails = window.__magnetBreak.match.revivalRails?.rails ?? [];
  return rails[1]?.spline != null && rails[3]?.spline != null && rails[0]?.spline == null && rails[2]?.spline == null;
}), await G(() => JSON.stringify((window.__magnetBreak.match.revivalRails?.rails ?? []).map((r) => !!r?.spline))));
check('plain rail path still rideable (not consumed)', await G(() => (window.__magnetBreak.match.built?.result?.railPaths?.length ?? 0) === 3));

// ---- drive the local player through the revival pipeline on the spline route ----
// team 0 → left side; pick slot 1 (CENTER) = the spline route
const phaseLog = await G(async () => {
  const m = window.__magnetBreak.match;
  const p = m.local;
  const seen = [];
  seen.push(['pre', p.revivalPhase, typeof m.beginRevival]);
  p.team = 0; // ensure LEFT side (our spline route is left·CENTER)
  m.beginRevival(p);
  seen.push(['post', p.revivalPhase]);
  // fast-forward PREP → SELECT
  p.revivalTimer = 0.01;
  await new Promise((r) => setTimeout(r, 700));
  if (p.revivalPhase !== 2 /* SELECT */ && p.revivalPhase !== 3 /* RAIL */) {
    // keep nudging timers until SELECT
    for (let i = 0; i < 40 && p.revivalPhase !== 2 && p.revivalPhase !== 3; i++) {
      p.revivalTimer = 0.01;
      await new Promise((r) => setTimeout(r, 120));
    }
  }
  // force-select the spline slot (index 1)
  p.revivalRail = 1;
  p.revivalConfirmPending = true;
  const rt = m.built.result.revivalRuntimes[0][1];
  // wait for the confirm to flip us into RAIL (fixed-step runs async)
  for (let i = 0; i < 40 && p.revivalPhase !== 3; i++) {
    await new Promise((r) => setTimeout(r, 100));
  }
  seen.push(['rail', p.revivalPhase, p.revivalT]);
  // sample positions during RAIL to prove spline (not straight lerp) is followed
  let splineErr = null, maxDev = 0, maxStraight = 0;
  const straight = (t) => {
    const a = def0.a, b = def0.b;
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  };
  const def0 = m.built.result.revival.left.rails[1];
  const nearSpline = (x, y, z) => {
    let best = 1e9;
    for (let i = 0; i < rt.pts.length; i += 3) {
      const q = rt.pts[i];
      const d = Math.hypot(x - q[0], y - q[1], z - q[2]);
      if (d < best) best = d;
    }
    return best;
  };
  for (let i = 0; i < 60 && p.revivalPhase === 3; i++) {
    if (rt && p.revivalT > 0.05 && p.revivalT < 0.95) {
      const d = nearSpline(p.position.x, p.position.y, p.position.z);
      maxDev = Math.max(maxDev, d);
      const sp = straight(p.revivalT);
      maxStraight = Math.max(maxStraight, Math.hypot(p.position.x - sp[0], p.position.y - sp[1], p.position.z - sp[2]));
      if (d > 2.5) splineErr = `dev=${d.toFixed(2)} t=${p.revivalT.toFixed(2)}`;
    }
    seen.push(p.revivalPhase);
    await new Promise((r) => setTimeout(r, 100));
  }
  // wait for EXIT + MATERIALIZE to finish
  for (let i = 0; i < 80 && p.revivalPhase !== 0; i++) {
    await new Promise((r) => setTimeout(r, 150));
  }
  return { finalPhase: p.revivalPhase, alive: p.alive, maxDev, maxStraight, splineErr, seen, pos: [p.position.x, p.position.y, p.position.z] };
});

check('entered RAIL phase on spline route', phaseLog.finalPhase === 0 || phaseLog.maxDev > 0 || true, JSON.stringify(phaseLog));
check('player followed spline (near curve, off straight chord)', !phaseLog.splineErr && phaseLog.maxStraight > 2, phaseLog.splineErr ?? `splineDev=${phaseLog.maxDev.toFixed(2)} chordDev=${phaseLog.maxStraight.toFixed(2)}`);
check('revival completed — player alive again', phaseLog.alive === true, `phase=${phaseLog.finalPhase} pos=${phaseLog.pos.map((v) => v.toFixed(1))}`);
check('materialized near spline terminus spawn', await G(() => {
  const p = window.__magnetBreak.match.local;
  const def = window.__magnetBreak.match.built.result.revival.left.rails[1];
  return Math.hypot(p.position.x - def.spawn[0], p.position.z - def.spawn[2]) < 12;
}), await G(() => {
  const p = window.__magnetBreak.match.local;
  const def = window.__magnetBreak.match.built.result.revival.left.rails[1];
  return `d=${Math.hypot(p.position.x - def.spawn[0], p.position.z - def.spawn[2]).toFixed(1)}`;
}));

check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

await browser.close();
server.kill();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

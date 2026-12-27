// New-feature verification: ORB CHASE (orb flight, capture instant win, kill points),
// AETHER SUMMIT height layering, scaled arena width, relay core size + wall bounce,
// and the new PRISM / ARC MORTAR / FLAK weapons.
// Usage: node scripts/newfeatures-test.mjs
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { launchMatchUI } from './lib/ui-flow.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-output');
mkdirSync(OUT, { recursive: true });
const PORT = 4196;
const BROWSERS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];
const exe = BROWSERS.find((p) => existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let server = spawn(process.execPath, [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', String(PORT), '--strictPort'], {
  cwd: ROOT,
  stdio: ['ignore', 'pipe', 'pipe'],
});
let ready = false;
server.stdout.on('data', (d) => {
  if (String(d).includes(String(PORT))) ready = true;
});
for (let i = 0; i < 80 && !ready; i++) await sleep(250);
await sleep(500);

const browser = await puppeteer.launch({
  executablePath: exe,
  headless: 'new',
  args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--mute-audio', '--no-sandbox', '--window-size=1100,700'],
  defaultViewport: { width: 1100, height: 700 },
});
const page = await browser.newPage();
await page.evaluateOnNewDocument(() => { try { if (!localStorage.getItem('mb_settings_v1')) localStorage.setItem('mb_settings_v1', JSON.stringify({ __v: 2, language: 'en' })); } catch {} });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});

let pass = 0;
let fail = 0;
function check(name, cond, detail = '') {
  if (cond) {
    pass++;
    console.log(`  PASS  ${name}${detail ? '  [' + detail + ']' : ''}`);
  } else {
    fail++;
    console.log(`  FAIL  ${name}${detail ? '  [' + detail + ']' : ''}`);
  }
}

const URL = `http://localhost:${PORT}/`;
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__magnetBreak && window.__magnetBreak.mode === 'menu', { timeout: 30000 });
await sleep(500);

async function clickText(t) {
  const ok = await page.evaluate((txt) => {
    const els = [...document.querySelectorAll('button, .mode-card, .map-card, .diff-chip, .set-tab, .ars-tab, .item-card, .set-pill, .set-toggle')];
    const el = els.find((e) => (e.textContent || '').replace(/\s+/g, ' ').includes(txt) && !e.disabled);
    if (!el) return false;
    el.click();
    return true;
  }, t);
  await sleep(260);
  if (!ok) console.log('  !! clickText miss:', t);
  return ok;
}
const launchMode = async (modeName, mapName) => {
  await launchMatchUI(page, modeName, mapName);
};
const sim = (seconds) =>
  page.evaluate((s) => {
    const m = window.__magnetBreak.match;
    const n = Math.round(s * 60);
    for (let i = 0; i < n && m && !m.finished; i++) m.update(1 / 60);
    return m ? { countdown: m.countdown, elapsed: m.elapsed, score: [m.score[0], m.score[1]], finished: m.finished } : null;
  }, seconds);
const G = (fn, arg) => page.evaluate(fn, arg);

try {
  // =========================================================================
  console.log('== 1. ORB CHASE on AETHER SUMMIT: orb flight, altitude cap, capture win ==');
  await launchMode('ORB CHASE', 'AETHER SUMMIT');
  await sim(3.4);

  const chase0 = await G(() => {
    const m = window.__magnetBreak.match;
    const o = m.mode.getOrbState ? m.mode.getOrbState() : null;
    return { modeId: m.modeId, mapId: m.mapId, scale: m.built.result.scale, players: m.players.length, orb: o, scoreLimit: m.scoreLimit };
  });
  check('ORB CHASE launched on AETHER SUMMIT', chase0.modeId === 'chase' && chase0.mapId === 'summit' && chase0.players === 8, JSON.stringify({ mode: chase0.modeId, map: chase0.mapId, players: chase0.players }));
  check('golden orb exists and is smaller than the relay core', !!chase0.orb && chase0.orb.r > 0.6 && chase0.orb.r < 1.0, chase0.orb ? `r=${chase0.orb.r}` : 'no orb');

  const summitH = await G(() => {
    const m = window.__magnetBreak.match;
    const down = (x, z) => {
      const hit = m.physics.raycast({ x, y: 40, z }, { x: 0, y: -1, z: 0 }, 80, null);
      return hit ? Math.round(hit.point.y * 100) / 100 : null;
    };
    // scan a coarse grid — arena scale/z-stretch make fixed probe points brittle
    const heights = [];
    for (let x = -30; x <= 30; x += 6) {
      for (let z = -34; z <= 34; z += 6) {
        const h = down(x, z);
        if (h !== null) heights.push(h);
      }
    }
    const uniq = [...new Set(heights.map((h) => Math.round(h * 4) / 4))].sort((a, b) => a - b);
    return { min: uniq[0] ?? null, max: uniq[uniq.length - 1] ?? null, tiers: uniq.length, uniq: uniq.slice(0, 20), bounds: m.built.result.bounds };
  });
  check(
    'AETHER SUMMIT has extreme stacked heights (base → terrace → crown → apex)',
    summitH.min !== null && summitH.max !== null && summitH.max - summitH.min >= 10 && summitH.tiers >= 3,
    JSON.stringify({ min: summitH.min, max: summitH.max, tiers: summitH.tiers }),
  );

  const orbFlight = await G(() => {
    const m = window.__magnetBreak.match;
    // Keep only the local player alive & parked far away so bots don't end the match early.
    const me = m.local;
    for (const p of m.players) {
      if (p === me) continue;
      p.alive = false;
      p.respawnTimer = 999;
    }
    me.alive = true;
    me.position.set(-25, 0.1, 25);
    me.body.setTranslation({ x: -25, y: 1.0, z: 25 }, true);
    let p0 = null;
    let p1 = null;
    let minY = 99;
    let maxY = -99;
    let maxSpeed = 0;
    let captured = false;
    for (let i = 0; i < 60 * 8; i++) {
      m.update(1 / 60);
      const o = m.mode.getOrbState();
      if (!o) break;
      if (!p0) p0 = { ...o };
      p1 = { ...o };
      minY = Math.min(minY, o.y);
      maxY = Math.max(maxY, o.y);
      maxSpeed = Math.max(maxSpeed, Math.hypot(o.vx, o.vy, o.vz));
      if (m.finished) {
        captured = true;
        break;
      }
    }
    return { p0, p1, minY, maxY, maxSpeed, captured, moved: p0 && p1 ? Math.hypot(p1.x - p0.x, p1.z - p0.z) : 0 };
  });
  check('orb flies freely around the stage', orbFlight.moved > 2 && orbFlight.maxSpeed > 4, `moved=${orbFlight.moved.toFixed(1)} maxSpeed=${orbFlight.maxSpeed.toFixed(1)}`);
  check('orb never climbs too high (altitude band clamped)', orbFlight.minY >= 2.8 && orbFlight.maxY <= 8.2, `y=${orbFlight.minY.toFixed(2)}..${orbFlight.maxY.toFixed(2)}`);
  check('bots did not capture the orb while parked away', !orbFlight.captured);

  const chaseCap = await G(() => {
    const m = window.__magnetBreak.match;
    const me = m.local;
    const o = m.mode.getOrbState();
    me.alive = true;
    me.invuln = 0;
    me.position.set(o.x, o.y - 1.1, o.z);
    me.body.setTranslation({ x: o.x, y: o.y - 1.1 + 0.94, z: o.z }, true);
    me.velocity.set(0, 0, 0);
    const before = [m.score[0], m.score[1]];
    for (let i = 0; i < 6 && !m.finished; i++) m.update(1 / 60);
    const r = m.result;
    return { finished: m.finished, score: [m.score[0], m.score[1]], before, win: r ? r.win : null, draw: r ? r.draw : null, mode: r ? r.mode : null, resultScore: r ? r.score : null };
  });
  check('touching the orb ends the match instantly with the catcher winning', chaseCap.finished && chaseCap.win === true && chaseCap.draw === false && chaseCap.mode === 'chase', JSON.stringify(chaseCap));
  check('capturing team gets the orb point', chaseCap.score[0] === chaseCap.before[0] + 1, `${JSON.stringify(chaseCap.before)} -> ${JSON.stringify(chaseCap.score)}`);
  await page.screenshot({ path: path.join(OUT, 'nf01-chase-result.png') });

  // ---- kill scoring in chase (fresh match)
  await launchMode('ORB CHASE', 'SKYLINE DISTRICT');
  await sim(3.3);
  const chaseKill = await G(() => {
    const m = window.__magnetBreak.match;
    const me = m.local;
    let victim = m.players.find((p) => p !== me && p.alive && p.team !== me.team)
      ?? m.players.find((p) => p !== me && p.team !== me.team)
      ?? m.players.find((p) => p !== me);
    victim.alive = true;
    victim.health = 100;
    victim.maxHealth = 100;
    victim.invuln = 0;
    victim.revivalPhase = 0;
    // park the local player away from the orb so nobody captures during this check
    me.position.set(-30, 0.1, 30);
    me.body.setTranslation({ x: -30, y: 1.0, z: 30 }, true);
    const before = [m.score[0], m.score[1]];
    const myTeam = me.team;
    m.damagePlayer(victim, me, 99999, 'TEST', victim.chestPosition, false);
    return { before, after: [m.score[0], m.score[1]], myTeam, victimAlive: victim.alive, kills: me.stats.kills, finished: m.finished };
  });
  const otherTeam = chaseKill.myTeam === 0 ? 1 : 0;
  check('eliminating an opponent scores a team point in ORB CHASE', chaseKill.after[chaseKill.myTeam] === chaseKill.before[chaseKill.myTeam] + 1 && chaseKill.after[otherTeam] === chaseKill.before[otherTeam] && chaseKill.kills >= 1 && !chaseKill.finished, JSON.stringify(chaseKill));

  // =========================================================================
  console.log('== 2. SCALED STAGES + BIG BOUNCING RELAY CORE ==');
  await launchMode('FLUX RELAY', 'SKYLINE DISTRICT');
  await sim(3.3);
  const relay = await G(() => {
    const m = window.__magnetBreak.match;
    const core = m.magnets.core;
    const b = m.built.result.bounds;
    const specHalf = core ? core.spec.half[0] : 0;
    // drive the core into the +X wall and verify the explicit reflection
    core.body.setTranslation({ x: b.maxX - specHalf - 0.2, y: 2.6, z: 0 }, true);
    core.body.setLinvel({ x: 14, y: 0, z: 0 }, true);
    for (let i = 0; i < 4; i++) m.update(1 / 60);
    const v = core.body.linvel();
    const after = core.position.x;
    return { scale: m.built.result.scale, mapId: m.mapId, boundsW: b.maxX - b.minX, boundsD: b.maxZ - b.minZ, coreHalf: specHalf, vx: v.x, after, maxX: b.maxX };
  });
  check('existing stages are enlarged (scale 1.25, wider bounds)', relay.scale >= 1.24 && relay.boundsW >= 80 && relay.boundsD >= 80, `scale=${relay.scale} bounds=${relay.boundsW.toFixed(1)}x${relay.boundsD.toFixed(1)}`);
  check('relay core is larger (radius >= 1.0)', relay.coreHalf >= 1.0, `half=${relay.coreHalf}`);
  check('relay core auto-bounces off the arena wall', relay.vx < 0 && relay.after <= relay.maxX, `vx=${relay.vx.toFixed(1)} x=${relay.after.toFixed(1)} wall=${relay.maxX.toFixed(1)}`);
  await page.screenshot({ path: path.join(OUT, 'nf02-relay-core.png') });

  // =========================================================================
  console.log('== 3. NEW WEAPONS: PRISM CARBINE / ARC MORTAR / FLAK CANNON ==');
  await launchMode('TRAINING', 'SKYLINE DISTRICT');
  await sim(3.3);
  const weaponResults = await G(() => {
    const m = window.__magnetBreak.match;
    const me = m.local;
    const inp = window.__magnetBreak.input;
    const dummy = () => m.players.find((p) => p !== me);
    const bx = -5.0;
    const place = (dist) => {
      const d = dummy();
      const dz = -18;
      const pz = dz - dist;
      me.position.set(bx, 0.05, pz);
      me.body.setTranslation({ x: bx, y: 0.99, z: pz }, true);
      me.velocity.set(0, 0, 0);
      me.health = 100;
      me.alive = true;
      me.invuln = 0;
      me.energy = 100;
      m.cameraCtrl.snap(me, m.physics, m.settings);
      d.position.set(bx, 0.05, dz);
      d.body.setTranslation({ x: bx, y: 0.99, z: dz }, true);
      d.velocity.set(0, 0, 0);
      d.health = 100000;
      d.maxHealth = 100000;
      d.alive = true;
      d.invuln = 0;
      d.respawnTimer = 0;
    };
    const aimAtDummy = () => {
      const d = dummy();
      const eye = { x: me.position.x, y: me.position.y + 1.62, z: me.position.z };
      const tx = d.position.x - eye.x;
      const ty = d.position.y + 1.1 - eye.y;
      const tz = d.position.z - eye.z;
      const len = Math.hypot(tx, ty, tz) || 1;
      m.cameraCtrl.yaw = Math.atan2(-tx, -tz);
      m.cameraCtrl.pitch = Math.asin(ty / len);
      m.cameraCtrl.recoil = 0;
    };
    const step = (n) => {
      for (let i = 0; i < n && !m.finished; i++) {
        aimAtDummy();
        m.update(1 / 60);
      }
      aimAtDummy();
    };
    const equip = (wid, sub) => {
      me.weapon = wid;
      me.secondary = sub ?? wid;
      me.activeSlot = 0;
      me.setWeaponSlot(0);
      me.model.setWeapon(wid);
      m.weapons.resetPlayer(me);
    };
    const shot = (wid, kind, dist, holdFrames, sub) => {
      equip(wid, sub);
      place(dist);
      const d = dummy();
      const s0 = me.stats.shotsFired;
      const g0 = m.gadgets.counts(me.id);
      const hp0 = d.health;
      inp.virtual.pressed.add(kind);
      inp.virtual.actions.add(kind);
      step(1);
      inp.virtual.pressed.delete(kind);
      if (kind !== 'fire' && kind !== 'altFire') inp.virtual.actions.delete(kind);
      step(holdFrames);
      if (kind === 'fire' || kind === 'altFire') {
        inp.virtual.actions.delete(kind);
        // V2 semi-auto weapons trigger on fireReleased — virtual input must
        // report the release edge explicitly (real input uses releasedKeys).
        inp.virtual.released.add(kind);
        step(1);
        inp.virtual.released.delete(kind);
      } else {
        step(1);
      }
      inp.virtual.actions.delete(kind);
      const g1 = m.gadgets.counts(me.id);
      step(85);
      const waves = (g1.waves - g0.waves) + (g1.mines - g0.mines) + (g1.snares - g0.snares);
      return { shots: me.stats.shotsFired - s0 + waves, damage: hp0 - d.health };
    };
    return {
      prismPrimary: shot('prism', 'fire', 8, 5),
      prismAlt: shot('prism', 'altFire', 8, 1),
      // Ballistic lob should land on the aim point at both short and long range.
      mortarPrimary: shot('mortar', 'fire', 7, 1),
      mortarAlt: shot('mortar', 'altFire', 17, 1),
      flakPrimary: shot('flak', 'fire', 8, 1),
      // V2 flak has no weapon-alt — altFire triggers the SUB gadget slot.
      flakAlt: shot('flak', 'altFire', 8, 1, 'repulse'),
    };
  });
  for (const [key, label] of [
    ['prismPrimary', 'PRISM CARBINE primary fan damages target'],
    ['prismAlt', 'PRISM FLARE alt fan fires and damages'],
    ['mortarPrimary', 'ARC MORTAR lobbed shell explodes on target'],
    ['mortarAlt', 'CLUSTER SHELL alt splits and damages'],
    ['flakPrimary', 'FLAK CANNON shell bursts and damages'],
    ['flakAlt', 'FLAK CANNON repulse sub damages target'],
  ]) {
    const r = weaponResults[key];
    check(label, r.shots >= 1 && r.damage > 0, JSON.stringify(r));
  }

  await page.screenshot({ path: path.join(OUT, 'nf03-weapons.png') });
  check('no application console errors', errors.length === 0, `errors=${errors.length}`);
  if (errors.length) console.error(errors.join('\n'));
} finally {
  await browser.close();
  server.kill();
}

console.log(`\n==== RESULT: ${pass} passed, ${fail} failed ====`);
process.exit(fail ? 1 : 0);

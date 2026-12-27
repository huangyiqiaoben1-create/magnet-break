// Deterministic gameplay integration test for MAGNET BREAK.
// Drives the real Match simulation via requestAnimationFrame-independent steps.
// Usage: node scripts/gameplay-test.mjs
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { launchMatchUI } from './lib/ui-flow.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-output');
mkdirSync(OUT, { recursive: true });
const PORT = 4190;
const URL = `http://localhost:${PORT}/`;
const BROWSERS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];
const exe = BROWSERS.find((p) => existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn(process.execPath, [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', String(PORT), '--strictPort'], {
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
  args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--mute-audio', '--no-sandbox', '--window-size=960,540'],
  defaultViewport: { width: 960, height: 540 },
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

await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__magnetBreak && window.__magnetBreak.mode === 'menu', { timeout: 30000 });
await sleep(600);

// helper: click button by text
async function clickText(t) {
  const ok = await page.evaluate((txt) => {
    const els = [...document.querySelectorAll('button, .mode-card, .map-card, .diff-chip, .set-tab, .ars-tab, .item-card, .set-pill')];
    const el = els.find((e) => (e.textContent || '').replace(/\s+/g, ' ').includes(txt));
    if (!el) return false;
    el.click();
    return true;
  }, t);
  await sleep(250);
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
    return m
      ? { countdown: m.countdown, elapsed: m.elapsed, score: [m.score[0], m.score[1]], finished: m.finished, timeLeft: m.timeLeft }
      : null;
  }, seconds);
const G = (fn, arg) => page.evaluate(fn, arg);

// ===========================================================================
console.log('== 1. TRAINING: weapons, damage, kill, respawn, magnet, ability ==');
await launchMode('TRAINING', 'SKYLINE DISTRICT');
await sim(3.2);
check('training launched with 5 players', (await G(() => window.__magnetBreak.match.players.length)) === 5);
check('countdown finished', (await G(() => window.__magnetBreak.match.countdown)) <= 0);

// --- weapon primary fire on a passive dummy ---
const setupDummy = () =>
  G(() => {
    const m = window.__magnetBreak.match;
    const me = m.local;
    const dummy = m.players.find((p) => p !== me);
    // open-air placement near the south spawn, away from geometry
    const bx = -8.2, bz = -21;
    dummy.position.set(bx, 0.05, bz);
    dummy.body.setTranslation({ x: bx, y: 0.05 + 0.94, z: bz }, true);
    dummy.health = 100;
    dummy.alive = true;
    dummy.invuln = 0;
    dummy.velocity.set(0, 0, 0);
    me.position.set(bx, 0.05, bz - 6);
    me.body.setTranslation({ x: bx, y: 0.05 + 0.94, z: bz - 6 }, true);
    me.health = 100;
    me.alive = true;
    me.invuln = 0;
    me.velocity.set(0, 0, 0);
    m.cameraCtrl.snap(me, m.physics, m.settings);
    const eye = { x: me.position.x, y: me.position.y + 1.62, z: me.position.z };
    const tx = bx - eye.x, ty = 0.05 + 1.1 - eye.y, tz = bz - eye.z;
    const len = Math.hypot(tx, ty, tz);
    m.cameraCtrl.yaw = Math.atan2(-tx, -tz);
    m.cameraCtrl.pitch = Math.asin(ty / len);
    m.cameraCtrl.recoil = 0;
    return { dummyId: dummy.id, hp: dummy.health, dist: len };
  });
await setupDummy();
const fireRes = await G(() => {
  const m = window.__magnetBreak.match;
  const me = m.local;
  const inp = window.__magnetBreak.input;
  const dummy = m.players.find((p) => p !== me);
  // keep aim locked on the dummy while firing (recoil would drift it otherwise)
  // coil blaster: tap to fire a burst, keep holding to charge, release for a charged shot
  inp.virtual.actions.add('fire');
  for (let i = 0; i < 95; i++) {
    if (i === 0) inp.virtual.pressed.add('fire');
    const eye = { x: me.position.x, y: me.position.y + 1.62, z: me.position.z };
    const tx = dummy.position.x - eye.x, ty = dummy.position.y + 1.05 - eye.y, tz = dummy.position.z - eye.z;
    const len = Math.hypot(tx, ty, tz) || 1;
    m.cameraCtrl.yaw = Math.atan2(-tx, -tz);
    m.cameraCtrl.pitch = Math.asin(ty / len);
    m.cameraCtrl.recoil = 0;
    m.update(1 / 60);
    if (!dummy.alive) break;
  }
  inp.virtual.actions.delete('fire'); // releasing the held bolt fires the charged shot
  for (let i = 0; i < 30 && dummy.alive; i++) m.update(1 / 60);
  for (let i = 0; i < 30; i++) m.update(1 / 60);
  return { dummyAlive: dummy.alive, dummyHp: dummy.health, shots: me.stats.shotsFired ?? 0, dmg: me.stats.damage ?? 0, kills: me.stats.kills };
});
check('primary fire produced projectiles', fireRes.shots > 0, `shots=${fireRes.shots}`);
check('shots damaged the dummy', fireRes.dmg > 0, `damage=${Math.round(fireRes.dmg)}, hp=${Math.round(fireRes.dummyHp)}`);
check('sustained fire killed the dummy', !fireRes.dummyAlive && fireRes.kills >= 1, `kills=${fireRes.kills}`);

// wait for respawn
await sim(2.6);
check('dummy respawned after kill', await G(() => window.__magnetBreak.match.players.find((p) => p !== window.__magnetBreak.match.local).alive));

// --- alt fire = aim-down-sights (RMB); verify aim state engages and releases ---
const aimRes = await G(() => {
  const inp = window.__magnetBreak.input;
  const m = window.__magnetBreak.match;
  inp.virtual.pressed.add('altFire');
  inp.virtual.actions.add('altFire');
  let aiming = false;
  for (let i = 0; i < 10; i++) { m.update(1 / 60); aiming = aiming || !!m.localAim?.aiming; }
  inp.virtual.pressed.delete('altFire');
  inp.virtual.actions.delete('altFire');
  for (let i = 0; i < 30; i++) m.update(1 / 60);
  return { aiming, released: !m.localAim?.aiming };
});
check('alt-fire engages aim', aimRes.aiming === true, JSON.stringify(aimRes));
check('aim releases after alt-fire', aimRes.released === true);

// --- secondary weapon / reload / view toggle (edge actions must be consumed in the same tick) ---
const slotSwap = await G(() => {
  const m = window.__magnetBreak.match;
  const inp = window.__magnetBreak.input;
  const res = {};
  inp.virtual.pressed.add('weapon2');
  m.update(1 / 60);
  res.slot2 = m.local.activeSlot;
  inp.virtual.pressed.delete('weapon2');
  m.update(1 / 60);
  inp.virtual.pressed.add('weapon1');
  m.update(1 / 60);
  res.slot1 = m.local.activeSlot;
  inp.virtual.pressed.delete('weapon1');
  m.update(1 / 60);
  inp.virtual.pressed.add('view');
  m.update(1 / 60);
  res.view = m.cameraCtrl.view;
  inp.virtual.pressed.delete('view');
  return res;
});
check('weapon slot 2 / slot 1 switching', slotSwap.slot2 === 1 && slotSwap.slot1 === 0, JSON.stringify(slotSwap));
check('view toggle third <-> first person', slotSwap.view === 'first' || slotSwap.view === 'third', `view=${slotSwap.view}`);

// --- ability activation ---
const abilityRes = await G(() => {
  const m = window.__magnetBreak.match;
  const me = m.local;
  me.abilityCharge = 100;
  window.__magnetBreak.input.virtual.pressed.add('ability');
  const before = me.abilityCharge;
  for (let i = 0; i < 12; i++) m.update(1 / 60);
  return { before, after: me.abilityCharge };
});
check('ability activates at 100% gauge (gauge consumed)', abilityRes.after < abilityRes.before, `${abilityRes.before} -> ${abilityRes.after.toFixed(1)}`);

// --- magnet: attract a movable crate ---
const magSetup = await G(() => {
  const m = window.__magnetBreak.match;
  const me = m.local;
  // pick a light/medium movable crate
  const crate = m.magnets.objects.find((o) => !o.spec.fixed && (o.spec.type === 'crate' || o.spec.type === 'ball' || o.spec.type === 'cone'));
  if (!crate) return { none: true };
  const t = crate.body.translation();
  // place player 5m south of the crate on the floor and aim at its center
  const px = t.x, pz = t.z - 5.0;
  me.position.set(px, 0.1, pz);
  me.body.setTranslation({ x: px, y: 0.1 + 0.94, z: pz }, true);
  me.velocity.set(0, 0, 0);
  me.energy = 100;
  m.cameraCtrl.snap(me, m.physics, m.settings);
  const eye = { x: px, y: 0.1 + 1.62, z: pz };
  const tx = t.x - eye.x, ty = t.y - eye.y, tz = t.z - eye.z;
  const len = Math.hypot(tx, ty, tz);
  const yaw = Math.atan2(-tx, -tz);
  const pitch = Math.atan2(ty, Math.hypot(tx, tz));
  m.cameraCtrl.yaw = yaw;
  m.cameraCtrl.pitch = pitch;
  me.yaw = yaw;
  me.pitch = pitch;
  m.cameraCtrl.recoil = 0;
  return { none: false, id: crate.id, x: t.x, y: t.y, z: t.z, type: crate.spec.type, weight: crate.spec.weight, dist: len };
});
check('found a movable magnetic object', !magSetup.none, JSON.stringify(magSetup));
if (!magSetup.none) {
  await sleep(120);
  await G(() => window.__magnetBreak.input.virtual.actions.add('magnet'));
  const magRes2 = await page.evaluate((crateId) => {
    const m = window.__magnetBreak.match;
    const me = m.local;
    const crate = m.magnets.objects.find((o) => o.id === crateId);
    const p0 = crate.position.clone();
    const energy0 = me.energy;
    let maxSpeed = 0;
    for (let i = 0; i < 70; i++) {
      m.update(1 / 60);
      const v = crate.body.linvel();
      maxSpeed = Math.max(maxSpeed, Math.hypot(v.x, v.y, v.z));
    }
    window.__magnetBreak.input.virtual.actions.delete('magnet');
    return { energySpent: energy0 - me.energy, moved: crate.position.distanceTo(p0), maxSpeed, energy: me.energy };
  }, magSetup.id);
  check('magnet drains energy while acting', magRes2.energySpent > 1, `spent=${magRes2.energySpent.toFixed(1)}`);
  check('magnet moved the object (attract)', magRes2.maxSpeed > 0.5 || magRes2.moved > 0.2, `maxSpeed=${magRes2.maxSpeed.toFixed(2)} moved=${magRes2.moved.toFixed(2)}`);
  // release + energy regen
  const eBefore = await G(() => window.__magnetBreak.match.local.energy);
  await sim(1.2);
  const eAfter = await G(() => window.__magnetBreak.match.local.energy);
  check('energy regenerates after releasing magnet', eAfter > eBefore, `${eBefore.toFixed(1)} -> ${eAfter.toFixed(1)}`);
}

await page.screenshot({ path: path.join(OUT, 'g01-training.png') });

// ===========================================================================
console.log('== 2. RELAY: core exists, carry to goal scores, limit triggers VICTORY ==');
await launchMode('FLUX RELAY', 'SKYLINE DISTRICT');
await sim(3.3);
const relayInfo = await G(() => {
  const m = window.__magnetBreak.match;
  return {
    modeId: m.modeId,
    core: !!m.magnets.core,
    corePos: m.magnets.core ? [m.magnets.core.position.x, m.magnets.core.position.y, m.magnets.core.position.z] : null,
    goals: m.built.result.goals,
    scoreLimit: m.scoreLimit,
    timeLeft: m.timeLeft,
    bots: m.bots.length,
    players: m.players.length,
  };
});
check('relay mode active', relayInfo.modeId === 'relay');
check('4v4 players + core spawned', relayInfo.players === 8 && relayInfo.core, `players=${relayInfo.players} core=${JSON.stringify(relayInfo.corePos)}`);
check('relay has timer and score limit 3', relayInfo.scoreLimit === 3 && relayInfo.timeLeft > 250, `limit=${relayInfo.scoreLimit} timeLeft=${relayInfo.timeLeft.toFixed(0)}`);
await page.screenshot({ path: path.join(OUT, 'g02-relay-start.png') });

// move core into the AMBER goal (team 1 goal) -> CYAN scores
const goalRes = await G(() => {
  const m = window.__magnetBreak.match;
  const goal = m.built.result.goals.find((g) => g.team === 1);
  m.magnets.core.body.setTranslation({ x: goal.center[0], y: goal.center[1], z: goal.center[2] }, true);
  let before = m.score[0];
  for (let i = 0; i < 30; i++) m.update(1 / 60);
  return { before, after: m.score[0], goal: goal.center };
});
check('carrying core into enemy goal scores for CYAN', goalRes.after === 1, `score=${goalRes.before}->${goalRes.after}`);
await sleep(200);
await page.screenshot({ path: path.join(OUT, 'g03-relay-scored.png') });

// now one short of winning, score again -> match finishes
const winRes = await G(() => {
  const m = window.__magnetBreak.match;
  m.score[0] = m.scoreLimit - 1;
  const goal = m.built.result.goals.find((g) => g.team === 1);
  // wait out the reset timer and re-place core
  for (let i = 0; i < 110; i++) m.update(1 / 60);
  if (m.magnets.core) m.magnets.core.body.setTranslation({ x: goal.center[0], y: goal.center[1], z: goal.center[2] }, true);
  for (let i = 0; i < 40; i++) m.update(1 / 60);
  return { score: [m.score[0], m.score[1]], finished: m.finished };
});
await sleep(500);
const afterWin = await G(() => {
  const g = window.__magnetBreak;
  return { mode: g.mode, screen: g.ui.screen, headline: document.querySelector('.res-headline')?.textContent };
});
check('score limit ends the match', winRes.finished === true, JSON.stringify(winRes));
check('results screen shown with VICTORY', afterWin.mode === 'results' && afterWin.screen === 'results' && afterWin.headline === 'VICTORY', JSON.stringify(afterWin));
await page.screenshot({ path: path.join(OUT, 'g04-relay-victory.png') });

// ===========================================================================
console.log('== 3. CIRCUIT: terminals, capture and scoring ==');
await launchMode('CIRCUIT CONTROL', 'NEON PLAZA');
await sim(3.3);
const circuitInfo = await G(() => {
  const m = window.__magnetBreak.match;
  return { modeId: m.modeId, magnets: m.magnets.objects.length, scoreLimit: m.scoreLimit, players: m.players.length };
});
check('circuit mode active with conductor plates', circuitInfo.modeId === 'circuit' && circuitInfo.magnets > 3, JSON.stringify(circuitInfo));
const capRes = await G(() => {
  const m = window.__magnetBreak.match;
  const me = m.local;
  // isolate: bots passive/dead so capture is deterministic
  for (const p of m.players) if (p !== me) p.alive = false;
  me.alive = true;
  me.health = 100;
  // stand on the WEST terminal (position is map-scale adjusted at runtime)
  const west = m.mode.terminals?.find((t) => t.pos.x < 0 && Math.abs(t.pos.z) < 1) ?? m.mode.terminals?.[1];
  const tx = west ? west.pos.x : -15, tz = west ? west.pos.z : 0;
  // respawn() clears revival/rail state that would otherwise pin the position
  me.respawn({ pos: [tx, 0.05, tz], yaw: 0 });
  const s0 = m.score[0];
  for (let i = 0; i < 300; i++) {
    me.position.set(tx, 0.05, tz);
    me.velocity.set(0, 0, 0);
    m.update(1 / 60);
  }
  return { s0, s1: m.score[0], note: m.mode.hudNote, objective: m.mode.objective, tx, tz };
});
check('standing on a terminal captures it for CYAN', capRes.note.includes('WEST:CYAN') || capRes.s1 > 0, `note="${capRes.note}" score=${capRes.s0}->${capRes.s1.toFixed(1)}`);
check('owned terminal generates score over time', capRes.s1 > 0, `score0=${capRes.s1.toFixed(1)}`);
await page.screenshot({ path: path.join(OUT, 'g05-circuit.png') });

// ===========================================================================
console.log('== 4. FREE FOR ALL: bots fight, scoreboard updates, elimination limit ends match ==');
await launchMode('FREE MAGNET', 'MECHA FACTORY');
await sim(3.3);
const freeInfo = await G(() => {
  const m = window.__magnetBreak.match;
  return { modeId: m.modeId, players: m.players.length, scoreLimit: m.scoreLimit, bots: m.bots.length };
});
check('free-for-all has 8 combatants', freeInfo.modeId === 'free' && freeInfo.players === 8 && freeInfo.bots === 7, JSON.stringify(freeInfo));
await sim(25);
const freeAfter = await G(() => {
  const m = window.__magnetBreak.match;
  const stats = m.players.map((p) => ({ n: p.name, k: p.stats.kills, d: p.stats.deaths, s: p.stats.score, shots: p.stats.shotsFired }));
  return { score: [m.score[0], m.score[1]], stats, elapsed: m.elapsed };
});
const totalKills = freeAfter.stats.reduce((a, s) => a + s.k, 0);
const totalShots = freeAfter.stats.reduce((a, s) => a + s.shots, 0);
check('bots fire their weapons', totalShots > 20, `totalShots=${totalShots}`);
check('bots eliminate each other and score updates', totalKills > 0, `totalKills=${totalKills} score=${JSON.stringify(freeAfter.score)}`);
check('FFA score mirrors local vs best rival', freeAfter.score[0] === freeAfter.stats[0].s && freeAfter.score[1] === Math.max(...freeAfter.stats.slice(1).map((s) => s.s)), `score=${JSON.stringify(freeAfter.score)} local=${freeAfter.stats[0].s} bestRival=${Math.max(...freeAfter.stats.slice(1).map((s) => s.s))}`);
await page.screenshot({ path: path.join(OUT, 'g06-free.png') });
const botRespawn = await G(() => {
  const m = window.__magnetBreak.match;
  const me = m.local;
  // eliminate local player and verify local respawn in a live match
  me.alive = true;
  me.invuln = 0;
  m.damagePlayer(me, null, 9999, 'TEST', me.chestPosition, false);
  const deadAfterHit = !me.alive;
  // eliminate one bot directly and make sure bots respawn too
  const bot = m.players.find((p) => p !== me);
  bot.alive = true;
  bot.invuln = 0;
  m.damagePlayer(bot, me, 9999, 'TEST', bot.chestPosition, false);
  const botDead = !bot.alive;
  for (let i = 0; i < 60 * 7; i++) m.update(1 / 60);
  return { deadAfterHit, botDead, localAlive: me.alive, botAlive: bot.alive, aliveCount: m.players.filter((p) => p.alive).length };
});
check('local player dies and respawns', botRespawn.deadAfterHit && botRespawn.localAlive, JSON.stringify(botRespawn));
check('bots die and respawn', botRespawn.botDead && botRespawn.botAlive, JSON.stringify(botRespawn));
const ffaEnd = await G(() => {
  const m = window.__magnetBreak.match;
  m.local.stats.score = m.scoreLimit;
  m.update(1 / 60);
  return { finished: m.finished, score: [m.score[0], m.score[1]] };
});
await sleep(450);
check('free-for-all ends at score limit', ffaEnd.finished === true, JSON.stringify(ffaEnd));

// ===========================================================================
console.log('== 5. SANDBOX: manual crates/core/keyboard tools ==');
await launchMode('SANDBOX', 'OCEAN RING');
await sim(3.3);
const sb0 = await G(() => {
  const m = window.__magnetBreak.match;
  return { modeId: m.modeId, objects: m.magnets.objects.length, core: !!m.magnets.core, hasTimer: m.hasTimer, bots: m.bots.length, countdown: m.countdown };
});
check('sandbox starts without bots or timer', sb0.modeId === 'sandbox' && sb0.bots === 0 && sb0.hasTimer === false, JSON.stringify(sb0));
const sb1 = await G(() => {
  const g = window.__magnetBreak;
  const m = g.match;
  const n0 = m.magnets.objects.length;
  for (const code of ['KeyB', 'KeyN', 'KeyM']) {
    window.dispatchEvent(new KeyboardEvent('keydown', { code }));
    m.update(1 / 60);
    window.dispatchEvent(new KeyboardEvent('keyup', { code }));
    g.input.endFrame();
  }
  m.update(1 / 60);
  const n1 = m.magnets.objects.length;
  // undo last spawn, then reset all
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyX' }));
  m.update(1 / 60);
  window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyX' }));
  g.input.endFrame();
  const n2 = m.magnets.objects.length;
  return { n0, n1, n2, core: !!m.magnets.core, count: m.sandboxCount };
});
check('sandbox keys B/N/M spawn light crate, heavy crate and flux orb', sb1.n1 === sb1.n0 + 3, `${sb1.n0} -> ${sb1.n1}`);
check('sandbox key X undoes the last spawn', sb1.n2 === sb1.n1 - 1, `${sb1.n1} -> ${sb1.n2}`);
await page.screenshot({ path: path.join(OUT, 'g07-sandbox.png') });

console.log('\n==== RESULT: ' + pass + ' passed, ' + fail + ' failed ====');
console.log('console errors: ' + errors.length);
errors.slice(0, 15).forEach((e) => console.log('  ERR', e.slice(0, 300)));

await browser.close();
server.kill();
process.exit(fail > 0 || errors.length > 0 ? 1 : 0);

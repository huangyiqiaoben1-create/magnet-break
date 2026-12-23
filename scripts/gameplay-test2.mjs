// Deep gameplay coverage: every weapon, every ability, mode matrix, results & settings.
// Usage: node scripts/gameplay-test2.mjs
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-output');
mkdirSync(OUT, { recursive: true });
const PORT = 4192;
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
  args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--mute-audio', '--no-sandbox', '--window-size=1100,700'],
  defaultViewport: { width: 1100, height: 700 },
});
const page = await browser.newPage();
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

await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__magnetBreak && window.__magnetBreak.mode === 'menu', { timeout: 30000 });
await sleep(500);

async function clickText(t, extraSelector = '') {
  const ok = await page.evaluate((txt, extra) => {
    const sel = 'button, .mode-card, .map-card, .diff-chip, .set-tab, .ars-tab, .item-card, .set-pill, .set-toggle' + (extra ? ',' + extra : '');
    const els = [...document.querySelectorAll(sel)];
    const el = els.find((e) => (e.textContent || '').replace(/\s+/g, ' ').trim().includes(txt) && !e.disabled);
    if (!el) return false;
    el.click();
    return true;
  }, t, extraSelector);
  await sleep(280);
  if (!ok) console.log('  !! clickText miss:', t);
  return ok;
}
const launchMode = async (modeName, mapName) => {
  await page.evaluate(() => window.__magnetBreak.toTitle());
  await sleep(300);
  await clickText('DEPLOY');
  await clickText(modeName);
  if (mapName) await clickText(mapName);
  await sleep(120);
  await page.evaluate(() => document.querySelector('.btn-launch')?.click());
  await sleep(500);
};
const sim = (seconds) =>
  page.evaluate((s) => {
    const m = window.__magnetBreak.match;
    const n = Math.round(s * 60);
    for (let i = 0; i < n && m && !m.finished; i++) m.update(1 / 60);
    return m ? { countdown: m.countdown, elapsed: m.elapsed, score: [m.score[0], m.score[1]], finished: m.finished } : null;
  }, seconds);
const G = (fn, arg) => page.evaluate(fn, arg);

// page-side helpers shared by all scenarios
await G(() => {
  const T = {
    m: () => window.__magnetBreak.match,
    inp: () => window.__magnetBreak.input,
    local: () => window.__magnetBreak.match.local,
    dummy: () => window.__magnetBreak.match.players.find((p) => p !== window.__magnetBreak.match.local),
    place(px, pz, dx, dz) {
      const m = T.m();
      const me = m.local;
      me.position.set(px, 0.05, pz);
      me.body.setTranslation({ x: px, y: 0.99, z: pz }, true);
      me.velocity.set(0, 0, 0);
      me.health = 100;
      me.alive = true;
      me.invuln = 0;
      me.energy = 100;
      m.cameraCtrl.snap(me, m.physics, m.settings);
      const d = T.dummy();
      d.position.set(dx, 0.05, dz);
      d.body.setTranslation({ x: dx, y: 0.99, z: dz }, true);
      d.velocity.set(0, 0, 0);
      d.health = 100000;
      d.maxHealth = 100000;
      d.alive = true;
      d.invuln = 0;
      d.respawnTimer = 0;
      return { me, d };
    },
    pin(dx, dz) {
      const d = T.dummy();
      d.position.set(dx, 0.05, dz);
      d.body.setTranslation({ x: dx, y: 0.99, z: dz }, true);
      d.velocity.set(0, 0, 0);
      d.invuln = 0;
    },
    aim() {
      const m = T.m();
      const me = m.local;
      const d = T.dummy();
      const eye = { x: me.position.x, y: me.position.y + 1.62, z: me.position.z };
      const tx = d.position.x - eye.x;
      const ty = d.position.y + 1.1 - eye.y;
      const tz = d.position.z - eye.z;
      const len = Math.hypot(tx, ty, tz) || 1;
      m.cameraCtrl.yaw = Math.atan2(-tx, -tz);
      m.cameraCtrl.pitch = Math.asin(ty / len);
      m.cameraCtrl.recoil = 0;
    },
    equip(wid) {
      const m = T.m();
      const me = m.local;
      me.weapon = wid;
      me.secondary = wid;
      me.activeSlot = 0;
      me.setWeaponSlot(0);
      me.model.setWeapon(wid);
      m.weapons.resetPlayer(me);
    },
    step(n, pin, dx, dz) {
      const m = T.m();
      for (let i = 0; i < n; i++) {
        if (pin) T.pin(dx, dz);
        T.aim();
        m.update(1 / 60);
      }
      T.aim();
    },
    fire(kind, holdFrames, pin, dx, dz, gapFrames = 0, repeats = 1) {
      const inp = T.inp();
      let shots = 0;
      for (let r = 0; r < repeats; r++) {
        inp.virtual.pressed.add(kind);
        inp.virtual.actions.add(kind);
        T.step(1, pin, dx, dz);
        inp.virtual.pressed.delete(kind);
        T.step(Math.max(0, holdFrames), pin, dx, dz);
        if (kind === 'fire') inp.virtual.actions.delete(kind);
        T.step(1, pin, dx, dz);
        if (kind === 'fire') inp.virtual.actions.delete(kind);
        T.step(gapFrames, pin, dx, dz);
        shots++;
      }
      inp.virtual.pressed.delete(kind);
      inp.virtual.actions.delete(kind);
      return shots;
    },
  };
  window.__t = T;
});

// ===========================================================================
console.log('== 6. WEAPON LAB: primary, charged and alt-fire for all 8 weapons ==');
await launchMode('TRAINING', 'SKYLINE DISTRICT');
await sim(3.4);

const weaponResults = await G(() => {
  const T = window.__t;
  const m = T.m();
  const me = m.local;
  const out = {};
  // Clear firing lane in the scaled (+25%) SKYLINE DISTRICT: x = -5 stays clear of the
  // hazard cover block (world x -11.4..-7.4, z -23.9..-19.9) and the AC units.
  const bx = -5.0;
  const bz = -18;
  const measure = (fn) => {
    const d = T.dummy();
    d.health = 100000;
    d.invuln = 0;
    const s0 = me.stats.shotsFired;
    const dmg0 = me.stats.damage;
    fn();
    T.step(12, true, bx, bz);
    return {
      shots: me.stats.shotsFired - s0,
      dmg: Math.round((me.stats.damage - dmg0) * 10) / 10,
      dummyHp: Math.round(d.health),
    };
  };

  // ---- COIL: tap bolt, charged bolt, alt burst
  T.equip('coil');
  T.place(bx, bz - 9, bx, bz);
  out.coilPrimary = measure(() => T.fire('fire', 2, true, bx, bz));
  T.step(30, true, bx, bz);
  out.coilCharged = measure(() => {
    T.fire('fire', 80, true, bx, bz);
  });
  T.step(40, true, bx, bz);
  out.coilAlt = measure(() => T.fire('altFire', 1, true, bx, bz));

  // ---- PULSE: sustained + sweep
  T.equip('pulse');
  out.pulsePrimary = measure(() => {
    const inp = T.inp();
    inp.virtual.actions.add('fire');
    T.step(70, true, bx, bz);
    inp.virtual.actions.delete('fire');
  });
  {
    const inp = T.inp();
    inp.virtual.pressed.add('reload');
    T.step(2, true, bx, bz);
    inp.virtual.pressed.delete('reload');
    T.step(3, true, bx, bz);
  }
  out.pulseAlt = measure(() => T.fire('altFire', 2, true, bx, bz));

  // ---- ARC: disc flight + recall
  T.equip('arc');
  T.place(bx, bz - 6, bx, bz);
  out.arcPrimary = measure(() => T.fire('fire', 3, true, bx, bz));
  out.arcDiscsAlive = m.projectiles.countDiscs(me.id);
  const recalled = m.projectiles.recallDiscs(me.id);
  T.step(2, true, bx, bz);
  out.arcRecalled = recalled;
  out.arcDiscsReturning = m.projectiles.countDiscs(me.id);

  // ---- RAIL: charged shot pierces two lined-up targets
  T.equip('rail');
  T.place(bx, bz - 9, bx, bz);
  const bots = m.players.filter((p) => p !== me);
  const lineTargets = bots.slice(0, 2);
  for (let i = 0; i < lineTargets.length; i++) {
    const p = lineTargets[i];
    const tz = bz - 2 + i * 1.8;
    p.alive = true;
    p.invuln = 0;
    p.health = 100000;
    p.maxHealth = 100000;
    p.position.set(bx, 0.05, tz);
    p.body.setTranslation({ x: bx, y: 0.99, z: tz }, true);
  }
  const railHp0 = lineTargets.map((p) => p.health);
  const railS0 = me.stats.shotsFired;
  T.fire('fire', 80, false);
  T.step(10, false);
  out.railCharged = {
    shots: me.stats.shotsFired - railS0,
    hit1: Math.round(railHp0[0] - lineTargets[0].health),
    hit2: Math.round(railHp0[1] - lineTargets[1].health),
  };

  // ---- SCRAP: burst + overload (close range)
  T.equip('scrap');
  T.place(bx, bz - 5, bx, bz);
  out.scrapPrimary = measure(() => T.fire('fire', 4, true, bx, bz, 42, 4));
  T.step(50, true, bx, bz);
  out.scrapAlt = measure(() => T.fire('altFire', 3, true, bx, bz));

  // ---- TETHER: attach to the training target and pull
  T.equip('tether');
  T.place(bx, bz - 12, bx, bz);
  T.fire('fire', 2, true, bx, bz);
  T.step(12, true, bx, bz);
  out.tetherAttached = !!m.projectiles.getTether(me.id);
  const p0 = me.position.clone();
  T.fire('altFire', 1, true, bx, bz);
  T.step(16, false);
  out.tetherPullDist = me.position.distanceTo(p0);
  out.tetherAirborne = me.position.y > 0.2;

  // ---- ANCHOR: place anchors and recall the last one
  T.equip('anchor');
  T.place(bx, bz - 9, bx, bz);
  const anchor0 = m.projectiles.countAnchors(me.id);
  T.fire('fire', 3, true, bx, bz, 46, 2);
  T.step(10, true, bx, bz);
  out.anchorsPlaced = m.projectiles.countAnchors(me.id) - anchor0;
  T.fire('altFire', 1, false);
  T.step(3, false);
  out.anchorsAfterRecall = m.projectiles.countAnchors(me.id) - anchor0;

  // ---- HAMMER: charged melee swing
  T.equip('hammer');
  T.place(bx, bz - 2.1, bx, bz);
  out.hammerCharged = measure(() => T.fire('fire', 62, true, bx, bz));
  T.step(30, true, bx, bz);

  return out;
});
const dmgOf = (k) => weaponResults[k]?.dmg ?? 0;
check('coil primary damages target', dmgOf('coilPrimary') > 0, JSON.stringify(weaponResults.coilPrimary));
check('coil charged shot hits harder', dmgOf('coilCharged') > dmgOf('coilPrimary'), JSON.stringify(weaponResults.coilCharged));
check('coil alt burst fires 3 bolts', weaponResults.coilAlt.shots >= 3 && dmgOf('coilAlt') > 0, JSON.stringify(weaponResults.coilAlt));
check('pulse sustained fire damages target', dmgOf('pulsePrimary') > 10, JSON.stringify(weaponResults.pulsePrimary));
check('pulse sweep fires 5 projectiles', weaponResults.pulseAlt.shots >= 5, JSON.stringify(weaponResults.pulseAlt));
check('arc disc launches and can be recalled', weaponResults.arcPrimary.shots >= 1 && weaponResults.arcDiscsAlive >= 1 && weaponResults.arcRecalled >= 1, JSON.stringify({ p: weaponResults.arcPrimary, alive: weaponResults.arcDiscsAlive, rec: weaponResults.arcRecalled }));
check('rail charged shot fires and pierces 2 targets', weaponResults.railCharged.shots === 1 && weaponResults.railCharged.hit1 >= 40 && weaponResults.railCharged.hit2 >= 40, JSON.stringify(weaponResults.railCharged));
check('scrap burst damages target', dmgOf('scrapPrimary') > 0, JSON.stringify(weaponResults.scrapPrimary));
check('scrap overload fires a heavy volley', weaponResults.scrapAlt.shots >= 1 && dmgOf('scrapAlt') > 0, JSON.stringify(weaponResults.scrapAlt));
check('tether attaches to target', weaponResults.tetherAttached === true);
check('tether pull launches the player', weaponResults.tetherPullDist > 1.5, `moved=${weaponResults.tetherPullDist.toFixed(2)} airborne=${weaponResults.tetherAirborne}`);
check('anchor driver places anchors', weaponResults.anchorsPlaced >= 1, `placed=${weaponResults.anchorsPlaced}`);
check('anchor alt recalls the last anchor', weaponResults.anchorsAfterRecall < weaponResults.anchorsPlaced, `${weaponResults.anchorsPlaced} -> ${weaponResults.anchorsAfterRecall}`);
check('hammer charged swing deals heavy damage', dmgOf('hammerCharged') >= 34, JSON.stringify(weaponResults.hammerCharged));

// ===========================================================================
console.log('== 7. ABILITY LAB: activate all 8 abilities and verify their effect ==');
const abilityResults = await G(() => {
  const T = window.__t;
  const m = T.m();
  const me = m.local;
  const out = {};
  const bx = -8.2;
  const bz = -20;
  const activate = (aid) => {
    me.abilityId = aid;
    me.abilityCharge = 100;
    T.inp().virtual.pressed.add('ability');
    m.update(1 / 60);
    T.inp().virtual.pressed.delete('ability');
    for (let i = 0; i < 3; i++) m.update(1 / 60);
    return m.abilities.getActive(me.id);
  };
  const resetAbility = () => {
    for (const a of m.abilities.active) a.until = 0;
    T.step(2, false);
  };

  // overload: damage a nearby dummy
  resetAbility();
  T.place(bx, bz - 5, bx, bz);
  const od = T.dummy();
  od.health = 1000;
  const a1 = activate('overload');
  out.overload = { id: a1?.id, hp: Math.round(od.health), charge: Math.round(me.abilityCharge) };

  // dome
  resetAbility();
  T.place(bx, bz - 8, bx, bz);
  const a2 = activate('dome');
  out.dome = { id: a2?.id, pool: a2?.pool, radius: a2?.radius, charge: Math.round(me.abilityCharge) };

  // well
  resetAbility();
  T.place(bx, bz - 8, bx, bz);
  m.cameraCtrl.pitch = -0.18;
  const a3 = activate('well');
  out.well = { id: a3?.id, radius: a3?.radius, charge: Math.round(me.abilityCharge) };

  // sling: teleport to aim point
  resetAbility();
  T.place(bx, bz - 8, bx, bz);
  const before = me.position.clone();
  m.cameraCtrl.yaw = Math.PI;
  m.cameraCtrl.pitch = -0.1;
  const a4 = activate('sling');
  T.step(14, false);
  out.sling = { id: a4?.id, moved: me.position.distanceTo(before), charge: Math.round(me.abilityCharge) };

  // armor: absorb one hit
  resetAbility();
  T.place(bx, bz - 8, bx, bz);
  const a5 = activate('armor');
  const d = T.dummy();
  const hp0 = me.health;
  m.damagePlayer(me, d, 30, 'TEST BOLT', me.chestPosition, false);
  out.armor = {
    id: a5?.id,
    plates: a5?.plates?.length ?? 0,
    platesLeft: a5?.plates?.filter((p) => p.alive).length ?? 0,
    hpLost: hp0 - me.health,
    blocked: me.stats.blocked,
    charge: Math.round(me.abilityCharge),
  };

  // polarity
  resetAbility();
  T.place(bx, bz - 8, bx, bz);
  const a6 = activate('polarity');
  out.polarity = { id: a6?.id, radius: a6?.radius, charge: Math.round(me.abilityCharge) };

  // network
  resetAbility();
  T.place(bx, bz - 8, bx, bz);
  const a7 = activate('network');
  out.network = { id: a7?.id, nodes: a7?.nodes?.length ?? 0, charge: Math.round(me.abilityCharge) };

  // overdrive
  resetAbility();
  T.place(bx, bz - 8, bx, bz);
  const a8 = activate('overdrive');
  out.overdrive = {
    id: a8?.id,
    speed: me.speedMultiplier,
    magnetRange: me.magnetRangeMultiplier,
    charge: Math.round(me.abilityCharge),
  };

  resetAbility();
  me.abilityId = 'overload';
  me.speedMultiplier = 1;
  me.magnetRangeMultiplier = 1;
  return out;
});
check('overload damages nearby enemies', abilityResults.overload.id === 'overload' && abilityResults.overload.hp < 1000, JSON.stringify(abilityResults.overload));
check('vector dome deploys with absorption pool', abilityResults.dome.id === 'dome' && abilityResults.dome.pool > 0 && abilityResults.dome.radius > 3, JSON.stringify(abilityResults.dome));
check('gravity well deploys at aim point', abilityResults.well.id === 'well' && abilityResults.well.radius > 3, JSON.stringify(abilityResults.well));
check('mag sling teleports the player', abilityResults.sling.id === 'sling' && abilityResults.sling.moved > 3, JSON.stringify(abilityResults.sling));
check('orbital armor blocks a hit', abilityResults.armor.id === 'armor' && abilityResults.armor.plates > 0 && abilityResults.armor.hpLost === 0, JSON.stringify(abilityResults.armor));
check('polarity shift deploys a field', abilityResults.polarity.id === 'polarity' && abilityResults.polarity.radius > 3, JSON.stringify(abilityResults.polarity));
check('anchor network deploys 3 nodes', abilityResults.network.id === 'network' && abilityResults.network.nodes === 3, JSON.stringify(abilityResults.network));
check('flux overdrive boosts speed and magnet range', abilityResults.overdrive.id === 'overdrive' && abilityResults.overdrive.speed > 1 && abilityResults.overdrive.magnetRange > 1, JSON.stringify(abilityResults.overdrive));

// ===========================================================================
console.log('== 8. MODE + MAP MATRIX: every mode launches on every map ==');
const combos = [
  ['FLUX RELAY', 'SKYLINE DISTRICT', 8, 7],
  ['FLUX RELAY', 'MECHA FACTORY', 8, 7],
  ['DUAL BREAK', 'OCEAN RING', 4, 3],
  ['CIRCUIT CONTROL', 'NEON PLAZA', 6, 5],
  ['MEGA OVERLOAD', 'SKYLINE DISTRICT', 12, 11],
  ['FREE MAGNET', 'MECHA FACTORY', 8, 7],
  ['TRAINING', 'OCEAN RING', 5, 4],
  ['SANDBOX', 'NEON PLAZA', 1, 0],
];
for (const [mode, map, players, bots] of combos) {
  await launchMode(mode, map);
  const info = await G(() => {
    const m = window.__magnetBreak.match;
    return {
      modeId: m.modeId,
      mapId: m.mapId,
      players: m.players.length,
      bots: m.bots.length,
      magnets: m.magnets.objects.length,
      core: !!m.magnets.core,
      scoreLimit: m.scoreLimit,
      timeLeft: m.timeLeft,
      hasTimer: m.hasTimer,
      countdown: m.countdown,
      sceneChildren: m.scene.children.length,
    };
  });
  check(`${mode} @ ${map}: launches cleanly`, info.players === players && info.bots === bots && info.magnets > 0 && info.sceneChildren > 5, JSON.stringify(info));
  await sim(3.35);
  check(`${mode} @ ${map}: countdown finishes`, (await G(() => window.__magnetBreak.match.countdown)) <= 0);
  await page.evaluate(() => window.__magnetBreak.toTitle());
  await sleep(220);
  const disposed = await G(() => ({ match: window.__magnetBreak.match, sceneMode: window.__magnetBreak.renderer.scene === window.__magnetBreak.camera.parent }));
  check(`${mode} @ ${map}: disposes back to lobby`, disposed.match === null);
}

// ===========================================================================
console.log('== 9. RESULTS & PROGRESSION: victory, defeat, draw, XP and unlocks ==');
await page.evaluate(() => {
  const g = window.__magnetBreak;
  g.profile.data.level = 1;
  g.profile.data.xp = 1240;
  g.profile.data.matches = 0;
  g.profile.data.wins = 0;
  g.profile.data.credits = 0;
  g.profile.data.unlocked = ['weapon:coil', 'weapon:pulse', 'weapon:hammer', 'weapon:tether', 'ability:overload'];
  g.profile.data.unseen = [];
  g.profile.save();
});
await launchMode('FLUX RELAY', 'SKYLINE DISTRICT');
await sim(3.4);
const victorySetup = await page.evaluate(() => window.__magnetBreak.profile.data.matches);
const victory = await G(() => {
  const m = window.__magnetBreak.match;
  m.local.stats.kills = 3;
  m.local.stats.assists = 1;
  m.local.stats.objective = 2;
  m.score[0] = m.scoreLimit;
  m.update(1 / 60);
  return { finished: m.finished, result: m.result };
});
await sleep(400);
const victoryUi = await G(() => ({
  mode: window.__magnetBreak.mode,
  headline: document.querySelector('.res-headline')?.textContent,
  sub: document.querySelector('.res-sub')?.textContent,
  profile: {
    matches: window.__magnetBreak.profile.data.matches,
    wins: window.__magnetBreak.profile.data.wins,
    level: window.__magnetBreak.profile.data.level,
    xp: window.__magnetBreak.profile.data.xp,
    credits: window.__magnetBreak.profile.data.credits,
    unlocked: [...window.__magnetBreak.profile.data.unlocked],
  },
  saved: !!localStorage.getItem('mb_profile_v1'),
}));
check('victory result has win + rewards', victory.finished && victory.result?.win === true && victory.result.xpGained > 0 && victory.result.creditsGained > 0, JSON.stringify({ win: victory.result?.win, xp: victory.result?.xpGained, credits: victory.result?.creditsGained }));
check('level-up unlocks ARC DISC and VECTOR DOME', victoryUi.profile.level >= 2 && victory.result.unlocked.includes('ARC DISC') && victory.result.unlocked.includes('VECTOR DOME'), JSON.stringify({ level: victoryUi.profile.level, unlocked: victory.result.unlocked }));
check('VICTORY results screen + persisted profile', victoryUi.mode === 'results' && victoryUi.headline === 'VICTORY' && victoryUi.profile.matches === victorySetup + 1 && victoryUi.saved, JSON.stringify(victoryUi));
await page.screenshot({ path: path.join(OUT, 'g08-victory-progress.png') });

// defeat
await page.evaluate(() => window.__magnetBreak.ui.showResults);
await clickText('REMATCH');
await sleep(500);
await sim(3.4);
const defeat = await G(() => {
  const m = window.__magnetBreak.match;
  m.score[1] = m.scoreLimit;
  m.update(1 / 60);
  return { finished: m.finished, win: m.result?.win, draw: m.result?.draw };
});
await sleep(400);
const defeatUi = await G(() => ({ headline: document.querySelector('.res-headline')?.textContent, cls: document.querySelector('.results-card')?.className }));
check('enemy score limit ends match as DEFEAT', defeat.finished && defeat.win === false && defeat.draw === false, JSON.stringify(defeat));
check('DEFEAT results screen', defeatUi.headline === 'DEFEAT' && (defeatUi.cls || '').includes('lose'), JSON.stringify(defeatUi));

// overtime then draw
await clickText('REMATCH');
await sleep(500);
await sim(3.4);
const overtime = await G(() => {
  const m = window.__magnetBreak.match;
  m.score[0] = 1;
  m.score[1] = 1;
  m.timeLeft = 0.01;
  let guard = 0;
  while (!m.overtime && !m.finished && guard++ < 6) m.update(1 / 60);
  const ot = { overtime: m.overtime, timeLeft: m.timeLeft, finished: m.finished };
  m.timeLeft = 0.01;
  guard = 0;
  while (!m.finished && guard++ < 6) m.update(1 / 60);
  return { ...ot, draw: m.result?.draw, finished2: m.finished };
});
await sleep(350);
const drawUi = await G(() => document.querySelector('.res-headline')?.textContent);
check('tied time triggers overtime', overtime.overtime === true && overtime.timeLeft > 20 && overtime.finished === false, JSON.stringify(overtime));
check('tied overtime ends in DRAW', overtime.finished2 === true && overtime.draw === true && drawUi === 'DRAW', JSON.stringify({ ...overtime, drawUi }));

// ===========================================================================
console.log('== 10. PAUSE & SETTINGS: freeze, video preset, key rebind, colorblind ==');
await launchMode('TRAINING', 'SKYLINE DISTRICT');
await sim(3.4);
const pauseRes = await G(async () => {
  const g = window.__magnetBreak;
  const m = g.match;
  const t0 = m.time;
  g.pause();
  const paused = m.paused;
  const screen = g.ui.screen;
  await new Promise((r) => setTimeout(r, 500));
  return { paused, screen, timeFrozen: Math.abs(m.time - t0) < 0.001, uiVisible: !!document.querySelector('.screen-pause') };
});
check('pause freezes the match and shows pause screen', pauseRes.paused && pauseRes.screen === 'pause' && pauseRes.timeFrozen && pauseRes.uiVisible, JSON.stringify(pauseRes));

await clickText('SETTINGS');
const settingsOpen = await G(() => ({ screen: window.__magnetBreak.ui.screen, hasVideo: !!document.querySelector('.screen-settings'), pill: document.querySelector('.set-pill.active')?.textContent }));
check('settings panel opens from pause', settingsOpen.screen === 'settings' && settingsOpen.hasVideo, JSON.stringify(settingsOpen));

const quality = await page.evaluate(() => {
  const pills = [...document.querySelectorAll('.set-pill')];
  pills.find((p) => p.textContent.trim() === 'LOW')?.click();
  return {
    quality: window.__magnetBreak.settings.data.quality,
    shadows: window.__magnetBreak.settings.data.shadows,
    bloom: window.__magnetBreak.settings.data.bloom,
    res: window.__magnetBreak.settings.data.resolutionScale,
    saved: JSON.parse(localStorage.getItem('mb_settings_v1') || '{}').quality,
  };
});
check('LOW quality preset applies and saves', quality.quality === 'low' && quality.shadows === false && quality.bloom === false && quality.res === 0.75 && quality.saved === 'low', JSON.stringify(quality));

const fov = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('.set-row')];
  const row = rows.find((r) => r.textContent.includes('FIELD OF VIEW'));
  const input = row?.querySelector('input[type=range]');
  if (!input) return { none: true };
  input.value = '92';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return { fov: window.__magnetBreak.settings.data.fov, matchFov: window.__magnetBreak.match?.cameraCtrl?.getFov?.() ?? null };
});
check('FOV slider applies to settings', fov.fov === 92, JSON.stringify(fov));

await clickText('CONTROLS');
const rebind = await page.evaluate(async () => {
  const keyBtn = document.querySelector('.bind-row .bind-key');
  keyBtn?.click();
  await new Promise((r) => setTimeout(r, 120));
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyT', key: 't' }));
  await new Promise((r) => setTimeout(r, 250));
  return {
    forward: window.__magnetBreak.settings.data.bindings.forward,
    label: document.querySelector('.bind-row .bind-key')?.textContent,
    saved: JSON.parse(localStorage.getItem('mb_settings_v1') || '{}').bindings?.forward,
  };
});
check('key rebinding writes forward = KeyT', rebind.forward === 'KeyT' && rebind.label === 'T' && rebind.saved === 'KeyT', JSON.stringify(rebind));
const resetBind = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('RESET BINDINGS'));
  btn?.click();
  return window.__magnetBreak.settings.data.bindings.forward;
});
check('reset bindings restores W', resetBind === 'KeyW', `forward=${resetBind}`);

await clickText('GAME');
const colorblind = await page.evaluate(() => {
  const row = [...document.querySelectorAll('.set-row')].find((r) => r.textContent.includes('COLORBLIND ASSIST'));
  row?.querySelector('.set-toggle')?.click();
  return {
    enabled: window.__magnetBreak.settings.data.colorblind,
    bodyClass: document.body.classList.contains('colorblind'),
    saved: JSON.parse(localStorage.getItem('mb_settings_v1') || '{}').colorblind,
  };
});
check('colorblind toggle applies body class and saves', colorblind.enabled === true && colorblind.bodyClass === true && colorblind.saved === true, JSON.stringify(colorblind));

await clickText('BACK');
const backToPause = await G(() => window.__magnetBreak.ui.screen);
check('settings BACK returns to pause', backToPause === 'pause', `screen=${backToPause}`);
await clickText('RESUME');
const resumed = await G(() => ({ paused: window.__magnetBreak.match.paused, elapsedAdvanced: window.__magnetBreak.match.elapsed > 0 }));
check('resume restores gameplay', resumed.paused === false, JSON.stringify(resumed));

await page.screenshot({ path: path.join(OUT, 'g09-settings-tested.png') });

// ===========================================================================
console.log('== 11. PERSISTENCE & AWAY SCORING: reload restores profile/settings; AMBER can score ==');
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__magnetBreak && window.__magnetBreak.mode === 'menu', { timeout: 30000 });
await sleep(600);
const restored = await G(() => {
  const g = window.__magnetBreak;
  return {
    profile: {
      level: g.profile.data.level,
      credits: g.profile.data.credits,
      matches: g.profile.data.matches,
      wins: g.profile.data.wins,
      hasArc: g.profile.data.unlocked.includes('weapon:arc'),
    },
    settings: {
      quality: g.settings.data.quality,
      fov: g.settings.data.fov,
      colorblind: g.settings.data.colorblind,
      forward: g.settings.data.bindings.forward,
    },
    bodyColorblind: document.body.classList.contains('colorblind'),
  };
});
check('profile XP/level/credits/unlocks survive a reload', restored.profile.level >= 2 && restored.profile.credits >= 321 && restored.profile.matches === 3 && restored.profile.wins === 1 && restored.profile.hasArc, JSON.stringify(restored.profile));
check('settings survive a reload (quality, FOV, colorblind, bindings)', restored.settings.quality === 'low' && restored.settings.fov === 92 && restored.settings.colorblind === true && restored.settings.forward === 'KeyW' && restored.bodyColorblind, JSON.stringify(restored.settings));

await launchMode('FLUX RELAY', 'SKYLINE DISTRICT');
await sim(3.4);
const amberScore = await G(() => {
  const m = window.__magnetBreak.match;
  const goal = m.built.result.goals.find((g) => g.team === 0);
  m.magnets.core.body.setTranslation({ x: goal.center[0], y: goal.center[1], z: goal.center[2] }, true);
  const before = [m.score[0], m.score[1]];
  for (let i = 0; i < 30 && m.score[1] === 0; i++) m.update(1 / 60);
  return { before, after: [m.score[0], m.score[1]], goalTeam: goal.team, goal: goal.center };
});
check('core in CYAN goal scores for AMBER only', amberScore.after[1] === 1 && amberScore.after[0] === amberScore.before[0], JSON.stringify(amberScore));

console.log('\n==== RESULT: ' + pass + ' passed, ' + fail + ' failed ====');
console.log('console errors: ' + errors.length);
errors.slice(0, 20).forEach((e) => console.log('  ERR', e.slice(0, 300)));

await browser.close();
server.kill();
process.exit(fail > 0 || errors.length > 0 ? 1 : 0);

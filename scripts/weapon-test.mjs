// WEAPON OVERHAUL 2.0 smoke test.
// Verifies every MAIN (16) and SUB (6) equipment id fires/acts without errors.
// Usage: node scripts/weapon-test.mjs   (requires `npm run build` first)
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-output');
mkdirSync(OUT, { recursive: true });
const PORT = 4193;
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

async function clickText(t) {
  const ok = await page.evaluate((txt) => {
    const els = [...document.querySelectorAll('button, .mode-card, .map-card, .diff-chip, .set-tab, .ars-tab, .item-card, .set-pill')];
    const el = els.find((e) => (e.textContent || '').replace(/\s+/g, ' ').includes(txt));
    if (!el) return false;
    el.click();
    return true;
  }, t);
  await sleep(250);
  return ok;
}
const G = (fn, arg) => page.evaluate(fn, arg);

// ---- launch sandbox match (no bots needed; weapon test only)
await page.evaluate(() => window.__magnetBreak.toTitle());
await sleep(400);
await clickText('プレイ');
await sleep(300);
await clickText('ローカル');
await sleep(400);
await clickText('FREE MAGNET');
await sleep(400);
await clickText('次へ');
await sleep(600);
await clickText('SKYLINE DISTRICT');
await sleep(300);
await page.evaluate(() => document.querySelector('.btn-launch')?.click() ?? [...document.querySelectorAll('button')].find((b) => (b.textContent || '').includes('DEPLOY'))?.click());
await sleep(500);
await page.waitForFunction(() => window.__magnetBreak.match && !window.__magnetBreak.match.finished, { timeout: 20000 });
await G(() => {
  const m = window.__magnetBreak.match;
  for (let i = 0; i < 400 && m.countdown > 0; i++) m.update(1 / 60);
  const me = m.local;
  me.alive = true; me.invuln = 9999; me.health = me.maxHealth;
});
await sleep(300);

// helper injected once: equips weapon+sub, resets runtime, fires N ticks,
// returns {shots, projectiles, meleeT, gadgets}
const runWeapon = (wid, sid, holdFrames, pressFrames, releaseFrames = 0) => G((args) => {
  const m = window.__magnetBreak.match;
  const me = m.local;
  me.weapon = args.wid;
  me.secondary = args.sid;
  me.activeSlot = 0;
  m.weapons.resetPlayer(me);
  me.alive = true; me.invuln = 9999;
  const aim = { dir: me.model?.root ? new (Object.getPrototypeOf(me.position).constructor)(0, 0, 1) : { x: 0, y: 0, z: 1, clone() { return { ...this }; }, normalize() { return this; } }, aimPoint: me.position.clone(), hasAimPoint: true, aiming: false, scoped: false };
  // build a real Vector3 via player position
  const THREE_V = me.position.constructor;
  const dir = new THREE_V(0, 0, 1).applyAxisAngle(new THREE_V(0, 1, 0), me.yaw);
  const aimInfo = { dir, aimPoint: me.chestPosition.clone().add(dir.clone().multiplyScalar(10)), hasAimPoint: true, aiming: false, scoped: false };
  const shotsBefore = me.stats.shotsFired;
  const before = m.projectiles.countActive(me.id);
  const gadgetsBefore = m.gadgets.counts(me.id);
  let fired = 0;
  let maxCharge = 0;
  const total = args.hold + args.press + (args.release || 0) + 1;
  for (let i = 0; i < total; i++) {
    const held = i < args.hold;
    const pressed = i >= args.hold && i < args.hold + args.press;
    const released = i === args.hold + args.press; // first frame after the press window
    m.weapons.tick(me, {
      fireHeld: held || pressed,
      firePressed: pressed,
      fireReleased: released,
      altHeld: pressed,
      altPressed: pressed,
      reloadPressed: false,
    }, aimInfo, 1 / 60);
    maxCharge = Math.max(maxCharge, m.weapons.ensure(me)[0].charge);
    if (pressed) fired++;
    m.projectiles.update(1 / 60, m.time);
    m.gadgets.setTime(m.time); m.gadgets.update(1 / 60);
    m.time += 1 / 60;
  }
  const after = m.projectiles.countActive(me.id);
  const g = m.gadgets.counts(me.id);
  const gadgetDelta = (g.mines - gadgetsBefore.mines) + (g.snares - gadgetsBefore.snares) + (g.beacons - gadgetsBefore.beacons) + (g.aegis - gadgetsBefore.aegis) + (g.waves - gadgetsBefore.waves);
  const rt = m.weapons.ensure(me)[0];
  return { shots: fired, statShots: me.stats.shotsFired - shotsBefore, projs: after - before, active: after, meleeT: rt.meleeT, gadgetDelta, ammo: rt.ammo, heat: rt.heat, charge: Math.max(rt.charge, maxCharge), kick: me.firingKick };
}, { wid, sid, hold: holdFrames, press: pressFrames, release: releaseFrames });

const MAINS = ['vector','smg','carbine','scatter','railgun','disc','lobber','flak','resonance','reclaimer','blade','gauntlets','spear','hammer','scythe','axe'];
const SUBS = ['repulse','snare','mine','beacon','shield','hook'];

console.log('== MAIN ranged (hold-to-fire where automatic / charge) ==');
for (const w of ['vector','smg']) {
  const r = await runWeapon(w, 'repulse', 90, 0);
  check(`MAIN ${w} fires projectiles`, r.statShots > 0 || r.projs > 0 || r.active > 0, JSON.stringify(r));
}
for (const w of ['carbine','scatter','disc','lobber','flak','resonance','reclaimer']) {
  const r = await runWeapon(w, 'repulse', 0, 3);
  check(`MAIN ${w} fires`, r.statShots > 0 || r.projs > 0 || r.active > 0 || r.ammo < 999, JSON.stringify(r));
}
{
  const r = await runWeapon('railgun', 'repulse', 90, 0); // hold to charge
  check('MAIN railgun charges', r.charge > 0 || r.projs > 0, JSON.stringify(r));
  const r2 = await runWeapon('railgun', 'repulse', 80, 0, 10); // release fires
  check('MAIN railgun release fires', r2.statShots > 0 || r2.projs > 0 || r2.active > 0, JSON.stringify(r2));
}
console.log('== MAIN melee ==');
for (const w of ['blade','gauntlets','spear','scythe','hammer','axe']) {
  const charge = w === 'hammer' || w === 'axe';
  const r = await runWeapon(w, 'repulse', charge ? 70 : 0, charge ? 0 : 4, charge ? 30 : 0);
  check(`MAIN ${w} swings`, r.statShots > 0 || r.meleeT > 0, JSON.stringify(r));
}
console.log('== BATTLE EVOLUTION 3.0 — per-item combat profiles ==');
// equip an arsenal item via arsenalPick, run the chassis, then clear the pick
const profRun = async (wid, itemId, hold, press, release = 0) => {
  await G((o) => {
    const me = window.__magnetBreak.match.local;
    me.arsenalPick = { main: o.item, sub: 'warhammer_anvil' };
  }, { item: itemId });
  const r = await runWeapon(wid, 'repulse', hold, press, release);
  await G(() => { window.__magnetBreak.match.local.arsenalPick = undefined; });
  return r;
};
{
  const r = await profRun('smg', 'smg_wasp', 0, 3, 12);  // 4-round burst on tap
  check('EVOLVE wasp burst fires', r.statShots > 0, JSON.stringify(r));
}
{
  const r = await profRun('disc', 'scatter_quill', 60, 0); // hold-converge fan
  check('EVOLVE quill converge fires', r.statShots > 0 || r.projs > 0 || r.active > 0, JSON.stringify(r));
}
{
  // WASP: holding chains 4-round bursts until the mag runs dry
  const r = await profRun('smg', 'smg_wasp', 200, 0, 10);
  check('EVOLVE wasp hold chains bursts', r.statShots > 8, JSON.stringify(r));
}
{
  // CARBINE (assault_oracle): holding chains 3-round bursts too
  const r = await profRun('carbine', 'assault_oracle', 200, 0, 10);
  check('ORACLE hold chains bursts', r.statShots > 6, JSON.stringify(r));
}
{
  const r = await profRun('spear', 'spear_javelin', 0, 4); // throwing spear
  check('EVOLVE javelin throws', r.statShots > 0 || r.projs > 0 || r.active > 0 || r.meleeT > 0, JSON.stringify(r));
}
{
  const r = await profRun('gauntlets', 'gauntlet_breaker', 50, 0, 8); // charged punch
  check('EVOLVE breaker charge punch', r.kick > 0 || r.statShots > 0 || r.meleeT > 0, JSON.stringify(r));
}
{
  const r = await profRun('resonance', 'resonant_lullaby', 140, 0, 10); // 2s charge pulse
  check('EVOLVE lullaby charge fires', r.statShots > 0 || r.projs > 0 || r.active > 0, JSON.stringify(r));
}
{
  const r = await profRun('blade', 'blade_edge', 40, 0, 8); // brace & counter
  check('EVOLVE edge counter swings', r.kick > 0 || r.statShots > 0 || r.meleeT > 0, JSON.stringify(r));
}
{
  const r = await profRun('flak', 'flak_skyhook', 0, 3);   // lock-on flak shell
  check('EVOLVE skyhook fires', r.statShots > 0 || r.projs > 0 || r.active > 0, JSON.stringify(r));
}
{
  const r = await profRun('hammer', 'warhammer_judgment', 90, 0, 8); // point judgment
  check('EVOLVE judgment releases', r.statShots > 0 || r.kick > 0 || r.meleeT > 0 || r.projs > 0, JSON.stringify(r));
}
console.log('== BLADE rework — magnetic splatana ==');
{
  const r = await profRun('blade', 'blade_rapier', 0, 4, 12);   // tap: slash + wave
  check('SPLATANA rapier tap fires wave', r.kick > 0 && (r.active > 0 || r.projs > 0), JSON.stringify(r));
}
{
  const r = await profRun('blade', 'blade_rapier', 70, 0, 12);  // ~full charge release
  check('SPLATANA rapier charge release', r.kick > 0 && (r.active > 0 || r.projs > 0), JSON.stringify(r));
}
{
  const r = await profRun('blade', 'blade_slash', 80, 0, 12);   // charged triple fan
  check('SPLATANA slash fans waves', r.active >= 2 || r.projs >= 2, JSON.stringify(r));
}
{
  const r = await profRun('blade', 'blade_stiletto', 90, 0, 12); // max-charge kill window
  check('SPLATANA stiletto max charge swings', r.kick > 0 || r.meleeT > 0, JSON.stringify(r));
}
{
  const r = await profRun('blade', 'blade_edge', 40, 0, 12);    // fast counter charge
  check('SPLATANA edge counter charge', r.kick > 0 && (r.active > 0 || r.projs > 0 || r.meleeT > 0), JSON.stringify(r));
}
{
  // airborne attack must use the dedicated airSlash motion, not the ground one
  const kind = await G(() => {
    const m = window.__magnetBreak.match;
    const me = m.local;
    me.arsenalPick = { main: 'blade_rapier', sub: 'warhammer_anvil' };
    me.weapon = 'blade'; me.secondary = 'hammer'; me.activeSlot = 0;
    me.grounded = false;
    m.weapons.resetPlayer(me);
    me.alive = true; me.invuln = 9999;
    const THREE_V = me.position.constructor;
    const dir = new THREE_V(0, 0, 1);
    const aimInfo = { dir, aimPoint: me.chestPosition.clone().add(new THREE_V(0, 0, 10)), hasAimPoint: true, aiming: false, scoped: false };
    let kind = null;
    for (let i = 0; i < 30; i++) {
      m.weapons.tick(me, {
        fireHeld: false, firePressed: i === 0, fireReleased: i === 2,
        altHeld: false, altPressed: false, reloadPressed: false,
      }, aimInfo, 1 / 60);
      const a = m.weapons.getMeleeAnim(me);
      if (a) kind = a.kind;
      m.projectiles.update(1 / 60, m.time);
      m.gadgets.setTime(m.time); m.gadgets.update(1 / 60);
      m.time += 1 / 60;
    }
    me.arsenalPick = undefined; me.grounded = true;
    return kind;
  });
  check('SPLATANA air attack uses airSlash anim', kind === 'airSlash', String(kind));
}
console.log('== TYPHOON FALL (warhammer_meteor) ==');
{
  const r = await profRun('hammer', 'warhammer_meteor', 0, 4, 12); // tap: weak swing
  check('TYPHOON tap swings', r.statShots > 0 || r.meleeT > 0 || r.kick > 0, JSON.stringify(r));
}
{
  // hold past spinStart → storm spin latches → spin ends (not held) → the
  // FALL jump slam: big leap, apex slow-mo, touchdown strike
  const res = await G(() => {
    const m = window.__magnetBreak.match;
    const me = m.local;
    me.arsenalPick = { main: 'warhammer_meteor', sub: 'warhammer_anvil' };
    me.weapon = 'hammer'; me.secondary = 'hammer'; me.activeSlot = 0;
    m.weapons.resetPlayer(me);
    me.alive = true; me.invuln = 9999;
    me.grounded = true;
    me.velocity.y = 0;
    const THREE_V = me.position.constructor;
    const dir = new THREE_V(0, 0, 1);
    const aimInfo = { dir, aimPoint: me.chestPosition.clone().add(new THREE_V(0, 0, 10)), hasAimPoint: true, aiming: false, scoped: false };
    const rt = m.weapons.ensure(me)[0];
    let spun = false, jumped = false, apexSlowMo = false, slammed = false;
    for (let i = 0; i < 560; i++) {
      const held = i < 15; // ~0.25s — past spinStart, released well before spin end
      m.weapons.tick(me, {
        fireHeld: held, firePressed: i === 0, fireReleased: i === 15,
        altHeld: false, altPressed: false, reloadPressed: false,
      }, aimInfo, 1 / 60);
      if (rt.typhoonSpin > 0) spun = true;
      if (rt.typhoonJump > 0) {
        if (!jumped) jumped = me.velocity.y > 5 && !me.grounded;
        if (m.slowMoT > 0) apexSlowMo = true;
        // simulate the arc: kill upward speed so the apex branch fires,
        // then touch down so the strike resolves
        if (rt.typhoonJump > 0.3 && me.velocity.y > 0) me.velocity.y = -0.5;
        if (rt.typhoonJump > 0.4 && !me.grounded) me.grounded = true;
      }
      if (jumped && rt.typhoonJump === 0 && rt.cooldown > 0.3) slammed = true;
      m.projectiles.update(1 / 60, m.time);
      m.gadgets.setTime(m.time); m.gadgets.update(1 / 60);
      m.time += 1 / 60;
    }
    me.arsenalPick = undefined;
    return { spun, jumped, apexSlowMo, slammed, spin: rt.typhoonSpin, jump: rt.typhoonJump };
  });
  check('TYPHOON spin latches then FALL leaps', res.spun && res.jumped, JSON.stringify(res));
  check('TYPHOON apex slow-mo fires', res.apexSlowMo, JSON.stringify(res));
  check('TYPHOON touchdown resolves slam', res.slammed, JSON.stringify(res));
}
{
  // held all the way through the spin → storm collapses: magnet -50, regen
  // locked for 5s, and no slam is produced
  const res = await G(() => {
    const m = window.__magnetBreak.match;
    const me = m.local;
    me.arsenalPick = { main: 'warhammer_meteor', sub: 'warhammer_anvil' };
    me.weapon = 'hammer'; me.secondary = 'hammer'; me.activeSlot = 0;
    m.weapons.resetPlayer(me);
    me.alive = true; me.invuln = 9999;
    me.energy = 100; me.energyLockout = 0;
    const THREE_V = me.position.constructor;
    const dir = new THREE_V(0, 0, 1);
    const aimInfo = { dir, aimPoint: me.chestPosition.clone().add(new THREE_V(0, 0, 10)), hasAimPoint: true, aiming: false, scoped: false };
    const shotsBefore = me.stats.shotsFired;
    for (let i = 0; i < 340; i++) {
      m.weapons.tick(me, {
        fireHeld: true, firePressed: i === 0, fireReleased: false,
        altHeld: false, altPressed: false, reloadPressed: false,
      }, aimInfo, 1 / 60);
      m.projectiles.update(1 / 60, m.time);
      m.gadgets.setTime(m.time); m.gadgets.update(1 / 60);
      m.time += 1 / 60;
    }
    const rt = m.weapons.ensure(me)[0];
    const out = { energy: me.energy, lockout: me.energyLockout, shots: me.stats.shotsFired - shotsBefore, spin: rt.typhoonSpin, meleeT: rt.meleeT };
    me.arsenalPick = undefined;
    return out;
  });
  check('TYPHOON held spin fumbles (energy-50, lockout, storm re-spins)', res.energy <= 55 && res.lockout >= 4.5 && res.shots === 0 && res.spin > 0, JSON.stringify(res));
}
console.log('== SUB gadgets (alt fire) ==');
for (const s of SUBS) {
  const r = await G((sid) => {
    const m = window.__magnetBreak.match;
    const me = m.local;
    me.weapon = 'vector'; me.secondary = sid; me.activeSlot = 0;
    m.weapons.resetPlayer(me);
    me.alive = true; me.invuln = 9999;
    const THREE_V = me.position.constructor;
    const dir = new THREE_V(0, 0, 1);
    const aimInfo = { dir, aimPoint: me.chestPosition.clone().add(new THREE_V(0, 0, 12)), hasAimPoint: true, aiming: false, scoped: false };
    const before = m.gadgets.counts(me.id);
    let tetherSeen = false;
    for (let i = 0; i < 40; i++) {
      m.weapons.tick(me, { fireHeld: false, firePressed: false, fireReleased: false, altHeld: i === 0, altPressed: i === 0, reloadPressed: false }, aimInfo, 1 / 60);
      if (m.projectiles.getTether(me.id)) tetherSeen = true;
      m.projectiles.update(1 / 60, m.time);
      m.gadgets.setTime(m.time); m.gadgets.update(1 / 60);
      m.time += 1 / 60;
    }
    const after = m.gadgets.counts(me.id);
    const owners = m.gadgets.snares ? m.gadgets.snares.map((s) => s.ownerId) : [];
    const d = (a, b) => Math.max(0, a - b);
    const delta = d(after.mines, before.mines) + d(after.snares, before.snares) + d(after.beacons, before.beacons) + d(after.aegis, before.aegis) + d(after.waves, before.waves);
    return { delta: delta + (tetherSeen ? 1 : 0), counts: after, before, owners, tether: tetherSeen };
  }, s);
  check(`SUB ${s} deploys`, r.delta > 0, JSON.stringify(r));
}

check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

console.log(`\n${pass} passed, ${fail} failed`);
await browser.close();
server.kill();
process.exit(fail ? 1 : 0);

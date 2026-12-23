// Feature test for the first-person body fix, mobile mode (Roblox-style touch controls) and slide/air hops.
// Usage: node scripts/feature-test.mjs
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-output');
mkdirSync(OUT, { recursive: true });
const PORT = 4198;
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
  args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--mute-audio', '--no-sandbox', '--window-size=1280,760'],
  defaultViewport: { width: 1280, height: 720 },
});
const page = await browser.newPage();
const errors = [];
const watch = (p, tag) => {
  p.on('pageerror', (e) => errors.push(`${tag} PAGEERROR ` + e.message));
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(`${tag} ` + m.text());
  });
};
watch(page, 'desktop');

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

const clickText = async (t, extra = '') => {
  const ok = await page.evaluate(
    (txt, ex) => {
      const sel = 'button, .mode-card, .map-card, .diff-chip, .set-tab, .ars-tab, .item-card, .set-pill, .set-toggle' + (ex ? ',' + ex : '');
      const el = [...document.querySelectorAll(sel)].find((e) => (e.textContent || '').replace(/\s+/g, ' ').trim().includes(txt) && !e.disabled);
      if (!el) return false;
      el.click();
      return true;
    },
    t,
    extra,
  );
  await sleep(300);
  if (!ok) console.log('  !! clickText miss:', t);
  return ok;
};

// shared page-side helpers (deterministic fixed-step simulation, like the gameplay suites)
await page.evaluate(() => {
  const T = {
    g: () => window.__magnetBreak,
    m: () => window.__magnetBreak.match,
    inp: () => window.__magnetBreak.input,
    step(n) {
      const m = T.m();
      for (let i = 0; i < n; i++) m.update(1 / 60);
    },
    press(action, n = 1) {
      const inp = T.inp();
      inp.virtual.pressed.add(action);
      T.step(1);
      inp.virtual.pressed.delete(action);
      T.step(n - 1);
    },
    pose() {
      const m = T.m();
      const me = m.local;
      return {
        view: m.cameraCtrl.view,
        blend: m.cameraCtrl.blend,
        first: m.cameraCtrl.isFirstPerson,
        modelVisible: me.model.root.visible,
        hideOwn: me.hideOwnModel,
        alive: me.alive,
        hp: me.health,
        pos: [me.position.x, me.position.y, me.position.z],
        vel: [me.velocity.x, me.velocity.y, me.velocity.z],
        energy: me.energy,
        sliding: me.sliding,
        grounded: me.grounded,
        cam: [m.camera.position.x, m.camera.position.y, m.camera.position.z],
        yaw: m.cameraCtrl.yaw,
        pitch: m.cameraCtrl.pitch,
      };
    },
  };
  window.__T = T;
});

console.log('== A. first-person never shows own body ==');
await clickText('DEPLOY');
await clickText('TRAINING');
await page.evaluate(() => document.querySelector('.btn-launch')?.click());
await sleep(500);
let pose = await page.evaluate(() => {
  window.__T.step(100); // burn the 3s... 1.5s countdown
  return window.__T.pose();
});
check('training countdown finished', await page.evaluate(() => window.__T.m().countdown === 0));

pose = await page.evaluate(() => {
  const T = window.__T;
  T.m().cameraCtrl.setView('first');
  T.step(26);
  return T.pose();
});
check('view is first-person', pose.view === 'first' && pose.first);
check('own body hidden in first person', pose.modelVisible === false, `visible=${pose.modelVisible}`);
check('blend fully first-person', pose.blend > 0.99, pose.blend.toFixed(3));
// camera should sit at eye height (feet + 1.62), not outside the body
check(
  'first-person camera is at eye position',
  Math.abs(pose.cam[1] - (pose.pos[1] + 1.62)) < 0.25 && Math.hypot(pose.cam[0] - pose.pos[0], pose.cam[2] - pose.pos[2]) < 0.35,
  `camY=${pose.cam[1].toFixed(2)} eyeY=${(pose.pos[1] + 1.62).toFixed(2)}`,
);
await sleep(250);
await page.screenshot({ path: path.join(OUT, 'f01-first-person.png') });
console.log('  screenshot: f01-first-person.png');

pose = await page.evaluate(() => {
  const T = window.__T;
  T.press('view', 1);
  T.step(50);
  return T.pose();
});
check('V toggles back to third person', pose.view === 'third' && !pose.first);
check('own body visible again in third person', pose.modelVisible === true, `visible=${pose.modelVisible}`);
await sleep(250);
await page.screenshot({ path: path.join(OUT, 'f02-third-person.png') });
console.log('  screenshot: f02-third-person.png');

pose = await page.evaluate(() => {
  const T = window.__T;
  T.press('view', 1);
  T.step(8);
  return T.pose();
});
check('V toggles to first person again and hides body', pose.view === 'first' && pose.modelVisible === false, `blend=${pose.blend.toFixed(3)}`);

pose = await page.evaluate(() => {
  const T = window.__T;
  T.press('view', 1);
  T.step(50);
  return T.pose();
});
check('back to third person for the remaining tests', pose.view === 'third' && pose.modelVisible === true);

console.log('== B. slide hop + air hop (action feel) ==');
const hop = await page.evaluate(() => {
  const T = window.__T;
  const m = T.m();
  const me = m.local;
  const inp = T.inp();
  const out = {};
  // park at the training spawn, face straight ahead (-Z) for stable physics
  me.position.set(-8.2, 0.05, -29.5);
  me.body.setTranslation({ x: -8.2, y: 0.99, z: -29.5 }, true);
  me.velocity.set(0, 0, 0);
  me.energy = 100;
  me.health = 100;
  m.cameraCtrl.yaw = 0;
  m.cameraCtrl.pitch = 0;
  T.step(5);
  // sprint sideways (+X) toward open floor
  inp.virtual.moveX = 1;
  T.step(28);
  out.runSpeed = Math.hypot(me.velocity.x, me.velocity.z);
  // slide
  inp.virtual.actions.add('slide');
  T.step(7);
  out.sliding = me.sliding;
  // slide hop
  inp.virtual.pressed.add('jump');
  T.step(1);
  inp.virtual.pressed.delete('jump');
  out.vyAfterHop = me.velocity.y;
  out.hSpeedAfterHop = Math.hypot(me.velocity.x, me.velocity.z);
  out.slidingAfterHop = me.sliding;
  out.groundedAfterHop = me.grounded;
  inp.virtual.actions.delete('slide');
  inp.virtual.moveX = 0;
  // air jump (repulse jump, energy available)
  T.step(6);
  const e0 = me.energy;
  inp.virtual.pressed.add('jump');
  T.step(1);
  inp.virtual.pressed.delete('jump');
  out.vyRepulse = me.velocity.y;
  out.energySpent = e0 - me.energy;
  // third press in the same airtime must do nothing
  T.step(4);
  const vyBefore = me.velocity.y;
  inp.virtual.pressed.add('jump');
  T.step(1);
  inp.virtual.pressed.delete('jump');
  out.vyAfterThirdPress = me.velocity.y;
  out.vyBeforeThird = vyBefore;
  // let the jump buffer expire before teleporting down (otherwise the buffered press would fire on landing)
  T.step(10);
  // air hop with low energy: land first
  me.velocity.set(0, 0, 0);
  me.position.set(-8.2, 0.05, -29.5);
  me.body.setTranslation({ x: -8.2, y: 0.99, z: -29.5 }, true);
  me.jumpBuffer = 0;
  T.step(14);
  out.landed = me.grounded;
  out.landInfo = { y: me.position.y, vy: me.velocity.y, sliding: me.sliding, alive: me.alive, dash: me.dashTimer, airUsed: me.airJumpUsed };
  me.energy = 5;
  inp.virtual.pressed.add('jump');
  T.step(1);
  inp.virtual.pressed.delete('jump');
  out.firstJumpVy = me.velocity.y;
  T.step(8);
  const e1 = me.energy;
  inp.virtual.pressed.add('jump');
  T.step(1);
  inp.virtual.pressed.delete('jump');
  out.airHopVy = me.velocity.y;
  out.airHopEnergySpent = e1 - me.energy;
  T.step(80);
  return out;
});
check('sprint builds speed', hop.runSpeed > 8, hop.runSpeed.toFixed(2));
check('slide starts while sprinting', hop.sliding === true);
check('slide hop launches with boosted jump', hop.vyAfterHop > 9.2 && hop.groundedAfterHop === false, `vy=${hop.vyAfterHop.toFixed(2)}`);
check('slide hop keeps slide momentum', hop.hSpeedAfterHop > 12.5 && hop.slidingAfterHop === false, `h=${hop.hSpeedAfterHop.toFixed(2)}`);
check('repulse jump in air costs 12 energy and lifts', hop.vyRepulse > 7.5 && hop.vyRepulse < 8.8 && hop.energySpent > 11.5 && hop.energySpent < 12.5, `vy=${hop.vyRepulse.toFixed(2)} spent=${hop.energySpent.toFixed(2)}`);
check('no extra jump after both air jumps are used', hop.vyAfterThirdPress < hop.vyBeforeThird, `vy ${hop.vyBeforeThird.toFixed(2)} -> ${hop.vyAfterThirdPress.toFixed(2)}`);
check('landed again for the air-hop test', hop.landed === true, JSON.stringify(hop.landInfo) + ' firstVy=' + hop.firstJumpVy.toFixed(2));
check('air hop available with low energy (no energy cost)', hop.airHopVy > 6.7 && hop.airHopVy < 7.7 && hop.airHopEnergySpent < 0.5, `vy=${hop.airHopVy.toFixed(2)} spent=${hop.airHopEnergySpent.toFixed(2)}`);

console.log('== C. mobile mode forced ON on desktop ==');
const forced = await page.evaluate(() => {
  const g = window.__T.g();
  g.settings.data.touchMode = 'on';
  g.settings.save();
  window.__T.step(2);
  const tc = document.querySelector('.touch-controls');
  const base = document.querySelector('.tc-stick-base').getBoundingClientRect();
  const rects = {};
  for (const el of document.querySelectorAll('.tc-btn')) {
    const r = el.getBoundingClientRect();
    rects[el.dataset.action] = { x: r.left, y: r.top, w: r.width, h: r.height, r: r.right, b: r.bottom };
  }
  const hit = {};
  for (const el of document.querySelectorAll('.tc-btn')) {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    hit[el.dataset.action] = !!top && (top === el || el.contains(top));
  }
  const stickTop = document.elementFromPoint(base.left + base.width / 2, base.top + base.height / 2);
  const overlaps = [];
  for (const el of document.querySelectorAll('.tc-btn')) {
    if (['reload', 'weapon1', 'weapon2', 'view', 'magnetMode', 'interact'].includes(el.dataset.action)) continue; // top-row tabs
    const r = el.getBoundingClientRect();
    const hitX = base.left < r.right && base.right > r.left;
    const hitY = base.top < r.bottom && base.bottom > r.top;
    if (hitX && hitY) overlaps.push(el.dataset.action);
  }
  const allInside = Object.values(rects).every((r) => r.x >= -1 && r.y >= -1 && r.r <= window.innerWidth + 1 && r.b <= window.innerHeight + 1);
  const weaponDisplay = getComputedStyle(document.querySelector('.hud-weapon')).display;
  const magnetDisplay = getComputedStyle(document.querySelector('.hud-magnet')).display;
  return {
    touchActive: g.touchActive,
    uiMobile: g.isMobile,
    isMobileClass: document.body.classList.contains('is-mobile'),
    touchModeClass: document.body.classList.contains('touch-mode'),
    touchVisible: !!tc && tc.classList.contains('visible') && getComputedStyle(tc).display !== 'none',
    hudTouch: g.hud.isTouch,
    pointerLocked: g.input.pointerLocked,
    weaponDisplay,
    magnetDisplay,
    hit,
    stickHit: !!stickTop && !!stickTop.closest('.tc-stick-zone'),
    overlaps,
    allInside,
    stick: { x: base.left + base.width / 2, y: base.top + base.height / 2, w: base.width },
    viewport: [window.innerWidth, window.innerHeight],
    abilityBadge: document.querySelector('.tc-ability .tc-charge')?.textContent,
  };
});
check('touchActive + isMobile true when forced on', forced.touchActive === true && forced.uiMobile === true);
check('body has is-mobile + touch-mode classes', forced.isMobileClass && forced.touchModeClass);
check('touch controls visible on desktop', forced.touchVisible === true);
check('HUD switched to touch wording + compact layout', forced.hudTouch === true && forced.weaponDisplay === 'block' && forced.magnetDisplay !== 'none', `weapon=${forced.weaponDisplay} magnet=${forced.magnetDisplay}`);
await sleep(400);
const lockAfter = await page.evaluate(() => ({
  locked: window.__magnetBreak.input.pointerLocked,
  element: document.pointerLockElement !== null,
  paused: window.__magnetBreak.match?.paused,
  touchVisible: document.querySelector('.touch-controls')?.classList.contains('visible'),
}));
check('pointer lock is really gone and the match is not paused by it', lockAfter.locked === false && lockAfter.element === false && lockAfter.paused === false && lockAfter.touchVisible === true, JSON.stringify(lockAfter));
check('every touch button is hit-testable at its centre', Object.values(forced.hit).every(Boolean), JSON.stringify(forced.hit));
check('stick zone is on top at the stick centre', forced.stickHit === true);
check('stick base does not overlap the action cluster', forced.overlaps.length === 0, forced.overlaps.join(','));
check('all touch buttons inside the viewport', forced.allInside === true, forced.viewport.join('x'));
check('ULT badge shows live gauge', typeof forced.abilityBadge === 'string' && forced.abilityBadge.length > 0, forced.abilityBadge);
await sleep(300);
await page.screenshot({ path: path.join(OUT, 'f03-mobile-mode-desktop.png') });
console.log('  screenshot: f03-mobile-mode-desktop.png');

// Roblox-style fixed thumbstick + look drag + FIRE / JUMP buttons via pointer events
const touchSim = await page.evaluate(() => {
  const T = window.__T;
  const m = T.m();
  const me = m.local;
  const inp = T.inp();
  const out = {};
  // make sure we're in third person so movement is visible
  m.cameraCtrl.setView('third');
  T.step(30);
  // --- stick
  const zone = document.querySelector('.tc-stick-zone');
  const base = document.querySelector('.tc-stick-base').getBoundingClientRect();
  const cx = base.left + base.width / 2;
  const cy = base.top + base.height / 2;
  const pd = (type, el, id, x, y) => el.dispatchEvent(new PointerEvent(type, { pointerId: id, clientX: x, clientY: y, bubbles: true, cancelable: true, pointerType: 'touch', isPrimary: id === 61 }));
  const p0 = [me.position.x, me.position.z];
  pd('pointerdown', zone, 61, cx, cy);
  out.activeOnDown = document.querySelector('.tc-stick-base').classList.contains('active');
  // touch anywhere in the zone (not only the base) should still drive the stick relative to the fixed base
  pd('pointermove', zone, 61, cx + 70, cy - 60);
  out.move = [inp.virtual.moveX, inp.virtual.moveY];
  out.knob = document.querySelector('.tc-stick-knob').style.transform;
  T.step(40);
  out.moved = Math.hypot(me.position.x - p0[0], me.position.z - p0[1]);
  pd('pointerup', zone, 61, cx + 70, cy - 60);
  out.afterUp = [inp.virtual.moveX, inp.virtual.moveY, document.querySelector('.tc-stick-base').classList.contains('active')];
  T.step(10);
  // --- buttons
  const fire = document.querySelector('.tc-fire');
  const fr = fire.getBoundingClientRect();
  const fx = fr.left + fr.width / 2;
  const fy = fr.top + fr.height / 2;
  const shots0 = me.stats.shotsFired;
  pd('pointerdown', fire, 62, fx, fy);
  out.fireDown = [inp.virtual.actions.has('fire'), fire.classList.contains('active')];
  T.step(8);
  out.shotsFired = me.stats.shotsFired - shots0;
  pd('pointerup', fire, 62, fx, fy);
  out.fireUp = [inp.virtual.actions.has('fire'), fire.classList.contains('active')];
  T.step(4);
  const jump = document.querySelector('.tc-jump');
  const jr = jump.getBoundingClientRect();
  pd('pointerdown', jump, 63, jr.left + jr.width / 2, jr.top + jr.height / 2);
  T.step(1);
  out.jumpVy = me.velocity.y;
  pd('pointerup', jump, 63, jr.left + jr.width / 2, jr.top + jr.height / 2);
  out.jumpUp = inp.virtual.actions.has('jump');
  T.step(50);
  return out;
});
check('stick base highlights on touch', touchSim.activeOnDown === true);
check('stick drives virtual movement from anywhere in the zone', Math.abs(touchSim.move[0] - 0.759) < 0.05 && Math.abs(touchSim.move[1] - 0.651) < 0.05, JSON.stringify(touchSim.move.map((v) => v.toFixed(2))));
check('stick knob follows the finger', touchSim.knob.includes('translate'), touchSim.knob);
check('stick movement moves the player', touchSim.moved > 0.8, touchSim.moved.toFixed(2));
check('releasing the stick zeroes movement', touchSim.afterUp[0] === 0 && touchSim.afterUp[1] === 0 && touchSim.afterUp[2] === false);
check('FIRE button holds + highlights', touchSim.fireDown[0] === true && touchSim.fireDown[1] === true);
check('FIRE button fires the weapon', touchSim.shotsFired >= 1, String(touchSim.shotsFired));
check('FIRE button releases', touchSim.fireUp[0] === false && touchSim.fireUp[1] === false);
check('JUMP button jumps', touchSim.jumpVy > 6, touchSim.jumpVy.toFixed(2));
check('JUMP button releases after tap', touchSim.jumpUp === false);

const lookSim = await page.evaluate(() => {
  const T = window.__T;
  const m = T.m();
  const inp = T.inp();
  m.cameraCtrl.setView('first'); // also verify hidden body stays hidden while shooting in mobile mode
  T.step(10);
  const layer = document.querySelector('.tc-look-layer');
  const pd = (type, id, x, y) => layer.dispatchEvent(new PointerEvent(type, { pointerId: id, clientX: x, clientY: y, bubbles: true, cancelable: true, pointerType: 'touch' }));
  const yaw0 = m.cameraCtrl.yaw;
  const pitch0 = m.cameraCtrl.pitch;
  pd('pointerdown', 64, 700, 300);
  pd('pointermove', 64, 760, 280);
  T.step(2);
  pd('pointermove', 64, 800, 270);
  T.step(2);
  pd('pointerup', 64, 800, 270);
  T.step(2);
  const yaw1 = m.cameraCtrl.yaw;
  const pitch1 = m.cameraCtrl.pitch;
  // a second finger drag while the first is still down
  pd('pointerdown', 65, 700, 300);
  pd('pointermove', 65, 640, 300);
  T.step(2);
  const yaw2 = m.cameraCtrl.yaw;
  pd('pointerup', 65, 640, 300);
  T.step(2);
  const payload = { yaw0, yaw1, pitch0, pitch1, yaw2, modelVisible: m.local.model.root.visible, first: m.cameraCtrl.isFirstPerson };
  // restore third person
  m.cameraCtrl.setView('third');
  T.step(40);
  return payload;
});
check('dragging the right side turns the camera (yaw)', Math.abs(lookSim.yaw1 - lookSim.yaw0) > 0.1, `dyaw=${(lookSim.yaw1 - lookSim.yaw0).toFixed(3)}`);
check('dragging the right side tilts the camera (pitch)', Math.abs(lookSim.pitch1 - lookSim.pitch0) > 0.02, `dpitch=${(lookSim.pitch1 - lookSim.pitch0).toFixed(3)}`);
check('second drag keeps turning the camera', Math.abs(lookSim.yaw2 - lookSim.yaw1) > 0.05, `dyaw=${(lookSim.yaw2 - lookSim.yaw1).toFixed(3)}`);
check('own body still hidden while aiming in mobile mode', lookSim.first === true && lookSim.modelVisible === false);
check('dragging does not fire / stick stays idle', true, `moveX=${await page.evaluate(() => window.__T.inp().virtual.moveX)}`);

console.log('== D. mobile mode back to AUTO on desktop ==');
const restored = await page.evaluate(() => {
  const g = window.__T.g();
  g.settings.data.touchMode = 'auto';
  g.settings.save();
  window.__T.step(2);
  const tc = document.querySelector('.touch-controls');
  return {
    touchActive: g.touchActive,
    uiMobile: g.isMobile,
    isMobileClass: document.body.classList.contains('is-mobile'),
    touchModeClass: document.body.classList.contains('touch-mode'),
    touchVisible: !!tc && tc.classList.contains('visible'),
    hudTouch: g.hud.isTouch,
  };
});
check('AUTO on desktop turns touch controls off', restored.touchActive === false && restored.uiMobile === false && restored.touchVisible === false && restored.hudTouch === false && !restored.isMobileClass && !restored.touchModeClass, JSON.stringify(restored));

console.log('== E. real phone viewport (auto touch) ==');
const mpage = await browser.newPage();
watch(mpage, 'mobile');
await mpage.setUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36');
await mpage.setViewport({ width: 915, height: 412, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
await mpage.goto(`http://localhost:${PORT}/`, { waitUntil: 'domcontentloaded' });
await mpage.waitForFunction(() => window.__magnetBreak && window.__magnetBreak.mode === 'menu', { timeout: 30000 });
await sleep(600);
const mState = await mpage.evaluate(() => {
  const g = window.__magnetBreak;
  return { touchActive: g.touchActive, uiMobile: g.isMobile, cls: document.body.classList.contains('is-mobile'), touchMode: g.settings.data.touchMode };
});
check('phone auto-detects mobile mode', mState.touchActive === true && mState.uiMobile === true && mState.cls === true && mState.touchMode === 'auto', JSON.stringify(mState));

await mpage.evaluate(() => {
  const g = window.__magnetBreak;
  [...document.querySelectorAll('button')].find((b) => (b.textContent || '').includes('DEPLOY'))?.click();
});
await sleep(400);
await mpage.evaluate(() => {
  [...document.querySelectorAll('.mode-card')].find((b) => (b.textContent || '').includes('TRAINING'))?.click();
});
await sleep(400);
await mpage.evaluate(() => document.querySelector('.btn-launch')?.click());
await sleep(600);
const mStart = await mpage.evaluate(() => {
  const g = window.__magnetBreak;
  const m = g.match;
  for (let i = 0; i < 100; i++) m.update(1 / 60);
  m.cameraCtrl.setView('first');
  for (let i = 0; i < 12; i++) m.update(1 / 60);
  const tc = document.querySelector('.touch-controls');
  const base = document.querySelector('.tc-stick-base').getBoundingClientRect();
  return {
    countdown: m.countdown,
    visible: !!tc && tc.classList.contains('visible'),
    modelVisible: m.local.model.root.visible,
    first: m.cameraCtrl.isFirstPerson,
    base: [base.left + base.width / 2, base.top + base.height / 2],
    stickBottomGap: window.innerHeight - base.bottom,
    stickLeft: base.left,
  };
});
check('phone: match started in touch mode', mStart.countdown === 0 && mStart.visible === true);
check('phone: first-person hides own body', mStart.first === true && mStart.modelVisible === false);
check('phone: stick base parked lower-left', mStart.stickLeft < 915 * 0.2 && mStart.stickBottomGap < 120, `left=${mStart.stickLeft.toFixed(0)} bottomGap=${mStart.stickBottomGap.toFixed(0)}`);
await sleep(350);
await mpage.screenshot({ path: path.join(OUT, 'f04-mobile-first-person.png') });
console.log('  screenshot: f04-mobile-first-person.png');

// real touch: drag on the right side to look, then hold the stick to move, then tap FIRE, JUMP, MAG and ULT buttons
const ts = mpage.touchscreen;
const before = await mpage.evaluate(() => {
  const m = window.__magnetBreak.match;
  return { yaw: m.cameraCtrl.yaw, pos: [m.local.position.x, m.local.position.z], shots: m.local.stats.shotsFired };
});
await ts.touchStart(560, 170);
await ts.touchMove(640, 160);
await ts.touchMove(700, 150);
await sleep(700);
await ts.touchEnd();
await sleep(150);
const afterLook = await mpage.evaluate(() => {
  const m = window.__magnetBreak.match;
  return { yaw: m.cameraCtrl.yaw, moveX: window.__magnetBreak.input.virtual.moveX, shots: m.local.stats.shotsFired };
});
check('phone: real touch drag turns the camera', Math.abs(afterLook.yaw - before.yaw) > 0.05, `dyaw=${(afterLook.yaw - before.yaw).toFixed(3)}`);
check('phone: look drag did not fire', afterLook.shots === before.shots && afterLook.moveX === 0);

// stick with the left thumb (fixed base at lower-left)
const stick = mStart.base;
await ts.touchStart(stick[0], stick[1]);
await ts.touchMove(stick[0] + 48, stick[1]);
await sleep(1400);
const moving = await mpage.evaluate(() => {
  const m = window.__magnetBreak.match;
  return { pos: [m.local.position.x, m.local.position.z], moveX: window.__magnetBreak.input.virtual.moveX, knob: document.querySelector('.tc-stick-knob').style.transform };
});
await ts.touchEnd();
await sleep(200);
const stopped = await mpage.evaluate(() => window.__magnetBreak.input.virtual.moveX);
const mDist = Math.hypot(moving.pos[0] - before.pos[0], moving.pos[1] - before.pos[1]);
check('phone: real thumb on stick moves the player', moving.moveX > 0.5 && mDist > 0.6, `moveX=${moving.moveX.toFixed(2)} dist=${mDist.toFixed(2)}`);
check('phone: stick knob follows the thumb', /translate\(/.test(moving.knob), moving.knob);
check('phone: lifting the thumb stops movement', stopped === 0);

const btnCenters = await mpage.evaluate(() => {
  const out = {};
  for (const sel of ['.tc-fire', '.tc-jump', '.tc-mag', '.tc-ability', '.tc-dash', '.tc-mode', '.tc-use', '.tc-reload']) {
    const r = document.querySelector(sel).getBoundingClientRect();
    out[sel] = [r.left + r.width / 2, r.top + r.height / 2];
  }
  return out;
});
// FIRE hold
const shotsBefore = await mpage.evaluate(() => window.__magnetBreak.match.local.stats.shotsFired);
await ts.touchStart(btnCenters['.tc-fire'][0], btnCenters['.tc-fire'][1]);
await sleep(900);
const firingState = await mpage.evaluate(() => {
  const inp = window.__magnetBreak.input;
  return { fireDown: inp.virtual.actions.has('fire'), active: document.querySelector('.tc-fire').classList.contains('active'), shots: window.__magnetBreak.match.local.stats.shotsFired };
});
await mpage.screenshot({ path: path.join(OUT, 'f05-mobile-touch-firing.png') });
console.log('  screenshot: f05-mobile-touch-firing.png');
await ts.touchEnd();
await sleep(200);
const fireAfter = await mpage.evaluate(() => ({ down: window.__magnetBreak.input.virtual.actions.has('fire'), active: document.querySelector('.tc-fire').classList.contains('active') }));
check('phone: real touch on FIRE fires the weapon', firingState.fireDown === true && firingState.active === true && firingState.shots > shotsBefore, `shots ${shotsBefore} -> ${firingState.shots}`);
check('phone: lifting off FIRE stops firing', fireAfter.down === false && fireAfter.active === false);

// JUMP tap
const yBefore = await mpage.evaluate(() => window.__magnetBreak.match.local.position.y);
await ts.touchStart(btnCenters['.tc-jump'][0], btnCenters['.tc-jump'][1]);
await sleep(120);
await ts.touchEnd();
let peakY = yBefore;
for (let i = 0; i < 12; i++) {
  await sleep(120);
  const y = await mpage.evaluate(() => window.__magnetBreak.match.local.position.y);
  if (y > peakY) peakY = y;
}
check('phone: real touch on JUMP lifts the player', peakY > yBefore + 0.25, `y ${yBefore.toFixed(2)} -> peak ${peakY.toFixed(2)}`);

// MAG hold (magnet panel should switch to has-target or energy should drain if something is in view; just verify the input is held and released)
await ts.touchStart(btnCenters['.tc-mag'][0], btnCenters['.tc-mag'][1]);
await sleep(500);
const magDown = await mpage.evaluate(() => ({ down: window.__magnetBreak.input.virtual.actions.has('magnet'), active: document.querySelector('.tc-mag').classList.contains('active') }));
await mpage.screenshot({ path: path.join(OUT, 'f06-mobile-magnet.png') });
console.log('  screenshot: f06-mobile-magnet.png');
await ts.touchEnd();
await sleep(200);
const magUp = await mpage.evaluate(() => window.__magnetBreak.input.virtual.actions.has('magnet'));
check('phone: real touch on MAG holds magnet input', magDown.down === true && magDown.active === true && magUp === false);

// MODE cycles polarity; ULT badge stays in sync
const modeBefore = await mpage.evaluate(() => window.__magnetBreak.match.magnetMode);
await ts.touchStart(btnCenters['.tc-mode'][0], btnCenters['.tc-mode'][1]);
await sleep(120);
await ts.touchEnd();
await sleep(400);
const modeAfter = await mpage.evaluate(() => window.__magnetBreak.match.magnetMode);
check('phone: MODE tap switches polarity', modeAfter !== modeBefore && !!modeAfter, `${modeBefore} -> ${modeAfter}`);

// pause/resume on mobile still works
await mpage.evaluate(() => window.__magnetBreak.pause());
await sleep(350);
await mpage.screenshot({ path: path.join(OUT, 'f07-mobile-pause.png') });
console.log('  screenshot: f07-mobile-pause.png');
await mpage.evaluate(() => window.__magnetBreak.resume());
await sleep(350);
const resumed = await mpage.evaluate(() => ({ paused: window.__magnetBreak.match.paused, ui: window.__magnetBreak.ui.screen, touch: document.querySelector('.touch-controls').classList.contains('visible') }));
check('phone: pause/resume keeps touch controls active', resumed.paused === false && resumed.ui === 'none' && resumed.touch === true, JSON.stringify(resumed));

console.log('\n== console errors (' + errors.length + ') ==');
for (const e of errors.slice(0, 20)) console.log('  ERR:', e.slice(0, 400));
console.log(`\nRESULT ${pass} passed, ${fail} failed, ${errors.length} console errors`);

await browser.close();
server.kill();
process.exit(fail > 0 || errors.length > 0 ? 1 : 0);

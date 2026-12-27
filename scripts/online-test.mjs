// Online 2-player E2E test for MAGNET BREAK.
// Spawns server/online-server.mjs serving ./dist + /ws, opens two headless
// browser pages (host + guest), creates a room, joins with the 4-letter code,
// toggles team/ready, chats, starts a real duel match, exchanges live snapshots
// and inputs, checks zero console errors, and captures screenshots.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-output');
mkdirSync(OUT, { recursive: true });
const PORT = 8793;
const URL = `http://127.0.0.1:${PORT}/`;
const BROWSERS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];
const exe = BROWSERS.find((p) => existsSync(p));
if (!exe) throw new Error('No Chromium browser found');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
const check = (cond, label) => {
  if (cond) {
    passed++;
    console.log('  PASS:', label);
  } else {
    failed++;
    console.error('  FAIL:', label);
  }
};

const server = spawn(process.execPath, [path.join(ROOT, 'server', 'online-server.mjs')], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), ONLINE_QUIET: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stderr.on('data', (d) => process.stderr.write('[online-server] ' + d));
for (let i = 0; i < 40; i++) {
  try {
    const r = await fetch(`${URL}health`);
    if (r.ok) break;
  } catch {
    /* waiting */
  }
  await sleep(150);
}

const errors = [];
const browser = await puppeteer.launch({
  executablePath: exe,
  headless: 'new',
  args: [
    '--enable-unsafe-swiftshader',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--ignore-gpu-blocklist',
    '--enable-webgl',
    '--autoplay-policy=no-user-gesture-required',
    '--mute-audio',
    '--no-sandbox',
    '--window-size=1280,720',
  ],
  defaultViewport: { width: 1280, height: 720, deviceScaleFactor: 1 },
});

const attachErrors = (page, tag) => {
  page.on('console', (msg) => {
    const text = msg.text();
    if (msg.type() === 'error') {
      errors.push(`[${tag}] ${text}`);
      console.error(`  [console.error ${tag}]`, text);
    }
  });
  page.on('pageerror', (err) => {
    const text = `PAGEERROR: ${err?.message || String(err)}`;
    errors.push(`[${tag}] ${text}`);
    console.error(`  [pageerror ${tag}]`, text);
  });
};

try {
  const host = await browser.newPage();
  await host.evaluateOnNewDocument(() => { try { if (!localStorage.getItem('mb_settings_v1')) localStorage.setItem('mb_settings_v1', JSON.stringify({ __v: 2, language: 'en' })); } catch {} });
  const guest = await browser.newPage();
  await guest.evaluateOnNewDocument(() => { try { if (!localStorage.getItem('mb_settings_v1')) localStorage.setItem('mb_settings_v1', JSON.stringify({ __v: 2, language: 'en' })); } catch {} });
  attachErrors(host, 'host');
  attachErrors(guest, 'guest');

  await Promise.all([
    host.goto(URL, { waitUntil: 'networkidle0' }),
    guest.goto(URL, { waitUntil: 'networkidle0' }),
  ]);

  await Promise.all([
    host.waitForFunction(() => window.__magnetBreak?.mode === 'menu', { timeout: 20000 }),
    guest.waitForFunction(() => window.__magnetBreak?.mode === 'menu', { timeout: 20000 }),
  ]);
  check(true, 'host and guest booted to menu');

  // Open Online screen on host & create room
  await host.evaluate(() => {
    window.__magnetBreak.profile.data.name = 'ALPHAHOST';
    window.__magnetBreak.ui.show('online');
  });
  await host.waitForSelector('.screen-online');
  const btnInfo = await host.evaluate(() => {
    const btns = [...document.querySelectorAll('button')];
    const target = btns.find((b) => b.textContent?.includes('CREATE ROOM'));
    target?.click();
    return { found: !!target, disabled: target?.disabled, url: window.__magnetBreak.net.url, state: window.__magnetBreak.net.state };
  });
  console.log('  create click:', btnInfo);
  await sleep(1000);
  const netDiag = await host.evaluate(() => ({
    state: window.__magnetBreak.net.state,
    err: window.__magnetBreak.net.lastError,
    peerId: window.__magnetBreak.net.peerId,
    room: window.__magnetBreak.net.room,
    url: window.__magnetBreak.net.url,
  }));
  console.log('  host net diag:', JSON.stringify(netDiag));
  await host.waitForFunction(() => !!window.__magnetBreak.net.room?.code, { timeout: 8000 });
  const code = await host.evaluate(() => window.__magnetBreak.net.room.code);
  check(typeof code === 'string' && code.length === 4, `host created room ${code}`);

  // Host switches to DUEL and turns Bot fill OFF for pure 1v1
  await host.evaluate(() => {
    const g = window.__magnetBreak;
    g.net.updateConfig({ mode: 'duel', map: 'skyline', difficulty: 'normal', public: true, fillBots: false });
  });
  await sleep(300);

  // Guest opens invite URL directly (?room=CODE)
  await guest.goto(`${URL}?room=${code}`, { waitUntil: 'networkidle0' });
  await guest.waitForFunction(() => window.__magnetBreak?.mode === 'menu' && window.__magnetBreak.net.connected, { timeout: 20000 });
  await guest.evaluate(() => {
    window.__magnetBreak.profile.data.name = 'BETAGUEST';
    const btns = [...document.querySelectorAll('button')];
    btns.find((b) => b.textContent?.trim() === 'JOIN')?.click();
  });
  await guest.waitForFunction(() => window.__magnetBreak.net.room?.members?.length === 2, { timeout: 8000 });
  await host.waitForFunction(() => window.__magnetBreak.net.room?.members?.length === 2, { timeout: 8000 });
  check(true, 'guest joined host room via invite code');

  // Guest readies up and sends a chat message
  await guest.evaluate(() => {
    window.__magnetBreak.net.setReady(true);
    window.__magnetBreak.net.sendChat('READY TO DUEL!');
  });
  await sleep(1200);
  const chatDiag = await Promise.all([
    host.evaluate(() => ({ state: window.__magnetBreak.net.state, log: window.__magnetBreak.net.chatLog.map((c) => c.text), room: !!window.__magnetBreak.net.room })),
    guest.evaluate(() => ({ state: window.__magnetBreak.net.state, log: window.__magnetBreak.net.chatLog.map((c) => c.text), room: !!window.__magnetBreak.net.room, ready: window.__magnetBreak.net.room?.members?.map((m) => m.ready) })),
  ]);
  console.log('  chat diag host:', JSON.stringify(chatDiag[0]), 'guest:', JSON.stringify(chatDiag[1]));
  await host.waitForFunction(
    () => window.__magnetBreak.net.chatLog.some((c) => c.text === 'READY TO DUEL!'),
    { timeout: 6000 },
  );
  check(true, 'room chat synced between guest and host');
  await host.screenshot({ path: path.join(OUT, 'o01-lobby-host.png') });
  console.log('  screenshot: o01-lobby-host.png');

  // ---- Lobby practice range: host starts, guest follows, hologram pose relays, targets break
  await host.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').includes('START PRACTICE RANGE'));
    btn?.click();
  });
  await Promise.all([
    host.waitForFunction(() => window.__magnetBreak.practiceActive === true && window.__magnetBreak.mode === 'match', { timeout: 8000 }),
    guest.waitForFunction(() => window.__magnetBreak.practiceActive === true && window.__magnetBreak.mode === 'match', { timeout: 8000 }),
  ]);
  const practice = await host.evaluate(() => {
    const g = window.__magnetBreak;
    const m = g.match;
    const targets = m ? m.magnets.objects.filter((o) => o.spec.breakable && o.spec.fixed && !o.broken) : [];
    const t0 = targets[0];
    const broke = t0 ? !!t0.damage(999, m.time ?? 0) : false;
    return { active: g.practiceActive, mode: m?.config?.mode ?? m?.modeId, overlay: !!document.querySelector('.practice-overlay'), targets: targets.length, broke };
  });
  check(practice.active && practice.mode === 'sandbox' && practice.overlay && practice.targets >= 6, `host practice range active (${practice.targets} targets, overlay=${practice.overlay})`);
  check(practice.broke, 'practice target breaks when destroyed');
  // guest pose relay -> host builds a moving hologram for the guest
  await guest.evaluate(() => window.__magnetBreak.updatePractice(0.2));
  await sleep(350);
  await host.evaluate(() => window.__magnetBreak.updatePractice(1 / 60));
  const holoCount = await host.evaluate(() => window.__magnetBreak.practiceHolograms.size);
  check(holoCount >= 1, `guest pose relayed as host hologram (count=${holoCount})`);
  // host exits -> guest follows back to the online lobby
  await host.evaluate(() => document.querySelector('.practice-overlay button')?.click());
  await Promise.all([
    host.waitForFunction(() => window.__magnetBreak.practiceActive === false && window.__magnetBreak.mode === 'menu', { timeout: 8000 }),
    guest.waitForFunction(() => window.__magnetBreak.practiceActive === false && window.__magnetBreak.mode === 'menu', { timeout: 8000 }),
  ]);
  check(true, 'host exit returns both players to the online lobby');
  await sleep(300);

  // Host starts the online match. Both sides play the deployment cinematic
  // first (match.paused / rm.paused stay true until it resolves), so wait for
  // the actual reveal — this also exercises the host→guest start sync.
  await host.evaluate(() => window.__magnetBreak.net.startMatch());
  await Promise.all([
    host.waitForFunction(() => window.__magnetBreak.mode === 'match' && !!window.__magnetBreak.match?.isOnline, { timeout: 15000, polling: 250 }),
    guest.waitForFunction(() => window.__magnetBreak.mode === 'match' && !!window.__magnetBreak.remoteMatch, { timeout: 15000, polling: 250 }),
  ]);
  check(true, 'both host (Match) and guest (RemoteMatch) entered live match');
  try {
    await Promise.all([
      host.waitForFunction(() => window.__magnetBreak.match && window.__magnetBreak.match.paused === false, { timeout: 45000, polling: 250 }),
      guest.waitForFunction(() => window.__magnetBreak.remoteMatch && window.__magnetBreak.remoteMatch.paused === false, { timeout: 45000, polling: 250 }),
    ]);
  } catch (e) {
    const hd = await host.evaluate(() => {
      const g = window.__magnetBreak;
      const intro = document.querySelector('.mb-intro');
      const v = document.querySelector('.mb-intro-video');
      return {
        paused: g.match?.paused, finished: g.match?.finished, time: g.match?.time,
        introPresent: !!intro, videoPaused: v ? v.paused : null, videoTime: v ? v.currentTime : null,
        videoReady: v ? v.readyState : null, skipDisabled: document.querySelector('[data-role="skip"]')?.disabled,
      };
    });
    const gd = await guest.evaluate(() => {
      const g = window.__magnetBreak;
      const intro = document.querySelector('.mb-intro');
      return { paused: g.remoteMatch?.paused, finished: g.remoteMatch?.finished, introPresent: !!intro, snapAt: g.remoteMatch?.snapAt };
    });
    console.log('  DIAG reveal host:', JSON.stringify(hd));
    console.log('  DIAG reveal guest:', JSON.stringify(gd));
    throw e;
  }
  check(true, 'deployment cinematic revealed on both host and guest');

  // Verify host has 2 human players (no bots because fillBots=false)
  const hostCounts = await host.evaluate(() => {
    const m = window.__magnetBreak.match;
    return { players: m.players.length, bots: m.bots.length, remotes: m.remotes.size };
  });
  check(hostCounts.players === 2 && hostCounts.bots === 0 && hostCounts.remotes === 1, `host players=2 bots=0 remotes=1 (got ${JSON.stringify(hostCounts)})`);

  // Check snapshot exchange (host sends initial snapshot immediately on frame 1;
  // advance host simulation if background rAF is throttled in headless multi-tab mode)
  await host.evaluate(() => {
    const m = window.__magnetBreak.match;
    for (let i = 0; i < 20; i++) m.update(1 / 60);
    window.__magnetBreak.net.sendSnapshot(m.buildNetSnapshot());
  });
  try {
    await guest.waitForFunction(() => window.__magnetBreak.remoteMatch.time > 0, { timeout: 10000, polling: 250 });
  } catch (e) {
    const diag = await guest.evaluate(() => {
      const rm = window.__magnetBreak.remoteMatch;
      const g = window.__magnetBreak;
      return {
        rmExists: !!rm,
        time: rm?.time,
        lastSnapSeq: rm?.lastSnapSeq,
        lastSnapSt: rm?.lastSnap?.st,
        snapAt: rm?.snapAt,
        finished: rm?.finished,
        paused: rm?.paused,
        netState: g.net.state,
        peerId: g.net.peerId,
      };
    });
    const hostDiag = await host.evaluate(() => {
      const m = window.__magnetBreak.match;
      return { isOnline: m?.isOnline, paused: m?.paused, finished: m?.finished, time: m?.time, netSeq: m?.netSeq };
    });
    console.log('  DIAG guest:', JSON.stringify(diag));
    console.log('  DIAG host:', JSON.stringify(hostDiag));
    throw e;
  }
  const guestReceived = await guest.evaluate(() => {
    const rm = window.__magnetBreak.remoteMatch;
    return {
      hasLocal: !!rm.getHudSnapshot(),
      time: rm.time,
      hudText: document.getElementById('hud')?.textContent?.slice(0, 80) || '',
    };
  });
  check(guestReceived.time > 0, `guest received live host snapshots (time=${guestReceived.time.toFixed(2)}s)`);

  // Verify radar & online ping label exist in HUD
  const hudCheck = await host.evaluate(() => {
    const radar = document.querySelector('.hud-radar');
    const fps = document.querySelector('.hud-fps')?.textContent || '';
    return { hasRadar: !!radar, hasOnlineLabel: fps.includes('ONLINE'), fpsText: fps };
  });
  check(hudCheck.hasRadar && hudCheck.hasOnlineLabel, `HUD has radar & ONLINE label (${hudCheck.fpsText})`);

  await host.screenshot({ path: path.join(OUT, 'o02-match-host.png') });
  await guest.screenshot({ path: path.join(OUT, 'o03-match-guest.png') });
  console.log('  screenshot: o02-match-host.png, o03-match-guest.png');

  // Guest leaves -> host converts guest to bot seamlessly
  await guest.evaluate(() => window.__magnetBreak.onToTitle());
  await host.waitForFunction(() => window.__magnetBreak.match.bots.length === 1 && window.__magnetBreak.match.remotes.size === 0, { timeout: 8000 });
  check(true, 'guest disconnect triggered seamless bot takeover on host');

  const appErrors = errors.filter((e) => !e.includes('ERR_NAME_NOT_RESOLVED'));
  check(appErrors.length === 0, `0 application console errors (got ${appErrors.length})`);
  if (appErrors.length) console.error(appErrors.join('\n'));
} finally {
  await browser.close();
  server.kill();
}

console.log(`\nONLINE E2E: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);

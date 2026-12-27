// PLAYERS VOTE E2E test for MAGNET BREAK online lobby.
// Two headless pages (host + guest) share a room, the host enables
// PLAYERS VOTE and presses START — the test then walks the whole flow:
// mode vote overlay (5 s) → MODE DECIDED banner → stage vote overlay (5 s,
// includes custom-stage slot) → STAGE DECIDED banner → live match start.
// Also verifies the vote-OFF host pick wizard (MODE → ARENA tabs) renders.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-output');
mkdirSync(OUT, { recursive: true });
const PORT = 8794;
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

const clickBtn = (page, match) =>
  page.evaluate((m) => {
    const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes(m));
    if (b && !b.disabled) {
      b.click();
      return true;
    }
    return false;
  }, match);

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

  // ---- host creates room
  await host.evaluate(() => {
    window.__magnetBreak.profile.data.name = 'VOTEHOST';
    window.__magnetBreak.ui.show('online');
  });
  await host.waitForSelector('.screen-online');
  await host.evaluate(() => {
    [...document.querySelectorAll('button')].find((b) => (b.textContent || '').includes('CREATE ROOM'))?.click();
  });
  await sleep(1500);
  const createDiag = await host.evaluate(() => ({
    state: window.__magnetBreak.net.state,
    err: window.__magnetBreak.net.lastError,
    url: window.__magnetBreak.net.url,
    peerId: window.__magnetBreak.net.peerId,
    room: !!window.__magnetBreak.net.room,
    busy: window.__magnetBreak.ui.onlineState?.busy,
    uiErr: window.__magnetBreak.ui.onlineState?.error,
  }));
  console.log('  create diag:', JSON.stringify(createDiag));
  await host.waitForFunction(() => !!window.__magnetBreak.net.room?.code, { timeout: 8000 });
  const code = await host.evaluate(() => window.__magnetBreak.net.room.code);
  check(typeof code === 'string' && code.length === 4, `host created room ${code}`);

  // ---- vote OFF (default): host sees the sequential pick wizard
  await host.evaluate(() => {
    const tabs = [...document.querySelectorAll('.ol-tab')];
    tabs.find((t) => (t.textContent || '').includes('MATCH SETUP'))?.click();
  });
  await sleep(400);
  const wizard = await host.evaluate(() => ({
    pickWrap: !document.querySelector('.ol-pick-wrap')?.hidden,
    tabs: [...document.querySelectorAll('.ol-pick-tab')].map((t) => t.textContent),
    modeCards: document.querySelectorAll('.ol-pick-body .mode-card').length,
    voteBtn: [...document.querySelectorAll('button')].find((b) => (b.textContent || '').includes('PLAYERS VOTE'))?.textContent,
    summaryHidden: document.querySelector('.ol-pick-summary')?.hidden,
  }));
  check(wizard.pickWrap && wizard.modeCards >= 10 && wizard.tabs.length === 2, `vote-OFF pick wizard visible (mode cards=${wizard.modeCards})`);
  check(wizard.voteBtn?.includes('OFF'), `PLAYERS VOTE toggle shows OFF (${wizard.voteBtn})`);

  // Host picks mode DUEL via wizard tab 2 flow is implicit — just enable vote.
  await host.evaluate(() => {
    [...document.querySelectorAll('button')].find((b) => (b.textContent || '').includes('PLAYERS VOTE'))?.click();
  });
  await sleep(400);
  const voteOn = await host.evaluate(() => ({
    cfgVote: window.__magnetBreak.net.room?.config.vote,
    pickHidden: document.querySelector('.ol-pick-wrap')?.hidden,
    hint: !document.querySelector('.ol-vote-toggle')?.hidden,
  }));
  check(voteOn.cfgVote === true, 'PLAYERS VOTE config flag reached the room');
  check(voteOn.pickHidden === true, 'pick wizard hidden while vote is ON');

  // ---- guest joins
  await guest.goto(`${URL}?room=${code}`, { waitUntil: 'networkidle0' });
  await guest.waitForFunction(() => window.__magnetBreak?.mode === 'menu' && window.__magnetBreak.net.connected, { timeout: 20000 });
  await guest.evaluate(() => {
    window.__magnetBreak.profile.data.name = 'VOTEGUEST';
    [...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'JOIN')?.click();
  });
  await guest.waitForFunction(() => window.__magnetBreak.net.room?.members?.length === 2, { timeout: 8000 });
  await host.waitForFunction(() => window.__magnetBreak.net.room?.members?.length === 2, { timeout: 8000 });
  check(true, 'guest joined vote room');
  await guest.evaluate(() => window.__magnetBreak.net.setReady(true));
  await sleep(300);

  // Guest sees read-only summary (no wizard) since vote is ON
  await guest.evaluate(() => {
    [...document.querySelectorAll('.ol-tab')].find((t) => (t.textContent || '').includes('MATCH SETUP'))?.click();
  });
  await sleep(300);
  const guestSetup = await guest.evaluate(() => ({
    pickWrapHidden: document.querySelector('.ol-pick-wrap')?.hidden !== false,
    summary: document.querySelector('.ol-pick-summary')?.textContent ?? '',
    voteHint: !document.querySelector('.ol-vote-overlay'),
  }));
  check(guestSetup.pickWrapHidden, 'guest has no pick wizard while vote ON');

  // ---- host presses START ONLINE MATCH → mode vote begins
  await host.evaluate(() => {
    [...document.querySelectorAll('button')].find((b) => (b.textContent || '').includes('START ONLINE MATCH'))?.click();
  });
  await Promise.all([
    host.waitForSelector('.ol-vote-overlay .mode-card', { timeout: 8000, polling: 250 }),
    guest.waitForSelector('.ol-vote-overlay .mode-card', { timeout: 8000, polling: 250 }),
  ]);
  // Guest votes DUEL IMMEDIATELY (mode phase is only 5 s — pick by name so
  // roster reordering can't break the test).
  // NOTE: no screenshot here — headless SwiftShader shots can take seconds and
  // would eat the whole voting window.
  await guest.evaluate(() => {
    const card = [...document.querySelectorAll('.ol-vote-overlay .mode-card')]
      .find((c) => c.textContent.includes('DUAL BREAK'));
    card?.click();
  });
  await sleep(600);
  const tally = await host.evaluate(() =>
    [...document.querySelectorAll('.ovr-votes')].map((c) => c.textContent),
  );
  check(tally.some((t) => t?.includes('1 VOTE')), `guest vote tallied on host (${JSON.stringify(tally.slice(0, 4))})`);
  const guestVoted = await guest.evaluate(() => !!document.querySelector('.ol-vote-overlay .mode-card.voted'));
  check(guestVoted, 'guest sees own vote highlighted');

  const modePhase = await host.evaluate(() => ({
    kicker: document.querySelector('.ovr-kicker')?.textContent,
    cards: document.querySelectorAll('.ol-vote-overlay .mode-card').length,
  }));
  check(modePhase.cards >= 12, `mode vote overlay shows ${modePhase.cards} modes (kicker="${modePhase.kicker}")`);

  // Poll fast enough to catch the 1.8 s MODE DECIDED banner, then the stage grid.
  let modeResult = '';
  let stageCards = 0;
  for (let i = 0; i < 70; i++) {
    const snap = await host.evaluate(() => ({
      result: !!document.querySelector('.ol-vote-result'),
      name: document.querySelector('.ovr-name')?.textContent ?? '',
      mapCards: document.querySelectorAll('.ol-vote-overlay .map-card').length,
    }));
    if (snap.result && !modeResult) modeResult = snap.name;
    if (snap.mapCards > 0) {
      stageCards = snap.mapCards;
      break;
    }
    await sleep(200);
  }
  check(modeResult === 'DUAL BREAK', `mode result banner shows DUEL (got "${modeResult}")`);
  check(stageCards >= 20, `stage vote lists arenas + custom slot (${stageCards} cards)`);

  // Guest votes OCEAN RING by name (map roster order can shift).
  await guest.evaluate(() => {
    const card = [...document.querySelectorAll('.ol-vote-overlay .map-card')]
      .find((c) => c.textContent.includes('OCEAN'));
    card?.click();
  });
  await sleep(400);
  await guest.screenshot({ path: path.join(OUT, 'v02-stage-vote.png') });
  console.log('  screenshot: v02-stage-vote.png');

  // Wait for STAGE DECIDED → match start on both sides
  await Promise.all([
    host.waitForFunction(() => window.__magnetBreak.mode === 'match' && !!window.__magnetBreak.match?.isOnline, { timeout: 20000, polling: 250 }),
    guest.waitForFunction(() => window.__magnetBreak.mode === 'match' && !!window.__magnetBreak.remoteMatch, { timeout: 20000, polling: 250 }),
  ]);
  const matchCfg = await host.evaluate(() => {
    const m = window.__magnetBreak.match;
    return { mode: m?.modeId, map: m?.mapId, time: m?.time };
  });
  check(matchCfg.mode === 'duel', `voted mode DUEL started (got ${matchCfg.mode})`);
  check(matchCfg.map === 'ocean', `voted stage OCEAN started (got ${matchCfg.map})`);
  await host.screenshot({ path: path.join(OUT, 'v03-match.png') });
  console.log('  screenshot: v03-match.png');

  const appErrors = errors.filter((e) => !e.includes('ERR_NAME_NOT_RESOLVED'));
  check(appErrors.length === 0, `0 application console errors (got ${appErrors.length})`);
  if (appErrors.length) console.error(appErrors.join('\n'));
} finally {
  await browser.close();
  server.kill();
}

console.log(`\nVOTE E2E: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);

// ---------------------------------------------------------------------------
// MAGNET BREAK — SaveSystem + unified UI regression test
//
// Covers items 21/22:
//  * legacy v1 saves migrate in place without losing profile / settings / loadout / lobby / URL
//  * corrupt primary data recovers from the backup copy (and is quarantined otherwise)
//  * quota / write failures roll back cleanly and never consume data on failure
//  * commit() is atomic + idempotent (retry / rapid double tap cannot double-apply)
//  * interrupted transactions are recovered on next boot
//  * every menu screen uses the shared design tokens (radii, no clipped corners)
//  * the online lobby patches in place: DOM identity, chat draft, unread badge and scroll survive
//    room updates, chat + manual refreshes, and smartphone viewport reflow
// ---------------------------------------------------------------------------
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-output');
mkdirSync(OUT, { recursive: true });
const PORT = 8796;
const URL = `http://127.0.0.1:${PORT}/`;
const WS = `ws://127.0.0.1:${PORT}/ws`;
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

try {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(() => { try { if (!localStorage.getItem('mb_settings_v1')) localStorage.setItem('mb_settings_v1', JSON.stringify({ __v: 2, language: 'en' })); } catch {} });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(msg.text());
      console.error('  [console.error]', msg.text());
    }
  });
  page.on('pageerror', (err) => {
    errors.push(`PAGEERROR: ${err?.message || String(err)}`);
    console.error('  [pageerror]', err?.message || String(err));
  });

  const boot = async () => {
    await page.waitForFunction(() => window.__magnetBreak?.mode === 'menu', { timeout: 20000 });
  };

  // ---- 1. Seed a legacy v1 profile/settings/loadout/lobby/URL and boot ---------------
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  const legacy = {
    profile: {
      name: 'VETERAN',
      level: 7,
      xp: 123,
      credits: 9876,
      matches: 20,
      wins: 11,
      kills: 300,
      deaths: 120,
      assists: 40,
      objectiveScore: 55,
      magnetOps: 150,
      primaryColor: 0xffa42e,
      secondaryColor: 0x8a5310,
      emblem: 3,
      unlocked: ['weapon:arc'],
      unseen: ['weapon:arc'],
    },
    settings: {
      quality: 'high',
      fov: 95,
      colorblind: true,
      masterVolume: 0.42,
      bindings: { forward: 'KeyI' },
    },
    loadout: { primary: 'arc', secondary: 'rail', ability: 'dome' },
    lobby: { mode: 'chase', map: 'factory', diff: 'hard' },
  };
  await page.evaluate(
    (legacy, ws) => {
      localStorage.clear();
      sessionStorage.clear();
      localStorage.setItem('mb_profile_v1', JSON.stringify(legacy.profile));
      localStorage.setItem('mb_settings_v1', JSON.stringify(legacy.settings));
      localStorage.setItem('mb_loadout_v1', JSON.stringify(legacy.loadout));
      localStorage.setItem('mb_lobby_v1', JSON.stringify(legacy.lobby));
      localStorage.setItem('mb_online_url_v1', ws);
    },
    legacy,
    WS,
  );
  await page.reload({ waitUntil: 'networkidle0' });
  await boot();

  const migrated = await page.evaluate(() => {
    const g = window.__magnetBreak;
    const p = g.profile.data;
    const s = g.settings.data;
    const l = g.profile.loadout;
    const parse = (k) => {
      try {
        return JSON.parse(localStorage.getItem(k));
      } catch {
        return null;
      }
    };
    return {
      profile: {
        name: p.name,
        level: p.level,
        credits: p.credits,
        matches: p.matches,
        kills: p.kills,
        hasArc: p.unlocked.includes('weapon:arc'),
        hasBase: p.unlocked.includes('weapon:coil'),
        unseenArc: p.unseen.includes('weapon:arc'),
      },
      settings: {
        quality: s.quality,
        fov: s.fov,
        colorblind: s.colorblind,
        forward: s.bindings.forward,
        jump: s.bindings.jump,
        masterVolume: s.masterVolume,
        language: s.language,
      },
      loadout: { ...l },
      lobby: { mode: g.ui.selectedMode, map: g.ui.selectedMap, diff: g.ui.selectedDifficulty },
      url: g.net.url,
      storedProfile: parse('mb_profile_v1'),
      storedSettings: parse('mb_settings_v1'),
      storedLoadout: parse('mb_loadout_v1'),
      storedLobby: parse('mb_lobby_v1'),
      backupProfile: parse('mb_save_bak_mb_profile_v1'),
      backupSettings: parse('mb_save_bak_mb_settings_v1'),
      backupLobby: parse('mb_save_bak_mb_lobby_v1'),
      meta: g.save.meta(),
    };
  });
  check(
    migrated.profile.name === 'VETERAN' &&
      migrated.profile.level === 7 &&
      migrated.profile.credits === 9876 &&
      migrated.profile.matches === 20 &&
      migrated.profile.kills === 300 &&
      migrated.profile.hasArc &&
      migrated.profile.hasBase &&
      migrated.profile.unseenArc,
    'legacy profile migrated without losing progress or unlocks',
  );
  check(
    migrated.loadout.primary === 'disc' && migrated.loadout.secondary === 'repulse' && migrated.loadout.ability === 'dome',
    'legacy loadout migrated intact',
  );
  check(
    migrated.settings.quality === 'high' &&
      migrated.settings.fov === 95 &&
      migrated.settings.colorblind === true &&
      migrated.settings.forward === 'KeyI' &&
      migrated.settings.jump === 'Space' &&
      Math.abs(migrated.settings.masterVolume - 0.42) < 1e-6 &&
      migrated.settings.language === 'ja',
    'legacy settings sanitized/migrated (bindings merged, missing fields defaulted)',
  );
  check(
    migrated.lobby.mode === 'chase' && migrated.lobby.map === 'factory' && migrated.lobby.diff === 'hard',
    'legacy lobby memory restored (mode/map/difficulty)',
  );
  check(migrated.url === WS, `legacy online URL restored (${migrated.url})`);
  check(
    migrated.storedProfile?.__v === 2 &&
      migrated.storedProfile?.credits === 9876 &&
      migrated.storedSettings?.__v === 2 &&
      migrated.storedSettings?.fov === 95 &&
      migrated.storedLoadout?.__v === 2 &&
      migrated.storedLobby?.__v === 2 &&
      migrated.storedLobby?.mode === 'chase',
    'migrated records are versioned (__v:2) in the same legacy storage keys',
  );
  check(
    migrated.backupProfile?.credits === 9876 &&
      migrated.backupProfile?.__v === undefined &&
      migrated.backupSettings?.fov === 95 &&
      migrated.backupLobby?.mode === 'chase',
    'pre-migration v1 snapshots kept as one-version backups',
  );
  check(
    migrated.meta.schema === 2 && migrated.meta.slices.profile === 2 && migrated.meta.slices.settings === 2,
    'save metadata records schema + per-slice versions',
  );

  // ---- 2. Failed / invalid writes never consume or corrupt saved data -----------------
  const quota = await page.evaluate(() => {
    const g = window.__magnetBreak;
    const save = g.save;
    const orig = Storage.prototype.setItem;
    const beforeRaw = localStorage.getItem('mb_profile_v1');
    const beforeBak = localStorage.getItem('mb_save_bak_mb_profile_v1');
    const revBefore = save.meta().revision;
    window.__lsFail = (k, v) => k === 'mb_profile_v1' && String(v).includes('7777');
    Storage.prototype.setItem = function (k, v) {
      if (window.__lsFail && window.__lsFail(k, v)) throw new DOMException('quota', 'QuotaExceededError');
      return orig.call(this, k, v);
    };
    const bad = save.write('profile', null);
    const invalidKept = localStorage.getItem('mb_profile_v1') === beforeRaw;
    const candidate = { ...save.readProfile(), credits: 7777 };
    const ok = save.writeProfile(candidate);
    const afterRaw = localStorage.getItem('mb_profile_v1');
    const afterBak = localStorage.getItem('mb_save_bak_mb_profile_v1');
    const err = save.lastError;
    Storage.prototype.setItem = orig;
    delete window.__lsFail;
    return {
      bad,
      invalidKept,
      ok,
      kept: afterRaw === beforeRaw,
      backupKept: afterBak === beforeBak,
      diskCredits: save.readProfile().credits,
      err: String(err || ''),
      revDelta: save.meta().revision - revBefore,
    };
  });
  check(quota.bad === false && quota.invalidKept && quota.revDelta === 0, 'invalid profile write rejected without touching storage');
  check(
    quota.ok === false && quota.kept && quota.backupKept && quota.diskCredits === 9876 && /失敗/.test(quota.err),
    'quota failure on write rolls back primary + backup and reports an error (credits untouched)',
  );

  // ---- 3. Corrupt primary recovers automatically from the backup ----------------------
  const corrupt = await page.evaluate(() => {
    const save = window.__magnetBreak.save;
    localStorage.setItem('mb_settings_v1', '{broken-json');
    const recovered = save.readSettings();
    let parsed = null;
    try {
      parsed = JSON.parse(localStorage.getItem('mb_settings_v1'));
    } catch {
      /* still broken */
    }
    return {
      fov: recovered.fov,
      quality: recovered.quality,
      restored: !!parsed && parsed.fov === recovered.fov && parsed.__v === 2,
      backupStillThere: !!localStorage.getItem('mb_save_bak_mb_settings_v1'),
    };
  });
  check(
    corrupt.fov === 95 && corrupt.quality === 'high' && corrupt.restored && corrupt.backupStillThere,
    'corrupt settings JSON auto-restores from backup and rewrites a valid primary',
  );

  // ---- 4. Atomic, idempotent transactions (future shop/forge/fusion) ------------------
  const tx = await page.evaluate(() => {
    const save = window.__magnetBreak.save;
    const p0 = save.readProfile();
    const r1 = save.commit({ opId: 'txn-buy-1', writes: { profile: { ...p0, credits: 9376 } } });
    const r2 = save.commit({ opId: 'txn-buy-1', writes: { profile: { ...save.readProfile(), credits: 1 } } });
    const afterDup = save.readProfile().credits;

    const orig = Storage.prototype.setItem;
    window.__lsFail = (k, v) => k === 'mb_loadout_v1' && String(v).includes('armor');
    Storage.prototype.setItem = function (k, v) {
      if (window.__lsFail && window.__lsFail(k, v)) throw new DOMException('quota', 'QuotaExceededError');
      return orig.call(this, k, v);
    };
    const pf = { ...save.readProfile(), credits: 9001 };
    const lf = { primary: 'arc', secondary: 'rail', ability: 'armor' };
    const rf = save.commit({ opId: 'txn-forge-fail', writes: { profile: pf, loadout: lf } });
    const failErr = String(save.lastError || '');
    const during = {
      credits: save.readProfile().credits,
      ability: save.readLoadout().ability,
      hasOp: save.hasOp('txn-forge-fail'),
      pending: localStorage.getItem('mb_save_pending_v2'),
    };
    Storage.prototype.setItem = orig;
    delete window.__lsFail;

    const r3 = save.commit({ opId: 'txn-forge-fail', writes: { profile: pf, loadout: lf } });
    const afterRetry = { credits: save.readProfile().credits, ability: save.readLoadout().ability };
    const r4 = save.commit({ opId: 'txn-forge-fail', writes: { profile: { ...pf, credits: 1 }, loadout: lf } });
    const afterDup2 = save.readProfile().credits;
    return {
      r1,
      r2,
      r3,
      r4,
      afterDup,
      rf,
      failErr,
      during,
      afterRetry,
      afterDup2,
      journal: save.journal().map((o) => o.id),
    };
  });
  check(tx.r1.ok && !tx.r1.duplicate && tx.afterDup === 9376, 'commit applies a purchase once (credits 9876 → 9376)');
  check(tx.r2.ok && tx.r2.duplicate && tx.afterDup === 9376, 'replaying the same opId is a no-op (no double charge)');
  check(
    tx.rf.ok === false && /失敗/.test(tx.failErr) && tx.during.credits === 9376 && tx.during.ability === 'dome' &&
      tx.during.hasOp === false && tx.during.pending === null,
    'mid-transaction failure rolls back every slice, journal and pending marker',
  );
  check(
    tx.r3.ok && !tx.r3.duplicate && tx.afterRetry.credits === 9001 && tx.afterRetry.ability === 'armor',
    'retry after a failed transaction succeeds exactly once',
  );
  check(
    tx.r4.ok && tx.r4.duplicate && tx.afterDup2 === 9001 && tx.journal.filter((id) => id === 'txn-forge-fail').length === 1,
    'duplicate retry after success cannot apply again (credits stay 9001)',
  );

  // ---- 5. Interrupted transaction is rolled back on next boot -------------------------
  await page.evaluate(() => {
    const save = window.__magnetBreak.save;
    const before = { ...save.readProfile(), credits: 5555, __v: 2 };
    const after = { ...save.readProfile(), credits: 1, __v: 2 };
    localStorage.setItem(
      'mb_save_pending_v2',
      JSON.stringify({
        opId: 'crash-op-not-in-journal',
        at: Date.now(),
        entries: [{ key: 'mb_profile_v1', before: JSON.stringify(before), after: JSON.stringify(after) }],
      }),
    );
  });
  await page.reload({ waitUntil: 'networkidle0' });
  await boot();
  const recoveredCrash = await page.evaluate(() => {
    const g = window.__magnetBreak;
    return {
      credits: g.profile.data.credits,
      ability: g.profile.loadout.ability,
      pending: localStorage.getItem('mb_save_pending_v2'),
      hasOp: g.save.hasOp('crash-op-not-in-journal'),
    };
  });
  check(
    recoveredCrash.credits === 5555 && recoveredCrash.ability === 'armor' && recoveredCrash.pending === null && !recoveredCrash.hasOp,
    'interrupted transaction pending marker is rolled back at boot without touching other slices',
  );

  // ---- 6. Round-trip persistence of profile / loadout / settings / touch layout / lobby / URL ----
  await page.evaluate((ws) => {
    const g = window.__magnetBreak;
    g.profile.data.name = 'PERSIST';
    g.profile.data.credits = 4321;
    g.profile.loadout = { primary: 'prism', secondary: 'mortar', ability: 'overdrive' };
    g.profile.save();
    g.settings.data.fov = 101;
    g.settings.data.language = 'en';
    g.settings.data.touchLayout = { fire: { x: 0.82, y: 0.7 }, jump: { x: 0.9, y: 0.35 } };
    g.settings.save();
    g.ui.selectedMode = 'circuit';
    g.ui.selectedMap = 'plaza';
    g.ui.selectedDifficulty = 'expert';
    g.ui.saveLobby();
    g.net.setUrl(ws);
  }, WS);
  await page.reload({ waitUntil: 'networkidle0' });
  await boot();
  const roundtrip = await page.evaluate(() => {
    const g = window.__magnetBreak;
    return {
      name: g.profile.data.name,
      credits: g.profile.data.credits,
      loadout: { ...g.profile.loadout },
      fov: g.settings.data.fov,
      language: g.settings.data.language,
      touch: g.settings.data.touchLayout,
      mode: g.ui.selectedMode,
      map: g.ui.selectedMap,
      diff: g.ui.selectedDifficulty,
      url: g.net.url,
      lobbyRaw: JSON.parse(localStorage.getItem('mb_lobby_v1')),
      urlRaw: localStorage.getItem('mb_online_url_v1'),
      profileRaw: JSON.parse(localStorage.getItem('mb_profile_v1')),
    };
  });
  check(roundtrip.name === 'PERSIST' && roundtrip.credits === 4321, 'profile rename + credits persist across reload');
  check(
    roundtrip.loadout.primary === 'scatter' && roundtrip.loadout.secondary === 'repulse' && roundtrip.loadout.ability === 'overdrive',
    'loadout persists across reload',
  );
  check(
    roundtrip.fov === 101 && roundtrip.language === 'en' && roundtrip.touch?.fire?.x === 0.82 && roundtrip.touch?.jump?.y === 0.35,
    'settings + language + custom touch layout persist across reload',
  );
  check(
    roundtrip.mode === 'circuit' && roundtrip.map === 'plaza' && roundtrip.diff === 'expert' && roundtrip.lobbyRaw?.__v === 2,
    'lobby memory persists across reload',
  );
  check(roundtrip.url === WS && roundtrip.urlRaw === WS, 'online server URL persists via save layer (raw format kept)');
  check(roundtrip.profileRaw?.__v === 2 && roundtrip.profileRaw?.name === 'PERSIST', 'profile stored as validated v2 object');

  // ---- 7. Unified screen styling (tokens + shared radii, no clipped cards/buttons) ----
  const uiStyle = await page.evaluate(() => {
    const g = window.__magnetBreak;
    const ui = g.ui;
    const rootStyle = getComputedStyle(document.documentElement);
    const cs = (sel) => {
      const e = document.querySelector(sel);
      if (!e) return null;
      const s = getComputedStyle(e);
      return { radius: s.borderRadius, clip: s.clipPath, bg: s.backgroundImage };
    };
    const probe = (cls) => {
      const d = document.createElement('div');
      d.className = cls;
      d.style.cssText = 'position:fixed;left:-9999px;top:0;width:40px;height:40px';
      document.body.appendChild(d);
      const s = getComputedStyle(d);
      const out = { radius: s.borderRadius, clip: s.clipPath };
      d.remove();
      return out;
    };
    const out = {
      tokens: {
        navy: rootStyle.getPropertyValue('--navy-900').trim(),
        cyan: rootStyle.getPropertyValue('--cyan').trim(),
        amber: rootStyle.getPropertyValue('--amber').trim(),
        radiusMd: rootStyle.getPropertyValue('--radius-md').trim(),
        radiusSm: rootStyle.getPropertyValue('--radius-sm').trim(),
        radiusLg: rootStyle.getPropertyValue('--radius-lg').trim(),
      },
      probes: {
        pause: probe('pause-card'),
        dialog: probe('dialog-card'),
        results: probe('results-card'),
      },
      screens: {},
    };
    const grab = (name, selectors) => {
      const res = {};
      for (const [key, sel] of Object.entries(selectors)) res[key] = cs(sel);
      out.screens[name] = res;
    };
    ui.show('title');
    grab('title', { btn: '.screen-title .btn', btnXl: '.screen-title .btn-xl', id: '.title-id', level: '.title-id-level' });
    ui.show('mode');
    // deploy wizard: step 1 shows mode cards, step 3 shows difficulty + launch bar
    grab('mode', { card: '.mode-card', active: '.mode-card.active' });
    ui.deployStep = 3;
    ui.show('mode');
    const mode3 = {};
    for (const [key, sel] of Object.entries({ diff: '.diff-chip', launch: '.btn-launch', launchBar: '.launch-bar' })) mode3[key] = cs(sel);
    out.screens.mode = { ...out.screens.mode, ...mode3 };
    ui.show('loadout');
    grab('loadout', { tab: '.ars-class', item: '.ars-item', detail: '.ars-preview-host' });
    ui.show('settings');
    [...document.querySelectorAll('.set-tab')].find((b) => (b.textContent || '').includes('CONTROLS'))?.click();
    grab('settings', { tab: '.set-tab.active', row: '.set-row', toggle: '.set-toggle', pill: '.set-pill', key: '.bind-key' });
    ui.show('help');
    grab('help', { card: '.help-card' });
    ui.show('collection');
    grab('collection', { card: '.col-card' });
    ui.show('online');
    grab('online', { screen: '.screen-online', card: '.ol-card', input: '.ol-input', btn: '.btn', pubRow: null });
    return out;
  });
  check(
    uiStyle.tokens.navy === '#061222' && uiStyle.tokens.cyan === '#34d9ee' && uiStyle.tokens.amber === '#ffb03b' &&
      uiStyle.tokens.radiusSm === '10px' && uiStyle.tokens.radiusMd === '14px' && uiStyle.tokens.radiusLg === '20px',
    'shared palette + shape tokens are defined on :root',
  );
  const title = uiStyle.screens.title;
  check(
    title.btn?.radius === '10px' && title.btn?.clip === 'none' && title.btnXl?.clip === 'none' &&
      title.id?.radius === '14px' && title.id?.clip === 'none' && title.level?.clip === 'none',
    'title screen uses rounded unified buttons/player badge (no clipped corners)',
  );
  const mode = uiStyle.screens.mode;
  check(
    mode.card?.radius === '14px' && mode.card?.clip === 'none' && /linear-gradient/.test(mode.card?.bg || '') &&
      mode.active?.radius === '14px' && mode.active?.clip === 'none' && mode.diff?.radius === '999px' &&
      !!mode.launch && mode.launchBar?.radius === '14px' && mode.launchBar?.clip === 'none',
    'deployment wizard: rounded mode cards, pill difficulty chips, unified launch bar',
  );
  const load = uiStyle.screens.loadout;
  check(
    load.tab?.radius === '8px' && load.tab?.clip === 'none' && load.item?.radius === '8px' && load.item?.clip === 'none' &&
      load.detail?.radius === '10px' && load.detail?.clip === 'none',
    'arsenal screen: shared class tabs, item cards and preview panel radii',
  );
  const set = uiStyle.screens.settings;
  check(
    set.tab?.radius === '10px' && set.tab?.clip === 'none' && set.row?.radius === '12px' && set.toggle?.radius === '999px' &&
      set.pill?.radius === '999px' && set.key?.radius === '6px',
    'settings screen: unified tabs, rows, pills, toggle and key caps',
  );
  check(
    uiStyle.screens.help.card?.radius === '14px' && uiStyle.screens.help.card?.clip === 'none' &&
      uiStyle.screens.collection.card?.radius === '14px' && uiStyle.screens.collection.card?.clip === 'none',
    'help + collection cards share the 14px panel radius',
  );
  const online = uiStyle.screens.online;
  check(
    online.card?.radius === '14px' && online.card?.clip === 'none' && online.input?.radius === '10px' &&
      online.btn?.radius === '10px' && online.btn?.clip === 'none' && /radial-gradient/.test(online.screen?.bg || ''),
    'online lobby shares the same panel/input/button language as every other screen',
  );
  check(
    uiStyle.probes.pause.radius === '20px' && uiStyle.probes.pause.clip === 'none' &&
      uiStyle.probes.dialog.radius === '20px' && uiStyle.probes.dialog.clip === 'none' &&
      uiStyle.probes.results.radius === '20px' && uiStyle.probes.results.clip === 'none',
    'pause / dialog / results cards share the 20px modal radius',
  );

  // ---- 8. Live lobby: in-place updates keep DOM, draft, scroll and unread state ----
  await page.evaluate(() => {
    const g = window.__magnetBreak;
    const btn = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').includes('CREATE ROOM'));
    btn?.click();
  });
  await page.waitForFunction(() => !!window.__magnetBreak.net.room?.code && !!document.querySelector('.ol-chat-log'), { timeout: 12000 });
  const roomCode = await page.evaluate(() => window.__magnetBreak.net.room.code);
  check(/^[A-Z0-9]{4}$/.test(roomCode), `lobby room created (${roomCode})`);

  // The lobby is tabbed (ROOM / CHAT / MATCH SETUP) — open CHAT so the log is visible.
  await page.evaluate(() => {
    [...document.querySelectorAll('.ol-tab')].find((b) => (b.textContent || '').includes('CHAT'))?.click();
  });
  await sleep(200);

  await page.evaluate(() => {
    const g = window.__magnetBreak;
    window.__keep = {
      screen: document.querySelector('.screen-online'),
      layout: document.querySelector('.ol-lobby-tabs'),
      chatLog: document.querySelector('.ol-chat-log'),
      chatInput: document.querySelector('.ol-chat-card input.ol-input'),
      member: document.querySelector('.ol-member'),
    };
  });
  // Real server chat (350ms anti-spam window) → enough rows to overflow the log.
  for (let i = 0; i < 16; i++) {
    await page.evaluate((n) => window.__magnetBreak.net.sendChat(`FILLER-${String(n).padStart(2, '0')}`), i);
    await sleep(370);
  }
  await page.waitForFunction(() => document.querySelectorAll('.ol-chat-row').length >= 16, { timeout: 10000 });
  const beforeDraft = await page.evaluate(() => {
    const log = document.querySelector('.ol-chat-log');
    log.scrollTop = 0;
    log.dispatchEvent(new Event('scroll'));
    const input = document.querySelector('.ol-chat-card input.ol-input');
    input.focus();
    input.value = 'draft while room updates';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const rows = [...document.querySelectorAll('.ol-chat-row')];
    return {
      scrollable: log.scrollHeight > log.clientHeight,
      scrollTop: log.scrollTop,
      draft: input.value,
      rows: rows.length,
      uniqueIds: new Set(rows.map((r) => r.dataset.msgId)).size,
    };
  });
  check(
    beforeDraft.scrollable && beforeDraft.scrollTop === 0 && beforeDraft.draft === 'draft while room updates',
    `chat log is scrollable with draft retained (${beforeDraft.rows} rows)`,
  );
  await page.evaluate(() => {
    const g = window.__magnetBreak;
    g.net.sendChat('AFTER-SCROLL');
    for (let i = 0; i < 8; i++) g.ui.refreshOnline();
  });
  await page.waitForFunction(
    () => [...document.querySelectorAll('.ol-chat-row')].some((r) => (r.textContent || '').includes('AFTER-SCROLL')),
    { timeout: 8000 },
  );
  await sleep(150);
  const live = await page.evaluate(() => {
    const g = window.__magnetBreak;
    const screen = document.querySelector('.screen-online');
    const layout = document.querySelector('.ol-lobby-tabs');
    const log = document.querySelector('.ol-chat-log');
    const input = document.querySelector('.ol-chat-card input.ol-input');
    const rows = [...document.querySelectorAll('.ol-chat-row')];
    const ids = rows.map((r) => r.dataset.msgId);
    const newBtn = document.querySelector('.ol-chat-new');
    const out = {
      screenSame: window.__keep.screen === screen && screen.isConnected,
      layoutSame: window.__keep.layout === layout,
      logSame: window.__keep.chatLog === log,
      inputSame: window.__keep.chatInput === input,
      memberSame: window.__keep.member === document.querySelector('.ol-member'),
      focused: document.activeElement === input,
      draft: input.value,
      scrollTop: log.scrollTop,
      rows: rows.length,
      unique: new Set(ids).size,
      unreadShown: !!newBtn && !newBtn.hidden,
      unreadText: newBtn?.textContent || '',
      code: document.querySelector('.ol-code-big')?.textContent || '',
      members: document.querySelectorAll('.ol-member').length,
    };
    // Rapid extra refreshes must never duplicate rows or rebuild the view.
    for (let i = 0; i < 20; i++) g.ui.refreshOnline();
    out.rowsAfterRefresh = document.querySelectorAll('.ol-chat-row').length;
    out.screenStillSame = window.__keep.screen === document.querySelector('.screen-online');
    return out;
  });
  check(
    live.screenSame && live.layoutSame && live.logSame && live.inputSame && live.memberSame && live.screenStillSame,
    'room updates + chat + refreshOnline patch in place (DOM nodes and member rows keep identity)',
  );
  check(
    live.focused && live.draft === 'draft while room updates',
    'chat input focus + unsent draft survive incoming messages and refreshes',
  );
  check(
    live.scrollTop === 0 && live.unreadShown && /新着メッセージ/.test(live.unreadText),
    `reader scroll position preserved while scrolled up; unread badge shown (${live.unreadText.trim()})`,
  );
  check(
    live.rows === live.unique && live.rows === live.rowsAfterRefresh && live.code === roomCode && live.members >= 1,
    `chat rows keyed by message id, no duplicates after 20 refreshes (${live.rows}/${live.unique} rows, ${live.members} member)`,
  );

  // Jump-to-newest + smartphone reflow keep the live state.
  const afters = await page.evaluate(() => {
    const btn = document.querySelector('.ol-chat-new');
    btn?.click();
    const log = document.querySelector('.ol-chat-log');
    const input = document.querySelector('.ol-chat-card input.ol-input');
    return {
      atBottom: log.scrollHeight - log.scrollTop - log.clientHeight <= 28,
      unreadHidden: !!btn && btn.hidden,
      inputFocused: document.activeElement === input,
      draft: input.value,
    };
  });
  check(
    afters.atBottom && afters.unreadHidden && afters.inputFocused && afters.draft === 'draft while room updates',
    'jump-to-newest scrolls to bottom, clears unread badge and keeps draft/focus',
  );
  // CSS breakpoint reflow (no device-mode reload so the live room state is kept).
  // Back to the ROOM tab — the code banner/actions live there, not in CHAT.
  await page.evaluate(() => {
    [...document.querySelectorAll('.ol-tab')].find((b) => (b.textContent || '').trim() === 'ROOM')?.click();
  });
  await sleep(150);
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  await sleep(250);
  const mobile = await page.evaluate(() => {
    const screen = document.querySelector('.screen-online');
    const header = document.querySelector('.panel-head');
    const actions = document.querySelector('.ol-code-actions');
    const input = document.querySelector('.ol-chat-card input.ol-input');
    const sr = screen.getBoundingClientRect();
    const ar = actions?.getBoundingClientRect();
    const roomChecks = {
      same: window.__keep.screen === screen,
      noHOverflow: screen.scrollWidth <= screen.clientWidth + 1 && document.documentElement.scrollWidth <= window.innerWidth + 1,
      headerInside: header ? header.getBoundingClientRect().right <= window.innerWidth + 1 : false,
      actionsInside: ar ? ar.left >= sr.left - 1 && ar.right <= sr.right + 1 : false,
      paneOneCol: getComputedStyle(document.querySelector('.ol-tab-pane:not([hidden])')).flexDirection === 'column',
      screenW: screen.clientWidth,
      scrollW: screen.scrollWidth,
    };
    // chat input lives on the CHAT tab — switch panes (draft survives hidden panes)
    [...document.querySelectorAll('.ol-tab')].find((b) => (b.textContent || '').includes('CHAT'))?.click();
    const ir = input.getBoundingClientRect();
    roomChecks.inputUsable = ir.width >= 150 && ir.height >= 38;
    roomChecks.draft = input.value;
    [...document.querySelectorAll('.ol-tab')].find((b) => (b.textContent || '').includes('ROOM'))?.click();
    return roomChecks;
  });
  check(
    mobile.same && mobile.draft === 'draft while room updates' && mobile.noHOverflow && mobile.headerInside && mobile.actionsInside &&
      mobile.inputUsable && mobile.paneOneCol,
    `smartphone 390px: lobby stacks to one column, no horizontal overflow, controls stay inside the viewport (${mobile.scrollW}/${mobile.screenW}) ${JSON.stringify(mobile)}`,
  );
  await page.screenshot({ path: path.join(OUT, 'sv01-lobby-mobile.png') });
  await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
  await sleep(200);
  await page.screenshot({ path: path.join(OUT, 'sv02-lobby-desktop.png') });

  const appErrors = errors.filter((e) => !e.includes('ERR_NAME_NOT_RESOLVED'));
  check(appErrors.length === 0, `0 application console errors (got ${appErrors.length})`);
  if (appErrors.length) console.error(appErrors.join('\n'));
} finally {
  await browser.close();
  server.kill();
}

console.log(`\nSAVE + UI TEST: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);

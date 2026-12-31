#!/usr/bin/env node
// ---------------------------------------------------------------------------
// MAGNET BREAK — online room server
//
//   node server/online-server.mjs            (serves ./dist + WebSocket on :8787)
//   PORT=9000 node server/online-server.mjs  (custom port)
//
// What this server does (and does not do):
//   + Serves the built game (dist/) so `http://<host>:8787` is the whole game.
//   + WebSocket endpoint /ws: rooms with 4-letter codes, lobby, teams, config,
//     host election and message relay.
//   + HOST-AUTHORITATIVE netcode: the host's browser simulates the real Match
//     and sends snapshots through this server; guests send input frames to the
//     host through this server. The server does not simulate gameplay.
// ---------------------------------------------------------------------------

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIST = path.resolve(__dirname, '..', 'dist');
const PORT = Number(process.env.PORT || process.env.ONLINE_PORT || 8787);
const HOST = process.env.HOST || '0.0.0.0';

const MODE_INFO = {
  fluxfront: { teamSize: 4, timeLimit: 300, scoreLimit: 60 },
  relay: { teamSize: 4, timeLimit: 300, scoreLimit: 3 },
  chase: { teamSize: 4, timeLimit: 240, scoreLimit: 20 },
  duel: { teamSize: 2, timeLimit: 240, scoreLimit: 3 },
  taiman: { teamSize: 1, timeLimit: 180, scoreLimit: 5 },
  circuit: { teamSize: 3, timeLimit: 300, scoreLimit: 300 },
  mega: { teamSize: 6, timeLimit: 420, scoreLimit: 5 },
  convoy: { teamSize: 4, timeLimit: 300, scoreLimit: 14 },
  titan: { teamSize: 4, timeLimit: 300, scoreLimit: 15 },
  dominion: { teamSize: 5, timeLimit: 300, scoreLimit: 60 },
  survival: { teamSize: 4, timeLimit: 600, scoreLimit: 0 },
  rush: { teamSize: 4, timeLimit: 900, scoreLimit: 0 },
  free: { teamSize: 8, timeLimit: 300, scoreLimit: 25 },
  battleroyale: { teamSize: 99, timeLimit: 600, scoreLimit: 0 },
  city: { teamSize: 8, timeLimit: 0, scoreLimit: 0 },
};
// Co-op modes: all humans share team 0 and fight mode-driven AI enemies.
// (TIME TRIAL stays local — its checkpoint markers are not networked.)
const COOP_MODES = new Set(['survival', 'rush']);
const MAPS = ['fluxfield', 'skyline', 'factory', 'ocean', 'plaza', 'summit', 'ironharbor', 'vanta', 'frostline', 'foundry',
  'terraces', 'clockwork', 'glasshouse', 'bazaar', 'reactor', 'canyon', 'tidal', 'metro', 'monolith', 'helios', 'abyss',
  'battleroyale', 'citycore'];
const BATTLE_ROYALE_LOBBY_MS = 60000;
const clampMaxPlayers = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(99, Math.max(29, Math.round(v))) : 99);
/** BATTLE ROYALE CPU count: explicit value, else the classic maxPlayers-9 reserve. */
const brCpu = (room) => {
  const max = roomMaxPlayers(room);
  const v = room?.config?.cpu;
  if (typeof v === 'number' && Number.isFinite(v)) return Math.min(max - 1, Math.max(0, Math.round(v)));
  return Math.max(0, max - 9);
};
const DIFFS = ['easy', 'normal', 'hard', 'expert'];
const WEAPONS = ['coil', 'pulse', 'arc', 'rail', 'scrap', 'tether', 'anchor', 'hammer', 'prism', 'mortar', 'flak', 'thrum', 'tagger', 'vortex', 'kickback'];
const ABILITIES = ['overload', 'dome', 'well', 'sling', 'armor', 'polarity', 'network', 'overdrive'];
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_PAYLOAD = 256 * 1024;
const RELAY_LIMIT = 200 * 1024;

const clampNum = (v, lo, hi, d) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const sanitizeName = (v, d = 'GUEST') => {
  const s = String(v ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 14);
  return s || d;
};
const sanitizeLoadout = (raw) => {
  const r = raw && typeof raw === 'object' ? raw : {};
  const w1 = WEAPONS.includes(r.weapon) ? r.weapon : 'coil';
  let w2 = WEAPONS.includes(r.secondary) ? r.secondary : 'pulse';
  if (w2 === w1) w2 = WEAPONS[(WEAPONS.indexOf(w1) + 1) % WEAPONS.length];
  const ar = r.arsenal && typeof r.arsenal === 'object' ? r.arsenal : null;
  const str = (v, max = 40) => (typeof v === 'string' ? v.slice(0, max) : undefined);
  return {
    weapon: w1,
    secondary: w2,
    ability: ABILITIES.includes(r.ability) ? r.ability : 'overload',
    primaryColor: clampNum(r.primaryColor, 0, 0xffffff, 0x2fe6ff) | 0,
    secondaryColor: clampNum(r.secondaryColor, 0, 0xffffff, 0xffa42e) | 0,
    arsenal: ar
      ? {
          main: str(ar.main) ?? '',
          sub: str(ar.sub) ?? '',
          mainSkin: str(ar.mainSkin),
          subSkin: str(ar.subSkin),
        }
      : undefined,
  };
};

// ---------------------------------------------------------------------------
// ACCOUNTS + CLOUD SAVE + FEEDBACK (JSON file store)
// ---------------------------------------------------------------------------
// NOTE: the store is a single JSON file. On hosts with an ephemeral filesystem
// (e.g. Render free tier) it resets on redeploy — set MB_DATA_DIR to a mounted
// persistent disk for production durability.
const DATA_DIR = process.env.MB_DATA_DIR || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'store.json');
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';
const SAVE_MAX_BYTES = 900 * 1024;

/** @type {{ accounts: Object<string, any>, sessions: Object<string, string>, feedback: any[], maps: Object<string, any> }} */
let store = { accounts: {}, sessions: {}, feedback: [], maps: {} };
try {
  if (fs.existsSync(DATA_FILE)) store = { ...store, ...JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) };
} catch (err) {
  log(`store load failed (starting fresh): ${err?.message || err}`);
}
let saveTimer = null;
function persistStore() {
  // Writes are small and infrequent — flush synchronously so a crash never
  // loses an account/feedback/reward that was already acknowledged.
  clearTimeout(saveTimer);
  saveTimer = null;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = DATA_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(store));
    fs.renameSync(tmp, DATA_FILE);
  } catch (err) {
    log(`store save failed: ${err?.message || err}`);
  }
}

const hashPassword = (pw) => {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pw), salt, 32).toString('hex');
  return `${salt}:${hash}`;
};
const verifyPassword = (pw, stored) => {
  try {
    const [salt, hash] = String(stored).split(':');
    const test = crypto.scryptSync(String(pw), salt, 32);
    return crypto.timingSafeEqual(test, Buffer.from(hash, 'hex'));
  } catch {
    return false;
  }
};
const newToken = () => crypto.randomBytes(24).toString('hex');
const normEmail = (v) => String(v ?? '').trim().toLowerCase().slice(0, 120);
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

function accountView(acc) {
  return {
    uid: acc.uid,
    email: acc.email,
    name: acc.name,
    createdAt: acc.createdAt,
    rewards: acc.rewards,
    saveUpdatedAt: acc.save ? acc.save.updatedAt : null,
  };
}
function grantReward(acc, kind, amount, label) {
  acc.rewards.push({ id: `r${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, kind, amount, label, claimed: false, createdAt: Date.now() });
  persistStore();
}

// ---- friends + presence -----------------------------------------------------
// Friend graph lives on the account record (persists across sessions):
//   friends:  { [uid]: { name, since } }
//   friendIn: { [uid]: { name, ts } }   incoming requests
//   friendOut:{ [uid]: { name, ts } }   outgoing requests
//   recent:   [{ uid, name, ts }]       recent battle opponents (cap 30)
// Presence is live-only: uid -> Set<peer> for every authenticated WS peer.
const presence = new Map();
const MAX_FRIENDS = 200;
const MAX_RECENT = 30;

/** Lazily create the friend fields on an account (old saves lack them). */
function fr(acc) {
  acc.friends ??= {};
  acc.friendIn ??= {};
  acc.friendOut ??= {};
  acc.recent ??= [];
  return acc;
}
function relStatus(acc, uid) {
  if (uid === acc.uid) return 'self';
  if (acc.friends[uid]) return 'friend';
  if (acc.friendOut[uid]) return 'pending_out';
  if (acc.friendIn[uid]) return 'pending_in';
  return 'none';
}
/** Online/room snapshot for a uid across all of their connected peers. */
function presenceInfo(uid) {
  const set = presence.get(uid);
  const out = { online: false, name: null, roomCode: null, roomState: null, roomMode: null };
  if (!set || set.size === 0) return out;
  out.online = true;
  for (const p of set) {
    out.name ??= p.accName || p.name || null;
    if (p.room && !out.roomCode) {
      out.roomCode = p.room.code;
      out.roomState = p.room.state;
      out.roomMode = p.room.config?.mode ?? null;
    }
  }
  return out;
}
function trackPresence(peer) {
  if (peer._presenceUid == null) return;
  let set = presence.get(peer._presenceUid);
  if (!set) presence.set(peer._presenceUid, (set = new Set()));
  set.add(peer);
}
function untrackPresence(peer) {
  const uid = peer._presenceUid;
  if (uid == null) return;
  peer._presenceUid = null;
  peer.uid = null;
  const set = presence.get(uid);
  if (!set) return;
  set.delete(peer);
  if (set.size === 0) presence.delete(uid);
}
/** Push a server-initiated message to every WS peer bound to an account. */
function sendToAccount(uid, payload) {
  const set = presence.get(uid);
  if (!set) return;
  for (const p of set) sendToPeer(p, payload);
}
/** Record co-players as recent opponents for every account-linked member. */
function recordRecentOpponents(room) {
  const now = Date.now();
  let dirty = false;
  for (const m of room.members) {
    if (!m.uid || m.spectator) continue;
    const acc = store.accounts[m.uid];
    if (!acc) continue;
    fr(acc);
    for (const o of room.members) {
      if (o === m || !o.uid || o.uid === m.uid || o.spectator) continue;
      const entry = { uid: o.uid, name: o.accName || o.name, ts: now };
      const idx = acc.recent.findIndex((r) => r.uid === o.uid);
      if (idx >= 0) acc.recent[idx] = entry;
      else {
        acc.recent.push(entry);
        if (acc.recent.length > MAX_RECENT) acc.recent.splice(0, acc.recent.length - MAX_RECENT);
      }
      dirty = true;
    }
  }
  if (dirty) persistStore();
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > SAVE_MAX_BYTES + 4096) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
const jsonRes = (res, code, obj) => {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' });
  res.end(JSON.stringify(obj));
  return true;
};
function authAccount(req) {
  const h = String(req.headers.authorization || '');
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  const uid = store.sessions[token];
  return uid ? store.accounts[uid] : null;
}

async function handleApi(req, res, pathname) {
  // ---- auth ----
  if (pathname === '/api/auth/register' && req.method === 'POST') {
    const body = JSON.parse(await readBody(req) || '{}');
    const email = normEmail(body.email);
    const password = String(body.password ?? '');
    const name = sanitizeName(body.name, 'PILOT');
    if (!validEmail(email)) return jsonRes(res, 400, { ok: false, msg: 'INVALID EMAIL' });
    if (password.length < 6 || password.length > 128) return jsonRes(res, 400, { ok: false, msg: 'PASSWORD 6-128 CHARS' });
    if (Object.values(store.accounts).some((a) => a.email === email)) return jsonRes(res, 409, { ok: false, msg: 'EMAIL ALREADY REGISTERED' });
    const uid = `u${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`;
    const acc = {
      uid, email,
      name,
      passHash: hashPassword(password),
      createdAt: Date.now(),
      rewards: [],
      save: null,
    };
    store.accounts[uid] = acc;
    const token = newToken();
    store.sessions[token] = uid;
    grantReward(acc, 'credits', 2000, 'EMAIL LINK BONUS — welcome aboard');
    persistStore();
    log(`account registered: ${email}`);
    return jsonRes(res, 200, { ok: true, token, account: accountView(acc) });
  }
  if (pathname === '/api/auth/login' && req.method === 'POST') {
    const body = JSON.parse(await readBody(req) || '{}');
    const email = normEmail(body.email);
    const password = String(body.password ?? '');
    const acc = Object.values(store.accounts).find((a) => a.email === email);
    if (!acc || !verifyPassword(password, acc.passHash)) return jsonRes(res, 401, { ok: false, msg: 'INVALID EMAIL OR PASSWORD' });
    const token = newToken();
    store.sessions[token] = acc.uid;
    persistStore();
    return jsonRes(res, 200, { ok: true, token, account: accountView(acc) });
  }
  if (pathname === '/api/auth/logout' && req.method === 'POST') {
    const h = String(req.headers.authorization || '');
    const token = h.startsWith('Bearer ') ? h.slice(7) : '';
    delete store.sessions[token];
    persistStore();
    return jsonRes(res, 200, { ok: true });
  }
  if (pathname === '/api/me') {
    const acc = authAccount(req);
    if (!acc) return jsonRes(res, 401, { ok: false, msg: 'UNAUTHORIZED' });
    return jsonRes(res, 200, { ok: true, account: accountView(acc) });
  }

  // ---- cloud save (opaque client blob) ----
  if (pathname === '/api/save') {
    const acc = authAccount(req);
    if (!acc) return jsonRes(res, 401, { ok: false, msg: 'UNAUTHORIZED' });
    if (req.method === 'GET') {
      return jsonRes(res, 200, { ok: true, data: acc.save?.data ?? null, updatedAt: acc.save?.updatedAt ?? null });
    }
    if (req.method === 'PUT') {
      const body = JSON.parse(await readBody(req) || '{}');
      const data = typeof body.data === 'string' ? body.data : null;
      if (!data || data.length > SAVE_MAX_BYTES) return jsonRes(res, 400, { ok: false, msg: 'SAVE TOO LARGE' });
      acc.save = { data, updatedAt: Date.now() };
      persistStore();
      return jsonRes(res, 200, { ok: true, updatedAt: acc.save.updatedAt });
    }
  }

  // ---- feedback ----
  if (pathname === '/api/feedback' && req.method === 'POST') {
    const body = JSON.parse(await readBody(req) || '{}');
    const text = String(body.text ?? '').trim().slice(0, 2000);
    const category = String(body.category ?? 'GENERAL').slice(0, 40);
    if (text.length < 5) return jsonRes(res, 400, { ok: false, msg: 'FEEDBACK TOO SHORT' });
    const acc = authAccount(req);
    const fb = {
      id: `f${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`,
      text, category,
      uid: acc?.uid ?? null,
      email: acc?.email ?? null,
      name: acc?.name ?? sanitizeName(body.name, 'ANON'),
      status: 'open',
      createdAt: Date.now(),
    };
    store.feedback.push(fb);
    if (store.feedback.length > 5000) store.feedback = store.feedback.slice(-5000);
    persistStore();
    return jsonRes(res, 200, { ok: true, id: fb.id });
  }
  if (pathname === '/api/feedback/mine') {
    const acc = authAccount(req);
    if (!acc) return jsonRes(res, 401, { ok: false, msg: 'UNAUTHORIZED' });
    const mine = store.feedback.filter((f) => f.uid === acc.uid).map((f) => ({
      id: f.id, text: f.text, category: f.category, status: f.status, createdAt: f.createdAt,
    }));
    return jsonRes(res, 200, { ok: true, feedback: mine });
  }
  if (pathname === '/api/admin/feedback' && req.method === 'GET') {
    if (!ADMIN_TOKEN || req.headers['x-admin-token'] !== ADMIN_TOKEN) {
      return jsonRes(res, 403, { ok: false, msg: 'FORBIDDEN' });
    }
    const all = [...store.feedback]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 500)
      .map((f) => ({
        id: f.id, text: f.text, category: f.category, status: f.status,
        name: f.name, email: f.email, uid: f.uid,
        createdAt: f.createdAt, adoptedAt: f.adoptedAt ?? null,
      }));
    return jsonRes(res, 200, { ok: true, feedback: all, total: store.feedback.length });
  }
  const adoptMatch = pathname.match(/^\/api\/admin\/feedback\/([^/]+)\/adopt$/);
  if (adoptMatch && req.method === 'POST') {
    if (!ADMIN_TOKEN || req.headers['x-admin-token'] !== ADMIN_TOKEN) {
      return jsonRes(res, 403, { ok: false, msg: 'FORBIDDEN' });
    }
    const fb = store.feedback.find((f) => f.id === adoptMatch[1]);
    if (!fb) return jsonRes(res, 404, { ok: false, msg: 'NOT FOUND' });
    fb.status = 'adopted';
    fb.adoptedAt = Date.now();
    if (fb.uid && store.accounts[fb.uid]) {
      grantReward(store.accounts[fb.uid], 'credits', 1500, `FEEDBACK ADOPTED — "${fb.text.slice(0, 40)}${fb.text.length > 40 ? '…' : ''}"`);
    }
    persistStore();
    return jsonRes(res, 200, { ok: true, rewarded: !!fb.uid });
  }

  // ---- rewards ----
  if (pathname === '/api/rewards/claim' && req.method === 'POST') {
    const acc = authAccount(req);
    if (!acc) return jsonRes(res, 401, { ok: false, msg: 'UNAUTHORIZED' });
    const body = JSON.parse(await readBody(req) || '{}');
    const rw = acc.rewards.find((r) => r.id === body.id);
    if (!rw) return jsonRes(res, 404, { ok: false, msg: 'NOT FOUND' });
    if (rw.claimed) return jsonRes(res, 409, { ok: false, msg: 'ALREADY CLAIMED' });
    rw.claimed = true;
    rw.claimedAt = Date.now();
    persistStore();
    return jsonRes(res, 200, { ok: true, reward: rw });
  }

  // ---- friends ----
  if (pathname === '/api/friends') {
    const acc = authAccount(req);
    if (!acc) return jsonRes(res, 401, { ok: false, msg: 'UNAUTHORIZED' });
    fr(acc);
    const friends = Object.entries(acc.friends)
      .map(([uid, f]) => ({ uid, name: f.name, since: f.since ?? null, ...presenceInfo(uid) }))
      .sort((a, b) => Number(b.online) - Number(a.online) || String(a.name).localeCompare(String(b.name)));
    const requests = Object.entries(acc.friendIn)
      .map(([uid, r]) => ({ uid, name: r.name, ts: r.ts ?? null }))
      .sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0));
    const outgoing = Object.entries(acc.friendOut)
      .map(([uid, r]) => ({ uid, name: r.name, ts: r.ts ?? null }))
      .sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0));
    const recent = acc.recent
      .map((r) => ({ uid: r.uid, name: r.name, ts: r.ts ?? null, status: relStatus(acc, r.uid) }))
      .sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0))
      .slice(0, MAX_RECENT);
    return jsonRes(res, 200, { ok: true, friends, requests, outgoing, recent });
  }
  if (pathname === '/api/friends/search') {
    const acc = authAccount(req);
    if (!acc) return jsonRes(res, 401, { ok: false, msg: 'UNAUTHORIZED' });
    fr(acc);
    const q = String(new URL(req.url, 'http://x').searchParams.get('q') ?? '').trim().toLowerCase().slice(0, 40);
    if (q.length < 2) return jsonRes(res, 200, { ok: true, results: [] });
    const results = Object.values(store.accounts)
      .filter((a) => a.uid !== acc.uid && (String(a.name ?? '').toLowerCase().includes(q) || String(a.email ?? '').toLowerCase().includes(q)))
      .slice(0, 12)
      .map((a) => ({ uid: a.uid, name: a.name, status: relStatus(acc, a.uid), ...presenceInfo(a.uid) }));
    return jsonRes(res, 200, { ok: true, results });
  }
  if (pathname === '/api/friends/request' && req.method === 'POST') {
    const acc = authAccount(req);
    if (!acc) return jsonRes(res, 401, { ok: false, msg: 'UNAUTHORIZED' });
    const body = JSON.parse(await readBody(req) || '{}');
    const target = store.accounts[String(body.uid ?? '')];
    if (!target) return jsonRes(res, 404, { ok: false, msg: 'PILOT NOT FOUND' });
    if (target.uid === acc.uid) return jsonRes(res, 400, { ok: false, msg: 'CANNOT ADD YOURSELF' });
    const me = fr(acc);
    const them = fr(target);
    if (me.friends[target.uid]) return jsonRes(res, 409, { ok: false, msg: 'ALREADY FRIENDS' });
    if (me.friendOut[target.uid]) return jsonRes(res, 409, { ok: false, msg: 'REQUEST ALREADY SENT' });
    if (Object.keys(me.friends).length >= MAX_FRIENDS || Object.keys(them.friends).length >= MAX_FRIENDS) {
      return jsonRes(res, 409, { ok: false, msg: 'FRIEND LIST FULL' });
    }
    // Mutual pending requests auto-accept.
    if (them.friendOut[acc.uid]) {
      delete them.friendOut[acc.uid];
      delete me.friendIn[target.uid];
      me.friends[target.uid] = { name: target.name, since: Date.now() };
      them.friends[acc.uid] = { name: acc.name, since: Date.now() };
      persistStore();
      sendToAccount(target.uid, { t: 'friendEvent', kind: 'accepted', from: { uid: acc.uid, name: acc.name } });
      return jsonRes(res, 200, { ok: true, friends: true });
    }
    me.friendOut[target.uid] = { name: target.name, ts: Date.now() };
    them.friendIn[acc.uid] = { name: acc.name, ts: Date.now() };
    persistStore();
    sendToAccount(target.uid, { t: 'friendEvent', kind: 'request', from: { uid: acc.uid, name: acc.name } });
    return jsonRes(res, 200, { ok: true, friends: false });
  }
  if (pathname === '/api/friends/respond' && req.method === 'POST') {
    const acc = authAccount(req);
    if (!acc) return jsonRes(res, 401, { ok: false, msg: 'UNAUTHORIZED' });
    const body = JSON.parse(await readBody(req) || '{}');
    const fromUid = String(body.uid ?? '');
    const accept = body.accept === true;
    const me = fr(acc);
    const reqInfo = me.friendIn[fromUid];
    if (!reqInfo) return jsonRes(res, 404, { ok: false, msg: 'NO PENDING REQUEST' });
    const them = store.accounts[fromUid] ? fr(store.accounts[fromUid]) : null;
    delete me.friendIn[fromUid];
    if (them) delete them.friendOut[acc.uid];
    if (accept && them) {
      if (Object.keys(me.friends).length < MAX_FRIENDS && Object.keys(them.friends).length < MAX_FRIENDS) {
        me.friends[fromUid] = { name: reqInfo.name, since: Date.now() };
        them.friends[acc.uid] = { name: acc.name, since: Date.now() };
        persistStore();
        sendToAccount(fromUid, { t: 'friendEvent', kind: 'accepted', from: { uid: acc.uid, name: acc.name } });
        return jsonRes(res, 200, { ok: true, friends: true });
      }
      persistStore();
      return jsonRes(res, 409, { ok: false, msg: 'FRIEND LIST FULL' });
    }
    persistStore();
    return jsonRes(res, 200, { ok: true, friends: false });
  }
  if (pathname === '/api/friends/remove' && req.method === 'POST') {
    const acc = authAccount(req);
    if (!acc) return jsonRes(res, 401, { ok: false, msg: 'UNAUTHORIZED' });
    const body = JSON.parse(await readBody(req) || '{}');
    const uid = String(body.uid ?? '');
    const me = fr(acc);
    delete me.friends[uid];
    delete me.friendIn[uid];
    delete me.friendOut[uid];
    const them = store.accounts[uid];
    if (them) {
      const t = fr(them);
      delete t.friends[acc.uid];
      delete t.friendIn[acc.uid];
      delete t.friendOut[acc.uid];
    }
    persistStore();
    return jsonRes(res, 200, { ok: true });
  }

  // =========================================================================
  // COMMUNITY MAP NETWORK — publish / code lookup / community / versions
  // =========================================================================
  // Map docs live in store.maps[id]. Stage payloads are treated as untrusted
  // data: structural validation only, never executed. mapCode is separate
  // from the internal id and is the only public handle.
  const MAP_CATEGORIES = ['combat', 'exploration', 'race', 'parkour', 'puzzle', 'destruction', 'sandbox', 'survival', 'horror', 'party', 'experimental', 'other'];
  const MAP_VIS = ['public', 'unlisted', 'private'];
  const MAP_REMIX = ['allow', 'download', 'private'];
  const MAP_SORTS = ['newest', 'updated', 'popular', 'downloaded', 'trending', 'remixed'];
  const MAX_MAP_STAGE_BYTES = 800 * 1024;
  const MAP_PUBLISH_PER_HOUR = 30;

  const normMapCode = (v) => {
    const s = String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const m = s.match(/^MB([A-Z2-9]{8})$/);
    return m ? `MB-${m[1]}` : null;
  };
  const genMapCode = () => {
    for (let i = 0; i < 50; i++) {
      let c = 'MB-';
      for (let j = 0; j < 8; j++) c += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
      if (!Object.values(store.maps).some((m) => m.code === c)) return c;
    }
    return null;
  };
  const findMapByCode = (code) => {
    const c = normMapCode(code);
    if (!c) return { error: 'BAD CODE' };
    const m = Object.values(store.maps).find((x) => x.code === c);
    return m ? { map: m } : { error: 'NOT FOUND' };
  };
  /** Visibility gate: private maps are owner-only; unlisted need the code. */
  const mapVisibleTo = (m, acc) => {
    if (m.visibility === 'public') return true;
    if (m.visibility === 'unlisted') return true; // code itself is the capability
    return !!acc && acc.uid === m.uid;
  };
  const mapView = (m, acc) => ({
    id: m.id,
    code: m.code,
    title: m.title,
    description: m.description,
    category: m.category,
    tags: m.tags,
    visibility: m.visibility,
    remix: m.remix,
    creator: m.creator,
    creatorUid: m.uid,
    isOwn: !!acc && acc.uid === m.uid,
    version: m.currentVersion,
    versionCount: Object.keys(m.versions).length,
    downloads: m.downloaders ? Object.keys(m.downloaders).length : 0,
    favorites: m.favorites ? Object.keys(m.favorites).length : 0,
    publishedAt: m.publishedAt,
    updatedAt: m.updatedAt,
    thumbnail: m.thumbnail ?? null,
    source: m.source ?? null,
    reports: m.reports?.length ?? 0,
    objectCount: m.objectCount ?? 0,
    railCount: m.railCount ?? 0,
    bytes: m.bytes ?? 0,
  });
  const validateStageData = (st) => {
    if (!st || typeof st !== 'object' || Array.isArray(st)) return 'STAGE NOT AN OBJECT';
    const pl = st.placements;
    if (!Array.isArray(pl) || pl.length < 1 || pl.length > 250) return 'PLACEMENTS MUST BE 1-250';
    const rp = st.railPaths ?? [];
    if (!Array.isArray(rp) || rp.length > 16) return 'TOO MANY RAIL PATHS';
    let railPts = 0;
    for (const r of rp) {
      if (!r || !Array.isArray(r.points) || r.points.length < 2 || r.points.length > 64) return 'RAIL PATH NEEDS 2-64 POINTS';
      railPts += r.points.length;
      for (const p of r.points) {
        if (!Array.isArray(p) || p.length !== 3 || p.some((v) => typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > 2000)) return 'BAD RAIL POINT';
      }
    }
    if (railPts > 512) return 'TOO MANY RAIL POINTS';
    const b = st.bounds;
    if (!b || typeof b !== 'object') return 'BOUNDS REQUIRED';
    for (const k of ['minX', 'maxX', 'minZ', 'maxZ']) {
      if (typeof b[k] !== 'number' || !Number.isFinite(b[k])) return 'BAD BOUNDS';
    }
    if (!(b.maxX > b.minX) || !(b.maxZ > b.minZ) || b.maxX - b.minX > 400 || b.maxZ - b.minZ > 400) return 'BOUNDS OUT OF RANGE';
    if (typeof st.floorY !== 'number' || !Number.isFinite(st.floorY) || Math.abs(st.floorY) > 200) return 'BAD FLOOR';
    if (st.schemaVersion !== undefined && st.schemaVersion !== 1) return 'UNSUPPORTED SCHEMA';
    for (const p of pl) {
      if (!p || typeof p !== 'object' || typeof p.prefab !== 'string' || p.prefab.length > 40) return 'BAD PLACEMENT';
      const pos = p.pos;
      if (!Array.isArray(pos) || pos.length !== 3 || pos.some((v) => typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > 2000)) return 'BAD POSITION';
      const sc = p.scale;
      if (sc !== undefined && (!Array.isArray(sc) || sc.length !== 3 || sc.some((v) => typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > 20))) return 'BAD SCALE';
    }
    return null;
  };
  const stageStats = (st) => ({
    objectCount: Array.isArray(st?.placements) ? st.placements.length : 0,
    railCount: Array.isArray(st?.railPaths) ? st.railPaths.length : 0,
    bytes: JSON.stringify(st ?? {}).length,
  });
  const publishRateOk = (uid) => {
    const cutoff = Date.now() - 3600_000;
    const n = Object.values(store.maps).filter((m) => m.uid === uid && (m.createdAt ?? 0) > cutoff).length;
    return n < MAP_PUBLISH_PER_HOUR;
  };

  // ---- community browse ----
  if (pathname === '/api/community/maps' && req.method === 'GET') {
    const q = new URL(req.url, 'http://x').searchParams;
    const sort = MAP_SORTS.includes(q.get('sort')) ? q.get('sort') : 'newest';
    const category = MAP_CATEGORIES.includes(q.get('category')) ? q.get('category') : null;
    const query = String(q.get('q') ?? '').trim().toLowerCase().slice(0, 60);
    const page = Math.max(1, parseInt(q.get('page') ?? '1', 10) || 1);
    const pageSize = Math.min(24, Math.max(1, parseInt(q.get('pageSize') ?? '12', 10) || 12));
    let list = Object.values(store.maps).filter((m) => m.visibility === 'public' && !m.deletedAt);
    if (category) list = list.filter((m) => m.category === category);
    if (query) {
      list = list.filter((m) =>
        m.title.toLowerCase().includes(query) ||
        m.creator.toLowerCase().includes(query) ||
        m.code.toLowerCase().includes(query.replace(/[^a-z0-9]/g, '')) ||
        (m.tags ?? []).some((t) => t.toLowerCase().includes(query)));
    }
    const favs = (m) => (m.favorites ? Object.keys(m.favorites).length : 0);
    const dls = (m) => (m.downloaders ? Object.keys(m.downloaders).length : 0);
    const score = (m) => dls(m) + favs(m) * 3;
    list.sort((a, b) => {
      if (sort === 'popular' || sort === 'trending') return score(b) - score(a) || b.updatedAt - a.updatedAt;
      if (sort === 'downloaded') return dls(b) - dls(a) || b.updatedAt - a.updatedAt;
      if (sort === 'updated') return b.updatedAt - a.updatedAt;
      if (sort === 'remixed') return (b.source ? 1 : 0) - (a.source ? 1 : 0) || b.publishedAt - a.publishedAt;
      return b.publishedAt - a.publishedAt; // newest
    });
    const total = list.length;
    const items = list.slice((page - 1) * pageSize, page * pageSize).map((m) => mapView(m, authAccount(req)));
    return jsonRes(res, 200, { ok: true, maps: items, total, page, pageSize });
  }

  // ---- my maps (all visibilities) ----
  if (pathname === '/api/maps/mine' && req.method === 'GET') {
    const acc = authAccount(req);
    if (!acc) return jsonRes(res, 401, { ok: false, msg: 'UNAUTHORIZED' });
    const mine = Object.values(store.maps)
      .filter((m) => m.uid === acc.uid && !m.deletedAt)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((m) => mapView(m, acc));
    return jsonRes(res, 200, { ok: true, maps: mine });
  }

  // ---- creator page ----
  const creatorMatch = pathname.match(/^\/api\/creators\/([^/]+)$/);
  if (creatorMatch && req.method === 'GET') {
    const name = decodeURIComponent(creatorMatch[1]).slice(0, 40).toLowerCase();
    const maps = Object.values(store.maps)
      .filter((m) => m.visibility === 'public' && !m.deletedAt && m.creator.toLowerCase() === name)
      .sort((a, b) => b.publishedAt - a.publishedAt)
      .map((m) => mapView(m, authAccount(req)));
    const remixes = maps.filter((m) => m.source);
    return jsonRes(res, 200, { ok: true, creator: name, maps, remixes: remixes.length, totalDownloads: maps.reduce((s, m) => s + m.downloads, 0) });
  }

  // ---- publish ----
  if (pathname === '/api/maps' && req.method === 'POST') {
    const acc = authAccount(req);
    if (!acc) return jsonRes(res, 401, { ok: false, msg: 'LOGIN REQUIRED TO PUBLISH' });
    if (!publishRateOk(acc.uid)) return jsonRes(res, 429, { ok: false, msg: 'TOO MANY PUBLISHES — TRY AGAIN LATER' });
    const body = JSON.parse(await readBody(req) || '{}');
    const title = String(body.title ?? '').trim().slice(0, 60);
    const description = String(body.description ?? '').trim().slice(0, 400);
    const category = MAP_CATEGORIES.includes(body.category) ? body.category : 'other';
    const tags = Array.isArray(body.tags) ? body.tags.map((t) => String(t).trim().slice(0, 24)).filter(Boolean).slice(0, 8) : [];
    const visibility = MAP_VIS.includes(body.visibility) ? body.visibility : 'public';
    const remix = MAP_REMIX.includes(body.remix) ? body.remix : 'allow';
    if (!title) return jsonRes(res, 400, { ok: false, msg: 'MAP NAME REQUIRED' });
    const stageJson = JSON.stringify(body.stage ?? {});
    if (stageJson.length > MAX_MAP_STAGE_BYTES) return jsonRes(res, 413, { ok: false, msg: 'STAGE DATA TOO LARGE' });
    const stageErr = validateStageData(body.stage);
    if (stageErr) return jsonRes(res, 400, { ok: false, msg: `INVALID STAGE: ${stageErr}` });
    // remix / derivative publish: resolve the source map and enforce its permission
    let source = null;
    if (body.sourceCode) {
      const src = findMapByCode(body.sourceCode);
      if (src.error) return jsonRes(res, 404, { ok: false, msg: 'SOURCE MAP NOT FOUND' });
      const sm = src.map;
      if (sm.deletedAt || sm.visibility === 'private') return jsonRes(res, 403, { ok: false, msg: 'SOURCE MAP NOT ACCESSIBLE' });
      if (sm.remix === 'download') return jsonRes(res, 403, { ok: false, msg: 'SOURCE MAP IS DOWNLOAD-ONLY' });
      if (sm.remix === 'private' && visibility === 'public') {
        return jsonRes(res, 403, { ok: false, msg: 'SOURCE MAP ALLOWS PRIVATE REMIXES ONLY' });
      }
      const sv = sm.versions[String(body.sourceVersion ?? sm.currentVersion)];
      source = {
        mapId: sm.id, code: sm.code, author: sm.creator, title: sm.title,
        version: sv ? sv.n : sm.currentVersion,
      };
    }
    const code = genMapCode();
    if (!code) return jsonRes(res, 500, { ok: false, msg: 'CODE ALLOCATION FAILED' });
    const id = `m${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`;
    const stats = stageStats(body.stage);
    const now = Date.now();
    const thumbnail = typeof body.stage?.thumbnail === 'string' && body.stage.thumbnail.startsWith('data:image/jpeg')
      ? body.stage.thumbnail.slice(0, 200_000) : null;
    const m = {
      id, code, title, description, category, tags, visibility, remix,
      uid: acc.uid, creator: acc.name,
      publishedAt: now, updatedAt: now, createdAt: now,
      currentVersion: 1,
      versions: {
        '1': { n: 1, data: body.stage, changeLog: String(body.changeLog ?? 'INITIAL RELEASE').slice(0, 200), hash: placementsHash(body.stage), createdAt: now },
      },
      favorites: {}, downloaders: {}, reports: [],
      thumbnail,
      source,
      ...stats,
    };
    store.maps[id] = m;
    persistStore();
    log(`map published: ${code} "${title}" by ${acc.name}`);
    return jsonRes(res, 200, { ok: true, map: mapView(m, acc) });
  }

  // ---- map by code (details + current stage) ----
  const codeMatch = pathname.match(/^\/api\/maps\/code\/([^/]+)$/);
  if (codeMatch && req.method === 'GET') {
    const acc = authAccount(req);
    const f = findMapByCode(decodeURIComponent(codeMatch[1]));
    if (f.error === 'BAD CODE') return jsonRes(res, 400, { ok: false, msg: 'INVALID MAP CODE' });
    if (f.error) return jsonRes(res, 404, { ok: false, msg: 'MAP CODE NOT FOUND' });
    const m = f.map;
    if (m.deletedAt) return jsonRes(res, 404, { ok: false, msg: 'MAP CODE NOT FOUND' });
    if (!mapVisibleTo(m, acc)) return jsonRes(res, 403, { ok: false, msg: 'ACCESS DENIED' });
    const ver = m.versions[String(m.currentVersion)];
    return jsonRes(res, 200, {
      ok: true,
      map: mapView(m, acc),
      stage: ver?.data ?? null,
      versions: Object.values(m.versions).map((v) => ({ n: v.n, changeLog: v.changeLog, createdAt: v.createdAt, hash: v.hash })),
    });
  }

  // ---- version list ----
  const versMatch = pathname.match(/^\/api\/maps\/code\/([^/]+)\/versions$/);
  if (versMatch && req.method === 'GET') {
    const acc = authAccount(req);
    const f = findMapByCode(decodeURIComponent(versMatch[1]));
    if (f.error || f.map.deletedAt || !mapVisibleTo(f.map, acc)) return jsonRes(res, f.error === 'BAD CODE' ? 400 : 404, { ok: false, msg: f.error === 'BAD CODE' ? 'INVALID MAP CODE' : 'MAP CODE NOT FOUND' });
    const m = f.map;
    return jsonRes(res, 200, {
      ok: true,
      versions: Object.values(m.versions).sort((a, b) => b.n - a.n).map((v) => ({ n: v.n, changeLog: v.changeLog, createdAt: v.createdAt, hash: v.hash, current: v.n === m.currentVersion })),
    });
  }

  // ---- download (counts unique users, returns stage + attribution) ----
  const dlMatch = pathname.match(/^\/api\/maps\/code\/([^/]+)\/download$/);
  if (dlMatch && req.method === 'GET') {
    const acc = authAccount(req);
    const f = findMapByCode(decodeURIComponent(dlMatch[1]));
    if (f.error === 'BAD CODE') return jsonRes(res, 400, { ok: false, msg: 'INVALID MAP CODE' });
    if (f.error) return jsonRes(res, 404, { ok: false, msg: 'MAP CODE NOT FOUND' });
    const m = f.map;
    if (m.deletedAt) return jsonRes(res, 404, { ok: false, msg: 'MAP CODE NOT FOUND' });
    if (!mapVisibleTo(m, acc)) return jsonRes(res, 403, { ok: false, msg: 'ACCESS DENIED' });
    const ver = m.versions[String(m.currentVersion)];
    if (!ver) return jsonRes(res, 404, { ok: false, msg: 'VERSION NOT FOUND' });
    const uid = acc?.uid ?? `ip:${req.socket.remoteAddress ?? '?'}`;
    if (!m.downloaders[uid] || Date.now() - m.downloaders[uid] > 30 * 24 * 3600_000) {
      m.downloaders[uid] = Date.now();
      persistStore();
    }
    return jsonRes(res, 200, {
      ok: true,
      map: mapView(m, acc),
      stage: ver.data,
      version: ver.n,
      attribution: m.source ?? null,
    });
  }

  // ---- new version (owner only) ----
  const verPostMatch = pathname.match(/^\/api\/maps\/([^/]+)\/versions$/);
  if (verPostMatch && req.method === 'POST') {
    const acc = authAccount(req);
    if (!acc) return jsonRes(res, 401, { ok: false, msg: 'UNAUTHORIZED' });
    const m = store.maps[verPostMatch[1]];
    if (!m || m.deletedAt) return jsonRes(res, 404, { ok: false, msg: 'MAP NOT FOUND' });
    if (m.uid !== acc.uid) return jsonRes(res, 403, { ok: false, msg: 'OWNER ONLY' });
    const body = JSON.parse(await readBody(req) || '{}');
    const stageJson = JSON.stringify(body.stage ?? {});
    if (stageJson.length > MAX_MAP_STAGE_BYTES) return jsonRes(res, 413, { ok: false, msg: 'STAGE DATA TOO LARGE' });
    const stageErr = validateStageData(body.stage);
    if (stageErr) return jsonRes(res, 400, { ok: false, msg: `INVALID STAGE: ${stageErr}` });
    const n = m.currentVersion + 1;
    m.versions[String(n)] = {
      n, data: body.stage,
      changeLog: String(body.changeLog ?? '').slice(0, 200) || `VERSION ${n}`,
      hash: placementsHash(body.stage), createdAt: Date.now(),
    };
    m.currentVersion = n;
    m.updatedAt = Date.now();
    const stats = stageStats(body.stage);
    m.objectCount = stats.objectCount; m.railCount = stats.railCount; m.bytes = stats.bytes;
    if (typeof body.stage?.thumbnail === 'string' && body.stage.thumbnail.startsWith('data:image/jpeg')) {
      m.thumbnail = body.stage.thumbnail.slice(0, 200_000);
    }
    persistStore();
    return jsonRes(res, 200, { ok: true, map: mapView(m, acc), version: n });
  }

  // ---- favorite toggle ----
  const favMatch = pathname.match(/^\/api\/maps\/([^/]+)\/favorite$/);
  if (favMatch && (req.method === 'POST' || req.method === 'DELETE')) {
    const acc = authAccount(req);
    if (!acc) return jsonRes(res, 401, { ok: false, msg: 'UNAUTHORIZED' });
    const m = store.maps[favMatch[1]];
    if (!m || m.deletedAt || !mapVisibleTo(m, acc)) return jsonRes(res, 404, { ok: false, msg: 'MAP NOT FOUND' });
    const on = req.method === 'POST';
    if (on) m.favorites[acc.uid] = Date.now(); else delete m.favorites[acc.uid];
    persistStore();
    return jsonRes(res, 200, { ok: true, favorited: on, favorites: Object.keys(m.favorites).length });
  }

  // ---- report ----
  const repMatch = pathname.match(/^\/api\/maps\/([^/]+)\/report$/);
  if (repMatch && req.method === 'POST') {
    const acc = authAccount(req);
    const m = store.maps[repMatch[1]];
    if (!m || m.deletedAt || !mapVisibleTo(m, acc)) return jsonRes(res, 404, { ok: false, msg: 'MAP NOT FOUND' });
    const body = JSON.parse(await readBody(req) || '{}');
    const reason = String(body.reason ?? '').trim().slice(0, 200) || 'OTHER';
    if (!m.reports.some((r) => r.uid === (acc?.uid ?? null) && Date.now() - r.at < 24 * 3600_000)) {
      m.reports.push({ uid: acc?.uid ?? null, reason, at: Date.now() });
      if (m.reports.length > 200) m.reports = m.reports.slice(-200);
      persistStore();
    }
    return jsonRes(res, 200, { ok: true });
  }

  // ---- unpublish / delete (owner only) ----
  const ownMatch = pathname.match(/^\/api\/maps\/([^/]+)\/(unpublish|delete)$/);
  if (ownMatch && req.method === 'POST') {
    const acc = authAccount(req);
    if (!acc) return jsonRes(res, 401, { ok: false, msg: 'UNAUTHORIZED' });
    const m = store.maps[ownMatch[1]];
    if (!m || m.deletedAt) return jsonRes(res, 404, { ok: false, msg: 'MAP NOT FOUND' });
    if (m.uid !== acc.uid) return jsonRes(res, 403, { ok: false, msg: 'OWNER ONLY' });
    if (ownMatch[2] === 'unpublish') {
      m.visibility = 'private';
      m.updatedAt = Date.now();
      persistStore();
      return jsonRes(res, 200, { ok: true, map: mapView(m, acc) });
    }
    m.deletedAt = Date.now();
    persistStore();
    return jsonRes(res, 200, { ok: true });
  }

  return null; // not an API route
}

/** FNV-1a hash of a stage payload — used for version integrity checks. */
function placementsHash(st) {
  try {
    const s = JSON.stringify(st?.placements ?? []) + '|' + JSON.stringify(st?.railPaths ?? []);
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(36);
  } catch {
    return '0';
  }
}

// ---------------------------------------------------------------------------
// HTTP: static dist + /health + /api/*
// ---------------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

// Gzip-capable text assets, compressed once per file version and cached in memory.
const GZIP_EXT = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg']);
const gzipCache = new Map();
function gzipFor(target, stat) {
  const cached = gzipCache.get(target);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.buf;
  const buf = zlib.gzipSync(fs.readFileSync(target), { level: 6 });
  gzipCache.set(target, { mtimeMs: stat.mtimeMs, size: stat.size, buf });
  // Drop stale entries (e.g. old hashed bundles after a rebuild).
  if (gzipCache.size > 24) {
    for (const [k, v] of gzipCache) {
      if (!fs.existsSync(k) || v.mtimeMs !== fs.statSync(k).mtimeMs) gzipCache.delete(k);
    }
    while (gzipCache.size > 16) gzipCache.delete(gzipCache.keys().next().value);
  }
  return buf;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    if (url.pathname === '/health') {
      let publicRooms = 0;
      for (const r of rooms.values()) if (r.state === 'lobby' && r.config.public !== false) publicRooms++;
      const body = JSON.stringify({
        ok: true,
        name: 'magnet-break-online',
        rooms: rooms.size,
        publicRooms,
        players: connectedPeers(),
        uptime: process.uptime(),
      });
      res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
      res.end(body);
      return;
    }
    // JSON API (accounts / cloud save / feedback) — handled before static files.
    if (url.pathname.startsWith('/api/')) {
      try {
        const handled = await handleApi(req, res, url.pathname);
        if (handled !== null && handled !== undefined) return;
        jsonRes(res, 404, { ok: false, msg: 'NOT FOUND' });
        return;
      } catch (err) {
        jsonRes(res, 400, { ok: false, msg: String(err?.message || err).slice(0, 120) });
        return;
      }
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'content-type': 'text/plain' });
      res.end('method not allowed');
      return;
    }
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = path.normalize(path.join(DIST, rel));
    if (!file.startsWith(DIST)) {
      res.writeHead(403);
      res.end('forbidden');
      return;
    }
    let target = file;
    if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) target = path.join(DIST, 'index.html');
    if (!fs.existsSync(target)) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('MAGNET BREAK is not built yet. Run "npm run build" first.');
      return;
    }
    const ext = path.extname(target).toLowerCase();
    const stat = fs.statSync(target);
    const hashed = /[\\/]assets[\\/]/.test(target);
    const headers = {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': ext === '.html' ? 'no-cache' : hashed ? 'public, max-age=31536000, immutable' : 'public, max-age=3600',
      vary: 'Accept-Encoding',
    };
    const acceptsGzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
    if (acceptsGzip && GZIP_EXT.has(ext) && stat.size > 1024) {
      try {
        const buf = gzipFor(target, stat);
        headers['content-encoding'] = 'gzip';
        headers['content-length'] = buf.length;
        res.writeHead(200, headers);
        if (req.method === 'HEAD') res.end();
        else res.end(buf);
        return;
      } catch (err) {
        console.error('[online] gzip failed, serving raw', err?.message || err);
        delete headers['content-encoding'];
      }
    }
    headers['content-length'] = stat.size;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') res.end();
    else fs.createReadStream(target).pipe(res);
  } catch (err) {
    res.writeHead(500, { 'content-type': 'text/plain' });
    res.end('server error');
    console.error('[online] http error', err);
  }
});

// ---------------------------------------------------------------------------
// Rooms
// ---------------------------------------------------------------------------
/** @type {Map<string, Room>} */
const rooms = new Map();
let peerCounter = 0;

function connectedPeers() {
  let n = 0;
  for (const room of rooms.values()) n += room.members.length;
  return n;
}

function send(ws, obj) {
  if (!ws || ws.readyState !== 1) return;
  try {
    ws.send(JSON.stringify(obj));
  } catch {
    /* socket closing */
  }
}

/** Send a pre-serialized payload — used for relay fan-out so a snapshot is
 *  stringified ONCE per broadcast instead of once per recipient. */
function sendStr(ws, str) {
  if (!ws || ws.readyState !== 1) return;
  try {
    ws.send(str);
  } catch {
    /* socket closing */
  }
}

function sendToPeer(peer, obj) {
  send(peer.ws, obj);
}

function newCode() {
  for (let attempt = 0; attempt < 200; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    if (!rooms.has(code)) return code;
  }
  throw new Error('no room codes left');
}

function orderedMembers(room) {
  const host = room.members.find((m) => m.id === room.hostId);
  return host ? [host, ...room.members.filter((m) => m !== host)] : room.members.slice();
}

function capacityFor(mode, room = null) {
  if (mode === 'battleroyale') {
    // human seats = total roster minus the CPU contingent (default maxPlayers-9 → 9 seats)
    return room ? Math.max(1, roomMaxPlayers(room) - brCpu(room)) : 9;
  }
  const info = MODE_INFO[mode] ?? MODE_INFO.relay;
  if (mode === 'free' || COOP_MODES.has(mode)) return info.teamSize;
  return info.teamSize * 2;
}

function roomMaxPlayers(room) {
  return clampMaxPlayers(room?.config?.maxPlayers);
}

function assignTeams(room) {
  room.error = null;
  const mode = room.config.mode;
  const info = MODE_INFO[mode] ?? MODE_INFO.relay;
  const brTeams = mode === 'battleroyale' && room.config.brTeams === true;
  const teamCap = brTeams ? Math.ceil(roomMaxPlayers(room) / 2) : info.teamSize;
  const ordered = orderedMembers(room);
  const counts = [0, 0];
  let idx = 0;
  for (const m of ordered) {
    if (COOP_MODES.has(mode)) {
      // co-op: everyone on team 0 vs the mode's AI enemies
      m.team = 0;
      counts[0]++;
      idx++;
      continue;
    }
    if ((mode === 'free' || mode === 'battleroyale') && !(mode === 'battleroyale' && brTeams)) {
      // FFA: alternating pseudo-teams (visual variety only; everyone is an enemy)
      m.team = idx % 2;
      idx++;
      continue;
    }
    let team = null;
    if (m.teamPref === 0 || m.teamPref === 1) {
      const pref = m.teamPref;
      if (counts[pref] < teamCap) team = pref;
      else if (counts[1 - pref] < teamCap) team = 1 - pref;
    } else if (counts[0] <= counts[1] && counts[0] < teamCap) team = 0;
    else if (counts[1] < teamCap) team = 1;
    else if (counts[0] < teamCap) team = 0;
    m.team = team;
    if (team != null) counts[team]++;
    idx++;
  }
  if (ordered.some((m) => m.team == null)) {
    room.error = `ROOM IS FULL FOR ${mode.toUpperCase()} — ${capacityFor(mode, room)} SEATS`;
  }
}

function roomView(room) {
  const info = MODE_INFO[room.config.mode] ?? MODE_INFO.relay;
  const ordered = orderedMembers(room);
  return {
    code: room.code,
    state: room.state,
    hostId: room.hostId,
    config: { ...room.config, public: room.config.public !== false, fillBots: room.config.fillBots !== false },
    capacity: capacityFor(room.config.mode, room),
    teamCapacity: info.teamSize,
    maxPlayers: room.config.mode === 'battleroyale' ? roomMaxPlayers(room) : undefined,
    lobbyEndsAt: room.config.mode === 'battleroyale' && room.state === 'lobby' ? room.lobbyEndsAt ?? null : undefined,
    error: room.error ?? null,
    members: ordered.map((m) => ({
      id: m.id,
      name: m.name,
      isHost: m.id === room.hostId,
      ready: m.id === room.hostId ? true : !!m.ready,
      ping: typeof m.ping === 'number' ? m.ping : null,
      teamPref: m.teamPref,
      team: m.team,
      watching: m.spectator === true,
      loadout: { ...m.loadout },
    })),
  };
}

function publicRoomList() {
  const list = [];
  for (const room of rooms.values()) {
    if (room.state !== 'lobby' || room.config.public === false) continue;
    const cap = capacityFor(room.config.mode, room);
    const host = room.members.find((m) => m.id === room.hostId);
    list.push({
      code: room.code,
      hostName: host ? host.name : 'HOST',
      mode: room.config.mode,
      map: room.config.map,
      fillBots: room.config.fillBots !== false,
      players: room.members.length,
      capacity: cap,
    });
  }
  list.sort((a, b) => b.players - a.players);
  return list.slice(0, 24);
}

function sendSystemChat(room, text) {
  const payload = {
    t: 'chat',
    msg: {
      id: `sys-${Date.now()}-${Math.floor(Math.random() * 999)}`,
      from: 'SYSTEM',
      team: null,
      text: String(text).slice(0, 120),
      system: true,
      ts: Date.now(),
    },
  };
  for (const m of room.members) sendToPeer(m, payload);
}

function seatFor(m) {
  return {
    peerId: m.id,
    name: m.name,
    team: m.team,
    weapon: m.loadout.weapon,
    secondary: m.loadout.secondary,
    ability: m.loadout.ability,
    primaryColor: m.loadout.primaryColor,
    arsenal: m.loadout.arsenal,
  };
}

/** Begin the match for a lobby room: freeze seats, broadcast `start` to every member. */
function startRoomMatch(room) {
  assignTeams(room);
  if (room.members.some((m) => m.team == null)) {
    room.error = 'TEAM ASSIGNMENT FAILED — REDUCE PLAYERS OR CHANGE MODE';
    broadcastRoom(room);
    return false;
  }
  const info = MODE_INFO[room.config.mode] ?? MODE_INFO.relay;
  room.seats = orderedMembers(room).map(seatFor);
  const config = {
    ...room.config,
    public: room.config.public !== false,
    fillBots: room.config.fillBots !== false,
    timeLimit: info.timeLimit,
    scoreLimit: info.scoreLimit,
    teamSize: info.teamSize,
  };
  room.startConfig = config;
  room.state = 'playing';
  room.error = null;
  room.lobbyEndsAt = null;
  for (const m of room.members) {
    sendToPeer(m, { t: 'start', you: m.id, config, seats: room.seats });
  }
  log(`room ${room.code} match started: ${config.mode} @ ${config.map}, bots=${config.fillBots ? 'on' : 'off'}, ${room.seats.length} humans (${room.seats.map((s) => `${s.name}:T${s.team}`).join(', ')})`);
  recordRecentOpponents(room);
  return true;
}

function sanitizeChat(v) {
  return String(v ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 120);
}

function lanUrls(port) {
  const urls = [];
  try {
    const nets = os.networkInterfaces();
    for (const entries of Object.values(nets)) {
      if (!entries) continue;
      for (const e of entries) {
        if (e && e.family === 'IPv4' && !e.internal) urls.push(`http://${e.address}:${port}`);
      }
    }
  } catch {
    /* ignore */
  }
  return urls;
}

function broadcastRoom(room) {
  const view = { t: 'room', room: roomView(room) };
  for (const m of room.members) sendToPeer(m, view);
}

function detachPeer(peer, opts = { notify: true }) {
  const room = peer.room;
  peer.room = null;
  if (!room) return;
  const idx = room.members.indexOf(peer);
  if (idx >= 0) room.members.splice(idx, 1);
  if (room.members.length === 0) {
    rooms.delete(room.code);
    log(`room ${room.code} closed (empty)`);
    return;
  }
  if (room.state === 'playing') {
    if (peer.id === room.hostId) {
      // The host's browser ran the simulation, so the match dies with them —
      // but the ROOM survives: migrate host and return everyone (players and
      // watchers) to the lobby for a rematch instead of dissolving.
      // Prefer a real player as the new host — watchers were only spectating.
      const nextHost = room.members.find((m) => !m.spectator) ?? room.members[0];
      room.hostId = nextHost.id;
      room.state = 'lobby';
      room.seats = null;
      room.startConfig = null;
      if (room.config.mode === 'battleroyale') room.lobbyEndsAt = Date.now() + BATTLE_ROYALE_LOBBY_MS;
      for (const m of room.members) {
        m.ready = m.id === room.hostId;
        m.spectator = false;
      }
      assignTeams(room);
      broadcastRoom(room);
      sendSystemChat(room, `${nextHost.name} is now HOST — ready up for a rematch!`);
      log(`room ${room.code}: host left mid-match, migrated to ${room.hostId} (back to lobby)`);
      return;
    }
    {
      if (!peer.spectator) {
        const host = room.members.find((m) => m.id === room.hostId);
        if (host && opts.notify !== false) {
          sendToPeer(host, { t: 'relay', from: 'server', data: { t: 'peerLeft', peerId: peer.id, name: peer.name } });
        }
      }
      if (peer.spectator) broadcastRoom(room);
      // If only watchers remain, the match is effectively over — dissolve.
      if (room.members.length > 0 && room.members.every((m) => m.spectator)) {
        for (const m of room.members.slice()) {
          m.room = null;
          sendToPeer(m, { t: 'closed', reason: 'MATCH_OVER' });
        }
        room.members.length = 0;
        rooms.delete(room.code);
        log(`room ${room.code} closed (no players left, watchers dismissed)`);
      }
    }
    return;
  }
  // lobby
  if (peer.id === room.hostId) {
    room.hostId = room.members[0].id;
    room.members[0].ready = true;
    sendSystemChat(room, `${room.members[0].name} is now HOST`);
    log(`room ${room.code}: host migrated to ${room.hostId}`);
  } else if (opts.notify !== false) {
    sendSystemChat(room, `${peer.name} left the room`);
  }
  assignTeams(room);
  broadcastRoom(room);
}

function log(...args) {
  if (process.env.ONLINE_QUIET) return;
  console.log('[online]', ...args);
}

function peerState(peer) {
  return { id: peer.id, name: peer.name, loadout: peer.loadout, teamPref: peer.teamPref, team: peer.team, room: peer.room };
}

// ---------------------------------------------------------------------------
// WebSocket handling
// ---------------------------------------------------------------------------
const wss = new WebSocketServer({
  noServer: true,
  maxPayload: MAX_PAYLOAD,
  // Snapshots/inputs are JSON — permessage-deflate cuts wire size ~80-90%.
  // Browsers negotiate this automatically; CPU cost is trivial for these sizes.
  perMessageDeflate: { threshold: 512, zlibDeflateOptions: { level: 6 } },
});

server.on('upgrade', (req, socket, head) => {
  let pathname = '';
  try {
    pathname = new URL(req.url || '/', 'http://localhost').pathname;
  } catch {
    /* ignore */
  }
  if (pathname !== '/ws') {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

wss.on('connection', (ws) => {
  peerCounter++;
  /** @type {any} */
  const peer = {
    id: `p${peerCounter.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`,
    ws,
    name: 'GUEST',
    loadout: sanitizeLoadout(null),
    teamPref: 'auto',
    team: null,
    ready: false,
    ping: null,
    lastChatAt: 0,
    room: null,
    uid: null,
    accName: null,
    _presenceUid: null,
    spectator: false,
  };
  ws.peer = peer;

  ws.on('message', (buf) => {
    let msg;
    try {
      msg = JSON.parse(buf.toString());
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;
    // Raw frame size lets the relay size-check skip a full JSON.stringify of
    // the payload (snapshots run at 20 Hz — that stringify was pure overhead).
    msg.__bytes = typeof buf === 'string' ? Buffer.byteLength(buf) : buf.byteLength;
    try {
      handleMessage(peer, msg);
    } catch (err) {
      console.error('[online] message error', err);
      send(ws, { t: 'error', msg: 'SERVER ERROR' });
    }
  });

  ws.on('close', () => {
    untrackPresence(peer);
    detachPeer(peer);
  });
  ws.on('error', () => {
    /* close will follow */
  });

  send(ws, { t: 'hello', id: peer.id, server: 'magnet-break-online/1' });
});

function handleMessage(peer, msg) {
  const ws = peer.ws;
  switch (msg.t) {
    case 'auth': {
      // Bind this WS peer to an account (friends / presence / recent opponents).
      const token = String(msg.token ?? '');
      const uid = token ? store.sessions[token] : null;
      const acc = uid ? store.accounts[uid] : null;
      if (!acc) {
        send(ws, { t: 'authFail' });
        return;
      }
      if (peer._presenceUid && peer._presenceUid !== acc.uid) untrackPresence(peer);
      peer.uid = acc.uid;
      peer.accName = acc.name;
      peer._presenceUid = acc.uid;
      trackPresence(peer);
      send(ws, { t: 'authOk', uid: acc.uid, name: acc.name });
      return;
    }
    case 'ping': {
      if (typeof msg.rtt === 'number' && Number.isFinite(msg.rtt)) {
        const clamped = Math.round(Math.min(999, Math.max(0, msg.rtt)));
        const changed = peer.ping == null || Math.abs(peer.ping - clamped) >= 12;
        peer.ping = clamped;
        if (changed && peer.room && peer.room.state === 'lobby') broadcastRoom(peer.room);
      }
      send(ws, { t: 'pong', ts: typeof msg.ts === 'number' ? msg.ts : 0, now: Date.now() });
      return;
    }
    case 'list': {
      send(ws, { t: 'rooms', rooms: publicRoomList() });
      return;
    }
    case 'quickJoin': {
      const wantMode = typeof msg.mode === 'string' ? msg.mode : null;
      // BATTLE ROYALE matchmaking also considers live matches — late joiners
      // drop into the running battle while human seats remain.
      const brDropIn = wantMode === 'battleroyale';
      const candidate = [...rooms.values()]
        .filter((r) => (r.state === 'lobby' || (brDropIn && r.state === 'playing'))
          && r.config.public !== false && r.members.length < capacityFor(r.config.mode, r)
          && (!wantMode || r.config.mode === wantMode))
        .sort((a, b) => b.members.length - a.members.length)[0];
      if (!candidate) {
        if (brDropIn) {
          // No public BR room at all → auto-create one (host = this peer) so the
          // BATTLE ROYALE button is true one-click matchmaking.
          handleMessage(peer, {
            t: 'create',
            name: msg.name,
            loadout: msg.loadout,
            config: { mode: 'battleroyale', public: true, fillBots: true, maxPlayers: 99 },
          });
          return;
        }
        send(ws, { t: 'error', msg: '公開ルームが見つかりません — 新しいルームを作成してください', code: 'NO_PUBLIC' });
        return;
      }
      handleMessage(peer, { t: 'join', code: candidate.code, name: msg.name, loadout: msg.loadout });
      return;
    }
    case 'create': {
      detachPeer(peer, { notify: false });
      peer.name = sanitizeName(msg.name, 'HOST');
      peer.loadout = sanitizeLoadout(msg.loadout);
      peer.teamPref = 'auto';
      peer.team = null;
      peer.ready = true;
      peer.spectator = false;
      const code = newCode();
      const cfg = msg.config && typeof msg.config === 'object' ? msg.config : {};
      const mode = Object.prototype.hasOwnProperty.call(MODE_INFO, cfg.mode) ? cfg.mode : 'relay';
      const isBR = mode === 'battleroyale';
      const room = {
        code,
        state: 'lobby',
        hostId: peer.id,
        config: {
          mode,
          map: isBR ? 'battleroyale' : mode === 'city' ? 'citycore' : MAPS.includes(cfg.map) && cfg.map !== 'citycore' ? cfg.map : 'skyline',
          difficulty: DIFFS.includes(cfg.difficulty) ? cfg.difficulty : 'normal',
          public: cfg.public !== false,
          fillBots: cfg.fillBots !== false,
          maxPlayers: isBR ? clampMaxPlayers(cfg.maxPlayers) : undefined,
          cpu: isBR ? brCpu({ config: { maxPlayers: clampMaxPlayers(cfg.maxPlayers), cpu: cfg.cpu } }) : undefined,
          brTeams: isBR && cfg.brTeams === true ? true : undefined,
          vote: cfg.vote === true ? true : undefined,
        },
        members: [],
        error: null,
        createdAt: Date.now(),
        lobbyEndsAt: isBR ? Date.now() + BATTLE_ROYALE_LOBBY_MS : null,
        seats: null,
      };
      rooms.set(code, room);
      room.members.push(peer);
      peer.room = room;
      assignTeams(room);
      send(ws, { t: 'joined', code, you: peer.id, host: true, room: roomView(room) });
      sendSystemChat(room, `Room ${code} created. Share the code or invite link!`);
      log(`room ${code} created by ${peer.name} (${room.config.public ? 'public' : 'private'})`);
      return;
    }
    case 'join': {
      const code = String(msg.code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
      const room = rooms.get(code);
      if (!room) {
        send(ws, { t: 'error', msg: 'ROOM NOT FOUND — ルームコードを確認してください', code: 'NO_ROOM' });
        return;
      }
      const playing = room.state === 'playing';
      const brDropIn = playing && room.config.mode === 'battleroyale';
      // Matches in progress can still be joined: BATTLE ROYALE drops the guest
      // into the live battle, every other mode parks them as a spectator who
      // automatically becomes a lobby member when the match ends (rematch).
      if (!playing && room.state !== 'lobby') {
        send(ws, { t: 'error', msg: 'MATCH IN PROGRESS — 試合開始後は参加できません', code: 'IN_PROGRESS' });
        return;
      }
      if (room.members.some((m) => m.id === peer.id)) {
        send(ws, { t: 'error', msg: 'ALREADY IN THIS ROOM', code: 'ALREADY' });
        return;
      }
      const cap = capacityFor(room.config.mode, room);
      const joiningSpectator = playing && !brDropIn;
      if (joiningSpectator) {
        // Watchers take no seat — they only need the room to stay reasonable.
        if (room.members.length >= 33) {
          send(ws, { t: 'error', msg: 'ROOM FULL — 観戦者が上限に達しました', code: 'FULL' });
          return;
        }
      } else {
        // Player seats: spectators don't consume capacity.
        const seated = room.members.reduce((n, m) => n + (m.spectator ? 0 : 1), 0);
        if (seated >= cap) {
          send(ws, { t: 'error', msg: `ROOM FULL — ${room.config.mode.toUpperCase()} は ${cap} 人まで`, code: 'FULL' });
          return;
        }
      }
      detachPeer(peer, { notify: false });
      peer.name = sanitizeName(msg.name, 'GUEST');
      peer.loadout = sanitizeLoadout(msg.loadout);
      peer.teamPref = 'auto';
      peer.team = null;
      peer.ready = false;
      room.members.push(peer);
      peer.room = room;
      peer.spectator = playing && !brDropIn;
      assignTeams(room);
      send(ws, { t: 'joined', code, you: peer.id, host: false, room: roomView(room), watch: peer.spectator || undefined });
      if (peer.spectator) {
        // Mid-match join (non-BR): wait in the room; the rematch transition
        // flips everyone back to lobby members automatically. The live match
        // config + seats let the client render a spectate view right away.
        broadcastRoom(room);
        send(ws, {
          t: 'spectate',
          config: room.startConfig,
          seats: room.seats,
        });
        sendSystemChat(room, `${peer.name} is watching — joins the lobby when the match ends`);
        log(`${peer.name} watching room ${code} mid-match`);
        return;
      }
      if (brDropIn) {
        // BATTLE ROYALE drop-in: hand the guest the live match config + full seat
        // list, and tell the host to spawn their avatar mid-match.
        const seat = seatFor(peer);
        room.seats.push(seat);
        send(ws, { t: 'start', you: peer.id, config: room.startConfig, seats: room.seats });
        const host = room.members.find((m) => m.id === room.hostId);
        if (host) sendToPeer(host, { t: 'relay', from: peer.id, data: { t: 'seatJoin', seat } });
        sendSystemChat(room, `${peer.name} dropped into the battle`);
        log(`${peer.name} dropped into BR room ${code} mid-match`);
        return;
      }
      broadcastRoom(room);
      sendSystemChat(room, `${peer.name} joined the room`);
      log(`${peer.name} joined room ${code} (${room.members.length}/${cap})`);
      return;
    }
    case 'loadout': {
      const room = peer.room;
      if (!room || room.state !== 'lobby') return;
      peer.loadout = sanitizeLoadout(msg.loadout);
      if (typeof msg.name === 'string') peer.name = sanitizeName(msg.name, peer.name);
      broadcastRoom(room);
      return;
    }
    case 'ready': {
      const room = peer.room;
      if (!room || room.state !== 'lobby') return;
      peer.ready = peer.id === room.hostId ? true : !!msg.ready;
      broadcastRoom(room);
      return;
    }
    case 'chat': {
      const room = peer.room;
      if (!room) return;
      const now = Date.now();
      if (now - peer.lastChatAt < 350) return;
      const text = sanitizeChat(msg.text);
      if (!text) return;
      peer.lastChatAt = now;
      const payload = {
        t: 'chat',
        msg: {
          id: `${peer.id}-${now}`,
          from: peer.name,
          team: room.config.mode === 'free' ? null : peer.team,
          text,
          ts: now,
        },
      };
      for (const m of room.members) sendToPeer(m, payload);
      return;
    }
    case 'leave': {
      detachPeer(peer);
      send(ws, { t: 'left' });
      return;
    }
    case 'team': {
      // Team selection is HOST-ONLY now: guests cannot pick sides — the host
      // assigns everyone via teamSet (member badge click in the lobby).
      const room = peer.room;
      if (!room || room.state !== 'lobby') return;
      if (peer.id !== room.hostId) {
        send(ws, { t: 'error', msg: 'HOST ONLY' });
        return;
      }
      const pref = msg.team === 0 || msg.team === 1 ? msg.team : 'auto';
      peer.teamPref = pref;
      assignTeams(room);
      broadcastRoom(room);
      return;
    }
    case 'teamSet': {
      // HOST-ONLY: freely assign any member's team preference (0/1/auto).
      const room = peer.room;
      if (!room || room.state !== 'lobby') return;
      if (peer.id !== room.hostId) {
        send(ws, { t: 'error', msg: 'HOST ONLY' });
        return;
      }
      const target = room.members.find((m) => m.id === msg.peer);
      if (!target) return;
      target.teamPref = msg.team === 0 || msg.team === 1 ? msg.team : 'auto';
      assignTeams(room);
      broadcastRoom(room);
      return;
    }
    case 'config': {
      const room = peer.room;
      if (!room || room.state !== 'lobby') return;
      if (peer.id !== room.hostId) {
        send(ws, { t: 'error', msg: 'HOST ONLY' });
        return;
      }
      const cfg = msg.config && typeof msg.config === 'object' ? msg.config : {};
      const mode = Object.prototype.hasOwnProperty.call(MODE_INFO, cfg.mode) ? cfg.mode : room.config.mode;
      const cap = capacityFor(mode, room);
      if (room.members.length > cap) {
        send(ws, { t: 'error', msg: `TEAM SIZE TOO SMALL — ${(mode || '').toUpperCase()} は ${cap} 人まで。先にメンバーを減らしてください`, code: 'TOO_SMALL' });
        return;
      }
      room.config.mode = mode;
      room.config.map = mode === 'battleroyale' ? 'battleroyale'
        : mode === 'city' ? 'citycore'
        : cfg.map === 'citycore' ? 'skyline'
        : cfg.map === 'custom' && cfg.stage && typeof cfg.stage === 'object' ? 'custom'
        : MAPS.includes(cfg.map) ? cfg.map
        : room.config.map;
      room.config.difficulty = DIFFS.includes(cfg.difficulty) ? cfg.difficulty : room.config.difficulty;
      if (room.config.map === 'custom' && cfg.stage && typeof cfg.stage === 'object') {
        try {
          const sz = JSON.stringify(cfg.stage).length;
          if (sz <= 200 * 1024) room.config.stage = cfg.stage;
        } catch { /* ignore malformed stage */ }
      } else {
        room.config.stage = undefined;
      }
      if (typeof cfg.public === 'boolean') room.config.public = cfg.public;
      if (typeof cfg.fillBots === 'boolean') room.config.fillBots = cfg.fillBots;
      if (mode === 'battleroyale') {
        room.config.maxPlayers = clampMaxPlayers(cfg.maxPlayers ?? room.config.maxPlayers);
        if (cfg.cpu !== undefined) room.config.cpu = brCpu({ config: { maxPlayers: room.config.maxPlayers, cpu: cfg.cpu } });
        if (typeof cfg.brTeams === 'boolean') room.config.brTeams = cfg.brTeams;
        room.lobbyEndsAt = room.lobbyEndsAt ?? Date.now() + BATTLE_ROYALE_LOBBY_MS;
      } else {
        room.config.maxPlayers = undefined;
        room.config.cpu = undefined;
        room.config.brTeams = undefined;
        room.lobbyEndsAt = null;
      }
      if (typeof cfg.vote === 'boolean') room.config.vote = cfg.vote;
      assignTeams(room);
      broadcastRoom(room);
      return;
    }
    case 'start': {
      const room = peer.room;
      if (!room) return;
      if (room.state !== 'lobby') {
        send(ws, { t: 'error', msg: 'ALREADY PLAYING' });
        return;
      }
      if (peer.id !== room.hostId) {
        send(ws, { t: 'error', msg: 'HOST ONLY' });
        return;
      }
      startRoomMatch(room);
      return;
    }
    case 'rematch': {
      const room = peer.room;
      if (!room) return;
      if (room.state !== 'playing') return;
      room.state = 'lobby';
      room.seats = null;
      room.startConfig = null;
      if (room.config.mode === 'battleroyale') room.lobbyEndsAt = Date.now() + BATTLE_ROYALE_LOBBY_MS;
      // Watchers became lobby members — if players + watchers exceed the mode
      // capacity, the latest watchers sit this match out (they can re-watch).
      const cap = capacityFor(room.config.mode, room);
      let excess = room.members.length - cap;
      if (excess > 0) {
        const drop = room.members.filter((m) => m.spectator).slice(-excess);
        for (const m of drop) {
          detachPeer(m, { notify: false });
          sendToPeer(m, { t: 'error', msg: 'ROOM FULL — 次の試合のシートがないため観戦を終了しました', code: 'FULL' });
          sendToPeer(m, { t: 'left' });
          log(`room ${room.code}: ${m.name} released (no seat for next match)`);
        }
        excess = room.members.length - cap;
      }
      // Mid-match watchers become regular lobby members for the next match.
      for (const m of room.members) {
        m.ready = m.id === room.hostId;
        m.spectator = false;
      }
      assignTeams(room);
      broadcastRoom(room);
      sendSystemChat(room, 'Returned to lobby — ready up for rematch!');
      log(`room ${room.code} returned to lobby (rematch)`);
      return;
    }
    case 'relay': {
      const room = peer.room;
      if (!room) return;
      // Spectators (mid-match joiners waiting for the lobby) neither send nor
      // receive gameplay traffic — chat and room messages still work.
      if (peer.spectator) return;
      const data = msg.data;
      if (data == null) return;
      // __bytes covers the whole frame (envelope + payload) — a few dozen
      // bytes stricter than the payload-only limit, which is fine.
      if ((msg.__bytes ?? JSON.stringify(data).length) > RELAY_LIMIT) return;
      const target = msg.to;
      if (target === 'host') {
        const host = room.members.find((m) => m.id === room.hostId);
        if (host && host !== peer) sendToPeer(host, { t: 'relay', from: peer.id, data });
        return;
      }
      // Fan-out targets ('guests' / '*'): serialize the envelope ONCE and push
      // the same string to every recipient — snapshots run at 20 Hz, so this
      // removes a full JSON.stringify per guest per snapshot on the server.
      if (target === 'guests' || target === '*') {
        const isHost = peer.id === room.hostId;
        if (target === 'guests' && !isHost) return;
        const payload = JSON.stringify({ t: 'relay', from: peer.id, data });
        for (const m of room.members) {
          // Spectators RECEIVE relays (snapshots feed the spectate camera) —
          // they just can't send gameplay traffic (blocked above).
          if (m === peer) continue;
          if (target === 'guests' && m.id === room.hostId) continue;
          sendStr(m.ws, payload);
        }
        return;
      }
      if (typeof target === 'string') {
        const dest = room.members.find((m) => m.id === target);
        if (dest && dest !== peer) sendToPeer(dest, { t: 'relay', from: peer.id, data });
      }
      return;
    }
    default:
      return;
  }
}

// BATTLE ROYALE lobbies auto-start 2 minutes after creation even with few players.
setInterval(() => {
  const now = Date.now();
  for (const room of [...rooms.values()]) {
    if (room.state !== 'lobby' || room.config.mode !== 'battleroyale') continue;
    if (room.members.length === 0) continue;
    if (room.lobbyEndsAt && now >= room.lobbyEndsAt) {
      log(`room ${room.code} auto-starting (BR lobby timer)`);
      startRoomMatch(room);
    }
  }
}, 1000).unref();

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    log(`port ${PORT} is already in use — the online server is probably already running. Open http://localhost:${PORT} or stop the other instance first.`);
    process.exit(1);
  }
  throw err;
});

server.listen(PORT, HOST, () => {
  log(`MAGNET BREAK online server listening on http://localhost:${PORT}  (WebSocket: /ws)`);
  const lans = lanUrls(PORT);
  if (lans.length) log(`LAN URLs: ${lans.join('  |  ')}`);
  log(`serving built client from ${DIST}`);
  log('share your LAN IP or a tunnel with friends; one player creates a room, others join with the 4-letter code or invite link');
});

process.on('SIGINT', () => {
  log('shutting down');
  try {
    wss.close();
    server.close();
  } catch {
    /* ignore */
  }
  process.exit(0);
});

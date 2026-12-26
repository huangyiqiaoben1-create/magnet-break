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

/** @type {{ accounts: Object<string, any>, sessions: Object<string, string>, feedback: any[] }} */
let store = { accounts: {}, sessions: {}, feedback: [] };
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

  return null; // not an API route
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
      for (const m of room.members.slice()) {
        m.room = null;
        sendToPeer(m, { t: 'closed', reason: 'HOST_LEFT' });
      }
      room.members.length = 0;
      rooms.delete(room.code);
      log(`room ${room.code} closed (host left mid-match)`);
    } else {
      const host = room.members.find((m) => m.id === room.hostId);
      if (host && opts.notify !== false) {
        sendToPeer(host, { t: 'relay', from: 'server', data: { t: 'peerLeft', peerId: peer.id, name: peer.name } });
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
      const brDropIn = room.state === 'playing' && room.config.mode === 'battleroyale';
      if (room.state !== 'lobby' && !brDropIn) {
        send(ws, { t: 'error', msg: 'MATCH IN PROGRESS — 試合開始後は参加できません', code: 'IN_PROGRESS' });
        return;
      }
      if (room.members.some((m) => m.id === peer.id)) {
        send(ws, { t: 'error', msg: 'ALREADY IN THIS ROOM', code: 'ALREADY' });
        return;
      }
      const cap = capacityFor(room.config.mode, room);
      if (room.members.length >= cap) {
        send(ws, { t: 'error', msg: `ROOM FULL — ${room.config.mode.toUpperCase()} は ${cap} 人まで`, code: 'FULL' });
        return;
      }
      detachPeer(peer, { notify: false });
      peer.name = sanitizeName(msg.name, 'GUEST');
      peer.loadout = sanitizeLoadout(msg.loadout);
      peer.teamPref = 'auto';
      peer.team = null;
      peer.ready = false;
      room.members.push(peer);
      peer.room = room;
      assignTeams(room);
      send(ws, { t: 'joined', code, you: peer.id, host: false, room: roomView(room) });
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
      for (const m of room.members) m.ready = m.id === room.hostId;
      assignTeams(room);
      broadcastRoom(room);
      sendSystemChat(room, 'Returned to lobby — ready up for rematch!');
      log(`room ${room.code} returned to lobby (rematch)`);
      return;
    }
    case 'relay': {
      const room = peer.room;
      if (!room) return;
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

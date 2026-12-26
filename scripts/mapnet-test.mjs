// COMMUNITY MAP NETWORK API test — spins up the real online server with a
// temp data dir, then exercises publish → code → community → download →
// favorite → version → permissions → remix rules → delete end to end.
// Usage: node scripts/mapnet-test.mjs   (requires `npm run build` first)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = 4199;
const BASE = `http://localhost:${PORT}`;
const DATA = mkdtempSync(path.join(tmpdir(), 'mb-maps-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  PASS  ${name}${detail ? '  [' + detail + ']' : ''}`); }
  else { fail++; console.log(`  FAIL  ${name}${detail ? '  [' + detail + ']' : ''}`); }
};

const server = spawn(process.execPath, [path.join(ROOT, 'server', 'online-server.mjs')], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), MB_DATA_DIR: DATA },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stderr.on('data', (d) => process.stderr.write(d));
for (let i = 0; i < 60; i++) {
  try { const r = await fetch(`${BASE}/health`); if (r.ok) break; } catch { /* not up */ }
  await sleep(250);
}

const api = async (p, { method = 'GET', body, token } = {}) => {
  const res = await fetch(`${BASE}${p}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};

// ---- accounts ----
const regA = await api('/api/auth/register', { method: 'POST', body: { email: 'a@test.dev', password: 'secret1', name: 'ALPHA' } });
const regB = await api('/api/auth/register', { method: 'POST', body: { email: 'b@test.dev', password: 'secret1', name: 'BRAVO' } });
const tokA = regA.body.token, tokB = regB.body.token;
check('register two accounts', !!tokA && !!tokB);

// ---- stage fixture ----
const stage = {
  id: 'nettest1', schemaVersion: 1, name: 'NET TEST ARENA', description: 'api test', author: 'ALPHA',
  createdAt: Date.now(), updatedAt: Date.now(), revision: 1,
  bounds: { minX: -30, maxX: 30, minZ: -20, maxZ: 20 }, floorY: 0, accent: 0x2fe6ff,
  modes: ['sandbox', 'free'],
  placements: [
    { id: 's1', prefab: 'spawn_cyan', pos: [-24, 0.2, 0], rotY: 1.57, scale: [1, 1, 1] },
    { id: 's2', prefab: 'spawn_amber', pos: [24, 0.2, 0], rotY: -1.57, scale: [1, 1, 1] },
    { id: 'f1', prefab: 'floor_large', pos: [0, -0.13, 0], rotY: 0, scale: [1, 1, 1] },
  ],
  railPaths: [{ id: 'rp1', points: [[-10, 5, 0], [0, 8, 4], [10, 5, 0]], speed: 24 }],
};

// ---- publish requires auth ----
const noAuth = await api('/api/maps', { method: 'POST', body: { title: 'X', stage } });
check('publish without login rejected', noAuth.status === 401);

// ---- publish ----
const pub = await api('/api/maps', {
  method: 'POST', token: tokA,
  body: { title: 'NET TEST ARENA', description: 'first', category: 'combat', tags: ['test', 'rail'], visibility: 'public', remix: 'allow', stage },
});
check('publish succeeds', pub.status === 200 && !!pub.body.map?.code, JSON.stringify(pub.body).slice(0, 120));
const code = pub.body.map?.code;
const mapId = pub.body.map?.id;
check('map code format MB-XXXXXXXX', /^MB-[A-Z2-9]{8}$/.test(code ?? ''), code);
check('stats captured (objects/rails/bytes)', pub.body.map?.objectCount === 3 && pub.body.map?.railCount === 1 && pub.body.map?.bytes > 100);

// ---- community list ----
const comm = await api('/api/community/maps?sort=newest');
check('community lists public map', comm.body.maps?.some((m) => m.code === code));
const commQ = await api('/api/community/maps?q=NET+TEST');
check('community search by name', commQ.body.maps?.length === 1);
const commCat = await api('/api/community/maps?category=combat');
check('community category filter', commCat.body.maps?.every((m) => m.category === 'combat'));

// ---- code lookup ----
const det = await api(`/api/maps/code/${code}`);
check('code lookup returns details + stage', det.status === 200 && det.body.map?.title === 'NET TEST ARENA' && det.body.stage?.railPaths?.length === 1);
const detLower = await api(`/api/maps/code/${code.toLowerCase().replace('-', '')}`);
check('code lookup tolerates lowercase/no-hyphen', detLower.status === 200);
const detBad = await api('/api/maps/code/MB-ZZZZZZZZ');
check('unknown code → 404', detBad.status === 404);

// ---- download + attribution ----
const dl = await api(`/api/maps/code/${code}/download`, { token: tokB });
check('download returns stage + map view', dl.status === 200 && dl.body.stage?.id === 'nettest1' && dl.body.version === 1);
check('download counts unique user', dl.body.map?.downloads === 1);
const dl2 = await api(`/api/maps/code/${code}/download`, { token: tokB });
check('repeat download does not double-count', dl2.body.map?.downloads === 1);

// ---- favorite ----
const fav = await api(`/api/maps/${mapId}/favorite`, { method: 'POST', token: tokB });
check('favorite registers once', fav.status === 200 && fav.body.favorites === 1);
const fav2 = await api(`/api/maps/${mapId}/favorite`, { method: 'POST', token: tokB });
check('duplicate favorite does not inflate', fav2.body.favorites === 1);

// ---- report ----
const rep = await api(`/api/maps/${mapId}/report`, { method: 'POST', token: tokB, body: { reason: 'TEST REPORT' } });
check('report accepted', rep.status === 200);

// ---- version update (owner only) ----
const updByB = await api(`/api/maps/${mapId}/versions`, { method: 'POST', token: tokB, body: { stage, changeLog: 'HACK' } });
check('non-owner version rejected', updByB.status === 403);
const stage2 = { ...stage, placements: [...stage.placements, { id: 'f2', prefab: 'crate', pos: [5, 0.6, 5], rotY: 0, scale: [1, 1, 1] }] };
const upd = await api(`/api/maps/${mapId}/versions`, { method: 'POST', token: tokA, body: { stage: stage2, changeLog: 'ADDED CRATE' } });
check('owner publishes v2', upd.status === 200 && upd.body.version === 2);
const det2 = await api(`/api/maps/code/${code}`);
check('code now serves v2 stage', det2.body.stage?.placements?.length === 4 && det2.body.map?.version === 2);
const vers = await api(`/api/maps/code/${code}/versions`);
check('version history listed', vers.body.versions?.length === 2 && vers.body.versions?.[0]?.changeLog === 'ADDED CRATE');

// ---- unlisted / private visibility ----
const pubUn = await api('/api/maps', { method: 'POST', token: tokA, body: { title: 'SECRET MAP', stage, visibility: 'unlisted', remix: 'allow' } });
const codeUn = pubUn.body.map?.code;
check('unlisted publish ok', !!codeUn);
check('unlisted hidden from community', !(await api('/api/community/maps')).body.maps?.some((m) => m.code === codeUn));
check('unlisted reachable by code', (await api(`/api/maps/code/${codeUn}`)).status === 200);
const pubPriv = await api('/api/maps', { method: 'POST', token: tokA, body: { title: 'PRIVATE MAP', stage, visibility: 'private', remix: 'allow' } });
const codePriv = pubPriv.body.map?.code;
check('private publish ok', !!codePriv);
check('private blocked for other users', (await api(`/api/maps/code/${codePriv}`, { token: tokB })).status === 403);
check('private visible to owner', (await api(`/api/maps/code/${codePriv}`, { token: tokA })).status === 200);
check('private hidden from community', !(await api('/api/community/maps')).body.maps?.some((m) => m.code === codePriv));

// ---- remix permission enforcement ----
const dlOnly = await api('/api/maps', { method: 'POST', token: tokA, body: { title: 'DL ONLY', stage, visibility: 'public', remix: 'download' } });
const remixBlocked = await api('/api/maps', {
  method: 'POST', token: tokB,
  body: { title: 'ILLEGAL REMIX', stage: { ...stage, id: 'remix1' }, visibility: 'public', remix: 'allow', sourceCode: dlOnly.body.map.code },
});
check('download-only source blocks derivative publish', remixBlocked.status === 403, remixBlocked.body.msg);
const privUse = await api('/api/maps', { method: 'POST', token: tokA, body: { title: 'PRIV USE', stage, visibility: 'public', remix: 'private' } });
const privPublicRemix = await api('/api/maps', {
  method: 'POST', token: tokB,
  body: { title: 'PUB REMIX', stage: { ...stage, id: 'remix2' }, visibility: 'public', remix: 'allow', sourceCode: privUse.body.map.code },
});
check('private-use source forces non-public derivative', privPublicRemix.status === 403);
const privOkRemix = await api('/api/maps', {
  method: 'POST', token: tokB,
  body: { title: 'PRIV REMIX', stage: { ...stage, id: 'remix3' }, visibility: 'unlisted', remix: 'allow', sourceCode: privUse.body.map.code },
});
check('private-use source allows unlisted derivative', privOkRemix.status === 200);
check('derivative records source attribution', privOkRemix.body.map?.source?.code === privUse.body.map.code && privOkRemix.body.map?.source?.author === 'ALPHA');

// ---- validation rejects bad stage ----
const badStage = await api('/api/maps', { method: 'POST', token: tokA, body: { title: 'BAD', stage: { placements: [{ prefab: 'x', pos: [NaN, 0, 0] }], bounds: { minX: 0, maxX: 1, minZ: 0, maxZ: 1 } } } });
// JSON can't carry NaN — it serializes as null → server must reject non-number pos
check('invalid stage rejected', badStage.status === 400, badStage.body.msg);
const huge = await api('/api/maps', { method: 'POST', token: tokA, body: { title: 'HUGE', stage: { ...stage, placements: Array(251).fill(stage.placements[0]) } } });
check('over-limit placements rejected', huge.status === 400);

// ---- my maps + unpublish + delete ----
const mineA = await api('/api/maps/mine', { token: tokA });
check('mine lists own maps', mineA.body.maps?.length >= 4);
const mineB = await api('/api/maps/mine', { token: tokB });
check('mine is per-account', mineB.body.maps?.every((m) => m.creator === 'BRAVO'));
const unpub = await api(`/api/maps/${dlOnly.body.map.id}/unpublish`, { method: 'POST', token: tokA });
check('unpublish → private', unpub.status === 200 && unpub.body.map?.visibility === 'private');
check('unpublished map leaves community', !(await api('/api/community/maps')).body.maps?.some((m) => m.id === dlOnly.body.map.id));
const delB = await api(`/api/maps/${mapId}/delete`, { method: 'POST', token: tokB });
check('non-owner delete rejected', delB.status === 403);
const del = await api(`/api/maps/${mapId}/delete`, { method: 'POST', token: tokA });
check('owner delete ok', del.status === 200);
check('deleted map → 404', (await api(`/api/maps/code/${code}`)).status === 404);
check('deleted map leaves community', !(await api('/api/community/maps')).body.maps?.some((m) => m.code === code));

// ---- creator page ----
const creator = await api('/api/creators/ALPHA');
check('creator page lists public maps', creator.status === 200 && creator.body.maps?.length >= 1 && creator.body.creator === 'alpha');

server.kill();
rmSync(DATA, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

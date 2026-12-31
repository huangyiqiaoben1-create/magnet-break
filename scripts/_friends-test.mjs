// Friends + spectator-join smoke test against server/online-server.mjs
// Usage: MB_DATA_DIR=<tmp> PORT=18787 node server/online-server.mjs &
//        node scripts/_friends-test.mjs
import WebSocket from 'ws';

const BASE = process.env.MB_TEST_BASE || 'http://localhost:18787';
const WS = BASE.replace('http', 'ws') + '/ws';
let pass = 0, fail = 0;
const ok = (cond, name) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
}

function connect() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS);
    const msgs = [];
    ws.on('message', (d) => { try { msgs.push(JSON.parse(d.toString())); } catch {} });
    ws.on('open', () => resolve({ ws, msgs, send: (o) => ws.send(JSON.stringify(o)), waitFor: (t, ms = 4000) => new Promise((res, rej) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        const m = msgs.find((x) => x.t === t);
        if (m) { clearInterval(iv); res(m); }
        else if (Date.now() - t0 > ms) { clearInterval(iv); rej(new Error('timeout ' + t)); }
      }, 25);
    }) }));
    ws.on('error', reject);
  });
}

const stamp = Date.now().toString(36);
const A = { email: `a${stamp}@t.dev`, password: 'secret1', name: `ALPHA${stamp}`.slice(0, 14) };
const B = { email: `b${stamp}@t.dev`, password: 'secret1', name: `BRAVO${stamp}`.slice(0, 14) };

console.log('== register ==');
const ra = await api('/api/auth/register', { method: 'POST', body: A });
const rb = await api('/api/auth/register', { method: 'POST', body: B });
ok(ra.ok && rb.ok, 'register both');
const ta = ra.token, tb = rb.token;

console.log('== ws auth ==');
const ca = await connect(); const cb = await connect();
await ca.waitFor('hello'); await cb.waitFor('hello');
ca.send({ t: 'auth', token: ta });
const authOk = await ca.waitFor('authOk');
ok(authOk.uid === ra.account.uid, 'A authOk uid');
cb.send({ t: 'auth', token: tb });
await cb.waitFor('authOk');

console.log('== friend request flow ==');
let r = await api('/api/friends', { token: ta });
ok(r.ok && r.friends.length === 0 && r.recent.length === 0, 'A friends empty');
r = await api('/api/friends/request', { method: 'POST', token: ta, body: { uid: rb.account.uid } });
ok(r.ok && r.friends === false, 'A→B request sent');
r = await api('/api/friends', { token: tb });
ok(r.requests.length === 1 && r.requests[0].uid === ra.account.uid, 'B sees incoming request');
r = await api('/api/friends', { token: ta });
ok(r.outgoing.length === 1, 'A sees outgoing');
r = await api('/api/friends/respond', { method: 'POST', token: tb, body: { uid: ra.account.uid, accept: true } });
ok(r.ok && r.friends === true, 'B accepts');
r = await api('/api/friends', { token: ta });
ok(r.friends.length === 1 && r.friends[0].name === B.name, 'A has friend B');
ok(r.friends[0].online === true, 'B shows online (WS authed)');

// friendEvent push: C requests A
const C = { email: `c${stamp}@t.dev`, password: 'secret1', name: `CHARLIE${stamp}`.slice(0, 14) };
const rc = await api('/api/auth/register', { method: 'POST', body: C });
const reqResp = await api('/api/friends/request', { method: 'POST', token: rc.token, body: { uid: ra.account.uid } });
ok(reqResp.ok === true, 'C→A request accepted by server');
await sleep(400);
const ev = ca.msgs.filter((m) => m.t === 'friendEvent').pop() ?? null;
ok(ev && ev.kind === 'request' && ev.from.uid === rc.account.uid, 'A got friendEvent push');

console.log('== search ==');
r = await api(`/api/friends/search?q=${encodeURIComponent(B.name.slice(0, 6))}`, { token: ta });
ok(r.results.some((x) => x.uid === rb.account.uid && x.status === 'friend'), 'search finds friend B');

console.log('== room + recent opponents ==');
// A creates room, B joins, start match → recent opponents recorded
ca.send({ t: 'create', name: A.name, loadout: { weapon: 'coil', secondary: 'pulse', ability: 'overload', primaryColor: 0x2fe6ff, secondaryColor: 0xffa42e }, config: { mode: 'duel', map: 'skyline', public: false, fillBots: false } });
const joinedA = await ca.waitFor('joined');
ok(!!joinedA, 'A room created');
const code = joinedA.code;
cb.send({ t: 'join', code, name: B.name, loadout: { weapon: 'coil', secondary: 'pulse', ability: 'overload', primaryColor: 0x2fe6ff, secondaryColor: 0xffa42e } });
await cb.waitFor('joined');
ca.send({ t: 'start' });
await ca.waitFor('start'); await cb.waitFor('start');
await sleep(300);
r = await api('/api/friends', { token: ta });
ok(r.recent.some((x) => x.uid === rb.account.uid && x.status === 'friend'), 'A recent has B (friend)');
r = await api('/api/friends', { token: rb.token });
ok(r.recent.some((x) => x.uid === ra.account.uid), 'B recent has A');

console.log('== mid-match join as spectator ==');
const cc = await connect(); await cc.waitFor('hello');
cc.send({ t: 'auth', token: rc.token });
await cc.waitFor('authOk');
cc.send({ t: 'join', code, name: C.name, loadout: { weapon: 'coil', secondary: 'pulse', ability: 'overload', primaryColor: 0x2fe6ff, secondaryColor: 0xffa42e } });
const joinedC = await cc.waitFor('joined');
ok(joinedC.watch === true && joinedC.room.state === 'playing', 'C joined as spectator mid-match');
ok(cc.msgs.some((m) => m.t === 'spectate' && m.config && Array.isArray(m.seats)), 'spectator received match config + seats');
// C DOES receive snapshot relays (they feed the spectate camera)…
ca.send({ t: 'relay', to: 'guests', data: { t: 'snap', seq: 1, fake: true } });
await sleep(300);
const snapGot = cc.msgs.some((m) => m.t === 'relay' && m.data?.t === 'snap');
ok(snapGot, 'spectator receives snapshot relay');
const snapB = cb.msgs.some((m) => m.t === 'relay' && m.data?.t === 'snap');
ok(snapB, 'player B did receive snapshot relay');
// C sends relay → dropped
cc.send({ t: 'relay', to: 'host', data: { t: 'in', seq: 1 } });
await sleep(200);
ok(!ca.msgs.some((m) => m.t === 'relay' && m.data?.t === 'in'), 'spectator input dropped');

console.log('== rematch → spectator becomes lobby member ==');
ca.send({ t: 'rematch' });
await sleep(300);
const roomMsg = [...cc.msgs].reverse().find((m) => m.t === 'room' && m.room?.state === 'lobby');
ok(!!roomMsg, 'C sees room back to lobby');
const meC = roomMsg?.room?.members?.find((m) => m.id === joinedC.you);
ok(meC && !meC.watching, 'C no longer watching flag');
// now C can ready up
cc.send({ t: 'ready', ready: true });
await sleep(200);
const roomMsg2 = [...cc.msgs].reverse().find((m) => m.t === 'room');
ok(roomMsg2?.room?.members?.find((m) => m.id === joinedC.you)?.ready === true, 'C ready in lobby');

console.log('== spectator leave during match ==');
// new match
ca.send({ t: 'start' });
await sleep(200);
cc.send({ t: 'leave' });
await sleep(300);
// room still alive for players
ok(cb.ws.readyState === 1, 'players still connected after spectator left');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

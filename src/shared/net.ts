// ---------------------------------------------------------------------------
// MAGNET BREAK — online protocol (shared by client; server/online-server.mjs
// mirrors these message shapes in plain JS)
//
// Architecture: HOST-AUTHORITATIVE.
//  - The room server only manages rooms / lobby / relaying WebSocket messages.
//  - The host's browser runs the real Match simulation and broadcasts
//    snapshots (~20 Hz) to the guests.
//  - Guests send input frames (~30 Hz) which the host applies to their Player.
// ---------------------------------------------------------------------------

import type {
  AbilityId,
  BrItemKind,
  Difficulty,
  KillEvent,
  MagObjectType,
  MagnetMode,
  MapId,
  MatchResult,
  ModeId,
  Team,
  WeaponId,
  WeightClass,
} from './types';
import { BR_ITEM_KINDS } from './types';

/** Modes playable online (training / sandbox / story / base stay local-only). */
export type OnlineModeId =
  | 'relay' | 'fluxfront' | 'chase' | 'duel' | 'taiman' | 'circuit' | 'mega' | 'free' | 'convoy' | 'titan' | 'dominion'
  | 'survival' | 'rush' | 'battleroyale' | 'city';
export const ONLINE_MODE_ORDER: OnlineModeId[] = ['city', 'fluxfront', 'relay', 'chase', 'duel', 'taiman', 'circuit', 'mega', 'convoy', 'titan', 'dominion', 'survival', 'rush', 'free', 'battleroyale'];

/** Co-op modes: every human shares team 0 and fights the mode's AI enemies.
 *  (TIME TRIAL stays local — its checkpoint markers are not networked.) */
export const ONLINE_COOP_MODES: ReadonlySet<OnlineModeId> = new Set(['survival', 'rush']);

export const ONLINE_LIMITS = {
  maxMessageBytes: 256 * 1024,
  maxPlayersFree: 8,
  maxTeamSize: 6,
} as const;

/** Input edge bits (one-shot presses accumulated between steps). */
export const NET_EDGE = {
  jump: 1,
  dash: 2,
  fire: 4,
  alt: 8,
  reload: 16,
  ability: 32,
  interact: 64,
  modeCycle: 128,
  slot1: 256,
  slot2: 512,
  /** fire button released (release-triggered shots for semi-auto / melee) */
  fireRel: 1024,
  /** BATTLE ROYALE: drop a tactical ping at the aim point. */
  ping: 2048,
} as const;

/** BATTLE EVOLUTION arsenal picks (item ids + optional skin ids). */
export interface NetArsenalPick {
  main: string;
  sub: string;
  mainSkin?: string;
  subSkin?: string;
  /** WEAPON OVERHAUL 2.0: explicit SUB gadget id. */
  subGear?: string;
}

export interface NetLoadout {
  weapon: WeaponId;
  secondary: WeaponId;
  ability: AbilityId;
  primaryColor: number;
  secondaryColor: number;
  arsenal?: NetArsenalPick;
}

export interface OnlineConfig {
  mode: OnlineModeId;
  map: MapId;
  difficulty: Difficulty;
  /** Visible in the public room browser (default true). */
  public?: boolean;
  /** Fill unoccupied seats with AI bots (default true). */
  fillBots?: boolean;
  /** BATTLE ROYALE: human seat capacity (29..99, default 29). */
  maxPlayers?: number;
  /** BATTLE ROYALE: CPU bot count (default maxPlayers-9; human seats = maxPlayers-cpu). */
  cpu?: number;
  /** BATTLE ROYALE: two-team battle instead of free-for-all. */
  brTeams?: boolean;
  /** STAGE CREATOR: embedded custom stage (map === 'custom'). Host-only. */
  stage?: import('./stage').CustomStageDefinition;
  /** PLAYERS VOTE: when true, START launches a room-wide mode→stage vote
   *  (host orchestrates via relay; 5 s per phase) instead of using the
   *  host-picked config.mode/config.map directly. */
  vote?: boolean;
}

export interface OnlineMemberView {
  id: string;
  name: string;
  isHost: boolean;
  ready: boolean;
  ping: number | null;
  teamPref: 'auto' | 0 | 1;
  /** Effective team assigned by the server (null when the room is over capacity). */
  team: Team | null;
  /** Mid-match joiner waiting for the post-match lobby (not playing this match). */
  watching?: boolean;
  loadout: NetLoadout;
}

export interface OnlineRoomView {
  code: string;
  state: 'lobby' | 'playing';
  hostId: string;
  config: OnlineConfig;
  members: OnlineMemberView[];
  /** Total human seats available for the selected mode. */
  capacity: number;
  /** Seats per team (team modes only). */
  teamCapacity: number;
  /** BATTLE ROYALE: configured human capacity (mirrors config.maxPlayers). */
  maxPlayers?: number;
  /** BATTLE ROYALE: lobby auto-start timestamp (server clock, ms). */
  lobbyEndsAt?: number;
  error: string | null;
}

export interface OnlinePublicRoom {
  code: string;
  hostName: string;
  mode: OnlineModeId;
  map: MapId;
  fillBots: boolean;
  players: number;
  capacity: number;
}

export interface OnlineChatMsg {
  id: string;
  from: string;
  team: Team | null;
  text: string;
  system?: boolean;
  ts: number;
}

/** A human seat in a started online match. The host is always seats[0] effectively (order host first). */
export interface NetSeatInfo {
  peerId: string;
  name: string;
  team: Team;
  weapon: WeaponId;
  secondary: WeaponId;
  ability: AbilityId;
  primaryColor: number;
  arsenal?: NetArsenalPick;
}

export interface OnlineStartMsg {
  config: OnlineConfig & { timeLimit: number; scoreLimit: number; teamSize: number };
  seats: NetSeatInfo[];
}

// ---- lobby mode/stage vote (PLAYERS VOTE config) ---------------------------
// Host-orchestrated over the generic `relay` channel — the room server does
// not need to understand these payloads.

/** One selectable option in a vote phase. `key` is opaque to the UI: mode id,
 *  `map:<mapId>` or `stage:<stageId>`. */
export interface NetVoteOption {
  key: string;
  label: string;
  sub?: string;
  /** Optional card art (CSS gradient) + corner tag for stage options. */
  art?: string;
  tag?: string;
}

/** Host → room: current vote phase + live tally. */
export interface NetVoteMsg {
  t: 'mvote';
  phase: 'mode' | 'stage' | 'result' | 'stageResult' | 'abort';
  /** Vote options (mode/stage phases only). */
  options?: NetVoteOption[];
  /** Tally: option key → vote count (includes the host's own vote). */
  votes?: Record<string, number>;
  /** Winner key + display label (result phases). */
  winner?: string;
  winnerLabel?: string;
  /** Milliseconds the phase lasts (relative — safe across clock skew). */
  dur?: number;
}

/** Any member → host: cast/change a vote for the active phase. */
export interface NetVotePickMsg {
  t: 'mvotePick';
  pick: string;
}

/** Guest → host input frame. */
export interface NetInputMsg {
  t: 'in';
  seq: number;
  mx: number;
  my: number;
  yaw: number;
  pitch: number;
  /** held */
  jh: boolean;
  dh: boolean;
  sh: boolean;
  fh: boolean;
  ah: boolean;
  mh: boolean;
  /** NET_EDGE bitmask of presses since the previous frame */
  e: number;
  wheel: number;
  /** REVIVAL RAIL: rail selection while the local player is in the select phase (-1 = none). */
  rs?: number;
  /** REVIVAL RAIL: confirm the highlighted rail. */
  rc?: boolean;
  /** BATTLE ROYALE: use item bag slot (1 or 2 → slot 0/1). */
  iu?: number;
  /** BATTLE ROYALE: drop item bag slot (1 or 2 → slot 0/1). */
  idp?: number;
}

export interface NetPlayerState {
  id: number;
  /** peerId for humans, `bot:<id>` for bots. */
  key: string;
  name: string;
  team: Team;
  color: number;
  bot: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  energy: number;
  ability: number;
  abilityLeft: number;
  abilityId: AbilityId;
  weapon: WeaponId;
  secondary: WeaponId;
  slot: 0 | 1;
  /** BATTLE EVOLUTION arsenal picks (item ids + skin ids) for model/label sync. */
  arsenal?: NetArsenalPick;
  ammo: number;
  maxAmmo: number;
  reload: number;
  heat: number;
  overheated: boolean;
  charge: number;
  invuln: number;
  respawn: number;
  grounded: boolean;
  sliding: boolean;
  firing: number;
  aiming: boolean;
  kills: number;
  deaths: number;
  assists: number;
  score: number;
  objective: number;
  magnetMode: MagnetMode;
  targetName: string | null;
  targetWeight: WeightClass | null;
  targetDist: number;
  canCombine: boolean;
  /** Damage flash 0..1 (for this player's own screen). */
  flash: number;
  /** Bearing of the last damage source vs this player's view yaw (radians), fresh hits only. */
  dmgRel?: number;
  /** Hit marker 0..1 (for this player's own crosshair). */
  hit: number;
  hitKill: boolean;
  /** Current unbroken kill streak. */
  streak?: number;
  /** REVIVAL RAIL: pipeline phase (0 none, 1 prep, 2 select, 3 rail, 4 exit, 5 materialize). */
  rv?: number;
  /** REVIVAL RAIL: global rail index 0..5 chosen for the journey. */
  rr?: number;
  /** REVIVAL RAIL: progress along the rail 0..1 (phase 3). */
  rt?: number;
  /** BATTLE ROYALE: resource count / final placement / build piece index. */
  brRes?: number;
  brPlace?: number;
  brBuild?: number;
  /** BATTLE ROYALE: item bag encoded as "kindIdx:count,..." pairs (slot order). */
  brIt?: string;
  /** BATTLE ROYALE: temporary shield HP remaining. */
  brSh?: number;
}

export interface NetObjectState {
  id: number;
  type: MagObjectType;
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  anchored: boolean;
  broken: boolean;
  highlight: number;
  hx: number;
  hy: number;
  hz: number;
  color: number;
  label: string;
  weight: WeightClass;
  /** Damageable objects (ZERO CURRENT bosses): current/max HP for guest HUD. */
  hp?: number;
  maxHp?: number;
}

export interface NetProjectileState {
  /** pool index on the host */
  i: number;
  kind: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  color: number;
}

export interface NetAbilityState {
  id: AbilityId;
  ownerId: number;
  team: Team;
  x: number;
  y: number;
  z: number;
  radius: number;
  left: number;
}

export interface NetEventShot {
  k: 'shot';
  id: number;
  w: WeaponId;
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
  c: boolean;
}

export interface NetEventBoom {
  k: 'boom';
  x: number;
  y: number;
  z: number;
  color: number;
  r: number;
}

export interface NetEventHit {
  k: 'hit';
  x: number;
  y: number;
  z: number;
  color: number;
  crit: boolean;
}

export interface NetEventKill {
  k: 'kill';
  /** victim net key — guests filter for their own death to trigger killer cam */
  vk: string;
  /** killer net key (peerId or `bot:<id>`); empty for environmental deaths */
  kk: string;
  /** killer display name for the letterbox tag */
  n: string;
  /** weapon label that scored the kill */
  w: string;
}

export type NetEvent = NetEventShot | NetEventBoom | NetEventHit | NetEventKill;

export interface NetBoardEntry {
  key: string;
  name: string;
  team: Team;
  kills: number;
  deaths: number;
  assists: number;
  score: number;
  weapon: WeaponId;
  ability: AbilityId;
  alive: boolean;
  respawn: number;
  /** BATTLE ROYALE final placement (1 = winner). */
  place?: number;
}

export interface NetAnnounce {
  text: string;
  css: string;
  left: number;
}

/** Compact final-result description; guests compute their own win/draw + rewards. */
export interface NetResultInfo {
  mode: ModeId;
  map: MapId;
  duration: number;
  score: [number, number];
  mvp: string;
  /** Team modes: winning team, or null when drawn. */
  winTeam: Team | null;
  draw: boolean;
  /** BATTLE ROYALE: net key of the last survivor (guests derive their own win). */
  winnerKey?: string;
}

/** Lobby practice-range pose relay (hologram of another room member). */
export interface NetPracticePose {
  t: 'pose';
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  weapon: WeaponId;
  slot: 0 | 1;
  firing: number;
  hp: number;
  maxHp: number;
  alive: boolean;
}

/** Lobby practice-range state broadcast (host → room). */
export interface NetPracticeMsg {
  t: 'practice';
  on: boolean;
  map: MapId;
}

/** Golden orb state for ORB CHASE (only sent in chase mode). */
export interface NetOrbState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  r: number;
  /** 0..1 pulse when fleeing hard / about to be caught */
  panic?: number;
}

/** SUB gadget world entity mirrored to guests (mines/snares/beacons/shield/waves). */
export interface NetGadgetState {
  /** stable entity id (unique across gadget kinds on the host) */
  i: number;
  k: 'mine' | 'snare' | 'beacon' | 'shield' | 'wave';
  /** owner player id */
  o: number;
  x: number;
  y: number;
  z: number;
  /** effect radius (mine = trigger size, snare/beacon = area, shield/wave = visual) */
  r: number;
  /** accent color */
  c: number;
  /** seconds remaining (wave = time left of the expanding ring) */
  left: number;
}

/** BATTLE ROYALE ground loot mirrored to guests (chest drops, 30s despawn). */
export interface NetLootState {
  /** stable loot id on the host */
  i: number;
  /** 0 = weapon, 1 = item */
  k: number;
  /** weapon chassis id (k=0) */
  w?: string;
  /** BR_ITEM_KINDS index (k=1) */
  it?: number;
  /** rarity 0 common .. 3 legendary (weapons only) */
  r: number;
  x: number;
  y: number;
  z: number;
}

/** BATTLE ROYALE tactical ping beacon mirrored to guests. */
export interface NetBrPing {
  x: number;
  y: number;
  z: number;
  /** placing player's team (guests filter by alliance) */
  t: number;
  /** placing player's net key */
  by: string;
  /** seconds remaining */
  left: number;
}

/** BATTLE ROYALE thrown bomb mirrored to guests. */
export interface NetBrBomb {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** seconds until detonation */
  left: number;
}

export interface NetSnapshot {
  t: 'snap';
  seq: number;
  /** host simulation time */
  st: number;
  cd: number;
  tl: number;
  ov: boolean;
  sc: [number, number];
  el: number;
  obj: string;
  note: string;
  ann: NetAnnounce | null;
  /** Active arena event for the HUD chip (competitive modes); null when none. */
  ae?: { n: string; c: string; l: number } | null;
  players: NetPlayerState[];
  objs: NetObjectState[];
  projs: NetProjectileState[];
  /** SUB gadget entities (optional — older hosts omit it). */
  gads?: NetGadgetState[];
  abil: NetAbilityState[];
  board: NetBoardEntry[];
  kf: KillEvent[];
  ev: NetEvent[];
  fin: boolean;
  res: NetResultInfo | null;
  /** Golden orb (chase mode only). */
  orb?: NetOrbState | null;
  /** Mode-specific visual state (FIELD DOMINION zone data, etc). */
  ms?: number[] | null;
  /** BATTLE ROYALE: ground loot items. */
  loot?: NetLootState[] | null;
  /** BATTLE ROYALE: active tactical pings. */
  brp?: NetBrPing[] | null;
  /** BATTLE ROYALE: live thrown bombs. */
  brb?: NetBrBomb[] | null;
}

/** Client-side helper: a snapshot-independent summary of an online match for result screens. */
export type OnlineResultDraft = Pick<MatchResult, 'mode' | 'map' | 'score' | 'duration' | 'mvp' | 'scoreboard' | 'win' | 'draw'>;

/**
 * Round every number in a snapshot payload to 3 decimals before serialization.
 * Positions need ~mm precision at 20 Hz; full float precision wastes ~40% of
 * the JSON payload. Integers (ids, seq, scores) are unaffected.
 */
export function quantizeSnapshot(snap: NetSnapshot): void {
  const walk = (v: unknown): void => {
    if (typeof v === 'number') return; // handled by parent
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) {
        const e = v[i];
        if (typeof e === 'number') v[i] = Math.round(e * 1000) / 1000;
        else if (e && typeof e === 'object') walk(e);
      }
      return;
    }
    if (v && typeof v === 'object') {
      for (const k of Object.keys(v)) {
        const e = (v as Record<string, unknown>)[k];
        if (typeof e === 'number') (v as Record<string, unknown>)[k] = Math.round(e * 1000) / 1000;
        else if (e && typeof e === 'object') walk(e);
      }
    }
  };
  walk(snap);
}

/** BATTLE ROYALE item bag → compact "kindIdx:count,..." string (slot order). */
export function encodeBrBag(bag: ({ k: string; n: number } | null)[]): string {
  const parts: string[] = [];
  for (const s of bag) {
    if (!s || s.n <= 0) continue;
    const idx = (BR_ITEM_KINDS as readonly string[]).indexOf(s.k);
    if (idx >= 0) parts.push(`${idx}:${Math.min(99, s.n | 0)}`);
  }
  return parts.join(',');
}

/** Decode an encoded BR bag string back into {kind,count} pairs (invalid → empty). */
export function decodeBrBag(raw: string | undefined | null): ({ k: BrItemKind; n: number } | null)[] {
  const out: ({ k: BrItemKind; n: number } | null)[] = [null, null];
  if (!raw) return out;
  for (const part of raw.split(',')) {
    const m = part.match(/^(\d):(\d+)$/);
    if (!m) continue;
    const idx = Number(m[1]);
    const n = Math.max(0, Math.min(99, Number(m[2]) | 0));
    if (idx < 0 || idx >= BR_ITEM_KINDS.length || n <= 0) continue;
    const slot = out[0] === null ? 0 : out[1] === null ? 1 : -1;
    if (slot < 0) break;
    out[slot] = { k: BR_ITEM_KINDS[idx], n };
  }
  return out;
}

export const sanitizeRoomCode = (raw: string): string => raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);

export const defaultOnlineServerUrl = (): string => {
  try {
    const q = new URLSearchParams(window.location.search).get('online');
    if (q) return q;
    const stored = localStorage.getItem('mb_online_url_v1');
    if (stored) {
      const text = stored.trim();
      if (text.startsWith('"') || text.startsWith('{')) {
        try {
          const parsed = JSON.parse(text) as unknown;
          if (typeof parsed === 'string' && parsed) return parsed;
          if (parsed && typeof parsed === 'object' && typeof (parsed as { url?: unknown }).url === 'string') {
            return (parsed as { url: string }).url;
          }
        } catch {
          /* not JSON — old raw URL string */
        }
      }
      if (text) return stored;
    }
  } catch {
    /* ignore */
  }
  const env = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_ONLINE_URL;
  if (env) return env;
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = window.location.hostname || 'localhost';
  // Vite dev (5173) / preview (4173) don't run the WS server; talk to default :8787.
  // Everywhere else (including `npm run online` on any custom PORT or cloud deploy), use same-origin /ws.
  if (window.location.protocol.startsWith('http') && window.location.port !== '5173' && window.location.port !== '4173') {
    return `${proto}//${window.location.host}/ws`;
  }
  return `${proto}//${host}:8787/ws`;
};

// ---------------------------------------------------------------------------
// MAGNET BREAK — SaveSystem
//
// Versioned, validated, self-healing persistence layer for all local data.
//
//  * Every slice has a schema version + explicit migration chain + sanitizer.
//  * Writes are verified by reading back; a failed write restores the previous
//    value and keeps a one-version backup (`<key>` → `mb_save_bak_<key>`).
//  * A corrupt primary value automatically falls back to the backup.
//  * `commit()` applies several slices atomically with an idempotency journal:
//    replaying the same opId never applies twice, and a failure halfway rolls
//    every slice back, so currency / materials can never be consumed without
//    the matching result being saved.
//
// Existing v1 data keys (`mb_profile_v1`, `mb_settings_v1`, `mb_loadout_v1`,
// `mb_lobby_v1`) stay in place and are migrated in-place to v2, so old saves
// keep working without any manual step.
// ---------------------------------------------------------------------------

import type {
  AbilityId,
  Difficulty,
  MapId,
  ModeId,
  Profile,
  Settings,
  WeaponId,
} from '../../shared/types';
import { DIFFICULTY_INFO, STORAGE_KEYS } from '../../shared/constants';
import { ABILITIES, MAPS, MODES, WEAPON_ORDER } from '../../shared/gameData';
import { ARSENAL, arsenalEquipId, arsenalItem, arsenalItemForChassis } from '../../shared/arsenal';
import { isMainId, isSubId, migrateMainId, migrateSubId } from '../../shared/weapons';
import {
  defaultSettings,
  sanitizeSettings,
} from './settingsDefaults';
import {
  defaultArmoryState,
  sanitizeArmoryState,
  type ArmoryState,
} from '../../shared/armory';
import {
  defaultProgressionState,
  sanitizeProgressionState,
} from '../../shared/progression';
import {
  defaultStoryProgress,
  sanitizeStoryProgress,
  type StoryProgress,
} from '../../shared/story';
import {
  defaultWildshiftProgress,
  sanitizeWildshiftProgress,
  type WildshiftProgress,
} from '../../shared/wildshift';
import {
  ACHIEVEMENT_MAP,
} from '../../shared/achievements';

export interface AchievementsState {
  version: 1;
  /** unlocked AchievementDef ids */
  unlocked: string[];
  /** lifetime counters that can't be derived from other slices */
  stats: { onlineWins: number; coopWins: number };
}

export const defaultAchievementsState = (): AchievementsState => ({
  version: 1,
  unlocked: [],
  stats: { onlineWins: 0, coopWins: 0 },
});

export function sanitizeAchievementsState(raw: unknown): AchievementsState {
  const out = defaultAchievementsState();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const r = raw as { unlocked?: unknown; stats?: unknown };
  if (Array.isArray(r.unlocked)) {
    for (const item of r.unlocked) {
      if (typeof item === 'string' && ACHIEVEMENT_MAP[item] && !out.unlocked.includes(item)) {
        out.unlocked.push(item);
      }
      if (out.unlocked.length >= 200) break;
    }
  }
  if (r.stats && typeof r.stats === 'object' && !Array.isArray(r.stats)) {
    const st = r.stats as { onlineWins?: unknown; coopWins?: unknown };
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1e6, Math.max(0, Math.floor(v))) : 0);
    out.stats.onlineWins = num(st.onlineWins);
    out.stats.coopWins = num(st.coopWins);
  }
  return out;
}

export const SAVE_SCHEMA = 2;
export const LOBBY_STORAGE_KEY = 'mb_lobby_v1';
export const SAVE_META_KEY = 'mb_save_meta_v2';
export const SAVE_OPLOG_KEY = 'mb_save_ops_v2';
export const SAVE_PENDING_KEY = 'mb_save_pending_v2';
export const SAVE_BACKUP_PREFIX = 'mb_save_bak_';

const MAX_JOURNAL = 240;
const MAX_OP_ID = 160;

export interface Loadout {
  primary: WeaponId;
  secondary: WeaponId;
  ability: AbilityId;
  /** BATTLE EVOLUTION arsenal picks (item ids + optional skin ids). */
  mainItem?: string;
  subItem?: string;
  mainSkin?: string;
  subSkin?: string;
  /** WEAPON OVERHAUL 2.0: explicit SUB gadget id (repulse/snare/mine/beacon/shield/hook). */
  subGear?: string;
}

/** Saved loadout preset: armory weapon instance ids + ability. */
export interface LoadoutPreset {
  id: string;
  name: string;
  assault: string;
  tactical: string;
  ability: AbilityId;
}

export const MAX_LOADOUT_PRESETS = 12;

/** Non-critical lobby UI memory (last picks + entry preferences). */
export interface LobbyMemory {
  mode: ModeId;
  map: MapId;
  diff: Difficulty;
  serverUrlDraft?: string;
  createPublic?: boolean;
  createFillBots?: boolean;
}

export interface SliceSchema<T> {
  /** Logical key used by commit()/read()/write(). */
  key: string;
  /** localStorage key. */
  storageKey: string;
  version: number;
  defaults: () => T;
  /** Migrations keyed by the version they migrate FROM. */
  migrations?: Record<number, (raw: Record<string, unknown>) => Record<string, unknown>>;
  /** Validate + repair; must never mutate its input and should throw only for corrupt garbage. */
  sanitize: (raw: unknown) => T;
  /** Optional custom decoder for legacy/raw (non-versioned-JSON) values. */
  decode?: (raw: string) => unknown;
  /** Optional custom encoder for raw values; defaults to versioned JSON. */
  encode?: (clean: T) => string;
}

export interface SaveMeta {
  schema: number;
  revision: number;
  updatedAt: number;
  slices: Record<string, number>;
}

interface PendingTxn {
  opId: string;
  at: number;
  entries: { key: string; before: string | null; after: string }[];
}

interface OpRecord {
  id: string;
  at: number;
  keys: string[];
}

export interface CommitRequest {
  /** Idempotency key. Re-using it returns { ok: true, duplicate: true } without touching data. */
  opId?: string;
  /** Map of logical slice key → complete new slice value. */
  writes: Record<string, unknown>;
}

export interface CommitResult {
  ok: boolean;
  duplicate: boolean;
  error?: string;
  applied?: string[];
}

/** Thrown for programmer errors / corrupt shapes inside sanitizers. */
export class SaveValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SaveValidationError';
  }
}

// ---- low-level storage helpers (never throw) --------------------------------

const lsGet = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

const lsSet = (key: string, value: string): boolean => {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
};

const lsRemove = (key: string): void => {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const intIn = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
};

const boolOr = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);

const colorOr = (v: unknown, fallback: number): number => {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(0xffffff, Math.max(0, Math.floor(n)));
};

// ---- schemas ----------------------------------------------------------------

export const defaultProfile = (): Profile => ({
  name: 'OPERATOR',
  level: 1,
  xp: 0,
  credits: 0,
  matches: 0,
  wins: 0,
  kills: 0,
  deaths: 0,
  assists: 0,
  objectiveScore: 0,
  magnetOps: 0,
  primaryColor: 0x2fe6ff,
  secondaryColor: 0x0a6d80,
  emblem: 2,
  unlocked: [
    'weapon:coil',
    'weapon:pulse',
    'weapon:hammer',
    'weapon:tether',
    'ability:overload',
    // CITYCORE: new Operators start with a single MAIN + SUB arsenal item;
    // the rest are bought at the MAGNET SHOP for ARSENAL_PRICE credits.
    'arsenal:assault_vandal',
    'arsenal:warhammer_anvil',
  ],
  unseen: [],
});

// CITYCORE: new Operators deploy the starter arsenal pair (owned via
// STARTER_ARSENAL keys); everything else is bought at the MAGNET SHOP.
export const defaultLoadout = (): Loadout => ({
  primary: 'vector',
  secondary: 'smg',
  ability: 'overload',
  mainItem: 'assault_vandal',
  subItem: 'warhammer_anvil',
});

export const defaultPresets = (): LoadoutPreset[] => [];

export const defaultLobbyMemory = (): LobbyMemory => ({
  mode: 'relay',
  map: 'skyline',
  diff: 'normal',
});

const sanitizeProfile = (raw: unknown): Profile => {
  if (!isRecord(raw)) throw new SaveValidationError('profile must be an object');
  const base = defaultProfile();
  const unlocked: string[] = [];
  const pushUnlock = (id: unknown): void => {
    if (typeof id === 'string' && id.length > 0 && id.length <= 80 && !unlocked.includes(id)) unlocked.push(id);
  };
  base.unlocked.forEach(pushUnlock);
  if (Array.isArray(raw.unlocked)) raw.unlocked.forEach(pushUnlock);
  // CITYCORE grandfathering: saves predating the MAGNET SHOP economy carry no
  // `arsenal:` keys in their STORED unlocked list — they keep full arsenal
  // ownership. (Check raw.unlocked, not the merged list: defaultProfile()
  // always contributes the two STARTER_ARSENAL keys.) Fresh profiles and
  // post-purchase saves already carry arsenal keys and are untouched.
  const rawHasArsenal =
    Array.isArray(raw.unlocked) &&
    raw.unlocked.some((k) => typeof k === 'string' && k.startsWith('arsenal:'));
  if (!rawHasArsenal) {
    for (const it of ARSENAL) pushUnlock(`arsenal:${it.id}`);
  }
  const unseen: string[] = [];
  if (Array.isArray(raw.unseen)) {
    for (const id of raw.unseen) if (typeof id === 'string' && unlocked.includes(id) && !unseen.includes(id)) unseen.push(id);
  }
  const name =
    typeof raw.name === 'string' && raw.name.trim()
      ? raw.name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 14)
      : base.name;
  // Keep unknown fields (forward compatibility) but normalise every known field.
  return {
    ...raw,
    name,
    level: intIn(raw.level, 1, 9999, base.level),
    xp: intIn(raw.xp, 0, 1e12, base.xp),
    credits: intIn(raw.credits, 0, 1e12, base.credits),
    matches: intIn(raw.matches, 0, 1e9, base.matches),
    wins: intIn(raw.wins, 0, 1e9, base.wins),
    kills: intIn(raw.kills, 0, 1e9, base.kills),
    deaths: intIn(raw.deaths, 0, 1e9, base.deaths),
    assists: intIn(raw.assists, 0, 1e9, base.assists),
    objectiveScore: intIn(raw.objectiveScore, 0, 1e12, base.objectiveScore),
    magnetOps: intIn(raw.magnetOps, 0, 1e9, base.magnetOps),
    primaryColor: colorOr(raw.primaryColor, base.primaryColor),
    secondaryColor: colorOr(raw.secondaryColor, base.secondaryColor),
    emblem: intIn(raw.emblem, 0, 9999, base.emblem),
    unlocked,
    unseen,
  } as Profile;
};

const sanitizeLoadout = (raw: unknown): Loadout => {
  if (!isRecord(raw)) throw new SaveValidationError('loadout must be an object');
  const base = defaultLoadout();
  // WEAPON OVERHAUL 2.0: legacy chassis ids migrate onto the new MAIN/SUB
  // equipment ids so old saves keep working.
  const primary = migrateMainId(typeof raw.primary === 'string' ? raw.primary : base.primary);
  // SUB is a second normal weapon: keep MAIN equipment ids as-is, only
  // legacy gadget/chassis ids go through migrateSubId.
  const secRaw = typeof raw.secondary === 'string' ? raw.secondary : base.secondary;
  const secondary = isMainId(secRaw) ? secRaw : migrateSubId(secRaw);
  const ability: AbilityId = ABILITIES[raw.ability as AbilityId] ? (raw.ability as AbilityId) : base.ability;
  // BATTLE EVOLUTION migration: legacy chassis picks map onto arsenal items.
  const mainItem = typeof raw.mainItem === 'string' && arsenalItem(raw.mainItem)
    ? raw.mainItem
    : arsenalItemForChassis(primary);
  const subItem = typeof raw.subItem === 'string' && arsenalItem(raw.subItem)
    ? raw.subItem
    : ARSENAL.find((i) => arsenalEquipId(i) === secondary)?.id ?? arsenalItemForChassis(secondary);
  return {
    ...raw, primary, secondary, ability,
    mainItem, subItem,
    mainSkin: typeof raw.mainSkin === 'string' ? raw.mainSkin : undefined,
    subSkin: typeof raw.subSkin === 'string' ? raw.subSkin : undefined,
    subGear: typeof raw.subGear === 'string' && isSubId(raw.subGear) ? raw.subGear : undefined,
  } as Loadout;
};

const sanitizePresets = (raw: unknown): LoadoutPreset[] => {
  if (raw == null) return [];
  if (!Array.isArray(raw)) throw new SaveValidationError('presets must be an array');
  const out: LoadoutPreset[] = [];
  const seen = new Set<string>();
  for (const item of raw.slice(0, MAX_LOADOUT_PRESETS)) {
    if (!isRecord(item)) continue;
    const id = typeof item.id === 'string' && item.id ? item.id.slice(0, 80) : `preset-${out.length + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const name = typeof item.name === 'string' && item.name.trim()
      ? item.name.replace(/[ -]/g, '').trim().slice(0, 24)
      : `PRESET ${String(out.length + 1).padStart(2, '0')}`;
    const ability: AbilityId = ABILITIES[item.ability as AbilityId] ? (item.ability as AbilityId) : 'overload';
    out.push({
      id,
      name,
      assault: typeof item.assault === 'string' ? item.assault.slice(0, 80) : '',
      tactical: typeof item.tactical === 'string' ? item.tactical.slice(0, 80) : '',
      ability,
    });
  }
  return out;
};

const sanitizeLobby = (raw: unknown): LobbyMemory => {
  if (!isRecord(raw)) throw new SaveValidationError('lobby must be an object');
  const base = defaultLobbyMemory();
  const out: LobbyMemory = {
    mode: MODES[raw.mode as ModeId] ? (raw.mode as ModeId) : base.mode,
    map: MAPS[raw.map as MapId] ? (raw.map as MapId) : base.map,
    diff: DIFFICULTY_INFO[raw.diff as Difficulty] ? (raw.diff as Difficulty) : base.diff,
  };
  if (typeof raw.serverUrlDraft === 'string') out.serverUrlDraft = raw.serverUrlDraft.slice(0, 200);
  if (typeof raw.createPublic === 'boolean') out.createPublic = raw.createPublic;
  if (typeof raw.createFillBots === 'boolean') out.createFillBots = raw.createFillBots;
  return out;
};

const CORE_SCHEMAS: SliceSchema<unknown>[] = [
  {
    key: 'profile',
    storageKey: STORAGE_KEYS.profile,
    version: 2,
    defaults: defaultProfile,
    // v1 → v2: schema version marker only; the sanitizer repairs missing/extra fields.
    migrations: { 1: (raw) => ({ ...raw }) },
    sanitize: sanitizeProfile as (raw: unknown) => unknown,
  },
  {
    key: 'loadout',
    storageKey: STORAGE_KEYS.loadout,
    version: 2,
    defaults: defaultLoadout,
    migrations: { 1: (raw) => ({ ...raw }) },
    sanitize: sanitizeLoadout as (raw: unknown) => unknown,
  },
  {
    key: 'settings',
    storageKey: STORAGE_KEYS.settings,
    version: 2,
    defaults: defaultSettings,
    migrations: { 1: (raw) => ({ ...raw }) },
    sanitize: sanitizeSettings as (raw: unknown) => unknown,
  },
  {
    key: 'presets',
    storageKey: 'mb_presets_v1',
    version: 1,
    defaults: defaultPresets,
    sanitize: sanitizePresets as (raw: unknown) => unknown,
  },
  {
    key: 'lobby',
    storageKey: LOBBY_STORAGE_KEY,
    version: 2,
    defaults: defaultLobbyMemory,
    migrations: { 1: (raw) => ({ ...raw }) },
    sanitize: sanitizeLobby as (raw: unknown) => unknown,
  },
  {
    key: 'armory',
    storageKey: 'mb_armory_v1',
    version: 1,
    defaults: defaultArmoryState,
    migrations: { 0: (raw) => raw },
    sanitize: sanitizeArmoryState as (raw: unknown) => unknown,
  },
  {
    key: 'progression',
    storageKey: 'mb_progression_v1',
    version: 1,
    defaults: defaultProgressionState,
    migrations: { 0: (raw) => raw },
    sanitize: sanitizeProgressionState as (raw: unknown) => unknown,
  },
  {
    // ZERO CURRENT campaign progress — independent slice, never touches arena saves.
    key: 'story',
    storageKey: 'mb_story_v1',
    version: 1,
    defaults: defaultStoryProgress,
    migrations: { 0: (raw) => raw },
    sanitize: sanitizeStoryProgress as (raw: unknown) => unknown,
  },
  {
    // WILDSHIFT open-world progress — VAELORA discoveries, rifts, shards.
    key: 'wildshift',
    storageKey: 'mb_wildshift_v1',
    version: 1,
    defaults: defaultWildshiftProgress,
    migrations: { 0: (raw) => raw },
    sanitize: sanitizeWildshiftProgress as (raw: unknown) => unknown,
  },
  {
    // ZERO CURRENT trophies — unlocked achievement ids only.
    key: 'achievements',
    storageKey: 'mb_achievements_v1',
    version: 1,
    defaults: defaultAchievementsState,
    migrations: { 0: (raw) => raw },
    sanitize: sanitizeAchievementsState as (raw: unknown) => unknown,
  },
  {
    // Legacy value is a raw URL string (not JSON); accept a quoted/object form too.
    key: 'onlineUrl',
    storageKey: 'mb_online_url_v1',
    version: 2,
    defaults: () => '',
    sanitize: (raw) => (typeof raw === 'string' ? raw.trim().slice(0, 300) : ''),
    decode: (raw) => {
      const text = raw.trim();
      if (!text) return '';
      if (text.startsWith('"') || text.startsWith('{')) {
        try {
          const parsed = JSON.parse(text) as unknown;
          if (typeof parsed === 'string') return parsed;
          if (isRecord(parsed) && typeof parsed.url === 'string') return parsed.url;
        } catch {
          /* not JSON — treat as a plain URL */
        }
      }
      return raw;
    },
    encode: (clean) => (typeof clean === 'string' ? clean : ''),
  },
];

// ---- engine -----------------------------------------------------------------

export class SaveSystem {
  lastError: string | null = null;
  readonly backupPrefix = SAVE_BACKUP_PREFIX;
  private slices = new Map<string, SliceSchema<unknown>>();
  private schemaVersion = SAVE_SCHEMA;

  constructor() {
    for (const s of CORE_SCHEMAS) this.register(s);
    this.recoverPending();
  }

  register<T>(schema: SliceSchema<T>): void {
    this.slices.set(schema.key, schema as SliceSchema<unknown>);
  }

  hasSlice(key: string): boolean {
    return this.slices.has(key);
  }

  sliceKeys(): string[] {
    return [...this.slices.keys()];
  }

  backupKey(storageKey: string): string {
    return SAVE_BACKUP_PREFIX + storageKey;
  }

  private schema(key: string): SliceSchema<unknown> {
    const s = this.slices.get(key);
    if (!s) throw new SaveValidationError(`UNKNOWN_SLICE:${key}`);
    return s;
  }

  private serialize(schema: SliceSchema<unknown>, clean: unknown): string {
    if (schema.encode) return schema.encode(clean);
    if (isRecord(clean)) return JSON.stringify({ ...clean, __v: schema.version });
    return JSON.stringify(clean);
  }

  private parseRaw(schema: SliceSchema<unknown>, raw: string): unknown {
    return schema.decode ? schema.decode(raw) : (JSON.parse(raw) as unknown);
  }

  private runMigrations(
    schema: SliceSchema<unknown>,
    parsed: Record<string, unknown>,
  ): { value: Record<string, unknown>; migrated: boolean; from: number } {
    const from = typeof parsed.__v === 'number' && Number.isFinite(parsed.__v) ? Math.floor(parsed.__v) : 1;
    let cur = parsed;
    let changed = from !== schema.version;
    let v = Math.max(1, Math.min(from, schema.version));
    while (v < schema.version) {
      const fn = schema.migrations?.[v];
      if (fn) {
        cur = fn(cur);
        changed = true;
      }
      v++;
    }
    return { value: cur, migrated: changed, from };
  }

  private finalize(schema: SliceSchema<unknown>, parsed: unknown): { clean: unknown; changed: boolean } {
    if (isRecord(parsed)) {
      const { value, migrated } = this.runMigrations(schema, parsed);
      const clean = schema.sanitize(value);
      return { clean, changed: migrated || typeof parsed.__v !== 'number' || parsed.__v !== schema.version };
    }
    // Custom raw slices (e.g. a plain URL string) are already in their canonical format;
    // other slices that decoded to a non-object value are repaired to defaults + rewritten.
    const clean = schema.sanitize(parsed);
    return { clean, changed: !schema.encode };
  }

  /** Read a slice; migrates legacy data, repairs missing fields, falls back to backup. */
  read<T>(key: string): T {
    const schema = this.schema(key);
    const primaryRaw = lsGet(schema.storageKey);
    if (primaryRaw != null) {
      try {
        const parsed = this.parseRaw(schema, primaryRaw);
        const { clean, changed } = this.finalize(schema, parsed);
        if (changed) this.persistRepaired(schema, primaryRaw, clean);
        return clean as T;
      } catch {
        /* corrupt primary → try backup below */
      }
    }
    const bakKey = this.backupKey(schema.storageKey);
    const bakRaw = lsGet(bakKey);
    if (bakRaw != null) {
      try {
        const parsed = this.parseRaw(schema, bakRaw);
        const { clean } = this.finalize(schema, parsed);
        // Restore the backup as primary (keep the backup intact until the next save).
        if (!lsSet(schema.storageKey, this.serialize(schema, clean))) {
          this.lastError = `復旧データの保存に失敗しました (${schema.key})`;
        }
        return clean as T;
      } catch {
        /* backup corrupt too → defaults */
      }
    }
    if (primaryRaw != null && primaryRaw.length <= 60000) {
      // Quarantine corrupt data instead of silently destroying it.
      lsSet(`${schema.storageKey}_corrupt`, primaryRaw);
    }
    return schema.defaults() as T;
  }

  private persistRepaired(schema: SliceSchema<unknown>, originalRaw: string, clean: unknown): void {
    const bakKey = this.backupKey(schema.storageKey);
    const prevBak = lsGet(bakKey);
    const raw = this.serialize(schema, clean);
    if (!lsSet(bakKey, originalRaw) || lsGet(bakKey) !== originalRaw) {
      lsSet(bakKey, prevBak ?? originalRaw);
    }
    if (!lsSet(schema.storageKey, raw) || lsGet(schema.storageKey) !== raw) {
      // Roll back to the original legacy value; it is still readable next time.
      if (prevBak == null) lsRemove(bakKey);
      else lsSet(bakKey, prevBak);
      this.lastError = `保存データの移行に失敗しました (${schema.key})`;
      return;
    }
    this.bumpMeta([schema.key]);
  }

  /** Write one slice: sanitize → backup previous → write → verify → rollback on failure. */
  write(key: string, value: unknown): boolean {
    let schema: SliceSchema<unknown>;
    let after: string;
    try {
      schema = this.schema(key);
      const clean = schema.sanitize(value);
      after = this.serialize(schema, clean);
    } catch (err) {
      this.lastError = `保存データが不正です (${key}): ${err instanceof Error ? err.message : String(err)}`;
      return false;
    }
    const before = lsGet(schema.storageKey);
    if (before === after) return true;
    const bakKey = this.backupKey(schema.storageKey);
    const bakBefore = lsGet(bakKey);
    try {
      if (before != null) {
        if (!lsSet(bakKey, before) || lsGet(bakKey) !== before) throw new Error('backup failed');
      }
      if (!lsSet(schema.storageKey, after) || lsGet(schema.storageKey) !== after) throw new Error('write failed');
    } catch (err) {
      this.restoreRaw(schema.storageKey, before);
      this.restoreRaw(bakKey, bakBefore);
      this.lastError = `保存に失敗しました (${key}): ${err instanceof Error ? err.message : String(err)}`;
      return false;
    }
    this.lastError = null;
    this.bumpMeta([key]);
    return true;
  }

  private restoreRaw(key: string, raw: string | null): void {
    if (raw == null) lsRemove(key);
    else lsSet(key, raw);
  }

  // ---- idempotent journal ---------------------------------------------------

  private readJournal(): OpRecord[] {
    const raw = lsGet(SAVE_OPLOG_KEY);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (o): o is OpRecord =>
          isRecord(o) && typeof o.id === 'string' && typeof o.at === 'number' && Array.isArray(o.keys),
      );
    } catch {
      return [];
    }
  }

  journal(): OpRecord[] {
    return this.readJournal();
  }

  hasOp(opId: string): boolean {
    if (!opId) return false;
    return this.readJournal().some((o) => o.id === opId);
  }

  private recordOp(opId: string, keys: string[]): boolean {
    const ops = this.readJournal().filter((o) => o.id !== opId);
    ops.push({ id: opId, at: Date.now(), keys });
    while (ops.length > MAX_JOURNAL) ops.shift();
    const raw = JSON.stringify(ops);
    return lsSet(SAVE_OPLOG_KEY, raw) && lsGet(SAVE_OPLOG_KEY) === raw;
  }

  /** Finish or roll back a transaction that was interrupted by a tab crash / reload. */
  private recoverPending(): void {
    const raw = lsGet(SAVE_PENDING_KEY);
    if (!raw) return;
    try {
      const pending = JSON.parse(raw) as PendingTxn;
      if (!isRecord(pending) || !Array.isArray(pending.entries)) throw new Error('bad pending');
      if (pending.opId && this.hasOp(pending.opId)) {
        // Everything was already committed; only the cleanup was interrupted.
        lsRemove(SAVE_PENDING_KEY);
        return;
      }
      for (const e of pending.entries) {
        if (!e || typeof e.key !== 'string') continue;
        if (e.before == null) lsRemove(e.key);
        else lsSet(e.key, e.before);
      }
    } catch {
      /* malformed pending marker: nothing we can safely restore */
    }
    lsRemove(SAVE_PENDING_KEY);
  }

  /**
   * Atomically apply several slices. If any write/verify fails, every slice is
   * rolled back. Replaying an already-applied opId is a no-op.
   */
  commit(req: CommitRequest): CommitResult {
    const opId = typeof req.opId === 'string' ? req.opId.trim().slice(0, MAX_OP_ID) : '';
    if (opId && this.hasOp(opId)) return { ok: true, duplicate: true, applied: [] };
    const sliceKeys = Object.keys(req.writes ?? {});
    if (!sliceKeys.length) return { ok: false, duplicate: false, error: 'NO_WRITES' };

    const entries: PendingTxn['entries'] = [];
    const touched: string[] = [];
    try {
      for (const logical of sliceKeys) {
        const schema = this.schema(logical);
        const clean = schema.sanitize(req.writes[logical]);
        const after = this.serialize(schema, clean);
        const before = lsGet(schema.storageKey);
        if (before !== after) {
          entries.push({ key: schema.storageKey, before, after });
          touched.push(logical);
        }
      }
    } catch (err) {
      this.lastError = `保存内容が不正です: ${err instanceof Error ? err.message : String(err)}`;
      return { ok: false, duplicate: false, error: this.lastError };
    }

    if (!entries.length) {
      if (opId && !this.recordOp(opId, [])) {
        this.lastError = '保存履歴の書き込みに失敗しました';
        return { ok: false, duplicate: false, error: this.lastError };
      }
      this.lastError = null;
      return { ok: true, duplicate: false, applied: [] };
    }

    const pendingRaw = JSON.stringify({ opId, at: Date.now(), entries } satisfies PendingTxn);
    const bakSnapshots = entries.map((e) => {
      const bakKey = this.backupKey(e.key);
      return { key: bakKey, before: lsGet(bakKey) };
    });

    const rollback = (): void => {
      for (const e of entries) this.restoreRaw(e.key, e.before);
      for (const b of bakSnapshots) this.restoreRaw(b.key, b.before);
      lsRemove(SAVE_PENDING_KEY);
    };

    try {
      // Stage the full redo/undo record first. If storage is full, abort BEFORE touching any real slice.
      if (!lsSet(SAVE_PENDING_KEY, pendingRaw) || lsGet(SAVE_PENDING_KEY) !== pendingRaw) {
        throw new Error('staging failed (storage full?)');
      }
      for (const e of entries) {
        if (e.before != null) {
          const bakKey = this.backupKey(e.key);
          if (!lsSet(bakKey, e.before) || lsGet(bakKey) !== e.before) throw new Error(`backup failed: ${e.key}`);
        }
        if (!lsSet(e.key, e.after) || lsGet(e.key) !== e.after) throw new Error(`write failed: ${e.key}`);
      }
      // The journal entry is written while the pending marker still exists, so a crash
      // before this point is rolled back on next boot and a crash after it is finalized.
      if (opId && !this.recordOp(opId, touched)) throw new Error('journal write failed');
    } catch (err) {
      rollback();
      this.lastError = `保存処理に失敗したため変更を取り消しました: ${err instanceof Error ? err.message : String(err)}`;
      return { ok: false, duplicate: false, error: this.lastError };
    }
    lsRemove(SAVE_PENDING_KEY);
    this.lastError = null;
    this.bumpMeta(touched);
    return { ok: true, duplicate: false, applied: touched };
  }

  clearJournal(): void {
    lsRemove(SAVE_OPLOG_KEY);
  }

  private bumpMeta(keys: string[]): void {
    const meta = this.meta();
    meta.revision += 1;
    meta.updatedAt = Date.now();
    for (const k of keys) {
      const s = this.slices.get(k);
      if (s) meta.slices[k] = s.version;
    }
    lsSet(SAVE_META_KEY, JSON.stringify(meta));
  }

  meta(): SaveMeta {
    const fallback: SaveMeta = { schema: this.schemaVersion, revision: 0, updatedAt: 0, slices: {} };
    const raw = lsGet(SAVE_META_KEY);
    if (!raw) return fallback;
    try {
      const parsed = JSON.parse(raw) as Partial<SaveMeta>;
      if (!isRecord(parsed)) return fallback;
      return {
        schema: intIn(parsed.schema, 1, 9999, this.schemaVersion),
        revision: intIn(parsed.revision, 0, 1e12, 0),
        updatedAt: intIn(parsed.updatedAt, 0, 1e15, 0),
        slices: isRecord(parsed.slices) ? (parsed.slices as Record<string, number>) : {},
      };
    } catch {
      return fallback;
    }
  }

  // ---- typed convenience wrappers -----------------------------------------

  readProfile(): Profile {
    return this.read<Profile>('profile');
  }

  writeProfile(p: Profile): boolean {
    return this.write('profile', p);
  }

  readLoadout(): Loadout {
    return this.read<Loadout>('loadout');
  }

  writeLoadout(l: Loadout): boolean {
    return this.write('loadout', l);
  }

  readSettings(): Settings {
    return this.read<Settings>('settings');
  }

  writeSettings(s: Settings): boolean {
    return this.write('settings', s);
  }

  readPresets(): LoadoutPreset[] {
    return this.read<LoadoutPreset[]>('presets');
  }

  writePresets(p: LoadoutPreset[]): boolean {
    return this.write('presets', p);
  }

  readLobby(): LobbyMemory {
    return this.read<LobbyMemory>('lobby');
  }

  writeLobby(m: LobbyMemory): boolean {
    return this.write('lobby', m);
  }

  readArmory(): ArmoryState {
    return this.read<ArmoryState>('armory');
  }

  writeArmory(a: ArmoryState): boolean {
    return this.write('armory', a);
  }

  readStory(): StoryProgress {
    return this.read<StoryProgress>('story');
  }

  writeStory(s: StoryProgress): boolean {
    return this.write('story', s);
  }

  readWildshift(): WildshiftProgress {
    return this.read<WildshiftProgress>('wildshift');
  }

  writeWildshift(w: WildshiftProgress): boolean {
    return this.write('wildshift', w);
  }

  readAchievements(): AchievementsState {
    return this.read<AchievementsState>('achievements');
  }

  writeAchievements(a: AchievementsState): boolean {
    return this.write('achievements', a);
  }

  readOnlineUrl(): string {
    return this.read<string>('onlineUrl');
  }

  writeOnlineUrl(url: string): boolean {
    return this.write('onlineUrl', url);
  }
}

/** Shared application-wide save system. */
export const saveSystem = new SaveSystem();

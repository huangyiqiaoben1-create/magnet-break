// ---------------------------------------------------------------------------
// MAGNET BREAK — long-term progression (OPERATOR CONTRACTS / WEAPON MASTERY / CODEX)
//
// Shared, serializable state + pure contract logic. Persisted through
// SaveSystem as the 'progression' slice (versioned + sanitized).
// ---------------------------------------------------------------------------

import { ARMORY_CATEGORIES, type MatKind, type GemKind, type RarityId } from './armory';
import { MODE_ORDER, WEAPON_ORDER } from './gameData';
import { migrateEquipId } from './weapons';
import type { WeaponId } from './types';

// ---- state -----------------------------------------------------------------

export interface MasteryEntry {
  /** Finished matches where this chassis weapon was equipped. */
  uses: number;
  /** Local shots fired with this weapon. */
  shots: number;
  /** Local kills credited to this weapon (last-weapon attribution). */
  kills: number;
  lastAt: number;
}

export interface ProgressionState {
  /** categoryId -> first-discovered timestamp (owned weapon or forged). */
  codex: Record<string, number>;
  /** chassis WeaponId -> mastery counters. */
  mastery: Record<string, MasteryEntry>;
  /** chassis WeaponIds the player has used in at least one finished match. */
  weaponsUsed: string[];
  /** ModeIds the player has won at least once. */
  modesWon: string[];
  /** 'YYYY-MM-DD' / 'YYYY-Www' of the currently tracked contract period. */
  contractDay: string;
  contractWeek: string;
  /** contractId -> progress value for the current period. */
  contractProgress: Record<string, number>;
  /** 'periodKey:contractId' entries already claimed. */
  contractClaimed: string[];
}

export const defaultProgressionState = (): ProgressionState => ({
  codex: {},
  mastery: {},
  weaponsUsed: [],
  modesWon: [],
  contractDay: '',
  contractWeek: '',
  contractProgress: {},
  contractClaimed: [],
});

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const clampNum = (v: unknown, max: number): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(0, Math.round(n))) : 0;
};

export function sanitizeProgressionState(raw: unknown): ProgressionState {
  const base = defaultProgressionState();
  if (!isRecord(raw)) return base;

  const codex: Record<string, number> = {};
  if (isRecord(raw.codex)) {
    for (const [k, v] of Object.entries(raw.codex).slice(0, 400)) {
      if (typeof k !== 'string' || k.length > 80) continue;
      codex[k] = clampNum(v, 4e12);
    }
  }

  const mastery: Record<string, MasteryEntry> = {};
  if (isRecord(raw.mastery)) {
    for (const [k, v] of Object.entries(raw.mastery).slice(0, 64)) {
      // WEAPON OVERHAUL 2.0: legacy chassis ids migrate onto the new equipment ids.
      const mk = migrateEquipId(k);
      if (!WEAPON_ORDER.includes(mk as WeaponId) || !isRecord(v)) continue;
      const prev = mastery[mk];
      mastery[mk] = prev
        ? {
            uses: prev.uses + clampNum(v.uses, 1e6),
            shots: prev.shots + clampNum(v.shots, 1e9),
            kills: prev.kills + clampNum(v.kills, 1e8),
            lastAt: Math.max(prev.lastAt, clampNum(v.lastAt, 4e12)),
          }
        : {
            uses: clampNum(v.uses, 1e6),
            shots: clampNum(v.shots, 1e9),
            kills: clampNum(v.kills, 1e8),
            lastAt: clampNum(v.lastAt, 4e12),
          };
    }
  }

  const strList = (v: unknown, valid: readonly string[], max: number): string[] => {
    if (!Array.isArray(v)) return [];
    const out: string[] = [];
    for (const item of v) {
      if (typeof item === 'string' && valid.includes(item) && !out.includes(item)) out.push(item);
      if (out.length >= max) break;
    }
    return out;
  };

  const contractProgress: Record<string, number> = {};
  if (isRecord(raw.contractProgress)) {
    for (const [k, v] of Object.entries(raw.contractProgress).slice(0, 200)) {
      if (typeof k !== 'string' || k.length > 80) continue;
      contractProgress[k] = clampNum(v, 1e9);
    }
  }

  const contractClaimed: string[] = [];
  if (Array.isArray(raw.contractClaimed)) {
    for (const item of raw.contractClaimed.slice(0, 400)) {
      if (typeof item === 'string' && item.length <= 120 && !contractClaimed.includes(item)) contractClaimed.push(item);
    }
  }

  return {
    codex,
    mastery,
    weaponsUsed: strList(
      Array.isArray(raw.weaponsUsed) ? raw.weaponsUsed.map((w) => (typeof w === 'string' ? migrateEquipId(w) : w)) : raw.weaponsUsed,
      WEAPON_ORDER,
      WEAPON_ORDER.length,
    ),
    modesWon: strList(raw.modesWon, MODE_ORDER, MODE_ORDER.length),
    contractDay: typeof raw.contractDay === 'string' ? raw.contractDay.slice(0, 20) : '',
    contractWeek: typeof raw.contractWeek === 'string' ? raw.contractWeek.slice(0, 20) : '',
    contractProgress,
    contractClaimed,
  };
}

// ---- contracts ---------------------------------------------------------------

export type ContractMetric =
  | 'matches'
  | 'wins'
  | 'kills'
  | 'assists'
  | 'magnetOps'
  | 'objective'
  | 'distinctWeapons'
  | 'distinctModes';

export interface ContractReward {
  credits?: number;
  tuningChips?: number;
  materials?: { kind: MatKind; rarity: RarityId; count: number }[];
  gem?: { kind: GemKind; count: number };
}

export interface ContractDef {
  id: string;
  period: 'daily' | 'weekly';
  metric: ContractMetric;
  target: number;
  reward: ContractReward;
}

const R = (credits: number, tuningChips = 0, materials?: ContractReward['materials'], gem?: ContractReward['gem']): ContractReward => ({
  credits, tuningChips, materials, gem,
});

export const DAILY_CONTRACT_POOL: ContractDef[] = [
  { id: 'd-matches3', period: 'daily', metric: 'matches', target: 3, reward: R(300, 1) },
  { id: 'd-matches5', period: 'daily', metric: 'matches', target: 5, reward: R(500, 2) },
  { id: 'd-win1', period: 'daily', metric: 'wins', target: 1, reward: R(350, 1) },
  { id: 'd-win2', period: 'daily', metric: 'wins', target: 2, reward: R(600, 2) },
  { id: 'd-kills8', period: 'daily', metric: 'kills', target: 8, reward: R(400, 1) },
  { id: 'd-kills15', period: 'daily', metric: 'kills', target: 15, reward: R(700, 2) },
  { id: 'd-assist5', period: 'daily', metric: 'assists', target: 5, reward: R(300, 1) },
  { id: 'd-magnet10', period: 'daily', metric: 'magnetOps', target: 10, reward: R(250, 1, [{ kind: 'core', rarity: 'uncommon', count: 1 }]) },
  { id: 'd-magnet25', period: 'daily', metric: 'magnetOps', target: 25, reward: R(450, 2, [{ kind: 'core', rarity: 'rare', count: 1 }]) },
  { id: 'd-objective30', period: 'daily', metric: 'objective', target: 30, reward: R(350, 1) },
  { id: 'd-weapon2', period: 'daily', metric: 'distinctWeapons', target: 2, reward: R(400, 1, undefined, { kind: 'flux', count: 1 }) },
];

export const WEEKLY_CONTRACT_POOL: ContractDef[] = [
  { id: 'w-matches15', period: 'weekly', metric: 'matches', target: 15, reward: R(1500, 4) },
  { id: 'w-win8', period: 'weekly', metric: 'wins', target: 8, reward: R(2000, 5) },
  { id: 'w-kills60', period: 'weekly', metric: 'kills', target: 60, reward: R(1800, 4, [{ kind: 'driver', rarity: 'rare', count: 2 }]) },
  { id: 'w-magnet100', period: 'weekly', metric: 'magnetOps', target: 100, reward: R(1600, 4, [{ kind: 'core', rarity: 'epic', count: 1 }]) },
  { id: 'w-objective200', period: 'weekly', metric: 'objective', target: 200, reward: R(1700, 5) },
  { id: 'w-weapon4', period: 'weekly', metric: 'distinctWeapons', target: 4, reward: R(2200, 6, undefined, { kind: 'flux', count: 2 }) },
  { id: 'w-modes3', period: 'weekly', metric: 'distinctModes', target: 3, reward: R(2000, 5, [{ kind: 'frame', rarity: 'rare', count: 2 }]) },
  { id: 'w-assist30', period: 'weekly', metric: 'assists', target: 30, reward: R(1400, 4) },
];

const CONTRACT_BY_ID = new Map<string, ContractDef>(
  [...DAILY_CONTRACT_POOL, ...WEEKLY_CONTRACT_POOL].map((c) => [c.id, c]),
);

export const contractById = (id: string): ContractDef | undefined => CONTRACT_BY_ID.get(id);

// ---- period keys + deterministic rotation -------------------------------------

const pad = (n: number): string => String(n).padStart(2, '0');

export function dayKey(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** ISO-ish week key: year + week number. */
export function weekKey(d: Date = new Date()): string {
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${pad(week)}`;
}

/** Deterministic pick of `count` contracts from a pool, rotated by period. */
function pickForPeriod(pool: ContractDef[], periodKey: string, count: number): ContractDef[] {
  // FNV-1a hash of the period key → stable rotation index.
  let h = 0x811c9dc5;
  for (let i = 0; i < periodKey.length; i++) {
    h ^= periodKey.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  const start = (h >>> 0) % pool.length;
  const out: ContractDef[] = [];
  for (let i = 0; i < pool.length && out.length < count; i++) {
    out.push(pool[(start + i) % pool.length]);
  }
  return out;
}

export function dailyContracts(now: Date = new Date()): ContractDef[] {
  return pickForPeriod(DAILY_CONTRACT_POOL, `D${dayKey(now)}`, 3);
}

export function weeklyContracts(now: Date = new Date()): ContractDef[] {
  return pickForPeriod(WEEKLY_CONTRACT_POOL, `W${weekKey(now)}`, 3);
}

export function activeContracts(now: Date = new Date()): ContractDef[] {
  return [...dailyContracts(now), ...weeklyContracts(now)];
}

/** Progress key prefix used in contractClaimed ('day:2025-01-01:d-win1'). */
export const claimKey = (period: 'daily' | 'weekly', id: string, now: Date = new Date()): string =>
  `${period === 'daily' ? dayKey(now) : weekKey(now)}:${id}`;

// ---- codex ---------------------------------------------------------------------

export interface CodexEntry {
  categoryId: string;
  name: string;
  jp: string;
  desc: string;
  role: string;
  base: WeaponId;
  slot: 'assault' | 'tactical';
  variants: number;
  discovered: boolean;
  discoveredAt: number;
}

/** Compute the codex view: a category is discovered once the player owns a weapon of it. */
export function codexEntries(ownedCategoryIds: ReadonlySet<string>, seen: Record<string, number>): CodexEntry[] {
  return ARMORY_CATEGORIES.map((c) => {
    const owned = ownedCategoryIds.has(c.id);
    const at = seen[c.id] ?? 0;
    const discovered = owned || at > 0;
    return {
      categoryId: c.id,
      name: c.name,
      jp: c.jp,
      desc: c.desc,
      role: c.role,
      base: c.base,
      slot: c.slot,
      variants: c.variants.length,
      discovered,
      discoveredAt: at,
    };
  });
}

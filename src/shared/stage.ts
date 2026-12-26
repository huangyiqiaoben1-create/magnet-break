// ---------------------------------------------------------------------------
// MAGNET BREAK — STAGE CREATOR: shared data structures
//
// A CustomStageDefinition is pure structured data (prefab ids + transforms +
// parameters). No code, no URLs — safe to ship over the network and to store.
// CustomMapBuilder turns it into the same MapBuildResult the official maps
// produce, so every match mode works unchanged.
// ---------------------------------------------------------------------------

import type { MapHazard, Team } from './types';

/** Hard cap on user-placed objects per stage (spec SECTION 08). */
export const MAX_STAGE_PARTS = 250;
/** Schema version for forward compatibility. */
export const STAGE_SCHEMA_VERSION = 1;
/** Serialized stage must stay well under the 256 KiB online message cap. */
export const MAX_STAGE_BYTES = 160 * 1024;

export type StageCategory =
  | 'structures'
  | 'cover'
  | 'magnetic'
  | 'gimmicks'
  | 'movement'
  | 'hazards'
  | 'objectives'
  | 'spawns'
  | 'decor';

export const STAGE_CATEGORIES: { id: StageCategory; label: string }[] = [
  { id: 'structures', label: 'STRUCTURES' },
  { id: 'cover', label: 'COVER' },
  { id: 'magnetic', label: 'MAGNETIC' },
  { id: 'gimmicks', label: 'GIMMICKS' },
  { id: 'movement', label: 'MOVEMENT' },
  { id: 'hazards', label: 'HAZARDS' },
  { id: 'objectives', label: 'OBJECTIVES' },
  { id: 'spawns', label: 'SPAWN & REVIVAL' },
  { id: 'decor', label: 'DECOR' },
];

/** One placed object. `pos` is the prefab origin in world units; `rotY` yaw;
 *  `scale` is [x, y, z] (uniform when all equal). `params` carries prefab-
 *  specific gameplay values (hazard amount, rail length, team, …). */
export interface CustomStagePlacement {
  /** Stable id inside the stage (nanoid-ish, unique per stage). */
  id: string;
  prefab: string;
  pos: [number, number, number];
  rotY: number;
  scale: [number, number, number];
  /** Optional colour override (hex int). */
  color?: number;
  /** Prefab-specific parameters (validated per prefab). */
  params?: Record<string, number | string | boolean>;
  locked?: boolean;
  hidden?: boolean;
}

export type StageStatus = 'draft' | 'validated' | 'failed';

export interface StageValidationIssue {
  level: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  /** Optional placement id the issue refers to (camera-focus target). */
  placementId?: string;
  /** Optional world position to focus on. */
  at?: [number, number, number];
}

export interface StageValidationResult {
  status: StageStatus;
  checkedAt: number;
  issues: StageValidationIssue[];
}

export interface CustomStageDefinition {
  id: string;
  schemaVersion: number;
  name: string;
  description: string;
  author: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
  /** Playable bounds in world units (authoring space = world space, scale 1). */
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** Floor Y the bounds sit on (usually 0). */
  floorY: number;
  /** Accent colour used for sky/lighting (hex int). */
  accent: number;
  /** Optional sky/fog overrides (hex ints) — fall back to accent-derived tones. */
  skyTop?: number;
  skyBottom?: number;
  fogColor?: number;
  /** Optional theme preset id (uses official atmosphere). */
  theme?: string;
  /** Modes this stage supports (subset of OnlineModeId/ModeId). */
  modes: string[];
  placements: CustomStagePlacement[];
  validation?: StageValidationResult;
  /** JPEG data-url thumbnail (generated on save). */
  thumbnail?: string;
  /** FNV-1a checksum of canonical placements JSON. */
  checksum?: string;
}

// ---- helpers ----------------------------------------------------------------

let uidCounter = 0;
export const newPlacementId = (): string =>
  `p${Date.now().toString(36)}${(uidCounter++).toString(36)}${Math.floor(Math.random() * 46656).toString(36)}`;

export const newStageId = (): string =>
  `st${Date.now().toString(36)}${Math.floor(Math.random() * 46656).toString(36)}`;

/** Deterministic FNV-1a checksum over a JSON string. */
export function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** Canonical placements serialization (stable key order) for checksum. */
export function placementsChecksum(placements: CustomStagePlacement[]): string {
  const canon = placements.map((p) => ({
    id: p.id,
    prefab: p.prefab,
    pos: p.pos,
    rotY: Math.round(p.rotY * 1000) / 1000,
    scale: p.scale,
    color: p.color ?? null,
    params: p.params ?? null,
  }));
  canon.sort((a, b) => a.id.localeCompare(b.id));
  return fnv1a(JSON.stringify(canon));
}

// ---- validation ----------------------------------------------------------------

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isVec3 = (v: unknown): v is [number, number, number] =>
  Array.isArray(v) && v.length === 3 && v.every(isNum);

/** Deep-sanitize a placement list coming from storage / network. Returns null on garbage. */
export function sanitizePlacements(raw: unknown): CustomStagePlacement[] | null {
  if (!Array.isArray(raw)) return null;
  const out: CustomStagePlacement[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    if (typeof p.prefab !== 'string' || !p.prefab || p.prefab.length > 64) continue;
    if (typeof p.id !== 'string' || !p.id || seen.has(p.id)) continue;
    seen.add(p.id);
    const pos = isVec3(p.pos) ? ([...p.pos] as [number, number, number]) : ([0, 0, 0] as [number, number, number]);
    const rotY = isNum(p.rotY) ? p.rotY : 0;
    const scale = Array.isArray(p.scale) && p.scale.length === 3 && p.scale.every(isNum)
      ? ([...p.scale] as [number, number, number])
      : ([1, 1, 1] as [number, number, number]);
    const pl: CustomStagePlacement = {
      id: p.id,
      prefab: p.prefab,
      pos,
      rotY,
      scale: [clamp(scale[0], 0.05, 20), clamp(scale[1], 0.05, 20), clamp(scale[2], 0.05, 20)],
    };
    if (isNum(p.color) && p.color >= 0 && p.color <= 0xffffff) pl.color = Math.floor(p.color);
    if (p.params && typeof p.params === 'object' && !Array.isArray(p.params)) {
      const params: Record<string, number | string | boolean> = {};
      for (const [k, v] of Object.entries(p.params as Record<string, unknown>)) {
        if (k.length > 32) continue;
        if (typeof v === 'number' && Number.isFinite(v)) params[k] = v;
        else if (typeof v === 'string' && v.length <= 64) params[k] = v;
        else if (typeof v === 'boolean') params[k] = v;
      }
      if (Object.keys(params).length) pl.params = params;
    }
    if (p.locked === true) pl.locked = true;
    if (p.hidden === true) pl.hidden = true;
    out.push(pl);
  }
  return out.length <= MAX_STAGE_PARTS ? out : null;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Parse + validate a raw stage blob (from IndexedDB or network). */
export function parseStage(raw: unknown): CustomStageDefinition | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  if (typeof s.id !== 'string' || !s.id || s.id.length > 80) return null;
  if (s.schemaVersion !== STAGE_SCHEMA_VERSION) return null;
  const placements = sanitizePlacements(s.placements);
  if (!placements) return null;
  const bounds = s.bounds as Record<string, unknown> | undefined;
  const b = {
    minX: isNum(bounds?.minX) ? bounds.minX : -40,
    maxX: isNum(bounds?.maxX) ? bounds.maxX : 40,
    minZ: isNum(bounds?.minZ) ? bounds.minZ : -40,
    maxZ: isNum(bounds?.maxZ) ? bounds.maxZ : 40,
  };
  if (!(b.maxX > b.minX) || !(b.maxZ > b.minZ)) return null;
  if (b.maxX - b.minX > 400 || b.maxZ - b.minZ > 400) return null;
  const modes = Array.isArray(s.modes) ? s.modes.filter((m): m is string => typeof m === 'string').slice(0, 24) : [];
  const stage: CustomStageDefinition = {
    id: s.id,
    schemaVersion: STAGE_SCHEMA_VERSION,
    name: typeof s.name === 'string' ? s.name.slice(0, 60) : 'UNTITLED STAGE',
    description: typeof s.description === 'string' ? s.description.slice(0, 400) : '',
    author: typeof s.author === 'string' ? s.author.slice(0, 40) : 'UNKNOWN',
    createdAt: isNum(s.createdAt) ? s.createdAt : Date.now(),
    updatedAt: isNum(s.updatedAt) ? s.updatedAt : Date.now(),
    revision: isNum(s.revision) ? Math.floor(s.revision) : 1,
    bounds: b,
    floorY: isNum(s.floorY) ? s.floorY : 0,
    accent: isNum(s.accent) ? s.accent : 0x2fe6ff,
    modes,
    placements,
  };
  if (isNum(s.skyTop)) stage.skyTop = s.skyTop;
  if (isNum(s.skyBottom)) stage.skyBottom = s.skyBottom;
  if (isNum(s.fogColor)) stage.fogColor = s.fogColor;
  if (typeof s.theme === 'string' && s.theme.length <= 32) stage.theme = s.theme;
  if (typeof s.thumbnail === 'string' && s.thumbnail.startsWith('data:image/jpeg')) stage.thumbnail = s.thumbnail.slice(0, 400_000);
  if (typeof s.checksum === 'string') stage.checksum = s.checksum;
  return stage;
}

/** Rough byte size of a stage for network/storage budgeting. */
export function stageByteSize(stage: CustomStageDefinition): number {
  try {
    return JSON.stringify(stage).length;
  } catch {
    return MAX_STAGE_BYTES + 1;
  }
}

// Re-exported for prefab param typing convenience.
export type { MapHazard, Team };

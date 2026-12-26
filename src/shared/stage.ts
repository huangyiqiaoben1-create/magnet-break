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
/** Hard cap on continuous rail paths — each path counts as ~one part. */
export const MAX_RAIL_PATHS = 16;
/** Hard cap on control points per rail path. */
export const MAX_RAIL_POINTS = 64;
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
  /** Optional material overrides — metalness/roughness 0..1. Applied to a
   *  per-placement material clone; shared library materials stay untouched. */
  mat?: { metal?: number; rough?: number };
  /** Prefab-specific parameters (validated per prefab). */
  params?: Record<string, number | string | boolean>;
  locked?: boolean;
  hidden?: boolean;
  /** Optional collection name — editor-side grouping only, no gameplay effect. */
  collection?: string;
}

/** One control point of a rail path (world-space position of the rail line). */
export type RailPathPoint = [number, number, number];

/** A continuous spline rail course. Stored as control-point data only — the
 *  sampled runtime curve + visuals are rebuilt identically everywhere. */
export interface RailPathDef {
  id: string;
  /** User-facing label (optional). */
  name?: string;
  /** Ordered control points (>= 2). The rail line passes through each. */
  points: RailPathPoint[];
  /** Catmull-Rom tension: 1 = classic smooth, lower = tighter, >1 = looser. */
  tension?: number;
  /** Loop the path back to the start. */
  closed?: boolean;
  /** Ride speed in world units / second (default ~ PLAYER.railRideSpeed). */
  speed?: number;
  /** Ride the path end-to-start by default. */
  reverse?: boolean;
  /** Rail type id (see RAIL_TYPES) — affects visuals + speed multiplier. */
  railType?: string;
  /** Max banking angle in degrees (0 = no lean, default ~34). */
  bank?: number;
  /** Mark this path as a REVIVAL RAIL route: side 0=left/1=right,
   *  slot 0=upper/1=center/2=lower. Up to 3 paths per side become the
   *  energy-pipeline return routes (start = revival point, end = stage). */
  revival?: { side: 0 | 1; slot: 0 | 1 | 2 };
  /** Rail line colour override (hex int). */
  color?: number;
}

/** Rail path types — visuals AND a real speed multiplier (not cosmetic). */
export const RAIL_TYPES: { id: string; label: string; speedMul: number; color: number | null }[] = [
  { id: 'standard', label: 'STANDARD MAG RAIL', speedMul: 1.0, color: null },
  { id: 'highspeed', label: 'HIGH-SPEED MAG RAIL', speedMul: 1.35, color: 0x2fe6ff },
  { id: 'heavy', label: 'HEAVY DUTY RAIL', speedMul: 0.8, color: 0xffb347 },
  { id: 'suspended', label: 'SUSPENDED MAG RAIL', speedMul: 1.05, color: 0xb46bff },
  { id: 'energy', label: 'ENERGY RAIL', speedMul: 1.15, color: 0x4dffa8 },
  { id: 'guide', label: 'TRANSPARENT GUIDE RAIL', speedMul: 0.9, color: 0x9fe9ff },
  { id: 'industrial', label: 'INDUSTRIAL RAIL', speedMul: 0.95, color: 0x8a97a8 },
];
export const railTypeById = (id: string | undefined) =>
  RAIL_TYPES.find((t) => t.id === id) ?? RAIL_TYPES[0];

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
  /** Continuous spline rail courses (RAIL PATH BUILDER). Optional — old
   *  stages simply have none. */
  railPaths?: RailPathDef[];
  validation?: StageValidationResult;
  /** JPEG data-url thumbnail (generated on save). */
  thumbnail?: string;
  /** FNV-1a checksum of canonical placements JSON. */
  checksum?: string;
  /** COMMUNITY MAP NETWORK provenance: set when this stage was downloaded
   *  or remixed from a published community map. The original is never
   *  modified — this is attribution metadata only. */
  origin?: {
    mapId: string;
    code: string;
    author: string;
    title: string;
    version: number;
    downloadedAt: number;
    localModified: boolean;
  };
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
export function placementsChecksum(placements: CustomStagePlacement[], railPaths?: RailPathDef[]): string {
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
  const paths = (railPaths ?? []).map((r) => ({
    id: r.id,
    points: r.points.map((p) => p.map((v) => Math.round(v * 100) / 100)),
    tension: r.tension ?? null,
    closed: r.closed ?? null,
    speed: r.speed ?? null,
    reverse: r.reverse ?? null,
    color: r.color ?? null,
  }));
  paths.sort((a, b) => a.id.localeCompare(b.id));
  return fnv1a(JSON.stringify({ p: canon, r: paths }));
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
    const pm = p.mat as Record<string, unknown> | undefined;
    if (pm && typeof pm === 'object') {
      const mat: { metal?: number; rough?: number } = {};
      if (isNum(pm.metal)) mat.metal = clamp(pm.metal, 0, 1);
      if (isNum(pm.rough)) mat.rough = clamp(pm.rough, 0, 1);
      if (mat.metal !== undefined || mat.rough !== undefined) pl.mat = mat;
    }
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
    if (typeof p.collection === 'string' && p.collection) pl.collection = p.collection.slice(0, 40);
    out.push(pl);
  }
  return out.length <= MAX_STAGE_PARTS ? out : null;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Sanitize rail path data from storage/network. Returns [] on garbage. */
export function sanitizeRailPaths(raw: unknown): RailPathDef[] {
  if (!Array.isArray(raw)) return [];
  const out: RailPathDef[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (out.length >= MAX_RAIL_PATHS) break;
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== 'string' || !r.id || r.id.length > 80 || seen.has(r.id)) continue;
    if (!Array.isArray(r.points)) continue;
    const points: RailPathPoint[] = [];
    for (const pt of r.points) {
      if (points.length >= MAX_RAIL_POINTS) break;
      if (!Array.isArray(pt) || pt.length !== 3) continue;
      const v = pt as unknown[];
      if (!v.every(isNum)) continue;
      points.push([clamp(v[0] as number, -500, 500), clamp(v[1] as number, -80, 120), clamp(v[2] as number, -500, 500)]);
    }
    if (points.length < 2) continue;
    seen.add(r.id);
    const def: RailPathDef = { id: r.id, points };
    if (typeof r.name === 'string' && r.name) def.name = r.name.slice(0, 40);
    if (isNum(r.tension)) def.tension = clamp(r.tension, 0.2, 2.5);
    if (r.closed === true) def.closed = true;
    if (isNum(r.speed)) def.speed = clamp(r.speed, 6, 80);
    if (r.reverse === true) def.reverse = true;
    if (typeof r.railType === 'string' && r.railType.length <= 24) def.railType = r.railType;
    if (isNum(r.bank)) def.bank = clamp(r.bank, 0, 60);
    const rv = r.revival as Record<string, unknown> | undefined;
    if (rv && typeof rv === 'object') {
      const side = rv.side, slot = rv.slot;
      if ((side === 0 || side === 1) && (slot === 0 || slot === 1 || slot === 2)) {
        def.revival = { side, slot };
      }
    }
    if (isNum(r.color) && r.color >= 0 && r.color <= 0xffffff) def.color = Math.floor(r.color);
    out.push(def);
  }
  return out;
}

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
    railPaths: sanitizeRailPaths(s.railPaths),
  };
  if (isNum(s.skyTop)) stage.skyTop = s.skyTop;
  if (isNum(s.skyBottom)) stage.skyBottom = s.skyBottom;
  if (isNum(s.fogColor)) stage.fogColor = s.fogColor;
  if (typeof s.theme === 'string' && s.theme.length <= 32) stage.theme = s.theme;
  if (typeof s.thumbnail === 'string' && s.thumbnail.startsWith('data:image/jpeg')) stage.thumbnail = s.thumbnail.slice(0, 400_000);
  if (typeof s.checksum === 'string') stage.checksum = s.checksum;
  const o = s.origin as Record<string, unknown> | undefined;
  if (o && typeof o === 'object'
    && typeof o.mapId === 'string' && typeof o.code === 'string'
    && typeof o.author === 'string' && typeof o.title === 'string'
    && isNum(o.version) && isNum(o.downloadedAt)) {
    stage.origin = {
      mapId: o.mapId.slice(0, 80), code: o.code.slice(0, 16),
      author: o.author.slice(0, 40), title: o.title.slice(0, 60),
      version: Math.floor(o.version), downloadedAt: o.downloadedAt,
      localModified: o.localModified === true,
    };
  }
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

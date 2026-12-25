// ---------------------------------------------------------------------------
// MAGNET BREAK — REVIVAL RAIL SYSTEM 2.0 (shared data + layout generation)
//
// Dead players reform as an energy body at a side revival point, pick one of
// three straight "revival rails" (upper diagonal / center horizontal / lower
// diagonal), ride it to the main stage as pure energy (no humanoid model),
// then materialize into their character on the stage floor.
//
// The layout below is pure data shared by host simulation, guest rendering and
// both camera directors. Selection highlights are NEVER part of this data —
// they are a per-client cosmetic concern.
// ---------------------------------------------------------------------------

import type { MapId } from './types';

/** Revival pipeline phases. 0 = not reviving (dead or normal). */
export const REVIVAL_PHASE = {
  NONE: 0,
  /** RESPAWN_PREPARATION — energy gathers at the revival point. */
  PREP: 1,
  /** ENERGY_FORMATION — energy body formed, rail selection is open. */
  SELECT: 2,
  /** RAIL_MOVING — travelling along the chosen rail. */
  RAIL: 3,
  /** RAIL_EXITING — leaving the rail end, converging on the stage. */
  EXIT: 4,
  /** MATERIALIZING — humanoid model forms (first time it becomes visible). */
  MATERIALIZE: 5,
} as const;
export type RevivalPhase = (typeof REVIVAL_PHASE)[keyof typeof REVIVAL_PHASE];

export const REVIVAL_RAIL_NAMES = ['UPPER', 'CENTER', 'LOWER'] as const;
export type RevivalRailName = (typeof REVIVAL_RAIL_NAMES)[number];

export interface RevivalRailDef {
  /** Rail start (revival-point end). */
  a: [number, number, number];
  /** Rail end (stage-side terminus, still airborne). */
  b: [number, number, number];
  /** Where the humanoid materializes (y is a hint — resolved against the floor). */
  spawn: [number, number, number];
}

export interface RevivalSideDef {
  /** Energy gathering / formation anchor at the revival point. */
  point: [number, number, number];
  /** Yaw that faces the main stage from the revival point. */
  yaw: number;
  /** Exactly three straight rails: upper diagonal, center horizontal, lower diagonal. */
  rails: RevivalRailDef[];
}

export interface RevivalLayout {
  left: RevivalSideDef;
  right: RevivalSideDef;
}

// ---- timing (seconds / units) ------------------------------------------------
export const REVIVAL_TIMING = {
  /** brief death-cam beat before the energy pipeline begins */
  preDeath: 1.05,
  prep: 0.4,
  /** auto-confirm countdown for human players while selecting a rail */
  select: 2.2,
  /** rail travel speed (world units / second) */
  railSpeed: 26,
  /** base exit-flight duration (scaled by distance) */
  exit: 0.3,
  /** humanoid materialize duration */
  materialize: 0.5,
} as const;

/** Global rail index 0..5 = side(0=left,1=right) * 3 + rail(0=upper,1=center,2=lower). */
export const revivalGlobalRail = (side: 0 | 1, rail: number): number => side * 3 + rail;
export const revivalSideOf = (g: number): 0 | 1 => (g >= 3 ? 1 : 0);
export const revivalRailOf = (g: number): number => ((g % 3) + 3) % 3;

export const revivalRailDef = (layout: RevivalLayout, side: 0 | 1, rail: number): RevivalRailDef =>
  (side === 0 ? layout.left : layout.right).rails[Math.max(0, Math.min(2, rail))];

// ---- per-map tweaks (rare; most maps use the derived defaults) ----------------
interface RevivalTweak {
  railY?: number;
  spread?: number;
  margin?: number;
  endInset?: number;
}
const REVIVAL_TWEAKS: Partial<Record<MapId, RevivalTweak>> = {
  // ABYSS: the centre is a void — keep rails high and ends tighter to the rim.
  abyss: { railY: 8.4, spread: 0.1, endInset: 0.16 },
  // METRO: tighter corridors — lower rails, narrower fan.
  metro: { railY: 4.8, spread: 0.11 },
  // OCEAN: wide water arena — taller rails for readability.
  ocean: { railY: 7.4, spread: 0.15 },
};

const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

/**
 * Build the revival rail layout for a map from its world-space bounds.
 * Left revival point sits near minX, right near maxX; both feed the centre stage.
 * All coordinates are world units (bounds are already map-scale adjusted).
 */
export function buildRevivalLayout(
  mapId: MapId,
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
): RevivalLayout {
  const w = Math.max(20, bounds.maxX - bounds.minX);
  const d = Math.max(20, bounds.maxZ - bounds.minZ);
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;
  const tw = REVIVAL_TWEAKS[mapId] ?? {};
  const halfW = w / 2;
  const halfD = d / 2;

  const railY = tw.railY ?? clamp(w * 0.08, 5.2, 9.6);
  const spread = (tw.spread ?? 0.13) * halfD;
  // Revival points float OUTSIDE the stage body so the rail corridor stays
  // clear of the arena floor plane.
  const gap = tw.margin ?? clamp(w * 0.06, 5, 11);
  // Each side's anchor is biased toward its home end (left → -z, right → +z)
  // so players leaving a base find their side's rail immediately.
  const sideBias = halfD * 0.3;
  // Per-rail centre-line inset (fraction of half-width the terminus keeps
  // before centre). UPPER pushes deep, CENTER stays shallow inside own half
  // so materializing never drops you nose-to-nose with the enemy, LOWER is
  // a mid push. `endInset` tweaks scale the whole table.
  const insetK = (tw.endInset ?? 0.12) / 0.12;
  const railInserts = [0.1, 0.3, 0.16].map((v) => clamp(v * insetK, 0.06, 0.42));
  // Descent stations along the long (z) axis, mirrored per side: far edge,
  // home-side mid, opposite mid. All are biased toward the map edges so the
  // materialize point is never the direct centre confrontation.
  const stationL = [-0.68, -0.34, 0.16];
  const stationR = [0.68, 0.34, -0.16];
  const railLift = [0.9, 0.15, -0.55];
  const fan = [-1, 0, 1];

  const makeSide = (side: 'left' | 'right'): RevivalSideDef => {
    const dir = side === 'left' ? 1 : -1;
    const stations = side === 'left' ? stationL : stationR;
    const anchorZ = cz + (side === 'left' ? -sideBias : sideBias);
    const sx = side === 'left' ? bounds.minX - gap : bounds.maxX + gap;
    // face the stage centre from the revival point
    const fx = cx - sx;
    const fz = cz - anchorZ;
    const fl = Math.hypot(fx, fz) || 1;
    const yaw = Math.atan2(-fx / fl, -fz / fl);
    const point: [number, number, number] = [sx, railY + 1.35, anchorZ];
    const rails: RevivalRailDef[] = stations.map((sz, i) => {
      const zb = cz + sz * halfD;
      const za = anchorZ + fan[i] * spread * 0.9;
      const ax = sx + dir * 4.2;
      const bx = cx - dir * halfW * railInserts[i];
      const ay = railY + railLift[i];
      const by = railY * 0.55;
      // spawn hint: on the stage floor just inside the rail terminus,
      // pushed toward the nearest z-edge and back toward own half.
      const spawnZ = clamp(
        cz + (zb - cz) * 1.6,
        bounds.minZ + halfD * 0.14,
        bounds.maxZ - halfD * 0.14,
      );
      const spawn: [number, number, number] = [bx - dir * 5, 0.6, spawnZ];
      return { a: [ax, ay, za], b: [bx, by, zb], spawn };
    });
    return { point, yaw, rails };
  };

  return { left: makeSide('left'), right: makeSide('right') };
}

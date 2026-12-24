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

  const railY = tw.railY ?? clamp(w * 0.078, 5.0, 9.2);
  const spread = (tw.spread ?? 0.14) * d * 0.5;
  const margin = tw.margin ?? clamp(w * 0.055, 4, 9);
  const endInset = tw.endInset ?? 0.12; // fraction of half-width kept before centre

  const sidePointX = { left: bounds.minX + margin, right: bounds.maxX - margin };
  const sideDir = { left: 1, right: -1 } as const;
  const endX = {
    left: cx - (w / 2) * endInset,
    right: cx + (w / 2) * endInset,
  };

  const makeSide = (side: 'left' | 'right'): RevivalSideDef => {
    const dir = sideDir[side];
    const sx = sidePointX[side];
    const ex = endX[side];
    // z offsets authored so the fan reads UPPER / CENTER / LOWER from above
    // (+z is "lower" on screen for the left side coming from -x).
    const zIn = [-1, 0, 1];
    const zOut = [-0.42, 0, 0.42];
    const point: [number, number, number] = [sx, railY + 1.35, cz];
    const rails: RevivalRailDef[] = zIn.map((zi, i) => {
      const za = cz + zi * spread * 0.95;
      const zb = cz + zOut[i] * spread;
      const ax = sx + dir * 3.2;
      const bx = ex;
      const ay = railY + (i === 1 ? 0.15 : 0);
      const by = railY * 0.62;
      // spawn hint: on the stage floor just inside the rail terminus
      const spawnZ = clamp(zb * 1.18, bounds.minZ + d * 0.08, bounds.maxZ - d * 0.08);
      const spawn: [number, number, number] = [bx - dir * 4.5, 0.6, spawnZ];
      return { a: [ax, ay, za], b: [bx, by, zb], spawn };
    });
    // face the stage centre from the revival point (forward = (-sin yaw, -cos yaw))
    return { point, yaw: side === 'left' ? -Math.PI / 2 : Math.PI / 2, rails };
  };

  return { left: makeSide('left'), right: makeSide('right') };
}

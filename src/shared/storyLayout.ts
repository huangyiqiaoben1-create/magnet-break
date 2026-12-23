// ---------------------------------------------------------------------------
// ZERO CURRENT — linear stage course generator
//
// Turns a StoryStageDef into a deterministic one-way course: a sequence of
// slabs along a route axis. Combat slabs hold pre-placed enemies, traverse
// slabs carry MAG-SWING anchor chains, boss slabs host the sector commander.
// All coordinates are normalized fractions of the map bounds (x/z in 0..1,
// y in world units) so the same layout works on every arena map.
// ---------------------------------------------------------------------------

import type { EnemyArchetype } from './enemies';
import { ENEMY_ARCHETYPE_ORDER } from './enemies';
import type { CollectKind, StoryStageDef } from './story';

export interface LayoutPos {
  /** fraction across bounds.minX..maxX */
  x: number;
  /** world-space height (anchors only; enemies raycast to ground) */
  y: number;
  /** fraction across bounds.minZ..maxZ */
  z: number;
}

export interface LayoutEnemy {
  pos: LayoutPos;
  arch: EnemyArchetype;
}

export type SlabKind = 'traverse' | 'combat' | 'hold' | 'boss' | 'goal';

export interface StageSlab {
  kind: SlabKind;
  /** route-axis fraction range [u0,u1] */
  u0: number;
  u1: number;
  /** cross-axis centre fraction */
  v: number;
  /** swing anchors (traverse + combat slabs get a few for mobility) */
  anchors: LayoutPos[];
  enemies: LayoutEnemy[];
  /** hold slabs: seconds to survive */
  seconds?: number;
}

export interface StagePickupSpot {
  pos: LayoutPos;
  kind: CollectKind;
}

export interface StageLayout {
  /** 'x' routes along +X, 'z' along +Z */
  axis: 'x' | 'z';
  slabs: StageSlab[];
  pickups: StagePickupSpot[];
}

const seeded = (seed: string, i: number): number => {
  let h = 2166136261;
  const s = `${seed}:${i}`;
  for (let k = 0; k < s.length; k++) {
    h ^= s.charCodeAt(k);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
};

const clamp01 = (v: number): number => Math.max(0.06, Math.min(0.94, v));

/** Convert a route (u along axis, v across) position into normalized x/z. */
const uv = (axis: 'x' | 'z', u: number, v: number): { x: number; z: number } =>
  axis === 'z' ? { x: v, z: u } : { x: u, z: v };

interface RawSlab {
  kind: SlabKind;
  u0: number;
  u1: number;
  /** authored cross-axis centre (undefined = seeded drift) */
  v?: number;
  seconds?: number;
  /** authored width before normalization */
  w?: number;
  /** authored enemy count (combat slabs) */
  foes?: number;
  /** authored anchor count */
  anchors?: number;
}

// ---------------------------------------------------------------------------
// Hand-authored stage plans — one linear course per campaign stage.
// k=kind w=width(u) v=cross-axis centre s=hold seconds f=foes a=anchors
// ---------------------------------------------------------------------------
interface PlanSlab {
  k: SlabKind;
  w: number;
  v?: number;
  s?: number;
  f?: number;
  a?: number;
}
interface StagePlan {
  ax?: 'x' | 'z';
  s: PlanSlab[];
}

const T = (w: number, v?: number, a?: number): PlanSlab => ({ k: 'traverse', w, v, a });
const C = (f: number, v?: number, a?: number): PlanSlab => ({ k: 'combat', w: 0.16, v, f, a });
const H = (s: number, v?: number): PlanSlab => ({ k: 'hold', w: 0.09, v, s });
const B = (v?: number): PlanSlab => ({ k: 'boss', w: 0.18, v, a: 3 });
const G = (v?: number): PlanSlab => ({ k: 'goal', w: 0.09, v });

// v is the cross-axis centre: values snake 0.2..0.8 to make the route wind.
export const STAGE_PLANS: Record<string, StagePlan> = {
  // ---- PROLOGUE (tutorial stage: single combat slab, lots of traverse room)
  's01-calibration': { ax: 'x', s: [T(0.22, 0.5, 4), C(4, 0.4), T(0.16, 0.68, 3), T(0.12, 0.45, 3), G(0.5)] },
  // ---- REGION 1 · NEON DISTRICT
  's02-city-static': { ax: 'z', s: [T(0.14, 0.5, 4), C(4, 0.28), T(0.1, 0.72, 3), C(4, 0.72), T(0.1, 0.35, 3), C(3, 0.6, 3), G(0.5)] },
  's03-broken-crossing': { ax: 'x', s: [T(0.16, 0.5, 5), C(4, 0.25), T(0.12, 0.75, 3), H(30, 0.75), C(4, 0.75), T(0.08, 0.45, 3), G(0.5)] },
  's04-bolt0': { ax: 'z', s: [T(0.14, 0.5, 4), C(3, 0.3), T(0.1, 0.7, 4), C(3, 0.7), T(0.08, 0.35, 3), B(0.5), T(0.08, 0.5, 3), G(0.5)] },
  // ---- REGION 2 · SCRAP ORCHARD
  's05-scrap-fields': { ax: 'x', s: [T(0.12, 0.5, 4), C(4, 0.25), T(0.1, 0.75, 4), C(4, 0.75), T(0.1, 0.3, 3), C(4, 0.65), T(0.08, 0.5, 3), G(0.5)] },
  's06-assembly-maze': { ax: 'z', s: [T(0.12, 0.5, 4), C(4, 0.3), T(0.1, 0.7, 3), H(35, 0.7), C(5, 0.7), T(0.1, 0.28, 4), C(4, 0.62), T(0.08, 0.5, 3), G(0.5)] },
  's07-mulch': { ax: 'x', s: [T(0.14, 0.5, 4), C(3, 0.28), T(0.12, 0.72, 4), C(4, 0.72), T(0.08, 0.35, 3), B(0.5), T(0.08, 0.5, 3), G(0.5)] },
  // ---- REGION 3 · SKYRAIL EXPANSE (movement showcase: long swing runs)
  's08-above-clouds': { ax: 'z', s: [T(0.24, 0.5, 7), C(3, 0.25), T(0.18, 0.75, 6), C(3, 0.75), T(0.1, 0.4, 4), G(0.5)] },
  's09-moving-horizon': { ax: 'x', s: [T(0.12, 0.5, 4), C(4, 0.25), T(0.1, 0.75, 4), C(4, 0.75), T(0.1, 0.3, 3), C(5, 0.68), T(0.08, 0.5, 3), G(0.5)] },
  's10-switchback': { ax: 'z', s: [T(0.14, 0.5, 5), C(4, 0.28), T(0.1, 0.72, 4), C(4, 0.72), T(0.1, 0.32, 3), C(4, 0.65), T(0.08, 0.5, 3), B(0.5), T(0.08, 0.5, 3), G(0.5)] },
  // ---- REGION 4 · PRISM ARCHIVE
  's11-reflection-room': { ax: 'x', s: [T(0.12, 0.5, 4), C(4, 0.28), T(0.1, 0.72, 3), H(35, 0.72), C(5, 0.72), T(0.1, 0.3, 4), C(4, 0.65), T(0.08, 0.5, 3), G(0.5)] },
  's12-prism-network': { ax: 'z', s: [T(0.12, 0.5, 5), C(5, 0.25), T(0.1, 0.75, 4), C(5, 0.75), T(0.1, 0.3, 4), C(5, 0.68), T(0.1, 0.45, 3), C(4, 0.55), T(0.08, 0.5, 3), G(0.5)] },
  's13-prism-9': { ax: 'x', s: [T(0.14, 0.5, 4), C(4, 0.3), T(0.12, 0.7, 4), C(4, 0.7), T(0.08, 0.38, 3), B(0.5), T(0.08, 0.5, 3), G(0.5)] },
  // ---- REGION 5 · DEEP CURRENT
  's14-submerged': { ax: 'z', s: [T(0.14, 0.5, 5), C(5, 0.25), T(0.12, 0.75, 4), C(5, 0.75), T(0.1, 0.3, 4), C(5, 0.68), T(0.08, 0.5, 3), G(0.5)] },
  's15-pressure-system': { ax: 'x', s: [T(0.12, 0.5, 4), C(5, 0.28), T(0.1, 0.72, 3), H(40, 0.72), C(5, 0.72), T(0.1, 0.3, 4), C(5, 0.65), T(0.08, 0.5, 3), G(0.5)] },
  's16-abyssal-relay': { ax: 'z', s: [T(0.14, 0.5, 4), C(4, 0.3), T(0.12, 0.7, 4), C(4, 0.7), T(0.1, 0.4, 3), B(0.5), T(0.08, 0.5, 3), G(0.5)] },
  // ---- REGION 6 · CROWN FOUNDRY
  's17-forge-entrance': { ax: 'x', s: [T(0.12, 0.5, 5), C(5, 0.25), T(0.1, 0.75, 4), C(5, 0.75), T(0.1, 0.3, 4), C(5, 0.68), T(0.1, 0.42, 4), C(5, 0.55), T(0.08, 0.5, 3), G(0.5)] },
  's18-control-tower': { ax: 'z', s: [T(0.12, 0.5, 5), C(5, 0.28), T(0.1, 0.72, 3), H(40, 0.72), C(6, 0.72), T(0.1, 0.3, 4), C(5, 0.65), T(0.1, 0.45, 4), C(4, 0.55), T(0.08, 0.5, 3), G(0.5)] },
  's19-kestrel': { ax: 'x', s: [T(0.14, 0.5, 5), C(5, 0.28), T(0.12, 0.72, 4), C(5, 0.72), T(0.1, 0.32, 4), C(5, 0.65), T(0.08, 0.5, 3), B(0.5), T(0.08, 0.5, 3), G(0.5)] },
  // ---- FINAL · HEARTLINE CORE
  's20-zero-current': { ax: 'z', s: [T(0.12, 0.5, 5), C(5, 0.25), T(0.1, 0.75, 4), C(5, 0.75), T(0.1, 0.3, 4), H(40, 0.3), C(5, 0.65), T(0.1, 0.45, 4), C(5, 0.55), T(0.08, 0.5, 3), G(0.5)] },
  's21-last-polarity': { ax: 'x', s: [T(0.14, 0.5, 6), C(5, 0.28), T(0.12, 0.72, 5), C(5, 0.72), T(0.1, 0.3, 4), H(45, 0.3), C(5, 0.65), T(0.1, 0.45, 4), C(5, 0.55), T(0.08, 0.5, 3), B(0.5), T(0.08, 0.5, 3), G(0.5)] },
  // ---- EPILOGUE (post-collapse remnant actions; varied pacing)
  's31-tailwind-sweep': { ax: 'z', s: [T(0.16, 0.5, 5), T(0.14, 0.28, 4), T(0.14, 0.72, 4), C(3, 0.5), T(0.1, 0.5, 3), G(0.5)] },
  's32-static-bloom': { ax: 'x', s: [T(0.12, 0.5, 4), C(4, 0.3), T(0.1, 0.7, 4), C(4, 0.7), T(0.08, 0.45, 3), G(0.5)] },
  's33-iron-circuit': { ax: 'z', s: [T(0.12, 0.5, 5), C(5, 0.28), T(0.1, 0.72, 4), C(5, 0.72), H(30, 0.4), T(0.1, 0.4, 4), C(4, 0.6), T(0.08, 0.5, 3), G(0.5)] },
  's34-cloud-descent': { ax: 'x', s: [T(0.26, 0.5, 7), T(0.2, 0.3, 5), T(0.16, 0.7, 5), C(3, 0.5), T(0.1, 0.5, 4), G(0.5)] },
  's35-archive-ghost': { ax: 'z', s: [T(0.12, 0.5, 4), C(5, 0.28), T(0.1, 0.72, 4), C(5, 0.72), T(0.08, 0.4, 3), G(0.5)] },
  's36-pressure-bloom': { ax: 'x', s: [T(0.12, 0.5, 5), C(5, 0.28), T(0.1, 0.72, 4), C(5, 0.72), H(40, 0.4), T(0.1, 0.4, 4), C(5, 0.62), T(0.08, 0.5, 3), G(0.5)] },
  's37-switchback-reprise': { ax: 'z', s: [T(0.14, 0.5, 5), C(4, 0.28), T(0.1, 0.72, 4), C(4, 0.72), T(0.08, 0.4, 3), B(0.5), T(0.08, 0.5, 3), G(0.5)] },
  's38-foundry-gauntlet': { ax: 'x', s: [T(0.1, 0.5, 4), C(5, 0.25), T(0.08, 0.75, 3), C(5, 0.75), T(0.08, 0.3, 4), C(5, 0.65), T(0.08, 0.5, 3), G(0.5)] },
  's39-frostline-watch': { ax: 'z', s: [T(0.14, 0.5, 5), C(4, 0.3), T(0.12, 0.7, 4), C(4, 0.7), T(0.1, 0.4, 4), C(4, 0.6), T(0.08, 0.5, 3), G(0.5)] },
  's40-zero-tide': { ax: 'x', s: [T(0.12, 0.5, 5), C(5, 0.25), T(0.1, 0.75, 4), C(5, 0.75), T(0.1, 0.4, 4), B(0.5), T(0.08, 0.5, 3), G(0.5)] },
  's41-last-spark': { ax: 'z', s: [T(0.14, 0.5, 6), C(4, 0.28), T(0.12, 0.72, 5), C(4, 0.72), H(45, 0.4), C(4, 0.65), T(0.1, 0.45, 4), C(4, 0.55), T(0.08, 0.5, 3), B(0.5), T(0.08, 0.5, 3), G(0.5)] },
  // ---- SIDE OPERATIONS (optional contracts; B degrades to traverse without a boss)
  's22-neon-ghost': { ax: 'z', s: [T(0.12, 0.5, 4), C(4, 0.3), T(0.1, 0.7, 4), C(4, 0.7), T(0.1, 0.4, 3), C(4, 0.6), T(0.08, 0.5, 3), G(0.5)] },
  's23-scrap-run': { ax: 'x', s: [T(0.12, 0.5, 5), C(5, 0.25), T(0.1, 0.75, 4), C(5, 0.75), T(0.1, 0.3, 4), H(35, 0.3), C(4, 0.65), T(0.08, 0.5, 3), G(0.5)] },
  's24-deep-dig': { ax: 'z', s: [T(0.14, 0.5, 4), C(4, 0.28), T(0.1, 0.72, 4), C(4, 0.72), T(0.08, 0.38, 3), C(4, 0.62), T(0.08, 0.5, 3), G(0.5)] },
  's25-high-wire': { ax: 'x', s: [T(0.18, 0.5, 6), C(4, 0.25), T(0.14, 0.75, 5), C(4, 0.75), T(0.1, 0.35, 4), B(0.5), T(0.08, 0.5, 3), G(0.5)] },
  's26-quiet-shelves': { ax: 'z', s: [T(0.12, 0.5, 4), C(4, 0.3), T(0.1, 0.7, 3), H(35, 0.7), C(5, 0.7), T(0.1, 0.32, 4), C(4, 0.62), T(0.08, 0.5, 3), G(0.5)] },
  's27-pressure-valve': { ax: 'x', s: [T(0.12, 0.5, 5), C(5, 0.28), T(0.1, 0.72, 4), C(5, 0.72), T(0.1, 0.32, 4), H(40, 0.32), C(4, 0.65), T(0.08, 0.5, 3), G(0.5)] },
  's28-crown-audit': { ax: 'z', s: [T(0.14, 0.5, 5), C(5, 0.28), T(0.12, 0.72, 4), C(5, 0.72), T(0.1, 0.32, 4), C(4, 0.65), T(0.08, 0.5, 3), B(0.5), T(0.08, 0.5, 3), G(0.5)] },
  's29-slag-run': { ax: 'x', s: [T(0.12, 0.5, 5), C(5, 0.25), T(0.1, 0.75, 4), C(5, 0.75), T(0.08, 0.4, 3), H(30, 0.4), C(4, 0.6), T(0.08, 0.5, 3), G(0.5)] },
  's30-last-light': { ax: 'z', s: [T(0.14, 0.5, 4), C(4, 0.3), T(0.1, 0.7, 4), C(4, 0.7), T(0.08, 0.4, 3), C(4, 0.6), T(0.08, 0.5, 3), G(0.5)] },
};

/** Beat skeleton: authored plan when present, generated fallback otherwise. */
function planSlabs(def: StoryStageDef, ng: boolean): RawSlab[] {
  const plan = STAGE_PLANS[def.id];
  if (plan) {
    const slabs: RawSlab[] = plan.s.map((s) => ({
      kind: def.boss ? s.k : s.k === 'boss' ? 'traverse' : s.k,
      u0: 0,
      u1: 0,
      v: s.v,
      seconds: s.s,
      w: s.w,
      foes: s.f === undefined ? undefined : s.f + (ng ? 1 : 0),
      anchors: s.a,
    }));
    let u = 0.06;
    for (const s of slabs) {
      s.u0 = u;
      s.u1 = u + (s.w ?? 0.1);
      u = s.u1;
    }
    const end = slabs[slabs.length - 1].u1;
    const k = 0.95 / end;
    for (const s of slabs) {
      s.u0 *= k;
      s.u1 *= k;
    }
    return slabs;
  }
  // ---- generated fallback (unknown stage id)
  const idx = def.index;
  const boss = !!def.boss;
  const combatCount = boss ? (idx <= 8 ? 2 : 3) : idx <= 3 ? 2 : 3;
  const hasHold = def.steps.some((s) => s.type === 'survive');
  const slabs: RawSlab[] = [];
  let u = 0.07;
  const push = (kind: SlabKind, w: number, seconds?: number): void => {
    slabs.push({ kind, u0: u, u1: u + w, v: 0.5, seconds });
    u += w;
  };
  push('traverse', idx === 1 ? 0.16 : 0.13);

  for (let i = 0; i < combatCount; i++) {
    push('combat', 0.16);
    if (hasHold && i === 0) push('hold', 0.09, def.steps.find((s) => s.type === 'survive')?.seconds ?? 30);
    push('traverse', idx > 14 ? 0.07 : 0.1);
  }
  if (boss) {
    push('boss', 0.18);
    push('traverse', 0.08);
  }
  push('goal', 0.09);
  const end = slabs[slabs.length - 1].u1;
  if (end > 0.96) {
    const k = 0.96 / end;
    for (const s of slabs) {
      s.u0 *= k;
      s.u1 *= k;
    }
  }
  return slabs;
}

const ARCH_BASE = (idx: number, slabIdx: number): number => (idx * 2 + slabIdx * 3) % ENEMY_ARCHETYPE_ORDER.length;

/** Build the full layout for a stage. Deterministic per stage id. */
export function buildStageLayout(def: StoryStageDef, ng = false): StageLayout {
  const axis: 'x' | 'z' = def.index % 2 === 0 ? 'x' : 'z';
  const raws = planSlabs(def, ng);
  const slabs: StageSlab[] = [];
  const combatSlabs = raws.filter((r) => r.kind === 'combat');
  const nCombat = Math.max(1, combatSlabs.length);
  // action pacing: ~3-5 hostiles per fight, ramping with stage index; NG adds a few
  const perSlabMin = Math.min(5, 3 + Math.floor(def.index / 6));
  const minTotal = nCombat * perSlabMin;
  const want = def.enemies + (ng ? nCombat : 0);
  const totalEnemies = Math.min(ng ? 18 : 14, Math.max(minTotal, want));
  // even split with remainder on the last slab; every combat slab gets >= 1
  const baseCount = Math.floor(totalEnemies / nCombat);
  const remCount = totalEnemies % nCombat;
  const slabCounts = combatSlabs.map((_, ci) => baseCount + (ci < remCount ? 1 : 0));
  let combatIdx = 0;

  raws.forEach((r, si) => {
    const slab: StageSlab = { kind: r.kind, u0: r.u0, u1: r.u1, v: r.v ?? 0.5, anchors: [], enemies: [], seconds: r.seconds };
    // authored cross-axis centre when the plan specifies one, else seeded drift
    slab.v = r.v ?? clamp01(0.5 + (seeded(def.id, si * 13 + 1) - 0.5) * 0.24);

    const midU = (r.u0 + r.u1) / 2;
    const span = r.u1 - r.u0;

    if (r.kind === 'traverse' || r.kind === 'combat' || r.kind === 'boss') {
      // anchor chain across the slab — authored count wins, else kind default
      const nAnchors = r.anchors ?? (r.kind === 'traverse' ? (def.index === 1 ? 3 : 4) : r.kind === 'combat' ? 2 : 3);
      for (let a = 0; a < nAnchors; a++) {
        const t = nAnchors > 1 ? a / (nAnchors - 1) : 0.5;
        const u = r.u0 + span * (0.15 + t * 0.7);
        const side = a % 2 === 0 ? -1 : 1;
        const vv = clamp01(slab.v + side * (0.1 + seeded(def.id, si * 31 + a) * 0.08));
        slab.anchors.push({
          ...uv(axis, u, vv),
          y: 6.4 + seeded(def.id, si * 17 + a * 3) * 4.2,
        });
      }
      void midU;
    }

    if (r.kind === 'combat') {
      const count = r.foes ?? slabCounts[combatIdx] ?? 1;
      combatIdx++;
      for (let e = 0; e < count; e++) {
        const arch = ENEMY_ARCHETYPE_ORDER[(ARCH_BASE(def.index, si) + e * 5) % ENEMY_ARCHETYPE_ORDER.length];
        const eu = r.u0 + 0.18 + seeded(def.id, si * 101 + e * 7) * (span - 0.36);
        const ev = clamp01(slab.v + (seeded(def.id, si * 53 + e * 11) - 0.5) * 0.72);
        slab.enemies.push({ pos: { ...uv(axis, eu, ev), y: 1.2 }, arch });
      }
    }
    slabs.push(slab);
  });

  // ---- pickups along the route (side offsets; emblem goes high & far)
  const n = Math.max(0, def.collectibles);
  const need: Record<CollectKind, number> = { archive: 0, flux: 0, emblem: 0 };
  for (const s of def.steps) {
    if (s.type === 'collect' && s.kind) need[s.kind] += s.count ?? 1;
  }
  const kinds: CollectKind[] = [];
  (Object.keys(need) as CollectKind[]).forEach((k) => {
    for (let i = 0; i < need[k]; i++) kinds.push(k);
  });
  while (kinds.length < n) kinds.push('flux');
  for (let i = kinds.length - 1; i > 0; i--) {
    const j = Math.floor(seeded(def.id, i * 7 + 3) * (i + 1));
    [kinds[i], kinds[j]] = [kinds[j], kinds[i]];
  }
  if (n >= 3 && !kinds.includes('emblem')) kinds[kinds.length - 1] = 'emblem';

  const pickups: StagePickupSpot[] = [];
  const walkSlabs = slabs.filter((s) => s.kind !== 'goal');
  for (let i = 0; i < n && walkSlabs.length; i++) {
    const slab = walkSlabs[Math.floor(seeded(def.id, i * 97) * walkSlabs.length) % walkSlabs.length];
    const kind = kinds[i % kinds.length];
    const side = i % 2 === 0 ? -1 : 1;
    const u = slab.u0 + 0.2 + seeded(def.id, i * 41) * (slab.u1 - slab.u0 - 0.4);
    const v = clamp01(slab.v + side * (0.22 + seeded(def.id, i * 19) * 0.1));
    const high = kind === 'emblem';
    pickups.push({
      pos: {
        ...uv(axis, u, v),
        y: high ? 5.5 + seeded(def.id, i) * 4 : 0.9 + seeded(def.id, i * 5) * 1.4,
      },
      kind,
    });
  }

  return { axis, slabs, pickups };
}

/** World-space helpers: map a layout fraction to world coordinates. */
export const layoutToWorld = (
  axis: 'x' | 'z',
  p: LayoutPos,
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
): { x: number; z: number } => {
  if (axis === 'z') {
    return { x: bounds.minX + p.x * (bounds.maxX - bounds.minX), z: bounds.minZ + p.z * (bounds.maxZ - bounds.minZ) };
  }
  return { x: bounds.minX + p.x * (bounds.maxX - bounds.minX), z: bounds.minZ + p.z * (bounds.maxZ - bounds.minZ) };
};

/** Route coordinate of a world position (0..1 along the route axis). */
export const worldToU = (
  axis: 'x' | 'z',
  x: number,
  z: number,
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
): number => {
  if (axis === 'z') return (z - bounds.minZ) / Math.max(0.001, bounds.maxZ - bounds.minZ);
  return (x - bounds.minX) / Math.max(0.001, bounds.maxX - bounds.minX);
};

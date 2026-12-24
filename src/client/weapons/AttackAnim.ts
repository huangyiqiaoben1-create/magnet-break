// ---------------------------------------------------------------------------
// MELEE ATTACK ANIMATION — shared pose generator for first-person viewmodel
// and third-person PlayerModel. Each weapon class maps to an animation kind;
// meleePose() fills an AttackPose describing the full-body swing:
//
//   hx/hy/hz + hrx/hry/hrz — weapon (and glued hands) motion
//   arx/arz, alx/alz       — arm rotation deltas (relative articulation)
//   brx/bry/brz            — torso twist/lean that sells the swing
//
// The swing timeline is windup (pull back / raise) → strike (fast arc or
// thrust) → recover, driven by smoothstep windows per phase.
// ---------------------------------------------------------------------------

export type MeleeAnimKind = 'slash' | 'thrust' | 'smash' | 'spin' | 'chop' | 'punch';

export interface AttackAnimState {
  kind: MeleeAnimKind;
  /** 0..1 progress through the whole swing (startup → active → recovery). */
  phase: number;
  stage: number;
  charged: boolean;
  /** combo direction sign (+1/-1) for alternating weapons */
  dir: number;
}

export interface AttackPose {
  hx: number; hy: number; hz: number;
  hrx: number; hry: number; hrz: number;
  arx: number; arz: number;
  alx: number; alz: number;
  brx: number; bry: number; brz: number;
}

export const createAttackPose = (): AttackPose => ({
  hx: 0, hy: 0, hz: 0, hrx: 0, hry: 0, hrz: 0,
  arx: 0, arz: 0, alx: 0, alz: 0, brx: 0, bry: 0, brz: 0,
});

const KIND_BY_ID: Record<string, MeleeAnimKind> = {
  blade: 'slash',
  gauntlets: 'punch',
  spear: 'thrust',
  hammer: 'smash',
  scythe: 'spin',
  axe: 'chop',
};

export const meleeKindFor = (id: string): MeleeAnimKind => KIND_BY_ID[id] ?? 'slash';

/** Approximate swing duration per kind (matches MeleeParams totals roughly). */
export const meleeAnimDuration = (kind: MeleeAnimKind): number =>
  kind === 'smash' ? 1.0 : kind === 'spin' ? 0.95 : kind === 'chop' ? 0.9 : kind === 'thrust' ? 0.8 : kind === 'slash' ? 0.7 : 0.55;

const ss = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Fill `out` with pose deltas for swing phase u (0..1).
 * wind  = anticipation weight (1 during windup → 0 at strike)
 * hit   = strike progress (0 → 1 across the active window)
 * rel   = recovery weight used to relax exaggerated poses.
 */
export function meleePose(
  kind: MeleeAnimKind,
  u: number,
  stage: number,
  charged: boolean,
  out: AttackPose,
): void {
  out.hx = out.hy = out.hz = 0;
  out.hrx = out.hry = out.hrz = 0;
  out.arx = out.arz = out.alx = out.alz = 0;
  out.brx = out.bry = out.brz = 0;

  const wind = 1 - ss(0.02, 0.34, u);
  const hit = ss(0.3, 0.6, u);
  const rel = ss(0.6, 1, u);
  const relax = 1 - 0.3 * rel;
  const d = stage % 2 === 0 ? 1 : -1;
  const pow = charged ? 1.25 : 1;

  switch (kind) {
    case 'slash': {
      // horizontal cut: cock the blade back across the body, sweep through,
      // follow through low — torso twists into the cut
      const sweep = (-0.75 * wind + 1.75 * hit) * relax * pow;
      out.hrz = d * sweep;
      out.hry = d * (-0.45 * wind + 0.85 * hit) * relax;
      out.hx = (-0.14 * wind + 0.3 * hit - 0.08 * rel) * d;
      out.hz = (0.12 * wind - 0.2 * hit) * d * 0.5;
      out.hrx = (0.1 * hit - 0.08 * wind) * relax;
      out.brz = d * (-0.28 * wind + 0.55 * hit) * relax;
      out.bry = -out.brz * 0.55;
      out.brx = 0.08 * hit;
      out.arz = out.hrz * 0.7;
      out.arx = (-0.35 * hit + 0.3 * wind) * relax;
      out.alx = -0.4 * hit;
      out.alz = -out.hrz * 0.3;
      break;
    }
    case 'thrust': {
      // spear: draw back along the shoulder line, then drive the whole body
      // forward — both arms extend, torso leans in
      out.hz = (0.24 * wind - 0.58 * hit + 0.06 * rel) * pow;
      out.hy = -0.05 * hit;
      out.hx = 0.04 * hit * d;
      out.hrx = (-0.06 * hit + 0.1 * wind) * relax;
      out.arx = (-1.15 * hit + 0.5 * wind) * relax;
      out.alx = out.arx * 0.95;
      out.alz = 0.12 * hit;
      out.brx = 0.18 * hit * pow;
      out.bry = -0.1 * hit * d;
      break;
    }
    case 'smash': {
      // hammer: lift overhead during windup (torso leans back), then drop
      // the whole weight forward through the strike
      out.hrx = (-1.35 * wind + 1.55 * hit) * relax * pow;
      out.hy = (0.12 * wind - 0.14 * hit) * pow;
      out.hz = -0.1 * hit;
      out.brx = (-0.32 * wind + 0.5 * hit) * pow;
      out.arx = out.hrx * 0.8;
      out.alx = (-0.55 * hit + 0.4 * wind) * relax;
      out.alz = 0.2 * hit;
      break;
    }
    case 'spin': {
      // scythe: continuous full-body sweep — weapon whirls around the player
      out.hry = u * Math.PI * 2 * (charged ? 1.12 : 1);
      out.hy = -0.06 * Math.sin(u * Math.PI);
      out.hrx = (0.18 * hit - 0.14 * wind) * relax;
      out.arx = (-0.45 * hit + 0.4 * wind) * relax;
      out.alx = out.arx;
      out.alz = 0.5 * Math.sin(u * Math.PI * 2);
      out.arz = -out.alz * 0.6;
      out.bry = 0.3 * Math.sin(u * Math.PI * 2);
      out.brz = 0.15 * Math.sin(u * Math.PI);
      break;
    }
    case 'chop': {
      // axe: diagonal overhead chop alternating direction per combo stage —
      // rises on one side, comes down across the body
      out.hrx = (-1.05 * wind + 1.35 * hit) * relax * pow;
      out.hrz = d * (0.95 * hit - 0.45 * wind) * relax * pow;
      out.hry = d * (-0.3 * wind + 0.6 * hit) * relax;
      out.hy = (0.08 * wind - 0.1 * hit) * pow;
      out.brz = d * (-0.3 * wind + 0.5 * hit) * relax;
      out.bry = -out.brz * 0.5;
      out.brx = 0.14 * hit * pow;
      out.arx = out.hrx * 0.65;
      out.arz = out.hrz * 0.65;
      out.alx = -0.5 * hit + 0.3 * wind;
      break;
    }
    case 'punch': {
      // gauntlets: alternating snapping jabs — the striking arm shoots
      // forward while the other stays up guarding
      const jab = ss(0.22, 0.55, u);
      const guard = 1 - jab;
      const right = stage % 2 === 0;
      const lead = -1.2 * jab + 0.35 * wind;
      const back = -0.55 * guard - 0.2 * jab;
      if (right) {
        out.arx = lead * relax;
        out.alx = back * relax;
      } else {
        out.alx = lead * relax;
        out.arx = back * relax;
      }
      out.hz = -0.3 * jab + 0.12 * wind;
      out.hx = 0.06 * jab * (right ? 1 : -1);
      out.arz = (right ? -0.3 : 0.3) * jab;
      out.alz = (right ? 0.3 : -0.3) * jab;
      out.brz = (right ? 1 : -1) * 0.35 * jab;
      out.bry = (right ? -1 : 1) * 0.15 * jab;
      out.brx = 0.1 * jab;
      break;
    }
  }
}

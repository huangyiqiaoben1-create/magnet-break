// ---------------------------------------------------------------------------
// MELEE ATTACK ANIMATION — shared pose generator for first-person viewmodel
// and third-person PlayerModel. Each weapon class maps to an animation kind;
// meleePose() fills an AttackPose with weapon-holder offsets plus arm deltas
// for a given swing phase (0..1 across startup+active+recovery).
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
}

export const createAttackPose = (): AttackPose => ({
  hx: 0, hy: 0, hz: 0, hrx: 0, hry: 0, hrz: 0, arx: 0, arz: 0, alx: 0, alz: 0,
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
 * pull = anticipation weight (1 during windup → 0 at strike)
 * sw   = strike progress (0 → 1 across the active window)
 * rec  = recovery weight used to relax exaggerated poses.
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
  const pull = 1 - ss(0.02, 0.34, u);
  const sw = ss(0.3, 0.62, u);
  const rec = ss(0.62, 1, u);
  const d = stage % 2 === 0 ? 1 : -1;
  const relax = 1 - 0.35 * rec;

  switch (kind) {
    case 'slash':
      // alternating horizontal cuts: wind back, sweep across, recover
      out.hrz = d * (-0.55 * pull + 1.5 * sw) * relax;
      out.hrx = (0.14 * sw - 0.07 * pull) * relax;
      out.hx = -0.1 * sw * d;
      out.arz = out.hrz * 0.75;
      out.arx = (-0.35 * sw + 0.25 * pull) * relax;
      out.alx = -0.3 * sw;
      out.alz = -out.hrz * 0.4;
      break;
    case 'thrust':
      // spear: pull back then drive forward, both arms extend
      out.hz = -0.42 * sw + 0.16 * pull;
      out.hrx = (-0.08 * sw + 0.12 * pull) * relax;
      out.arx = (-0.95 * sw + 0.45 * pull) * relax;
      out.alx = out.arx * 0.9;
      out.alz = 0.15 * sw;
      break;
    case 'smash':
      // hammer: raise overhead during windup, slam down through active frames
      out.hrx = (-1.0 * pull + 1.4 * sw) * relax;
      out.hy = -0.05 * sw;
      out.hz = -0.08 * sw;
      out.arx = out.hrx * 0.85;
      out.alx = -0.5 * sw + 0.3 * pull;
      break;
    case 'spin':
      // scythe: continuous 360° sweep with a slight lift
      out.hry = u * Math.PI * 2 * (charged ? 1.12 : 1);
      out.hy = 0.07 * Math.sin(u * Math.PI);
      out.hrx = (0.22 * sw - 0.12 * pull) * relax;
      out.arx = (-0.4 * sw + 0.35 * pull) * relax;
      out.alx = out.arx;
      out.alz = 0.4 * Math.sin(u * Math.PI * 2);
      break;
    case 'chop':
      // axe: rising diagonal chop, alternating roll direction per combo stage
      out.hrx = (-0.85 * pull + 1.15 * sw) * relax;
      out.hrz = d * (0.85 * sw - 0.3 * pull) * relax;
      out.arx = out.hrx * 0.7;
      out.arz = out.hrz * 0.7;
      out.alx = -0.45 * sw + 0.25 * pull;
      break;
    case 'punch':
    default:
      // gauntlets: short snapping jabs, alternating slight outward angle
      out.hz = -0.24 * sw + 0.1 * pull;
      out.arx = (-0.85 * sw + 0.35 * pull) * relax;
      out.alx = out.arx * 0.95;
      out.arz = 0.35 * d * sw;
      out.alz = -0.3 * d * sw;
      break;
  }
  if (charged) {
    out.hrx *= 1.12;
    out.hrz *= 1.1;
    out.hz -= 0.06 * sw;
  }
}

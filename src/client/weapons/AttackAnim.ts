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

export type MeleeAnimKind =
  | 'slash' | 'thrust' | 'smash' | 'spin' | 'chop' | 'punch'
  // BLADE CLASS REWORK — magnetic splatana dedicated motions
  | 'wave'        // charged slash-wave release (two-hand wide cut)
  | 'charge'      // ground charge: energy converging on the blade
  | 'airSlash'    // airborne vertical/diagonal slash
  | 'airCharge'   // airborne charge hover
  | 'typhoon';    // TYPHOON FALL storm spin: hammer canted out, body pirouette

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
  kind === 'smash' ? 1.0
  : kind === 'spin' ? 0.95
  : kind === 'chop' ? 0.9
  : kind === 'thrust' ? 0.8
  : kind === 'wave' ? 0.85
  : kind === 'airSlash' ? 0.75
  : kind === 'typhoon' ? 1.4
  : kind === 'slash' ? 0.7
  : kind === 'charge' || kind === 'airCharge' ? 1.2
  : 0.55;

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
    case 'wave': {
      // splatana charged release: blade cocked high across the body, then a
      // huge two-hand horizontal sweep that finishes low — reads as a wave
      // launcher rather than a saber cut
      const sweep = (-1.15 * wind + 2.3 * hit) * relax * pow;
      out.hrz = d * sweep;
      out.hry = d * (-0.6 * wind + 1.05 * hit) * relax;
      out.hx = (-0.22 * wind + 0.42 * hit - 0.14 * rel) * d;
      out.hy = (-0.12 * wind + 0.24 * hit) * pow;
      out.hz = (0.18 * wind - 0.26 * hit) * d * 0.6;
      out.hrx = (0.16 * hit - 0.12 * wind) * relax;
      out.brz = d * (-0.4 * wind + 0.72 * hit) * relax;
      out.bry = -out.brz * 0.5;
      out.brx = 0.12 * hit;
      out.arz = out.hrz * 0.85;
      out.arx = (-0.5 * hit + 0.45 * wind) * relax;
      out.alx = -0.55 * hit;
      out.alz = -out.hrz * 0.4;
      break;
    }
    case 'charge': {
      // splatana charge: blade drawn back beside the hip, edge angled up,
      // torso coiled — u IS the charge level so the pose tightens as energy
      // converges (the glow/particles are driven by WeaponSystem)
      const k = Math.min(1, Math.max(0, u));
      const tremble = Math.sin(k * 40) * 0.02 * k;
      out.hrz = d * (-0.55 - 0.35 * k) + tremble;
      out.hry = d * (-0.3 - 0.2 * k);
      out.hx = (-0.1 - 0.12 * k) * d;
      out.hy = -0.06 * k;
      out.hrx = (-0.25 - 0.3 * k);
      out.brz = d * (-0.22 - 0.3 * k);
      out.bry = -out.brz * 0.4;
      out.brx = 0.06 * k;
      out.arz = out.hrz * 0.8;
      out.arx = (-0.3 - 0.35 * k);
      out.alx = -0.35 - 0.3 * k;
      out.alz = -out.hrz * 0.35;
      break;
    }
    case 'airSlash': {
      // airborne splatana: rising diagonal cut — blade sweeps down across
      // the body while the legs tuck; used for jump attacks AND the strike
      // right after an air dash
      const chop = ss(0.18, 0.62, u);
      out.hrx = (-0.7 * wind + 1.5 * chop - 0.25 * rel) * relax * pow;
      out.hrz = d * (0.9 * wind - 1.15 * chop) * relax;
      out.hry = d * (-0.4 * wind + 0.7 * chop) * relax;
      out.hx = (0.1 * wind - 0.28 * chop) * pow;
      out.hy = (-0.08 * wind + 0.16 * chop) * pow;
      out.hz = -0.14 * chop;
      out.brx = (-0.2 * wind + 0.42 * chop) * relax;
      out.bry = d * (0.2 * wind - 0.35 * chop) * relax;
      out.arx = out.hrx * 0.75;
      out.arz = out.hrz * 0.75;
      out.alx = -0.5 * chop + 0.3 * wind;
      out.alz = -out.hrz * 0.4;
      break;
    }
    case 'typhoon': {
      // TYPHOON FALL storm spin: u is one full revolution. The hammer is
      // canted outward like a rotor blade — both arms reach to the side —
      // while the whole body pirouettes (bry drives body yaw at ×1).
      const rev = u * Math.PI * 2;
      out.hry = rev;                    // weapon whirls around the player axis
      out.bry = rev;                    // whole-body rotation
      out.hx = 0.45; out.hy = -0.12; out.hz = 0.32;
      out.arx = -1.3; out.arz = 1.5;    // right arm extended outward
      out.alx = -0.9; out.alz = 1.25;   // left arm mirrors the grip
      out.hrx = 0.15; out.hrz = 0.9;    // hammer head canted away from body
      out.brx = 0.1 * Math.sin(rev);
      out.brz = 0.09 * Math.sin(rev + 1.3);
      break;
    }
    case 'airCharge': {
      // airborne splatana charge: weapon leveled forward, body leaning back
      // into the hover — u is the charge level
      const k = Math.min(1, Math.max(0, u));
      const tremble = Math.sin(k * 36) * 0.025 * k;
      out.hz = -0.42 - 0.18 * k + tremble;
      out.hrx = 0.18 + 0.22 * k;
      out.hy = -0.05 * k;
      out.hx = 0.04 * k;
      out.brx = 0.16 + 0.14 * k;
      out.bry = -0.06 * k;
      out.arx = -0.85 - 0.35 * k;   // both arms reach forward
      out.alx = out.arx;
      out.arz = 0.15 * k;
      out.alz = -0.15 * k;
      break;
    }
  }
}

// ---------------------------------------------------------------------------
// WEAPON STANCE DATABASE — per-weapon two-hand hold poses for PlayerModel.
//
// PlayerModel is primitive-group rigged (no bone skeleton), so "two-hand"
// holds are expressed as: right arm aims the weapon (existing aim pose),
// left arm takes a per-weapon support rotation, and the weapon holder gets
// per-weapon offset/tilt so the weapon sits between the hands. Values are
// deltas added on top of the base locomotion/aim pose, scaled by aim blend.
// ---------------------------------------------------------------------------

export interface WeaponStance {
  /** left-arm rotation delta while aiming (x=pitch pull, z=spread outward) */
  armL: { dx: number; dz: number };
  /** right-arm fine rotation delta while aiming */
  armR: { dx: number; dz: number };
  /** weapon holder offset/tilt (local space, weapon points +Z→forward) */
  holder: { y: number; z: number; rx: number; ry: number; rz: number };
  /** torso lean while aiming (roll z, pitch x extra) */
  lean: { x: number; z: number };
  /** idle weapon sway amplitude multiplier (heavy weapons sway less) */
  sway: number;
}

const S = (armLdx: number, armLdz: number, armRdx: number, armRdz: number,
  hy: number, hz: number, hrx: number, lx: number, lz: number, sway: number,
  hry = 0, hrz = 0): WeaponStance =>
  ({ armL: { dx: armLdx, dz: armLdz }, armR: { dx: armRdx, dz: armRdz }, holder: { y: hy, z: hz, rx: hrx, ry: hry, rz: hrz }, lean: { x: lx, z: lz }, sway });

const DEFAULT_STANCE = S(-0.15, 0.55, 0, -0.05, 0, 0, 0, 0, 0, 1);

/** Keyed by v2 MainWeaponId; arsenal classes resolve through clsToV2. */
export const WEAPON_STANCES: Record<string, WeaponStance> = {
  // ---- ranged: right hand rear grip, left hand fore-support ----
  vector:     S(-0.25, 0.55, 0, -0.05, -0.02, 0.02, 0, 0, 0, 1),
  smg:        S(-0.2, 0.45, 0, -0.03, -0.01, 0.03, 0.04, 0, 0, 1.15),
  carbine:    S(-0.3, 0.5, 0, -0.06, -0.03, 0.0, -0.02, 0, 0, 0.85),
  scatter:    S(-0.35, 0.7, 0, -0.08, -0.04, 0.04, 0.03, 0, -0.04, 0.7),
  railgun:    S(-0.4, 0.45, 0, -0.1, -0.05, -0.03, -0.03, 0, 0, 0.6),
  disc:       S(-0.28, 0.6, 0, -0.05, -0.02, 0.02, 0.05, 0, 0, 0.9),
  lobber:     S(-0.4, 0.75, 0, -0.1, -0.05, 0.05, 0.06, 0, -0.06, 0.65),
  flak:       S(-0.35, 0.7, 0, -0.08, -0.04, 0.04, 0.04, 0, -0.04, 0.7),
  resonance:  S(-0.3, 0.55, 0, -0.06, -0.03, 0.0, 0, 0, 0, 0.8),
  reclaimer:  S(-0.35, 0.65, 0, -0.08, -0.04, 0.03, 0.02, 0, -0.03, 0.75),
  // ---- melee: both arms forward, weapon held at a natural diagonal between
  // the hands — hry yaws the weapon slightly inward, hrz rolls it diagonal
  blade:      S(-1.05, 0.22, 0, -0.18, -0.03, 0.12, -0.5, 0, 0, 1, -0.16, 0.5),
  gauntlets:  S(-0.85, 0.4, 0, -0.12, -0.02, 0.08, -0.3, 0, 0, 1.1, -0.1, 0.15),
  spear:      S(-1.1, 0.18, 0, -0.22, -0.04, 0.16, -0.6, 0, 0, 0.9, -0.12, 0.18),
  hammer:     S(-1.0, 0.3, 0, -0.18, -0.04, 0.1, -0.45, 0, -0.05, 0.7, -0.14, 0.45),
  scythe:     S(-1.05, 0.25, 0, -0.2, -0.04, 0.14, -0.55, 0, 0, 0.75, -0.15, 0.55),
  axe:        S(-1.0, 0.32, 0, -0.18, -0.04, 0.12, -0.4, 0, -0.04, 0.8, -0.14, 0.48),
};

/** Resolve stance by the equipped v2 weapon id (PlayerModel receives the
 *  resolved equip id, which already encodes class + variant choice). */
export const stanceFor = (weaponId: string): WeaponStance =>
  WEAPON_STANCES[weaponId] ?? DEFAULT_STANCE;

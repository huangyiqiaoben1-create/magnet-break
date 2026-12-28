import * as THREE from 'three';
import { addRimLight } from '../rendering/Environment';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Team, WeaponId } from '../../shared/types';
import type { ArsenalModel } from '../../shared/arsenal';
import { TEAM_INFO } from '../../shared/constants';
import { characterStyleColor } from '../../shared/armory';
import { buildWeaponModel } from '../weapons/WeaponModels';
import { stanceFor, type WeaponStance } from './WeaponStances';
import { meleePose, createAttackPose, type AttackAnimState, type AttackPose } from '../weapons/AttackAnim';
import { isMeleeId } from '../../shared/weapons';
import { dkVent, dkBoltCircle, dkAntenna } from '../rendering/DetailKit';

export interface AnimState {
  speed: number;
  grounded: boolean;
  vy: number;
  sliding: boolean;
  aim: number;
  pitch: number;
  dead: boolean;
  firing: number;
  reloading: number;
  /** 0..1 weapon charge — drives transformable blade segments (SHIFT BLADE). */
  charge?: number;
  /** Melee swing animation — drives per-weapon attack poses. */
  attack?: AttackAnimState | null;
  time: number;
  /** Spawn-protection seconds remaining — renders the shield bubble. */
  invuln?: number;
  /** Respawn materialize 1→0 — scale/emissive pop. */
  spawnFlash?: number;
  /** Banking roll (radians) while riding a curved rail path. */
  railBank?: number;
}

const geoCache = new Map<string, THREE.BufferGeometry>();

const rounded = (w: number, h: number, d: number, radius = 0.04): THREE.BufferGeometry => {
  const key = `${w}|${h}|${d}|${radius}`;
  const found = geoCache.get(key);
  if (found) return found;
  const g = new RoundedBoxGeometry(w, h, d, 2, Math.min(radius, Math.min(w, h, d) * 0.35));
  geoCache.set(key, g);
  return g;
};

const capsule = (r: number, len: number): THREE.BufferGeometry => {
  const key = `cap|${r}|${len}`;
  const found = geoCache.get(key);
  if (found) return found;
  const g = new THREE.CapsuleGeometry(r, len, 4, 8);
  geoCache.set(key, g);
  return g;
};

export class PlayerModel {
  root: THREE.Group;
  body: THREE.Group;
  head: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  shinL: THREE.Group;
  shinR: THREE.Group;
  weaponHolder: THREE.Group;
  private materials: THREE.MeshStandardMaterial[] = [];
  private accentMat: THREE.MeshStandardMaterial;
  private helmetMat: THREE.MeshStandardMaterial;
  private visorMat: THREE.MeshStandardMaterial;
  private accentBase: number;
  private backVariants: THREE.Group[] = [];
  private team: Team;
  private phase = 0;
  private flash = 0;
  private currentWeapon: WeaponId | null = null;
  private currentAccent: number | null = null;
  private currentModelKey = '';
  private weaponGroup: THREE.Group | null = null;
  private weaponStance: WeaponStance = stanceFor('vector');
  private weaponIsMelee = false;
  private readonly attackPose: AttackPose = createAttackPose();
  private readonly armRBasePos = new THREE.Vector3();
  private readonly armLBasePos = new THREE.Vector3();
  /** Weapon-draw animation timer — resets on weapon swap. */
  private drawT = 1;
  private ring: THREE.Mesh;
  private emblem: THREE.Mesh;
  private shield: THREE.Mesh;

  constructor(team: Team, accentColor?: number) {
    this.team = team;
    const color = accentColor ?? TEAM_INFO[team].color;
    this.root = new THREE.Group();
    this.root.name = 'player';

    const mk = (c: number, metal: number, rough: number, emissive = 0, ei = 0): THREE.MeshStandardMaterial => {
      const m = new THREE.MeshStandardMaterial({
        color: c,
        metalness: metal,
        roughness: rough,
        emissive: emissive || 0x000000,
        emissiveIntensity: ei,
      });
      addRimLight(m, 0x9fd8ff, 2.6);
      this.materials.push(m);
      return m;
    };
    const suit = mk(0x1b2735, 0.35, 0.62);
    const armor = mk(0xd7e6f2, 0.55, 0.34);
    const dark = mk(0x0d151f, 0.7, 0.4);
    const teamPlate = mk(color, 0.55, 0.3, color, 0.35);
    this.accentMat = mk(color, 0.2, 0.28, color, 2.6);
    this.accentBase = color;
    this.helmetMat = mk(0xd7e6f2, 0.55, 0.34);
    this.visorMat = mk(0xaef6ff, 0.15, 0.08, 0xbdf6ff, 2.2);
    const visor = this.visorMat;
    const rubber = mk(0x0a0f16, 0.05, 0.95);
    const under = mk(0x111a26, 0.3, 0.7);

    this.body = new THREE.Group();
    this.body.position.y = 0;
    this.root.add(this.body);

    // hips — pelvis block + belt with pouches and a thigh holster
    const hips = new THREE.Mesh(rounded(0.42, 0.24, 0.28, 0.06), suit);
    hips.position.y = 0.94;
    this.body.add(hips);
    const belt = new THREE.Mesh(rounded(0.46, 0.08, 0.3, 0.03), teamPlate);
    belt.position.y = 1.04;
    this.body.add(belt);
    const buckle = new THREE.Mesh(rounded(0.09, 0.05, 0.03, 0.01), dark);
    buckle.position.set(0, 1.04, 0.16);
    this.body.add(buckle);
    // belt pouches — left hip utility, right thigh holster
    for (const [px, pz, pw] of [[-0.19, 0.02, 0.12], [0.19, 0.02, 0.1]] as const) {
      const pouch = new THREE.Mesh(rounded(pw, 0.12, 0.09, 0.025), under);
      pouch.position.set(px, 0.95, pz);
      this.body.add(pouch);
      const pouchFlap = new THREE.Mesh(rounded(pw * 0.9, 0.03, 0.08, 0.01), teamPlate);
      pouchFlap.position.set(px, 1.02, pz + 0.005);
      this.body.add(pouchFlap);
    }

    // torso — layered: chest plate, abdominal cage, traps
    const torso = new THREE.Mesh(rounded(0.58, 0.4, 0.34, 0.08), armor);
    torso.position.y = 1.36;
    this.body.add(torso);
    const abdomen = new THREE.Mesh(rounded(0.44, 0.2, 0.3, 0.06), suit);
    abdomen.position.y = 1.12;
    this.body.add(abdomen);
    // ab plate ridges
    for (let i = 0; i < 3; i++) {
      const ab = new THREE.Mesh(rounded(0.3 - i * 0.03, 0.028, 0.02, 0.008), under);
      ab.position.set(0, 1.17 - i * 0.05, 0.16);
      this.body.add(ab);
    }
    // traps / collar
    const traps = new THREE.Mesh(rounded(0.5, 0.1, 0.26, 0.04), armor);
    traps.position.set(0, 1.56, 0);
    this.body.add(traps);
    // chest plate — layered front armour
    const chest = new THREE.Mesh(rounded(0.4, 0.3, 0.06, 0.03), teamPlate);
    chest.position.set(0, 1.4, 0.18);
    this.body.add(chest);
    const chestUpper = new THREE.Mesh(rounded(0.36, 0.12, 0.05, 0.025), armor);
    chestUpper.position.set(0, 1.52, 0.17);
    this.body.add(chestUpper);
    // pec split line + sternum glow strip
    const sternum = new THREE.Mesh(rounded(0.03, 0.22, 0.02, 0.008), this.accentMat);
    sternum.position.set(0, 1.38, 0.215);
    this.body.add(sternum);
    const chestCore = new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 10), this.accentMat);
    chestCore.position.set(0, 1.42, 0.22);
    this.body.add(chestCore);
    // chest vents under the plate
    const vent = dkVent(armor, dark, 0.22, 0.07, 4);
    vent.position.set(0, 1.22, 0.165);
    this.body.add(vent);
    const waist = new THREE.Mesh(rounded(0.34, 0.18, 0.26, 0.05), suit);
    waist.position.y = 1.08;
    this.body.add(waist);

    // shoulders (asymmetric per team so silhouettes differ)
    const shoulderGeo = rounded(0.22, 0.18, 0.32, 0.06);
    const shL = new THREE.Mesh(shoulderGeo, armor);
    shL.position.set(-0.36, 1.52, 0);
    this.body.add(shL);
    const shR = new THREE.Mesh(shoulderGeo, armor);
    shR.position.set(0.36, 1.52, 0);
    this.body.add(shR);
    const padL = new THREE.Mesh(rounded(0.18, 0.1, 0.24, 0.04), teamPlate);
    padL.position.set(-0.38, 1.6, 0);
    this.body.add(padL);
    const padR = new THREE.Mesh(rounded(0.18, 0.1, 0.24, 0.04), teamPlate);
    padR.position.set(0.38, 1.6, 0);
    this.body.add(padR);
    // pauldron rim + bolt circles
    for (const sx of [-1, 1]) {
      const rim = new THREE.Mesh(rounded(0.2, 0.03, 0.3, 0.01), dark);
      rim.position.set(sx * 0.37, 1.63, 0);
      this.body.add(rim);
      const bolts = dkBoltCircle(dark, under, 0.09, 4, 0.005);
      bolts.position.set(sx * 0.37, 1.66, 0.1);
      bolts.rotation.x = -Math.PI / 2;
      this.body.add(bolts);
    }
    if (team === 0) {
      const fin = new THREE.Mesh(rounded(0.04, 0.22, 0.18, 0.02), this.accentMat);
      fin.position.set(0, 1.66, -0.1);
      fin.rotation.x = -0.35;
      this.body.add(fin);
    } else {
      const hornGeo = new THREE.ConeGeometry(0.035, 0.24, 6);
      const hL = new THREE.Mesh(hornGeo, this.accentMat);
      hL.position.set(-0.18, 1.76, 0);
      hL.rotation.z = 0.55;
      this.body.add(hL);
      const hR = new THREE.Mesh(hornGeo, this.accentMat);
      hR.position.set(0.18, 1.76, 0);
      hR.rotation.z = -0.55;
      this.body.add(hR);
    }

    // head — helmet shell, visor assembly, jaw guard, ear pods, crest
    this.head = new THREE.Group();
    this.head.position.y = 1.72;
    this.body.add(this.head);
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.19, 18, 14), this.helmetMat);
    helmet.scale.set(1, 1.08, 1.04);
    this.head.add(helmet);
    // helmet rear shell + side pods
    const helmBack = new THREE.Mesh(rounded(0.3, 0.26, 0.12, 0.05), this.helmetMat);
    helmBack.position.set(0, 0.02, -0.12);
    this.head.add(helmBack);
    for (const sx of [-1, 1]) {
      const pod = new THREE.Mesh(rounded(0.07, 0.14, 0.12, 0.03), this.helmetMat);
      pod.position.set(sx * 0.2, 0.0, -0.02);
      this.head.add(pod);
      const podDot = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 6), this.accentMat);
      podDot.position.set(sx * 0.2, 0.06, -0.09);
      this.head.add(podDot);
    }
    // visor — frame + tinted glass + brow ridge
    const visorMesh = new THREE.Mesh(rounded(0.28, 0.1, 0.1, 0.035), visor);
    visorMesh.position.set(0, 0.01, 0.145);
    this.head.add(visorMesh);
    const visorFrame = new THREE.Mesh(rounded(0.3, 0.03, 0.03, 0.012), dark);
    visorFrame.position.set(0, 0.075, 0.15);
    this.head.add(visorFrame);
    const jaw = new THREE.Mesh(rounded(0.22, 0.1, 0.16, 0.04), suit);
    jaw.position.set(0, -0.1, 0.06);
    this.head.add(jaw);
    const chin = new THREE.Mesh(rounded(0.14, 0.06, 0.06, 0.02), dark);
    chin.position.set(0, -0.15, 0.14);
    this.head.add(chin);
    const crown = new THREE.Mesh(rounded(0.2, 0.05, 0.24, 0.02), teamPlate);
    crown.position.set(0, 0.14, -0.02);
    this.head.add(crown);
    // crest fin ridge
    const crest = new THREE.Mesh(rounded(0.02, 0.1, 0.26, 0.008), this.accentMat);
    crest.position.set(0, 0.2, -0.02);
    this.head.add(crest);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.1, 8), dark);
    neck.position.y = 1.62;
    this.body.add(neck);
    // comm antenna
    const ant = dkAntenna(dark, this.accentMat, 0.22, 0.006);
    ant.position.set(0.14, 0.24, -0.14);
    ant.rotation.z = -0.2;
    this.head.add(ant);

    // back magnet unit — housing, twin coils, vents, cables, status light
    const back = new THREE.Mesh(rounded(0.34, 0.42, 0.16, 0.05), dark);
    back.position.set(0, 1.37, -0.25);
    this.body.add(back);
    const backPlate = new THREE.Mesh(rounded(0.3, 0.34, 0.04, 0.02), armor);
    backPlate.position.set(0, 1.37, -0.34);
    this.body.add(backPlate);
    for (const side of [-1, 1]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.018, 8, 18), this.accentMat);
      ring.position.set(side * 0.11, 1.4, -0.35);
      this.body.add(ring);
      const vent = new THREE.Mesh(rounded(0.05, 0.2, 0.03, 0.01), teamPlate);
      vent.position.set(side * 0.13, 1.26, -0.31);
      this.body.add(vent);
    }
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 10), this.accentMat);
    core.position.set(0, 1.44, -0.35);
    this.body.add(core);
    // rear vents + cable runs down to the belt
    const rearVent = dkVent(armor, dark, 0.2, 0.1, 5);
    rearVent.position.set(0, 1.14, -0.34);
    rearVent.rotation.y = Math.PI;
    this.body.add(rearVent);
    const cableL = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.34, 6), rubber);
    cableL.position.set(-0.15, 1.12, -0.33);
    cableL.rotation.x = 0.12;
    this.body.add(cableL);
    const cableR = cableL.clone();
    cableR.position.x = 0.15;
    this.body.add(cableR);

    // armory back-unit variants (hidden until selected via setCharacterStyle)
    const mkBackVariant = (build: (g: THREE.Group) => void): THREE.Group => {
      const g = new THREE.Group();
      build(g);
      g.visible = false;
      this.body.add(g);
      this.backVariants.push(g);
      return g;
    };
    // V1 — twin thruster pods
    mkBackVariant((g) => {
      for (const side of [-1, 1]) {
        const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.065, 0.3, 8), dark);
        pod.rotation.x = Math.PI / 2;
        pod.position.set(side * 0.16, 1.3, -0.42);
        g.add(pod);
        const tip = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 8), this.accentMat);
        tip.position.set(side * 0.16, 1.3, -0.58);
        g.add(tip);
      }
    });
    // V2 — antenna array
    mkBackVariant((g) => {
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.02, 0.5, 6), dark);
      mast.position.set(0, 1.72, -0.3);
      g.add(mast);
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), this.accentMat);
      tip.position.set(0, 1.98, -0.3);
      g.add(tip);
      const dish = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.12, 8), armor);
      dish.rotation.x = Math.PI;
      dish.position.set(0, 1.62, -0.32);
      g.add(dish);
    });
    // V3 — wing array
    mkBackVariant((g) => {
      for (const side of [-1, 1]) {
        const wing = new THREE.Mesh(rounded(0.3, 0.03, 0.16, 0.015), armor);
        wing.position.set(side * 0.3, 1.52, -0.28);
        wing.rotation.z = side * -0.25;
        g.add(wing);
        const edge = new THREE.Mesh(rounded(0.26, 0.02, 0.03, 0.01), this.accentMat);
        edge.position.set(side * 0.32, 1.52, -0.22);
        edge.rotation.z = side * -0.25;
        g.add(edge);
      }
    });

    // arms — deltoid cap, tapered upper arm, elbow joint, bracer forearm,
    // wrist cuff, articulated glove (palm + fingers + thumb)
    const buildArm = (side: number): THREE.Group => {
      const g = new THREE.Group();
      g.position.set(side * 0.34, 1.5, 0);
      // deltoid cap overlapping the pauldron
      const delt = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 10), armor);
      delt.scale.set(1, 0.85, 1);
      delt.position.y = 0.02;
      g.add(delt);
      const upper = new THREE.Mesh(capsule(0.075, 0.24), suit);
      upper.position.y = -0.17;
      g.add(upper);
      // bicech tracer stripe
      const bicep = new THREE.Mesh(rounded(0.02, 0.16, 0.02, 0.008), teamPlate);
      bicep.position.set(0, -0.16, 0.075);
      g.add(bicep);
      const elbow = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), dark);
      elbow.position.y = -0.34;
      g.add(elbow);
      const elbowRing = new THREE.Mesh(new THREE.TorusGeometry(0.078, 0.012, 6, 14), teamPlate);
      elbowRing.rotation.x = Math.PI / 2;
      elbowRing.position.y = -0.33;
      g.add(elbowRing);
      const fore = new THREE.Mesh(rounded(0.12, 0.28, 0.13, 0.035), armor);
      fore.position.y = -0.5;
      g.add(fore);
      // forearm bracer plates (top + outer)
      const bracerTop = new THREE.Mesh(rounded(0.1, 0.2, 0.02, 0.01), dark);
      bracerTop.position.set(0, -0.5, 0.07);
      g.add(bracerTop);
      const bracerOut = new THREE.Mesh(rounded(0.02, 0.2, 0.1, 0.008), dark);
      bracerOut.position.set(side * 0.075, -0.5, 0.01);
      g.add(bracerOut);
      const wrist = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.06, 0.05, 8), rubber);
      wrist.position.y = -0.64;
      g.add(wrist);
      // glove — palm + 3 finger blocks curled + thumb
      const palm = new THREE.Mesh(rounded(0.12, 0.13, 0.14, 0.04), teamPlate);
      palm.position.y = -0.72;
      g.add(palm);
      for (let i = 0; i < 3; i++) {
        const f = new THREE.Mesh(rounded(0.032, 0.075, 0.045, 0.012), under);
        f.position.set(-0.038 + i * 0.038, -0.79, 0.055);
        f.rotation.x = 0.5;
        g.add(f);
      }
      const thumb = new THREE.Mesh(rounded(0.035, 0.06, 0.045, 0.012), under);
      thumb.position.set(side * 0.065, -0.76, 0.03);
      thumb.rotation.z = side * -0.5;
      thumb.rotation.x = 0.4;
      g.add(thumb);
      const knuckle = new THREE.Mesh(rounded(0.05, 0.04, 0.06, 0.01), this.accentMat);
      knuckle.position.set(0, -0.74, 0.1);
      g.add(knuckle);
      return g;
    };
    this.armL = buildArm(-1);
    this.armR = buildArm(1);
    this.body.add(this.armL);
    this.body.add(this.armR);
    this.armRBasePos.copy(this.armR.position);
    this.armLBasePos.copy(this.armL.position);

    this.weaponHolder = new THREE.Group();
    this.weaponHolder.position.set(0, -0.68, 0.06);
    this.weaponHolder.rotation.x = Math.PI / 2;
    this.armR.add(this.weaponHolder);

    // legs — thigh plate, knee guard, armored shin, detailed boot
    const buildLeg = (side: number): { hip: THREE.Group; shin: THREE.Group } => {
      const g = new THREE.Group();
      g.position.set(side * 0.13, 0.94, 0);
      const thigh = new THREE.Mesh(rounded(0.17, 0.4, 0.19, 0.045), suit);
      thigh.position.y = -0.2;
      g.add(thigh);
      // thigh front plate
      const thighPlate = new THREE.Mesh(rounded(0.14, 0.3, 0.03, 0.015), armor);
      thighPlate.position.set(0, -0.2, 0.09);
      g.add(thighPlate);
      const knee = new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 8), dark);
      knee.position.y = -0.4;
      g.add(knee);
      // knee guard cap
      const kneeGuard = new THREE.Mesh(rounded(0.12, 0.1, 0.06, 0.03), armor);
      kneeGuard.position.set(0, -0.42, 0.07);
      g.add(kneeGuard);
      const shin = new THREE.Group();
      shin.position.y = -0.4;
      const shinMesh = new THREE.Mesh(rounded(0.15, 0.36, 0.17, 0.04), armor);
      shinMesh.position.y = -0.2;
      shin.add(shinMesh);
      // shin side vents
      for (const sx of [-1, 1]) {
        const sv = new THREE.Mesh(rounded(0.02, 0.18, 0.05, 0.008), dark);
        sv.position.set(sx * 0.085, -0.22, 0.02);
        shin.add(sv);
      }
      // boot — foot, toe cap, heel counter, sole, tread, ankle cuff
      const boot = new THREE.Mesh(rounded(0.19, 0.14, 0.32, 0.05), dark);
      boot.position.set(0, -0.42, 0.06);
      shin.add(boot);
      const toe = new THREE.Mesh(rounded(0.17, 0.1, 0.12, 0.04), armor);
      toe.position.set(0, -0.44, 0.2);
      shin.add(toe);
      const heel = new THREE.Mesh(rounded(0.16, 0.12, 0.08, 0.03), dark);
      heel.position.set(0, -0.44, -0.08);
      shin.add(heel);
      const sole = new THREE.Mesh(rounded(0.2, 0.035, 0.36, 0.015), rubber);
      sole.position.set(0, -0.51, 0.05);
      shin.add(sole);
      // tread ribs on the sole
      for (let i = 0; i < 3; i++) {
        const rib = new THREE.Mesh(rounded(0.18, 0.012, 0.02, 0.004), under);
        rib.position.set(0, -0.53, -0.04 + i * 0.09);
        shin.add(rib);
      }
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.095, 0.09, 8), rubber);
      cuff.position.y = -0.36;
      shin.add(cuff);
      const bootGlow = new THREE.Mesh(rounded(0.1, 0.03, 0.12, 0.01), this.accentMat);
      bootGlow.position.set(0, -0.4, 0.19);
      shin.add(bootGlow);
      g.add(shin);
      return { hip: g, shin };
    };
    const l = buildLeg(-1);
    const r = buildLeg(1);
    this.legL = l.hip;
    this.legR = r.hip;
    this.shinL = l.shin;
    this.shinR = r.shin;
    this.body.add(this.legL);
    this.body.add(this.legR);

    // team ring under the character
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(0.44, 0.55, 28),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.5,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    );
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.015;
    this.root.add(this.ring);

    // floating team emblem
    const shape = new THREE.Shape();
    if (team === 0) {
      shape.moveTo(0, 0.09);
      shape.lineTo(0.075, 0);
      shape.lineTo(0, -0.09);
      shape.lineTo(-0.075, 0);
      shape.closePath();
    } else {
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + Math.PI / 2;
        const x = Math.cos(a) * 0.08;
        const y = Math.sin(a) * 0.08;
        if (i === 0) shape.moveTo(x, y);
        else shape.lineTo(x, y);
      }
      shape.closePath();
    }
    this.emblem = new THREE.Mesh(
      new THREE.ShapeGeometry(shape),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    );
    this.emblem.position.y = 2.16;
    this.root.add(this.emblem);

    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    this.ring.castShadow = false;
    this.ring.receiveShadow = false;
    this.emblem.castShadow = false;

    // spawn-protection bubble (shown while invulnerable after respawn)
    this.shield = new THREE.Mesh(
      new THREE.SphereGeometry(0.95, 20, 14),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    );
    this.shield.position.y = 1.02;
    this.shield.visible = false;
    this.shield.castShadow = false;
    this.shield.receiveShadow = false;
    this.root.add(this.shield);
  }

  setWeapon(id: WeaponId, accentColor?: number, arsenalModel?: ArsenalModel | null): void {
    const accent = accentColor ?? TEAM_INFO[this.team].color;
    const modelKey = arsenalModel ? JSON.stringify(arsenalModel) : '';
    if (this.currentWeapon === id && this.currentAccent === accent && this.currentModelKey === modelKey && this.weaponGroup) return;
    this.currentWeapon = id;
    this.currentAccent = accent;
    this.currentModelKey = modelKey;
    if (this.weaponGroup) {
      this.weaponHolder.remove(this.weaponGroup);
      this.weaponGroup.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
    }
    this.weaponStance = stanceFor(id);
    this.weaponIsMelee = isMeleeId(id);
    this.drawT = 0;
    const g = buildWeaponModel(id, accent, arsenalModel ?? null);
    g.scale.setScalar(0.95);
    this.weaponGroup = g;
    this.weaponHolder.add(g);
  }

  setAccent(color: number): void {
    this.accentBase = color;
    this.accentMat.color.setHex(color);
    this.accentMat.emissive.setHex(color);
  }

  /** Apply armory character style picks (helmet / visor / suit accent / back unit). */
  setCharacterStyle(style: { helmet: number; visor: number; suitAccent: number; backUnit: number }): void {
    const helmet = characterStyleColor(style.helmet);
    if (helmet) {
      this.helmetMat.color.setHex(helmet);
      this.helmetMat.emissive.setHex(helmet);
    } else {
      this.helmetMat.color.setHex(0xd7e6f2);
      this.helmetMat.emissive.setHex(0x000000);
    }
    const visor = characterStyleColor(style.visor);
    if (visor) {
      this.visorMat.color.setHex(visor);
      this.visorMat.emissive.setHex(visor);
    } else {
      this.visorMat.color.setHex(0xaef6ff);
      this.visorMat.emissive.setHex(0xbdf6ff);
    }
    const accent = characterStyleColor(style.suitAccent);
    if (accent) {
      this.accentMat.color.setHex(accent);
      this.accentMat.emissive.setHex(accent);
    } else {
      this.accentMat.color.setHex(this.accentBase);
      this.accentMat.emissive.setHex(this.accentBase);
    }
    this.backVariants.forEach((g, i) => {
      g.visible = style.backUnit === i + 1;
    });
  }

  hitFlash(): void {
    this.flash = 0.14;
  }

  update(dt: number, s: AnimState): void {
    this.flash = Math.max(0, this.flash - dt);
    const flashAmt = this.flash > 0 ? this.flash / 0.14 : 0;
    const pop = s.spawnFlash ?? 0;
    // charge tiers: accent glow intensifies and shimmers at HIGH/MAX charge
    const chg = s.charge ?? 0;
    const chargeGlow =
      chg * 4.5 + (chg >= 0.7 ? Math.sin(s.time * 20) * 0.9 : chg >= 0.35 ? Math.sin(s.time * 12) * 0.4 : 0);
    for (const m of this.materials) {
      m.emissiveIntensity = (m === this.accentMat ? 2.6 + flashAmt * 4 + chargeGlow : flashAmt * 1.5) + pop * 1.8;
      if (m !== this.accentMat) m.emissive.setRGB(flashAmt * 0.9 + pop * 0.5, flashAmt * 0.95 + pop * 0.7, flashAmt + pop);
    }

    // spawn-protection bubble
    const inv = s.invuln ?? 0;
    if (this.shield) {
      if (inv > 0.05 && !s.dead) {
        this.shield.visible = true;
        const sm = this.shield.material as THREE.MeshBasicMaterial;
        sm.opacity = 0.10 + Math.min(0.10, inv * 0.04) + Math.sin(s.time * 9) * 0.03;
        this.shield.scale.setScalar(1 + Math.sin(s.time * 7) * 0.025);
      } else {
        this.shield.visible = false;
      }
    }
    // respawn materialize pop (spawnFlash decays 1→0)
    if (pop > 0.01) {
      this.root.scale.setScalar(1 + pop * 0.28);
    } else if (this.root.scale.x !== 1) {
      this.root.scale.setScalar(1);
    }

    if (s.dead) {
      this.body.rotation.z = THREE.MathUtils.lerp(this.body.rotation.z, 1.45, 1 - Math.exp(-dt * 8));
      this.body.position.y = THREE.MathUtils.lerp(this.body.position.y, -0.55, 1 - Math.exp(-dt * 8));
      this.body.position.x = THREE.MathUtils.lerp(this.body.position.x, 0.4, 1 - Math.exp(-dt * 6));
      this.ring.visible = false;
      this.emblem.visible = false;
      return;
    }
    this.ring.visible = true;
    this.emblem.visible = true;
    this.body.rotation.z = THREE.MathUtils.lerp(this.body.rotation.z, 0, 1 - Math.exp(-dt * 10));
    // rail banking: lean the torso into the curve (local Z = lateral roll)
    if (s.railBank) this.body.rotation.z += s.railBank * 0.85;
    this.body.position.x = 0;

    const speedFactor = Math.min(1, s.speed / 8);
    const moving = speedFactor > 0.05 && s.grounded && !s.sliding;
    this.phase += dt * (4.2 + s.speed * 0.55) * (moving ? 1 : 0);
    const swing = Math.sin(this.phase) * 0.72 * speedFactor;

    if (s.sliding) {
      this.body.position.y = THREE.MathUtils.lerp(this.body.position.y, -0.42, 1 - Math.exp(-dt * 14));
      this.body.rotation.x = THREE.MathUtils.lerp(this.body.rotation.x, -0.9, 1 - Math.exp(-dt * 14));
      this.legL.rotation.x = -1.2;
      this.legR.rotation.x = 0.3;
      this.shinL.rotation.x = 1.4;
      this.shinR.rotation.x = 0.4;
      this.armL.rotation.x = 0.9;
      this.armR.rotation.x = 0.5;
    } else if (!s.grounded) {
      // ---- AIRBORNE: real jump/fall pose. Legs tuck on the way up and reach
      // on the way down; arms spread for balance with a light flutter so the
      // silhouette reads as flying instead of arms rotating in place.
      const rising = s.vy > 1.2;
      const falling = s.vy < -1.2;
      const flutter = Math.sin(s.time * 6.5) * 0.07 + Math.sin(s.time * 11.3) * 0.04;
      this.body.position.y = THREE.MathUtils.lerp(this.body.position.y, 0.02, 1 - Math.exp(-dt * 8));
      this.body.rotation.x = THREE.MathUtils.lerp(
        this.body.rotation.x,
        (rising ? -0.16 : falling ? 0.14 : 0.02) + speedFactor * 0.16,
        1 - Math.exp(-dt * 8),
      );
      // legs: symmetric tuck while rising, reaching while falling
      const legTuck = rising ? -0.95 : falling ? 0.12 : -0.35;
      const shinTuck = rising ? 1.25 : falling ? 0.15 : 0.6;
      this.legL.rotation.x = THREE.MathUtils.lerp(this.legL.rotation.x, legTuck, 1 - Math.exp(-dt * 10));
      this.legR.rotation.x = THREE.MathUtils.lerp(this.legR.rotation.x, legTuck * 0.85, 1 - Math.exp(-dt * 10));
      this.shinL.rotation.x = THREE.MathUtils.lerp(this.shinL.rotation.x, shinTuck, 1 - Math.exp(-dt * 10));
      this.shinR.rotation.x = THREE.MathUtils.lerp(this.shinR.rotation.x, shinTuck * 0.8, 1 - Math.exp(-dt * 10));
      // arms out for balance, trailing slightly; flutter keeps it alive
      const armOut = 0.85;
      const armBack = rising ? -0.35 : falling ? -0.15 : -0.5;
      this.armL.rotation.x = THREE.MathUtils.lerp(this.armL.rotation.x, armBack + flutter, 1 - Math.exp(-dt * 8));
      this.armR.rotation.x = THREE.MathUtils.lerp(this.armR.rotation.x, armBack - flutter, 1 - Math.exp(-dt * 8));
      this.armL.rotation.z = THREE.MathUtils.lerp(this.armL.rotation.z, -armOut + flutter * 0.5, 1 - Math.exp(-dt * 8));
      this.armR.rotation.z = THREE.MathUtils.lerp(this.armR.rotation.z, armOut - flutter * 0.5, 1 - Math.exp(-dt * 8));
    } else {
      // idle breathing — a stopped character should still feel alive:
      // slow chest rise, weight shift and a drifting head
      const idleK = speedFactor <= 0.05 && s.grounded && !s.sliding ? 1 : 0;
      const breath = Math.sin(s.time * 1.7) * idleK;
      this.body.position.y = Math.sin(this.phase * 2) * 0.028 * speedFactor + breath * 0.012;
      this.body.scale.y = 1 + breath * 0.008;
      this.body.rotation.x = THREE.MathUtils.lerp(this.body.rotation.x, speedFactor * 0.1, 1 - Math.exp(-dt * 8));
      this.legL.rotation.x = swing;
      this.legR.rotation.x = -swing;
      this.shinL.rotation.x = Math.max(0, -Math.sin(this.phase)) * 0.85;
      this.shinR.rotation.x = Math.max(0, Math.sin(this.phase)) * 0.85;
      this.armL.rotation.x = -swing * 0.7;
      this.armR.rotation.x = swing * 0.35;
      this.armL.rotation.z = 0;
      this.armR.rotation.z = 0;
    }

    const aim = THREE.MathUtils.clamp(s.aim, 0, 1);
    if (!s.sliding) {
      const armPitch = -1.35 + s.pitch * 0.9 - s.firing * 0.25;
      this.armR.rotation.x = THREE.MathUtils.lerp(this.armR.rotation.x, armPitch, aim);
      this.armR.rotation.z = THREE.MathUtils.lerp(this.armR.rotation.z, -0.06, aim);
      this.armL.rotation.x = THREE.MathUtils.lerp(this.armL.rotation.x, -1.2 + s.pitch * 0.7, aim * 0.9);
      this.armL.rotation.z = THREE.MathUtils.lerp(this.armL.rotation.z, 0.55, aim);
    }

    this.head.rotation.x = THREE.MathUtils.clamp(-s.pitch * 0.5, -0.55, 0.55);
    // idle head drift — slow look-around when not aiming
    const idleHead = speedFactor <= 0.05 && s.grounded && !s.sliding && s.aim < 0.3 ? 1 : 0;
    this.head.rotation.y = THREE.MathUtils.lerp(
      this.head.rotation.y,
      Math.sin(s.time * 0.45) * 0.35 + Math.sin(s.time * 0.13) * 0.2,
      idleHead * (1 - Math.exp(-dt * 3)),
    );
    this.body.rotation.x += THREE.MathUtils.clamp(-s.pitch * 0.12, -0.1, 0.1);

    if (s.reloading > 0) {
      this.armL.rotation.x = -1.0 + Math.sin(s.time * 12) * 0.2;
    }

    // ---- weapon draw-in: weapon + arms rise from a lowered carry pose
    this.drawT = Math.min(1, this.drawT + dt / 0.45);
    if (this.drawT < 1 && this.weaponGroup) {
      const k = 1 - Math.pow(1 - this.drawT, 3);
      const inv = 1 - k;
      this.weaponGroup.position.y = -inv * 0.3;
      this.weaponGroup.rotation.z = inv * 0.4;
      this.armR.rotation.x += inv * 0.7;
      this.armL.rotation.x += inv * 0.4;
    } else if (this.weaponGroup) {
      this.weaponGroup.position.y = 0;
      this.weaponGroup.rotation.z = 0;
    }

    // ---- WEAPON STANCE: per-weapon two-hand hold. Always blended in (not just
    // while aiming) so characters visibly carry every weapon with both hands;
    // aiming blends to the full stance on top.
    const st = this.weaponStance;
    const aimK = THREE.MathUtils.clamp(s.aim, 0, 1);
    const holdK = Math.max(aimK, this.weaponIsMelee ? 0.65 : 0.4);
    if (holdK > 0.01) {
      // left arm support grip — reaches toward the weapon's fore grip
      this.armL.rotation.x += st.armL.dx * holdK;
      this.armL.rotation.z += st.armL.dz * holdK;
      this.armR.rotation.x += st.armR.dx * holdK;
      this.armR.rotation.z += st.armR.dz * holdK;
      // weapon sits between the hands: holder offset + tilt
      this.weaponHolder.position.set(0, -0.68 + st.holder.y * holdK, 0.06 + st.holder.z * holdK);
      this.weaponHolder.rotation.x = Math.PI / 2 + st.holder.rx * holdK;
      this.weaponHolder.rotation.y = st.holder.ry * holdK;
      this.weaponHolder.rotation.z = st.holder.rz * holdK;
      // torso lean into the weapon's weight/balance — aim-only so the body
      // axis stays upright while just carrying the weapon
      this.body.rotation.z += st.lean.z * aimK;
      this.body.rotation.x += st.lean.x * aimK;
    } else {
      this.weaponHolder.position.set(0, -0.68, 0.06);
      this.weaponHolder.rotation.x = Math.PI / 2;
      this.weaponHolder.rotation.y = 0;
      this.weaponHolder.rotation.z = 0;
      this.body.rotation.z *= 0.9;
    }

    // ---- MELEE ATTACK: per-weapon swing pose. The weapon is a child of
    // armR, so driving the ARM (rotation + shoulder offset) carries the
    // weapon with the hand — it can never leave the grip. The weapon holder
    // only gets a small whip on top, and the torso twists into the swing.
    const hasAtk = !!(s.attack && s.attack.phase > 0 && s.attack.phase < 1);
    if (hasAtk && s.attack) {
      meleePose(s.attack.kind, s.attack.phase, s.attack.stage, s.attack.charged, this.attackPose);
    }
    {
      const p = hasAtk ? this.attackPose : null;
      const hx = p?.hx ?? 0, hy = p?.hy ?? 0, hz = p?.hz ?? 0;
      const arx = p?.arx ?? 0, arz = p?.arz ?? 0, alx = p?.alx ?? 0, alz = p?.alz ?? 0;
      const hrx = p?.hrx ?? 0, hry = p?.hry ?? 0, hrz = p?.hrz ?? 0;
      const brx = p?.brx ?? 0, bry = p?.bry ?? 0, brz = p?.brz ?? 0;
      this.armR.rotation.x += arx;
      this.armR.rotation.z += arz;
      this.armR.position.set(
        this.armRBasePos.x + hx * 0.55,
        this.armRBasePos.y + hy * 0.55,
        this.armRBasePos.z + hz * 0.55,
      );
      this.armL.rotation.x += alx;
      this.armL.rotation.z += alz;
      this.armL.position.set(
        this.armLBasePos.x + hx * 0.3,
        this.armLBasePos.y + hy * 0.3,
        this.armLBasePos.z + hz * 0.3,
      );
      // residual weapon articulation — small enough to stay inside the hand
      this.weaponHolder.rotation.x += hrx * 0.22;
      this.weaponHolder.rotation.y += hry * 0.22;
      this.weaponHolder.rotation.z += hrz * 0.22;
      this.weaponHolder.position.x += hx * 0.12;
      this.weaponHolder.position.y += hy * 0.12;
      this.weaponHolder.position.z += hz * 0.12;
      this.body.rotation.x += brx * 0.55;
      this.body.rotation.z += brz * 0.55;
      // TYPHOON FALL spins the whole body — bry carries a full revolution
      this.body.rotation.y = bry * (s.attack?.kind === 'typhoon' ? 1 : 0.55); // absolute — body yaw is otherwise unused
    }

    // transformable weapon parts (e.g. SHIFT BLADE telescoping segments)
    if (this.weaponGroup) {
      const parts = this.weaponGroup.userData.extendParts as
        | { obj: THREE.Object3D; base: THREE.Vector3; dist: number }[]
        | undefined;
      if (parts) {
        const ext = s.charge ?? 0;
        for (const p of parts) {
          p.obj.position.set(p.base.x, p.base.y, p.base.z + p.dist * ext);
        }
      }
    }

    this.emblem.rotation.y = s.time * 1.2;
    this.emblem.position.y = 2.16 + Math.sin(s.time * 2) * 0.03;
    (this.ring.material as THREE.MeshBasicMaterial).opacity = 0.35 + Math.sin(s.time * 3) * 0.08;
  }

  setVisible(v: boolean): void {
    this.root.visible = v;
  }

  dispose(): void {
    this.root.removeFromParent();
    this.materials.forEach((m) => m.dispose());
    (this.ring.material as THREE.Material).dispose();
    this.ring.geometry.dispose();
    (this.emblem.material as THREE.Material).dispose();
    this.emblem.geometry.dispose();
    (this.shield.material as THREE.Material).dispose();
    this.shield.geometry.dispose();
    if (this.weaponGroup) {
      this.weaponGroup.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
    }
  }
}

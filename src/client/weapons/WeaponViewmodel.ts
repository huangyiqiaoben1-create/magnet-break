import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { WeaponId } from '../../shared/types';
import type { ArsenalModel } from '../../shared/arsenal';
import { WEAPONS } from '../../shared/gameData';
import { isMeleeId } from '../../shared/weapons';
import { buildWeaponModel } from './WeaponModels';
import { FORGE_MELEE_CLASSES } from './WeaponForge';

export interface ViewmodelState {
  weapon: WeaponId;
  viewBlend: number;
  recoil: number;
  reloading: boolean;
  reloadProgress: number;
  charge: number;
  aiming: boolean;
  speed: number;
  grounded: boolean;
  time: number;
  overheated: boolean;
  /** BATTLE EVOLUTION: arsenal accent colour + model params for the active weapon. */
  accent?: number;
  model?: ArsenalModel | null;
}

export class WeaponViewmodel {
  private camera: THREE.PerspectiveCamera;
  private root: THREE.Group;
  private holder: THREE.Group;
  private weaponGroup: THREE.Group | null = null;
  private flash: THREE.Mesh;
  private flashMat: THREE.MeshBasicMaterial;
  private chargeGlow: THREE.Sprite;
  private chargeGlowMat: THREE.SpriteMaterial;
  private readonly white = new THREE.Color(0xffffff);
  private currentWeapon: WeaponId | null = null;
  private currentAccent: number | null = null;
  private currentModelKey = '';
  private kick = 0;
  private lastReloading = false;
  private muzzleLocal = new THREE.Vector3(0, 0.02, -0.45);
  private bobPhase = 0;
  private swayX = 0;
  private swayY = 0;
  private lastTime = 0;
  /** Weapon-draw animation timer — resets whenever the weapon model swaps. */
  private drawT = 1;
  // ---- first-person arms/hands (primitive rig matching PlayerModel palette) ----
  private armR: THREE.Group;
  private armL: THREE.Group;
  private gloveMat: THREE.MeshStandardMaterial;
  private readonly armMats: THREE.Material[] = [];
  private readonly armDirR = new THREE.Vector3(0.38, -0.78, 0.42).normalize();
  private readonly armDirL = new THREE.Vector3(-0.52, -0.72, 0.4).normalize();
  private readonly UP = new THREE.Vector3(0, 1, 0);
  private readonly tmpV = new THREE.Vector3();

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
    this.root = new THREE.Group();
    this.root.position.set(0.3, -0.27, -0.52);
    this.root.rotation.set(0.02, -0.06, 0);
    camera.add(this.root);

    this.holder = new THREE.Group();
    this.root.add(this.holder);

    this.flashMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.flash = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.34), this.flashMat);
    this.flash.visible = false;
    this.flash.renderOrder = 20;
    this.root.add(this.flash);

    // charge glow: additive radial sprite at the muzzle, intensity follows charge tier
    const cv = document.createElement('canvas');
    cv.width = cv.height = 64;
    const cg = cv.getContext('2d');
    if (cg) {
      const grad = cg.createRadialGradient(32, 32, 2, 32, 32, 30);
      grad.addColorStop(0, 'rgba(255,255,255,1)');
      grad.addColorStop(0.4, 'rgba(255,255,255,0.4)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      cg.fillStyle = grad;
      cg.fillRect(0, 0, 64, 64);
    }
    this.chargeGlowMat = new THREE.SpriteMaterial({
      map: new THREE.CanvasTexture(cv),
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      toneMapped: false,
    });
    this.chargeGlow = new THREE.Sprite(this.chargeGlowMat);
    this.chargeGlow.visible = false;
    this.chargeGlow.renderOrder = 19;
    this.root.add(this.chargeGlow);

    // ---- first-person arms: forearm + glove, origin at the glove ----
    const mkMat = (c: number, metal: number, rough: number, emissive = 0, ei = 0): THREE.MeshStandardMaterial => {
      const m = new THREE.MeshStandardMaterial({ color: c, metalness: metal, roughness: rough, emissive, emissiveIntensity: ei });
      this.armMats.push(m);
      return m;
    };
    const suit = mkMat(0x1b2735, 0.35, 0.62);
    const armor = mkMat(0xd7e6f2, 0.55, 0.34);
    this.gloveMat = mkMat(0x2fe6ff, 0.2, 0.28, 0x2fe6ff, 2.2);
    const knuckleGeo = new RoundedBoxGeometry(0.05, 0.035, 0.06, 2, 0.01);
    const buildArm = (dir: THREE.Vector3): THREE.Group => {
      const g = new THREE.Group();
      // +Y points from the glove toward the elbow (off-screen bottom corner)
      const fore = new THREE.Mesh(new THREE.CapsuleGeometry(0.048, 0.26, 4, 8), suit);
      fore.position.y = 0.19;
      g.add(fore);
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.05, 10), armor);
      cuff.position.y = 0.06;
      g.add(cuff);
      const glove = new THREE.Mesh(new RoundedBoxGeometry(0.095, 0.08, 0.12, 2, 0.025), this.gloveMat);
      glove.position.set(0, -0.015, 0.015);
      g.add(glove);
      const knuckle = new THREE.Mesh(knuckleGeo, this.gloveMat);
      knuckle.position.set(0, -0.02, -0.055);
      g.add(knuckle);
      g.quaternion.setFromUnitVectors(this.UP, dir);
      this.root.add(g);
      return g;
    };
    this.armR = buildArm(this.armDirR);
    this.armL = buildArm(this.armDirL);
    this.armL.visible = false;
  }

  private setWeapon(id: WeaponId, accent?: number, model?: ArsenalModel | null): void {
    const acc = accent ?? WEAPONS[id].color;
    const modelKey = model ? JSON.stringify(model) : '';
    if (this.currentWeapon === id && this.currentAccent === acc && this.currentModelKey === modelKey) return;
    this.currentWeapon = id;
    this.currentAccent = acc;
    this.currentModelKey = modelKey;
    if (this.weaponGroup) {
      this.holder.remove(this.weaponGroup);
      this.weaponGroup.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
    }
    const g = buildWeaponModel(id, acc, model ?? null);
    g.rotation.y = Math.PI; // muzzle points toward -Z (camera forward)
    g.scale.setScalar(0.82);
    g.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = false;
        o.receiveShadow = false;
      }
    });
    this.weaponGroup = g;
    this.holder.add(g);
    this.drawT = 0; // play draw-in animation
    this.placeArms(g, isMeleeId(id) || (!!model?.cls && FORGE_MELEE_CLASSES.has(model.cls)), acc);
    const m = g.userData.muzzle as THREE.Vector3 | undefined;
    if (m) this.muzzleLocal.set(m.x, m.y, -m.z);
    this.flashMat.color.setHex(acc).lerp(new THREE.Color(0xffffff), 0.5);
  }

  /**
   * Snap the FP gloves onto the weapon's named grip anchors. Weapon-local
   * anchor coords are converted into holder space (scale 0.82, rotY π).
   */
  private placeArms(g: THREE.Group, melee: boolean, accent: number): void {
    this.gloveMat.color.setHex(accent);
    this.gloveMat.emissive.setHex(accent);
    const anchors = g.userData.anchors as Record<string, THREE.Object3D> | undefined;
    const toHolder = (name: string, fallback: THREE.Vector3): THREE.Vector3 => {
      const node = anchors?.[name];
      const p = node ? node.position : fallback;
      // holder-space = rotY(π) * scale(0.82) * weapon-local
      return this.tmpV.set(-0.82 * p.x, 0.82 * p.y, -0.82 * p.z).clone();
    };
    const gripR = toHolder('RightHandGrip', new THREE.Vector3(0, -0.11, -0.06));
    this.armR.position.copy(gripR).add(new THREE.Vector3(0, 0, 0.015));
    if (melee) {
      const gripL = toHolder('LeftHandGrip', new THREE.Vector3(0, -0.06, 0.22));
      this.armL.position.copy(gripL).add(new THREE.Vector3(0, 0, 0.015));
      this.armL.visible = true;
    } else {
      this.armL.visible = false;
    }
  }

  /** Signal a shot for viewmodel kick. */
  kickNow(amount = 1): void {
    this.kick = Math.min(2.2, this.kick + amount);
  }

  update(dt: number, s: ViewmodelState): void {
    this.setWeapon(s.weapon, s.accent, s.model);
    const visible = s.viewBlend > 0.5;
    this.root.visible = visible;
    if (!visible) return;

    const def = WEAPONS[s.weapon];
    this.kick = Math.max(0, this.kick - dt * 11);
    this.drawT = Math.min(1, this.drawT + dt / 0.38);

    // subtle sway from movement
    const t = s.time;
    if (s.grounded && s.speed > 1) this.bobPhase += dt * (5 + s.speed * 0.9);
    const bob = s.grounded ? Math.min(1, s.speed / 9) : 0;
    const bobX = Math.cos(this.bobPhase * 0.5) * 0.012 * bob;
    const bobY = Math.abs(Math.sin(this.bobPhase * 0.5)) * 0.014 * bob;
    const idle = Math.sin(t * 1.6) * 0.004;

    this.swayX += (this.kick * 0.012 - this.swayX) * Math.min(1, dt * 14);
    this.swayY += (this.kick * -0.006 - this.swayY) * Math.min(1, dt * 14);

    const aimX = s.aiming ? -0.1 : 0;
    const aimY = s.aiming ? 0.045 : 0;
    const aimZ = s.aiming ? 0.06 : 0;

    let x = 0.3 + aimX + bobX + this.swayX;
    let y = -0.27 + aimY - bobY + idle + this.swayY;
    let z = -0.52 + aimZ + this.kick * 0.055;
    let rx = 0.02 - this.kick * 0.07;
    let ry = -0.06;
    let rz = bobX * 2 + this.swayX * 2;

    // weapon draw-in: rises from low-right with a roll, settles into stance
    if (this.drawT < 1) {
      const k = 1 - Math.pow(1 - this.drawT, 3);
      const inv = 1 - k;
      y -= inv * inv * 0.3;
      x += inv * 0.12;
      rx += inv * 0.85;
      rz += inv * 0.55;
      z += inv * 0.1;
    }

    if (s.reloading) {
      const p = 1 - s.reloadProgress;
      const dip = Math.sin(Math.min(1, p * 1.15) * Math.PI);
      y -= dip * 0.26;
      rx -= dip * 0.55;
      rz += dip * 0.35;
    }
    if (s.charge > 0) {
      const c = s.charge;
      x -= c * 0.02;
      y += Math.sin(t * 38) * 0.003 * c + c * 0.012;
      rx += c * 0.04;
    }
    // charge glow sprite: grows/pulses with tier, shifts accent → white-hot
    const chg = s.charge;
    const glowOn = chg > 0.02 && this.weaponGroup !== null;
    this.chargeGlow.visible = glowOn;
    if (glowOn) {
      const stage = chg >= 0.7 ? 2 : chg >= 0.35 ? 1 : 0;
      const pulse = 1 + Math.sin(t * (9 + stage * 9)) * 0.14 * chg;
      this.chargeGlow.scale.setScalar((0.3 + chg * 0.55 + stage * 0.2) * pulse);
      this.chargeGlow.position
        .set(this.muzzleLocal.x, this.muzzleLocal.y, this.muzzleLocal.z)
        .add(this.root.position);
      this.chargeGlowMat.opacity = 0.16 + chg * 0.55;
      this.chargeGlowMat.color
        .setHex(this.currentAccent ?? 0x2fe6ff)
        .lerp(this.white, chg * 0.7);
    }
    // SHIFT BLADE-style transform: telescoping blade segments extend with charge
    if (this.weaponGroup) {
      const parts = this.weaponGroup.userData.extendParts as
        | { obj: THREE.Object3D; base: THREE.Vector3; dist: number }[]
        | undefined;
      if (parts) {
        const ext = s.charge;
        for (const p of parts) {
          p.obj.position.set(p.base.x, p.base.y, p.base.z + p.dist * ext);
        }
      }
    }
    if (s.overheated) {
      rz += Math.sin(t * 44) * 0.012;
      y += Math.sin(t * 31) * 0.008;
    }
    if (!s.grounded) {
      y -= 0.025;
      rx += 0.06;
    }

    this.root.position.set(x, y, z);
    this.root.rotation.set(rx, ry, rz);

    // muzzle flash
    const flashing = this.kick > 0.55 && def.id !== 'hammer';
    this.flash.visible = flashing;
    if (flashing) {
      this.flash.position.copy(this.muzzleLocal).add(this.root.position);
      this.flashMat.opacity = Math.min(1, this.kick * 0.9);
      const sc = 0.7 + Math.random() * 0.7;
      this.flash.scale.setScalar(sc);
      this.flash.rotation.z = Math.random() * Math.PI;
    }
    this.lastReloading = s.reloading;
    this.lastTime = t;
    void this.lastReloading;
    void this.lastTime;
    void this.lastReloading;
  }

  dispose(): void {
    this.camera.remove(this.root);
    if (this.weaponGroup) {
      this.weaponGroup.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
    }
    this.flash.geometry.dispose();
    this.flashMat.dispose();
    for (const m of this.armMats) m.dispose();
    this.armR.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    this.armL.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
  }
}

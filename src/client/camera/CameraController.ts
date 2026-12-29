import * as THREE from 'three';
import type { Player } from '../player/Player';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { Settings } from '../../shared/types';
import { PLAYER } from '../../shared/constants';
import { RevivalCamera, type RevivalCamInfo } from './RevivalCamera';

export type ViewMode = 'third' | 'first';

export class CameraController {
  camera: THREE.PerspectiveCamera;
  yaw = 0;
  pitch = 0;
  view: ViewMode = 'third';
  private viewBlend = 0; // 0 = third person, 1 = first person
  private distance = 4.4;
  private shoulder = 0.55;
  private shake = 0;
  private shakeTime = 0;
  private recoil = 0;
  private fovCurrent = 78;
  private fovTarget = 78;
  private currentPos = new THREE.Vector3();
  private initialized = false;
  private zoom = 1; // 1 = normal, <1 = scoped
  private zoomCurrent = 1;
  private bobTime = 0;
  private baseFov = 78;
  private sensitivityScale = 1;
  private aimAssistYawErr = 0;
  private aimAssistPitchErr = 0;
  private aimAssistActive = false;
  private deathT = 0;
  /** REVIVAL RAIL SYSTEM: cinematic director for the energy-form pipeline */
  readonly revivalCam = new RevivalCamera();
  revivalInfo: RevivalCamInfo | null = null;
  /** KILLER CAM: brief cinematic orbit around the player who killed you. */
  killcam: { target: Player; t: number; dur: number } | null = null;
  /** SPECTATE: living player the death cam keeps orbiting until respawn. */
  spectate: Player | null = null;
  private specT = 0;
  /** Smoothed camera→player-chest distance — used to hide the own model when
   *  a wall pulls the third-person camera into the player's head. */
  camDist = 999;

  setSpectate(p: Player | null): void {
    if (this.spectate !== p) {
      this.spectate = p;
      this.specT = 0;
    }
  }

  startKillcam(target: Player, dur = 2.4): void {
    this.killcam = { target, t: dur, dur };
    // hard-cut to the orbit start — a killcam is a cut, not a fly-through
    const a = target.yaw + Math.PI * 0.5;
    this.currentPos.set(
      target.position.x + Math.sin(a) * 5.4,
      target.position.y + 2.7,
      target.position.z + Math.cos(a) * 5.4,
    );
    this.camera.position.copy(this.currentPos);
    this.initialized = true;
  }

  constructor(camera: THREE.PerspectiveCamera, settings: Settings) {
    this.camera = camera;
    this.baseFov = settings.fov;
    this.fovCurrent = settings.fov;
    this.fovTarget = settings.fov;
    this.distance = settings.cameraDistance;
    this.shoulder = settings.cameraShoulder;
    this.view = settings.defaultView;
    this.viewBlend = this.view === 'first' ? 1 : 0;
  }

  applySettings(s: Settings): void {
    this.baseFov = s.fov;
    this.distance = s.cameraDistance;
    this.shoulder = s.cameraShoulder;
  }

  setView(v: ViewMode): void {
    this.view = v;
  }

  toggleView(): ViewMode {
    this.view = this.view === 'third' ? 'first' : 'third';
    return this.view;
  }

  addShake(amount: number): void {
    this.shake = Math.min(1.2, this.shake + amount);
  }

  addRecoil(pitchKick: number, yawKick = 0): void {
    this.recoil += pitchKick;
    this.yaw += yawKick;
  }

  setZoom(z: number): void {
    this.zoom = z;
  }

  get isFirstPerson(): boolean {
    return this.view === 'first';
  }

  get blend(): number {
    return this.viewBlend;
  }

  /** Cinematic cameras own the frame — retract the FP weapon blend smoothly. */
  private retractViewBlend(dt: number): void {
    this.viewBlend = THREE.MathUtils.lerp(this.viewBlend, 0, 1 - Math.exp(-dt * 10));
  }

  get currentFov(): number {
    return this.fovCurrent;
  }

  /** Recoil offset that should be compensated when computing aim direction. */
  get aimPitch(): number {
    return this.pitch + this.recoil;
  }

  get viewYaw(): number {
    return this.yaw;
  }

  get viewPitch(): number {
    return this.pitch;
  }

  /** Aim assist target supplied by the match each frame: angular error (rad)
   *  to the acquired target, or inactive. Applied as a critically-damped pull. */
  setAimAssist(yawErr: number, pitchErr: number, active: boolean): void {
    this.aimAssistYawErr = yawErr;
    this.aimAssistPitchErr = pitchErr;
    this.aimAssistActive = active;
  }

  updateLook(lookX: number, lookY: number, dt: number, settings: Settings): void {
    const sens = 0.0022 * (this.zoomCurrent < 0.9 ? 0.55 : 1) * (settings.aimAssist > 0 && this.isFirstPerson ? 1 : 1);
    this.yaw -= lookX * sens;
    this.pitch -= lookY * sens;
    this.pitch = THREE.MathUtils.clamp(this.pitch, -1.32, 1.32);
    if (this.yaw > Math.PI) this.yaw -= Math.PI * 2;
    if (this.yaw < -Math.PI) this.yaw += Math.PI * 2;
    void dt;
  }

  private computeThirdPersonPosition(player: Player, physics: PhysicsWorld, settings: Settings, out: THREE.Vector3): void {
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    const sy = Math.sin(this.yaw);
    const cy = Math.cos(this.yaw);
    const fwd = new THREE.Vector3(-sy * cp, sp, -cy * cp);
    const right = new THREE.Vector3(cy, 0, -sy);
    const pivot = new THREE.Vector3(
      player.position.x,
      player.position.y + PLAYER.eyeHeight + 0.12,
      player.position.z,
    ).addScaledVector(right, this.shoulder);
    // shift pivot forward slightly so the player doesn't block the centre
    pivot.addScaledVector(fwd, 0.35);

    const wantDist = (this.distance - (this.view === 'first' ? 0 : 0)) * (1 - 0) + (1 - this.zoomCurrent) * -1.4;
    const dist = Math.max(1.2, wantDist);
    const desired = pivot.clone().addScaledVector(fwd, -dist);
    const hit = physics.raycast(pivot, fwd.clone().negate(), dist + 0.2, player.collider);
    if (hit && hit.distance < dist + 0.15) {
      const d = Math.max(0.55, hit.distance - 0.28);
      desired.copy(pivot).addScaledVector(fwd, -d);
    }
    // keep the camera above the floor
    desired.y = Math.max(desired.y, player.position.y + 0.35);
    out.copy(desired);
    void settings;
  }

  private computeFirstPersonPosition(player: Player, out: THREE.Vector3): void {
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    const fwd = new THREE.Vector3(-Math.sin(this.yaw) * cp, sp, -Math.cos(this.yaw) * cp);
    out.set(player.position.x, player.position.y + PLAYER.eyeHeight, player.position.z).addScaledVector(fwd, 0.12);
  }

  update(dt: number, player: Player, physics: PhysicsWorld, settings: Settings, aiming: boolean): void {
    // ---- REVIVAL RAIL SYSTEM: the cinematic director owns the frame while the
    // local player travels the energy-form pipeline (before the death-cam).
    if (this.revivalInfo) {
      const out = this.revivalCam.update(dt, this.revivalInfo, this.baseFov);
      this.camera.position.copy(out.pos);
      this.camera.lookAt(out.look);
      if (Math.abs(this.camera.fov - out.fov) > 0.01) {
        this.camera.fov = out.fov;
        this.camera.updateProjectionMatrix();
      }
      this.fovCurrent = out.fov;
      this.fovTarget = out.fov;
      this.recoil *= Math.exp(-dt * 9);
      this.shake = Math.max(0, this.shake - dt * 2.6);
      this.currentPos.copy(out.pos);
      this.initialized = true;
      this.killcam = null; // revival pipeline owns the frame — drop any pending killcam
      this.retractViewBlend(dt);
      return;
    }
    this.revivalCam.reset();

    // ---- KILLER CAM: slow orbit around the killer for a beat after you die
    if (!player.alive && this.killcam) {
      const kc = this.killcam;
      kc.t -= dt;
      const tgt = kc.target;
      if (kc.t <= 0 || !tgt.alive) {
        this.killcam = null;
      } else {
        this.recoil *= Math.exp(-dt * 9);
        this.shake = Math.max(0, this.shake - dt * 2.6);
        this.shakeTime += dt * 34;
        const elapsed = kc.dur - kc.t;
        const a = tgt.yaw + Math.PI * 0.5 + elapsed * 0.55;
        const r = 5.4 - Math.min(1.6, elapsed * 0.5);
        const tx = tgt.position.x + Math.sin(a) * r;
        const tz = tgt.position.z + Math.cos(a) * r;
        const ty = tgt.position.y + 2.7 + Math.min(0.9, elapsed * 0.3);
        const k = 1 - Math.exp(-dt * 5.5);
        this.currentPos.x += (tx - this.currentPos.x) * k;
        this.currentPos.y += (ty - this.currentPos.y) * k;
        this.currentPos.z += (tz - this.currentPos.z) * k;
        this.camera.position.copy(this.currentPos);
        if (this.shake > 0.001 && settings.cameraShake) {
          const s = this.shake * 0.14;
          this.camera.position.x += Math.sin(this.shakeTime * 1.7) * s;
          this.camera.position.y += Math.cos(this.shakeTime * 2.3) * s;
          this.camera.position.z += Math.sin(this.shakeTime * 1.3 + 1) * s;
        }
        this.camera.lookAt(tgt.chestPosition.x, tgt.chestPosition.y + 0.2, tgt.chestPosition.z);
        const kcFov = this.baseFov * 0.92;
        this.fovCurrent = THREE.MathUtils.lerp(this.fovCurrent, kcFov, 1 - Math.exp(-dt * 6));
        if (Math.abs(this.camera.fov - this.fovCurrent) > 0.01) {
          this.camera.fov = this.fovCurrent;
          this.camera.updateProjectionMatrix();
        }
        this.initialized = true;
        this.retractViewBlend(dt);
        return;
      }
    }

    // ---- SPECTATE: after the killcam beat, keep orbiting a living enemy
    // until the respawn timer runs out (or the match ends in BR).
    if (!player.alive && this.spectate) {
      const tgt = this.spectate;
      if (!tgt.alive) {
        this.spectate = null;
      } else {
        this.specT += dt;
        this.recoil *= Math.exp(-dt * 9);
        this.shake = Math.max(0, this.shake - dt * 2.6);
        this.shakeTime += dt * 34;
        const a = tgt.yaw + Math.PI * 0.5 + this.specT * 0.3;
        const r = 6.4;
        const tx = tgt.position.x + Math.sin(a) * r;
        const tz = tgt.position.z + Math.cos(a) * r;
        const ty = tgt.position.y + 3.6 + Math.min(1.4, this.specT * 0.25);
        const k = 1 - Math.exp(-dt * 4);
        this.currentPos.x += (tx - this.currentPos.x) * k;
        this.currentPos.y += (ty - this.currentPos.y) * k;
        this.currentPos.z += (tz - this.currentPos.z) * k;
        this.camera.position.copy(this.currentPos);
        if (this.shake > 0.001 && settings.cameraShake) {
          const s = this.shake * 0.14;
          this.camera.position.x += Math.sin(this.shakeTime * 1.7) * s;
          this.camera.position.y += Math.cos(this.shakeTime * 2.3) * s;
          this.camera.position.z += Math.sin(this.shakeTime * 1.3 + 1) * s;
        }
        this.camera.lookAt(tgt.chestPosition.x, tgt.chestPosition.y + 0.2, tgt.chestPosition.z);
        const sFov = this.baseFov * 0.96;
        this.fovCurrent = THREE.MathUtils.lerp(this.fovCurrent, sFov, 1 - Math.exp(-dt * 6));
        if (Math.abs(this.camera.fov - this.fovCurrent) > 0.01) {
          this.camera.fov = this.fovCurrent;
          this.camera.updateProjectionMatrix();
        }
        this.initialized = true;
        this.retractViewBlend(dt);
        return;
      }
    }

    // ---- death cam: slow orbital drift around the wreck while respawn ticks down
    if (!player.alive) {
      this.deathT += dt;
      this.recoil *= Math.exp(-dt * 9);
      this.shake = Math.max(0, this.shake - dt * 2.6);
      this.shakeTime += dt * 34;
      const r = 6.2;
      const a = this.yaw * 0.4 + this.deathT * 0.32;
      const tx = player.position.x + Math.sin(a) * r;
      const tz = player.position.z + Math.cos(a) * r;
      const ty = player.position.y + 3.4 + Math.min(2.2, this.deathT * 0.7);
      const k = 1 - Math.exp(-dt * 3.0);
      this.currentPos.x += (tx - this.currentPos.x) * k;
      this.currentPos.y += (ty - this.currentPos.y) * k;
      this.currentPos.z += (tz - this.currentPos.z) * k;
      this.camera.position.copy(this.currentPos);
      if (this.shake > 0.001 && settings.cameraShake) {
        const s = this.shake * 0.14;
        this.camera.position.x += Math.sin(this.shakeTime * 1.7) * s;
        this.camera.position.y += Math.cos(this.shakeTime * 2.3) * s;
        this.camera.position.z += Math.sin(this.shakeTime * 1.3 + 1) * s;
      }
      this.camera.lookAt(player.position.x, player.position.y + 1.0, player.position.z);
      const deathFov = this.baseFov * 1.07;
      this.fovCurrent = THREE.MathUtils.lerp(this.fovCurrent, deathFov, 1 - Math.exp(-dt * 6));
      if (Math.abs(this.camera.fov - this.fovCurrent) > 0.01) {
        this.camera.fov = this.fovCurrent;
        this.camera.updateProjectionMatrix();
      }
      this.retractViewBlend(dt);
      return;
    }
    this.deathT = 0;

    // Aim assist: gently pull the view toward the acquired target while active.
    if (this.aimAssistActive && settings.aimAssist > 0) {
      const k = 1 - Math.exp(-settings.aimAssist * 7 * dt);
      this.yaw += this.aimAssistYawErr * k;
      this.pitch = THREE.MathUtils.clamp(this.pitch + this.aimAssistPitchErr * k, -1.32, 1.32);
      if (this.yaw > Math.PI) this.yaw -= Math.PI * 2;
      if (this.yaw < -Math.PI) this.yaw += Math.PI * 2;
    }

    this.zoomCurrent = THREE.MathUtils.lerp(this.zoomCurrent, this.zoom, 1 - Math.exp(-dt * 14));
    this.recoil *= Math.exp(-dt * 9);
    this.shake = Math.max(0, this.shake - dt * 2.6);
    this.shakeTime += dt * 34;

    const targetBlend = this.view === 'first' ? 1 : 0;
    this.viewBlend = THREE.MathUtils.lerp(this.viewBlend, targetBlend, 1 - Math.exp(-dt * 14));
    if (Math.abs(this.viewBlend - targetBlend) < 0.002) this.viewBlend = targetBlend;

    player.yaw = this.yaw;
    player.pitch = this.pitch;

    const tp = new THREE.Vector3();
    this.computeThirdPersonPosition(player, physics, settings, tp);
    const fp = new THREE.Vector3();
    this.computeFirstPersonPosition(player, fp);

    const pos = fp.clone().lerp(tp, 1 - this.viewBlend);

    if (!this.initialized) {
      this.currentPos.copy(pos);
      this.initialized = true;
    } else {
      const speed = 1 - Math.exp(-dt * (this.view === 'first' ? 45 : 24));
      this.currentPos.lerp(pos, speed);
      // avoid the smoothed camera clipping into geometry
      const hit = physics.raycast(
        new THREE.Vector3(player.position.x, player.position.y + PLAYER.eyeHeight, player.position.z),
        this.currentPos.clone().sub(player.position).normalize(),
        this.currentPos.distanceTo(player.position),
        player.collider,
      );
      if (hit && hit.distance < this.currentPos.distanceTo(player.position) - 0.3) {
        this.currentPos.lerp(pos, 0.65);
      }
    }

    // FOV: aim zoom, scoped zoom, speed influence
    const speed = Math.hypot(player.velocity.x, player.velocity.z);
    const targetFov =
      this.baseFov * this.zoomCurrent * (aiming ? 0.9 : 1) * (1 + Math.min(0.06, speed * 0.004));
    this.fovTarget = targetFov;
    this.fovCurrent = THREE.MathUtils.lerp(this.fovCurrent, this.fovTarget, 1 - Math.exp(-dt * 9));
    if (Math.abs(this.camera.fov - this.fovCurrent) > 0.01) {
      this.camera.fov = this.fovCurrent;
      this.camera.updateProjectionMatrix();
    }

    this.camera.position.copy(this.currentPos);
    if (this.shake > 0.001 && settings.cameraShake) {
      const s = this.shake * 0.14;
      this.camera.position.x += Math.sin(this.shakeTime * 1.7) * s;
      this.camera.position.y += Math.cos(this.shakeTime * 2.3) * s;
      this.camera.position.z += Math.sin(this.shakeTime * 1.3 + 1) * s;
    }
    this.camera.rotation.set(this.pitch + this.recoil, this.yaw, 0, 'YXZ');

    // gentle view bob in first person while moving on the ground
    if (this.viewBlend > 0.6 && player.grounded && speed > 1) {
      this.bobTime += dt * speed * 0.9;
      this.camera.position.y += Math.sin(this.bobTime) * 0.018;
    }
    this.camDist = this.camera.position.distanceTo(player.chestPosition);
  }

  /** Snap the camera to avoid a long interpolation after teleport / respawn. */
  snap(player: Player, physics: PhysicsWorld, settings: Settings): void {
    this.initialized = false;
    this.revivalCam.reset();
    this.spectate = null;
    this.specT = 0;
    this.yaw = player.yaw;
    this.pitch = 0;
    this.recoil = 0;
    this.shake = 0;
    const tp = new THREE.Vector3();
    this.computeThirdPersonPosition(player, physics, settings, tp);
    this.currentPos.copy(tp);
    this.initialized = true;
  }

  getAimDirection(out = new THREE.Vector3()): THREE.Vector3 {
    const p = this.pitch + this.recoil;
    const cp = Math.cos(p);
    return out.set(-Math.sin(this.yaw) * cp, Math.sin(p), -Math.cos(this.yaw) * cp).normalize();
  }

  getPosition(): THREE.Vector3 {
    return this.camera.position;
  }
}

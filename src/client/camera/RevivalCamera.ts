// ---------------------------------------------------------------------------
// MAGNET BREAK — REVIVAL RAIL SYSTEM: cinematic camera director
//
// Six camera behaviours driven by the LOCAL player's revival phase. The
// director outputs a desired position / look-target / fov each frame; the
// caller is responsible for applying them (with its own smoothing if needed).
// All other players' revival states NEVER influence this camera.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { REVIVAL_PHASE, type RevivalPhase } from '../../shared/revival';

export interface RevivalCamInfo {
  phase: RevivalPhase;
  /** 0 = left revival point, 1 = right */
  side: 0 | 1;
  /** selected rail index 0..2 (highlighted while selecting) */
  rail: number;
  /** confirmed rail endpoints (world space) */
  railA: THREE.Vector3;
  railB: THREE.Vector3;
  /** revival-point anchor (world space, orb height) */
  point: THREE.Vector3;
  /** current energy-body position (world space) */
  orb: THREE.Vector3;
  /** materialize target on the stage floor */
  mat: THREE.Vector3;
  /** stage centre for framing */
  center: THREE.Vector3;
  /** playfield bounds for clamping */
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const clamp = THREE.MathUtils.clamp;
const damp = THREE.MathUtils.damp;

export class RevivalCamera {
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private fov = 62;
  private initialized = false;
  private readonly desiredPos = new THREE.Vector3();
  private readonly desiredLook = new THREE.Vector3();
  private readonly railDir = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();

  /**
   * Advance the director and return the camera pose to apply this frame.
   * `baseFov` is the gameplay FOV the camera returns to afterwards.
   */
  update(dt: number, info: RevivalCamInfo, baseFov: number): { pos: THREE.Vector3; look: THREE.Vector3; fov: number } {
    this.computeDesired(info, baseFov);
    if (!this.initialized) {
      this.pos.copy(this.desiredPos);
      this.look.copy(this.desiredLook);
      this.initialized = true;
    } else {
      // critically-damped style smoothing — frame-rate independent
      const kPos = 5.2;
      const kLook = 7.5;
      this.pos.x = damp(this.pos.x, this.desiredPos.x, kPos, dt);
      this.pos.y = damp(this.pos.y, this.desiredPos.y, kPos, dt);
      this.pos.z = damp(this.pos.z, this.desiredPos.z, kPos, dt);
      this.look.x = damp(this.look.x, this.desiredLook.x, kLook, dt);
      this.look.y = damp(this.look.y, this.desiredLook.y, kLook, dt);
      this.look.z = damp(this.look.z, this.desiredLook.z, kLook, dt);
    }
    this.fov = damp(this.fov, this.desiredFov(baseFov, info.phase), 6, dt);
    this.clampToBounds(info);
    return { pos: this.pos, look: this.look, fov: this.fov };
  }

  private desiredFov(base: number, phase: RevivalPhase): number {
    switch (phase) {
      case REVIVAL_PHASE.PREP:
      case REVIVAL_PHASE.SELECT:
        return base + 8; // wider to take in all three rails
      case REVIVAL_PHASE.RAIL:
        return base - 6; // tighter, faster feel
      case REVIVAL_PHASE.EXIT:
        return base - 2;
      case REVIVAL_PHASE.MATERIALIZE:
        return base - 10; // close on the materializing character
      default:
        return base;
    }
  }

  private computeDesired(info: RevivalCamInfo, baseFov: number): void {
    const { phase, side, railA, railB, point, orb, mat, center } = info;
    const sgn = side === 0 ? -1 : 1; // camera sits on the revival-point side
    void baseFov;

    switch (phase) {
      case REVIVAL_PHASE.PREP: {
        // high three-quarter view of the revival point + all rails
        this.desiredPos.set(
          point.x + sgn * 7.5,
          point.y + 6.4,
          point.z + 4.2,
        );
        this.desiredLook.set(
          point.x - sgn * 6,
          point.y - 0.6,
          point.z,
        );
        break;
      }
      case REVIVAL_PHASE.SELECT: {
        // drift toward the highlighted rail so it sits centre-frame
        this.railDir.subVectors(railB, railA);
        const railMid = this.tmp.copy(railA).add(railB).multiplyScalar(0.5);
        const sideOffset = this.tmp2.set(sgn * 5.4, 0, 0);
        // perpendicular offset so the rail reads diagonally, not head-on
        const perp = Math.abs(this.railDir.z) > Math.abs(this.railDir.x)
          ? this.tmp2.set(0, 0, sgn * 3.4)
          : this.tmp2.set(sgn * 3.4, 0, 0);
        this.desiredPos.copy(railMid).add(sideOffset).add(perp);
        this.desiredPos.y = railMid.y + 3.4;
        this.desiredLook.copy(railMid).addScaledVector(this.railDir, -0.18);
        this.desiredLook.y = railMid.y - 0.4;
        break;
      }
      case REVIVAL_PHASE.RAIL: {
        // chase the energy body: ahead-side offset, looking down-rail toward stage
        this.railDir.subVectors(railB, railA).normalize();
        const ahead = this.tmp.copy(orb).addScaledVector(this.railDir, 4.2);
        // offset perpendicular + slightly above for depth
        const perp = Math.abs(this.railDir.z) > Math.abs(this.railDir.x)
          ? this.tmp2.set(sgn * 3.1, 0, 0)
          : this.tmp2.set(0, 0, sgn * 3.1);
        this.desiredPos.copy(ahead).add(perp);
        this.desiredPos.y = orb.y + 1.6;
        // look ahead along the rail, biased toward the stage centre
        this.desiredLook.copy(orb).addScaledVector(this.railDir, 7);
        this.desiredLook.lerp(center, 0.18);
        this.desiredLook.y = orb.y - 0.4;
        break;
      }
      case REVIVAL_PHASE.EXIT: {
        // pull back & rise as the energy dives to the materialize point
        this.desiredPos.set(
          mat.x + sgn * 6.5,
          mat.y + 5.4,
          mat.z + 3.6,
        );
        this.desiredLook.copy(mat).lerp(orb, 0.45);
        this.desiredLook.y = mat.y + 0.9;
        break;
      }
      case REVIVAL_PHASE.MATERIALIZE: {
        // slow push-in on the forming character
        this.desiredPos.set(
          mat.x + sgn * 4.4,
          mat.y + 2.6,
          mat.z + 2.9,
        );
        this.desiredLook.set(mat.x, mat.y + 1.0, mat.z);
        break;
      }
      default: {
        this.desiredPos.copy(orb);
        this.desiredLook.copy(center);
      }
    }
  }

  /** keep the camera inside the map footprint */
  private clampToBounds(info: RevivalCamInfo): void {
    const pad = 4;
    this.pos.x = clamp(this.pos.x, info.minX - pad, info.maxX + pad);
    this.pos.z = clamp(this.pos.z, info.minZ - pad, info.maxZ + pad);
    this.pos.y = clamp(this.pos.y, 1.2, 40);
  }

  reset(): void {
    this.initialized = false;
  }
}

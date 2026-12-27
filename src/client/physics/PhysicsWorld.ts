import RAPIER from '@dimforge/rapier3d-compat';
// vite alias swaps the compat bundle for vendor/rapier-compat.mjs, which has the
// embedded base64 wasm stripped — init() below feeds it this real .wasm asset.
import rapierWasmUrl from '../../../vendor/rapier_wasm3d_bg.wasm?url';
import * as THREE from 'three';
import { FIXED_DT } from '../../shared/constants';

export interface RayHit {
  point: THREE.Vector3;
  normal: THREE.Vector3;
  distance: number;
  collider: RAPIER.Collider;
  colliderHandle: number;
  bodyHandle: number;
}

export interface DynamicBodyHandle {
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
}

const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();

export const quatFromEuler = (x: number, y: number, z: number): { x: number; y: number; z: number; w: number } => {
  _euler.set(x, y, z, 'YXZ');
  _quat.setFromEuler(_euler);
  return { x: _quat.x, y: _quat.y, z: _quat.z, w: _quat.w };
};

export class PhysicsWorld {
  world!: RAPIER.World;
  levelBody!: RAPIER.RigidBody;
  private initialised = false;

  async init(): Promise<void> {
    if (this.initialised) return;
    // compat typings declare init() with no args, but the runtime forwards
    // module_or_path to wasm-bindgen (string URL -> fetch + instantiateStreaming)
    await (RAPIER.init as unknown as (input?: string) => Promise<void>)(rapierWasmUrl);
    this.world = new RAPIER.World({ x: 0, y: -26, z: 0 });
    this.world.timestep = FIXED_DT;
    this.levelBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    this.initialised = true;
  }

  get isReady(): boolean {
    return this.initialised;
  }

  /** Remove every static collider of the previous level. */
  clearLevel(): void {
    if (!this.initialised) return;
    const old = this.levelBody;
    this.levelBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    this.world.removeRigidBody(old);
  }

  addStaticBox(
    cx: number,
    cy: number,
    cz: number,
    hx: number,
    hy: number,
    hz: number,
    rotY = 0,
  ): RAPIER.Collider {
    const desc = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
      .setTranslation(cx, cy, cz)
      .setFriction(0.85)
      .setRestitution(0.05);
    if (rotY !== 0) {
      const q = quatFromEuler(0, rotY, 0);
      desc.setRotation(q);
    }
    return this.world.createCollider(desc, this.levelBody);
  }

  addStaticCylinder(cx: number, cy: number, cz: number, halfHeight: number, radius: number): RAPIER.Collider {
    const desc = RAPIER.ColliderDesc.cylinder(halfHeight, radius)
      .setTranslation(cx, cy, cz)
      .setFriction(0.8)
      .setRestitution(0.05);
    return this.world.createCollider(desc, this.levelBody);
  }

  /** Terrain heightfield. `heights` is column-major (nrows+1)*(ncols+1),
   *  local x/z span [-scale.x/2, scale.x/2] × [-scale.z/2, scale.z/2]. */
  addHeightfield(
    cx: number,
    cy: number,
    cz: number,
    nrows: number,
    ncols: number,
    heights: Float32Array,
    scaleX: number,
    scaleY: number,
    scaleZ: number,
  ): RAPIER.Collider {
    const desc = RAPIER.ColliderDesc.heightfield(nrows, ncols, heights, {
      x: scaleX,
      y: scaleY,
      z: scaleZ,
    })
      .setTranslation(cx, cy, cz)
      .setFriction(0.9)
      .setRestitution(0.02);
    return this.world.createCollider(desc, this.levelBody);
  }

  createDynamicBox(
    x: number,
    y: number,
    z: number,
    hx: number,
    hy: number,
    hz: number,
    mass: number,
    rotY = 0,
    friction = 0.7,
    restitution = 0.12,
  ): DynamicBodyHandle {
    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(x, y, z)
      .setLinearDamping(0.22)
      .setAngularDamping(0.55)
      .setCcdEnabled(true);
    if (rotY !== 0) bodyDesc.setRotation(quatFromEuler(0, rotY, 0));
    const body = this.world.createRigidBody(bodyDesc);
    const colliderDesc = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
      .setMass(mass)
      .setFriction(friction)
      .setRestitution(restitution);
    const collider = this.world.createCollider(colliderDesc, body);
    return { body, collider };
  }

  createDynamicBall(x: number, y: number, z: number, radius: number, mass: number, restitution = 0.35, linearDamping = 0.35): DynamicBodyHandle {
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(x, y, z)
        .setLinearDamping(linearDamping)
        .setAngularDamping(0.5)
        .setCcdEnabled(true),
    );
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.ball(radius).setMass(mass).setFriction(0.35).setRestitution(restitution),
      body,
    );
    return { body, collider };
  }

  createKinematicCapsule(x: number, y: number, z: number, radius: number, halfHeight: number): DynamicBodyHandle {
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, y, z),
    );
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.capsule(halfHeight, radius).setFriction(0).setRestitution(0),
      body,
    );
    return { body, collider };
  }

  createCharacterController(): RAPIER.KinematicCharacterController {
    const c = this.world.createCharacterController(0.02);
    c.setUp({ x: 0, y: 1, z: 0 });
    c.enableAutostep(0.55, 0.2, true);
    c.enableSnapToGround(0.45);
    c.setMaxSlopeClimbAngle((52 * Math.PI) / 180);
    c.setMinSlopeSlideAngle((38 * Math.PI) / 180);
    c.setApplyImpulsesToDynamicBodies(true);
    c.setCharacterMass(78);
    c.setSlideEnabled(true);
    return c;
  }

  step(): void {
    this.world.step();
  }

  raycast(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number,
    excludeCollider?: RAPIER.Collider | null,
    solid = true,
    predicate?: (collider: RAPIER.Collider) => boolean,
  ): RayHit | null {
    const ray = new RAPIER.Ray(
      { x: origin.x, y: origin.y, z: origin.z },
      { x: dir.x, y: dir.y, z: dir.z },
    );
    const hit = this.world.castRayAndGetNormal(
      ray,
      maxDist,
      solid,
      undefined,
      undefined,
      excludeCollider ?? undefined,
      undefined,
      predicate,
    );
    if (!hit) return null;
    const p = ray.pointAt(hit.timeOfImpact);
    return {
      point: new THREE.Vector3(p.x, p.y, p.z),
      normal: new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z),
      distance: hit.timeOfImpact,
      collider: hit.collider,
      colliderHandle: hit.collider.handle,
      bodyHandle: hit.collider.parent()?.handle ?? -1,
    };
  }

  /** Returns the first collider blocking a straight line between two points. */
  lineOfSight(from: THREE.Vector3, to: THREE.Vector3): boolean {
    const dir = new THREE.Vector3().subVectors(to, from);
    const dist = dir.length();
    if (dist < 0.001) return true;
    dir.divideScalar(dist);
    const hit = this.raycast(from, dir, dist - 0.05);
    return !hit;
  }

  sphereOverlap(center: THREE.Vector3, radius: number, cb: (collider: RAPIER.Collider) => void): void {
    const ball = new RAPIER.Ball(radius);
    this.world.intersectionsWithShape(
      { x: center.x, y: center.y, z: center.z },
      { x: 0, y: 0, z: 0, w: 1 },
      ball,
      (collider) => {
        cb(collider);
        return true;
      },
    );
  }

  removeBody(body: RAPIER.RigidBody | null | undefined): void {
    if (body) this.world.removeRigidBody(body);
  }

  removeCollider(collider: RAPIER.Collider | null | undefined): void {
    if (collider) this.world.removeCollider(collider, true);
  }

  dispose(): void {
    if (!this.initialised) return;
    this.world.free();
    this.initialised = false;
  }
}

// ---------------------------------------------------------------------------
// MAGNET BREAK — rail path visuals
//
// Builds the tube + glow halo for a sampled RailPathRuntime. Uses a custom
// THREE.Curve backed by the SAME arc-length samples the ride logic uses, so
// the rendered rail and the ridden rail are identical by construction.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import type { RailPathRuntime } from '../../shared/types';
import { railPathPointAt } from '../../shared/railPath';
import type { MaterialLib } from '../rendering/Materials';

/** Curve adapter: getPointAt(t) maps to arc distance t * length. */
class RailPathCurve extends THREE.Curve<THREE.Vector3> {
  constructor(private rt: RailPathRuntime) { super(); }
  override getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
    const { pos } = railPathPointAt(this.rt, t * this.rt.length);
    return target.set(pos[0], pos[1], pos[2]);
  }
}

/**
 * Visual group for one rail path: solid rail tube + additive halo.
 * `tagId` is stamped on every mesh as userData.seRailPathId for editor picking.
 */
export function createRailPathVisual(
  rt: RailPathRuntime,
  mats: MaterialLib,
  tagId: string,
  color?: number,
): THREE.Group {
  const g = new THREE.Group();
  g.userData.seRailPathId = tagId;
  const curve = new RailPathCurve(rt);
  const tubular = Math.max(24, Math.min(400, Math.ceil(rt.length / 1.2)));
  const railMat = color !== undefined
    ? new THREE.MeshStandardMaterial({ color, metalness: 0.75, roughness: 0.3, emissive: color, emissiveIntensity: 0.25 })
    : mats.accent;
  const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, tubular, 0.11, 8, false), railMat);
  tube.userData.seRailPathId = tagId;
  tube.castShadow = false;
  g.add(tube);
  const halo = new THREE.Mesh(
    new THREE.TubeGeometry(curve, tubular, 0.3, 8, true),
    new THREE.MeshBasicMaterial({
      color: color ?? 0x2fe6ff, transparent: true, opacity: 0.14,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
    }),
  );
  halo.userData.seRailPathId = tagId;
  g.add(halo);
  // start/end marker rings so boarding points are readable in-game too
  for (const s of [0, rt.length]) {
    const { pos, tan } = railPathPointAt(rt, s);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.55, 0.05, 6, 20),
      new THREE.MeshBasicMaterial({ color: color ?? 0x2fe6ff, transparent: true, opacity: 0.7, toneMapped: false }),
    );
    ring.position.set(pos[0], pos[1], pos[2]);
    ring.lookAt(pos[0] + tan[0], pos[1] + tan[1], pos[2] + tan[2]);
    ring.rotateX(Math.PI / 2);
    ring.userData.seRailPathId = tagId;
    g.add(ring);
  }
  return g;
}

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
import { railTypeById } from '../../shared/stage';
import type { MaterialLib } from '../rendering/Materials';

/** Per-type visual style: tube radius + halo strength + fallback colour. */
const TYPE_STYLE: Record<string, { radius: number; halo: number; opacity: number }> = {
  standard: { radius: 0.11, halo: 0.3, opacity: 0.14 },
  highspeed: { radius: 0.09, halo: 0.34, opacity: 0.2 },
  heavy: { radius: 0.16, halo: 0.26, opacity: 0.1 },
  suspended: { radius: 0.1, halo: 0.3, opacity: 0.16 },
  energy: { radius: 0.08, halo: 0.4, opacity: 0.28 },
  guide: { radius: 0.07, halo: 0.5, opacity: 0.3 },
  industrial: { radius: 0.14, halo: 0.22, opacity: 0.08 },
};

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
  const style = TYPE_STYLE[rt.railType] ?? TYPE_STYLE.standard;
  const typeCol = railTypeById(rt.railType).color;
  const effColor = color ?? typeCol ?? undefined;
  const railMat = effColor !== undefined
    ? new THREE.MeshStandardMaterial({ color: effColor, metalness: 0.75, roughness: 0.3, emissive: effColor, emissiveIntensity: 0.25 })
    : mats.accent;
  const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, tubular, style.radius, 8, false), railMat);
  tube.userData.seRailPathId = tagId;
  tube.castShadow = false;
  g.add(tube);
  const halo = new THREE.Mesh(
    new THREE.TubeGeometry(curve, tubular, style.halo, 8, true),
    new THREE.MeshBasicMaterial({
      color: effColor ?? 0x2fe6ff, transparent: true, opacity: style.opacity,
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
      new THREE.MeshBasicMaterial({ color: effColor ?? 0x2fe6ff, transparent: true, opacity: 0.7, toneMapped: false }),
    );
    ring.position.set(pos[0], pos[1], pos[2]);
    ring.lookAt(pos[0] + tan[0], pos[1] + tan[1], pos[2] + tan[2]);
    ring.rotateX(Math.PI / 2);
    ring.userData.seRailPathId = tagId;
    g.add(ring);
  }
  return g;
}

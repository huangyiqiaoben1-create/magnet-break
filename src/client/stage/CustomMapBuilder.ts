// ---------------------------------------------------------------------------
// MAGNET BREAK — STAGE CREATOR: CustomMapBuilder
//
// Turns a CustomStageDefinition into a real MapBuildResult + scene + physics,
// exactly like the official builders in maps.ts. Placement transforms are
// applied analytically: world = T(pos) · R(rotY) · S(scale) · local, which is
// exact for yaw-rotated boxes/cylinders under per-axis scale.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import type {
  ConnectPoint, GoalSpec, MagObjectSpec, MapBuildResult, MapHazard,
  RailSpec, RailPathRuntime, SpawnPoint, Team,
} from '../../shared/types';
import type { MapTheme } from '../maps/MapBuilder';
import { MapBuilder } from '../maps/MapBuilder';
import { prefabById, type ColliderPart, type GameplayContribution } from './prefabs';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { CustomStageDefinition, CustomStagePlacement } from '../../shared/stage';
import type { MaterialLib } from '../rendering/Materials';
import { sampleRailPath, resolveRailLinks } from '../../shared/railPath';
import { buildRevivalLayout } from '../../shared/revival';
import { createRailPathVisual } from './RailPathVisuals';

export interface CustomBuildOutput {
  result: MapBuildResult;
  builder: MapBuilder;
  /** perObject mode only: placement id → its scene subtree, so the editor can
   *  move/rotate/scale a single object without rebuilding the whole stage. */
  objectGroups?: Map<string, THREE.Object3D>;
  dispose(): void;
}

/** Pending stage registry — Match/RemoteMatch read this when map === 'custom'. */
let pendingStage: CustomStageDefinition | null = null;
export const setPendingCustomStage = (s: CustomStageDefinition | null): void => { pendingStage = s; };
export const getPendingCustomStage = (): CustomStageDefinition | null => pendingStage;

// -- transform helpers ---------------------------------------------------------

const rot = (x: number, z: number, ry: number): [number, number] => {
  const c = Math.cos(ry), s = Math.sin(ry);
  return [x * c + z * s, -x * s + z * c];
};

/** Transform a local point by placement (pos + yaw + scale). */
const xform = (p: CustomStageDefinition['placements'][number], v: [number, number, number]): [number, number, number] => {
  const [rx, rz] = rot(v[0] * p.scale[0], v[2] * p.scale[2], p.rotY);
  return [p.pos[0] + rx, p.pos[1] + v[1] * p.scale[1], p.pos[2] + rz];
};

/** World AABB centre + half for a local box collider under the placement. */
const xformBox = (
  p: CustomStageDefinition['placements'][number], c: [number, number, number], h: [number, number, number], localRy = 0,
): { c: [number, number, number]; h: [number, number, number]; ry: number } => {
  const sc = p.scale;
  const wh: [number, number, number] = [h[0] * sc[0], h[1] * sc[1], h[2] * sc[2]];
  const a = Math.abs(Math.cos(localRy)), bb = Math.abs(Math.sin(localRy));
  const wry = p.rotY + localRy;
  const [cx, cz] = rot(c[0] * sc[0], c[2] * sc[2], p.rotY);
  return {
    c: [p.pos[0] + cx, p.pos[1] + c[1] * sc[1], p.pos[2] + cz],
    h: [wh[0] * a + wh[2] * bb, wh[1], wh[0] * bb + wh[2] * a],
    ry: wry,
  };
};

// -- main builder ----------------------------------------------------------------

export function buildCustomStage(
  stage: CustomStageDefinition,
  scene: THREE.Scene,
  physics: PhysicsWorld,
  opts?: { perObject?: boolean },
): CustomBuildOutput {
  const accent = stage.accent;
  const theme: MapTheme = {
    accent,
    sunDir: [-0.4, 0.84, 0.36],
    ambientColor: 0x6fa8d8,
    sunColor: 0xfff0d8,
    fogColor: stage.fogColor ?? new THREE.Color(0x5aa8e0).lerp(new THREE.Color(accent), 0.15).getHex(),
    fogDensity: 0.0048,
    skyTop: stage.skyTop ?? new THREE.Color(0x071c3c).lerp(new THREE.Color(accent), 0.1).getHex(),
    skyBottom: stage.skyBottom ?? new THREE.Color(0x9fe2ff).lerp(new THREE.Color(accent), 0.15).getHex(),
    killY: stage.floorY - 14,
  };
  const b = new MapBuilder(scene as unknown as THREE.Scene, physics, theme, 1, 1);
  const mats = b.mats;

  const result: MapBuildResult = {
    spawns: [],
    respawns: [],
    goals: [],
    coreSpawn: null,
    rails: [],
    anchors: [],
    magnetSpecs: [],
    killY: theme.killY,
    bounds: { ...stage.bounds },
    sunDir: theme.sunDir,
    ambientColor: theme.ambientColor,
    sunColor: theme.sunColor,
    fogColor: theme.fogColor,
    fogDensity: theme.fogDensity,
    skyTop: theme.skyTop,
    skyBottom: theme.skyBottom,
    accentColor: accent,
    scale: 1,
    hazards: [],
    dropPoints: [],
    chests: [],
  };

  let ffaToggle = 0;
  let coreCount = 0;

  const teamOf = (v: unknown, fallback: Team | 'any'): Team | 'any' =>
    v === 'amber' || v === 1 || v === '1' ? 1 : v === 'cyan' || v === 0 || v === '0' ? 0 : fallback;

  const objectGroups = opts?.perObject ? new Map<string, THREE.Object3D>() : undefined;

  for (const pl of stage.placements) {
    if (pl.hidden || pl.prefab === '__group__') continue;
    const def = prefabById(pl.prefab);
    if (!def) continue;

    // ---- visuals (skip for magnet prefabs — MagneticObject renders them) ----
    if (!def.skipVisual) {
      if (opts?.perObject) {
        // editor mode: keep the placement as a live scene subtree so a
        // transform only touches this group's matrix — no re-bake, no
        // geometry clones, no full-stage rebuild per mousemove.
        const g = buildPlacementVisual(pl, mats);
        if (g) {
          b.root.add(g);
          objectGroups?.set(pl.id, g);
        }
      } else {
      const g = new THREE.Group();
      try {
        def.build(g, mats, pl);
      } catch {
        /* a broken prefab must not kill the whole stage */
      }
      if (g.children.length) {
        g.position.set(pl.pos[0], pl.pos[1], pl.pos[2]);
        g.rotation.y = pl.rotY;
        g.scale.set(pl.scale[0], pl.scale[1], pl.scale[2]);
        {
          g.updateMatrixWorld(true);
          for (const child of [...g.children]) {
            const mesh = child as THREE.Mesh;
            const isLine = (mesh as unknown as THREE.LineSegments).isLineSegments === true;
            if (!mesh.isMesh && !isLine) continue;
            const baked = mesh.clone();
            baked.geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
            baked.position.set(0, 0, 0);
            baked.rotation.set(0, 0, 0);
            baked.scale.set(1, 1, 1);
            baked.userData.mbStatic = true;
            baked.userData.sePlacementId = pl.id;
            if ((pl.color !== undefined || pl.mat) && mesh.isMesh) {
              const src = (baked as THREE.Mesh).material as THREE.Material;
              const tinted = src.clone();
              delete (tinted.userData as { mbShared?: boolean }).mbShared;
              const std = tinted as THREE.MeshStandardMaterial;
              if (pl.color !== undefined) {
                if ('color' in std) std.color.setHex(pl.color);
                if ('emissive' in std) std.emissive.setHex(pl.color);
              }
              if (pl.mat?.metal !== undefined && 'metalness' in std) std.metalness = pl.mat.metal;
              if (pl.mat?.rough !== undefined && 'roughness' in std) std.roughness = pl.mat.rough;
              baked.material = tinted;
            }
            b.root.add(baked);
          }
        }
      }
      }
    }

    // ---- static colliders ----
    // physics may still be initialising (editor opens before Rapier is up) —
    // skip colliders rather than throw and abort the whole stage build
    addPlacementColliders(pl, physics);

    // ---- gameplay contributions ----
    if (def.gameplay) {
      let contribs: GameplayContribution[];
      try {
        contribs = def.gameplay(pl);
      } catch {
        continue;
      }
      for (const c of contribs) {
        switch (c.kind) {
          case 'spawn': {
            const pos = xform(pl, c.pos);
            const t = c.team === 'any' ? (ffaToggle++ % 2) as Team : (c.team as Team);
            result.spawns.push({ pos, yaw: pl.rotY + c.yaw, team: t });
            break;
          }
          case 'respawn': {
            const pos = xform(pl, c.pos);
            const t = c.team === 'any' ? 0 : (c.team as Team);
            result.respawns.push({ pos, yaw: pl.rotY + c.yaw, team: t });
            break;
          }
          case 'goal': {
            const ctr = xform(pl, c.center);
            result.goals.push({
              team: c.team,
              center: ctr,
              half: [c.half[0] * pl.scale[0], c.half[1] * pl.scale[1], c.half[2] * pl.scale[2]],
            });
            break;
          }
          case 'core': {
            if (coreCount === 0) result.coreSpawn = xform(pl, c.pos);
            coreCount++;
            break;
          }
          case 'anchor': {
            const a: ConnectPoint = { pos: xform(pl, c.pos), yaw: pl.rotY + c.yaw, radius: c.radius };
            result.anchors.push(a);
            break;
          }
          case 'rail': {
            const a = xform(pl, c.a), bb = xform(pl, c.b);
            const r: RailSpec = { a, b: bb };
            result.rails.push(r);
            break;
          }
          case 'hazard': {
            const ctr = xform(pl, c.box.c);
            const h = [c.box.h[0] * pl.scale[0], c.box.h[1] * pl.scale[1], c.box.h[2] * pl.scale[2]];
            const hz: MapHazard = {
              min: [ctr[0] - h[0], ctr[1] - h[1], ctr[2] - h[2]],
              max: [ctr[0] + h[0], ctr[1] + h[1], ctr[2] + h[2]],
              kind: c.hz.kind, amount: c.hz.amount,
              dir: c.hz.dir, label: c.hz.label ?? 'CUSTOM',
              period: c.hz.period, duty: c.hz.duty, offset: c.hz.offset,
            };
            result.hazards!.push(hz);
            break;
          }
          case 'mag': {
            const s = c.spec;
            const pos = xform(pl, [s.position[0], s.position[1], s.position[2]]);
            const half: [number, number, number] = [
              s.half[0] * pl.scale[0], s.half[1] * pl.scale[1], s.half[2] * pl.scale[2],
            ];
            const spec: MagObjectSpec = {
              type: s.type,
              weight: s.weight,
              position: pos,
              half,
              rotationY: pl.rotY + (s.rotationY ?? 0),
              fixed: s.fixed,
              color: s.color ?? pl.color,
              mass: s.mass,
              response: s.response,
              label: s.label,
              breakable: s.breakable,
              hp: s.hp,
            };
            result.magnetSpecs.push(spec);
            break;
          }
        }
      }
    }
  }

  // ---- continuous rail paths (RAIL PATH BUILDER) ----
  // One RailPathDef → one sampled runtime curve + one visual group. The same
  // sampled points drive visuals and ride logic (see shared/railPath.ts).
  const railPaths: NonNullable<MapBuildResult['railPaths']> = [];
  const rtByDefId = new Map<string, RailPathRuntime>();
  for (const rp of stage.railPaths ?? []) {
    const rt = sampleRailPath(rp);
    if (!rt) continue;
    railPaths.push(rt);
    rtByDefId.set(rp.id, rt);
    try {
      const vis = createRailPathVisual(rt, mats, rp.id, rp.color);
      b.root.add(vis);
    } catch { /* a broken path must not kill the stage */ }
  }
  // junction resolution needs every path sampled first
  resolveRailLinks(railPaths);
  if (railPaths.length) result.railPaths = railPaths;

  // ---- defaults so every mode has something to work with ----
  const hasTeamSpawns = result.spawns.some((s) => s.team === 0) && result.spawns.some((s) => s.team === 1);
  if (!hasTeamSpawns) {
    const cx = (stage.bounds.minX + stage.bounds.maxX) / 2;
    const cz = (stage.bounds.minZ + stage.bounds.maxZ) / 2;
    const w = (stage.bounds.maxX - stage.bounds.minX) / 2;
    result.spawns = [
      { pos: [cx - w * 0.6, stage.floorY + 0.2, cz], yaw: Math.PI / 2, team: 0 },
      { pos: [cx + w * 0.6, stage.floorY + 0.2, cz], yaw: -Math.PI / 2, team: 1 },
    ];
  }
  if (!result.respawns.length) result.respawns = [...result.spawns];
  if (!result.goals.length) {
    const cx = (stage.bounds.minX + stage.bounds.maxX) / 2;
    const cz = (stage.bounds.minZ + stage.bounds.maxZ) / 2;
    result.goals = [
      { team: 0, center: [cx, stage.floorY + 1.5, cz - 8], half: [2, 2, 2] },
      { team: 1, center: [cx, stage.floorY + 1.5, cz + 8], half: [2, 2, 2] },
    ];
  }
  if (!result.coreSpawn) {
    result.coreSpawn = [(stage.bounds.minX + stage.bounds.maxX) / 2, stage.floorY + 1.5, (stage.bounds.minZ + stage.bounds.maxZ) / 2];
  }
  // drop points for BR loot — sparse grid inside bounds
  for (let i = 0; i < 12; i++) {
    const x = stage.bounds.minX + ((i * 37) % 100) / 100 * (stage.bounds.maxX - stage.bounds.minX);
    const z = stage.bounds.minZ + ((i * 61) % 100) / 100 * (stage.bounds.maxZ - stage.bounds.minZ);
    result.dropPoints!.push({ pos: [x, stage.floorY + 1, z], a: [x, stage.floorY + 40, z], b: [x, stage.floorY + 1, z] });
  }
  // ---- REVIVAL RAIL integration ----
  // Rail paths flagged rp.revival become the energy-drop routes: path start
  // = revival anchor, spline end = materialize approach. Up to 3 per side;
  // unmarked slots fall back to straight auto rails so the 6-choice picker
  // always works. No marked paths → keep the direct-respawn behaviour.
  const revivalMap = new Map<string, RailPathRuntime>();
  for (const rp of stage.railPaths ?? []) {
    if (!rp.revival) continue;
    const rt = rtByDefId.get(rp.id);
    if (rt) revivalMap.set(`${rp.revival.side}:${rp.revival.slot}`, rt);
  }
  if (revivalMap.size) {
    const auto = buildRevivalLayout('custom', result.bounds);
    const cx = (stage.bounds.minX + stage.bounds.maxX) / 2;
    const cz = (stage.bounds.minZ + stage.bounds.maxZ) / 2;
    const runtimes: (RailPathRuntime | null)[][] = [[], []];
    const sides = { left: auto.left, right: auto.right };
    for (const side of [0, 1] as const) {
      const base = sides[side === 0 ? 'left' : 'right'];
      let px = 0, py = 0, pz = 0, cnt = 0;
      for (let slot = 0; slot < 3; slot++) {
        const rt = revivalMap.get(`${side}:${slot}`);
        runtimes[side][slot] = rt ?? null;
        if (rt) {
          const s = rt.pts[0];
          px += s[0]; py += s[1]; pz += s[2]; cnt++;
        }
      }
      const point: [number, number, number] = cnt
        ? [px / cnt, py / cnt, pz / cnt]
        : [...base.point];
      const fx = cx - point[0], fz = cz - point[2];
      const fl = Math.hypot(fx, fz) || 1;
      const yaw = Math.atan2(-fx / fl, -fz / fl);
      const rails = base.rails.map((r, slot) => {
        const rt = runtimes[side][slot];
        if (!rt) return { ...r };
        const a = rt.pts[0];
        const b = rt.pts[rt.pts.length - 1];
        return {
          a: [...a] as [number, number, number],
          b: [...b] as [number, number, number],
          // materialize on the stage floor just past the path terminus
          spawn: [b[0], stage.floorY + 0.6, b[2]] as [number, number, number],
        };
      });
      sides[side === 0 ? 'left' : 'right'] = { point, yaw, rails };
    }
    result.revival = { left: sides.left, right: sides.right };
    result.revivalRuntimes = runtimes;
  }
  return {
    result,
    builder: b,
    objectGroups,
    dispose: () => b.dispose(),
  };
}

// -- single-placement visual (editor live rebuild) ------------------------------

/** Build ONE placement's scene subtree exactly like buildCustomStage's
 *  perObject branch — used by the editor to rebuild a single object after a
 *  material/param change without touching the rest of the stage. Returns
 *  null for hidden/group/missing/skipVisual placements. */
export function buildPlacementVisual(
  pl: CustomStagePlacement,
  mats: MaterialLib,
): THREE.Group | null {
  if (pl.hidden || pl.prefab === '__group__') return null;
  const def = prefabById(pl.prefab);
  if (!def || def.skipVisual) return null;
  const g = new THREE.Group();
  try {
    def.build(g, mats, pl);
  } catch {
    return null;
  }
  if (!g.children.length) return null;
  g.position.set(pl.pos[0], pl.pos[1], pl.pos[2]);
  g.rotation.y = pl.rotY;
  g.scale.set(pl.scale[0], pl.scale[1], pl.scale[2]);
  g.userData.sePlacementId = pl.id;
  g.traverse((o) => {
    const mesh = o as THREE.Mesh;
    const isLine = (mesh as unknown as THREE.LineSegments).isLineSegments === true;
    if (!mesh.isMesh && !isLine) return;
    mesh.userData.mbStatic = true;
    mesh.userData.sePlacementId = pl.id;
    if ((pl.color !== undefined || pl.mat) && mesh.isMesh) {
      const src = (mesh as THREE.Mesh).material as THREE.Material;
      const tinted = src.clone();
      // clone() inherits userData — the copy is per-placement, so it
      // must NOT carry the shared-library tag (else it leaks)
      delete (tinted.userData as { mbShared?: boolean }).mbShared;
      const std = tinted as THREE.MeshStandardMaterial;
      if (pl.color !== undefined) {
        if ('color' in std) std.color.setHex(pl.color);
        if ('emissive' in std) std.emissive.setHex(pl.color);
      }
      if (pl.mat?.metal !== undefined && 'metalness' in std) std.metalness = pl.mat.metal;
      if (pl.mat?.rough !== undefined && 'roughness' in std) std.roughness = pl.mat.rough;
      (mesh as THREE.Mesh).material = tinted;
    }
  });
  return g;
}

// -- collider-only rebuild (editor live transforms) ------------------------------

/** Add one placement's static colliders. No-op while Rapier is still init. */
function addPlacementColliders(
  pl: CustomStageDefinition['placements'][number],
  physics: PhysicsWorld,
): void {
  if (!physics.isReady) return;
  const def = prefabById(pl.prefab);
  if (!def?.colliders) return;
  for (const col of def.colliders(pl)) {
    if (col.kind === 'box') {
      const w = xformBox(pl, col.c, col.h, col.rotY ?? 0);
      physics.addStaticBox(w.c[0], w.c[1], w.c[2], w.h[0], w.h[1], w.h[2], w.ry);
    } else {
      const c = xform(pl, col.c);
      physics.addStaticCylinder(c[0], c[1], c[2], col.halfH * pl.scale[1], col.r * Math.max(pl.scale[0], pl.scale[2]));
    }
  }
}

/** Rebuild ONLY the static colliders for a stage — used by the editor after a
 *  transform commits so visuals never need a full rebuild. */
export function buildStageColliders(
  stage: CustomStageDefinition,
  physics: PhysicsWorld,
): void {
  if (!physics.isReady) return;
  physics.clearLevel();
  for (const pl of stage.placements) {
    if (pl.hidden || pl.prefab === '__group__') continue;
    addPlacementColliders(pl, physics);
  }
}
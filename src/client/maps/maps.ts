import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MapId, MapBuildResult, Team } from '../../shared/types';
import { TEAM_INFO } from '../../shared/constants';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { MapBuilder } from './MapBuilder';
import { buildRevivalLayout } from '../../shared/revival';
import { CITY_SPOTS } from '../../shared/city';
import { resolveArsenalWeapon } from '../../shared/arsenal';
import { buildWeaponModel } from '../weapons/WeaponModels';
import { dkAntenna, dkBolt, dkVent } from '../rendering/DetailKit';
import { buildCustomStage, getPendingCustomStage } from '../stage/CustomMapBuilder';
import { parseStage } from '../../shared/stage';

export interface BuiltMap {
  result: MapBuildResult;
  dispose: () => void;
}

/** Solid visual cylinder that also gets a static collider. */
const solidCyl = (
  b: MapBuilder,
  x: number,
  z: number,
  baseY: number,
  radius: number,
  height: number,
  mat: THREE.Material,
  seg = 18,
): void => {
  const cy = baseY + height / 2;
  b.cyl(radius, radius * 1.04, height, x, cy, z, mat, seg);
  b.staticCyl(x, cy, z, height / 2, radius);
};

const TEAM_COLOR = (t: Team): number => TEAM_INFO[t].color;

/** In-arena goal zone for the given defending team. x/baseY offset the whole rig. */
const goalZone = (b: MapBuilder, team: Team, z: number, x = 0, baseY = 0): void => {
  const color = TEAM_COLOR(team);
  const posts = 5.9;
  const holoMat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.34,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const zs = b.zStretch;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(11.4, 4.4 * zs), holoMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(x, 0.04 + baseY, z * zs);
  b.root.add(floor);
  const railMat = new THREE.MeshBasicMaterial({ color, toneMapped: false });
  // arch posts
  b.box(0.55, 4.8, 0.9, x - posts, 2.4 + baseY, z, b.mats.panelDark, { rounded: 0.08 });
  b.box(0.55, 4.8, 0.9, x + posts, 2.4 + baseY, z, b.mats.panelDark, { rounded: 0.08 });
  b.box(posts * 2 + 0.6, 0.5, 0.9, x, 4.9 + baseY, z, b.mats.panelDark, { rounded: 0.08 });
  for (const sx of [-posts, posts]) {
    for (let i = 0; i < 4; i++) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.72, 0.96 * zs), railMat);
      strip.position.set(x + sx + (sx < 0 ? 0.3 : -0.3), 0.8 + i * 1.05 + baseY, z * zs);
      b.root.add(strip);
    }
  }
  const bar = new THREE.Mesh(new THREE.BoxGeometry(posts * 2 - 0.3, 0.14, 1.0 * zs), railMat);
  bar.position.set(x, 4.68 + baseY, z * zs);
  b.root.add(bar);
  // side energy lines leading into the goal
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 5; i++) {
      const dash = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.03, 0.7 * zs), railMat);
      dash.position.set(x + sx * 5.5, 0.05 + baseY, (z - Math.sign(z) * (2.4 + i * 1.15)) * zs);
      b.root.add(dash);
    }
  }
  b.sign(team === 0 ? 'CYAN ZONE' : 'AMBER ZONE', team === 0 ? 'ディフェンス' : 'ディフェンス', x, 5.95 + baseY, z, 7.6, 1.5, z > 0 ? Math.PI : 0, color);
  b.goal(team, x, 1.9 + baseY, z, 5.4, 2.6, 2.1);
  b.root.userData['holo_' + team] = [holoMat, railMat];
};

/** Invisible tall boundary colliders + low visible rails. Returns nothing. */
const boundary = (b: MapBuilder, hx: number, hz: number, mat?: THREE.Material): void => {
  const m = mat ?? b.mats.panelDark;
  const thick = 1.0;
  const h = 1.15;
  b.box(hx * 2 + thick, h, thick, 0, h / 2, hz + thick / 2, m, { collide: false, rounded: 0.04 });
  b.box(hx * 2 + thick, h, thick, 0, h / 2, -hz - thick / 2, m, { collide: false, rounded: 0.04 });
  b.box(thick, h, hz * 2 + thick, hx + thick / 2, h / 2, 0, m, { collide: false, rounded: 0.04 });
  b.box(thick, h, hz * 2 + thick, -hx - thick / 2, h / 2, 0, m, { collide: false, rounded: 0.04 });
  // glowing top rails
  b.glowStrip(0, h + 0.03, hz + thick / 2, hx * 2, 0.06, 0.12);
  b.glowStrip(0, h + 0.03, -hz - thick / 2, hx * 2, 0.06, 0.12);
  b.glowStrip(hx + thick / 2, h + 0.03, 0, 0.12, 0.06, hz * 2);
  b.glowStrip(-hx - thick / 2, h + 0.03, 0, 0.12, 0.06, hz * 2);
  const wallH = 8;
  const cy = wallH / 2 - 0.5;
  b.staticBox(0, cy, hz + 0.9, hx + 1.5, wallH / 2, 0.5);
  b.staticBox(0, cy, -hz - 0.9, hx + 1.5, wallH / 2, 0.5);
  b.staticBox(hx + 0.9, cy, 0, 0.5, wallH / 2, hz + 1.5);
  b.staticBox(-hx - 0.9, cy, 0, 0.5, wallH / 2, hz + 1.5);
  // Inner wall faces (world units) for bouncing / clamping gameplay entities like the relay core.
  b.setBounds(hx + 0.4, hz + 0.4);
};

/** Six spawn points per team along the back line. */
const teamSpawns = (b: MapBuilder, z: number, spreadX: number[], y = 0.02): void => {
  for (const x of spreadX) {
    b.spawn(x, y, z, z < 0 ? Math.PI : 0, 0);
    b.spawn(x, y, -z, z < 0 ? 0 : Math.PI, 1);
  }
};

const defaultSpawns = (b: MapBuilder, z: number, y = 0.02): void => {
  teamSpawns(b, z, [-8.2, -5, -1.7, 1.7, 5, 8.2], y);
};

/**
 * PHASE9: elevated spawn deck + three marked exit lanes per team.
 * `s` is the spawn-line magnitude; the deck spans [s-2, s+3.5] so it always
 * clears the goal zones (which start ~hz-5). Team 0 sits on +z, team 1 on -z.
 */
const spawnDecks = (
  b: MapBuilder,
  d: (THREE.Material | THREE.Texture)[],
  hx: number,
  s: number,
  deckY: number,
): void => {
  const m = b.mats;
  const deckD = 5.5;
  const deckW = Math.max(12, hx * 2 - 10);
  const laneGap = Math.min(7, Math.max(4.5, hx * 0.24));
  const lanes = [-laneGap, 0, laneGap];
  const laneW = 3.0;
  const n = Math.max(2, Math.round(deckY / 0.4));
  const runLen = n * 0.85;
  for (const [team, side] of [[0, -1], [1, 1]] as const) {
    const zc = side * (s + 0.75);
    const frontZ = side * (s - 2);
    const backZ = side * (s + 3.5);
    const col = TEAM_COLOR(team);
    const glowMat = new THREE.MeshBasicMaterial({
      color: col, transparent: true, opacity: 0.55,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    });
    d.push(glowMat);
    // deck slab + edge trim
    b.platform(deckW, deckD, 0, deckY, zc, 0.6, m.panelDark, { rounded: 0.08 });
    b.glowStrip(0, deckY + 0.03, zc + side * (deckD / 2 - 0.4), deckW - 1.2, 0.05, 0.16, glowMat);
    // three lanes: stairs down to the floor + guide strips on deck and ground
    for (const lx of lanes) {
      const zGround = frontZ - side * runLen;
      b.stairs(lx, zGround, 0, deckY, laneW - 0.4, side, m.steel);
      b.glowStrip(lx, 0.035, zGround - side * (runLen * 0.5 + 1.1), laneW - 0.6, 0.04, runLen + 2.2, glowMat).castShadow = false;
      b.glowStrip(lx, deckY + 0.03, frontZ + side * 2.2, laneW - 0.7, 0.04, 4.4, glowMat).castShadow = false;
    }
    // rails along the deck edge between the lane mouths (visual fence)
    const sorted = [...lanes].sort((a, b2) => a - b2);
    const segs: [number, number][] = [];
    let prev = -deckW / 2;
    for (const lx of sorted) {
      segs.push([prev, lx - laneW / 2 - 0.35]);
      prev = lx + laneW / 2 + 0.35;
    }
    segs.push([prev, deckW / 2]);
    for (const [ax, bx] of segs) {
      if (bx - ax > 0.6) b.fence(ax, frontZ, bx, frontZ, deckY, 1.0, m.steel);
    }
    b.fence(-deckW / 2, frontZ, -deckW / 2, backZ, deckY, 1.0, m.steel);
    b.fence(deckW / 2, frontZ, deckW / 2, backZ, deckY, 1.0, m.steel);
    b.fence(-deckW / 2, backZ, deckW / 2, backZ, deckY, 1.0, m.steel);
    b.sign(team === 0 ? 'ALPHA SPAWN' : 'BRAVO SPAWN', 'SECTOR DECK', 0, deckY + 2.7, backZ - side * 0.6, 6.4, 1.3, side === 1 ? Math.PI : 0, col);
  }
};

// ===========================================================================
// 1. SKYLINE DISTRICT
// ===========================================================================

const buildSkyline = (b: MapBuilder, disposables: (THREE.Material | THREE.Texture)[]): void => {
  const m = b.mats;
  // main rooftop deck
  b.platform(66, 70, 0, 0, 0, 2.2, m.panel, { rounded: 0.12 });
  // deck trim & guide lanes
  b.glowStrip(0, 0.025, 0, 0.28, 0.03, 54).castShadow = false;
  for (const x of [-14, 14]) b.glowStrip(x, 0.022, 0, 0.12, 0.03, 46).castShadow = false;
  for (const z of [-17, 0, 17]) b.box(48, 0.045, 0.5, 0, 0.02, z, m.hazard, { collide: false, cast: false });
  // under-deck structure / floating supports
  for (const [x, z] of [[-24, -24], [24, -24], [-24, 24], [24, 24], [0, -30], [0, 30]]) {
    b.cyl(1.3, 0.5, 12, x, -6.5, z, m.darkMetal, 10);
  }
  b.box(66, 1.4, 1.2, 0, -1.8, 33.6, m.darkMetal, { collide: false });
  b.box(66, 1.4, 1.2, 0, -1.8, -33.6, m.darkMetal, { collide: false });

  // central launch dais (octagon-ish)
  b.disc(5.2, 0, 0.42, 0, 0.42, m.panelLight, 8);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x2fe6ff, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  disposables.push(ringMat);
  const daisRing = new THREE.Mesh(new THREE.TorusGeometry(5.35, 0.07, 6, 64), ringMat);
  daisRing.rotation.x = Math.PI / 2;
  daisRing.position.y = 0.44;
  b.root.add(daisRing);
  const halo = new THREE.Mesh(new THREE.TorusGeometry(7.4, 0.05, 6, 72), ringMat);
  halo.rotation.x = Math.PI / 2;
  halo.position.y = 7.2;
  b.root.add(halo);
  const halo2 = new THREE.Mesh(new THREE.TorusGeometry(6.2, 0.035, 6, 64), ringMat);
  halo2.rotation.x = Math.PI / 2;
  halo2.position.y = 7.2;
  b.root.add(halo2);
  // (halo uses an independent material so it can rotate/bob)
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0x9bf6ff, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  disposables.push(beaconMat);
  const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.3, 7.0, 8), beaconMat);
  beacon.position.set(0, 3.6, 0);
  b.root.add(beacon);

  // ---------- west rooftop tower ----------
  const towerAt = (cx: number, cz: number, top: number, w: number, d: number, stairDir: 1 | -1, stairX: number): void => {
    b.platform(w, d, cx, top, cz, top + 0.4, m.panel);
    // facade panels & glow bands
    for (let i = 1; i < Math.floor(top / 1.1); i++) {
      b.box(w + 0.06, 0.08, 0.1, cx, i * 1.1, cz + (d / 2) * (stairDir > 0 ? -1 : 1), m.accentSoft, { collide: false });
    }
    // roof parapet corners
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        b.box(0.35, 0.75, 0.35, cx + sx * (w / 2 - 0.2), top + 0.38, cz + sz * (d / 2 - 0.2), m.panelLight, { rounded: 0.05 });
      }
    }
    // roof vent / skylight
    b.box(w * 0.45, 0.28, d * 0.3, cx, top + 0.14, cz, m.glass, { collide: false, cast: false });
    // stairs on the given side, ascending back up onto the roof
    const n = Math.max(2, Math.round(top / 0.4));
    const runTotal = n * 0.85;
    const stairStartZ = cz + stairDir * (d / 2 + 0.4 + runTotal);
    b.stairs(stairX, stairStartZ, 0, top, 3.4, stairDir > 0 ? -1 : 1, m.steel);
    // stair side glow
    b.glowStrip(stairX, 0.03, stairStartZ - stairDir * runTotal * 0.5, 3.6, 0.03, 0.1).castShadow = false;
  };

  // two tall west/east towers near the mid-line (south-west & north-east mirrored)
  towerAt(-17.5, -13, 4.6, 11, 9, 1, -21.5);
  towerAt(17.5, 13, 4.6, 11, 9, -1, 21.5);
  // lower decks on the other diagonal
  towerAt(17.5, -14, 2.3, 10, 8, 1, 21.5);
  towerAt(-17.5, 14, 2.3, 10, 8, -1, -21.5);

  // sky bridges linking rooftops across X at z = -11.5 and +11.5
  for (const z of [-11.5, 11.5]) {
    const top = z < 0 ? 4.6 : 2.3;
    b.platform(13.5, 2.8, z < 0 ? 4.2 : -4.2, top, z, 0.35, m.steel, { rounded: 0.04 });
    b.fence(z < 0 ? -2.4 : -10.6, z - 1.35, z < 0 ? 10.8 : 2.6, z - 1.35, top, 0.95);
    b.fence(z < 0 ? -2.4 : -10.6, z + 1.35, z < 0 ? 10.8 : 2.6, z + 1.35, top, 0.95);
    b.glowStrip(z < 0 ? 4.2 : -4.2, top - 0.2, z, 13.4, 0.05, 0.12);
    // glowing arch underneath bridge
    b.box(0.45, top, 0.45, z < 0 ? 0.2 : -0.2, top / 2, z + 2.1, m.panelDark, { rounded: 0.06 });
    b.box(0.45, top, 0.45, z < 0 ? 8.2 : -8.2, top / 2, z + 2.1, m.panelDark, { rounded: 0.06 });
  }

  // cover walls on the main deck
  for (const sx of [-1, 1]) {
    b.box(4.6, 1.9, 0.7, sx * 8.5, 0.95, sx * -8, m.panelLight, { rounded: 0.08 });
    b.glowStrip(sx * 8.5, 1.9, sx * -8, 3.8, 0.07, 0.16, m.accent);
    b.box(0.7, 1.5, 4.2, sx * 20.5, 0.75, 0, m.panelDark, { rounded: 0.08 });
    b.box(3.2, 1.15, 3.2, sx * 7.5, 0.575, sx * 17.5, m.hazard, { rounded: 0.08 });
    // AC units
    b.box(2.2, 1.3, 1.5, sx * 11, 0.65, sx * 21.5, m.steel, { rounded: 0.08 });
    b.cyl(0.55, 0.55, 0.1, sx * 11, 1.34, sx * 21.5, m.darkMetal, 16);
  }
  // antenna masts
  for (const [x, z] of [[-23, -26], [23, 26]]) {
    b.cyl(0.12, 0.2, 9, x, 4.5, z, m.steel, 8);
    b.glowStrip(x, 9.2, z, 0.5, 0.5, 0.5, m.accent).castShadow = false;
  }

  // distant skyline silhouettes (visual only, outside the arena)
  const bldgMats = [m.darkMetal, m.panelDark, m.panel];
  let seed = 7;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < 26; i++) {
    const ang = (i / 26) * Math.PI * 2 + rand() * 0.2;
    const rad = 52 + rand() * 46;
    const w = 8 + rand() * 10;
    const d = 8 + rand() * 10;
    const h = 16 + rand() * 48;
    const x = Math.cos(ang) * rad;
    const z = Math.sin(ang) * rad;
    b.box(w, h, d, x, -30 + h / 2, z, bldgMats[i % 3], { collide: false, cast: false, receive: false });
    // window glow bands
    for (let k = 0; k < Math.min(6, Math.floor(h / 9)); k++) {
      const band = new THREE.Mesh(
        new THREE.BoxGeometry(w + 0.1, 0.35 + rand() * 0.5, d + 0.1),
        i % 2 === 0 ? beaconMat : ringMat,
      );
      band.position.set(x, -30 + h * (0.3 + k * 0.11), z * b.zStretch);
      b.root.add(band);
    }
  }

  // SNIPER NESTS — antenna masts rising behind each home base. Rail-only.
  sniperNest(b, { x: -19, z: -23, side: -1, h: 11, style: 'antenna' }, disposables);
  sniperNest(b, { x: 19, z: 23, side: 1, h: 11.5, style: 'antenna' }, disposables);
  // extra blast walls across the deck
  coverWalls(b, 101, 7, -24, 24, -18, 18, {
    hMin: 2.2, hMax: 3.8,
    avoid: (x, z) => Math.abs(x) < 9 && Math.abs(z) < 9 || Math.hypot(x + 19, z + 23) < 9 || Math.hypot(x - 19, z - 23) < 9,
  });

  boundary(b, 33, 35);
  teamSpawns(b, -29.5, [-8.2, -5, -1.7, 1.7, 5, 8.2]);
  goalZone(b, 0, -25.5);
  goalZone(b, 1, 25.5);
  b.core(0, 1.08, 0);

  // anchors & magnets
  const anchors: [number, number][] = [[-8, -6], [8, -6], [-8, 6], [8, 6], [0, -14], [0, 14]];
  for (const [x, z] of anchors) b.anchorPoint(x, 0.085, z, 0, 2.3);

  b.mag({ type: 'crate', weight: 'light', position: [-5, 0.42, -4], half: [0.42, 0.42, 0.42], color: 0x6fd8ff, label: 'SKY CRATE' });
  b.mag({ type: 'crate', weight: 'light', position: [5.2, 0.42, -4.2], rotationY: 0.4, half: [0.42, 0.42, 0.42], color: 0x6fd8ff, label: 'SKY CRATE' });
  b.mag({ type: 'crate', weight: 'light', position: [4.6, 0.42, 4.6], half: [0.42, 0.42, 0.42], color: 0xffc06a, label: 'SKY CRATE' });
  b.mag({ type: 'crate', weight: 'light', position: [-4.8, 0.42, 4.4], half: [0.42, 0.42, 0.42], color: 0xffc06a, label: 'SKY CRATE' });
  b.mag({ type: 'crate', weight: 'medium', position: [-10.5, 0.62, 2.0], half: [0.62, 0.62, 0.62], color: 0x7f9bd6, label: 'CARGO POD' });
  b.mag({ type: 'crate', weight: 'medium', position: [10.5, 0.62, -2.0], half: [0.62, 0.62, 0.62], color: 0x7f9bd6, label: 'CARGO POD' });
  b.mag({ type: 'platform', weight: 'heavy', position: [-12.5, 0.22, 12.0], half: [1.5, 0.22, 1.0], color: 0x8d7bff, label: 'HEAVY PLATFORM', response: 0.9 });
  b.mag({ type: 'platform', weight: 'heavy', position: [12.5, 0.22, -12.0], half: [1.5, 0.22, 1.0], color: 0x8d7bff, label: 'HEAVY PLATFORM', response: 0.9 });
  b.mag({ type: 'plate', weight: 'light', position: [0, 0.1, 9.2], half: [0.75, 0.09, 0.75], color: 0xffd27a, label: 'HOLO PLATE' });
  b.mag({ type: 'plate', weight: 'light', position: [0, 0.1, -9.2], half: [0.75, 0.09, 0.75], color: 0xffd27a, label: 'HOLO PLATE' });
  // breakable panels guarding bridge sides
  b.mag({ type: 'panel', weight: 'light', position: [4.2, 5.75, -11.5], half: [1.4, 0.85, 0.09], color: 0x9be8ff, label: 'GLASS PANEL', breakable: true, hp: 55, fixed: true });
  b.mag({ type: 'panel', weight: 'light', position: [-4.2, 3.45, 11.5], half: [1.4, 0.85, 0.09], color: 0x9be8ff, label: 'GLASS PANEL', breakable: true, hp: 55, fixed: true });

  // rails
  b.rail([-9, 2.6, -16.5], [9, 4.5, -16.5]);
  b.rail([9, 2.6, 16.5], [-9, 4.5, 16.5]);

  // animated bits
  b.result.update = (_dt, elapsed) => {
    halo.rotation.z = elapsed * 0.35;
    halo2.rotation.z = -elapsed * 0.5;
    halo.position.y = 7.2 + Math.sin(elapsed * 1.2) * 0.3;
    halo2.position.y = 7.2 + Math.sin(elapsed * 1.2 + 1) * 0.3;
    (daisRing.material as THREE.MeshBasicMaterial).opacity = 0.6 + Math.sin(elapsed * 3) * 0.25;
    beacon.scale.y = 1 + Math.sin(elapsed * 4) * 0.04;
  };
};

// ===========================================================================
// 2. MECHA FACTORY
// ===========================================================================

const buildFactory = (b: MapBuilder, disposables: (THREE.Material | THREE.Texture)[]): void => {
  const m = b.mats;
  // floor slabs
  b.platform(62, 68, 0, 0, 0, 2.0, m.panel, { rounded: 0.1 });
  // central lane plating
  b.box(9, 0.06, 54, 0, 0.03, 0, m.panelLight, { collide: false, cast: false });
  for (const x of [-4.5, 4.5]) b.glowStrip(x, 0.07, 0, 0.14, 0.03, 50);
  for (const z of [-20, -12, 12, 20]) b.box(58, 0.05, 0.55, 0, 0.025, z, m.hazard, { collide: false, cast: false });

  // walls around the plant
  boundary(b, 31, 34, m.darkMetal);

  // big side catwalks at height 3.2 (west & east) with stairs
  for (const sx of [-1, 1]) {
    const top = 3.2;
    b.platform(7.5, 38, sx * 22, top, 0, 0.5, m.steel, { rounded: 0.05 });
    b.fence(sx * 18.35, -19, sx * 18.35, 19, top, 1.0);
    b.glowStrip(sx * 18.5, top - 0.25, 0, 0.12, 0.06, 37);
    // supports
    for (const z of [-16, -5, 6, 17]) {
      b.box(0.55, top, 0.55, sx * 25.2, top / 2, z, m.darkMetal, { rounded: 0.05 });
      b.box(0.55, top, 0.55, sx * 18.9, top / 2, z, m.darkMetal, { rounded: 0.05 });
    }
    // stairs from ground toward both catwalk ends
    b.stairs(sx * 22, -26.1, 0, top, 3.6, 1, m.steel);
    b.stairs(sx * 22, 26.1, 0, top, 3.6, -1, m.steel);
    // hazard blocks on the outer lane
    b.box(3.4, 1.25, 2.4, sx * 27.5, 0.625, sx * -9, m.hazard, { rounded: 0.08 });
    b.box(3.0, 1.8, 2.6, sx * 27.5, 0.9, sx * 9, m.panelDark, { rounded: 0.08 });
  }

  // overhead gantry bridge across X at z=0 above the core (visual + optional walk at 6.4)
  b.box(44, 0.55, 2.4, 0, 6.4, 0, m.steel);
  b.glowStrip(0, 6.1, 0, 40, 0.08, 0.2);
  for (const x of [-16, -8, 8, 16]) b.box(0.5, 6.4, 0.5, x, 3.2, 0, m.darkMetal, { collide: false });

  // hydraulic presses (animated gimmicks) at x=±11.5, z=∓6
  const pressMat = new THREE.MeshStandardMaterial({ color: 0xc9893a, metalness: 0.85, roughness: 0.35, emissive: 0xff6b2e, emissiveIntensity: 0.25 });
  disposables.push(pressMat);
  const presses: { head: THREE.Mesh; piston: THREE.Mesh; baseY: number; phase: number }[] = [];
  const mkPress = (x: number, z: number, baseY: number, phase: number) => {
    // anvil / base (collider)
    b.box(4.6, 0.9, 4.6, x, 0.45, z, m.darkMetal, { rounded: 0.1 });
    // columns
    for (const [ox, oz] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) {
      b.box(0.5, 5.1, 0.5, x + ox, 2.55, z + oz, m.hazard, { rounded: 0.05, collide: false });
    }
    b.box(5.0, 0.55, 5.0, x, 5.1, z, m.darkMetal, { rounded: 0.08, collide: false });
    // hazard strips on the anvil edge
    b.glowStrip(x, 0.92, z - 2.32, 4.2, 0.06, 0.1, m.accent);
    const head = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.0, 3.4 * b.zStretch), pressMat);
    head.castShadow = true;
    head.position.set(x, baseY, z * b.zStretch);
    b.root.add(head);
    const piston = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 1.6, 12), m.steel);
    piston.position.set(x, baseY + 1.2, z * b.zStretch);
    b.root.add(piston);
    presses.push({ head, piston, baseY, phase });
  };
  mkPress(-11.5, -7.5, 3.0, 0);
  mkPress(11.5, 7.5, 3.0, Math.PI);
  mkPress(-11.5, 9.0, 3.0, 1.7);

  // reactor tanks (solid cylinders) at outer edges
  for (const [x, z, r, h] of [
    [-24, -11, 2.3, 4.2],
    [24, 11, 2.3, 4.2],
    [-24, 15, 1.8, 3.2],
    [24, -15, 1.8, 3.2],
  ] as const) {
    solidCyl(b, x, z, 0, r, h, m.panelDark, 20);
    b.cyl(r * 1.05, r * 1.05, 0.3, x, h - 0.15, z, m.gold, 20);
    b.glowStrip(x, h * 0.55, z + r, r * 1.2, 0.16, 0.08).castShadow = false;
  }

  // machine blocks / cover in the mid lanes
  for (const sx of [-1, 1]) {
    b.box(3.2, 2.4, 3.2, sx * 11, 1.2, sx * -16, m.panelDark, { rounded: 0.1 });
    b.box(3.2, 1.0, 3.2, sx * 11, 2.9, sx * -16, m.steel, { rounded: 0.08, collide: false });
    b.glowStrip(sx * 11, 2.42, sx * -16 + 1.62, 2.4, 0.1, 0.06, m.accent);
    b.box(2.6, 1.5, 2.2, sx * 1.2 + sx * 9, 0.75, sx * 13.5, m.hazard, { rounded: 0.08 });
    // low machine walls near the goal
    b.box(5.2, 1.7, 0.6, sx * 9.5, 0.85, sx * 20.5, m.panelLight, { rounded: 0.07 });
  }
  // central conveyor rollers (decor under the dais ring)
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xffa42e, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  disposables.push(ringMat);
  const coreRing = new THREE.Mesh(new THREE.TorusGeometry(4.6, 0.075, 8, 56), ringMat);
  coreRing.rotation.x = Math.PI / 2;
  coreRing.position.y = 0.08;
  b.root.add(coreRing);
  const coreRing2 = new THREE.Mesh(new THREE.TorusGeometry(4.0, 0.04, 8, 48), ringMat);
  coreRing2.rotation.x = Math.PI / 2;
  coreRing2.position.y = 0.08;
  b.root.add(coreRing2);
  // robot arms silhouettes on the gantry
  for (const x of [-5, 5]) {
    const armMat = m.hazard;
    b.box(0.5, 2.0, 0.5, x, 5.2, 0, armMat, { rounded: 0.05, collide: false });
    b.box(0.4, 0.4, 3.0, x, 4.2, 1.3, armMat, { rounded: 0.05, collide: false });
  }

  // SNIPER NESTS — exhaust stacks behind each home base. Rail-only.
  sniperNest(b, { x: -19, z: -22, side: -1, h: 12, style: 'stack' }, disposables);
  sniperNest(b, { x: 19, z: 22, side: 1, h: 12.5, style: 'stack' }, disposables);
  coverWalls(b, 202, 8, -25, 25, -19, 19, {
    hMin: 2.4, hMax: 4.2,
    avoid: (x, z) => (Math.abs(x) < 8 && Math.abs(z) < 8) || Math.hypot(x + 19, z + 22) < 9 || Math.hypot(x - 19, z - 22) < 9,
  });

  // spawns, goals, core
  defaultSpawns(b, -29.5);
  goalZone(b, 0, -25.5);
  goalZone(b, 1, 25.5);
  b.core(0, 1.09, 0);

  const anchors: [number, number][] = [[-7, -6.5], [7, -6.5], [-7, 6.5], [7, 6.5], [-16, 0.05], [16, 0.05]];
  for (const [x, z] of anchors) b.anchorPoint(x, 0.085, z, 0, 2.3);

  b.mag({ type: 'crate', weight: 'light', position: [-12.8, 0.4, -2.2], half: [0.36, 0.36, 0.36], color: 0xffb45c, label: 'SCRAP BLOCK' });
  b.mag({ type: 'crate', weight: 'light', position: [-12.2, 0.4, 0.4], rotationY: 0.5, half: [0.36, 0.36, 0.36], color: 0xffb45c, label: 'SCRAP BLOCK' });
  b.mag({ type: 'crate', weight: 'light', position: [12.4, 0.4, 2.4], half: [0.36, 0.36, 0.36], color: 0xffb45c, label: 'SCRAP BLOCK' });
  b.mag({ type: 'crate', weight: 'light', position: [13.0, 0.4, 0.2], rotationY: 0.9, half: [0.36, 0.36, 0.36], color: 0xffb45c, label: 'SCRAP BLOCK' });
  b.mag({ type: 'debris', weight: 'light', position: [4.2, 0.28, -7.5], half: [0.28, 0.28, 0.28], color: 0xc2d4e2, label: 'METAL SCRAP' });
  b.mag({ type: 'debris', weight: 'light', position: [-4.5, 0.28, 7.8], half: [0.28, 0.28, 0.28], color: 0xc2d4e2, label: 'METAL SCRAP' });
  b.mag({ type: 'debris', weight: 'light', position: [2.5, 0.28, 8.6], half: [0.28, 0.28, 0.28], color: 0xc2d4e2, label: 'METAL SCRAP' });
  b.mag({ type: 'crate', weight: 'medium', position: [-6.2, 0.7, -13.5], half: [0.7, 0.7, 0.7], color: 0x8fa9d9, label: 'MACHINE CRATE' });
  b.mag({ type: 'crate', weight: 'medium', position: [6.2, 0.7, 13.5], half: [0.7, 0.7, 0.7], color: 0x8fa9d9, label: 'MACHINE CRATE' });
  b.mag({ type: 'crate', weight: 'medium', position: [7.5, 0.7, 4.2], rotationY: 0.3, half: [0.7, 0.7, 0.7], color: 0x8fa9d9, label: 'MACHINE CRATE' });
  b.mag({ type: 'platform', weight: 'heavy', position: [-16, 0.24, 12], half: [1.8, 0.24, 1.1], color: 0x8d7bff, label: 'STEEL PLATE' });
  b.mag({ type: 'platform', weight: 'heavy', position: [16, 0.24, -12], half: [1.8, 0.24, 1.1], color: 0x8d7bff, label: 'STEEL PLATE' });
  b.mag({ type: 'panel', weight: 'light', position: [-22, 4.35, -6], half: [1.6, 0.85, 0.09], color: 0x9be8ff, label: 'GLASS PANEL', breakable: true, hp: 55, fixed: true });
  b.mag({ type: 'panel', weight: 'light', position: [22, 4.35, 6], half: [1.6, 0.85, 0.09], color: 0x9be8ff, label: 'GLASS PANEL', breakable: true, hp: 55, fixed: true });

  // rails along the north/south lanes
  b.rail([-17, 2.7, -20], [17, 2.7, -20]);
  b.rail([17, 2.7, 20], [-17, 2.7, 20]);

  b.result.update = (_dt, elapsed) => {
    for (const pr of presses) {
      const t = 0.5 + 0.5 * Math.sin(elapsed * 1.35 + pr.phase);
      const drop = t * 1.55;
      pr.head.position.y = pr.baseY - drop;
      pr.piston.position.y = pr.head.position.y + 1.25;
      pressMat.emissiveIntensity = 0.2 + t * 0.5;
    }
    coreRing.rotation.z = elapsed * 0.4;
    coreRing2.rotation.z = -elapsed * 0.65;
    ringMat.opacity = 0.55 + Math.sin(elapsed * 2.5) * 0.2;
  };
};

// ===========================================================================
// 3. OCEAN RING
// ===========================================================================

const buildOcean = (b: MapBuilder, disposables: (THREE.Material | THREE.Texture)[]): void => {
  const m = b.mats;
  // big ring disc
  b.disc(30.5, 0, 0, 0, 2.6, m.panel, 64);
  b.setBounds(28.5, 28.5);
  // outer rim glow + hazard rim
  const rimMat = new THREE.MeshStandardMaterial({ color: 0x0f3d4a, metalness: 0.8, roughness: 0.35, emissive: 0x22c1c3, emissiveIntensity: 0.5 });
  disposables.push(rimMat);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(30.6, 0.34, 10, 96), rimMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = -0.05;
  b.root.add(rim);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x7fffd4, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  disposables.push(ringMat);
  for (const [r, y] of [[29.6, 0.03], [24.2, 0.03], [13.0, 0.03], [8.2, 0.03]]) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.14, r, 96), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = y;
    b.root.add(ring);
  }
  // radial spokes (visual)
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const len = 29.4 - 8.4;
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.03, len), ringMat);
    spoke.position.set(Math.cos(a) * (8.4 + len / 2), 0.03, Math.sin(a) * (8.4 + len / 2) * b.zStretch);
    spoke.rotation.y = -a + Math.PI / 2;
    b.root.add(spoke);
  }

  // animated water (shader) far below
  const waterUniforms = { uTime: { value: 0 } };
  const waterMat = new THREE.ShaderMaterial({
    uniforms: waterUniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vWorld;
      void main() {
        vec2 p = vWorld.xz;
        float w1 = sin(p.x * 0.18 + uTime * 0.9) * 0.5 + 0.5;
        float w2 = sin(p.y * 0.23 - uTime * 0.7 + sin(p.x * 0.09) * 1.6) * 0.5 + 0.5;
        float w3 = sin((p.x + p.y) * 0.31 + uTime * 1.4) * 0.5 + 0.5;
        float wave = (w1 * w2 + w3 * 0.4) / 1.4;
        float d = length(p);
        vec3 deep = vec3(0.01, 0.17, 0.26);
        vec3 shallow = vec3(0.08, 0.62, 0.68);
        vec3 col = mix(deep, shallow, smoothstep(20.0, 150.0, d) * 0.5 + wave * 0.5);
        float crest = smoothstep(0.72, 0.92, wave);
        col += vec3(0.7, 1.0, 0.95) * crest * 0.55;
        float foam = smoothstep(34.0, 30.0, d) * smoothstep(24.0, 30.0, d);
        col = mix(col, vec3(0.85, 1.0, 0.98), foam * 0.65);
        gl_FragColor = vec4(col, 0.94);
      }
    `,
  });
  disposables.push(waterMat);
  const water = new THREE.Mesh(new THREE.CircleGeometry(420, 64), waterMat);
  water.rotation.x = -Math.PI / 2;
  water.position.y = -2.6;
  b.root.add(water);

  // grey outer deck ring just under the floor for thickness silhouette
  const skirt = new THREE.Mesh(new THREE.CylinderGeometry(30.5, 27.5, 3.2, 64, 1, true), m.darkMetal);
  skirt.position.y = -1.75;
  b.root.add(skirt);

  // central circular dais
  b.disc(5.4, 0, 0.36, 0, 0.36, m.panelLight, 48);
  const daisGlow = new THREE.Mesh(new THREE.TorusGeometry(5.55, 0.07, 8, 72), new THREE.MeshBasicMaterial({ color: 0x7fffd4, toneMapped: false }));
  disposables.push(daisGlow.material as THREE.Material);
  daisGlow.rotation.x = Math.PI / 2;
  daisGlow.position.y = 0.38;
  b.root.add(daisGlow);

  // four floating buoy platforms around (at diagonals), height 0.6, with steps
  for (const [sx, sz] of [[-1, -1], [1, 1], [-1, 1], [1, -1]] as const) {
    const cx = sx * 12.5;
    const cz = sz * 12.5;
    const top = 0.62;
    b.platform(7.4, 7.4, cx, top, cz, 0.62, sx * sz > 0 ? m.panelLight : m.steel, { rounded: 0.25 });
    // buoy floats
    for (const [ox, oz] of [[-2.4, -2.4], [2.4, -2.4], [-2.4, 2.4], [2.4, 2.4]]) {
      b.cyl(0.55, 0.7, 0.9, cx + ox, -0.3, cz + oz, m.hazard, 12);
    }
    // ramp up (step) facing the arena centre
    const rampDir = sx > 0 ? -1 : 1;
    b.box(2.6, 0.3, 1.5, cx + rampDir * 4.7, 0.15, cz, m.steel, { rounded: 0.06 });
    b.box(2.6, 0.3, 1.5, cx + rampDir * 4.0, 0.45, cz, m.steel, { rounded: 0.06 });
    b.glowStrip(cx, 0.04, cz, 7.4, 0.03, 0.6).castShadow = false;
    if (sx * sz < 0) {
      // cover crate on two of the platforms
      b.box(1.8, 1.4, 1.8, cx, top + 0.7, cz, m.hazard, { rounded: 0.1 });
    }
  }

  // six small pylons (solid, with beacon) in a ring at radius 20.5
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    const x = Math.cos(a) * 20.5;
    const z = Math.sin(a) * 20.5;
    solidCyl(b, x, z, 0, 0.85, 2.6, m.panelDark, 12);
    b.cyl(0.95, 0.95, 0.18, x, 2.7, z, m.accent, 12);
    b.glowStrip(x, 1.5, z, 0.08, 1.2, 1.9, m.accent).castShadow = false;
  }

  // corner safety barriers (low walls) flanking the goal mouths
  for (const sz of [-1, 1]) {
    for (const sx of [-1, 1]) {
      b.box(0.5, 2.0, 3.2, sx * 8.8, 1.0, sz * 22.2, m.panelLight, { rounded: 0.08, rotY: sx * sz * 0.5 });
    }
  }

  // towers in the sea (visual only)
  const towerMat = new THREE.MeshStandardMaterial({ color: 0x1a3c4c, metalness: 0.7, roughness: 0.4, emissive: 0x22c1c3, emissiveIntensity: 0.15 });
  disposables.push(towerMat);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.3;
    const r = 58 + (i % 3) * 14;
    const h = 18 + (i % 4) * 9;
    b.cyl(0.8, 1.4, h, Math.cos(a) * r, h / 2 - 4, Math.sin(a) * r, towerMat, 8);
    const lampMat = new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? 0x7fffd4 : 0xffa42e, toneMapped: false });
    disposables.push(lampMat);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.8, 10, 8), lampMat);
    lamp.position.set(Math.cos(a) * r, h - 3, Math.sin(a) * r * b.zStretch);
    b.root.add(lamp);
  }

  // SNIPER NESTS — rock perches on the rim islands behind each base. Rail-only.
  sniperNest(b, { x: -16, z: -19.5, side: -1, h: 10, style: 'perch' }, disposables);
  sniperNest(b, { x: 16, z: 19.5, side: 1, h: 10.5, style: 'perch' }, disposables);
  coverWalls(b, 303, 6, -25, 25, -22, 22, {
    hMin: 1.8, hMax: 3.2,
    avoid: (x, z) =>
      Math.hypot(x, z) > 26 || Math.hypot(x, z) < 9 ||
      Math.hypot(x + 16, z + 19.5) < 9 || Math.hypot(x - 16, z - 19.5) < 9 ||
      (Math.abs(z) > 19 && Math.abs(x) < 11),
  });

  // spawns, goals & core
  teamSpawns(b, -26.6, [-7.5, -4.5, -1.5, 1.5, 4.5, 7.5]);
  goalZone(b, 0, -22.5);
  goalZone(b, 1, 22.5);
  b.core(0, 1.01, 0);

  const anchors: [number, number][] = [[-6.5, -6.5], [6.5, -6.5], [-6.5, 6.5], [6.5, 6.5], [-12.5, 0], [12.5, 0]];
  for (const [x, z] of anchors) b.anchorPoint(x, 0.09, z, 0, 2.3);

  b.mag({ type: 'crate', weight: 'light', position: [-3.8, 0.4, -7.5], half: [0.36, 0.36, 0.36], color: 0x6fffe0, label: 'BUOY CRATE' });
  b.mag({ type: 'crate', weight: 'light', position: [3.9, 0.4, -7.4], half: [0.36, 0.36, 0.36], color: 0x6fffe0, label: 'BUOY CRATE' });
  b.mag({ type: 'crate', weight: 'light', position: [-3.9, 0.4, 7.4], half: [0.36, 0.36, 0.36], color: 0xffd27a, label: 'BUOY CRATE' });
  b.mag({ type: 'crate', weight: 'light', position: [3.8, 0.4, 7.5], half: [0.36, 0.36, 0.36], color: 0xffd27a, label: 'BUOY CRATE' });
  b.mag({ type: 'crate', weight: 'medium', position: [-12.5, 1.26, -12.5], half: [0.62, 0.62, 0.62], color: 0x8fa9d9, label: 'CARGO POD' });
  b.mag({ type: 'crate', weight: 'medium', position: [12.5, 1.26, 12.5], half: [0.62, 0.62, 0.62], color: 0x8fa9d9, label: 'CARGO POD' });
  b.mag({ type: 'crate', weight: 'medium', position: [-8.5, 0.7, 5.5], rotationY: 0.4, half: [0.62, 0.62, 0.62], color: 0x8fa9d9, label: 'CARGO POD' });
  b.mag({ type: 'crate', weight: 'medium', position: [8.6, 0.7, -5.4], rotationY: 0.2, half: [0.62, 0.62, 0.62], color: 0x8fa9d9, label: 'CARGO POD' });
  b.mag({ type: 'platform', weight: 'heavy', position: [-15.5, 0.24, 3.5], rotationY: 0.5, half: [1.5, 0.24, 1.0], color: 0x8d7bff, label: 'FLOAT PLATFORM' });
  b.mag({ type: 'platform', weight: 'heavy', position: [15.5, 0.24, -3.5], rotationY: 0.5, half: [1.5, 0.24, 1.0], color: 0x8d7bff, label: 'FLOAT PLATFORM' });
  b.mag({ type: 'plate', weight: 'light', position: [0, 0.11, 12.6], half: [0.8, 0.09, 0.8], color: 0x9bf6ff, label: 'TIDE PLATE' });
  b.mag({ type: 'plate', weight: 'light', position: [0, 0.11, -12.6], half: [0.8, 0.09, 0.8], color: 0x9bf6ff, label: 'TIDE PLATE' });

  // rails across the water on both sides
  b.rail([-20, 3.1, -9.5], [-22.5, 3.6, 9.5]);
  b.rail([20, 3.1, 9.5], [22.5, 3.6, -9.5]);

  b.result.update = (_dt, elapsed) => {
    waterUniforms.uTime.value = elapsed;
    rimMat.emissiveIntensity = 0.4 + Math.sin(elapsed * 1.6) * 0.2;
    ringMat.opacity = 0.55 + Math.sin(elapsed * 2.1) * 0.2;
    daisGlow.rotation.z = elapsed * 0.3;
  };
};

// ===========================================================================
// 4. NEON PLAZA
// ===========================================================================

const buildPlaza = (b: MapBuilder, disposables: (THREE.Material | THREE.Texture)[]): void => {
  const m = b.mats;
  // main floor
  b.platform(60, 68, 0, 0, 0, 2.2, m.panel, { rounded: 0.1 });
  // checker glow tiles down the centre
  for (let i = -8; i <= 8; i++) {
    const mat = i % 2 === 0 ? m.panelLight : m.darkMetal;
    b.box(3.0, 0.05, 3.0, 0, 0.03, i * 3.2, mat, { collide: false, cast: false });
  }
  for (const x of [-5.2, 5.2]) b.glowStrip(x, 0.06, 0, 0.1, 0.03, 52, m.accent);

  boundary(b, 30, 34, m.darkMetal);

  // mezzanine galleries west & east at height 3.1
  const mezzTop = 3.1;
  for (const sx of [-1, 1]) {
    b.platform(8.0, 40, sx * 22.5, mezzTop, 0, 0.55, m.panelLight, { rounded: 0.06 });
    b.fence(sx * 18.6, -20, sx * 18.6, 20, mezzTop, 1.0);
    b.glowStrip(sx * 18.7, mezzTop - 0.28, 0, 0.14, 0.06, 40);
    for (const z of [-18, -6, 6, 18]) {
      b.box(0.6, mezzTop, 0.6, sx * 18.9, mezzTop / 2, z, m.darkMetal, { rounded: 0.06 });
      b.box(0.6, mezzTop, 0.6, sx * 26.2, mezzTop / 2, z, m.darkMetal, { rounded: 0.06 });
    }
    // stairs up at both ends
    b.stairs(sx * 22.5, -27.1, 0, mezzTop, 3.8, 1, m.steel);
    b.stairs(sx * 22.5, 27.1, 0, mezzTop, 3.8, -1, m.steel);
    // shop fronts under the mezzanine (cover)
    for (const z of [-13, 0, 13]) {
      b.box(5.0, 2.4, 5.2, sx * 27.2, 1.2, z, m.panelDark, { rounded: 0.1 });
      b.glowStrip(sx * 24.62, 2.75, z, 0.1, 0.22, 4.4, sx > 0 ? m.accent : m.accentSoft);
      b.box(4.2, 0.16, 4.4, sx * 26.6, 2.48, z, m.glass, { collide: false, cast: false });
    }
  }

  // two cross bridges at z=±10.5 connecting the mezzanines
  for (const sz of [-1, 1]) {
    const z = sz * 10.5;
    b.platform(36.5, 3.2, 0, mezzTop, z, 0.42, m.steel, { rounded: 0.05 });
    b.fence(-18.2, z - 1.55, 18.2, z - 1.55, mezzTop, 0.95);
    b.fence(-18.2, z + 1.55, 18.2, z + 1.55, mezzTop, 0.95);
    b.glowStrip(0, mezzTop - 0.22, z, 36.4, 0.06, 0.14);
    // support arches
    for (const x of [-11, 0, 11]) {
      b.box(0.55, mezzTop, 0.55, x, mezzTop / 2, z + sz * 2.1, m.darkMetal, { rounded: 0.06 });
    }
    // breakable glass guard right in the bridge centre-sides
    b.box(1.2, 0.55, 2.8, sz * 11.5, mezzTop - 0.27, z, m.hazard, { collide: false, cast: false });
  }

  // central circular stage
  b.disc(5.6, 0, 0.4, 0, 0.4, m.panelLight, 48);
  const pinkMat = new THREE.MeshBasicMaterial({ color: 0xff4d8d, toneMapped: false });
  const violetMat = new THREE.MeshBasicMaterial({ color: 0xb46bff, toneMapped: false });
  disposables.push(pinkMat, violetMat);
  const stageRing = new THREE.Mesh(new THREE.TorusGeometry(5.75, 0.075, 8, 72), pinkMat);
  stageRing.rotation.x = Math.PI / 2;
  stageRing.position.y = 0.42;
  b.root.add(stageRing);
  // rotating holographic rings above stage
  const holo1 = new THREE.Mesh(new THREE.TorusGeometry(4.2, 0.06, 6, 64), violetMat);
  holo1.rotation.x = Math.PI / 2;
  holo1.position.y = 6.6;
  b.root.add(holo1);
  const holo2 = new THREE.Mesh(new THREE.TorusGeometry(3.3, 0.045, 6, 56), pinkMat);
  holo2.rotation.x = Math.PI / 2 + 0.35;
  holo2.position.y = 6.9;
  b.root.add(holo2);
  const holo3 = new THREE.Mesh(new THREE.TorusGeometry(4.9, 0.03, 6, 64), pinkMat);
  holo3.rotation.x = Math.PI / 2 - 0.22;
  holo3.position.y = 7.2;
  b.root.add(holo3);

  // kiosks & neon columns on the floor
  for (const [x, z] of [[-10.5, -15], [10.5, 15], [-10.5, 15], [10.5, -15]] as const) {
    b.box(3.6, 2.7, 3.6, x, 1.35, z, m.panelDark, { rounded: 0.12 });
    b.box(4.0, 0.28, 4.0, x, 2.84, z, m.panelLight, { rounded: 0.08, collide: false });
    const neon = new THREE.Mesh(new THREE.BoxGeometry(3.7, 0.2, 3.7 * b.zStretch), Math.abs(x) > 10 && z > 0 ? pinkMat : violetMat);
    neon.position.set(x, 2.0, z * b.zStretch);
    b.root.add(neon);
    b.sign(Math.abs(z) > 14 && z < 0 ? 'ARCADE' : z > 0 ? 'NEON' : 'FLUX', '24H', x, 3.8, z, 3.2, 1.0, z > 0 ? Math.PI : 0, z > 0 ? 0xff4d8d : 0x9b5cff);
  }
  // cover benches & planters
  for (const sx of [-1, 1]) {
    b.box(6.0, 1.05, 1.4, sx * 8.5, 0.525, sx * 9.0, m.panelLight, { rounded: 0.2 });
    b.glowStrip(sx * 8.5, 1.08, sx * 9.0, 5.2, 0.03, 0.14, m.accent);
    b.cyl(1.25, 1.4, 1.2, sx * 13.5, 0.6, sx * -3.5, m.panelDark, 10);
    solidCyl(b, sx * 13.6, sx * -3.6, 0, 1.15, 1.15, m.panelLight, 10);
    // neon plant tree
    b.cyl(0.16, 0.24, 2.8, sx * 13.6, 2.5, sx * -3.6, m.darkMetal, 8);
    const leaves = new THREE.Mesh(new THREE.IcosahedronGeometry(1.05, 1), sx > 0 ? pinkMat : violetMat);
    leaves.position.set(sx * 13.6, 4.1, sx * -3.6 * b.zStretch);
    b.root.add(leaves);
  }

  // giant billboards on boundary walls
  b.sign('MAGNET BREAK', 'CONTROL THE FIELD', 0, 8.6, -33.4, 22, 5.2, 0, 0x9b5cff);
  b.sign('FLUX OVERDRIVE', 'NEON PLAZA — 24H', 0, 8.6, 33.4, 22, 5.2, Math.PI, 0xff4d8d);
  b.sign('VECTOR MARKET', 'LEVEL 2 →', 29.4, 8.2, 0, 15, 4.2, -Math.PI / 2, 0x2fe6ff);
  b.sign('MAG LEAGUE', 'SEASON 01', -29.4, 8.2, 0, 15, 4.2, Math.PI / 2, 0xffa42e);

  // floating decorative sky ads / lanterns
  const lanternMat = new THREE.MeshBasicMaterial({ color: 0xffd27a, toneMapped: false });
  disposables.push(lanternMat);
  for (let i = 0; i < 6; i++) {
    const x = -22 + i * 8.8;
    const l = new THREE.Mesh(new THREE.OctahedronGeometry(0.35, 0), i % 2 === 0 ? lanternMat : pinkMat);
    l.position.set(x, 11 + (i % 2) * 0.8, -19 * b.zStretch);
    b.root.add(l);
  }

  // SNIPER NESTS — observatory domes behind each home base. Rail-only.
  sniperNest(b, { x: -14, z: -21, side: -1, h: 10, style: 'dome' }, disposables);
  sniperNest(b, { x: 14, z: 21, side: 1, h: 10.5, style: 'dome' }, disposables);
  coverWalls(b, 404, 6, -17, 17, -20, 20, {
    hMin: 1.6, hMax: 3.0,
    avoid: (x, z) => Math.hypot(x, z) < 8 || Math.hypot(x + 14, z + 21) < 8 || Math.hypot(x - 14, z - 21) < 8,
  });

  // spawns, goals, core
  defaultSpawns(b, -29.5);
  goalZone(b, 0, -25.5);
  goalZone(b, 1, 25.5);
  b.core(0, 1.06, 0);

  const anchors: [number, number][] = [[-7.5, -6], [7.5, -6], [-7.5, 6], [7.5, 6], [0, -11.5], [0, 11.5]];
  for (const [x, z] of anchors) b.anchorPoint(x, 0.09, z, 0, 2.3);

  b.mag({ type: 'crate', weight: 'light', position: [-4.2, 0.4, -4.2], half: [0.36, 0.36, 0.36], color: 0xff7ab3, label: 'NEON CUBE' });
  b.mag({ type: 'crate', weight: 'light', position: [4.2, 0.4, -4.2], half: [0.36, 0.36, 0.36], color: 0x9b8cff, label: 'NEON CUBE' });
  b.mag({ type: 'crate', weight: 'light', position: [-4.2, 0.4, 4.2], half: [0.36, 0.36, 0.36], color: 0x9b8cff, label: 'NEON CUBE' });
  b.mag({ type: 'crate', weight: 'light', position: [4.2, 0.4, 4.2], half: [0.36, 0.36, 0.36], color: 0xff7ab3, label: 'NEON CUBE' });
  b.mag({ type: 'crate', weight: 'medium', position: [-8.0, 0.66, 0.5], half: [0.66, 0.66, 0.66], color: 0x8fa9d9, label: 'HOLO CRATE' });
  b.mag({ type: 'crate', weight: 'medium', position: [8.0, 0.66, -0.5], half: [0.66, 0.66, 0.66], color: 0x8fa9d9, label: 'HOLO CRATE' });
  b.mag({ type: 'crate', weight: 'medium', position: [8.2, 0.66, 0.9], rotationY: 0.3, half: [0.66, 0.66, 0.66], color: 0x8fa9d9, label: 'HOLO CRATE' });
  b.mag({ type: 'platform', weight: 'heavy', position: [-14, 0.24, 12], half: [1.6, 0.24, 1.0], color: 0x8d7bff, label: 'STAGE DECK' });
  b.mag({ type: 'platform', weight: 'heavy', position: [14, 0.24, -12], half: [1.6, 0.24, 1.0], color: 0x8d7bff, label: 'STAGE DECK' });
  b.mag({ type: 'plate', weight: 'light', position: [0, 0.1, 8.2], half: [0.78, 0.09, 0.78], color: 0xff9ec7, label: 'LASER PLATE' });
  b.mag({ type: 'plate', weight: 'light', position: [0, 0.1, -8.2], half: [0.78, 0.09, 0.78], color: 0xff9ec7, label: 'LASER PLATE' });
  b.mag({ type: 'panel', weight: 'light', position: [-11, 3.96, 10.5], half: [1.5, 0.85, 0.09], color: 0xffb3d9, label: 'NEON PANEL', breakable: true, hp: 55, fixed: true });
  b.mag({ type: 'panel', weight: 'light', position: [11, 3.96, -10.5], half: [1.5, 0.85, 0.09], color: 0xffb3d9, label: 'NEON PANEL', breakable: true, hp: 55, fixed: true });

  // rails between the bridges along Y? straight lines along X at z=±14.2
  b.rail([-16, 3.5, -14.2], [16, 3.5, -14.2]);
  b.rail([16, 3.5, 14.2], [-16, 3.5, 14.2]);

  b.result.update = (_dt, elapsed) => {
    holo1.rotation.z = elapsed * 0.4;
    holo2.rotation.z = -elapsed * 0.55;
    holo3.rotation.z = elapsed * 0.3;
    holo1.position.y = 6.6 + Math.sin(elapsed * 1.3) * 0.25;
    holo2.position.y = 6.9 + Math.sin(elapsed * 1.3 + 1.4) * 0.3;
    pinkMat.color.setHSL(0.92, 1, 0.62 + Math.sin(elapsed * 3) * 0.06);
    void violetMat;
  };
};

// ===========================================================================
// 5. AETHER SUMMIT — extreme verticality
// ===========================================================================

const buildSummit = (b: MapBuilder, disposables: (THREE.Material | THREE.Texture)[]): void => {
  const m = b.mats;
  // base sky deck
  b.platform(60, 68, 0, 0, 0, 2.4, m.panel, { rounded: 0.12 });
  b.glowStrip(0, 0.025, 0, 0.26, 0.03, 56).castShadow = false;
  for (const x of [-8, 8]) b.glowStrip(x, 0.025, 0, 0.1, 0.03, 50).castShadow = false;
  for (const z of [-6, 6]) b.box(44, 0.04, 0.4, 0, 0.02, z, m.hazard, { collide: false, cast: false });
  // under-deck floating rock / supports
  for (const [x, z] of [[-24, -24], [24, -24], [-24, 24], [24, 24], [0, -29], [0, 29]]) {
    b.cyl(1.5, 0.4, 16, x, -8.5, z, m.darkMetal, 8);
  }

  const APEX_RING = new THREE.MeshBasicMaterial({ color: 0xbfc8ff, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const GOLD_RING = new THREE.MeshBasicMaterial({ color: 0xffd27a, toneMapped: false });
  disposables.push(APEX_RING, GOLD_RING);

  // generic terrace with support columns, glow edge and a staircase down to baseY
  const terrace = (
    cx: number,
    cz: number,
    w: number,
    d: number,
    top: number,
    baseY: number,
    stairX: number,
    stairSide: 1 | -1,
    stairW = 3.4,
  ): void => {
    b.platform(w, d, cx, top, cz, 0.5, m.panelLight, { rounded: 0.06 });
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const px = cx + sx * (w / 2 - 1.1);
        const pz = cz + sz * (d / 2 - 1.1);
        const h = top - baseY;
        if (h > 0.25) b.box(0.55, h, 0.55, px, baseY + h / 2, pz, m.darkMetal, { rounded: 0.05 });
      }
    }
    b.glowStrip(cx, top + 0.02, cz + (stairSide > 0 ? -1 : 1) * (d / 2 - 0.28), w - 1.4, 0.04, 0.12, m.accent).castShadow = false;
    const n = Math.max(2, Math.round((top - baseY) / 0.4));
    const runTotal = n * 0.85;
    const zStart = cz + stairSide * (d / 2 + 0.4 + runTotal);
    b.stairs(stairX, zStart, baseY, top, stairW, stairSide > 0 ? -1 : 1, m.steel);
    b.glowStrip(stairX, baseY + 0.03, zStart - stairSide * runTotal * 0.5, stairW + 0.2, 0.03, 0.1).castShadow = false;
  };

  // four corner terraces (level 1, top 3.6)
  terrace(-17, -16, 16, 16, 3.6, 0, -11.6, 1);
  terrace(17, -16, 16, 16, 3.6, 0, 11.6, 1);
  terrace(-17, 16, 16, 16, 3.6, 0, -11.6, -1);
  terrace(17, 16, 16, 16, 3.6, 0, 11.6, -1);

  // upper terraces (level 2, top 7.2) — their stairs begin on the level-1 terrace surface
  terrace(-17, -20.5, 9, 8, 7.2, 3.6, -19.5, 1, 3.0);
  terrace(17, -20.5, 9, 8, 7.2, 3.6, 19.5, 1, 3.0);
  terrace(-17, 20.5, 9, 8, 7.2, 3.6, -19.5, -1, 3.0);
  terrace(17, 20.5, 9, 8, 7.2, 3.6, 19.5, -1, 3.0);

  // level-1 sky bridges across the north & south sides
  for (const sz of [-1, 1]) {
    const z = sz * 16;
    b.platform(20, 3.0, 0, 3.6, z, 0.36, m.steel, { rounded: 0.04 });
    b.fence(-9.7, z - 1.42, 9.7, z - 1.42, 3.6, 0.9);
    b.fence(-9.7, z + 1.42, 9.7, z + 1.42, 3.6, 0.9);
    b.glowStrip(0, 3.4, z, 19.6, 0.06, 0.14);
    // support struts under the bridge
    for (const x of [-6.5, 0, 6.5]) b.box(0.45, 3.6, 0.45, x, 1.8, z, m.darkMetal, { rounded: 0.05 });

    // level-2 sky bridge spanning between the upper terraces
    const z2 = sz * 20.5;
    b.platform(26, 2.6, 0, 7.2, z2, 0.34, m.steel, { rounded: 0.04 });
    b.fence(-12.7, z2 - 1.24, 12.7, z2 - 1.24, 7.2, 0.9);
    b.fence(-12.7, z2 + 1.24, 12.7, z2 + 1.24, 7.2, 0.9);
    b.glowStrip(0, 7.02, z2, 25.6, 0.06, 0.14, m.accent);
    for (const x of [-10, -5, 0, 5, 10]) b.box(0.4, 3.6, 0.4, x, 5.4, z2, m.darkMetal, { rounded: 0.05 });
    b.rail([-11, 8.7, z2 + sz * 0.4], [11, 8.7, z2 + sz * 0.4]);
  }

  // crown decks (level 3, top 10.8) on top of each upper terrace — reachable with mobility abilities
  const crowns: [number, number, number][] = [
    [-17, -22.2, 10.8],
    [17, -22.2, 10.8],
    [-17, 22.2, 10.8],
    [17, 22.2, 10.8],
  ];
  for (const [cx, cz, top] of crowns) {
    b.platform(4.4, 3.6, cx, top, cz, 0.36, m.panelLight, { rounded: 0.08 });
    b.cyl(0.28, 0.4, top - 7.2, cx, 7.2 + (top - 7.2) / 2, cz, m.darkMetal, 8);
    b.glowStrip(cx, top + 0.02, cz, 3.6, 0.04, 0.1, m.accent).castShadow = false;
    const halo = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.05, 6, 40), APEX_RING);
    halo.rotation.x = Math.PI / 2;
    halo.position.set(cx, top + 0.45, cz * b.zStretch);
    b.root.add(halo);
  }

  // floating apex platform + stepping stones in the centre column (extreme height)
  const apex = b.platform(5.2, 5.2, 0, 12.6, 0, 0.42, m.gold, { rounded: 0.12 });
  apex.userData.mbDynamic = true; // bobs up and down in result.update — keep it out of the static batch
  const apexGlow = new THREE.Mesh(new THREE.TorusGeometry(3.7, 0.08, 8, 48), GOLD_RING);
  apexGlow.rotation.x = Math.PI / 2;
  apexGlow.position.y = 12.62;
  b.root.add(apexGlow);
  const apexHalo = new THREE.Mesh(new THREE.TorusGeometry(4.4, 0.045, 6, 56), APEX_RING);
  apexHalo.rotation.x = Math.PI / 2;
  apexHalo.position.y = 13.4;
  b.root.add(apexHalo);
  const stones: [number, number, number, number, number][] = [
    [0, 6.2, 8.6, 3.2, 3.2],
    [0, 9.4, 4.8, 2.6, 2.6],
    [0, 11.2, -4.6, 2.4, 2.4],
    [0, 9.6, -8.4, 2.6, 2.6],
  ];
  for (const [x, y, z, w, d] of stones) {
    b.platform(w, d, x, y, z, 0.32, m.panelLight, { rounded: 0.1 });
    b.glowStrip(x, y + 0.02, z, w * 0.7, 0.04, 0.1, m.accent).castShadow = false;
  }
  // tall spires rising from the deck (visual)
  for (const [x, z, h] of [[-27.5, -30, 22], [27.5, -30, 18], [-27.5, 30, 17], [27.5, 30, 23]] as const) {
    b.cyl(0.35, 1.2, h, x, h / 2, z, m.darkMetal, 8);
    b.glowStrip(x, h, z, 0.7, 0.7, 0.7, m.accent).castShadow = false;
    b.cyl(2.2, 2.2, 0.3, x, h * 0.72, z, m.panelDark, 8);
  }
  // distant floating islands (visual only)
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + 0.35;
    const r = 62 + (i % 3) * 16;
    const y = 6 + ((i * 7) % 26);
    const isle = new THREE.Mesh(new THREE.ConeGeometry(7 + (i % 4) * 2.5, 5, 6), m.darkMetal);
    isle.rotation.x = Math.PI;
    isle.position.set(Math.cos(a) * r, y, Math.sin(a) * r * b.zStretch);
    b.root.add(isle);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(7 + (i % 4) * 2.5, 6 + (i % 3) * 2, 0.8, 6), i % 2 === 0 ? m.panel : m.panelLight);
    cap.position.set(isle.position.x, y + 2.8, isle.position.z);
    b.root.add(cap);
  }

  // SNIPER NESTS — summit arches on the outer corners behind each base.
  // Rail-only: the arch legs are sheer and there is no stair.
  sniperNest(b, { x: -26.5, z: -22, side: -1, h: 11, style: 'arch' }, disposables);
  sniperNest(b, { x: 26.5, z: 22, side: 1, h: 11.5, style: 'arch' }, disposables);
  coverWalls(b, 505, 6, -24, 24, -20, 20, {
    hMin: 2.0, hMax: 3.6,
    avoid: (x, z) =>
      Math.hypot(x, z) < 9 || (Math.abs(x) > 8.5 && Math.abs(z) > 7.5) ||
      (Math.abs(z) > 14.5 && Math.abs(z) < 17.5 && Math.abs(x) < 11) ||
      (Math.abs(z) > 19 && Math.abs(z) < 22 && Math.abs(x) < 14) ||
      Math.hypot(x + 26.5, z + 22) < 8 || Math.hypot(x - 26.5, z - 22) < 8,
  });

  // spawns, goals, core
  defaultSpawns(b, -29.5);
  goalZone(b, 0, -25.5);
  goalZone(b, 1, 25.5);
  b.core(0, 1.08, 0);
  boundary(b, 30, 34, m.panelDark);

  const anchors: [number, number, number][] = [
    [-7, 0, -7], [7, 0, -7], [-7, 0, 7], [7, 0, 7], [0, 0, -12], [0, 0, 12],
    [-17, 3.6, -16], [17, 3.6, -16], [-17, 3.6, 16], [17, 3.6, 16],
    [0, 3.6, -16], [0, 3.6, 16],
  ];
  for (const [x, y, z] of anchors) b.anchorPoint(x, y + 0.09, z, 0, 2.3);

  // magnetic objects scattered across ground + terraces
  b.mag({ type: 'crate', weight: 'light', position: [-4.6, 0.42, -4.6], half: [0.42, 0.42, 0.42], color: 0xbfc8ff, label: 'AETHER CUBE' });
  b.mag({ type: 'crate', weight: 'light', position: [4.6, 0.42, -4.6], rotationY: 0.3, half: [0.42, 0.42, 0.42], color: 0xbfc8ff, label: 'AETHER CUBE' });
  b.mag({ type: 'crate', weight: 'light', position: [-4.6, 0.42, 4.6], half: [0.42, 0.42, 0.42], color: 0xffd27a, label: 'AETHER CUBE' });
  b.mag({ type: 'crate', weight: 'light', position: [4.6, 0.42, 4.6], rotationY: -0.4, half: [0.42, 0.42, 0.42], color: 0xffd27a, label: 'AETHER CUBE' });
  b.mag({ type: 'crate', weight: 'medium', position: [-11, 4.32, -13], half: [0.62, 0.62, 0.62], color: 0x8fa9d9, label: 'SKY CARGO' });
  b.mag({ type: 'crate', weight: 'medium', position: [11, 4.32, 13], half: [0.62, 0.62, 0.62], color: 0x8fa9d9, label: 'SKY CARGO' });
  b.mag({ type: 'crate', weight: 'medium', position: [13, 4.32, -13], half: [0.62, 0.62, 0.62], color: 0x8fa9d9, label: 'SKY CARGO' });
  b.mag({ type: 'crate', weight: 'medium', position: [-13, 4.32, 13], half: [0.62, 0.62, 0.62], color: 0x8fa9d9, label: 'SKY CARGO' });
  b.mag({ type: 'crate', weight: 'light', position: [-21, 4.02, -21], half: [0.38, 0.38, 0.38], color: 0xbfc8ff, label: 'AETHER CUBE' });
  b.mag({ type: 'crate', weight: 'light', position: [21, 4.02, 21], half: [0.38, 0.38, 0.38], color: 0xffd27a, label: 'AETHER CUBE' });
  b.mag({ type: 'platform', weight: 'heavy', position: [-6, 0.24, 11.5], half: [1.7, 0.24, 1.1], color: 0x8d7bff, label: 'SKY PLATFORM' });
  b.mag({ type: 'platform', weight: 'heavy', position: [6, 0.24, -11.5], half: [1.7, 0.24, 1.1], color: 0x8d7bff, label: 'SKY PLATFORM' });
  b.mag({ type: 'plate', weight: 'light', position: [0, 0.1, -9.2], half: [0.78, 0.09, 0.78], color: 0xffd27a, label: 'SUMMIT PLATE' });
  b.mag({ type: 'plate', weight: 'light', position: [0, 0.1, 9.2], half: [0.78, 0.09, 0.78], color: 0xffd27a, label: 'SUMMIT PLATE' });
  b.mag({ type: 'panel', weight: 'light', position: [-5.2, 4.5, -16], half: [1.4, 0.85, 0.09], color: 0xbfd6ff, label: 'AETHER PANEL', breakable: true, hp: 55, fixed: true });
  b.mag({ type: 'panel', weight: 'light', position: [5.2, 4.5, 16], half: [1.4, 0.85, 0.09], color: 0xbfd6ff, label: 'AETHER PANEL', breakable: true, hp: 55, fixed: true });

  // rails along bridges and terraces
  b.rail([-10, 5.6, -16], [10, 5.6, -16]);
  b.rail([10, 5.6, 16], [-10, 5.6, 16]);
  b.rail([-16, 9.0, -12.5], [-16, 9.0, 12.5]);
  b.rail([16, 9.0, 12.5], [16, 9.0, -12.5]);

  b.result.update = (_dt, elapsed) => {
    apex.position.y = 12.6 + Math.sin(elapsed * 1.1) * 0.22;
    apexGlow.position.y = apex.position.y + 0.02;
    apexGlow.rotation.z = elapsed * 0.5;
    apexHalo.position.y = apex.position.y + 0.8;
    apexHalo.rotation.z = -elapsed * 0.7;
    APEX_RING.opacity = 0.55 + Math.sin(elapsed * 2.2) * 0.2;
  };
};

// ===========================================================================
// 6. IRONHARBOR — dockyard with harbor currents & gantry cranes
// ===========================================================================

const buildIronharbor = (b: MapBuilder, disposables: (THREE.Material | THREE.Texture)[]): void => {
  const m = b.mats;
  // dock floor
  b.platform(64, 70, 0, 0, 0, 2.4, m.panel, { rounded: 0.1 });
  // plank seams & hazard lane markings
  for (let i = -7; i <= 7; i++) b.box(62, 0.03, 0.28, 0, 0.015, i * 4.4, m.darkMetal, { collide: false, cast: false });
  for (const x of [-14, 14]) b.glowStrip(x, 0.05, 0, 0.16, 0.03, 56, m.hazard);
  // water gaps visual at the edges (dark inset channels)
  for (const sx of [-1, 1]) {
    b.box(6, 0.1, 64, sx * 29, -0.4, 0, m.darkMetal, { collide: false, cast: false });
    const waterMat = new THREE.MeshBasicMaterial({ color: 0x0a2e40, toneMapped: false });
    disposables.push(waterMat);
    const water = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 64 * b.zStretch), waterMat);
    water.rotation.x = -Math.PI / 2;
    water.position.set(sx * 29, -0.34, 0);
    b.root.add(water);
  }

  // central pier (raised deck) with the core
  b.platform(18, 10, 0, 0.55, 0, 0.55, m.panelLight, { rounded: 0.08 });
  b.glowStrip(0, 0.58, -5.1, 17, 0.05, 0.18, m.accent);
  b.glowStrip(0, 0.58, 5.1, 17, 0.05, 0.18, m.accent);
  for (const sx of [-1, 1]) {
    // pier access ramps
    b.box(4, 0.3, 3.2, sx * 11.4, 0.15, 0, m.steel, { rounded: 0.05 });
    b.box(4, 0.3, 3.2, sx * 10.2, 0.4, 0, m.steel, { rounded: 0.05 });
  }

  // harbor current channels: undertow pulling toward the pier on both flanks
  const currentMat = new THREE.MeshBasicMaterial({ color: 0x35b6ff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  disposables.push(currentMat);
  for (const sx of [-1, 1]) {
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 56 * b.zStretch), currentMat);
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(sx * 10.5, 0.035, 0);
    strip.rotation.z = sx * 0; // flow visual chevrons added below
    b.root.add(strip);
    // chevron flow markers
    for (let i = 0; i < 8; i++) {
      const ch = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.9, 4), currentMat);
      ch.rotation.x = Math.PI / 2;
      ch.rotation.z = sx > 0 ? -Math.PI / 2 : Math.PI / 2;
      ch.position.set(sx * 10.5 + (sx > 0 ? -0.8 : 0.8), 0.06, (-24 + i * 7) * b.zStretch);
      b.root.add(ch);
    }
    b.hazard(sx * 10.5, 1.2, 0, 2.3, 1.2, 28, 'push', 14, { dir: [-sx, 0, 0], label: 'HARBOR CURRENT' });
  }
  // tidal push near each goal mouth (periodic surge toward midfield)
  b.hazard(0, 1.2, -22, 12, 1.2, 3.2, 'push', 12, { dir: [0, 0, 1], label: 'TIDAL SURGE', period: 9, duty: 0.4, offset: 0 });
  b.hazard(0, 1.2, 22, 12, 1.2, 3.2, 'push', 12, { dir: [0, 0, -1], label: 'TIDAL SURGE', period: 9, duty: 0.4, offset: 4.5 });
  const tideMat = new THREE.MeshBasicMaterial({ color: 0x35b6ff, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  disposables.push(tideMat);
  for (const sz of [-1, 1]) {
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(24, 6.4 * b.zStretch), tideMat);
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(0, 0.032, sz * 22 * b.zStretch);
    b.root.add(strip);
  }

  // container stacks (solid cover) + breakable container walls
  const contColors = [m.hazard, m.panelDark, m.accentSoft];
  const contSpots: [number, number, number, number][] = [
    [-20, -18, 0.3, 1], [-20, -10, -0.2, 2], [20, 18, 0.5, 0], [20, 10, -0.4, 1],
    [-22, 8, 0.1, 2], [22, -8, -0.3, 0], [-14, 20, 0.2, 1], [14, -20, -0.1, 2],
  ];
  contSpots.forEach(([x, z, ry, ci], i) => {
    const w = 4.2 + (i % 3) * 0.8;
    const h = 2.6 + (i % 2) * 1.4;
    b.box(w, h, 3.0, x, h / 2, z, contColors[ci], { rotY: ry, rounded: 0.06 });
    b.glowStrip(x, h + 0.02, z, w * 0.8, 0.07, 0.14, m.accent);
  });
  // breakable container panels guarding mid lanes
  b.mag({ type: 'panel', weight: 'medium', position: [-6.5, 1.5, -14], half: [0.09, 1.5, 2.2], color: 0xffb066, label: 'CONTAINER WALL', breakable: true, hp: 90, fixed: true });
  b.mag({ type: 'panel', weight: 'medium', position: [6.5, 1.5, 14], half: [0.09, 1.5, 2.2], color: 0xffb066, label: 'CONTAINER WALL', breakable: true, hp: 90, fixed: true });
  b.mag({ type: 'panel', weight: 'medium', position: [-6.5, 1.5, 14], half: [0.09, 1.5, 2.2], color: 0xffb066, label: 'CONTAINER WALL', breakable: true, hp: 90, fixed: true });
  b.mag({ type: 'panel', weight: 'medium', position: [6.5, 1.5, -14], half: [0.09, 1.5, 2.2], color: 0xffb066, label: 'CONTAINER WALL', breakable: true, hp: 90, fixed: true });

  // gantry cranes (visual + support columns)
  const craneMat = new THREE.MeshStandardMaterial({ color: 0x5a3a1e, metalness: 0.8, roughness: 0.5, emissive: 0xff8a3c, emissiveIntensity: 0.12 });
  disposables.push(craneMat);
  const craneHooks: { g: THREE.Group; phase: number; z: number; hook: THREE.Mesh }[] = [];
  for (const [x, z] of [[-24, -16], [24, -16], [-24, 16], [24, 16]] as const) {
    const g = new THREE.Group();
    g.position.set(x, 0, z * b.zStretch);
    // beam reaches 7 units toward the arena centre; hook sits at mid-span
    const inX = x > 0 ? -1 : 1;
    const beam = new THREE.Mesh(new THREE.BoxGeometry(14, 0.7, 1.1), craneMat);
    beam.position.set(inX * 7, 9.2, 0);
    beam.castShadow = true;
    g.add(beam);
    for (const lx of [inX * 1, inX * 13]) {
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.7, 9.4, 0.7), m.darkMetal);
      col.position.set(lx, 4.7, 0);
      col.castShadow = true;
      g.add(col);
    }
    const hookX = inX * 7;
    const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 3.2, 6), m.steel);
    cable.position.set(hookX, 7.6, 0);
    g.add(cable);
    const hookBox = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.8, 1.8), contColors[1]);
    hookBox.position.set(hookX, 5.6, 0);
    hookBox.castShadow = true;
    g.add(hookBox);
    b.root.add(g);
    craneHooks.push({ g, phase: x + z, z, hook: hookBox });
  }

  // SNIPER NESTS — gantry skybridges behind each home base. Rail-only.
  sniperNest(b, { x: -14, z: -23, side: -1, h: 10, style: 'beam' }, disposables);
  sniperNest(b, { x: 14, z: 23, side: 1, h: 10.5, style: 'beam' }, disposables);
  coverWalls(b, 606, 6, -26, 26, -20, 20, {
    hMin: 2.2, hMax: 3.8,
    avoid: (x, z) =>
      (Math.abs(x) < 10 && Math.abs(z) < 6) || Math.abs(Math.abs(x) - 10.5) < 3.2 ||
      Math.hypot(x + 14, z + 23) < 9 || Math.hypot(x - 14, z - 23) < 9 ||
      (Math.abs(z) > 18 && Math.abs(x) < 12),
  });

  boundary(b, 32, 35, m.darkMetal);
  teamSpawns(b, -29.5, [-8.2, -5, -1.7, 1.7, 5, 8.2]);
  goalZone(b, 0, -25.5);
  goalZone(b, 1, 25.5);
  b.core(0, 0.62, 0);

  const anchors: [number, number][] = [[-7, -6], [7, -6], [-7, 6], [7, 6], [0, -13], [0, 13]];
  for (const [x, z] of anchors) b.anchorPoint(x, 0.62, z, 0, 2.3);

  // magnetic cargo
  b.mag({ type: 'crate', weight: 'light', position: [-4.5, 0.42, -5], half: [0.42, 0.42, 0.42], color: 0xffb066, label: 'CARGO CRATE' });
  b.mag({ type: 'crate', weight: 'light', position: [4.5, 0.42, 5], half: [0.42, 0.42, 0.42], color: 0x8fd8ff, label: 'CARGO CRATE' });
  b.mag({ type: 'crate', weight: 'light', position: [-15, 0.42, 4], half: [0.42, 0.42, 0.42], color: 0xffb066, label: 'CARGO CRATE' });
  b.mag({ type: 'crate', weight: 'light', position: [15, 0.42, -4], half: [0.42, 0.42, 0.42], color: 0x8fd8ff, label: 'CARGO CRATE' });
  b.mag({ type: 'crate', weight: 'medium', position: [-12, 0.7, -19], half: [0.7, 0.7, 0.7], color: 0x8fa9d9, label: 'SHIP CRATE' });
  b.mag({ type: 'crate', weight: 'medium', position: [12, 0.7, 19], half: [0.7, 0.7, 0.7], color: 0x8fa9d9, label: 'SHIP CRATE' });
  b.mag({ type: 'platform', weight: 'heavy', position: [-18, 0.24, 0], half: [1.7, 0.24, 1.1], color: 0x8d7bff, label: 'STEEL PLATE' });
  b.mag({ type: 'platform', weight: 'heavy', position: [18, 0.24, 0], half: [1.7, 0.24, 1.1], color: 0x8d7bff, label: 'STEEL PLATE' });
  b.mag({ type: 'debris', weight: 'light', position: [0, 0.28, -18], half: [0.28, 0.28, 0.28], color: 0xc2a184, label: 'RUST SCRAP' });
  b.mag({ type: 'debris', weight: 'light', position: [8, 0.28, 18], half: [0.28, 0.28, 0.28], color: 0xc2a184, label: 'RUST SCRAP' });
  b.mag({ type: 'plate', weight: 'light', position: [-9, 0.1, -8], half: [0.78, 0.09, 0.78], color: 0xffd27a, label: 'DOCK PLATE' });
  b.mag({ type: 'plate', weight: 'light', position: [9, 0.1, 8], half: [0.78, 0.09, 0.78], color: 0xffd27a, label: 'DOCK PLATE' });

  // rails along the gantry tops (visual ride lines)
  b.rail([-26, 9.8, -20], [26, 9.8, -20]);
  b.rail([26, 9.8, 20], [-26, 9.8, 20]);

  b.result.update = (_dt, elapsed) => {
    currentMat.opacity = 0.35 + Math.sin(elapsed * 2.4) * 0.15;
    tideMat.opacity = 0.22 + (0.5 + 0.5 * Math.sin(elapsed * 0.7)) * 0.3;
    for (const c of craneHooks) {
      c.hook.position.y = 5.6 + Math.sin(elapsed * 0.9 + c.phase) * 0.5;
    }
  };
};

// ===========================================================================
// 7. VANTA ARCHIVE — dark archive with sweeping security lasers
// ===========================================================================

const buildVanta = (b: MapBuilder, disposables: (THREE.Material | THREE.Texture)[]): void => {
  const m = b.mats;
  // dark archive floor
  b.platform(62, 68, 0, 0, 0, 2.4, m.panelDark, { rounded: 0.1 });
  // floor inlay grid (subtle)
  for (let i = -6; i <= 6; i++) {
    b.box(60, 0.025, 0.18, 0, 0.012, i * 5.2, m.panel, { collide: false, cast: false });
    b.box(0.18, 0.025, 64, i * 5.2, 0.012, 0, m.panel, { collide: false, cast: false });
  }
  b.glowStrip(0, 0.04, 0, 0.22, 0.03, 60, m.accentSoft).castShadow = false;

  // central data spire with ring balconies
  const spireMat = new THREE.MeshStandardMaterial({ color: 0x141a33, metalness: 0.85, roughness: 0.3, emissive: 0x6f5bff, emissiveIntensity: 0.25 });
  disposables.push(spireMat);
  b.cyl(3.2, 4.0, 7.2, 0, 3.6, 0, spireMat, 24);
  b.staticCyl(0, 3.6, 0, 3.6, 4.0);
  const coreOrbMat = new THREE.MeshBasicMaterial({ color: 0xbfd6ff, toneMapped: false });
  disposables.push(coreOrbMat);
  const coreOrb = new THREE.Mesh(new THREE.IcosahedronGeometry(1.15, 1), coreOrbMat);
  coreOrb.position.set(0, 8.2, 0);
  b.root.add(coreOrb);
  const spireRing = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.07, 8, 48), new THREE.MeshBasicMaterial({ color: 0x8f7bff, toneMapped: false }));
  disposables.push(spireRing.material as THREE.Material);
  spireRing.rotation.x = Math.PI / 2;
  spireRing.position.y = 5.4;
  b.root.add(spireRing);

  // balconies at y=3.4 around the spire (4 sides) — stairs climb from the floor
  const balcY = 3.4;
  const balcN = Math.max(2, Math.round(balcY / 0.4));
  const balcRun = balcN * 0.85;
  for (const [sx, sz] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
    if (sx !== 0) {
      b.platform(6.5, 4.5, sx * 5.2, balcY, 0, 0.4, m.panelLight, { rounded: 0.05 });
      b.fence(sx * 8.3, -2.1, sx * 8.3, 2.1, balcY, 0.95);
      b.stairs(sx * 5.2, 2.25 + 0.4 + balcRun, 0, balcY, 2.6, -1, m.steel);
      b.glowStrip(sx * 8.35, balcY + 0.02, 0, 0.14, 0.04, 4.4, m.accent);
    } else {
      b.platform(4.5, 6.5, 0, balcY, sz * 5.2, 0.4, m.panelLight, { rounded: 0.05 });
      b.fence(-2.1, sz * 8.3, 2.1, sz * 8.3, balcY, 0.95);
      // stairs climb the OUTER edge (z=±8.45) so they never clip the central spire
      b.stairs(0, sz * (8.45 + 0.4 + balcRun), 0, balcY, 2.6, sz > 0 ? -1 : 1, m.steel);
      b.glowStrip(0, balcY + 0.02, sz * 8.35, 4.4, 0.04, 0.14, m.accent);
    }
  }

  // archive shelf rows (tall blocks forming aisles)
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const z = -18 + i * 14 + sx * 2;
      b.box(7.5, 4.6, 2.6, sx * 13.5, 2.3, z, m.panelDark, { rounded: 0.08 });
      // glowing shelf slots
      for (let k = 0; k < 4; k++) {
        b.glowStrip(sx * 13.5 + (sx > 0 ? -3.8 : 3.8), 1.2 + k * 1.0, z, 0.08, 0.5, 2.0, k % 2 === 0 ? m.accentSoft : m.accent);
      }
    }
  }
  // low cover crates between shelves
  for (const [x, z] of [[-8, -11], [8, 11], [-8, 11], [8, -11], [-19, 0], [19, 0]] as const) {
    b.box(2.6, 1.7, 2.6, x, 0.85, z, m.panelLight, { rounded: 0.08 });
    b.glowStrip(x, 1.72, z, 1.8, 0.06, 1.8, m.accentSoft);
  }

  // SECURITY SWEEP: corner pads that zap on a staggered cycle
  const sweepMat = new THREE.MeshBasicMaterial({ color: 0xff4d6a, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  disposables.push(sweepMat);
  const sweepPads: THREE.Mesh[] = [];
  const padSpots: [number, number, number][] = [[-24, -24, 0], [24, -24, 2.2], [-24, 24, 4.4], [24, 24, 6.6]];
  padSpots.forEach(([x, z, off], i) => {
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.1, 0.08, 24), sweepMat);
    pad.position.set(x, 0.05, z * b.zStretch);
    b.root.add(pad);
    sweepPads.push(pad);
    const period = 7;
    const duty = 0.32;
    b.hazard(x, 0.8, z, 2.1, 0.8, 2.1, 'damage', 26, { label: 'SECURITY SWEEP', period, duty, offset: off });
    void i;
  });
  // DATA SURGE: slow "archive static" fields in the aisles
  const staticMat = new THREE.MeshBasicMaterial({ color: 0x6f5bff, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  disposables.push(staticMat);
  for (const sx of [-1, 1]) {
    for (const z of [-11, 3, 17]) {
      const zone = new THREE.Mesh(new THREE.PlaneGeometry(9, 8 * b.zStretch), staticMat);
      zone.rotation.x = -Math.PI / 2;
      zone.position.set(sx * 20.5, 0.03, z * b.zStretch);
      b.root.add(zone);
      b.hazard(sx * 20.5, 1.0, z, 4.5, 1.0, 4.0, 'slow', 2.6, { label: 'ARCHIVE STATIC' });
    }
  }

  // breakable data panels on shelf fronts
  b.mag({ type: 'panel', weight: 'light', position: [-13.5, 2.6, -11], half: [3.4, 1.4, 0.09], color: 0xbfd6ff, label: 'DATA PANEL', breakable: true, hp: 60, fixed: true });
  b.mag({ type: 'panel', weight: 'light', position: [13.5, 2.6, 11], half: [3.4, 1.4, 0.09], color: 0xbfd6ff, label: 'DATA PANEL', breakable: true, hp: 60, fixed: true });
  b.mag({ type: 'panel', weight: 'light', position: [-13.5, 2.6, 11], half: [3.4, 1.4, 0.09], color: 0xbfd6ff, label: 'DATA PANEL', breakable: true, hp: 60, fixed: true });
  b.mag({ type: 'panel', weight: 'light', position: [13.5, 2.6, -11], half: [3.4, 1.4, 0.09], color: 0xbfd6ff, label: 'DATA PANEL', breakable: true, hp: 60, fixed: true });

  // floating data shards (visual)
  const shardMat = new THREE.MeshBasicMaterial({ color: 0x9fb8ff, transparent: true, opacity: 0.8, toneMapped: false });
  disposables.push(shardMat);
  const shards: THREE.Mesh[] = [];
  for (let i = 0; i < 10; i++) {
    const s = new THREE.Mesh(new THREE.OctahedronGeometry(0.28 + (i % 3) * 0.12, 0), shardMat);
    s.position.set(-24 + (i * 5.3) % 48, 5.5 + (i % 4) * 1.6, (-26 + (i * 7.1) % 52) * b.zStretch);
    b.root.add(s);
    shards.push(s);
  }

  // SNIPER NESTS — crystalline shards behind each home base. Rail-only.
  sniperNest(b, { x: -12, z: -23, side: -1, h: 11, style: 'shard' }, disposables);
  sniperNest(b, { x: 12, z: 23, side: 1, h: 11.5, style: 'shard' }, disposables);
  coverWalls(b, 707, 5, -26, 26, -19, 19, {
    hMin: 2.0, hMax: 3.6,
    avoid: (x, z) =>
      Math.abs(x) > 9.5 || Math.hypot(x, z) < 8 || Math.abs(z) > 18.5 ||
      Math.hypot(x + 12, z + 23) < 8 || Math.hypot(x - 12, z - 23) < 8,
  });

  boundary(b, 31, 34, m.panelDark);
  teamSpawns(b, -29.5, [-8.2, -5, -1.7, 1.7, 5, 8.2]);
  goalZone(b, 0, -25.5);
  goalZone(b, 1, 25.5);
  b.core(0, 1.06, 0);

  const anchors: [number, number, number][] = [
    [-7, 0, -7], [7, 0, -7], [-7, 0, 7], [7, 0, 7], [0, 0, -12], [0, 0, 12],
    [-13.5, 3.4, 0], [13.5, 3.4, 0], [0, 3.4, -5.2], [0, 3.4, 5.2],
  ];
  for (const [x, y, z] of anchors) b.anchorPoint(x, y + 0.09, z, 0, 2.3);

  // magnetic objects: data cores & shards
  b.mag({ type: 'crate', weight: 'light', position: [-4.6, 0.42, -4.6], half: [0.42, 0.42, 0.42], color: 0x8f7bff, label: 'DATA CORE' });
  b.mag({ type: 'crate', weight: 'light', position: [4.6, 0.42, -4.6], half: [0.42, 0.42, 0.42], color: 0x8f7bff, label: 'DATA CORE' });
  b.mag({ type: 'crate', weight: 'light', position: [-4.6, 0.42, 4.6], half: [0.42, 0.42, 0.42], color: 0xbfd6ff, label: 'DATA CORE' });
  b.mag({ type: 'crate', weight: 'light', position: [4.6, 0.42, 4.6], half: [0.42, 0.42, 0.42], color: 0xbfd6ff, label: 'DATA CORE' });
  b.mag({ type: 'crate', weight: 'medium', position: [-20.5, 0.7, -17], half: [0.62, 0.62, 0.62], color: 0x8fa9d9, label: 'ARCHIVE VAULT' });
  b.mag({ type: 'crate', weight: 'medium', position: [20.5, 0.7, 17], half: [0.62, 0.62, 0.62], color: 0x8fa9d9, label: 'ARCHIVE VAULT' });
  b.mag({ type: 'crate', weight: 'medium', position: [20.5, 0.7, -17], half: [0.62, 0.62, 0.62], color: 0x8fa9d9, label: 'ARCHIVE VAULT' });
  b.mag({ type: 'crate', weight: 'medium', position: [-20.5, 0.7, 17], half: [0.62, 0.62, 0.62], color: 0x8fa9d9, label: 'ARCHIVE VAULT' });
  b.mag({ type: 'platform', weight: 'heavy', position: [-15, 0.24, 8], half: [1.6, 0.24, 1.0], color: 0x8d7bff, label: 'DATA SLAB' });
  b.mag({ type: 'platform', weight: 'heavy', position: [15, 0.24, -8], half: [1.6, 0.24, 1.0], color: 0x8d7bff, label: 'DATA SLAB' });
  b.mag({ type: 'debris', weight: 'light', position: [0, 0.28, -19], half: [0.28, 0.28, 0.28], color: 0x9fb8ff, label: 'DATA SHARD' });
  b.mag({ type: 'debris', weight: 'light', position: [11, 0.28, 19], half: [0.28, 0.28, 0.28], color: 0x9fb8ff, label: 'DATA SHARD' });
  b.mag({ type: 'plate', weight: 'light', position: [0, 0.1, 10], half: [0.78, 0.09, 0.78], color: 0xbfd6ff, label: 'VAULT PLATE' });
  b.mag({ type: 'plate', weight: 'light', position: [0, 0.1, -10], half: [0.78, 0.09, 0.78], color: 0xbfd6ff, label: 'VAULT PLATE' });

  // rails linking balconies across the spire sides
  b.rail([-8.5, 4.6, 0], [8.5, 4.6, 0]);
  b.rail([0, 4.6, -8.5], [0, 4.6, 8.5]);

  b.result.update = (_dt, elapsed) => {
    coreOrb.rotation.y = elapsed * 0.8;
    coreOrb.rotation.x = elapsed * 0.4;
    coreOrb.position.y = 8.2 + Math.sin(elapsed * 1.4) * 0.3;
    spireRing.rotation.z = elapsed * 0.6;
    shardMat.opacity = 0.5 + Math.sin(elapsed * 2.2) * 0.3;
    shards.forEach((s, i) => {
      s.rotation.y = elapsed * (0.4 + i * 0.07);
      s.position.y += Math.sin(elapsed * 1.1 + i * 1.7) * 0.004;
    });
    // sweep pads pulse with their cycle (period 7, duty 0.32)
    sweepPads.forEach((pad, i) => {
      const period = 7;
      const duty = 0.32;
      const ph = (elapsed + [0, 2.2, 4.4, 6.6][i]) % period;
      const active = ph < period * duty;
      sweepMat.opacity = active ? 0.75 : 0.12;
      pad.scale.setScalar(active ? 1 + Math.sin(elapsed * 20) * 0.05 : 1);
    });
    staticMat.opacity = 0.18 + Math.sin(elapsed * 3.1) * 0.1;
  };
};

// ===========================================================================
// 8. FROSTLINE CORE — cryo facility with vents, drafts and ice shelves
// ===========================================================================

const buildFrostline = (b: MapBuilder, disposables: (THREE.Material | THREE.Texture)[]): void => {
  const m = b.mats;
  // frozen deck
  b.platform(62, 66, 0, 0, 0, 2.4, m.panelLight, { rounded: 0.12 });
  // ice crack inlays
  for (let i = -6; i <= 6; i++) {
    b.box(58, 0.03, 0.22, 0, 0.015, i * 5.0, m.accentSoft, { collide: false, cast: false });
  }
  b.glowStrip(0, 0.05, 0, 0.24, 0.03, 58, m.accent);
  // frost patches (slow zones) — visual ice sheets
  const frostMat = new THREE.MeshBasicMaterial({ color: 0xbfe8ff, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  disposables.push(frostMat);
  const frostSpots: [number, number, number][] = [[-14, -12, 5], [14, 12, 5], [-18, 14, 4], [18, -14, 4], [0, -20, 6], [0, 20, 6]];
  for (const [x, z, r] of frostSpots) {
    const sheet = new THREE.Mesh(new THREE.CircleGeometry(r, 24), frostMat);
    sheet.rotation.x = -Math.PI / 2;
    sheet.scale.y = b.zStretch; // plane local-y maps to world z after the flat rotation
    sheet.position.set(x, 0.035, z * b.zStretch);
    b.root.add(sheet);
    b.hazard(x, 0.9, z, r, 0.9, r, 'slow', 2.2, { label: 'FROST FIELD' });
  }

  // central cryo core: big frozen cylinder + spikes
  const iceMat = new THREE.MeshStandardMaterial({ color: 0x9fd8ff, metalness: 0.4, roughness: 0.15, emissive: 0x4aa8d8, emissiveIntensity: 0.5 });
  disposables.push(iceMat);
  solidCyl(b, 0, 0, 0, 4.6, 3.4, iceMat, 28);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const spike = new THREE.Mesh(new THREE.ConeGeometry(0.7, 2.6 + (i % 3), 6), iceMat);
    spike.position.set(Math.cos(a) * 3.4, 4.4 + (i % 3) * 0.4, Math.sin(a) * 3.4);
    spike.castShadow = true;
    b.root.add(spike);
  }
  const coreGlow = new THREE.Mesh(new THREE.TorusGeometry(4.9, 0.09, 8, 64), new THREE.MeshBasicMaterial({ color: 0xbfe8ff, toneMapped: false }));
  disposables.push(coreGlow.material as THREE.Material);
  coreGlow.rotation.x = Math.PI / 2;
  coreGlow.position.y = 3.45;
  b.root.add(coreGlow);

  // upper ice shelf ring (y=4.2) reachable via CRYO VENT launch pads
  b.platform(40, 3.4, 0, 4.2, -14, 0.4, m.panelLight, { rounded: 0.08 });
  b.platform(40, 3.4, 0, 4.2, 14, 0.4, m.panelLight, { rounded: 0.08 });
  b.platform(3.4, 18, -16, 4.2, 0, 0.4, m.panelLight, { rounded: 0.08 });
  b.platform(3.4, 18, 16, 4.2, 0, 0.4, m.panelLight, { rounded: 0.08 });
  // connect shelves to the core with narrow bridges
  b.platform(3.2, 8.5, 0, 4.2, 0, 0.35, m.steel, { rounded: 0.04 });
  b.glowStrip(0, 4.24, 0, 3.0, 0.04, 8.4, m.accent).castShadow = false;
  // rails on the high ring
  b.rail([-19.5, 5.4, -14], [19.5, 5.4, -14]);
  b.rail([19.5, 5.4, 14], [-19.5, 5.4, 14]);

  // CRYO VENT launch pads (always-on, internal cooldown)
  const ventMat = new THREE.MeshBasicMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.65, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  disposables.push(ventMat);
  const ventSpots: [number, number][] = [[-8, -8], [8, -8], [-8, 8], [8, 8], [0, -24], [0, 24]];
  for (const [x, z] of ventSpots) {
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.7, 0.1, 20), ventMat);
    pad.position.set(x, 0.06, z * b.zStretch);
    b.root.add(pad);
    // rising steam cone (visual)
    const steam = new THREE.Mesh(new THREE.ConeGeometry(0.9, 3.4, 10, 1, true), ventMat);
    steam.position.set(x, 1.8, z * b.zStretch);
    b.root.add(steam);
    b.hazard(x, 0.8, z, 1.5, 0.8, 1.5, 'launch', 11.5, { label: 'CRYO VENT' });
  }

  // COLD DRAFT: outward blow zones near the vents' flanks
  const draftMat = new THREE.MeshBasicMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  disposables.push(draftMat);
  for (const [x, z, dx, dz] of [[-12, -12, -1, -1], [12, -12, 1, -1], [-12, 12, -1, 1], [12, 12, 1, 1]] as const) {
    const zone = new THREE.Mesh(new THREE.PlaneGeometry(7, 7 * b.zStretch), draftMat);
    zone.rotation.x = -Math.PI / 2;
    zone.position.set(x, 0.03, z * b.zStretch);
    b.root.add(zone);
    b.hazard(x, 1.0, z, 3.5, 1.0, 3.5, 'push', 16, { dir: [dx, 0.15, dz], label: 'COLD DRAFT' });
  }

  // frozen cover pillars & low ice walls
  for (const [x, z] of [[-18, -4], [18, 4], [-4, -20], [4, 20], [-22, -22], [22, 22]] as const) {
    solidCyl(b, x, z, 0, 1.1, 2.2, iceMat, 12);
    b.glowStrip(x, 2.24, z, 0.16, 0.1, 1.9, m.accent);
  }
  for (const sx of [-1, 1]) {
    b.box(5.5, 1.3, 0.8, sx * 9.5, 0.65, sx * -17, m.panelLight, { rounded: 0.2 });
    b.box(5.5, 1.3, 0.8, sx * 9.5, 0.65, sx * 17, m.panelLight, { rounded: 0.2 });
  }

  // breakable ice panels
  b.mag({ type: 'panel', weight: 'light', position: [-7, 1.4, -18], half: [1.8, 1.4, 0.09], color: 0xbfe8ff, label: 'ICE PANEL', breakable: true, hp: 55, fixed: true });
  b.mag({ type: 'panel', weight: 'light', position: [7, 1.4, 18], half: [1.8, 1.4, 0.09], color: 0xbfe8ff, label: 'ICE PANEL', breakable: true, hp: 55, fixed: true });
  b.mag({ type: 'panel', weight: 'light', position: [-7, 1.4, 18], half: [1.8, 1.4, 0.09], color: 0xbfe8ff, label: 'ICE PANEL', breakable: true, hp: 55, fixed: true });
  b.mag({ type: 'panel', weight: 'light', position: [7, 1.4, -18], half: [1.8, 1.4, 0.09], color: 0xbfe8ff, label: 'ICE PANEL', breakable: true, hp: 55, fixed: true });

  // SNIPER NESTS — cryo observatories behind each home base. Rail-only.
  sniperNest(b, { x: 12, z: -26, side: -1, h: 10, style: 'dome' }, disposables);
  sniperNest(b, { x: -12, z: 26, side: 1, h: 10.5, style: 'dome' }, disposables);
  coverWalls(b, 808, 6, -24, 24, -21, 21, {
    hMin: 1.8, hMax: 3.4,
    avoid: (x, z) =>
      Math.hypot(x, z) < 9 || (Math.abs(z) > 11.5 && Math.abs(z) < 16.5 && Math.abs(x) < 21) ||
      (Math.abs(x) > 14 && Math.abs(z) < 10) ||
      [[0, -24], [0, 24], [8, -8], [-8, 8], [8, 8], [-8, -8], [-18, -4], [18, 4], [-4, -20], [4, 20], [-22, -22], [22, 22]].some(([px, pz]) => Math.hypot(x - px, z - pz) < 4) ||
      Math.hypot(x - 12, z + 26) < 8 || Math.hypot(x + 12, z - 26) < 8,
  });

  boundary(b, 31, 33, m.panelLight);
  teamSpawns(b, -28.5, [-8.2, -5, -1.7, 1.7, 5, 8.2]);
  goalZone(b, 0, -24.5);
  goalZone(b, 1, 24.5);
  b.core(0, 1.05, 0);

  const anchors: [number, number, number][] = [
    [-7, 0, -7], [7, 0, -7], [-7, 0, 7], [7, 0, 7], [0, 0, -12], [0, 0, 12],
    [-16, 4.2, -14], [16, 4.2, -14], [-16, 4.2, 14], [16, 4.2, 14], [0, 4.2, 0],
  ];
  for (const [x, y, z] of anchors) b.anchorPoint(x, y + 0.09, z, 0, 2.3);

  // magnetic objects
  b.mag({ type: 'crate', weight: 'light', position: [-4.5, 0.42, -4.5], half: [0.42, 0.42, 0.42], color: 0x9fd8ff, label: 'ICE CRATE' });
  b.mag({ type: 'crate', weight: 'light', position: [4.5, 0.42, -4.5], half: [0.42, 0.42, 0.42], color: 0x9fd8ff, label: 'ICE CRATE' });
  b.mag({ type: 'crate', weight: 'light', position: [-4.5, 0.42, 4.5], half: [0.42, 0.42, 0.42], color: 0xd8f4ff, label: 'ICE CRATE' });
  b.mag({ type: 'crate', weight: 'light', position: [4.5, 0.42, 4.5], half: [0.42, 0.42, 0.42], color: 0xd8f4ff, label: 'ICE CRATE' });
  b.mag({ type: 'crate', weight: 'medium', position: [-13, 0.7, 10], half: [0.62, 0.62, 0.62], color: 0x8fa9d9, label: 'CRYO POD' });
  b.mag({ type: 'crate', weight: 'medium', position: [13, 0.7, -10], half: [0.62, 0.62, 0.62], color: 0x8fa9d9, label: 'CRYO POD' });
  b.mag({ type: 'crate', weight: 'medium', position: [13, 0.7, 10], half: [0.62, 0.62, 0.62], color: 0x8fa9d9, label: 'CRYO POD' });
  b.mag({ type: 'crate', weight: 'medium', position: [-13, 0.7, -10], half: [0.62, 0.62, 0.62], color: 0x8fa9d9, label: 'CRYO POD' });
  b.mag({ type: 'crate', weight: 'light', position: [-16, 4.62, -14], half: [0.4, 0.4, 0.4], color: 0x9fd8ff, label: 'ICE CRATE' });
  b.mag({ type: 'crate', weight: 'light', position: [16, 4.62, 14], half: [0.4, 0.4, 0.4], color: 0xd8f4ff, label: 'ICE CRATE' });
  b.mag({ type: 'platform', weight: 'heavy', position: [-20, 0.24, 0], half: [1.7, 0.24, 1.1], color: 0x8d7bff, label: 'ICE SLAB' });
  b.mag({ type: 'platform', weight: 'heavy', position: [20, 0.24, 0], half: [1.7, 0.24, 1.1], color: 0x8d7bff, label: 'ICE SLAB' });
  b.mag({ type: 'plate', weight: 'light', position: [0, 0.1, 16], half: [0.78, 0.09, 0.78], color: 0xbfe8ff, label: 'FROST PLATE' });
  b.mag({ type: 'plate', weight: 'light', position: [0, 0.1, -16], half: [0.78, 0.09, 0.78], color: 0xbfe8ff, label: 'FROST PLATE' });
  b.mag({ type: 'debris', weight: 'light', position: [10, 0.28, 4], half: [0.28, 0.28, 0.28], color: 0xcfeaff, label: 'ICE SHARD' });
  b.mag({ type: 'debris', weight: 'light', position: [-10, 0.28, -4], half: [0.28, 0.28, 0.28], color: 0xcfeaff, label: 'ICE SHARD' });

  b.result.update = (_dt, elapsed) => {
    coreGlow.rotation.z = elapsed * 0.4;
    ventMat.opacity = 0.45 + Math.sin(elapsed * 5) * 0.2;
    frostMat.opacity = 0.28 + Math.sin(elapsed * 1.8) * 0.12;
    draftMat.opacity = 0.14 + (0.5 + 0.5 * Math.sin(elapsed * 1.2)) * 0.16;
    iceMat.emissiveIntensity = 0.4 + Math.sin(elapsed * 2.0) * 0.15;
  };
};

// ===========================================================================
// 9. CROWN FOUNDRY — molten crucible with lava channels & slag vents
// ===========================================================================

const buildFoundry = (b: MapBuilder, disposables: (THREE.Material | THREE.Texture)[]): void => {
  const m = b.mats;
  // foundry floor: dark deck with a cross of lava channels
  b.platform(62, 66, 0, 0, 0, 2.4, m.panelDark, { rounded: 0.1 });
  // decorative floor plates
  for (let i = -6; i <= 6; i++) {
    b.box(58, 0.03, 0.3, 0, 0.015, i * 5.2, m.panel, { collide: false, cast: false });
  }
  for (const x of [-16, -5, 5, 16]) b.glowStrip(x, 0.05, 0, 0.18, 0.03, 56, m.accent);

  // ---- LAVA CHANNELS (damage hazards) ----
  const lavaMat = new THREE.MeshBasicMaterial({ color: 0xff5a1e, toneMapped: false });
  const lavaMat2 = new THREE.MeshBasicMaterial({ color: 0xffd27a, toneMapped: false });
  disposables.push(lavaMat, lavaMat2);
  const lavaChannels: THREE.Mesh[] = [];
  const addLavaStrip = (x: number, z: number, w: number, d: number): void => {
    const zs = b.zStretch;
    const strip = new THREE.Mesh(new THREE.BoxGeometry(w, 0.12, d * zs), lavaMat);
    strip.position.set(x, 0.06, z * zs);
    b.root.add(strip);
    lavaChannels.push(strip);
    const core = new THREE.Mesh(new THREE.BoxGeometry(w * 0.6, 0.14, d * 0.6 * zs), lavaMat2);
    core.position.set(x, 0.07, z * zs);
    b.root.add(core);
  };
  // two longitudinal channels + one transverse + crucible moat ring segments
  addLavaStrip(-11, 0, 2.2, 58);
  addLavaStrip(11, 0, 2.2, 58);
  addLavaStrip(0, 0, 24, 2.2);
  b.hazard(-11, 0.8, 0, 1.1, 0.8, 29, 'damage', 22, { label: 'LAVA CHANNEL' });
  b.hazard(11, 0.8, 0, 1.1, 0.8, 29, 'damage', 22, { label: 'LAVA CHANNEL' });
  b.hazard(0, 0.8, 0, 12, 0.8, 1.1, 'damage', 22, { label: 'LAVA CHANNEL' });
  // small lava pools in the quadrants
  for (const [x, z] of [[-19, -20], [19, 20], [-19, 20], [19, -20]] as const) {
    const pool = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 0.1, 24), lavaMat);
    pool.scale.z = b.zStretch;
    pool.position.set(x, 0.05, z * b.zStretch);
    b.root.add(pool);
    const poolCore = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.7, 0.12, 20), lavaMat2);
    poolCore.scale.z = b.zStretch;
    poolCore.position.set(x, 0.06, z * b.zStretch);
    b.root.add(poolCore);
    b.hazard(x, 0.8, z, 2.6, 0.8, 2.6, 'damage', 24, { label: 'LAVA POOL' });
  }

  // central crucible tower
  const crucibleMat = new THREE.MeshStandardMaterial({ color: 0x2a1410, metalness: 0.9, roughness: 0.35, emissive: 0xff4a2e, emissiveIntensity: 0.35 });
  disposables.push(crucibleMat);
  b.cyl(4.4, 5.2, 5.6, 0, 2.8, 0, crucibleMat, 28);
  b.staticCyl(0, 2.8, 0, 2.8, 5.2);
  const meltMat = new THREE.MeshBasicMaterial({ color: 0xffd27a, toneMapped: false });
  disposables.push(meltMat);
  const melt = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.4, 0.3, 28), meltMat);
  melt.position.y = 5.75;
  b.root.add(melt);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const vent = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.8, 8), crucibleMat);
    vent.position.set(Math.cos(a) * 4.6, 6.4, Math.sin(a) * 4.6);
    b.root.add(vent);
  }
  const crownRing = new THREE.Mesh(new THREE.TorusGeometry(5.6, 0.1, 8, 64), new THREE.MeshBasicMaterial({ color: 0xff6b3c, toneMapped: false }));
  disposables.push(crownRing.material as THREE.Material);
  crownRing.rotation.x = Math.PI / 2;
  crownRing.position.y = 5.7;
  b.root.add(crownRing);

  // SLAG VENT launch pads (periodic geysers at quadrant edges)
  const slagMat = new THREE.MeshBasicMaterial({ color: 0xff8a3c, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  disposables.push(slagMat);
  const slagSpots: [number, number, number][] = [[-18, -10, 0], [18, 10, 2], [-18, 10, 4], [18, -10, 6], [0, -26, 1], [0, 26, 3]];
  slagSpots.forEach(([x, z, off]) => {
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.6, 0.1, 18), slagMat);
    pad.position.set(x, 0.06, z * b.zStretch);
    b.root.add(pad);
    b.hazard(x, 0.8, z, 1.4, 0.8, 1.4, 'launch', 10.5, { label: 'SLAG VENT', period: 6, duty: 0.5, offset: off });
  });

  // HEAT SHIMMER push zones flanking the crucible
  const hazeMat = new THREE.MeshBasicMaterial({ color: 0xff6b3c, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  disposables.push(hazeMat);
  for (const [x, z] of [[-7, -7], [7, -7], [-7, 7], [7, 7]] as const) {
    const zone = new THREE.Mesh(new THREE.PlaneGeometry(6, 6 * b.zStretch), hazeMat);
    zone.rotation.x = -Math.PI / 2;
    zone.position.set(x, 0.03, z * b.zStretch);
    b.root.add(zone);
    const dx = Math.sign(x);
    const dz = Math.sign(z);
    b.hazard(x, 1.0, z, 3.0, 1.0, 3.0, 'push', 15, { dir: [dx, 0.3, dz], label: 'HEAT SHIMMER' });
  }

  // slag cover blocks & breakable crucible panels
  for (const [x, z] of [[-7, -16], [7, 16], [-7, 16], [7, -16], [-25, 0], [25, 0]] as const) {
    b.box(3.0, 2.0, 3.0, x, 1.0, z, m.panelDark, { rounded: 0.1 });
    b.glowStrip(x, 2.02, z, 2.2, 0.07, 0.14, m.accent);
  }
  b.mag({ type: 'panel', weight: 'medium', position: [-14.5, 1.5, -24], half: [0.09, 1.5, 2.2], color: 0xffb066, label: 'SLAG WALL', breakable: true, hp: 90, fixed: true });
  b.mag({ type: 'panel', weight: 'medium', position: [14.5, 1.5, 24], half: [0.09, 1.5, 2.2], color: 0xffb066, label: 'SLAG WALL', breakable: true, hp: 90, fixed: true });
  b.mag({ type: 'panel', weight: 'medium', position: [-14.5, 1.5, 24], half: [0.09, 1.5, 2.2], color: 0xffb066, label: 'SLAG WALL', breakable: true, hp: 90, fixed: true });
  b.mag({ type: 'panel', weight: 'medium', position: [14.5, 1.5, -24], half: [0.09, 1.5, 2.2], color: 0xffb066, label: 'SLAG WALL', breakable: true, hp: 90, fixed: true });

  // chains & gantries (visual)
  for (const sx of [-1, 1]) {
    for (const z of [-18, 18]) {
      b.box(0.5, 8.5, 0.5, sx * 27, 4.25, z, m.darkMetal, { rounded: 0.05 });
      b.box(10, 0.6, 0.8, sx * 22, 8.4, z, m.hazard, { collide: false, rounded: 0.05 });
      const hook = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.2, 1.2 * b.zStretch), m.panelDark);
      hook.position.set(sx * 22, 7.4, z * b.zStretch);
      hook.castShadow = true;
      b.root.add(hook);
    }
  }

  // SNIPER NESTS — blast furnaces in the back corners behind each base.
  // Rail-only: the stack is sheer and the approach lane skirts the lava.
  sniperNest(b, { x: -24, z: -24, side: -1, h: 12, style: 'stack' }, disposables);
  sniperNest(b, { x: 24, z: 24, side: 1, h: 12.5, style: 'stack' }, disposables);
  coverWalls(b, 909, 6, -26, 26, -22, 22, {
    hMin: 2.2, hMax: 4.0,
    avoid: (x, z) =>
      Math.hypot(x, z) < 9 || Math.abs(Math.abs(x) - 11) < 2.2 || (Math.abs(z) < 1.8 && Math.abs(x) < 13) ||
      [[-19, -20], [19, 20], [-19, 20], [19, -20]].some(([px, pz]) => Math.hypot(x - px, z - pz) < 4.5) ||
      [[-7, -16], [7, 16], [-7, 16], [7, -16], [-25, 0], [25, 0]].some(([px, pz]) => Math.hypot(x - px, z - pz) < 4) ||
      Math.abs(x) > 24 && Math.abs(z) > 15 ||
      Math.hypot(x + 24, z + 24) < 9 || Math.hypot(x - 24, z - 24) < 9,
  });

  boundary(b, 31, 33, m.darkMetal);
  teamSpawns(b, -28.5, [-8.2, -5, -1.7, 1.7, 5, 8.2]);
  goalZone(b, 0, -24.5);
  goalZone(b, 1, 24.5);
  b.core(0, 1.06, 0);

  const anchors: [number, number][] = [[-7, -7], [7, -7], [-7, 7], [7, 7], [0, -15], [0, 15]];
  for (const [x, z] of anchors) b.anchorPoint(x, 0.06, z, 0, 2.3);

  // magnetic objects (slag crates & ingots)
  b.mag({ type: 'crate', weight: 'light', position: [-4.6, 0.42, -4.6], half: [0.42, 0.42, 0.42], color: 0xff8a5c, label: 'SLAG CRATE' });
  b.mag({ type: 'crate', weight: 'light', position: [4.6, 0.42, -4.6], half: [0.42, 0.42, 0.42], color: 0xff8a5c, label: 'SLAG CRATE' });
  b.mag({ type: 'crate', weight: 'light', position: [-4.6, 0.42, 4.6], half: [0.42, 0.42, 0.42], color: 0xffd27a, label: 'SLAG CRATE' });
  b.mag({ type: 'crate', weight: 'light', position: [4.6, 0.42, 4.6], half: [0.42, 0.42, 0.42], color: 0xffd27a, label: 'SLAG CRATE' });
  b.mag({ type: 'crate', weight: 'medium', position: [-16, 0.7, 20], half: [0.62, 0.62, 0.62], color: 0x8fa9d9, label: 'INGOT CRATE' });
  b.mag({ type: 'crate', weight: 'medium', position: [16, 0.7, -20], half: [0.62, 0.62, 0.62], color: 0x8fa9d9, label: 'INGOT CRATE' });
  b.mag({ type: 'crate', weight: 'medium', position: [16, 0.7, 20], half: [0.62, 0.62, 0.62], color: 0x8fa9d9, label: 'INGOT CRATE' });
  b.mag({ type: 'crate', weight: 'medium', position: [-16, 0.7, -20], half: [0.62, 0.62, 0.62], color: 0x8fa9d9, label: 'INGOT CRATE' });
  b.mag({ type: 'platform', weight: 'heavy', position: [-21, 0.24, 5], half: [1.7, 0.24, 1.1], color: 0x8d7bff, label: 'SLAB' });
  b.mag({ type: 'platform', weight: 'heavy', position: [21, 0.24, -5], half: [1.7, 0.24, 1.1], color: 0x8d7bff, label: 'SLAB' });
  b.mag({ type: 'debris', weight: 'light', position: [0, 0.28, -18], half: [0.28, 0.28, 0.28], color: 0xffb066, label: 'SLAG BIT' });
  b.mag({ type: 'debris', weight: 'light', position: [8, 0.28, 18], half: [0.28, 0.28, 0.28], color: 0xffb066, label: 'SLAG BIT' });
  b.mag({ type: 'plate', weight: 'light', position: [0, 0.1, 18], half: [0.78, 0.09, 0.78], color: 0xff8a5c, label: 'FOUNDRY PLATE' });
  b.mag({ type: 'plate', weight: 'light', position: [0, 0.1, -18], half: [0.78, 0.09, 0.78], color: 0xff8a5c, label: 'FOUNDRY PLATE' });

  // rails across the crucible rim
  b.rail([-8, 6.3, 0], [8, 6.3, 0]);
  b.rail([0, 6.3, -8], [0, 6.3, 8]);

  b.result.update = (_dt, elapsed) => {
    lavaMat.color.setHSL(0.045 + Math.sin(elapsed * 2.2) * 0.015, 1, 0.5 + Math.sin(elapsed * 3.1) * 0.08);
    lavaMat2.color.setHSL(0.09, 1, 0.62 + Math.sin(elapsed * 2.6) * 0.1);
    crownRing.rotation.z = elapsed * 0.5;
    slagMat.opacity = 0.5 + Math.sin(elapsed * 4) * 0.2;
    hazeMat.opacity = 0.14 + (0.5 + 0.5 * Math.sin(elapsed * 1.5)) * 0.12;
    crucibleMat.emissiveIntensity = 0.3 + Math.sin(elapsed * 2.4) * 0.12;
    melt.scale.y = 1 + Math.sin(elapsed * 1.8) * 0.15;
  };
};

// ===========================================================================
// EXPANSION KIT — 11 authored arenas (terraces … abyss)
// Each map is composed from shared primitives (floor / levels / blocks /
// bridges / hazards / stairs / fences) plus a bespoke `dress` pass that adds
// theme set-dressing and animation hooks. Layouts, magnet placements, rails,
// anchors, spawns and goals are all spec-driven so no two maps share a skeleton.
// ===========================================================================

type KitDisp = (THREE.Material | THREE.Texture)[];
type KitAnim = (dt: number, elapsed: number) => void;
type DressFn = (b: MapBuilder, spec: KitSpec, d: KitDisp, anims: KitAnim[]) => void;

interface KitLevel { x: number; z: number; w: number; d: number; top: number; mat?: 'panel' | 'panelLight' | 'darkMetal' | 'steel'; }
interface KitBlock { x: number; z: number; w: number; h: number; d: number; rotY?: number; mat?: 'panel' | 'panelDark' | 'darkMetal' | 'steel' | 'glass'; baseY?: number; }
interface KitBridge { x: number; z: number; w: number; d: number; top: number; rotY?: number; }
interface KitPit { x: number; z: number; w: number; d: number; kind: 'damage' | 'slow' | 'launch' | 'hole'; amount: number; y?: number; dir?: [number, number, number]; period?: number; duty?: number; offset?: number; label?: string; }
interface KitStair { x: number; z: number; fromY: number; toY: number; w: number; dir: 1 | -1; steps?: number; }
interface KitCrate { x: number; z: number; weight: 'light' | 'medium' | 'heavy'; y?: number; rotY?: number; }
interface KitAnchor { x: number; y: number; z: number; r?: number; }
interface KitRail { a: [number, number, number]; b: [number, number, number]; }
interface KitGoal { team: Team; x: number; z: number; }
interface KitSpec {
  hx: number; hz: number;
  levels: KitLevel[];
  blocks: KitBlock[];
  bridges: KitBridge[];
  pits?: KitPit[];
  stairs?: KitStair[];
  fences?: [number, number, number, number, number?][];
  signA: string; signB: string; signSub: string;
  accent?: number;
  spawnZ?: number; spawnSpread?: number[]; spawnY?: number; spawnDeckY?: number;
  goals?: KitGoal[]; goalBaseY?: number;
  core?: [number, number, number];
  rails?: KitRail[];
  anchors?: KitAnchor[];
  crates?: KitCrate[];
  defaultMags?: boolean;
  /** [north(-z) nest, south(+z) nest] — rail-only sniper perches on home decks. */
  nests?: [NestOpts, NestOpts];
  dress: DressFn;
}

// ---- shared dress helpers ----
const mkStd = (d: KitDisp, hex: number, rough = 0.7, metal = 0.3): THREE.MeshStandardMaterial => {
  const m = new THREE.MeshStandardMaterial({ color: hex, roughness: rough, metalness: metal });
  d.push(m);
  return m;
};
const mkGlow = (d: KitDisp, hex: number, opacity = 0.8): THREE.MeshBasicMaterial => {
  const m = new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  d.push(m);
  return m;
};
const mkFlat = (d: KitDisp, hex: number, opacity: number): THREE.MeshBasicMaterial => {
  const m = new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity, depthWrite: false, toneMapped: false });
  d.push(m);
  return m;
};
/** Freestanding decorative mesh (not baked into static batches — safe to animate). */
const deco = (b: MapBuilder, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, rotY = 0, parent?: THREE.Object3D): THREE.Mesh => {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z * b.zStretch);
  mesh.rotation.y = rotY;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  (parent ?? b.root).add(mesh);
  return mesh;
};
/** Farm planter: soil box + leaf block + timber rim. y = supporting surface. */
const planter = (b: MapBuilder, x: number, y: number, z: number, leaf: THREE.Material, soil: THREE.Material): void => {
  b.box(1.15, 0.32, 2.3, x, y + 0.16, z, soil, { collide: false, cast: false });
  b.box(0.95, 0.42, 2.0, x, y + 0.5, z, leaf, { collide: false, cast: false });
  // timber rim frame around the soil bed
  const rim = b.mats.darkMetal;
  b.box(1.22, 0.09, 0.09, x, y + 0.34, z - 1.13, rim, { collide: false, cast: false, rounded: 0.02 });
  b.box(1.22, 0.09, 0.09, x, y + 0.34, z + 1.13, rim, { collide: false, cast: false, rounded: 0.02 });
  b.box(0.09, 0.09, 2.3, x - 0.58, y + 0.34, z, rim, { collide: false, cast: false, rounded: 0.02 });
  b.box(0.09, 0.09, 2.3, x + 0.58, y + 0.34, z, rim, { collide: false, cast: false, rounded: 0.02 });
};
/** Small glowing sphere on a thin post. Returns the lantern group for sway animation. */
const lanternPost = (b: MapBuilder, x: number, y: number, z: number, glow: THREE.Material, h = 1.6): THREE.Group => {
  const g = new THREE.Group();
  g.position.set(x, y, z * b.zStretch);
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, h, 6), b.mats.darkMetal);
  post.position.y = h / 2;
  post.castShadow = true;
  g.add(post);
  // base flange + collar rings up the post
  const flange = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 0.09, 10), b.mats.darkMetal);
  flange.position.y = 0.05;
  flange.castShadow = true;
  g.add(flange);
  for (const cy of [h * 0.38, h * 0.72]) {
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.05, 8), b.mats.steel);
    collar.position.y = cy;
    g.add(collar);
  }
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), glow);
  bulb.position.y = h + 0.15;
  g.add(bulb);
  // cage rings around the bulb + finial bead
  for (const [ry, rr] of [[h + 0.15, 0.26], [h + 0.3, 0.18]] as const) {
    const cage = new THREE.Mesh(new THREE.TorusGeometry(rr, 0.018, 6, 14), b.mats.steel);
    cage.position.y = ry;
    cage.rotation.x = Math.PI / 2;
    g.add(cage);
  }
  const finial = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), b.mats.steel);
  finial.position.y = h + 0.42;
  g.add(finial);
  b.root.add(g);
  return g;
};

// ===========================================================================
// SNIPER NESTS — one per home base per map. Each nest is a raised firing
// platform reachable ONLY by grinding the accent rail up its support (no
// stairs, no climbable geometry). Bullets still reach the nest; enemies can
// shoot it but cannot climb onto it.
// ===========================================================================
type NestStyle = 'spire' | 'perch' | 'dome' | 'arch' | 'beam' | 'stack' | 'antenna' | 'shard';
interface NestOpts {
  /** authoring-space centre of the nest support */
  x: number; z: number;
  /** -1 = north(-z) base, +1 = south(+z) base */
  side: -1 | 1;
  /** support height (authoring units). Default 10. */
  h?: number;
  style: NestStyle;
  /** floor height under the nest (for elevated bases). Default 0. */
  baseY?: number;
  /** unit-ish direction the access rail approaches from. Default: toward (0,0). */
  approach?: [number, number];
}

const sniperNest = (b: MapBuilder, o: NestOpts, d?: (THREE.Material | THREE.Texture)[]): void => {
  const m = b.mats;
  const dir = -o.side; // face the arena centre
  const baseY = o.baseY ?? 0;
  const h = o.h ?? 10;
  const topY = baseY + h;
  const { x, z } = o;
  const nestMat = m.panelDark;
  const trimMat = m.steel;
  // unit vector from the nest toward the field — rails always approach from
  // the field side regardless of where the nest sits.
  const [ax, az] = o.approach ?? [-x, -z];
  const al = Math.hypot(ax, az) || 1;
  const ux = ax / al, uz = az / al;
  const std = (hex: number, rough = 0.8, metal = 0.2): THREE.MeshStandardMaterial => {
    const mt = new THREE.MeshStandardMaterial({ color: hex, roughness: rough, metalness: metal });
    d?.push(mt);
    return mt;
  };
  const markerMat = new THREE.MeshBasicMaterial({
    color: o.side < 0 ? 0x54e0ff : 0xffa42e,
    transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending,
    depthWrite: false, toneMapped: false,
  });
  d?.push(markerMat);

  // shared finish: firing platform + partial parapet (gap faces the arena
  // centre) + marker beacon + the ONLY way up (a grind rail).
  const finishNest = (deckW: number, deckD: number, deckY: number): void => {
    b.platform(deckW, deckD, x, deckY, z, 0.7, nestMat, { rounded: 0.1 });
    b.platform(deckW * 0.7, deckD * 0.7, x, deckY + 0.06, z, 0.3, m.panelLight, { collide: false, rounded: 0.08 });
    // parapet: both x edges + the edge AWAY from the arena centre
    b.box(0.4, 1.0, deckD - 1.2, x - deckW / 2 + 0.4, deckY + 0.5, z, trimMat, { rounded: 0.05 });
    b.box(0.4, 1.0, deckD - 1.2, x + deckW / 2 - 0.4, deckY + 0.5, z, trimMat, { rounded: 0.05 });
    b.box(deckW - 1.2, 1.0, 0.4, x, deckY + 0.5, z - dir * (deckD / 2 - 0.4), trimMat, { rounded: 0.05 });
    const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), markerMat);
    beacon.position.set(x, deckY + 2.6, z * b.zStretch);
    beacon.userData.mbDynamic = true;
    b.root.add(beacon);
    b.rail(
      [x + ux * (deckD / 2 + 7), baseY + 1.2, z + uz * (deckD / 2 + 7)],
      [x + ux * (deckD / 2 + 0.6), deckY + 0.9, z + uz * (deckD / 2 + 0.6)],
    );
  };

  switch (o.style) {
    case 'spire': {
      // lattice mast + crown deck (BR-style silhouette, slimmer)
      const leg = 2.0;
      for (const [ox, oz] of [[-leg, -leg], [leg, -leg], [-leg, leg], [leg, leg]]) {
        b.box(0.55, h, 0.55, x + ox, baseY + h / 2, z + oz, m.darkMetal, { rounded: 0.04 });
      }
      for (let i = 0; i < 4; i++) {
        const yy = baseY + h * (0.18 + i * 0.2);
        b.box(leg * 2 + 0.5, 0.4, 0.4, x, yy, z - leg, trimMat, { collide: false });
        b.box(leg * 2 + 0.5, 0.4, 0.4, x, yy, z + leg, trimMat, { collide: false });
        b.box(0.4, 0.4, leg * 2 + 0.5, x - leg, yy, z, trimMat, { collide: false });
        b.box(0.4, 0.4, leg * 2 + 0.5, x + leg, yy, z, trimMat, { collide: false });
      }
      b.box(3.2, h * 0.82, 3.2, x, baseY + h * 0.41, z, m.darkMetal, { rounded: 0.08 });
      finishNest(7.5, 7.5, topY);
      b.cyl(0.08, 0.14, 4.5, x, topY + 2.4, z, trimMat, 6);
      break;
    }
    case 'perch': {
      // rock spire + cantilevered deck
      const rockH = h * 0.92;
      const rock = new THREE.Mesh(new THREE.ConeGeometry(6.5, rockH, 8, 3), std(0x5a5148, 0.95, 0.05));
      rock.position.set(x, baseY + rockH / 2 - 0.5, z * b.zStretch);
      rock.rotation.y = x * 0.7 + z;
      rock.castShadow = rock.receiveShadow = true;
      rock.userData.mbStatic = true;
      b.root.add(rock);
      b.staticCyl(x, baseY + rockH / 2, z, rockH / 2, 5.2);
      const deckY = baseY + rockH - 0.5;
      const px = x + ux * 4.5, pz = z + uz * 4.5;
      b.box(10, 1.0, 10, px, deckY, pz, nestMat, { rounded: 0.15 });
      b.box(7, 0.5, 7, px, deckY + 0.12, pz, m.panel, { collide: false, rounded: 0.1 });
      for (let i = -2; i <= 2; i++) {
        b.box(1.3, 0.16, 8.6, px + i * 1.8, deckY + 0.62, pz, trimMat, { collide: false });
      }
      // low rail on the field-facing edge only
      b.box(8, 1.0, 0.4, px + ux * 4.4, deckY + 1.2, pz + uz * 4.4, trimMat, { collide: false });
      b.box(0.4, 1.0, 8, px + ux * 4.4, deckY + 1.2, pz + uz * 4.4, trimMat, { collide: false });
      const totem = new THREE.Mesh(new THREE.OctahedronGeometry(0.8, 0), markerMat);
      totem.position.set(px, deckY + 3.2, pz * b.zStretch);
      totem.userData.mbDynamic = true;
      b.root.add(totem);
      b.rail(
        [px + ux * 14, baseY + 1.2, pz + uz * 14],
        [px + ux * 4.6, deckY + 1.4, pz + uz * 4.6],
      );
      break;
    }
    case 'dome': {
      // observatory drum with an open crown deck; a half-dome sits behind as
      // a silhouette so it never blocks the firing lane
      b.cyl(4.4, 5.0, h * 0.8, x, baseY + h * 0.4, z, nestMat, 18);
      b.staticCyl(x, baseY + h * 0.4, z, h * 0.4, 4.7);
      const drumTop = baseY + h * 0.8;
      const dome = new THREE.Mesh(new THREE.SphereGeometry(3.6, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), std(0x8a97a8, 0.4, 0.6));
      dome.position.set(x, drumTop + 1.1, (z - dir * 4.2) * b.zStretch);
      dome.castShadow = dome.receiveShadow = true;
      dome.userData.mbStatic = true;
      b.root.add(dome);
      b.cyl(3.7, 3.9, 1.2, x, drumTop + 0.5, z - dir * 4.2, trimMat, 16);
      finishNest(8.5, 8.5, drumTop + 0.2);
      break;
    }
    case 'arch': {
      // gateway arch — platform spanning two pylons
      const legH = h * 0.8;
      for (const ox of [-4.2, 4.2]) {
        b.box(1.6, legH, 1.6, x + ox, baseY + legH / 2, z, m.darkMetal, { rounded: 0.08 });
      }
      b.box(10.5, 1.4, 2.2, x, baseY + legH + 0.7, z, nestMat, { rounded: 0.1 });
      for (let i = -2; i <= 2; i++) {
        b.box(0.5, 2.2, 0.5, x + i * 2.1, baseY + legH - 0.4, z + dir * 0.9, trimMat, { collide: false });
      }
      finishNest(8.5, 5.5, baseY + legH + 1.5);
      break;
    }
    case 'beam': {
      // twin pylons + skybridge deck
      for (const ox of [-5.5, 5.5]) {
        b.box(1.4, h * 0.85, 1.4, x + ox, baseY + h * 0.425, z, m.darkMetal, { rounded: 0.08 });
        b.box(2.6, 0.8, 2.6, x + ox, baseY + h * 0.85 + 0.4, z, trimMat, { rounded: 0.05 });
      }
      b.box(13, 0.9, 7, x, baseY + h * 0.85 + 0.9, z, nestMat, { rounded: 0.08 });
      b.glowStrip(x, baseY + h * 0.85 + 1.38, z, 11, 0.05, 0.16).castShadow = false;
      // parapet on the edge AWAY from the field + short lips on the x ends —
      // the approach side stays open for the rail.
      b.box(12, 1.0, 0.4, x, baseY + h * 0.85 + 1.9, z - dir * 3.1, trimMat, { collide: false });
      b.box(0.4, 1.0, 5.6, x - 6.1, baseY + h * 0.85 + 1.9, z, trimMat, { collide: false });
      b.box(0.4, 1.0, 5.6, x + 6.1, baseY + h * 0.85 + 1.9, z, trimMat, { collide: false });
      const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), markerMat);
      beacon.position.set(x, baseY + h * 0.85 + 3.4, z * b.zStretch);
      beacon.userData.mbDynamic = true;
      b.root.add(beacon);
      b.rail(
        [x + ux * 16, baseY + 1.2, z + uz * 16],
        [x + ux * 3.2, baseY + h * 0.85 + 2.5, z + uz * 3.2],
      );
      break;
    }
    case 'stack': {
      // industrial chimney + crown deck
      b.cyl(3.4, 4.6, h, x, baseY + h / 2, z, nestMat, 16);
      b.staticCyl(x, baseY + h / 2, z, h / 2, 3.9);
      for (let i = 0; i < 3; i++) {
        b.cyl(4.0 - i * 0.3, 4.3 - i * 0.3, 0.7, x, baseY + h * (0.55 + i * 0.16), z, trimMat, 16);
      }
      b.disc(6.4, x, topY, z, 0.8, m.panel, 20);
      // crown rim wall (gap toward field)
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        const deg = ((a * 180) / Math.PI + 360) % 360;
        const gapDeg = dir > 0 ? 90 : 270;
        if (Math.abs(deg - gapDeg) < 30) continue;
        b.box(2.6, 1.1, 0.5, x + Math.cos(a) * 5.4, topY + 0.9, z + Math.sin(a) * 5.4,
          trimMat, { rotY: -a + Math.PI / 2, rounded: 0.05 });
      }
      const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), markerMat);
      beacon.position.set(x, topY + 2.8, z * b.zStretch);
      beacon.userData.mbDynamic = true;
      b.root.add(beacon);
      b.rail(
        [x + ux * 13, baseY + 1.2, z + uz * 13],
        [x + ux * 4.8, topY + 0.9, z + uz * 4.8],
      );
      break;
    }
    case 'antenna': {
      // slim mast + small ring platform near the top
      b.cyl(0.35, 0.9, h, x, baseY + h / 2, z, m.darkMetal, 8);
      b.staticCyl(x, baseY + h / 2, z, h / 2, 0.7);
      for (let i = 0; i < 3; i++) {
        const yy = baseY + h * (0.45 + i * 0.18);
        b.box(3.2 - i * 0.5, 0.3, 0.3, x, yy, z, trimMat, { collide: false });
        b.box(0.3, 0.3, 3.2 - i * 0.5, x, yy, z, trimMat, { collide: false });
      }
      const deckY = baseY + h * 0.82;
      b.disc(4.2, x, deckY, z, 0.6, nestMat, 18);
      b.glowStrip(x, deckY + 0.05, z, 6.4, 0.05, 0.18).castShadow = false;
      // short lip on the edge away from the field
      b.box(5.6, 0.9, 0.35, x, deckY + 0.6, z - dir * 3.4, trimMat, { collide: false });
      const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.6, 0), markerMat);
      beacon.position.set(x, deckY + 2.4, z * b.zStretch);
      beacon.userData.mbDynamic = true;
      b.root.add(beacon);
      b.cyl(0.06, 0.1, 3.4, x, deckY + 2.2, z, trimMat, 6);
      b.rail(
        [x + ux * 11, baseY + 1.2, z + uz * 11],
        [x + ux * 3.4, deckY + 0.8, z + uz * 3.4],
      );
      break;
    }
    case 'shard': {
      // crystalline spire + floating deck (monolith/vanta flavour)
      const shardH = h * 0.9;
      const shard = deco(b, new THREE.ConeGeometry(3.6, shardH, 6), std(0x3a3f66, 0.5, 0.5), x, baseY + shardH / 2, z, 0.4);
      shard.castShadow = true;
      b.staticCyl(x, baseY + shardH / 2, z, shardH / 2, 2.6);
      const deckY = baseY + shardH + 1.2;
      b.box(8.5, 0.8, 8.5, x, deckY, z, nestMat, { rounded: 0.12, rotY: 0.3 });
      b.box(6, 0.4, 6, x, deckY + 0.1, z, m.glass, { collide: false, rounded: 0.08 });
      for (const [ox, oz] of [[-3.6, -3.6], [3.6, -3.6], [-3.6, 3.6], [3.6, 3.6]] as const) {
        b.box(0.4, 1.0, 0.4, x + ox, deckY + 0.7, z + oz, trimMat, { collide: false });
      }
      const shardTip = deco(b, new THREE.OctahedronGeometry(0.9, 0), markerMat, x, deckY + 3.0, z);
      shardTip.userData.mbDynamic = true;
      b.rail(
        [x + ux * 13, baseY + 1.2, z + uz * 13],
        [x + ux * 3.4, deckY + 0.9, z + uz * 3.4],
      );
      break;
    }
  }
};

/** deterministic PRNG for scatter placement (stable across reloads) */
const mulberry32 = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** Scatter low cover walls across the field — the "more walls" pass. */
const coverWalls = (
  b: MapBuilder,
  seed: number,
  count: number,
  x0: number, x1: number, z0: number, z1: number,
  opts: { baseY?: number; hMin?: number; hMax?: number; avoid?: (x: number, z: number) => boolean } = {},
): void => {
  const rand = mulberry32(seed);
  const hMin = opts.hMin ?? 2.4;
  const hMax = opts.hMax ?? 4.2;
  const by = opts.baseY ?? 0;
  for (let i = 0; i < count; i++) {
    const x = x0 + rand() * (x1 - x0);
    const z = z0 + rand() * (z1 - z0);
    if (opts.avoid?.(x, z)) continue;
    const h = hMin + rand() * (hMax - hMin);
    const len = 5 + rand() * 8;
    const wd = 0.9 + rand() * 0.7;
    const ry = rand() * Math.PI;
    const mat = rand() < 0.55 ? b.mats.panelDark : rand() < 0.8 ? b.mats.panel : b.mats.hazard;
    b.box(len, h, wd, x, by + h / 2, z, mat, { rotY: ry, rounded: 0.06 });
    // DetailKit: top cap rail + bolt heads following the wall's yaw
    const capY = by + h + 0.015;
    b.box(len * 0.94, 0.07, wd * 0.55, x, capY - 0.02, z, b.mats.darkMetal, { rotY: ry, collide: false, cast: false, rounded: 0.02 });
    for (const t of [-0.3, 0, 0.3]) {
      const lx = t * len * 0.8;
      const bolt = dkBolt(b.mats.steel, b.mats.darkMetal, 0.02, x + Math.cos(ry) * lx, capY + 0.02, z * b.zStretch - Math.sin(ry) * lx, 'y');
      bolt.rotation.y = ry;
      bolt.traverse((o) => { o.userData.mbStatic = true; });
      b.root.add(bolt);
    }
    if (rand() < 0.4) {
      b.box(len * 0.45, h * 0.55, wd, x + len * 0.4, by + h * 0.28, z + 1.6, mat, { rotY: rand() * Math.PI, rounded: 0.05 });
    }
  }
};

// ===========================================================================
// DRESS — TERRACES
// ===========================================================================
const dressTerraces: DressFn = (b, spec, d, anims) => {
  const m = b.mats;
  const leaf = mkStd(d, 0x3fae5a, 0.9, 0.05);
  const soil = mkStd(d, 0x4a3626, 0.95, 0);
  const wood = mkStd(d, 0x8a6a3e, 0.85, 0);
  const glass = mkFlat(d, 0x9fe8c8, 0.22);
  const water = mkFlat(d, 0x2a9ac8, 0.5);
  const warm = mkGlow(d, 0xffb050, 0.9);
  const greenGlow = mkGlow(d, 0x4dff7a, 0.85);

  // crop rows on the L1 terrace ring (L1 top 1.6; L2 footprint x±9.5 z-11.5..7.5 avoided)
  for (const px of [-12.4, 12.4]) {
    for (let z = -10.5; z <= 10.5; z += 4.2) planter(b, px, 1.6, z, leaf, soil);
  }
  for (let x = -9; x <= 9; x += 4.2) {
    planter(b, x, 1.6, -13.2, leaf, soil);
    planter(b, x, 1.6, 12.8, leaf, soil);
  }
  // planters on L2 top (3.2) framing the L3 keep
  for (const [px, pz] of [[-6, -9], [6, -9], [-6, 5], [6, 5]] as const) planter(b, px, 3.2, pz, leaf, soil);

  // greenhouse frames on L1 corners
  for (const [gx, gz] of [[-13, -13], [13, -13], [-13, 13], [13, 13]] as const) {
    for (const [ox, oz] of [[-1.2, -1.2], [1.2, -1.2], [-1.2, 1.2], [1.2, 1.2]] as const) {
      b.box(0.14, 2.3, 0.14, gx + ox, 1.6 + 1.15, gz + oz, m.steel, { collide: false });
    }
    const roof = deco(b, new THREE.BoxGeometry(2.9, 0.08, 2.9), glass, gx, 4.05, gz);
    roof.castShadow = false;
  }

  // irrigation channels along the L1 rim
  const chanN = deco(b, new THREE.BoxGeometry(27, 0.07, 0.55), water, 0, 1.66, -14.2);
  const chanS = deco(b, new THREE.BoxGeometry(27, 0.07, 0.55), water, 0, 1.66, 14.2);
  chanN.receiveShadow = false; chanS.receiveShadow = false;
  anims.push((_dt, el) => { water.opacity = 0.4 + Math.sin(el * 1.6) * 0.12; });

  // scarecrow on the east rim
  solidCyl(b, 14.5, -13.5, 1.6, 0.09, 2.7, wood, 8);
  b.box(1.5, 0.12, 0.12, 14.5, 3.6, -13.5, wood, { collide: false });
  const head = deco(b, new THREE.SphereGeometry(0.32, 10, 8), mkStd(d, 0xc8a86a, 0.9, 0), 14.5, 4.0, -13.5);
  head.castShadow = false;

  // lanterns ringing L2 — gentle sway
  const lanterns: THREE.Group[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.4;
    lanterns.push(lanternPost(b, Math.cos(a) * 7.2, 3.2, -2 + Math.sin(a) * 4.6, i % 2 ? warm : greenGlow, 1.5));
  }
  anims.push((_dt, el) => { lanterns.forEach((g, i) => { g.rotation.z = Math.sin(el * 1.5 + i * 1.1) * 0.14; }); });

  // rotating halo ring above the L3 keep (spoked so rotation reads)
  const halo = new THREE.Group();
  halo.position.set(0, 6.1, 1 * b.zStretch);
  const ringMesh = new THREE.Mesh(new THREE.TorusGeometry(5.4, 0.07, 6, 48), greenGlow);
  ringMesh.rotation.x = Math.PI / 2;
  halo.add(ringMesh);
  for (let i = 0; i < 4; i++) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.05, 10.6), greenGlow);
    spoke.rotation.y = (i / 4) * Math.PI;
    halo.add(spoke);
  }
  b.root.add(halo);
  anims.push((dt) => { halo.rotation.y += dt * 0.35; });
}

// ===========================================================================
// DRESS — CLOCKWORK
// ===========================================================================
const dressClockwork: DressFn = (b, spec, d, anims) => {
  const m = b.mats;
  const brass = mkStd(d, 0xb8863a, 0.45, 0.75);
  const copper = mkStd(d, 0x8a5a34, 0.55, 0.6);
  const clockFace = mkStd(d, 0xf4ecd8, 0.5, 0.2);
  const handMat = mkStd(d, 0x22201c, 0.6, 0.4);
  const warm = mkGlow(d, 0xffc94d, 0.85);

  // ---- flat gears on the floor (decor, spin slowly) ----
  const gears: { g: THREE.Group; dir: number; speed: number }[] = [];
  const makeGear = (x: number, z: number, r: number, dir: number): void => {
    const g = new THREE.Group();
    g.position.set(x, 0.16, z * b.zStretch);
    const discM = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.05, 0.24, 24), brass);
    discM.position.y = 0.12;
    g.add(discM);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.3, 0.8), brass);
      tooth.position.set(Math.cos(a) * (r + 0.28), 0.15, Math.sin(a) * (r + 0.28));
      tooth.rotation.y = -a;
      g.add(tooth);
    }
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.28, r * 0.28, 0.34, 12), copper);
    hub.position.y = 0.17;
    g.add(hub);
    b.root.add(g);
    gears.push({ g, dir, speed: 0.25 + Math.random() * 0.2 });
  };
  makeGear(-26, -8, 3.0, 1);
  makeGear(24, 10, 2.5, -1);
  makeGear(-10, 25, 2.3, 1);

  // ---- great vertical gear on the north skyline ----
  const wallGear = new THREE.Group();
  wallGear.position.set(0, 6.4, -30.6 * b.zStretch);
  const wgRing = new THREE.Mesh(new THREE.TorusGeometry(4.2, 0.4, 8, 40), brass);
  wallGear.add(wgRing);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.5, 8.0, 0.3), brass);
    spoke.rotation.z = a;
    wallGear.add(spoke);
    const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.9, 0.5), copper);
    tooth.position.set(Math.cos(a) * 4.6, Math.sin(a) * 4.6, 0);
    tooth.rotation.z = a;
    wallGear.add(tooth);
  }
  const wgHub = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 0.8, 14), copper);
  wgHub.rotation.x = Math.PI / 2;
  wallGear.add(wgHub);
  b.root.add(wallGear);
  // A-frame supports
  b.box(0.5, 6.4, 0.5, -3.4, 3.2, -30.2, m.darkMetal, { collide: false });
  b.box(0.5, 6.4, 0.5, 3.4, 3.2, -30.2, m.darkMetal, { collide: false });
  b.box(7.4, 0.5, 0.5, 0, 6.3, -30.2, m.darkMetal, { collide: false });

  // ---- clock towers flanking both goals ----
  const hands: THREE.Object3D[] = [];
  for (const tx of [-27, 27]) {
    for (const tz of [-27, 27]) {
      b.box(2.7, 0.7, 2.7, tx, 0.35, tz, m.darkMetal, { rounded: 0.06 });
      b.box(1.7, 7.2, 1.7, tx, 4.3, tz, m.panelDark, { rounded: 0.05 });
      b.box(2.5, 0.4, 2.5, tx, 8.1, tz, brass, { collide: false });
      // clock head facing arena centre
      const head = new THREE.Group();
      head.position.set(tx, 9.0, tz * b.zStretch);
      head.lookAt(0, 9.0, 0);
      const face = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.15, 0.18, 20), clockFace);
      face.rotation.x = Math.PI / 2;
      head.add(face);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(1.15, 0.09, 6, 24), brass);
      head.add(rim);
      for (const [len, w, spd] of [[0.85, 0.12, 0.5], [0.55, 0.16, 0.9]] as const) {
        const hand = new THREE.Mesh(new THREE.BoxGeometry(w, len, 0.06), handMat);
        hand.position.y = len / 2 - 0.1;
        const pivot = new THREE.Group();
        pivot.add(hand);
        head.add(pivot);
        hands.push(pivot);
        pivot.userData.spd = spd;
      }
      b.root.add(head);
    }
  }

  // ---- floor pipes along the edges ----
  for (const px of [-30.5, 30.5]) b.box(0.45, 0.45, 58, px, 0.24, 0, copper, { collide: false });
  for (const pz of [-30.5, 30.5]) b.box(58, 0.45, 0.45, 0, 0.24, pz, copper, { collide: false });

  // ---- steam vents near the goals ----
  const steams: THREE.Mesh[] = [];
  for (const [sx, sz] of [[-7, -26], [7, -26], [-7, 26], [7, 26]] as const) {
    b.cyl(0.42, 0.5, 0.5, sx, 0.25, sz, m.darkMetal, 10);
    const cap = deco(b, new THREE.CylinderGeometry(0.55, 0.55, 0.1, 12), warm, sx, 0.55, sz);
    cap.castShadow = false;
    steams.push(cap);
  }

  anims.push((dt, el) => {
    for (const g of gears) g.g.rotation.y += dt * g.speed * g.dir;
    wallGear.rotation.z += dt * 0.45;
    hands.forEach((h) => { h.rotation.z += dt * (h.userData.spd as number); });
    steams.forEach((s, i) => { const k = 0.7 + Math.sin(el * 2.4 + i * 1.7) * 0.3; s.scale.setScalar(k); });
  });
}

// ===========================================================================
// DRESS — GLASSHOUSE
// ===========================================================================
const dressGlasshouse: DressFn = (b, spec, d, anims) => {
  const m = b.mats;
  const leaf = mkStd(d, 0x2fae6a, 0.85, 0.05);
  const soil = mkStd(d, 0x3a2c22, 0.95, 0);
  const trunk = mkStd(d, 0x6a4a30, 0.9, 0);
  const water = mkFlat(d, 0x3ac8e8, 0.55);
  const glassDome = mkFlat(d, 0xa8e8e0, 0.16);
  glassDome.side = THREE.DoubleSide;
  const pollenMat = new THREE.PointsMaterial({ color: 0xffe9a0, size: 0.14, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false });
  d.push(pollenMat);

  // ---- conservatory dome over the centre ----
  const dome = deco(b, new THREE.SphereGeometry(16.5, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2), glassDome, 0, 1.0, 0);
  dome.castShadow = false; dome.receiveShadow = false;
  const rim1 = deco(b, new THREE.TorusGeometry(14.5, 0.09, 6, 48), mkGlow(d, 0x7fffd4, 0.6), 0, 6.2, 0);
  rim1.rotation.x = Math.PI / 2; rim1.castShadow = false;
  const rim2 = deco(b, new THREE.TorusGeometry(9.5, 0.08, 6, 40), mkGlow(d, 0x7fffd4, 0.5), 0, 10.4, 0);
  rim2.rotation.x = Math.PI / 2; rim2.castShadow = false;
  // central glass spire
  deco(b, new THREE.CylinderGeometry(0.5, 1.05, 11, 12, 1, true), glassDome, 0, 7.4, 0).castShadow = false;
  const spireOrb = deco(b, new THREE.SphereGeometry(0.55, 12, 10), mkGlow(d, 0x7fffd4, 0.9), 0, 13.1, 0);
  spireOrb.castShadow = false;

  // ---- planters on every platform ----
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    planter(b, Math.cos(a) * 4.6, 2.0, Math.sin(a) * 4.6, leaf, soil);
  }
  for (const [cx, cz] of [[-15, -15], [15, -15], [-15, 15], [15, 15]] as const) {
    planter(b, cx - 2.4, 1.4, cz - 2.4, leaf, soil);
    planter(b, cx + 2.4, 1.4, cz + 2.4, leaf, soil);
  }
  for (const [mx, mz] of [[0, -20], [0, 20], [-20, 0], [20, 0]] as const) planter(b, mx, 1.2, mz, leaf, soil);

  // ---- potted palms (all on open floor) ----
  for (const [px, pz, s] of [[-8, 8, 1], [8, -8, 0.9], [-18, 6, 1.1], [18, -6, 1], [-6, -18, 0.9], [6, 18, 1.1]] as const) {
    solidCyl(b, px, pz, 0, 0.22 * s, 1.7 * s, trunk, 7);
    const crown = deco(b, new THREE.IcosahedronGeometry(0.85 * s, 0), leaf, px, 1.9 * s, pz);
    crown.scale.y = 1.25;
    crown.castShadow = true;
  }

  // ---- hanging vines from the dome rings ----
  const vines: THREE.Group[] = [];
  for (let i = 0; i < 8; i++) {
    const lower = i < 4;
    const r = lower ? 13.6 : 9.2;
    const topY = lower ? 6.0 : 10.2;
    const a = ((i % 4) / 4) * Math.PI * 2 + (lower ? 0 : 0.4);
    const len = topY - 2.1;
    const g = new THREE.Group();
    g.position.set(Math.cos(a) * r, topY, Math.sin(a) * r * b.zStretch);
    const strand = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.05, len, 5), leaf);
    strand.position.y = -len / 2;
    g.add(strand);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 6), leaf);
    tip.position.y = -len - 0.15;
    tip.scale.y = 1.4;
    g.add(tip);
    b.root.add(g);
    vines.push(g);
  }

  // ---- water rill ringing the centre platform ----
  for (const [wx, wz, ww, wd] of [[0, -7.6, 15, 0.5], [0, 7.6, 15, 0.5], [-7.6, 0, 0.5, 15], [7.6, 0, 0.5, 15]] as const) {
    const rill = deco(b, new THREE.BoxGeometry(ww, 0.08, wd), water, wx, 2.02, wz);
    rill.castShadow = false; rill.receiveShadow = false;
  }

  // ---- drifting pollen / fireflies ----
  const pollenGeo = new THREE.BufferGeometry();
  const pos = new Float32Array(140 * 3);
  for (let i = 0; i < 140; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.random()) * 15;
    pos[i * 3] = Math.cos(a) * r;
    pos[i * 3 + 1] = 1.5 + Math.random() * 11;
    pos[i * 3 + 2] = Math.sin(a) * r;
  }
  pollenGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const pollen = new THREE.Points(pollenGeo, pollenMat);
  b.root.add(pollen);

  anims.push((dt, el) => {
    pollen.rotation.y += dt * 0.03;
    glassDome.opacity = 0.13 + Math.sin(el * 0.7) * 0.04;
    spireOrb.scale.setScalar(1 + Math.sin(el * 2.2) * 0.12);
    vines.forEach((v, i) => { v.rotation.z = Math.sin(el * 1.1 + i * 0.9) * 0.1; });
    water.opacity = 0.45 + Math.sin(el * 1.8) * 0.1;
  });
}

// ===========================================================================
// DRESS — BAZAAR
// ===========================================================================
const dressBazaar: DressFn = (b, spec, d, anims) => {
  const m = b.mats;
  const wood = mkStd(d, 0x8a5a34, 0.85, 0);
  const clothA = mkStd(d, 0xd84a6a, 0.8, 0);
  const clothB = mkStd(d, 0xe8a83c, 0.8, 0);
  const lanternRed = mkGlow(d, 0xff4a5a, 0.95);
  const lanternGold = mkGlow(d, 0xffc94d, 0.9);
  const water = mkFlat(d, 0x3ac8e8, 0.5);

  // ---- central plaza + fountain ----
  b.disc(9, 0, 0.35, 0, 0.35, m.panelLight, 32);
  const plazaRing = deco(b, new THREE.TorusGeometry(9.1, 0.07, 6, 48), mkGlow(d, 0xff6b8a, 0.7), 0, 0.38, 0);
  plazaRing.rotation.x = Math.PI / 2;
  solidCyl(b, 0, 0, 0.35, 1.3, 0.85, mkStd(d, 0x6a6f7a, 0.5, 0.6), 14);
  const fWater = deco(b, new THREE.CylinderGeometry(1.05, 1.05, 0.1, 18), water, 0, 1.28, 0);
  fWater.castShadow = false;
  const fSpire = deco(b, new THREE.ConeGeometry(0.4, 1.6, 8), m.panelLight, 0, 2.0, 0);
  fSpire.castShadow = false;

  // ---- stall awnings (all stall-sized blocks) ----
  spec.blocks.filter((bl) => bl.h <= 1.5 && bl.w <= 6).forEach((bl, i) => {
    const cloth = i % 2 ? clothA : clothB;
    b.box(bl.w + 0.9, 0.16, bl.d + 0.9, bl.x, bl.h + 1.55, bl.z, m.panelLight, { collide: false, cast: false });
    b.box(bl.w + 1.0, 0.34, 0.4, bl.x, bl.h + 1.35, bl.z + bl.d / 2 + 0.1, cloth, { collide: false, cast: false });
    b.box(bl.w + 1.0, 0.34, 0.4, bl.x, bl.h + 1.35, bl.z - bl.d / 2 - 0.1, cloth, { collide: false, cast: false });
    // menu glow strip on the stall front
    b.glowStrip(bl.x, bl.h + 0.55, bl.z + bl.d / 2 + 0.06, bl.w * 0.7, 0.3, 0.05, i % 2 ? m.accent : m.accentSoft).castShadow = false;
  });

  // ---- lantern strings across the lanes ----
  const lanterns: THREE.Mesh[] = [];
  for (const lz of [-13, 0, 13]) {
    for (const px of [-30, 30]) b.cyl(0.09, 0.12, 6.6, px, 3.3, lz, m.darkMetal, 8);
    b.box(60.5, 0.05, 0.05, 0, 6.55, lz, m.darkMetal, { collide: false, cast: false });
    for (let i = 0; i < 11; i++) {
      const t = i / 10;
      const lx = -30 + t * 60;
      const ly = 6.5 - Math.sin(t * Math.PI) * 0.7;
      const bulb = deco(b, new THREE.SphereGeometry(0.24, 10, 8), i % 2 ? lanternRed : lanternGold, lx, ly, lz);
      bulb.castShadow = false;
      lanterns.push(bulb);
    }
  }

  // ---- barrels & crates dressing ----
  for (const [bx, bz] of [[-10, -18], [10, -18], [-10, 18], [10, 18], [-24, 4], [24, -4], [-24, -8], [24, 8]] as const) {
    b.cyl(0.45, 0.5, 1.05, bx, 0.55, bz, wood, 10);
    b.glowStrip(bx, 0.75, bz, 0.5, 0.08, 0.5, m.accentSoft).castShadow = false;
  }

  // ---- steam vents over the slow channels ----
  const vents: THREE.Mesh[] = [];
  for (const [vx, vz] of [[-13, -20], [13, 20], [-13, 20], [13, -20]] as const) {
    b.cyl(0.4, 0.5, 0.4, vx, 0.2, vz, m.darkMetal, 10);
    const cap = deco(b, new THREE.CylinderGeometry(0.5, 0.5, 0.1, 10), mkGlow(d, 0xff8a4a, 0.8), vx, 0.45, vz);
    cap.castShadow = false;
    vents.push(cap);
  }

  anims.push((dt, el) => {
    lanterns.forEach((l, i) => { l.position.y += Math.sin(el * 1.9 + i * 0.8) * 0.0025; });
    water.opacity = 0.42 + Math.sin(el * 2.0) * 0.12;
    fSpire.rotation.y += dt * 0.4;
    vents.forEach((v, i) => { v.scale.setScalar(0.7 + Math.sin(el * 3.1 + i * 2.0) * 0.3); });
  });
}

// ===========================================================================
// DRESS — REACTOR
// ===========================================================================
const dressReactor: DressFn = (b, spec, d, anims) => {
  const m = b.mats;
  const copper = mkStd(d, 0xa86a3a, 0.5, 0.65);
  const coreGlow = mkGlow(d, 0x6fd8ff, 0.9);
  const hot = mkGlow(d, 0xff8a4a, 0.8);

  // ---- orbiting containment rings around the core column ----
  const rings: THREE.Group[] = [];
  for (const [ry, rr, tilt] of [[2.6, 4.2, 0.35], [3.7, 5.4, -0.3]] as const) {
    const g = new THREE.Group();
    g.position.set(0, ry, 0);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(rr, 0.14, 8, 48), coreGlow);
    ring.rotation.x = Math.PI / 2 + tilt;
    g.add(ring);
    for (let i = 0; i < 4; i++) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(rr * 1.7, 0.1, 0.1), copper);
      spoke.rotation.y = (i / 4) * Math.PI;
      g.add(spoke);
    }
    b.root.add(g);
    rings.push(g);
  }

  // ---- coolant conduits glowing along the bridges ----
  for (const [cx, cz, cw, cd] of [[10, 0, 5.4, 0.35], [-10, 0, 5.4, 0.35], [0, 10, 0.35, 5.4], [0, -10, 0.35, 5.4]] as const) {
    b.glowStrip(cx, 1.83, cz, cw, 0.05, cd, coreGlow).castShadow = false;
  }

  // ---- pillar ring ----
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    b.pillar(Math.cos(a) * 24, Math.sin(a) * 24, 0, 5.2, 0.7, m.panelDark, true);
  }

  // ---- steam vents at the quadrant gaps ----
  const vents: THREE.Mesh[] = [];
  for (const [vx, vz] of [[15, 15], [-15, 15], [15, -15], [-15, -15]] as const) {
    b.cyl(0.5, 0.6, 0.7, vx, 0.35, vz, m.darkMetal, 10);
    const cap = deco(b, new THREE.CylinderGeometry(0.62, 0.62, 0.12, 12), hot, vx, 0.8, vz);
    cap.castShadow = false;
    vents.push(cap);
  }

  anims.push((dt, el) => {
    rings[0].rotation.y += dt * 0.9;
    rings[1].rotation.y -= dt * 0.6;
    vents.forEach((v, i) => { v.scale.set(1 + Math.sin(el * 3.4 + i) * 0.15, 1, 1 + Math.sin(el * 3.4 + i) * 0.15); });
  });
}

// ===========================================================================
// DRESS — CANYON
// ===========================================================================
const dressCanyon: DressFn = (b, spec, d, anims) => {
  const m = b.mats;
  const rock = mkStd(d, 0x8a4a2a, 0.95, 0.02);
  const rockDark = mkStd(d, 0x5a2c18, 0.97, 0.02);
  const strata = mkGlow(d, 0xff9a4d, 0.5);
  const green = mkStd(d, 0x4a8a4a, 0.9, 0.05);
  const pennant = mkGlow(d, 0xffd24d, 0.85);

  // ---- layered canyon walls (3 strata per side) ----
  for (const sx of [-1, 1]) {
    const layers: [number, number, number, boolean][] = [
      [sx * 24, 8, 2.4, true],
      [sx * 26.4, 10, 3.0, false],
      [sx * 28.4, 12, 3.6, false],
    ];
    for (const [wx, wh, ww, collide] of layers) {
      b.box(ww, wh, 74, wx, wh / 2 - 0.5, 0, rock, { collide, rounded: 0.1 });
      if (!collide) continue;
      // strata glow bands on the inner face only
      for (let i = 0; i < 3; i++) {
        b.glowStrip(wx - Math.sign(wx) * (ww / 2 + 0.02), 1.5 + i * 2.4, 0, 0.08, 0.28, 66, strata).castShadow = false;
      }
    }
    // darker cap rock
    b.box(3.4, 2.0, 74, sx * 28.4, 12.6, 0, rockDark, { collide: false, rounded: 0.2 });
  }

  // ---- rock spires ----
  for (const [sx, sz, h, r] of [[-25, -33, 7, 1.7], [25, -33, 9, 2.0], [-25, 33, 8, 1.8], [25, 33, 6, 1.6], [-9, 35, 5, 1.3], [9, -35, 6, 1.5]] as const) {
    solidCyl(b, sx, sz, 0, r, h, rockDark, 7);
    b.glowStrip(sx, h + 0.03, sz, r * 1.2, 0.06, r * 1.2, strata).castShadow = false;
  }

  // ---- dry riverbed strip + pebbles ----
  const bed = deco(b, new THREE.BoxGeometry(7, 0.05, 72, ), rockDark, 0, 0.02, 0);
  bed.scale.z = b.zStretch; bed.receiveShadow = true;
  for (let i = 0; i < 24; i++) {
    const px = (Math.random() - 0.5) * 5;
    const pz = (Math.random() - 0.5) * 66 * b.zStretch;
    const s = 0.2 + Math.random() * 0.4;
    b.box(s, s * 0.6, s * 1.4, px, s * 0.3, pz, i % 2 ? rock : rockDark, { collide: false, cast: false, rotY: Math.random() * 3 });
  }

  // ---- succulents at the wall bases ----
  const trunk = mkStd(d, 0x6a4a30, 0.9, 0.05);
  for (const [sx, sz] of [[-1, -22], [1, -22], [-1, 22], [1, 22], [-1, 0], [1, 0]] as const) {
    const bx = sx * 22.4;
    b.cyl(0.16, 0.22, 0.8, bx, 0.4, sz, trunk, 7);
    const crown = deco(b, new THREE.IcosahedronGeometry(0.55, 0), green, bx, 1.05, sz);
    crown.scale.y = 1.3;
  }

  // ---- pennant strings across the slot ----
  const flags: THREE.Object3D[] = [];
  for (const pz of [-18, -6, 6, 18]) {
    b.box(45, 0.04, 0.04, 0, 8.2, pz, m.darkMetal, { collide: false, cast: false });
    for (let i = 0; i < 9; i++) {
      const fx = -20 + i * 5;
      const flag = deco(b, new THREE.BoxGeometry(0.7, 0.9, 0.05), pennant, fx, 7.6, pz, 0);
      flag.castShadow = false;
      flags.push(flag);
    }
  }

  // ---- heat-shimmer dust ----
  const dustGeo = new THREE.BufferGeometry();
  const dpos = new Float32Array(90 * 3);
  for (let i = 0; i < 90; i++) {
    dpos[i * 3] = (Math.random() - 0.5) * 44;
    dpos[i * 3 + 1] = 0.5 + Math.random() * 7;
    dpos[i * 3 + 2] = (Math.random() - 0.5) * 70 * b.zStretch;
  }
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dpos, 3));
  const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({ color: 0xffc890, size: 0.1, transparent: true, opacity: 0.5, depthWrite: false }));
  d.push(dust.material);
  b.root.add(dust);

  anims.push((dt, el) => {
    flags.forEach((f, i) => { f.rotation.y = Math.sin(el * 2.2 + i * 0.6 + f.position.x) * 0.35; f.rotation.x = Math.sin(el * 1.7 + i) * 0.08; });
    dust.rotation.y += dt * 0.01;
    strata.opacity = 0.35 + Math.sin(el * 1.3) * 0.15;
  });
}

// ===========================================================================
// DRESS — TIDAL
// ===========================================================================
const dressTidal: DressFn = (b, spec, d, anims) => {
  const m = b.mats;
  const sand = mkStd(d, 0xc8b088, 0.95, 0.02);
  const weed = mkStd(d, 0x3a9a5a, 0.85, 0.05);
  const buoyMat = mkGlow(d, 0xff6a4a, 0.9);
  const rippleMat = mkGlow(d, 0x54d8ff, 0.5);

  // ---- ripple rings on the slow channels ----
  const ripples: THREE.Mesh[] = [];
  for (const p of spec.pits ?? []) {
    if (p.kind !== 'slow') continue;
    for (let i = 0; i < 3; i++) {
      const r = deco(b, new THREE.RingGeometry(1.2, 1.7, 24), rippleMat, p.x - p.w / 4 + i * (p.w / 4), 0.06, p.z - p.d / 3 + i * (p.d / 6));
      r.rotation.x = -Math.PI / 2;
      r.castShadow = false; r.receiveShadow = false;
      ripples.push(r);
    }
  }

  // ---- mooring buoys along the channels ----
  const buoys: THREE.Group[] = [];
  for (const [bx, bz] of [[-27, -12], [-27, 0], [-27, 12], [27, -12], [27, 0], [27, 12]] as const) {
    const g = new THREE.Group();
    g.position.set(bx, 0, bz * b.zStretch);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 2.0, 8), m.steel);
    post.position.y = 1.0;
    g.add(post);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 8), buoyMat);
    tip.position.y = 2.1;
    g.add(tip);
    const ringM = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.07, 6, 16), buoyMat);
    ringM.position.y = 1.7;
    ringM.rotation.x = Math.PI / 2;
    g.add(ringM);
    b.root.add(g);
    buoys.push(g);
  }

  // ---- seaweed clusters at platform edges ----
  for (const [wx, wz] of [[-8, -8], [8, -8], [-8, 8], [8, 8], [-22, -14], [22, 14], [-22, 14], [22, -14]] as const) {
    for (let i = 0; i < 3; i++) {
      const sx = wx + (i - 1) * 0.5;
      const weed = deco(b, new THREE.ConeGeometry(0.14, 1.1 + i * 0.3, 5), mkStd(d, 0x2a8a5a, 0.9, 0), sx, 0.55, wz + (i % 2) * 0.5);
      weed.rotation.z = (i - 1) * 0.2;
    }
  }

  // ---- sandbars ----
  for (const [bx, bz, br] of [[-6, 24, 3.2], [6, -24, 2.6], [-28, 8, 2.2], [28, -8, 2.4]] as const) {
    const bar = deco(b, new THREE.CylinderGeometry(br, br * 1.2, 0.5, 14), sand, bx, -0.05, bz);
    bar.scale.z = 0.55 * b.zStretch;
    bar.receiveShadow = true;
  }

  // ---- drifting mist sheets ----
  const mists: THREE.Mesh[] = [];
  for (const [mx, mz, mw] of [[-14, 0, 10], [14, 0, 10]] as const) {
    const mist = deco(b, new THREE.PlaneGeometry(mw, 30), mkFlat(d, 0x9adfe8, 0.07), mx, 1.1, mz);
    mist.rotation.y = Math.PI / 2;
    mist.scale.x = b.zStretch; // local x maps to world z after the yaw
    mist.castShadow = false; mist.receiveShadow = false;
    mists.push(mist);
  }

  anims.push((_dt, el) => {
    ripples.forEach((r, i) => {
      const k = 0.6 + ((el * 0.35 + i * 0.33) % 1);
      r.scale.setScalar(k);
      (r.material as THREE.MeshBasicMaterial).opacity = 0.55 * (1 - k * 0.6);
    });
    buoys.forEach((g, i) => { g.position.y = Math.sin(el * 1.4 + i * 1.2) * 0.12; g.rotation.z = Math.sin(el * 1.1 + i) * 0.06; });
    mists.forEach((m2, i) => { m2.position.x += Math.sin(el * 0.4 + i * 2) * 0.01; (m2.material as THREE.MeshBasicMaterial).opacity = 0.05 + Math.sin(el * 0.8 + i) * 0.025; });
  });
}

// ===========================================================================
// DRESS — METRO
// ===========================================================================
const dressMetro: DressFn = (b, spec, d, anims) => {
  const m = b.mats;
  const cable = mkStd(d, 0x1c2430, 0.7, 0.5);
  const trainBody = mkStd(d, 0x3a4a5a, 0.5, 0.6);
  const windowGlow = mkGlow(d, 0xffd88a, 0.85);
  const sigRed = mkGlow(d, 0xff3b30, 0.9);
  const sigGreen = mkGlow(d, 0x4dff7a, 0.9);

  // ---- third-rail power strips along the trench edges ----
  for (const sx of [-1, 1]) {
    b.glowStrip(sx * 6.4, 0.07, 0, 0.18, 0.05, 20, m.accent).castShadow = false;
  }

  // ---- signal lights at the trench mouths ----
  const signals: THREE.Mesh[] = [];
  for (const [sx, sz] of [[-7, -11.5], [7, -11.5], [-7, 11.5], [7, 11.5]] as const) {
    b.cyl(0.12, 0.16, 2.6, sx, 1.3, sz, m.darkMetal, 8);
    const lamp = deco(b, new THREE.SphereGeometry(0.28, 10, 8), sigRed, sx, 2.8, sz);
    lamp.castShadow = false;
    signals.push(lamp);
  }

  // ---- hanging line cables across the tunnel ----
  for (const cz of [-6, 0, 6]) {
    b.box(76, 0.09, 0.09, 0, 5.7, cz, cable, { collide: false, cast: false });
    for (const cx of [-30, -15, 0, 15, 30]) {
      b.box(0.08, 1.0, 0.08, cx, 6.2, cz, cable, { collide: false, cast: false });
    }
  }

  // ---- train cars parked on the platforms ----
  for (const [tx, tz] of [[-22, -10], [-22, 10], [22, -10], [22, 10]] as const) {
    b.box(8.5, 2.7, 3.2, tx, 3.75, tz, trainBody, { rounded: 0.08 });
    b.glowStrip(tx, 4.6, tz, 7.6, 0.35, 3.25, windowGlow).castShadow = false;
    b.glowStrip(tx, 2.55, tz, 8.6, 0.18, 3.3, m.accentSoft).castShadow = false;
  }

  // ---- platform edge warning strips ----
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 8; i++) {
      b.box(0.5, 0.05, 0.35, sx * 15.8, 2.44, -17.5 + i * 5, i % 2 ? m.accent : m.hazard, { collide: false, cast: false });
    }
  }

  // ---- trench mist ----
  const trenchMist = deco(b, new THREE.PlaneGeometry(11, 20), mkFlat(d, 0x6a9ac8, 0.1), 0, -6, 0);
  trenchMist.rotation.y = Math.PI / 2;
  trenchMist.scale.x = b.zStretch;
  trenchMist.castShadow = false; trenchMist.receiveShadow = false;

  anims.push((_dt, el) => {
    signals.forEach((s, i) => {
      const phase = Math.floor(el * 1.2 + i * 0.5) % 2;
      s.material = phase ? sigGreen : sigRed;
    });
    trenchMist.position.y = -6 + Math.sin(el * 0.5) * 0.8;
    (trenchMist.material as THREE.MeshBasicMaterial).opacity = 0.07 + Math.sin(el * 0.7) * 0.03;
  });
}

// ===========================================================================
// DRESS — MONOLITH
// ===========================================================================
const dressMonolith: DressFn = (b, spec, d, anims) => {
  const m = b.mats;
  const obsidian = mkStd(d, 0x1c1a2e, 0.35, 0.6);
  const shardMat = mkStd(d, 0x2a2440, 0.5, 0.5);
  const glyph = mkGlow(d, 0x8f9bff, 0.7);

  // ---- ground glyph on the centre dais ----
  const gRing = deco(b, new THREE.TorusGeometry(6.5, 0.08, 6, 48), glyph, 0, 1.26, 0);
  gRing.rotation.x = Math.PI / 2; gRing.castShadow = false;
  const gRing2 = deco(b, new THREE.TorusGeometry(3.4, 0.06, 6, 32), glyph, 0, 1.25, 0);
  gRing2.rotation.x = Math.PI / 2; gRing2.castShadow = false;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    b.glowStrip(Math.cos(a) * 5, 1.24, Math.sin(a) * 5, 0.14, 0.04, 3.4, glyph).castShadow = false;
    b.glowStrip(Math.cos(a) * 5, 1.24, Math.sin(a) * 5, 3.4, 0.04, 0.14, glyph).castShadow = false;
  }

  // ---- extra standing shards (some animated floaters) ----
  const floaters: THREE.Object3D[] = [];
  const shardSpots: [number, number, number, number][] = [
    [-27, -8, 5.5, 1.1], [27, -8, 6.5, 1.3], [-27, 8, 6.0, 1.2], [27, 8, 5.0, 1.0],
    [-8, -27, 6.2, 1.2], [8, -27, 5.2, 1.0], [-8, 27, 5.6, 1.1], [8, 27, 6.4, 1.3],
  ];
  shardSpots.forEach(([sx, sz, h, w], i) => {
    const floating = i % 3 === 0;
    const y0 = floating ? 5.5 + (i % 4) : 0;
    const shard = deco(b, new THREE.BoxGeometry(w, h, w * 0.55), i % 2 ? obsidian : shardMat, sx, y0 + h / 2, sz, (sx + sz) * 0.04);
    shard.castShadow = true;
    if (floating) floaters.push(shard);
  });

  // ---- starfield ----
  const starGeo = new THREE.BufferGeometry();
  const spos = new Float32Array(160 * 3);
  for (let i = 0; i < 160; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = 20 + Math.random() * 30;
    spos[i * 3] = Math.cos(a) * r;
    spos[i * 3 + 1] = 12 + Math.random() * 26;
    spos[i * 3 + 2] = Math.sin(a) * r * b.zStretch;
  }
  starGeo.setAttribute('position', new THREE.BufferAttribute(spos, 3));
  const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xcfd4ff, size: 0.16, transparent: true, opacity: 0.75, depthWrite: false }));
  d.push(stars.material);
  b.root.add(stars);

  anims.push((_dt, el) => {
    floaters.forEach((f, i) => {
      f.position.y += Math.sin(el * 0.7 + i * 1.3) * 0.008;
      f.rotation.y += 0.002;
    });
    stars.rotation.y += 0.004;
    glyph.opacity = 0.55 + Math.sin(el * 1.8) * 0.2;
  });
}

// ===========================================================================
// DRESS — HELIOS
// ===========================================================================
const dressHelios: DressFn = (b, spec, d, anims) => {
  const m = b.mats;
  const panelFace = mkStd(d, 0x2a5a9a, 0.25, 0.75);
  const frameMat = mkStd(d, 0x3a3f4a, 0.5, 0.7);
  const mirrorMat = mkStd(d, 0xd8e8ff, 0.15, 0.9);

  // ---- tilted solar panel rows on the open lanes ----
  const panels: THREE.Object3D[] = [];
  const addPanel = (x: number, z: number, y: number, rotY: number): void => {
    const g = new THREE.Group();
    g.position.set(x, y, z * b.zStretch);
    g.rotation.y = rotY;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.12, 2.4), frameMat);
    frame.position.y = 0.55;
    g.add(frame);
    const face = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.07, 2.1), panelFace);
    face.position.y = 0.64;
    face.rotation.x = -0.42;
    g.add(face);
    const legA = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.55, 0.1), frameMat);
    legA.position.set(-1.4, 0.27, 0);
    g.add(legA);
    const legB = legA.clone();
    legB.position.x = 1.4;
    g.add(legB);
    b.root.add(g);
    panels.push(g);
  };
  for (let x = -26; x <= 26; x += 7.5) {
    if (Math.abs(x) < 12) continue;
    addPanel(x, -9.5, 1.8, 0.15);
    addPanel(x, 9.5, 1.8, -0.15);
  }
  for (let z = -18; z <= 18; z += 7) {
    if (Math.abs(z) < 8) continue;
    addPanel(-15, z, 0, Math.PI / 2 - 0.15);
    addPanel(15, z, 0, Math.PI / 2 + 0.15);
  }
  // panels mounted on the side platforms
  addPanel(-22, -7, 1.8, 0.3);
  addPanel(-22, 7, 1.8, -0.3);
  addPanel(22, -7, 1.8, -0.3);
  addPanel(22, 7, 1.8, 0.3);

  // ---- tracking heliostats on the pylons ----
  const heliostats: THREE.Object3D[] = [];
  for (const hx of [-8, 8]) {
    const g = new THREE.Group();
    g.position.set(hx, 3.0, 0);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 0.8, 8), frameMat);
    post.position.y = -0.4;
    g.add(post);
    const mirror = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, 0.07, 18), mirrorMat);
    mirror.rotation.x = -0.5;
    g.add(mirror);
    b.root.add(g);
    heliostats.push(g);
  }

  // ---- sun-glare halo over the centre ----
  const glare = deco(b, new THREE.TorusGeometry(3.2, 0.1, 6, 40), mkGlow(d, 0xfff2a0, 0.5), 0, 4.6, 0);
  glare.rotation.x = Math.PI / 2;
  glare.castShadow = false;

  anims.push((_dt, el) => {
    heliostats.forEach((h, i) => { h.rotation.y = Math.sin(el * 0.4 + i * 2.4) * 0.7; });
    panelFace.color.setHex(0x2a5a9a).multiplyScalar(0.85 + Math.sin(el * 1.5) * 0.15);
    glare.scale.setScalar(1 + Math.sin(el * 2.0) * 0.06);
  });
}

// ===========================================================================
// DRESS — ABYSS
// ===========================================================================
const dressAbyss: DressFn = (b, spec, d, anims) => {
  const m = b.mats;
  const rock = mkStd(d, 0x14263e, 0.9, 0.1);
  const rockDeep = mkStd(d, 0x0a1626, 0.95, 0.05);
  const bio = mkGlow(d, 0x35f0d0, 0.7);
  const abyssGlow = mkGlow(d, 0x1a5cff, 0.55);

  // ---- trench cliff walls ringing the pit ----
  const pit = (spec.pits ?? []).find((p) => p.kind === 'hole');
  if (pit) {
    const px = pit.x - pit.w / 2, pz = pit.z - pit.d / 2;
    const pw = pit.w, pd = pit.d;
    const wallH = 18;
    // four cliff faces (visual only — the hole itself is the kill volume)
    b.box(pw + 4, wallH, 1.6, pit.x, -wallH / 2 + 1.5, pz - 0.8, rock, { collide: false });
    b.box(pw + 4, wallH, 1.6, pit.x, -wallH / 2 + 1.5, pz + pd + 0.8, rock, { collide: false });
    b.box(1.6, wallH, pd + 4, px - 0.8, -wallH / 2 + 1.5, pit.z, rock, { collide: false });
    b.box(1.6, wallH, pd + 4, px + pw + 0.8, -wallH / 2 + 1.5, pit.z, rock, { collide: false });
    // glowing strata seams on the cliffs
    for (let i = 0; i < 4; i++) {
      const yy = -12 + i * 4;
      b.glowStrip(pit.x, yy, pz - 0.1, pw * 0.9, 0.1, 0.12, abyssGlow).castShadow = false;
      b.glowStrip(pit.x, yy, pz + pd + 0.1, pw * 0.9, 0.1, 0.12, abyssGlow).castShadow = false;
    }
    // depth glow rings far below
    const deepRing = deco(b, new THREE.TorusGeometry(10, 0.5, 8, 40), abyssGlow, 0, -13, 0);
    deepRing.rotation.x = Math.PI / 2;
    deepRing.castShadow = false; deepRing.receiveShadow = false;
    // under-bridge support struts
    for (const [sx, sz] of [[-10, -20], [10, -20], [-10, 20], [10, 20], [-10, 0], [10, 0]] as const) {
      b.cyl(0.16, 0.3, 12, sx, -6, sz, rockDeep, 7);
    }
  }

  // ---- bioluminescent motes drifting in the trench ----
  const moteGeo = new THREE.BufferGeometry();
  const mpos = new Float32Array(110 * 3);
  for (let i = 0; i < 110; i++) {
    mpos[i * 3] = (Math.random() - 0.5) * 52;
    mpos[i * 3 + 1] = -12 + Math.random() * 14;
    mpos[i * 3 + 2] = (Math.random() - 0.5) * 52 * b.zStretch;
  }
  moteGeo.setAttribute('position', new THREE.BufferAttribute(mpos, 3));
  const motes = new THREE.Points(moteGeo, new THREE.PointsMaterial({ color: 0x35f0d0, size: 0.18, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false }));
  d.push(motes.material);
  b.root.add(motes);

  // ---- angler lights on stalks at the island rims ----
  const anglers: THREE.Mesh[] = [];
  const anglerSpots: [number, number, number][] = [
    [-20, -34, 1.2], [20, -34, 1.2], [-20, 34, 1.2], [20, 34, 1.2],
    [-6, -17, 1.6], [6, -17, 1.6], [-6, 17, 1.6], [6, 17, 1.6],
  ];
  for (const [ax, az, baseY] of anglerSpots) {
    b.cyl(0.05, 0.08, 2.2, ax, baseY + 1.1, az, m.darkMetal, 6);
    const lure = deco(b, new THREE.SphereGeometry(0.22, 8, 8), bio, ax + 0.4, baseY + 2.3, az);
    lure.castShadow = false;
    anglers.push(lure);
  }

  anims.push((_dt, el) => {
    motes.rotation.y += 0.012;
    motes.position.y = Math.sin(el * 0.4) * 0.6;
    anglers.forEach((a, i) => { a.scale.setScalar(0.8 + Math.sin(el * 2.6 + i * 1.9) * 0.35); });
    abyssGlow.opacity = 0.4 + Math.sin(el * 1.1) * 0.15;
  });
}

// ===========================================================================
// KIT SPECS — one entry per map
// ===========================================================================
const KIT_SPECS: Record<string, KitSpec> = {
  terraces: {
    hx: 40, hz: 40,
    signA: 'TERRA TERRACES', signB: 'SECTOR 7', signSub: 'GREEN terraces',
    levels: [
      { x: 0, z: 0, w: 34, d: 34, top: 1.6, mat: 'panelLight' },
      { x: 0, z: -2, w: 22, d: 22, top: 3.2, mat: 'panelLight' },
      { x: 0, z: 1, w: 10, d: 10, top: 4.8, mat: 'panel' },
      { x: -26, z: -26, w: 11, d: 11, top: 0.8, mat: 'panel' },
      { x: 26, z: -26, w: 11, d: 11, top: 0.8, mat: 'panel' },
      { x: -26, z: 26, w: 11, d: 11, top: 0.8, mat: 'panel' },
      { x: 26, z: 26, w: 11, d: 11, top: 0.8, mat: 'panel' },
      { x: 0, z: -30, w: 12, d: 6, top: 1.0, mat: 'panel' },
      { x: 0, z: 30, w: 12, d: 6, top: 1.0, mat: 'panel' },
    ],
    blocks: [
      { x: -24, z: -20, w: 4, h: 1.3, d: 4, mat: 'darkMetal' }, { x: 24, z: -20, w: 4, h: 1.3, d: 4, mat: 'darkMetal' },
      { x: -24, z: 20, w: 4, h: 1.3, d: 4, mat: 'darkMetal' }, { x: 24, z: 20, w: 4, h: 1.3, d: 4, mat: 'darkMetal' },
      { x: -12, z: 0, w: 1.2, h: 2.6, d: 8, mat: 'steel' }, { x: 12, z: 0, w: 1.2, h: 2.6, d: 8, mat: 'steel' },
      { x: -32, z: -10, w: 4, h: 1.1, d: 4, mat: 'darkMetal' }, { x: 32, z: 10, w: 4, h: 1.1, d: 4, mat: 'darkMetal' },
      { x: -32, z: 10, w: 4, h: 1.1, d: 4, mat: 'darkMetal' }, { x: 32, z: -10, w: 4, h: 1.1, d: 4, mat: 'darkMetal' },
      { x: -20, z: -32, w: 4, h: 1.1, d: 4, mat: 'darkMetal' }, { x: 20, z: 32, w: 4, h: 1.1, d: 4, mat: 'darkMetal' },
    ],
    bridges: [],
    stairs: [
      { x: 0, z: -18.55, fromY: 0, toY: 1.6, w: 5, dir: 1, steps: 4 },
      { x: 0, z: 18.55, fromY: 0, toY: 1.6, w: 5, dir: -1, steps: 4 },
      { x: 0, z: -14.9, fromY: 1.6, toY: 3.2, w: 3, dir: 1, steps: 4 },
      { x: 0, z: -6.9, fromY: 3.2, toY: 4.8, w: 2.5, dir: 1, steps: 4 },
      { x: -26, z: -18.4, fromY: 0, toY: 0.8, w: 3, dir: 1, steps: 2 },
      { x: 26, z: 18.4, fromY: 0, toY: 0.8, w: 3, dir: -1, steps: 2 },
      { x: -26, z: 18.4, fromY: 0, toY: 0.8, w: 3, dir: -1, steps: 2 },
      { x: 26, z: -18.4, fromY: 0, toY: 0.8, w: 3, dir: 1, steps: 2 },
      { x: 0, z: -26.5, fromY: 0, toY: 1.0, w: 3, dir: 1, steps: 3 },
      { x: 0, z: 26.5, fromY: 0, toY: 1.0, w: 3, dir: -1, steps: 3 },
    ],
    fences: [
      [-13, -14.85, -2.6, -14.85, 1.6], [2.6, -14.85, 13, -14.85, 1.6],
      [-13, 14.85, -2.6, 14.85, 1.6], [2.6, 14.85, 13, 14.85, 1.6],
      [-8, -11.35, -1.6, -11.35, 3.2], [1.6, -11.35, 8, -11.35, 3.2],
      [-8, 7.35, -1.6, 7.35, 3.2], [1.6, 7.35, 8, 7.35, 3.2],
      [-8.9, -10, -8.9, 6, 3.2], [8.9, -10, 8.9, 6, 3.2],
      [-14.2, -14.2, 14.2, -14.2, 0.8], [-14.2, 14.2, 14.2, 14.2, 0.8],
      [-20.4, -20.4, -20.4, 20.4, 0.8], [20.4, -20.4, 20.4, 20.4, 0.8],
    ],
    core: [0, 5.7, 1],
    rails: [
      { a: [-34, 7, -34], b: [34, 7, -34] },
      { a: [34, 7, 34], b: [-34, 7, 34] },
      { a: [-34, 7, 34], b: [34, 7, -34] },
    ],
    anchors: [
      { x: -24, y: 2.4, z: -20 }, { x: 24, y: 2.4, z: -20 }, { x: -24, y: 2.4, z: 20 }, { x: 24, y: 2.4, z: 20 },
      { x: 0, y: 4.6, z: -2 }, { x: 0, y: 6.0, z: 1 },
      { x: -26, y: 2.4, z: -26 }, { x: 26, y: 2.4, z: -26 }, { x: -26, y: 2.4, z: 26 }, { x: 26, y: 2.4, z: 26 },
      { x: 0, y: 2.4, z: -30 }, { x: 0, y: 2.4, z: 30 },
    ],
    nests: [
      { x: -18, z: -33, side: -1, h: 10, style: 'beam', baseY: 1.15 },
      { x: 18, z: 33, side: 1, h: 10.5, style: 'beam', baseY: 1.15 },
    ],
    dress: dressTerraces,
  },
  clockwork: {
    hx: 38, hz: 38,
    signA: 'CLOCKWORK SPIRE', signB: 'CHRONO', signSub: 'GEAR ARRAY',
    levels: [
      { x: 0, z: 0, w: 12, d: 12, top: 2.2, mat: 'darkMetal' },
      { x: -18, z: -18, w: 12, d: 12, top: 2.2, mat: 'panel' },
      { x: 18, z: -18, w: 12, d: 12, top: 2.2, mat: 'panel' },
      { x: -18, z: 18, w: 12, d: 12, top: 2.2, mat: 'panel' },
      { x: 18, z: 18, w: 12, d: 12, top: 2.2, mat: 'panel' },
      { x: -26, z: 0, w: 6, d: 6, top: 0.9, mat: 'steel' },
      { x: 26, z: 0, w: 6, d: 6, top: 0.9, mat: 'steel' },
      { x: 0, z: -28, w: 10, d: 8, top: 1.4, mat: 'panel' },
      { x: 0, z: 28, w: 10, d: 8, top: 1.4, mat: 'panel' },
      { x: -30, z: -30, w: 8, d: 8, top: 1.0, mat: 'steel' },
      { x: 30, z: 30, w: 8, d: 8, top: 1.0, mat: 'steel' },
      { x: -30, z: 30, w: 8, d: 8, top: 1.0, mat: 'steel' },
      { x: 30, z: -30, w: 8, d: 8, top: 1.0, mat: 'steel' },
    ],
    blocks: [
      { x: 0, z: -20, w: 8, h: 1.2, d: 8, mat: 'darkMetal' }, { x: 0, z: 20, w: 8, h: 1.2, d: 8, mat: 'darkMetal' },
      { x: -10, z: 0, w: 2, h: 1.6, d: 6, mat: 'steel' }, { x: 10, z: 0, w: 2, h: 1.6, d: 6, mat: 'steel' },
      { x: -22, z: -10, w: 3, h: 2.2, d: 3, mat: 'steel' }, { x: 22, z: 10, w: 3, h: 2.2, d: 3, mat: 'steel' },
      { x: -22, z: 10, w: 3, h: 2.2, d: 3, mat: 'steel' }, { x: 22, z: -10, w: 3, h: 2.2, d: 3, mat: 'steel' },
    ],
    bridges: [
      { x: 8.66, z: 8.66, w: 12, d: 3.2, top: 2.2, rotY: -Math.PI / 4 },
      { x: -8.66, z: 8.66, w: 12, d: 3.2, top: 2.2, rotY: -3 * Math.PI / 4 },
      { x: -8.66, z: -8.66, w: 12, d: 3.2, top: 2.2, rotY: 3 * Math.PI / 4 },
      { x: 8.66, z: -8.66, w: 12, d: 3.2, top: 2.2, rotY: Math.PI / 4 },
    ],
    pits: [
      { x: -16, z: 0, w: 4, d: 10, kind: 'damage', amount: 18, label: 'OIL SLICK' },
      { x: 16, z: 0, w: 4, d: 10, kind: 'damage', amount: 18, label: 'OIL SLICK' },
      { x: 0, z: -17, w: 10, d: 4, kind: 'damage', amount: 18, label: 'OIL SLICK' },
      { x: 0, z: 17, w: 10, d: 4, kind: 'damage', amount: 18, label: 'OIL SLICK' },
    ],
    stairs: [
      { x: 0, z: -11.25, fromY: 0, toY: 2.2, w: 4, dir: 1 },
      { x: -18, z: -6.75, fromY: 0, toY: 2.2, w: 4, dir: -1 },
      { x: 18, z: -6.75, fromY: 0, toY: 2.2, w: 4, dir: -1 },
      { x: -18, z: 6.75, fromY: 0, toY: 2.2, w: 4, dir: 1 },
      { x: 18, z: 6.75, fromY: 0, toY: 2.2, w: 4, dir: 1 },
      { x: -26, z: -4.85, fromY: 0, toY: 0.9, w: 3, dir: 1, steps: 2 },
      { x: 26, z: -4.85, fromY: 0, toY: 0.9, w: 3, dir: 1, steps: 2 },
      { x: 0, z: -22.15, fromY: 0, toY: 1.4, w: 3, dir: 1, steps: 3 },
      { x: 0, z: 22.15, fromY: 0, toY: 1.4, w: 3, dir: -1, steps: 3 },
      { x: -30, z: -24.4, fromY: 0, toY: 1.0, w: 3, dir: 1, steps: 2 },
      { x: 30, z: -24.4, fromY: 0, toY: 1.0, w: 3, dir: 1, steps: 2 },
      { x: -30, z: 24.4, fromY: 0, toY: 1.0, w: 3, dir: -1, steps: 2 },
      { x: 30, z: 24.4, fromY: 0, toY: 1.0, w: 3, dir: -1, steps: 2 },
    ],
    fences: [
      [-5, -5.9, 5, -5.9, 2.2], [-5, 5.9, 5, 5.9, 2.2],
      [-5, -5.9, -5, 5.9, 2.2], [5, -5.9, 5, 5.9, 2.2],
    ],
    rails: [
      { a: [-30, 7, -30], b: [30, 7, -30] },
      { a: [30, 7, 30], b: [-30, 7, 30] },
      { a: [-30, 7, 30], b: [30, 7, -30] },
    ],
    anchors: [
      { x: -18, y: 4.6, z: -18 }, { x: 18, y: 4.6, z: -18 }, { x: -18, y: 4.6, z: 18 }, { x: 18, y: 4.6, z: 18 },
      { x: 0, y: 4.4, z: 0 }, { x: -26, y: 3.4, z: 0 }, { x: 26, y: 3.4, z: 0 },
      { x: 0, y: 3.0, z: -22 }, { x: 0, y: 3.0, z: 22 },
      { x: -30, y: 2.9, z: -30 }, { x: 30, y: 2.9, z: 30 }, { x: -30, y: 2.9, z: 30 }, { x: 30, y: 2.9, z: -30 },
    ],
    crates: [
      { x: -16, z: -10, weight: 'medium' }, { x: 16, z: 10, weight: 'medium' },
      { x: -16, z: 10, weight: 'light' }, { x: 16, z: -10, weight: 'light' },
      { x: 7, z: -17, weight: 'light' }, { x: -7, z: 17, weight: 'medium' },
      { x: -18, z: -18, weight: 'light', y: 2.2 }, { x: 18, z: 18, weight: 'medium', y: 2.2 },
      { x: -18, z: 18, weight: 'medium', y: 2.2 }, { x: 18, z: -18, weight: 'light', y: 2.2 },
      { x: -26, z: 0, weight: 'light', y: 0.9 }, { x: 26, z: 0, weight: 'light', y: 0.9 },
      { x: 0, z: 0, weight: 'medium', y: 2.2 },
    ],
    nests: [
      { x: -14, z: -28.5, side: -1, h: 9.5, style: 'arch', baseY: 1.15 },
      { x: 14, z: 28.5, side: 1, h: 10, style: 'arch', baseY: 1.15 },
    ],
    dress: dressClockwork,
  },
  glasshouse: {
    hx: 36, hz: 36,
    signA: 'GLASSHOUSE', signB: 'CONSERVATORY', signSub: 'PANES ONLINE',
    levels: [
      { x: 0, z: 0, w: 14, d: 14, top: 2.0, mat: 'panelLight' },
      { x: -15, z: -15, w: 9, d: 9, top: 1.4, mat: 'panelLight' },
      { x: 15, z: -15, w: 9, d: 9, top: 1.4, mat: 'panelLight' },
      { x: -15, z: 15, w: 9, d: 9, top: 1.4, mat: 'panelLight' },
      { x: 15, z: 15, w: 9, d: 9, top: 1.4, mat: 'panelLight' },
      { x: 0, z: -20, w: 8, d: 6, top: 1.2, mat: 'panel' },
      { x: 0, z: 20, w: 8, d: 6, top: 1.2, mat: 'panel' },
      { x: -20, z: 0, w: 6, d: 8, top: 1.2, mat: 'panel' },
      { x: 20, z: 0, w: 6, d: 8, top: 1.2, mat: 'panel' },
      { x: 0, z: -28, w: 12, d: 8, top: 1.6, mat: 'panelLight' },
      { x: 0, z: 28, w: 12, d: 8, top: 1.6, mat: 'panelLight' },
      { x: -28, z: 0, w: 8, d: 12, top: 1.6, mat: 'panelLight' },
      { x: 28, z: 0, w: 8, d: 12, top: 1.6, mat: 'panelLight' },
    ],
    blocks: [
      { x: -10, z: 10, w: 8, h: 2.2, d: 0.4, mat: 'glass' }, { x: 10, z: -10, w: 8, h: 2.2, d: 0.4, mat: 'glass' },
      { x: -10, z: -10, w: 0.4, h: 2.2, d: 8, mat: 'glass' }, { x: 10, z: 10, w: 0.4, h: 2.2, d: 8, mat: 'glass' },
      { x: -23, z: -10, w: 3.5, h: 1.2, d: 3.5, mat: 'darkMetal' }, { x: 23, z: -10, w: 3.5, h: 1.2, d: 3.5, mat: 'darkMetal' },
      { x: -23, z: 10, w: 3.5, h: 1.2, d: 3.5, mat: 'darkMetal' }, { x: 23, z: 10, w: 3.5, h: 1.2, d: 3.5, mat: 'darkMetal' },
      { x: 0, z: -24, w: 10, h: 1.8, d: 0.4, mat: 'glass' }, { x: 0, z: 24, w: 10, h: 1.8, d: 0.4, mat: 'glass' },
      { x: -24, z: 0, w: 0.4, h: 1.8, d: 10, mat: 'glass' }, { x: 24, z: 0, w: 0.4, h: 1.8, d: 10, mat: 'glass' },
    ],
    bridges: [],
    stairs: [
      { x: 0, z: -11.55, fromY: 0, toY: 2.0, w: 4, dir: 1 },
      { x: -15, z: -6.95, fromY: 0, toY: 1.4, w: 3, dir: -1 },
      { x: 15, z: -6.95, fromY: 0, toY: 1.4, w: 3, dir: -1 },
      { x: -15, z: 6.95, fromY: 0, toY: 1.4, w: 3, dir: 1 },
      { x: 15, z: 6.95, fromY: 0, toY: 1.4, w: 3, dir: 1 },
      { x: 0, z: -14.3, fromY: 0, toY: 1.2, w: 3, dir: -1 },
      { x: 0, z: 14.3, fromY: 0, toY: 1.2, w: 3, dir: 1 },
      { x: -20, z: -6.7, fromY: 0, toY: 1.2, w: 3, dir: 1 },
      { x: 20, z: -6.7, fromY: 0, toY: 1.2, w: 3, dir: 1 },
      { x: 0, z: -22.9, fromY: 0, toY: 1.6, w: 3, dir: 1, steps: 3 },
      { x: 0, z: 22.9, fromY: 0, toY: 1.6, w: 3, dir: -1, steps: 3 },
      { x: -24.9, z: 0, fromY: 0, toY: 1.6, w: 3, dir: 1, steps: 3 },
      { x: 24.9, z: 0, fromY: 0, toY: 1.6, w: 3, dir: -1, steps: 3 },
    ],
    fences: [
      [-4, -22.9, 4, -22.9, 1.2], [-4, 22.9, 4, 22.9, 1.2],
      [22.9, -4, 22.9, 4, 1.2], [-22.9, -4, -22.9, 4, 1.2],
    ],
    core: [0, 2.9, 4],
    rails: [
      { a: [-28, 5.5, -28], b: [28, 5.5, -28] },
      { a: [28, 5.5, 28], b: [-28, 5.5, 28] },
    ],
    anchors: [
      { x: -15, y: 3.4, z: -15 }, { x: 15, y: 3.4, z: -15 }, { x: -15, y: 3.4, z: 15 }, { x: 15, y: 3.4, z: 15 },
      { x: 0, y: 3.2, z: -20 }, { x: 0, y: 3.2, z: 20 }, { x: -20, y: 3.2, z: 0 }, { x: 20, y: 3.2, z: 0 },
      { x: 0, y: 12.5, z: 0, r: 3 },
      { x: 0, y: 3.4, z: -28 }, { x: 0, y: 3.4, z: 28 }, { x: -28, y: 3.4, z: 0 }, { x: 28, y: 3.4, z: 0 },
    ],
    nests: [
      { x: -14, z: -27.25, side: -1, h: 9.5, style: 'dome', baseY: 1.15 },
      { x: 14, z: 27.25, side: 1, h: 10, style: 'dome', baseY: 1.15 },
    ],
    dress: dressGlasshouse,
  },
  bazaar: {
    hx: 42, hz: 32,
    signA: 'NEON BAZAAR', signB: 'SECTOR 9', signSub: 'OPEN 24H',
    levels: [
      { x: -20, z: 0, w: 10, d: 36, top: 1.8, mat: 'panel' },
      { x: 20, z: 0, w: 10, d: 36, top: 1.8, mat: 'panel' },
      { x: -32, z: -16, w: 12, d: 10, top: 1.2, mat: 'panel' },
      { x: 32, z: 16, w: 12, d: 10, top: 1.2, mat: 'panel' },
      { x: -32, z: 16, w: 12, d: 10, top: 1.2, mat: 'panel' },
      { x: 32, z: -16, w: 12, d: 10, top: 1.2, mat: 'panel' },
    ],
    blocks: [
      { x: -6, z: -12, w: 5, h: 1.3, d: 3, mat: 'darkMetal' }, { x: 6, z: -12, w: 5, h: 1.3, d: 3, mat: 'darkMetal' },
      { x: -6, z: 0, w: 5, h: 1.3, d: 3, mat: 'darkMetal' }, { x: 6, z: 0, w: 5, h: 1.3, d: 3, mat: 'darkMetal' },
      { x: -6, z: 12, w: 5, h: 1.3, d: 3, mat: 'darkMetal' }, { x: 6, z: 12, w: 5, h: 1.3, d: 3, mat: 'darkMetal' },
      { x: 0, z: -20, w: 8, h: 1.0, d: 4, mat: 'steel' }, { x: 0, z: 20, w: 8, h: 1.0, d: 4, mat: 'steel' },
      { x: -28, z: -12, w: 4, h: 1.3, d: 3, mat: 'darkMetal' }, { x: 28, z: -12, w: 4, h: 1.3, d: 3, mat: 'darkMetal' },
      { x: -28, z: 12, w: 4, h: 1.3, d: 3, mat: 'darkMetal' }, { x: 28, z: 12, w: 4, h: 1.3, d: 3, mat: 'darkMetal' },
      { x: -34, z: -22, w: 4, h: 1.5, d: 4, mat: 'darkMetal' }, { x: 34, z: -22, w: 4, h: 1.5, d: 4, mat: 'darkMetal' },
      { x: -34, z: 22, w: 4, h: 1.5, d: 4, mat: 'darkMetal' }, { x: 34, z: 22, w: 4, h: 1.5, d: 4, mat: 'darkMetal' },
    ],
    bridges: [],
    pits: [
      { x: -13, z: 0, w: 3, d: 44, kind: 'slow', amount: 2.4, label: 'FLOODED LANE' },
      { x: 13, z: 0, w: 3, d: 44, kind: 'slow', amount: 2.4, label: 'FLOODED LANE' },
      { x: -30, z: 0, w: 3, d: 20, kind: 'slow', amount: 2.0, label: 'FLOODED LANE' },
      { x: 30, z: 0, w: 3, d: 20, kind: 'slow', amount: 2.0, label: 'FLOODED LANE' },
    ],
    stairs: [
      { x: -20, z: -19.55, fromY: 0, toY: 1.8, w: 4, dir: 1 },
      { x: -20, z: 19.55, fromY: 0, toY: 1.8, w: 4, dir: -1 },
      { x: 20, z: -19.55, fromY: 0, toY: 1.8, w: 4, dir: 1 },
      { x: 20, z: 19.55, fromY: 0, toY: 1.8, w: 4, dir: -1 },
      { x: -32, z: -11.9, fromY: 0, toY: 1.2, w: 3, dir: 1, steps: 3 },
      { x: -32, z: 11.9, fromY: 0, toY: 1.2, w: 3, dir: -1, steps: 3 },
      { x: 32, z: -11.9, fromY: 0, toY: 1.2, w: 3, dir: 1, steps: 3 },
      { x: 32, z: 11.9, fromY: 0, toY: 1.2, w: 3, dir: -1, steps: 3 },
    ],
    fences: [
      [-24.85, -14, -24.85, 14, 1.8], [24.85, -14, 24.85, 14, 1.8],
      [-36.9, -20, -36.9, -12, 1.2], [-36.9, 12, -36.9, 20, 1.2],
      [36.9, -20, 36.9, -12, 1.2], [36.9, 12, 36.9, 20, 1.2],
    ],
    rails: [
      { a: [-8, 5, -26], b: [-8, 5, 26] },
      { a: [8, 5, -26], b: [8, 5, 26] },
      { a: [-38, 6, -20], b: [38, 6, -20] },
      { a: [-38, 6, 20], b: [38, 6, 20] },
    ],
    anchors: [
      { x: -17, y: 3.3, z: -12 }, { x: -17, y: 3.3, z: 12 }, { x: 17, y: 3.3, z: -12 }, { x: 17, y: 3.3, z: 12 },
      { x: -8, y: 2.4, z: -18 }, { x: 8, y: 2.4, z: -18 }, { x: -8, y: 2.4, z: 18 }, { x: 8, y: 2.4, z: 18 },
      { x: 0, y: 5.5, z: 0 },
      { x: -32, y: 2.6, z: -16 }, { x: 32, y: 2.6, z: 16 }, { x: -32, y: 2.6, z: 16 }, { x: 32, y: 2.6, z: -16 },
    ],
    nests: [
      { x: -7, z: -23.5, side: -1, h: 9.5, style: 'arch', baseY: 1.15 },
      { x: 7, z: 23.5, side: 1, h: 10, style: 'arch', baseY: 1.15 },
    ],
    dress: dressBazaar,
  },
  reactor: {
    hx: 36, hz: 36,
    signA: 'REACTOR RING', signB: 'CORE-9', signSub: 'FIELD ACTIVE',
    levels: [
      { x: 0, z: 0, w: 14, d: 14, top: 1.8, mat: 'darkMetal' },
      { x: -17, z: 0, w: 8, d: 14, top: 1.8, mat: 'panel' },
      { x: 17, z: 0, w: 8, d: 14, top: 1.8, mat: 'panel' },
      { x: 0, z: -17, w: 14, d: 8, top: 1.8, mat: 'panel' },
      { x: 0, z: 17, w: 14, d: 8, top: 1.8, mat: 'panel' },
      { x: -22, z: -22, w: 8, d: 8, top: 1.2, mat: 'panelLight' },
      { x: 22, z: -22, w: 8, d: 8, top: 1.2, mat: 'panelLight' },
      { x: -22, z: 22, w: 8, d: 8, top: 1.2, mat: 'panelLight' },
      { x: 22, z: 22, w: 8, d: 8, top: 1.2, mat: 'panelLight' },
      { x: 0, z: -28, w: 10, d: 8, top: 1.0, mat: 'panel' },
      { x: 0, z: 28, w: 10, d: 8, top: 1.0, mat: 'panel' },
      { x: -28, z: 0, w: 8, d: 10, top: 1.0, mat: 'panel' },
      { x: 28, z: 0, w: 8, d: 10, top: 1.0, mat: 'panel' },
    ],
    blocks: [
      { x: -8, z: -8, w: 3, h: 1.2, d: 3, baseY: 1.8, mat: 'steel' }, { x: 8, z: -8, w: 3, h: 1.2, d: 3, baseY: 1.8, mat: 'steel' },
      { x: -8, z: 8, w: 3, h: 1.2, d: 3, baseY: 1.8, mat: 'steel' }, { x: 8, z: 8, w: 3, h: 1.2, d: 3, baseY: 1.8, mat: 'steel' },
      { x: 25, z: 10, w: 3, h: 1.5, d: 3, mat: 'darkMetal' }, { x: -25, z: 10, w: 3, h: 1.5, d: 3, mat: 'darkMetal' },
      { x: 25, z: -10, w: 3, h: 1.5, d: 3, mat: 'darkMetal' }, { x: -25, z: -10, w: 3, h: 1.5, d: 3, mat: 'darkMetal' },
      { x: 10, z: 25, w: 3, h: 1.5, d: 3, mat: 'darkMetal' }, { x: -10, z: 25, w: 3, h: 1.5, d: 3, mat: 'darkMetal' },
      { x: 10, z: -25, w: 3, h: 1.5, d: 3, mat: 'darkMetal' }, { x: -10, z: -25, w: 3, h: 1.5, d: 3, mat: 'darkMetal' },
    ],
    bridges: [
      { x: 10, z: 0, w: 6, d: 8, top: 1.8 }, { x: -10, z: 0, w: 6, d: 8, top: 1.8 },
      { x: 0, z: 10, w: 8, d: 6, top: 1.8 }, { x: 0, z: -10, w: 8, d: 6, top: 1.8 },
    ],
    pits: [
      { x: 12, z: 12, w: 3.5, d: 3.5, kind: 'damage', amount: 20, label: 'REACTOR LEAK' },
      { x: -12, z: 12, w: 3.5, d: 3.5, kind: 'damage', amount: 20, label: 'REACTOR LEAK' },
      { x: 12, z: -12, w: 3.5, d: 3.5, kind: 'damage', amount: 20, label: 'REACTOR LEAK' },
      { x: -12, z: -12, w: 3.5, d: 3.5, kind: 'damage', amount: 20, label: 'REACTOR LEAK' },
      { x: -22, z: -22, w: 3, d: 3, kind: 'launch', amount: 10, y: 1.2, label: 'GEYSER' },
      { x: 22, z: -22, w: 3, d: 3, kind: 'launch', amount: 10, y: 1.2, label: 'GEYSER' },
      { x: -22, z: 22, w: 3, d: 3, kind: 'launch', amount: 10, y: 1.2, label: 'GEYSER' },
      { x: 22, z: 22, w: 3, d: 3, kind: 'launch', amount: 10, y: 1.2, label: 'GEYSER' },
    ],
    stairs: [
      { x: 0, z: -11.55, fromY: 0, toY: 1.8, w: 4, dir: 1 },
      { x: -22, z: 15.3, fromY: 0, toY: 1.2, w: 3, dir: 1 },
      { x: 22, z: 15.3, fromY: 0, toY: 1.2, w: 3, dir: 1 },
      { x: -22, z: -15.3, fromY: 0, toY: 1.2, w: 3, dir: -1 },
      { x: 22, z: -15.3, fromY: 0, toY: 1.2, w: 3, dir: -1 },
      { x: 0, z: -23.1, fromY: 0, toY: 1.0, w: 3, dir: 1, steps: 3 },
      { x: 0, z: 23.1, fromY: 0, toY: 1.0, w: 3, dir: -1, steps: 3 },
      { x: -23.1, z: 0, fromY: 0, toY: 1.0, w: 3, dir: 1, steps: 3 },
      { x: 23.1, z: 0, fromY: 0, toY: 1.0, w: 3, dir: -1, steps: 3 },
    ],
    fences: [
      [25.9, 18, 25.9, 26, 1.2], [18, 25.9, 26, 25.9, 1.2],
      [-25.9, 18, -25.9, 26, 1.2], [-26, 25.9, -18, 25.9, 1.2],
      [25.9, -26, 25.9, -18, 1.2], [18, -25.9, 26, -25.9, 1.2],
      [-25.9, -26, -25.9, -18, 1.2], [-26, -25.9, -18, -25.9, 1.2],
    ],
    rails: [
      { a: [-28, 6.5, -28], b: [28, 6.5, -28] },
      { a: [28, 6.5, 28], b: [-28, 6.5, 28] },
      { a: [-28, 6.5, 28], b: [28, 6.5, -28] },
    ],
    anchors: [
      { x: -14, y: 3.4, z: 0 }, { x: 14, y: 3.4, z: 0 }, { x: 0, y: 3.4, z: -14 }, { x: 0, y: 3.4, z: 14 },
      { x: -20, y: 2.9, z: -20 }, { x: 20, y: 2.9, z: -20 }, { x: -20, y: 2.9, z: 20 }, { x: 20, y: 2.9, z: 20 },
      { x: 0, y: 3.8, z: 0 },
      { x: 0, y: 2.7, z: -28 }, { x: 0, y: 2.7, z: 28 }, { x: -28, y: 2.7, z: 0 }, { x: 28, y: 2.7, z: 0 },
    ],
    nests: [
      { x: -16, z: -27.25, side: -1, h: 11, style: 'stack', baseY: 1.15 },
      { x: 16, z: 27.25, side: 1, h: 11.5, style: 'stack', baseY: 1.15 },
    ],
    dress: dressReactor,
  },
  canyon: {
    hx: 36, hz: 44,
    signA: 'SLOT CANYON', signB: 'RED GORGE', signSub: 'WALLS 40M',
    levels: [
      { x: 0, z: -30, w: 68, d: 10, top: 1.2, mat: 'darkMetal' },
      { x: 0, z: 30, w: 68, d: 10, top: 1.2, mat: 'darkMetal' },
      { x: -16, z: 10, w: 10, d: 16, top: 1.4, mat: 'panel' },
      { x: 16, z: 10, w: 10, d: 16, top: 1.4, mat: 'panel' },
      { x: -16, z: -10, w: 10, d: 16, top: 1.4, mat: 'panel' },
      { x: 16, z: -10, w: 10, d: 16, top: 1.4, mat: 'panel' },
      { x: 0, z: 0, w: 16, d: 16, top: 1.4, mat: 'panel' },
      { x: 0, z: 0, w: 8, d: 8, top: 3.0, mat: 'panelLight' },
      { x: -28, z: 20, w: 8, d: 10, top: 0.9, mat: 'panel' },
      { x: 28, z: -20, w: 8, d: 10, top: 0.9, mat: 'panel' },
    ],
    blocks: [
      { x: 10, z: 22, w: 4, h: 2.8, d: 4, mat: 'darkMetal' }, { x: -10, z: 22, w: 4, h: 2.8, d: 4, mat: 'darkMetal' },
      { x: 10, z: -22, w: 4, h: 2.8, d: 4, mat: 'darkMetal' }, { x: -10, z: -22, w: 4, h: 2.8, d: 4, mat: 'darkMetal' },
      { x: 0, z: 13, w: 5, h: 1.1, d: 2.4, mat: 'steel' }, { x: 0, z: -13, w: 5, h: 1.1, d: 2.4, mat: 'steel' },
      { x: -30, z: 0, w: 4, h: 3.2, d: 4, mat: 'darkMetal' }, { x: 30, z: 0, w: 4, h: 3.2, d: 4, mat: 'darkMetal' },
      { x: -24, z: -34, w: 4, h: 2.4, d: 4, mat: 'darkMetal' }, { x: 24, z: 34, w: 4, h: 2.4, d: 4, mat: 'darkMetal' },
    ],
    bridges: [
      { x: 9.5, z: 10, w: 3, d: 16, top: 1.4 }, { x: -9.5, z: 10, w: 3, d: 16, top: 1.4 },
      { x: 9.5, z: -10, w: 3, d: 16, top: 1.4 }, { x: -9.5, z: -10, w: 3, d: 16, top: 1.4 },
    ],
    pits: [
      { x: -5, z: 12, w: 4, d: 5, kind: 'slow', amount: 2.2, label: 'SAND DRIFT' },
      { x: -5, z: -12, w: 4, d: 5, kind: 'slow', amount: 2.2, label: 'SAND DRIFT' },
    ],
    stairs: [
      { x: 0, z: -21.7, fromY: 0, toY: 1.2, w: 4, dir: 1, steps: 3 },
      { x: 0, z: 26.7, fromY: 0, toY: 1.2, w: 4, dir: -1, steps: 3 },
      { x: 0, z: -11.55, fromY: 0, toY: 1.4, w: 4, dir: 1 },
      { x: 0, z: -7.55, fromY: 1.4, toY: 3.0, w: 3, dir: 1 },
      { x: 16, z: -1.55, fromY: 0, toY: 1.4, w: 4, dir: 1 },
      { x: 16, z: 1.55, fromY: 0, toY: 1.4, w: 3, dir: -1 },
      { x: -16, z: -1.55, fromY: 0, toY: 1.4, w: 4, dir: 1 },
      { x: -16, z: 1.55, fromY: 0, toY: 1.4, w: 3, dir: -1 },
      { x: -28, z: 14.9, fromY: 0, toY: 0.9, w: 3, dir: 1, steps: 2 },
      { x: 28, z: -24.9, fromY: 0, toY: 0.9, w: 3, dir: 1, steps: 2 },
      { x: 28, z: -14.9, fromY: 0, toY: 0.9, w: 3, dir: -1, steps: 2 },
      { x: -28, z: 24.9, fromY: 0, toY: 0.9, w: 3, dir: -1, steps: 2 },
    ],
    fences: [
      [11.5, 17.9, 20.5, 17.9, 1.4], [-20.5, 17.9, -11.5, 17.9, 1.4],
      [11.5, -17.9, 20.5, -17.9, 1.4], [-20.5, -17.9, -11.5, -17.9, 1.4],
      [24.5, 25.9, 31.5, 25.9, 0.9], [-31.5, -25.9, -24.5, -25.9, 0.9],
    ],
    rails: [
      { a: [-16, 6, -40], b: [-16, 6, 40] },
      { a: [16, 6, -40], b: [16, 6, 40] },
      { a: [-32, 7, -30], b: [32, 7, -30] },
      { a: [-32, 7, 30], b: [32, 7, 30] },
    ],
    anchors: [
      { x: -20, y: 6.5, z: -20 }, { x: 20, y: 6.5, z: -20 }, { x: -20, y: 6.5, z: 20 }, { x: 20, y: 6.5, z: 20 },
      { x: -10, y: 2.4, z: 30 }, { x: 10, y: 2.4, z: -30 }, { x: 0, y: 5.0, z: 0 }, { x: 0, y: 5.0, z: 26 },
      { x: -28, y: 2.4, z: 20 }, { x: 28, y: 2.4, z: -20 },
    ],
    crates: [
      { x: 16, z: 6, weight: 'light' }, { x: -16, z: -6, weight: 'medium' },
      { x: 16, z: -6, weight: 'light' }, { x: -16, z: 6, weight: 'medium' },
      { x: 0, z: 24, weight: 'medium' }, { x: 0, z: -24, weight: 'light' },
      { x: 14, z: 0, weight: 'light' }, { x: -14, z: 0, weight: 'medium' },
      { x: 0, z: 0, weight: 'heavy' },
    ],
    nests: [
      { x: -16, z: -36, side: -1, h: 10, style: 'beam', baseY: 1.15 },
      { x: 16, z: 36, side: 1, h: 10.5, style: 'beam', baseY: 1.15 },
    ],
    dress: dressCanyon,
  },
  tidal: {
    hx: 38, hz: 38,
    signA: 'TIDAL FLATS', signB: 'LOW TIDE', signSub: 'SHALLOWS',
    levels: [
      { x: 0, z: 0, w: 18, d: 18, top: 1.2, mat: 'panelLight' },
      { x: -19, z: -19, w: 10, d: 10, top: 1.8, mat: 'panel' },
      { x: 19, z: -19, w: 10, d: 10, top: 1.8, mat: 'panel' },
      { x: -19, z: 19, w: 10, d: 10, top: 1.8, mat: 'panel' },
      { x: 19, z: 19, w: 10, d: 10, top: 1.8, mat: 'panel' },
      { x: 0, z: -22, w: 8, d: 8, top: 1.2, mat: 'panel' },
      { x: 0, z: 22, w: 8, d: 8, top: 1.2, mat: 'panel' },
      { x: 0, z: -29, w: 12, d: 8, top: 1.0, mat: 'panel' },
      { x: 0, z: 29, w: 12, d: 8, top: 1.0, mat: 'panel' },
      { x: -29, z: 0, w: 8, d: 12, top: 1.0, mat: 'panel' },
      { x: 29, z: 0, w: 8, d: 12, top: 1.0, mat: 'panel' },
    ],
    blocks: [
      { x: -9, z: 0, w: 1.2, h: 2.2, d: 12, mat: 'steel' }, { x: 9, z: 0, w: 1.2, h: 2.2, d: 12, mat: 'steel' },
      { x: 0, z: -9, w: 12, h: 2.2, d: 1.2, mat: 'steel' }, { x: 0, z: 9, w: 12, h: 2.2, d: 1.2, mat: 'steel' },
      { x: 14, z: 8, w: 3, h: 1.0, d: 3, mat: 'darkMetal' }, { x: 14, z: -8, w: 3, h: 1.0, d: 3, mat: 'darkMetal' },
      { x: -14, z: 8, w: 3, h: 1.0, d: 3, mat: 'darkMetal' }, { x: -14, z: -8, w: 3, h: 1.0, d: 3, mat: 'darkMetal' },
      { x: 8, z: 14, w: 3, h: 1.0, d: 3, mat: 'darkMetal' }, { x: -8, z: 14, w: 3, h: 1.0, d: 3, mat: 'darkMetal' },
      { x: 8, z: -14, w: 3, h: 1.0, d: 3, mat: 'darkMetal' }, { x: -8, z: -14, w: 3, h: 1.0, d: 3, mat: 'darkMetal' },
    ],
    bridges: [
      { x: 0, z: -13.5, w: 4, d: 9, top: 1.2 }, { x: 0, z: 13.5, w: 4, d: 9, top: 1.2 },
    ],
    pits: [
      { x: -24, z: 0, w: 8, d: 26, kind: 'slow', amount: 2.4, label: 'TIDE CHANNEL' },
      { x: 24, z: 0, w: 8, d: 26, kind: 'slow', amount: 2.4, label: 'TIDE CHANNEL' },
      { x: -11, z: -11, w: 2.5, d: 2.5, kind: 'damage', amount: 18, label: 'JELLY' },
      { x: 11, z: -11, w: 2.5, d: 2.5, kind: 'damage', amount: 18, label: 'JELLY' },
      { x: -11, z: 11, w: 2.5, d: 2.5, kind: 'damage', amount: 18, label: 'JELLY' },
      { x: 11, z: 11, w: 2.5, d: 2.5, kind: 'damage', amount: 18, label: 'JELLY' },
    ],
    stairs: [
      { x: -5, z: -11.7, fromY: 0, toY: 1.2, w: 3, dir: 1, steps: 3 },
      { x: 5, z: 11.7, fromY: 0, toY: 1.2, w: 3, dir: -1, steps: 3 },
      { x: -19, z: -9.6, fromY: 0, toY: 1.8, w: 4, dir: -1 },
      { x: 19, z: -9.6, fromY: 0, toY: 1.8, w: 4, dir: -1 },
      { x: -19, z: 9.6, fromY: 0, toY: 1.8, w: 4, dir: 1 },
      { x: 19, z: 9.6, fromY: 0, toY: 1.8, w: 4, dir: 1 },
      { x: 0, z: -24.9, fromY: 0, toY: 1.0, w: 3, dir: 1, steps: 3 },
      { x: 0, z: 24.9, fromY: 0, toY: 1.0, w: 3, dir: -1, steps: 3 },
      { x: -24.9, z: 0, fromY: 0, toY: 1.0, w: 3, dir: 1, steps: 3 },
      { x: 24.9, z: 0, fromY: 0, toY: 1.0, w: 3, dir: -1, steps: 3 },
    ],
    fences: [
      [-23.5, -23.9, -14.5, -23.9, 1.8], [14.5, -23.9, 23.5, -23.9, 1.8],
      [-23.5, 23.9, -14.5, 23.9, 1.8], [14.5, 23.9, 23.5, 23.9, 1.8],
    ],
    core: [0, 2.1, 0],
    rails: [
      { a: [-30, 5, -22], b: [-30, 5, 22] },
      { a: [30, 5, -22], b: [30, 5, 22] },
      { a: [-22, 5, -30], b: [22, 5, -30] },
      { a: [-22, 5, 30], b: [22, 5, 30] },
    ],
    anchors: [
      { x: -16, y: 3.4, z: -16 }, { x: 16, y: 3.4, z: -16 }, { x: -16, y: 3.4, z: 16 }, { x: 16, y: 3.4, z: 16 },
      { x: -10, y: 2.6, z: -20 }, { x: 10, y: 2.6, z: -20 }, { x: -10, y: 2.6, z: 20 }, { x: 10, y: 2.6, z: 20 },
      { x: 0, y: 2.4, z: 0 },
      { x: 0, y: 2.5, z: -29 }, { x: 0, y: 2.5, z: 29 }, { x: -29, y: 2.5, z: 0 }, { x: 29, y: 2.5, z: 0 },
    ],
    crates: [
      { x: 0, z: 0, weight: 'medium' },
      { x: 19, z: 19, weight: 'light' }, { x: -19, z: -19, weight: 'light' },
      { x: 19, z: -19, weight: 'medium' }, { x: -19, z: 19, weight: 'medium' },
      { x: 0, z: -22, weight: 'light' }, { x: 0, z: 22, weight: 'light' },
      { x: 15, z: 15, weight: 'medium' }, { x: -15, z: -15, weight: 'medium' },
      { x: 15, z: -15, weight: 'light' }, { x: -15, z: 15, weight: 'light' },
    ],
    nests: [
      { x: -12, z: -27.25, side: -1, h: 10, style: 'beam', baseY: 1.15 },
      { x: 12, z: 27.25, side: 1, h: 10.5, style: 'beam', baseY: 1.15 },
    ],
    dress: dressTidal,
  },
  metro: {
    hx: 44, hz: 34,
    signA: 'UNDERLINE', signB: 'CENTRAL LOOP', signSub: 'TRACK 4',
    levels: [
      { x: -22, z: 0, w: 12, d: 46, top: 2.4, mat: 'panel' },
      { x: 22, z: 0, w: 12, d: 46, top: 2.4, mat: 'panel' },
      { x: -13, z: -22, w: 5, d: 4, top: 1.0, mat: 'panel' },
      { x: 13, z: -22, w: 5, d: 4, top: 1.0, mat: 'panel' },
      { x: -13, z: 22, w: 5, d: 4, top: 1.0, mat: 'panel' },
      { x: 13, z: 22, w: 5, d: 4, top: 1.0, mat: 'panel' },
      { x: -34, z: -13, w: 10, d: 8, top: 1.2, mat: 'panel' },
      { x: 34, z: -13, w: 10, d: 8, top: 1.2, mat: 'panel' },
      { x: -34, z: 13, w: 10, d: 8, top: 1.2, mat: 'panel' },
      { x: 34, z: 13, w: 10, d: 8, top: 1.2, mat: 'panel' },
    ],
    blocks: [
      { x: -8, z: -14, w: 1.6, h: 5.2, d: 1.6, mat: 'darkMetal' }, { x: 8, z: -14, w: 1.6, h: 5.2, d: 1.6, mat: 'darkMetal' },
      { x: -8, z: 0, w: 1.6, h: 5.2, d: 1.6, mat: 'darkMetal' }, { x: 8, z: 0, w: 1.6, h: 5.2, d: 1.6, mat: 'darkMetal' },
      { x: -8, z: 14, w: 1.6, h: 5.2, d: 1.6, mat: 'darkMetal' }, { x: 8, z: 14, w: 1.6, h: 5.2, d: 1.6, mat: 'darkMetal' },
      { x: 0, z: -23, w: 10, h: 1.0, d: 4, mat: 'steel' }, { x: 0, z: 23, w: 10, h: 1.0, d: 4, mat: 'steel' },
      { x: -22, z: -10, w: 8.5, h: 2.7, d: 3.2, baseY: 2.4, mat: 'darkMetal' },
      { x: -22, z: 10, w: 8.5, h: 2.7, d: 3.2, baseY: 2.4, mat: 'darkMetal' },
      { x: 22, z: -10, w: 8.5, h: 2.7, d: 3.2, baseY: 2.4, mat: 'darkMetal' },
      { x: 22, z: 10, w: 8.5, h: 2.7, d: 3.2, baseY: 2.4, mat: 'darkMetal' },
    ],
    bridges: [
      { x: 0, z: -8, w: 32, d: 3.2, top: 2.4 },
      { x: 0, z: 0, w: 32, d: 3.2, top: 2.4 },
      { x: 0, z: 8, w: 32, d: 3.2, top: 2.4 },
    ],
    pits: [
      { x: 0, z: 0, w: 12, d: 20, kind: 'hole', amount: 0 },
      { x: -11, z: 0, w: 3, d: 8, kind: 'damage', amount: 18, label: 'SPARK' },
      { x: 11, z: 0, w: 3, d: 8, kind: 'damage', amount: 18, label: 'SPARK' },
    ],
    stairs: [
      { x: -22, z: -25.25, fromY: 0, toY: 2.4, w: 4, dir: 1 },
      { x: -22, z: 25.25, fromY: 0, toY: 2.4, w: 4, dir: -1 },
      { x: 22, z: -25.25, fromY: 0, toY: 2.4, w: 4, dir: 1 },
      { x: 22, z: 25.25, fromY: 0, toY: 2.4, w: 4, dir: -1 },
      { x: -34, z: -8.1, fromY: 0, toY: 1.2, w: 3, dir: 1, steps: 3 },
      { x: -34, z: 8.1, fromY: 0, toY: 1.2, w: 3, dir: -1, steps: 3 },
      { x: 34, z: -8.1, fromY: 0, toY: 1.2, w: 3, dir: 1, steps: 3 },
      { x: 34, z: 8.1, fromY: 0, toY: 1.2, w: 3, dir: -1, steps: 3 },
    ],
    fences: [
      [-15.7, -20, -15.7, -10, 2.4], [-15.7, -6, -15.7, -2, 2.4], [-15.7, 2, -15.7, 6, 2.4], [-15.7, 10, -15.7, 20, 2.4],
      [15.7, -20, 15.7, -10, 2.4], [15.7, -6, 15.7, -2, 2.4], [15.7, 2, 15.7, 6, 2.4], [15.7, 10, 15.7, 20, 2.4],
    ],
    rails: [
      { a: [-20, 6, -28], b: [-20, 6, 28] },
      { a: [20, 6, -28], b: [20, 6, 28] },
      { a: [-36, 6, 0], b: [36, 6, 0] },
      { a: [-40, 7, -14], b: [40, 7, -14] },
      { a: [-40, 7, 14], b: [40, 7, 14] },
    ],
    anchors: [
      { x: -20, y: 4.6, z: -18 }, { x: -20, y: 4.6, z: 18 }, { x: 20, y: 4.6, z: -18 }, { x: 20, y: 4.6, z: 18 },
      { x: -11, y: 2.4, z: -22 }, { x: 11, y: 2.4, z: -22 }, { x: -11, y: 2.4, z: 22 }, { x: 11, y: 2.4, z: 22 },
      { x: -9, y: 5.5, z: 0 }, { x: 9, y: 5.5, z: 0 },
      { x: -34, y: 2.6, z: -13 }, { x: 34, y: 2.6, z: -13 }, { x: -34, y: 2.6, z: 13 }, { x: 34, y: 2.6, z: 13 },
    ],
    nests: [
      { x: -18, z: -23.75, side: -1, h: 10, style: 'antenna', baseY: 1.15 },
      { x: 18, z: 23.75, side: 1, h: 10.5, style: 'antenna', baseY: 1.15 },
    ],
    dress: dressMetro,
  },
  monolith: {
    hx: 40, hz: 40,
    signA: 'OBSIDIAN FIELD', signB: 'SECTOR NULL', signSub: 'NO COVER',
    levels: [
      { x: 0, z: 0, w: 18, d: 18, top: 1.2, mat: 'darkMetal' },
      { x: -20, z: -20, w: 8, d: 8, top: 2.4, mat: 'darkMetal' },
      { x: 20, z: -20, w: 8, d: 8, top: 1.6, mat: 'darkMetal' },
      { x: -20, z: 20, w: 8, d: 8, top: 1.6, mat: 'darkMetal' },
      { x: 20, z: 20, w: 8, d: 8, top: 2.4, mat: 'darkMetal' },
      { x: 0, z: -30, w: 10, d: 8, top: 0.9, mat: 'darkMetal' },
      { x: 0, z: 30, w: 10, d: 8, top: 0.9, mat: 'darkMetal' },
      { x: -30, z: 0, w: 8, d: 10, top: 0.9, mat: 'darkMetal' },
      { x: 30, z: 0, w: 8, d: 10, top: 0.9, mat: 'darkMetal' },
    ],
    blocks: [
      { x: -12, z: -12, w: 3.4, h: 4.6, d: 3.4, mat: 'darkMetal' }, { x: 12, z: -12, w: 3.4, h: 4.6, d: 3.4, mat: 'darkMetal' },
      { x: -12, z: 12, w: 3.4, h: 4.6, d: 3.4, mat: 'darkMetal' }, { x: 12, z: 12, w: 3.4, h: 4.6, d: 3.4, mat: 'darkMetal' },
      { x: -24, z: 0, w: 3.5, h: 3.0, d: 3.5, mat: 'darkMetal' }, { x: 24, z: 0, w: 3.5, h: 3.0, d: 3.5, mat: 'darkMetal' },
      { x: 0, z: -24, w: 3.5, h: 3.0, d: 3.5, mat: 'darkMetal' }, { x: 0, z: 24, w: 3.5, h: 3.0, d: 3.5, mat: 'darkMetal' },
      { x: -32, z: -32, w: 2.6, h: 6.4, d: 2.6, mat: 'darkMetal' }, { x: 32, z: -32, w: 2.6, h: 6.4, d: 2.6, mat: 'darkMetal' },
      { x: -32, z: 32, w: 2.6, h: 6.4, d: 2.6, mat: 'darkMetal' }, { x: 32, z: 32, w: 2.6, h: 6.4, d: 2.6, mat: 'darkMetal' },
    ],
    bridges: [],
    stairs: [
      { x: 0, z: -11.7, fromY: 0, toY: 1.2, w: 5, dir: 1, steps: 3 },
      { x: -20, z: -10.75, fromY: 0, toY: 2.4, w: 4, dir: -1 },
      { x: 20, z: -12.45, fromY: 0, toY: 1.6, w: 4, dir: -1 },
      { x: -20, z: 12.45, fromY: 0, toY: 1.6, w: 4, dir: 1 },
      { x: 20, z: 10.75, fromY: 0, toY: 2.4, w: 4, dir: 1 },
      { x: 0, z: -25.9, fromY: 0, toY: 0.9, w: 3, dir: 1, steps: 2 },
      { x: 0, z: 25.9, fromY: 0, toY: 0.9, w: 3, dir: -1, steps: 2 },
      { x: -25.9, z: 0, fromY: 0, toY: 0.9, w: 3, dir: 1, steps: 2 },
      { x: 25.9, z: 0, fromY: 0, toY: 0.9, w: 3, dir: -1, steps: 2 },
    ],
    fences: [
      [-5.5, -8.9, -2.6, -8.9, 1.2], [2.6, -8.9, 5.5, -8.9, 1.2],
      [-5.5, 8.9, 5.5, 8.9, 1.2],
      [-8.9, -5.5, -8.9, 5.5, 1.2], [8.9, -5.5, 8.9, 5.5, 1.2],
    ],
    core: [0, 2.1, 0],
    rails: [
      { a: [-32, 8, -32], b: [32, 8, -32] },
      { a: [32, 8, 32], b: [-32, 8, 32] },
      { a: [-32, 8, 32], b: [32, 8, -32] },
    ],
    anchors: [
      { x: -20, y: 4.2, z: -20 }, { x: 20, y: 3.4, z: -20 }, { x: -20, y: 3.4, z: 20 }, { x: 20, y: 4.2, z: 20 },
      { x: 0, y: 2.7, z: 0 }, { x: -27, y: 2.4, z: -27 }, { x: 27, y: 2.4, z: 27 },
      { x: -27, y: 2.4, z: 27 }, { x: 27, y: 2.4, z: -27 },
      { x: 0, y: 2.4, z: -30 }, { x: 0, y: 2.4, z: 30 }, { x: -30, y: 2.4, z: 0 }, { x: 30, y: 2.4, z: 0 },
      { x: -32, y: 3.0, z: -32 }, { x: 32, y: 3.0, z: -32 }, { x: -32, y: 3.0, z: 32 }, { x: 32, y: 3.0, z: 32 },
    ],
    crates: [
      { x: 0, z: 0, weight: 'medium' },
      { x: -20, z: -20, weight: 'light' }, { x: 20, z: 20, weight: 'medium' },
      { x: 20, z: -20, weight: 'light' }, { x: -20, z: 20, weight: 'medium' },
      { x: 20, z: 0, weight: 'light' }, { x: -20, z: 0, weight: 'medium' },
      { x: 0, z: -20, weight: 'light' }, { x: 0, z: 20, weight: 'medium' },
    ],
    nests: [
      { x: -15, z: -31.75, side: -1, h: 11, style: 'shard', baseY: 1.15 },
      { x: 15, z: 31.75, side: 1, h: 11.5, style: 'shard', baseY: 1.15 },
    ],
    dress: dressMonolith,
  },
  helios: {
    hx: 42, hz: 32,
    signA: 'HELIOS ARRAY', signB: 'SECTOR SOL', signSub: 'MIRRORS UP',
    levels: [
      { x: 0, z: 0, w: 20, d: 12, top: 1.4, mat: 'panelLight' },
      { x: -22, z: 0, w: 12, d: 20, top: 1.8, mat: 'panel' },
      { x: 22, z: 0, w: 12, d: 20, top: 1.8, mat: 'panel' },
      { x: 0, z: -16, w: 10, d: 5, top: 1.2, mat: 'panel' },
      { x: 0, z: 16, w: 10, d: 5, top: 1.2, mat: 'panel' },
      { x: -8, z: 0, w: 4, d: 4, top: 2.6, mat: 'darkMetal' },
      { x: 8, z: 0, w: 4, d: 4, top: 2.6, mat: 'darkMetal' },
      { x: 0, z: -24, w: 14, d: 8, top: 1.0, mat: 'panel' },
      { x: 0, z: 24, w: 14, d: 8, top: 1.0, mat: 'panel' },
      { x: -34, z: -12, w: 10, d: 8, top: 1.2, mat: 'panel' },
      { x: 34, z: 12, w: 10, d: 8, top: 1.2, mat: 'panel' },
      { x: -34, z: 12, w: 10, d: 8, top: 1.2, mat: 'panel' },
      { x: 34, z: -12, w: 10, d: 8, top: 1.2, mat: 'panel' },
    ],
    blocks: [
      { x: -8, z: 0, w: 3.4, h: 0.7, d: 3.4, baseY: 1.4, mat: 'steel' },
      { x: 8, z: 0, w: 3.4, h: 0.7, d: 3.4, baseY: 1.4, mat: 'steel' },
      { x: -5, z: -4, w: 4, h: 0.5, d: 4, baseY: 1.4, mat: 'darkMetal', rotY: 0.4 },
      { x: 5, z: -4, w: 4, h: 0.5, d: 4, baseY: 1.4, mat: 'darkMetal', rotY: -0.4 },
      { x: -5, z: 4, w: 4, h: 0.5, d: 4, baseY: 1.4, mat: 'darkMetal', rotY: -0.4 },
      { x: 5, z: 4, w: 4, h: 0.5, d: 4, baseY: 1.4, mat: 'darkMetal', rotY: 0.4 },
      { x: -13, z: -4, w: 5, h: 1.0, d: 5, mat: 'darkMetal', rotY: 0.4 },
      { x: 13, z: -4, w: 5, h: 1.0, d: 5, mat: 'darkMetal', rotY: -0.4 },
      { x: -13, z: 4, w: 5, h: 1.0, d: 5, mat: 'darkMetal', rotY: -0.4 },
      { x: 13, z: 4, w: 5, h: 1.0, d: 5, mat: 'darkMetal', rotY: 0.4 },
    ],
    bridges: [],
    pits: [
      { x: -17, z: -13, w: 3, d: 3, kind: 'damage', amount: 16, label: 'FLARE' },
      { x: 17, z: -13, w: 3, d: 3, kind: 'damage', amount: 16, label: 'FLARE' },
      { x: -17, z: 13, w: 3, d: 3, kind: 'damage', amount: 16, label: 'FLARE' },
      { x: 17, z: 13, w: 3, d: 3, kind: 'damage', amount: 16, label: 'FLARE' },
    ],
    stairs: [
      { x: 0, z: -9.55, fromY: 0, toY: 1.4, w: 4, dir: 1 },
      { x: 0, z: 9.55, fromY: 0, toY: 1.4, w: 4, dir: -1 },
      { x: -22, z: -14.55, fromY: 0, toY: 1.8, w: 4, dir: 1 },
      { x: -22, z: 14.55, fromY: 0, toY: 1.8, w: 4, dir: -1 },
      { x: 22, z: -14.55, fromY: 0, toY: 1.8, w: 4, dir: 1 },
      { x: 22, z: 14.55, fromY: 0, toY: 1.8, w: 4, dir: -1 },
      { x: 0, z: 10.8, fromY: 0, toY: 1.2, w: 4, dir: 1 },
      { x: 0, z: -10.8, fromY: 0, toY: 1.2, w: 4, dir: -1 },
      { x: 0, z: -19.9, fromY: 0, toY: 1.0, w: 3, dir: 1, steps: 3 },
      { x: 0, z: 19.9, fromY: 0, toY: 1.0, w: 3, dir: -1, steps: 3 },
      { x: -34, z: -8.1, fromY: 0, toY: 1.2, w: 3, dir: 1, steps: 3 },
      { x: -34, z: 8.1, fromY: 0, toY: 1.2, w: 3, dir: -1, steps: 3 },
      { x: 34, z: -8.1, fromY: 0, toY: 1.2, w: 3, dir: 1, steps: 3 },
      { x: 34, z: 8.1, fromY: 0, toY: 1.2, w: 3, dir: -1, steps: 3 },
    ],
    fences: [
      [-8.9, -5.9, -2.6, -5.9, 1.4], [2.6, -5.9, 8.9, -5.9, 1.4],
      [-8.9, 5.9, -2.6, 5.9, 1.4], [2.6, 5.9, 8.9, 5.9, 1.4],
    ],
    core: [0, 2.3, 0],
    rails: [
      { a: [34, 6, -20], b: [34, 6, 20] },
      { a: [-34, 6, -20], b: [-34, 6, 20] },
      { a: [-24, 6, -28], b: [24, 6, -28] },
      { a: [-24, 6, 28], b: [24, 6, 28] },
    ],
    anchors: [
      { x: -22, y: 3.4, z: -14 }, { x: -22, y: 3.4, z: 14 }, { x: 22, y: 3.4, z: -14 }, { x: 22, y: 3.4, z: 14 },
      { x: 0, y: 2.6, z: -16 }, { x: 0, y: 2.6, z: 16 }, { x: 0, y: 3.2, z: 0 }, { x: -15, y: 5.0, z: 0 }, { x: 15, y: 5.0, z: 0 },
      { x: 0, y: 2.6, z: -24 }, { x: 0, y: 2.6, z: 24 },
      { x: -34, y: 2.8, z: -12 }, { x: 34, y: 2.8, z: 12 }, { x: -34, y: 2.8, z: 12 }, { x: 34, y: 2.8, z: -12 },
    ],
    nests: [
      { x: -16, z: -21.75, side: -1, h: 10, style: 'beam', baseY: 1.15 },
      { x: 16, z: 21.75, side: 1, h: 10.5, style: 'beam', baseY: 1.15 },
    ],
    dress: dressHelios,
  },
  abyss: {
    hx: 36, hz: 44,
    signA: 'ABYSSAL TRENCH', signB: 'HADAL-7', signSub: 'BRIDGES ONLY',
    levels: [
      { x: 0, z: -35, w: 72, d: 14, top: 1.2, mat: 'panel' },
      { x: 0, z: 35, w: 72, d: 14, top: 1.2, mat: 'panel' },
      { x: 0, z: -17, w: 18, d: 9, top: 1.6, mat: 'panelLight' },
      { x: 0, z: 17, w: 18, d: 9, top: 1.6, mat: 'panelLight' },
      { x: -27, z: 0, w: 11, d: 11, top: 1.6, mat: 'panel' },
      { x: 27, z: 0, w: 11, d: 11, top: 1.6, mat: 'panel' },
      { x: 0, z: 0, w: 12, d: 12, top: 2.4, mat: 'darkMetal' },
      { x: -33, z: -33, w: 8, d: 8, top: 0.9, mat: 'panel' },
      { x: 33, z: -33, w: 8, d: 8, top: 0.9, mat: 'panel' },
      { x: -33, z: 33, w: 8, d: 8, top: 0.9, mat: 'panel' },
      { x: 33, z: 33, w: 8, d: 8, top: 0.9, mat: 'panel' },
    ],
    blocks: [
      { x: -5, z: 16, w: 2.2, h: 1.0, d: 2.2, baseY: 1.6, mat: 'steel' }, { x: 5, z: 16, w: 2.2, h: 1.0, d: 2.2, baseY: 1.6, mat: 'steel' },
      { x: -5, z: -16, w: 2.2, h: 1.0, d: 2.2, baseY: 1.6, mat: 'steel' }, { x: 5, z: -16, w: 2.2, h: 1.0, d: 2.2, baseY: 1.6, mat: 'steel' },
      { x: -24, z: -3, w: 2.5, h: 1.4, d: 2.5, baseY: 1.6, mat: 'darkMetal' }, { x: -24, z: 3, w: 2.5, h: 1.4, d: 2.5, baseY: 1.6, mat: 'darkMetal' },
      { x: 24, z: -3, w: 2.5, h: 1.4, d: 2.5, baseY: 1.6, mat: 'darkMetal' }, { x: 24, z: 3, w: 2.5, h: 1.4, d: 2.5, baseY: 1.6, mat: 'darkMetal' },
    ],
    bridges: [
      { x: 0, z: 23, w: 3.5, d: 7, top: 1.4 }, { x: 0, z: -23, w: 3.5, d: 7, top: 1.4 },
      { x: 0, z: 9, w: 3.5, d: 7, top: 1.9 }, { x: 0, z: -9, w: 3.5, d: 7, top: 1.9 },
      { x: 12.5, z: 0, w: 13, d: 3, top: 2.0 }, { x: -12.5, z: 0, w: 13, d: 3, top: 2.0 },
    ],
    pits: [{ x: 0, z: 0, w: 62, d: 62, kind: 'hole', amount: 0 }],
    stairs: [],
    fences: [],
    spawnZ: 36.5, spawnY: 1.22, spawnDeckY: 0,
    // Goals offset to the outer corners of the back platforms — far from the
    // central spawn spread so core-carry attacks have a real approach lane.
    goals: [{ team: 0, x: -22, z: -38.4 }, { team: 1, x: 22, z: 38.4 }],
    goalBaseY: 1.2,
    core: [0, 3.3, 0],
    defaultMags: false,
    rails: [
      { a: [-28, 9, -34], b: [28, 9, 34] },
      { a: [28, 9, -34], b: [-28, 9, 34] },
      { a: [-34, 7, 0], b: [34, 7, 0] },
    ],
    anchors: [
      { x: 0, y: 3.2, z: -38 }, { x: 0, y: 3.2, z: 38 },
      { x: 0, y: 3.6, z: -17 }, { x: 0, y: 3.6, z: 17 }, { x: -27, y: 3.6, z: 0 }, { x: 27, y: 3.6, z: 0 },
      { x: 0, y: 4.4, z: 0 },
      { x: -14, y: 9, z: -14 }, { x: 14, y: 9, z: -14 }, { x: -14, y: 9, z: 14 }, { x: 14, y: 9, z: 14 },
      { x: -33, y: 2.4, z: -33 }, { x: 33, y: 2.4, z: -33 }, { x: -33, y: 2.4, z: 33 }, { x: 33, y: 2.4, z: 33 },
    ],
    nests: [
      { x: 22, z: -35, side: -1, h: 10, style: 'perch', baseY: 1.2, approach: [-1, 0] },
      { x: -22, z: 35, side: 1, h: 10.5, style: 'perch', baseY: 1.2, approach: [1, 0] },
    ],
    dress: dressAbyss,
  },
};

/** Build one expansion-kit map. `spec` selects layout; `b` carries theme. */
const buildKitMap = (id: string, b: MapBuilder, disposables: (THREE.Material | THREE.Texture)[]): void => {
  const spec = KIT_SPECS[id];
  const m = b.mats;
  const matOf = (key?: string): THREE.Material => {
    switch (key) {
      case 'panelLight': return m.panelLight;
      case 'darkMetal': return m.darkMetal;
      case 'steel': return m.steel;
      case 'glass': return m.glass;
      case 'panel': return m.panel;
      case 'panelDark': return m.panelDark;
      default: return m.panel;
    }
  };
  const anims: KitAnim[] = [];
  const pulseMats: THREE.MeshBasicMaterial[] = [];

  // Highest platform top under an authoring-space point (0 = open floor).
  const supportY = (x: number, z: number): number => {
    let y = 0;
    for (const l of spec.levels) {
      if (Math.abs(x - l.x) <= l.w / 2 + 0.05 && Math.abs(z - l.z) <= l.d / 2 + 0.05 && l.top > y) y = l.top;
    }
    return y;
  };

  // ---- floor + boundary ----
  const holes = (spec.pits ?? []).filter((p) => p.kind === 'hole');
  const floorRects = [{ x: 0, z: 0, w: spec.hx * 2 - 2, d: spec.hz * 2 - 2 }];
  for (const p of holes) {
    const px0 = p.x - p.w / 2, px1 = p.x + p.w / 2, pz0 = p.z - p.d / 2, pz1 = p.z + p.d / 2;
    const next: typeof floorRects = [];
    for (const r of floorRects) {
      const rx0 = r.x - r.w / 2, rx1 = r.x + r.w / 2, rz0 = r.z - r.d / 2, rz1 = r.z + r.d / 2;
      if (px1 <= rx0 || px0 >= rx1 || pz1 <= rz0 || pz0 >= rz1) { next.push(r); continue; }
      const ix0 = Math.max(rx0, px0), ix1 = Math.min(rx1, px1), iz0 = Math.max(rz0, pz0), iz1 = Math.min(rz1, pz1);
      if (ix0 > rx0) next.push({ x: (rx0 + ix0) / 2, z: r.z, w: ix0 - rx0, d: r.d });
      if (ix1 < rx1) next.push({ x: (ix1 + rx1) / 2, z: r.z, w: rx1 - ix1, d: r.d });
      if (iz0 > rz0) next.push({ x: (ix0 + ix1) / 2, z: (rz0 + iz0) / 2, w: ix1 - ix0, d: iz0 - rz0 });
      if (iz1 < rz1) next.push({ x: (ix0 + ix1) / 2, z: (iz1 + rz1) / 2, w: ix1 - ix0, d: rz1 - iz1 });
    }
    floorRects.length = 0;
    floorRects.push(...next);
  }
  for (const r of floorRects) {
    if (r.w > 0.5 && r.d > 0.5) b.platform(r.w, r.d, r.x, 0, r.z, 2.0, m.panel, { rounded: 0.1 });
  }
  // floor lane markings
  b.glowStrip(0, 0.025, 0, 0.26, 0.03, spec.hz * 1.6).castShadow = false;
  boundary(b, spec.hx, spec.hz, m.darkMetal);

  // ---- safety fences on platform edges ----
  for (const [ax, az, bx, bz, fy] of spec.fences ?? []) {
    const y = fy ?? supportY((ax + bx) / 2, (az + bz) / 2);
    b.fence(ax, az, bx, bz, y, 1.0, m.steel);
  }

  // ---- hazard pits ----
  const pitColor = (kind: KitPit['kind']): number => {
    switch (kind) {
      case 'slow': return 0x2a8ac8;
      case 'damage': return 0xff5a2a;
      case 'launch': return 0xffc02a;
      default: return 0x54e0ff;
    }
  };
  for (const p of spec.pits ?? []) {
    const baseY = p.y ?? 0;
    if (p.kind === 'hole') {
      const deepMat = new THREE.MeshBasicMaterial({ color: 0x03182e, toneMapped: false });
      disposables.push(deepMat);
      const deep = new THREE.Mesh(new THREE.PlaneGeometry(p.w + 8, p.d * b.zStretch + 8), deepMat);
      deep.rotation.x = -Math.PI / 2;
      deep.position.set(p.x, -16, p.z * b.zStretch);
      b.root.add(deep);
      continue;
    }
    if (baseY < 0.05) {
      b.box(p.w, 0.5, p.d, p.x, -0.28, p.z, m.darkMetal, { collide: false, cast: false });
    }
    const hzMat = new THREE.MeshBasicMaterial({ color: pitColor(p.kind), transparent: true, opacity: p.kind === 'slow' ? 0.4 : 0.2, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    disposables.push(hzMat);
    pulseMats.push(hzMat);
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(p.w, p.d * b.zStretch), hzMat);
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(p.x, baseY + 0.05, p.z * b.zStretch);
    b.root.add(strip);
    const cy = baseY + (p.kind === 'slow' ? 1.4 : p.kind === 'launch' ? 1.2 : 1.0);
    const hy = p.kind === 'slow' ? 1.3 : p.kind === 'launch' ? 1.2 : 1.1;
    b.hazard(p.x, cy, p.z, p.w / 2, hy, p.d / 2, p.kind, p.amount, { dir: p.dir, period: p.period, duty: p.duty, offset: p.offset, label: p.label });
  }

  // ---- levels / blocks / bridges / stairs ----
  for (const l of spec.levels) {
    b.platform(l.w, l.d, l.x, l.top, l.z, 0.55, matOf(l.mat), { rounded: 0.06 });
    b.glowStrip(l.x, l.top + 0.02, l.z + l.d / 2 - 0.12, l.w * 0.8, 0.04, 0.14);
  }
  for (const bl of spec.blocks) {
    const by = bl.baseY ?? 0;
    b.box(bl.w, bl.h, bl.d, bl.x, by + bl.h / 2, bl.z, matOf(bl.mat === 'panelDark' ? 'panel' : bl.mat), { rotY: bl.rotY ?? 0, rounded: 0.05 });
    if (bl.h > 1.4) b.glowStrip(bl.x, by + bl.h + 0.02, bl.z, Math.min(bl.w, bl.d) * 0.7, 0.04, 0.1);
  }
  for (const br of spec.bridges) {
    b.platform(br.w, br.d, br.x, br.top, br.z, 0.35, m.steel, { rotY: br.rotY ?? 0, rounded: 0.04 });
    b.glowStrip(br.x, br.top + 0.02, br.z, br.rotY ? br.d : br.w, 0.04, 0.12);
  }
  for (const st of spec.stairs ?? []) {
    b.stairs(st.x, st.z, st.fromY, st.toY, st.w, st.dir, m.steel, st.steps);
  }

  // ---- bespoke dressing + animation hooks ----
  spec.dress(b, spec, disposables, anims);

  // ---- sniper nests (one per home base, on the spawn deck) ----
  if (spec.nests) {
    for (const n of spec.nests) sniperNest(b, n, disposables);
  }

  // ---- cover walls: scattered mid-field barriers. Kept out of the spawn
  // decks / goal mouths (|z| band), hole pits, the core ring and nest rails.
  {
    const wallRand = mulberry32(0xC0FFEE + spec.hx * 7 + spec.hz * 13);
    const holeRects = (spec.pits ?? []).filter((p) => p.kind === 'hole');
    const nestGuards = (spec.nests ?? []).map((n) => [n.x, n.z, 20] as const);
    const wz = spec.hz - (spec.spawnDeckY === 0 ? 14 : 12);
    for (let i = 0; i < 18; i++) {
      const x = (wallRand() * 2 - 1) * (spec.hx - 4);
      const z = (wallRand() * 2 - 1) * wz;
      if (Math.hypot(x, z) < 8) continue;
      if (holeRects.some((p) => Math.abs(x - p.x) < p.w / 2 + 2 && Math.abs(z - p.z) < p.d / 2 + 2)) continue;
      if (nestGuards.some(([nx, nz, r]) => Math.hypot(x - nx, z - nz) < r)) continue;
      const h = 2.6 + wallRand() * 1.8;
      const len = 5 + wallRand() * 7;
      const mat = wallRand() < 0.55 ? m.panelDark : wallRand() < 0.8 ? m.panel : m.hazard;
      b.box(len, h, 0.9 + wallRand() * 0.6, x, supportY(x, z) + h / 2, z, mat, { rotY: wallRand() * Math.PI, rounded: 0.06 });
    }
  }

  // ---- spawns / goals / core ----
  // BATTLE EVOLUTION: spawn line sits well inside the arena and goal zones hug
  // the edge — the two never overlap (core-carry modes need a distinct goal).
  const spawnZ = spec.spawnZ ?? spec.hz - 7.2;
  const spawnY = spec.spawnY ?? 0.02;
  // PHASE9: elevated spawn deck + three exit lanes. Maps that already author
  // elevated spawns (spawnY > 0.5, e.g. ABYSS) keep them; spawnDeckY: 0 opts out.
  const deckY = spec.spawnDeckY !== undefined ? spec.spawnDeckY : spawnY > 0.5 ? 0 : 1.15;
  const spawnMag = deckY > 0.05 ? Math.min(spawnZ, spec.hz - 9.5) : spawnZ;
  const sy = deckY > 0.05 ? deckY + 0.02 : spawnY;
  if (deckY > 0.05) spawnDecks(b, disposables, spec.hx, spawnMag, deckY);
  // NEGATIVE z: team 0 spawns on -z defending the -z goal (same convention as
  // the legacy maps) — the enemy goal stays well away from spawn.
  if (spec.spawnSpread) teamSpawns(b, -spawnMag, spec.spawnSpread, sy);
  else defaultSpawns(b, -spawnMag, sy);
  if (spec.goals) {
    for (const g of spec.goals) goalZone(b, g.team, g.z, g.x, spec.goalBaseY ?? 0);
  } else {
    goalZone(b, 0, -(spec.hz - 2.8));
    goalZone(b, 1, spec.hz - 2.8);
  }
  if (spec.core) b.core(spec.core[0], spec.core[1], spec.core[2]);
  else {
    const topLevel = spec.levels.reduce((a, l) => (l.top > a.top ? l : a), { top: 0 } as KitLevel);
    b.core(0, Math.max(0.9, topLevel.top + 0.9), 0);
  }

  // ---- anchors ----
  if (spec.anchors) {
    for (const a of spec.anchors) b.anchorPoint(a.x, a.y, a.z, 0, a.r ?? 2.3);
  } else {
    const topLevel = spec.levels.reduce((a, l) => (l.top > a.top ? l : a), { top: 0 } as KitLevel);
    const anchorSpots: [number, number][] = [
      [-spec.hx * 0.55, -spec.hz * 0.4], [spec.hx * 0.55, -spec.hz * 0.4],
      [-spec.hx * 0.55, spec.hz * 0.4], [spec.hx * 0.55, spec.hz * 0.4],
      [0, -spec.hz * 0.62], [0, spec.hz * 0.62],
    ];
    for (const [x, z] of anchorSpots) b.anchorPoint(x, 2.3, z, 0, 2.3);
    b.anchorPoint(0, (topLevel.top || 0) + 0.1, 0, 0, 2.6);
  }

  // ---- magnet objects ----
  if (spec.defaultMags === false) {
    // abyss bespoke layout (islands only — nothing on the void)
    const crateAt = (x: number, z: number, w: 'light' | 'medium' | 'heavy', y: number): void => {
      const size = w === 'light' ? 0.36 : w === 'medium' ? 0.66 : 1.0;
      b.mag({ type: 'crate', weight: w, position: [x, y + size, z], half: [size, size, size], color: spec.accent ?? 0x8fa9d9, label: w.toUpperCase() + ' CRATE', rotationY: x * 0.7 });
    };
    for (const mz of [-16, 16]) {
      crateAt(-4, mz, 'light', 1.6); crateAt(4, mz, 'medium', 1.6);
      crateAt(-6, mz + 2, 'light', 1.6); crateAt(6, mz - 2, 'light', 1.6);
    }
    crateAt(-3, -3, 'medium', 2.4); crateAt(3, 3, 'medium', 2.4);
    crateAt(-24, -3, 'light', 1.6); crateAt(-24, 3, 'medium', 1.6);
    crateAt(24, -3, 'medium', 1.6); crateAt(24, 3, 'light', 1.6);
    crateAt(-18, -34, 'medium', 1.2); crateAt(18, -34, 'light', 1.2);
    crateAt(-18, 34, 'light', 1.2); crateAt(18, 34, 'medium', 1.2);
    b.mag({ type: 'platform', weight: 'heavy', position: [0, 1.85, -14], half: [1.7, 0.24, 1.1], color: spec.accent ?? 0x8d7bff, label: 'DECK PLATE' });
    b.mag({ type: 'platform', weight: 'heavy', position: [0, 1.85, 14], half: [1.7, 0.24, 1.1], color: spec.accent ?? 0x8d7bff, label: 'DECK PLATE' });
    b.mag({ type: 'plate', weight: 'light', position: [-24, 1.7, 0], half: [0.78, 0.09, 0.78], color: spec.accent ?? 0xff9ec7, label: 'CONDUIT PLATE' });
    b.mag({ type: 'plate', weight: 'light', position: [24, 1.7, 0], half: [0.78, 0.09, 0.78], color: spec.accent ?? 0xff9ec7, label: 'CONDUIT PLATE' });
    b.mag({ type: 'panel', weight: 'light', position: [0, 4.2, -16], half: [1.5, 0.85, 0.09], color: spec.accent ?? 0xffb3d9, label: 'BREAK PANEL', breakable: true, hp: 55, fixed: true });
    b.mag({ type: 'panel', weight: 'light', position: [0, 4.2, 16], half: [1.5, 0.85, 0.09], color: spec.accent ?? 0xffb3d9, label: 'BREAK PANEL', breakable: true, hp: 55, fixed: true });
  } else {
    const crateSpots: [number, number, 'light' | 'medium' | 'heavy'][] = [
      [-spec.hx * 0.3, -spec.hz * 0.3, 'light'], [spec.hx * 0.3, -spec.hz * 0.3, 'light'],
      [-spec.hx * 0.3, spec.hz * 0.3, 'light'], [spec.hx * 0.3, spec.hz * 0.3, 'light'],
      [-spec.hx * 0.55, 0, 'medium'], [spec.hx * 0.55, 0, 'medium'],
      [0, -spec.hz * 0.55, 'medium'], [0, spec.hz * 0.55, 'medium'],
    ];
    if (spec.crates) {
      for (const c of spec.crates) {
        const size = c.weight === 'light' ? 0.36 : c.weight === 'medium' ? 0.66 : 1.0;
        const sy = c.y ?? supportY(c.x, c.z);
        b.mag({ type: 'crate', weight: c.weight, position: [c.x, sy + size, c.z], half: [size, size, size], color: spec.accent ?? 0x8fa9d9, label: c.weight.toUpperCase() + ' CRATE', rotationY: (c.rotY ?? c.x * 0.7) });
      }
    } else {
      crateSpots.forEach(([x, z, w], i) => {
        const size = w === 'light' ? 0.36 : w === 'medium' ? 0.66 : 1.0;
        b.mag({ type: 'crate', weight: w, position: [x, supportY(x, z) + size, z], half: [size, size, size], color: spec.accent ?? 0x8fa9d9, label: w.toUpperCase() + ' CRATE', rotationY: i * 0.4 });
      });
    }
    const deckSpots: [number, number][] = [[-spec.hx * 0.45, spec.hz * 0.45], [spec.hx * 0.45, -spec.hz * 0.45]];
    deckSpots.forEach(([x, z]) => {
      b.mag({ type: 'platform', weight: 'heavy', position: [x, supportY(x, z) + 0.24, z], half: [1.7, 0.24, 1.1], color: spec.accent ?? 0x8d7bff, label: 'DECK PLATE' });
    });
    const plateSpots: [number, number][] = [[-spec.hx * 0.2, -spec.hz * 0.55], [spec.hx * 0.2, spec.hz * 0.55]];
    plateSpots.forEach(([x, z]) => {
      b.mag({ type: 'plate', weight: 'light', position: [x, supportY(x, z) + 0.1, z], half: [0.78, 0.09, 0.78], color: spec.accent ?? 0xff9ec7, label: 'CONDUIT PLATE' });
    });
    const panelSpots: [number, number][] = [[0, -spec.hz * 0.45], [0, spec.hz * 0.45]];
    panelSpots.forEach(([x, z]) => {
      b.mag({ type: 'panel', weight: 'light', position: [x, supportY(x, z) + 1.6, z], half: [1.5, 0.85, 0.09], color: spec.accent ?? 0xffb3d9, label: 'BREAK PANEL', breakable: true, hp: 55, fixed: true });
    });
  }

  // ---- rails ----
  const railList = spec.rails ?? [
    { a: [-spec.hx * 0.7, 4.2, -spec.hz * 0.7] as [number, number, number], b: [spec.hx * 0.7, 4.2, -spec.hz * 0.7] as [number, number, number] },
    { a: [spec.hx * 0.7, 4.2, spec.hz * 0.7] as [number, number, number], b: [-spec.hx * 0.7, 4.2, spec.hz * 0.7] as [number, number, number] },
  ];
  for (const r of railList) b.rail(r.a, r.b);

  // ---- signs ----
  b.sign(spec.signA, spec.signSub, 0, 7.5, -spec.hz + 0.6, 16, 3.6, 0, spec.accent ?? 0x9b5cff);
  b.sign(spec.signB, 'CONTROL THE FIELD', 0, 7.5, spec.hz - 0.6, 14, 3.2, Math.PI, spec.accent ?? 0xff4d8d);

  // ---- hazard strip pulse + bespoke animation ----
  if (pulseMats.length) {
    anims.push((_dt, el) => {
      pulseMats.forEach((pm, i) => { pm.opacity = (pm.userData.base ?? (pm.userData.base = pm.opacity)) * (0.75 + Math.sin(el * 3 + i * 1.3) * 0.25); });
    });
  }
  if (anims.length) {
    const prev = b.result.update;
    b.result.update = (dt, elapsed) => {
      prev?.(dt, elapsed);
      for (const f of anims) f(dt, elapsed);
    };
  }
};


// ===========================================================================
// BATTLE ROYALE — vast island: rolling terrain, dense city district, wilderness
// ===========================================================================

const BR_R = 330; // island radius — a true CIRCLE, much larger than the old elongated slab
const BR_GRID = 110; // heightfield cells per side
const BR_SPAN = (BR_R + 30) * 2; // grid covers the island plus a sea margin

const _brSS = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const _brLerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const _brGauss = (x: number, z: number, hx: number, hz: number, amp: number, sig: number): number => {
  const dx = x - hx;
  const dz = z - hz;
  return amp * Math.exp(-(dx * dx + dz * dz) / (2 * sig * sig));
};

/** Landmark anchors for the rebuilt island. */
const BR_CASTLE = { x: -185, z: -165 };
const BR_PLAZA = { x: 0, z: 0 };

/** Named hills (gaussian mounds) — castle sits on the biggest one. */
const BR_HILLS: { x: number; z: number; amp: number; sig: number }[] = [
  { x: BR_CASTLE.x, z: BR_CASTLE.z, amp: 34, sig: 52 },
  { x: 165, z: -195, amp: 30, sig: 56 },
  { x: -60, z: 205, amp: 26, sig: 50 },
  { x: 235, z: 55, amp: 24, sig: 46 },
  { x: -275, z: 30, amp: 22, sig: 44 },
  { x: 60, z: -275, amp: 20, sig: 48 },
];

/** Meandering river polyline (north → south), carved below the waterline. */
const BR_RIVER: [number, number][] = (() => {
  const pts: [number, number][] = [];
  for (let i = 0; i <= 44; i++) {
    const z = -BR_R + 36 + (i / 44) * (BR_R * 2 - 72);
    const x = -30 + 105 * Math.sin(z * 0.011 + 0.6) + 44 * Math.sin(z * 0.029 + 2.2);
    pts.push([x, z]);
  }
  return pts;
})();
const brRiverDist = (x: number, z: number): number => {
  let best = Infinity;
  for (let i = 0; i < BR_RIVER.length - 1; i++) {
    const ax = BR_RIVER[i][0];
    const az = BR_RIVER[i][1];
    const abx = BR_RIVER[i + 1][0] - ax;
    const abz = BR_RIVER[i + 1][1] - az;
    const len2 = abx * abx + abz * abz || 1;
    const t = Math.min(1, Math.max(0, ((x - ax) * abx + (z - az) * abz) / len2));
    const dx = x - (ax + abx * t);
    const dz = z - (az + abz * t);
    const d = dx * dx + dz * dz;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
};
const brRiverHalf = (x: number, z: number): number => 12 + 5 * Math.sin(x * 0.045 + z * 0.031);

/** Rolling base height (before flats / river / coastline). */
const brBaseHeight = (x: number, z: number): number => {
  let h =
    4.4 * Math.sin(x * 0.0075 + 1.3) * Math.cos(z * 0.0085 - 0.4) +
    2.8 * Math.sin(x * 0.019 - 0.7) * Math.sin(z * 0.016 + 0.5) +
    1.5 * Math.sin(x * 0.04 + z * 0.028 + 2.1) +
    0.7 * Math.sin(x * 0.085 - z * 0.065);
  for (const hl of BR_HILLS) h += _brGauss(x, z, hl.x, hl.z, hl.amp, hl.sig);
  return h;
};

const buildBattleRoyale = (b: MapBuilder, disposables: (THREE.Material | THREE.Texture)[], dropCount: number): void => {
  let seed = 1234567;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const randRange = (lo: number, hi: number) => lo + rand() * (hi - lo);

  // ---- terrain: visual grid + matching Rapier heightfield -------------------
  const nx = BR_GRID;
  const nz = BR_GRID;
  const cvx = nx + 1;
  const cvz = nz + 1;
  const spanX = BR_SPAN;
  const spanZ = BR_SPAN;
  const halfSpan = BR_SPAN / 2;
  // flattening masks: central plaza, castle plateau, two wilderness camps
  const castlePlateauH = brBaseHeight(BR_CASTLE.x, BR_CASTLE.z);
  const flatSpots: { x: number; z: number; r: number; h: number }[] = [
    { x: BR_PLAZA.x, z: BR_PLAZA.z, r: 54, h: brBaseHeight(BR_PLAZA.x, BR_PLAZA.z) },
    { x: BR_CASTLE.x, z: BR_CASTLE.z, r: 62, h: castlePlateauH },
    { x: -40, z: 120, r: 30, h: brBaseHeight(-40, 120) },
    { x: 150, z: 140, r: 30, h: brBaseHeight(150, 140) },
  ];
  const brH = (x: number, z: number): number => {
    let h = brBaseHeight(x, z);
    for (const f of flatSpots) {
      const d = Math.hypot(x - f.x, z - f.z);
      if (d < f.r) {
        const t = 0.5 + 0.5 * Math.cos((d / f.r) * Math.PI); // 1 at centre → 0 at rim
        h = h * (1 - t) + f.h * t;
      }
    }
    // river carve — dips below the waterline through every district
    const rd = brRiverDist(x, z);
    const rw = brRiverHalf(x, z);
    if (rd < rw + 10) {
      const carve = rd < rw ? 1 - rd / rw : (1 - (rd - rw) / 10) * 0.35;
      h -= 9 * carve;
    }
    // coastline: island falls away into the sea (kill plane catches swimmers)
    const r = Math.hypot(x, z);
    const t = _brSS(BR_R - 20, BR_R - 5, r);
    h = _brLerp(h, -34, t);
    return h;
  };
  const inFlat = (x: number, z: number): boolean =>
    flatSpots.some((f) => Math.hypot(x - f.x, z - f.z) < f.r * 0.92);
  const inRiver = (x: number, z: number): boolean => brRiverDist(x, z) < brRiverHalf(x, z) + 14;
  const inIsland = (x: number, z: number, margin = 14): boolean => Math.hypot(x, z) < BR_R - margin;
  const inCity = (x: number, z: number): boolean => x > 30 && x < 275 && z > -165 && z < 175 && Math.hypot(x, z) < BR_R - 16;
  const inCastle = (x: number, z: number): boolean => Math.hypot(x - BR_CASTLE.x, z - BR_CASTLE.z) < 78;
  const heights = new Float32Array(cvx * cvz); // row-major [z][x]
  for (let j = 0; j < cvz; j++) {
    for (let i = 0; i < cvx; i++) {
      const x = -halfSpan + (i / nx) * spanX;
      const z = -halfSpan + (j / nz) * spanZ;
      heights[j * cvx + i] = brH(x, z);
    }
  }
  const geo = new THREE.PlaneGeometry(spanX, spanZ, nx, nz);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const col = new THREE.Color();
  const cGrass = new THREE.Color(0x3f7a3a);
  const cGrass2 = new THREE.Color(0x5d9a4a);
  const cDirt = new THREE.Color(0x8a6a42);
  const cRock = new THREE.Color(0x6a6a72);
  const cSand = new THREE.Color(0xc2b078);
  const cWetSand = new THREE.Color(0x9a8a62);
  const cSeaFloor = new THREE.Color(0x2e4a44);
  for (let i = 0; i < pos.count; i++) {
    const lx = pos.getX(i);
    const lz = pos.getZ(i);
    const gx = lx;
    const gz = lz;
    const gi = Math.min(nx, Math.max(0, Math.round(((gx + halfSpan) / spanX) * nx)));
    const gj = Math.min(nz, Math.max(0, Math.round(((gz + halfSpan) / spanZ) * nz)));
    const h = heights[gj * cvx + gi];
    pos.setY(i, h);
    const hl = heights[gj * cvx + Math.max(0, gi - 1)];
    const hr = heights[gj * cvx + Math.min(nx, gi + 1)];
    const hd = heights[Math.max(0, gj - 1) * cvx + gi];
    const hu = heights[Math.min(nz, gj + 1) * cvx + gi];
    const slope = Math.sqrt((hr - hl) * (hr - hl) + (hu - hd) * (hu - hd)) / (((spanX / nx) + (spanZ / nz)) * 0.5);
    const patch = Math.sin(gx * 0.05 + gz * 0.043) * Math.cos(gx * 0.031 - gz * 0.06);
    const rd = brRiverDist(gx, gz);
    const rw = brRiverHalf(gx, gz);
    if (h < -10) {
      col.copy(cSeaFloor).offsetHSL(0, 0, patch * 0.02);
    } else if (h < -1.2) {
      col.copy(cWetSand);
    } else if (rd < rw + 7 || h < 0.6) {
      // river banks + beach ring
      col.copy(rd < rw ? cWetSand : cSand).offsetHSL(0, 0, patch * 0.03);
    } else if (inCity(gx, gz)) {
      col.setHex(0x3c4048).offsetHSL(0, 0, patch * 0.02);
    } else if (slope > 0.6) {
      col.copy(cRock).offsetHSL(0, 0, patch * 0.03);
    } else {
      col.copy(patch > 0.15 ? cGrass2 : cGrass).offsetHSL(0, 0, patch * 0.04);
      if (patch < -0.55) col.lerp(cDirt, 0.55);
    }
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0.02 });
  disposables.push(terrainMat);
  const terrain = new THREE.Mesh(geo, terrainMat);
  terrain.receiveShadow = true;
  terrain.userData.mbStatic = true;
  b.root.add(terrain);
  // Rapier heightfield wants column-major heights (columns = x, rows = z)
  const pheights = new Float32Array(cvx * cvz);
  for (let i = 0; i < cvx; i++) for (let j = 0; j < cvz; j++) pheights[i * cvz + j] = heights[j * cvx + i];
  b.physics.addHeightfield(0, 0, 0, nz, nx, pheights, spanX, 1, spanZ);
  b.setBounds(BR_R + 8, BR_R + 8);
  b.result.killY = -22;

  // ---- OCEAN: the island sits in a sea — cliff edge drops into it -----------
  const oceanMat = new THREE.MeshStandardMaterial({ color: 0x16405e, roughness: 0.55, metalness: 0.25, transparent: true, opacity: 0.94 });
  disposables.push(oceanMat);
  const ocean = new THREE.Mesh(new THREE.PlaneGeometry(2200, 2200), oceanMat);
  ocean.rotation.x = -Math.PI / 2;
  ocean.position.y = -1.4;
  ocean.userData.mbStatic = true;
  ocean.receiveShadow = true;
  b.root.add(ocean);
  const oceanPrev = b.result.update;
  b.result.update = (dt, elapsed) => {
    oceanPrev?.(dt, elapsed);
    oceanMat.opacity = 0.9 + Math.sin(elapsed * 0.7) * 0.04;
  };

  // distant mountain silhouettes (visual only, outside the playfield)
  const mtnMat = new THREE.MeshStandardMaterial({ color: 0x2c3a4a, roughness: 1, flatShading: true });
  disposables.push(mtnMat);
  for (let i = 0; i < 30; i++) {
    const a = (i / 30) * Math.PI * 2 + rand() * 0.2;
    const r = BR_R + randRange(80, 260);
    const h = randRange(70, 210);
    const rad = randRange(55, 120);
    const m = new THREE.Mesh(new THREE.ConeGeometry(rad, h, 7), mtnMat);
    m.position.set(Math.cos(a) * r, h / 2 - 40, Math.sin(a) * r);
    m.rotation.y = rand() * Math.PI;
    b.root.add(m);
  }

  // ---- CITY DISTRICT: street grid — solid towers + ENTERABLE hall blocks ----
  // District: x ~55..265, z -140..165 on the east side. ~40% of buildings are
  // hollow halls you can walk into (door gap + interior), the rest are solid.
  const cityBuildings: { x: number; z: number; w: number; d: number; h: number; tower: boolean; hall: boolean }[] = [];
  const hallCenters: { x: number; z: number; w: number; d: number }[] = [];
  const bx0 = 62;
  const bz0 = -138;
  const cell = 40;
  for (let gx = 0; gx < 5; gx++) {
    for (let gz = 0; gz < 8; gz++) {
      const cx = bx0 + gx * cell + randRange(-4, 4);
      const cz = bz0 + gz * cell + randRange(-4, 4);
      if (!inIsland(cx, cz, 30) || inRiver(cx, cz) || inCastle(cx, cz)) continue;
      const w = randRange(14, 22);
      const d = randRange(14, 22);
      const dcx = cx - 165;
      const dcz = cz + 15;
      const tower = Math.hypot(dcx, dcz) < 75 && rand() < 0.55;
      const hall = !tower && rand() < 0.45;
      const h = tower ? randRange(30, 52) : hall ? randRange(7, 11) : randRange(10, 26);
      cityBuildings.push({ x: cx, z: cz, w, d, h, tower, hall });
      if (hall) hallCenters.push({ x: cx, z: cz, w, d });
      if (!tower && !hall && rand() < 0.3) {
        cityBuildings.push({
          x: cx + randRange(-8, 8),
          z: cz + randRange(-8, 8),
          w: randRange(7, 11),
          d: randRange(7, 11),
          h: randRange(5, 12),
          tower: false,
          hall: false,
        });
      }
    }
  }
  const winMat = new THREE.MeshBasicMaterial({ color: 0xffd27a, toneMapped: false });
  disposables.push(winMat);
  // instanced window strips — one draw call for the whole district
  const winGeo = new THREE.BoxGeometry(1, 0.5, 0.12);
  const winPts: { x: number; y: number; z: number; w: number; ry: number }[] = [];
  const _mq = new THREE.Quaternion();
  const _me = new THREE.Euler();
  const _mv = new THREE.Vector3();
  const _ms = new THREE.Vector3();
  const _mm = new THREE.Matrix4();
  for (const bd of cityBuildings) {
    const gy = brH(bd.x, bd.z);
    const wallMat = bd.tower ? b.mats.darkMetal : rand() < 0.5 ? b.mats.panelDark : b.mats.panelLight;
    if (bd.hall) {
      // ENTERABLE HALL: 4 walls (door gap on the south/+z face) + walkable roof.
      // Interior floor is the terrain itself; a loot chest spawns inside.
      const t = 0.7;
      const doorW = 3.6;
      b.box(bd.w, bd.h, t, bd.x, gy + bd.h / 2, bd.z - bd.d / 2 + t / 2, wallMat, { rounded: 0.08 });
      b.box(t, bd.h, bd.d, bd.x - bd.w / 2 + t / 2, gy + bd.h / 2, bd.z, wallMat, { rounded: 0.08 });
      b.box(t, bd.h, bd.d, bd.x + bd.w / 2 - t / 2, gy + bd.h / 2, bd.z, wallMat, { rounded: 0.08 });
      const segW = (bd.w - doorW) / 2;
      b.box(segW, bd.h, t, bd.x - doorW / 2 - segW / 2, gy + bd.h / 2, bd.z + bd.d / 2 - t / 2, wallMat, { rounded: 0.08 });
      b.box(segW, bd.h, t, bd.x + doorW / 2 + segW / 2, gy + bd.h / 2, bd.z + bd.d / 2 - t / 2, wallMat, { rounded: 0.08 });
      // lintel above the door
      b.box(doorW + 0.4, bd.h - 3.4, t, bd.x, gy + 3.4 + (bd.h - 3.4) / 2, bd.z + bd.d / 2 - t / 2, wallMat, { rounded: 0.05 });
      // roof slab — climbable via the grind rail placed later
      b.box(bd.w + 0.7, 0.7, bd.d + 0.7, bd.x, gy + bd.h + 0.35, bd.z, b.mats.steel, { rounded: 0.1 });
      // interior light strip so the inside reads at a glance
      const inner = new THREE.Mesh(new THREE.BoxGeometry(bd.w * 0.5, 0.1, bd.d * 0.5), winMat);
      inner.position.set(bd.x, gy + bd.h - 0.4, bd.z);
      inner.userData.mbStatic = true;
      inner.castShadow = false;
      b.root.add(inner);
      continue;
    }
    b.box(bd.w, bd.h, bd.d, bd.x, gy + bd.h / 2, bd.z, wallMat, { rounded: 0.15, collide: true });
    b.box(bd.w + 0.5, 0.5, bd.d + 0.5, bd.x, gy + bd.h + 0.2, bd.z, b.mats.steel, { rounded: 0.08, collide: false });
    if (bd.tower) {
      b.cyl(0.12, 0.2, randRange(4, 9), bd.x + bd.w * 0.2, gy + bd.h + 3, bd.z - bd.d * 0.15, b.mats.steel, 6);
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 8), winMat);
      beacon.position.set(bd.x + bd.w * 0.2, gy + bd.h + randRange(6, 10), bd.z - bd.d * 0.15);
      beacon.userData.mbDynamic = true;
      b.root.add(beacon);
      // roof access rail — grind up onto the tower roof
      b.rail([bd.x + bd.w * 0.3, gy + 1.2, bd.z + bd.d / 2 + 6], [bd.x + bd.w * 0.3, gy + bd.h + 0.6, bd.z + bd.d * 0.3]);
    }
    // window strips (visual only) — collected for one instanced draw call
    const rows = Math.min(6, Math.max(2, Math.floor(bd.h / 5)));
    for (let r = 0; r < rows; r++) {
      if (rand() < 0.35) continue;
      const wy = gy + 2.6 + r * 4.4;
      if (wy > gy + bd.h - 1.6) break;
      const stripW = bd.w * randRange(0.4, 0.75);
      winPts.push({ x: bd.x + randRange(-bd.w * 0.12, bd.w * 0.12), y: wy, z: bd.z + bd.d / 2 + 0.09, w: stripW, ry: 0 });
      if (rand() < 0.5) winPts.push({ x: bd.x + randRange(-bd.w * 0.12, bd.w * 0.12), y: wy, z: bd.z - bd.d / 2 - 0.09, w: stripW, ry: Math.PI });
    }
    // street-level awning / crate clutter
    if (rand() < 0.6) {
      b.box(randRange(1.4, 2.6), randRange(0.8, 1.6), randRange(1.4, 2.6),
        bd.x + randRange(-bd.w * 0.4, bd.w * 0.4), gy + 0.6, bd.z + bd.d / 2 + randRange(2, 5),
        b.mats.hazard, { rounded: 0.08 });
    }
  }
  if (winPts.length) {
    const wins = new THREE.InstancedMesh(winGeo, winMat, winPts.length);
    winPts.forEach((p, i) => {
      _me.set(0, p.ry, 0);
      _mq.setFromEuler(_me);
      _mv.set(p.x, p.y, p.z);
      _ms.set(p.w, 1, 1);
      _mm.compose(_mv, _mq, _ms);
      wins.setMatrixAt(i, _mm);
    });
    wins.userData.mbStatic = true;
    wins.castShadow = false;
    b.root.add(wins);
  }
  // grind rails up to the biggest hall roofs
  for (const hc of hallCenters.slice(0, 6)) {
    const gy = brH(hc.x, hc.z);
    const bd = cityBuildings.find((c) => c.hall && Math.abs(c.x - hc.x) < 1 && Math.abs(c.z - hc.z) < 1);
    if (!bd) continue;
    b.rail([hc.x + hc.w * 0.25, gy + 1.2, hc.z + hc.d / 2 + 6], [hc.x + hc.w * 0.25, gy + bd.h + 0.7, hc.z + hc.d * 0.2]);
  }
  // a few destroyed/half buildings for cover variety
  for (let i = 0; i < 16; i++) {
    const x = randRange(45, 270);
    const z = randRange(-150, 165);
    if (!inIsland(x, z, 24) || inRiver(x, z)) continue;
    const gy = brH(x, z);
    const w = randRange(8, 14);
    const h = randRange(3, 8);
    b.box(w, h, randRange(8, 14), x, gy + h / 2, z, b.mats.panelDark, { rounded: 0.1, rotY: rand() * Math.PI, collide: true });
  }

  // ---- WILDERNESS: forests, rocks, cliffs -----------------------------------
  const treeTrunkGeo = new THREE.CylinderGeometry(0.28, 0.42, 3.4, 7);
  const treeTopGeo = new THREE.ConeGeometry(2.1, 5.4, 8);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5a4028, roughness: 1 });
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x2e6b34, roughness: 0.9, flatShading: true });
  const leafMat2 = new THREE.MeshStandardMaterial({ color: 0x3f8a44, roughness: 0.9, flatShading: true });
  disposables.push(trunkMat, leafMat, leafMat2);
  const treePts: { x: number; y: number; z: number; s: number; m: THREE.Material }[] = [];
  let guard = 0;
  while (treePts.length < 520 && guard++ < 6000) {
    const x = randRange(-BR_R + 18, BR_R - 18);
    const z = randRange(-BR_R + 18, BR_R - 18);
    if (!inIsland(x, z, 16)) continue;
    if (inCity(x, z) || inFlat(x, z) || inRiver(x, z) || inCastle(x, z)) continue;
    const h = brH(x, z);
    if (h < -2) continue;
    treePts.push({ x, y: h, z, s: randRange(0.8, 1.9), m: rand() < 0.5 ? leafMat : leafMat2 });
    // trunk collider (thin)
    b.staticCyl(x, h + 1.7 * 1.0, z, 1.7, 0.42);
  }
  // instanced trees
  const trunks = new THREE.InstancedMesh(treeTrunkGeo, trunkMat, treePts.length);
  const tops = new THREE.InstancedMesh(treeTopGeo, leafMat, treePts.length);
  const _m = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _e = new THREE.Euler();
  const _s = new THREE.Vector3();
  const _p = new THREE.Vector3();
  const _c = new THREE.Color();
  treePts.forEach((t, i) => {
    _e.set(0, rand() * Math.PI * 2, 0);
    _q.setFromEuler(_e);
    _s.setScalar(t.s);
    _p.set(t.x, t.y + 1.7 * t.s, t.z);
    _m.compose(_p, _q, _s);
    trunks.setMatrixAt(i, _m);
    _p.set(t.x, t.y + (3.4 + 2.2) * t.s, t.z);
    _m.compose(_p, _q, _s);
    tops.setMatrixAt(i, _m);
    tops.setColorAt(i, _c.set(t.m === leafMat ? 0x2e6b34 : 0x3f8a44).offsetHSL(0, 0, (rand() - 0.5) * 0.08));
  });
  trunks.castShadow = tops.castShadow = true;
  trunks.receiveShadow = tops.receiveShadow = true;
  trunks.userData.mbDynamic = true;
  tops.userData.mbDynamic = true;
  b.root.add(trunks, tops);

  // rocks / boulders
  const rockGeo = new THREE.DodecahedronGeometry(1, 0);
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x77777f, roughness: 0.95, flatShading: true });
  disposables.push(rockMat);
  const rockPts: { x: number; y: number; z: number; s: number }[] = [];
  guard = 0;
  while (rockPts.length < 170 && guard++ < 2400) {
    const x = randRange(-BR_R + 14, BR_R - 14);
    const z = randRange(-BR_R + 14, BR_R - 14);
    if (!inIsland(x, z, 12)) continue;
    if (Math.hypot(x - 165, z + 15) < 60 || inFlat(x, z) || inRiver(x, z)) continue;
    const h = brH(x, z);
    if (h < -2.5) continue;
    rockPts.push({ x, y: h, z, s: randRange(0.7, 3.4) });
    b.staticBox(x, h + 0.5, z, 1.1 * rockPts[rockPts.length - 1].s * 0.5 + 0.4, 0.8, 1.1 * rockPts[rockPts.length - 1].s * 0.5 + 0.4);
  }
  const rocks = new THREE.InstancedMesh(rockGeo, rockMat, rockPts.length);
  rockPts.forEach((t, i) => {
    _e.set(rand() * 0.6, rand() * Math.PI * 2, rand() * 0.6);
    _q.setFromEuler(_e);
    _s.set(t.s, t.s * randRange(0.6, 1), t.s);
    _p.set(t.x, t.y + t.s * 0.25, t.z);
    _m.compose(_p, _q, _s);
    rocks.setMatrixAt(i, _m);
    _c.setHSL(0.6, 0.04, 0.42 + rand() * 0.18);
    rocks.setColorAt(i, _c);
  });
  rocks.castShadow = rocks.receiveShadow = true;
  rocks.userData.mbDynamic = true;
  b.root.add(rocks);

  // ---- LOOT CHESTS -----------------------------------------------------------
  const chestSpots: [number, number, number][] = [];
  // guaranteed chest inside every enterable hall
  for (const hc of hallCenters) {
    const gy = brH(hc.x, hc.z);
    chestSpots.push([hc.x, gy, hc.z]);
  }
  // castle + plaza chests
  chestSpots.push([BR_CASTLE.x, brH(BR_CASTLE.x, BR_CASTLE.z), BR_CASTLE.z]);
  chestSpots.push([BR_CASTLE.x + 14, brH(BR_CASTLE.x + 14, BR_CASTLE.z + 10), BR_CASTLE.z + 10]);
  chestSpots.push([BR_PLAZA.x + 8, brH(BR_PLAZA.x + 8, BR_PLAZA.z - 6), BR_PLAZA.z - 6]);
  guard = 0;
  const wantChests = 84;
  while (chestSpots.length < wantChests && guard++ < 6000) {
    let x: number, z: number;
    if (rand() < 0.55) {
      x = randRange(40, 265);
      z = randRange(-155, 165);
      if (!inIsland(x, z, 18)) continue;
    } else {
      x = randRange(-BR_R + 18, BR_R - 18);
      z = randRange(-BR_R + 18, BR_R - 18);
      if (!inIsland(x, z, 16)) continue;
      if (inFlat(x, z) || inRiver(x, z)) continue;
    }
    const h = brH(x, z);
    if (h < -2) continue;
    if (chestSpots.some((c) => Math.hypot(c[0] - x, c[2] - z) < 7)) continue;
    chestSpots.push([x, h, z]);
  }
  // instanced chest: body + lid + glow core (opened → scaled to 0 by the mode)
  const chestGroup = new THREE.Group();
  chestGroup.name = 'brChests';
  const bodyGeo = new THREE.BoxGeometry(1.1, 0.7, 0.75);
  const lidGeo = new THREE.BoxGeometry(1.14, 0.3, 0.78);
  const glowGeo = new THREE.OctahedronGeometry(0.3, 0);
  const chestBodyMat = new THREE.MeshStandardMaterial({ color: 0x6a4a20, metalness: 0.55, roughness: 0.5, emissive: 0xff9a2e, emissiveIntensity: 0.22 });
  const chestLidMat = new THREE.MeshStandardMaterial({ color: 0x8a5a28, metalness: 0.6, roughness: 0.45, emissive: 0xff9a2e, emissiveIntensity: 0.3 });
  const chestGlowMat = new THREE.MeshBasicMaterial({ color: 0xffd27a, toneMapped: false });
  disposables.push(chestBodyMat, chestLidMat, chestGlowMat);
  const nCh = chestSpots.length;
  const chestBody = new THREE.InstancedMesh(bodyGeo, chestBodyMat, nCh);
  const chestLid = new THREE.InstancedMesh(lidGeo, chestLidMat, nCh);
  const chestGlow = new THREE.InstancedMesh(glowGeo, chestGlowMat, nCh);
  chestSpots.forEach((c, i) => {
    _e.set(0, rand() * Math.PI * 2, 0);
    _q.setFromEuler(_e);
    _s.setScalar(1);
    _p.set(c[0], c[1] + 0.42, c[2]);
    _m.compose(_p, _q, _s);
    chestBody.setMatrixAt(i, _m);
    _p.set(c[0], c[1] + 0.92, c[2]);
    _m.compose(_p, _q, _s);
    chestLid.setMatrixAt(i, _m);
    _p.set(c[0], c[1] + 1.5 + Math.sin(i) * 0.15, c[2]);
    _s.setScalar(1);
    _m.compose(_p, _q, _s);
    chestGlow.setMatrixAt(i, _m);
  });
  chestBody.castShadow = chestLid.castShadow = true;
  chestBody.receiveShadow = true;
  chestBody.userData.mbDynamic = true;
  chestLid.userData.mbDynamic = true;
  chestGlow.userData.mbDynamic = true;
  chestGroup.add(chestBody, chestLid, chestGlow);
  chestGroup.userData.brChests = { body: chestBody, lid: chestLid, glow: chestGlow, count: nCh };
  b.root.add(chestGroup);
  b.result.chests = chestSpots.map((c) => [c[0], c[1] + 0.6, c[2]] as [number, number, number]);
  for (const c of chestSpots) b.spawn(c[0], c[1] + 0.1, c[2], rand() * Math.PI * 2, 'any');

  // ---- RESOURCE SHARDS (magnet-gathered building materials) ------------------
  const shardSpots: [number, number, number][] = [];
  guard = 0;
  const wantShards = 280;
  while (shardSpots.length < wantShards && guard++ < 9000) {
    const x = randRange(-BR_R + 12, BR_R - 12);
    const z = randRange(-BR_R + 12, BR_R - 12);
    if (!inIsland(x, z, 12) || inRiver(x, z)) continue;
    const h = brH(x, z);
    if (h < -2) continue;
    shardSpots.push([x, h + randRange(0.7, 1.6), z]);
  }
  const shardGeo = new THREE.OctahedronGeometry(0.32, 0);
  const shardMat = new THREE.MeshStandardMaterial({ color: 0x9be8ff, emissive: 0x2fb8e8, emissiveIntensity: 0.9, metalness: 0.4, roughness: 0.3, toneMapped: false });
  disposables.push(shardMat);
  const shards = new THREE.InstancedMesh(shardGeo, shardMat, shardSpots.length);
  shardSpots.forEach((s, i) => {
    _e.set(rand() * 0.8, rand() * Math.PI * 2, rand() * 0.8);
    _q.setFromEuler(_e);
    _s.setScalar(randRange(0.7, 1.3));
    _p.set(s[0], s[1], s[2]);
    _m.compose(_p, _q, _s);
    shards.setMatrixAt(i, _m);
  });
  shards.userData.mbDynamic = true;
  const shardGroup = new THREE.Group();
  shardGroup.name = 'brShards';
  shardGroup.add(shards);
  shardGroup.userData.brShards = { mesh: shards, count: shardSpots.length };
  b.root.add(shardGroup);
  b.result.magnetSpecs.push(
    ...shardSpots.slice(0, 60).map((s) => ({
      type: 'debris' as const,
      weight: 'light' as const,
      position: s,
      half: [0.3, 0.3, 0.3] as [number, number, number],
      fixed: true,
      color: 0x9be8ff,
      label: 'RESOURCE',
    })),
  );

  // ---- MAGNET CRATES (physics toys) ------------------------------------------
  const crateSpots: [number, number, number][] = [];
  guard = 0;
  while (crateSpots.length < 48 && guard++ < 3000) {
    const x = randRange(-BR_R + 18, BR_R - 18);
    const z = randRange(-BR_R + 18, BR_R - 18);
    if (!inIsland(x, z, 16)) continue;
    const h = brH(x, z);
    if (h < -2 || inCity(x, z) || inFlat(x, z) || inRiver(x, z)) continue;
    crateSpots.push([x, h + 0.8, z]);
  }
  for (const c of crateSpots) {
    b.mag({
      type: 'crate',
      weight: rand() < 0.7 ? 'light' : 'medium',
      position: c,
      half: [0.7, 0.7, 0.7],
      fixed: false,
      color: rand() < 0.5 ? 0x9be8ff : 0xffa42e,
      label: 'SUPPLY CRATE',
    });
  }

  // ---- DROP POINTS + SKY BUNDLE RAILS ----------------------------------------
  // The rail bundle hangs DIRECTLY ABOVE the island centre. All descent lines
  // share the same sky anchor, so the squad falls as one vertical trunk and
  // only fans out horizontally during the last stretch (see ModeLogic update).
  const dropPts: { pos: [number, number, number]; a: [number, number, number]; b: [number, number, number] }[] = [];
  const bundle = { x: BR_PLAZA.x, y: 195, z: BR_PLAZA.z };
  guard = 0;
  const minSep = 15;
  const edgeBand = (t: number): [number, number] => {
    // polar point on the island disc (t in [0,1] → rim→inner ring)
    const a = rand() * Math.PI * 2;
    const r = BR_R * (0.58 + 0.4 * t) * randRange(0.94, 1.02);
    return [Math.cos(a) * r, Math.sin(a) * r];
  };
  while (dropPts.length < dropCount && guard++ < dropCount * 80) {
    let x: number, z: number;
    if (rand() < 0.72) {
      // edge-biased: most drops hug the coastline / district edges
      [x, z] = edgeBand(rand());
    } else {
      const a = rand() * Math.PI * 2;
      const r = Math.sqrt(rand()) * (BR_R - 45);
      x = Math.cos(a) * r;
      z = Math.sin(a) * r;
    }
    if (!inIsland(x, z, 12) || inRiver(x, z)) continue;
    const h = brH(x, z);
    if (h < -2) continue;
    if (inCastle(x, z) && rand() < 0.6) continue; // castle gets fewer spawn points
    if (dropPts.some((d) => Math.hypot(d.pos[0] - x, d.pos[2] - z) < minSep)) continue;
    // sky end: every rail shares the SAME bundle anchor (±3 jitter) so the
    // lines visually merge into one trunk high above the arena centre
    const a: [number, number, number] = [
      bundle.x + randRange(-3, 3),
      bundle.y + randRange(-2, 4),
      bundle.z + randRange(-3, 3),
    ];
    dropPts.push({ pos: [x, h + 0.15, z], a, b: [x, h + 0.4, z] });
  }
  // merged rail visuals: one draw call for cores, one for halos
  const railCoreGeos: THREE.BufferGeometry[] = [];
  const railHaloGeos: THREE.BufferGeometry[] = [];
  const UP = new THREE.Vector3(0, 1, 0);
  const va = new THREE.Vector3();
  const vb = new THREE.Vector3();
  for (const d of dropPts) {
    va.set(d.a[0], d.a[1], d.a[2]);
    vb.set(d.b[0], d.b[1] + 30, d.b[2]); // rails visibly overshoot the ground then players drop off
    const len = va.distanceTo(vb);
    const mid = va.clone().add(vb).multiplyScalar(0.5);
    const dir = vb.clone().sub(va).normalize();
    const core = new THREE.CylinderGeometry(0.07, 0.07, len, 6);
    core.translate(0, len / 2, 0);
    const q = new THREE.Quaternion().setFromUnitVectors(UP, dir);
    const m = new THREE.Matrix4().compose(mid.clone().sub(dir.clone().multiplyScalar(len / 2)), q, new THREE.Vector3(1, 1, 1));
    core.applyMatrix4(m);
    railCoreGeos.push(core);
    const halo = new THREE.CylinderGeometry(0.16, 0.16, len, 6, 1, true);
    halo.translate(0, len / 2, 0);
    halo.applyMatrix4(m);
    railHaloGeos.push(halo);
  }
  const mergedCore = mergeGeometries(railCoreGeos, false);
  const mergedHalo = mergeGeometries(railHaloGeos, false);
  for (const g of railCoreGeos) g.dispose();
  for (const g of railHaloGeos) g.dispose();
  if (mergedCore && mergedHalo) {
    const coreMesh = new THREE.Mesh(mergedCore, b.mats.accent);
    coreMesh.userData.mbStatic = true;
    b.root.add(coreMesh);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0x2fe6ff, transparent: true, opacity: 0.14, blending: THREE.AdditiveBlending,
      depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
    });
    disposables.push(haloMat);
    const haloMesh = new THREE.Mesh(mergedHalo, haloMat);
    haloMesh.userData.mbStatic = true;
    b.root.add(haloMesh);
  } else {
    mergedCore?.dispose();
    mergedHalo?.dispose();
  }

  // the shared descent TRUNK: a thick glowing column under the bundle so the
  // bundled phase reads as one mass dropping vertically before it fans out
  {
    const trunkMat = new THREE.MeshBasicMaterial({ color: 0x2fe6ff, transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    disposables.push(trunkMat);
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 4.5, bundle.y - 30, 20, 1, true), trunkMat);
    trunk.position.set(bundle.x, (bundle.y + 30) / 2, bundle.z);
    trunk.userData.mbStatic = true;
    b.root.add(trunk);
    const trunkCore = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 1.0, bundle.y - 30, 10, 1, true), b.mats.accent);
    trunkCore.position.copy(trunk.position);
    trunkCore.userData.mbStatic = true;
    b.root.add(trunkCore);
  }

  // sky bundle anchor: glowing platform + slowly rotating rings at the rail origin
  const anchor = new THREE.Group();
  anchor.position.set(bundle.x, bundle.y, bundle.z);
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(9, 11, 1.6, 24), b.mats.darkMetal);
  disc.position.y = -2;
  anchor.add(disc);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x2fe6ff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
  disposables.push(ringMat);
  const ring1 = new THREE.Mesh(new THREE.TorusGeometry(10, 0.35, 8, 48), ringMat);
  ring1.rotation.x = Math.PI / 2;
  anchor.add(ring1);
  const ring2 = new THREE.Mesh(new THREE.TorusGeometry(6.5, 0.22, 8, 40), ringMat);
  ring2.rotation.x = Math.PI / 2;
  ring2.position.y = -4;
  anchor.add(ring2);
  const beamMat = new THREE.MeshBasicMaterial({ color: 0x2fe6ff, transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  disposables.push(beamMat);
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 4.5, 60, 16, 1, true), beamMat);
  beam.position.y = -30;
  anchor.add(beam);
  anchor.userData.mbDynamic = true;
  b.root.add(anchor);
  const prevUpdate = b.result.update;
  b.result.update = (dt, elapsed) => {
    prevUpdate?.(dt, elapsed);
    ring1.rotation.z = elapsed * 0.35;
    ring2.rotation.z = -elapsed * 0.5;
    beam.rotation.y = elapsed * 0.2;
    ringMat.opacity = 0.4 + Math.sin(elapsed * 2.2) * 0.15;
  };

  // =========================================================================
  // STRUCTURES — central plaza, two home bases with sniper nests, extra walls
  // =========================================================================

  // ---- ZERO CORE: central plaza so mid-map drops never land in the open ------
  {
    const gy = brH(0, 0);
    // plaza disc
    b.disc(44, 0, gy + 0.22, 0, 0.5, b.mats.panelDark, 56);
    b.disc(34, 0, gy + 0.3, 0, 0.4, b.mats.panel, 48);
    // glowing rim ring
    const rim = new THREE.Mesh(new THREE.TorusGeometry(40, 0.5, 8, 64), b.mats.accent);
    rim.rotation.x = Math.PI / 2;
    rim.position.set(0, gy + 0.35, 0);
    rim.userData.mbStatic = true;
    b.root.add(rim);
    // central spire — landmark you can climb partway via ledges
    b.box(6, 26, 6, 0, gy + 13, 0, b.mats.darkMetal, { rounded: 0.2, collide: true });
    b.box(8.5, 1.2, 8.5, 0, gy + 8, 0, b.mats.steel, { rounded: 0.1, collide: false });
    b.box(7.5, 1.2, 7.5, 0, gy + 16, 0, b.mats.steel, { rounded: 0.1, collide: false });
    const spireGlow = new THREE.Mesh(new THREE.OctahedronGeometry(1.4, 0), winMat);
    spireGlow.position.set(0, gy + 28.5, 0);
    spireGlow.userData.mbDynamic = true;
    b.root.add(spireGlow);
    // ring of low walls with 4 gate gaps (N/E/S/W) — cover, not a prison
    const segs = 14;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      // leave gates at N(−z), S(+z), E(+x), W(−x)
      const deg = ((a * 180) / Math.PI + 360) % 360;
      if (Math.min(Math.abs(deg - 0), Math.abs(deg - 90), Math.abs(deg - 180), Math.abs(deg - 270)) < 16) continue;
      const wx = Math.cos(a) * 38;
      const wz = Math.sin(a) * 38;
      b.box(9.5, 3.2, 1.4, wx, gy + 1.6, wz, i % 3 === 0 ? b.mats.panelDark : b.mats.panel, { rotY: -a + Math.PI / 2, rounded: 0.08 });
    }
    // scattered cover crates on the plaza
    for (let i = 0; i < 10; i++) {
      const a = rand() * Math.PI * 2;
      const r = randRange(8, 32);
      b.box(randRange(1.6, 3), randRange(1.2, 2.4), randRange(1.6, 3),
        Math.cos(a) * r, gy + 0.8, Math.sin(a) * r,
        rand() < 0.5 ? b.mats.hazard : b.mats.steel, { rotY: rand() * Math.PI, rounded: 0.08 });
    }
  }

  // ---- IRONHAVEN CASTLE: walled keep on the west hill ------------------------
  // Curtain wall ring with a gate facing the plaza, four corner towers, a tall
  // keep you can climb via grind rails, and a courtyard full of cover.
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x7a7468, roughness: 0.92, metalness: 0.05 });
  disposables.push(stoneMat);
  {
    const cx = BR_CASTLE.x;
    const cz = BR_CASTLE.z;
    const gy = brH(cx, cz);
    const wallR = 36;
    const gateDeg = 52; // gate faces toward the plaza (east-south-east)
    // curtain wall segments
    const segs = 18;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const deg = ((a * 180) / Math.PI + 360) % 360;
      if (Math.abs(deg - gateDeg) < 14 || Math.abs(deg - gateDeg + 360) < 14) continue;
      const wx = cx + Math.cos(a) * wallR;
      const wz = cz + Math.sin(a) * wallR;
      const wy = brH(wx, wz);
      b.box(13.5, 7.5, 2.2, wx, wy + 3.4, wz, i % 3 === 0 ? stoneMat : b.mats.panelDark, { rotY: -a + Math.PI / 2, rounded: 0.08 });
      // crenellation caps
      if (i % 2 === 0) b.box(4, 1.4, 2.4, wx, wy + 7.6, wz, b.mats.panel, { rotY: -a + Math.PI / 2, rounded: 0.05, collide: false });
    }
    // corner towers
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const tx = cx + Math.cos(a) * wallR;
      const tz = cz + Math.sin(a) * wallR;
      const ty = brH(tx, tz);
      b.cyl(4.6, 5.4, 15, tx, ty + 7, tz, b.mats.darkMetal, 8);
      b.cyl(5.4, 5.4, 1.6, tx, ty + 15, tz, b.mats.steel, 8);
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.55, 10, 10), winMat);
      beacon.position.set(tx, ty + 16.8, tz);
      beacon.userData.mbDynamic = true;
      b.root.add(beacon);
    }
    // the KEEP — tall central tower, enterable at ground level via arched door
    const keepW = 20;
    const keepD = 20;
    const keepH = 30;
    const t = 1.1;
    const doorW = 4;
    // walls with door gap on the plaza-facing (+x-ish) side
    b.box(keepW, keepH, t, cx, gy + keepH / 2, cz - keepD / 2 + t / 2, stoneMat, { rounded: 0.1 });
    b.box(t, keepH, keepD, cx - keepW / 2 + t / 2, gy + keepH / 2, cz, stoneMat, { rounded: 0.1 });
    b.box(t, keepH, keepD, cx + keepW / 2 - t / 2, gy + keepH / 2, cz, stoneMat, { rounded: 0.1 });
    const segW = (keepD - doorW) / 2;
    b.box(t, keepH, segW, cx + keepW / 2 - t / 2, gy + keepH / 2, cz - doorW / 2 - segW / 2, stoneMat, { rounded: 0.1 });
    b.box(t, keepH, segW, cx + keepW / 2 - t / 2, gy + keepH / 2, cz + doorW / 2 + segW / 2, stoneMat, { rounded: 0.1 });
    // lintel over keep door
    b.box(t, keepH - 4, doorW + 0.4, cx + keepW / 2 - t / 2, gy + 4 + (keepH - 4) / 2, cz, stoneMat, { rounded: 0.08 });
    // keep roof + battlements
    b.box(keepW + 1.4, 1.2, keepD + 1.4, cx, gy + keepH + 0.6, cz, b.mats.steel, { rounded: 0.12 });
    for (let i = 0; i < 6; i++) {
      b.box(2.2, 1.6, 1.2, cx - keepW / 2 + 2 + i * ((keepW - 4) / 5), gy + keepH + 1.8, cz + keepD / 2 + 0.4, b.mats.panel, { collide: false });
      b.box(2.2, 1.6, 1.2, cx - keepW / 2 + 2 + i * ((keepW - 4) / 5), gy + keepH + 1.8, cz - keepD / 2 - 0.4, b.mats.panel, { collide: false });
    }
    // flag spire on the keep roof
    b.cyl(0.14, 0.2, 9, cx, gy + keepH + 5, cz, b.mats.steel, 6);
    const cFlag = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.1, 0.16), b.mats.accent);
    cFlag.position.set(cx + 1.8, gy + keepH + 8, cz);
    cFlag.userData.mbStatic = true;
    b.root.add(cFlag);
    // courtyard clutter: well + supply crates + banners
    b.cyl(2.2, 2.6, 1.4, cx - 10, gy + 0.7, cz + 8, stoneMat, 10);
    b.pillar(cx - 10, cz + 8, gy + 1.4, 4.5, 0.35, b.mats.steel, true);
    for (let i = 0; i < 8; i++) {
      const a = rand() * Math.PI * 2;
      const rr = randRange(6, 26);
      const px = cx + Math.cos(a) * rr;
      const pz = cz + Math.sin(a) * rr;
      if (Math.hypot(px - cx, pz - cz) < 12) continue;
      const py = brH(px, pz);
      b.box(randRange(1.5, 2.6), randRange(1, 2), randRange(1.5, 2.6),
        px, py + 0.7, pz, rand() < 0.5 ? b.mats.hazard : b.mats.steel, { rotY: rand() * Math.PI, rounded: 0.08 });
    }
    // grind rails: courtyard → keep roof, and wall-walk access
    b.rail([cx + keepW / 2 + 10, gy + 1.4, cz + 4], [cx + keepW / 2 - 2, gy + keepH + 1.4, cz + 2]);
    b.rail([cx - wallR - 8, gy + 1.4, cz - wallR * 0.4], [cx - wallR + 1, gy + 9.5, cz - wallR * 0.35]);
    // castle spawn pads (visual anchors)
    b.spawn(cx, gy + 0.4, cz + wallR - 6, Math.atan2(-(cx), -(cz)), 0);
    b.spawn(cx + 8, gy + 0.4, cz + wallR - 12, 0, 0);
    b.spawn(cx - 8, gy + 0.4, cz + wallR - 12, 0, 0);
  }

  // ---- EXTRA COVER WALLS: blast walls & ruins scattered through the field -----
  for (let i = 0; i < 90; i++) {
    const x = randRange(-BR_R + 22, BR_R - 22);
    const z = randRange(-BR_R + 22, BR_R - 22);
    if (!inIsland(x, z, 18)) continue;
    if (inCity(x, z) || inRiver(x, z) || inCastle(x, z)) continue;
    if (Math.hypot(x, z) < 56) continue; // plaza handles centre
    const gy = brH(x, z);
    if (gy < -2) continue;
    const len = randRange(6, 14);
    const h = randRange(2.6, 4.2);
    const rot = rand() * Math.PI;
    b.box(len, h, randRange(0.8, 1.4), x, gy + h / 2, z,
      rand() < 0.6 ? b.mats.panelDark : b.mats.panel, { rotY: rot, rounded: 0.06 });
    // rubble chunks at the base
    if (rand() < 0.5) {
      b.box(randRange(1, 2.4), randRange(0.6, 1.4), randRange(1, 2.4),
        x + randRange(-3, 3), gy + 0.4, z + randRange(-3, 3), b.mats.steel, { rotY: rand() * Math.PI, rounded: 0.05 });
    }
  }

  b.result.dropPoints = dropPts;
};

// ===========================================================================

// ---------------------------------------------------------------------------
// CITYCORE — the walkable home city (mode 'city', map 'citycore').
// Every system lives inside one district: shops, the online lobby, ZERO
// CURRENT ops, the WILDSHIFT gate, a training wing and the style studio.
// Terminal positions come from shared/city.ts so CityHubMode and the
// visuals always agree.
// ---------------------------------------------------------------------------

const CITY_WALL_H = 5;

interface CityDoorOut {
  x: number;
  z: number;
  nx: number;
  nz: number;
}

/**
 * Axis-aligned city block: interior floor pad, four walls with a centred door
 * gap on `door`, lintel, corner pillars, roof rim and a lit entrance sign.
 * `door` names the wall facing the plaza ('N' = -z, 'S' = +z, 'E' = +x, 'W' = -x).
 */
const cityBlock = (
  b: MapBuilder,
  cx: number,
  cz: number,
  w: number,
  d: number,
  door: 'N' | 'S' | 'E' | 'W',
  label: string,
  jp: string,
  trim: number,
  disposables: (THREE.Material | THREE.Texture)[],
): CityDoorOut => {
  const m = b.mats;
  const t = 0.55;
  const h = CITY_WALL_H;
  const hw = w / 2;
  const hd = d / 2;
  const doorW = 3.4;
  const doorH = 3.1;

  // interior floor pad (visual only — the city ground collider is underneath)
  b.box(w - t * 2, 0.14, d - t * 2, cx, 0.07, cz, m.panelLight, { collide: false, cast: false, rounded: 0.06 });

  const segX = (z: number, x0: number, x1: number, y0: number, y1: number): void => {
    const len = x1 - x0;
    if (len <= 0.05) return;
    b.box(len, y1 - y0, t, (x0 + x1) / 2, (y0 + y1) / 2, z, m.panelDark, { rounded: 0.04 });
  };
  const segZ = (x: number, z0: number, z1: number, y0: number, y1: number): void => {
    const len = z1 - z0;
    if (len <= 0.05) return;
    b.box(t, y1 - y0, len, x, (y0 + y1) / 2, (z0 + z1) / 2, m.panelDark, { rounded: 0.04 });
  };

  // N/S walls run along X (fixed z); E/W walls run along Z (fixed x).
  const doorC = door === 'N' || door === 'S' ? cx : cz;
  const g0 = doorC - doorW / 2;
  const g1 = doorC + doorW / 2;
  if (door === 'N' || door === 'S') {
    const zN = cz - hd;
    const zS = cz + hd;
    for (const [z, isDoor] of [[zN, door === 'N'], [zS, door === 'S']] as const) {
      if (!isDoor) {
        segX(z, cx - hw, cx + hw, 0, h);
        continue;
      }
      segX(z, cx - hw, g0, 0, h);
      segX(z, g1, cx + hw, 0, h);
      segX(z, g0, g1, doorH, h);
    }
  } else {
    const xE = cx + hw;
    const xW = cx - hw;
    for (const [x, isDoor] of [[xE, door === 'E'], [xW, door === 'W']] as const) {
      if (!isDoor) {
        segZ(x, cz - hd, cz + hd, 0, h);
        continue;
      }
      segZ(x, cz - hd, g0, 0, h);
      segZ(x, g1, cz + hd, 0, h);
      segZ(x, g0, g1, doorH, h);
    }
  }

  // corner pillars + roof rim
  for (const [px, pz] of [
    [cx - hw + t / 2, cz - hd + t / 2],
    [cx + hw - t / 2, cz - hd + t / 2],
    [cx - hw + t / 2, cz + hd - t / 2],
    [cx + hw - t / 2, cz + hd - t / 2],
  ] as const) {
    b.box(0.8, h, 0.8, px, h / 2, pz, m.steel, { rounded: 0.06 });
  }
  const rimMat = new THREE.MeshBasicMaterial({ color: trim, toneMapped: false });
  disposables.push(rimMat);
  const rim = (w2: number, d2: number, x: number, z: number): void => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w2, 0.16, d2), rimMat);
    mesh.position.set(x, h + 0.08, z);
    b.root.add(mesh);
  };
  rim(w + 0.7, 0.35, cx, cz - hd);
  rim(w + 0.7, 0.35, cx, cz + hd);
  rim(0.35, d + 0.7, cx - hw, cz);
  rim(0.35, d + 0.7, cx + hw, cz);

  // ---- architectural dressing -------------------------------------------------
  // plinth skirt + crown cornice (visual only — the wall colliders stay authoritative)
  b.box(w + 1.4, 0.55, d + 1.4, cx, 0.275, cz, m.darkMetal, { collide: false, cast: false, rounded: 0.05 });
  b.box(w + 0.55, 0.32, d + 0.55, cx, h + 0.4, cz, m.panelLight, { collide: false, cast: false, rounded: 0.04 });
  // rooftop plant boxes for silhouette variety
  b.box(2.2, 0.9, 1.6, cx - hw * 0.45, h + 0.75, cz - hd * 0.3, m.panelDark, { collide: false, rounded: 0.06 });
  b.box(1.4, 0.6, 1.2, cx + hw * 0.4, h + 0.6, cz + hd * 0.35, m.steel, { collide: false, rounded: 0.05 });
  // roof antenna with glowing tip on the SE corner — skyline accent
  {
    const ant = dkAntenna(m.steel, rimMat, 2.4, 0.012, cx + hw * 0.55, h + 0.4, cz + hd * 0.45);
    b.root.add(ant);
    const ant2 = dkAntenna(m.darkMetal, rimMat, 1.5, 0.009, cx - hw * 0.5, h + 0.4, cz - hd * 0.35);
    b.root.add(ant2);
  }

  // ---- DetailKit facade hardware ---------------------------------------------
  // horizontal wall seams at two heights; the door bay is skipped on the
  // lower seam so nothing floats inside the doorway
  const seamMat = m.darkMetal;
  const off0 = t / 2 + 0.02;
  const seamH = (len: number, x: number, y: number, z: number, rotY = 0): void => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(len, 0.05, 0.03), seamMat);
    mesh.position.set(x, y, z);
    if (rotY) mesh.rotation.y = rotY;
    mesh.userData.mbStatic = true;
    mesh.castShadow = false;
    b.root.add(mesh);
  };
  const seamRun = (horizontal: boolean, fixed: number, y: number, faceSign: number): void => {
    // faceSign: +1 means the wall's outward face points along +axis
    const pos = fixed + faceSign * off0;
    const put = (len: number, c: number, c2: number): void => {
      if (len < 0.3) return;
      if (horizontal) seamH(len, (c + c2) / 2, y, pos);
      else seamH(len, pos, y, (c + c2) / 2, Math.PI / 2);
    };
    if (horizontal) {
      // wall runs along X at fixed z
      const doorOnWall = (door === 'N' && fixed < cz) || (door === 'S' && fixed > cz);
      if (doorOnWall && y < doorH + 0.4) {
        put(g0 - 0.3 - (cx - hw), cx - hw, g0 - 0.3);
        put(cx + hw - (g1 + 0.3), g1 + 0.3, cx + hw);
      } else {
        put((cx + hw) - (cx - hw) - 0.6, cx - hw + 0.3, cx + hw - 0.3);
      }
    } else {
      const doorOnWall = (door === 'W' && fixed < cx) || (door === 'E' && fixed > cx);
      if (doorOnWall && y < doorH + 0.4) {
        put(g0 - 0.3 - (cz - hd), cz - hd, g0 - 0.3);
        put(cz + hd - (g1 + 0.3), g1 + 0.3, cz + hd);
      } else {
        put((cz + hd) - (cz - hd) - 0.6, cz - hd + 0.3, cz + hd - 0.3);
      }
    }
  };
  // N/S walls (run along X): faces point ±z
  seamRun(true, cz - hd, 1.45, -1);
  seamRun(true, cz + hd, 1.45, 1);
  seamRun(true, cz - hd, 4.45, -1);
  seamRun(true, cz + hd, 4.45, 1);
  // E/W walls (run along Z): faces point ±x — rotate seam strips to lie along Z
  seamRun(false, cx - hw, 1.45, -1);
  seamRun(false, cx + hw, 1.45, 1);
  seamRun(false, cx - hw, 4.45, -1);
  seamRun(false, cx + hw, 4.45, 1);

  // doorway AC vent beside the entrance + small status light
  {
    const horizontal = door === 'N' || door === 'S';
    const wallFixed = horizontal ? (door === 'N' ? cz - hd : cz + hd) : (door === 'E' ? cx + hw : cx - hw);
    const faceSign = horizontal ? (door === 'N' ? -1 : 1) : (door === 'E' ? 1 : -1);
    const beside = doorC + (door === 'N' || door === 'S' ? doorW / 2 + 1.6 : doorW / 2 + 1.6);
    const vent = dkVent(m.panelDark, m.darkMetal, 0.95, 0.62, 4);
    if (horizontal) {
      vent.position.set(beside, 1.7, wallFixed + faceSign * off0);
      if (faceSign < 0) vent.rotation.y = Math.PI;
    } else {
      vent.position.set(wallFixed + faceSign * off0, 1.7, beside);
      vent.rotation.y = faceSign > 0 ? Math.PI / 2 : -Math.PI / 2;
    }
    b.root.add(vent);
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 5), rimMat);
    led.position.set(
      horizontal ? beside - 0.7 : wallFixed + faceSign * (off0 + 0.05),
      2.25,
      horizontal ? wallFixed + faceSign * (off0 + 0.05) : beside - 0.7,
    );
    b.root.add(led);
  }

  // window bands: emissive panes on every wall face, skipping the door bay.
  // Two rows on tall walls; the door wall keeps windows only beside the gap.
  const winMat = new THREE.MeshBasicMaterial({
    color: 0xcfeaff, transparent: true, opacity: 0.5, toneMapped: false,
    side: THREE.DoubleSide,
  });
  disposables.push(winMat);
  const off = t / 2 + 0.04;
  const winZ = (z: number, x: number, y: number): void => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.05, 0.07), winMat);
    mesh.position.set(x, y, z);
    b.root.add(mesh);
  };
  const winX = (x: number, z: number, y: number): void => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.05, 1.5), winMat);
    mesh.position.set(x, y, z);
    b.root.add(mesh);
  };
  const rows = [2.35, 3.85];
  // N/S walls run along X — panes face ±z
  for (const z of [cz - hd - off, cz + hd + off]) {
    const isDoorWall = (door === 'N' && z < cz) || (door === 'S' && z > cz);
    for (let x = cx - hw + 1.9; x <= cx + hw - 1.6; x += 3.3) {
      if (isDoorWall && Math.abs(x - doorC) < doorW / 2 + 1.15) continue;
      for (const y of rows) winZ(z, x, y);
    }
  }
  // E/W walls run along Z — panes face ±x
  for (const x of [cx - hw - off, cx + hw + off]) {
    const isDoorWall = (door === 'W' && x < cx) || (door === 'E' && x > cx);
    for (let z = cz - hd + 1.9; z <= cz + hd - 1.6; z += 3.3) {
      if (isDoorWall && Math.abs(z - doorC) < doorW / 2 + 1.15) continue;
      for (const y of rows) winX(x, z, y);
    }
  }

  // entrance canopy + threshold step on the plaza side
  {
    const cw = doorW + 1.5; // span along the wall
    const cd = 1.9; // projection toward the plaza
    const cy = doorH + 0.62;
    const horizontal = door === 'N' || door === 'S';
    const canopy = new THREE.Mesh(
      new THREE.BoxGeometry(horizontal ? cw : cd, 0.16, horizontal ? cd : cw),
      m.panelDark,
    );
    canopy.userData.mbStatic = true;
    canopy.castShadow = false;
    const step = new THREE.Mesh(
      new THREE.BoxGeometry(horizontal ? doorW + 0.5 : 0.9, 0.12, horizontal ? 0.9 : doorW + 0.5),
      m.panelLight,
    );
    step.userData.mbStatic = true;
    if (horizontal) {
      const z = door === 'N' ? cz - hd : cz + hd;
      const sgn = door === 'N' ? -1 : 1;
      canopy.position.set(cx, cy, z + sgn * (cd / 2 - 0.1));
      step.position.set(cx, 0.06, z + sgn * 0.55);
      for (const sx of [g0 - 0.2, g1 + 0.2]) {
        const strut = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.7, 0.1), m.steel);
        strut.position.set(sx, cy - 0.45, canopy.position.z - sgn * 0.6);
        strut.userData.mbStatic = true;
        b.root.add(strut);
      }
    } else {
      const x = door === 'E' ? cx + hw : cx - hw;
      const sgn = door === 'E' ? 1 : -1;
      canopy.position.set(x + sgn * (cd / 2 - 0.1), cy, cz);
      step.position.set(x + sgn * 0.55, 0.06, cz);
      for (const sz of [g0 - 0.2, g1 + 0.2]) {
        const strut = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.7, 0.1), m.steel);
        strut.position.set(canopy.position.x - sgn * 0.6, cy - 0.45, sz);
        strut.userData.mbStatic = true;
        b.root.add(strut);
      }
    }
    b.root.add(canopy, step);
    // canopy edge light
    const edge = new THREE.Mesh(
      new THREE.BoxGeometry(horizontal ? cw : 0.1, 0.07, horizontal ? 0.1 : cw),
      rimMat,
    );
    edge.position.copy(canopy.position);
    edge.position.y = cy - 0.1;
    b.root.add(edge);
  }

  // door position + outward normal (toward the plaza)
  const out: CityDoorOut =
    door === 'N' ? { x: cx, z: cz - hd, nx: 0, nz: -1 }
    : door === 'S' ? { x: cx, z: cz + hd, nx: 0, nz: 1 }
    : door === 'E' ? { x: cx + hw, z: cz, nx: 1, nz: 0 }
    : { x: cx - hw, z: cz, nx: -1, nz: 0 };

  // glowing door frame + linter strip
  const frameMat = new THREE.MeshBasicMaterial({ color: trim, toneMapped: false, transparent: true, opacity: 0.85 });
  disposables.push(frameMat);
  const post = (along: boolean, fixed: number, c0: number, c1: number): void => {
    for (const c of [c0, c1]) {
      const mesh = new THREE.Mesh(
        along ? new THREE.BoxGeometry(0.14, doorH, 0.2) : new THREE.BoxGeometry(0.2, doorH, 0.14),
        frameMat,
      );
      mesh.position.set(along ? c : fixed, doorH / 2, along ? fixed : c);
      b.root.add(mesh);
    }
  };
  const topBar = (along: boolean, fixed: number, c0: number, c1: number): void => {
    const mesh = new THREE.Mesh(
      along ? new THREE.BoxGeometry(c1 - c0, 0.14, 0.2) : new THREE.BoxGeometry(0.2, 0.14, c1 - c0),
      frameMat,
    );
    mesh.position.set(along ? (c0 + c1) / 2 : fixed, doorH + 0.05, along ? fixed : (c0 + c1) / 2);
    b.root.add(mesh);
  };
  if (door === 'N' || door === 'S') {
    const z = door === 'N' ? cz - hd : cz + hd;
    post(true, z, g0, g1);
    topBar(true, z, g0, g1);
  } else {
    const x = door === 'E' ? cx + hw : cx - hw;
    post(false, x, g0, g1);
    topBar(false, x, g0, g1);
  }

  // entrance sign floating on the plaza-facing side, front toward the plaza
  const sx = out.x + out.nx * 0.9;
  const sz = out.z + out.nz * 0.9;
  const faceYaw = Math.atan2(out.nx, out.nz);
  b.sign(label, jp, sx, h + 1.6, sz, Math.min(w * 0.6, 9), 1.7, faceYaw, trim);

  return out;
};

/** Glowing wayfinding pylon marking an interactable city spot. */
const cityTerminal = (b: MapBuilder, x: number, z: number, color: number, disposables: (THREE.Material | THREE.Texture)[]): void => {
  const glow = new THREE.MeshBasicMaterial({ color, toneMapped: false });
  const dark = new THREE.MeshBasicMaterial({ color: 0x0a1622, toneMapped: false });
  disposables.push(glow, dark);
  const g = new THREE.Group();
  const pylon = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.5, 3.0, 8), dark);
  pylon.position.y = 1.5;
  const core = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 2.4, 8), glow);
  core.position.y = 1.5;
  const halo = new THREE.Mesh(new THREE.TorusGeometry(0.85, 0.055, 8, 40), glow);
  halo.position.y = 3.3;
  halo.rotation.x = Math.PI / 2;
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.24, 0.5, 22, 10, 1, true),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.07, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }),
  );
  beam.position.y = 11;
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.1, 1.5, 40), glow);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.06;
  g.add(pylon, core, halo, beam, ring);
  g.position.set(x, 0, z);
  g.userData.mbDynamic = true;
  b.root.add(g);
  disposables.push(beam.material as THREE.Material);
};

/** Real 3D weapon model on a display pedestal (shop floor). */
const cityWeaponDisplay = (b: MapBuilder, itemId: string, x: number, y: number, z: number, rotY: number): void => {
  const r = resolveArsenalWeapon(itemId);
  if (!r) return;
  const m = b.mats;
  b.box(1.15, 1.05, 1.15, x, y + 0.52, z, m.darkMetal, { rounded: 0.08 });
  b.glowStrip(x, y + 1.08, z, 1.2, 0.05, 1.2);
  const wm = buildWeaponModel(r.item.chassis, r.color, r.model);
  wm.scale.setScalar(1.5);
  wm.position.set(x, y + 1.15, z);
  wm.rotation.y = rotY;
  wm.traverse((o) => {
    o.userData.mbDynamic = true;
  });
  b.root.add(wm);
};

// ---- CITYCORE street furniture -------------------------------------------------

/** Slim street lamp: pole + glowing head. Visual only. */
const cityLamp = (b: MapBuilder, x: number, z: number, color: number, disposables: (THREE.Material | THREE.Texture)[]): void => {
  const m = b.mats;
  b.cyl(0.07, 0.11, 4.6, x, 2.3, z, m.darkMetal, 8);
  const headMat = new THREE.MeshBasicMaterial({ color, toneMapped: false });
  disposables.push(headMat);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), headMat);
  head.position.set(x, 4.75, z);
  b.root.add(head);
  const halo = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.03, 6, 24), headMat);
  halo.position.set(x, 4.45, z);
  halo.rotation.x = Math.PI / 2;
  b.root.add(halo);
  b.staticCyl(x, 2.3, z, 2.3, 0.14);
};

/** Plaza bench with backrest. */
const cityBench = (b: MapBuilder, x: number, z: number, rotY: number): void => {
  const m = b.mats;
  const g = new THREE.Group();
  const seat = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.12, 0.55), m.panelDark);
  seat.position.y = 0.48;
  const back = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.5, 0.1), m.panelDark);
  back.position.set(0, 0.85, -0.24);
  for (const sx of [-0.75, 0.75]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.48, 0.5), m.steel);
    leg.position.set(sx, 0.24, 0);
    g.add(leg);
  }
  g.add(seat, back);
  g.position.set(x, 0, z);
  g.rotation.y = rotY;
  g.traverse((o) => { o.userData.mbStatic = true; });
  b.root.add(g);
  b.staticBox(x, 0.45, z, 0.95, 0.45, 0.3, rotY);
};

/** Square planter with a glowing shrub. */
const cityPlanter = (b: MapBuilder, x: number, z: number, color: number, disposables: (THREE.Material | THREE.Texture)[]): void => {
  const m = b.mats;
  b.box(1.5, 0.55, 1.5, x, 0.28, z, m.panelDark, { rounded: 0.08 });
  const bushMat = new THREE.MeshStandardMaterial({
    color: 0x1d3a2a, emissive: color, emissiveIntensity: 0.18,
    metalness: 0.1, roughness: 0.9,
  });
  disposables.push(bushMat);
  const bush = new THREE.Mesh(new THREE.IcosahedronGeometry(0.62, 1), bushMat);
  bush.position.set(x, 0.95, z);
  bush.scale.y = 0.8;
  b.root.add(bush);
};

/** Freestanding holo billboard on a pylon. */
const cityBillboard = (b: MapBuilder, x: number, z: number, rotY: number, text: string, sub: string, color: number, disposables: (THREE.Material | THREE.Texture)[]): void => {
  const m = b.mats;
  b.cyl(0.09, 0.14, 3.4, x, 1.7, z, m.darkMetal, 8);
  const sign = b.sign(text, sub, x, 4.6, z, 7.5, 1.9, rotY, color);
  sign.userData.mbDynamic = true;
  b.staticCyl(x, 1.7, z, 1.7, 0.16);
  void disposables;
};

const buildCityCore = (b: MapBuilder, disposables: (THREE.Material | THREE.Texture)[]): void => {
  const m = b.mats;

  // ---- ground & boundary -------------------------------------------------
  b.platform(92, 92, 0, 0, 0, 2.4, m.panel, { rounded: 0.1 });
  // plaza medallion
  b.disc(9, 0, 0.1, 0, 0.2, m.panelLight, 48);
  const medRing = new THREE.Mesh(
    new THREE.TorusGeometry(9.2, 0.09, 8, 72),
    new THREE.MeshBasicMaterial({ color: 0x54e0ff, toneMapped: false }),
  );
  medRing.rotation.x = Math.PI / 2;
  medRing.position.y = 0.12;
  b.root.add(medRing);
  disposables.push(medRing.material as THREE.Material);

  boundary(b, 46, 46, m.darkMetal);

  // ---- streets: glowing guide lines from plaza to each building -----------
  for (const [x1, z1, x2, z2] of [
    [-16.8, -14, -16.8, -22],
    [17.2, -14, 17.2, -22],
    [-20, 4, -25, 4],
    [20, 4, 25, 4],
    [0, -14, 0, -28],
    [0, 14, 0, 29],
  ] as const) {
    const len = Math.hypot(x2 - x1, z2 - z1);
    const ang = Math.atan2(x2 - x1, z2 - z1);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.04, len), m.accentSoft);
    strip.position.set((x1 + x2) / 2, 0.03, (z1 + z2) / 2);
    strip.rotation.y = ang;
    strip.userData.mbStatic = true;
    b.root.add(strip);
  }

  // ---- street furniture: lamps, benches, planters, holo billboards -----------
  for (const [lx, lz, lc] of [
    [-14, -16, 0x54e0ff], [-14, -30, 0x54e0ff],
    [14, -16, 0xb46bff], [14, -30, 0xb46bff],
    [-16, 0, 0xff4d8d], [16, 0, 0x4dffa8],
    [-8, 20, 0xff8ad8], [8, 20, 0xff8ad8],
    [-22, -8, 0x54e0ff], [22, -8, 0xb46bff],
  ] as const) cityLamp(b, lx, lz, lc, disposables);
  cityBench(b, -8, -13, 0);
  cityBench(b, 8, -13, Math.PI);
  cityBench(b, -8, 12, Math.PI / 2);
  cityBench(b, 8, 12, -Math.PI / 2);
  cityBench(b, -13, 24, 0.4);
  cityBench(b, 13, 24, Math.PI - 0.4);
  cityPlanter(b, -11, -17, 0x54e0ff, disposables);
  cityPlanter(b, 11, -17, 0xb46bff, disposables);
  cityPlanter(b, -11, 9, 0xff4d8d, disposables);
  cityPlanter(b, 11, 9, 0x4dffa8, disposables);
  cityPlanter(b, -5, 22, 0x7dff6a, disposables);
  cityPlanter(b, 5, 22, 0xff8ad8, disposables);
  cityBillboard(b, -20, -10, Math.PI / 2, 'MAGNET BREAK', 'CONTROL THE FIELD', 0x54e0ff, disposables);
  cityBillboard(b, 20, -10, -Math.PI / 2, 'WILDSHIFT', 'VAELORA — LIVE', 0x7dff6a, disposables);
  // supply crates clustered by the service doors
  for (const [cx2, cz2] of [[-15, -29], [-16.5, -28.6], [-15.8, -27.9], [15, -29], [16.2, -28.5]] as const) {
    b.box(0.9, 0.9, 0.9, cx2, 0.45, cz2, m.panelDark, { rounded: 0.06 });
    b.glowStrip(cx2, 0.7, cz2, 0.9, 0.08, 0.9);
  }

  // ---- central MB monument ------------------------------------------------
  const coreG = new THREE.Group();
  const corePylon = new THREE.Mesh(
    new THREE.CylinderGeometry(0.9, 1.4, 11, 10),
    new THREE.MeshStandardMaterial({ color: 0x0c2c42, emissive: 0x2fe6ff, emissiveIntensity: 0.9, metalness: 0.7, roughness: 0.3 }),
  );
  corePylon.position.y = 5.5;
  const coreOrb = new THREE.Mesh(
    new THREE.IcosahedronGeometry(1.5, 1),
    new THREE.MeshBasicMaterial({ color: 0x7df9ff, toneMapped: false }),
  );
  coreOrb.position.y = 12.4;
  const coreRing = new THREE.Mesh(
    new THREE.TorusGeometry(3.4, 0.1, 8, 64),
    new THREE.MeshBasicMaterial({ color: 0xb46bff, toneMapped: false, transparent: true, opacity: 0.7 }),
  );
  coreRing.position.y = 8.6;
  coreRing.rotation.x = Math.PI / 2;
  coreG.add(corePylon, coreOrb, coreRing);
  coreG.name = 'citycore-monument';
  coreRing.name = 'citycore-ring';
  coreG.position.set(0, 0, 0);
  coreG.userData.mbDynamic = true;
  b.root.add(coreG);
  disposables.push(corePylon.material as THREE.Material, coreOrb.material as THREE.Material, coreRing.material as THREE.Material);

  // ---- buildings ----------------------------------------------------------
  // MAGNET SHOP — west-north block; interior holds real weapon displays.
  cityBlock(b, -26, -24, 16, 14, 'E', 'MAGNET SHOP', 'アーセナル', 0x54e0ff, disposables);
  // display pedestals along the back (west) wall, facing the door
  const shopItems = ['assault_vandal', 'scatter_mauler', 'marksman_deadeye', 'launcher_lobber'];
  shopItems.forEach((id, i) => {
    cityWeaponDisplay(b, id, -24.2, 0, -28.5 + i * 3.1, Math.PI / 2);
  });
  // test-range back bar (cosmetic firing lane)
  b.box(10, 0.5, 0.4, -24.6, 1.1, -18.2, m.steel, { rounded: 0.05 });
  b.glowStrip(-24.6, 1.42, -18.2, 10, 0.08, 0.1);
  // sales counter just inside the door + rack shelving on the north wall
  b.box(3.2, 1.15, 0.9, -19.2, 0.58, -24, m.panelDark, { rounded: 0.08 });
  b.glowStrip(-19.2, 1.2, -23.5, 3.2, 0.07, 0.07);
  for (let i = 0; i < 3; i++) {
    b.box(0.5, 2.2, 4.5, -32.5, 1.1, -28 + i * 4.4, m.steel, { rounded: 0.04 });
    b.glowStrip(-32.2, 1.6, -28 + i * 4.4, 0.06, 1.6, 4.0);
  }
  // hanging stock board inside the shop
  const shopBoard = b.sign('ARSENAL', '1,000 CR — ALL STOCK', -26, 4.1, -20.4, 6, 1.1, 0, 0x54e0ff);
  shopBoard.userData.mbDynamic = true;

  // ONLINE LOBBY — east-north, the biggest block.
  cityBlock(b, 26, -24, 18, 16, 'W', 'ONLINE LOBBY', 'ネットワーク', 0xb46bff, disposables);
  // lounge furniture + uplink board inside
  b.box(6, 0.9, 2.2, 24, 0.45, -29, m.panelDark, { rounded: 0.15 });
  b.box(6, 0.9, 2.2, 28, 0.45, -29, m.panelDark, { rounded: 0.15 });
  const uplink = new THREE.Mesh(
    new THREE.PlaneGeometry(7, 3.4),
    new THREE.MeshBasicMaterial({ color: 0xb46bff, transparent: true, opacity: 0.85, toneMapped: false, side: THREE.DoubleSide }),
  );
  uplink.position.set(26, 3.4, -31.4);
  uplink.rotation.y = Math.PI;
  b.root.add(uplink);
  disposables.push(uplink.material as THREE.Material);
  b.box(7.4, 3.8, 0.3, 26, 3.4, -31.6, m.panelDark, { collide: false });
  // reception desk + side holo columns + ceiling light ring
  b.box(4.5, 1.05, 0.9, 21.5, 0.53, -21, m.panelDark, { rounded: 0.1 });
  b.glowStrip(21.5, 1.12, -20.6, 4.5, 0.06, 0.06);
  for (const hx of [20.5, 31.5]) {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.45, 4.4, 10, 1, true), m.glass);
    col.position.set(hx, 2.2, -28.5);
    col.userData.mbStatic = true;
    b.root.add(col);
    b.staticCyl(hx, 2.2, -28.5, 2.2, 0.42);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.12, 10), new THREE.MeshBasicMaterial({ color: 0xb46bff, toneMapped: false }));
    cap.position.set(hx, 4.45, -28.5);
    b.root.add(cap);
    disposables.push(col.material as THREE.Material, cap.material as THREE.Material);
  }
  const lobbyRing = new THREE.Mesh(new THREE.TorusGeometry(4.5, 0.07, 8, 48), new THREE.MeshBasicMaterial({ color: 0xb46bff, toneMapped: false, transparent: true, opacity: 0.6 }));
  lobbyRing.rotation.x = Math.PI / 2;
  lobbyRing.position.set(26, 4.6, -24);
  b.root.add(lobbyRing);
  disposables.push(lobbyRing.material as THREE.Material);

  // ZERO CURRENT OPS — west block.
  cityBlock(b, -34, 4, 14, 14, 'E', 'ZERO CURRENT OPS', '作戦本部', 0xff4d8d, disposables);
  b.box(5, 3.2, 0.4, -36.5, 1.9, 4, m.panelDark, { rounded: 0.08 });
  b.glowStrip(-36.5, 3.55, 4, 5, 0.1, 0.5);
  b.box(2.2, 1.1, 0.8, -35.5, 0.55, 8.5, m.steel, { rounded: 0.08 });
  // ops wall: mission board + monitor stack
  const opsBoard = b.sign('ZERO CURRENT', 'CAMPAIGN FILE', -40.4, 3.4, 4, 5.5, 1.6, Math.PI / 2, 0xff4d8d);
  opsBoard.userData.mbDynamic = true;
  for (let i = 0; i < 3; i++) {
    const mon = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.95), new THREE.MeshBasicMaterial({ color: 0xff4d8d, transparent: true, opacity: 0.5, toneMapped: false, side: THREE.DoubleSide }));
    mon.position.set(-39.6, 2.6 + i * 0.2, 1 + i * 1.7);
    mon.rotation.y = Math.PI / 2;
    b.root.add(mon);
    disposables.push(mon.material as THREE.Material);
  }

  // TRAINING FACILITY — east block.
  cityBlock(b, 34, 4, 14, 14, 'W', 'TRAINING FACILITY', '訓練施設', 0x4dffa8, disposables);
  // target dummies inside
  for (const [dx, dz] of [[-2, -2], [1.5, -1], [-0.5, 2.5]] as const) {
    const px = 34 + dx;
    const pz = 4 + dz;
    b.cyl(0.5, 0.62, 1.7, px, 0.85, pz, m.panelDark, 10);
    b.staticCyl(px, 1.7, pz, 0.85, 0.55);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.42, 12, 10), new THREE.MeshBasicMaterial({ color: 0x4dffa8, toneMapped: false }));
    head.position.set(px, 2.1, pz);
    b.root.add(head);
    disposables.push(head.material as THREE.Material);
  }
  // firing-lane floor markings + side barriers
  for (let i = 0; i < 4; i++) {
    b.box(0.18, 0.03, 8, 30.5 + i * 2.3, 0.02, 4, m.accentSoft, { collide: false, cast: false });
  }
  b.box(9, 0.9, 0.25, 34, 0.45, 9.8, m.panelDark, { rounded: 0.05 });
  b.glowStrip(34, 0.95, 9.7, 9, 0.07, 0.07);

  // STYLE STUDIO — north block.
  cityBlock(b, 0, -38, 16, 12, 'S', 'STYLE STUDIO', 'スタイル', 0xff8ad8, disposables);
  // mannequin pedestals
  for (const dx of [-4, 0, 4]) {
    b.cyl(0.55, 0.7, 1.15, dx, 0.58, -41, m.darkMetal, 10);
    const fig = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.42, 1.3, 4, 10),
      new THREE.MeshStandardMaterial({ color: 0x2a2033, emissive: 0xff8ad8, emissiveIntensity: 0.25, metalness: 0.6, roughness: 0.4 }),
    );
    fig.position.set(dx, 2.1, -41);
    b.root.add(fig);
    disposables.push(fig.material as THREE.Material);
  }
  // fitting mirror wall + garment rail
  const mirror = new THREE.Mesh(new THREE.PlaneGeometry(9, 3.2), m.glass);
  mirror.position.set(0, 2.0, -43.6);
  mirror.rotation.y = Math.PI;
  b.root.add(mirror);
  b.box(5.5, 0.08, 0.08, -4.2, 1.75, -37.5, m.steel, { collide: false });
  for (let i = 0; i < 5; i++) {
    const garment = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.5, 3, 8), new THREE.MeshStandardMaterial({ color: [0xff8ad8, 0x54e0ff, 0xb46bff, 0x4dffa8, 0xffd27a][i], roughness: 0.8, metalness: 0.1 }));
    garment.position.set(-6.4 + i * 1.1, 1.35, -37.5);
    b.root.add(garment);
    disposables.push(garment.material as THREE.Material);
  }

  // CAREER CENTER — south-east block: records hall with holo boards.
  cityBlock(b, 17, 17, 12, 12, 'W', 'CAREER CENTER', 'キャリア', 0xffd27a, disposables);
  // holo career boards on the east wall
  for (let i = 0; i < 3; i++) {
    const board = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 1.9), new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.4 + i * 0.08, toneMapped: false, side: THREE.DoubleSide }));
    board.position.set(22.4, 2.6, 14.5 + i * 2.4);
    board.rotation.y = -Math.PI / 2;
    b.root.add(board);
    disposables.push(board.material as THREE.Material);
  }
  // record desk + trophy shelf
  b.box(3.4, 1.0, 0.9, 14.5, 0.5, 20.5, m.panelDark, { rounded: 0.08 });
  b.glowStrip(14.5, 1.06, 20.1, 3.4, 0.06, 0.06);
  b.box(0.4, 2.0, 3.0, 21.8, 1.0, 19.5, m.steel, { rounded: 0.05 });
  for (let i = 0; i < 3; i++) {
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.12, 0.4, 10), m.gold);
    cup.position.set(21.8, 1.35 + i * 0.62, 18.6 + i * 0.9);
    b.root.add(cup);
    disposables.push(cup.material as THREE.Material);
  }

  // STAGE CREATOR — south-west block: the workshop where operators build arenas.
  cityBlock(b, -17, 17, 12, 12, 'E', 'STAGE CREATOR', 'ステージ工房', 0x54e0ff, disposables);
  // drafting tables with glowing blueprint sheets
  for (const [tx, tz, ry] of [[-19.5, 15.5, 0.5], [-14.5, 15.5, -0.4]] as const) {
    b.box(2.6, 0.12, 1.4, tx, 0.95, tz, m.panelDark, { rounded: 0.04 });
    b.box(0.16, 0.9, 1.3, tx - 1.1, 0.45, tz, m.steel, { rounded: 0.03 });
    b.box(0.16, 0.9, 1.3, tx + 1.1, 0.45, tz, m.steel, { rounded: 0.03 });
    const sheet = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.1), new THREE.MeshBasicMaterial({ color: 0x54e0ff, transparent: true, opacity: 0.55, toneMapped: false, side: THREE.DoubleSide }));
    sheet.position.set(tx, 1.15, tz);
    sheet.rotation.set(-Math.PI / 2.6, ry, 0);
    b.root.add(sheet);
    disposables.push(sheet.material as THREE.Material);
  }
  // parts shelf + miniature arena mock on the back wall
  for (let i = 0; i < 3; i++) {
    b.box(0.5, 2.0, 3.6, -22.3, 1.0, 14.6 + i * 2.4, m.steel, { rounded: 0.04 });
    b.glowStrip(-22.0, 1.5, 14.6 + i * 2.4, 0.06, 1.5, 3.2);
  }
  const mock = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.1, 2.6), new THREE.MeshBasicMaterial({ color: 0x54e0ff, transparent: true, opacity: 0.4, toneMapped: false }));
  mock.position.set(-14.5, 1.5, 20.5);
  b.root.add(mock);
  disposables.push(mock.material as THREE.Material);
  b.box(2.6, 0.5, 2.6, -14.5, 1.25, 20.5, m.panelDark, { rounded: 0.05, collide: false });
  const workshopBoard = b.sign('STAGE CREATOR', 'BUILD · TEST · PUBLISH', -17, 4.1, 11.2, 6.5, 1.1, 0, 0x54e0ff);
  workshopBoard.userData.mbDynamic = true;

  // WILDSHIFT GATE — south edge arch with a living portal.
  {
    const gz = 40;
    const trim = 0x7dff6a;
    for (const sx of [-4.5, 4.5]) {
      b.box(1.4, 9, 1.4, sx, 4.5, gz, m.darkMetal, { rounded: 0.1 });
      b.glowStrip(sx, 4.5, gz - 0.75, 0.16, 8.4, 0.16);
    }
    b.box(11.5, 1.2, 1.6, 0, 9.4, gz, m.panelDark, { rounded: 0.12 });
    b.glowStrip(0, 8.7, gz - 0.85, 10.6, 0.14, 0.14);
    const portalMat = new THREE.MeshBasicMaterial({
      color: 0x7dff6a, transparent: true, opacity: 0.4,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false, toneMapped: false,
    });
    const portal = new THREE.Mesh(new THREE.PlaneGeometry(7.6, 7.6), portalMat);
    portal.position.set(0, 4.4, gz);
    portal.rotation.y = Math.PI;
    b.root.add(portal);
    const portal2 = portal.clone();
    portal2.rotation.y = 0;
    portal2.position.z = gz + 0.05;
    b.root.add(portal2);
    disposables.push(portalMat);
    b.sign('WILDSHIFT', 'VAELORA', 0, 11.4, gz - 1.2, 8, 1.6, Math.PI, trim);
    void trim;
  }

  // ---- building exteriors: silhouette cues so each block reads at a glance --
  {
    const propMat = (c: number): THREE.MeshBasicMaterial => {
      const mm = new THREE.MeshBasicMaterial({ color: c, toneMapped: false });
      disposables.push(mm);
      return mm;
    };
    const add = (geo: THREE.BufferGeometry, c: number, x: number, y: number, z: number, ry = 0): THREE.Mesh => {
      const mesh = new THREE.Mesh(geo, propMat(c));
      mesh.position.set(x, y, z);
      mesh.rotation.y = ry;
      b.root.add(mesh);
      return mesh;
    };
    // MAGNET SHOP — striped awning + hanging blade sign over the east door
    for (let i = 0; i < 5; i++) {
      add(new THREE.BoxGeometry(1.7, 0.1, 2.6), i % 2 ? 0x54e0ff : 0xf2f6ff, -17.6, 4.6 - i * 0.02, -26.2 + i * 2.2);
    }
    b.box(0.5, 2.6, 1.4, -17.2, 3.6, -31.5, m.panelDark, { rounded: 0.06, collide: false });
    b.glowStrip(-17.2, 3.6, -31.5, 0.56, 2.2, 0.1);
    // ONLINE LOBBY — antenna mast + uplink dish on the roof
    b.cyl(0.12, 0.2, 6.5, 26, 8.6, -27, m.steel, 8);
    add(new THREE.SphereGeometry(1.1, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), 0xb46bff, 26, 9.6, -27).rotation.x = -Math.PI / 3;
    add(new THREE.OctahedronGeometry(0.5), 0xe0b3ff, 26, 12.2, -27);
    // ZERO CURRENT OPS — radar dish sweeping the west sky
    b.cyl(0.15, 0.25, 2.2, -34, 6.6, 4, m.steel, 8);
    add(new THREE.SphereGeometry(1.6, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2.4), 0xff4d8d, -34, 7.8, 4).rotation.x = -Math.PI / 2.6;
    add(new THREE.BoxGeometry(3.2, 0.12, 0.12), 0xff8db4, -34, 7.6, 4);
    // TRAINING FACILITY — bullseye target on the south face + boom barrier
    for (const [r, c] of [[1.7, 0xf2f6ff], [1.2, 0x4dffa8], [0.7, 0xf2f6ff], [0.35, 0xff4d5e]] as const) {
      add(new THREE.CylinderGeometry(r, r, 0.12, 24), c, 34, 3.4, 11.2).rotation.x = Math.PI / 2;
    }
    b.box(0.18, 0.18, 4.5, 30.2, 1.0, 13.4, m.steel, { rounded: 0.04 });
    b.box(0.5, 0.7, 0.5, 30.2, 0.35, 13.4, m.panelDark, { rounded: 0.04 });
    add(new THREE.BoxGeometry(1.6, 0.28, 0.1), 0xffd27a, 30.2, 1.05, 11.6);
    // STYLE STUDIO — giant clothes hanger silhouette on the roof
    add(new THREE.TorusGeometry(2.2, 0.22, 8, 24, Math.PI), 0xff8ad8, 0, 7.2, -38);
    b.cyl(0.1, 0.1, 1.6, 0, 6.6, -38, m.steel, 6);
    add(new THREE.ConeGeometry(0.28, 0.8, 10), 0xff8ad8, 0, 5.4, -38).rotation.x = Math.PI;
    // CAREER CENTER — columned portico on the west face (bank read)
    for (let i = 0; i < 4; i++) {
      b.cyl(0.32, 0.4, 4.4, 10.6, 2.2, 14.6 + i * 1.7, m.panelLight, 10);
      b.staticCyl(10.6, 2.2, 14.6 + i * 1.7, 2.2, 0.36);
    }
    b.box(0.9, 0.5, 7.6, 10.6, 4.85, 17, m.panelDark, { rounded: 0.05, collide: false });
    b.glowStrip(10.6, 4.5, 17, 0.96, 0.08, 6.8);
    // STAGE CREATOR — giant pencil monument out front
    b.cyl(0.35, 0.35, 7.5, -13.2, 3.75, 26.5, m.steel, 6);
    add(new THREE.CylinderGeometry(0.55, 0.55, 5.5, 6), 0xffd27a, -13.2, 9.6, 26.5).rotation.z = Math.PI / 2.4;
    add(new THREE.ConeGeometry(0.55, 1.1, 6), 0xf2e3c2, -16.0, 11.2, 26.5).rotation.z = -Math.PI / 2.4;
    add(new THREE.ConeGeometry(0.55, 1.1, 6), 0x333a44, -10.6, 8.2, 26.5).rotation.z = Math.PI / 2.4;
    b.glowStrip(-13.2, 7.6, 26.5, 0.5, 0.4, 0.5);
  }

  // ---- terminals (positions from shared/city.ts) --------------------------
  for (const spot of CITY_SPOTS) {
    cityTerminal(b, spot.x, spot.z, spot.color, disposables);
    // small ground label under each terminal, facing back toward the plaza
    const lbl = b.sign(spot.label, '', spot.x, 3.6, spot.z, Math.min(spot.label.length * 0.62, 7), 0.9, Math.atan2(-spot.x, -spot.z), spot.color);
    lbl.userData.mbDynamic = true;
    void lbl;
  }

  // ---- spawn: plaza south edge, facing the monument ------------------------
  b.spawn(0, 0.05, 20, Math.PI, 'any');
  b.respawn(0, 0.05, 20, Math.PI, 'any');
  b.setBounds(44, 44);

  // gentle ambience: slow orbit rings on the monument are animated by mode.
  b.result.coreSpawn = null;
}

// ===========================================================================
// FIELD GROVE — FLUX FRONT's home arena: three open node plazas across midfield,
// twin sky bridges, side terraces and grove cover. Authored for x-major bounds
// so the mode's node trio lands on the plazas.
// ===========================================================================

const NODE_PLAZAS_X = [-15.6, 0, 15.6] as const;

const buildFluxGrove = (b: MapBuilder, disposables: (THREE.Material | THREE.Texture)[]): void => {
  const m = b.mats;
  void disposables;

  // ---- ground deck ---------------------------------------------------------
  b.platform(80, 52, 0, 0, 0, 2.6, m.panel, { rounded: 0.1 });
  b.glowStrip(0, 0.03, 0, 78, 0.05, 0.16, m.accent).castShadow = false;
  for (const x of [-26, 26]) b.glowStrip(x, 0.03, 0, 0.14, 0.05, 50, m.accentSoft).castShadow = false;
  // under-deck roots
  for (const [x, z] of [[-30, -18], [30, -18], [-30, 18], [30, 18], [-12, -22], [12, 22]] as const) {
    b.cyl(1.7, 0.5, 15, x, -7.6, z, m.darkMetal, 8);
  }

  // ---- the three FIELD NODE plazas (match FluxFrontMode's 30/50/70% slots) --
  for (const nx of NODE_PLAZAS_X) {
    b.disc(8.6, nx, 0.16, 0, 0.34, m.panelLight, 56);
    b.glowStrip(nx, 0.19, 0, 0.22, 0.05, 15.6, m.accent).castShadow = false;
    b.glowStrip(nx, 0.19, 0, 15.6, 0.05, 0.22, m.accent).castShadow = false;
    // four low pylons marking the socket
    for (const [px, pz] of [[-5.4, -5.4], [5.4, -5.4], [-5.4, 5.4], [5.4, 5.4]] as const) {
      b.cyl(0.32, 0.42, 1.5, nx + px * 0.9, 0.75, pz * 0.62, m.darkMetal, 8);
      b.glowStrip(nx + px * 0.9, 1.55, pz * 0.62, 0.5, 0.1, 0.5, m.accent).castShadow = false;
    }
  }

  // ---- midfield cover: low walls splitting the lanes -----------------------
  for (const z of [-8.5, 8.5]) {
    for (const [x, w] of [[-7.8, 7], [7.8, 7]] as const) {
      b.box(w, 1.15, 0.7, x, 0.58, z, m.panelDark, { rounded: 0.05 });
      b.glowStrip(x, 1.18, z, w * 0.9, 0.07, 0.1, m.accentSoft).castShadow = false;
    }
  }
  // crate clusters between plazas
  const crateSpots: [number, number, number][] = [
    [-10.5, 0.45, -4.2], [-10.5, 0.45, 4.2], [10.5, 0.45, -4.2], [10.5, 0.45, 4.2],
    [-4.5, 0.45, -11], [4.5, 0.45, 11], [-18, 0.45, 6.5], [18, 0.45, -6.5],
  ];
  for (const [x, y, z] of crateSpots) {
    b.box(0.9, 0.9, 0.9, x, y, z, m.steel, { rounded: 0.06, rotY: (x * 7 + z * 3) % 0.6 });
  }

  // ---- twin sky bridges at z = ±8.5 (stairs up at both ends) ---------------
  for (const sz of [-1, 1] as const) {
    const z = sz * 8.5;
    b.platform(52, 3.0, 0, 2.9, z, 0.36, m.steel, { rounded: 0.04 });
    b.fence(-25.7, z - 1.42, 25.7, z - 1.42, 2.9, 0.95);
    b.fence(-25.7, z + 1.42, 25.7, z + 1.42, 2.9, 0.95);
    b.glowStrip(0, 2.72, z, 51.6, 0.07, 0.16, m.accent).castShadow = false;
    for (const x of [-18, -6, 6, 18]) b.box(0.45, 2.9, 0.45, x, 1.45, z, m.darkMetal, { rounded: 0.05 });
    // central staircase climbing to the bridge deck from open ground
    const run = Math.max(2, Math.round(2.9 / 0.4)) * 0.85;
    b.stairs(0, z + sz * (1.5 + 0.4 + run), 0, 2.9, 3.4, sz > 0 ? -1 : 1, m.panelLight);
    // landing lip bridging stair top → deck edge (tangent at the deck edge)
    b.platform(3.8, 1.4, 0, 2.9, z + sz * 2.2, 0.36, m.panelLight, { rounded: 0.04 });
    // rail rides along each bridge for traversal options
    b.rail([-24, 4.1, z], [24, 4.1, z]);
  }

  // ---- side terraces behind the outer plazas -------------------------------
  for (const sx of [-1, 1] as const) {
    const x = sx * 23.5;
    b.platform(10, 13, x, 1.9, 0, 0.4, m.panelLight, { rounded: 0.07 });
    b.glowStrip(x, 1.93, 0, 9.2, 0.05, 0.18, m.accent).castShadow = false;
    // stairs up from both z faces (stairs() only runs along z)
    const trun = Math.max(2, Math.round(1.9 / 0.4)) * 0.85;
    b.stairs(x, 6.5 + 0.4 + trun, 0, 1.9, 3.0, -1, m.steel);
    b.stairs(x, -6.5 - 0.4 - trun, 0, 1.9, 3.0, 1, m.steel);
    b.platform(3.6, 1.6, x, 1.92, 7.2, 0.36, m.steel, { rounded: 0.04 });
    b.platform(3.6, 1.6, x, 1.92, -7.2, 0.36, m.steel, { rounded: 0.04 });
    // cover blocks on the terrace
    b.box(1.4, 1.3, 1.4, x - sx * 2, 2.55, -3.4, m.panelDark, { rounded: 0.06 });
    b.box(1.4, 1.3, 1.4, x + sx * 1.5, 2.55, 3.6, m.panelDark, { rounded: 0.06 });
  }

  // ---- grove dressing: soulwood spires + floating pollen -------------------
  const pollen: THREE.Mesh[] = [];
  const pollenMat = new THREE.MeshBasicMaterial({ color: 0xbfffd9, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  disposables.push(pollenMat);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + 0.4;
    const r = 30 + (i % 4) * 4;
    const px = Math.cos(a) * r * 0.9;
    const pz = Math.sin(a) * r * 0.62;
    if (Math.abs(px) < 27 && Math.abs(pz) < 21) continue; // keep the field clear
    const h = 7 + (i % 5) * 2.4;
    b.cyl(0.4, 1.15, h, px, h / 2 - 1, pz, m.darkMetal, 7);
    b.glowStrip(px, h - 0.6, pz, 0.9, 0.22, 0.9, m.accent).castShadow = false;
    const mote = new THREE.Mesh(new THREE.SphereGeometry(0.28 + (i % 3) * 0.1, 8, 6), pollenMat);
    mote.position.set(px * 0.7, 2.5 + (i % 4), pz * 0.7);
    mote.userData.mbDynamic = true;
    mote.userData.ph = i * 1.7;
    b.root.add(mote);
    pollen.push(mote);
  }

  // ---- goals / spawns / core (relay-family compatibility) ------------------
  defaultSpawns(b, -20.5);
  goalZone(b, 0, -16.8);
  goalZone(b, 1, 16.8);
  b.core(0, 1.1, 0);
  boundary(b, 39, 25, m.panelDark);

  // ---- swing anchors over plazas, bridges and terraces ---------------------
  for (const nx of NODE_PLAZAS_X) {
    b.anchorPoint(nx, 4.6, 0, 0, 2.4);
    b.anchorPoint(nx * 0.55, 6.4, -7.5, 0, 2.2);
    b.anchorPoint(nx * 0.55, 6.4, 7.5, 0, 2.2);
  }
  b.anchorPoint(-12, 5.4, -8.5, 0, 2.2);
  b.anchorPoint(12, 5.4, 8.5, 0, 2.2);
  b.anchorPoint(-23.5, 4.4, 0, 0, 2.2);
  b.anchorPoint(23.5, 4.4, 0, 0, 2.2);

  // ---- magnetic objects ----------------------------------------------------
  b.mag({ type: 'crate', weight: 'light', position: [-8, 0.45, -3], half: [0.45, 0.45, 0.45], color: 0xbfffd9, label: 'GROVE SHARD' });
  b.mag({ type: 'crate', weight: 'light', position: [8, 0.45, 3], half: [0.45, 0.45, 0.45], color: 0xbfffd9, label: 'GROVE SHARD' });
  b.mag({ type: 'crate', weight: 'medium', position: [-15.6, 0.75, 4.6], half: [0.6, 0.6, 0.6], color: 0x8fd9b0, label: 'GROVE CARGO' });
  b.mag({ type: 'crate', weight: 'medium', position: [15.6, 0.75, -4.6], half: [0.6, 0.6, 0.6], color: 0x8fd9b0, label: 'GROVE CARGO' });
  b.mag({ type: 'plate', weight: 'light', position: [0, 0.12, -11], half: [0.8, 0.09, 0.8], color: 0x4dffa8, label: 'GROVE PLATE' });
  b.mag({ type: 'plate', weight: 'light', position: [0, 0.12, 11], half: [0.8, 0.09, 0.8], color: 0x4dffa8, label: 'GROVE PLATE' });
  b.mag({ type: 'platform', weight: 'heavy', position: [-5.5, 0.3, 0], half: [1.8, 0.24, 1.1], color: 0x46c98a, label: 'GROVE PLATFORM' });
  b.mag({ type: 'platform', weight: 'heavy', position: [5.5, 0.3, 0], half: [1.8, 0.24, 1.1], color: 0x46c98a, label: 'GROVE PLATFORM' });
  b.mag({ type: 'panel', weight: 'light', position: [-4, 1.6, -17.5], half: [1.5, 0.9, 0.09], color: 0xc8ffe0, label: 'GROVE PANEL', breakable: true, hp: 55, fixed: true });
  b.mag({ type: 'panel', weight: 'light', position: [4, 1.6, 17.5], half: [1.5, 0.9, 0.09], color: 0xc8ffe0, label: 'GROVE PANEL', breakable: true, hp: 55, fixed: true });
  // bridge-deck cargo (reachable via stairs)
  b.mag({ type: 'crate', weight: 'light', position: [-10, 3.35, -8.5], half: [0.45, 0.45, 0.45], color: 0xbfffd9, label: 'GROVE SHARD' });
  b.mag({ type: 'crate', weight: 'light', position: [10, 3.35, 8.5], half: [0.45, 0.45, 0.45], color: 0xbfffd9, label: 'GROVE SHARD' });

  b.sign('FIELD GROVE', 'FLUX FRONT — HOLD THE NODES', 0, 7.5, -22.5, 14, 2.2, 0, 0x4dffa8);

  b.result.update = (_dt, elapsed) => {
    for (const p of pollen) {
      p.position.y = 2.5 + Math.sin(elapsed * 0.9 + (p.userData.ph as number)) * 0.7;
      p.position.x += Math.sin(elapsed * 0.6 + (p.userData.ph as number)) * 0.004;
    }
  };
};

export const buildMap = (id: MapId, scene: THREE.Scene, physics: PhysicsWorld, opts?: { dropCount?: number; customStage?: import('../../shared/stage').CustomStageDefinition }): BuiltMap => {
  let result: MapBuildResult;
  let b: MapBuilder;
  const disposables: (THREE.Material | THREE.Texture)[] = [];

  switch (id) {
    case 'factory': {
      b = new MapBuilder(scene, physics, {
        accent: 0xffa42e,
        sunDir: [0.45, 0.82, 0.35],
        ambientColor: 0x6b4a3a,
        sunColor: 0xffd2a0,
        fogColor: 0x7a4218,
        fogDensity: 0.0075,
        skyTop: 0x1c0c04,
        skyBottom: 0xb35a1a,
        killY: -12,
      }, 1.4, 1.5);
      buildFactory(b, disposables);
      result = b.finish();
      break;
    }
    case 'ocean': {
      b = new MapBuilder(scene, physics, {
        accent: 0x22e0d0,
        sunDir: [-0.35, 0.86, 0.4],
        ambientColor: 0x4a8aa0,
        sunColor: 0xfff3d6,
        fogColor: 0x2b98a8,
        fogDensity: 0.0042,
        skyTop: 0x062a4a,
        skyBottom: 0x9ff7ea,
        killY: -2.0,
      }, 1.4, 1.5);
      buildOcean(b, disposables);
      result = b.finish();
      break;
    }
    case 'plaza': {
      b = new MapBuilder(scene, physics, {
        accent: 0xb46bff,
        sunDir: [0.3, 0.8, -0.45],
        ambientColor: 0x5a4a8a,
        sunColor: 0xffd0f0,
        fogColor: 0x2c1150,
        fogDensity: 0.008,
        skyTop: 0x0e0524,
        skyBottom: 0x7a2a8a,
        killY: -12,
      }, 1.4, 1.5);
      buildPlaza(b, disposables);
      result = b.finish();
      break;
    }
    case 'summit': {
      b = new MapBuilder(scene, physics, {
        accent: 0x8f9bff,
        sunDir: [0.32, 0.88, 0.3],
        ambientColor: 0x8a90c8,
        sunColor: 0xfff2d8,
        fogColor: 0x6f7dff,
        fogDensity: 0.0032,
        skyTop: 0x050a24,
        skyBottom: 0xffe0b0,
        killY: -12,
      }, 1.3, 1.55);
      buildSummit(b, disposables);
      result = b.finish();
      break;
    }
    case 'ironharbor': {
      b = new MapBuilder(scene, physics, {
        accent: 0xff8a3c,
        sunDir: [0.5, 0.7, 0.4],
        ambientColor: 0x7a4a28,
        sunColor: 0xffd2a0,
        fogColor: 0x8a4218,
        fogDensity: 0.006,
        skyTop: 0x1c0c04,
        skyBottom: 0xd87a2a,
        killY: -12,
      }, 1.32, 1.5);
      buildIronharbor(b, disposables);
      result = b.finish();
      break;
    }
    case 'vanta': {
      b = new MapBuilder(scene, physics, {
        accent: 0x8f7bff,
        sunDir: [-0.3, 0.8, -0.5],
        ambientColor: 0x3a3a6a,
        sunColor: 0xcfd6ff,
        fogColor: 0x141432,
        fogDensity: 0.009,
        skyTop: 0x04050f,
        skyBottom: 0x3a2a7a,
        killY: -12,
      }, 1.32, 1.5);
      buildVanta(b, disposables);
      result = b.finish();
      break;
    }
    case 'frostline': {
      b = new MapBuilder(scene, physics, {
        accent: 0x9fd8ff,
        sunDir: [0.3, 0.85, 0.4],
        ambientColor: 0x7a9ab8,
        sunColor: 0xf0f8ff,
        fogColor: 0x9fd8ff,
        fogDensity: 0.005,
        skyTop: 0x04121f,
        skyBottom: 0xcfeaff,
        killY: -12,
      }, 1.32, 1.5);
      buildFrostline(b, disposables);
      result = b.finish();
      break;
    }
    case 'foundry': {
      b = new MapBuilder(scene, physics, {
        accent: 0xff4a2e,
        sunDir: [0.4, 0.75, -0.4],
        ambientColor: 0x6a2a1a,
        sunColor: 0xffb088,
        fogColor: 0x5a1808,
        fogDensity: 0.0075,
        skyTop: 0x1c0505,
        skyBottom: 0xd84a1a,
        killY: -12,
      }, 1.32, 1.5);
      buildFoundry(b, disposables);
      result = b.finish();
      break;
    }
    case 'terraces':
    case 'clockwork':
    case 'glasshouse':
    case 'bazaar':
    case 'reactor':
    case 'canyon':
    case 'tidal':
    case 'metro':
    case 'monolith':
    case 'helios':
    case 'abyss': {
      const kitThemes: Record<string, { accent: number; sunDir: [number, number, number]; ambientColor: number; sunColor: number; fogColor: number; fogDensity: number; skyTop: number; skyBottom: number; killY: number; scale: number; zs: number }> = {
        terraces:   { accent: 0x4dff7a, sunDir: [0.4, 0.85, 0.3], ambientColor: 0x4a7a4a, sunColor: 0xfff4d0, fogColor: 0x2a5a34, fogDensity: 0.005, skyTop: 0x081408, skyBottom: 0xa8e88a, killY: -12, scale: 1.15, zs: 1.4 },
        clockwork:  { accent: 0xffc94d, sunDir: [-0.4, 0.8, 0.45], ambientColor: 0x6a5a30, sunColor: 0xffe8b0, fogColor: 0x4a3410, fogDensity: 0.006, skyTop: 0x140e04, skyBottom: 0xd8a84a, killY: -12, scale: 1.15, zs: 1.4 },
        glasshouse: { accent: 0x7fffd4, sunDir: [0.35, 0.9, -0.3], ambientColor: 0x6a9a8a, sunColor: 0xeafff8, fogColor: 0x1a4a44, fogDensity: 0.004, skyTop: 0x02100f, skyBottom: 0xb8fff0, killY: -12, scale: 1.1, zs: 1.45 },
        bazaar:     { accent: 0xff6b8a, sunDir: [0.3, 0.78, -0.5], ambientColor: 0x6a3040, sunColor: 0xffd0c0, fogColor: 0x3a0e20, fogDensity: 0.008, skyTop: 0x12040c, skyBottom: 0xd86a8a, killY: -12, scale: 1.15, zs: 1.4 },
        reactor:    { accent: 0x6fd8ff, sunDir: [-0.35, 0.85, 0.4], ambientColor: 0x3a5a7a, sunColor: 0xd8ecff, fogColor: 0x0a1c30, fogDensity: 0.007, skyTop: 0x020814, skyBottom: 0x4a8ac8, killY: -12, scale: 1.15, zs: 1.45 },
        canyon:     { accent: 0xff9a4d, sunDir: [0.5, 0.75, 0.3], ambientColor: 0x7a4a28, sunColor: 0xffe0b0, fogColor: 0x5a2a10, fogDensity: 0.007, skyTop: 0x180a04, skyBottom: 0xe89a5a, killY: -12, scale: 1.2, zs: 1.55 },
        tidal:      { accent: 0x4dd8c8, sunDir: [-0.3, 0.88, 0.4], ambientColor: 0x4a7a80, sunColor: 0xf0fff8, fogColor: 0x14444a, fogDensity: 0.005, skyTop: 0x02141a, skyBottom: 0x8ae8d8, killY: -12, scale: 1.15, zs: 1.4 },
        metro:      { accent: 0x54e0ff, sunDir: [0.25, 0.8, -0.4], ambientColor: 0x3a4a5a, sunColor: 0xcfe0ff, fogColor: 0x0a1220, fogDensity: 0.009, skyTop: 0x04060f, skyBottom: 0x2a4a6a, killY: -9, scale: 1.2, zs: 1.5 },
        monolith:   { accent: 0x8f9bff, sunDir: [0.3, 0.82, -0.45], ambientColor: 0x4a4a6a, sunColor: 0xd8d8ff, fogColor: 0x0a0a18, fogDensity: 0.009, skyTop: 0x04040c, skyBottom: 0x3a3a6a, killY: -12, scale: 1.2, zs: 1.45 },
        helios:     { accent: 0xc8ff4d, sunDir: [0.45, 0.9, 0.25], ambientColor: 0x6a7a3a, sunColor: 0xfffbe0, fogColor: 0x2a3a10, fogDensity: 0.005, skyTop: 0x0a1404, skyBottom: 0xc8e88a, killY: -12, scale: 1.15, zs: 1.4 },
        abyss:      { accent: 0x1a5cff, sunDir: [-0.3, 0.85, -0.35], ambientColor: 0x1a3a6a, sunColor: 0xbfe0ff, fogColor: 0x04101e, fogDensity: 0.008, skyTop: 0x01040c, skyBottom: 0x1a3a6a, killY: -22, scale: 1.2, zs: 1.5 },
      };
      const t = kitThemes[id];
      b = new MapBuilder(scene, physics, t, t.scale, t.zs);
      buildKitMap(id, b, disposables);
      result = b.finish();
      break;
    }
    case 'fluxfield': {
      b = new MapBuilder(scene, physics, {
        accent: 0x46c98a,
        sunDir: [-0.35, 0.82, 0.4],
        ambientColor: 0x5a7a62,
        sunColor: 0xffe8c0,
        fogColor: 0x2a5a44,
        fogDensity: 0.005,
        skyTop: 0x04140f,
        skyBottom: 0xd8ffb8,
        killY: -10,
      }, 1.3, 1.2);
      buildFluxGrove(b, disposables);
      result = b.finish();
      break;
    }
    case 'citycore': {
      b = new MapBuilder(scene, physics, {
        accent: 0x54e0ff,
        sunDir: [0.35, 0.8, -0.4],
        ambientColor: 0x5a6a8a,
        sunColor: 0xffe0c0,
        fogColor: 0x2a3a5a,
        fogDensity: 0.0035,
        skyTop: 0x060d1c,
        skyBottom: 0x8a5ac8,
        killY: -12,
      }, 1, 1);
      buildCityCore(b, disposables);
      result = b.finish();
      break;
    }
    case 'battleroyale': {
      b = new MapBuilder(scene, physics, {
        accent: 0x54e0a0,
        sunDir: [0.4, 0.8, 0.35],
        ambientColor: 0x7a9a6a,
        sunColor: 0xfff0d0,
        fogColor: 0x9ac8a0,
        fogDensity: 0.0016,
        skyTop: 0x0a2418,
        skyBottom: 0xcfe8b0,
        killY: -22,
      }, 1);
      buildBattleRoyale(b, disposables, opts?.dropCount ?? 120);
      result = b.finish();
      break;
    }
    case 'custom': {
      const stage = getPendingCustomStage() ?? opts?.customStage;
      if (stage) {
        const out = buildCustomStage(stage, scene, physics);
        return { result: out.result, dispose: () => { scene.remove(out.builder.root); physics.clearLevel(); } };
      }
      const fb = parseStage({
        id: 'fallback', schemaVersion: 1, name: 'EMPTY', description: '', author: 'SYSTEM',
        createdAt: 0, updatedAt: 0, revision: 1,
        bounds: { minX: -24, maxX: 24, minZ: -24, maxZ: 24 }, floorY: 0, accent: 0x2fe6ff,
        modes: [], placements: [
          { id: 'f1', prefab: 'floor_large', pos: [0, 0, 0], rotY: 0, scale: [12, 1, 12] },
          { id: 'f2', prefab: 'spawn_cyan', pos: [-14, 0, 0], rotY: Math.PI / 2, scale: [1, 1, 1] },
          { id: 'f3', prefab: 'spawn_amber', pos: [14, 0, 0], rotY: -Math.PI / 2, scale: [1, 1, 1] },
        ],
      });
      if (fb) {
        const out = buildCustomStage(fb, scene, physics);
        return { result: out.result, dispose: () => { scene.remove(out.builder.root); physics.clearLevel(); } };
      }
      b = new MapBuilder(scene, physics, {
        accent: 0x2fe6ff, sunDir: [-0.4, 0.84, 0.36], ambientColor: 0x6fa8d8,
        sunColor: 0xfff0d8, fogColor: 0x5aa8e0, fogDensity: 0.0048,
        skyTop: 0x071c3c, skyBottom: 0x9fe2ff, killY: -12,
      }, 1.4, 1.5);
      buildSkyline(b, disposables);
      result = b.finish();
      break;
    }
    case 'skyline':
    default: {
      b = new MapBuilder(scene, physics, {
        accent: 0x2fe6ff,
        sunDir: [-0.4, 0.84, 0.36],
        ambientColor: 0x6fa8d8,
        sunColor: 0xfff0d8,
        fogColor: 0x5aa8e0,
        fogDensity: 0.0048,
        skyTop: 0x071c3c,
        skyBottom: 0x9fe2ff,
        killY: -12,
      }, 1.4, 1.5);
      buildSkyline(b, disposables);
      result = b.finish();
      break;
    }
  }

  // REVIVAL RAIL SYSTEM: every arena gets left/right revival points + 3 rails each.
  result.revival = buildRevivalLayout(id, result.bounds);

  const innerUpdate = result.update;
  result.update = innerUpdate;
  const builder = b;
  return {
    result,
    dispose: () => {
      builder.dispose();
      disposables.forEach((d) => d.dispose());
    },
  };
};

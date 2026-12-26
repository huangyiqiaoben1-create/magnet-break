// ---------------------------------------------------------------------------
// MAGNET BREAK — rail path spline sampling
//
// Shared Catmull-Rom (uniform) spline through the stage's rail control
// points, arc-length resampled into a dense polyline. The SAME sampled data
// drives the editor preview, the in-match rail visuals and the ride logic —
// what you see is exactly what you ride.
// ---------------------------------------------------------------------------

import type { RailPathDef, RailPathPoint } from './stage';
import { railTypeById } from './stage';
import type { RailPathRuntime } from './types';

/** Default ride speed when a path doesn't override it (~ PLAYER.railRideSpeed). */
export const RAIL_PATH_DEFAULT_SPEED = 22;
/** Target spacing between resampled points (world units). */
const SAMPLE_STEP = 0.8;
/** Minimum samples per control-point span. */
const MIN_SAMPLES_PER_SPAN = 6;

const sub = (a: RailPathPoint, b: RailPathPoint): RailPathPoint => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: RailPathPoint, b: RailPathPoint): RailPathPoint => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: RailPathPoint, s: number): RailPathPoint => [a[0] * s, a[1] * s, a[2] * s];
const lerp = (a: RailPathPoint, b: RailPathPoint, t: number): RailPathPoint => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const dist = (a: RailPathPoint, b: RailPathPoint): number =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Catmull-Rom segment between p1 and p2 with neighbours p0/p3.
 *  `tension` scales the curve's departure from the chord (1 = classic CR). */
function crPoint(p0: RailPathPoint, p1: RailPathPoint, p2: RailPathPoint, p3: RailPathPoint, t: number, tension: number): RailPathPoint {
  const t2 = t * t, t3 = t2 * t;
  const m1 = mul(sub(p2, p0), 0.5 * tension);
  const m2 = mul(sub(p3, p1), 0.5 * tension);
  // cubic Hermite basis
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  return [
    h00 * p1[0] + h10 * m1[0] + h01 * p2[0] + h11 * m2[0],
    h00 * p1[1] + h10 * m1[1] + h01 * p2[1] + h11 * m2[1],
    h00 * p1[2] + h10 * m1[2] + h01 * p2[2] + h11 * m2[2],
  ];
}

/**
 * Sample a rail path def into an arc-length-parameterized runtime curve.
 * Returns null when the path is degenerate (all points coincident).
 */
export function sampleRailPath(def: RailPathDef): RailPathRuntime | null {
  const pts = def.points;
  const n = pts.length;
  if (n < 2) return null;
  const tension = def.tension ?? 1;
  const closed = def.closed === true && n >= 3;
  const spans = closed ? n : n - 1;

  // dense polyline through every span
  const dense: RailPathPoint[] = [pts[0].slice() as RailPathPoint];
  for (let i = 0; i < spans; i++) {
    const i0 = closed ? (i - 1 + n) % n : Math.max(0, i - 1);
    const i1 = i;
    const i2 = closed ? (i + 1) % n : Math.min(n - 1, i + 1);
    const i3 = closed ? (i + 2) % n : Math.min(n - 1, i + 2);
    const p0 = pts[i0], p1 = pts[i1], p2 = pts[i2], p3 = pts[i3];
    const segLen = dist(p1, p2);
    const samples = Math.max(MIN_SAMPLES_PER_SPAN, Math.ceil(segLen / SAMPLE_STEP));
    for (let j = 1; j <= samples; j++) {
      dense.push(crPoint(p0, p1, p2, p3, j / samples, tension));
    }
  }
  if (closed) dense.pop(); // last sample duplicates the start

  // arc-length resample at ~SAMPLE_STEP
  const cumDense: number[] = [0];
  for (let i = 1; i < dense.length; i++) cumDense.push(cumDense[i - 1] + dist(dense[i - 1], dense[i]));
  const total = cumDense[cumDense.length - 1];
  if (total < 0.5) return null;

  const outPts: RailPathPoint[] = [];
  const outCum: number[] = [];
  let di = 0;
  const count = Math.max(2, Math.ceil(total / SAMPLE_STEP) + 1);
  for (let k = 0; k < count; k++) {
    const s = Math.min(total, (k / (count - 1)) * total);
    while (di < cumDense.length - 2 && cumDense[di + 1] < s) di++;
    const segStart = cumDense[di], segEnd = cumDense[di + 1];
    const t = segEnd > segStart ? (s - segStart) / (segEnd - segStart) : 0;
    outPts.push(lerp(dense[di], dense[di + 1], t));
    outCum.push(s);
  }
  outCum[outCum.length - 1] = total;

  // tangents from neighbours (central difference on the resampled polyline)
  const m = outPts.length;
  const tan: RailPathPoint[] = [];
  for (let i = 0; i < m; i++) {
    const a = outPts[Math.max(0, i - 1)];
    const b = outPts[Math.min(m - 1, i + 1)];
    const d = sub(b, a);
    const l = Math.hypot(d[0], d[1], d[2]) || 1;
    tan.push([d[0] / l, d[1] / l, d[2] / l]);
  }

  const type = railTypeById(def.railType);
  return {
    pts: outPts,
    tan,
    cum: outCum,
    length: total,
    speed: (def.speed ?? RAIL_PATH_DEFAULT_SPEED) * type.speedMul,
    reverse: def.reverse === true,
    railType: type.id,
    bank: THREE_CLAMP_BANK(def.bank),
    linkEnd: -1,
    linkStart: -1,
  };
}

const THREE_CLAMP_BANK = (deg: number | undefined): number =>
  Math.min(Math.PI / 3, Math.max(0, ((deg ?? 34) * Math.PI) / 180));

/**
 * Resolve path-to-path continuations (junctions/merges). For every path,
 * linkEnd = index of the path whose START is nearest this path's END
 * (within LINK_DIST), preferring tangent alignment; linkStart is the mirror
 * for backward travel. Mutates the runtimes; call once after sampling all.
 */
export function resolveRailLinks(rts: RailPathRuntime[], maxDist = 3.0): void {
  const endTan = (rt: RailPathRuntime): RailPathPoint => rt.tan[rt.tan.length - 1];
  const startTan = (rt: RailPathRuntime): RailPathPoint => rt.tan[0];
  for (let i = 0; i < rts.length; i++) {
    const a = rts[i];
    let bestEnd = -1, bestEndScore = Infinity;
    let bestStart = -1, bestStartScore = Infinity;
    for (let j = 0; j < rts.length; j++) {
      if (j === i) continue;
      const b = rts[j];
      // end of a -> start of b
      const dEnd = dist(a.pts[a.pts.length - 1], b.pts[0]);
      if (dEnd < maxDist) {
        const ta = endTan(a), tb = startTan(b);
        const align = ta[0] * tb[0] + ta[1] * tb[1] + ta[2] * tb[2];
        const score = dEnd - align * 1.5;
        if (score < bestEndScore) { bestEndScore = score; bestEnd = j; }
      }
      // start of a -> end of b (backward continuation)
      const dStart = dist(a.pts[0], b.pts[b.pts.length - 1]);
      if (dStart < maxDist) {
        const ta = startTan(a), tb = endTan(b);
        const align = ta[0] * tb[0] + ta[1] * tb[1] + ta[2] * tb[2];
        const score = dStart - align * 1.5;
        if (score < bestStartScore) { bestStartScore = score; bestStart = j; }
      }
    }
    a.linkEnd = bestEnd;
    a.linkStart = bestStart;
  }
}

/** Position + unit tangent at arc distance s (clamped to [0, length]). */
export function railPathPointAt(rt: RailPathRuntime, s: number): { pos: RailPathPoint; tan: RailPathPoint } {
  const sc = Math.min(rt.length, Math.max(0, s));
  const cum = rt.cum;
  // binary search
  let lo = 0, hi = cum.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= sc) lo = mid; else hi = mid;
  }
  const segLen = cum[hi] - cum[lo] || 1;
  const t = (sc - cum[lo]) / segLen;
  const a = rt.pts[lo], b = rt.pts[hi];
  const pos: RailPathPoint = [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
  // tangent: lerp neighbouring tangents for smoothness
  const ta = rt.tan[lo], tb = rt.tan[hi];
  const tx = ta[0] + (tb[0] - ta[0]) * t;
  const ty = ta[1] + (tb[1] - ta[1]) * t;
  const tz = ta[2] + (tb[2] - ta[2]) * t;
  const l = Math.hypot(tx, ty, tz) || 1;
  return { pos, tan: [tx / l, ty / l, tz / l] };
}

/** Nearest arc distance on the path to a world point (coarse-to-fine). */
export function railPathNearestS(rt: RailPathRuntime, p: RailPathPoint, maxDist = 2.5): { s: number; dist: number } | null {
  let bestS = 0, bestD = Infinity;
  const pts = rt.pts;
  const step = 4; // coarse scan every ~3.2 m
  for (let i = 0; i < pts.length; i += step) {
    const q = pts[i];
    const d = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    if (d < bestD) { bestD = d; bestS = rt.cum[i]; }
  }
  // refine around best
  const s0 = Math.max(0, bestS - SAMPLE_STEP * step), s1 = Math.min(rt.length, bestS + SAMPLE_STEP * step);
  for (let s = s0; s <= s1; s += 0.4) {
    const { pos } = railPathPointAt(rt, s);
    const d = Math.hypot(pos[0] - p[0], pos[1] - p[1], pos[2] - p[2]);
    if (d < bestD) { bestD = d; bestS = s; }
  }
  return bestD <= maxDist ? { s: bestS, dist: bestD } : null;
}

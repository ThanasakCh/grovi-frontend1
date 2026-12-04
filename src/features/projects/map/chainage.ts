import type { Position } from "geojson";

// Metric line maths shared by the map (km ticks, coloured segments) and the dashboard (chainage of layer
// features). Pure functions: no map, no network (unit-tested in chainage.test.ts).

const A = 6378137;
const E2 = 0.00669437999014;
const RAD = Math.PI / 180;

/**
 * The backend measures chainage in UTM metres. A spherical (turf) length is ~0.5 % longer for a
 * north–south line at 19°N, so km ticks would drift. Use ellipsoidal radii at the line's mid latitude
 * and the UTM point scale factor instead (error ≪ 0.05 % over a 30 km line).
 */
function frame(coords: Position[]) {
  const lat0 = coords.reduce((s, c) => s + c[1], 0) / coords.length;
  const lng0 = coords.reduce((s, c) => s + c[0], 0) / coords.length;
  const sin = Math.sin(lat0 * RAD);
  const w = Math.sqrt(1 - E2 * sin * sin);
  const M = (A * (1 - E2)) / (w * w * w);
  const N = A / w;
  const zone = Math.floor((lng0 + 180) / 6) + 1;
  const cm = zone * 6 - 183;
  const dl = (lng0 - cm) * RAD * Math.cos(lat0 * RAD);
  const k = 0.9996 * (1 + (dl * dl) / 2);
  return { kx: N * Math.cos(lat0 * RAD) * RAD * k, ky: M * RAD * k };
}

export function metricLine(coords: Position[]) {
  const { kx, ky } = frame(coords);
  const cum = [0];
  for (let i = 1; i < coords.length; i += 1) {
    const dx = (coords[i][0] - coords[i - 1][0]) * kx;
    const dy = (coords[i][1] - coords[i - 1][1]) * ky;
    cum.push(cum[i - 1] + Math.hypot(dx, dy));
  }
  const at = (d: number): { pos: Position; i: number } => {
    const dd = Math.max(0, Math.min(cum[cum.length - 1], d));
    let i = 1;
    while (i < cum.length - 1 && cum[i] < dd) i += 1;
    const seg = cum[i] - cum[i - 1] || 1;
    const f = (dd - cum[i - 1]) / seg;
    const a = coords[i - 1];
    const b = coords[i];
    return { pos: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], i };
  };
  const slice = (d0: number, d1: number): Position[] => {
    const s0 = at(d0);
    const s1 = at(d1);
    const mid = coords.slice(s0.i, s1.i).filter((_, j) => cum[s0.i + j] > d0 && cum[s0.i + j] < d1);
    return [s0.pos, ...mid, s1.pos];
  };
  /**
   * Nearest point of the line to `pt` (lng, lat): its chainage in metres from the first vertex and the
   * offset (perpendicular or end distance) in metres, in the same metric frame as the km ticks.
   */
  const nearest = (pt: Position): { chainage_m: number; offset_m: number } => {
    let best = { chainage_m: 0, offset_m: Infinity };
    for (let i = 1; i < coords.length; i += 1) {
      const ax = (coords[i - 1][0] - pt[0]) * kx;
      const ay = (coords[i - 1][1] - pt[1]) * ky;
      const bx = (coords[i][0] - pt[0]) * kx;
      const by = (coords[i][1] - pt[1]) * ky;
      const vx = bx - ax;
      const vy = by - ay;
      const len2 = vx * vx + vy * vy;
      const t = len2 ? Math.max(0, Math.min(1, -(ax * vx + ay * vy) / len2)) : 0;
      const d = Math.hypot(ax + vx * t, ay + vy * t);
      if (d < best.offset_m) best = { chainage_m: cum[i - 1] + t * (cum[i] - cum[i - 1]), offset_m: d };
    }
    return best;
  };
  return { length: cum[cum.length - 1], at, slice, nearest };
}

/** Chainage (m from the line's start) and distance from the line (m) of a point; null for a bad line. */
export function nearestChainage(line: Position[], pt: Position): { chainage_m: number; offset_m: number } | null {
  if (line.length < 2 || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) return null;
  return metricLine(line).nearest(pt);
}

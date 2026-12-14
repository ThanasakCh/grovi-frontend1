import type { Position } from "geojson";
import type { PointShape, Segment } from "../types";
import { lineMeasure, polygonMeasure, roundPosition, toUtm } from "./measure";

// Areas drawn on the map ("วาดพื้นที่"): pure helpers, no map, no DOM (areaShape.test.ts). Lengths and areas come
// from measure.ts (UTM 47N, shared with the map tools); the server measures the saved shape again the same way.

/** The backend refuses rings with more vertices (services/point_geometry.py). */
export const MAX_VERTICES = 500;

const r7 = (v: number) => Number(v.toFixed(7));
const same = (a: Position, b: Position) => r7(a[0]) === r7(b[0]) && r7(a[1]) === r7(b[1]);

/** Corners rounded to 7 decimals (~1 cm) with repeated neighbours dropped (also last = first). */
export function cleanVertices(vertices: Position[]): Position[] {
  const out: Position[] = [];
  for (const v of vertices) {
    const p = roundPosition(v);
    if (!out.length || !same(out[out.length - 1], p)) out.push(p);
  }
  while (out.length > 1 && same(out[0], out[out.length - 1])) out.pop();
  return out;
}

/** GeoJSON Polygon with one closed ring (first corner repeated last), as the API wants it. */
export function toPolygon(vertices: Position[]): PointShape {
  const v = cleanVertices(vertices);
  return { type: "Polygon", coordinates: [[...v, v[0]]] };
}

/** The corners of a saved shape: a polygon's outer ring without the closing repeat, a line's vertices. */
export function verticesOf(shape: PointShape | null | undefined): Position[] {
  if (!shape) return [];
  if (shape.type === "LineString") return shape.coordinates.map((c) => [c[0], c[1]]);
  const ring = shape.coordinates[0] ?? [];
  return cleanVertices(ring.map((c) => [c[0], c[1]]));
}

/** Area-weighted centroid (falls back to the mean of the corners for a degenerate ring): this device's
 *  stand-in for the server's representative point (queued areas, the offline map). */
export function centroidOf(vertices: Position[]): { lng: number; lat: number } {
  const v = cleanVertices(vertices);
  if (!v.length) return { lng: 0, lat: 0 };
  const [x0, y0] = v[0];
  let a2 = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < v.length; i += 1) {
    const [xi, yi] = [v[i][0] - x0, v[i][1] - y0];
    const [xj, yj] = [v[(i + 1) % v.length][0] - x0, v[(i + 1) % v.length][1] - y0];
    const c = xi * yj - xj * yi;
    a2 += c;
    cx += (xi + xj) * c;
    cy += (yi + yj) * c;
  }
  if (Math.abs(a2) < 1e-14) {
    return { lng: v.reduce((s, p) => s + p[0], 0) / v.length, lat: v.reduce((s, p) => s + p[1], 0) / v.length };
  }
  return { lng: x0 + cx / (3 * a2), lat: y0 + cy / (3 * a2) };
}

function orient(a: Position, b: Position, c: Position) {
  const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  return Math.abs(v) < 1e-18 ? 0 : Math.sign(v);
}
function onSeg(a: Position, b: Position, p: Position) {
  return Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1]);
}
/** Segments ab and cd touch or cross. */
export function segmentsCross(a: Position, b: Position, c: Position, d: Position): boolean {
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  return (o1 === 0 && onSeg(a, b, c)) || (o2 === 0 && onSeg(a, b, d)) || (o3 === 0 && onSeg(c, d, a)) || (o4 === 0 && onSeg(c, d, b));
}

/** The closed ring through these corners has two edges that cross (or touch away from their shared corner). */
export function selfIntersects(vertices: Position[]): boolean {
  const v = cleanVertices(vertices);
  const n = v.length;
  if (n < 4) return false;
  for (let i = 0; i < n; i += 1) {
    const a = v[i];
    const b = v[(i + 1) % n];
    for (let j = i + 1; j < n; j += 1) {
      // Neighbouring edges share a corner: skip them (edge n-1 and edge 0 are neighbours too).
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;
      if (segmentsCross(a, b, v[j], v[(j + 1) % n])) return true;
    }
  }
  return false;
}

/** Smallest area the server accepts (services/point_geometry.py MIN_AREA_M2): below it a queued area would be refused. */
export const MIN_AREA_M2 = 0.1;

export type ShapeProblem = "need3" | "selfCross" | "tooMany";
/** Why these corners cannot be saved as an area yet (null = they can). */
export function shapeProblem(vertices: Position[]): ShapeProblem | null {
  const v = cleanVertices(vertices);
  if (v.length < 3) return "need3";
  if (v.length > MAX_VERTICES) return "tooMany";
  if (selfIntersects(v)) return "selfCross";
  if (polygonMeasure(v).area < MIN_AREA_M2) return "need3"; // (nearly) three corners on one line
  return null;
}

/** The centreline in UTM 47N with its running length, computed once per centreline array (the live figures ask
 *  for it on every pointer move and map frame; the centreline array itself is not changed in place). */
const projected = new WeakMap<Position[], { line: { e: number; n: number }[]; cum: number[] }>();
export function projectedLine(centerline: Position[]): { line: { e: number; n: number }[]; cum: number[] } {
  let p = projected.get(centerline);
  if (!p) {
    const line = centerline.map((c) => toUtm(c[0], c[1]));
    const cum = [0];
    for (let i = 1; i < line.length; i += 1) cum.push(cum[i - 1] + Math.hypot(line[i].e - line[i - 1].e, line[i].n - line[i - 1].n));
    p = { line, cum };
    projected.set(centerline, p);
  }
  return p;
}

/** Chainage range (m along the canal centreline) covered by the corners, or null without a centreline. Measured
 *  like the server: the line and the corners in UTM 47N, each corner projected onto the nearest segment. */
export function chainageRange(vertices: Position[], centerline: Position[] | null | undefined): { from: number; to: number } | null {
  if (!centerline || centerline.length < 2 || !vertices.length) return null;
  const { line, cum } = projectedLine(centerline);
  const along = (p: Position) => {
    const u = toUtm(p[0], p[1]);
    let best = { d: Infinity, m: 0 };
    for (let i = 1; i < line.length; i += 1) {
      const ax = line[i - 1].e; const ay = line[i - 1].n;
      const vx = line[i].e - ax; const vy = line[i].n - ay;
      const len2 = vx * vx + vy * vy;
      const t = len2 ? Math.max(0, Math.min(1, ((u.e - ax) * vx + (u.n - ay) * vy) / len2)) : 0;
      const d = Math.hypot(ax + vx * t - u.e, ay + vy * t - u.n);
      if (d < best.d) best = { d, m: cum[i - 1] + t * (cum[i] - cum[i - 1]) };
    }
    return best.m;
  };
  let from = Infinity;
  let to = -Infinity;
  for (const v of vertices) {
    const m = along(v);
    from = Math.min(from, m);
    to = Math.max(to, m);
  }
  return Number.isFinite(from) ? { from, to } : null;
}

/** The canal reach (settings.segments) a chainage falls in. */
export function segmentAt(segments: Segment[] | null | undefined, m: number | null | undefined): Segment | null {
  if (m === null || m === undefined || !Number.isFinite(m)) return null;
  return (segments ?? []).find((s) => m >= s.start_m && m < s.end_m) ?? (segments ?? []).find((s) => m >= s.start_m && m <= s.end_m) ?? null;
}

/** Everything the drawing panel shows for a set of corners (closed ring), in UTM 47N. */
export function areaFigures(vertices: Position[], centerline?: Position[] | null) {
  const v = cleanVertices(vertices);
  const poly = v.length >= 3 ? polygonMeasure(v) : null;
  const line = v.length >= 2 ? lineMeasure(v) : null;
  const range = chainageRange(v, centerline);
  return {
    corners: v.length,
    area: poly?.area ?? 0,
    // Two corners: the one side drawn so far (no closing side yet).
    perimeter: poly ? poly.perimeter : line?.total ?? 0,
    sides: poly ? poly.sides : line?.segments ?? [],
    range,
    centroid: v.length ? centroidOf(v) : null,
  };
}

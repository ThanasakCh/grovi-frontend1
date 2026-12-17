import type { Polygon } from "../types";

// Small geodesy helpers for limits the server also checks (plot ≤ 25 km², area job ≤ 100 km², ≤ 2,000 vertices).

const R = 6378137;
const rad = (d: number) => (d * Math.PI) / 180;

/** Area of a lon/lat ring in m² on the sphere (good to a fraction of a percent at plot sizes). */
export function ringAreaM2(ring: number[][]): number {
  if (ring.length < 4) return 0;
  let total = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[i + 1];
    total += rad(x2 - x1) * (2 + Math.sin(rad(y1)) + Math.sin(rad(y2)));
  }
  return Math.abs((total * R * R) / 2);
}

/** Outer ring minus holes, in km². */
export function polygonAreaKm2(p: Polygon): number {
  const [outer, ...holes] = p.coordinates;
  const a = ringAreaM2(outer ?? []) - holes.reduce((s, h) => s + ringAreaM2(h), 0);
  return Math.max(0, a) / 1e6;
}

export const vertexCount = (p: Polygon) => p.coordinates.reduce((s, r) => s + Math.max(0, r.length - 1), 0);

/** Close a ring of corners (first point repeated at the end). */
export function closeRing(corners: number[][]): number[][] {
  if (!corners.length) return [];
  const [a] = corners;
  const z = corners[corners.length - 1];
  return a[0] === z[0] && a[1] === z[1] ? corners.slice() : [...corners, a];
}

export const polygonFromCorners = (corners: number[][]): Polygon => ({ type: "Polygon", coordinates: [closeRing(corners)] });

/** A box from two opposite corners. */
export function boxPolygon(a: number[], b: number[]): Polygon {
  const [x1, x2] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])];
  const [y1, y2] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
  return polygonFromCorners([[x1, y1], [x2, y1], [x2, y2], [x1, y2]]);
}

export const validLonLat = (lon: number, lat: number) =>
  Number.isFinite(lon) && Number.isFinite(lat) && lon >= -180 && lon <= 180 && lat >= -90 && lat <= 90;

export type ShapeIssue = "too_few" | "bad_coord" | "too_many_vertices" | "too_large" | "zero_area";

/** Why a polygon would be refused (first reason), or null when it looks fine. */
export function polygonIssue(p: Polygon, maxKm2: number, maxVertices: number): ShapeIssue | null {
  const outer = p.coordinates[0];
  if (!outer || outer.length < 4) return "too_few";
  for (const ring of p.coordinates) for (const c of ring) if (!Array.isArray(c) || c.length < 2 || !validLonLat(c[0], c[1])) return "bad_coord";
  if (vertexCount(p) > maxVertices) return "too_many_vertices";
  const km2 = polygonAreaKm2(p);
  if (km2 <= 0) return "zero_area";
  if (km2 > maxKm2) return "too_large";
  return null;
}

export function bboxOf(coords: number[][]): [number, number, number, number] | null {
  if (!coords.length) return null;
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of coords) {
    w = Math.min(w, x);
    s = Math.min(s, y);
    e = Math.max(e, x);
    n = Math.max(n, y);
  }
  return [w, s, e, n];
}

export const fmtKm2 = (km2: number, lang: "TH" | "EN" = "EN") =>
  km2 < 1
    ? `${(km2 * 100).toLocaleString("en-US", { maximumFractionDigits: 1 })} ${lang === "TH" ? "เฮกตาร์" : "ha"}`
    : `${km2.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${lang === "TH" ? "ตร.กม." : "km²"}`;

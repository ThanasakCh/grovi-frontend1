import * as turf from "@turf/turf";
import type { Feature, FeatureCollection, LineString, Position } from "geojson";
import * as api from "../projectsApi";
import type { Layer, Segment } from "../types";

// ------------------------------------------------------------------ layer geojson cache

// LRU over decoded layer GeoJSON (a 25 MB layer is several times that in JS objects on a phone).
const CACHE_MAX_BYTES = 40 * 1024 * 1024;
const CACHE_MAX_ENTRIES = 12;
interface CacheEntry {
  promise: Promise<FeatureCollection>;
  bytes: number;
}
const cache = new Map<string, CacheEntry>();

/** Cheap size estimate (~JSON bytes) without stringifying: coordinates + a per-feature property guess. */
function estimateBytes(fc: FeatureCollection): number {
  let numbers = 0;
  const walk = (c: unknown): void => {
    if (typeof c === "number") numbers += 1;
    else if (Array.isArray(c)) for (const x of c) walk(x);
  };
  let props = 0;
  for (const f of fc.features) {
    const g = f.geometry as { coordinates?: unknown; geometries?: { coordinates?: unknown }[] } | null;
    if (g?.coordinates) walk(g.coordinates);
    else g?.geometries?.forEach((x) => walk(x.coordinates));
    props += f.properties ? Object.keys(f.properties).length : 0;
  }
  return numbers * 12 + props * 48 + fc.features.length * 64;
}

function evict(keep: string) {
  let total = 0;
  cache.forEach((e) => (total += e.bytes));
  for (const [key, entry] of cache) {
    if (total <= CACHE_MAX_BYTES && cache.size <= CACHE_MAX_ENTRIES) break;
    if (key === keep || entry.bytes === 0) continue; // never drop the newest or a pending load
    cache.delete(key);
    total -= entry.bytes;
  }
}

export function fetchLayerGeojson(projectId: string, layer: Pick<Layer, "id" | "updated_at">): Promise<FeatureCollection> {
  const key = `${layer.id}:${layer.updated_at}`;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key); // move to the most-recently-used end
    cache.set(key, hit);
    return hit.promise;
  }
  // An older version of this layer is never needed again.
  for (const k of cache.keys()) if (k.startsWith(`${layer.id}:`)) cache.delete(k);
  const entry: CacheEntry = { promise: Promise.resolve({ type: "FeatureCollection", features: [] }), bytes: 0 };
  entry.promise = api.getLayer(projectId, layer.id).then((l) => {
    const fc = l.geojson ?? { type: "FeatureCollection", features: [] };
    if (cache.get(key) === entry) {
      entry.bytes = Math.max(1, estimateBytes(fc));
      evict(key);
    }
    return fc;
  });
  entry.promise.catch(() => {
    if (cache.get(key) === entry) cache.delete(key);
  });
  cache.set(key, entry);
  return entry.promise;
}

// ------------------------------------------------------------------ lines

const same = (a: Position, b: Position) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;

/** Mirror of the backend rule: LineString as is; MultiLineString merged end-to-end, else longest part. */
export function toCenterline(feature: Feature | undefined): Feature<LineString> | null {
  if (!feature?.geometry) return null;
  const g = feature.geometry;
  if (g.type === "LineString") return turf.lineString(g.coordinates.map((c) => [c[0], c[1]]));
  if (g.type !== "MultiLineString" || !g.coordinates.length) return null;
  const parts = g.coordinates.map((p) => p.map((c) => [c[0], c[1]]));
  // greedy merge of parts that touch end-to-start (either direction)
  let merged = parts[0].slice();
  const rest = parts.slice(1);
  let progress = true;
  while (rest.length && progress) {
    progress = false;
    for (let i = 0; i < rest.length; i += 1) {
      const p = rest[i];
      if (same(merged[merged.length - 1], p[0])) merged = merged.concat(p.slice(1));
      else if (same(merged[merged.length - 1], p[p.length - 1])) merged = merged.concat(p.slice().reverse().slice(1));
      else if (same(merged[0], p[p.length - 1])) merged = p.slice(0, -1).concat(merged);
      else if (same(merged[0], p[0])) merged = p.slice(1).reverse().concat(merged);
      else continue;
      rest.splice(i, 1);
      progress = true;
      break;
    }
  }
  if (!rest.length) return turf.lineString(merged);
  const longest = parts.reduce((best, p) => (turf.length(turf.lineString(p)) > turf.length(turf.lineString(best)) ? p : best));
  return turf.lineString(longest);
}

export function isLineGeometry(type: string | undefined) {
  return type === "LineString" || type === "MultiLineString";
}

export function lineFeatures(fc: FeatureCollection) {
  return fc.features
    .map((f, index) => ({ f, index }))
    .filter(({ f }) => isLineGeometry(f.geometry?.type));
}

/**
 * A feature's display name (popup titles, the centreline picker), in this order:
 * 1. the first non-empty of ชื่อ / name / Name / NAME / title / label (text or number);
 * 2. the first field, in the file's attribute order, whose key starts with "ชื่อ" (ชื่อจุด, ชื่อจุดตามบทความ, …);
 * 3. the layer's map label field (a code such as "P.1" or a sample number is a label, not a name);
 * 4. the first field of the file's attribute order;
 * 5. KML layer / Layer / folder; else `fallback`.
 */
export function featureName(f: Feature, fallback: string, style?: { label_field?: string | null; field_order?: string[] } | null) {
  const p = (f.properties ?? {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : null);
  const order = style?.field_order?.length ? style.field_order : Object.keys(p);
  const candidates = [
    ...["ชื่อ", "name", "Name", "NAME", "title", "label"].map((k) => p[k]),
    ...order.filter((k) => k.startsWith("ชื่อ")).map((k) => p[k]),
    style?.label_field ? p[style.label_field] : undefined,
    order.length ? p[order[0]] : undefined,
    ...["layer", "Layer", "folder"].map((k) => p[k]),
  ];
  for (const c of candidates) {
    const t = text(c);
    if (t) return t;
  }
  return fallback;
}

// ------------------------------------------------------------------ metric line (matches backend UTM chainage)

const A = 6378137;
const E2 = 0.00669437999014;
const RAD = Math.PI / 180;

/**
 * The backend measures chainage in UTM metres. A spherical (turf) length is ~0.5 % longer for a
 * north–south line at 19°N, so km ticks would drift. Use ellipsoidal radii at the line's mid latitude
 * and the UTM point scale factor instead (error ≪ 0.05 % over a 30 km line).
 */
function metricLine(coords: Position[]) {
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
  const kx = N * Math.cos(lat0 * RAD) * RAD * k;
  const ky = M * RAD * k;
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
  return { length: cum[cum.length - 1], at, slice };
}

/** Centerline split into coloured segments + km tick points. */
export function centerlineDecor(line: Feature<LineString>, segments: Segment[], kmPrefix: string) {
  const m = metricLine(line.geometry.coordinates);
  const lengthKm = m.length / 1000;
  const segFeatures: Feature[] = [];
  for (const s of segments) {
    const a = Math.max(0, s.start_m);
    const b = Math.min(m.length, s.end_m);
    if (b <= a) continue;
    segFeatures.push(turf.lineString(m.slice(a, b), { key: s.key, name: s.name, color: s.color }));
  }
  const ticks: Feature[] = [];
  for (let k = 0; k <= Math.floor(lengthKm); k += 1) {
    ticks.push(turf.point(m.at(k * 1000).pos, { km: k, label: `${kmPrefix} ${k}`, major: k % 5 === 0 }));
  }
  return {
    lengthKm,
    segments: turf.featureCollection(segFeatures),
    ticks: turf.featureCollection(ticks),
  };
}

export function lineLengthKm(f: Feature) {
  const g = f.geometry;
  if (!g) return 0;
  if (g.type === "LineString") return metricLine(g.coordinates).length / 1000;
  if (g.type === "MultiLineString") return g.coordinates.reduce((s, c) => s + (c.length > 1 ? metricLine(c).length : 0), 0) / 1000;
  return 0;
}

/**
 * Run at most `n` jobs at a time, in call order. The map uses it for layer downloads so that turning on a
 * whole group of layers on a phone fetches them a couple at a time instead of all at once (the server also
 * serves only two layer bodies at a time).
 */
export function limitConcurrency(n: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return <T,>(job: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const run = () => {
        active += 1;
        job().then(resolve, reject).finally(() => {
          active -= 1;
          waiting.shift()?.();
        });
      };
      if (active < n) run();
      else waiting.push(run);
    });
}

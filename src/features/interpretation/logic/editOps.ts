import * as turf from "@turf/turf";
import type { Feature, MultiPolygon, Polygon as GjPolygon } from "geojson";
import type { AreaFeature, AreaShape, Confidence, Polygon, ShapeOpBody } from "../types";
import { closeRing, ringAreaM2 } from "./geo";

// Editing the plots of an area job (design Part 3). Every tool is one backend operation on the plots of one round
// (base_round): edit 1→1, new 0→1, delete ≥1→0, split 1→≥2, merge ≥2→1. Undo = DELETE of the operation.
//
// The server lists live shapes only, so a shape that replaced another shape (replaces_shapes) would hide which
// first-pass plots are gone. The page therefore never chains operations: changing a shape again re-does its
// operation from the first-pass plots (undo it, then post one operation that replaces the same plots).

export type Target = { kind: "plot"; index: number } | { kind: "shape"; id: string };
export const sameTarget = (a: Target | null | undefined, b: Target | null | undefined) =>
  Boolean(a && b && a.kind === b.kind && (a.kind === "plot" ? a.index === (b as { index: number }).index : a.id === (b as { id: string }).id));

/** A plot as the edit view shows it: a first-pass plot of the round, or a person's shape on top of it. */
export interface EditPlot {
  target: Target;
  geometry: Polygon;
  /** The person's crop on a shape, else the AI's class of the plot (null on an unanswered shape). */
  key: string | null;
  shape: AreaShape | null;
  feature: AreaFeature | null;
}

/** A round plot that an edit chain replaced (GET /shapes `replaced_features`: also plots whose shape was edited again). */
export interface ReplacedFeature {
  round: number;
  index: number;
}

/** Live shapes made on this round (delete rows included), and the first-pass plot indexes they replace (the live
 * shapes' own `replaces` plus the server's `replaced_features`, which still knows the plots behind a chained edit). */
export function shapesOfRound(shapes: AreaShape[], round: number, replacedFeatures: ReplacedFeature[] = []) {
  const mine = shapes.filter((s) => s.base_round === round);
  const replaced = new Set<number>();
  for (const s of mine) for (const i of s.replaces) replaced.add(i);
  for (const r of replacedFeatures) if (r.round === round) replaced.add(r.index);
  return { mine, replaced, other: shapes.filter((s) => s.base_round !== round && s.geometry).length };
}

/** The plots of a round with the people's edits applied: replaced plots hidden, shapes on top. */
export function effectivePlots(base: AreaFeature[], round: number, shapes: AreaShape[], replacedFeatures: ReplacedFeature[] = []): EditPlot[] {
  const { mine, replaced } = shapesOfRound(shapes, round, replacedFeatures);
  const out: EditPlot[] = [];
  base.forEach((f, index) => {
    if (!replaced.has(index) && f.geometry) out.push({ target: { kind: "plot", index }, geometry: f.geometry, key: f.properties.key, shape: null, feature: f });
  });
  for (const s of mine) if (s.geometry) out.push({ target: { kind: "shape", id: s.id }, geometry: s.geometry, key: s.crop_key, shape: s, feature: null });
  return out;
}

// ------------------------------------------------------------------------------------------ planning an operation

export interface NewShape {
  geometry: Polygon;
  crop_key?: string | null;
  confidence?: Confidence | null;
  note?: string | null;
}
export interface OpPlan {
  /** One shape id per operation to undo first (DELETE), oldest first. */
  undo: string[];
  /** The operations to post, in order. */
  post: ShapeOpBody[];
  /** The undone operations as they were, to post again when this plan is undone or fails half-way. */
  restore: ShapeOpBody[];
}
export type PlanError = "cannotCombine" | "chained" | "nothing";

/** An operation as it was posted (to post it again). */
export function opBody(rows: AreaShape[]): ShapeOpBody {
  const r = rows[0];
  return {
    op: r.op,
    base_round: r.base_round,
    replaces: [...new Set(rows.flatMap((x) => x.replaces))],
    replaces_shapes: [],
    shapes: rows.filter((x) => x.geometry).map((x) => ({ geometry: x.geometry as Polygon, crop_key: x.crop_key, confidence: x.confidence, note: x.note })),
  };
}

/**
 * The operation(s) that replace `targets` with `outputs` on `round`. Shapes among the targets are re-done from the
 * first-pass plots: their operations are undone, their untouched sibling pieces are kept as outputs, and the plots
 * they replaced join the sources. The kind follows from the counts.
 */
export function planOp(targets: Target[], outputs: NewShape[], round: number, live: AreaShape[]): OpPlan | PlanError {
  const indexes = new Set<number>();
  const opIds: string[] = [];
  for (const t of targets) {
    if (t.kind === "plot") indexes.add(t.index);
    else {
      const s = live.find((x) => x.id === t.id);
      if (!s) return "nothing";
      if (!opIds.includes(s.op_id)) opIds.push(s.op_id);
    }
  }
  const groups = opIds.map((id) => live.filter((x) => x.op_id === id));
  if (groups.some((g) => g.some((x) => x.replaces_shapes.length > 0 || x.base_round !== round))) return "chained";
  const targetIds = new Set(targets.flatMap((t) => (t.kind === "shape" ? [t.id] : [])));
  const kept: NewShape[] = [];
  for (const g of groups) {
    for (const x of g) {
      for (const i of x.replaces) indexes.add(i);
      if (x.geometry && !targetIds.has(x.id)) kept.push({ geometry: x.geometry, crop_key: x.crop_key, confidence: x.confidence, note: x.note });
    }
  }
  const outs = [...kept, ...outputs];
  const src = [...indexes].sort((a, b) => a - b);
  const body = (op: ShapeOpBody["op"], shapes: NewShape[], replaces = src): ShapeOpBody => ({ op, base_round: round, replaces, replaces_shapes: [], shapes: shapes.map(clean) });
  let post: ShapeOpBody[];
  if (!outs.length) post = src.length ? [body("delete", [])] : [];
  else if (outs.length === 1) post = [body(src.length === 0 ? "new" : src.length === 1 ? "edit" : "merge", outs)];
  else if (src.length === 1) post = [body("split", outs)];
  else if (src.length === 0) post = outs.map((o) => body("new", [o], []));
  else return "cannotCombine";
  if (!post.length && !groups.length) return "nothing";
  return { undo: groups.map((g) => g[0].id), post, restore: groups.map(opBody) };
}
function clean(s: NewShape): NewShape {
  const out: NewShape = { geometry: s.geometry };
  if (s.crop_key) out.crop_key = s.crop_key;
  if (s.confidence) out.confidence = s.confidence;
  if (s.note) out.note = s.note;
  return out;
}

// ------------------------------------------------------------------------------------------ geometry

type Pt = number[];

/** Problems the server would refuse anyway, checked first: corners, size, crossing sides. */
export type ShapeProblem = "need3" | "tooMany" | "tooSmall" | "selfCross";
export const MIN_SHAPE_M2 = 10;
export const MAX_SHAPE_VERTICES = 2000;
export function shapeProblem(p: Polygon): ShapeProblem | null {
  const ring = p.coordinates[0] ?? [];
  const n = Math.max(0, ring.length - 1);
  if (n < 3) return "need3";
  if (p.coordinates.reduce((s, r) => s + Math.max(0, r.length - 1), 0) > MAX_SHAPE_VERTICES) return "tooMany";
  if (ringSelfCrosses(ring)) return "selfCross";
  if (ringAreaM2(ring) < MIN_SHAPE_M2) return "tooSmall";
  return null;
}

/** Proper crossing of segments ab and cd (touching ends do not count). */
function cross(a: Pt, b: Pt, c: Pt, d: Pt): { t: number; u: number; at: Pt } | null {
  const rx = b[0] - a[0], ry = b[1] - a[1], sx = d[0] - c[0], sy = d[1] - c[1];
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-20) return null;
  const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den;
  const u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { t, u, at: [a[0] + t * rx, a[1] + t * ry] };
}

export function ringSelfCrosses(ring: Pt[]): boolean {
  const n = ring.length - 1;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue; // neighbours share a corner
      const c = cross(ring[i], ring[i + 1], ring[j], ring[j + 1]);
      if (c && c.t > 1e-9 && c.t < 1 - 1e-9) return true;
    }
  }
  return false;
}

export type SplitError = "needLine" | "notAcross" | "tooManyCrossings" | "badPiece";

/**
 * Split a plot with a drawn line that crosses its outer edge exactly twice (draw from outside to outside). Holes
 * go to the piece that holds them.
 */
export function splitPolygon(p: Polygon, line: Pt[]): Polygon[] | SplitError {
  if (line.length < 2) return "needLine";
  const ring = closeRing(p.coordinates[0] ?? []);
  const n = ring.length - 1;
  const hits: { s: number; t: number; e: number; u: number; at: Pt }[] = [];
  for (let s = 0; s < line.length - 1; s++) {
    for (let e = 0; e < n; e++) {
      const c = cross(line[s], line[s + 1], ring[e], ring[e + 1]);
      if (!c) continue;
      // one crossing through a corner is found on both edges: keep the first
      if (hits.some((h) => Math.abs(h.at[0] - c.at[0]) < 1e-12 && Math.abs(h.at[1] - c.at[1]) < 1e-12)) continue;
      hits.push({ s, t: c.t, e, u: c.u, at: c.at });
    }
  }
  if (hits.length < 2) return "notAcross";
  if (hits.length > 2) return "tooManyCrossings";
  hits.sort((a, b) => a.s - b.s || a.t - b.t);
  const [h1, h2] = hits;
  const path: Pt[] = [h1.at, ...line.slice(h1.s + 1, h2.s + 1), h2.at];
  const walk = (from: { e: number; u: number }, to: { e: number; u: number }): Pt[] => {
    // ring corners met going forward from one crossing to the other
    if (from.e === to.e && from.u < to.u) return [];
    const out: Pt[] = [];
    let k = (from.e + 1) % n;
    for (let guard = 0; guard <= n; guard++) {
      out.push(ring[k]);
      if (k === to.e) break;
      k = (k + 1) % n;
    }
    return out;
  };
  const a = [h1.at, ...walk(h1, h2), ...path.slice().reverse().slice(0, -1)];
  const b = [h2.at, ...walk(h2, h1), ...path.slice(0, -1)];
  const pieces: Polygon[] = [a, b].map((r) => ({ type: "Polygon", coordinates: [closeRing(r)] }));
  for (const hole of p.coordinates.slice(1)) {
    const home = pieces.find((pc) => turf.booleanPointInPolygon(hole[0], pc as GjPolygon));
    if (home) home.coordinates.push(hole);
  }
  if (pieces.some((pc) => shapeProblem(pc) !== null)) return "badPiece";
  return pieces;
}

/** Merge neighbouring plots into one; null when they do not touch along an edge. Slivers under 0.5 % are dropped. */
export function mergePolygons(polys: Polygon[]): Polygon | null {
  if (polys.length < 2) return null;
  let u: Feature<GjPolygon | MultiPolygon> | null;
  try {
    u = turf.union(turf.featureCollection(polys.map((g) => turf.feature(g as GjPolygon))));
  } catch {
    return null;
  }
  if (!u) return null;
  if (u.geometry.type === "Polygon") return u.geometry as Polygon;
  const parts = u.geometry.coordinates.map((c) => ({ c, a: ringAreaM2(c[0]) }));
  const total = parts.reduce((s, x) => s + x.a, 0);
  const big = parts.filter((x) => x.a >= total * 0.005);
  return big.length === 1 ? { type: "Polygon", coordinates: big[0].c } : null;
}

// ------------------------------------------------------------------------------------------ corners of one ring

/** Corners of a polygon's outer ring, without the closing repeat. */
export const cornersOf = (p: Polygon): Pt[] => {
  const r = p.coordinates[0] ?? [];
  return r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? r.slice(0, -1) : r.slice();
};
/**
 * Corners to drag: the outer ring as is when it has at most `max` corners, else simplified (Douglas-Peucker, the
 * tolerance doubled until it fits). The engine's smoothed plots have hundreds of points; a person edits the outline.
 */
export function editableCorners(p: Polygon, max = 40): Pt[] {
  const c = cornersOf(p);
  if (c.length <= max) return c;
  let tol = 0.000004; // ≈ 0.4 m
  for (let k = 0; k < 24; k++) {
    const s = turf.simplify(turf.polygon([closeRing(c)]), { tolerance: tol, highQuality: true });
    const r = cornersOf(s.geometry as Polygon);
    if (r.length <= max && r.length >= 3) return r;
    tol *= 2;
  }
  return c.filter((_, i) => i % Math.ceil(c.length / max) === 0);
}
/** The polygon with a new outer ring, holes kept. */
export const withCorners = (p: Polygon, corners: Pt[]): Polygon => ({ type: "Polygon", coordinates: [closeRing(corners), ...p.coordinates.slice(1)] });
export const moveCorner = (c: Pt[], i: number, to: Pt) => c.map((x, k) => (k === i ? to : x));
/** A corner in the middle of the side after corner i. */
export const insertCorner = (c: Pt[], i: number) => {
  const a = c[i], b = c[(i + 1) % c.length];
  return [...c.slice(0, i + 1), [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], ...c.slice(i + 1)];
};
/** Remove a corner; a plot keeps at least three. */
export const deleteCorner = (c: Pt[], i: number) => (c.length <= 3 ? c : c.filter((_, k) => k !== i));
/** Mid-points of every side (the "+" handles that add a corner). */
export const sideMidpoints = (c: Pt[]) => c.map((a, i) => {
  const b = c[(i + 1) % c.length];
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
});

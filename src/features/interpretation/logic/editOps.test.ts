import type { AreaFeature, AreaShape, Polygon } from "../types";
import { cornersOf, deleteCorner, editableCorners, effectivePlots, insertCorner, mergePolygons, moveCorner, opBody, planOp, shapeProblem, sideMidpoints, splitPolygon, withCorners } from "./editOps";
import { ringAreaM2 } from "./geo";

const D = 0.002; // ≈ 220 m
const box = (x: number, y: number, w = D, h = D): Polygon => ({ type: "Polygon", coordinates: [[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]] });
const feat = (g: Polygon, key = "rice"): AreaFeature => ({ type: "Feature", geometry: g, properties: { key, p: 0.8, level: "class" } });
let n = 0;
const shape = (over: Partial<AreaShape>): AreaShape => ({
  id: `s${++n}`, op: "edit", op_id: `op${n}`, base_round: 1, replaces: [], replaces_shapes: [], geometry: box(100, 15), crop_key: null, confidence: null, note: null, created_at: null, updated_at: null, ...over,
});

describe("plots with the edits applied", () => {
  test("replaced plots are hidden and shapes drawn on top; edits of another round stay out", () => {
    const base = [feat(box(100, 15)), feat(box(100.002, 15), "maize"), feat(box(100.004, 15))];
    const shapes = [shape({ op: "edit", replaces: [0], crop_key: "cassava" }), shape({ op: "delete", replaces: [2], geometry: null }), shape({ base_round: 2, replaces: [1] })];
    const p = effectivePlots(base, 1, shapes);
    expect(p.map((x) => x.target)).toEqual([{ kind: "plot", index: 1 }, { kind: "shape", id: shapes[0].id }]);
    expect(p[1].key).toBe("cassava");
    expect(effectivePlots(base, 2, shapes).map((x) => x.target.kind === "plot" ? x.target.index : x.target.id)).toEqual([0, 2, shapes[2].id]);
  });
  test("plots behind a chained edit stay hidden (the server's replaced_features)", () => {
    const base = [feat(box(100, 15)), feat(box(100.002, 15), "maize"), feat(box(100.004, 15))];
    // the live shape replaced another shape, not plot 1 itself: only replaced_features still names plot 1
    const shapes = [shape({ op: "edit", replaces: [], replaces_shapes: ["old"], crop_key: "rice" })];
    expect(effectivePlots(base, 1, shapes).map((x) => x.target.kind === "plot" ? x.target.index : "s")).toEqual([0, 1, 2, "s"]);
    const p = effectivePlots(base, 1, shapes, [{ round: 1, index: 1 }, { round: 2, index: 0 }]);
    expect(p.map((x) => x.target.kind === "plot" ? x.target.index : "s")).toEqual([0, 2, "s"]);
  });
});

describe("one tool = one backend operation", () => {
  test("first-pass plots: edit, delete, split, merge, new", () => {
    const g = box(100, 15);
    expect(planOp([{ kind: "plot", index: 4 }], [{ geometry: g, crop_key: "rice" }], 1, [])).toEqual({ undo: [], restore: [], post: [{ op: "edit", base_round: 1, replaces: [4], replaces_shapes: [], shapes: [{ geometry: g, crop_key: "rice" }] }] });
    expect(planOp([{ kind: "plot", index: 4 }], [], 2, [])).toMatchObject({ post: [{ op: "delete", base_round: 2, replaces: [4], shapes: [] }] });
    expect(planOp([{ kind: "plot", index: 4 }], [{ geometry: g }, { geometry: g }], 1, [])).toMatchObject({ post: [{ op: "split", replaces: [4] }] });
    expect(planOp([{ kind: "plot", index: 5 }, { kind: "plot", index: 4 }], [{ geometry: g }], 1, [])).toMatchObject({ post: [{ op: "merge", replaces: [4, 5] }] });
    expect(planOp([], [{ geometry: g, confidence: "high" }], 1, [])).toMatchObject({ post: [{ op: "new", replaces: [], shapes: [{ geometry: g, confidence: "high" }] }] });
  });
  test("changing a shape again re-does it from the first-pass plots (never a chained operation)", () => {
    const e = shape({ op: "edit", replaces: [3], crop_key: "maize" });
    const plan = planOp([{ kind: "shape", id: e.id }, { kind: "plot", index: 7 }], [{ geometry: box(100, 15, 0.004) }], 1, [e]);
    expect(plan).toMatchObject({ undo: [e.id], post: [{ op: "merge", replaces: [3, 7], replaces_shapes: [] }] });
    expect((plan as { restore: unknown[] }).restore).toEqual([opBody([e])]);
    expect(planOp([{ kind: "shape", id: e.id }], [], 1, [e])).toMatchObject({ undo: [e.id], post: [{ op: "delete", replaces: [3] }] });
  });
  test("a piece of a split: siblings are kept, so splitting it again gives a 3-piece split", () => {
    const a = shape({ op: "split", op_id: "sp", replaces: [2], geometry: box(100, 15) });
    const b = shape({ op: "split", op_id: "sp", replaces: [2], geometry: box(100.002, 15), crop_key: "rice" });
    const plan = planOp([{ kind: "shape", id: a.id }], [{ geometry: box(100, 15, D / 2) }, { geometry: box(100 + D / 2, 15, D / 2) }], 1, [a, b]);
    expect(plan).toMatchObject({ undo: [a.id], post: [{ op: "split", replaces: [2] }] });
    const shapes = (plan as { post: { shapes: unknown[] }[] }).post[0].shapes;
    expect(shapes).toHaveLength(3);
    expect(shapes[0]).toEqual({ geometry: b.geometry, crop_key: "rice" });
    // deleting one of two pieces leaves a one-piece edit of the plot
    expect(planOp([{ kind: "shape", id: a.id }], [], 1, [a, b])).toMatchObject({ post: [{ op: "edit", replaces: [2] }] });
  });
  test("a new shape: delete = undo only; what cannot be one operation is refused", () => {
    const nw = shape({ op: "new", replaces: [] });
    expect(planOp([{ kind: "shape", id: nw.id }], [], 1, [nw])).toEqual({ undo: [nw.id], post: [], restore: [opBody([nw])] });
    expect(planOp([{ kind: "shape", id: nw.id }], [{ geometry: box(100, 15) }, { geometry: box(100.002, 15) }], 1, [nw])).toMatchObject({ post: [{ op: "new" }, { op: "new" }] });
    const a = shape({ op: "split", op_id: "sp2", replaces: [1] });
    const b = shape({ op: "split", op_id: "sp2", replaces: [1] });
    expect(planOp([{ kind: "shape", id: a.id }, { kind: "plot", index: 5 }], [{ geometry: box(100, 15) }], 1, [a, b])).toBe("cannotCombine");
    expect(planOp([{ kind: "shape", id: "gone" }], [], 1, [])).toBe("nothing");
    expect(planOp([{ kind: "shape", id: a.id }], [], 2, [a, b])).toBe("chained");
    const chained = shape({ replaces_shapes: ["old"] });
    expect(planOp([{ kind: "shape", id: chained.id }], [], 1, [chained])).toBe("chained");
  });
});

describe("geometry of the tools", () => {
  test("split a square with a straight line across: two halves, same total area", () => {
    const sqr = box(100, 15);
    const pieces = splitPolygon(sqr, [[100.001, 14.999], [100.001, 15.003]]);
    expect(Array.isArray(pieces)).toBe(true);
    const ps = pieces as Polygon[];
    expect(ps).toHaveLength(2);
    const total = ringAreaM2(sqr.coordinates[0]);
    expect(ringAreaM2(ps[0].coordinates[0]) + ringAreaM2(ps[1].coordinates[0])).toBeCloseTo(total, 0);
    expect(ringAreaM2(ps[0].coordinates[0])).toBeCloseTo(total / 2, -2);
  });
  test("split with a bent line, cutting off one corner", () => {
    const sqr = box(100, 15);
    const ps = splitPolygon(sqr, [[100.0015, 14.999], [100.0015, 15.0005], [100.003, 15.0005]]) as Polygon[];
    expect(ps).toHaveLength(2);
    const small = Math.min(...ps.map((p) => ringAreaM2(p.coordinates[0])));
    expect(small / ringAreaM2(sqr.coordinates[0])).toBeCloseTo(0.0625, 2);
    expect(ps.every((p) => shapeProblem(p) === null)).toBe(true);
  });
  test("split errors: line inside the plot, or crossing four times", () => {
    expect(splitPolygon(box(100, 15), [[100.0005, 15.0005], [100.001, 15.001]])).toBe("notAcross");
    expect(splitPolygon(box(100, 15), [[99.999, 15.0005], [100.003, 15.0005], [100.003, 15.0015], [99.999, 15.0015]])).toBe("tooManyCrossings");
    expect(splitPolygon(box(100, 15), [[100, 15]])).toBe("needLine");
  });
  test("merge two neighbours; plots that do not touch cannot merge", () => {
    const m = mergePolygons([box(100, 15), box(100.002, 15)]);
    expect(m?.type).toBe("Polygon");
    expect(ringAreaM2(m!.coordinates[0])).toBeCloseTo(2 * ringAreaM2(box(100, 15).coordinates[0]), -2);
    expect(mergePolygons([box(100, 15), box(100.01, 15)])).toBeNull();
    expect(mergePolygons([box(100, 15)])).toBeNull();
  });
  test("checks before sending", () => {
    expect(shapeProblem(box(100, 15))).toBeNull();
    expect(shapeProblem({ type: "Polygon", coordinates: [[[100, 15], [100.001, 15], [100, 15]]] })).toBe("need3");
    expect(shapeProblem(box(100, 15, 0.00001, 0.00001))).toBe("tooSmall");
    expect(shapeProblem({ type: "Polygon", coordinates: [[[100, 15], [100.002, 15.002], [100.002, 15], [100, 15.002], [100, 15]]] })).toBe("selfCross");
  });
  test("corner handles: move, add in the middle of a side, delete (three stay)", () => {
    const c = cornersOf(box(0, 0, 2, 2));
    expect(c).toHaveLength(4);
    expect(moveCorner(c, 1, [3, 0])[1]).toEqual([3, 0]);
    expect(insertCorner(c, 0)).toEqual([[0, 0], [1, 0], [2, 0], [2, 2], [0, 2]]);
    expect(insertCorner(c, 3)[4]).toEqual([0, 1]);
    expect(deleteCorner(c, 0)).toHaveLength(3);
    expect(deleteCorner(deleteCorner(c, 0), 0)).toHaveLength(3);
    expect(sideMidpoints(c)[0]).toEqual([1, 0]);
    expect(withCorners(box(0, 0, 2, 2), c).coordinates[0]).toHaveLength(5);
  });
  test("a smoothed plot with hundreds of points gets at most 40 handles, still the same shape", () => {
    const n = 400;
    const circle: Polygon = { type: "Polygon", coordinates: [[...Array.from({ length: n }, (_, i) => [100 + 0.002 * Math.cos((2 * Math.PI * i) / n), 15 + 0.002 * Math.sin((2 * Math.PI * i) / n)]), [100.002, 15]]] };
    const c = editableCorners(circle);
    expect(c.length).toBeLessThanOrEqual(40);
    expect(c.length).toBeGreaterThanOrEqual(8);
    const a0 = ringAreaM2(circle.coordinates[0]);
    expect(Math.abs(ringAreaM2(withCorners(circle, c).coordinates[0]) - a0) / a0).toBeLessThan(0.05);
    expect(editableCorners(box(0, 0, 1, 1))).toHaveLength(4);
  });
});

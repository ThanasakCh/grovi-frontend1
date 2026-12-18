import type { AreaAnswer, AreaFeature } from "../types";
import { changeTable, foldRows, guidanceCount, MIN_PIECE_M2, openSuggestions, reportView, rerunError, rerunOpen, rerunState, roundCount } from "./rounds";

// A square plot of `d` degrees at (x, y); 0.01° ≈ 1.1 km at the equator, so 0.002° ≈ 4.9 ha.
const sq = (x: number, y: number, d: number, props: Partial<AreaFeature["properties"]>): AreaFeature => ({
  type: "Feature",
  geometry: { type: "Polygon", coordinates: [[[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]]] },
  properties: { key: "rice", p: 0.8, level: "class", ...props },
});
const GROUPS: Record<string, string> = { rice: "paddy", maize: "field_crop", cassava: "field_crop", forest: "forest" };
const groupOf = (k: string) => GROUPS[k] ?? null;

describe("re-run job state", () => {
  test("none, open, done, failed", () => {
    expect(rerunState(null)).toBe("none");
    expect(rerunState({ rerun_job: null })).toBe("none");
    const j = (status: string, error: string | null = null) => ({ rerun_job: { id: "r", type: "area_rerun" as const, status: status as "queued", error, attempts: 1, created_at: "", finished_at: null } });
    expect(rerunState(j("queued"))).toBe("queued");
    expect(rerunState(j("running"))).toBe("running");
    expect(rerunState(j("done"))).toBe("done");
    expect(rerunState(j("cancelled"))).toBe("failed");
    expect(rerunOpen("queued") && rerunOpen("running") && !rerunOpen("done")).toBe(true);
    expect(rerunError(j("failed", "x / y").rerun_job)).toBe("x / y");
    expect(rerunError(j("done", "x").rerun_job)).toBeNull();
    expect(roundCount({ latest_round: 3 })).toBe(3);
    expect(roundCount({})).toBe(1);
  });
  test("the button counts answered plots with a crop, point answers and shapes with a crop", () => {
    const a = (status: AreaAnswer["status"], crop: string | null): AreaAnswer => ({ round: 1, index: 0, item_id: "i", set_id: "s", seq: 1, status, crop_key: crop, confidence: null, field_present: true, answered_at: null });
    expect(guidanceCount([a("new", null), a("answered", "rice"), a("checked", "maize"), a("answered", null)], 0, 0)).toBe(2);
    expect(guidanceCount([], 1, 0)).toBe(1);
    expect(guidanceCount([], 0, 0)).toBe(0);
  });
});

describe("engine report in plain numbers", () => {
  test("LOPO before/after as plot counts, changed rai, used and dropped", () => {
    const v = reportView({ fallback: false, lopo_before: 8 / 13, lopo_after: 9 / 13, lopo_n: 13, changed_ha: 52.56, changed_share: 0.44, used: { plots: 13, points: 2, shapes: 1, dropped: 2 }, dropped: [{ ref: "a", reason: "too small" }, { ref: "b", reason: "too small" }], suggestions: [{ index: 1 }] });
    expect(v).toMatchObject({ fallback: false, lopo: { before: 8, after: 9, n: 13 }, changedShare: 0.44, used: { plots: 13, points: 2, shapes: 1 }, dropped: 2, suggestions: 1 });
    expect(v?.changedRai).toBeCloseTo(328.5, 1);
    expect(v?.droppedReasons).toEqual([{ reason: "too small", n: 2 }]);
  });
  test("fallback with its reason; missing numbers stay null", () => {
    const v = reportView({ fallback: true, fallback_reason: "no gain in leave-one-plot-out" });
    expect(v).toMatchObject({ fallback: true, reason: "no gain in leave-one-plot-out", lopo: null, changedRai: null, used: null, dropped: 0 });
    expect(reportView(null)).toBeNull();
  });
  test("suggestions: real plots of the round not yet sent, once each", () => {
    expect(openSuggestions({ fallback: false, suggestions: [{ index: 3 }, { index: 3 }, { index: 1 }, { index: 9 }, { index: -1 }] }, 5, new Set([1]))).toEqual([3]);
    expect(openSuggestions(null, 5, new Set())).toEqual([]);
  });
});

describe("ที่เปลี่ยน: changes between two rounds", () => {
  test("crop changed inside the same group is dashed, group change is solid, with a from → to rai table", () => {
    const a = [sq(100, 15, 0.002, { key: "maize" }), sq(100.002, 15, 0.002, { key: "rice" }), sq(100.004, 15, 0.002, { key: "rice" })];
    const b = [sq(100, 15, 0.002, { key: "cassava" }), sq(100.002, 15, 0.002, { key: "maize" }), sq(100.004, 15, 0.002, { key: "rice" })];
    const r = changeTable(a, b, groupOf);
    expect(r.pieces).toHaveLength(2);
    expect(r.rows.map((x) => [x.from, x.to, x.groupChanged])).toEqual(
      expect.arrayContaining([
        ["maize", "cassava", false],
        ["rice", "maize", true],
      ]),
    );
    const one = r.rows[0].rai;
    expect(one).toBeGreaterThan(25); // ≈ 4.8 ha ≈ 30 rai
    expect(r.changedRai).toBeCloseTo(r.rows.reduce((s, x) => s + x.rai, 0), 6);
    expect(r.totalRai / r.changedRai).toBeCloseTo(1.5, 1);
  });
  test("reshaped plots: only the overlap counts, slivers under 0.1 ha are left out", () => {
    const a = [sq(100, 15, 0.002, { key: "rice" })];
    // shifted by ~2 m: the 2 m strip of rice → maize is a sliver
    const b = [sq(100.00002, 15, 0.002, { key: "rice" }), sq(99.998, 15, 0.00202, { key: "maize" })];
    const r = changeTable(a, b, groupOf);
    expect(r.rows).toEqual([]);
    expect(r.pieces.every((p) => p.rai * 1600 >= MIN_PIECE_M2)).toBe(true);
  });
  test("same crop but surer is counted apart, not as a change", () => {
    const r = changeTable([sq(100, 15, 0.002, { key: "rice", level: "unsure" })], [sq(100, 15, 0.002, { key: "rice", level: "class" })], groupOf);
    expect(r.rows).toEqual([]);
    expect(r.surerRai).toBeGreaterThan(25);
    expect(changeTable([sq(100, 15, 0.002, { key: "rice", level: "class" })], [sq(100, 15, 0.002, { key: "rice", level: "unsure" })], groupOf).surerRai).toBe(0);
  });
  test("the feature's own group wins over the class list", () => {
    const r = changeTable([sq(100, 15, 0.002, { key: "rice", group: "paddy" })], [sq(100, 15, 0.002, { key: "x1", group: "paddy" })], groupOf);
    expect(r.rows[0].groupChanged).toBe(false);
  });
  test("folding the table", () => {
    const rows = [5, 4, 3, 2, 1].map((rai, i) => ({ from: `a${i}`, to: "b", rai, groupChanged: true }));
    expect(foldRows(rows, 3)).toEqual({ shown: rows.slice(0, 3), more: { count: 2, rai: 3 } });
    expect(foldRows(rows, 9).more).toBeNull();
  });
});

import type { AreaFeature } from "../types";
import { changeTable, rerunGate, roundHeadline, roundPick, usableNow } from "./rounds";
import { popupPan } from "./popupFit";

// v2 fix 2026-12-19: one round picker, a true round headline (answers vs AI), the re-run button's gate, popup fit.
const sq = (x: number, y: number, d: number, props: Partial<AreaFeature["properties"]>): AreaFeature => ({
  type: "Feature",
  geometry: { type: "Polygon", coordinates: [[[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]]] },
  properties: { key: "rice", p: 0.8, level: "class", ...props },
});
const groupOf = () => null;

describe("round picker", () => {
  test("the map shows the latest round by default and compares with the round before it", () => {
    expect(roundPick(3, null, null)).toEqual({ shown: 3, against: 2 });
    expect(roundPick(3, 2, null)).toEqual({ shown: 2, against: 1 });
    expect(roundPick(3, null, 1)).toEqual({ shown: 3, against: 1 });
  });
  test("round 1 has nothing to compare with; out-of-range picks are clamped", () => {
    expect(roundPick(3, 1, 2)).toEqual({ shown: 1, against: null });
    expect(roundPick(1, null, null)).toEqual({ shown: 1, against: null });
    expect(roundPick(3, 9, 7)).toEqual({ shown: 3, against: 2 });
    expect(roundPick(2, 5, null)).toEqual({ shown: 2, against: 1 });
  });
});

describe("round headline", () => {
  // Round 2 → 3: plot A (answered, `human`) changed rice → maize; plot B (nobody answered) changed rice → cassava;
  // plot C unchanged. Each plot is 0.002° ≈ 4.8 ha ≈ 30 rai at 15°N.
  const r2 = [sq(100, 15, 0.002, { key: "rice" }), sq(100.002, 15, 0.002, { key: "rice" }), sq(100.004, 15, 0.002, { key: "rice" })];
  const r3 = [sq(100, 15, 0.002, { key: "maize", human: true }), sq(100.002, 15, 0.002, { key: "cassava" }), sq(100.004, 15, 0.002, { key: "rice" })];
  test("the changed area is split into people's answers and places nobody answered", () => {
    const c = changeTable(r2, r3, groupOf);
    expect(c.humanRai).toBeGreaterThan(25);
    expect(c.changedRai).toBeCloseTo(c.humanRai * 2, 0);
    const h = roundHeadline(c, { fallback: true, changed_ha: 0 });
    expect(h.answersRai).toBeCloseTo(c.humanRai, 5);
    expect(h.aiRai).toBeCloseTo(c.changedRai - c.humanRai, 5);
    expect(h.share).toBeCloseTo(2 / 3, 2);
    expect(h.aiMode).toBe("kept");
  });
  test("the engine's changed_ha (0 when it kept its own guess) never hides area changed by answers", () => {
    const only = changeTable(r2, [r3[0], r2[1], r2[2]], groupOf);
    const h = roundHeadline(only, { fallback: true, changed_ha: 0, changed_share: 0 });
    expect(h.changedRai).toBeGreaterThan(25);
    expect(h.aiRai).toBe(0);
    expect(h.answersRai).toBe(h.changedRai);
  });
  test("guided round, backoff, and a round without a report", () => {
    const c = changeTable(r2, r2, groupOf);
    expect(roundHeadline(c, { fallback: false, backoff: true })).toMatchObject({ changedRai: 0, aiMode: "adjusted", backoff: true });
    expect(roundHeadline(c, null).aiMode).toBe("unknown");
  });
});

describe("re-run button", () => {
  test("nothing new since the latest round blocks it, with the round named by the caller", () => {
    expect(rerunGate({ open: false, usable: 15, latest: 3, since: { round: 3, total: 0 } })).toEqual({ block: "nothing-new", fresh: 0 });
    expect(rerunGate({ open: false, usable: 15, latest: 3, since: { round: 3, total: 2 } })).toEqual({ block: null, fresh: 2 });
  });
  test("an open re-run or no usable answer block it first; unknown or stale `since` never blocks", () => {
    expect(rerunGate({ open: true, usable: 15, latest: 3, since: { round: 3, total: 0 } }).block).toBe("open");
    expect(rerunGate({ open: false, usable: 0, latest: 1, since: { round: 1, total: 0 } }).block).toBe("none");
    expect(rerunGate({ open: false, usable: 4, latest: 1, since: { round: 1, total: 4 } })).toEqual({ block: null, fresh: null });
    expect(rerunGate({ open: false, usable: 4, latest: 3, since: null })).toEqual({ block: null, fresh: null });
    expect(rerunGate({ open: false, usable: 4, latest: 4, since: { round: 3, total: 0 } })).toEqual({ block: null, fresh: null });
  });
  test("usable answers come from the server's count when it sends one (edited plots that carry an answer count as edited)", () => {
    const local = { total: 15, plots: 15, points: 0, shapes: 0 };
    expect(usableNow({ work_items: 13, shapes: 2, points: 0, answers: 15 }, local)).toEqual({ total: 15, plots: 13, points: 0, shapes: 2 });
    expect(usableNow(null, local)).toBe(local);
    expect(usableNow({ work_items: 1 }, local)).toBe(local);
  });
});

describe("popup stays inside the map", () => {
  const map = { left: 400, top: 56, right: 1920, bottom: 1080 };
  const pad = { top: 12, right: 300, bottom: 12, left: 12 };
  test("a popup running off the bottom pans the map up by the overflow plus the margin", () => {
    expect(popupPan({ left: 700, top: 900, right: 988, bottom: 1180 }, map, pad)).toEqual([0, 112]);
  });
  test("off the top, off the left, under the layer card on the right", () => {
    expect(popupPan({ left: 700, top: 20, right: 988, bottom: 300 }, map, pad)).toEqual([0, -48]);
    expect(popupPan({ left: 380, top: 200, right: 668, bottom: 480 }, map, pad)).toEqual([-32, 0]);
    expect(popupPan({ left: 1500, top: 200, right: 1788, bottom: 480 }, map, pad)).toEqual([168, 0]);
  });
  test("a popup that fits stays; one taller than the map lines up its top (header and close button)", () => {
    expect(popupPan({ left: 700, top: 300, right: 988, bottom: 600 }, map, pad)).toEqual([0, 0]);
    expect(popupPan({ left: 700, top: 200, right: 988, bottom: 1300 }, { ...map, top: 0, bottom: 500 }, pad)).toEqual([0, 188]);
  });
});

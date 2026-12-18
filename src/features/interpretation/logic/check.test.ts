import type { AreaFeature, CheckLevel, CheckPoint, ClassList } from "../types";
import { activePoints, checkBody, checkProgress, emptyForm, estimateCheck, estimateStrata, formOf, labelName, matrixView, nextOpen, noFieldClasses, pctCI, ppCI, raiCI, raiRange, reportRows, surfaceFor } from "./check";

const CL: ClassList = {
  version: "t",
  groups: [
    { key: "paddy", th: "นาข้าว", en: "Paddy" },
    { key: "field_crop", th: "พืชไร่", en: "Field crop" },
    { key: "forest", th: "ป่าไม้", en: "Forest" },
    { key: "uncultivated", th: "ไม่ได้เพาะปลูก", en: "Uncultivated" },
  ],
  classes: [
    { key: "rice", th: "ข้าว", en: "Rice", group: "paddy" },
    { key: "maize", th: "ข้าวโพด", en: "Maize", group: "field_crop" },
    { key: "cassava", th: "มันสำปะหลัง", en: "Cassava", group: "field_crop" },
    { key: "forest", th: "ป่าไม้", en: "Forest", group: "forest" },
    { key: "uncultivated", th: "ไม่ได้เพาะปลูก", en: "Uncultivated", group: "uncultivated" },
  ],
};
const groupOf = (k: string) => CL.classes.find((c) => c.key === k)?.group ?? null;
const f = (key: string, ha: number, level: "class" | "group" | "unsure" = "class", group?: string): AreaFeature => ({ type: "Feature", geometry: { type: "Polygon", coordinates: [] }, properties: { key, p: 0.7, ha, level, group } });

describe("size of a check before it is made", () => {
  test("strata as the server makes them: classes, groups, unsure, non-agriculture; small classes merge", () => {
    const feats = [f("rice", 40), f("maize", 30), f("cassava", 1), f("forest", 9), f("rice", 5, "group", "paddy"), f("maize", 10, "unsure"), f("rice", 1.5)];
    // boundary 100 ha: crops 87.5, the rest (12.5 incl. forest) is non-agriculture
    expect(estimateStrata(feats, 100, groupOf)).toEqual(["c:cassava", "c:maize", "c:rice", "g:paddy", "nonag", "unsure"]);
    const two = [...feats, f("uncultivated", 2)];
    expect(estimateStrata(two, 100, groupOf)).toEqual(["c:maize", "c:other", "c:rice", "g:paddy", "nonag", "unsure"]);
  });
  test("points and minutes per size", () => {
    expect(estimateCheck(6, "quick")).toEqual({ points: 120, minutes: [40, 80] });
    expect(estimateCheck(6, "standard").points).toBe(198);
    expect(estimateCheck(6, "thorough").points).toBe(330);
  });
});

describe("answering a point", () => {
  const base = { ...emptyForm(), confidence: "high" as const };
  test("a crop, or only its group when unsure of the crop", () => {
    expect(checkBody({ ...base, field: true, key: "rice" }, CL)).toEqual({ field_present: true, ref_key: "rice", ref_group: null, confidence: "high", mixed: false, note: null });
    expect(checkBody({ ...base, field: true, mode: "group", group: "field_crop", key: "rice", mixed: true, note: "  ขอบแปลง " }, CL)).toEqual({ field_present: true, ref_key: null, ref_group: "field_crop", confidence: "high", mixed: true, note: "ขอบแปลง" });
  });
  test("what is still missing", () => {
    expect(checkBody(emptyForm(), CL)).toBe("field");
    expect(checkBody({ ...emptyForm(), field: true, key: "rice" }, CL)).toBe("confidence");
    expect(checkBody({ ...base, field: true }, CL)).toBe("crop");
    expect(checkBody({ ...base, field: true, mode: "group" }, CL)).toBe("group");
  });
  test("no plot: only a non-farm class, or nothing", () => {
    expect(checkBody({ ...base, field: false }, CL)).toMatchObject({ field_present: false, ref_key: null, ref_group: null });
    expect(checkBody({ ...base, field: false, key: "forest" }, CL)).toMatchObject({ ref_key: "forest" });
    expect(checkBody({ ...base, field: false, key: "rice" }, CL)).toBe("noFieldKey");
    expect(noFieldClasses(CL)).toEqual(["forest", "uncultivated"]);
  });
  test("an answer back into the form", () => {
    expect(formOf({ field_present: true, ref_key: null, ref_group: "paddy", confidence: "low", mixed: false, note: null })).toMatchObject({ field: true, mode: "group", group: "paddy", note: "" });
    expect(formOf(null)).toEqual(emptyForm());
  });
  test("progress and the next open point skip skipped points", () => {
    const p = (id: string, answered: boolean, skipped = false): CheckPoint => ({ id, order: 0, lon: 0, lat: 0, answer: answered ? { field_present: true, ref_key: "rice", ref_group: null, confidence: "high", mixed: false, note: null } : null, answered_at: null, changed: false, skipped, skip_reason: skipped ? "cloud" : null, replaces_id: null });
    const pts = [p("a", true), p("b", false, true), p("c", false), p("d", true), p("e", false)];
    expect(activePoints(pts).map((x) => x.id)).toEqual(["a", "c", "d", "e"]);
    expect(checkProgress(pts)).toEqual({ done: 2, total: 4, skipped: 1 });
    expect(nextOpen(pts, 0)).toBe(1);
    expect(nextOpen(pts, 1)).toBe(3);
    expect(nextOpen(pts, 3)).toBe(1);
    expect(nextOpen([p("a", true)], 0)).toBe(-1);
  });
});

describe("blind answering hides the AI", () => {
  test("while a check point is answered nothing of the map is shown", () => {
    expect(surfaceFor("check-answer")).toEqual({ result: false, table: false, popup: false, badges: false, rounds: false, greyBase: false });
  });
  test("the normal result shows everything; edit and check pages hide the table and popups", () => {
    expect(surfaceFor("result")).toMatchObject({ result: true, table: true, popup: true, badges: true, rounds: true });
    for (const m of ["edit", "check-setup", "check-report"] as const) expect(surfaceFor(m)).toMatchObject({ table: false, popup: false, rounds: false });
  });
});

describe("report wording", () => {
  const ci = (estimate: number, lo: number, hi: number, se = (hi - lo) / 3.92) => ({ estimate, se, ci_low: lo, ci_high: hi });
  test("percent and rai with their 95 % CI", () => {
    expect(pctCI(ci(0.81, 0.76, 0.86))).toBe("81% (76%–86%)");
    expect(pctCI({ estimate: null, se: null, ci_low: null, ci_high: null })).toBe("–");
    expect(raiCI(ci(720, 630, 810))).toBe("720 ± 90");
    expect(raiRange(ci(720, 630, 810))).toBe("630–810");
    expect(ppCI(ci(0.042, -0.01, 0.094))).toBe("+4.2 (−1.0 … +9.4)");
  });
  test("labels: class, group only, unsure, none", () => {
    const name = (k: string) => CL.classes.find((c) => c.key === k)?.th ?? k;
    expect(labelName("rice", CL, "TH", name)).toBe("ข้าว");
    expect(labelName("group:field_crop", CL, "TH", name)).toBe("กลุ่มพืชไร่");
    expect(labelName("group:field_crop", CL, "EN", name)).toBe("Field crop (group)");
    expect(labelName("unsure", CL, "TH", name)).toBe("ไม่แน่ใจ");
    expect(labelName("none", CL, "TH", name)).toBe("ไม่มีแปลงพืช");
  });
  test("table order and the error matrix with sums", () => {
    const z = { estimate: 0, se: 0, ci_low: 0, ci_high: 0 };
    const row = (label: string, map_rai: number) => ({ label, map_rai, n_mapped: 1, users: z, producers: z, area_share: z, area_rai: z });
    const lv: CheckLevel = {
      labels: ["maize", "none", "rice", "unsure"],
      overall: z,
      classes: [row("none", 50), row("unsure", 90), row("maize", 100), row("rice", 300)],
      matrix: { rice: { rice: 0.4, maize: 0.05 }, maize: { maize: 0.15 }, unsure: { rice: 0.1, maize: 0.1 }, none: { none: 0.2 } },
      answered_part: { accuracy: z, area_share: z },
    };
    expect(reportRows(lv).map((r) => r.label)).toEqual(["rice", "maize", "unsure", "none"]);
    const m = matrixView(lv);
    expect(m.labels).toEqual(["rice", "maize", "unsure", "none"]);
    expect(m.rowSum).toEqual([0.45, 0.15, 0.2, 0.2]);
    expect(m.colSum[0]).toBeCloseTo(0.5);
    expect(m.diag).toBeCloseTo(0.75);
  });
});

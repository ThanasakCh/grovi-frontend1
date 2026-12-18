import type { AreaFeature, ClassList, Item } from "../types";
import { answerProgress, className, classRows, haNum, levelSplit, levelTotals, plotAnswers, plotIndexOf, plotRef, popupData, raiNum, ringCenter } from "./areaView";
import { ringCorners } from "./corners";
import { CLASS_TABLE, GROUP_COLORS as LDD_GROUPS, landClassColor, lddCode, rgba, shade, tint } from "./landuse";
import { classColor, GROUP_COLORS } from "./palette";
import { areaFeatureStyle, colorOfClass, UNSURE_COLOR } from "./tiers";

const CL: ClassList = {
  version: "t",
  groups: [
    { key: "paddy", th: "นาข้าว", en: "Paddy" },
    { key: "field_crop", th: "พืชไร่", en: "Field crop" },
    { key: "orchard", th: "ไม้ผล", en: "Orchard" },
    { key: "built_up", th: "ชุมชน", en: "Built-up" },
  ],
  classes: [
    { key: "rice", th: "ข้าว", en: "Rice", group: "paddy" },
    { key: "maize", th: "ข้าวโพด", en: "Maize", group: "field_crop" },
    { key: "durian", th: "ทุเรียน", en: "Durian", group: "orchard" },
    { key: "built_up", th: "ชุมชน/สิ่งปลูกสร้าง", en: "Built-up", group: "built_up" },
  ],
};

const sq = (x: number): AreaFeature["geometry"] => ({ type: "Polygon", coordinates: [[[x, 0], [x + 1, 0], [x + 1, 1], [x, 1], [x, 0]]] });
const feat = (p: Partial<AreaFeature["properties"]>, x = 0): AreaFeature => ({ type: "Feature", geometry: sq(x), properties: { key: "rice", p: 0.8, ha: 1, ...p } });

describe("LDD class table", () => {
  test("every class has a group with a colour, an LDD code and a valid hex shade", () => {
    for (const [key, c] of Object.entries(CLASS_TABLE)) {
      expect(LDD_GROUPS[c.group]).toMatch(/^#[0-9A-F]{6}$/i);
      expect(c.ldd).not.toBe("");
      expect(c.color).toMatch(/^#[0-9A-F]{6}$/i);
      expect(c.th.length).toBeGreaterThan(0);
      expect(key).toMatch(/^[a-z_]+$/);
    }
  });
  test("conventions Thai readers expect: paddy yellow, built-up red, water blue, forest dark green", () => {
    expect(LDD_GROUPS.paddy).toBe("#F5CB00");
    expect(LDD_GROUPS.built_up).toBe("#E53935");
    expect(LDD_GROUPS.water).toBe("#2563C9");
    expect(LDD_GROUPS.forest).toBe("#145C27");
    expect(GROUP_COLORS.unknown).toBe("#8A94A3");
  });
  test("codes: short for the table, full for the popup; unknown keys are blank", () => {
    expect(lddCode("rice")).toBe("A101");
    expect(lddCode("uncultivated")).toBe("M1");
    expect(lddCode("uncultivated", true)).toBe("A100/A200, M1");
    expect(lddCode("built_up", true)).toBe("U1–U6");
    expect(lddCode("vegetables_flowers")).toBe("A5");
    expect(lddCode("nonsense")).toBe("");
    expect(lddCode(null)).toBe("");
  });
  test("class shades: own colour, else group, else grey; the server's list decides the group", () => {
    expect(landClassColor("maize")).toBe("#F6A63A");
    expect(landClassColor("new_crop", "orchard")).toBe(LDD_GROUPS.orchard);
    expect(landClassColor("new_crop")).toBe("#8A94A3");
    expect(classColor(CL, "maize")).toBe("#F6A63A");
    expect(colorOfClass(CL, "durian")).toBe(CLASS_TABLE.durian.color);
    expect(colorOfClass(null, "cassava")).toBe(CLASS_TABLE.cassava.color);
  });
  test("colour helpers", () => {
    expect(shade("#ffffff", 0.5)).toBe("#808080");
    expect(tint("#000000", 0.5)).toBe("#808080");
    expect(rgba("#ff0000", 0.5)).toBe("rgba(255,0,0,0.5)");
    expect(shade("red", 0.5)).toBe("red");
  });
});

describe("map style by level (no hatching)", () => {
  test("class: own shade + darker edge; group: pale tint + group edge; unsure: guess fill + white edge", () => {
    const c = areaFeatureStyle(feat({ key: "maize", level: "class" }).properties, CL);
    expect(c).toEqual({ level: "class", fill: "#F6A63A", line: shade("#F6A63A", 0.28) });
    const g = areaFeatureStyle(feat({ key: "rice", level: "group", group: "orchard" }).properties, CL);
    expect(g).toEqual({ level: "group", fill: tint(LDD_GROUPS.orchard, 0.4), line: LDD_GROUPS.orchard });
    const u = areaFeatureStyle(feat({ key: "durian", level: "unsure" }).properties, CL);
    expect(u).toEqual({ level: "unsure", fill: CLASS_TABLE.durian.color, line: UNSURE_COLOR });
    expect(areaFeatureStyle(feat({ key: "rice", unsure: true }).properties, CL).level).toBe("unsure"); // older engine
  });
});

describe("class table", () => {
  const fs = [
    feat({ key: "rice", level: "class", ha: 2, p: 0.9 }),
    feat({ key: "maize", level: "group", group: "field_crop", ha: 5, p: 0.5 }),
    feat({ key: "rice", level: "unsure", ha: 2, p: 0.5 }),
    feat({ key: "maize", level: "class", ha: 1, p: 0.8 }),
    feat({ key: "durian", level: "unsure", ha: 4, p: 0.3 }),
  ];
  test("one row per AI class (unsure plots under their guess), sorted by area, confidence weighted by area", () => {
    const rows = classRows(fs);
    expect(rows.map((r) => r.key)).toEqual(["maize", "durian", "rice"]);
    expect(rows[0]).toMatchObject({ n: 2, ha: 6, lv: { class: 1, group: 5, unsure: 0 } });
    expect(rows[0].conf).toBeCloseTo((0.5 * 5 + 0.8 * 1) / 6);
    expect(rows[2].conf).toBeCloseTo(0.7);
  });
  test("ties keep a stable order; missing probabilities give no confidence; no area falls back to a plain mean", () => {
    const rows = classRows([feat({ key: "b", ha: 1 }), feat({ key: "a", ha: 1 })]);
    expect(rows.map((r) => r.key)).toEqual(["a", "b"]);
    expect(classRows([feat({ key: "x", p: undefined as unknown as number })])[0].conf).toBeNull();
    expect(classRows([feat({ key: "x", ha: 0, p: 0.4 }), feat({ key: "x", ha: 0, p: 0.6 })])[0].conf).toBeCloseTo(0.5);
    expect(classRows([])).toEqual([]);
  });
  test("level split drops slivers and adds up", () => {
    const [maize] = classRows(fs);
    const split = levelSplit(maize);
    expect(split.map((s) => s.level)).toEqual(["class", "group"]);
    expect(split.reduce((s, x) => s + x.share, 0)).toBeCloseTo(1);
    expect(levelSplit({ key: "z", n: 1, ha: 0, conf: null, lv: { class: 0, group: 0, unsure: 0 } })).toEqual([{ level: "unsure", share: 1 }]);
  });
  test("totals per level", () => {
    expect(levelTotals(fs)).toEqual({ class: { ha: 3, n: 2 }, group: { ha: 5, n: 1 }, unsure: { ha: 6, n: 2 } });
  });
  test("rai and hectare text", () => {
    expect(raiNum(2)).toBe("12.5");
    expect(raiNum(200, 0)).toBe("1,250");
    expect(raiNum(Number.NaN)).toBe("0.0");
    expect(haNum(18.8)).toBe("18.80");
    expect(haNum(1234.56)).toBe("1,234.6");
  });
  test("names: server list, then the LDD table, then the key", () => {
    expect(className(CL, "maize", "TH")).toBe("ข้าวโพด");
    expect(className(CL, "maize", "EN")).toBe("Maize");
    expect(className(null, "cassava", "TH")).toBe("มันสำปะหลัง");
    expect(className(CL, "zzz", "EN")).toBe("zzz");
    expect(className(CL, null, "EN")).toBe("–");
  });
});

describe("plots sent to a person", () => {
  const item = (over: Partial<Item>): Item & { setName: string } =>
    ({
      id: "i1", set_id: "s1", seq: 3, kind: "plot", lon: 100.1, lat: 19.1, position_source: "plot", geometry: null, year: 2025,
      client_ref: plotRef("job1", 2), photo: null, answer: null, first_crop_key: null, ai_revealed_at: null, changed_after_ai: false,
      status: "new", source: "", ai_ready: { photo: false, satellite: false }, ai: null, evidence_ready: false, jobs: [],
      created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", setName: "ชุดทดสอบ 01", ...over,
    }) as Item & { setName: string };
  test("client_ref round trip, only for this job", () => {
    expect(plotRef("job1", 7)).toBe("area:job1:7");
    expect(plotIndexOf("area:job1:7", "job1")).toBe(7);
    expect(plotIndexOf("area:job2:7", "job1")).toBeNull();
    expect(plotIndexOf("area:job1:x", "job1")).toBeNull();
    expect(plotIndexOf("area:job1:-1", "job1")).toBeNull();
    expect(plotIndexOf(null, "job1")).toBeNull();
  });
  test("one per plot: an answered item wins over a waiting one; plots past the result are ignored", () => {
    const a = plotAnswers(
      [
        item({ id: "w", status: "new", updated_at: "2026-12-03T00:00:00Z" }),
        item({ id: "d", seq: 5, status: "answered", answer: { crop_key: "maize" } as Item["answer"], updated_at: "2026-12-02T00:00:00Z" }),
        item({ id: "x", client_ref: plotRef("job1", 0), status: "new" }),
        item({ id: "far", client_ref: plotRef("job1", 99) }),
        item({ id: "other", client_ref: "my-ref" }),
      ],
      "job1",
      5,
    );
    expect([...a.keys()].sort()).toEqual([0, 2]);
    expect(a.get(2)).toMatchObject({ itemId: "d", seq: 5, answered: true, cropKey: "maize", setName: "ชุดทดสอบ 01" });
    expect(answerProgress(a)).toEqual({ answered: 1, sent: 2 });
    expect(answerProgress(new Map())).toEqual({ answered: 0, sent: 0 });
  });
  test("newer servers: source_job_id/source_index link the item to its plot (round 1)", () => {
    const a = plotAnswers([item({ id: "s", client_ref: null, source_job_id: "job1", source_round: 1, source_index: 4 }), item({ id: "r2", client_ref: null, source_job_id: "job1", source_round: 2, source_index: 1 })], "job1", 5);
    expect([...a.keys()]).toEqual([4]);
  });
  test("popup data: guess on unsure plots, second guess, the person's answer and whether it matches", () => {
    const f = feat({ key: "vegetables_flowers", level: "unsure", ha: 18.8, p: 0.37, second: "maize", p2: 0.26 });
    const ans = plotAnswers([item({ status: "answered", answer: { crop_key: "maize" } as Item["answer"] })], "job1", 5).get(2);
    const d = popupData(f, 2, 2025, ans);
    expect(d).toMatchObject({ index: 2, key: "vegetables_flowers", guess: true, ldd: "A5", level: "unsure", ha: 18.8, conf: 0.37, second: { key: "maize", p: 0.26 }, year: 2025 });
    expect(d.answer).toMatchObject({ seq: 3, answered: true, cropKey: "maize", ldd: "A202", same: false });
    const plain = popupData(feat({ key: "rice", level: "class" }), 0, null, undefined);
    expect(plain).toMatchObject({ guess: false, ldd: "A101", second: null, answer: null, year: null });
    const waiting = popupData(feat({ key: "rice" }), 2, 2025, plotAnswers([item({})], "job1", 5).get(2));
    expect(waiting.answer).toMatchObject({ answered: false, cropKey: null, same: null });
  });
  test("badge position fallback: mean of the outer ring", () => {
    expect(ringCenter(feat({}, 2))).toEqual([2.5, 0.5]);
    expect(ringCenter({ ...feat({}), geometry: { type: "Polygon", coordinates: [] } })).toBeNull();
  });
});

describe("boundary handles at real corners only", () => {
  test("a square with extra points along its edges keeps the four corners", () => {
    const d = 0.01;
    const ring = [[0, 0], [d / 2, 0], [d, 0], [d, d / 2], [d, d], [d / 2, d], [0, d], [0, d / 2], [0, 0]];
    expect(ringCorners(ring)).toEqual([[0, 0], [d, 0], [d, d], [0, d]]);
  });
  test("short or tiny rings", () => {
    expect(ringCorners([[0, 0], [1, 1]])).toEqual([[0, 0], [1, 1]]);
  });
});

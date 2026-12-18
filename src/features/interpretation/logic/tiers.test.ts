import type { AreaFeature, ClassList } from "../types";
import { DEFAULT_BAR, meetsBar, parseScores, parseTiers } from "./accuracy";
import { GROUP_COLORS } from "./palette";
import { CLASS_TABLE } from "./landuse";
import { disagreement } from "./policy";
import { areaFeatureStyle, areaSummary, groupOf, satLevel, tierCounts, UNSURE_COLOR } from "./tiers";

const CL: ClassList = {
  version: "t",
  groups: [
    { key: "paddy", th: "นาข้าว", en: "Paddy" },
    { key: "field_crop", th: "พืชไร่", en: "Field crop" },
    { key: "orchard", th: "ไม้ผล", en: "Orchard" },
  ],
  classes: [
    { key: "rice", th: "ข้าว", en: "Rice", group: "paddy" },
    { key: "maize", th: "ข้าวโพด", en: "Maize", group: "field_crop" },
    { key: "cassava", th: "มันสำปะหลัง", en: "Cassava", group: "field_crop" },
    { key: "durian", th: "ทุเรียน", en: "Durian", group: "orchard" },
  ],
};

const feat = (p: Partial<AreaFeature["properties"]>): AreaFeature => ({
  type: "Feature",
  geometry: { type: "Polygon", coordinates: [] },
  properties: { key: "rice", p: 0.8, ha: 1, ...p },
});

describe("tier of an answer", () => {
  test("level wins; older results fall back to unsure", () => {
    expect(satLevel({ level: "group", unsure: true })).toBe("group");
    expect(satLevel({ unsure: true })).toBe("unsure");
    expect(satLevel({ unsure: false })).toBe("class");
    expect(satLevel({ level: null, unsure: false })).toBe("class");
    expect(satLevel({ level: "nonsense", unsure: true })).toBe("unsure");
    expect(satLevel(null)).toBeNull();
    expect(groupOf(CL, "cassava")).toBe("field_crop");
    expect(groupOf(CL, "missing")).toBeNull();
  });
});

describe("disagreement with tiers", () => {
  const groupOfCl = (k: string) => groupOf(CL, k);
  test("group level compares the human crop's group with the AI group", () => {
    const top = [{ key: "maize" }, { key: "cassava" }];
    expect(disagreement("cassava", top, true, { level: "group", group: { key: "field_crop" }, groupOf: groupOfCl })).toBe("agree_group");
    expect(disagreement("durian", top, true, { level: "group", group: { key: "field_crop" }, groupOf: groupOfCl })).toBe("disagree_group");
    // the AI's own top crop being right does not turn a group answer into a crop answer
    expect(disagreement("maize", top, true, { level: "group", group: { key: "field_crop" }, groupOf: groupOfCl })).toBe("agree_group");
  });
  test("class and unsure levels; group level without a group is unsure", () => {
    expect(disagreement("rice", [{ key: "rice" }], false, { level: "class" })).toBe("agree");
    expect(disagreement("rice", [{ key: "maize" }], false, { level: "class" })).toBe("disagree");
    expect(disagreement("rice", [{ key: "rice" }], true, { level: "unsure", group: { key: "paddy" }, groupOf: groupOfCl })).toBe("unsure");
    expect(disagreement("rice", [{ key: "rice" }], true, { level: "group", group: null, groupOf: groupOfCl })).toBe("unsure");
    expect(disagreement(null, [{ key: "rice" }], true, { level: "group", group: { key: "paddy" }, groupOf: groupOfCl })).toBe("none");
  });
  test("older answers without level keep the old rule", () => {
    expect(disagreement("rice", [{ key: "rice" }], true, { level: undefined })).toBe("unsure");
    expect(disagreement("rice", [{ key: "rice" }], false, {})).toBe("agree");
  });
});

describe("area polygons by tier", () => {
  test("style: class = its own shade, group = a tint of the AI group's colour, unsure = white edge", () => {
    expect(areaFeatureStyle(feat({ key: "maize", level: "class" }).properties, CL)).toMatchObject({ level: "class", fill: CLASS_TABLE.maize.color });
    expect(areaFeatureStyle(feat({ key: "rice", level: "group", group: "orchard" }).properties, CL)).toMatchObject({ level: "group", line: GROUP_COLORS.orchard });
    expect(areaFeatureStyle(feat({ key: "rice", level: "unsure" }).properties, CL)).toMatchObject({ level: "unsure", line: UNSURE_COLOR });
    expect(areaFeatureStyle(feat({ key: "rice", unsure: true }).properties, CL).level).toBe("unsure"); // older engine
    expect(areaFeatureStyle(feat({ key: "maize", level: "group" }).properties, CL).line).toBe(GROUP_COLORS.field_crop); // no group key: class's group
  });
  test("summary: class rows, then group-only rows, then one unsure row; area adds up", () => {
    const rows = areaSummary(
      [
        feat({ key: "rice", level: "class", ha: 2 }),
        feat({ key: "maize", level: "class", ha: 5 }),
        feat({ key: "rice", level: "class", ha: 1 }),
        feat({ key: "maize", level: "group", group: "field_crop", ha: 3 }),
        feat({ key: "durian", level: "unsure", group: "orchard", ha: 4 }),
        feat({ key: "rice", unsure: true, ha: 0.5 }),
      ],
      CL,
    );
    expect(rows).toEqual([
      { tier: "class", key: "maize", n: 1, ha: 5 },
      { tier: "class", key: "rice", n: 2, ha: 3 },
      { tier: "group", key: "field_crop", n: 1, ha: 3 },
      { tier: "unsure", key: "unsure", n: 2, ha: 4.5 },
    ]);
  });
  test("list counts: unsure includes the group-level polygons", () => {
    expect(tierCounts({ features: 10, unsure: 4, group: 1 })).toEqual({ class: 6, group: 1, unsure: 3 });
    expect(tierCounts({ features: 10, unsure: 4 })).toBeNull();
    expect(tierCounts(null)).toBeNull();
  });
});

describe("tiers in the scores file", () => {
  const trained = { fields: 112352, class_share: 0.627, class_correct: 0.868, group_share: 0.076, group_correct: 0.86, unsure_share: 0.297, answered_correct: 0.867, ci95: [0.859, 0.874] };
  const unseen = { fields: 67602, class_share: 0.595, class_correct: 0.781, group_share: 0.072, group_correct: 0.814, unsure_share: 0.333, answered_correct: 0.784, ci95: [0.762, 0.807] };
  test("documented layout; the unseen provinces are below the bar", () => {
    const tiers = parseTiers({ t1: 0.66, t2: 0.77, bar: 0.85, trained, unseen })!;
    expect(tiers).toMatchObject({ t1: 0.66, t2: 0.77, bar: 0.85 });
    expect(tiers.trained).toEqual({ fields: 112352, classShare: 0.627, classCorrect: 0.868, groupShare: 0.076, groupCorrect: 0.86, unsureShare: 0.297, answeredCorrect: 0.867, ci: [0.859, 0.874] });
    expect(meetsBar(tiers.trained, tiers.bar)).toBe(true);
    expect(meetsBar(tiers.unseen, tiers.bar)).toBe(false);
    expect(meetsBar(null, tiers.bar)).toBeNull();
  });
  test("tiers.py output pasted as is (parts.test_block / test_prov with tiered + ci95); bar defaults to 85%", () => {
    const tiers = parseTiers({
      target: 0.87, t1: 0.66, t2: 0.77,
      parts: {
        val: { tiered: { answered_correct: 0.873 } },
        test_block: { tiered: { ...trained, ci95: undefined }, class_only_cut: { group_correct: null }, ci95: { answered_correct: [0.859, 0.874] } },
        test_prov: { tiered: { ...unseen, ci95: undefined }, ci95: { answered_correct: [0.762, 0.807] } },
      },
    })!;
    expect(tiers.bar).toBe(DEFAULT_BAR);
    expect(tiers.trained!.answeredCorrect).toBe(0.867);
    expect(tiers.trained!.ci).toEqual([0.859, 0.874]);
    expect(tiers.unseen!.ci).toEqual([0.762, 0.807]);
  });
  test("nothing usable is null; a bad bar falls back; top-level tiers belong to the satellite model", () => {
    expect(parseTiers(null)).toBeNull();
    expect(parseTiers({ t1: 0.6 })).toBeNull();
    expect(parseTiers({ bar: 7, trained })!.bar).toBe(DEFAULT_BAR);
    const s = parseScores({ satellite: { accuracy: 0.7 }, ground: null, tiers: { trained } });
    expect(s.satellite!.tiers!.trained!.answeredCorrect).toBe(0.867);
    const own = parseScores({ satellite: { accuracy: 0.7, tiers: { unseen } }, ground: null, tiers: { trained } });
    expect(own.satellite!.tiers!.trained).toBeNull();
    expect(own.satellite!.tests).toEqual([]); // the tiers block is never read as a test block
    expect(parseScores({ satellite: null, ground: null })).toEqual({ satellite: null, ground: null });
  });
});

import { canAnalyzePhoto, canExportAi, disagreement, revealState, satelliteIsEvidenceOnly } from "./policy";
import { parseScores, pct } from "./accuracy";
import { classColor, groupColors, OTHER, SLOTS } from "./palette";
import type { ClassList } from "../types";

const ready = { ai_ready: { photo: true, satellite: false } };
const noAnswer = { ...ready, answer: null };
const withAnswer = {
  ...ready,
  answer: { field_present: true, visibility: "clear" as const, crop_key: "rice", confidence: "high" as const, human_note: "", answered_by: "u", answered_at: "x" },
};

describe("reveal gating", () => {
  test("policy off: never", () => {
    expect(revealState("off", withAnswer, false)).toEqual({ ok: false, reason: "policy_off" });
  });
  test("after_answer: needs a saved human answer and no unsaved change", () => {
    expect(revealState("after_answer", noAnswer, false)).toEqual({ ok: false, reason: "need_answer" });
    expect(revealState("after_answer", withAnswer, true)).toEqual({ ok: false, reason: "dirty" });
    expect(revealState("after_answer", withAnswer, false)).toEqual({ ok: true });
  });
  test("open: allowed before answering", () => {
    expect(revealState("open", noAnswer, false)).toEqual({ ok: true });
    expect(revealState("open", noAnswer, true)).toEqual({ ok: true });
  });
  test("no AI result yet: nothing to show under any policy", () => {
    const none = { ...withAnswer, ai_ready: { photo: false, satellite: false } };
    expect(revealState("open", none, false)).toEqual({ ok: false, reason: "no_result" });
    expect(revealState("after_answer", none, false)).toEqual({ ok: false, reason: "no_result" });
  });
  test("an answer of only 'no field' counts as answered", () => {
    const a = { ...ready, answer: { ...withAnswer.answer, field_present: false, crop_key: null } };
    expect(revealState("after_answer", a, false)).toEqual({ ok: true });
  });
});

test("analysis and export follow the policy", () => {
  expect(canAnalyzePhoto("off")).toBe(false);
  expect(canAnalyzePhoto("after_answer")).toBe(true);
  expect(satelliteIsEvidenceOnly("off")).toBe(true);
  expect(satelliteIsEvidenceOnly("open")).toBe(false);
  expect(canExportAi("off")).toBe(false);
  expect(canExportAi("open")).toBe(true);
});

test("disagreement: top-1 only; unsure is never agreement", () => {
  expect(disagreement("rice", [{ key: "rice" }, { key: "maize" }], false)).toBe("agree");
  expect(disagreement("maize", [{ key: "rice" }, { key: "maize" }], false)).toBe("disagree");
  expect(disagreement("rice", [{ key: "rice" }], true)).toBe("unsure");
  expect(disagreement(null, [{ key: "rice" }], false)).toBe("none");
  expect(disagreement("rice", [], false)).toBe("none");
});

describe("scores file", () => {
  test("null models stay null (not measured)", () => {
    expect(parseScores({ satellite: null, ground: null })).toEqual({ satellite: null, ground: null });
    expect(parseScores(null)).toEqual({ satellite: null, ground: null });
  });
  test("engine layout: nested test block with per-class and confusion", () => {
    const s = parseScores({
      satellite: null,
      ground: {
        version: "g1",
        unsure_threshold: 0.1,
        test_closeup: {
          n: 10,
          accuracy: 0.9,
          macro_f1: 0.8,
          top3_accuracy: 0.97,
          per_class: { rice: { f1: 0.95, n: 4, predicted: 4 }, maize: { f1: 0.5, n: 2 } },
          confusion_top: [{ true: "maize", pred: "sugarcane", n: 2 }],
        },
      },
    });
    const g = s.ground!;
    expect(g.version).toBe("g1");
    expect(g.unsureThreshold).toBe(0.1);
    expect(g.tests).toHaveLength(1);
    expect(g.tests[0]).toMatchObject({ name: "test_closeup", n: 10, accuracy: 0.9, macroF1: 0.8, top3: 0.97 });
    expect(g.tests[0].perClass.find((c) => c.key === "maize")).toEqual({ key: "maize", f1: 0.5, precision: null, recall: null, n: 2, predicted: null });
    expect(g.tests[0].confusion).toEqual([{ truth: "maize", predicted: "sugarcane", share: null, n: 2 }]);
    expect(g.main).toBeNull();
  });
  test("satellite layout: scores.{test_prov} with p/r/f1", () => {
    const s = parseScores({ satellite: { scores: { test_prov: { accuracy: 0.7, macro_f1: 0.6, per_class: { rice: { p: 0.8, r: 0.7, f1: 0.75, n: 30 } } } } }, ground: null });
    expect(s.satellite!.tests[0].name).toBe("test_prov");
    expect(s.satellite!.tests[0].perClass[0]).toMatchObject({ precision: 0.8, recall: 0.7 });
  });
  test("pct never invents a number", () => {
    expect(pct(null)).toBe("–");
    expect(pct(0.8123)).toBe("81.2%");
  });
});

test("map colours: groups take slots in order, the rest fold to grey", () => {
  const cl: ClassList = {
    version: "t",
    groups: Array.from({ length: 9 }, (_, i) => ({ key: `g${i}`, th: "", en: "" })),
    classes: [{ key: "a", th: "", en: "", group: "g0" }, { key: "z", th: "", en: "", group: "g8" }],
  };
  const gc = groupColors(cl);
  expect(gc.g0).toBe(SLOTS[0]);
  expect(gc.g6).toBe(SLOTS[6]);
  expect(gc.g7).toBe(OTHER);
  expect(classColor(cl, "a")).toBe(SLOTS[0]);
  expect(classColor(cl, "z")).toBe(OTHER);
  expect(classColor(cl, "missing")).toBe(OTHER);
});

test("areas: rai first in Thai (1 ha = 6.25 ไร่), hectares first in English", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { areaParts, areaText, haToRai, RAI_PER_KM2 } = require("./units");
  expect(haToRai(1)).toBe(6.25);
  expect(RAI_PER_KM2).toBe(625);
  expect(areaParts(2, "TH")).toEqual({ main: "12.5 ไร่", sub: "2.0 เฮกตาร์" });
  expect(areaParts(1600, "EN")).toEqual({ main: "1,600.0 ha", sub: "10,000.0 rai" });
  expect(areaText(0.16, "TH")).toBe("1.0 ไร่ (0.2 เฮกตาร์)");
});

test("scores, current layout: main numbers, group level, unseen region, road-side note, sure table, confusion shares", () => {
  const s = parseScores({
    satellite: {
      model: "m", version: "v", measured_at: "2026-12-18", accuracy: 0.67, top3: 0.88, macro_f1: 0.6, group_accuracy: 0.76,
      test: "ทดสอบ 9,000 แปลง", note: "n",
      unseen_region: { accuracy: 0.56, top3: 0.79, macro_f1: 0.42, group_accuracy: 0.7, test: "จังหวัดที่ไม่เคยเห็น" },
      per_class: { rice: { f1: 0.75, precision: 0.7, recall: 0.8, n: 1609 } },
      sure: [{ threshold: 0.6, share: 0.64, accuracy: 0.85 }, { share: 1 }],
      confusion_pairs: [{ truth: "sugarcane", answer: "cassava", share: 0.16 }, { truth: "x", answer: "y", share: 0 }],
    },
    ground: { accuracy: 0.94, roadside: { note: "ภาพข้างถนนยังเชื่อไม่ได้" } },
  });
  const m = s.satellite!;
  expect(m.main).toMatchObject({ accuracy: 0.67, top3: 0.88, macroF1: 0.6, groupAccuracy: 0.76, test: "ทดสอบ 9,000 แปลง" });
  expect(m.main!.perClass[0]).toEqual({ key: "rice", f1: 0.75, precision: 0.7, recall: 0.8, n: 1609, predicted: null });
  expect(m.main!.confusion).toEqual([{ truth: "sugarcane", predicted: "cassava", share: 0.16, n: null }]);
  expect(m.unseen).toMatchObject({ accuracy: 0.56, top3: 0.79, macroF1: 0.42, groupAccuracy: 0.7, test: "จังหวัดที่ไม่เคยเห็น" });
  expect(m.sure).toEqual([{ threshold: 0.6, share: 0.64, accuracy: 0.85 }]);
  expect(m.tests).toEqual([]);
  expect(s.ground!.roadsideNote).toBe("ภาพข้างถนนยังเชื่อไม่ได้");
  expect(s.ground!.unseen).toBeNull();
});

import {
  CANNOT_TELL,
  currentStep,
  draftFromItem,
  emptyDraft,
  isComplete,
  isDirty,
  keyChoice,
  nextItemId,
  setConfidence,
  setCrop,
  setField,
  setNote,
  setVisibility,
  stepsFor,
  toPatch,
} from "./answerFlow";

const answered = {
  answer: { field_present: true, visibility: "clear" as const, crop_key: "rice", confidence: "high" as const, human_note: "a", answered_by: "u", answered_at: "2026-12-18T04:00:00" },
};

describe("answer flow order", () => {
  test("starts at the field question and walks the job's order", () => {
    let d = emptyDraft();
    expect(currentStep(d)).toBe("field");
    d = setField(d, true);
    expect(currentStep(d)).toBe("visibility");
    d = setVisibility(d, "partial");
    expect(currentStep(d)).toBe("crop");
    d = setCrop(d, "maize");
    expect(currentStep(d)).toBe("confidence");
    expect(isComplete(d)).toBe(false);
    d = setConfidence(d, "medium");
    expect(currentStep(d)).toBe("note");
    expect(isComplete(d)).toBe(true);
  });

  test("no field skips visibility and clears it", () => {
    let d = setVisibility(setField(emptyDraft(), true), "clear");
    d = setField(d, false);
    expect(d.visibility).toBeNull();
    expect(stepsFor(d)).toEqual(["field", "crop", "confidence", "note"]);
    expect(currentStep(d)).toBe("crop");
    d = setConfidence(setCrop(d, "uncultivated"), "high");
    expect(isComplete(d)).toBe(true);
    expect(toPatch(d, "t").visibility).toBeNull();
  });

  test("not visible suggests cannot tell, but never overrides a chosen crop", () => {
    expect(setVisibility(setField(emptyDraft(), true), "not_visible").crop_key).toBe(CANNOT_TELL);
    const chosen = setCrop(setField(emptyDraft(), true), "rice");
    expect(setVisibility(chosen, "not_visible").crop_key).toBe("rice");
  });

  test("number keys map to the buttons of each fixed step", () => {
    const d = emptyDraft();
    expect(keyChoice("field", "1", d)?.field_present).toBe(true);
    expect(keyChoice("field", "n", d)?.field_present).toBe(false);
    expect(keyChoice("field", "3", d)).toBeNull();
    expect(keyChoice("visibility", "2", d)?.visibility).toBe("partial");
    expect(keyChoice("visibility", "4", d)).toBeNull();
    expect(keyChoice("confidence", "3", d)?.confidence).toBe("low");
    expect(keyChoice("crop", "1", d)).toBeNull();
    expect(keyChoice("note", "1", d)).toBeNull();
  });

  test("dirty compares with the saved answer, ignoring note whitespace", () => {
    const d = draftFromItem(answered);
    expect(isDirty(d, answered)).toBe(false);
    expect(isDirty(setNote(d, " a "), answered)).toBe(false);
    expect(isDirty(setCrop(d, "maize"), answered)).toBe(true);
    expect(isDirty(emptyDraft(), { answer: null })).toBe(false);
    expect(isDirty(setField(emptyDraft(), true), { answer: null })).toBe(true);
  });

  test("patch carries updated_at, trimmed note and the optional status", () => {
    const p = toPatch(setNote(draftFromItem(answered), "  ใบกว้าง  "), "2026-12-18T04:10:22.123456", "checked");
    expect(p).toEqual({
      updated_at: "2026-12-18T04:10:22.123456",
      field_present: true,
      visibility: "clear",
      crop_key: "rice",
      confidence: "high",
      human_note: "ใบกว้าง",
      status: "checked",
    });
    expect("status" in toPatch(emptyDraft(), "x")).toBe(false);
  });

  test("note is capped at 2000 characters", () => {
    expect(setNote(emptyDraft(), "x".repeat(3000)).human_note).toHaveLength(2000);
  });
});

describe("next item", () => {
  const items = [
    { id: "a", status: "answered" },
    { id: "b", status: "answered" },
    { id: "c", status: "new" },
    { id: "d", status: "new" },
  ];
  test("goes to the next unanswered item after the current one", () => {
    expect(nextItemId(items, "a")).toBe("c");
    expect(nextItemId(items, "c")).toBe("d");
  });
  test("falls back to the next item, then null at the end", () => {
    const all = items.map((x) => ({ ...x, status: "answered" }));
    expect(nextItemId(all, "a")).toBe("b");
    expect(nextItemId(all, "d")).toBeNull();
  });
});

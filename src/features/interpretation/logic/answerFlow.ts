import type { AnswerPatch, Confidence, Item, Visibility } from "../types";

// The answer flow of the job, in its order (SPEC "Page"): 1 is there a field, 2 how visible, 3 which crop
// (or uncultivated / land cover), 4 how sure, then an optional note. Pure functions: the panel renders them.

export type Step = "field" | "visibility" | "crop" | "confidence" | "note";
export const STEPS: Step[] = ["field", "visibility", "crop", "confidence", "note"];

export interface Draft {
  field_present: boolean | null;
  visibility: Visibility | null;
  crop_key: string | null;
  confidence: Confidence | null;
  human_note: string;
}

export const VISIBILITIES: Visibility[] = ["clear", "partial", "not_visible"];
export const CONFIDENCES: Confidence[] = ["high", "medium", "low"];
/** Land with no field: what is usually there. Shown first in the crop step when "no field" was answered. */
export const NO_FIELD_KEYS = ["uncultivated", "forest", "built_up", "water", "aquaculture", "cannot_tell"];
export const CANNOT_TELL = "cannot_tell";

export const emptyDraft = (): Draft => ({ field_present: null, visibility: null, crop_key: null, confidence: null, human_note: "" });

export function draftFromItem(item: Pick<Item, "answer"> | null | undefined): Draft {
  const a = item?.answer;
  if (!a) return emptyDraft();
  return {
    field_present: a.field_present ?? null,
    visibility: a.visibility ?? null,
    crop_key: a.crop_key ?? null,
    confidence: a.confidence ?? null,
    human_note: a.human_note ?? "",
  };
}

/** Visibility only means something when there is a field to see. */
export const needsVisibility = (d: Draft) => d.field_present !== false;

/** The steps that apply to this draft, in order. */
export function stepsFor(d: Draft): Step[] {
  return needsVisibility(d) ? STEPS : STEPS.filter((s) => s !== "visibility");
}

export function stepDone(d: Draft, s: Step): boolean {
  switch (s) {
    case "field":
      return d.field_present !== null;
    case "visibility":
      return !needsVisibility(d) || d.visibility !== null;
    case "crop":
      return d.crop_key !== null;
    case "confidence":
      return d.confidence !== null;
    case "note":
      return true;
  }
}

/** The first step still open ("note" when everything required is there). */
export function currentStep(d: Draft): Step {
  for (const s of stepsFor(d)) if (!stepDone(d, s)) return s;
  return "note";
}

export const isComplete = (d: Draft) => stepsFor(d).every((s) => stepDone(d, s));

/** Set the field question. "No field" clears visibility (not applicable). */
export function setField(d: Draft, present: boolean): Draft {
  return { ...d, field_present: present, visibility: present ? d.visibility : null };
}

/** Set visibility. "Not visible" suggests "cannot tell" when no crop is chosen yet. */
export function setVisibility(d: Draft, v: Visibility): Draft {
  const next: Draft = { ...d, visibility: v };
  if (v === "not_visible" && !d.crop_key) next.crop_key = CANNOT_TELL;
  return next;
}

export const setCrop = (d: Draft, key: string): Draft => ({ ...d, crop_key: key });
export const setConfidence = (d: Draft, c: Confidence): Draft => ({ ...d, confidence: c });
export const setNote = (d: Draft, note: string): Draft => ({ ...d, human_note: note.slice(0, 2000) });

/** Number keys of the fixed-choice steps (1-based, as printed on the buttons). Null: not a choice key. */
export function keyChoice(step: Step, key: string, d: Draft): Draft | null {
  const k = key.toLowerCase();
  if (step === "field") {
    if (k === "1" || k === "y") return setField(d, true);
    if (k === "2" || k === "n") return setField(d, false);
    return null;
  }
  if (step === "visibility") {
    const i = Number(k) - 1;
    return i >= 0 && i < VISIBILITIES.length ? setVisibility(d, VISIBILITIES[i]) : null;
  }
  if (step === "confidence") {
    const i = Number(k) - 1;
    return i >= 0 && i < CONFIDENCES.length ? setConfidence(d, CONFIDENCES[i]) : null;
  }
  return null;
}

const norm = (v: string | null | undefined) => (v ?? "").trim();

/** Is the draft different from what the server holds for this item? */
export function isDirty(d: Draft, item: Pick<Item, "answer"> | null | undefined): boolean {
  const s = draftFromItem(item);
  return (
    d.field_present !== s.field_present ||
    d.visibility !== s.visibility ||
    d.crop_key !== s.crop_key ||
    d.confidence !== s.confidence ||
    norm(d.human_note) !== norm(s.human_note)
  );
}

/** The PATCH body: every answer key (the server records who/when), with the item's updated_at for conflicts. */
export function toPatch(d: Draft, updatedAt: string, status?: "answered" | "checked"): AnswerPatch {
  const body: AnswerPatch = {
    updated_at: updatedAt,
    field_present: d.field_present,
    visibility: needsVisibility(d) ? d.visibility : null,
    crop_key: d.crop_key,
    confidence: d.confidence,
    human_note: d.human_note.trim(),
  };
  if (status) body.status = status;
  return body;
}

/** The next item to open after saving: the next unanswered one after `current`, else the next one, else null. */
export function nextItemId<T extends { id: string; status: string }>(items: T[], current: string): string | null {
  const i = items.findIndex((x) => x.id === current);
  if (i < 0) return items[0]?.id ?? null;
  for (let j = i + 1; j < items.length; j++) if (items[j].status === "new") return items[j].id;
  return items[i + 1]?.id ?? null;
}

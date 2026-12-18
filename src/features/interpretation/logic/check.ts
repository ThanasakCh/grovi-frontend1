import type { AreaFeature, CheckAnswer, CheckLevel, CheckPoint, CheckSize, CI, ClassList, Confidence } from "../types";
import { satLevel } from "./tiers";
import { haToRai } from "./units";

// Accuracy check of an area job (design Part 4; research accuracy_reporting.md sections 5-6; Olofsson 2014 /
// Stehman 2014 on the server). The page draws nothing itself: it estimates the size of a check before it is made,
// builds the answer of a point, hides the map while answering, and words the server's report.

// ------------------------------------------------------------------------------------------ size estimate

/** Mirrors the server (services/interpretation_accuracy.py): points per stratum, extra share, reserves. */
export const CHECK_SIZES: Record<CheckSize, { nMin: number; extra: number }> = {
  quick: { nMin: 20, extra: 0 },
  standard: { nMin: 30, extra: 0.1 },
  thorough: { nMin: 50, extra: 0.1 },
};
export const NONAG_GROUPS = ["forest", "water", "built_up"];
/** Seconds per point: a guess (20-40 s) until it is measured on a real job. */
export const SECONDS_PER_POINT: [number, number] = [20, 40];

/**
 * Strata the server will make from a round's map: each class-level crop, each group of group-only plots, unsure,
 * and non-agriculture (the rest of the drawn area). Class or group strata under 3 % of the area merge into one
 * "other" stratum when two or more are small.
 */
export function estimateStrata(features: AreaFeature[], boundaryHa: number, groupOf: (key: string) => string | null): string[] {
  const ha = new Map<string, number>();
  let crop = 0;
  for (const f of features) {
    const p = f.properties;
    const lv = satLevel(p) ?? "unsure";
    const g = p.group || groupOf(p.key);
    const a = Number.isFinite(p.ha) ? (p.ha as number) : 0;
    let h: string;
    if (lv === "unsure") h = "unsure";
    else if (g && NONAG_GROUPS.includes(g)) continue;
    else h = lv === "group" ? (g ? `g:${g}` : "unsure") : `c:${p.key}`;
    ha.set(h, (ha.get(h) ?? 0) + a);
    crop += a;
  }
  const total = Math.max(boundaryHa, crop);
  if (total - crop > 1e-4) ha.set("nonag", total - crop);
  for (const prefix of ["c:", "g:"]) {
    const small = [...ha.keys()].filter((k) => k.startsWith(prefix) && (ha.get(k) ?? 0) < 0.03 * total);
    if (small.length > 1) {
      const sum = small.reduce((s, k) => s + (ha.get(k) ?? 0), 0);
      small.forEach((k) => ha.delete(k));
      ha.set(`${prefix}other`, sum);
    }
  }
  return [...ha.keys()].sort();
}

export const reservesFor = (n: number) => Math.max(3, Math.ceil(n * 0.2));

/** Points to answer (and minutes, at 20-40 s a point) for a check of this size over `strata` strata. */
export function estimateCheck(strata: number, size: CheckSize): { points: number; minutes: [number, number] } {
  const { nMin, extra } = CHECK_SIZES[size];
  const points = strata * nMin + Math.round(strata * nMin * extra);
  return { points, minutes: [Math.round((points * SECONDS_PER_POINT[0]) / 60), Math.round((points * SECONDS_PER_POINT[1]) / 60)] };
}

// ------------------------------------------------------------------------------------------ answering

export interface CheckForm {
  /** Is there a farm plot at the point? null = not answered yet. */
  field: boolean | null;
  /** "crop": a crop is named; "group": only the crop group is known. */
  mode: "crop" | "group";
  key: string | null;
  group: string | null;
  confidence: Confidence | null;
  mixed: boolean;
  note: string;
}
export const emptyForm = (): CheckForm => ({ field: null, mode: "crop", key: null, group: null, confidence: null, mixed: false, note: "" });
export function formOf(a: CheckAnswer | null | undefined): CheckForm {
  if (!a) return emptyForm();
  return { field: a.field_present, mode: a.ref_group && !a.ref_key ? "group" : "crop", key: a.ref_key, group: a.ref_group, confidence: a.confidence, mixed: a.mixed, note: a.note ?? "" };
}

export type FormProblem = "field" | "crop" | "group" | "confidence" | "noFieldKey";

/** The request body of an answer, or what is still missing. Without a plot only non-farm classes may be named. */
export function checkBody(f: CheckForm, classes: ClassList | null): CheckAnswer | FormProblem {
  if (f.field === null) return "field";
  if (!f.confidence) return "confidence";
  const note = f.note.trim() ? f.note.trim().slice(0, 2000) : null;
  if (f.field) {
    if (f.mode === "group") {
      if (!f.group) return "group";
      return { field_present: true, ref_key: null, ref_group: f.group, confidence: f.confidence, mixed: f.mixed, note };
    }
    if (!f.key) return "crop";
    return { field_present: true, ref_key: f.key, ref_group: null, confidence: f.confidence, mixed: f.mixed, note };
  }
  if (f.key) {
    const g = classes?.classes.find((c) => c.key === f.key)?.group;
    if (g && ![...NONAG_GROUPS, "uncultivated"].includes(g)) return "noFieldKey";
  }
  return { field_present: false, ref_key: f.key, ref_group: null, confidence: f.confidence, mixed: f.mixed, note };
}

/** Classes that may be named where there is no farm plot (forest, water, built-up, uncultivated). */
export function noFieldClasses(classes: ClassList | null): string[] {
  return (classes?.classes ?? []).filter((c) => [...NONAG_GROUPS, "uncultivated"].includes(c.group)).map((c) => c.key);
}

/** Points still to answer (skipped points are replaced by reserves and drop out). */
export const activePoints = (pts: CheckPoint[]) => pts.filter((p) => !p.skipped);
export function checkProgress(pts: CheckPoint[]): { done: number; total: number; skipped: number } {
  const act = activePoints(pts);
  return { done: act.filter((p) => p.answer).length, total: act.length, skipped: pts.filter((p) => p.skipped).length };
}
/** The next unanswered point after position `from` (wrapping), or -1 when every point is answered. */
export function nextOpen(pts: CheckPoint[], from: number): number {
  const act = activePoints(pts);
  for (let k = 1; k <= act.length; k++) {
    const i = (from + k) % act.length;
    if (!act[i].answer) return i;
  }
  return -1;
}

/**
 * What the area page may show. While a check point is answered the map, the class table, the chips, the plot
 * popups, the badges and the round views are all hidden: the map itself would give the AI's answer away.
 */
export interface Surface {
  result: boolean;
  table: boolean;
  popup: boolean;
  badges: boolean;
  rounds: boolean;
  greyBase: boolean;
}
export function surfaceFor(mode: "result" | "edit" | "check-setup" | "check-answer" | "check-report"): Surface {
  if (mode === "check-answer") return { result: false, table: false, popup: false, badges: false, rounds: false, greyBase: false };
  if (mode === "edit") return { result: true, table: false, popup: false, badges: false, rounds: false, greyBase: true };
  if (mode === "check-setup" || mode === "check-report") return { result: true, table: false, popup: false, badges: false, rounds: false, greyBase: true };
  return { result: true, table: true, popup: true, badges: true, rounds: true, greyBase: true };
}

// ------------------------------------------------------------------------------------------ report

const pctN = (x: number | null | undefined, d = 0) => (x === null || x === undefined ? "–" : `${(x * 100).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}%`);
/** "81% (76–86%)" */
export function pctCI(ci: CI | null | undefined, d = 0): string {
  if (!ci || ci.estimate === null) return "–";
  return `${pctN(ci.estimate, d)} (${pctN(ci.ci_low, d)}–${pctN(ci.ci_high, d)})`;
}
/** Percentage points of a change with its 95 % CI: "+4.2 (−1.0 to +9.4)". */
export function ppCI(ci: CI | null | undefined): string {
  if (!ci || ci.estimate === null) return "–";
  const f = (x: number | null) => (x === null ? "–" : `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`);
  return `${f(ci.estimate)} (${f(ci.ci_low)} … ${f(ci.ci_high)})`;
}
const raiFmt = (x: number) => Math.round(x).toLocaleString("en-US");
/** "720 ± 90" (rai; the server's CI is symmetric unless cut at 0). */
export function raiCI(ci: CI | null | undefined): string {
  if (!ci || ci.estimate === null) return "–";
  const half = ci.se !== null ? 1.959963984540054 * ci.se : ((ci.ci_high ?? ci.estimate) - (ci.ci_low ?? ci.estimate)) / 2;
  return `${raiFmt(ci.estimate)} ± ${raiFmt(half)}`;
}
export const raiRange = (ci: CI | null | undefined) => (!ci || ci.estimate === null ? "–" : `${raiFmt(ci.ci_low ?? 0)}–${raiFmt(ci.ci_high ?? 0)}`);
export const haRai = (ha: number) => haToRai(ha);

/** The name of a report label: a class key, "group:<g>", "unsure" or "none". */
export function labelName(label: string, classes: ClassList | null, lang: "TH" | "EN", className: (key: string) => string): string {
  if (label === "unsure") return lang === "TH" ? "ไม่แน่ใจ" : "Unsure";
  if (label === "none") return lang === "TH" ? "ไม่มีแปลงพืช" : "No crop plot";
  if (label.startsWith("group:")) {
    const g = classes?.groups.find((x) => x.key === label.slice(6));
    const name = g ? (lang === "TH" ? g.th : g.en) : label.slice(6);
    return lang === "TH" ? `กลุ่ม${name}` : `${name} (group)`;
  }
  return className(label);
}

/** Rows of the per-class table: crop classes first by mapped area, then group-only, unsure and none. */
export function reportRows(level: CheckLevel) {
  const rank = (l: string) => (l === "none" ? 3 : l === "unsure" ? 2 : l.startsWith("group:") ? 1 : 0);
  return [...level.classes].sort((a, b) => rank(a.label) - rank(b.label) || (b.map_rai ?? 0) - (a.map_rai ?? 0) || a.label.localeCompare(b.label));
}

/** The error matrix in area proportions: rows = map, columns = reference, both in table order, with row/column sums. */
export function matrixView(level: CheckLevel) {
  const labels = reportRows(level).map((r) => r.label);
  for (const l of level.labels) if (!labels.includes(l)) labels.push(l);
  const cell = (i: string, j: string) => level.matrix[i]?.[j] ?? 0;
  const rowSum = labels.map((i) => labels.reduce((s, j) => s + cell(i, j), 0));
  const colSum = labels.map((j) => labels.reduce((s, i) => s + cell(i, j), 0));
  return { labels, cell, rowSum, colSum, diag: labels.reduce((s, l) => s + cell(l, l), 0) };
}

export const pct = pctN;

import type { AreaFeature, ClassList, Item } from "../types";
import { CLASS_TABLE, lddCode } from "./landuse";
import { satLevel, type SatLevel } from "./tiers";
import { haToRai } from "./units";

// Numbers behind the area result panel (v2 look): the class table that doubles as the legend, totals per level,
// the click popup, and the plots people answered.

export const LEVELS: SatLevel[] = ["class", "group", "unsure"];

export interface ClassRow {
  /** The AI's top class key (unsure plots count under their best guess). */
  key: string;
  n: number;
  ha: number;
  /** AI confidence: mean top-1 probability weighted by area (not accuracy). Null when no plot carries `p`. */
  conf: number | null;
  /** Hectares of this class at each level: the level-split bar. */
  lv: Record<SatLevel, number>;
}

const zero = (): Record<SatLevel, number> => ({ class: 0, group: 0, unsure: 0 });

/** One row per AI top class, largest area first (ties by key, so the order is stable). */
export function classRows(features: AreaFeature[]): ClassRow[] {
  const m = new Map<string, ClassRow & { pw: number; w: number; ps: number; pn: number }>();
  for (const f of features) {
    const p = f.properties;
    const key = p.key || "unknown";
    const r = m.get(key) ?? { key, n: 0, ha: 0, conf: null, lv: zero(), pw: 0, w: 0, ps: 0, pn: 0 };
    const ha = Number.isFinite(p.ha) ? (p.ha as number) : 0;
    r.n += 1;
    r.ha += ha;
    r.lv[satLevel(p) ?? "unsure"] += ha;
    if (typeof p.p === "number" && Number.isFinite(p.p)) {
      r.pw += p.p * ha;
      r.w += ha;
      r.ps += p.p;
      r.pn += 1;
    }
    m.set(key, r);
  }
  return [...m.values()]
    .map(({ pw, w, ps, pn, ...r }) => ({ ...r, conf: w > 0 ? pw / w : pn > 0 ? ps / pn : null }))
    .sort((a, b) => b.ha - a.ha || a.key.localeCompare(b.key));
}

/** Hectares and plot count per level. */
export function levelTotals(features: AreaFeature[]): Record<SatLevel, { ha: number; n: number }> {
  const out = { class: { ha: 0, n: 0 }, group: { ha: 0, n: 0 }, unsure: { ha: 0, n: 0 } };
  for (const f of features) {
    const lv = satLevel(f.properties) ?? "unsure";
    out[lv].ha += Number.isFinite(f.properties.ha) ? (f.properties.ha as number) : 0;
    out[lv].n += 1;
  }
  return out;
}

/** Rai as a plain number with grouping: "1,234.5" (one decimal) or "1,235" (digits = 0). */
export function raiNum(ha: number, digits = 1): string {
  const v = haToRai(Number.isFinite(ha) ? ha : 0);
  return v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
/** Hectares with grouping, two decimals for small plots. */
export function haNum(ha: number): string {
  const v = Number.isFinite(ha) ? ha : 0;
  const d = v < 100 ? 2 : 1;
  return v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}

/** Level-split bar segments (share of the row's area), dropping slivers under 0.5 %. */
export function levelSplit(row: ClassRow): { level: SatLevel; share: number }[] {
  if (row.ha <= 0) return [{ level: "unsure", share: 1 }];
  return LEVELS.map((level) => ({ level, share: row.lv[level] / row.ha })).filter((s) => s.share >= 0.005);
}

// ------------------------------------------------------------------------------------------ answered plots

/** client_ref of an item made from one plot of an area job ("ตอบแปลงนี้"). */
export const plotRef = (jobId: string, index: number) => `area:${jobId}:${index}`;

/** The plot index of an item's client_ref for this job, or null. */
export function plotIndexOf(ref: string | null | undefined, jobId: string): number | null {
  if (!ref) return null;
  const head = `area:${jobId}:`;
  if (!ref.startsWith(head)) return null;
  const n = Number(ref.slice(head.length));
  return Number.isInteger(n) && n >= 0 ? n : null;
}

export interface PlotAnswer {
  index: number;
  itemId: string;
  setId: string;
  setName: string;
  seq: number;
  answered: boolean;
  /** The person's crop, when answered with a crop. */
  cropKey: string | null;
  lon: number | null;
  lat: number | null;
}

/** Items of the sets that came from plots of this job, one per plot (the answered one, else the newest). */
export function plotAnswers(items: (Item & { setName?: string })[], jobId: string, nPlots: number): Map<number, PlotAnswer> {
  const out = new Map<number, PlotAnswer>();
  const at = new Map<number, string>();
  for (const it of items) {
    // Newer servers link items to their plot (source_job_id/source_index, first round only here); else the client_ref tag.
    const linked = it.source_job_id === jobId && (it.source_round ?? 1) === 1 && Number.isInteger(it.source_index) ? (it.source_index as number) : null;
    const index = linked ?? plotIndexOf(it.client_ref, jobId);
    if (index === null || index >= nPlots) continue;
    const answered = it.status === "answered" || it.status === "checked";
    const a: PlotAnswer = {
      index,
      itemId: it.id,
      setId: it.set_id,
      setName: it.setName ?? "",
      seq: it.seq,
      answered,
      cropKey: answered ? it.answer?.crop_key ?? null : null,
      lon: it.lon,
      lat: it.lat,
    };
    const prev = out.get(index);
    if (!prev || (answered && !prev.answered) || (answered === prev.answered && it.updated_at > (at.get(index) ?? ""))) {
      out.set(index, a);
      at.set(index, it.updated_at);
    }
  }
  return out;
}

/** "ตอบแล้ว X จาก N แปลง": N = plots sent to a person, X = those answered. */
export function answerProgress(answers: Map<number, PlotAnswer>): { answered: number; sent: number } {
  let answered = 0;
  for (const a of answers.values()) if (a.answered) answered++;
  return { answered, sent: answers.size };
}

// ------------------------------------------------------------------------------------------ popup

export interface PopupData {
  index: number;
  key: string;
  /** Unsure plots show the class as the AI's guess ("AI เดาว่า"). */
  guess: boolean;
  ldd: string;
  level: SatLevel;
  /** The group named by a group-level answer. */
  group: string | null;
  ha: number;
  conf: number | null;
  second: { key: string; p: number | null } | null;
  /** Year of the pictures (CE), when known. */
  year: number | null;
  answer: { seq: number; setName: string; answered: boolean; cropKey: string | null; ldd: string; same: boolean | null } | null;
}

/** Everything the popup shows for one plot. */
export function popupData(f: AreaFeature, index: number, year: number | null, answer: PlotAnswer | undefined): PopupData {
  const p = f.properties;
  const level = satLevel(p) ?? "unsure";
  return {
    index,
    key: p.key,
    guess: level === "unsure",
    ldd: lddCode(p.key, true),
    level,
    group: p.group ?? null,
    ha: Number.isFinite(p.ha) ? (p.ha as number) : 0,
    conf: typeof p.p === "number" ? p.p : null,
    second: p.second ? { key: p.second, p: typeof p.p2 === "number" ? p.p2 : null } : null,
    year,
    answer: answer
      ? {
          seq: answer.seq,
          setName: answer.setName,
          answered: answer.answered,
          cropKey: answer.cropKey,
          ldd: lddCode(answer.cropKey, true),
          same: answer.answered && answer.cropKey ? answer.cropKey === p.key : null,
        }
      : null,
  };
}

/**
 * Name of a class: the server's list in the user's language, else the LDD table, else the key. `short` prefers the
 * table's short name (the server's names can be long, e.g. "พื้นที่ชุมชนและสิ่งปลูกสร้าง"), for tables and chips.
 */
export function className(classes: ClassList | null, key: string | null | undefined, lang: "TH" | "EN", short = false): string {
  if (!key) return "–";
  if (short && CLASS_TABLE[key]) return lang === "TH" ? CLASS_TABLE[key].th : CLASS_TABLE[key].en;
  const c = classes?.classes.find((x) => x.key === key);
  if (c) return lang === "TH" ? c.th : c.en;
  const t = CLASS_TABLE[key];
  if (t) return lang === "TH" ? t.th : t.en;
  return key;
}

/** Point inside-ish of a polygon for a badge when no item position is known: the mean of the outer ring. */
export function ringCenter(f: AreaFeature): [number, number] | null {
  const ring = f.geometry?.coordinates?.[0];
  if (!ring || ring.length < 3) return null;
  const pts = ring.slice(0, -1);
  const x = pts.reduce((s, c) => s + c[0], 0) / pts.length;
  const y = pts.reduce((s, c) => s + c[1], 0) / pts.length;
  return [x, y];
}

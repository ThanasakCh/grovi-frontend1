import * as turf from "@turf/turf";
import type { Feature, MultiPolygon, Polygon as GjPolygon } from "geojson";
import type { AreaAnswer, AreaFeature, GuidanceCounts, ItemJob, Job, RerunReport, SinceLatest } from "../types";
export type { GuidanceCounts, SinceLatest } from "../types";
import { satLevel, type SatLevel } from "./tiers";
import { haToRai } from "./units";

// Guided re-runs (design Part 2): the state of the re-run job, the engine report in plain numbers, the plots people
// answered per round, and "ที่เปลี่ยน" (what changed between two rounds), computed here by intersecting the rounds.

// ------------------------------------------------------------------------------------------ re-run job

export type RerunState = "none" | "queued" | "running" | "done" | "failed";

/** State of the newest re-run job of an area job. */
export function rerunState(job: Pick<Job, "rerun_job"> | null | undefined): RerunState {
  const s = job?.rerun_job?.status;
  if (!s) return "none";
  if (s === "queued" || s === "running" || s === "done") return s;
  return "failed"; // failed or cancelled
}
export const rerunOpen = (st: RerunState) => st === "queued" || st === "running";

/** Rounds of a finished area job (1 when the server does not send them). */
export function roundCount(job: Pick<Job, "latest_round" | "rounds"> | null | undefined): number {
  return Math.max(1, job?.latest_round ?? job?.rounds?.length ?? 1);
}

/** The re-run button needs at least one usable answer: an answered plot, a point answer, or an edited shape with a crop. */
export function guidanceCount(answers: AreaAnswer[], points: number, shapesWithCrop: number): number {
  let answered = 0;
  for (const a of answers) if (isAnswered(a) && a.crop_key) answered++;
  return answered + points + shapesWithCrop;
}
export const isAnswered = (a: Pick<AreaAnswer, "status">) => a.status === "answered" || a.status === "checked";

/** The brief of the re-run job shows a server error message; null when there is none. */
export const rerunError = (j: ItemJob | null | undefined) => (j && (j.status === "failed" || j.status === "cancelled") ? j.error : null);

// ------------------------------------------------------------------------------------------ engine report

export interface ReportView {
  fallback: boolean;
  reason: string | null;
  backoff: boolean;
  /** "ทดสอบปิดคำตอบทีละแปลง: ถูก x → y จาก n แปลง" */
  lopo: { before: number; after: number; n: number } | null;
  changedRai: number | null;
  changedShare: number | null;
  used: { plots: number; points: number; shapes: number } | null;
  dropped: number;
  droppedReasons: { reason: string; n: number }[];
  suggestions: number;
}

/** The engine's report as plain numbers for the panel. */
export function reportView(r: RerunReport | null | undefined): ReportView | null {
  if (!r) return null;
  const n = r.lopo_n ?? 0;
  const lopo =
    n > 0 && typeof r.lopo_before === "number" && typeof r.lopo_after === "number"
      ? { before: Math.round(r.lopo_before * n), after: Math.round(r.lopo_after * n), n }
      : null;
  const reasons = new Map<string, number>();
  for (const d of r.dropped ?? []) reasons.set(d.reason, (reasons.get(d.reason) ?? 0) + 1);
  return {
    fallback: Boolean(r.fallback),
    reason: r.fallback_reason ?? null,
    backoff: Boolean(r.backoff),
    lopo,
    changedRai: typeof r.changed_ha === "number" ? haToRai(r.changed_ha) : null,
    changedShare: typeof r.changed_share === "number" ? r.changed_share : null,
    used: r.used ? { plots: r.used.plots ?? 0, points: r.used.points ?? 0, shapes: r.used.shapes ?? 0 } : null,
    dropped: Math.max(r.used?.dropped ?? 0, r.dropped?.length ?? 0),
    droppedReasons: [...reasons.entries()].map(([reason, k]) => ({ reason, n: k })).sort((a, b) => b.n - a.n),
    suggestions: r.suggestions?.length ?? 0,
  };
}

/** Suggested plots ("แปลงที่ควรตอบต่อ") that are real plots of the round and not yet sent to a person. */
export function openSuggestions(r: RerunReport | null | undefined, nPlots: number, sent: Set<number>): number[] {
  const out: number[] = [];
  for (const s of r?.suggestions ?? []) {
    if (Number.isInteger(s.index) && s.index >= 0 && s.index < nPlots && !sent.has(s.index) && !out.includes(s.index)) out.push(s.index);
  }
  return out;
}

// ------------------------------------------------------------------------------------------ "ที่เปลี่ยน"

export interface ChangeRow {
  from: string;
  to: string;
  rai: number;
  groupChanged: boolean;
}
export interface ChangeResult {
  /** Changed pieces (geometry of the overlap) coloured by the later round; `groupChanged` = solid outline. */
  pieces: { geometry: GjPolygon | MultiPolygon; from: string; to: string; groupChanged: boolean; rai: number; human: boolean }[];
  rows: ChangeRow[];
  changedRai: number;
  /** Part of `changedRai` inside plots the later round took from people (answered plots and edited shapes: `human`). */
  humanRai: number;
  /** Same crop, but the later round is surer (unsure → group/class, group → class). */
  surerRai: number;
  totalRai: number;
}

/** Pieces smaller than this are slivers from boundaries moving slightly (0.1 ha). */
export const MIN_PIECE_M2 = 1000;
const RANK: Record<SatLevel, number> = { unsure: 0, group: 1, class: 2 };

type Box = [number, number, number, number];
function boxOf(f: AreaFeature): Box | null {
  const ring = f.geometry?.coordinates?.[0];
  if (!ring?.length) return null;
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const [x, y] of ring) {
    if (x < a) a = x;
    if (y < b) b = y;
    if (x > c) c = x;
    if (y > d) d = y;
  }
  return [a, b, c, d];
}
const overlaps = (p: Box, q: Box) => p[0] <= q[2] && q[0] <= p[2] && p[1] <= q[3] && q[1] <= p[3];

/**
 * What changed from round A to round B: every overlap of a plot of A with a plot of B whose crop differs (by the
 * AI's top class key), at least 0.1 ha. The group decides the outline (solid = group changed, dashed = only the crop).
 */
export function changeTable(a: AreaFeature[], b: AreaFeature[], groupOf: (key: string) => string | null): ChangeResult {
  const grp = (f: AreaFeature) => f.properties.group || groupOf(f.properties.key) || f.properties.key;
  const boxesA = a.map(boxOf);
  const pieces: ChangeResult["pieces"] = [];
  const rows = new Map<string, ChangeRow>();
  let changedM2 = 0;
  let humanM2 = 0;
  let surerM2 = 0;
  let totalM2 = 0;
  for (const fb of b) {
    const bb = boxOf(fb);
    if (!bb) continue;
    totalM2 += safeArea(fb);
    for (let i = 0; i < a.length; i++) {
      const ba = boxesA[i];
      if (!ba || !overlaps(ba, bb)) continue;
      const fa = a[i];
      const same = fa.properties.key === fb.properties.key;
      const surer = same && RANK[satLevel(fb.properties) ?? "unsure"] > RANK[satLevel(fa.properties) ?? "unsure"];
      if (same && !surer) continue;
      const g = intersect(fa, fb);
      if (!g) continue;
      const m2 = turf.area(g);
      if (m2 < MIN_PIECE_M2) continue;
      if (same) {
        surerM2 += m2;
        continue;
      }
      const groupChanged = grp(fa) !== grp(fb);
      const rai = m2 / 1600;
      const human = Boolean(fb.properties.human);
      changedM2 += m2;
      if (human) humanM2 += m2;
      pieces.push({ geometry: g.geometry, from: fa.properties.key, to: fb.properties.key, groupChanged, rai, human });
      const k = `${fa.properties.key}>${fb.properties.key}`;
      const r = rows.get(k) ?? { from: fa.properties.key, to: fb.properties.key, rai: 0, groupChanged };
      r.rai += rai;
      rows.set(k, r);
    }
  }
  return {
    pieces,
    rows: [...rows.values()].sort((x, y) => y.rai - x.rai || x.from.localeCompare(y.from) || x.to.localeCompare(y.to)),
    changedRai: changedM2 / 1600,
    humanRai: humanM2 / 1600,
    surerRai: surerM2 / 1600,
    totalRai: totalM2 / 1600,
  };
}

function safeArea(f: AreaFeature): number {
  try {
    return turf.area(f as Feature<GjPolygon>);
  } catch {
    return 0;
  }
}
function intersect(a: AreaFeature, b: AreaFeature): Feature<GjPolygon | MultiPolygon> | null {
  try {
    return turf.intersect(turf.featureCollection([a as Feature<GjPolygon>, b as Feature<GjPolygon>]));
  } catch {
    return null; // a broken ring never stops the table
  }
}

/** The first N rows, the rest folded into "อื่น ๆ อีก k แบบ". */
export function foldRows(rows: ChangeRow[], n: number): { shown: ChangeRow[]; more: { count: number; rai: number } | null } {
  if (rows.length <= n) return { shown: rows, more: null };
  const rest = rows.slice(n);
  return { shown: rows.slice(0, n), more: { count: rest.length, rai: rest.reduce((s, r) => s + r.rai, 0) } };
}

/** Rai of plots answered by a person in a round's map (the re-run marks them `human`). */
export const humanPlots = (features: AreaFeature[]) => features.filter((f) => f.properties.human).length;

// ------------------------------------------------------------------------------------------ round picker (v2 fix)

/** The round the map shows (null = the latest) and the round it is compared with (null = the one before it). */
export function roundPick(latest: number, shownSel: number | null, againstSel: number | null): { shown: number; against: number | null } {
  const top = Math.max(1, latest);
  const shown = Math.min(Math.max(1, shownSel ?? top), top);
  if (shown < 2) return { shown, against: null };
  const against = Math.min(Math.max(1, againstSel ?? shown - 1), shown - 1);
  return { shown, against };
}

export interface RoundHeadline {
  /** Area that changed crop between the two rounds (pieces of 0.1 ha or more). */
  changedRai: number;
  share: number;
  /** Of that, inside plots the later round took from people (answered plots, edited shapes). */
  answersRai: number;
  /** The rest: places nobody answered. */
  aiRai: number;
  /** How the later round treated the places nobody answered: kept the AI's own guess, or adjusted it. */
  aiMode: "kept" | "adjusted" | "unknown";
  backoff: boolean;
}

/** The headline of a round: what changed from the compared round, split into people's answers vs the AI's own. */
export function roundHeadline(change: ChangeResult, report: RerunReport | null | undefined): RoundHeadline {
  const changed = change.changedRai;
  const answers = Math.min(changed, change.humanRai);
  return {
    changedRai: changed,
    share: change.totalRai > 0 ? changed / change.totalRai : 0,
    answersRai: answers,
    aiRai: Math.max(0, changed - answers),
    aiMode: !report ? "unknown" : report.fallback ? "kept" : "adjusted",
    backoff: Boolean(report?.backoff),
  };
}

/** Counts a re-run queued now would use (the server's `guidance`, counted like the re-run), else the page's own count. */
export function usableNow(server: GuidanceCounts | null | undefined, local: { total: number; plots: number; points: number; shapes: number }) {
  if (server && typeof server.answers === "number") {
    return { total: server.answers, plots: server.work_items ?? 0, points: server.points ?? 0, shapes: server.shapes ?? 0 };
  }
  return local;
}

export type RerunBlock = "open" | "none" | "nothing-new" | null;
/**
 * May the re-run button run, and if not, why: a re-run is already open, there is no usable answer, or nothing was
 * answered, drawn or changed since the latest round took its answers (same answers = the same round again).
 * `since` unknown (older server) never blocks.
 */
export function rerunGate(o: { open: boolean; usable: number; latest: number; since: SinceLatest | null | undefined }): { block: RerunBlock; fresh: number | null } {
  const fresh = o.since && o.since.round === o.latest && o.latest > 1 ? o.since.total : null;
  if (o.open) return { block: "open", fresh };
  if (o.usable < 1) return { block: "none", fresh };
  if (fresh === 0) return { block: "nothing-new", fresh };
  return { block: null, fresh };
}

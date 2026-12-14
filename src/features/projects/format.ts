import type { Point, PointType, Segment } from "./types";

const BKK = "Asia/Bangkok";

/** Backend timestamps are naive UTC ("2026-12-01T03:20:00"); treat missing zone as UTC. */
export function parseServerDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const hasZone = /([zZ]|[+-]\d{2}:?\d{2})$/.test(value);
  const iso = hasZone || value.length <= 10 ? value : `${value}Z`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** YYYY-MM-DD in Asia/Bangkok. */
export function bangkokDate(d: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: BKK, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

export function pointDay(p: Pick<Point, "observed_at">): string {
  const d = parseServerDate(p.observed_at);
  return d ? bangkokDate(d) : "";
}

const locale = (lang: "TH" | "EN") => (lang === "EN" ? "en-GB" : "th-TH");

export function fmtTime(value: string | Date | null | undefined, lang: "TH" | "EN") {
  const d = value instanceof Date ? value : parseServerDate(value);
  if (!d) return "";
  return new Intl.DateTimeFormat(locale(lang), { timeZone: BKK, hour: "2-digit", minute: "2-digit" }).format(d);
}

export function fmtDate(value: string | Date | null | undefined, lang: "TH" | "EN", withYear = true) {
  const d = value instanceof Date ? value : value && value.length === 10 ? new Date(`${value}T12:00:00+07:00`) : parseServerDate(value);
  if (!d) return "";
  return new Intl.DateTimeFormat(locale(lang), {
    timeZone: BKK, day: "numeric", month: "short", ...(withYear ? { year: "2-digit" } : {}),
  }).format(d);
}

export function fmtDateTime(value: string | Date | null | undefined, lang: "TH" | "EN") {
  const d = value instanceof Date ? value : parseServerDate(value);
  if (!d) return "";
  return `${fmtDate(d, lang)} ${fmtTime(d, lang)}`;
}

/** `datetime-local` value (Bangkok wall clock) ↔ ISO UTC. */
export function toLocalInput(d: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: BKK, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

export function fromLocalInput(value: string): string | null {
  if (!value) return null;
  const d = new Date(`${value}:00+07:00`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function chainageLabel(m: number | null | undefined, lang: "TH" | "EN" = "TH"): string {
  if (m === null || m === undefined || !Number.isFinite(m)) return "";
  const rounded = Math.max(0, Math.round(m));
  const km = Math.floor(rounded / 1000);
  const rest = String(rounded % 1000).padStart(3, "0");
  return `${lang === "EN" ? "km" : "กม."} ${km}+${rest}`;
}

export function pointChainage(p: Point, lang: "TH" | "EN") {
  if (p.chainage_m === null || p.chainage_m === undefined) return "";
  if (lang === "TH" && p.chainage_label) return p.chainage_label;
  return chainageLabel(p.chainage_m, lang);
}

export function fmtKm(m: number | null | undefined, digits = 2) {
  if (m === null || m === undefined || !Number.isFinite(m)) return "–";
  return (m / 1000).toFixed(digits);
}

export function fmtBytes(n: number | null | undefined): string {
  if (!n && n !== 0) return "";
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
}

export function segmentFor(segments: Segment[], key: string | null | undefined) {
  return key ? segments.find((s) => s.key === key) ?? null : null;
}

/** Colour + one-character glyph per point type (used for map icons and badges). */
// text: the glyph colour on the fill (map symbols, legend badges), at least 4.5:1 against it (WCAG AA,
// measured): a dark ink of the same family on the three light fills, white on the dark ones. structure was
// indigo-500 (#6366f1, 4.47:1 with white) and is indigo-600 now.
// "report" (SPEC-B): problem reports; orange-700, white glyph (5.2:1), the colour of the "แจ้งปัญหา" job
// (set B round 3; was violet). On the map a report is a triangle, never a circle, so it differs from the
// orange "outfall" circle by shape too. Not in POINT_TYPES (survey types only).
export const POINT_TYPE_STYLE: Record<PointType | "report", { color: string; glyph: string; text: string }> = {
  observation: { color: "#10b981", glyph: "M", text: "#022c22" },
  outfall: { color: "#f97316", glyph: "↓", text: "#431407" },
  structure: { color: "#4f46e5", glyph: "▲", text: "#ffffff" },
  cross_section: { color: "#0ea5e9", glyph: "⊥", text: "#082f49" },
  hazard: { color: "#e11d48", glyph: "!", text: "#ffffff" },
  other: { color: "#64748b", glyph: "•", text: "#ffffff" },
  report: { color: "#c2410c", glyph: "!", text: "#ffffff" },
  // Area types (owner-approved mockups 2026-12-14): รุกล้ำ red, ตลิ่งพัง amber, ขยะ/วัชพืช lime, น้ำท่วมขัง blue,
  // ขอบเขตงาน near-black (dashed outline, no fill on the map).
  encroachment: { color: "#dc2626", glyph: "E", text: "#ffffff" },
  bank_erosion: { color: "#d97706", glyph: "B", text: "#1c1917" },
  waste_weeds: { color: "#65a30d", glyph: "W", text: "#1a2e05" },
  ponding: { color: "#2563eb", glyph: "≈", text: "#ffffff" },
  work_area: { color: "#0f172a", glyph: "□", text: "#ffffff" },
};

/** Area types in the "วาดพื้นที่" form (in this order); "อื่น ๆ" is the existing type "other". */
export const AREA_TYPES: PointType[] = ["encroachment", "bank_erosion", "waste_weeds", "ponding", "work_area", "other"];
/** Every type a survey point may have (filters, legend): the point types, then the area-only ones. */
export const ALL_SURVEY_TYPES: PointType[] = ["observation", "outfall", "structure", "cross_section", "hazard", "encroachment", "bank_erosion", "waste_weeds", "ponding", "work_area", "other"];
/** The point is a drawn area (or line): drawn as its shape on the map, not as a marker. */
export const isShape = (p: Pick<Point, "geometry_type" | "geometry">) =>
  Boolean(p.geometry && (p.geometry_type === "polygon" || p.geometry_type === "line"));
/** A drawn area (polygon): the only shape the app draws, reshapes and edits in the area form. Lines come from
 *  the API only and are shown, not reshaped. */
export const isArea = (p: Pick<Point, "geometry_type" | "geometry">) => Boolean(p.geometry && p.geometry_type === "polygon");

/** Review status chips (SPEC-B): amber = waiting, emerald = approved, slate = not published. */
export const REVIEW_STYLE: Record<"pending" | "approved" | "rejected", { bg: string; fg: string; border: string }> = {
  pending: { bg: "#fef3c7", fg: "#78350f", border: "#f59e0b" },
  approved: { bg: "#d1fae5", fg: "#064e3b", border: "#10b981" },
  rejected: { bg: "#e2e8f0", fg: "#334155", border: "#94a3b8" },
};

/** Point-list filters added by SPEC-B (server side: GET /points?review_status=…&mine=1). */
export interface ReviewFilter {
  review_status?: "pending" | "approved" | "rejected";
  mine?: boolean;
}

/** A number with thousands separators in the user's language (digits stay 0-9). */
export function fmtNumber(n: number | null | undefined, lang: "TH" | "EN", maxDigits = 2): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "";
  return new Intl.NumberFormat(locale(lang), { maximumFractionDigits: maxDigits }).format(n);
}

/** Baht amount in millions with two decimals ("12.35"). */
export function fmtMillion(n: number | null | undefined, lang: "TH" | "EN"): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "";
  return new Intl.NumberFormat(locale(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n / 1e6);
}

export const POINT_TYPES: PointType[] = ["observation", "outfall", "structure", "cross_section", "hazard", "other"];

export function thumbOf(p: Point): string | null {
  return p.thumb_url ?? p.photos?.find((ph) => ph.uploaded !== false && (ph.thumb_url || ph.view_url))?.thumb_url
    ?? p.photos?.find((ph) => ph.view_url)?.view_url ?? null;
}

export function photoCount(p: Point): number {
  return p.photos?.length ?? p.photo_count ?? 0;
}

export const isHexColor = (v: string) => /^#[0-9a-fA-F]{6}$/.test(v);

export function extOf(name: string) {
  const m = /\.([a-z0-9]+)$/i.exec(name);
  return m ? m[1].toLowerCase() : "";
}

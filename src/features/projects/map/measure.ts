import type { Position } from "geojson";

// Map tools maths (ruler, area, coordinates, "go to"): pure functions, no map, no DOM (measure.test.ts).
//
// Measurements are taken in UTM zone 47N (EPSG:32647, WGS 84), the grid the backend uses for chainage and the
// survey team uses on paper: every vertex is projected, lengths are straight lines in grid metres and areas are
// the shoelace formula in grid square metres. chainage.ts only has a local metric frame (good for chainage along
// a line, not for printing E/N), so the exact transverse Mercator projection lives here: Krüger's series to the
// 4th order of n (Karney 2011), accurate to well under a millimetre inside a zone. No new dependency.

const A_WGS = 6378137;
const F_WGS = 1 / 298.257223563;
const K0 = 0.9996;
const E0 = 500000;
const RAD = Math.PI / 180;
/** Zone of the Mae Kha project (Chiang Mai). */
export const UTM_ZONE = 47;

const n = F_WGS / (2 - F_WGS);
const n2 = n * n;
const n3 = n2 * n;
const n4 = n3 * n;
const AA = (A_WGS / (1 + n)) * (1 + n2 / 4 + n4 / 64);
const ALPHA = [n / 2 - (2 * n2) / 3 + (5 * n3) / 16 + (41 * n4) / 180, (13 * n2) / 48 - (3 * n3) / 5 + (557 * n4) / 1440, (61 * n3) / 240 - (103 * n4) / 140, (49561 * n4) / 161280];
const BETA = [n / 2 - (2 * n2) / 3 + (37 * n3) / 96 - n4 / 360, n2 / 48 + n3 / 15 - (437 * n4) / 1440, (17 * n3) / 480 - (37 * n4) / 840, (4397 * n4) / 161280];
const DELTA = [2 * n - (2 * n2) / 3 - 2 * n3 + (116 * n4) / 45, (7 * n2) / 3 - (8 * n3) / 5 - (227 * n4) / 45, (56 * n3) / 15 - (136 * n4) / 35, (4279 * n4) / 630];
const ECC = (2 * Math.sqrt(n)) / (1 + n); // first eccentricity

const centralMeridian = (zone: number) => zone * 6 - 183;

/** WGS 84 longitude / latitude → UTM easting / northing (northern hemisphere) in the given zone (default 47). */
export function toUtm(lng: number, lat: number, zone = UTM_ZONE): { e: number; n: number; zone: number } {
  const phi = lat * RAD;
  const dl = (lng - centralMeridian(zone)) * RAD;
  const s = Math.sin(phi);
  const t = Math.sinh(Math.atanh(s) - ECC * Math.atanh(ECC * s));
  const xi = Math.atan2(t, Math.cos(dl));
  const eta = Math.atanh(Math.sin(dl) / Math.sqrt(1 + t * t));
  let x = eta;
  let y = xi;
  for (let j = 1; j <= 4; j += 1) {
    x += ALPHA[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
    y += ALPHA[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
  }
  return { e: E0 + K0 * AA * x, n: K0 * AA * y, zone };
}

/** UTM easting / northing (northern hemisphere) → WGS 84 longitude / latitude. */
export function fromUtm(e: number, nn: number, zone = UTM_ZONE): { lng: number; lat: number } {
  const xi = nn / (K0 * AA);
  const eta = (e - E0) / (K0 * AA);
  let xi1 = xi;
  let eta1 = eta;
  for (let j = 1; j <= 4; j += 1) {
    xi1 -= BETA[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    eta1 -= BETA[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  const chi = Math.asin(Math.sin(xi1) / Math.cosh(eta1));
  let phi = chi;
  for (let j = 1; j <= 4; j += 1) phi += DELTA[j - 1] * Math.sin(2 * j * chi);
  const lng = centralMeridian(zone) + Math.atan2(Math.sinh(eta1), Math.cos(xi1)) / RAD;
  return { lng, lat: phi / RAD };
}

// ------------------------------------------------------------------ measurements

/** A polyline: each segment's length and the total, in UTM 47N metres. */
export function lineMeasure(pts: Position[], zone = UTM_ZONE): { segments: number[]; total: number } {
  const u = pts.map((p) => toUtm(p[0], p[1], zone));
  const segments: number[] = [];
  for (let i = 1; i < u.length; i += 1) segments.push(Math.hypot(u[i].e - u[i - 1].e, u[i].n - u[i - 1].n));
  return { segments, total: segments.reduce((a, b) => a + b, 0) };
}

/**
 * A closed polygon (first vertex not repeated): area by the shoelace formula in UTM 47N square metres, each
 * side's length (the last side closes back to the first vertex) and the perimeter.
 */
export function polygonMeasure(pts: Position[], zone = UTM_ZONE): { area: number; sides: number[]; perimeter: number } {
  if (pts.length < 2) return { area: 0, sides: [], perimeter: 0 };
  const u = pts.map((p) => toUtm(p[0], p[1], zone));
  // Shift to the first vertex: the products stay small (no loss of precision with 2,000,000 m northings).
  const x = u.map((p) => p.e - u[0].e);
  const y = u.map((p) => p.n - u[0].n);
  let twice = 0;
  const sides: number[] = [];
  const count = pts.length;
  for (let i = 0; i < count; i += 1) {
    const j = (i + 1) % count;
    twice += x[i] * y[j] - x[j] * y[i];
    if (count > 2 || i === 0) sides.push(Math.hypot(x[j] - x[i], y[j] - y[i]));
  }
  const area = count < 3 ? 0 : Math.abs(twice) / 2;
  return { area, sides, perimeter: sides.reduce((a, b) => a + b, 0) };
}

/** A corner rounded to 7 decimals (~1 cm), as areas are saved (areaShape cleanVertices, the API): measuring the
 *  rounded corners gives the same m² (and ไร่ งาน ตร.วา) in the measuring panel, the area form and the server. */
export const roundPosition = (p: Position): Position => [Number(p[0].toFixed(7)), Number(p[1].toFixed(7))];

/** Square metres → Thai land units: 1 ไร่ = 1,600 m², 1 งาน = 400 m², 1 ตร.วา = 4 m² (rounded to the nearest ตร.วา). */
export function thaiArea(m2: number): { rai: number; ngan: number; wa: number } {
  const wa = Math.max(0, Math.round(m2 / 4));
  return { rai: Math.floor(wa / 400), ngan: Math.floor((wa % 400) / 100), wa: wa % 100 };
}

// ------------------------------------------------------------------ formatting

type Lang = "TH" | "EN";
const grouped = (v: number, digits = 0) =>
  v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** Length: under 100 m with one decimal, under 1,000 m in whole metres, from 1,000 m in km (2 decimals). */
export function fmtLength(m: number, lang: Lang = "TH"): string {
  const unit = lang === "EN" ? ["m", "km"] : ["ม.", "กม."];
  if (!Number.isFinite(m)) return "–";
  // Rounded first: 999.6 m reads "1.00 km", not "1,000 m".
  if (Math.round(m) >= 1000) return `${grouped(m / 1000, 2)} ${unit[1]}`;
  // Also rounded first: 99.99 m (a 100 m side after projection round trips) reads "100 m", not "100.0 m".
  if (Math.round(m * 10) / 10 < 100) return `${grouped(m, 1)} ${unit[0]}`;
  return `${grouped(Math.round(m))} ${unit[0]}`;
}

/** Whole metres with thousands separators ("1,840 ม."). */
export function fmtMetres(m: number, lang: Lang = "TH"): string {
  return `${grouped(Math.round(m))} ${lang === "EN" ? "m" : "ม."}`;
}

/** "1,245 ตร.ม." (under 10 m² with one decimal). */
export function fmtArea(m2: number, lang: Lang = "TH"): string {
  return `${m2 < 10 ? grouped(m2, 1) : grouped(Math.round(m2))} ${lang === "EN" ? "m²" : "ตร.ม."}`;
}

/** "0 ไร่ 3 งาน 11 ตร.วา" */
export function fmtThaiArea(m2: number, lang: Lang = "TH"): string {
  const { rai, ngan, wa } = thaiArea(m2);
  return lang === "EN" ? `${grouped(rai)} rai ${ngan} ngan ${wa} sq. wa` : `${grouped(rai)} ไร่ ${ngan} งาน ${wa} ตร.วา`;
}

/** "18.85159, 98.97655" (latitude first, 5 decimals ≈ 1 m). */
export function fmtLatLng(lat: number, lng: number): string {
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

const spaced = (v: number) => String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
/** "UTM 47N 497 612 E 2 084 905 N" */
export function fmtUtm(lng: number, lat: number, zone = UTM_ZONE): string {
  const u = toUtm(lng, lat, zone);
  return `UTM ${zone}N ${spaced(u.e)} E ${spaced(u.n)} N`;
}

/** One line for the clipboard: "18.85159, 98.97655 (UTM 47N 497612 2084905)". */
export function copyText(lng: number, lat: number, zone = UTM_ZONE): string {
  const u = toUtm(lng, lat, zone);
  return `${fmtLatLng(lat, lng)} (UTM ${zone}N ${Math.round(u.e)} ${Math.round(u.n)})`;
}

// ------------------------------------------------------------------ "go to" input

export type GotoQuery =
  | { kind: "latlng"; lat: number; lng: number }
  | { kind: "utm"; e: number; n: number; zone: number; lat: number; lng: number }
  | { kind: "km"; m: number }
  | { kind: "error"; reason: "empty" | "format" | "range" };

const THAI_DIGITS = /[๐-๙]/g;

/**
 * What the user typed in "ไปที่":
 * - latitude, longitude: "18.85, 98.97" (a pair written longitude first is accepted when unambiguous)
 * - UTM 47N: "497612 2084905", "47N 497612 2084905", "497612E 2084905N"
 * - distance along the canal: "กม. 12+300", "12+300", "12.3 กม.", "km 12.3"
 */
export function parseGoto(raw: string): GotoQuery {
  let s = raw
    .replace(THAI_DIGITS, (d) => String(d.charCodeAt(0) - 0x0e50))
    .replace(/[，、]/g, ",")
    .replace(/ /g, " ")
    .trim()
    .toLowerCase();
  if (!s) return { kind: "error", reason: "empty" };

  // Distance along the canal.
  const hasUnit = /กม\.?|กิโลเมตร|\bkm\b\.?/.test(s);
  const k = s.replace(/กม\.?|กิโลเมตร|\bkm\b\.?|^ที่/g, " ").replace(/\s+/g, " ").trim();
  const plus = /^(\d+)\s*\+\s*(\d+(?:\.\d+)?)$/.exec(k);
  if (plus) return { kind: "km", m: Number(plus[1]) * 1000 + Number(plus[2]) };
  if (hasUnit) {
    if (/^\d+(?:\.\d+)?$/.test(k)) return { kind: "km", m: Number(k) * 1000 };
    return { kind: "error", reason: "format" };
  }

  // A pair of numbers: UTM (both large) or latitude, longitude (both small).
  let zone: number | null = null;
  s = s.replace(/(^|[\s,])(?:zone\s*)?(\d{1,2})\s*n(?=[\s,]|$)/, (_m, pre: string, z: string) => {
    zone = Number(z);
    return pre + " ";
  });
  s = s.replace(/(\d)\s*[en](?=[\s,;]|$)/g, "$1");
  if (/^utm\b/.test(s)) s = s.slice(3);
  const parts = s.split(/[\s,;]+/).filter(Boolean);
  if (parts.length !== 2 || !parts.every((p) => /^-?\d+(?:\.\d+)?$/.test(p))) return { kind: "error", reason: "format" };
  const [a, b] = parts.map(Number);
  if (Math.abs(a) >= 1000 && Math.abs(b) >= 1000) {
    const z = zone ?? UTM_ZONE;
    if (z < 1 || z > 60 || a < 100000 || a > 900000 || b < 0 || b > 9400000) return { kind: "error", reason: "range" };
    const g = fromUtm(a, b, z);
    return { kind: "utm", e: a, n: b, zone: z, lat: g.lat, lng: g.lng };
  }
  if (zone !== null || Math.abs(a) >= 1000 || Math.abs(b) >= 1000) return { kind: "error", reason: "format" };
  if (Math.abs(a) <= 90 && Math.abs(b) <= 180) return { kind: "latlng", lat: a, lng: b };
  if (Math.abs(b) <= 90 && Math.abs(a) <= 180) return { kind: "latlng", lat: b, lng: a };
  return { kind: "error", reason: "range" };
}

// ------------------------------------------------------------------ search text

/**
 * Text for matching typed searches: Unicode NFC, Thai sara am typed as nikhahit + sara aa (ํ + า) folded into ำ,
 * zero-width characters removed, lower case (Latin codes such as "m07"), runs of spaces collapsed.
 */
export function searchKey(s: string | null | undefined): string {
  return (s ?? "")
    .normalize("NFC")
    .replace(/ํา/g, "ำ")
    .replace(/[​-‍﻿]/g, "")
    .toLocaleLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Every word of the query appears somewhere in the haystack (already passed through searchKey). */
export function matchesAll(haystack: string, query: string): boolean {
  const words = searchKey(query).split(" ").filter(Boolean);
  return words.length > 0 && words.every((w) => haystack.includes(w));
}

// ---------------------------------------------------------------- label placement (screen pixels)

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const overlaps = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

type Pt = { x: number; y: number };
type Size = { w: number; h: number };

const boxAt = (at: Pt, size: Size, o: [number, number]): Box => {
  const cx = at.x + o[0];
  const cy = at.y + o[1];
  return { left: cx - size.w / 2, top: cy - size.h / 2, right: cx + size.w / 2, bottom: cy + size.h / 2 };
};
const grow = (covers: Box[], m: number) => covers.map((c) => ({ left: c.left - m, top: c.top - m, right: c.right + m, bottom: c.bottom + m }));
const insideView = (b: Box, view: Size) => b.left >= 0 && b.top >= 0 && b.right <= view.w && b.bottom <= view.h;

/**
 * The first of `offsets` (from `at`, label box centred on at + offset) where the label is fully on the map and
 * clear of every cover (the zoom / 3D / tools column, the top buttons, the phone's bottom panel), or null.
 */
export function clearSpot(at: Pt, size: Size, offsets: [number, number][], covers: Box[], view: Size, margin = 4): [number, number] | null {
  const grown = grow(covers, margin);
  for (const o of offsets) {
    const b = boxAt(at, size, o);
    if (insideView(b, view) && !grown.some((c) => overlaps(b, c))) return o;
  }
  return null;
}

/**
 * Where a measuring label goes so the map's own controls do not cover it: the first clear offset (see
 * clearSpot); when none is clear, the first one moved by the smallest step that clears every cover and keeps
 * it on the map (if no such step exists: the first one, kept on the map).
 */
export function placeLabel(at: Pt, size: Size, offsets: [number, number][], covers: Box[], view: Size, margin = 4): [number, number] {
  const found = clearSpot(at, size, offsets, covers, view, margin);
  if (found) return found;
  const grown = grow(covers, margin);
  const clamp = (o: [number, number]): [number, number] => {
    const b = boxAt(at, size, o);
    const dx = b.left < 0 ? -b.left : b.right > view.w ? view.w - b.right : 0;
    const dy = b.top < 0 ? -b.top : b.bottom > view.h ? view.h - b.bottom : 0;
    return [o[0] + dx, o[1] + dy];
  };
  const o = clamp([...(offsets[0] ?? [0, 0])] as [number, number]);
  // Every move that puts an edge of the label against an edge of a cover (or leaves it), in x and y: the
  // smallest one that leaves the label clear and on the map. Several controls sit close together (the button
  // column), so moving out of one may only be right when it does not land on the next.
  const b0 = boxAt(at, size, o);
  const dxs = [0, ...grown.flatMap((c) => [c.left - b0.right, c.right - b0.left])];
  const dys = [0, ...grown.flatMap((c) => [c.top - b0.bottom, c.bottom - b0.top])];
  let best: [number, number] | null = null;
  let bestCost = Infinity;
  for (const dx of dxs) {
    for (const dy of dys) {
      const cost = Math.abs(dx) + Math.abs(dy);
      if (cost >= bestCost) continue;
      const b = boxAt(at, size, [o[0] + dx, o[1] + dy]);
      if (insideView(b, view) && !grown.some((c) => overlaps(b, c))) {
        best = [o[0] + dx, o[1] + dy];
        bestCost = cost;
      }
    }
  }
  return best ?? o;
}

/** Where along a segment its label is tried: the middle first, then further out (still on the segment). */
const ALONG = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8];

/**
 * A segment's length label: at the middle of the segment, beside it (`offsets`, e.g. this side then the other
 * side). When that spot is under a control or the panel, the label slides along the segment to a stretch where
 * it is clear; failing that, it is nudged clear (placeLabel) beside the visible part of the segment (or beside its middle when a
 * control or the panel hides all of it). A segment whose middle is off the map keeps its label there. `t` is the fraction from a to b.
 */
export function placeAlong(a: Pt, b: Pt, size: Size, offsets: [number, number][], covers: Box[], view: Size, margin = 4): { t: number; offset: [number, number] } {
  const at = (t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  for (const t of ALONG) {
    const o = clearSpot(at(t), size, offsets, covers, view, margin);
    if (o) return { t, offset: o };
  }
  const seen = ALONG.find((t) => {
    const p = at(t);
    return p.x >= 0 && p.y >= 0 && p.x <= view.w && p.y <= view.h && !covers.some((c) => p.x > c.left && p.x < c.right && p.y > c.top && p.y < c.bottom);
  });
  if (seen !== undefined) return { t: seen, offset: placeLabel(at(seen), size, offsets, covers, view, margin) };
  // Hidden under a control or the panel along its whole length: the label still shows, moved just clear of it.
  const mid = at(0.5);
  const onMap = mid.x >= 0 && mid.y >= 0 && mid.x <= view.w && mid.y <= view.h;
  return { t: 0.5, offset: onMap ? placeLabel(mid, size, offsets, covers, view, margin) : (offsets[0] ?? [0, 0]) };
}

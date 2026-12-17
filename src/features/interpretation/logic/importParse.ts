import type { NewItem, Polygon } from "../types";
import { polygonIssue, validLonLat } from "./geo";

// Points and plots from a CSV (lon, lat, id) or GeoJSON file, parsed in the browser. The server checks again.

export const IMPORT_LIMITS = {
  maxFileBytes: 10 * 1024 * 1024,
  maxItems: 5000,
  plotMaxKm2: 25,
  plotMaxVertices: 2000,
  batch: 500,
};

export type RowProblem =
  | { kind: "bad_number"; row: number }
  | { kind: "out_of_range"; row: number }
  | { kind: "bad_shape"; row: number; issue: string }
  | { kind: "unsupported_geometry"; row: number; type: string };

export interface ImportResult {
  items: NewItem[];
  problems: RowProblem[];
  /** Notes for the preview: "swapped" (lat/lon looked swapped and were swapped back), "truncated", "multipolygon". */
  notes: string[];
  format: "csv" | "geojson";
}

/** One CSV line into cells (quotes, doubled quotes, comma / semicolon / tab separators). */
export function splitCsvLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

const LON = ["lon", "lng", "long", "longitude", "x", "ลองจิจูด"];
const LAT = ["lat", "latitude", "y", "ละติจูด"];
const ID = ["id", "client_ref", "ref", "code", "name", "plot_id", "รหัส"];

function detectSep(line: string): string {
  const counts = [",", ";", "\t"].map((s) => [s, line.split(s).length] as const);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 1 ? counts[0][0] : ",";
}

/** Thailand and its neighbours: lon 92..110, lat 0..30. Used only to spot swapped columns. */
const looksThaiLonLat = (lon: number, lat: number) => lon >= 92 && lon <= 110 && lat >= 0 && lat <= 30;

export function parseCsv(text: string, year?: number): ImportResult {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim() !== "");
  const res: ImportResult = { items: [], problems: [], notes: [], format: "csv" };
  if (!lines.length) return res;
  const sep = detectSep(lines[0]);
  const head = splitCsvLine(lines[0], sep).map((h) => h.toLowerCase());
  let iLon = head.findIndex((h) => LON.includes(h));
  let iLat = head.findIndex((h) => LAT.includes(h));
  let iId = head.findIndex((h) => ID.includes(h));
  let start = 1;
  if (iLon < 0 || iLat < 0) {
    // No header: the documented order lon, lat, id.
    const first = splitCsvLine(lines[0], sep);
    if (first.length >= 2 && Number.isFinite(Number(first[0])) && Number.isFinite(Number(first[1]))) {
      [iLon, iLat, iId, start] = [0, 1, first.length > 2 ? 2 : -1, 0];
    } else {
      res.problems.push({ kind: "bad_number", row: 1 });
      return res;
    }
  }
  let swapped = 0;
  for (let r = start; r < lines.length; r++) {
    if (res.items.length >= IMPORT_LIMITS.maxItems) {
      res.notes.push("truncated");
      break;
    }
    const cells = splitCsvLine(lines[r], sep);
    let lon = Number((cells[iLon] ?? "").replace(",", "."));
    let lat = Number((cells[iLat] ?? "").replace(",", "."));
    if (cells[iLon] === "" || cells[iLat] === "" || !Number.isFinite(lon) || !Number.isFinite(lat)) {
      res.problems.push({ kind: "bad_number", row: r + 1 });
      continue;
    }
    if (!looksThaiLonLat(lon, lat) && looksThaiLonLat(lat, lon)) {
      [lon, lat] = [lat, lon];
      swapped++;
    }
    if (!validLonLat(lon, lat)) {
      res.problems.push({ kind: "out_of_range", row: r + 1 });
      continue;
    }
    const ref = iId >= 0 ? (cells[iId] ?? "").slice(0, 200) : "";
    res.items.push({ kind: "point", lon, lat, ...(ref ? { client_ref: ref } : {}), ...(year ? { year } : {}) });
  }
  if (swapped) res.notes.push(`swapped:${swapped}`);
  return res;
}

interface GjGeometry {
  type: string;
  coordinates?: unknown;
  geometries?: GjGeometry[];
}
interface GjFeature {
  type: "Feature";
  geometry: GjGeometry | null;
  properties?: Record<string, unknown> | null;
}

function refOf(props: Record<string, unknown> | null | undefined): string {
  if (!props) return "";
  for (const k of ["client_ref", "id", "ID", "ref", "code", "name", "plot_id"]) {
    const v = props[k];
    if (v !== undefined && v !== null && String(v).trim()) return String(v).trim().slice(0, 200);
  }
  return "";
}

export function parseGeoJson(text: string, year?: number): ImportResult {
  const res: ImportResult = { items: [], problems: [], notes: [], format: "geojson" };
  const doc = JSON.parse(text) as { type?: string; features?: GjFeature[] } & GjGeometry;
  const features: GjFeature[] =
    doc.type === "FeatureCollection" ? doc.features ?? [] : doc.type === "Feature" ? [doc as unknown as GjFeature] : [{ type: "Feature", geometry: doc, properties: {} }];
  let multi = false;
  features.forEach((f, idx) => {
    const row = idx + 1;
    if (res.items.length >= IMPORT_LIMITS.maxItems) return;
    const g = f?.geometry;
    const ref = refOf(f?.properties);
    const extra = { ...(ref ? { client_ref: ref } : {}), ...(year ? { year } : {}) };
    if (!g) {
      res.problems.push({ kind: "unsupported_geometry", row, type: "null" });
      return;
    }
    if (g.type === "Point") {
      const [lon, lat] = (g.coordinates as number[]) ?? [];
      if (!validLonLat(Number(lon), Number(lat))) res.problems.push({ kind: "out_of_range", row });
      else res.items.push({ kind: "point", lon: Number(lon), lat: Number(lat), ...extra });
      return;
    }
    const polys: number[][][][] =
      g.type === "Polygon" ? [g.coordinates as number[][][]] : g.type === "MultiPolygon" ? (g.coordinates as number[][][][]) : [];
    if (!polys.length) {
      res.problems.push({ kind: "unsupported_geometry", row, type: g.type });
      return;
    }
    if (g.type === "MultiPolygon" && polys.length > 1) multi = true;
    polys.forEach((coords, k) => {
      const poly: Polygon = { type: "Polygon", coordinates: (coords ?? []).map((ring) => (ring ?? []).map((c) => [Number(c[0]), Number(c[1])])) };
      const issue = polygonIssue(poly, IMPORT_LIMITS.plotMaxKm2, IMPORT_LIMITS.plotMaxVertices);
      if (issue) res.problems.push({ kind: "bad_shape", row, issue });
      else res.items.push({ kind: "plot", geometry: poly, ...extra, ...(ref && polys.length > 1 ? { client_ref: `${ref}-${k + 1}`.slice(0, 200) } : {}) });
    });
  });
  if (multi) res.notes.push("multipolygon");
  if (res.items.length >= IMPORT_LIMITS.maxItems && features.length > res.items.length) res.notes.push("truncated");
  return res;
}

/** Parse a file by its name and content. Throws Error("too_big" | "bad_json" | "unknown_type"). */
export function parseImport(name: string, text: string, year?: number): ImportResult {
  if (text.length > IMPORT_LIMITS.maxFileBytes) throw new Error("too_big");
  const lower = name.toLowerCase();
  const trimmed = text.trimStart();
  if (lower.endsWith(".geojson") || lower.endsWith(".json") || trimmed.startsWith("{")) {
    try {
      return parseGeoJson(text, year);
    } catch {
      throw new Error("bad_json");
    }
  }
  if (lower.endsWith(".csv") || lower.endsWith(".txt") || lower.endsWith(".tsv")) return parseCsv(text, year);
  throw new Error("unknown_type");
}

/** Split into calls of at most `size` items (the server takes 1-500 per call). */
export function batches<T>(list: T[], size = IMPORT_LIMITS.batch): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

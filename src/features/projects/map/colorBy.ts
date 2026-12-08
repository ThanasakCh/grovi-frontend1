// Colouring a vector layer by one of its attributes (style.color_by, SPEC-A section 2):
//   categorical: ["match", ["to-string", ["get", field]], value, colour, …, other]
//   steps:       ["step", ["to-number", ["get", field], -1e9], other, min, colour, …]
// Values that are missing, empty, not a number (steps) or below the first `min` get `other_color`
// (default: style.color). `classify` is the same rule in plain JS (legend, tests), kept in step with the
// expressions: MapLibre's to-number turns null and "" into 0, so both are caught before the step.
import type { ExpressionSpecification } from "maplibre-gl";
import type { FeatureCollection } from "geojson";
import type { LayerStyle } from "../types";
import { normHex } from "./layerIcons";

export interface ColorByStop {
  /** Categorical: the value (compared as a string). */
  value?: string;
  /** Steps: the lower bound (inclusive). */
  min?: number;
  color: string;
  label: string;
}

export interface ColorBy {
  field: string;
  kind: "categorical" | "steps";
  stops: ColorByStop[];
  other_color: string;
  other_label: string | null;
}

const HEX = /^#[0-9a-fA-F]{6}$/;

/**
 * The layer's colour rule, or null when it has none or it is unusable (then the single style.color is
 * used, as before). Defensive: the backend validates, but a cached or hand-edited style must never break
 * the map; invalid stops are dropped, steps are sorted, duplicate values keep their first colour.
 */
export function parseColorBy(style: LayerStyle | null | undefined, fallbackColor: string): ColorBy | null {
  const raw = style?.color_by as unknown as Record<string, unknown> | null | undefined;
  if (!raw || typeof raw !== "object") return null;
  const field = typeof raw.field === "string" ? raw.field : "";
  const kind = raw.kind === "categorical" || raw.kind === "steps" ? raw.kind : null;
  if (!field.trim() || !kind || !Array.isArray(raw.stops)) return null;
  const stops: ColorByStop[] = [];
  const seen = new Set<string>();
  for (const s of raw.stops as Record<string, unknown>[]) {
    if (!s || typeof s !== "object" || typeof s.color !== "string" || !HEX.test(s.color)) continue;
    const label = typeof s.label === "string" && s.label.trim() ? s.label.trim() : null;
    if (kind === "categorical") {
      if (typeof s.value !== "string" && typeof s.value !== "number") continue;
      const value = String(s.value);
      if (seen.has(value)) continue;
      seen.add(value);
      stops.push({ value, color: s.color.toLowerCase(), label: label ?? value });
    } else {
      if (typeof s.min !== "number" || !Number.isFinite(s.min)) continue;
      const key = String(s.min);
      if (seen.has(key)) continue;
      seen.add(key);
      stops.push({ min: s.min, color: s.color.toLowerCase(), label: label ?? `≥ ${s.min}` });
    }
  }
  if (!stops.length) return null;
  if (kind === "steps") stops.sort((a, b) => a.min! - b.min!);
  const other = typeof raw.other_color === "string" && HEX.test(raw.other_color) ? raw.other_color.toLowerCase() : normHex(fallbackColor);
  const otherLabel = typeof raw.other_label === "string" && raw.other_label.trim() ? raw.other_label.trim() : null;
  return { field, kind, stops, other_color: other, other_label: otherLabel };
}

/** Index of the stop a feature value falls in, or -1 for "other". Mirrors the MapLibre expression. */
export function classify(cb: ColorBy, value: unknown): number {
  if (cb.kind === "categorical") {
    const s = value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
    return cb.stops.findIndex((x) => x.value === s);
  }
  let n: number;
  if (typeof value === "number") n = value;
  else if (typeof value === "string" && value !== "") n = Number(value);
  else return -1;
  if (!Number.isFinite(n)) return -1;
  let idx = -1;
  for (let i = 0; i < cb.stops.length; i += 1) if (n >= cb.stops[i].min!) idx = i;
  return idx;
}

/** One output per stop (a colour, an image id …), chosen per feature; `other` for everything else. */
export function byValue(cb: ColorBy, outputs: string[], other: string): ExpressionSpecification {
  const get: ExpressionSpecification = ["get", cb.field];
  if (cb.kind === "categorical") {
    const pairs = cb.stops.flatMap((s, i) => [s.value!, outputs[i]]);
    return ["match", ["to-string", get], ...pairs, other] as unknown as ExpressionSpecification;
  }
  const steps = cb.stops.flatMap((s, i) => [s.min!, outputs[i]]);
  const step = ["step", ["to-number", get, -1e9], other, ...steps] as unknown as ExpressionSpecification;
  // to-number(null) and to-number("") are 0 in MapLibre: send them (and booleans, objects) to "other".
  return [
    "case",
    ["any", ["==", ["typeof", get], "number"], ["all", ["==", ["typeof", get], "string"], ["!=", get, ""]]],
    step,
    other,
  ] as unknown as ExpressionSpecification;
}

/** The fill / line / circle colour expression of a layer with color_by. */
export function colorExpression(cb: ColorBy): ExpressionSpecification {
  return byValue(cb, cb.stops.map((s) => s.color), cb.other_color);
}

/** Every colour the rule can produce (stops, then "other"): badge and dot images to keep. */
export function colorByColors(cb: ColorBy): string[] {
  return [...new Set([...cb.stops.map((s) => s.color), cb.other_color])];
}

/** How many features fall in each stop, and how many in "other" (legend: show "other" only when used). */
export function countClasses(cb: ColorBy, fc: FeatureCollection): { counts: number[]; other: number } {
  const counts = cb.stops.map(() => 0);
  let other = 0;
  for (const f of fc.features) {
    const i = classify(cb, (f.properties ?? {})[cb.field]);
    if (i < 0) other += 1;
    else counts[i] += 1;
  }
  return { counts, other };
}

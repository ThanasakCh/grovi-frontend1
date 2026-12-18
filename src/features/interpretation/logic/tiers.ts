import type { AreaFeature, ClassList } from "../types";
import { classColor, groupColors, GROUP_COLORS, OTHER } from "./palette";
import { landClassColor, shade, tint } from "./landuse";

// Tiered answer of the satellite AI (engine docs/DESIGN.md "คำตอบสามระดับ"): the crop class when it is sure enough,
// else only the crop group when that is sure enough, else unsure (a person decides). The thresholds live in the
// engine's model file; the page only reads `level`.

export type SatLevel = "class" | "group" | "unsure";

/** The tier of a satellite answer or area polygon. Results of older engines carry only `unsure`. */
export function satLevel(a: { level?: string | null; unsure?: boolean | null } | null | undefined): SatLevel | null {
  if (!a) return null;
  if (a.level === "class" || a.level === "group" || a.level === "unsure") return a.level;
  return a.unsure ? "unsure" : "class";
}

/** The group key of a class key in the class list, or null. */
export function groupOf(classes: ClassList | null, key: string | null | undefined): string | null {
  if (!key) return null;
  return classes?.classes.find((c) => c.key === key)?.group ?? null;
}

/** Edge colour of an unsure polygon: white dashes on a dark casing, never a crop colour. */
export const UNSURE_COLOR = "#ffffff";

/** Colour of a class key: the server's class list when it knows the key, else the LDD table. */
export function colorOfClass(classes: ClassList | null, key: string | null | undefined, group?: string | null): string {
  if (key && classes?.classes.some((c) => c.key === key)) return classColor(classes, key);
  return landClassColor(key, group);
}

export interface AreaStyle {
  level: SatLevel;
  /** Fill colour (class: the class's shade; group: a paler tint of the group colour; unsure: the AI's guess, drawn only on request). */
  fill: string;
  /** Outline colour (class: the shade darkened; group: the group colour; unsure: white, dashed on the map). */
  line: string;
}

/**
 * Map style of an area polygon by tier, without hatching (display_colors.md §4.3): class = full colour with a darker
 * edge; group only = paler tint with the group colour as edge; unsure = no fill, white dashed edge.
 */
export function areaFeatureStyle(props: AreaFeature["properties"], classes: ClassList | null): AreaStyle {
  const level = satLevel(props) ?? "unsure";
  if (level === "group") {
    const g = props.group || groupOf(classes, props.key);
    const gc = (g && (groupColors(classes)[g] || GROUP_COLORS[g])) || OTHER;
    return { level, fill: tint(gc, 0.4), line: gc };
  }
  const c = colorOfClass(classes, props.key, props.group);
  if (level === "unsure") return { level, fill: c, line: UNSURE_COLOR };
  return { level, fill: c, line: shade(c, 0.28) };
}

export interface AreaRow {
  tier: SatLevel;
  /** Class key (class rows), group key (group rows) or "unsure". */
  key: string;
  n: number;
  ha: number;
}

/** Area by AI answer: class rows, then group-only rows, then one unsure row; each by area, largest first. */
export function areaSummary(features: AreaFeature[], classes: ClassList | null): AreaRow[] {
  const m = new Map<string, AreaRow>();
  for (const f of features) {
    const tier = satLevel(f.properties) ?? "unsure";
    const key = tier === "class" ? f.properties.key : tier === "group" ? f.properties.group || groupOf(classes, f.properties.key) || "unknown" : "unsure";
    const id = `${tier}:${key}`;
    const row = m.get(id) ?? { tier, key, n: 0, ha: 0 };
    row.n += 1;
    row.ha += f.properties.ha ?? 0;
    m.set(id, row);
  }
  const order: Record<SatLevel, number> = { class: 0, group: 1, unsure: 2 };
  return [...m.values()].sort((a, b) => order[a.tier] - order[b.tier] || b.ha - a.ha);
}

/** Polygons per tier from the area list counts; null for counts without the group count (older server). */
export function tierCounts(c: { features: number; unsure: number; group?: number } | null | undefined): Record<SatLevel, number> | null {
  if (!c || typeof c.group !== "number") return null;
  return { class: Math.max(0, c.features - c.unsure), group: c.group, unsure: Math.max(0, c.unsure - c.group) };
}

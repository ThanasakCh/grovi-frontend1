import type { AreaFeature, ClassList } from "../types";
import { classColor, groupColors, OTHER } from "./palette";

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

/** Edge colour of an unsure polygon: neutral, never a crop colour (built-up is already grey). */
export const UNSURE_COLOR = "#f8fafc";

/** Map style of an area polygon: its tier and colour (class: the class's group; group: the AI's group; unsure: neutral). */
export function areaFeatureStyle(props: AreaFeature["properties"], classes: ClassList | null): { level: SatLevel; color: string } {
  const level = satLevel(props) ?? "unsure";
  if (level === "unsure") return { level, color: UNSURE_COLOR };
  if (level === "group") {
    const g = props.group || groupOf(classes, props.key);
    return { level, color: (g && groupColors(classes)[g]) || OTHER };
  }
  return { level, color: classColor(classes, props.key) };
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

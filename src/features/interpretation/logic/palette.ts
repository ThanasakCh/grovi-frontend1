import type { ClassList } from "../types";

// Map colours of class groups. Categorical slots in fixed order (dataviz default palette, light mode,
// validated); at most 8 hues, so groups after the seventh fold into a neutral "other" grey.
export const SLOTS = ["#f2a600", "#f47230", "#00b894", "#ee7fac", "#008a17", "#6a4ce2", "#b5651d"];
export const OTHER = "#8a94a3";

/**
 * Colours that mean something on satellite imagery: paddy gold (never blue: it read as water), water blue-violet,
 * forest green, built-up grey. None is the AI blue of the page. Unknown groups take the slots in order.
 */
export const GROUP_COLORS: Record<string, string> = {
  paddy: "#f2c200",
  field_crop: "#f47230",
  plantation: "#00b894",
  orchard: "#b5651d",
  uncultivated: "#ee7fac",
  forest: "#0a7d1f",
  water: "#5b5fe0",
  built_up: OTHER,
  unknown: OTHER,
};

/** Colour per group key: the fixed meaning above, else the next free slot in the group order. */
export function groupColors(classes: ClassList | null): Record<string, string> {
  const out: Record<string, string> = {};
  let slot = 0;
  for (const g of classes?.groups ?? []) {
    if (GROUP_COLORS[g.key]) out[g.key] = GROUP_COLORS[g.key];
    else out[g.key] = slot < SLOTS.length ? SLOTS[slot++] : OTHER;
  }
  return out;
}

/** Colour of a class key: its group's colour; unknown keys are grey. */
export function classColor(classes: ClassList | null, key: string): string {
  const cls = classes?.classes.find((c) => c.key === key);
  if (!cls) return OTHER;
  return groupColors(classes)[cls.group] ?? OTHER;
}

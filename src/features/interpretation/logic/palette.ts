import type { ClassList } from "../types";

// Map colours of class groups. Categorical slots in fixed order (dataviz default palette, light mode,
// validated); at most 8 hues, so groups after the seventh fold into a neutral "other" grey.
export const SLOTS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2"];
export const OTHER = "#8a94a3";

/** Colour per group key, following the group order of the class list. */
export function groupColors(classes: ClassList | null): Record<string, string> {
  const out: Record<string, string> = {};
  (classes?.groups ?? []).forEach((g, i) => {
    out[g.key] = i < SLOTS.length ? SLOTS[i] : OTHER;
  });
  return out;
}

/** Colour of a class key: its group's colour; unknown keys are grey. */
export function classColor(classes: ClassList | null, key: string): string {
  const cls = classes?.classes.find((c) => c.key === key);
  if (!cls) return OTHER;
  return groupColors(classes)[cls.group] ?? OTHER;
}

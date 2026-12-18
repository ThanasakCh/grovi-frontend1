import type { ClassList } from "../types";
import { CLASS_TABLE, GROUP_COLORS as LDD_GROUPS, OTHER as NEUTRAL } from "./landuse";

// Map colours of class groups and classes. Known groups and classes follow the LDD land-use colour families
// (logic/landuse.ts, the central table). Groups the table does not know take categorical slots in order; at most
// 8 hues, so groups after the seventh fold into a neutral "other" grey.
export const SLOTS = ["#f2a600", "#f47230", "#00b894", "#ee7fac", "#008a17", "#6a4ce2", "#b5651d"];
export const OTHER = NEUTRAL;

/** Fixed group colours (LDD families); `unknown` is neutral. */
export const GROUP_COLORS: Record<string, string> = { ...LDD_GROUPS, unknown: OTHER };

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

/** Colour of a class key: its own shade from the LDD table, else its group's colour; unknown keys are grey. */
export function classColor(classes: ClassList | null, key: string): string {
  const cls = classes?.classes.find((c) => c.key === key);
  if (!cls) return OTHER;
  const own = CLASS_TABLE[key];
  if (own && own.group === cls.group) return own.color;
  return groupColors(classes)[cls.group] ?? OTHER;
}

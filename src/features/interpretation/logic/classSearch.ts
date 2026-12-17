import type { ClassList, CropClass } from "../types";

// Crop picker logic: search in Thai, English and the key; recent choices first; the rest by group.

export interface PickerRow {
  kind: "class";
  cls: CropClass;
  /** 1-9 when a number key picks it, else null. */
  num: number | null;
  section: "recent" | "first" | string;
}
export interface PickerHeader {
  kind: "header";
  section: string;
}

/** Lower-case, trimmed, Thai kept as is, spaces and "/" folded. */
export const fold = (s: string) => s.toLowerCase().normalize("NFC").replace(/[\s/_-]+/g, " ").trim();

/** Score of a class for a query: 0 = no match; higher is better. */
export function matchScore(cls: CropClass, query: string): number {
  const q = fold(query);
  if (!q) return 1;
  const th = fold(cls.th);
  const en = fold(cls.en);
  const key = fold(cls.key);
  if (th === q || en === q || key === q) return 100;
  if (th.startsWith(q) || en.startsWith(q) || key.startsWith(q)) return 50;
  if (en.split(" ").some((w) => w.startsWith(q))) return 30;
  if (th.includes(q) || en.includes(q) || key.includes(q)) return 10;
  return 0;
}

export function searchClasses(list: CropClass[], query: string): CropClass[] {
  const scored = list.map((c, i) => ({ c, i, s: matchScore(c, query) })).filter((x) => x.s > 0);
  scored.sort((a, b) => b.s - a.s || a.i - b.i);
  return scored.map((x) => x.c);
}

/** Recent keys: newest first, unique, at most `max`, only keys that exist. */
export function pushRecent(recent: string[], key: string, max = 6): string[] {
  return [key, ...recent.filter((k) => k !== key)].slice(0, max);
}

/**
 * Rows of the picker. Without a query: optional "first" keys (e.g. land cover after "no field"), recent, then
 * every group in the list order. With a query: the matches only, best first. Number keys go to the first 9
 * class rows in display order.
 */
export function pickerRows(
  classes: ClassList,
  query: string,
  recent: string[],
  firstKeys: string[] = [],
): (PickerRow | PickerHeader)[] {
  const byKey = new Map(classes.classes.map((c) => [c.key, c] as const));
  const rows: (PickerRow | PickerHeader)[] = [];
  let n = 0;
  const add = (cls: CropClass, section: string) => {
    n += 1;
    rows.push({ kind: "class", cls, num: n <= 9 ? n : null, section });
  };
  if (fold(query)) {
    for (const c of searchClasses(classes.classes, query)) add(c, "search");
    return rows;
  }
  const shown = new Set<string>();
  const first = firstKeys.map((k) => byKey.get(k)).filter((c): c is CropClass => Boolean(c));
  if (first.length) {
    rows.push({ kind: "header", section: "first" });
    for (const c of first) {
      add(c, "first");
      shown.add(c.key);
    }
  }
  const rec = recent.map((k) => byKey.get(k)).filter((c): c is CropClass => Boolean(c) && !shown.has(c!.key));
  if (rec.length) {
    rows.push({ kind: "header", section: "recent" });
    for (const c of rec) {
      add(c, "recent");
      shown.add(c.key);
    }
  }
  for (const g of classes.groups) {
    const members = classes.classes.filter((c) => c.group === g.key && !shown.has(c.key));
    if (!members.length) continue;
    rows.push({ kind: "header", section: g.key });
    for (const c of members) add(c, g.key);
  }
  return rows;
}

/** The class a number key picks in these rows, or null. */
export function classForNumber(rows: (PickerRow | PickerHeader)[], num: number): CropClass | null {
  const r = rows.find((x): x is PickerRow => x.kind === "class" && x.num === num);
  return r ? r.cls : null;
}

export function classLabel(classes: ClassList | null, key: string | null | undefined, lang: "TH" | "EN"): string {
  if (!key) return "–";
  const c = classes?.classes.find((x) => x.key === key);
  if (!c) return key;
  return lang === "TH" ? c.th : c.en;
}

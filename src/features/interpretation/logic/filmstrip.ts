// Frames of the monthly evidence strip (pure; used by Filmstrip.tsx).

export interface Frame {
  month: number;
  /** Index of this month's frame in the strip, or null when the strip has no picture for it. */
  index: number | null;
  label: string;
}

/** The 12 months of `year` with the strip index of each month that has a frame. */
export function framesOf(months: string[], year: number | null): Frame[] {
  const y = year ?? (months[0] ? Number(months[0].slice(0, 4)) : new Date().getFullYear());
  return Array.from({ length: 12 }, (_, i) => {
    const key = `${y}-${String(i + 1).padStart(2, "0")}`;
    const idx = months.indexOf(key);
    return { month: i + 1, index: idx >= 0 ? idx : null, label: key };
  });
}

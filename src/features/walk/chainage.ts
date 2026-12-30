// Where along the canal: metres from km 0+000 at the head of the canal, measured on the centreline of the design model; whole metres only.

/** [metres from km 0+000, x east, y north], in the coordinates of one place. */
export type Axis = [number, number, number][];

/** Metres along the axis at the place on it that is closest to (x, y). */
export function metresAt(axis: Axis, x: number, y: number): number {
  let best = Infinity;
  let m = axis[0][0];
  for (let i = 0; i + 1 < axis.length; i++) {
    const [m0, x0, y0] = axis[i];
    const [m1, x1, y1] = axis[i + 1];
    const dx = x1 - x0;
    const dy = y1 - y0;
    const t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy)));
    const d = Math.hypot(x - x0 - t * dx, y - y0 - t * dy);
    if (d < best) {
      best = d;
      m = m0 + t * (m1 - m0);
    }
  }
  return m;
}

/** 214.7 → "0+215", as chainage is written on the project's drawings. */
export function chainage(metres: number): string {
  const m = Math.max(0, Math.round(metres));
  return `${Math.floor(m / 1000)}+${String(m % 1000).padStart(3, "0")}`;
}

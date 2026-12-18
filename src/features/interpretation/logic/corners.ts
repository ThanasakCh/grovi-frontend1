/**
 * Handles only where a drawn ring really turns: the outline of an area job can carry many near-straight vertices
 * (a hull of plots), and a handle on each reads as noise. A vertex counts when the line turns by more than
 * `minTurnDeg`, at least `minGapDeg` (degrees of latitude, ~65 m) from the last handle. Longitude is scaled by
 * cos(lat) so angles are true on the ground.
 */
export function ringCorners(ring: number[][], minTurnDeg = 14, minGapDeg = 0.0006): number[][] {
  const closed = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
  const pts = closed ? ring.slice(0, -1) : ring.slice();
  const n = pts.length;
  if (n < 3) return pts;
  const lat = pts.reduce((s, p) => s + p[1], 0) / n;
  const k = Math.cos((lat * Math.PI) / 180);
  const out: number[][] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 1 + n) % n];
    const b = pts[i];
    const c = pts[(i + 1) % n];
    const v1 = [(b[0] - a[0]) * k, b[1] - a[1]];
    const v2 = [(c[0] - b[0]) * k, c[1] - b[1]];
    const ang = (Math.abs(Math.atan2(v1[0] * v2[1] - v1[1] * v2[0], v1[0] * v2[0] + v1[1] * v2[1])) * 180) / Math.PI;
    const last = out[out.length - 1];
    if (ang > minTurnDeg && (!last || Math.hypot((b[0] - last[0]) * k, b[1] - last[1]) > minGapDeg)) out.push(b);
  }
  return out;
}

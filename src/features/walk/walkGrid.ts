// Walking rules of a 3D scene: where the ground is, where people may step, which seat is in reach. No three.js here.
// Data axes (walk.json): x east, y north, z up, metres. In three.js a point (x, y, z) becomes (x, z, -y).

export interface Seat {
  id: string;
  /** Top of the seat. */
  pos: [number, number, number];
  /** Eye height above `pos` when seated. */
  eye: number;
  /** Viewing direction, radians from east, counter-clockwise. */
  look: number;
}
/** One height for the whole water, or one for every cell in the order of `z`; null = no water there. */
export type Level = number | (number | null)[];
export interface WalkData {
  cell: number;
  x0: number;
  y0: number;
  nx: number;
  ny: number;
  eyeHeight: number;
  maxStep: number;
  start: { pos: [number, number, number]; look: number };
  seats: Seat[];
  /** Ground height row by row (y rising); null = closed (water, slope, trunks, sign, bench). */
  z: (number | null)[];
  /** With this, `z` is the real ground everywhere, the bed of the canal too, and people may wade, swim and climb. */
  water?: { low?: Level; high?: Level };
}

/** Anything people can walk on: one grid, or several stretches joined. */
export interface Surface {
  cell: number;
  maxStep: number;
  /** Ground height, null = closed. */
  ground: (x: number, y: number) => number | null;
  /** Height of the water surface, null where there is none. */
  level?: (x: number, y: number) => number | null;
}

export const SIT_REACH_M = 2.2;
export const WALK_SPEED = 1.6;
export const RUN_SPEED = 3.4;

export const surfaceOf = (w: WalkData): Surface => ({ cell: w.cell, maxStep: w.maxStep, ground: (x, y) => groundAt(w, x, y) });

/** A missing file on the host can answer with the app's HTML page: check the shape before using it. */
export function isWalkData(d: unknown): d is WalkData {
  const w = d as WalkData | null;
  return Boolean(
    w && typeof w === "object" && w.cell > 0 && w.nx > 1 && w.ny > 1 && Array.isArray(w.z) && w.z.length === w.nx * w.ny && Array.isArray(w.start?.pos) && Array.isArray(w.seats),
  );
}

/** Height of the water surface at (x, y): the low water of the pictures, or the high water of the design. */
export function waterAt(w: WalkData, x: number, y: number, high = false): number | null {
  const l = (high ? w.water?.high : undefined) ?? w.water?.low;
  if (l === undefined || typeof l === "number") return l ?? null;
  const i = Math.round((x - w.x0) / w.cell);
  const j = Math.round((y - w.y0) / w.cell);
  return i >= 0 && j >= 0 && i < w.nx && j < w.ny ? l[j * w.nx + i] ?? null : null;
}

/** Ground height at (x, y), bilinear; null when closed (one closed corner closes the point) or off the grid. */
export function groundAt(w: WalkData, x: number, y: number): number | null {
  const i = (x - w.x0) / w.cell;
  const j = (y - w.y0) / w.cell;
  const a = Math.floor(i);
  const b = Math.floor(j);
  if (!(a >= 0 && b >= 0 && a + 1 < w.nx && b + 1 < w.ny)) return null;
  const u = i - a;
  const v = j - b;
  const k = b * w.nx + a;
  const p = w.z[k];
  const q = w.z[k + 1];
  const r = w.z[k + w.nx];
  const s = w.z[k + w.nx + 1];
  if (p == null || q == null || r == null || s == null) return null;
  return (p * (1 - u) + q * u) * (1 - v) + (r * (1 - u) + s * u) * v;
}

/** One move of (dx, dy). A closed or too steep target slides along x or y, else the person stays put. */
export function stepTo(w: Surface, p: [number, number, number], dx: number, dy: number): [number, number, number] {
  // Long frames are cut into pieces shorter than a cell, so nobody can jump over a narrow closed strip.
  const n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / (w.cell / 2)));
  let [x, y, h] = p;
  for (let k = 0; k < n; k++) {
    const tries: [number, number][] = [[dx / n, dy / n], [dx / n, 0], [0, dy / n]];
    let moved = false;
    for (const [mx, my] of tries) {
      if (!mx && !my) continue;
      const z = w.ground(x + mx, y + my);
      if (z !== null && Math.abs(z - h) <= w.maxStep) {
        x += mx;
        y += my;
        h = z;
        moved = true;
        break;
      }
    }
    if (!moved) break;
  }
  return [x, y, h];
}

/** Forward/right input (each -1..1) at heading `yaw` → speed east/north in m/s; diagonals are not faster. */
export function moveSpeed(yaw: number, forward: number, right: number, top = WALK_SPEED): [number, number] {
  const len = Math.hypot(forward, right);
  if (len < 0.01) return [0, 0];
  const l = top / Math.max(1, len);
  return [(Math.cos(yaw) * forward + Math.sin(yaw) * right) * l, (Math.sin(yaw) * forward - Math.cos(yaw) * right) * l];
}

/** The closest seat within reach, or null. */
export function seatInReach(seats: Seat[], x: number, y: number): Seat | null {
  let best: Seat | null = null;
  let d = SIT_REACH_M;
  for (const s of seats) {
    const e = Math.hypot(s.pos[0] - x, s.pos[1] - y);
    if (e < d) {
      d = e;
      best = s;
    }
  }
  return best;
}

/** How far behind a person (at `x, y`, looking along `yaw`) the camera can stand before the ground is closed. */
export function roomBehind(w: Surface, x: number, y: number, yaw: number, want: number, least: number): number {
  for (let d = w.cell; d < want; d += w.cell) if (w.ground(x - Math.cos(yaw) * d, y - Math.sin(yaw) * d) === null) return Math.max(least, d - w.cell);
  return want;
}

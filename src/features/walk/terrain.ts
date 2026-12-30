// Going everywhere: wade, swim and climb. Used where the walking file has the real ground and a water level;
// files without one keep the older rule of paths only. No three.js here.
import { stepTo, type Surface } from "./walkGrid";

/** Deeper than half the body (1.8 m), people swim. A little less to stand up again, so that the two do not flicker. */
export const SWIM_M = 0.9;
const STAND_M = 0.8;
export const SWIM_SPEED = 1;
/** Rise per metre from which hands help: about 35 degrees. */
export const CLIMB_GRADE = 0.7;
const UP_MS = 0.55;
const DOWN_MS = 1;
/** Higher than this within half a cell is a wall. */
const WALL_M = 1.2;
const AHEAD_M = 0.25;

export type Medium = "ground" | "wade" | "swim" | "climb";
export interface Going {
  p: [number, number, number];
  medium: Medium;
  /** Water above the bed here, 0 on dry ground. */
  depth: number;
}

export function depthAt(s: Surface, x: number, y: number): number {
  const z = s.ground(x, y);
  const w = s.level?.(x, y) ?? null;
  return z === null || w === null ? 0 : Math.max(0, w - z);
}

/** What carries the feet: the ground, or, where it is too deep to stand, the water. */
export function carried(s: Surface): Surface {
  return {
    cell: s.cell,
    maxStep: WALL_M,
    ground: (x, y) => {
      const z = s.ground(x, y);
      const w = s.level?.(x, y) ?? null;
      return z === null || w === null ? z : Math.max(z, w - SWIM_M);
    },
  };
}

/** One move at the wanted speed (vx, vy) for dt seconds: slower in water and on steep ground, never through closed cells. */
export function roam(s: Surface, from: Going, vx: number, vy: number, dt: number): Going {
  const on = carried(s);
  const [x, y] = from.p;
  const v = Math.hypot(vx, vy);
  const depth = depthAt(s, x, y);
  const swims = depth > (from.medium === "swim" ? STAND_M : SWIM_M - 0.001);
  if (v < 0.01) return { p: from.p, depth, medium: swims ? "swim" : from.medium === "climb" ? "climb" : depth > 0.05 ? "wade" : "ground" };
  const here = on.ground(x, y) ?? from.p[2];
  // Close by and a little further: the last bit of a slope is as steep as the rest of it.
  const [near, far] = [AHEAD_M / 3, AHEAD_M].map((d) => ((on.ground(x + (vx / v) * d, y + (vy / v) * d) ?? here) - here) / d);
  const grade = Math.abs(near) > Math.abs(far) ? near : far;
  let top = swims ? Math.min(v, SWIM_SPEED * (v > 2 ? 1.5 : 1)) : v * (1 - 0.5 * Math.min(1, depth / SWIM_M));
  if (grade > 0) top = Math.min(top, UP_MS / Math.max(grade, 0.01) + (grade < CLIMB_GRADE ? v : 0));
  else if (grade < -CLIMB_GRADE) top = Math.min(top, DOWN_MS / -grade);
  const p = stepTo(on, [x, y, here], (vx / v) * top * dt, (vy / v) * top * dt);
  const d = depthAt(s, p[0], p[1]);
  const swimsNow = d > (swims ? STAND_M : SWIM_M - 0.001);
  return { p, depth: d, medium: swimsNow ? "swim" : Math.abs(grade) > CLIMB_GRADE ? "climb" : d > 0.05 ? "wade" : "ground" };
}

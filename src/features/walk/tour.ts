// The 360° tour: which points exist, where the arrows lie, which point is next. No three.js here.
// Axes as in walk.json: x east, y north, z up, metres; headings in radians from east, counter-clockwise.
import { turnTo } from "./motion";

export interface TourPoint {
  id: string;
  name: string;
  room?: string;
  file: string;
  /** Where the camera stood. */
  pos: [number, number, number];
  /** World heading of the centre of the picture. */
  north: number;
  links: string[];
  seat?: boolean;
}
export interface TourData {
  points: TourPoint[];
}
export interface TourLink {
  to: TourPoint;
  heading: number;
  /** How far in front of the feet the arrow lies. */
  reach: number;
}

const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);

export function isTour(d: unknown): d is TourData {
  const t = d as TourData | null;
  return Boolean(
    t && typeof t === "object" && Array.isArray(t.points) && t.points.length &&
      t.points.every((p) => p && typeof p.id === "string" && typeof p.name === "string" && /^[\w.-]+$/.test(String(p.file)) && Array.isArray(p.pos) && p.pos.length === 3 && p.pos.every(num) && num(p.north) && Array.isArray(p.links)),
  );
}

/** Links of a point that exist, with their arrows. Two arrows in nearly the same direction are laid one behind the other. */
export function linksOf(t: TourData, p: TourPoint): TourLink[] {
  const out = p.links
    .map((id) => t.points.find((q) => q.id === id))
    .filter((q): q is TourPoint => Boolean(q && q.id !== p.id))
    .map((to) => ({ to, heading: Math.atan2(to.pos[1] - p.pos[1], to.pos[0] - p.pos[0]), reach: 2.9, d: Math.hypot(to.pos[0] - p.pos[0], to.pos[1] - p.pos[1]) }))
    .sort((a, b) => a.d - b.d);
  out.forEach((l, i) => {
    for (const k of out.slice(0, i)) if (Math.abs(turnTo(k.heading, l.heading)) < 0.35) l.reach = Math.max(l.reach, k.reach + 1.5);
  });
  return out.map(({ to, heading, reach }) => ({ to, heading, reach }));
}

/** The link closest to where the visitor looks, at most 60° to either side. */
export function linkAhead(links: TourLink[], yaw: number): TourLink | null {
  let best: TourLink | null = null;
  let d = Math.PI / 3;
  for (const l of links) {
    const a = Math.abs(turnTo(yaw, l.heading));
    if (a < d) {
      d = a;
      best = l;
    }
  }
  return best;
}

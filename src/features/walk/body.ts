// What the person's body does: walk, jump, fall, slide down banks, wade, swim, dive. One step at a time; no three.js here.
import { clamp, damp } from "./motion";
import { carried, depthAt, roam, SWIM_M, type Medium } from "./terrain";
import { stepTo, type Surface } from "./walkGrid";

export type Motion = Medium | "air" | "slide";
export interface Wish {
  /** Wanted speed east and north, m/s. */
  vx: number;
  vy: number;
  /** True in the one step in which the jump is asked for. */
  jump?: boolean;
  dive?: boolean;
}
export interface BodyEvent {
  kind: "jump" | "land" | "splash" | "slide";
  /** Speed of the impact, m/s; 0 for the start of something. */
  power: number;
}

const G = 9.8;
/** Rises about 0.6 m. */
const JUMP_MS = 3.4;
const SLIDE_GRADE = 0.75;
const SLIDE_END_GRADE = 0.4;
const SLIDE_MAX = 3.5;
const RUB = 0.45;
/** Railings are at most this far away and this thick, and the way beyond them goes down. */
const REACH_M = 0.7;
const THICK_M = 0.6;
const DROP_M = 0.6;
const DIVE_M = 1.1;

/** Uphill direction and steepness of the ground. */
function slope(s: Surface, x: number, y: number): [number, number] {
  const d = 0.2;
  const at = (a: number, b: number) => s.ground(a, b);
  const [e, w, n, o] = [at(x + d, y), at(x - d, y), at(x, y + d), at(x, y - d)];
  return [e === null || w === null ? 0 : (e - w) / (2 * d), n === null || o === null ? 0 : (n - o) / (2 * d)];
}

/** Metres to the far side of a railing in this direction, when the ground beyond lies clearly lower; else 0. A tree has level ground behind it and stays closed. */
export function overRail(s: Surface, p: [number, number, number], dx: number, dy: number): number {
  let near = 0;
  for (let d = 0.1; d <= REACH_M + THICK_M; d += 0.05) {
    const z = s.ground(p[0] + dx * d, p[1] + dy * d);
    if (z === null) {
      if (!near && d > REACH_M) return 0;
      near ||= d;
    } else if (near) return d - near <= THICK_M && z < p[2] - DROP_M ? d + 0.1 : 0;
    else if (z < p[2] - DROP_M) return 0; // open edge: no need to climb over
  }
  return 0;
}

export class Body {
  p: [number, number, number];
  motion: Motion = "ground";
  depth = 0;
  /** Metres the swimmer is below the usual height in the water. */
  under = 0;
  /** Speed up, only while in the air. */
  vz = 0;
  private v: [number, number] = [0, 0];
  private vUnder = 0;
  private over = 0;
  private safe: [number, number, number];
  private surface: Surface;
  private roams: boolean;

  /** `roams`: the surface is the real ground everywhere; else only paths, with everything beside them closed. */
  constructor(surface: Surface, roams: boolean, p: [number, number, number]) {
    this.surface = surface;
    this.roams = roams;
    this.p = this.safe = p;
  }
  put(p: [number, number, number]) {
    this.p = this.safe = p;
    this.motion = "ground";
    this.depth = this.under = this.vz = this.vUnder = this.over = 0;
    this.v = [0, 0];
  }
  get airborne() {
    return this.motion === "air";
  }

  step(w: Wish, dt: number): BodyEvent[] {
    const out: BodyEvent[] = [];
    if (dt <= 0) return out;
    if (w.jump && this.motion !== "air" && this.motion !== "swim" && this.depth < 0.6) this.jump(w, out);
    if (this.motion === "air") this.fly(w, dt, out);
    else if (this.motion === "slide") this.slide(w, dt, out);
    else this.go(w, dt, out);
    const limit = Math.max(0, Math.min(DIVE_M, this.depth - 0.5));
    const deep = this.motion === "swim" && w.dive ? limit : 0;
    [this.under, this.vUnder] = damp(this.under, this.vUnder, deep, 0.7, dt);
    if (this.under > limit || this.under < 0) {
      this.under = clamp(this.under, 0, limit);
      this.vUnder = 0;
    }
    return out;
  }

  private jump(w: Wish, out: BodyEvent[]) {
    const v = Math.hypot(w.vx, w.vy);
    this.motion = "air";
    this.vz = JUMP_MS * (1 - 0.4 * Math.min(1, this.depth / 0.6));
    this.v = [w.vx, w.vy];
    this.safe = this.p;
    this.over = this.roams && v > 0.3 ? overRail(this.surface, this.p, w.vx / v, w.vy / v) : 0;
    if (this.over) this.v = [(w.vx / v) * Math.max(v, 1.8), (w.vy / v) * Math.max(v, 1.8)];
    out.push({ kind: "jump", power: 0 });
  }

  private fly(w: Wish, dt: number, out: BodyEvent[]) {
    const s = this.surface;
    let [x, y, z] = this.p;
    if (!this.over) this.v = [this.v[0] + (w.vx - this.v[0]) * Math.min(1, 1.5 * dt), this.v[1] + (w.vy - this.v[1]) * Math.min(1, 1.5 * dt)];
    const n = Math.max(1, Math.ceil((Math.hypot(...this.v) * dt) / (s.cell / 2)));
    const free = (a: number, b: number) => {
      if (this.over) return true;
      const g = s.ground(a, b);
      return g !== null && g < z + 0.3;
    };
    for (let k = 0; k < n; k++) {
      const [dx, dy] = [(this.v[0] * dt) / n, (this.v[1] * dt) / n];
      if (free(x + dx, y + dy)) [x, y] = [x + dx, y + dy];
      else if (dx && free(x + dx, y)) x += dx;
      else if (dy && free(x, y + dy)) y += dy;
      else this.v = [0, 0];
      if (this.over) this.over = Math.max(0, this.over - Math.hypot(dx, dy));
    }
    const was = z;
    this.vz -= G * dt;
    z += this.vz * dt;
    const g = s.ground(x, y);
    if (g === null) {
      // Still over the railing; a landing inside something closed goes back to where the jump began.
      this.over ||= 0.05;
      if (z < this.safe[2] - 12) return this.put(this.safe);
      this.p = [x, y, z];
      return;
    }
    const level = s.level?.(x, y) ?? null;
    const depth = level === null ? 0 : Math.max(0, level - g);
    if (level !== null && depth > 0.05 && was >= level && z < level) out.push({ kind: "splash", power: -this.vz });
    this.depth = z < (level ?? -Infinity) ? depth : 0;
    if (level !== null && depth > SWIM_M && z <= level - SWIM_M) {
      this.motion = "swim";
      this.vUnder = Math.min(5, -this.vz * 0.7);
      this.vz = 0;
      this.p = [x, y, level - SWIM_M];
      return;
    }
    if (z <= g && this.vz <= 0) {
      if (depth <= 0.05) out.push({ kind: "land", power: -this.vz });
      this.motion = depth > 0.05 ? "wade" : "ground";
      this.vz = 0;
      z = g;
    }
    this.p = [x, y, z];
  }

  private go(w: Wish, dt: number, out: BodyEvent[]) {
    const s = this.surface;
    const v = Math.hypot(w.vx, w.vy);
    if (!this.roams) {
      if (v) this.p = stepTo(s, this.p, w.vx * dt, w.vy * dt);
      return;
    }
    if (v > 0.3 && this.motion !== "swim" && this.depth < 0.5) {
      const [gx, gy] = slope(s, this.p[0], this.p[1]);
      const grade = Math.hypot(gx, gy);
      if (grade > SLIDE_GRADE && -(w.vx * gx + w.vy * gy) / (v * grade) > 0.3) {
        this.motion = "slide";
        this.v = [w.vx * 0.5, w.vy * 0.5];
        out.push({ kind: "slide", power: 0 });
        return;
      }
    }
    const was = this.depth;
    const g = roam(s, { p: this.p, medium: this.motion as Medium, depth: this.depth }, w.vx, w.vy, dt);
    this.p = g.p;
    this.motion = g.medium;
    this.depth = g.depth;
    if (was <= 0.05 && g.depth > 0.05) out.push({ kind: "splash", power: 0.6 });
  }

  private slide(w: Wish, dt: number, out: BodyEvent[]) {
    const s = this.surface;
    const [gx, gy] = slope(s, this.p[0], this.p[1]);
    const grade = Math.hypot(gx, gy);
    let [vx, vy] = this.v;
    if (grade > SLIDE_END_GRADE) {
      const c = 1 / Math.sqrt(1 + grade * grade);
      const a = Math.max(0.8, G * (grade * c - RUB * c)) * c;
      vx += ((-gx / grade) * a + w.vx * 0.5) * dt;
      vy += ((-gy / grade) * a + w.vy * 0.5) * dt;
    } else {
      const k = Math.exp(-4 * dt);
      vx *= k;
      vy *= k;
    }
    const v = Math.hypot(vx, vy);
    const cut = v > SLIDE_MAX ? SLIDE_MAX / v : 1;
    this.v = [vx * cut, vy * cut];
    const from = this.p;
    this.p = stepTo(carried(s), from, this.v[0] * dt, this.v[1] * dt);
    const was = this.depth;
    this.depth = depthAt(s, this.p[0], this.p[1]);
    if (was <= 0.05 && this.depth > 0.05) out.push({ kind: "splash", power: v });
    const stuck = this.p[0] === from[0] && this.p[1] === from[1];
    if (this.depth > SWIM_M - 0.001) this.motion = "swim";
    else if (stuck || (grade <= SLIDE_END_GRADE && v < 0.8) || this.depth > 0.5) this.motion = this.depth > 0.05 ? "wade" : "ground";
  }
}

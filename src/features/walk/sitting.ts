// Sitting down and standing up, as a timetable. The person walks to the spot in front of the seat, turns, sits down;
// the clips move the hips back onto the seat. No three.js here.
import { clamp, turnTo } from "./motion";
import type { Seat } from "./walkGrid";

export type Pose = "free" | "approach" | "down" | "sit" | "up";
/** The feet stand this far in front of the seat. */
export const FRONT_M = 0.46;
/** Height of the seat in the clips. */
export const SEAT_M = 0.45;
export const DOWN_S = 2.9;
export const UP_S = 2.5;
const APPROACH_S = 0.9;

export const inFrontOf = (s: Seat): [number, number] => [s.pos[0] + Math.cos(s.look) * FRONT_M, s.pos[1] + Math.sin(s.look) * FRONT_M];
const soft = (k: number) => k * k * (3 - 2 * k);

export class Sitting {
  pose: Pose = "free";
  seat: Seat | null = null;
  /** Seconds in this pose. */
  t = 0;
  private from: [number, number, number] = [0, 0, 0];

  start(seat: Seat, x: number, y: number, face: number) {
    if (this.pose !== "free") return;
    this.seat = seat;
    this.from = [x, y, face];
    this.go("approach");
  }
  rise() {
    if (this.pose === "sit") this.go("up");
  }
  stop() {
    this.seat = null;
    this.go("free");
  }
  /** Where the feet are and which way they point; null while people walk by themselves. */
  step(dt: number): { x: number; y: number; face: number } | null {
    const s = this.seat;
    if (!s) return null;
    this.t += dt;
    const [x, y] = inFrontOf(s);
    if (this.pose === "approach") {
      const k = soft(clamp(this.t / APPROACH_S, 0, 1));
      const at = { x: this.from[0] + (x - this.from[0]) * k, y: this.from[1] + (y - this.from[1]) * k, face: this.from[2] + turnTo(this.from[2], s.look) * k };
      if (this.t >= APPROACH_S) this.go("down");
      return at;
    }
    if (this.pose === "down" && this.t >= DOWN_S) this.go("sit");
    if (this.pose === "up" && this.t >= UP_S) this.stop();
    return { x, y, face: s.look };
  }
  /** 0 standing, 1 on the seat. */
  get part() {
    if (this.pose === "sit") return 1;
    if (this.pose === "down") return soft(clamp((this.t - 0.35) / (DOWN_S * 0.62), 0, 1));
    if (this.pose === "up") return 1 - soft(clamp((this.t - 0.3) / (UP_S * 0.68), 0, 1));
    return 0;
  }
  private go(p: Pose) {
    this.pose = p;
    this.t = 0;
  }
}

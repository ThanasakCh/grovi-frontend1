// Movement maths of the walk page. No three.js here. Every step is an exact solution over `dt`, so the feel is the
// same at 20 and at 144 frames a second.

/** Critically damped follow: returns [value, velocity]. `time` is roughly how long it takes to arrive. */
export function damp(value: number, velocity: number, target: number, time: number, dt: number): [number, number] {
  const omega = 2 / time;
  const x = value - target;
  const c = velocity + omega * x;
  const e = Math.exp(-omega * dt);
  return [target + (x + c * dt) * e, (velocity - omega * c * dt) * e];
}

/** Share of the remaining way covered in `dt`. */
export const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

/** Shortest signed turn from `a` to `b`. */
export const turnTo = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Drag input with a little glide after release. */
export class Look {
  yaw = 0;
  pitch = 0;
  private toYaw = 0;
  private toPitch = 0;
  private vYaw = 0;
  private vPitch = 0;
  private recent: { t: number; dx: number; dy: number }[] = [];
  private time: number;
  private glide: number;
  private low: number;
  private high: number;

  constructor(time = 0.09, glide = 0.16, low = -1.2, high = 1.1) {
    this.time = time;
    this.glide = glide;
    this.low = low;
    this.high = high;
  }
  set(yaw: number, pitch: number) {
    this.yaw = this.toYaw = yaw;
    this.pitch = this.toPitch = pitch;
    this.vYaw = this.vPitch = 0;
  }
  /** Turn to a heading the short way round, eased. */
  aim(yaw: number, pitch = this.toPitch) {
    this.toYaw = this.yaw + turnTo(this.yaw, yaw);
    this.toPitch = pitch;
  }
  /** Radians. */
  drag(dx: number, dy: number, now: number) {
    this.toYaw += dx;
    this.toPitch = clamp(this.toPitch + dy, this.low, this.high);
    this.recent.push({ t: now, dx, dy });
    while (this.recent.length && now - this.recent[0].t > 90) this.recent.shift();
  }
  release(now: number) {
    const r = this.recent.filter((m) => now - m.t <= 90);
    this.recent = [];
    if (r.length < 2 || !this.glide) return;
    const span = Math.max(16, now - r[0].t) / 1000;
    const sum = (k: "dx" | "dy") => r.reduce((a, m) => a + m[k], 0) / span;
    this.toYaw += clamp(sum("dx") * this.glide, -0.9, 0.9);
    this.toPitch = clamp(this.toPitch + clamp(sum("dy") * this.glide, -0.4, 0.4), this.low, this.high);
  }
  step(dt: number) {
    [this.yaw, this.vYaw] = damp(this.yaw, this.vYaw, this.toYaw, this.time, dt);
    [this.pitch, this.vPitch] = damp(this.pitch, this.vPitch, this.toPitch, this.time, dt);
  }
  get moving() {
    return Math.abs(this.toYaw - this.yaw) + Math.abs(this.toPitch - this.pitch) > 0.0004 || Math.abs(this.vYaw) + Math.abs(this.vPitch) > 0.004;
  }
}

/** Sharpness while the view moves: goes down when frames are late, creeps up again when there is room. */
export class Sharpness {
  ratio: number;
  /** Mean frame time of the last full window, ms. */
  mean = 0;
  private min: number;
  private max: number;
  private ceiling: number;
  private sum = 0;
  private n = 0;
  private good = 0;

  constructor(start: number, min: number, max: number) {
    this.ratio = clamp(start, min, max);
    this.min = min;
    this.max = this.ceiling = max;
  }
  /** One frame while moving. True when the ratio changed. */
  sample(ms: number): boolean {
    this.sum += Math.min(ms, 200);
    if (++this.n < 20) return false;
    this.mean = this.sum / this.n;
    this.sum = this.n = 0;
    const was = this.ratio;
    if (this.mean > 20) {
      this.good = 0;
      // The cost follows the number of pixels, that is the square of the ratio.
      this.ceiling = Math.max(this.min, this.ratio * 0.97);
      this.ratio = Math.max(this.min, this.ratio * clamp(Math.sqrt(17.5 / this.mean), 0.7, 0.95));
    } else if (++this.good >= 4) {
      this.good = 0;
      // One hiccup must not keep the picture soft for good: the ceiling itself rises slowly.
      if (this.ratio >= this.ceiling * 0.999) this.ceiling = Math.min(this.max, this.ceiling * 1.04);
      this.ratio = Math.min(this.ceiling, this.ratio * 1.06);
    }
    return Math.abs(this.ratio - was) > 0.005;
  }
}

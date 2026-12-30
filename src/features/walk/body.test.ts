import { Body, overRail, type BodyEvent, type Wish } from "./body";
import type { Surface } from "./walkGrid";

/** Bridge deck at z 3 for |y| < 1 with railings (closed) at 1 to 1.12; beside it a canal bed at z 0; bank from x 5: slope up to z 3. */
const place = (level: number | null): Surface => ({
  cell: 0.15,
  maxStep: 0.3,
  ground: (x, y) => (Math.abs(y) > 15 || Math.abs(x) > 15 ? null : Math.abs(y) < 1 ? 3 : Math.abs(y) < 1.12 ? null : x < 5 ? 0 : x < 8 ? x - 5 : 3),
  level: () => level,
});
const flat: Surface = { cell: 0.15, maxStep: 0.3, ground: (x, y) => (Math.abs(x) < 3 && Math.abs(y) < 0.5 ? 0 : null) };
const run = (b: Body, w: Wish, seconds: number, dt = 1 / 60) => {
  const ev: BodyEvent[] = [];
  const path: { z: number; motion: string; under: number }[] = [];
  for (let t = 0; t < seconds; t += dt) {
    ev.push(...b.step({ ...w, jump: w.jump && t === 0 }, dt));
    path.push({ z: b.p[2], motion: b.motion, under: b.under });
  }
  return { ev, path };
};

describe("the body", () => {
  it("jumps about 0.6 m and lands where paths allow, at any frame rate", () => {
    for (const dt of [1 / 144, 1 / 60, 1 / 20]) {
      const b = new Body(flat, false, [0, 0, 0]);
      const { ev, path } = run(b, { vx: 1.6, vy: 0, jump: true }, 1, dt);
      expect(Math.max(...path.map((p) => p.z))).toBeGreaterThan(0.42);
      expect(Math.max(...path.map((p) => p.z))).toBeLessThan(0.65);
      expect(ev.map((e) => e.kind)).toEqual(["jump", "land"]);
      expect(b.p[2]).toBe(0);
    }
  });
  it("cannot jump off a path into closed ground, nor twice in the air", () => {
    const b = new Body(flat, false, [0, 0, 0]);
    for (let i = 0; i < 4; i++) run(b, { vx: 0, vy: 3.4, jump: true }, 1);
    expect(Math.abs(b.p[1])).toBeLessThan(0.5);
    b.step({ vx: 0, vy: 0, jump: true }, 0.02);
    expect(b.step({ vx: 0, vy: 0, jump: true }, 0.02)).toEqual([]);
  });
  it("walks against a railing and stays, jumps over it and falls into deep water", () => {
    const s = place(1.7);
    const b = new Body(s, true, [0, 0.5, 3]);
    run(b, { vx: 0, vy: 1.6 }, 2);
    expect(b.p[1]).toBeLessThan(1);
    expect(b.p[2]).toBe(3);
    expect(overRail(s, b.p, 0, 1)).toBeGreaterThan(0);
    const { ev, path } = run(b, { vx: 0, vy: 1.6, jump: true }, 3);
    expect(ev.map((e) => e.kind)).toEqual(["jump", "splash"]);
    expect(ev[1].power).toBeGreaterThan(4);
    expect(Math.max(...path.map((p) => p.under))).toBeGreaterThan(0.4); // goes under, comes up again
    expect(b.motion).toBe("swim");
    expect(b.under).toBeLessThan(0.05);
  });
  it("lands standing when the water is low", () => {
    const b = new Body(place(0.32), true, [0, 0.8, 3]);
    const { ev } = run(b, { vx: 0, vy: 1.6, jump: true }, 2);
    expect(ev.map((e) => e.kind)).toEqual(["jump", "splash"]);
    expect(b.motion).toBe("wade");
    expect(b.p[2]).toBe(0);
  });
  it("does not climb over a tree: the ground behind it is level", () => {
    const tree: Surface = { cell: 0.15, maxStep: 0.3, ground: (x, y) => (Math.hypot(x - 1, y) < 0.25 ? null : 0) };
    expect(overRail(tree, [0.4, 0, 0], 1, 0)).toBe(0);
    const b = new Body(tree, true, [0.4, 0, 0]);
    run(b, { vx: 3.4, vy: 0, jump: true }, 1);
    expect(Math.hypot(b.p[0] - 1, b.p[1])).toBeGreaterThan(0.24);
  });
  it("slides down a bank into the water and climbs out again", () => {
    const b = new Body(place(0.32), true, [8.5, 4, 3]);
    const { ev, path } = run(b, { vx: -1.6, vy: 0 }, 6);
    expect(ev.map((e) => e.kind)).toEqual(["slide", "splash"]);
    expect(path.some((p) => p.motion === "slide")).toBe(true);
    expect(b.motion).toBe("wade");
    run(b, { vx: 1.6, vy: 0 }, 20);
    expect(b.p[2]).toBe(3);
  });
  it("dives while asked to and never into the bed", () => {
    const b = new Body(place(1.7), true, [0, 5, 0.8]);
    run(b, { vx: 0, vy: 0 }, 0.5);
    expect(b.motion).toBe("swim");
    run(b, { vx: 0, vy: 0, dive: true }, 3);
    expect(b.under).toBeGreaterThan(1);
    expect(b.under).toBeLessThan(1.21);
    run(b, { vx: 0, vy: 0 }, 3);
    expect(b.under).toBeLessThan(0.02);
  });
});

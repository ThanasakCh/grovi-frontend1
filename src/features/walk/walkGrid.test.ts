import { readFileSync } from "node:fs";
import { OLD_PLACE, PLACES } from "./stretches";
import { groundAt, isWalkData, moveSpeed, seatInReach, SIT_REACH_M, stepTo, surfaceOf, type WalkData } from "./walkGrid";

const flat = (closed: [number, number][] = [], over: Partial<WalkData> = {}): WalkData => {
  const z: (number | null)[] = Array(400).fill(0);
  for (const [i, j] of closed) z[j * 20 + i] = null;
  return { cell: 0.5, x0: 0, y0: 0, nx: 20, ny: 20, eyeHeight: 1.6, maxStep: 0.25, start: { pos: [1, 1, 0], look: 0 }, seats: [], z, ...over };
};
const wall = Array.from({ length: 20 }, (_, j) => [10, j] as [number, number]);

describe("walking surface", () => {
  it("reads heights between cells and closes a point with one closed corner", () => {
    const w = flat();
    w.z[1] = 1;
    expect(groundAt(w, 0.25, 0)).toBeCloseTo(0.5);
    expect(groundAt(flat([[2, 2]]), 0.9, 0.9)).toBeNull();
    expect(groundAt(w, -0.1, 1)).toBeNull();
    expect(groundAt(w, 99, 1)).toBeNull();
    expect(groundAt(w, NaN, 1)).toBeNull();
  });
  it("stops at a closed strip, also with one very long step, and slides along it", () => {
    const w = flat(wall);
    expect(stepTo(surfaceOf(w), [4, 4, 0], 6, 0)[0]).toBeLessThanOrEqual(4.5);
    const [x, y] = stepTo(surfaceOf(w), [4.4, 4, 0], 1, 1);
    expect(x).toBeLessThanOrEqual(4.5);
    expect(y).toBeCloseTo(5);
  });
  it("climbs a ramp but not a high edge", () => {
    const ramp = flat();
    const edge = flat();
    for (let j = 0; j < 20; j++)
      for (let i = 0; i < 20; i++) {
        ramp.z[j * 20 + i] = i * 0.1;
        edge.z[j * 20 + i] = i > 9 ? 5 : 0;
      }
    expect(stepTo(surfaceOf(ramp), [1, 1, 0.2], 3, 0)[2]).toBeCloseTo(0.8);
    expect(stepTo(surfaceOf(edge), [4, 1, 0], 3, 0)[0]).toBeLessThan(5);
  });
  it("walks forward along the heading, with diagonals no faster and a half-pushed stick slower", () => {
    const [x, y] = moveSpeed(Math.PI / 2, 1, 0);
    expect([x, y].map((v) => +v.toFixed(6))).toEqual([0, 1.6]);
    expect(moveSpeed(0, 0, 1)[1]).toBeCloseTo(-1.6);
    expect(Math.hypot(...moveSpeed(0.3, 1, 1))).toBeCloseTo(1.6);
    expect(Math.hypot(...moveSpeed(0, 0.5, 0))).toBeCloseTo(0.8);
  });
  it("refuses an answer that is not a walking surface", () => {
    expect(isWalkData("<!doctype html>")).toBe(false);
    expect(isWalkData({ ...flat(), nx: 7 })).toBe(false);
    expect(isWalkData(flat())).toBe(true);
  });
});

describe.each([...PLACES, OLD_PLACE].flatMap((p) => p.stretches.map((s) => [`${s.base}/${s.walk}`] as const)))("the scene in %s", (file) => {
  const w = JSON.parse(readFileSync(`public${file}`, "utf8")) as WalkData;
  // Every point people can reach from the start, walking in small steps.
  const reach = new Map<string, [number, number, number]>();
  const queue: [number, number, number][] = [[w.start.pos[0], w.start.pos[1], groundAt(w, w.start.pos[0], w.start.pos[1]) ?? NaN]];
  while (queue.length) {
    const p = queue.pop()!;
    const k = `${Math.round(p[0] / 0.15)},${Math.round(p[1] / 0.15)}`;
    if (reach.has(k)) continue;
    reach.set(k, p);
    for (const [dx, dy] of [[0.15, 0], [-0.15, 0], [0, 0.15], [0, -0.15]]) queue.push(stepTo(surfaceOf(w), p, dx, dy));
  }
  const pts = [...reach.values()];
  it("is valid and starts on open ground", () => {
    expect(isWalkData(w)).toBe(true);
    expect(groundAt(w, w.start.pos[0], w.start.pos[1])).not.toBeNull();
  });
  it("has no gap that cuts a bridge or a path off", () => {
    let open = 0;
    let far = 0;
    for (let j = 0; j < w.ny - 1; j += 2)
      for (let i = 0; i < w.nx - 1; i += 2) {
        const x = w.x0 + (i + 0.5) * w.cell;
        const y = w.y0 + (j + 0.5) * w.cell;
        if (groundAt(w, x, y) === null) continue;
        open++;
        if (!pts.some((p) => Math.hypot(p[0] - x, p[1] - y) < 0.3)) far++;
      }
    expect(far / open).toBeLessThan(0.15); // the map that closed the room 3 bridge: 0.3
  });
  it("lets people reach every seat and never stand on closed ground", () => {
    expect(pts.length).toBeGreaterThan(300);
    for (const s of w.seats) expect(Math.min(...pts.map((p) => Math.hypot(p[0] - s.pos[0], p[1] - s.pos[1])))).toBeLessThan(SIT_REACH_M);
    expect(pts.every((p) => groundAt(w, p[0], p[1]) !== null)).toBe(true);
    expect(pts.some((p) => seatInReach(w.seats, p[0], p[1]))).toBe(true);
  });
});

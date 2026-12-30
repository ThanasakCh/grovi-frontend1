import { carried, depthAt, roam, SWIM_M, type Going } from "./terrain";
import { waterAt, type Surface, type WalkData } from "./walkGrid";

/** Made-up canal along y: bank at z 3 up to x 5, slope down to the bed at z 0 (x 8 to 12), slope up to x 15. Water at 1.5. */
const bed = (x: number) => (x < 5 ? 3 : x < 8 ? 3 - (x - 5) : x < 12 ? 0 : x < 15 ? x - 12 : 3);
const canal = (over: Partial<Surface> = {}): Surface => ({ cell: 0.15, maxStep: 0.3, ground: (x, y) => (Math.abs(y) > 20 ? null : bed(x)), level: () => 1.5, ...over });
const walk = (s: Surface, x: number, vx: number, seconds: number, vy = 0) => {
  let g: Going = { p: [x, 0, carried(s).ground(x, 0) ?? NaN], medium: "ground", depth: 0 };
  const seen: Going[] = [g];
  for (let i = 0; i < seconds * 60; i++) seen.push((g = roam(s, g, vx, vy, 1 / 60)));
  return seen;
};

describe("going everywhere", () => {
  it("crosses the canal: climb down, wade, swim, wade, climb up", () => {
    const way = walk(canal(), 4, 1.6, 40);
    expect(way[way.length - 1].p[0]).toBeGreaterThan(16);
    const kinds = way.map((g) => g.medium).filter((m, i, a) => m !== a[i - 1]);
    expect([kinds[0], kinds[kinds.length - 1]]).toEqual(["ground", "ground"]);
    expect(kinds.filter((m) => m === "swim")).toHaveLength(1);
    expect(kinds).toContain("climb");
    expect(kinds.length).toBeLessThan(8);
  });
  it("wades where the water is shallow, slower the deeper it is", () => {
    const pond = (d: number) => canal({ ground: () => 0, level: () => d });
    const far = (d: number) => walk(pond(d), 0, 1.6, 5).pop()!;
    expect(far(0.4).medium).toBe("wade");
    expect(far(0).p[0]).toBeCloseTo(8, 1);
    expect(far(0.4).p[0]).toBeLessThan(far(0.1).p[0]);
    expect(far(2).medium).toBe("swim");
    expect(far(2).p[0]).toBeCloseTo(5, 1);
  });
  it("floats at one height while swimming, and never sinks to the bed", () => {
    for (const g of walk(canal(), 9, 0.3, 5)) expect(g.p[2]).toBeCloseTo(1.5 - SWIM_M);
    expect(depthAt(canal(), 9, 0)).toBe(1.5);
  });
  it("does not flicker between swimming and wading at the edge", () => {
    const s = canal({ ground: (x) => (Math.floor(x * 20) % 2 ? 0 : 0.05), level: () => 0.92 });
    const kinds = walk(s, 0, 1, 6).map((g) => g.medium).filter((m, i, a) => m !== a[i - 1]);
    expect(kinds.length).toBeLessThan(4);
  });
  it("climbs a steep bank slowly, and stops at a wall and at closed ground", () => {
    const steep = canal({ ground: (x) => Math.max(0, Math.min(2, (x - 1) * 2)), level: () => null });
    const up = walk(steep, 0, 3.4, 8);
    expect(up[up.length - 1].p[2]).toBeCloseTo(2);
    const seconds = up.filter((g) => g.p[2] > 0 && g.p[2] < 1.99).length / 60;
    expect(2 / seconds).toBeLessThan(0.8); // metres up per second, running at it
    expect(walk(canal({ ground: (x) => (x < 2 ? 0 : 4), level: () => null }), 0, 1.6, 5).pop()!.p[0]).toBeLessThan(2.01);
    expect(walk(canal({ ground: (x) => (x < 2 ? 0 : null), level: () => null }), 0, 1.6, 5).pop()!.p[0]).toBeLessThan(2.01);
  });
  it("reads one water level, or one for every cell of a canal that falls", () => {
    const w = { cell: 1, x0: 0, y0: 0, nx: 3, ny: 2, z: Array(6).fill(0) } as unknown as WalkData;
    expect(waterAt(w, 1, 1)).toBeNull();
    expect(waterAt({ ...w, water: { low: 0.3 } }, 1, 1)).toBe(0.3);
    const falls = { ...w, water: { low: [0.5, 0.4, 0.3, null, null, 0.2], high: 1.7 } };
    expect([waterAt(falls, 0, 0), waterAt(falls, 2.2, 0.1), waterAt(falls, 0, 1), waterAt(falls, 9, 9)]).toEqual([0.5, 0.3, null, null]);
    expect([waterAt(falls, 0, 1, true), waterAt({ ...w, water: { low: 0.3 } }, 0, 0, true)]).toEqual([1.7, 0.3]);
  });
  it("stays put without input, in the water too", () => {
    const way = walk(canal(), 9, 0, 1);
    expect(way[60].p.slice(0, 2)).toEqual([9, 0]);
    expect(way[60].medium).toBe("swim");
  });
});

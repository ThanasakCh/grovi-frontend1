import { readFileSync } from "node:fs";
import { chainage, metresAt, type Axis } from "./chainage";
import { PLACES, TOUR, TOUR_METRES } from "./stretches";
import { isTour } from "./tour";
import { groundAt, isWalkData, stepTo, surfaceOf, waterAt, type WalkData } from "./walkGrid";
import { Body } from "./body";

describe("km along the canal", () => {
  const axis: Axis = [[100, 0, 0], [110, 10, 0], [120, 10, 10]];
  it("measures along the centreline, also from beside it and round a bend", () => {
    expect(metresAt(axis, 4, 3)).toBeCloseTo(104);
    expect(metresAt(axis, 13, 6)).toBeCloseTo(116);
    expect(metresAt(axis, -5, 1)).toBe(100);
    expect(metresAt(axis, 10, 40)).toBe(120);
  });
  it("writes it as on the drawings", () => {
    expect([0, 21.5, 214.7, 999.6, 1234].map(chainage)).toEqual(["0+000", "0+022", "0+215", "1+000", "1+234"]);
  });
  it("agrees with the points of the tour that were set out by chainage", () => {
    // Positions in room 3 of the bridge (km 0+225) and of the two paths at km 0+240.
    const a = PLACES.find((p) => p.id === "room3")!.axis!;
    expect(metresAt(a, -0.87, 0.5)).toBeCloseTo(225, 0);
    expect(Math.abs(metresAt(a, 9.25, -11.39) - 240)).toBeLessThan(0.6);
    expect(Math.abs(metresAt(a, 16.1, -1.05) - 240)).toBeLessThan(0.6);
  });
  it("is known for every point of the tour", () => {
    const d: unknown = JSON.parse(readFileSync(`public${TOUR.base}/${TOUR.data}`, "utf8"));
    if (!isTour(d)) throw new Error("not a tour");
    expect(Object.keys(TOUR_METRES).sort()).toEqual(d.points.map((p) => p.id).sort());
  });
});

describe.each(PLACES.map((p) => [p.id, p] as const))("jump points of %s", (_, place) => {
  const s = place.stretches[0];
  const w = JSON.parse(readFileSync(`public${s.base}/${s.walk}`, "utf8")) as WalkData;
  it("stand on open ground with room to walk on", () => {
    expect(place.spots!.length).toBeGreaterThan(2);
    for (const q of place.spots!) {
      const z = groundAt(w, ...q.at);
      expect([q.id, z === null]).toEqual([q.id, false]);
      const moved = [0, 1, 2, 3].filter((k) => {
        let p: [number, number, number] = [q.at[0], q.at[1], z!];
        for (let i = 0; i < 10; i++) p = stepTo(surfaceOf(w), p, Math.cos((k * Math.PI) / 2) * 0.1, Math.sin((k * Math.PI) / 2) * 0.1);
        return Math.hypot(p[0] - q.at[0], p[1] - q.at[1]) > 0.8;
      });
      expect([q.id, moved.length > 0]).toEqual([q.id, true]);
    }
  });
});

describe.each(PLACES.flatMap((p) => p.stretches.filter((s) => s.ground).map((s) => [s.id, p, s] as const)))("the real ground of %s", (_, place, s) => {
  const read = (n: string) => JSON.parse(readFileSync(`public${s.base}/${n}`, "utf8")) as WalkData;
  const w = read(s.walk);
  const g = read(s.ground!);
  const surface = { ...surfaceOf(g), level: (x: number, y: number) => waterAt(g, x, y) };
  it("keeps every path where it was", () => {
    expect(isWalkData(g)).toBe(true);
    let far = 0;
    w.z.forEach((z, k) => {
      if (z === null) return;
      const at = groundAt(g, w.x0 + (k % w.nx) * w.cell, w.y0 + Math.floor(k / w.nx) * w.cell);
      if (at === null || Math.abs(at - z) > 0.12) far++;
    });
    expect(far / w.z.filter((z) => z !== null).length).toBeLessThan(0.12); // the edges, half a cell from a railing
    for (const q of place.spots!) expect(groundAt(g, ...q.at)).not.toBeNull();
  });
  it("goes from the path into the canal and out on the other side", () => {
    const start = place.spots!.find((q) => q.id === "north")!;
    const down = place.axis![5];
    const cross: [number, number] = [-(place.axis![6][2] - down[2]), place.axis![6][1] - down[1]];
    const n = Math.hypot(...cross);
    const b = new Body(surface, true, [start.at[0], start.at[1], groundAt(g, ...start.at)!]);
    const seen = new Set<string>();
    for (let i = 0; i < 60 * 40; i++) {
      b.step({ vx: (-cross[0] / n) * 1.6, vy: (-cross[1] / n) * 1.6 }, 1 / 60);
      seen.add(b.motion);
    }
    expect(seen.has("wade")).toBe(true);
    expect(Math.hypot(b.p[0] - start.at[0], b.p[1] - start.at[1])).toBeGreaterThan(9);
    expect(b.p[2]).toBeGreaterThan(2);
  });
});

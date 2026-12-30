import { readFileSync } from "node:fs";
import { chainage, metresAt, type Axis } from "./chainage";
import { PLACES, TOUR, TOUR_METRES } from "./stretches";
import { isTour } from "./tour";
import { groundAt, stepTo, surfaceOf, type WalkData } from "./walkGrid";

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

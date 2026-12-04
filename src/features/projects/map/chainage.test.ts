import { metricLine, nearestChainage } from "./chainage";

// A straight north–south line of 0.01° latitude at 18.8°N is about 1106.6 m (ellipsoid, UTM scale ~0.9996).
const NS: [number, number][] = [[98.99, 18.79], [98.99, 18.8]];

describe("nearestChainage", () => {
  test("line length is in metres", () => {
    const L = metricLine(NS).length;
    expect(L).toBeGreaterThan(1100);
    expect(L).toBeLessThan(1112);
  });
  test("a point on the line: chainage from the start, zero offset", () => {
    const r = nearestChainage(NS, [98.99, 18.795])!;
    expect(r.chainage_m).toBeCloseTo(metricLine(NS).length / 2, 0);
    expect(r.offset_m).toBeLessThan(0.01);
  });
  test("a point 0.001° east: offset about 105 m (metres, not degrees or km)", () => {
    const r = nearestChainage(NS, [98.991, 18.795])!;
    expect(r.offset_m).toBeGreaterThan(100);
    expect(r.offset_m).toBeLessThan(110);
    expect(r.chainage_m).toBeCloseTo(metricLine(NS).length / 2, 0);
  });
  test("beyond the ends: clamped to 0 / length, offset to the end vertex", () => {
    expect(nearestChainage(NS, [98.99, 18.78])!.chainage_m).toBe(0);
    expect(nearestChainage(NS, [98.99, 18.81])!.chainage_m).toBeCloseTo(metricLine(NS).length, 6);
    expect(nearestChainage(NS, [98.99, 18.78])!.offset_m).toBeGreaterThan(1100);
  });
  test("multi-vertex line: chainage accumulates along the vertices", () => {
    const L: [number, number][] = [[98.99, 18.79], [98.99, 18.8], [99.0, 18.8]];
    const first = metricLine(L.slice(0, 2)).length;
    const r = nearestChainage(L, [98.995, 18.8])!;
    expect(r.chainage_m).toBeGreaterThan(first + 500);
    expect(r.chainage_m).toBeLessThan(first + 560);
  });
  test("bad input", () => {
    expect(nearestChainage([[98.99, 18.79]], [98.99, 18.79])).toBeNull();
    expect(nearestChainage(NS, [NaN, 18.79])).toBeNull();
  });
});

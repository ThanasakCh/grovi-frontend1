import type { Position } from "geojson";
import { MIN_AREA_M2, areaFigures, centroidOf, chainageRange, cleanVertices, projectedLine, segmentAt, selfIntersects, shapeProblem, toPolygon, verticesOf } from "./areaShape";
import { fmtThaiArea, fromUtm, polygonMeasure, roundPosition, toUtm } from "./measure";
import { rekeyed } from "../queueSync";
import type { QueuedPoint } from "../offlineStore";

// A 40 m × 25 m rectangle in UTM 47N near the Mae Kha canal (Chiang Mai), corners back in lng/lat.
const o = toUtm(98.9865, 18.7855);
const rect: Position[] = [
  [o.e, o.n], [o.e + 40, o.n], [o.e + 40, o.n + 25], [o.e, o.n + 25],
].map(([e, n]) => { const g = fromUtm(e, n); return [g.lng, g.lat]; });

describe("areaShape", () => {
  it("measures a rectangle in UTM 47N (area, perimeter, sides)", () => {
    const f = areaFigures(rect);
    expect(f.corners).toBe(4);
    expect(f.area).toBeCloseTo(1000, 0);
    expect(f.perimeter).toBeCloseTo(130, 1);
    expect(f.sides.map((s) => Math.round(s))).toEqual([40, 25, 40, 25]);
  });

  it("the measuring panel and the area form give the same m² and ไร่ งาน ตร.วา for the same corners", () => {
    // Unrounded corners (as a mouse places them); the form measures them rounded to 7 decimals, like the server.
    for (let k = 0; k < 50; k += 1) {
      const pts: Position[] = [[0, 0], [31.3 + k * 0.173, 2.1], [29.7, 27.9 + k * 0.091], [1.2, 26.4]].map(([e, n]) => {
        const g = fromUtm(o.e + e + k * 0.0123456, o.n + n + k * 0.0098765);
        return [g.lng + 1.234e-9 * k, g.lat - 2.345e-9 * k];
      });
      const panel = polygonMeasure(pts.map(roundPosition)).area;
      const form = areaFigures(pts).area;
      expect(panel).toBe(form);
      expect(fmtThaiArea(panel)).toBe(fmtThaiArea(form));
    }
  });

  it("builds a closed GeoJSON ring and reads it back", () => {
    const poly = toPolygon(rect);
    expect(poly.type).toBe("Polygon");
    const ring = (poly as { coordinates: number[][][] }).coordinates[0];
    expect(ring).toHaveLength(5);
    expect(ring[0]).toEqual(ring[4]);
    // 7 decimals (~1 cm), as the API stores them
    expect(String(ring[1][0]).split(".")[1].length).toBeLessThanOrEqual(7);
    expect(verticesOf(poly)).toHaveLength(4);
    expect(verticesOf(null)).toEqual([]);
    expect(verticesOf({ type: "LineString", coordinates: [[1, 2], [3, 4]] })).toEqual([[1, 2], [3, 4]]);
  });

  it("drops repeated corners (double taps, a ring closed by hand)", () => {
    expect(cleanVertices([rect[0], rect[0], rect[1], rect[2], rect[0]])).toHaveLength(3);
  });

  it("finds the centroid of the rectangle", () => {
    const c = centroidOf(rect);
    const u = toUtm(c.lng, c.lat);
    expect(u.e - o.e).toBeCloseTo(20, 1);
    expect(u.n - o.n).toBeCloseTo(12.5, 1);
  });

  it("says why corners cannot be saved", () => {
    expect(shapeProblem(rect.slice(0, 2))).toBe("need3");
    expect(shapeProblem(rect)).toBeNull();
    // bow-tie: corners 2 and 3 swapped → edges cross
    const bow = [rect[0], rect[1], rect[3], rect[2]];
    expect(selfIntersects(bow)).toBe(true);
    expect(shapeProblem(bow)).toBe("selfCross");
    // three corners on one line: no area
    const mid: Position = [(rect[0][0] + rect[1][0]) / 2, (rect[0][1] + rect[1][1]) / 2];
    expect(shapeProblem([rect[0], mid, rect[1]])).toBe("need3");
    const many = Array.from({ length: 501 }, (_, i) => [98.98 + 0.001 * Math.cos((i / 501) * 2 * Math.PI), 18.78 + 0.001 * Math.sin((i / 501) * 2 * Math.PI)]);
    expect(shapeProblem(many)).toBe("tooMany");
  });

  it("refuses an area under the server's minimum (0.1 m²), accepts one just over it", () => {
    expect(MIN_AREA_M2).toBe(0.1);
    const tri = (w: number, h: number): Position[] => [[o.e, o.n], [o.e + w, o.n], [o.e, o.n + h]].map(([e, n]) => { const g = fromUtm(e, n); return [g.lng, g.lat]; });
    expect(shapeProblem(tri(0.3, 0.3))).toBe("need3"); // 0.045 m²: the old 0.01 m² limit let it through
    expect(shapeProblem(tri(1, 1))).toBeNull(); // 0.5 m²
  });

  it("projects a centreline once and reuses it (same array → same projection)", () => {
    const a = fromUtm(o.e - 30, o.n - 100);
    const b = fromUtm(o.e - 30, o.n + 100);
    const cl: Position[] = [[a.lng, a.lat], [b.lng, b.lat]];
    const p1 = projectedLine(cl);
    expect(projectedLine(cl)).toBe(p1);
    expect(p1.cum[1]).toBeCloseTo(200, 0);
    expect(projectedLine([...cl])).not.toBe(p1); // a new centreline array is projected afresh
    expect(chainageRange(rect, cl)!.from).toBeCloseTo(100, 0);
  });

  it("gives the chainage range along a centreline and the reach it falls in", () => {
    // A straight north-going centreline 30 m west of the rectangle, 200 m long from its first vertex.
    const start = fromUtm(o.e - 30, o.n - 100);
    const end = fromUtm(o.e - 30, o.n + 100);
    const cl: Position[] = [[start.lng, start.lat], [end.lng, end.lat]];
    const r = chainageRange(rect, cl)!;
    expect(r.from).toBeCloseTo(100, 0);
    expect(r.to).toBeCloseTo(125, 0);
    expect(chainageRange(rect, null)).toBeNull();
    const segs = [
      { key: "s1", name: "ช่วงที่ 1", start_m: 0, end_m: 110, color: "#000" },
      { key: "s2", name: "ช่วงที่ 2", start_m: 110, end_m: 300, color: "#111" },
    ];
    expect(segmentAt(segs, (r.from + r.to) / 2)?.key).toBe("s2");
    expect(segmentAt(segs, null)).toBeNull();
  });
});

describe("offline queue carries the drawn shape", () => {
  it("keeps geometry when a queued area is re-keyed", () => {
    const item: QueuedPoint = {
      client_id: "a", project_id: "p", point_id: null, point_code: null, photos: [], created_at: "2026-12-14T00:00:00Z",
      status: "pending",
      payload: { point_type: "encroachment", observed_at: "2026-12-14T00:00:00Z", lat: rect[0][1], lng: rect[0][0], client_id: "a", geometry: toPolygon(rect) },
    } as unknown as QueuedPoint;
    const next = rekeyed(item, "b");
    expect(next.client_id).toBe("b");
    expect(next.payload.client_id).toBe("b");
    expect(next.payload.geometry).toEqual(toPolygon(rect));
  });
});

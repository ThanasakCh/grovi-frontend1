import {
  copyText, fmtArea, fmtLength, fmtThaiArea, fmtUtm, fromUtm, lineMeasure, matchesAll, parseGoto, placeAlong, placeLabel, polygonMeasure, searchKey, thaiArea, toUtm, type Box,
} from "./measure";

// Reference values: proj4 2.23 (already a dependency of the raster converter),
// proj4("EPSG:4326", "+proj=utm +zone=47 +datum=WGS84 +units=m +no_defs", [lng, lat]).
const REF: [number, number, number, number][] = [
  [98.97655, 18.85159, 497529.7101, 2084406.5074],
  [98.98861, 18.79342, 498799.7321, 2077970.1232],
  [99, 18.8, 500000.0, 2078698.1313],
  [97.5, 20.1, 343177.7059, 2223252.9479],
  [100.4, 13.7, 651394.6199, 1514986.3307],
];

describe("UTM 47N (EPSG:32647)", () => {
  test.each(REF)("forward %f, %f matches proj4 to the millimetre", (lng, lat, e, n) => {
    const u = toUtm(lng, lat);
    expect(Math.abs(u.e - e)).toBeLessThan(0.001);
    expect(Math.abs(u.n - n)).toBeLessThan(0.001);
  });
  test.each(REF)("inverse of %f, %f returns the same place", (lng, lat, e, n) => {
    const g = fromUtm(e, n);
    expect(Math.abs(g.lng - lng)).toBeLessThan(1e-8);
    expect(Math.abs(g.lat - lat)).toBeLessThan(1e-8);
  });
  test("display and clipboard text", () => {
    expect(fmtUtm(98.97655, 18.85159)).toBe("UTM 47N 497 530 E 2 084 407 N");
    expect(copyText(98.97655, 18.85159)).toBe("18.85159, 98.97655 (UTM 47N 497530 2084407)");
  });
});

// Vertices placed at exact UTM corners (via the inverse), so the expected numbers are exact in the grid.
const corner = (e: number, n: number) => {
  const g = fromUtm(e, n);
  return [g.lng, g.lat];
};

describe("measurements in UTM metres", () => {
  test("a 100 m square is 10,000 m² with four 100 m sides", () => {
    const sq = [corner(498000, 2080000), corner(498100, 2080000), corner(498100, 2080100), corner(498000, 2080100)];
    const m = polygonMeasure(sq);
    expect(m.area).toBeCloseTo(10000, 3);
    expect(m.perimeter).toBeCloseTo(400, 4);
    m.sides.forEach((s) => expect(s).toBeCloseTo(100, 4));
    // Winding does not matter.
    expect(polygonMeasure([...sq].reverse()).area).toBeCloseTo(10000, 3);
  });
  test("a right triangle 30 × 40 m: area 600, sides 30, 40, 50", () => {
    const tri = [corner(500000, 2078000), corner(500030, 2078000), corner(500000, 2078040)];
    const m = polygonMeasure(tri);
    expect(m.area).toBeCloseTo(600, 3);
    expect(m.sides.map((s) => Math.round(s * 1000) / 1000)).toEqual([30, 50, 40]);
  });
  test("fewer than three vertices have no area", () => {
    expect(polygonMeasure([corner(500000, 2078000), corner(500010, 2078000)]).area).toBe(0);
    expect(polygonMeasure([]).area).toBe(0);
  });
  test("a polyline: each segment and the total", () => {
    const l = lineMeasure([corner(500000, 2078000), corner(500300, 2078400), corner(500300, 2079400)]);
    expect(l.segments[0]).toBeCloseTo(500, 4);
    expect(l.segments[1]).toBeCloseTo(1000, 4);
    expect(l.total).toBeCloseTo(1500, 4);
    expect(lineMeasure([corner(500000, 2078000)]).total).toBe(0);
  });
});

describe("Thai land units", () => {
  test("1 ไร่ = 1,600 m², 1 งาน = 400 m², 1 ตร.วา = 4 m²", () => {
    expect(thaiArea(1600)).toEqual({ rai: 1, ngan: 0, wa: 0 });
    expect(thaiArea(400)).toEqual({ rai: 0, ngan: 1, wa: 0 });
    expect(thaiArea(4)).toEqual({ rai: 0, ngan: 0, wa: 1 });
    expect(thaiArea(10000)).toEqual({ rai: 6, ngan: 1, wa: 0 });
  });
  test("1,245 m² = 0 ไร่ 3 งาน 11 ตร.วา", () => {
    expect(thaiArea(1245)).toEqual({ rai: 0, ngan: 3, wa: 11 });
    expect(fmtThaiArea(1245)).toBe("0 ไร่ 3 งาน 11 ตร.วา");
    expect(fmtArea(1245)).toBe("1,245 ตร.ม.");
  });
  test("rounding to the nearest ตร.วา carries into งาน and ไร่", () => {
    expect(thaiArea(1599)).toEqual({ rai: 1, ngan: 0, wa: 0 }); // 399.75 ตร.วา → 400
    // Rounding to the nearest ตร.วา carries into งาน / ไร่: never "100 ตร.วา" or "4 งาน".
    expect(thaiArea(398)).toEqual({ rai: 0, ngan: 1, wa: 0 }); // 99.5 → 100 ตร.วา = 1 งาน
    expect(thaiArea(1598)).toEqual({ rai: 1, ngan: 0, wa: 0 }); // 399.5 → 400 ตร.วา = 1 ไร่
    expect(thaiArea(830.1)).toEqual({ rai: 0, ngan: 2, wa: 8 }); // 207.525 → 208
    expect(thaiArea(829.9)).toEqual({ rai: 0, ngan: 2, wa: 7 }); // 207.475 → 207
    for (let m2 = 0; m2 < 20000; m2 += 1.37) {
      const { rai, ngan, wa } = thaiArea(m2);
      expect(ngan).toBeLessThan(4);
      expect(wa).toBeLessThan(100);
      expect(rai * 400 + ngan * 100 + wa).toBe(Math.round(m2 / 4));
    }
    expect(thaiArea(102696)).toEqual({ rai: 64, ngan: 0, wa: 74 });
  });
});

describe("lengths", () => {
  test("metres below 1,000, kilometres from 1,000", () => {
    expect(fmtLength(21.34)).toBe("21.3 ม.");
    expect(fmtLength(459.4)).toBe("459 ม.");
    expect(fmtLength(99.99999)).toBe("100 ม.");
    expect(fmtLength(99.94)).toBe("99.9 ม.");
    expect(fmtLength(999.4)).toBe("999 ม.");
    expect(fmtLength(999.6)).toBe("1.00 กม.");
    expect(fmtLength(1840)).toBe("1.84 กม.");
    expect(fmtLength(1840, "EN")).toBe("1.84 km");
  });
});

describe("go to: parsing", () => {
  test("latitude, longitude", () => {
    expect(parseGoto("18.85, 98.97")).toEqual({ kind: "latlng", lat: 18.85, lng: 98.97 });
    expect(parseGoto("18.85 98.97")).toEqual({ kind: "latlng", lat: 18.85, lng: 98.97 });
    // Longitude first is unambiguous here (98.97 cannot be a latitude).
    expect(parseGoto("98.97, 18.85")).toEqual({ kind: "latlng", lat: 18.85, lng: 98.97 });
    expect(parseGoto("95, 200")).toEqual({ kind: "error", reason: "range" });
  });
  test("UTM with or without the zone", () => {
    for (const s of ["497612 2084905", "47N 497612 2084905", "47n 497612, 2084905", "497612E 2084905N", "497612 E 2084905 N", "UTM 47N 497612 2084905"]) {
      const q = parseGoto(s);
      expect(q.kind).toBe("utm");
      if (q.kind === "utm") {
        expect(q.e).toBe(497612);
        expect(q.n).toBe(2084905);
        expect(q.zone).toBe(47);
        expect(q.lat).toBeCloseTo(18.8560954, 6);
        expect(q.lng).toBeCloseTo(98.9773306, 6);
      }
    }
    expect(parseGoto("12345 2084905")).toEqual({ kind: "error", reason: "range" });
  });
  test("distance along the canal", () => {
    expect(parseGoto("กม. 12+300")).toEqual({ kind: "km", m: 12300 });
    expect(parseGoto("กม.12+300")).toEqual({ kind: "km", m: 12300 });
    expect(parseGoto("12+300")).toEqual({ kind: "km", m: 12300 });
    expect(parseGoto("12 + 050")).toEqual({ kind: "km", m: 12050 });
    expect(parseGoto("12.3 กม.")).toEqual({ kind: "km", m: 12300 });
    expect(parseGoto("km 12.3")).toEqual({ kind: "km", m: 12300 });
    expect(parseGoto("กม. ๑๒+๓๐๐")).toEqual({ kind: "km", m: 12300 });
    expect(parseGoto("กม. 0+000")).toEqual({ kind: "km", m: 0 });
  });
  test("anything else is an error", () => {
    expect(parseGoto("")).toEqual({ kind: "error", reason: "empty" });
    expect(parseGoto("   ")).toEqual({ kind: "error", reason: "empty" });
    expect(parseGoto("12.3")).toEqual({ kind: "error", reason: "format" });
    expect(parseGoto("ตลาด")).toEqual({ kind: "error", reason: "format" });
    expect(parseGoto("กม. abc")).toEqual({ kind: "error", reason: "format" });
    expect(parseGoto("1 2 3")).toEqual({ kind: "error", reason: "format" });
  });
});

describe("search text", () => {
  test("case-insensitive, sara am typed in two parts, extra spaces", () => {
    expect(matchesAll(searchKey("M07 ตลิ่งหลังวัด"), "m07")).toBe(true);
    expect(matchesAll(searchKey("น้ำเปลี่ยนสี"), "น้ํา")).toBe(true);
    expect(matchesAll(searchKey("ขยะ   ในคลอง"), "ขยะ ใน")).toBe(true);
    expect(matchesAll(searchKey("ขยะในคลอง"), "ขยะ ท่อ")).toBe(false);
    expect(matchesAll(searchKey("anything"), "   ")).toBe(false);
  });
});

describe("placeLabel (measuring labels clear of the map controls)", () => {
  const view = { w: 390, h: 700 };
  const column: Box = { left: 336, top: 70, right: 382, bottom: 400 }; // phone: zoom / 3D / tools buttons
  const size = { w: 60, h: 20 };

  test("keeps the preferred side when nothing covers it", () => {
    expect(placeLabel({ x: 200, y: 300 }, size, [[18, 0], [-18, 0]], [column], view)).toEqual([18, 0]);
  });

  test("flips to the other side of the segment when the preferred side is under the controls", () => {
    // A vertical side at x = 320: on the right its label would sit under the button column.
    expect(placeLabel({ x: 320, y: 250 }, size, [[18, 0], [-18, 0]], [column], view)).toEqual([-18, 0]);
  });

  test("nudges inward when both sides are covered", () => {
    const o = placeLabel({ x: 360, y: 250 }, size, [[18, 0], [-18, 0]], [column], view);
    const right = 360 + o[0] + size.w / 2;
    expect(right).toBeLessThanOrEqual(column.left - 4);
    expect(o[1]).toBe(0);
  });

  test("moves a label off the bottom panel by going up, not off the map", () => {
    const panel: Box = { left: 0, top: 560, right: 390, bottom: 700 };
    const o = placeLabel({ x: 200, y: 570 }, size, [[0, 14], [0, -14]], [panel], view);
    expect(570 + o[1] + size.h / 2).toBeLessThanOrEqual(panel.top - 4);
  });

  test("stays inside the view when flipping would leave it", () => {
    const o = placeLabel({ x: 20, y: 250 }, size, [[-18, 0], [18, 0]], [], view);
    expect(o).toEqual([18, 0]);
  });

  test("is kept on the map when the preferred side runs off the edge and nothing else fits", () => {
    const o = placeLabel({ x: 380, y: 600 }, size, [[40, 0]], [{ left: 0, top: 560, right: 340, bottom: 700 }], view);
    expect(380 + o[0] + size.w / 2).toBeLessThanOrEqual(view.w);
  });

  test("a length label slides along its segment out from under the bottom panel", () => {
    // The right side of an area runs from y = 400 (visible) down under the panel (top at 560) and off the map.
    const panel: Box = { left: 8, top: 560, right: 382, bottom: 700 };
    const r = placeAlong({ x: 300, y: 400 }, { x: 300, y: 900 }, size, [[35, 0], [-35, 0]], [column, panel], view);
    expect(r.t).toBeLessThan(0.5);
    const y = 400 + (900 - 400) * r.t + r.offset[1];
    expect(y + size.h / 2).toBeLessThanOrEqual(panel.top - 4);
  });

  test("a segment fully in the open keeps its label at the middle", () => {
    expect(placeAlong({ x: 50, y: 200 }, { x: 250, y: 200 }, size, [[0, -15], [0, 15]], [column], view)).toEqual({ t: 0.5, offset: [0, -15] });
  });

  test("a side hidden under the button column along its whole length: its label moves just left of the column", () => {
    const r = placeAlong({ x: 360, y: 120 }, { x: 360, y: 250 }, size, [[35, 0], [-35, 0]], [column], view);
    expect(360 + r.offset[0] + size.w / 2).toBeLessThanOrEqual(column.left - 4);
    expect(r.t).toBe(0.5);
  });

  test("a segment off the map keeps its label with it", () => {
    expect(placeAlong({ x: 50, y: 800 }, { x: 250, y: 800 }, size, [[0, 15], [0, -15]], [], view)).toEqual({ t: 0.5, offset: [0, 15] });
  });

  test("the button column has gaps between its groups: the label leaves the column, not into the next group", () => {
    // Real phone layout (map pixels): zoom, my location, 3D, tools; 10 px between groups.
    const groups: Box[] = [
      { left: 336, top: 14, right: 380, bottom: 102 }, { left: 336, top: 112, right: 380, bottom: 156 },
      { left: 336, top: 166, right: 380, bottom: 210 }, { left: 336, top: 220, right: 380, bottom: 264 },
    ];
    const r = placeAlong({ x: 360, y: 120 }, { x: 360, y: 250 }, { w: 50, h: 18 }, [[30, 0], [-30, 0]], groups, view);
    const x = 360 + r.offset[0];
    const y = 120 + 130 * r.t + r.offset[1];
    const box: Box = { left: x - 25, top: y - 9, right: x + 25, bottom: y + 9 };
    expect(groups.some((g) => box.left < g.right + 4 && box.right > g.left - 4 && box.top < g.bottom + 4 && box.bottom > g.top - 4)).toBe(false);
    expect(box.right).toBeLessThanOrEqual(390);
  });
});

import {
  copyText, fmtArea, fmtLength, fmtThaiArea, fmtUtm, fromUtm, lineMeasure, matchesAll, parseGoto, polygonMeasure, searchKey, thaiArea, toUtm,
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

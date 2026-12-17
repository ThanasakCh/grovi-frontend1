import { batches, IMPORT_LIMITS, parseCsv, parseGeoJson, parseImport, splitCsvLine } from "./importParse";
import { boxPolygon, polygonAreaKm2, polygonIssue } from "./geo";

describe("CSV", () => {
  test("header lon,lat,id with BOM and CRLF", () => {
    const r = parseCsv("﻿lon,lat,id\r\n100.5,13.7,C-1\r\n98.98,18.79,C-2\r\n");
    expect(r.items).toEqual([
      { kind: "point", lon: 100.5, lat: 13.7, client_ref: "C-1" },
      { kind: "point", lon: 98.98, lat: 18.79, client_ref: "C-2" },
    ]);
    expect(r.problems).toEqual([]);
  });
  test("no header: lon, lat, id order; year is added", () => {
    const r = parseCsv("100.5,13.7,P1\n101,14,P2", 2025);
    expect(r.items[1]).toEqual({ kind: "point", lon: 101, lat: 14, client_ref: "P2", year: 2025 });
  });
  test("other header names, semicolons and quoted ids", () => {
    const r = parseCsv('latitude;longitude;name\n13.7;100.5;"แปลง ""ก"""');
    expect(r.items[0]).toEqual({ kind: "point", lon: 100.5, lat: 13.7, client_ref: 'แปลง "ก"' });
  });
  test("rows with lat/lon swapped (Thailand) are swapped back and noted", () => {
    const r = parseCsv("lon,lat\n13.7,100.5\n100.6,13.8");
    expect(r.items.map((i) => (i.kind === "point" ? [i.lon, i.lat] : null))).toEqual([[100.5, 13.7], [100.6, 13.8]]);
    expect(r.notes).toContain("swapped:1");
  });
  test("bad and out-of-range rows are reported with their row number", () => {
    const r = parseCsv("lon,lat\nabc,13\n100,\n200,95\n100,14");
    expect(r.items).toHaveLength(1);
    expect(r.problems).toEqual([
      { kind: "bad_number", row: 2 },
      { kind: "bad_number", row: 3 },
      { kind: "out_of_range", row: 4 },
    ]);
  });
  test("a file without a header or numbers is refused", () => {
    expect(parseCsv("name,code\nx,y").problems[0]).toEqual({ kind: "bad_number", row: 1 });
  });
  test("item limit truncates and says so", () => {
    const lines = ["lon,lat", ...Array.from({ length: IMPORT_LIMITS.maxItems + 5 }, (_, i) => `100.${i},13.5`)];
    const r = parseCsv(lines.join("\n"));
    expect(r.items).toHaveLength(IMPORT_LIMITS.maxItems);
    expect(r.notes).toContain("truncated");
  });
  test("splitCsvLine keeps separators inside quotes", () => {
    expect(splitCsvLine('a,"b,c",d', ",")).toEqual(["a", "b,c", "d"]);
  });
});

describe("GeoJSON", () => {
  const box = boxPolygon([100.5, 13.7], [100.51, 13.71]);
  test("points and polygons become point and plot items with client_ref", () => {
    const fc = {
      type: "FeatureCollection",
      features: [
        { type: "Feature", geometry: { type: "Point", coordinates: [100.5, 13.7] }, properties: { id: 7 } },
        { type: "Feature", geometry: box, properties: { client_ref: "PL-1" } },
      ],
    };
    const r = parseGeoJson(JSON.stringify(fc), 2024);
    expect(r.items[0]).toEqual({ kind: "point", lon: 100.5, lat: 13.7, client_ref: "7", year: 2024 });
    expect(r.items[1]).toMatchObject({ kind: "plot", client_ref: "PL-1", year: 2024 });
  });
  test("a MultiPolygon is split, one plot per part", () => {
    const mp = { type: "Feature", properties: { name: "M" }, geometry: { type: "MultiPolygon", coordinates: [box.coordinates, boxPolygon([100.6, 13.7], [100.61, 13.71]).coordinates] } };
    const r = parseGeoJson(JSON.stringify(mp));
    expect(r.items.map((i) => i.client_ref)).toEqual(["M-1", "M-2"]);
    expect(r.notes).toContain("multipolygon");
  });
  test("too large plots, lines and empty geometries are reported", () => {
    const big = boxPolygon([100, 13], [100.2, 13.2]); // ~480 km²
    const fc = {
      type: "FeatureCollection",
      features: [
        { type: "Feature", geometry: big, properties: {} },
        { type: "Feature", geometry: { type: "LineString", coordinates: [[100, 13], [101, 14]] }, properties: {} },
        { type: "Feature", geometry: null, properties: {} },
      ],
    };
    const r = parseGeoJson(JSON.stringify(fc));
    expect(r.items).toHaveLength(0);
    expect(r.problems).toEqual([
      { kind: "bad_shape", row: 1, issue: "too_large" },
      { kind: "unsupported_geometry", row: 2, type: "LineString" },
      { kind: "unsupported_geometry", row: 3, type: "null" },
    ]);
  });
  test("a bare geometry is accepted", () => {
    expect(parseGeoJson(JSON.stringify({ type: "Point", coordinates: [99, 15] })).items).toHaveLength(1);
  });
});

describe("parseImport", () => {
  test("chooses the parser by name and content", () => {
    expect(parseImport("a.csv", "100,13").format).toBe("csv");
    expect(parseImport("a.txt", '{"type":"Point","coordinates":[100,13]}').format).toBe("geojson");
  });
  test("errors: broken JSON, unknown type, too big", () => {
    expect(() => parseImport("a.geojson", "{oops")).toThrow("bad_json");
    expect(() => parseImport("a.kml", "<kml/>")).toThrow("unknown_type");
    expect(() => parseImport("a.csv", "x".repeat(IMPORT_LIMITS.maxFileBytes + 1))).toThrow("too_big");
  });
  test("batches of 500", () => {
    expect(batches(Array.from({ length: 1201 }, (_, i) => i)).map((b) => b.length)).toEqual([500, 500, 201]);
  });
});

describe("geo limits", () => {
  test("area of a 0.01° box near 13.7°N is about 1.2 km²", () => {
    const a = polygonAreaKm2(boxPolygon([100.5, 13.7], [100.51, 13.71]));
    expect(a).toBeGreaterThan(1.15);
    expect(a).toBeLessThan(1.25);
  });
  test("issues", () => {
    expect(polygonIssue({ type: "Polygon", coordinates: [[[100, 13], [100.1, 13], [100, 13]]] }, 25, 2000)).toBe("too_few");
    expect(polygonIssue({ type: "Polygon", coordinates: [[[100, 13], [100, 13], [100, 13], [100, 13]]] }, 25, 2000)).toBe("zero_area");
    expect(polygonIssue(boxPolygon([100, 13], [100.01, 13.01]), 25, 3)).toBe("too_many_vertices");
    expect(polygonIssue(boxPolygon([100, 13], [190, 13.01]), 1e9, 2000)).toBe("bad_coord");
  });
});

import { GEOMETRY_TYPE_LABELS, geometryChangeText } from "./historyFormat";

const poly = (d: number) => ({ type: "Polygon", coordinates: [[[98.98, 18.78], [98.98 + d, 18.78], [98.98 + d, 18.78 + d], [98.98, 18.78]]] });
const line = { type: "LineString", coordinates: [[98.98, 18.78], [98.981, 18.781]] };

describe("geometryChangeText (point history)", () => {
  it("sums up a reshaped area with its size before and after, never the GeoJSON", () => {
    const s = geometryChangeText({ old: poly(0.001), new: poly(0.0008), old_area_m2: 987.35, new_area_m2: 629.85 }, "TH");
    expect(s).toBe("รูปร่างพื้นที่ถูกแก้ไข (987 ตร.ม. → 630 ตร.ม.)");
    expect(s).not.toContain("[object");
    expect(geometryChangeText({ old: poly(0.001), new: poly(0.0008), old_area_m2: 987.35, new_area_m2: 629.85 }, "EN")).toBe("Area shape changed (987 m² → 630 m²)");
  });

  it("names a drawn or removed shape, and uses lengths for a line", () => {
    expect(geometryChangeText({ old: null, new: poly(0.001), new_area_m2: 50 }, "TH")).toBe("วาดรูปร่าง (– → 50 ตร.ม.)");
    expect(geometryChangeText({ old: poly(0.001), new: null, old_area_m2: 50 }, "TH")).toBe("ลบรูปร่าง (50 ตร.ม. → –)");
    expect(geometryChangeText({ old: line, new: line, old_length_m: 10, new_length_m: 12 }, "TH")).toBe("รูปร่างถูกแก้ไข (10.0 ม. → 12.0 ม.)");
    expect(geometryChangeText({ old: poly(0.001), new: poly(0.002) }, "TH")).toBe("รูปร่างพื้นที่ถูกแก้ไข");
  });

  it("labels the shape kinds", () => {
    expect(GEOMETRY_TYPE_LABELS.polygon[0]).toContain("พื้นที่");
    expect(GEOMETRY_TYPE_LABELS.line).toEqual(["เส้น", "Line"]);
  });
});

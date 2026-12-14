import { fmtArea, fmtLength } from "../map/measure";

type Lang = "TH" | "EN";

/** A logged shape change: the server stores the whole old/new GeoJSON plus the measures before and after
 *  (routers/projects.py _point_changes, field "geometry"). */
export interface GeometryChange {
  old?: unknown;
  new?: unknown;
  old_area_m2?: number | null;
  new_area_m2?: number | null;
  old_length_m?: number | null;
  new_length_m?: number | null;
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const shapeType = (g: unknown) => (g && typeof g === "object" ? (g as { type?: unknown }).type : undefined);

/** One readable line for a shape change, never the GeoJSON itself:
 *  "รูปร่างพื้นที่ถูกแก้ไข (987 ตร.ม. → 630 ตร.ม.)", "วาดรูปร่าง", "ลบรูปร่าง". */
export function geometryChangeText(c: GeometryChange, lang: Lang): string {
  const en = lang === "EN";
  const hadShape = Boolean(c.old) && shapeType(c.old) !== "Point";
  const hasShape = Boolean(c.new) && shapeType(c.new) !== "Point";
  const polygon = shapeType(c.new) === "Polygon" || (!hasShape && shapeType(c.old) === "Polygon");
  let measure = "";
  if (polygon && (num(c.old_area_m2) || num(c.new_area_m2))) {
    measure = `${num(c.old_area_m2) ? fmtArea(c.old_area_m2, lang) : "–"} → ${num(c.new_area_m2) ? fmtArea(c.new_area_m2, lang) : "–"}`;
  } else if (!polygon && (num(c.old_length_m) || num(c.new_length_m))) {
    measure = `${num(c.old_length_m) ? fmtLength(c.old_length_m, lang) : "–"} → ${num(c.new_length_m) ? fmtLength(c.new_length_m, lang) : "–"}`;
  }
  let text: string;
  if (!hadShape && hasShape) text = en ? "Shape drawn" : "วาดรูปร่าง";
  else if (hadShape && !hasShape) text = en ? "Shape removed" : "ลบรูปร่าง";
  else if (polygon) text = en ? "Area shape changed" : "รูปร่างพื้นที่ถูกแก้ไข";
  else text = en ? "Shape changed" : "รูปร่างถูกแก้ไข";
  return measure ? `${text} (${measure})` : text;
}

/** Shape kinds as the log names them (field "geometry_type"). */
export const GEOMETRY_TYPE_LABELS: Record<string, [string, string]> = {
  point: ["จุด", "Point"],
  line: ["เส้น", "Line"],
  polygon: ["พื้นที่ (รูปหลายเหลี่ยม)", "Area (polygon)"],
};

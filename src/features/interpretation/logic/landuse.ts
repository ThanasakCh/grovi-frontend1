// Land-use colours of the area map: the LDD (กรมพัฒนาที่ดิน) level-2 colour families, softened for satellite imagery
// (research: display_colors.md §4.1/§4.2). Each class has its own shade inside its group's family; the LDD code
// goes in the table, the popup and exports. Town-planning (ผังเมือง) colours are a different standard: not used.

/** Group colours (LDD family the group follows in the comment). */
export const GROUP_COLORS: Record<string, string> = {
  paddy: "#F5CB00", // A1 นาข้าว, yellow
  field_crop: "#F08A24", // A2 พืชไร่, orange
  plantation: "#9A8CF0", // A3 ไม้ยืนต้น, lavender
  orchard: "#E46BD3", // A4 ไม้ผล, magenta-pink
  uncultivated: "#B4B0A8", // M / abandoned A100-A400, warm grey
  forest: "#145C27", // F ป่าไม้, dark green
  water: "#2563C9", // W แหล่งน้ำ, blue
  built_up: "#E53935", // U ชุมชน/สิ่งปลูกสร้าง, red
};

/** Neutral grey for anything not in the table. */
export const OTHER = "#8A94A3";

export interface LandClass {
  /** Thai and English names (the class list from the server wins when it has the key). */
  th: string;
  en: string;
  group: string;
  /** Short LDD code for the table; `lddFull` adds the alternatives for the popup. */
  ldd: string;
  lddFull?: string;
  color: string;
}

/** Class key → names, LDD code and colour. Codes per LDD's land-use code tree (osl101.ldd.go.th/luse). */
export const CLASS_TABLE: Record<string, LandClass> = {
  rice: { th: "ข้าว", en: "Rice", group: "paddy", ldd: "A101", color: "#F5CB00" },
  maize: { th: "ข้าวโพด", en: "Maize", group: "field_crop", ldd: "A202", color: "#F6A63A" },
  sugarcane: { th: "อ้อย", en: "Sugarcane", group: "field_crop", ldd: "A203", color: "#F08A24" },
  cassava: { th: "มันสำปะหลัง", en: "Cassava", group: "field_crop", ldd: "A204", color: "#C96A12" },
  pineapple: { th: "สับปะรด", en: "Pineapple", group: "field_crop", ldd: "A205", color: "#F7BC6E" },
  // LDD files vegetables and flowers under A5 พืชสวน (horticulture), not A2; the colour is LDD's A5 olive.
  vegetables_flowers: { th: "พืชผัก/ไม้ดอก", en: "Vegetables and flowers", group: "field_crop", ldd: "A5", color: "#B8A400" },
  other_crop: { th: "พืชไร่อื่น", en: "Other field crop", group: "field_crop", ldd: "A201", lddFull: "A201/A2", color: "#E9A86A" },
  rubber: { th: "ยางพารา", en: "Rubber", group: "plantation", ldd: "A302", color: "#9A8CF0" },
  oil_palm: { th: "ปาล์มน้ำมัน", en: "Oil palm", group: "plantation", ldd: "A303", color: "#7B68DE" },
  eucalyptus: { th: "ยูคาลิปตัส", en: "Eucalyptus", group: "plantation", ldd: "A304", color: "#B9AFF6" },
  teak: { th: "สัก", en: "Teak", group: "plantation", ldd: "A305", color: "#8A7BC8" },
  // LDD files coconut under A4 (ไม้ผล, A405); the class list keeps it with plantations.
  coconut: { th: "มะพร้าว", en: "Coconut", group: "plantation", ldd: "A405", color: "#C7BDF8" },
  durian: { th: "ทุเรียน", en: "Durian", group: "orchard", ldd: "A403", color: "#E46BD3" },
  rambutan_mangosteen: { th: "เงาะ/มังคุด", en: "Rambutan / mangosteen", group: "orchard", ldd: "A404", lddFull: "A404/A419", color: "#C94FB8" },
  mango: { th: "มะม่วง", en: "Mango", group: "orchard", ldd: "A407", color: "#F08ADF" },
  longan_litchi: { th: "ลำไย/ลิ้นจี่", en: "Longan / litchi", group: "orchard", ldd: "A413", lddFull: "A413/A406", color: "#B23FA2" },
  orange: { th: "ส้ม", en: "Citrus (orange)", group: "orchard", ldd: "A402", color: "#F4A6E8" },
  banana: { th: "กล้วย", en: "Banana", group: "orchard", ldd: "A411", color: "#D97BCB" },
  // Coffee is A312 (ไม้ยืนต้น) in LDD; no LDD code for tea was verified.
  tea_coffee: { th: "ชา/กาแฟ", en: "Tea / coffee", group: "orchard", ldd: "A312", color: "#A84FA0" },
  // UNVERIFIED: A401 for "other orchard" is inferred from the code tree (A401 = mixed orchard); not confirmed with LDD.
  other_orchard: { th: "ไม้ผลอื่น", en: "Other orchard", group: "orchard", ldd: "A401", lddFull: "A401/A4", color: "#E9A0DE" },
  // UNVERIFIED: M1 for uncultivated land is inferred (M1 grass/scrub; abandoned fields are A100/A200/A300/A400, cleared land M406).
  uncultivated: { th: "ไม่ได้เพาะปลูก", en: "Uncultivated", group: "uncultivated", ldd: "M1", lddFull: "A100/A200, M1", color: "#B4B0A8" },
  forest: { th: "ป่าไม้", en: "Forest", group: "forest", ldd: "F", color: "#145C27" },
  // LDD files aquaculture under A9 (agriculture); the class list keeps it with water.
  aquaculture: { th: "บ่อเพาะเลี้ยงสัตว์น้ำ", en: "Aquaculture", group: "water", ldd: "A9", color: "#1FB5C9" },
  water: { th: "แหล่งน้ำ", en: "Water", group: "water", ldd: "W1", lddFull: "W1/W2", color: "#2563C9" },
  built_up: { th: "ชุมชน/สิ่งปลูกสร้าง", en: "Built-up", group: "built_up", ldd: "U", lddFull: "U1–U6", color: "#E53935" },
};

const HEX = /^#[0-9a-f]{6}$/i;
const rgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};
const toHex = (c: number[]) => "#" + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");

/** Darker by `f` (0-1): the outline of a class-level polygon. */
export const shade = (hex: string, f: number) => (HEX.test(hex) ? toHex(rgb(hex).map((v) => v * (1 - f))) : hex);
/** Lighter towards white by `f` (0-1): the fill of a group-level polygon. */
export const tint = (hex: string, f: number) => (HEX.test(hex) ? toHex(rgb(hex).map((v) => v + (255 - v) * f)) : hex);
export const rgba = (hex: string, a: number) => {
  if (!HEX.test(hex)) return hex;
  const [r, g, b] = rgb(hex);
  return `rgba(${r},${g},${b},${a})`;
};

/** Colour of a class key: its own shade, else its group's colour, else neutral grey. */
export function landClassColor(key: string | null | undefined, group?: string | null): string {
  if (key && CLASS_TABLE[key]) return CLASS_TABLE[key].color;
  if (group && GROUP_COLORS[group]) return GROUP_COLORS[group];
  return OTHER;
}

/** LDD code of a class key (short for tables, `full` for the popup), or "" when unknown. */
export function lddCode(key: string | null | undefined, full = false): string {
  const c = key ? CLASS_TABLE[key] : undefined;
  if (!c) return "";
  return full ? c.lddFull ?? c.ldd : c.ldd;
}

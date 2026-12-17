import type { ClassList } from "../types";
import { classForNumber, matchScore, pickerRows, pushRecent, searchClasses } from "./classSearch";

const list: ClassList = {
  version: "t",
  groups: [
    { key: "paddy", th: "นาข้าว", en: "Paddy" },
    { key: "field_crop", th: "พืชไร่", en: "Field crops" },
    { key: "uncultivated", th: "ไม่ได้เพาะปลูก", en: "Uncultivated" },
  ],
  classes: [
    { key: "rice", th: "ข้าว", en: "Rice", group: "paddy" },
    { key: "maize", th: "ข้าวโพด", en: "Maize", group: "field_crop" },
    { key: "sugarcane", th: "อ้อย", en: "Sugarcane", group: "field_crop" },
    { key: "cassava", th: "มันสำปะหลัง", en: "Cassava", group: "field_crop" },
    { key: "other_crop", th: "พืชไร่อื่น", en: "Other crop", group: "field_crop" },
    { key: "uncultivated", th: "พื้นที่ไม่ได้เพาะปลูก", en: "Uncultivated / fallow", group: "uncultivated" },
    { key: "cannot_tell", th: "ระบุไม่ได้", en: "Cannot tell", group: "unknown" },
  ],
};

test("Thai search: exact first, then prefix, then contains", () => {
  expect(searchClasses(list.classes, "ข้าว").map((c) => c.key)).toEqual(["rice", "maize"]);
  expect(searchClasses(list.classes, "ปลูก").map((c) => c.key)).toEqual(["uncultivated"]);
});

test("English and key search, case-insensitive, word prefix", () => {
  expect(searchClasses(list.classes, "MAI").map((c) => c.key)).toEqual(["maize"]);
  expect(searchClasses(list.classes, "fallow").map((c) => c.key)).toEqual(["uncultivated"]);
  expect(searchClasses(list.classes, "other_c").map((c) => c.key)).toEqual(["other_crop"]);
  expect(matchScore(list.classes[0], "zzz")).toBe(0);
});

test("recent list: newest first, unique, capped", () => {
  expect(pushRecent(["a", "b", "c"], "b")).toEqual(["b", "a", "c"]);
  expect(pushRecent(["a", "b", "c"], "d", 3)).toEqual(["d", "a", "b"]);
});

test("rows: recent first, then groups in order, no duplicates; numbers on the first nine", () => {
  const rows = pickerRows(list, "", ["sugarcane", "nope"]);
  const keys = rows.filter((r) => r.kind === "class").map((r) => (r.kind === "class" ? r.cls.key : ""));
  expect(keys).toEqual(["sugarcane", "rice", "maize", "cassava", "other_crop", "uncultivated"]);
  expect(rows[0]).toEqual({ kind: "header", section: "recent" });
  expect(classForNumber(rows, 1)?.key).toBe("sugarcane");
  expect(classForNumber(rows, 6)?.key).toBe("uncultivated");
  expect(classForNumber(rows, 7)).toBeNull();
  // A class whose group is not in the list (cannot_tell → "unknown") is not lost silently: it is simply not grouped.
  expect(keys).not.toContain("cannot_tell");
});

test("first keys (no field) come before recent", () => {
  const rows = pickerRows(list, "", ["rice"], ["uncultivated", "cannot_tell"]);
  const keys = rows.filter((r) => r.kind === "class").map((r) => (r.kind === "class" ? r.cls.key : ""));
  expect(keys.slice(0, 3)).toEqual(["uncultivated", "cannot_tell", "rice"]);
});

test("with a query only matches are listed and numbered", () => {
  const rows = pickerRows(list, "ข้าว", ["sugarcane"]);
  expect(rows.every((r) => r.kind === "class")).toBe(true);
  expect(classForNumber(rows, 2)?.key).toBe("maize");
});

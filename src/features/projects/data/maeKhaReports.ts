// Mae Kha tables shipped with the frontend (SPEC-A addendum 2, part F): the 20 reported problems of the
// canal (only 3 have an approximate position, so the map layer cannot hold them all) and the Department of
// Industrial Works' 7 water-quality measurements of 2568 (one bridge could not be placed on the map).
// Copied from Developer 1's output files; only the problems card imports this module, and that card is
// lazy-loaded, so the tables do not grow the workspace chunk.
import problemsFile from "./maeKhaProblems.json";
import diwFile from "./diwWaterQuality2568.json";

export interface ReportedProblem {
  ลำดับ: number;
  ปัญหา: string;
  ประเภทปัญหา: string;
  /** The first type when ประเภทปัญหา joins two with " / ". */
  ประเภทหลัก: string;
  รายละเอียด: string;
  ตำบล: string;
  อำเภอ: string;
  หมู่?: string;
  /** Sources: "label URL | label URL"; a part may have no URL. */
  ที่มาข้อมูล: string;
  หมายเหตุ: string;
  ความน่าเชื่อถือของตำแหน่ง: string;
  lat: number | null;
  lon: number | null;
}

/** A measured value: null = not extracted from the report; text such as "<10" stays text. */
export type DiwValue = number | string | null;

export interface DiwMeasurement {
  จุดเก็บตัวอย่าง: string;
  วันที่เก็บ: string;
  "วันที่เก็บ (ISO)": string | null;
  BOD: DiwValue;
  COD: DiwValue;
  TSS: DiwValue;
  TDS: DiwValue;
  DO: DiwValue;
  pH: DiwValue;
  รายงาน: string;
}

export const reportedProblems = (problemsFile as { problems: ReportedProblem[] }).problems;
export const diwMeasurements = (diwFile as { measurements: DiwMeasurement[] }).measurements;

// Citizen reports (SPEC-B section 7 and addendum 1) and the role/access object (SPEC-B sections 2 and 6).
// The report code lists and their Thai/English labels live here and only here: the backend keeps the same
// lists in one block of schemas/project_schemas.py, so a change is one edit on each side.
//
// Access: `useAccess()` adapts the workspace access object (accessApi.ts). `accessFor`/`accessFromRole` remain as pure helpers.
// (historic note) `accessFor(project)` returns `project.access` when the server sends it, otherwise derives the same
// shape from `my_role` exactly per the matrix in SPEC-B section 2. FE-A owns the shared types and the access
// object; this local helper is meant to be replaced by theirs at merge (see `useAccess` below: the only caller).
import { useMemo } from "react";
import type { Point, Project, ProjectRole } from "./types";
import { useWorkspace } from "./workspace";
import { POINT_TYPE_LABELS, label } from "./strings";

type Pair = readonly [string, string];
type Labels<K extends string> = Record<K, Pair>;

// ------------------------------------------------------------------ access (local, replaced at merge)

export type EffectiveRole = ProjectRole | "guest";
export const ROLE_RANK: Record<EffectiveRole, number> = { guest: 0, contributor: 1, viewer: 2, editor: 3, admin: 4, owner: 4 };

export interface AccessPages {
  dashboard: boolean;
  map: boolean;
  points: boolean;
  layers: boolean;
  agencies: boolean;
  settings: boolean;
}
export interface AccessCan {
  create_report: boolean;
  create_survey_point: boolean;
  review_reports: boolean;
  edit_layers: boolean;
  files: boolean;
  export: boolean;
  manage_members: boolean;
  set_visibility: boolean;
  manage_settings: boolean;
  see_others_pending: boolean;
}
export interface Access {
  levels: string[];
  pages: AccessPages;
  can: AccessCan;
}
/** The access object plus the effective role and its rank (0 guest … 4 admin/owner). */
export interface ResolvedAccess extends Access {
  role: EffectiveRole;
  rank: number;
}

/** SPEC-B section 2, derived from the effective role alone. */
export function accessFromRole(role: EffectiveRole): Access {
  const r = ROLE_RANK[role] ?? 0;
  const viewer = r >= 2;
  const editor = r >= 3;
  const admin = r >= 4;
  return {
    levels: admin ? ["public", "internal", "restricted"] : viewer ? ["public", "internal"] : ["public"],
    pages: { dashboard: viewer, map: true, points: true, layers: true, agencies: editor, settings: admin },
    can: {
      // A viewer is read-only: contributor, editor and admin/owner create reports.
      create_report: role === "contributor" || editor,
      create_survey_point: editor,
      review_reports: admin,
      edit_layers: editor,
      files: editor,
      export: editor,
      manage_members: admin,
      set_visibility: admin,
      manage_settings: admin,
      see_others_pending: editor,
    },
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** `project.access` when present (missing keys filled from the role), else derived from `my_role`. */
export function accessFor(project: Pick<Project, "my_role"> & { access?: unknown }): ResolvedAccess {
  const role = ((project.my_role as string) in ROLE_RANK ? project.my_role : "guest") as EffectiveRole;
  const derived = accessFromRole(role);
  const given = isObj(project.access) ? project.access : null;
  const pick = <T extends object>(base: T, over: unknown): T => {
    if (!isObj(over)) return base;
    const out = { ...base } as Record<string, boolean>;
    for (const k of Object.keys(base)) if (typeof over[k] === "boolean") out[k] = over[k] as boolean;
    return out as T;
  };
  return {
    role,
    rank: ROLE_RANK[role] ?? 0,
    levels: given && Array.isArray(given.levels) ? (given.levels as string[]) : derived.levels,
    pages: pick(derived.pages, given?.pages),
    can: pick(derived.can, given?.can),
  };
}

/** The access of the open project: the workspace's access object (accessApi.ts, FE-A), in the shape this
 *  module's screens read. Capabilities that change data are false while View-as is active (read-only preview). */
export function useAccess(): ResolvedAccess {
  const { access } = useWorkspace();
  return useMemo(() => {
    const w = (k: WriteKey) => access.can[k] && !access.readOnly;
    return {
      role: access.role as EffectiveRole,
      rank: access.rank,
      levels: access.levels,
      pages: { ...access.pages },
      can: {
        create_report: w("create_report"),
        create_survey_point: w("create_survey_point"),
        review_reports: w("review_reports"),
        edit_layers: w("edit_layers"),
        files: access.can.files,
        export: access.can.export,
        manage_members: w("manage_members"),
        set_visibility: w("set_visibility"),
        manage_settings: w("manage_settings"),
        see_others_pending: access.can.see_others_pending,
      },
    };
  }, [access]);
}
type WriteKey = "create_report" | "create_survey_point" | "review_reports" | "edit_layers" | "manage_members" | "set_visibility" | "manage_settings";

// ------------------------------------------------------------------ point fields added by SPEC-B (local types)

/** Addendum 1: up to 3 photos per report. */
export const REPORT_MAX_PHOTOS = 3;

export type ReviewStatus = "pending" | "approved" | "rejected";
export const REVIEW_STATUSES: ReviewStatus[] = ["pending", "approved", "rejected"];

export const REPORT_CATEGORIES = ["water_color", "odor", "discharge", "oil_foam", "trash", "dead_fish", "flow", "other"] as const;
export type ReportCategory = (typeof REPORT_CATEGORIES)[number];
export const SEVERITIES = [0, 1, 2, 3, 4] as const;
export type Severity = (typeof SEVERITIES)[number];

export const EXTENTS = ["spot", "2_10", "10_30", "over_30"] as const;
export const REPORT_WATER_COLORS = ["clear", "turbid", "milky", "dark_brown", "green", "orange", "grey_black", "other"] as const;
export const CLARITIES = ["bottom_visible", "partly", "not_visible"] as const;
export const ODOR_TYPES = ["none", "sewage", "rotten_egg", "fishy", "chlorine", "oil", "other"] as const;
export const ODOR_STRENGTHS = ["none", "faint", "distinct", "strong", "very_strong"] as const;
export const ODOR_PATTERNS = ["constant", "intermittent"] as const;
export const SIGNS = ["foam", "oil_film", "fat", "sewage_fungus", "algae", "floating_trash", "dead_fish"] as const;
export const PIPE_FLOWS = ["none", "trickle", "low", "moderate", "high"] as const;
export const CANAL_FLOWS = ["normal", "still", "dry", "overtopping"] as const;
export const RAIN_48H = ["yes", "no", "unknown"] as const;

export type Extent = (typeof EXTENTS)[number];
export type ReportWaterColor = (typeof REPORT_WATER_COLORS)[number];
export type Clarity = (typeof CLARITIES)[number];
export type OdorType = (typeof ODOR_TYPES)[number];
export type OdorStrength = (typeof ODOR_STRENGTHS)[number];
export type OdorPattern = (typeof ODOR_PATTERNS)[number];
export type Sign = (typeof SIGNS)[number];
export type PipeFlow = (typeof PIPE_FLOWS)[number];
export type CanalFlow = (typeof CANAL_FLOWS)[number];
export type Rain48h = (typeof RAIN_48H)[number];

/** `attributes` of a point whose point_type is "report" (addendum 1). */
export interface ReportAttributes {
  report_category?: ReportCategory;
  severity?: Severity;
  extent?: Extent;
  water_color?: ReportWaterColor;
  clarity?: Clarity;
  odor_type?: OdorType;
  odor_strength?: OdorStrength;
  odor_pattern?: OdorPattern;
  signs?: Sign[];
  pipe_flow?: PipeFlow;
  canal_flow?: CanalFlow;
  rain_48h?: Rain48h;
}

/** Point fields of SPEC-B section 6 (absent on the old backend). */
export interface PointReviewFields {
  review_status?: ReviewStatus | null;
  reviewed_at?: string | null;
  review_note?: string | null;
  is_mine?: boolean;
  /** Report points only (derived by the server). */
  urgent?: boolean;
}

/** A point as the new backend sends it; `point_type` may be "report". */
export type AnyPoint = Omit<Point, "point_type"> & { point_type: Point["point_type"] | "report" } & PointReviewFields;
export const asAny = (p: Point): AnyPoint => p as unknown as AnyPoint;

export const isReport = (p: Pick<AnyPoint, "point_type"> | Point): boolean => (p.point_type as string) === "report";
export const reviewStatusOf = (p: Point | AnyPoint): ReviewStatus | null => {
  const s = (p as AnyPoint).review_status;
  return s === "pending" || s === "approved" || s === "rejected" ? s : null;
};
/** Created by the signed-in user: the server's `is_mine`, else (old backend) the creator id. */
export const isMine = (p: Point | AnyPoint, userId: string | null | undefined): boolean => {
  const v = (p as AnyPoint).is_mine;
  if (typeof v === "boolean") return v;
  return Boolean(userId) && p.created_by === userId;
};
export const reportAttrs = (p: Point | AnyPoint): ReportAttributes => ((p.attributes ?? {}) as ReportAttributes);

/** Addendum 1: urgent = severity 4, or severity 3 over 10 m or more. The server's value wins when sent. */
export function isUrgent(p: Point | AnyPoint): boolean {
  if (!isReport(p as AnyPoint)) return false;
  const given = (p as AnyPoint).urgent;
  if (typeof given === "boolean") return given;
  const a = reportAttrs(p);
  return a.severity === 4 || (a.severity === 3 && (a.extent === "10_30" || a.extent === "over_30"));
}

/** Dashboard fields of SPEC-B section 6 (absent on the old backend). */
export interface DashboardReports {
  reports?: { pending: number; approved: number; rejected: number; urgent_pending?: number };
  reports_by_segment?: { key: string; name: string; total: number; by_category: Partial<Record<ReportCategory | string, number>> }[];
}

// ------------------------------------------------------------------ labels (Thai, English)

export const REVIEW_STATUS_LABELS: Labels<ReviewStatus> = {
  pending: ["รอตรวจ", "Waiting for review"],
  approved: ["อนุมัติแล้ว", "Approved"],
  rejected: ["ไม่เผยแพร่", "Not published"],
};

export const REPORT_TYPE_LABEL: Pair = ["แจ้งปัญหา", "Report"];

export const REPORT_CATEGORY_LABELS: Labels<ReportCategory> = {
  water_color: ["น้ำเปลี่ยนสีหรือขุ่นผิดปกติ", "Water colour or clarity unusual"],
  odor: ["กลิ่นเหม็นจากคลอง", "Bad smell from the canal"],
  discharge: ["น้ำเสียไหลจากท่อหรือรางลงคลอง", "Waste water from a pipe or drain"],
  oil_foam: ["คราบน้ำมัน ไขมัน หรือฟอง", "Oil, fat or foam"],
  trash: ["ขยะในคลอง", "Rubbish in the canal"],
  dead_fish: ["ปลาหรือสัตว์น้ำตาย", "Dead fish or other animals"],
  flow: ["น้ำไม่ไหล อุดตัน หรือเอ่อล้น", "Not flowing, blocked or overtopping"],
  other: ["อื่น ๆ", "Something else"],
};

export const SEVERITY_LABELS: Record<Severity, Pair> = {
  0: ["ปกติ", "Normal"],
  1: ["เล็กน้อย", "Slight"],
  2: ["ปานกลาง", "Moderate"],
  3: ["รุนแรง", "Severe"],
  4: ["รุนแรงมาก", "Very severe"],
};

/** What the person sees and smells at the spot (addendum 1, one line per level). */
export const SEVERITY_CRITERIA: Record<Severity, Pair> = {
  0: ["ไม่มีกลิ่นหรือสีผิดปกติ ไม่มีขยะ", "No odd smell or colour, no rubbish"],
  1: ["กลิ่นจาง ๆ หรือสีเปลี่ยนเล็กน้อย หรือมีขยะหนึ่งถึงสองชิ้น", "Faint smell, or slight colour change, or one or two pieces of rubbish"],
  2: [
    "ได้กลิ่นจากริมตลิ่ง สีเปลี่ยนชัด มีฟองเล็กน้อยหรือคราบน้ำมันบาง ๆ มีขยะบ้าง มีเมือกสีเทาขาวเล็กน้อยรอบท่อ",
    "Smell noticeable from the bank; clear colour change; a little foam or a thin oil sheen; some rubbish; a little grey-white growth around a pipe",
  ],
  3: ["กลิ่นแรง สีเปลี่ยนมาก มีฟองหรือคราบ มีเมือกสีเทาเป็นปุยหรือขยะจำนวนมาก", "Strong smell; strong discolouration; foam or scum; a lot of grey tufty growth or litter"],
  4: [
    "กลิ่นแรงจนต้องเดินหนี เห็นน้ำเสียดิบหรือสิ่งปฏิกูล คราบน้ำมันสีรุ้งหนา หรือมีปลาตาย",
    "Smell that makes you move away; visible raw sewage or toilet waste; thick rainbow oil film; dead fish",
  ],
};

/** Colour per severity (chips, bars): grey, then yellow to red. Text colour has at least 4.5:1 on the fill. */
export const SEVERITY_STYLE: Record<Severity, { bg: string; fg: string }> = {
  0: { bg: "#e2e8f0", fg: "#1e293b" },
  1: { bg: "#fde68a", fg: "#422006" },
  2: { bg: "#fdba74", fg: "#431407" },
  3: { bg: "#ea580c", fg: "#ffffff" },
  4: { bg: "#b91c1c", fg: "#ffffff" },
};

export const EXTENT_LABELS: Labels<Extent> = {
  spot: ["เฉพาะจุด ไม่เกิน 2 ม.", "One spot, up to 2 m"],
  "2_10": ["2-10 ม.", "2-10 m"],
  "10_30": ["10-30 ม.", "10-30 m"],
  over_30: ["เกิน 30 ม.", "Over 30 m"],
};
export const REPORT_WATER_COLOR_LABELS: Labels<ReportWaterColor> = {
  clear: ["ใส", "Clear"],
  turbid: ["ขุ่น", "Turbid"],
  milky: ["ขาวขุ่น", "Milky"],
  dark_brown: ["น้ำตาลเข้ม", "Dark brown"],
  green: ["เขียว", "Green"],
  orange: ["ส้มหรือสีสนิม", "Orange or rust"],
  grey_black: ["เทาถึงดำ", "Grey to black"],
  other: ["อื่น ๆ", "Other"],
};
export const CLARITY_LABELS: Labels<Clarity> = {
  bottom_visible: ["มองเห็นพื้น", "Bottom visible"],
  partly: ["ขุ่นแต่พอเห็น", "Cloudy, partly visible"],
  not_visible: ["มองไม่เห็นพื้น", "Bottom not visible"],
};
export const ODOR_TYPE_LABELS: Labels<OdorType> = {
  none: ["ไม่มีกลิ่น", "No smell"],
  sewage: ["กลิ่นส้วมหรือน้ำเสีย", "Sewage"],
  rotten_egg: ["กลิ่นไข่เน่า", "Rotten egg"],
  fishy: ["กลิ่นคาวปลา", "Fishy"],
  chlorine: ["กลิ่นคลอรีน", "Chlorine"],
  oil: ["กลิ่นน้ำมัน", "Oil"],
  other: ["อื่น ๆ", "Other"],
};
export const ODOR_STRENGTH_LABELS: Labels<OdorStrength> = {
  none: ["ไม่มี", "None"],
  faint: ["จาง", "Faint"],
  distinct: ["ชัดเจน", "Distinct"],
  strong: ["แรง", "Strong"],
  very_strong: ["แรงมาก", "Very strong"],
};
export const ODOR_PATTERN_LABELS: Labels<OdorPattern> = {
  constant: ["ตลอดเวลา", "All the time"],
  intermittent: ["เป็นพัก ๆ", "On and off"],
};
export const SIGN_LABELS: Labels<Sign> = {
  foam: ["ฟองหรือคราบ", "Foam or scum"],
  oil_film: ["ฟิล์มน้ำมันสีรุ้ง", "Rainbow oil film"],
  fat: ["ก้อนไขมัน", "Lumps of fat"],
  sewage_fungus: ["เมือกสีเทาขาวเป็นปุยใต้น้ำ", "Grey-white tufty growth under water"],
  algae: ["สาหร่ายเขียวหนา", "Thick green algae"],
  floating_trash: ["ขยะลอย", "Floating rubbish"],
  dead_fish: ["ปลาตาย", "Dead fish"],
};
export const PIPE_FLOW_LABELS: Labels<PipeFlow> = {
  none: ["ไม่ไหล", "Not flowing"],
  trickle: ["หยด", "Dripping"],
  low: ["น้อย (ราวหนึ่งถังต่อนาที)", "Low (about a bucket a minute)"],
  moderate: ["ปานกลาง (มากกว่าหนึ่งถังต่อนาที)", "Moderate (more than a bucket a minute)"],
  high: ["มาก", "High"],
};
export const CANAL_FLOW_LABELS: Labels<CanalFlow> = {
  normal: ["ไหลปกติ", "Normal"],
  still: ["นิ่ง", "Still"],
  dry: ["แห้ง", "Dry"],
  overtopping: ["ล้นตลิ่ง", "Overtopping the bank"],
};
export const RAIN_48H_LABELS: Labels<Rain48h> = {
  yes: ["ตก", "Yes"],
  no: ["ไม่ตก", "No"],
  unknown: ["ไม่ทราบ", "Don't know"],
};

/** Follow-up sections of the form, and which ones open by default for a category (addendum, frontend rules). */
export type FollowUp = "extent" | "colour" | "odour" | "pipe" | "signs" | "canal" | "rain";
export const FOLLOW_UPS_OPEN: Record<ReportCategory, FollowUp[]> = {
  water_color: ["colour"],
  odor: ["odour"],
  discharge: ["pipe"],
  oil_foam: ["signs"],
  trash: ["signs"],
  dead_fish: ["signs"],
  flow: ["canal"],
  other: [],
};

export const pick = (pair: Pair | undefined, lang: "TH" | "EN") => (pair ? pair[lang === "EN" ? 1 : 0] : "");
export const labelOf = <K extends string>(map: Labels<K>, key: K | string | null | undefined, lang: "TH" | "EN") =>
  key === null || key === undefined || key === "" ? "" : (map as Record<string, Pair>)[key] ? pick((map as Record<string, Pair>)[key], lang) : String(key);
/** A point type's label, "report" included (POINT_TYPE_LABELS covers the survey types only). */
export const pointTypeLabel = (type: string | null | undefined, lang: "TH" | "EN") =>
  type === "report" ? pick(REPORT_TYPE_LABEL, lang) : label(POINT_TYPE_LABELS, type, lang);
export const severityOf =(v: unknown): Severity | null => (typeof v === "number" && v >= 0 && v <= 4 && Number.isInteger(v) ? (v as Severity) : null);

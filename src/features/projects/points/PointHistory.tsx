import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, ChevronDown, ClipboardCheck, History, ImageMinus, Move, Pencil, PlusCircle, Trash2 } from "lucide-react";
import * as api from "../projectsApi";
import type { Point, PointEvent, PointEventChange } from "../types";
import {
  BANK_SIDE_LABELS, BANK_TYPE_LABELS, CONDITION_LABELS, FINDING_LABELS, FLOW_LABELS, POINT_TYPE_LABELS,
  WATER_COLOR_LABELS, WATER_ODOR_LABELS, label, useT, type StringKey,
} from "../strings";
import { fmtDateTime } from "../format";
import { useAuth } from "../../../contexts/AuthContext";
import { cx } from "../components/ui";
import { REVIEW_STATUS_LABELS } from "../reportTypes";
import { GEOMETRY_TYPE_LABELS, geometryChangeText } from "./historyFormat";

type Lang = "TH" | "EN";
type Labels = Parameters<typeof label>[0];

/** Display names for logged fields; attribute keys mirror the rows in the point detail. */
const FIELD_NAMES: Record<string, [string, string]> = {
  point_type: ["ประเภทจุด", "Point type"],
  title: ["ชื่อ/คำอธิบายสั้น", "Title"],
  notes: ["หมายเหตุ", "Notes"],
  observed_at: ["เวลาที่สำรวจ", "Observed at"],
  accuracy_m: ["ความแม่นยำ", "Accuracy"],
  gps_method: ["วิธีระบุตำแหน่ง", "Location method"],
  position: ["ตำแหน่ง", "Position"],
  geometry: ["รูปร่าง", "Shape"],
  geometry_type: ["ชนิดรูปร่าง", "Shape kind"],
  "attributes.condition": ["สภาพ", "Condition"],
  "attributes.structure_kind": ["สิ่งก่อสร้าง", "Structure"],
  "attributes.bank_type": ["ประเภทตลิ่ง", "Bank"],
  "attributes.bank_side": ["ฝั่ง", "Bank side"],
  "attributes.bank_height_m": ["ความสูงตลิ่ง", "Bank height"],
  "attributes.width_m": ["ความกว้าง", "Width"],
  "attributes.depth_m": ["ความลึก", "Depth"],
  "attributes.pipe_diameter_mm": ["ขนาดท่อ", "Pipe size"],
  "attributes.outfall_flowing": ["มีน้ำไหล", "Flowing"],
  "attributes.outfall_source": ["ที่มา (คาด)", "Suspected source"],
  "attributes.water_color": ["สีน้ำ", "Water colour"],
  "attributes.water_odor": ["กลิ่น", "Odour"],
  "attributes.flow": ["การไหล", "Flow"],
  "attributes.findings": ["สิ่งที่พบ", "Findings"],
  "attributes.informant": ["ผู้ให้ข้อมูล", "Informant"],
  review_status: ["ผลการตรวจ", "Result"],
  review_note: ["หมายเหตุการตรวจ", "Review note"],
};
const REVIEW_LABELS: Labels = {
  pending: REVIEW_STATUS_LABELS.pending,
  approved: REVIEW_STATUS_LABELS.approved,
  rejected: REVIEW_STATUS_LABELS.rejected,
};
const VALUE_LABELS: Record<string, Labels> = {
  point_type: POINT_TYPE_LABELS,
  "attributes.condition": CONDITION_LABELS,
  "attributes.bank_type": BANK_TYPE_LABELS,
  "attributes.bank_side": BANK_SIDE_LABELS,
  "attributes.water_color": WATER_COLOR_LABELS,
  "attributes.water_odor": WATER_ODOR_LABELS,
  "attributes.flow": FLOW_LABELS,
  "attributes.findings": FINDING_LABELS,
  review_status: REVIEW_LABELS,
  geometry_type: GEOMETRY_TYPE_LABELS,
};

function fieldName(field: string, lang: Lang) {
  const n = FIELD_NAMES[field];
  return n ? n[lang === "EN" ? 1 : 0] : field.replace(/^attributes\./, "");
}

function fmtValue(field: string, v: unknown, lang: Lang, t: (k: StringKey) => string): string {
  if (v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0)) return "–";
  const map = VALUE_LABELS[field];
  if (Array.isArray(v)) return v.map((x) => (map ? label(map, String(x), lang) : String(x))).join(", ");
  if (typeof v === "boolean") return v ? t("yes") : t("no");
  if (map) return label(map, String(v), lang) ?? String(v);
  if (field === "observed_at") return fmtDateTime(String(v), lang);
  if (field === "gps_method") return t(`method_${v}` as StringKey);
  if (field === "accuracy_m") return `±${Math.round(Number(v))} ${t("m")}`;
  if (field.endsWith("_m") && typeof v === "number") return `${v} ${t("m")}`;
  if (typeof v === "object") return "…"; // structured values (e.g. GeoJSON) are summed up elsewhere, never dumped
  const s = String(v);
  return s.length > 80 ? s.slice(0, 79) + "…" : s;
}

const ICONS: Record<PointEvent["action"], { icon: React.ReactNode; tone: string }> = {
  create: { icon: <PlusCircle size={16} />, tone: "bg-emerald-50 text-emerald-700" },
  update: { icon: <Pencil size={16} />, tone: "bg-sky-50 text-sky-700" },
  move: { icon: <Move size={16} />, tone: "bg-violet-50 text-violet-700" },
  photo_add: { icon: <Camera size={16} />, tone: "bg-amber-50 text-amber-800" },
  photo_delete: { icon: <ImageMinus size={16} />, tone: "bg-orange-50 text-orange-800" },
  delete: { icon: <Trash2 size={16} />, tone: "bg-rose-50 text-rose-700" },
  // SPEC-B: approve/reject of a report or a point under review.
  review: { icon: <ClipboardCheck size={16} />, tone: "bg-teal-50 text-teal-800" },
};

/** One log entry: who did what, when, and the old → new values. */
export function PointEventLine({ event, showCode, onOpenPoint }: {
  event: PointEvent;
  showCode?: boolean;
  onOpenPoint?: (pointId: string) => void;
}) {
  const { t, lang } = useT();
  const { user } = useAuth();
  const who = event.user_id && event.user_id === user?.id ? t("you") : event.user_name || t("unknownUser");
  const changes = Array.isArray(event.changes) ? (event.changes as PointEventChange[]) : [];
  const file = !Array.isArray(event.changes) && event.changes ? (event.changes as { filename?: string }).filename : undefined;
  const moved = changes.find((c) => c.field === "position");
  const verb =
    event.action === "move" && moved?.distance_m !== undefined
      ? t("logMoveBy", { m: moved.distance_m.toFixed(1) })
      : t(`log_${event.action}` as StringKey);
  // A move is summed up by its verb ("moved the pin 12.3 m"); an edit lists each field old → new; a review
  // (SPEC-B) lists the result old → new and the reviewer's note (the new note only).
  const details = event.action === "update" || event.action === "review" ? changes : [];
  const noteOnly = (c: PointEventChange) => event.action === "review" && c.field === "review_note";
  const { icon, tone } = ICONS[event.action] ?? ICONS.update;
  const code = showCode ? (
    onOpenPoint && !event.point_deleted ? (
      <button type="button" className="font-bold text-emerald-800 underline-offset-2 hover:underline" onClick={() => onOpenPoint(event.point_id)}>
        {event.point_code}
      </button>
    ) : (
      <span className={cx("font-bold", event.point_deleted && "line-through text-slate-500")}>{event.point_code}</span>
    )
  ) : null;

  return (
    <li className="flex gap-3 py-2.5" data-testid="log-entry">
      <span className={cx("w-8 h-8 rounded-lg flex items-center justify-center shrink-0", tone)} aria-hidden>{icon}</span>
      <div className="flex-1 min-w-0 text-sm">
        <p className="text-slate-900">
          {code}
          {code && " · "}
          <span className="font-semibold">{who}</span> {verb}
          {file && <span className="text-slate-500"> {file}</span>}
        </p>
        {details.length > 0 && (
          <ul className="mt-1 space-y-0.5 text-xs text-slate-600">
            {details.map((c) => (
              <li key={c.field} className="break-words">
                <span className="text-slate-500">{fieldName(c.field, lang)}:</span>{" "}
                {c.field === "position" ? (
                  t("logMoveBy", { m: (c.distance_m ?? 0).toFixed(1) })
                ) : c.field === "geometry" ? (
                  <span className="font-medium text-slate-800">{geometryChangeText(c, lang)}</span>
                ) : noteOnly(c) ? (
                  <span className="font-medium text-slate-800 whitespace-pre-wrap">{c.new === null || c.new === undefined || c.new === "" ? "–" : String(c.new)}</span>
                ) : (
                  <>
                    <span className="line-through decoration-slate-400">{fmtValue(c.field, c.old, lang, t)}</span>
                    {" → "}
                    <span className="font-medium text-slate-800">{fmtValue(c.field, c.new, lang, t)}</span>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-slate-400 mt-0.5">{fmtDateTime(event.created_at, lang)}</p>
      </div>
    </li>
  );
}

/** Collapsible change log of one point (loaded when opened, refreshed after each edit). */
export default function PointHistory({ point }: { point: Point }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [events, setEvents] = useState<PointEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const rows = await api.getPointHistory(point.project_id, point.id);
      if (mine === seq.current) {
        setEvents(rows);
        setError(null);
      }
    } catch (err) {
      if (mine === seq.current) setError(api.toApiError(err).message);
    }
  }, [point.project_id, point.id]);

  useEffect(() => {
    if (open) void load();
  }, [open, load, point.updated_at, point.photos?.length]);

  return (
    <section className="rounded-2xl border border-slate-200" aria-label={t("pointHistory")}>
      <button
        type="button"
        className="w-full flex items-center gap-2 px-3 py-3 text-left text-sm font-bold text-slate-800 min-h-12"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        data-testid="point-history-toggle"
      >
        <History size={18} className="text-slate-500" aria-hidden />
        <span className="flex-1">{t("pointHistory")}</span>
        <ChevronDown size={18} className={cx("text-slate-400 transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div className="px-3 pb-2 border-t border-slate-100">
          {error ? (
            <p className="py-3 text-sm text-rose-700">
              {error}{" "}
              <button type="button" className="font-semibold underline" onClick={() => void load()}>{t("retry")}</button>
            </p>
          ) : events === null ? (
            <p className="py-3 text-sm text-slate-500">{t("loading")}</p>
          ) : events.length === 0 ? (
            <p className="py-3 text-sm text-slate-500">{t("logEmptyPoint")}</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {events.map((e) => <PointEventLine key={e.id} event={e} />)}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

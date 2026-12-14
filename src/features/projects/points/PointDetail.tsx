import { useState } from "react";
import { AlertTriangle, Check, Clock, ExternalLink, Map as MapIcon, Megaphone, Move, Navigation, Pencil, Spline, Trash2, User, X } from "lucide-react";
import * as api from "../projectsApi";
import { isRetryable } from "../projectsApi";
import {
  BANK_SIDE_LABELS, BANK_TYPE_LABELS, CONDITION_LABELS, FINDING_LABELS, FLOW_LABELS,
  WATER_COLOR_LABELS, WATER_ODOR_LABELS, label, useT,
} from "../strings";
import type { Photo, Point } from "../types";
import { POINT_TYPE_STYLE, REVIEW_STYLE, fmtDateTime, isShape, parseServerDate, pointChainage, segmentFor } from "../format";
import { verticesOf } from "../map/areaShape";
import { fmtPerimeter } from "../map/AreaDrawer";
import { fmtArea, fmtLength, fmtThaiArea } from "../map/measure";
import { areaKmText } from "./AreaFigures";
import { useWorkspace } from "../workspace";
import { useAuth } from "../../../contexts/AuthContext";
import { btn, cx, ErrorBox, textareaCls, useFeedback } from "../components/ui";
import {
  CANAL_FLOW_LABELS, CLARITY_LABELS, EXTENT_LABELS, ODOR_PATTERN_LABELS, ODOR_STRENGTH_LABELS, ODOR_TYPE_LABELS,
  PIPE_FLOW_LABELS, RAIN_48H_LABELS, REPORT_CATEGORY_LABELS, REPORT_WATER_COLOR_LABELS, REVIEW_STATUS_LABELS, ROLE_RANK,
  SEVERITY_CRITERIA, SEVERITY_LABELS, SEVERITY_STYLE, SIGN_LABELS, asAny, isMine, isReport, isUrgent, labelOf, pick,
  REPORT_MAX_PHOTOS, pointTypeLabel, reportAttrs, reviewStatusOf, severityOf, useAccess, type ReviewStatus,
} from "../reportTypes";
import { LocalPhotoGrid, MAX_PHOTOS, PhotoGallery, PhotoPickButtons, useLocalPhotos, type LocalPhoto } from "./photos";
import LocationPicker, { type LatLng } from "./LocationPicker";
import PointHistory from "./PointHistory";
import StreetViewPanel from "./StreetViewPanel";

export function TypeBadge({ type, size = "sm" }: { type: Point["point_type"] | "report"; size?: "sm" | "md" }) {
  const { lang } = useT();
  const s = POINT_TYPE_STYLE[type] ?? POINT_TYPE_STYLE.other;
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 rounded-full font-semibold whitespace-nowrap",
        size === "md" ? "text-sm px-2.5 py-1" : "text-xs px-2 py-0.5",
      )}
      style={{ backgroundColor: `${s.color}1f`, color: s.color === "#64748b" ? "#334155" : s.color }}
    >
      {type === "report" ? (
        // A report carries the "แจ้งปัญหา" job icon; survey types keep their coloured dot.
        <Megaphone size={size === "md" ? 15 : 13} className="shrink-0" aria-hidden />
      ) : (
        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: s.color }} aria-hidden />
      )}
      {pointTypeLabel(type, lang)}
    </span>
  );
}

/** Review status chip (SPEC-B): shown wherever a report or a point under review is listed. */
export function ReviewChip({ status, size = "sm" }: { status: ReviewStatus | null; size?: "sm" | "md" }) {
  const { lang } = useT();
  if (!status) return null;
  const s = REVIEW_STYLE[status];
  return (
    <span
      className={cx("inline-flex items-center rounded-full border font-semibold whitespace-nowrap", size === "md" ? "text-sm px-2.5 py-0.5" : "text-xs px-2 py-0.5")}
      style={{ backgroundColor: s.bg, color: s.fg, borderColor: s.border }}
      data-review-status={status}
    >
      {pick(REVIEW_STATUS_LABELS[status], lang)}
    </span>
  );
}

/** Red "urgent" mark of a report (addendum 1: severity 4, or 3 over 10 m or more). */
export function UrgentMark({ point }: { point: Point }) {
  const { t } = useT();
  if (!isUrgent(point)) return null;
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-red-700 px-2 py-0.5 text-xs font-bold text-white whitespace-nowrap" data-urgent>
      <AlertTriangle size={12} aria-hidden /> {t("rfUrgent")}
    </span>
  );
}

/** Category and severity of a report on one line (lists). */
export function reportSummary(point: Point, lang: "TH" | "EN"): string {
  if (!isReport(point)) return "";
  const a = reportAttrs(point);
  const sev = severityOf(a.severity);
  return [labelOf(REPORT_CATEGORY_LABELS, a.report_category, lang), sev !== null ? `${sev} ${pick(SEVERITY_LABELS[sev], lang)}` : ""].filter(Boolean).join(" · ");
}

export function SegmentBadge({ segmentKey }: { segmentKey: string | null }) {
  const { project } = useWorkspace();
  const seg = segmentFor(project.settings.segments ?? [], segmentKey);
  if (!seg) return null;
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 whitespace-nowrap">
      <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: seg.color }} aria-hidden />
      {seg.name}
    </span>
  );
}

/** Shown only when the server got the point more than 10 minutes away from its survey time. */
function receivedLate(point: Pick<Point, "observed_at" | "created_at">): boolean {
  const obs = parseServerDate(point.observed_at);
  const got = parseServerDate(point.created_at);
  return Boolean(obs && got && Math.abs(got.getTime() - obs.getTime()) > 10 * 60_000);
}

function AttrRow({ k, v }: { k: string; v: React.ReactNode }) {
  if (v === undefined || v === null || v === "") return null;
  return (
    <div className="flex gap-3 py-2 border-b border-slate-100 last:border-0">
      <dt className="w-32 shrink-0 text-sm text-slate-500">{k}</dt>
      <dd className="flex-1 min-w-0 text-sm font-medium text-slate-900 break-words">{v}</dd>
    </div>
  );
}

export function PointDetailBody({
  point, onEdit, onShowOnMap, onDeleted, onEditShape,
}: { point: Point; onEdit?: () => void; onShowOnMap?: () => void; onDeleted?: () => void; /** An area: reshape it on the map. */ onEditShape?: () => void }) {
  const { t, lang } = useT();
  const { project, upsertPoint, removePoint, noteError, queue, storageUnavailable, canEditPoint } = useWorkspace();
  const { user } = useAuth();
  const access = useAccess();
  // Backend round 2 (may_edit_point): admin/owner any point; editor survey points and their own points in any
  // status, never other people's reports; contributor their own points while pending; viewer/guest none.
  // The server enforces the same; this only hides controls that would fail.
  const report = isReport(point);
  const status = reviewStatusOf(point);
  const canModifyPoint = canEditPoint(point);
  const canDeletePoint = canModifyPoint;
  const canReview = access.can.review_reports && (report || status !== null);
  const { toast, confirm } = useFeedback();
  const photos = useLocalPhotos(isReport(point) ? REPORT_MAX_PHOTOS : MAX_PHOTOS);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [moving, setMoving] = useState(false);
  const a = point.attributes ?? {};
  const en = lang === "EN";
  // A drawn area / line ("วาดพื้นที่"): its figures replace the coordinates; its position is its shape.
  const shape = isShape(point);
  const polygon = shape && point.geometry_type === "polygon";
  const room = (report ? REPORT_MAX_PHOTOS : MAX_PHOTOS) - (point.photos?.length ?? 0) - photos.photos.filter((p) => p.status !== "done").length;

  const refresh = async () => {
    try {
      upsertPoint(await api.getPoint(project.id, point.id));
    } catch {
      /* ignore */
    }
  };
  /**
   * 403 point_locked: the point was reviewed meanwhile. Say so in plain words and reload it, so its new status
   * hides the edit controls. Returns true when handled.
   */
  const lockedNow = async (err: unknown) => {
    if (!api.isPointLocked(err)) return false;
    toast(t("ptLocked"), "error");
    await refresh();
    return true;
  };

  const uploadOne = async (p: LocalPhoto) => {
    photos.patch(p.localId, { status: "uploading", progress: 0, error: undefined });
    try {
      // `key` reuses the granted upload slot on a retry (no new photo_id unless the old one expired).
      await api.uploadPointPhoto(project.id, point.id, p, { key: p.localId, onProgress: (pct) => photos.patch(p.localId, { progress: pct }) });
      photos.patch(p.localId, { status: "done", progress: 100 });
      return true;
    } catch (err) {
      const e = noteError(err);
      if (api.isPointLocked(e)) {
        photos.patch(p.localId, { status: "error", error: t("ptLocked") });
        setError(t("ptLocked"));
        return "locked" as const;
      }
      if (isRetryable(e)) {
        try {
          await queue.enqueue({
            // local key only (point_id is set, so this is never sent as a client_id)
            client_id: `photos-${point.id}-${p.localId}`,
            project_id: project.id,
            payload: { point_type: point.point_type, observed_at: point.observed_at, lat: point.lat, lng: point.lng },
            point_id: point.id,
            point_code: point.code,
            photos: [{ id: p.localId, blob: p.blob, width: p.width, height: p.height, exif_lat: p.exif_lat, exif_lng: p.exif_lng, exif_captured_at: p.exif_captured_at, caption: null }],
          });
          photos.patch(p.localId, { status: "queued" });
        } catch (storageErr) {
          const msg = t("storageFailed", { e: storageErr instanceof Error ? storageErr.message : String(storageErr) });
          photos.patch(p.localId, { status: "error", error: msg });
          setError(msg);
        }
      } else {
        photos.patch(p.localId, { status: "error", error: e.message });
        setError(e.message);
      }
      return false;
    }
  };

  const uploadNew = async (files: FileList | null) => {
    setError(null);
    const fresh = await photos.addFiles(files, room);
    const ok: string[] = [];
    for (const p of fresh) {
      const r = await uploadOne(p);
      if (r === "locked") {
        // Reviewed meanwhile: no further photo can be added (the refresh below hides the photo controls).
        toast(t("ptLocked"), "error");
        fresh.forEach((x) => photos.remove(x.localId));
        break;
      }
      if (r) ok.push(p.localId);
    }
    await refresh();
    ok.forEach((id) => photos.remove(id));
  };

  const removePhoto = async (ph: Photo) => {
    if (!(await confirm(t("confirmDelete", { name: ph.filename }), { danger: true, confirmLabel: t("delete") }))) return;
    try {
      await api.deletePhoto(project.id, point.id, ph.id);
      upsertPoint({ ...point, photos: point.photos.filter((x) => x.id !== ph.id) });
    } catch (err) {
      if (!(await lockedNow(err))) toast(noteError(err).message, "error");
    }
  };

  const remove = async () => {
    if (!(await confirm(t("confirmDelete", { name: point.code }), { danger: true, confirmLabel: shape ? t("arDelete") : t("deletePoint") }))) return;
    setDeleting(true);
    try {
      await api.deletePoint(project.id, point.id);
      removePoint(point.id);
      toast(shape ? t("arDeleted") : t("pointDeleted"));
      onDeleted?.();
    } catch (err) {
      if (!(await lockedNow(err))) toast(noteError(err).message, "error");
    } finally {
      setDeleting(false);
    }
  };

  const movePin = async (to: LatLng) => {
    setMoving(false);
    try {
      const updated = await api.updatePoint(project.id, point.id, {
        lat: Number(to.lat.toFixed(7)), lng: Number(to.lng.toFixed(7)), gps_method: "map", accuracy_m: null,
      });
      upsertPoint(updated);
      toast(t("pinMoved", { code: updated.code }));
    } catch (err) {
      if (!(await lockedNow(err))) toast(noteError(err).message, "error");
    }
  };

  const km = shape ? areaKmText(point, lang) : "";
  const chain = shape ? km : pointChainage(point, lang);
  const offset = point.offset_m;
  const along = point.chainage_from_m !== null && point.chainage_from_m !== undefined && point.chainage_to_m !== null && point.chainage_to_m !== undefined
    ? point.chainage_to_m - point.chainage_from_m : null;
  const statBox = (k: string, v: string, sub?: string) => (
    <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-1.5 min-w-0">
      <div className="text-xs text-slate-500 leading-snug">{k}</div>
      <div className="text-base font-bold text-slate-900 leading-snug tabular-nums break-words">{v}</div>
      {sub && <div className="text-xs text-slate-600 leading-snug tabular-nums">{sub}</div>}
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <TypeBadge type={point.point_type} size="md" />
        <ReviewChip status={status} size="md" />
        <UrgentMark point={point} />
        <SegmentBadge segmentKey={point.segment_key} />
        {chain && <span className="text-sm font-bold text-slate-900 tabular-nums">{chain}</span>}
      </div>
      {point.title && <p className="text-base font-semibold text-slate-900">{point.title}</p>}
      {shape && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2" data-testid="area-stats">
          {polygon && statBox(t("arArea"), fmtArea(point.area_m2 ?? 0, lang), fmtThaiArea(point.area_m2 ?? 0, lang))}
          {statBox(polygon ? t("arPerimeter") : t("arAlongLength"), fmtPerimeter(point.length_m ?? 0, lang))}
          {along !== null && statBox(t("arAlongLength"), fmtLength(along, lang))}
        </div>
      )}
      {report && <ReportFacts point={point} />}
      {canReview && <ReviewPanel point={point} />}
      {!canReview && status !== null && (asAny(point).review_note || asAny(point).reviewed_at) && (
        <dl className="rounded-2xl border border-slate-200 px-3">
          <AttrRow k={t("rvReviewedAt")} v={asAny(point).reviewed_at ? fmtDateTime(asAny(point).reviewed_at, lang) : null} />
          <AttrRow k={t("rvReviewNote")} v={asAny(point).review_note ? <span className="whitespace-pre-wrap font-normal">{asAny(point).review_note}</span> : null} />
        </dl>
      )}

      <div className="flex flex-wrap gap-2">
        {onShowOnMap && (
          <button type="button" className={btn.secondary} onClick={onShowOnMap}>
            <MapIcon size={18} /> {t("showOnMap")}
          </button>
        )}
        {!shape && (
          <a className={btn.secondary} href={`https://www.google.com/maps/search/?api=1&query=${point.lat},${point.lng}`} target="_blank" rel="noreferrer">
            <Navigation size={18} /> {t("openInMaps")}
            <ExternalLink size={14} className="text-slate-400" aria-hidden />
          </a>
        )}
        {canModifyPoint && onEdit && (
          <button type="button" className={btn.secondary} onClick={onEdit} data-testid="detail-edit">
            <Pencil size={18} /> {shape ? t("arEditData") : t("edit")}
          </button>
        )}
        {canModifyPoint && shape && onEditShape && (
          <button type="button" className={btn.secondary} onClick={onEditShape} data-testid="detail-edit-shape">
            <Spline size={18} /> {t("arEditShape")}
          </button>
        )}
        {canModifyPoint && !shape && (
          <button type="button" className={btn.secondary} onClick={() => setMoving(true)} data-testid="detail-move-pin">
            <Move size={18} /> {t("movePin")}
          </button>
        )}
        {canDeletePoint && (
          <button type="button" className={btn.danger} onClick={remove} disabled={deleting} data-testid="detail-delete">
            <Trash2 size={18} /> {shape ? t("arDelete") : t("deletePoint")}
          </button>
        )}
      </div>
      {!canDeletePoint && (
        <p className="text-xs text-slate-500 rounded-xl bg-slate-50 border border-slate-200 px-3 py-2">
          {isMine(point, user?.id) && status !== null && status !== "pending" && (access.can.create_report || access.can.create_survey_point)
            ? t("ptLocked")
            : access.can.create_report && isMine(point, user?.id) ? t("ptReportLocked") : t("ptViewOnly")}
        </p>
      )}

      <dl className="rounded-2xl border border-slate-200 px-3">
        {shape && <AttrRow k={t("arKmRange")} v={km} />}
        {shape && <AttrRow k={t("arCornerCount")} v={t("arCorners", { n: verticesOf(point.geometry).length })} />}
        <AttrRow k={report ? t("rfTimeSeen") : t("observedAt")} v={<span className="inline-flex items-center gap-1"><Clock size={14} className="text-slate-400" />{fmtDateTime(point.observed_at, lang)}</span>} />
        {receivedLate(point) && (
          <AttrRow
            k={t("receivedAt")}
            v={
              <span data-testid="point-received-at">
                <span className="inline-flex items-center gap-1"><Clock size={14} className="text-slate-400" />{fmtDateTime(point.created_at, lang)}</span>
                <span className="block text-xs font-normal text-slate-500 mt-0.5">{t("receivedAtHint")}</span>
              </span>
            }
          />
        )}
        {!shape && <AttrRow k={t("coordinates")} v={<span className="font-mono text-xs">{point.lat.toFixed(6)}, {point.lng.toFixed(6)}</span>} />}
        {!shape && <AttrRow
          k={t("accuracy")}
          v={[point.accuracy_m ? `±${Math.round(point.accuracy_m)} ${t("m")}` : null, point.gps_method ? t(`method_${point.gps_method}` as "method_gps") : null].filter(Boolean).join(" · ")}
        />}
        {!shape && offset !== null && offset !== undefined && (
          <AttrRow k={t("offset")} v={`${Math.abs(offset).toFixed(1)} ${t("m")} ${offset >= 0 ? t("offsetRight") : t("offsetLeft")}`} />
        )}
        {/* Survey attributes (a report's own keys are shown above; "water_color" codes differ between the two). */}
        {!report && (<>
        <AttrRow k={en ? "Bank" : "ประเภทตลิ่ง"} v={label(BANK_TYPE_LABELS, a.bank_type, lang)} />
        <AttrRow
          k={en ? "Width × depth" : "กว้าง × ลึก"}
          v={a.width_m !== undefined || a.depth_m !== undefined ? `${a.width_m ?? "–"} × ${a.depth_m ?? "–"} ${t("m")}` : null}
        />
        <AttrRow k={en ? "Bank height" : "ความสูงตลิ่ง"} v={a.bank_height_m !== undefined ? `${a.bank_height_m} ${t("m")}` : null} />
        <AttrRow k={en ? "Bank side" : "ฝั่ง"} v={label(BANK_SIDE_LABELS, a.bank_side, lang)} />
        <AttrRow k={en ? "Pipe size" : "ขนาดท่อ"} v={a.pipe_diameter_mm !== undefined ? `${a.pipe_diameter_mm} mm` : null} />
        <AttrRow k={en ? "Flowing" : "มีน้ำไหล"} v={a.outfall_flowing === undefined ? null : a.outfall_flowing ? t("yes") : t("no")} />
        <AttrRow k={en ? "Suspected source" : "ที่มา (คาด)"} v={a.outfall_source} />
        <AttrRow k={en ? "Water colour" : "สีน้ำ"} v={label(WATER_COLOR_LABELS, a.water_color, lang)} />
        <AttrRow k={en ? "Odour" : "กลิ่น"} v={label(WATER_ODOR_LABELS, a.water_odor, lang)} />
        <AttrRow k={en ? "Flow" : "การไหล"} v={label(FLOW_LABELS, a.flow, lang)} />
        <AttrRow k={t("findingsLabel")} v={a.findings?.length ? a.findings.map((f) => label(FINDING_LABELS, f, lang)).join(", ") : null} />
        <AttrRow k={en ? "Structure" : "สิ่งก่อสร้าง"} v={a.structure_kind} />
        <AttrRow k={en ? "Condition" : "สภาพ"} v={label(CONDITION_LABELS, a.condition, lang)} />
        <AttrRow k={t("informant")} v={a.informant} />
        </>)}
        <AttrRow k={t("notes")} v={point.notes ? <span className="whitespace-pre-wrap font-normal">{point.notes}</span> : null} />
        <AttrRow k={t("by")} v={point.created_by_name ? <span className="inline-flex items-center gap-1"><User size={14} className="text-slate-400" />{point.created_by_name}</span> : null} />
      </dl>

      {moving && (
        <LocationPicker
          title={`${t("movePin")} ${point.code}`}
          start={{ lat: point.lat, lng: point.lng }}
          original={{ lat: point.lat, lng: point.lng }}
          gps={point.gps_method === "gps" && point.accuracy_m ? { lat: point.lat, lng: point.lng, accuracy_m: point.accuracy_m } : null}
          pointType={point.point_type}
          excludePointId={point.id}
          onCancel={() => setMoving(false)}
          onUse={movePin}
        />
      )}

      <section className="space-y-3" aria-label={t("photosLabel")}>
        <h3 className="text-sm font-bold text-slate-800">
          {t("photosLabel")} ({point.photos?.length ?? 0})
        </h3>
        <PhotoGallery photos={point.photos ?? []} canEdit={canDeletePoint} onDelete={removePhoto} />
        {canModifyPoint && (
          <>
            {storageUnavailable && <ErrorBox tone="warn" message={t("storageUnavailable")} />}
            <PhotoPickButtons onFiles={uploadNew} processing={photos.processing} room={room} />
            {(photos.error || error) && <p className="text-xs text-rose-700" role="alert">{photos.error || error}</p>}
            <LocalPhotoGrid photos={photos.photos} onRetry={(p) => uploadOne(p).then(refresh)} onRemove={photos.remove} />
          </>
        )}
      </section>

      <StreetViewPanel lat={point.lat} lng={point.lng} />

      {/* SPEC-B section 2: point history is for editor and up. */}
      {access.rank >= ROLE_RANK.editor && <PointHistory point={point} />}

    </div>
  );
}

/** A report's category, severity (with its criteria) and the optional follow-ups that were filled in. */
function ReportFacts({ point }: { point: Point }) {
  const { t, lang } = useT();
  const a = reportAttrs(point);
  const sev = severityOf(a.severity);
  return (
    <div className="space-y-3" data-testid="report-facts">
      <div className="rounded-2xl border border-orange-200 bg-orange-50/60 p-3 space-y-2">
        <p className="text-base font-bold text-orange-950">{labelOf(REPORT_CATEGORY_LABELS, a.report_category, lang)}</p>
        {sev !== null && (
          <div className="flex items-start gap-2">
            <span className="w-8 h-8 rounded-lg shrink-0 flex items-center justify-center font-bold" style={{ backgroundColor: SEVERITY_STYLE[sev].bg, color: SEVERITY_STYLE[sev].fg }} aria-hidden>{sev}</span>
            <span className="min-w-0">
              <span className="block text-sm font-bold text-slate-900">{t("rfSeverity")}: {pick(SEVERITY_LABELS[sev], lang)}</span>
              <span className="block text-xs text-slate-600">{pick(SEVERITY_CRITERIA[sev], lang)}</span>
            </span>
          </div>
        )}
        <p className="text-xs text-slate-600">{t("rfObsNote")}</p>
      </div>
      <dl className="rounded-2xl border border-slate-200 px-3">
        <AttrRow k={t("rfExtent")} v={labelOf(EXTENT_LABELS, a.extent, lang)} />
        <AttrRow k={t("rfWaterColor")} v={labelOf(REPORT_WATER_COLOR_LABELS, a.water_color, lang)} />
        <AttrRow k={t("rfClarity")} v={labelOf(CLARITY_LABELS, a.clarity, lang)} />
        <AttrRow k={t("rfOdorType")} v={labelOf(ODOR_TYPE_LABELS, a.odor_type, lang)} />
        <AttrRow k={t("rfOdorStrength")} v={labelOf(ODOR_STRENGTH_LABELS, a.odor_strength, lang)} />
        <AttrRow k={t("rfOdorPattern")} v={labelOf(ODOR_PATTERN_LABELS, a.odor_pattern, lang)} />
        <AttrRow k={t("rfSigns")} v={a.signs?.length ? a.signs.map((s) => labelOf(SIGN_LABELS, s, lang)).join(", ") : null} />
        <AttrRow k={t("rfPipe")} v={labelOf(PIPE_FLOW_LABELS, a.pipe_flow, lang)} />
        <AttrRow k={t("rfCanal")} v={labelOf(CANAL_FLOW_LABELS, a.canal_flow, lang)} />
        <AttrRow k={t("rfRain")} v={labelOf(RAIN_48H_LABELS, a.rain_48h, lang)} />
      </dl>
    </div>
  );
}

/** Approve / reject with an optional note (admin/owner; POST …/points/{id}/review). Re-review is allowed. */
function ReviewPanel({ point }: { point: Point }) {
  const { t, lang } = useT();
  const { project, upsertPoint, noteError } = useWorkspace();
  const { toast } = useFeedback();
  const p = asAny(point);
  const status = reviewStatusOf(point);
  const report = isReport(point);
  const [note, setNote] = useState(p.review_note ?? "");
  const [busy, setBusy] = useState<ReviewStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const decide = async (next: "approved" | "rejected") => {
    setBusy(next);
    setError(null);
    try {
      const answer = await api.reviewPoint(project.id, point.id, next, note.trim() || null);
      upsertPoint(answer ?? (await api.getPoint(project.id, point.id)));
      toast(t("rvDone", { s: pick(REVIEW_STATUS_LABELS[next], lang) }));
    } catch (err) {
      // Plain failure text; a specific reason from the server (e.g. a permission change) is added in brackets.
      const e = noteError(err);
      const detail = e.status === 404 || e.status === 405 || !e.message ? "" : e.message;
      setError(detail ? `${t("rvFailed")} (${detail})` : t("rvFailed"));
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="rounded-2xl border-2 p-3 space-y-3" style={{ borderColor: status ? REVIEW_STYLE[status].border : "#cbd5e1" }} data-testid="review-panel" aria-label={t("rvReview")}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-900">{status && status !== "pending" ? t("rvAgain") : t("rvReview")}</h3>
        <ReviewChip status={status} />
      </div>
      {/* Who sent it (S1: created_by_name is null for roles that may not see it; no e-mail, no id). */}
      {point.created_by_name && (
        <p className="text-sm text-slate-800 flex items-center gap-1 min-w-0" data-testid="review-reporter">
          <User size={14} className="text-slate-400 shrink-0" aria-hidden />
          <span className="text-slate-600 shrink-0">{report ? t("rvReporter") : t("by")}:</span>
          <span className="font-semibold break-words min-w-0">{point.created_by_name}</span>
        </p>
      )}
      {p.reviewed_at && <p className="text-xs text-slate-600">{t("rvReviewedAt")} {fmtDateTime(p.reviewed_at, lang)}</p>}
      <label className="block space-y-1">
        <span className="text-xs font-semibold text-slate-700">{t("rvNote")}</span>
        <textarea className={textareaCls} rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} data-testid="review-note" />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className={btn.primary} onClick={() => decide("approved")} disabled={Boolean(busy)} data-testid="review-approve">
          <Check size={18} /> {t("rvApprove")}
        </button>
        <button type="button" className={btn.danger} onClick={() => decide("rejected")} disabled={Boolean(busy)} data-testid="review-reject">
          <X size={18} /> {t("rvReject")}
        </button>
      </div>
      {error && <p className="text-xs font-medium text-rose-700" role="alert" data-testid="review-error">{error}</p>}
    </section>
  );
}

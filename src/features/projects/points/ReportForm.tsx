// Citizen report form (SPEC-B section 8 and addendum 1, "Frontend rules"): category and severity first as
// large tap targets (with the one-line criteria under each level), optional follow-ups under "more details"
// (the ones that fit the chosen category open by default), the three fixed texts, the sources line, up to 3
// photos, location by tap on the map or GPS (as the survey point form). It works with the offline queue: one
// `client_id` per form, kept on the queued copy, so a retry never creates a second report.
// After sending it shows the status the server gave (a contributor's report: "รอตรวจ").
import { useEffect, useId, useRef, useState } from "react";
import { CheckCircle2, ChevronDown, CloudUpload, Eraser, Info, MapPin, Move, Satellite, ShieldCheck } from "lucide-react";
import * as api from "../projectsApi";
import { isRetryable, toApiError } from "../projectsApi";
import { useT } from "../strings";
import type { CreatePointPayload, Point, PointType } from "../types";
import { fmtDateTime, fromLocalInput, parseServerDate, toLocalInput, REVIEW_STYLE } from "../format";
import { useWorkspace } from "../workspace";
import type { QueuedPhoto, QueuedPoint } from "../offlineStore";
import type { InitialLocation } from "./PointForm";
import { uuid } from "../ids";
import { btn, ChipMulti, ChipSelect, cx, ErrorBox, Field, inputCls, Sheet, textareaCls, useBackGuard, useFeedback } from "../components/ui";
import { AppDateTimePicker } from "@/components/ui/AppDatePicker";
import { GpsPanel, type GpsFix } from "./GpsPanel";
import { JOB_STYLE, JobTitle } from "./jobStyle";
import LocationPicker from "./LocationPicker";
import LocationPreview from "./LocationPreview";
import { LocalPhotoGrid, PhotoPickButtons, useLocalPhotos, type LocalPhoto } from "./photos";
import {
  CANAL_FLOWS, CANAL_FLOW_LABELS, CLARITIES, CLARITY_LABELS, EXTENTS, EXTENT_LABELS, FOLLOW_UPS_OPEN, ODOR_PATTERNS,
  ODOR_PATTERN_LABELS, ODOR_STRENGTHS, ODOR_STRENGTH_LABELS, ODOR_TYPES, ODOR_TYPE_LABELS, PIPE_FLOWS, PIPE_FLOW_LABELS,
  RAIN_48H, RAIN_48H_LABELS, REPORT_CATEGORIES, REPORT_CATEGORY_LABELS, REPORT_WATER_COLORS, REPORT_WATER_COLOR_LABELS,
  REVIEW_STATUS_LABELS, SEVERITIES, SEVERITY_CRITERIA, SEVERITY_LABELS, SEVERITY_STYLE, SIGNS, SIGN_LABELS,
  REPORT_MAX_PHOTOS, labelOf, pick, reviewStatusOf, type FollowUp, type ReportAttributes, type ReportCategory, type Severity,
} from "../reportTypes";

const REPORT_TYPE = "report" as unknown as PointType;

const toQueuedPhotos = (list: LocalPhoto[]): QueuedPhoto[] =>
  list.map((p) => ({
    id: p.localId, blob: p.blob, width: p.width, height: p.height,
    exif_lat: p.exif_lat, exif_lng: p.exif_lng, exif_captured_at: p.exif_captured_at, caption: null,
  }));

function gpsOrigin(loc: InitialLocation) {
  if (loc.gps) return loc.gps;
  if (loc.method === "gps" && loc.accuracy_m) return { lat: loc.lat, lng: loc.lng, accuracy_m: loc.accuracy_m };
  return null;
}

type Done = { kind: "sent"; point: Point } | { kind: "queued" };

export default function ReportForm({
  open, onClose, point, initialLocation, onSaved, queuedItem,
}: {
  open: boolean;
  onClose: () => void;
  /** Edit mode when given (a report point). */
  point?: Point | null;
  initialLocation?: InitialLocation | null;
  onSaved?: (p: Point | null) => void;
  /** Fix a queued report that the server rejected; saving replaces the queued item (same client_id). */
  queuedItem?: QueuedPoint | null;
}) {
  const { t, lang } = useT();
  const { project, upsertPoint, queue, noteError } = useWorkspace();
  const { toast, confirm } = useFeedback();
  const formId = useId();
  const editing = Boolean(point);
  const fixingQueued = Boolean(queuedItem);

  const src = queuedItem?.payload;
  const startAttrs = ((point?.attributes ?? src?.attributes ?? {}) as ReportAttributes);
  const [attrs, setAttrs] = useState<ReportAttributes>({ ...startAttrs });
  const [notes, setNotes] = useState(point?.notes ?? src?.notes ?? "");
  const [observed, setObserved] = useState(() => {
    const d = point ? parseServerDate(point.observed_at) : src ? parseServerDate(src.observed_at) : null;
    return toLocalInput(d || new Date());
  });
  const [loc, setLoc] = useState<InitialLocation | null>(
    point
      ? { lat: point.lat, lng: point.lng, accuracy_m: point.accuracy_m, method: point.gps_method ?? "manual" }
      : src
        ? { lat: src.lat, lng: src.lng, accuracy_m: src.accuracy_m ?? null, method: src.gps_method ?? "manual" }
        : initialLocation ?? null,
  );
  const [gpsOpen, setGpsOpen] = useState(!loc);
  const [pickerOpen, setPickerOpen] = useState(false);
  const lastFix = useRef<GpsFix | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | { stage: "saving" } | { stage: "photos"; done: number; total: number }>(null);
  const [done, setDone] = useState<Done | null>(null);
  const photos = useLocalPhotos(REPORT_MAX_PHOTOS);
  const clientId = useRef(queuedItem?.client_id ?? uuid());
  const inFlight = useRef(false);

  // Follow-up sections: the ones that fit the category open by default; the user may open/close any.
  const [openSections, setOpenSections] = useState<Set<FollowUp>>(
    () => new Set(startAttrs.report_category ? FOLLOW_UPS_OPEN[startAttrs.report_category] : []),
  );
  const category = attrs.report_category;
  const setCategory = (c: ReportCategory) => {
    setAttrs((a) => {
      const next = { ...a, report_category: c };
      if (c !== "discharge") delete next.pipe_flow; // only meaningful for a discharge (addendum)
      return next;
    });
    setOpenSections((s) => new Set([...s, ...FOLLOW_UPS_OPEN[c]]));
    setErrors((e) => ({ ...e, category: "" }));
  };
  const setAttr = <K extends keyof ReportAttributes>(k: K, v: ReportAttributes[K] | undefined) =>
    setAttrs((a) => {
      const next = { ...a };
      if (v === undefined || (Array.isArray(v) && v.length === 0)) delete next[k];
      else next[k] = v;
      return next;
    });

  // After a failed submit: drop each field error as soon as its field is fixed, and the footer box
  // "fix the errors" with the last one (it never adds an error; only a submit does).
  const fixErrorsText = t("fixErrors");
  useEffect(() => {
    setErrors((prev) => {
      const still = (k: string) => {
        if (k === "category") return !attrs.report_category;
        if (k === "severity") return attrs.severity === undefined;
        if (k === "notes") return attrs.report_category === "other" && !notes.trim();
        if (k === "location") return !loc;
        if (k === "observed") return !fromLocalInput(observed);
        return true;
      };
      const next: Record<string, string> = {};
      let changed = false;
      for (const [k, v] of Object.entries(prev)) {
        if (v && still(k)) next[k] = v;
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [attrs, notes, loc, observed]);
  const hasFieldErrors = Object.values(errors).some(Boolean);
  useEffect(() => {
    if (!hasFieldErrors) setSubmitError((s) => (s === fixErrorsText ? null : s));
  }, [hasFieldErrors, fixErrorsText]);

  // Seed the photos of a queued report being fixed.
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || !queuedItem) return;
    seeded.current = true;
    photos.seed(queuedItem.photos);
  }, [queuedItem, photos]);

  const dirty = !done && (JSON.stringify(attrs) !== JSON.stringify(startAttrs) || notes !== (point?.notes ?? src?.notes ?? "") || photos.photos.length !== (queuedItem?.photos.length ?? 0) || (!point && !src && loc !== (initialLocation ?? null)));
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  const releaseRef = useRef<() => Promise<void>>(async () => undefined);
  const askingRef = useRef(false);
  const requestClose = async () => {
    if (busyRef.current) return;
    if (!dirtyRef.current) {
      await releaseRef.current();
      onClose();
      return;
    }
    if (askingRef.current) return;
    askingRef.current = true;
    const ok = await confirm(t("discardForm"), { danger: true, confirmLabel: t("discardFormBtn"), cancelLabel: t("keepEditing") });
    askingRef.current = false;
    if (ok) {
      await releaseRef.current();
      onClose();
    }
  };
  const releaseBackGuard = useBackGuard(open, () => {
    requestClose();
  });
  releaseRef.current = releaseBackGuard;

  const finish = async (saved: Point | null, outcome: Done | null) => {
    onSaved?.(saved);
    if (outcome) setDone(outcome); // the sheet stays open on the status panel until the user closes it
    else {
      await releaseBackGuard();
      onClose();
    }
  };

  async function submit() {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      await doSubmit();
    } catch (err) {
      setSubmitError(t("storageFailed", { e: err instanceof Error ? err.message : String(err) }));
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  async function doSubmit() {
    setSubmitError(null);
    const errs: Record<string, string> = {};
    if (!attrs.report_category) errs.category = t("rfPickCategory");
    if (attrs.severity === undefined) errs.severity = t("rfPickSeverity");
    if (attrs.report_category === "other" && !notes.trim()) errs.notes = t("rfNotesRequired");
    if (!loc) errs.location = t("locationRequired");
    const observedIso = fromLocalInput(observed);
    if (!observedIso) errs.observed = t("required");
    setErrors(errs);
    if (Object.keys(errs).length || !loc || !observedIso) {
      setSubmitError(t("fixErrors"));
      return;
    }
    const attributes: ReportAttributes = { ...attrs };
    if (attributes.report_category !== "discharge") delete attributes.pipe_flow;
    const body = {
      point_type: REPORT_TYPE,
      observed_at: observedIso,
      lat: Number(loc.lat.toFixed(7)),
      lng: Number(loc.lng.toFixed(7)),
      accuracy_m: loc.accuracy_m ?? null,
      gps_method: loc.method,
      title: null,
      // The shared PointAttributes type knows the survey keys only; the report keys are SPEC-B addendum 1.
      attributes: attributes as unknown as CreatePointPayload["attributes"],
      notes: notes.trim() || null,
    };

    if (editing && point) {
      setBusy({ stage: "saving" });
      try {
        const updated = await api.updatePoint(project.id, point.id, body);
        upsertPoint(updated);
        toast(t("pointSaved", { code: updated.code }));
        await finish(updated, null);
      } catch (err) {
        if (api.isPointLocked(err)) {
          // Reviewed while the form was open: nothing can be changed any more; reload it so the detail shows its status.
          setSubmitError(t("ptLocked"));
          api.getPoint(project.id, point.id).then(upsertPoint, () => undefined);
        } else setSubmitError(noteError(err).message);
      }
      return;
    }

    const payload: CreatePointPayload = { ...body, client_id: clientId.current };
    const pending = photos.live.current.filter((p) => p.status !== "done");
    const queueAll = async () => {
      await queue.enqueue({
        client_id: clientId.current, project_id: project.id, payload, point_id: null, point_code: null, photos: toQueuedPhotos(pending),
        created_at: queuedItem?.created_at,
      });
      if (fixingQueued) queue.syncNow({ force: true });
      await finish(null, { kind: "queued" });
    };
    const queueOrFail = async () => {
      try {
        await queueAll();
      } catch (err) {
        setSubmitError(t("storageFailed", { e: err instanceof Error ? err.message : String(err) }));
      }
    };

    setBusy({ stage: "saving" });
    if (!navigator.onLine) {
      await queueOrFail();
      return;
    }
    let created: Point;
    try {
      created = await api.createPoint(project.id, payload);
    } catch (err) {
      const e = noteError(err);
      if (isRetryable(e)) await queueOrFail();
      else if (api.createConflictOf(e) === "unusable") {
        // 409 client_id_unusable: the reference cannot be used (the server says no more); the next send uses a
        // new one. A queued report being fixed is never dropped here (review N2): the edited version is stored
        // under the new reference first (photos kept), only then is the old record deleted, and the queue sends it.
        if (fixingQueued) {
          try {
            clientId.current = await queue.rekey(clientId.current, {
              client_id: clientId.current, project_id: project.id, payload, point_id: null, point_code: null, photos: toQueuedPhotos(pending),
              created_at: queuedItem?.created_at,
            });
          } catch (err2) {
            setSubmitError(t("storageFailed", { e: err2 instanceof Error ? err2.message : String(err2) }));
            return;
          }
          queue.syncNow({ force: true });
          await finish(null, { kind: "queued" });
        } else {
          clientId.current = uuid();
          setSubmitError(e.message);
        }
      } else setSubmitError(e.message); // 409 client_id_deleted / point_code_retry: the server's own words
      return;
    }
    upsertPoint(created);
    if (fixingQueued) {
      // Review V4: a fixed queued report keeps its record until every photo is sent. It is stored again with the
      // new point id and the photos still to send, and the queue runner sends them (a killed tab loses nothing);
      // the form does not upload them itself (no duplicates). Without photos, or when storage fails, as before.
      let kept = false;
      if (pending.length) {
        try {
          await queue.enqueue({
            client_id: clientId.current, project_id: project.id, payload, point_id: created.id, point_code: created.code, photos: toQueuedPhotos(pending),
            created_at: queuedItem?.created_at,
          });
          kept = true;
        } catch {
          /* storage failed: the form sends the photos itself, as before */
        }
      }
      if (kept) {
        queue.syncNow({ force: true });
        toast(t("photosSending"), "info");
        await finish(created, { kind: "sent", point: created });
        return;
      }
      await queue.discard(clientId.current).catch(() => undefined);
    }

    const failed: LocalPhoto[] = [];
    for (let i = 0; i < pending.length; i += 1) {
      const p = pending[i];
      setBusy({ stage: "photos", done: i, total: pending.length });
      photos.patch(p.localId, { status: "uploading", progress: 0 });
      try {
        await api.uploadPointPhoto(project.id, created.id, p, { key: p.localId, onProgress: (pct) => photos.patch(p.localId, { progress: pct }) });
        photos.patch(p.localId, { status: "done", progress: 100 });
      } catch (err) {
        noteError(err);
        photos.patch(p.localId, { status: "queued", error: toApiError(err).message });
        failed.push(p);
      }
    }
    if (failed.length) {
      try {
        await queue.enqueue({
          client_id: clientId.current, project_id: project.id, payload, point_id: created.id, point_code: created.code, photos: toQueuedPhotos(failed),
        });
        toast(t("photosQueued"), "info");
      } catch (err) {
        setSubmitError(t("storageFailed", { e: err instanceof Error ? err.message : String(err) }));
        failed.forEach((p) => photos.patch(p.localId, { status: "error" }));
        return;
      }
    }
    let latest = created;
    try {
      latest = await api.getPoint(project.id, created.id);
      upsertPoint(latest);
    } catch {
      /* list refresh later */
    }
    await finish(latest, { kind: "sent", point: latest });
  }

  const room = REPORT_MAX_PHOTOS - photos.photos.length;
  const busyLabel = busy?.stage === "photos" ? t("uploadingPhotos", { a: busy.done + 1, b: busy.total }) : busy ? t("saving") : null;
  const opts = <K extends string>(codes: readonly K[], map: Record<K, readonly [string, string]>) => codes.map((value) => ({ value, label: pick(map[value], lang) }));
  const toggle = (s: FollowUp) => setOpenSections((cur) => {
    const next = new Set(cur);
    if (next.has(s)) next.delete(s);
    else next.add(s);
    return next;
  });
  const section = (key: FollowUp, title: string, body: React.ReactNode) => (
    <div className="rounded-xl border border-slate-200" data-section={key}>
      <button type="button" className="w-full min-h-11 px-3 flex items-center justify-between gap-2 text-sm font-semibold text-slate-800" aria-expanded={openSections.has(key)} onClick={() => toggle(key)}>
        {title}
        <ChevronDown size={18} className={cx("text-slate-500 transition-transform", openSections.has(key) && "rotate-180")} aria-hidden />
      </button>
      {openSections.has(key) && <div className="px-3 pb-3 space-y-3">{body}</div>}
    </div>
  );

  const title = editing ? t("rfEditTitle") : fixingQueued ? `${t("edit")} · ${t("queueTitle")}` : t("rfTitle");
  const statusChip = (s: "pending" | "approved" | "rejected") => (
    <span className="inline-flex items-center rounded-full border px-3 py-1 text-sm font-bold" style={{ backgroundColor: REVIEW_STYLE[s].bg, color: REVIEW_STYLE[s].fg, borderColor: REVIEW_STYLE[s].border }} data-testid="rf-status" data-status={s}>
      {pick(REVIEW_STATUS_LABELS[s], lang)}
    </span>
  );

  if (done) {
    const s = done.kind === "sent" ? reviewStatusOf(done.point) ?? "pending" : "pending";
    return (
      <Sheet open={open} onClose={() => releaseBackGuard().then(onClose)} title={done.kind === "sent" ? t("rfSentTitle") : t("rfQueuedTitle")}
        footer={<button type="button" className={cx(btn.primary, "w-full")} onClick={() => releaseBackGuard().then(onClose)}>{t("close")}</button>}
      >
        <div className="space-y-4 text-center py-4" data-testid="rf-done" data-kind={done.kind}>
          {done.kind === "sent" ? <CheckCircle2 size={48} className="mx-auto text-emerald-600" aria-hidden /> : <CloudUpload size={48} className="mx-auto text-amber-600" aria-hidden />}
          {done.kind === "sent" && <p className="text-2xl font-bold text-slate-900">{done.point.code}</p>}
          <div className="flex items-center justify-center gap-2">
            <span className="text-sm text-slate-600">{t("rfStatus")}</span>
            {statusChip(s)}
          </div>
          <p className="text-sm text-slate-700">{done.kind === "sent" ? (s === "pending" ? t("rfSentHint") : "") : t("rfQueuedHint")}</p>
        </div>
      </Sheet>
    );
  }

  const sev = attrs.severity;
  return (
    <Sheet
      open={open}
      onClose={requestClose}
      onBackdrop={() => {
        if (busyRef.current) return;
        if (dirtyRef.current) toast(t("unsavedNudge"), "info");
        else requestClose();
      }}
      wide
      // The report job's colour, icon and title, so this form is never mistaken for the survey form.
      accent={JOB_STYLE.report.accent}
      title={<JobTitle job="report">{title}</JobTitle>}
      subtitle={fixingQueued ? t("queueEditHint") : undefined}
      footer={
        <div className="space-y-2">
          {submitError && <ErrorBox message={submitError} />}
          {busyLabel && <p className="text-sm text-slate-600" role="status" aria-live="polite">{busyLabel}</p>}
          <div className="flex gap-2">
            <button type="button" className={cx(btn.secondary, "flex-1 sm:flex-none")} onClick={requestClose} disabled={Boolean(busy)}>
              {t("cancel")}
            </button>
            <button type="submit" form={formId} className={cx(JOB_STYLE.report.button, "flex-[2] sm:flex-1 text-base")} disabled={Boolean(busy) || photos.processing} data-testid="rf-submit">
              {busy ? busyLabel : editing ? t("save") : t("rfSend")}
            </button>
          </div>
        </div>
      }
    >
      <form
        id={formId}
        className="space-y-6"
        noValidate
        data-testid="report-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <p className="flex items-start gap-2 rounded-xl bg-sky-50 border border-sky-200 px-3 py-2 text-sm text-sky-950" data-testid="rf-privacy">
          <ShieldCheck size={18} className="shrink-0 mt-0.5" aria-hidden /> {t("rfPrivacy")}
        </p>

        {/* 1. category */}
        <fieldset className="space-y-2">
          <legend className="text-base font-bold text-slate-900">{t("rfCategory")}</legend>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t("rfCategory")}>
            {REPORT_CATEGORIES.map((c) => {
              const on = category === c;
              return (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setCategory(c)}
                  data-category={c}
                  className={cx(
                    "min-h-14 rounded-xl border-2 px-3 py-2 text-left text-sm font-semibold leading-snug transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500",
                    on ? "border-orange-700 bg-orange-50 text-orange-950" : "border-slate-200 bg-white text-slate-800 hover:bg-slate-50",
                  )}
                >
                  {pick(REPORT_CATEGORY_LABELS[c], lang)}
                </button>
              );
            })}
          </div>
          {errors.category && <p className="text-xs font-medium text-rose-700" role="alert">{errors.category}</p>}
        </fieldset>

        {/* 2. severity */}
        <fieldset className="space-y-2">
          <legend className="text-base font-bold text-slate-900">{t("rfSeverity")}</legend>
          <p className="flex items-start gap-2 text-xs text-slate-600" data-testid="rf-obs-note">
            <Info size={15} className="shrink-0 mt-0.5" aria-hidden /> {t("rfObsNote")}
          </p>
          <div className="space-y-2" role="radiogroup" aria-label={t("rfSeverity")}>
            {SEVERITIES.map((v) => {
              const on = sev === v;
              const st = SEVERITY_STYLE[v];
              return (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => {
                    setAttr("severity", v as Severity);
                    setErrors((e) => ({ ...e, severity: "" }));
                  }}
                  data-severity={v}
                  className={cx(
                    "w-full min-h-14 rounded-xl border-2 px-3 py-2 flex items-start gap-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500",
                    on ? "border-slate-900 bg-slate-50" : "border-slate-200 bg-white hover:bg-slate-50",
                  )}
                >
                  <span className="w-9 h-9 rounded-lg shrink-0 flex items-center justify-center text-base font-bold" style={{ backgroundColor: st.bg, color: st.fg }} aria-hidden>
                    {v}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-bold text-slate-900">{pick(SEVERITY_LABELS[v], lang)}</span>
                    <span className="block text-xs text-slate-600 leading-snug">{pick(SEVERITY_CRITERIA[v], lang)}</span>
                  </span>
                  {on && <CheckCircle2 size={20} className="ml-auto shrink-0 text-slate-900 self-center" aria-hidden />}
                </button>
              );
            })}
          </div>
          {errors.severity && <p className="text-xs font-medium text-rose-700" role="alert">{errors.severity}</p>}
        </fieldset>

        {/* 3. location */}
        <div className="space-y-2">
          <span className="block text-base font-bold text-slate-900">{t("location")}</span>
          {loc && !gpsOpen ? (
            <>
              <LocationPreview at={loc} pointType={REPORT_TYPE} excludePointId={point?.id} onOpen={() => setPickerOpen(true)} disabled={Boolean(busy)} />
              <div className="flex items-start gap-2 text-sm">
                <MapPin size={18} className="text-emerald-700 shrink-0 mt-0.5" aria-hidden />
                <span className="font-mono text-slate-800">{loc.lat.toFixed(6)}, {loc.lng.toFixed(6)}</span>
                <span className="ml-auto text-xs text-slate-600 text-right">
                  {t(`method_${loc.method}` as "method_gps")}
                  {loc.accuracy_m ? ` · ±${Math.round(loc.accuracy_m)} ${t("m")}` : ""}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <button type="button" className={cx(btn.secondary, "px-2")} onClick={() => setPickerOpen(true)}>
                  <Move size={16} /> {t("movePin")}
                </button>
                <button type="button" className={cx(btn.secondary, "px-2")} onClick={() => setGpsOpen(true)}>
                  <Satellite size={16} /> {t("useGpsNow")}
                </button>
                <button type="button" className={cx(btn.danger, "px-2")} onClick={() => { setLoc(null); setGpsOpen(true); }}>
                  <Eraser size={16} /> {t("clearPin")}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" className={cx(btn.secondary, "px-2 flex-col gap-0.5 min-h-14 text-sm")} onClick={() => setPickerOpen(true)} data-testid="rf-pick">
                  <MapPin size={18} /> {t("pickOnMap")}
                </button>
                <button type="button" className={cx(btn.secondary, "px-2 flex-col gap-0.5 min-h-14 text-sm", gpsOpen && "bg-emerald-50 border-emerald-400 text-emerald-800")} onClick={() => setGpsOpen(true)} aria-pressed={gpsOpen}>
                  <Satellite size={18} /> {t("useGps")}
                </button>
              </div>
              {loc && (
                <button type="button" className="text-xs font-semibold text-slate-600 underline underline-offset-2 min-h-11 px-1" onClick={() => setGpsOpen(false)}>
                  {t("keepPin")}
                </button>
              )}
              {gpsOpen && (
                <GpsPanel
                  onFix={(f) => {
                    lastFix.current = f;
                  }}
                  onUse={(fix) => {
                    setLoc({ lat: fix.lat, lng: fix.lng, accuracy_m: fix.accuracy_m, samples: fix.samples ?? 1, method: "gps" });
                    setGpsOpen(false);
                    setErrors((e) => ({ ...e, location: "" }));
                  }}
                />
              )}
            </>
          )}
          {pickerOpen && (
            <LocationPicker
              title={loc ? t("movePin") : t("pickOnMap")}
              start={loc ?? lastFix.current}
              original={loc}
              gps={loc ? gpsOrigin(loc) : lastFix.current}
              pointType={REPORT_TYPE}
              excludePointId={point?.id}
              onCancel={() => setPickerOpen(false)}
              onUse={(r) => {
                setPickerOpen(false);
                const origin = loc ? gpsOrigin(loc) : lastFix.current;
                setLoc({ lat: r.lat, lng: r.lng, accuracy_m: null, method: "map", gps: origin });
                setGpsOpen(false);
                setErrors((e) => ({ ...e, location: "" }));
              }}
            />
          )}
          {errors.location && <p className="text-xs font-medium text-rose-700" role="alert">{errors.location}</p>}
        </div>

        <Field label={t("rfTimeSeen")} htmlFor={`${formId}-obs`} error={errors.observed}>
          <AppDateTimePicker notFuture id={`${formId}-obs`} value={observed} onChange={setObserved} error={Boolean(errors.observed)} data-testid="rf-observed" />
        </Field>

        {/* 4. optional follow-ups */}
        <div className="space-y-2" data-testid="rf-more">
          <h3 className="text-base font-bold text-slate-900">{t("rfMore")}</h3>
          {section("extent", t("rfExtent"), (
            <ChipSelect options={opts(EXTENTS, EXTENT_LABELS)} value={attrs.extent} onChange={(v) => setAttr("extent", v)} label={t("rfExtent")} />
          ))}
          {section("colour", t("rfColour"), (
            <>
              <Field label={t("rfWaterColor")}>
                <ChipSelect options={opts(REPORT_WATER_COLORS, REPORT_WATER_COLOR_LABELS)} value={attrs.water_color} onChange={(v) => setAttr("water_color", v)} label={t("rfWaterColor")} />
              </Field>
              <Field label={t("rfClarity")}>
                <ChipSelect options={opts(CLARITIES, CLARITY_LABELS)} value={attrs.clarity} onChange={(v) => setAttr("clarity", v)} label={t("rfClarity")} />
              </Field>
            </>
          ))}
          {section("odour", t("rfOdour"), (
            <>
              <Field label={t("rfOdorType")}>
                <ChipSelect options={opts(ODOR_TYPES, ODOR_TYPE_LABELS)} value={attrs.odor_type} onChange={(v) => setAttr("odor_type", v)} label={t("rfOdorType")} />
              </Field>
              <Field label={t("rfOdorStrength")}>
                <ChipSelect options={opts(ODOR_STRENGTHS, ODOR_STRENGTH_LABELS)} value={attrs.odor_strength} onChange={(v) => setAttr("odor_strength", v)} label={t("rfOdorStrength")} />
              </Field>
              <Field label={t("rfOdorPattern")}>
                <ChipSelect options={opts(ODOR_PATTERNS, ODOR_PATTERN_LABELS)} value={attrs.odor_pattern} onChange={(v) => setAttr("odor_pattern", v)} label={t("rfOdorPattern")} />
              </Field>
            </>
          ))}
          {category === "discharge" && section("pipe", t("rfPipe"), (
            <ChipSelect options={opts(PIPE_FLOWS, PIPE_FLOW_LABELS)} value={attrs.pipe_flow} onChange={(v) => setAttr("pipe_flow", v)} label={t("rfPipe")} />
          ))}
          {section("signs", t("rfSigns"), (
            <ChipMulti options={opts(SIGNS, SIGN_LABELS)} value={attrs.signs ?? []} onChange={(v) => setAttr("signs", v)} label={t("rfSigns")} />
          ))}
          {section("canal", t("rfCanal"), (
            <ChipSelect options={opts(CANAL_FLOWS, CANAL_FLOW_LABELS)} value={attrs.canal_flow} onChange={(v) => setAttr("canal_flow", v)} label={t("rfCanal")} />
          ))}
          {section("rain", t("rfRain"), (
            <ChipSelect options={opts(RAIN_48H, RAIN_48H_LABELS)} value={attrs.rain_48h} onChange={(v) => setAttr("rain_48h", v)} label={t("rfRain")} />
          ))}
        </div>

        <Field label={t("rfNotes")} htmlFor={`${formId}-notes`} optional={category !== "other"} error={errors.notes}>
          <textarea id={`${formId}-notes`} className={textareaCls} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>

        {!editing && (
          <div className="space-y-2">
            <span className="block text-sm font-semibold text-slate-800">{t("rfPhotos", { n: photos.photos.length, max: REPORT_MAX_PHOTOS })}</span>
            <p className="text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5" data-testid="rf-photo-note">{t("rfPhotoNote")}</p>
            <PhotoPickButtons onFiles={(f) => photos.addFiles(f, room)} processing={photos.processing} room={room} disabled={Boolean(busy)} />
            {photos.error && <p className="text-xs text-rose-700" role="alert">{photos.error}</p>}
            <LocalPhotoGrid photos={photos.photos} onRemove={busy ? undefined : photos.remove} />
          </div>
        )}

        <p className="text-[11px] leading-relaxed text-slate-500" data-testid="rf-sources">{t("rfSources")}</p>
        {point && <p className="text-xs text-slate-500">{fmtDateTime(point.created_at, lang)} · {labelOf(REVIEW_STATUS_LABELS, reviewStatusOf(point), lang)}</p>}
      </form>
    </Sheet>
  );
}

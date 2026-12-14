import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Eraser, History, MapPin, Move, Pencil, Pentagon, Satellite } from "lucide-react";
import type { Position } from "geojson";
import * as api from "../projectsApi";
import { isRetryable, toApiError } from "../projectsApi";
import {
  BANK_SIDE_LABELS, BANK_TYPE_LABELS, CONDITION_LABELS, FINDING_LABELS, FLOW_LABELS, POINT_TYPE_LABELS,
  WATER_COLOR_LABELS, WATER_ODOR_LABELS, label, useT,
} from "../strings";
import type {
  BankSide, BankType, Condition, CreatePointPayload, Finding, Flow, GpsMethod, Point, PointAttributes, PointShape, PointType,
  WaterColor, WaterOdor,
} from "../types";
import { AREA_TYPES, POINT_TYPES, POINT_TYPE_STYLE, fmtDateTime, fromLocalInput, isArea, isShape, parseServerDate, toLocalInput } from "../format";
import { centroidOf, verticesOf } from "../map/areaShape";
import { AREA_STYLE } from "../map/AreaDrawer";
import AreaFigures from "./AreaFigures";
import { useWorkspace } from "../workspace";
import { draftDelete, draftGetFor, draftPut, userDraftKey, type DraftRecord, type QueuedPhoto, type QueuedPoint } from "../offlineStore";
import { uuid } from "../ids";
import { useAuth } from "../../../contexts/AuthContext";
import { btn, ChipMulti, ChipSelect, cx, ErrorBox, Field, inputCls, Sheet, textareaCls, useBackGuard, useFeedback } from "../components/ui";
import { AppDateTimePicker } from "@/components/ui/AppDatePicker";
import { GpsPanel, type GpsFix } from "./GpsPanel";
import LocationPicker from "./LocationPicker";
import LocationPreview from "./LocationPreview";
import { distanceM } from "../../survey/gpsMath";
import { LocalPhotoGrid, MAX_PHOTOS, PhotoPickButtons, useLocalPhotos, type LocalPhoto } from "./photos";
import ReportForm from "./ReportForm";
import { JOB_STYLE, JobTitle } from "./jobStyle";

export interface InitialLocation {
  lat: number;
  lng: number;
  accuracy_m?: number | null;
  method: GpsMethod;
  /** Fixes averaged into a GPS position (this device only; not stored on the server). */
  samples?: number | null;
  /** The GPS fix a map-adjusted position started from (this device only). */
  gps?: { lat: number; lng: number; accuracy_m: number } | null;
}

/** The GPS fix behind a location, for the refine map's error ring. */
function gpsOrigin(loc: InitialLocation) {
  if (loc.gps) return loc.gps;
  if (loc.method === "gps" && loc.accuracy_m) return { lat: loc.lat, lng: loc.lng, accuracy_m: loc.accuracy_m };
  return null;
}

type NumKey = "width_m" | "depth_m" | "bank_height_m" | "pipe_diameter_mm";

interface Sections {
  bank: boolean;
  dims: boolean;
  waterColor: boolean;
  flow: boolean;
  findings: boolean;
  outfall: boolean;
  structure: boolean;
  condition: boolean;
}

function NO_SECTIONS(): Sections {
  return { bank: false, dims: false, waterColor: false, flow: false, findings: false, outfall: false, structure: false, condition: false };
}

const SECTIONS: Record<PointType, Sections> = {
  observation: { bank: true, dims: true, waterColor: true, flow: true, findings: true, outfall: false, structure: false, condition: false },
  outfall: { bank: false, dims: false, waterColor: true, flow: false, findings: false, outfall: true, structure: false, condition: false },
  structure: { bank: false, dims: true, waterColor: false, flow: false, findings: true, outfall: false, structure: true, condition: true },
  cross_section: { bank: true, dims: true, waterColor: true, flow: true, findings: false, outfall: false, structure: false, condition: false },
  hazard: { bank: true, dims: false, waterColor: true, flow: false, findings: true, outfall: false, structure: false, condition: true },
  other: { bank: true, dims: true, waterColor: true, flow: true, findings: true, outfall: false, structure: true, condition: true },
  // SPEC-B: reports have their own form (points/ReportForm.tsx); the survey form only needs a value for the type.
  report: { bank: false, dims: false, waterColor: false, flow: false, findings: false, outfall: false, structure: false, condition: false },
  // Area types and every drawn area: no water / bank sections (name, notes, informant and photos only).
  encroachment: NO_SECTIONS(),
  bank_erosion: NO_SECTIONS(),
  waste_weeds: NO_SECTIONS(),
  ponding: NO_SECTIONS(),
  work_area: NO_SECTIONS(),
};

const opts = <T extends string>(map: Record<T, readonly [string, string]>, lang: "TH" | "EN") =>
  (Object.keys(map) as T[]).map((value) => ({ value, label: label(map, value, lang) }));

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 pt-2">{children}</h3>;
}

/** Everything the user typed (photos are tracked separately). Used for dirty checks and drafts. */
interface FormState {
  type: PointType;
  title: string;
  observed: string;
  loc: InitialLocation | null;
  locMode: "view" | "gps" | "manual";
  manualLat: string;
  manualLng: string;
  attrs: PointAttributes;
  nums: Record<NumKey, string>;
  notes: string;
}

function initialState(point: Point | null | undefined, queued: QueuedPoint | null | undefined, initialLocation: InitialLocation | null | undefined, area = false): FormState {
  const src = queued?.payload;
  const a: PointAttributes = point?.attributes ?? src?.attributes ?? {};
  const loc: InitialLocation | null = point
    ? { lat: point.lat, lng: point.lng, accuracy_m: point.accuracy_m, method: point.gps_method ?? "manual" }
    : src
      ? { lat: src.lat, lng: src.lng, accuracy_m: src.accuracy_m ?? null, method: src.gps_method ?? "manual" }
      : initialLocation ?? null;
  const observedDate = point ? parseServerDate(point.observed_at) : src ? parseServerDate(src.observed_at) : null;
  return {
    type: point?.point_type ?? src?.point_type ?? (area ? "encroachment" : "observation"),
    title: point?.title ?? src?.title ?? "",
    observed: toLocalInput(observedDate || new Date()),
    loc,
    locMode: loc ? "view" : "gps",
    manualLat: loc ? String(loc.lat) : "",
    manualLng: loc ? String(loc.lng) : "",
    attrs: { ...a },
    nums: {
      width_m: a.width_m?.toString() ?? "",
      depth_m: a.depth_m?.toString() ?? "",
      bank_height_m: a.bank_height_m?.toString() ?? "",
      pipe_diameter_mm: a.pipe_diameter_mm?.toString() ?? "",
    },
    notes: point?.notes ?? src?.notes ?? "",
  };
}

/** Ignore the clock and the view/gps toggle when deciding whether the user entered anything. */
const fingerprint = (s: FormState) =>
  JSON.stringify({ ...s, observed: undefined, locMode: s.locMode === "manual" ? "manual" : "auto" });

const toQueuedPhotos = (list: LocalPhoto[]): QueuedPhoto[] =>
  list.map((p) => ({
    id: p.localId, blob: p.blob, width: p.width, height: p.height,
    exif_lat: p.exif_lat, exif_lng: p.exif_lng, exif_captured_at: p.exif_captured_at, caption: null,
  }));

type PointFormProps = Parameters<typeof SurveyPointForm>[0];

/**
 * SPEC-B: a report (point_type "report"), or a queued report being fixed, opens the report form; everything
 * else the survey point form. Every caller (map, list, queue fix in the workspace shell) goes through here.
 */
export default function PointForm(props: PointFormProps) {
  const report = ((props.point?.point_type ?? props.queuedItem?.payload.point_type) as string | undefined) === "report";
  return report ? <ReportForm {...props} /> : <SurveyPointForm {...props} />;
}

function SurveyPointForm({
  open, onClose, point, initialLocation, onSaved, queuedItem, initialArea, centerline, onReshape,
}: {
  open: boolean;
  onClose: () => void;
  /** Edit mode when given. */
  point?: Point | null;
  initialLocation?: InitialLocation | null;
  onSaved?: (p: Point | null) => void;
  /** Fix a queued point that the server rejected; saving replaces the queued item (same client_id). */
  queuedItem?: QueuedPoint | null;
  /** "วาดพื้นที่": the area just drawn on the map (new area). An area point being edited brings its own. */
  initialArea?: PointShape | null;
  /** Canal centreline (lng, lat) for the chainage range of a new area. */
  centerline?: Position[] | null;
  /** Back to the map to reshape the area (closes this form). */
  onReshape?: (vertices: Position[]) => void;
}) {
  const { t, lang } = useT();
  const { project, upsertPoint, queue, noteError } = useWorkspace();
  // An area: the drawn shape replaces the location block; lat/lng become the server's representative point.
  // (A line, API-made only, opens as a plain point form: no area figures, types or reshape.)
  const areaShape: PointShape | null = (point && isArea(point) ? point.geometry : null) ?? queuedItem?.payload.geometry ?? initialArea ?? null;
  const areaMode = Boolean(areaShape);
  const { toast, confirm } = useFeedback();
  const editing = Boolean(point);
  const fixingQueued = Boolean(queuedItem);
  const formId = useId();

  const [init] = useState(() => initialState(point, queuedItem, initialLocation, areaMode));
  const [type, setType] = useState<PointType>(init.type);
  const [title, setTitle] = useState(init.title);
  const [observed, setObserved] = useState(init.observed);
  const [loc, setLoc] = useState<InitialLocation | null>(init.loc);
  const [locMode, setLocMode] = useState<FormState["locMode"]>(init.locMode);
  const [manualLat, setManualLat] = useState(init.manualLat);
  const [manualLng, setManualLng] = useState(init.manualLng);
  const [attrs, setAttrs] = useState<PointAttributes>(init.attrs);
  const [nums, setNums] = useState<Record<NumKey, string>>(init.nums);
  const [notes, setNotes] = useState(init.notes);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | { stage: "saving" } | { stage: "photos"; done: number; total: number }>(null);
  const photos = useLocalPhotos();
  const sec = areaMode ? NO_SECTIONS() : SECTIONS[type] ?? NO_SECTIONS();

  // One idempotency key per form instance: stable across retries and reused for the queued copy,
  // so a retry after a lost response can never create a second point.
  const clientId = useRef(queuedItem?.client_id ?? uuid());
  const inFlight = useRef(false);

  // Photos of a queued point being fixed.
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || !queuedItem) return;
    seeded.current = true;
    photos.seed(queuedItem.photos);
  }, [queuedItem, photos]);

  const current: FormState = { type, title, observed, loc, locMode, manualLat, manualLng, attrs, nums, notes };
  const initialPhotoCount = queuedItem?.photos.length ?? 0;
  const dirty = fingerprint(current) !== fingerprint(init) || photos.photos.length !== initialPhotoCount;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  // ---------------------------------------------------------------- drafts (autosave on this device)
  // Drafts belong to the signed-in user (stored under their id: never offered to someone else on this device).
  const { user: draftUser } = useAuth();
  // A new area keeps no draft (its shape lives on the map until it is saved or queued).
  const formKey = fixingQueued || (areaMode && !point) ? null : point ? `${project.id}:edit:${point.id}` : `${project.id}:new`;
  const draftUserId = draftUser?.id ?? null;
  const draftKey = formKey && draftUserId ? userDraftKey(draftUserId, formKey) : null;
  const [draftOffer, setDraftOffer] = useState<DraftRecord<FormState> | null>(null);
  const [draftChecked, setDraftChecked] = useState(!draftKey);
  useEffect(() => {
    if (!draftKey) return;
    let cancelled = false;
    draftGetFor<FormState>(draftUserId!, formKey!)
      .then((rec) => {
        if (cancelled) return;
        if (rec && (fingerprint(rec.state) !== fingerprint(init) || rec.photos.length)) setDraftOffer(rec);
      })
      .finally(() => !cancelled && setDraftChecked(true));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey, init]);

  const restoreDraft = (rec: DraftRecord<FormState>) => {
    const s = rec.state;
    setType(s.type);
    setTitle(s.title);
    setObserved(s.observed || init.observed);
    setLoc(s.loc);
    setLocMode(s.locMode === "manual" ? "manual" : s.loc ? "view" : "gps");
    setManualLat(s.manualLat);
    setManualLng(s.manualLng);
    setAttrs(s.attrs ?? {});
    setNums(s.nums);
    setNotes(s.notes);
    if (rec.photos.length) photos.seed(rec.photos);
    setDraftOffer(null);
  };

  const stateJson = JSON.stringify(current);
  const photoIds = photos.photos.map((p) => p.localId).join(",");
  useEffect(() => {
    if (!draftKey || !draftChecked || draftOffer || !dirty || busy) return;
    const timer = window.setTimeout(() => {
      draftPut<FormState>({
        key: draftKey,
        saved_at: new Date().toISOString(),
        state: JSON.parse(stateJson) as FormState,
        photos: toQueuedPhotos(photos.live.current),
      });
    }, 700);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey, draftChecked, draftOffer, dirty, busy, stateJson, photoIds]);

  const clearDraft = useCallback(() => {
    if (draftKey) draftDelete(draftKey);
  }, [draftKey]);

  // ---------------------------------------------------------------- leaving with unsaved input
  const askingRef = useRef(false);
  const releaseRef = useRef<() => Promise<void>>(async () => undefined);
  const requestClose = useCallback(async () => {
    if (busyRef.current) return;
    if (!dirtyRef.current) {
      onClose();
      return;
    }
    if (askingRef.current) return;
    askingRef.current = true;
    const ok = await confirm(t("discardForm"), { danger: true, confirmLabel: t("discardFormBtn"), cancelLabel: t("keepEditing") });
    askingRef.current = false;
    if (ok) {
      clearDraft();
      await releaseRef.current();
      onClose();
    }
  }, [confirm, t, onClose, clearDraft]);
  // "แก้รูปบนแผนที่": leave the form (asking first when something was typed) and reshape on the map.
  const reshape = async () => {
    if (!onReshape || !areaShape || busyRef.current) return;
    if (dirtyRef.current) {
      const ok = await confirm(t("discardForm"), { danger: true, confirmLabel: t("discardFormBtn"), cancelLabel: t("keepEditing") });
      if (!ok) return;
    }
    clearDraft();
    await releaseRef.current();
    onClose();
    onReshape(verticesOf(areaShape));
  };
  const onBackdrop = () => {
    if (busyRef.current) return;
    if (dirtyRef.current) toast(t("unsavedNudge"), "info");
    else onClose();
  };
  const releaseBackGuard = useBackGuard(open, () => {
    requestClose();
  });
  releaseRef.current = releaseBackGuard;

  const setAttr = <K extends keyof PointAttributes>(key: K, value: PointAttributes[K] | undefined) =>
    setAttrs((prev) => {
      const next = { ...prev };
      if (value === undefined || value === "") delete next[key];
      else next[key] = value;
      return next;
    });

  const typeOptions = useMemo(
    () => {
      const list = areaMode ? AREA_TYPES : POINT_TYPES;
      // A saved point of a type outside this list (e.g. an area drawn as "hazard" through the API) keeps its type.
      const types = list.includes(init.type) ? list : [...list, init.type];
      return types.map((value) => ({ value, label: label(POINT_TYPE_LABELS, value, lang), color: (POINT_TYPE_STYLE[value] ?? POINT_TYPE_STYLE.other).color }));
    },
    [lang, areaMode, init.type],
  );

  const prefix = project.settings.point_code_prefixes?.[type];
  const [pickerOpen, setPickerOpen] = useState(false);
  /** Latest GPS reading while the GPS panel is open: the picker starts there. */
  const lastFix = useRef<GpsFix | null>(null);
  const startManual = () => {
    if (loc) {
      setManualLat(String(Number(loc.lat.toFixed(7))));
      setManualLng(String(Number(loc.lng.toFixed(7))));
    }
    setLocMode("manual");
  };
  const clearLocation = () => {
    setLoc(null);
    setManualLat("");
    setManualLng("");
    setLocMode("view");
  };

  function buildAttributes(): { attributes: PointAttributes; errs: Record<string, string> } {
    const errs: Record<string, string> = {};
    const out: PointAttributes = {};
    const keep = (k: keyof PointAttributes) => {
      const v = attrs[k];
      if (v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0)) (out as Record<string, unknown>)[k] = v;
    };
    const num = (k: NumKey) => {
      const raw = nums[k].trim().replace(",", ".");
      if (!raw) return;
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0) errs[k] = t("mustBeNumber");
      else out[k] = n;
    };
    if (sec.bank) keep("bank_type");
    if (sec.dims) {
      num("width_m");
      if (type !== "structure") {
        num("depth_m");
        num("bank_height_m");
      }
    }
    if (sec.waterColor) {
      keep("water_color");
      keep("water_odor");
    }
    if (sec.flow) keep("flow");
    if (sec.findings) keep("findings");
    if (sec.outfall) {
      keep("bank_side");
      num("pipe_diameter_mm");
      if (typeof attrs.outfall_flowing === "boolean") out.outfall_flowing = attrs.outfall_flowing;
      keep("outfall_source");
    }
    if (sec.structure) keep("structure_kind");
    if (sec.condition) keep("condition");
    keep("informant");
    return { attributes: out, errs };
  }

  function resolveLocation(errs: Record<string, string>): InitialLocation | null {
    if (areaShape) {
      const c = centroidOf(verticesOf(areaShape));
      return { lat: c.lat, lng: c.lng, accuracy_m: null, method: "map" };
    }
    if (locMode === "manual") {
      const lat = Number(manualLat.trim().replace(",", "."));
      const lng = Number(manualLng.trim().replace(",", "."));
      if (!manualLat.trim() || !manualLng.trim()) {
        errs.location = t("locationRequired");
        return null;
      }
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        errs.location = t("invalidLatLng");
        return null;
      }
      return { lat, lng, accuracy_m: null, method: "manual" };
    }
    if (!loc) errs.location = t("locationRequired");
    return loc;
  }

  // After a failed submit: drop each field error once its field is fixed, and the footer box "fix the errors"
  // with the last one (only a submit adds errors).
  const fixErrorsText = t("fixErrors");
  useEffect(() => {
    setErrors((prev) => {
      if (!Object.values(prev).some(Boolean)) return prev;
      const { errs } = buildAttributes();
      resolveLocation(errs);
      if (!fromLocalInput(observed)) errs.observed = t("required");
      const next: Record<string, string> = {};
      let changed = false;
      for (const [k, v] of Object.entries(prev)) {
        if (v && errs[k]) next[k] = errs[k];
        else if (v) changed = true;
        if (v && errs[k] && errs[k] !== v) changed = true;
      }
      return changed ? next : prev;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stateJson]);
  const hasFieldErrors = Object.values(errors).some(Boolean);
  useEffect(() => {
    if (!hasFieldErrors) setSubmitError((s) => (s === fixErrorsText ? null : s));
  }, [hasFieldErrors, fixErrorsText]);

  // Pop the Back-guard entry first, then let the caller navigate (e.g. select the new point); otherwise
  // the guard entry stays under the new one and Back needs two presses.
  const finish = async (saved: Point | null) => {
    clearDraft();
    await releaseBackGuard();
    onClose();
    onSaved?.(saved);
  };

  async function submit() {
    if (inFlight.current) return; // double tap / Enter while a save is running
    inFlight.current = true;
    try {
      await doSubmit();
    } catch (err) {
      // Never leave the form stuck: unexpected failures (storage, crypto, …) keep the input for a retry.
      setSubmitError(t("storageFailed", { e: err instanceof Error ? err.message : String(err) }));
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  async function doSubmit() {
    setSubmitError(null);
    const { attributes, errs } = buildAttributes();
    const location = resolveLocation(errs);
    const observedIso = fromLocalInput(observed);
    if (!observedIso) errs.observed = t("required");
    setErrors(errs);
    if (Object.keys(errs).length || !location || !observedIso) {
      setSubmitError(t("fixErrors"));
      return;
    }
    const body: CreatePointPayload = {
      point_type: type,
      observed_at: observedIso,
      lat: Number(location.lat.toFixed(7)),
      lng: Number(location.lng.toFixed(7)),
      accuracy_m: location.accuracy_m ?? null,
      gps_method: location.method,
      title: title.trim() || null,
      attributes,
      notes: notes.trim() || null,
      // A new area: its shape (the server derives lat/lng from it; the ones above are only the local preview).
      ...(areaShape && !editing ? { geometry: areaShape } : {}),
    };

    if (editing && point) {
      setBusy({ stage: "saving" });
      try {
        // An area's or a line's position is its shape (PATCH lat/lng on one is refused): send the details only.
        const { lat: _lat, lng: _lng, accuracy_m: _acc, gps_method: _gm, geometry: _g, ...details } = body;
        void _lat; void _lng; void _acc; void _gm; void _g;
        const updated = await api.updatePoint(project.id, point.id, areaMode || isShape(point) ? details : body);
        upsertPoint(updated);
        toast(t(areaMode ? "areaSaved" : "pointSaved", { code: updated.code }));
        await finish(updated);
      } catch (err) {
        setSubmitError(noteError(err).message);
      }
      return;
    }

    const payload: CreatePointPayload = { ...body, client_id: clientId.current };
    const pending = photos.live.current.filter((p) => p.status !== "done");
    /** Throws when the device storage fails — the caller shows it and keeps the form. */
    const queueAll = async (reason: "offline" | "server") => {
      await queue.enqueue({
        client_id: clientId.current, project_id: project.id, payload, point_id: null, point_code: null, photos: toQueuedPhotos(pending),
        created_at: queuedItem?.created_at,
      });
      toast(reason === "server" ? t("serverQueued") : t("queuedSaved"), "info");
      if (fixingQueued) queue.syncNow({ force: true });
      await finish(null);
    };
    const queueOrFail = async (reason: "offline" | "server") => {
      try {
        await queueAll(reason);
      } catch (err) {
        setSubmitError(t("storageFailed", { e: err instanceof Error ? err.message : String(err) }));
      }
    };

    const keepForQueue = async (created: Point) => {
      try {
        await queue.enqueue({
          client_id: clientId.current, project_id: project.id, payload, point_id: created.id, point_code: created.code, photos: toQueuedPhotos(pending),
          created_at: queuedItem?.created_at,
        });
      } catch {
        return false;
      }
      queue.syncNow({ force: true });
      return true;
    };

    setBusy({ stage: "saving" });
    if (!navigator.onLine) {
      await queueOrFail("offline");
      return;
    }
    let created: Point;
    try {
      created = await api.createPoint(project.id, payload);
    } catch (err) {
      const e = noteError(err);
      // No response / 5xx / 408 / 429: the server may or may not have created it — queue with the same
      // client_id; the sync gets 200 + the existing point if it did.
      if (isRetryable(e)) await queueOrFail(e.network ? "offline" : "server");
      else if (api.createConflictOf(e) === "unusable") {
        // 409 client_id_unusable: the reference cannot be used (the server says no more); the next send uses a
        // new one. A queued item being fixed is never dropped here (review N2): the edited version is stored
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
          toast(t("serverQueued"), "info");
          queue.syncNow({ force: true });
          await finish(null);
        } else {
          clientId.current = uuid();
          setSubmitError(e.message);
        }
      } else setSubmitError(e.message); // 409 client_id_deleted / point_code_retry: the server's own words
      return;
    }
    upsertPoint(created);
    if (fixingQueued) {
      // Review V4: a fixed queued item keeps its record until every photo is sent. It is stored again with the
      // new point id and the photos still to send, and the queue runner sends them (a killed tab loses nothing);
      // the form does not upload them itself (no duplicates). Without photos, or when storage fails, as before.
      if (pending.length && (await keepForQueue(created))) {
        toast(t(areaMode ? "areaSaved" : "pointSaved", { code: created.code }));
        toast(t("photosSending"), "info");
        await finish(created);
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
        // The point exists; only the photos could not be kept. Stay open so the user can retry.
        setSubmitError(t("storageFailed", { e: err instanceof Error ? err.message : String(err) }));
        failed.forEach((p) => photos.patch(p.localId, { status: "error" }));
        return;
      }
    } else {
      toast(t(areaMode ? "areaSaved" : "pointSaved", { code: created.code }));
    }
    try {
      upsertPoint(await api.getPoint(project.id, created.id));
    } catch {
      /* list refresh later */
    }
    await finish(created);
  }

  const room = MAX_PHOTOS - photos.photos.length;
  const numInput = (k: NumKey, lbl: string, unit: string) => (
    <Field label={`${lbl} (${unit})`} htmlFor={`${formId}-${k}`} error={errors[k]}>
      <input
        id={`${formId}-${k}`}
        className={cx(inputCls, errors[k] && "border-rose-500")}
        inputMode="decimal"
        value={nums[k]}
        onChange={(e) => setNums((prev) => ({ ...prev, [k]: e.target.value }))}
        aria-invalid={Boolean(errors[k])}
      />
    </Field>
  );

  const busyLabel =
    busy?.stage === "photos" ? t("uploadingPhotos", { a: busy.done + 1, b: busy.total }) : busy ? t("saving") : null;

  return (
    <Sheet
      open={open}
      onClose={requestClose}
      onBackdrop={onBackdrop}
      wide
      // The survey job's colour, icon and title, so this form is never mistaken for the report form.
      accent={areaMode ? AREA_STYLE.accent : JOB_STYLE.survey.accent}
      title={
        areaMode ? (
          <span className="inline-flex items-center gap-2 min-w-0" data-job="area">
            <span className={cx("inline-flex items-center justify-center w-8 h-8 rounded-lg shrink-0", AREA_STYLE.tile)} aria-hidden>
              <Pentagon size={18} />
            </span>
            <span className="min-w-0 break-words">
              {editing ? `${t("arEditTitle")} ${point?.code ?? ""}` : fixingQueued ? `${t("edit")} · ${t("queueTitle")}` : t("arFormTitle")}
            </span>
          </span>
        ) : (
          <JobTitle job="survey">
            {editing ? `${t("editPoint")} ${point?.code ?? ""}` : fixingQueued ? `${t("edit")} · ${t("queueTitle")}` : t("addSurveyPoint")}
          </JobTitle>
        )
      }
      subtitle={fixingQueued ? t("queueEditHint") : !editing && prefix ? `${label(POINT_TYPE_LABELS, type, lang)} · ${prefix}…` : undefined}
      footer={
        <div className="space-y-2">
          {submitError && <ErrorBox message={submitError} />}
          {busyLabel && (
            <p className="text-sm text-slate-600" role="status" aria-live="polite">
              {busyLabel}
            </p>
          )}
          <div className="flex gap-2">
            <button type="button" className={cx(btn.secondary, "flex-1 sm:flex-none")} onClick={requestClose} disabled={Boolean(busy)}>
              {t("cancel")}
            </button>
            <button type="submit" form={formId} className={cx(areaMode ? AREA_STYLE.button : btn.primary, "flex-[2] sm:flex-1 text-base")} disabled={Boolean(busy) || photos.processing} data-testid="pf-save">
              {busy ? busyLabel : areaMode ? t("arSave") : t("savePoint")}
            </button>
          </div>
        </div>
      }
    >
      {draftOffer && (
        <div className="mb-4 rounded-2xl border border-sky-300 bg-sky-50 p-3 space-y-2" role="status">
          <p className="text-sm font-semibold text-sky-950 flex items-center gap-2">
            <History size={18} aria-hidden /> {t("draftFound", { t: fmtDateTime(draftOffer.saved_at, lang) })}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn.primary} onClick={() => restoreDraft(draftOffer)}>
              {t("draftRestore")}
            </button>
            <button
              type="button"
              className={btn.secondary}
              onClick={() => {
                clearDraft();
                setDraftOffer(null);
              }}
            >
              {t("draftDiscard")}
            </button>
          </div>
        </div>
      )}
      <form
        id={formId}
        className="space-y-5"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field label={areaMode ? t("arType") : t("pointType")}>
          <ChipSelect options={typeOptions} value={type} onChange={(v) => v && setType(v)} allowClear={false} label={areaMode ? t("arType") : t("pointType")} />
        </Field>

        {areaShape && <AreaFigures shape={areaShape} type={type} point={point ?? null} centerline={centerline ?? null} disabled={Boolean(busy)} onReshape={onReshape ? reshape : undefined} />}

        {/* Location */}
        {!areaShape && <div className="space-y-2">
          <span className="block text-sm font-semibold text-slate-800">{t("location")}</span>
          {loc && locMode === "view" ? (
            <>
              <LocationPreview at={loc} pointType={type} excludePointId={point?.id} onOpen={() => setPickerOpen(true)} disabled={Boolean(busy)} />
              <div className="flex items-start gap-2 text-sm">
                <MapPin size={18} className="text-emerald-700 shrink-0 mt-0.5" aria-hidden />
                <span className="font-mono text-slate-800">
                  {loc.lat.toFixed(6)}, {loc.lng.toFixed(6)}
                </span>
                <span className="ml-auto text-xs text-slate-600 text-right">
                  {t(`method_${loc.method}` as "method_gps")}
                  {loc.accuracy_m ? ` · ±${Math.round(loc.accuracy_m)} ${t("m")}` : ""}
                  {loc.method === "gps" && loc.samples && loc.samples > 1 ? ` · ${t("gpsAveraged", { n: loc.samples })}` : ""}
                  {loc.method === "map" && loc.gps
                    ? ` · ${t("refinedFromGps", { d: distanceM([loc.gps.lng, loc.gps.lat], [loc.lng, loc.lat]).toFixed(1) })}`
                    : ""}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" className={cx(btn.secondary, "px-2")} onClick={() => setPickerOpen(true)} data-testid="loc-move">
                  <Move size={16} /> {t("movePin")}
                </button>
                <button type="button" className={cx(btn.secondary, "px-2")} onClick={() => setLocMode("gps")}>
                  <Satellite size={16} /> {t("useGpsNow")}
                </button>
                <button type="button" className={cx(btn.secondary, "px-2")} onClick={startManual}>
                  <Pencil size={16} /> {t("enterManually")}
                </button>
                <button type="button" className={cx(btn.danger, "px-2")} onClick={clearLocation} data-testid="loc-clear">
                  <Eraser size={16} /> {t("clearPin")}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-2" role="group" aria-label={t("location")}>
                <button type="button" className={cx(btn.secondary, "px-2 flex-col gap-0.5 min-h-14 text-xs sm:text-sm")} onClick={() => setPickerOpen(true)} data-testid="loc-pick">
                  <MapPin size={18} /> {t("pickOnMap")}
                </button>
                <button
                  type="button"
                  className={cx(btn.secondary, "px-2 flex-col gap-0.5 min-h-14 text-xs sm:text-sm", locMode === "gps" && "bg-emerald-50 border-emerald-400 text-emerald-800")}
                  onClick={() => setLocMode("gps")}
                  aria-pressed={locMode === "gps"}
                >
                  <Satellite size={18} /> {t("useGps")}
                </button>
                <button
                  type="button"
                  className={cx(btn.secondary, "px-2 flex-col gap-0.5 min-h-14 text-xs sm:text-sm", locMode === "manual" && "bg-emerald-50 border-emerald-400 text-emerald-800")}
                  onClick={startManual}
                  aria-pressed={locMode === "manual"}
                >
                  <Pencil size={18} /> {t("enterManually")}
                </button>
              </div>
              {loc && (
                <button type="button" className="text-xs font-semibold text-slate-600 underline underline-offset-2 min-h-11 px-1" onClick={() => setLocMode("view")}>
                  {t("keepPin")}
                </button>
              )}
            </>
          )}
          {locMode === "gps" && (
            <GpsPanel
              onFix={(f) => {
                lastFix.current = f;
              }}
              onUse={(fix) => {
                setLoc({ lat: fix.lat, lng: fix.lng, accuracy_m: fix.accuracy_m, samples: fix.samples ?? 1, method: "gps" });
                setLocMode("view");
              }}
            />
          )}
          {locMode === "manual" && (
            <div className="grid grid-cols-2 gap-2">
              <Field label={t("lat")} htmlFor={`${formId}-lat`}>
                <input id={`${formId}-lat`} className={inputCls} inputMode="decimal" value={manualLat} onChange={(e) => setManualLat(e.target.value)} placeholder="18.78" />
              </Field>
              <Field label={t("lng")} htmlFor={`${formId}-lng`}>
                <input id={`${formId}-lng`} className={inputCls} inputMode="decimal" value={manualLng} onChange={(e) => setManualLng(e.target.value)} placeholder="98.98" />
              </Field>
            </div>
          )}
          {pickerOpen && (
            <LocationPicker
              title={loc ? (point ? `${t("movePin")} ${point.code}` : t("movePin")) : t("pickOnMap")}
              start={loc ?? (locMode === "gps" ? lastFix.current : null)}
              original={loc}
              gps={loc ? gpsOrigin(loc) : locMode === "gps" ? lastFix.current : null}
              pointType={type}
              excludePointId={point?.id}
              onCancel={() => setPickerOpen(false)}
              onUse={(r) => {
                setPickerOpen(false);
                if (loc && distanceM([loc.lng, loc.lat], [r.lng, r.lat]) < 0.05) {
                  setLocMode("view");
                  return;
                }
                const origin = loc ? gpsOrigin(loc) : locMode === "gps" ? lastFix.current : null;
                setLoc({ lat: r.lat, lng: r.lng, accuracy_m: null, method: "map", gps: origin });
                setLocMode("view");
              }}
            />
          )}
          {errors.location && (
            <p className="text-xs font-medium text-rose-700" role="alert">
              {errors.location}
            </p>
          )}
        </div>}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label={t("observedAt")} htmlFor={`${formId}-obs`} error={errors.observed}>
            <AppDateTimePicker notFuture id={`${formId}-obs`} value={observed} onChange={setObserved} error={Boolean(errors.observed)} data-testid="pf-observed" />
          </Field>
          <Field label={areaMode ? t("arName") : t("title")} htmlFor={`${formId}-title`} optional>
            <input id={`${formId}-title`} className={inputCls} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
          </Field>
        </div>

        {sec.outfall && (
          <>
            <SectionTitle>{t("outfallSection")}</SectionTitle>
            <Field label={lang === "EN" ? "Bank side" : "ฝั่ง"}>
              <ChipSelect<BankSide> options={opts(BANK_SIDE_LABELS, lang)} value={attrs.bank_side} onChange={(v) => setAttr("bank_side", v)} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              {numInput("pipe_diameter_mm", lang === "EN" ? "Pipe size" : "ขนาดท่อ", "mm")}
              <Field label={lang === "EN" ? "Flowing?" : "มีน้ำไหล?"}>
                <ChipSelect<"yes" | "no">
                  options={[
                    { value: "yes", label: t("yes") },
                    { value: "no", label: t("no") },
                  ]}
                  value={attrs.outfall_flowing === undefined ? undefined : attrs.outfall_flowing ? "yes" : "no"}
                  onChange={(v) => setAttr("outfall_flowing", v === undefined ? undefined : v === "yes")}
                />
              </Field>
            </div>
            <Field label={lang === "EN" ? "Suspected source" : "ที่มา (คาด)"} htmlFor={`${formId}-src`} optional>
              <input id={`${formId}-src`} className={inputCls} maxLength={200} value={attrs.outfall_source ?? ""} onChange={(e) => setAttr("outfall_source", e.target.value)} />
            </Field>
          </>
        )}

        {sec.structure && (
          <Field label={lang === "EN" ? "Structure kind" : "ชนิดสิ่งก่อสร้าง"} htmlFor={`${formId}-sk`} optional>
            <input id={`${formId}-sk`} className={inputCls} maxLength={100} value={attrs.structure_kind ?? ""} onChange={(e) => setAttr("structure_kind", e.target.value)} />
          </Field>
        )}

        {sec.bank && (
          <>
            <SectionTitle>{t("bank")}</SectionTitle>
            <ChipSelect<BankType> options={opts(BANK_TYPE_LABELS, lang)} value={attrs.bank_type} onChange={(v) => setAttr("bank_type", v)} label={t("bank")} />
          </>
        )}

        {sec.dims && (
          <>
            <SectionTitle>{t("dimensions")}</SectionTitle>
            <div className="grid grid-cols-3 gap-2">
              {numInput("width_m", lang === "EN" ? "Width" : "กว้าง", t("m"))}
              {type !== "structure" && numInput("depth_m", lang === "EN" ? "Depth" : "ลึก", t("m"))}
              {type !== "structure" && numInput("bank_height_m", lang === "EN" ? "Bank h." : "สูงตลิ่ง", t("m"))}
            </div>
          </>
        )}

        {(sec.waterColor || sec.flow) && (
          <>
            <SectionTitle>{t("water")}</SectionTitle>
            {sec.waterColor && (
              <>
                <Field label={lang === "EN" ? "Colour" : "สีน้ำ"}>
                  <ChipSelect<WaterColor> options={opts(WATER_COLOR_LABELS, lang)} value={attrs.water_color} onChange={(v) => setAttr("water_color", v)} />
                </Field>
                <Field label={lang === "EN" ? "Odour" : "กลิ่น"}>
                  <ChipSelect<WaterOdor> options={opts(WATER_ODOR_LABELS, lang)} value={attrs.water_odor} onChange={(v) => setAttr("water_odor", v)} />
                </Field>
              </>
            )}
            {sec.flow && (
              <Field label={lang === "EN" ? "Flow" : "การไหล"}>
                <ChipSelect<Flow> options={opts(FLOW_LABELS, lang)} value={attrs.flow} onChange={(v) => setAttr("flow", v)} />
              </Field>
            )}
          </>
        )}

        {sec.findings && (
          <>
            <SectionTitle>{t("findingsLabel")}</SectionTitle>
            <ChipMulti<Finding> options={opts(FINDING_LABELS, lang)} value={attrs.findings ?? []} onChange={(v) => setAttr("findings", v)} label={t("findingsLabel")} />
          </>
        )}

        {sec.condition && (
          <Field label={lang === "EN" ? "Condition" : "สภาพ"}>
            <ChipSelect<Condition> options={opts(CONDITION_LABELS, lang)} value={attrs.condition} onChange={(v) => setAttr("condition", v)} />
          </Field>
        )}

        <Field label={t("notes")} htmlFor={`${formId}-notes`} optional>
          <textarea id={`${formId}-notes`} className={textareaCls} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <Field label={t("informant")} htmlFor={`${formId}-inf`} optional>
          <input id={`${formId}-inf`} className={inputCls} maxLength={200} value={attrs.informant ?? ""} onChange={(e) => setAttr("informant", e.target.value)} />
        </Field>

        {!editing && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-800">
                {t("photosLabel")} ({photos.photos.length}/{MAX_PHOTOS})
              </span>
            </div>
            <PhotoPickButtons onFiles={(f) => photos.addFiles(f, room)} processing={photos.processing} room={room} disabled={Boolean(busy)} />
            {photos.error && <p className="text-xs text-rose-700" role="alert">{photos.error}</p>}
            <LocalPhotoGrid photos={photos.photos} onRemove={busy ? undefined : photos.remove} />
          </div>
        )}
      </form>
    </Sheet>
  );
}

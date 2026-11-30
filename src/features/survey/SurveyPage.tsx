import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import * as turf from "@turf/turf";
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  Globe,
  ImagePlus,
  Loader2,
  MapPin,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useField } from "../../contexts/FieldContext";
import { useAuth } from "../../contexts/AuthContext";
import { useLanguage } from "../../contexts/LanguageContext";
import {
  CropCondition,
  GrowthStage,
  PhotoCategory,
  completePhotoUpload,
  createSurvey,
  requestPhotoUploadUrl,
  uploadPhotoToPresignedUrl,
} from "./surveyService";
import {
  ExtractedExif,
  compressImageToCanvas,
  extractExifBeforeCompression,
} from "./photoUtils";
import SurveyHistorySection from "./SurveyHistorySection";
import BoundaryMap from "./BoundaryMap";
import { registeredGeometry } from "./boundaryGeometry";
import { captureText } from "./captureStrings";
import type { CapturedPoint, MeasuredBoundary, SavedBoundaryMetrics } from "./captureTypes";
import SurveyBoundaryCapture, { type BoundaryMode } from "./SurveyBoundaryCapture";
import SurveyGpsMeter, { SurveyGpsReading } from "./SurveyGpsMeter";
import SurveyPointCapture from "./SurveyPointCapture";
import { useSurveyGps } from "./useSurveyGps";
import { clearWalkDraft } from "./walkDraftStorage";

interface PendingPhotoItem {
  localId: string;
  category: PhotoCategory;
  caption: string;
  blob: Blob;
  width: number;
  height: number;
  contentType: "image/jpeg";
  previewUrl: string;
  exif: ExtractedExif;
  status: "pending" | "uploading" | "done" | "error";
  /** Upload phase while status is "uploading": getting a slot, sending bytes, or confirming with the server. */
  phase?: "slot" | "upload" | "confirm";
  /** 0-100 bytes-sent percentage during the "upload" phase. */
  progress?: number;
  errorMessage?: string;
  remotePhotoId?: string;
  uploadUrl?: string;
  uploadHeaders?: Record<string, string>;
}

const GROWTH_STAGES: GrowthStage[] = [
  "planting",
  "vegetative",
  "reproductive",
  "ripening",
  "harvested",
];

const CROP_CONDITIONS: CropCondition[] = [
  "favourable",
  "watch",
  "poor",
  "failure",
];

const SYMPTOM_TAGS = [
  "healthy",
  "brown_spot",
  "leaf_blast",
  "leaf_folder",
  "stem_borer",
  "planthopper",
  "water_stress",
  "flooding",
  "nutrient_deficiency",
  "weed_pressure",
];

const PHOTO_CATEGORIES: PhotoCategory[] = [
  "wide_overview",
  "close_up",
  "symptom",
  "other",
];
const NO_BOUNDARY_OVERLAY = turf.featureCollection([]);

function formatLocalDateTimeInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export default function SurveyPage() {
  const { fieldId } = useParams<{ fieldId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const origin = location.state as {
    from?: string;
    measuredBoundary?: MeasuredBoundary;
    draftCleanupFailed?: boolean;
  } | null;
  const backTarget = origin?.from || `/Grovi-cropmonitoring/field/${fieldId}`;
  const { fields, currentField, getField } = useField();
  const { user } = useAuth();
  const { t, language, toggleLanguage } = useLanguage();
  const capture = captureText(language);
  const draftKey = `${user?.id}:${fieldId}`;

  const [field, setField] = useState<any>(() => {
    if (currentField?.id === fieldId) return currentField;
    return fields.find((f) => f.id === fieldId) || null;
  });

  const [gps, setGps] = useState<CapturedPoint | null>(null);
  const [boundary, setBoundary] = useState<MeasuredBoundary | null>(origin?.measuredBoundary ?? null);
  const [savedMetrics, setSavedMetrics] = useState<SavedBoundaryMetrics>();
  const [boundaryMode, setBoundaryMode] = useState<BoundaryMode>(null);

  const [observedAt, setObservedAt] = useState(() =>
    formatLocalDateTimeInput(new Date())
  );
  const [cropType, setCropType] = useState("");
  const [growthStage, setGrowthStage] = useState<GrowthStage>("vegetative");
  const [cropCondition, setCropCondition] = useState<CropCondition>("favourable");
  const [symptomTags, setSymptomTags] = useState<string[]>([]);
  const [severityScore, setSeverityScore] = useState<number | null>(2);
  const [notes, setNotes] = useState("");
  const [pdpaConsent, setPdpaConsent] = useState(false);

  const [photos, setPhotos] = useState<PendingPhotoItem[]>([]);
  const [photoStorageUnavailable, setPhotoStorageUnavailable] = useState(false);
  const [photoCategory, setPhotoCategory] = useState<PhotoCategory>("wide_overview");
  const [processingPhoto, setProcessingPhoto] = useState(false);
  const [prepareProgress, setPrepareProgress] = useState<{ done: number; total: number } | null>(null);
  const [submitStage, setSubmitStage] = useState<
    { kind: "saving" } | { kind: "photos"; current: number; total: number } | null
  >(null);

  const [submitting, setSubmitting] = useState(false);
  const [createdSurveyId, setCreatedSurveyId] = useState<string | null>(null);
  const [submitErrorKey, setSubmitErrorKey] = useState<string | null>(null);
  const [submitErrorDetail, setSubmitErrorDetail] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);

  const gpsEngine = useSurveyGps(Boolean(fieldId) && !createdSurveyId);
  const registered = useMemo(() => registeredGeometry(field?.geometry), [field?.geometry]);
  const boundarySection = useRef<HTMLDivElement>(null);
  const [draftCleanupFailed, setDraftCleanupFailed] = useState(origin?.draftCleanupFailed ?? false);

  function openDraw() {
    setBoundaryMode("draw");
    boundarySection.current?.scrollIntoView({ block: "start" });
  }

  function retryPoint() {
    setGps(null);
    gpsEngine.retry();
  }

  function changeBoundaryMode(next: BoundaryMode) {
    if (boundaryMode === "walk" && next !== "walk" && !gps) gpsEngine.retry();
    setBoundaryMode(next);
  }

  useEffect(() => {
    if (!fieldId) return;
    if (field && field.id === fieldId) {
      if (!cropType && field.crop_type) setCropType(field.crop_type);
      return;
    }
    getField(fieldId)
      .then((loaded) => {
        setField(loaded);
        if (loaded?.crop_type) setCropType(loaded.crop_type);
      })
      .catch(() => {});
  }, [fieldId]);

  // Client-side Turf geofence preview (30 m buffer)
  const geofencePreview = useMemo(() => {
    if (!gps || !field?.geometry) return null;
    try {
      const pt = turf.point([gps.lng, gps.lat]);
      const geom =
        field.geometry.type === "Feature"
          ? field.geometry
          : turf.feature(field.geometry);
      const buffered = turf.buffer(geom as any, 30, { units: "meters" });
      const insideRaw = turf.booleanPointInPolygon(pt, geom as any);
      const insideBuffered = buffered
        ? turf.booleanPointInPolygon(pt, buffered as any)
        : insideRaw;
      let distanceM = 0;
      if (!insideRaw) {
        const line = turf.polygonToLine(geom as any);
        const lineFeature =
          line.type === "FeatureCollection" ? line.features[0] : line;
        distanceM = turf.pointToLineDistance(pt, lineFeature as any, {
          units: "meters",
        });
      }
      return {
        isWithin: insideBuffered,
        distanceM: Math.round(distanceM * 10) / 10,
      };
    } catch {
      return null;
    }
  }, [gps, field?.geometry]);

  // Initialize small MapLibre preview map
  const toggleSymptom = (tag: string) => {
    setSymptomTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]
    );
  };

  const handlePhotoFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const remaining = 6 - photos.length;
    if (remaining <= 0) return;

    setProcessingPhoto(true);
    setSubmitErrorKey(null);
    setSubmitErrorDetail(null);
    try {
      const files = Array.from(fileList).slice(0, remaining);
      const nextItems: PendingPhotoItem[] = [];
      setPrepareProgress({ done: 0, total: files.length });
      for (const file of files) {
        const exif = await extractExifBeforeCompression(file);
        const compressed = await compressImageToCanvas(file, 1600, 0.8);
        nextItems.push({
          localId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          category: photoCategory,
          caption: "",
          blob: compressed.blob,
          width: compressed.width,
          height: compressed.height,
          contentType: compressed.contentType,
          previewUrl: compressed.previewUrl,
          exif,
          status: "pending",
        });
        setPrepareProgress({ done: nextItems.length, total: files.length });
      }
      setPhotos((prev) => [...prev, ...nextItems]);
    } catch (err: any) {
      if (err?.message === "PHOTO_TOO_LARGE") {
        setSubmitErrorKey("survey.photoTooLarge");
        setSubmitErrorDetail(null);
      } else {
        setSubmitErrorKey("survey.photoProcessFailed");
        setSubmitErrorDetail(null);
      }
    } finally {
      setProcessingPhoto(false);
      setPrepareProgress(null);
    }
  };

  const removePhoto = (localId: string) => {
    setPhotos((prev) => {
      const found = prev.find((p) => p.localId === localId);
      if (found) URL.revokeObjectURL(found.previewUrl);
      return prev.filter((p) => p.localId !== localId);
    });
  };

  const uploadSinglePhoto = async (
    surveyId: string,
    item: PendingPhotoItem
  ): Promise<"ok" | "unavailable" | "error"> => {
    setPhotos((prev) =>
      prev.map((p) =>
        p.localId === item.localId
          ? { ...p, status: "uploading", phase: "slot", progress: 0, errorMessage: undefined }
          : p
      )
    );
    try {
      let photoId = item.remotePhotoId;
      let uploadUrl = item.uploadUrl;
      let uploadHeaders = item.uploadHeaders;
      if (!photoId || !uploadUrl || !uploadHeaders) {
        const slot = await requestPhotoUploadUrl(surveyId, {
          content_type: item.contentType,
          file_size_bytes: item.blob.size,
          photo_category: item.category,
        });
        photoId = slot.photo_id;
        uploadUrl = slot.upload_url;
        uploadHeaders = slot.headers;
      }

      const setPhase = (phase: PendingPhotoItem["phase"], progress: number) =>
        setPhotos((prev) =>
          prev.map((p) =>
            p.localId === item.localId && (p.phase !== phase || p.progress !== progress)
              ? { ...p, phase, progress }
              : p
          )
        );
      setPhase("upload", 0);
      await uploadPhotoToPresignedUrl(uploadUrl, uploadHeaders, item.blob, (percent) =>
        setPhase("upload", percent)
      );
      setPhase("confirm", 100);

      await completePhotoUpload(surveyId, photoId, {
        exif_lat: item.exif.exifLat,
        exif_lng: item.exif.exifLng,
        exif_captured_at: item.exif.exifCapturedAt,
        device_make: item.exif.deviceMake,
        width: item.width,
        height: item.height,
        caption: item.caption || null,
      });

      setPhotos((prev) =>
        prev.map((p) =>
          p.localId === item.localId
            ? {
                ...p,
                status: "done",
                remotePhotoId: photoId,
                uploadUrl,
                uploadHeaders,
              }
            : p
        )
      );
      return "ok";
    } catch (err: any) {
      const httpStatus = err?.response?.status;
      const detail = err?.response?.data?.detail;
      if (httpStatus === 503) {
        setPhotoStorageUnavailable(true);
        setPhotos((prev) => {
          prev.filter((p) => p.status !== "done").forEach((p) => URL.revokeObjectURL(p.previewUrl));
          return prev.filter((p) => p.status === "done");
        });
        return "unavailable";
      }
      setPhotos((prev) =>
        prev.map((p) =>
          p.localId === item.localId
            ? {
                ...p,
                status: "error",
                errorMessage:
                  (typeof detail === "string" && detail) ||
                  err?.message ||
                  t("survey.photoUploadFailed"),
              }
            : p
        )
      );
      return "error";
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fieldId || submitting || submitSuccess || boundaryMode) return;
    if (!gps) {
      setSubmitErrorKey("survey.gpsRequired");
      setSubmitErrorDetail(null);
      return;
    }
    if (!pdpaConsent) {
      setSubmitErrorKey("survey.pdpaRequired");
      setSubmitErrorDetail(null);
      return;
    }

    setSubmitting(true);
    setSubmitStage({ kind: "saving" });
    setSubmitErrorKey(null);
    setSubmitErrorDetail(null);
    setSubmitSuccess(false);
    try {
      let surveyId = createdSurveyId;
      if (!surveyId) {
        const created = await createSurvey({
          field_id: fieldId,
          observed_at: new Date(observedAt).toISOString(),
          crop_type: cropType || null,
          growth_stage: growthStage,
          crop_condition: cropCondition,
          symptom_tags: symptomTags,
          severity_score: severityScore,
          notes: notes || null,
          gps,
          boundary: boundary ?? undefined,
          pdpa_consent_confirmed: pdpaConsent,
        });
        surveyId = created.id;
        setCreatedSurveyId(surveyId);
        if (created.boundary_area_m2 != null && created.boundary_perimeter_m != null) {
          setSavedMetrics({
            area: created.boundary_area_m2,
            perimeter: created.boundary_perimeter_m,
            difference: created.area_diff_pct ?? null,
          });
        }
        if (boundary) void clearWalkDraft(draftKey).catch(() => setDraftCleanupFailed(true));
      }

      let allPhotosOk = true;
      let storageUnavailable = photoStorageUnavailable;
      if (!storageUnavailable) {
        const queue = photos.filter((item) => item.status !== "done");
        for (const [index, item] of queue.entries()) {
          setSubmitStage({ kind: "photos", current: index + 1, total: queue.length });
          const outcome = await uploadSinglePhoto(surveyId, item);
          if (outcome === "unavailable") {
            storageUnavailable = true;
            break;
          }
          if (outcome !== "ok") allPhotosOk = false;
        }
      }

      setHistoryRefreshKey((k) => k + 1);
      if (storageUnavailable) {
        setSubmitSuccess(true);
      } else if (allPhotosOk) {
        setSubmitSuccess(true);
      } else {
        setSubmitErrorKey("survey.somePhotosFailed");
        setSubmitErrorDetail(null);
      }
    } catch (err: any) {
      const detail = err?.response?.data?.detail;
      if (typeof detail === "string" && detail.trim()) {
        setSubmitErrorDetail(detail);
        setSubmitErrorKey(null);
      } else {
        setSubmitErrorKey("survey.submitFailed");
        setSubmitErrorDetail(null);
      }
    } finally {
      setSubmitting(false);
      setSubmitStage(null);
    }
  };

  const handleRetryPhoto = async (item: PendingPhotoItem) => {
    if (!createdSurveyId) return;
    await uploadSinglePhoto(createdSurveyId, item);
    setHistoryRefreshKey((k) => k + 1);
  };

  const handleStartAnother = () => {
    photos.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    setPhotos([]);
    setPhotoStorageUnavailable(false);
    setCreatedSurveyId(null);
    setSubmitSuccess(false);
    setSubmitErrorKey(null);
    setSubmitErrorDetail(null);
    setObservedAt(formatLocalDateTimeInput(new Date()));
    setSymptomTags([]);
    setSeverityScore(2);
    setNotes("");
    setPdpaConsent(false);
    setBoundary(null);
    setSavedMetrics(undefined);
    setBoundaryMode(null);
    retryPoint();
  };

  const center: [number, number] = [field?.centroid_lng ?? 100.5231, field?.centroid_lat ?? 13.7465];

  return (
    <div className="h-[100dvh] md:h-auto md:min-h-screen overflow-y-auto bg-slate-50 text-slate-900 pb-12">
      {/* Route-scoped Sticky Top Banner */}
      <div role="banner" className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-slate-200 px-4 py-3">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => navigate(backTarget)}
              className="w-9 h-9 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center shrink-0"
              aria-label={t("action.back")}
            >
              <ArrowLeft size={18} />
            </button>
            <div className="min-w-0">
              <h1 className="text-base font-bold text-slate-900 truncate">
                {t("survey.pageTitle")}
              </h1>
              <p className="text-xs text-slate-500 truncate">
                {field?.name || fieldId}
                {field?.crop_type ? ` · ${field.crop_type}` : ""}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={toggleLanguage}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 shrink-0"
          >
            <Globe size={14} />
            {language}
          </button>
        </div>
      </div>

      <main className="max-w-5xl mx-auto px-4 pt-4 grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Column: GPS + Turf Geofence Preview + Map */}
        <section className="lg:col-span-5 space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MapPin className="text-emerald-600" size={18} />
                <h2 className="text-sm font-bold text-slate-800">
                  {t("survey.gpsSection")}
                </h2>
              </div>
              <button
                type="button"
                onClick={retryPoint}
                disabled={Boolean(createdSurveyId) || boundaryMode === "walk"}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-semibold disabled:opacity-50"
              >
                <RefreshCw size={13} />
                {t("survey.refreshGps")}
              </button>
            </div>

            {!createdSurveyId && boundaryMode !== "walk" && <SurveyGpsMeter gps={gpsEngine} text={capture} t={t}
              onRetry={retryPoint} onDraw={!boundary && !boundaryMode ? openDraw : undefined} />}
            <SurveyPointCapture gps={gpsEngine} point={gps} onCapture={setGps} text={capture}
              disabled={Boolean(createdSurveyId) || boundaryMode === "walk"} />

            {geofencePreview && (
              <div
                className={`rounded-xl p-2.5 text-xs font-medium flex items-center gap-2 border ${
                  geofencePreview.isWithin
                    ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                    : "bg-red-50 border-red-200 text-red-800"
                }`}
              >
                <MapPin size={15} className="shrink-0" />
                <span>
                  {geofencePreview.isWithin
                    ? t("survey.geofenceInside")
                    : `${t("survey.geofenceOutside")} (${geofencePreview.distanceM} m)`}
                </span>
              </div>
            )}

            {field?.geometry && boundaryMode === null && <BoundaryMap center={center}
              registered={registered} overlay={NO_BOUNDARY_OVERLAY} text={capture}
              expandable expandedMeter={!createdSurveyId && <SurveyGpsReading gps={gpsEngine} text={capture} compact />}
              current={gps ? [gps.lng, gps.lat] : undefined}
              currentColor={geofencePreview ? geofencePreview.isWithin ? "#16a34a" : "#dc2626" : undefined} />}
          </div>

          {fieldId && (
            <div key={historyRefreshKey} className="hidden lg:block">
              <SurveyHistorySection fieldId={fieldId} compact />
            </div>
          )}
        </section>

        {/* Right Column: Scouting Form + Photos + PDPA */}
        <section className="lg:col-span-7">
          <form
            onSubmit={handleSubmit}
            className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-5"
          >
            <div ref={boundarySection} className="scroll-mt-20">
              {draftCleanupFailed && <p role="alert" className="mb-2 text-xs text-amber-900">{capture("storageError")}</p>}
              <SurveyBoundaryCapture key={`${draftKey}:${createdSurveyId ?? "draft"}`} draftKey={draftKey}
                gps={gpsEngine} center={center} fieldGeometry={field?.geometry} fieldArea={field?.area_m2}
                mode={boundaryMode} onMode={changeBoundaryMode} boundary={boundary} savedMetrics={savedMetrics} onBoundary={setBoundary}
                text={capture} t={t} disabled={submitting || Boolean(createdSurveyId)} />
            </div>
            {/* Observed At + Crop Type */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t("survey.observedAt")}
                </label>
                <input
                  type="datetime-local"
                  value={observedAt}
                  onChange={(e) => setObservedAt(e.target.value)}
                  required
                  className="survey-date-input block w-full min-w-0 max-w-full box-border appearance-none rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm min-h-[40px] text-left focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t("survey.cropType")}
                </label>
                <input
                  type="text"
                  value={cropType}
                  onChange={(e) => setCropType(e.target.value)}
                  placeholder={t("survey.cropTypePlaceholder")}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>

            {/* Growth Stage */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-2">
                {t("survey.growthStage")}
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {GROWTH_STAGES.map((stage) => (
                  <button
                    key={stage}
                    type="button"
                    onClick={() => setGrowthStage(stage)}
                    className={`px-2.5 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                      growthStage === stage
                        ? "bg-emerald-600 text-white border-emerald-600"
                        : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                    }`}
                  >
                    {t(`survey.stage.${stage}`)}
                  </button>
                ))}
              </div>
            </div>

            {/* Crop Condition */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-2">
                {t("survey.cropCondition")}
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {CROP_CONDITIONS.map((cond) => (
                  <button
                    key={cond}
                    type="button"
                    onClick={() => setCropCondition(cond)}
                    className={`px-3 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                      cropCondition === cond
                        ? "bg-slate-900 text-white border-slate-900"
                        : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                    }`}
                  >
                    {t(`survey.condition.${cond}`)}
                  </button>
                ))}
              </div>
            </div>

            {/* Symptom Tags */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-2">
                {t("survey.symptomTags")}
              </label>
              <div className="flex flex-wrap gap-2">
                {SYMPTOM_TAGS.map((tag) => {
                  const active = symptomTags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => toggleSymptom(tag)}
                      className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                        active
                          ? "bg-emerald-100 border-emerald-500 text-emerald-800"
                          : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      {t(`survey.symptom.${tag}`)}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Severity 1-5 */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-2">
                {t("survey.severity")}
              </label>
              <div className="flex items-center gap-2">
                {[1, 2, 3, 4, 5].map((score) => (
                  <button
                    key={score}
                    type="button"
                    onClick={() =>
                      setSeverityScore((prev) => (prev === score ? null : score))
                    }
                    className={`w-10 h-10 rounded-xl text-sm font-bold border transition-colors ${
                      severityScore === score
                        ? "bg-amber-500 text-white border-amber-500"
                        : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                    }`}
                  >
                    {score}
                  </button>
                ))}
                <span className="text-xs text-slate-500 ml-1">
                  {t("survey.severityHint")}
                </span>
              </div>
            </div>

            {/* Notes */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {t("survey.notes")}
              </label>
              <textarea
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={t("survey.notesPlaceholder")}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            {/* Photos (max 6) */}
            <div className="space-y-3 border-t border-slate-100 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-slate-800">
                    {t("survey.photosTitle")} ({photos.length}/6)
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {t("survey.photosSubtitle")}
                  </p>
                </div>

                <select
                  value={photoCategory}
                  onChange={(e) =>
                    setPhotoCategory(e.target.value as PhotoCategory)
                  }
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                >
                  {PHOTO_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {t(`survey.photoCategory.${cat}`)}
                    </option>
                  ))}
                </select>
              </div>

              {photoStorageUnavailable && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 flex items-start gap-2">
                  <AlertTriangle size={15} className="shrink-0 mt-0.5 text-amber-700" />
                  <span>{t("survey.photoStorageUnavailable")}</span>
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <label
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border ${
                    photos.length >= 6 || processingPhoto || photoStorageUnavailable
                      ? "bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed"
                      : "bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200 cursor-pointer"
                  }`}
                >
                  <Camera size={15} />
                  {t("survey.takePhoto")}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    capture="environment"
                    className="hidden"
                    disabled={photos.length >= 6 || processingPhoto || photoStorageUnavailable}
                    onChange={(e) => {
                      handlePhotoFiles(e.target.files);
                      e.target.value = "";
                    }}
                  />
                </label>

                <label
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border ${
                    photos.length >= 6 || processingPhoto || photoStorageUnavailable
                      ? "bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed"
                      : "bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200 cursor-pointer"
                  }`}
                >
                  <ImagePlus size={15} />
                  {t("survey.choosePhotos")}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    className="hidden"
                    disabled={photos.length >= 6 || processingPhoto || photoStorageUnavailable}
                    onChange={(e) => {
                      handlePhotoFiles(e.target.files);
                      e.target.value = "";
                    }}
                  />
                </label>

                {processingPhoto && (
                  <span className="inline-flex items-center gap-1 text-xs text-slate-500 py-2">
                    <Loader2 size={14} className="animate-spin" />
                    {t("survey.compressingPhoto")}
                    {prepareProgress && prepareProgress.total > 1 &&
                      ` ${Math.min(prepareProgress.done + 1, prepareProgress.total)}/${prepareProgress.total}`}
                  </span>
                )}
              </div>

              {photos.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {photos.map((item) => (
                    <div
                      key={item.localId}
                      className="rounded-xl border border-slate-200 p-2.5 bg-slate-50 space-y-2"
                    >
                      <div className="flex gap-2.5">
                        <img
                          src={item.previewUrl}
                          alt={item.category}
                          className="w-20 h-20 rounded-lg object-cover border border-slate-200 shrink-0"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[11px] font-semibold text-slate-700">
                              {t(`survey.photoCategory.${item.category}`)}
                            </span>
                            {item.status !== "done" && (
                              <button
                                type="button"
                                onClick={() => removePhoto(item.localId)}
                                className="text-slate-400 hover:text-red-600"
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {item.width}×{item.height}px ·{" "}
                            {(item.blob.size / 1024).toFixed(0)} KB
                          </div>
                          {item.exif.exifLat !== null &&
                            item.exif.exifLng !== null && (
                              <div className="text-[10px] font-mono text-emerald-700">
                                EXIF: {item.exif.exifLat.toFixed(5)},{" "}
                                {item.exif.exifLng.toFixed(5)}
                              </div>
                            )}
                          {item.exif.deviceMake && (
                            <div className="text-[10px] text-slate-500 truncate">
                              {item.exif.deviceMake}
                            </div>
                          )}
                          <div className="flex items-center gap-1.5">
                            {item.status === "pending" && (
                              <span className="text-[11px] text-slate-500">
                                {t("survey.photoWaiting")}
                              </span>
                            )}
                            {item.status === "done" && (
                              <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-semibold">
                                <CheckCircle2 size={12} />
                                {t("survey.uploaded")}
                              </span>
                            )}
                            {item.status === "error" && !photoStorageUnavailable && (
                              <button
                                type="button"
                                onClick={() => handleRetryPhoto(item)}
                                className="inline-flex items-center gap-1 text-[11px] text-red-600 font-semibold underline"
                              >
                                <RotateCcw size={12} />
                                {t("survey.retryUpload")}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                      {item.status === "uploading" && (
                        <div role="status" aria-live="polite" className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-blue-700">
                            <span className="inline-flex items-center gap-1">
                              <Loader2 size={12} className="animate-spin" />
                              {t(
                                item.phase === "confirm"
                                  ? "survey.photoConfirming"
                                  : item.phase === "upload"
                                  ? "survey.uploading"
                                  : "survey.photoPreparingUpload"
                              )}
                            </span>
                            {item.phase === "upload" && <span>{item.progress ?? 0}%</span>}
                          </div>
                          <div
                            className="h-2 w-full overflow-hidden rounded-full bg-blue-100"
                            role="progressbar"
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={item.phase === "slot" ? 0 : item.progress ?? 0}
                          >
                            <div
                              className={`h-full rounded-full bg-blue-600 transition-[width] duration-200 ${
                                item.phase === "slot" ? "w-1/12 animate-pulse" : ""
                              }`}
                              style={item.phase === "slot" ? undefined : { width: `${item.progress ?? 0}%` }}
                            />
                          </div>
                        </div>
                      )}
                      {item.status === "error" && item.errorMessage && (
                        <p className="text-[11px] text-red-700">{item.errorMessage}</p>
                      )}
                      <input
                        type="text"
                        value={item.caption}
                        disabled={item.status === "done"}
                        onChange={(e) => {
                          const val = e.target.value;
                          setPhotos((prev) =>
                            prev.map((p) =>
                              p.localId === item.localId
                                ? { ...p, caption: val }
                                : p
                            )
                          );
                        }}
                        placeholder={t("survey.captionPlaceholder")}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* PDPA Notice & Required Consent */}
            <div className="rounded-xl bg-blue-50 border border-blue-200 p-3 space-y-2">
              <div className="flex items-start gap-2 text-xs text-blue-900">
                <ShieldCheck size={16} className="shrink-0 mt-0.5 text-blue-700" />
                <span>{t("survey.pdpaNotice")}</span>
              </div>
              <label className="flex items-center gap-2 text-xs font-semibold text-blue-950 cursor-pointer">
                <input
                  type="checkbox"
                  checked={pdpaConsent}
                  onChange={(e) => setPdpaConsent(e.target.checked)}
                  className="w-4 h-4 rounded border-blue-400 text-emerald-600"
                />
                <span>{t("survey.pdpaCheckbox")}</span>
              </label>
            </div>

            {(submitErrorKey || submitErrorDetail) && (
              <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700">
                {submitErrorKey ? t(submitErrorKey) : submitErrorDetail}
              </div>
            )}

            {submitSuccess ? (
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 text-xs text-emerald-800 flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">
                  {photoStorageUnavailable
                    ? t("survey.submitSuccessNoPhotos")
                    : t("survey.submitSuccess")}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleStartAnother}
                    className="px-3 py-1.5 rounded-lg border border-emerald-600 bg-white text-emerald-700 hover:bg-emerald-100 font-semibold"
                  >
                    {t("survey.startAnother")}
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate(backTarget)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                  >
                    {backTarget === "/Grovi-cropmonitoring/survey"
                      ? t("survey.back")
                      : t("survey.backToField")}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="submit"
                disabled={submitting || !pdpaConsent || !gps || Boolean(boundaryMode)}
                className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white text-sm font-bold transition-colors flex items-center justify-center gap-2"
              >
                {submitting && <Loader2 size={16} className="animate-spin" />}
                {!submitting || !submitStage
                  ? t("survey.submitButton")
                  : submitStage.kind === "saving"
                  ? t("survey.savingSurvey")
                  : `${t("survey.uploadingPhotos")} ${submitStage.current}/${submitStage.total}`}
              </button>
            )}
          </form>

          {fieldId && (
            <div key={`m-${historyRefreshKey}`} className="lg:hidden mt-4">
              <SurveyHistorySection fieldId={fieldId} />
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import * as turf from "@turf/turf";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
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
import { useLanguage } from "../../contexts/LanguageContext";
import { mapStyles } from "../../config/mapConfig";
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
  errorMessage?: string;
  remotePhotoId?: string;
  uploadUrl?: string;
  uploadHeaders?: Record<string, string>;
}

interface GpsReading {
  lat: number;
  lng: number;
  accuracy_m: number;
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
  const backTarget =
    (location.state as { from?: string } | null)?.from ||
    `/Grovi-cropmonitoring/field/${fieldId}`;
  const { fields, currentField, getField } = useField();
  const { t, language, toggleLanguage } = useLanguage();

  const [field, setField] = useState<any>(() => {
    if (currentField?.id === fieldId) return currentField;
    return fields.find((f) => f.id === fieldId) || null;
  });

  const [gps, setGps] = useState<GpsReading | null>(null);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsErrorCode, setGpsErrorCode] = useState<
    "unsupported" | "denied" | "unavailable" | "timeout" | "failed" | null
  >(null);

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

  const [submitting, setSubmitting] = useState(false);
  const [createdSurveyId, setCreatedSurveyId] = useState<string | null>(null);
  const [submitErrorKey, setSubmitErrorKey] = useState<string | null>(null);
  const [submitErrorDetail, setSubmitErrorDetail] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);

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

  const fetchGps = () => {
    if (!("geolocation" in navigator)) {
      setGpsErrorCode("unsupported");
      return;
    }
    setGpsLoading(true);
    setGpsErrorCode(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGps({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy_m: pos.coords.accuracy,
        });
        setGpsErrorCode(null);
        setGpsLoading(false);
      },
      (err) => {
        if (err.code === 1) {
          setGpsErrorCode("denied");
        } else if (err.code === 2) {
          setGpsErrorCode("unavailable");
        } else if (err.code === 3) {
          setGpsErrorCode("timeout");
        } else {
          setGpsErrorCode("failed");
        }
        setGpsLoading(false);
      },
      {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: 20000,
      }
    );
  };

  useEffect(() => {
    fetchGps();
  }, []);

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
  useEffect(() => {
    if (!mapContainerRef.current || !field?.geometry || mapRef.current) return;
    const center: [number, number] = [
      field.centroid_lng || 100.5231,
      field.centroid_lat || 13.7465,
    ];
    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: mapStyles.osm,
      center,
      zoom: 15,
      attributionControl: false,
    });
    map.on("load", () => {
      const geom =
        field.geometry.type === "Feature"
          ? field.geometry
          : { type: "Feature", properties: {}, geometry: field.geometry };
      if (!map.getSource("survey-field")) {
        map.addSource("survey-field", { type: "geojson", data: geom });
        map.addLayer({
          id: "survey-field-fill",
          type: "fill",
          source: "survey-field",
          paint: { "fill-color": "#16a34a", "fill-opacity": 0.25 },
        });
        map.addLayer({
          id: "survey-field-line",
          type: "line",
          source: "survey-field",
          paint: { "line-color": "#15803d", "line-width": 2.5 },
        });
      }
      try {
        const bbox = turf.bbox(geom as any);
        map.fitBounds(
          [
            [bbox[0], bbox[1]],
            [bbox[2], bbox[3]],
          ],
          { padding: 36, maxZoom: 17, duration: 0 }
        );
      } catch {
        // Keep centroid center
      }
    });
    mapRef.current = map;
    return () => {
      markerRef.current?.remove();
      markerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, [field?.id]);

  // Update GPS marker on map
  useEffect(() => {
    if (!mapRef.current || !gps) return;
    const color =
      geofencePreview === null
        ? "#2563eb"
        : geofencePreview.isWithin
        ? "#16a34a"
        : "#dc2626";
    if (!markerRef.current) {
      markerRef.current = new maplibregl.Marker({ color })
        .setLngLat([gps.lng, gps.lat])
        .addTo(mapRef.current);
    } else {
      markerRef.current.setLngLat([gps.lng, gps.lat]);
    }
  }, [gps, geofencePreview]);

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
          ? { ...p, status: "uploading", errorMessage: undefined }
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

      await uploadPhotoToPresignedUrl(uploadUrl, uploadHeaders, item.blob);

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
    if (!fieldId || submitting || submitSuccess) return;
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
          gps: {
            lat: gps.lat,
            lng: gps.lng,
            accuracy_m: gps.accuracy_m,
          },
          pdpa_consent_confirmed: pdpaConsent,
        });
        surveyId = created.id;
        setCreatedSurveyId(surveyId);
      }

      let allPhotosOk = true;
      let storageUnavailable = photoStorageUnavailable;
      if (!storageUnavailable) {
        for (const item of photos) {
          if (item.status !== "done") {
            const outcome = await uploadSinglePhoto(surveyId, item);
            if (outcome === "unavailable") {
              storageUnavailable = true;
              break;
            }
            if (outcome !== "ok") allPhotosOk = false;
          }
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
  };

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
                onClick={fetchGps}
                disabled={gpsLoading}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-semibold disabled:opacity-50"
              >
                <RefreshCw
                  size={13}
                  className={gpsLoading ? "animate-spin" : ""}
                />
                {t("survey.refreshGps")}
              </button>
            </div>

            {gpsErrorCode && (
              <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700 flex items-start gap-2">
                <AlertTriangle size={15} className="shrink-0 mt-0.5" />
                <span>{t(`survey.gpsError.${gpsErrorCode}`)}</span>
              </div>
            )}

            {gps ? (
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-xl bg-slate-50 p-2.5 border border-slate-100">
                  <div className="text-slate-500">{t("survey.coordinates")}</div>
                  <div className="font-mono font-semibold text-slate-800 mt-0.5">
                    {gps.lat.toFixed(5)}, {gps.lng.toFixed(5)}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 p-2.5 border border-slate-100">
                  <div className="text-slate-500">{t("survey.gpsAccuracy")}</div>
                  <div
                    className={`font-semibold mt-0.5 ${
                      gps.accuracy_m > 20 ? "text-amber-700" : "text-emerald-700"
                    }`}
                  >
                    ± {gps.accuracy_m.toFixed(1)} m
                  </div>
                </div>
              </div>
            ) : (
              <div className="text-xs text-slate-500 py-2">
                {gpsLoading ? t("survey.gpsLocating") : t("survey.gpsWaiting")}
              </div>
            )}

            {gps && gps.accuracy_m > 20 && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-xs text-amber-800 flex items-start gap-2">
                <AlertTriangle size={15} className="shrink-0 mt-0.5" />
                <span>{t("survey.gpsAccuracyWarning")}</span>
              </div>
            )}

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

            <div
              ref={mapContainerRef}
              className="w-full h-56 rounded-xl overflow-hidden border border-slate-200 bg-slate-100"
            />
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
                            {item.status === "uploading" && (
                              <span className="inline-flex items-center gap-1 text-[11px] text-blue-600 font-medium">
                                <Loader2 size={12} className="animate-spin" />
                                {t("survey.uploading")}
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
                disabled={submitting || !pdpaConsent || !gps}
                className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white text-sm font-bold transition-colors flex items-center justify-center gap-2"
              >
                {submitting && <Loader2 size={16} className="animate-spin" />}
                {t("survey.submitButton")}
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

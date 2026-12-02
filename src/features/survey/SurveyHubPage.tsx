import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import * as turf from "@turf/turf";
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  Camera,
  ChevronRight,
  ClipboardList,
  Download,
  Globe,
  MapPin,
  Menu,
  Navigation,
  RefreshCw,
  Trash2,
} from "lucide-react";
import Swal from "sweetalert2";
import { useField } from "../../contexts/FieldContext";
import { useLanguage } from "../../contexts/LanguageContext";
import { useResponsive } from "../../hooks/useResponsive";
import DesktopMenuSidebar from "../layout/desktop/NavigationSidebar";
import MobileSidebar from "../layout/mobile/NavigationSidebar";
import { captureText } from "./captureStrings";
import { primaryCaptureButton } from "./SurveyGpsMeter";
import SurveyNewField from "./SurveyNewField";
import {
  SurveyRecord,
  deleteSurvey,
  exportSurveys,
  listSurveys,
} from "./surveyService";
import { serverDate } from "../../utils/serverDate";

const CONDITION_BADGE: Record<string, { bg: string; text: string }> = {
  favourable: { bg: "#dcfce7", text: "#15803d" },
  watch: { bg: "#fef9c3", text: "#a16207" },
  poor: { bg: "#ffedd5", text: "#c2410c" },
  failure: { bg: "#fee2e2", text: "#b91c1c" },
};

function formatAreaShort(
  areaM2: number,
  t: (k: string) => string
): string {
  const totalSqWa = areaM2 / 4;
  const rai = Math.floor(totalSqWa / 400);
  const remAfterRai = totalSqWa % 400;
  const ngan = Math.floor(remAfterRai / 100);
  const sqWa = Math.round(remAfterRai % 100);
  return `${rai} ${t("field.rai")} ${ngan} ${t("field.ngan")} ${sqWa} ${t(
    "field.sqWaShort"
  )}`;
}

function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(2)} km`;
}

export default function SurveyHubPage() {
  const navigate = useNavigate();
  const { fields, refreshFields, deleteField, isLoading: fieldsLoading } = useField();
  const { t, language, toggleLanguage } = useLanguage();
  const { isDesktop } = useResponsive();

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [capturingField, setCapturingField] = useState(false);

  const [userPos, setUserPos] = useState<{ lat: number; lng: number } | null>(
    null
  );
  const [gpsLoading, setGpsLoading] = useState(false);

  const [surveys, setSurveys] = useState<SurveyRecord[]>([]);
  const [surveysLoading, setSurveysLoading] = useState(false);
  const [surveysError, setSurveysError] = useState<string | null>(null);

  const [filterFieldId, setFilterFieldId] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [exporting, setExporting] = useState<"csv" | "geojson" | null>(null);

  const requestGps = () => {
    if (!("geolocation" in navigator)) {
      setUserPos(null);
      return;
    }
    setGpsLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserPos({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        });
        setGpsLoading(false);
      },
      () => {
        setUserPos(null);
        setGpsLoading(false);
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 }
    );
  };

  useEffect(() => {
    refreshFields();
    requestGps();
  }, []);

  const loadSurveys = async (opts?: {
    fieldId?: string;
    from?: string;
    to?: string;
  }) => {
    const fId = opts?.fieldId !== undefined ? opts.fieldId : filterFieldId;
    const fDate = opts?.from !== undefined ? opts.from : fromDate;
    const tDate = opts?.to !== undefined ? opts.to : toDate;
    try {
      setSurveysLoading(true);
      setSurveysError(null);
      const rows = await listSurveys({
        fieldId: fId || undefined,
        from: fDate ? `${fDate}T00:00:00` : undefined,
        to: tDate ? `${tDate}T23:59:59` : undefined,
      });
      setSurveys(rows);
    } catch (err: any) {
      setSurveysError(err?.response?.data?.detail || t("survey.loadFailed"));
    } finally {
      setSurveysLoading(false);
    }
  };

  useEffect(() => {
    loadSurveys();
  }, [filterFieldId, fromDate, toDate]);

  const confirmDelete = (title: string, text: string) =>
    Swal.fire({
      title,
      text,
      icon: "warning",
      showCancelButton: true,
      confirmButtonColor: "#dc2626",
      cancelButtonColor: "#64748b",
      confirmButtonText: t("survey.deleteConfirmButton"),
      cancelButtonText: t("survey.cancel"),
      reverseButtons: true,
      focusCancel: true,
    }).then((r) => r.isConfirmed);

  const notify = (ok: boolean, text: string) =>
    Swal.fire({ toast: true, position: "top", icon: ok ? "success" : "error", title: text, showConfirmButton: false, timer: ok ? 2000 : 3500 });

  const handleDeleteField = async (fieldId: string, name: string) => {
    if (!(await confirmDelete(t("survey.deleteFieldTitle"), t("survey.deleteFieldConfirm").replace("{name}", name)))) return;
    try {
      await deleteField(fieldId);
      setSurveys((prev) => prev.filter((s) => s.field_id !== fieldId));
      if (filterFieldId === fieldId) setFilterFieldId("");
      notify(true, t("survey.fieldDeleted"));
    } catch (err: any) {
      notify(false, err?.message || t("survey.deleteFailed"));
    }
  };

  const handleDeleteSurvey = async (survey: SurveyRecord, label: string) => {
    if (!(await confirmDelete(t("survey.deleteSurveyTitle"), t("survey.deleteSurveyConfirm").replace("{name}", label)))) return;
    try {
      await deleteSurvey(survey.id);
      setSurveys((prev) => prev.filter((s) => s.id !== survey.id));
      notify(true, t("survey.surveyDeleted"));
    } catch (err: any) {
      notify(false, err?.response?.data?.detail || t("survey.deleteFailed"));
    }
  };

  const sortedFields = useMemo(() => {
    const enriched = fields.map((field) => {
      let distanceM: number | null = null;
      if (
        userPos &&
        typeof field.centroid_lng === "number" &&
        typeof field.centroid_lat === "number"
      ) {
        try {
          distanceM = turf.distance(
            turf.point([userPos.lng, userPos.lat]),
            turf.point([field.centroid_lng, field.centroid_lat]),
            { units: "meters" }
          );
        } catch {
          distanceM = null;
        }
      }
      return { field, distanceM };
    });

    if (userPos) {
      return enriched.sort((a, b) => {
        if (a.distanceM === null && b.distanceM === null) {
          return (a.field.name || "").localeCompare(b.field.name || "");
        }
        if (a.distanceM === null) return 1;
        if (b.distanceM === null) return -1;
        return a.distanceM - b.distanceM;
      });
    }

    return enriched.sort((a, b) =>
      (a.field.name || "").localeCompare(b.field.name || "")
    );
  }, [fields, userPos]);

  const fieldNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    fields.forEach((f) => {
      map[f.id] = f.name;
    });
    surveys.forEach((s) => {
      if (s.field_name && !map[s.field_id]) {
        map[s.field_id] = s.field_name;
      }
    });
    return map;
  }, [fields, surveys]);

  const handleExport = async (format: "csv" | "geojson") => {
    try {
      setExporting(format);
      await exportSurveys({ format });
    } catch (err: any) {
      setSurveysError(err?.response?.data?.detail || t("survey.exportFailed"));
    } finally {
      setExporting(null);
    }
  };

  const handleSidebarNavigate = (page: "health" | "survey" | "projects" | "about") => {
    if (page === "projects") {
      navigate("/Grovi-cropmonitoring/projects");
      return;
    }
    if (page === "survey") {
      setSidebarOpen(false);
      return;
    }
    navigate("/Grovi-cropmonitoring", { state: { page } });
  };

  return (
    <div className="h-[100dvh] md:h-auto md:min-h-screen overflow-y-auto bg-slate-50 text-slate-900 pb-12">
      {isDesktop ? (
        <DesktopMenuSidebar
          isOpen={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          activeItem="survey"
          onNavigate={handleSidebarNavigate}
        />
      ) : (
        <MobileSidebar
          isOpen={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          activeItem="survey"
          onNavigate={handleSidebarNavigate}
        />
      )}

      {/* Top Navigation */}
      <div role="banner" className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-slate-200 px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label={t("header.toggleMenu")}
              title={t("header.toggleMenu")}
              className="w-9 h-9 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center shrink-0"
            >
              <Menu size={18} />
            </button>
            <button
              type="button"
              onClick={() => navigate("/Grovi-cropmonitoring")}
              aria-label={t("action.back")}
              className="w-9 h-9 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center shrink-0"
            >
              <ArrowLeft size={18} />
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                <ClipboardList size={18} />
              </div>
              <h1 className="text-base sm:text-lg font-bold text-slate-900 truncate">
                {t("survey.hubTitle")}
              </h1>
            </div>
          </div>

          <button
            type="button"
            onClick={toggleLanguage}
            title={t("header.switchLanguage")}
            aria-label={t("header.switchLanguage")}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 shrink-0"
          >
            <Globe size={14} />
            {language}
          </button>
        </div>
      </div>

      {capturingField ? (
        <SurveyNewField center={[userPos?.lng ?? 100.5231, userPos?.lat ?? 13.7465]}
          onCancel={() => setCapturingField(false)} />
      ) : <main className="max-w-7xl mx-auto px-4 pt-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Section 1: Start Survey (Field Picker) */}
        <section className="lg:col-span-5 space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Navigation className="text-emerald-600" size={18} />
                <h2 className="text-sm font-bold text-slate-800">
                  {t("survey.startSection")}
                </h2>
              </div>
              <button
                type="button"
                onClick={requestGps}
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

            <button type="button" onClick={() => setCapturingField(true)} className={primaryCaptureButton}>
              {captureText(language)("newField")}
            </button>
            <div className="text-xs text-slate-500 flex items-center gap-1.5">
              <MapPin size={13} className="shrink-0 text-slate-400" />
              <span>
                {userPos
                  ? t("survey.sortedByNearest")
                  : t("survey.sortedByName")}
              </span>
            </div>

            {fieldsLoading ? (
              <div className="text-xs text-slate-500 py-6 text-center">
                {t("loading.message")}
              </div>
            ) : sortedFields.length === 0 ? (
              <div className="text-xs text-slate-500 py-6 text-center bg-slate-50 rounded-xl border border-dashed border-slate-200">
                {t("survey.noFieldsYet")}
              </div>
            ) : (
              <div className="space-y-2 max-h-[520px] overflow-y-auto pr-0.5">
                {sortedFields.map(({ field, distanceM }) => (
                  <div key={field.id} className="flex items-stretch gap-1.5" data-testid="hub-field">
                  <button
                    type="button"
                    onClick={() =>
                      navigate(`/Grovi-cropmonitoring/survey/${field.id}`, {
                        state: { from: "/Grovi-cropmonitoring/survey" },
                      })
                    }
                    className="flex-1 min-w-0 text-left rounded-xl border border-slate-200 hover:border-emerald-400 hover:bg-emerald-50/40 p-3 transition-colors flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-sm font-bold text-slate-800 truncate">
                        {field.name}
                      </div>
                      <div className="text-xs text-slate-500 truncate">
                        {field.crop_type || "-"} ·{" "}
                        {formatAreaShort(field.area_m2 || 0, t)}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {distanceM !== null && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-semibold">
                          {formatDistance(distanceM)}
                        </span>
                      )}
                      <ChevronRight size={16} className="text-slate-400" />
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteField(field.id, field.name)}
                    className="shrink-0 w-11 rounded-xl border border-slate-200 text-slate-400 hover:text-red-600 hover:border-red-300 hover:bg-red-50 flex items-center justify-center transition-colors"
                    aria-label={`${t("survey.deleteFieldTitle")} ${field.name}`}
                    title={t("survey.deleteFieldTitle")}
                    data-testid="hub-delete-field"
                  >
                    <Trash2 size={17} />
                  </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Section 3: Export All */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Download className="text-slate-700" size={17} />
              <h2 className="text-sm font-bold text-slate-800">
                {t("survey.exportAllSection")}
              </h2>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleExport("csv")}
                disabled={exporting !== null}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 disabled:opacity-50"
              >
                <Download size={14} />
                {exporting === "csv" ? "..." : t("survey.exportCsv")}
              </button>
              <button
                type="button"
                onClick={() => handleExport("geojson")}
                disabled={exporting !== null}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 disabled:opacity-50"
              >
                <Download size={14} />
                {exporting === "geojson" ? "..." : t("survey.exportGeojson")}
              </button>
            </div>
          </div>
        </section>

        {/* Section 2: My Survey History Across Fields */}
        <section className="lg:col-span-7">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calendar className="text-emerald-600" size={18} />
                <h2 className="text-sm font-bold text-slate-800">
                  {t("survey.myHistorySection")} ({surveys.length})
                </h2>
              </div>
              {(filterFieldId || fromDate || toDate) && (
                <button
                  type="button"
                  onClick={() => {
                    setFilterFieldId("");
                    setFromDate("");
                    setToDate("");
                  }}
                  className="text-xs font-semibold text-emerald-700 hover:underline"
                >
                  {t("survey.clearFilters")}
                </button>
              )}
            </div>

            {/* Filters */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {t("field.select")}
                </label>
                <select
                  value={filterFieldId}
                  onChange={(e) => setFilterFieldId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  <option value="">{t("survey.allFields")}</option>
                  {Object.entries(fieldNameMap).map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="min-w-0">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {t("survey.fromDate")}
                </label>
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="survey-date-input block w-full min-w-0 max-w-full box-border appearance-none rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs min-h-[38px] text-left"
                />
              </div>
              <div className="min-w-0">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {t("survey.toDate")}
                </label>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="survey-date-input block w-full min-w-0 max-w-full box-border appearance-none rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs min-h-[38px] text-left"
                />
              </div>
            </div>

            {surveysError && (
              <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700">
                {surveysError}
              </div>
            )}

            {surveysLoading ? (
              <div className="text-xs text-slate-500 py-8 text-center">
                {t("loading.message")}
              </div>
            ) : surveys.length === 0 ? (
              <div className="text-xs text-slate-500 py-8 text-center bg-slate-50 rounded-xl border border-dashed border-slate-200">
                {t("survey.noSurveysAll")}
              </div>
            ) : (
              <div className="space-y-2.5">
                {surveys.map((survey) => {
                  const cond = CONDITION_BADGE[survey.crop_condition] || {
                    bg: "#f3f4f6",
                    text: "#374151",
                  };
                  const ndvi = survey.nearest_vi_values?.NDVI;
                  const photoCount =
                    typeof survey.photo_count === "number"
                      ? survey.photo_count
                      : survey.photos?.length || 0;
                  const fieldLabel =
                    survey.field_name ||
                    fieldNameMap[survey.field_id] ||
                    survey.field_id;
                  const dateStr = serverDate(survey.observed_at).toLocaleString(
                    language === "TH" ? "th-TH" : "en-GB",
                    { dateStyle: "short", timeStyle: "short" }
                  );

                  return (
                    <div key={survey.id} className="flex items-stretch gap-1.5" data-testid="hub-survey">
                    <button
                      type="button"
                      onClick={() =>
                        navigate(
                          `/Grovi-cropmonitoring/field/${survey.field_id}#survey-history`
                        )
                      }
                      className="flex-1 min-w-0 text-left rounded-xl border border-slate-200 hover:border-emerald-400 bg-slate-50/70 hover:bg-emerald-50/30 p-3 transition-colors space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-slate-800 truncate">
                            {fieldLabel}
                          </div>
                          <div className="text-xs text-slate-500">
                            {dateStr} · {t(`survey.stage.${survey.growth_stage}`)}
                            {survey.severity_score
                              ? ` · ${t("survey.severityShort")} ${survey.severity_score}/5`
                              : ""}
                          </div>
                        </div>
                        <span
                          className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold shrink-0"
                          style={{ background: cond.bg, color: cond.text }}
                        >
                          {t(`survey.condition.${survey.crop_condition}`)}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-medium ${
                            survey.is_within_field
                              ? "bg-emerald-100 text-emerald-700"
                              : "bg-amber-100 text-amber-800"
                          }`}
                        >
                          <MapPin size={10} />
                          {survey.is_within_field
                            ? t("survey.insideField")
                            : `${t("survey.outsideField")} (${survey.distance_to_field_m.toFixed(0)} m)`}
                        </span>

                        {survey.gps_warning && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-100 text-red-700 font-medium">
                            <AlertTriangle size={10} />±
                            {survey.gps_accuracy_m.toFixed(0)}m
                          </span>
                        )}

                        <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 font-medium">
                          NDVI:{" "}
                          {typeof ndvi === "number" ? ndvi.toFixed(3) : "-"}
                        </span>

                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-200/70 text-slate-700 font-medium">
                          <Camera size={10} />
                          {photoCount} {t("survey.photosUnit")}
                        </span>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSurvey(survey, `${fieldLabel} · ${dateStr}`)}
                      className="shrink-0 w-11 rounded-xl border border-slate-200 text-slate-400 hover:text-red-600 hover:border-red-300 hover:bg-red-50 flex items-center justify-center transition-colors"
                      aria-label={t("survey.deleteSurveyTitle")}
                      title={t("survey.deleteSurveyTitle")}
                      data-testid="hub-delete-survey"
                    >
                      <Trash2 size={17} />
                    </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </main>}
    </div>
  );
}

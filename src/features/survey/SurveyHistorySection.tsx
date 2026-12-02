import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  ClipboardCheck,
  Download,
  MapPin,
  AlertTriangle,
  Trash2,
  Plus,
  Image as ImageIcon,
} from "lucide-react";
import { useLanguage } from "../../contexts/LanguageContext";
import {
  SurveyRecord,
  deleteSurvey,
  exportFieldSurveys,
  listFieldSurveys,
} from "./surveyService";
import { getImageUrl } from "../../config/api";
import { serverDate } from "../../utils/serverDate";

interface SurveyHistorySectionProps {
  fieldId: string;
  compact?: boolean;
}

const CONDITION_BADGE: Record<string, { bg: string; text: string }> = {
  favourable: { bg: "#dcfce7", text: "#15803d" },
  watch: { bg: "#fef9c3", text: "#a16207" },
  poor: { bg: "#ffedd5", text: "#c2410c" },
  failure: { bg: "#fee2e2", text: "#b91c1c" },
};

export default function SurveyHistorySection({
  fieldId,
  compact = false,
}: SurveyHistorySectionProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const sectionRef = useRef<HTMLDivElement>(null);
  const { t, language } = useLanguage();
  const [surveys, setSurveys] = useState<SurveyRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState<"csv" | "geojson" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadSurveys = async () => {
    try {
      setLoading(true);
      setError(null);
      const rows = await listFieldSurveys(fieldId);
      setSurveys(rows);
    } catch (err: any) {
      setError(err?.response?.data?.detail || t("survey.loadFailed"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (fieldId) {
      loadSurveys();
    }
  }, [fieldId]);

  useEffect(() => {
    if (location.hash !== "#survey-history") return;
    const el = sectionRef.current;
    if (!el) return;

    const scrollPanelToHistory = () => {
      let parent: HTMLElement | null = el.parentElement;
      while (parent) {
        const style = window.getComputedStyle(parent);
        const overflowY = style.overflowY;
        if (
          (overflowY === "auto" || overflowY === "scroll") &&
          parent.scrollHeight > parent.clientHeight
        ) {
          const parentRect = parent.getBoundingClientRect();
          const elRect = el.getBoundingClientRect();
          parent.scrollTop += elRect.top - parentRect.top;
          return;
        }
        parent = parent.parentElement;
      }
      el.scrollIntoView({ behavior: "auto", block: "start" });
    };

    const raf = window.requestAnimationFrame(scrollPanelToHistory);
    const timer = window.setTimeout(scrollPanelToHistory, 120);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [location.hash, fieldId, loading]);

  const handleExport = async (format: "csv" | "geojson") => {
    try {
      setExporting(format);
      await exportFieldSurveys(fieldId, format);
    } catch (err: any) {
      setError(err?.response?.data?.detail || t("survey.exportFailed"));
    } finally {
      setExporting(null);
    }
  };

  const handleDelete = async (surveyId: string) => {
    if (!window.confirm(t("survey.confirmDelete"))) return;
    try {
      await deleteSurvey(surveyId);
      setSurveys((prev) => prev.filter((item) => item.id !== surveyId));
    } catch (err: any) {
      setError(err?.response?.data?.detail || t("survey.deleteFailed"));
    }
  };

  return (
    <div
      id="survey-history"
      ref={sectionRef}
      className="bg-white rounded-2xl border border-gray-200 shadow-sm mt-3"
      style={{ padding: compact ? "12px" : "16px" }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center">
            <ClipboardCheck size={15} />
          </div>
          <h3 className="text-sm font-bold text-gray-800">
            {t("survey.historyTitle")}
          </h3>
        </div>
        <button
          type="button"
          onClick={() => navigate(`/Grovi-cropmonitoring/survey/${fieldId}`, { state: { from: `/Grovi-cropmonitoring/field/${fieldId}` } })}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors"
        >
          <Plus size={13} />
          {t("survey.newSurvey")}
        </button>
      </div>

      {/* Export Buttons */}
      <div className="flex items-center gap-2 mb-3">
        <button
          type="button"
          onClick={() => handleExport("csv")}
          disabled={exporting !== null}
          className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-gray-200 bg-gray-50 hover:bg-gray-100 text-xs font-medium text-gray-700 disabled:opacity-50"
        >
          <Download size={13} />
          {exporting === "csv" ? "..." : t("survey.exportCsv")}
        </button>
        <button
          type="button"
          onClick={() => handleExport("geojson")}
          disabled={exporting !== null}
          className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-gray-200 bg-gray-50 hover:bg-gray-100 text-xs font-medium text-gray-700 disabled:opacity-50"
        >
          <Download size={13} />
          {exporting === "geojson" ? "..." : t("survey.exportGeojson")}
        </button>
      </div>

      {error && (
        <div className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-2.5 py-2 mb-2">
          {error}
        </div>
      )}

      {loading ? (
        <div className="text-xs text-gray-500 py-4 text-center">
          {t("loading.message")}
        </div>
      ) : surveys.length === 0 ? (
        <div className="text-xs text-gray-500 py-4 text-center bg-gray-50 rounded-xl border border-dashed border-gray-200">
          {t("survey.noSurveys")}
        </div>
      ) : (
        <div className="space-y-2.5">
          {surveys.map((survey) => {
            const cond = CONDITION_BADGE[survey.crop_condition] || {
              bg: "#f3f4f6",
              text: "#374151",
            };
            const ndvi = survey.nearest_vi_values?.NDVI;
            const dateStr = serverDate(survey.observed_at).toLocaleString(
              language === "TH" ? "th-TH" : "en-GB",
              { dateStyle: "short", timeStyle: "short" }
            );
            return (
              <div
                key={survey.id}
                className="rounded-xl border border-gray-100 bg-gray-50/70 p-2.5 space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-gray-800">
                      {dateStr}
                    </div>
                    <div className="text-[11px] text-gray-500">
                      {t(`survey.stage.${survey.growth_stage}`)}
                      {survey.severity_score
                        ? ` · ${t("survey.severityShort")} ${survey.severity_score}/5`
                        : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className="px-2 py-0.5 rounded-full text-[11px] font-semibold"
                      style={{ background: cond.bg, color: cond.text }}
                    >
                      {t(`survey.condition.${survey.crop_condition}`)}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleDelete(survey.id)}
                      className="p-1 rounded-md text-gray-400 hover:text-red-600 hover:bg-red-50"
                      title={t("action.delete")}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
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
                      <AlertTriangle size={10} />
                      ±{survey.gps_accuracy_m.toFixed(0)}m
                    </span>
                  )}

                  <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 font-medium">
                    NDVI: {typeof ndvi === "number" ? ndvi.toFixed(3) : "-"}
                  </span>
                </div>

                {survey.photos && survey.photos.length > 0 && (
                  <div className="flex items-center gap-1.5 pt-1 overflow-x-auto">
                    {survey.photos.map((photo) => {
                      const src = photo.view_url
                        ? getImageUrl(photo.view_url)
                        : null;
                      return src ? (
                        <a
                          key={photo.id}
                          href={src}
                          target="_blank"
                          rel="noreferrer"
                          className="shrink-0 w-12 h-12 rounded-lg overflow-hidden border border-gray-200 bg-white block"
                          title={photo.photo_category}
                        >
                          <img
                            src={src}
                            alt={photo.caption || photo.photo_category}
                            className="w-full h-full object-cover"
                            loading="lazy"
                          />
                        </a>
                      ) : (
                        <div
                          key={photo.id}
                          className="shrink-0 w-12 h-12 rounded-lg border border-gray-200 bg-gray-100 flex items-center justify-center text-gray-400"
                        >
                          <ImageIcon size={14} />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

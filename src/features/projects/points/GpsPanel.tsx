import { useEffect } from "react";
import { Crosshair, RotateCcw } from "lucide-react";
import { useSurveyGps } from "../../survey/useSurveyGps";
import { btn, cx, Spinner } from "../components/ui";
import { useT } from "../strings";

export interface GpsFix {
  lat: number;
  lng: number;
  accuracy_m: number;
}

function tone(acc: number) {
  if (acc <= 5) return { bar: "bg-emerald-500", text: "text-emerald-800", bg: "bg-emerald-50 border-emerald-200" };
  if (acc <= 15) return { bar: "bg-amber-500", text: "text-amber-900", bg: "bg-amber-50 border-amber-200" };
  return { bar: "bg-rose-500", text: "text-rose-900", bg: "bg-rose-50 border-rose-200" };
}

/** Live GPS (watchPosition via the survey hook) with accuracy and a "use this fix" action. */
export function GpsPanel({
  onUse, onFix, compact,
}: { onUse: (fix: GpsFix) => void; onFix?: (fix: GpsFix | null) => void; compact?: boolean }) {
  const { t } = useT();
  const gps = useSurveyGps(true);
  const fix = gps.live ?? gps.position;
  useEffect(() => {
    onFix?.(fix ? { lat: fix.lat, lng: fix.lng, accuracy_m: fix.accuracy_m } : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fix?.lat, fix?.lng, fix?.accuracy_m]);

  if (gps.error) {
    return (
      <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900 flex items-center gap-2" role="alert">
        <span className="flex-1">{gps.error === "denied" ? t("gpsDenied") : t("gpsUnavailable")}</span>
        <button type="button" className={btn.small} onClick={gps.retry}>
          <RotateCcw size={14} /> {t("retry")}
        </button>
      </div>
    );
  }
  if (!fix) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700 flex items-center gap-2" role="status" aria-live="polite">
        <Spinner size={16} /> {t("gpsWaiting")}
      </div>
    );
  }
  const acc = Math.round(fix.accuracy_m);
  const c = tone(fix.accuracy_m);
  return (
    <div className={cx("rounded-xl border p-3 space-y-2", c.bg)}>
      <div className="flex items-center gap-2" aria-live="polite">
        <Crosshair size={18} className={c.text} aria-hidden />
        <span className={cx("font-bold text-base", c.text)}>{t("gpsAccuracy", { n: acc })}</span>
        {!compact && (
          <span className="ml-auto font-mono text-xs text-slate-600">
            {fix.lat.toFixed(6)}, {fix.lng.toFixed(6)}
          </span>
        )}
      </div>
      {fix.accuracy_m > 15 && <p className="text-xs text-slate-700">{t("gpsPoor")}</p>}
      <button
        type="button"
        className={cx(btn.primary, "w-full")}
        onClick={() => onUse({ lat: fix.lat, lng: fix.lng, accuracy_m: fix.accuracy_m })}
      >
        {t("useGpsFix", { n: acc })}
      </button>
    </div>
  );
}

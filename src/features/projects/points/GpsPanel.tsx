import { useEffect, useMemo, useState } from "react";
import { Crosshair, RotateCcw } from "lucide-react";
import { useSurveyGps } from "../../survey/useSurveyGps";
import { averagePoint, median } from "../../survey/gpsMath";
import type { Fix } from "../../survey/captureTypes";
import { btn, cx, Spinner } from "../components/ui";
import { useT } from "../strings";

export interface GpsFix {
  lat: number;
  lng: number;
  accuracy_m: number;
  /** Fixes averaged into this position (absent or 1 = a single fix). */
  samples?: number;
}

/** Averaging window: the last 30 s of fixes taken since the user last (re)started averaging. */
const WINDOW_MS = 30_000;
/** Fixes worse than this are not averaged in (they only drag the mean around). */
const MAX_SAMPLE_ACCURACY_M = 20;
/** Fewest fixes worth averaging, and the count at which the average is considered settled. */
const MIN_SAMPLES = 3;
const TARGET_SAMPLES = 10;

function tone(acc: number) {
  if (acc <= 5) return { text: "text-emerald-800", bg: "bg-emerald-50 border-emerald-200", bar: "bg-emerald-500" };
  if (acc <= 15) return { text: "text-amber-900", bg: "bg-amber-50 border-amber-200", bar: "bg-amber-500" };
  return { text: "text-rose-900", bg: "bg-rose-50 border-rose-200", bar: "bg-rose-500" };
}

/**
 * Accuracy-weighted, outlier-trimmed mean of the window (same maths as the field-survey capture).
 * The reported accuracy is the median of the phones' own estimates: averaging steadies random
 * jitter but cannot remove a constant bias (multipath under trees, next to walls).
 */
export function averageFixes(samples: Fix[]): GpsFix | null {
  if (samples.length < MIN_SAMPLES) return null;
  const avg = averagePoint(samples, WINDOW_MS);
  return { lat: avg.lat, lng: avg.lng, accuracy_m: median(samples.map((s) => s.accuracy_m)), samples: avg.samples_n };
}

/**
 * Live GPS (watchPosition via the survey hook). Collects fixes while the user stands still and
 * offers the averaged position; a single current fix is still available as a fallback.
 */
export function GpsPanel({
  onUse, onFix, compact, primaryCls = btn.primary,
}: {
  onUse: (fix: GpsFix) => void; onFix?: (fix: GpsFix | null) => void; compact?: boolean;
  /** Classes of the "use the averaged position" button (the map's report job passes its orange). */
  primaryCls?: string;
}) {
  const { t } = useT();
  const gps = useSurveyGps(true);
  const fix = gps.live ?? gps.position;
  const [since, setSince] = useState(() => Date.now());

  const samples = useMemo(
    () => gps.recent.filter((s) => s.timestamp >= Math.max(since, gps.now - WINDOW_MS) && s.accuracy_m <= MAX_SAMPLE_ACCURACY_M),
    [gps.recent, gps.now, since],
  );
  const averaged = useMemo(() => averageFixes(samples), [samples]);
  const shown = averaged ?? (fix ? { lat: fix.lat, lng: fix.lng, accuracy_m: fix.accuracy_m } : null);

  useEffect(() => {
    onFix?.(shown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown?.lat, shown?.lng, shown?.accuracy_m]);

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
  const n = Math.min(samples.length, TARGET_SAMPLES);
  const settled = samples.length >= TARGET_SAMPLES;
  return (
    <div className={cx("rounded-xl border p-3 space-y-2", c.bg)} data-gps-samples={samples.length}>
      <div className="flex items-center gap-2" aria-live="polite">
        <Crosshair size={18} className={c.text} aria-hidden />
        <span className={cx("font-bold text-base", c.text)}>{t("gpsAccuracy", { n: acc })}</span>
        {!compact && shown && (
          <span className="ml-auto font-mono text-xs text-slate-600">
            {shown.lat.toFixed(6)}, {shown.lng.toFixed(6)}
          </span>
        )}
      </div>
      {fix.accuracy_m > 15 && <p className="text-xs text-slate-700">{t("gpsPoor")}</p>}

      <div className="space-y-1">
        <div className="flex items-center gap-2 text-xs text-slate-700">
          <span className="flex-1">{settled ? t("gpsAvgSettled", { n: samples.length }) : t("gpsAvgCollecting", { n, total: TARGET_SAMPLES })}</span>
          {samples.length > 0 && (
            <button type="button" className="font-semibold text-slate-600 underline underline-offset-2 min-h-8 px-1" onClick={() => setSince(Date.now())}>
              {t("gpsAvgRestart")}
            </button>
          )}
        </div>
        <div className="h-1.5 rounded-full bg-white/80 overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={TARGET_SAMPLES} aria-valuenow={n}>
          <div className={cx("h-full transition-[width] duration-300", c.bar)} style={{ width: `${(n / TARGET_SAMPLES) * 100}%` }} />
        </div>
      </div>

      {averaged ? (
        <>
          <button type="button" className={cx(primaryCls, "w-full")} onClick={() => onUse(averaged)}>
            {t("useGpsAvg", { k: averaged.samples ?? samples.length, n: Math.round(averaged.accuracy_m) })}
          </button>
          {!settled && (
            <button
              type="button"
              className="w-full text-xs font-semibold text-slate-600 underline underline-offset-2 min-h-8"
              onClick={() => onUse({ lat: fix.lat, lng: fix.lng, accuracy_m: fix.accuracy_m, samples: 1 })}
            >
              {t("useGpsFixNow", { n: acc })}
            </button>
          )}
        </>
      ) : (
        <button
          type="button"
          className={cx(btn.secondary, "w-full")}
          onClick={() => onUse({ lat: fix.lat, lng: fix.lng, accuracy_m: fix.accuracy_m, samples: 1 })}
        >
          {t("useGpsFix", { n: acc })}
        </button>
      )}
    </div>
  );
}

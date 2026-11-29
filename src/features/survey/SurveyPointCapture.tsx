import { useEffect, useState } from "react";
import { captureConfig as config } from "./gpsConfig";
import { averagePoint, fresh, singlePoint } from "./gpsMath";
import type { CapturedPoint } from "./captureTypes";
import type { CaptureText } from "./captureStrings";
import type { SurveyGps } from "./useSurveyGps";
import { captureButton, primaryCaptureButton } from "./SurveyGpsMeter";

export default function SurveyPointCapture({ gps, point, onCapture, text, disabled }: {
  gps: SurveyGps;
  point: CapturedPoint | null;
  onCapture: (point: CapturedPoint) => void;
  text: CaptureText;
  disabled: boolean;
}) {
  const [reason, setReason] = useState("");
  const [showOverride, setShowOverride] = useState(false);
  useEffect(() => {
    setReason("");
    setShowOverride(false);
  }, [gps.startedAt]);

  const { windowMs, earliestMs, targetSamples, earlySamples, earlyExcellent } = config.point;
  const windowSamples = gps.recent.filter((fix) => fix.timestamp >= gps.startedAt &&
    fix.timestamp <= gps.startedAt + windowMs && fix.accuracy_m <= config.accuracy.usable);
  const freshSamples = gps.recent.filter((fix) =>
    fresh(fix, gps.now) && fix.accuracy_m <= config.accuracy.usable);
  const best = freshSamples.reduce<typeof gps.live>(
    (bestFix, fix) => !bestFix || fix.accuracy_m <= bestFix.accuracy_m ? fix : bestFix, null,
  );
  const complete = gps.elapsedMs >= windowMs;
  const consecutiveExcellent = gps.recent.slice(-earlyExcellent).filter((fix) =>
    fix.timestamp >= gps.startedAt &&
    fix.accuracy_m <= config.accuracy.excellent).length === earlyExcellent;
  const canAverageEarly = gps.elapsedMs >= earliestMs && windowSamples.length >= earlySamples &&
    consecutiveExcellent && Boolean(gps.live);

  useEffect(() => {
    if (point || disabled || gps.error) return;
    if (complete ? windowSamples.length < targetSamples : !canAverageEarly) return;
    const candidate = averagePoint(windowSamples, Math.min(windowMs, gps.elapsedMs));
    const enoughInliers = candidate.samples_n >= (complete ? targetSamples : earlySamples);
    if (enoughInliers) onCapture(candidate);
  }, [point, disabled, gps.error, gps.now, gps.recent, canAverageEarly, complete, onCapture]);

  if (point) {
    return (
      <div className="space-y-1 rounded-xl bg-slate-50 p-3 text-xs" data-point-method={point.method}>
        <p className="font-semibold">{text(point.method === "averaged" ? "averaged" : point.method === "single_best" ? "single" : "lowPoint")}</p>
        <p className="font-mono">{point.lat.toFixed(6)}, {point.lng.toFixed(6)}</p>
        <dl className="grid grid-cols-[1fr_auto] gap-x-2 gap-y-0.5">
          <dt>{text("samples")}</dt><dd>{point.samples_n}</dd>
          <dt>{text("window")}</dt><dd>{point.window_s.toFixed(1)} s</dd>
          <dt>{text("scatter")}</dt><dd>{point.scatter_m.toFixed(2)} {text("unitM")}</dd>
          <dt>{text("best")}</dt><dd>{point.best_accuracy_m.toFixed(1)} {text("unitM")}</dd>
        </dl>
        {point.override_reason && <p>{text("reason")}: {point.override_reason}</p>}
      </div>
    );
  }

  const lowFix = gps.live && gps.live.accuracy_m > config.accuracy.poor &&
    gps.elapsedMs >= config.wait.choicesMs ? gps.live : null;
  const useSingle = (isOverride: boolean) => {
    const fix = isOverride ? lowFix : best;
    if (!fix || !fresh(fix, Date.now())) return;
    onCapture(singlePoint(fix, isOverride ? gps.elapsedMs : windowMs, isOverride ? reason.trim() : undefined));
  };
  return (
    <div className="space-y-2 text-xs text-slate-700">
      <p>{text(complete ? "tooFew" : "averaging")} ({windowSamples.length}/{targetSamples})</p>
      {complete && best && (
        <button type="button" className={captureButton} disabled={disabled} onClick={() => useSingle(false)}>
          {text("useBest")} · {text("single")}
        </button>
      )}
      {lowFix && !showOverride && (
        <button type="button" className={captureButton} disabled={disabled} onClick={() => setShowOverride(true)}>
          {text("lowPoint")}
        </button>
      )}
      {showOverride && (
        <div className="space-y-2">
          <label className="block">
            {text("reason")}
            <textarea className="mt-1 block w-full rounded-md border border-slate-300 p-2"
              value={reason} maxLength={config.maxOverrideReason} onChange={(event) => setReason(event.target.value)} />
          </label>
          <button type="button" className={primaryCaptureButton}
            disabled={disabled || !reason.trim() || !lowFix} onClick={() => useSingle(true)}>{text("lowPoint")}</button>
        </div>
      )}
    </div>
  );
}

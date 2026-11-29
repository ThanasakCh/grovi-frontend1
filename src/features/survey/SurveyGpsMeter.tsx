import { captureConfig as config } from "./gpsConfig";
import type { SurveyGps } from "./useSurveyGps";
import type { CaptureText } from "./captureStrings";

export const captureButton = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-40";
export const primaryCaptureButton = "rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-40";

const bands = [
  { name: "excellent", tip: "excellentTip", color: "border-emerald-300 bg-emerald-50 text-emerald-900", fill: "bg-emerald-700" },
  { name: "usable", tip: "usableTip", color: "border-sky-300 bg-sky-50 text-sky-900", fill: "bg-sky-700" },
  { name: "wait", tip: "waitTip", color: "border-amber-300 bg-amber-50 text-amber-900", fill: "bg-amber-600" },
  { name: "poor", tip: "poorTip", color: "border-rose-300 bg-rose-50 text-rose-900", fill: "bg-rose-700" },
] as const;

export function SurveyGpsReading({ gps, text, compact = false }: {
  gps: SurveyGps;
  text: CaptureText;
  compact?: boolean;
}) {
  const accuracy = gps.live?.accuracy_m ?? Infinity;
  const index = accuracy <= config.accuracy.excellent ? 0 :
    accuracy <= config.accuracy.usable ? 1 : accuracy <= config.accuracy.poor ? 2 : 3;
  const band = bands[index];
  return (
    <div data-accuracy-band={band.name}
      className={`shrink-0 rounded-xl border text-xs ${compact ? "space-y-1 px-3 py-2" : "space-y-2 p-3"} ${band.color}`}>
      <p className="font-semibold">
        {text("accuracy")}: {Number.isFinite(accuracy) ? `${accuracy.toFixed(1)} ${text("unitM")}` : "—"}
        {compact && <> · {text(band.name)}</>}
      </p>
      <div className="flex gap-1" aria-hidden="true">
        {bands.map(({ name }, step) => (
          <span key={name} className={`h-1.5 flex-1 rounded-full ${step === index ? band.fill : "bg-slate-300"}`} />
        ))}
      </div>
      {!compact && <p><strong>{text(band.name)}</strong> · {text(band.tip)}</p>}
    </div>
  );
}

export default function SurveyGpsMeter({ gps, text, t, onRetry, onDraw }: {
  gps: SurveyGps;
  text: CaptureText;
  t: (key: string) => string;
  onRetry: () => void;
  onDraw?: () => void;
}) {
  const accuracy = gps.live?.accuracy_m ?? Infinity;
  const afterTips = gps.elapsedMs >= config.wait.tipsMs;
  const afterChoices = gps.elapsedMs >= config.wait.choicesMs;
  return (
    <div className="space-y-2">
      <SurveyGpsReading gps={gps} text={text} />
      {gps.error && <p role="status" className="rounded-lg bg-rose-50 p-2 text-xs text-rose-900">{t(`survey.gpsError.${gps.error}`)}</p>}
      {gps.error && !afterChoices && <button type="button" className={captureButton} onClick={onRetry}>{text("retry")}</button>}
      {afterChoices ? (
        <>
          <p className="text-xs text-slate-700">{onDraw ? text("choices") : text("retry")}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={captureButton} onClick={onRetry}>{text("retry")}</button>
            {onDraw && <button type="button" className={captureButton} onClick={onDraw}>{text("useDraw")}</button>}
          </div>
        </>
      ) : afterTips ? (
        accuracy > config.accuracy.usable && <p className="text-xs text-slate-700">{text("longerWait")}</p>
      ) : <p className="text-xs text-slate-700">{text("initialWait")}</p>}
    </div>
  );
}

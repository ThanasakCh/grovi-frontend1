import { useId } from "react";
import { MapPin, Moon, Mountain, Route, Satellite, Sun, X } from "lucide-react";
import { btn, cx } from "../components/ui";
import { useT } from "../strings";
import type { BasemapPreference } from "./basemaps";

const choices = [
  { id: "satellite", label: "basemapSatellite", Icon: Satellite },
  { id: "satelliteLabels", label: "basemapSatelliteLabels", Icon: MapPin },
  { id: "streets", label: "basemapStreets", Icon: Route },
  { id: "light", label: "basemapLight", Icon: Sun },
  { id: "dark", label: "basemapDark", Icon: Moon },
  { id: "terrain", label: "basemapTerrain", Icon: Mountain },
] as const;

export default function BasemapPicker({ id, value, onChange, onClose }: {
  id: string;
  value: BasemapPreference;
  onChange: (value: BasemapPreference) => void;
  onClose: () => void;
}) {
  const { t } = useT();
  const group = useId();
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="w-72 max-w-full max-h-[max(7rem,calc(100dvh-15rem))] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-3 shadow-xl"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id={`${id}-title`} className="font-bold text-slate-900">{t("basemapTitle")}</h2>
        <button type="button" className={btn.icon} aria-label={t("close")} onClick={onClose}>
          <X size={18} />
        </button>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={value.enabled}
        onClick={() => onChange({ ...value, enabled: !value.enabled })}
        className="mb-3 flex min-h-11 w-full items-center justify-between gap-3 rounded-xl bg-slate-100 px-3 text-left text-sm font-semibold text-slate-800 hover:bg-slate-200 focus-visible:ring-2 focus-visible:ring-emerald-500"
      >
        {t("basemapShow")}
        <span aria-hidden className={cx("inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5", value.enabled ? "bg-emerald-700" : "bg-slate-500")}>
          <span className={cx("h-5 w-5 rounded-full bg-white shadow", value.enabled && "translate-x-5")} />
        </span>
      </button>
      <fieldset className="grid grid-cols-2 gap-1.5">
        <legend className="sr-only">{t("basemapChoose")}</legend>
        {choices.map(({ id: option, label, Icon }) => (
          <label
            key={option}
            className={cx(
              "flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1.5 text-xs font-semibold leading-tight focus-within:ring-2 focus-within:ring-emerald-500",
              value.id === option ? "border-emerald-600 bg-emerald-50 text-emerald-900" : "border-slate-200 text-slate-700 hover:bg-slate-100",
            )}
          >
            <input
              type="radio"
              className="sr-only"
              name={group}
              checked={value.id === option}
              onChange={() => onChange({ ...value, id: option })}
            />
            <Icon size={16} className="shrink-0" aria-hidden />
            <span>{t(label)}</span>
          </label>
        ))}
      </fieldset>
    </section>
  );
}

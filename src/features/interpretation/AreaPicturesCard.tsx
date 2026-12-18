import { X } from "lucide-react";
import type { AreaPictureSeason, AreaPictures, PictureSeason } from "./types";
import { fmtDateOnly, fmtYear, pctText, useIT, type IKey } from "./strings";
import { cx, Segmented } from "./ui";

const SEASONS: PictureSeason[] = ["early", "mid", "late"];

/** Why a season has no picture, in words (with the clear share when it was too cloudy). */
function seasonReason(s: AreaPictureSeason | undefined, t: (k: IKey, v?: Record<string, string | number>) => string): string {
  const r = s?.reason ?? "no_scene";
  if (r === "cloudy") return typeof s?.clear === "number" ? t("picReason_cloudy", { p: pctText(s.clear) }) : t("picReason_cloudyNoPct");
  return t(`picReason_${r}` as IKey);
}

/**
 * The card over the map while the season pictures are shown: which part of the year (3-way switch with the months;
 * a season without a picture stays in the switch, disabled, with its reason), the scene date, and the opacity.
 */
export default function AreaPicturesCard({
  pics,
  year,
  season,
  onSeason,
  opacity,
  onOpacity,
  onClose,
  className,
}: {
  pics: AreaPictures;
  year: number | null;
  season: PictureSeason | null;
  onSeason: (s: PictureSeason) => void;
  opacity: number;
  onOpacity: (v: number) => void;
  onClose: () => void;
  className?: string;
}) {
  const { t, lang } = useIT();
  const of = (k: PictureSeason) => pics.seasons.find((s) => s.season === k);
  const active = season ? of(season) : undefined;
  const missing = SEASONS.filter((k) => !of(k)?.ready);
  const pct = Math.round(opacity * 100);
  const extra = active?.dates && active.dates.length > 1 ? active.dates.length - 1 : 0;
  return (
    <div
      role="region"
      className={cx("rounded-2xl bg-white p-3 space-y-2.5 text-[14px]", className)}
      aria-label={t("picShow")}
      data-testid="area-pics-card"
    >
      <div className="flex items-start gap-2">
        <h2 className="flex-1 text-[15px] font-bold leading-snug">{t("picTitle", { y: fmtYear(year, lang) })}</h2>
        <button type="button" className="-m-1.5 inline-flex h-9 w-9 items-center justify-center rounded-lg text-[var(--ip-muted)] hover:bg-[var(--ip-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)]" onClick={onClose} aria-label={t("picHide")} title={t("picHide")} data-testid="area-pics-close">
          <X size={18} aria-hidden />
        </button>
      </div>
      <Segmented
        label={t("picSeason")}
        value={(season ?? "") as PictureSeason}
        onChange={onSeason}
        fill
        options={SEASONS.map((k) => {
          const s = of(k);
          return {
            value: k,
            label: t(`season_${k}` as IKey),
            sub: t(`seasonMonths_${k}` as IKey),
            disabled: !s?.ready,
            title: s?.ready ? `${t(`season_${k}` as IKey)} ${t(`seasonMonths_${k}` as IKey)} (${t(`seasonHelp_${k}` as IKey)})` : seasonReason(s, t),
            testId: `area-pics-season-${k}`,
          };
        })}
      />
      {active?.ready && (
        <div className="space-y-0.5" aria-live="polite" data-testid="area-pics-date">
          <p className="font-semibold">
            {t("picDate", { d: fmtDateOnly(active.date, lang) })}{" "}
            <span className="font-normal text-[var(--ip-muted)]">({t(`seasonHelp_${active.season}` as IKey)})</span>
          </p>
          {extra > 0 && <p className="text-[13px] text-[var(--ip-muted)]">{t("picMore", { n: extra })}</p>}
          {typeof active.clear === "number" && active.clear < 0.97 && (
            <p className="text-[13px] text-[var(--ip-warn-ink)]">{t("picClouds", { p: pctText(1 - active.clear) })}</p>
          )}
        </div>
      )}
      {!active?.ready && <p className="text-[14px] text-[var(--ip-muted)]">{t("picAllMissing")}</p>}
      <label className="flex items-center gap-3 min-h-11">
        <span className="shrink-0 text-[13px] text-[var(--ip-muted)]">{t("picOpacity")}</span>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={pct}
          onChange={(e) => onOpacity(Number(e.target.value) / 100)}
          className="ip-range min-w-0 flex-1 h-11 accent-[var(--ip-primary)] cursor-pointer"
          aria-valuetext={`${pct}%`}
          data-testid="area-pics-opacity"
          disabled={!active?.ready}
        />
        <span className="w-10 shrink-0 text-right text-[13px] tabular-nums">{pct}%</span>
      </label>
      {missing.length > 0 && (
        <ul className="space-y-0.5 text-[12.5px] text-[var(--ip-muted)]" data-testid="area-pics-missing">
          {missing.map((k) => (
            <li key={k}>{t("picNone", { s: t(`season_${k}` as IKey), m: t(`seasonMonths_${k}` as IKey), r: seasonReason(of(k), t) })}</li>
          ))}
        </ul>
      )}
      {active?.ready && <p className="text-[12px] text-[var(--ip-faint)]">{t("picSource", { y: (active.date ?? "").slice(0, 4) || String(year ?? "") })}</p>}
    </div>
  );
}

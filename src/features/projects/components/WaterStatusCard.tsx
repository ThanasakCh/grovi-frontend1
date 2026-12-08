import { useEffect, useMemo, useRef, useState } from "react";
import { CloudRain, ExternalLink, Waves, Activity } from "lucide-react";
import * as turf from "@turf/turf";
import * as api from "../projectsApi";
import type { CanalSensor, Layer, Point, WaterStatus } from "../types";
import { useT } from "../strings";
import { cx } from "./ui";
import { Keep } from "./ThaiKeep";

/** The source's status labels that form a known set, translated; anything else stays as the source wrote it. */
const FB_STATUS: Record<string, "fbStatus_normal" | "fbStatus_safe"> = { "น้ำปกติ": "fbStatus_normal", "ปลอดภัย": "fbStatus_safe" };

/**
 * A text colour from the source made readable on white: the same hue, darkened until the contrast is at least
 * 4.5:1 (WCAG AA for small text). The bar keeps the source's own colour.
 */
export function readableOnWhite(hex: string | null | undefined): string | undefined {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? "");
  if (!m) return undefined;
  const rgb = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  const lum = (c: number[]) => {
    const f = (v: number) => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  };
  for (let k = 1; k >= 0.2; k -= 0.02) {
    const c = rgb.map((v) => Math.round(v * k));
    if (1.05 / (lum(c) + 0.05) >= 4.5) return `rgb(${c.join(", ")})`;
  }
  return "#334155";
}
import { trackPending } from "../pending";

/** A reading older than this is shown as offline/stale. */
const STALE_HOURS = 3;

/** Project extent from its points and layer boxes (what the map fits to), or null when empty. */
export function projectExtent(points: Point[], layers: Layer[]): [number, number, number, number] | null {
  const boxes: [number, number, number, number][] = [];
  if (points.length) boxes.push(turf.bbox(turf.featureCollection(points.map((p) => turf.point([p.lng, p.lat])))) as [number, number, number, number]);
  for (const l of layers) if (l.bbox) boxes.push(l.bbox);
  if (!boxes.length) return null;
  const box: [number, number, number, number] = [
    Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])),
    Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3])),
  ];
  // A single point (or a tiny area) still deserves a neighbourhood of about 1 km.
  const pad = 0.01;
  if (box[2] - box[0] < pad) { box[0] -= pad / 2; box[2] += pad / 2; }
  if (box[3] - box[1] < pad) { box[1] -= pad / 2; box[3] += pad / 2; }
  return box;
}

function Age({ hours }: { hours: number | null }) {
  const { t } = useT();
  if (hours === null) return null;
  return <span className="text-slate-500">{hours < 1 ? t("updatedRecently") : t("updatedAgo", { h: Math.round(hours) })}</span>;
}

function SensorRow({ s }: { s: CanalSensor }) {
  const { t, lang } = useT();
  const statusText = s.status_label && lang === "EN" && FB_STATUS[s.status_label] ? t(FB_STATUS[s.status_label]) : s.status_label;
  const offline = !s.active || (s.age_hours ?? 99) > STALE_HOURS;
  const pct = s.water_level_m !== null && s.bank_height_m ? Math.max(0, Math.min(100, (s.water_level_m / s.bank_height_m) * 100)) : null;
  const warnPct = s.warning_m && s.bank_height_m ? (s.warning_m / s.bank_height_m) * 100 : null;
  const critPct = s.critical_m && s.bank_height_m ? (s.critical_m / s.bank_height_m) * 100 : null;
  return (
    <li className="py-2.5" data-testid="canal-sensor">
      <div className="flex items-start gap-2">
        <span className="flex-1 min-w-0 text-sm font-semibold text-slate-900 break-words"><Keep text={s.name} /></span>
        {s.page_url && (
          // 44 px touch target around the 15 px icon; the negative margins keep the row as tall as before.
          <a
            href={s.page_url}
            target="_blank"
            rel="noreferrer"
            className="shrink-0 -my-2.5 -mr-2.5 inline-flex h-11 w-11 items-center justify-center rounded-lg text-slate-500 hover:text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            aria-label={s.name}
          >
            <ExternalLink size={15} />
          </a>
        )}
      </div>
      {pct !== null && (
        <div className="relative h-2.5 mt-1.5 rounded-full bg-slate-100 overflow-hidden" aria-hidden>
          <div className="h-full rounded-full" style={{ width: `${pct}%`, background: offline ? "#94a3b8" : s.status_color ?? "#16B46D" }} />
          {warnPct !== null && <span className="absolute top-0 h-full w-px bg-amber-500" style={{ left: `${warnPct}%` }} />}
          {critPct !== null && <span className="absolute top-0 h-full w-px bg-rose-600" style={{ left: `${critPct}%` }} />}
        </div>
      )}
      <p className="text-xs mt-1 text-slate-600">
        {s.water_level_m !== null && s.bank_height_m !== null
          ? t("levelOfBank", { lv: s.water_level_m.toFixed(2), bank: s.bank_height_m.toFixed(2) })
          : s.water_level_m !== null ? `${s.water_level_m.toFixed(2)} ${t("m")}` : "–"}
        {" · "}
        {offline ? (
          <span className="text-slate-500">{t("sensorOffline", { h: Math.round(s.age_hours ?? 0) })}</span>
        ) : (
          <>
            <span className="font-semibold" style={{ color: readableOnWhite(s.status_color) }}>{statusText}</span> · <Age hours={s.age_hours} />
          </>
        )}
      </p>
    </li>
  );
}

/**
 * Dashboard "water now": canal sensors (FloodBoy), nearby river level stations and 24-hour rain
 * around the project's extent. Reloads with the dashboard (refreshKey).
 */
export default function WaterStatusCard({ points, layers, refreshKey, inputsReady = true }: { points: Point[]; layers: Layer[]; refreshKey?: unknown; inputsReady?: boolean }) {
  const { t } = useT();
  const box = useMemo(() => projectExtent(points, layers), [points, layers]);
  const boxKey = box?.map((v) => v.toFixed(3)).join(",");
  const [data, setData] = useState<WaterStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  /** A request sent with the real inputs (points and layers loaded) has finished: later ones stay silent. */
  const settled = useRef(false);
  // Read when a request finishes: were the inputs complete, and is its extent still the current one?
  const now = useRef({ inputsReady, boxKey });
  now.current = { inputsReady, boxKey };

  useEffect(() => {
    if (!box) return;
    const mine = ++seq.current;
    // Page loading indicator: every request until one for the real inputs has finished (answered or failed).
    // A request whose extent came from partial inputs (before the points arrived) and that the arrival
    // replaced does not end the wait; the request for the final extent is tracked too.
    const sentFor = boxKey;
    const request = api.getWaterStatus(box);
    const tracked = settled.current ? request : trackPending("dashboard", request, { label: t("ldDashWater") });
    const done = () => {
      if (now.current.inputsReady && now.current.boxKey === sentFor) settled.current = true;
    };
    tracked.then(done, done);
    tracked
      .then((d) => {
        if (mine !== seq.current) return;
        setData(d);
        setError(null);
      })
      .catch((err) => mine === seq.current && setError(api.toApiError(err).message));
    // box is captured through boxKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boxKey, refreshKey]);

  if (!box) return null;
  if (error && !data) return <p className="text-sm text-slate-500 py-2">{error}</p>;
  if (!data) return <p className="text-sm text-slate-500 py-2">{t("loading")}</p>;

  // Nearest to the surveyed points first (the project's own canal sensor before river ones), online or not.
  const nearest = (s: CanalSensor) =>
    points.length ? Math.min(...points.map((p) => (p.lat - s.lat) ** 2 + ((p.lng - s.lng) * Math.cos((p.lat * Math.PI) / 180)) ** 2)) : 0;
  const sensors = [...data.canal_sensors].sort((a, b) => nearest(a) - nearest(b));
  const empty = !sensors.length && !data.river_levels.length && !data.rain.length;
  if (empty) return <p className="text-sm text-slate-500 py-2">{t("waterStatusNone")}</p>;

  return (
    <div className="space-y-3" data-testid="water-status">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <section>
          <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">
            <Waves size={15} aria-hidden /> {t("canalSensors")}
          </h3>
          {sensors.length ? (
            <ul className="divide-y divide-slate-100">{sensors.map((s) => <SensorRow key={s.id} s={s} />)}</ul>
          ) : (
            <p className="text-sm text-slate-500 py-2">–</p>
          )}
        </section>
        <section>
          <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">
            <Activity size={15} aria-hidden /> {t("riverLevels")}
          </h3>
          {data.river_levels.length ? (
            <ul className="divide-y divide-slate-100">
              {data.river_levels.map((r) => {
                const stale = (r.age_hours ?? 99) > STALE_HOURS;
                return (
                  <li key={r.id} className="py-2.5" data-testid="river-level">
                    <p className="text-sm font-semibold text-slate-900">
                      <Keep text={r.name} /> {r.code && <span className="font-mono text-xs text-slate-500">{r.code}</span>}
                    </p>
                    <p className={cx("text-xs mt-0.5", stale ? "text-slate-500" : "text-slate-600")}>
                      {r.below_bank_m !== null ? (
                        <span className={cx("font-semibold", r.below_bank_m < 0.5 ? "text-rose-700" : r.below_bank_m < 1 ? "text-amber-700" : "text-emerald-700")}>
                          {t("belowBank", { m: r.below_bank_m.toFixed(2) })}
                        </span>
                      ) : r.level_msl !== null ? `${r.level_msl.toFixed(2)} ${t("mMsl")}` : "–"}
                      {" · "}
                      {t("distanceKm", { km: (r.distance_m / 1000).toFixed(1) })} · <Age hours={r.age_hours} />
                    </p>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-slate-500 py-2">–</p>
          )}
        </section>
        <section>
          <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">
            <CloudRain size={15} aria-hidden /> {t("rain24h")}
          </h3>
          {data.rain.length ? (
            <>
              <p className="py-2 text-2xl font-bold tabular-nums text-slate-900" data-testid="rain-max">
                {data.rain_max_24h_mm?.toFixed(1) ?? "–"} <span className="text-sm font-semibold text-slate-500">{t("mm")}</span>
              </p>
              <ul className="text-xs text-slate-600 space-y-0.5">
                {data.rain.slice(0, 4).map((g) => (
                  <li key={g.id} className="flex justify-between gap-2">
                    <span className="truncate">{g.name}</span>
                    <span className="tabular-nums shrink-0">{g.rain_24h_mm?.toFixed(1) ?? "–"} {t("mm")}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-sm text-slate-500 py-2">–</p>
          )}
        </section>
      </div>
      <p className="text-[11px] text-slate-500">
        {Object.keys(data.errors).length > 0 && <span className="text-amber-700">{t("waterStatusPartial")} · </span>}
        {t("dataFrom")}{" "}
        {data.sources.map((s, i) => (
          <span key={s.url}>
            {i > 0 && ", "}
            <a href={s.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">{s.name}</a>
          </span>
        ))}
      </p>
    </div>
  );
}

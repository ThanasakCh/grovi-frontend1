import { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, Crosshair, ImageOff, Wrench } from "lucide-react";
import { useT, type StringKey } from "../strings";
import type { Point } from "../types";
import { fmtDateTime, photoCount } from "../format";
import { TypeBadge } from "../points/PointDetail";
import { cx } from "./ui";

/** GPS fixes worse than this are worth re-checking on the drone image (cf. the ST03 case). */
const WEAK_GPS_M = 15;
const SHOWN = 6;

interface Group {
  key: string;
  icon: React.ReactNode;
  tone: string;
  title: StringKey;
  hint: StringKey;
  test: (p: Point) => boolean;
}

const GROUPS: Group[] = [
  { key: "hazard", icon: <AlertTriangle size={18} />, tone: "bg-rose-100 text-rose-700", title: "fuHazard", hint: "fuHazardHint", test: (p) => p.point_type === "hazard" },
  {
    key: "damaged", icon: <Wrench size={18} />, tone: "bg-amber-100 text-amber-800", title: "fuDamaged", hint: "fuDamagedHint",
    test: (p) => p.attributes?.condition === "poor" || p.attributes?.condition === "damaged",
  },
  { key: "nophoto", icon: <ImageOff size={18} />, tone: "bg-sky-100 text-sky-700", title: "fuNoPhoto", hint: "fuNoPhotoHint", test: (p) => photoCount(p) === 0 },
  {
    key: "weakgps", icon: <Crosshair size={18} />, tone: "bg-violet-100 text-violet-700", title: "fuWeakGps", hint: "fuWeakGpsHint",
    test: (p) => p.gps_method === "gps" && (p.accuracy_m ?? 0) > WEAK_GPS_M,
  },
];

/**
 * Dashboard "needs follow-up" card: what to go back to — hazards, damaged structures, points without
 * photos and points whose GPS fix was poor. Each group expands to the points; tapping one opens it.
 */
export default function FollowUpCard({ points, onOpenPoint }: { points: Point[]; onOpenPoint: (p: Point) => void }) {
  const { t, lang } = useT();
  const [open, setOpen] = useState<string | null>(null);
  const groups = useMemo(
    () =>
      GROUPS.map((g) => ({
        ...g,
        items: points.filter(g.test).sort((a, b) => (a.observed_at < b.observed_at ? 1 : -1)),
      })),
    [points],
  );
  const total = groups.reduce((n, g) => n + g.items.length, 0);

  if (!total) {
    return (
      <p className="flex items-center gap-2 text-sm text-emerald-800 py-2">
        <CheckCircle2 size={18} aria-hidden /> {t("fuNone")}
      </p>
    );
  }

  return (
    <ul className="divide-y divide-slate-100" data-testid="follow-up">
      {groups.map((g) => {
        const n = g.items.length;
        const expanded = open === g.key && n > 0;
        return (
          <li key={g.key}>
            <button
              type="button"
              className={cx("w-full flex items-center gap-3 py-3 text-left min-h-14", n === 0 && "opacity-60 cursor-default")}
              onClick={() => n > 0 && setOpen(expanded ? null : g.key)}
              aria-expanded={n > 0 ? expanded : undefined}
              disabled={n === 0}
            >
              <span className={cx("w-9 h-9 rounded-lg flex items-center justify-center shrink-0", g.tone)} aria-hidden>
                {g.icon}
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-semibold text-slate-900">{t(g.title)}</span>
                <span className="block text-xs text-slate-500">{t(g.hint)}</span>
              </span>
              <span className={cx("text-lg font-bold tabular-nums", n ? "text-slate-900" : "text-slate-400")}>{n}</span>
              {n > 0 && <ChevronDown size={18} className={cx("text-slate-400 transition-transform", expanded && "rotate-180")} aria-hidden />}
            </button>
            {expanded && (
              <div className="pb-3 space-y-1.5">
                {g.items.slice(0, SHOWN).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onOpenPoint(p)}
                    className="w-full flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-left hover:bg-slate-50 min-h-11"
                  >
                    <span className="font-bold text-slate-900 shrink-0">{p.code}</span>
                    <TypeBadge type={p.point_type} />
                    <span className="flex-1 min-w-0 truncate text-xs text-slate-600">
                      {[p.title, g.key === "weakgps" && p.accuracy_m ? `±${Math.round(p.accuracy_m)} ${t("m")}` : null, fmtDateTime(p.observed_at, lang)].filter(Boolean).join(" · ")}
                    </span>
                  </button>
                ))}
                {n > SHOWN && <p className="text-xs text-slate-500 px-1">{t("fuMore", { n: n - SHOWN })}</p>}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// Reach summary card (SPEC-B section 8): the problem points of the two bundled editions
// (mae-kha-problem-points, mae-kha-problem-points-v2) counted by reach and by problem type, each edition on its
// own (never added together), plus the approved citizen reports by reach from the dashboard's
// `reports_by_segment` (absent on the old backend: then the block says there is no data yet).
// A point's reach is its "ช่วงคลอง" value matched to the project's segment names; a value that matches none is
// counted in its own row, never dropped or guessed.
import { useMemo } from "react";
import type { FeatureCollection } from "geojson";
import type { Layer, Project, Segment } from "../types";
import { useT } from "../strings";
import { cardCls, cx } from "./ui";
import { MissingNote, str, useBundledLayers } from "./ProjectDashboardCard";
import { REPORT_CATEGORIES, REPORT_CATEGORY_LABELS, labelOf, type DashboardReports } from "../reportTypes";

export const RS_SLUGS = ["mae-kha-problem-points", "mae-kha-problem-points-v2"] as const;
const REACH = "ช่วงคลอง";
const TYPE = "ประเภทปัญหา";
const UNMATCHED = "\u0000unmatched";
const NONE = "\u0000none";

const norm = (s: string) => s.replace(/\s+/g, " ").trim();

/** The segment a "ช่วงคลอง" value names: the same name, else one name containing the other; null when none or several. */
export function segmentOfReach(value: string, segments: Segment[]): Segment | null {
  const v = norm(value);
  if (!v) return null;
  const exact = segments.filter((s) => norm(s.name) === v);
  if (exact.length === 1) return exact[0];
  const loose = segments.filter((s) => norm(s.name) && (v.includes(norm(s.name)) || norm(s.name).includes(v)));
  return loose.length === 1 ? loose[0] : null;
}

interface ReachRow {
  key: string;
  label: string;
  color: string;
  total: number;
  types: [string, number][];
}

function countByReach(fc: FeatureCollection, segments: Segment[]) {
  const rows = new Map<string, { total: number; types: Map<string, number> }>();
  const add = (key: string, type: string) => {
    const r = rows.get(key) ?? { total: 0, types: new Map<string, number>() };
    r.total += 1;
    r.types.set(type, (r.types.get(type) ?? 0) + 1);
    rows.set(key, r);
  };
  for (const f of fc.features) {
    const p = (f.properties ?? {}) as Record<string, unknown>;
    const reach = str(p[REACH]);
    const seg = segmentOfReach(reach, segments);
    add(seg ? seg.key : reach ? UNMATCHED : NONE, str(p[TYPE]));
  }
  return rows;
}

export default function ReachSummaryCard({ project, layers, dashboard }: { project: Project; layers: Layer[]; dashboard: DashboardReports | null }) {
  const { t } = useT();
  const slugs = useMemo(() => [...RS_SLUGS], []);
  const { present, missing, fcs, errors, sentinel } = useBundledLayers(project.id, layers, slugs);
  const segments = project.settings.segments ?? [];
  const reports = dashboard?.reports_by_segment;
  const hasReports = Array.isArray(reports);
  if (!present.size && !(hasReports && segments.length)) return null;
  const waiting = [...present.keys()].some((s) => !fcs[s] && !errors[s]);
  return (
    <section className={cx(cardCls, "p-4 space-y-4 min-w-0")} data-testid="reach-summary-card">
      <div ref={sentinel} className="h-px -mt-px" aria-hidden />
      <h2 className="text-sm font-bold text-slate-800">{t("rsTitle")}</h2>
      <MissingNote slugs={missing} />
      {waiting && <p className="text-xs text-slate-500" role="status">{t("pdLoadingLayers")}</p>}
      {present.size > 0 && (
        <>
          {present.size > 1 && <p className="text-xs text-slate-600">{t("rsVersionsNote")}</p>}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {RS_SLUGS.map((slug) => {
              const l = present.get(slug);
              const fc = fcs[slug];
              return l && fc ? <EditionBlock key={slug} slug={slug} layer={l} fc={fc} segments={segments} /> : null;
            })}
          </div>
          <p className="text-xs text-slate-500">{t("rsMatchNote")}</p>
        </>
      )}
      <ReportsBlock reports={hasReports ? reports! : null} segments={segments} />
    </section>
  );
}

function EditionBlock({ slug, layer, fc, segments }: { slug: string; layer: Layer; fc: FeatureCollection; segments: Segment[] }) {
  const { t } = useT();
  const counted = useMemo(() => countByReach(fc, segments), [fc, segments]);
  const rows: ReachRow[] = [
    ...segments.map((s) => ({ key: s.key, label: s.name, color: s.color, ...(counted.get(s.key) ?? { total: 0, types: new Map<string, number>() }) })),
    ...(counted.has(UNMATCHED) ? [{ key: UNMATCHED, label: t("rsUnmatched"), color: "#94a3b8", ...counted.get(UNMATCHED)! }] : []),
    ...(counted.has(NONE) ? [{ key: NONE, label: t("rsNoReach"), color: "#cbd5e1", ...counted.get(NONE)! }] : []),
  ].map((r) => ({ ...r, types: [...r.types.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "th")) }));
  const max = Math.max(1, ...rows.map((r) => r.total));
  const total = fc.features.length;
  return (
    <div className="rounded-xl border border-slate-200 p-3 space-y-2 min-w-0" data-testid="rs-edition" data-slug={slug} data-total={total}>
      <div>
        <h3 className="text-sm font-bold text-slate-800 break-words">{t("pdFromLayer", { name: layer.name })}</h3>
        <p className="text-[11px] text-slate-400 break-all">{slug}</p>
      </div>
      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.key} data-reach={r.key.startsWith("\u0000") ? r.key.slice(1) : r.key} data-value={r.total}>
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span className="inline-flex items-center gap-1.5 min-w-0">
                <span className="w-3 h-3 rounded-sm shrink-0" style={{ backgroundColor: r.color }} aria-hidden />
                <span className="break-words leading-snug text-slate-800">{r.label}</span>
              </span>
              <b className="tabular-nums text-slate-900 shrink-0">{t("rsPoints", { n: r.total })}</b>
            </div>
            <div className="h-2 rounded-full bg-slate-100 mt-1 overflow-hidden" aria-hidden>
              <div className="h-full rounded-full" style={{ width: `${(r.total / max) * 100}%`, backgroundColor: r.color }} />
            </div>
            {r.types.length > 0 && (
              <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-600">
                {r.types.map(([type, n]) => (
                  <li key={type || "blank"} data-type={type} data-value={n}>
                    {type || t("pdBlank")} <b className="tabular-nums text-slate-800">{n}</b>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
      <p className="text-sm font-semibold text-slate-800 border-t border-slate-100 pt-2">
        {t("rsTotal")} <span className="tabular-nums">{t("rsPoints", { n: total })}</span>
      </p>
    </div>
  );
}

function ReportsBlock({ reports, segments }: { reports: NonNullable<DashboardReports["reports_by_segment"]> | null; segments: Segment[] }) {
  const { t, lang } = useT();
  const color = (key: string) => segments.find((s) => s.key === key)?.color ?? "#94a3b8";
  const total = reports ? reports.reduce((s, r) => s + (Number.isFinite(r.total) ? r.total : 0), 0) : 0;
  const max = Math.max(1, ...(reports ?? []).map((r) => r.total || 0));
  const catOrder = (k: string) => {
    const i = (REPORT_CATEGORIES as readonly string[]).indexOf(k);
    return i === -1 ? REPORT_CATEGORIES.length : i;
  };
  return (
    <div className="space-y-2 border-t border-slate-200 pt-4" data-testid="rs-reports" data-state={reports === null ? "absent" : total ? "data" : "zero"}>
      <h3 className="text-sm font-bold text-slate-800">{t("rsReportsTitle")}</h3>
      {reports === null ? (
        <p className="text-sm text-slate-600">{t("rsReportsNone")}</p>
      ) : total === 0 ? (
        <p className="text-sm text-slate-600">{t("rsReportsZero")}</p>
      ) : (
        <ul className="space-y-3">
          {reports.map((r) => {
            const cats = Object.entries(r.by_category ?? {})
              .filter(([, n]) => typeof n === "number" && n > 0)
              .sort((a, b) => catOrder(a[0]) - catOrder(b[0])) as [string, number][];
            return (
              <li key={r.key} data-reach={r.key} data-value={r.total}>
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    <span className="w-3 h-3 rounded-sm shrink-0" style={{ backgroundColor: color(r.key) }} aria-hidden />
                    <span className="break-words leading-snug text-slate-800">{r.name}</span>
                  </span>
                  <b className="tabular-nums text-slate-900 shrink-0">{r.total}</b>
                </div>
                <div className="h-2 rounded-full bg-slate-100 mt-1 overflow-hidden" aria-hidden>
                  <div className="h-full rounded-full" style={{ width: `${((r.total || 0) / max) * 100}%`, backgroundColor: color(r.key) }} />
                </div>
                {cats.length > 0 && (
                  <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-600">
                    {cats.map(([k, n]) => (
                      <li key={k}>
                        {labelOf(REPORT_CATEGORY_LABELS, k, lang)} <b className="tabular-nums text-slate-800">{n}</b>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-xs text-slate-500">{t("rsReportsSource")}</p>
    </div>
  );
}

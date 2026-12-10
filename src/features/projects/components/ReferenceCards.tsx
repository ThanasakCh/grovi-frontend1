// Dashboard cards built from the built-in research layers (found by bundle_slug, never by name):
// 1. water quality of the 18 lab points along the canal (DO / BOD profiles by chainage);
// 2. reference features per canal segment (within 300 m of the centreline).
// Chainage is measured on the project's own centreline; a project that has not set one yet uses the
// built-in survey alignment (its longest line) instead, and the card says so.
// Nothing is shown, and nothing downloaded, when the project has none of these layers.
// Layer GeoJSON is fetched only when the cards are about to scroll into view, two at a time.
import { useEffect, useMemo, useRef, useState } from "react";
import * as turf from "@turf/turf";
import type { Feature, FeatureCollection, Position } from "geojson";
import type { DashboardSegment, Layer, Project, Segment } from "../types";
import { useT } from "../strings";
import { cardCls, cx, useFeedback } from "./ui";
import { useElementWidth } from "./charts";
import { errorText, toApiError } from "../projectsApi";
import { fetchLayerGeojson, limitConcurrency, toCenterline } from "../map/geometry";
import { metricLine } from "../map/chainage";
import { IconGlyph, layerIcon } from "../map/layerIcons";
import { trackPending } from "../pending";
import { chainageLabel } from "../format";
import { Pager, usePaged } from "./Pager";

const NEAR_M = 300;
const DO_MIN = 2.0;
const BOD_MAX = 4.0;
const SLUG = {
  lab: "mae-kha-lab-water-quality-18",
  control: "mae-kha-water-control",
  factories: "mae-kha-factories-300m",
  pois: "mae-kha-pollution-pois-osm",
  wastewater: "mae-kha-wastewater",
} as const;
const AXIS_SLUG = "mae-kha-survey-alignment"; // stands in for the centreline until the project sets one
const SERIES = "#047857"; // dashboard's emerald series colour
const DANGER = "#e11d48"; // app danger colour (rose-600)

/** Dashboard layer downloads, two at a time (shared with the canal cards). */
export const dashboardLimit = limitConcurrency(2);
/** A dashboard card's layer download: through the shared two-at-a-time queue and the GeoJSON cache, and
 * pending for the page loading indicator from the moment it is queued. */
export const loadCardLayer = (projectId: string, layer: Layer, label?: string) =>
  trackPending("dashboard", dashboardLimit(() => fetchLayerGeojson(projectId, layer)), { label });

const toldAt = new Map<string, number>();
/**
 * A card's layer download failed (error, or an answer that is not our JSON): say so with the layer's name,
 * as the map does. Nothing is cached, so the next visit of the dashboard loads it again. Several cards share
 * some layers: one note per layer within a few seconds.
 */
export function useCardLoadFailure() {
  const { t } = useT();
  const { toast } = useFeedback();
  return (layer: Layer, err: unknown) => {
    if (toApiError(err).aborted) return;
    const now = Date.now();
    if (now - (toldAt.get(layer.id) ?? 0) < 10_000) return;
    toldAt.set(layer.id, now);
    toast(`${layer.name}: ${errorText(err, t)}`, "error");
  };
}

interface LabRow {
  no: number | null;
  name: string;
  km: number;
  offset: number;
  near: boolean;
  doV: number | null;
  bod: number | null;
  ph: number | null;
  failDo: boolean;
  failBod: boolean;
}

export const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
export const anchor = (f: Feature): Position | null => {
  const g = f.geometry;
  if (!g) return null;
  if (g.type === "Point") return g.coordinates;
  try {
    return turf.pointOnFeature(f as Feature).geometry.coordinates;
  } catch {
    return null;
  }
};
const fmt1 = (n: number | null) => (n === null ? "–" : n.toLocaleString("th-TH", { maximumFractionDigits: 1, minimumFractionDigits: 1 }));

export function Card({ title, children, testId }: { title: string; children: React.ReactNode; testId: string }) {
  return (
    <section className={cx(cardCls, "p-4 space-y-3 min-w-0")} data-testid={testId}>
      <h2 className="text-sm font-bold text-slate-800">{title}</h2>
      {children}
    </section>
  );
}

export default function ReferenceCards({ project, layers, bySegment }: { project: Project; layers: Layer[]; bySegment: DashboardSegment[] }) {
  const { t: tr } = useT(); // loading labels
  const failedLoad = useCardLoadFailure();
  const clRef = project.settings.centerline;
  const clLayer = clRef ? layers.find((l) => l.id === clRef.layer_id) : undefined;
  const bySlug = useMemo(() => {
    const m = new Map<string, Layer>();
    for (const l of layers) if (l.kind === "vector" && l.bundle_slug) m.set(l.bundle_slug, l);
    return m;
  }, [layers]);
  const wanted = useMemo(() => Object.values(SLUG).map((s) => bySlug.get(s)).filter((l): l is Layer => Boolean(l)), [bySlug]);
  const own = Boolean(clRef && clLayer);
  const axisLayer = own ? clLayer : bySlug.get(AXIS_SLUG);
  const relevant = Boolean(axisLayer && wanted.length);

  // Load only when about to be seen.
  const sentinel = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!relevant || near) return;
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { rootMargin: "600px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [relevant, near]);

  const [line, setLine] = useState<Position[] | null>(null);
  const [fcs, setFcs] = useState<Record<string, FeatureCollection>>({});
  const key = wanted.map((l) => `${l.id}:${l.updated_at}`).join("|");
  useEffect(() => {
    if (!near || !relevant || !axisLayer) return;
    let alive = true;
    loadCardLayer(project.id, axisLayer, tr("ldDashCanalLine"))
      .then((fc) => {
        if (!alive) return;
        if (own && clRef) {
          const merged = toCenterline(fc.features[clRef.feature_index]);
          if (!merged) return;
          const c = merged.geometry.coordinates;
          setLine(clRef.reverse ? [...c].reverse() : c);
          return;
        }
        // Built-in alignment: its main line is the longest one (drawn from the upstream end).
        let best: Position[] | null = null;
        let bestLen = 0;
        for (const f of fc.features) {
          const c = toCenterline(f)?.geometry.coordinates;
          if (!c || c.length < 2) continue;
          const len = metricLine(c).length;
          if (len > bestLen) {
            best = c;
            bestLen = len;
          }
        }
        if (best) setLine(best);
      })
      .catch((err) => alive && failedLoad(axisLayer, err));
    for (const l of wanted) {
      loadCardLayer(project.id, l, tr(l.bundle_slug === SLUG.lab ? "ldDashWaterQuality" : "ldDashReference"))
        .then((fc) => alive && setFcs((s) => ({ ...s, [l.bundle_slug!]: fc })))
        .catch((err) => alive && failedLoad(l, err));
    }
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [near, relevant, own, project.id, axisLayer?.id, axisLayer?.updated_at, clRef?.feature_index, clRef?.reverse, key]);

  const metric = useMemo(() => (line && line.length > 1 ? metricLine(line) : null), [line]);

  const lab = useMemo((): LabRow[] | null => {
    const fc = fcs[SLUG.lab];
    if (!fc || !metric) return null;
    const rows: LabRow[] = [];
    for (const f of fc.features) {
      const pos = anchor(f);
      if (!pos) continue;
      const p = (f.properties ?? {}) as Record<string, unknown>;
      const r = metric.nearest(pos);
      const doV = num(p["DO (mg/L)"]);
      const bod = num(p["BOD (mg/L)"]);
      rows.push({
        no: num(p["ที่"]),
        name: String(p["ชื่อจุด"] ?? "").trim() || "–",
        km: r.chainage_m,
        offset: r.offset_m,
        near: r.offset_m <= NEAR_M,
        doV,
        bod,
        ph: num(p["pH"]),
        failDo: doV !== null && doV < DO_MIN,
        failBod: bod !== null && bod > BOD_MAX,
      });
    }
    return rows.sort((a, b) => a.km - b.km);
  }, [fcs, metric]);

  const labMeta = useMemo(() => {
    const fc = fcs[SLUG.lab];
    const uniq = (k: string) => [...new Set((fc?.features ?? []).map((f) => String((f.properties ?? {})[k] ?? "").trim()).filter(Boolean))];
    return { reference: uniq("เกณฑ์อ้างอิง"), date: uniq("วันที่เก็บตัวอย่าง") };
  }, [fcs]);

  if (!relevant) return null;
  return (
    <div className="space-y-4" data-testid="reference-cards">
      <div ref={sentinel} className="h-px" aria-hidden />
      {metric && <SegmentTable metric={metric} segments={project.settings.segments ?? []} bySegment={bySegment} fcs={fcs} has={(s) => bySlug.has(s)} lab={lab} />}
      {lab && lab.length > 0 && metric && <WaterQualityCard rows={lab} lengthM={metric.length} segments={project.settings.segments ?? []} meta={labMeta} standIn={!own} />}
    </div>
  );
}

// ------------------------------------------------------------------ 1. water quality
function WaterQualityCard({ rows, lengthM, segments, meta, standIn }: { rows: LabRow[]; lengthM: number; segments: Segment[]; meta: { reference: string[]; date: string[] }; standIn: boolean }) {
  const { t, lang } = useT();
  const [sel, setSel] = useState<number | null>(null);
  const failBod = rows.filter((r) => r.failBod).length;
  const failDo = rows.filter((r) => r.failDo).length;
  const worst = rows.reduce<LabRow | null>((w, r) => (r.bod !== null && (w === null || (w.bod ?? -1) < r.bod) ? r : w), null);
  const off = rows.filter((r) => !r.near).length;
  const s = sel !== null ? rows[sel] : null;
  // The table of every point: 5 rows a page (the chart above still shows them all).
  const wqPage = usePaged(rows, 5);
  const verdict = (r: LabRow) => [r.failBod && t("wqFailBodShort"), r.failDo && t("wqFailDoShort")].filter(Boolean).join(", ") || t("wqPass");
  const table = (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">{t("wqTable")}</caption>
        <thead>
          <tr className="text-left text-xs text-slate-500 border-b border-slate-200">
            <th scope="col" className="py-1.5 pr-2 font-semibold">{t("wqColNo")}</th>
            <th scope="col" className="py-1.5 pr-2 font-semibold">{t("wqColName")}</th>
            <th scope="col" className="py-1.5 pr-2 font-semibold text-right">{t("wqColPos")}</th>
            <th scope="col" className="py-1.5 pr-2 font-semibold text-right">DO</th>
            <th scope="col" className="py-1.5 pr-2 font-semibold text-right">BOD</th>
            <th scope="col" className="py-1.5 pr-2 font-semibold text-right">pH</th>
            <th scope="col" className="py-1.5 pl-3 font-semibold">{t("wqColVerdict")}</th>
          </tr>
        </thead>
        <tbody>
          {wqPage.shown.map((r) => (
            <tr key={`${r.no ?? ""}-${r.name}-${r.km}`} className="border-b border-slate-100 align-top">
              <td className="py-1.5 pr-2 tabular-nums">{r.no ?? "–"}</td>
              <td className="py-1.5 pr-2 min-w-[8rem]">
                {r.name}
                {!r.near && <span className="block text-xs text-slate-500">{t("wqOffShort", { m: Math.round(r.offset) })}</span>}
              </td>
              <td className="py-1.5 pr-2 text-right tabular-nums whitespace-nowrap">{chainageLabel(r.km, lang)}</td>
              <td className={cx("py-1.5 pr-2 text-right tabular-nums", r.failDo && "font-semibold text-rose-700")}>{fmt1(r.doV)}</td>
              <td className={cx("py-1.5 pr-2 text-right tabular-nums", r.failBod && "font-semibold text-rose-700")}>{fmt1(r.bod)}</td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{fmt1(r.ph)}</td>
              <td className={cx("py-1.5 pl-3", (r.failBod || r.failDo) ? "text-rose-700" : "text-emerald-800")}>{verdict(r)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {wqPage.pager && (
        <div className="pt-2">
          <Pager page={wqPage.page} pages={wqPage.pages} countText={t("pagerItems", { n: rows.length })} onPage={wqPage.setPage} label={t("wqTable")} prevAria={t("pagerPrevAria")} nextAria={t("pagerNextAria")} testId="wq-table" />
        </div>
      )}
    </div>
  );
  return (
    <Card title={t("wqTitle")} testId="wq-card">
      <div className="grid grid-cols-3 gap-2" data-testid="wq-headline">
        <div className="rounded-xl bg-slate-50 p-2.5 min-w-0">
          <div className="text-xs text-slate-600 leading-snug">{t("wqFailBod")}</div>
          <div className="text-2xl font-bold tabular-nums text-rose-700" data-testid="wq-fail-bod">{failBod}</div>
          <div className="text-xs text-slate-500">{t("wqOfN", { n: rows.length })}</div>
        </div>
        <div className="rounded-xl bg-slate-50 p-2.5 min-w-0">
          <div className="text-xs text-slate-600 leading-snug">{t("wqFailDo")}</div>
          <div className="text-2xl font-bold tabular-nums text-rose-700" data-testid="wq-fail-do">{failDo}</div>
          <div className="text-xs text-slate-500">{t("wqOfN", { n: rows.length })}</div>
        </div>
        <div className="rounded-xl bg-slate-50 p-2.5 min-w-0">
          <div className="text-xs text-slate-600 leading-snug">{t("wqWorstBod")}</div>
          <div className="text-2xl font-bold tabular-nums text-slate-900" data-testid="wq-worst-bod">{worst ? fmt1(worst.bod) : "–"}</div>
          {worst && <div className="text-xs text-slate-600 break-words" data-testid="wq-worst-where">{t("wqAtPos", { name: worst.name, km: chainageLabel(worst.km, lang) })}</div>}
        </div>
      </div>
      <Profiles rows={rows} lengthM={lengthM} segments={segments} sel={sel} onSel={setSel} ariaLabel={t("wqChartAria", { n: rows.length, bod: failBod, do: failDo })} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-700">
        <span className="inline-flex items-center gap-1.5"><svg width="12" height="12" aria-hidden><circle cx="6" cy="6" r="4.5" fill={SERIES} /></svg>{t("wqLegendPass")}</span>
        <span className="inline-flex items-center gap-1.5"><svg width="12" height="12" aria-hidden><path d="M6 1.5 11 10.5H1Z" fill={DANGER} /></svg>{t("wqLegendFail")}</span>
        <span className="text-slate-500">{t("wqTapHint")}</span>
      </div>
      {s && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm" aria-live="polite" data-testid="wq-selected">
          <div className="font-semibold text-slate-900">{t("wqColNo")} {s.no ?? "–"} · {s.name}</div>
          <div className="text-slate-700 tabular-nums">
            {chainageLabel(s.km, lang)} · DO {fmt1(s.doV)} · BOD {fmt1(s.bod)} · pH {fmt1(s.ph)}
            {!s.near && ` · ${t("wqOffShort", { m: Math.round(s.offset) })}`}
          </div>
        </div>
      )}
      {off > 0 && <p className="text-xs text-slate-600">{t("wqOffLine", { n: off })}</p>}
      {standIn && <p className="text-xs text-slate-600" data-testid="wq-axis-note">{t("wqAxisStandIn")}</p>}
      <div className="hidden sm:block">{table}</div>
      <details className="sm:hidden rounded-xl border border-slate-200">
        <summary className="min-h-11 flex items-center px-3 text-sm font-semibold text-slate-800 cursor-pointer">{t("wqTable")}</summary>
        <div className="px-2 pb-2">{table}</div>
      </details>
      <div className="space-y-1 text-xs text-slate-500">
        <p>{t("wqOneRound")}{meta.date.length > 0 && ` · ${t("wqSampleDate", { v: meta.date.join(" / ") })}`}</p>
        {meta.reference.map((r) => (
          <p key={r}>{t("wqReference", { v: r })}</p>
        ))}
      </div>
    </Card>
  );
}

function Profiles({ rows, lengthM, segments, sel, onSel, ariaLabel }: { rows: LabRow[]; lengthM: number; segments: Segment[]; sel: number | null; onSel: (i: number | null) => void; ariaLabel: string }) {
  const { t } = useT();
  const { ref, width } = useElementWidth<HTMLDivElement>();
  const left = 34;
  const right = 10;
  const panelH = 104;
  const gap = 18;
  const top = 16;
  const w = Math.max(0, width - left - right);
  const x = (m: number) => left + (Math.max(0, Math.min(lengthM, m)) / (lengthM || 1)) * w;
  const panels = [
    { key: "do" as const, title: "DO (mg/L)", ref: DO_MIN, refLabel: t("wqDoRef"), get: (r: LabRow) => r.doV, fail: (r: LabRow) => r.failDo },
    { key: "bod" as const, title: "BOD (mg/L)", ref: BOD_MAX, refLabel: t("wqBodRef"), get: (r: LabRow) => r.bod, fail: (r: LabRow) => r.failBod },
  ];
  const axisY = top + 2 * panelH + gap + 8;
  const H = axisY + 40;
  const kmMax = lengthM / 1000;
  const pxPerKm = w / (kmMax || 1);
  const every = [1, 2, 5, 10, 20, 50].find((n) => n * pxPerKm >= 30) ?? 100;
  const ticks = Array.from({ length: Math.floor(kmMax / every) + 1 }, (_, i) => i * every);
  return (
    <div ref={ref} className="w-full" data-testid="wq-chart">
      {width > 0 && (
        <svg width={width} height={H} role="img" aria-label={ariaLabel} className="block select-none">
          <g aria-hidden>
            {panels.map((p, pi) => {
              const y0 = top + pi * (panelH + gap);
              const vals = rows.map(p.get).filter((v): v is number => v !== null);
              const max = Math.max(p.ref * 1.25, ...vals) * 1.1;
              const y = (v: number) => y0 + panelH - (v / max) * panelH;
              const nice = max > 20 ? 20 : max > 8 ? 5 : max > 4 ? 2 : 1;
              const yt = Array.from({ length: Math.floor(max / nice) + 1 }, (_, i) => i * nice);
              const joined = rows.map((r, i) => ({ r, i })).filter(({ r }) => r.near && p.get(r) !== null);
              return (
                <g key={p.key}>
                  <text x={left} y={y0 - 4} fontSize={11} fontWeight={700} fill="#334155">{p.title}</text>
                  {yt.map((v) => (
                    <g key={v}>
                      <line x1={left} x2={left + w} y1={y(v)} y2={y(v)} stroke="#e2e8f0" />
                      <text x={left - 4} y={y(v) + 3.5} fontSize={10} textAnchor="end" fill="#64748b" className="tabular-nums">{v}</text>
                    </g>
                  ))}
                  <line x1={left} x2={left + w} y1={y(p.ref)} y2={y(p.ref)} stroke={DANGER} strokeDasharray="5 3" strokeWidth={1.25} />
                  <text x={left + w} y={y(p.ref) - 4} fontSize={10.5} textAnchor="end" fill={DANGER} fontWeight={600}>{p.refLabel}</text>
                  <polyline points={joined.map(({ r }) => `${x(r.km)},${y(p.get(r)!)}`).join(" ")} fill="none" stroke="#94a3b8" strokeWidth={1.25} />
                  {rows.map((r, i) => {
                    const v = p.get(r);
                    if (v === null) return null;
                    const cx0 = x(r.km);
                    const cy = y(v);
                    const fail = p.fail(r);
                    const color = fail ? DANGER : SERIES;
                    const fill = r.near ? color : "#ffffff";
                    const big = sel === i;
                    const s = big ? 7 : 5;
                    return (
                      <g key={i} onClick={() => onSel(sel === i ? null : i)} onMouseEnter={() => onSel(i)} style={{ cursor: "pointer" }}>
                        <circle cx={cx0} cy={cy} r={12} fill="transparent" />
                        {fail ? (
                          <path d={`M${cx0} ${cy - s * 1.15} L${cx0 + s} ${cy + s * 0.75} L${cx0 - s} ${cy + s * 0.75} Z`} fill={fill} stroke={color} strokeWidth={1.5} />
                        ) : (
                          <circle cx={cx0} cy={cy} r={s - 0.5} fill={fill} stroke={color} strokeWidth={1.5} />
                        )}
                      </g>
                    );
                  })}
                </g>
              );
            })}
            {/* segment band under the x axis */}
            {segments.map((s) => (
              <rect key={s.key} x={x(s.start_m)} y={axisY - 6} width={Math.max(0, x(s.end_m) - x(s.start_m))} height={5} fill={s.color} rx={1.5} />
            ))}
            <line x1={left} x2={left + w} y1={axisY} y2={axisY} stroke="#94a3b8" />
            {ticks.map((k) => (
              <g key={k}>
                <line x1={x(k * 1000)} x2={x(k * 1000)} y1={axisY} y2={axisY + 4} stroke="#64748b" />
                <text x={x(k * 1000)} y={axisY + 15} fontSize={10.5} textAnchor="middle" fill="#334155" className="tabular-nums">{k}</text>
              </g>
            ))}
            <text x={left + w / 2} y={axisY + 31} fontSize={10.5} textAnchor="middle" fill="#64748b">{t("wqKmAxis")}</text>
          </g>
        </svg>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ 2. per segment
function SegmentTable({
  metric, segments, bySegment, fcs, has, lab,
}: {
  metric: ReturnType<typeof metricLine>;
  segments: Segment[];
  bySegment: DashboardSegment[];
  fcs: Record<string, FeatureCollection>;
  has: (slug: string) => boolean;
  lab: LabRow[] | null;
}) {
  const { t } = useT();
  const cols = [
    { key: "control", label: t("refColControl"), icon: "water-gate", slugs: [SLUG.control] },
    { key: "factories", label: t("refColFactories"), icon: "factory", slugs: [SLUG.factories] },
    { key: "pollution", label: t("refColPollution"), icon: "store", slugs: [SLUG.pois, SLUG.wastewater] },
  ].filter((c) => c.slugs.some(has));
  const ready = cols.every((c) => c.slugs.filter(has).every((s) => fcs[s])) && (!has(SLUG.lab) || lab !== null);
  const counts = useMemo(() => {
    if (!ready || !segments.length) return null;
    const inSeg = (m: number) => segments.findIndex((s) => m >= s.start_m && m < s.end_m);
    const out = segments.map(() => ({} as Record<string, number>));
    for (const c of cols) {
      for (const slug of c.slugs.filter(has)) {
        for (const f of fcs[slug].features) {
          const pos = anchor(f);
          if (!pos) continue;
          const r = metric.nearest(pos);
          if (r.offset_m > NEAR_M) continue;
          const i = inSeg(r.chainage_m);
          if (i >= 0) out[i][c.key] = (out[i][c.key] ?? 0) + 1;
        }
      }
    }
    for (const r of lab ?? []) {
      if (!r.near || !r.failBod) continue;
      const i = inSeg(r.km);
      if (i >= 0) out[i].lab = (out[i].lab ?? 0) + 1;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, segments, fcs, metric, lab]);
  if (!counts) return null;
  const allCols = [
    { key: "points", label: t("refColPoints"), node: <IconGlyph node={layerIcon("route")!.node} size={16} /> },
    ...cols.map((c) => ({ key: c.key, label: c.label, node: <IconGlyph node={layerIcon(c.icon)!.node} size={16} /> })),
    ...(has(SLUG.lab) ? [{ key: "lab", label: t("refColLabFail"), node: <IconGlyph node={layerIcon("flask")!.node} size={16} /> }] : []),
  ];
  const pts = (key: string) => bySegment.find((b) => b.key === key)?.count ?? 0;
  const value = (i: number, k: string) => (k === "points" ? pts(segments[i].key) : counts[i][k] ?? 0);
  const total = (k: string) => segments.reduce((s, _, i) => s + value(i, k), 0);
  const cell = (n: number) => (n ? n : <span className="text-slate-400" aria-label={t("refNone")}>–</span>);
  return (
    <Card title={t("refSegTitle")} testId="ref-seg-card">
      <table className="w-full text-sm table-fixed">
        <thead>
          <tr className="text-xs text-slate-600 border-b border-slate-200">
            <th scope="col" className="py-1.5 pr-1 text-left font-semibold w-[40%] sm:w-auto">{t("refSegCol")}</th>
            {allCols.map((c) => (
              <th key={c.key} scope="col" className="py-1.5 px-0.5 text-right font-semibold align-bottom" title={c.label}>
                <span className="sr-only">{c.label}</span>
                <span aria-hidden className="inline-flex flex-col items-end gap-0.5 sm:flex-row sm:items-center sm:gap-1">
                  {c.node}
                  <span className="hidden lg:inline text-[11px] leading-tight font-normal text-slate-500 text-right">{c.label}</span>
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {segments.map((s, i) => (
            <tr key={s.key} className="border-b border-slate-100">
              <th scope="row" className="py-1.5 pr-1 text-left font-normal">
                <span className="inline-flex items-start gap-1.5 min-w-0">
                  <span className="w-3 h-3 mt-1 rounded-sm shrink-0" style={{ backgroundColor: s.color }} aria-hidden />
                  <span className="break-words leading-snug">{s.name}</span>
                </span>
              </th>
              {allCols.map((c) => (
                <td key={c.key} className="py-1.5 px-0.5 text-right tabular-nums">{cell(value(i, c.key))}</td>
              ))}
            </tr>
          ))}
          <tr className="font-semibold">
            <th scope="row" className="py-1.5 pr-1 text-left">{t("refTotal")}</th>
            {allCols.map((c) => (
              <td key={c.key} className="py-1.5 px-0.5 text-right tabular-nums">{cell(total(c.key))}</td>
            ))}
          </tr>
        </tbody>
      </table>
      <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600 lg:hidden" aria-hidden>
        {allCols.map((c) => (
          <li key={c.key} className="inline-flex items-center gap-1">{c.node}{c.label}</li>
        ))}
      </ul>
    </Card>
  );
}

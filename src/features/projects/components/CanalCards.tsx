// Dashboard cards built from the built-in canal layers of set A (found by bundle_slug, never by name):
// 1. ground level along the canal (1 m elevation model) from the 100 m reference points, with optional
//    satellite flood stretches and modelled water depth on the same distance axis;
// 2. the October 2024 (2567) flood along the canal: satellite extents, flood-level poles, model scenarios;
// 3. figures per subdistrict (tambon) the canal passes.
// Same rules as ReferenceCards: nothing shown and nothing downloaded without these layers; downloads start
// only when the cards are near the viewport, two at a time, through the shared GeoJSON cache.
// Distances: on the built-in alignment the reference points carry their own km; a project with its own
// centreline projects each point onto it (points farther than 50 m are dropped; if more than half are
// dropped the profile and flood cards are not shown, because the points do not describe that line).
import { Component, Suspense, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import * as turf from "@turf/turf";
import type { Feature, FeatureCollection, MultiPolygon, Polygon, Position } from "geojson";
import type { Layer, Point, Project, Segment } from "../types";
import { translate, useT } from "../strings";
import { cardCls, cx } from "./ui";
import { useElementWidth } from "./charts";
import { toCenterline, featureName } from "../map/geometry";
import { metricLine } from "../map/chainage";
import { Card, anchor, loadCardLayer, num, useCardLoadFailure } from "./ReferenceCards";
import { trackPending } from "../pending";
import { lazyWithRetry } from "../ProjectsRouteBoundary";
import { chainageLabel } from "../format";
import { Keep } from "./ThaiKeep";
import { Pager, usePaged } from "./Pager";
import { errorSummary } from "../../../lib/errorSummary";

// The reported-problems card carries its own tables (data/maeKhaReports.ts): loaded only when it is about
// to be seen, in its own chunk, and pending for the page loading indicator while it downloads. The import
// is retried (weak signal); if it still fails, only this card's place shows a note with a retry button.
// The import starts when the slot first renders; the slot sets the language of its loading label first.
let problemsLang: "TH" | "EN" = "TH";
const ProblemsCardLazy = lazyWithRetry(() => trackPending("dashboard", import("./ProblemsCard"), { label: translate(problemsLang, "ldDashProblems") }));

/** Compounds the browser's Thai dictionary splits at phone width ("จุด / อ้างอิง"): kept on one line. */
const KeepNote = Keep;

/** Catches a failure of the optional card so that it never reaches the page's route boundary. */
class CardBoundary extends Component<{ fallback: (retry: () => void) => React.ReactNode; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.warn("[dashboard] reported-problems card failed to load", errorSummary(error));
  }
  // The browser keeps a failed module import for the life of the page (a new import of the same chunk fails
  // at once without a request), so trying again means loading the page again; until the user asks for it
  // the rest of the dashboard stays as it is.
  retry = () => window.location.reload();
  render() {
    return this.state.failed ? this.props.fallback(this.retry) : this.props.children;
  }
}

function ProblemsSlot() {
  const { t, lang } = useT();
  problemsLang = lang;
  return (
    <CardBoundary
      fallback={(retry) => (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700" role="status" data-testid="problems-card-failed">
          <span className="min-w-0">{t("prLoadFail")}</span>
          <button type="button" onClick={retry} className="min-h-11 rounded-xl border border-slate-300 px-4 font-semibold text-slate-800 hover:bg-slate-50">
            {t("prRetry")}
          </button>
        </div>
      )}
    >
      <Suspense fallback={null}>
        <ProblemsCardLazy />
      </Suspense>
    </CardBoundary>
  );
}
const PROBLEMS_SLUG = "mae-kha-reported-problems";

export const CANAL_SLUG = {
  stations: "mae-kha-canal-stations",
  tambons: "mae-kha-tambons",
  poles: "flood-2024-cmu-poles",
  unosat: "flood-2024-unosat",
  gistda: "flood-2024-gistda",
} as const;
/** Property names of the reference points (SPEC-A section 3) and the other layers (section 1). */
const F = {
  km: "กม.",
  elev: "ระดับพื้นดิน DTM 1 ม. (ม.)",
  tcode: "รหัสตำบล",
  tname: "ตำบล",
  unosat: "ในขอบเขตน้ำท่วม UNOSAT",
  gistda: "ในขอบเขตน้ำท่วม GISTDA",
  dBase: "ความลึกแบบจำลอง กรณีฐาน (ม.)",
  dDredged: "ความลึกแบบจำลอง ขุดลอกแม่น้ำปิง 1.5 ม. (ม.)",
  poleDepth: "ความลึกน้ำท่วม ต.ค. 2567 (ม.)",
  tbAmphoe: "อำเภอ",
  tbPop: "ประชากร ธ.ค. 2567",
  /** Number of houses (Developer 1 renames the old key "ครัวเรือน ธ.ค. 2567": read the new one first). */
  tbHouses: "จำนวนบ้าน ธ.ค. 2567",
  tbHousesOld: "ครัวเรือน ธ.ค. 2567",
  tbPasses: "คลองแม่ข่าผ่าน",
  tbKm: "ความยาวคลองแม่ข่าในตำบล (กม.)",
  tbFloodRai: "พื้นที่น้ำท่วมซ้ำซาก (ไร่)",
} as const;
const AXIS_SLUG = "mae-kha-survey-alignment";
/** Line of a reference point (SPEC-A addendum 3, part 2): "1" main line, "2"/"3" branches with their own km. */
const LINE_KEY = "แนว";

/** Only the main line's reference points: `แนว` "1", or no `แนว` at all (data from before the branches).
 *  Every card here describes the main line; a branch point carries km along its own line. */
export function mainLinePoints(fc: FeatureCollection): FeatureCollection {
  const features = fc.features.filter((f) => {
    const v = (f.properties as Record<string, unknown> | null)?.[LINE_KEY];
    return v === undefined || v === null || String(v).trim() === "" || String(v).trim() === "1";
  });
  return features.length === fc.features.length ? fc : { ...fc, features };
}
const OWN_LINE_MAX_M = 50;
const POLE_NEAR_M = 300;
/** Wet from this depth, as the modelled-depth map layers (shallower water is not drawn there). */
const WET_M = 0.05;
/** Neighbouring reference points further apart than this are not joined (a gap in the data). */
const JOIN_KM = 0.15;
const ELEV = "#047857"; // dashboard emerald series
const DEPTH_BASE = "#2563eb"; // blue-600 and orange-600: validated pair (CVD ΔE 31)
const DEPTH_DREDGED = "#ea580c";
const UNOSAT_FALLBACK = "#38bdf8";
const GISTDA_FALLBACK = "#a855f7";

interface Station {
  km: number;
  elev: number | null;
  tcode: string;
  tname: string;
  unosat: boolean | null;
  gistda: boolean | null;
  dBase: number | null;
  dDredged: number | null;
  builtinKm: number | null;
}

const yesNo = (v: unknown): boolean | null => (v === "ใช่" ? true : v === "ไม่ใช่" ? false : null);
const text = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : "");
const fmt = (n: number | null, d = 2) => (n === null ? "–" : n.toLocaleString("th-TH", { minimumFractionDigits: d, maximumFractionDigits: d }));
const fmtInt = (n: number | null) => (n === null ? "–" : Math.round(n).toLocaleString("th-TH"));
/** A position along the canal, in the engineering form "กม. 15+300" (format.ts; lengths stay in km). */
const station = (km: number, lang: "TH" | "EN") => chainageLabel(km * 1000, lang);
const pct = (n: number) => (n * 100).toLocaleString("th-TH", { maximumFractionDigits: 1, minimumFractionDigits: 1 });

/** Length (km) of the axis where `test` holds, from the sorted points (trapezoid between neighbours). */
function lengthWhere(rows: Station[], test: (s: Station) => boolean | null): { km: number; known: boolean } {
  let km = 0;
  let known = false;
  for (let i = 1; i < rows.length; i += 1) {
    const a = rows[i - 1];
    const b = rows[i];
    const d = b.km - a.km;
    if (d <= 0 || d > JOIN_KM) continue;
    const ta = test(a);
    const tb = test(b);
    if (ta !== null || tb !== null) known = true;
    km += d * ((ta ? 0.5 : 0) + (tb ? 0.5 : 0));
  }
  return { km, known };
}

/** The built-in alignment's main line: its longest line (drawn from the upstream end), as ReferenceCards. */
function longestLine(fc: FeatureCollection): Position[] | null {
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
  return best;
}

function median(v: number[]): number | null {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export default function CanalCards({ project, layers, points }: { project: Project; layers: Layer[]; points: Point[] | null }) {
  const { t } = useT();
  const clRef = project.settings.centerline;
  const clLayer = clRef ? layers.find((l) => l.id === clRef.layer_id) : undefined;
  const own = Boolean(clRef && clLayer);
  const bySlug = useMemo(() => {
    const m = new Map<string, Layer>();
    for (const l of layers) if (l.kind === "vector" && l.bundle_slug) m.set(l.bundle_slug, l);
    return m;
  }, [layers]);
  const stationsLayer = bySlug.get(CANAL_SLUG.stations);
  const tambonsLayer = bySlug.get(CANAL_SLUG.tambons);
  const polesLayer = bySlug.get(CANAL_SLUG.poles);
  const problemsLayer = bySlug.get(PROBLEMS_SLUG);
  const relevant = Boolean(stationsLayer || tambonsLayer || problemsLayer);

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

  const [fcs, setFcs] = useState<Record<string, FeatureCollection>>({});
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const failedLoad = useCardLoadFailure();
  // The axis line, tagged with the line it was made from: a line loaded for another setting (e.g. the
  // built-in one just before the project switched to its own centreline) is never used.
  const builtinAxis = bySlug.get(AXIS_SLUG);
  const axisKey = own && clLayer && clRef
    ? `own:${clLayer.id}:${clLayer.updated_at}:${clRef.feature_index}:${clRef.reverse}`
    : `builtin:${builtinAxis?.id ?? ""}:${builtinAxis?.updated_at ?? ""}`;
  const [axisState, setAxisState] = useState<{ key: string; line: Position[] | null } | null>(null);
  const axisLine = axisState?.key === axisKey ? axisState.line : null;
  const ownLine = own ? axisLine : null;
  const wanted = useMemo(() => [stationsLayer, tambonsLayer, stationsLayer ? polesLayer : undefined].filter((l): l is Layer => Boolean(l)), [stationsLayer, tambonsLayer, polesLayer]);
  const key = wanted.map((l) => `${l.id}:${l.updated_at}`).join("|");
  useEffect(() => {
    if (!near || !relevant) return;
    let alive = true;
    // The axis line: the project's own centreline (the reference points are re-measured on it), else the
    // built-in alignment's main line (only needed to measure the poles; the points carry their own km).
    const builtin = builtinAxis;
    const k = axisKey;
    if (own && clLayer && clRef && stationsLayer) {
      loadCardLayer(project.id, clLayer, t("ldDashCanalLine"))
        .then((fc) => {
          if (!alive) return;
          const merged = toCenterline(fc.features[clRef.feature_index]);
          if (!merged) return;
          const c = merged.geometry.coordinates;
          setAxisState({ key: k, line: clRef.reverse ? [...c].reverse() : c });
        })
        .catch((err) => alive && failedLoad(clLayer, err));
    } else if (!own && stationsLayer && polesLayer && builtin) {
      loadCardLayer(project.id, builtin, t("ldDashCanalLine"))
        .then((fc) => alive && setAxisState({ key: k, line: longestLine(fc) }))
        .catch((err) => alive && failedLoad(builtin, err));
    } else setAxisState({ key: k, line: null });
    const labelOf = (slug: string | null | undefined) =>
      t(slug === CANAL_SLUG.tambons ? "ldDashTambons" : slug === CANAL_SLUG.poles ? "ldDashFloodPoles" : "ldDashProfile");
    for (const l of wanted) {
      loadCardLayer(project.id, l, labelOf(l.bundle_slug))
        .then((fc) => alive && setFcs((s) => ({ ...s, [l.bundle_slug!]: l.bundle_slug === CANAL_SLUG.stations ? mainLinePoints(fc) : fc })))
        .catch((err) => {
          if (!alive) return;
          setFailed((s) => ({ ...s, [l.bundle_slug!]: true }));
          failedLoad(l, err);
        });
    }
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [near, relevant, own, project.id, axisKey, key]);

  const ownMetric = useMemo(() => (own && ownLine && ownLine.length > 1 ? metricLine(ownLine) : null), [own, ownLine]);

  /** Reference points on the axis, sorted by km; with the number dropped (own centreline only). */
  const axis = useMemo(() => {
    const fc = fcs[CANAL_SLUG.stations];
    if (!fc) return null;
    if (own && !ownMetric) return null; // own centreline still loading
    const rows: Station[] = [];
    let dropped = 0;
    let total = 0;
    for (const f of fc.features) {
      const p = (f.properties ?? {}) as Record<string, unknown>;
      const builtinKm = num(p[F.km]);
      let km = builtinKm;
      if (ownMetric) {
        const pos = anchor(f);
        if (!pos) continue;
        total += 1;
        const r = ownMetric.nearest(pos);
        if (r.offset_m > OWN_LINE_MAX_M) {
          dropped += 1;
          continue;
        }
        km = r.chainage_m / 1000;
      } else {
        total += 1;
      }
      if (km === null) continue;
      rows.push({
        km,
        builtinKm,
        elev: num(p[F.elev]),
        tcode: text(p[F.tcode]),
        tname: text(p[F.tname]),
        unosat: yesNo(p[F.unosat]),
        gistda: yesNo(p[F.gistda]),
        dBase: num(p[F.dBase]),
        dDredged: num(p[F.dDredged]),
      });
    }
    rows.sort((a, b) => a.km - b.km);
    const lengthKm = ownMetric ? ownMetric.length / 1000 : Math.max(0, ...rows.map((r) => r.km));
    return { rows, dropped, total, lengthKm, usable: total > 0 && dropped * 2 <= total && rows.length > 1 };
  }, [fcs, own, ownMetric]);

  if (!relevant) return null;
  // Upstream order of the tambons comes from the reference points: wait for them; without them
  // (no such layer, or it failed) the tambon card says it is ordered by tambon code instead.
  const stationsOrder: "loading" | "ok" | "none" = !stationsLayer || failed[CANAL_SLUG.stations] ? "none" : fcs[CANAL_SLUG.stations] ? "ok" : "loading";
  const segments = project.settings.segments ?? [];
  const showStationCards = Boolean(axis?.usable);
  // The reference points do not describe the project's own centreline (most are over 50 m from it): the
  // profile and flood cards are left out, and a note says why (not while anything is still loading).
  const axisMismatch = Boolean(stationsLayer && axis && !axis.usable && axis.total > 0 && axis.dropped * 2 > axis.total);
  const colorOf = (slug: string, fallback: string) => {
    const c = bySlug.get(slug)?.style?.color;
    return typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c) ? c : fallback;
  };
  const bands = { unosat: colorOf(CANAL_SLUG.unosat, UNOSAT_FALLBACK), gistda: colorOf(CANAL_SLUG.gistda, GISTDA_FALLBACK) };
  return (
    <div className="space-y-4" data-testid="canal-cards">
      <div ref={sentinel} className="h-px" aria-hidden />
      {showStationCards && axis && stationsLayer && (
        <ProfileCard rows={axis.rows} lengthKm={axis.lengthKm} segments={segments} layer={stationsLayer} standIn={!own} dropped={axis.dropped} bands={bands} />
      )}
      {axisMismatch && axis && (
        <div className={cx(cardCls, "p-4 space-y-1.5 text-sm text-slate-700 min-w-0")} role="note" data-testid="canal-axis-mismatch">
          <p><KeepNote text={t("cpAxisMismatch", { n: axis.dropped, total: axis.total })} /></p>
          <p className="text-xs text-slate-600"><KeepNote text={t("cpAxisFix", { tab: t("tab_layers"), action: t("setCenterline") })} /></p>
        </div>
      )}
      {showStationCards && axis && (
        <FloodCard rows={axis.rows} lengthKm={axis.lengthKm} poles={polesLayer ? fcs[CANAL_SLUG.poles] ?? null : null} polesLayer={polesLayer ?? null} axisLine={axisLine} bands={bands} standIn={!own} />
      )}
      {tambonsLayer && fcs[CANAL_SLUG.tambons] && (stationsOrder !== "loading") && (
        <TambonCard tambons={fcs[CANAL_SLUG.tambons]} stations={stationsOrder === "ok" ? fcs[CANAL_SLUG.stations] : null} points={points} layer={tambonsLayer} />
      )}
      {problemsLayer && near && <ProblemsSlot />}
    </div>
  );
}

// ------------------------------------------------------------------ shared chart pieces
function Toggle({ on, onChange, children, color }: { on: boolean; onChange: (v: boolean) => void; children: React.ReactNode; color?: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => onChange(!on)}
      className={cx(
        "min-h-11 px-3 rounded-full border text-sm font-medium inline-flex items-center gap-1.5 transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1",
        on ? "bg-emerald-50 border-emerald-600 text-emerald-900" : "bg-white border-slate-300 text-slate-700 hover:bg-slate-50",
      )}
    >
      <span className={cx("w-4 h-4 rounded border flex items-center justify-center shrink-0", on ? "bg-emerald-600 border-emerald-600" : "border-slate-400 bg-white")} aria-hidden>
        {on && <svg width="10" height="10" viewBox="0 0 10 10"><path d="M1.5 5.2 4 7.5 8.5 2.5" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>}
      </span>
      {color && <span className="w-3 h-3 rounded-sm shrink-0" style={{ backgroundColor: color }} aria-hidden />}
      {children}
    </button>
  );
}

/** Runs of consecutive points with a value (never joined across a gap or a missing value). */
function runs(rows: Station[], get: (s: Station) => number | null): { km: number; v: number; i: number }[][] {
  const out: { km: number; v: number; i: number }[][] = [];
  let cur: { km: number; v: number; i: number }[] = [];
  rows.forEach((r, i) => {
    const v = get(r);
    const prev = rows[i - 1];
    if (v === null || (prev && r.km - prev.km > JOIN_KM)) {
      if (cur.length) out.push(cur);
      cur = [];
    }
    if (v !== null) cur.push({ km: r.km, v, i });
  });
  if (cur.length) out.push(cur);
  return out;
}

/** Stretches of the axis [a, b] km without a value (before the first, between runs, after the last). */
function gaps(runsList: { km: number }[][], lengthKm: number): [number, number][] {
  const out: [number, number][] = [];
  let at = 0;
  for (const r of runsList) {
    if (r[0].km - at > 0.05) out.push([at, r[0].km]);
    at = r[r.length - 1].km;
  }
  if (lengthKm - at > 0.05) out.push([at, lengthKm]);
  return out;
}

function niceStep(range: number, target: number) {
  const raw = range / Math.max(1, target);
  const p = 10 ** Math.floor(Math.log10(raw || 1));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? 10 * p;
}

// ------------------------------------------------------------------ 1. ground profile
function ProfileCard({
  rows, lengthKm, segments, layer, standIn, dropped, bands,
}: {
  rows: Station[];
  lengthKm: number;
  segments: Segment[];
  layer: Layer;
  standIn: boolean;
  dropped: number;
  bands: { unosat: string; gistda: string };
}) {
  const { t, lang } = useT();
  const [showFlood, setShowFlood] = useState(false);
  const [showDepth, setShowDepth] = useState(false);
  const [sel, setSel] = useState<number | null>(null);
  const hasSat = rows.some((r) => r.unosat !== null || r.gistda !== null);
  const hasDepth = rows.some((r) => r.dBase !== null || r.dDredged !== null);
  const elevRuns = useMemo(() => runs(rows, (r) => r.elev), [rows]);
  const withElev = rows.filter((r) => r.elev !== null);
  const lo = withElev.reduce<Station | null>((m, r) => (m === null || r.elev! < m.elev! ? r : m), null);
  const hi = withElev.reduce<Station | null>((m, r) => (m === null || r.elev! > m.elev! ? r : m), null);
  const first = withElev[0];
  const last = withElev[withElev.length - 1];
  const s = sel !== null ? rows[sel] : null;
  const tableRows = useMemo(() => {
    const out: Station[] = [];
    for (let k = 0; k <= Math.floor(lengthKm + 1e-6); k += 1) {
      let best: Station | null = null;
      for (const r of rows) if (Math.abs(r.km - k) <= 0.06 && (!best || Math.abs(r.km - k) < Math.abs(best.km - k))) best = r;
      if (best) out.push(best);
    }
    return out;
  }, [rows, lengthKm]);
  // One row per kilometre: 5 a page.
  const tablePage = usePaged(tableRows, 5);
  const tambon = (r: Station) => (r.tname ? t("cpTambon", { name: r.tname }) : "–");
  const sat = (r: Station) => [r.unosat && "UNOSAT", r.gistda && "GISTDA"].filter(Boolean).join(", ") || (r.unosat === null && r.gistda === null ? "–" : t("cpNo"));
  const table = (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">{t("cpTable")}</caption>
        <thead>
          <tr className="text-left text-xs text-slate-500 border-b border-slate-200">
            <th scope="col" className="py-1.5 pr-2 font-semibold text-right">{t("cpColKm")}</th>
            <th scope="col" className="py-1.5 pr-2 font-semibold text-right"><KeepNote text={t("cpColElev")} /></th>
            <th scope="col" className="py-1.5 pr-2 font-semibold">{t("cpColTambon")}</th>
            {hasSat && <th scope="col" className="py-1.5 pr-2 font-semibold"><KeepNote text={t("cpColSat")} /></th>}
            {hasDepth && <th scope="col" className="py-1.5 pr-2 font-semibold text-right"><KeepNote text={t("cpBaseline")} /></th>}
            {hasDepth && <th scope="col" className="py-1.5 font-semibold text-right"><KeepNote text={t("cpDredged")} /></th>}
          </tr>
        </thead>
        <tbody>
          {tablePage.shown.map((r) => (
            <tr key={r.km} className="border-b border-slate-100">
              <td className="py-1.5 pr-2 text-right tabular-nums whitespace-nowrap">{station(r.km, lang)}</td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{r.elev === null ? <span className="text-slate-500">{t("cpNoData")}</span> : fmt(r.elev)}</td>
              <td className="py-1.5 pr-2 whitespace-nowrap">{tambon(r)}</td>
              {hasSat && <td className="py-1.5 pr-2 whitespace-nowrap">{sat(r)}</td>}
              {hasDepth && <td className="py-1.5 pr-2 text-right tabular-nums">{fmt(r.dBase)}</td>}
              {hasDepth && <td className="py-1.5 text-right tabular-nums">{fmt(r.dDredged)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {tablePage.pager && (
        <div className="pt-2">
          <Pager page={tablePage.page} pages={tablePage.pages} countText={t("pagerItems", { n: tableRows.length })} onPage={tablePage.setPage} label={t("cpTable")} prevAria={t("pagerPrevAria")} nextAria={t("pagerNextAria")} testId="cp-table" />
        </div>
      )}
    </div>
  );
  return (
    <Card title={t("cpTitle")} testId="canal-profile-card">
      {(hasSat || hasDepth) && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("cpShow")}>
          <span className="text-xs text-slate-600">{t("cpShow")}</span>
          {hasSat && <Toggle on={showFlood} onChange={setShowFlood}>{t("cpShowFlood")}</Toggle>}
          {hasDepth && <Toggle on={showDepth} onChange={setShowDepth}>{t("cpShowDepth")}</Toggle>}
        </div>
      )}
      <ProfileChart
        rows={rows}
        lengthKm={lengthKm}
        segments={segments}
        elevRuns={elevRuns}
        showFlood={showFlood && hasSat}
        showDepth={showDepth && hasDepth}
        bands={bands}
        sel={sel}
        onSel={setSel}
        ariaLabel={
          lo && hi && first && last
            ? t("cpChartAria", { a: station(first.km, lang), b: station(last.km, lang), min: fmt(lo.elev), kmin: station(lo.km, lang), max: fmt(hi.elev), kmax: station(hi.km, lang) })
            : t("cpTitle")
        }
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-700">
        <span className="inline-flex items-center gap-1.5"><svg width="16" height="8" aria-hidden><line x1="1" x2="15" y1="4" y2="4" stroke={ELEV} strokeWidth="2" strokeLinecap="round" /></svg>{t("cpElevUnit")}</span>
        <span className="inline-flex items-center gap-1.5"><svg width="14" height="10" aria-hidden><rect x="0.5" y="0.5" width="13" height="9" rx="2" fill="url(#cp-nodata-key)" stroke="#cbd5e1" /><defs><pattern id="cp-nodata-key" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="4" height="4" fill="#f8fafc" /><line x1="0" y1="0" x2="0" y2="4" stroke="#cbd5e1" strokeWidth="1.5" /></pattern></defs></svg>{t("cpNoData")}</span>
        {showFlood && hasSat && (
          <>
            <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm" style={{ backgroundColor: bands.unosat }} aria-hidden />{t("cpBandUnosat")}</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm" style={{ backgroundColor: bands.gistda }} aria-hidden />{t("cpBandGistda")}</span>
          </>
        )}
        {showDepth && hasDepth && (
          <>
            <span className="inline-flex items-center gap-1.5"><svg width="16" height="8" aria-hidden><line x1="1" x2="15" y1="4" y2="4" stroke={DEPTH_BASE} strokeWidth="2" strokeLinecap="round" /></svg>{t("cpBaseline")}</span>
            <span className="inline-flex items-center gap-1.5"><svg width="16" height="8" aria-hidden><line x1="1" x2="15" y1="4" y2="4" stroke={DEPTH_DREDGED} strokeWidth="2" strokeDasharray="4 2.5" /></svg>{t("cpDredged")}</span>
          </>
        )}
      </div>
      <div className="min-h-[3.25rem] rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm" aria-live="polite" data-testid="canal-profile-selected">
        {s ? (
          <>
            <div className="font-semibold text-slate-900 tabular-nums">
              {t("cpSelected", { km: station(s.km, lang), elev: s.elev === null ? t("cpNoData") : t("cpMetres", { v: fmt(s.elev) }), tambon: tambon(s) })}
            </div>
            {(showFlood || showDepth) && (
              <div className="text-slate-700 tabular-nums">
                {[
                  showFlood && hasSat && `${t("cpColSat")}: ${sat(s)}`,
                  showDepth && hasDepth && (s.dBase === null && s.dDredged === null
                    ? `${t("cpDepthTitle")}: ${t("cpOutsideModel")}`
                    : `${t("cpBaseline")} ${s.dBase === null ? t("cpNoData") : t("cpMetres", { v: fmt(s.dBase) })} · ${t("cpDredged")} ${s.dDredged === null ? t("cpNoData") : t("cpMetres", { v: fmt(s.dDredged) })}`),
                ].filter(Boolean).join(" · ")}
              </div>
            )}
          </>
        ) : (
          <span className="text-slate-500">{t("cpHint")}</span>
        )}
      </div>
      {standIn && <p className="text-xs text-slate-600" data-testid="canal-axis-note">{t("wqAxisStandIn")}</p>}
      {dropped > 0 && <p className="text-xs text-slate-600">{t("cpDropped", { n: dropped })}</p>}
      <details className="rounded-xl border border-slate-200" data-testid="canal-profile-table">
        <summary className="min-h-11 flex items-center px-3 text-sm font-semibold text-slate-800 cursor-pointer">{t("cpTable")}</summary>
        <div className="px-2 pb-2">{table}</div>
      </details>
      <div className="space-y-1 text-xs text-slate-500">
        {layer.description && <p className="whitespace-pre-line break-words">{layer.description}</p>}
        {layer.source && <p className="break-words">{t("cpSource", { v: layer.source })}</p>}
      </div>
    </Card>
  );
}

function ProfileChart({
  rows, lengthKm, segments, elevRuns, showFlood, showDepth, bands, sel, onSel, ariaLabel,
}: {
  rows: Station[];
  lengthKm: number;
  segments: Segment[];
  elevRuns: { km: number; v: number; i: number }[][];
  showFlood: boolean;
  showDepth: boolean;
  bands: { unosat: string; gistda: string };
  sel: number | null;
  onSel: (i: number | null) => void;
  ariaLabel: string;
}) {
  const { t, lang } = useT();
  const { ref, width } = useElementWidth<HTMLDivElement>();
  const patternId = useId().replace(/:/g, "");
  const summaryId = useId();
  const left = 40;
  const right = 10;
  const top = 18;
  const elevH = 150;
  const w = Math.max(0, width - left - right);
  const x = (km: number) => left + (Math.max(0, Math.min(lengthKm, km)) / (lengthKm || 1)) * w;
  const vals = elevRuns.flat().map((p) => p.v);
  const vMin = vals.length ? Math.min(...vals) : 0;
  const vMax = vals.length ? Math.max(...vals) : 1;
  const step = niceStep(Math.max(1, vMax - vMin), 4);
  const yLo = Math.floor(vMin / step) * step;
  const yHi = Math.max(yLo + step, Math.ceil(vMax / step) * step);
  const y = (v: number) => top + elevH - ((v - yLo) / (yHi - yLo)) * elevH;
  const yTicks = Array.from({ length: Math.round((yHi - yLo) / step) + 1 }, (_, i) => yLo + i * step);
  const noData = gaps(elevRuns, lengthKm);
  // Flood bands under the elevation chart, then (optionally) the depth chart, then the shared x axis.
  let at = top + elevH + 10;
  const floodY = at;
  if (showFlood) at += 2 * 12 + 6;
  const depthTop = at + 16;
  const depthH = 72;
  if (showDepth) at = depthTop + depthH + 8;
  const segY = at;
  const axisY = segY + 9;
  const H = axisY + 36;
  const depthVals = rows.flatMap((r) => [r.dBase, r.dDredged]).filter((v): v is number => v !== null);
  const dMax = Math.max(0.5, ...depthVals);
  const dStep = niceStep(dMax, 3);
  const dHi = Math.ceil(dMax / dStep) * dStep;
  const yd = (v: number) => depthTop + depthH - (v / dHi) * depthH;
  const dTicks = Array.from({ length: Math.round(dHi / dStep) + 1 }, (_, i) => i * dStep);
  const pxPerKm = w / (lengthKm || 1);
  const every = [1, 2, 5, 10, 20, 50].find((n) => n * pxPerKm >= 30) ?? 100;
  const ticks = Array.from({ length: Math.floor(lengthKm / every) + 1 }, (_, i) => i * every);
  const path = (pts: { km: number; v: number }[], yy: (v: number) => number) => pts.map((p, i) => `${i ? "L" : "M"}${x(p.km).toFixed(1)},${yy(p.v).toFixed(1)}`).join("");
  const stretches = (test: (r: Station) => boolean | null): [number, number][] => {
    const out: [number, number][] = [];
    let start: number | null = null;
    rows.forEach((r, i) => {
      const prev = rows[i - 1];
      const on = test(r) === true;
      if (start !== null && (!on || (prev && r.km - prev.km > JOIN_KM))) {
        out.push([start, prev ? prev.km : r.km]);
        start = null;
      }
      if (on && start === null) start = r.km;
    });
    if (start !== null) out.push([start, rows[rows.length - 1].km]);
    // a single point stands for ±50 m
    return out.map(([a, b]) => [Math.max(0, a - 0.05), Math.min(lengthKm, b + 0.05)]);
  };
  const nearestIndex = (clientX: number, el: Element) => {
    const r = el.getBoundingClientRect();
    const km = ((clientX - r.left - left) / (w || 1)) * lengthKm;
    let best = 0;
    for (let i = 1; i < rows.length; i += 1) if (Math.abs(rows[i].km - km) < Math.abs(rows[best].km - km)) best = i;
    return best;
  };
  const onPointer = (e: PointerEvent<SVGSVGElement>) => onSel(nearestIndex(e.clientX, e.currentTarget));
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    const n = rows.length;
    if (!n) return;
    const cur = sel ?? -1;
    const big = e.shiftKey ? 10 : 1;
    let next: number | null = null;
    if (e.key === "ArrowRight") next = Math.min(n - 1, cur + big);
    else if (e.key === "ArrowLeft") next = Math.max(0, cur < 0 ? 0 : cur - big);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = n - 1;
    else if (e.key === "Escape") return onSel(null);
    if (next === null) return;
    e.preventDefault();
    onSel(next);
  };
  const s = sel !== null ? rows[sel] : null;
  return (
    <div ref={ref} className="w-full" data-testid="canal-profile-chart">
      <p id={summaryId} className="sr-only">{ariaLabel}</p>
      {width > 0 && (
        <svg
          width={width}
          height={H}
          role="slider"
          aria-label={t("cpSliderName")}
          aria-describedby={summaryId}
          aria-orientation="horizontal"
          aria-valuemin={0}
          aria-valuemax={lengthKm}
          aria-valuenow={s ? Math.round(s.km * 100) / 100 : 0}
          aria-valuetext={s ? t("cpSliderValue", { km: station(s.km, lang) }) : t("cpSliderNone")}
          tabIndex={0}
          className="block select-none touch-pan-y rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          onPointerMove={onPointer}
          onPointerDown={onPointer}
          onKeyDown={onKey}
        >
          <defs>
            <pattern id={patternId} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" fill="#f8fafc" />
              <line x1="0" y1="0" x2="0" y2="6" stroke="#e2e8f0" strokeWidth="2" />
            </pattern>
          </defs>
          <g aria-hidden>
            <text x={left} y={top - 6} fontSize={11} fontWeight={700} fill="#334155">{t("cpElevUnit")}</text>
            {yTicks.map((v) => (
              <g key={v}>
                <line x1={left} x2={left + w} y1={y(v)} y2={y(v)} stroke="#e2e8f0" />
                <text x={left - 4} y={y(v) + 3.5} fontSize={10} textAnchor="end" fill="#64748b" className="tabular-nums">{v.toLocaleString("th-TH")}</text>
              </g>
            ))}
            {noData.map(([a, b], i) => (
              <g key={i} data-testid="canal-nodata">
                <rect x={x(a)} y={top} width={Math.max(0, x(b) - x(a))} height={elevH} fill={`url(#${patternId})`} />
                {x(b) - x(a) > 54 && (
                  <text x={(x(a) + x(b)) / 2} y={top + elevH / 2} fontSize={10.5} textAnchor="middle" fill="#64748b">{t("cpNoData")}</text>
                )}
              </g>
            ))}
            {elevRuns.map((r, i) =>
              r.length > 1 ? (
                <path key={i} d={path(r, y)} fill="none" stroke={ELEV} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              ) : (
                <circle key={i} cx={x(r[0].km)} cy={y(r[0].v)} r={2} fill={ELEV} />
              ),
            )}
            {showFlood && (
              <>
                {([["unosat", t("cpBandUnosat")], ["gistda", t("cpBandGistda")]] as const).map(([k, label], bi) => {
                  const yy = floodY + bi * 12;
                  return (
                    <g key={k} data-testid={`canal-band-${k}`}>
                      <rect x={left} y={yy} width={w} height={8} rx={2} fill="#f1f5f9" />
                      {stretches((r) => r[k]).map(([a, b], i) => (
                        <rect key={i} x={x(a)} y={yy} width={Math.max(1.5, x(b) - x(a))} height={8} rx={2} fill={bands[k]} />
                      ))}
                      <text x={left - 4} y={yy + 7.5} fontSize={9.5} textAnchor="end" fill="#475569">{k === "unosat" ? "UNOSAT" : "GISTDA"}</text>
                      <title>{label}</title>
                    </g>
                  );
                })}
              </>
            )}
            {showDepth && (
              <g data-testid="canal-depth-chart">
                <text x={left} y={depthTop - 6} fontSize={11} fontWeight={700} fill="#334155">{t("cpDepthTitle")}</text>
                {dTicks.map((v) => (
                  <g key={v}>
                    <line x1={left} x2={left + w} y1={yd(v)} y2={yd(v)} stroke="#e2e8f0" />
                    <text x={left - 4} y={yd(v) + 3.5} fontSize={10} textAnchor="end" fill="#64748b" className="tabular-nums">{v.toLocaleString("th-TH", { maximumFractionDigits: 2 })}</text>
                  </g>
                ))}
                {gaps(runs(rows, (r) => r.dBase), lengthKm).map(([a, b], i) => (
                  <rect key={i} x={x(a)} y={depthTop} width={Math.max(0, x(b) - x(a))} height={depthH} fill={`url(#${patternId})`} />
                ))}
                {runs(rows, (r) => r.dBase).map((r, i) => (r.length > 1 ? <path key={`b${i}`} d={path(r, yd)} fill="none" stroke={DEPTH_BASE} strokeWidth={2} strokeLinejoin="round" /> : null))}
                {runs(rows, (r) => r.dDredged).map((r, i) => (r.length > 1 ? <path key={`d${i}`} d={path(r, yd)} fill="none" stroke={DEPTH_DREDGED} strokeWidth={2} strokeDasharray="5 3" strokeLinejoin="round" /> : null))}
              </g>
            )}
            {/* segment band under the x axis, as on the water-quality card */}
            {segments.map((sg) => (
              <rect key={sg.key} x={x(sg.start_m / 1000)} y={segY} width={Math.max(0, x(sg.end_m / 1000) - x(sg.start_m / 1000))} height={5} fill={sg.color} rx={1.5} />
            ))}
            <line x1={left} x2={left + w} y1={axisY} y2={axisY} stroke="#94a3b8" />
            {ticks.map((k) => (
              <g key={k}>
                <line x1={x(k)} x2={x(k)} y1={axisY} y2={axisY + 4} stroke="#64748b" />
                <text x={x(k)} y={axisY + 15} fontSize={10.5} textAnchor="middle" fill="#334155" className="tabular-nums">{k}</text>
              </g>
            ))}
            <text x={left + w / 2} y={axisY + 31} fontSize={10.5} textAnchor="middle" fill="#64748b">{t("wqKmAxis")}</text>
            {s && (
              <g data-testid="canal-crosshair">
                <line x1={x(s.km)} x2={x(s.km)} y1={top} y2={axisY} stroke="#0f172a" strokeOpacity={0.45} strokeWidth={1} />
                {s.elev !== null && <circle cx={x(s.km)} cy={y(s.elev)} r={4.5} fill={ELEV} stroke="#ffffff" strokeWidth={2} />}
                {showDepth && s.dBase !== null && <circle cx={x(s.km)} cy={yd(s.dBase)} r={4} fill={DEPTH_BASE} stroke="#ffffff" strokeWidth={2} />}
                {showDepth && s.dDredged !== null && <circle cx={x(s.km)} cy={yd(s.dDredged)} r={4} fill={DEPTH_DREDGED} stroke="#ffffff" strokeWidth={2} />}
              </g>
            )}
          </g>
        </svg>
      )}
      {showDepth && (
        <span className="sr-only">
          {t("cpDepthAria", {
            a: fmt(Math.max(0, ...rows.map((r) => r.dBase ?? 0))),
            b: fmt(Math.max(0, ...rows.map((r) => r.dDredged ?? 0))),
          })}
        </span>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ 2. flood October 2567
function FloodCard({
  rows, lengthKm, poles, polesLayer, axisLine, bands, standIn,
}: {
  rows: Station[];
  lengthKm: number;
  poles: FeatureCollection | null;
  polesLayer: Layer | null;
  axisLine: Position[] | null;
  bands: { unosat: string; gistda: string };
  standIn: boolean;
}) {
  const { t, lang } = useT();
  const L = lengthKm || 1;
  const sat = (["unosat", "gistda"] as const)
    .map((k) => ({ k, ...lengthWhere(rows, (r) => r[k]) }))
    .filter((r) => r.known);
  const model = ([["dBase", t("cpBaseline"), DEPTH_BASE], ["dDredged", t("cpDredged"), DEPTH_DREDGED]] as const)
    .map(([k, label, color]) => {
      const wet = lengthWhere(rows, (r) => (r[k] === null ? null : r[k]! >= WET_M));
      const outside = lengthWhere(rows, (r) => r[k] === null);
      const vals = rows.map((r) => r[k]).filter((v): v is number => v !== null);
      return { k, label, color, wet: wet.km, outside: outside.km, max: vals.length ? Math.max(...vals) : null, known: vals.length > 0 };
    })
    .filter((m) => m.known);

  // Poles: measured on the axis line (the project's own centreline, else the built-in alignment's main
  // line, the same line the reference points' km were measured on).
  const poleRows = useMemo(() => {
    if (!poles || !axisLine || axisLine.length < 2) return null;
    const metric = metricLine(axisLine);
    const out: { name: string; km: number; depth: number | null }[] = [];
    for (const f of poles.features) {
      const pos = anchor(f);
      if (!pos) continue;
      const r = metric.nearest(pos);
      if (r.offset_m > POLE_NEAR_M) continue;
      const p = (f.properties ?? {}) as Record<string, unknown>;
      out.push({ name: featureName(f, "–", polesLayer?.style), km: r.chainage_m / 1000, depth: num(p[F.poleDepth]) });
    }
    return out;
  }, [poles, axisLine, polesLayer?.style]);
  const depths = (poleRows ?? []).map((p) => p.depth).filter((v): v is number => v !== null);
  const deepest = [...(poleRows ?? [])].filter((p) => p.depth !== null).sort((a, b) => b.depth! - a.depth!).slice(0, 5);
  const noDepth = (poleRows ?? []).filter((p) => p.depth === null).length;

  return (
    <Card title={t("fcTitle")} testId="canal-flood-card">
      {sat.length > 0 && (
        <section className="space-y-2" aria-label={t("fcSatHead")}>
          <h3 className="text-xs font-bold text-slate-700">{t("fcSatHead")}</h3>
          <div className="grid grid-cols-2 gap-2" data-testid="flood-sat">
            {sat.map((r) => (
              <div key={r.k} className="rounded-xl bg-slate-50 p-2.5 min-w-0" data-testid={`flood-sat-${r.k}`}>
                <div className="flex items-center gap-1.5 text-xs text-slate-600">
                  <span className="w-3 h-3 rounded-sm shrink-0" style={{ backgroundColor: bands[r.k] }} aria-hidden />
                  {r.k === "unosat" ? "UNOSAT" : "GISTDA"}
                </div>
                <div className="text-2xl font-bold text-slate-900">{t("fcSatKm", { km: fmt(r.km, 1) })}</div>
                <div className="text-xs text-slate-600">{t("fcSatShare", { pct: pct(r.km / L) })}</div>
              </div>
            ))}
          </div>
          <p className="text-xs text-slate-500">{t("fcSatNote")}</p>
        </section>
      )}
      {poles && poleRows && (
        <section className="space-y-2 border-t border-slate-100 pt-3" aria-label={t("fcPolesHead")} data-testid="flood-poles">
          <h3 className="text-xs font-bold text-slate-700">{t("fcPolesHead")}</h3>
          {poleRows.length === 0 ? (
            <p className="text-sm text-slate-600">{t("fcPolesNone")}</p>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl bg-slate-50 p-2.5 min-w-0">
                  <div className="text-xs text-slate-600 leading-snug">{t("fcPolesCount")}</div>
                  <div className="text-2xl font-bold text-slate-900" data-testid="flood-poles-count">{poleRows.length}</div>
                </div>
                <div className="rounded-xl bg-slate-50 p-2.5 min-w-0">
                  <div className="text-xs text-slate-600 leading-snug">{t("fcPolesMedian")}</div>
                  <div className="text-2xl font-bold text-slate-900" data-testid="flood-poles-median">{depths.length ? fmt(median(depths)) : "–"}</div>
                  <div className="text-xs text-slate-500">{t("cpMetres", { v: "" }).trim()}</div>
                </div>
                <div className="rounded-xl bg-slate-50 p-2.5 min-w-0">
                  <div className="text-xs text-slate-600 leading-snug">{t("fcPolesMax")}</div>
                  <div className="text-2xl font-bold text-slate-900" data-testid="flood-poles-max">{depths.length ? fmt(Math.max(...depths)) : "–"}</div>
                  <div className="text-xs text-slate-500">{t("cpMetres", { v: "" }).trim()}</div>
                </div>
              </div>
              {deepest.length > 0 && (
                <div>
                  <div className="text-xs font-semibold text-slate-700">{t("fcDeepest", { n: deepest.length })}</div>
                  <ol className="mt-1 divide-y divide-slate-100 text-sm" data-testid="flood-poles-deepest">
                    {deepest.map((p, i) => (
                      <li key={i} className="flex items-baseline gap-2 py-1.5">
                        <span className="w-4 shrink-0 text-xs text-slate-500 tabular-nums">{i + 1}</span>
                        <span className="min-w-0 flex-1 break-words leading-snug">{t("fcPoleRow", { name: p.name, km: station(p.km, lang) })}</span>
                        <span className="shrink-0 font-semibold tabular-nums">{t("cpMetres", { v: fmt(p.depth) })}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
              {noDepth > 0 && <p className="text-xs text-slate-500">{t("fcPolesNoDepth", { n: noDepth })}</p>}
              {polesLayer?.source && <p className="text-xs text-slate-500 break-words">{t("cpSource", { v: polesLayer.source })}</p>}
            </>
          )}
        </section>
      )}
      {model.length > 0 && (
        <section className="space-y-2 border-t border-slate-100 pt-3" aria-label={t("fcModelHead")} data-testid="flood-model">
          <h3 className="text-xs font-bold text-slate-700">{t("fcModelHead")}</h3>
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-xs leading-relaxed text-amber-900">{t("fcModelCaveat")}</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {model.map((m) => (
              <div key={m.k} className="rounded-xl bg-slate-50 p-2.5 min-w-0" data-testid={`flood-model-${m.k}`}>
                <div className="flex items-center gap-1.5 text-xs text-slate-600">
                  <svg width="16" height="8" aria-hidden><line x1="1" x2="15" y1="4" y2="4" stroke={m.color} strokeWidth="2" strokeDasharray={m.k === "dDredged" ? "4 2.5" : undefined} /></svg>
                  {m.label}
                </div>
                <div className="text-lg font-bold text-slate-900 leading-snug">{t("fcModelWet", { pct: pct(m.wet / L) })}</div>
                <div className="text-xs text-slate-600">
                  {m.max !== null && t("fcModelMax", { v: fmt(m.max) })}
                  {m.outside > 0.05 && <span className="block">{t("fcModelOutside", { pct: pct(m.outside / L) })}</span>}
                </div>
              </div>
            ))}
          </div>
          <p className="text-xs text-slate-500">{t("fcModelRule")}</p>
        </section>
      )}
      {standIn && <p className="text-xs text-slate-600">{t("wqAxisStandIn")}</p>}
    </Card>
  );
}

// ------------------------------------------------------------------ 3. per tambon
function TambonCard({ tambons, stations, points, layer }: { tambons: FeatureCollection; stations: FeatureCollection | null; points: Point[] | null; layer: Layer }) {
  const { t } = useT();
  // `stations` null: the reference points are not available, so the upstream order cannot be known and
  // the rows are ordered by tambon code (and the caption says so).
  const upstream = stations !== null;
  const rows = useMemo(() => {
    // Upstream order: the smallest km of the reference points in each tambon (built-in alignment).
    const firstKm = new Map<string, number>();
    for (const f of stations?.features ?? []) {
      const p = (f.properties ?? {}) as Record<string, unknown>;
      const code = text(p[F.tcode]);
      const km = num(p[F.km]);
      if (!code || km === null) continue;
      firstKm.set(code, Math.min(firstKm.get(code) ?? Infinity, km));
    }
    return tambons.features
      .map((f, i) => {
        const p = (f.properties ?? {}) as Record<string, unknown>;
        return {
          f, i,
          code: text(p[F.tcode]),
          name: text(p[F.tname]) || "–",
          amphoe: text(p[F.tbAmphoe]),
          passes: p[F.tbPasses] === "ใช่",
          km: num(p[F.tbKm]),
          pop: num(p[F.tbPop]),
          houses: num(p[F.tbHouses]) ?? num(p[F.tbHousesOld]),
          flood: num(p[F.tbFloodRai]),
        };
      })
      .filter((r) => r.passes)
      .sort((a, b) =>
        stations
          ? (firstKm.get(a.code) ?? Infinity) - (firstKm.get(b.code) ?? Infinity) || a.i - b.i
          : a.code.localeCompare(b.code, "th") || a.name.localeCompare(b.name, "th") || a.i - b.i,
      );
  }, [tambons, stations]);

  const counts = useMemo(() => {
    if (!points) return null;
    const polys = rows.map((r) => {
      const g = r.f.geometry;
      if (!g || (g.type !== "Polygon" && g.type !== "MultiPolygon")) return null;
      const feat = r.f as Feature<Polygon | MultiPolygon>;
      return { feat, bbox: turf.bbox(feat) };
    });
    const per = rows.map(() => 0);
    let outside = 0;
    for (const p of points) {
      const pt = turf.point([p.lng, p.lat]);
      const i = polys.findIndex((q) => q && p.lng >= q.bbox[0] && p.lng <= q.bbox[2] && p.lat >= q.bbox[1] && p.lat <= q.bbox[3] && turf.booleanPointInPolygon(pt, q.feat));
      if (i >= 0) per[i] += 1;
      else outside += 1;
    }
    return { per, outside };
  }, [rows, points]);

  if (!rows.length) return null;
  // A total is given only when every row has the value; otherwise "–" and a note (never a silently low sum).
  const sum = (get: (r: (typeof rows)[number]) => number | null) => {
    const v = rows.map(get);
    return v.some((x) => x === null) ? null : v.reduce<number>((s, x) => s + (x ?? 0), 0);
  };
  const totals = { km: sum((r) => r.km), pop: sum((r) => r.pop), houses: sum((r) => r.houses) };
  const partial = totals.km === null || totals.pop === null || totals.houses === null;
  const ptsCell = (n: number | undefined) => (counts && n !== undefined ? n.toLocaleString("th-TH") : <span className="text-slate-400">…</span>);
  const order = upstream ? t("tbOrder") : t("tbOrderByCode");
  return (
    <Card title={t("tbTitle")} testId="canal-tambon-card">
      <p className="text-xs text-slate-600" data-testid="tambon-order">{order}</p>
      <table className="w-full text-sm table-fixed" data-testid="tambon-table">
        <caption className="sr-only">{order}</caption>
        <thead>
          <tr className="text-xs text-slate-600 border-b border-slate-200 align-bottom">
            {/* Fixed widths that leave the totals room on a 360 px phone (six-digit bold sums). */}
            <th scope="col" className="py-1.5 pr-1 text-left font-semibold w-[26%]">{t("tbColTambon")}</th>
            <th scope="col" className="py-1.5 px-0.5 text-right font-semibold w-[15%]">{t("tbColKm")}</th>
            <th scope="col" className="py-1.5 px-0.5 text-right font-semibold w-[21%]">{t("tbColPop")}</th>
            <th scope="col" className="py-1.5 px-0.5 text-right font-semibold w-[21%]">{t("tbColHouses")}</th>
            <th scope="col" className="py-1.5 pl-0.5 text-right font-semibold w-[17%]">{t("tbColPts")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={`${r.code}-${r.i}`} className="border-b border-slate-100 align-top">
              <th scope="row" className="py-1.5 pr-1 text-left font-normal">
                <span className="block leading-snug break-words">{r.name}</span>
                {r.amphoe && <span className="block text-xs leading-snug text-slate-500 break-words">{t("tbAmphoe", { name: r.amphoe })}</span>}
                {r.flood !== null && (
                  <span className="block text-xs leading-snug text-slate-500 break-words" data-testid="tambon-flood">
                    {/* "|" marks where the line may break: never inside น้ำท่วมซ้ำซาก at the narrow name column */}
                    {(r.flood > 0 ? t("tbFlood", { n: fmtInt(r.flood) }) : t("tbFloodNone")).split("|").map((s, k) => (
                      <span key={k}>
                        <span className="whitespace-nowrap">{s.trimEnd()}</span>
                        {s.endsWith(" ") ? " " : <wbr />}
                      </span>
                    ))}
                  </span>
                )}
              </th>
              <td className="py-1.5 px-0.5 text-right tabular-nums">{fmt(r.km)}</td>
              <td className="py-1.5 px-0.5 text-right tabular-nums">{fmtInt(r.pop)}</td>
              <td className="py-1.5 px-0.5 text-right tabular-nums">{fmtInt(r.houses)}</td>
              <td className="py-1.5 pl-0.5 text-right tabular-nums">{ptsCell(counts?.per[i])}</td>
            </tr>
          ))}
          <tr className="font-semibold" data-testid="tambon-total">
            <th scope="row" className="py-1.5 pr-1 text-left">{t("tbTotal")}</th>
            <td className="py-1.5 px-0.5 text-right tabular-nums">{fmt(totals.km)}</td>
            <td className="py-1.5 px-0.5 text-right tabular-nums">{fmtInt(totals.pop)}</td>
            <td className="py-1.5 px-0.5 text-right tabular-nums">{fmtInt(totals.houses)}</td>
            <td className="py-1.5 pl-0.5 text-right tabular-nums">{ptsCell(counts ? counts.per.reduce((a, b) => a + b, 0) : undefined)}</td>
          </tr>
        </tbody>
      </table>
      {partial && <p className="text-xs text-slate-600" data-testid="tambon-total-partial">{t("tbTotalPartial")}</p>}
      {counts === null && <p className="text-xs text-slate-500">{t("tbPointsLoading")}</p>}
      {counts && counts.outside > 0 && <p className="text-xs text-slate-600">{t("tbOutside", { n: counts.outside })}</p>}
      <div className="space-y-1 text-xs text-slate-500">
        <p>{t("tbNote")}</p>
        {rows.some((r) => r.flood !== null) && <p>{t("tbFloodNote")}</p>}
        {layer.source && <p className="break-words">{t("cpSource", { v: layer.source })}</p>}
      </div>
    </Card>
  );
}

// Project dashboard card (SPEC-B section 8): built only from the bundled layers the server returned, found by
// bundle_slug. Every number is computed here from the layer's GeoJSON; blank values stay blank and are counted
// as "n of N have a value"; groups are exactly the values found in the data (a blank group is shown as
// "(blank)", never merged into another one). Each block names the layer it comes from.
// The plan layers (works, existing works, phases) are another source (traced from the plan map) and are
// summarised apart from the project list, never added to it.
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { Feature, FeatureCollection, Position } from "geojson";
import { ArrowDown, ArrowUp, ExternalLink, MapPin, Route, Search } from "lucide-react";
import type { Layer, Project } from "../types";
import { useT, type StringKey } from "../strings";
import { fmtMillion, fmtNumber } from "../format";
import { cardCls, cx, inputCls } from "./ui";
import { AppSelect } from "@/components/ui/AppSelect";
import { anchor, loadCardLayer, num, useCardLoadFailure } from "./ReferenceCards";
import { Pager, usePaged } from "./Pager";

export const PD_SLUGS = {
  projects: "mae-kha-projects-2566-2570",
  lines: "mae-kha-project-work-lines-2566-2570",
  works: "mae-kha-plan-works",
  existing: "mae-kha-plan-existing-works",
  phases: "mae-kha-plan-phases",
} as const;

/** Property names as they are in the bundled GeoJSON (read from the files, 9 Dec). */
const P = {
  name: "ชื่อโครงการ",
  year: "ปีงบประมาณ",
  agency: "หน่วยงาน",
  strategy: "ยุทธศาสตร์",
  budget: "วงเงินงบประมาณ (บาท)",
  agreed: "ราคาที่ตกลง (บาท)",
  egp: "เลขที่โครงการ e-GP",
  link: "ลิงก์ภาษีไปไหน",
  certainty: "ความชัดเจนของตำแหน่ง",
  workType: "ประเภทงาน",
  status: "สถานะตามแผนที่",
  length: "ความยาว (ม.)",
  source: "ที่มา",
  phase: "ระยะ",
  phaseYears: "ช่วงปี พ.ศ.",
  phaseBudget: "งบประมาณทั้งระยะ (ล้านบาท)",
  phaseArea: "เนื้อที่รวมทั้งระยะ (ตร.กม.)",
} as const;

const BAR = "#047857";

export const str = (v: unknown): string => (v === null || v === undefined ? "" : String(v).trim());
const sumOf = (vals: (number | null)[]) => {
  const have = vals.filter((v): v is number => v !== null);
  return { sum: have.reduce((a, b) => a + b, 0), n: have.length };
};

// ------------------------------------------------------------------ loading the layers

/**
 * The bundled layers of `slugs` this project has (vector, by bundle_slug), the slugs it lacks, and their
 * bodies once loaded. Downloads start when the card is about to scroll into view, through the dashboard's
 * shared two-at-a-time queue and GeoJSON cache (as the other layer cards).
 */
export function useBundledLayers(projectId: string, layers: Layer[], slugs: readonly string[]) {
  const failed = useCardLoadFailure();
  const present = useMemo(() => {
    const m = new Map<string, Layer>();
    for (const l of layers) if (l.kind === "vector" && l.bundle_slug && slugs.includes(l.bundle_slug)) m.set(l.bundle_slug, l);
    return m;
  }, [layers, slugs]);
  const missing = useMemo(() => slugs.filter((s) => !present.has(s)), [slugs, present]);
  const sentinel = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (near || !present.size) return;
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { rootMargin: "600px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [near, present.size]);
  const [fcs, setFcs] = useState<Record<string, FeatureCollection>>({});
  const [errors, setErrors] = useState<Record<string, boolean>>({});
  const key = [...present.values()].map((l) => `${l.id}:${l.updated_at}`).join("|");
  useEffect(() => {
    if (!near) return;
    let alive = true;
    for (const [slug, l] of present) {
      loadCardLayer(projectId, l, l.name)
        .then((fc) => alive && setFcs((s) => ({ ...s, [slug]: fc })))
        .catch((err) => {
          if (!alive) return;
          failed(l, err);
          setErrors((s) => ({ ...s, [slug]: true }));
        });
    }
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [near, projectId, key]);
  return { present, missing, fcs, errors, sentinel };
}

// ------------------------------------------------------------------ small pieces

/** Horizontal bars with the numbers written (data-key / data-value for the UI tests). */
export function Bars({ rows, testId, color = BAR }: { rows: { key: string; label: string; value: number; sub?: string; color?: string }[]; testId: string; color?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-2" data-testid={testId}>
      {rows.map((r) => (
        <li key={r.key} data-key={r.key} data-value={r.value}>
          <div className="flex items-baseline justify-between gap-2 text-sm">
            <span className="text-slate-800 min-w-0 break-words leading-snug">{r.label}</span>
            <span className="shrink-0 text-right">
              <b className="tabular-nums text-slate-900">{r.value}</b>
              {r.sub && <span className="ml-1 text-xs text-slate-500 tabular-nums">{r.sub}</span>}
            </span>
          </div>
          <div className="h-2 rounded-full bg-slate-100 mt-1 overflow-hidden" aria-hidden>
            <div className="h-full rounded-full" style={{ width: `${(r.value / max) * 100}%`, backgroundColor: r.color ?? color }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function SourceLine({ name }: { name: string }) {
  const { t } = useT();
  return <p className="text-xs text-slate-500 break-words">{t("pdFromLayer", { name })}</p>;
}

export function MissingNote({ slugs }: { slugs: string[] }) {
  const { t } = useT();
  if (!slugs.length) return null;
  return (
    <ul className="space-y-1" data-testid="card-missing">
      {slugs.map((s) => (
        <li key={s} className="text-xs rounded-lg bg-amber-50 border border-amber-200 text-amber-900 px-2.5 py-1.5 break-words" data-slug={s}>
          {t("pdMissing", { slug: s })}
        </li>
      ))}
    </ul>
  );
}

function Stat({ label, value, sub, testId }: { label: string; value: React.ReactNode; sub?: React.ReactNode; testId: string }) {
  return (
    <div className="rounded-xl bg-slate-50 p-3 min-w-0" data-testid={testId}>
      <div className="text-xs text-slate-600 leading-snug">{label}</div>
      <div className="text-xl sm:text-2xl font-bold tabular-nums text-slate-900 leading-tight break-words" data-value>{value}</div>
      {sub && <div className="text-xs text-slate-600 mt-0.5">{sub}</div>}
    </div>
  );
}

/** Groups of rows by one text value: [value, rows] in first-seen order; a blank value is its own group "". */
function groupBy<T>(rows: T[], key: (r: T) => string) {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    m.set(k, [...(m.get(k) ?? []), r]);
  }
  return [...m.entries()];
}

// ------------------------------------------------------------------ the project list

interface ProjRow {
  i: number;
  name: string;
  year: number | null;
  agency: string;
  strategy: string;
  budget: number | null;
  agreed: number | null;
  egp: string;
  link: string | null;
  certainty: string;
  pos: Position | null;
}

type SortCol = "year" | "name" | "agency" | "strategy" | "budget" | "agreed";

function httpLink(v: string): string | null {
  if (!/^https?:\/\/\S+$/i.test(v)) return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

export default function ProjectDashboardCard({ project, layers }: { project: Project; layers: Layer[] }) {
  const { t } = useT();
  const navigate = useNavigate();
  const slugs = useMemo(() => Object.values(PD_SLUGS), []);
  const { present, missing, fcs, errors, sentinel } = useBundledLayers(project.id, layers, slugs);

  const projLayer = present.get(PD_SLUGS.projects);
  const linesLayer = present.get(PD_SLUGS.lines);
  const projFc = fcs[PD_SLUGS.projects];
  const linesFc = fcs[PD_SLUGS.lines];

  const rows = useMemo((): ProjRow[] | null => {
    if (!projFc) return null;
    return projFc.features.map((f, i) => {
      const p = (f.properties ?? {}) as Record<string, unknown>;
      return {
        i,
        name: str(p[P.name]),
        year: num(p[P.year]),
        agency: str(p[P.agency]),
        strategy: str(p[P.strategy]),
        budget: num(p[P.budget]),
        agreed: num(p[P.agreed]),
        egp: str(p[P.egp]),
        link: httpLink(str(p[P.link])),
        certainty: str(p[P.certainty]),
        pos: anchor(f as Feature),
      };
    });
  }, [projFc]);

  const lineInfo = useMemo(() => {
    if (!linesFc || !rows) return null;
    const projEgp = new Set(rows.map((r) => r.egp).filter(Boolean));
    const lineEgp = linesFc.features.map((f) => str((f.properties ?? {})[P.egp]));
    const withLine = new Set(lineEgp.filter((e) => e && projEgp.has(e)));
    return {
      lines: linesFc.features.length,
      projects: rows.filter((r) => r.egp && withLine.has(r.egp)).length,
      unmatched: lineEgp.filter((e) => !e || !projEgp.has(e)).length,
      has: (egp: string) => Boolean(egp) && withLine.has(egp),
    };
  }, [linesFc, rows]);

  if (!present.size) return null;
  const openOnMap = (r: ProjRow) => {
    if (!r.pos || !projLayer) return;
    const [lng, lat] = r.pos;
    navigate(`/Grovi-cropmonitoring/projects/${project.id}/map?at=${lng.toFixed(6)},${lat.toFixed(6)},16&layer=${encodeURIComponent(projLayer.id)}`);
  };

  const yes = (slug: string) => present.has(slug);
  const waiting = [...present.keys()].some((s) => !fcs[s] && !errors[s]);
  return (
    <section className={cx(cardCls, "p-4 space-y-4 min-w-0")} data-testid="project-dashboard-card">
      <div ref={sentinel} className="h-px -mt-px" aria-hidden />
      <h2 className="text-sm font-bold text-slate-800">{t("pdTitle")}</h2>
      <MissingNote slugs={missing} />
      {waiting && <p className="text-xs text-slate-500" role="status">{t("pdLoadingLayers")}</p>}

      {projLayer && rows && (
        <ProjectsBlock
          layer={projLayer}
          rows={rows}
          lineInfo={lineInfo}
          linesLayer={linesLayer}
          onOpen={openOnMap}
        />
      )}

      {(yes(PD_SLUGS.works) || yes(PD_SLUGS.existing) || yes(PD_SLUGS.phases)) && (
        <div className="space-y-3 border-t border-slate-200 pt-4" data-testid="pd-plan">
          <div>
            <h3 className="text-sm font-bold text-slate-800">{t("pdPlanTitle")}</h3>
            <p className="text-xs text-slate-600 mt-0.5">{t("pdPlanNote")}</p>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {present.get(PD_SLUGS.works) && fcs[PD_SLUGS.works] && (
              <WorksBlock title={t("pdPlanWorks")} layer={present.get(PD_SLUGS.works)!} fc={fcs[PD_SLUGS.works]} testId="pd-works" showStatus />
            )}
            {present.get(PD_SLUGS.existing) && fcs[PD_SLUGS.existing] && (
              <WorksBlock title={t("pdExisting")} layer={present.get(PD_SLUGS.existing)!} fc={fcs[PD_SLUGS.existing]} testId="pd-existing" />
            )}
            {present.get(PD_SLUGS.phases) && fcs[PD_SLUGS.phases] && (
              <PhasesBlock layer={present.get(PD_SLUGS.phases)!} fc={fcs[PD_SLUGS.phases]} />
            )}
          </div>
          <PlanNotes fcs={[fcs[PD_SLUGS.works], fcs[PD_SLUGS.existing], fcs[PD_SLUGS.phases]]} />
        </div>
      )}
    </section>
  );
}

function ProjectsBlock({
  layer, rows, lineInfo, linesLayer, onOpen,
}: {
  layer: Layer;
  rows: ProjRow[];
  lineInfo: { lines: number; projects: number; unmatched: number; has: (egp: string) => boolean } | null;
  linesLayer: Layer | undefined;
  onOpen: (r: ProjRow) => void;
}) {
  const { t, lang } = useT();
  const N = rows.length;
  const budget = sumOf(rows.map((r) => r.budget));
  const agreed = sumOf(rows.map((r) => r.agreed));
  const haveText = (n: number) => (n === N ? t("pdAllHaveValue", { N }) : t("pdHaveValue", { n, N }));
  const barRows = (groups: [string, ProjRow[]][], labelOf: (k: string) => string) =>
    groups.map(([k, list]) => {
      const b = sumOf(list.map((r) => r.budget));
      return {
        key: k,
        label: k ? labelOf(k) : t("pdBlank"),
        value: list.length,
        sub: b.n ? t("pdBarSub", { v: fmtMillion(b.sum, lang) }) + (b.n < list.length ? ` (${b.n}/${list.length})` : "") : undefined,
      };
    });
  const byAgency = groupBy(rows, (r) => r.agency).sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], "th"));
  const byYear = groupBy(rows, (r) => (r.year === null ? "" : String(r.year))).sort((a, b) => (a[0] === "" ? 1 : b[0] === "" ? -1 : Number(a[0]) - Number(b[0])));
  const byStrategy = groupBy(rows, (r) => r.strategy).sort((a, b) => (a[0] === "" ? 1 : b[0] === "" ? -1 : a[0].localeCompare(b[0], "th", { numeric: true })));

  return (
    <div className="space-y-4" data-testid="pd-projects">
      <SourceLine name={layer.name} />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <Stat label={t("pdProjects")} value={N} testId="pd-count" />
        <Stat
          label={`${t("pdBudget")} (${t("pdBaht")})`}
          value={budget.n ? fmtNumber(budget.sum, lang) : "–"}
          sub={<>{budget.n ? `${t("pdMillion", { v: fmtMillion(budget.sum, lang) })} · ` : ""}<span data-testid="pd-budget-n" data-n={budget.n}>{haveText(budget.n)}</span></>}
          testId="pd-budget"
        />
        <Stat
          label={`${t("pdAgreed")} (${t("pdBaht")})`}
          value={agreed.n ? fmtNumber(agreed.sum, lang) : "–"}
          sub={<>{agreed.n ? `${t("pdMillion", { v: fmtMillion(agreed.sum, lang) })} · ` : ""}<span data-testid="pd-agreed-n" data-n={agreed.n}>{haveText(agreed.n)}</span></>}
          testId="pd-agreed"
        />
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="space-y-2 min-w-0">
          <h3 className="text-xs font-bold text-slate-700">{t("pdByAgency")}</h3>
          <Bars rows={barRows(byAgency, (k) => k)} testId="pd-by-agency" />
        </div>
        <div className="space-y-2 min-w-0">
          <h3 className="text-xs font-bold text-slate-700">{t("pdByYear")}</h3>
          <Bars rows={barRows(byYear, (k) => t("pdYear", { y: k }))} testId="pd-by-year" />
        </div>
        <div className="space-y-2 min-w-0">
          <h3 className="text-xs font-bold text-slate-700">{t("pdByStrategy")}</h3>
          <Bars rows={barRows(byStrategy, (k) => k)} testId="pd-by-strategy" />
        </div>
      </div>
      <p className="text-xs text-slate-500">{t("pdBarsNote")}</p>
      {lineInfo && linesLayer && (
        <div className="rounded-xl border border-slate-200 p-3 text-sm space-y-0.5" data-testid="pd-lines" data-lines={lineInfo.lines} data-projects={lineInfo.projects}>
          <p className="flex items-start gap-2 text-slate-800">
            <Route size={16} className="text-slate-500 shrink-0 mt-0.5" aria-hidden />
            <span>
              {t("pdWorkLines", { lines: lineInfo.lines, projects: lineInfo.projects })}
              {lineInfo.unmatched > 0 && ` · ${t("pdWorkLinesUnmatched", { n: lineInfo.unmatched })}`}
            </span>
          </p>
          <SourceLine name={linesLayer.name} />
        </div>
      )}
      <ProjectTable rows={rows} hasLine={lineInfo?.has} onOpen={onOpen} />
    </div>
  );
}

/** Rows per page of the project list (the sums under the table still cover every filtered row). */
const PROJECTS_PER_PAGE = 5;

function ProjectTable({ rows, hasLine, onOpen }: { rows: ProjRow[]; hasLine?: (egp: string) => boolean; onOpen: (r: ProjRow) => void }) {
  const { t, lang } = useT();
  const [q, setQ] = useState("");
  const [agency, setAgency] = useState("");
  const [year, setYear] = useState("");
  const [strategy, setStrategy] = useState("");
  const [sort, setSort] = useState<{ col: SortCol; dir: 1 | -1 }>({ col: "year", dir: 1 });
  const uniq = (vals: string[]) => [...new Set(vals)].sort((a, b) => a.localeCompare(b, "th", { numeric: true }));
  const agencies = uniq(rows.map((r) => r.agency));
  const years = uniq(rows.map((r) => (r.year === null ? "" : String(r.year))));
  const strategies = uniq(rows.map((r) => r.strategy));
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const out = rows.filter(
      (r) =>
        (!agency || r.agency === (agency === "\u0000" ? "" : agency)) &&
        (!year || (r.year === null ? "" : String(r.year)) === (year === "\u0000" ? "" : year)) &&
        (!strategy || r.strategy === (strategy === "\u0000" ? "" : strategy)) &&
        (!needle || r.name.toLowerCase().includes(needle) || r.egp.includes(needle)),
    );
    const val = (r: ProjRow): string | number | null => {
      switch (sort.col) {
        case "year": return r.year;
        case "budget": return r.budget;
        case "agreed": return r.agreed;
        default: return r[sort.col] || null;
      }
    };
    // Blanks always last, whatever the direction.
    return out.sort((a, b) => {
      const va = val(a);
      const vb = val(b);
      if (va === null && vb === null) return a.i - b.i;
      if (va === null) return 1;
      if (vb === null) return -1;
      const c = typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb), "th", { numeric: true });
      return c * sort.dir || a.i - b.i;
    });
  }, [rows, q, agency, year, strategy, sort]);
  // 5 rows a page, after search, filters and sort; any of those changing goes back to page 1.
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [rows, q, agency, year, strategy, sort]);
  const pages = Math.max(1, Math.ceil(list.length / PROJECTS_PER_PAGE));
  const current = Math.min(page, pages);
  const paged = list.slice((current - 1) * PROJECTS_PER_PAGE, current * PROJECTS_PER_PAGE);
  const shownBudget = sumOf(list.map((r) => r.budget));
  const shownAgreed = sumOf(list.map((r) => r.agreed));
  const cols: { col: SortCol; label: StringKey; num?: boolean }[] = [
    { col: "year", label: "pdColYear" },
    { col: "name", label: "pdColName" },
    { col: "agency", label: "pdColAgency" },
    { col: "strategy", label: "pdColStrategy" },
    { col: "budget", label: "pdColBudget", num: true },
    { col: "agreed", label: "pdColAgreed", num: true },
  ];
  const sortBtn = (c: (typeof cols)[number]) => {
    const on = sort.col === c.col;
    return (
      <button
        type="button"
        className={cx("inline-flex items-center gap-1 min-h-9 font-semibold hover:text-slate-900", c.num && "flex-row-reverse", on ? "text-emerald-800" : "text-slate-600")}
        onClick={() => setSort((s) => ({ col: c.col, dir: s.col === c.col ? (s.dir === 1 ? -1 : 1) : 1 }))}
        aria-label={t("pdSortBy", { col: t(c.label) })}
      >
        {t(c.label)}
        {on ? (sort.dir === 1 ? <ArrowUp size={13} aria-hidden /> : <ArrowDown size={13} aria-hidden />) : null}
      </button>
    );
  };
  const select = (value: string, set: (v: string) => void, all: StringKey, options: string[], fmt: (v: string) => string, label: string) => (
    <AppSelect
      value={value}
      onChange={set}
      aria-label={label}
      options={[{ value: "", label: t(all) }, ...options.map((o) => ({ value: o || "\u0000", label: o ? fmt(o) : t("pdBlank") }))]}
    />
  );
  const money = (v: number | null) => (v === null ? "" : fmtNumber(v, lang));
  return (
    <div className="space-y-2" data-testid="pd-table-block">
      <h3 className="text-xs font-bold text-slate-700">{t("pdTable")}</h3>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
        <div className="relative">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden />
          <input type="search" className={cx(inputCls, "pl-9")} placeholder={t("pdSearch")} aria-label={t("pdSearch")} value={q} onChange={(e) => setQ(e.target.value)} data-testid="pd-search" />
        </div>
        {select(agency, setAgency, "pdAllAgencies", agencies, (v) => v, t("pdColAgency"))}
        {select(year, setYear, "pdAllYears", years, (v) => v, t("pdColYear"))}
        {select(strategy, setStrategy, "pdAllStrategies", strategies, (v) => v, t("pdColStrategy"))}
      </div>
      <p className="text-xs text-slate-600" aria-live="polite" data-testid="pd-shown" data-n={list.length}>
        {t("pdShown", { n: list.length, N: rows.length })} · {t("pdOpenMapHint")}
      </p>
      {/* wide: table */}
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-sm" data-testid="pd-table">
          <thead>
            <tr className="text-left text-xs border-b border-slate-200">
              {cols.map((c) => (
                <th key={c.col} scope="col" className={cx("py-1 pr-3 align-bottom", c.num && "text-right")} aria-sort={sort.col === c.col ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
                  {sortBtn(c)}
                </th>
              ))}
              <th scope="col" className="py-1 pr-1 align-bottom text-xs font-semibold text-slate-600">{t("pdColPlace")}</th>
            </tr>
          </thead>
          <tbody>
            {paged.map((r) => (
              <tr
                key={r.i}
                className={cx("border-b border-slate-100 align-top", r.pos && "cursor-pointer hover:bg-emerald-50/60")}
                onClick={() => onOpen(r)}
                data-row={r.i}
              >
                <td className="py-2 pr-3 tabular-nums whitespace-nowrap">{r.year ?? ""}</td>
                <td className="py-2 pr-3 min-w-[16rem]">
                  <button type="button" className="text-left font-medium text-slate-900 hover:underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded disabled:no-underline" onClick={(e) => { e.stopPropagation(); onOpen(r); }} disabled={!r.pos} aria-label={t("pdRowOpen", { name: r.name || "–" })}>
                    {r.name}
                  </button>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                    {r.egp && <span className="tabular-nums">e-GP {r.egp}</span>}
                    {hasLine?.(r.egp) && <span className="inline-flex items-center gap-0.5 text-emerald-800"><Route size={12} aria-hidden />{t("pdHasLine")}</span>}
                    {r.link && (
                      <a href={r.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-emerald-800 underline underline-offset-2" onClick={(e) => e.stopPropagation()}>
                        {t("pdEgpLink")} <ExternalLink size={11} aria-hidden />
                      </a>
                    )}
                  </span>
                </td>
                <td className="py-2 pr-3 min-w-[9rem]">{r.agency}</td>
                <td className="py-2 pr-3 min-w-[9rem]">{r.strategy}</td>
                <td className="py-2 pr-3 text-right tabular-nums whitespace-nowrap">{money(r.budget)}</td>
                <td className="py-2 pr-3 text-right tabular-nums whitespace-nowrap">{money(r.agreed)}</td>
                <td className="py-2 pr-1 text-xs text-slate-600">{r.certainty}</td>
              </tr>
            ))}
          </tbody>
          {list.length > 0 && (
            <tfoot>
              <tr className="font-semibold text-sm">
                <th scope="row" colSpan={4} className="py-2 pr-3 text-left">{t("pdSum")} ({list.length})</th>
                <td className="py-2 pr-3 text-right tabular-nums whitespace-nowrap" data-testid="pd-shown-budget">{shownBudget.n ? fmtNumber(shownBudget.sum, lang) : ""}</td>
                <td className="py-2 pr-3 text-right tabular-nums whitespace-nowrap">{shownAgreed.n ? fmtNumber(shownAgreed.sum, lang) : ""}</td>
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {/* phone: one card per project, the same order and filters */}
      <div className="md:hidden space-y-2">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("pdSortBy", { col: "" })}>
          {cols.map((c) => (
            <span key={c.col} className={cx("rounded-full border px-2.5 text-xs", sort.col === c.col ? "border-emerald-600 bg-emerald-50" : "border-slate-300 bg-white")}>{sortBtn(c)}</span>
          ))}
        </div>
        <ul className="space-y-2" data-testid="pd-cards">
          {paged.map((r) => (
            <li key={r.i}>
              <button
                type="button"
                onClick={() => onOpen(r)}
                disabled={!r.pos}
                aria-label={t("pdRowOpen", { name: r.name || "–" })}
                className="w-full text-left rounded-xl border border-slate-200 bg-white p-3 space-y-1 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <span className="flex items-start gap-2">
                  <MapPin size={16} className="text-emerald-700 shrink-0 mt-0.5" aria-hidden />
                  <span className="text-sm font-medium text-slate-900 leading-snug break-words">{r.name}</span>
                </span>
                <span className="block text-xs text-slate-600 pl-6">
                  {[r.year !== null ? t("pdYear", { y: r.year }) : "", r.agency, r.strategy].filter(Boolean).join(" · ")}
                </span>
                <span className="grid grid-cols-2 gap-2 pl-6 text-xs">
                  <span><span className="block text-slate-500">{t("pdColBudget")}</span><b className="tabular-nums text-slate-900">{money(r.budget)}</b></span>
                  <span><span className="block text-slate-500">{t("pdColAgreed")}</span><b className="tabular-nums text-slate-900">{money(r.agreed)}</b></span>
                </span>
                {(hasLine?.(r.egp) || r.certainty) && (
                  <span className="block pl-6 text-xs text-slate-500">
                    {[hasLine?.(r.egp) ? t("pdHasLine") : "", r.certainty ? `${t("pdColPlace")}: ${r.certainty}` : ""].filter(Boolean).join(" · ")}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      </div>
      {list.length > PROJECTS_PER_PAGE && (
        <Pager
          page={current}
          pages={pages}
          countText={t("projTableCount", { n: list.length })}
          onPage={setPage}
          label={t("projTablePager")}
          prevAria={t("projTablePrevAria")}
          nextAria={t("projTableNextAria")}
          testId="pd"
        />
      )}
      {list.length === 0 && <p className="text-sm text-slate-500 py-3 text-center">{t("pdNoMatch")}</p>}
    </div>
  );
}

// ------------------------------------------------------------------ plan layers

function WorksBlock({ title, layer, fc, testId, showStatus }: { title: string; layer: Layer; fc: FeatureCollection; testId: string; showStatus?: boolean }) {
  const { t, lang } = useT();
  const props = fc.features.map((f) => (f.properties ?? {}) as Record<string, unknown>);
  const N = props.length;
  const len = sumOf(props.map((p) => num(p[P.length])));
  const bars = (k: string) =>
    groupBy(props, (p) => str(p[k]))
      .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], "th"))
      .map(([v, list]) => ({ key: v, label: v || t("pdBlank"), value: list.length }));
  const statuses = bars(P.status);
  return (
    <div className="space-y-2 min-w-0 rounded-xl border border-slate-200 p-3" data-testid={testId} data-n={N} data-length={len.sum} data-length-n={len.n}>
      <h4 className="text-sm font-bold text-slate-800">{title} <span className="font-normal text-slate-600">· {t("pdItems", { n: N })}</span></h4>
      <SourceLine name={layer.name} />
      <div className="text-xs font-bold text-slate-700 pt-1">{t("pdByType")}</div>
      <Bars rows={bars(P.workType)} testId={`${testId}-type`} color="#0369a1" />
      {showStatus && statuses.length > 0 && (
        <>
          <div className="text-xs font-bold text-slate-700 pt-1">{t("pdByStatus")}</div>
          <Bars rows={statuses} testId={`${testId}-status`} color="#0369a1" />
        </>
      )}
      {len.n > 0 && (
        <p className="text-sm text-slate-800 pt-1">
          {t("pdLength", { v: fmtNumber(len.sum, lang, 1) })} <span className="text-xs text-slate-500">{t("pdLengthOf", { n: len.n, N })}</span>
        </p>
      )}
    </div>
  );
}

function PhasesBlock({ layer, fc }: { layer: Layer; fc: FeatureCollection }) {
  const { t, lang } = useT();
  const props = fc.features.map((f) => (f.properties ?? {}) as Record<string, unknown>);
  const phases = groupBy(props, (p) => str(p[P.phase]))
    .map(([name, list]) => {
      const years = [...new Set(list.map((p) => str(p[P.phaseYears])).filter(Boolean))];
      const budgets = [...new Set(list.map((p) => num(p[P.phaseBudget])).filter((v): v is number => v !== null))];
      const areas = [...new Set(list.map((p) => num(p[P.phaseArea])).filter((v): v is number => v !== null))];
      return {
        name,
        years,
        budget: budgets.length === 1 ? budgets[0] : null,
        budgetMismatch: budgets.length > 1,
        area: areas.length === 1 ? areas[0] : null,
        areaMismatch: areas.length > 1,
        parcels: list.length,
        order: Number(/\d+/.exec(name)?.[0] ?? Number.POSITIVE_INFINITY),
      };
    })
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, "th"));
  const total = phases.reduce((s, p) => s + (p.budget ?? 0), 0);
  const withBudget = phases.filter((p) => p.budget !== null).length;
  // Phases whose parcels disagree on the budget are left out of the total: say so beside it (review R11).
  const mismatched = phases.filter((p) => p.budget === null && p.budgetMismatch).length;
  // 5 phases a page (the total below still covers every phase).
  const phasePage = usePaged(phases, 5);
  return (
    <div className="space-y-2 min-w-0 rounded-xl border border-slate-200 p-3" data-testid="pd-phases" data-phases={phases.length} data-parcels={props.length} data-budget={total}>
      <h4 className="text-sm font-bold text-slate-800">{t("pdPhases")} <span className="font-normal text-slate-600">· {t("pdItems", { n: phases.length })}</span></h4>
      <SourceLine name={layer.name} />
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-slate-600 border-b border-slate-200">
              <th scope="col" className="py-1 pr-2 font-semibold">{t("pdPhaseCol")}</th>
              <th scope="col" className="py-1 pr-2 font-semibold">{t("pdPhaseYears")}</th>
              <th scope="col" className="py-1 pr-2 font-semibold text-right">{t("pdPhaseBudget")}</th>
              <th scope="col" className="py-1 pr-2 font-semibold text-right">{t("pdPhaseParcels")}</th>
              <th scope="col" className="py-1 font-semibold text-right">{t("pdPhaseArea")}</th>
            </tr>
          </thead>
          <tbody>
            {phasePage.shown.map((p) => (
              <tr key={p.name || "blank"} className="border-b border-slate-100">
                <th scope="row" className="py-1.5 pr-2 text-left font-normal whitespace-nowrap">{p.name || t("pdBlank")}</th>
                <td className="py-1.5 pr-2 tabular-nums">{p.years.join(", ")}</td>
                <td className="py-1.5 pr-2 text-right tabular-nums">{p.budget !== null ? fmtNumber(p.budget, lang) : p.budgetMismatch ? t("pdPhaseMismatch") : ""}</td>
                <td className="py-1.5 pr-2 text-right tabular-nums">{p.parcels}</td>
                <td className="py-1.5 text-right tabular-nums">{p.area !== null ? fmtNumber(p.area, lang, 3) : p.areaMismatch ? t("pdPhaseMismatch") : ""}</td>
              </tr>
            ))}
          </tbody>
          {withBudget > 0 && (
            <tfoot>
              <tr className="font-semibold">
                <th scope="row" colSpan={2} className="py-1.5 pr-2 text-left font-semibold">
                  {t("pdPhaseTotal", { n: withBudget })}
                  {mismatched > 0 && <span className="block font-normal text-amber-800" data-testid="pd-phases-excluded">{t("pdPhaseExcluded", { n: mismatched })}</span>}
                </th>
                <td className="py-1.5 pr-2 text-right tabular-nums" data-testid="pd-phases-total">{fmtNumber(total, lang)}</td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {phasePage.pager && (
        <Pager page={phasePage.page} pages={phasePage.pages} countText={t("pdItems", { n: phases.length })} onPage={phasePage.setPage} label={t("pdPhases")} prevAria={t("pagerPrevAria")} nextAria={t("pagerNextAria")} testId="pd-phases" />
      )}
    </div>
  );
}

/** The plan layers' own "ที่มา" values (each distinct text once). */
function PlanNotes({ fcs }: { fcs: (FeatureCollection | undefined)[] }) {
  const { t } = useT();
  const notes = [...new Set(fcs.flatMap((fc) => (fc?.features ?? []).map((f) => str((f.properties ?? {})[P.source]))).filter(Boolean))];
  if (!notes.length) return null;
  return (
    <div className="space-y-0.5">
      {notes.map((n) => (
        <p key={n} className="text-xs text-slate-500 break-words">{t("pdDataNote", { v: n })}</p>
      ))}
    </div>
  );
}

// Dashboard card "ปัญหาที่มีรายงานและผลตรวจปี 2568" (SPEC-A addendum 2, part F): the canal's 20 reported
// problems grouped by main type, and the Department of Industrial Works' water-quality measurements of
// 2568. The tables are the project team's compilation shipped with the frontend (data/maeKhaReports.ts);
// this module is lazy-loaded by the canal cards, only for a project that has the bundled problems layer.
// The problems' wording is shown as compiled; only "เจ้าของโครงการ" is shown as "ทีมโครงการ".
import { useId, useMemo, useState } from "react";
import { ExternalLink } from "lucide-react";
import { useT } from "../strings";
import { cx } from "./ui";
import { Card } from "./ReferenceCards";
import { Keep } from "./ThaiKeep";
import { Pager } from "./Pager";
import { diwMeasurements, reportedProblems, type DiwValue, type ReportedProblem } from "../data/maeKhaReports";

/** Department of Industrial Works marks, as the lab card: DO under 2.0 and BOD over 4.0 mg/L. */
const DO_MIN = 2.0;
const BOD_MAX = 4.0;
/** Details longer than this start folded to two lines with a "read more" button. */
const LONG_DETAIL = 90;
/** Items per page in each problem type and in the measurements. */
const PER_PAGE = 3;

const team = (s: string) => s.replace(/เจ้าของโครงการ/g, "ทีมโครงการ");

// Compounds and names the browser's Thai dictionary would split at a narrow width ("แม่ / น้ำปิง",
// "สืบ / ชะตา") are kept on one line by the shared <Keep> (ThaiKeep.tsx).
const URL_RE = /https?:\/\/[^\s|]+/;

/** "label URL | label URL | text" → links labelled by the text before each URL (or its host), or text. */
function sourceParts(s: string): { label: string; href: string | null }[] {
  return team(s)
    .split(" | ")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const m = part.match(URL_RE);
      if (!m) return { label: part, href: null };
      const label = part.slice(0, m.index).trim() || (() => { try { return new URL(m[0]).host; } catch { return m[0]; } })();
      return { label, href: m[0] };
    });
}

const numOf = (v: DiwValue) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const showValue = (v: DiwValue) => (v === null ? "–" : typeof v === "number" ? v.toLocaleString("th-TH", { maximumFractionDigits: 2 }) : v);

export default function ProblemsCard() {
  const { t } = useT();
  const groups = useMemo(() => {
    const m = new Map<string, ReportedProblem[]>();
    for (const p of reportedProblems) m.set(p.ประเภทหลัก, [...(m.get(p.ประเภทหลัก) ?? []), p]);
    // most items first; equal counts keep the order in which the type first appears
    return [...m.entries()].map(([type, items], order) => ({ type, items, order })).sort((a, b) => b.items.length - a.items.length || a.order - b.order);
  }, []);
  const located = reportedProblems.filter((p) => p.lat !== null && p.lon !== null).length;
  // The 2568 measurements, 3 a page. (Their report links answered 403 for everyone: only the numbers are shown.)
  const [diwPage, setDiwPage] = useState(1);
  const diwPages = Math.ceil(diwMeasurements.length / PER_PAGE);
  const diwCurrent = Math.min(diwPage, diwPages);
  const diwShown = diwMeasurements.slice((diwCurrent - 1) * PER_PAGE, diwCurrent * PER_PAGE);
  const anyNull = diwMeasurements.some((m) => [m.BOD, m.COD, m.TSS, m.TDS, m.DO, m.pH].some((v) => v === null));

  return (
    <Card title={t("prTitle")} testId="problems-card">
      <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" data-testid="problems-intro">
        <Keep text={t("prIntro", { n: located, total: reportedProblems.length })} />
      </p>

      <section className="space-y-2" aria-labelledby="pr-problems-head" data-testid="problems-list">
        <h3 id="pr-problems-head" className="text-sm font-semibold text-slate-800">{t("prProblemsHead", { n: reportedProblems.length })}</h3>
        {groups.map((g, i) => <ProblemGroup key={g.type} type={g.type} items={g.items} defaultOpen={i === 0} />)}
        <p className="text-xs text-slate-500"><Keep text={t("prSource")} /></p>
      </section>

      <section className="space-y-2 border-t border-slate-100 pt-3" aria-labelledby="pr-diw-head" data-testid="diw-table">
        <h3 id="pr-diw-head" className="text-sm font-semibold text-slate-800">{t("prDiwHead", { n: diwMeasurements.length })}</h3>
        <p className="text-xs text-slate-600">{t("prDiwCriteria")}</p>
        <ul className="space-y-2">
          {diwShown.map((m, j) => {
            const i = (diwCurrent - 1) * PER_PAGE + j;
            const bod = numOf(m.BOD);
            const doV = numOf(m.DO);
            const failBod = bod !== null && bod > BOD_MAX;
            const failDo = doV !== null && doV < DO_MIN;
            const known = bod !== null || doV !== null;
            const verdict = [failBod && t("wqFailBodShort"), failDo && t("wqFailDoShort")].filter(Boolean).join(", ") || (known ? t("wqPass") : "–");
            const cells: { key: string; label: string; v: DiwValue; fail?: boolean }[] = [
              { key: "BOD", label: "BOD", v: m.BOD, fail: failBod },
              { key: "COD", label: "COD", v: m.COD },
              { key: "TSS", label: "TSS", v: m.TSS },
              { key: "TDS", label: "TDS", v: m.TDS },
              { key: "DO", label: "DO", v: m.DO, fail: failDo },
              { key: "pH", label: "pH", v: m.pH },
            ];
            return (
              <li key={i} className="rounded-xl border border-slate-200 p-3 space-y-2" data-testid="diw-row">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 break-words"><Keep text={m.จุดเก็บตัวอย่าง} /></div>
                    <div className="text-xs text-slate-600">{m.วันที่เก็บ}</div>
                  </div>
                  <span className={cx("text-xs font-semibold", failBod || failDo ? "text-rose-700" : "text-emerald-800")} data-testid="diw-verdict">{verdict}</span>
                </div>
                <dl className="grid grid-cols-3 sm:grid-cols-6 gap-x-2 gap-y-1.5 text-sm">
                  {cells.map((c) => (
                    <div key={c.key} className="min-w-0">
                      <dt className="text-xs text-slate-500">{c.label}</dt>
                      <dd className={cx("tabular-nums", c.fail ? "font-semibold text-rose-700" : "text-slate-900")} data-testid={`diw-${c.key}`} data-fail={c.fail ? "true" : undefined}>
                        {showValue(c.v)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </li>
            );
          })}
        </ul>
        {diwMeasurements.length > PER_PAGE && (
          <Pager
            page={diwCurrent}
            pages={diwPages}
            countText={t("pagerItems", { n: diwMeasurements.length })}
            onPage={setDiwPage}
            label={t("prDiwHead", { n: diwMeasurements.length })}
            prevAria={t("pagerPrevAria")}
            nextAria={t("pagerNextAria")}
            testId="diw"
          />
        )}
        <div className="space-y-1 text-xs text-slate-500">
          <p>{t("prDiwUnits")}</p>
          {anyNull && <p data-testid="diw-null-note">{t("prNotExtracted")}</p>}
          <p>{t("prDiwNote")}</p>
          <p><Keep text={t("prDiwSource")} /></p>
        </div>
      </section>
    </Card>
  );
}

/** One type of problem, folded like before; 3 problems a page, back to page 1 when it is closed. */
function ProblemGroup({ type, items, defaultOpen }: { type: string; items: ReportedProblem[]; defaultOpen: boolean }) {
  const { t } = useT();
  const [page, setPage] = useState(1);
  const pages = Math.ceil(items.length / PER_PAGE);
  const current = Math.min(page, pages);
  return (
    <details
      open={defaultOpen}
      onToggle={(e) => { if (!(e.currentTarget as HTMLDetailsElement).open) setPage(1); }}
      className="group rounded-xl border border-slate-200"
      data-testid="problems-type"
      data-type={type}
    >
      <summary className="min-h-11 flex items-center gap-2 px-3 py-2 cursor-pointer text-sm font-semibold text-slate-800 [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="text-slate-400 transition-transform group-open:rotate-90">▸</span>
        <span className="min-w-0 flex-1 break-words">{type}</span>
        <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700" data-testid="problems-type-count">{t("prCount", { n: items.length })}</span>
      </summary>
      <ol className="divide-y divide-slate-100 border-t border-slate-100">
        {items.slice((current - 1) * PER_PAGE, current * PER_PAGE).map((p) => <ProblemRow key={p.ลำดับ} p={p} />)}
      </ol>
      {items.length > PER_PAGE && (
        <div className="border-t border-slate-100 p-2">
          <Pager
            page={current}
            pages={pages}
            countText={t("pagerItems", { n: items.length })}
            onPage={setPage}
            label={type}
            prevAria={t("pagerPrevAria")}
            nextAria={t("pagerNextAria")}
            testId="problems-group"
          />
        </div>
      )}
    </details>
  );
}

function ProblemRow({ p }: { p: ReportedProblem }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const detailId = useId();
  const long = p.รายละเอียด.length > LONG_DETAIL;
  const where = [p.ตำบล && t("prTambon", { v: p.ตำบล }), p.หมู่ && t("prMoo", { v: p.หมู่ }), p.อำเภอ && t("prAmphoe", { v: p.อำเภอ })].filter(Boolean).join(" · ");
  const sources = sourceParts(p.ที่มาข้อมูล);
  return (
    <li className="px-3 py-3 space-y-1.5" data-testid="problem" data-no={p.ลำดับ}>
      <div className="text-sm font-semibold text-slate-900 break-words" data-testid="problem-title">
        <span className="tabular-nums text-slate-500">{p.ลำดับ}.</span> <Keep text={p.ปัญหา} />
      </div>
      {where && <div className="text-xs text-slate-600 break-words"><Keep text={where} /></div>}
      {p.ประเภทปัญหา !== p.ประเภทหลัก && <div className="text-xs text-slate-600 break-words"><Keep text={t("prTypes", { v: p.ประเภทปัญหา })} /></div>}
      <p id={detailId} className={cx("text-sm text-slate-700 break-words", long && !open && "line-clamp-2")} data-testid="problem-detail"><Keep text={p.รายละเอียด} /></p>
      {long && (
        <button type="button" className="min-h-11 -my-2 text-sm font-medium text-emerald-800 underline underline-offset-2" aria-expanded={open} aria-controls={detailId} onClick={() => setOpen((v) => !v)}>
          {open ? t("prLess") : t("prMore")}
        </button>
      )}
      {sources.length > 0 && (
        <div className="text-sm">
          <span className="text-xs text-slate-500">{t("prSources")}</span>
          <ul className="mt-0.5 space-y-0.5" data-testid="problem-sources">
            {sources.map((s, i) => (
              <li key={i} className="break-words">
                {s.href ? (
                  <a href={s.href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 py-1 text-emerald-800 underline underline-offset-2">
                    <span className="min-w-0"><Keep text={s.label} /></span>
                    <ExternalLink size={13} aria-hidden className="shrink-0" />
                    <span className="sr-only">{t("prNewTab")}</span>
                  </a>
                ) : (
                  <span className="text-slate-600"><Keep text={s.label} /></span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {p.หมายเหตุ && <p className="text-xs text-slate-500 break-words"><Keep text={t("prNote", { v: team(p.หมายเหตุ) })} /></p>}
      <p className="text-xs text-slate-500 break-words" data-testid="problem-position"><Keep text={t("prPosition", { v: team(p.ความน่าเชื่อถือของตำแหน่ง) })} /></p>
    </li>
  );
}

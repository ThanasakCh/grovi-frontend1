import { useMemo, useState } from "react";
import { ExternalLink, Search } from "lucide-react";
import type { CropClass } from "./types";
import { fold, matchScore } from "./logic/classSearch";
import { monthShort, useIT } from "./strings";
import { useInterp } from "./context";
import { cx, inputCls, Notice, Skeleton } from "./ui";

const PLANT = "#0f6b4f";
const HARVEST = "#c2410c";

/** 12 months in a row: plant and harvest months marked by fill and by a letter (never colour alone). */
export function CalendarStrip({ cls }: { cls: CropClass }) {
  const { t, lang } = useIT();
  const plant = new Set(cls.calendar?.plant_months ?? []);
  const harvest = new Set(cls.calendar?.harvest_months ?? []);
  if (!plant.size && !harvest.size) return <p className="text-[13px] text-[var(--ip-muted)]">{t("calendarUnknown")}</p>;
  return (
    <div className="space-y-1">
      <ol className="grid grid-cols-12 gap-[3px]" aria-label={t("calendar")}>
        {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => {
          const p = plant.has(m);
          const h = harvest.has(m);
          const label = `${monthShort(m, lang)}${p ? ` ${t("plant")}` : ""}${h ? ` ${t("harvest")}` : ""}`;
          return (
            <li key={m} className="flex flex-col items-center gap-0.5" aria-label={label}>
              <span
                className="w-full h-6 rounded-[5px] border flex items-center justify-center text-[10px] font-bold text-white"
                style={{
                  background: p && h ? `linear-gradient(90deg, ${PLANT} 50%, ${HARVEST} 50%)` : p ? PLANT : h ? HARVEST : "#f1f4f7",
                  borderColor: p || h ? "transparent" : "#dde2e8",
                }}
                aria-hidden
              >
                {p && h ? "" : p ? (lang === "TH" ? "ป" : "P") : h ? (lang === "TH" ? "ก" : "H") : ""}
              </span>
              <span className="text-[10px] text-[var(--ip-muted)] leading-none" aria-hidden>{monthShort(m, lang)}</span>
            </li>
          );
        })}
      </ol>
      <div className="flex gap-4 text-[12px] text-[var(--ip-muted)]">
        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm" style={{ background: PLANT }} aria-hidden />{lang === "TH" ? "ป" : "P"} = {t("plant")}</span>
        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm" style={{ background: HARVEST }} aria-hidden />{lang === "TH" ? "ก" : "H"} = {t("harvest")}</span>
      </div>
    </div>
  );
}

/** คู่มือแยกพืช: hint, look-alikes and the crop calendar per class, grouped, searchable. */
export default function GuideTab() {
  const { t, lang } = useIT();
  const { classes, classesError } = useInterp();
  const [q, setQ] = useState("");
  const groups = useMemo(() => {
    if (!classes) return [];
    const f = fold(q);
    return classes.groups
      .map((g) => ({
        g,
        list: classes.classes.filter((c) => c.group === g.key && (!f || matchScore(c, q) > 0 || fold(g.th).includes(f) || fold(g.en).includes(f))),
      }))
      .filter((x) => x.list.length);
  }, [classes, q]);
  const name = (key: string) => {
    const c = classes?.classes.find((x) => x.key === key);
    return c ? (lang === "TH" ? c.th : c.en) : key;
  };
  const jump = (key: string) => {
    setQ("");
    window.setTimeout(() => {
      const el = document.getElementById(`guide-${key}`);
      el?.scrollIntoView({ behavior: "smooth", block: "start" });
      el?.focus({ preventScroll: true });
    }, 30);
  };

  if (classesError) return <div className="p-4"><Notice tone="error">{classesError}</Notice></div>;
  return (
    <div className="h-full ip-scroll overflow-y-auto" data-testid="guide">
      <div className="max-w-5xl mx-auto p-3 sm:p-5 space-y-4">
        <div className="sticky top-0 z-10 -mx-3 sm:-mx-5 px-3 sm:px-5 py-2 bg-[var(--ip-ground)] border-b border-[var(--ip-line)]">
          <div className="relative max-w-md">
            <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ip-faint)]" aria-hidden />
            <input type="search" className={cx(inputCls, "pl-10")} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("guideSearch")} aria-label={t("guideSearch")} />
          </div>
        </div>
        {!classes ? (
          <div className="grid gap-3 md:grid-cols-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-48 rounded-2xl" />)}</div>
        ) : (
          <>
            {classes.note_th && lang === "TH" && <p className="text-[14px] text-[var(--ip-muted)]">{classes.note_th}</p>}
            {groups.map(({ g, list }) => (
              <section key={g.key} className="space-y-2" aria-label={lang === "TH" ? g.th : g.en}>
                <h2 className="text-[17px] font-bold pt-2">{lang === "TH" ? g.th : g.en}</h2>
                <div className="grid gap-3 md:grid-cols-2">
                  {list.map((c) => (
                    <article key={c.key} id={`guide-${c.key}`} tabIndex={-1} className="rounded-2xl border border-[var(--ip-line)] bg-white p-3.5 space-y-2.5 scroll-mt-20 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)]" data-testid={`guide-${c.key}`}>
                      <h3 className="text-[16px] font-bold leading-snug">
                        {lang === "TH" ? c.th : c.en} <span className="font-normal text-[14px] text-[var(--ip-muted)]">{lang === "TH" ? c.en : c.th}</span>
                      </h3>
                      {c.hint_th && <p className="text-[14px] leading-relaxed">{c.hint_th}</p>}
                      {!!c.look_alikes?.length && (
                        <div className="space-y-1">
                          <div className="text-[13px] font-semibold text-[var(--ip-muted)]">{t("lookAlikes")}</div>
                          <div className="flex flex-wrap gap-1.5">
                            {c.look_alikes.map((k) => (
                              <button key={k} type="button" onClick={() => jump(k)} className="min-h-9 rounded-full border border-[var(--ip-line-strong)] px-3 text-[13px] font-semibold hover:bg-[var(--ip-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)]">
                                {name(k)}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      <div className="space-y-1">
                        <div className="text-[13px] font-semibold text-[var(--ip-muted)]">{t("calendar")}</div>
                        <CalendarStrip cls={c} />
                        {c.calendar?.note_th && <p className="text-[13px] leading-relaxed text-[var(--ip-muted)]">{c.calendar.note_th}</p>}
                      </div>
                      {!!c.source?.length && (
                        <details className="text-[13px]">
                          <summary className="cursor-pointer text-[var(--ip-muted)] min-h-8">{t("sources")} ({c.source.length})</summary>
                          <ul className="mt-1 space-y-0.5">
                            {c.source.map((s) => (
                              <li key={s} className="truncate">
                                <a href={s} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-[var(--ip-focus)] underline break-all">{s.replace(/^https?:\/\//, "").slice(0, 70)} <ExternalLink size={12} aria-hidden /></a>
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </article>
                  ))}
                </div>
              </section>
            ))}
            <p className="text-[12px] text-[var(--ip-faint)]">{t("guideNote", { v: classes.version })}</p>
          </>
        )}
      </div>
    </div>
  );
}

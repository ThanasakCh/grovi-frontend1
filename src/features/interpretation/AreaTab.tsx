import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, Loader2, Pentagon, RotateCcw, Send, Square, Trash2, Undo2, XCircle } from "lucide-react";
import * as api from "./api";
import type { InterpSet, Job, Polygon } from "./types";
import GeoMap from "./GeoMap";
import { boxPolygon, fmtKm2, polygonAreaKm2, polygonFromCorners } from "./logic/geo";
import { classColor, groupColors, OTHER } from "./logic/palette";
import { classLabel } from "./logic/classSearch";
import { fmtDateTime, fmtYear, pctText, useIT, type IKey } from "./strings";
import { useInterp } from "./context";
import { btn, cx, Dialog, Field, inputCls, Notice, Segmented, useMedia } from "./ui";

const STORE = "ip-area-jobs";
const MAX_KM2 = 100;
const YEARS = (() => {
  const now = new Date().getFullYear();
  return Array.from({ length: 9 }, (_, i) => now - 1 - i);
})();

interface SavedJob {
  id: string;
  name: string;
  year: number;
  at: string;
}
const readJobs = (): SavedJob[] => {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x?.id === "string") : [];
  } catch {
    return [];
  }
};
const writeJobs = (j: SavedJob[]) => {
  try {
    localStorage.setItem(STORE, JSON.stringify(j.slice(0, 30)));
  } catch {
    // not kept
  }
};

function ToSetDialog({ job, onClose }: { job: Job; onClose: () => void }) {
  const { t } = useIT();
  const { errText, toast } = useInterp();
  const [sets, setSets] = useState<InterpSet[] | null>(null);
  const [target, setTarget] = useState("");
  const [progress, setProgress] = useState<{ c: number; r: number; t: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api.listSets().then((s) => {
      setSets(s);
      if (s[0]) setTarget(s[0].id);
    }).catch((e) => setErr(errText(e)));
  }, [errText]);
  const run = async () => {
    setErr(null);
    let start: number | null = 0;
    let c = 0;
    let r = 0;
    try {
      while (start !== null) {
        const res = await api.jobToSet(job.id, start, { set_id: target });
        c += res.created;
        r += res.rejected;
        setProgress({ c, r, t: res.total_features });
        start = res.next_start;
      }
      toast(t("toSetDone", { c }));
      onClose();
    } catch (e) {
      setErr(errText(e));
    }
  };
  return (
    <Dialog
      title={t("toSet")}
      onClose={onClose}
      testId="to-set-dialog"
      footer={
        <>
          <button type="button" className={btn.secondary} onClick={onClose}>{t("cancel")}</button>
          <button type="button" className={btn.primary} onClick={run} disabled={!target || progress !== null} data-testid="to-set-run">
            {progress !== null && <Loader2 size={16} className="animate-spin" aria-hidden />} {t("toSet")}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={t("toSetPick")} htmlFor="to-set-target">
          <select id="to-set-target" className={inputCls} value={target} onChange={(e) => setTarget(e.target.value)} data-testid="to-set-target">
            {(sets ?? []).map((s) => (
              <option key={s.id} value={s.id}>{s.name} ({t(`policy_${s.ai_policy}` as IKey)})</option>
            ))}
          </select>
        </Field>
        {progress && <p className="text-[14px]" aria-live="polite">{t("toSetProgress", { c: progress.c, t: progress.t, r: progress.r })}</p>}
        {err && <Notice tone="error">{err}</Notice>}
      </div>
    </Dialog>
  );
}

/** แปลพื้นที่: draw a box or polygon, pick a year, queue an area job, see coloured result polygons, send to a set. */
export default function AreaTab() {
  const { t, lang } = useIT();
  const { classes, errText, toast, status, refreshStatus } = useInterp();
  const desktop = useMedia("(min-width: 1024px)");
  const [mode, setMode] = useState<"box" | "polygon">("box");
  const [corners, setCorners] = useState<number[][]>([]);
  const [shape, setShape] = useState<Polygon | null>(null);
  const [year, setYear] = useState(YEARS[0]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<SavedJob[]>(readJobs);
  const [jobs, setJobs] = useState<Record<string, Job | { error: string }>>({});
  const [sel, setSel] = useState<string | null>(saved[0]?.id ?? null);
  const [toSet, setToSet] = useState<Job | null>(null);
  const [picked, setPicked] = useState<Record<string, unknown> | null>(null);
  // Map clicks draw only in drawing mode; otherwise they open a result polygon's details.
  const [drawOn, setDrawOn] = useState(() => readJobs().length === 0);

  const km2 = shape ? polygonAreaKm2(shape) : 0;
  const onClick = (c: [number, number]) => {
    if (shape) return;
    if (mode === "box") {
      if (!corners.length) setCorners([c]);
      else {
        setShape(boxPolygon(corners[0], c));
        setCorners([]);
      }
    } else setCorners((cs) => [...cs, c]);
  };

  const loadJob = useCallback((id: string) => {
    api.getJob(id).then((j) => setJobs((m) => ({ ...m, [id]: j }))).catch((e) => setJobs((m) => ({ ...m, [id]: { error: errText(e) } })));
  }, [errText]);
  useEffect(() => {
    saved.forEach((s) => loadJob(s.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const openIds = saved.filter((s) => {
    const j = jobs[s.id];
    return j && "status" in j && (j.status === "queued" || j.status === "running");
  }).map((s) => s.id);
  useEffect(() => {
    if (!openIds.length) return;
    const id = window.setInterval(() => openIds.forEach(loadJob), 5000);
    return () => window.clearInterval(id);
  }, [openIds.join(","), loadJob]); // eslint-disable-line react-hooks/exhaustive-deps

  const queue = async () => {
    if (!shape) return;
    setBusy(true);
    try {
      const j = await api.createArea({ geometry: shape, year, ...(name.trim() ? { name: name.trim() } : {}) });
      const s: SavedJob = { id: j.id, name: name.trim() || `${t("tabArea")} ${fmtKm2(km2, lang)}`, year, at: j.created_at };
      const list = [s, ...saved.filter((x) => x.id !== j.id)];
      setSaved(list);
      writeJobs(list);
      setJobs((m) => ({ ...m, [j.id]: j }));
      setSel(j.id);
      setDrawOn(false);
      setShape(null);
      setName("");
      refreshStatus();
    } catch (e) {
      toast(errText(e), "error");
    } finally {
      setBusy(false);
    }
  };
  const act = async (fn: () => Promise<Job>) => {
    try {
      const j = await fn();
      setJobs((m) => ({ ...m, [j.id]: j }));
      refreshStatus();
    } catch (e) {
      toast(errText(e), "error");
    }
  };
  const forget = (id: string) => {
    const list = saved.filter((x) => x.id !== id);
    setSaved(list);
    writeJobs(list);
    if (sel === id) setSel(list[0]?.id ?? null);
  };

  const selJob = sel && jobs[sel] && "status" in jobs[sel] ? (jobs[sel] as Job) : null;
  const result = selJob?.status === "done" ? selJob.result : null;
  const colorOf = useCallback((key: string) => classColor(classes, key), [classes]);
  const summary = useMemo(() => {
    if (!result) return [];
    const m = new Map<string, { ha: number; n: number }>();
    for (const f of result.features) {
      const cur = m.get(f.properties.key) ?? { ha: 0, n: 0 };
      cur.ha += f.properties.ha ?? 0;
      cur.n += 1;
      m.set(f.properties.key, cur);
    }
    return [...m.entries()].sort((a, b) => b[1].ha - a[1].ha);
  }, [result]);
  const legendGroups = useMemo(() => {
    if (!result || !classes) return [];
    const present = new Set(result.features.map((f) => classes.classes.find((c) => c.key === f.properties.key)?.group ?? "?"));
    const gc = groupColors(classes);
    return classes.groups.filter((g) => present.has(g.key)).map((g) => ({ key: g.key, label: lang === "TH" ? g.th : g.en, color: gc[g.key] ?? OTHER }));
  }, [result, classes, lang]);

  const outlineOfSel = selJob && (selJob.payload as { geometry?: Polygon }).geometry ? ((selJob.payload as { geometry?: Polygon }).geometry as Polygon) : null;
  const drawing = !shape && corners.length > 0;

  const panel = (
    <div className="space-y-4">
      <section className="space-y-3 rounded-2xl border border-[var(--ip-line)] bg-white p-3" aria-label={t("areaDraw")}>
        <div className="flex items-center gap-2">
          <h2 className="flex-1 text-[16px] font-bold">{t("areaDraw")}</h2>
          {!drawOn && (
            <button type="button" className={btn.primary} onClick={() => { setDrawOn(true); setPicked(null); }} data-testid="area-new">
              <Pentagon size={16} aria-hidden /> {t("areaNew")}
            </button>
          )}
        </div>
        {drawOn && (<>
        <p className="text-[14px] text-[var(--ip-muted)]">{t("areaHint")}</p>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            label={t("areaDraw")}
            value={mode}
            onChange={(m) => {
              setMode(m);
              setCorners([]);
              setShape(null);
            }}
            options={[
              { value: "box", label: t("modeBox") },
              { value: "polygon", label: t("modePlot") },
            ]}
          />
          <button type="button" className={btn.icon} onClick={() => (shape ? setShape(null) : setCorners((c) => c.slice(0, -1)))} disabled={!shape && !corners.length} aria-label={t("undo")} title={t("undo")}>
            <Undo2 size={20} aria-hidden />
          </button>
          {mode === "polygon" && !shape && corners.length >= 3 && (
            <button type="button" className={btn.secondary} onClick={() => { setShape(polygonFromCorners(corners)); setCorners([]); }} data-testid="area-finish">
              <Pentagon size={16} aria-hidden /> {t("finishShape")}
            </button>
          )}
        </div>
        {shape && (
          <div className="space-y-3" data-testid="area-form">
            <p className={cx("text-[15px] font-semibold", km2 > MAX_KM2 && "text-[var(--ip-danger)]")}>{t("areaSize", { a: fmtKm2(km2, lang) })}</p>
            {km2 > MAX_KM2 && <Notice tone="error">{t("areaTooBig")}</Notice>}
            <div className="grid grid-cols-[auto_1fr] items-end gap-3">
              <Field label={t("year")} htmlFor="area-year">
                <select id="area-year" className={inputCls} value={year} onChange={(e) => setYear(Number(e.target.value))}>
                  {YEARS.map((y) => <option key={y} value={y}>{lang === "TH" ? `พ.ศ. ${y + 543}` : y}</option>)}
                </select>
              </Field>
              <Field label={t("areaName")} htmlFor="area-name">
                <input id="area-name" className={inputCls} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder={t("areaNamePh")} />
              </Field>
            </div>
            <button type="button" className={cx(btn.primary, "w-full")} disabled={busy || km2 > MAX_KM2 || km2 <= 0} onClick={queue} data-testid="area-queue">
              {busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Send size={16} aria-hidden />} {t("areaQueue")}
            </button>
          </div>
        )}
        </>)}
      </section>

      <section className="space-y-2" aria-label={t("areaJobs")}>
        <h2 className="text-[16px] font-bold">{t("areaJobs")}</h2>
        {status && !status.worker_online && openIds.length > 0 && <Notice tone="warn" testId="engine-offline-area">{t("engineOffLong")}</Notice>}
        {!saved.length ? (
          <p className="text-[14px] text-[var(--ip-muted)]">{t("areaJobsEmpty")}</p>
        ) : (
          <ul className="space-y-1.5" data-testid="area-jobs">
            {saved.map((s) => {
              const j = jobs[s.id];
              const st = j && "status" in j ? j.status : null;
              return (
                <li key={s.id}>
                  <div
                    className={cx("rounded-xl border bg-white px-3 py-2 space-y-1", sel === s.id ? "border-[var(--ip-primary)]" : "border-[var(--ip-line)]")}
                    data-testid="area-job"
                    data-status={st ?? ""}
                  >
                    <button type="button" className="w-full text-left min-h-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)] rounded-md" onClick={() => {
                        setSel(s.id);
                        setDrawOn(false);
                        setCorners([]);
                        setShape(null);
                        setPicked(null);
                      }}>
                      <span className="flex items-center gap-2">
                        {st === "done" ? <CheckCircle2 size={16} className="text-[var(--ip-ok-ink)]" aria-hidden /> : st === "failed" || st === "cancelled" ? <XCircle size={16} className="text-[var(--ip-danger)]" aria-hidden /> : <Loader2 size={16} className={cx(st === "running" && "animate-spin")} aria-hidden />}
                        <span className="flex-1 font-semibold text-[15px] truncate">{s.name}</span>
                        <span className="text-[13px] text-[var(--ip-muted)]">{t("year")} {fmtYear(s.year, lang)}</span>
                      </span>
                      <span className="block text-[13px] text-[var(--ip-muted)]">
                        {st ? t(`job_${st}` as IKey) : j && "error" in j ? j.error : t("loading")} · {fmtDateTime(s.at, lang)}
                      </span>
                    </button>
                    {j && "status" in j && j.status === "failed" && j.error && <p className="text-[13px] text-[var(--ip-danger)]">{t("areaFailed", { e: api.pickLang(j.error, lang) })}</p>}
                    <div className="flex flex-wrap gap-1.5">
                      {(st === "failed" || st === "cancelled") && (
                        <button type="button" className={cx(btn.secondary, "min-h-9 px-3 text-[13px]")} onClick={() => act(() => api.retryJob(s.id))} data-testid="area-retry">
                          <RotateCcw size={14} aria-hidden /> {t("retryJob")}
                        </button>
                      )}
                      {(st === "queued" || st === "running") && (
                        <button type="button" className={cx(btn.ghost, "min-h-9 px-3 text-[13px]")} onClick={() => act(() => api.cancelJob(s.id))}>{t("cancelJob")}</button>
                      )}
                      {st === "done" && j && "status" in j && (
                        <button type="button" className={cx(btn.secondary, "min-h-9 px-3 text-[13px]")} onClick={() => setToSet(j)} data-testid="area-to-set">
                          <Send size={14} aria-hidden /> {t("toSet")}
                        </button>
                      )}
                      <button type="button" className={cx(btn.ghost, "min-h-9 px-2 text-[13px] ml-auto")} onClick={() => forget(s.id)} aria-label={t("remove")} title={t("remove")}>
                        <Trash2 size={14} aria-hidden />
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {result && (
        <section className="space-y-2 rounded-2xl border border-[var(--ip-line)] bg-white p-3" aria-label={t("legend")} data-testid="area-legend">
          <h2 className="text-[16px] font-bold">{t("areaResult", { n: result.features.length })}</h2>
          <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
            {legendGroups.map((g) => (
              <li key={g.key} className="flex items-center gap-1.5 text-[13px]">
                <span className="w-3.5 h-3.5 rounded-[4px] border border-black/20" style={{ background: g.color }} aria-hidden />
                {g.label}
              </li>
            ))}
            <li className="flex items-center gap-1.5 text-[13px]">
              <Square size={14} className="text-[#111827]" strokeDasharray="3 3" aria-hidden /> {t("unsureOutline")}
            </li>
          </ul>
          <h3 className="pt-1 text-[14px] font-bold">{t("areaByClass")}</h3>
          <table className="w-full text-[14px] tabular-nums">
            <tbody>
              {summary.map(([k, v]) => (
                <tr key={k} className="border-t border-[var(--ip-line)]">
                  <td className="py-1 pr-2"><span className="inline-block w-2.5 h-2.5 rounded-sm mr-2 align-middle" style={{ background: colorOf(k) }} aria-hidden />{classLabel(classes, k, lang)}</td>
                  <td className="py-1 pr-2 text-right">{v.n}</td>
                  <td className="py-1 text-right">{v.ha.toLocaleString("en-US", { maximumFractionDigits: 1 })} {t("haUnit")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );

  const map = (
    <div className="relative h-full min-h-[50vh]">
      <GeoMap
        className="h-full w-full"
        ariaLabel={t("tabArea")}
        onMapClick={drawOn && !shape ? onClick : undefined}
        onAreaFeatureClick={(p) => setPicked(p)}
        drawing={shape ? (shape.coordinates[0] ?? []).slice(0, -1) : corners}
        drawClosed={Boolean(shape) || (mode === "polygon" && corners.length >= 3)}
        area={drawOn ? null : result}
        areaColor={colorOf}
        outline={result ? null : outlineOfSel}
        fitKey={sel ?? undefined}
        testId="area-map"
      />
      {drawOn && drawing && mode === "box" && (
        <div className="absolute left-3 top-3 rounded-xl bg-[var(--ip-shell)] text-white px-3 py-2 text-[14px] shadow">{t("areaHint")}</div>
      )}
      {picked && (
        <div className="absolute left-3 bottom-8 max-w-[18rem] rounded-xl bg-white px-3 py-2 text-[14px] shadow-[0_8px_24px_rgba(11,19,38,0.25)]" role="status" data-testid="area-pick">
          <div className="flex items-start gap-2">
            <span className="flex-1 font-bold">{classLabel(classes, String(picked.key), lang)} {pctText(Number(picked.p))}</span>
            <button type="button" className="-m-1 p-1 text-[var(--ip-muted)]" onClick={() => setPicked(null)} aria-label={t("close")}>×</button>
          </div>
          {picked.second ? <div className="text-[var(--ip-muted)]">2: {classLabel(classes, String(picked.second), lang)} {pctText(Number(picked.p2))}</div> : null}
          {picked.ha !== undefined && <div className="text-[var(--ip-muted)]">{Number(picked.ha).toLocaleString("en-US", { maximumFractionDigits: 2 })} {t("haUnit")}</div>}
          {picked.unsure === true && <div className="font-semibold">{t("aiUnsure")}</div>}
        </div>
      )}
    </div>
  );

  return (
    <div className={cx("h-full", desktop ? "grid grid-cols-[380px_minmax(0,1fr)]" : "flex flex-col ip-scroll overflow-y-auto")}>
      {desktop ? (
        <>
          <aside className="ip-scroll overflow-y-auto border-r border-[var(--ip-line)] p-4">{panel}</aside>
          {map}
        </>
      ) : (
        <>
          <div className="h-[52vh] shrink-0 relative">{map}</div>
          <div className="p-3 pb-[max(1rem,env(safe-area-inset-bottom))]">{panel}</div>
        </>
      )}
      {toSet && <ToSetDialog job={toSet} onClose={() => setToSet(null)} />}
    </div>
  );
}

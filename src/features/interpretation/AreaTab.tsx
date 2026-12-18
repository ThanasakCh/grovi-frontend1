import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, ImagePlus, Images, Loader2, Pentagon, RotateCcw, Send, Square, Trash2, Undo2, XCircle } from "lucide-react";
import * as api from "./api";
import type { AreaFeature, AreaJob, InterpSet, Job, PictureSeason, Polygon } from "./types";
import GeoMap from "./GeoMap";
import AreaPicturesCard from "./AreaPicturesCard";
import { activeSeason, offerMake, picturesJobOpen, readySeasons } from "./logic/pictures";
import { boxPolygon, polygonAreaKm2, polygonFromCorners } from "./logic/geo";
import { classColor, groupColors, OTHER } from "./logic/palette";
import { areaFeatureStyle, areaSummary, groupOf, satLevel, tierCounts, UNSURE_COLOR } from "./logic/tiers";
import { classLabel } from "./logic/classSearch";
import { areaParts, km2ToHa } from "./logic/units";
import { fmtDateTime, fmtYear, pctText, useIT, type IKey } from "./strings";
import { useInterp } from "./context";
import { btn, Choice, cx, Dialog, Field, inputCls, Notice, Segmented, Skeleton, useMedia, WORK_YEARS, YearSelect } from "./ui";

const MAX_KM2 = 100;

/** "1,234.5 ไร่" with the hectares in small type beside it (Thai), or hectares then rai (English). */
function Area({ ha, className, stack }: { ha: number; className?: string; stack?: boolean }) {
  const { lang } = useIT();
  const p = areaParts(ha, lang);
  if (stack)
    return (
      <span className={cx("tabular-nums whitespace-nowrap", className)} title={p.sub}>
        {p.main}
        <span className="block text-[11.5px] text-[var(--ip-muted)]">{p.sub}</span>
      </span>
    );
  return (
    <span className={cx("tabular-nums whitespace-nowrap", className)} title={p.sub}>
      {p.main} <span className="text-[12px] font-normal text-[var(--ip-muted)]">({p.sub})</span>
    </span>
  );
}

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
          <Choice id="to-set-target" value={target} onChange={setTarget} testId="to-set-target" label={t("toSetPick")} options={(sets ?? []).map((s) => ({ value: s.id, label: s.name, textValue: s.name, description: t(`policy_${s.ai_policy}` as IKey) }))} />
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
  const [year, setYear] = useState<number>(WORK_YEARS[0]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  // The admin's own area jobs come from the server (GET /interpretation/areas); the selected one is fetched whole.
  const [list, setList] = useState<AreaJob[] | null>(null);
  const [listErr, setListErr] = useState<string | null>(null);
  const [detail, setDetail] = useState<Job | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [toSet, setToSet] = useState<Job | null>(null);
  const [picked, setPicked] = useState<Record<string, unknown> | null>(null);
  const [confirmDel, setConfirmDel] = useState<AreaJob | null>(null);
  // Map clicks draw only in drawing mode; otherwise they open a result polygon's details.
  const [drawOn, setDrawOn] = useState(false);
  const [outlinesOnly, setOutlinesOnly] = useState(false);
  // Season pictures of the selected area job (Sentinel-2 of the year the AI used), laid under the result polygons.
  const [picOn, setPicOn] = useState(false);
  const [season, setSeason] = useState<PictureSeason>("early");
  const [picOpacity, setPicOpacity] = useState(0.85);
  const [picQueueing, setPicQueueing] = useState(false);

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

  const loadList = useCallback(async () => {
    try {
      const l = await api.listAreas();
      setList(l);
      setListErr(null);
      return l;
    } catch (e) {
      setListErr(errText(e));
      return null;
    }
  }, [errText]);
  // First visit: open the newest job (the map frames its result or outline), or start drawing when there is none.
  useEffect(() => {
    loadList().then((l) => {
      if (!l) return;
      if (l.length) setSel((s) => s ?? l[0].id);
      else setDrawOn(true);
    });
  }, [loadList]);
  const openCount = (list ?? []).filter((j) => j.status === "queued" || j.status === "running").length;
  useEffect(() => {
    if (!openCount) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") loadList();
    }, 5000);
    return () => window.clearInterval(id);
  }, [openCount, loadList]);
  // The selected job, fetched again whenever its status in the list changes (queued → running → done).
  const selStatus = list?.find((j) => j.id === sel)?.status;
  useEffect(() => {
    let alive = true;
    if (!sel) {
      setDetail(null);
      return;
    }
    api.getJob(sel).then((j) => alive && setDetail(j)).catch((e) => alive && toast(errText(e), "error"));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, selStatus]);

  const select = (id: string) => {
    setSel(id);
    setDrawOn(false);
    setCorners([]);
    setShape(null);
    setPicked(null);
  };
  const queue = async () => {
    if (!shape) return;
    setBusy(true);
    try {
      const j = await api.createArea({ geometry: shape, year, ...(name.trim() ? { name: name.trim() } : {}) });
      setDetail(j);
      select(j.id);
      setName("");
      await loadList();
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
      if (j.id === sel) setDetail(j);
      await loadList();
      refreshStatus();
    } catch (e) {
      toast(errText(e), "error");
    }
  };
  const remove = async (job: AreaJob) => {
    try {
      await api.deleteArea(job.id);
      setConfirmDel(null);
      const l = await loadList();
      if (sel === job.id) setSel(l?.[0]?.id ?? null);
      refreshStatus();
    } catch (e) {
      toast(errText(e), "error");
    }
  };

  const selJob = detail && detail.id === sel ? detail : null;
  const result = selJob?.status === "done" ? selJob.result : null;
  const pics = result?.pictures ?? null;
  const picReady = readySeasons(pics);
  const picJob = selJob?.pictures_job ?? null;
  const picJobOpen = picturesJobOpen(picJob);
  const picBusy = picQueueing || picJobOpen;
  const activePic = activeSeason(pics, season);
  // Keep the switch on a season that has a picture (the first one, when the chosen one has none).
  useEffect(() => {
    if (activePic && activePic.season !== season) setSeason(activePic.season);
  }, [activePic, season]);
  // While a pictures job is open, fetch the selected job every 5 s until its pictures arrive.
  useEffect(() => {
    if (!sel || !picJobOpen) return;
    const id = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      api.getJob(sel).then((j) => setDetail((d) => (d && d.id === j.id ? j : d))).catch(() => undefined);
    }, 5000);
    return () => window.clearInterval(id);
  }, [sel, picJobOpen]);
  // A picture link lasts about an hour: when the map cannot load it, fetch fresh links (at most once a minute).
  const lastRelink = useRef(0);
  const relink = useCallback(() => {
    if (!sel || Date.now() - lastRelink.current < 60_000) return;
    lastRelink.current = Date.now();
    api.getJob(sel).then((j) => setDetail((d) => (d && d.id === j.id ? j : d))).catch(() => undefined);
  }, [sel]);
  // Pictures asked for with "สร้างภาพ" are shown as soon as they arrive (while the same job stays selected).
  const awaitPics = useRef<string | null>(null);
  useEffect(() => {
    if (awaitPics.current && awaitPics.current === sel && picReady.length) {
      awaitPics.current = null;
      setPicOn(true);
    }
  }, [sel, picReady.length]);
  const makePictures = async () => {
    if (!sel) return;
    awaitPics.current = sel;
    setPicQueueing(true);
    try {
      await api.queueAreaPictures(sel);
      const j = await api.getJob(sel);
      setDetail((d) => (d && d.id === j.id ? j : d));
      refreshStatus();
    } catch (e) {
      toast(errText(e), "error");
    } finally {
      setPicQueueing(false);
    }
  };
  const picOverlay = picOn && !drawOn && pics !== null;
  // On phone and iPad the button sits below the map: turning the pictures on brings the map back into view.
  const mapBox = useRef<HTMLDivElement>(null);
  const togglePics = () => {
    const on = !picOn;
    setPicOn(on);
    if (on && !desktop) window.requestAnimationFrame(() => mapBox.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const picImage =
    picOverlay && pics?.bounds && activePic?.url
      ? { url: activePic.url, corners: pics.bounds, opacity: picOpacity }
      : null;
  const styleOf = useCallback((p: AreaFeature["properties"]) => areaFeatureStyle(p, classes), [classes]);
  const summary = useMemo(() => (result ? areaSummary(result.features, classes) : []), [result, classes]);
  const totalHa = summary.reduce((s, r) => s + r.ha, 0);
  const gcolors = useMemo(() => groupColors(classes), [classes]);
  const groupLabel = (key: string) => {
    const g = classes?.groups.find((x) => x.key === key);
    return g ? (lang === "TH" ? g.th : g.en) : key;
  };
  const rowLabel = (r: (typeof summary)[number]) =>
    r.tier === "class" ? classLabel(classes, r.key, lang) : r.tier === "group" ? t("areaRowGroup", { g: groupLabel(r.key) }) : t("tierUnsure");
  const rowColor = (r: (typeof summary)[number]) => (r.tier === "class" ? classColor(classes, r.key) : r.tier === "group" ? gcolors[r.key] ?? OTHER : UNSURE_COLOR);
  const legendGroups = useMemo(() => {
    if (!result || !classes) return [];
    const present = new Set<string>();
    for (const f of result.features) {
      const lv = satLevel(f.properties);
      if (lv === "class") present.add(groupOf(classes, f.properties.key) ?? "?");
      else if (lv === "group") present.add(f.properties.group || (groupOf(classes, f.properties.key) ?? "?"));
    }
    return classes.groups.filter((g) => present.has(g.key)).map((g) => ({ key: g.key, label: lang === "TH" ? g.th : g.en, color: gcolors[g.key] ?? OTHER }));
  }, [result, classes, lang, gcolors]);

  const outlineOfSel = selJob && (selJob.payload as { geometry?: Polygon }).geometry ? ((selJob.payload as { geometry?: Polygon }).geometry as Polygon) : null;
  const drawing = !shape && corners.length > 0;
  const jobName = (j: AreaJob) => j.name || `${t("tabArea")} ${j.km2 !== null ? areaParts(km2ToHa(j.km2), lang).main : ""}`;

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
        {drawOn && (
          <>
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
              {list && list.length > 0 && (
                <button type="button" className={cx(btn.ghost, "ml-auto text-[14px]")} onClick={() => { setDrawOn(false); setShape(null); setCorners([]); }}>
                  {t("cancel")}
                </button>
              )}
            </div>
            {shape && (
              <div className="space-y-3" data-testid="area-form">
                <p className={cx("text-[15px] font-semibold", km2 > MAX_KM2 && "text-[var(--ip-danger)]")}>
                  {t("areaSizeLabel")} <Area ha={km2ToHa(km2)} />
                </p>
                {km2 > MAX_KM2 && <Notice tone="error">{t("areaTooBig")}</Notice>}
                <div className="grid grid-cols-[auto_1fr] items-end gap-3">
                  <Field label={t("year")} htmlFor="area-year">
                    <YearSelect id="area-year" value={year} onChange={(v) => v !== "" && setYear(v)} label={t("year")} />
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
          </>
        )}
      </section>

      <section className="space-y-2" aria-label={t("areaJobs")}>
        <h2 className="text-[16px] font-bold">{t("areaJobs")}</h2>
        {status && !status.worker_online && openCount > 0 && <Notice tone="warn" testId="engine-offline-area">{t("engineOffLong")}</Notice>}
        {listErr ? (
          <Notice tone="error" action={<button type="button" className={btn.secondary} onClick={() => loadList()}>{t("retry")}</button>}>{listErr}</Notice>
        ) : list === null ? (
          <div className="space-y-1.5">{[0, 1].map((i) => <Skeleton key={i} className="h-20 w-full rounded-xl" />)}</div>
        ) : !list.length ? (
          <p className="text-[14px] text-[var(--ip-muted)]">{t("areaJobsEmpty")}</p>
        ) : (
          <ul className="space-y-1.5" data-testid="area-jobs">
            {list.map((j) => {
              const st = j.status;
              return (
                <li key={j.id}>
                  <div
                    className={cx("rounded-xl border bg-white px-3 py-2 space-y-1", sel === j.id ? "border-[var(--ip-primary)]" : "border-[var(--ip-line)]")}
                    data-testid="area-job"
                    data-status={st}
                  >
                    <button type="button" className="w-full text-left min-h-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)] rounded-md" onClick={() => select(j.id)} aria-current={sel === j.id ? "true" : undefined}>
                      <span className="flex items-center gap-2">
                        {st === "done" ? <CheckCircle2 size={16} className="text-[var(--ip-ok-ink)]" aria-hidden /> : st === "failed" || st === "cancelled" ? <XCircle size={16} className="text-[var(--ip-danger)]" aria-hidden /> : <Loader2 size={16} className={cx(st === "running" && "animate-spin")} aria-hidden />}
                        <span className="flex-1 font-semibold text-[15px] truncate">{jobName(j)}</span>
                        <span className="text-[13px] text-[var(--ip-muted)]">{t("year")} {fmtYear(j.year, lang)}</span>
                      </span>
                      <span className="block text-[13px] text-[var(--ip-muted)]">
                        {t(`job_${st}` as IKey)} · {fmtDateTime(j.created_at, lang)}
                      </span>
                      {j.counts && (
                        <span className="block text-[13px] text-[var(--ip-ink)]">
                          {t("areaCounts", { n: j.counts.features.toLocaleString("en-US") })} · <Area ha={j.counts.ha} />
                        </span>
                      )}
                      {(() => {
                        const tc = tierCounts(j.counts);
                        return tc ? (
                          <span className="block text-[12.5px] text-[var(--ip-muted)] tabular-nums" data-testid="area-tier-counts">
                            {t("areaTierCounts", { c: tc.class.toLocaleString("en-US"), g: tc.group.toLocaleString("en-US"), u: tc.unsure.toLocaleString("en-US") })}
                          </span>
                        ) : null;
                      })()}
                    </button>
                    {st === "failed" && j.error && <p className="text-[13px] text-[var(--ip-danger)]">{t("areaFailed", { e: api.pickLang(j.error, lang) })}</p>}
                    {st === "done" && selJob && selJob.id === j.id && (
                      <div className="space-y-1 text-[12.5px] leading-relaxed text-[var(--ip-muted)]" data-testid="area-pics-note">
                        <p>{t("picNote")}</p>
                        {!pics && !picBusy && <p>{t("picMissing")}</p>}
                        {picJob?.status === "failed" && !picReady.length && (
                          <p className="text-[var(--ip-danger)]">{t("picFailed", { e: picJob.error ? api.pickLang(picJob.error, lang) : "–" })}</p>
                        )}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-1.5">
                      {(st === "failed" || st === "cancelled") && (
                        <button type="button" className={cx(btn.secondary, "min-h-9 px-3 text-[13px]")} onClick={() => act(() => api.retryJob(j.id))} data-testid="area-retry">
                          <RotateCcw size={14} aria-hidden /> {t("retryJob")}
                        </button>
                      )}
                      {(st === "queued" || st === "running") && (
                        <button type="button" className={cx(btn.ghost, "min-h-9 px-3 text-[13px]")} onClick={() => act(() => api.cancelJob(j.id))}>{t("cancelJob")}</button>
                      )}
                      {st === "done" && selJob && selJob.id === j.id && (
                        <button type="button" className={cx(btn.secondary, "min-h-9 px-3 text-[13px]")} onClick={() => setToSet(selJob)} data-testid="area-to-set">
                          <Send size={14} aria-hidden /> {t("toSet")}
                        </button>
                      )}
                      {st === "done" && selJob && selJob.id === j.id && pics && (
                        <button
                          type="button"
                          className={cx(picOn ? btn.ai : btn.secondary, "min-h-9 px-3 text-[13px]")}
                          onClick={togglePics}
                          aria-pressed={picOn}
                          data-testid="area-pics-toggle"
                        >
                          <Images size={14} aria-hidden /> {t("picShow")}
                        </button>
                      )}
                      {st === "done" && selJob && selJob.id === j.id && (offerMake(pics) || picBusy) && (
                        <button type="button" className={cx(btn.secondary, "min-h-9 px-3 text-[13px]")} onClick={makePictures} disabled={picBusy} data-testid="area-pics-make">
                          {picBusy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <ImagePlus size={14} aria-hidden />}{" "}
                          {picBusy ? t(picJob?.status === "running" ? "picMaking" : "picQueued") : t(pics ? "picMakeAgain" : "picMake")}
                        </button>
                      )}
                      <button type="button" className={cx(btn.ghost, "min-h-9 px-2 text-[13px] ml-auto")} onClick={() => setConfirmDel(j)} aria-label={t("deleteArea")} title={t("deleteArea")} data-testid="area-delete">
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
          <h2 className="text-[16px] font-bold">{t("areaResult", { n: result.features.length.toLocaleString("en-US") })}</h2>
          <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
            {legendGroups.map((g) => (
              <li key={g.key} className="flex items-center gap-1.5 text-[13px]">
                <span className="w-3.5 h-3.5 rounded-[4px] border border-black/20" style={{ background: g.color }} aria-hidden />
                {g.label}
              </li>
            ))}
          </ul>
          <h3 className="pt-1 text-[14px] font-bold">{t("tierLegendTitle")}</h3>
          <ul className="space-y-1.5" data-testid="area-tier-legend">
            <li className="flex items-center gap-2 text-[13px]">
              <span className="w-5 h-3.5 rounded-[4px] border border-black/20 bg-[var(--ip-muted)]" aria-hidden />
              {t("tierLegendClass")}
            </li>
            <li className="flex items-center gap-2 text-[13px]">
              <span className="ip-hatch-swatch w-5 h-3.5 rounded-[4px] border border-black/20 bg-[var(--ip-muted)]" aria-hidden />
              {t("tierLegendGroup")}
            </li>
            <li className="flex items-center gap-2 text-[13px]">
              <span className="w-5 h-3.5 rounded-[4px] bg-[var(--ip-shell)] flex items-center justify-center" aria-hidden>
                <Square size={12} className="text-white" strokeDasharray="3 2.5" />
              </span>
              {t("tierLegendUnsure")}
            </li>
          </ul>
          <label className="flex items-center gap-2 min-h-11 text-[14px] cursor-pointer">
            <input type="checkbox" className="w-5 h-5 accent-[var(--ip-primary)]" checked={outlinesOnly} onChange={(e) => setOutlinesOnly(e.target.checked)} data-testid="area-outlines-only" />
            {t("outlinesOnly")}
          </label>
          <h3 className="pt-1 text-[14px] font-bold">{t("areaByClass")}</h3>
          <table className="w-full text-[14px] tabular-nums">
            <thead>
              <tr className="text-left text-[12px] text-[var(--ip-muted)]">
                <th className="py-1 pr-2 font-semibold">{t("q3")}</th>
                <th className="py-1 pr-2 font-semibold text-right">{t("plots")}</th>
                <th className="py-1 font-semibold text-right">{t("areaCol")}</th>
              </tr>
            </thead>
            <tbody>
              {summary.map((r) => (
                <tr key={`${r.tier}:${r.key}`} className={cx("border-t border-[var(--ip-line)]", r.tier !== "class" && "text-[var(--ip-muted)]")} data-tier={r.tier}>
                  <td className="py-1 pr-2">
                    <span
                      className={cx("inline-block w-2.5 h-2.5 rounded-sm mr-2 align-middle", r.tier === "group" && "ip-hatch-swatch", r.tier === "unsure" && "border border-dashed border-[var(--ip-muted)]")}
                      style={{ backgroundColor: r.tier === "unsure" ? "transparent" : rowColor(r) }}
                      aria-hidden
                    />
                    {rowLabel(r)}
                  </td>
                  <td className="py-1 pr-2 text-right">{r.n}</td>
                  <td className="py-1 text-right"><Area ha={r.ha} stack /></td>
                </tr>
              ))}
              <tr className="border-t-2 border-[var(--ip-line-strong)] font-semibold">
                <td className="py-1 pr-2">{t("total")}</td>
                <td className="py-1 pr-2 text-right">{result.features.length}</td>
                <td className="py-1 text-right"><Area ha={totalHa} stack /></td>
              </tr>
            </tbody>
          </table>
        </section>
      )}
    </div>
  );

  // Desktop: the card floats over the map. Phone and iPad: it sits right under the map, so the map stays clear.
  const picCard = (className: string) =>
    picOverlay && pics ? (
      <AreaPicturesCard
        className={className}
        pics={pics}
        year={pics.year ?? (selJob?.payload?.year as number | undefined) ?? null}
        season={activePic?.season ?? null}
        onSeason={setSeason}
        opacity={picOpacity}
        onOpacity={setPicOpacity}
        onClose={() => setPicOn(false)}
      />
    ) : null;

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
        areaStyle={styleOf}
        outlinesOnly={outlinesOnly}
        image={picImage}
        onImageError={relink}
        outline={drawOn || result ? null : outlineOfSel}
        // Frame the job whenever it is opened and again when its result arrives (queued → done).
        fitKey={drawOn ? undefined : `${sel ?? ""}|${selJob ? "j" : ""}|${result ? "r" : ""}`}
        testId="area-map"
      />
      {desktop && picCard("absolute left-3 top-3 w-[21rem] z-10 bg-white/95 shadow-[0_8px_24px_rgba(11,19,38,0.25)]")}
      {drawOn && drawing && mode === "box" && (
        <div className="absolute left-3 top-3 rounded-xl bg-[var(--ip-shell)] text-white px-3 py-2 text-[14px] shadow">{t("areaHint")}</div>
      )}
      {picked && (
        <div className="absolute left-3 bottom-8 max-w-[18rem] rounded-xl bg-white px-3 py-2 text-[14px] shadow-[0_8px_24px_rgba(11,19,38,0.25)]" role="status" data-testid="area-pick">
          {(() => {
            const lv = satLevel({ level: picked.level as string | null | undefined, unsure: picked.unsure === true });
            const crop = `${classLabel(classes, String(picked.key), lang)} ${pctText(Number(picked.p))}`;
            const head =
              lv === "class" ? crop
              : lv === "group" && picked.group ? `${t("tierGroupHead", { g: groupLabel(String(picked.group)) })}${typeof picked.pg === "number" ? ` ${pctText(picked.pg)}` : ""}`
              : t("tierUnsure");
            return (
              <>
                <div className="flex items-start gap-2">
                  <span className="flex-1 font-bold" data-testid="area-pick-head" data-tier={lv ?? ""}>{head}</span>
                  <button type="button" className="-m-1 p-1 text-[var(--ip-muted)]" onClick={() => setPicked(null)} aria-label={t("close")}>×</button>
                </div>
                {lv !== "class" && <div>{t("closestIs", { c: crop })}</div>}
              </>
            );
          })()}
          {picked.second ? <div className="text-[var(--ip-muted)]">{t("secondIs", { c: `${classLabel(classes, String(picked.second), lang)} ${pctText(Number(picked.p2))}` })}</div> : null}
          {picked.ha !== undefined && <div className="text-[var(--ip-muted)]"><Area ha={Number(picked.ha)} /></div>}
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
          <div ref={mapBox} className="h-[52vh] shrink-0 relative">{map}</div>
          {picCard("mx-3 mt-3 border border-[var(--ip-line)]")}
          <div className="p-3 pb-[max(1rem,env(safe-area-inset-bottom))]">{panel}</div>
        </>
      )}
      {toSet && <ToSetDialog job={toSet} onClose={() => setToSet(null)} />}
      {confirmDel && (
        <Dialog
          title={t("deleteArea")}
          onClose={() => setConfirmDel(null)}
          testId="area-delete-dialog"
          footer={
            <>
              <button type="button" className={btn.secondary} onClick={() => setConfirmDel(null)}>{t("cancel")}</button>
              <button type="button" className={cx(btn.primary, "bg-[var(--ip-danger)] hover:bg-[#8f1c13]")} onClick={() => remove(confirmDel)} data-testid="area-delete-confirm">
                {t("delete")}
              </button>
            </>
          }
        >
          <p className="text-[15px]">
            {confirmDel.status === "queued" || confirmDel.status === "running" ? t("deleteAreaOpen", { n: jobName(confirmDel) }) : t("deleteAreaBody", { n: jobName(confirmDel) })}
          </p>
        </Dialog>
      )}
    </div>
  );
}

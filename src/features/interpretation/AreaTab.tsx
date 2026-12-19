import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CheckCircle2, ChevronLeft, ImagePlus, Images, Layers, Loader2, PenLine, Pentagon, RotateCcw, Send, ShieldCheck, Trash2, Undo2, XCircle } from "lucide-react";
import * as api from "./api";
import type { AreaAnswer, AreaFeature, AreaJob, AreaResult, InterpSet, ItemJob, Job, PictureSeason, Polygon, RoundDetail } from "./types";
import GeoMap from "./GeoMap";
import AreaPicturesCard from "./AreaPicturesCard";
import { activeSeason, offerMake, picturesJobOpen, readySeasons } from "./logic/pictures";
import { boxPolygon, polygonAreaKm2, polygonFromCorners } from "./logic/geo";
import { areaFeatureStyle, colorOfClass, groupOf, tierCounts } from "./logic/tiers";
import { answersFor, className, classRows, levelTotals, popupData, ringCenter } from "./logic/areaView";
import { changeTable, guidanceCount, isAnswered, openSuggestions, rerunError, rerunGate, rerunOpen, rerunState, roundCount, roundPick, usableNow, type ChangeResult, type GuidanceCounts, type SinceLatest } from "./logic/rounds";
import { surfaceFor } from "./logic/check";
import { parseScores } from "./logic/accuracy";
import { areaParts, km2ToHa } from "./logic/units";
import { fmtDateTime, fmtYear, useIT, type IKey } from "./strings";
import { useInterp } from "./context";
import { btn, Choice, cx, Dialog, Field, inputCls, Notice, Segmented, Skeleton, useMedia, WORK_YEARS, YearSelect } from "./ui";
import { areaNum, ClassTable, ConfNote, LayerCard, LevelStrip, PlotPopup, PlotToSetDialog, RerunCard, RoundControls, TierLegend, type BaseLayer, type CompareMode } from "./AreaResult";
import { ChangePanel, changeOverlay, CompareTable, RoundSummary, SuggestionsCard, SwipeMaps } from "./AreaRounds";
import { useAreaAnswers, useAreaEdit } from "./AreaEdit";
import { useAreaCheck } from "./AreaCheck";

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
    let k = 0;
    try {
      while (start !== null) {
        const res = await api.jobToSet(job.id, start, { set_id: target });
        c += res.created;
        r += res.rejected;
        k += res.skipped ?? 0;
        setProgress({ c, r, t: res.total_features });
        start = res.next_start;
      }
      toast(k ? t("toSetDoneSkip", { c, k }) : t("toSetDone", { c }));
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

/**
 * แปลพื้นที่: draw a box or polygon, pick a year, queue an area job, read the result (v2 look: LDD colours on a
 * greyscale photo, class table as the legend, click popup), send one plot or all plots to a set.
 */
export default function AreaTab() {
  const { t, lang } = useIT();
  const { classes, errText, toast, status, refreshStatus } = useInterp();
  const desktop = useMedia("(min-width: 1024px)");
  const [params, setParams] = useSearchParams();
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
  // "job": the panel shows the selected job's result; "list": drawing and the job list.
  const [view, setView] = useState<"list" | "job">("list");
  const [toSet, setToSet] = useState<Job | null>(null);
  const [confirmDel, setConfirmDel] = useState<AreaJob | null>(null);
  // Map clicks draw only in drawing mode; otherwise they open a result polygon's popup.
  const [drawOn, setDrawOn] = useState(false);
  // Result display (layer card).
  const [base, setBase] = useState<BaseLayer>("grey");
  const [photoOpacity, setPhotoOpacity] = useState(1);
  const [resultOpacity, setResultOpacity] = useState(0.55);
  const [guesses, setGuesses] = useState(false);
  const [showBadges, setShowBadges] = useState(true);
  // Open on desktop; folded to a button on the small map of phone and iPad (list view).
  const [layerOpen, setLayerOpen] = useState(() => window.matchMedia("(min-width: 1024px)").matches);
  const [picked, setPicked] = useState<{ index: number; at: [number, number] } | null>(null);
  const [selKey, setSelKey] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ key: number; coords: number[][] } | null>(null);
  // Round shown on the map (null = the latest) and the earlier round it is compared with (null = the one before).
  const [shownSel, setShownSel] = useState<number | null>(null);
  const [againstSel, setAgainstSel] = useState<number | null>(null);
  const [compare, setCompare] = useState<CompareMode>("off");
  const [sheetFull, setSheetFull] = useState(true);
  const [plotToSet, setPlotToSet] = useState<{ indexes: number[]; round: number } | null>(null);
  // Plots of the selected job sent to a person (GET /areas/{id}/answers, every round), with the sets' names.
  const [answerRows, setAnswerRows] = useState<AreaAnswer[]>([]);
  const [setNames, setSetNames] = useState<Map<string, string>>(new Map());
  const [answersErr, setAnswersErr] = useState<string | null>(null);
  const [guidance, setGuidance] = useState<{ counts: GuidanceCounts | null; since: SinceLatest | null }>({ counts: null, since: null });
  // Rounds 2+ of the selected job, fetched when shown; the older round of the round switch.
  const [roundData, setRoundData] = useState<Record<number, RoundDetail>>({});
  const [roundErr, setRoundErr] = useState<{ n: number; e: string } | null>(null);
  const [rerunBusy, setRerunBusy] = useState(false);
  // "result": the map and its table; "edit": shape editing and point answers; "check": the accuracy check.
  const [pane, setPane] = useState<"result" | "edit" | "check">("result");
  // Season pictures of the selected area job (Sentinel-2 of the year the AI used): the "ภาพที่ AI ใช้" layer.
  const [season, setSeason] = useState<PictureSeason>("early");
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
  // First visit: open the newest job (its result when it is done), or start drawing when there is none.
  useEffect(() => {
    loadList().then((l) => {
      if (!l) return;
      if (l.length) {
        setSel((s) => s ?? l[0].id);
        if (l[0].status === "done") setView("job");
      } else setDrawOn(true);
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
    if (id !== sel) {
      setRoundData({});
      setShownSel(null);
      setAgainstSel(null);
      setCompare("off");
      setPane("result");
    }
    setSel(id);
    setDrawOn(false);
    setCorners([]);
    setShape(null);
    setPicked(null);
    setSelKey(null);
    if (list?.find((j) => j.id === id)?.status === "done") setView("job");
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
      if (sel === job.id) {
        setSel(l?.[0]?.id ?? null);
        setView("list");
      }
      refreshStatus();
    } catch (e) {
      toast(errText(e), "error");
    }
  };

  const selJob = detail && detail.id === sel ? detail : null;
  const result = selJob?.status === "done" ? selJob.result : null;
  const baseFeatures = useMemo(() => result?.features ?? [], [result]);
  // Rounds: 1 = the first pass (job result), 2+ = guided re-runs (fetched on demand).
  const nRounds = roundCount(selJob);
  const latest = nRounds;
  const { shown: shownRound, against: againstN } = roundPick(latest, shownSel, againstSel);
  const cmp: CompareMode = againstN === null ? "off" : compare;
  const comparing = cmp !== "off";
  const featuresOf = useCallback((n: number): AreaFeature[] | null => (n === 1 ? baseFeatures : roundData[n]?.result?.features ?? null), [baseFeatures, roundData]);
  const needRounds = useMemo(
    () => [...new Set([shownRound, ...(againstN !== null ? [againstN] : []), ...(pane === "check" ? [latest] : [])])].filter((n) => n > 1),
    [againstN, latest, shownRound, pane],
  );
  useEffect(() => {
    if (!sel || !result) return;
    let alive = true;
    for (const n of needRounds) {
      if (roundData[n]) continue;
      api.getRound(sel, n).then((r) => alive && setRoundData((d) => ({ ...d, [n]: r }))).catch((e) => alive && setRoundErr({ n, e: errText(e) }));
    }
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, result, needRounds.join(",")]);
  const shownFeatures = featuresOf(shownRound);
  const features = useMemo(() => shownFeatures ?? [], [shownFeatures]);
  const roundLoading = result !== null && shownFeatures === null;
  const brief = selJob?.rounds?.find((r) => r.round === shownRound) ?? null;
  // The re-run job: polled every 5 s while it is queued or running; a new round opens the latest view.
  const rrState = rerunState(selJob);
  const rrOpen = rerunOpen(rrState);
  useEffect(() => {
    if (!sel || !rrOpen) return;
    const id = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      api.getJob(sel).then((j) => setDetail((d) => (d && d.id === j.id ? j : d))).catch(() => undefined);
    }, 5000);
    return () => window.clearInterval(id);
  }, [sel, rrOpen]);
  const seenLatest = useRef<{ id: string | null; n: number }>({ id: null, n: 1 });
  useEffect(() => {
    if (!selJob) return;
    const prev = seenLatest.current;
    if (prev.id === selJob.id && latest > prev.n) {
      setShownSel(null);
      setAgainstSel(null);
      setCompare("off");
      toast(t("rrGotRound", { n: latest }), "ok");
    }
    seenLatest.current = { id: selJob.id, n: latest };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selJob?.id, latest]);
  const rerun = async () => {
    if (!sel) return;
    setRerunBusy(true);
    try {
      const j = await api.rerunArea(sel);
      const brief: ItemJob = { id: j.id, type: j.type, status: j.status, error: j.error, attempts: j.attempts, created_at: j.created_at, finished_at: j.finished_at };
      setDetail((d) => (d && d.id === sel ? { ...d, rerun_job: brief } : d));
      refreshStatus();
    } catch (e) {
      toast(errText(e), "error");
    } finally {
      setRerunBusy(false);
    }
  };
  const pics = result?.pictures ?? null;
  const picReady = readySeasons(pics);
  const picJob = selJob?.pictures_job ?? null;
  const picJobOpen = picturesJobOpen(picJob);
  const picBusy = picQueueing || picJobOpen;
  const activePic = activeSeason(pics, season);
  const jobYear = (selJob?.payload?.year as number | undefined) ?? null;
  // Keep the switch on a season that has a picture (the first one, when the chosen one has none).
  useEffect(() => {
    if (activePic && activePic.season !== season) setSeason(activePic.season);
  }, [activePic, season]);
  // A job without pictures cannot stay on the "ภาพที่ AI ใช้" layer.
  useEffect(() => {
    if (base === "ai" && !picReady.length) setBase("grey");
  }, [base, picReady.length]);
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
      setBase("ai");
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
  const showingResult = !drawOn && result !== null;
  const picOverlay = base === "ai" && showingResult && pics !== null;
  // On phone and iPad the job list sits below the map: turning the pictures on brings the map back into view.
  const mapBox = useRef<HTMLDivElement>(null);
  const togglePics = () => {
    const on = base !== "ai";
    setBase(on ? "ai" : "grey");
    if (on && !desktop) window.requestAnimationFrame(() => mapBox.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const picImage = picOverlay && pics?.bounds && activePic?.url ? { url: activePic.url, corners: pics.bounds, opacity: photoOpacity } : null;

  // Plots sent to a person (every round): read once per finished job, again after "ตอบแปลงนี้" and after a re-run.
  const loadAnswers = useCallback(async () => {
    if (!sel) return;
    try {
      const [summ, sets] = await Promise.all([api.areaAnswers(sel), api.listSets()]);
      setAnswerRows(summ.answers);
      setGuidance({ counts: summ.guidance ?? null, since: summ.since_latest ?? null });
      setSetNames(new Map(sets.map((x) => [x.id, x.name])));
      setAnswersErr(null);
    } catch (e) {
      setAnswersErr(errText(e));
    }
  }, [sel, errText]);
  useEffect(() => {
    setAnswerRows([]);
    setGuidance({ counts: null, since: null });
    setAnswersErr(null);
    if (result) loadAnswers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, result, latest]);
  const answers = useMemo(() => answersFor(answerRows, setNames, shownRound, features.length), [answerRows, setNames, shownRound, features.length]);
  // Shapes and point answers of the job (the edit mode and the re-run card).
  const answerData = useAreaAnswers(sel, result !== null);
  // Shapes or point answers changed (edit mode): the re-run counts and "new since the latest round" change too.
  const answerDataSeen = useRef(false);
  useEffect(() => {
    if (!answerDataSeen.current) {
      answerDataSeen.current = true;
      return;
    }
    if (result) loadAnswers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answerData.shapes, answerData.points]);

  const styleOf = useCallback((p: AreaFeature["properties"]) => areaFeatureStyle(p, classes), [classes]);
  const rows = useMemo(() => classRows(features), [features]);
  const totals = useMemo(() => levelTotals(features), [features]);
  // Progress over every round: plots sent (round, index) and those answered.
  const progress = useMemo(() => {
    const m = new Map<string, boolean>();
    for (const r of answerRows) {
      const k = `${r.round}:${r.index ?? r.item_id}`;
      m.set(k, (m.get(k) ?? false) || isAnswered(r));
    }
    return { sent: m.size, answered: [...m.values()].filter(Boolean).length };
  }, [answerRows]);
  // What a re-run would use now: the server's own count (an edited plot carrying its plot's answer counts as an edited
  // plot, as in a round's report); the page's count only when the server does not send it.
  const localUsable = guidanceCount(answerRows, answerData.counts.points, answerData.counts.shapesWithCrop);
  const now = usableNow(guidance.counts, { total: localUsable, plots: localUsable - answerData.counts.points - answerData.counts.shapesWithCrop, points: answerData.counts.points, shapes: answerData.counts.shapesWithCrop });
  const usable = now.total;
  const usableCounts = { plots: now.plots, points: now.points, shapes: now.shapes };
  const accuracy = useMemo(() => parseScores(status?.scores).satellite?.main?.accuracy ?? null, [status]);
  // Shape editing and the accuracy check (each owns its panel and what the map shows while it is open).
  const outlineGeom = selJob && (selJob.payload as { geometry?: Polygon }).geometry ? ((selJob.payload as { geometry?: Polygon }).geometry as Polygon) : null;
  const edit = useAreaEdit({ jobId: sel, round: shownRound, base: features, active: pane === "edit", data: answerData });
  const imagery = picReady.length ? (
    <button type="button" className={cx(base === "ai" ? btn.ai : btn.secondary, "min-h-10 px-3 text-[13.5px]")} onClick={() => setBase(base === "ai" ? "colour" : "ai")} aria-pressed={base === "ai"} data-testid="check-pics">
      <Images size={15} aria-hidden /> {t("ckPics")}
    </button>
  ) : (
    <span className="text-[12.5px] text-[var(--ip-muted)]">{t("ckPicsNone")}</span>
  );
  const check = useAreaCheck({
    jobId: sel,
    active: pane === "check",
    featuresOf,
    shownRound,
    latestRound: latest,
    boundaryHa: outlineGeom ? km2ToHa(polygonAreaKm2(outlineGeom)) : 0,
    year: jobYear,
    imagery,
  });
  const surface = surfaceFor(pane === "check" ? (check.phase === "answer" ? "check-answer" : check.phase === "report" ? "check-report" : "check-setup") : pane);
  // Leaving the answering screen puts the colour photo back to greyscale (the AI pictures stay if chosen).
  useEffect(() => {
    if (!surface.greyBase && base === "grey") setBase("colour");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [surface.greyBase]);
  const openPane = (p: "result" | "edit" | "check") => {
    setPane(p);
    setPicked(null);
    setSelKey(null);
    if (p === "edit") setCompare("off");
  };

  // Badges of plots sent to a person, from every round whose map is loaded (placed on that round's plot).
  const badges = useMemo(() => {
    if (!showBadges || !showingResult || !surface.badges || cmp === "swipe") return [];
    const out: { index: number; lonLat: [number, number]; n: number; done: boolean; title: string }[] = [];
    const rounds = [...new Set(answerRows.map((r) => r.round ?? 1))];
    for (const r of rounds) {
      const fs = featuresOf(r);
      if (!fs) continue;
      for (const a of answersFor(answerRows, setNames, r, fs.length).values()) {
        const at = ringCenter(fs[a.index]);
        if (!at) continue;
        out.push({ index: r === shownRound ? a.index : -1 - out.length, lonLat: at, n: a.seq, done: a.answered, title: a.answered ? t("badgeDone", { s: a.seq, c: a.cropKey ? className(classes, a.cropKey, lang, true) : "–" }) : t("badgeTodo", { s: a.seq }) });
      }
    }
    return out;
  }, [showBadges, showingResult, surface.badges, cmp, answerRows, setNames, featuresOf, shownRound, classes, lang, t]);
  // "แปลงที่ควรตอบต่อ": the latest round's suggestions not yet sent to a person.
  const latestBrief = selJob?.rounds?.find((r) => r.round === latest) ?? null;
  const suggestions = useMemo(() => {
    const fs = featuresOf(latest);
    if (!fs || latest < 2) return [];
    const sent = new Set(answerRows.filter((r) => r.round === latest && r.index !== null).map((r) => r.index as number));
    return openSuggestions(latestBrief?.report, fs.length, sent);
  }, [featuresOf, latest, answerRows, latestBrief]);
  const suggestPins =
    pane === "result" && shownRound === latest && !comparing && showingResult
      ? suggestions.flatMap((i, k) => {
          const c = features[i] ? ringCenter(features[i]) : null;
          return c ? [{ id: String(i), lonLat: c, kind: "suggest" as const, text: String(k + 1), title: t("sgTitle") }] : [];
        })
      : [];
  // "ที่เปลี่ยน": computed after the panel has painted (it intersects every pair of nearby plots).
  const [change, setChange] = useState<{ key: string; r: ChangeResult } | null>(null);
  // The shown round against the compared one: the round summary (always, from round 2) and the change view.
  const changeKey = `${sel}|${againstN}|${shownRound}`;
  const againstFeats = againstN !== null ? featuresOf(againstN) : null;
  useEffect(() => {
    if (pane !== "result" || !againstFeats || !shownFeatures || change?.key === changeKey) return;
    const id = window.setTimeout(() => setChange({ key: changeKey, r: changeTable(againstFeats, shownFeatures, (k) => groupOf(classes, k)) }), 30);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane, againstFeats, shownFeatures, changeKey, classes]);
  const changeNow = change?.key === changeKey ? change.r : null;

  const outlineOfSel = outlineGeom;
  const drawing = !shape && corners.length > 0;
  const jobName = (j: AreaJob) => j.name || `${t("tabArea")} ${j.km2 !== null ? areaParts(km2ToHa(j.km2), lang).main : ""}`;
  const selListJob = list?.find((j) => j.id === sel) ?? null;
  const inJob = view === "job" && !drawOn && selListJob !== null;

  const openWork = (setId: string, itemId: string) => {
    const p = new URLSearchParams(params);
    p.set("tab", "work");
    p.set("set", setId);
    p.set("item", itemId);
    setParams(p);
  };
  const openAccuracy = () => {
    const p = new URLSearchParams(params);
    p.set("tab", "accuracy");
    setParams(p);
  };
  const pickFeature = (props: Record<string, unknown>, at: [number, number]) => {
    if (!surface.popup || cmp === "change") return;
    const i = Number(props._i);
    if (!Number.isInteger(i) || !features[i]) return;
    setPicked({ index: i, at });
    setSelKey(null);
  };
  const zoomTo = (coords: number[][]) => setFocus({ key: Date.now(), coords });
  const pickRow = (key: string) => {
    const on = selKey !== key;
    setSelKey(on ? key : null);
    setPicked(null);
    if (on) zoomTo(features.filter((f) => f.properties.key === key).flatMap((f) => f.geometry.coordinates[0] ?? []));
  };
  const popup = picked && features[picked.index] ? popupData(features[picked.index], picked.index, jobYear, answers.get(picked.index)) : null;
  const popupNode = (phone: boolean) =>
    popup && picked ? (
      <PlotPopup
        data={popup}
        classes={classes}
        phone={phone}
        onClose={() => setPicked(null)}
        onAnswer={() => {
          setPlotToSet({ indexes: [picked.index], round: shownRound });
          setPicked(null);
        }}
        onOpen={() => {
          const a = answers.get(picked.index);
          if (a) openWork(a.setId, a.itemId);
        }}
        onZoom={() => zoomTo(features[picked.index].geometry.coordinates[0] ?? [])}
      />
    ) : null;

  // ------------------------------------------------------------------------------------------- panel: job list
  const listPanel = (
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
          <div className="space-y-1.5" data-testid="area-jobs-loading">{[0, 1].map((i) => <Skeleton key={i} className="h-20 w-full rounded-xl" />)}</div>
        ) : !list.length ? (
          <p className="text-[14px] text-[var(--ip-muted)]">{t("areaJobsEmpty")}</p>
        ) : (
          <ul className="space-y-1.5" data-testid="area-jobs">
            {list.map((j) => {
              const st = j.status;
              const isSel = st === "done" && selJob !== null && selJob.id === j.id;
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
                    {isSel && (
                      <div className="space-y-1 text-[12.5px] leading-relaxed text-[var(--ip-muted)]" data-testid="area-pics-note">
                        <p>{t("picNote")}</p>
                        {!pics && !picBusy && <p>{t("picMissing")}</p>}
                        {picJob?.status === "failed" && !picReady.length && (
                          <p className="text-[var(--ip-danger)]">{t("picFailed", { e: picJob.error ? api.pickLang(picJob.error, lang) : "–" })}</p>
                        )}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-1.5">
                      {isSel && (
                        <button type="button" className={cx(btn.primary, "min-h-9 px-3 text-[13px]")} onClick={() => setView("job")} data-testid="area-view-result">
                          {t("v2ViewResult")}
                        </button>
                      )}
                      {(st === "failed" || st === "cancelled") && (
                        <button type="button" className={cx(btn.secondary, "min-h-9 px-3 text-[13px]")} onClick={() => act(() => api.retryJob(j.id))} data-testid="area-retry">
                          <RotateCcw size={14} aria-hidden /> {t("retryJob")}
                        </button>
                      )}
                      {(st === "queued" || st === "running") && (
                        <button type="button" className={cx(btn.ghost, "min-h-9 px-3 text-[13px]")} onClick={() => act(() => api.cancelJob(j.id))}>{t("cancelJob")}</button>
                      )}
                      {isSel && (
                        <button type="button" className={cx(btn.secondary, "min-h-9 px-3 text-[13px]")} onClick={() => setToSet(selJob)} data-testid="area-to-set">
                          <Send size={14} aria-hidden /> {t("toSet")}
                        </button>
                      )}
                      {isSel && pics && (
                        <button type="button" className={cx(base === "ai" ? btn.ai : btn.secondary, "min-h-9 px-3 text-[13px]")} onClick={togglePics} aria-pressed={base === "ai"} disabled={!picReady.length} data-testid="area-pics-toggle">
                          <Images size={14} aria-hidden /> {t("picShow")}
                        </button>
                      )}
                      {isSel && (offerMake(pics) || picBusy) && (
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
    </div>
  );

  // ------------------------------------------------------------------------------------------- panel: one job
  const drawnHa = outlineOfSel ? km2ToHa(polygonAreaKm2(outlineOfSel)) : selListJob?.km2 != null ? km2ToHa(selListJob.km2) : null;
  const jobHead = selListJob && (
    <div role="region" aria-label={t("tabArea")} className="rounded-[14px] border border-[var(--ip-line)] bg-white px-4 py-3.5" data-testid="area-job-head">
      <button type="button" className="-ml-1 mb-0.5 inline-flex min-h-9 items-center gap-1 rounded-md px-1 text-[13px] text-[var(--ip-muted)] hover:text-[var(--ip-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)]" onClick={() => { setView("list"); setPicked(null); }} data-testid="area-back">
        <ChevronLeft size={16} aria-hidden /> {t("v2Back")}
      </button>
      <div className="flex flex-wrap items-center gap-2.5">
        <h2 className="m-0 min-w-0 truncate text-[20px] font-bold leading-snug">{jobName(selListJob)}</h2>
        <span className="inline-flex h-[26px] items-center whitespace-nowrap rounded-full bg-[var(--ip-primary-tint)] px-2.5 text-[13px] font-semibold text-[var(--ip-primary)]">{t("v2Year", { y: fmtYear(selListJob.year, lang) })}</span>
        <span className="inline-flex h-[26px] items-center whitespace-nowrap rounded-full bg-[var(--ip-ai-tint)] px-2.5 text-[13px] font-medium text-[var(--ip-ai)]" data-testid="area-round-chip">{comparing ? t("chFromTo", { a: againstN ?? 1, b: shownRound }) : shownRound === 1 ? t("v2RoundFirst") : t("rdHead", { n: shownRound })}</span>
      </div>
      <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--ip-muted)]">
        {drawnHa !== null && (
          <>
            {t("v2Drawn")} <b className="font-semibold text-[var(--ip-ink)]">{areaParts(drawnHa, lang).main}</b> ({areaParts(drawnHa, lang).sub}){" "}
          </>
        )}
        {result && t("v2Split", { n: features.length.toLocaleString("en-US") })}
        <br />
        {t("v2Data", { y: fmtYear(selListJob.year, lang) })}
        {(brief?.engine_version ?? selJob?.engine_version) && <>{" · "}{t("v2Model", { m: (brief?.engine_version ?? selJob?.engine_version) as string })}</>}
      </p>
    </div>
  );
  const jobActions = selJob && pane === "result" && (
    <div role="region" className="space-y-2 rounded-[14px] border border-[var(--ip-line)] bg-white px-4 py-3" aria-label={t("areaJobs")}>
      {result && features.length > 0 && (
        <div className="grid grid-cols-2 gap-1.5">
          <button type="button" className={cx(btn.secondary, "min-h-11 px-3 text-[14px]")} onClick={() => openPane("edit")} data-testid="area-open-edit">
            <PenLine size={15} aria-hidden /> {t("edOpen")}
          </button>
          <button type="button" className={cx(btn.secondary, "min-h-11 px-3 text-[14px]")} onClick={() => openPane("check")} data-testid="area-open-check">
            <ShieldCheck size={15} aria-hidden /> {t("ckOpen")}
          </button>
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className={cx(btn.secondary, "min-h-10 px-3 text-[14px]")} onClick={() => setToSet(selJob)} data-testid="area-to-set">
          <Send size={15} aria-hidden /> {t("toSet")}
        </button>
        {(offerMake(pics) || picBusy) && (
          <button type="button" className={cx(btn.secondary, "min-h-10 px-3 text-[14px]")} onClick={makePictures} disabled={picBusy} data-testid="area-pics-make">
            {picBusy ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <ImagePlus size={15} aria-hidden />}{" "}
            {picBusy ? t(picJob?.status === "running" ? "picMaking" : "picQueued") : t(pics ? "picMakeAgain" : "picMake")}
          </button>
        )}
        {selListJob && (
          <button type="button" className={cx(btn.ghost, "ml-auto min-h-10 px-3 text-[14px] text-[var(--ip-danger)]")} onClick={() => setConfirmDel(selListJob)} data-testid="area-delete">
            <Trash2 size={15} aria-hidden /> {t("deleteArea")}
          </button>
        )}
      </div>
      <div className="space-y-1 text-[12.5px] leading-relaxed text-[var(--ip-muted)]" data-testid="area-pics-note">
        <p>{t("picNote")}</p>
        {!pics && !picBusy && <p>{t("picMissing")}</p>}
        {picJob?.status === "failed" && !picReady.length && <p className="text-[var(--ip-danger)]">{t("picFailed", { e: picJob.error ? api.pickLang(picJob.error, lang) : "–" })}</p>}
      </div>
    </div>
  );
  const answersNotice = answersErr && (
    <Notice tone="warn" action={<button type="button" className={btn.secondary} onClick={() => loadAnswers()}>{t("retry")}</button>}>{t("ansErr", { e: answersErr })}</Notice>
  );
  const backToResult = (
    <button type="button" className="-ml-1 inline-flex min-h-10 items-center gap-1 rounded-md px-1 text-[13.5px] text-[var(--ip-muted)] hover:text-[var(--ip-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)]" onClick={() => { openPane("result"); check.exit(); }} data-testid="pane-back">
      <ChevronLeft size={16} aria-hidden /> {t("ckBack")}
    </button>
  );
  const reset = () => {
    setPicked(null);
    setSelKey(null);
  };
  const roundSwitch = (
    <RoundControls
      rounds={nRounds}
      shown={shownRound}
      onShown={(n) => {
        setShownSel(n === latest ? null : n);
        setAgainstSel(null);
        if (n < 2) setCompare("off");
        reset();
      }}
      against={againstN}
      onAgainst={(n) => {
        setAgainstSel(n);
        reset();
      }}
      compare={cmp}
      onCompare={(m) => {
        setCompare(m);
        reset();
      }}
    />
  );
  const summary = nRounds > 1 ? <RoundSummary brief={brief} shown={shownRound} against={againstN} change={changeNow} /> : null;
  const retryRound = (n: number) => {
    setRoundErr(null);
    if (sel) api.getRound(sel, n).then((r) => setRoundData((d) => ({ ...d, [n]: r }))).catch((e) => setRoundErr({ n, e: errText(e) }));
  };
  const roundNotice = roundErr && needRounds.includes(roundErr.n) && !roundData[roundErr.n] && (
    <Notice tone="error" testId="round-error" action={<button type="button" className={btn.secondary} onClick={() => retryRound(roundErr.n)}>{t("retry")}</button>}>
      {t("rdErr", { n: roundErr.n, e: roundErr.e })}
    </Notice>
  );
  const legendCard = (
    <div role="region" className="rounded-[14px] border border-[var(--ip-line)] bg-white px-4 py-3.5" aria-label={t("tblTitle")} data-testid="area-legend">
      <h3 className="mb-2 flex items-baseline justify-between text-[15px] font-semibold">
        {t("tblTitle")} <small className="text-[12.5px] font-normal text-[var(--ip-faint)]">{t("tblSorted")}</small>
      </h3>
      <ClassTable rows={rows} classes={classes} selKey={selKey ?? (popup ? popup.key : null)} onPick={pickRow} />
      <ConfNote accuracy={accuracy} onAccuracy={openAccuracy} />
    </div>
  );
  const suggestCard =
    latest > 1 && shownRound === latest && !comparing && latestBrief?.report?.suggestions?.length ? (
      <SuggestionsCard indexes={suggestions} features={features} classes={classes} onSend={() => setPlotToSet({ indexes: suggestions, round: latest })} onZoom={(i) => features[i] && zoomTo(features[i].geometry.coordinates[0] ?? [])} />
    ) : null;
  const resultBody =
    cmp === "swipe" ? (
      againstFeats && shownFeatures ? (
        <>
          {summary}
          <CompareTable a={againstFeats} b={shownFeatures} na={againstN ?? 1} nb={shownRound} classes={classes} />
        </>
      ) : (
        <Skeleton className="h-64 w-full rounded-[14px]" />
      )
    ) : cmp === "change" ? (
      <>
        {summary}
        <ChangePanel change={againstFeats && shownFeatures ? changeNow : null} from={againstN ?? 1} to={shownRound} classes={classes} />
      </>
    ) : roundLoading ? (
      <div className="space-y-2.5" data-testid="round-loading" aria-label={t("rdLoading", { n: shownRound })}>
        <Skeleton className="h-[86px] w-full rounded-[14px]" />
        <Skeleton className="h-64 w-full rounded-[14px]" />
      </div>
    ) : !features.length ? (
      <Notice tone="info" testId="area-result-empty">{t("v2Empty")}</Notice>
    ) : (
      <>
        {summary}
        <LevelStrip totals={totals} />
        {legendCard}
        {suggestCard}
      </>
    );
  const jobBody = !result ? (
    selListJob?.status === "done" ? (
      <div className="space-y-2.5" data-testid="area-result-loading">
        <Skeleton className="h-[86px] w-full rounded-[14px]" />
        <Skeleton className="h-64 w-full rounded-[14px]" />
      </div>
    ) : null
  ) : pane === "edit" ? (
    <>
      {backToResult}
      {edit.panel}
    </>
  ) : pane === "check" ? (
    <>
      {backToResult}
      {check.panel}
    </>
  ) : !baseFeatures.length ? (
    <Notice tone="info" testId="area-result-empty">{t("v2Empty")}</Notice>
  ) : (
    <>
      {roundSwitch}
      {roundNotice}
      {resultBody}
      {answersNotice}
    </>
  );

  // ------------------------------------------------------------------------------------------- map
  const picCard = (className: string) =>
    picOverlay && pics ? (
      <AreaPicturesCard
        className={className}
        pics={pics}
        year={pics.year ?? jobYear}
        season={activePic?.season ?? null}
        onSeason={setSeason}
        opacity={photoOpacity}
        onOpacity={setPhotoOpacity}
        onClose={() => setBase("grey")}
      />
    ) : null;
  const layerCard = (cls: string, hide?: () => void) => (
    <LayerCard
      className={cls}
      base={base}
      onBase={(b) => {
        setBase(b);
        if (b === "ai") setPhotoOpacity(0.85);
        else if (base === "ai") setPhotoOpacity(1);
      }}
      hasAi={picReady.length > 0}
      photo={photoOpacity}
      onPhoto={setPhotoOpacity}
      result={resultOpacity}
      onResult={setResultOpacity}
      guesses={guesses}
      onGuesses={setGuesses}
      badges={showBadges}
      onBadges={setShowBadges}
      onHide={hide}
    />
  );
  const sheetLayout = !desktop && inJob && result !== null && baseFeatures.length > 0;
  const [layerSheet, setLayerSheet] = useState(false);
  // Sheet height in px (the map frames the area above it); the tab is about the window minus the page header.
  const sheetPx = sheetFull ? Math.round(Math.min(window.innerHeight * 0.52, 470)) : 196;
  const inEdit = pane === "edit" && result !== null && !drawOn;
  const blind = !surface.result;
  const shownArea: AreaResult | null = useMemo(() => (shownFeatures ? { type: "FeatureCollection", features: shownFeatures } : null), [shownFeatures]);
  const overlay = useMemo(
    () => (inEdit ? edit.map.overlay : pane === "result" && cmp === "change" && shownFeatures ? changeOverlay(shownFeatures, changeNow, classes) : null),
    [inEdit, edit.map.overlay, pane, cmp, shownFeatures, changeNow, classes],
  );
  const fitPad = desktop && showingResult ? { top: 40, bottom: 40, left: 40, right: layerOpen && !blind ? 310 : 40 } : sheetLayout ? { top: 64, bottom: sheetPx + 16, left: 16, right: 16 } : 48;
  const fitKey = drawOn ? undefined : `${sel ?? ""}|${selJob ? "j" : ""}|${result ? "r" : ""}|${sheetLayout ? `s${sheetPx}` : ""}`;
  const swipeOn = pane === "result" && cmp === "swipe" && !drawOn && againstFeats !== null && shownFeatures !== null;
  const geo = swipeOn ? (
    <SwipeMaps
      a={againstFeats as AreaFeature[]}
      b={shownFeatures as AreaFeature[]}
      boundary={outlineOfSel}
      styleOf={styleOf}
      resultOpacity={resultOpacity}
      greyBase={base !== "colour"}
      baseOpacity={base !== "ai" ? photoOpacity : 1}
      fitKey={`${fitKey}|swipe`}
      fitPadding={sheetLayout ? fitPad : desktop ? { top: 70, bottom: 40, left: 40, right: 40 } : fitPad}
      navPosition={desktop ? "bottom-right" : sheetLayout ? "none" : "top-right"}
      labels={{ a: t("rdRoundN", { n: againstN ?? 1 }), aSub: againstN === 1 ? t("swSub1") : t("swSubN"), b: t("rdRoundN", { n: shownRound }), bSub: t("swSubN") }}
    />
  ) : (
    <GeoMap
      className="h-full w-full"
      ariaLabel={t("tabArea")}
      onMapClick={drawOn && !shape ? onClick : inEdit ? edit.map.onMapClick : undefined}
      onAreaFeatureClick={inEdit ? (p) => edit.map.onAreaFeatureClick(p) : pickFeature}
      onEmptyClick={() => setPicked(null)}
      drawing={drawOn ? (shape ? (shape.coordinates[0] ?? []).slice(0, -1) : corners) : inEdit ? edit.map.drawing : []}
      drawClosed={drawOn ? Boolean(shape) || (mode === "polygon" && corners.length >= 3) : inEdit && edit.map.drawClosed}
      area={drawOn || blind ? null : inEdit ? edit.map.area : cmp === "change" && pane === "result" ? null : shownArea}
      areaStyle={inEdit ? edit.map.areaStyle : styleOf}
      resultOpacity={resultOpacity}
      showGuesses={guesses}
      selectedIndex={pane === "result" ? picked?.index ?? null : null}
      boundary={drawOn ? null : outlineOfSel}
      greyBase={showingResult && surface.greyBase && base !== "colour"}
      baseOpacity={showingResult && base !== "ai" && !blind ? photoOpacity : 1}
      image={picImage}
      onImageError={relink}
      badges={badges}
      onBadgeClick={(i) => {
        const f = i >= 0 ? features[i] : null;
        const c = f ? ringCenter(f) : null;
        if (c) setPicked({ index: i, at: c });
      }}
      overlay={drawOn ? null : overlay}
      pins={drawOn ? [] : inEdit ? edit.map.pins : pane === "check" ? check.map.pins : suggestPins}
      onPinClick={(id) => {
        if (pane !== "result") return;
        const i = Number(id);
        const c = features[i] ? ringCenter(features[i]) : null;
        if (c) setPicked({ index: i, at: c });
      }}
      corners={inEdit ? edit.map.corners : null}
      popup={desktop && picked && popup && pane === "result" ? { at: picked.at, node: popupNode(false), onClose: () => setPicked(null) } : null}
      popupPad={{ top: 12, bottom: 12, left: 12, right: layerOpen && !blind ? 300 : 56 }}
      navPosition={desktop ? "bottom-right" : sheetLayout ? "none" : "top-right"}
      focus={pane === "check" && check.map.focus ? check.map.focus : inEdit && edit.map.focus ? edit.map.focus : focus}
      fitPadding={fitPad}
      // Frame the job whenever it is opened and again when its result arrives (queued → done).
      fitKey={fitKey}
      testId="area-map"
    />
  );
  const desktopMap = (
    <div className="relative h-full min-h-[50vh]">
      {geo}
      {/* Desktop: top right (zoom buttons sit bottom right). Phone/iPad list view: top left (zoom buttons top right). */}
      {pane === "result" && cmp === "change" && !drawOn && showingResult && (
        <div className="absolute left-3.5 top-3.5 z-10 whitespace-nowrap rounded-[10px] bg-[rgba(11,19,38,0.88)] px-3 py-2 text-[14px] font-semibold text-white" data-testid="change-chip">
          {t("rdChange")} <span className="font-normal text-[#c6d1e6]">{t("chFromTo", { a: againstN ?? 1, b: shownRound })}</span>
        </div>
      )}
      {showingResult &&
        !blind &&
        (layerOpen ? (
          layerCard(cx("absolute top-3.5 z-10 w-[272px] max-h-[calc(100%-28px)] overflow-y-auto shadow-[0_4px_18px_rgba(11,19,38,0.22)]", desktop ? "right-3.5" : "left-3"), () => setLayerOpen(false))
        ) : (
          <button type="button" className={cx("absolute top-3.5 z-10 inline-flex h-11 items-center gap-2 rounded-xl bg-white px-3.5 text-[14px] font-medium shadow-[0_4px_18px_rgba(11,19,38,0.22)] hover:bg-[var(--ip-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)]", desktop ? "right-3.5" : "left-3")} onClick={() => setLayerOpen(true)} data-testid="area-layer-open">
            <Layers size={20} aria-hidden /> {t("lyTitle")}
          </button>
        ))}
      {desktop && picCard("absolute left-3 top-3 w-[21rem] z-10 bg-white/95 shadow-[0_8px_24px_rgba(11,19,38,0.25)]")}
      {drawOn && drawing && mode === "box" && (
        <div className="absolute left-3 top-3 rounded-xl bg-[var(--ip-shell)] text-white px-3 py-2 text-[14px] shadow">{t("areaHint")}</div>
      )}
    </div>
  );

  const gate = rerunGate({ open: rrOpen, usable, latest, since: guidance.since });
  const rerunCard = (compact: boolean, cls?: string) => (
    <RerunCard
      answered={progress.answered}
      sent={progress.sent}
      usable={usable}
      counts={usableCounts}
      fresh={gate.fresh}
      block={gate.block}
      state={rrState}
      error={rerunError(selJob?.rerun_job)}
      latestRound={latest}
      busy={rerunBusy}
      onRun={rerun}
      compact={compact}
      className={cls}
    />
  );
  // The plain sheet (chips + class table) shows the result of one round; edit, check, swipe and changes show the panel.
  const plainSheet = pane === "result" && !comparing && !roundLoading;
  // Phone and iPad with a result: the map fills the tab, the result sits in a bottom sheet (chips, table, re-run).
  const sheet = sheetLayout && (
    <div
      role="region"
      className="absolute inset-x-0 bottom-0 z-20 flex flex-col rounded-t-[18px] bg-[var(--ip-ground)] shadow-[0_-8px_24px_rgba(11,19,38,0.25)]"
      style={{ height: popup ? "auto" : sheetPx, maxHeight: "85%" }}
      aria-label={t("tblTitle")}
      data-testid="area-sheet"
    >
      <button type="button" className="mx-auto flex h-6 w-24 items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)] rounded-full" onClick={() => setSheetFull((v) => !v)} aria-label={sheetFull ? t("shCollapse") : t("shExpand")} aria-expanded={sheetFull} data-testid="area-sheet-grab">
        <span className="h-[5px] w-10 rounded-full bg-[var(--ip-line-strong)]" aria-hidden />
      </button>
      {popup ? (
        <div className="ip-scroll overflow-y-auto px-3 pb-[max(12px,env(safe-area-inset-bottom))]">
          <div className="rounded-[14px] bg-white">{popupNode(true)}</div>
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-0.5">
            <h2 className="m-0 whitespace-nowrap text-[17px] font-bold">{pane === "edit" ? t("edTitle") : pane === "check" ? t("ckOpen") : cmp === "change" ? t("rdCmpChange") : cmp === "swipe" ? t("rdSwipe") : t("tblTitle")}</h2>
            <span className="flex gap-1.5">
              <span className="inline-flex h-6 items-center whitespace-nowrap rounded-full bg-[var(--ip-primary-tint)] px-2.5 text-[12.5px] font-semibold text-[var(--ip-primary)]">{t("v2Year", { y: fmtYear(selListJob?.year, lang) })}</span>
              <span className="inline-flex h-6 items-center whitespace-nowrap rounded-full bg-[var(--ip-ai-tint)] px-2.5 text-[12.5px] text-[var(--ip-ai)]">{comparing ? t("chFromTo", { a: againstN ?? 1, b: shownRound }) : shownRound === 1 ? t("v2RoundShort") : t("rdHead", { n: shownRound })}</span>
            </span>
          </div>
          {plainSheet && <div className="flex gap-2 overflow-x-auto px-4 pb-2.5 pt-0.5 [scrollbar-width:none]" data-testid="area-chips">
            {rows.map((r) => (
              <button key={r.key} type="button" onClick={() => { pickRow(r.key); }} aria-pressed={selKey === r.key} className={cx("flex h-10 shrink-0 items-center gap-[7px] whitespace-nowrap rounded-full border bg-white px-3 text-[14px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)]", selKey === r.key ? "border-[var(--ip-ink)]" : "border-[var(--ip-line)]")}>
                <span className="ip-dot" style={{ background: colorOfClass(classes, r.key) }} aria-hidden />
                {className(classes, r.key, lang, true)} <b className="font-semibold tabular-nums">{areaNum(r.ha, lang, 0)}</b> {t("v2Unit")}
              </button>
            ))}
          </div>}
          {sheetFull && !plainSheet && (
            <div className="ip-scroll min-h-0 flex-1 space-y-2.5 overflow-y-auto px-3 pb-3" data-testid="area-sheet-body">
              {jobBody}
              {jobActions}
            </div>
          )}
          {sheetFull && plainSheet && (
            <div className="ip-scroll min-h-0 flex-1 space-y-2.5 overflow-y-auto px-3 pb-3">
              {roundSwitch}
              {roundNotice}
              {summary}
              {suggestCard}
              <div className="rounded-[14px] border border-[var(--ip-line)] bg-white px-3 py-2.5">
                <ClassTable rows={rows} classes={classes} selKey={selKey} onPick={pickRow} />
                <ConfNote accuracy={accuracy} onAccuracy={openAccuracy} />
              </div>
              <TierLegend totals={totals} />
              <button type="button" className={cx(btn.ghost, "min-h-10 px-2 text-[14px] text-[var(--ip-muted)]")} onClick={() => setView("list")} data-testid="area-back">
                <ChevronLeft size={16} aria-hidden /> {t("v2Back")}
              </button>
              {answersNotice}
              {jobActions}
            </div>
          )}
          {pane === "result" && (
            <div className="shrink-0 border-t border-[var(--ip-line)] bg-white px-4 pb-[calc(12px+env(safe-area-inset-bottom))] pt-2.5">
              {rerunCard(true)}
            </div>
          )}
        </>
      )}
    </div>
  );

  return (
    <div className={cx("h-full", desktop ? (pane === "check" && check.phase === "report" ? "grid grid-cols-[600px_minmax(0,1fr)]" : "grid grid-cols-[400px_minmax(0,1fr)]") : sheetLayout ? "relative overflow-hidden" : "flex flex-col ip-scroll overflow-y-auto")}>
      {desktop ? (
        <>
          {inJob ? (
            <aside className="flex min-h-0 flex-col border-r border-[var(--ip-line)] bg-[var(--ip-ground)]" data-testid="area-job-panel">
              <div className="ip-scroll flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-3.5 pb-2.5 pt-3">
                {jobHead}
                {jobBody}
                {jobActions}
              </div>
              {result && baseFeatures.length > 0 && pane === "result" && (
                rerunCard(false, "mx-3.5 mb-3 shrink-0 rounded-[14px] border border-[var(--ip-line)] bg-white px-4 py-3.5 shadow-[0_-6px_16px_rgba(238,241,244,0.9)]")
              )}
            </aside>
          ) : (
            <aside className="ip-scroll overflow-y-auto border-r border-[var(--ip-line)] p-4">{listPanel}</aside>
          )}
          {desktopMap}
        </>
      ) : sheetLayout ? (
        <>
          <div ref={mapBox} className="absolute inset-0">{geo}</div>
          <button type="button" className="absolute right-3 top-3 z-10 grid h-11 w-11 place-items-center rounded-xl bg-white shadow-[0_3px_12px_rgba(11,19,38,0.3)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)]" onClick={() => setLayerSheet(true)} aria-label={t("lyTitle")} data-testid="area-layer-open">
            <Layers size={20} aria-hidden />
          </button>
          {sheet}
          {layerSheet && (
            <div className="absolute inset-0 z-30 flex flex-col justify-end bg-black/30" onClick={() => setLayerSheet(false)} data-testid="area-layer-sheet">
              <div className="ip-scroll max-h-[85%] space-y-2.5 overflow-y-auto rounded-t-[18px] bg-[var(--ip-ground)] p-3 pb-[max(12px,env(safe-area-inset-bottom))]" onClick={(e) => e.stopPropagation()}>
                {layerCard("border border-[var(--ip-line)]", () => setLayerSheet(false))}
                {picCard("border border-[var(--ip-line)]")}
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          <div ref={mapBox} className="h-[52vh] shrink-0 relative">{desktopMap}</div>
          {picCard("mx-3 mt-3 border border-[var(--ip-line)]")}
          <div className="p-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
            {inJob ? (
              <div className="space-y-2.5">
                {jobHead}
                {jobBody}
                {jobActions}
              </div>
            ) : (
              listPanel
            )}
          </div>
        </>
      )}
      {toSet && <ToSetDialog job={toSet} onClose={() => setToSet(null)} />}
      {plotToSet !== null && sel && (
        <PlotToSetDialog
          jobId={sel}
          indexes={plotToSet.indexes}
          round={plotToSet.round}
          year={jobYear}
          onClose={() => setPlotToSet(null)}
          onSent={() => loadAnswers()}
          onAnswerNow={(setId, itemId) => {
            setPlotToSet(null);
            openWork(setId, itemId);
          }}
        />
      )}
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

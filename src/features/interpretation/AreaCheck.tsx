import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, ChevronLeft, ChevronRight, Download, EyeOff, Loader2, Lock, ShieldCheck, Trash2 } from "lucide-react";
import * as api from "./api";
import CropPicker from "./CropPicker";
import type { MapPin } from "./GeoMap";
import type { AreaFeature, Check, CheckLevel, CheckReport, CheckSize, ClassList, Confidence, SkipReason } from "./types";
import { className } from "./logic/areaView";
import { activePoints, checkBody, checkProgress, emptyForm, estimateCheck, estimateStrata, formOf, labelName, matrixView, nextOpen, noFieldClasses, pct, pctCI, ppCI, raiCI, raiRange, reportRows, type CheckForm } from "./logic/check";
import { groupOf } from "./logic/tiers";
import { fmtDateTime, fmtYear, useIT, type IKey } from "./strings";
import { useInterp } from "./context";
import { btn, cx, Dialog, downloadBlob, Notice, Segmented, Skeleton } from "./ui";

// Accuracy check of an area job (design Part 4, research accuracy_reporting.md sections 5-6): choose a size, answer
// the drawn points blind (the page hides the AI map, chips and class table), lock, read the report.

export type CheckPhase = "setup" | "answer" | "report";
const SIZES: CheckSize[] = ["quick", "standard", "thorough"];
const CONFS: Confidence[] = ["high", "medium", "low"];
const SKIPS: SkipReason[] = ["cloud", "no_image", "image_error", "no_access", "other"];
const card = "rounded-[14px] border border-[var(--ip-line)] bg-white px-4 py-3.5";

export interface CheckMapProps {
  /** false while a point is answered: the page must not draw the AI's map. */
  showResult: boolean;
  pins: MapPin[];
  focus: { key: number; coords: number[][] } | null;
}

export function useAreaCheck({
  jobId,
  active,
  featuresOf,
  shownRound,
  latestRound,
  boundaryHa,
  year,
  imagery,
}: {
  jobId: string | null;
  active: boolean;
  /** The map of a round (for the size estimate of a new check on it), null while not loaded. */
  featuresOf: (round: number) => AreaFeature[] | null;
  shownRound: number;
  latestRound: number;
  boundaryHa: number;
  year: number | null;
  /** The control that turns the AI's season pictures on (from the page), shown while answering. */
  imagery: ReactNode;
}): { phase: CheckPhase; map: CheckMapProps; panel: ReactNode; exit: () => void } {
  const { t, lang } = useIT();
  const { classes, errText, toast } = useInterp();
  const [phase, setPhase] = useState<CheckPhase>("setup");
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [cur, setCur] = useState<Check | null>(null);
  const [size, setSize] = useState<CheckSize>("standard");
  const [round, setRound] = useState(latestRound);
  const [idx, setIdx] = useState(0);
  const [form, setForm] = useState<CheckForm>(emptyForm());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [skipOpen, setSkipOpen] = useState(false);
  const [skipReason, setSkipReason] = useState<SkipReason>("cloud");
  const [skipNote, setSkipNote] = useState("");
  const [lockOpen, setLockOpen] = useState(false);
  const [discard, setDiscard] = useState<Check | null>(null);
  const [report, setReport] = useState<CheckReport | null>(null);
  const [reportRound, setReportRound] = useState<number | null>(null);
  const [reportErr, setReportErr] = useState<string | null>(null);
  const [focusKey, setFocusKey] = useState(0);

  const load = useCallback(async () => {
    if (!jobId) return;
    try {
      setChecks(await api.listChecks(jobId));
      setErr(null);
    } catch (e) {
      setErr(errText(e));
    }
  }, [jobId, errText]);
  useEffect(() => {
    setPhase("setup");
    setCur(null);
    setChecks(null);
    setReport(null);
    if (active) load();
  }, [active, jobId, load]);
  useEffect(() => setRound(latestRound), [latestRound]);

  const pts = useMemo(() => (cur?.points ? activePoints(cur.points) : []), [cur]);
  const point = pts[idx] ?? null;
  // A new point: its answer in the form, the map on it, and the panel back at its top (the counter and the notice).
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setForm(formOf(point?.answer));
    setErr(null);
    setFocusKey(Date.now());
    top.current?.scrollIntoView({ block: "start" });
  }, [point?.id, point?.answer]);

  const open = async (c: Check, to: CheckPhase) => {
    setBusy(true);
    setErr(null);
    try {
      const full = await api.getCheck(c.id);
      setCur(full);
      if (to === "answer") {
        const list = activePoints(full.points ?? []);
        const first = list.findIndex((p) => !p.answer);
        setIdx(first >= 0 ? first : 0);
      } else await loadReport(full, full.round);
      setPhase(to);
    } catch (e) {
      setErr(errText(e));
    }
    setBusy(false);
  };
  const create = async () => {
    if (!jobId) return;
    setBusy(true);
    setErr(null);
    try {
      const c = await api.createCheck(jobId, { size, round });
      setCur(c);
      setIdx(0);
      setPhase("answer");
      load();
    } catch (e) {
      setErr(errText(e));
    }
    setBusy(false);
  };
  const save = async () => {
    if (!cur || !point) return;
    const body = checkBody(form, classes);
    if (typeof body === "string") return setErr(t(`ckMissing_${body}` as IKey));
    setBusy(true);
    setErr(null);
    try {
      const p = await api.answerCheckPoint(cur.id, point.id, body);
      const points = (cur.points ?? []).map((x) => (x.id === point.id ? { ...x, answer: p.answer, answered_at: p.answered_at, changed: p.changed } : x));
      setCur({ ...cur, points });
      const nxt = nextOpen(points, idx);
      if (nxt >= 0) setIdx(nxt);
      else setLockOpen(true);
    } catch (e) {
      setErr(errText(e));
    }
    setBusy(false);
  };
  const skip = async () => {
    if (!cur || !point) return;
    setBusy(true);
    try {
      const r = await api.skipCheckPoint(cur.id, point.id, { reason: skipReason, note: skipNote.trim() || null });
      const full = await api.getCheck(cur.id);
      setCur(full);
      if (!r.replacement) toast(t("ckSkipNoReserve"), "info");
      const list = activePoints(full.points ?? []);
      const at = r.replacement ? list.findIndex((p) => p.id === r.replacement?.id) : nextOpen(full.points ?? [], Math.max(0, idx - 1));
      setIdx(at >= 0 ? at : 0);
      setSkipOpen(false);
      setSkipNote("");
    } catch (e) {
      setErr(errText(e));
    }
    setBusy(false);
  };
  const lock = async () => {
    if (!cur) return;
    setBusy(true);
    try {
      const c = await api.lockCheck(cur.id);
      setCur(c);
      setLockOpen(false);
      await loadReport(c, c.round);
      setPhase("report");
      load();
    } catch (e) {
      setErr(errText(e));
      setLockOpen(false);
    }
    setBusy(false);
  };
  const loadReport = async (c: Check, n: number) => {
    setReportErr(null);
    setReportRound(n);
    setReport(null);
    try {
      setReport(await api.checkReport(c.id, n));
    } catch (e) {
      setReportErr(errText(e));
    }
  };
  const doDiscard = async () => {
    if (!discard) return;
    setBusy(true);
    try {
      await api.discardCheck(discard.id);
      setDiscard(null);
      if (cur?.id === discard.id) {
        setCur(null);
        setPhase("setup");
      }
      await load();
    } catch (e) {
      setErr(errText(e));
    }
    setBusy(false);
  };
  const exportCsv = async (what: "points" | "report") => {
    if (!cur) return;
    try {
      const { blob, filename } = await api.exportCheck(cur.id, what, reportRound ?? undefined);
      downloadBlob(blob, filename);
    } catch (e) {
      toast(errText(e), "error");
    }
  };
  const exit = () => {
    setPhase("setup");
    setCur(null);
    setReport(null);
    load();
  };

  // ------------------------------------------------------------------------------------------ map
  const map: CheckMapProps = {
    showResult: phase !== "answer",
    pins: phase === "answer" && point ? [{ id: point.id, lonLat: [point.lon, point.lat], kind: "check", title: t("ckPointN", { i: idx + 1, n: pts.length }) }] : [],
    focus: phase === "answer" && point ? { key: focusKey, coords: [[point.lon, point.lat]] } : null,
  };

  // ------------------------------------------------------------------------------------------ panels
  const roundFeatures = featuresOf(round) ?? featuresOf(1) ?? [];
  const strata = useMemo(() => estimateStrata(roundFeatures, boundaryHa, (k) => groupOf(classes, k)), [roundFeatures, boundaryHa, classes]);
  const openCheck = checks?.find((c) => c.status === "open") ?? null;
  const sizeName = (s: CheckSize) => t(`ckSize_${s}` as IKey);
  const setup = (
    <div className="space-y-2.5" data-testid="check-setup">
      <div role="region" className={card} aria-label={t("ckTitle")}>
        <h3 className="mb-1 flex items-center gap-2 text-[16px] font-semibold"><ShieldCheck size={18} className="text-[var(--ip-primary)]" aria-hidden /> {t("ckTitle")}</h3>
        <p className="text-[13.5px] leading-relaxed text-[var(--ip-muted)]">{t("ckIntro")}</p>
        <p className="mt-2 rounded-lg bg-[var(--ip-primary-tint)] px-3 py-2 text-[13px] font-medium text-[var(--ip-primary)]" data-testid="check-never-guide">{t("ckNeverGuide")}</p>
        {openCheck ? (
          <div className="mt-3"><Notice tone="info">{t("ckOpenExists")}</Notice></div>
        ) : (
          <>
            <div className="mt-3">
              <Segmented
                label={t("ckSizeLabel")}
                value={size}
                onChange={setSize}
                fill
                options={SIZES.map((s) => ({ value: s, label: sizeName(s), sub: t(`ckSizeSub_${s}` as IKey), testId: `check-size-${s}` }))}
              />
            </div>
            {(() => {
              const e = estimateCheck(strata.length, size);
              return (
                <p className="mt-2.5 text-[15px] font-semibold" data-testid="check-estimate">
                  {t("ckEstimate", { p: e.points.toLocaleString("en-US"), a: e.minutes[0], b: e.minutes[1] })}
                  <small className="block text-[12.5px] font-normal text-[var(--ip-muted)]">{t("ckEstimateNote", { s: strata.length })}</small>
                </p>
              );
            })()}
            {latestRound > 1 && (
              <label className="mt-2 flex items-center gap-2 text-[13.5px] text-[var(--ip-muted)]">
                {t("ckRoundPick")}
                <select className="h-9 rounded-lg border border-[var(--ip-line)] bg-white px-2 text-[14px] text-[var(--ip-ink)]" value={round} onChange={(e) => setRound(Number(e.target.value))} data-testid="check-round">
                  {Array.from({ length: latestRound }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            )}
            <button type="button" className={cx(btn.primary, "mt-3 min-h-12 w-full")} disabled={busy} onClick={create} data-testid="check-create">
              {busy && <Loader2 size={16} className="animate-spin" aria-hidden />} {t("ckCreate")}
            </button>
          </>
        )}
        {err && <div className="mt-2"><Notice tone="error" testId="check-error">{err}</Notice></div>}
      </div>
      <div role="region" className={card} aria-label={t("ckList")} data-testid="check-list">
        <h3 className="mb-1.5 text-[15px] font-semibold">{t("ckList")}</h3>
        {checks === null ? (
          <Skeleton className="h-12 w-full rounded-lg" />
        ) : !checks.length ? (
          <p className="text-[13.5px] text-[var(--ip-muted)]">{t("edListEmpty")}</p>
        ) : (
          <ul className="divide-y divide-[#eef1f4]">
            {checks.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2 py-2 text-[14px]">
                <span className="min-w-0 flex-1">
                  <b className="font-semibold">{t(`ckStatus_${c.status}` as IKey)}</b> · {t("ckRow", { s: sizeName(c.size), r: c.round, d: c.progress.answered, t: c.progress.points })}
                  <span className="block text-[12.5px] text-[var(--ip-muted)]">{fmtDateTime(c.locked_at ?? c.created_at, lang)}</span>
                </span>
                {c.status === "open" ? (
                  <>
                    <button type="button" className={cx(btn.primary, "min-h-10 px-3 text-[13.5px]")} disabled={busy} onClick={() => open(c, "answer")} data-testid="check-continue">{t("ckContinue")}</button>
                    <button type="button" className={cx(btn.ghost, "min-h-10 px-2")} onClick={() => setDiscard(c)} aria-label={t("ckDiscard")} title={t("ckDiscard")}><Trash2 size={15} aria-hidden /></button>
                  </>
                ) : (
                  <button type="button" className={cx(btn.secondary, "min-h-10 px-3 text-[13.5px]")} disabled={busy} onClick={() => open(c, "report")} data-testid="check-open-report">{t("ckReport")}</button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );

  const prog = cur?.points ? checkProgress(cur.points) : { done: 0, total: 0, skipped: 0 };
  const groups = classes?.groups.filter((g) => g.key !== "unknown" && !["forest", "water", "built_up"].includes(g.key)) ?? [];
  const nofield = noFieldClasses(classes);
  const answer = point && classes && (
    <div ref={top} className="scroll-mt-2 space-y-2.5" data-testid="check-answer">
      <div role="region" className={card} aria-label={t("ckPointN", { i: idx + 1, n: pts.length })}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[17px] font-semibold tabular-nums" data-testid="check-point-n">{t("ckPointN", { i: idx + 1, n: pts.length })}</h3>
          <span className="text-[13px] tabular-nums text-[var(--ip-muted)]">{t("ckProgress", { d: prog.done, n: prog.total })}</span>
        </div>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--ip-press)]" aria-hidden>
          <i className="block h-full rounded-full bg-[var(--ip-primary)]" style={{ width: `${prog.total ? (prog.done / prog.total) * 100 : 0}%` }} />
        </div>
        <p className="mt-2.5 flex items-center gap-2 rounded-lg bg-[#0b1326] px-3 py-2 text-[13px] text-white" data-testid="check-blind">
          <EyeOff size={16} aria-hidden /> {t("ckBlind")}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {imagery}
          <button type="button" className={cx(btn.secondary, "min-h-10 px-3 text-[13.5px]")} onClick={() => setFocusKey(Date.now())}>{t("ckZoom")}</button>
        </div>
      </div>
      <div role="region" className={card} aria-label={t("ckQField")}>
        <p className="mb-1.5 text-[14.5px] font-semibold">{t("ckQField")}</p>
        <Segmented label={t("ckQField")} value={form.field === null ? ("" as "y") : form.field ? "y" : "n"} onChange={(v) => setForm({ ...form, field: v === "y", key: null, group: null })} fill options={[{ value: "y", label: t("ckYes"), testId: "check-field-yes" }, { value: "n", label: t("ckNo"), testId: "check-field-no" }]} />
        {form.field === true && (
          <div className="mt-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-[14.5px] font-semibold">{t("ckQCrop")}</p>
              <Segmented label={t("ckQCrop")} size="sm" value={form.mode} onChange={(m) => setForm({ ...form, mode: m })} options={[{ value: "crop", label: t("ckModeCrop") }, { value: "group", label: t("ckModeGroup"), testId: "check-mode-group" }]} />
            </div>
            {form.mode === "crop" ? (
              <CropPicker classes={classes} value={form.key} onPick={(k) => setForm({ ...form, key: k })} maxHeight="max-h-[13rem]" testId="check-crop" />
            ) : (
              <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label={t("ckQGroup")}>
                {groups.map((g) => (
                  <button key={g.key} type="button" role="radio" aria-checked={form.group === g.key} onClick={() => setForm({ ...form, group: g.key })} className={cx("min-h-11 rounded-xl border px-3 text-left text-[14px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)]", form.group === g.key ? "border-[var(--ip-primary)] bg-[var(--ip-primary-tint)] font-semibold" : "border-[var(--ip-line)] bg-white")} data-testid="check-group">
                    {lang === "TH" ? g.th : g.en}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {form.field === false && (
          <div className="mt-3">
            <p className="mb-1.5 text-[14.5px] font-semibold">{t("ckQNoField")}</p>
            <div className="flex flex-wrap gap-1.5">
              {[null, ...nofield].map((k) => (
                <button key={k ?? "none"} type="button" aria-pressed={form.key === k} onClick={() => setForm({ ...form, key: k })} className={cx("min-h-10 rounded-full border px-3 text-[13.5px]", form.key === k ? "border-[var(--ip-primary)] bg-[var(--ip-primary-tint)] font-semibold" : "border-[var(--ip-line)] bg-white")}>
                  {k ? className(classes, k, lang, true) : t("ckNoFieldNone")}
                </button>
              ))}
            </div>
          </div>
        )}
        <p className="mb-1.5 mt-3 text-[14.5px] font-semibold">{t("ckQConf")}</p>
        <Segmented label={t("ckQConf")} value={(form.confidence ?? "") as Confidence} onChange={(c) => setForm({ ...form, confidence: c })} fill options={CONFS.map((c) => ({ value: c, label: t(`conf_${c}` as IKey), testId: `check-conf-${c}` }))} />
        <label className="mt-2.5 flex min-h-10 items-center gap-2.5 text-[14px]">
          <input type="checkbox" className="h-[18px] w-[18px] accent-[var(--ip-primary)]" checked={form.mixed} onChange={(e) => setForm({ ...form, mixed: e.target.checked })} />
          {t("ckMixed")}
        </label>
        <input className="mt-1 h-10 w-full rounded-lg border border-[var(--ip-line)] px-3 text-[14px]" placeholder={t("ckNote")} aria-label={t("ckNote")} value={form.note} maxLength={2000} onChange={(e) => setForm({ ...form, note: e.target.value })} />
        {point.changed && <p className="mt-1.5 text-[12.5px] text-[var(--ip-muted)]">{t("ckChanged")}</p>}
        {err && <div className="mt-2"><Notice tone="error" testId="check-error">{err}</Notice></div>}
        <button type="button" className={cx(btn.primary, "mt-3 min-h-12 w-full")} disabled={busy} onClick={save} data-testid="check-save">
          {busy && <Loader2 size={16} className="animate-spin" aria-hidden />} {t("ckSave")}
        </button>
        <div className="mt-2 flex items-center gap-1.5">
          <button type="button" className={cx(btn.ghost, "min-h-10 px-2")} disabled={idx <= 0} onClick={() => setIdx(idx - 1)} aria-label={t("ckPrev")} title={t("ckPrev")}><ChevronLeft size={18} aria-hidden /></button>
          <button type="button" className={cx(btn.ghost, "min-h-10 px-2")} disabled={idx >= pts.length - 1} onClick={() => setIdx(idx + 1)} aria-label={t("ckNext")} title={t("ckNext")}><ChevronRight size={18} aria-hidden /></button>
          <button type="button" className={cx(btn.ghost, "ml-auto min-h-10 px-3 text-[13.5px]")} onClick={() => setSkipOpen(true)} data-testid="check-skip">{t("ckSkip")}</button>
        </div>
      </div>
      <div role="region" className={card} aria-label={t("ckLock")}>
        <button type="button" className={cx(btn.secondary, "min-h-11 w-full")} disabled={busy} onClick={() => setLockOpen(true)} data-testid="check-lock">
          <Lock size={16} aria-hidden /> {t("ckLock")}
        </button>
        <p className="mt-2 text-[12.5px] leading-relaxed text-[var(--ip-muted)]">{t("ckNeverGuide")}</p>
      </div>
    </div>
  );

  const reportPanel = (
    <div className="space-y-2.5" data-testid="check-report">
      {cur && latestRound > 1 && (
        <label className="flex items-center justify-end gap-2 px-1 text-[13.5px] text-[var(--ip-muted)]">
          {t("rpcRound")}
          <select className="h-9 rounded-lg border border-[var(--ip-line)] bg-white px-2 text-[14px] text-[var(--ip-ink)]" value={reportRound ?? cur.round} onChange={(e) => loadReport(cur, Number(e.target.value))} data-testid="report-round">
            {Array.from({ length: latestRound - cur.round + 1 }, (_, i) => cur.round + i).map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
      )}
      {reportErr ? (
        <Notice tone="error">{t("rpcErr", { e: reportErr })}</Notice>
      ) : !report ? (
        <Skeleton className="h-72 w-full rounded-[14px]" />
      ) : (
        <CheckReportView report={report} classes={classes} year={year} latestRound={latestRound} onExport={exportCsv} />
      )}
    </div>
  );

  const panel = (
    <>
      {phase === "setup" ? setup : phase === "answer" ? answer ?? <Skeleton className="h-72 w-full rounded-[14px]" /> : reportPanel}
      {skipOpen && (
        <Dialog
          title={t("ckSkip")}
          onClose={() => setSkipOpen(false)}
          testId="check-skip-dialog"
          footer={
            <>
              <button type="button" className={btn.secondary} onClick={() => setSkipOpen(false)}>{t("cancel")}</button>
              <button type="button" className={btn.primary} disabled={busy} onClick={skip} data-testid="check-skip-confirm">{t("ckSkip")}</button>
            </>
          }
        >
          <p className="mb-3 text-[14px] leading-relaxed text-[var(--ip-muted)]">{t("ckSkipBody")}</p>
          <Segmented label={t("ckSkipReason")} value={skipReason} onChange={setSkipReason} size="sm" options={SKIPS.map((r) => ({ value: r, label: t(`ckSkip_${r}` as IKey) }))} />
          <input className="mt-2.5 h-10 w-full rounded-lg border border-[var(--ip-line)] px-3 text-[14px]" placeholder={t("ckNote")} aria-label={t("ckNote")} value={skipNote} maxLength={2000} onChange={(e) => setSkipNote(e.target.value)} />
        </Dialog>
      )}
      {lockOpen && (
        <Dialog
          title={t("ckLockTitle")}
          onClose={() => setLockOpen(false)}
          testId="check-lock-dialog"
          footer={
            <>
              <button type="button" className={btn.secondary} onClick={() => setLockOpen(false)}>{t("cancel")}</button>
              <button type="button" className={btn.primary} disabled={busy || prog.done < prog.total} onClick={lock} data-testid="check-lock-confirm">
                <Lock size={16} aria-hidden /> {t("ckLock")}
              </button>
            </>
          }
        >
          <p className="text-[14.5px] leading-relaxed">{t("ckLockBody")}</p>
          {prog.done < prog.total && <div className="mt-2.5"><Notice tone="warn">{t("ckLockLeft", { n: prog.total - prog.done })}</Notice></div>}
        </Dialog>
      )}
      {discard && (
        <Dialog
          title={t("ckDiscard")}
          onClose={() => setDiscard(null)}
          footer={
            <>
              <button type="button" className={btn.secondary} onClick={() => setDiscard(null)}>{t("cancel")}</button>
              <button type="button" className={cx(btn.primary, "bg-[var(--ip-danger)] hover:bg-[#8f1c13]")} disabled={busy} onClick={doDiscard}>{t("ckDiscard")}</button>
            </>
          }
        >
          <p className="text-[14.5px]">{t("ckDiscardBody")}</p>
        </Dialog>
      )}
    </>
  );
  return { phase, map, panel, exit };
}

/** The report after lock: client statement, per-class table, error matrix, group level, unsure share, paired change, caveats. */
export function CheckReportView({ report, classes, year, latestRound, onExport }: { report: CheckReport; classes: ClassList | null; year: number | null; latestRound: number; onExport: (what: "points" | "report") => void }) {
  const { t, lang } = useIT();
  const name = (l: string) => labelName(l, classes, lang, (k) => className(classes, k, lang, true));
  const cl = report.class_level;
  const crops = reportRows(cl).filter((r) => !r.label.startsWith("group:") && r.label !== "unsure" && r.label !== "none" && r.area_rai.estimate !== null).slice(0, 3);
  const unsureShare = pct(report.unsure.map_share);
  const rai = (x: number | null | undefined) => (x === null || x === undefined ? "–" : Math.round(x).toLocaleString("en-US"));
  const strName = (k: string) => (k === "nonag" ? t("rpcStr_nonag") : k === "unsure" ? t("rpcStr_unsure") : k === "c:other" ? t("rpcStr_cother") : k === "g:other" ? t("rpcStr_gother") : k.startsWith("g:") ? t("rpcStr_group", { g: name(`group:${k.slice(2)}`) }) : className(classes, k.slice(2), lang, true));
  const warn = report.warnings.find((w) => w.code === "stratum_without_points");
  return (
    <>
      <div role="region" className="rounded-[14px] border-2 border-[var(--ip-primary)] bg-white px-4 py-3.5" aria-label={t("rpcStatement")} data-testid="report-statement">
        <h3 className="text-[16px] font-bold">{t("rpcStatement")}</h3>
        <p className="mt-0.5 text-[12.5px] text-[var(--ip-muted)]">
          {t("rdRoundN", { n: report.round })} · {t("rpcDrawn", { n: report.drawn_round })} · {t("v2Year", { y: fmtYear(year, lang) })} · {rai(report.total_rai)} {t("v2Unit")}
        </p>
        <p className="mt-2 text-[13.5px] leading-relaxed">{t("rpcS1", { n: report.counts.answered })}</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-[14.5px] leading-relaxed">
          <li><b className="font-semibold">{t("rpcOA", { v: pctCI(cl.overall) })}</b></li>
          <li>{t("rpcOAg", { v: pctCI(report.group_level.overall) })}</li>
          {crops.map((r) => (
            <li key={r.label}>{t("rpcAreaLine", { c: name(r.label), v: raiCI(r.area_rai), r: raiRange(r.area_rai), m: rai(r.map_rai) })}</li>
          ))}
        </ul>
        <p className="mt-1.5 text-[12px] text-[var(--ip-faint)]">{t("rpcCIhint")}</p>
      </div>
      {warn && <Notice tone="warn"><AlertTriangle size={15} className="mr-1 inline" aria-hidden />{t("rpcWarnStratum", { p: pct(warn.share) })}</Notice>}

      <LevelTable title={t("rpcClassTable")} level={cl} name={name} testId="report-class-table" />
      <MatrixTable level={cl} name={name} />
      <LevelTable title={t("rpcGroupTable")} level={report.group_level} name={(l) => (classes?.groups.find((g) => g.key === l) ? (lang === "TH" ? classes.groups.find((g) => g.key === l)!.th : classes.groups.find((g) => g.key === l)!.en) : name(l))} testId="report-group-table" />

      <div role="region" className={card} aria-label={t("rpcUnsure")} data-testid="report-unsure">
        <h3 className="mb-1 text-[15px] font-semibold">{t("rpcUnsure")}</h3>
        <p className="text-[14px]">{t("rpcUnsureLine", { m: unsureShare, e: pctCI(report.unsure.estimated_share) })}</p>
        <p className="mt-1 text-[14px]">{t("rpcAnsweredPart", { v: pctCI(cl.answered_part.accuracy) })}</p>
        <p className="mt-2 text-[12.5px] text-[var(--ip-muted)]">
          {t("rpcCounts", { a: report.counts.answered, s: report.counts.skipped, l: report.counts.low_confidence, m: report.counts.mixed, g: report.counts.group_only_answers, nf: report.counts.no_field })}
        </p>
        {report.sensitivity && <p className="mt-1 text-[12.5px] text-[var(--ip-muted)]">{t("rpcSens", { v: pctCI(report.sensitivity.overall_without_low_confidence), n: report.sensitivity.n })}</p>}
      </div>

      <div role="region" className={card} aria-label={t("rpcPaired")} data-testid="report-paired">
        <h3 className="mb-1 text-[15px] font-semibold">{t("rpcPaired")}</h3>
        {report.paired ? (
          <>
            <p className="text-[14.5px] font-medium">{t("rpcPairedLine", { a: report.paired.against_round, b: report.round, c: ppCI(report.paired.class_overall_change), g: ppCI(report.paired.group_overall_change) })}</p>
            <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--ip-muted)]">{t("rpcPairedNote")}</p>
          </>
        ) : (
          <p className="text-[13.5px] text-[var(--ip-muted)]">{latestRound > report.drawn_round ? t("rpcPairedHint") : t("rpFirst")}</p>
        )}
      </div>

      <div role="region" className={card} aria-label={t("rpcStrata")} data-testid="report-strata">
        <h3 className="mb-1.5 text-[15px] font-semibold">{t("rpcStrata")}</h3>
        <div role="table" className="text-[13.5px]">
          {report.strata.map((s) => (
            <div role="row" key={s.key} className="grid grid-cols-[minmax(0,1fr)_70px_56px] border-b border-[#eef1f4] py-1 last:border-b-0">
              <span role="cell" className="truncate">{strName(s.key)}</span>
              <span role="cell" className="text-right tabular-nums">{rai(s.area_rai)} {t("rpcRai")}</span>
              <span role="cell" className={cx("text-right tabular-nums", s.warn_small && "text-[var(--ip-warn-ink)]")}>{s.n_used ?? s.n} {t("rpcPts")}</span>
            </div>
          ))}
        </div>
      </div>

      <div role="region" className={card} aria-label={t("rpcCaveats")} data-testid="report-caveats">
        <h3 className="mb-1 text-[15px] font-semibold">{t("rpcCaveats")}</h3>
        <ol className="list-decimal space-y-1 pl-5 text-[13.5px] leading-relaxed">
          <li>{t("rpcC1")}</li>
          <li>{t("rpcC2")}</li>
          <li>{t("rpcC3", { y: fmtYear(year, lang) })}</li>
          <li>{t("rpcC4")}</li>
          <li>{t("rpcC5")}</li>
          <li>{t("rpcC6", { p: unsureShare })}</li>
          <li>{t("rpcC7")}</li>
          <li>{t("rpcC8")}</li>
        </ol>
        <p className="mt-2 text-[12px] text-[var(--ip-faint)]">{t("rpcMethod")}</p>
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          <button type="button" className={cx(btn.secondary, "min-h-10 px-3 text-[13.5px]")} onClick={() => onExport("report")} data-testid="report-export-report"><Download size={15} aria-hidden /> {t("rpcExportReport")}</button>
          <button type="button" className={cx(btn.secondary, "min-h-10 px-3 text-[13.5px]")} onClick={() => onExport("points")} data-testid="report-export-points"><Download size={15} aria-hidden /> {t("rpcExportPoints")}</button>
        </div>
      </div>
    </>
  );
}

function LevelTable({ title, level, name, testId }: { title: string; level: CheckLevel; name: (l: string) => string; testId: string }) {
  const { t } = useIT();
  const rai = (x: number | null) => (x === null ? "–" : Math.round(x).toLocaleString("en-US"));
  return (
    <div role="region" className={card} aria-label={title} data-testid={testId}>
      <h3 className="mb-0.5 text-[15px] font-semibold">{title}</h3>
      <p className="mb-2 text-[13px]">{t("rpcOAplain", { v: pctCI(level.overall) })}</p>
      <div className="ip-scroll -mx-1 overflow-x-auto px-1">
        <table className="w-full min-w-[520px] border-collapse text-[13px]">
          <thead>
            <tr className="border-b border-[var(--ip-line)] text-left align-bottom text-[11.5px] leading-snug text-[var(--ip-faint)]">
              <th className="py-1.5 pr-2 font-normal">{t("rpcCrop")}</th>
              <th className="px-1 text-right font-normal">{t("rpcMapRai")}</th>
              <th className="px-1 text-right font-normal">{t("rpcEstRai")}</th>
              <th className="px-1 text-right font-normal">{t("rpcUA")}<span className="block text-[10.5px]">{t("rpcUAsub")}</span></th>
              <th className="px-1 text-right font-normal">{t("rpcPA")}<span className="block text-[10.5px]">{t("rpcPAsub")}</span></th>
              <th className="pl-1 text-right font-normal">{t("rpcN")}</th>
            </tr>
          </thead>
          <tbody>
            {reportRows(level).map((r) => (
              <tr key={r.label} className="border-b border-[#eef1f4] last:border-b-0">
                <td className="py-1.5 pr-2">{name(r.label)}</td>
                <td className="px-1 text-right tabular-nums">{rai(r.map_rai)}</td>
                <td className="whitespace-nowrap px-1 text-right font-semibold tabular-nums">{raiCI(r.area_rai)}</td>
                <td className="whitespace-nowrap px-1 text-right tabular-nums" title={r.users_wilson ? t("rpcWilson", { r: `${pct(r.users_wilson.ci_low)}–${pct(r.users_wilson.ci_high)}` }) : undefined}>{pctCI(r.users)}</td>
                <td className="whitespace-nowrap px-1 text-right tabular-nums">{pctCI(r.producers)}</td>
                <td className="pl-1 text-right tabular-nums">{r.n_mapped}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function MatrixTable({ level, name }: { level: CheckLevel; name: (l: string) => string }) {
  const { t } = useIT();
  const m = matrixView(level);
  const v = (x: number) => (x ? (x * 100).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : "·");
  return (
    <div role="region" className={card} aria-label={t("rpcMatrix")} data-testid="report-matrix">
      <h3 className="mb-0.5 text-[15px] font-semibold">{t("rpcMatrix")}</h3>
      <p className="mb-2 text-[12.5px] text-[var(--ip-muted)]">{t("rpcMatrixNote")}</p>
      <div className="ip-scroll -mx-1 overflow-x-auto px-1">
        <table className="border-collapse text-[12.5px] tabular-nums">
          <thead>
            <tr className="text-[11.5px] text-[var(--ip-faint)]">
              <th className="sticky left-0 bg-white py-1 pr-2 text-left font-normal">{t("rpcMapRow")}</th>
              {m.labels.map((l) => <th key={l} className="max-w-[72px] px-1.5 text-right font-normal leading-tight">{name(l)}</th>)}
              <th className="px-1.5 text-right font-semibold">{t("rpcSum")}</th>
            </tr>
          </thead>
          <tbody>
            {m.labels.map((i, ri) => (
              <tr key={i} className="border-t border-[#eef1f4]">
                <th className="sticky left-0 whitespace-nowrap bg-white py-1 pr-2 text-left font-normal">{name(i)}</th>
                {m.labels.map((j) => <td key={j} className={cx("px-1.5 text-right", i === j && "bg-[var(--ip-primary-tint)] font-semibold")}>{v(m.cell(i, j))}</td>)}
                <td className="px-1.5 text-right font-semibold">{v(m.rowSum[ri])}</td>
              </tr>
            ))}
            <tr className="border-t border-[var(--ip-line)]">
              <th className="sticky left-0 bg-white py-1 pr-2 text-left font-semibold">{t("rpcSum")}</th>
              {m.colSum.map((x, k) => <td key={k} className="px-1.5 text-right font-semibold">{v(x)}</td>)}
              <td className="px-1.5 text-right font-semibold">{v(m.rowSum.reduce((a, b) => a + b, 0))}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

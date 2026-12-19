import { useEffect, useState } from "react";
import { Check, Info, Layers, Loader2, MapPin, RefreshCw, X } from "lucide-react";
import * as api from "./api";
import type { ClassList, InterpSet } from "./types";
import { className, levelSplit, raiNum, haNum, type ClassRow, type PopupData } from "./logic/areaView";
import type { RerunState } from "./logic/rounds";
import { lddCode, rgba, shade, tint } from "./logic/landuse";
import { colorOfClass, type SatLevel } from "./logic/tiers";
import { fmtYear, pctText, useIT, type IKey } from "./strings";
import { useInterp } from "./context";
import { btn, Choice, cx, Dialog, Field, Notice, Segmented } from "./ui";

// (Blocks are <div role="region">, not <section>: index.css styles every section as a full-width block.)
// Pieces of the area result (v2 look, mockup D:\Grovi\_progress\crop\design): totals per level, the class table that
// doubles as the legend, the re-run card (Part 2), the round switch (hidden with one round), the
// layer card over the map, the plot popup and the "send this plot to a person" dialog.

/** Area as the table shows it: rai in Thai, hectares in English. */
export function areaNum(ha: number, lang: "TH" | "EN", digits = 1): string {
  return lang === "TH" ? raiNum(ha, digits) : (Number.isFinite(ha) ? ha : 0).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** Tier swatch drawn as on the map; `color` tints it with the plot's own colour. */
export function LevelSwatch({ level, color, small }: { level: SatLevel; color?: string; small?: boolean }) {
  const style =
    color && level === "class"
      ? { background: rgba(color, 0.62), borderColor: shade(color, 0.28) }
      : color && level === "group"
        ? { background: rgba(tint(color, 0.4), 0.45), borderColor: color }
        : undefined;
  return <span className={cx("ip-sw", level)} style={{ ...style, ...(small ? { width: 18, height: 12 } : null) }} aria-hidden />;
}

export function LevelStrip({ totals }: { totals: Record<SatLevel, { ha: number; n: number }> }) {
  const { t, lang } = useIT();
  const cells: [SatLevel, IKey][] = [
    ["class", "lvClass"],
    ["group", "lvGroup"],
    ["unsure", "lvUnsure"],
  ];
  return (
    <div role="region" className="grid grid-cols-3 rounded-[14px] border border-[var(--ip-line)] bg-white px-1.5 py-2.5" aria-label={t("lvTotals")} data-testid="area-levels">
      {cells.map(([k, label], i) => (
        <div key={k} className={cx("min-w-0 px-2.5", i > 0 && "border-l border-[var(--ip-line)]")} data-level={k}>
          <div className="flex items-center gap-[7px] text-[13px] leading-snug text-[var(--ip-muted)]">
            <LevelSwatch level={k} />
            {t(label)}
          </div>
          <div className="mt-1 whitespace-nowrap text-[18px] font-semibold tabular-nums">
            {areaNum(totals[k].ha, lang)} <small className="text-[13px] font-medium text-[var(--ip-muted)]">{t("v2Unit")}</small>
          </div>
          <div className="text-[12px] text-[var(--ip-faint)]">{t("lvPlots", { n: totals[k].n.toLocaleString("en-US") })}</div>
        </div>
      ))}
    </div>
  );
}

/** Class table = legend: dot, name, LDD code, area, AI confidence, level-split bar. Sorted by area, no wrapping. */
export function ClassTable({
  rows,
  classes,
  selKey,
  onPick,
  limit,
}: {
  rows: ClassRow[];
  classes: ClassList | null;
  selKey?: string | null;
  onPick?: (key: string) => void;
  limit?: number;
}) {
  const { t, lang } = useIT();
  const shown = limit ? rows.slice(0, limit) : rows;
  return (
    <div role="table" aria-label={t("tblTitle")} data-testid="area-class-table">
      <div role="row" className="grid grid-cols-[minmax(0,1fr)_78px_58px] border-b border-[var(--ip-line)] px-1 pb-1.5 text-[12px] text-[var(--ip-faint)]">
        <span role="columnheader">{t("tblClass")}</span>
        <span role="columnheader" className="text-right">{t("v2Unit")}</span>
        <span role="columnheader" className="text-right">{t("tblConf")}</span>
      </div>
      {shown.map((r) => {
        const c = colorOfClass(classes, r.key);
        const code = lddCode(r.key);
        const split = levelSplit(r);
        const sel = selKey === r.key;
        return (
          <button
            key={r.key}
            type="button"
            role="row"
            onClick={() => onPick?.(r.key)}
            aria-pressed={sel}
            className={cx(
              "grid w-full grid-cols-[minmax(0,1fr)_78px_58px] items-center rounded-lg border-b border-[#eef1f4] px-1 pb-[7px] pt-1.5 text-left last:border-b-0 transition-colors duration-150 hover:bg-[var(--ip-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)]",
              sel && "bg-[var(--ip-hover)] shadow-[inset_0_0_0_1.5px_var(--ip-line-strong)]",
            )}
            data-testid="area-class-row"
            data-key={r.key}
          >
            <span role="cell" className="flex min-w-0 items-baseline gap-2 whitespace-nowrap">
              <span className="ip-dot self-center" style={{ background: c }} aria-hidden />
              <b className="truncate text-[15px] font-medium">{className(classes, r.key, lang, true)}</b>
              {code && <span className="text-[12px] text-[var(--ip-faint)]">{code}</span>}
            </span>
            <span role="cell" className="text-right text-[15px] font-semibold tabular-nums">{areaNum(r.ha, lang)}</span>
            <span role="cell" className="text-right text-[14px] tabular-nums text-[var(--ip-faint)]">{pctText(r.conf)}</span>
            <span
              className="ip-lvbar col-start-1 ml-5 mt-1.5"
              role="img"
              aria-label={t("tblSplit", { c: areaNum(r.lv.class, lang), g: areaNum(r.lv.group, lang), u: areaNum(r.lv.unsure, lang) })}
            >
              {split.map((s) => (
                <i
                  key={s.level}
                  className={s.level === "unsure" ? "u" : undefined}
                  style={{ flex: s.share, background: s.level === "class" ? c : s.level === "group" ? rgba(tint(c, 0.4), 0.55) : undefined }}
                />
              ))}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** "* ความมั่นใจของ AI เอง ไม่ใช่ความแม่น" with the measured accuracy and a link to the accuracy tab. */
export function ConfNote({ accuracy, onAccuracy }: { accuracy: number | null; onAccuracy: () => void }) {
  const { t } = useIT();
  return (
    <p className="mt-2.5 flex gap-2 text-[12.5px] leading-relaxed text-[var(--ip-muted)]" data-testid="area-conf-note">
      <Info size={15} className="mt-0.5 shrink-0 text-[var(--ip-faint)]" aria-hidden />
      <span>
        {t("confNote")} {accuracy !== null && t("confNoteAcc", { p: `${(accuracy * 100).toLocaleString("en-US", { maximumFractionDigits: 1 })}%` })}{" "}
        <button type="button" className="text-[var(--ip-ai)] underline underline-offset-[3px] hover:text-[var(--ip-ai-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)] rounded" onClick={onAccuracy}>
          {t("confNoteLink")}
        </button>
      </span>
    </p>
  );
}

/** Tier legend line under the phone table. */
export function TierLegend({ totals }: { totals: Record<SatLevel, { ha: number; n: number }> }) {
  const { t, lang } = useIT();
  return (
    <div className="flex justify-between gap-2 whitespace-nowrap px-1 pb-1 pt-2 text-[12.5px] text-[var(--ip-muted)]" data-testid="area-tier-legend">
      <span className="flex items-center gap-1.5"><LevelSwatch level="class" small />{t("legClass", { r: areaNum(totals.class.ha, lang, 0) })}</span>
      <span className="flex items-center gap-1.5"><LevelSwatch level="group" small />{t("legGroup", { r: areaNum(totals.group.ha, lang, 0) })}</span>
      <span className="flex items-center gap-1.5"><LevelSwatch level="unsure" small />{t("legUnsure", { r: `${areaNum(totals.unsure.ha, lang, 0)} ${t("v2Unit")}` })}</span>
    </div>
  );
}

/**
 * Re-run with the people's answers (Part 2): progress of the answers, the button (any number of answers, at least
 * one), and the state of the re-run job (queued → running → done / failed), polled by the page.
 */
export function RerunCard({
  answered,
  sent,
  usable,
  counts,
  state,
  error,
  latestRound,
  busy,
  onRun,
  compact,
  className: cls,
}: {
  answered: number;
  sent: number;
  /** Answers a re-run can use (answered plots with a crop + point answers + edited plots with a crop). */
  usable: number;
  counts: { plots: number; points: number; shapes: number };
  state: RerunState;
  error: string | null;
  latestRound: number;
  busy: boolean;
  onRun: () => void;
  compact?: boolean;
  className?: string;
}) {
  const { t, lang } = useIT();
  const helpId = "area-rerun-help";
  const open = state === "queued" || state === "running";
  const disabled = busy || open || usable < 1;
  return (
    <div role="region" className={cls} aria-label={t("rrBtn")} data-testid="area-rerun" data-state={state}>
      <div className="flex items-baseline justify-between gap-2 text-[14px]">
        <b className="font-semibold">{sent > 0 ? t("rrDone", { x: answered, n: sent }) : t("rrNone")}</b>
      </div>
      <div className="mb-2.5 mt-[7px] h-1.5 overflow-hidden rounded-full bg-[var(--ip-press)]" aria-hidden>
        <i className="block h-full rounded-full bg-[var(--ip-primary)]" style={{ width: `${sent > 0 ? (answered / sent) * 100 : 0}%` }} />
      </div>
      <button type="button" className={cx(btn.primary, "h-12 w-full whitespace-nowrap text-[15.5px]")} disabled={disabled} onClick={onRun} aria-describedby={helpId} data-testid="area-rerun-btn">
        {open || busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <RefreshCw size={18} aria-hidden />}{" "}
        {open ? t(state === "running" ? "rrRunning" : "rrQueued") : t("rrBtn")}
        {!open && <span className="rounded-full bg-black/10 px-2.5 py-px text-[13.5px] tabular-nums">{usable}</span>}
      </button>
      <div id={helpId} className={cx("mt-2 space-y-1 text-[12.5px] leading-normal text-[var(--ip-muted)]", compact && state !== "failed" && "sr-only")} aria-live="polite">
        {state === "failed" && <p className="text-[var(--ip-danger)]" data-testid="area-rerun-failed">{t("rrFailed", { e: error ? api.pickLang(error, lang) : "–" })}</p>}
        {state === "done" && latestRound > 1 && <p className="text-[var(--ip-ok-ink)]">{t("rrGotRound", { n: latestRound })}</p>}
        {usable < 1 ? (
          <p>{sent > 0 ? t("rrNeed") : `${t("rrNoneHelp")} ${t("rrNeed")}`}</p>
        ) : (
          <p>
            {t("rrUsable", { n: usable, a: counts.plots, p: counts.points, s: counts.shapes })} · {t("rrHelp")}
          </p>
        )}
      </div>
    </div>
  );
}

export type RoundView = "first" | "latest" | "swipe" | "change";
/**
 * รอบแรก / รอบล่าสุด / เลื่อนเทียบ / ที่เปลี่ยน, hidden while the job has one round. With three rounds or more a
 * second control picks the older round ("first" shows it; swipe and changes compare it with the latest).
 */
export function RoundSwitch({ rounds, value, onChange, older, onOlder }: { rounds: number; value: RoundView; onChange: (v: RoundView) => void; older: number; onOlder: (n: number) => void }) {
  const { t } = useIT();
  if (rounds < 2) return null;
  return (
    <div className="space-y-1.5" data-testid="area-round-switch">
      <Segmented
        label={t("rdLabel")}
        value={value}
        onChange={onChange}
        fill
        options={[
          { value: "first", label: older === 1 ? t("rdFirst") : t("rdRoundN", { n: older }), testId: "round-first" },
          { value: "latest", label: t("rdLatest"), testId: "round-latest" },
          { value: "swipe", label: t("rdSwipe"), testId: "round-swipe" },
          { value: "change", label: t("rdChange"), testId: "round-change" },
        ]}
      />
      {rounds > 2 && (
        <label className="flex items-center justify-end gap-2 text-[13px] text-[var(--ip-muted)]">
          {t("rdCompareWith")}
          <select className="h-9 rounded-lg border border-[var(--ip-line)] bg-white px-2 text-[14px] text-[var(--ip-ink)]" value={older} onChange={(e) => onOlder(Number(e.target.value))} data-testid="round-older">
            {Array.from({ length: rounds - 1 }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>{t("rdRoundN", { n })}</option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

export type BaseLayer = "grey" | "colour" | "ai";

/** Layer card over the map: background picture, photo and result opacity, unsure guesses, answered plots. */
export function LayerCard({
  base,
  onBase,
  hasAi,
  photo,
  onPhoto,
  result,
  onResult,
  guesses,
  onGuesses,
  badges,
  onBadges,
  onHide,
  className: cls,
}: {
  base: BaseLayer;
  onBase: (b: BaseLayer) => void;
  hasAi: boolean;
  photo: number;
  onPhoto: (v: number) => void;
  result: number;
  onResult: (v: number) => void;
  guesses: boolean;
  onGuesses: (v: boolean) => void;
  badges: boolean;
  onBadges: (v: boolean) => void;
  onHide?: () => void;
  className?: string;
}) {
  const { t } = useIT();
  const pctP = Math.round(photo * 100);
  const pctR = Math.round(result * 100);
  return (
    <div role="region" className={cx("rounded-[14px] bg-white px-4 pb-3 pt-3.5", cls)} aria-label={t("lyTitle")} data-testid="area-layer-card">
      <h3 className="mb-2.5 flex items-center justify-between text-[14px] font-semibold">
        {t("lyTitle")}
        {onHide ? (
          <button type="button" className="-m-2 inline-flex h-10 w-10 items-center justify-center rounded-lg text-[var(--ip-faint)] hover:bg-[var(--ip-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)]" onClick={onHide} aria-label={t("lyHide")} title={t("lyHide")} data-testid="area-layer-hide">
            <Layers size={20} aria-hidden />
          </button>
        ) : (
          <Layers size={20} className="text-[var(--ip-faint)]" aria-hidden />
        )}
      </h3>
      <Segmented
        label={t("lyBase")}
        value={base}
        onChange={onBase}
        fill
        size="sm"
        options={[
          { value: "grey", label: t("lyGrey"), testId: "area-base-grey" },
          { value: "colour", label: t("lyColour"), testId: "area-base-colour" },
          { value: "ai", label: t("lyAi"), disabled: !hasAi, title: hasAi ? undefined : t("lyAiNone"), testId: "area-base-ai" },
        ]}
      />
      <label className="mt-3 block">
        <span className="flex justify-between text-[13px] text-[var(--ip-muted)]">
          {t("lyPhoto")} <b className="font-semibold tabular-nums text-[var(--ip-ink)]">{pctP}%</b>
        </span>
        <input type="range" min={0} max={100} step={5} value={pctP} onChange={(e) => onPhoto(Number(e.target.value) / 100)} className="mt-1 h-8 w-full cursor-pointer accent-[var(--ip-primary)]" aria-valuetext={`${pctP}%`} data-testid="area-photo-opacity" />
      </label>
      <label className="mt-1 block">
        <span className="flex justify-between text-[13px] text-[var(--ip-muted)]">
          {t("lyResult")} <b className="font-semibold tabular-nums text-[var(--ip-ink)]">{pctR}%</b>
        </span>
        <input type="range" min={20} max={80} step={5} value={pctR} onChange={(e) => onResult(Number(e.target.value) / 100)} className="mt-1 h-8 w-full cursor-pointer accent-[var(--ip-primary)]" aria-valuetext={`${pctR}%`} data-testid="area-result-opacity" />
      </label>
      <Toggle checked={guesses} onChange={onGuesses} label={t("lyGuess")} testId="area-show-guesses" />
      <Toggle checked={badges} onChange={onBadges} label={t("lyBadges")} testId="area-show-badges" />
    </div>
  );
}

function Toggle({ checked, onChange, label, testId }: { checked: boolean; onChange: (v: boolean) => void; label: string; testId: string }) {
  return (
    <label className="flex min-h-10 cursor-pointer items-center gap-2.5 text-[13px] text-[var(--ip-ink)]">
      <input type="checkbox" className="peer sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
      <span
        className={cx(
          "grid h-[18px] w-[18px] shrink-0 place-items-center rounded-[5px] border-[1.5px] peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--ip-focus)]",
          checked ? "border-[var(--ip-primary)] bg-[var(--ip-primary)] text-white" : "border-[var(--ip-line-strong)] bg-white",
        )}
        aria-hidden
      >
        {checked && <Check size={12} strokeWidth={3.5} />}
      </span>
      {label}
    </label>
  );
}

/** The click popup (desktop) or sheet card (phone) of one plot. */
export function PlotPopup({
  data,
  classes,
  onClose,
  onAnswer,
  onOpen,
  onZoom,
  phone,
}: {
  data: PopupData;
  classes: ClassList | null;
  onClose: () => void;
  onAnswer: () => void;
  onOpen: () => void;
  onZoom: () => void;
  phone?: boolean;
}) {
  const { t, lang } = useIT();
  const c = colorOfClass(classes, data.key, data.group);
  const groupName = data.group ? classes?.groups.find((g) => g.key === data.group) : undefined;
  const row = "grid grid-cols-[104px_minmax(0,1fr)] items-baseline gap-2.5 border-b border-[#f0f2f5] py-[7px] text-[13.5px] last:border-b-0";
  const right = "text-right font-medium";
  const a = data.answer;
  return (
    <div className={cx("font-[Prompt] text-[var(--ip-ink)]", phone ? "w-full" : "w-[320px]")} role="dialog" aria-label={t("ppTitle")} data-testid="area-popup" data-level={data.level}>
      <div className="flex items-center gap-2 border-b border-[var(--ip-line)] py-2.5 pl-4 pr-2 text-[14px] font-semibold">
        <MapPin size={16} aria-hidden /> {t("ppTitle")}
        <button type="button" className="ml-auto inline-flex h-10 w-10 items-center justify-center rounded-lg text-[var(--ip-muted)] hover:bg-[var(--ip-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)]" onClick={onClose} aria-label={t("close")} data-testid="area-popup-close">
          <X size={18} aria-hidden />
        </button>
      </div>
      <div className="px-4 pb-1 pt-1.5">
        <div className={row}>
          <span className="text-[var(--ip-muted)]">{data.guess ? t("ppGuess") : t("ppType")}</span>
          <span className={cx(right, "inline-flex items-center justify-end gap-[7px]")} data-testid="area-popup-class">
            <span className="ip-dot" style={{ background: c }} aria-hidden />
            {className(classes, data.key, lang)}
            {data.ldd && ` (${data.ldd})`}
          </span>
        </div>
        <div className={row}>
          <span className="text-[var(--ip-muted)]">{t("ppLevel")}</span>
          <span className={cx(right, "inline-flex items-center justify-end gap-1.5")}>
            <LevelSwatch level={data.level} color={data.level === "unsure" ? undefined : c} small />
            {t(`levelName_${data.level}` as IKey)}
            {data.level === "group" && groupName && <span className="sr-only">{t("ppGroupIs", { g: lang === "TH" ? groupName.th : groupName.en })}</span>}
          </span>
        </div>
        <div className={row}>
          <span className="text-[var(--ip-muted)]">{t("ppArea")}</span>
          <span className={right}>
            {lang === "TH" ? `${raiNum(data.ha)} ไร่` : `${haNum(data.ha)} ha`}
            <span className="block text-[12px] font-normal text-[var(--ip-faint)]">{lang === "TH" ? `${haNum(data.ha)} เฮกตาร์` : `${raiNum(data.ha)} rai`}</span>
          </span>
        </div>
        <div className={row}>
          <span className="text-[var(--ip-muted)]">{t("ppConf")}</span>
          <span className={right}>
            {pctText(data.conf)}
            <span className="block text-[12px] font-normal text-[var(--ip-faint)]">{t("ppNotAcc")}</span>
          </span>
        </div>
        {data.second && (
          <div className={row}>
            <span className="text-[var(--ip-muted)]">{t("ppSecond")}</span>
            <span className={right}>{className(classes, data.second.key, lang, true)} {pctText(data.second.p)}</span>
          </div>
        )}
        <div className={row}>
          <span className="text-[var(--ip-muted)]">{t("ppYear")}</span>
          <span className={right}>{fmtYear(data.year, lang)}</span>
        </div>
        {a && (
          <div className="mb-1 mt-1.5 rounded-[10px] border border-[var(--ip-warn-line)] bg-[var(--ip-warn-bg)] px-2.5 py-2 text-[13px] leading-normal text-[var(--ip-warn-ink)]" data-testid="area-popup-answer">
            {a.answered ? (
              a.cropKey ? (
                <>
                  {t("ppAns", { s: a.seq })} <b className="font-semibold">{className(classes, a.cropKey, lang)}</b>
                  {a.ldd && ` (${a.ldd})`}
                  <br />
                  {a.same ? t("ppAnsSame") : t("ppAnsDiff")}
                </>
              ) : (
                t("ppAnsNoCrop")
              )
            ) : (
              t("ppAnsWait", { s: a.seq, n: a.setName })
            )}
          </div>
        )}
      </div>
      <div className="flex gap-2 px-4 pb-3.5 pt-2.5">
        {a ? (
          <button type="button" className={cx(btn.primary, "h-11 flex-1")} onClick={onOpen} data-testid="area-popup-open">{t("ppOpen")}</button>
        ) : (
          <button type="button" className={cx(btn.primary, "h-11 flex-1")} onClick={onAnswer} data-testid="area-popup-answer-btn">{t("ppAnswer")}</button>
        )}
        <button type="button" className={cx(btn.secondary, "h-11 px-4")} onClick={onZoom} data-testid="area-popup-zoom">{t("ppZoom")}</button>
      </div>
    </div>
  );
}

/**
 * "ตอบแปลงนี้" (one plot) or "แปลงที่ควรตอบต่อ" (several): the plots become linked plot items of a chosen set
 * (POST /jobs/{id}/to-set with `indexes` and `round`), so the page and the re-run find their answers.
 */
export function PlotToSetDialog({
  jobId,
  indexes,
  round,
  year,
  onClose,
  onSent,
  onAnswerNow,
}: {
  jobId: string;
  indexes: number[];
  round: number;
  year: number | null;
  onClose: () => void;
  onSent: () => void;
  onAnswerNow: (setId: string, itemId: string) => void;
}) {
  const { t } = useIT();
  const { errText } = useInterp();
  const [sets, setSets] = useState<InterpSet[] | null>(null);
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ item: { id: string; seq: number; existing?: boolean } | null; n: number; k: number; set: InterpSet } | null>(null);
  useEffect(() => {
    api.listSets().then((s) => {
      setSets(s);
      if (s[0]) setTarget(s[0].id);
    }).catch((e) => setErr(errText(e)));
  }, [errText]);
  const send = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await api.jobToSet(jobId, 0, { set_id: target, round, indexes, ...(year ? { year } : {}) });
      const set = sets?.find((s) => s.id === target);
      if (set) setDone({ item: res.items?.[0] ?? null, n: res.created, k: res.skipped ?? 0, set });
      onSent();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const one = indexes.length === 1;
  return (
    <Dialog
      title={one ? t("plotToSet") : t("sgTitle")}
      onClose={onClose}
      testId="plot-to-set-dialog"
      footer={
        done ? (
          <>
            <button type="button" className={btn.secondary} onClick={onClose}>{t("close")}</button>
            {done.item && (
              <button type="button" className={btn.primary} onClick={() => onAnswerNow(done.set.id, done.item!.id)} data-testid="plot-to-set-answer-now">{t("plotAnswerNow")}</button>
            )}
          </>
        ) : (
          <>
            <button type="button" className={btn.secondary} onClick={onClose}>{t("cancel")}</button>
            <button type="button" className={btn.primary} onClick={send} disabled={!target || busy} data-testid="plot-to-set-run">
              {busy && <Loader2 size={16} className="animate-spin" aria-hidden />} {one ? t("plotToSetGo") : t("sgSend", { n: indexes.length })}
            </button>
          </>
        )
      }
    >
      <div className="space-y-3">
        {done ? (
          <Notice tone="ok">{one && done.item ? t(done.item.existing ? "plotAlready" : "plotSent", { s: done.item.seq, n: done.set.name }) : done.k ? t("sgSentSkip", { n: done.n, s: done.set.name, k: done.k }) : t("sgSent", { n: done.n, s: done.set.name })}</Notice>
        ) : (
          <>
            <p className="text-[14px] text-[var(--ip-muted)]">{t("plotToSetBody")}</p>
            {sets && !sets.length ? (
              <Notice tone="info">{t("noSets")}</Notice>
            ) : (
              <Field label={t("toSetPick")} htmlFor="plot-to-set-target">
                <Choice id="plot-to-set-target" value={target} onChange={setTarget} testId="plot-to-set-target" label={t("toSetPick")} options={(sets ?? []).map((s) => ({ value: s.id, label: s.name, textValue: s.name, description: t(`policy_${s.ai_policy}` as IKey) }))} />
              </Field>
            )}
          </>
        )}
        {err && <Notice tone="error">{err}</Notice>}
      </div>
    </Dialog>
  );
}

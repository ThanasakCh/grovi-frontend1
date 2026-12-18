import { useState } from "react";
import { AlertTriangle, Bot, CheckCircle2, CircleHelp, Loader2, RotateCcw, Sparkles, XCircle } from "lucide-react";
import * as api from "./api";
import type { AiPolicy, ClassList, Item, ItemJob, KeyP } from "./types";
import { canAnalyzePhoto, disagreement, revealState } from "./logic/policy";
import { classLabel } from "./logic/classSearch";
import { pctText, useIT, type IKey } from "./strings";
import { useInterp } from "./context";
import { btn, cx, Notice } from "./ui";

const YEARS = (() => {
  const now = new Date().getFullYear();
  return Array.from({ length: 9 }, (_, i) => now - 1 - i);
})();

/** Jobs of the item (newest per type) with retry, and the buttons that queue analysis. */
export function ItemJobs({ item, policy, onItem }: { item: Item; policy: AiPolicy; onItem: (i: Item) => void }) {
  const { t, lang } = useIT();
  const { errText, toast, status, refreshStatus } = useInterp();
  const [busy, setBusy] = useState<string | null>(null);
  const [year, setYear] = useState<number>(item.year ?? YEARS[0]);
  const hasPos = item.lon !== null && item.lat !== null;

  const reload = async () => onItem(await api.getItem(item.id));
  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await fn();
      await reload();
      refreshStatus();
    } catch (e) {
      toast(errText(e), "error");
    } finally {
      setBusy(null);
    }
  };
  const open = item.jobs.some((j) => j.status === "queued" || j.status === "running");
  const jobLine = (j: ItemJob) => {
    const icon =
      j.status === "done" ? <CheckCircle2 size={16} className="text-[var(--ip-ok-ink)]" aria-hidden /> :
      j.status === "failed" ? <XCircle size={16} className="text-[var(--ip-danger)]" aria-hidden /> :
      j.status === "cancelled" ? <XCircle size={16} className="text-[var(--ip-faint)]" aria-hidden /> :
      <Loader2 size={16} className={cx("text-[var(--ip-info-ink)]", j.status === "running" && "animate-spin")} aria-hidden />;
    return (
      <li key={j.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px]" data-testid={`job-${j.type}`} data-status={j.status}>
        {icon}
        <span className="font-semibold">{t(`jobType_${j.type}` as IKey)}</span>
        <span>{t(`job_${j.status}` as IKey)}</span>
        {j.attempts > 0 && j.status !== "done" && <span className="text-[var(--ip-muted)] text-[13px]">{t("attempts", { a: j.attempts, m: 3 })}</span>}
        {j.status === "failed" && j.error && <span className="basis-full text-[13px] text-[var(--ip-danger)]">{api.pickLang(j.error, lang)}</span>}
        {(j.status === "failed" || j.status === "cancelled") && (
          <button type="button" className={cx(btn.secondary, "min-h-9 px-3 text-[13px]")} disabled={busy !== null} onClick={() => run("retry" + j.id, () => api.retryJob(j.id))} data-testid={`retry-${j.type}`}>
            <RotateCcw size={14} aria-hidden /> {t("retryJob")}
          </button>
        )}
        {(j.status === "queued" || j.status === "running") && (
          <button type="button" className={cx(btn.ghost, "min-h-9 px-2 text-[13px]")} disabled={busy !== null} onClick={() => run("cancel" + j.id, () => api.cancelJob(j.id))}>
            {t("cancelJob")}
          </button>
        )}
      </li>
    );
  };

  const photoJob = item.jobs.find((j) => j.type === "photo");
  const satJob = item.jobs.find((j) => j.type === "satellite");
  return (
    <div className="space-y-2" data-testid="item-jobs">
      {item.jobs.length > 0 && <ul className="space-y-1.5">{item.jobs.map(jobLine)}</ul>}
      {open && status && !status.worker_online && <Notice tone="warn" testId="engine-offline-item">{t("engineOffLong")}</Notice>}
      <div className="flex flex-wrap items-center gap-2">
        {item.kind === "photo" && canAnalyzePhoto(policy) && (!photoJob || photoJob.status === "done") && !item.ai_ready.photo && (
          <button type="button" className={btn.secondary} disabled={busy !== null} onClick={() => run("photo", () => api.analyzeItem(item.id, ["photo"]))} data-testid="analyze-photo">
            {busy === "photo" ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Sparkles size={16} aria-hidden />} {t("analyzePhoto")}
          </button>
        )}
        {hasPos && (!satJob || satJob.status === "done") && !item.evidence_ready && (
          <>
            {!item.year && (
              <select
                aria-label={t("yearCe")}
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
                className="min-h-11 rounded-xl border border-[var(--ip-line-strong)] bg-white px-2 text-base"
              >
                {YEARS.map((y) => (
                  <option key={y} value={y}>{lang === "TH" ? `พ.ศ. ${y + 543}` : y}</option>
                ))}
              </select>
            )}
            <button
              type="button"
              className={btn.secondary}
              disabled={busy !== null}
              onClick={() => run("sat", () => api.analyzeItem(item.id, ["satellite"], item.year ?? year))}
              data-testid="analyze-satellite"
            >
              {busy === "sat" ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Sparkles size={16} aria-hidden />}
              {policy === "off" ? t("fetchEvidence") : t("analyzeSat")}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** The first answer of an AI source; when the AI is unsure, "ไม่แน่ใจ" is the headline and its best guess is secondary. */
function TopAnswer({ top, unsure, classes }: { top: KeyP[]; unsure: boolean; classes: ClassList }) {
  const { t, lang } = useIT();
  const first = top[0] ? `${classLabel(classes, top[0].key, lang)} ${pctText(top[0].p)}` : "–";
  if (!unsure) return <>{first}</>;
  return (
    <>
      {t("aiUnsureShort")}
      <span className="block text-[13px] font-normal text-[var(--ip-muted)]">{t("closestIs", { c: first })}</span>
    </>
  );
}

function UnsureHead() {
  const { t } = useIT();
  return (
    <div className="space-y-0.5" data-testid="ai-unsure-head">
      <p className="flex items-center gap-1.5 text-[17px] font-bold"><CircleHelp size={18} aria-hidden /> {t("aiUnsureShort")}</p>
      <p className="text-[13px] text-[var(--ip-info-ink)]">{t("aiUnsureHint")} {t("aiCandidates")}</p>
    </div>
  );
}

function TopList({ top, classes, human, muted }: { top: KeyP[]; classes: ClassList; human: string | null; muted?: boolean }) {
  const { lang } = useIT();
  return (
    <ol className="space-y-1">
      {top.map((k, i) => (
        <li key={k.key + i} className="grid grid-cols-[1fr_auto] items-center gap-x-2">
          <span className={cx("text-[15px] leading-snug", i === 0 && !muted ? "font-bold" : "text-[var(--ip-muted)]")}>
            {classLabel(classes, k.key, lang)}
            {k.key === human && <span className="sr-only"> (=)</span>}
          </span>
          <span className="tabular-nums text-[14px] font-semibold">{pctText(k.p)}</span>
          <span className="col-span-2 h-1.5 rounded-full bg-[var(--ip-press)] overflow-hidden" aria-hidden>
            <span className="block h-full rounded-full bg-[var(--ip-ai)]" style={{ width: `${Math.round(k.p * 100)}%`, opacity: i === 0 ? 1 : 0.55 }} />
          </span>
        </li>
      ))}
    </ol>
  );
}

function Verdict({ v }: { v: ReturnType<typeof disagreement> }) {
  const { t } = useIT();
  if (v === "none") return null;
  const map = {
    agree: { icon: <CheckCircle2 size={16} aria-hidden />, text: t("aiAgree"), cls: "bg-[var(--ip-ok-bg)] text-[var(--ip-ok-ink)] border-[var(--ip-ok-line)]" },
    disagree: { icon: <AlertTriangle size={16} aria-hidden />, text: t("aiDisagree"), cls: "bg-[var(--ip-warn-bg)] text-[var(--ip-warn-ink)] border-[var(--ip-warn-line)]" },
    unsure: { icon: <CircleHelp size={16} aria-hidden />, text: t("aiUnsure"), cls: "bg-[var(--ip-press)] text-[var(--ip-ink)] border-[var(--ip-line-strong)]" },
  }[v];
  return (
    <span className={cx("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[13px] font-semibold whitespace-nowrap", map.cls)} data-testid={`verdict-${v}`}>
      {map.icon}
      {map.text}
    </span>
  );
}

/**
 * The AI opinion. Before reveal nothing of the AI exists on the page (the server does not send it). After reveal:
 * the saved human answer and each AI source side by side, disagreement marked; the answer stays editable above.
 */
export default function AiPanel({
  item,
  policy,
  classes,
  draftDirty,
  onItem,
}: {
  item: Item;
  policy: AiPolicy;
  classes: ClassList;
  draftDirty: boolean;
  onItem: (i: Item) => void;
}) {
  const { t, lang } = useIT();
  const { errText, toast } = useInterp();
  const [busy, setBusy] = useState(false);
  const gate = revealState(policy, item, draftDirty);
  const human = item.answer?.crop_key ?? null;

  const reveal = async () => {
    setBusy(true);
    try {
      onItem(await api.revealItem(item.id));
    } catch (e) {
      toast(errText(e), "error");
    } finally {
      setBusy(false);
    }
  };

  if (policy === "off")
    return (
      <section className="rounded-2xl border border-[var(--ip-line)] bg-white p-3 space-y-2" aria-label={t("aiTitle")} data-testid="ai-panel">
        <h3 className="flex items-center gap-2 text-[15px] font-bold"><Bot size={18} aria-hidden /> {t("aiTitle")}</h3>
        <p className="text-[14px] text-[var(--ip-muted)]">{t("policyHint_off")}</p>
        <ItemJobs item={item} policy={policy} onItem={onItem} />
      </section>
    );

  const ai = item.ai;
  return (
    <section className="rounded-2xl border border-[var(--ip-ai-line)] bg-white p-3 space-y-3" aria-label={t("aiTitle")} data-testid="ai-panel">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex-1 flex items-center gap-2 text-[15px] font-bold"><Bot size={18} className="text-[var(--ip-ai)]" aria-hidden /> {t("aiTitle")}</h3>
        {!ai && (
          <button type="button" className={btn.ai} disabled={!gate.ok || busy} onClick={reveal} data-testid="ai-reveal">
            {busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : null}
            {busy ? t("aiRevealing") : t("aiReveal")}
          </button>
        )}
      </div>
      {!ai && !gate.ok && <p className="text-[13px] text-[var(--ip-muted)]" data-testid="ai-why">{t(`aiWhy_${gate.reason}` as IKey)}</p>}

      {ai && (
        <div className="space-y-3" data-testid="ai-compare">
          {/* Side by side: the human answer and each AI source's first choice in one view, disagreement marked. */}
          <table className="w-full text-[14px]" data-testid="ai-table">
            <tbody>
              <tr className="align-top">
                <th scope="row" className="py-1.5 pr-2 text-left font-semibold text-[var(--ip-muted)] whitespace-nowrap">{t("you")}</th>
                <td className="py-1.5 pr-2 font-bold text-[15px]" data-testid="ai-human">{classLabel(classes, human, lang)}</td>
                <td className="py-1.5 text-right" />
              </tr>
              {ai.photo && (
                <tr className="align-top border-t border-[var(--ip-line)]">
                  <th scope="row" className="py-1.5 pr-2 text-left font-semibold text-[var(--ip-info-ink)] whitespace-nowrap">{t("aiPhoto")}</th>
                  <td className="py-1.5 pr-2 font-semibold"><TopAnswer top={ai.photo.top} unsure={ai.photo.unsure} classes={classes} /></td>
                  <td className="py-1.5 text-right"><Verdict v={disagreement(human, ai.photo.top, ai.photo.unsure)} /></td>
                </tr>
              )}
              {ai.satellite && (
                <tr className="align-top border-t border-[var(--ip-line)]">
                  <th scope="row" className="py-1.5 pr-2 text-left font-semibold text-[var(--ip-info-ink)] whitespace-nowrap">{ai.satellite.source === "area" ? t("aiArea") : t("aiSat")}</th>
                  <td className="py-1.5 pr-2 font-semibold"><TopAnswer top={ai.satellite.top} unsure={ai.satellite.unsure} classes={classes} /></td>
                  <td className="py-1.5 text-right"><Verdict v={disagreement(human, ai.satellite.top, ai.satellite.unsure)} /></td>
                </tr>
              )}
            </tbody>
          </table>
          {item.changed_after_ai && <p className="text-[13px] font-semibold text-[var(--ip-warn-ink)]" data-testid="changed-after-ai">{t("changeAfterAi")}</p>}
          {item.first_crop_key && item.first_crop_key !== human && (
            <p className="text-[13px] text-[var(--ip-muted)]">{t("firstAnswer", { c: classLabel(classes, item.first_crop_key, lang) })}</p>
          )}
          <div className="grid gap-3">
            {ai.photo && (
              <div className="rounded-xl border border-[var(--ip-ai-line)] bg-[var(--ip-ai-tint)] p-3 space-y-2" data-testid="ai-photo">
                <span className="block text-[13px] font-semibold text-[var(--ip-info-ink)]">{t("aiPhoto")}</span>
                {ai.photo.unsure && <UnsureHead />}
                <TopList top={ai.photo.top} classes={classes} human={human} muted={ai.photo.unsure} />
                <div className="text-[13px] text-[var(--ip-info-ink)] flex flex-wrap gap-x-3">
                  {ai.photo.field && <span>{t("aiFieldP", { p: pctText(ai.photo.field.p) })}</span>}
                  {ai.photo.visibility && <span>{t("aiVisibility", { v: t(`vis_${ai.photo.visibility.key}` as IKey) })}</span>}
                </div>
              </div>
            )}
            {ai.satellite && (
              <div className="rounded-xl border border-[var(--ip-ai-line)] bg-[var(--ip-ai-tint)] p-3 space-y-2" data-testid="ai-sat">
                <span className="block text-[13px] font-semibold text-[var(--ip-info-ink)]">{ai.satellite.source === "area" ? t("aiArea") : t("aiSat")}</span>
                {ai.satellite.unsure && <UnsureHead />}
                <TopList top={ai.satellite.top} classes={classes} human={human} muted={ai.satellite.unsure} />
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[14px] text-[var(--ip-info-ink)]" data-testid="ai-sat-detail">
                  {ai.satellite.group && (
                    <>
                      <dt className="font-semibold">{t("aiGroupLabel")}</dt>
                      <dd>
                        {(() => {
                          const g = classes.groups.find((x) => x.key === ai.satellite!.group!.key);
                          return g ? (lang === "TH" ? g.th : g.en) : ai.satellite!.group!.key;
                        })()}{" "}
                        <span className="tabular-nums font-semibold">{pctText(ai.satellite.group.p)}</span>
                      </dd>
                    </>
                  )}
                  {typeof ai.satellite.purity === "number" && (
                    <>
                      <dt className="font-semibold">{t("aiPurityLabel")}</dt>
                      <dd><span className="tabular-nums font-semibold">{pctText(ai.satellite.purity)}</span>{typeof ai.satellite.pixels === "number" ? ` ${t("aiPixels", { n: ai.satellite.pixels })}` : ""}</dd>
                    </>
                  )}
                </dl>
                {(ai.satellite.group || typeof ai.satellite.purity === "number") && (
                  <p className="text-[13px] leading-relaxed text-[var(--ip-muted)]">{t("aiSatExplain")}</p>
                )}
              </div>
            )}
          </div>
          <p className="text-[13px] text-[var(--ip-muted)]">{t("aiCanChange")}</p>
        </div>
      )}
      <ItemJobs item={item} policy={policy} onItem={onItem} />
    </section>
  );
}

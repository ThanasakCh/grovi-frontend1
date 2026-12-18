import { useState } from "react";
import { AlertTriangle, Bot, LineChart, CheckCircle2, CircleHelp, Layers, Loader2, RotateCcw, Sparkles, XCircle } from "lucide-react";
import * as api from "./api";
import type { AiPolicy, ClassList, Item, ItemJob, KeyP, SatelliteAi } from "./types";
import { canAnalyzePhoto, disagreement, revealState, type Verdict as VerdictKind } from "./logic/policy";
import { groupOf, satLevel, type SatLevel } from "./logic/tiers";
import { classLabel } from "./logic/classSearch";
import { pctText, useIT, type IKey } from "./strings";
import { useInterp } from "./context";
import { btn, cx, Notice, WORK_YEARS, YearSelect } from "./ui";


/** Jobs of the item (newest per type) with retry, and the buttons that queue analysis. */
export function ItemJobs({ item, policy, onItem }: { item: Item; policy: AiPolicy; onItem: (i: Item) => void }) {
  const { t, lang } = useIT();
  const { errText, toast, status, refreshStatus } = useInterp();
  const [busy, setBusy] = useState<string | null>(null);
  const [year, setYear] = useState<number>(item.year ?? WORK_YEARS[0]);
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
        {j.status === "failed" && (
          <span className="basis-full text-[13px]">
            <span className="block text-[var(--ip-danger)] font-semibold">{t("jobFailedLead")}</span>
            {j.error && <span className="block text-[12px] text-[var(--ip-muted)]">{t("jobFailedDetail", { e: api.pickLang(j.error, lang) })}</span>}
          </span>
        )}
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
              <YearSelect value={year} onChange={(v) => v !== "" && setYear(v)} label={t("yearCe")} />
            )}
            <button
              type="button"
              className={btn.secondary}
              disabled={busy !== null}
              onClick={() => run("sat", () => api.analyzeItem(item.id, ["satellite"], item.year ?? year))}
              data-testid="analyze-satellite"
            >
              {busy === "sat" ? <Loader2 size={16} className="animate-spin" aria-hidden /> : policy === "off" ? <LineChart size={16} aria-hidden /> : <Sparkles size={16} aria-hidden />}
              {policy === "off" ? t("fetchEvidence") : t("analyzeSat")}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function groupName(classes: ClassList, key: string, lang: "TH" | "EN") {
  const g = classes.groups.find((x) => x.key === key);
  return g ? (lang === "TH" ? g.th : g.en) : key;
}

/**
 * The first answer of an AI source. A satellite answer follows its tier: the crop (class), only the crop group
 * (group), or "ไม่แน่ใจ – ส่งให้คนตรวจ" (unsure); below the crop the closest crop stays visible as secondary.
 * The photo AI has no tiers: unsure or its first crop.
 */
function TopAnswer({ top, unsure, classes, sat }: { top: KeyP[]; unsure: boolean; classes: ClassList; sat?: SatelliteAi }) {
  const { t, lang } = useIT();
  const first = top[0] ? `${classLabel(classes, top[0].key, lang)} ${pctText(top[0].p)}` : "–";
  const level: SatLevel = sat ? (satLevel(sat) ?? "unsure") : unsure ? "unsure" : "class";
  if (level === "class") return <span data-testid={sat ? "ai-sat-tier-class" : undefined}>{first}</span>;
  const closest = <span className="block text-[13px] font-normal text-[var(--ip-muted)]">{t("closestIs", { c: first })}</span>;
  if (level === "group" && sat?.group)
    return (
      <span data-testid="ai-sat-tier-group">
        {t("tierGroupShort", { g: groupName(classes, sat.group.key, lang) })}
        {typeof sat.group.p === "number" && <> {pctText(sat.group.p)}</>}
        {closest}
      </span>
    );
  return (
    <span data-testid={sat ? "ai-sat-tier-unsure" : undefined}>
      {sat ? t("tierUnsure") : t("aiUnsureShort")}
      {closest}
    </span>
  );
}

function UnsureHead({ sat }: { sat?: boolean }) {
  const { t } = useIT();
  return (
    <div className="space-y-0.5" data-testid="ai-unsure-head">
      <p className="flex items-center gap-1.5 text-[17px] font-bold"><CircleHelp size={18} aria-hidden /> {sat ? t("tierUnsure") : t("aiUnsureShort")}</p>
      <p className="text-[13px] text-[var(--ip-info-ink)]">{sat ? t("tierUnsureHint") : t("aiUnsureHint")} {t("aiCandidates")}</p>
    </div>
  );
}

/** Satellite answer at group level: the group is the answer, the crops below are reference only. */
function GroupHead({ group, classes }: { group: { key: string; p: number | null }; classes: ClassList }) {
  const { t, lang } = useIT();
  return (
    <div className="space-y-0.5" data-testid="ai-group-head">
      <p className="flex flex-wrap items-center gap-x-1.5 text-[17px] font-bold">
        <Layers size={18} aria-hidden /> {t("tierGroupHead", { g: groupName(classes, group.key, lang) })}
        {typeof group.p === "number" && <span className="tabular-nums">{pctText(group.p)}</span>}
      </p>
      <p className="text-[13px] text-[var(--ip-info-ink)]">{t("tierGroupHint")}</p>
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

function Verdict({ v }: { v: VerdictKind }) {
  const { t } = useIT();
  if (v === "none") return null;
  const ok = "bg-[var(--ip-ok-bg)] text-[var(--ip-ok-ink)] border-[var(--ip-ok-line)]";
  const warn = "bg-[var(--ip-warn-bg)] text-[var(--ip-warn-ink)] border-[var(--ip-warn-line)]";
  const map = {
    agree: { icon: <CheckCircle2 size={16} aria-hidden />, text: t("aiAgree"), cls: ok },
    disagree: { icon: <AlertTriangle size={16} aria-hidden />, text: t("aiDisagree"), cls: warn },
    agree_group: { icon: <CheckCircle2 size={16} aria-hidden />, text: t("aiAgreeGroup"), cls: ok },
    disagree_group: { icon: <AlertTriangle size={16} aria-hidden />, text: t("aiDisagreeGroup"), cls: warn },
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
  const satTier = ai?.satellite ? satLevel(ai.satellite) : null;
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
                  <td className="py-1.5 pr-2 font-semibold"><TopAnswer top={ai.satellite.top} unsure={ai.satellite.unsure} classes={classes} sat={ai.satellite} /></td>
                  <td className="py-1.5 text-right"><Verdict v={disagreement(human, ai.satellite.top, ai.satellite.unsure, { level: ai.satellite.level, group: ai.satellite.group, groupOf: (k) => groupOf(classes, k) })} /></td>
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
              <div className="rounded-xl bg-[var(--ip-ai-tint)] p-3 space-y-2" data-testid="ai-photo">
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
              <div className="rounded-xl bg-[var(--ip-ai-tint)] p-3 space-y-2" data-testid="ai-sat">
                <span className="block text-[13px] font-semibold text-[var(--ip-info-ink)]">{ai.satellite.source === "area" ? t("aiArea") : t("aiSat")}</span>
                {satTier === "group" && ai.satellite.group ? <GroupHead group={ai.satellite.group} classes={classes} /> : satTier !== "class" && <UnsureHead sat />}
                <TopList top={ai.satellite.top} classes={classes} human={human} muted={satTier !== "class"} />
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[14px] text-[var(--ip-info-ink)]" data-testid="ai-sat-detail">
                  {ai.satellite.group && (
                    <>
                      <dt className="font-semibold">{t("aiGroupLabel")}</dt>
                      <dd>
                        {groupName(classes, ai.satellite.group.key, lang)}{" "}
                        {typeof ai.satellite.group.p === "number" && <span className="tabular-nums font-semibold">{pctText(ai.satellite.group.p)}</span>}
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

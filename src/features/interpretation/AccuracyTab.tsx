import { Fragment, useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, CircleHelp, Info } from "lucide-react";
import * as api from "./api";
import { meetsBar, outOf100, parseScores, pct, type ModelScores, type TestBlock, type TierPart, type Tiers } from "./logic/accuracy";
import { classLabel } from "./logic/classSearch";
import { fmtDateOnly, useIT } from "./strings";
import { useInterp } from "./context";
import { btn, cx, Notice, Skeleton } from "./ui";

// Written for a non-programmer: "right N out of 100", what was tested, where the model is weaker, and what
// the per-class numbers mean in words. Numbers come only from the scores file; nothing is filled in.

const LOW_F1 = 0.6;

function Headline({ block, tone = "main" }: { block: TestBlock; tone?: "main" | "unseen" }) {
  const { t } = useIT();
  const acc = outOf100(block.accuracy);
  const top3 = outOf100(block.top3);
  return (
    <div className={cx("rounded-xl px-4 py-3 space-y-2", tone === "unseen" ? "bg-[var(--ip-warn-bg)]" : "bg-[#f3f5f8]")}>
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2">
        {acc !== null && (
          <div>
            <div className="text-[26px] font-bold leading-tight tabular-nums">{t("accOutOf", { n: acc })}</div>
            <div className="text-[13px] text-[var(--ip-muted)]">{t("accRightFirst")}</div>
          </div>
        )}
        {top3 !== null && (
          <div>
            <div className="text-[20px] font-bold leading-tight tabular-nums">{t("accOutOf", { n: top3 })}</div>
            <div className="text-[13px] text-[var(--ip-muted)]">{t("accRightTop3")}</div>
          </div>
        )}
        {outOf100(block.groupAccuracy) !== null && (
          <div>
            <div className="text-[20px] font-bold leading-tight tabular-nums">{t("accOutOf", { n: outOf100(block.groupAccuracy) as number })}</div>
            <div className="text-[13px] text-[var(--ip-muted)]">{t("accRightGroup")}</div>
          </div>
        )}
        {block.macroF1 !== null && (
          <div>
            <div className="text-[20px] font-bold leading-tight tabular-nums">{block.macroF1.toFixed(2)}</div>
            <div className="text-[13px] text-[var(--ip-muted)]">{t("accMacroF1")}</div>
          </div>
        )}
      </div>
      {block.test && <p className="text-[14px] leading-relaxed"><span className="font-semibold">{t("accHowTested")}</span> {block.test}</p>}
    </div>
  );
}

function PerClass({ block }: { block: TestBlock }) {
  const { t, lang } = useIT();
  const { classes } = useInterp();
  if (!block.perClass.length) return null;
  const rows = [...block.perClass].sort((a, b) => (b.f1 ?? -1) - (a.f1 ?? -1));
  const hasPR = rows.some((r) => r.precision !== null || r.recall !== null);
  return (
    <div className="space-y-1.5">
      <h3 className="text-[15px] font-bold">{t("perClass")}</h3>
      <p className="text-[13px] leading-relaxed text-[var(--ip-muted)]">{hasPR ? t("accPerClassHelp") : t("accF1Help")}</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[30rem] text-[14px] tabular-nums" data-testid="per-class">
          <thead>
            <tr className="text-left text-[12px] text-[var(--ip-muted)]">
              <th className="py-1 pr-3 font-semibold">{t("q3")}</th>
              <th className="py-1 pr-3 font-semibold" colSpan={2}>{t("f1Col")}</th>
              {hasPR && <th className="py-1 pr-3 font-semibold text-right">{t("precisionCol")}</th>}
              {hasPR && <th className="py-1 pr-3 font-semibold text-right">{t("recallCol")}</th>}
              <th className="py-1 font-semibold text-right">{t("samples")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const low = r.f1 !== null && r.f1 < LOW_F1;
              return (
                <tr key={r.key} className="border-t border-[var(--ip-line)]">
                  <td className="py-1.5 pr-3">{classLabel(classes, r.key, lang)}</td>
                  <td className="py-1.5 pr-2 text-right font-semibold w-12">{r.f1 === null ? "–" : r.f1.toFixed(2)}</td>
                  <td className="py-1.5 pr-3 w-[28%]">
                    <span className="flex items-center gap-2">
                      <span className="flex-1 h-1.5 rounded-full bg-[var(--ip-press)] overflow-hidden" aria-hidden>
                        <span className="block h-full rounded-full" style={{ width: `${(r.f1 ?? 0) * 100}%`, background: low ? "#b45309" : "#257de0" }} />
                      </span>
                      {low && <span className="text-[12px] font-semibold text-[var(--ip-warn-ink)] whitespace-nowrap">{t("lowF1")}</span>}
                    </span>
                  </td>
                  {hasPR && <td className="py-1.5 pr-3 text-right">{pct(r.precision)}</td>}
                  {hasPR && <td className="py-1.5 pr-3 text-right">{pct(r.recall)}</td>}
                  <td className="py-1.5 text-right text-[var(--ip-muted)]">{r.n === null ? "–" : r.n.toLocaleString("en-US")}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Confusions({ block }: { block: TestBlock }) {
  const { t, lang } = useIT();
  const { classes } = useInterp();
  if (!block.confusion.length) return null;
  return (
    <div className="space-y-1">
      <h3 className="text-[15px] font-bold">{t("confusions")}</h3>
      <ul className="space-y-1 text-[14px]" data-testid="acc-confusions">
        {block.confusion.slice(0, 10).map((c, i) => (
          <li key={i} className="flex gap-3">
            <span className="flex-1">{t("accConfusionRow", { t: classLabel(classes, c.truth, lang), a: classLabel(classes, c.predicted, lang) })}</span>
            <span className="text-[var(--ip-muted)] tabular-nums whitespace-nowrap">
              {c.share !== null ? t("accShareOfTruth", { p: pct(c.share), t: classLabel(classes, c.truth, lang) }) : t("times", { n: c.n ?? 0 })}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The tiered answer: share of fields per tier and how often each was right, against the acceptance bar. */
function TiersBlock({ tiers }: { tiers: Tiers }) {
  const { t } = useIT();
  const bar = pct(tiers.bar);
  const parts: { key: "trained" | "unseen"; p: TierPart | null; title: string; help: string }[] = [
    { key: "trained", p: tiers.trained, title: t("tiersTrained"), help: t("tiersTrainedHelp") },
    { key: "unseen", p: tiers.unseen, title: t("tiersUnseen"), help: t("tiersUnseenHelp") },
  ];
  const answered = (p: TierPart | null) => (p && p.unsureShare !== null ? 1 - p.unsureShare : null);
  const rows: { label: string; share: (p: TierPart | null) => number | null; right: (p: TierPart | null) => number | null }[] = [
    { label: t("tiersClassRow"), share: (p) => p?.classShare ?? null, right: (p) => p?.classCorrect ?? null },
    { label: t("tiersGroupRow"), share: (p) => p?.groupShare ?? null, right: (p) => p?.groupCorrect ?? null },
    { label: t("tiersUnsureRow"), share: (p) => p?.unsureShare ?? null, right: () => null },
  ];
  const below = parts.filter((x) => meetsBar(x.p, tiers.bar) === false);
  return (
    <div className="space-y-2" data-testid="acc-tiers">
      <h3 className="text-[15px] font-bold">{t("tiersTitle")}</h3>
      <p className="text-[14px] leading-relaxed">
        {tiers.t1 !== null && tiers.t2 !== null ? t("tiersRule", { t1: pct(tiers.t1), t2: pct(tiers.t2), bar }) : t("tiersRuleNoT", { bar })}
      </p>
      {tiers.test && <p className="text-[13px] leading-relaxed text-[var(--ip-muted)]">{tiers.test}</p>}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[34rem] text-[14px] tabular-nums" data-testid="acc-tiers-table">
          <thead>
            <tr className="text-left align-bottom">
              <th rowSpan={2} className="py-1 pr-3 text-[12px] font-semibold text-[var(--ip-muted)]">{t("tiersAnswer")}</th>
              {parts.map((x) => (
                <th key={x.key} colSpan={2} className="py-1 px-3 border-l border-[var(--ip-line)]">
                  <span className="block text-[14px] font-bold">{x.title}</span>
                  <span className="block text-[12px] font-normal text-[var(--ip-muted)]">{x.help}</span>
                </th>
              ))}
            </tr>
            <tr className="text-[12px] text-[var(--ip-muted)]">
              {parts.map((x) => (
                <Fragment key={x.key}>
                  <th key={x.key + "s"} className="py-1 px-3 border-l border-[var(--ip-line)] text-right font-semibold">{t("tiersShare")}</th>
                  <th key={x.key + "r"} className="py-1 pr-3 text-right font-semibold">{t("tiersRight")}</th>
                </Fragment>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className="border-t border-[var(--ip-line)]">
                <th scope="row" className="py-1.5 pr-3 text-left font-normal">{r.label}</th>
                {parts.map((x) => (
                  <Fragment key={x.key}>
                    <td key={x.key + "s"} className="py-1.5 px-3 border-l border-[var(--ip-line)] text-right">{pct(r.share(x.p))}</td>
                    <td key={x.key + "r"} className="py-1.5 pr-3 text-right font-semibold">{pct(r.right(x.p))}</td>
                  </Fragment>
                ))}
              </tr>
            ))}
            <tr className="border-t-2 border-[var(--ip-line-strong)] align-top">
              <th scope="row" className="py-2 pr-3 text-left font-semibold">{t("tiersAllRow")}</th>
              {parts.map((x) => {
                const ok = meetsBar(x.p, tiers.bar);
                return (
                  <Fragment key={x.key}>
                    <td key={x.key + "s"} className="py-2 px-3 border-l border-[var(--ip-line)] text-right">{pct(answered(x.p))}</td>
                    <td key={x.key + "r"} className="py-2 pr-3 text-right" data-testid={`acc-tiers-${x.key}`} data-meets={ok === null ? "" : String(ok)}>
                      <span className="block text-[16px] font-bold">{pct(x.p?.answeredCorrect ?? null)}</span>
                      {x.p?.ci && <span className="block text-[12px] text-[var(--ip-muted)] whitespace-nowrap">{t("tiersCi", { lo: pct(x.p.ci[0]), hi: pct(x.p.ci[1]) })}</span>}
                      {ok !== null && (
                        <span
                          className={cx(
                            "mt-1 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[12px] font-semibold whitespace-nowrap",
                            ok ? "bg-[var(--ip-ok-bg)] text-[var(--ip-ok-ink)] border-[var(--ip-ok-line)]" : "bg-[var(--ip-warn-bg)] text-[var(--ip-warn-ink)] border-[var(--ip-warn-line)]",
                          )}
                        >
                          {ok ? <CheckCircle2 size={13} aria-hidden /> : <AlertTriangle size={13} aria-hidden />}
                          {ok ? t("tiersPass", { bar }) : t("tiersBelow", { bar })}
                        </span>
                      )}
                    </td>
                  </Fragment>
                );
              })}
            </tr>
          </tbody>
        </table>
      </div>
      {below.map((x) => (
        <Notice key={x.key} tone="warn" testId={`acc-tiers-below-${x.key}`}>
          {t("tiersBelowNote", { p: x.title, a: pct(x.p?.answeredCorrect ?? null), bar })}
        </Notice>
      ))}
    </div>
  );
}

function Model({ title, m, testId }: { title: string; m: ModelScores | null; testId: string }) {
  const { t, lang } = useIT();
  return (
    <section className="rounded-2xl border border-[var(--ip-line)] bg-white p-4 space-y-4" data-testid={testId}>
      <div className="space-y-0.5">
        <h2 className="text-[18px] font-bold">{title}</h2>
        {m && (
          <p className="text-[13px] text-[var(--ip-muted)] space-x-3">
            {m.version && <span>{t("version", { v: m.version })}</span>}
            {m.measuredAt && <span>{t("measuredAt", { d: fmtDateOnly(m.measuredAt, lang) })}</span>}
          </p>
        )}
      </div>
      {!m ? (
        <Notice tone="info" testId={`${testId}-null`}>{t("notMeasured")}</Notice>
      ) : (
        <>
          {m.main && <Headline block={m.main} />}
          {m.unseen && (
            <div className="space-y-1.5" data-testid={`${testId}-unseen`}>
              <h3 className="flex items-center gap-2 text-[15px] font-bold"><AlertTriangle size={17} className="text-[var(--ip-warn-ink)]" aria-hidden /> {t("accUnseenTitle")}</h3>
              <p className="text-[13px] text-[var(--ip-muted)]">{t("accUnseenHelp")}</p>
              <Headline block={m.unseen} tone="unseen" />
            </div>
          )}
          {m.tiers && <TiersBlock tiers={m.tiers} />}
          {m.roadsideNote && (
            <Notice tone="warn" testId={`${testId}-roadside`}>
              <span className="font-semibold">{t("accRoadside")}</span> {m.roadsideNote}
            </Notice>
          )}
          {m.sure.length > 0 && (
            <div className="space-y-1">
              <h3 className="text-[15px] font-bold">{t("accSureTitle")}</h3>
              <ul className="space-y-1 text-[14px]" data-testid={`${testId}-sure`}>
                {m.sure.map((r) => (
                  <li key={r.threshold}>
                    {t("accSureRow", { th: pct(r.threshold), s: pct(r.share), a: outOf100(r.accuracy) ?? "–" })}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {m.main && <PerClass block={m.main} />}
          {m.main && <Confusions block={m.main} />}
          {m.tests.map((b) => (
            <div key={b.name} className="space-y-3">
              {(m.tests.length > 1 || m.main) && <h3 className="text-[15px] font-bold">{b.name}</h3>}
              <Headline block={b} />
              <PerClass block={b} />
              <Confusions block={b} />
            </div>
          ))}
          {m.note && <p className="text-[14px] leading-relaxed text-[var(--ip-muted)]"><Info size={15} className="inline -mt-0.5 mr-1" aria-hidden />{m.note}</p>}
          {!m.main && !m.tests.length && <Notice tone="info">{t("notMeasured")}</Notice>}
        </>
      )}
    </section>
  );
}

/** ความแม่น: scores of both models as measured; null means not measured, said plainly. */
export default function AccuracyTab() {
  const { t } = useIT();
  const { errText } = useInterp();
  const [doc, setDoc] = useState<ReturnType<typeof parseScores> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    setErr(null);
    api.getAccuracy().then((d) => setDoc(parseScores(d))).catch((e) => setErr(errText(e)));
  }, [errText]);
  useEffect(load, [load]);
  return (
    <div className="h-full ip-scroll overflow-y-auto">
      <div className="max-w-4xl mx-auto p-3 sm:p-5 space-y-4">
        <p className="flex items-start gap-2 text-[15px] leading-relaxed"><Info size={18} className="shrink-0 mt-1 text-[var(--ip-muted)]" aria-hidden />{t("accIntro")}</p>
        {err ? (
          <Notice tone="error" action={<button type="button" className={btn.secondary} onClick={load}>{t("retry")}</button>}>{err}</Notice>
        ) : !doc ? (
          <div className="space-y-3"><Skeleton className="h-40 rounded-2xl" /><Skeleton className="h-40 rounded-2xl" /></div>
        ) : (
          <>
            <Model title={t("modelSat")} m={doc.satellite} testId="acc-sat" />
            <Model title={t("modelGround")} m={doc.ground} testId="acc-ground" />
          </>
        )}
        <section className="rounded-2xl border border-[var(--ip-line)] bg-white p-4 space-y-1" data-testid="acc-unsure">
          <h2 className="flex items-center gap-2 text-[16px] font-bold"><CircleHelp size={18} aria-hidden /> {t("unsureTitle")}</h2>
          <p className="text-[15px] leading-relaxed">{t("unsureBody")}</p>
        </section>
      </div>
    </div>
  );
}

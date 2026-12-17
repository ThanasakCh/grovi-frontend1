import { useCallback, useEffect, useState } from "react";
import { CircleHelp, Info } from "lucide-react";
import * as api from "./api";
import { parseScores, pct, type ModelScores, type TestBlock } from "./logic/accuracy";
import { classLabel } from "./logic/classSearch";
import { useIT } from "./strings";
import { useInterp } from "./context";
import { btn, Notice, Skeleton } from "./ui";

const LOW_F1 = 0.7;

function Test({ block }: { block: TestBlock }) {
  const { t, lang } = useIT();
  const { classes } = useInterp();
  const rows = [...block.perClass].sort((a, b) => (a.f1 ?? -1) - (b.f1 ?? -1));
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          [t("accuracyLabel"), pct(block.accuracy)],
          [t("macroF1"), pct(block.macroF1)],
          [t("top3"), pct(block.top3)],
          [t("samples"), block.n === null ? "–" : block.n.toLocaleString("en-US")],
        ].map(([k, v]) => (
          <div key={k} className="rounded-xl bg-[#f6f8fa] border border-[var(--ip-line)] px-3 py-2">
            <dt className="text-[12px] font-semibold text-[var(--ip-muted)]">{k}</dt>
            <dd className="text-[18px] font-bold tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      {rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-[14px] tabular-nums" data-testid="per-class">
            <caption className="text-left text-[14px] font-bold pb-1">{t("perClass")}</caption>
            <thead>
              <tr className="text-left text-[var(--ip-muted)]">
                <th className="py-1 pr-3 font-semibold">{t("q3")}</th>
                <th className="py-1 pr-3 font-semibold text-right">{t("f1")}</th>
                <th className="py-1 pr-3 font-semibold w-[30%]" aria-hidden></th>
                <th className="py-1 pr-3 font-semibold text-right">{t("samples")}</th>
                <th className="py-1 font-semibold text-right">{t("predicted")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-t border-[var(--ip-line)]">
                  <td className="py-1.5 pr-3">{classLabel(classes, r.key, lang)}</td>
                  <td className="py-1.5 pr-3 text-right font-semibold">{r.f1 === null ? "–" : r.f1.toFixed(2)}</td>
                  <td className="py-1.5 pr-3">
                    <span className="flex items-center gap-2">
                      <span className="flex-1 h-1.5 rounded-full bg-[var(--ip-press)] overflow-hidden" aria-hidden>
                        <span className="block h-full rounded-full" style={{ width: `${(r.f1 ?? 0) * 100}%`, background: r.f1 !== null && r.f1 < LOW_F1 ? "#b45309" : "#257de0" }} />
                      </span>
                      {r.f1 !== null && r.f1 < LOW_F1 && <span className="text-[12px] font-semibold text-[var(--ip-warn-ink)] whitespace-nowrap">{t("lowF1")}</span>}
                    </span>
                  </td>
                  <td className="py-1.5 pr-3 text-right text-[var(--ip-muted)]">{r.n ?? "–"}</td>
                  <td className="py-1.5 text-right text-[var(--ip-muted)]">{r.predicted ?? "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {block.confusion.length > 0 && (
        <div>
          <h4 className="text-[14px] font-bold mb-1">{t("confusions")}</h4>
          <ul className="space-y-1 text-[14px]">
            {block.confusion.slice(0, 10).map((c, i) => (
              <li key={i} className="flex gap-2">
                <span className="flex-1">{t("confusionRow", { t: classLabel(classes, c.truth, lang), a: classLabel(classes, c.predicted, lang) })}</span>
                <span className="text-[var(--ip-muted)]">{t("times", { n: c.n })}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function Model({ title, m, testId }: { title: string; m: ModelScores | null; testId: string }) {
  const { t } = useIT();
  return (
    <section className="rounded-2xl border border-[var(--ip-line)] bg-white p-4 space-y-3" data-testid={testId}>
      <h2 className="text-[17px] font-bold">{title}</h2>
      {!m ? (
        <Notice tone="info" testId={`${testId}-null`}>{t("notMeasured")}</Notice>
      ) : (
        <>
          <p className="text-[13px] text-[var(--ip-muted)] space-x-3">
            {m.version && <span>{t("version", { v: m.version })}</span>}
            {m.measuredAt && <span>{t("measuredAt", { d: m.measuredAt })}</span>}
            {m.unsureThreshold !== null && <span>{t("unsureThreshold", { t: m.unsureThreshold })}</span>}
          </p>
          {m.note && <p className="text-[14px]">{m.note}</p>}
          {m.tests.length === 0 ? <Notice tone="info">{t("notMeasured")}</Notice> : m.tests.map((b) => (
            <div key={b.name} className="space-y-2">
              {m.tests.length > 1 && <h3 className="text-[15px] font-bold">{b.name}</h3>}
              <Test block={b} />
            </div>
          ))}
        </>
      )}
    </section>
  );
}

/** ความแม่น: scores of both models as the engine measured them; null means not measured, said plainly. */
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
            <Model title={t("modelGround")} m={doc.ground} testId="acc-ground" />
            <Model title={t("modelSat")} m={doc.satellite} testId="acc-sat" />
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

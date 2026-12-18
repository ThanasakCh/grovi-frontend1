import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Flame, Loader2, XCircle } from "lucide-react";
import * as api from "./api";
import type { PracticeAnswer, PracticeList, PracticeStats } from "./types";
import CropPicker from "./CropPicker";
import { classLabel } from "./logic/classSearch";
import { pctText, useIT } from "./strings";
import { useInterp } from "./context";
import { btn, cx, Notice, Skeleton, useMedia } from "./ui";

const BEST = "ip-practice-best";

/** Practice: images with a known answer. Answer first, then the key and why; score, streak and confusions. */
export default function PracticeTab() {
  const { t, lang } = useIT();
  const { classes, errText } = useInterp();
  const desktop = useMedia("(min-width: 1024px)");
  const [data, setData] = useState<PracticeList | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pos, setPos] = useState(0);
  const [img, setImg] = useState<string | null>(null);
  const [imgErr, setImgErr] = useState(false);
  const [result, setResult] = useState<PracticeAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [stats, setStats] = useState<PracticeStats | null>(null);
  const [streak, setStreak] = useState(0);
  const [best, setBest] = useState(() => Number(localStorage.getItem(BEST) ?? 0) || 0);

  const load = useCallback(() => {
    setErr(null);
    api.getPractice().then((d) => {
      setData(d);
      setStats(d.stats);
      // Start at a random image so repeated visits do not always begin with the same one.
      setPos(d.items.length ? Math.floor(Math.random() * d.items.length) : 0);
    }).catch((e) => setErr(errText(e)));
  }, [errText]);
  useEffect(load, [load]);

  const cur = data?.items[pos] ?? null;
  useEffect(() => {
    let url: string | null = null;
    let alive = true;
    setImg(null);
    setImgErr(false);
    if (!cur) return;
    api.practiceImage(cur.n).then((b) => {
      if (!alive) return;
      url = URL.createObjectURL(b);
      setImg(url);
    }).catch(() => alive && setImgErr(true));
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [cur]);

  const answer = async (key: string) => {
    if (!cur || result) return;
    setBusy(true);
    try {
      const r = await api.answerPractice(cur.n, key);
      setResult(r);
      setStats(r.stats);
      const s = r.correct ? streak + 1 : 0;
      setStreak(s);
      if (s > best) {
        setBest(s);
        try {
          localStorage.setItem(BEST, String(s));
        } catch {
          // not kept
        }
      }
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const next = useCallback(() => {
    if (!data?.items.length) return;
    setResult(null);
    setPos((p) => (p + 1) % data.items.length);
  }, [data]);
  useEffect(() => {
    if (!result) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        next();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [result, next]);

  if (err) return <div className="p-4 max-w-2xl"><Notice tone="error" action={<button type="button" className={btn.secondary} onClick={load}>{t("retry")}</button>}>{err}</Notice></div>;
  if (!data || !classes)
    return (
      <div className="p-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Skeleton className="h-[50vh] rounded-2xl" />
        <Skeleton className="h-[50vh] rounded-2xl" />
      </div>
    );
  if (!data.items.length) return <div className="p-6"><p className="text-[15px] text-[var(--ip-muted)]" data-testid="practice-empty">{t("practiceEmpty")}</p></div>;

  const byClass = Object.entries(stats?.by_class ?? {}).sort((a, b) => b[1].answered - a[1].answered);
  const scoreBlock = (
    <section className="rounded-2xl border border-[var(--ip-line)] bg-white p-3 space-y-3" aria-label={t("score")} data-testid="practice-stats">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <div className="text-[13px] font-semibold text-[var(--ip-muted)]">{t("score")}</div>
          <div className="text-[22px] font-bold tabular-nums leading-tight" data-testid="practice-score">{pctText(stats?.accuracy)}</div>
          <div className="text-[13px] text-[var(--ip-muted)]">{t("scoreLine", { c: stats?.correct ?? 0, a: stats?.answered ?? 0 })}</div>
        </div>
        <div>
          <div className="text-[13px] font-semibold text-[var(--ip-muted)]">{t("streak")}</div>
          <div className="text-[22px] font-bold tabular-nums leading-tight flex items-center gap-1" data-testid="practice-streak">
            <Flame size={20} className={cx(streak ? "text-[#c2410c]" : "text-[var(--ip-faint)]")} aria-hidden />{streak}
          </div>
          <div className="text-[13px] text-[var(--ip-muted)]">{t("bestStreak", { n: best })}</div>
        </div>
      </div>
      {!stats?.answered ? (
        <p className="text-[14px] text-[var(--ip-muted)]">{t("noStatsYet")}</p>
      ) : (
        <>
          <div>
            <h3 className="text-[14px] font-bold mb-1">{t("byCrop")}</h3>
            <table className="w-full text-[14px] tabular-nums">
              <tbody>
                {byClass.map(([k, v]) => (
                  <tr key={k} className="border-t border-[var(--ip-line)]">
                    <td className="py-1 pr-2">{classLabel(classes, k, lang)}</td>
                    <td className="py-1 pr-2 text-right text-[var(--ip-muted)]">{v.correct}/{v.answered}</td>
                    <td className="py-1 w-24">
                      <span className="block h-1.5 rounded-full bg-[var(--ip-press)] overflow-hidden" aria-hidden>
                        <span className="block h-full bg-[var(--ip-primary)]" style={{ width: `${v.answered ? (v.correct / v.answered) * 100 : 0}%` }} />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {stats.confusion.length > 0 && (
            <div>
              <h3 className="text-[14px] font-bold mb-1">{t("confusions")}</h3>
              <ul className="space-y-1 text-[14px]" data-testid="practice-confusions">
                {stats.confusion.slice(0, 8).map((c, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="flex-1">{t("confusionRow", { t: classLabel(classes, c.truth, lang), a: classLabel(classes, c.answer, lang) })}</span>
                    <span className="tabular-nums text-[var(--ip-muted)]">{t("times", { n: c.count })}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );

  return (
    <div className={cx("h-full", desktop ? "grid grid-cols-[minmax(0,1fr)_400px]" : "ip-scroll overflow-y-auto")}>
      <div className={cx("p-3 sm:p-4 space-y-2", desktop && "ip-scroll overflow-y-auto")}>
        <p className="text-[14px] text-[var(--ip-muted)]">{t("practiceNote")}</p>
        <div className={cx("ip-stage rounded-2xl overflow-hidden flex items-center justify-center", desktop ? "h-[min(70vh,720px)]" : "h-[42vh]")} data-testid="practice-image">
          {img ? <img src={img} alt="" className="max-w-full max-h-full object-contain" /> : imgErr ? <p className="text-white/80 text-[14px] px-6 text-center">{t("photoLoadFailed")}</p> : <div className="w-2/3 h-2/3 rounded-xl bg-white/5 animate-pulse" aria-hidden />}
        </div>
        {cur && (cur.attribution || cur.license) && (
          <p className="text-[13px] text-[var(--ip-muted)]" data-testid="practice-credit">
            {t("imageCredit", { a: cur.attribution ?? "–", l: cur.license ?? "–" })}
            {cur.source_url && /^https:\/\//.test(cur.source_url) && (
              <>
                {" · "}
                <a href={cur.source_url} target="_blank" rel="noreferrer noopener" className="underline text-[var(--ip-focus)]">{t("imageSource")}</a>
              </>
            )}
          </p>
        )}
        {!desktop && result && <div className="pt-1">{scoreBlock}</div>}
      </div>
      <aside className={cx("p-3 sm:p-4 space-y-3", desktop && "ip-scroll overflow-y-auto border-l border-[var(--ip-line)] bg-[#f7f9fa]")}>
        {!result ? (
          <section className="space-y-2" aria-label={t("answerThis")}>
            <h2 className="text-[16px] font-bold flex items-center gap-2">{t("q3")} {busy && <Loader2 size={16} className="animate-spin" aria-hidden />}</h2>
            <CropPicker classes={classes} value={null} onPick={answer} autoFocus={desktop} testId="practice-picker" maxHeight={desktop ? "max-h-[55vh]" : "max-h-[46vh]"} />
          </section>
        ) : (
          <section className={cx("rounded-2xl border p-3 space-y-2", result.correct ? "border-[var(--ip-ok-line)] bg-[var(--ip-ok-bg)]" : "border-[var(--ip-warn-line)] bg-[var(--ip-warn-bg)]")} aria-live="polite" data-testid="practice-result" data-correct={result.correct}>
            <p className="flex items-center gap-2 text-[18px] font-bold">
              {result.correct ? <CheckCircle2 size={22} className="text-[var(--ip-ok-ink)]" aria-hidden /> : <XCircle size={22} className="text-[var(--ip-warn-ink)]" aria-hidden />}
              {result.correct ? t("correct") : t("wrong")}
            </p>
            <p className="text-[15px]">{t("truthIs", { c: classLabel(classes, result.truth, lang) })}</p>
            {!result.correct && <p className="text-[14px] text-[var(--ip-muted)]">{t("yourAnswer", { c: classLabel(classes, result.answer, lang) })}</p>}
            {result.why_th && <p className="text-[15px] leading-relaxed">{result.why_th}</p>}
            <button type="button" className={cx(btn.primary, "w-full min-h-12")} onClick={next} data-testid="practice-next">
              {t("nextPractice")} {desktop && <kbd className="ml-1 rounded bg-white/20 px-1.5 text-[12px] font-sans">Enter</kbd>}
            </button>
          </section>
        )}
        {(desktop || !result) && scoreBlock}
      </aside>
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import { usePendingCount, type PendingScope } from "../pending";
import { useT } from "../strings";
import { cx, Spinner } from "./ui";

/** Show only after this much continuous pending work (quick loads never flash the indicator). */
const SHOW_AFTER_MS = 200;
/** Once shown, stay at least this long (no blink when the work ends just after it appeared). */
const MIN_VISIBLE_MS = 300;

/**
 * True while the page has work pending in `scopes`, with the delays above applied.
 * Placed once per page; the bar, the header pill and `aria-busy` all read the same value.
 */
export function usePageBusy(scopes: readonly PendingScope[]): boolean {
  const pending = usePendingCount(scopes) > 0;
  const [shown, setShown] = useState(false);
  const shownAt = useRef(0);
  useEffect(() => {
    if (pending && !shown) {
      const timer = window.setTimeout(() => {
        shownAt.current = performance.now();
        setShown(true);
      }, SHOW_AFTER_MS);
      return () => window.clearTimeout(timer);
    }
    if (!pending && shown) {
      const left = MIN_VISIBLE_MS - (performance.now() - shownAt.current);
      const timer = window.setTimeout(() => setShown(false), Math.max(0, left));
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [pending, shown]);
  return shown;
}

/**
 * 3 px indeterminate bar along the top edge of the content area (`className` places it). Absolutely positioned and click-through,
 * so it never moves or blocks anything; under reduced motion it is a static bar.
 */
export function PageProgressBar({ busy, className = "top-0 inset-x-0" }: { busy: boolean; className?: string }) {
  const { t } = useT();
  if (!busy) return null;
  return (
    <div
      role="progressbar"
      aria-label={t("pageLoading")}
      aria-valuetext={t("loading")}
      data-testid="page-progress"
      className={cx("pw-progress absolute h-[3px] z-40 pointer-events-none overflow-hidden print:hidden", className)}
    >
      <div className="pw-progress-bar h-full" />
    </div>
  );
}

/**
 * The same state as a small pill in the header's second line (it sits inside a fixed-height, truncating line,
 * so it cannot push anything around). Hidden from screen readers: the progress bar already announces it.
 */
export function PageProgressPill({ busy }: { busy: boolean }) {
  const { t } = useT();
  if (!busy) return null;
  // The leading space keeps the pill's word apart from the subtitle in copied text and innerText ("files Loading…").
  return (
    <>
      {" "}
      <span
        aria-hidden
        data-testid="page-progress-pill"
        className="ml-0.5 inline-flex items-center gap-1 rounded-full bg-emerald-50 text-emerald-800 font-semibold px-1.5 align-top"
      >
        <Spinner size={11} className="motion-reduce:animate-none" />
        {t("loading")}
      </span>
    </>
  );
}

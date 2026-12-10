import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useT } from "../strings";
import { btn, cx } from "./ui";

/**
 * "ก่อนหน้า / ถัดไป" and "หน้า x / y · <count>" under a short list (members card, overview project table).
 * 44 px buttons, disabled at the ends; the counter is announced when the page changes. The caller hides it
 * when everything fits on one page.
 */
export function Pager({ page, pages, countText, onPage, label, prevAria, nextAria, testId }: {
  page: number;
  pages: number;
  /** e.g. "สมาชิก 8 คน" / "22 โครงการ" */
  countText: string;
  onPage: (page: number) => void;
  /** Accessible name of the navigation, e.g. "หน้ารายชื่อสมาชิก". */
  label: string;
  prevAria: string;
  nextAria: string;
  testId: string;
}) {
  const { t } = useT();
  return (
    <nav className="flex flex-wrap items-center gap-2" aria-label={label} data-testid={`${testId}-pager`}>
      <button
        type="button"
        className={cx(btn.secondary, "min-h-11 px-3")}
        onClick={() => onPage(page - 1)}
        disabled={page <= 1}
        aria-label={prevAria}
        data-testid={`${testId}-prev`}
      >
        <ChevronLeft size={18} aria-hidden /> {t("pagerPrev")}
      </button>
      <button
        type="button"
        className={cx(btn.secondary, "min-h-11 px-3")}
        onClick={() => onPage(page + 1)}
        disabled={page >= pages}
        aria-label={nextAria}
        data-testid={`${testId}-next`}
      >
        {t("pagerNext")} <ChevronRight size={18} aria-hidden />
      </button>
      <span className="ml-auto text-sm text-slate-600 tabular-nums" aria-live="polite" data-testid={`${testId}-page`}>
        {t("pagerPageOf", { page, pages, count: countText })}
      </span>
    </nav>
  );
}

/**
 * One page of `items` (`per` a page), clamped when the list shrinks; back to page 1 when `resetKey` changes.
 * `pager` is true when the list needs more than one page.
 */
export function usePaged<T>(items: readonly T[], per: number, resetKey?: unknown) {
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [resetKey]);
  const pages = Math.max(1, Math.ceil(items.length / per));
  const current = Math.min(page, pages);
  return { page: current, pages, setPage, shown: items.slice((current - 1) * per, current * per), pager: items.length > per };
}

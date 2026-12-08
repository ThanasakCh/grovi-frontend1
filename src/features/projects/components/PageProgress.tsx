import { useEffect, useRef, useState } from "react";
import { usePendingSnapshot, type PendingScope } from "../pending";
import { useT } from "../strings";
import { cx } from "./ui";
import { Keep } from "./ThaiKeep";

/** Show only after this much continuous pending work (quick loads never flash the indicator). */
const SHOW_AFTER_MS = 200;
/** Once shown, stay at least this long (no blink when the work ends just after it appeared). */
const MIN_VISIBLE_MS = 300;
/** Labels named in one line before "n more". */
const MAX_NAMED = 2;

export interface PageLoad {
  /** The indicator is on (200 ms show delay and 300 ms minimum applied). */
  shown: boolean;
  /** Units still pending. */
  pending: number;
  /** Units finished / started since this busy period began. */
  done: number;
  total: number;
  /** Labels of the pending units, each once. */
  labels: string[];
  /** Pending units without a label. */
  unlabeled: number;
}

/**
 * What the page in `scopes` is loading, with the delays above applied. A busy period starts when the first unit
 * starts and ends when nothing is pending and the indicator has gone; "3 of 7" counts the units of one period.
 */
export function usePageLoad(scopes: readonly PendingScope[]): PageLoad {
  const snap = usePendingSnapshot(scopes);
  const pending = snap.pending > 0;
  const base = useRef<number | null>(null);
  // Units that started before this period are all finished: the period's own are counted from here.
  if (pending && base.current === null) base.current = snap.started - snap.pending;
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
    if (!pending && !shown) base.current = null;
    return undefined;
  }, [pending, shown]);
  const b = base.current ?? snap.started;
  // While the indicator stays up for its minimum time after the work ended, it keeps naming what just loaded
  // (not a bare "loading…" or "10 of 10" for the last 300 ms).
  const last = useRef<{ labels: string[]; unlabeled: number }>({ labels: [], unlabeled: 0 });
  if (pending) last.current = { labels: snap.labels, unlabeled: snap.unlabeled };
  else if (!shown) last.current = { labels: [], unlabeled: 0 };
  const named = pending ? snap : last.current;
  return { shown, pending: snap.pending, done: snap.finished - b, total: snap.started - b, labels: named.labels, unlabeled: named.unlabeled };
}

/** True while the page has work pending in `scopes`, with the same delays (kept for callers that need only that). */
export function usePageBusy(scopes: readonly PendingScope[]): boolean {
  return usePageLoad(scopes).shown;
}

/** "ภูมิประเทศ 3 มิติ · ชั้นข้อมูล · อีก 2 รายการ" (names of what is loading), or "" when nothing is named. */
function useNames() {
  const { t } = useT();
  return (labels: string[]) => {
    const named = labels.slice(0, MAX_NAMED);
    if (labels.length > MAX_NAMED) named.push(t("loadingMore", { n: labels.length - MAX_NAMED }));
    return named.join(" · ");
  };
}

function Spin({ size }: { size: number }) {
  return <span className="pw-ld-spin inline-block" style={{ width: size, height: size }} aria-hidden />;
}

/**
 * First load of the map: a light scrim over the map area with a centred card (title, what is loading and how
 * far, determinate bar). Click-through: the map can be used while it fills in. `className` places it.
 */
export function PageLoadingCard({ load, title, className }: { load: PageLoad; title: string; className?: string }) {
  const { t } = useT();
  const names = useNames();
  if (!load.shown) return null;
  const done = Math.min(load.done, load.total);
  const pct = load.total > 0 ? Math.round((done / load.total) * 100) : 0;
  const line = [names(load.labels), t("loadingProgress", { done, total: load.total })].filter(Boolean).join(" · ");
  return (
    <div className={cx("pw-ld-scrim absolute z-30 flex items-center justify-center pointer-events-none print:hidden", className)} aria-hidden data-testid="page-loading-card">
      <div className="pw-ld-card flex flex-col items-center gap-3 text-center">
        <Spin size={44} />
        <div className="text-lg font-semibold leading-snug text-slate-900">{title}</div>
        <div className="text-sm leading-relaxed text-slate-600 break-words" data-testid="page-loading-line"><Keep text={line} /></div>
        <div className="pw-ld-bar w-full" data-testid="page-loading-bar" data-done={done} data-total={load.total}>
          <i style={{ width: `${pct}%` }} />
        </div>
      </div>
    </div>
  );
}

/** First load of any other page: a status row at the top of the content (spinner, title, what is loading). */
export function PageStatusRow({ load, title, className }: { load: PageLoad; title: string; className?: string }) {
  const { t } = useT();
  const names = useNames();
  if (!load.shown) return null;
  const line = names(load.labels) || t("loadingProgress", { done: Math.min(load.done, load.total), total: load.total });
  return (
    <div className={cx("print:hidden", className)} aria-hidden data-testid="page-loading-row">
      <div className="pw-ld-row flex items-center gap-3.5">
        <Spin size={36} />
        <div className="min-w-0">
          <div className="text-lg font-semibold leading-snug text-slate-900">{title}</div>
          <div className="text-sm leading-relaxed text-slate-600 break-words" data-testid="page-loading-line"><Keep text={line} /></div>
        </div>
      </div>
    </div>
  );
}

/**
 * Later loads on a page that is already showing (a layer switched on, 3D, a basemap): a dark pill floating at
 * the top centre of the content area, "กำลังโหลด <name>" or "กำลังโหลด 3 รายการ". It counts the things loading,
 * not requests: several downloads under one name (the four layers of one dashboard card) read as that name.
 * `className` places it; it is never wider than the content minus 64 px on each side, so the map's right-hand
 * buttons stay clear.
 */
export function PageLoadingPill({ load, className }: { load: PageLoad; className?: string }) {
  const { t } = useT();
  if (!load.shown) return null;
  // Each label once, each unnamed unit on its own (they may be different things).
  const things = load.labels.length + load.unlabeled;
  const text =
    things > 1 ? t("loadingMany", { n: things }) : load.labels[0] ? t("loadingOne", { name: load.labels[0] }) : t("loading");
  return (
    <div className={cx("absolute z-30 flex justify-center pointer-events-none print:hidden", className)} aria-hidden>
      <div className="pw-ld-pill flex items-center gap-2.5 min-w-0 max-w-[calc(100%-128px)]" data-testid="page-loading-pill">
        <Spin size={20} />
        <span className="truncate">{text}</span>
      </div>
    </div>
  );
}

/**
 * Grey placeholder blocks where a page's content will appear (static; shown only if the wait passes 200 ms).
 * "dashboard": four tiles and two cards; "list": rows.
 */
export function PlaceholderBlocks({ variant = "list", rows = 4, className }: { variant?: "dashboard" | "list"; rows?: number; className?: string }) {
  if (variant === "dashboard") {
    return (
      <div className={cx("flex flex-col gap-3.5", className)} aria-hidden data-testid="page-placeholders">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[0, 1, 2, 3].map((i) => <div key={i} className="pw-ld-sk h-24" />)}
        </div>
        <div className="pw-ld-sk h-36" />
        <div className="pw-ld-sk h-56" />
      </div>
    );
  }
  return (
    <div className={cx("flex flex-col gap-2.5", className)} aria-hidden data-testid="page-placeholders">
      {Array.from({ length: rows }, (_, i) => <div key={i} className="pw-ld-sk h-20" />)}
    </div>
  );
}

/**
 * The one screen-reader status for page loading: says "loading <page>" when the indicator appears and
 * "<page> loaded" when it goes, once each (not on every count change).
 */
export function LoadingAnnouncer({ shown, page }: { shown: boolean; page: string }) {
  const { t } = useT();
  const [msg, setMsg] = useState("");
  const was = useRef(false);
  useEffect(() => {
    if (shown && !was.current) setMsg(t("loadingPage", { page }));
    else if (!shown && was.current) setMsg(t("loadedPage", { page }));
    was.current = shown;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);
  return (
    <div className="sr-only" role="status" aria-live="polite" data-testid="page-loading-status">
      {msg}
    </div>
  );
}

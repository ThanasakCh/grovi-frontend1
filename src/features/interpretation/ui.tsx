import { useEffect, useRef, useState, type ReactNode } from "react";
import clsx from "clsx";
import { X } from "lucide-react";
import { useIT } from "./strings";
import AppSelect, { type AppSelectOption } from "../../components/ui/AppSelect";

export const cx = clsx;

// One button family for the page. 44 px targets; primary actions 48 px on touch.
const base =
  "inline-flex items-center justify-center gap-2 min-h-11 px-4 rounded-xl text-[15px] font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[var(--ip-focus)] disabled:pointer-events-none disabled:!bg-[var(--ip-press)] disabled:!text-[var(--ip-muted)] disabled:!border-transparent disabled:shadow-none select-none";
export const btn = {
  primary: cx(base, "bg-[var(--ip-primary)] text-white hover:bg-[var(--ip-primary-hover)] active:bg-[var(--ip-primary-press)] shadow-[0_1px_2px_rgba(15,30,45,0.18)]"),
  secondary: cx(base, "bg-white text-[var(--ip-ink)] border border-[var(--ip-line-strong)] hover:bg-[var(--ip-hover)] active:bg-[var(--ip-press)]"),
  ghost: cx(base, "text-[var(--ip-ink)] hover:bg-[var(--ip-hover)] active:bg-[var(--ip-press)]"),
  danger: cx(base, "bg-white text-[var(--ip-danger)] border border-[var(--ip-danger-line)] hover:bg-[var(--ip-danger-bg)]"),
  ai: cx(base, "bg-[var(--ip-ai)] text-white hover:bg-[var(--ip-ai-hover)]"),
  icon: "inline-flex items-center justify-center w-11 h-11 rounded-xl text-[var(--ip-ink)] hover:bg-[var(--ip-hover)] active:bg-[var(--ip-press)] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)] disabled:opacity-40 disabled:pointer-events-none",
};

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("ip-skeleton rounded-lg", className)} aria-hidden />;
}

/** A labelled field wrapper (label always visible). */
export function Field({ label, htmlFor, children, hint }: { label: string; htmlFor: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-sm font-semibold text-[var(--ip-ink)]">
        {label}
      </label>
      {children}
      {hint && <div className="text-[13px] leading-relaxed text-[var(--ip-muted)]">{hint}</div>}
    </div>
  );
}

export const inputCls =
  "w-full min-h-11 rounded-xl border border-[var(--ip-line-strong)] bg-white px-3 text-base text-[var(--ip-ink)] placeholder:text-[var(--ip-faint)] focus:outline-none focus:border-[var(--ip-primary)] focus:ring-2 focus:ring-[var(--ip-primary)]/25";

/** Modal dialog: focus trap-lite (first focusable), Escape closes, backdrop click closes. */
export function Dialog({
  title,
  onClose,
  children,
  footer,
  wide,
  testId,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  testId?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { t } = useIT();
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current?.querySelector<HTMLElement>("input,textarea,select,button:not([data-close])");
    el?.focus();
    const onKey = (e: KeyboardEvent) => {
      // An open dropdown (AppSelect) closes itself first.
      if (e.key === "Escape" && document.querySelector("[data-app-popup]")) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      prev?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-[rgba(11,19,38,0.45)] p-0 sm:p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid={testId}
        className={cx(
          "w-full bg-white shadow-[0_18px_48px_rgba(11,19,38,0.28)] flex flex-col max-h-[92dvh] rounded-t-2xl sm:rounded-2xl overscroll-contain",
          wide ? "sm:max-w-3xl" : "sm:max-w-lg",
        )}
      >
        <div className="flex items-center gap-2 px-5 pt-4 pb-2">
          <h2 className="flex-1 text-lg font-bold text-[var(--ip-ink)] text-balance">{title}</h2>
          <button type="button" data-close className={btn.icon} onClick={onClose} aria-label={t("close")}>
            <X size={20} aria-hidden />
          </button>
        </div>
        <div className="px-5 pb-4 overflow-y-auto">{children}</div>
        {footer && <div className="px-5 py-3 border-t border-[var(--ip-line)] flex flex-wrap justify-end gap-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</div>}
      </div>
    </div>
  );
}

export interface Toast {
  id: number;
  text: string;
  tone: "ok" | "error" | "info";
}

/** Toast list state: push a message, it leaves after a few seconds. */
export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = (text: string, tone: Toast["tone"] = "ok") => {
    const id = Date.now() + Math.random();
    // the same message again replaces the one on screen (a split showed two stacked "บันทึกแล้ว")
    setToasts((t) => [...t.filter((x) => x.text !== text || x.tone !== tone).slice(-2), { id, text, tone }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === "error" ? 7000 : 3500);
  };
  return { toasts, push, dismiss: (id: number) => setToasts((t) => t.filter((x) => x.id !== id)) };
}

export function Toasts({ toasts, dismiss }: { toasts: Toast[]; dismiss: (id: number) => void }) {
  const { t: tr } = useIT();
  return (
    <div aria-live="polite" className="fixed z-[90] bottom-[calc(5.5rem+env(safe-area-inset-bottom))] md:bottom-6 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 w-[min(92vw,30rem)] pointer-events-none">
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.tone === "error" ? "alert" : "status"}
          className={cx(
            "pointer-events-auto w-full flex items-start gap-2 rounded-xl px-4 py-3 text-[15px] leading-snug shadow-[0_8px_24px_rgba(11,19,38,0.25)]",
            t.tone === "error" ? "bg-[var(--ip-danger)] text-white" : "bg-[var(--ip-shell)] text-white",
          )}
        >
          <span className="flex-1">{t.text}</span>
          <button type="button" className="-m-1 p-1 rounded-md opacity-80 hover:opacity-100" onClick={() => dismiss(t.id)} aria-label={tr("close")}>
            <X size={16} aria-hidden />
          </button>
        </div>
      ))}
    </div>
  );
}

/** A small inline message with an optional action (errors, offline, notes). */
export function Notice({ tone, children, action, testId }: { tone: "info" | "warn" | "error" | "ok"; children: ReactNode; action?: ReactNode; testId?: string }) {
  const tones = {
    info: "bg-[var(--ip-info-bg)] border-[var(--ip-info-line)] text-[var(--ip-info-ink)]",
    warn: "bg-[var(--ip-warn-bg)] border-[var(--ip-warn-line)] text-[var(--ip-warn-ink)]",
    error: "bg-[var(--ip-danger-bg)] border-[var(--ip-danger-line)] text-[var(--ip-danger)]",
    ok: "bg-[var(--ip-ok-bg)] border-[var(--ip-ok-line)] text-[var(--ip-ok-ink)]",
  };
  return (
    <div role={tone === "error" ? "alert" : undefined} data-testid={testId} className={cx("flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-3.5 py-2.5 text-[14px] leading-relaxed", tones[tone])}>
      <div className="flex-1 min-w-[12rem]">{children}</div>
      {action}
    </div>
  );
}

/** Segmented choice (radio group) used for filters and small switches. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  size = "md",
  fill,
}: {
  value: T;
  /** `sub`: a second, smaller line (for example the months); `disabled` options stay visible with `title` as the reason. */
  options: { value: T; label: string; badge?: number; sub?: string; disabled?: boolean; title?: string; testId?: string }[];
  onChange: (v: T) => void;
  label: string;
  size?: "sm" | "md";
  /** Stretch over the full width, equal parts. */
  fill?: boolean;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cx("rounded-xl bg-[var(--ip-press)] p-1 gap-1 max-w-full", fill ? "grid w-full" : "inline-flex overflow-x-auto")}
      style={fill ? { gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` } : undefined}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          disabled={o.disabled}
          title={o.title}
          data-testid={o.testId}
          onClick={() => onChange(o.value)}
          className={cx(
            "shrink-0 inline-flex items-center justify-center gap-1.5 rounded-lg font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)]",
            o.sub && "flex-col gap-0 py-1 leading-tight",
            size === "sm" ? (fill ? "min-h-9 px-0.5 text-[12px] whitespace-nowrap" : "min-h-9 px-2 text-[13px]") : fill ? "min-h-10 px-1.5 text-[14px] whitespace-nowrap" : "min-h-10 px-3 text-[14px]",
            o.disabled
              ? "text-[var(--ip-faint)] cursor-not-allowed"
              : value === o.value
                ? "bg-white text-[var(--ip-ink)] shadow-[0_1px_2px_rgba(15,30,45,0.15)]"
                : "text-[var(--ip-muted)] hover:text-[var(--ip-ink)]",
          )}
        >
          <span>{o.label}</span>
          {o.sub && <span className="text-[12px] font-normal">{o.sub}</span>}
          {o.badge !== undefined && <span className="tabular-nums text-[12px] text-[var(--ip-muted)]">{o.badge}</span>}
        </button>
      ))}
    </div>
  );
}

export function useMedia(query: string): boolean {
  const [m, setM] = useState(() => (typeof window !== "undefined" ? window.matchMedia(query).matches : false));
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setM(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return m;
}

/** Save a blob as a file. */
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Years offered for satellite work (CE values; the API and the engine use CE). */
export const WORK_YEARS = (() => {
  const now = new Date().getFullYear();
  return Array.from({ length: 9 }, (_, i) => now - 1 - i);
})();

/** The app's dropdown (AppSelect) for a year: Buddhist era first in both languages. */
export function YearSelect({
  value,
  onChange,
  allowEmpty,
  id,
  label,
  testId,
  className,
}: {
  value: number | "";
  onChange: (v: number | "") => void;
  allowEmpty?: boolean;
  id?: string;
  label?: string;
  testId?: string;
  className?: string;
}) {
  const { lang } = useIT();
  const opts: AppSelectOption[] = [
    ...(allowEmpty ? [{ value: "", label: "–" }] : []),
    ...WORK_YEARS.map((y) => ({ value: String(y), label: lang === "TH" ? `พ.ศ. ${y + 543}` : `${y + 543} BE (${y})` })),
  ];
  return (
    <AppSelect
      id={id}
      tone="light"
      value={value === "" ? "" : String(value)}
      onChange={(v) => onChange(v ? Number(v) : "")}
      options={opts}
      aria-label={label}
      data-testid={testId}
      className={cx("min-w-[9.5rem]", className)}
    />
  );
}

/** Any list choice through the app's dropdown. */
export function Choice({ value, onChange, options, id, testId, label }: { value: string; onChange: (v: string) => void; options: AppSelectOption[]; id?: string; testId?: string; label?: string }) {
  return <AppSelect id={id} tone="light" value={value} onChange={onChange} options={options} aria-label={label} data-testid={testId} />;
}

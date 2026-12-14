import {
  createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, CheckCircle2, Info, Loader2, X } from "lucide-react";
import { useT } from "../strings";
import { Keep } from "./ThaiKeep";

export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

// ------------------------------------------------------------------ buttons

const btnCore =
  "inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-colors select-none " +
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 " +
  "disabled:opacity-50 disabled:cursor-not-allowed";
const btnBase = `${btnCore} focus-visible:ring-emerald-500`;

export const btn = {
  primary: `${btnBase} min-h-11 px-4 text-sm bg-emerald-600 text-white hover:bg-emerald-700 active:bg-emerald-800 shadow-sm`,
  /** The "report a problem" job (orange-700: white text 5.2:1). */
  report: `${btnCore} focus-visible:ring-orange-500 min-h-11 px-4 text-sm bg-orange-700 text-white hover:bg-orange-800 active:bg-orange-900 shadow-sm`,
  secondary: `${btnBase} min-h-11 px-4 text-sm bg-white text-slate-800 border border-slate-300 hover:bg-slate-50 active:bg-slate-100`,
  ghost: `${btnBase} min-h-11 px-3 text-sm text-slate-700 hover:bg-slate-100 active:bg-slate-200`,
  danger: `${btnBase} min-h-11 px-4 text-sm bg-white text-rose-700 border border-rose-300 hover:bg-rose-50`,
  dangerSolid: `${btnBase} min-h-11 px-4 text-sm bg-rose-600 text-white hover:bg-rose-700`,
  icon: `${btnBase} w-11 h-11 shrink-0 text-slate-700 hover:bg-slate-100 active:bg-slate-200`,
  iconBordered: `${btnBase} w-11 h-11 shrink-0 bg-white border border-slate-300 text-slate-700 hover:bg-slate-50`,
  small: `${btnBase} min-h-9 px-3 text-xs bg-white text-slate-700 border border-slate-300 hover:bg-slate-50`,
};

export const inputCls =
  "w-full min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-base sm:text-sm text-slate-900 " +
  "placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 " +
  "disabled:bg-slate-100 disabled:text-slate-500";

export const textareaCls = inputCls.replace("min-h-11", "min-h-20") + " py-2 leading-relaxed";

export const cardCls = "bg-white rounded-2xl border border-slate-200 shadow-sm";

export function Spinner({ size = 18, className = "" }: { size?: number; className?: string }) {
  return <Loader2 size={size} className={cx("animate-spin", className)} aria-hidden />;
}

export function LoadingBlock({ label }: { label?: string }) {
  const { t } = useT();
  return (
    <div className="flex items-center justify-center gap-2 py-12 text-slate-500" role="status">
      <Spinner />
      <span className="text-sm">{label ?? t("loading")}</span>
    </div>
  );
}

export function EmptyState({ icon, title, hint, action }: { icon?: ReactNode; title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center text-center gap-2 py-10 px-6">
      {icon && <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-500 flex items-center justify-center">{icon}</div>}
      <p className="font-semibold text-slate-800">{title}</p>
      {hint && <p className="text-sm text-slate-500 max-w-sm">{hint}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function ErrorBox({ message, onRetry, tone = "error" }: { message: string; onRetry?: () => void; tone?: "error" | "warn" }) {
  const { t } = useT();
  return (
    <div
      role="alert"
      className={cx(
        "rounded-xl border p-3 text-sm flex items-start gap-2",
        tone === "error" ? "bg-rose-50 border-rose-200 text-rose-900" : "bg-amber-50 border-amber-200 text-amber-900",
      )}
    >
      <AlertTriangle size={18} className="shrink-0 mt-0.5" aria-hidden />
      <div className="flex-1 min-w-0 break-words">{message}</div>
      {onRetry && (
        <button type="button" onClick={onRetry} className="shrink-0 font-semibold underline underline-offset-2 min-h-6">
          {t("retry")}
        </button>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ chips

export function Chip({
  active, onClick, children, color, disabled, className,
}: { active: boolean; onClick: () => void; children: ReactNode; color?: string; disabled?: boolean; className?: string }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        "min-h-11 px-3.5 rounded-full border text-sm font-medium inline-flex items-center gap-1.5 transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1",
        active
          ? "bg-emerald-600 border-emerald-600 text-white shadow-sm"
          : "bg-white border-slate-300 text-slate-700 hover:bg-slate-50",
        disabled && "opacity-50 cursor-not-allowed",
        className,
      )}
      style={active && color ? { backgroundColor: color, borderColor: color } : undefined}
    >
      {children}
    </button>
  );
}

export function ChipSelect<T extends string>({
  options, value, onChange, disabled, allowClear = true, label,
}: {
  options: { value: T; label: string; color?: string }[];
  value: T | undefined | null;
  onChange: (v: T | undefined) => void;
  disabled?: boolean;
  allowClear?: boolean;
  label?: string;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
      {options.map((o) => (
        <Chip
          key={o.value}
          active={value === o.value}
          disabled={disabled}
          color={o.color}
          onClick={() => onChange(value === o.value && allowClear ? undefined : o.value)}
        >
          {o.label}
        </Chip>
      ))}
    </div>
  );
}

export function ChipMulti<T extends string>({
  options, value, onChange, disabled, label,
}: {
  options: { value: T; label: string }[];
  value: T[];
  onChange: (v: T[]) => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
      {options.map((o) => {
        const on = value.includes(o.value);
        return (
          <Chip
            key={o.value}
            active={on}
            disabled={disabled}
            onClick={() => onChange(on ? value.filter((v) => v !== o.value) : [...value, o.value])}
          >
            {on && <CheckCircle2 size={15} aria-hidden />}
            {o.label}
          </Chip>
        );
      })}
    </div>
  );
}

export function Field({
  label, children, error, hint, htmlFor, optional,
}: { label: string; children: ReactNode; error?: string | null; hint?: string; htmlFor?: string; optional?: boolean }) {
  const { t } = useT();
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-sm font-semibold text-slate-800">
        {label}
        {optional && <span className="ml-1 font-normal text-slate-400 text-xs">({t("optional")})</span>}
      </label>
      {children}
      {hint && !error && <p className="text-xs text-slate-500">{hint}</p>}
      {error && (
        <p className="text-xs font-medium text-rose-700" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function ProgressBar({ value, label, tone = "emerald" }: { value: number; label?: string; tone?: "emerald" | "sky" | "amber" }) {
  const colors = { emerald: "bg-emerald-500", sky: "bg-sky-500", amber: "bg-amber-500" };
  return (
    <div
      className="h-2 w-full rounded-full bg-slate-200 overflow-hidden"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value)}
      aria-label={label}
    >
      <div className={cx("h-full rounded-full transition-[width] duration-200", colors[tone])} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

// ------------------------------------------------------------------ sheet / drawer

// Stacked overlays (sheets, confirm dialog, lightbox): one document listener; only the topmost overlay
// receives Escape and traps Tab, so Escape on a confirm dialog never also closes the sheet beneath it.
interface OverlayEntry {
  id: number;
  node: () => HTMLElement | null;
  onEscape: () => void;
  onKey?: (e: KeyboardEvent) => void;
  /** Non-modal (the page behind stays usable): Tab is not trapped, and Escape typed into a field elsewhere stays there. */
  modeless?: boolean;
}
const overlayStack: OverlayEntry[] = [];
let overlaySeq = 0;

function onOverlayKeyDown(e: KeyboardEvent) {
  const top = overlayStack[overlayStack.length - 1];
  if (!top) return;
  // An open dropdown or calendar (AppSelect / AppDatePicker, portalled outside the sheet) handles its own
  // keys: Escape closes it, not the sheet under it.
  if (document.querySelector("[data-radix-popper-content-wrapper], .react-datepicker-popper, .react-datepicker__portal")) return;
  if (top.modeless) {
    const node = top.node();
    const el = document.activeElement as HTMLElement | null;
    const inside = Boolean(node && el && node.contains(el));
    // Focus out on the page (map, layers panel): Escape in a text field belongs to that field; no Tab trap.
    if (!inside && el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
    if (e.key === "Tab") return;
  }
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    top.onEscape();
    return;
  }
  if (e.key === "Tab") {
    const node = top.node();
    const list = Array.from(
      node?.querySelectorAll<HTMLElement>(
        'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])',
      ) ?? [],
    ).filter((el) => el.offsetParent !== null);
    if (!list.length) return;
    const first = list[0];
    const last = list[list.length - 1];
    if (!node?.contains(document.activeElement)) {
      e.preventDefault();
      first.focus();
    } else if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
    return;
  }
  top.onKey?.(e);
}

/** Register an open overlay. Escape → `onEscape` only while it is the topmost one. */
export function useOverlay(
  open: boolean,
  ref: React.RefObject<HTMLElement | null>,
  onEscape: () => void,
  opts: { onKey?: (e: KeyboardEvent) => void; autoFocus?: boolean; modeless?: boolean } = {},
) {
  const escRef = useRef(onEscape);
  escRef.current = onEscape;
  const keyRef = useRef(opts.onKey);
  keyRef.current = opts.onKey;
  const autoFocus = opts.autoFocus ?? true;
  const modeless = opts.modeless ?? false;
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const entry: OverlayEntry = {
      id: ++overlaySeq,
      node: () => ref.current,
      onEscape: () => escRef.current(),
      onKey: (e) => keyRef.current?.(e),
      modeless,
    };
    overlayStack.push(entry);
    if (overlayStack.length === 1) document.addEventListener("keydown", onOverlayKeyDown, true);
    const timer = autoFocus
      ? window.setTimeout(() => {
          const node = ref.current;
          if (node && !node.contains(document.activeElement)) (node.querySelector<HTMLElement>("[data-autofocus]") ?? node).focus();
        }, 30)
      : undefined;
    return () => {
      window.clearTimeout(timer);
      const i = overlayStack.indexOf(entry);
      if (i !== -1) overlayStack.splice(i, 1);
      if (!overlayStack.length) document.removeEventListener("keydown", onOverlayKeyDown, true);
      if (previous && document.contains(previous)) previous.focus?.();
    };
  }, [open, ref, autoFocus, modeless]);
}

const useFocusTrap = (open: boolean, ref: React.RefObject<HTMLElement | null>, onClose: () => void, modeless = false) =>
  useOverlay(open, ref, onClose, { modeless });

/**
 * Bottom sheet on phones, right-hand drawer on ≥ md. Body scrolls; `footer` is sticky.
 */
export function Sheet({
  open, onClose, title, subtitle, children, footer, wide, headerExtra, onBackdrop, compact, sheetRef, drawerFrom900, accent, modeless,
}: {
  /**
   * Non-modal: no dark backdrop and the page behind stays usable (pan the map, tap another point). Focus is not
   * trapped; X and Escape still close it. Used for the point detail on the Map tab only.
   */
  modeless?: boolean;
  /** Classes for a coloured top edge (e.g. "border-t-4 border-orange-600"): marks which job a form is for. */
  accent?: string;
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  headerExtra?: ReactNode;
  /** Backdrop tap; defaults to onClose. Forms with unsaved input pass a no-op / nudge instead. */
  onBackdrop?: () => void;
  /** Phones: a shorter sheet (≈ 55 % of the screen) so the map stays visible above it. */
  compact?: boolean;
  sheetRef?: React.RefObject<HTMLDivElement | null>;
  /** Stay a bottom sheet up to 900 px (iPad portrait) and become a side drawer only above that. */
  drawerFrom900?: boolean;
}) {
  const ownRef = useRef<HTMLDivElement>(null);
  const ref = sheetRef ?? ownRef;
  const titleId = useId();
  const { t } = useT();
  useFocusTrap(open, ref, onClose, Boolean(modeless));
  if (!open) return null;
  return createPortal(
    <div
      className={cx(
        "fixed inset-0 z-[5000] flex items-end print:hidden",
        drawerFrom900 ? "min-[900px]:items-stretch min-[900px]:justify-end" : "md:items-stretch md:justify-end",
        // Taps outside the panel reach the page underneath.
        modeless && "pointer-events-none",
      )}
      data-modeless={modeless ? "" : undefined}
    >
      {!modeless && (
        <div
          className={cx(
            "absolute inset-0 animate-in fade-in duration-150",
            !compact ? "bg-slate-900/50" : drawerFrom900 ? "bg-slate-900/25 min-[900px]:bg-slate-900/50" : "bg-slate-900/25 md:bg-slate-900/50",
          )}
          onClick={onBackdrop ?? onClose}
          aria-hidden
        />
      )}
      <div
        ref={ref}
        role="dialog"
        aria-modal={modeless ? "false" : "true"}
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cx(
          "relative bg-white w-full flex flex-col outline-none shadow-2xl",
          // No backdrop to set it apart from a bright map: a hairline edge plus the shadow.
          modeless && "pointer-events-auto ring-1 ring-slate-900/10",
          compact ? "max-h-[55dvh]" : "max-h-[92dvh]",
          "rounded-t-3xl animate-in slide-in-from-bottom duration-200",
          accent,
          drawerFrom900
            ? cx(
                "min-[900px]:max-h-none min-[900px]:h-full min-[900px]:rounded-none min-[900px]:rounded-l-2xl min-[900px]:slide-in-from-right min-[900px]:slide-in-from-bottom-0",
                wide ? "min-[900px]:w-[560px]" : "min-[900px]:w-[460px]",
              )
            : cx(
                "md:max-h-none md:h-full md:rounded-none md:rounded-l-2xl md:slide-in-from-right md:slide-in-from-bottom-0",
                wide ? "md:w-[560px]" : "md:w-[460px]",
              ),
        )}
      >
        <div className={cx("flex justify-center pt-2 pb-1", drawerFrom900 ? "min-[900px]:hidden" : "md:hidden")} aria-hidden>
          <div className="w-10 h-1.5 rounded-full bg-slate-300" />
        </div>
        <div className={cx("flex items-start gap-2 px-4 pt-1 pb-3 border-b border-slate-200", drawerFrom900 ? "min-[900px]:pt-4" : "md:pt-4")}>
          <div className="flex-1 min-w-0">
            <h2 id={titleId} className="text-lg font-bold text-slate-900 leading-snug break-words">
              {title}
            </h2>
            {subtitle && <div className="text-sm text-slate-500 mt-0.5">{subtitle}</div>}
          </div>
          {headerExtra}
          <button type="button" className={btn.icon} onClick={onClose} aria-label={t("close")}>
            <X size={22} />
          </button>
        </div>
        {/* Without a footer the body is the last thing above the home indicator: pad like the footer does. */}
        <div className={cx("flex-1 overflow-y-auto overscroll-contain px-4 pt-4", footer ? "pb-4" : "pb-[max(1rem,env(safe-area-inset-bottom))]")}>
          {children}
        </div>
        {footer && (
          <div className="border-t border-slate-200 bg-white px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</div>
        )}
      </div>
    </div>,
    document.body,
  );
}

// ------------------------------------------------------------------ toasts + confirm

type ToastKind = "success" | "error" | "info";
interface ToastItem {
  id: number;
  kind: ToastKind;
  text: string;
}
interface ConfirmOpts {
  title?: string;
  items?: readonly string[];
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}
interface ConfirmRequest extends ConfirmOpts {
  message: string;
  resolve: (ok: boolean) => void;
}

interface FeedbackCtx {
  toast: (text: string, kind?: ToastKind) => void;
  confirm: (message: string, opts?: ConfirmOpts) => Promise<boolean>;
}

const FeedbackContext = createContext<FeedbackCtx | null>(null);

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [pending, setPending] = useState<ConfirmRequest | null>(null);
  const seq = useRef(0);
  const { t } = useT();
  const toast = useCallback((text: string, kind: ToastKind = "success") => {
    const id = ++seq.current;
    setToasts((prev) => [...prev.slice(-2), { id, kind, text }]);
    window.setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== id)), kind === "error" ? 7000 : 3500);
  }, []);
  const confirm = useCallback(
    (message: string, opts: ConfirmOpts = {}) =>
      new Promise<boolean>((resolve) =>
        setPending((prev) => {
          prev?.resolve(false); // a newer question replaces an unanswered one
          return { message, ...opts, resolve };
        }),
      ),
    [],
  );
  const value = useMemo(() => ({ toast, confirm }), [toast, confirm]);
  const dialogRef = useRef<HTMLDivElement>(null);
  const close = (ok: boolean) => {
    pending?.resolve(ok);
    setPending(null);
  };
  useFocusTrap(Boolean(pending), dialogRef, () => close(false));
  return (
    <FeedbackContext.Provider value={value}>
      {children}
      {createPortal(
        <div
          className="fixed z-[6000] left-1/2 -translate-x-1/2 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] md:bottom-6 w-[calc(100%-2rem)] max-w-md space-y-2 pointer-events-none print:hidden"
          aria-live="polite"
          role="status"
        >
          {toasts.map((x) => (
            <div
              key={x.id}
              className={cx(
                "pointer-events-auto rounded-2xl px-4 py-3 shadow-lg text-sm font-medium flex items-start gap-2 animate-in fade-in slide-in-from-bottom-2",
                x.kind === "error" ? "bg-rose-700 text-white" : x.kind === "info" ? "bg-slate-800 text-white" : "bg-emerald-700 text-white",
              )}
            >
              {x.kind === "error" ? <AlertTriangle size={18} className="shrink-0" /> : x.kind === "info" ? <Info size={18} className="shrink-0" /> : <CheckCircle2 size={18} className="shrink-0" />}
              <span className="break-words min-w-0"><Keep text={x.text} /></span>
            </div>
          ))}
        </div>,
        document.body,
      )}
      {pending &&
        createPortal(
          <div className="fixed inset-0 z-[7000] flex items-center justify-center p-4">
            <div className="absolute inset-0 bg-slate-900/50" onClick={() => close(false)} aria-hidden />
            <div ref={dialogRef} role="alertdialog" aria-modal="true" aria-label={pending.title} tabIndex={-1} className="relative bg-white rounded-2xl shadow-2xl w-full max-w-sm p-5 space-y-4 outline-none">
              {pending.title && <h2 className="text-lg font-bold text-slate-900">{pending.title}</h2>}
              <p className="text-base text-slate-800 leading-relaxed break-words"><Keep text={pending.message} /></p>
              {pending.items && (
                <ul className="list-disc max-h-[min(40dvh,16rem)] overflow-y-auto rounded-xl bg-slate-50 px-8 py-2 text-sm text-slate-800 break-words">
                  {pending.items.map((item, index) => <li key={index} className="py-1">{item}</li>)}
                </ul>
              )}
              <div className="flex gap-2 justify-end">
                <button type="button" data-autofocus={pending.items ? true : undefined} className={btn.secondary} onClick={() => close(false)}>
                  {pending.cancelLabel ?? t("cancel")}
                </button>
                <button type="button" data-autofocus={pending.items ? undefined : true} className={pending.danger ? btn.dangerSolid : btn.primary} onClick={() => close(true)}>
                  {pending.confirmLabel ?? t("confirm")}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </FeedbackContext.Provider>
  );
}

export function useFeedback() {
  const ctx = useContext(FeedbackContext);
  if (!ctx) throw new Error("useFeedback outside FeedbackProvider");
  return ctx;
}

// ------------------------------------------------------------------ back-button guard

/**
 * While `active`, the browser/phone Back button calls `onBack` instead of leaving the page: a guard
 * history entry (same URL) is pushed, and re-pushed after each Back so the form stays protected.
 * On deactivate the guard entry is popped again if it is still the current one.
 * StrictMode-safe (the dev double-effect does not stack entries).
 */
export function useBackGuard(active: boolean, onBack: () => void) {
  const cb = useRef(onBack);
  cb.current = onBack;
  const idRef = useRef<string | null>(null);
  if (!idRef.current) idRef.current = `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const live = useRef(false);
  const releasing = useRef(false);
  const mine = useCallback(() => (window.history.state as { pwGuard?: string } | null)?.pwGuard === idRef.current, []);
  /** Pop the guard entry now (before navigating elsewhere); resolves once the browser has gone back. */
  const release = useCallback(
    () =>
      new Promise<void>((resolve) => {
        if (!mine()) {
          resolve();
          return;
        }
        releasing.current = true;
        let timer = 0;
        const done = () => {
          window.removeEventListener("popstate", done);
          window.clearTimeout(timer);
          resolve();
        };
        window.addEventListener("popstate", done);
        timer = window.setTimeout(done, 500);
        window.history.back();
      }),
    [mine],
  );
  useEffect(() => {
    if (!active) return;
    const id = idRef.current!;
    live.current = true;
    releasing.current = false;
    const push = () => window.history.pushState({ ...((window.history.state as object | null) ?? {}), pwGuard: id }, "");
    if (!mine()) push();
    const onPop = () => {
      if (releasing.current || mine()) return;
      push();
      cb.current();
    };
    window.addEventListener("popstate", onPop);
    return () => {
      live.current = false;
      window.removeEventListener("popstate", onPop);
      window.setTimeout(() => {
        if (!live.current && !releasing.current && mine()) window.history.back();
      }, 0);
    };
  }, [active, mine]);
  return release;
}

// ------------------------------------------------------------------ misc hooks

export function useMediaQuery(query: string) {
  const [match, setMatch] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return match;
}

/** ≥ 768 px: tablet / desktop layouts. */
export const useIsWide = () => useMediaQuery("(min-width: 768px)");
export const useIsDesktop = () => useMediaQuery("(min-width: 1200px)");

export function useOnline() {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}

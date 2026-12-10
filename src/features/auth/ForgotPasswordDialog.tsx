// "ลืมรหัสผ่าน?" on the sign-in page: the server has no password-reset service (no e-mail sending), so this
// says what to do instead: ask a system administrator, or use Google sign-in for a Google-linked account.
import { useEffect, useId, useRef } from "react";
import { KeyRound, X } from "lucide-react";
import { useLanguage } from "../../contexts/LanguageContext";

export default function ForgotPasswordDialog({ onClose }: { onClose: () => void }) {
  const { t } = useLanguage();
  const titleId = useId();
  const bodyId = useId();
  const closeBtn = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeBtn.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
      } else if (e.key === "Tab") {
        // Keep focus inside the dialog (its two buttons).
        const items = Array.from(box.current?.querySelectorAll<HTMLElement>("button") ?? []);
        if (!items.length) return;
        e.preventDefault();
        const i = items.indexOf(document.activeElement as HTMLElement);
        items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length].focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      previous?.focus?.();
    };
  }, []);
  return (
    <div className="fixed inset-0 z-[1000] flex items-end sm:items-center justify-center p-4" data-testid="forgot-dialog">
      <div className="absolute inset-0 bg-slate-900/50 animate-in fade-in duration-150" onClick={onClose} aria-hidden />
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        className="relative w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl animate-in fade-in zoom-in-95 duration-150"
      >
        <div className="flex items-start gap-3">
          <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-50 text-primary-600" aria-hidden>
            <KeyRound className="h-5 w-5" />
          </span>
          <h2 id={titleId} className="flex-1 pt-1.5 text-base font-bold text-gray-900">
            {t("auth.forgotTitle")}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("auth.forgotClose")}
            className="-mr-1 -mt-1 inline-flex h-10 w-10 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        <p id={bodyId} className="mt-3 text-sm leading-relaxed text-gray-700">
          {t("auth.forgotBody")}
        </p>
        <button
          ref={closeBtn}
          type="button"
          onClick={onClose}
          className="mt-5 w-full min-h-11 rounded-xl bg-primary-600 px-4 text-sm font-semibold text-white hover:bg-primary-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2"
        >
          {t("auth.forgotClose")}
        </button>
      </div>
    </div>
  );
}

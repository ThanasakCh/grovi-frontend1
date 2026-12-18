/**
 * Suspense fallback + error boundary for the code-split legacy and admin routes (App.tsx).
 * Loaded with the MAIN bundle, so keep it tiny and dependency-free.
 *
 * Same protection as the projects routes (src/features/projects/ProjectsRouteBoundary.tsx): the page's
 * chunk import is retried (lazyWithRetry, reused from there), and if it still fails — weak signal, or a
 * new deploy replaced the hashed files — the user sees a message with "Try again" (fresh page load)
 * and "Back to home". Unlike the projects boundary this does NOT listen to `vite:preloadError` to
 * reload automatically: on these pages an automatic reload could also be triggered by an in-page
 * dynamic import and throw away work in progress (e.g. a field being drawn), which never happened
 * before the split.
 */
import { Component, Suspense, type ErrorInfo, type ReactNode } from "react";
import { useLanguage } from "../contexts/LanguageContext";
import { useAuth } from "../contexts/AuthContext";
import { readStorage } from "../lib/safeStorage";
import { errorSummary } from "../lib/errorSummary";

// Shared with ProjectsRouteBoundary so a "Try again" from either boundary clears the same guard.
const RELOAD_KEY = "pw-chunk-reload";

function isChunkError(err: unknown): boolean {
  const msg = String((err as { message?: string })?.message ?? err ?? "");
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Failed to load module script|ChunkLoadError|Unable to preload CSS/i.test(msg);
}

const TEXT = {
  TH: {
    loading: "กำลังโหลด…",
    title: "เปิดหน้านี้ไม่สำเร็จ",
    chunk: "โหลดส่วนของแอปไม่สำเร็จ อาจเพราะสัญญาณอินเทอร์เน็ตไม่ดี หรือมีการอัปเดตระบบ",
    retry: "ลองใหม่",
    home: "กลับหน้าหลัก",
  },
  EN: {
    loading: "Loading…",
    title: "This page could not be opened",
    chunk: "Part of the app failed to load — weak signal, or the app was just updated.",
    retry: "Try again",
    home: "Back to home",
  },
};

function useText() {
  const { language } = useLanguage();
  return TEXT[language === "EN" ? "EN" : "TH"];
}

/**
 * "page": a whole page is loading (fills the screen). "content": a child page inside a layout (e.g. the
 * admin pages inside AdminLayout) is loading — the fallback only takes a block of the content area and
 * has no background of its own, so the layout around it stays as it is.
 */
type Variant = "page" | "content";

export function RouteFallback({ variant = "page" }: { variant?: Variant }) {
  const text = useText();
  const box =
    variant === "content"
      ? { style: { minHeight: "16rem" }, className: "flex flex-col items-center justify-center gap-3 text-slate-400" }
      : { style: { minHeight: "100dvh" }, className: "flex flex-col items-center justify-center gap-3 bg-slate-50 text-slate-600" };
  return (
    <div role="status" aria-live="polite" style={box.style} className={box.className}>
      <svg className="animate-spin" width="28" height="28" viewBox="0 0 24 24" fill="none" aria-hidden>
        <circle cx="12" cy="12" r="10" stroke="#cbd5e1" strokeWidth="3" />
        <path d="M22 12a10 10 0 0 0-10-10" stroke="#059669" strokeWidth="3" strokeLinecap="round" />
      </svg>
      <span className="text-sm">{text.loading}</span>
    </div>
  );
}

interface BoundaryProps {
  text: (typeof TEXT)["TH"];
  variant: Variant;
  /** Where "home" leads: the rice map for a system admin, else the projects list (no redirect on the way). */
  home: string;
  children: ReactNode;
}

/**
 * Catches ONLY chunk-load failures. Any other render error is re-thrown so the pages behave exactly
 * as before the split (there was no error boundary around them).
 */
class ChunkBoundary extends Component<BoundaryProps, { error: unknown }> {
  state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    if (isChunkError(error)) console.error("[route] chunk load failed", errorSummary(error), info.componentStack);
  }

  retry = () => {
    try {
      sessionStorage.removeItem(RELOAD_KEY);
    } catch {
      /* ignore */
    }
    window.location.reload();
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (!isChunkError(error)) throw error;
    const { text, variant } = this.props;
    return (
      <div
        role="alert"
        style={{ minHeight: variant === "content" ? "16rem" : "100dvh" }}
        className={`flex items-center justify-center p-6${variant === "content" ? "" : " bg-slate-50"}`}
      >
        <div className="max-w-sm w-full bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-3 text-center">
          <h1 className="text-lg font-bold text-slate-900">{text.title}</h1>
          <p className="text-sm text-slate-600 leading-relaxed">{text.chunk}</p>
          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              onClick={this.retry}
              className="min-h-11 rounded-xl bg-emerald-600 text-white font-semibold px-4 hover:bg-emerald-700"
            >
              {text.retry}
            </button>
            <a href={this.props.home} className="min-h-11 inline-flex items-center justify-center rounded-xl border border-slate-300 text-slate-800 font-semibold px-4">
              {text.home}
            </a>
          </div>
        </div>
      </div>
    );
  }
}

/** Error boundary (chunk failures only) + Suspense for one code-split route element. */
export function RouteBoundary({ children, variant = "page" }: { children: ReactNode; variant?: Variant }) {
  const text = useText();
  // SPEC-B addendum 3: the rice pages are for system admins; everyone else's home is the projects list.
  const { user } = useAuth();
  const home = user?.role === "admin" ? "/Grovi-cropmonitoring" : "/Grovi-cropmonitoring/projects";
  return (
    <ChunkBoundary text={text} variant={variant} home={home}>
      <Suspense fallback={<RouteFallback variant={variant} />}>{children}</Suspense>
    </ChunkBoundary>
  );
}

// ------------------------------------------------------------------ last line of defence

const APP_TEXT = {
  TH: {
    title: "เกิดข้อผิดพลาด แอปแสดงหน้านี้ต่อไม่ได้",
    body: "ข้อมูลที่บันทึกไว้แล้วยังอยู่ ลองโหลดหน้าใหม่ ถ้ายังเป็นอยู่ ให้กลับหน้าหลัก",
    retry: "โหลดหน้าใหม่",
    home: "กลับหน้าหลัก",
  },
  EN: {
    title: "Something went wrong and the app cannot show this page",
    body: "What you saved is kept. Reload the page; if it happens again, go back to home.",
    retry: "Reload",
    home: "Back to home",
  },
};

/**
 * Top-level error boundary (App.tsx, above every provider): any render or effect error that no inner
 * boundary handles shows a plain message with a reload button instead of a blank white page. It sits
 * above LanguageProvider, so it reads the language choice itself (storage may be unavailable: Thai).
 */
export class AppErrorBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error("[app] uncaught render error", errorSummary(error), info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    const text = APP_TEXT[readStorage("language") === "EN" ? "EN" : "TH"];
    return (
      <div role="alert" style={{ minHeight: "100dvh" }} className="flex items-center justify-center p-6 bg-slate-50">
        <div className="max-w-sm w-full bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-3 text-center">
          <h1 className="text-lg font-bold text-slate-900">{text.title}</h1>
          <p className="text-sm text-slate-600 leading-relaxed">{text.body}</p>
          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-11 rounded-xl bg-emerald-600 text-white font-semibold px-4 hover:bg-emerald-700"
            >
              {text.retry}
            </button>
            {/* Above every provider (no user here): the projects list opens for every signed-in user without a
                redirect (the rice pages would send a non-admin on to it); signed out, it leads to the sign-in. */}
            <a href="/Grovi-cropmonitoring/projects" className="min-h-11 inline-flex items-center justify-center rounded-xl border border-slate-300 text-slate-800 font-semibold px-4">
              {text.home}
            </a>
          </div>
        </div>
      </div>
    );
  }
}

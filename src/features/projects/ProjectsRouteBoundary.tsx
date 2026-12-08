/**
 * Loaded with the MAIN bundle (imported by App.tsx), so keep it tiny and dependency-free.
 * Scoped to the projects routes only: the error boundary, the Suspense fallback and the
 * `vite:preloadError` reload never affect the existing farm-survey pages.
 */
import { Component, Suspense, lazy, type ComponentType, type ErrorInfo, type LazyExoticComponent, type ReactNode } from "react";
import { useEffect } from "react";
import { useLanguage } from "../../contexts/LanguageContext";
import { beginPending } from "./pending";

const PROJECTS_PATH = "/Grovi-cropmonitoring/projects";
const RELOAD_KEY = "pw-chunk-reload";

const onProjectsRoute = () => typeof window !== "undefined" && window.location.pathname.startsWith(PROJECTS_PATH);

function isChunkError(err: unknown): boolean {
  const msg = String((err as { message?: string })?.message ?? err ?? "");
  // Only module/chunk loading failures (Chrome, Safari, Firefox wording + our own marker); never generic
  // fetch / network errors from API calls.
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Failed to load module script|ChunkLoadError|Unable to preload CSS/i.test(msg);
}

/** Reload once per tab session (a new deploy replaced the hashed chunks); false when already tried. */
function reloadOnce(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) || 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    return false; // storage blocked: don't risk a reload loop
  }
  window.location.reload();
  return true;
}

// A stale tab after a deploy: Vite fires this when a chunk's preload fails. Only act on projects pages.
if (typeof window !== "undefined") {
  window.addEventListener("vite:preloadError", (event) => {
    if (!onProjectsRoute()) return;
    if (reloadOnce()) event.preventDefault();
  });
}

const wait = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

/** React.lazy whose dynamic import is retried (flaky mobile signal) before giving up. */
export function lazyWithRetry<T extends ComponentType<object>>(
  factory: () => Promise<{ default: T }>,
  retries = 3,
): LazyExoticComponent<T> {
  return lazy(async () => {
    let lastErr: unknown;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      try {
        // Vite routes import failures through `vite:preloadError`; when that event is cancelled (we are
        // reloading) the import resolves to undefined instead of throwing — treat that as a failure too.
        const mod = await factory();
        if (!mod || !mod.default) throw new Error("ChunkLoadError: dynamically imported module missing");
        // Do NOT clear the reload guard here: another chunk may still be broken, and clearing it on a
        // partial success would allow a reload loop. The guard expires by time (60 s) instead.
        return mod;
      } catch (err) {
        lastErr = err;
        if (attempt < retries) await wait(600 * 2 ** attempt);
      }
    }
    throw lastErr;
  });
}

const TEXT = {
  TH: {
    loading: "กำลังโหลดงานสำรวจโครงการ…",
    title: "เปิดหน้านี้ไม่สำเร็จ",
    chunk: "โหลดส่วนของแอปไม่สำเร็จ อาจเพราะสัญญาณอินเทอร์เน็ตไม่ดี หรือมีการอัปเดตระบบ",
    other: "เกิดข้อผิดพลาดที่ไม่คาดคิด ข้อมูลที่บันทึกในเครื่อง (รายการรอส่ง) ยังอยู่ครบ",
    retry: "ลองใหม่",
    home: "กลับหน้าหลัก",
  },
  EN: {
    loading: "Loading projects…",
    title: "This page could not be opened",
    chunk: "Part of the app failed to load — weak signal, or the app was just updated.",
    other: "Something went wrong. Items saved on this device (waiting to send) are safe.",
    retry: "Try again",
    home: "Back to home",
  },
};

function useText() {
  const { language } = useLanguage();
  return TEXT[language === "EN" ? "EN" : "TH"];
}

function Spinner() {
  return (
    <svg className="animate-spin" width="28" height="28" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="10" stroke="#cbd5e1" strokeWidth="3" />
      <path d="M22 12a10 10 0 0 0-10-10" stroke="#059669" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function ProjectsFallback() {
  const text = useText();
  // A code chunk of the projects pages is loading: pending for as long as this fallback is shown.
  useEffect(() => beginPending("shell"), []);
  return (
    <div role="status" aria-live="polite" style={{ minHeight: "100dvh" }} className="flex flex-col items-center justify-center gap-3 bg-slate-50 text-slate-600">
      <Spinner />
      <span className="text-sm">{text.loading}</span>
    </div>
  );
}

interface BoundaryProps {
  text: (typeof TEXT)["TH"];
  children: ReactNode;
}

class Boundary extends Component<BoundaryProps, { error: unknown }> {
  state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error("[projects] route error", error, info.componentStack);
  }

  retry = () => {
    // React.lazy caches a failed import, so a chunk error needs a fresh page load.
    if (isChunkError(this.state.error)) {
      try {
        sessionStorage.removeItem(RELOAD_KEY);
      } catch {
        /* ignore */
      }
      window.location.reload();
      return;
    }
    this.setState({ error: null });
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const { text } = this.props;
    return (
      <div role="alert" style={{ minHeight: "100dvh" }} className="flex items-center justify-center bg-slate-50 p-6">
        <div className="max-w-sm w-full bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-3 text-center">
          <h1 className="text-lg font-bold text-slate-900">{text.title}</h1>
          <p className="text-sm text-slate-600 leading-relaxed">{isChunkError(error) ? text.chunk : text.other}</p>
          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              onClick={this.retry}
              className="min-h-11 rounded-xl bg-emerald-600 text-white font-semibold px-4 hover:bg-emerald-700"
            >
              {text.retry}
            </button>
            <a href="/Grovi-cropmonitoring" className="min-h-11 inline-flex items-center justify-center rounded-xl border border-slate-300 text-slate-800 font-semibold px-4">
              {text.home}
            </a>
          </div>
        </div>
      </div>
    );
  }
}

/** Error boundary + Suspense for the projects routes. */
export function ProjectsRouteBoundary({ children }: { children: ReactNode }) {
  const text = useText();
  return (
    <Boundary text={text}>
      <Suspense fallback={<ProjectsFallback />}>{children}</Suspense>
    </Boundary>
  );
}

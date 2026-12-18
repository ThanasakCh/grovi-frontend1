/**
 * Loaded with the MAIN bundle (imported by App.tsx), so keep it tiny and dependency-free.
 * Scoped to the projects routes only: the error boundary, the Suspense fallback and the
 * `vite:preloadError` reload never affect the existing farm-survey pages.
 */
import { Component, Suspense, lazy, type ComponentType, type ErrorInfo, type LazyExoticComponent, type ReactNode } from "react";
import { useEffect } from "react";
import { useLanguage } from "../../contexts/LanguageContext";
import { beginPending } from "./pending";
import { errorSummary } from "../../lib/errorSummary";

const PROJECTS_PATH = "/Grovi-cropmonitoring/projects";
const RELOAD_KEY = "pw-chunk-reload";

const onProjectsRoute = () => typeof window !== "undefined" && window.location.pathname.startsWith(PROJECTS_PATH);

function isChunkError(err: unknown): boolean {
  const msg = String((err as { message?: string })?.message ?? err ?? "");
  // Only module/chunk loading failures (Chrome, Safari, Firefox wording + our own marker); never generic
  // fetch / network errors from API calls.
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Failed to load module script|ChunkLoadError|Unable to preload CSS/i.test(msg);
}

/** May this tab reload now (at most once a minute)? Claims the reload when it may. */
function claimReload(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) || 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    return false; // storage blocked: don't risk a reload loop
  }
  return true;
}

// ------------------------------------------------------------------ failed app files
// The host sends hashed app files (/assets/…) with "max-age=31536000, immutable", and its 404 for a missing
// one carries the same header, so a browser may keep that 404 for a year. A reload does not ask again for an
// immutable entry. If a later deploy brings back a file of that name (a revert builds byte-identical chunks),
// this browser would keep failing on it. So before reloading, every app file that failed is fetched once more
// with cache "reload", which skips the HTTP cache and stores whatever the server answers now (Fetch Standard,
// request cache mode "reload"). Files that exist keep their year-long, never-revalidated cache.
const ASSET_PATH = /\/assets\/[^?#\s"'()]+\.(?:m?js|css)$/;
const ASSET_IN_TEXT = /(?:https?:\/\/[^\s"'()]+)?\/assets\/[^\s"'()?#]+\.(?:m?js|css)/g;
const failedAssets = new Set<string>();

function sameOriginAsset(raw: string): string | null {
  try {
    const u = new URL(raw, window.location.href);
    return u.origin === window.location.origin && ASSET_PATH.test(u.pathname) ? u.origin + u.pathname : null;
  } catch {
    return null;
  }
}

/** App files named in an error message (Chromium and Firefox name the module; Safari does not). */
function assetsIn(err: unknown): string[] {
  const msg = String((err as { message?: string })?.message ?? err ?? "");
  return (msg.match(ASSET_IN_TEXT) ?? []).map(sameOriginAsset).filter((u): u is string => u !== null);
}

let healing: Promise<void> | null = null;
/** Fetch every failed app file again past the HTTP cache (at most `capMs`); never throws. */
export function refreshFailedAssets(err?: unknown, capMs = 3000): Promise<void> {
  if (healing) return healing;
  healing = (async () => {
    // A <link rel=modulepreload> for the same file reports its failure as a separate, later event.
    await wait(250);
    const urls = [...new Set([...assetsIn(err), ...failedAssets])];
    if (!urls.length) return;
    const one = (u: string) =>
      fetch(u, { cache: "reload", credentials: "same-origin" })
        .then((r) => r.arrayBuffer()) // read to the end so the new answer is stored whole
        .then(() => failedAssets.delete(u), () => undefined);
    await Promise.race([Promise.all(urls.map(one)), wait(capMs)]);
  })().finally(() => {
    healing = null;
  });
  return healing;
}

if (typeof window !== "undefined") {
  // A <script>, <link rel=modulepreload> or stylesheet of the app that failed (works in every browser:
  // the element names the file). Vite preloads every lazily imported chunk with such a link (vite.config.ts).
  document.addEventListener(
    "error",
    (e) => {
      const el = e.target;
      const raw = el instanceof HTMLLinkElement ? el.href : el instanceof HTMLScriptElement ? el.src : "";
      const u = raw ? sameOriginAsset(raw) : null;
      if (u) failedAssets.add(u);
    },
    true,
  );
  // A stale tab after a deploy: Vite fires this when a chunk's preload or import fails. Only projects pages
  // reload; the failed files are fetched again on every page.
  window.addEventListener("vite:preloadError", (event) => {
    const err = (event as Event & { payload?: unknown }).payload;
    if (!onProjectsRoute() || !claimReload()) {
      void refreshFailedAssets(err);
      return;
    }
    event.preventDefault();
    void refreshFailedAssets(err).finally(() => window.location.reload());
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
    console.error("[projects] route error", errorSummary(error), info.componentStack);
  }

  retry = () => {
    // React.lazy caches a failed import, so a chunk error needs a fresh page load.
    if (isChunkError(this.state.error)) {
      try {
        sessionStorage.removeItem(RELOAD_KEY);
      } catch {
        /* ignore */
      }
      void refreshFailedAssets(this.state.error).finally(() => window.location.reload());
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
            <a href="/Grovi-cropmonitoring/projects" className="min-h-11 inline-flex items-center justify-center rounded-xl border border-slate-300 text-slate-800 font-semibold px-4">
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

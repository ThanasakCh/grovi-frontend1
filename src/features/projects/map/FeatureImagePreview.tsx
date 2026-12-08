// Picture preview under an image link in the vector-feature detail panel (e.g. a CCTV still frame).
// Only https links whose path ends in an image extension; loaded only while the panel shows the feature.
// Live camera frames (`live`) are refreshed every IMAGE_PREVIEW_REFRESH_MS while the tab is visible, swapping
// only after the new frame loaded; any other picture is a still photo and is loaded once.
import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { btn, cx } from "../components/ui";
import { useT } from "../strings";

/** Automatic refresh of a preview (camera frames change). */
export const IMAGE_PREVIEW_REFRESH_MS = 5 * 60 * 1000;
/** Previews per feature; further image links stay plain links. */
export const MAX_IMAGE_PREVIEWS = 3;

type DevWindow = Window & { __pwImageRefreshMs?: number; __pwImagePreviewTimers?: number };

/** Dev builds only: tests may shorten the interval through window.__pwImageRefreshMs. */
function refreshMs(): number {
  if (import.meta.env.DEV) {
    const v = Number((window as DevWindow).__pwImageRefreshMs);
    if (Number.isFinite(v) && v > 0) return v;
  }
  return IMAGE_PREVIEW_REFRESH_MS;
}

/** The URL when `text` is a full https:// link to a .jpg/.jpeg/.png/.webp/.gif (query allowed), else null. */
export function previewImageUrl(text: string): string | null {
  const s = text.trim();
  if (!/^https:\/\/\S+$/i.test(s)) return null;
  try {
    const u = new URL(s);
    return u.protocol === "https:" && /\.(jpe?g|png|webp|gif)$/i.test(u.pathname) ? u.href : null;
  } catch {
    return null;
  }
}

function withCacheBust(url: string): string {
  const u = new URL(url);
  u.searchParams.set("_grovi_t", String(Date.now()));
  return u.href;
}

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

/**
 * `live`: the link is a camera frame (built-in stations layer): refreshed every few minutes, with the time
 * it was loaded and a reload button. Otherwise it is a still photo: shown once, no timer, no time caption;
 * a retry button appears only if it failed to load.
 */
export default function FeatureImagePreview({ url, alt, live = false }: { url: string; alt: string; live?: boolean }) {
  const { t } = useT();
  // `shown`: the last frame that loaded (visible); `pending`: a newer one loading invisibly on top.
  const [shown, setShown] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(url);
  const [failed, setFailed] = useState(false);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const lastAttempt = useRef(Date.now());

  const reload = useCallback(() => {
    lastAttempt.current = Date.now();
    setPending(withCacheBust(url));
  }, [url]);

  useEffect(() => {
    if (!live) return;
    const ms = refreshMs();
    const w = window as DevWindow;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") reload();
    }, ms);
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastAttempt.current >= ms) reload();
    };
    document.addEventListener("visibilitychange", onVisible);
    if (import.meta.env.DEV) w.__pwImagePreviewTimers = (w.__pwImagePreviewTimers ?? 0) + 1;
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
      if (import.meta.env.DEV) w.__pwImagePreviewTimers = (w.__pwImagePreviewTimers ?? 1) - 1;
    };
  }, [reload, live]);

  const onLoad = (src: string) => {
    if (src !== pending) return;
    setShown(src);
    setPending(null);
    setFailed(false);
    setLoadedAt(new Date());
  };
  const onError = (src: string) => {
    if (src !== pending) return;
    setPending(null);
    // Keep the last good frame; report only when there never was one.
    if (shown === null) setFailed(true);
  };

  const frames = [shown, pending].filter((s, i, a): s is string => Boolean(s) && a.indexOf(s) === i);
  return (
    <div className="mt-2 space-y-1.5" data-testid="feature-image-preview">
      {failed && shown === null ? (
        <>
          <p className="text-xs font-normal text-slate-500" data-testid="feature-image-failed">{t("imageLoadFailed")}</p>
          {/* a retry (button or timer) loads invisibly; the preview comes back only if it succeeds */}
          {pending && (
            <div className="relative h-0 overflow-hidden" aria-hidden>
              <img src={pending} alt="" decoding="async" referrerPolicy="no-referrer" onLoad={() => onLoad(pending)} onError={() => onError(pending)} className="absolute w-px h-px opacity-0" />
            </div>
          )}
        </>
      ) : (
        <a href={url} target="_blank" rel="noopener noreferrer" className="relative block overflow-hidden rounded-xl bg-slate-100">
          {shown === null && <div className="h-[200px] sm:h-[260px]" aria-hidden />}
          {frames.map((src) => (
            <img
              key={src}
              src={src}
              alt={alt}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onLoad={() => onLoad(src)}
              onError={() => onError(src)}
              className={cx(
                "w-full h-auto max-h-[200px] sm:max-h-[260px] object-contain",
                src === shown ? "block" : "absolute inset-0 opacity-0 pointer-events-none",
              )}
            />
          ))}
        </a>
      )}
      {(live || (failed && shown === null)) && (
        <div className="flex items-center gap-2">
          <button type="button" className={cx(btn.small, "min-h-11 min-w-11")} onClick={reload} aria-label={`${t("imageReload")}: ${alt}`}>
            <RefreshCw size={16} aria-hidden /> {t("imageReload")}
          </button>
          {live && loadedAt && <span className="text-xs font-normal text-slate-500" data-testid="feature-image-time">{t("imageLoadedAt", { time: hhmm(loadedAt) })}</span>}
        </div>
      )}
    </div>
  );
}

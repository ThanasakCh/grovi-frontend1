import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ImageOff } from "lucide-react";
import { monthShort, useIT } from "./strings";
import { cx, Dialog, Skeleton } from "./ui";
import { framesOf } from "./logic/filmstrip";

// The engine's monthly picture is ONE wide strip: equal frames side by side in the order of `months`
// (256 px per month today). Shown as a scrollable filmstrip of the 12 calendar months of the year: each frame is
// cut out of the strip with a background position, months the strip lacks are marked, and a click opens a large
// view with previous/next.

function FrameBox({ url, n, index, size, ratio }: { url: string; n: number; index: number; size: number; ratio: number }) {
  const h = Math.round(size * ratio);
  return (
    <div
      className="rounded-lg bg-[var(--ip-stage)]"
      style={{
        width: size,
        height: h,
        backgroundImage: `url("${url}")`,
        backgroundSize: `${n * size}px ${h}px`,
        backgroundPosition: `${-index * size}px 0`,
        backgroundRepeat: "no-repeat",
        imageRendering: "auto",
      }}
    />
  );
}

export default function Filmstrip({ url, months, year }: { url: string; months: string[]; year: number | null }) {
  const { t, lang } = useIT();
  const [meta, setMeta] = useState<{ w: number; h: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const scroller = useRef<HTMLDivElement>(null);
  const n = Math.max(1, months.length);
  const frames = framesOf(months, year);
  const present = frames.filter((f) => f.index !== null);
  const ratio = meta ? meta.h / (meta.w / n) : 1;
  const size = 104;

  useEffect(() => {
    setMeta(null);
    setFailed(false);
    const img = new Image();
    img.onload = () => setMeta({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => setFailed(true);
    img.src = url;
  }, [url]);

  const updateEdges = () => {
    const el = scroller.current;
    if (!el) return;
    setEdges({ left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
  };
  useEffect(() => {
    updateEdges();
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(updateEdges);
    ro.observe(el);
    return () => ro.disconnect();
  }, [meta]);
  const scrollBy = (dir: number) => scroller.current?.scrollBy({ left: dir * scroller.current.clientWidth * 0.8, behavior: "smooth" });

  // Large view: previous/next over the months that have a picture.
  const openPos = open === null ? -1 : present.findIndex((f) => f.month === open);
  const step = (d: number) => {
    if (openPos < 0 || !present.length) return;
    setOpen(present[(openPos + d + present.length) % present.length].month);
  };
  useEffect(() => {
    if (open === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const missing = frames.length - present.length;
  const arrow = "absolute top-1/2 -translate-y-1/2 z-[2] inline-flex items-center justify-center w-11 h-11 rounded-full bg-white text-[var(--ip-ink)] shadow-[0_2px_8px_rgba(11,19,38,0.3)] hover:bg-[var(--ip-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)]";
  return (
    <div className="space-y-1.5" data-testid="filmstrip">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h4 className="text-[14px] font-bold">{t("monthlyPictures")}</h4>
        <span className="text-[12px] text-[var(--ip-muted)]">
          {t("filmHint", { n: present.length })}
          {missing > 0 ? ` · ${t("filmMissing", { n: missing })}` : ""}
        </span>
      </div>
      {failed ? (
        <p className="text-[14px] text-[var(--ip-muted)]">{t("photoLoadFailed")}</p>
      ) : !meta ? (
        <Skeleton className="h-[128px] w-full rounded-xl" />
      ) : (
        <div className="relative">
          {edges.left && (
            <>
              <div className="pointer-events-none absolute inset-y-0 left-0 w-10 z-[1] bg-gradient-to-r from-white to-transparent" aria-hidden />
              <button type="button" className={cx(arrow, "left-1")} onClick={() => scrollBy(-1)} aria-label={t("filmPrev")} data-testid="film-left">
                <ChevronLeft size={22} aria-hidden />
              </button>
            </>
          )}
          {edges.right && (
            <>
              <div className="pointer-events-none absolute inset-y-0 right-0 w-10 z-[1] bg-gradient-to-l from-white to-transparent" aria-hidden />
              <button type="button" className={cx(arrow, "right-1")} onClick={() => scrollBy(1)} aria-label={t("filmNext")} data-testid="film-right">
                <ChevronRight size={22} aria-hidden />
              </button>
            </>
          )}
          <div ref={scroller} onScroll={updateEdges} className="ip-scroll overflow-x-auto pb-2 snap-x" style={{ scrollbarGutter: "auto" }} data-testid="film-scroller">
            <ol className="flex gap-2 w-max pr-1">
              {frames.map((f) => (
                <li key={f.month} className="snap-start shrink-0 flex flex-col items-center gap-1" data-testid={`film-${f.month}`} data-missing={f.index === null}>
                  {f.index !== null ? (
                    <button
                      type="button"
                      onClick={() => setOpen(f.month)}
                      className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)] focus-visible:ring-offset-2"
                      aria-label={`${t("monthlyPictures")} ${monthShort(f.month, lang)}`}
                    >
                      <FrameBox url={url} n={n} index={f.index} size={size} ratio={ratio} />
                    </button>
                  ) : (
                    <div
                      className="rounded-lg border border-dashed border-[var(--ip-line-strong)] bg-[#f3f5f7] flex flex-col items-center justify-center gap-1 text-[12px] text-[var(--ip-muted)]"
                      style={{ width: size, height: Math.round(size * ratio) }}
                    >
                      <ImageOff size={18} aria-hidden />
                      {t("filmNoPicture")}
                    </div>
                  )}
                  <span className={cx("text-[12px] tabular-nums", f.index === null ? "text-[var(--ip-faint)]" : "text-[var(--ip-ink)] font-semibold")}>{monthShort(f.month, lang)}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}
      {open !== null && meta && openPos >= 0 && (
        <Dialog title={`${t("monthlyPictures")} · ${monthShort(open, lang)} ${year ? (lang === "TH" ? year + 543 : year) : ""}`} onClose={() => setOpen(null)} wide testId="film-dialog">
          <div className="space-y-3">
            <div className="flex justify-center">
              <FrameBox url={url} n={n} index={present[openPos].index as number} size={Math.min(512, Math.round((typeof window !== "undefined" ? window.innerWidth : 600) - 64))} ratio={ratio} />
            </div>
            <div className="flex items-center justify-between gap-2">
              <button type="button" className="inline-flex items-center gap-1 min-h-11 px-3 rounded-xl border border-[var(--ip-line-strong)] font-semibold hover:bg-[var(--ip-hover)]" onClick={() => step(-1)} data-testid="film-dialog-prev">
                <ChevronLeft size={18} aria-hidden /> {monthShort(present[(openPos - 1 + present.length) % present.length].month, lang)}
              </button>
              <span className="text-[13px] text-[var(--ip-muted)]">{t("filmSource")}</span>
              <button type="button" className="inline-flex items-center gap-1 min-h-11 px-3 rounded-xl border border-[var(--ip-line-strong)] font-semibold hover:bg-[var(--ip-hover)]" onClick={() => step(1)} data-testid="film-dialog-next">
                {monthShort(present[(openPos + 1) % present.length].month, lang)} <ChevronRight size={18} aria-hidden />
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}

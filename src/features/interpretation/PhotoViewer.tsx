import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent, type WheelEvent as RWheelEvent } from "react";
import { Maximize2, RotateCw, ZoomIn, ZoomOut } from "lucide-react";
import { useIT } from "./strings";
import { cx } from "./ui";

// Photo with zoom (wheel, pinch, buttons, +/-), pan (drag) and rotate (button, R). The server strips the
// EXIF orientation, so rotate is the user's fix; it is remembered per item for this visit.

const rotations = new Map<string, number>();
const MIN = 1;
const MAX = 8;

export interface PhotoViewerHandle {
  rotate: () => void;
  zoom: (f: number) => void;
}

export default function PhotoViewer({
  itemId,
  url,
  className,
  handleRef,
}: {
  itemId: string;
  url: string;
  className?: string;
  handleRef?: React.MutableRefObject<PhotoViewerHandle | null>;
}) {
  const { t } = useIT();
  const [rot, setRot] = useState(() => rotations.get(itemId) ?? 0);
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; s: number } | null>(null);

  useEffect(() => {
    setRot(rotations.get(itemId) ?? 0);
    setScale(1);
    setPan({ x: 0, y: 0 });
    setFailed(false);
    setLoaded(false);
  }, [itemId, url]);

  const rotate = useCallback(() => {
    setRot((r) => {
      const n = (r + 90) % 360;
      rotations.set(itemId, n);
      return n;
    });
  }, [itemId]);
  const zoom = useCallback((f: number) => {
    setScale((s) => {
      const n = Math.min(MAX, Math.max(MIN, s * f));
      if (n === 1) setPan({ x: 0, y: 0 });
      return n;
    });
  }, []);
  const fit = () => {
    setScale(1);
    setPan({ x: 0, y: 0 });
  };
  useEffect(() => {
    if (handleRef) handleRef.current = { rotate, zoom };
  }, [handleRef, rotate, zoom]);

  const onWheel = (e: RWheelEvent) => {
    zoom(e.deltaY < 0 ? 1.2 : 1 / 1.2);
  };
  const onDown = (e: RPointerEvent) => {
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), s: scale };
    }
  };
  const onMove = (e: RPointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      setScale(Math.min(MAX, Math.max(MIN, pinch.current.s * (d / pinch.current.d))));
      return;
    }
    if (scale > 1) setPan((p) => ({ x: p.x + e.clientX - prev.x, y: p.y + e.clientY - prev.y }));
  };
  const onUp = (e: RPointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  };

  const tool = "inline-flex items-center justify-center w-11 h-11 rounded-xl text-white/90 hover:bg-white/15 active:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";
  return (
    <div className={cx("ip-stage relative overflow-hidden select-none", className)} data-testid="photo-viewer">
      <div
        className={cx("absolute inset-0 flex items-center justify-center", scale > 1 ? "cursor-grab active:cursor-grabbing" : "")}
        style={{ touchAction: "none" }}
        onWheel={onWheel}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onDoubleClick={() => (scale > 1 ? fit() : zoom(2))}
      >
        {!failed ? (
          <img
            src={url}
            alt=""
            draggable={false}
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
            className={cx("ip-photo-img max-w-full max-h-full object-contain transition-opacity duration-200", loaded ? "opacity-100" : "opacity-0")}
            style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale}) rotate(${rot}deg)`, transition: pointers.current.size ? "none" : "transform 160ms cubic-bezier(0.16,1,0.3,1), opacity 200ms" }}
            data-testid="photo-img"
          />
        ) : (
          <p className="max-w-sm px-6 text-center text-[15px] text-white/85">{t("photoLoadFailed")}</p>
        )}
        {!loaded && !failed && <div className="absolute inset-8 rounded-xl bg-white/5 animate-pulse" aria-hidden />}
      </div>
      <div className="absolute right-2 bottom-2 flex items-center gap-1 rounded-2xl bg-black/55 p-1 backdrop-blur-0">
        <button type="button" className={tool} onClick={() => zoom(1 / 1.4)} aria-label={t("zoomOut")} title={t("zoomOut")}>
          <ZoomOut size={20} aria-hidden />
        </button>
        <span className="min-w-12 text-center text-[13px] text-white/85 tabular-nums" aria-live="polite">{Math.round(scale * 100)}%</span>
        <button type="button" className={tool} onClick={() => zoom(1.4)} aria-label={t("zoomIn")} title={t("zoomIn")}>
          <ZoomIn size={20} aria-hidden />
        </button>
        <button type="button" className={tool} onClick={fit} aria-label={t("fit")} title={t("fit")}>
          <Maximize2 size={18} aria-hidden />
        </button>
        <button type="button" className={tool} onClick={rotate} aria-label={t("rotate")} title={`${t("rotate")} (R)`} data-testid="photo-rotate">
          <RotateCw size={20} aria-hidden />
        </button>
      </div>
    </div>
  );
}

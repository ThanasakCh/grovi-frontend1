import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, CheckCircle2, ChevronLeft, ChevronRight, ImagePlus, RotateCcw, Trash2, X } from "lucide-react";
import { createPortal } from "react-dom";
import { compressImageToCanvas, extractExifBeforeCompression } from "../../survey/photoUtils";
import { btn, cx, ProgressBar, Spinner, useOverlay } from "../components/ui";
import { uuid } from "../ids";
import { useT } from "../strings";
import type { Photo } from "../types";

export const MAX_PHOTOS = 12;

export interface LocalPhoto {
  localId: string;
  blob: Blob;
  previewUrl: string;
  width: number;
  height: number;
  exif_lat: number | null;
  exif_lng: number | null;
  exif_captured_at: string | null;
  status: "pending" | "uploading" | "done" | "error" | "queued";
  progress: number;
  error?: string;
}

/** `max`: the photo limit of the form using it (12 per survey point, 3 per report), named in the "too many" message. */
export function useLocalPhotos(max: number = MAX_PHOTOS) {
  const [photos, setPhotos] = useState<LocalPhoto[]>([]);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { t } = useT();
  const live = useRef(photos);
  live.current = photos;

  useEffect(() => () => live.current.forEach((p) => URL.revokeObjectURL(p.previewUrl)), []);

  const addFiles = useCallback(
    async (files: FileList | null, room: number): Promise<LocalPhoto[]> => {
      const added: LocalPhoto[] = [];
      if (!files?.length) return added;
      setError(null);
      setProcessing(true);
      const list = Array.from(files).slice(0, Math.max(0, room));
      if (files.length > room) setError(t("maxPhotos", { n: max }));
      for (const file of list) {
        try {
          const exif = await extractExifBeforeCompression(file);
          const c = await compressImageToCanvas(file);
          const item: LocalPhoto = {
            localId: uuid(),
            blob: c.blob,
            previewUrl: c.previewUrl,
            width: c.width,
            height: c.height,
            exif_lat: exif.exifLat,
            exif_lng: exif.exifLng,
            exif_captured_at: exif.exifCapturedAt,
            status: "pending",
            progress: 0,
          };
          added.push(item);
          live.current = [...live.current, item];
          setPhotos((prev) => [...prev, item]);
        } catch (err) {
          setError(err instanceof Error && err.message === "PHOTO_TOO_LARGE" ? t("photoTooLarge") : t("photoFailed"));
        }
      }
      setProcessing(false);
      return added;
    },
    [t, max],
  );

  const remove = useCallback((localId: string) => {
    setPhotos((prev) => {
      const found = prev.find((p) => p.localId === localId);
      if (found) URL.revokeObjectURL(found.previewUrl);
      return prev.filter((p) => p.localId !== localId);
    });
  }, []);

  const patch = useCallback((localId: string, change: Partial<LocalPhoto>) => {
    setPhotos((prev) => prev.map((p) => (p.localId === localId ? { ...p, ...change } : p)));
  }, []);

  const clear = useCallback(() => {
    setPhotos((prev) => {
      prev.forEach((p) => URL.revokeObjectURL(p.previewUrl));
      return [];
    });
  }, []);

  /** Replace the list with stored photos (draft restore / editing a queued point). */
  const seed = useCallback((stored: { id: string; blob: Blob; width: number; height: number; exif_lat: number | null; exif_lng: number | null; exif_captured_at: string | null }[]) => {
    const items: LocalPhoto[] = stored.map((s) => ({
      localId: s.id,
      blob: s.blob,
      previewUrl: URL.createObjectURL(s.blob),
      width: s.width,
      height: s.height,
      exif_lat: s.exif_lat,
      exif_lng: s.exif_lng,
      exif_captured_at: s.exif_captured_at,
      status: "pending",
      progress: 0,
    }));
    setPhotos((prev) => {
      prev.forEach((p) => URL.revokeObjectURL(p.previewUrl));
      return items;
    });
    live.current = items;
  }, []);

  return { photos, processing, error, addFiles, remove, patch, clear, seed, live };
}

/** Camera + gallery buttons; 44 px targets. */
export function PhotoPickButtons({
  disabled, onFiles, processing, room,
}: { disabled?: boolean; onFiles: (f: FileList | null) => void; processing: boolean; room: number }) {
  const { t } = useT();
  const off = disabled || processing || room <= 0;
  const labelCls = (primary: boolean) =>
    cx(
      primary ? btn.primary : btn.secondary,
      "cursor-pointer focus-within:ring-2 focus-within:ring-emerald-500 focus-within:ring-offset-2",
      off && "opacity-50 pointer-events-none",
    );
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className={labelCls(true)}>
        <Camera size={18} aria-hidden />
        {t("takePhoto")}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          capture="environment"
          className="sr-only"
          disabled={off}
          onChange={(e) => {
            onFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </label>
      <label className={labelCls(false)}>
        <ImagePlus size={18} aria-hidden />
        {t("choosePhotos")}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          className="sr-only"
          disabled={off}
          onChange={(e) => {
            onFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </label>
      {processing && (
        <span className="inline-flex items-center gap-1.5 text-sm text-slate-600" role="status">
          <Spinner size={16} /> {t("compressing")}
        </span>
      )}
    </div>
  );
}

export function LocalPhotoGrid({
  photos, onRemove, onRetry,
}: { photos: LocalPhoto[]; onRemove?: (id: string) => void; onRetry?: (p: LocalPhoto) => void }) {
  const { t } = useT();
  if (!photos.length) return null;
  return (
    <ul className="grid grid-cols-3 sm:grid-cols-4 gap-2" aria-live="polite">
      {photos.map((p) => (
        <li key={p.localId} className="relative rounded-xl overflow-hidden border border-slate-200 bg-slate-100 aspect-square">
          <img src={p.previewUrl} alt="" className="w-full h-full object-cover" />
          {onRemove && (p.status === "pending" || p.status === "error") && (
            <button
              type="button"
              onClick={() => onRemove(p.localId)}
              className="absolute top-1 right-1 w-9 h-9 rounded-full bg-slate-900/70 text-white flex items-center justify-center hover:bg-slate-900"
              aria-label={t("deletePhoto")}
            >
              <X size={18} />
            </button>
          )}
          <div className="absolute inset-x-0 bottom-0 p-1.5 bg-gradient-to-t from-slate-900/80 to-transparent">
            {p.status === "uploading" && <ProgressBar value={p.progress} label={t("uploading")} />}
            {p.status === "done" && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-white">
                <CheckCircle2 size={13} /> {t("uploaded")}
              </span>
            )}
            {p.status === "queued" && <span className="text-[11px] font-semibold text-amber-200">{t("waiting")}</span>}
            {p.status === "error" && onRetry && (
              <button type="button" onClick={() => onRetry(p)} className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-100 underline min-h-6" title={p.error}>
                <RotateCcw size={13} /> {t("retryUpload")}
              </button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

// ------------------------------------------------------------------ gallery + lightbox

export function PhotoGallery({
  photos, onDelete, canEdit,
}: { photos: Photo[]; onDelete?: (p: Photo) => void; canEdit: boolean }) {
  const [open, setOpen] = useState<number | null>(null);
  const { t } = useT();
  if (!photos.length) return null;
  return (
    <>
      <ul className="grid grid-cols-3 sm:grid-cols-4 gap-2">
        {photos.map((p, i) => (
          <li key={p.id} className="relative aspect-square rounded-xl overflow-hidden bg-slate-100 border border-slate-200">
            <button
              type="button"
              className="w-full h-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              onClick={() => setOpen(i)}
              aria-label={`${p.filename} — ${t("photoOf", { a: i + 1, b: photos.length })}`}
            >
              {p.view_url || p.thumb_url ? (
                <img src={p.thumb_url ?? p.view_url ?? ""} alt={p.filename} loading="lazy" className="w-full h-full object-cover" />
              ) : (
                <span className="text-xs text-slate-500">{p.filename}</span>
              )}
            </button>
            <span className="absolute left-1 bottom-1 rounded-md bg-slate-900/70 text-white text-[10px] px-1.5 py-0.5 pointer-events-none">
              {p.filename}
            </span>
          </li>
        ))}
      </ul>
      {open !== null && photos[open] && (
        <Lightbox
          photos={photos}
          index={open}
          onIndex={setOpen}
          onClose={() => setOpen(null)}
          onDelete={
            canEdit && onDelete
              ? (p) => {
                  setOpen(null);
                  onDelete(p);
                }
              : undefined
          }
        />
      )}
    </>
  );
}

/** What the lightbox needs of a photo (survey photos, or street-level photos from outside sources). */
export type LightboxPhoto = Pick<Photo, "id" | "filename" | "view_url" | "caption">;

export function Lightbox<P extends LightboxPhoto>({
  photos, index, onIndex, onClose, onDelete, extraAction, hideDownload,
}: {
  photos: P[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
  onDelete?: (p: P) => void;
  /** Optional link/button for the header (e.g. "open on KartaView"). */
  extraAction?: (p: P) => React.ReactNode;
  /** Hide the download link (photos from outside sources link to their page instead). */
  hideDownload?: boolean;
}) {
  const { t } = useT();
  const photo = photos[index];
  const ref = useRef<HTMLDivElement>(null);
  const touchX = useRef<number | null>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  // Escape closes only the lightbox (topmost overlay), not the sheet underneath.
  useOverlay(true, ref, onClose, {
    autoFocus: false,
    onKey: (e) => {
      if (e.key === "ArrowRight") onIndex(Math.min(photos.length - 1, index + 1));
      if (e.key === "ArrowLeft") onIndex(Math.max(0, index - 1));
    },
  });
  return createPortal(
    <div
      ref={ref}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={t("photoOf", { a: index + 1, b: photos.length })}
      className="fixed inset-0 z-[8000] bg-black/95 flex flex-col outline-none"
      onTouchStart={(e) => (touchX.current = e.touches[0].clientX)}
      onTouchEnd={(e) => {
        if (touchX.current === null) return;
        const dx = e.changedTouches[0].clientX - touchX.current;
        if (dx < -50) onIndex(Math.min(photos.length - 1, index + 1));
        if (dx > 50) onIndex(Math.max(0, index - 1));
        touchX.current = null;
      }}
    >
      <div className="flex items-center gap-2 px-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 text-white">
        <div className="flex-1 min-w-0">
          <div className="font-semibold truncate">{photo.filename}</div>
          <div className="text-xs text-white/70">{t("photoOf", { a: index + 1, b: photos.length })}</div>
        </div>
        {extraAction?.(photo)}
        {photo.view_url && !hideDownload && (
          <a href={photo.view_url} target="_blank" rel="noreferrer" download={photo.filename} className="min-h-11 px-3 inline-flex items-center rounded-xl text-sm font-semibold hover:bg-white/10">
            {t("download")}
          </a>
        )}
        {onDelete && (
          <button type="button" onClick={() => onDelete(photo)} className="w-11 h-11 rounded-xl inline-flex items-center justify-center hover:bg-white/10" aria-label={t("deletePhoto")}>
            <Trash2 size={20} />
          </button>
        )}
        <button type="button" onClick={onClose} className="w-11 h-11 rounded-xl inline-flex items-center justify-center hover:bg-white/10" aria-label={t("close")}>
          <X size={24} />
        </button>
      </div>
      <div className="flex-1 min-h-0 flex items-center justify-center relative px-2">
        {photo.view_url && <img src={photo.view_url} alt={photo.caption ?? photo.filename} className="max-w-full max-h-full object-contain" />}
        {index > 0 && (
          <button type="button" onClick={() => onIndex(index - 1)} className="absolute left-2 w-12 h-12 rounded-full bg-white/15 text-white flex items-center justify-center hover:bg-white/25" aria-label={t("prev")}>
            <ChevronLeft size={28} />
          </button>
        )}
        {index < photos.length - 1 && (
          <button type="button" onClick={() => onIndex(index + 1)} className="absolute right-2 w-12 h-12 rounded-full bg-white/15 text-white flex items-center justify-center hover:bg-white/25" aria-label={t("next")}>
            <ChevronRight size={28} />
          </button>
        )}
      </div>
      {photo.caption && <p className="text-white/90 text-sm text-center px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{photo.caption}</p>}
      <div className="h-[max(0.75rem,env(safe-area-inset-bottom))]" />
    </div>,
    document.body,
  );
}

import { useEffect, useState } from "react";
import { ExternalLink, Eye, EyeOff, Image as ImageIcon } from "lucide-react";
import * as api from "../projectsApi";
import type { StreetPhoto } from "../types";
import { useT } from "../strings";
import { fmtDate } from "../format";
import { btn, cx } from "../components/ui";
import { Lightbox, type LightboxPhoto } from "./photos";

const RADIUS_M = 80;

/** Google Maps (app or site) opened at the nearest Street View panorama to a point — no key needed. */
export const streetViewUrl = (lat: number, lng: number) =>
  `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat.toFixed(6)},${lng.toFixed(6)}`;

/** Embed URL for the Maps Embed API (free; the key is browser-side and referrer-restricted). */
const embedUrl = (key: string, lat: number, lng: number, lang: "TH" | "EN") =>
  `https://www.google.com/maps/embed/v1/streetview?key=${encodeURIComponent(key)}&location=${lat.toFixed(6)},${lng.toFixed(6)}` +
  `&fov=90&language=${lang === "TH" ? "th" : "en"}&region=TH`;

type ViewerPhoto = LightboxPhoto & { src: StreetPhoto };

/**
 * Street-level views of a spot: a Google Street View link (and an inline 360° panorama when the
 * embed key is configured) plus nearby community street photos from KartaView.
 */
export default function StreetViewPanel({ lat, lng, compact }: { lat: number; lng: number; compact?: boolean }) {
  const { t, lang } = useT();
  const [embedKey, setEmbedKey] = useState<string | null>(null);
  const [show360, setShow360] = useState(false);
  const [photos, setPhotos] = useState<StreetPhoto[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    api.getExternalConfig().then((c) => alive && setEmbedKey(c.maps_embed_key)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    setPhotos(null);
    setFailed(false);
    setShow360(false);
    api
      .getStreetPhotos(lat, lng, RADIUS_M)
      .then((r) => alive && setPhotos(r.photos))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [lat, lng]);

  const viewer: ViewerPhoto[] = (photos ?? []).map((p) => ({
    id: p.id,
    filename: t("streetPhotoMeta", { d: Math.round(p.distance_m), date: p.taken_at ? fmtDate(p.taken_at.slice(0, 10), lang) : "–" }),
    view_url: p.image_url,
    caption: "© KartaView contributors · CC BY-SA 4.0",
    src: p,
  }));

  return (
    <section className="space-y-3" aria-label={t("streetPhotos")} data-testid="street-view">
      <div className="flex flex-wrap gap-2">
        <a className={btn.secondary} href={streetViewUrl(lat, lng)} target="_blank" rel="noreferrer" data-testid="street-view-link">
          <Eye size={18} aria-hidden /> {t("streetView")}
          <ExternalLink size={14} className="text-slate-400" aria-hidden />
        </a>
        {embedKey && (
          <button type="button" className={btn.secondary} onClick={() => setShow360((v) => !v)} aria-expanded={show360} data-testid="street-view-360">
            {show360 ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />} {show360 ? t("streetViewHide") : t("streetView360")}
          </button>
        )}
      </div>
      {embedKey && show360 && (
        <div className="space-y-1">
          <iframe
            title={t("streetView")}
            src={embedUrl(embedKey, lat, lng, lang)}
            className={cx("w-full rounded-xl border border-slate-200 bg-slate-100", compact ? "h-56" : "h-64 sm:h-80")}
            loading="lazy"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            data-testid="street-view-iframe"
          />
          <p className="text-xs text-slate-500">{t("streetViewNote")}</p>
        </div>
      )}

      <div>
        <h3 className="text-sm font-bold text-slate-800 flex items-center gap-1.5">
          <ImageIcon size={16} className="text-slate-500" aria-hidden /> {t("streetPhotos")}
          {photos && photos.length > 0 && <span className="font-semibold text-slate-500">({photos.length})</span>}
        </h3>
        {failed ? (
          <p className="text-xs text-slate-500 mt-1">{t("streetPhotosFailed")}</p>
        ) : photos === null ? (
          <div className="flex gap-2 mt-2" aria-hidden>
            {[0, 1, 2].map((i) => <div key={i} className="w-28 h-20 rounded-lg bg-slate-100 animate-pulse" />)}
          </div>
        ) : photos.length === 0 ? (
          <p className="text-xs text-slate-500 mt-1">{t("streetPhotosNone", { r: RADIUS_M })}</p>
        ) : (
          <>
            <ul className="flex gap-2 mt-2 overflow-x-auto pb-1 snap-x" data-testid="street-photos">
              {viewer.map((p, i) => (
                <li key={p.id} className="shrink-0 snap-start">
                  <button
                    type="button"
                    onClick={() => setOpen(i)}
                    className="block w-28 rounded-lg overflow-hidden border border-slate-200 bg-slate-100 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    aria-label={p.filename}
                  >
                    <img src={p.src.thumb_url} alt="" loading="lazy" className="w-28 h-20 object-cover" />
                    <span className="block px-1.5 py-1 text-[11px] leading-tight text-slate-600">{Math.round(p.src.distance_m)} {t("m")}</span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="text-[11px] text-slate-400 mt-1">© KartaView contributors · CC BY-SA 4.0</p>
          </>
        )}
      </div>

      {open !== null && viewer[open] && (
        <Lightbox
          photos={viewer}
          index={open}
          onIndex={setOpen}
          onClose={() => setOpen(null)}
          hideDownload
          extraAction={(p) =>
            p.src.page_url ? (
              <a href={p.src.page_url} target="_blank" rel="noreferrer" className="min-h-11 px-3 inline-flex items-center gap-1 rounded-xl text-sm font-semibold hover:bg-white/10">
                {t("openOnKartaView")} <ExternalLink size={14} aria-hidden />
              </a>
            ) : null
          }
        />
      )}
    </section>
  );
}

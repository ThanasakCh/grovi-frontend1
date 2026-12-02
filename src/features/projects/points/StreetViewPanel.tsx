import { useEffect, useState } from "react";
import { ExternalLink, Eye, EyeOff, Image as ImageIcon } from "lucide-react";
import * as api from "../projectsApi";
import type { StreetPhoto } from "../types";
import { useT } from "../strings";
import { fmtDate } from "../format";
import { btn, cx } from "../components/ui";
import { Lightbox, type LightboxPhoto } from "./photos";

const RADIUS_M = 80;

/** Official Google Street View panorama near a point (never a photo sphere uploaded by the public). */
interface GooglePano {
  pano: string;
  date: string | null;
  distanceM: number;
}

/**
 * Asks Street View for the nearest panorama taken by Google itself (source=google; "outdoor" still
 * returned a member of the public's indoor photo sphere) and double-checks that its copyright is Google's:
 * "nearest panorama" otherwise includes 360° photos people upload, even inside private homes.
 * Metadata requests are free. Any failure (key not allowed, nothing nearby) means "no Google view".
 */
/** A panorama to show, "none" (Google has no own imagery here), or "error" (the check itself failed). */
type PanoResult = GooglePano | "none" | "error";

async function findGooglePano(key: string, lat: number, lng: number, radiusM: number): Promise<PanoResult> {
  const url =
    `https://maps.googleapis.com/maps/api/streetview/metadata?location=${lat.toFixed(6)},${lng.toFixed(6)}` +
    `&radius=${radiusM}&source=google&key=${encodeURIComponent(key)}`;
  try {
    const r = await fetch(url);
    if (!r.ok) return "error";
    const m = await r.json();
    if (m?.status === "ZERO_RESULTS" || m?.status === "NOT_FOUND") return "none";
    if (m?.status !== "OK" || !m.pano_id) return "error"; // e.g. REQUEST_DENIED: key not allowed
    if (!/^\s*©?\s*(\d{4}\s*)?Google\s*$/i.test(String(m.copyright ?? ""))) return "none";
    const plat = Number(m.location?.lat), plng = Number(m.location?.lng);
    const distanceM = Number.isFinite(plat) && Number.isFinite(plng) ? haversineM(lat, lng, plat, plng) : 0;
    return distanceM <= radiusM ? { pano: String(m.pano_id), date: m.date ?? null, distanceM } : "none";
  } catch {
    return "error";
  }
}

function haversineM(lat1: number, lng1: number, lat2: number, lng2: number) {
  const r = 6371008.8, rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(a));
}

const panoLinkUrl = (pano: string) => `https://www.google.com/maps/@?api=1&map_action=pano&pano=${encodeURIComponent(pano)}`;
const panoEmbedUrl = (key: string, pano: string, lang: "TH" | "EN") =>
  `https://www.google.com/maps/embed/v1/streetview?key=${encodeURIComponent(key)}&pano=${encodeURIComponent(pano)}` +
  `&fov=90&language=${lang === "TH" ? "th" : "en"}&region=TH`;

type ViewerPhoto = LightboxPhoto & { src: StreetPhoto };

/**
 * Street-level views of a spot: a Google Street View link (and an inline 360° panorama when the
 * embed key is configured) plus nearby community street photos from KartaView.
 */
export default function StreetViewPanel({ lat, lng, compact }: { lat: number; lng: number; compact?: boolean }) {
  const { t, lang } = useT();
  const [embedKey, setEmbedKey] = useState<string | null>(null);
  const [keyChecked, setKeyChecked] = useState(false);
  // undefined = checking; null = no key configured (Google section hidden)
  const [gpano, setGpano] = useState<PanoResult | null | undefined>(undefined);
  const [show360, setShow360] = useState(false);
  const [photos, setPhotos] = useState<StreetPhoto[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    api
      .getExternalConfig()
      .then((c) => alive && setEmbedKey(c.maps_embed_key))
      .catch(() => undefined)
      .finally(() => alive && setKeyChecked(true));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!keyChecked) return;
    let alive = true;
    setGpano(undefined);
    if (!embedKey) {
      setGpano(null);
      return;
    }
    findGooglePano(embedKey, lat, lng, RADIUS_M).then((p) => alive && setGpano(p));
    return () => {
      alive = false;
    };
  }, [keyChecked, embedKey, lat, lng]);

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
      {gpano === undefined ? (
        <div className="h-11 w-40 rounded-xl bg-slate-100 animate-pulse" aria-hidden />
      ) : gpano === null ? null : gpano === "none" ? (
        <p className="text-xs text-slate-500" data-testid="street-view-none">{t("streetViewNone", { r: RADIUS_M })}</p>
      ) : gpano === "error" ? (
        <p className="text-xs text-amber-700" data-testid="street-view-error">{t("streetViewCheckFailed")}</p>
      ) : (
        <div className="space-y-1">
          <div className="flex flex-wrap gap-2">
            <a className={btn.secondary} href={panoLinkUrl(gpano.pano)} target="_blank" rel="noreferrer" data-testid="street-view-link">
              <Eye size={18} aria-hidden /> {t("streetView")}
              <ExternalLink size={14} className="text-slate-400" aria-hidden />
            </a>
            <button type="button" className={btn.secondary} onClick={() => setShow360((v) => !v)} aria-expanded={show360} data-testid="street-view-360">
              {show360 ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />} {show360 ? t("streetViewHide") : t("streetView360")}
            </button>
          </div>
          <p className="text-xs text-slate-500">{t("streetViewMeta", { d: Math.round(gpano.distanceM), date: gpano.date ?? "–" })}</p>
        </div>
      )}
      {embedKey && gpano && typeof gpano === "object" && show360 && (
        <div className="space-y-1">
          <iframe
            title={t("streetView")}
            src={panoEmbedUrl(embedKey, gpano.pano, lang)}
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

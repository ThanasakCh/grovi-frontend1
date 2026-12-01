import { useEffect, useRef, useState } from "react";
import maplibregl, { type GeoJSONSource } from "maplibre-gl";
import * as turf from "@turf/turf";
import "maplibre-gl/dist/maplibre-gl.css";
import { Crosshair, RotateCcw } from "lucide-react";
import { useT } from "../strings";
import type { Layer } from "../types";
import { btn, cx } from "../components/ui";
import { projectMapStyle, readBasemapPreference, setProjectBasemap } from "../map/basemaps";
import { openRasterLayer, transformRequest, type RasterHandle } from "../map/rasterSource";
import { distanceM } from "../../survey/gpsMath";

export interface RefineResult {
  lat: number;
  lng: number;
}

function storedVisibility(projectId: string): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(`pw-map-vis:${projectId}`) ?? "{}");
  } catch {
    return {};
  }
}

/** Ready raster layers (drone orthos / DSMs) that cover the spot and are switched on in the map tab. */
export function rastersAt(layers: Layer[] | null, projectId: string, lat: number, lng: number): Layer[] {
  const vis = storedVisibility(projectId);
  return (layers ?? [])
    .filter((l) => l.kind === "raster" && l.status === "ready" && (vis[l.id] ?? l.visible))
    .filter((l) => !l.bbox || (lng >= l.bbox[0] && lng <= l.bbox[2] && lat >= l.bbox[1] && lat <= l.bbox[3]))
    .sort((a, b) => a.sort_order - b.sort_order);
}

/**
 * Small map centred on the current fix with a fixed crosshair: the user pans until the crosshair
 * sits on the real feature in the drone image. The GPS error ring stays drawn for reference.
 */
export default function RefineMap({
  projectId, start, gps, rasters, onUse, onCancel,
}: {
  projectId: string;
  /** Where the crosshair starts (the current location in the form). */
  start: { lat: number; lng: number };
  /** The GPS fix behind this location: drawn with its error ring, distances are measured from it. */
  gps: { lat: number; lng: number; accuracy_m: number } | null;
  rasters: Layer[];
  onUse: (r: RefineResult) => void;
  onCancel: () => void;
}) {
  const { t } = useT();
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [center, setCenter] = useState(start);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!container.current) return;
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: container.current,
        style: projectMapStyle,
        center: [start.lng, start.lat],
        zoom: rasters.length ? 20 : 19,
        maxZoom: 22.5,
        dragRotate: false,
        pitchWithRotate: false,
        attributionControl: false,
        transformRequest: (url) => transformRequest(url) ?? { url },
      });
    } catch {
      setFailed(true);
      return;
    }
    mapRef.current = map;
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-left");
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-right");

    const handles: RasterHandle[] = [];
    let disposed = false;
    map.on("load", () => {
      map.addLayer({ id: "refine-raster-top", type: "background", layout: { visibility: "none" }, paint: {} });
      const pref = readBasemapPreference();
      setProjectBasemap(map, pref.enabled ? pref.id : "satellite");
      if (gps) {
        const pt = turf.point([gps.lng, gps.lat]);
        map.addSource("refine-gps", {
          type: "geojson",
          data: turf.featureCollection<GeoJSON.Geometry>([turf.circle(pt, Math.max(gps.accuracy_m, 1), { units: "meters", steps: 64 }), pt]),
        });
        map.addLayer({ id: "refine-gps-fill", type: "fill", source: "refine-gps", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": "#3b82f6", "fill-opacity": 0.12 } });
        map.addLayer({ id: "refine-gps-ring", type: "line", source: "refine-gps", filter: ["==", ["geometry-type"], "Polygon"], paint: { "line-color": "#2563eb", "line-width": 2, "line-dasharray": [2, 2] } });
        map.addLayer({ id: "refine-gps-dot", type: "circle", source: "refine-gps", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 5, "circle-color": "#2563eb", "circle-stroke-color": "#fff", "circle-stroke-width": 2 } });
      }
      rasters.forEach((l) => {
        openRasterLayer(projectId, l)
          .then((handle) => {
            if (disposed || !mapRef.current) return handle.dispose();
            handles.push(handle);
            const id = `refine-rl-${l.id}`;
            map.addSource(id, handle.source);
            map.addLayer({ id, type: "raster", source: id, paint: { "raster-opacity": l.opacity ?? 1, "raster-fade-duration": 0 } }, "refine-raster-top");
          })
          .catch(() => undefined);
      });
    });
    // Start with the credits folded: expanded they cover a third of this small map on a phone. MapLibre
    // expands them once the first source's attribution arrives, so fold after the first render.
    map.once("idle", () => map.getContainer().querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show"));
    map.on("move", () => {
      const c = map.getCenter();
      setCenter({ lat: c.lat, lng: c.lng });
    });

    return () => {
      disposed = true;
      handles.forEach((h) => h.dispose());
      map.remove();
      mapRef.current = null;
    };
    // The map is created once per opening; later prop changes do not apply.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const origin = gps ?? start;
  const moved = distanceM([origin.lng, origin.lat], [center.lng, center.lat]);
  const fromStart = distanceM([start.lng, start.lat], [center.lng, center.lat]);
  const far = gps !== null && moved > Math.max(gps.accuracy_m, 5) * 1.5;

  return (
    <div className="rounded-xl border border-slate-300 overflow-hidden bg-white" data-testid="refine-map">
      <p className="px-3 py-2 text-xs text-slate-700 bg-slate-50 border-b border-slate-200">{t("refineHint")}</p>
      <div className="relative h-72 sm:h-96">
        {failed ? (
          <p className="p-4 text-sm text-rose-700">{t("mapFailed")}</p>
        ) : (
          <>
            {/* maplibre-gl.css forces position: relative on the container, so size it with w/h, not inset */}
            <div ref={container} className="w-full h-full" />
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden>
              <Crosshair size={44} strokeWidth={1.75} className="text-white drop-shadow-[0_0_2px_rgba(0,0,0,0.9)]" />
              <span className="absolute w-1.5 h-1.5 rounded-full bg-rose-500 ring-2 ring-white" />
            </div>
          </>
        )}
      </div>
      <div className="p-3 space-y-2 border-t border-slate-200">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-mono text-slate-800">
            {center.lat.toFixed(7)}, {center.lng.toFixed(7)}
          </span>
          <span className={cx("ml-auto font-semibold", far ? "text-amber-800" : "text-slate-600")}>
            {t(gps ? "refineMoved" : "refineMovedStart", { d: moved.toFixed(1) })}
          </span>
        </div>
        {far && <p className="text-xs text-amber-800">{t("refineFar")}</p>}
        <button type="button" className={cx(btn.primary, "w-full")} onClick={() => onUse(center)} disabled={failed}>
          {t("refineUse")}
        </button>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            className={btn.secondary}
            onClick={() => mapRef.current?.easeTo({ center: [start.lng, start.lat], duration: 300 })}
            disabled={failed || fromStart < 0.05}
          >
            <RotateCcw size={16} /> {t("refineReset")}
          </button>
          <button type="button" className={btn.secondary} onClick={onCancel}>
            {t("cancel")}
          </button>
        </div>
      </div>
    </div>
  );
}

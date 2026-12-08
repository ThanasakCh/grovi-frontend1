import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import maplibregl, { type GeoJSONSource } from "maplibre-gl";
import * as turf from "@turf/turf";
import type { FeatureCollection } from "geojson";
import "maplibre-gl/dist/maplibre-gl.css";
import { ArrowLeft, Map as MapIcon } from "lucide-react";
import { useT } from "../strings";
import type { Layer, Point, PointType } from "../types";
import { isHexColor } from "../format";
import { useWorkspace } from "../workspace";
import { btn, cx, useBackGuard, useFeedback, useOverlay } from "../components/ui";
import { errorText, toApiError } from "../projectsApi";
import BasemapPicker from "../map/BasemapPicker";
import { projectMapStyle, readBasemapPreference, saveBasemapPreference, setProjectBasemap, type BasemapPreference } from "../map/basemaps";
import { openRasterLayer, transformRequest, type RasterHandle } from "../map/rasterSource";
import { fetchLayerGeojson } from "../map/geometry";
import { installImageFactory } from "../map/mapImages";
import { colorExpression, parseColorBy } from "../map/colorBy";
import { isShown, readRemoved, readVisibility } from "../map/layerPrefs";
import { distanceM } from "../../survey/gpsMath";

export interface LatLng {
  lat: number;
  lng: number;
}

const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };
const DEFAULT_CENTER: [number, number] = [98.985, 18.785];

/** Layers shown in the map tab on this device (switched on there and not removed from its panel). */
export function visibleLayers(layers: Layer[] | null, projectId: string): Layer[] {
  const vis = readVisibility(projectId);
  const removed = readRemoved(projectId);
  return (layers ?? [])
    .filter((l) => isShown(l, vis, removed) && (l.kind === "vector" || l.status === "ready"))
    .sort((a, b) => a.sort_order - b.sort_order);
}

const covers = (l: Layer, p: LatLng) => !l.bbox || (p.lng >= l.bbox[0] && p.lng <= l.bbox[2] && p.lat >= l.bbox[1] && p.lat <= l.bbox[3]);

/**
 * Add the project's visible layers (drone rasters, vector layers) and survey points to a map that has
 * finished loading. Rasters are only opened when they cover `focus` (or always when focus is null).
 * Returns a disposer for the raster handles.
 */
export function addProjectOverlays(
  map: maplibregl.Map,
  opts: {
    projectId: string; layers: Layer[]; points: Point[] | null; excludePointId?: string | null; focus: LatLng | null; withPoints?: boolean;
    /** A vector layer that could not be loaded (not cached: the next opening of this map tries again). */
    onLayerError?: (layer: Layer, err: unknown) => void;
  },
): () => void {
  const handles: RasterHandle[] = [];
  let disposed = false;
  map.addLayer({ id: "ov-raster-top", type: "background", layout: { visibility: "none" }, paint: {} });
  map.addLayer({ id: "ov-vector-top", type: "background", layout: { visibility: "none" }, paint: {} });
  for (const l of opts.layers) {
    if (l.kind === "raster") {
      if (opts.focus && !covers(l, opts.focus)) continue;
      openRasterLayer(opts.projectId, l)
        .then((handle) => {
          if (disposed) return handle.dispose();
          handles.push(handle);
          const id = `ov-rl-${l.id}`;
          map.addSource(id, handle.source);
          map.addLayer({ id, type: "raster", source: id, paint: { "raster-opacity": l.opacity ?? l.style?.opacity ?? 1, "raster-fade-duration": 0 } }, "ov-raster-top");
        })
        .catch(() => undefined);
    } else {
      const id = `ov-vl-${l.id}`;
      const single = l.style?.color && isHexColor(l.style.color) ? l.style.color : "#f59e0b";
      // Same colours as the map tab: per class when the layer is coloured by an attribute.
      const rule = parseColorBy(l.style, single);
      const color = rule ? colorExpression(rule) : single;
      map.addSource(id, { type: "geojson", data: EMPTY });
      map.addLayer({ id: `${id}-fill`, type: "fill", source: id, filter: ["in", ["geometry-type"], ["literal", ["Polygon", "MultiPolygon"]]], paint: { "fill-color": color, "fill-opacity": (l.style?.fill_opacity ?? 0.2) * 0.7 } }, "ov-vector-top");
      map.addLayer({ id: `${id}-line`, type: "line", source: id, filter: ["in", ["geometry-type"], ["literal", ["LineString", "MultiLineString", "Polygon", "MultiPolygon"]]], layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": color, "line-width": l.style?.width ?? 3 } }, "ov-vector-top");
      map.addLayer({ id: `${id}-circle`, type: "circle", source: id, filter: ["in", ["geometry-type"], ["literal", ["Point", "MultiPoint"]]], paint: { "circle-radius": 5, "circle-color": color, "circle-stroke-color": "#fff", "circle-stroke-width": 1.5 } }, "ov-vector-top");
      fetchLayerGeojson(opts.projectId, l)
        .then((fc) => !disposed && (map.getSource(id) as GeoJSONSource | undefined)?.setData(fc))
        .catch((err) => !disposed && opts.onLayerError?.(l, err));
    }
  }
  if (opts.withPoints !== false) {
    const pts = (opts.points ?? []).filter((p) => p.id !== opts.excludePointId);
    map.addSource("ov-pts", {
      type: "geojson",
      data: turf.featureCollection(pts.map((p) => turf.point([p.lng, p.lat], { point_type: p.point_type, code: p.code }))),
    });
    map.addLayer({ id: "ov-pts", type: "symbol", source: "ov-pts", layout: { "icon-image": ["concat", "pt-", ["get", "point_type"]], "icon-allow-overlap": true, "icon-ignore-placement": true } });
    map.addLayer({ id: "ov-pts-label", type: "symbol", source: "ov-pts", minzoom: 16, layout: { "icon-image": ["concat", "lb-", ["get", "code"]], "icon-anchor": "left", "icon-offset": [16, 0], "icon-allow-overlap": false } });
  }
  return () => {
    disposed = true;
    handles.forEach((h) => h.dispose());
  };
}

function Crosshair() {
  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center" aria-hidden>
      <div className="relative w-16 h-16">
        <div className="absolute left-1/2 top-0 bottom-0 w-[3px] -translate-x-1/2 bg-yellow-300 shadow-[0_0_0_1.5px_rgba(0,0,0,0.6)]" />
        <div className="absolute top-1/2 left-0 right-0 h-[3px] -translate-y-1/2 bg-yellow-300 shadow-[0_0_0_1.5px_rgba(0,0,0,0.6)]" />
        <div className="absolute left-1/2 top-1/2 w-4 h-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-yellow-300" />
      </div>
    </div>
  );
}

/**
 * Full-screen "place the pin" view, styled like the map tab's add-point mode: the project's layers and
 * points, a fixed crosshair, tap-to-jump, my-location, and a bottom bar to confirm. Used to place a
 * new point and to move an existing one (the old position stays as a faded marker).
 */
export default function LocationPicker({
  title, start, original, gps, pointType, excludePointId, busy, onUse, onCancel,
}: {
  title: string;
  /** Where the crosshair starts; null = fit the project (and jump to the user's position if available). */
  start: LatLng | null;
  /** The position being replaced: drawn faded, distances are measured from it. */
  original?: LatLng | null;
  /** A GPS fix to show with its error ring. */
  gps?: (LatLng & { accuracy_m: number }) | null;
  pointType?: PointType;
  excludePointId?: string | null;
  busy?: boolean;
  onUse: (p: LatLng) => void;
  onCancel: () => void;
}) {
  const { t } = useT();
  const { project, layers, points } = useWorkspace();
  const { toast } = useFeedback();
  const root = useRef<HTMLDivElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [center, setCenter] = useState<LatLng | null>(start);
  const [failed, setFailed] = useState(false);
  const [basemap, setBasemap] = useState<BasemapPreference>(readBasemapPreference);
  const [basemapOpen, setBasemapOpen] = useState(false);
  const [ready, setReady] = useState(false);

  useOverlay(true, root, onCancel);
  const release = useBackGuard(true, onCancel);
  const close = (fn: () => void) => {
    release().then(fn);
  };

  useEffect(() => {
    if (!container.current) return;
    let map: maplibregl.Map;
    const fallback = (): [number, number] => {
      const pts = points ?? [];
      if (pts.length) {
        const [w, s, e, n] = turf.bbox(turf.featureCollection(pts.map((p) => turf.point([p.lng, p.lat]))));
        return [(w + e) / 2, (s + n) / 2];
      }
      return DEFAULT_CENTER;
    };
    try {
      map = new maplibregl.Map({
        container: container.current,
        style: projectMapStyle,
        center: start ? [start.lng, start.lat] : fallback(),
        zoom: start ? 19 : 15,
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
    const geo = new maplibregl.GeolocateControl({
      positionOptions: { enableHighAccuracy: true, maximumAge: 10_000, timeout: 15_000 },
      trackUserLocation: false,
      showAccuracyCircle: true,
      fitBoundsOptions: { maxZoom: 19 },
    });
    map.addControl(geo, "top-right");
    map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-right");
    installImageFactory(map);
    // The box can change size after creation (drawer animation, rotation): keep the canvas matched.
    const resizer = new ResizeObserver(() => map.resize());
    resizer.observe(container.current);

    let dispose = () => {};
    map.on("load", () => {
      dispose = addProjectOverlays(map, {
        projectId: project.id, layers: visibleLayers(layers, project.id), points, excludePointId, focus: null,
        // Same note as the map tab: the layer name and why.
        onLayerError: (l, err) => !toApiError(err).aborted && toast(`${l.name}: ${errorText(err, t)}`, "error"),
      });
      if (gps) {
        const pt = turf.point([gps.lng, gps.lat]);
        map.addSource("pick-gps", { type: "geojson", data: turf.featureCollection<GeoJSON.Geometry>([turf.circle(pt, Math.max(gps.accuracy_m, 1), { units: "meters", steps: 64 }), pt]) });
        map.addLayer({ id: "pick-gps-fill", type: "fill", source: "pick-gps", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": "#3b82f6", "fill-opacity": 0.12 } });
        map.addLayer({ id: "pick-gps-ring", type: "line", source: "pick-gps", filter: ["==", ["geometry-type"], "Polygon"], paint: { "line-color": "#2563eb", "line-width": 2, "line-dasharray": [2, 2] } });
      }
      if (original) {
        map.addSource("pick-orig", { type: "geojson", data: turf.point([original.lng, original.lat]) });
        map.addLayer({ id: "pick-orig", type: "symbol", source: "pick-orig", layout: { "icon-image": `pt-${pointType ?? "other"}`, "icon-allow-overlap": true, "icon-ignore-placement": true }, paint: { "icon-opacity": 0.45 } });
      }
      setReady(true);
      if (!start) geo.trigger();
    });
    map.on("move", () => {
      const c = map.getCenter();
      setCenter({ lat: c.lat, lng: c.lng });
    });
    map.on("click", (e) => map.easeTo({ center: e.lngLat, duration: 250 }));
    // Fold the credits after the first render (they expand once the first source reports them).
    map.once("idle", () => map.getContainer().querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show"));
    if (!start) setCenter({ lat: map.getCenter().lat, lng: map.getCenter().lng });

    return () => {
      dispose();
      resizer.disconnect();
      map.remove();
      mapRef.current = null;
    };
    // Created once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (ready && mapRef.current) setProjectBasemap(mapRef.current, basemap.enabled ? basemap.id : null);
    saveBasemapPreference(basemap);
  }, [ready, basemap]);

  const moved = original && center ? distanceM([original.lng, original.lat], [center.lng, center.lat]) : null;
  const farFromGps = gps && center ? distanceM([gps.lng, gps.lat], [center.lng, center.lat]) > Math.max(gps.accuracy_m, 5) * 1.5 : false;

  return createPortal(
    <div ref={root} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className="fixed inset-0 z-[5500] flex flex-col bg-slate-800 outline-none print:hidden" data-testid="location-picker">
      <div className="shrink-0 flex items-center gap-2 bg-white border-b border-slate-200 px-2 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))]">
        <button type="button" className={btn.icon} onClick={() => close(onCancel)} aria-label={t("cancel")} disabled={busy}>
          <ArrowLeft size={22} />
        </button>
        <h2 className="flex-1 min-w-0 truncate text-base font-bold text-slate-900">{title}</h2>
      </div>

      <div className="relative flex-1 min-h-0">
        {failed ? (
          <p className="p-4 text-sm text-white">{t("mapFailed")}</p>
        ) : (
          <>
            {/* maplibre-gl.css forces position: relative on the container: size it with w/h */}
            <div ref={container} className="pw-picker w-full h-full" />
            <Crosshair />
            <div className="absolute top-2 left-2 z-10 flex flex-col items-start gap-2 max-w-[calc(100%-4.5rem)]">
              <button type="button" className={cx(btn.secondary, "shadow-md whitespace-nowrap", basemapOpen && "ring-2 ring-emerald-500")} aria-expanded={basemapOpen} onClick={() => setBasemapOpen((v) => !v)}>
                <MapIcon size={18} aria-hidden /> {t("basemapTitle")}
              </button>
              {basemapOpen && <BasemapPicker id="pick-basemap" value={basemap} onChange={setBasemap} onClose={() => setBasemapOpen(false)} />}
            </div>
          </>
        )}
      </div>

      <div className="bg-white border-t border-slate-200 p-3 space-y-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))]">
        <div className="max-w-md mx-auto space-y-2">
          <p className="text-xs text-slate-600">{t("pickHint")}</p>
          <div className="flex items-center gap-2 text-xs">
            <span className="font-mono text-slate-800">{center ? `${center.lat.toFixed(7)}, ${center.lng.toFixed(7)}` : "–"}</span>
            {moved !== null && <span className="ml-auto font-semibold text-slate-600">{t("refineMovedStart", { d: moved.toFixed(1) })}</span>}
          </div>
          {farFromGps && <p className="text-xs text-amber-800">{t("refineFar")}</p>}
          <div className="flex gap-2">
            <button type="button" className={cx(btn.secondary, "flex-1")} onClick={() => close(onCancel)} disabled={busy}>
              {t("cancel")}
            </button>
            <button type="button" className={cx(btn.primary, "flex-[2] text-base")} disabled={!center || failed || busy} onClick={() => center && close(() => onUse(center))}>
              {t("useThisSpot")}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

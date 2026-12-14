import { useEffect, useRef, useState } from "react";
import maplibregl, { type GeoJSONSource } from "maplibre-gl";
import * as turf from "@turf/turf";
import "maplibre-gl/dist/maplibre-gl.css";
import { Move, Spline } from "lucide-react";
import { useT } from "../strings";
import type { PointShape, PointType } from "../types";
import { POINT_TYPE_STYLE } from "../format";
import { useWorkspace } from "../workspace";
import { projectMapStyle, readBasemapPreference, setProjectBasemap } from "../map/basemaps";
import { transformRequest } from "../map/rasterSource";
import { installImageFactory } from "../map/mapImages";
import { addProjectOverlays, visibleLayers, type LatLng } from "./LocationPicker";

/**
 * Small, non-interactive map in the point form showing where the pin is (with the drone image and the
 * project's layers). Tapping it opens the full-screen picker.
 */
export default function LocationPreview({
  at, pointType, excludePointId, onOpen, disabled, area,
}: {
  at: LatLng; pointType: PointType; excludePointId?: string | null; onOpen: () => void; disabled?: boolean;
  /** A drawn area ("วาดพื้นที่" form): drawn in the type colour and framed; the button reshapes it on the map. */
  area?: PointShape | null;
}) {
  const { t } = useT();
  const { project, layers, points } = useWorkspace();
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!container.current) return;
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: container.current,
        style: projectMapStyle,
        center: [at.lng, at.lat],
        zoom: 18.5,
        maxZoom: 22,
        interactive: false,
        attributionControl: false,
        transformRequest: (url) => transformRequest(url) ?? { url },
      });
    } catch {
      setFailed(true);
      return;
    }
    mapRef.current = map;
    installImageFactory(map);
    // The box can change size after creation (drawer animation, rotation): keep the canvas matched.
    const resizer = new ResizeObserver(() => map.resize());
    resizer.observe(container.current);
    let dispose = () => {};
    map.on("load", () => {
      const pref = readBasemapPreference();
      setProjectBasemap(map, pref.enabled ? pref.id : "satellite");
      dispose = addProjectOverlays(map, {
        projectId: project.id, layers: visibleLayers(layers, project.id), points, excludePointId, focus: at,
      });
      if (area) {
        map.addSource("pv-area", { type: "geojson", data: { type: "Feature", properties: {}, geometry: area } });
        const color = POINT_TYPE_STYLE[pointType]?.color ?? "#64748b";
        map.addLayer({ id: "pv-area-fill", type: "fill", source: "pv-area", paint: { "fill-color": color, "fill-opacity": 0.3 } });
        map.addLayer({ id: "pv-area-casing", type: "line", source: "pv-area", layout: { "line-join": "round" }, paint: { "line-color": "#ffffff", "line-width": 6 } });
        map.addLayer({ id: "pv-area-line", type: "line", source: "pv-area", layout: { "line-join": "round" }, paint: { "line-color": color, "line-width": 3 } });
        const [w, s2, e, n] = turf.bbox(area);
        map.fitBounds([[w, s2], [e, n]], { padding: 28, maxZoom: 20, duration: 0 });
        setReady(true);
        return;
      }
      map.addSource("pv-pin", { type: "geojson", data: turf.point([at.lng, at.lat], { point_type: pointType }) });
      map.addLayer({ id: "pv-pin", type: "symbol", source: "pv-pin", layout: { "icon-image": ["concat", "pt-", ["get", "point_type"], "-sel"], "icon-allow-overlap": true, "icon-ignore-placement": true } });
      setReady(true);
    });
    return () => {
      dispose();
      resizer.disconnect();
      map.remove();
      mapRef.current = null;
    };
    // Created once; position/type updates are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    if (area) {
      const color = POINT_TYPE_STYLE[pointType]?.color ?? "#64748b";
      if (map.getLayer("pv-area-fill")) map.setPaintProperty("pv-area-fill", "fill-color", color);
      if (map.getLayer("pv-area-line")) map.setPaintProperty("pv-area-line", "line-color", color);
      return;
    }
    (map.getSource("pv-pin") as GeoJSONSource | undefined)?.setData(turf.point([at.lng, at.lat], { point_type: pointType }));
    map.jumpTo({ center: [at.lng, at.lat] });
  }, [ready, at.lat, at.lng, pointType]);

  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={disabled}
      className="group relative block w-full h-40 sm:h-48 overflow-hidden rounded-xl border border-slate-300 bg-slate-200 text-left focus:outline-none focus:ring-2 focus:ring-emerald-500"
      aria-label={area ? t("arReshapeOnMap") : t("movePin")}
      data-testid={area ? "area-preview" : "location-preview"}
    >
      {failed ? <span className="p-3 block text-sm text-slate-600">{t("mapFailed")}</span> : <div ref={container} className="w-full h-full pointer-events-none" />}
      <span className="absolute right-2 bottom-2 inline-flex items-center gap-1.5 rounded-full bg-white/95 px-3 py-1.5 text-xs font-semibold text-slate-800 shadow">
        {area ? <><Spline size={14} aria-hidden /> {t("arReshapeOnMap")}</> : <><Move size={14} aria-hidden /> {t("tapToMovePin")}</>}
      </span>
    </button>
  );
}

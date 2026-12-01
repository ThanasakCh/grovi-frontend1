import { useEffect, useRef, useState } from "react";
import maplibregl, { type GeoJSONSource } from "maplibre-gl";
import * as turf from "@turf/turf";
import "maplibre-gl/dist/maplibre-gl.css";
import { Move } from "lucide-react";
import { useT } from "../strings";
import type { PointType } from "../types";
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
  at, pointType, excludePointId, onOpen, disabled,
}: { at: LatLng; pointType: PointType; excludePointId?: string | null; onOpen: () => void; disabled?: boolean }) {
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
    (map.getSource("pv-pin") as GeoJSONSource | undefined)?.setData(turf.point([at.lng, at.lat], { point_type: pointType }));
    map.jumpTo({ center: [at.lng, at.lat] });
  }, [ready, at.lat, at.lng, pointType]);

  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={disabled}
      className="group relative block w-full h-40 sm:h-48 overflow-hidden rounded-xl border border-slate-300 bg-slate-200 text-left focus:outline-none focus:ring-2 focus:ring-emerald-500"
      aria-label={t("movePin")}
      data-testid="location-preview"
    >
      {failed ? <span className="p-3 block text-sm text-slate-600">{t("mapFailed")}</span> : <div ref={container} className="w-full h-full pointer-events-none" />}
      <span className="absolute right-2 bottom-2 inline-flex items-center gap-1.5 rounded-full bg-white/95 px-3 py-1.5 text-xs font-semibold text-slate-800 shadow">
        <Move size={14} aria-hidden /> {t("tapToMovePin")}
      </span>
    </button>
  );
}

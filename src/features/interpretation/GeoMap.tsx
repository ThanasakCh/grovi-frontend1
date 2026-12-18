import { useEffect, useRef, useState } from "react";
import maplibregl, { type GeoJSONSource, type ImageSource, type Map as MlMap, type StyleSpecification } from "maplibre-gl";
import type { Feature, FeatureCollection } from "geojson";
import type { AreaFeature, AreaResult, Polygon } from "./types";
import { bboxOf, closeRing } from "./logic/geo";
import { cx } from "./ui";
import { Loader2 } from "lucide-react";
import { useIT } from "./strings";

// Satellite map for the workbench: Esri World Imagery (as the projects map) + place labels. Draws the item's plot
// outline or point, shapes being drawn, shapes waiting to be added, and area results coloured by class group.

const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services";
const STYLE: StyleSpecification = {
  version: 8,
  sources: {
    imagery: {
      type: "raster",
      tiles: [`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`],
      tileSize: 256,
      maxzoom: 19,
      attribution: "Esri, Vantor, Earthstar Geographics, and the GIS User Community",
    },
    labels: {
      type: "raster",
      tiles: [`${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`],
      tileSize: 256,
      maxzoom: 19,
      attribution: "Esri, HERE, Garmin, OpenStreetMap contributors",
    },
  },
  layers: [
    { id: "bg", type: "background", paint: { "background-color": "#2b3138" } },
    { id: "imagery", type: "raster", source: "imagery" },
    { id: "labels", type: "raster", source: "labels", paint: { "raster-opacity": 0.85 } },
  ],
};

const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };

/** Diagonal hatching (white, half transparent) laid over the group colour of polygons answered at group level only. */
function hatchImage(size = 8) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      if ((x + y) % size > 1) continue;
      const i = (y * size + x) * 4;
      data.set([255, 255, 255, 190], i);
    }
  return { width: size, height: size, data };
}
/** Thailand, when there is nothing to frame. */
const TH_BOUNDS: [number, number, number, number] = [97.3, 5.6, 105.7, 20.5];

export interface GeoMapProps {
  className?: string;
  outline?: Polygon | null;
  point?: [number, number] | null;
  /** Corners being drawn (open ring) and the live box/polygon. */
  drawing?: number[][] | null;
  drawClosed?: boolean;
  pendingPoints?: [number, number][];
  pendingPlots?: Polygon[];
  area?: AreaResult | null;
  /** Tier and colour of an area polygon (class / group / unsure, see logic/tiers.ts). */
  areaStyle?: (props: AreaFeature["properties"]) => { level: "class" | "group" | "unsure"; color: string };
  /** Area polygons as outlines only (the imagery stays fully visible). */
  outlinesOnly?: boolean;
  /** A georeferenced picture laid over the basemap and under every shape (area season pictures). */
  image?: { url: string; corners: [number, number][]; opacity: number } | null;
  /** Called when the picture could not be loaded (for example an expired link). */
  onImageError?: () => void;
  onMapClick?: (lonLat: [number, number]) => void;
  onAreaFeatureClick?: (props: Record<string, unknown>, lonLat: [number, number]) => void;
  /** Changing this value re-frames the map on what is drawn. */
  fitKey?: string;
  crosshair?: boolean;
  /** Start here (zoom 15) instead of the whole of Thailand. */
  center?: [number, number] | null;
  testId?: string;
  ariaLabel: string;
}

export default function GeoMap(props: GeoMapProps) {
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const [ready, setReady] = useState(false);
  const { t } = useIT();
  const cb = useRef(props);
  cb.current = props;

  useEffect(() => {
    if (!box.current) return;
    const map = new maplibregl.Map({
      container: box.current,
      style: STYLE,
      ...(cb.current.center ? { center: cb.current.center, zoom: 15 } : { bounds: TH_BOUNDS }),
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: false,
      maxZoom: 19,
    });
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    mapRef.current = map;
    map.on("load", () => {
      const add = (id: string) => map.addSource(id, { type: "geojson", data: EMPTY });
      ["area", "outline", "pending", "drawing", "point"].forEach(add);
      // Three tiers: crop named = solid colour; group only = group colour under diagonal hatching; unsure = white dashes.
      if (!map.hasImage("ip-hatch")) map.addImage("ip-hatch", hatchImage());
      map.addLayer({ id: "area-fill", type: "fill", source: "area", paint: { "fill-color": ["get", "_color"], "fill-opacity": ["match", ["get", "_level"], "unsure", 0.06, "group", 0.2, 0.22] } });
      map.addLayer({ id: "area-hatch", type: "fill", source: "area", filter: ["==", ["get", "_level"], "group"], paint: { "fill-pattern": "ip-hatch", "fill-opacity": 0.55 } });
      map.addLayer({ id: "area-casing", type: "line", source: "area", filter: ["!=", ["get", "_level"], "unsure"], paint: { "line-color": "#ffffff", "line-width": 2.5, "line-opacity": 0.7 } });
      map.addLayer({ id: "area-line", type: "line", source: "area", filter: ["!=", ["get", "_level"], "unsure"], paint: { "line-color": ["get", "_color"], "line-width": 1.5 } });
      map.addLayer({ id: "area-line-unsure", type: "line", source: "area", filter: ["==", ["get", "_level"], "unsure"], paint: { "line-color": ["get", "_color"], "line-width": 1.6, "line-dasharray": [4, 2] } });
      map.addLayer({ id: "pending-fill", type: "fill", source: "pending", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": "#facc15", "fill-opacity": 0.18 } });
      map.addLayer({ id: "pending-line", type: "line", source: "pending", filter: ["==", ["geometry-type"], "Polygon"], paint: { "line-color": "#facc15", "line-width": 2 } });
      map.addLayer({ id: "pending-pt", type: "circle", source: "pending", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 7, "circle-color": "#facc15", "circle-stroke-color": "#111827", "circle-stroke-width": 2 } });
      map.addLayer({ id: "outline-casing", type: "line", source: "outline", paint: { "line-color": "#111827", "line-width": 5, "line-opacity": 0.6 } });
      map.addLayer({ id: "outline-line", type: "line", source: "outline", paint: { "line-color": "#fde047", "line-width": 2.5 } });
      map.addLayer({ id: "drawing-fill", type: "fill", source: "drawing", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": "#38bdf8", "fill-opacity": 0.2 } });
      map.addLayer({ id: "drawing-line", type: "line", source: "drawing", filter: ["!=", ["geometry-type"], "Point"], paint: { "line-color": "#38bdf8", "line-width": 2.5 } });
      map.addLayer({ id: "drawing-pt", type: "circle", source: "drawing", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 6, "circle-color": "#ffffff", "circle-stroke-color": "#0369a1", "circle-stroke-width": 2.5 } });
      map.addLayer({ id: "point-halo", type: "circle", source: "point", paint: { "circle-radius": 11, "circle-color": "rgba(253,224,71,0.25)", "circle-stroke-color": "#fde047", "circle-stroke-width": 2.5 } });
      map.addLayer({ id: "point-dot", type: "circle", source: "point", paint: { "circle-radius": 3.5, "circle-color": "#fde047" } });
      map.on("click", (e) => {
        const p = cb.current;
        if (p.onAreaFeatureClick && !p.onMapClick) {
          const f = map.queryRenderedFeatures(e.point, { layers: ["area-fill"] })[0];
          if (f) p.onAreaFeatureClick(f.properties as Record<string, unknown>, [e.lngLat.lng, e.lngLat.lat]);
        }
        p.onMapClick?.([e.lngLat.lng, e.lngLat.lat]);
      });
      map.on("mouseenter", "area-fill", () => {
        if (!cb.current.onMapClick) map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", "area-fill", () => {
        map.getCanvas().style.cursor = cb.current.onMapClick ? "crosshair" : "";
      });
      // Start with the attribution folded to its (i) button: on small maps it otherwise covers the imagery.
      map.getContainer().querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");
      setReady(true);
    });
    const ro = new ResizeObserver(() => map.resize());
    ro.observe(box.current);
    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  const set = (id: string, data: FeatureCollection) => (mapRef.current?.getSource(id) as GeoJSONSource | undefined)?.setData(data);

  useEffect(() => {
    if (!ready) return;
    set("outline", props.outline ? { type: "FeatureCollection", features: [{ type: "Feature", geometry: props.outline, properties: {} }] } : EMPTY);
    set("point", props.point ? { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: props.point }, properties: {} }] } : EMPTY);
  }, [ready, props.outline, props.point]);

  useEffect(() => {
    if (!ready) return;
    const feats: Feature[] = [];
    const d = props.drawing ?? [];
    if (d.length >= 3 && props.drawClosed) feats.push({ type: "Feature", geometry: { type: "Polygon", coordinates: [closeRing(d)] }, properties: {} });
    else if (d.length >= 2) feats.push({ type: "Feature", geometry: { type: "LineString", coordinates: d }, properties: {} });
    for (const c of d) feats.push({ type: "Feature", geometry: { type: "Point", coordinates: c }, properties: {} });
    set("drawing", { type: "FeatureCollection", features: feats });
  }, [ready, props.drawing, props.drawClosed]);

  useEffect(() => {
    if (!ready) return;
    const feats: Feature[] = [
      ...(props.pendingPoints ?? []).map((c): Feature => ({ type: "Feature", geometry: { type: "Point", coordinates: c }, properties: {} })),
      ...(props.pendingPlots ?? []).map((g): Feature => ({ type: "Feature", geometry: g, properties: {} })),
    ];
    set("pending", { type: "FeatureCollection", features: feats });
  }, [ready, props.pendingPoints, props.pendingPlots]);

  useEffect(() => {
    if (!ready) return;
    const style = props.areaStyle ?? ((p: AreaFeature["properties"]) => ({ level: p.unsure ? ("unsure" as const) : ("class" as const), color: "#9ca3af" }));
    set(
      "area",
      props.area
        ? {
            type: "FeatureCollection",
            features: props.area.features.map((f) => {
              const st = style(f.properties);
              return { ...f, properties: { ...f.properties, _color: st.color, _level: st.level } };
            }),
          }
        : EMPTY,
    );
  }, [ready, props.area, props.areaStyle]);

  // The picture: one image source + raster layer under the area polygons. A new URL swaps the image in place.
  const imgUrl = props.image?.url ?? null;
  const imgCorners = props.image ? JSON.stringify(props.image.corners) : null;
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const img = cb.current.image;
    const src = map.getSource("pic") as ImageSource | undefined;
    if (!img) {
      if (map.getLayer("pic")) map.removeLayer("pic");
      if (src) map.removeSource("pic");
      return;
    }
    const coordinates = img.corners as [[number, number], [number, number], [number, number], [number, number]];
    if (src) src.updateImage({ url: img.url, coordinates });
    else {
      map.addSource("pic", { type: "image", url: img.url, coordinates });
      // under the place labels and every shape: names stay readable, the AI polygons stay on top
      map.addLayer({ id: "pic", type: "raster", source: "pic", paint: { "raster-opacity": img.opacity, "raster-fade-duration": 0 } }, "labels");
    }
  }, [ready, imgUrl, imgCorners]);
  const imgOpacity = props.image?.opacity;
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || imgOpacity === undefined || !map.getLayer("pic")) return;
    map.setPaintProperty("pic", "raster-opacity", imgOpacity);
  }, [ready, imgOpacity, imgUrl]);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    // A listener stops MapLibre's own console report, so every other error is still logged here.
    const onErr = (e: { sourceId?: string; error?: unknown }) => {
      if (e.sourceId === "pic") cb.current.onImageError?.();
      else console.error(e.error ?? e);
    };
    map.on("error", onErr);
    return () => {
      map.off("error", onErr);
    };
  }, [ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    for (const id of ["area-fill", "area-hatch"]) map.setLayoutProperty(id, "visibility", props.outlinesOnly ? "none" : "visible");
  }, [ready, props.outlinesOnly]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    map.getCanvas().style.cursor = props.onMapClick ? "crosshair" : "";
  }, [ready, props.onMapClick]);

  // Frame what is drawn when fitKey changes.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || props.fitKey === undefined) return;
    const coords: number[][] = [];
    if (props.outline) coords.push(...props.outline.coordinates[0]);
    if (props.point) coords.push(props.point);
    if (props.area) for (const f of props.area.features) coords.push(...f.geometry.coordinates[0]);
    for (const p of props.pendingPoints ?? []) coords.push(p);
    for (const g of props.pendingPlots ?? []) coords.push(...g.coordinates[0]);
    const b = bboxOf(coords);
    if (!b) return;
    if (b[0] === b[2] && b[1] === b[3]) map.jumpTo({ center: [b[0], b[1]], zoom: 17 });
    else map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 48, maxZoom: 18, duration: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, props.fitKey]);

  return (
    <div className={cx("relative overflow-hidden bg-[#2b3138]", props.className)} data-testid={props.testId}>
      {/* Inline position: maplibre-gl.css sets .maplibregl-map { position: relative } outside the Tailwind layers. */}
      <div ref={box} style={{ position: "absolute", inset: 0 }} role="region" aria-label={props.ariaLabel} />
      {!ready && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/80 text-[14px] pointer-events-none" role="status" data-testid="map-loading">
          <Loader2 size={26} className="animate-spin" aria-hidden />
          {t("mapLoading")}
        </div>
      )}
      {props.crosshair && (
        <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-7 h-7" aria-hidden>
          <div className="absolute left-1/2 top-0 bottom-0 w-px bg-white/90 shadow" />
          <div className="absolute top-1/2 left-0 right-0 h-px bg-white/90 shadow" />
        </div>
      )}
    </div>
  );
}

/** The map instance is not exposed; callers that need the centre use this hook-free helper through a ref. */
export type { MlMap };

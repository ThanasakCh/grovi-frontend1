import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import maplibregl, { type GeoJSONSource, type ImageSource, type Map as MlMap, type StyleSpecification } from "maplibre-gl";
import type { Feature, FeatureCollection } from "geojson";
import type { AreaFeature, AreaResult, Polygon } from "./types";
import { bboxOf, closeRing } from "./logic/geo";
import { ringCorners } from "./logic/corners";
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

/** Fill opacity by tier: class = the slider value, group = 0.6 of it, unsure = 0.15 when guesses are shown. */
function fillOpacity(res = 0.55, guesses = false) {
  return ["match", ["get", "_level"], "class", res, "group", res * 0.6, guesses ? 0.15 : 0] as unknown as number;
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
  /** Tier and colours of an area polygon (class / group / unsure, see logic/tiers.ts). */
  areaStyle?: (props: AreaFeature["properties"]) => { level: "class" | "group" | "unsure"; fill: string; line: string };
  /** Fill opacity of class-level polygons (group level is 0.6 of it), 0-1; default 0.55. */
  resultOpacity?: number;
  /** Draw unsure polygons faintly in the AI's guessed colour. */
  showGuesses?: boolean;
  /** Index of the highlighted area polygon. */
  selectedIndex?: number | null;
  /** The drawn area of an area job: mint dashed line on a dark edge, the outside dimmed, handles at real corners. */
  boundary?: Polygon | null;
  /** Greyscale basemap (while results are shown), and the basemap opacity 0-1. */
  greyBase?: boolean;
  baseOpacity?: number;
  /** Numbered plot badges (plots sent to a person); `done` = answered (check mark). */
  badges?: { index: number; lonLat: [number, number]; n: number; done: boolean; title: string }[];
  onBadgeClick?: (index: number) => void;
  /** A popup anchored on the map (desktop), rendered from React. */
  popup?: { at: [number, number]; node: ReactNode; onClose: () => void } | null;
  /** Where the zoom buttons sit; default top-right. */
  navPosition?: "top-right" | "bottom-right" | "none";
  /** Changing `key` frames `coords` (zoom to one plot). */
  focus?: { key: number; coords: number[][] } | null;
  /** Padding when framing (room for panels over the map). */
  fitPadding?: number | { top: number; bottom: number; left: number; right: number };
  /** A georeferenced picture laid over the basemap and under every shape (area season pictures). */
  image?: { url: string; corners: [number, number][]; opacity: number } | null;
  /** Called when the picture could not be loaded (for example an expired link). */
  onImageError?: () => void;
  onMapClick?: (lonLat: [number, number]) => void;
  onAreaFeatureClick?: (props: Record<string, unknown>, lonLat: [number, number]) => void;
  /** A click on the map outside every area polygon (closes a popup). */
  onEmptyClick?: () => void;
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
    const nav = cb.current.navPosition ?? "top-right";
    if (nav !== "none") map.addControl(new maplibregl.NavigationControl({ showCompass: false }), nav);
    map.addControl(new maplibregl.ScaleControl({ maxWidth: 110, unit: "metric" }), "bottom-left");
    mapRef.current = map;
    // Dev builds only: lets the local screenshot scripts project a lon/lat to a click point.
    if (import.meta.env.DEV) (box.current as unknown as { __map?: MlMap }).__map = map;
    map.on("load", () => {
      const add = (id: string) => map.addSource(id, { type: "geojson", data: EMPTY });
      ["area", "outline", "pending", "drawing", "point", "mask", "bnd", "bndpts"].forEach(add);
      // Three tiers, no hatching: crop named = class colour + darker edge; group only = paler tint + group edge;
      // unsure = no fill (faint guess colour on request), white dashes on a dark casing.
      const round = { "line-join": "round" as const };
      map.addLayer({ id: "area-fill", type: "fill", source: "area", paint: { "fill-color": ["get", "_fill"], "fill-opacity": fillOpacity(cb.current.resultOpacity, cb.current.showGuesses) } });
      map.addLayer({ id: "area-line", type: "line", source: "area", filter: ["!=", ["get", "_level"], "unsure"], layout: round, paint: { "line-color": ["get", "_line"], "line-width": 1.3, "line-opacity": 0.95 } });
      map.addLayer({ id: "area-u-case", type: "line", source: "area", filter: ["==", ["get", "_level"], "unsure"], layout: round, paint: { "line-color": "rgba(11,19,38,0.55)", "line-width": 3.4 } });
      map.addLayer({ id: "area-u-dash", type: "line", source: "area", filter: ["==", ["get", "_level"], "unsure"], layout: round, paint: { "line-color": "#ffffff", "line-width": 1.5, "line-dasharray": [2.2, 1.6] } });
      map.addLayer({ id: "area-sel-case", type: "line", source: "area", filter: ["==", ["get", "_i"], -1], layout: round, paint: { "line-color": "#0b1326", "line-width": 6.5, "line-opacity": 0.7 } });
      map.addLayer({ id: "area-sel", type: "line", source: "area", filter: ["==", ["get", "_i"], -1], layout: round, paint: { "line-color": "#ffffff", "line-width": 3 } });
      // The drawn area: everything outside it dimmed; mint dashes on a dark edge; white handles at real corners.
      map.addLayer({ id: "mask", type: "fill", source: "mask", paint: { "fill-color": "#0b1326", "fill-opacity": 0.28 } });
      map.addLayer({ id: "bnd-case", type: "line", source: "bnd", layout: round, paint: { "line-color": "#0b1326", "line-width": 5, "line-opacity": 0.75 } });
      map.addLayer({ id: "bnd", type: "line", source: "bnd", layout: round, paint: { "line-color": "#7fe3bb", "line-width": 2.4, "line-dasharray": [3.2, 1.8] } });
      map.addLayer({ id: "bndpts", type: "circle", source: "bndpts", paint: { "circle-radius": 6, "circle-color": "#ffffff", "circle-stroke-color": "#0f6b4f", "circle-stroke-width": 2.5 } });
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
          else p.onEmptyClick?.();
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
    const style = props.areaStyle ?? ((p: AreaFeature["properties"]) => ({ level: p.unsure ? ("unsure" as const) : ("class" as const), fill: "#9ca3af", line: "#6b7280" }));
    set(
      "area",
      props.area
        ? {
            type: "FeatureCollection",
            features: props.area.features.map((f, i) => {
              const st = style(f.properties);
              return { ...f, properties: { ...f.properties, _fill: st.fill, _line: st.line, _level: st.level, _i: i } };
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
    map.setPaintProperty("area-fill", "fill-opacity", fillOpacity(props.resultOpacity, props.showGuesses));
  }, [ready, props.resultOpacity, props.showGuesses]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const sel = props.selectedIndex ?? -1;
    for (const id of ["area-sel-case", "area-sel"]) map.setFilter(id, ["==", ["get", "_i"], sel]);
  }, [ready, props.selectedIndex, props.area]);

  // Basemap: greyscale while results are shown (no hue competes with the fills), and its opacity.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const grey = Boolean(props.greyBase);
    map.setPaintProperty("imagery", "raster-saturation", grey ? -1 : 0);
    map.setPaintProperty("imagery", "raster-contrast", grey ? -0.12 : 0);
    map.setPaintProperty("imagery", "raster-brightness-min", grey ? 0.1 : 0);
    map.setPaintProperty("imagery", "raster-opacity", props.baseOpacity ?? 1);
    map.setPaintProperty("labels", "raster-saturation", grey ? -1 : 0);
  }, [ready, props.greyBase, props.baseOpacity]);

  useEffect(() => {
    if (!ready) return;
    const b = props.boundary;
    const ring = b?.coordinates?.[0];
    if (!b || !ring || ring.length < 4) {
      ["mask", "bnd", "bndpts"].forEach((id) => set(id, EMPTY));
      return;
    }
    const world = [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]];
    set("mask", { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Polygon", coordinates: [world, [...ring].reverse()] }, properties: {} }] });
    set("bnd", { type: "FeatureCollection", features: [{ type: "Feature", geometry: b, properties: {} }] });
    set("bndpts", { type: "FeatureCollection", features: ringCorners(ring).map((c): Feature => ({ type: "Feature", geometry: { type: "Point", coordinates: c }, properties: {} })) });
  }, [ready, props.boundary]);

  // Numbered badges of plots sent to a person (DOM markers: crisp text, a check mark when answered).
  const badgeKey = JSON.stringify(props.badges ?? []);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const markers = (cb.current.badges ?? []).map((b) => {
      const el = document.createElement("button");
      el.type = "button";
      el.className = "ip-badge" + (b.done ? "" : " todo");
      el.title = b.title;
      el.setAttribute("aria-label", b.title);
      el.textContent = String(b.n);
      if (b.done) {
        const ck = document.createElement("span");
        ck.className = "ck";
        ck.innerHTML = '<svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
        el.appendChild(ck);
      }
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        cb.current.onBadgeClick?.(b.index);
      });
      return new maplibregl.Marker({ element: el }).setLngLat(b.lonLat).addTo(map);
    });
    return () => markers.forEach((m) => m.remove());
  }, [ready, badgeKey]);
  // At low zoom only the answered badges stay (the others would crowd the map).
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const upd = () => map.getContainer().classList.toggle("ip-lowzoom", map.getZoom() < 14);
    upd();
    map.on("zoomend", upd);
    return () => {
      map.off("zoomend", upd);
    };
  }, [ready]);

  // React popup in a MapLibre popup (tip pointing at the clicked place).
  const [popupBox, setPopupBox] = useState<HTMLDivElement | null>(null);
  const popAt = props.popup ? props.popup.at.join(",") : null;
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !cb.current.popup) return;
    const box = document.createElement("div");
    const pop = new maplibregl.Popup({ closeButton: false, closeOnClick: false, maxWidth: "340px", offset: 8, className: "ip-popup", focusAfterOpen: false })
      .setLngLat(cb.current.popup.at)
      .setDOMContent(box)
      .addTo(map);
    setPopupBox(box);
    return () => {
      pop.remove();
      setPopupBox(null);
    };
  }, [ready, popAt]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !props.focus || props.focus.coords.length === 0) return;
    const b = bboxOf(props.focus.coords);
    if (!b) return;
    map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: props.fitPadding ?? 48, maxZoom: 17, duration: 500 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, props.focus?.key]);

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
    if (props.boundary) coords.push(...props.boundary.coordinates[0]);
    for (const p of props.pendingPoints ?? []) coords.push(p);
    for (const g of props.pendingPlots ?? []) coords.push(...g.coordinates[0]);
    const b = bboxOf(coords);
    if (!b) return;
    if (b[0] === b[2] && b[1] === b[3]) map.jumpTo({ center: [b[0], b[1]], zoom: 17 });
    else map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: props.fitPadding ?? 48, maxZoom: 18, duration: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, props.fitKey]);

  return (
    <div className={cx("relative overflow-hidden bg-[#2b3138]", props.className)} data-testid={props.testId}>
      {/* Inline position: maplibre-gl.css sets .maplibregl-map { position: relative } outside the Tailwind layers. */}
      <div ref={box} style={{ position: "absolute", inset: 0 }} role="region" aria-label={props.ariaLabel} />
      {popupBox && props.popup && createPortal(props.popup.node, popupBox)}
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

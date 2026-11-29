import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import maplibregl, { type GeoJSONSource, type IControl } from "maplibre-gl";
import MapboxDraw from "@mapbox/mapbox-gl-draw";
import * as turf from "@turf/turf";
import type { FeatureCollection, Geometry, Position } from "geojson";
import { Crosshair, Maximize, Minimize } from "lucide-react";
import "maplibre-gl/dist/maplibre-gl.css";
import "@mapbox/mapbox-gl-draw/dist/mapbox-gl-draw.css";
import { mapStyles } from "../../config/mapConfig";
import type { Coordinate } from "./captureTypes";
import type { CaptureText } from "./captureStrings";
import { captureButton } from "./SurveyGpsMeter";
import "./surveyCaptureMap.css";

const drawId = "measured-boundary-draft";
const imageryCredits: string = mapStyles.satellite.sources.satellite.attribution;
const mapLibreClasses = {
  CANVAS: "maplibregl-canvas",
  CONTROL_BASE: "maplibregl-ctrl",
  CONTROL_PREFIX: "maplibregl-ctrl-",
  CONTROL_GROUP: "maplibregl-ctrl-group",
  ATTRIBUTION: "maplibregl-ctrl-attrib",
};

interface Props {
  center: Coordinate;
  registered: FeatureCollection<Geometry>;
  overlay: FeatureCollection<Geometry>;
  current?: Coordinate;
  currentColor?: string;
  vertices?: Coordinate[];
  onEdit?: (points: Coordinate[]) => void;
  onSelect?: (index: number | null) => void;
  onCenter?: (center: () => Coordinate | undefined) => void;
  text: CaptureText;
  expandable?: boolean;
  expandedMeter?: ReactNode;
  actions?: ReactNode;
  details?: ReactNode;
}

const toCoordinate = (point: Position): Coordinate => [point[0], point[1]];

export default function BoundaryMap(props: Props) {
  const container = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const toggleButton = useRef<HTMLButtonElement>(null);
  const credits = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const draw = useRef<MapboxDraw | null>(null);
  const single = useRef<maplibregl.Marker | null>(null);
  const live = useRef(props);
  live.current = props;
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);
  const [inlineHeight, setInlineHeight] = useState<number>();
  const expanded = inlineHeight !== undefined;
  const editing = Boolean(props.onEdit);

  useEffect(() => {
    if (!container.current || !credits.current) return;
    let instance: maplibregl.Map;
    try {
      instance = new maplibregl.Map({
        container: container.current, style: mapStyles.satellite,
        center: live.current.center, zoom: 17, dragRotate: false,
        attributionControl: false,
      });
    } catch {
      setError(true);
      return;
    }
    map.current = instance;
    const attribution = new maplibregl.AttributionControl({
      compact: true,
      customAttribution: [imageryCredits, '<a href="https://maplibre.org/" target="_blank" rel="noopener">MapLibre</a>'],
    });
    const attributionElement = attribution.onAdd(instance);
    credits.current.append(attributionElement);
    // MapLibre initially opens compact controls. The inline strip already shows the source credits.
    if (attributionElement.classList.contains("maplibregl-compact-show")) {
      attributionElement.querySelector("summary")?.click();
    }
    instance.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    instance.touchZoomRotate.disableRotation();
    const registered = live.current.registered;
    const fitData = registered.features.length ? registered : live.current.overlay;
    if (fitData.features.length) {
      const [west, south, east, north] = turf.bbox(fitData);
      if ([west, south, east, north].every(Number.isFinite) && (west !== east || south !== north)) {
        instance.fitBounds([[west, south], [east, north]], { padding: 32, maxZoom: 19, duration: 0 });
      }
    }
    let restoreClasses: (() => void) | undefined;
    if (editing) {
      // The plugin's constants are shared with the field map. Restore them when this survey map unmounts.
      const classes = MapboxDraw.constants.classes;
      const previous = { ...classes };
      Object.assign(classes, mapLibreClasses);
      restoreClasses = () => { Object.assign(classes, previous); };
      const editor = new MapboxDraw({ displayControlsDefault: false, boxSelect: false, touchBuffer: 18 });
      draw.current = editor;
      instance.addControl(editor as unknown as IControl);
      const update = () => {
        const feature = editor.get(drawId);
        if (feature?.geometry.type === "LineString") {
          live.current.onEdit?.(feature.geometry.coordinates.map(toCoordinate));
        }
      };
      const select = () => {
        const point = editor.getSelectedPoints().features[0];
        const feature = editor.get(drawId);
        if (point?.geometry.type !== "Point" || feature?.geometry.type !== "LineString") {
          live.current.onSelect?.(null);
          return;
        }
        const [lng, lat] = point.geometry.coordinates;
        const index = feature.geometry.coordinates.findIndex((p) => p[0] === lng && p[1] === lat);
        live.current.onSelect?.(index >= 0 ? index : null);
      };
      instance.on("draw.update", update);
      instance.on("draw.selectionchange", select);
    }
    instance.once("style.load", () => {
      instance.addSource("registered-boundary", { type: "geojson", data: live.current.registered });
      instance.addLayer({
        id: "registered-boundary", source: "registered-boundary", type: "line",
        paint: { "line-color": "#67e8f9", "line-width": 5 },
      });
      instance.addSource("measured-boundary", { type: "geojson", data: live.current.overlay });
      instance.addLayer({
        id: "boundary-fill", source: "measured-boundary", type: "fill",
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: { "fill-color": "#facc15", "fill-opacity": 0.18 },
      });
      instance.addLayer({
        id: "boundary-lines", source: "measured-boundary", type: "line",
        filter: ["all", ["!=", ["geometry-type"], "Point"], ["!=", ["get", "kind"], "gap"]],
        paint: {
          "line-width": 4,
          "line-color": ["match", ["get", "kind"], "kink", "#f43f5e", "#facc15"],
        },
      });
      instance.addLayer({
        id: "boundary-gaps", source: "measured-boundary", type: "line",
        filter: ["==", ["get", "kind"], "gap"],
        paint: { "line-color": "#f8fafc", "line-width": 3, "line-dasharray": [1, 2] },
      });
      instance.addLayer({
        id: "boundary-points", source: "measured-boundary", type: "circle",
        filter: ["==", ["geometry-type"], "Point"],
        paint: { "circle-radius": 4, "circle-color": "#facc15", "circle-stroke-width": 1, "circle-stroke-color": "#111827" },
      });
      setReady(true);
    });
    live.current.onCenter?.(() => {
      const position = map.current?.getCenter();
      return position ? [position.lng, position.lat] : undefined;
    });
    return () => {
      single.current?.remove();
      single.current = null;
      const editor = draw.current;
      if (editor) instance.removeControl(editor as unknown as IControl);
      attribution.onRemove();
      instance.remove();
      restoreClasses?.();
      map.current = null;
      draw.current = null;
      setReady(false);
    };
  }, [editing]);

  useLayoutEffect(() => {
    map.current?.resize();
  }, [expanded]);

  const creditsLabel = props.text("mapCredits");
  useEffect(() => {
    const button = credits.current?.querySelector("summary");
    button?.setAttribute("aria-label", creditsLabel);
    button?.setAttribute("title", creditsLabel);
  }, [creditsLabel, editing]);

  function toggleExpanded() {
    const element = dialog.current;
    if (!element) return;
    if (element.open) {
      element.close();
      setInlineHeight(undefined);
    } else {
      const height = element.offsetHeight;
      element.showModal();
      setInlineHeight(height);
    }
    toggleButton.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    (map.current?.getSource("registered-boundary") as GeoJSONSource | undefined)?.setData(props.registered);
  }, [ready, props.registered]);

  useEffect(() => {
    (map.current?.getSource("measured-boundary") as GeoJSONSource | undefined)?.setData(props.overlay);
  }, [ready, props.overlay]);

  const hasFollowedFix = useRef(false);
  useEffect(() => {
    const instance = map.current;
    if (!instance || !props.current) return;
    const marker = new maplibregl.Marker({ color: props.currentColor ?? "#38bdf8" }).setLngLat(props.current).addTo(instance);
    if (!editing && !hasFollowedFix.current && !props.currentColor) {
      hasFollowedFix.current = true;
      instance.jumpTo({ center: props.current });
    }
    return () => { marker.remove(); };
  }, [editing, props.current?.[0], props.current?.[1], props.currentColor]);

  useEffect(() => {
    const editor = draw.current;
    const mapInstance = map.current;
    const vertices = props.vertices;
    if (!ready || !editor || !mapInstance || !vertices) return;
    single.current?.remove();
    single.current = null;
    if (vertices.length < 2) {
      editor.delete(drawId);
      if (!vertices.length) return;
      const target = document.createElement("button");
      target.type = "button";
      target.setAttribute("aria-label", live.current.text("vertex"));
      target.className = "size-6 rounded-full border-2 border-white bg-amber-600 touch-none";
      target.onclick = () => live.current.onSelect?.(0);
      const marker = new maplibregl.Marker({ element: target, draggable: true }).setLngLat(vertices[0]).addTo(mapInstance);
      marker.on("dragend", () => {
        const { lng, lat } = marker.getLngLat();
        live.current.onEdit?.([[lng, lat]]);
        live.current.onSelect?.(0);
      });
      single.current = marker;
      return;
    }
    const current = editor.get(drawId)?.geometry;
    if (current?.type === "LineString" && JSON.stringify(current.coordinates) === JSON.stringify(vertices)) return;
    editor.add(turf.lineString(vertices, {}, { id: drawId }));
    if (editor.getMode() !== "direct_select") editor.changeMode("direct_select", { featureId: drawId });
  }, [ready, props.vertices]);

  return (
    <div style={{ minHeight: inlineHeight }}>
      <dialog ref={dialog} className="survey-capture-map" role={expanded ? undefined : "presentation"}
        aria-label={expanded ? props.text("surveyMap") : undefined}
        onCancel={(event) => { event.preventDefault(); toggleExpanded(); }}>
        {props.expandable && (
          <div className="survey-capture-map-top flex shrink-0 flex-col items-end gap-2">
            <button type="button" ref={toggleButton} className={`${captureButton} inline-flex min-h-10 items-center gap-1.5`}
              aria-haspopup={expanded ? undefined : "dialog"} onClick={toggleExpanded}>
              {expanded ? <Minimize size={15} aria-hidden="true" /> : <Maximize size={15} aria-hidden="true" />}
              {props.text(expanded ? "exitMap" : "expandMap")}
            </button>
            {expanded && props.expandedMeter && <div className="w-full">{props.expandedMeter}</div>}
          </div>
        )}
        <div className="survey-capture-map-frame relative isolate overflow-hidden rounded-xl border border-slate-300 bg-slate-200">
          <div ref={container} className="h-full w-full" />
          {editing && <Crosshair aria-hidden="true" className="pointer-events-none absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 text-white drop-shadow-[0_0_2px_black]" />}
          {error && <p role="alert" className="absolute inset-x-0 top-0 bg-rose-50 p-2 text-xs text-rose-800">{props.text("mapError")}</p>}
        </div>
        <div className="survey-capture-map-credits">
          <p className="truncate" title={imageryCredits}>{imageryCredits}</p>
          <div ref={credits} />
        </div>
        {props.actions && <div className="survey-capture-map-actions flex shrink-0 flex-wrap gap-2">{props.actions}</div>}
        {props.details && <div className="survey-capture-map-details space-y-2">{props.details}</div>}
      </dialog>
    </div>
  );
}

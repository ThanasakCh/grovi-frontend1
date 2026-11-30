import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import maplibregl, { type GeoJSONSource, type MapLayerMouseEvent, type MapLayerTouchEvent } from "maplibre-gl";
import * as turf from "@turf/turf";
import type { Feature, FeatureCollection, Geometry } from "geojson";
import { Maximize, Minimize, ZoomIn } from "lucide-react";
import "maplibre-gl/dist/maplibre-gl.css";
import { mapStyles } from "../../config/mapConfig";
import type { Coordinate } from "./captureTypes";
import type { CaptureText } from "./captureStrings";
import { captureButton } from "./SurveyGpsMeter";
import "./surveyCaptureMap.css";

const imageryCredits: string = mapStyles.satellite.sources.satellite.attribution;
/** Below this zoom a fingertip covers several metres of ground, so we nudge the user to zoom in. */
const PRECISE_ZOOM = 17;
const EDIT_SOURCE = "draw-edit";
const HIT_VERTEX = "draw-hit-vertex";
const HIT_MID = "draw-hit-mid";

interface Props {
  center: Coordinate;
  registered: FeatureCollection<Geometry>;
  overlay: FeatureCollection<Geometry>;
  current?: Coordinate;
  currentColor?: string;
  /** Editable boundary vertices. When `onEdit` is set the map becomes a tap-to-draw editor. */
  vertices?: Coordinate[];
  selected?: number | null;
  onEdit?: (points: Coordinate[]) => void;
  onSelect?: (index: number | null) => void;
  /** Tapping the first vertex once there are 3+ points closes the shape. */
  onFinish?: () => void;
  /** Short status/hint shown on top of the map (stays visible in full screen). */
  banner?: ReactNode;
  text: CaptureText;
  expandable?: boolean;
  expandedMeter?: ReactNode;
  actions?: ReactNode;
  details?: ReactNode;
}

function editFeatures(vertices: Coordinate[], selected: number | null | undefined): FeatureCollection<Geometry> {
  const features: Feature<Geometry>[] = [];
  const count = vertices.length;
  if (count >= 2) features.push(turf.lineString(vertices, { role: "path" }));
  if (count >= 3) features.push(turf.lineString([vertices[count - 1], vertices[0]], { role: "closing" }));
  if (count >= 2) {
    const edges = count >= 3 ? count : count - 1;
    for (let index = 0; index < edges; index += 1) {
      const a = vertices[index];
      const b = vertices[(index + 1) % count];
      features.push(turf.point([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], { role: "mid", insertAt: index + 1 }));
    }
  }
  vertices.forEach((vertex, index) => {
    features.push(turf.point(vertex, {
      role: "vertex", index,
      kind: index === selected ? "selected" : index === 0 && count >= 3 ? "closer" : index === 0 ? "first" : "normal",
    }));
  });
  return turf.featureCollection(features);
}

export default function BoundaryMap(props: Props) {
  const container = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const toggleButton = useRef<HTMLButtonElement>(null);
  const credits = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const live = useRef(props);
  live.current = props;
  /** Working copy of the vertices; diverges from props only while a vertex is being dragged. */
  const working = useRef<Coordinate[]>(props.vertices ?? []);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);
  const [zoom, setZoom] = useState(17);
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
        // Taps that wobble a little still count as taps; real pans never add a point.
        clickTolerance: editing ? 6 : 3,
        // Double-tap would otherwise zoom AND add two points while drawing.
        doubleClickZoom: !editing,
        boxZoom: false,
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
    if (editing) {
      instance.addControl(new maplibregl.GeolocateControl({
        positionOptions: { enableHighAccuracy: true }, trackUserLocation: false, showAccuracyCircle: true,
        fitBoundsOptions: { maxZoom: 18 },
      }), "top-right");
    }
    instance.touchZoomRotate.disableRotation();
    const registered = live.current.registered;
    const seed = live.current.vertices ?? [];
    const fitData = seed.length >= 2 ? turf.featureCollection([turf.lineString(seed)])
      : registered.features.length ? registered : live.current.overlay;
    if (fitData.features.length) {
      const [west, south, east, north] = turf.bbox(fitData);
      if ([west, south, east, north].every(Number.isFinite) && (west !== east || south !== north)) {
        instance.fitBounds([[west, south], [east, north]], { padding: 40, maxZoom: 19, duration: 0 });
      }
    }
    setZoom(instance.getZoom());
    instance.on("zoomend", () => setZoom(instance.getZoom()));

    instance.once("style.load", () => {
      instance.addSource("registered-boundary", { type: "geojson", data: live.current.registered });
      instance.addLayer({
        id: "registered-boundary", source: "registered-boundary", type: "line",
        paint: { "line-color": "#67e8f9", "line-width": 4 },
      });
      instance.addSource("measured-boundary", { type: "geojson", data: live.current.overlay });
      instance.addLayer({
        id: "boundary-fill", source: "measured-boundary", type: "fill",
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: { "fill-color": "#facc15", "fill-opacity": 0.25 },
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
      if (editing) addEditor(instance);
      setReady(true);
    });

    function addEditor(instance: maplibregl.Map) {
      instance.addSource(EDIT_SOURCE, { type: "geojson", data: editFeatures(working.current, live.current.selected) });
      instance.addLayer({
        id: "draw-path", source: EDIT_SOURCE, type: "line",
        filter: ["==", ["get", "role"], "path"],
        paint: { "line-color": "#facc15", "line-width": 3 },
      });
      instance.addLayer({
        id: "draw-closing", source: EDIT_SOURCE, type: "line",
        filter: ["==", ["get", "role"], "closing"],
        paint: { "line-color": "#facc15", "line-width": 2, "line-dasharray": [2, 2] },
      });
      instance.addLayer({
        id: "draw-mid", source: EDIT_SOURCE, type: "circle",
        filter: ["==", ["get", "role"], "mid"],
        paint: {
          "circle-radius": 6, "circle-color": "#ffffff", "circle-opacity": 0.85,
          "circle-stroke-width": 2, "circle-stroke-color": "#f59e0b",
        },
      });
      instance.addLayer({
        id: "draw-mid-plus", source: EDIT_SOURCE, type: "symbol",
        filter: ["==", ["get", "role"], "mid"],
        layout: { "text-field": "+", "text-size": 12, "text-allow-overlap": true, "text-ignore-placement": true, "text-offset": [0, -0.05] },
        paint: { "text-color": "#b45309" },
      });
      instance.addLayer({
        id: "draw-vertex", source: EDIT_SOURCE, type: "circle",
        filter: ["==", ["get", "role"], "vertex"],
        paint: {
          "circle-radius": ["match", ["get", "kind"], "selected", 11, "closer", 11, 8],
          "circle-color": ["match", ["get", "kind"], "selected", "#2563eb", "closer", "#16a34a", "first", "#16a34a", "#f59e0b"],
          "circle-stroke-width": 3, "circle-stroke-color": "#ffffff",
        },
      });
      // Invisible, finger-sized hit targets (~44px) on top of the visible handles.
      instance.addLayer({
        id: HIT_MID, source: EDIT_SOURCE, type: "circle",
        filter: ["==", ["get", "role"], "mid"],
        paint: { "circle-radius": 16, "circle-color": "#000000", "circle-opacity": 0.01 },
      });
      instance.addLayer({
        id: HIT_VERTEX, source: EDIT_SOURCE, type: "circle",
        filter: ["==", ["get", "role"], "vertex"],
        paint: { "circle-radius": 22, "circle-color": "#000000", "circle-opacity": 0.01 },
      });
      instance.getCanvas().style.cursor = "crosshair";

      const dragging = { current: null as { index: number; moved: boolean } | null };
      const render = () => (instance.getSource(EDIT_SOURCE) as GeoJSONSource | undefined)
        ?.setData(editFeatures(working.current, live.current.selected));

      instance.on("click", (event) => {
        if (dragging.current?.moved) return;
        const hits = instance.queryRenderedFeatures(event.point, { layers: [HIT_VERTEX, HIT_MID] });
        const vertexHit = hits.find((hit) => hit.layer.id === HIT_VERTEX);
        const midHit = hits.find((hit) => hit.layer.id === HIT_MID);
        const vertices = live.current.vertices ?? [];
        if (vertexHit) {
          const index = Number(vertexHit.properties?.index);
          if (index === 0 && vertices.length >= 3) live.current.onFinish?.();
          else live.current.onSelect?.(index === live.current.selected ? null : index);
          return;
        }
        if (midHit) {
          const at = Number(midHit.properties?.insertAt);
          const [lng, lat] = (midHit.geometry as GeoJSON.Point).coordinates;
          live.current.onEdit?.([...vertices.slice(0, at), [lng, lat], ...vertices.slice(at)]);
          live.current.onSelect?.(at);
          return;
        }
        live.current.onEdit?.([...vertices, [event.lngLat.lng, event.lngLat.lat]]);
        live.current.onSelect?.(null);
      });

      const beginDrag = (event: MapLayerMouseEvent | MapLayerTouchEvent) => {
        if ("points" in event && event.points.length !== 1) return;
        const index = Number(event.features?.[0]?.properties?.index);
        if (!Number.isInteger(index)) return;
        event.preventDefault(); // stops the map from panning while the point is dragged
        dragging.current = { index, moved: false };
        instance.getCanvas().style.cursor = "grabbing";
      };
      const moveDrag = (event: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent) => {
        const drag = dragging.current;
        if (!drag) return;
        drag.moved = true;
        const next = [...working.current];
        next[drag.index] = [event.lngLat.lng, event.lngLat.lat];
        working.current = next;
        render();
      };
      const endDrag = () => {
        const drag = dragging.current;
        if (!drag) return;
        instance.getCanvas().style.cursor = "crosshair";
        if (drag.moved) {
          live.current.onEdit?.(working.current);
          live.current.onSelect?.(drag.index);
        }
        // Let the click that follows mouseup see `moved`, then reset.
        setTimeout(() => { dragging.current = null; }, 0);
      };
      instance.on("mousedown", HIT_VERTEX, beginDrag);
      instance.on("touchstart", HIT_VERTEX, beginDrag);
      instance.on("mousemove", moveDrag);
      instance.on("touchmove", moveDrag);
      instance.on("mouseup", endDrag);
      instance.on("touchend", endDrag);
      instance.on("touchcancel", endDrag);
      instance.on("mouseenter", HIT_VERTEX, () => { if (!dragging.current) instance.getCanvas().style.cursor = "move"; });
      instance.on("mouseleave", HIT_VERTEX, () => { if (!dragging.current) instance.getCanvas().style.cursor = "crosshair"; });
      instance.on("mouseenter", HIT_MID, () => { if (!dragging.current) instance.getCanvas().style.cursor = "copy"; });
      instance.on("mouseleave", HIT_MID, () => { if (!dragging.current) instance.getCanvas().style.cursor = "crosshair"; });
    }

    return () => {
      attribution.onRemove();
      instance.remove();
      map.current = null;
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

  useEffect(() => {
    working.current = props.vertices ?? [];
    (map.current?.getSource(EDIT_SOURCE) as GeoJSONSource | undefined)
      ?.setData(editFeatures(working.current, props.selected));
  }, [ready, props.vertices, props.selected]);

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

  return (
    <div style={{ minHeight: inlineHeight }}>
      <dialog ref={dialog} className={`survey-capture-map${editing ? " survey-capture-map-editing" : ""}`}
        role={expanded ? undefined : "presentation"}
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
          {(props.banner || (editing && zoom < PRECISE_ZOOM)) && (
            <div className="pointer-events-none absolute inset-x-2 top-2 z-10 flex flex-col items-start gap-1.5 pr-12">
              {props.banner && (
                <div role="status" aria-live="polite"
                  className="max-w-full rounded-lg bg-slate-900/85 px-2.5 py-1.5 text-xs font-semibold text-white shadow">
                  {props.banner}
                </div>
              )}
              {editing && zoom < PRECISE_ZOOM && (
                <div className="inline-flex items-center gap-1 rounded-lg bg-amber-400/95 px-2 py-1 text-[11px] font-semibold text-amber-950 shadow">
                  <ZoomIn size={13} aria-hidden="true" /> {props.text("zoomTip")}
                </div>
              )}
            </div>
          )}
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

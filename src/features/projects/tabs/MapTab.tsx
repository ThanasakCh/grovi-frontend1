import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import maplibregl, { type GeoJSONSource, type MapGeoJSONFeature } from "maplibre-gl";
import * as turf from "@turf/turf";
import type { FeatureCollection, Position } from "geojson";
import "maplibre-gl/dist/maplibre-gl.css";
import { AlertTriangle, ChevronRight, Crosshair, EyeOff, Info, Layers as LayersIcon, ListTree, Loader2, Map as MapIcon, MapPin, SlidersHorizontal, Undo2, X, ZoomIn } from "lucide-react";
import { useAuth } from "../../../contexts/AuthContext";
import * as api from "../projectsApi";
import { POINT_TYPE_LABELS, label, useT } from "../strings";
import { AREA_TYPES, POINT_TYPES, POINT_TYPE_STYLE, chainageLabel, fmtKm, isArea, isHexColor, isShape } from "../format";
import AreaDrawer, { AreaBanner, type AreaSession } from "../map/AreaDrawer";
import { centroidOf, cleanVertices, shapeProblem, toPolygon, verticesOf } from "../map/areaShape";
import type { Layer, LayerStyle, Point } from "../types";
import { useWorkspace } from "../workspace";
import { Keep } from "../components/ThaiKeep";
import { btn, cx, ErrorBox, Sheet, useFeedback, useIsWide, useMediaQuery } from "../components/ui";
import { installImageFactory } from "../map/mapImages";
import { addCanvasImage, CANVAS_FONT } from "../map/canvasFont";
import { ColorByMarker, ColorByStops, LAYER_ICONS, LayerMarker, badgeImageId, dotImageId, layerIcon, normHex } from "../map/layerIcons";
import { byValue, colorByColors, colorExpression, countClasses, parseColorBy, type ColorBy } from "../map/colorBy";
import { isShown, useLayerVisibility, useRemovedLayers } from "../map/layerPrefs";
import { trackMapUntilIdle, trackPending } from "../pending";
import BasemapPicker from "../map/BasemapPicker";
import { isImageryBasemap, projectMapStyle, readBasemapPreference, saveBasemapPreference, setProjectBasemap } from "../map/basemaps";
import { openRasterLayer, refreshTokenNow, transformRequest, type RasterHandle } from "../map/rasterSource";
import { centerlineDecor, featureName, fetchLayerGeojson, limitConcurrency, toCenterline } from "../map/geometry";
import { setGestures3d } from "../map/terrain";
import { useTerrain3d } from "../map/useTerrain3d";
import Terrain3dControl from "../map/Terrain3dControl";
import { ANCHOR_DETAIL, ANCHOR_DETAIL_3D, BUILDINGS_LAYER, buildingsVisible } from "../map/mapDetail";
import { useMapDetail } from "../map/useMapDetail";
import { CollapsedAttribution } from "../map/collapsedAttribution";
import { metricLine } from "../map/chainage";
import {
  stationMarks, stationMarksGeojson, stationSmallTagLayer, stationTagLayer, stationTapElement, stationTickLayer, type StationMark,
} from "../map/stationMarks";
import { DetailLegend, DetailSwitches, buildingFeatureInfo } from "../map/MapDetailControls";
import { LayerGroupSection, splitGroups, useCollapsedGroups } from "../map/LayerGroups";
import { PointDetailBody } from "../points/PointDetail";
import PointForm, { type InitialLocation } from "../points/PointForm";
import ReportForm from "../points/ReportForm";
import { JOB_STYLE, JobTitle, type Job } from "../points/jobStyle";
import { AddFab } from "../components/AddFab";
import * as projectsApi from "../projectsApi";
import { IconPicker, LayerStyleEditor, isStylable, saveLayerStyle } from "../map/LayerStyleEditor";
import { REVIEW_STATUS_LABELS, isReport, isUrgent, pick, reviewStatusOf, useAccess } from "../reportTypes";
import { anchor } from "../components/ReferenceCards";
import { GpsPanel, type GpsFix } from "../points/GpsPanel";
import StreetViewPanel from "../points/StreetViewPanel";
import FeatureImagePreview, { MAX_IMAGE_PREVIEWS, previewImageUrl } from "../map/FeatureImagePreview";
import MapTools, { type MapToolId } from "../map/MapTools";

const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };
/** Station marks' ink (dark tags, ticks, a station layer's dots). */
const STATION_INK = "#0f172a";
const DEFAULT_CENTER: [number, number] = [98.985, 18.785]; // Chiang Mai
/** The built-in layer whose image links are live camera frames (auto refresh, "picture at HH:MM"). */
const LIVE_IMAGE_SLUG = "monitoring-stations";
/** How long the "removed from the panel" notice with its undo button stays (longer while it has focus). */
const UNDO_MS = 8000;
/** The undo notice never stays longer than this, even while it is hovered or keyboard-focused. */
const UNDO_MAX_MS = 20000;

type RasterState = "loading" | "ok" | "fallback" | "error";

/** Icon layers: plain dot below this zoom, badge from it (about 17 px at z14, 24 px from z16). */
const ICON_BADGE_ZOOM = 14;
const ICON_SIZE: maplibregl.ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 10, 0.6, 13.99, 1, 14, 0.7, 16, 1];
const LABEL_BELOW_BADGE: maplibregl.ExpressionSpecification = [
  "interpolate", ["linear"], ["zoom"], 13, ["literal", [0, 6]], 14, ["literal", [0, 10]], 16, ["literal", [0, 14]],
];

function vectorIds(id: string) {
  return { src: `vl-${id}`, fill: `vl-${id}-fill`, line: `vl-${id}-line`, circle: `vl-${id}-circle`, icon: `vl-${id}-icon`, label: `vl-${id}-label` };
}

/** KML descriptions are HTML: show them as plain text (DOMParser → textContent; never innerHTML). */
function htmlToText(v: string): string {
  if (!/<[a-z!/][\s\S]*>/i.test(v)) return v;
  try {
    const marked = v
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|tr|li|h[1-6]|table)>/gi, "$&\n")
      .replace(/<\/t[dh]>/gi, "$& ");
    const doc = new DOMParser().parseFromString(marked, "text/html"); // inert: no scripts run, no images load
    doc.querySelectorAll("script, style, noscript, template").forEach((el) => el.remove());
    return (doc.body?.textContent ?? "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  } catch {
    return v.replace(/<[^>]*>/g, " ");
  }
}

/** Feature fields in reading order: name first, links last (the database does not keep key order). */
function orderedProps(props: Record<string, unknown>, order?: string[]): [string, unknown][] {
  const entries = Object.entries(props);
  if (order?.length) {
    // The source file's own attribute order; anything not listed goes after, as it comes.
    const pos = new Map(order.map((k, i) => [k, i]));
    const at = (k: string) => pos.get(k) ?? order.length;
    return entries.map((e, i) => [e, i] as const).sort((a, b) => at(a[0][0]) - at(b[0][0]) || a[1] - b[1]).map(([e]) => e);
  }
  const rank = ([k, v]: [string, unknown]) =>
    /^(name|ชื่อ|title|ชื่อจุด)$/i.test(k) ? 0 : /^https?:\/\//.test(String(v ?? "")) ? 2 : 1;
  return entries.sort((a, b) => rank(a) - rank(b));
}

/** Rows with the https image URL to preview (at most MAX_IMAGE_PREVIEWS per feature). */
function withPreviews(rows: [string, unknown][]): [string, unknown, string | null][] {
  let n = 0;
  return rows.map(([k, v]) => {
    const url = n < MAX_IMAGE_PREVIEWS ? previewImageUrl(propText(v)) : null;
    if (url) n += 1;
    return [k, v, url];
  });
}

/** A value that is, in its entirety, a valid http(s) URL (shown as a link); anything else stays text. */
function httpUrl(v: string): string | null {
  const s = v.trim();
  if (!/^https?:\/\/\S+$/i.test(s)) return null;
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

function propText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "object") return JSON.stringify(v);
  return htmlToText(String(v));
}

// ---------------------------------------------------------------- reports and points under review (SPEC-B)
// Survey points keep their round "pt-<type>" marker. Reports (orange warning triangle) and any point with a review
// status get "rv-<type>-<status>-<u|n>": approved = solid; pending = white with a dashed outline; rejected =
// grey with a stroke through; urgent = red outer ring. "-sel" = selected (bigger, yellow edge).

/** The marker image id of a point. */
function pointIconId(p: Point): string {
  const status = reviewStatusOf(p);
  if (!isReport(p) && (status === null || status === "approved")) return `pt-${p.point_type}`;
  return `rv-${p.point_type}-${status ?? "approved"}-${isUrgent(p) ? "u" : "n"}`;
}

const ICON_RATIO = 2;
const ICON_FONT = CANVAS_FONT;

function reviewIcon(id: string): ImageData | null {
  const m = /^rv-([a-z_]+)-(pending|approved|rejected)-([un])(-sel)?$/.exec(id);
  if (!m) return null;
  const [, type, status, u, sel] = m;
  const style = POINT_TYPE_STYLE[type as keyof typeof POINT_TYPE_STYLE] ?? POINT_TYPE_STYLE.other;
  const report = type === "report";
  const urgent = u === "u";
  // Reports are a warning triangle (a little larger, as a triangle covers less than its box).
  const core = report ? (sel ? 38 : 30) : sel ? 34 : 26;
  const pad = urgent ? 6 : 2;
  const size = core + pad * 2;
  const c = document.createElement("canvas");
  c.width = size * ICON_RATIO;
  c.height = size * ICON_RATIO;
  const ctx = c.getContext("2d")!;
  ctx.scale(ICON_RATIO, ICON_RATIO);
  const shape = (inset: number) => {
    const x = pad + inset;
    const w = core - inset * 2;
    ctx.beginPath();
    if (report) {
      // Rounded triangle, point up, centred vertically in its box.
      const top = x + w * 0.03;
      const bottom = x + w * 0.93;
      const r = 3;
      const apex = [size / 2, top] as const;
      const right = [x + w, bottom] as const;
      const left = [x, bottom] as const;
      ctx.moveTo((apex[0] + left[0]) / 2, (apex[1] + left[1]) / 2);
      ctx.arcTo(apex[0], apex[1], right[0], right[1], r);
      ctx.arcTo(right[0], right[1], left[0], left[1], r);
      ctx.arcTo(left[0], left[1], apex[0], apex[1], r);
      ctx.closePath();
    } else ctx.arc(size / 2, size / 2, w / 2, 0, Math.PI * 2);
  };
  // The glyph sits at the triangle's centroid (lower than the box centre).
  const glyphY = report ? pad + core * 0.63 : size / 2 + 1;
  if (urgent) {
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 1.5, 0, Math.PI * 2);
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#dc2626";
    ctx.stroke();
  }
  let ink = style.text;
  if (status === "approved") {
    shape(1.25);
    ctx.fillStyle = style.color;
    ctx.fill();
    ctx.lineWidth = sel ? 4 : 2.5;
    ctx.strokeStyle = sel ? "#facc15" : "#ffffff";
    ctx.stroke();
  } else if (status === "pending") {
    shape(1.75);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.setLineDash([4, 2.5]);
    ctx.lineWidth = 3;
    ctx.strokeStyle = sel ? "#ca8a04" : style.color;
    ctx.stroke();
    ctx.setLineDash([]);
    ink = style.color === "#64748b" ? "#334155" : style.color;
  } else {
    shape(1.25);
    ctx.fillStyle = "#e2e8f0";
    ctx.fill();
    ctx.lineWidth = sel ? 4 : 2;
    ctx.strokeStyle = sel ? "#facc15" : "#64748b";
    ctx.stroke();
    ink = "#475569";
  }
  ctx.fillStyle = ink;
  ctx.font = `700 ${sel ? 18 : 14}px ${ICON_FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(status === "pending" && report ? "?" : style.glyph, size / 2, glyphY);
  if (status === "rejected") {
    ctx.beginPath();
    ctx.moveTo(pad + 5, size - pad - 5);
    ctx.lineTo(size - pad - 5, pad + 5);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = "#475569";
    ctx.stroke();
  }
  return ctx.getImageData(0, 0, c.width, c.height);
}

/** Draws "rv-…" marker images on demand (the shared factory in map/mapImages.ts draws the rest). */
function installReviewIcons(map: maplibregl.Map) {
  map.on("styleimagemissing", (e: { id: string }) => {
    if (!e.id.startsWith("rv-") || map.hasImage(e.id)) return;
    addCanvasImage(map, e.id, () => reviewIcon(e.id), ICON_RATIO);
  });
}

/** The same marker as a small image for the legend. */
function ReviewIconSwatch({ id }: { id: string }) {
  const src = useMemo(() => {
    const img = reviewIcon(id);
    if (!img) return "";
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    c.getContext("2d")!.putImageData(img, 0, 0);
    return c.toDataURL();
  }, [id]);
  return <img src={src} alt="" aria-hidden className="w-5 h-5 shrink-0 object-contain" />;
}

function MapTab({ active }: { active: boolean }) {
  const { t, lang } = useT();
  const {
    project, layers, layersError, reloadLayers, points, pointsTruncated, pointsError, reloadPoints, setLayers, noteError, queue, upsertPoint,
    layerOpacity: opacity, setLayerOpacity,
  } = useWorkspace();
  const { toast } = useFeedback();
  const { user } = useAuth();
  const isAdmin = useWorkspace().templateAdmin; // SPEC-B: system admin (FE-A, access layer)
  const wide = useIsWide();
  // The point detail is a side drawer only from 900 px; iPad portrait (768–899) keeps the bottom sheet.
  const drawer = useMediaQuery("(min-width: 900px)");
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("point");
  // SPEC-B: ?at=lng,lat,zoom&layer=<layer id> (dashboard rows): fly there, switch the layer on, ring the spot.
  const atParam = params.get("at");
  const layerParam = params.get("layer");
  const access = useAccess();
  // Contributor / guest see only reports: the points layer is called "Reports" for them (F7).
  const { can: { see_internal_points: seesInternal } } = useWorkspace().access;
  const reportsOnly = seesInternal === false;
  const canSurvey = access.can.create_survey_point;
  const canReport = access.can.create_report;

  const container = useRef<HTMLDivElement>(null);
  // Map taps (set up once) close the point detail through this; it is a no-op while no point is open.
  const closePointRef = useRef<() => void>(() => undefined);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const [mapError, setMapError] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);
  const [basemapOpen, setBasemapOpen] = useState(false);
  const [basemap, setBasemap] = useState(readBasemapPreference);
  const basemapPanelId = useId();
  const basemapButton = useRef<HTMLButtonElement>(null);
  const activeBasemap = basemap.enabled ? basemap.id : null;
  // On/off choices of this device; each change is merged into what is stored (other tabs keep theirs).
  const { vis, change: changeVisStored } = useLayerVisibility(project.id);
  /** A visibility change made by the user in this tab (layers it turns on count as user downloads). */
  const changeVis = useCallback(
    (c: Record<string, boolean>) => {
      for (const [id, v] of Object.entries(c)) if (v) userShown.current.add(id);
      changeVisStored(c);
    },
    [changeVisStored],
  );
  // Layers taken out of the map panel on this device: not listed, not drawn, not downloaded.
  const { removed, remove: removeLayer, restore: restoreLayer, prune: pruneRemoved } = useRemovedLayers(project.id);
  const [undo, setUndo] = useState<{ id: string; name: string; key: number } | null>(null);
  const [removedOpen, setRemovedOpen] = useState(false);
  const removedToggle = useRef<HTMLButtonElement>(null);
  const [rasterState, setRasterState] = useState<Record<string, RasterState>>({});
  // Layers coloured by an attribute whose loaded features include some outside every class (legend row).
  const [otherSeen, setOtherSeen] = useState<Record<string, boolean>>({});
  const rasterHandles = useRef(new Map<string, RasterHandle>());
  const vectorLoaded = useRef(new Set<string>());
  const vectorSkipped = useRef(new Set<string>()); // queued download dropped because the layer was turned off again
  const vectorHasData = useRef(new Set<string>()); // vector sources that hold their body (emptied when turned off)
  // The body each vector layer's source was last given (by layer version), kept while the source is emptied:
  // a layer shown once comes back with no download, also offline (the page held this copy in the source before).
  const vectorBodies = useRef(new Map<string, { key: string; fc: FeatureCollection }>());
  // Downloads that failed (error, or an answer that is not our JSON): nothing is cached, the row says so,
  // and turning the layer off and on again downloads it again (moved to vectorSkipped when it is off).
  const vectorFailedRef = useRef(new Set<string>());
  const [vectorFailed, setVectorFailed] = useState<Record<string, boolean>>({});
  const markVectorFailed = useCallback((id: string, failed: boolean) => {
    if (failed) vectorFailedRef.current.add(id);
    else vectorFailedRef.current.delete(id);
    setVectorFailed((s) => (Boolean(s[id]) === failed ? s : { ...s, [id]: failed }));
  }, []);
  // Layer downloads count in the page loading indicator only for the map's first load and for layers the
  // user showed in this tab (not for another tab's choices or layers that appear after a background refresh).
  const layersFirstRun = useRef(true);
  const userShown = useRef(new Set<string>());
  const visRef = useRef(vis);
  visRef.current = vis;
  const removedRef = useRef(removed);
  removedRef.current = removed;
  // Layer bodies download two at a time (turning on a whole group must not fire ten requests at once);
  // one queue per map, and jobs still waiting when the map goes away are dropped.
  const queueLayerFetch = useRef(limitConcurrency(2)).current;
  const mapMounted = useRef(true);
  useEffect(() => {
    mapMounted.current = true;
    return () => {
      mapMounted.current = false;
    };
  }, []);
  const [addMode, setAddMode] = useState<null | "pick" | "gps">(null);
  const addModeRef = useRef(addMode);
  addModeRef.current = addMode;
  const [formLoc, setFormLoc] = useState<InitialLocation | null>(null);
  const [editPoint, setEditPoint] = useState<Point | null>(null);
  // "วาดพื้นที่" (editor and up): drawing a new area or reshaping a saved one; the drawn ring waits in areaDraft
  // while its form is open.
  const [areaSession, setAreaSession] = useState<AreaSession | null>(null);
  const areaSessionRef = useRef(areaSession);
  areaSessionRef.current = areaSession;
  const [areaDraft, setAreaDraft] = useState<Position[] | null>(null);
  const getCenterline = useCallback(() => clLineRef.current, []);
  /** What the add flow creates, chosen by the entry button pressed: a survey point (create_survey_point) or a
   *  report (create_report). Each job has its own button, banner, crosshair and panel colour. */
  const [addAs, setAddAs] = useState<Job>(canSurvey ? "survey" : "report");
  const job: Job = addAs === "survey" && canSurvey ? "survey" : "report";
  const jobStyle = JOB_STYLE[job];
  // Map tools (map/MapTools.tsx): the open tool (ruler, area, go to, search).
  const [mapTool, setMapToolState] = useState<MapToolId | null>(null);
  /** Measuring: map taps add vertices instead of opening points, layers or the station callout. */
  const measuringRef = useRef(false);
  measuringRef.current = mapTool === "ruler" || mapTool === "area";
  // Escape leaves placing mode (the banner and the panel also have a cancel button).
  useEffect(() => {
    if (addMode === null || !active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return; // a sheet handles its own Escape
      setAddMode(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [addMode, active]);
  /** The spot asked for by ?at= (ringed on the map until the next tap). */
  const [focus, setFocus] = useState<{ lng: number; lat: number; layer: string | null } | null>(null);
  /** Centreline as drawn (km 0 first), for the station of a tap on it (SPEC-A addendum 3, 3.2). */
  const clLineRef = useRef<Position[] | null>(null);
  const clLayerIdRef = useRef<string | null>(null);
  clLayerIdRef.current = project.settings.centerline?.layer_id ?? null;
  /** The same line as state, for the map tools (go to a km, km of the map centre). */
  const [clCoords, setClCoords] = useState<Position[] | null>(null);
  const [stationTap, setStationTap] = useState<{ lng: number; lat: number; m: number } | null>(null);
  const clMetric = useMemo(() => new WeakMap<Position[], ReturnType<typeof metricLine>>(), []);
  /** Station under a tap: within about 12 px of the drawn centreline, not in add-point mode, line shown. */
  const stationAtRef = useRef((pt: { x: number; y: number }): { lng: number; lat: number; m: number } | null => {
    const map = mapRef.current;
    const coords = clLineRef.current;
    if (!map || !coords || coords.length < 2 || addModeRef.current !== null) return null;
    if (!(visRef.current.__centerline ?? true)) return null;
    let line = clMetric.get(coords);
    if (!line) clMetric.set(coords, (line = metricLine(coords)));
    const at = map.unproject([pt.x, pt.y]);
    const { chainage_m } = line.nearest([at.lng, at.lat]);
    const [lng, lat] = line.at(chainage_m).pos;
    const q = map.project([lng, lat]);
    // 12 px from the line's edge (it is about 6 px wide near zoom 16).
    if (Math.hypot(q.x - pt.x, q.y - pt.y) > 15) return null;
    return { lng, lat, m: chainage_m };
  });
  const [featureInfo, setFeatureInfo] = useState<{ title: string; layer: string; props: Record<string, unknown>; order?: string[]; at?: { lat: number; lng: number }; live: boolean } | null>(null);
  // A new key per opened feature: its picture previews (and their refresh timers) never carry over.
  const featureKey = useMemo(() => Math.random().toString(36).slice(2), [featureInfo]);
  const [centerlineKm, setCenterlineKm] = useState<number | null>(null);
  const fitted = useRef(false);

  const [terrainOptions, setTerrainOptions] = useState(false);
  const terrain3d = useTerrain3d({
    mapRef, ready, projectId: project.id, suspended: addMode !== null,
    onNotice: (n) => toast(t(n === "fallback" ? "terrain3dFallback" : "terrain3dFailed"), n === "fallback" ? "info" : "error"),
  });
  // Detailed map (buildings in 3D; roads, water and land cover also on the flat map): device preferences.
  const mapDetail = useMapDetail({
    mapRef, ready, projectId: project.id, info: terrain3d.mapDetail,
    terrainActive: terrain3d.status === "on" || terrain3d.status === "loading",
    terrainSettled: terrain3d.status === "on",
    buildingLook: isImageryBasemap(activeBasemap) ? "glass" : "solid",
    onFail: (kind) => toast(t(kind === "buildings" ? "mdFailedBuildings" : "mdFailedDetail"), "error"),
    loadingLabel: t("mdSectionTitle"),
    recheck: terrain3d.recheckMapDetail,
  });
  const openTerrainOptions = useCallback((open: boolean) => {
    setTerrainOptions(open);
    if (open) {
      setBasemapOpen(false);
      setLegendOpen(false);
      // The 3D options and a tool's panel both open left of the buttons: one at a time.
      setMapToolState(null);
    }
  }, []);
  const groupState = useCollapsedGroups("map");
  /** Groups opened by an undo for this visit only (not saved; the user's next toggle of the group wins). */
  const [openedForUndo, setOpenedForUndo] = useState<ReadonlySet<string>>(() => new Set());
  const groupDefault = useRef(new Map<string, boolean>());

  const layersById = useMemo(() => new Map((layers ?? []).map((l) => [l.id, l])), [layers]);
  const isVisible = useCallback((l: Layer) => isShown(l, vis, removed), [vis, removed]);
  const special = (key: string, fallback = true) => vis[key] ?? fallback;
  const colorRules = useMemo(() => {
    const m = new Map<string, ColorBy>();
    for (const l of layers ?? []) {
      if (l.kind !== "vector") continue;
      const cb = parseColorBy(l.style, l.style?.color && isHexColor(l.style.color) ? l.style.color : "#f59e0b");
      if (cb) m.set(l.id, cb);
    }
    return m;
  }, [layers]);

  // Forget removed ids that are gone from the project, but only after a listing that loaded and is not
  // empty (a failed load keeps the previous list; an empty answer must not wipe the choices).
  useEffect(() => {
    if (layers && layers.length) pruneRemoved(layers.map((l) => l.id));
  }, [layers, pruneRemoved]);

  // The undo notice lives in the panel: closing the panel ends it (the removed list still adds back).
  useEffect(() => {
    if (!panelOpen) setUndo(null);
  }, [panelOpen]);
  const removeFromPanel = (l: Layer) => {
    removeLayer(l.id);
    setUndo({ id: l.id, name: l.name, key: Date.now() });
  };
  const addBack = (l: Layer, announce = true) => {
    restoreLayer(l.id);
    changeVis({ [l.id]: true });
    if (announce) toast(t("layerAddedBackToast", { name: l.name }), "info");
  };

  useEffect(() => {
    saveBasemapPreference(basemap);
  }, [basemap]);

  /** Pending "map" work that ends at the map's next idle: cancelled when the map goes away. */
  const endIdleWaits = useRef(new Set<() => void>());
  const loadUntilIdle = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const end = trackMapUntilIdle(map);
    endIdleWaits.current.add(end);
    map.once("idle", () => endIdleWaits.current.delete(end));
  }, []);

  const basemapShown = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!ready || !mapRef.current) return;
    setProjectBasemap(mapRef.current, activeBasemap);
    // A basemap change the user made loads new tiles (the first one is part of the map's first load).
    if (basemapShown.current !== undefined && basemapShown.current !== activeBasemap) loadUntilIdle();
    basemapShown.current = activeBasemap;
  }, [ready, activeBasemap, loadUntilIdle]);

  // ---------------------------------------------------------------- init
  useEffect(() => {
    if (!container.current) return;
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: container.current,
        style: projectMapStyle,
        center: DEFAULT_CENTER,
        zoom: 12,
        dragRotate: false,
        attributionControl: false,
        transformRequest: (url) => transformRequest(url) ?? { url },
      });
    } catch {
      setMapError(true);
      return;
    }
    mapRef.current = map;
    // Page loading indicator: the map's first load lasts until it is first idle (20 s cap).
    const endFirstLoad = trackMapUntilIdle(map);
    // Dev builds only (removed from production bundles): lets UI tests find features on screen.
    if (import.meta.env.DEV) (window as unknown as { __pwMap?: maplibregl.Map }).__pwMap = map;
    setGestures3d(map, false); // flat map: no tilt or rotation until the 3D view is turned on
    map.addControl(
      // Collapsed to its "i" button with the word MapLibre; a click opens every data credit.
      new CollapsedAttribution({
        compact: true,
        customAttribution: '<a href="https://maplibre.org/" target="_blank" rel="noopener">MapLibre</a>',
      }),
      "bottom-left",
    );
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    map.addControl(
      new maplibregl.GeolocateControl({
        positionOptions: { enableHighAccuracy: true },
        trackUserLocation: true,
        showAccuracyCircle: true,
        fitBoundsOptions: { maxZoom: 18 },
      }),
      "top-right",
    );
    map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-right");
    installReviewIcons(map); // before the shared factory: "rv-…" ids are drawn here
    installImageFactory(map);

    map.on("load", () => {
      map.addLayer({ id: "anchor-raster-top", type: "background", layout: { visibility: "none" }, paint: {} });
      // Detailed map (roads, water, land cover): above the basemap and drone imagery, below every project layer.
      map.addLayer({ id: ANCHOR_DETAIL, type: "background", layout: { visibility: "none" }, paint: {} });
      map.addLayer({ id: "anchor-vector-top", type: "background", layout: { visibility: "none" }, paint: {} });

      map.addSource("cl", { type: "geojson", data: EMPTY });
      map.addLayer({ id: "cl-casing", type: "line", source: "cl", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#0f172a", "line-width": ["interpolate", ["linear"], ["zoom"], 10, 5, 16, 10], "line-opacity": 0.75 } });
      map.addLayer({ id: "cl-line", type: "line", source: "cl", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": ["interpolate", ["linear"], ["zoom"], 10, 3, 16, 6] } });
      map.addSource("cl-marks", { type: "geojson", data: EMPTY });
      map.addSource("gps", { type: "geojson", data: EMPTY });
      map.addLayer({ id: "gps-acc", type: "fill", source: "gps", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": "#3b82f6", "fill-opacity": 0.18 } });
      // Station ticks across the centreline: just above it (after the last draped layer), on the ground in 3D.
      map.addLayer(stationTickLayer("cl-ticks", "cl-marks"));
      // Trees, 3D buildings and place names of the detailed map: after the last draped layer (so the draped
      // layers stay one render-to-texture run in 3D), below every project point, badge and label.
      map.addLayer({ id: ANCHOR_DETAIL_3D, type: "background", layout: { visibility: "none" }, paint: {} });
      // Station tags: below every point, badge and label of the project, so they are placed after them and give
      // way (MapLibre places symbols from the top layer down). Point markers claim their space through the
      // invisible "shield" layers added just above (pts-shield, vsh-*).
      map.addLayer(stationSmallTagLayer("cl-tag-small", "cl-marks"));
      map.addLayer(stationTagLayer("cl-tag", "cl-marks"));
      // Points and labels of every vector layer go here, above all their lines and fills (and the GPS circle):
      // in 3D, MapLibre renders each unbroken run of fill/line/raster layers into its own set of terrain
      // textures, so interleaving them with circles multiplied the work per frame by the number of layers.
      map.addLayer({ id: "anchor-vector-points-top", type: "background", layout: { visibility: "none" }, paint: {} });
      // Saved areas and lines ("วาดพื้นที่"): fill + outline in the type colour, work areas a dashed outline with
      // no fill; the selected one gets a white casing. Above the project's layers, under every marker.
      map.addSource("areas", { type: "geojson", data: EMPTY });
      const isAreaShape: maplibregl.FilterSpecification = ["==", ["get", "k"], "shape"];
      map.addLayer({ id: "areas-fill", type: "fill", source: "areas", filter: ["all", isAreaShape, ["==", ["geometry-type"], "Polygon"], ["!", ["get", "dashed"]]], paint: { "fill-color": ["get", "color"], "fill-opacity": 0.3 } }, "anchor-vector-points-top");
      map.addLayer({ id: "areas-sel", type: "line", source: "areas", filter: ["==", ["get", "id"], ""], layout: { "line-join": "round" }, paint: { "line-color": "#ffffff", "line-width": 8 } }, "anchor-vector-points-top");
      map.addLayer({ id: "areas-casing", type: "line", source: "areas", filter: ["all", isAreaShape, ["get", "dashed"]], layout: { "line-join": "round" }, paint: { "line-color": "#0f172a", "line-width": 5 } }, "anchor-vector-points-top");
      map.addLayer({ id: "areas-line", type: "line", source: "areas", filter: ["all", isAreaShape, ["!", ["get", "dashed"]]], layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": ["get", "color"], "line-width": ["case", ["boolean", ["get", "sel"], false], 3.5, 2.5] } }, "anchor-vector-points-top");
      map.addLayer({ id: "areas-dash", type: "line", source: "areas", filter: ["all", isAreaShape, ["get", "dashed"]], paint: { "line-color": "#ffffff", "line-width": 2.5, "line-dasharray": [4, 2.4] } }, "anchor-vector-points-top");
      map.addLayer({ id: "gps-dot", type: "symbol", source: "gps", filter: ["==", ["geometry-type"], "Point"], layout: { "icon-image": "gps-dot", "icon-allow-overlap": true, "icon-ignore-placement": true } });

      // Point markers always draw (allow-overlap) but never claim collision space (ignore-placement),
      // so they can't hide the km tick labels or each other's code labels.
      map.addSource("pts", { type: "geojson", data: EMPTY, cluster: true, clusterMaxZoom: 14, clusterRadius: 44 });
      // Footprint of every survey marker and cluster for the station tags (drawn nothing; below the markers).
      map.addLayer(
        {
          id: "pts-shield", type: "symbol", source: "pts",
          layout: { "icon-image": ["case", ["has", "point_count"], "shield-44", "shield-30"], "icon-allow-overlap": true, "icon-ignore-placement": false },
        },
        "anchor-vector-points-top",
      );
      map.addLayer({
        id: "pts-cluster", type: "symbol", source: "pts", filter: ["has", "point_count"],
        layout: { "icon-image": ["concat", "cl-", ["to-string", ["get", "point_count"]]], "icon-allow-overlap": true, "icon-ignore-placement": true },
      });
      map.addLayer({
        id: "pts", type: "symbol", source: "pts", filter: ["!", ["has", "point_count"]],
        // "icon": pt-<type> for survey points, rv-<type>-<status>-<u|n> for reports and points under review.
        layout: { "icon-image": ["get", "icon"], "icon-allow-overlap": true, "icon-ignore-placement": true, "symbol-sort-key": ["get", "sort"] },
      });
      map.addLayer({
        id: "pts-label", type: "symbol", source: "pts", minzoom: 15.5, filter: ["!", ["has", "point_count"]],
        layout: { "icon-image": ["concat", "lb-", ["get", "code"]], "icon-anchor": "left", "icon-offset": [16, 0], "icon-allow-overlap": false },
      });
      // Points still in this device's offline queue ("รอส่ง"): distinct dashed style + amber label.
      map.addSource("pts-q", { type: "geojson", data: EMPTY });
      // A queued area: its outline, dashed amber like the queued marker at its centre.
      map.addLayer({ id: "pts-q-area", type: "line", source: "pts-q", filter: ["==", ["geometry-type"], "Polygon"], paint: { "line-color": "#f59e0b", "line-width": 3, "line-dasharray": [2, 1.5] } });
      map.addLayer({
        id: "pts-q", type: "symbol", source: "pts-q", filter: ["==", ["geometry-type"], "Point"],
        layout: { "icon-image": ["concat", "q-", ["get", "point_type"]], "icon-allow-overlap": true, "icon-ignore-placement": true },
      });
      map.addLayer({
        id: "pts-q-label", type: "symbol", source: "pts-q", minzoom: 13, filter: ["==", ["geometry-type"], "Point"],
        layout: { "icon-image": ["concat", "qlb-", ["get", "label"]], "icon-anchor": "left", "icon-offset": [14, 0], "icon-allow-overlap": true, "icon-ignore-placement": true },
      });
      // Codes of saved areas, at their centre (hidden where they would collide).
      map.addLayer({ id: "areas-label", type: "symbol", source: "areas", minzoom: 14, filter: ["==", ["get", "k"], "label"], layout: { "icon-image": ["concat", "lb-", ["get", "code"]], "icon-allow-overlap": false } });
      map.addSource("pt-sel", { type: "geojson", data: EMPTY });
      map.addLayer({ id: "pt-sel", type: "symbol", source: "pt-sel", layout: { "icon-image": ["concat", ["get", "icon"], "-sel"], "icon-allow-overlap": true, "icon-ignore-placement": true } });
      // The spot asked for by ?at= (dashboard rows): a yellow ring with a dark casing, under the selection.
      map.addSource("focus", { type: "geojson", data: EMPTY });
      map.addLayer({ id: "focus-casing", type: "circle", source: "focus", paint: { "circle-radius": 21, "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": "#0f172a", "circle-stroke-width": 6, "circle-stroke-opacity": 0.6 } }, "pt-sel");
      map.addLayer({ id: "focus-ring", type: "circle", source: "focus", paint: { "circle-radius": 21, "circle-color": "rgba(250,204,21,0.12)", "circle-stroke-color": "#facc15", "circle-stroke-width": 3.5 } }, "pt-sel");
      setReady(true);
    });

    map.on("click", (e) => {
      // Drawing or reshaping an area: the map is the drawing surface (AreaDrawer handles the taps).
      if (areaSessionRef.current) return;
      setStationTap(null);
      setFocus(null);
      if (measuringRef.current) return; // the ruler / area tool takes the tap (map/MapTools.tsx)
      if (addModeRef.current === "pick") {
        map.easeTo({ center: e.lngLat, duration: 300 });
        return;
      }
      const hits = map.queryRenderedFeatures(
        [[e.point.x - 10, e.point.y - 10], [e.point.x + 10, e.point.y + 10]],
      );
      const cluster = hits.find((f) => f.layer.id === "pts-cluster");
      if (cluster) {
        const src = map.getSource("pts") as GeoJSONSource;
        src.getClusterExpansionZoom(cluster.properties.cluster_id as number).then((zoom) => {
          map.easeTo({ center: (cluster.geometry as GeoJSON.Point).coordinates as [number, number], zoom: zoom + 0.5 });
        }).catch(() => undefined);
        return;
      }
      if (hits.some((f) => f.layer.id === "pts-q")) {
        toastRef.current(tRef.current("queuedLegend"), "info");
        return;
      }
      const pt = hits.find((f) => f.layer.id === "pts" || f.layer.id === "pt-sel") ?? hits.find((f) => f.layer.id.startsWith("areas-") && f.properties?.id);
      if (pt) {
        setParams((prev) => {
          const next = new URLSearchParams(prev);
          next.set("point", String(pt.properties.id));
          return next;
        });
        return;
      }
      // On the centreline, an area of a layer (flood depth, land use) under the line does not take the tap: the
      // line is drawn above every layer's areas. Layer points and lines keep precedence over the station.
      const station = stationAtRef.current(e.point);
      const isArea = (f: MapGeoJSONFeature) => f.geometry.type === "Polygon" || f.geometry.type === "MultiPolygon";
      // The layer the centreline comes from is the same line: on it, the station is what the tap asks for.
      const ofCenterline = (f: MapGeoJSONFeature) => clLayerIdRef.current !== null && f.layer.id.startsWith(`vl-${clLayerIdRef.current}-`);
      const vec = hits.find((f: MapGeoJSONFeature) => f.layer.id.startsWith("vl-") && !(station && (isArea(f) || ofCenterline(f))));
      if (vec) {
        const id = vec.layer.id.replace(/^vl-/, "").replace(/-(fill|line|circle|icon|label)$/, "");
        // A point feature also gets street-level views of its spot (e.g. a gate to verify before a site visit).
        const geom = vec.geometry as GeoJSON.Geometry;
        const at = geom.type === "Point" ? { lng: geom.coordinates[0], lat: geom.coordinates[1] } : undefined;
        const src = layersRef.current.get(id);
        const order = Array.isArray(src?.style?.field_order) ? src.style.field_order : undefined;
        // Title: the feature's own name (label field, ชื่อ/name…, first file field); the layer name goes underneath.
        const title = featureName(vec as unknown as GeoJSON.Feature, "", src?.style);
        // Image links are live camera frames only on the built-in stations layer; elsewhere they are photos.
        const live = src?.bundle_slug === LIVE_IMAGE_SLUG;
        closePointRef.current();
        setFeatureInfo({ title, layer: src?.name ?? "", props: vec.properties ?? {}, order, at, live });
        return;
      }
      // Detailed map: a building (only when no survey feature is under the finger).
      // Not while they exist at opacity 0 (relief rising, terrain source swap): nothing visible was tapped.
      const bld = buildingsVisible(map) ? hits.find((f) => f.layer.id === BUILDINGS_LAYER) : undefined;
      if (bld) {
        closePointRef.current();
        setFeatureInfo(buildingFeatureInfo(bld.properties ?? {}, tRef.current));
        return;
      }
      // The centreline: the station of the tap, to the metre (closes on a tap anywhere else).
      setStationTap(station);
      // A tap on empty map closes the (non-modal) point detail, as the dark backdrop used to.
      if (!station) closePointRef.current();
    });
    // Tile proxy (Bearer per tile) after the 15-min access token expired: refresh, then re-add the source.
    const lastReload = new Map<string, number>();
    // A tile or icon image the browser cannot decode (an empty or broken tile, an image format the browser
    // lacks) only leaves that tile blank: it is not worth an error in the console. Map errors are handled
    // here, and a decode failure that escapes as an unhandled promise is dropped quietly (only that one).
    const quietDecode = (ev: PromiseRejectionEvent) => {
      const r = ev.reason as { name?: string; message?: string } | undefined;
      if (r?.name === "InvalidStateError" && /could not be decoded/i.test(r.message ?? "")) ev.preventDefault();
    };
    window.addEventListener("unhandledrejection", quietDecode);
    map.on("error", (e: { sourceId?: string; error?: { status?: number } }) => {
      const sourceId = e.sourceId;
      if (!sourceId?.startsWith("rl-") || e.error?.status !== 401) return;
      const now = Date.now();
      if (now - (lastReload.get(sourceId) ?? 0) < 30_000) return;
      lastReload.set(sourceId, now);
      refreshTokenNow().then(() => reloadRasterRef.current(sourceId.slice(3)));
    });

    const aiming = () => addModeRef.current === "pick" || measuringRef.current;
    const pointer = () => {
      if (!areaSessionRef.current) map.getCanvas().style.cursor = aiming() ? "crosshair" : "pointer";
    };
    const unpointer = () => {
      if (!areaSessionRef.current) map.getCanvas().style.cursor = aiming() ? "crosshair" : "";
    };
    ["pts", "pts-cluster", "areas-fill", "areas-line", "areas-dash", "areas-label"].forEach((id) => {
      map.on("mouseenter", id, pointer);
      map.on("mouseleave", id, unpointer);
    });

    const handles = rasterHandles.current;
    return () => {
      window.removeEventListener("unhandledrejection", quietDecode);
      endFirstLoad();
      endIdleWaits.current.forEach((end) => end());
      endIdleWaits.current.clear();
      handles.forEach((h) => h.dispose());
      handles.clear();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const layersRef = useRef(layersById);
  layersRef.current = layersById;
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const tRef = useRef(t);
  tRef.current = t;
  const rasterFailTold = useRef(false);
  const opacityRef = useRef<Record<string, number>>({});

  /** Re-create a raster source so MapLibre re-requests its tiles (with the current token). */
  const reloadRasterRef = useRef((layerId: string) => {
    const map = mapRef.current;
    const handle = rasterHandles.current.get(layerId);
    const id = `rl-${layerId}`;
    if (!map || !handle || !map.getSource(id)) return;
    const visibility = map.getLayer(id) ? map.getLayoutProperty(id, "visibility") : "visible";
    if (map.getLayer(id)) map.removeLayer(id);
    map.removeSource(id);
    map.addSource(id, handle.source);
    map.addLayer(
      { id, type: "raster", source: id, layout: { visibility: visibility === "none" ? "none" : "visible" }, paint: { "raster-opacity": opacityRef.current[layerId] ?? 1 } },
      "anchor-raster-top",
    );
  });

  useEffect(() => {
    if (active) window.setTimeout(() => mapRef.current?.resize(), 0);
  }, [active]);

  useEffect(() => {
    const map = mapRef.current;
    if (map) map.getCanvas().style.cursor = addMode === "pick" ? "crosshair" : "";
  }, [addMode]);

  // ---------------------------------------------------------------- points
  const pointFC = useMemo<FeatureCollection>(
    () => ({
      type: "FeatureCollection",
      features: (points ?? []).filter((p) => !isShape(p)).map((p) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [p.lng, p.lat] },
        properties: { id: p.id, code: p.code, point_type: p.point_type, icon: pointIconId(p), sort: isUrgent(p) ? 3 : p.point_type === "outfall" ? 2 : 1 },
      })),
    }),
    [points],
  );
  useEffect(() => {
    if (!ready) return;
    (mapRef.current?.getSource("pts") as GeoJSONSource | undefined)?.setData(special("__points") ? pointFC : EMPTY);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, pointFC, vis]);

  // Saved areas / lines: the shape (k "shape") and a point at its centre for the code label (k "label").
  const editingShapeId = areaSession?.kind === "edit" ? areaSession.point.id : null;
  const areaFC = useMemo<FeatureCollection>(() => {
    const features: GeoJSON.Feature[] = [];
    for (const p of points ?? []) {
      if (!isShape(p) || p.id === editingShapeId) continue;
      const style = POINT_TYPE_STYLE[p.point_type] ?? POINT_TYPE_STYLE.other;
      const props = { id: p.id, code: p.code, point_type: p.point_type, color: style.color, dashed: p.point_type === "work_area" };
      features.push({ type: "Feature", geometry: p.geometry as GeoJSON.Geometry, properties: { ...props, k: "shape" } });
      features.push({ type: "Feature", geometry: { type: "Point", coordinates: [p.lng, p.lat] }, properties: { ...props, k: "label" } });
    }
    return { type: "FeatureCollection", features };
  }, [points, editingShapeId]);
  useEffect(() => {
    if (!ready) return;
    (mapRef.current?.getSource("areas") as GeoJSONSource | undefined)?.setData(special("__points") ? areaFC : EMPTY);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, areaFC, vis]);

  const queuedFC = useMemo<FeatureCollection>(
    () => ({
      type: "FeatureCollection",
      features: queue.items
        .filter((i) => !i.point_id)
        .flatMap((i): GeoJSON.Feature[] => {
          const shape = i.payload.geometry;
          const at = shape ? centroidOf(verticesOf(shape)) : { lng: i.payload.lng, lat: i.payload.lat };
          const marker: GeoJSON.Feature = {
            type: "Feature",
            geometry: { type: "Point", coordinates: [at.lng, at.lat] },
            properties: { id: i.client_id, point_type: i.payload.point_type, label: t("queuedOnMap") },
          };
          return shape ? [marker, { type: "Feature", geometry: shape as GeoJSON.Geometry, properties: { id: i.client_id } }] : [marker];
        }),
    }),
    [queue.items, t],
  );
  useEffect(() => {
    if (!ready) return;
    (mapRef.current?.getSource("pts-q") as GeoJSONSource | undefined)?.setData(special("__points") ? queuedFC : EMPTY);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, queuedFC, vis]);

  const selected = useMemo(() => points?.find((p) => p.id === selectedId) ?? null, [points, selectedId]);
  useEffect(() => {
    if (!ready) return;
    const src = mapRef.current?.getSource("pt-sel") as GeoJSONSource | undefined;
    const shape = selected && isShape(selected);
    src?.setData(
      selected && !shape
        ? { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: [selected.lng, selected.lat] }, properties: { point_type: selected.point_type, icon: pointIconId(selected) } }] }
        : EMPTY,
    );
    // A selected area: white casing under its outline.
    const map = mapRef.current;
    if (map?.getLayer("areas-sel")) map.setFilter("areas-sel", ["all", ["==", ["get", "k"], "shape"], ["==", ["get", "id"], shape ? selected.id : ""]]);
  }, [ready, selected]);

  // The point detail is non-modal (the map stays bright and usable beside it): measure how much of the map the
  // drawer (right) or bottom sheet (phone / iPad portrait) covers, so the map's own controls and the "+" button
  // move clear of it. offsetLeft/offsetTop ignore the slide-in transform.
  const detailSheet = useRef<HTMLDivElement>(null);
  const [cover, setCover] = useState({ r: 0, b: 0 });
  const detailOpen = Boolean(selected) && active;
  useEffect(() => {
    if (!detailOpen) {
      setCover({ r: 0, b: 0 });
      return;
    }
    const measure = () => {
      const node = detailSheet.current;
      const box = container.current?.getBoundingClientRect();
      if (!node || !box) return;
      const r = drawer ? Math.max(0, Math.round(box.right - node.offsetLeft)) : 0;
      const b = drawer ? 0 : Math.max(0, Math.round(box.bottom - node.offsetTop));
      setCover((c) => (c.r === r && c.b === b ? c : { r, b }));
    };
    const raf = requestAnimationFrame(measure);
    const ro = new ResizeObserver(measure);
    if (detailSheet.current) ro.observe(detailSheet.current);
    if (container.current) ro.observe(container.current);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [detailOpen, drawer]);

  // fly to a point requested through ?point= (e.g. "show on map" from the list)
  const flownTo = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || !active || !selected || flownTo.current === selected.id) return;
    flownTo.current = selected.id;
    fitted.current = true;
    const map = mapRef.current!;
    // keep the point visible beside the drawer (≥ md) or above the bottom sheet (phone)
    const el = map.getContainer();
    let offset: [number, number];
    if (drawer) offset = [-Math.min(580, el.clientWidth * 0.6) / 2, 0];
    else {
      // The phone detail sheet is "compact" (55 % of the viewport): centre the point in what is left above it.
      const rect = el.getBoundingClientRect();
      const sheetTop = window.innerHeight * (1 - 0.55);
      const covered = Math.max(0, Math.min(rect.height, rect.bottom - sheetTop));
      offset = [0, -covered / 2];
    }
    if (isShape(selected) && selected.geometry) {
      // An area: frame the whole shape beside the drawer / above the sheet.
      const [w, s, e, n] = turf.bbox(selected.geometry as GeoJSON.Geometry);
      const box = map.getContainer();
      const side = drawer ? Math.min(580, box.clientWidth * 0.6) : 0;
      const below = drawer ? 0 : Math.max(0, -offset[1] * 2);
      map.fitBounds([[w, s], [e, n]], { padding: { top: 90, left: 40, right: 40 + side, bottom: 40 + below }, maxZoom: 19, duration: 700 });
      return;
    }
    map.flyTo({ center: [selected.lng, selected.lat], zoom: Math.max(map.getZoom(), 17), duration: 700, offset });
  }, [ready, active, selected, drawer]);

  // ?at=lng,lat,zoom&layer=<id> (SPEC-B 8, dashboard rows): fly there, switch the layer on (back into the panel if
  // it was taken out), ring the spot, and open the feature found exactly there once the layer has loaded.
  // The two parameters are used up (removed from the address), so the same row can be opened again.
  useEffect(() => {
    if (!ready || !active || !atParam) return;
    if (layerParam && layers === null) return; // wait for the layer list
    const [lng, lat, z] = atParam.split(",").map((s) => Number(s));
    const consume = () =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete("at");
          next.delete("layer");
          return next;
        },
        { replace: true },
      );
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      consume();
      return;
    }
    const zoom = Number.isFinite(z) ? Math.min(20, Math.max(3, z)) : 16;
    const l = layerParam ? layersById.get(layerParam) : undefined;
    if (l) {
      if (removed.has(l.id)) restoreLayer(l.id);
      changeVis({ [l.id]: true });
    }
    fitted.current = true;
    mapRef.current!.flyTo({ center: [lng, lat], zoom, duration: 800 });
    setFocus({ lng, lat, layer: l ? l.id : null });
    consume();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, active, atParam, layerParam, layers]);
  useEffect(() => {
    if (!ready) return;
    (mapRef.current?.getSource("focus") as GeoJSONSource | undefined)?.setData(
      focus ? { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: [focus.lng, focus.lat] }, properties: {} }] } : EMPTY,
    );
  }, [ready, focus]);
  // The feature at the focused spot: open its details once its layer's body is on the map (vector layers only).
  useEffect(() => {
    if (!ready || !focus?.layer) return;
    const l = layersRef.current.get(focus.layer);
    if (!l || l.kind !== "vector") return;
    let tries = 0;
    const timer = window.setInterval(() => {
      tries += 1;
      const body = vectorBodies.current.get(l.id)?.fc;
      if (!body && tries < 120) return; // up to 30 s for the download
      window.clearInterval(timer);
      if (!body) return;
      const hit = body.features.find((f) => {
        const a = anchor(f);
        return a !== null && Math.abs(a[0] - focus.lng) < 2e-6 && Math.abs(a[1] - focus.lat) < 2e-6;
      });
      if (!hit) return;
      const geom = hit.geometry;
      const at = geom?.type === "Point" ? { lng: geom.coordinates[0], lat: geom.coordinates[1] } : undefined;
      const order = Array.isArray(l.style?.field_order) ? l.style.field_order : undefined;
      setFeatureInfo({ title: featureName(hit, "", l.style), layer: l.name, props: (hit.properties ?? {}) as Record<string, unknown>, order, at, live: l.bundle_slug === LIVE_IMAGE_SLUG });
    }, 250);
    return () => window.clearInterval(timer);
  }, [ready, focus]);

  // ---------------------------------------------------------------- centerline
  const clRef = project.settings.centerline;
  const clLayer = clRef ? layersById.get(clRef.layer_id) : undefined;
  const [clBbox, setClBbox] = useState<[number, number, number, number] | null>(null);
  const clTracked = useRef(false);
  // A failed centreline download: told once, and tried again when the centreline is switched off and on.
  const clFailed = useRef<"no" | "failed" | "retryOnShow">("no");
  const [clRetry, setClRetry] = useState(0);
  const [clLoadFailed, setClLoadFailed] = useState(false);
  const stationMarksRef = useRef<StationMark[]>([]);
  const stationBearingRef = useRef(0);
  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current!;
    const clear = () => {
      (map.getSource("cl") as GeoJSONSource).setData(EMPTY);
      stationMarksRef.current = [];
      (map.getSource("cl-marks") as GeoJSONSource).setData(EMPTY);
      clLineRef.current = null;
      setClCoords(null);
      setStationTap(null);
      setCenterlineKm(null);
      setClBbox(null);
    };
    if (!clRef || !clLayer) {
      clear();
      clFailed.current = "no";
      setClLoadFailed(false);
      return;
    }
    let cancelled = false;
    // The first centreline download is part of the map's first load (page loading indicator until idle).
    const first = !clTracked.current;
    clTracked.current = true;
    const fetching = fetchLayerGeojson(project.id, clLayer);
    if (first) trackPending("map", fetching).catch(() => undefined);
    fetching
      .then((fc) => {
        if (cancelled) return;
        const merged = toCenterline(fc.features[clRef.feature_index]);
        if (!merged) return clear();
        // settings.centerline.reverse: km 0 at the line's other end (same as the server's chainage).
        const line = clRef.reverse ? { ...merged, geometry: { ...merged.geometry, coordinates: [...merged.geometry.coordinates].reverse() } } : merged;
        const segs = project.settings.segments ?? [];
        const decor = centerlineDecor(line, segs.length ? segs : [{ key: "all", name: "", start_m: 0, end_m: 1e9, color: "#22d3ee" }], t("km"));
        // parts of the line not covered by any segment still show in a neutral colour
        const base = { ...line, properties: { color: "#e2e8f0" } };
        (map.getSource("cl") as GeoJSONSource).setData({ type: "FeatureCollection", features: [base, ...decor.segments.features] });
        // Station marks every 100 m (ticks, "16+000" and "+100" tags); tags re-sided when the map turns.
        stationMarksRef.current = stationMarks(line.geometry.coordinates);
        stationBearingRef.current = map.getBearing();
        (map.getSource("cl-marks") as GeoJSONSource).setData(stationMarksGeojson(stationMarksRef.current, stationBearingRef.current));
        clLineRef.current = line.geometry.coordinates;
        setClCoords(line.geometry.coordinates);
        setStationTap(null);
        setCenterlineKm(decor.lengthKm);
        setClBbox(turf.bbox(line) as [number, number, number, number]);
        if (first) loadUntilIdle();
        clFailed.current = "no";
        setClLoadFailed(false);
      })
      .catch((err) => {
        if (cancelled) return;
        clear();
        const e = noteError(err);
        if (e.aborted) return;
        clFailed.current = "failed";
        setClLoadFailed(true);
        toast(`${t("centerline")}: ${api.errorText(e, t)}`, "error");
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, project.id, clRef, clLayer, project.settings.segments, t, loadUntilIdle, clRetry]);

  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current!;
    const v = special("__centerline") ? "visible" : "none";
    ["cl-casing", "cl-line", "cl-ticks", "cl-tag", "cl-tag-small"].forEach((id) => map.setLayoutProperty(id, "visibility", v));
    if (v === "none") setStationTap(null);
    if (v === "none" && clFailed.current === "failed") clFailed.current = "retryOnShow";
    else if (v === "visible" && clFailed.current === "retryOnShow") {
      clFailed.current = "no";
      setClRetry((n) => n + 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, vis]);

  // Tap on the centreline: marker on the line and a callout with the station (SPEC-A addendum 3, 3.2).
  useEffect(() => {
    if (featureInfo || selectedId || addMode !== null) setStationTap(null);
  }, [featureInfo, selectedId, addMode]);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !stationTap) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setStationTap(null);
    };
    window.addEventListener("keydown", onKey);
    // Callout on the side with more room (left near the right edge of the map).
    const q = map.project([stationTap.lng, stationTap.lat]);
    const left = q.x > map.getContainer().clientWidth - 150; // the callout is about 110 px wide, 29 px off the dot
    const el = stationTapElement(t("stationTapTitle"), chainageLabel(stationTap.m, lang), left);
    const marker = new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat([stationTap.lng, stationTap.lat]).addTo(map);
    return () => {
      window.removeEventListener("keydown", onKey);
      marker.remove();
    };
  }, [ready, stationTap, t, lang]);

  // Tags sit beside the line on the side facing right on screen: recompute when the map has turned (3D).
  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current!;
    const onRotateEnd = () => {
      const b = map.getBearing();
      if (Math.abs(b - stationBearingRef.current) < 10 || !stationMarksRef.current.length) return;
      stationBearingRef.current = b;
      (map.getSource("cl-marks") as GeoJSONSource | undefined)?.setData(stationMarksGeojson(stationMarksRef.current, b));
    };
    map.on("rotateend", onRotateEnd);
    return () => {
      map.off("rotateend", onRotateEnd);
    };
  }, [ready]);

  // ---------------------------------------------------------------- vector + raster layers
  const loadVector = (l: Layer, track: boolean) => {
    const src = vectorIds(l.id).src;
    // Pending (page loading indicator) from the moment it is queued until the map is idle with the data
    // (only for the map's first load and the user's own actions in this tab).
    const job = queueLayerFetch(async () => {
      if (!mapMounted.current) return;
      // Turned off or removed from the panel while waiting in the queue: skip the download, fetch when shown next time.
      if (!isShown(l, visRef.current, removedRef.current)) return void vectorSkipped.current.add(l.id);
      const kept = vectorBodies.current.get(l.id);
      const fc = kept && kept.key === l.updated_at ? kept.fc : await fetchLayerGeojson(project.id, l);
      const source = mapRef.current?.getSource(src) as GeoJSONSource | undefined;
      if (!source) return;
      // Turned off while it was downloading: keep the map's copy empty (see "off frees" below).
      if (!isShown(l, visRef.current, removedRef.current)) return void vectorSkipped.current.add(l.id);
      source.setData(fc);
      vectorHasData.current.add(l.id);
      vectorBodies.current.set(l.id, { key: l.updated_at, fc });
      markVectorFailed(l.id, false);
      if (track) loadUntilIdle();
      const cb = parseColorBy(l.style, l.style?.color ?? "#f59e0b");
      const other = cb ? countClasses(cb, fc).other > 0 : false;
      setOtherSeen((s) => (Boolean(s[l.id]) === other ? s : { ...s, [l.id]: other }));
    });
    (track ? trackPending("map", job, { label: l.name }) : job).catch((err) => {
      const e = noteError(err);
      if (e.aborted) return;
      // Already turned off again: the next "on" downloads it (as for a dropped queued download).
      if (isShown(l, visRef.current, removedRef.current)) markVectorFailed(l.id, true);
      else vectorSkipped.current.add(l.id);
      toast(`${l.name}: ${api.errorText(e, t)}`, "error");
    });
  };
  useEffect(() => {
    if (!ready || !layers) return;
    const map = mapRef.current!;
    const sorted = [...layers].sort((a, b) => a.sort_order - b.sort_order);
    const alive = new Set(sorted.map((l) => l.id));
    const wantedImages = new Set<string>();
    const firstRun = layersFirstRun.current;
    layersFirstRun.current = false;
    const tracked = (id: string) => firstRun || userShown.current.has(id);

    // remove deleted
    vectorLoaded.current.forEach((id) => {
      if (alive.has(id)) return;
      const ids = vectorIds(id);
      [ids.fill, ids.line, ids.circle, ids.icon, ids.label, `vsh-${id}`].forEach((x) => map.getLayer(x) && map.removeLayer(x));
      if (map.getSource(ids.src)) map.removeSource(ids.src);
      vectorLoaded.current.delete(id);
      vectorHasData.current.delete(id);
      vectorBodies.current.delete(id);
    });
    rasterHandles.current.forEach((h, id) => {
      if (alive.has(id)) return;
      if (map.getLayer(`rl-${id}`)) map.removeLayer(`rl-${id}`);
      if (map.getSource(`rl-${id}`)) map.removeSource(`rl-${id}`);
      h.dispose();
      rasterHandles.current.delete(id);
    });

    for (const l of sorted) {
      const show = isShown(l, vis, removed);
      const op = opacity[l.id] ?? (l.kind === "raster" ? (l.opacity ?? l.style?.opacity ?? 1) : (l.style?.opacity ?? 0.9));
      if (l.kind === "vector") {
        const ids = vectorIds(l.id);
        const single = l.style?.color && isHexColor(l.style.color) ? l.style.color : "#f59e0b";
        // style.color_by: one colour per class of an attribute (fill, line, circle and the icon badges).
        const rule = colorRules.get(l.id) ?? null;
        const color: string | maplibregl.ExpressionSpecification = rule ? colorExpression(rule) : single;
        const width = l.style?.width ?? 3;
        const fillOp = l.style?.fill_opacity ?? 0.2;
        if (!map.getSource(ids.src)) {
          if (!show) continue;
          map.addSource(ids.src, { type: "geojson", data: EMPTY });
          map.addLayer({ id: ids.fill, type: "fill", source: ids.src, filter: ["in", ["geometry-type"], ["literal", ["Polygon", "MultiPolygon"]]], paint: {} }, "anchor-vector-top");
          map.addLayer({ id: ids.line, type: "line", source: ids.src, filter: ["in", ["geometry-type"], ["literal", ["LineString", "MultiLineString", "Polygon", "MultiPolygon"]]], layout: { "line-join": "round", "line-cap": "round" }, paint: {} }, "anchor-vector-top");
          map.addLayer({ id: ids.circle, type: "circle", source: ids.src, filter: ["in", ["geometry-type"], ["literal", ["Point", "MultiPoint"]]], paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 3, 16, 6], "circle-stroke-color": "#ffffff", "circle-stroke-width": 1.5 } }, "anchor-vector-points-top");
          vectorLoaded.current.add(l.id);
          loadVector(l, tracked(l.id));
        } else if (show && vectorSkipped.current.delete(l.id)) loadVector(l, tracked(l.id));
        else if (!show && vectorHasData.current.delete(l.id)) {
          // Off frees: a hidden layer's source is emptied, which releases MapLibre's worker copy, its tile index
          // and cached tiles (about 25-50 MB per large layer, measured). The style layers stay, so colours,
          // labels, icons, opacity and order are unchanged; showing it again sets the kept body (vectorBodies; a
          // layer removed from the panel keeps it too) through the same queue as a first load, with no download.
          (map.getSource(ids.src) as GeoJSONSource).setData(EMPTY);
          vectorSkipped.current.add(l.id);
        } else if (!show && vectorFailedRef.current.has(l.id)) {
          // A failed download is tried again when the layer is shown next (off and on, or added back).
          vectorSkipped.current.add(l.id);
          markVectorFailed(l.id, false);
        }
        map.setPaintProperty(ids.fill, "fill-color", color);
        map.setPaintProperty(ids.fill, "fill-opacity", fillOp * op);
        map.setPaintProperty(ids.line, "line-color", color);
        map.setPaintProperty(ids.line, "line-width", width);
        map.setPaintProperty(ids.line, "line-opacity", op);
        // style.label_style "station" (SPEC-A addendum 3, 3.3): a small dark dot with a white ring, no icon,
        // and the label drawn as the small dark station tag.
        const station = l.style?.label_style === "station";
        map.setPaintProperty(ids.circle, "circle-color", station ? STATION_INK : color);
        map.setPaintProperty(ids.circle, "circle-radius", station ? 3.5 : ["interpolate", ["linear"], ["zoom"], 10, 3, 16, 6]);
        map.setPaintProperty(ids.circle, "circle-stroke-width", station ? 1.75 : 1.5);
        map.setPaintProperty(ids.circle, "circle-opacity", op);
        map.setPaintProperty(ids.circle, "circle-stroke-opacity", op);
        [ids.fill, ids.line].forEach((x) => map.setLayoutProperty(x, "visibility", show ? "visible" : "none"));
        // Footprint of this layer's points for the station tags (they give way to point markers).
        const shieldId = `vsh-${l.id}`;
        if (!map.getLayer(shieldId)) {
          map.addLayer(
            {
              id: shieldId, type: "symbol", source: ids.src, filter: ["in", ["geometry-type"], ["literal", ["Point", "MultiPoint"]]],
              layout: { "icon-image": "shield-24", "icon-allow-overlap": true, "icon-ignore-placement": false },
            },
            "pts-shield",
          );
        }
        map.setLayoutProperty(shieldId, "visibility", show ? "visible" : "none");
        // Points of a layer with style.icon: one symbol layer with a canvas badge (circle + glyph) instead of
        // the circle layer; a small plain dot below z14 so city-wide views do not become a pile of badges.
        const icon = station ? null : (layerIcon(l.style?.icon)?.key ?? null);
        map.setLayoutProperty(ids.circle, "visibility", show && !icon ? "visible" : "none");
        if (icon) {
          // With a colour rule the dot / badge image is chosen per class; every class's images are kept.
          const image = (rule
            ? ["step", ["zoom"],
                byValue(rule, rule.stops.map((s) => dotImageId(s.color)), dotImageId(rule.other_color)),
                ICON_BADGE_ZOOM,
                byValue(rule, rule.stops.map((s) => badgeImageId(icon, s.color)), badgeImageId(icon, rule.other_color))]
            : ["step", ["zoom"], dotImageId(single), ICON_BADGE_ZOOM, badgeImageId(icon, single)]) as maplibregl.ExpressionSpecification;
          if (!map.getLayer(ids.icon)) {
            map.addLayer(
              {
                id: ids.icon, type: "symbol", source: ids.src, filter: ["in", ["geometry-type"], ["literal", ["Point", "MultiPoint"]]],
                layout: { "icon-image": image, "icon-size": ICON_SIZE, "icon-allow-overlap": true, "icon-ignore-placement": true },
              },
              map.getLayer(ids.label) ? ids.label : "anchor-vector-points-top",
            );
          } else map.setLayoutProperty(ids.icon, "icon-image", image);
          map.setPaintProperty(ids.icon, "icon-opacity", op);
          map.setLayoutProperty(ids.icon, "visibility", show ? "visible" : "none");
          for (const c of rule ? colorByColors(rule) : [single]) {
            wantedImages.add(dotImageId(c));
            wantedImages.add(badgeImageId(icon, c));
          }
        } else if (map.getLayer(ids.icon)) map.removeLayer(ids.icon);
        // Optional labels from style.label_field (drawn as images: no glyph server needed for Thai).
        const field = typeof l.style?.label_field === "string" && l.style.label_field.trim() ? l.style.label_field : null;
        const labelLayer = map.getLayer(ids.label);
        const currentField = labelLayer ? (map.getLayoutProperty(ids.label, "icon-image") as unknown[] | undefined) : undefined;
        const wanted = field ? ["concat", station ? "sts-" : "vlb-", ["to-string", ["get", field]]] : null;
        if (labelLayer && JSON.stringify(currentField) !== JSON.stringify(wanted)) map.removeLayer(ids.label);
        if (wanted && !map.getLayer(ids.label)) {
          map.addLayer(
            {
              id: ids.label, type: "symbol", source: ids.src, minzoom: 13, filter: ["has", field!],
              layout: { "icon-image": wanted as maplibregl.ExpressionSpecification, "icon-allow-overlap": false, "icon-padding": 2, "symbol-placement": "point" },
            },
            "anchor-vector-points-top",
          );
        }
        if (map.getLayer(ids.label)) {
          map.setLayoutProperty(ids.label, "visibility", show ? "visible" : "none");
          // With a badge the label sits below it instead of on top of it; a station tag sits beside its dot.
          map.setLayoutProperty(ids.label, "icon-anchor", icon ? "top" : station ? "left" : "center");
          map.setLayoutProperty(ids.label, "icon-offset", icon ? LABEL_BELOW_BADGE : station ? [7, 0] : [0, 0]);
        }
      } else if (l.status === "ready") {
        const id = `rl-${l.id}`;
        opacityRef.current[l.id] = op;
        if (map.getLayer(id)) {
          map.setLayoutProperty(id, "visibility", show ? "visible" : "none");
          map.setPaintProperty(id, "raster-opacity", op);
          continue;
        }
        if (!show || rasterState[l.id] === "loading" || rasterState[l.id] === "error") continue;
        setRasterState((s) => ({ ...s, [l.id]: "loading" }));
        const track = tracked(l.id);
        const opening = openRasterLayer(project.id, l);
        (track ? trackPending("map", opening, { label: l.name }) : opening)
          .then((handle) => {
            const m = mapRef.current;
            if (!m || m.getSource(id)) return handle.dispose();
            // Switched off or taken out of the panel while it was opening: add it hidden (no tiles are
            // fetched for a hidden layer); turning it on later only changes its visibility.
            const nowShown = isShown(l, visRef.current, removedRef.current);
            m.addSource(id, handle.source);
            m.addLayer(
              { id, type: "raster", source: id, layout: { visibility: nowShown ? "visible" : "none" }, paint: { "raster-opacity": opacityRef.current[l.id] ?? op } },
              "anchor-raster-top",
            );
            rasterHandles.current.set(l.id, handle);
            setRasterState((s) => ({ ...s, [l.id]: handle.fallback ? "fallback" : "ok" }));
            if (nowShown && track) loadUntilIdle();
          })
          .catch((err) => {
            noteError(err);
            setRasterState((s) => ({ ...s, [l.id]: "error" }));
            // Told once per visit (several imagery layers usually fail together); the panel names each one.
            if (!rasterFailTold.current) {
              rasterFailTold.current = true;
              const e = api.toApiError(err);
              const reason = e.badBody || e.stalled ? ` ${api.errorText(e, tRef.current)}` : "";
              toastRef.current(`${tRef.current("rasterLoadFailedToast")}${reason}`, "error");
            }
          });
      }
    }
    // Badge and dot images nobody uses any more (colour or icon changed, layer deleted).
    for (const id of map.listImages()) {
      if ((id.startsWith("vli-") || id.startsWith("vld-")) && !wantedImages.has(id)) map.removeImage(id);
    }
    // The user's choices are used up by this pass (a later download of the same layer is not theirs).
    userShown.current.clear();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, layers, vis, removed, colorRules, opacity, project.id]);

  // ---------------------------------------------------------------- initial fit
  useEffect(() => {
    if (!ready || fitted.current || points === null || layers === null) return;
    if (clRef && clLayer && !clBbox) return; // wait for the centerline
    const map = mapRef.current!;
    let box: number[] | null = clBbox;
    // The centreline is hidden from this role: open on the project's working area all the same.
    if (!box && project.map_extent?.length === 4) box = project.map_extent;
    if (!box && points.length) box = turf.bbox(pointFC);
    if (!box) {
      const withBox = layers.filter((l) => l.bbox);
      if (withBox.length) {
        box = [
          Math.min(...withBox.map((l) => l.bbox![0])), Math.min(...withBox.map((l) => l.bbox![1])),
          Math.max(...withBox.map((l) => l.bbox![2])), Math.max(...withBox.map((l) => l.bbox![3])),
        ];
      }
    }
    fitted.current = true;
    if (box && box.every(Number.isFinite)) {
      if (box[0] === box[2] && box[1] === box[3]) map.jumpTo({ center: [box[0], box[1]], zoom: 16 });
      // Small screens: the row of map buttons at the top left ends about 52 px down and a pin rises ~30 px above
      // its point, so the first view starts the data below that row (round 4, F8).
      else map.fitBounds([[box[0], box[1]], [box[2], box[3]]], { padding: wide ? 48 : { top: 100, bottom: 48, left: 40, right: 40 }, maxZoom: 17, duration: 0 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, points, layers, clBbox, clRef, clLayer, pointFC, project.map_extent]);

  const zoomToLayer = (l: Layer) => {
    const b = l.bbox;
    if (!b || !mapRef.current) return;
    mapRef.current.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 48, maxZoom: 18 });
    if (!wide) setPanelOpen(false);
  };

  // Every vector layer can be restyled for this project by editors and up (project, template and built-in
  // layers alike: PATCH …/layers/{id}/style); viewers and contributors get no style controls.
  const canStyle = (l: Layer) => access.can.edit_layers && isStylable(l);
  const styleLayer = (l: Layer, patch: LayerStyle | null) => {
    // The saved opacity is what the team sees: this device's own slider value follows it.
    if (patch && typeof patch.opacity === "number") setLayerOpacity(l.id, patch.opacity);
    void saveLayerStyle({
      projectId: project.id,
      layer: l,
      patch,
      apply: (update) => setLayers((prev) => prev?.map((x) => (x.id === l.id ? update(x) : x)) ?? prev),
      onError: (err) => toast(t("styleSaveFailed", { name: l.name, msg: noteError(err).message }), "error"),
    }).then((out) => {
      if (out && patch === null) {
        setLayerOpacity(l.id, typeof out.style?.opacity === "number" ? out.style.opacity : 0.9);
        toast(t("styleResetDone", { name: l.name }), "success");
      }
    });
  };

  // ---------------------------------------------------------------- GPS overlay
  const showGps = useCallback((fix: GpsFix | null) => {
    const src = mapRef.current?.getSource("gps") as GeoJSONSource | undefined;
    if (!src) return;
    if (!fix) return src.setData(EMPTY);
    const pt = turf.point([fix.lng, fix.lat]);
    src.setData(turf.featureCollection<GeoJSON.Geometry>([turf.circle(pt, Math.max(fix.accuracy_m, 1), { units: "meters", steps: 48 }), pt]));
    mapRef.current?.easeTo({ center: [fix.lng, fix.lat], zoom: Math.max(mapRef.current.getZoom(), 17), duration: 400 });
  }, []);
  useEffect(() => {
    if (addMode !== "gps") showGps(null);
  }, [addMode, showGps]);

  const closeDetail = () => {
    flownTo.current = null;
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete("point");
      return next;
    });
  };
  closePointRef.current = () => {
    if (selectedId) closeDetail();
  };
  const selectPoint = (id: string) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("point", id);
      return next;
    });

  // ---------------------------------------------------------------- areas ("วาดพื้นที่")
  const cancelArea = () => {
    const s = areaSessionRef.current;
    setAreaSession(null);
    if (s?.kind === "edit") selectPoint(s.point.id); // back to its detail
  };
  const startReshape = (p: Point) => {
    setEditPoint(null);
    setPanelOpen(false);
    setLegendOpen(false);
    setBasemapOpen(false);
    closeDetail();
    setAreaSession({ kind: "edit", point: p });
  };
  const saveShape = async (v: Position[]): Promise<boolean> => {
    const s = areaSessionRef.current;
    if (s?.kind !== "edit") return false;
    try {
      const updated = await projectsApi.updatePoint(project.id, s.point.id, { geometry: toPolygon(v) });
      upsertPoint(updated);
      toast(t("arShapeSaved", { code: updated.code }));
      setAreaSession(null);
      selectPoint(updated.id);
      return true;
    } catch (err) {
      toast(noteError(err).message, "error");
      return false;
    }
  };

  // ---------------------------------------------------------------- map tools
  const drawerRef = useRef(drawer);
  drawerRef.current = drawer;
  const setMapTool = useCallback((next: MapToolId | null) => {
    if (next) setTerrainOptions(false);
    // Measuring below 900 px: the point detail (a bottom sheet there) and a feature sheet would cover the panel.
    if ((next === "ruler" || next === "area") && !drawerRef.current) {
      closePointRef.current();
      setFeatureInfo(null);
    }
    setMapToolState(next);
  }, []);
  /** A search result: open its detail (the detail effect flies there, beside the drawer or above the sheet). */
  const openFromSearch = useCallback(
    (p: Point) => {
      flownTo.current = null;
      setFeatureInfo(null);
      const map = mapRef.current;
      if (map && p.id === selectedId) {
        // Already open: the detail effect does not run again, so fly from here (clear of the drawer).
        const w = map.getContainer().clientWidth;
        map.flyTo({ center: [p.lng, p.lat], zoom: Math.max(map.getZoom(), 17), duration: 700, offset: drawerRef.current ? [-Math.min(580, w * 0.6) / 2, 0] : [0, 0] });
        return;
      }
      setParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set("point", p.id);
        return next;
      });
    },
    [setParams, selectedId],
  );
  const measuringOnPhone = !wide && (mapTool === "ruler" || mapTool === "area");

  // ---------------------------------------------------------------- render helpers
  // Layers removed from the panel on this device are left out of every list below (and the legend).
  const vectorLayers = (layers ?? []).filter((l) => l.kind === "vector" && !removed.has(l.id));
  const rasterLayers = [...(layers ?? []).filter((l) => l.kind === "raster" && !removed.has(l.id))].sort(
    (a, b) => Number(Boolean(b.is_template)) - Number(Boolean(a.is_template)) || a.sort_order - b.sort_order,
  );
  const removedLayers = (layers ?? []).filter((l) => removed.has(l.id) && (l.kind === "vector" || l.kind === "raster")).sort((a, b) => a.sort_order - b.sort_order);
  const statusChips = rasterLayers.filter((l) => l.status && l.status !== "ready");
  const vectorGroups = splitGroups(vectorLayers);
  const vectorRow = (l: Layer) => {
    const rule = colorRules.get(l.id) ?? null;
    return (
      <LayerRow
        key={l.id}
        name={l.name}
        meta={
          vectorFailed[l.id] && isVisible(l)
            ? t("vectorLoadFailed")
            : l.is_template && l.group ? `${l.feature_count ?? 0} ${t("features")}` : `${l.feature_count ?? 0} ${t("features")} · ${l.source_format.toUpperCase()}`
        }
        tone={vectorFailed[l.id] && isVisible(l) ? "error" : undefined}
        checked={isVisible(l)}
        onToggle={(v) => changeVis({ [l.id]: v })}
        onZoom={l.bbox ? () => zoomToLayer(l) : undefined}
        opacity={opacity[l.id] ?? l.style?.opacity ?? 0.9}
        // Editors set the saved opacity in the style controls; others keep this device-only slider.
        onOpacity={canStyle(l) ? undefined : (v) => setLayerOpacity(l.id, v)}
        color={l.style?.color ?? "#f59e0b"}
        icon={l.style?.icon}
        colorBy={rule}
        otherSeen={Boolean(otherSeen[l.id])}
        // A layer coloured by an attribute has no single colour to pick: the options say why instead.
        styleEditor={canStyle(l) ? <LayerStyleEditor layer={l} onSave={(p) => styleLayer(l, p)} onReset={() => styleLayer(l, null)} /> : undefined}
        onRemove={() => removeFromPanel(l)}
        rowId={l.id}
        description={l.description}
        source={l.source}
      />
    );
  };

  const layerPanel = (
    <div className="space-y-4 focus:outline-none" data-layer-panel tabIndex={-1}>
      <div className="space-y-1">
        <LayerRow
          name={reportsOnly ? t("tab_reports") : t("tab_points")}
          // A list that failed is not "0 points".
          meta={points ? `${points.length} ${t("points")}` : pointsError ? t("pointsNotLoaded") : t("loading")}
          tone={!points && pointsError ? "error" : undefined}
          checked={special("__points")}
          onToggle={(v) => changeVis({ __points: v })}
          swatch="#10b981"
        />
        {/* settings.centerline is null for a role that may not see the centreline's layer (backend round 2), so
            "no centreline" is said only to those who manage settings; others simply get no row. */}
        {(clRef || access.can.manage_settings) && <LayerRow
          name={t("centerline")}
          meta={clLoadFailed ? t("vectorLoadFailed") : centerlineKm ? t("lineLength", { km: centerlineKm.toFixed(2) }) : t("noCenterline")}
          tone={clLoadFailed ? "error" : undefined}
          checked={special("__centerline")}
          onToggle={(v) => changeVis({ __centerline: v })}
          swatch="#0ea5e9"
          disabled={!centerlineKm && !clLoadFailed}
          onZoom={clBbox ? () => mapRef.current?.fitBounds([[clBbox[0], clBbox[1]], [clBbox[2], clBbox[3]]], { padding: 48 }) : undefined}
          rowId="__centerline"
        />}
        {mapDetail.info?.detail && (
          // The same preference as the switch in the 3D options: usable on the flat map too.
          <LayerRow
            name={t("mdDetail")}
            meta={mapDetail.failed.detail ? t("mdFailedNote") : mapDetail.loading.detail && mapDetail.prefs.detail ? t("mdLoading") : t("mdDetailMeta")}
            tone={mapDetail.failed.detail ? "error" : undefined}
            loading={mapDetail.loading.detail && mapDetail.prefs.detail && !mapDetail.failed.detail}
            checked={mapDetail.prefs.detail && !mapDetail.failed.detail}
            onToggle={(v) => mapDetail.setPref("detail", v)}
            swatch="#86b85a"
            description={t("mdDetailInfo")}
            source="© OpenStreetMap contributors (ODbL)"
            rowId="__map-detail"
          />
        )}
      </div>
      {/* A list that failed to load is an error with a retry, never "no layers". */}
      {!layers && layersError ? (
        <ErrorBox message={layersError} onRetry={() => trackPending("shell", reloadLayers(), { label: t("ldLayers") })} />
      ) : layers && !layers.length ? (
        <p className="text-sm text-slate-500">{t("noLayers")}</p>
      ) : !layers ? (
        <p className="text-sm text-slate-500">{t("loading")}</p>
      ) : null}
      {rasterLayers.length > 0 && (
        <div className="space-y-1">
          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">{t("raster")}</h3>
          {rasterLayers.map((l) => (
            <LayerRow
              key={l.id}
              name={l.name}
              badge={l.is_template ? t("templateLayerBadge") : undefined}
              meta={
                l.status === "ready"
                  ? rasterState[l.id] === "error"
                    ? t("rasterLoadFailed")
                    : `${l.source_format.toUpperCase()}${l.maxzoom ? ` · z${l.minzoom ?? 0}–${l.maxzoom}` : ""}`
                  : l.status === "failed"
                    ? `${t("rasterFailed")}${l.status_message ? `: ${l.status_message}` : ""}`
                    : l.status === "queued"
                      ? t("rasterQueued")
                      : t("rasterProcessing")
              }
              tone={l.status === "failed" || rasterState[l.id] === "error" ? "error" : l.status !== "ready" ? "busy" : undefined}
              checked={isVisible(l)}
              disabled={l.status !== "ready"}
              onToggle={(v) => changeVis({ [l.id]: v })}
              onZoom={l.bbox ? () => zoomToLayer(l) : undefined}
              opacity={opacity[l.id] ?? l.opacity ?? l.style?.opacity ?? 1}
              onOpacity={(v) => setLayerOpacity(l.id, v)}
              note={rasterState[l.id] === "fallback" ? t("rasterFallback") : undefined}
              loading={rasterState[l.id] === "loading"}
              onRemove={() => removeFromPanel(l)}
              rowId={l.id}
            />
          ))}
        </div>
      )}
      {vectorGroups.rest.length > 0 && (
        <div className="space-y-1">
          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">{t("layers")}</h3>
          {vectorGroups.rest.map(vectorRow)}
        </div>
      )}
      {vectorGroups.groups.length > 0 && (
        <div className="space-y-2">
          {vectorGroups.groups.map((g) => {
            const on = g.layers.filter(isVisible).length;
            // Default (no stored choice): collapsed if nothing in it was on when the group was first shown.
            // Decided once, so switching off or removing the last layer that is on never folds the group
            // away under the user's finger.
            if (!groupDefault.current.has(g.name)) groupDefault.current.set(g.name, on === 0);
            return (
              <LayerGroupSection
                key={g.name}
                name={g.name}
                on={on}
                total={g.layers.length}
                collapsed={openedForUndo.has(g.name) ? false : groupState.isCollapsed(g.name, groupDefault.current.get(g.name) ?? on === 0)}
                onCollapsedChange={(c) => {
                  setOpenedForUndo((s) => {
                    if (!s.has(g.name)) return s;
                    const next = new Set(s);
                    next.delete(g.name);
                    return next;
                  });
                  groupState.setCollapsed(g.name, c);
                }}
                countLabel={t("layerGroupCount", { on, total: g.layers.length })}
                toggleLabel={t("layerGroupToggle", { name: g.name })}
                onToggleAll={(v) => changeVis(Object.fromEntries(g.layers.map((l) => [l.id, v])))}
              >
                {g.layers.map(vectorRow)}
              </LayerGroupSection>
            );
          })}
        </div>
      )}
      {removedLayers.length > 0 && (
        <div className="rounded-xl border border-dashed border-slate-300" data-testid="removed-layers">
          <button
            ref={removedToggle}
            type="button"
            className="flex w-full min-h-11 items-center gap-1.5 rounded-xl pl-2 pr-3 text-left text-sm font-semibold text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            aria-expanded={removedOpen}
            aria-controls={removedOpen ? `${basemapPanelId}-removed` : undefined}
            onClick={() => setRemovedOpen((v) => !v)}
          >
            <ChevronRight size={18} aria-hidden className={cx("shrink-0 text-slate-500 transition-transform motion-reduce:transition-none", removedOpen && "rotate-90")} />
            <EyeOff size={16} aria-hidden className="shrink-0 text-slate-500" />
            <span className="min-w-0 flex-1">{t("removedLayersTitle", { n: removedLayers.length })}</span>
          </button>
          {removedOpen && (
            <div id={`${basemapPanelId}-removed`} className="px-2 pb-2 space-y-1">
              <p className="px-1 text-xs leading-snug text-slate-500">{t("removedLayersHint")}</p>
              <ul className="space-y-1">
                {removedLayers.map((l) => (
                  <li key={l.id} className="flex items-center gap-2 rounded-lg bg-slate-50 pl-2.5 pr-1 py-1">
                    <span className="min-w-0 flex-1 text-sm leading-snug text-slate-800 break-words">{l.name}</span>
                    <button type="button" className={cx(btn.small, "min-h-11 shrink-0")} onClick={() => addBack(l)} aria-label={t("layerAddBackAria", { name: l.name })}>
                      {t("layerAddBack")}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      {undo && (
        <UndoNotice
          key={undo.key}
          text={t("layerRemovedToast", { name: undo.name })}
          actionLabel={t("layerUndo")}
          actionAria={t("layerUndoAria", { name: undo.name })}
          onUndo={() => {
            const id = undo.id;
            const group = layersById.get(id)?.group;
            userShown.current.add(id);
            restoreLayer(id);
            setUndo(null);
            // The row comes back inside its group: open the group so the row can be seen and focused. Only for
            // now: the user's stored choice for the group is not changed (their next toggle replaces this).
            if (group) setOpenedForUndo((s) => new Set(s).add(group));
            // Focus continues on the row that came back (its options button); if that cannot be found,
            // on its group's heading, and failing that on the panel's removed-layers list or the panel.
            window.setTimeout(() => {
              const target =
                document.querySelector<HTMLElement>(`[data-layer-row="${CSS.escape(id)}"] [data-row-options]`) ??
                (group ? document.querySelector<HTMLElement>(`[data-testid=layer-group][data-group="${CSS.escape(group)}"] button[aria-expanded]`) : null) ??
                removedToggle.current ??
                document.querySelector<HTMLElement>("[data-layer-panel]");
              target?.focus();
            }, 0);
          }}
          onExpire={(hadFocus) => {
            setUndo(null);
            // Never scroll: on a phone the undo button holds script focus, and moving it with scrolling made the
            // sheet jump to the bottom when the user had scrolled up meanwhile.
            if (hadFocus) window.setTimeout(() => removedToggle.current?.focus({ preventScroll: true }), 0);
          }}
        />
      )}
    </div>
  );

  const legend = (
    <div className="space-y-2 text-sm">
      <div className="font-semibold text-slate-800">{t("pointTypes")}</div>
      <ul className="grid grid-cols-2 gap-x-3 gap-y-1.5">
        {POINT_TYPES.map((k) => (
          <li key={k} className="flex items-center gap-1.5 min-w-0">
            <span className="w-5 h-5 rounded-full border-2 border-white shadow text-[10px] font-bold flex items-center justify-center shrink-0" style={{ backgroundColor: POINT_TYPE_STYLE[k].color, color: POINT_TYPE_STYLE[k].text }} aria-hidden>
              {POINT_TYPE_STYLE[k].glyph}
            </span>
            <span className="truncate">{label(POINT_TYPE_LABELS, k, lang)}</span>
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-1.5">
        <span className="w-5 h-5 rounded-full border-2 border-dashed border-amber-500 bg-slate-400/60 shrink-0" aria-hidden />
        <span>{t("queuedLegend")}</span>
      </div>
      {(canSurvey || (points ?? []).some(isShape)) && (
        <div className="space-y-1.5" data-testid="legend-areas">
          <div className="font-semibold text-slate-800 pt-1">{t("arLegend")}</div>
          <ul className="grid grid-cols-2 gap-x-3 gap-y-1.5">
            {AREA_TYPES.map((k) => (
              <li key={k} className="flex items-center gap-1.5 min-w-0">
                <span
                  className={cx("w-5 h-4 rounded-[3px] shrink-0 border-2", k === "work_area" && "border-dashed")}
                  style={k === "work_area" ? { borderColor: POINT_TYPE_STYLE[k].color } : { borderColor: POINT_TYPE_STYLE[k].color, backgroundColor: `${POINT_TYPE_STYLE[k].color}4d` }}
                  aria-hidden
                />
                <span className="truncate">{label(POINT_TYPE_LABELS, k, lang)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {(canReport || (points ?? []).some((p) => isReport(p) || reviewStatusOf(p) !== null)) && (
        <div className="space-y-1.5" data-testid="legend-reports">
          <div className="font-semibold text-slate-800 pt-1">{t("mapReportsLegend")}</div>
          <ul className="grid grid-cols-2 gap-x-3 gap-y-1.5">
            {(["approved", "pending", "rejected"] as const).map((s) => (
              <li key={s} className="flex items-center gap-1.5 min-w-0">
                <ReviewIconSwatch id={`rv-report-${s}-n`} />
                <span className="truncate">{pick(REVIEW_STATUS_LABELS[s], lang)}</span>
              </li>
            ))}
            <li className="flex items-center gap-1.5 min-w-0">
              <ReviewIconSwatch id="rv-report-approved-u" />
              <span className="truncate">{t("mapUrgentLegend")}</span>
            </li>
          </ul>
        </div>
      )}
      {vectorLayers.some(isVisible) && (
        <>
          <div className="font-semibold text-slate-800 pt-1">{t("legendLayers")}</div>
          <ul className="space-y-1.5" data-testid="legend-layers">
            {[...vectorLayers].filter(isVisible).sort((a, b) => a.sort_order - b.sort_order).map((l) => {
              const rule = colorRules.get(l.id);
              return (
                <li key={l.id} className="min-w-0" data-legend-layer={l.id}>
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-5 h-5 shrink-0 flex items-center justify-center">
                      {rule ? <ColorByMarker colorBy={rule} icon={l.style?.icon} size={20} /> : <LayerMarker color={l.style?.color ?? "#f59e0b"} icon={l.style?.icon} size={20} />}
                    </span>
                    {/* Names come from data: listed compounds stay whole (Keep), anything else may still break (break-words). */}
                    <span className="flex-1 min-w-0 leading-snug break-words"><Keep text={l.name} /></span>
                  </div>
                  {rule && (
                    <div className="mt-1 ml-7">
                      <ColorByStops colorBy={rule} icon={l.style?.icon} showOther={Boolean(otherSeen[l.id])} otherLabel={t("colorByOther")} testId="legend-stops" />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
      <DetailLegend detail={mapDetail} />
      {(project.settings.segments ?? []).length > 0 && (
        <>
          <div className="font-semibold text-slate-800 pt-1">{t("segments")}</div>
          <ul className="space-y-1">
            {project.settings.segments.map((s) => (
              <li key={s.key} className="flex items-center gap-2">
                <span className="w-6 h-1.5 rounded-full shrink-0" style={{ backgroundColor: s.color }} aria-hidden />
                <span className="flex-1 min-w-0 break-words">{s.name}</span>
                <span className="text-xs text-slate-500 tabular-nums">{fmtKm(s.start_m, 1)}–{fmtKm(s.end_m, 1)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );

  if (mapError) {
    return (
      <div className="p-6 flex items-center justify-center h-full text-slate-600 gap-2">
        <AlertTriangle size={20} /> {t("mapFailed")}
      </div>
    );
  }

  const panelVisible = panelOpen && wide;
  const closeBasemap = () => {
    setBasemapOpen(false);
    basemapButton.current?.focus();
  };

  return (
    <div
      className={cx(
        "pw-map relative w-full h-full bg-slate-800",
        // Point detail open: the map's corner controls move clear of the drawer / bottom sheet (--cover-r / --cover-b);
        // "!" because MapLibre's own (unlayered) CSS beats Tailwind's layered utilities.
        "[&_.maplibregl-ctrl-top-right]:right-(--cover-r)! [&_.maplibregl-ctrl-bottom-right]:right-(--cover-r)!",
        "[&_.maplibregl-ctrl-bottom-right]:bottom-(--cover-b)! [&_.maplibregl-ctrl-bottom-left]:bottom-(--cover-b)!",
      )}
      style={{ "--cover-r": `${cover.r}px`, "--cover-b": `${cover.b}px` } as CSSProperties}
      data-detail-cover={detailOpen ? `${cover.r},${cover.b}` : undefined}
    >
      <div ref={container} className="w-full h-full" aria-label={t("tab_map")} role="region" />
      {/* Station of a tap on the centreline, announced once (the callout on the map is aria-hidden). */}
      <div role="status" className="sr-only" data-testid="station-tap-status">
        {stationTap ? `${t("stationTapTitle")} ${chainageLabel(stationTap.m, lang)}` : ""}
      </div>
      <Terrain3dControl
        map={mapRef.current} ready={ready} terrain={terrain3d} optionsOpen={terrainOptions} setOptionsOpen={openTerrainOptions}
        extraOptions={<DetailSwitches detail={mapDetail} />}
      />
      {/* After the 3D control: its buttons sit below the 3D button. */}
      <MapTools
        map={mapRef.current}
        ready={ready}
        active={active}
        tool={mapTool}
        setTool={setMapTool}
        disabled={addMode !== null || areaSession !== null}
        phone={!wide}
        drawer={drawer}
        points={points}
        centerline={clCoords}
        segments={project.settings.segments ?? []}
        onOpenPoint={openFromSearch}
        // The measured polygon → the area form (editor and up), like a drawn area.
        onSaveAsArea={canSurvey ? (ring) => {
          const v = cleanVertices(ring);
          const why = shapeProblem(v);
          if (why) {
            toast(t(why === "selfCross" ? "arSelfCross" : why === "tooMany" ? "arTooMany" : "arNeed3"), "error");
            return;
          }
          setMapTool(null);
          setAreaDraft(v);
        } : undefined}
      />

      {/* top-left controls (data-map-cover: measuring labels keep clear of them) */}
      <div data-map-cover className={cx("absolute top-2 left-2 z-10 flex flex-col items-start gap-2 max-w-[calc(100%-4.5rem-var(--cover-r))]", addMode && "right-[4.5rem]")}>
        {areaSession && active && <AreaBanner session={areaSession} phone={!wide} onCancel={cancelArea} />}
        {/* Placing a point: which job this is, in the job's colour, above everything else (announced). */}
        {addMode && (
          <div
            role="status"
            data-testid="placing-banner"
            data-job={job}
            className={cx("self-stretch flex items-center gap-2 rounded-2xl shadow-lg pl-3 pr-1 py-1 min-h-12 max-w-xl", jobStyle.solid)}
          >
            <jobStyle.Icon size={20} className="shrink-0" aria-hidden />
            <p className="flex-1 min-w-0 text-sm leading-snug">
              <span className="font-bold">{t(job === "survey" ? "placingSurvey" : "placingReport")}</span>
              <span aria-hidden> · </span>
              <span>{t(job === "survey" ? "placingSurveyHint" : "placingReportHint")}</span>
            </p>
            <button
              type="button"
              className="shrink-0 inline-flex items-center justify-center w-11 h-11 rounded-xl hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              onClick={() => setAddMode(null)}
              aria-label={t("cancelPlacing")}
            >
              <X size={20} />
            </button>
          </div>
        )}
        <div className="flex gap-1.5 sm:gap-2">
          <button type="button" className={cx(btn.secondary, "shadow-md whitespace-nowrap max-sm:px-2.5", panelOpen && "ring-2 ring-emerald-500")} onClick={() => { setBasemapOpen(false); setPanelOpen((v) => !v); }} aria-expanded={panelOpen}>
            <LayersIcon size={18} /> {t("layers")}
          </button>
          <button type="button" className={cx(btn.secondary, "shadow-md max-sm:w-11 max-sm:p-0")} onClick={() => { setBasemapOpen(false); setTerrainOptions(false); setLegendOpen((v) => !v); }} aria-expanded={legendOpen} aria-label={t("legend")}>
            <ListTree size={18} /> <span className="hidden sm:inline">{t("legend")}</span>
          </button>
          <button
            ref={basemapButton}
            type="button"
            className={cx(btn.secondary, "shadow-md whitespace-nowrap max-sm:px-2.5", basemapOpen && "ring-2 ring-emerald-500")}
            aria-expanded={basemapOpen}
            aria-controls={basemapOpen ? basemapPanelId : undefined}
            onClick={() => {
              setPanelOpen(false);
              setLegendOpen(false);
              setTerrainOptions(false);
              setBasemapOpen((open) => !open);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape" && basemapOpen) closeBasemap();
            }}
          >
            <MapIcon size={18} aria-hidden /> {t("basemapTitle")}
          </button>
        </div>
        {basemapOpen && (
          <BasemapPicker id={basemapPanelId} value={basemap} onChange={setBasemap} onClose={closeBasemap} />
        )}
        {/* A list that failed: said on the map itself (the layer panel is closed by default), with retry.
            Not a cover: a chip in the top bar, gone once the list loads. */}
        {pointsTruncated && points && (
          <div role="status" data-testid="map-points-truncated" className="rounded-2xl bg-amber-100 text-amber-900 shadow-md px-3 py-2 text-xs max-w-full">
            {t("pointsTruncated")}
          </div>
        )}
        {[
          !layers && layersError ? { key: "layers", text: t("mapLayersFailed"), why: layersError, retry: () => trackPending("shell", reloadLayers(), { label: t("ldLayers") }) } : null,
          !points && pointsError ? { key: "points", text: t("mapPointsFailed"), why: pointsError, retry: () => trackPending("shell", reloadPoints(), { label: t("ldPoints") }) } : null,
        ].map((f) =>
          f ? (
            <div key={f.key} role="alert" data-testid={`map-load-failed-${f.key}`} className="flex items-center gap-2 rounded-2xl bg-rose-600 text-white shadow-md pl-3 pr-1 py-1 max-w-full">
              <AlertTriangle size={16} className="shrink-0" aria-hidden />
              <span className="min-w-0 text-xs leading-snug">
                <span className="block font-semibold"><Keep text={f.text} /></span>
                <span className="block opacity-90">{f.why}</span>
              </span>
              <button type="button" className="shrink-0 min-h-11 rounded-xl bg-white/15 px-3 text-xs font-semibold hover:bg-white/25" onClick={f.retry}>
                {t("retry")}
              </button>
            </div>
          ) : null,
        )}
        {statusChips.map((l) => (
          <span
            key={l.id}
            className={cx(
              "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold shadow max-w-full",
              l.status === "failed" ? "bg-rose-600 text-white" : "bg-white/95 text-slate-800",
            )}
            title={l.status_message ?? undefined}
          >
            {l.status === "failed" ? <AlertTriangle size={14} /> : <Loader2 size={14} className="animate-spin" />}
            <span className="truncate">
              {l.name}: {l.status === "failed" ? t("rasterFailed") : l.status === "queued" ? t("rasterQueued") : t("rasterProcessing")}
            </span>
          </span>
        ))}
        {panelVisible && (
          <div className="w-80 lg:w-[420px] max-w-full max-h-[calc(100dvh-14rem)] overflow-y-auto rounded-2xl bg-white shadow-xl border border-slate-200 p-3">
            <div className="flex items-center justify-between mb-2">
              <h2 className="font-bold">{t("layers")}</h2>
              <button type="button" className={btn.icon} onClick={() => setPanelOpen(false)} aria-label={t("close")}>
                <X size={20} />
              </button>
            </div>
            {layerPanel}
          </div>
        )}
        {legendOpen && (
          // Long legends (several layers with colour classes) scroll inside the box, never past the screen.
          <div className="w-72 max-w-full max-h-[calc(100dvh-17.5rem)] md:max-h-[calc(100dvh-14rem)] overflow-y-auto overscroll-contain rounded-2xl bg-white/95 shadow-xl border border-slate-200 p-3" data-testid="map-legend">
            {legend}
          </div>
        )}
      </div>

      {/* add-point flow */}
      {addMode === "pick" && (
        // The target in the job's colour: survey = green ring with a centre dot; report = orange disc with "!".
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center" aria-hidden data-testid="placing-target" data-job={job}>
          <div className="relative w-16 h-16">
            <div className={cx("absolute left-1/2 top-0 bottom-0 w-[3px] -translate-x-1/2 shadow-[0_0_0_1.5px_rgba(0,0,0,0.6)]", job === "survey" ? "bg-emerald-400" : "bg-orange-500")} />
            <div className={cx("absolute top-1/2 left-0 right-0 h-[3px] -translate-y-1/2 shadow-[0_0_0_1.5px_rgba(0,0,0,0.6)]", job === "survey" ? "bg-emerald-400" : "bg-orange-500")} />
            {job === "survey" ? (
              <div className="absolute left-1/2 top-1/2 w-5 h-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-emerald-400 shadow-[0_0_0_1.5px_rgba(0,0,0,0.6)]" />
            ) : (
              <div className="absolute left-1/2 top-1/2 w-7 h-7 -translate-x-1/2 -translate-y-1/2 rounded-full bg-orange-600 border-2 border-white shadow-[0_0_0_1.5px_rgba(0,0,0,0.6)] flex items-center justify-center text-white font-black text-base leading-none">
                !
              </div>
            )}
          </div>
        </div>
      )}

      {addMode ? (
        // md+: no bottom tab bar below the map, so keep the panel clear of the iPad home indicator.
        <div className="absolute inset-x-0 bottom-0 z-20 p-2 sm:p-3 md:pb-[max(0.75rem,env(safe-area-inset-bottom))] flex justify-center">
          <div
            className={cx("w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 p-3 space-y-3", jobStyle.accent)}
            data-testid="placing-panel"
            data-job={job}
          >
            <div className="flex items-center gap-2">
              <h2 className="flex-1 min-w-0 text-base font-bold text-slate-900">
                <JobTitle job={job}>{t(job === "survey" ? "addSurveyPoint" : "rfAdd")}</JobTitle>
              </h2>
              <button type="button" className={btn.icon} onClick={() => setAddMode(null)} aria-label={t("cancel")}>
                <X size={22} />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1" role="tablist">
              {(["pick", "gps"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="tab"
                  aria-selected={addMode === m}
                  onClick={() => setAddMode(m)}
                  className={cx("min-h-11 rounded-lg text-sm font-semibold", addMode === m ? cx("bg-white shadow", jobStyle.selectedText) : "text-slate-600")}
                >
                  {m === "pick" ? t("pickOnMap") : t("useGps")}
                </button>
              ))}
            </div>
            {addMode === "pick" ? (
              <>
                <p className="text-sm text-slate-600">{t("addPointHint")}</p>
                <button
                  type="button"
                  className={cx(jobStyle.button, "w-full text-base min-h-12")}
                  data-testid="placing-confirm"
                  onClick={() => {
                    const c = mapRef.current!.getCenter();
                    setFormLoc({ lat: c.lat, lng: c.lng, method: "map", accuracy_m: null });
                    setAddMode(null);
                  }}
                >
                  {job === "survey" ? <><Crosshair size={20} /> {t("useThisSpot")}</> : <><MapPin size={20} /> {t("pinThisSpot")}</>}
                </button>
              </>
            ) : (
              <GpsPanel
                primaryCls={jobStyle.button}
                onFix={showGps}
                onUse={(fix) => {
                  setFormLoc({ lat: fix.lat, lng: fix.lng, accuracy_m: fix.accuracy_m, samples: fix.samples ?? 1, method: "gps" });
                  setAddMode(null);
                }}
              />
            )}
          </div>
        </div>
      ) : areaSession ? (
        active && ready && mapRef.current && (
          <AreaDrawer
            key={areaSession.kind === "edit" ? `edit-${areaSession.point.id}` : "draw"}
            map={mapRef.current}
            session={areaSession}
            phone={!wide}
            centerline={getCenterline}
            segments={project.settings.segments ?? []}
            onCancel={cancelArea}
            onDone={(v) => {
              setAreaSession(null);
              setAreaDraft(v);
            }}
            onSaveShape={saveShape}
          />
        )
      ) : measuringOnPhone ? null : (
        // SPEC-B: survey points for editor and up (create_survey_point); reports for whoever has create_report.
        // One "+" button with a small menu of the jobs; a role with one job gets that job's button only.
        // "วาดพื้นที่" (areas) is the third job, editor and up (the server's draw_geometry = create_survey_point).
        // Hidden while measuring on a phone (the measuring panel takes the bottom of the map).
        <AddFab
          jobs={[...(canSurvey ? (["survey"] as const) : []), ...(canReport ? (["report"] as const) : []), ...(canSurvey ? (["area"] as const) : [])]}
          testIds={{ fab: "map-add-fab", survey: "map-add", report: "map-add-report", area: "map-add-area" }}
          className="absolute"
          style={{
            // A point's bottom sheet leaves a short map: the right-hand button column (zoom, 3D, tools) then reaches
            // down to the "+", so the "+" moves left of the column (iPad: it covered the search button).
            right: `calc(max(0.75rem, env(safe-area-inset-right)) + ${cover.r}px${cover.b ? " + 3.5rem" : ""})`,
            bottom: cover.b ? `calc(${cover.b}px + 2.75rem)` : "calc(2.75rem + env(safe-area-inset-bottom))",
          }}
          onPick={(k) => {
            // Floating panels would cover the crosshair / map while picking a spot (phones especially).
            setPanelOpen(false);
            setLegendOpen(false);
            setBasemapOpen(false);
            if (k === "area") {
              closeDetail();
              setMapTool(null);
              setAreaSession({ kind: "draw" });
              return;
            }
            setAddAs(k);
            setAddMode("pick");
          }}
        />
      )}

      {/* phone: layer panel as a sheet */}
      <Sheet open={panelOpen && !wide && active} onClose={() => setPanelOpen(false)} title={t("layers")}>
        {layerPanel}
      </Sheet>

      <Sheet
        open={Boolean(selected) && active}
        onClose={closeDetail}
        wide
        compact
        drawerFrom900
        modeless
        sheetRef={detailSheet}
        title={selected?.code ?? ""}
      >
        {selected && (
          <PointDetailBody
            point={selected}
            onEdit={() => setEditPoint(selected)}
            onEditShape={canSurvey && isArea(selected) ? () => startReshape(selected) : undefined}
            onDeleted={closeDetail}
          />
        )}
      </Sheet>

      <Sheet open={Boolean(featureInfo) && active} onClose={() => setFeatureInfo(null)} title={featureInfo?.title || featureInfo?.layer || t("featureInfo")} subtitle={featureInfo?.title && featureInfo.layer ? featureInfo.layer : t("featureInfo")}>
        {featureInfo && (
          <dl key={featureKey} className="divide-y divide-slate-100 text-sm">
            {Object.entries(featureInfo.props).length === 0 && <p className="text-slate-500">{t("noData")}</p>}
            {/* Phones: key above value (long Thai keys get the full width); wider screens: two columns. */}
            {withPreviews(orderedProps(featureInfo.props, featureInfo.order).filter(([, v]) => propText(v) !== "")).map(([k, v, preview]) => (
              <div key={k} className="py-2 sm:flex sm:gap-3">
                <dt className="text-xs leading-snug text-slate-500 break-words [overflow-wrap:anywhere] sm:w-36 sm:shrink-0 sm:text-sm">{k}</dt>
                <dd className="mt-0.5 sm:mt-0 flex-1 min-w-0 font-medium leading-relaxed text-slate-900 break-words [overflow-wrap:anywhere] whitespace-pre-wrap">
                  {httpUrl(propText(v)) ? (
                    <a href={httpUrl(propText(v))!} target="_blank" rel="noopener noreferrer" className="text-emerald-800 underline underline-offset-2 break-all">{propText(v)}</a>
                  ) : (
                    propText(v)
                  )}
                  {preview && <FeatureImagePreview url={preview} live={featureInfo.live} alt={t("imageAlt", { field: k, feature: featureInfo.title || featureInfo.layer })} />}
                </dd>
              </div>
            ))}
          </dl>
        )}
        {featureInfo?.at && (
          <div className="mt-4">
            <StreetViewPanel lat={featureInfo.at.lat} lng={featureInfo.at.lng} compact />
          </div>
        )}
      </Sheet>

      {formLoc && (job === "report"
        ? <ReportForm open onClose={() => setFormLoc(null)} initialLocation={formLoc} />
        : <PointForm open onClose={() => setFormLoc(null)} initialLocation={formLoc} />)}
      {editPoint && <PointForm open point={editPoint} onClose={() => setEditPoint(null)} onReshape={canSurvey && isArea(editPoint) ? () => startReshape(editPoint) : undefined} />}
      {areaDraft && (
        <PointForm
          open
          initialArea={toPolygon(areaDraft)}
          centerline={clLineRef.current}
          onClose={() => setAreaDraft(null)}
          onReshape={(v) => setAreaSession({ kind: "draw", start: v })}
          onSaved={(p) => p && selectPoint(p.id)}
        />
      )}
    </div>
  );
}

/** Row actions: 44 px on touch screens, 36 px with a mouse so the layer name keeps the width. */
const ROW_ACTION = cx(btn.icon, "pointer-fine:w-9 pointer-fine:h-9");

/**
 * "Removed from the panel" notice with an undo button, styled like the app's toasts. It sits at the bottom
 * of the layer panel (inside the phone sheet's focus trap, so keyboard users can reach it) and takes focus.
 */
function UndoNotice({ text, actionLabel, actionAria, onUndo, onExpire }: { text: string; actionLabel: string; actionAria: string; onUndo: () => void; onExpire: (hadFocus: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  const expire = useRef(onExpire);
  expire.current = onExpire;
  useEffect(() => {
    action.current?.focus({ preventScroll: true });
    const started = Date.now();
    const canHover = window.matchMedia?.("(hover: hover)").matches ?? false;
    let timer = 0;
    const arm = (ms: number) => {
      timer = window.setTimeout(() => {
        // Do not pull the notice away while a keyboard user is on it or a mouse rests on it, but never
        // longer than UNDO_MAX_MS. Touch screens do not count: a tap leaves focus and "hover" behind.
        const b = box.current;
        const held = b && (b.querySelector(":focus-visible") !== null || (canHover && b.matches(":hover")));
        const left = UNDO_MAX_MS - (Date.now() - started);
        if (held && left > 0) return arm(Math.min(1000, left));
        expire.current(Boolean(b?.contains(document.activeElement)));
      }, ms);
    };
    arm(UNDO_MS);
    // Escape on the notice ends only the notice. This runs on window in the capture phase, before the
    // sheet's own Escape handler on document, which would otherwise close the whole panel.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !box.current?.contains(document.activeElement)) return;
      e.preventDefault();
      e.stopPropagation();
      expire.current(true);
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);
  return (
    <div className="sticky bottom-0 z-10 pt-1" data-testid="layer-undo">
      <div
        ref={box}
        role="status"
        className="flex items-center gap-2 rounded-2xl bg-slate-800 pl-4 pr-1.5 py-1.5 text-sm font-medium text-white shadow-lg animate-in fade-in slide-in-from-bottom-2 motion-reduce:animate-none"
      >
        <Info size={18} className="shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 break-words py-1.5">{text}</span>
        <button
          ref={action}
          type="button"
          onClick={onUndo}
          aria-label={actionAria}
          className="shrink-0 inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 font-semibold text-emerald-200 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
        >
          <Undo2 size={16} aria-hidden /> {actionLabel}
        </button>
      </div>
    </div>
  );
}

function LayerRow({
  name, badge, meta, checked, onToggle, onZoom, opacity, onOpacity, color, icon, onColor, onIcon, disabled, tone, swatch, note, loading, description, source,
  colorBy, otherSeen, onRemove, rowId, styleEditor,
}: {
  /** Editors: the layer's saved style controls (shown in the row's options). */
  styleEditor?: ReactNode;
  colorBy?: ColorBy | null;
  otherSeen?: boolean;
  onRemove?: () => void;
  rowId?: string;
  name: string;
  badge?: string;
  meta?: string;
  checked: boolean;
  onToggle: (v: boolean) => void;
  onZoom?: () => void;
  opacity?: number;
  onOpacity?: (v: number) => void;
  color?: string;
  icon?: unknown;
  onColor?: (c: string) => void;
  onIcon?: (icon: string | null) => void;
  disabled?: boolean;
  tone?: "error" | "busy";
  swatch?: string;
  note?: string;
  loading?: boolean;
  description?: string | null;
  source?: string | null;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const infoId = useId();
  const [draftColor, setDraftColor] = useState(color ?? "#f59e0b");
  useEffect(() => setDraftColor(color ?? "#f59e0b"), [color]);
  return (
    <div className="rounded-xl border border-slate-200" data-layer-row={rowId}>
      <div className="flex items-center gap-0.5 pl-0.5 pr-0.5">
        <label className={cx("flex items-center gap-1.5 flex-1 min-w-0 min-h-11 pointer-fine:min-h-9 pl-1 pr-0 cursor-pointer", disabled && "cursor-not-allowed opacity-60")}>
          <input type="checkbox" className="w-5 h-5 accent-emerald-600 shrink-0" checked={checked && !disabled} disabled={disabled} onChange={(e) => onToggle(e.target.checked)} />
          {(swatch || color) && (
            <span className="w-5 h-5 shrink-0 flex items-center justify-center">
              {colorBy ? <ColorByMarker colorBy={colorBy} icon={icon} size={20} /> : <LayerMarker color={color ?? swatch ?? "#f59e0b"} icon={icon} size={20} />}
            </span>
          )}
          <span className="min-w-0 flex-1 py-1">
            <span className="block text-sm font-semibold text-slate-900 leading-snug break-words"><Keep text={name} /></span>
            {badge && (
              <span className="mt-0.5 inline-flex items-center rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-semibold text-indigo-900">
                {badge}
              </span>
            )}
            {meta && (
              <span className={cx("block text-xs leading-snug", tone === "error" ? "text-rose-700" : tone === "busy" ? "text-amber-700" : "text-slate-500")}>
                {loading && <Loader2 size={12} className="inline animate-spin mr-1" />}
                {meta}
              </span>
            )}
          </span>
        </label>
        {(description || source) && (
          <button type="button" className={ROW_ACTION} onClick={() => setInfoOpen((v) => !v)} aria-expanded={infoOpen} aria-controls={infoOpen ? infoId : undefined} aria-label={`${t("layerInfo")}: ${name}`} title={t("layerInfo")}>
            <Info size={18} className={infoOpen ? "text-emerald-700" : ""} />
          </button>
        )}
        {onZoom && (
          <button type="button" className={ROW_ACTION} onClick={onZoom} aria-label={`${t("zoomTo")}: ${name}`} title={t("zoomTo")}>
            <ZoomIn size={18} />
          </button>
        )}
        {(onOpacity || onColor || onRemove || styleEditor) && (
          <button type="button" className={ROW_ACTION} onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label={t("layerRowOptions", { name })} data-row-options>
            <SlidersHorizontal size={18} className={open ? "text-emerald-700" : ""} />
          </button>
        )}
      </div>
      {colorBy && (
        <div className="pl-8 pr-3 pb-2 -mt-0.5" data-testid="row-stops">
          <span className="sr-only">{t("layerRowStops", { field: colorBy.field })}: </span>
          <ColorByStops colorBy={colorBy} icon={icon} compact showOther={Boolean(otherSeen)} otherLabel={t("colorByOther")} />
        </div>
      )}
      {note && <p className="px-3 pb-2 text-xs text-amber-800">{note}</p>}
      {infoOpen && (
        <div id={infoId} className="px-3 pb-2.5 pt-2 space-y-1 border-t border-slate-100 text-xs leading-relaxed text-slate-700" data-testid="layer-info">
          {description && <p className="whitespace-pre-line break-words">{description}</p>}
          {source && (
            <p className="break-words text-slate-500">
              <span className="font-semibold text-slate-600">{t("layerSource")}:</span> {source}
            </p>
          )}
        </div>
      )}
      {open && (
        <div className="px-3 pb-3 space-y-2 border-t border-slate-100 pt-2">
          {onOpacity && (
            <label className="flex items-center gap-3 text-sm">
              <span className="w-16 text-slate-600">{t("opacity")}</span>
              <input type="range" min={0} max={1} step={0.05} value={opacity ?? 1} onChange={(e) => onOpacity(Number(e.target.value))} className="flex-1 accent-emerald-600 h-8" />
              <span className="w-10 text-right tabular-nums text-xs">{Math.round((opacity ?? 1) * 100)}%</span>
            </label>
          )}
          {onColor && (
            <label className="flex items-center gap-3 text-sm">
              <span className="w-16 text-slate-600">{t("color")}</span>
              <input
                type="color"
                value={draftColor}
                onChange={(e) => setDraftColor(e.target.value)}
                onBlur={() => draftColor !== color && onColor(draftColor)}
                className="w-14 h-10 rounded-lg border border-slate-300 bg-white p-1"
              />
              {draftColor !== color && (
                <button type="button" className={btn.small} onClick={() => onColor(draftColor)}>
                  {t("save")}
                </button>
              )}
            </label>
          )}
          {colorBy && !styleEditor && (
            <p className="text-xs leading-relaxed text-slate-600 break-words" data-testid="color-by-note">{t("colorByNote", { field: colorBy.field })}</p>
          )}
          {styleEditor}
          {onIcon && <IconPicker value={layerIcon(icon)?.key ?? null} color={color ?? "#f59e0b"} onChange={onIcon} />}
          {onRemove && (
            <div className="border-t border-slate-100 pt-2 space-y-1">
              <button type="button" className={cx(btn.ghost, "w-full justify-start px-2 text-slate-700")} onClick={onRemove} aria-label={t("layerRemoveAria", { name })} data-testid="layer-remove">
                <EyeOff size={18} aria-hidden className="shrink-0 text-slate-500" /> {t("layerRemove")}
              </button>
              <p className="px-2 text-xs leading-snug text-slate-500">{t("layerRemoveHint")}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}


/** Memoised: the map stays mounted behind other tabs and should only re-render when its inputs change. */
export default memo(MapTab);

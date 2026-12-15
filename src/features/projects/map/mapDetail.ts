import type maplibregl from "maplibre-gl";
import type { ExpressionSpecification, LayerSpecification, VectorSourceSpecification } from "maplibre-gl";
import { FetchSource, PMTiles, type RangeResponse, type Source } from "pmtiles";
import axios from "../../../config/axios";
import { API_CONFIG } from "../../../config/api";
import * as api from "../projectsApi";
import type { Terrain } from "../types";
import { ensurePmtilesProtocol } from "./rasterSource";
import { addCanvasImage, CANVAS_FONT } from "./canvasFont";
import { onAuthUserChange } from "../../../contexts/AuthContext";

// The "detailed 3D map": two vector PMTiles archives drawn with the project's own data on top.
//  - buildings: footprints extruded in 3D (Overture: OpenStreetMap, Google Open Buildings, Microsoft), z14-16.
//  - detail: OpenStreetMap land cover, water, waterways, roads, railways, barriers, trees, places, power, z12-16.
// Nothing here touches the network until a switch is on: GET /map-detail is one small JSON request, the
// archives themselves (header, tiles) are only read while their switch is on.

export type DetailKind = "buildings" | "detail";
export const DETAIL_KINDS: readonly DetailKind[] = ["buildings", "detail"];

/** One registered archive, as GET /projects/{pid}/map-detail describes it (same shape as GET /terrain). */
export interface MapDetailArchive {
  /** Layer id for GET /projects/{pid}/layers/{id}/access ("tpl-<uuid>"). */
  id: string;
  name: string;
  minzoom: number | null;
  maxzoom: number | null;
  bounds: [number, number, number, number] | null;
  attribution: string;
  size_bytes: number | null;
  created_at: string;
  /** Development builds only: read straight from this URL (local range server), no access URL. */
  dev_url?: string;
}
export type MapDetail = Record<DetailKind, MapDetailArchive | null>;

const ARCHIVE_FILES: Record<DetailKind, string> = { buildings: "maekha-3d-buildings.pmtiles", detail: "maekha-3d-detail.pmtiles" };

/**
 * The template's 3D assets in one request: GET /projects/{pid}/terrain answers the terrain archive and,
 * under "map_detail", the detail archives (null or absent: none registered, the switches are not offered).
 * No extra request and no 404 on a backend that does not know about the detailed map yet.
 */
export async function fetchTerrainAndDetail(projectId: string): Promise<{ terrain: Terrain | null; surface: Terrain | null; mapDetail: MapDetail | null }> {
  const res = await axios.get<{ terrain?: Terrain | null; surface?: Terrain | null; map_detail?: Partial<MapDetail> | null }>(`/projects/${encodeURIComponent(projectId)}/terrain`, { timeout: api.SMALL_JSON_TIMEOUT_MS })
    .catch((err) => {
      throw api.toApiError(err);
    });
  // Not our JSON (captive portal, cut-off body): a failed request, not "no archives" (that would drop the
  // detailed-map switches on a re-check).
  if (!api.isTerrainAnswer(res.data)) throw api.badBodyError("terrain");
  const data = res.data;
  // "surface" (the optional surface model, DSM) is absent on an older backend: none.
  const surface = data.surface && typeof data.surface === "object" && !Array.isArray(data.surface) ? data.surface : null;
  return { terrain: data.terrain ?? null, surface, mapDetail: readMapDetail(data) };
}

/**
 * Which detail archives the project's template has, from the /terrain answer. A backend without the
 * detailed map sends no "map_detail" key: in development builds only, VITE_DEV_MAP_DETAIL_BASE (a local
 * range server) stands in for it so the feature can be tried; production builds contain no fallback.
 */
export function readMapDetail(answer: { map_detail?: Partial<MapDetail> | null }): MapDetail | null {
  if (import.meta.env.DEV && !("map_detail" in answer)) {
    const base = import.meta.env.VITE_DEV_MAP_DETAIL_BASE as string | undefined;
    if (base) {
      const entry = (kind: DetailKind): MapDetailArchive => ({
        id: `dev-${kind}`, name: ARCHIVE_FILES[kind], minzoom: null, maxzoom: null, bounds: null, attribution: "",
        size_bytes: null, created_at: "", dev_url: `${base.replace(/\/+$/, "")}/${ARCHIVE_FILES[kind]}`,
      });
      return { buildings: entry("buildings"), detail: entry("detail") };
    }
  }
  const md = answer.map_detail;
  if (!md || (!md.buildings && !md.detail)) return null;
  return { buildings: md.buildings ?? null, detail: md.detail ?? null };
}

// ------------------------------------------------------------------ archives

const isApiUrl = (url: string) => url.startsWith(API_CONFIG.BASE_URL);
const urls = new Map<string, string>();
// Sign-out / another user (review N6): forget the previous user's presigned archive URLs (the archives
// themselves are dropped from the pmtiles protocol by rasterSource's reset).
onAuthUserChange(() => urls.clear());

/** Stable-key source whose access URL can be swapped before it expires (as the terrain archive does). */
class RefreshingSource implements Source {
  private inner: FetchSource | null = null;
  constructor(private key: string, private currentUrl: () => string) {}
  getKey() {
    return this.key;
  }
  getBytes(offset: number, length: number, signal?: AbortSignal, etag?: string): Promise<RangeResponse> {
    const url = this.currentUrl();
    if (!this.inner || this.inner.url !== url) this.inner = new FetchSource(url, new Headers(), isApiUrl(url) ? "include" : undefined);
    return this.inner.getBytes(offset, length, signal, etag);
  }
}

const HEADER_TIMEOUT_MS = 15_000;

export interface OpenArchive {
  source: VectorSourceSpecification;
  /** The access URL refresh gave up and the URL in use has expired: every new tile will fail. */
  isStale: () => boolean;
  dispose: () => void;
}

/** Credits required while an archive is drawn (Overture's attribution page; compact form). */
const OSM_CREDIT = '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors (ODbL)</a>';
export const DETAIL_ATTRIBUTION: Record<DetailKind, string> = {
  buildings: `${OSM_CREDIT} · Overture Maps Foundation · Google Open Buildings · Microsoft Building Footprints`,
  // A substring of the buildings credit: the attribution control shows it once when both are on.
  detail: OSM_CREDIT,
};

const parseExpiry = (s: string) => Date.parse(s.endsWith("Z") || /[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);

/**
 * Open one archive for reading (header only) and register it with the pmtiles:// protocol. The access URL is
 * refreshed before it expires; if the refresh gives up (403, 404 or five failures), `onStale` is called once
 * the URL in use has expired: tiles already loaded would otherwise hide that every new tile now fails.
 * `onRefused` is called when the refresh is refused (403/404): the archive may have been replaced or removed
 * by an admin on another device, and the caller can ask which archive is registered now.
 */
export async function openDetailArchive(
  projectId: string, kind: DetailKind, a: MapDetailArchive, onStale: () => void, onRefused?: () => void,
): Promise<OpenArchive> {
  const key = `md-${kind}-${a.id}`;
  let expiresAt: string | null = null;
  if (import.meta.env.DEV && a.dev_url) urls.set(key, a.dev_url);
  else {
    const access = await api.getLayerAccess(projectId, a.id);
    urls.set(key, access.url);
    expiresAt = access.expires_at;
  }
  let timer: number | undefined;
  let disposed = false;
  let failures = 0;
  let gaveUp = false;
  // Dev builds only: tests shorten the refresh delays.
  const testDelay = import.meta.env.DEV ? (window as unknown as { __pwDetailRefreshMs?: number }).__pwDetailRefreshMs : undefined;
  const expiredAt = () => (expiresAt ? parseExpiry(expiresAt) : NaN);
  const stale = () => gaveUp && Number.isFinite(expiredAt()) && Date.now() >= expiredAt();
  const giveUp = () => {
    gaveUp = true;
    const left = expiredAt() - Date.now();
    if (!Number.isFinite(left)) return;
    // At the old URL's expiry at the latest (a tile error after it, see isStale, can come first).
    timer = window.setTimeout(() => {
      if (!disposed) onStale();
    }, Math.max(0, left));
  };
  const schedule = (delay: number | null) => {
    if (disposed || delay === null) return;
    timer = window.setTimeout(async () => {
      if (disposed) return;
      try {
        const next = await api.getLayerAccess(projectId, a.id);
        if (disposed) return;
        failures = 0;
        urls.set(key, next.url);
        expiresAt = next.expires_at;
        schedule(refreshIn(next.expires_at));
      } catch (err) {
        if (disposed) return;
        const status = (err as { status?: number | null }).status;
        failures += 1;
        if (status === 403 || status === 404) onRefused?.();
        if (status === 403 || status === 404 || failures >= 5) return giveUp();
        schedule(testDelay ?? 60_000 * failures);
      }
    }, delay);
  };
  const refreshIn = (exp: string) => {
    if (testDelay) return testDelay;
    const t = parseExpiry(exp);
    return Number.isFinite(t) ? Math.max(30_000, t - Date.now() - 10 * 60_000) : null;
  };
  try {
    const proto = ensurePmtilesProtocol();
    const archive = new PMTiles(new RefreshingSource(key, () => urls.get(key) ?? ""));
    let t: number | undefined;
    const header = await Promise.race([
      archive.getHeader(),
      new Promise<never>((_, reject) => {
        t = window.setTimeout(() => reject(new Error("archive header timed out")), HEADER_TIMEOUT_MS);
      }),
    ]).finally(() => window.clearTimeout(t));
    if (header.tileType !== 1) throw new Error(`map detail tile type ${header.tileType}`); // 1 = MVT
    proto.add(archive);
    if (expiresAt) schedule(refreshIn(expiresAt));
    return {
      source: {
        type: "vector",
        tiles: [`pmtiles://${key}/{z}/{x}/{y}`],
        // Buildings: only the complete z15-16 tiles. The thinned z14 tiles would only feed the far part of a
        // tilted view, where terrain fog cannot hide extrusions and the phone pays for the most geometry.
        minzoom: kind === "buildings" ? Math.max(header.minZoom, BUILDINGS_TILE_MIN_ZOOM) : header.minZoom,
        maxzoom: header.maxZoom,
        // Outside the archive's extent nothing is requested.
        bounds: [header.minLon, header.minLat, header.maxLon, header.maxLat],
        // GDAL writes no feature ids: taps and feature state use these properties.
        promoteId: kind === "buildings" ? "id" : "osm",
        attribution: DETAIL_ATTRIBUTION[kind],
      },
      isStale: stale,
      dispose: () => {
        disposed = true;
        window.clearTimeout(timer);
        ensurePmtilesProtocol().tiles.delete(key);
        urls.delete(key);
      },
    };
  } catch (err) {
    disposed = true;
    urls.delete(key);
    throw err;
  }
}

// ------------------------------------------------------------------ style

export const DETAIL_SOURCE: Record<DetailKind, string> = { buildings: "md-buildings", detail: "md-detail" };
/** Draped detail goes below this anchor (above the basemap and drone rasters, below every project layer). */
export const ANCHOR_DETAIL = "anchor-detail-top";
/** Trees, buildings and place names go below this one: after every draped layer, below the project's points. */
export const ANCHOR_DETAIL_3D = "anchor-detail-3d-top";
export const BUILDINGS_LAYER = "md-buildings";

/** Map zoom from which buildings are drawn (they fade in up to BUILDINGS_FULL_ZOOM). */
export const BUILDINGS_MIN_ZOOM = 15;
export const BUILDINGS_FULL_ZOOM = 15.5;
/** Lowest building tile zoom read (see openDetailArchive). */
export const BUILDINGS_TILE_MIN_ZOOM = 15;
/**
 * Not fully opaque: a draped project line (the canal centreline, a survey line) behind a row of buildings
 * still shows through faintly instead of vanishing (project points and labels are drawn above anyway).
 */
export const BUILDINGS_OPACITY = 0.8;

/** Building colours by where the height comes from: estimates stay neutral, known heights a little warmer. */
export const BUILDING_COLORS = { default: "#d4d1cb", levels: "#d8c6a6", tag: "#c9a272" } as const;

/**
 * "solid" on plain basemaps and with no basemap; "glass" over imagery (a satellite basemap): light, see-through
 * volumes so the real roofs show through. The height-source colours are not used in glass.
 */
export type BuildingLook = "solid" | "glass";
export const BUILDING_GLASS = { color: "#ffffff", opacity: 0.45 } as const;

/** px = metres × 2^zoom / 74,100 at latitude 18.79 (512 px tiles). */
const PX_PER_M_Z12 = 4096 / 74100;
const PX_PER_M_Z20 = 1048576 / 74100;
/** Width in pixels for a width in metres, never thinner than `min` px. */
function metres(w: ExpressionSpecification | number, min: number, extra = 0): ExpressionSpecification {
  return [
    "interpolate", ["exponential", 2], ["zoom"],
    12, ["+", ["max", ["*", w, PX_PER_M_Z12], min], extra * 0.4],
    20, ["+", ["max", ["*", w, PX_PER_M_Z20], min], extra],
  ] as ExpressionSpecification;
}

const ROAD_WIDTH: ExpressionSpecification = ["to-number", ["get", "width"], 3];
const PATHS = ["footway", "path", "steps", "cycleway", "track", "pedestrian", "busway", "raceway", "construction"];
const isPath: ExpressionSpecification = ["in", ["get", "cls"], ["literal", PATHS]];
const notPath: ExpressionSpecification = ["!", isPath];
const isBridge: ExpressionSpecification = ["==", ["get", "brunnel"], "bridge"];
const isTunnel: ExpressionSpecification = ["==", ["get", "brunnel"], "tunnel"];
const ROAD_COLOR: ExpressionSpecification = [
  "match", ["get", "cls"],
  "trunk", "#f6b48f",
  "primary", "#f9d29a",
  "secondary", "#f6efad",
  "#ffffff",
];
/** Major roads above minor ones; bridges (OSM layer ≥ 1) above the roads they cross. */
const ROAD_SORT: ExpressionSpecification = [
  "+", ["*", ["to-number", ["get", "layer"], 0], 10],
  ["match", ["get", "cls"], "trunk", 5, "primary", 4, "secondary", 3, "tertiary", 2, 1],
];
const roadOpacity = (base: number): ExpressionSpecification => ["case", isTunnel, base * 0.35, base];

/** Land cover classes in four calm tints; anything else is not drawn (imagery shows instead). */
const GREEN_DARK = ["wood", "forest", "nature_reserve", "conservation"];
const GREEN = ["grass", "grassland", "meadow", "park", "garden", "village_green", "recreation_ground", "pitch", "golf_course", "playground", "flowerbed", "greenfield", "cemetery", "scrub", "wetland"];
const FARM = ["farmland", "orchard", "farmyard", "agricultural", "plant_nursery"];
const SAND = ["sand"];
const LANDCOVER = [...GREEN_DARK, ...GREEN, ...FARM, ...SAND];
export const DETAIL_COLORS = {
  greenDark: "#3f7d3a",
  green: "#86b85a",
  farm: "#c8d77a",
  sand: "#e6d5a2",
  water: "#5b9be0",
  waterway: "#3b82f6",
  road: "#ffffff",
  roadMajor: "#f9d29a",
  casing: "#7c8594",
  bridgeCasing: "#334155",
  path: "#f1f5f9",
  rail: "#57534e",
  wall: "#a8a29e",
  cityWall: "#a16207",
  tree: "#3f7d3a",
  power: "#64748b",
} as const;

/** Draped layers (fill/line only: they render into the terrain texture as one run in 3D). Order bottom to top. */
export function detailDrapedLayers(): LayerSpecification[] {
  const src = DETAIL_SOURCE.detail;
  const C = DETAIL_COLORS;
  return [
    {
      id: "md-landcover", type: "fill", source: src, "source-layer": "landcover",
      filter: ["in", ["get", "cls"], ["literal", LANDCOVER]],
      paint: {
        "fill-color": ["case",
          ["in", ["get", "cls"], ["literal", GREEN_DARK]], C.greenDark,
          ["in", ["get", "cls"], ["literal", FARM]], C.farm,
          ["in", ["get", "cls"], ["literal", SAND]], C.sand,
          C.green],
        "fill-opacity": ["case", ["in", ["get", "cls"], ["literal", GREEN_DARK]], 0.32, 0.26],
        "fill-antialias": false,
      },
    },
    {
      id: "md-water", type: "fill", source: src, "source-layer": "water",
      paint: { "fill-color": C.water, "fill-opacity": 0.5, "fill-antialias": false },
    },
    {
      id: "md-waterways", type: "line", source: src, "source-layer": "waterways",
      filter: ["in", ["get", "cls"], ["literal", ["river", "canal", "stream", "drain", "ditch", "moat"]]],
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": C.waterway,
        "line-width": metres(["to-number", ["get", "width"],
          ["match", ["get", "cls"], "river", 15, "moat", 10, "canal", 5, "stream", 2, "drain", 1.5, 1]] as ExpressionSpecification, 0.8),
        // Culverts (tunnel) faint: the water runs underground there.
        "line-opacity": ["case", ["has", "tunnel"], ["case", ["==", ["get", "tunnel"], ""], 0.85, 0.3], 0.85],
      },
    },
    {
      id: "md-tree-rows", type: "line", source: src, "source-layer": "trees", minzoom: 15,
      filter: ["==", ["geometry-type"], "LineString"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": C.tree, "line-width": metres(5, 1.5), "line-opacity": 0.6 },
    },
    {
      id: "md-barriers", type: "line", source: src, "source-layer": "barriers", minzoom: 15,
      paint: {
        "line-color": ["match", ["get", "cls"], "city_wall", C.cityWall, "hedge", C.tree, C.wall],
        "line-width": metres(["match", ["get", "cls"], "city_wall", 4, 0.3] as ExpressionSpecification, 1),
        "line-opacity": 0.85,
      },
    },
    {
      id: "md-paths", type: "line", source: src, "source-layer": "roads", minzoom: 14,
      filter: isPath,
      layout: { "line-join": "round" },
      paint: { "line-color": C.path, "line-width": metres(ROAD_WIDTH, 0.8), "line-opacity": roadOpacity(0.8), "line-dasharray": [2, 1.5] },
    },
    // Bridges stay in the same two layers as the rest of their road: every casing is drawn before every road
    // body, so a road keeps one clean edge across its bridge pieces and the two carriageways of a divided
    // road never cut into each other. Opaque bodies and casings: the pieces of one road overlap at their
    // round ends, and a see-through line would show each overlap as a darker patch.
    {
      id: "md-road-casing", type: "line", source: src, "source-layer": "roads",
      filter: notPath,
      layout: { "line-join": "round", "line-cap": "round", "line-sort-key": ROAD_SORT },
      paint: {
        "line-color": ["case", isBridge, C.bridgeCasing, C.casing],
        "line-width": metres(ROAD_WIDTH, 0.9, 2.5),
        "line-opacity": roadOpacity(1),
      },
    },
    {
      id: "md-roads", type: "line", source: src, "source-layer": "roads",
      filter: notPath,
      layout: { "line-join": "round", "line-cap": "round", "line-sort-key": ROAD_SORT },
      paint: { "line-color": ROAD_COLOR, "line-width": metres(ROAD_WIDTH, 0.6), "line-opacity": roadOpacity(1) },
    },
    {
      id: "md-railways", type: "line", source: src, "source-layer": "railways",
      filter: ["==", ["get", "cls"], "rail"],
      paint: { "line-color": C.rail, "line-width": metres(1.5, 1.2), "line-opacity": 0.85 },
    },
    {
      id: "md-power", type: "line", source: src, "source-layer": "power", minzoom: 15,
      filter: ["==", ["get", "cls"], "line"],
      paint: { "line-color": C.power, "line-width": 0.8, "line-opacity": 0.55 },
    },
  ];
}

/** Single trees: flat circles on the ground, crown diameter where mapped, else a generic 6 m. */
export function detailTreeLayer(): LayerSpecification {
  const r: ExpressionSpecification = ["/", ["min", ["to-number", ["get", "crown"], 6], 24], 2];
  return {
    id: "md-trees", type: "circle", source: DETAIL_SOURCE.detail, "source-layer": "trees", minzoom: 15,
    filter: ["==", ["geometry-type"], "Point"],
    paint: {
      "circle-radius": metres(r, 1.5),
      "circle-color": DETAIL_COLORS.tree,
      "circle-opacity": 0.7,
      "circle-stroke-color": "#14532d",
      "circle-stroke-width": 0.6,
      "circle-stroke-opacity": 0.6,
      "circle-pitch-alignment": "map",
    },
  };
}

/** Place names as images (no glyph server for Thai); they yield to every project label. */
export function detailPlacesLayer(): LayerSpecification {
  return {
    id: "md-places", type: "symbol", source: DETAIL_SOURCE.detail, "source-layer": "places",
    filter: ["any", ["has", "name"], ["has", "name_en"]],
    layout: {
      "icon-image": ["concat", PLACE_IMAGE, ["to-string", ["coalesce", ["get", "name"], ["get", "name_en"]]]],
      "icon-allow-overlap": false,
      "icon-padding": 6,
      "symbol-sort-key": ["match", ["get", "cls"], "city", 0, "town", 1, "municipality", 2, "village", 3, "suburb", 3, 4],
    },
    paint: { "icon-opacity": 0.95 },
  };
}

export function buildingLayer(visible: boolean, look: BuildingLook): LayerSpecification {
  return {
    id: BUILDINGS_LAYER, type: "fill-extrusion", source: DETAIL_SOURCE.buildings, "source-layer": "buildings",
    minzoom: BUILDINGS_MIN_ZOOM,
    paint: {
      "fill-extrusion-color": buildingColor(look),
      "fill-extrusion-height": ["to-number", ["get", "h"], 6],
      "fill-extrusion-base": 0,
      "fill-extrusion-opacity": buildingOpacity(visible, look),
      "fill-extrusion-vertical-gradient": true,
    },
  };
}

/** Colour by where the height comes from (solid), or one light colour (glass, the roofs show through). */
export function buildingColor(look: BuildingLook): ExpressionSpecification | string {
  if (look === "glass") return BUILDING_GLASS.color;
  return ["match", ["get", "h_src"], "tag", BUILDING_COLORS.tag, "levels", BUILDING_COLORS.levels, BUILDING_COLORS.default];
}

/**
 * Fades in from BUILDINGS_MIN_ZOOM in both looks. Hidden (0) while the relief is still rising, so no building
 * floats or sinks during the animation.
 */
export function buildingOpacity(visible: boolean, look: BuildingLook): ExpressionSpecification | number {
  if (!visible) return 0;
  const full = look === "glass" ? BUILDING_GLASS.opacity : BUILDINGS_OPACITY;
  return ["interpolate", ["linear"], ["zoom"], BUILDINGS_MIN_ZOOM, 0, BUILDINGS_FULL_ZOOM, full];
}

// ------------------------------------------------------------------ place-name images

export const PLACE_IMAGE = "mdp-";
const RATIO = 2;
const FONT = CANVAS_FONT;

/** Dark text with a light halo (no pill): quieter than the project's own labels. */
function placeLabel(text: string): ImageData {
  const size = 12;
  const probe = document.createElement("canvas").getContext("2d")!;
  probe.font = `600 ${size}px ${FONT}`;
  const w = Math.ceil(probe.measureText(text).width) + 8;
  const h = size + 10;
  const c = document.createElement("canvas");
  c.width = Math.ceil(w * RATIO);
  c.height = Math.ceil(h * RATIO);
  const ctx = c.getContext("2d")!;
  ctx.scale(RATIO, RATIO);
  ctx.font = `600 ${size}px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = 3;
  ctx.strokeStyle = "rgba(255,255,255,0.9)";
  ctx.strokeText(text, w / 2, h / 2 + 0.5);
  ctx.fillStyle = "#1e293b";
  ctx.fillText(text, w / 2, h / 2 + 0.5);
  return ctx.getImageData(0, 0, c.width, c.height);
}

/**
 * Draw place-name images on demand while the detail is on. The returned function removes the listener and
 * every place-name image made so far (they would otherwise pile up as the user pans).
 */
export function installPlaceImages(map: maplibregl.Map): () => void {
  const onMissing = (e: { id: string }) => {
    if (!e.id.startsWith(PLACE_IMAGE) || map.hasImage(e.id)) return;
    const text = e.id.slice(PLACE_IMAGE.length).trim();
    if (!text) return;
    addCanvasImage(map, e.id, () => placeLabel(text.length > 30 ? `${text.slice(0, 29)}…` : text), RATIO);
  };
  map.on("styleimagemissing", onMissing);
  return () => {
    map.off("styleimagemissing", onMissing);
    try {
      for (const id of map.listImages()) if (id.startsWith(PLACE_IMAGE)) map.removeImage(id);
    } catch {
      // map already removed
    }
  };
}

/**
 * Buildings can be seen (and tapped): the layer exists with a non-zero opacity at this zoom. While the relief
 * rises or the terrain source is swapped they exist at opacity 0, and queryRenderedFeatures ignores opacity.
 */
export function buildingsVisible(map: maplibregl.Map): boolean {
  if (!map.getLayer(BUILDINGS_LAYER)) return false;
  const op = map.getPaintProperty(BUILDINGS_LAYER, "fill-extrusion-opacity");
  return op !== 0 && map.getZoom() > BUILDINGS_MIN_ZOOM;
}

// ------------------------------------------------------------------ per-device preferences

const PREF_KEY = "pw-map-detail";
export type DetailPrefs = Record<DetailKind, boolean>;
export const DEFAULT_DETAIL_PREFS: DetailPrefs = { buildings: false, detail: false };

export function readDetailPrefs(): DetailPrefs {
  try {
    const v = JSON.parse(localStorage.getItem(PREF_KEY) ?? "null");
    return { buildings: v?.buildings === true, detail: v?.detail === true };
  } catch {
    return DEFAULT_DETAIL_PREFS;
  }
}

export function saveDetailPrefs(p: DetailPrefs) {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(p));
  } catch {
    // The choice still applies while the map is open.
  }
}

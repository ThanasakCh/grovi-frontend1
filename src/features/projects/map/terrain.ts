import type maplibregl from "maplibre-gl";
import type { RasterDEMSourceSpecification } from "maplibre-gl";
import type { Terrain } from "../types";

/** Source and layer ids used by the 3D view (nothing with these ids exists while the map is flat). */
export const DEM_SOURCE = "terrain-dem";
/** Hillshade reads its own copy of the DEM: MapLibre renders worse (and warns) when terrain and hillshade share one. */
export const SHADE_SOURCE = "terrain-shade-dem";
export const SHADE_LAYER = "terrain-shade";

/** Camera tilt when 3D turns on, and the most a user can tilt by hand (MapLibre's own default cap). */
export const PITCH_3D = 60;
export const MAX_PITCH_3D = 60;

export const EXAGGERATIONS = [1, 1.5, 2, 3] as const;
export type Exaggeration = (typeof EXAGGERATIONS)[number];
/**
 * Chiang Mai sits on a plain at ~300 m with Doi Suthep–Pui rising to ~1,600 m beside it: at ×1.5 the
 * mountain reads clearly as a mountain at the zoom the canal is surveyed at, without the town's low
 * ridges turning into spikes (checked on screenshots: ×1 looks timid at z12–13, ×2 starts to look fake).
 */
export const DEFAULT_EXAGGERATION: Exaggeration = 1; // true scale (owner 2026-12-14); the 0.5 m canal DTM shows relief without exaggeration

/** Global fallback: AWS Open Data "Terrain Tiles" (Mapzen), ~30 m around Chiang Mai. */
export const GLOBAL_DEM: RasterDEMSourceSpecification = {
  type: "raster-dem",
  tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"],
  encoding: "terrarium",
  tileSize: 256,
  maxzoom: 15,
  attribution: "Terrain Tiles (Mapzen, AWS Open Data)",
};

export const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** raster-dem source for a registered terrain archive whose pmtiles:// tile URL is ready. */
export function archiveDemSpec(terrain: Terrain, tiles: string): RasterDEMSourceSpecification {
  return {
    type: "raster-dem",
    tiles: [tiles],
    encoding: terrain.dem_encoding,
    tileSize: terrain.tile_size,
    ...(terrain.minzoom != null ? { minzoom: terrain.minzoom } : {}),
    ...(terrain.maxzoom != null ? { maxzoom: terrain.maxzoom } : {}),
    ...(terrain.bounds ? { bounds: terrain.bounds } : {}),
    // MapLibre puts attribution strings into the page as HTML: this one comes from an uploaded file.
    ...(terrain.attribution ? { attribution: escapeHtml(terrain.attribution) } : {}),
  };
}

/**
 * Hillshade drawn just above the basemap: below drone imagery, every vector layer and the survey points.
 * Inserted before whatever layer follows the basemap anchor, so basemap switches (which insert below that
 * anchor) and drone rasters loaded later (which insert below anchor-raster-top) both keep this order.
 */
export function addShadeLayer(map: maplibregl.Map) {
  if (map.getLayer(SHADE_LAYER)) return;
  const order = map.getLayersOrder();
  const above = order[order.indexOf("project-basemap-top") + 1];
  map.addLayer(
    {
      id: SHADE_LAYER,
      type: "hillshade",
      source: SHADE_SOURCE,
      paint: {
        "hillshade-method": "igor",
        "hillshade-exaggeration": 0.45,
        "hillshade-shadow-color": "#0b1324",
        "hillshade-highlight-color": "rgba(255,255,255,0.35)",
        "hillshade-accent-color": "#1e293b",
        "hillshade-illumination-direction": 315,
      },
    },
    above,
  );
}

/**
 * Flat map: no tilt or rotation by any gesture (a phone could tilt the flat map with two fingers before).
 * 3D: two-finger tilt and rotate, right-drag / ctrl-drag on desktop, shift+arrows on the keyboard.
 */
export function setGestures3d(map: maplibregl.Map, on: boolean) {
  if (on) {
    map.setMaxPitch(MAX_PITCH_3D);
    map.touchPitch.enable();
    map.touchZoomRotate.enableRotation();
    map.dragRotate.enable();
    map.keyboard.enableRotation();
  } else {
    map.touchPitch.disable();
    map.touchZoomRotate.disableRotation();
    map.dragRotate.disable();
    map.keyboard.disableRotation();
    // Only once the camera is level, or MapLibre would snap a tilted view flat with no animation.
    if (map.getPitch() === 0) map.setMaxPitch(0);
  }
}

// ------------------------------------------------------------------ per-device preferences

// v2 (2026-12-14): the default became x1, so an exaggeration saved under the old key is not carried over;
// only the hillshade choice is.
const PREF_KEY = "pw-map-3d-v2";
const OLD_PREF_KEY = "pw-map-3d";
export interface TerrainPrefs {
  exaggeration: Exaggeration;
  shading: boolean;
}
export const DEFAULT_PREFS: TerrainPrefs = { exaggeration: DEFAULT_EXAGGERATION, shading: false };

export function readTerrainPrefs(): TerrainPrefs {
  try {
    const saved = localStorage.getItem(PREF_KEY);
    if (saved === null) {
      const old = JSON.parse(localStorage.getItem(OLD_PREF_KEY) ?? "null");
      return { ...DEFAULT_PREFS, shading: typeof old?.shading === "boolean" ? old.shading : DEFAULT_PREFS.shading };
    }
    const v = JSON.parse(saved);
    return {
      exaggeration: EXAGGERATIONS.includes(v?.exaggeration) ? v.exaggeration : DEFAULT_PREFS.exaggeration,
      shading: typeof v?.shading === "boolean" ? v.shading : DEFAULT_PREFS.shading,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function saveTerrainPrefs(p: TerrainPrefs) {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(p));
  } catch {
    // The choice still applies while the map is open.
  }
}

// ------------------------------------------------------------------ registration changes

/** The admin section announces a registered/removed archive so an open map picks it up without a reload. */
const bus = new EventTarget();
export function notifyTerrainChanged(projectTemplate: string | null) {
  bus.dispatchEvent(new CustomEvent("change", { detail: projectTemplate }));
}
export function onTerrainChanged(fn: () => void): () => void {
  bus.addEventListener("change", fn);
  return () => bus.removeEventListener("change", fn);
}

export const prefersReducedMotion = () =>
  typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

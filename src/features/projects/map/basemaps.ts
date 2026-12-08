import type { Map, RasterSourceSpecification, StyleSpecification } from "maplibre-gl";

const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services";
const osm = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>';
const canvasCredits = `Esri, HERE, Garmin, ${osm}, and the GIS user community`;

function esriTiles(service: string, attribution: string, maxzoom: number): RasterSourceSpecification {
  return { type: "raster", tiles: [`${ESRI}/${service}/MapServer/tile/{z}/{y}/{x}`], tileSize: 256, maxzoom, attribution };
}

const imagery = esriTiles("World_Imagery", "Esri, Vantor, Earthstar Geographics, and the GIS User Community", 19);

const basemaps = {
  satellite: [imagery],
  satelliteLabels: [imagery, esriTiles("Reference/World_Boundaries_and_Places", canvasCredits, 19)],
  streets: [esriTiles("World_Street_Map", `Esri, HERE, Garmin, USGS, Intermap, INCREMENT P, NRCan, Esri Japan, METI, Esri China (Hong Kong), Esri Korea, Esri (Thailand), NGCC, ${osm}, and the GIS User Community`, 19)],
  light: [
    esriTiles("Canvas/World_Light_Gray_Base", canvasCredits, 16),
    esriTiles("Canvas/World_Light_Gray_Reference", canvasCredits, 16),
  ],
  dark: [
    esriTiles("Canvas/World_Dark_Gray_Base", canvasCredits, 16),
    esriTiles("Canvas/World_Dark_Gray_Reference", canvasCredits, 16),
  ],
  terrain: [esriTiles("World_Topo_Map", `Esri, HERE, Garmin, Intermap, increment P Corp., GEBCO, USGS, FAO, NPS, NRCAN, GeoBase, IGN, Kadaster NL, Ordnance Survey, Esri Japan, METI, Esri China (Hong Kong), ${osm}, and the GIS User Community`, 19)],
};

export type BasemapId = keyof typeof basemaps;

/** Photographic imagery (true) or a drawn map (false): overlays that should let the photo show through use it. */
const imageryBasemaps: Record<BasemapId, boolean> = {
  satellite: true,
  satelliteLabels: true,
  streets: false,
  light: false,
  dark: false,
  terrain: false,
};
/** The basemap shown is imagery (no basemap: false). */
export const isImageryBasemap = (id: BasemapId | null): boolean => (id === null ? false : imageryBasemaps[id]);
export type BasemapPreference = { id: BasemapId; enabled: boolean };

const storageKey = "pw-map-basemap";
const defaultPreference: BasemapPreference = { id: "satellite", enabled: true };
const anchor = "project-basemap-top";
const rasterIds = ["project-basemap", "project-basemap-reference"];

export const projectMapStyle: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [
    { id: "project-map-background", type: "background", paint: { "background-color": "#e2e8f0" } },
    { id: anchor, type: "background", layout: { visibility: "none" } },
  ],
};

export function readBasemapPreference(): BasemapPreference {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (typeof stored?.id === "string" && Object.prototype.hasOwnProperty.call(basemaps, stored.id)
      && typeof stored.enabled === "boolean") return stored;
  } catch {
    // Storage can be unavailable.
  }
  return defaultPreference;
}

export function saveBasemapPreference(preference: BasemapPreference) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(preference));
  } catch {
    // The preference still applies while this workspace is open.
  }
}

/** Replace the basemap and any reference labels below every project layer. */
export function setProjectBasemap(map: Map, id: BasemapId | null) {
  for (const rasterId of rasterIds) {
    if (map.getLayer(rasterId)) map.removeLayer(rasterId);
    if (map.getSource(rasterId)) map.removeSource(rasterId);
  }
  if (id === null) return;

  basemaps[id].forEach((source, index) => {
    const rasterId = rasterIds[index];
    map.addSource(rasterId, source);
    map.addLayer({
      id: rasterId,
      type: "raster",
      source: rasterId,
      paint: { "raster-fade-duration": 0 },
    }, anchor);
  });
}

import type { Feature, FeatureCollection, Point, Position } from "geojson";
import type maplibregl from "maplibre-gl";
import { metricLine } from "./chainage";

// Station marks along a project's centreline (SPEC-A addendum 3, section 3.1): a short dark bar across the
// line every 100 m, a dark "16+000" tag beside the line at whole kilometres and a small "+100" tag at the
// hundreds when near. Chainage from the line's first vertex (the caller reverses the line for the
// "count km from the other end" setting), in the same metric frame as the server's chainage.

export const STATION_STEP_M = 100;
/** Tag distance from the line, in pixels (along the line's normal). */
const TAG_OFFSET_PX = 15;
const SMALL_TAG_OFFSET_PX = 11;
/** Tags are text sections holding one image; at this text size an image shows at its own size (1 em = 24 px). */
export const STATION_TEXT_SIZE = 24;

/** km and metres of a chainage, rounded to the metre: 16540 -> ["16", "540"]. */
export function stationParts(m: number): [string, string] {
  const r = Math.max(0, Math.round(m));
  return [String(Math.floor(r / 1000)), String(r % 1000).padStart(3, "0")];
}

export interface StationMark {
  m: number;
  /** 3 whole km, 2 at 500 m, 1 every other 100 m. */
  cls: 1 | 2 | 3;
  /** Bearing of the line at this mark, degrees clockwise from north. */
  rot: number;
  pos: Position;
}

/** Marks every 100 m from 0 to the end of the line. */
export function stationMarks(coords: Position[]): StationMark[] {
  if (coords.length < 2) return [];
  const line = metricLine(coords);
  const lat = coords[0][1] * (Math.PI / 180);
  const out: StationMark[] = [];
  for (let d = 0; d <= line.length + 1e-6; d += STATION_STEP_M) {
    const a = line.at(Math.max(0, d - 8)).pos;
    const b = line.at(Math.min(line.length, d + 8)).pos;
    const rot = (Math.atan2((b[0] - a[0]) * Math.cos(lat), b[1] - a[1]) * 180) / Math.PI;
    const m = Math.round(d);
    out.push({ m, cls: m % 1000 === 0 ? 3 : m % 500 === 0 ? 2 : 1, rot, pos: line.at(d).pos });
  }
  return out;
}

const ANCHORS = ["bottom", "bottom-left", "left", "top-left", "top", "top-right", "right", "bottom-right"] as const;
/**
 * text-variable-anchor-offset for a tag placed `px` away from its mark in screen direction `dir`
 * (degrees clockwise from screen up): the tag's edge facing the mark is the anchor.
 */
function anchorFor(dir: number, px: number): [string, [number, number]] {
  const d = ((dir % 360) + 360) % 360;
  const anchor = ANCHORS[Math.round(d / 45) % 8];
  const r = (d * Math.PI) / 180;
  const em = px / STATION_TEXT_SIZE;
  return [anchor, [Math.round(Math.sin(r) * em * 1000) / 1000, Math.round(-Math.cos(r) * em * 1000) / 1000]];
}

/**
 * GeoJSON of the marks for the current map bearing. Each tag gets its two places beside the line: first the
 * side of the normal that points more to the right of the screen (or up for a line across the screen), then
 * the other side; MapLibre takes the first that collides with nothing and hides the tag if neither is free.
 */
export function stationMarksGeojson(marks: StationMark[], mapBearing: number): FeatureCollection<Point> {
  const features: Feature<Point>[] = marks.map((k) => {
    const along = k.rot - mapBearing;
    let n = along + 90;
    const right = Math.sin((n * Math.PI) / 180);
    if (right < -0.2 || (Math.abs(right) <= 0.2 && Math.cos((n * Math.PI) / 180) < 0)) n += 180;
    const [km, mm] = stationParts(k.m);
    const px = k.cls === 3 ? TAG_OFFSET_PX : SMALL_TAG_OFFSET_PX;
    return {
      type: "Feature",
      geometry: { type: "Point", coordinates: k.pos },
      properties: {
        m: k.m, cls: k.cls, rot: k.rot,
        tag: k.cls === 3 ? `stk-${km}+${mm}` : `sts-+${mm}`,
        anchors: [...anchorFor(n, px), ...anchorFor(n + 180, px)],
      },
    };
  });
  return { type: "FeatureCollection", features };
}

/**
 * Marker of a tap on the line (3.2): emerald dot with a white ring and a dark outline, and a white callout
 * beside it ("ระยะตามแนวคลอง" / "กม. 16+237"). Not interactive: the map can still be dragged through it.
 * Hidden from screen readers; the map tab's status region announces the station.
 */
export function stationTapElement(title: string, station: string, left: boolean): HTMLDivElement {
  const el = document.createElement("div");
  el.setAttribute("data-testid", "station-tap");
  el.setAttribute("aria-hidden", "true");
  el.style.cssText = "width:14px;height:14px;pointer-events:none;";
  const dot = document.createElement("div");
  dot.style.cssText = "position:absolute;inset:0;box-sizing:border-box;background:#10b981;border:3px solid #ffffff;border-radius:50%;box-shadow:0 0 0 2px #0f172a;";
  const box = document.createElement("div");
  box.style.cssText = [
    "position:absolute", "top:50%", left ? "right:29px" : "left:29px", "transform:translateY(-50%)",
    "padding:8px 12px", "background:#ffffff", "border-radius:12px", "box-shadow:0 4px 14px rgba(0,0,0,.35)",
    "white-space:nowrap", "font-family:Prompt,'Noto Sans Thai',system-ui,sans-serif",
  ].join(";");
  const a = document.createElement("div");
  a.style.cssText = "font-size:11px;font-weight:500;color:#475569;line-height:1.3;";
  a.textContent = title;
  const b = document.createElement("div");
  b.setAttribute("data-testid", "station-tap-value");
  b.style.cssText = "font-size:17px;font-weight:700;color:#0f172a;line-height:1.25;font-variant-numeric:tabular-nums;";
  b.textContent = station;
  box.append(a, b);
  el.append(dot, box);
  return el;
}

/** Ticks on the ground; whole km / 500 m / 100 m by zoom (see addendum 3, 3.1 "density by zoom"). */
export function stationTickLayer(id: string, source: string): maplibregl.LayerSpecification {
  return {
    id, type: "symbol", source,
    filter: ["step", ["zoom"],
      ["==", ["get", "cls"], 3],
      12.5, [">=", ["get", "cls"], 2],
      14.5, true],
    layout: {
      "icon-image": ["concat", "stt-", ["to-string", ["get", "cls"]]],
      "icon-rotate": ["get", "rot"],
      "icon-rotation-alignment": "map",
      "icon-pitch-alignment": "map",
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
    },
  };
}

/** Whole-kilometre tags: every 5 km below zoom 12.5, every km above. */
export function stationTagLayer(id: string, source: string): maplibregl.LayerSpecification {
  return tagLayer(id, source, ["step", ["zoom"],
    ["all", ["==", ["get", "cls"], 3], ["==", ["%", ["get", "m"], 5000], 0]],
    12.5, ["==", ["get", "cls"], 3]], 0);
}

/** Small "+100" tags from zoom 15.5. */
export function stationSmallTagLayer(id: string, source: string): maplibregl.LayerSpecification {
  return tagLayer(id, source, ["!=", ["get", "cls"], 3], 15.5);
}

function tagLayer(id: string, source: string, filter: maplibregl.FilterSpecification, minzoom: number): maplibregl.LayerSpecification {
  return {
    id, type: "symbol", source, minzoom, filter,
    layout: {
      // One image per tag, as a text section: text placement offers the two sides of the line.
      "text-field": ["format", ["image", ["get", "tag"]]],
      "text-size": STATION_TEXT_SIZE,
      "text-variable-anchor-offset": ["get", "anchors"] as unknown as maplibregl.ExpressionSpecification,
      "text-allow-overlap": false,
      "text-ignore-placement": false,
      "text-padding": 2,
      "text-pitch-alignment": "viewport",
      "text-rotation-alignment": "viewport",
    },
  };
}

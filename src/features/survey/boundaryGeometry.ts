import * as turf from "@turf/turf";
import type { Feature, FeatureCollection, Geometry, LineString, Polygon } from "geojson";
import { captureConfig as config } from "./gpsConfig";
import { distanceM, metricPlane } from "./gpsMath";
import type { BoundaryMethod, Coordinate, MeasuredBoundary } from "./captureTypes";

export function inspectRing(vertices: Coordinate[]) {
  if (vertices.length < config.minVertices) return { error: "invalid" as const, offending: [] };
  const ring = [...vertices, vertices[0]];
  const edges = vertices.map((vertex, index) => [vertex, ring[index + 1]]);
  if (edges.some(([a, b]) => a[0] === b[0] && a[1] === b[1])) {
    return { error: "invalid" as const, offending: [] };
  }
  const polygon = turf.polygon([ring]);
  const plane = metricPlane(vertices[0]);
  const tolerance = config.geometry.intersectionToleranceM;
  const intersections = turf.kinks(polygon).features;
  if (intersections.length) {
    const crossings = intersections.map(({ geometry }) => plane.project(geometry.coordinates as Coordinate));
    const offending = edges.filter(([a, b]) => {
      const [x1, y1] = plane.project(a);
      const [x2, y2] = plane.project(b);
      const length = Math.hypot(x2 - x1, y2 - y1);
      return crossings.some(([x, y]) =>
        x >= Math.min(x1, x2) - tolerance && x <= Math.max(x1, x2) + tolerance &&
        y >= Math.min(y1, y2) - tolerance && y <= Math.max(y1, y2) + tolerance &&
        Math.abs((x - x1) * (y2 - y1) - (y - y1) * (x2 - x1)) / length < tolerance);
    });
    return { error: "kink" as const, offending };
  }
  const area = turf.area(polygon);
  const planeArea = Math.abs(edges.reduce((sum, [a, b]) => {
    const [x1, y1] = plane.project(a);
    const [x2, y2] = plane.project(b);
    return sum + x1 * y2 - x2 * y1;
  }, 0)) / 2;
  if (planeArea < config.geometry.minAreaM2 || area <= 0 || !turf.booleanValid(polygon) ||
      new Set(vertices.map((v) => v.join(","))).size !== vertices.length) {
    return { error: "invalid" as const, offending: [] };
  }
  return { polygon: polygon.geometry, area, offending: [] };
}

export function simplifyVertices(vertices: Coordinate[]): Coordinate[] {
  const plane = metricPlane(vertices[0]);
  const projected = vertices.map(plane.project);
  const planarLine = turf.lineString([...projected, projected[0]]);
  return turf.simplify(planarLine, { tolerance: config.walk.simplifyM, highQuality: true })
    .geometry.coordinates.slice(0, -1).map((point) => plane.unproject(point as Coordinate));
}

export function areaParts(area: number) {
  const { rai, ngan, squareWa } = config.area;
  const integerArea = Math.floor(Number(area.toFixed(2)));
  return [Math.floor(integerArea / rai), Math.floor((integerArea % rai) / ngan),
    Math.floor((integerArea % ngan) / squareWa)].join("-");
}

export function perimeterM(polygon: Polygon) {
  const ring = polygon.coordinates[0] as Coordinate[];
  return ring.slice(1).reduce((sum, point, index) => sum + distanceM(ring[index], point), 0);
}

export function registeredGeometry(value: unknown): FeatureCollection<Geometry> {
  if (typeof value !== "object" || !value || !("type" in value)) return turf.featureCollection([]);
  if (value.type === "FeatureCollection") return value as FeatureCollection<Geometry>;
  if (value.type === "Feature") return turf.featureCollection([value as Feature<Geometry>]);
  return turf.featureCollection([turf.feature(value as Geometry)]);
}

export function lines(segments: Coordinate[][]): Feature<LineString>[] {
  return segments.filter((segment) => segment.length >= 2).map((segment) => turf.lineString(segment));
}

export function manualBoundary(polygon: Polygon, durationS: number): MeasuredBoundary {
  const method: BoundaryMethod = "manual";
  return {
    geometry: polygon, method, raw_track: [],
    quality: {
      n_raw: 0, n_accepted: polygon.coordinates[0].length - 1,
      rejected: {}, median_accuracy_m: null, max_accuracy_m: null, gaps: [],
      duration_s: durationS, filter_version: config.filterVersion, simplified: false,
    },
  };
}

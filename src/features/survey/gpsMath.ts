import { captureConfig as config } from "./gpsConfig";
import type { CapturedPoint, Coordinate, Fix, HygieneReason } from "./captureTypes";

export function validCoordinate({ lat, lng }: Fix) {
  return Number.isFinite(lat) && Math.abs(lat) <= 90 &&
    Number.isFinite(lng) && Math.abs(lng) <= 180;
}

export function fresh(fix: Fix, now: number) {
  return now >= fix.timestamp && now - fix.timestamp <= config.freshMs;
}

export function checkFix(fix: Fix, lastTimestamp: number, now: number): HygieneReason | null {
  if (!validCoordinate(fix) || !Number.isFinite(fix.accuracy_m) || fix.accuracy_m < 0 ||
      !Number.isFinite(fix.timestamp) || fix.timestamp < 0) return "invalid";
  if (fix.timestamp > now) return "future";
  if (fix.timestamp === lastTimestamp) return "duplicate";
  if (fix.timestamp < lastTimestamp) return "backward";
  if (!fresh(fix, now)) return "stale";
  return null;
}

const radians = Math.PI / 180;
const longitudeDelta = (delta: number) => ((delta + 540) % 360) - 180;

export function distanceM(a: Coordinate, b: Coordinate) {
  const latDelta = (b[1] - a[1]) * radians;
  const lngDelta = longitudeDelta(b[0] - a[0]) * radians;
  const haversine = Math.sin(latDelta / 2) ** 2 +
    Math.cos(a[1] * radians) * Math.cos(b[1] * radians) * Math.sin(lngDelta / 2) ** 2;
  return 2 * config.earthRadiusM * Math.asin(Math.sqrt(Math.min(1, haversine)));
}

export const coordinate = (fix: Fix): Coordinate => [fix.lng, fix.lat];

export function median(numbers: number[]): number {
  const sorted = [...numbers].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// A local tangent plane is sufficient for stationary samples a few metres apart.
export function metricPlane(origin: Coordinate) {
  const north = config.earthRadiusM * radians;
  const east = north * Math.max(1e-8, Math.cos(origin[1] * radians));
  return {
    project: ([lng, lat]: Coordinate): Coordinate =>
      [longitudeDelta(lng - origin[0]) * east, (lat - origin[1]) * north],
    unproject: ([x, y]: Coordinate): Coordinate =>
      [longitudeDelta(origin[0] + x / east), origin[1] + y / north],
  };
}

export function averagePoint(fixes: Fix[], windowMs: number): CapturedPoint {
  const plane = metricPlane(coordinate(fixes[0]));
  const projected = fixes.map((fix) => ({ ...fix, xy: plane.project(coordinate(fix)) }));
  const midX = median(projected.map(({ xy }) => xy[0]));
  const midY = median(projected.map(({ xy }) => xy[1]));
  const radii = projected.map(({ xy }) => Math.hypot(xy[0] - midX, xy[1] - midY));
  const medianRadius = median(radii);
  const mad = median(radii.map((radius) => Math.abs(radius - medianRadius)));
  const cutoff = medianRadius + Math.max(config.point.minWeightAccuracyM, mad * config.point.outlierMadFactor);
  const inliers = projected.filter((_, index) => radii[index] <= cutoff);
  let sumX = 0;
  let sumY = 0;
  let weightTotal = 0;
  for (const { xy, accuracy_m } of inliers) {
    const weight = 1 / Math.max(accuracy_m, config.point.minWeightAccuracyM) ** 2;
    sumX += xy[0] * weight;
    sumY += xy[1] * weight;
    weightTotal += weight;
  }
  const x = sumX / weightTotal;
  const y = sumY / weightTotal;
  const [lng, lat] = plane.unproject([x, y]);
  const accuracy = inliers.map((fix) => fix.accuracy_m);
  return {
    lat, lng,
    accuracy_m: Math.max(...accuracy),
    samples_n: inliers.length,
    window_s: windowMs / 1000,
    scatter_m: Math.sqrt(inliers.reduce((sum, { xy }) =>
      sum + (xy[0] - x) ** 2 + (xy[1] - y) ** 2, 0) / inliers.length),
    best_accuracy_m: Math.min(...accuracy),
    method: "averaged",
  };
}

export function singlePoint(fix: Fix, windowMs: number, reason?: string): CapturedPoint {
  return {
    lng: fix.lng, lat: fix.lat, accuracy_m: fix.accuracy_m,
    samples_n: 1, window_s: windowMs / 1000, scatter_m: 0,
    best_accuracy_m: fix.accuracy_m,
    method: reason ? "low_quality_override" : "single_best",
    ...(reason ? { override_reason: reason } : {}),
  };
}

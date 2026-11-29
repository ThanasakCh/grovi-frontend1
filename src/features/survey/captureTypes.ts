import type { Polygon } from "geojson";

export type Coordinate = [lng: number, lat: number];

export interface Fix {
  lat: number;
  lng: number;
  accuracy_m: number;
  timestamp: number;
}

export type HygieneReason = "invalid" | "duplicate" | "backward" | "stale" | "future";
export type FixEvent = { fix: Fix; reason: HygieneReason | null };
export type FixReason = HygieneReason | "accepted" | "accuracy" | "interval" |
  "distance" | "spike" | "paused" | "undone" | "limit" | "waiting";
export type GapReason = "hidden" | "signal" | "manual" | "spike" | "reload";
export type BoundaryMethod = "gps_walk" | "manual";

export interface RawFix {
  sequence: number;
  lat: number | null;
  lng: number | null;
  accuracy_m: number | null;
  timestamp: number | null;
  reason: FixReason;
  segment: number;
}

export interface Gap {
  reason: GapReason;
  started_at: number;
  ended_at: number | null;
}

export interface MeasuredBoundary {
  geometry: Polygon;
  method: BoundaryMethod;
  quality: {
    n_raw: number;
    n_accepted: number;
    rejected: Partial<Record<FixReason, number>>;
    median_accuracy_m: number | null;
    max_accuracy_m: number | null;
    gaps: Gap[];
    duration_s: number;
    filter_version: string;
    simplified: boolean;
  };
  raw_track: RawFix[];
}

export interface SavedBoundaryMetrics {
  area: number;
  perimeter: number;
  difference: number | null;
}

export interface CapturedPoint {
  lat: number;
  lng: number;
  accuracy_m: number;
  samples_n: number;
  window_s: number;
  scatter_m: number;
  best_accuracy_m: number;
  method: "averaged" | "single_best" | "low_quality_override";
  override_reason?: string;
}

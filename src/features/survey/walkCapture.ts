import { captureConfig as config } from "./gpsConfig";
import { coordinate, distanceM, fresh, median } from "./gpsMath";
import type { Polygon } from "geojson";
import type { Fix, FixEvent, FixReason, Gap, GapReason, MeasuredBoundary, RawFix } from "./captureTypes";

type Vertex = Fix & { sequence: number };
type Spike = { origin: Fix; last: Fix; confirmations: number };

export interface WalkDraft {
  sessionId: string;
  sequence: number;
  mode: "gps_walk";
  filterVersion: string;
  startedAt: number;
  updatedAt: number;
  lastUsableAt: number;
  segments: Vertex[][];
  raw: RawFix[];
  gaps: Gap[];
  spike: Spike | null;
}

export function createWalk(now: number): WalkDraft {
  return {
    sessionId: crypto.randomUUID(), sequence: 0, mode: "gps_walk", filterVersion: config.filterVersion,
    startedAt: now, updatedAt: now, lastUsableAt: now, segments: [[]],
    raw: [], gaps: [], spike: null,
  };
}

export const pausedGap = (draft: WalkDraft) => {
  const gap = draft.gaps[draft.gaps.length - 1];
  return gap?.ended_at === null ? gap : null;
};

export const lastVertex = (draft: WalkDraft) => {
  const segment = draft.segments[draft.segments.length - 1];
  return segment[segment.length - 1];
};

export const spikeConfirmed = (draft: WalkDraft) =>
  (draft.spike?.confirmations ?? 0) >= config.walk.spikeConfirmations;

export function isWalkReady(recent: Fix[], now: number) {
  const fixes = recent.slice(-config.walk.readySamples);
  return fixes.length === config.walk.readySamples && fixes.every((fix) =>
    fix.accuracy_m <= config.accuracy.usable && now - fix.timestamp <= config.walk.readyWindowMs) &&
    fresh(fixes[fixes.length - 1], now);
}

export function pauseWalk(draft: WalkDraft, reason: GapReason, now: number): WalkDraft {
  if (pausedGap(draft)) return draft;
  return {
    ...draft, updatedAt: now, spike: null,
    gaps: [...draft.gaps, { reason, started_at: now, ended_at: null }],
  };
}

export function resumeWalk(draft: WalkDraft, now: number): WalkDraft {
  if (!pausedGap(draft)) return draft;
  return {
    ...draft, updatedAt: now, lastUsableAt: now,
    gaps: draft.gaps.map((gap) => gap.ended_at === null ? { ...gap, ended_at: now } : gap),
    segments: lastVertex(draft) ? [...draft.segments, []] : draft.segments,
  };
}

function tooFar(from: Fix, to: Fix) {
  const dt = Math.max(0, to.timestamp - from.timestamp) / 1000;
  return distanceM(coordinate(from), coordinate(to)) >
    Math.max(config.walk.spikeMinimumM, config.walk.spikeSpeedMps * dt);
}

function addRaw(draft: WalkDraft, fix: Fix, reason: FixReason, now: number): WalkDraft {
  const sequence = draft.sequence + 1;
  const entry: RawFix = {
    sequence, reason, segment: draft.segments.length - 1,
    lat: Number.isFinite(fix.lat) && Math.abs(fix.lat) <= 90 ? fix.lat : null,
    lng: Number.isFinite(fix.lng) && Math.abs(fix.lng) <= 180 ? fix.lng : null,
    accuracy_m: Number.isFinite(fix.accuracy_m) && fix.accuracy_m >= 0 ? fix.accuracy_m : null,
    timestamp: Number.isFinite(fix.timestamp) && fix.timestamp >= 0 ? fix.timestamp : null,
  };
  const segments = reason === "accepted"
    ? [...draft.segments.slice(0, -1), [...draft.segments[draft.segments.length - 1], { ...fix, sequence }]]
    : draft.segments;
  return { ...draft, sequence, updatedAt: now, raw: [...draft.raw, entry], segments };
}

export function recordWalkFix(draft: WalkDraft, event: FixEvent, now: number, force = false): WalkDraft {
  const { fix } = event;
  const rejection = event.reason ?? (!fresh(fix, now) ? "stale" :
    fix.accuracy_m > config.accuracy.usable ? "accuracy" : null);
  if (rejection) return addRaw(draft, fix, rejection, now);
  if (pausedGap(draft)) return addRaw(draft, fix, "paused", now);

  const previous = lastVertex(draft);
  if (previous && tooFar(previous, fix)) {
    let spike = draft.spike;
    if (!spikeConfirmed(draft)) {
      spike = spike && fix.timestamp > spike.last.timestamp && !tooFar(spike.origin, fix)
        ? { ...spike, last: fix, confirmations: spike.confirmations + 1 }
        : spike && fix.timestamp === spike.last.timestamp ? spike : { origin: fix, last: fix, confirmations: 0 };
    } else if (spike && fix.timestamp > spike.last.timestamp && !tooFar(spike.origin, fix)) {
      spike = { ...spike, last: fix };
    }
    const confirmed = spike && spike.confirmations >= config.walk.spikeConfirmations &&
      spike.last.timestamp === fix.timestamp;
    return addRaw({ ...draft, spike, lastUsableAt: confirmed ? now : draft.lastUsableAt }, fix, "spike", now);
  }
  if (spikeConfirmed(draft)) return addRaw(draft, fix, "spike", now);
  const next = { ...draft, lastUsableAt: now, spike: null };
  if (previous) {
    const distance = distanceM(coordinate(previous), coordinate(fix));
    if (fix.timestamp <= previous.timestamp || distance === 0) return addRaw(next, fix, "duplicate", now);
    if (!force && fix.timestamp - previous.timestamp < config.walk.vertexIntervalMs) return addRaw(next, fix, "interval", now);
    if (!force && distance < config.walk.vertexDistanceM) return addRaw(next, fix, "distance", now);
  }
  return acceptVertex(next, fix, now);
}

function acceptVertex(draft: WalkDraft, fix: Fix, now: number): WalkDraft {
  if (draft.segments.flat().length >= config.maxRawFixes) return addRaw(draft, fix, "limit", now);
  // A corner/resume can promote an already logged observation; keep one raw entry per observation.
  const index = draft.raw.findIndex((entry) =>
    entry.timestamp === fix.timestamp && entry.lat === fix.lat && entry.lng === fix.lng &&
    !["duplicate", "backward", "future", "invalid", "stale"].includes(entry.reason));
  if (index < 0) return addRaw(draft, fix, "accepted", now);
  const entry = draft.raw[index];
  const segmentIndex = draft.segments.length - 1;
  return {
    ...draft, updatedAt: now,
    raw: draft.raw.map((row, i) => i === index ? { ...row, reason: "accepted", segment: segmentIndex } : row),
    segments: [...draft.segments.slice(0, -1), [...draft.segments[segmentIndex], { ...fix, sequence: entry.sequence }]],
  };
}

export function resolveSpike(draft: WalkDraft, separate: boolean, now: number): WalkDraft {
  if (!draft.spike || !spikeConfirmed(draft) || !fresh(draft.spike.last, now)) return draft;
  const separated = separate ? resumeWalk(pauseWalk(draft, "spike", now), now) : draft;
  return acceptVertex({ ...separated, lastUsableAt: now, spike: null }, draft.spike.last, now);
}

export function undoVertex(draft: WalkDraft, now: number): WalkDraft {
  const index = draft.segments.reduce((last, segment, i) => segment.length ? i : last, -1);
  if (index < 0) return draft;
  const segment = draft.segments[index];
  const removed = segment[segment.length - 1];
  return {
    ...draft, updatedAt: now, spike: null,
    segments: draft.segments.map((points, i) => i === index ? points.slice(0, -1) : points),
    raw: draft.raw.map((fix) => fix.sequence === removed.sequence ? { ...fix, reason: "undone" } : fix),
  };
}

function compactTrack(raw: RawFix[]): RawFix[] {
  if (raw.length <= config.maxRawFixes) return raw;
  const accepted = raw.filter((fix) => fix.reason === "accepted");
  const rejected = raw.filter((fix) => fix.reason !== "accepted");
  const capacity = config.maxRawFixes - accepted.length;
  const sampled = Array.from({ length: capacity }, (_, index) =>
    rejected[Math.floor(index * rejected.length / capacity)]);
  return [...accepted, ...sampled].sort((a, b) => a.sequence - b.sequence);
}

export function finishWalk(draft: WalkDraft, polygon: Polygon, simplified: boolean, now: number): MeasuredBoundary {
  const rejected: MeasuredBoundary["quality"]["rejected"] = {};
  for (const fix of draft.raw) {
    if (fix.reason !== "accepted") rejected[fix.reason] = (rejected[fix.reason] ?? 0) + 1;
  }
  const accuracy = draft.segments.flat().map((fix) => fix.accuracy_m);
  return {
    geometry: polygon, method: "gps_walk", raw_track: compactTrack(draft.raw),
    quality: {
      n_raw: draft.raw.length, n_accepted: accuracy.length, rejected,
      median_accuracy_m: accuracy.length ? median(accuracy) : null,
      max_accuracy_m: accuracy.length ? Math.max(...accuracy) : null,
      gaps: draft.gaps.map((gap) => ({ ...gap, ended_at: gap.ended_at ?? now })),
      duration_s: (now - draft.startedAt) / 1000,
      filter_version: draft.filterVersion, simplified,
    },
  };
}

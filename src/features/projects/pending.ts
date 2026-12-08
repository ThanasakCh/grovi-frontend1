// Registry of work that is still loading, per part of the workspace. The page loading indicator reads it:
// a tab is "done" when its own scope and the shared "shell" scope have nothing pending.
//
// Track only loads the user started, and first loads. Background refreshes (the 60 s dashboard poll,
// refresh on returning to the tab, raster status polling, uploads, URL/token refreshes, camera pictures,
// lazily loaded thumbnails) are not tracked, or the indicator would flicker for ever.
//
// Each unit may carry a short label in the user's language (a layer's name, "ภูมิประเทศ 3 มิติ"): the
// indicator names what is loading ("กำลังโหลด การใช้ที่ดิน ปี 2567"). Units without a label are counted
// but not named.
import { useSyncExternalStore } from "react";
import type maplibregl from "maplibre-gl";

export type PendingScope = "shell" | "dashboard" | "map" | "points" | "layers" | "agencies" | "settings";

/** Optional details of one unit of work. */
export interface PendingOptions {
  /** What is loading, as the user would name it (already translated). */
  label?: string;
}

interface Unit {
  scope: PendingScope;
  label?: string;
}

const counts = new Map<PendingScope, number>();
/** Units started / finished since the page was opened, per scope (the indicator counts a busy period from these). */
const started = new Map<PendingScope, number>();
const finished = new Map<PendingScope, number>();
const live = new Map<number, Unit>();
let nextId = 1;
let version = 0;
const listeners = new Set<() => void>();

function changed() {
  version += 1;
  listeners.forEach((l) => l());
}

// Dev builds only: the test suites read the live counts and labels.
if (import.meta.env.DEV && typeof window !== "undefined") {
  const w = window as unknown as { __pwPending?: () => Record<string, number>; __pwPendingUnits?: () => Unit[] };
  w.__pwPending = () => Object.fromEntries(counts);
  w.__pwPendingUnits = () => [...live.values()];
}

/** Mark one unit of work as started; call the returned function when it ends (calling it twice is harmless). */
export function beginPending(scope: PendingScope, options?: PendingOptions): () => void {
  let ended = false;
  const id = nextId++;
  live.set(id, { scope, label: options?.label?.trim() || undefined });
  counts.set(scope, (counts.get(scope) ?? 0) + 1);
  started.set(scope, (started.get(scope) ?? 0) + 1);
  changed();
  return () => {
    if (ended) return;
    ended = true;
    live.delete(id);
    counts.set(scope, Math.max(0, (counts.get(scope) ?? 0) - 1));
    finished.set(scope, (finished.get(scope) ?? 0) + 1);
    changed();
  };
}

/** Track a promise: pending until it settles either way. Returns the same promise. */
export function trackPending<T>(scope: PendingScope, p: Promise<T>, options?: PendingOptions): Promise<T> {
  const end = beginPending(scope, options);
  p.then(end, end);
  return p;
}

export function pendingCount(scopes: readonly PendingScope[]): number {
  let n = 0;
  for (const s of scopes) n += counts.get(s) ?? 0;
  return n;
}

/** What is loading in the given scopes right now, plus running totals for counting a busy period. */
export interface PendingSnapshot {
  /** Units still pending. */
  pending: number;
  /** Units started / finished since the page was opened (subtract a baseline to count one busy period). */
  started: number;
  finished: number;
  /** Labels of the pending units, each once, oldest first. */
  labels: string[];
  /** Pending units without a label. */
  unlabeled: number;
}

export function pendingSnapshot(scopes: readonly PendingScope[]): PendingSnapshot {
  let pending = 0, s = 0, f = 0;
  for (const scope of scopes) {
    pending += counts.get(scope) ?? 0;
    s += started.get(scope) ?? 0;
    f += finished.get(scope) ?? 0;
  }
  const labels: string[] = [];
  let unlabeled = 0;
  for (const u of live.values()) {
    if (!scopes.includes(u.scope)) continue;
    if (!u.label) unlabeled += 1;
    else if (!labels.includes(u.label)) labels.push(u.label);
  }
  return { pending, started: s, finished: f, labels, unlabeled };
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** Number of pending units in the given scopes; re-renders when it changes. */
export function usePendingCount(scopes: readonly PendingScope[]): number {
  const key = scopes.join(",");
  return useSyncExternalStore(
    subscribe,
    () => pendingCount(key ? (key.split(",") as PendingScope[]) : []),
    () => 0,
  );
}

/** pendingSnapshot for the given scopes; re-renders on every start and end. */
export function usePendingSnapshot(scopes: readonly PendingScope[]): PendingSnapshot {
  useSyncExternalStore(subscribe, () => version, () => 0);
  return pendingSnapshot(scopes);
}

/**
 * Pending until the map next goes idle (everything in view loaded and drawn), or until `capMs`.
 * Call it when the map first loads and after an action that makes it load something (a layer turned on,
 * a basemap change, 3D turned on): not on pan or zoom. Returns a function that ends it early.
 */
export function trackMapUntilIdle(map: maplibregl.Map, scope: PendingScope = "map", capMs = 20_000, options?: PendingOptions): () => void {
  const end = beginPending(scope, options);
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    window.clearTimeout(timer);
    map.off("idle", finish);
    end();
  };
  const timer = window.setTimeout(finish, capMs);
  map.on("idle", finish);
  // A map that is already idle fires "idle" again only after its next frame: ask for one, or a call made
  // when there is nothing (more) to load would stay pending until the cap.
  map.triggerRepaint();
  return finish;
}

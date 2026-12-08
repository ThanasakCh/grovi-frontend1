// Registry of work that is still loading, per part of the workspace. The page-level loading indicator
// reads it: a tab is "done" when its own scope and the shared "shell" scope have nothing pending.
//
// Track only loads the user started, and first loads. Background refreshes (the 60 s dashboard poll,
// refresh on returning to the tab, raster status polling, uploads, URL/token refreshes, camera pictures,
// lazily loaded thumbnails) are not tracked, or the indicator would flicker for ever.
import { useSyncExternalStore } from "react";
import type maplibregl from "maplibre-gl";

export type PendingScope = "shell" | "dashboard" | "map" | "points" | "layers" | "agencies" | "settings";

const counts = new Map<PendingScope, number>();
const listeners = new Set<() => void>();

function bump(scope: PendingScope, delta: number) {
  counts.set(scope, Math.max(0, (counts.get(scope) ?? 0) + delta));
  listeners.forEach((l) => l());
}

// Dev builds only: the test suites read the live counts.
if (import.meta.env.DEV && typeof window !== "undefined") {
  (window as unknown as { __pwPending?: () => Record<string, number> }).__pwPending = () => Object.fromEntries(counts);
}

/** Mark one unit of work as started; call the returned function when it ends (calling it twice is harmless). */
export function beginPending(scope: PendingScope): () => void {
  let ended = false;
  bump(scope, 1);
  return () => {
    if (ended) return;
    ended = true;
    bump(scope, -1);
  };
}

/** Track a promise: pending until it settles either way. Returns the same promise. */
export function trackPending<T>(scope: PendingScope, p: Promise<T>): Promise<T> {
  const end = beginPending(scope);
  p.then(end, end);
  return p;
}

export function pendingCount(scopes: readonly PendingScope[]): number {
  let n = 0;
  for (const s of scopes) n += counts.get(s) ?? 0;
  return n;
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

/**
 * Pending until the map next goes idle (everything in view loaded and drawn), or until `capMs`.
 * Call it when the map first loads and after an action that makes it load something (a layer turned on,
 * a basemap change, 3D turned on): not on pan or zoom. Returns a function that ends it early.
 */
export function trackMapUntilIdle(map: maplibregl.Map, scope: PendingScope = "map", capMs = 20_000): () => void {
  const end = beginPending(scope);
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

// Per-device layer preferences of the map: which layers are switched on (`pw-map-vis:<projectId>`) and
// which were taken out of the map panel (`pw-map-removed:<projectId>`, a JSON array of layer ids).
// This file is the single place that answers "is this layer shown on this device": the map tab and the
// add-point map (LocationPicker) both ask `isShown`.
// When storage is unavailable (private mode, blocked), every choice is kept in memory for this visit:
// nothing throws, and the map tab and the add-point map still agree.
import { useCallback, useEffect, useState } from "react";
import type { Layer } from "../types";

export const VIS_KEY = (projectId: string) => `pw-map-vis:${projectId}`;
export const REMOVED_KEY = (projectId: string) => `pw-map-removed:${projectId}`;

/** Fallback copies for when localStorage cannot be read or written (lasts for this visit). */
const memory = new Map<string, string>();

function read(key: string): string | null {
  try {
    const v = localStorage.getItem(key);
    if (v !== null) return v;
  } catch {
    /* storage blocked: use the in-memory copy */
  }
  return memory.get(key) ?? null;
}

function write(key: string, value: string) {
  memory.set(key, value);
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage blocked: the in-memory copy lasts for this visit */
  }
}

export type Visibility = Record<string, boolean>;

/** The on/off choices made on this device (layer id → on); special rows use "__points" / "__centerline". */
export function readVisibility(projectId: string): Visibility {
  try {
    const v = JSON.parse(read(VIS_KEY(projectId)) ?? "{}");
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const out: Visibility = {};
    for (const [k, b] of Object.entries(v)) if (typeof b === "boolean") out[k] = b;
    return out;
  } catch {
    return {};
  }
}

export function saveVisibility(projectId: string, vis: Visibility) {
  write(VIS_KEY(projectId), JSON.stringify(vis));
}

/** Layer ids taken out of the map panel on this device (ids that no longer exist are harmless). */
export function readRemoved(projectId: string): Set<string> {
  try {
    const v = JSON.parse(read(REMOVED_KEY(projectId)) ?? "[]");
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function saveRemoved(projectId: string, removed: ReadonlySet<string>) {
  write(REMOVED_KEY(projectId), JSON.stringify([...removed]));
}

/** Shown on this device's map: not removed from the panel, and switched on (or on by default). */
export function isShown(layer: Pick<Layer, "id" | "visible">, vis: Visibility, removed: ReadonlySet<string>): boolean {
  return !removed.has(layer.id) && (vis[layer.id] ?? layer.visible);
}

/**
 * The removed-layer set of a project as React state, saved on every change.
 * `prune(ids)` drops ids that are not in a layer listing; call it only with a listing that loaded and is
 * not empty (a failed or empty answer must never wipe the user's choices).
 */
export function useRemovedLayers(projectId: string) {
  const [removed, setRemoved] = useState<Set<string>>(() => readRemoved(projectId));
  useEffect(() => setRemoved(readRemoved(projectId)), [projectId]);
  const update = useCallback(
    (fn: (prev: Set<string>) => Set<string>) =>
      setRemoved((prev) => {
        const next = fn(prev);
        if (next !== prev) saveRemoved(projectId, next);
        return next;
      }),
    [projectId],
  );
  const remove = useCallback((id: string) => update((prev) => (prev.has(id) ? prev : new Set(prev).add(id))), [update]);
  const restore = useCallback(
    (id: string) =>
      update((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      }),
    [update],
  );
  const prune = useCallback(
    (alive: Iterable<string>) => {
      const keep = new Set(alive);
      if (!keep.size) return;
      update((prev) => {
        const next = new Set([...prev].filter((id) => keep.has(id)));
        return next.size === prev.size ? prev : next;
      });
    },
    [update],
  );
  return { removed, remove, restore, prune };
}

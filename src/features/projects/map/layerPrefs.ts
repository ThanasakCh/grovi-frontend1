// Per-device layer preferences of the map: which layers are switched on (`pw-map-vis:<projectId>`) and
// which were taken out of the map panel (`pw-map-removed:<projectId>`, a JSON array of layer ids).
// This file is the single place that answers "is this layer shown on this device": the map tab and the
// add-point map (LocationPicker) both ask `isShown`.
//
// Several tabs of one project may be open. Every change is therefore written as "re-read what is stored,
// apply this one change, write it back" (never a whole copy held by one tab), and the hooks follow the
// browser's `storage` event, so a tab that is open sees what another tab changed.
// When storage is unavailable (private mode, blocked, full), every choice is kept in memory for this visit:
// nothing throws, and the map tab and the add-point map still agree.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Layer } from "../types";

export const VIS_KEY = (projectId: string) => `pw-map-vis:${projectId}`;
export const REMOVED_KEY = (projectId: string) => `pw-map-removed:${projectId}`;

/** Fallback copies for when localStorage cannot be read or written (lasts for this visit). */
const memory = new Map<string, string>();
/** Keys whose last write to localStorage failed: what storage holds for them is older than memory. */
const unsaved = new Set<string>();

function read(key: string): string | null {
  if (unsaved.has(key)) return memory.get(key) ?? null;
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
    unsaved.delete(key);
  } catch {
    /* storage blocked or full: the in-memory copy lasts for this visit and wins over the stored one */
    unsaved.add(key);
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

/** Apply on/off changes to what is stored now (other tabs' choices kept) and return the result. */
export function changeVisibility(projectId: string, changes: Visibility): Visibility {
  const next = { ...readVisibility(projectId), ...changes };
  write(VIS_KEY(projectId), JSON.stringify(next));
  return next;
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

/** Change the stored removed list (re-read first, so other tabs' removals are kept) and return it. */
function changeRemoved(projectId: string, fn: (stored: Set<string>) => Set<string> | null): Set<string> {
  const stored = readRemoved(projectId);
  const next = fn(stored);
  if (!next) return stored;
  write(REMOVED_KEY(projectId), JSON.stringify([...next]));
  return next;
}

/** Shown on this device's map: not removed from the panel, and switched on (or on by default). */
export function isShown(layer: Pick<Layer, "id" | "visible">, vis: Visibility, removed: ReadonlySet<string>): boolean {
  return !removed.has(layer.id) && (vis[layer.id] ?? layer.visible);
}

/** Calls `onChange` when another tab changes `key` (or clears storage). */
function useStorageFollow(key: string, onChange: () => void) {
  useEffect(() => {
    const on = (e: StorageEvent) => {
      if (e.key !== null && e.key !== key) return;
      unsaved.delete(key); // another tab wrote it: storage is the newest copy again
      onChange();
    };
    window.addEventListener("storage", on);
    return () => window.removeEventListener("storage", on);
  }, [key, onChange]);
}

const sameVis = (a: Visibility, b: Visibility) => {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
};
const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((x) => b.has(x));

/**
 * The on/off choices of a project as React state. `change({ id: on })` writes that change into storage
 * (merged with what other tabs stored) and then shows the stored result.
 */
export function useLayerVisibility(projectId: string) {
  const [vis, setVis] = useState<Visibility>(() => readVisibility(projectId));
  const reload = useCallback(() => {
    const now = readVisibility(projectId);
    setVis((prev) => (sameVis(prev, now) ? prev : now));
  }, [projectId]);
  useEffect(reload, [reload]);
  useStorageFollow(VIS_KEY(projectId), reload);
  const change = useCallback((changes: Visibility) => setVis(changeVisibility(projectId, changes)), [projectId]);
  return { vis, change };
}

/**
 * The removed-layer set of a project as React state; each change is written into storage first (merged
 * with other tabs' removals) and the stored result is shown.
 * `prune(ids)` drops removed ids whose layer is gone: only ids that THIS tab saw in an earlier listing and
 * that are missing now. The store is shared by all tabs, and another tab may have just removed a layer this
 * tab's (older) listing does not know yet: such an id is never dropped. Call it only with a listing that
 * loaded and is not empty (a failed or empty answer must never wipe the user's choices).
 */
export function useRemovedLayers(projectId: string) {
  const [removed, setRemoved] = useState<Set<string>>(() => readRemoved(projectId));
  const reload = useCallback(() => {
    const now = readRemoved(projectId);
    setRemoved((prev) => (sameSet(prev, now) ? prev : now));
  }, [projectId]);
  useEffect(reload, [reload]);
  useStorageFollow(REMOVED_KEY(projectId), reload);
  const apply = useCallback(
    (fn: (stored: Set<string>) => Set<string> | null) => {
      const next = changeRemoved(projectId, fn);
      setRemoved((prev) => (sameSet(prev, next) ? prev : next));
    },
    [projectId],
  );
  const remove = useCallback((id: string) => apply((s) => (s.has(id) ? null : new Set(s).add(id))), [apply]);
  const restore = useCallback(
    (id: string) =>
      apply((s) => {
        if (!s.has(id)) return null;
        const next = new Set(s);
        next.delete(id);
        return next;
      }),
    [apply],
  );
  // Layer ids this tab has seen in its own listings (per project).
  const seen = useRef<{ projectId: string; ids: Set<string> }>({ projectId, ids: new Set() });
  const prune = useCallback(
    (alive: Iterable<string>) => {
      const keep = new Set(alive);
      if (!keep.size) return;
      if (seen.current.projectId !== projectId) seen.current = { projectId, ids: new Set() };
      const known = seen.current.ids;
      const gone = new Set([...known].filter((id) => !keep.has(id)));
      for (const id of keep) known.add(id);
      for (const id of gone) known.delete(id);
      if (!gone.size) return;
      apply((s) => {
        const next = new Set([...s].filter((id) => !gone.has(id)));
        return next.size === s.size ? null : next;
      });
    },
    [apply, projectId],
  );
  return { removed, remove, restore, prune };
}

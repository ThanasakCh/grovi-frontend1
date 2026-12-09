import { useSyncExternalStore } from "react";
import type { ViewAsRole } from "./types";

/**
 * View-as (SPEC-B section 5): an admin/owner previews the open project as a lower role.
 *
 * - In memory only, for the open project only: never written to localStorage / sessionStorage, cleared when the
 *   workspace of that project closes, and a page reload ends it.
 * - The request header `X-Grovi-View-As` goes on GET requests to this project's API paths only (axios request
 *   hook, see `viewAsRequestHeaders`, and the map's `transformRequest`). Writes never carry it.
 * - Every switch runs the registered switch handlers (the in-memory layer GeoJSON cache clears itself) and the
 *   workspace remounts its provider (ProjectWorkspacePage keys the provider by the View-as role).
 *
 * Kept free of app imports so the unit tests can load it.
 */

export const VIEW_AS_HEADER = "X-Grovi-View-As";

/** The choices of the switch, lowest role first. */
export const VIEW_AS_ROLES: readonly ViewAsRole[] = ["guest", "contributor", "viewer", "editor"];

export const isViewAsRole = (v: unknown): v is ViewAsRole => typeof v === "string" && (VIEW_AS_ROLES as readonly string[]).includes(v);

interface ViewAsState {
  projectId: string;
  role: ViewAsRole;
}

let state: ViewAsState | null = null;
const listeners = new Set<() => void>();
const switchHandlers = new Set<() => void>();

function emit(changed: boolean) {
  if (!changed) return;
  switchHandlers.forEach((fn) => {
    try {
      fn();
    } catch {
      /* a failing handler must not stop the switch */
    }
  });
  listeners.forEach((fn) => fn());
}

/** The active View-as role for this project, or null (also null for any other project). */
export function getViewAs(projectId: string | null | undefined): ViewAsRole | null {
  return state && projectId && state.projectId === projectId ? state.role : null;
}

/** The project the preview belongs to, or null. */
export function viewAsProjectId(): string | null {
  return state?.projectId ?? null;
}

/** Start, change or (role null) end the preview of a project. Ends any preview of another project. */
export function setViewAs(projectId: string, role: ViewAsRole | null) {
  const before = state;
  state = role ? { projectId, role } : null;
  emit(before?.projectId !== state?.projectId || before?.role !== state?.role);
}

/** End the preview (of `projectId` only, when given). */
export function clearViewAs(projectId?: string) {
  if (!state || (projectId && state.projectId !== projectId)) return;
  state = null;
  emit(true);
}

export function subscribeViewAs(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Run `fn` on every switch (start, change, end). Returns the unregister function. */
export function onViewAsSwitch(fn: () => void): () => void {
  switchHandlers.add(fn);
  return () => {
    switchHandlers.delete(fn);
  };
}

/** React: the active View-as role for this project (re-renders on every switch). */
export function useViewAs(projectId: string | null | undefined): ViewAsRole | null {
  return useSyncExternalStore(
    subscribeViewAs,
    () => getViewAs(projectId),
    () => null,
  );
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** True for a URL (absolute or relative to the API base) under `/projects/<projectId>`. */
export function isProjectApiUrl(url: string | undefined, projectId: string): boolean {
  if (!url) return false;
  const path = url.split(/[?#]/)[0];
  return new RegExp(`(^|/)projects/${escapeRe(projectId)}(/|$)`).test(path);
}

/**
 * Headers to add to one request: `X-Grovi-View-As` for a GET to the previewed project's API, else none.
 * `method` defaults to GET (MapLibre's transformRequest only loads resources with GET).
 */
export function viewAsRequestHeaders(method: string | undefined, url: string | undefined): Record<string, string> | null {
  if (!state) return null;
  if ((method ?? "get").toLowerCase() !== "get") return null;
  if (!isProjectApiUrl(url, state.projectId)) return null;
  return { [VIEW_AS_HEADER]: state.role };
}

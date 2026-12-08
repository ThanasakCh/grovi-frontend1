import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode,
} from "react";
import { useT } from "./strings";
import { useAuth } from "../../contexts/AuthContext";
import * as api from "./projectsApi";
import { ApiError, errorText, toApiError } from "./projectsApi";
import type { QueuedPhoto, QueuedPoint } from "./offlineStore";
import type { CreatePointPayload, Layer, Point, Project } from "./types";
import { useProjectsApp, useProjectsEvent, type QueueApi as AppQueueApi } from "./appState";
import { trackPending } from "./pending";

/** The app-level queue, narrowed to this project's items. */
export interface QueueApi extends Omit<AppQueueApi, "items"> {
  items: QueuedPoint[];
  /** Items of other projects still waiting. */
  otherCount: number;
}

interface WorkspaceValue {
  project: Project;
  setProject: (p: Project) => void;
  reloadProject: () => Promise<void>;
  canEdit: boolean;
  canContribute: boolean;
  canManage: boolean;
  canEditRecord: (createdBy?: string | null) => boolean;
  layers: Layer[] | null;
  layersError: string | null;
  reloadLayers: () => Promise<void>;
  setLayers: React.Dispatch<React.SetStateAction<Layer[] | null>>;
  layerOpacity: Record<string, number>;
  setLayerOpacity: (id: string, opacity: number) => void;
  points: Point[] | null;
  pointsError: string | null;
  reloadPoints: () => Promise<void>;
  upsertPoint: (p: Point) => void;
  removePoint: (id: string) => void;
  storageUnavailable: boolean;
  noteError: (err: unknown) => ApiError;
  queue: QueueApi;
}

const Ctx = createContext<WorkspaceValue | null>(null);

export function useWorkspace() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useWorkspace outside provider");
  return v;
}

export function WorkspaceProvider({ initial, children }: { initial: Project; children: ReactNode }) {
  const [project, setProject] = useState(initial);
  const [layers, setLayers] = useState<Layer[] | null>(null);
  const [layerOpacity, setOpacity] = useState<Record<string, number>>({});
  const [layersError, setLayersError] = useState<string | null>(null);
  const [points, setPoints] = useState<Point[] | null>(null);
  const [pointsError, setPointsError] = useState<string | null>(null);
  const [storageUnavailable, setStorageUnavailable] = useState(false);
  const app = useProjectsApp();
  const projectId = project.id;
  // Names for the page loading indicator, read when a load starts (a language change must not reload).
  const { t } = useT();
  const tRef = useRef(t);
  tRef.current = t;
  const setLayerOpacity = useCallback((id: string, opacity: number) => {
    setOpacity((previous) => ({ ...previous, [id]: opacity }));
  }, []);

  useEffect(() => setProject(initial), [initial]);

  const noteError = useCallback((err: unknown) => {
    const e = toApiError(err);
    if (e.storageUnavailable) setStorageUnavailable(true);
    return e;
  }, []);

  const reloadProject = useCallback(async () => {
    try {
      setProject(await api.getProject(projectId));
    } catch (err) {
      noteError(err);
    }
  }, [projectId, noteError]);

  const reloadLayers = useCallback(async () => {
    try {
      setLayers(await api.listLayers(projectId));
      setLayersError(null);
    } catch (err) {
      // The list stays as it was (null on the first load): a failed load never reads as "no layers".
      setLayersError(errorText(noteError(err), tRef.current));
    }
  }, [projectId, noteError]);

  const reloadPoints = useCallback(async () => {
    try {
      setPoints(await api.listPoints(projectId));
      setPointsError(null);
    } catch (err) {
      setPointsError(errorText(noteError(err), tRef.current));
    }
  }, [projectId, noteError]);

  // First load: every tab waits for these (page loading indicator, scope "shell"). The refreshes below
  // (back to the browser tab, raster status polling, events) are background work and are not tracked.
  useEffect(() => {
    trackPending("shell", reloadLayers(), { label: tRef.current("ldLayers") });
    trackPending("shell", reloadPoints(), { label: tRef.current("ldPoints") });
  }, [reloadLayers, reloadPoints]);

  // Refresh shared lists when the app comes back to the foreground (other team members add points).
  useEffect(() => {
    let last = Date.now();
    const onVis = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 30_000) return;
      last = Date.now();
      reloadPoints();
      reloadLayers();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [reloadLayers, reloadPoints]);

  // Poll while any raster layer is still being processed.
  const processing = Boolean(layers?.some((l) => l.kind === "raster" && (l.status === "queued" || l.status === "processing")));
  useEffect(() => {
    if (!processing) return;
    const timer = window.setInterval(reloadLayers, 8000);
    return () => window.clearInterval(timer);
  }, [processing, reloadLayers]);

  const upsertPoint = useCallback((p: Point) => {
    setPoints((prev) => {
      if (!prev) return [p];
      const idx = prev.findIndex((x) => x.id === p.id);
      if (idx === -1) return [...prev, p];
      const next = prev.slice();
      next[idx] = p;
      return next;
    });
  }, []);
  const removePoint = useCallback((id: string) => setPoints((prev) => prev?.filter((x) => x.id !== id) ?? prev), []);

  // Background work done by the app-level provider (offline sync, imports) for this project.
  useProjectsEvent((ev) => {
    if (ev.projectId !== projectId) return;
    if (ev.type === "pointSynced") upsertPoint(ev.point);
    else if (ev.type === "pointsChanged") reloadPoints();
    else if (ev.type === "layersChanged") reloadLayers();
  });

  // ---------------------------------------------------------------- offline queue (this project)
  const appQueue = app.queue;
  const queue = useMemo<QueueApi>(() => {
    const mine = appQueue.items.filter((i) => i.project_id === projectId);
    return { ...appQueue, items: mine, otherCount: appQueue.items.length - mine.length };
  }, [appQueue, projectId]);

  const role = project.my_role;
  const { user } = useAuth();
  // A system admin can edit every project (the backend's _role_for gives users.role == "admin" the
  // "admin" project role); also trust the signed-in profile so a stale/odd my_role never hides tools.
  const sysAdmin = user?.role === "admin";
  const canEdit = sysAdmin || role === "owner" || role === "admin" || role === "editor";
  const canContribute = canEdit || role === "contributor";
  const canManage = sysAdmin || role === "owner" || role === "admin";
  const canEditRecord = useCallback(
    (createdBy?: string | null) => canEdit || (role === "contributor" && Boolean(user?.id) && createdBy === user?.id),
    [canEdit, role, user?.id],
  );
  const value = useMemo<WorkspaceValue>(
    () => ({
      project, setProject, reloadProject, canEdit, canContribute, canManage, canEditRecord,
      layers, layersError, reloadLayers, setLayers, layerOpacity, setLayerOpacity,
      points, pointsError, reloadPoints, upsertPoint, removePoint,
      storageUnavailable, noteError, queue,
    }),
    [project, reloadProject, canEdit, canContribute, canManage, canEditRecord, layers, layersError, reloadLayers, layerOpacity, setLayerOpacity, points, pointsError, reloadPoints, upsertPoint, removePoint, storageUnavailable, noteError, queue],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export type { QueuedPhoto, CreatePointPayload };

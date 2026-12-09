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
import { accessOf, isViewAsReadOnlyError, mayEditPoint, mayWrite, normalizeProject, type ProjectAccess } from "./accessApi";
import { getViewAs } from "./viewAs";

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
  /** Pages and capabilities of the effective role (accessApi.ts). `access.readOnly` = View-as is active. */
  access: ProjectAccess;
  /** May create/edit survey points and agencies (editor and up); false during View-as. */
  canEdit: boolean;
  /** May create a point/report (contributor, editor and up); false during View-as. */
  canContribute: boolean;
  /** May change project settings (admin/owner); false during View-as. */
  canManage: boolean;
  /** May change this point (accessApi.mayEditPoint: the server's rule); false during View-as. */
  canEditPoint: (point: Point) => boolean;
  /** System admin outside View-as: template layers, terrain and 3D-detail tools (they affect every project of the template). */
  templateAdmin: boolean;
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
  const [project, setProjectRaw] = useState(() => normalizeProject(initial));
  const setProject = useCallback((p: Project) => setProjectRaw(normalizeProject(p)), []);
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

  useEffect(() => setProject(initial), [initial, setProject]);

  // A write refused because View-as is read-only (409 view_as_read_only, SPEC-B section 5) reads as a calm
  // explanation, not as the server's raw text. The UI offers no write during a preview, so this is a safety net.
  const previewing = Boolean(getViewAs(projectId)) || Boolean(project.view_as);
  const previewingRef = useRef(previewing);
  previewingRef.current = previewing;
  const noteError = useCallback((err: unknown) => {
    const e = toApiError(err);
    if (e.storageUnavailable) setStorageUnavailable(true);
    if (isViewAsReadOnlyError(err) || (previewingRef.current && e.status === 409)) {
      return new ApiError(tRef.current("vaReadOnlyError"), { status: 409 });
    }
    return e;
  }, []);

  const reloadProject = useCallback(async () => {
    try {
      setProject(normalizeProject(await api.getProject(projectId)));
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

  // ---------------------------------------------------------------- access (SPEC-B sections 2, 5, 6)
  // One object for every screen: project.access from the server, or derived from the role (accessApi.ts).
  // The provider is remounted on every View-as switch (ProjectWorkspacePage keys it), so this is per preview.
  const { user } = useAuth();
  const systemAdmin = user?.role === "admin";
  const access = useMemo(() => accessOf(project, undefined, { systemAdmin }), [project, systemAdmin]);
  // The old flags, kept for the screens that read them, now come from the access object and are all false
  // during View-as (nothing may be written while previewing).
  const canEdit = mayWrite(access, "create_survey_point");
  const canContribute = mayWrite(access, "create_report");
  const canManage = mayWrite(access, "manage_settings");
  // Template-wide tools (template layers, terrain, 3D detail) belong to the system admin (users.role), never in a preview.
  const templateAdmin = user?.role === "admin" && access.rank >= 4 && !access.readOnly;
  const canEditPoint = useCallback(
    (p: Point) => mayEditPoint(access, p, typeof p.is_mine === "boolean" ? p.is_mine : Boolean(user?.id) && p.created_by === user?.id),
    [access, user?.id],
  );
  const value = useMemo<WorkspaceValue>(
    () => ({
      project, setProject, reloadProject, access, canEdit, canContribute, canManage, canEditPoint, templateAdmin,
      layers, layersError, reloadLayers, setLayers, layerOpacity, setLayerOpacity,
      points, pointsError, reloadPoints, upsertPoint, removePoint,
      storageUnavailable, noteError, queue,
    }),
    [project, reloadProject, access, canEdit, canContribute, canManage, canEditPoint, templateAdmin, layers, layersError, reloadLayers, layerOpacity, setLayerOpacity, points, pointsError, reloadPoints, upsertPoint, removePoint, storageUnavailable, noteError, queue],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export type { QueuedPhoto, CreatePointPayload };

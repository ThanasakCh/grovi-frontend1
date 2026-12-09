/**
 * App-level state for the projects feature, mounted around BOTH projects routes (list + workspace),
 * not around the whole app:
 *  - the offline point queue (IndexedDB) and its sync engine — items of any project keep syncing while
 *    the user is on the list page or in another project;
 *  - library / import upload jobs — they survive tab switches and project switches;
 *  - a tiny event bus so the open workspace can refresh what changed;
 *  - a beforeunload warning while uploads or a sync are running.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import * as api from "./projectsApi";
import { backoffMs, isClientIdUnusable, isPointLocked, isRetryable, toApiError, type ApiError } from "./projectsApi";
import { queueDelete, queueListFor, queuePut, type PhotoSlotState, type QueuedPoint } from "./offlineStore";
import { useAuth } from "../../contexts/AuthContext";
import { subscribeViewAs, viewAsProjectId } from "./viewAs";
import type { FileCategory, Point, ProjectFile } from "./types";
import { useFeedback } from "./components/ui";
import { useT } from "./strings";
import { uuid } from "./ids";
import { fmtBytes } from "./format";
import type { ConvertInfo } from "./raster/convertTypes";

// ------------------------------------------------------------------ events

export type ProjectsEvent =
  | { type: "pointSynced"; projectId: string; point: Point }
  | { type: "pointsChanged"; projectId: string }
  | { type: "layersChanged"; projectId: string }
  | { type: "fileUploaded"; projectId: string; file: ProjectFile };

type Listener = (ev: ProjectsEvent) => void;

// ------------------------------------------------------------------ queue api

export type EnqueueInput = Omit<QueuedPoint, "status" | "error" | "attempts" | "created_at" | "next_attempt_at" | "last_status" | "user_id"> & {
  created_at?: string;
};

export interface QueueApi {
  /** All queued items, every project. */
  items: QueuedPoint[];
  syncing: boolean;
  /** Send everything that is due. `force` also sends items still waiting for their backoff. */
  syncNow: (opts?: { force?: boolean }) => Promise<void>;
  discard: (clientId: string) => Promise<void>;
  /** Re-arm an item that stopped with an error. */
  retry: (clientId: string) => Promise<void>;
  /** Save a point (and/or photos still to send) on the device. Throws when the device storage fails. */
  enqueue: (item: EnqueueInput) => Promise<void>;
  /** False after IndexedDB failed (private mode, quota, …). */
  storageOk: boolean;
  /** A View-as preview is open: the queue neither sends nor changes anything until it ends. */
  paused: boolean;
}

// ------------------------------------------------------------------ uploads api

export interface UploadJob {
  id: string;
  projectId: string;
  name: string;
  size: number;
  kind: "import" | "library" | "raster";
  progress: number;
  stage: "queued" | "uploading" | "processing" | "done" | "error" | "cancelled";
  /**
   * Raster jobs (GeoTIFF → PMTiles in the browser → upload → layer): the step `progress` refers to.
   * reading/tiling/writing = conversion in a worker, uploading = .pmtiles to the library, layer = creating the layer.
   */
  phase?: "reading" | "tiling" | "writing" | "uploading" | "layer";
  /** Live detail text from the converter (zoom / block counter). */
  detail?: string;
  /** The in-browser conversion failed or is unsupported → show the script fallback. */
  convertFailed?: boolean;
  /** Raster job failed after converting: upload / layer creation can be retried without converting again. */
  retryable?: boolean;
  message?: string;
  warnings?: string[];
  /** HTTP status of a failure (e.g. 422 → show the server's guidance). */
  status?: number | null;
}

export interface UploadsApi {
  jobs: UploadJob[];
  /** Jobs still queued or running. */
  active: UploadJob[];
  addImport: (projectId: string, file: File, opts: { crs?: string; split?: boolean }) => string;
  addLibrary: (projectId: string, file: File, opts: { category?: FileCategory }) => string;
  /**
   * Drone GeoTIFF: convert to PMTiles in the browser, upload the .pmtiles and create a raster layer.
   * `keepOriginal` also queues the original .tif for the file library afterwards.
   */
  addRaster: (projectId: string, file: File, opts: { keepOriginal?: boolean }) => string;
  /** Retry a raster job's upload / layer step (job.retryable). */
  retry: (id: string) => void;
  cancel: (id: string) => void;
  dismiss: (id: string) => void;
}

interface ProjectsAppValue {
  queue: QueueApi;
  uploads: UploadsApi;
  subscribe: (fn: Listener) => () => void;
  /** Something is in flight that would be lost by closing the tab. */
  busy: boolean;
}

const Ctx = createContext<ProjectsAppValue | null>(null);

export function useProjectsApp() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useProjectsApp outside ProjectsAppProvider");
  return v;
}

/** Subscribe to feature events for as long as the component is mounted. */
export function useProjectsEvent(fn: Listener) {
  const { subscribe } = useProjectsApp();
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => subscribe((ev) => ref.current(ev)), [subscribe]);
}

const MAX_BACKOFF = 10 * 60_000;
const ABORTED_KEY = "pw-uploads-aborted";

// ------------------------------------------------------------------ provider

export function ProjectsAppProvider({ children }: { children: ReactNode }) {
  const { toast } = useFeedback();
  const { t } = useT();
  const tRef = useRef(t);
  tRef.current = t;
  const toastRef = useRef(toast);
  toastRef.current = toast;

  // ---- events
  const listeners = useRef(new Set<Listener>());
  const subscribe = useCallback((fn: Listener) => {
    listeners.current.add(fn);
    return () => {
      listeners.current.delete(fn);
    };
  }, []);
  const emit = useCallback((ev: ProjectsEvent) => {
    listeners.current.forEach((fn) => {
      try {
        fn(ev);
      } catch {
        /* a listener's bug must not stop the sync */
      }
    });
  }, []);

  // ================================================================ offline queue
  // The queue belongs to the signed-in user (review R2): only their items are listed, edited or sent, always with
  // their own token. Another user's items stay on the device for when that user signs in again.
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const userIdRef = useRef(userId);
  userIdRef.current = userId;
  const queueList = useCallback(
    (): Promise<QueuedPoint[]> => (userIdRef.current ? queueListFor(userIdRef.current) : Promise.resolve([])),
    [],
  );
  // Review R3: no sync while a View-as preview is open (its GETs would carry the preview header and its events
  // would land in the previewed lists); the queue resumes when the preview ends.
  const paused = useSyncExternalStore(subscribeViewAs, () => viewAsProjectId() !== null, () => false);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const [items, setItems] = useState<QueuedPoint[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [storageOk, setStorageOk] = useState(true);
  const syncLock = useRef(false);

  // A "syncing" status in storage is stale when no sync runs in this tab (tab killed mid-sync, common on
  // iOS): show and treat it as pending. Persisted too, so other screens agree.
  const normalise = (list: QueuedPoint[]) =>
    list.map((i) => (i.status === "syncing" ? { ...i, status: "pending" as const, next_attempt_at: null } : i));

  const refreshQueue = useCallback(async () => {
    try {
      const raw = await queueList();
      const list = syncLock.current ? raw : normalise(raw);
      setItems(list);
      setStorageOk(true);
      if (!syncLock.current) {
        await Promise.all(list.filter((i, k) => raw[k].status === "syncing").map((i) => queuePut(i).catch(() => undefined)));
      }
    } catch {
      setStorageOk(false);
    }
  }, [queueList]);
  useEffect(() => {
    if (!userId) setItems([]);
    refreshQueue();
  }, [refreshQueue, userId]);

  const setLocal = (item: QueuedPoint) =>
    setItems((prev) => {
      const idx = prev.findIndex((x) => x.client_id === item.client_id);
      if (idx === -1) return [...prev, item];
      const next = prev.slice();
      next[idx] = item;
      return next;
    });
  const dropLocal = (clientId: string) => setItems((prev) => prev.filter((x) => x.client_id !== clientId));

  /** Persist; during a sync a storage failure must not stop the upload (re-POST is idempotent). */
  const save = useCallback(async (item: QueuedPoint, strict = false) => {
    setLocal(item);
    try {
      await queuePut(item);
    } catch (err) {
      setStorageOk(false);
      if (strict) throw err;
    }
  }, []);
  const remove = useCallback(async (clientId: string) => {
    dropLocal(clientId);
    try {
      await queueDelete(clientId);
    } catch {
      setStorageOk(false);
    }
  }, []);

  const schedule = (item: QueuedPoint, e: ApiError): QueuedPoint => ({
    ...item,
    status: "pending",
    error: e.network ? null : e.message,
    last_status: e.status,
    next_attempt_at: Date.now() + backoffMs(item.attempts, 5000, MAX_BACKOFF),
  });
  const fail = (item: QueuedPoint, e: ApiError): QueuedPoint => ({
    ...item,
    status: "error",
    error: e.message,
    last_status: e.status,
    next_attempt_at: null,
  });

  /** "stop" = network down, end this run; "next" = continue with the next item. */
  const syncItem = useCallback(
    async (original: QueuedPoint): Promise<{ result: "stop" | "next"; sent: boolean }> => {
      const T = tRef.current;
      let item: QueuedPoint = { ...original, status: "syncing", error: null, attempts: original.attempts + 1 };
      await save(item);
      let sent = false;
      if (!item.point_id) {
        try {
          const created = await api.createPoint(item.project_id, item.payload);
          item = { ...item, point_id: created.id, point_code: created.code };
          await save(item);
          sent = true;
          emit({ type: "pointSynced", projectId: item.project_id, point: created });
        } catch (err) {
          const e = toApiError(err);
          if (isClientIdUnusable(e)) {
            // Another user's point holds this client_id (the server says nothing more): never retried on its
            // own; the user retries (with a new client_id, see `retry`) or deletes the item.
            await save({ ...fail(item, e), error: T("queueClientIdUnusable") });
            return { result: "next", sent };
          }
          if (e.status === 409) {
            // The client_id belongs to a point deleted on the server: nothing left to send.
            await remove(item.client_id);
            toastRef.current(T("queueDroppedDeleted"), "info");
            return { result: "next", sent };
          }
          if (isRetryable(e) || e.status === 401) {
            await save(schedule(item, e));
            return { result: e.network ? "stop" : "next", sent };
          }
          await save(fail(item, e)); // 4xx: needs the user (edit / delete)
          return { result: "next", sent };
        }
      }
      while (item.photos.length) {
        const photo = item.photos[0];
        const persistSlot = (slot: PhotoSlotState | null) => {
          item = { ...item, photos: item.photos.map((p) => (p.id === photo.id ? { ...p, slot } : p)) };
          save(item);
        };
        try {
          await api.uploadPointPhoto(item.project_id, item.point_id!, photo, { key: photo.id, slot: photo.slot, onSlot: persistSlot });
          item = { ...item, photos: item.photos.filter((p) => p.id !== photo.id) };
          await save(item);
          sent = true;
        } catch (err) {
          const e = toApiError(err);
          if (isPointLocked(e)) {
            // 403 point_locked: the point was reviewed meanwhile, so it takes no more photos. Not retried:
            // the unsent photos are dropped and the user is told once which report it was.
            await remove(item.client_id);
            toastRef.current(T("queueLockedDropped", { n: item.photos.length, code: item.point_code ?? "" }), "info");
            emit({ type: "pointsChanged", projectId: item.project_id });
            return { result: "next", sent };
          }
          if (pausedRef.current) {
            // A preview opened meanwhile: decide nothing now (a probe would carry the preview header).
            await save({ ...item, status: "pending", next_attempt_at: null });
            return { result: "stop", sent };
          }
          if (e.status === 404) {
            // Either the upload slot was purged (retry with a new one) or the point itself is gone.
            let pointGone = false;
            try {
              await api.getPoint(item.project_id, item.point_id!);
            } catch (err2) {
              pointGone = toApiError(err2).status === 404;
            }
            if (pointGone) {
              await remove(item.client_id);
              toastRef.current(T("queuePhotosDropped", { n: item.photos.length, code: item.point_code ?? "" }), "info");
              emit({ type: "pointsChanged", projectId: item.project_id });
              return { result: "next", sent };
            }
            await save({ ...item, status: "pending", error: e.message, last_status: 404, next_attempt_at: Date.now() + 5000 });
            return { result: "next", sent };
          }
          if (isRetryable(e) || e.status === 401) {
            await save(schedule(item, e));
            return { result: e.network ? "stop" : "next", sent };
          }
          await save(fail(item, e));
          return { result: "next", sent };
        }
      }
      await remove(item.client_id);
      emit({ type: "pointsChanged", projectId: item.project_id });
      return { result: "next", sent };
    },
    [save, remove, emit],
  );

  const runSync = useCallback(
    async (force: boolean) => {
      let list: QueuedPoint[];
      try {
        // We hold the sync lock (this tab + Web Lock across tabs): any "syncing" left in storage is stale.
        list = normalise(await queueList());
        setStorageOk(true);
      } catch {
        setStorageOk(false);
        list = [];
      }
      const now = Date.now();
      let sentAny = false;
      for (const item of list) {
        if (pausedRef.current || item.user_id !== userIdRef.current) break; // preview opened / user changed
        if (item.status === "error") continue; // waits for the user
        if (!force && item.next_attempt_at && item.next_attempt_at > now) continue;
        const { result, sent } = await syncItem(item);
        sentAny = sentAny || sent;
        if (result === "stop") break;
      }
      let left: QueuedPoint[] = [];
      try {
        left = await queueList();
        setItems(left);
      } catch {
        /* keep memory state */
      }
      if (sentAny && !left.length) toastRef.current(tRef.current("syncDone"));
    },
    [syncItem, queueList],
  );

  const syncNow = useCallback(
    async (opts: { force?: boolean } = {}) => {
      if (syncLock.current || pausedRef.current || !userIdRef.current) return;
      syncLock.current = true;
      setSyncing(true);
      try {
        // One tab at a time (two tabs syncing the same item would upload photos twice).
        const locks = (navigator as Navigator & { locks?: LockManager }).locks;
        if (locks?.request) {
          await locks.request("pw-queue-sync", { ifAvailable: true }, async (lock) => {
            if (lock) await runSync(Boolean(opts.force));
          });
        } else {
          await runSync(Boolean(opts.force));
        }
      } catch {
        /* never throw out of a background sync */
      } finally {
        syncLock.current = false;
        setSyncing(false);
      }
    },
    [runSync],
  );

  const discard = useCallback((clientId: string) => remove(clientId), [remove]);

  const retry = useCallback(
    async (clientId: string) => {
      const found = items.find((x) => x.client_id === clientId);
      if (found && found.status === "error" && found.last_status === 409 && !found.point_id) {
        // The old client_id cannot be used (another user's point holds it): send it again as a new item.
        const fresh = uuid();
        await save({
          ...found, client_id: fresh, payload: { ...found.payload, client_id: fresh },
          status: "pending", error: null, next_attempt_at: null, attempts: 0, last_status: null,
        });
        await remove(found.client_id);
      } else if (found) await save({ ...found, status: "pending", error: null, next_attempt_at: null, attempts: 0 });
      await syncNow({ force: true });
    },
    [items, save, remove, syncNow],
  );

  const enqueue = useCallback<QueueApi["enqueue"]>(
    async (partial) => {
      if (!userIdRef.current) throw new Error("not signed in");
      const item: QueuedPoint = {
        ...partial,
        user_id: userIdRef.current,
        created_at: partial.created_at ?? new Date().toISOString(),
        status: "pending",
        error: null,
        attempts: 0,
        next_attempt_at: null,
        last_status: null,
      };
      await queuePut(item); // throws → the caller keeps the form and shows the error
      setStorageOk(true);
      setLocal(item);
    },
    [],
  );

  // Retry triggers: back online, focus / visible, and a timer that picks up items whose backoff is over.
  const syncRef = useRef(syncNow);
  syncRef.current = syncNow;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const hasItems = items.length > 0;
  useEffect(() => {
    // A "syncing" item while no sync runs here is stale (killed mid-sync) and therefore due.
    const due = () =>
      itemsRef.current.some(
        (i) =>
          (i.status === "pending" && (!i.next_attempt_at || i.next_attempt_at <= Date.now())) ||
          (i.status === "syncing" && !syncLock.current),
      );
    const run = () => {
      if (navigator.onLine && !pausedRef.current && due()) syncRef.current();
    };
    const onOnline = () => navigator.onLine && syncRef.current({ force: true });
    const onVis = () => document.visibilityState === "visible" && run();
    window.addEventListener("online", onOnline);
    window.addEventListener("focus", run);
    document.addEventListener("visibilitychange", onVis);
    const timer = hasItems ? window.setInterval(run, 15_000) : undefined;
    if (hasItems) run();
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("focus", run);
      document.removeEventListener("visibilitychange", onVis);
      if (timer) window.clearInterval(timer);
    };
  }, [hasItems]);
  // The preview ended (or the user changed): send what is due.
  useEffect(() => {
    if (!paused && userId && itemsRef.current.length && navigator.onLine) syncRef.current({ force: true });
  }, [paused, userId]);

  const queue = useMemo<QueueApi>(
    () => ({ items, syncing, syncNow, discard, retry, enqueue, storageOk, paused }),
    [items, syncing, syncNow, discard, retry, enqueue, storageOk, paused],
  );

  // ================================================================ uploads
  const [jobs, setJobs] = useState<UploadJob[]>([]);
  const filesRef = useRef(new Map<string, { file: File; run: (job: UploadJob, signal: AbortSignal) => Promise<void> }>());
  const runningRef = useRef<{ id: string; abort: () => void } | null>(null);
  const patchJob = useCallback((id: string, change: Partial<UploadJob>) => {
    setJobs((prev) => prev.map((j) => (j.id === id ? { ...j, ...change } : j)));
  }, []);
  const jobsRef = useRef(jobs);
  jobsRef.current = jobs;

  // One file at a time across the whole feature (each library file still sends 3 parts in parallel).
  const pump = useCallback(() => {
    if (runningRef.current) return;
    const next = jobsRef.current.slice().reverse().find((j) => j.stage === "queued");
    if (!next) return;
    const entry = filesRef.current.get(next.id);
    if (!entry) {
      patchJob(next.id, { stage: "error", message: "file missing" });
      return;
    }
    const controller = new AbortController();
    runningRef.current = { id: next.id, abort: () => controller.abort() };
    jobsRef.current = jobsRef.current.map((j) => (j.id === next.id ? { ...j, stage: "uploading" } : j));
    patchJob(next.id, { stage: "uploading", progress: 0 });
    entry
      .run(next, controller.signal)
      .catch((err) => {
        const e = toApiError(err);
        patchJob(next.id, {
          stage: e.aborted ? "cancelled" : "error",
          message: e.aborted ? tRef.current("uploadCancelled") : e.message,
          status: e.status,
        });
      })
      .finally(() => {
        filesRef.current.delete(next.id);
        runningRef.current = null;
        window.setTimeout(() => pumpRef.current(), 0);
      });
  }, [patchJob]);
  const pumpRef = useRef(pump);
  pumpRef.current = pump;

  const addJob = useCallback(
    (job: Omit<UploadJob, "id" | "progress" | "stage">, file: File, run: (job: UploadJob, signal: AbortSignal) => Promise<void>) => {
      const id = uuid();
      const full: UploadJob = { ...job, id, progress: 0, stage: "queued" };
      filesRef.current.set(id, { file, run });
      jobsRef.current = [full, ...jobsRef.current];
      setJobs((prev) => [full, ...prev]);
      window.setTimeout(() => pumpRef.current(), 0);
      return id;
    },
    [],
  );

  const addImport = useCallback<UploadsApi["addImport"]>(
    (projectId, file, opts) =>
      addJob({ projectId, name: file.name, size: file.size, kind: "import" }, file, async (job, signal) => {
        const res = await api.importLayer(projectId, file, {
          crs: opts.crs || undefined,
          split: opts.split,
          signal,
          onProgress: (pct) => patchJob(job.id, { progress: pct, stage: pct >= 100 ? "processing" : "uploading" }),
        });
        patchJob(job.id, {
          stage: "done",
          progress: 100,
          warnings: res.warnings,
          message: tRef.current("importDone", { n: res.layers.length }),
        });
        emit({ type: "layersChanged", projectId });
      }),
    [addJob, patchJob, emit],
  );

  const addLibrary = useCallback<UploadsApi["addLibrary"]>(
    (projectId, file, opts) =>
      addJob({ projectId, name: file.name, size: file.size, kind: "library" }, file, async (job, signal) => {
        const handle = api.uploadLibraryFile(projectId, file, {
          category: opts.category,
          partConcurrency: 3,
          onProgress: (pct) => patchJob(job.id, { progress: pct }),
        });
        const onAbort = () => handle.cancel();
        signal.addEventListener("abort", onAbort, { once: true });
        try {
          const done = await handle.promise;
          patchJob(job.id, { stage: "done", progress: 100, message: `${tRef.current("uploaded")} → ${tRef.current("fileLibrary")}` });
          emit({ type: "fileUploaded", projectId, file: done });
        } finally {
          signal.removeEventListener("abort", onAbort);
        }
      }),
    [addJob, patchJob, emit],
  );

  // Converted archives of raster jobs, kept until the job succeeds or is dismissed, so a failed upload or
  // layer creation can be retried without converting again.
  const rasterResults = useRef(
    new Map<string, { projectId: string; srcName: string; pm: File; info: ConvertInfo; uploaded: ProjectFile | null }>(),
  );

  /** Steps 2–3 of a raster job: upload the .pmtiles (unless done), then create the layer. */
  const finishRaster = useCallback(
    async (jobId: string, signal: AbortSignal) => {
      const T = tRef.current;
      const r = rasterResults.current.get(jobId);
      if (!r) throw new api.ApiError("file missing");
      const aborted = () => new api.ApiError("cancelled", { aborted: true });
      if (signal.aborted) throw aborted();
      if (!r.uploaded) {
        patchJob(jobId, { phase: "uploading", progress: 0, retryable: false, detail: `${r.pm.name} · ${fmtBytes(r.pm.size)} · ${r.info.tile_count} tiles · z${r.info.minzoom}–${r.info.maxzoom}` });
        const handle = api.uploadLibraryFile(r.projectId, r.pm, {
          category: "drone",
          partConcurrency: 3,
          onProgress: (pct) => patchJob(jobId, { progress: pct }),
        });
        const onAbort = () => handle.cancel();
        signal.addEventListener("abort", onAbort, { once: true });
        if (signal.aborted) handle.cancel();
        try {
          r.uploaded = await handle.promise;
        } catch (err) {
          const e = api.toApiError(err);
          if (!e.aborted && !signal.aborted) patchJob(jobId, { retryable: true });
          throw e.aborted || signal.aborted ? aborted() : e;
        } finally {
          signal.removeEventListener("abort", onAbort);
        }
        emit({ type: "fileUploaded", projectId: r.projectId, file: r.uploaded });
      }
      if (signal.aborted) throw aborted();
      // 3) raster layer from the uploaded archive
      patchJob(jobId, { phase: "layer", progress: 100, retryable: false });
      const baseName = r.srcName.replace(/\.[^.]+$/, "") || r.pm.name;
      let res: Awaited<ReturnType<typeof api.layerFromFile>>;
      try {
        res = await api.layerFromFile(r.projectId, r.uploaded.id, { name: baseName });
      } catch (err) {
        const e = api.toApiError(err);
        patchJob(jobId, { retryable: true });
        throw new api.ApiError(`${e.message} — ${T("rasterLayerFailed", { name: r.uploaded.filename })}`, { status: e.status });
      }
      rasterResults.current.delete(jobId);
      patchJob(jobId, {
        stage: "done",
        progress: 100,
        detail: undefined,
        warnings: "warnings" in res && res.warnings.length ? res.warnings : undefined,
        message: T("rasterDone", { n: r.info.tile_count, z0: r.info.minzoom, z1: r.info.maxzoom, s: Math.round(r.info.seconds) }),
      });
      emit({ type: "layersChanged", projectId: r.projectId });
    },
    [patchJob, emit],
  );

  const addRaster = useCallback<UploadsApi["addRaster"]>(
    (projectId, file, opts) =>
      addJob({ projectId, name: file.name, size: file.size, kind: "raster" }, file, async (job, signal) => {
        const aborted = () => new api.ApiError("cancelled", { aborted: true });
        // 1) GeoTIFF → PMTiles in a worker (lazy chunk: geotiff.js + proj4 load only now)
        patchJob(job.id, { phase: "reading", progress: 0, detail: undefined });
        const { convertGeoTiff } = await import("./raster/convertClient");
        if (signal.aborted) throw aborted(); // cancelled while the chunk was loading
        let lastPct = -1;
        let lastPhase = "";
        const conv = convertGeoTiff(file, {
          signal, // also covers an abort that already happened
          onProgress: (phase, fraction, text) => {
            const pct = Math.floor(fraction * 100);
            if (pct === lastPct && phase === lastPhase) {
              patchJob(job.id, { detail: text });
              return;
            }
            lastPct = pct;
            lastPhase = phase;
            patchJob(job.id, { phase, progress: Math.min(99, pct), detail: text });
          },
        });
        let converted: Awaited<typeof conv.promise>;
        try {
          converted = await conv.promise;
        } catch (err) {
          const code = (err as { code?: string })?.code;
          if (code === "cancelled" || signal.aborted) throw aborted();
          patchJob(job.id, { convertFailed: true });
          throw new api.ApiError((err as Error)?.message || String(err));
        }
        if (signal.aborted) throw aborted(); // cancelled right as the conversion finished
        rasterResults.current.set(job.id, { projectId, srcName: file.name, pm: converted.file, info: converted.info, uploaded: null });
        // the original .tif is queued only once the conversion succeeded (a cancelled job uploads nothing)
        if (opts.keepOriginal) addLibrary(projectId, file, { category: "drone" });
        await finishRaster(job.id, signal);
      }),
    [addJob, addLibrary, patchJob, finishRaster],
  );

  /** Retry the upload / layer step of a raster job with the archive converted earlier. */
  const retryRaster = useCallback(
    (id: string) => {
      if (!rasterResults.current.has(id) || runningRef.current?.id === id) return;
      const entry = rasterResults.current.get(id)!;
      filesRef.current.set(id, { file: entry.pm, run: (job, signal) => finishRaster(job.id, signal) });
      const reset: Partial<UploadJob> = { stage: "queued", retryable: false, message: undefined, status: null, progress: 0 };
      jobsRef.current = jobsRef.current.map((j) => (j.id === id ? { ...j, ...reset } : j));
      patchJob(id, reset);
      window.setTimeout(() => pumpRef.current(), 0);
    },
    [finishRaster, patchJob],
  );

  const cancel = useCallback(
    (id: string) => {
      if (runningRef.current?.id === id) {
        runningRef.current.abort();
        return;
      }
      filesRef.current.delete(id);
      patchJob(id, { stage: "cancelled", message: tRef.current("uploadCancelled") });
    },
    [patchJob],
  );
  const dismiss = useCallback((id: string) => {
    if (runningRef.current?.id !== id) rasterResults.current.delete(id); // drop the kept archive
    setJobs((prev) => prev.filter((j) => j.id !== id || j.stage === "uploading" || j.stage === "queued"));
  }, []);

  // Leaving the projects area (provider unmounts) mid-upload: abort the running upload (this also aborts
  // the multipart upload on the server) and drop queued ones, then tell the user on the next visit.
  // Offline POINTS are untouched: they stay in IndexedDB and sync on the next visit.
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(ABORTED_KEY);
      if (raw) {
        sessionStorage.removeItem(ABORTED_KEY);
        const names = JSON.parse(raw) as string[];
        if (names.length) toastRef.current(tRef.current("uploadsAbortedOnLeave", { names: names.join(", ") }), "error");
      }
    } catch {
      /* storage blocked */
    }
    return () => {
      const pending = jobsRef.current.filter((j) => j.stage === "queued" || j.stage === "uploading" || j.stage === "processing");
      if (!pending.length) return;
      runningRef.current?.abort();
      filesRef.current.clear();
      try {
        sessionStorage.setItem(ABORTED_KEY, JSON.stringify(pending.map((j) => j.name)));
      } catch {
        /* storage blocked */
      }
    };
  }, []);

  const active = useMemo(() => jobs.filter((j) => j.stage === "queued" || j.stage === "uploading" || j.stage === "processing"), [jobs]);
  const uploads = useMemo<UploadsApi>(
    () => ({ jobs, active, addImport, addLibrary, addRaster, retry: retryRaster, cancel, dismiss }),
    [jobs, active, addImport, addLibrary, addRaster, retryRaster, cancel, dismiss],
  );

  // ================================================================ leaving the page
  // Only in-memory work counts (a stale "syncing" flag in storage must not arm beforeunload).
  const busy = active.length > 0 || syncing;
  useEffect(() => {
    if (!busy) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
      return "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [busy]);

  const value = useMemo<ProjectsAppValue>(() => ({ queue, uploads, subscribe, busy }), [queue, uploads, subscribe, busy]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

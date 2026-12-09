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
import { backoffMs, isPointLocked, isRetryable, toApiError, type ApiError } from "./projectsApi";
import { queueDelete, queueListFor, queuePut, type PhotoSlotState, type QueuedPoint } from "./offlineStore";
import { authTokenUserId, onAuthUserChange, useAuth } from "../../contexts/AuthContext";
import { isAuthNavigation } from "../../config/axios";
import { clearViewAs, subscribeViewAs, viewAsProjectId } from "./viewAs";
import { createFailureAction, photoFailureAction, probeAction, rekeyOnRetry, rekeyed, restoreAfterStop, runIsCurrent, type QueueRun } from "./queueSync";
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

export type EnqueueInput = Omit<QueuedPoint, "status" | "error" | "attempts" | "created_at" | "next_attempt_at" | "last_status" | "last_code" | "user_id"> & {
  created_at?: string;
};

export interface QueueApi {
  /** All queued items, every project. */
  items: QueuedPoint[];
  syncing: boolean;
  /** Send everything that is due. `force` also sends items still waiting for their backoff. */
  syncNow: (opts?: { force?: boolean }) => Promise<void>;
  discard: (clientId: string) => Promise<void>;
  /** Re-arm an item that stopped with an error (a new client_id only after `client_id_unusable`). */
  retry: (clientId: string) => Promise<void>;
  /**
   * Store an edited copy of a queued item under a new client_id, then delete the old record (review N2): used
   * when sending the edited item answered `client_id_unusable`. Throws (old item untouched) when storing fails.
   */
  rekey: (oldClientId: string, item: EnqueueInput) => Promise<string>;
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
  /** The signed-in user who started it (review N4: names of cancelled uploads are told to that user only). */
  userId?: string | null;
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
  /**
   * Sign-out, step 1 (review N1/N4), while the token is still set: stop the queue run (cancel its requests and wait
   * up to 1.5 s for it to settle; no new run starts) and cancel every upload (aborted on the server too), without
   * telling anyone their names later. Then the caller signs out.
   */
  stopForSignOut: () => Promise<void>;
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
/** Names of uploads cancelled by leaving the projects area, told on the next visit: one key per user (review N4). */
const ABORTED_KEY = "pw-uploads-aborted";
const abortedKey = (userId: string) => `${ABORTED_KEY}:${userId}`;
/** How long sign-out waits for the queue run / the running upload to settle before it goes on. */
const SETTLE_MS = 1500;
const settled = (p: Promise<unknown> | null | undefined, ms = SETTLE_MS) =>
  p ? Promise.race([p.then(() => undefined, () => undefined), new Promise<void>((r) => window.setTimeout(r, ms))]) : Promise.resolve();

// Sign-out / another user (review N6): a View-as preview never outlives the session that opened it.
onAuthUserChange(() => clearViewAs());

const isActiveJob = (j: UploadJob) => j.stage === "queued" || j.stage === "uploading" || j.stage === "processing";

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
  const userId = user?.id != null ? String(user.id) : null;
  const userIdRef = useRef(userId);
  userIdRef.current = userId;
  const queueList = useCallback(async (): Promise<QueuedPoint[]> => {
    const uid = userIdRef.current;
    return uid ? queueListFor(uid) : [];
  }, []);
  // Review R3: no sync while a View-as preview is open (its GETs would carry the preview header and its events
  // would land in the previewed lists); the queue resumes when the preview ends.
  const paused = useSyncExternalStore(subscribeViewAs, () => viewAsProjectId() !== null, () => false);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const [items, setItems] = useState<QueuedPoint[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [storageOk, setStorageOk] = useState(true);
  const syncLock = useRef(false);

  // ---- one run, one user (review N1)
  // Every run is started for one user and one session epoch. The epoch moves on (and the run's AbortController
  // aborts, cancelling its requests) when the provider unmounts, when the signed-in user changes or ends, and at
  // sign-out before the token is removed. After every await the runner checks `isCurrent` (same run, same epoch,
  // requests still carry this user's token, the item is this user's) before it does anything else; a run that is
  // no longer current puts its item back as it was before the run (storage only) and stops silently.
  const epochRef = useRef(0);
  const runRef = useRef<{ run: QueueRun; controller: AbortController; done: Promise<void> } | null>(null);
  /** Set at sign-out: no new run starts until the next session. */
  const haltedRef = useRef(false);
  const isCurrent = useCallback(
    (run: QueueRun, itemUserId?: string | null) =>
      runIsCurrent(run, { epoch: epochRef.current, tokenUserId: authTokenUserId(), signedInUserId: userIdRef.current }, itemUserId),
    [],
  );
  const stopQueueRun = useCallback(() => {
    epochRef.current += 1;
    runRef.current?.controller.abort();
  }, []);

  // A "syncing" status in storage is stale when no sync runs in this tab (tab killed mid-sync, common on
  // iOS): show and treat it as pending. Persisted too, so other screens agree.
  const normalise = (list: QueuedPoint[]) =>
    list.map((i) => (i.status === "syncing" ? { ...i, status: "pending" as const, next_attempt_at: null } : i));

  const refreshQueue = useCallback(async () => {
    const uid = userIdRef.current;
    try {
      const raw = await queueList();
      if (userIdRef.current !== uid) return; // the user changed meanwhile: that list is not theirs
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
    last_code: e.code,
    next_attempt_at: Date.now() + backoffMs(item.attempts, 5000, MAX_BACKOFF),
  });
  const fail = (item: QueuedPoint, e: ApiError, message: string = e.message): QueuedPoint => ({
    ...item,
    status: "error",
    error: message,
    last_status: e.status,
    last_code: e.code,
    next_attempt_at: null,
  });

  /**
   * Send one item within `run`. "stop" = end this run (network down, run no longer current, preview opened);
   * "next" = continue with the next item.
   */
  const syncItem = useCallback(
    async (original: QueuedPoint, run: QueueRun): Promise<{ result: "stop" | "next"; sent: boolean }> => {
      const T = tRef.current;
      const owner = original.user_id ?? null;
      const alive = () => isCurrent(run, owner);
      let sent = false;
      if (!alive()) return { result: "stop", sent };
      let item: QueuedPoint = { ...original, status: "syncing", error: null, attempts: original.attempts + 1 };
      /**
       * The run ended (sign-out, another user, unmount): keep what was already sent (point id, uploaded photos,
       * granted slots), put the status back to what it was before the run, in storage only (never into the list
       * of whoever is signed in now), decide nothing and tell nobody.
       */
      const abandon = async () => {
        await queuePut(restoreAfterStop(item, original)).catch(() => undefined);
        return { result: "stop" as const, sent };
      };
      /** A View-as preview opened meanwhile: decide nothing now (a GET would carry the preview header). */
      const previewOpened = () => viewAsProjectId() !== null;
      const holdForPreview = async () => {
        await save(restoreAfterStop(item, original));
        return { result: "stop" as const, sent };
      };

      await save(item);
      if (!alive()) return abandon();
      if (!item.point_id) {
        let created: Point;
        try {
          created = await api.createPoint(item.project_id, item.payload, { signal: run.signal });
        } catch (err) {
          const e = toApiError(err);
          // A cancelled request is never a server answer; a run that ended decides nothing (queueSync.createFailureAction).
          switch (createFailureAction(e, alive(), isRetryable(e))) {
            case "abandon":
              return abandon();
            case "hold":
              return holdForPreview();
            case "drop":
              // 409 client_id_deleted: the caller's own point with this client_id was deleted on the server.
              await remove(item.client_id);
              if (alive()) toastRef.current(T("queueDroppedDeleted"), "info");
              return { result: "next", sent };
            case "unusable":
              // 409 client_id_unusable: never retried on its own; Retry (or editing it) sends it under a new client_id.
              // last_code stated explicitly: an older server's text-only answer has no code, and Retry re-keys only
              // on this code (review V6).
              await save({ ...fail(item, e, T("queueClientIdUnusable")), last_status: 409, last_code: "client_id_unusable" });
              return { result: alive() ? "next" : "stop", sent };
            case "conflict":
              // 409 point_code_retry or a 409 this version does not know: Retry sends it unchanged (same client_id).
              await save(fail(item, e, T("queueConflictRetry")));
              return { result: alive() ? "next" : "stop", sent };
            case "schedule":
              await save(schedule(item, e));
              return { result: e.network || !alive() ? "stop" : "next", sent };
            default:
              await save(fail(item, e)); // 4xx: needs the user (edit / delete)
          }
          return { result: alive() ? "next" : "stop", sent };
        }
        item = { ...item, point_id: created.id, point_code: created.code };
        sent = true;
        if (!alive()) return abandon(); // keeps the point id: the next run only sends the photos
        await save(item);
        if (!alive()) return abandon();
        // Review R3: an item created while a preview is open must not land in the previewed lists (they reload
        // when the preview ends).
        if (!previewOpened()) emit({ type: "pointSynced", projectId: item.project_id, point: created });
      }
      while (item.photos.length) {
        if (!alive()) return abandon();
        const photo = item.photos[0];
        const persistSlot = (slot: PhotoSlotState | null) => {
          item = { ...item, photos: item.photos.map((p) => (p.id === photo.id ? { ...p, slot } : p)) };
          if (alive()) save(item);
          else queuePut(restoreAfterStop(item, original)).catch(() => undefined);
        };
        try {
          await api.uploadPointPhoto(item.project_id, item.point_id!, photo, { key: photo.id, slot: photo.slot, onSlot: persistSlot, signal: run.signal, stillMine: alive });
        } catch (err) {
          const e = toApiError(err);
          const action = photoFailureAction(e, { alive: alive(), locked: isPointLocked(e), previewOpen: pausedRef.current || previewOpened(), retryable: isRetryable(e) });
          if (action === "abandon") return abandon();
          if (action === "drop-locked") {
            // 403 point_locked: the point was reviewed meanwhile, so it takes no more photos. Not retried:
            // the unsent photos are dropped and the user is told once which report it was.
            await remove(item.client_id);
            if (alive()) {
              toastRef.current(T("queueLockedDropped", { n: item.photos.length, code: item.point_code ?? "" }), "info");
              emit({ type: "pointsChanged", projectId: item.project_id });
            }
            return { result: "next", sent };
          }
          if (action === "hold") return holdForPreview();
          if (action === "probe") {
            // Either the upload slot was purged (retry with a new one) or the point itself is gone. The probe is
            // made by the item's own user in this run; only its answer may drop the item.
            let probe: ApiError | null = null;
            try {
              await api.getPoint(item.project_id, item.point_id!, { signal: run.signal });
            } catch (err2) {
              probe = toApiError(err2);
            }
            const next = probeAction(probe, { alive: alive(), previewOpen: previewOpened() });
            if (next === "abandon") return abandon();
            if (next === "hold") return holdForPreview();
            if (next === "drop") {
              await remove(item.client_id);
              if (alive()) {
                toastRef.current(T("queuePhotosDropped", { n: item.photos.length, code: item.point_code ?? "" }), "info");
                emit({ type: "pointsChanged", projectId: item.project_id });
              }
              return { result: "next", sent };
            }
            await save({ ...item, status: "pending", error: e.message, last_status: 404, last_code: e.code, next_attempt_at: Date.now() + 5000 });
            return { result: alive() ? "next" : "stop", sent };
          }
          if (action === "schedule") {
            await save(schedule(item, e));
            return { result: e.network || !alive() ? "stop" : "next", sent };
          }
          await save(fail(item, e));
          return { result: alive() ? "next" : "stop", sent };
        }
        item = { ...item, photos: item.photos.filter((p) => p.id !== photo.id) };
        sent = true;
        if (!alive()) return abandon();
        await save(item);
      }
      if (!alive()) return abandon();
      await remove(item.client_id);
      if (alive()) emit({ type: "pointsChanged", projectId: item.project_id });
      return { result: "next", sent };
    },
    [save, remove, emit, isCurrent],
  );

  const runSync = useCallback(
    async (force: boolean, run: QueueRun) => {
      let list: QueuedPoint[];
      try {
        // We hold the sync lock (this tab + Web Lock across tabs): any "syncing" left in storage is stale.
        list = normalise(await queueListFor(run.userId));
        if (!isCurrent(run)) return;
        setStorageOk(true);
      } catch {
        if (!isCurrent(run)) return;
        setStorageOk(false);
        list = [];
      }
      const now = Date.now();
      let sentAny = false;
      for (const item of list) {
        // Preview opened / user changed / signed out / the token is not this user's any more.
        if (pausedRef.current || viewAsProjectId() !== null || !isCurrent(run, item.user_id ?? null)) break;
        if (item.status === "error") continue; // waits for the user
        if (!force && item.next_attempt_at && item.next_attempt_at > now) continue;
        const { result, sent } = await syncItem(item, run);
        sentAny = sentAny || sent;
        if (result === "stop") break;
      }
      if (!isCurrent(run)) return; // nothing of an ended run reaches the screen
      let left: QueuedPoint[] = [];
      try {
        left = await queueListFor(run.userId);
        if (!isCurrent(run)) return;
        setItems(left);
      } catch {
        /* keep memory state */
      }
      if (sentAny && !left.length) toastRef.current(tRef.current("syncDone"));
    },
    [syncItem, isCurrent],
  );

  const syncNow = useCallback(
    async (opts: { force?: boolean } = {}) => {
      const uid = userIdRef.current;
      if (syncLock.current || pausedRef.current || haltedRef.current || !uid) return;
      // Review N3 (defence in depth): requests must carry this user's token, else nothing is sent.
      if (authTokenUserId() !== uid) return;
      syncLock.current = true;
      const controller = new AbortController();
      const run: QueueRun = { userId: uid, epoch: epochRef.current, signal: controller.signal };
      let settle: () => void = () => undefined;
      const done = new Promise<void>((resolve) => {
        settle = resolve;
      });
      runRef.current = { run, controller, done };
      setSyncing(true);
      try {
        // One tab at a time (two tabs syncing the same item would upload photos twice).
        const locks = (navigator as Navigator & { locks?: LockManager }).locks;
        if (locks?.request) {
          await locks.request("pw-queue-sync", { ifAvailable: true }, async (lock) => {
            if (lock && isCurrent(run)) await runSync(Boolean(opts.force), run);
          });
        } else {
          await runSync(Boolean(opts.force), run);
        }
      } catch {
        /* never throw out of a background sync */
      } finally {
        if (runRef.current?.run === run) runRef.current = null;
        syncLock.current = false;
        setSyncing(false);
        settle();
      }
    },
    [runSync, isCurrent],
  );

  /** Sign-out step for the queue: end the run now and wait (bounded) for it to settle; start no new one. */
  const stopQueueForSignOut = useCallback(async () => {
    haltedRef.current = true;
    const current = runRef.current;
    stopQueueRun();
    await settled(current?.done);
  }, [stopQueueRun]);

  // The signed-in user changed or ended, or the provider unmounts: the run of the previous user ends at once.
  useEffect(() => {
    // A new session may run again (review V10: only for a signed-in user; with none, nothing runs anyway).
    if (userId) haltedRef.current = false;
    return () => stopQueueRun();
  }, [userId, stopQueueRun]);
  // Any sign-out path the auth context sees (another header's sign-out, another tab signing out or in).
  useEffect(
    () =>
      onAuthUserChange((next) => {
        // Signed out: no new run until the next session. Another user signed in: the effect above has already
        // let the new session run (child effects run before the auth context's), so leave it alone (review V10).
        if (next === null) haltedRef.current = true;
        stopQueueRun();
      }),
    [stopQueueRun],
  );

  const discard = useCallback((clientId: string) => remove(clientId), [remove]);

  const retry = useCallback(
    async (clientId: string) => {
      const found = items.find((x) => x.client_id === clientId);
      if (found && rekeyOnRetry(found)) {
        // Review N5: only after `client_id_unusable` (another user's point holds it): the same stored item is sent
        // again under a new client_id; the old record is deleted only once the new one is stored.
        const fresh = rekeyed(found, uuid());
        try {
          await queuePut(fresh);
        } catch {
          setStorageOk(false); // the old item stays as it is
          return;
        }
        setLocal(fresh);
        await remove(found.client_id);
      } else if (found) await save({ ...found, status: "pending", error: null, next_attempt_at: null, attempts: 0 });
      await syncNow({ force: true });
    },
    [items, save, remove, syncNow],
  );

  const rekey = useCallback<QueueApi["rekey"]>(
    async (oldClientId, partial) => {
      const uid = userIdRef.current;
      if (!uid) throw new Error("not signed in");
      const freshId = uuid();
      const item: QueuedPoint = {
        ...partial,
        client_id: freshId,
        payload: { ...partial.payload, client_id: freshId },
        user_id: uid,
        created_at: partial.created_at ?? new Date().toISOString(),
        status: "pending",
        error: null,
        attempts: 0,
        next_attempt_at: null,
        last_status: null,
        last_code: null,
      };
      await queuePut(item); // throws → the old item is untouched and the caller shows the error
      setStorageOk(true);
      setLocal(item);
      await remove(oldClientId);
      return freshId;
    },
    [remove],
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
        last_code: null,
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
    () => ({ items, syncing, syncNow, discard, retry, rekey, enqueue, storageOk, paused }),
    [items, syncing, syncNow, discard, retry, rekey, enqueue, storageOk, paused],
  );

  // ================================================================ uploads
  const [jobs, setJobs] = useState<UploadJob[]>([]);
  const filesRef = useRef(new Map<string, { file: File; run: (job: UploadJob, signal: AbortSignal) => Promise<void> }>());
  const runningRef = useRef<{ id: string; abort: () => void; done: Promise<void> } | null>(null);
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
    let settle: () => void = () => undefined;
    const done = new Promise<void>((resolve) => {
      settle = resolve;
    });
    runningRef.current = { id: next.id, abort: () => controller.abort(), done };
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
        settle();
        window.setTimeout(() => pumpRef.current(), 0);
      });
  }, [patchJob]);
  const pumpRef = useRef(pump);
  pumpRef.current = pump;

  const addJob = useCallback(
    (job: Omit<UploadJob, "id" | "progress" | "stage">, file: File, run: (job: UploadJob, signal: AbortSignal) => Promise<void>) => {
      const id = uuid();
      const full: UploadJob = { ...job, id, userId: userIdRef.current, progress: 0, stage: "queued" };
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

  /**
   * Abort the running upload (this also aborts the multipart upload on the server) and drop the queued ones.
   * Returns the jobs that were still active.
   */
  const abortAllUploads = useCallback((): UploadJob[] => {
    const pending = jobsRef.current.filter(isActiveJob);
    if (!pending.length) return pending;
    const message = tRef.current("uploadCancelled");
    filesRef.current.clear();
    runningRef.current?.abort();
    const ids = new Set(pending.map((j) => j.id));
    jobsRef.current = jobsRef.current.map((j) => (ids.has(j.id) ? { ...j, stage: "cancelled", message } : j));
    setJobs((prev) => prev.map((j) => (ids.has(j.id) ? { ...j, stage: "cancelled", message } : j)));
    return pending;
  }, []);

  /** Sign-out step for the uploads: cancel everything while the token is still set; nobody is told the names later. */
  const stopUploadsForSignOut = useCallback(async () => {
    const running = runningRef.current;
    abortAllUploads();
    rasterResults.current.clear();
    await settled(running?.done);
    const uid = userIdRef.current;
    try {
      if (uid) sessionStorage.removeItem(abortedKey(uid));
    } catch {
      /* storage blocked */
    }
  }, [abortAllUploads]);

  // Leaving the projects area (provider unmounts) or the session ending mid-upload: abort what runs and drop what
  // is queued, then tell the user who started them on their next visit (review N4: one key per user, and only the
  // signed-in user's key is ever read). Offline POINTS are untouched: they stay in IndexedDB and sync later.
  useEffect(() => {
    try {
      sessionStorage.removeItem(ABORTED_KEY); // the old key without a user: never shown to anyone
      if (userId) {
        const raw = sessionStorage.getItem(abortedKey(userId));
        if (raw) {
          sessionStorage.removeItem(abortedKey(userId));
          const names = JSON.parse(raw) as string[];
          if (Array.isArray(names) && names.length) toastRef.current(tRef.current("uploadsAbortedOnLeave", { names: names.join(", ") }), "error");
        }
      }
    } catch {
      /* storage blocked */
    }
    return () => {
      const pending = abortAllUploads();
      const byUser = new Map<string, string[]>();
      pending.forEach((j) => {
        if (j.userId) byUser.set(j.userId, [...(byUser.get(j.userId) ?? []), j.name]);
      });
      byUser.forEach((names, uid) => {
        try {
          const before = JSON.parse(sessionStorage.getItem(abortedKey(uid)) ?? "[]") as unknown;
          const all = [...(Array.isArray(before) ? (before as string[]) : []), ...names];
          sessionStorage.setItem(abortedKey(uid), JSON.stringify(all));
        } catch {
          /* storage blocked */
        }
      });
    };
  }, [userId, abortAllUploads]);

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
      // The session ended or changed (401, another tab): the page is being replaced on purpose, ask nothing.
      if (isAuthNavigation()) return undefined;
      e.preventDefault();
      e.returnValue = "";
      return "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [busy]);

  // Sign-out, step 1 (useSignOut), while the token is still set: queue first, then the uploads.
  const stopForSignOut = useCallback(async () => {
    await stopQueueForSignOut();
    await stopUploadsForSignOut();
  }, [stopQueueForSignOut, stopUploadsForSignOut]);

  const value = useMemo<ProjectsAppValue>(
    () => ({ queue, uploads, subscribe, busy, stopForSignOut }),
    [queue, uploads, subscribe, busy, stopForSignOut],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

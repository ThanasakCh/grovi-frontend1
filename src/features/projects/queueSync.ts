/**
 * Pure decisions of the offline queue runner (appState.tsx) and of the forms that send a queued item again.
 * No app imports (only types), so queueSync.test.ts can load it.
 */
import type { QueuedPoint } from "./offlineStore";

// ------------------------------------------------------------------ 409 on creating a point (review N5)

/**
 * What a 409 on POST /points means for the item:
 *  - "deleted":  `client_id_deleted` — the caller's own point with this client_id was deleted on the server;
 *                nothing is left to send, the queued item is dropped (the only 409 that drops anything).
 *  - "unusable": `client_id_unusable` — the client_id belongs to someone else's point; the item stops with an
 *                error and Retry (or editing it) sends it again under a new client_id.
 *  - "retry":    `point_code_retry` (the server could not allocate a code; transient) and any 409 this version
 *                does not know: the item stops with an error and Retry sends it unchanged (same client_id).
 *                Never dropped, never re-keyed.
 *  - "view_as":  `view_as_read_only` — sent during a View-as preview: the item stays pending, the run stops.
 * Null: not a 409.
 */
export type CreateConflict = "deleted" | "unusable" | "retry" | "view_as";

export interface ConflictLike {
  status: number | null;
  code: string | null;
  message: string;
}

// A server without codes (before set B round 3) is recognised by its two messages only.
const OLD_DELETED = /\(client_id เดิม\) ถูกลบไปแล้ว/;
const OLD_UNUSABLE = /\(client_id\) ใช้ไม่ได้|This client_id cannot be used/;

export function classifyCreateConflict(e: ConflictLike): CreateConflict | null {
  if (e.status !== 409) return null;
  switch (e.code) {
    case "client_id_deleted":
      return "deleted";
    case "client_id_unusable":
      return "unusable";
    case "view_as_read_only":
      return "view_as";
    case "point_code_retry":
      return "retry";
    default:
      break;
  }
  if (e.code) return "retry"; // a code this version does not know
  if (OLD_DELETED.test(e.message)) return "deleted";
  if (OLD_UNUSABLE.test(e.message)) return "unusable";
  return "retry";
}

/** Retry of an item that stopped with an error: send it under a new client_id only after `client_id_unusable`. */
export function rekeyOnRetry(item: Pick<QueuedPoint, "status" | "point_id" | "last_status" | "last_code">): boolean {
  return item.status === "error" && !item.point_id && item.last_status === 409 && item.last_code === "client_id_unusable";
}

/**
 * The same stored item under a new client_id (photos, payload and created_at kept), ready to send again.
 * Used by Retry and by the forms; the old record is deleted only after this one is stored.
 */
export function rekeyed(item: QueuedPoint, freshId: string, payload: QueuedPoint["payload"] = item.payload): QueuedPoint {
  return {
    ...item,
    client_id: freshId,
    payload: { ...payload, client_id: freshId },
    status: "pending",
    error: null,
    next_attempt_at: null,
    attempts: 0,
    last_status: null,
    last_code: null,
  };
}

// ------------------------------------------------------------------ one sync run, one user (review N1)

/** One run of the queue runner, started for one signed-in user. */
export interface QueueRun {
  readonly userId: string;
  /** The session epoch when the run started; every sign-out, user change or unmount moves the epoch on. */
  readonly epoch: number;
  /** Aborted when the run must end (also cancels its requests). */
  readonly signal: AbortSignal;
}

export interface RunContext {
  /** The provider's current session epoch. */
  epoch: number;
  /** User id of the token API requests carry right now (null: no token). */
  tokenUserId: string | null;
  /** The signed-in user as the provider last saw it. */
  signedInUserId: string | null;
}

/**
 * May this run go on (send a request, or act on an answer)? Only while it was not aborted, no sign-out / user
 * change / unmount happened since it started, requests still carry the token of the run's user, and the item
 * (when given) belongs to that user. Checked after every await of the runner, before anything else.
 */
export function runIsCurrent(run: QueueRun, ctx: RunContext, itemUserId?: string | null): boolean {
  if (run.signal.aborted) return false;
  if (ctx.epoch !== run.epoch) return false;
  if (!run.userId || ctx.tokenUserId !== run.userId || ctx.signedInUserId !== run.userId) return false;
  if (itemUserId !== undefined && itemUserId !== run.userId) return false;
  return true;
}

/**
 * The item as it is left when its run ends early (sign-out, another user, unmount): what was already sent stays
 * (point id and code, photos already uploaded, granted slots), the status is what it was before the run (never
 * "error"; a stale "syncing" reads as pending).
 */
export function restoreAfterStop(progressed: QueuedPoint, before: QueuedPoint): QueuedPoint {
  return {
    ...progressed,
    status: before.status === "syncing" ? "pending" : before.status,
    error: before.error,
    attempts: before.attempts,
    next_attempt_at: before.next_attempt_at ?? null,
    last_status: before.last_status ?? null,
    last_code: before.last_code ?? null,
  };
}

// ------------------------------------------------------------------ what the runner does with a failure (V13)

/** The parts of an API error the runner decides on (ApiError has them all). */
export interface FailureLike extends ConflictLike {
  aborted: boolean;
  network: boolean;
}

/**
 * Creating the point failed. `alive`: the run is still current; `retryable`: projectsApi.isRetryable(e).
 *  - "abandon":   cancelled request or the run ended: write the item back as before the run, decide nothing;
 *  - "hold":      a View-as preview answered (409 view_as_read_only): keep it pending, stop the run;
 *  - "drop":      409 client_id_deleted, the ONLY answer that drops a queued item here;
 *  - "unusable":  409 client_id_unusable: error, Retry re-keys it;
 *  - "conflict":  any other 409: error, Retry sends it unchanged;
 *  - "schedule":  network / timeout / 5xx / 429 / 401: try again later;
 *  - "fail":      another 4xx: error, needs the user.
 */
export type CreateFailureAction = "abandon" | "hold" | "drop" | "unusable" | "conflict" | "schedule" | "fail";
export function createFailureAction(e: FailureLike, alive: boolean, retryable: boolean): CreateFailureAction {
  if (e.aborted || !alive) return "abandon";
  switch (classifyCreateConflict(e)) {
    case "view_as":
      return "hold";
    case "deleted":
      return "drop";
    case "unusable":
      return "unusable";
    case "retry":
      return "conflict";
    default:
      break;
  }
  if (retryable || e.status === 401) return "schedule";
  return "fail";
}

/**
 * A photo of an item with a point id failed. `locked`: 403 point_locked; `previewOpen`: a View-as preview is open.
 *  - "abandon" (cancelled / run ended), "drop-locked" (the point takes no more photos), "hold" (preview),
 *  - "probe" (404: ask whether the point itself is gone before anything is dropped), "schedule", "fail".
 */
export type PhotoFailureAction = "abandon" | "drop-locked" | "hold" | "probe" | "schedule" | "fail";
export function photoFailureAction(
  e: FailureLike,
  s: { alive: boolean; locked: boolean; previewOpen: boolean; retryable: boolean },
): PhotoFailureAction {
  if (e.aborted || !s.alive) return "abandon";
  if (s.locked) return "drop-locked";
  if (s.previewOpen) return "hold";
  if (e.status === 404) return "probe";
  if (s.retryable || e.status === 401) return "schedule";
  return "fail";
}

/**
 * The answer of the GET probe after a photo 404 (null: the point was found). Only a real 404 from the item's own
 * user in a current run drops the item; a cancelled probe or a run that ended decides nothing ("abandon").
 */
export type ProbeAction = "abandon" | "hold" | "drop" | "later";
export function probeAction(probe: Pick<FailureLike, "aborted" | "status"> | null, s: { alive: boolean; previewOpen: boolean }): ProbeAction {
  if ((probe && probe.aborted) || !s.alive) return "abandon";
  if (s.previewOpen) return "hold";
  if (probe?.status === 404) return "drop";
  return "later";
}

// ------------------------------------------------------------------ ordered storage writes (review V5)

/**
 * Runs the writes for one key strictly one after another, in the order they were asked for, whatever each one
 * awaits first (photo bytes are converted before the IndexedDB transaction opens). A failed write does not stop
 * the next one; its own caller still sees the failure. Different keys do not wait for each other.
 */
export function createKeyedSerializer() {
  const tails = new Map<string, Promise<unknown>>();
  return function serial<T>(key: string, work: () => Promise<T>): Promise<T> {
    const before = tails.get(key) ?? Promise.resolve();
    const result = before.then(work, work);
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    tails.set(key, tail);
    void tail.then(() => {
      if (tails.get(key) === tail) tails.delete(key);
    });
    return result;
  };
}

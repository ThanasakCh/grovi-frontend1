// Tiny promise wrapper over IndexedDB for the offline point queue + form drafts (no dependency).
import type { CreatePointPayload } from "./types";
import { createKeyedSerializer } from "./queueSync";

// The queue DB keeps schema version 1 on purpose: bumping it would block (onblocked) while any
// older tab still holds a v1 connection, and the queue must never hang. Drafts get their own DB.
const DB_NAME = "grovi-projects-offline";
const STORE = "queue";
const VERSION = 1;
const DRAFT_DB = "grovi-projects-drafts";
const DRAFTS = "drafts";
const OPEN_TIMEOUT_MS = 5000;

/** A photo upload slot that was already granted by the server (reused on retry until it expires). */
export interface PhotoSlotState {
  point_id: string;
  photo_id: string;
  upload_url: string;
  headers: Record<string, string>;
  /** epoch ms */
  expires_at: number;
  /** The PUT succeeded; only `complete` is left. */
  put_done: boolean;
}

export interface QueuedPhoto {
  id: string;
  blob: Blob;
  width: number;
  height: number;
  exif_lat: number | null;
  exif_lng: number | null;
  exif_captured_at: string | null;
  caption: string | null;
  slot?: PhotoSlotState | null;
}

export type QueueStatus = "pending" | "syncing" | "error";

export interface QueuedPoint {
  /** = payload.client_id, the idempotency key. */
  client_id: string;
  project_id: string;
  payload: CreatePointPayload;
  /** Set once the server has accepted the point; then only photos remain. */
  point_id: string | null;
  point_code: string | null;
  photos: QueuedPhoto[];
  created_at: string;
  /** pending = will be sent automatically; error = needs the user (edit / delete). */
  status: QueueStatus;
  error: string | null;
  attempts: number;
  /** epoch ms; automatic retries wait until then (exponential backoff). */
  next_attempt_at?: number | null;
  /** HTTP status of the last failure, if any. */
  last_status?: number | null;
  /** The server's machine code of the last failure (e.g. "client_id_unusable"), if any. */
  last_code?: string | null;
  /**
   * The signed-in user who created the item. Only that user sees, edits or sends it; another user's items stay
   * stored (their owner may sign in again) but are never listed for, or sent with the token of, someone else.
   */
  user_id?: string | null;
}

const dbPromises = new Map<string, Promise<IDBDatabase>>();

/** Open (and cache) a database; never hangs: a blocked / stuck open rejects after OPEN_TIMEOUT_MS. */
function openNamed(name: string, version: number, upgrade: (db: IDBDatabase) => void): Promise<IDBDatabase> {
  const cached = dbPromises.get(name);
  if (cached) return cached;
  const p = new Promise<IDBDatabase>((resolve, reject) => {
    const fail = (err: unknown) => {
      dbPromises.delete(name);
      reject(err instanceof Error ? err : new Error(String(err)));
    };
    if (typeof indexedDB === "undefined") {
      fail(new Error("IndexedDB unavailable"));
      return;
    }
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      fail(new Error("IndexedDB open timed out"));
    }, OPEN_TIMEOUT_MS);
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(name, version);
    } catch (err) {
      settled = true;
      window.clearTimeout(timer);
      fail(err);
      return;
    }
    req.onupgradeneeded = () => upgrade(req.result);
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromises.delete(name);
      };
      if (settled) {
        db.close(); // timed out already; the next call reopens
        return;
      }
      settled = true;
      window.clearTimeout(timer);
      resolve(db);
    };
    req.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      fail(req.error ?? new Error("IndexedDB open failed"));
    };
  });
  dbPromises.set(name, p);
  return p;
}

const openDb = (store: string) =>
  store === DRAFTS
    ? openNamed(DRAFT_DB, 1, (db) => {
        if (!db.objectStoreNames.contains(DRAFTS)) db.createObjectStore(DRAFTS, { keyPath: "key" });
      })
    : openNamed(DB_NAME, VERSION, (db) => {
        if (!db.objectStoreNames.contains(STORE)) {
          const s = db.createObjectStore(STORE, { keyPath: "client_id" });
          s.createIndex("project_id", "project_id", { unique: false });
        }
      });

function tx<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return openDb(store).then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        try {
          const transaction = db.transaction(store, mode);
          const s = transaction.objectStore(store);
          const req = run(s);
          let result: T | undefined;
          if (req) req.onsuccess = () => (result = req.result);
          transaction.oncomplete = () => resolve(result);
          transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB error"));
          transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB aborted"));
        } catch (err) {
          // InvalidStateError (connection closing), QuotaExceeded thrown synchronously, …
          dbPromises.delete(store === DRAFTS ? DRAFT_DB : DB_NAME);
          reject(err instanceof Error ? err : new Error("IndexedDB error"));
        }
      }),
  );
}

// WebKit (Safari private mode, some iOS versions) rejects Blob values in IndexedDB. Photos are stored as
// { buffer: ArrayBuffer, type } and turned back into Blobs on read. Older records that hold a Blob still
// read fine (backward compatible; the DB schema version is unchanged).
interface StoredBytes {
  buffer: ArrayBuffer;
  type: string;
}
type StoredPhoto = Omit<QueuedPhoto, "blob"> & { blob?: Blob; bytes?: StoredBytes };

async function photoToStored(p: QueuedPhoto): Promise<StoredPhoto> {
  const { blob, ...rest } = p;
  if (!(blob instanceof Blob)) return { ...rest, blob };
  return { ...rest, bytes: { buffer: await blob.arrayBuffer(), type: blob.type || "image/jpeg" } };
}

function photoFromStored(p: StoredPhoto): QueuedPhoto {
  const { bytes, blob, ...rest } = p;
  return { ...rest, blob: blob instanceof Blob ? blob : new Blob(bytes ? [bytes.buffer] : [], { type: bytes?.type || "image/jpeg" }) };
}

const toStoredItem = async (item: QueuedPoint) => ({ ...item, photos: await Promise.all(item.photos.map(photoToStored)) });
const fromStoredItem = (item: QueuedPoint): QueuedPoint => ({ ...item, photos: (item.photos as unknown as StoredPhoto[]).map(photoFromStored) });

export async function queueList(projectId?: string): Promise<QueuedPoint[]> {
  const all = (await tx<QueuedPoint[]>(STORE, "readonly", (s) => s.getAll())) ?? [];
  return all
    .filter((q) => !projectId || q.project_id === projectId)
    .map(fromStoredItem)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

/**
 * The queue of one user (see `QueuedPoint.user_id`). Items stored before items were tied to a user (no user_id)
 * are bound to the user who is signed in the first time this code runs, and stored that way.
 */
export async function queueListFor(userId: string): Promise<QueuedPoint[]> {
  const all = await queueList();
  const legacy = all.filter((q) => !q.user_id);
  for (const q of legacy) {
    q.user_id = userId;
    await queuePut(q).catch(() => undefined);
  }
  return all.filter((q) => q.user_id === userId);
}

// Review V5: the writes of one item land in the order they were made. A put first converts the photo bytes and
// only then opens its transaction, so without this a slow earlier put could land after a later put or after the
// delete and bring back an item (or a photo already uploaded).
const serialWrite = createKeyedSerializer();
export function queuePut(item: QueuedPoint): Promise<void> {
  return serialWrite(item.client_id, async () => {
    const stored = await toStoredItem(item);
    await tx(STORE, "readwrite", (s) => s.put(stored));
  });
}
export const queueDelete = (clientId: string) =>
  serialWrite(clientId, () => tx(STORE, "readwrite", (s) => s.delete(clientId)).then(() => undefined));
export const queueGet = (clientId: string) =>
  tx<QueuedPoint>(STORE, "readonly", (s) => s.get(clientId)).then((r) => (r ? fromStoredItem(r) : r));

// ------------------------------------------------------------------ drafts (unsaved point forms)

export interface DraftRecord<T = unknown> {
  key: string;
  saved_at: string;
  state: T;
  photos: QueuedPhoto[];
}

const LS_DRAFT = (key: string) => `pw-draft:${key}`;

/** Saves to IndexedDB (with photos); falls back to localStorage (text only) when IDB is unavailable. */
export async function draftPut<T>(rec: DraftRecord<T>): Promise<void> {
  try {
    const stored = { ...rec, photos: await Promise.all(rec.photos.map(photoToStored)) };
    await tx(DRAFTS, "readwrite", (s) => s.put(stored));
    try {
      localStorage.removeItem(LS_DRAFT(rec.key));
    } catch {
      /* ignore */
    }
  } catch {
    try {
      localStorage.setItem(LS_DRAFT(rec.key), JSON.stringify({ ...rec, photos: [] }));
    } catch {
      /* storage full / blocked: nothing else to do */
    }
  }
}

export async function draftGet<T>(key: string): Promise<DraftRecord<T> | null> {
  try {
    const rec = await tx<DraftRecord<T>>(DRAFTS, "readonly", (s) => s.get(key));
    if (rec) return { ...rec, photos: ((rec.photos ?? []) as unknown as StoredPhoto[]).map(photoFromStored) };
  } catch {
    /* fall through to localStorage */
  }
  try {
    const raw = localStorage.getItem(LS_DRAFT(key));
    return raw ? (JSON.parse(raw) as DraftRecord<T>) : null;
  } catch {
    return null;
  }
}

/** Draft keys of one user: `<user id>|<form key>`, so a draft is never offered to another user. */
export const userDraftKey = (userId: string, key: string) => `${userId}|${key}`;

/**
 * The user's draft for a form key. A draft saved before drafts were tied to a user (stored under the bare form
 * key) is bound to the user who is signed in the first time this code runs: moved to their key.
 */
export async function draftGetFor<T>(userId: string, key: string): Promise<DraftRecord<T> | null> {
  const own = await draftGet<T>(userDraftKey(userId, key));
  if (own) return own;
  const legacy = await draftGet<T>(key);
  if (!legacy) return null;
  const moved = { ...legacy, key: userDraftKey(userId, key) };
  await draftPut(moved);
  await draftDelete(key);
  return moved;
}

export async function draftDelete(key: string): Promise<void> {
  try {
    localStorage.removeItem(LS_DRAFT(key));
  } catch {
    /* ignore */
  }
  try {
    await tx(DRAFTS, "readwrite", (s) => s.delete(key));
  } catch {
    /* ignore */
  }
}

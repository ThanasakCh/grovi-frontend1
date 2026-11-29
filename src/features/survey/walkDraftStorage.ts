import type { WalkDraft } from "./walkCapture";

const STORE = "walk-drafts";
let database: Promise<IDBDatabase> | undefined;

function openDatabase() {
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("grovi-survey-capture", 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Walk draft storage is blocked"));
    });
    database.catch(() => { database = undefined; });
  }
  return database;
}

async function access<T>(key: string, write?: (store: IDBObjectStore) => IDBRequest) {
  const db = await openDatabase();
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(STORE, write ? "readwrite" : "readonly");
    const store = transaction.objectStore(STORE);
    const request = write ? write(store) : store.get(key);
    transaction.oncomplete = () => resolve(request.result as T);
    transaction.onabort = () => reject(transaction.error ?? request.error ?? new Error("Walk draft transaction aborted"));
  });
}

export const readWalkDraft = (key: string) => access<WalkDraft | undefined>(key);
export const writeWalkDraft = (key: string, draft: WalkDraft) => access(key, (store) => store.put(draft, key));
export const clearWalkDraft = (key: string) => access(key, (store) => store.delete(key));

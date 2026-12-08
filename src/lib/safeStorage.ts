// Web storage that never throws. A full or blocked storage (QuotaExceededError on write, SecurityError on
// access, storage absent in some private modes and embedded browsers) must not stop the app: a value that
// cannot be written is kept in memory instead, so the choice (or the sign-in token) lasts for this visit
// and is gone after a reload. Reads return the in-memory value first, then what storage holds.
// Keys and values are exactly what the callers stored before; only failures are handled here.

type Kind = "local" | "session";

/** Values that could not be written (null: a removal that could not be done). */
const memory = new Map<string, string | null>();

function area(kind: Kind): Storage | null {
  try {
    const s = kind === "local" ? window.localStorage : window.sessionStorage;
    return s ?? null;
  } catch {
    return null; // access itself refused (SecurityError)
  }
}

export function readStorage(key: string, kind: Kind = "local"): string | null {
  const k = `${kind}:${key}`;
  if (memory.has(k)) return memory.get(k) ?? null;
  try {
    return area(kind)?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

/** Store `value`; returns false when it could only be kept in memory (lost on reload). */
export function writeStorage(key: string, value: string, kind: Kind = "local"): boolean {
  const k = `${kind}:${key}`;
  try {
    const s = area(kind);
    if (!s) throw new Error("no storage");
    s.setItem(key, value);
    memory.delete(k);
    return true;
  } catch {
    memory.set(k, value);
    return false;
  }
}

export function removeStorage(key: string, kind: Kind = "local"): void {
  const k = `${kind}:${key}`;
  try {
    const s = area(kind);
    if (!s) throw new Error("no storage");
    s.removeItem(key);
    memory.delete(k);
  } catch {
    memory.set(k, null);
  }
}

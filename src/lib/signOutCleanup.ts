// What a session leaves behind in web storage when it ends (sign-out, or another user signs in on this device).
//
// Removed: per-user / per-project view state that tells the next person of a shared device which projects and
// layers the previous user worked on (layers taken off the map per project, the Points tab kind per project, the
// admin Users page project choice, collapsed layer groups by name).
// Kept on purpose:
//  - the offline point queue and unsaved point-form drafts (IndexedDB "grovi-projects-offline" / "-drafts" and the
//    "pw-draft:" fallback): unsent field work. Items are tied to their user and only that user sees or sends them.
//  - the "uploads cancelled" notice of each user ("pw-uploads-aborted:<user>"), shown to that user only.
//  - device settings without project data: language, basemap, 3D view, map detail.

/** localStorage keys (exact) and key prefixes cleared when a session ends. */
export const SIGN_OUT_LOCAL_KEYS = ["grovi.admin.usersProject"] as const;
export const SIGN_OUT_LOCAL_PREFIXES = ["pw-map-removed:", "pw-layer-groups:"] as const;
/** sessionStorage key prefixes cleared when a session ends. */
export const SIGN_OUT_SESSION_PREFIXES = ["grovi:points-kind:"] as const;

type KeyStore = Pick<Storage, "length" | "key" | "removeItem">;

function removeMatching(store: KeyStore | null | undefined, exact: readonly string[], prefixes: readonly string[]) {
  if (!store) return;
  const doomed: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (k !== null && (exact.includes(k) || prefixes.some((p) => k.startsWith(p)))) doomed.push(k);
  }
  doomed.forEach((k) => store.removeItem(k));
}

/** Remove the signed-out user's view state (see above). Never throws: blocked storage just keeps it. */
export function clearSignedOutViewState(
  local: KeyStore | null | undefined = safeArea("local"),
  session: KeyStore | null | undefined = safeArea("session"),
): void {
  try {
    removeMatching(local, SIGN_OUT_LOCAL_KEYS, SIGN_OUT_LOCAL_PREFIXES);
  } catch {
    /* storage blocked */
  }
  try {
    removeMatching(session, [], SIGN_OUT_SESSION_PREFIXES);
  } catch {
    /* storage blocked */
  }
}

function safeArea(kind: "local" | "session"): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    return kind === "local" ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

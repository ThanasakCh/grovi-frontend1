// What a session leaves behind in web storage when it ends (an explicit sign-out, or another user signs in on this
// device; a session that merely expired keeps it for the same user: see LAST_SESSION_USER_KEY below).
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

/**
 * The user whose session ended without an explicit sign-out (the ~3 h session end, or a sign-out in another tab),
 * kept until the next sign-in on this device. The view state stays meanwhile: the same user signing in again gets
 * hidden layers and collapsed groups back; anyone else signing in clears them first (review FE-1).
 */
export const LAST_SESSION_USER_KEY = "grovi.lastSubject";

type ValueStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Record the user of a session that just ended (no-op for an unknown user). Never throws. */
export function rememberEndedSessionUser(
  userId: string | null | undefined,
  local: ValueStore | null | undefined = safeArea("local"),
): void {
  if (!userId || !local) return;
  try {
    local.setItem(LAST_SESSION_USER_KEY, userId);
  } catch {
    /* storage blocked */
  }
}

/**
 * Call on every successful sign-in, before the new user's pages read their view state: when the session that
 * ended before it belonged to another user, that user's view state is removed now. The mark is used once.
 */
export function clearViewStateIfUserChanged(
  userId: string | null | undefined,
  local: (ValueStore & KeyStore) | null | undefined = safeArea("local"),
  session: KeyStore | null | undefined = safeArea("session"),
): void {
  if (!local) return;
  let previous: string | null = null;
  try {
    previous = local.getItem(LAST_SESSION_USER_KEY);
    local.removeItem(LAST_SESSION_USER_KEY);
  } catch {
    return;
  }
  // An unknown new user counts as another user: clearing is the safe side.
  if (previous !== null && previous !== userId) clearSignedOutViewState(local, session);
}

function safeArea(kind: "local" | "session"): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    return kind === "local" ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

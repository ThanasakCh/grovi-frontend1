import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  ReactNode,
} from "react";
import axios, { markAuthNavigation } from "../config/axios";
import { DEV_MODE, MOCK_USER, MOCK_TOKEN } from "../config/devConfig";
import { readStorage, removeStorage, writeStorage } from "../lib/safeStorage";
import { jwtSubject } from "../lib/jwt";
import { errorSummary } from "../lib/errorSummary";
import {
  clearSignedOutViewState,
  clearViewStateIfUserChanged,
  rememberEndedSessionUser,
} from "../lib/signOutCleanup";
import { withOneBusyRetry } from "../lib/busyRetry";

// ------------------------------------------------------------------ signed-in user hooks (generic)

/** Called with the new user id (null: signed out) and the previous one when a signed-in user's session ends or switches. */
export type AuthUserChangeListener = (next: string | null, prev: string | null) => void;
const userChangeListeners = new Set<AuthUserChangeListener>();

/**
 * Run `fn` whenever the session of a signed-in user ends or switches to another user, from any path (any
 * header's sign-out, the 401 path, a session that ended or changed in another tab). Features register their
 * per-user resets here without the auth context knowing them. Returns the unregister function.
 */
export function onAuthUserChange(fn: AuthUserChangeListener): () => void {
  userChangeListeners.add(fn);
  return () => {
    userChangeListeners.delete(fn);
  };
}

function notifyUserChange(next: string | null, prev: string | null) {
  // Another user now: the previous user's per-project view state goes (unsent offline work stays: see the module).
  // Signed out (next === null): the view state stays until someone else signs in on this device, so the same user
  // signing in again after the ~3 h session end keeps hidden layers and collapsed groups (review FE-1). An explicit
  // sign-out clears it in `logout` itself.
  if (next !== null && next !== prev) clearSignedOutViewState();
  else if (next === null) rememberEndedSessionUser(prev);
  userChangeListeners.forEach((fn) => {
    try {
      fn(next, prev);
    } catch (err) {
      console.error("auth user-change listener failed:", errorSummary(err));
    }
  });
}

let warnedNoSubject = false;
/**
 * The user id of the token that API requests are sent with right now (the `sub` claim of the axios default
 * `Authorization` header, not verified), or null when no token is set. Work that acts for one user (the offline
 * queue) compares this with that user before every request.
 */
export function authTokenUserId(): string | null {
  const header = axios.defaults.headers.common["Authorization"];
  const value = typeof header === "string" ? header : null;
  if (DEV_MODE && value === `Bearer ${MOCK_TOKEN}`) return MOCK_USER.id;
  const sub = jwtSubject(value);
  if (value && !sub && !warnedNoSubject) {
    // Review V12: the offline queue only sends with a token whose user it can tell; say so once per page load.
    warnedNoSubject = true;
    console.warn("Grovi: the sign-in token carries no user id (JWT `sub`); the offline queue will not sync.");
  }
  return sub;
}

const TOKEN_KEY = "token";

/** The id of the user a sign-in answered: the token's `sub` (the same id the 401 path records), else the user's id. */
function signedInUserId(token: unknown, userData: { id?: unknown } | null | undefined): string | null {
  const sub = jwtSubject(typeof token === "string" ? token : null);
  if (sub) return sub;
  return userData?.id != null ? String(userData.id) : null;
}

/**
 * Where the last explicit sign-out of this tab happened (round 4, F6). The sign-in page must not send the next
 * person back to that page (the previous user's last URL, carried as `state.from` by the route guard); a deep
 * link opened while signed out without a sign-out before it still returns to that link after sign-in.
 */
const SIGNED_OUT_FROM_KEY = "grovi.signedOutFrom";
function rememberSignOutPath() {
  try {
    window.sessionStorage.setItem(SIGNED_OUT_FROM_KEY, window.location.pathname);
  } catch {
    /* storage blocked: the guard below then keeps the old behaviour */
  }
}
/**
 * The page to open after a sign-in: `from` (the page the guard sent to sign-in), unless it is the page of the last
 * explicit sign-out in this tab, in which case `fallback`. Clears the sign-out mark (it applies to one sign-in).
 */
export function afterSignInPath(from: string | null | undefined, fallback: string): string {
  let signedOutFrom: string | null = null;
  try {
    signedOutFrom = window.sessionStorage.getItem(SIGNED_OUT_FROM_KEY);
    window.sessionStorage.removeItem(SIGNED_OUT_FROM_KEY);
  } catch {
    /* ignore */
  }
  if (!from || (signedOutFrom !== null && from === signedOutFrom)) return fallback;
  return from;
}
/** Drop the sign-out mark: for sign-in pages that choose their own landing page (the admin login). */
export function clearSignOutMark() {
  try {
    window.sessionStorage.removeItem(SIGNED_OUT_FROM_KEY);
  } catch {
    /* ignore */
  }
}

interface User {
  id: string;
  name: string;
  username: string;
  email: string;
  age?: number;
  created_at: string;
  is_active: boolean;
  profile_url?: string;
  role: string;
  perms: string[];
}

interface AuthContextType {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  /**
   * Password sign-in. When the server's password check is busy (503 + Retry-After) it waits and tries once more by
   * itself; `onRetry(seconds)` is called before that wait so the page can say "กำลังลองใหม่…".
   */
  login: (usernameOrEmail: string, password: string, onRetry?: (seconds: number) => void) => Promise<void>;
  /**
   * Sign in (or sign up) with a Google Identity Services ID token. `passwordRemoved`: this was the first Google
   * sign-in to an account that had a password; the server removed the password and ended its other sessions.
   */
  loginWithGoogle: (credential: string) => Promise<{ passwordRemoved: boolean }>;
  /** Create an account and sign in; retries once on a busy 503 like `login`. */
  register: (userData: RegisterData, onRetry?: (seconds: number) => void) => Promise<void>;
  /**
   * Sign out. `localOnly`: the server has already ended every session of this user (an own password change):
   * drop the token here without asking the server, whose 401 would otherwise send the tab to /auth.
   */
  logout: (opts?: { localOnly?: boolean }) => Promise<void>;
  hasPermission: (perm: string) => boolean;
}

interface RegisterData {
  name: string;
  username: string;
  email: string;
  password: string;
  date_of_birth?: string;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};

interface AuthProviderProps {
  children: ReactNode;
}

export const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const userId = user?.id != null ? String(user.id) : null;
  const userIdRef = useRef(userId);
  userIdRef.current = userId;

  // Whenever a signed-in user's session ends or switches (sign-out from any header: projects, admin, rice), the
  // registered per-user resets run. (The 401 path and a session changed in another tab reload the page, which
  // drops every in-memory store; the storage listener below also runs the resets before it.) Signing in
  // after nobody was signed in needs no reset (the previous session's end already ran them).
  const lastUserId = useRef<string | null>(null);
  useEffect(() => {
    const prev = lastUserId.current;
    if (prev === userId) return;
    lastUserId.current = userId;
    if (prev !== null) notifyUserChange(userId, prev);
  }, [userId]);

  // Another tab of this browser signed out, or signed in someone else (the token in localStorage was removed or
  // now belongs to another user): this tab must not go on as the previous user. Stop sending with its token at
  // once (work that checks `authTokenUserId` stops), tell the per-user resets, and reload so every in-memory
  // state is rebuilt: /auth when signed out, the same page when another user is signed in now.
  // A refreshed token of the same user (rotation in another tab) changes nothing here.
  useEffect(() => {
    if (DEV_MODE) return;
    const onStorage = (e: StorageEvent) => {
      if (e.key !== TOKEN_KEY && e.key !== null) return;
      try {
        if (e.storageArea && e.storageArea !== window.localStorage) return;
      } catch {
        return;
      }
      const current = userIdRef.current;
      if (!current) return; // nobody signed in here: nothing to protect
      const nextValue = e.key === null ? null : e.newValue;
      if (nextValue) {
        const nextUser = jwtSubject(nextValue);
        if (!nextUser) return;
        if (nextUser === current) {
          // The same user's newer token (rotated in another tab): use it here too (review V2), no reload, no reset.
          axios.defaults.headers.common["Authorization"] = `Bearer ${nextValue}`;
          return;
        }
      }
      delete axios.defaults.headers.common["Authorization"];
      notifyUserChange(null, current);
      markAuthNavigation();
      if (nextValue) window.location.reload();
      else window.location.assign("/auth");
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    // DEV_MODE: Auto-login with mock user
    if (DEV_MODE) {
      console.log("DEV_MODE: Using mock user (bypass authentication)");
      axios.defaults.headers.common["Authorization"] = `Bearer ${MOCK_TOKEN}`;
      setUser(MOCK_USER);
      setIsLoading(false);
      return;
    }

    // Production: Check for stored token and validate
    const token = readStorage(TOKEN_KEY);
    if (token) {
      axios.defaults.headers.common["Authorization"] = `Bearer ${token}`;
      validateToken();
    } else {
      setIsLoading(false);
    }
  }, []);

  const validateToken = async () => {
    try {
      const response = await axios.get("/auth/me");
      setUser(response.data);
    } catch (error) {
      console.error("Token validation failed:", errorSummary(error));
      // Review V1: only an authentication failure ends the stored session. A network error, timeout, 5xx or
      // cancellation keeps the token: this tab shows signed-out for now, other tabs are not touched (removing it
      // would sign them out through the storage listener), and a reload with the network back signs in again.
      const status = (error as { response?: { status?: number } })?.response?.status;
      if (status === 401 || status === 403) {
        // Review R2-6: a session can end here without passing the 401 handler (a disabled account answers 403):
        // mark whose it was, so the next person signing in on this device does not inherit this user's view state.
        rememberEndedSessionUser(jwtSubject(readStorage(TOKEN_KEY)));
        removeStorage("token");
        delete axios.defaults.headers.common["Authorization"];
      } else if (readStorage(TOKEN_KEY)) {
        // The token is kept: when the browser reports the network back, ask once more (no reload needed).
        window.addEventListener("online", () => void validateToken(), { once: true });
      }
    } finally {
      setIsLoading(false);
    }
  };

  const buildAuthError = (error: any, fallbackMessage: string): Error => {
    const detail = error?.response?.data?.detail;
    const safeMessage =
      typeof detail === "string" && detail.trim() ? detail : fallbackMessage;
    const authError = new Error(safeMessage) as Error & {
      status?: number;
      detail?: unknown;
      response?: any;
      code?: string;
      isNetworkError?: boolean;
    };
    authError.status = error?.response?.status;
    authError.detail = detail;
    // Only what the sign-in pages read: the raw response carries the request config (typed password, bearer).
    authError.response = error?.response
      ? { status: error.response.status, data: error.response.data }
      : undefined;
    authError.code = error?.code;
    authError.isNetworkError =
      !error?.response &&
      (Boolean(error?.isAxiosError) ||
        error?.code === "ECONNABORTED" ||
        error?.code === "ERR_NETWORK" ||
        error?.code === "ETIMEDOUT" ||
        /network error|timeout/i.test(error?.message || ""));
    return authError;
  };

  const login = async (usernameOrEmail: string, password: string, onRetry?: (seconds: number) => void) => {
    try {
      const response = await withOneBusyRetry(
        () => axios.post("/auth/login", { username_or_email: usernameOrEmail, password }),
        onRetry,
      );

      const { access_token, user: userData } = response.data;

      clearViewStateIfUserChanged(signedInUserId(access_token, userData));
      // Storage full or blocked: signed in for this visit only (the token is kept in memory, a reload signs out).
      writeStorage("token", access_token);
      axios.defaults.headers.common["Authorization"] = `Bearer ${access_token}`;
      setUser(userData);
    } catch (error: any) {
      console.error("Login failed:", errorSummary(error));
      throw buildAuthError(error, "เข้าสู่ระบบไม่สำเร็จ");
    }
  };

  const loginWithGoogle = async (credential: string) => {
    try {
      const response = await axios.post("/auth/google", { credential });
      const { access_token, user: userData } = response.data;
      clearViewStateIfUserChanged(signedInUserId(access_token, userData));
      // Storage full or blocked: signed in for this visit only (the token is kept in memory, a reload signs out).
      writeStorage("token", access_token);
      axios.defaults.headers.common["Authorization"] = `Bearer ${access_token}`;
      setUser(userData);
      return { passwordRemoved: response.data?.password_removed === true };
    } catch (error: any) {
      console.error("Google sign-in failed:", errorSummary(error));
      throw buildAuthError(error, "เข้าสู่ระบบด้วย Google ไม่สำเร็จ");
    }
  };

  const register = async (userData: RegisterData, onRetry?: (seconds: number) => void) => {
    const body = {
      name: userData.name,
      username: userData.username,
      email: userData.email,
      password: userData.password,
      date_of_birth: userData.date_of_birth
        ? new Date(userData.date_of_birth).toISOString()
        : null,
    };
    try {
      const response = await withOneBusyRetry(() => axios.post("/auth/register", body), onRetry);

      const { access_token, user: newUser } = response.data;

      clearViewStateIfUserChanged(signedInUserId(access_token, newUser));
      // Storage full or blocked: signed in for this visit only (the token is kept in memory, a reload signs out).
      writeStorage("token", access_token);
      axios.defaults.headers.common["Authorization"] = `Bearer ${access_token}`;
      setUser(newUser);
    } catch (error: any) {
      console.error("Registration failed:", errorSummary(error));
      throw buildAuthError(error, "ลงทะเบียนไม่สำเร็จ");
    }
  };

  const logout = async (opts?: { localOnly?: boolean }) => {
    rememberSignOutPath();
    // An explicit sign-out takes this user's view state with it at once (the next person may be someone else).
    clearSignedOutViewState();
    try {
      if (!opts?.localOnly) await axios.post("/auth/logout");
    } catch (error) {
      console.error("Logout API failed:", errorSummary(error));
    } finally {
      removeStorage("token");
      delete axios.defaults.headers.common["Authorization"];
      setUser(null);
    }
  };

  const hasPermission = (perm: string) => {
    return user?.perms?.includes(perm) ?? false;
  };

  const value = {
    user,
    isAuthenticated: !!user,
    isLoading,
    login,
    loginWithGoogle,
    register,
    logout,
    hasPermission,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

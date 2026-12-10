/**
 * The signed-in user and "sign out" in the Projects area (review R1): since the rice pages became admin-only,
 * their header no longer gives anyone else a way to sign out. Shown in the headers (tablet and desktop) and at
 * the bottom of the navigation drawer (every width).
 */
import { useSyncExternalStore } from "react";
import { useNavigate } from "react-router-dom";
import { LogOut } from "lucide-react";
import { useAuth } from "../../../contexts/AuthContext";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "../../../shared/ui/dropdown-menu";
import { useProjectsApp } from "../appState";
import { useT } from "../strings";
import { btn, cx, useFeedback } from "./ui";
import { Avatar } from "./Avatar";

/**
 * Sign out, in order (reviews N1, N4, N6): ask first when uploads are running; then, while the token is still
 * set, stop the offline queue (its requests are cancelled, waited for up to 1.5 s, no new run starts) and cancel
 * the uploads (aborted on the server, their names are not kept for anyone); only then end the session. The
 * per-user resets (View-as, layer geometry, archive URLs, upload slots, session answers) run from the auth
 * context's user-change hook, the same for every sign-out path. Workspace state unmounts with the routes.
 */
// A sign-out in progress (it can take a few seconds: the queue run is stopped first). Shared by the header menu
// and the drawer: while it runs both show "Signing out…" and a second press does nothing (review V8).
let signingOut = false;
const signOutListeners = new Set<() => void>();
function setSigningOut(v: boolean) {
  signingOut = v;
  signOutListeners.forEach((fn) => fn());
}
const subscribeSignOut = (fn: () => void) => {
  signOutListeners.add(fn);
  return () => {
    signOutListeners.delete(fn);
  };
};
export const useSigningOut = () => useSyncExternalStore(subscribeSignOut, () => signingOut, () => false);

export function useSignOut() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const { uploads, stopForSignOut } = useProjectsApp();
  const { confirm, toast } = useFeedback();
  const { t } = useT();
  return async () => {
    if (signingOut) return;
    if (uploads.active.length && !(await confirm(t("uploadsLeaveWarn"), { danger: true }))) return;
    if (signingOut) return;
    setSigningOut(true);
    // The drawer closes on the tap (phones): say at once that the sign-out is running (it can take a few seconds).
    toast(t("signingOut"), "info");
    try {
      await stopForSignOut();
      await logout();
    } finally {
      setSigningOut(false);
    }
    navigate("/auth", { replace: true });
  };
}

const displayName = (u: { name?: string | null; username?: string | null; email?: string | null } | null) =>
  u?.name || u?.username || u?.email || "";

/**
 * Who is signed in: letter avatar, "signed in as", the name (wraps) and the role. `role` is passed by the page:
 * the real role in the open project, or the system role on the projects list (undefined while a project loads).
 */
function WhoBlock({ user, role }: { user: Parameters<typeof displayName>[0] & { id?: string }; role?: string }) {
  const { t } = useT();
  return (
    <div className="flex items-start gap-3">
      <Avatar user={user} size={40} />
      <div className="min-w-0 flex-1 text-xs font-normal text-slate-600 leading-snug">
        {t("signedInAs")}
        <span className="block text-sm font-semibold text-slate-900 break-words">{displayName(user)}</span>
        {role && <span className="block text-xs font-medium text-slate-700 break-words" data-testid="user-role">{role}</span>}
      </div>
    </div>
  );
}

/** Header menu (hidden on phones, where the drawer carries the same). */
export function UserMenu({ className, role }: { className?: string; role?: string }) {
  const { user } = useAuth();
  const { t } = useT();
  const signOut = useSignOut();
  const busy = useSigningOut();
  if (!user) return null;
  const name = displayName(user);
  const who = role ? `${name} · ${role}` : name;
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cx(btn.icon, "w-auto px-1.5 gap-2 max-md:hidden", className)}
          aria-label={`${t("userMenu")}: ${who}`}
          title={who}
          data-testid="user-menu"
        >
          <Avatar user={user} size={32} />
          {/* xl and up: name and role next to the avatar (truncated; the full text is in the title). */}
          <span className="hidden xl:flex flex-col items-start min-w-0 max-w-44 text-left leading-tight" aria-hidden>
            <span className="max-w-full truncate text-sm font-semibold">{name}</span>
            {role && <span className="max-w-full truncate text-[11px] font-medium text-slate-500">{role}</span>}
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="pw-menu border-slate-300 bg-white text-slate-900 shadow-lg w-72 max-w-[calc(100vw-1rem)]">
        <DropdownMenuLabel className="py-2.5">
          <WhoBlock user={user} role={role} />
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={(e) => {
            // Keep the menu open: it shows "Signing out…" until the page changes.
            e.preventDefault();
            void signOut();
          }}
          // Not Radix `disabled`: a disabled item drops focus and the non-modal menu would close; a second press
          // is ignored by useSignOut instead.
          aria-disabled={busy || undefined}
          aria-busy={busy || undefined}
          className={cx("min-h-11 cursor-pointer px-3 text-rose-700 focus:bg-rose-50 focus:text-rose-800", busy && "opacity-60 cursor-wait")}
          data-testid="sign-out"
        >
          <LogOut size={17} aria-hidden /> {busy ? t("signingOut") : t("signOut")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Bottom of the navigation drawer: who is signed in (avatar, name, role), and "sign out" (every width). */
export function DrawerUserBlock({ onClose, role }: { onClose: () => void; role?: string }) {
  const { user } = useAuth();
  const { t } = useT();
  const signOut = useSignOut();
  const busy = useSigningOut();
  if (!user) return null;
  return (
    <div className="border-t border-slate-200 p-4 space-y-2" data-testid="drawer-user">
      <WhoBlock user={user} role={role} />
      <button
        type="button"
        className={cx(btn.secondary, "w-full min-h-11 text-rose-700 border-rose-300")}
        onClick={() => {
          onClose();
          void signOut();
        }}
        disabled={busy}
        aria-busy={busy || undefined}
        data-testid="drawer-sign-out"
      >
        <LogOut size={18} aria-hidden /> {busy ? t("signingOut") : t("signOut")}
      </button>
    </div>
  );
}

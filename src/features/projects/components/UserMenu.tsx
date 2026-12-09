/**
 * The signed-in user and "sign out" in the Projects area (review R1): since the rice pages became admin-only,
 * their header no longer gives anyone else a way to sign out. Shown in the headers (tablet and desktop) and at
 * the bottom of the navigation drawer (every width).
 */
import { useNavigate } from "react-router-dom";
import { LogOut, UserRound } from "lucide-react";
import { useAuth } from "../../../contexts/AuthContext";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "../../../shared/ui/dropdown-menu";
import { useProjectsApp } from "../appState";
import { clearViewAs } from "../viewAs";
import { clearGeometryCache } from "../map/geometry";
import { resetSessionCaches } from "../projectsApi";
import { useT } from "../strings";
import { btn, cx, useFeedback } from "./ui";

/**
 * Sign out: ask first when uploads are running, forget every in-memory store of the projects module (View-as,
 * layer geometry, upload slots and session answers; the queue state follows the signed-in user and empties),
 * then end the session and land on /auth. Workspace state is unmounted with the projects routes.
 */
export function useSignOut() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const { uploads } = useProjectsApp();
  const { confirm } = useFeedback();
  const { t } = useT();
  return async () => {
    if (uploads.active.length && !(await confirm(t("uploadsLeaveWarn"), { danger: true }))) return;
    clearViewAs();
    clearGeometryCache();
    resetSessionCaches();
    await logout();
    navigate("/auth", { replace: true });
  };
}

const displayName = (u: { name?: string | null; username?: string | null; email?: string | null } | null) =>
  u?.name || u?.username || u?.email || "";

/** Header menu (hidden on phones, where the drawer carries the same). */
export function UserMenu({ className }: { className?: string }) {
  const { user } = useAuth();
  const { t } = useT();
  const signOut = useSignOut();
  if (!user) return null;
  const name = displayName(user);
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cx(btn.icon, "w-auto px-2 gap-1.5 max-md:hidden", className)}
          aria-label={`${t("userMenu")}: ${name}`}
          title={name}
          data-testid="user-menu"
        >
          <UserRound size={20} aria-hidden />
          <span className="hidden xl:inline max-w-40 truncate text-sm font-semibold">{name}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="border-slate-200 bg-white w-64 max-w-[calc(100vw-1rem)]">
        <DropdownMenuLabel className="text-xs font-normal text-slate-600 leading-snug">
          {t("signedInAs")}
          <span className="block text-sm font-semibold text-slate-900 break-words">{name}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void signOut()} className="min-h-11 cursor-pointer px-3 text-rose-700 focus:bg-rose-50 focus:text-rose-800" data-testid="sign-out">
          <LogOut size={17} aria-hidden /> {t("signOut")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Bottom of the navigation drawer: who is signed in, and "sign out" (every width). */
export function DrawerUserBlock({ onClose }: { onClose: () => void }) {
  const { user } = useAuth();
  const { t } = useT();
  const signOut = useSignOut();
  if (!user) return null;
  return (
    <div className="border-t border-slate-200 p-4 space-y-2" data-testid="drawer-user">
      <p className="text-xs text-slate-500">
        {t("signedInAs")}
        <span className="block text-sm font-semibold text-slate-900 break-words">{displayName(user)}</span>
      </p>
      <button
        type="button"
        className={cx(btn.secondary, "w-full min-h-11 text-rose-700 border-rose-300")}
        onClick={() => {
          onClose();
          void signOut();
        }}
        data-testid="drawer-sign-out"
      >
        <LogOut size={18} aria-hidden /> {t("signOut")}
      </button>
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft, Building2, Check, CloudOff, Eye, Layers, LayoutDashboard, Map as MapIcon, MapPin, Menu, Settings, UserRoundSearch, X,
} from "lucide-react";
import * as api from "./projectsApi";
import type { Project, ProjectRole, ViewAsRole } from "./types";
import { addRequestHeaderHook } from "../../config/axios";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "../../shared/ui/dropdown-menu";
import { canUseViewAs, normalizeProject, roleLabelKey, type ProjectAccess } from "./accessApi";
import { clearViewAs, setViewAs, useViewAs, VIEW_AS_ROLES, viewAsRequestHeaders } from "./viewAs";
import type { QueuedPoint } from "./offlineStore";
import { useT, type StringKey } from "./strings";
import { AppNav, LanguageToggle } from "./components/AppNav";
import { UserMenu } from "./components/UserMenu";
import { btn, cx, ErrorBox, useOnline } from "./components/ui";
import { QueuePill, QueueSheet, UploadsPill } from "./components/Activity";
import { useWorkspace, WorkspaceProvider } from "./workspace";
import { useAuth } from "../../contexts/AuthContext";
import { trackPending, type PendingScope } from "./pending";
import {
  LoadingAnnouncer, PageLoadingCard, PageLoadingPill, PageStatusRow, PlaceholderBlocks, usePageLoad,
} from "./components/PageProgress";
import { useDocumentTitle } from "./useDocumentTitle";
import DashboardTab from "./tabs/DashboardTab";
import MapTab from "./tabs/MapTab";
import PointsTab from "./tabs/PointsTab";
import LayersTab from "./tabs/LayersTab";
import AgenciesTab from "./tabs/AgenciesTab";
import SettingsTab from "./tabs/SettingsTab";
import PointForm from "./points/PointForm";
import "./projects.css";

// View-as (SPEC-B section 5): GET requests to the previewed project carry X-Grovi-View-As (viewAs.ts decides).
addRequestHeaderHook(viewAsRequestHeaders);

export const TABS = ["dashboard", "map", "points", "layers", "agencies", "settings"] as const;
export type TabKey = (typeof TABS)[number];

/** Tabs every role has (SPEC-B section 2): the loading frame shows only these until the project's access is known. */
const NEUTRAL_TABS: readonly TabKey[] = ["map", "points", "layers"];

/** The tabs the effective role may open (access.pages), in the fixed order. */
const tabsFor = (access: ProjectAccess): TabKey[] => TABS.filter((k) => access.pages[k]);

const TAB_META: Record<TabKey, { icon: typeof MapIcon; label: StringKey; short: StringKey }> = {
  dashboard: { icon: LayoutDashboard, label: "tab_dashboard", short: "tab_dashboard_short" },
  map: { icon: MapIcon, label: "tab_map", short: "tab_map" },
  points: { icon: MapPin, label: "tab_points", short: "tab_points" },
  layers: { icon: Layers, label: "tab_layers", short: "tab_layers_short" },
  agencies: { icon: Building2, label: "tab_agencies", short: "tab_agencies" },
  settings: { icon: Settings, label: "tab_settings", short: "tab_settings" },
};

// The content column of each tab (the tab's own container): the loading row and the placeholders of the
// frame below use the same width, so on a wide screen they line up with the page that replaces them.
const TAB_WIDTH: Record<TabKey, string> = {
  dashboard: "max-w-7xl",
  map: "",
  points: "",
  layers: "max-w-6xl",
  agencies: "max-w-6xl",
  settings: "max-w-4xl",
};

/**
 * Label of a tab. Roles that cannot see internal points (contributor, guest and their previews) see only reports
 * on the points page, so it is called "Reports" for them (round 4, F7); every other role keeps "Points".
 */
const tabLabel = (k: TabKey, which: "label" | "short", reportsOnly: boolean): StringKey =>
  k === "points" && reportsOnly ? "tab_reports" : TAB_META[k][which];

/** Rail of the tabs: tablet = icons + small labels, desktop = full labels (hidden on phones). */
function TabRail({ tab, go, tabs = TABS, reportsOnly = false }: { tab: TabKey; go: (k: TabKey) => void; tabs?: readonly TabKey[]; reportsOnly?: boolean }) {
  const { t } = useT();
  return (
    <nav
      aria-label={t("projects")}
      className="hidden md:flex shrink-0 flex-col gap-1 bg-white border-r border-slate-200 p-2 w-[92px] xl:w-56 print:hidden"
    >
      {tabs.map((k) => {
        const Icon = TAB_META[k].icon;
        const active = k === tab;
        return (
          <button
            key={k}
            type="button"
            onClick={() => go(k)}
            aria-current={active ? "page" : undefined}
            className={cx(
              "rounded-xl min-h-14 xl:min-h-11 flex flex-col xl:flex-row items-center xl:justify-start gap-1 xl:gap-3 px-1 xl:px-3 py-1.5 text-center xl:text-left transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500",
              active ? "bg-emerald-50 text-emerald-800 font-semibold" : "text-slate-600 hover:bg-slate-100",
            )}
          >
            <Icon size={22} aria-hidden className={active ? "text-emerald-700" : "text-slate-500"} />
            <span className="text-xs xl:text-sm leading-tight">
              <span className="xl:hidden">{t(tabLabel(k, "short", reportsOnly))}</span>
              <span className="hidden xl:inline">{t(tabLabel(k, "label", reportsOnly))}</span>
            </span>
          </button>
        );
      })}
    </nav>
  );
}

/** Phone bottom tab bar (hidden from tablet width up, where the rail is shown). */
function TabBar({ tab, go, tabs = TABS, reportsOnly = false }: { tab: TabKey; go: (k: TabKey) => void; tabs?: readonly TabKey[]; reportsOnly?: boolean }) {
  const { t } = useT();
  return (
    <nav
      aria-label={t("projects")}
      className="md:hidden shrink-0 z-30 bg-white border-t border-slate-200 pb-[env(safe-area-inset-bottom)] print:hidden"
    >
      {/* As many equal columns as the role has tabs (3 to 6). */}
      <div className="grid" style={{ gridTemplateColumns: `repeat(${Math.max(1, tabs.length)}, minmax(0, 1fr))` }} data-testid="tab-bar-grid">
        {tabs.map((k) => {
          const Icon = TAB_META[k].icon;
          const active = k === tab;
          return (
            <button
              key={k}
              type="button"
              onClick={() => go(k)}
              aria-current={active ? "page" : undefined}
              aria-label={t(tabLabel(k, "label", reportsOnly))}
              className={cx(
                "min-h-14 flex flex-col items-center justify-center gap-0.5 px-0.5 relative",
                "focus-visible:outline-none focus-visible:bg-emerald-50",
                active ? "text-emerald-700 font-semibold" : "text-slate-500",
              )}
            >
              {active && <span className="absolute top-0 inset-x-3 h-[3px] rounded-b bg-emerald-600" aria-hidden />}
              <Icon size={22} aria-hidden />
              <span className="text-xs leading-tight truncate max-w-full">{t(tabLabel(k, "short", reportsOnly))}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

export default function ProjectWorkspacePage() {
  return <WorkspaceLoader />;
}

function WorkspaceLoader() {
  const { projectId = "", tab: rawTab } = useParams();
  const { t } = useT();
  const navigate = useNavigate();
  const [navOpen, setNavOpen] = useState(false);
  // The tab the address names (an unknown one opens the dashboard, as the loaded page does).
  const tab: TabKey = (TABS as readonly string[]).includes(rawTab ?? "") ? (rawTab as TabKey) : "dashboard";
  const go = (k: TabKey) => navigate(`/Grovi-cropmonitoring/projects/${projectId}/${k}`);
  // View-as of this project (in memory only). Ended when this project's workspace closes or another opens.
  const viewAs = useViewAs(projectId);
  useEffect(() => () => clearViewAs(projectId), [projectId]);
  // The project as loaded, with the View-as role it was loaded for: after a switch the old answer is not shown.
  const [loaded, setLoaded] = useState<{ project: Project; viewAs: ViewAsRole | null } | null>(null);
  const project = loaded && loaded.viewAs === viewAs ? loaded.project : null;
  const [error, setError] = useState<{ status: number | null; message: string } | null>(null);
  // Only the newest request may win (switching projects / retry while a slow response is in flight).
  const seq = useRef(0);
  useEffect(
    () => () => {
      seq.current += 1;
    },
    [],
  );
  const load = useCallback(async () => {
    const mine = ++seq.current;
    setError(null);
    try {
      // First load and retries are what the user waits for: the page indicator stays on until it ends.
      // The GET carries X-Grovi-View-As while a preview is active (axios hook), so the answer is the preview's.
      const p = await trackPending("shell", api.getProject(projectId), { label: t("ldProjectInfo") });
      if (mine !== seq.current || p.id !== projectId) return;
      setLoaded({ project: normalizeProject(p), viewAs });
    } catch (err) {
      if (mine !== seq.current) return;
      const e = api.toApiError(err);
      setError({ status: e.status, message: e.status === 404 ? t("notFound") : e.network ? `${t("networkError")} (${e.message})` : e.message });
    }
  }, [projectId, viewAs, t]);
  useEffect(() => {
    setLoaded((l) => (l && l.project.id !== projectId ? null : l));
    load();
  }, [load, projectId]);
  useDocumentTitle(project ? `${project.name} · Grovi` : `${t("projects")} · Grovi`);
  const loading = usePageLoad(["shell"]);

  if (!project || project.id !== projectId) {
    // The same frame as the loaded page (header, tab rail on tablet / desktop, bottom bar on phones, the tab's
    // content column), so nothing moves when the project arrives and a wide screen never shows a phone layout.
    const title = t("loadingPage", { page: t("loadingProjectPage") });
    return (
      <div className="pw-shell fixed inset-0 flex flex-col bg-slate-50 text-slate-900 overflow-hidden">
        <AppNav open={navOpen} onClose={() => setNavOpen(false)} />
        <div role="banner" className="shrink-0 z-30 bg-white border-b border-slate-200 pt-[env(safe-area-inset-top)] print:hidden">
          <div className="flex items-center gap-1 px-1.5 sm:px-3 h-14">
            <button type="button" className={btn.icon} onClick={() => setNavOpen(true)} aria-label={t("menu")}>
              <Menu size={22} />
            </button>
            <Link to="/Grovi-cropmonitoring/projects" className={btn.icon} aria-label={t("back")} title={t("projects")}>
              <ArrowLeft size={22} />
            </Link>
            <div className="flex-1 min-w-0 px-1">
              <span className="block text-base sm:text-lg font-bold leading-tight truncate">{t("projects")}</span>
            </div>
            <LanguageToggle className="ml-1" />
          </div>
          <ViewAsBanner role={viewAs} projectId={projectId} />
        </div>
        <div className="flex-1 min-h-0 flex relative">
          <TabRail tab={tab} go={go} tabs={NEUTRAL_TABS} />
          <main
            className={cx("flex-1 min-w-0 min-h-0 relative", tab === "map" && !error ? "overflow-hidden" : "overflow-y-auto")}
            aria-busy={(!error && loading.shown) || undefined}
          >
            {error ? (
              <div className="p-4 max-w-lg mx-auto w-full">
                <ErrorBox message={error.message} onRetry={error.status === 404 ? undefined : load} />
              </div>
            ) : tab === "map" ? (
              <PageLoadingCard load={loading} title={title} className="inset-0" />
            ) : (
              <div className={cx("mx-auto w-full p-3 sm:p-4", TAB_WIDTH[tab])}>
                <PageStatusRow load={loading} title={title} className="mb-3.5" />
                <PlaceholderBlocks variant={tab === "dashboard" ? "dashboard" : "list"} />
              </div>
            )}
          </main>
        </div>
        <TabBar tab={tab} go={go} tabs={NEUTRAL_TABS} />
        <LoadingAnnouncer shown={!error && loading.shown} page={t("loadingProjectPage")} />
      </div>
    );
  }
  // Keyed by the View-as role too: every switch remounts the provider (fresh layers, points, map; SPEC-B section 5).
  return (
    <WorkspaceProvider key={`${project.id}:${viewAs ?? "self"}`} initial={project}>
      <Shell />
    </WorkspaceProvider>
  );
}

/** Header switch for admin/owner: preview the project as a lower role, or end the preview. */
function ViewAsSwitch({ access, projectId }: { access: ProjectAccess; projectId: string }) {
  const { t } = useT();
  const { user } = useAuth();
  const own = t(roleLabelKey(access.real_role, { systemAdmin: user?.role === "admin" }));
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cx(btn.icon, "w-auto px-2 gap-1", access.view_as && "bg-amber-100 text-amber-900")}
          aria-label={t("vaSwitch")}
          title={t("vaSwitchHint")}
          data-testid="view-as-switch"
        >
          <UserRoundSearch size={20} aria-hidden />
          <span className="hidden lg:inline text-sm font-semibold">{t("vaSwitchShort")}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="pw-menu border-slate-300 bg-white text-slate-900 shadow-lg w-72 max-w-[calc(100vw-1rem)]">
        <DropdownMenuLabel className="text-xs font-normal text-slate-600 leading-snug">{t("vaSwitchHint")}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {VIEW_AS_ROLES.map((r) => {
          const current = access.view_as === r;
          return (
            <DropdownMenuItem
              key={r}
              onSelect={() => setViewAs(projectId, r)}
              className="min-h-11 cursor-pointer px-3 items-start"
              data-testid={`view-as-${r}`}
            >
              <span className="w-4 shrink-0 pt-0.5" aria-hidden>{current && <Check size={16} />}</span>
              <span className="flex-1 min-w-0">
                <span className="block font-semibold">{t(roleLabelKey(r))}</span>
                {r === "guest" && <span className="block text-xs text-amber-800">{t("vaGuestNote")}</span>}
              </span>
              {current && <span className="sr-only">{t("vaCurrent")}</span>}
            </DropdownMenuItem>
          );
        })}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => setViewAs(projectId, null)}
          className="min-h-11 cursor-pointer px-3 items-start"
          disabled={!access.view_as}
          data-testid="view-as-exit"
        >
          {access.view_as ? (
            <>
              <X size={16} aria-hidden className="mt-0.5 shrink-0" /> {t("vaExit")}
            </>
          ) : (
            <>
              <span className="w-4 shrink-0 pt-0.5" aria-hidden><Check size={16} /></span>
              <span className="flex-1 min-w-0">
                <span className="block font-semibold">{t("vaYourRole")}</span>
                <span className="block text-xs whitespace-nowrap">{own}</span>
              </span>
            </>
          )}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Shown on every page while View-as is active: who is previewed, and a one-click exit. Also on the loading and
 * error screens of a preview (review N8): their requests already carry the preview header, and an error during a
 * preview must still offer the way out.
 */
function ViewAsBanner({ role, projectId }: { role: ViewAsRole | null | undefined; projectId: string }) {
  const { t } = useT();
  if (!role) return null;
  return (
    <div className="flex items-center gap-2 bg-amber-100 border-t border-amber-300 text-amber-950 text-sm px-3 py-1.5" role="status" data-testid="view-as-banner">
      <Eye size={16} className="shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 leading-snug">
        <b>{t("vaBanner", { role: t(roleLabelKey(role)) })}</b>
        {role === "guest" && <span className="ml-1 rounded-full bg-white/70 px-1.5 text-xs font-semibold">{t("vaGuestNote")}</span>}
        <span className="hidden sm:inline text-amber-900"> · {t("vaBannerHint")}</span>
      </span>
      <button
        type="button"
        className="shrink-0 min-h-11 rounded-lg bg-white px-3 font-semibold text-amber-950 border border-amber-400 hover:bg-amber-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
        onClick={() => setViewAs(projectId, null)}
        data-testid="view-as-banner-exit"
      >
        {t("vaExit")}
      </button>
    </div>
  );
}

function Shell() {
  const params = useParams();
  const rawTab = params.tab;
  const rest = params["*"] ?? "";
  const location = useLocation();
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const { project, access, canContribute, storageUnavailable, queue } = useWorkspace();
  const tabs = tabsFor(access);
  // The preview chosen here (in memory): shown in the banner even when the server did not echo it (review V11).
  const localViewAs = useViewAs(project.id);
  const reportsOnly = access.can.see_internal_points === false;
  const { t } = useT();
  const { user } = useAuth();
  // The user menu and the drawer show the account's REAL role in this project.
  const myRole = t(roleLabelKey(access.real_role, { systemAdmin: user?.role === "admin" }));
  const online = useOnline();
  const [navOpen, setNavOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [editQueued, setEditQueued] = useState<QueuedPoint | null>(null);
  const [mapVisited, setMapVisited] = useState(false);
  // A page the role lacks is not a tab here (its route redirects to the map below).
  const tab = (tabs as readonly string[]).includes(rawTab ?? "") ? (rawTab as TabKey) : null;
  // What this tab is still loading (its own scope plus the shared project/layers/points loads).
  const loading = usePageLoad(tab ? (["shell", tab] satisfies PendingScope[]) : (["shell"] satisfies PendingScope[]));
  const busy = loading.shown;
  // A tab's first load lasts until it has shown its content once in this visit (nothing pending for 250 ms
  // and the indicator gone); after that, loads on it are "later" loads (the floating pill).
  const [loaded, setLoaded] = useState<ReadonlySet<TabKey>>(() => new Set());
  const firstLoad = tab !== null && !loaded.has(tab);
  useEffect(() => {
    if (!tab || !firstLoad || loading.pending > 0 || loading.shown) return;
    const timer = window.setTimeout(() => setLoaded((s) => new Set(s).add(tab)), 250);
    return () => window.clearTimeout(timer);
  }, [tab, firstLoad, loading.pending, loading.shown]);

  useEffect(() => {
    if (tab === "map") setMapVisited(true);
  }, [tab]);
  // ?queued=<client_id> (from the projects list) → open that rejected queued point for editing.
  const queuedParam = search.get("queued");
  useEffect(() => {
    if (!queuedParam) return;
    const found = queue.items.find((i) => i.client_id === queuedParam);
    if (found) setEditQueued(found);
    setSearch(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("queued");
        return next;
      },
      { replace: true },
    );
  }, [queuedParam, queue.items, setSearch]);

  const base = `/Grovi-cropmonitoring/projects/${project.id}`;
  // A page this role may not open → the map (SPEC-B section 8); an unknown tab → the dashboard when the role has
  // it, else the map; deeper paths (/map/anything, old links) → that tab, canonical URL.
  if (!tab) {
    const known = (TABS as readonly string[]).includes(rawTab ?? "");
    const fallback: TabKey = !known && access.pages.dashboard ? "dashboard" : "map";
    return <Navigate to={`${base}/${fallback}${location.search}`} replace />;
  }
  if (rest) return <Navigate to={`${base}/${tab}${location.search}`} replace />;

  const go = (k: TabKey) => navigate(`${base}/${k}`);
  const isMap = tab === "map";

  return (
    <div className="pw-shell fixed inset-0 flex flex-col bg-slate-50 text-slate-900 overflow-hidden">
      <AppNav open={navOpen} onClose={() => setNavOpen(false)} role={myRole} />
      <div role="banner" className="shrink-0 z-30 bg-white border-b border-slate-200 pt-[env(safe-area-inset-top)] print:hidden">
        <div className="flex items-center gap-1 px-1.5 sm:px-3 h-14">
          <button type="button" className={btn.icon} onClick={() => setNavOpen(true)} aria-label={t("menu")}>
            <Menu size={22} />
          </button>
          <Link to="/Grovi-cropmonitoring/projects" className={btn.icon} aria-label={t("back")} title={t("projects")}>
            <ArrowLeft size={22} />
          </Link>
          <div className="flex-1 min-w-0 px-1">
            <h1 className="text-base sm:text-lg font-bold leading-tight truncate">{project.name}</h1>
            <p className="text-xs text-slate-500 truncate leading-tight">
              <span className="md:hidden">{t(tabLabel(tab, "label", reportsOnly))}</span>
              <span className="hidden md:inline">{project.code || t("projects")}</span>
              {!canContribute && !access.readOnly && (
                <span className="ml-1.5 inline-flex items-center gap-0.5 text-slate-600 font-semibold">
                  <Eye size={12} aria-hidden /> {t("readOnly")}
                </span>
              )}
            </p>
          </div>
          <UploadsPill projectId={project.id} />
          <QueuePill items={queue.items} syncing={queue.syncing} onOpen={() => setQueueOpen(true)} />
          {canUseViewAs(access.real_role) && <ViewAsSwitch access={access} projectId={project.id} />}
          <UserMenu role={myRole} />
          <LanguageToggle className="ml-1" />
        </div>
        <ViewAsBanner role={access.view_as ?? localViewAs} projectId={project.id} />
        {!online && (
          <div className="flex items-center gap-2 bg-slate-800 text-white text-sm px-3 py-2" role="status">
            <CloudOff size={16} className="shrink-0" aria-hidden /> <span className="min-w-0">{t("offlineBanner")}</span>
          </div>
        )}
        {storageUnavailable && (
          <div className="bg-amber-50 border-t border-amber-200 text-amber-900 text-sm px-3 py-2" role="status">
            {t("storageUnavailable")}
          </div>
        )}
      </div>

      <div className="flex-1 min-h-0 flex relative">
        {/* Loading states over the content area: right of the rail on tablet / desktop (rail widths below). */}
        {firstLoad && isMap && (
          <PageLoadingCard load={loading} title={t("loadingPage", { page: t(TAB_META.map.label) })} className="inset-y-0 right-0 left-0 md:left-[92px] xl:left-56" />
        )}
        {/* Later loads: below the map's toolbar row (it ends 52 px down), clear of its right-hand buttons. */}
        {!firstLoad && <PageLoadingPill load={loading} className={cx("right-0 left-0 md:left-[92px] xl:left-56", isMap ? "top-[60px]" : "top-3")} />}
        <LoadingAnnouncer shown={busy} page={t(tabLabel(tab, "label", reportsOnly))} />
        <TabRail tab={tab} go={go} tabs={tabs} reportsOnly={reportsOnly} />

        <main
          className={cx("flex-1 min-w-0 min-h-0 relative", isMap ? "overflow-hidden" : "overflow-y-auto")}
          id="pw-main"
          aria-busy={busy || undefined}
        >
          {mapVisited && (
            // Kept mounted (map state), but fully inert while hidden: MapLibre's controls set their own
            // visibility / pointer-events, so `.pw-map-hidden` forces both off for every descendant.
            <div className={cx("absolute inset-0", !isMap && "pw-map-hidden")} aria-hidden={!isMap} inert={!isMap}>
              <MapTab active={isMap} />
            </div>
          )}
          {firstLoad && !isMap && (
            <PageStatusRow load={loading} title={t("loadingPage", { page: t(tabLabel(tab, "label", reportsOnly)) })} className={cx("mx-auto w-full px-3 sm:px-4 pt-3 sm:pt-4", TAB_WIDTH[tab])} />
          )}
          {tab === "dashboard" && <DashboardTab />}
          {tab === "points" && <PointsTab />}
          {tab === "layers" && <LayersTab />}
          {tab === "agencies" && <AgenciesTab />}
          {tab === "settings" && <SettingsTab />}
        </main>
      </div>

      <TabBar tab={tab} go={go} tabs={tabs} reportsOnly={reportsOnly} />

      <QueueSheet
        open={queueOpen}
        onClose={() => setQueueOpen(false)}
        items={queue.items}
        otherCount={queue.otherCount}
        onEdit={(item) => {
          setQueueOpen(false);
          // No editing during View-as (the queued item is the caller's own, but a preview offers no writes).
          if (!access.readOnly) setEditQueued(item);
        }}
      />
      {editQueued && !access.readOnly && <PointForm open queuedItem={editQueued} onClose={() => setEditQueued(null)} />}
    </div>
  );
}

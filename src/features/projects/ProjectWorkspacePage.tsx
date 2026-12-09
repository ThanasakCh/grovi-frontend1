import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft, Building2, CloudOff, Eye, Layers, LayoutDashboard, Map as MapIcon, MapPin, Menu, Settings,
} from "lucide-react";
import * as api from "./projectsApi";
import type { Project } from "./types";
import type { QueuedPoint } from "./offlineStore";
import { useT, type StringKey } from "./strings";
import { AppNav, LanguageToggle } from "./components/AppNav";
import { btn, cx, ErrorBox, useOnline } from "./components/ui";
import { QueuePill, QueueSheet, UploadsPill } from "./components/Activity";
import { useWorkspace, WorkspaceProvider } from "./workspace";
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

export const TABS = ["dashboard", "map", "points", "layers", "agencies", "settings"] as const;
export type TabKey = (typeof TABS)[number];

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

/** Rail of the tabs: tablet = icons + small labels, desktop = full labels (hidden on phones). */
function TabRail({ tab, go }: { tab: TabKey; go: (k: TabKey) => void }) {
  const { t } = useT();
  return (
    <nav
      aria-label={t("projects")}
      className="hidden md:flex shrink-0 flex-col gap-1 bg-white border-r border-slate-200 p-2 w-[92px] xl:w-56 print:hidden"
    >
      {TABS.map((k) => {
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
              <span className="xl:hidden">{t(TAB_META[k].short)}</span>
              <span className="hidden xl:inline">{t(TAB_META[k].label)}</span>
            </span>
          </button>
        );
      })}
    </nav>
  );
}

/** Phone bottom tab bar (hidden from tablet width up, where the rail is shown). */
function TabBar({ tab, go }: { tab: TabKey; go: (k: TabKey) => void }) {
  const { t } = useT();
  return (
    <nav
      aria-label={t("projects")}
      className="md:hidden shrink-0 z-30 bg-white border-t border-slate-200 pb-[env(safe-area-inset-bottom)] print:hidden"
    >
      <div className="grid grid-cols-6">
        {TABS.map((k) => {
          const Icon = TAB_META[k].icon;
          const active = k === tab;
          return (
            <button
              key={k}
              type="button"
              onClick={() => go(k)}
              aria-current={active ? "page" : undefined}
              aria-label={t(TAB_META[k].label)}
              className={cx(
                "min-h-14 flex flex-col items-center justify-center gap-0.5 px-0.5 relative",
                "focus-visible:outline-none focus-visible:bg-emerald-50",
                active ? "text-emerald-700 font-semibold" : "text-slate-500",
              )}
            >
              {active && <span className="absolute top-0 inset-x-3 h-[3px] rounded-b bg-emerald-600" aria-hidden />}
              <Icon size={22} aria-hidden />
              <span className="text-xs leading-tight truncate max-w-full">{t(TAB_META[k].short)}</span>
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
  const [project, setProject] = useState<Project | null>(null);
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
      const p = await trackPending("shell", api.getProject(projectId), { label: t("ldProjectInfo") });
      if (mine !== seq.current || p.id !== projectId) return;
      setProject(p);
    } catch (err) {
      if (mine !== seq.current) return;
      const e = api.toApiError(err);
      setError({ status: e.status, message: e.status === 404 ? t("notFound") : e.network ? `${t("networkError")} (${e.message})` : e.message });
    }
  }, [projectId, t]);
  useEffect(() => {
    setProject((p) => (p && p.id !== projectId ? null : p));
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
        </div>
        <div className="flex-1 min-h-0 flex relative">
          <TabRail tab={tab} go={go} />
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
        <TabBar tab={tab} go={go} />
        <LoadingAnnouncer shown={!error && loading.shown} page={t("loadingProjectPage")} />
      </div>
    );
  }
  return (
    <WorkspaceProvider key={project.id} initial={project}>
      <Shell />
    </WorkspaceProvider>
  );
}

function Shell() {
  const params = useParams();
  const rawTab = params.tab;
  const rest = params["*"] ?? "";
  const location = useLocation();
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const { project, canContribute, storageUnavailable, queue } = useWorkspace();
  const { t } = useT();
  const online = useOnline();
  const [navOpen, setNavOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [editQueued, setEditQueued] = useState<QueuedPoint | null>(null);
  const [mapVisited, setMapVisited] = useState(false);
  const tab = (TABS as readonly string[]).includes(rawTab ?? "") ? (rawTab as TabKey) : null;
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
  // Unknown tab → dashboard; deeper paths (/map/anything, old links) → that tab, canonical URL.
  if (!tab) return <Navigate to={`${base}/dashboard${location.search}`} replace />;
  if (rest) return <Navigate to={`${base}/${tab}${location.search}`} replace />;

  const go = (k: TabKey) => navigate(`${base}/${k}`);
  const isMap = tab === "map";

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
            <h1 className="text-base sm:text-lg font-bold leading-tight truncate">{project.name}</h1>
            <p className="text-xs text-slate-500 truncate leading-tight">
              <span className="md:hidden">{t(TAB_META[tab].label)}</span>
              <span className="hidden md:inline">{project.code || t("projects")}</span>
              {!canContribute && (
                <span className="ml-1.5 inline-flex items-center gap-0.5 text-slate-600 font-semibold">
                  <Eye size={12} aria-hidden /> {t("readOnly")}
                </span>
              )}
            </p>
          </div>
          <UploadsPill projectId={project.id} />
          <QueuePill items={queue.items} syncing={queue.syncing} onOpen={() => setQueueOpen(true)} />
          <LanguageToggle className="ml-1" />
        </div>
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
        <LoadingAnnouncer shown={busy} page={t(TAB_META[tab].label)} />
        <TabRail tab={tab} go={go} />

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
            <PageStatusRow load={loading} title={t("loadingPage", { page: t(TAB_META[tab].label) })} className={cx("mx-auto w-full px-3 sm:px-4 pt-3 sm:pt-4", TAB_WIDTH[tab])} />
          )}
          {tab === "dashboard" && <DashboardTab />}
          {tab === "points" && <PointsTab />}
          {tab === "layers" && <LayersTab />}
          {tab === "agencies" && <AgenciesTab />}
          {tab === "settings" && <SettingsTab />}
        </main>
      </div>

      <TabBar tab={tab} go={go} />

      <QueueSheet
        open={queueOpen}
        onClose={() => setQueueOpen(false)}
        items={queue.items}
        otherCount={queue.otherCount}
        onEdit={(item) => {
          setQueueOpen(false);
          setEditQueued(item);
        }}
      />
      {editQueued && <PointForm open queuedItem={editQueued} onClose={() => setEditQueued(null)} />}
    </div>
  );
}

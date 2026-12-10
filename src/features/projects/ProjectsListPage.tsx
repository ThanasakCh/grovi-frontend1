import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Check, ChevronRight, Clock, FolderKanban, Layers, MapPin, Menu, MoreHorizontal, Plus, Trash2, Users, Waves, X } from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../shared/ui/dropdown-menu";
import * as api from "./projectsApi";
import type { ProjectRole, ProjectSummary } from "./types";
import { pagesFor, roleLabelKey } from "./accessApi";
import { useT } from "./strings";
import { fmtDate, fmtDateTime } from "./format";
import { AppNav, LanguageToggle } from "./components/AppNav";
import { UserMenu } from "./components/UserMenu";
import {
  btn, cardCls, cx, EmptyState, ErrorBox, Field, inputCls, Sheet, textareaCls, useFeedback,
} from "./components/ui";
import { QueuePill, QueueSheet, UploadsPill } from "./components/Activity";
import { useProjectsApp } from "./appState";
import { useDocumentTitle } from "./useDocumentTitle";
import { trackPending } from "./pending";
import { LoadingAnnouncer, PageStatusRow, PlaceholderBlocks, usePageLoad } from "./components/PageProgress";
import "./projects.css";

export default function ProjectsListPage() {
  return <ProjectsList />;
}

const ROLE_TONE: Record<ProjectRole, string> = {
  guest: "bg-amber-50 text-amber-900",
  contributor: "bg-teal-50 text-teal-800",
  viewer: "bg-slate-100 text-slate-700",
  editor: "bg-sky-50 text-sky-800",
  admin: "bg-violet-50 text-violet-800",
  owner: "bg-emerald-50 text-emerald-800",
};

/**
 * The caller's role (SPEC-B): a member-level admin reads "project admin"; when the effective role differs from
 * the real one (never expected in the list, View-as is per open project) both are shown.
 */
function RoleBadge({ project }: { project: ProjectSummary }) {
  const { t } = useT();
  const { user } = useAuth();
  // "admin" from the server is a system admin when the signed-in user's system role is admin (the server ranks
  // that before any membership), else a project-level admin member: read from real_role and users.role.
  const who = { systemAdmin: user?.role === "admin" };
  const role = project.my_role;
  const real = project.real_role ?? role;
  const text = real !== role
    ? t("roleEffective", { role: t(roleLabelKey(role, who)), real: t(roleLabelKey(real, who)) })
    : t(roleLabelKey(role, who));
  return <span className={cx("text-xs font-semibold rounded-full px-2 py-0.5", ROLE_TONE[role] ?? ROLE_TONE.viewer)} data-testid="project-role">{text}</span>;
}

function VisibilityBadge({ visibility }: { visibility: ProjectSummary["visibility"] }) {
  const { t } = useT();
  const isMembers = visibility === "members";
  return (
    <span
      className={cx(
        "text-xs font-semibold rounded-full px-2 py-0.5",
        isMembers ? "bg-amber-50 text-amber-900" : "bg-indigo-50 text-indigo-800",
      )}
    >
      {t(isMembers ? "visibilityMembers" : "visibilityShared")}
    </span>
  );
}

/** Projects the user owns go under "My projects"; everything else they can open is "Shared with me". */
const isOwnProject = (project: ProjectSummary) => project.my_role === "owner";
// Delete project: admin/owner (SPEC-B section 2, row 6), by the caller's real role.
const canManageProject = (project: ProjectSummary) => {
  const real = project.real_role ?? project.my_role;
  return real === "owner" || real === "admin";
};
/** Open a project on its dashboard when the role has one: the server's `access.pages` when sent, else the matrix. */
const opensOnDashboard = (project: ProjectSummary) => project.access?.pages?.dashboard ?? pagesFor(project.my_role).dashboard;
const projectLabel = (project: ProjectSummary) => project.code ? `${project.name} (${project.code})` : project.name;

type DeleteResult = { project: ProjectSummary; error?: string };

function ProjectListCard({ project, busy, onDelete, selection, deleteError }: {
  project: ProjectSummary;
  busy: boolean;
  onDelete?: () => void;
  selection?: { checked: boolean; onChange: () => void };
  deleteError?: string;
}) {
  const { t, lang } = useT();
  const label = projectLabel(project);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const deleteRequested = useRef(false);
  const body = (
    <div className="flex items-start gap-3">
      <div className="w-11 h-11 rounded-xl bg-sky-50 text-sky-700 flex items-center justify-center shrink-0" aria-hidden>
        <Waves size={22} />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <h3 className="font-bold text-slate-900 break-words">{project.name}</h3>
          {project.code && <span className="text-xs font-mono text-slate-500">{project.code}</span>}
        </div>
        {project.description && <p className="text-sm text-slate-600 line-clamp-2 mt-0.5">{project.description}</p>}
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-2 text-xs text-slate-600">
          <VisibilityBadge visibility={project.visibility ?? "shared"} />
          <RoleBadge project={project} />
          <span className="inline-flex items-center gap-1">
            <MapPin size={13} /> {project.point_count} {t("points")}
          </span>
          <span className="inline-flex items-center gap-1">
            <Layers size={13} /> {project.layer_count} {t("layersCount")}
          </span>
          <span>{t("updated")} {fmtDate(project.updated_at, lang)}</span>
        </div>
      </div>
      {!onDelete && !selection && <ChevronRight size={20} className="text-slate-400 shrink-0 mt-2" aria-hidden />}
    </div>
  );

  return (
    <li className={cx(cardCls, "relative min-w-0 transition-colors", selection?.checked && "border-emerald-600 bg-emerald-50/50", !selection && "hover:border-emerald-400 hover:shadow")}>
      {selection ? (
        <div className="p-4 pr-16">{body}</div>
      ) : (
        <Link
          to={`/Grovi-cropmonitoring/projects/${project.id}/${opensOnDashboard(project) ? "dashboard" : "map"}`}
          className={cx("block rounded-2xl p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500", onDelete && "pr-16")}
        >
          {body}
        </Link>
      )}
      {selection && (
        <label className={cx("absolute right-2 top-2 grid h-11 w-11 place-items-center rounded-xl hover:bg-slate-100 focus-within:ring-2 focus-within:ring-emerald-500", busy ? "opacity-50" : "cursor-pointer")}>
          <input
            type="checkbox"
            aria-label={t("selectProject", { name: label })}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            checked={selection.checked}
            onChange={selection.onChange}
            disabled={busy}
          />
          <span className={cx("pointer-events-none grid h-5 w-5 place-items-center rounded border", selection.checked ? "border-emerald-700 bg-emerald-700 text-white" : "border-slate-400 bg-white")} aria-hidden>
            {selection.checked && <Check size={15} strokeWidth={3} />}
          </span>
        </label>
      )}
      {onDelete && !selection && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button ref={menuTrigger} type="button" className={cx(btn.icon, "absolute right-2 top-2")} disabled={busy} aria-label={t("projectActions", { name: label })}>
              <MoreHorizontal size={22} aria-hidden />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="border-slate-200 bg-white"
            onCloseAutoFocus={(event) => {
              if (!deleteRequested.current) return;
              deleteRequested.current = false;
              event.preventDefault();
              menuTrigger.current?.focus();
              onDelete();
            }}
          >
            <DropdownMenuItem onSelect={() => { deleteRequested.current = true; }} className="min-h-11 cursor-pointer px-3 text-rose-700 focus:bg-rose-50 focus:text-rose-800">
              <Trash2 size={17} aria-hidden /> {t("deleteProjectAction")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {deleteError && <div className="px-4 pb-4"><ErrorBox message={deleteError} /></div>}
    </li>
  );
}

/** Desktop-only overview above the list: totals and a shortcut to the most recently updated project. */
function ProjectsSummary({ projects }: { projects: ProjectSummary[] }) {
  const { t, lang } = useT();
  const owned = projects.filter(isOwnProject).length;
  const points = projects.reduce((n, p) => n + (p.point_count ?? 0), 0);
  const layers = projects.reduce((n, p) => n + (p.layer_count ?? 0), 0);
  const latest = projects.reduce<ProjectSummary | null>((a, p) => (!a || p.updated_at > a.updated_at ? p : a), null);
  const tile = "rounded-2xl border border-slate-200 bg-white p-4 flex items-center gap-3 min-w-0";
  const icon = "w-11 h-11 rounded-xl flex items-center justify-center shrink-0";
  return (
    <div className="hidden lg:grid grid-cols-4 gap-3" data-testid="projects-summary">
      <div className={tile}>
        <span className={cx(icon, "bg-emerald-50 text-emerald-700")} aria-hidden><FolderKanban size={22} /></span>
        <div className="min-w-0">
          <p className="text-xs text-slate-500">{t("statProjects")}</p>
          <p className="text-2xl font-bold tabular-nums">{projects.length}</p>
          <p className="text-xs text-slate-500 truncate">{t("statProjectsSub", { own: owned, shared: projects.length - owned })}</p>
        </div>
      </div>
      <div className={tile}>
        <span className={cx(icon, "bg-sky-50 text-sky-700")} aria-hidden><MapPin size={22} /></span>
        <div className="min-w-0">
          <p className="text-xs text-slate-500">{t("statPoints")}</p>
          <p className="text-2xl font-bold tabular-nums">{points.toLocaleString()}</p>
          <p className="text-xs text-slate-500 truncate">{t("statAcrossProjects")}</p>
        </div>
      </div>
      <div className={tile}>
        <span className={cx(icon, "bg-violet-50 text-violet-700")} aria-hidden><Layers size={22} /></span>
        <div className="min-w-0">
          <p className="text-xs text-slate-500">{t("statLayers")}</p>
          <p className="text-2xl font-bold tabular-nums">{layers.toLocaleString()}</p>
          <p className="text-xs text-slate-500 truncate">{t("statAcrossProjects")}</p>
        </div>
      </div>
      {latest ? (
        <Link to={`/Grovi-cropmonitoring/projects/${latest.id}/${opensOnDashboard(latest) ? "dashboard" : "map"}`} className={cx(tile, "hover:border-emerald-400 hover:shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500")}>
          <span className={cx(icon, "bg-amber-50 text-amber-700")} aria-hidden><Clock size={22} /></span>
          <div className="min-w-0 flex-1">
            <p className="text-xs text-slate-500">{t("statLatest")}</p>
            <p className="font-bold truncate">{latest.name}</p>
            <p className="text-xs text-slate-500 truncate">{fmtDateTime(latest.updated_at, lang)}</p>
          </div>
          <ChevronRight size={18} className="text-slate-400 shrink-0" aria-hidden />
        </Link>
      ) : <div className={tile} />}
    </div>
  );
}

function ProjectsList() {
  const { t } = useT();
  const { hasPermission, user } = useAuth();
  // SPEC-B addendum 4: only a system admin creates projects (the server answers 403 to everyone else).
  const canCreate = user?.role === "admin";
  // No project open: the user menu and the drawer show the system role.
  const accountRole = user ? t(user.role === "admin" ? "role_admin" : "roleSystemUser") : undefined;
  const { confirm } = useFeedback();
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [deleting, setDeleting] = useState(false);
  const [deleteResults, setDeleteResults] = useState<DeleteResult[]>([]);
  const deletePending = useRef(false);
  const deletedIds = useRef(new Set<string>());
  const resultsRef = useRef<HTMLElement>(null);
  const { queue } = useProjectsApp();
  const navigate = useNavigate();
  const loading = usePageLoad(["shell"]);
  const busy = loading.shown;
  // The label is read when the load starts (a language change must not reload the list).
  const tRef = useRef(t);
  tRef.current = t;

  const load = useCallback(async () => {
    setError(null);
    try {
      const listed = await trackPending("shell", api.listProjects(), { label: tRef.current("ldProjects") });
      setProjects(listed.filter((project) => !deletedIds.current.has(project.id)));
    } catch (err) {
      setError(api.toApiError(err).message);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (deleteResults.length > 1 || deleteResults.some((result) => !result.error)) {
      resultsRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [deleteResults]);
  useDocumentTitle(`${t("projects")} · Grovi`);
  const projectName = (id: string) => projects?.find((p) => p.id === id)?.name;
  const canDelete = hasPermission("survey:create");
  const manageableProjects = canDelete ? (projects ?? []).filter(canManageProject) : [];
  const selectedProjects = manageableProjects.filter((project) => selectedIds.has(project.id));
  const deleteErrors = new Map(deleteResults.map(({ project, error }) => [project.id, error]));
  const ownProjects = (projects ?? []).filter(isOwnProject);
  const sharedProjects = (projects ?? []).filter((project) => !isOwnProject(project));

  const toggleSelection = (id: string) => {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectionMode = () => {
    setSelectedIds(new Set());
    setSelecting((active) => !active);
  };

  const deleteProjects = async (targets: ProjectSummary[]) => {
    if (deletePending.current || !canDelete || !targets.length || !targets.every(canManageProject)) return;
    deletePending.current = true;
    try {
      const ok = await confirm(t("deleteProjectsConfirmMessage"), {
        title: targets.length === 1 ? t("deleteProjectAction") : t("deleteProjectsConfirmTitle", { n: targets.length }),
        items: targets.map(projectLabel),
        danger: true,
        confirmLabel: t("delete"),
      });
      if (!ok) return;
      setDeleting(true);
      setDeleteResults([]);
      const results: DeleteResult[] = [];
      for (const project of targets) {
        try {
          await api.deleteProject(project.id);
          deletedIds.current.add(project.id);
          setProjects((previous) => previous?.filter((item) => item.id !== project.id) ?? null);
          results.push({ project });
        } catch (err) {
          results.push({ project, error: api.toApiError(err).message });
        }
      }
      setDeleteResults(results);
      setSelectedIds((previous) => new Set([...previous].filter((id) => !deletedIds.current.has(id))));
      if (results.every((result) => !result.error)) setSelecting(false);
    } finally {
      deletePending.current = false;
      setDeleting(false);
    }
  };

  return (
    <div className="pw-shell fixed inset-0 flex flex-col bg-slate-50 text-slate-900">
      <AppNav open={navOpen} onClose={() => setNavOpen(false)} role={accountRole} />
      <div role="banner" className="shrink-0 relative bg-white border-b border-slate-200 pt-[env(safe-area-inset-top)]">
        <div className="max-w-7xl mx-auto flex items-center gap-2 px-2 sm:px-4 h-14">
          <button type="button" className={btn.icon} onClick={() => setNavOpen(true)} aria-label={t("menu")}>
            <Menu size={22} />
          </button>
          <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0" aria-hidden>
            <FolderKanban size={20} />
          </div>
          <h1 className="text-lg font-bold truncate flex-1">{t("projects")}</h1>
          <UploadsPill />
          <QueuePill items={queue.items} syncing={queue.syncing} onOpen={() => setQueueOpen(true)} />
          <UserMenu role={accountRole} />
          <LanguageToggle />
        </div>
      </div>

      <LoadingAnnouncer shown={busy} page={t("loadingProjectsPage")} />
      <main className="flex-1 min-h-0 overflow-y-auto" aria-busy={busy || undefined}>
        <div className="max-w-7xl mx-auto px-4 py-5 pb-28 sm:pb-8 space-y-4">
          {!projects && <PageStatusRow load={loading} title={t("loadingPage", { page: t("loadingProjectsPage") })} />}
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm text-slate-600">{projects ? t("projectsTotal", { n: projects.length }) : "\u00a0"}</p>
            <div className="flex gap-2">
              {(manageableProjects.length > 0 || selecting) && (
                <button type="button" className={btn.secondary} disabled={deleting} onClick={toggleSelectionMode}>
                  {selecting ? t("cancel") : t("selectProjects")}
                </button>
              )}
              {!selecting && canCreate && (
                <button type="button" className={cx(btn.primary, "max-sm:hidden")} onClick={() => setCreateOpen(true)}>
                  <Plus size={18} /> {t("newProject")}
                </button>
              )}
            </div>
          </div>
          {projects && projects.length > 0 && <ProjectsSummary projects={projects} />}
          {error && <ErrorBox message={error} onRetry={load} />}
          {deleteResults.length > 0 && (
            <section ref={resultsRef} aria-label={t("projectDeleteResults")} className={cx(cardCls, "p-3")}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">{t("projectDeleteResults")}</h3>
                <button type="button" className={btn.icon} aria-label={t("close")} onClick={() => setDeleteResults([])}>
                  <X size={18} aria-hidden />
                </button>
              </div>
              <ul className="space-y-2 max-h-56 overflow-y-auto text-sm" aria-live="polite">
                {deleteResults.map(({ project, error: failure }) => (
                  <li key={project.id} className="flex items-start justify-between gap-2 px-1">
                    <span className="min-w-0 break-words">{projectLabel(project)}</span>
                    <span className={cx("shrink-0 font-semibold", failure ? "text-rose-800" : "text-emerald-800")}>
                      {t(failure ? "projectDeleteFailed" : "projectDeleteSucceeded")}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!projects && !error && <PlaceholderBlocks rows={3} />}
          {projects && projects.length === 0 && (
            <div className={cardCls}>
              <EmptyState
                icon={<FolderKanban size={24} />}
                title={t("noProjects")}
                hint={t(canCreate ? "noProjectsHint" : "noProjectsAskAdmin")}
                action={
                  canCreate && <button type="button" className={btn.primary} onClick={() => setCreateOpen(true)}>
                    <Plus size={18} /> {t("newProject")}
                  </button>
                }
              />
            </div>
          )}
          {projects && projects.length > 0 && (
            [
              { key: "own", title: t("myProjects"), items: ownProjects },
              { key: "shared", title: t("sharedWithMe"), items: sharedProjects },
            ].filter((group) => group.items.length > 0).map((group) => (
              <section key={group.key} aria-labelledby={`pl-${group.key}`} className="space-y-3 pt-1" data-testid={`projects-${group.key}`}>
                <h2 id={`pl-${group.key}`} className="flex items-center gap-2 text-base font-bold text-slate-800">
                  {group.key === "shared" ? <Users size={18} className="text-slate-500" aria-hidden /> : <FolderKanban size={18} className="text-slate-500" aria-hidden />}
                  {group.title}
                  <span className="text-sm font-semibold text-slate-500 tabular-nums">({group.items.length})</span>
                </h2>
                <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3" aria-busy={deleting}>
                  {group.items.map((project) => {
                    const manageable = canDelete && canManageProject(project);
                    return (
                      <ProjectListCard
                        key={project.id}
                        project={project}
                        busy={deleting}
                        onDelete={manageable && !selecting ? () => { void deleteProjects([project]); } : undefined}
                        selection={manageable && selecting ? {
                          checked: selectedIds.has(project.id),
                          onChange: () => toggleSelection(project.id),
                        } : undefined}
                        deleteError={deleteErrors.get(project.id)}
                      />
                    );
                  })}
                </ul>
              </section>
            ))
          )}
        </div>
      </main>

      {selecting ? (
        <div className="shrink-0 border-t border-slate-200 bg-white px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="max-w-7xl mx-auto flex justify-end">
            <button
              type="button"
              className={cx(btn.dangerSolid, "w-full sm:w-auto")}
              disabled={deleting || selectedProjects.length === 0}
              onClick={() => { void deleteProjects(selectedProjects); }}
            >
              <Trash2 size={18} aria-hidden />
              {deleting ? t("deletingProjects") : t("deleteSelectedProjects", { n: selectedProjects.length })}
            </button>
          </div>
        </div>
      ) : canCreate && (
        <div className="sm:hidden fixed inset-x-0 bottom-0 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] bg-gradient-to-t from-slate-50 via-slate-50/95 to-transparent">
          <button type="button" className={cx(btn.primary, "w-full text-base min-h-12")} onClick={() => setCreateOpen(true)}>
            <Plus size={20} /> {t("newProject")}
          </button>
        </div>
      )}

      {canCreate && <CreateProjectSheet open={createOpen} onClose={() => setCreateOpen(false)} />}
      <QueueSheet
        open={queueOpen}
        onClose={() => setQueueOpen(false)}
        items={queue.items}
        projectName={projectName}
        onEdit={(item) => {
          setQueueOpen(false);
          navigate(`/Grovi-cropmonitoring/projects/${item.project_id}/points?queued=${encodeURIComponent(item.client_id)}`);
        }}
      />
    </div>
  );
}

function CreateProjectSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useT();
  const navigate = useNavigate();
  const id = useId();
  const [template, setTemplate] = useState<"mae_kha" | null>("mae_kha");
  const [name, setName] = useState("คลองแม่ข่า");
  const [code, setCode] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    if (!name.trim()) {
      setNameError(t("required"));
      return;
    }
    setNameError(null);
    setBusy(true);
    try {
      const p = await api.createProject({
        name: name.trim(), code: code.trim() || null, description: description.trim() || null, template,
      });
      navigate(`/Grovi-cropmonitoring/projects/${p.id}/dashboard`);
    } catch (err) {
      const e = api.toApiError(err);
      // 403: only a system admin may create projects (SPEC-B addendum 4); say so calmly.
      setError(e.status === 403 ? t("createProjectAdminOnly") : e.message);
    } finally {
      setBusy(false);
    }
  };

  const option = (value: "mae_kha" | null, title: string, hint: string) => (
    <label
      className={cx(
        "flex items-start gap-3 rounded-2xl border p-3 cursor-pointer transition",
        template === value ? "border-emerald-500 bg-emerald-50 ring-1 ring-emerald-500" : "border-slate-300 bg-white hover:bg-slate-50",
      )}
    >
      <input
        type="radio"
        name={`${id}-tpl`}
        className="mt-1 w-5 h-5 accent-emerald-600"
        checked={template === value}
        onChange={() => {
          setTemplate(value);
          if (value === "mae_kha" && !name.trim()) setName("คลองแม่ข่า");
        }}
      />
      <span className="flex-1">
        <span className="block font-semibold text-slate-900">{title}</span>
        <span className="block text-sm text-slate-600">{hint}</span>
      </span>
    </label>
  );

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t("newProject")}
      footer={
        <div className="space-y-2">
          {error && <ErrorBox message={error} />}
          <div className="flex gap-2">
            <button type="button" className={cx(btn.secondary, "flex-1")} onClick={onClose}>
              {t("cancel")}
            </button>
            <button type="submit" form={`${id}-form`} className={cx(btn.primary, "flex-[2]")} disabled={busy}>
              {busy ? t("creating") : t("create")}
            </button>
          </div>
        </div>
      }
    >
      <form
        id={`${id}-form`}
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold text-slate-800 mb-2">{t("template")}</legend>
          {option("mae_kha", t("templateMaeKha"), t("templateMaeKhaHint"))}
          {option(null, t("templateBlank"), t("templateBlankHint"))}
        </fieldset>
        <Field label={t("projectName")} htmlFor={`${id}-name`} error={nameError}>
          <input id={`${id}-name`} data-autofocus className={inputCls} value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t("projectCode")} htmlFor={`${id}-code`} optional>
          <input id={`${id}-code`} className={inputCls} value={code} maxLength={50} onChange={(e) => setCode(e.target.value)} />
        </Field>
        <Field label={t("description")} htmlFor={`${id}-desc`} optional>
          <textarea id={`${id}-desc`} className={textareaCls} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
      </form>
    </Sheet>
  );
}

import { useCallback, useEffect, useId, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ChevronRight, FolderKanban, Layers, MapPin, Menu, Plus, Waves } from "lucide-react";
import * as api from "./projectsApi";
import type { ProjectSummary } from "./types";
import { useT } from "./strings";
import { fmtDate } from "./format";
import { AppNav, LanguageToggle } from "./components/AppNav";
import {
  btn, cardCls, cx, EmptyState, ErrorBox, Field, inputCls, LoadingBlock, Sheet, textareaCls,
} from "./components/ui";
import { QueuePill, QueueSheet, UploadsPill } from "./components/Activity";
import { useProjectsApp } from "./appState";
import { useDocumentTitle } from "./useDocumentTitle";
import "./projects.css";

export default function ProjectsListPage() {
  return <ProjectsList />;
}

function RoleBadge({ role }: { role: ProjectSummary["my_role"] }) {
  const { t } = useT();
  const tone =
    role === "viewer"
      ? "bg-slate-100 text-slate-700"
      : role === "contributor"
        ? "bg-teal-50 text-teal-800"
        : role === "editor"
          ? "bg-sky-50 text-sky-800"
          : "bg-emerald-50 text-emerald-800";
  return <span className={cx("text-xs font-semibold rounded-full px-2 py-0.5", tone)}>{t(`role_${role}` as "role_owner")}</span>;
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

function ProjectsList() {
  const { t, lang } = useT();
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const { queue } = useProjectsApp();
  const navigate = useNavigate();

  const load = useCallback(async () => {
    setError(null);
    try {
      setProjects(await api.listProjects());
    } catch (err) {
      setError(api.toApiError(err).message);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  useDocumentTitle(`${t("projects")} · Grovi`);
  const projectName = (id: string) => projects?.find((p) => p.id === id)?.name;

  return (
    <div className="pw-shell fixed inset-0 flex flex-col bg-slate-50 text-slate-900">
      <AppNav open={navOpen} onClose={() => setNavOpen(false)} />
      <div role="banner" className="shrink-0 bg-white border-b border-slate-200 pt-[env(safe-area-inset-top)]">
        <div className="max-w-5xl mx-auto flex items-center gap-2 px-2 sm:px-4 h-14">
          <button type="button" className={btn.icon} onClick={() => setNavOpen(true)} aria-label={t("menu")}>
            <Menu size={22} />
          </button>
          <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0" aria-hidden>
            <FolderKanban size={20} />
          </div>
          <h1 className="text-lg font-bold truncate flex-1">{t("projects")}</h1>
          <UploadsPill />
          <QueuePill items={queue.items} syncing={queue.syncing} onOpen={() => setQueueOpen(true)} />
          <LanguageToggle />
        </div>
      </div>

      <main className="flex-1 min-h-0 overflow-y-auto">
        <div className="max-w-5xl mx-auto px-4 py-5 pb-28 sm:pb-8 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-800">{t("myProjects")}</h2>
            <button type="button" className={cx(btn.primary, "max-sm:hidden")} onClick={() => setCreateOpen(true)}>
              <Plus size={18} /> {t("newProject")}
            </button>
          </div>
          {error && <ErrorBox message={error} onRetry={load} />}
          {!projects && !error && <LoadingBlock />}
          {projects && projects.length === 0 && (
            <div className={cardCls}>
              <EmptyState
                icon={<FolderKanban size={24} />}
                title={t("noProjects")}
                hint={t("noProjectsHint")}
                action={
                  <button type="button" className={btn.primary} onClick={() => setCreateOpen(true)}>
                    <Plus size={18} /> {t("newProject")}
                  </button>
                }
              />
            </div>
          )}
          {projects && projects.length > 0 && (
            <ul className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {projects.map((p) => (
                <li key={p.id}>
                  <Link
                    to={`/Grovi-cropmonitoring/projects/${p.id}/dashboard`}
                    className={cx(cardCls, "block p-4 hover:border-emerald-400 hover:shadow transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500")}
                  >
                    <div className="flex items-start gap-3">
                      <div className="w-11 h-11 rounded-xl bg-sky-50 text-sky-700 flex items-center justify-center shrink-0" aria-hidden>
                        <Waves size={22} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="font-bold text-slate-900 break-words">{p.name}</h3>
                          {p.code && <span className="text-xs font-mono text-slate-500">{p.code}</span>}
                        </div>
                        {p.description && <p className="text-sm text-slate-600 line-clamp-2 mt-0.5">{p.description}</p>}
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-2 text-xs text-slate-600">
                          <VisibilityBadge visibility={p.visibility ?? "shared"} />
                          <RoleBadge role={p.my_role} />
                          <span className="inline-flex items-center gap-1">
                            <MapPin size={13} /> {p.point_count} {t("points")}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Layers size={13} /> {p.layer_count} {t("layersCount")}
                          </span>
                          <span>
                            {t("updated")} {fmtDate(p.updated_at, lang)}
                          </span>
                        </div>
                      </div>
                      <ChevronRight size={20} className="text-slate-400 shrink-0 mt-2" aria-hidden />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </main>

      <div className="sm:hidden fixed inset-x-0 bottom-0 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] bg-gradient-to-t from-slate-50 via-slate-50/95 to-transparent">
        <button type="button" className={cx(btn.primary, "w-full text-base min-h-12")} onClick={() => setCreateOpen(true)}>
          <Plus size={20} /> {t("newProject")}
        </button>
      </div>

      <CreateProjectSheet open={createOpen} onClose={() => setCreateOpen(false)} />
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
      setError(api.toApiError(err).message);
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

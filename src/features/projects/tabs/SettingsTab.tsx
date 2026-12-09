import { useEffect, useId, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Globe, Lock, Plus, Route, Save, Trash2, UserPlus, X } from "lucide-react";
import * as api from "../projectsApi";
import type { Layer, MemberRole, ProjectSettings, ProjectVisibility, Segment } from "../types";
import { useT, type StringKey } from "../strings";
import { isHexColor } from "../format";
import { useWorkspace } from "../workspace";
import { btn, cardCls, cx, ErrorBox, Field, inputCls, Spinner, textareaCls, useFeedback } from "../components/ui";
import { isLineGeometry } from "../map/geometry";
import { CRS_OPTIONS, CenterlinePicker } from "./LayersTab";
import { mayWrite, roleLabelKey } from "../accessApi";

function Section({ title, children, footer }: { title: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <section className={cx(cardCls, "p-4 space-y-4")}>
      <h2 className="text-base font-bold text-slate-900">{title}</h2>
      {children}
      {footer && <div className="pt-1 flex flex-wrap gap-2 justify-end">{footer}</div>}
    </section>
  );
}

interface SegDraft {
  key: string;
  name: string;
  start: string;
  end: string;
  color: string;
}

const toDraft = (s: Segment): SegDraft => ({ key: s.key, name: s.name, start: String(s.start_m / 1000), end: String(s.end_m / 1000), color: s.color });

export default function SettingsTab() {
  const { t, lang } = useT();
  const { project, setProject, access, layers, noteError, reloadPoints } = useWorkspace();
  // SPEC-B section 2: the whole tab (info, centreline, segments, sharing, danger zone) is admin/owner
  // (can.manage_settings); members with can.manage_members. Nothing is written during View-as.
  const canEdit = mayWrite(access, "manage_settings");
  const canManage = canEdit;
  const canMembers = mayWrite(access, "manage_members");
  const { toast, confirm } = useFeedback();
  const navigate = useNavigate();
  const id = useId();
  const settings = project.settings;

  // ---- info
  const [name, setName] = useState(project.name);
  const [code, setCode] = useState(project.code ?? "");
  const [description, setDescription] = useState(project.description ?? "");
  const [infoBusy, setInfoBusy] = useState(false);

  // ---- settings
  const [segs, setSegs] = useState<SegDraft[]>(() => (settings.segments ?? []).map(toDraft));
  const [questions, setQuestions] = useState<string[]>(() => [0, 1, 2].map((i) => settings.key_questions?.[i] ?? ""));
  const [crs, setCrs] = useState(settings.default_crs ?? "EPSG:32647");
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  useEffect(() => {
    setSegs((settings.segments ?? []).map(toDraft));
    setQuestions([0, 1, 2].map((i) => settings.key_questions?.[i] ?? ""));
    setCrs(settings.default_crs ?? "EPSG:32647");
  }, [settings]);

  // ---- centerline
  const lineLayers = (layers ?? []).filter((l) => l.kind === "vector" && (l.geometry_types ?? []).some(isLineGeometry));
  const [pickLayer, setPickLayer] = useState<Layer | null>(null);
  const currentCl = settings.centerline ? layers?.find((l) => l.id === settings.centerline!.layer_id) : null;

  // ---- members
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<MemberRole>("editor");
  const [memberBusy, setMemberBusy] = useState(false);
  const [memberError, setMemberError] = useState<string | null>(null);

  // ---- delete
  const [confirmName, setConfirmName] = useState("");
  // ---- visibility
  const [visBusy, setVisBusy] = useState(false);
  const visibility: ProjectVisibility = project.visibility ?? "shared";

  const changeVisibility = async (next: ProjectVisibility) => {
    if (!canManage || visBusy || next === visibility) return;
    setVisBusy(true);
    try {
      const updated = await api.updateProject(project.id, { visibility: next });
      setProject({ ...project, ...updated });
      toast(t("saved"));
    } catch (err) {
      toast(noteError(err).message, "error");
    } finally {
      setVisBusy(false);
    }
  };

  const segErrors = useMemo(() => {
    const errs: Record<number, string> = {};
    let prevEnd = -Infinity;
    segs.forEach((s, i) => {
      const a = Number(s.start.replace(",", "."));
      const b = Number(s.end.replace(",", "."));
      const msgs: string[] = [];
      if (!s.name.trim()) msgs.push(t("segErrName"));
      if (!Number.isFinite(a) || !Number.isFinite(b) || a < 0 || b <= a) msgs.push(t("segErrOrder"));
      else if (a < prevEnd - 1e-9) msgs.push(t("segErrOverlap"));
      if (!isHexColor(s.color)) msgs.push(t("segErrColor"));
      if (Number.isFinite(b)) prevEnd = Math.max(prevEnd, b);
      if (msgs.length) errs[i] = msgs.join(" · ");
    });
    return errs;
  }, [segs, t]);

  const saveInfo = async () => {
    if (!name.trim()) return;
    setInfoBusy(true);
    try {
      const updated = await api.updateProject(project.id, { name: name.trim(), code: code.trim() || null, description: description.trim() || null });
      setProject({ ...project, ...updated });
      toast(t("saved"));
    } catch (err) {
      toast(noteError(err).message, "error");
    } finally {
      setInfoBusy(false);
    }
  };

  const saveSettings = async () => {
    setSettingsError(null);
    if (Object.keys(segErrors).length) {
      setSettingsError(t("fixErrors"));
      return;
    }
    const used = new Set<string>();
    const segments: Segment[] = [...segs]
      .sort((a, b) => Number(a.start) - Number(b.start))
      .map((s, i) => {
        let key = s.key || `s${i + 1}`;
        while (used.has(key)) key = `${key}_${i}`;
        used.add(key);
        return {
          key, name: s.name.trim(), color: s.color,
          start_m: Math.round(Number(s.start.replace(",", ".")) * 1000),
          end_m: Math.round(Number(s.end.replace(",", ".")) * 1000),
        };
      });
    const next: Partial<ProjectSettings> = { segments, key_questions: questions.map((q) => q.trim()), default_crs: crs };
    setSettingsBusy(true);
    try {
      const updated = await api.updateProject(project.id, { settings: next });
      setProject({ ...project, ...updated });
      toast(t("saved"));
    } catch (err) {
      setSettingsError(noteError(err).message);
    } finally {
      setSettingsBusy(false);
    }
  };

  // Chainage direction (upstream ↔ downstream): partial PATCH of settings.centerline; the server
  // recomputes every point's chainage, so reload points afterwards.
  const [reverseBusy, setReverseBusy] = useState(false);
  const [reverseError, setReverseError] = useState<string | null>(null);
  const setReverse = async (reverse: boolean) => {
    const cl = settings.centerline;
    if (!cl) return;
    setReverseBusy(true);
    setReverseError(null);
    try {
      const updated = await api.updateProject(project.id, {
        settings: { centerline: { layer_id: cl.layer_id, feature_index: cl.feature_index, reverse } },
      });
      setProject({ ...project, ...updated });
      await reloadPoints();
      toast(t("saved"));
    } catch (err) {
      setReverseError(noteError(err).message);
    } finally {
      setReverseBusy(false);
    }
  };

  // Unset the centerline: settings.centerline = null; the server clears every point's km.
  const [clearBusy, setClearBusy] = useState(false);
  const clearCenterline = async () => {
    if (!settings.centerline) return;
    if (!(await confirm(t("clearCenterlineConfirm", { name: currentCl?.name ?? t("centerline") }), { danger: true, confirmLabel: t("clearCenterline") }))) return;
    setClearBusy(true);
    setReverseError(null);
    try {
      const updated = await api.updateProject(project.id, { settings: { centerline: null } });
      setProject({ ...project, ...updated });
      await reloadPoints();
      toast(t("centerlineCleared"));
    } catch (err) {
      setReverseError(noteError(err).message);
    } finally {
      setClearBusy(false);
    }
  };

  const addMember = async () => {
    if (!email.trim()) return;
    setMemberBusy(true);
    setMemberError(null);
    try {
      const updated = await api.addMember(project.id, email.trim(), role);
      if (updated && typeof updated === "object" && "members" in updated) setProject({ ...project, ...updated });
      else setProject(await api.getProject(project.id));
      setEmail("");
    } catch (err) {
      setMemberError(noteError(err).message);
    } finally {
      setMemberBusy(false);
    }
  };

  const removeMember = async (userId: string, label: string) => {
    if (!(await confirm(t("confirmDelete", { name: label }), { danger: true, confirmLabel: t("removeMember") }))) return;
    try {
      await api.removeMember(project.id, userId);
      setProject({ ...project, members: project.members.filter((m) => m.user_id !== userId) });
    } catch (err) {
      toast(noteError(err).message, "error");
    }
  };

  const deleteProject = async () => {
    if (confirmName.trim() !== project.name) return;
    if (!(await confirm(t("confirmDelete", { name: project.name }), { danger: true, confirmLabel: t("delete") }))) return;
    try {
      await api.deleteProject(project.id);
      navigate("/Grovi-cropmonitoring/projects");
    } catch (err) {
      toast(noteError(err).message, "error");
    }
  };

  const ro = !canEdit;

  return (
    <div className="max-w-4xl mx-auto p-3 sm:p-5 space-y-4 pb-10">
      {ro && (
        <ErrorBox
          tone="warn"
          message={t("readOnlyHint")}
        />
      )}

      <Section title={t("visibilityTitle")}>
        {!canManage && <p className="text-sm text-slate-600">{t("visibilityOwnerOnly")}</p>}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5" role="radiogroup" aria-label={t("visibilityTitle")}>
          {(
            [
              {
                value: "shared" as ProjectVisibility,
                icon: Globe,
                title: t("visibilityShared"),
                hint: t("visibilitySharedWarn"),
                tone: "border-indigo-500 bg-indigo-50/70 ring-1 ring-indigo-500",
              },
              {
                value: "members" as ProjectVisibility,
                icon: Lock,
                title: t("visibilityMembers"),
                hint: t("visibilityMembersHint"),
                tone: "border-amber-500 bg-amber-50/70 ring-1 ring-amber-500",
              },
            ]
          ).map((opt) => {
            const Icon = opt.icon;
            const selected = visibility === opt.value;
            return (
              <label
                key={opt.value}
                className={cx(
                  "flex items-start gap-3 rounded-2xl border p-3 transition min-h-14",
                  canManage && !visBusy ? "cursor-pointer" : "cursor-not-allowed opacity-75",
                  selected ? opt.tone : "border-slate-300 bg-white hover:bg-slate-50",
                )}
              >
                <input
                  type="radio"
                  name={`${id}-vis`}
                  className="mt-1 w-5 h-5 accent-emerald-600 shrink-0"
                  checked={selected}
                  disabled={!canManage || visBusy}
                  onChange={() => changeVisibility(opt.value)}
                />
                <span className="flex-1 min-w-0">
                  <span className="flex items-center gap-1.5 font-semibold text-slate-900">
                    <Icon size={16} className="shrink-0" aria-hidden />
                    {opt.title}
                    {visBusy && selected && <Spinner size={14} />}
                  </span>
                  <span className="block text-xs text-slate-700 mt-0.5 leading-relaxed">{opt.hint}</span>
                </span>
              </label>
            );
          })}
        </div>
      </Section>

      <Section
        title={t("projectInfo")}
        footer={
          canEdit && (
            <button type="button" className={btn.primary} onClick={saveInfo} disabled={infoBusy || !name.trim()}>
              {infoBusy ? <Spinner size={18} /> : <Save size={18} />} {t("save")}
            </button>
          )
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2">
            <Field label={t("projectName")} htmlFor={`${id}-n`} error={!name.trim() ? t("required") : null}>
              <input id={`${id}-n`} className={inputCls} value={name} disabled={ro} maxLength={200} onChange={(e) => setName(e.target.value)} />
            </Field>
          </div>
          <Field label={t("projectCode")} htmlFor={`${id}-c`} optional>
            <input id={`${id}-c`} className={inputCls} value={code} disabled={ro} maxLength={50} onChange={(e) => setCode(e.target.value)} />
          </Field>
        </div>
        <Field label={t("description")} htmlFor={`${id}-d`} optional>
          <textarea id={`${id}-d`} className={textareaCls} rows={3} value={description} disabled={ro} onChange={(e) => setDescription(e.target.value)} />
        </Field>
      </Section>

      <Section title={t("centerlinePicker")}>
        {currentCl ? (
          <p className="text-sm text-slate-800 flex items-center gap-2">
            <Route size={18} className="text-sky-600 shrink-0" aria-hidden />
            <span>
              <b>{currentCl.name}</b> · {t("feature", { n: (settings.centerline?.feature_index ?? 0) + 1 })}
            </span>
          </p>
        ) : (
          <p className="text-sm text-slate-600">{t("noCenterline")}</p>
        )}
        {settings.centerline && (
          <div className="rounded-xl border border-slate-200 p-3 space-y-1">
            <label className={cx("flex items-center gap-3 min-h-11", (ro || reverseBusy) && "opacity-60")}>
              <input
                type="checkbox"
                role="switch"
                className="w-5 h-5 accent-emerald-600 shrink-0"
                checked={Boolean(settings.centerline.reverse)}
                disabled={ro || reverseBusy}
                onChange={(e) => setReverse(e.target.checked)}
              />
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-semibold text-slate-900">{t("reverseCenterline")}</span>
                <span className="block text-xs text-slate-600">{settings.centerline.reverse ? t("reverseOn") : t("reverseOff")}</span>
              </span>
              {reverseBusy && <Spinner size={16} />}
            </label>
            <p className="text-xs text-slate-500 pl-8">{t("reverseHint")}</p>
            {reverseError && <ErrorBox message={reverseError} />}
            {canEdit && (
              <div className="pt-2 mt-2 border-t border-slate-100">
                <button type="button" className={btn.danger} onClick={clearCenterline} disabled={ro || clearBusy} data-testid="clear-centerline">
                  {clearBusy ? <Spinner size={16} /> : <X size={16} />} {t("clearCenterline")}
                </button>
              </div>
            )}
          </div>
        )}
        {lineLayers.length === 0 ? (
          <p className="text-sm text-slate-500">{t("noLineLayers")}</p>
        ) : (
          canEdit && (
            <div className="flex flex-wrap gap-2">
              {lineLayers.map((l) => (
                <button key={l.id} type="button" className={cx(btn.secondary, settings.centerline?.layer_id === l.id && "border-sky-500 bg-sky-50")} onClick={() => setPickLayer(l)}>
                  <Route size={16} /> <span className="break-words text-left">{l.name}</span>
                </button>
              ))}
            </div>
          )
        )}
      </Section>

      <Section
        title={t("segmentsEditor")}
        footer={
          canEdit && (
            <button type="button" className={btn.primary} onClick={saveSettings} disabled={settingsBusy}>
              {settingsBusy ? <Spinner size={18} /> : <Save size={18} />} {t("save")}
            </button>
          )
        }
      >
        <ul className="space-y-3">
          {segs.map((s, i) => (
            <li key={i} className={cx("rounded-xl border p-3 space-y-2", segErrors[i] ? "border-rose-300 bg-rose-50/40" : "border-slate-200")}>
              <div className="grid grid-cols-[auto_1fr_auto] items-end gap-2">
                <label className="block">
                  <span className="sr-only">{t("color")}</span>
                  <input
                    type="color"
                    value={isHexColor(s.color) ? s.color : "#64748b"}
                    disabled={ro}
                    onChange={(e) => setSegs((prev) => prev.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)))}
                    className="w-11 h-11 rounded-xl border border-slate-300 p-1 bg-white"
                  />
                </label>
                <Field label={t("segName")} htmlFor={`${id}-sn${i}`}>
                  <input id={`${id}-sn${i}`} className={inputCls} value={s.name} disabled={ro} onChange={(e) => setSegs((prev) => prev.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                </Field>
                {canEdit && (
                  <button type="button" className={cx(btn.icon, "text-rose-700")} onClick={() => setSegs((prev) => prev.filter((_, j) => j !== i))} aria-label={`${t("delete")} ${s.name}`}>
                    <X size={20} />
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Field label={t("startKm")} htmlFor={`${id}-ss${i}`}>
                  <input id={`${id}-ss${i}`} className={inputCls} inputMode="decimal" value={s.start} disabled={ro} onChange={(e) => setSegs((prev) => prev.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)))} />
                </Field>
                <Field label={t("endKm")} htmlFor={`${id}-se${i}`}>
                  <input id={`${id}-se${i}`} className={inputCls} inputMode="decimal" value={s.end} disabled={ro} onChange={(e) => setSegs((prev) => prev.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)))} />
                </Field>
              </div>
              {segErrors[i] && (
                <p className="text-xs font-medium text-rose-700" role="alert">
                  {segErrors[i]}
                </p>
              )}
            </li>
          ))}
        </ul>
        {canEdit && (
          <button
            type="button"
            className={btn.secondary}
            onClick={() =>
              setSegs((prev) => {
                const last = prev[prev.length - 1];
                const start = last ? last.end : "0";
                const used = new Set(prev.map((p) => p.key));
                let n = prev.length + 1;
                while (used.has(`s${n}`)) n += 1;
                return [...prev, { key: `s${n}`, name: lang === "EN" ? `Segment ${n}` : `ช่วงที่ ${n}`, start, end: String(Number(start) + 1), color: "#64748b" }];
              })
            }
          >
            <Plus size={16} /> {t("addSegment")}
          </button>
        )}

        <div className="pt-2 space-y-3 border-t border-slate-100">
          <h3 className="text-sm font-bold text-slate-800">{t("keyQuestions")}</h3>
          {questions.map((q, i) => (
            <Field key={i} label={t("question", { n: i + 1 })} htmlFor={`${id}-q${i}`}>
              <input id={`${id}-q${i}`} className={inputCls} value={q} disabled={ro} onChange={(e) => setQuestions((prev) => prev.map((x, j) => (j === i ? e.target.value : x)))} />
            </Field>
          ))}
          <Field label={t("defaultCrs")} htmlFor={`${id}-crs`}>
            <select id={`${id}-crs`} className={inputCls} value={crs} disabled={ro} onChange={(e) => setCrs(e.target.value)}>
              {CRS_OPTIONS.filter((o) => o.value).map((o) => (
                <option key={o.value} value={o.value}>
                  {lang === "EN" ? o.en : o.th}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {settingsError && <ErrorBox message={settingsError} />}
      </Section>

      <Section title={t("members")}>
        {!canMembers && <p className="text-sm text-slate-600">{t("membersOwnerOnly")}</p>}
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
          {project.members.map((m) => {
            // Emails only when the server sends them (can.manage_members); "" = withheld (accessApi.normalizeProject).
            const who = m.name || m.email || t("memberEmailHidden");
            return (
              <li key={m.user_id} className="flex items-center gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-slate-900 truncate">{who}</div>
                  {m.name && m.email && <div className="text-xs text-slate-600 truncate">{m.email}</div>}
                </div>
                <span className="text-xs font-semibold rounded-full px-2 py-0.5 bg-slate-100 text-slate-700 shrink-0">{t(roleLabelKey(m.role, true))}</span>
                {canMembers && m.role !== "owner" && (
                  <button type="button" className={cx(btn.icon, "text-rose-700")} onClick={() => removeMember(m.user_id, who)} aria-label={`${t("removeMember")} ${who}`}>
                    <Trash2 size={18} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        {canMembers && (
          <form
            className="grid grid-cols-1 sm:grid-cols-[1fr_auto_auto] gap-2 items-end"
            onSubmit={(e) => {
              e.preventDefault();
              addMember();
            }}
          >
            <Field label={t("memberEmail")} htmlFor={`${id}-me`}>
              <input id={`${id}-me`} type="email" inputMode="email" autoComplete="off" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label={t("role")} htmlFor={`${id}-mr`}>
              <select id={`${id}-mr`} className={inputCls} value={role} onChange={(e) => setRole(e.target.value as MemberRole)}>
                <option value="admin">{t("roleProjectAdmin")}</option>
                <option value="editor">{t("role_editor")}</option>
                <option value="viewer">{t("role_viewer")}</option>
              </select>
            </Field>
            <button type="submit" className={btn.primary} disabled={memberBusy || !email.trim()}>
              {memberBusy ? <Spinner size={18} /> : <UserPlus size={18} />} {t("addMember")}
            </button>
          </form>
        )}
        {canMembers && <p className="text-xs text-slate-600 leading-relaxed">{t("memberRoleHint")}</p>}
        {memberError && <ErrorBox message={memberError} />}
      </Section>

      {canManage && (
        <Section title={t("dangerZone")}>
          <p className="text-sm text-slate-600">{t("deleteProjectHint")}</p>
          <div className="flex flex-col sm:flex-row gap-2 sm:items-end">
            <div className="flex-1">
              <Field label={t("typeToConfirm")} htmlFor={`${id}-del`}>
                <input id={`${id}-del`} className={inputCls} value={confirmName} onChange={(e) => setConfirmName(e.target.value)} placeholder={project.name} />
              </Field>
            </div>
            <button type="button" className={btn.dangerSolid} disabled={confirmName.trim() !== project.name} onClick={deleteProject}>
              <Trash2 size={18} /> {t("dangerZone")}
            </button>
          </div>
        </Section>
      )}

      {pickLayer && <CenterlinePicker layer={pickLayer} onClose={() => setPickLayer(null)} />}
    </div>
  );
}

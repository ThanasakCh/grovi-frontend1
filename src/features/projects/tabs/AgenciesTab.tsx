import { useCallback, useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { AlertTriangle, Building2, Check, ChevronDown, Loader2, Mail, Phone, Plus, Printer, Trash2, UserPlus, X } from "lucide-react";
import * as api from "../projectsApi";
import { backoffMs, isRetryable } from "../projectsApi";
import type { Agency, AgencyPayload, ChecklistStatus } from "../types";
import { useT, type StringKey } from "../strings";
import { useWorkspace } from "../workspace";
import { trackPending } from "../pending";
import { btn, cardCls, cx, EmptyState, ErrorBox, Field, inputCls, Sheet, textareaCls, useFeedback } from "../components/ui";
import { AppDatePicker } from "@/components/ui/AppDatePicker";
import { PlaceholderBlocks } from "../components/PageProgress";

const STATUSES: { value: ChecklistStatus; key: StringKey; on: string }[] = [
  { value: "pending", key: "st_pending", on: "bg-slate-700 border-slate-700 text-white" },
  { value: "requested", key: "st_requested", on: "bg-amber-500 border-amber-500 text-amber-950" },
  { value: "received", key: "st_received", on: "bg-emerald-600 border-emerald-600 text-white" },
  { value: "na", key: "st_na", on: "bg-slate-400 border-slate-400 text-white" },
];

type SaveState = "idle" | "saving" | "saved" | "error" | "invalid";

function payloadOf(a: Agency): AgencyPayload {
  return {
    name: a.name, short_name: a.short_name, visit_date: a.visit_date || null, visit_label: a.visit_label,
    contacts: a.contacts, key_answers: a.key_answers, agreements: a.agreements, notes: a.notes, checklist: a.checklist,
    sort_order: a.sort_order,
  };
}

export default function AgenciesTab() {
  const { t } = useT();
  // canEdit: editor and up (workspace access layer; agency writes are editor-level).
  const { project, canEdit, noteError } = useWorkspace();
  const { toast } = useFeedback();
  const [agencies, setAgencies] = useState<Agency[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [newShort, setNewShort] = useState("");
  const formId = useId();

  const load = useCallback(async () => {
    try {
      const list = await api.listAgencies(project.id);
      setAgencies(list.sort((a, b) => a.sort_order - b.sort_order));
      setError(null);
    } catch (err) {
      setError(noteError(err).message);
    }
  }, [project.id, noteError]);
  const tRef = useRef(t);
  tRef.current = t;
  useEffect(() => {
    trackPending("agencies", load(), { label: tRef.current("ldAgencies") });
  }, [load]);

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const allOpen = agencies && agencies.length > 0 && agencies.every((a) => expanded.has(a.id));

  const add = async () => {
    if (!newName.trim()) return;
    try {
      const template = agencies?.[0]?.checklist?.map((c) => ({ key: c.key, label: c.label, status: "pending" as const, note: "" })) ?? [];
      const created = await api.createAgency(project.id, {
        name: newName.trim(), short_name: newShort.trim() || null, contacts: [], key_answers: {}, checklist: template,
        sort_order: (agencies?.length ?? 0) + 1,
      });
      setAgencies((prev) => [...(prev ?? []), created]);
      setExpanded((prev) => new Set(prev).add(created.id));
      setAdding(false);
      setNewName("");
      setNewShort("");
    } catch (err) {
      toast(noteError(err).message, "error");
    }
  };

  const print = () => {
    flushSync(() => setExpanded(new Set((agencies ?? []).map((a) => a.id))));
    window.print();
  };

  return (
    <div className="max-w-6xl mx-auto p-3 sm:p-5 space-y-4 pb-10">
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <h2 className="text-base font-bold text-slate-900 mr-auto">{t("agenciesTitle")}</h2>
        {agencies && agencies.length > 0 && (
          <button type="button" className={btn.secondary} onClick={() => setExpanded(allOpen ? new Set() : new Set(agencies.map((a) => a.id)))}>
            {allOpen ? t("collapseAll") : t("expandAll")}
          </button>
        )}
        <button type="button" className={btn.secondary} onClick={print}>
          <Printer size={18} /> {t("print")}
        </button>
        {canEdit && (
          <button type="button" className={btn.primary} onClick={() => setAdding(true)}>
            <Plus size={18} /> {t("addAgency")}
          </button>
        )}
      </div>
      <h1 className="hidden print:block text-xl font-bold">
        {project.name} — {t("agenciesTitle")}
      </h1>
      {error && <ErrorBox message={error} onRetry={() => trackPending("agencies", load(), { label: t("ldAgencies") })} />}
      {!agencies && !error && <PlaceholderBlocks rows={3} />}
      {agencies && agencies.length === 0 && (
        <div className={cardCls}>
          <EmptyState icon={<Building2 size={22} />} title={t("noAgencies")} />
        </div>
      )}
      <ul className="space-y-3">
        {(agencies ?? []).map((a) => (
          <AgencyCard
            key={a.id}
            agency={a}
            open={expanded.has(a.id)}
            onToggle={() => toggle(a.id)}
            onRemoved={() => setAgencies((prev) => prev?.filter((x) => x.id !== a.id) ?? prev)}
          />
        ))}
      </ul>

      <Sheet
        open={adding}
        onClose={() => setAdding(false)}
        title={t("addAgency")}
        footer={
          <div className="flex gap-2">
            <button type="button" className={cx(btn.secondary, "flex-1")} onClick={() => setAdding(false)}>
              {t("cancel")}
            </button>
            <button type="submit" form={formId} className={cx(btn.primary, "flex-[2]")} disabled={!newName.trim()}>
              {t("add")}
            </button>
          </div>
        }
      >
        <form
          id={formId}
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <Field label={t("agencyName")} htmlFor={`${formId}-n`}>
            <input id={`${formId}-n`} data-autofocus className={inputCls} value={newName} onChange={(e) => setNewName(e.target.value)} />
          </Field>
          <Field label={t("shortName")} htmlFor={`${formId}-s`} optional>
            <input id={`${formId}-s`} className={inputCls} value={newShort} onChange={(e) => setNewShort(e.target.value)} />
          </Field>
        </form>
      </Sheet>
    </div>
  );
}

function AgencyCard({ agency, open, onToggle, onRemoved }: { agency: Agency; open: boolean; onToggle: () => void; onRemoved: () => void }) {
  const { t } = useT();
  // canEdit: editor and up (workspace access layer; agency writes are editor-level).
  const { project, canEdit, noteError } = useWorkspace();
  const { toast, confirm } = useFeedback();
  const [draft, setDraft] = useState<Agency>(agency);
  const [save, setSave] = useState<SaveState>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [retryAt, setRetryAt] = useState<number | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const retryTimer = useRef<number | undefined>(undefined);
  const latest = useRef(draft);
  latest.current = draft;
  const dirty = useRef(false);
  const inFlight = useRef(false);
  const failures = useRef(0);
  const idBase = useId();
  const questions = project.settings.key_questions ?? [];
  const nameInvalid = !draft.name.trim();

  // PATCHes for one agency are serialised: at most one in flight; edits made meanwhile are sent
  // (latest state only) right after it returns. Failed saves retry with backoff.
  const flushRef = useRef<() => Promise<void>>(async () => undefined);
  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    window.clearTimeout(retryTimer.current);
    if (!dirty.current || inFlight.current) return;
    if (!latest.current.name.trim()) {
      setSave("invalid"); // never send an empty name; the field shows why
      return;
    }
    inFlight.current = true;
    dirty.current = false;
    setSave("saving");
    setRetryAt(null);
    let ok = false;
    try {
      await api.updateAgency(project.id, agency.id, payloadOf(latest.current));
      ok = true;
      failures.current = 0;
      setSaveError(null);
      if (!dirty.current) setSave("saved");
    } catch (err) {
      const e = noteError(err);
      dirty.current = true;
      failures.current += 1;
      setSave("error");
      setSaveError(e.message);
      if (isRetryable(e) || e.status === 401) {
        const delay = backoffMs(failures.current, 2000, 60_000);
        setRetryAt(Date.now() + delay);
        retryTimer.current = window.setTimeout(() => flushRef.current(), delay);
      }
    } finally {
      inFlight.current = false;
    }
    if (ok && dirty.current) flushRef.current();
  }, [project.id, agency.id, noteError]);
  flushRef.current = flush;

  useEffect(() => {
    const onHide = () => flushRef.current();
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      window.clearTimeout(retryTimer.current);
      flushRef.current();
    };
  }, []);

  const update = (change: Partial<Agency>) => {
    if (!canEdit) return;
    const next = { ...latest.current, ...change };
    latest.current = next;
    setDraft(next);
    dirty.current = true;
    window.clearTimeout(timer.current);
    if (!next.name.trim()) {
      setSave("invalid");
      return;
    }
    if (save !== "error") setSave("saving");
    timer.current = window.setTimeout(() => flushRef.current(), 900);
  };

  const answered = [1, 2, 3].filter((i) => (draft.key_answers?.[`q${i}`] ?? "").trim()).length;
  const received = draft.checklist.filter((c) => c.status === "received").length;
  const docsTotal = draft.checklist.filter((c) => c.status !== "na").length;
  const remove = async () => {
    if (!(await confirm(t("confirmDelete", { name: draft.name }), { danger: true, confirmLabel: t("removeAgency") }))) return;
    try {
      await api.deleteAgency(project.id, agency.id);
      onRemoved();
    } catch (err) {
      toast(noteError(err).message, "error");
    }
  };

  const ro = !canEdit;

  return (
    <li className={cx(cardCls, "pw-print-card overflow-hidden")}>
      <div className="flex items-start gap-2 p-3 sm:p-4">
        <button type="button" onClick={onToggle} aria-expanded={open} className="flex-1 min-w-0 text-left flex items-start gap-3 min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-xl">
          <div className="w-10 h-10 rounded-xl bg-sky-50 text-sky-700 flex items-center justify-center shrink-0" aria-hidden>
            <Building2 size={20} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="font-bold text-slate-900 break-words leading-snug">{draft.name}</div>
            <div className="text-xs text-slate-600 mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5">
              {draft.visit_label && <span>{draft.visit_label}</span>}
              {draft.visit_date && <span>{draft.visit_date}</span>}
              <span className={answered >= 3 ? "text-emerald-700 font-semibold" : ""}>
                {t("answers")} {answered}/3
              </span>
              <span className={received === docsTotal && received > 0 ? "text-emerald-700 font-semibold" : ""}>
                {t("docsReceived")} {received}/{docsTotal}
              </span>
            </div>
          </div>
          <ChevronDown size={20} className={cx("text-slate-400 shrink-0 mt-2 transition-transform print:hidden", open && "rotate-180")} aria-hidden />
        </button>
        <SaveIndicator state={save} error={saveError} retryAt={retryAt} onRetry={() => { failures.current = 0; flush(); }} />
      </div>

      {open && (
        <div className="border-t border-slate-100 p-3 sm:p-4 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <Field label={t("agencyName")} htmlFor={`${idBase}-name`} error={nameInvalid && canEdit ? t("required") : null}>
              <input
                id={`${idBase}-name`}
                className={cx(inputCls, nameInvalid && "border-rose-500")}
                value={draft.name}
                maxLength={200}
                aria-invalid={nameInvalid}
                disabled={ro}
                onChange={(e) => update({ name: e.target.value })}
              />
            </Field>
            <Field label={t("shortName")} htmlFor={`${idBase}-short`}>
              <input id={`${idBase}-short`} className={inputCls} value={draft.short_name ?? ""} maxLength={100} disabled={ro} onChange={(e) => update({ short_name: e.target.value })} />
            </Field>
            <Field label={t("visitLabel")} htmlFor={`${idBase}-vl`}>
              <input id={`${idBase}-vl`} className={inputCls} value={draft.visit_label ?? ""} maxLength={100} disabled={ro} onChange={(e) => update({ visit_label: e.target.value })} />
            </Field>
            <Field label={t("visitDate")} htmlFor={`${idBase}-vd`}>
              <AppDatePicker id={`${idBase}-vd`} value={draft.visit_date ?? ""} disabled={ro} onChange={(v) => update({ visit_date: v || null })} data-testid="agency-visit-date" />
            </Field>
          </div>

          {/* contacts */}
          <section className="space-y-2">
            <h3 className="text-sm font-bold text-slate-800">{t("contacts")}</h3>
            {draft.contacts.length === 0 && <p className="text-sm text-slate-500">—</p>}
            <ul className="space-y-2">
              {draft.contacts.map((c, i) => (
                <li key={i} className="rounded-xl border border-slate-200 p-2 sm:p-3 space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                    {(["name", "role", "phone", "email"] as const).map((k) => (
                      <input
                        key={k}
                        className={inputCls}
                        aria-label={t(k === "name" ? "contactName" : k === "role" ? "contactRole" : k)}
                        placeholder={t(k === "name" ? "contactName" : k === "role" ? "contactRole" : k)}
                        type={k === "email" ? "email" : k === "phone" ? "tel" : "text"}
                        inputMode={k === "phone" ? "tel" : undefined}
                        value={c[k] ?? ""}
                        disabled={ro}
                        onChange={(e) => update({ contacts: draft.contacts.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)) })}
                      />
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {c.phone && (
                      <a className={btn.secondary} href={`tel:${c.phone.replace(/[^\d+]/g, "")}`}>
                        <Phone size={16} /> {c.phone}
                      </a>
                    )}
                    {c.email && (
                      <a className={btn.secondary} href={`mailto:${c.email}`}>
                        <Mail size={16} /> <span className="truncate max-w-[12rem]">{c.email}</span>
                      </a>
                    )}
                    {canEdit && (
                      <button type="button" className={cx(btn.ghost, "ml-auto text-rose-700 print:hidden")} onClick={() => update({ contacts: draft.contacts.filter((_, j) => j !== i) })}>
                        <X size={16} /> {t("delete")}
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            {canEdit && (
              <button type="button" className={cx(btn.secondary, "print:hidden")} onClick={() => update({ contacts: [...draft.contacts, { name: "", role: "", phone: "", email: "" }] })}>
                <UserPlus size={16} /> {t("addContact")}
              </button>
            )}
          </section>

          {/* key answers */}
          <section className="space-y-3">
            <h3 className="text-sm font-bold text-slate-800">{t("keyAnswers")}</h3>
            {[1, 2, 3].map((i) => (
              <Field key={i} label={`${i}. ${questions[i - 1] || t("question", { n: i })}`} htmlFor={`${idBase}-q${i}`}>
                <textarea
                  id={`${idBase}-q${i}`}
                  className={textareaCls}
                  rows={2}
                  value={draft.key_answers?.[`q${i}`] ?? ""}
                  disabled={ro}
                  onChange={(e) => update({ key_answers: { ...draft.key_answers, [`q${i}`]: e.target.value } })}
                />
              </Field>
            ))}
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <Field label={t("agreements")} htmlFor={`${idBase}-agr`}>
              <textarea id={`${idBase}-agr`} className={textareaCls} rows={3} value={draft.agreements ?? ""} disabled={ro} onChange={(e) => update({ agreements: e.target.value })} />
            </Field>
            <Field label={t("attendees")} htmlFor={`${idBase}-notes`}>
              <textarea id={`${idBase}-notes`} className={textareaCls} rows={3} value={draft.notes ?? ""} disabled={ro} onChange={(e) => update({ notes: e.target.value })} />
            </Field>
          </div>

          {/* checklist */}
          <section className="space-y-2">
            <h3 className="text-sm font-bold text-slate-800">
              {t("checklist")} ({received}/{docsTotal})
            </h3>
            <ol className="space-y-2">
              {draft.checklist.map((item, i) => (
                <li key={item.key || i} className="rounded-xl border border-slate-200 p-2.5 space-y-2">
                  <div className="flex items-start gap-2">
                    <span className="text-sm font-bold text-slate-500 w-6 shrink-0 tabular-nums">{i + 1}.</span>
                    <span className="text-sm text-slate-900 flex-1 min-w-0 break-words leading-snug">{item.label}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 pl-8" role="radiogroup" aria-label={item.label}>
                    {STATUSES.map((s) => {
                      const on = item.status === s.value;
                      return (
                        <button
                          key={s.value}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          disabled={ro}
                          onClick={() => update({ checklist: draft.checklist.map((x, j) => (j === i ? { ...x, status: s.value } : x)) })}
                          className={cx(
                            "min-h-11 px-3 rounded-full border text-sm font-medium inline-flex items-center gap-1",
                            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:cursor-default",
                            on ? s.on : "bg-white border-slate-300 text-slate-700 hover:bg-slate-50 print:hidden",
                          )}
                        >
                          {on && <Check size={14} aria-hidden />}
                          {t(s.key)}
                        </button>
                      );
                    })}
                  </div>
                  <div className="pl-8">
                    <input
                      className={cx(inputCls, "min-h-10 text-sm")}
                      placeholder={t("noteFor")}
                      aria-label={`${t("noteFor")}: ${item.label}`}
                      value={item.note ?? ""}
                      disabled={ro}
                      onChange={(e) => update({ checklist: draft.checklist.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)) })}
                    />
                  </div>
                </li>
              ))}
            </ol>
            {canEdit && <AddChecklistItem onAdd={(labelText) => update({ checklist: [...draft.checklist, { key: `c${Date.now()}`, label: labelText, status: "pending", note: "" }] })} />}
          </section>

          {canEdit && (
            <div className="pt-2 border-t border-slate-100 print:hidden">
              <button type="button" className={btn.danger} onClick={remove}>
                <Trash2 size={18} /> {t("removeAgency")}
              </button>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function AddChecklistItem({ onAdd }: { onAdd: (label: string) => void }) {
  const { t } = useT();
  const [value, setValue] = useState("");
  return (
    <form
      className="flex gap-2 print:hidden"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) {
          onAdd(value.trim());
          setValue("");
        }
      }}
    >
      <input className={inputCls} value={value} onChange={(e) => setValue(e.target.value)} placeholder={t("addChecklistItem")} aria-label={t("addChecklistItem")} />
      <button type="submit" className={btn.secondary} disabled={!value.trim()}>
        <Plus size={16} /> {t("add")}
      </button>
    </form>
  );
}

function SaveIndicator({
  state, error, retryAt, onRetry,
}: { state: SaveState; error: string | null; retryAt: number | null; onRetry: () => void }) {
  const { t } = useT();
  const [, tick] = useState(0);
  useEffect(() => {
    if (!retryAt) return;
    const timer = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [retryAt]);
  if (state === "idle") return null;
  const secs = retryAt ? Math.max(0, Math.ceil((retryAt - Date.now()) / 1000)) : null;
  return (
    <span className="shrink-0 text-xs font-semibold mt-3 print:hidden max-w-[45%] text-right" role="status" aria-live="polite">
      {state === "saving" && (
        <span className="inline-flex items-center gap-1 text-slate-500">
          <Loader2 size={13} className="animate-spin" /> {t("saving")}
        </span>
      )}
      {state === "saved" && (
        <span className="inline-flex items-center gap-1 text-emerald-700">
          <Check size={13} /> {t("saved")}
        </span>
      )}
      {state === "invalid" && (
        <span className="inline-flex items-center gap-1 text-amber-800">
          <AlertTriangle size={13} /> {t("notSavedInvalid")}
        </span>
      )}
      {state === "error" && (
        <span className="inline-flex flex-col items-end gap-0.5">
          <span className="inline-flex items-center gap-1 text-rose-700" title={error ?? undefined}>
            <AlertTriangle size={13} /> {secs !== null ? t("saveRetryIn", { s: secs }) : t("saveFailed")}
          </span>
          {error && secs === null && <span className="font-normal text-rose-700 break-words">{error}</span>}
          <button type="button" onClick={onRetry} className="text-rose-700 underline min-h-8">
            {t("saveNow")}
          </button>
        </span>
      )}
    </span>
  );
}

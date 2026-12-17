import { useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import * as api from "./api";
import type { AiPolicy, InterpSet } from "./types";
import { useIT, type IKey } from "./strings";
import { useInterp } from "./context";
import { btn, cx, Dialog, Field, inputCls, Notice } from "./ui";

const POLICIES: AiPolicy[] = ["after_answer", "off", "open"];

/** Create or edit a set (name, note, AI policy); delete from the edit view. */
export default function SetDialog({
  set,
  onClose,
  onSaved,
  onDeleted,
}: {
  set: InterpSet | null;
  onClose: () => void;
  onSaved: (s: InterpSet) => void;
  onDeleted?: (id: string) => void;
}) {
  const { t } = useIT();
  const { errText, toast } = useInterp();
  const [name, setName] = useState(set?.name ?? "");
  const [note, setNote] = useState(set?.note ?? "");
  const [policy, setPolicy] = useState<AiPolicy>(set?.ai_policy ?? "after_answer");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);

  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const s = set
        ? await api.updateSet(set.id, { name: name.trim(), note: note.trim(), ai_policy: policy })
        : await api.createSet({ name: name.trim(), note: note.trim() || undefined, ai_policy: policy });
      toast(t("setSaved"));
      onSaved(s);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const del = async () => {
    if (!set) return;
    setBusy(true);
    try {
      await api.deleteSet(set.id);
      onDeleted?.(set.id);
    } catch (e) {
      setErr(errText(e));
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={set ? t("setSettings") : t("newSet")}
      onClose={onClose}
      testId="set-dialog"
      footer={
        <>
          {set && !confirmDel && (
            <button type="button" className={cx(btn.danger, "mr-auto")} onClick={() => setConfirmDel(true)} disabled={busy} data-testid="set-delete">
              <Trash2 size={16} aria-hidden /> {t("deleteSet")}
            </button>
          )}
          <button type="button" className={btn.secondary} onClick={onClose}>{t("cancel")}</button>
          <button type="button" className={btn.primary} onClick={save} disabled={busy || !name.trim() || name.trim().length > 120} data-testid="set-save">
            {busy && <Loader2 size={16} className="animate-spin" aria-hidden />} {t("save")}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={t("setName")} htmlFor="set-name">
          <input id="set-name" className={inputCls} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder={t("setNamePh")} autoComplete="off" />
        </Field>
        <Field label={t("setNote")} htmlFor="set-note">
          <textarea id="set-note" className={cx(inputCls, "py-2 min-h-20")} value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} placeholder={t("setNotePh")} />
        </Field>
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold mb-1.5">{t("aiPolicy")}</legend>
          {POLICIES.map((p) => (
            <label
              key={p}
              className={cx(
                "flex gap-3 rounded-xl border px-3 py-2.5 cursor-pointer transition-colors duration-150",
                policy === p ? "border-[var(--ip-primary)] bg-[var(--ip-primary-tint)]" : "border-[var(--ip-line-strong)] hover:bg-[var(--ip-hover)]",
              )}
            >
              <input type="radio" name="policy" value={p} checked={policy === p} onChange={() => setPolicy(p)} className="mt-1.5 w-4 h-4 accent-[var(--ip-primary)]" data-testid={`policy-${p}`} />
              <span>
                <span className="block text-[15px] font-semibold">{t(`policy_${p}` as IKey)}</span>
                <span className="block text-[13px] leading-relaxed text-[var(--ip-muted)]">{t(`policyHint_${p}` as IKey)}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <Notice tone="warn">{t("setStandingNote")}</Notice>
        {set && set.ai_policy !== "off" && policy === "off" && <Notice tone="info">{t("policyOffWarn")}</Notice>}
        {confirmDel && set && (
          <Notice
            tone="error"
            action={
              <div className="flex gap-2">
                <button type="button" className={btn.secondary} onClick={() => setConfirmDel(false)}>{t("cancel")}</button>
                <button type="button" className={cx(btn.primary, "bg-[var(--ip-danger)] hover:bg-[#8f1c13]")} onClick={del} disabled={busy} data-testid="set-delete-confirm">
                  {t("delete")}
                </button>
              </div>
            }
          >
            {t("deleteSetConfirm", { name: set.name, n: set.counts.items })}
          </Notice>
        )}
        {err && <Notice tone="error">{err}</Notice>}
      </div>
    </Dialog>
  );
}

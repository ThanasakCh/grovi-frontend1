import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, CheckCheck, Loader2, Pencil } from "lucide-react";
import type { ClassList, Item } from "./types";
import CropPicker from "./CropPicker";
import {
  CONFIDENCES,
  NO_FIELD_KEYS,
  VISIBILITIES,
  currentStep,
  isComplete,
  keyChoice,
  setConfidence,
  setCrop,
  setField,
  setNote,
  setVisibility,
  stepDone,
  stepsFor,
  type Draft,
  type Step,
} from "./logic/answerFlow";
import { classLabel } from "./logic/classSearch";
import { fmtDateTime, useIT, type IKey } from "./strings";
import { btn, cx, Notice } from "./ui";

export interface ConflictState {
  server: Item;
}

const isTyping = (el: Element | null) => {
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (el as HTMLElement).isContentEditable;
};

/**
 * The answer, in the order of the job: 1 field present, 2 visibility, 3 crop, 4 confidence, note; then
 * "บันทึกและไปภาพถัดไป". Keyboard first on desktop (numbers, Enter), large buttons on touch.
 */
export default function AnswerPanel({
  item,
  classes,
  draft,
  setDraft,
  saving,
  onSave,
  conflict,
  onConflict,
  desktop,
  keysActive,
}: {
  item: Item;
  classes: ClassList;
  draft: Draft;
  setDraft: (d: Draft) => void;
  saving: boolean;
  onSave: (next: boolean, status?: "checked") => void;
  conflict: ConflictState | null;
  onConflict: (keepMine: boolean) => void;
  desktop: boolean;
  /** Keyboard shortcuts only while no dialog is open. */
  keysActive: boolean;
}) {
  const { t, lang } = useIT();
  const [open, setOpen] = useState<Step | null>(null);
  const picker = useRef<{ pickNumber: (n: number) => boolean; focus: () => void } | null>(null);
  const note = useRef<HTMLTextAreaElement>(null);
  const active: Step = open ?? currentStep(draft);
  const complete = isComplete(draft);

  // A new item starts at its first open step.
  useEffect(() => setOpen(null), [item.id]);

  const choose = (d: Draft) => {
    setDraft(d);
    setOpen(null);
  };

  useEffect(() => {
    if (!keysActive) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTyping(document.activeElement)) return;
      if (e.key === "Enter") {
        if (complete && !saving) {
          e.preventDefault();
          onSave(true);
        }
        return;
      }
      if (active === "crop" && /^[1-9]$/.test(e.key)) {
        if (picker.current?.pickNumber(Number(e.key))) e.preventDefault();
        return;
      }
      const d = keyChoice(active, e.key, draft);
      if (d) {
        e.preventDefault();
        choose(d);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const steps = stepsFor(draft);
  const num = (s: Step) => steps.indexOf(s) + 1;
  const visLabel = (v: string | null) => (v ? t(`vis_${v}` as IKey) : "–");
  const confLabel = (v: string | null) => (v ? t(`conf_${v}` as IKey) : "–");
  const fieldLabel = (v: boolean | null) => (v === null ? "–" : v ? t("yes") : t("no"));
  const summary = (s: Step): string => {
    switch (s) {
      case "field":
        return fieldLabel(draft.field_present);
      case "visibility":
        return visLabel(draft.visibility);
      case "crop":
        return classLabel(classes, draft.crop_key, lang);
      case "confidence":
        return confLabel(draft.confidence);
      default:
        return draft.human_note;
    }
  };
  const title = (s: Step) =>
    s === "field" ? t("q1") : s === "visibility" ? t("q2") : s === "crop" ? (draft.field_present === false ? t("q3NoField") : t("q3")) : s === "confidence" ? t("q4") : t("qNote");

  const choice = (selected: boolean, label: string, onClick: () => void, key: string | null, testId: string) => (
    <button
      key={testId}
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      data-testid={testId}
      className={cx(
        "flex items-center gap-3 rounded-xl border px-3 text-left font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)]",
        desktop ? "min-h-11 text-[15px]" : "min-h-12 text-base",
        selected ? "border-[var(--ip-primary)] bg-[var(--ip-primary-tint)] text-[var(--ip-primary-press)]" : "border-[var(--ip-line-strong)] bg-white hover:bg-[var(--ip-hover)]",
      )}
    >
      {key && desktop && <kbd className="w-6 h-6 shrink-0 rounded-md bg-[var(--ip-press)] text-[12px] font-bold flex items-center justify-center font-sans not-italic">{key}</kbd>}
      <span className="flex-1">{label}</span>
      {selected && <Check size={18} aria-hidden />}
    </button>
  );

  const body = (s: Step): ReactNode => {
    switch (s) {
      case "field":
        return (
          <div className="grid grid-cols-2 gap-2">
            {choice(draft.field_present === true, t("yes"), () => choose(setField(draft, true)), "1", "ans-field-yes")}
            {choice(draft.field_present === false, t("no"), () => choose(setField(draft, false)), "2", "ans-field-no")}
          </div>
        );
      case "visibility":
        return (
          <div className="grid gap-2">
            {VISIBILITIES.map((v, i) => choice(draft.visibility === v, t(`vis_${v}` as IKey), () => choose(setVisibility(draft, v)), String(i + 1), `ans-vis-${v}`))}
          </div>
        );
      case "crop":
        return (
          <CropPicker
            classes={classes}
            value={draft.crop_key}
            onPick={(k) => choose(setCrop(draft, k))}
            firstKeys={draft.field_present === false ? NO_FIELD_KEYS : undefined}
            autoFocus={desktop}
            handleRef={picker}
            maxHeight={desktop ? "max-h-[min(22rem,40vh)]" : "max-h-[50vh]"}
          />
        );
      case "confidence":
        return (
          <div className="grid grid-cols-3 gap-2">
            {CONFIDENCES.map((c, i) => choice(draft.confidence === c, t(`conf_${c}` as IKey), () => choose(setConfidence(draft, c)), String(i + 1), `ans-conf-${c}`))}
          </div>
        );
      case "note":
        return (
          <textarea
            ref={note}
            id="ip-note"
            value={draft.human_note}
            onChange={(e) => setDraft(setNote(draft, e.target.value))}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && desktop) {
                e.preventDefault();
                if (complete && !saving) onSave(true);
              }
            }}
            rows={2}
            maxLength={2000}
            placeholder={t("notePh")}
            aria-label={t("qNote")}
            className="w-full rounded-xl border border-[var(--ip-line-strong)] bg-white px-3 py-2 text-base leading-relaxed focus:outline-none focus:border-[var(--ip-primary)] focus:ring-2 focus:ring-[var(--ip-primary)]/25"
            data-testid="ans-note"
          />
        );
    }
  };

  const missing = steps.filter((s) => s !== "note" && !stepDone(draft, s)).map(title);

  return (
    <section aria-label={t("q1")} className="space-y-2" data-testid="answer-panel">
      {conflict && (
        <Notice
          tone="warn"
          testId="conflict"
          action={
            <div className="flex flex-wrap gap-2">
              <button type="button" className={btn.primary} onClick={() => onConflict(true)} data-testid="conflict-mine">
                {t("conflictKeepMine")}
              </button>
              <button type="button" className={btn.secondary} onClick={() => onConflict(false)} data-testid="conflict-server">
                {t("conflictTakeServer")}
              </button>
            </div>
          }
        >
          <p className="font-semibold">{t("conflictTitle")}</p>
          <p>
            {t("conflictServer", {
              what: [
                fieldLabel(conflict.server.answer?.field_present ?? null),
                visLabel(conflict.server.answer?.visibility ?? null),
                classLabel(classes, conflict.server.answer?.crop_key, lang),
                confLabel(conflict.server.answer?.confidence ?? null),
              ].join(", "),
            })}
          </p>
        </Notice>
      )}
      <ol className="space-y-2">
        {steps.map((s) => {
          const isActive = s === active;
          const done = stepDone(draft, s);
          return (
            <li key={s} className={cx("rounded-2xl border bg-white", isActive ? "border-[var(--ip-line-strong)] shadow-[0_1px_3px_rgba(15,30,45,0.08)]" : "border-[var(--ip-line)]")} data-testid={`step-${s}`} data-active={isActive}>
              <div className="flex items-center gap-2 px-3 pt-2.5 pb-2">
                <span
                  className={cx(
                    "w-6 h-6 shrink-0 rounded-full text-[12px] font-bold flex items-center justify-center",
                    done && s !== "note" ? "bg-[var(--ip-primary)] text-white" : isActive ? "bg-[var(--ip-ink)] text-white" : "bg-[var(--ip-press)] text-[var(--ip-muted)]",
                  )}
                  aria-hidden
                >
                  {done && s !== "note" ? <Check size={14} /> : num(s)}
                </span>
                <h3 className={cx("flex-1 text-[15px] leading-snug", isActive ? "font-bold" : "font-semibold text-[var(--ip-muted)]")}>{title(s)}</h3>
                {!isActive && (
                  <button
                    type="button"
                    onClick={() => setOpen(s)}
                    className="inline-flex items-center gap-1.5 min-h-11 -my-2 px-2 rounded-lg text-[15px] font-semibold text-[var(--ip-ink)] hover:bg-[var(--ip-hover)] max-w-[60%]"
                    aria-label={`${t("change")} ${title(s)}`}
                    data-testid={`edit-${s}`}
                  >
                    <span className="truncate">{s === "note" ? draft.human_note || "–" : summary(s)}</span>
                    <Pencil size={14} className="shrink-0 text-[var(--ip-faint)]" aria-hidden />
                  </button>
                )}
              </div>
              {isActive && <div className="px-3 pb-3">{body(s)}</div>}
            </li>
          );
        })}
      </ol>

      <div className={cx("space-y-2", !desktop && "sticky bottom-0 -mx-3 px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-[var(--ip-ground)] border-t border-[var(--ip-line)] z-10")}>
        {!complete && missing.length > 0 && <p className="text-[13px] text-[var(--ip-muted)]">{t("needMore", { what: missing.join(", ") })}</p>}
        <div className="grid gap-2">
          <button type="button" className={cx(btn.primary, "w-full", !desktop && "min-h-12 text-base")} disabled={!complete || saving} onClick={() => onSave(true)} data-testid="save-next">
            {saving ? <Loader2 size={18} className="animate-spin" aria-hidden /> : null}
            {saving ? t("saving") : t("saveNext")}
            {desktop && !saving && <kbd className="ml-1 rounded bg-white/20 px-1.5 text-[12px] font-sans">Enter</kbd>}
          </button>
          <button
            type="button"
            className={cx(btn.ghost, "w-full text-[14px]", item.status === "checked" && "text-[var(--ip-primary)]")}
            disabled={!complete || saving}
            onClick={() => onSave(false, "checked")}
            title={t("markChecked")}
            aria-label={t("markChecked")}
            data-testid="mark-checked"
          >
            <CheckCheck size={18} aria-hidden />
            <span>{item.status === "checked" ? t("isChecked") : t("markChecked")}</span>
          </button>
        </div>
        {item.answer?.answered_at && <p className="text-[12px] text-[var(--ip-muted)]">{t("answeredBy", { at: fmtDateTime(item.answer.answered_at, lang) })}</p>}
        {desktop && <p className="text-[12px] text-[var(--ip-faint)] leading-relaxed">{t("keysHint")}</p>}
      </div>
    </section>
  );
}

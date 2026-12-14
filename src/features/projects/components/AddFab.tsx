// One "add" control for the map and the points list (owner, set B round 3, after the two big buttons read as
// bulky): a round emerald "+" button that opens a small speed dial with the two jobs (survey point, problem
// report), each a white label chip + a round icon in the job colour. A role with only one job gets a compact
// extended button for it instead (contributor: "แจ้งปัญหา"); a role with none gets nothing.
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { Pentagon, Plus } from "lucide-react";
import { useT } from "../strings";
import { cx } from "./ui";
import { JOB_STYLE, type Job } from "../points/jobStyle";

// "area" (วาดพื้นที่, 2026-12-14): the third job on the map only, sky blue like the drawing banner.
export type FabJob = Job | "area";
const ICON: Record<FabJob, typeof Plus> = { survey: JOB_STYLE.survey.Icon, report: JOB_STYLE.report.Icon, area: Pentagon };
const ROUND: Record<FabJob, string> = {
  area: "bg-sky-700 group-hover:bg-sky-800 group-active:bg-sky-900",
  survey: "bg-emerald-600 group-hover:bg-emerald-700 group-active:bg-emerald-800",
  report: "bg-orange-700 group-hover:bg-orange-800 group-active:bg-orange-900",
};
const RING: Record<FabJob, string> = {
  area: "group-focus-visible:ring-sky-500",
  survey: "group-focus-visible:ring-emerald-500",
  report: "group-focus-visible:ring-orange-500",
};

export function AddFab({
  jobs, onPick, testIds, className, style, compact = false,
}: {
  /** The jobs this role may start, in menu order (nearest the button first). */
  jobs: readonly FabJob[];
  onPick: (job: FabJob) => void;
  /** data-testid of the round button and of each job action. */
  testIds: { fab: string; survey: string; report: string; area?: string };
  className?: string;
  /** 48 px instead of 56 px (the points list, where the button sits beside the cards). */
  compact?: boolean;
  style?: CSSProperties;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const fab = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const label = (j: FabJob) => t(j === "survey" ? "fabSurvey" : j === "area" ? "fabArea" : "rfAdd");

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) fab.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
        return;
      }
      const items = Array.from(menu.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []);
      const i = items.indexOf(document.activeElement as HTMLElement);
      // The first item sits nearest the button (the list grows upwards): Up = next, Down = previous.
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        const step = e.key === "ArrowUp" ? 1 : -1;
        items[(i + step + items.length) % items.length]?.focus();
      } else if (e.key === "Home" || e.key === "End") {
        e.preventDefault();
        items[e.key === "Home" ? 0 : items.length - 1]?.focus();
      } else if (e.key === "Tab") {
        // Tab moves through the actions and the button, then closes the menu.
        if (i === -1 && document.activeElement !== fab.current) return;
        e.preventDefault();
        const ring = [...items, fab.current!];
        const at = i === -1 ? items.length : i;
        ring[(at + (e.shiftKey ? -1 : 1) + ring.length) % ring.length]?.focus();
      }
    };
    // A press anywhere outside the menu and the button (also outside the scrim, e.g. the page header) closes it.
    const onDown = (e: PointerEvent) => {
      const n = e.target as Node;
      if (!menu.current?.contains(n) && !fab.current?.contains(n)) setOpen(false);
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onDown, true);
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!jobs.length) return null;

  if (jobs.length === 1) {
    const j = jobs[0];
    const Icon = ICON[j];
    return (
      <div className={className} style={style}>
        <button
          type="button"
          onClick={() => onPick(j)}
          data-testid={testIds[j]}
          className={cx(
            "inline-flex items-center gap-2 h-12 pl-4 pr-5 rounded-full text-white text-[15px] font-semibold",
            "shadow-[0_6px_16px_-4px_rgba(15,23,42,0.35)] transition-[background-color,transform] duration-150 active:scale-[0.97]",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 motion-reduce:transition-none",
            j === "survey" ? "bg-emerald-600 hover:bg-emerald-700 focus-visible:ring-emerald-500" : "bg-orange-700 hover:bg-orange-800 focus-visible:ring-orange-500",
          )}
        >
          <Icon size={20} aria-hidden /> {label(j)}
        </button>
      </div>
    );
  }

  return (
    <>
      {open && (
        // Light scrim over the map / list (same stacking context as the button); the map stays readable.
        <div className="fixed inset-0 z-[40] bg-slate-900/15 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-150" onClick={() => close(false)} aria-hidden data-testid="add-fab-scrim" />
      )}
      <div className={cx("z-[41] flex flex-col items-end", className)} style={style}>
        {open && (
          <div
            ref={menu}
            id={menuId}
            role="menu"
            aria-label={t("fabAdd")}
            className="absolute bottom-full right-0 mb-3 flex w-max flex-col-reverse items-end gap-3"
          >
            {jobs.map((j, i) => {
              const Icon = ICON[j];
              return (
                <button
                  key={j}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  onClick={() => {
                    setOpen(false);
                    onPick(j);
                  }}
                  data-testid={testIds[j] ?? `add-${j}`}
                  className="group flex items-center gap-3 pr-1.5 focus-visible:outline-none motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-95 motion-safe:slide-in-from-bottom-1"
                  style={{ animationDuration: "160ms", animationDelay: `${i * 30}ms`, animationFillMode: "both" }}
                >
                  <span className="rounded-full bg-white px-3 py-1.5 text-sm font-semibold text-slate-800 shadow-[0_2px_8px_-2px_rgba(15,23,42,0.3)] ring-1 ring-slate-900/5 group-hover:bg-slate-50">
                    {label(j)}
                  </span>
                  <span
                    className={cx(
                      "inline-flex h-11 w-11 items-center justify-center rounded-full text-white shadow-[0_4px_12px_-3px_rgba(15,23,42,0.4)] transition-colors",
                      "ring-offset-2 group-focus-visible:ring-2",
                      ROUND[j],
                      RING[j],
                    )}
                    aria-hidden
                  >
                    <Icon size={20} />
                  </span>
                </button>
              );
            })}
          </div>
        )}
        <button
          ref={fab}
          type="button"
          onClick={() => (open ? close() : setOpen(true))}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          aria-label={open ? t("fabClose") : t("fabAddPoint")}
          data-testid={testIds.fab}
          className={cx(
            "inline-flex items-center justify-center rounded-full text-white transition-colors duration-150",
            compact ? "h-12 w-12" : "h-14 w-14",
            "shadow-[0_8px_20px_-6px_rgba(4,120,87,0.55),0_2px_6px_-1px_rgba(15,23,42,0.25)]",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2",
            open ? "bg-slate-800 hover:bg-slate-900" : "bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800",
          )}
        >
          <Plus size={compact ? 22 : 26} strokeWidth={2.5} aria-hidden className={cx("transition-transform duration-200 motion-reduce:transition-none", open && "rotate-45")} />
        </button>
      </div>
    </>
  );
}

import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import type { T } from "./strings";

/** One place people can go to straight from the plan. */
export interface Stop {
  id: string;
  name: string;
  km?: string;
  /** Plan coordinates: metres east, north. */
  at: [number, number];
}

/** The plan, large, with its fixed stops: pick one on the plan or in the list. Lies over the picture, closes with X, Escape or a choice. */
export default function PlanPanel({ t, title, plan, stops, here, onPick, onClose }: { t: T; title: string; plan: ReactNode; stops: Stop[]; here?: string; onPick: (id: string) => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => close.current?.focus(), []);
  return (
    <div className="absolute inset-0 z-20 flex items-start sm:items-center justify-center p-3 bg-[#0b1326]/55" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={`${t("map")}: ${title}`}
        data-testid="walk-map"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            onClose();
          }
          if (e.key !== "Tab") return;
          const all = box.current?.querySelectorAll<HTMLElement>("button");
          if (!all?.length) return;
          const edge = e.shiftKey ? all[0] : all[all.length - 1];
          if (document.activeElement !== edge) return;
          e.preventDefault();
          (e.shiftKey ? all[all.length - 1] : all[0]).focus();
        }}
        className="max-h-full w-full sm:w-auto flex flex-col rounded-2xl bg-white border border-[#dde2e8] overflow-hidden"
      >
        <div className="flex items-center gap-3 pl-4 pr-2 py-2 border-b border-[#dde2e8]">
          <h2 className="min-w-0 flex-1 text-[17px] font-semibold leading-snug">{title}</h2>
          <button ref={close} type="button" onClick={onClose} aria-label={t("closeMap")} title={t("closeMap")} data-testid="walk-map-close" className="shrink-0 w-11 h-11 rounded-xl flex items-center justify-center hover:bg-[#eef2f6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563c9]">
            <X size={22} aria-hidden />
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain flex flex-col sm:flex-row gap-3 p-3">
          <div className="self-center sm:self-start shrink-0">{plan}</div>
          <div className="sm:w-72">
            <p className="px-2 pb-1 text-[15px] leading-normal text-[#546173]">{t("pickStop")}</p>
            <ol>
              {stops.map((s, i) => (
                <li key={s.id}>
                  <button type="button" onClick={() => onPick(s.id)} aria-current={s.id === here ? "location" : undefined} data-testid="walk-stop" className={`w-full min-h-11 px-2 py-1.5 rounded-xl flex items-center gap-3 text-left text-[15px] leading-normal hover:bg-[#eef2f6] active:bg-[#e3e8ee] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#2563c9] ${s.id === here ? "font-semibold bg-[#e4f1ec]" : ""}`}>
                    <span aria-hidden className="shrink-0 w-7 h-7 rounded-full bg-[#0f6b4f] text-white text-[14px] font-semibold tabular-nums flex items-center justify-center">{i + 1}</span>
                    <span className="min-w-0 flex-1">{s.name}</span>
                    {s.km && <span className="shrink-0 text-[14px] text-[#546173] tabular-nums">{s.km}</span>}
                  </button>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
}

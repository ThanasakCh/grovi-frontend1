// The two jobs staff do on a project map, kept apart everywhere they appear (owner feedback, set B round 3):
// "จุดสำรวจ" (survey point, emerald, map pin) and "แจ้งปัญหา" (problem report, orange, megaphone).
// Entry buttons, the placing banner, the crosshair, the placing panel and the form headers all take these.
import type { ReactNode } from "react";
import { MapPin, Megaphone } from "lucide-react";
import { btn, cx } from "../components/ui";

export type Job = "survey" | "report";

export const JOB_STYLE: Record<Job, {
  Icon: typeof MapPin;
  /** Solid button (white text, at least 3.7:1 / 5.2:1). */
  button: string;
  /** Banner and other solid surfaces. */
  solid: string;
  /** Small icon tile in titles. */
  tile: string;
  /** Coloured top edge of a panel or sheet. */
  accent: string;
  /** Text of the selected segment in the "pick on map / GPS" switch. */
  selectedText: string;
}> = {
  survey: {
    Icon: MapPin,
    button: btn.primary,
    solid: "bg-emerald-700 text-white",
    tile: "bg-emerald-100 text-emerald-800",
    accent: "border-t-4 border-t-emerald-600",
    selectedText: "text-emerald-800",
  },
  report: {
    Icon: Megaphone,
    button: btn.report,
    solid: "bg-orange-700 text-white",
    tile: "bg-orange-100 text-orange-800",
    accent: "border-t-4 border-t-orange-600",
    selectedText: "text-orange-800",
  },
};

/** Title with the job's icon tile, for form headers and the placing panel. */
export function JobTitle({ job, children, className }: { job: Job; children: ReactNode; className?: string }) {
  const { Icon, tile } = JOB_STYLE[job];
  return (
    <span className={cx("inline-flex items-center gap-2 min-w-0", className)} data-job={job}>
      <span className={cx("inline-flex items-center justify-center w-8 h-8 rounded-lg shrink-0", tile)} aria-hidden>
        <Icon size={18} />
      </span>
      <span className="min-w-0 break-words">{children}</span>
    </span>
  );
}

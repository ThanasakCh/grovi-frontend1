// The one date picker and date-time picker of the app (owner, set B round 3): every page uses these instead of
// native <input type="date|datetime-local">. Built on react-datepicker (already used by the rice pages) with
// our own header (no native month/year <select> inside the calendar). Values are the same strings the native
// inputs gave: "YYYY-MM-DD" and "YYYY-MM-DDTHH:mm" (wall clock, no time zone conversion), "" when empty.
// Thai shows the Buddhist-era year; labels follow the app language. Phones get the calendar as a centred
// overlay; elsewhere it opens below the field (in a portal, so a scrolling sheet never clips it).
import { forwardRef, useEffect, useMemo, useRef, useState, type ButtonHTMLAttributes } from "react";
import ReactDatePicker, { registerLocale } from "react-datepicker";
import { shift } from "@floating-ui/react";
import { th } from "date-fns/locale/th";
import { enGB } from "date-fns/locale/en-GB";
import "react-datepicker/dist/react-datepicker.css";
import "./DatePicker.css";
import { CalendarIcon, ChevronLeft, ChevronRight, ChevronDown, Clock, X } from "lucide-react";
import { useLanguage } from "@/contexts/LanguageContext";
import { cn } from "@/lib/utils";
import { AppSelect } from "./AppSelect";

/** Extra floating-ui middleware: keep the calendar inside the viewport on both axes. */
const POPPER_KEEP_INSIDE = [shift({ crossAxis: true, padding: 8 })];

registerLocale("th", th);
registerLocale("en-GB", enGB);

type Lang = "TH" | "EN";
type DateInput = string | Date | null | undefined;

const pad = (n: number) => String(n).padStart(2, "0");
/** "YYYY-MM-DD…" → local Date at midnight (no UTC shift); other strings / Dates as given. */
export function parseDay(v: DateInput): Date | null {
  if (!v) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}
export const dayString = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const fmt = (d: Date, lang: Lang, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(lang === "TH" ? "th-TH" : "en-GB", opts).format(d);

const TEXT = {
  TH: { pick: "เลือกวันที่", clear: "ล้างวันที่", prevM: "เดือนก่อน", nextM: "เดือนถัดไป", year: "เลือกปี", today: "วันนี้", hour: "ชั่วโมง", minute: "นาที", time: "เวลา", noFuture: "เลือกเวลาในอนาคตไม่ได้ ใช้เวลาปัจจุบันแทน" },
  EN: { pick: "Pick a date", clear: "Clear date", prevM: "Previous month", nextM: "Next month", year: "Choose year", today: "Today", hour: "Hour", minute: "Minute", time: "Time", noFuture: "A time in the future is not allowed: set to now" },
} as const;

function useNarrow() {
  const q = "(max-width: 639px)";
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setNarrow(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return narrow;
}

const TRIGGER = {
  light:
    "w-full min-h-11 flex items-center justify-between gap-2 rounded-xl border border-slate-300 bg-white px-3 text-left text-base sm:text-sm text-slate-900 " +
    "hover:border-slate-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:border-emerald-500 disabled:bg-slate-50 disabled:opacity-60 disabled:cursor-not-allowed",
  dark:
    "w-full min-h-11 sm:min-h-10 flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0b1326] px-3 text-left text-base sm:text-sm text-white " +
    "focus:outline-none focus-visible:ring-1 focus-visible:ring-[#4edea3]/50 focus-visible:border-[#4edea3]/50 disabled:opacity-50 disabled:cursor-not-allowed",
} as const;

type TriggerProps = ButtonHTMLAttributes<HTMLButtonElement> & { value?: string; shown: string; placeholder: string; tone: "light" | "dark"; error?: boolean };
const Trigger = forwardRef<HTMLButtonElement, TriggerProps>(({ value: _raw, shown, placeholder, tone, error, className, ...props }, ref) => (
  <button
    type="button"
    ref={ref}
    {...props}
    aria-invalid={error || undefined}
    className={cn(TRIGGER[tone], error && "border-rose-500", className)}
  >
    <span className={cn("truncate", !shown && (tone === "dark" ? "text-[#bbcabf]/60" : "text-slate-400"))}>{shown || placeholder}</span>
    <CalendarIcon className={cn("h-4 w-4 shrink-0", tone === "dark" ? "text-[#bbcabf]" : "text-slate-500")} aria-hidden />
  </button>
));
Trigger.displayName = "AppDatePickerTrigger";

export interface AppDatePickerProps {
  /** "YYYY-MM-DD" ("" or null = empty). A Date or a longer ISO string is read too (rice pages). */
  value: DateInput;
  onChange: (value: string) => void;
  /** "YYYY-MM-DD" or Date. */
  min?: DateInput;
  max?: DateInput;
  placeholder?: string;
  disabled?: boolean;
  /** Show the "x" that empties the field (a native date input could be emptied too). Default true. */
  clearable?: boolean;
  tone?: "light" | "dark";
  error?: boolean;
  id?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  "data-testid"?: string;
  className?: string;
}

export function AppDatePicker({
  value, onChange, min, max, placeholder, disabled, clearable = true, tone = "light", error, id, className, ...aria
}: AppDatePickerProps) {
  const { language } = useLanguage();
  const lang: Lang = language === "EN" ? "EN" : "TH";
  const T = TEXT[lang];
  const narrow = useNarrow();
  const selected = parseDay(value);
  const minDate = parseDay(min) ?? undefined;
  const maxDate = parseDay(max) ?? undefined;
  const shown = selected ? fmt(selected, lang, { day: "numeric", month: "short", year: "numeric" }) : "";
  const [yearsOpen, setYearsOpen] = useState(false);
  const yearBox = useRef<HTMLDivElement>(null);
  const years = useMemo(() => {
    const now = new Date().getFullYear();
    const from = minDate?.getFullYear() ?? now - 100;
    const to = maxDate?.getFullYear() ?? now + 10;
    const out: number[] = [];
    for (let y = to; y >= from; y--) out.push(y);
    return out;
  }, [minDate?.getFullYear(), maxDate?.getFullYear()]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (yearsOpen) yearBox.current?.querySelector<HTMLElement>("[aria-pressed=true]")?.scrollIntoView({ block: "center" });
  }, [yearsOpen]);

  return (
    <div className={cn("relative w-full", className)}>
      <ReactDatePicker
        selected={selected}
        onChange={(d: Date | null) => onChange(d ? dayString(d) : "")}
        onCalendarClose={() => setYearsOpen(false)}
        locale={lang === "TH" ? "th" : "en-GB"}
        minDate={minDate}
        maxDate={maxDate}
        disabled={disabled}
        withPortal={narrow}
        portalId={narrow ? undefined : "app-datepicker-portal"}
        popperPlacement="bottom-start"
        // react-datepicker flips above/below; when neither side has room the calendar is slid (also up/down)
        // so it always stays inside the window.
        popperModifiers={POPPER_KEEP_INSIDE}
        calendarClassName={cn("custom-datepicker app-datepicker", tone === "dark" && "app-datepicker--dark")}
        wrapperClassName="w-full"
        todayButton={T.today}
        customInput={<Trigger id={id} shown={shown} placeholder={placeholder ?? T.pick} tone={tone} error={error} className={clearable && selected && !disabled ? "pr-16" : undefined} {...aria} />}
        renderCustomHeader={({ date, changeYear, decreaseMonth, increaseMonth, prevMonthButtonDisabled, nextMonthButtonDisabled }) => (
          <div className="app-dp-head">
            <button type="button" className="app-dp-nav" onClick={decreaseMonth} disabled={prevMonthButtonDisabled} aria-label={T.prevM}>
              <ChevronLeft size={18} aria-hidden />
            </button>
            <button type="button" className="app-dp-title" onClick={() => setYearsOpen((v) => !v)} aria-expanded={yearsOpen} aria-label={`${fmt(date, lang, { month: "long", year: "numeric" })} · ${T.year}`}>
              {fmt(date, lang, { month: "long", year: "numeric" })}
              <ChevronDown size={16} aria-hidden className={cn("transition-transform", yearsOpen && "rotate-180")} />
            </button>
            <button type="button" className="app-dp-nav" onClick={increaseMonth} disabled={nextMonthButtonDisabled} aria-label={T.nextM}>
              <ChevronRight size={18} aria-hidden />
            </button>
            {yearsOpen && (
              <div ref={yearBox} className="app-dp-years" role="group" aria-label={T.year}>
                {years.map((y) => (
                  <button
                    key={y}
                    type="button"
                    aria-pressed={y === date.getFullYear()}
                    onClick={() => {
                      changeYear(y);
                      setYearsOpen(false);
                    }}
                  >
                    {lang === "TH" ? y + 543 : y}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      />
      {clearable && selected && !disabled && (
        <button
          type="button"
          className={cn(
            "absolute right-9 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-md",
            tone === "dark" ? "text-[#bbcabf] hover:bg-white/10" : "text-slate-500 hover:bg-slate-100",
          )}
          onClick={() => onChange("")}
          aria-label={T.clear}
        >
          <X size={16} aria-hidden />
        </button>
      )}
    </div>
  );
}

export interface AppDateTimePickerProps extends Omit<AppDatePickerProps, "value" | "onChange" | "min" | "max"> {
  /** "YYYY-MM-DDTHH:mm" (the native datetime-local format), "" = empty. */
  value: string;
  onChange: (value: string) => void;
  /** "YYYY-MM-DD" bounds for the date part. */
  min?: string;
  max?: string;
  /** Observations: nothing after now (later days disabled, later hours/minutes of today disabled, clamped to now). */
  notFuture?: boolean;
}

const HOURS = Array.from({ length: 24 }, (_, i) => ({ value: pad(i), label: pad(i) }));
const MINUTES = Array.from({ length: 60 }, (_, i) => ({ value: pad(i), label: pad(i) }));

/** Date (calendar) + time (hour and minute lists) in the same style; same value format as datetime-local. */
export function AppDateTimePicker({ value, onChange, min, max, notFuture = false, tone = "light", disabled, error, id, clearable = false, "data-testid": testId, ...rest }: AppDateTimePickerProps) {
  const { language } = useLanguage();
  const T = TEXT[language === "EN" ? "EN" : "TH"];
  const m = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2}))?/.exec(value ?? "");
  const day = m?.[1] ?? "";
  const hh = m?.[2] ?? "";
  const mm = m?.[3] ?? "";
  const [clamped, setClamped] = useState(false);
  const now = new Date();
  const today = dayString(now);
  const nowHH = pad(now.getHours());
  const nowMM = pad(now.getMinutes());
  const isToday = notFuture && day === today;
  const set = (d: string, h: string, mi: string) => {
    setClamped(false);
    if (!d) return onChange("");
    const t = new Date();
    let next = `${d}T${h || pad(t.getHours())}:${mi || pad(t.getMinutes())}`;
    const limit = `${dayString(t)}T${pad(t.getHours())}:${pad(t.getMinutes())}`;
    // Strings of this shape compare in time order: a time after now becomes now, and the hint says so.
    if (notFuture && next > limit) {
      next = limit;
      setClamped(true);
    }
    onChange(next);
  };
  // Today: the hours (and, in the current hour, the minutes) after now cannot be picked.
  const hourOptions = isToday ? HOURS.map((o) => ({ ...o, disabled: o.value > nowHH })) : HOURS;
  const minuteOptions = isToday && hh === nowHH ? MINUTES.map((o) => ({ ...o, disabled: o.value > nowMM })) : MINUTES;
  const maxDay = notFuture ? (max && max < today ? max : today) : max;
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid={testId}>
      <AppDatePicker
        {...rest}
        id={id}
        value={day}
        min={min}
        max={maxDay}
        tone={tone}
        disabled={disabled}
        error={error}
        clearable={clearable}
        className="flex-1 min-w-[11rem]"
        onChange={(d) => set(d, hh, mm)}
      />
      <div className="flex items-center gap-1" role="group" aria-label={T.time}>
        <Clock size={16} aria-hidden className={tone === "dark" ? "text-[#bbcabf]" : "text-slate-500"} />
        <AppSelect tone={tone} value={hh} onChange={(h) => set(day, h, mm)} options={hourOptions} placeholder="--" disabled={disabled || !day} error={error} aria-label={T.hour} className="w-[4.75rem]" data-testid={testId ? `${testId}-hour` : undefined} />
        <span aria-hidden className="font-semibold">:</span>
        <AppSelect tone={tone} value={mm} onChange={(mi) => set(day, hh, mi)} options={minuteOptions} placeholder="--" disabled={disabled || !day} error={error} aria-label={T.minute} className="w-[4.75rem]" data-testid={testId ? `${testId}-minute` : undefined} />
      </div>
      {clamped && (
        <p role="status" className={cn("basis-full text-xs", tone === "dark" ? "text-amber-300" : "text-amber-800")} data-testid={testId ? `${testId}-clamped` : undefined}>
          {T.noFuture}
        </p>
      )}
    </div>
  );
}

export default AppDatePicker;

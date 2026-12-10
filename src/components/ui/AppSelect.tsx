// The one dropdown of the app (owner, set B round 3): every page uses this instead of a native <select>.
// Built on the Radix select in ./select.tsx. tone="light" for the projects and rice pages, tone="dark" for
// the admin pages (their existing look). Long lists scroll inside the screen; 44 px rows on touch; typing
// jumps to the matching option (Radix typeahead).
import { Fragment, type ReactNode } from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { Check } from "lucide-react";
import { Select, SelectContent, SelectGroup, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "./select";
import { cn } from "@/lib/utils";

export interface AppSelectOption {
  value: string;
  label: ReactNode;
  /** Plain text of the label, for typeahead when the label is not a string. */
  textValue?: string;
  /** A second, smaller line under the label (shown in the list only). */
  description?: ReactNode;
  /** Options with the same group are listed under that heading (in the order first seen). */
  group?: string;
  disabled?: boolean;
}

export interface AppSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: readonly AppSelectOption[];
  placeholder?: ReactNode;
  tone?: "light" | "dark";
  disabled?: boolean;
  /** Red edge + aria-invalid. */
  error?: boolean;
  id?: string;
  name?: string;
  required?: boolean;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  "data-testid"?: string;
  /** Extra classes for the trigger (width etc.); full width by default. */
  className?: string;
  contentClassName?: string;
}

// Radix does not allow "" as an item value; a native select often has an "" option ("all", "none").
const EMPTY = "__app_select_empty__";
const toRadix = (v: string) => (v === "" ? EMPTY : v);
const fromRadix = (v: string) => (v === EMPTY ? "" : v);

const TONE = {
  light: {
    trigger:
      "min-h-11 h-auto rounded-xl border-slate-300 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 shadow-none " +
      "focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 data-[placeholder]:text-slate-400 disabled:bg-slate-50",
    content: "rounded-xl border border-slate-200 bg-white text-slate-900 shadow-xl",
    item:
      "min-h-11 sm:min-h-9 rounded-lg py-2 pl-3 pr-9 text-base sm:text-sm text-slate-800 focus:bg-emerald-50 focus:text-emerald-950 " +
      "data-[state=checked]:font-semibold data-[state=checked]:text-emerald-800",
    label: "px-3 pt-2 pb-1 text-xs font-semibold uppercase tracking-wide text-slate-500",
    desc: "text-slate-500",
    sep: "bg-slate-200",
    error: "border-rose-500 focus:ring-rose-500",
  },
  dark: {
    trigger:
      "min-h-11 sm:min-h-10 h-auto rounded-lg border-white/10 bg-[#0b1326] px-3 py-2 text-base sm:text-sm text-white shadow-none " +
      "focus:ring-1 focus:ring-[#4edea3]/50 focus:border-[#4edea3]/50 data-[placeholder]:text-[#bbcabf]/60",
    content: "rounded-lg border border-white/10 bg-[#171f33] text-white shadow-2xl",
    item:
      "min-h-11 sm:min-h-9 rounded-md py-2 pl-3 pr-9 text-base sm:text-sm text-white focus:bg-white/10 focus:text-white " +
      "data-[state=checked]:font-semibold data-[state=checked]:text-[#4edea3]",
    label: "px-3 pt-2 pb-1 text-xs font-semibold uppercase tracking-wide text-[#bbcabf]",
    desc: "text-[#bbcabf]",
    sep: "bg-white/10",
    error: "border-rose-400 focus:ring-rose-400",
  },
} as const;

export function AppSelect({
  value, onChange, options, placeholder, tone = "light", disabled, error, id, name, required,
  className, contentClassName, ...aria
}: AppSelectProps) {
  const s = TONE[tone];
  // Groups in first-seen order; ungrouped options first.
  const groups: { name: string | null; items: AppSelectOption[] }[] = [];
  for (const o of options) {
    const g = o.group ?? null;
    let entry = groups.find((x) => x.name === g);
    if (!entry) groups.push((entry = { name: g, items: [] }));
    entry.items.push(o);
  }
  groups.sort((a, b) => (a.name === null ? -1 : b.name === null ? 1 : 0));
  // Only the label goes into ItemText (what the closed trigger shows); the description stays in the list.
  const item = (o: AppSelectOption) => (
    <SelectPrimitive.Item
      key={o.value}
      value={toRadix(o.value)}
      disabled={o.disabled}
      textValue={o.textValue ?? (typeof o.label === "string" ? o.label : undefined)}
      className={cn(
        "relative flex w-full cursor-pointer select-none flex-col items-start justify-center outline-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        s.item,
      )}
    >
      <span className="absolute right-3 top-1/2 -translate-y-1/2 flex h-4 w-4 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <Check className="h-4 w-4" />
        </SelectPrimitive.ItemIndicator>
      </span>
      <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
      {o.description && <span className={cn("text-xs font-normal", s.desc)}>{o.description}</span>}
    </SelectPrimitive.Item>
  );
  // A value that is not among the options (old data) still shows, as a native select would show nothing:
  // keep the trigger empty (placeholder) rather than inventing a label.
  return (
    <Select value={toRadix(value)} onValueChange={(v) => onChange(fromRadix(v))} disabled={disabled} name={name} required={required}>
      <SelectTrigger
        id={id}
        aria-invalid={error || undefined}
        className={cn("w-full text-left", s.trigger, error && s.error, className)}
        {...aria}
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent className={cn("z-[100001] max-w-[calc(100vw-1rem)]", s.content, contentClassName)} data-app-popup="">
        {groups.map((g, i) => (
          <Fragment key={g.name ?? "_"}>
            {i > 0 && <SelectSeparator className={s.sep} />}
            {g.name ? (
              <SelectGroup>
                <SelectLabel className={s.label}>{g.name}</SelectLabel>
                {g.items.map(item)}
              </SelectGroup>
            ) : (
              g.items.map(item)
            )}
          </Fragment>
        ))}
      </SelectContent>
    </Select>
  );
}

export default AppSelect;

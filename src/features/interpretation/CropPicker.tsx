import { useEffect, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import type { ClassList } from "./types";
import { classForNumber, pickerRows, pushRecent, type PickerRow } from "./logic/classSearch";
import { useIT } from "./strings";
import { cx, inputCls } from "./ui";

const RECENT_KEY = "ip-recent-crops";

export function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}
export function rememberCrop(key: string) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(pushRecent(readRecent(), key)));
  } catch {
    // storage blocked: recent list just does not persist
  }
}

/**
 * Searchable crop list: Thai/English search, recent first, then groups. Number keys 1-9 pick (also while typing
 * in the search box), arrows move, Enter picks the highlighted row.
 */
export default function CropPicker({
  classes,
  value,
  onPick,
  firstKeys,
  autoFocus,
  maxHeight = "max-h-[22rem]",
  testId = "crop-picker",
  handleRef,
}: {
  classes: ClassList;
  value: string | null;
  onPick: (key: string) => void;
  firstKeys?: string[];
  autoFocus?: boolean;
  maxHeight?: string;
  testId?: string;
  /** Lets the answer panel pick by number key while focus is elsewhere. */
  handleRef?: React.MutableRefObject<{ pickNumber: (n: number) => boolean; focus: () => void } | null>;
}) {
  const { t, lang } = useIT();
  const [q, setQ] = useState("");
  const [recent] = useState(readRecent);
  const [hi, setHi] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const rows = useMemo(() => pickerRows(classes, q, recent, firstKeys), [classes, q, recent, firstKeys]);
  const classRows = rows.filter((r): r is PickerRow => r.kind === "class");
  const groupName = (key: string) => {
    if (key === "recent") return t("recent");
    if (key === "first") return t("firstNoField");
    const g = classes.groups.find((x) => x.key === key);
    return g ? (lang === "TH" ? g.th : g.en) : key;
  };

  useEffect(() => {
    if (autoFocus) input.current?.focus({ preventScroll: true });
  }, [autoFocus]);
  useEffect(() => setHi(0), [q]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-row="${hi}"]`)?.scrollIntoView({ block: "nearest" });
  }, [hi]);

  const pick = (key: string) => {
    rememberCrop(key);
    onPick(key);
  };

  useEffect(() => {
    if (!handleRef) return;
    handleRef.current = {
      pickNumber: (n: number) => {
        const c = classForNumber(rows, n);
        if (c) pick(c.key);
        return Boolean(c);
      },
      focus: () => input.current?.focus(),
    };
  });

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (/^[1-9]$/.test(e.key) && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const c = classForNumber(rows, Number(e.key));
      if (c) {
        e.preventDefault();
        e.stopPropagation();
        pick(c.key);
      }
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setHi((h) => Math.min(classRows.length - 1, h + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHi((h) => Math.max(0, h - 1));
    } else if (e.key === "Enter" && q.trim() && classRows[hi]) {
      e.preventDefault();
      e.stopPropagation();
      pick(classRows[hi].cls.key);
    }
  };

  let idx = -1;
  return (
    <div className="space-y-2" data-testid={testId}>
      <div className="relative">
        <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ip-faint)]" aria-hidden />
        <input
          ref={input}
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKey}
          placeholder={t("searchCrop")}
          aria-label={t("searchCrop")}
          className={cx(inputCls, "pl-10")}
          data-testid="crop-search"
          enterKeyHint="go"
        />
      </div>
      <ul ref={list} className={cx("ip-scroll overflow-y-auto rounded-xl border border-[var(--ip-line)] bg-white", maxHeight)} role="listbox" aria-label={t("q3")}>
        {classRows.length === 0 && <li className="px-3 py-3 text-[14px] text-[var(--ip-muted)]">{t("noMatch")}</li>}
        {rows.map((r, i) => {
          if (r.kind === "header")
            return (
              <li key={"h" + r.section + i} className="sticky top-0 z-[1] bg-[#f6f8fa] px-3 py-1 text-[12px] font-semibold text-[var(--ip-muted)] border-b border-[var(--ip-line)]" role="presentation">
                {groupName(r.section)}
              </li>
            );
          idx += 1;
          const my = idx;
          const sel = value === r.cls.key;
          return (
            <li key={r.section + r.cls.key} role="option" aria-selected={sel} data-row={my}>
              <button
                type="button"
                onClick={() => pick(r.cls.key)}
                onMouseEnter={() => setHi(my)}
                className={cx(
                  "w-full flex items-center gap-3 px-3 min-h-11 text-left border-b border-[var(--ip-line)] last:border-b-0 transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ip-focus)]",
                  sel ? "bg-[var(--ip-primary-tint)]" : hi === my && q ? "bg-[var(--ip-hover)]" : "hover:bg-[var(--ip-hover)]",
                )}
                data-testid={`crop-${r.cls.key}`}
              >
                <span className={cx("w-6 h-6 shrink-0 rounded-md text-[12px] font-bold flex items-center justify-center tabular-nums", r.num ? "bg-[var(--ip-press)] text-[var(--ip-ink)]" : "")} aria-hidden>
                  {r.num ?? ""}
                </span>
                <span className="flex-1 min-w-0">
                  <span className={cx("block text-[15px] leading-snug", sel ? "font-bold" : "font-medium")}>{lang === "TH" ? r.cls.th : r.cls.en}</span>
                  <span className="block text-[12px] text-[var(--ip-muted)] leading-snug">{lang === "TH" ? r.cls.en : r.cls.th}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cx } from "../components/ui";
import type { Layer } from "../types";

export interface LayerGroup {
  name: string;
  layers: Layer[];
}

/**
 * Template vector layers that carry a `group` go under that heading (groups in the order their first layer
 * is listed); every other layer keeps the plain list.
 */
export function splitGroups(layers: Layer[]): { groups: LayerGroup[]; rest: Layer[] } {
  const byName = new Map<string, Layer[]>();
  const rest: Layer[] = [];
  for (const l of layers) {
    const name = l.is_template && l.kind === "vector" ? l.group?.trim() : "";
    if (!name) {
      rest.push(l);
      continue;
    }
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name)!.push(l);
  }
  return { groups: [...byName].map(([name, ls]) => ({ name, layers: ls })), rest };
}

/** Which groups this device keeps collapsed (the map panel and the Layers tab remember separately). */
export function useCollapsedGroups(scope: "map" | "manage") {
  const key = `pw-layer-groups:${scope}`;
  const [stored, setStored] = useState<Record<string, boolean>>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(key) ?? "{}");
      return v && typeof v === "object" ? v : {};
    } catch {
      return {};
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(stored));
    } catch {
      // storage blocked: the choice lasts for this visit
    }
  }, [key, stored]);
  const isCollapsed = useCallback((name: string, fallback: boolean) => stored[name] ?? fallback, [stored]);
  const setCollapsed = useCallback((name: string, v: boolean) => setStored((s) => ({ ...s, [name]: v })), []);
  return { isCollapsed, setCollapsed };
}

/**
 * A collapsible group heading: name, "on/total" count and (optionally) one checkbox for the whole group,
 * mixed when only some layers are on.
 */
export function LayerGroupSection({
  name, on, total, collapsed, onCollapsedChange, countLabel, toggleLabel, onToggleAll, children, as = "div",
}: {
  name: string;
  on: number;
  total: number;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  countLabel: string;
  toggleLabel?: string;
  onToggleAll?: (on: boolean) => void;
  children: ReactNode;
  as?: "div" | "li";
}) {
  const bodyId = useId();
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (box.current) box.current.indeterminate = on > 0 && on < total;
  }, [on, total]);
  const Tag = as;
  return (
    <Tag className="rounded-xl border border-slate-200 bg-slate-50" data-testid="layer-group" data-group={name}>
      <div className="flex items-center gap-1 pr-0.5">
        <button
          type="button"
          className="flex min-h-11 flex-1 min-w-0 items-center gap-1.5 rounded-xl pl-2 pr-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          aria-expanded={!collapsed}
          aria-controls={collapsed ? undefined : bodyId}
          onClick={() => onCollapsedChange(!collapsed)}
        >
          <ChevronRight size={18} aria-hidden className={cx("shrink-0 text-slate-500 transition-transform motion-reduce:transition-none", !collapsed && "rotate-90")} />
          <span className="min-w-0 flex-1 py-1 text-sm font-bold leading-snug text-slate-900 break-words">{name}</span>
          <span
            className={cx(
              "shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums",
              on > 0 ? "bg-emerald-100 text-emerald-900" : "bg-white text-slate-600 border border-slate-200",
            )}
          >
            {countLabel}
          </span>
        </button>
        {onToggleAll && (
          <label className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl hover:bg-slate-100" title={toggleLabel}>
            <input
              ref={box}
              type="checkbox"
              className="h-5 w-5 accent-emerald-600"
              checked={on === total && total > 0}
              onChange={(e) => onToggleAll(e.target.checked)}
              aria-label={toggleLabel}
            />
          </label>
        )}
      </div>
      {!collapsed && (
        <div id={bodyId} className="space-y-1 px-0.5 pb-0.5 sm:px-1 sm:pb-1">
          {children}
        </div>
      )}
    </Tag>
  );
}

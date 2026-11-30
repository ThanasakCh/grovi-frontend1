import { useEffect, useRef, useState } from "react";
import type { Segment } from "../types";
import { fmtDate } from "../format";

export function useElementWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    setWidth(Math.floor(el.getBoundingClientRect().width));
    return () => ro.disconnect();
  }, []);
  return { ref, width };
}

/** 0–L km bar: segment colours, covered intervals, km ticks. Pure SVG sized to its container. */
export function CoverageBar({
  lengthM, segments, intervals, kmLabel, ariaLabel,
}: { lengthM: number; segments: Segment[]; intervals: [number, number][]; kmLabel: string; ariaLabel: string }) {
  const { ref, width } = useElementWidth<HTMLDivElement>();
  const pad = 12;
  const w = Math.max(0, width - pad * 2);
  const x = (m: number) => pad + (Math.max(0, Math.min(lengthM, m)) / lengthM) * w;
  const km = Math.floor(lengthM / 1000);
  const pxPerKm = w / (lengthM / 1000 || 1);
  const labelEvery = [1, 2, 5, 10, 20, 50].find((n) => n * pxPerKm >= 34) ?? 100;
  const ticks = Array.from({ length: km + 1 }, (_, i) => i);
  return (
    <div ref={ref} className="w-full">
      {width > 0 && (
        <svg width={width} height={64} role="img" aria-label={ariaLabel} className="block">
          {/* segments band */}
          {segments.map((s) => (
            <rect key={s.key} x={x(s.start_m)} y={4} width={Math.max(0, x(s.end_m) - x(s.start_m))} height={8} fill={s.color} rx={2}>
              <title>{`${s.name}: ${(s.start_m / 1000).toFixed(2)}–${(s.end_m / 1000).toFixed(2)} ${kmLabel}`}</title>
            </rect>
          ))}
          {/* coverage track */}
          <rect x={pad} y={16} width={w} height={20} rx={4} fill="#e2e8f0" />
          {intervals.map(([a, b], i) => (
            <rect key={i} x={x(a)} y={16} width={Math.max(1.5, x(b) - x(a))} height={20} fill="#059669" />
          ))}
          <rect x={pad} y={16} width={w} height={20} rx={4} fill="none" stroke="#94a3b8" />
          {ticks.map((k) => {
            const major = k % labelEvery === 0;
            return (
              <g key={k}>
                <line x1={x(k * 1000)} x2={x(k * 1000)} y1={36} y2={major ? 44 : 40} stroke="#64748b" strokeWidth={1} />
                {major && (
                  <text x={x(k * 1000)} y={57} fontSize={11} textAnchor="middle" fill="#334155" className="tabular-nums">
                    {k}
                  </text>
                )}
              </g>
            );
          })}
          <text x={width - 2} y={57} fontSize={11} textAnchor="end" fill="#64748b" opacity={km * pxPerKm > w - 30 ? 0 : 1}>
            {(lengthM / 1000).toFixed(1)}
          </text>
        </svg>
      )}
    </div>
  );
}

/** Vertical bars per day. */
export function DayBars({
  data, lang, selected, onSelect, ariaLabel,
}: {
  data: { date: string; count: number }[];
  lang: "TH" | "EN";
  selected?: string;
  onSelect?: (d: string) => void;
  ariaLabel: string;
}) {
  const { ref, width } = useElementWidth<HTMLDivElement>();
  const rows = data.slice(-21);
  const max = Math.max(1, ...rows.map((r) => r.count));
  const h = 150;
  const top = 18;
  const bottom = 28;
  const gap = 6;
  const bw = rows.length ? Math.min(44, (width - gap * (rows.length - 1)) / rows.length) : 0;
  const total = rows.length * bw + (rows.length - 1) * gap;
  const left = Math.max(0, (width - total) / 2);
  const showLabel = (i: number) => bw >= 30 || i % Math.ceil(30 / Math.max(bw, 1)) === 0 || i === rows.length - 1;
  return (
    <div ref={ref} className="w-full">
      {width > 0 && (
        <svg width={width} height={h} role="img" aria-label={ariaLabel} className="block">
          <line x1={0} x2={width} y1={h - bottom} y2={h - bottom} stroke="#cbd5e1" />
          {rows.map((r, i) => {
            const bh = ((h - top - bottom) * r.count) / max;
            const xx = left + i * (bw + gap);
            const sel = r.date === selected;
            return (
              <g key={r.date} onClick={() => onSelect?.(r.date)} style={{ cursor: onSelect ? "pointer" : undefined }}>
                <title>{`${fmtDate(r.date, lang)}: ${r.count}`}</title>
                <rect x={xx} y={top} width={bw} height={h - top - bottom} fill="transparent" />
                <rect x={xx} y={h - bottom - bh} width={bw} height={Math.max(bh, r.count ? 2 : 0)} rx={4} fill={sel ? "#047857" : "#34d399"} />
                {r.count > 0 && (
                  <text x={xx + bw / 2} y={h - bottom - bh - 4} fontSize={11} textAnchor="middle" fill="#0f172a" fontWeight={600}>
                    {r.count}
                  </text>
                )}
                {showLabel(i) && (
                  <text x={xx + bw / 2} y={h - 10} fontSize={10.5} textAnchor="middle" fill={sel ? "#047857" : "#475569"} fontWeight={sel ? 700 : 400}>
                    {fmtDate(r.date, lang, false)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

/** Simple labelled horizontal bars (HTML, wraps Thai text nicely). */
export function HBars({ rows }: { rows: { key: string; label: string; value: number; color: string; sub?: string }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.key}>
          <div className="flex items-baseline justify-between gap-2 text-sm">
            <span className="text-slate-800 min-w-0 break-words">{r.label}</span>
            <span className="font-bold tabular-nums text-slate-900 shrink-0">
              {r.value}
              {r.sub && <span className="ml-1 text-xs font-normal text-slate-500">{r.sub}</span>}
            </span>
          </div>
          <div className="h-2.5 rounded-full bg-slate-100 mt-1 overflow-hidden">
            <div className="h-full rounded-full" style={{ width: `${(r.value / max) * 100}%`, backgroundColor: r.color }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import type { Evidence } from "./types";
import { fmtYear, monthShort, useIT } from "./strings";

// 12-month greenness: NDVI and NDWI share one index axis (-1..1 family); cloud cover is a separate strip under
// it on its own 0-100% scale (never a second y-axis). Crosshair tooltip on hover/tap, legend, table view.

const NDVI = "#3f8f2f"; // vegetation green, distinct from the action green and from the AI blue
const NDWI = "#0f8b8d"; // water teal
const INK2 = "#546173";
const GRID = "#e3e8ee";

type Row = Evidence["series"][number];

export function monthIndex(m: string): number {
  const n = Number(m.slice(5, 7));
  return Number.isFinite(n) ? n : 0;
}

export default function GreennessChart({ evidence }: { evidence: Evidence }) {
  const { t, lang } = useIT();
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(560);
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);

  const rows: Row[] = useMemo(() => [...evidence.series].sort((a, b) => a.month.localeCompare(b.month)), [evidence.series]);
  const vals = rows.flatMap((r) => [r.ndvi, r.ndwi]).filter((v): v is number => typeof v === "number");
  const lo = Math.min(-0.2, ...vals.map((v) => Math.floor(v * 5) / 5));
  const hi = Math.max(1, ...vals);
  const padL = 34;
  const padR = 64;
  const h = 170;
  const cloudH = 30;
  // The cloud strip sits under the index plot with its own label line above it (own 0-100 % scale, no second axis).
  const cTop = h + 18;
  const top = 10;
  const plotW = w - padL - padR;
  const n = rows.length;
  const x = (i: number) => padL + (n <= 1 ? plotW / 2 : (i * plotW) / (n - 1));
  const y = (v: number) => top + ((hi - v) / (hi - lo)) * (h - top - 18);
  const ticks = [lo, 0, 0.5, 1].filter((v, i, a) => v >= lo && v <= hi && a.indexOf(v) === i);
  const path = (key: "ndvi" | "ndwi") => {
    let d = "";
    let pen = false;
    rows.forEach((r, i) => {
      const v = r[key];
      if (typeof v !== "number") {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const last = (key: "ndvi" | "ndwi") => {
    for (let i = rows.length - 1; i >= 0; i--) if (typeof rows[i][key] === "number") return { i, v: rows[i][key] as number };
    return null;
  };
  const ln = last("ndvi");
  const lw = last("ndwi");
  // Keep the two end labels apart.
  let lnY = ln ? y(ln.v) : 0;
  let lwY = lw ? y(lw.v) : 0;
  if (ln && lw && Math.abs(lnY - lwY) < 14) {
    if (lnY <= lwY) lwY = lnY + 14;
    else lnY = lwY + 14;
  }
  const fmt = (v: number | null | undefined) => (typeof v === "number" ? v.toFixed(2) : "–");
  const cloudPct = (v: number | null | undefined) => (typeof v === "number" ? `${Math.round(v * 100)}%` : "–");
  const onMove = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (!r || !n) return;
    const px = clientX - r.left;
    const i = Math.round(((px - padL) / plotW) * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  };

  return (
    <div className="space-y-2" data-testid="greenness-chart">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h3 className="text-[15px] font-bold flex-1 min-w-[10rem]">{t("greenness", { y: fmtYear(evidence.year, lang) })}</h3>
        <ul className="flex items-center gap-4 text-[13px] text-[var(--ip-muted)]" aria-label="legend">
          <li className="flex items-center gap-1.5"><span className="inline-block w-4 h-[3px] rounded" style={{ background: NDVI }} aria-hidden />{t("ndvi")}</li>
          <li className="flex items-center gap-1.5"><span className="inline-block w-4 h-[3px] rounded" style={{ background: NDWI }} aria-hidden />{t("ndwi")}</li>
        </ul>
        <button type="button" className="text-[13px] font-semibold text-[var(--ip-focus)] underline min-h-9 px-1" onClick={() => setTable((v) => !v)}>
          {table ? t("showChart") : t("showTable")}
        </button>
      </div>
      {table ? (
        <div className="overflow-x-auto">
          <table className="w-full text-[14px] tabular-nums">
            <thead>
              <tr className="text-left text-[var(--ip-muted)]">
                <th className="py-1 pr-3 font-semibold">{t("month")}</th>
                <th className="py-1 pr-3 font-semibold">NDVI</th>
                <th className="py-1 pr-3 font-semibold">NDWI</th>
                <th className="py-1 font-semibold">{t("clouds")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.month} className="border-t border-[var(--ip-line)]">
                  <td className="py-1 pr-3">{monthShort(monthIndex(r.month), lang)}</td>
                  <td className="py-1 pr-3">{fmt(r.ndvi)}</td>
                  <td className="py-1 pr-3">{fmt(r.ndwi)}</td>
                  <td className="py-1">{cloudPct(r.clouds)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div
          ref={box}
          className="relative"
          onPointerMove={(e) => onMove(e.clientX)}
          onPointerDown={(e) => onMove(e.clientX)}
          onPointerLeave={() => setHover(null)}
        >
          <svg width={w} height={cTop + cloudH + 22} role="img" aria-label={t("greenness", { y: evidence.year ?? "" })} className="block">
            {ticks.map((v) => (
              <g key={v}>
                <line x1={padL} x2={w - padR} y1={y(v)} y2={y(v)} stroke={GRID} strokeWidth={v === 0 ? 1.5 : 1} />
                <text x={padL - 6} y={y(v) + 4} textAnchor="end" fontSize={11} fill={INK2}>{v.toFixed(1)}</text>
              </g>
            ))}
            <path d={path("ndwi")} fill="none" stroke={NDWI} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            <path d={path("ndvi")} fill="none" stroke={NDVI} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {rows.map((r, i) =>
              (["ndvi", "ndwi"] as const).map((k) =>
                typeof r[k] === "number" ? (
                  <circle key={k + i} cx={x(i)} cy={y(r[k] as number)} r={hover === i ? 4.5 : 2.5} fill={k === "ndvi" ? NDVI : NDWI} stroke="#fff" strokeWidth={hover === i ? 2 : 0} />
                ) : null,
              ),
            )}
            {ln && <text x={x(ln.i) + 8} y={lnY + 4} fontSize={12} fill="#142030" fontWeight={600}>NDVI</text>}
            {lw && <text x={x(lw.i) + 8} y={lwY + 4} fontSize={12} fill="#142030" fontWeight={600}>NDWI</text>}
            {/* cloud strip: its own 0-100% scale */}
            <text x={padL} y={h + 12} textAnchor="start" fontSize={11} fill={INK2}>{t("cloudsRow")}</text>
            <line x1={padL} x2={w - padR} y1={cTop + cloudH + 0.5} y2={cTop + cloudH + 0.5} stroke={GRID} />
            {rows.map((r, i) => {
              const c = typeof r.clouds === "number" ? r.clouds : 0;
              const bw = Math.max(6, Math.min(22, plotW / Math.max(n, 1) - 6));
              const bh = c * cloudH;
              return (
                <g key={"c" + i}>
                  {bh > 0 && <rect x={x(i) - bw / 2} y={cTop + cloudH - bh} width={bw} height={bh} rx={2} fill="#9aa6b5" />}
                </g>
              );
            })}
            {rows.map((r, i) => (
              <text key={"m" + i} x={x(i)} y={cTop + cloudH + 16} textAnchor="middle" fontSize={11} fill={INK2}>
                {n > 8 && w < 420 && i % 2 ? "" : monthShort(monthIndex(r.month), lang)}
              </text>
            ))}
            {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={top} y2={cTop + cloudH} stroke="#142030" strokeOpacity={0.35} strokeDasharray="3 3" />}
          </svg>
          {hover !== null && rows[hover] && (
            <div
              className="pointer-events-none absolute top-1 z-10 rounded-lg bg-[var(--ip-shell)] text-white px-3 py-2 text-[13px] leading-snug shadow-lg tabular-nums"
              style={{ left: Math.min(Math.max(x(hover) - 70, 0), w - 150) }}
              role="status"
            >
              <div className="font-semibold">{monthShort(monthIndex(rows[hover].month), lang)} {fmtYear(Number(rows[hover].month.slice(0, 4)), lang)}</div>
              <div className="flex items-center gap-1.5"><span className="w-2.5 h-[3px] rounded" style={{ background: NDVI }} />NDVI {fmt(rows[hover].ndvi)}</div>
              <div className="flex items-center gap-1.5"><span className="w-2.5 h-[3px] rounded" style={{ background: NDWI }} />NDWI {fmt(rows[hover].ndwi)}</div>
              <div className="text-white/75">{t("clouds")} {cloudPct(rows[hover].clouds)}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

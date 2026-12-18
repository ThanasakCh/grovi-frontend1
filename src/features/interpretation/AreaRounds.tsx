import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import type { FeatureCollection } from "geojson";
import { ChevronsLeftRight, Info, Lightbulb, Send } from "lucide-react";
import GeoMap, { type MlMap } from "./GeoMap";
import type { AreaFeature, ClassList, Polygon, RoundBrief } from "./types";
import { className, classRows, type ClassRow } from "./logic/areaView";
import { foldRows, reportView, type ChangeResult } from "./logic/rounds";
import { colorOfClass } from "./logic/tiers";
import { areaNum } from "./AreaResult";
import { pctText, useIT } from "./strings";
import { btn, cx, Notice, Skeleton } from "./ui";

// Round views of an area job (design Part 2, mockups #swipe and #change): the engine report of a round, the area
// per class of two rounds, "ที่เปลี่ยน" (legend + from → to table), suggested plots, and the swipe compare.

const card = "rounded-[14px] border border-[var(--ip-line)] bg-white px-4 py-3.5";

/** What the engine did in a round, in plain Thai: fallback and why, LOPO before/after, changed rai, answers used. */
export function RoundReportCard({ brief }: { brief: RoundBrief | null }) {
  const { t } = useIT();
  if (!brief) return null;
  const v = reportView(brief.report);
  if (brief.round === 1 || !v) {
    return (
      <p className="flex gap-2 px-1 text-[13px] leading-relaxed text-[var(--ip-muted)]" data-testid="round-report">
        <Info size={15} className="mt-0.5 shrink-0" aria-hidden /> {t("rpFirst")}
      </p>
    );
  }
  return (
    <div role="region" className={card} aria-label={t("rpTitle", { n: brief.round })} data-testid="round-report" data-fallback={v.fallback ? "1" : "0"}>
      <h3 className="mb-1.5 text-[15px] font-semibold">{t("rpTitle", { n: brief.round })}</h3>
      {v.fallback ? (
        <Notice tone="warn" testId="round-fallback">
          {t("rpFallback")}
          {v.reason && <span className="mt-1 block text-[13px]">{t("rpFallbackWhy", { r: v.reason })}</span>}
        </Notice>
      ) : (
        <p className="text-[14px] text-[var(--ip-ok-ink)]">{t("rpGuided")}</p>
      )}
      <ul className="mt-2 space-y-1 text-[14px] leading-relaxed">
        {v.lopo && (
          <li data-testid="round-lopo">
            <b className="font-semibold">{t("rpLopo", { a: v.lopo.before, b: v.lopo.after, n: v.lopo.n })}</b>
            <span className="block text-[12.5px] text-[var(--ip-muted)]">{t("rpLopoNote")}</span>
          </li>
        )}
        {v.changedRai !== null && <li>{t("rpChanged", { r: v.changedRai.toLocaleString("en-US", { maximumFractionDigits: 1 }), p: pctText(v.changedShare) })}</li>}
        {v.used && <li>{t("rpUsed", { a: v.used.plots, p: v.used.points, s: v.used.shapes })}</li>}
        {v.dropped > 0 && (
          <li className="text-[var(--ip-muted)]">
            {t("rpDropped", { n: v.dropped })}
            {v.droppedReasons.length > 0 && `: ${v.droppedReasons.map((r) => `${r.reason} (${r.n})`).join(", ")}`}
          </li>
        )}
        {v.backoff && <li className="text-[var(--ip-warn-ink)]">{t("rpBackoff")}</li>}
      </ul>
      {brief.engine_version && <p className="mt-1.5 text-[12px] text-[var(--ip-faint)]">{t("v2Model", { m: brief.engine_version })}</p>}
    </div>
  );
}

/** Area per class of two rounds side by side (swipe view). */
export function CompareTable({ a, b, na, nb, classes }: { a: AreaFeature[]; b: AreaFeature[]; na: number; nb: number; classes: ClassList | null }) {
  const { t, lang } = useIT();
  const ra = classRows(a);
  const rb = classRows(b);
  const keys = [...new Set([...rb.map((r) => r.key), ...ra.map((r) => r.key)])];
  const by = (rows: ClassRow[]) => new Map(rows.map((r) => [r.key, r.ha]));
  const ma = by(ra), mb = by(rb);
  keys.sort((x, y) => (mb.get(y) ?? 0) + (ma.get(y) ?? 0) - (mb.get(x) ?? 0) - (ma.get(x) ?? 0));
  const cell = (v: number | undefined, strong: boolean) => (v ? <span className={cx("text-right tabular-nums", strong && "font-semibold")}>{areaNum(v, lang)}</span> : <span className="text-right text-[var(--ip-line-strong)]">–</span>);
  return (
    <div role="region" className={card} aria-label={t("cmpTitle")} data-testid="round-compare">
      <h3 className="mb-2 text-[15px] font-semibold">{t("cmpTitle")}</h3>
      <div role="table" className="text-[14.5px]">
        <div role="row" className="grid grid-cols-[minmax(0,1fr)_72px_72px] border-b border-[var(--ip-line)] px-1 pb-1.5 text-[12px] text-[var(--ip-faint)]">
          <span role="columnheader">{t("cmpType")}</span>
          <span role="columnheader" className="text-right">{t("rdRoundN", { n: na })}</span>
          <span role="columnheader" className="text-right">{t("rdRoundN", { n: nb })}</span>
        </div>
        {keys.map((k) => (
          <div role="row" key={k} className="grid grid-cols-[minmax(0,1fr)_72px_72px] items-center border-b border-[#eef1f4] px-1 py-[7px] last:border-b-0">
            <span role="cell" className="flex min-w-0 items-center gap-2 whitespace-nowrap">
              <span className="ip-dot" style={{ background: colorOfClass(classes, k) }} aria-hidden />
              <span className="truncate">{className(classes, k, lang, true)}</span>
            </span>
            {cell(ma.get(k), false)}
            {cell(mb.get(k), true)}
          </div>
        ))}
      </div>
    </div>
  );
}

/** "ที่เปลี่ยน": the sentence, the legend and the from → to table. `change` null = still computing. */
export function ChangePanel({ change, from, to, classes }: { change: ChangeResult | null; from: number; to: number; classes: ClassList | null }) {
  const { t, lang } = useIT();
  if (!change) {
    return (
      <div className="space-y-2.5" data-testid="change-loading">
        <Skeleton className="h-28 w-full rounded-[14px]" />
        <Skeleton className="h-56 w-full rounded-[14px]" />
      </div>
    );
  }
  const share = change.totalRai > 0 ? change.changedRai / change.totalRai : 0;
  const { shown, more } = foldRows(change.rows, 9);
  const nm = (k: string) => (
    <span className="flex min-w-0 items-center gap-1.5 whitespace-nowrap">
      <span className="ip-dot" style={{ background: colorOfClass(classes, k) }} aria-hidden />
      <span className="truncate">{className(classes, k, lang, true)}</span>
    </span>
  );
  const fmt = (r: number) => r.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return (
    <>
      <div role="region" className={card} aria-label={t("rdChange")} data-testid="change-summary">
        <p className="text-[17px] font-semibold leading-normal">
          {t("chSentence", { c: fmt(change.changedRai), t: fmt(change.totalRai), p: pctText(share) })}
          <small className="mt-0.5 block text-[13px] font-normal text-[var(--ip-muted)]">{t("chSurer", { r: fmt(change.surerRai), n: to })}</small>
        </p>
        <div className="mt-2.5 grid grid-cols-2 gap-x-2.5 gap-y-[7px] text-[13px] text-[var(--ip-muted)]">
          <span className="flex items-center gap-2.5"><span className="h-3.5 w-[26px] shrink-0 rounded border-[2.5px] border-white bg-[#6b7684] shadow-[0_0_0_1.5px_#20262e]" aria-hidden />{t("chGroup")}</span>
          <span className="flex items-center gap-2.5"><span className="h-3.5 w-[26px] shrink-0 rounded border-[2.5px] border-dashed border-white bg-[#6b7684] shadow-[0_0_0_1.5px_#20262e]" aria-hidden />{t("chCrop")}</span>
          <span className="flex items-center gap-2.5"><span className="h-3.5 w-[26px] shrink-0 rounded border border-white bg-[#b9bec5]" aria-hidden />{t("chSame")}</span>
          <span className="flex items-center gap-2.5"><span className="ip-badge" style={{ width: 22, height: 22, fontSize: 11, margin: "0 2px" }} aria-hidden>5</span>{t("chAnswered")}</span>
        </div>
      </div>
      <div role="region" className={card} aria-label={t("chTable")} data-testid="change-table">
        <h3 className="mb-2 flex items-baseline justify-between text-[15px] font-semibold">
          {t("chTable")} <small className="text-[12.5px] font-normal text-[var(--ip-faint)]">{t("chSorted")}</small>
        </h3>
        {change.rows.length === 0 ? (
          <p className="text-[14px] text-[var(--ip-muted)]">{t("chNone")}</p>
        ) : (
          <div role="table">
            <div role="row" className="grid grid-cols-[minmax(0,1fr)_14px_minmax(0,1fr)_52px] gap-1.5 border-b border-[var(--ip-line)] px-1 pb-1.5 text-[12px] text-[var(--ip-faint)]">
              <span role="columnheader">{t("rdRoundN", { n: from })}</span>
              <span aria-hidden />
              <span role="columnheader">{t("rdRoundN", { n: to })}</span>
              <span role="columnheader" className="text-right">{t("v2Unit")}</span>
            </div>
            {shown.map((r) => (
              <div role="row" key={`${r.from}>${r.to}`} className="grid grid-cols-[minmax(0,1fr)_14px_minmax(0,1fr)_52px] items-center gap-1.5 border-b border-[#eef1f4] px-0.5 py-[5px] text-[13.5px] last:border-b-0" data-testid="change-row">
                <span role="cell">{nm(r.from)}</span>
                <span className="text-[var(--ip-faint)]" aria-hidden>→</span>
                <span role="cell">{nm(r.to)}</span>
                <span role="cell" className="text-right tabular-nums">{fmt(r.rai)}</span>
              </div>
            ))}
            {more && (
              <div role="row" className="grid grid-cols-[minmax(0,1fr)_52px] px-0.5 py-[5px] text-[13.5px] text-[var(--ip-muted)]">
                <span role="cell">{t("chMore", { n: more.count })}</span>
                <span role="cell" className="text-right tabular-nums">{fmt(more.rai)}</span>
              </div>
            )}
          </div>
        )}
        <p className="mt-2 flex gap-2 text-[12.5px] leading-relaxed text-[var(--ip-muted)]">
          <Info size={15} className="mt-0.5 shrink-0" aria-hidden /> {t("chNote")}
        </p>
      </div>
    </>
  );
}

/** The map overlay of "ที่เปลี่ยน": every plot of the later round dimmed, changed pieces in its colour, white edge. */
export function changeOverlay(to: AreaFeature[], change: ChangeResult | null, classes: ClassList | null): FeatureCollection {
  const dim = to.map((f) => ({ type: "Feature" as const, geometry: f.geometry, properties: { _fill: "#ffffff", _fo: 0.16, _line: "#ffffff", _lw: 0.9, _lo: 0.55 } }));
  const pieces = (change?.pieces ?? []).map((p) => ({
    type: "Feature" as const,
    geometry: p.geometry,
    properties: { _fill: colorOfClass(classes, p.to), _fo: 0.6, _line: "#ffffff", _lw: 2.2, _dash: !p.groupChanged, _case: true },
  }));
  return { type: "FeatureCollection", features: [...dim, ...pieces] };
}

/** "แปลงที่ควรตอบต่อ" from the engine report, with a button that sends them to a set. */
export function SuggestionsCard({ indexes, features, classes, onSend, onZoom }: { indexes: number[]; features: AreaFeature[]; classes: ClassList | null; onSend: () => void; onZoom: (i: number) => void }) {
  const { t, lang } = useIT();
  return (
    <div role="region" className={card} aria-label={t("sgTitle")} data-testid="suggestions">
      <h3 className="mb-1 flex items-center gap-2 text-[15px] font-semibold">
        <Lightbulb size={17} className="text-[#b45309]" aria-hidden /> {t("sgTitle")}
      </h3>
      <p className="mb-2 text-[12.5px] leading-relaxed text-[var(--ip-muted)]">{t("sgBody")}</p>
      {indexes.length === 0 ? (
        <p className="text-[14px] text-[var(--ip-muted)]">{t("sgAllSent")}</p>
      ) : (
        <>
          <ul className="mb-2.5 flex flex-wrap gap-1.5">
            {indexes.map((i, k) => {
              const f = features[i];
              return (
                <li key={i}>
                  <button type="button" className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[var(--ip-line)] bg-white px-3 text-[13.5px] hover:bg-[var(--ip-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)]" onClick={() => onZoom(i)} title={t("sgZoom")}>
                    <span className="grid h-5 min-w-5 place-items-center rounded-full bg-[#fde68a] px-1 text-[11.5px] font-bold text-[#4a3500]">{k + 1}</span>
                    {f && <span className="ip-dot" style={{ background: colorOfClass(classes, f.properties.key) }} aria-hidden />}
                    {f ? className(classes, f.properties.key, lang, true) : `#${i}`}
                  </button>
                </li>
              );
            })}
          </ul>
          <button type="button" className={cx(btn.secondary, "min-h-10 w-full")} onClick={onSend} data-testid="suggestions-send">
            <Send size={15} aria-hidden /> {t("sgSend", { n: indexes.length })}
          </button>
        </>
      )}
    </div>
  );
}

/**
 * Swipe compare: two synced maps, the right one clipped at a draggable divider (pointer or arrow keys). The left
 * map takes the gestures; the right one follows it.
 */
export function SwipeMaps({
  a,
  b,
  boundary,
  styleOf,
  resultOpacity,
  greyBase,
  baseOpacity,
  fitKey,
  fitPadding,
  navPosition,
  labels,
}: {
  a: AreaFeature[];
  b: AreaFeature[];
  boundary: Polygon | null;
  styleOf: (p: AreaFeature["properties"]) => { level: "class" | "group" | "unsure"; fill: string; line: string };
  resultOpacity: number;
  greyBase: boolean;
  baseOpacity: number;
  fitKey: string;
  fitPadding: number | { top: number; bottom: number; left: number; right: number };
  navPosition: "top-right" | "bottom-right" | "none";
  labels: { a: string; aSub: string; b: string; bSub: string };
}) {
  const { t } = useIT();
  const wrap = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  const [x, setX] = useState<number | null>(null);
  const mA = useRef<MlMap | null>(null);
  const mB = useRef<MlMap | null>(null);
  const sync = useCallback(() => {
    if (mA.current && mB.current) mB.current.jumpTo({ center: mA.current.getCenter(), zoom: mA.current.getZoom() });
  }, []);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const pos = x ?? Math.round(w / 2);
  const clamp = (v: number) => Math.max(24, Math.min(w - 24, v));
  const drag = useRef(false);
  const onDown = (e: RPointerEvent) => {
    drag.current = true;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: RPointerEvent) => {
    if (!drag.current || !wrap.current) return;
    setX(clamp(e.clientX - wrap.current.getBoundingClientRect().left));
  };
  const onKey = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 80 : 24;
    if (e.key === "ArrowLeft") setX(clamp(pos - step));
    else if (e.key === "ArrowRight") setX(clamp(pos + step));
    else return;
    e.preventDefault();
  };
  const fc = (f: AreaFeature[]) => ({ type: "FeatureCollection" as const, features: f });
  const common = { boundary, areaStyle: styleOf, resultOpacity, greyBase, baseOpacity, fitPadding, className: "h-full w-full" };
  return (
    <div ref={wrap} className="relative h-full w-full overflow-hidden" data-testid="swipe">
      <div className="absolute inset-0">
        <GeoMap
          {...common}
          ariaLabel={labels.a}
          area={fc(a)}
          navPosition={navPosition}
          fitKey={fitKey}
          onMap={(m) => {
            mA.current = m;
            if (m) {
              m.on("move", sync);
              sync();
            }
          }}
          testId="area-map"
        />
      </div>
      <div className="pointer-events-none absolute inset-0" style={{ clipPath: `inset(0 0 0 ${pos}px)` }} aria-hidden>
        <GeoMap
          {...common}
          ariaLabel={labels.b}
          area={fc(b)}
          navPosition="none"
          passive
          onMap={(m) => {
            mB.current = m;
            sync();
          }}
          testId="area-map-b"
        />
      </div>
      <div className="pointer-events-none absolute inset-y-0 z-10 w-0" style={{ left: pos }}>
        <div className="absolute inset-y-0 -left-[1.5px] w-[3px] bg-white shadow-[0_0_0_1px_rgba(11,19,38,0.35)]" />
        <button
          type="button"
          role="slider"
          aria-label={t("swHandle")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={w ? Math.round((pos / w) * 100) : 50}
          className="ip-swipe-knob pointer-events-auto absolute -left-[22px] top-1/2 -mt-[22px] grid h-11 w-11 cursor-ew-resize place-items-center rounded-full bg-white text-[var(--ip-ink)] shadow-[0_2px_10px_rgba(0,0,0,0.35)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)]"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={() => (drag.current = false)}
          onPointerCancel={() => (drag.current = false)}
          onKeyDown={onKey}
          data-testid="swipe-knob"
        >
          <ChevronsLeftRight size={20} aria-hidden />
        </button>
        <div className="absolute right-3.5 top-3.5 whitespace-nowrap rounded-[10px] bg-[rgba(11,19,38,0.88)] px-3 py-2 text-[14px] font-semibold text-white">
          {labels.a}
          <span className="block text-[12px] font-normal text-[#c6d1e6]">{labels.aSub}</span>
        </div>
        <div className="absolute left-3.5 top-3.5 whitespace-nowrap rounded-[10px] bg-[rgba(11,19,38,0.88)] px-3 py-2 text-[14px] font-semibold text-white">
          {labels.b}
          <span className="block text-[12px] font-normal text-[#c6d1e6]">{labels.bSub}</span>
        </div>
      </div>
    </div>
  );
}

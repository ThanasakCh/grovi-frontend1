import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import maplibregl, { type GeoJSONSource } from "maplibre-gl";
import type { Feature, Position } from "geojson";
import {
  ChevronRight, Eraser, Navigation, PencilRuler, Pentagon, Plus, Ruler, Search, SquareDashed, Undo2, X, Check,
} from "lucide-react";
import { btn, cx, inputCls, Sheet, useMediaQuery } from "../components/ui";
import { Keep } from "../components/ThaiKeep";
import { POINT_TYPE_LABELS, label, useT, type StringKey } from "../strings";
import { POINT_TYPE_STYLE, REVIEW_STYLE, chainageLabel, fmtDate, isShape, pointChainage } from "../format";
import type { Point, Segment } from "../types";
import { REPORT_CATEGORY_LABELS, REVIEW_STATUS_LABELS, isReport, labelOf, pick, reportAttrs, reviewStatusOf } from "../reportTypes";
import { metricLine } from "./chainage";
import {
  fmtArea, fmtLatLng, fmtLength, fmtMetres, fmtThaiArea, fmtUtm, lineMeasure, matchesAll, parseGoto, placeAlong, placeLabel, polygonMeasure, roundPosition, searchKey,
  type Box, type GotoQuery,
} from "./measure";

// Map tools on the Map tab (approved mock-ups _progress/maptools/04–06): ruler, measure area, go to
// (coordinates, UTM or km along the canal) and search (points and reports already loaded). All read-only:
// nothing is saved, so every role may use them; each role searches only the points it was sent.
//
// Desktop / iPad (≥ 768 px): four buttons below the 3D button; a tool's panel opens to their left. Phone: one
// tools button that opens a sheet listing the four tools; measuring uses a centre crosshair and a bottom panel.

export type MapToolId = "ruler" | "area" | "goto" | "search";
type MeasureKind = "ruler" | "area";
const isMeasure = (t: MapToolId | null): t is MeasureKind => t === "ruler" || t === "area";

/** An empty MapLibre control that React renders into (same pattern as the 3D button). */
class PortalControl implements maplibregl.IControl {
  el = document.createElement("div");
  onAdd() {
    this.el.className = "maplibregl-ctrl pw-tools";
    return this.el;
  }
  onRemove() {
    this.el.remove();
  }
}

const TOOL_ICON: Record<MapToolId, typeof Ruler> = {
  ruler: Ruler, area: SquareDashed, goto: Navigation, search: Search,
};
const TOOL_LABEL: Record<MapToolId, StringKey> = {
  ruler: "mtRuler", area: "mtArea", goto: "mtGoto", search: "mtSearch",
};

export interface MapToolsProps {
  map: maplibregl.Map | null;
  ready: boolean;
  /** The Map tab is the visible one. */
  active: boolean;
  tool: MapToolId | null;
  setTool: (t: MapToolId | null) => void;
  /** Placing a point: every tool is closed and its buttons are disabled. */
  disabled: boolean;
  /** < 768 px: one tools button and bottom panels / sheets. */
  phone: boolean;
  /** The point detail is a side drawer (≥ 900 px) rather than a bottom sheet. */
  drawer: boolean;
  points: Point[] | null;
  /** The centreline as drawn (km 0 first), when this role is sent one. */
  centerline: Position[] | null;
  segments: Segment[];
  onOpenPoint: (p: Point) => void;
  /**
   * Save the measured polygon as a survey area (the area form, editor and up). While it is not given (roles that
   * may not draw areas), the button stays disabled with "coming soon".
   */
  onSaveAsArea?: (ring: Position[]) => void;
}

export default function MapTools(props: MapToolsProps) {
  const { map, ready, active, tool, setTool, disabled, phone, drawer, points, centerline, segments, onOpenPoint, onSaveAsArea } = props;
  const { t } = useT();
  const [el, setEl] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!map || !ready) return;
    const c = new PortalControl();
    map.addControl(c, "top-right");
    setEl(c.el);
    return () => {
      setEl(null);
      try {
        map.removeControl(c);
      } catch {
        // map already removed
      }
    };
  }, [map, ready]);

  // Mouse users get the live segment to the cursor; touch screens use the map centre.
  const fine = useMediaQuery("(hover: hover) and (pointer: fine)");
  const touch = !fine;
  const [sheetOpen, setSheetOpen] = useState(false);
  const measureKind = isMeasure(tool) ? tool : null;
  const measure = useMeasure(map, ready && active, measureKind, touch);
  const [gotoTarget, setGotoTarget] = useState<GotoTarget | null>(null);

  // Placing a point closes every tool (the buttons are disabled meanwhile).
  useEffect(() => {
    if (disabled) {
      setTool(null);
      setSheetOpen(false);
    }
  }, [disabled, setTool]);

  // Escape closes the open tool (a sheet or dialog on top handles its own Escape first).
  useEffect(() => {
    if (!tool || !active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      setTool(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tool, active, setTool]);

  const line = useMemo(() => (centerline && centerline.length >= 2 ? metricLine(centerline) : null), [centerline]);

  // The go-to marker: a dot with a callout; gone at the next tap on the map or the next go-to.
  useEffect(() => {
    if (!map || !ready || !gotoTarget) return;
    const el = gotoMarkerElement(gotoTarget.title, gotoTarget.value);
    const marker = new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat([gotoTarget.lng, gotoTarget.lat]).addTo(map);
    const clear = () => setGotoTarget(null);
    // The tap that ends a fly-to is not a "tap elsewhere": listen from the next one.
    const timer = window.setTimeout(() => map.on("click", clear), 0);
    return () => {
      window.clearTimeout(timer);
      map.off("click", clear);
      marker.remove();
    };
  }, [map, ready, gotoTarget]);

  const go = useCallback(
    (target: GotoTarget) => {
      if (!map) return;
      setGotoTarget(target);
      map.flyTo({ center: [target.lng, target.lat], zoom: Math.max(map.getZoom(), 17), duration: 800 });
      if (phone) setTool(null);
    },
    [map, phone, setTool],
  );

  const openPoint = useCallback(
    (p: Point) => {
      onOpenPoint(p);
      // The detail is a bottom sheet below 900 px: the search panel would sit on it.
      if (phone || !drawer) setTool(null);
    },
    [onOpenPoint, phone, drawer, setTool],
  );

  const toggleTool = (id: MapToolId) => setTool(tool === id ? null : id);

  // Panel height: what is left of the map below the tool buttons (the 3D options and compass move them down).
  const [panelMax, setPanelMax] = useState(480);
  useEffect(() => {
    if (!el || !map || phone || !tool) return;
    const measure = () => {
      const box = map.getContainer().getBoundingClientRect();
      const top = el.getBoundingClientRect().top;
      setPanelMax(Math.max(220, Math.round(box.bottom - top - 52)));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [el, map, phone, tool]);

  const toolbar = el
    ? createPortal(
        phone ? (
          <div className="maplibregl-ctrl-group">
            <button
              type="button"
              className="pw-3d-btn"
              aria-pressed={sheetOpen || tool !== null}
              aria-label={t("mtTools")}
              title={disabled ? t("mtDisabledPlacing") : t("mtTools")}
              aria-haspopup="dialog"
              disabled={disabled}
              onClick={() => setSheetOpen(true)}
              data-testid="map-tools"
            >
              <PencilRuler size={21} aria-hidden />
            </button>
          </div>
        ) : (
          <>
            <div className="maplibregl-ctrl-group" role="toolbar" aria-label={t("mtTools")} aria-orientation="vertical">
              {(["ruler", "area", "goto", "search"] as const).map((id) => {
                const Icon = TOOL_ICON[id];
                const pressed = tool === id;
                return (
                  <button
                    key={id}
                    type="button"
                    className="pw-3d-btn"
                    aria-pressed={pressed}
                    aria-label={t(TOOL_LABEL[id])}
                    title={disabled ? t("mtDisabledPlacing") : t(TOOL_LABEL[id])}
                    disabled={disabled}
                    onClick={() => toggleTool(id)}
                    data-testid={`map-tool-${id}`}
                  >
                    <Icon size={20} aria-hidden />
                  </button>
                );
              })}
            </div>
            {tool && (
              <section
                role="dialog"
                aria-label={t(tool === "goto" ? "mtGotoTitle" : tool === "search" ? "mtSearch" : "mtMeasure")}
                className="pw-tools-panel flex flex-col overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white p-3 shadow-xl"
                style={{ width: tool === "goto" || tool === "search" ? 340 : 300, maxHeight: panelMax }}
                data-testid="map-tool-panel"
                data-tool={tool}
              >
                {isMeasure(tool) ? (
                  <MeasurePanel measure={measure} kind={tool} setKind={setTool} touch={touch} variant="side" onClose={() => setTool(null)} onSaveAsArea={onSaveAsArea} />
                ) : tool === "goto" ? (
                  <ToolPanelHead icon={Navigation} title={t("mtGotoTitle")} onClose={() => setTool(null)}>
                    <GotoBody line={line} segments={segments} onGo={go} />
                  </ToolPanelHead>
                ) : (
                  <ToolPanelHead icon={Search} title={t("mtSearch")} onClose={() => setTool(null)}>
                    <SearchBody points={points} onOpen={openPoint} />
                  </ToolPanelHead>
                )}
              </section>
            )}
          </>
        ),
        el,
      )
    : null;

  // Phone measuring: the panel covers the lower part of the map, so the map centre (where the crosshair and
  // "add point at centre" are) moves up into the part that stays visible (map padding = the panel height).
  const phonePanel = useRef<HTMLDivElement>(null);
  const [phonePad, setPhonePad] = useState(0);
  const phoneMeasuring = Boolean(phone && measureKind && active);
  useEffect(() => {
    const node = phonePanel.current;
    if (!phoneMeasuring || !node) return;
    const report = () => setPhonePad(Math.round(node.getBoundingClientRect().height));
    report();
    const ro = new ResizeObserver(report);
    ro.observe(node);
    return () => {
      ro.disconnect();
      setPhonePad(0);
    };
  }, [phoneMeasuring]);
  const padApplied = useRef(0);
  useEffect(() => {
    if (!map || !ready || padApplied.current === phonePad) return;
    padApplied.current = phonePad;
    map.easeTo({ padding: { top: 0, left: 0, right: 0, bottom: phonePad }, duration: 0 });
  }, [map, ready, phonePad]);

  const showCross = active && !disabled && measureKind && touch && !measure.done;

  return (
    <>
      {toolbar}
      {showCross && <CentreCross bottom={phoneMeasuring ? phonePad : 0} />}
      {phone && measureKind && active && (
        <div ref={phonePanel} className="absolute inset-x-0 bottom-0 z-20 p-2 flex justify-center" data-testid="map-tool-panel" data-tool={measureKind}>
          <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 p-3">
            <MeasurePanel measure={measure} kind={measureKind} setKind={setTool} touch variant="bottom" onClose={() => setTool(null)} onSaveAsArea={onSaveAsArea} />
          </div>
        </div>
      )}
      {phone && (
        <>
          <Sheet open={sheetOpen && active} onClose={() => setSheetOpen(false)} title={t("mtTools")}>
            <ToolsSheetBody
              tool={tool}
              onPick={(id) => {
                setSheetOpen(false);
                setTool(id);
              }}
            />
          </Sheet>
          <Sheet open={tool === "goto" && active} onClose={() => setTool(null)} title={t("mtGotoTitle")}>
            <GotoBody line={line} segments={segments} onGo={go} />
          </Sheet>
          <Sheet open={tool === "search" && active} onClose={() => setTool(null)} title={t("mtSearch")}>
            <SearchBody points={points} onOpen={openPoint} />
          </Sheet>
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------- panels

function ToolPanelHead({ icon: Icon, title, onClose, children, extra }: { icon: typeof Ruler; title: string; onClose: () => void; children?: ReactNode; extra?: ReactNode }) {
  const { t } = useT();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <Icon size={18} className="shrink-0 text-slate-700" aria-hidden />
        <h2 className="flex-1 min-w-0 text-base font-bold text-slate-900">
          {title}
          {extra}
        </h2>
        <button type="button" className={cx(btn.icon, "w-9 h-9 pointer-coarse:w-11 pointer-coarse:h-11")} onClick={onClose} aria-label={t("close")} data-testid="map-tool-close">
          <X size={20} />
        </button>
      </div>
      {children}
    </div>
  );
}

function Stat({ label: l, value, sub, testId }: { label: string; value: string; sub?: string; testId?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 min-w-0" data-testid={testId}>
      <div className="text-xs text-slate-600">{l}</div>
      <div className="text-lg font-bold leading-snug text-slate-900 tabular-nums break-words">{value}</div>
      {sub && <div className="text-xs text-slate-600 tabular-nums">{sub}</div>}
    </div>
  );
}

function MeasurePanel({
  measure, kind, setKind, touch, variant, onClose, onSaveAsArea,
}: {
  measure: Measure;
  kind: MeasureKind;
  setKind: (k: MapToolId) => void;
  touch: boolean;
  variant: "side" | "bottom";
  onClose: () => void;
  onSaveAsArea?: (ring: Position[]) => void;
}) {
  const { t, lang } = useT();
  const { stats, pts, done } = measure;
  const bottom = variant === "bottom";
  const Icon = kind === "ruler" ? Ruler : SquareDashed;
  const hint = done ? t(touch ? "mtHintDoneTouch" : "mtHintDone") : touch ? t("mtHintTouch") : t(kind === "ruler" ? "mtHintLine" : "mtHintArea");
  const canFinish = !done && pts.length >= (kind === "ruler" ? 2 : 3);
  const canSave = Boolean(onSaveAsArea) && kind === "area" && done && pts.length >= 3;
  const tabs = (
    <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1" role="tablist" aria-label={t("mtMeasure")}>
      {(["ruler", "area"] as const).map((k) => {
        const I = k === "ruler" ? Ruler : SquareDashed;
        return (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={kind === k}
            onClick={() => setKind(k)}
            className={cx("inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg text-sm font-semibold", kind === k ? "bg-white text-slate-900 shadow" : "text-slate-600 hover:bg-slate-200")}
            data-testid={`measure-mode-${k}`}
          >
            <I size={16} aria-hidden /> {t(k === "ruler" ? "mtDistance" : "mtArea")}
          </button>
        );
      })}
    </div>
  );
  const ruler = stats.kind === "ruler" ? stats : null;
  const area = stats.kind === "area" ? stats : null;
  const segCount = ruler ? ruler.segments.length : 0;
  const statsBlock = ruler ? (
    bottom ? (
      <div className="grid grid-cols-2 gap-2">
        <Stat label={t("mtTotal")} value={fmtLength(ruler.total, lang)} sub={t("mtSegCount", { n: segCount, m: fmtMetres(ruler.total, lang) })} testId="measure-total" />
        <Stat label={t("mtLastSeg")} value={segCount ? fmtLength(ruler.segments[segCount - 1], lang) : "–"} sub={ruler.live ? t("mtSegLive") : undefined} />
      </div>
    ) : (
      <div data-testid="measure-total">
        <div className="text-xs text-slate-600">{t("mtTotal")}</div>
        <div className="text-2xl font-bold leading-tight text-slate-900 tabular-nums">{fmtLength(ruler.total, lang)}</div>
        <div className="text-xs text-slate-600 tabular-nums">{t("mtSegCount", { n: segCount, m: fmtMetres(ruler.total, lang) })}</div>
      </div>
    )
  ) : area ? (
    <div className={cx("grid gap-2", bottom ? "grid-cols-2" : "grid-cols-1")}>
      <Stat label={t("mtAreaLabel")} value={fmtArea(area.area, lang)} sub={fmtThaiArea(area.area, lang)} testId="measure-area" />
      <Stat label={t("mtPerimeter")} value={fmtLength(area.perimeter, lang)} sub={t("mtCorners", { n: area.corners })} testId="measure-perimeter" />
    </div>
  ) : null;

  return (
    <ToolPanelHead
      icon={Icon}
      title={bottom ? t(kind === "ruler" ? "mtDistance" : "mtArea") : t("mtMeasure")}
      extra={bottom ? <span className="font-normal text-slate-500"> · {t("mtPoints", { n: pts.length })}</span> : undefined}
      onClose={onClose}
    >
      {tabs}
      {statsBlock}
      {ruler && !bottom && segCount > 0 && (
        <ol className="border-t border-slate-100 tabular-nums" data-testid="measure-segments">
          {ruler.segments.map((s, i) => {
            const live = ruler.live && i === segCount - 1;
            return (
              <li key={i} className={cx("flex justify-between gap-2 border-b border-slate-100 py-1.5 text-sm", live && "text-slate-500")}>
                <span className="text-slate-600">{live ? `${t("mtSeg", { n: i + 1 })} · ${t("mtSegLive")}` : t("mtSeg", { n: i + 1 })}</span>
                <b className="font-semibold">{fmtLength(s, lang)}</b>
              </li>
            );
          })}
        </ol>
      )}
      {!bottom && <p className="text-xs leading-relaxed text-slate-600"><Keep text={hint} /></p>}
      {kind === "area" && (
        <button
          type="button"
          className={cx(btn.secondary, "w-full text-sky-800 disabled:cursor-not-allowed disabled:opacity-60")}
          disabled={!canSave}
          onClick={() => canSave && onSaveAsArea?.(pts)}
          aria-describedby={onSaveAsArea ? undefined : "mt-save-soon"}
          data-testid="measure-save-area"
        >
          <Pentagon size={16} aria-hidden /> {t("mtSaveArea")}
          {!onSaveAsArea && (
            <span id="mt-save-soon" className="rounded-full bg-slate-100 px-2 text-xs font-semibold text-slate-600">{t("mtSoon")}</span>
          )}
        </button>
      )}
      {touch && (
        <button type="button" className={cx(btn.primary, "w-full min-h-12 text-base")} onClick={measure.addCentre} data-testid="measure-add-centre">
          <Plus size={20} aria-hidden /> {t("mtPlaceCentre")}
        </button>
      )}
      <div className="grid grid-cols-3 gap-1.5">
        <button type="button" className={cx(btn.secondary, "px-1.5 gap-1")} onClick={measure.undo} disabled={!pts.length} data-testid="measure-undo">
          <Undo2 size={16} aria-hidden /> {t("mtUndo")}
        </button>
        <button type="button" className={cx(btn.secondary, "px-1.5 gap-1")} onClick={measure.clear} disabled={!pts.length} data-testid="measure-clear">
          <Eraser size={16} aria-hidden /> {t("mtClear")}
        </button>
        {touch ? (
          <button type="button" className={cx(btn.secondary, "px-1.5 gap-1")} onClick={measure.finish} disabled={!canFinish} data-testid="measure-finish">
            <Check size={16} aria-hidden /> {t("mtFinish")}
          </button>
        ) : (
          <button type="button" className={cx(btn.secondary, "px-1.5 gap-1")} onClick={onClose}>
            <X size={16} aria-hidden /> {t("close")}
          </button>
        )}
      </div>
      {bottom && <p className="text-xs leading-relaxed text-slate-600"><Keep text={hint} /></p>}
    </ToolPanelHead>
  );
}

function ToolsSheetBody({ tool, onPick }: { tool: MapToolId | null; onPick: (id: MapToolId) => void }) {
  const { t } = useT();
  const row = (id: MapToolId, title: StringKey, desc: StringKey) => {
    const Icon = TOOL_ICON[id];
    return (
      <button
        key={id}
        type="button"
        aria-current={tool === id ? "true" : undefined}
        onClick={() => onPick(id)}
        className="flex w-full min-h-[60px] items-center gap-3 rounded-xl px-2 py-1.5 text-left hover:bg-slate-50 active:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
        data-testid={`map-tools-row-${id}`}
      >
        <span className={cx("inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px]", tool === id ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-700")} aria-hidden>
          <Icon size={20} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold leading-snug text-slate-900">{t(title)}</span>
          <span className="block text-[13px] leading-snug text-slate-600">{t(desc)}</span>
        </span>
        <ChevronRight size={20} className="shrink-0 text-slate-400" aria-hidden />
      </button>
    );
  };
  return (
    <div className="-mx-2 -mt-2 flex flex-col gap-0.5">
      {row("ruler", "mtDistance", "mtDistanceDesc")}
      {row("area", "mtArea", "mtAreaDesc")}
      {row("goto", "mtGotoTitle", "mtGotoDesc")}
      {row("search", "mtSearch", "mtSearchDesc")}
    </div>
  );
}

// ---------------------------------------------------------------- go to

interface GotoTarget {
  lng: number;
  lat: number;
  title: string;
  value: string;
}

function GotoBody({ line, segments, onGo }: { line: ReturnType<typeof metricLine> | null; segments: Segment[]; onGo: (t: GotoTarget) => void }) {
  const { t, lang } = useT();
  const [text, setText] = useState("");
  const [tried, setTried] = useState(false);
  const inputId = useId();
  const q = useMemo(() => parseGoto(text), [text]);
  const res = useMemo(() => resolveGoto(q, line, segments), [q, line, segments]);
  const error: string | null =
    res.kind === "error"
      ? res.reason === "empty" ? t("mtGotoErrEmpty")
        : res.reason === "range" ? t("mtGotoErrRange")
        : res.reason === "noLine" ? t("mtGotoNoLine")
        : res.reason === "outside" ? t("mtGotoOutside", { len: fmtLength(line?.length ?? 0, lang), km: chainageLabel(res.m ?? 0, lang) })
        : t("mtGotoErrFormat")
      : null;
  // A km without a centreline (or past its end) is said at once; other mistakes after Enter / the button.
  const showError = error && (tried || (res.kind === "error" && (res.reason === "noLine" || res.reason === "outside")));
  const go = () => {
    setTried(true);
    if (res.kind !== "ok") return;
    onGo({
      lng: res.lng, lat: res.lat,
      title: res.from === "km" ? t("stationTapTitle") : t("mtGotoHere"),
      value: res.from === "km" ? chainageLabel(res.m, lang) : fmtLatLng(res.lat, res.lng),
    });
  };
  const ex = (k: string, v: string) => (
    <li className="flex gap-2 text-[13px] leading-normal">
      <span className="w-28 shrink-0 text-slate-600">{k}</span>
      <span className="font-semibold text-slate-800 tabular-nums">{v}</span>
    </li>
  );
  return (
    <div className="flex flex-col gap-3">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          go();
        }}
      >
        <label htmlFor={inputId} className="sr-only">{t("mtGotoTitle")}</label>
        <div className="relative">
          <Navigation size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden />
          <input
            id={inputId}
            data-autofocus
            autoFocus
            className={cx(inputCls, "pl-9 pr-11 text-base! tabular-nums")}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t("mtGotoPlaceholder")}
            autoComplete="off"
            enterKeyHint="go"
            aria-invalid={showError ? true : undefined}
            aria-describedby={showError ? `${inputId}-err` : undefined}
            data-testid="goto-input"
          />
          {text && (
            <button type="button" className={cx(btn.icon, "absolute right-0 top-1/2 -translate-y-1/2 text-slate-500")} onClick={() => { setText(""); setTried(false); }} aria-label={t("mtSearchClear")}>
              <X size={16} />
            </button>
          )}
        </div>
      </form>
      {showError && (
        <p id={`${inputId}-err`} role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800" data-testid="goto-error">
          <Keep text={error!} />
        </p>
      )}
      {res.kind === "ok" && (
        <div className="flex flex-col gap-0.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5" data-testid="goto-result">
          <div className="text-xs font-semibold text-emerald-800">{t(res.from === "km" ? "mtGotoFoundKm" : res.from === "utm" ? "mtGotoFoundUtm" : "mtGotoFoundLatLng")}</div>
          {res.from === "km" && (
            <div className="flex flex-wrap items-center gap-x-2 text-[15px] font-bold tabular-nums">
              {chainageLabel(res.m, lang)}
              {res.segment && (
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <span aria-hidden>·</span>
                  <span className="inline-block h-2.5 w-2.5 rounded-[3px]" style={{ background: res.segment.color }} aria-hidden />
                  {res.segment.name}
                </span>
              )}
            </div>
          )}
          <div className="text-xs leading-normal text-slate-700 tabular-nums">
            {fmtLatLng(res.lat, res.lng)}
            <br />
            {fmtUtm(res.lng, res.lat)}
          </div>
        </div>
      )}
      <button type="button" className={cx(btn.primary, "w-full")} onClick={go} data-testid="goto-go">
        <Navigation size={16} aria-hidden /> {t("mtGotoGo")}
      </button>
      <div>
        <div className="mb-1 text-xs font-semibold text-slate-600">{t("mtGotoExamples")}</div>
        <ul className="flex flex-col gap-0.5">
          {ex(t("mtExLatLng"), "18.85, 98.97")}
          {ex(t("mtExKm"), t("mtExKmVal"))}
          {ex("UTM", "47N 497612 2084905")}
        </ul>
      </div>
    </div>
  );
}

type GotoResolved =
  | { kind: "ok"; from: "latlng" | "utm" | "km"; lng: number; lat: number; m: number; segment: Segment | null }
  | { kind: "error"; reason: "empty" | "format" | "range" | "noLine" | "outside"; m?: number };

/** A parsed "go to" query → a place (km along the canal needs the centreline). */
function resolveGoto(q: GotoQuery, line: ReturnType<typeof metricLine> | null, segments: Segment[]): GotoResolved {
  if (q.kind === "error") return q;
  if (q.kind === "km") {
    if (!line) return { kind: "error", reason: "noLine" };
    // Half a metre of slack for "the end of the line" typed as a round number.
    if (q.m > line.length + 0.5) return { kind: "error", reason: "outside", m: q.m };
    const [lng, lat] = line.at(q.m).pos;
    const segment = segments.find((s) => q.m >= s.start_m && q.m < s.end_m) ?? null;
    return { kind: "ok", from: "km", lng, lat, m: q.m, segment };
  }
  return { kind: "ok", from: q.kind, lng: q.lng, lat: q.lat, m: 0, segment: null };
}

function gotoMarkerElement(title: string, value: string): HTMLElement {
  const el = document.createElement("div");
  el.className = "pw-mt-label";
  el.setAttribute("aria-hidden", "true");
  el.dataset.testid = "goto-marker";
  el.style.pointerEvents = "none";
  el.style.width = "16px";
  el.style.height = "16px";
  const dot = document.createElement("div");
  dot.style.cssText = "width:16px;height:16px;border-radius:50%;background:#10b981;border:3px solid #fff;box-shadow:0 0 0 2px #0f172a;box-sizing:border-box";
  const callout = document.createElement("div");
  callout.style.cssText =
    "position:absolute;right:26px;top:50%;transform:translateY(-50%);padding:6px 12px;background:#fff;border-radius:12px;box-shadow:0 4px 14px rgba(0,0,0,.35);white-space:nowrap;font-family:inherit";
  const a = document.createElement("div");
  a.style.cssText = "font-size:11px;line-height:1.3;color:#475569";
  a.textContent = title;
  const b = document.createElement("div");
  b.style.cssText = "font-size:16px;line-height:1.25;font-weight:700;color:#0f172a;font-variant-numeric:tabular-nums";
  b.textContent = value;
  callout.append(a, b);
  el.append(dot, callout);
  return el;
}

// ---------------------------------------------------------------- search

const MAX_RESULTS = 60;

interface Hit {
  p: Point;
  rank: number;
  noteHit: string | null;
}

function SearchBody({ points, onOpen }: { points: Point[] | null; onOpen: (p: Point) => void }) {
  const { t, lang } = useT();
  const [q, setQ] = useState("");
  const inputId = useId();
  // One lower-cased, Thai-folded text per point: code, title, note and (reports) the category name.
  const index = useMemo(
    () =>
      (points ?? []).map((p) => {
        const cat = isReport(p) ? reportAttrs(p).report_category : undefined;
        const catText = cat ? `${pick(REPORT_CATEGORY_LABELS[cat], "TH")} ${pick(REPORT_CATEGORY_LABELS[cat], "EN")}` : "";
        return { p, code: searchKey(p.code), title: searchKey(p.title), notes: searchKey(p.notes), all: searchKey([p.code, p.title, p.notes, catText].filter(Boolean).join(" ")) };
      }),
    [points],
  );
  const hits = useMemo(() => {
    const key = searchKey(q);
    if (!key) return null;
    const out: Hit[] = [];
    for (const r of index) {
      if (!matchesAll(r.all, q)) continue;
      const rank = r.code === key ? 0 : r.code.startsWith(key) ? 1 : r.code.includes(key) ? 2 : r.title.includes(key) ? 3 : 4;
      const first = key.split(" ")[0];
      out.push({ p: r.p, rank, noteHit: r.notes.includes(first) && !r.title.includes(first) && !r.code.includes(first) ? excerpt(r.p.notes ?? "", first) : null });
    }
    out.sort((a, b) => a.rank - b.rank || a.p.code.localeCompare(b.p.code, "th", { numeric: true }));
    return out;
  }, [index, q]);
  const shown = hits?.slice(0, MAX_RESULTS) ?? [];
  const groups: { key: string; title: StringKey; items: Hit[] }[] = [
    { key: "points", title: "mtGroupPoints", items: shown.filter((h) => !isReport(h.p) && !isShape(h.p)) },
    { key: "reports", title: "mtGroupReports", items: shown.filter((h) => isReport(h.p)) },
    // Survey areas ("วาดพื้นที่"): opening one frames the whole shape.
    { key: "areas", title: "mtGroupAreas", items: shown.filter((h) => isShape(h.p)) },
  ];

  return (
    <div className="flex flex-col gap-3">
      <div>
        <label htmlFor={inputId} className="sr-only">{t("mtSearch")}</label>
        <div className="relative">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden />
          <input
            id={inputId}
            type="search"
            data-autofocus
            autoFocus
            className={cx(inputCls, "pl-9 pr-11 text-base! [&::-webkit-search-cancel-button]:hidden")}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("mtSearchPlaceholder")}
            autoComplete="off"
            enterKeyHint="search"
            aria-controls={`${inputId}-results`}
            data-testid="search-input"
          />
          {q && (
            <button type="button" className={cx(btn.icon, "absolute right-0 top-1/2 -translate-y-1/2 text-slate-500")} onClick={() => setQ("")} aria-label={t("mtSearchClear")}>
              <X size={16} />
            </button>
          )}
        </div>
        <p className="mt-1.5 text-xs text-slate-600" role="status" data-testid="search-count">
          {t("mtSearchHint")}
          {hits && <> · {hits.length ? t("mtSearchCount", { n: hits.length }) : t("mtSearchNone")}</>}
          {!points && <> · {t("mtSearchNotLoaded")}</>}
        </p>
      </div>
      <div id={`${inputId}-results`} className="-mx-1 flex flex-col gap-0.5" data-testid="search-results">
        {groups.map((g) =>
          g.items.length ? (
            <section key={g.key} aria-label={t(g.title)} data-group={g.key}>
              <h3 className="px-2 pt-1 text-xs font-semibold text-slate-600">
                {t(g.title)} ({g.items.length})
              </h3>
              <ul>
                {g.items.map((h) => (
                  <li key={h.p.id}>
                    <SearchRow hit={h} lang={lang} onOpen={() => onOpen(h.p)} noteWord={t("mtNote")} />
                  </li>
                ))}
              </ul>
            </section>
          ) : null,
        )}
        {hits && hits.length > MAX_RESULTS && <p className="px-2 text-xs text-slate-600">{t("mtSearchMore", { n: MAX_RESULTS })}</p>}
      </div>
    </div>
  );
}

function excerpt(text: string, word: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const i = searchKey(flat).indexOf(word);
  if (i < 0 || flat.length <= 40) return flat;
  const start = Math.max(0, i - 14);
  return `${start > 0 ? "…" : ""}${flat.slice(start, start + 40)}${start + 40 < flat.length ? "…" : ""}`;
}

function SearchRow({ hit, lang, onOpen, noteWord }: { hit: Hit; lang: "TH" | "EN"; onOpen: () => void; noteWord: string }) {
  const { p } = hit;
  const report = isReport(p);
  const style = POINT_TYPE_STYLE[report ? "report" : p.point_type] ?? POINT_TYPE_STYLE.other;
  const status = reviewStatusOf(p);
  const chip = report || status ? (status ? { text: labelOf(REVIEW_STATUS_LABELS, status, lang), ...REVIEW_STYLE[status] } : null) : { text: label(POINT_TYPE_LABELS, p.point_type, lang), bg: "#ecfdf5", fg: "#065f46", border: "#a7f3d0" };
  const cat = report ? reportAttrs(p).report_category : undefined;
  const what = [report && cat ? labelOf(REPORT_CATEGORY_LABELS, cat, lang) : null, p.title].filter(Boolean).join(" · ") || label(POINT_TYPE_LABELS, p.point_type, lang);
  const where = [pointChainage(p, lang), fmtDate(p.observed_at, lang)].filter(Boolean).join(" · ");
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full min-h-14 items-center gap-2.5 rounded-xl px-2 py-1.5 text-left hover:bg-slate-100 active:bg-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
      data-testid="search-result"
      data-id={p.id}
    >
      <span
        aria-hidden
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-white text-[11px] font-extrabold leading-none shadow-[0_0_0_1px_#cbd5e1]"
        style={{ background: style.color, color: style.text }}
      >
        {style.glyph}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5">
          <b className="text-sm font-bold text-slate-900">{p.code}</b>
          {chip && (
            <span className="rounded-full border px-2 text-xs font-semibold leading-[1.6]" style={{ background: chip.bg, color: chip.fg, borderColor: chip.border }}>
              {chip.text}
            </span>
          )}
        </span>
        <span className="block text-[13px] leading-snug text-slate-700 break-words">
          {what}
          {hit.noteHit && <> · {noteWord} “{hit.noteHit}”</>}
        </span>
        {where && <span className="block text-xs leading-snug text-slate-600 tabular-nums">{where}</span>}
      </span>
    </button>
  );
}

// ---------------------------------------------------------------- centre crosshair (measuring on touch screens)

function CentreCross({ bottom = 0 }: { bottom?: number }) {
  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center" style={{ paddingBottom: bottom }} aria-hidden data-testid="map-tools-cross">
      <div className="relative h-7 w-7">
        <div className="absolute left-1/2 top-0 bottom-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_0_1.5px_rgba(15,23,42,0.8)]" />
        <div className="absolute top-1/2 left-0 right-0 h-0.5 -translate-y-1/2 bg-white shadow-[0_0_0_1.5px_rgba(15,23,42,0.8)]" />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- measuring on the map

type Stats =
  | { kind: "ruler"; segments: number[]; total: number; live: boolean }
  | { kind: "area"; area: number; perimeter: number; sides: number[]; corners: number; live: boolean };

interface Measure {
  pts: Position[];
  done: boolean;
  stats: Stats;
  undo: () => void;
  clear: () => void;
  finish: () => void;
  addCentre: () => void;
}

/** A measuring label: where it belongs, its text, and the offsets (from its size) it may take, in order. */
interface Lbl {
  at: Position;
  text: string;
  sub?: string;
  cls: "len" | "pill";
  spots: (w: number, h: number) => [number, number][];
  /** A length label belongs to this segment: it may slide along it to a stretch that no control covers. */
  seg?: [Position, Position];
}

interface LabelSlot {
  marker: maplibregl.Marker;
  body: HTMLDivElement;
  label: Lbl;
}

/**
 * What covers the map near its edges: the control columns (zoom, 3D, tools), the top-left buttons
 * (`data-map-cover`) and the phone's measuring panel, in the map's own pixels.
 */
export function mapCovers(map: maplibregl.Map): Box[] {
  const container = map.getContainer();
  const root = container.parentElement ?? container;
  const r = container.getBoundingClientRect();
  const out: Box[] = [];
  const sel =
    ".maplibregl-ctrl-top-right > .maplibregl-ctrl, .maplibregl-ctrl-top-left > .maplibregl-ctrl, " +
    ".maplibregl-ctrl-bottom-right > .maplibregl-ctrl, .maplibregl-ctrl-bottom-left > .maplibregl-ctrl, " +
    "[data-map-cover] > *, [data-testid='map-tool-panel'] > *";
  root.querySelectorAll<HTMLElement>(sel).forEach((el) => {
    const b = el.getBoundingClientRect();
    if (b.width < 1 || b.height < 1) return;
    out.push({ left: b.left - r.left, top: b.top - r.top, right: b.right - r.left, bottom: b.bottom - r.top });
  });
  return out;
}

/** Give every label the first of its places that nothing covers (or the nearest clear spot). */
function placeLabels(map: maplibregl.Map, slots: LabelSlot[]) {
  if (!slots.length) return;
  const covers = mapCovers(map);
  const canvas = map.getContainer();
  const view = { w: canvas.clientWidth, h: canvas.clientHeight };
  // The total / area pill first: the length labels then keep clear of it too.
  const ordered = [...slots.filter((s) => s.label.cls === "pill"), ...slots.filter((s) => s.label.cls !== "pill")];
  for (const s of ordered) {
    const w = s.body.offsetWidth;
    const h = s.body.offsetHeight;
    const { seg } = s.label;
    let at: { x: number; y: number };
    let offset: [number, number];
    if (seg) {
      const a = map.project(seg[0] as [number, number]);
      const b = map.project(seg[1] as [number, number]);
      const r = placeAlong(a, b, { w, h }, s.label.spots(w, h), covers, view);
      at = { x: a.x + (b.x - a.x) * r.t, y: a.y + (b.y - a.y) * r.t };
      offset = r.offset;
      s.marker.setLngLat([seg[0][0] + (seg[1][0] - seg[0][0]) * r.t, seg[0][1] + (seg[1][1] - seg[0][1]) * r.t]);
    } else {
      at = map.project(s.label.at as [number, number]);
      offset = placeLabel(at, { w, h }, s.label.spots(w, h), covers, view);
    }
    s.marker.setOffset(offset);
    if (s.label.cls === "pill") {
      const x = at.x + offset[0];
      const y = at.y + offset[1];
      covers.push({ left: x - w / 2, top: y - h / 2, right: x + w / 2, bottom: y + h / 2 });
    }
  }
}

const SRC = "mt-measure";
const LAYERS = ["mt-fill", "mt-casing", "mt-line", "mt-live", "mt-vert"];
const INK = "#0f172a";

/**
 * Ruler and area drawing: vertices from clicks / taps (and "add point at centre" on touch screens), the live
 * segment to the mouse (desktop) or the map centre (touch), a GeoJSON source for the shape and HTML labels
 * (segment lengths, total, area). Everything is removed when the tool closes; nothing is saved.
 */
function useMeasure(map: maplibregl.Map | null, enabled: boolean, kind: MeasureKind | null, touch: boolean): Measure {
  const { t, lang } = useT();
  const [pts, setPts] = useState<Position[]>([]);
  const [done, setDone] = useState(false);
  const [live, setLive] = useState<Position | null>(null);
  const on = Boolean(map && enabled && kind);
  const state = useRef({ pts, done, kind, touch });
  state.current = { pts, done, kind, touch };

  // Closing the tool forgets the measurement (switching ruler ↔ area keeps the points).
  useEffect(() => {
    if (!kind) {
      setPts([]);
      setDone(false);
      setLive(null);
    }
  }, [kind]);

  // Map events while measuring.
  useEffect(() => {
    if (!on || !map) return;
    const canvas = map.getCanvas();
    const dbl = map.doubleClickZoom.isEnabled();
    map.doubleClickZoom.disable();
    if (!state.current.touch) canvas.style.cursor = "crosshair";
    const add = (p: Position) => {
      const s = state.current;
      if (s.done) {
        setDone(false);
        setPts([p]);
        return;
      }
      setPts((prev) => [...prev, p]);
    };
    const onClick = (e: maplibregl.MapMouseEvent) => {
      const s = state.current;
      // Area: a click on the first corner closes the shape.
      if (s.kind === "area" && !s.done && s.pts.length >= 3) {
        const first = map.project(s.pts[0] as [number, number]);
        if (Math.hypot(first.x - e.point.x, first.y - e.point.y) <= 12) {
          setDone(true);
          return;
        }
      }
      add([e.lngLat.lng, e.lngLat.lat]);
    };
    const onDbl = (e: maplibregl.MapMouseEvent) => {
      e.preventDefault();
      // The two clicks of a double-click each added a vertex at the same spot: keep one, then finish.
      setPts((prev) => {
        if (prev.length < 2) return prev;
        const a = map.project(prev[prev.length - 1] as [number, number]);
        const b = map.project(prev[prev.length - 2] as [number, number]);
        return Math.hypot(a.x - b.x, a.y - b.y) <= 6 ? prev.slice(0, -1) : prev;
      });
      setDone(true);
    };
    const onMove = (e: maplibregl.MapMouseEvent) => {
      if (!state.current.touch) setLive([e.lngLat.lng, e.lngLat.lat]);
    };
    const onOut = () => {
      if (!state.current.touch) setLive(null);
    };
    const onCentre = () => {
      if (!state.current.touch) return;
      const c = map.getCenter();
      setLive([c.lng, c.lat]);
    };
    onCentre();
    map.on("click", onClick);
    map.on("dblclick", onDbl);
    map.on("mousemove", onMove);
    map.on("mouseout", onOut);
    map.on("move", onCentre);
    return () => {
      map.off("click", onClick);
      map.off("dblclick", onDbl);
      map.off("mousemove", onMove);
      map.off("mouseout", onOut);
      map.off("move", onCentre);
      if (dbl) map.doubleClickZoom.enable();
      canvas.style.cursor = "";
      setLive(null);
    };
  }, [on, map]);

  // Touch: the live point follows the map centre (also right after switching from mouse to touch).
  useEffect(() => {
    if (on && map && touch) {
      const c = map.getCenter();
      setLive([c.lng, c.lat]);
    }
  }, [on, map, touch]);

  // The shape on the map: source + layers (added on top of everything while measuring).
  useEffect(() => {
    if (!on || !map) return;
    map.addSource(SRC, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({ id: "mt-fill", type: "fill", source: SRC, filter: ["==", ["get", "k"], "fill"], paint: { "fill-color": "#ffffff", "fill-opacity": 0.22 } });
    map.addLayer({
      id: "mt-casing", type: "line", source: SRC, filter: ["in", ["get", "k"], ["literal", ["solid", "live"]]],
      layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": "#ffffff", "line-width": 7, "line-opacity": 0.95 },
    });
    map.addLayer({
      id: "mt-line", type: "line", source: SRC, filter: ["==", ["get", "k"], "solid"],
      layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": INK, "line-width": 3 },
    });
    map.addLayer({
      id: "mt-live", type: "line", source: SRC, filter: ["==", ["get", "k"], "live"],
      layout: { "line-join": "round" }, paint: { "line-color": INK, "line-width": 3, "line-dasharray": [1.5, 1.2] },
    });
    map.addLayer({
      id: "mt-vert", type: "circle", source: SRC, filter: ["==", ["get", "k"], "vert"],
      paint: { "circle-radius": ["case", ["get", "big"], 7, 5.5], "circle-color": "#ffffff", "circle-stroke-color": INK, "circle-stroke-width": 2.5 },
    });
    return () => {
      if (!map.getStyle()) return; // map already removed
      LAYERS.forEach((id) => map.getLayer(id) && map.removeLayer(id));
      if (map.getSource(SRC)) map.removeSource(SRC);
    };
  }, [on, map]);

  const showLive = !done && live !== null && pts.length > 0;
  const stats = useMemo<Stats>(() => {
    const all = showLive ? [...pts, live!] : pts;
    if (kind === "area") {
      const m = polygonMeasure(all.map(roundPosition)); // the corners as they would be saved (same m² as the area form)
      return { kind: "area", area: m.area, perimeter: all.length >= 3 ? m.perimeter : lineMeasure(all).total, sides: m.sides, corners: all.length, live: showLive };
    }
    const m = lineMeasure(all);
    return { kind: "ruler", segments: m.segments, total: m.total, live: showLive };
  }, [pts, live, showLive, kind]);

  // Draw: shape, vertices, labels.
  const labels = useRef<LabelSlot[]>([]);
  useEffect(() => {
    if (!on || !map) return;
    const src = map.getSource(SRC) as GeoJSONSource | undefined;
    const all = showLive ? [...pts, live!] : pts;
    const features: Feature[] = [];
    const lineF = (coords: Position[], k: "solid" | "live"): Feature => ({ type: "Feature", properties: { k }, geometry: { type: "LineString", coordinates: coords } });
    if (kind === "area") {
      if (all.length >= 3) features.push({ type: "Feature", properties: { k: "fill" }, geometry: { type: "Polygon", coordinates: [[...all, all[0]]] } });
      if (pts.length >= 2) features.push(lineF(pts, "solid"));
      if (showLive) features.push(lineF(pts.length >= 2 ? [pts[pts.length - 1], live!, pts[0]] : [pts[0], live!], "live"));
      else if (pts.length >= 3) features.push(lineF([pts[pts.length - 1], pts[0]], done ? "solid" : "live"));
    } else {
      if (pts.length >= 2) features.push(lineF(pts, "solid"));
      if (showLive) features.push(lineF([pts[pts.length - 1], live!], "live"));
    }
    pts.forEach((p, i) => {
      const big = kind === "area" ? i === 0 && pts.length >= 3 && !done : i === pts.length - 1;
      features.push({ type: "Feature", properties: { k: "vert", big }, geometry: { type: "Point", coordinates: p } });
    });
    src?.setData({ type: "FeatureCollection", features });

    // Labels: one per segment / side, then the total (ruler) or the area (polygon). Each has the places it may
    // go, in order (`spots`, from the label's size); placeLabel keeps it clear of the map's own controls.
    const out: Lbl[] = [];
    const sc = all.map((p) => map.project(p as [number, number]));
    const centre = sc.length ? { x: sc.reduce((s, p) => s + p.x, 0) / sc.length, y: sc.reduce((s, p) => s + p.y, 0) / sc.length } : { x: 0, y: 0 };
    const edge = (i: number, j: number, len: number, outwardFromCentre: boolean) => {
      const a = sc[i];
      const b = sc[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      if (d < 24) return; // too short on screen for a readable label
      let nx = -dy / d;
      let ny = dx / d;
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      if (outwardFromCentre) {
        if (nx * (mx - centre.x) + ny * (my - centre.y) < 0) [nx, ny] = [-nx, -ny];
      } else if (nx < -1e-6 || (Math.abs(nx) <= 1e-6 && ny > 0)) [nx, ny] = [-nx, -ny];
      const at: Position = [(all[i][0] + all[j][0]) / 2, (all[i][1] + all[j][1]) / 2];
      // Beside the line (not over it): this side first, then the other side of the segment.
      const spots = (w: number, h: number): [number, number][] => {
        const gap = Math.abs(nx) * (w / 2) + Math.abs(ny) * (h / 2) + 5;
        return [[nx * gap, ny * gap], [-nx * gap, -ny * gap]];
      };
      out.push({ at, text: fmtLength(len, lang), cls: "len", spots, seg: [all[i], all[j]] });
    };
    if (stats.kind === "ruler") {
      stats.segments.forEach((len, i) => edge(i, i + 1, len, false));
      // Right of the last point; else left of it, above or below.
      const spots = (w: number, h: number): [number, number][] => [[16 + w / 2, 0], [-16 - w / 2, 0], [0, -14 - h / 2], [0, 14 + h / 2]];
      if (all.length >= 2) out.push({ at: all[all.length - 1], text: t("mtTotalPill", { v: fmtLength(stats.total, lang) }), cls: "pill", spots });
    } else if (all.length >= 2) {
      const n = all.length;
      const closed = n >= 3;
      for (let i = 0; i < (closed ? n : 1); i += 1) edge(i, (i + 1) % n, stats.sides[i] ?? 0, true);
      if (closed) {
        const lng = all.reduce((s, p) => s + p[0], 0) / n;
        const lat = all.reduce((s, p) => s + p[1], 0) / n;
        out.push({ at: [lng, lat], text: fmtArea(stats.area, lang), sub: fmtThaiArea(stats.area, lang), cls: "pill", spots: () => [[0, 0]] });
      }
    }
    // Markers are pooled (the live segment changes on every mouse move).
    const pool = labels.current;
    while (pool.length > out.length) pool.pop()!.marker.remove();
    out.forEach((l, i) => {
      let slot = pool[i];
      if (!slot) {
        const wrap = document.createElement("div");
        wrap.className = "pw-mt-label";
        wrap.style.pointerEvents = "none";
        wrap.setAttribute("aria-hidden", "true");
        const body = document.createElement("div");
        wrap.append(body);
        slot = { marker: new maplibregl.Marker({ element: wrap, anchor: "center" }).setLngLat(l.at as [number, number]).addTo(map), body, label: l };
        pool[i] = slot;
      }
      slot.label = l;
      const { body } = slot;
      body.dataset.testid = l.cls === "len" ? "measure-label" : "measure-pill";
      body.style.cssText =
        "white-space:nowrap;font-variant-numeric:tabular-nums;" +
        (l.cls === "len"
          ? "background:rgba(15,23,42,.86);color:#fff;font-size:12px;font-weight:600;line-height:1.35;padding:1px 6px;border-radius:6px"
          : "background:#fff;color:#0f172a;border-radius:12px;box-shadow:0 4px 14px rgba(0,0,0,.35);padding:5px 11px;text-align:center;font-size:15px;font-weight:700;line-height:1.3");
      body.textContent = l.text;
      if (l.sub) {
        const s = document.createElement("div");
        s.style.cssText = "font-size:12px;font-weight:400;color:#475569;line-height:1.3";
        s.textContent = l.sub;
        body.append(s);
      }
      slot.marker.setLngLat(l.at as [number, number]);
    });
    placeLabels(map, pool);
  }, [on, map, pts, live, showLive, done, kind, stats, lang, t]);

  // The labels' places depend on where they are on screen (controls, panel): placed again as the map moves.
  useEffect(() => {
    if (!on || !map) return;
    let frame = 0;
    const onMove = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        placeLabels(map, labels.current);
      });
    };
    map.on("move", onMove);
    map.on("resize", onMove);
    return () => {
      cancelAnimationFrame(frame);
      map.off("move", onMove);
      map.off("resize", onMove);
    };
  }, [on, map]);

  // Labels go with the tool.
  useEffect(() => {
    if (on) return;
    labels.current.forEach((s) => s.marker.remove());
    labels.current = [];
  }, [on]);
  useEffect(
    () => () => {
      labels.current.forEach((s) => s.marker.remove());
      labels.current = [];
    },
    [],
  );

  return {
    pts,
    done,
    stats,
    undo: () => {
      if (done) setDone(false);
      else setPts((p) => p.slice(0, -1));
    },
    clear: () => {
      setPts([]);
      setDone(false);
    },
    finish: () => {
      if (pts.length >= (kind === "area" ? 3 : 2)) setDone(true);
    },
    addCentre: () => {
      if (!map) return;
      const c = map.getCenter();
      if (done) {
        setDone(false);
        setPts([[c.lng, c.lat]]);
      } else setPts((p) => [...p, [c.lng, c.lat]]);
    },
  };
}

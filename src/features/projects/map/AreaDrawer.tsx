import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type maplibregl from "maplibre-gl";
import type { GeoJSONSource, MapMouseEvent } from "maplibre-gl";
import type { Feature, FeatureCollection, Position } from "geojson";
import { Check, Loader2, Pentagon, Plus, Satellite, Trash2, Undo2, X } from "lucide-react";
import { useT } from "../strings";
import type { Point, Segment } from "../types";
import { chainageLabel } from "../format";
import { btn, cx, useFeedback, useMediaQuery } from "../components/ui";
import { areaFigures, cleanVertices, MAX_VERTICES, segmentAt, shapeProblem, verticesOf, type ShapeProblem } from "./areaShape";
import { fmtArea, fmtLength, fmtThaiArea, placeAlong, placeLabel, type Box } from "./measure";
import { mapCovers } from "./MapTools";

// "วาดพื้นที่" (owner-approved mockups 01 / 02, 2026-12-14): draw a new area or reshape a saved one on the map tab.
// The shape itself is drawn by MapLibre (fill + outline + the dashed side to the cursor); corners, side lengths and
// the area label are DOM elements placed with map.project() so they can be dragged with a finger or the mouse and
// show Thai text without a glyph server. Desktop: click the map to add a corner, the mouse is the live corner.
// Phone: the map centre (crosshair) is the live corner and "วางมุมที่กลางจอ" places it. Figures are UTM 47N
// (measure.ts, shared with the map tools); the server measures the saved shape again.

export type AreaSession =
  | { kind: "draw"; start?: Position[] }
  | { kind: "edit"; point: Point };

/** Sky blue of the area job (mockup: banner and buttons #0369a1, panel edge #0284c7, lines #0ea5e9). */
export const AREA_STYLE = {
  button: "inline-flex items-center justify-center gap-2 min-h-11 px-4 rounded-xl font-semibold text-white bg-sky-700 hover:bg-sky-800 active:bg-sky-900 shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-offset-2 disabled:opacity-50 disabled:pointer-events-none",
  solid: "bg-sky-700 text-white",
  tile: "bg-sky-100 text-sky-800",
  accent: "border-t-4 border-t-sky-600",
};

const SRC = "area-draw";
const LAYERS = ["area-draw-fill", "area-draw-casing", "area-draw-line", "area-draw-live-casing", "area-draw-live", "area-draw-close"];
const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };

/** "กม. 11+218 – 11+269" */
export function kmRangeText(from: number | null | undefined, to: number | null | undefined, lang: "TH" | "EN"): string {
  if (from === null || from === undefined || to === null || to === undefined) return "";
  const a = chainageLabel(from, lang);
  const b = chainageLabel(to, lang).replace(/^(กม\.|km) /, "");
  return `${a} – ${b}`;
}

/** Perimeter with one decimal below 1 km ("135.3 ม."), as in the approved mockup. */
export function fmtPerimeter(m: number, lang: "TH" | "EN" = "TH"): string {
  if (m >= 1000) return fmtLength(m, lang);
  return `${m.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ${lang === "EN" ? "m" : "ม."}`;
}

export function AreaBanner({ session, phone, onCancel }: { session: AreaSession; phone: boolean; onCancel: () => void }) {
  const { t } = useT();
  const edit = session.kind === "edit";
  return (
    <div role="status" data-testid="area-banner" className={cx("self-stretch flex items-center gap-2 rounded-2xl shadow-lg pl-3 pr-1 py-1 min-h-12 max-w-xl", AREA_STYLE.solid)}>
      <Pentagon size={20} className="shrink-0" aria-hidden />
      <p className="flex-1 min-w-0 text-sm leading-snug">
        <span className="font-bold">{edit ? `${t("arEditing")} ${session.point.code}` : t("arDrawing")}</span>
        <span aria-hidden> · </span>
        <span>{edit ? t("arEditingHint") : phone ? t("arDrawingHintPhone") : t("arDrawingHint")}</span>
      </p>
      <button
        type="button"
        className="shrink-0 inline-flex items-center justify-center w-11 h-11 rounded-xl hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        onClick={onCancel}
        aria-label={t("arCancel")}
        data-testid="area-cancel"
      >
        <X size={20} />
      </button>
    </div>
  );
}

function Stat({ label, value, sub, small }: { label: string; value: string; sub?: string; small?: boolean }) {
  return (
    <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-1.5 min-w-0">
      <div className="text-xs text-slate-500 leading-snug">{label}</div>
      <div className={cx("font-bold text-slate-900 leading-snug tabular-nums break-words", small ? "text-[15px]" : "text-base")}>{value}</div>
      {sub && <div className="text-xs text-slate-600 leading-snug tabular-nums">{sub}</div>}
    </div>
  );
}

export function SegmentSwatch({ segment }: { segment: Segment | null }) {
  if (!segment) return <>–</>;
  return (
    <span className="inline-flex items-center gap-1.5 min-w-0">
      <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: segment.color }} aria-hidden />
      <span className="min-w-0 break-words">{segment.name}</span>
    </span>
  );
}

export default function AreaDrawer({
  map, session, phone, centerline, segments, onCancel, onDone, onSaveShape,
}: {
  map: maplibregl.Map;
  session: AreaSession;
  /** Phone layout: crosshair at the map centre, compact panel. */
  phone: boolean;
  /** Canal centreline (lng, lat) for the chainage range; null when the role may not see it. */
  centerline: () => Position[] | null;
  segments: Segment[];
  onCancel: () => void;
  /** Drawing finished (a valid ring): open the form. */
  onDone: (vertices: Position[]) => void;
  /** Reshape finished: save it; resolves true when saved. */
  onSaveShape: (vertices: Position[]) => Promise<boolean>;
}) {
  const { t, lang } = useT();
  const { toast } = useFeedback();
  const edit = session.kind === "edit";
  const [verts, setVerts] = useState<Position[]>(() =>
    session.kind === "edit" ? verticesOf(session.point.geometry) : cleanVertices(session.start ?? []),
  );
  const [cursor, setCursor] = useState<Position | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [problem, setProblem] = useState<ShapeProblem | null>(null);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [, setTick] = useState(0);
  const vertsRef = useRef(verts);
  vertsRef.current = verts;
  const panelRef = useRef<HTMLElement>(null);

  // Reshaping: frame the whole shape in the part of the map the panel and the banner leave free.
  useEffect(() => {
    if (session.kind !== "edit" || vertsRef.current.length < 2) return;
    const xs = vertsRef.current.map((v) => v[0]);
    const ys = vertsRef.current.map((v) => v[1]);
    const box = map.getContainer().getBoundingClientRect();
    const bottom = Math.min(box.height * 0.6, (panelRef.current?.offsetHeight ?? 300) + 40);
    const top = Math.min(box.height * 0.25, 130);
    map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: { top, bottom, left: 48, right: 72 }, maxZoom: 19.5, duration: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------------------------------------------------------------- map layers (created here, removed on exit)
  useEffect(() => {
    if (!map.getSource(SRC)) map.addSource(SRC, { type: "geojson", data: EMPTY });
    const add = (spec: maplibregl.LayerSpecification) => !map.getLayer(spec.id) && map.addLayer(spec);
    add({ id: "area-draw-fill", type: "fill", source: SRC, filter: ["==", ["get", "k"], "poly"], paint: { "fill-color": "#38bdf8", "fill-opacity": 0.28 } });
    add({ id: "area-draw-casing", type: "line", source: SRC, filter: ["==", ["get", "k"], "edge"], layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": "#ffffff", "line-width": 6 } });
    add({ id: "area-draw-line", type: "line", source: SRC, filter: ["==", ["get", "k"], "edge"], layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": "#0ea5e9", "line-width": 3 } });
    add({ id: "area-draw-live-casing", type: "line", source: SRC, filter: ["==", ["get", "k"], "live"], layout: { "line-cap": "round" }, paint: { "line-color": "#ffffff", "line-width": 6 } });
    add({ id: "area-draw-live", type: "line", source: SRC, filter: ["==", ["get", "k"], "live"], paint: { "line-color": "#0369a1", "line-width": 3, "line-dasharray": [2.3, 1.7] } });
    add({ id: "area-draw-close", type: "line", source: SRC, filter: ["==", ["get", "k"], "close"], paint: { "line-color": "#ffffff", "line-opacity": 0.9, "line-width": 2, "line-dasharray": [2, 2.5] } });
    const dbl = map.doubleClickZoom.isEnabled();
    map.doubleClickZoom.disable();
    const rerender = () => setTick((n) => (n + 1) % 1_000_000);
    map.on("move", rerender);
    map.on("resize", rerender);
    return () => {
      map.off("move", rerender);
      map.off("resize", rerender);
      if (dbl) map.doubleClickZoom.enable();
      // The map may already be gone (tab unmounted).
      try {
        for (const id of [...LAYERS].reverse()) if (map.getLayer(id)) map.removeLayer(id);
        if (map.getSource(SRC)) map.removeSource(SRC);
        map.getCanvas().style.cursor = "";
      } catch {
        /* map removed */
      }
    };
  }, [map]);

  // Phone: the live corner is the map centre (the crosshair).
  useEffect(() => {
    if (!phone || edit) return;
    const centre = () => {
      const c = map.getCenter();
      setCursor([c.lng, c.lat]);
    };
    centre();
    map.on("move", centre);
    return () => {
      map.off("move", centre);
    };
  }, [map, phone, edit]);

  // Desktop: click adds a corner, the mouse is the live corner.
  useEffect(() => {
    if (phone || edit) return;
    const canvas = map.getCanvas();
    canvas.style.cursor = "crosshair";
    const onClick = (e: MapMouseEvent) => {
      if (vertsRef.current.length >= MAX_VERTICES) return;
      setProblem(null);
      setVerts((v) => [...v, [e.lngLat.lng, e.lngLat.lat]]);
    };
    // A finger has no hover: the mousemove a browser sends after a tap would leave a zero-length "live" side
    // (its label on top of the last corner). Pointer events come first and say what the input is.
    let touch = false;
    const onPointer = (e: PointerEvent) => {
      touch = e.pointerType === "touch";
      if (touch) setCursor(null);
    };
    const onMove = (e: MapMouseEvent) => {
      if (!touch) setCursor([e.lngLat.lng, e.lngLat.lat]);
    };
    const onOut = () => setCursor(null);
    map.on("click", onClick);
    map.on("mousemove", onMove);
    canvas.addEventListener("pointerdown", onPointer);
    canvas.addEventListener("pointermove", onPointer);
    canvas.addEventListener("mouseleave", onOut);
    return () => {
      map.off("click", onClick);
      map.off("mousemove", onMove);
      canvas.removeEventListener("pointerdown", onPointer);
      canvas.removeEventListener("pointermove", onPointer);
      canvas.removeEventListener("mouseleave", onOut);
      canvas.style.cursor = "";
    };
  }, [map, phone, edit]);

  const live = !edit && cursor && verts.length >= 1 ? cursor : null;
  const liveVerts = useMemo(() => (live ? [...verts, live] : verts), [verts, live]);
  const fig = useMemo(() => areaFigures(liveVerts, centerline()), [liveVerts, centerline]);
  const segment = fig.range ? segmentAt(segments, (fig.range.from + fig.range.to) / 2) : null;

  // ---------------------------------------------------------------- shape on the map
  useEffect(() => {
    const features: Feature[] = [];
    const line = (k: string, coords: Position[]) => coords.length >= 2 && features.push({ type: "Feature", properties: { k }, geometry: { type: "LineString", coordinates: coords } });
    if (liveVerts.length >= 3) features.push({ type: "Feature", properties: { k: "poly" }, geometry: { type: "Polygon", coordinates: [[...liveVerts, liveVerts[0]]] } });
    if (edit) line("edge", verts.length >= 3 ? [...verts, verts[0]] : verts);
    else {
      line("edge", verts);
      if (live) {
        line("live", [verts[verts.length - 1], live]);
        if (verts.length >= 2) line("close", [live, verts[0]]);
      }
    }
    (map.getSource(SRC) as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features });
  }, [map, verts, live, liveVerts, edit]);

  // ---------------------------------------------------------------- actions
  const undo = useCallback(() => {
    setProblem(null);
    setSelected(null);
    setVerts((v) => v.slice(0, -1));
  }, []);
  const addAt = useCallback((p: Position) => {
    setProblem(null);
    setVerts((v) => (v.length >= MAX_VERTICES ? v : [...v, p]));
  }, []);
  const placeCentre = () => {
    const c = map.getCenter();
    addAt([c.lng, c.lat]);
  };
  const gpsCorner = () => {
    if (!("geolocation" in navigator)) {
      toast(t("arGpsFailed"), "error");
      return;
    }
    setGpsBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsBusy(false);
        const p: Position = [pos.coords.longitude, pos.coords.latitude];
        addAt(p);
        map.easeTo({ center: p as [number, number], duration: 400 });
        toast(t("arGpsPlaced", { m: Math.round(pos.coords.accuracy) }), "info");
      },
      () => {
        setGpsBusy(false);
        toast(t("arGpsFailed"), "error");
      },
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
    );
  };
  const finish = useCallback(() => {
    const v = cleanVertices(vertsRef.current);
    const why = shapeProblem(v);
    setProblem(why);
    if (why) return;
    onDone(v);
  }, [onDone]);
  const save = async () => {
    const v = cleanVertices(vertsRef.current);
    const why = shapeProblem(v);
    setProblem(why);
    if (why) return;
    setSaving(true);
    const ok = await onSaveShape(v);
    setSaving(false);
    if (!ok) return;
  };
  const removeSelected = () => {
    if (selected === null || verts.length <= 3) return;
    setVerts((v) => v.filter((_, i) => i !== selected));
    setSelected(null);
    setProblem(null);
  };

  // Keyboard: Escape cancels, Enter finishes, Ctrl+Z / Backspace undoes the last corner (drawing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (e.key === "Escape") onCancel();
      else if (e.key === "Enter" && !edit && !(target instanceof HTMLButtonElement)) finish();
      else if (!edit && ((e.key === "z" && (e.ctrlKey || e.metaKey)) || e.key === "Backspace")) {
        e.preventDefault();
        undo();
      } else if (edit && (e.key === "Delete" || e.key === "Backspace") && selected !== null) {
        e.preventDefault();
        removeSelected();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // ---------------------------------------------------------------- dragging corners (pointer capture)
  const drag = useRef<{ index: number; x: number; y: number; moved: boolean; pointer: number } | null>(null);
  // Finger: 44 px handles (corners and side "+"), so a side needs 88 px on screen before it gets its "+".
  const coarse = useMediaQuery("(pointer: coarse)");
  const dragged = useRef(false); // the last press on a corner moved it (its click must not close the ring)
  const toLngLat = (clientX: number, clientY: number): Position => {
    const box = map.getContainer().getBoundingClientRect();
    const ll = map.unproject([clientX - box.left, clientY - box.top]);
    return [ll.lng, ll.lat];
  };
  const startDrag = (index: number) => (e: ReactPointerEvent<HTMLElement>) => {
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { index, x: e.clientX, y: e.clientY, moved: false, pointer: e.pointerId };
    dragged.current = false;
  };
  const moveDrag = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
    d.moved = true;
    const p = toLngLat(e.clientX, e.clientY);
    setProblem(null);
    setVerts((v) => v.map((q, i) => (i === d.index ? p : q)));
  };
  const endDrag = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    drag.current = null;
    dragged.current = d.moved;
    if (d.moved) return;
    // A tap while reshaping selects the corner. While drawing, the first corner closes the ring in its click
    // handler instead: closing here opens the form under the finger, and a touch tap's click (sent after
    // pointerup) then lands on the form's backdrop and closes it again (iPad / phone).
    if (edit) setSelected((s) => (s === d.index ? null : d.index));
  };
  const insertAt = (side: number) => (e: ReactPointerEvent<HTMLElement>) => {
    const v = vertsRef.current;
    if (v.length >= MAX_VERTICES) return;
    const a = v[side];
    const b = v[(side + 1) % v.length];
    const mid: Position = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const next = [...v.slice(0, side + 1), mid, ...v.slice(side + 1)];
    vertsRef.current = next;
    setVerts(next);
    setSelected(side + 1);
    startDrag(side + 1)(e);
    // A plain tap still adds the corner (drag.moved stays false → select it).
  };

  // ---------------------------------------------------------------- overlay (labels, corners)
  const px = (p: Position) => map.project(p as [number, number]);
  const closed = edit || false;
  const sides: { a: Position; b: Position; len: number; live?: boolean; i: number }[] = [];
  for (let i = 0; i < verts.length - 1; i += 1) sides.push({ a: verts[i], b: verts[i + 1], len: fig.sides[i] ?? 0, i });
  if (closed && verts.length >= 3) sides.push({ a: verts[verts.length - 1], b: verts[0], len: fig.sides[verts.length - 1] ?? 0, i: verts.length - 1 });
  if (live) sides.push({ a: verts[verts.length - 1], b: live, len: fig.sides[verts.length - 1] ?? 0, live: true, i: verts.length - 1 });
  const centre = fig.centroid && liveVerts.length >= 3 ? px([fig.centroid.lng, fig.centroid.lat]) : null;
  const centreXY = liveVerts.length ? liveVerts.map(px).reduce((s, p) => ({ x: s.x + p.x / liveVerts.length, y: s.y + p.y / liveVerts.length }), { x: 0, y: 0 }) : null;

  // Labels keep clear of the map's own controls, the banner and this panel, with the placement the measuring
  // tools use (measure.ts placeLabel / placeAlong, MapTools mapCovers): the area pill first, then each side label
  // beside its side (outward first) or slid along it to a stretch nothing covers.
  const labelNodes = useRef(new Map<string, { el: HTMLElement; seg?: [Position, Position]; n?: [number, number]; at?: Position }>());
  const labelRef = (key: string, meta: { seg?: [Position, Position]; n?: [number, number]; at?: Position }) => (el: HTMLElement | null) => {
    if (el) labelNodes.current.set(key, { el, ...meta });
    else labelNodes.current.delete(key);
  };
  useLayoutEffect(() => {
    const container = map.getContainer();
    const r = container.getBoundingClientRect();
    const view = { w: container.clientWidth, h: container.clientHeight };
    const covers: Box[] = mapCovers(map);
    const panel = panelRef.current?.getBoundingClientRect();
    if (panel) covers.push({ left: panel.left - r.left, top: panel.top - r.top, right: panel.right - r.left, bottom: panel.bottom - r.top });
    const all = [...labelNodes.current.values()];
    for (const l of [...all.filter((x) => x.at), ...all.filter((x) => x.seg)]) {
      const w = l.el.offsetWidth;
      const h = l.el.offsetHeight;
      let x: number;
      let y: number;
      if (l.at) {
        const at = map.project(l.at as [number, number]);
        const o = placeLabel(at, { w, h }, [[0, 0]], covers, view);
        x = at.x + o[0];
        y = at.y + o[1];
        covers.push({ left: x - w / 2, top: y - h / 2, right: x + w / 2, bottom: y + h / 2 });
      } else {
        const [nx, ny] = l.n!;
        const a = map.project(l.seg![0] as [number, number]);
        const b = map.project(l.seg![1] as [number, number]);
        const gap = Math.abs(nx) * (w / 2) + Math.abs(ny) * (h / 2) + 5;
        const p = placeAlong(a, b, { w, h }, [[nx * gap, ny * gap], [-nx * gap, -ny * gap]], covers, view);
        x = a.x + (b.x - a.x) * p.t + p.offset[0];
        y = a.y + (b.y - a.y) * p.t + p.offset[1];
      }
      l.el.style.left = `${x}px`;
      l.el.style.top = `${y}px`;
    }
  });

  const problemText = problem === "need3" ? t("arNeed3") : problem === "selfCross" ? t("arSelfCross") : problem === "tooMany" ? t("arTooMany") : null;
  const areaText = fmtArea(fig.area, lang);
  const raiText = fmtThaiArea(fig.area, lang);
  const perText = fmtPerimeter(fig.perimeter, lang);
  const kmText = fig.range ? kmRangeText(fig.range.from, fig.range.to, lang) : "–";

  return (
    <>
      <div className="pointer-events-none absolute inset-0 z-[5] overflow-hidden" data-testid="area-overlay" data-corners={verts.length}>
        {sides.map((s) => {
          if (s.len <= 0) return null;
          const a = px(s.a);
          const b = px(s.b);
          // Outward of the shape: away from its centre, so the label never sits on the fill.
          let nx = -(b.y - a.y);
          let ny = b.x - a.x;
          const n = Math.hypot(nx, ny) || 1;
          nx /= n;
          ny /= n;
          const mx = (a.x + b.x) / 2;
          const my = (a.y + b.y) / 2;
          if (centreXY && (mx - centreXY.x) * nx + (my - centreXY.y) * ny < 0) {
            nx = -nx;
            ny = -ny;
          }
          if (Math.hypot(b.x - a.x, b.y - a.y) < 44 && !s.live) return null; // too short to label
          const key = `${s.live ? "l" : "s"}${s.i}`;
          return (
            <span
              key={key}
              ref={labelRef(key, { seg: [s.a, s.b], n: [nx, ny] })}
              className={cx(
                "absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-md px-1.5 text-xs leading-[1.35] tabular-nums text-white",
                s.live ? "bg-sky-700 font-bold shadow-[0_0_0_2px_#fff]" : "bg-slate-900/85 font-semibold",
              )}
              style={{ left: mx + nx * 17, top: my + ny * 15 }}
              data-testid={s.live ? "area-live-side" : "area-side"}
            >
              {fmtLength(s.len, lang)}
            </span>
          );
        })}
        {centre && fig.area > 0 && (
          <span
            ref={labelRef("pill", { at: [fig.centroid!.lng, fig.centroid!.lat] })}
            className="absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-xl bg-white px-2.5 py-1 text-center shadow-[0_4px_14px_rgba(0,0,0,0.35)] tabular-nums"
            style={{ left: centre.x, top: centre.y }}
            data-testid="area-live-label"
          >
            <span className="block text-[15px] font-bold leading-tight text-slate-900">{areaText}</span>
            {!phone && <span className="block text-xs leading-tight text-slate-600">{raiText}</span>}
          </span>
        )}
        {edit &&
          verts.length >= 3 &&
          verts.map((a, i) => {
            const b = verts[(i + 1) % verts.length];
            const pa = px(a);
            const pb = px(b);
            if (Math.hypot(pb.x - pa.x, pb.y - pa.y) < (coarse ? 88 : 40)) return null;
            return (
              <button
                key={`m${i}`}
                type="button"
                className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 flex items-center justify-center w-8 h-8 pointer-coarse:w-11 pointer-coarse:h-11 touch-none"
                style={{ left: (pa.x + pb.x) / 2, top: (pa.y + pb.y) / 2 }}
                onPointerDown={insertAt(i)}
                onPointerMove={moveDrag}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                aria-label={t("arAddCorner")}
                data-testid="area-mid"
              >
                <span className="flex items-center justify-center w-5 h-5 rounded-full bg-white/90 border-2 border-sky-700 text-sky-800 shadow" aria-hidden>
                  <Plus size={12} strokeWidth={3} />
                </span>
              </button>
            );
          })}
        {verts.map((v, i) => {
          const p = px(v);
          const first = i === 0 && !edit && verts.length >= 3;
          const sel = edit && selected === i;
          return (
            <button
              key={`v${i}`}
              type="button"
              className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 flex items-center justify-center w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 touch-none cursor-move"
              style={{ left: p.x, top: p.y }}
              onPointerDown={startDrag(i)}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onClick={(e) => {
                e.stopPropagation();
                if (first && !dragged.current) finish();
              }}
              aria-label={first ? `${t("arCornerLabel", { n: 1 })} · ${t("arDone")}` : t("arCornerLabel", { n: i + 1 })}
              aria-pressed={edit ? sel : undefined}
              data-testid={first ? "area-first-corner" : "area-corner"}
            >
              {first && <span className="absolute w-[26px] h-[26px] rounded-full bg-white/25 border-2 border-white" aria-hidden />}
              <span
                className={cx(
                  "relative rounded-full border-[2.5px] shadow-sm",
                  sel ? "w-4 h-4 bg-sky-700 border-white ring-2 ring-sky-700" : first ? "w-[15px] h-[15px] bg-white border-sky-700" : "w-3 h-3 bg-white border-sky-700",
                )}
                aria-hidden
              />
            </button>
          );
        })}
      </div>

      {phone && !edit && (
        // The live corner on a phone: a sky crosshair at the map centre.
        <div className="pointer-events-none absolute inset-0 z-[6] flex items-center justify-center" aria-hidden data-testid="area-crosshair">
          <div className="relative w-16 h-16">
            <div className="absolute left-1/2 top-0 bottom-0 w-[3px] -translate-x-1/2 bg-sky-400 shadow-[0_0_0_1.5px_rgba(0,0,0,0.6)]" />
            <div className="absolute top-1/2 left-0 right-0 h-[3px] -translate-y-1/2 bg-sky-400 shadow-[0_0_0_1.5px_rgba(0,0,0,0.6)]" />
            <div className="absolute left-1/2 top-1/2 w-5 h-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-sky-400 shadow-[0_0_0_1.5px_rgba(0,0,0,0.6)]" />
          </div>
        </div>
      )}

      {/* The panel: live figures and the actions (mockups 01 desktop / 02 phone). */}
      {/* The strip around the panel lets taps and drags through to the map (corners near the bottom). */}
      <div className={cx("pointer-events-none absolute inset-x-0 bottom-0 z-20 flex justify-center", phone ? "p-2" : "p-2 sm:p-3 md:pb-[max(0.75rem,env(safe-area-inset-bottom))]")}>
        <section
          className={cx("pointer-events-auto w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 p-3", phone ? "space-y-2.5" : "space-y-3", AREA_STYLE.accent)}
          ref={panelRef}
          data-testid="area-panel"
          data-area-m2={fig.area.toFixed(2)}
          aria-label={edit ? t("arEditShape") : t("arTitle")}
        >
          <div className="flex items-center gap-2">
            <h2 className="flex-1 min-w-0 flex items-center gap-2 text-base font-bold text-slate-900">
              <span className={cx("inline-flex items-center justify-center w-8 h-8 rounded-lg shrink-0", AREA_STYLE.tile)} aria-hidden>
                <Pentagon size={18} />
              </span>
              <span className="min-w-0 break-words">{edit ? `${t("arEditShape")} ${session.point.code}` : t("arTitle")}</span>
              <span className="text-sm font-normal text-slate-500 whitespace-nowrap" data-testid="area-count">
                · {phone || edit ? t("arCorners", { n: verts.length }) : t("arPlaced", { n: verts.length })}
              </span>
            </h2>
            <button type="button" className={btn.icon} onClick={onCancel} aria-label={t("cancel")}>
              <X size={22} />
            </button>
          </div>
          <div className={cx("grid gap-2", phone ? "grid-cols-[1.25fr_1fr]" : "grid-cols-2")} aria-live="polite">
            <Stat label={t("arArea")} value={areaText} sub={raiText} />
            <Stat label={t("arPerimeter")} value={perText} sub={live ? t("arPerimeterLive") : undefined} />
            {!phone && (
              <>
                <Stat label={t("arKmRange")} value={kmText} small />
                <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-1.5 min-w-0">
                  <div className="text-xs text-slate-500 leading-snug">{t("arSegment")}</div>
                  <div className="text-[15px] font-bold text-slate-900 leading-snug"><SegmentSwatch segment={segment} /></div>
                </div>
              </>
            )}
          </div>
          {phone && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-slate-700 tabular-nums">
              <span className="font-semibold">{kmText}</span>
              {segment && <SegmentSwatch segment={segment} />}
            </div>
          )}
          {!phone && <p className="text-sm text-slate-600 leading-normal">{edit ? t("arHintEdit") : t("arHint")}</p>}
          {problemText && (
            <p className="text-sm font-medium text-rose-700" role="alert" data-testid="area-problem">
              {problemText}
            </p>
          )}

          {edit ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" className={cx(btn.secondary, "px-2")} onClick={removeSelected} disabled={selected === null || verts.length <= 3} data-testid="area-remove-corner">
                  <Trash2 size={16} /> {t("arRemoveCorner")}
                </button>
                <button type="button" className={cx(btn.secondary, "px-2")} onClick={onCancel}>
                  {t("cancel")}
                </button>
              </div>
              <button type="button" className={cx(AREA_STYLE.button, "w-full text-base min-h-12")} onClick={save} disabled={saving} data-testid="area-save-shape">
                {saving ? <Loader2 size={20} className="animate-spin" /> : <Check size={20} />} {t("arSaveShape")}
              </button>
            </>
          ) : phone ? (
            <>
              <button type="button" className={cx(AREA_STYLE.button, "w-full text-base min-h-[52px]")} onClick={placeCentre} data-testid="area-place-centre">
                <Plus size={22} strokeWidth={2.5} /> {t("arPlaceCentre")}
              </button>
              <div className="grid grid-cols-3 gap-2">
                <button type="button" className={cx(btn.secondary, "min-h-12 px-1.5 gap-1.5")} onClick={undo} disabled={!verts.length} data-testid="area-undo">
                  <Undo2 size={18} /> {t("arUndoShort")}
                </button>
                <button type="button" className={cx(btn.secondary, "min-h-12 px-1.5 gap-1.5")} onClick={gpsCorner} disabled={gpsBusy} data-testid="area-gps">
                  {gpsBusy ? <Loader2 size={18} className="animate-spin" /> : <Satellite size={18} />} {t("arGpsShort")}
                </button>
                <button
                  type="button"
                  className="inline-flex items-center justify-center gap-1.5 min-h-12 px-1.5 rounded-xl border border-sky-400 bg-sky-50 font-semibold text-sky-800 hover:bg-sky-100 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                  onClick={finish}
                  disabled={verts.length < 3}
                  data-testid="area-done"
                >
                  <Check size={18} /> {t("arDone")}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" className={cx(btn.secondary, "px-2")} onClick={undo} disabled={!verts.length} data-testid="area-undo">
                  <Undo2 size={16} /> {t("arUndo")}
                </button>
                <button type="button" className={cx(btn.secondary, "px-2")} onClick={gpsCorner} disabled={gpsBusy} data-testid="area-gps">
                  {gpsBusy ? <Loader2 size={16} className="animate-spin" /> : <Satellite size={16} />} {gpsBusy ? t("arGpsWait") : t("arGps")}
                </button>
              </div>
              <button type="button" className={cx(AREA_STYLE.button, "w-full text-base min-h-12")} onClick={finish} disabled={verts.length < 3} data-testid="area-done">
                <Check size={20} /> {t("arDone")}
              </button>
            </>
          )}
        </section>
      </div>
    </>
  );
}

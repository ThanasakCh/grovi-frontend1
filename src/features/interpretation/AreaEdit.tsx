import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { FeatureCollection } from "geojson";
import { Combine, Loader2, MapPin as MapPinIcon, PenLine, Plus, Scissors, Trash2, Undo2, X } from "lucide-react";
import * as api from "./api";
import CropPicker from "./CropPicker";
import type { MapPin } from "./GeoMap";
import type { AreaFeature, AreaPoint, AreaResult, AreaShape, Confidence, Polygon } from "./types";
import { className } from "./logic/areaView";
import { cornersOf, deleteCorner, editableCorners, effectivePlots, insertCorner, mergePolygons, moveCorner, planOp, sameTarget, shapeProblem, shapesOfRound, splitPolygon, withCorners, type EditPlot, type NewShape, type OpPlan, type ReplacedFeature, type Target } from "./logic/editOps";
import { polygonFromCorners } from "./logic/geo";
import { areaFeatureStyle, colorOfClass } from "./logic/tiers";
import { useIT, type IKey } from "./strings";
import { useInterp } from "./context";
import { btn, cx, Notice, Segmented } from "./ui";

// Editing the plots of an area job and point answers (design Part 3). Each tool is one backend operation (see
// logic/editOps.ts); undo = DELETE of the operation. Edits sit on top of the round they were made on.

export type EditTool = "edit" | "split" | "merge" | "new" | "delete" | "point";
const TOOLS: { tool: EditTool; icon: typeof PenLine }[] = [
  { tool: "edit", icon: PenLine },
  { tool: "split", icon: Scissors },
  { tool: "merge", icon: Combine },
  { tool: "new", icon: Plus },
  { tool: "delete", icon: Trash2 },
  { tool: "point", icon: MapPinIcon },
];
const SHAPE_LINE = "#f59e0b";
const CONFS: Confidence[] = ["high", "medium", "low"];

interface UndoEntry {
  label: string;
  revert: () => Promise<void>;
}

/** Shapes and point answers of one area job, loaded whenever the job is open (the re-run card counts them). */
export function useAreaAnswers(jobId: string | null, enabled: boolean) {
  const { errText } = useInterp();
  const [shapes, setShapes] = useState<AreaShape[]>([]);
  const [replaced, setReplaced] = useState<ReplacedFeature[]>([]);
  const [points, setPoints] = useState<AreaPoint[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const reload = useCallback(async () => {
    if (!jobId || !enabled) {
      setShapes([]);
      setReplaced([]);
      setPoints([]);
      return;
    }
    try {
      const [s, p] = await Promise.all([api.listShapes(jobId), api.listPoints(jobId)]);
      setShapes(s.shapes);
      setReplaced(s.replaced_features ?? []);
      setPoints(p.points);
      setErr(null);
    } catch (e) {
      setErr(errText(e));
    }
  }, [jobId, enabled, errText]);
  useEffect(() => {
    setShapes([]);
    setReplaced([]);
    setPoints([]);
    reload();
  }, [reload]);
  const shapesWithCrop = shapes.filter((s) => s.geometry && s.crop_key).length;
  return { shapes, replaced, points, reload, err, counts: { points: points.length, shapesWithCrop } };
}

export interface EditMapProps {
  area: AreaResult;
  areaStyle: (p: AreaFeature["properties"]) => { level: "class" | "group" | "unsure"; fill: string; line: string };
  overlay: FeatureCollection;
  drawing: number[][];
  drawClosed: boolean;
  onMapClick?: (ll: [number, number]) => void;
  onAreaFeatureClick: (props: Record<string, unknown>) => void;
  corners: { points: number[][]; selected: number | null; onMove: (i: number, to: [number, number]) => void; onPick: (i: number) => void; onInsert: (i: number) => void } | null;
  pins: MapPin[];
  /** Frame the plot just picked (its handles need room). */
  focus: { key: number; coords: number[][] } | null;
}

export function useAreaEdit({
  jobId,
  round,
  base,
  active,
  data,
}: {
  jobId: string | null;
  round: number;
  base: AreaFeature[];
  active: boolean;
  data: ReturnType<typeof useAreaAnswers>;
}): { map: EditMapProps; panel: ReactNode } {
  const { t, lang } = useIT();
  const { classes, errText, toast } = useInterp();
  const [tool, setTool] = useState<EditTool>("edit");
  const [sel, setSel] = useState<Target | null>(null);
  const [sel2, setSel2] = useState<Target | null>(null);
  const [corners, setCorners] = useState<number[][]>([]);
  const [cornerSel, setCornerSel] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const [pointAt, setPointAt] = useState<[number, number] | null>(null);
  const [crop, setCrop] = useState<string | null>(null);
  const [conf, setConf] = useState<Confidence>("high");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ key: number; coords: number[][] } | null>(null);
  const undo = useRef<UndoEntry[]>([]);
  const [undoN, setUndoN] = useState(0);
  const { shapes, replaced, points, reload } = data;
  // Fewer handles under a finger.
  const maxCorners = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches ? 16 : 40;

  const plots = useMemo(() => effectivePlots(base, round, shapes, replaced), [base, round, shapes, replaced]);
  const ofRound = useMemo(() => shapesOfRound(shapes, round, replaced), [shapes, round, replaced]);
  const plotOf = useCallback((tg: Target | null) => (tg ? plots.find((p) => sameTarget(p.target, tg)) ?? null : null), [plots]);
  const selPlot = plotOf(sel);
  const selShape = selPlot?.shape ?? null;

  const reset = useCallback(() => {
    setSel(null);
    setSel2(null);
    setCorners([]);
    setCornerSel(null);
    setDirty(false);
    setPointAt(null);
    setErr(null);
  }, []);
  useEffect(() => {
    if (!active) reset();
  }, [active, reset]);
  useEffect(reset, [jobId, round, reset]);
  // The crop card follows the selected shape.
  useEffect(() => {
    setCrop(selShape?.crop_key ?? null);
    setConf(selShape?.confidence ?? "high");
    setNote(selShape?.note ?? "");
  }, [selShape?.id, selShape?.crop_key, selShape?.confidence, selShape?.note]);

  const pickTool = (tl: EditTool) => {
    reset();
    setTool(tl);
  };
  const problemText = (k: string) => t(`edErr_${k}` as IKey);

  // ------------------------------------------------------------------------------------------ running operations
  const running = useRef(false);
  const run = async (plan: OpPlan | string, label: string): Promise<AreaShape[] | null> => {
    if (typeof plan === "string") {
      setErr(problemText(plan));
      return null;
    }
    if (!jobId || running.current) return null; // a second tap before the first finished does nothing
    running.current = true;
    try {
      return await runOnce(plan, label);
    } finally {
      running.current = false;
    }
  };
  const runOnce = async (plan: OpPlan, label: string): Promise<AreaShape[] | null> => {
    if (!jobId) return null;
    setBusy(true);
    setErr(null);
    const made: AreaShape[][] = [];
    let undone = 0;
    try {
      for (const id of plan.undo) {
        await api.undoShapeOp(jobId, id);
        undone++;
      }
      for (const body of plan.post) made.push((await api.createShapeOp(jobId, body)).shapes);
    } catch (e) {
      // put back what this step changed, then report the server's reason (Thai)
      for (const m of made) if (m[0]) await api.undoShapeOp(jobId, m[0].id).catch(() => undefined);
      for (const body of plan.restore.slice(0, undone)) await api.createShapeOp(jobId, body).catch(() => undefined);
      setErr(t("edErrServer", { e: errText(e) }));
      setBusy(false);
      await reload();
      return null;
    }
    const restore = plan.restore;
    push({
      label,
      revert: async () => {
        for (const m of made) if (m[0]) await api.undoShapeOp(jobId, m[0].id);
        for (const body of restore) await api.createShapeOp(jobId, body);
      },
    });
    await reload();
    setBusy(false);
    return made.flat();
  };
  const push = (e: UndoEntry) => {
    undo.current.push(e);
    setUndoN(undo.current.length);
  };
  const undoLast = async () => {
    const e = undo.current.pop();
    setUndoN(undo.current.length);
    if (!e) return;
    setBusy(true);
    try {
      await e.revert();
      toast(t("edUndone"), "ok");
    } catch (er) {
      setErr(t("edErrServer", { e: errText(er) }));
    }
    reset();
    await reload();
    setBusy(false);
  };
  const undoOp = async (s: AreaShape) => {
    if (!jobId) return;
    setBusy(true);
    try {
      await api.undoShapeOp(jobId, s.id);
      toast(t("edUndone"), "ok");
    } catch (e) {
      setErr(t("edErrServer", { e: errText(e) }));
    }
    reset();
    await reload();
    setBusy(false);
  };
  const afterOp = (made: AreaShape[] | null) => {
    if (!made) return;
    toast(t("edSaved"), "ok");
    reset();
    const first = made.find((s) => s.geometry);
    if (first) {
      setSel({ kind: "shape", id: first.id });
      if (tool === "edit" && first.geometry) setCorners(editableCorners(first.geometry, maxCorners));
    }
  };

  const check = (g: Polygon) => {
    const p = shapeProblem(g);
    if (p) setErr(problemText(p));
    return !p;
  };
  const saveShape = async () => {
    if (!selPlot || !jobId) return;
    const g = withCorners(selPlot.geometry, corners);
    if (!check(g)) return;
    if (selShape) {
      const old = selShape.geometry as Polygon;
      setBusy(true);
      try {
        await api.patchShape(jobId, selShape.id, { geometry: g });
        const sid = selShape.id;
        push({ label: t("edTool_edit"), revert: async () => void (await api.patchShape(jobId, sid, { geometry: old })) });
        await reload();
        setDirty(false);
        toast(t("edSaved"), "ok");
      } catch (e) {
        setErr(t("edErrServer", { e: errText(e) }));
      }
      setBusy(false);
      return;
    }
    afterOp(await run(planOp([selPlot.target], [{ geometry: g }], round, shapes), t("edTool_edit")));
  };
  const doSplit = async () => {
    if (!selPlot) return;
    const pieces = splitPolygon(selPlot.geometry, corners);
    if (!Array.isArray(pieces)) return setErr(problemText(pieces));
    const carry = selShape ? { crop_key: selShape.crop_key, confidence: selShape.confidence } : {};
    afterOp(await run(planOp([selPlot.target], pieces.map((g): NewShape => ({ geometry: g, ...carry })), round, shapes), t("edTool_split")));
  };
  const merged = useMemo(() => {
    const a = plotOf(sel), b = plotOf(sel2);
    return a && b ? mergePolygons([a.geometry, b.geometry]) : null;
  }, [sel, sel2, plotOf]);
  const doMerge = async () => {
    const a = plotOf(sel), b = plotOf(sel2);
    if (!a || !b) return;
    if (!merged) return setErr(problemText("notTouch"));
    afterOp(await run(planOp([a.target, b.target], [{ geometry: merged }], round, shapes), t("edTool_merge")));
  };
  const doNew = async () => {
    const g = polygonFromCorners(corners);
    if (!check(g)) return;
    afterOp(await run(planOp([], [{ geometry: g }], round, shapes), t("edTool_new")));
  };
  const doDelete = async () => {
    if (!selPlot) return;
    const made = await run(planOp([selPlot.target], [], round, shapes), t("edTool_delete"));
    if (made) {
      toast(t("edSaved"), "ok");
      reset();
    }
  };
  const saveCrop = async (clear = false) => {
    if (!selShape || !jobId) return;
    const before = { crop_key: selShape.crop_key, confidence: selShape.confidence, note: selShape.note };
    setBusy(true);
    try {
      await api.patchShape(jobId, selShape.id, clear ? { crop_key: null, confidence: null } : { crop_key: crop, confidence: conf, note: note.trim() || null });
      const sid = selShape.id;
      push({ label: t("edCrop"), revert: async () => void (await api.patchShape(jobId, sid, before)) });
      await reload();
      toast(t("edSaved"), "ok");
    } catch (e) {
      setErr(t("edErrServer", { e: errText(e) }));
    }
    setBusy(false);
  };
  const savePoint = async () => {
    if (!pointAt || !crop || !jobId) return;
    setBusy(true);
    setErr(null);
    try {
      const p = await api.createPoint(jobId, { lon: pointAt[0], lat: pointAt[1], crop_key: crop, confidence: conf, note: note.trim() || null });
      push({ label: t("ptTitle"), revert: async () => void (await api.deletePoint(jobId, p.id)) });
      await reload();
      setPointAt(null);
      setNote("");
      toast(t("edSaved"), "ok");
    } catch (e) {
      setErr(t("edErrServer", { e: errText(e) }));
    }
    setBusy(false);
  };
  const removePoint = async (p: AreaPoint) => {
    if (!jobId) return;
    setBusy(true);
    try {
      await api.deletePoint(jobId, p.id);
      push({ label: t("ptTitle"), revert: async () => void (await api.createPoint(jobId, { lon: p.lon, lat: p.lat, crop_key: p.crop_key, confidence: p.confidence, note: p.note })) });
      await reload();
    } catch (e) {
      setErr(t("edErrServer", { e: errText(e) }));
    }
    setBusy(false);
  };

  // ------------------------------------------------------------------------------------------ map
  const onFeature = (props: Record<string, unknown>) => {
    const p = plots[Number(props._i)];
    if (!p || busy) return;
    setErr(null);
    if (tool === "merge" && sel) {
      if (sameTarget(sel, p.target)) return setErr(problemText("same"));
      setSel2(p.target);
      return;
    }
    if (tool === "point" || tool === "new") return;
    setSel(p.target);
    setSel2(null);
    setCornerSel(null);
    setDirty(false);
    setCorners(tool === "edit" ? editableCorners(p.geometry, maxCorners) : []);
    if (tool === "edit") setFocus({ key: Date.now(), coords: cornersOf(p.geometry) });
  };
  const onMapClick =
    tool === "new" || (tool === "split" && sel)
      ? (ll: [number, number]) => setCorners((c) => [...c, ll])
      : tool === "point"
        ? (ll: [number, number]) => {
            setPointAt(ll);
            setErr(null);
          }
        : undefined;
  const area: AreaResult = useMemo(
    () => ({
      type: "FeatureCollection",
      features: plots.map((p): AreaFeature => {
        if (p.feature) return p.feature;
        // a shape with a person's crop is drawn as that class; without one it keeps the look of the plot it replaced
        const was = p.shape?.replaces.length ? base[p.shape.replaces[0]] : undefined;
        const props = p.key ? { key: p.key, p: 1, level: "class" as const, ha: 0 } : was ? { ...was.properties } : { key: "unknown", p: 1, level: "unsure" as const, ha: 0 };
        return { type: "Feature", geometry: p.geometry, properties: props };
      }),
    }),
    [plots, base],
  );
  const areaStyle = useCallback((p: AreaFeature["properties"]) => areaFeatureStyle(p, classes), [classes]);
  const overlay: FeatureCollection = useMemo(() => {
    const out: FeatureCollection["features"] = [];
    for (const p of plots)
      if (p.shape) out.push({ type: "Feature", geometry: p.geometry, properties: { _line: SHAPE_LINE, _lw: 2.4, _case: true, _dash: !p.shape.crop_key } });
    const mark = (pl: EditPlot | null) => pl && out.push({ type: "Feature", geometry: pl.geometry, properties: { _line: "#ffffff", _lw: 3.2, _case: true } });
    if (!(tool === "edit" && sel)) mark(selPlot);
    mark(plotOf(sel2));
    if (merged) out.push({ type: "Feature", geometry: merged, properties: { _fill: "#ffffff", _fo: 0.25 } });
    return { type: "FeatureCollection", features: out };
  }, [plots, selPlot, sel2, merged, plotOf, tool, sel]);
  const pins: MapPin[] = [
    ...points.map((p): MapPin => ({ id: p.id, lonLat: [p.lon, p.lat], kind: "point", color: colorOfClass(classes, p.crop_key), title: className(classes, p.crop_key, lang) })),
    ...(pointAt ? [{ id: "new", lonLat: pointAt, kind: "point" as const, color: "#ffffff", title: t("ptTitle") }] : []),
  ];
  const map: EditMapProps = {
    area,
    areaStyle,
    overlay,
    drawing: tool === "edit" && sel ? corners : corners,
    drawClosed: tool === "edit" ? corners.length >= 3 : tool === "new" && corners.length >= 3,
    onMapClick: active ? onMapClick : undefined,
    onAreaFeatureClick: onFeature,
    corners:
      active && tool === "edit" && sel && corners.length
        ? {
            points: corners,
            selected: cornerSel,
            onMove: (i, to) => {
              setCorners((c) => moveCorner(c, i, to));
              setDirty(true);
            },
            onPick: (i) => setCornerSel((s) => (s === i ? null : i)),
            onInsert: (i) => {
              setCorners((c) => insertCorner(c, i));
              setCornerSel(i + 1);
              setDirty(true);
            },
          }
        : null,
    pins,
    focus,
  };

  // ------------------------------------------------------------------------------------------ panel
  const hint: IKey =
    tool === "edit" ? (sel ? "edHint_edit2" : "edHint_edit") : tool === "split" ? (sel ? "edHint_split2" : "edHint_split") : tool === "merge" ? (sel ? "edHint_merge2" : "edHint_merge") : (`edHint_${tool}` as IKey);
  const action = (label: string, fn: () => void, ok: boolean, testId: string, danger = false) => (
    <button type="button" className={cx(danger ? btn.secondary : btn.primary, "min-h-11 flex-1", danger && "text-[var(--ip-danger)]")} disabled={!ok || busy} onClick={fn} data-testid={testId}>
      {busy && <Loader2 size={16} className="animate-spin" aria-hidden />} {label}
    </button>
  );
  const cropName = (k: string | null) => (k ? className(classes, k, lang, true) : t("edNoCrop"));
  const deletes = ofRound.mine.filter((s) => !s.geometry);
  const listShapes = ofRound.mine.filter((s) => s.geometry);
  const opsSeen = new Set<string>();
  const panel = (
    <div className="space-y-2.5" data-testid="edit-panel">
      <div role="region" className="rounded-[14px] border border-[var(--ip-line)] bg-white px-4 py-3.5" aria-label={t("edTitle")}>
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <h3 className="text-[16px] font-semibold">{t("edTitle")}</h3>
          <span className="text-[12.5px] text-[var(--ip-muted)]">{t("edOnRound", { n: round })}</span>
        </div>
        <div role="toolbar" aria-label={t("edToolsLabel")} className="grid grid-cols-3 gap-1.5">
          {TOOLS.map(({ tool: tl, icon: Icon }) => (
            <button
              key={tl}
              type="button"
              aria-pressed={tool === tl}
              onClick={() => pickTool(tl)}
              className={cx(
                "flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-xl border text-[13px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)]",
                tool === tl ? "border-[#b45309] bg-[#fff7ed] text-[#7c2d12]" : "border-[var(--ip-line)] bg-white text-[var(--ip-ink)] hover:bg-[var(--ip-hover)]",
              )}
              data-testid={`edit-tool-${tl}`}
            >
              <Icon size={18} aria-hidden />
              {t(`edTool_${tl}` as IKey)}
            </button>
          ))}
        </div>
        <p className="mt-2.5 rounded-lg bg-[var(--ip-press)] px-3 py-2 text-[13.5px] leading-relaxed" aria-live="polite" data-testid="edit-hint">{t(hint)}</p>
        {err && <div className="mt-2"><Notice tone="error" testId="edit-error">{err}</Notice></div>}
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {tool === "edit" && sel && (
            <>
              {action(t("edSave"), saveShape, dirty, "edit-save")}
              <button type="button" className={cx(btn.secondary, "min-h-11")} disabled={cornerSel === null || corners.length <= 3 || busy} onClick={() => { setCorners((c) => deleteCorner(c, cornerSel as number)); setCornerSel(null); setDirty(true); }} data-testid="edit-del-corner">
                {t("edDelCorner")}
              </button>
            </>
          )}
          {tool === "split" && sel && action(t("edDoSplit"), doSplit, corners.length >= 2, "edit-do-split")}
          {tool === "merge" && sel2 && action(t("edDoMerge"), doMerge, Boolean(merged), "edit-do-merge")}
          {tool === "new" && action(t("edDoNew"), doNew, corners.length >= 3, "edit-do-new")}
          {tool === "delete" && sel && action(t("edDoDelete"), doDelete, true, "edit-do-delete", true)}
          {(sel || corners.length > 0 || pointAt) && (
            <button type="button" className={cx(btn.ghost, "min-h-11")} onClick={reset} data-testid="edit-reset">
              <X size={16} aria-hidden /> {t("edRestart")}
            </button>
          )}
        </div>
        {tool === "merge" && sel && sel2 && !merged && <div className="mt-2"><Notice tone="warn">{problemText("notTouch")}</Notice></div>}
        <button type="button" className={cx(btn.ghost, "mt-1 min-h-10 px-2 text-[13.5px]")} disabled={!undoN || busy} onClick={undoLast} data-testid="edit-undo-last">
          <Undo2 size={16} aria-hidden /> {t("edUndoLast")}
        </button>
      </div>

      {tool === "point" && pointAt && classes && (
        <div role="region" className="rounded-[14px] border border-[var(--ip-line)] bg-white px-4 py-3.5" aria-label={t("ptTitle")} data-testid="point-form">
          <h3 className="mb-2 text-[15px] font-semibold">{t("ptTitle")}</h3>
          <CropPicker classes={classes} value={crop} onPick={setCrop} maxHeight="max-h-[13rem]" testId="point-crop" />
          <div className="mt-2.5">
            <Segmented label={t("edConf")} value={conf} onChange={setConf} fill size="sm" options={CONFS.map((c) => ({ value: c, label: t(`conf_${c}` as IKey) }))} />
          </div>
          <input className="mt-2 h-10 w-full rounded-lg border border-[var(--ip-line)] px-3 text-[14px]" placeholder={t("ptNote")} aria-label={t("ptNote")} value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
          <button type="button" className={cx(btn.primary, "mt-2.5 min-h-11 w-full")} disabled={!crop || busy} onClick={savePoint} data-testid="point-save">
            {busy && <Loader2 size={16} className="animate-spin" aria-hidden />} {t("ptSave")}
          </button>
        </div>
      )}

      {selShape && tool !== "point" && classes && (
        <div role="region" className="rounded-[14px] border border-[#f5c98a] bg-white px-4 py-3.5" aria-label={t("edShape")} data-testid="shape-card">
          <h3 className="mb-0.5 flex items-center gap-2 text-[15px] font-semibold">
            {t("edShape")} <span className="rounded-full bg-[#fff7ed] px-2 py-px text-[12px] font-medium text-[#7c2d12]">{t(`edOp_${selShape.op}` as IKey)}</span>
          </h3>
          <p className="mb-2 text-[12.5px] leading-relaxed text-[var(--ip-muted)]">{t("edCropHelp")}</p>
          <p className="mb-1.5 text-[13.5px] font-medium">{t("edCrop")}</p>
          <CropPicker classes={classes} value={crop} onPick={setCrop} maxHeight="max-h-[12rem]" testId="shape-crop" />
          <div className="mt-2.5">
            <Segmented label={t("edConf")} value={conf} onChange={setConf} fill size="sm" options={CONFS.map((c) => ({ value: c, label: t(`conf_${c}` as IKey) }))} />
          </div>
          <div className="mt-2.5 flex gap-1.5">
            <button type="button" className={cx(btn.primary, "min-h-11 flex-1")} disabled={!crop || busy} onClick={() => saveCrop()} data-testid="shape-crop-save">{t("edSaveCrop")}</button>
            {selShape.crop_key && <button type="button" className={cx(btn.secondary, "min-h-11")} disabled={busy} onClick={() => saveCrop(true)}>{t("edClearCrop")}</button>}
          </div>
        </div>
      )}

      <div role="region" className="rounded-[14px] border border-[var(--ip-line)] bg-white px-4 py-3.5" aria-label={t("edList", { n: listShapes.length })} data-testid="edit-list">
        <h3 className="mb-1.5 text-[15px] font-semibold">{t("edList", { n: listShapes.length + deletes.length })}</h3>
        {listShapes.length + deletes.length === 0 ? (
          <p className="text-[13.5px] text-[var(--ip-muted)]">{t("edListEmpty")}</p>
        ) : (
          <ul className="divide-y divide-[#eef1f4]">
            {listShapes.map((s) => {
              const first = !opsSeen.has(s.op_id);
              opsSeen.add(s.op_id);
              return (
                <li key={s.id} className="flex min-h-11 items-center gap-2 py-1 text-[14px]">
                  <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)] rounded" onClick={() => { setSel({ kind: "shape", id: s.id }); if (tool === "edit") setCorners(editableCorners(s.geometry as Polygon, maxCorners)); setFocus({ key: Date.now(), coords: cornersOf(s.geometry as Polygon) }); }}>
                    <span className="rounded-full bg-[#fff7ed] px-2 py-px text-[12px] text-[#7c2d12]">{t(`edOp_${s.op}` as IKey)}</span>
                    <span className="ip-dot" style={{ background: s.crop_key ? colorOfClass(classes, s.crop_key) : "#cbd2da" }} aria-hidden />
                    <span className="truncate">{cropName(s.crop_key)}</span>
                  </button>
                  {first && (
                    <button type="button" className={cx(btn.ghost, "min-h-10 px-2 text-[13px]")} disabled={busy} onClick={() => undoOp(s)} data-testid="edit-undo-op">
                      <Undo2 size={14} aria-hidden /> {t("edUndo")}
                    </button>
                  )}
                </li>
              );
            })}
            {deletes.map((s) => (
              <li key={s.id} className="flex min-h-11 items-center gap-2 py-1 text-[14px]">
                <span className="flex-1 text-[var(--ip-muted)]">{t("edDeletedN", { n: s.replaces.length })}</span>
                <button type="button" className={cx(btn.ghost, "min-h-10 px-2 text-[13px]")} disabled={busy} onClick={() => undoOp(s)}>
                  <Undo2 size={14} aria-hidden /> {t("edUndo")}
                </button>
              </li>
            ))}
          </ul>
        )}
        {ofRound.other > 0 && <p className="mt-1.5 text-[12.5px] text-[var(--ip-muted)]">{t("edOther", { n: ofRound.other })}</p>}
        <p className="mt-1.5 text-[12.5px] text-[var(--ip-muted)]">{t("edKept", { n: round })}</p>
      </div>

      <div role="region" className="rounded-[14px] border border-[var(--ip-line)] bg-white px-4 py-3.5" aria-label={t("edPoints", { n: points.length })} data-testid="point-list">
        <h3 className="mb-1.5 text-[15px] font-semibold">{t("edPoints", { n: points.length })}</h3>
        {points.length === 0 ? (
          <p className="text-[13.5px] text-[var(--ip-muted)]">{t("edListEmpty")}</p>
        ) : (
          <ul className="divide-y divide-[#eef1f4]">
            {points.map((p) => (
              <li key={p.id} className="flex min-h-11 items-center gap-2 py-1 text-[14px]">
                <span className="ip-dot" style={{ background: colorOfClass(classes, p.crop_key) }} aria-hidden />
                <span className="flex-1 truncate">{cropName(p.crop_key)}{p.confidence && <span className="text-[12.5px] text-[var(--ip-muted)]"> · {t(`conf_${p.confidence}` as IKey)}</span>}</span>
                <button type="button" className={cx(btn.ghost, "min-h-10 px-2 text-[13px]")} disabled={busy} onClick={() => removePoint(p)} aria-label={t("edPointDel")} title={t("edPointDel")}>
                  <Trash2 size={14} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
  return { map, panel };
}

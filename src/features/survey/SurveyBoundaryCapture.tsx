import { useMemo, useRef, useState } from "react";
import * as turf from "@turf/turf";
import type { Feature, Geometry, Polygon } from "geojson";
import BoundaryMap from "./BoundaryMap";
import { areaParts, inspectRing, lines, manualBoundary, perimeterM, registeredGeometry, simplifyVertices } from "./boundaryGeometry";
import { captureConfig as config } from "./gpsConfig";
import { coordinate, distanceM, fresh } from "./gpsMath";
import type { Coordinate, MeasuredBoundary, SavedBoundaryMetrics } from "./captureTypes";
import type { CaptureText } from "./captureStrings";
import SurveyGpsMeter, { captureButton, primaryCaptureButton, SurveyGpsReading } from "./SurveyGpsMeter";
import type { SurveyGps } from "./useSurveyGps";
import { useWalkCapture, useWalkWakeLock } from "./useWalkCapture";
import { finishWalk, isWalkReady, pauseWalk, pausedGap, recordWalkFix, resolveSpike, resumeWalk, spikeConfirmed, undoVertex } from "./walkCapture";

export type BoundaryMode = "walk" | "draw" | null;

interface Props {
  gps: SurveyGps;
  draftKey: string;
  center: Coordinate;
  fieldGeometry?: unknown;
  fieldArea?: number;
  mode: BoundaryMode;
  onMode: (mode: BoundaryMode) => void;
  boundary: MeasuredBoundary | null;
  savedMetrics?: SavedBoundaryMetrics;
  onBoundary: (boundary: MeasuredBoundary | null) => void;
  text: CaptureText;
  t: (key: string) => string;
  disabled?: boolean;
}

function BoundaryMetrics({ polygon, registeredArea, savedMetrics, text }: {
  polygon: Polygon;
  registeredArea: number;
  savedMetrics?: SavedBoundaryMetrics;
  text: CaptureText;
}) {
  const area = savedMetrics?.area ?? turf.area(polygon);
  const perimeter = savedMetrics?.perimeter ?? perimeterM(polygon);
  const rawDifference = savedMetrics ? savedMetrics.difference : registeredArea > 0 ? (area / registeredArea - 1) * 100 : null;
  const difference = rawDifference == null ? null : Number(rawDifference.toFixed(1));
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-2 gap-y-1 rounded-xl bg-emerald-50 p-3 text-xs text-emerald-950" data-boundary-area={area}>
      <dt>{text("area")} ({text("thaiArea")})</dt><dd className="font-bold">{areaParts(area)}</dd>
      <dt>{text("area")} (m²)</dt><dd>{area.toFixed(2)} m²</dd>
      <dt>{text("perimeter")}</dt><dd>{perimeter.toFixed(1)} {text("unitM")}</dd>
      {difference !== null && <><dt>{text("difference")}</dt><dd>{difference > 0 ? "+" : ""}{difference.toFixed(1)}%</dd></>}
    </dl>
  );
}

const hasSamePosition = (a: Coordinate, b: Coordinate) => a[0] === b[0] && a[1] === b[1];

export default function SurveyBoundaryCapture({
  gps, draftKey, center, fieldGeometry, fieldArea, mode, onMode, boundary, savedMetrics, onBoundary, text, t, disabled,
}: Props) {
  const walking = mode === "walk" && !disabled && !boundary;
  const walk = useWalkCapture(draftKey, gps, walking);
  const draft = walk.draft;
  const gap = draft ? pausedGap(draft) : null;
  const wake = useWalkWakeLock(walking && Boolean(draft));
  const registered = useMemo(() => registeredGeometry(fieldGeometry), [fieldGeometry]);
  const registeredArea = useMemo(() => fieldArea && fieldArea > 0 ? fieldArea : turf.area(registered), [fieldArea, registered]);
  const [closePreview, setClosePreview] = useState(false);
  const [simplify, setSimplify] = useState(false);
  const [drawSeed, setDrawSeed] = useState<Coordinate[]>([]);
  const segments = useMemo(() => draft?.segments.map((track) => track.map(coordinate)).filter((track) => track.length) ?? [], [draft?.segments]);
  const path = useMemo(() => segments.flat(), [segments]);
  const start = path[0];
  const end = path[path.length - 1];
  const gapM = start && end ? distanceM(start, end) : Infinity;
  const ringVertices = useMemo(() => {
    const distinct = path.filter((position, index) => index === 0 || !hasSamePosition(position, path[index - 1]));
    if (distinct.length > 1 && hasSamePosition(distinct[0], distinct[distinct.length - 1])) return distinct.slice(0, -1);
    return distinct;
  }, [path]);
  const original = useMemo(() => closePreview ? inspectRing(ringVertices) : null, [closePreview, ringVertices]);
  const simplified = useMemo(() => simplify && original?.polygon
    ? inspectRing(simplifyVertices(ringVertices)) : null, [simplify, original, ringVertices]);
  const preview = simplified ?? original;

  const walkOverlay = useMemo(() => {
    const features: Feature<Geometry>[] = [...lines(segments), ...path.map((point) => turf.point(point))];
    if (closePreview) {
      const connectors = segments.slice(1).map((segment, index) => {
        const previous = segments[index];
        return [previous[previous.length - 1], segment[0]];
      });
      if (start && end && !hasSamePosition(start, end)) connectors.push([end, start]);
      features.push(...connectors.map((pair) => turf.lineString(pair, { kind: "gap" })));
      features.push(...(preview?.offending.map((edge) => turf.lineString(edge, { kind: "kink" })) ?? []));
      if (simplified?.polygon) features.push(turf.feature(simplified.polygon));
    }
    return turf.featureCollection(features);
  }, [segments, path, closePreview, start, end, preview, simplified]);

  function choose(next: BoundaryMode) {
    setClosePreview(false);
    setSimplify(false);
    if (next === "draw") setDrawSeed([]);
    onMode(next);
  }

  function abandon() {
    if (mode === "walk") walk.discard();
    choose(null);
  }

  const current = gps.position ? coordinate(gps.position) : undefined;
  const walkReady = isWalkReady(gps.recent, gps.now);
  const passingFix = gps.live && gps.live.accuracy_m <= config.accuracy.usable ? gps.live : null;
  const canResume = passingFix && gap && passingFix.timestamp > gap.started_at;
  const showOffer = !boundary && walk.offered && !walk.draft;
  const confirmedSpike = draft && spikeConfirmed(draft);

  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-3" aria-label={text("boundary")}>
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <h2 className="text-sm font-bold text-slate-900">{text("boundary")}</h2>
        <p className="text-xs text-slate-500">{text("optional")}</p>
      </div>
      {walk.storageError && <p role="alert" className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900">{text("storageError")}</p>}
      {showOffer && (
        <div role="status" className="space-y-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-950">
          <p>{text("resumeDraft")}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primaryCaptureButton} disabled={disabled}
              onClick={() => { choose("walk"); walk.restore(); }}>{text("restore")}</button>
            <button type="button" className={captureButton} disabled={disabled} onClick={walk.discard}>{text("discard")}</button>
          </div>
        </div>
      )}
      {boundary ? (
        <>
          <p className="text-xs font-semibold text-slate-600">{text(boundary.method === "gps_walk" ? "walk" : "draw")}</p>
          <BoundaryMap center={center} registered={registered} text={text}
            overlay={turf.featureCollection([turf.feature(boundary.geometry)])} />
          <BoundaryMetrics polygon={boundary.geometry} registeredArea={registeredArea} savedMetrics={savedMetrics} text={text} />
          {!disabled && <button type="button" className={captureButton} onClick={() => {
            if (boundary.method === "gps_walk") walk.discard();
            onBoundary(null);
            choose(null);
          }}>{text("removeBoundary")}</button>}
        </>
      ) : mode === "draw" ? (
        <DrawBoundary gps={gps} center={center} registered={registered} registeredArea={registeredArea} initial={drawSeed}
          text={text} onCancel={abandon} disabled={disabled}
          onClose={(polygon, duration) => {
            const measured = manualBoundary(polygon, duration);
            onBoundary(draft ? { ...finishWalk(draft, polygon, false, Date.now()), method: "manual" } : measured);
            choose(null);
          }} />
      ) : mode === "walk" ? (
        <div className="space-y-3">
          <SurveyGpsMeter gps={gps} text={text} t={t} onRetry={gps.retry}
            onDraw={draft ? undefined : () => choose("draw")} />
          <BoundaryMap center={center} registered={registered} overlay={walkOverlay} current={current} text={text}
            expandable expandedMeter={<SurveyGpsReading gps={gps} text={text} compact />}
            actions={draft ? (
              <>
                {gap ? (
                  <button type="button" className={primaryCaptureButton} disabled={disabled || !canResume || closePreview}
                    onClick={() => {
                      if (!passingFix || !canResume || document.hidden) return;
                      const now = Date.now();
                      if (!fresh(passingFix, now)) return;
                      walk.change(recordWalkFix(resumeWalk(draft, now), { fix: passingFix, reason: null }, now), true);
                    }}>{text("resume")}</button>
                ) : (
                  <button type="button" className={captureButton} disabled={disabled} onClick={() =>
                    walk.change(pauseWalk(draft, "manual", Date.now()), true)}>{text("pause")}</button>
                )}
                <button type="button" className={captureButton} disabled={disabled || Boolean(gap) || !passingFix}
                  onClick={() => {
                    if (passingFix && !document.hidden) walk.change(recordWalkFix(draft, { fix: passingFix, reason: null }, Date.now(), true), true);
                  }}>{text("corner")}</button>
                <button type="button" className={captureButton} disabled={disabled || !path.length}
                  onClick={() => walk.change(undoVertex(draft, Date.now()), true)}>{text("undo")}</button>
                <button type="button" className={primaryCaptureButton} disabled={disabled || ringVertices.length < config.minVertices || Boolean(draft.spike)}
                  onClick={() => {
                    if (gapM <= config.walk.snapM) walk.change(pauseWalk(draft, "manual", Date.now()), true);
                    setClosePreview(true);
                  }}>{text("close")}</button>
              </>
            ) : (
              <button type="button" className={primaryCaptureButton} disabled={disabled || !walkReady || !passingFix || walk.reading || Boolean(showOffer)}
                onClick={() => { if (passingFix) walk.start(passingFix); }}>{text("start")}</button>
            )}
            details={<>
                <p className="text-xs text-slate-700" data-wake-status={wake}>
                  {text(wake === "active" ? "awake" : wake === "unsupported" ? "awakeUnsupported" : "awakeOff")} · {text("foreground")}
                </p>
                {!draft && <p className="text-xs text-slate-700">{text("waitingWalk")}</p>}
                {draft && (
                  <>
                    <p className="text-xs text-slate-700">
                      {text("vertices")}: {path.length} · {text("raw")}: {draft.raw.length} · {text("gaps")}: {draft.gaps.length}
                    </p>
                    {gap && <p role="status" className="rounded-lg bg-amber-50 p-2 text-xs text-amber-950">
                      {text("gap")} · {text(`gap_${gap.reason}`)}
                    </p>}
                    {draft.spike && (
                      <div className="space-y-2 rounded-lg bg-orange-50 p-2 text-xs text-orange-950">
                        <p role="status">{text(confirmedSpike ? "spikeConfirmed" : "spike")}</p>
                        {confirmedSpike && <div className="flex flex-wrap gap-2">
                          <button type="button" className={captureButton} disabled={disabled || !fresh(draft.spike.last, gps.now)}
                            onClick={() => walk.change(resolveSpike(draft, false, Date.now()), true)}>{text("connect")}</button>
                          <button type="button" className={captureButton} disabled={disabled || !fresh(draft.spike.last, gps.now)}
                            onClick={() => walk.change(resolveSpike(draft, true, Date.now()), true)}>{text("segment")}</button>
                        </div>}
                      </div>
                    )}
                    {path.length >= config.maxRawFixes && <p className="text-xs text-amber-900">{text("limit")}</p>}
                  </>
                )}
                {draft && closePreview && (
                  <div className="space-y-2 rounded-xl bg-slate-50 p-2.5 text-xs">
                    <p>{text("gapDistance")}: {gapM.toFixed(1)} {text("unitM")}</p>
                    {gapM > config.walk.snapM && <p>{text("keepWalking")}</p>}
                    {segments.length > 1 && <p>{text("gapClose")}</p>}
                    {preview?.error && <p role="alert" className="text-rose-800">{text(preview.error)}</p>}
                    {original?.polygon && (
                      <>
                        <label className="flex items-center gap-2">
                          <input type="checkbox" checked={simplify} onChange={(event) => setSimplify(event.target.checked)} />
                          {text("simplify")}
                        </label>
                        {simplified?.polygon && <p>{text("originalArea")}: {original.area.toFixed(2)} m² · {text("simplifiedArea")}: {simplified.area.toFixed(2)} m²</p>}
                      </>
                    )}
                    {preview?.polygon && <BoundaryMetrics polygon={preview.polygon} registeredArea={registeredArea} text={text} />}
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className={primaryCaptureButton}
                        disabled={disabled || !preview?.polygon || gapM > config.walk.snapM}
                        onClick={() => {
                          if (!preview?.polygon) return;
                          onBoundary(finishWalk(draft, preview.polygon, Boolean(simplified?.polygon), Date.now()));
                          choose(null);
                        }}>{text("snap")}</button>
                      <button type="button" className={captureButton} disabled={disabled} onClick={() => {
                        walk.change(pauseWalk(draft, "manual", Date.now()), true);
                        setDrawSeed(ringVertices);
                        setClosePreview(false);
                        onMode("draw");
                      }}>{text("editLine")}</button>
                      <button type="button" className={captureButton} onClick={() => { setClosePreview(false); setSimplify(false); }}>{text("cancel")}</button>
                    </div>
                  </div>
                )}
            </>} />
          <button type="button" className={captureButton} disabled={disabled} onClick={abandon}>{text("cancel")}</button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={captureButton} disabled={disabled || walk.reading || Boolean(showOffer)}
            onClick={() => choose("walk")}>{text("walk")}</button>
          <button type="button" className={captureButton} disabled={disabled} onClick={() => choose("draw")}>{text("draw")}</button>
        </div>
      )}
      {(registered.features.length > 0 || boundary) && <p className="flex flex-wrap gap-3 text-[11px] text-slate-600">
        {registered.features.length > 0 && <span className="border-l-4 border-cyan-400 pl-1">{text("registered")}</span>}
        {boundary && <span className="border-l-4 border-yellow-400 pl-1">{text("measured")}</span>}
      </p>}
    </section>
  );
}

function DrawBoundary({ gps, center, registered, registeredArea, initial, text, onCancel, onClose, disabled }: {
  gps: SurveyGps;
  center: Coordinate;
  registered: ReturnType<typeof registeredGeometry>;
  registeredArea: number;
  initial: Coordinate[];
  text: CaptureText;
  onCancel: () => void;
  onClose: (polygon: Polygon, durationS: number) => void;
  disabled?: boolean;
}) {
  const startedAt = useRef(Date.now());
  const getCenter = useRef<() => Coordinate | undefined>(() => undefined);
  const [history, setHistory] = useState({ past: [] as Coordinate[][], now: initial, future: [] as Coordinate[][] });
  const [selected, setSelected] = useState<number | null>(null);
  const [showError, setShowError] = useState(false);
  const vertices = history.now;
  const inspection = useMemo(() => inspectRing(vertices), [vertices]);
  const overlay = useMemo(() => turf.featureCollection<Geometry>([
    ...lines([vertices]).filter(() => Boolean(initial.length)),
    ...inspection.offending.map((edge) => turf.lineString(edge, { kind: "kink" })),
    ...(inspection.polygon ? [turf.feature(inspection.polygon)] : []),
  ]), [vertices, inspection, initial.length]);

  function change(next: Coordinate[]) {
    if (disabled || next.length > config.maxRawFixes) return;
    setHistory((current) => JSON.stringify(current.now) === JSON.stringify(next) ? current :
      { past: [...current.past, current.now], now: next, future: [] });
  }

  const edgeStart = selected ?? Math.max(0, vertices.length - 2);
  const edgeEnd = (edgeStart + 1) % vertices.length;
  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-700">{text("drawTip")}</p>
      <BoundaryMap center={center} registered={registered} overlay={overlay} vertices={vertices} text={text}
        onCenter={(callback) => { getCenter.current = callback; }} onEdit={change} onSelect={setSelected}
        expandable expandedMeter={<SurveyGpsReading gps={gps} text={text} compact />}
        actions={<>
          <button type="button" className={primaryCaptureButton} disabled={disabled || vertices.length >= config.maxRawFixes}
            onClick={() => { const point = getCenter.current(); if (point) change([...vertices, point]); }}>{text("addPoint")}</button>
          <button type="button" className={captureButton} disabled={disabled || vertices.length < 2 || vertices.length >= config.maxRawFixes}
            onClick={() => {
              const midpoint = turf.midpoint(vertices[edgeStart], vertices[edgeEnd]).geometry.coordinates as Coordinate;
              change([...vertices.slice(0, edgeStart + 1), midpoint, ...vertices.slice(edgeStart + 1)]);
              setSelected(null);
            }}>{text("midpoint")}</button>
          <button type="button" className={captureButton} disabled={disabled || selected === null || selected >= vertices.length}
            onClick={() => { change(vertices.filter((_, index) => index !== selected)); setSelected(null); }}>{text("deletePoint")}</button>
          <button type="button" className={captureButton} disabled={disabled || !history.past.length}
            onClick={() => {
              setHistory(({ past, now, future }) => ({ past: past.slice(0, -1), now: past[past.length - 1], future: [now, ...future] }));
              setSelected(null);
            }}>{text("undo")}</button>
          <button type="button" className={captureButton} disabled={disabled || !history.future.length}
            onClick={() => {
              setHistory(({ past, now, future }) => ({ past: [...past, now], now: future[0], future: future.slice(1) }));
              setSelected(null);
            }}>{text("redo")}</button>
          <button type="button" className={primaryCaptureButton} disabled={disabled}
            onClick={() => {
              setShowError(true);
              if (inspection.polygon) onClose(inspection.polygon, (Date.now() - startedAt.current) / 1000);
            }}>{text("close")}</button>
        </>}
        details={<>
          <p className="text-xs text-slate-700">{text("vertices")}: {vertices.length}</p>
          {inspection.error && (showError || inspection.error === "kink") &&
            <p role="alert" className="text-xs text-rose-800">{text(inspection.error)}</p>}
          {inspection.polygon && <BoundaryMetrics polygon={inspection.polygon} registeredArea={registeredArea} text={text} />}
        </>} />
      <button type="button" className={captureButton} onClick={onCancel}>{text("cancel")}</button>
    </div>
  );
}

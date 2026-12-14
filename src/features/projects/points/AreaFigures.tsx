import type { ReactNode } from "react";
import type { Position } from "geojson";
import { Lock } from "lucide-react";
import { useT } from "../strings";
import type { Point, PointShape, PointType } from "../types";
import { segmentFor } from "../format";
import { useWorkspace } from "../workspace";
import { areaFigures, centroidOf, segmentAt, verticesOf } from "../map/areaShape";
import { SegmentSwatch, fmtPerimeter, kmRangeText } from "../map/AreaDrawer";
import { fmtArea, fmtThaiArea } from "../map/measure";
import LocationPreview from "./LocationPreview";

/** "กม. 11+218 – 11+269" of a saved area (the server's labels in Thai, else formatted here). */
export function areaKmText(point: Point, lang: "TH" | "EN"): string {
  if (lang === "TH" && point.chainage_from_label && point.chainage_to_label) {
    return `${point.chainage_from_label} – ${point.chainage_to_label.replace(/^กม\. /, "")}`;
  }
  return kmRangeText(point.chainage_from_m, point.chainage_to_m, lang);
}

/** The drawn shape in the area form (mockup 03): preview, the figures computed from it (read-only) and the
 *  way back to the map to reshape it. */
export default function AreaFigures({
  shape, type, point, centerline, disabled, onReshape,
}: { shape: PointShape; type: PointType; point: Point | null; centerline: Position[] | null; disabled: boolean; onReshape?: () => void }) {
  const { t, lang } = useT();
  const { project } = useWorkspace();
  const verts = verticesOf(shape);
  const polygon = shape.type === "Polygon"; // a line has a length, no area
  const fig = areaFigures(verts, centerline);
  const c = centroidOf(verts);
  // A saved area: the server's figures; a new one: this device's (UTM 47N, the same maths as the server).
  const area = point?.area_m2 ?? fig.area;
  const perimeter = point?.length_m ?? fig.perimeter;
  const segment = point
    ? segmentFor(project.settings.segments ?? [], point.segment_key)
    : fig.range ? segmentAt(project.settings.segments, (fig.range.from + fig.range.to) / 2) : null;
  const km = point ? areaKmText(point, lang) : fig.range ? kmRangeText(fig.range.from, fig.range.to, lang) : "";
  const row = (k: string, v: ReactNode) => (
    <div className="flex gap-3 py-2 border-b border-slate-200/70 last:border-0">
      <dt className="w-32 sm:w-36 shrink-0 text-sm text-slate-500">{k}</dt>
      <dd className="flex-1 min-w-0 text-sm font-medium text-slate-900 tabular-nums break-words">{v}</dd>
    </div>
  );
  return (
    <div className="space-y-2" data-testid="area-figures">
      <span className="block text-sm font-semibold text-slate-800">{t("arShapeSize")}</span>
      <LocationPreview at={c} pointType={type} area={shape} excludePointId={point?.id} onOpen={onReshape ?? (() => undefined)} disabled={disabled || !onReshape} />
      <dl className="rounded-2xl border border-slate-200 bg-slate-50 px-3">
        {polygon && row(t("arArea"), <span data-testid="pf-area">{fmtArea(area, lang)} <span className="font-normal text-slate-500">({fmtThaiArea(area, lang)})</span></span>)}
        {row(polygon ? t("arPerimeter") : t("arLineLength"), fmtPerimeter(perimeter, lang))}
        {row(t("arKmRange"), km || "–")}
        {row(t("arSegment"), <SegmentSwatch segment={segment} />)}
        {row(t("arCornerCount"), `${t("arCorners", { n: verts.length })} · ${t("arDrawnOnMap")}`)}
      </dl>
      <p className="flex items-start gap-1.5 text-xs text-slate-500">
        <Lock size={14} className="mt-0.5 shrink-0" aria-hidden /> {t("arLocked")}
      </p>
    </div>
  );
}

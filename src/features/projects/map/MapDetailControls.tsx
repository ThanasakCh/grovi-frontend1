import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { cx } from "../components/ui";
import { useT, type StringKey, type TFn } from "../strings";
import { Keep } from "../components/ThaiKeep";
import { BUILDING_COLORS, BUILDING_GLASS, DETAIL_COLORS, type DetailKind } from "./mapDetail";
import type { MapDetailState } from "./useMapDetail";

/**
 * The two "detailed map" toggles in the 3D options panel. Checkboxes drawn as switches: the panel's own
 * hill-shading control is the panel's only role="switch" (tests and screen-reader users find it by role).
 */
export function DetailSwitches({ detail }: { detail: MapDetailState }) {
  const { t } = useT();
  const kinds = (["buildings", "detail"] as const).filter((k) => detail.info?.[k]);
  if (!kinds.length) return null;
  return (
    <fieldset className="mt-3 space-y-1.5" data-testid="map-detail-switches">
      <legend className="text-sm font-semibold text-slate-800">{t("mdSectionTitle")}</legend>
      {kinds.map((kind) => (
        <DetailToggle key={kind} kind={kind} detail={detail} />
      ))}
    </fieldset>
  );
}

function DetailToggle({ kind, detail }: { kind: DetailKind; detail: MapDetailState }) {
  const { t } = useT();
  const on = detail.prefs[kind] && !detail.failed[kind];
  const label = t(kind === "buildings" ? "mdBuildings" : "mdDetail");
  const hint = detail.failed[kind] ? t("mdFailedNote") : t(kind === "buildings" ? "mdBuildingsHint" : "mdDetailHint");
  return (
    <label
      className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 rounded-xl bg-slate-100 px-3 py-1.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-200 focus-within:ring-2 focus-within:ring-emerald-500"
      data-testid={`map-detail-${kind}`}
    >
      <span className="min-w-0">
        {label}
        <span className={cx("block text-xs font-normal", detail.failed[kind] ? "text-rose-700" : "text-slate-600")}>
          {detail.loading[kind] && on ? (
            <>
              <Loader2 size={12} className="mr-1 inline animate-spin motion-reduce:animate-none" aria-hidden />
              {t("mdLoading")}
            </>
          ) : <Keep text={hint} />}
        </span>
      </span>
      <input type="checkbox" className="peer sr-only" checked={on} onChange={(e) => detail.setPref(kind, e.target.checked)} />
      <span aria-hidden className={cx("inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5", on ? "bg-emerald-700" : "bg-slate-500")}>
        <span className={cx("h-5 w-5 rounded-full bg-white shadow transition-transform motion-reduce:transition-none", on && "translate-x-5")} />
      </span>
    </label>
  );
}

function Swatch({ color, kind = "fill", opacity = 1 }: { color: string; kind?: "fill" | "line" | "dash" | "dot" | "box"; opacity?: number }) {
  if (kind === "line" || kind === "dash") {
    return (
      <span className="flex h-5 w-5 shrink-0 items-center justify-center" aria-hidden>
        <span
          className="block h-1.5 w-5 rounded-full"
          style={kind === "dash" ? { backgroundImage: `repeating-linear-gradient(90deg, ${color} 0 4px, transparent 4px 7px)`, boxShadow: "0 0 0 1px #94a3b8" } : { backgroundColor: color, boxShadow: "0 0 0 1px #475569" }}
        />
      </span>
    );
  }
  if (kind === "dot") return <span className="mx-1 h-3 w-3 shrink-0 rounded-full border border-green-900/60" style={{ backgroundColor: color, opacity }} aria-hidden />;
  return <span className={cx("h-4 w-5 shrink-0 rounded-sm border", kind === "box" ? "border-slate-500" : "border-slate-300")} style={{ backgroundColor: color, opacity }} aria-hidden />;
}

/** A light see-through box over a photo-like ground (the glass look over imagery). */
function GlassSwatch() {
  return (
    <span className="relative h-4 w-5 shrink-0 overflow-hidden rounded-sm border border-slate-500" style={{ background: "linear-gradient(135deg, #4d6b3c, #8a7f63)" }} aria-hidden>
      <span className="absolute inset-0" style={{ backgroundColor: BUILDING_GLASS.color, opacity: BUILDING_GLASS.opacity }} />
    </span>
  );
}

/** Legend entries for what the detailed map draws right now, with the note on building heights. */
export function DetailLegend({ detail }: { detail: MapDetailState }) {
  const { t } = useT();
  if (!detail.shown.buildings && !detail.shown.detail) return null;
  const C = DETAIL_COLORS;
  const row = (sw: ReactNode, key: StringKey) => (
    <li key={key} className="flex items-center gap-2 min-w-0">
      {sw}
      <span className="flex-1 min-w-0 leading-snug break-words"><Keep text={t(key)} /></span>
    </li>
  );
  return (
    <div data-testid="legend-map-detail">
      <div className="font-semibold text-slate-800 pt-1">{t("mdSectionTitle")}</div>
      <ul className="mt-1 space-y-1">
        {detail.shown.buildings && detail.look === "glass" && row(<GlassSwatch />, "mdLegendGlass")}
        {detail.shown.buildings && detail.look === "solid" && (
          <>
            {row(<Swatch color={BUILDING_COLORS.tag} kind="box" />, "mdLegendTag")}
            {row(<Swatch color={BUILDING_COLORS.levels} kind="box" />, "mdLegendLevels")}
            {row(<Swatch color={BUILDING_COLORS.default} kind="box" />, "mdLegendDefault")}
          </>
        )}
        {detail.shown.detail && (
          <>
            {row(<Swatch color={C.roadMajor} kind="line" />, "mdLegendRoads")}
            {row(<Swatch color={C.path} kind="dash" />, "mdLegendPaths")}
            {row(<Swatch color={C.water} opacity={0.7} />, "mdLegendWater")}
            {row(<Swatch color={C.green} opacity={0.6} />, "mdLegendGreen")}
            {row(<Swatch color={C.farm} opacity={0.7} />, "mdLegendFarm")}
            {row(<Swatch color={C.tree} kind="dot" opacity={0.8} />, "mdLegendTrees")}
            {row(<Swatch color={C.rail} kind="line" />, "mdLegendRail")}
            {row(<Swatch color={C.wall} kind="line" />, "mdLegendWalls")}
          </>
        )}
      </ul>
      {detail.shown.buildings && <p className="mt-1.5 text-xs leading-snug text-slate-600" data-testid="legend-height-note"><Keep text={t("mdLegendHeightNote")} /></p>}
    </div>
  );
}

const CLS_KEY: Record<string, StringKey> = {
  house: "mdClsHouse", apartments: "mdClsApartments", commercial: "mdClsCommercial", industrial: "mdClsIndustrial",
  public: "mdClsPublic", religious: "mdClsReligious", outbuilding: "mdClsOutbuilding", other: "mdClsOther",
};
const SRC_KEY: Record<string, StringKey> = { osm: "mdSrcOsm", google: "mdSrcGoogle", microsoft: "mdSrcMicrosoft" };
const HSRC_KEY: Record<string, StringKey> = { tag: "mdHSrcTag", levels: "mdHSrcLevels", default: "mdHSrcDefault" };

/** What the feature sheet shows for a tapped building (Thai field names, in this order). */
export function buildingFeatureInfo(p: Record<string, unknown>, t: TFn) {
  const cls = String(p.cls ?? "other");
  const h = Number(p.h);
  const props: Record<string, unknown> = {
    [t("mdBldType")]: t(CLS_KEY[cls] ?? "mdClsOther"),
    [t("mdBldHeight")]: Number.isFinite(h) ? (Math.round(h * 10) / 10).toLocaleString("th-TH") : "",
    [t("mdBldHeightSrc")]: t(HSRC_KEY[String(p.h_src)] ?? "mdHSrcDefault"),
  };
  if (p.levels != null && String(p.levels) !== "") props[t("mdBldLevels")] = String(p.levels);
  props[t("mdBldFootprint")] = SRC_KEY[String(p.src)] ? t(SRC_KEY[String(p.src)]) : String(p.src ?? "");
  return {
    title: t(CLS_KEY[cls] ?? "mdClsOther"),
    layer: t("mdBuildingLayer"),
    props,
    order: Object.keys(props),
    live: false,
  };
}

// Style controls of one vector layer, shared by the map's layer panel and the Layers & Files tab.
// Every vector layer can be restyled by editors and up (project layers, template layers, built-in Mae Kha layers):
// PATCH /projects/{pid}/layers/{id}/style saves it for this project only; template layers get "คืนค่าเริ่มต้น".
// What is offered follows the layer's geometry: points (colour, icon), lines (colour, width), polygons (one
// colour for fill and outline, fill opacity, outline width); every kind: layer opacity and the label field.
import { useEffect, useState, type ReactNode } from "react";
import { RotateCcw, Tag } from "lucide-react";
import * as api from "../projectsApi";
import type { Layer, LayerStyle } from "../types";
import { useT } from "../strings";
import { isHexColor } from "../format";
import { useWorkspace } from "../workspace";
import { btn, cx, Spinner, useFeedback } from "../components/ui";
import { AppSelect } from "@/components/ui/AppSelect";
import { LAYER_ICONS, LayerMarker, layerIcon, normHex } from "./layerIcons";
import { parseColorBy } from "./colorBy";
import { fetchLayerGeojson } from "./geometry";

export const DEFAULT_LAYER_COLOR = "#f59e0b";
const DEFAULT_WIDTH = 3;
const DEFAULT_FILL_OPACITY = 0.2;
const DEFAULT_OPACITY = 0.9;

/** Which kinds of geometry a layer holds (from geometry_types; unknown = offer everything). */
export function layerGeometry(layer: Layer) {
  const types = (layer.geometry_types ?? []).map((g) => g.toLowerCase());
  const known = types.length > 0;
  return {
    point: !known || types.some((g) => g.includes("point")),
    line: !known || types.some((g) => g.includes("line")),
    polygon: !known || types.some((g) => g.includes("polygon")),
  };
}

/** Whether this layer's style can be edited here (vector layers only; the backend checks the role). */
export const isStylable = (layer: Layer) => layer.kind === "vector";

/** "No icon" + every registry icon; 44 px targets on touch, 36 px with a mouse. Saves on pick. */
export function IconPicker({ value, color, onChange }: { value: string | null; color: string; onChange: (icon: string | null) => void }) {
  const { t } = useT();
  const hex = normHex(color);
  const item = (key: string | null, label: string, content: ReactNode) => {
    const on = value === key;
    return (
      <button
        key={key ?? "none"}
        type="button"
        role="radio"
        aria-checked={on}
        aria-label={label}
        title={label}
        onClick={() => !on && onChange(key)}
        className={cx(
          "w-11 h-11 pointer-fine:w-9 pointer-fine:h-9 inline-flex items-center justify-center rounded-lg border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500",
          on ? "border-emerald-600 ring-2 ring-emerald-500 bg-emerald-50" : "border-slate-200 bg-white hover:bg-slate-50",
        )}
      >
        {content}
      </button>
    );
  };
  return (
    <div className="flex items-start gap-3 text-sm">
      <span className="w-24 shrink-0 pt-2 text-slate-600">{t("layerIconLabel")}</span>
      <div role="radiogroup" aria-label={t("layerIconPick")} className="flex flex-wrap gap-1 min-w-0">
        {item(null, t("layerIconNone"), <span className="w-3 h-3 rounded-sm" style={{ backgroundColor: hex }} aria-hidden />)}
        {LAYER_ICONS.map((d) => item(d.key, d.label, <LayerMarker color={hex} icon={d.key} size={24} />))}
      </div>
    </div>
  );
}

/**
 * Which feature property is drawn as the one label on the map (or none). The field list comes from
 * the layer's features and is loaded only when asked for, so a list of layers never downloads every
 * layer's GeoJSON just to render.
 */
export function LabelFieldPicker({ layer, onChange }: { layer: Layer; onChange: (field: string | null) => void }) {
  const { t } = useT();
  const { project } = useWorkspace();
  const { toast } = useFeedback();
  const current = typeof layer.style?.label_field === "string" ? layer.style.label_field : "";
  // Layers imported with a recorded attribute order need no download to list their fields.
  const known = Array.isArray(layer.style?.field_order) && layer.style.field_order.length ? layer.style.field_order : null;
  const [fields, setFields] = useState<string[] | null>(known);
  const [loading, setLoading] = useState(false);
  const load = () => {
    if (loading) return;
    setLoading(true);
    fetchLayerGeojson(project.id, layer)
      .then((fc) => {
        const keys = new Set<string>();
        for (const f of fc.features.slice(0, 500)) Object.keys(f.properties ?? {}).forEach((k) => keys.add(k));
        setFields([...keys]);
      })
      // A failed download is not "no fields": say so; the button stays and tries again.
      .catch((err) => toast(`${layer.name}: ${api.errorText(err, t)}`, "error"))
      .finally(() => setLoading(false));
  };
  if (fields === null) {
    return (
      <button type="button" className={btn.small + " min-h-11"} onClick={load} disabled={loading} data-testid="label-field-open">
        {loading ? <Spinner size={14} /> : <Tag size={14} />}
        {loading ? t("labelLoading") : current ? `${t("labelField")}: ${current}` : t("labelPick")}
      </button>
    );
  }
  const options = current && !fields.includes(current) ? [current, ...fields] : fields;
  return (
    <label className="inline-flex items-center gap-1 text-xs text-slate-600 min-h-11">
      <Tag size={14} aria-hidden />
      <span>{t("labelField")}</span>
      <AppSelect
        className="w-auto max-w-[12rem] text-xs"
        value={current}
        onChange={(v) => onChange(v || null)}
        aria-label={`${t("labelField")}: ${layer.name}`}
        data-testid="label-field-select"
        options={[{ value: "", label: t("labelNone") }, ...options.map((f) => ({ value: f, label: f }))]}
      />
    </label>
  );
}

/** A slider that shows its value while dragging and saves once, when it is let go (pointer, key or blur). */
function SavedSlider({ label, value, min, max, step, format, onCommit, testId }: {
  label: string; value: number; min: number; max: number; step: number; format: (v: number) => string;
  onCommit: (v: number) => void; testId: string;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => draft !== value && onCommit(draft);
  return (
    <label className="flex items-center gap-3 text-sm">
      <span className="w-24 shrink-0 text-slate-600">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={draft}
        onChange={(e) => setDraft(Number(e.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
        className="flex-1 min-w-0 accent-emerald-600 h-8"
        data-testid={testId}
      />
      <span className="w-12 text-right tabular-nums text-xs">{format(draft)}</span>
    </label>
  );
}

export function LayerStyleEditor({ layer, onSave, onReset }: {
  layer: Layer;
  /** Saves these style keys for this project (the caller updates the map at once and reverts on failure). */
  onSave: (patch: LayerStyle) => void;
  /** Template layers changed in this project: back to the template's style. */
  onReset?: () => void;
}) {
  const { t } = useT();
  const geo = layerGeometry(layer);
  const style = layer.style ?? {};
  const color = typeof style.color === "string" && isHexColor(style.color) ? style.color : DEFAULT_LAYER_COLOR;
  const colorBy = parseColorBy(layer.style, color);
  const [draftColor, setDraftColor] = useState(color);
  useEffect(() => setDraftColor(color), [color]);
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const colorLabel = geo.polygon ? t("styleColorArea") : geo.line ? t("styleColorLine") : t("styleColorPoint");
  return (
    <div className="space-y-2" data-testid="layer-style-editor" data-layer-style={layer.id}>
      <p className="text-xs font-semibold text-slate-700">{t("styleHeading")}</p>
      {colorBy ? (
        <p className="text-xs leading-relaxed text-slate-600 break-words" data-testid="color-by-note">{t("colorByNote", { field: colorBy.field })}</p>
      ) : (
        <label className="flex items-center gap-3 text-sm">
          <span className="w-24 shrink-0 text-slate-600">{colorLabel}</span>
          <input
            type="color"
            value={draftColor}
            onChange={(e) => setDraftColor(e.target.value)}
            onBlur={() => draftColor !== color && onSave({ color: draftColor })}
            className="w-14 h-10 rounded-lg border border-slate-300 bg-white p-1"
            aria-label={`${colorLabel}: ${layer.name}`}
            data-testid="style-color"
          />
          {draftColor !== color && (
            <button type="button" className={btn.small} onClick={() => onSave({ color: draftColor })} data-testid="style-color-save">
              {t("save")}
            </button>
          )}
        </label>
      )}
      {(geo.line || geo.polygon) && (
        <SavedSlider
          label={geo.line ? t("styleLineWidth") : t("styleOutlineWidth")}
          value={typeof style.width === "number" ? style.width : DEFAULT_WIDTH}
          min={0}
          max={12}
          step={0.5}
          format={(v) => `${v} px`}
          onCommit={(v) => onSave({ width: v })}
          testId="style-width"
        />
      )}
      {geo.polygon && (
        <SavedSlider
          label={t("styleFillOpacity")}
          value={typeof style.fill_opacity === "number" ? style.fill_opacity : DEFAULT_FILL_OPACITY}
          min={0}
          max={1}
          step={0.05}
          format={pct}
          onCommit={(v) => onSave({ fill_opacity: v })}
          testId="style-fill-opacity"
        />
      )}
      <SavedSlider
        label={t("styleOpacity")}
        value={typeof style.opacity === "number" ? style.opacity : DEFAULT_OPACITY}
        min={0}
        max={1}
        step={0.05}
        format={pct}
        onCommit={(v) => onSave({ opacity: v })}
        testId="style-opacity"
      />
      {geo.point && style.label_style !== "station" && (
        <IconPicker value={layerIcon(style.icon)?.key ?? null} color={color} onChange={(icon) => onSave({ icon })} />
      )}
      <LabelFieldPicker layer={layer} onChange={(label_field) => onSave({ label_field })} />
      {onReset && layer.is_template && layer.style_overridden && (
        <div className="pt-1">
          <button type="button" className={cx(btn.secondary, "min-h-11")} onClick={onReset} data-testid="style-reset" title={t("styleResetHint")}>
            <RotateCcw size={16} aria-hidden /> {t("styleReset")}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Saving a layer's style with an optimistic update: `apply` puts the new layer in the list at once, the
 * server's answer (the effective style) replaces it, and a failure puts the old layer back and says why.
 */
export async function saveLayerStyle(opts: {
  projectId: string;
  layer: Layer;
  patch: LayerStyle | null;
  apply: (update: (l: Layer) => Layer) => void;
  onError: (err: unknown) => void;
}) {
  const { projectId, layer, patch, apply, onError } = opts;
  const before = layer;
  if (patch) apply((l) => ({ ...l, style: { ...(l.style ?? {}), ...patch }, ...(l.is_template ? { style_overridden: true } : {}) }));
  try {
    const out = await api.setLayerStyle(projectId, layer.id, patch);
    apply((l) => ({ ...l, style: out.style, style_overridden: out.style_overridden }));
    return out;
  } catch (err) {
    apply(() => before);
    onError(err);
    return null;
  }
}

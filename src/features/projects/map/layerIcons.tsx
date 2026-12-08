// Icons of vector layers (style.icon): one registry used by the map badges (drawn on canvas), the layer
// panel, the Layers tab, the legend and the icon picker. Glyphs are lucide-react's own SVG nodes (same
// 24x24 grid, 2 px round strokes); `bridge` has no lucide icon and is drawn here in the same style.
import { __iconNode as dam } from "lucide-react/dist/esm/icons/dam.js";
import { __iconNode as flaskConical } from "lucide-react/dist/esm/icons/flask-conical.js";
import { __iconNode as testTubeDiagonal } from "lucide-react/dist/esm/icons/test-tube-diagonal.js";
import { __iconNode as microscope } from "lucide-react/dist/esm/icons/microscope.js";
import { __iconNode as droplet } from "lucide-react/dist/esm/icons/droplet.js";
import { __iconNode as arrowDownToDot } from "lucide-react/dist/esm/icons/arrow-down-to-dot.js";
import { __iconNode as gauge } from "lucide-react/dist/esm/icons/gauge.js";
import { __iconNode as factory } from "lucide-react/dist/esm/icons/factory.js";
import { __iconNode as store } from "lucide-react/dist/esm/icons/store.js";
import { __iconNode as funnel } from "lucide-react/dist/esm/icons/funnel.js";
import { __iconNode as waves } from "lucide-react/dist/esm/icons/waves.js";
import { __iconNode as spline } from "lucide-react/dist/esm/icons/spline.js";
import { __iconNode as cloudRain } from "lucide-react/dist/esm/icons/cloud-rain.js";
import { __iconNode as triangle } from "lucide-react/dist/esm/icons/triangle.js";
import { __iconNode as arrowUpFromLine } from "lucide-react/dist/esm/icons/arrow-up-from-line.js";
import { __iconNode as route } from "lucide-react/dist/esm/icons/route.js";
import { __iconNode as drone } from "lucide-react/dist/esm/icons/drone.js";
import { __iconNode as ruler } from "lucide-react/dist/esm/icons/ruler.js";
import { __iconNode as triangleAlert } from "lucide-react/dist/esm/icons/triangle-alert.js";
import { __iconNode as house } from "lucide-react/dist/esm/icons/house.js";
import { __iconNode as milestone } from "lucide-react/dist/esm/icons/milestone.js";
import type { ColorBy } from "./colorBy";

export type IconNode = [string, Record<string, string>][];

/** Custom arch bridge: deck, two piers and an arch, on lucide's grid. */
const bridge: IconNode = [
  ["path", { d: "M2 8h20" }],
  ["path", { d: "M5 8v12" }],
  ["path", { d: "M19 8v12" }],
  ["path", { d: "M5 18a7 7 0 0 1 14 0" }],
  ["path", { d: "M2 20h3" }],
  ["path", { d: "M19 20h3" }],
];

export interface LayerIconDef {
  key: string;
  /** Thai accessible name (picker buttons, tooltips). */
  label: string;
  node: IconNode;
}

export const LAYER_ICONS: LayerIconDef[] = [
  { key: "water-gate", label: "ประตูน้ำ / ฝาย", node: dam },
  { key: "bridge", label: "สะพาน / ท่อลอด", node: bridge },
  { key: "flask", label: "ขวดทดลอง (ผลแล็บ)", node: flaskConical },
  { key: "test-tube", label: "หลอดทดลอง (จุดเก็บตัวอย่าง)", node: testTubeDiagonal },
  { key: "microscope", label: "กล้องจุลทรรศน์ (งานวิจัย)", node: microscope },
  { key: "droplet", label: "หยดน้ำ (น้ำดิบ / ประปา)", node: droplet },
  { key: "well", label: "บ่อบาดาล", node: arrowDownToDot },
  { key: "gauge", label: "มาตรวัด / สถานีวัด", node: gauge },
  { key: "factory", label: "โรงงาน", node: factory },
  { key: "store", label: "ร้านค้า / ตลาด", node: store },
  { key: "filter", label: "บำบัดน้ำเสีย / ตัวกรอง", node: funnel },
  { key: "waves", label: "คลอง / คลื่นน้ำ", node: waves },
  { key: "spline", label: "ทางน้ำ / ท่อระบาย", node: spline },
  { key: "cloud-rain", label: "ฝน / น้ำท่วม", node: cloudRain },
  { key: "triangle", label: "หมุดหลักฐาน", node: triangle },
  { key: "height", label: "ค่าระดับ", node: arrowUpFromLine },
  { key: "route", label: "แนวสำรวจ", node: route },
  { key: "drone", label: "โดรน", node: drone },
  { key: "ruler", label: "เสาวัดระดับน้ำ", node: ruler },
  { key: "triangle-alert", label: "จุดเสียหาย / จุดเสี่ยง", node: triangleAlert },
  { key: "house", label: "หมู่บ้าน / ชุมชน", node: house },
  { key: "milestone", label: "หลักระยะตามแนวคลอง", node: milestone },
];

const BY_KEY = new Map(LAYER_ICONS.map((d) => [d.key, d]));

/** The registry entry for a style.icon value, or null (unknown keys fall back to the plain dot). */
export function layerIcon(key: unknown): LayerIconDef | null {
  return typeof key === "string" ? BY_KEY.get(key) ?? null : null;
}

// ------------------------------------------------------------------ colour helpers
export function normHex(color: string | undefined | null, fallback = "#f59e0b"): string {
  const c = (color ?? "").trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(c)) return c;
  if (/^#[0-9a-f]{3}$/.test(c)) return `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}`;
  return fallback;
}

function luminance(hex: string): number {
  const ch = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

const DARK_GLYPH = "#0f172a";

/** White glyph unless that falls under 3:1 contrast on the badge colour; then a dark glyph. */
export function glyphColor(badge: string): string {
  const l = luminance(normHex(badge));
  return (1.05) / (l + 0.05) >= 3 ? "#ffffff" : DARK_GLYPH;
}

// ------------------------------------------------------------------ DOM rendering
export function IconGlyph({ node, size = 14, color = "currentColor", strokeWidth = 2 }: { node: IconNode; size?: number; color?: string; strokeWidth?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false">
      {node.map(([tag, attrs], i) => {
        const { key: _k, ...rest } = attrs;
        void _k;
        const Tag = tag as "path";
        return <Tag key={i} {...(rest as Record<string, string>)} />;
      })}
    </svg>
  );
}

/**
 * A layer's marker in lists: the coloured badge with its glyph when the layer has an icon, else the
 * plain coloured dot used before. `size` is the badge diameter; the plain dot keeps its old 12 px.
 */
export function LayerMarker({ color, icon, size = 20, dotClassName = "w-3 h-3 rounded-sm" }: { color: string; icon?: unknown; size?: number; dotClassName?: string }) {
  const def = layerIcon(icon);
  const hex = normHex(color);
  if (!def) return <span className={`${dotClassName} shrink-0`} style={{ backgroundColor: hex }} aria-hidden />;
  return (
    <span
      className="inline-flex items-center justify-center rounded-full shrink-0 ring-1 ring-black/10"
      style={{ width: size, height: size, backgroundColor: hex }}
      data-layer-icon={def.key}
      aria-hidden
    >
      <IconGlyph node={def.node} size={Math.round(size * 0.62)} color={glyphColor(hex)} />
    </span>
  );
}

/** A hard-edged band of the rule's colours (stops first, then "other" when it is shown). */
const cxs = (...p: (string | false)[]) => p.filter(Boolean).join(" ");
const stripes = (colors: string[]) =>
  colors.length === 1
    ? colors[0]
    : `linear-gradient(90deg, ${colors.map((c, i) => `${c} ${(i / colors.length) * 100}% ${((i + 1) / colors.length) * 100}%`).join(", ")})`;

/**
 * The marker of a layer coloured by an attribute (layer row, legend heading): the plain dot, or the badge
 * with the layer's glyph, filled with a band of the rule's colours. The glyph is dark with a white halo so
 * it reads on light and dark stops alike.
 */
export function ColorByMarker({ colorBy, icon, size = 20 }: { colorBy: ColorBy; icon?: unknown; size?: number }) {
  const def = layerIcon(icon);
  const bg = stripes(colorBy.stops.map((s) => s.color));
  if (!def) return <span className="w-3.5 h-3.5 rounded-sm shrink-0 ring-1 ring-black/10" style={{ background: bg }} data-color-by-marker aria-hidden />;
  const g = Math.round(size * 0.62);
  return (
    <span
      className="relative inline-flex items-center justify-center rounded-full shrink-0 ring-1 ring-black/10"
      style={{ width: size, height: size, background: bg }}
      data-layer-icon={def.key}
      data-color-by-marker
      aria-hidden
    >
      <span className="absolute inset-0 flex items-center justify-center"><IconGlyph node={def.node} size={g} color="#ffffff" strokeWidth={4.5} /></span>
      <span className="absolute inset-0 flex items-center justify-center"><IconGlyph node={def.node} size={g} color={DARK_GLYPH} /></span>
    </span>
  );
}

/**
 * The classes of a colour rule as swatch + label rows. Swatches look like the map: the badge in that
 * stop's colour when the layer has an icon, else a filled square. `compact`: smaller, wrapped (layer row).
 */
export function ColorByStops({
  colorBy, icon, showOther, otherLabel, compact = false, testId,
}: { colorBy: ColorBy; icon?: unknown; showOther: boolean; otherLabel: string; compact?: boolean; testId?: string }) {
  const rows = [...colorBy.stops.map((s) => ({ color: s.color, label: s.label })), ...(showOther ? [{ color: colorBy.other_color, label: colorBy.other_label ?? otherLabel }] : [])];
  return (
    <ul
      className={compact ? "flex flex-wrap gap-x-3 gap-y-1 text-[11px] leading-snug text-slate-600" : "space-y-1 text-xs leading-snug text-slate-700"}
      data-testid={testId}
    >
      {rows.map((r, i) => (
        <li key={i} className="flex items-start gap-1.5 min-w-0 leading-[1.4]" data-stop-color={r.color}>
          <span className={cxs("shrink-0 flex items-center justify-center", compact ? "w-3.5 h-[1.4em]" : "w-4 h-[1.4em]")}>
            <LayerMarker color={r.color} icon={icon} size={compact ? 14 : 16} dotClassName={compact ? "block w-3 h-3 rounded-sm ring-1 ring-black/15" : "block w-3.5 h-3.5 rounded-sm ring-1 ring-black/15"} />
          </span>
          <span className="min-w-0 break-words">{r.label}</span>
        </li>
      ))}
    </ul>
  );
}

// ------------------------------------------------------------------ canvas rendering (map images)
const RATIO = 2;

function nodePath(tag: string, a: Record<string, string>): Path2D | null {
  const n = (k: string) => Number(a[k] ?? 0);
  const p = new Path2D();
  switch (tag) {
    case "path":
      return new Path2D(a.d);
    case "circle":
      p.arc(n("cx"), n("cy"), n("r"), 0, Math.PI * 2);
      return p;
    case "ellipse":
      p.ellipse(n("cx"), n("cy"), n("rx"), n("ry"), 0, 0, Math.PI * 2);
      return p;
    case "rect": {
      const r = Math.min(n("rx") || n("ry"), n("width") / 2, n("height") / 2);
      if (r > 0 && typeof p.roundRect === "function") p.roundRect(n("x"), n("y"), n("width"), n("height"), r);
      else p.rect(n("x"), n("y"), n("width"), n("height"));
      return p;
    }
    case "line":
      p.moveTo(n("x1"), n("y1"));
      p.lineTo(n("x2"), n("y2"));
      return p;
    case "polyline":
    case "polygon": {
      const pts = (a.points ?? "").trim().split(/[\s,]+/).map(Number);
      for (let i = 0; i + 1 < pts.length; i += 2) (i ? p.lineTo : p.moveTo).call(p, pts[i], pts[i + 1]);
      if (tag === "polygon") p.closePath();
      return p;
    }
    default:
      return null;
  }
}

function newCanvas(size: number) {
  const c = document.createElement("canvas");
  c.width = c.height = Math.ceil(size * RATIO);
  const ctx = c.getContext("2d")!;
  ctx.scale(RATIO, RATIO);
  return { c, ctx };
}

export const BADGE_PX = 24;
export const DOT_PX = 10;

/** Map badge: filled circle in the layer colour, white ring, glyph inside (pixelRatio 2). */
export function badgeImage(iconKey: string, color: string): ImageData | null {
  const def = layerIcon(iconKey);
  if (!def) return null;
  const hex = normHex(color);
  const size = BADGE_PX;
  const { c, ctx } = newCanvas(size);
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2 - 1.25, 0, Math.PI * 2);
  ctx.fillStyle = hex;
  ctx.fill();
  ctx.lineWidth = 1.75;
  ctx.strokeStyle = "#ffffff";
  ctx.stroke();
  const glyph = 14;
  ctx.save();
  ctx.translate((size - glyph) / 2, (size - glyph) / 2);
  ctx.scale(glyph / 24, glyph / 24);
  ctx.lineWidth = 2.25;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = glyphColor(hex);
  for (const [tag, attrs] of def.node) {
    const p = nodePath(tag, attrs);
    if (p) ctx.stroke(p);
  }
  ctx.restore();
  return ctx.getImageData(0, 0, c.width, c.height);
}

/** City-wide zooms: a small dot in the layer colour with a white ring (no glyph). */
export function dotImage(color: string): ImageData {
  const size = DOT_PX;
  const { c, ctx } = newCanvas(size);
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2 - 1, 0, Math.PI * 2);
  ctx.fillStyle = normHex(color);
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "#ffffff";
  ctx.stroke();
  return ctx.getImageData(0, 0, c.width, c.height);
}

/** Image ids: "vli-<icon>-<rrggbb>" (badge) and "vld-<rrggbb>" (dot). */
export const badgeImageId = (icon: string, color: string) => `vli-${icon}-${normHex(color).slice(1)}`;
export const dotImageId = (color: string) => `vld-${normHex(color).slice(1)}`;

export function imageForId(id: string): ImageData | null {
  if (id.startsWith("vld-")) return dotImage(`#${id.slice(4)}`);
  const m = /^vli-([a-z0-9-]+)-([0-9a-f]{6})$/.exec(id);
  return m ? badgeImage(m[1], `#${m[2]}`) : null;
}

export const LAYER_IMAGE_PIXEL_RATIO = RATIO;

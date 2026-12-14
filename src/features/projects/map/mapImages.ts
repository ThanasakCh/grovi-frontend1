import type maplibregl from "maplibre-gl";
import { POINT_TYPE_STYLE } from "../format";
import type { PointType } from "../types";
import { imageForId } from "./layerIcons";
import { addCanvasImage, CANVAS_FONT } from "./canvasFont";

// All map symbols are drawn on canvas on demand (styleimagemissing), so no glyph server is needed
// and Thai text renders in Prompt (redrawn once Prompt has downloaded, see canvasFont.ts).

const RATIO = 2;
const FONT = CANVAS_FONT;

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = Math.ceil(w * RATIO);
  c.height = Math.ceil(h * RATIO);
  const ctx = c.getContext("2d")!;
  ctx.scale(RATIO, RATIO);
  return { c, ctx };
}

function toImage(c: HTMLCanvasElement) {
  const ctx = c.getContext("2d")!;
  return ctx.getImageData(0, 0, c.width, c.height);
}

function pointIcon(type: PointType, selected: boolean) {
  const s = POINT_TYPE_STYLE[type] ?? POINT_TYPE_STYLE.other;
  const size = selected ? 40 : 30;
  const { c, ctx } = canvas(size, size);
  const r = size / 2 - 2;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, r, 0, Math.PI * 2);
  ctx.fillStyle = s.color;
  ctx.fill();
  ctx.lineWidth = selected ? 4 : 2.5;
  ctx.strokeStyle = selected ? "#facc15" : "#ffffff";
  ctx.stroke();
  ctx.fillStyle = s.text;
  ctx.font = `700 ${selected ? 18 : 14}px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(s.glyph, size / 2, size / 2 + 1);
  return toImage(c);
}

/** A point still waiting in the offline queue: faded fill, dashed amber ring. */
function queuedIcon(type: PointType) {
  const s = POINT_TYPE_STYLE[type] ?? POINT_TYPE_STYLE.other;
  const size = 34;
  const { c, ctx } = canvas(size, size);
  ctx.beginPath();
  if (type === "report") {
    // A queued report keeps the report's triangle (shape, not only colour, tells the two jobs apart).
    ctx.moveTo(size / 2, 7);
    ctx.lineTo(size - 7, size - 8);
    ctx.lineTo(7, size - 8);
    ctx.closePath();
  } else ctx.arc(size / 2, size / 2, size / 2 - 6, 0, Math.PI * 2);
  ctx.globalAlpha = 0.6;
  ctx.fillStyle = s.color;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.setLineDash([4, 3]);
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#f59e0b";
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2 - 2.5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = "#ffffff";
  ctx.font = `700 13px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(s.glyph, size / 2, type === "report" ? 21 : size / 2 + 1);
  return toImage(c);
}

function clusterIcon(count: number) {
  const text = count >= 1000 ? `${Math.round(count / 100) / 10}k` : String(count);
  const size = count < 10 ? 34 : count < 100 ? 40 : 48;
  const { c, ctx } = canvas(size, size);
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2 - 1, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(4,120,87,0.35)";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2 - 6, 0, Math.PI * 2);
  ctx.fillStyle = "#047857";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#ffffff";
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  ctx.font = `700 13px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, size / 2, size / 2 + 1);
  return toImage(c);
}

/** Dark pill with white text, legible on satellite imagery. */
function textPill(text: string, opts: { bg?: string; fg?: string; size?: number } = {}) {
  const fontSize = opts.size ?? 12;
  const probe = document.createElement("canvas").getContext("2d")!;
  probe.font = `700 ${fontSize}px ${FONT}`;
  const w = Math.ceil(probe.measureText(text).width) + 12;
  const h = fontSize + 9;
  const { c, ctx } = canvas(w, h);
  ctx.fillStyle = opts.bg ?? "rgba(15,23,42,0.85)";
  const r = h / 2;
  ctx.beginPath();
  ctx.moveTo(r, 0);
  ctx.lineTo(w - r, 0);
  ctx.arc(w - r, r, r, -Math.PI / 2, Math.PI / 2);
  ctx.lineTo(r, h);
  ctx.arc(r, r, r, Math.PI / 2, (Math.PI * 3) / 2);
  ctx.fill();
  ctx.fillStyle = opts.fg ?? "#ffffff";
  ctx.font = `700 ${fontSize}px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, w / 2, h / 2 + 0.5);
  return toImage(c);
}

// ---------------------------------------------------------------- station marks (SPEC-A addendum 3)

const INK = "#0f172a";

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Whole-kilometre tag "16+000": dark, 1.5 px white border, radius 7, shadow; km white 14 bold, grey plus, metres 12.5. */
function stationTag(km: string, mm: string) {
  const probe = document.createElement("canvas").getContext("2d")!;
  const fKm = `700 14px ${FONT}`, fPlus = `700 15px ${FONT}`, fMm = `500 12.5px ${FONT}`;
  probe.font = fKm; const wKm = probe.measureText(km).width;
  probe.font = fPlus; const wPlus = probe.measureText("+").width + 3;
  probe.font = fMm; const wMm = probe.measureText(mm).width;
  const m = 3; // room for the shadow
  const bw = Math.ceil(wKm + wPlus + wMm + 14 + 3);
  const bh = 25;
  const { c, ctx } = canvas(bw + m * 2, bh + m * 2);
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.45)";
  ctx.shadowBlur = 3;
  ctx.shadowOffsetY = 1;
  roundRect(ctx, m + 0.75, m + 0.75, bw - 1.5, bh - 1.5, 7);
  ctx.fillStyle = INK;
  ctx.fill();
  ctx.restore();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "#ffffff";
  roundRect(ctx, m + 0.75, m + 0.75, bw - 1.5, bh - 1.5, 7);
  ctx.stroke();
  const base = m + bh / 2 + 5; // common baseline
  let x = m + 1.5 + 7;
  ctx.textBaseline = "alphabetic";
  ctx.font = fKm; ctx.fillStyle = "#ffffff"; ctx.fillText(km, x, base); x += wKm + 1.5;
  ctx.font = fPlus; ctx.fillStyle = "#94a3b8"; ctx.fillText("+", x, base); x += wPlus - 1.5;
  ctx.font = fMm; ctx.fillStyle = "#e2e8f0"; ctx.fillText(mm, x, base);
  return toImage(c);
}

/** Small station tag ("+100", or a station layer's label): rgba(15,23,42,.86), radius 5, white 11.5 semibold. */
function stationSmallTag(text: string) {
  const probe = document.createElement("canvas").getContext("2d")!;
  const font = `600 11.5px ${FONT}`;
  probe.font = font;
  const w = Math.ceil(probe.measureText(text).width) + 10;
  const h = 17;
  const { c, ctx } = canvas(w, h);
  roundRect(ctx, 0, 0, w, h, 5);
  ctx.fillStyle = "rgba(15,23,42,0.86)";
  ctx.fill();
  ctx.font = font;
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, w / 2, h / 2 + 0.5);
  return toImage(c);
}

/** Tick across the line: dark bar with a 1.5 px white casing, round ends. 3: 20×3, 2: 14×2, 1: 10×2. */
function stationTick(cls: number) {
  const [len, th] = cls === 3 ? [20, 3] : cls === 2 ? [14, 2] : [10, 2];
  const cas = 1.5;
  const w = len + cas * 2, h = th + cas * 2;
  const { c, ctx } = canvas(w, h);
  roundRect(ctx, 0, 0, w, h, h / 2);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  roundRect(ctx, cas, cas, len, th, th / 2);
  ctx.fillStyle = INK;
  ctx.fill();
  return toImage(c);
}

/** A station layer's point: small dark dot with a white ring. */
function stationDot() {
  const size = 12;
  const { c, ctx } = canvas(size, size);
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 3.5, 0, Math.PI * 2);
  ctx.fillStyle = INK;
  ctx.fill();
  ctx.lineWidth = 1.75;
  ctx.strokeStyle = "#ffffff";
  ctx.stroke();
  return toImage(c);
}

/** Invisible box with a marker's footprint: claims collision space so station tags give way to markers. */
function shield(size: number) {
  const { c } = canvas(size, size);
  return toImage(c);
}

function gpsDot() {
  const size = 22;
  const { c, ctx } = canvas(size, size);
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 8, 0, Math.PI * 2);
  ctx.fillStyle = "#2563eb";
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#fff";
  ctx.stroke();
  return toImage(c);
}

export function installImageFactory(map: maplibregl.Map) {
  map.on("styleimagemissing", (e: { id: string }) => {
    const id = e.id;
    if (map.hasImage(id)) return;
    addCanvasImage(map, id, () => drawImage(id), RATIO);
  });
}

function drawImage(id: string): ImageData | null {
  let img: ImageData | null = null;
  if (id.startsWith("pt-")) {
    const [, type, sel] = id.split("-");
    img = pointIcon(type as PointType, sel === "sel");
  } else if (id.startsWith("q-")) img = queuedIcon(id.slice(2) as PointType);
  else if (id.startsWith("qlb-")) img = textPill(id.slice(4), { bg: "rgba(245,158,11,0.95)", fg: "#1c1917", size: 12 });
  else if (id.startsWith("cl-")) img = clusterIcon(Number(id.slice(3)) || 0);
  else if (id.startsWith("km-")) img = textPill(id.slice(3), { bg: "rgba(255,255,255,0.92)", fg: "#0f172a", size: 11 });
  else if (id.startsWith("vlb-")) {
    const text = id.slice(4);
    if (text.trim()) img = textPill(text.length > 40 ? `${text.slice(0, 39)}…` : text, { bg: "rgba(255,255,255,0.9)", fg: "#0f172a", size: 11 });
  } else if (id.startsWith("lb-")) img = textPill(id.slice(3), { size: 12 });
  else if (id === "gps-dot") img = gpsDot();
  else if (id.startsWith("stk-")) {
    const [km, mm] = id.slice(4).split("+");
    img = stationTag(km ?? "", mm ?? "");
  } else if (id.startsWith("sts-")) {
    const text = id.slice(4);
    if (text.trim()) img = stationSmallTag(text.length > 40 ? `${text.slice(0, 39)}…` : text);
  } else if (id.startsWith("stt-")) img = stationTick(Number(id.slice(4)));
  else if (id === "st-dot") img = stationDot();
  else if (id.startsWith("shield-")) img = shield(Number(id.slice(7)) || 24);
  else if (id.startsWith("vli-") || id.startsWith("vld-")) img = imageForId(id);
  return img;
}

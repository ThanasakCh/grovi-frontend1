import type maplibregl from "maplibre-gl";
import { POINT_TYPE_STYLE } from "../format";
import type { PointType } from "../types";
import { imageForId } from "./layerIcons";

// All map symbols are drawn on canvas on demand (styleimagemissing), so no glyph server is needed
// and Thai text renders with the device fonts.

const RATIO = 2;
const FONT = '"Sarabun", "Noto Sans Thai", system-ui, sans-serif';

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
  ctx.arc(size / 2, size / 2, size / 2 - 6, 0, Math.PI * 2);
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
  ctx.fillText(s.glyph, size / 2, size / 2 + 1);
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
    else if (id.startsWith("vli-") || id.startsWith("vld-")) img = imageForId(id);
    if (img) map.addImage(id, img, { pixelRatio: RATIO });
  });
}

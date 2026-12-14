import type maplibregl from "maplibre-gl";

/**
 * Map labels (point codes, km tags, place names, review markers) are drawn on <canvas>. A canvas does not wait
 * for web fonts: text drawn before Prompt has downloaded comes out in the device font, and MapLibre keeps that
 * image for the rest of the visit. addCanvasImage() draws at once and, if Prompt was not ready, draws the image
 * again as soon as it is. Offline with no cached Prompt, the first drawing (device font) stays.
 */
export const CANVAS_FONT = '"Prompt", "Noto Sans Thai", system-ui, sans-serif';

/** Weights the map canvases use, and text that pulls in both the Thai and the Latin/digit files of Prompt. */
const WEIGHTS = [500, 600, 700];
const SAMPLE = "กม. ABC 0123456789+";
let loading: Promise<void> | null = null;

export function canvasFontReady(): boolean {
  if (typeof document === "undefined" || !document.fonts) return true;
  try {
    return WEIGHTS.every((w) => document.fonts.check(`${w} 12px Prompt`, SAMPLE));
  } catch {
    return true;
  }
}

function whenCanvasFontReady(): Promise<void> {
  if (!loading) {
    loading = Promise.all(WEIGHTS.map((w) => document.fonts.load(`${w} 12px Prompt`, SAMPLE))).then(
      () => undefined,
      () => undefined,
    );
  }
  return loading;
}

/** map.addImage for a canvas-drawn image; redrawn once with Prompt if Prompt was still downloading. */
export function addCanvasImage(map: maplibregl.Map, id: string, draw: () => ImageData | null, pixelRatio: number) {
  const img = draw();
  if (!img) return;
  map.addImage(id, img, { pixelRatio });
  if (canvasFontReady()) return;
  void whenCanvasFontReady().then(() => {
    if (!canvasFontReady()) return;
    try {
      if (!map.hasImage(id)) return; // removed meanwhile (place names switched off, map closed)
      const again = draw();
      if (!again) return;
      map.removeImage(id);
      map.addImage(id, again, { pixelRatio });
    } catch {
      // map already removed
    }
  });
}

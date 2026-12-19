// Keep a map popup inside the map (v2 fix 2026-12-19): how far to pan the map so the popup's box sits inside the
// map's box with a margin. Boxes are client rectangles; `pad` keeps the popup clear of cards over the map.

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
export interface Pad {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** [dx, dy] to pass to map.panBy (moving the map content by -dx, -dy): 0 when the popup already fits. */
export function popupPan(popup: Box, map: Box, pad: Pad): [number, number] {
  const inner = { left: map.left + pad.left, top: map.top + pad.top, right: map.right - pad.right, bottom: map.bottom - pad.bottom };
  const axis = (lo: number, hi: number, a: number, b: number) => {
    if (hi - lo > b - a) return lo - a; // larger than the space: line up its start (the header and close button)
    if (lo < a) return lo - a;
    if (hi > b) return hi - b;
    return 0;
  };
  return [Math.round(axis(popup.left, popup.right, inner.left, inner.right)), Math.round(axis(popup.top, popup.bottom, inner.top, inner.bottom))];
}

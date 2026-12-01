import type { Map } from "maplibre-gl";

export function syncInitialMapSize(map: Map): () => void {
  const container = map.getContainer();
  const canvas = map.getCanvas();
  const observer = new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = container;
    if (width === 0 || height === 0) return;

    // MapLibre skips its first observation. Layout can settle between construction and that callback.
    observer.disconnect();
    if (canvas.clientWidth !== width || canvas.clientHeight !== height) map.resize();
  });
  observer.observe(container);
  return () => observer.disconnect();
}

import maplibregl from "maplibre-gl";

/** MapLibre's own width below which the attribution turns compact. */
const NARROW_PX = 640;
const SHOW = "maplibregl-compact-show";
const COMPACT = "maplibregl-compact";

type Internals = { _container?: HTMLElement; _updateCompact?: () => void };

/**
 * The compact attribution, but collapsed to its "i" button on narrow screens (phones) instead of opening
 * expanded until the first drag: with several data credits it covered four or five lines of the map.
 * The button still opens and closes it; every credit stays in it. Wide screens are unchanged.
 */
export class CollapsedAttribution extends maplibregl.AttributionControl {
  private onResize?: () => void;

  onAdd(map: maplibregl.Map): HTMLElement {
    const el = super.onAdd(map);
    const self = this as unknown as Internals;
    const narrow = () => map.getCanvasContainer().offsetWidth <= NARROW_PX;
    // MapLibre shows the credits expanded at the moment the control first becomes compact (on add, when
    // credits first arrive, or when the screen gets narrow). Undo exactly that moment on narrow screens.
    let wasCompact = el.classList.contains(COMPACT);
    if (wasCompact && narrow()) el.classList.remove(SHOW);
    const collapseIfJustCompact = () => {
      const isCompact = el.classList.contains(COMPACT);
      if (isCompact && !wasCompact && narrow()) el.classList.remove(SHOW);
      wasCompact = isCompact;
    };
    const original = self._updateCompact;
    if (typeof original === "function") {
      // Called by MapLibre itself whenever the credits change.
      self._updateCompact = () => {
        original();
        collapseIfJustCompact();
      };
    }
    // The resize listener MapLibre registered holds the original function: follow it with our own.
    this.onResize = collapseIfJustCompact;
    map.on("resize", this.onResize);
    return el;
  }

  onRemove(): void {
    const map = (this as unknown as { _map?: maplibregl.Map })._map;
    if (map && this.onResize) map.off("resize", this.onResize);
    super.onRemove();
  }
}

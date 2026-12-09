import maplibregl from "maplibre-gl";

const SHOW = "maplibregl-compact-show";
const COMPACT = "maplibregl-compact";

type Internals = { _container?: HTMLElement; _updateCompact?: () => void };

/**
 * The compact attribution, but collapsed to its "i" button on every screen size instead of opening
 * expanded: with several data credits it covered a line or two of a wide map and four or five lines on a
 * phone. Collapsed it reads "MapLibre" beside the button (projects.css). The button still opens and closes
 * it; every credit the data licences ask for stays in it.
 */
export class CollapsedAttribution extends maplibregl.AttributionControl {
  private onResize?: () => void;

  onAdd(map: maplibregl.Map): HTMLElement {
    const el = super.onAdd(map);
    const self = this as unknown as Internals;
    // Every width since 9 Dec 2026 (the owner: the open list was too long on a desktop map too).
    const narrow = () => true;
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

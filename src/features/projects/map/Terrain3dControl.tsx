import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type maplibregl from "maplibre-gl";
import { Settings2, X } from "lucide-react";
import { btn, cx, useMediaQuery } from "../components/ui";
import { useT } from "../strings";
import { Keep } from "../components/ThaiKeep";
import { EXAGGERATIONS } from "./terrain";
import { surfaceCompatible } from "./demFallback";
import type { HeightSource, Terrain3d } from "./useTerrain3d";

/** An empty MapLibre control: React renders into it, so the 3D button sits in the right-hand control column. */
class PortalControl implements maplibregl.IControl {
  el = document.createElement("div");
  onAdd() {
    this.el.className = "maplibregl-ctrl pw-3d";
    return this.el;
  }
  onRemove() {
    this.el.remove();
  }
}

/**
 * The 3D view button (below zoom and "my location"), its options (only while 3D is on) and a compass.
 * Order top→bottom: [3D | options] then the compass, so nothing appears above the 3D button and it never
 * moves under the thumb between the tap that turns 3D on and the tap that turns it off.
 */
export default function Terrain3dControl({
  map, ready, terrain, optionsOpen, setOptionsOpen, extraOptions,
}: {
  map: maplibregl.Map | null;
  ready: boolean;
  terrain: Terrain3d;
  optionsOpen: boolean;
  setOptionsOpen: (open: boolean) => void;
  /** More 3D options, shown below hill shading (the detailed map's switches). */
  extraOptions?: ReactNode;
}) {
  const { t } = useT();
  const [el, setEl] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!map || !ready) return;
    const c = new PortalControl();
    map.addControl(c, "top-right");
    setEl(c.el);
    return () => {
      setEl(null);
      try {
        map.removeControl(c);
      } catch {
        // map already removed
      }
    };
  }, [map, ready]);

  const { status } = terrain;
  const active = status === "on" || status === "loading";
  const pressed = active || status === "suspended";
  const paused = terrain.suspended; // placing a point: paused whether 3D was on or not

  // Compass: follow the bearing through a ref, without re-rendering the map tab on every rotation frame.
  const needle = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (!map || !active) return;
    const turn = () => {
      if (needle.current) needle.current.style.transform = `rotate(${-map.getBearing()}deg)`;
    };
    turn();
    map.on("rotate", turn);
    return () => {
      map.off("rotate", turn);
    };
  }, [map, active]);
  useEffect(() => {
    if (!active) setOptionsOpen(false);
  }, [active, setOptionsOpen]);

  const optionsButton = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  if (!el) return null;

  const label =
    paused ? t("terrain3dSuspended")
    : status === "error" ? t("terrain3dFailedLabel")
    : t("terrain3d");
  const title =
    paused ? t("terrain3dSuspended")
    : status === "error" ? t("terrain3dFailedLabel")
    : status === "loading" ? t("terrain3dLoading")
    : active ? t("terrain3dTurnOff") : t("terrain3dTurnOn");

  return createPortal(
    <>
      <div className="maplibregl-ctrl-group">
        <button
          type="button"
          className={cx("pw-3d-btn", status === "error" && "pw-3d-error")}
          aria-pressed={pressed}
          aria-busy={status === "loading" || undefined}
          aria-label={label}
          title={title}
          disabled={paused}
          onClick={terrain.toggle}
          data-testid="terrain-3d"
        >
          <span aria-hidden className="pw-3d-text">3D</span>
          {status === "loading" && <span aria-hidden className="pw-3d-spin" />}
          {status === "error" && <span aria-hidden className="pw-3d-badge">!</span>}
        </button>
        {active && (
          <button
            ref={optionsButton}
            type="button"
            className="pw-3d-btn"
            aria-label={t("terrain3dOptions")}
            title={t("terrain3dOptions")}
            aria-expanded={optionsOpen}
            aria-controls={optionsOpen ? panelId : undefined}
            onClick={() => setOptionsOpen(!optionsOpen)}
            data-testid="terrain-3d-options"
          >
            <Settings2 size={18} aria-hidden className="mx-auto" />
          </button>
        )}
      </div>
      {active && (
        <div className="maplibregl-ctrl-group pw-3d-compass-group">
          <button
            type="button"
            className="pw-3d-btn"
            aria-label={t("terrain3dNorth")}
            title={t("terrain3dNorth")}
            onClick={terrain.resetNorth}
            data-testid="terrain-3d-compass"
          >
            <svg ref={needle} viewBox="0 0 24 24" width="22" height="22" aria-hidden className="mx-auto">
              <path d="M12 2.5 16 12H8z" fill="#dc2626" />
              <path d="M12 21.5 8 12h8z" fill="#64748b" />
              <circle cx="12" cy="12" r="1.6" fill="#fff" />
            </svg>
          </button>
        </div>
      )}
      {optionsOpen && active && (
        <OptionsPanel
          id={panelId}
          map={map}
          terrain={terrain}
          extra={extraOptions}
          onClose={(focusButton) => {
            setOptionsOpen(false);
            if (focusButton) optionsButton.current?.focus();
          }}
        />
      )}
    </>,
    el,
  );
}

function OptionsPanel({
  id, map, terrain, extra, onClose,
}: { id: string; map: maplibregl.Map | null; terrain: Terrain3d; extra?: ReactNode; onClose: (focusButton: boolean) => void }) {
  const { t } = useT();
  const ref = useRef<HTMLElement>(null);
  // Height: what is left of the map below the panel's top, clear of the map credit and scale bar at the bottom
  // (on a phone the panel otherwise ran under the bottom navigation once the height choice was added).
  const [maxHeight, setMaxHeight] = useState<number | undefined>(undefined);
  useEffect(() => {
    const el = ref.current;
    if (!el || !map) return;
    const measure = () => {
      const box = map.getContainer().getBoundingClientRect();
      setMaxHeight(Math.max(220, Math.round(box.bottom - el.getBoundingClientRect().top - 52)));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [map]);
  const touch = useMediaQuery("(pointer: coarse)");
  const group = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    (ref.current?.querySelector<HTMLElement>("input:checked") ?? ref.current?.querySelector<HTMLElement>("button"))?.focus();
    // A non-modal popover: a tap anywhere else (the map, another map button) closes it.
    const outside = (e: PointerEvent) => {
      const target = e.target as Node;
      if (ref.current?.contains(target)) return;
      if ((target as HTMLElement).closest?.("[data-testid='terrain-3d-options']")) return;
      closeRef.current(false);
    };
    // Escape closes it wherever focus is: Safari does not move focus to buttons or radios on click, so a
    // handler on the panel alone would miss the key after the user tapped a choice.
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      closeRef.current(true);
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
    };
  }, []);

  const source =
    terrain.origin === null ? t("terrainSourceLoading")
    : terrain.origin === "archive" && terrain.surfaceLive && terrain.surface ? t("terrainSourceArchive", { name: terrain.surface.name })
    : terrain.origin === "archive" && terrain.terrain ? t("terrainSourceArchive", { name: terrain.terrain.name })
    : terrain.terrain && terrain.outside ? t("terrainSourceOutside")
    : terrain.terrain ? t("terrainSourceFallback")
    : t("terrainSourceGlobal");

  return (
    <section
      ref={ref}
      id={id}
      role="dialog"
      aria-labelledby={`${id}-title`}
      className="pw-3d-panel absolute top-0 w-72 max-h-[calc(100dvh-14rem)] overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white p-3 text-left shadow-xl"
      style={maxHeight ? { maxHeight } : undefined}
      data-testid="terrain-3d-panel"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id={`${id}-title`} className="font-bold text-slate-900 text-base">{t("terrain3d")}</h2>
        <button type="button" className={btn.icon} aria-label={t("close")} onClick={() => onClose(true)}>
          <X size={18} />
        </button>
      </div>
      <HeightSourceChoice terrain={terrain} />
      <fieldset className="mt-1">
        <legend className="text-sm font-semibold text-slate-800">{t("terrainExaggeration")}</legend>
        <div className="mt-1.5 grid grid-cols-4 gap-1 rounded-xl bg-slate-100 p-1">
          {EXAGGERATIONS.map((v) => (
            <label
              key={v}
              className={cx(
                "flex min-h-11 cursor-pointer items-center justify-center rounded-lg text-sm font-semibold tabular-nums focus-within:ring-2 focus-within:ring-emerald-500",
                terrain.prefs.exaggeration === v ? "bg-white text-emerald-800 shadow" : "text-slate-700 hover:bg-slate-200",
              )}
            >
              <input
                type="radio"
                className="sr-only"
                name={group}
                checked={terrain.prefs.exaggeration === v}
                onChange={() => terrain.setExaggeration(v)}
                aria-label={v === 1 ? t("terrainExaggerationReal") : `×${v}`}
              />
              ×{v}
            </label>
          ))}
        </div>
        <p className="mt-1 text-xs text-slate-600"><Keep text={t("terrainExaggerationHint")} /></p>
      </fieldset>
      <button
        type="button"
        role="switch"
        aria-checked={terrain.prefs.shading}
        onClick={() => terrain.setShading(!terrain.prefs.shading)}
        className="mt-3 flex min-h-11 w-full items-center justify-between gap-3 rounded-xl bg-slate-100 px-3 text-left text-sm font-semibold text-slate-800 hover:bg-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
      >
        <span>
          {t("terrainShading")}
          <span className="block text-xs font-normal text-slate-600"><Keep text={t("terrainShadingHint")} /></span>
        </span>
        <span aria-hidden className={cx("inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5", terrain.prefs.shading ? "bg-emerald-700" : "bg-slate-500")}>
          <span className={cx("h-5 w-5 rounded-full bg-white shadow transition-transform", terrain.prefs.shading && "translate-x-5")} />
        </span>
      </button>
      {extra}
      <p className="mt-3 text-xs leading-relaxed text-slate-600"><Keep text={touch ? t("terrainGestureTouch") : t("terrainGestureMouse")} /></p>
      <p className="mt-1 text-xs leading-relaxed text-slate-600" data-testid="terrain-source">{source}</p>
    </section>
  );
}

/**
 * Terrain or surface model (DSM), shown only when the template has both and the project's terrain is usable. The
 * names are the ones the admin gave (exactly), each with one short hint line. The terrain is selected each time
 * the map opens.
 */
function HeightSourceChoice({ terrain }: { terrain: Terrain3d }) {
  const { t } = useT();
  const group = useId();
  const base = terrain.terrain;
  const surface = terrain.surface;
  // Archive failed (global service, not merely outside its area): the surface cannot work without it.
  if (!base || !surface || (terrain.origin === "global" && !terrain.outside)) return null;
  const usable = surfaceCompatible(base, surface);
  const options: { value: HeightSource; name: string; hint: string; disabled: boolean }[] = [
    { value: "terrain", name: base.name, hint: t("hsTerrainHint"), disabled: false },
    { value: "surface", name: surface.name, hint: usable ? t("hsSurfaceHint") : t("hsSurfaceMismatch"), disabled: !usable },
  ];
  return (
    <fieldset className="mt-1 mb-3" data-testid="height-source">
      <legend className="text-sm font-semibold text-slate-800">{t("hsTitle")}</legend>
      <div className="mt-1.5 space-y-1 rounded-xl bg-slate-100 p-1">
        {options.map((o) => {
          const checked = terrain.heightSource === o.value;
          return (
            <label
              key={o.value}
              className={cx(
                // Keyboard focus only: after a tap the ring would sit on whichever row was touched and read as the selection.
                "flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-left has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-emerald-500",
                o.disabled ? "cursor-not-allowed opacity-70" : "cursor-pointer",
                checked ? "bg-white shadow" : !o.disabled && "hover:bg-slate-200",
              )}
              data-testid={`height-source-${o.value}`}
            >
              <input
                type="radio"
                className="sr-only"
                name={group}
                value={o.value}
                checked={checked}
                disabled={o.disabled}
                onChange={() => terrain.setHeightSource(o.value)}
              />
              <span
                aria-hidden
                className={cx(
                  "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2",
                  checked ? "border-emerald-700" : "border-slate-400",
                )}
              >
                {checked && <span className="h-2.5 w-2.5 rounded-full bg-emerald-700" />}
              </span>
              <span className="min-w-0">
                <span className={cx("block text-sm font-semibold break-words", checked ? "text-emerald-900" : "text-slate-800")} data-testid="height-source-name">
                  {o.name}
                </span>
                <span className="block text-xs text-slate-600"><Keep text={o.hint} /></span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

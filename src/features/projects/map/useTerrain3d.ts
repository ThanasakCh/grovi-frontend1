import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type maplibregl from "maplibre-gl";
import type { RasterDEMSourceSpecification } from "maplibre-gl";
import type { Terrain } from "../types";
import { ensureSurfaceProtocol, onSurfaceTileError, openDemArchive } from "./rasterSource";
import { surfaceCompatible, surfaceDemSpec, surfaceTilesUrl } from "./demFallback";
import { fetchTerrainAndDetail, type MapDetail } from "./mapDetail";
import { beginPending } from "../pending";
import { useT } from "../strings";
import { useFeedback } from "../components/ui";
import * as api from "../projectsApi";
import {
  DEM_SOURCE, GLOBAL_DEM, PITCH_3D, SHADE_LAYER, SHADE_SOURCE, addShadeLayer, archiveDemSpec, onTerrainChanged,
  prefersReducedMotion, readTerrainPrefs, saveTerrainPrefs, setGestures3d, type Exaggeration, type TerrainPrefs,
} from "./terrain";

/**
 * off: flat map (nothing terrain-related exists). loading: sources added, camera tilting, first tiles coming.
 * on: settled 3D view. suspended: flattened while a point is being placed, comes back afterwards.
 * error: no elevation could be loaded at all; the map is flat again and the button says so until tapped.
 */
export type Terrain3dStatus = "off" | "loading" | "on" | "suspended" | "error";
export type DemOrigin = "archive" | "global";
export type Terrain3dNotice = "fallback" | "failed";
/** Which height data the 3D view shows: the terrain (ground, the default every time the map opens) or the surface model (DSM). */
export type HeightSource = "terrain" | "surface";

export interface Terrain3d {
  status: Terrain3dStatus;
  origin: DemOrigin | null;
  /** The template's registered archive (null: none, so the global service is used; undefined: not known yet). */
  terrain: Terrain | null | undefined;
  /** The template's detailed-map archives, from the same answer (null: none; undefined: not known yet). */
  mapDetail: MapDetail | null | undefined;
  /** Ask the server again which detailed-map archives are registered (updates `mapDetail` only). */
  recheckMapDetail: () => void;
  prefs: TerrainPrefs;
  setExaggeration: (v: Exaggeration) => void;
  setShading: (v: boolean) => void;
  toggle: () => void;
  resetNorth: () => void;
  /** A point is being placed: the button is paused whether or not 3D was on. */
  suspended: boolean;
  /** The project has an archive but the view is outside it, so the global service is used here. */
  outside: boolean;
  /** The template's surface model (DSM: roofs, tree tops), offered in the 3D menu when the terrain is registered too. */
  surface: Terrain | null | undefined;
  /** The user's choice (not saved: the terrain is selected each time the map opens). */
  heightSource: HeightSource;
  /** The live elevation source is the surface over the terrain. */
  surfaceLive: boolean;
  setHeightSource: (v: HeightSource) => void;
}

const FAIL_AFTER_ERRORS = 3;
/** Degrees: the view centre must be this far inside the archive's bounds to use it again (no flip-flopping at the edge). */
const BOUNDS_HYSTERESIS = 0.05;

/** Is the view centre outside the archive (beyond it the archive has no tiles and the ground would be a flat 0 m)? */
function centreOutside(map: maplibregl.Map, t: Terrain, usingArchive: boolean): boolean {
  if (!t.bounds) return false;
  const [w, s, e, n] = t.bounds;
  const { lng, lat } = map.getCenter();
  const m = usingArchive ? 0 : Math.min(BOUNDS_HYSTERESIS, (e - w) / 10, (n - s) / 10);
  return lng < w + m || lng > e - m || lat < s + m || lat > n - m;
}
const IDLE_TIMEOUT_MS = 20_000;

type ArchiveHandle = { id: string; key: string; tiles: string; dispose: () => void };
type Destroyable = { destroy?: () => void } | undefined;
type MapTerrainInternals = {
  terrain?: {
    exaggeration?: unknown; options?: { exaggeration?: number }; tileManager?: { freeRtt?: () => void };
    _fbo?: Destroyable; _fboCoordsTexture?: Destroyable; _fboDepthTexture?: Destroyable; _emptyDepthTexture?: Destroyable; _emptyDemTexture?: Destroyable;
    _coordsTexture?: Destroyable;
  } | null;
};

/**
 * Turn terrain off and free what MapLibre 5.14 leaves behind: setTerrain(null) destroys the render-to-texture
 * pool but not the terrain object's own screen-sized framebuffer and textures, nor its 1024² coordinates
 * texture (measured: +1 framebuffer and +4 textures per off/on cycle). Internal fields, so every step is optional.
 */
function dropTerrain(map: maplibregl.Map) {
  const old = (map as unknown as MapTerrainInternals).terrain;
  map.setTerrain(null);
  if (!old) return;
  for (const o of [old._fbo, old._fboCoordsTexture, old._fboDepthTexture, old._emptyDepthTexture, old._emptyDemTexture, old._coordsTexture]) {
    try {
      o?.destroy?.();
    } catch {
      // already gone
    }
  }
}

/**
 * Change the exaggeration of live terrain. MapLibre 5.14's setTerrain(options) on active terrain builds a new
 * render-to-texture pool and never frees the old one (measured: +8 framebuffers and +15 textures per change);
 * setTerrain(null) + setTerrain(options) frees most of it but re-downloads every elevation tile (138 requests
 * in the same test) and still grows. Updating the live terrain object leaves the GPU objects and the tiles
 * untouched (0 growth, 0 requests). That object is MapLibre-internal, so the fallback is the supported pair.
 */
function updateExaggeration(map: maplibregl.Map, v: number) {
  const live = (map as unknown as MapTerrainInternals).terrain;
  if (live && typeof live.exaggeration === "number" && live.options && typeof live.tileManager?.freeRtt === "function") {
    live.exaggeration = v;
    live.options.exaggeration = v;
    live.tileManager.freeRtt();
  } else {
    map.setTerrain(null);
    map.setTerrain({ source: DEM_SOURCE, exaggeration: v });
  }
  map.triggerRepaint(); // neither path redraws on its own
}

/** Relief starts (almost) flat and grows to the chosen exaggeration when 3D is turned on, and sinks when turned off. */
const FLAT = 0.01;
const RISE_MS = 1400;
const SINK_MS = 650;
/** Do not hold the rise back longer than this for elevation tiles that are slow to arrive. */
const RISE_WAIT_MS = 2500;

/** One animation frame of the rise or sink: only the live terrain object can change every frame (see above). */
function setLiveExaggeration(map: maplibregl.Map, v: number): boolean {
  const live = (map as unknown as MapTerrainInternals).terrain;
  if (!live || typeof live.exaggeration !== "number" || !live.options) return false;
  live.exaggeration = v;
  live.options.exaggeration = v;
  map.triggerRepaint();
  return true;
}

const liveExaggeration = (map: maplibregl.Map): number | null => {
  const v = (map as unknown as MapTerrainInternals).terrain?.exaggeration;
  return typeof v === "number" ? v : null;
};

/**
 * Distance haze over the far part of the tilted view. Far ground is drawn from lower zoom levels (imagery of
 * another date, so another colour, and the last tiles to arrive); the haze fades it out instead of showing
 * the seam. MapLibre 5.14 applies its terrain fog only above pitch 60 (Sky.calculateFogBlendOpacity), and
 * this view stops at 60, so that one method is replaced on the style's sky object. Cosmetic: any failure is ignored.
 */
const HAZE = "#dfe8ee";
const HAZE_STRENGTH = 0.9;
function applyHaze(map: maplibregl.Map) {
  try {
    map.setSky({
      "sky-color": "#b9d3ea", "horizon-color": HAZE, "fog-color": HAZE,
      "fog-ground-blend": 0.35, "horizon-fog-blend": 0.6, "sky-horizon-blend": 0.8, "atmosphere-blend": 0,
    });
    const sky = (map as unknown as { style?: { sky?: { calculateFogBlendOpacity?: (pitch: number) => number } } }).style?.sky;
    // Fades in with the tilt (nothing when looking straight down), full from 45 degrees.
    if (sky && typeof sky.calculateFogBlendOpacity === "function") {
      sky.calculateFogBlendOpacity = (pitch: number) => Math.max(0, Math.min(1, (pitch - 15) / 30)) * HAZE_STRENGTH;
    }
  } catch {
    // no haze
  }
}

export function useTerrain3d({
  mapRef, ready, projectId, suspended, onNotice,
}: {
  mapRef: RefObject<maplibregl.Map | null>;
  ready: boolean;
  projectId: string;
  /** The add-point pick/GPS modes need a flat, north-up map so the crosshair is exact. */
  suspended: boolean;
  onNotice: (n: Terrain3dNotice) => void;
}): Terrain3d {
  const [status, setStatusState] = useState<Terrain3dStatus>("off");
  const [origin, setOrigin] = useState<DemOrigin | null>(null);
  const [terrain, setTerrain] = useState<Terrain | null | undefined>(undefined);
  const [prefs, setPrefs] = useState<TerrainPrefs>(readTerrainPrefs);
  const [outside, setOutside] = useState(false);
  const [mapDetail, setMapDetail] = useState<MapDetail | null | undefined>(undefined);
  const [surface, setSurface] = useState<Terrain | null | undefined>(undefined);
  const [heightSource, setHeightSourceState] = useState<HeightSource>("terrain");
  const [surfaceLive, setSurfaceLive] = useState(false);

  const statusRef = useRef(status);
  const setStatus = (s: Terrain3dStatus) => {
    statusRef.current = s;
    setStatusState(s);
  };
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const noticeRef = useRef(onNotice);
  noticeRef.current = onNotice;
  const wanted = useRef(false);
  const gen = useRef(0);
  const saved = useRef<{ pitch: number; bearing: number } | null>(null);
  const terrainPromise = useRef<Promise<Terrain | null> | null>(null);
  const archive = useRef<ArchiveHandle | null>(null); // only while 3D is on (its URL refresh timer runs with it)
  const mounted = useRef(true);
  const archiveBroken = useRef(false);
  const terrainRef = useRef<Terrain | null | undefined>(undefined);
  const outsideRef = useRef(false);
  const live = useRef<{ origin: DemOrigin; spec: RasterDEMSourceSpecification; errors: number; loaded: number; surface: boolean } | null>(null);
  // Surface model: the registered one, whether the user picked it, its open archive (only while it is live) and
  // whether it failed (then the terrain is used until an admin's change or the user picks it again).
  const surfaceRef = useRef<Terrain | null | undefined>(undefined);
  const wantSurface = useRef(false);
  const surfaceArchive = useRef<ArchiveHandle | null>(null);
  const surfaceBroken = useRef(false);
  const partialTold = useRef(false);
  const tween = useRef<{ cancel: () => void } | null>(null); // the relief rising or sinking
  const riseWait = useRef(false); // waiting for elevation tiles before the rise starts
  // The map tab's loading indicator: from the tap that turns 3D on until the 3D view has settled.
  const pendingEnd = useRef<(() => void) | null>(null);
  const { t } = useT();
  const tRef = useRef(t);
  tRef.current = t;
  const endPending = () => {
    pendingEnd.current?.();
    pendingEnd.current = null;
  };

  // ------------------------------------------------------------ which elevation source
  // Every /terrain request (first load, an admin's change, a re-check after a refused archive) is numbered
  // when sent; an answer is used for the detailed-map archives only if no later-sent request has answered
  // already, so a slow older answer never overwrites a newer one.
  const detailSent = useRef(0);
  const detailApplied = useRef(0);
  const applyDetail = (seq: number, md: MapDetail | null) => {
    if (seq < detailApplied.current) return;
    detailApplied.current = seq;
    setMapDetail(md);
  };
  // A /terrain request that failed (not a 404): 3D uses the global service and the detailed map is not offered
  // until a later request answers. The next 3D press asks again (without waiting for it); the user is told
  // once per run of failures, not on every retry.
  const { toast } = useFeedback();
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const lastFailed = useRef(false);
  const failTold = useRef(false);
  const retrying = useRef(false);
  const answered = (ok: boolean, err?: unknown) => {
    lastFailed.current = !ok;
    if (ok) {
      failTold.current = false;
      return;
    }
    if (failTold.current || !mounted.current) return;
    failTold.current = true;
    const e = api.toApiError(err);
    const reason = e.badBody || e.stalled ? ` ${api.errorText(e, tRef.current)}` : "";
    toastRef.current(`${tRef.current("terrainProjectFailed")}${reason}`, "error");
  };
  /** A new answer: forget a picked surface that is gone or can no longer stand in for the terrain. */
  const applySurface = (t: Terrain | null, s: Terrain | null) => {
    surfaceRef.current = s;
    setSurface(s);
    if (wantSurface.current && !surfaceCompatible(t, s)) {
      wantSurface.current = false;
      setHeightSourceState("terrain");
    }
  };
  const fetchTerrain = useCallback(() => {
    // An old backend without the endpoint (404) means "no archives": silent. Any other failure means "use the
    // global service for now" (see `answered`). The same answer says which detailed-map archives exist.
    const seq = ++detailSent.current;
    const both = fetchTerrainAndDetail(projectId).then(
      (r) => {
        answered(true);
        return r;
      },
      (err) => {
        if (api.toApiError(err).status === 404) {
          answered(true);
          return { terrain: null, surface: null, mapDetail: null };
        }
        answered(false, err);
        // Keep what an earlier answer said (an admin's change that could not be read is not "removed").
        return { terrain: terrainRef.current ?? null, surface: surfaceRef.current ?? null, mapDetail: detailApplied.current > 0 ? undefined : null };
      },
    );
    const p = both.then((r) => r.terrain);
    terrainPromise.current = p;
    both.then((r) => {
      if (terrainPromise.current !== p) return;
      terrainRef.current = r.terrain;
      setTerrain(r.terrain);
      applySurface(r.terrain, r.surface);
      if (r.mapDetail !== undefined) applyDetail(seq, r.mapDetail);
    });
    return p;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  /**
   * The last /terrain request failed and 3D is being turned on: the global service is used at once and the
   * request is made again in the background; if it answers with the project's archive while 3D is still on
   * the global service, the view swaps to the archive (camera kept).
   */
  const retryTerrain = () => {
    if (retrying.current) return;
    retrying.current = true;
    fetchTerrain().then((t) => {
      retrying.current = false;
      const map = mapRef.current;
      if (!t || lastFailed.current || !map || !mounted.current) return;
      if (wanted.current && live.current?.origin === "global" && (statusRef.current === "on" || statusRef.current === "loading")) {
        enableRef.current({ pitch: map.getPitch(), bearing: map.getBearing() });
      }
    });
  };

  /**
   * Ask again only which detailed-map archives are registered (the terrain in use is left as it is). For an
   * archive that was refused: an admin on another device may have replaced or removed it.
   */
  const projectRef = useRef(projectId);
  projectRef.current = projectId;
  const recheckMapDetail = useCallback(() => {
    const pid = projectId;
    const seq = ++detailSent.current;
    fetchTerrainAndDetail(pid).then(
      (r) => {
        if (!mounted.current || projectRef.current !== pid) return;
        applyDetail(seq, r.mapDetail);
        if (lastFailed.current) {
          // The server answers again after a failed /terrain: the next 3D press uses this answer.
          answered(true);
          terrainPromise.current = Promise.resolve(r.terrain);
          terrainRef.current = r.terrain;
          setTerrain(r.terrain);
          applySurface(r.terrain, r.surface);
        }
      },
      () => undefined, // unchanged and not told again: the archive's own failure handling applies
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  /** Which source to show; an archive that is not the live one yet is opened but not installed (see install). */
  const resolveSpec = useCallback(async (): Promise<{ origin: DemOrigin; spec: RasterDEMSourceSpecification; handle: ArchiveHandle | null; surfaceHandle: ArchiveHandle | null }> => {
    let t: Terrain | null;
    if (lastFailed.current) {
      retryTerrain();
      t = terrainRef.current ?? null; // what an earlier answer said, if any
    } else t = await (terrainPromise.current ?? fetchTerrain());
    const map = mapRef.current;
    // Strict bounds unless the global service is in use because the view left the archive (then: hysteresis).
    const out = Boolean(t && map && centreOutside(map, t, !outsideRef.current));
    outsideRef.current = out && !archiveBroken.current;
    setOutside(outsideRef.current);
    if (t && !archiveBroken.current && !out) {
      try {
        let handle = archive.current?.id === t.id ? archive.current : null;
        if (!handle) {
          handle = { id: t.id, ...(await openDemArchive(projectId, t.id)) };
          // Unmounted while the archive was opening: nobody will ever dispose it otherwise.
          if (!mounted.current) {
            handle.dispose();
            throw new Error("unmounted");
          }
        }
        const s = surfaceRef.current;
        if (wantSurface.current && s && surfaceCompatible(t, s) && !surfaceBroken.current) {
          try {
            let sh = surfaceArchive.current?.id === s.id ? surfaceArchive.current : null;
            if (!sh) {
              sh = { id: s.id, ...(await openDemArchive(projectId, s.id)) };
              if (!mounted.current) {
                sh.dispose();
                throw new Error("unmounted");
              }
            }
            ensureSurfaceProtocol();
            return { origin: "archive", spec: surfaceDemSpec(t, s, surfaceTilesUrl(sh.key, handle.key)), handle, surfaceHandle: sh };
          } catch {
            if (!mounted.current) {
              if (handle !== archive.current) handle.dispose();
              return { origin: "global", spec: GLOBAL_DEM, handle: null, surfaceHandle: null };
            }
            // The surface cannot be opened (offline, removed meanwhile, no access): the terrain, and say so.
            surfaceBroken.current = true;
            wantSurface.current = false;
            setHeightSourceState("terrain");
            toastRef.current(tRef.current("hsSurfaceFailed", { name: s.name, base: t.name }), "info");
          }
        }
        return { origin: "archive", spec: archiveDemSpec(t, handle.tiles), handle, surfaceHandle: null };
      } catch {
        if (!mounted.current) return { origin: "global", spec: GLOBAL_DEM, handle: null, surfaceHandle: null };
        archiveBroken.current = true;
        noticeRef.current("fallback");
      }
    }
    return { origin: "global", spec: GLOBAL_DEM, handle: null, surfaceHandle: null };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchTerrain, projectId, mapRef]);

  // ------------------------------------------------------------ map plumbing
  /** Make `next` the live archive; the previous one is disposed only now, after the map stopped using it. */
  const install = (next: ArchiveHandle | null, nextSurface: ArchiveHandle | null = null) => {
    if (archive.current && archive.current !== next) archive.current.dispose();
    archive.current = next;
    if (surfaceArchive.current && surfaceArchive.current !== nextSurface) surfaceArchive.current.dispose();
    surfaceArchive.current = nextSurface;
  };

  /** Animate the exaggeration; `done(false)` when the live terrain object could not be driven (or is gone). */
  const startTween = (map: maplibregl.Map, from: number, to: number, ms: number, ease: (k: number) => number, done?: (ok: boolean) => void) => {
    tween.current?.cancel();
    let raf = 0;
    let t0: number | null = null;
    let stopped = false;
    const step = (now: number) => {
      if (stopped) return;
      if (t0 === null) t0 = now;
      const k = Math.min(1, (now - t0) / ms);
      if (!setLiveExaggeration(map, from + (to - from) * ease(k))) {
        stopped = true;
        tween.current = null;
        done?.(false);
        return;
      }
      if (k < 1) {
        raf = requestAnimationFrame(step);
      } else {
        tween.current = null;
        done?.(true);
      }
    };
    raf = requestAnimationFrame(step);
    tween.current = {
      cancel: () => {
        stopped = true;
        cancelAnimationFrame(raf);
        tween.current = null;
      },
    };
  };

  const removeAll = (map: maplibregl.Map) => {
    tween.current?.cancel();
    riseWait.current = false;
    if (map.getTerrain()) dropTerrain(map); // before its source goes, or rendering breaks
    if (map.getLayer(SHADE_LAYER)) map.removeLayer(SHADE_LAYER);
    if (map.getSource(SHADE_SOURCE)) map.removeSource(SHADE_SOURCE);
    if (map.getSource(DEM_SOURCE)) map.removeSource(DEM_SOURCE);
    live.current = null;
  };

  const syncShading = (map: maplibregl.Map) => {
    const spec = live.current?.spec;
    if (prefsRef.current.shading && spec) {
      if (!map.getSource(SHADE_SOURCE)) map.addSource(SHADE_SOURCE, spec);
      addShadeLayer(map);
    } else {
      if (map.getLayer(SHADE_LAYER)) map.removeLayer(SHADE_LAYER);
      if (map.getSource(SHADE_SOURCE)) map.removeSource(SHADE_SOURCE);
    }
  };

  const move = (map: maplibregl.Map, to: { pitch: number; bearing: number }, duration: number) => {
    if (prefersReducedMotion() || duration === 0) map.jumpTo(to);
    // freezeElevation: MapLibre otherwise leaves the camera height frozen at the value it had when the
    // ease started (often before any elevation tile arrived) until the next touch gesture, so the view
    // sits at the wrong height and screen positions are off. With it, the height is recomputed at the end.
    else map.easeTo({ ...to, duration, freezeElevation: true });
  };

  const enable = useCallback(async (restore?: { pitch: number; bearing: number }, rise = false) => {
    const g = ++gen.current;
    setStatus("loading");
    // Turned on (or back on after a point was placed) by the user: the page shows it is loading until
    // settled. A source swap while 3D is on keeps an already running unit (it ends when the new one settles).
    if (rise && !pendingEnd.current) pendingEnd.current = beginPending("map", { label: tRef.current("ldTerrain") });
    const { origin: o, spec, handle, surfaceHandle } = await resolveSpec();
    const map = mapRef.current;
    if (g !== gen.current || !map) {
      if (handle && handle !== archive.current) handle.dispose();
      if (surfaceHandle && surfaceHandle !== surfaceArchive.current) surfaceHandle.dispose();
      if (!map) endPending();
      return;
    }
    removeAll(map);
    live.current = { origin: o, spec, errors: 0, loaded: 0, surface: Boolean(surfaceHandle) };
    setOrigin(o);
    setSurfaceLive(Boolean(surfaceHandle));
    setGestures3d(map, true);
    map.addSource(DEM_SOURCE, spec);
    install(handle, surfaceHandle);
    syncShading(map);
    // Turned on by the user: the relief grows out of a flat map. A source swap keeps the relief as it is.
    const animate = rise && !prefersReducedMotion();
    map.setTerrain({ source: DEM_SOURCE, exaggeration: animate ? FLAT : prefsRef.current.exaggeration });
    applyHaze(map);
    // A source swap that keeps the tilt (terrain ↔ surface, archive ↔ global) does not ease at all: an ease with
    // freezeElevation recalculates the centre and zoom at its end from the NEW source, whose tiles have usually
    // not arrived yet, so the view jumped (measured: ~550 m and +0.3–0.5 zoom on phone/iPad profiles).
    const to = restore ?? { pitch: PITCH_3D, bearing: map.getBearing() };
    if (Math.abs(map.getPitch() - to.pitch) > 0.01 || Math.abs(map.getBearing() - to.bearing) > 0.01) move(map, to, 1000);
    if (animate) {
      // Grow as one piece: wait for the view's elevation tiles (not for long), then rise while the camera tilts.
      riseWait.current = true;
      const onDem = (e: maplibregl.MapSourceDataEvent) => {
        if (e.sourceId === DEM_SOURCE && map.isSourceLoaded(DEM_SOURCE)) start();
      };
      const start = () => {
        window.clearTimeout(cap);
        map.off("sourcedata", onDem);
        if (g !== gen.current || !riseWait.current) return; // turned off or replaced meanwhile
        riseWait.current = false;
        startTween(map, FLAT, prefsRef.current.exaggeration, RISE_MS, (k) => 1 - Math.pow(1 - k, 3), () => {
          // End on the supported path (also the way out when the live object could not be animated).
          if (g === gen.current && map.getTerrain()) updateExaggeration(map, prefsRef.current.exaggeration);
        });
      };
      const cap = window.setTimeout(start, RISE_WAIT_MS);
      map.on("sourcedata", onDem);
    }
    let settled = false;
    const settle = () => {
      if (settled) return;
      // Still rising: the map goes idle again when the rise ends (its last step repaints).
      if (g === gen.current && (riseWait.current || tween.current)) return;
      settled = true;
      window.clearTimeout(timer);
      map.off("idle", settle);
      if (g === gen.current) endPending();
      if (g === gen.current && statusRef.current === "loading") setStatus("on");
    };
    // Slow networks: stop the spinner after a while; tiles keep arriving on their own.
    const timer = window.setTimeout(settle, IDLE_TIMEOUT_MS);
    map.on("idle", settle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapRef, resolveSpec]);

  const enableRef = useRef(enable);
  enableRef.current = enable;

  const disable = useCallback((next: "off" | "suspended" | "error") => {
    const g = ++gen.current;
    setStatus(next);
    endPending(); // off, paused or failed: nothing is loading for the user any more
    const map = mapRef.current;
    if (!map) return;
    setGestures3d(map, false);
    tween.current?.cancel();
    riseWait.current = false;
    const finish = () => {
      window.clearTimeout(timer);
      map.off("moveend", finish);
      if (g !== gen.current) return;
      // A gesture can interrupt the ease: always end level and north-up.
      if (map.getPitch() !== 0 || map.getBearing() !== 0) map.jumpTo({ pitch: 0, bearing: 0 });
      removeAll(map);
      setSurfaceLive(false);
      install(null); // no presigned URL is kept (or refreshed) while the map is flat
      map.setMaxPitch(0);
    };
    let timer: number | undefined;
    if (map.getPitch() === 0 && map.getBearing() === 0) return finish();
    if (prefersReducedMotion()) {
      map.jumpTo({ pitch: 0, bearing: 0 });
      return finish();
    }
    // Level the camera first, then drop the relief: flattening a tilted view would make hills jump.
    map.easeTo({ pitch: 0, bearing: 0, duration: 700 });
    const from = liveExaggeration(map);
    if (from !== null) startTween(map, from, FLAT, SINK_MS, (k) => (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2));
    map.on("moveend", finish);
    timer = window.setTimeout(finish, 2000);
  }, [mapRef]);

  // Tile errors with nothing loaded: an archive that stopped working falls back to the global service;
  // if the global service fails too, give up cleanly (flat map + a message) instead of a broken 3D view.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const onError = (e: { sourceId?: string }) => {
      const l = live.current;
      if (!l || (e.sourceId !== DEM_SOURCE && e.sourceId !== SHADE_SOURCE)) return;
      // Turned off, being flattened for a point, or already switching: late errors must not bring 3D back.
      if (!wanted.current || (statusRef.current !== "on" && statusRef.current !== "loading")) return;
      l.errors += 1;
      if (l.errors < FAIL_AFTER_ERRORS || l.loaded > 0) return;
      live.current = null; // one decision per source
      if (l.origin === "archive") {
        archiveBroken.current = true;
        noticeRef.current("fallback");
        // Failed before the relief had risen: the replacement source rises instead.
        enable({ pitch: map.getPitch(), bearing: map.getBearing() }, riseWait.current || Boolean(tween.current));
      } else {
        wanted.current = false;
        disable("error");
        noticeRef.current("failed");
      }
    };
    const onData = (e: maplibregl.MapSourceDataEvent) => {
      if (live.current && e.sourceId === DEM_SOURCE && e.tile) live.current.loaded += 1;
    };
    // Leaving (or re-entering) the archive's area: swap to the global service and back, keeping the camera.
    const onMoveEnd = () => {
      const l = live.current;
      const t = terrainRef.current;
      if (!l || !t || archiveBroken.current || statusRef.current !== "on") return;
      const usingArchive = l.origin === "archive";
      if (!usingArchive && !outsideRef.current) return;
      if (centreOutside(map, t, usingArchive) === usingArchive) {
        enable({ pitch: map.getPitch(), bearing: map.getBearing() });
      }
    };
    map.on("error", onError);
    map.on("sourcedata", onData);
    map.on("moveend", onMoveEnd);
    return () => {
      map.off("error", onError);
      map.off("sourcedata", onData);
      map.off("moveend", onMoveEnd);
    };
  }, [ready, mapRef, enable, disable]);

  // ------------------------------------------------------------ lifecycle
  useEffect(() => {
    if (!ready) return;
    fetchTerrain(); // one small JSON request; the archive itself is only touched when 3D is turned on
    return onTerrainChanged(() => {
      // A rename changes no archive: the names update and the 3D view is left as it is.
      const before = `${terrainRef.current?.id}|${surfaceRef.current?.id}`;
      const wasBroken = archiveBroken.current || surfaceBroken.current;
      archiveBroken.current = false;
      surfaceBroken.current = false;
      fetchTerrain().then(() => {
        const map = mapRef.current;
        const same = before === `${terrainRef.current?.id}|${surfaceRef.current?.id}` && !wasBroken;
        if (!same && map && wanted.current && (statusRef.current === "on" || statusRef.current === "loading")) {
          enable({ pitch: map.getPitch(), bearing: map.getBearing() });
        }
      });
    });
  }, [ready, fetchTerrain, enable, mapRef]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      gen.current += 1;
      endPending();
      tween.current?.cancel();
      archive.current?.dispose();
      archive.current = null;
      surfaceArchive.current?.dispose();
      surfaceArchive.current = null;
    };
  }, []);

  // Some surface tiles could not be read (the terrain's were used there): say so once per choice of the surface.
  useEffect(
    () =>
      onSurfaceTileError((key) => {
        const sh = surfaceArchive.current;
        if (!mounted.current || !sh || sh.key !== key || !live.current?.surface || partialTold.current) return;
        partialTold.current = true;
        toastRef.current(tRef.current("hsSurfacePartial", { name: surfaceRef.current?.name ?? "" }), "info");
      }),
    [],
  );

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    if (suspended && wanted.current && statusRef.current !== "suspended") {
      saved.current = { pitch: map.getPitch(), bearing: map.getBearing() };
      disable("suspended");
    } else if (!suspended && wanted.current && statusRef.current === "suspended") {
      enable(saved.current ?? undefined, true);
    }
  }, [suspended, ready, mapRef, enable, disable]);

  // ------------------------------------------------------------ actions
  const toggle = useCallback(() => {
    if (!ready || suspended) return;
    if (wanted.current) {
      wanted.current = false;
      disable("off");
    } else {
      wanted.current = true;
      enable(undefined, true);
    }
  }, [ready, suspended, enable, disable]);

  const setExaggeration = useCallback((v: Exaggeration) => {
    setPrefs((p) => {
      const next = { ...p, exaggeration: v };
      saveTerrainPrefs(next);
      return next;
    });
    const map = mapRef.current;
    tween.current?.cancel(); // a choice made while the relief is still rising wins at once
    if (map?.getTerrain() && !riseWait.current) updateExaggeration(map, v);
  }, [mapRef]);

  const setShading = useCallback((v: boolean) => {
    const next = { ...prefsRef.current, shading: v };
    prefsRef.current = next;
    setPrefs(next);
    saveTerrainPrefs(next);
    const map = mapRef.current;
    if (map && live.current) {
      syncShading(map);
      map.triggerRepaint();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapRef]);

  /** Terrain or surface: the elevation source is swapped in place (camera, layers and exaggeration kept). */
  const setHeightSource = useCallback((v: HeightSource) => {
    if (v === "surface") {
      const t = terrainRef.current;
      const s = surfaceRef.current;
      if (!t || !s) return;
      if (!surfaceCompatible(t, s)) {
        toastRef.current(tRef.current("hsSurfaceMismatch"), "error");
        return;
      }
      surfaceBroken.current = false; // picked again: try again
      partialTold.current = false;
    }
    if (wantSurface.current === (v === "surface")) return;
    wantSurface.current = v === "surface";
    setHeightSourceState(v);
    const map = mapRef.current;
    // Only while the project's archive is in use: on the global service (outside the archive, or the archive
    // failed) the choice applies when the archive is used again.
    if (map && wanted.current && (statusRef.current === "on" || statusRef.current === "loading") && live.current?.origin !== "global") {
      // Switched while the relief is still rising: the new source carries on rising (no jump to full height).
      enableRef.current({ pitch: map.getPitch(), bearing: map.getBearing() }, riseWait.current || Boolean(tween.current));
    }
  }, [mapRef]);

  const resetNorth = useCallback(() => {
    const map = mapRef.current;
    if (map) move(map, { pitch: map.getPitch(), bearing: 0 }, 500);
  }, [mapRef]);

  return {
    status, origin, terrain, mapDetail, recheckMapDetail, prefs, setExaggeration, setShading, toggle, resetNorth, outside, suspended,
    surface, heightSource, surfaceLive, setHeightSource,
  };
}

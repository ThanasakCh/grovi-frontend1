import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type maplibregl from "maplibre-gl";
import type { RasterDEMSourceSpecification } from "maplibre-gl";
import * as api from "../projectsApi";
import type { Terrain } from "../types";
import { openDemArchive } from "./rasterSource";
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

export interface Terrain3d {
  status: Terrain3dStatus;
  origin: DemOrigin | null;
  /** The template's registered archive (null: none, so the global service is used; undefined: not known yet). */
  terrain: Terrain | null | undefined;
  prefs: TerrainPrefs;
  setExaggeration: (v: Exaggeration) => void;
  setShading: (v: boolean) => void;
  toggle: () => void;
  resetNorth: () => void;
  /** A point is being placed: the button is paused whether or not 3D was on. */
  suspended: boolean;
  /** The project has an archive but the view is outside it, so the global service is used here. */
  outside: boolean;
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

type ArchiveHandle = { id: string; tiles: string; dispose: () => void };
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
  const live = useRef<{ origin: DemOrigin; spec: RasterDEMSourceSpecification; errors: number; loaded: number } | null>(null);

  // ------------------------------------------------------------ which elevation source
  const fetchTerrain = useCallback(() => {
    // A failed request or an old backend without the endpoint (404) both mean "use the global service".
    const p = api.getTerrain(projectId).catch(() => null);
    terrainPromise.current = p;
    p.then((t) => {
      if (terrainPromise.current !== p) return;
      terrainRef.current = t;
      setTerrain(t);
    });
    return p;
  }, [projectId]);

  /** Which source to show; an archive that is not the live one yet is opened but not installed (see install). */
  const resolveSpec = useCallback(async (): Promise<{ origin: DemOrigin; spec: RasterDEMSourceSpecification; handle: ArchiveHandle | null }> => {
    const t = await (terrainPromise.current ?? fetchTerrain());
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
        return { origin: "archive", spec: archiveDemSpec(t, handle.tiles), handle };
      } catch {
        if (!mounted.current) return { origin: "global", spec: GLOBAL_DEM, handle: null };
        archiveBroken.current = true;
        noticeRef.current("fallback");
      }
    }
    return { origin: "global", spec: GLOBAL_DEM, handle: null };
  }, [fetchTerrain, projectId, mapRef]);

  // ------------------------------------------------------------ map plumbing
  /** Make `next` the live archive; the previous one is disposed only now, after the map stopped using it. */
  const install = (next: ArchiveHandle | null) => {
    if (archive.current && archive.current !== next) archive.current.dispose();
    archive.current = next;
  };

  const removeAll = (map: maplibregl.Map) => {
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

  const enable = useCallback(async (restore?: { pitch: number; bearing: number }) => {
    const g = ++gen.current;
    setStatus("loading");
    const { origin: o, spec, handle } = await resolveSpec();
    const map = mapRef.current;
    if (g !== gen.current || !map) {
      if (handle && handle !== archive.current) handle.dispose();
      return;
    }
    removeAll(map);
    live.current = { origin: o, spec, errors: 0, loaded: 0 };
    setOrigin(o);
    setGestures3d(map, true);
    map.addSource(DEM_SOURCE, spec);
    install(handle);
    syncShading(map);
    map.setTerrain({ source: DEM_SOURCE, exaggeration: prefsRef.current.exaggeration });
    move(map, restore ?? { pitch: PITCH_3D, bearing: map.getBearing() }, 1000);
    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      map.off("idle", settle);
      if (g === gen.current && statusRef.current === "loading") setStatus("on");
    };
    // Slow networks: stop the spinner after a while; tiles keep arriving on their own.
    const timer = window.setTimeout(settle, IDLE_TIMEOUT_MS);
    map.on("idle", settle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapRef, resolveSpec]);

  const disable = useCallback((next: "off" | "suspended" | "error") => {
    const g = ++gen.current;
    setStatus(next);
    const map = mapRef.current;
    if (!map) return;
    setGestures3d(map, false);
    const finish = () => {
      window.clearTimeout(timer);
      map.off("moveend", finish);
      if (g !== gen.current) return;
      // A gesture can interrupt the ease: always end level and north-up.
      if (map.getPitch() !== 0 || map.getBearing() !== 0) map.jumpTo({ pitch: 0, bearing: 0 });
      removeAll(map);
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
        enable({ pitch: map.getPitch(), bearing: map.getBearing() });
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
      archiveBroken.current = false;
      fetchTerrain().then(() => {
        const map = mapRef.current;
        if (map && wanted.current && (statusRef.current === "on" || statusRef.current === "loading")) {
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
      archive.current?.dispose();
      archive.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    if (suspended && wanted.current && statusRef.current !== "suspended") {
      saved.current = { pitch: map.getPitch(), bearing: map.getBearing() };
      disable("suspended");
    } else if (!suspended && wanted.current && statusRef.current === "suspended") {
      enable(saved.current ?? undefined);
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
      enable();
    }
  }, [ready, suspended, enable, disable]);

  const setExaggeration = useCallback((v: Exaggeration) => {
    setPrefs((p) => {
      const next = { ...p, exaggeration: v };
      saveTerrainPrefs(next);
      return next;
    });
    const map = mapRef.current;
    if (map?.getTerrain()) updateExaggeration(map, v);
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

  const resetNorth = useCallback(() => {
    const map = mapRef.current;
    if (map) move(map, { pitch: map.getPitch(), bearing: 0 }, 500);
  }, [mapRef]);

  return { status, origin, terrain, prefs, setExaggeration, setShading, toggle, resetNorth, outside, suspended };
}

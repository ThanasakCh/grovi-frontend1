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
  bearing: number;
  resetNorth: () => void;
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
  const [bearing, setBearing] = useState(0);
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
  const archive = useRef<{ id: string; tiles: string; dispose: () => void } | null>(null);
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

  const resolveSpec = useCallback(async (): Promise<{ origin: DemOrigin; spec: RasterDEMSourceSpecification }> => {
    const t = await (terrainPromise.current ?? fetchTerrain());
    const map = mapRef.current;
    // Strict bounds unless the global service is in use because the view left the archive (then: hysteresis).
    const out = Boolean(t && map && centreOutside(map, t, !outsideRef.current));
    outsideRef.current = out && !archiveBroken.current;
    setOutside(outsideRef.current);
    if (t && !archiveBroken.current && !out) {
      try {
        if (archive.current?.id !== t.id) {
          archive.current?.dispose();
          archive.current = null;
          archive.current = { id: t.id, ...(await openDemArchive(projectId, t.id)) };
        }
        return { origin: "archive", spec: archiveDemSpec(t, archive.current.tiles) };
      } catch {
        archiveBroken.current = true;
        noticeRef.current("fallback");
      }
    }
    return { origin: "global", spec: GLOBAL_DEM };
  }, [fetchTerrain, projectId, mapRef]);

  // ------------------------------------------------------------ map plumbing
  const removeAll = (map: maplibregl.Map) => {
    if (map.getTerrain()) map.setTerrain(null); // before its source goes, or rendering breaks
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
    const { origin: o, spec } = await resolveSpec();
    const map = mapRef.current;
    if (g !== gen.current || !map) return;
    removeAll(map);
    live.current = { origin: o, spec, errors: 0, loaded: 0 };
    setOrigin(o);
    setGestures3d(map, true);
    map.addSource(DEM_SOURCE, spec);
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
      l.errors += 1;
      if (l.errors < FAIL_AFTER_ERRORS || l.loaded > 0) return;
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

  useEffect(() => () => {
    gen.current += 1;
    archive.current?.dispose();
    archive.current = null;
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

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    let frame = 0;
    const onRotate = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setBearing(map.getBearing()));
    };
    map.on("rotate", onRotate);
    return () => {
      cancelAnimationFrame(frame);
      map.off("rotate", onRotate);
    };
  }, [ready, mapRef]);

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
    if (map?.getTerrain()) {
      map.setTerrain({ source: DEM_SOURCE, exaggeration: v });
      map.triggerRepaint(); // setTerrain alone does not redraw
    }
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

  return { status, origin, terrain, prefs, setExaggeration, setShading, toggle, bearing, resetNorth, outside };
}

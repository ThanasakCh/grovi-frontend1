import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type maplibregl from "maplibre-gl";
import { beginPending, trackMapUntilIdle } from "../pending";
import {
  ANCHOR_DETAIL, ANCHOR_DETAIL_3D, BUILDINGS_LAYER, DETAIL_KINDS, DETAIL_SOURCE, buildingColor, buildingLayer, buildingOpacity,
  detailDrapedLayers, detailPlacesLayer, detailTreeLayer, installPlaceImages, openDetailArchive,
  readDetailPrefs, saveDetailPrefs, type BuildingLook, type DetailKind, type DetailPrefs, type MapDetail, type OpenArchive,
} from "./mapDetail";

export interface MapDetailState {
  /** Archives registered for the project (undefined: not known yet; null: none, nothing is offered). */
  info: MapDetail | null | undefined;
  prefs: DetailPrefs;
  setPref: (kind: DetailKind, on: boolean) => void;
  /** Drawn on the map right now (legend). */
  shown: Record<DetailKind, boolean>;
  /** Opening the archive or its first tiles (the switch shows it). */
  loading: Record<DetailKind, boolean>;
  /** The archive could not be read in this visit; switching on again retries. */
  failed: Record<DetailKind, boolean>;
  /** How buildings are drawn now (legend). */
  look: BuildingLook;
}

const NONE: Record<DetailKind, boolean> = { buildings: false, detail: false };
/** Tile errors with no tile of that archive loaded: the archive is treated as unreadable. */
const FAIL_AFTER_ERRORS = 2;

const PLACES_LAYER = "md-places";
function layerIds(kind: DetailKind): string[] {
  return kind === "buildings" ? [BUILDINGS_LAYER] : [...detailDrapedLayers().map((l) => l.id), "md-trees", PLACES_LAYER];
}

/**
 * The detailed map's two switches. Buildings are drawn only in 3D (status loading/on) and only become
 * visible once the relief has finished rising (`settled`); the detail archive also works on the flat map.
 * Every start of a load is tracked on the "map" scope until the map is idle, and every path ends it.
 */
export function useMapDetail({
  mapRef, ready, projectId, info, terrainActive, terrainSettled, buildingLook, onFail, loadingLabel, recheck,
}: {
  /**
   * Ask the server again which archives are registered (a new `info` follows). Called when an archive in use
   * is refused or stops answering: an admin on another device may have replaced or removed it.
   */
  recheck?: () => void;
  /** Solid over a plain basemap (or none), glass over imagery; switched in place when the basemap changes. */
  buildingLook: BuildingLook;
  mapRef: RefObject<maplibregl.Map | null>;
  ready: boolean;
  projectId: string;
  /** Registered archives (from the /terrain answer: useTerrain3d reads it). */
  info: MapDetail | null | undefined;
  terrainActive: boolean;
  terrainSettled: boolean;
  onFail: (kind: DetailKind) => void;
  /** Name shown by the page loading indicator while an archive loads (already translated). */
  loadingLabel?: string;
}): MapDetailState {
  const [prefs, setPrefs] = useState<DetailPrefs>(readDetailPrefs);
  const prefsRef = useRef(prefs);
  /** Removes the place-name image listener and images (set while the detail layers exist). */
  const placeImages = useRef<(() => void) | null>(null);
  const [shown, setShown] = useState(NONE);
  const [loading, setLoading] = useState(NONE);
  const [failed, setFailed] = useState(NONE);
  const failRef = useRef(onFail);
  failRef.current = onFail;
  const labelRef = useRef(loadingLabel);
  labelRef.current = loadingLabel;
  const recheckRef = useRef(recheck);
  recheckRef.current = recheck;
  /** Registered archive (row id) drawn or being opened per switch; null while nothing is. */
  const drawnId = useRef<Record<DetailKind, string | null>>({ buildings: null, detail: null });
  /** Archive that failed: a different archive registered later is tried at once. */
  const failedId = useRef<Record<DetailKind, string | null>>({ buildings: null, detail: null });
  /** Archives already re-checked once (one extra /terrain request per archive at most). */
  const rechecked = useRef(new Set<string>());
  const askAgain = (id: string | null) => {
    if (!id || rechecked.current.has(id)) return;
    rechecked.current.add(id);
    recheckRef.current?.();
  };

  const gen = useRef<Record<DetailKind, number>>({ buildings: 0, detail: 0 });
  const handles = useRef<Record<DetailKind, OpenArchive | null>>({ buildings: null, detail: null });
  const added = useRef<Record<DetailKind, boolean>>({ buildings: false, detail: false });
  const ends = useRef<Record<DetailKind, Set<() => void>>>({ buildings: new Set(), detail: new Set() });
  const stats = useRef<Record<DetailKind, { errors: number; loaded: number }>>({ buildings: { errors: 0, loaded: 0 }, detail: { errors: 0, loaded: 0 } });
  const settledRef = useRef(terrainSettled);
  settledRef.current = terrainSettled;
  const lookRef = useRef(buildingLook);
  lookRef.current = buildingLook;
  const mounted = useRef(true);

  const endAll = (kind: DetailKind) => {
    ends.current[kind].forEach((end) => end());
    ends.current[kind].clear();
  };
  const setFlag = (set: typeof setShown, kind: DetailKind, v: boolean) => set((s) => (s[kind] === v ? s : { ...s, [kind]: v }));

  // ------------------------------------------------------------ map plumbing
  const removeKind = useCallback((kind: DetailKind) => {
    gen.current[kind] += 1;
    endAll(kind);
    const map = mapRef.current;
    if (map && added.current[kind]) {
      try {
        for (const id of layerIds(kind)) if (map.getLayer(id)) map.removeLayer(id);
        if (map.getSource(DETAIL_SOURCE[kind])) map.removeSource(DETAIL_SOURCE[kind]);
      } catch {
        // map already removed
      }
    }
    added.current[kind] = false;
    drawnId.current[kind] = null;
    if (kind === "detail") {
      placeImages.current?.(); // listener and every place-name image go with the layer
      placeImages.current = null;
    }
    // No access URL is kept (or refreshed) and nothing more is read while the switch is off.
    handles.current[kind]?.dispose();
    handles.current[kind] = null;
    setFlag(setShown, kind, false);
    setFlag(setLoading, kind, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapRef]);

  const fail = useCallback((kind: DetailKind) => {
    failedId.current[kind] = drawnId.current[kind];
    removeKind(kind);
    setFlag(setFailed, kind, true);
    failRef.current(kind);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [removeKind]);

  const addKind = useCallback(async (kind: DetailKind, archive: NonNullable<MapDetail[DetailKind]>) => {
    const g = ++gen.current[kind];
    drawnId.current[kind] = archive.id;
    const end = beginPending("map", { label: labelRef.current }); // from the switch until the map is idle with the new tiles
    ends.current[kind].add(end);
    setFlag(setLoading, kind, true);
    let handle: OpenArchive | null = null;
    try {
      // Access URL can no longer be refreshed and has expired: same outcome as an unreadable archive.
      const onStale = () => {
        if (g === gen.current[kind] && mounted.current) fail(kind);
      };
      // Refresh refused: replaced or removed elsewhere? (The answer swaps or drops it before it expires.)
      const onRefused = () => {
        if (g === gen.current[kind] && mounted.current) askAgain(archive.id);
      };
      handle = handles.current[kind] ?? (await openDetailArchive(projectId, kind, archive, onStale, onRefused));
    } catch {
      end();
      ends.current[kind].delete(end);
      if (g === gen.current[kind] && mounted.current) fail(kind);
      return;
    }
    const map = mapRef.current;
    if (g !== gen.current[kind] || !map || !mounted.current) {
      // Switched off, replaced or unmounted while the archive was opening.
      if (handle !== handles.current[kind]) handle.dispose();
      end();
      ends.current[kind].delete(end);
      return;
    }
    handles.current[kind] = handle;
    stats.current[kind] = { errors: 0, loaded: 0 };
    try {
      map.addSource(DETAIL_SOURCE[kind], handle.source);
      // Order in the 3D part: trees (flat, drawn first so a roof covers a tree behind it), buildings, then
      // place names (above roofs), whichever switch was turned on first.
      if (kind === "buildings") {
        map.addLayer(buildingLayer(settledRef.current, lookRef.current), map.getLayer(PLACES_LAYER) ? PLACES_LAYER : ANCHOR_DETAIL_3D);
      } else {
        placeImages.current?.();
        placeImages.current = installPlaceImages(map);
        for (const l of detailDrapedLayers()) map.addLayer(l, ANCHOR_DETAIL);
        map.addLayer(detailTreeLayer(), map.getLayer(BUILDINGS_LAYER) ? BUILDINGS_LAYER : ANCHOR_DETAIL_3D);
        map.addLayer(detailPlacesLayer(), ANCHOR_DETAIL_3D);
      }
      added.current[kind] = true;
    } catch {
      end();
      ends.current[kind].delete(end);
      fail(kind);
      return;
    }
    setFlag(setShown, kind, true);
    // Named too: once the archive is open, this unit alone keeps the pill up ("กำลังโหลด แผนที่ละเอียด").
    const endIdle = trackMapUntilIdle(map, "map", 20_000, { label: labelRef.current });
    ends.current[kind].add(endIdle);
    map.once("idle", () => {
      ends.current[kind].delete(endIdle);
      if (g === gen.current[kind]) setFlag(setLoading, kind, false);
    });
    end();
    ends.current[kind].delete(end);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapRef, projectId, fail]);

  // ------------------------------------------------------------ reconcile with the switches and the 3D state
  useEffect(() => {
    if (!ready || info === undefined) return;
    for (const kind of DETAIL_KINDS) {
      const archive = info?.[kind] ?? null;
      // An admin registered a different archive after this one failed: try the new one (the switch is on).
      if (failed[kind] && archive && failedId.current[kind] !== archive.id) {
        failedId.current[kind] = null;
        setFlag(setFailed, kind, false); // runs this effect again
        continue;
      }
      const want = Boolean(archive) && prefs[kind] && !failed[kind] && (kind === "detail" || terrainActive);
      const busy = added.current[kind] || ends.current[kind].size > 0;
      if (want && busy && archive && drawnId.current[kind] !== archive.id) {
        // Replaced while drawn or opening: the old source, layers, images and access URL go, the new one
        // opens (same render: no frame without a loading state, no error note).
        removeKind(kind);
        addKind(kind, archive);
      } else if (want && !busy && archive) addKind(kind, archive);
      else if (!want && busy) removeKind(kind);
    }
  }, [ready, info, prefs, failed, terrainActive, addKind, removeKind]);

  // Buildings fade in once the relief stands (and vanish at once when 3D turns off: removed above). The look
  // follows the basemap: colour and opacity change together, before the next frame.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !shown.buildings || !map.getLayer(BUILDINGS_LAYER)) return;
    map.setPaintProperty(BUILDINGS_LAYER, "fill-extrusion-color", buildingColor(buildingLook));
    map.setPaintProperty(BUILDINGS_LAYER, "fill-extrusion-opacity", buildingOpacity(terrainSettled, buildingLook));
  }, [mapRef, shown.buildings, terrainSettled, buildingLook]);

  // An archive that stops answering after it opened: same outcome as one that never opened.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const kindOf = (sourceId?: string) => DETAIL_KINDS.find((k) => DETAIL_SOURCE[k] === sourceId);
    const onError = (e: { sourceId?: string }) => {
      const kind = kindOf(e.sourceId);
      if (!kind || !added.current[kind]) return;
      // The access URL expired and could not be refreshed: fail at once, even with tiles loaded before.
      if (handles.current[kind]?.isStale()) return fail(kind);
      const s = stats.current[kind];
      s.errors += 1;
      askAgain(drawnId.current[kind]); // first tile error: is this still the registered archive?
      if (s.errors >= FAIL_AFTER_ERRORS && s.loaded === 0) fail(kind);
    };
    const onData = (e: maplibregl.MapSourceDataEvent) => {
      const kind = kindOf(e.sourceId);
      if (kind && e.tile) stats.current[kind].loaded += 1;
    };
    map.on("error", onError);
    map.on("sourcedata", onData);
    return () => {
      map.off("error", onError);
      map.off("sourcedata", onData);
    };
  }, [ready, mapRef, fail]);

  useEffect(() => {
    mounted.current = true;
    const h = handles.current;
    const e = ends.current;
    const g = gen.current;
    const images = placeImages;
    return () => {
      mounted.current = false;
      images.current?.();
      images.current = null;
      for (const kind of DETAIL_KINDS) {
        g[kind] += 1;
        e[kind].forEach((end) => end());
        e[kind].clear();
        h[kind]?.dispose();
        h[kind] = null;
      }
    };
  }, []);

  const setPref = useCallback((kind: DetailKind, on: boolean) => {
    // Switching on again after a failure retries.
    if (on) setFlag(setFailed, kind, false);
    // Write, then set (no side effect inside a state updater).
    const next = { ...prefsRef.current, [kind]: on };
    prefsRef.current = next;
    saveDetailPrefs(next);
    setPrefs(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { info, prefs, setPref, shown, loading, failed, look: buildingLook };
}
